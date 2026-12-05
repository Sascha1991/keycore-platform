import { SupplierError } from "../packages/platform/src/contracts.js";
import {
  KinguinCatalogV2,
  createKinguinSandboxCatalogClient,
} from "../infra/suppliers/kinguin/kinguin-catalog-v2.js";
import { importKinguinCatalogLocally } from "../infra/suppliers/kinguin/kinguin-local-import.js";

const main = async (): Promise<void> => {
  const [command = "probe", ...extra] = process.argv.slice(2);
  if ((command !== "probe" && command !== "import") || extra.length > 0) {
    console.error("Usage: npm run kinguin:import-local -- probe|import");
    process.exitCode = 1;
    return;
  }
  const apiKey = process.env.KINGUIN_SANDBOX_API_KEY?.trim();
  if (!apiKey) {
    console.error("KINGUIN_SANDBOX_API_KEY_REQUIRED");
    process.exitCode = 1;
    return;
  }
  const source = new KinguinCatalogV2(
    createKinguinSandboxCatalogClient(apiKey),
  );
  if (command === "probe") {
    const sample = await source.probe();
    console.log(
      JSON.stringify({ environment: "SANDBOX", mode: "probe", ...sample }),
    );
    return;
  }

  const result = await importKinguinCatalogLocally(
    source,
    process.env.KEYCORE_KINGUIN_IMPORT_DATABASE_URL,
  );
  console.log(
    JSON.stringify({ environment: "SANDBOX", mode: "import", ...result }),
  );
  if (result.status !== "SUCCEEDED") process.exitCode = 1;
};

main().catch((error: unknown) => {
  const code =
    error instanceof SupplierError
      ? error.category
      : error instanceof Error &&
          [
            "KINGUIN_LOCAL_DATABASE_REQUIRED",
            "KINGUIN_LOCAL_DATABASE_OR_IMPORT_LOCK",
          ].includes(error.message)
        ? error.message
        : "KINGUIN_LOCAL_IMPORT_FAILED";
  console.error(code);
  process.exitCode = 1;
});
