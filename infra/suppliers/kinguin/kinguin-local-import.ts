import {
  CatalogSyncService,
  GermanyEligibilityEngine,
  StaticRegionSemanticRegistry,
} from "../../../packages/platform/src/contracts.js";
import {
  PostgresTransactionBoundary,
  createPostgresPool,
} from "../../postgres/client.js";
import { PostgresCatalogSyncRepository } from "../../postgres/catalog-repositories.js";
import {
  kinguinCatalogRegionSemantics,
  type KinguinCatalogV2,
} from "./kinguin-catalog-v2.js";

export const kinguinImportDatabase = "keycore_kinguin_import";

export const localKinguinDatabaseUrl = (value: string | undefined): string => {
  let url: URL;
  try {
    url = new URL(value ?? "");
  } catch {
    throw new Error("KINGUIN_LOCAL_DATABASE_REQUIRED");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== `/${kinguinImportDatabase}` ||
    url.search ||
    url.hash
  ) {
    throw new Error("KINGUIN_LOCAL_DATABASE_REQUIRED");
  }
  return url.toString();
};

export const kinguinCatalogEligibility = () =>
  new GermanyEligibilityEngine({
    regionSemantics: new StaticRegionSemanticRegistry(
      kinguinCatalogRegionSemantics,
    ),
  });

export const importKinguinCatalogLocally = async (
  source: KinguinCatalogV2,
  databaseUrl: string | undefined,
) => {
  const pool = createPostgresPool({
    connectionString: localKinguinDatabaseUrl(databaseUrl),
  });
  try {
    const lease = await pool.connect();
    try {
      const state = await lease.query<{ database: string; locked: boolean }>(
        "SELECT current_database() AS database, pg_try_advisory_lock(1262703186, 4122) AS locked",
      );
      if (
        state.rows[0]?.database !== kinguinImportDatabase ||
        !state.rows[0].locked
      ) {
        throw new Error("KINGUIN_LOCAL_DATABASE_OR_IMPORT_LOCK");
      }

      const repository = new PostgresCatalogSyncRepository(
        new PostgresTransactionBoundary(pool),
      );
      const result = await new CatalogSyncService({
        eligibilityEngine: kinguinCatalogEligibility(),
        offerDiscovery: source,
        pageLimit: 50,
        repository,
      }).runFullSync(source);
      if (result.run.status !== "SUCCEEDED") {
        return { status: result.run.status, metrics: result.run.metrics };
      }

      const categories = await lease.query<{
        category: string;
        count: number;
      }>(`
        SELECT COALESCE(category, 'UNCLASSIFIED') AS category, count(*)::int AS count
        FROM supplier_products
        JOIN suppliers ON suppliers.id = supplier_products.supplier_id
        LEFT JOIN LATERAL
          jsonb_array_elements_text(supplier_products.raw_metadata -> 'catalogCategories') AS category
          ON true
        WHERE suppliers.supplier_code = 'kinguin' AND supplier_products.active
        GROUP BY 1
        ORDER BY 1
      `);
      return {
        status: result.run.status,
        metrics: result.run.metrics,
        categories: categories.rows,
      };
    } finally {
      // Releasing this session also releases the snapshot import lock.
      lease.release(true);
    }
  } finally {
    await pool.end();
  }
};
