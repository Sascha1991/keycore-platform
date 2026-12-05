import { readFileSync } from "node:fs";
import {
  createPostgresPool,
  PostgresTransactionBoundary,
} from "../infra/postgres/client.js";
import { PostgresStagingKinguinReview } from "../infra/postgres/staging-kinguin-review.js";
import { createKinguinSandboxCatalogClient } from "../infra/suppliers/kinguin/kinguin-catalog-v2.js";
import { localKinguinDatabaseUrl } from "../infra/suppliers/kinguin/kinguin-local-import.js";
import {
  deeplGermanTranslator,
  localizeKinguinSandboxMedia,
} from "../infra/suppliers/kinguin/kinguin-sandbox-german.js";
import {
  parseKinguinSandboxMedia,
  readKinguinSandboxMedia,
} from "../infra/suppliers/kinguin/kinguin-sandbox-media.js";
import { projectStagingKinguinPreview } from "../infra/storefront/staging-kinguin-preview.js";

const enrich = async (): Promise<void> => {
  if (process.env.KEYCORE_ENV !== "STAGING")
    throw new Error("STAGING_REQUIRED");
  const command = process.argv[2] ?? "refresh";
  if (command !== "refresh" && command !== "translate-existing")
    throw new Error("STAGING_KINGUIN_MEDIA_INVALID_COMMAND");
  const [password, firstKey, secondKey] = readFileSync(0, "utf8").split(
    /\r?\n/u,
  );
  if (!password || !firstKey || firstKey.length > 256)
    throw new Error("INPUT_REQUIRED");
  const translate = deeplGermanTranslator(
    command === "refresh" ? (secondKey ?? "") : firstKey,
  );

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
      const ids = snapshot.items.map((row) => row.id);
      const saved = await connection.query<{ id: string; media: unknown }>(
        `SELECT sp.supplier_product_id AS id, sp.raw_metadata -> 'sandboxDisplay' AS media
          FROM supplier_products sp JOIN suppliers s ON s.id = sp.supplier_id
          WHERE s.supplier_code = 'kinguin' AND sp.active AND sp.supplier_product_id = ANY($1::text[])
            AND jsonb_typeof(sp.raw_metadata -> 'sandboxDisplay') = 'object'`,
        [ids],
      );
      const previous = new Map(
        saved.rows.map(({ id, media }) => [
          id,
          parseKinguinSandboxMedia(media),
        ]),
      );
      if (command === "translate-existing" && previous.size !== ids.length)
        throw new Error("STAGING_KINGUIN_EXISTING_MEDIA_INCOMPLETE");
      const source =
        command === "translate-existing"
          ? previous
          : await readKinguinSandboxMedia(
              createKinguinSandboxCatalogClient(firstKey),
              ids,
            );
      const media = await localizeKinguinSandboxMedia(
        source,
        previous,
        translate,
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
        germanDescriptions: updates.filter(
          ({ display }) => display.german?.description,
        ).length,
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
