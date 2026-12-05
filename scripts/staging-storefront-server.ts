import { createServer } from "node:http";

import {
  PostgresTransactionBoundary,
  createPostgresPool,
} from "../infra/postgres/client.js";
import { PostgresCustomerAccountReadRepository } from "../infra/postgres/customer-account-repositories.js";
import { PostgresSupportCaseRepository } from "../infra/postgres/support-case-repositories.js";
import { PostgresCustomerOrderIdentityRepository } from "../infra/postgres/customer-order-identity-repositories.js";
import {
  OperationsControlService,
  type CustomerId,
} from "../packages/platform/src/contracts.js";
import { PostgresOperationsControlRepository } from "../infra/postgres/operations-control-repositories.js";
import { PostgresPromotionRepository } from "../infra/postgres/promotion-repository.js";
import { PostgresAuditEventRepository } from "../infra/postgres/repositories.js";
import {
  openStagingKinguinReviewPool,
  PostgresStagingKinguinReview,
} from "../infra/postgres/staging-kinguin-review.js";
import { createPostgresStagingCheckout } from "../infra/storefront/staging-checkout.js";
import { PostgresStagingPurchaseDocuments } from "../infra/storefront/staging-purchase-documents.js";
import { createPostgresStagingGuestOrderClaim } from "../infra/storefront/staging-guest-claim.js";
import { MailpitStagingTransport } from "../infra/storefront/staging-mailpit.js";
import {
  createStagingStorefrontRuntime,
  handleStagingHttpRequest,
} from "../infra/storefront/staging-storefront-runtime.js";

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name}_REQUIRED`);
  return value;
};

if (process.env.KEYCORE_ENV !== "STAGING") {
  throw new Error("STAGING_STOREFRONT_ENVIRONMENT_REQUIRED");
}

const connectionString = internalDatabaseUrl(
  required("KEYCORE_STAGING_POSTGRES_PASSWORD"),
);
const databasePool = createPostgresPool({ connectionString });
const kinguinReviewPool = openStagingKinguinReviewPool(connectionString);
kinguinReviewPool.on("error", () =>
  console.error("STAGING_KINGUIN_PREVIEW_CONNECTION_LOST"),
);
const kinguinReview = new PostgresStagingKinguinReview(
  new PostgresTransactionBoundary(kinguinReviewPool),
);
const runtime = await createStagingStorefrontRuntime(
  {
    allowedOrigin: required("KEYRANO_STAGING_ORIGIN"),
    customerAWpUserId: required("KEYRANO_STAGING_CUSTOMER_A_WP_USER_ID"),
    customerBWpUserId: required("KEYRANO_STAGING_CUSTOMER_B_WP_USER_ID"),
    masterKeyMaterialBase64: required("KEYRANO_STAGING_BROWSER_MASTER_KEY"),
    sharedSecret: required("KEYRANO_STAGING_BRIDGE_SECRET"),
    syntheticKey: required("KEYRANO_STAGING_SYNTHETIC_KEY"),
  },
  await dependencies(),
);

const port = Number.parseInt(
  process.env.KEYRANO_STAGING_BRIDGE_PORT ?? "3000",
  10,
);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error("KEYRANO_STAGING_BRIDGE_PORT_INVALID");
}

const server = createServer((request, response) => {
  void handleStagingHttpRequest(runtime.bridge, request, response).catch(() => {
    response.writeHead(503, {
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
    });
    response.end('{"status":"ERROR","code":"TEMPORARILY_UNAVAILABLE"}');
  });
}).listen(port, "0.0.0.0");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => {
      void Promise.allSettled([
        databasePool.end(),
        kinguinReviewPool.end(),
      ]).then(() => process.exit(0));
    });
  });
}

async function dependencies() {
  const database = new PostgresTransactionBoundary(databasePool);
  const controls = new OperationsControlService(
    new PostgresOperationsControlRepository(database),
  );
  const customers = new PostgresCustomerOrderIdentityRepository(database);
  const mailpit = new MailpitStagingTransport(
    required("KEYCORE_STAGING_MAILPIT_URL"),
  );
  return {
    accountRepository: new PostgresCustomerAccountReadRepository(database),
    checkout: createPostgresStagingCheckout(database, {
      guestCheckoutEmailNormalized: required(
        "KEYRANO_STAGING_GUEST_CHECKOUT_EMAIL",
      ),
      guestClaimDelivery: mailpit,
    }),
    guestOrderClaim: createPostgresStagingGuestOrderClaim(database),
    invoiceAudit: new PostgresAuditEventRepository(database),
    kinguinPreview: () => kinguinReview.storefrontPreview(),
    purchaseDocuments: new PostgresStagingPurchaseDocuments(
      database,
      required("KEYCORE_FULFILLMENT_MASTER_KEY"),
      required("KEYCORE_FULFILLMENT_MASTER_KEY_ID"),
    ),
    promotions: new PostgresPromotionRepository(database),
    storefrontAvailable: async () =>
      (await controls.evaluate("STOREFRONT_ACCESS")).status === "ALLOWED",
    supportRepository: new PostgresSupportCaseRepository(database),
    sendSupportConfirmation: async (customerId: CustomerId, caseId: string) => {
      const customer = await customers.findCustomerById(customerId);
      return customer
        ? mailpit.sendSupportConfirmation(customer.emailNormalized, caseId)
        : { status: "FAILED" as const };
    },
  };
}

function internalDatabaseUrl(password: string): string {
  const url = new URL(
    "postgresql://keycore_staging@postgres:5432/keycore_staging",
  );
  url.password = password;
  return url.toString();
}
