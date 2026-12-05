import { readFileSync } from "node:fs";
import {
  createPostgresPool,
  PostgresTransactionBoundary,
} from "../infra/postgres/client.js";
import { PostgresStagingKinguinReview } from "../infra/postgres/staging-kinguin-review.js";
import { createKinguinSandboxCatalogClient } from "../infra/suppliers/kinguin/kinguin-catalog-v2.js";
import { localKinguinDatabaseUrl } from "../infra/suppliers/kinguin/kinguin-local-import.js";
import { readKinguinSandboxMedia } from "../infra/suppliers/kinguin/kinguin-sandbox-media.js";
import { projectStagingKinguinPreview } from "../infra/storefront/staging-kinguin-preview.js";

const enrich = async (): Promise<void> => {
  if (process.env.KEYCORE_ENV !== "STAGING")
    throw new Error("STAGING_REQUIRED");
  const [password, key] = readFileSync(0, "utf8").split(/\r?\n/u);
  if (!password || !key || key.length > 256) throw new Error("INPUT_REQUIRED");

  const url = new URL(
    "postgresql://keycore_staging@127.0.0.1:5432/keycore_kinguin_import",
  );
  url.password = password;
  const pool = createPostgresPool({
    connectionString: localKinguinDatabaseUrl(url.toString()),
  });
  try {
    const database = new PostgresTransactionBoundary(pool);
    const result = await database.transaction(async (connection) => {
      const { rows } = await connection.query<{ ready: boolean }>(
        `SELECT current_user = 'keycore_staging'
          AND current_database() = 'keycore_kinguin_import'
          AND shobj_description(oid, 'pg_database') = 'KeyRaNo hosted staging Kinguin Sandbox review'
          AND pg_try_advisory_xact_lock(1262703186, 4122) AS ready
          FROM pg_database WHERE datname = current_database()`,
      );
      if (rows[0]?.ready !== true)
        throw new Error("SANDBOX_DATABASE_OR_LOCK_REQUIRED");
      const snapshot = await new PostgresStagingKinguinReview(
        connection,
      ).germanySnapshot();
      if (!projectStagingKinguinPreview(snapshot) || !snapshot.items.length)
        throw new Error("COMPLETE_GERMANY_SNAPSHOT_REQUIRED");
      const media = await readKinguinSandboxMedia(
        createKinguinSandboxCatalogClient(key),
        snapshot.items.map((row) => row.id),
      );
      const updates = [...media].map(([id, display]) => ({ id, display }));
      const updated = await connection.query(
        `UPDATE supplier_products sp
          SET raw_metadata = jsonb_set(coalesce(sp.raw_metadata, '{}'::jsonb), '{sandboxDisplay}', incoming.display, true)
          FROM jsonb_to_recordset($1::jsonb) AS incoming(id text, display jsonb), suppliers s
          WHERE s.id = sp.supplier_id AND s.supplier_code = 'kinguin'
            AND sp.active AND sp.supplier_product_id = incoming.id`,
        [JSON.stringify(updates)],
      );
      if (updated.rowCount !== updates.length)
        throw new Error("SANDBOX_MEDIA_WRITE_COUNT_MISMATCH");
      return {
        products: updated.rowCount,
        images: updates.filter(
          ({ display }) =>
            display.thumbnail || display.cover || display.gallery.length,
        ).length,
        descriptions: updates.filter(({ display }) => display.description)
          .length,
        galleries: updates.filter(({ display }) => display.gallery.length)
          .length,
      };
    });
    console.log("STAGING_KINGUIN_MEDIA_SAVED", JSON.stringify(result));
  } finally {
    await pool.end();
  }
};

try {
  await enrich();
} catch (error) {
  const code =
    error instanceof Error && /^[A-Z0-9_]{1,70}$/u.test(error.message)
      ? error.message
      : "STAGING_KINGUIN_MEDIA_FAILED";
  console.error(code);
  process.exitCode = 1;
}
