import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

import {
  CustomerAccountService,
  CustomerInvoiceAccessService,
  ProductKeyVaultService,
  correlationId,
  currency,
  customerId,
  money,
  orderId,
  orderLineId,
  type AuditEvent,
  type AuditEventPort,
  type CustomerAccountOrderProjection,
  type CustomerAccountReadCursor,
  type CustomerAccountReadRepository,
  type CustomerAccountRecord,
  type CustomerId,
  type CustomerInvoiceDocumentProvider,
  type KeyAccessAuthorizationPort,
  SupportCaseService,
  type SupportCaseRepository,
  type PromotionRepository,
} from "../../packages/platform/src/contracts.js";
import { InMemoryCustomerAccountReadRepository } from "../customers/in-memory-customer-account-repository.js";
import { DevelopmentKeyManagementProvider } from "../key-management/development-provider.js";
import { InMemoryEncryptedKeyRepository } from "../vault/in-memory-encrypted-key-repository.js";
import {
  StagingStorefrontBridge,
  type StagingStorefrontBridgeOptions,
  type StagingGuestOrderClaimPort,
  type StagingStorefrontRequest,
} from "./staging-browser-adapter.js";
import { SyntheticStagingInvoiceDocumentProvider } from "./staging-invoice-document.js";
import type { PostgresStagingPurchaseDocuments } from "./staging-purchase-documents.js";
import type {
  StagingCheckoutPort,
  StagingCheckoutResult,
} from "./staging-checkout.js";

export const stagingCustomerAId = customerId(
  "10000000-0000-4000-8000-000000000001",
);
export const stagingCustomerBId = customerId(
  "10000000-0000-4000-8000-000000000002",
);
export const stagingFulfilledOrderId = orderId(
  "20000000-0000-4000-8000-000000000001",
);
export const stagingPendingOrderId = orderId(
  "20000000-0000-4000-8000-000000000002",
);
export const stagingCustomerBOrderId = orderId(
  "20000000-0000-4000-8000-000000000003",
);
const stagingFulfilledOrderLineId = orderLineId(
  "30000000-0000-4000-8000-000000000001",
);
const stagingFulfillmentId = "40000000-0000-4000-8000-000000000001";
const fixtureNow = new Date("2026-08-30T10:00:00.000Z");

export interface StagingStorefrontRuntimeConfig {
  readonly sharedSecret: string;
  readonly allowedOrigin: string;
  readonly masterKeyMaterialBase64: string;
  readonly syntheticKey: string;
  readonly customerAWpUserId: string;
  readonly customerBWpUserId: string;
  readonly now?: () => Date;
}

export interface StagingStorefrontRuntime {
  readonly bridge: StagingStorefrontBridge;
  readonly auditEvents: readonly AuditEvent[];
}

export interface StagingStorefrontRuntimeDependencies {
  readonly accountRepository?: CustomerAccountReadRepository;
  readonly checkout?: StagingCheckoutPort;
  readonly guestOrderClaim?: StagingGuestOrderClaimPort;
  readonly invoiceDocumentProvider?: CustomerInvoiceDocumentProvider;
  readonly purchaseDocuments?: Pick<
    PostgresStagingPurchaseDocuments,
    "findInvoice" | "getDocument" | "reveal"
  >;
  readonly invoiceAudit?: AuditEventPort;
  readonly supportRepository?: SupportCaseRepository;
  readonly sendSupportConfirmation?: NonNullable<
    StagingStorefrontBridgeOptions["sendSupportConfirmation"]
  >;
  readonly promotions?: Pick<PromotionRepository, "quote">;
  readonly storefrontAvailable?: NonNullable<
    StagingStorefrontBridgeOptions["storefrontAvailable"]
  >;
  readonly kinguinPreview?: NonNullable<
    StagingStorefrontBridgeOptions["kinguinPreview"]
  >;
}

export const createStagingStorefrontRuntime = async (
  config: StagingStorefrontRuntimeConfig,
  dependencies: StagingStorefrontRuntimeDependencies = {},
): Promise<StagingStorefrontRuntime> => {
  if (
    !config.syntheticKey.startsWith("SYNTHETIC_") ||
    config.syntheticKey.length > 128
  ) {
    throw new Error("A bounded synthetic reveal fixture is required");
  }
  const fixtures = new InMemoryCustomerAccountReadRepository();
  fixtures.addAccount({
    createdAt: fixtureNow,
    customerId: stagingCustomerAId,
    emailMasked: "k********a@example.test",
    emailVerificationState: "VERIFIED",
  });
  fixtures.addAccount({
    createdAt: fixtureNow,
    customerId: stagingCustomerBId,
    emailMasked: "k********b@example.test",
    emailVerificationState: "VERIFIED",
  });
  fixtures.addOrder(fulfilledOrder(stagingCustomerAId));
  fixtures.addOrder(pendingOrder(stagingCustomerAId));
  fixtures.addOrder(otherCustomerOrder(stagingCustomerBId));
  const purchaseDocuments = dependencies.purchaseDocuments;
  const repository = dependencies.accountRepository
    ? new CompositeStagingAccountRepository(
        dependencies.accountRepository,
        fixtures,
        purchaseDocuments,
      )
    : fixtures;

  const audit = new MemoryAudit();
  const fixtureInvoice = new SyntheticStagingInvoiceDocumentProvider({
    currency: "EUR",
    customerId: stagingCustomerAId,
    invoiceReference: "KR-SYNTHETIC-0001",
    issuedAt: fixtureNow.toISOString(),
    orderId: stagingFulfilledOrderId,
    productTitle: "Neonpfad: Berlin",
    totalMinor: "1299",
  });
  const invoiceAccessService = new CustomerInvoiceAccessService({
    audit: dependencies.invoiceAudit ?? audit,
    documentProvider: dependencies.invoiceDocumentProvider ?? {
      getDocument: (input) =>
        input.orderId === stagingFulfilledOrderId || !purchaseDocuments
          ? fixtureInvoice.getDocument(input)
          : purchaseDocuments.getDocument(input),
    },
    environment: "STAGING",
    ...(config.now ? { now: config.now } : {}),
    repository,
  });
  const keyRepository = new InMemoryEncryptedKeyRepository();
  const authorization = new StagingVaultAuthorization(
    new Map([[stagingFulfilledOrderLineId, stagingCustomerAId]]),
  );
  const vault = new ProductKeyVaultService(
    keyRepository,
    new DevelopmentKeyManagementProvider({
      environmentName: "staging",
      masterKeyMaterialBase64: config.masterKeyMaterialBase64,
      masterKeyVersion: "staging-browser-synthetic-v1",
    }),
    authorization,
    audit,
    "STAGING",
  );
  const source = Buffer.from(config.syntheticKey, "utf8");
  try {
    await vault.storeReceivedKey({
      actor: { id: "staging-fixture-loader", type: "SYSTEM" },
      correlationId: correlationId("staging-synthetic-fixture-load"),
      orderLineId: stagingFulfilledOrderLineId,
      receivedSecretMaterial: source,
    });
  } finally {
    source.fill(0);
  }

  return {
    auditEvents: audit.events,
    bridge: new StagingStorefrontBridge({
      accountService: new CustomerAccountService({
        audit,
        cursorSigningSecret: config.sharedSecret,
        environment: "STAGING",
        ...(config.now ? { now: config.now } : {}),
        repository,
      }),
      allowedOrigin: config.allowedOrigin,
      checkout: dependencies.checkout ?? new FailClosedStagingCheckout(),
      guestOrderClaim:
        dependencies.guestOrderClaim ?? new FailClosedStagingGuestOrderClaim(),
      ...(dependencies.promotions
        ? { promotions: dependencies.promotions }
        : {}),
      identityMappings: new Map([
        [config.customerAWpUserId, stagingCustomerAId],
        [config.customerBWpUserId, stagingCustomerBId],
      ]),
      invoiceAccessService,
      ...(config.now ? { now: config.now } : {}),
      orderLines: new Map([
        [
          stagingFulfilledOrderId,
          {
            customerId: stagingCustomerAId,
            orderLineId: stagingFulfilledOrderLineId,
          },
        ],
      ]),
      sharedSecret: config.sharedSecret,
      ...(purchaseDocuments
        ? {
            revealPurchasedKey:
              purchaseDocuments.reveal.bind(purchaseDocuments),
          }
        : {}),
      ...(dependencies.storefrontAvailable
        ? { storefrontAvailable: dependencies.storefrontAvailable }
        : {}),
      ...(dependencies.kinguinPreview
        ? { kinguinPreview: dependencies.kinguinPreview }
        : {}),
      ...(dependencies.sendSupportConfirmation
        ? { sendSupportConfirmation: dependencies.sendSupportConfirmation }
        : {}),
      ...(dependencies.supportRepository
        ? {
            supportService: new SupportCaseService({
              audit,
              environment: "STAGING",
              repository: dependencies.supportRepository,
            }),
          }
        : {}),
      vaultService: vault,
    }),
  };
};

export const handleStagingHttpRequest = async (
  bridge: StagingStorefrontBridge,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> => {
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end('{"status":"UP"}');
    return;
  }
  const body = await readBoundedBody(request, 4096);
  const storefrontRequest: StagingStorefrontRequest = {
    body,
    csrfVerified: header(request.headers, "x-keyrano-csrf-verified") === "1",
    customerId: optionalHeader(request.headers, "x-keyrano-customer-id"),
    method: request.method ?? "",
    origin: header(request.headers, "x-keyrano-origin"),
    path: request.url?.split("?", 1)[0] ?? "/",
    remoteAddress: request.socket.remoteAddress,
    signature: header(request.headers, "x-keyrano-signature"),
    timestamp: header(request.headers, "x-keyrano-timestamp"),
    wpUserId: optionalHeader(request.headers, "x-keyrano-wp-user-id"),
  };
  const result = await bridge.handle(storefrontRequest);
  response.writeHead(result.statusCode, result.headers);
  response.end(result.body);
};

const fulfilledOrder = (owner: CustomerId): CustomerAccountOrderProjection => ({
  activation: {
    instructionCode: "STEAM_STANDARD",
    platform: "STEAM",
    source: "STRUCTURED",
  },
  createdAt: fixtureNow,
  currency: currency("EUR"),
  customerId: owner,
  fulfillment: {
    deliveredAt: null,
    deliveryState: "PENDING",
    fulfillmentId: stagingFulfillmentId,
    hasEncryptedSecret: true,
    orderId: stagingFulfilledOrderId,
    retrievedAt: fixtureNow,
    retrievalState: "RETRIEVED",
    status: "DELIVERY_PENDING",
  },
  fulfillmentStatus: "PENDING",
  invoice: {
    downloadAvailable: true,
    invoiceReference: "KR-SYNTHETIC-0001",
    issuedAt: fixtureNow,
    status: "AVAILABLE",
  },
  orderId: stagingFulfilledOrderId,
  paymentStatus: "CAPTURED",
  procurementStatus: "SUCCEEDED",
  productTitle: "Neonpfad: Berlin",
  refundStatus: "NOT_REQUESTED",
  status: "FULFILLMENT_PENDING",
  total: money(1299n, currency("EUR")),
  updatedAt: fixtureNow,
});

const pendingOrder = (owner: CustomerId): CustomerAccountOrderProjection => ({
  createdAt: fixtureNow,
  currency: currency("EUR"),
  customerId: owner,
  fulfillment: null,
  fulfillmentStatus: "PENDING",
  invoice: { downloadAvailable: false, status: "PENDING" },
  orderId: stagingPendingOrderId,
  paymentStatus: "CAPTURED",
  procurementStatus: "PENDING",
  productTitle: "Orbital Tactics",
  refundStatus: "NOT_REQUESTED",
  status: "PAYMENT_CAPTURED",
  total: money(1899n, currency("EUR")),
  updatedAt: fixtureNow,
});

const otherCustomerOrder = (
  owner: CustomerId,
): CustomerAccountOrderProjection => ({
  ...pendingOrder(owner),
  orderId: stagingCustomerBOrderId,
  productTitle: "Lumen Grid",
});

class MemoryAudit implements AuditEventPort {
  public readonly events: AuditEvent[] = [];
  public async append(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}

class StagingVaultAuthorization implements KeyAccessAuthorizationPort {
  public constructor(
    private readonly owners: ReadonlyMap<string, CustomerId>,
  ) {}
  public async authorizeReveal(input: {
    readonly actor: { readonly id: string; readonly type: string };
    readonly customerId?: CustomerId;
    readonly orderLineId: ReturnType<typeof orderLineId>;
  }) {
    const owner = this.owners.get(input.orderLineId);
    return owner &&
      input.actor.type === "CUSTOMER" &&
      input.customerId === owner &&
      input.actor.id === owner
      ? { allowed: true, reasonCode: "EXACT_OWNER_AUTHORIZED" }
      : { allowed: false, reasonCode: "RESOURCE_NOT_AVAILABLE" };
  }
}

class FailClosedStagingCheckout implements StagingCheckoutPort {
  public async checkout(): Promise<StagingCheckoutResult> {
    return { reasonCode: "CHECKOUT_UNAVAILABLE", status: "DENIED" };
  }
}

class FailClosedStagingGuestOrderClaim implements StagingGuestOrderClaimPort {
  public async claimGuestOrder() {
    return { status: "CLAIM_DENIED" as const };
  }
}

class CompositeStagingAccountRepository implements CustomerAccountReadRepository {
  public constructor(
    private readonly durable: CustomerAccountReadRepository,
    private readonly fixtures: CustomerAccountReadRepository,
    private readonly purchaseDocuments?: Pick<
      PostgresStagingPurchaseDocuments,
      "findInvoice"
    >,
  ) {}

  public async findAccountSummary(
    requestedCustomerId: CustomerId,
  ): Promise<CustomerAccountRecord | null> {
    return (
      (await this.durable.findAccountSummary(requestedCustomerId)) ??
      this.fixtures.findAccountSummary(requestedCustomerId)
    );
  }

  public async listOwnedOrders(input: {
    readonly customerId: CustomerId;
    readonly limit: number;
    readonly after?: CustomerAccountReadCursor;
  }): Promise<{
    readonly orders: readonly CustomerAccountOrderProjection[];
    readonly nextCursor?: CustomerAccountReadCursor;
  }> {
    const fetchLimit = input.limit + 1;
    const query = { ...input, limit: fetchLimit };
    const [durable, fixtures] = await Promise.all([
      this.durable.listOwnedOrders(query),
      this.fixtures.listOwnedOrders(query),
    ]);
    const merged = [...durable.orders, ...fixtures.orders]
      .filter(
        (order, index, orders) =>
          orders.findIndex(
            (candidate) => candidate.orderId === order.orderId,
          ) === index,
      )
      .sort(compareAccountOrders);
    const orders = merged.slice(0, input.limit);
    const last = orders.at(-1);
    return {
      ...(merged.length > input.limit && last
        ? {
            nextCursor: {
              createdAt: last.createdAt,
              orderId: last.orderId,
            },
          }
        : {}),
      orders,
    };
  }

  public async findOwnedOrderDetail(input: {
    readonly customerId: CustomerId;
    readonly orderId: ReturnType<typeof orderId>;
  }): Promise<CustomerAccountOrderProjection | null> {
    const order = await this.durable.findOwnedOrderDetail(input);
    if (!order) return this.fixtures.findOwnedOrderDetail(input);
    const invoice = await this.purchaseDocuments?.findInvoice(input);
    return invoice
      ? {
          ...order,
          invoice: {
            downloadAvailable: true,
            invoiceReference: invoice.invoiceReference,
            issuedAt: new Date(invoice.issuedAt),
            status: "AVAILABLE",
          },
        }
      : order;
  }
}

const compareAccountOrders = (
  left: CustomerAccountOrderProjection,
  right: CustomerAccountOrderProjection,
): number => {
  const byCreatedAt = right.createdAt.getTime() - left.createdAt.getTime();
  return byCreatedAt === 0
    ? right.orderId.localeCompare(left.orderId)
    : byCreatedAt;
};

const readBoundedBody = async (
  request: IncomingMessage,
  maxBytes: number,
): Promise<string> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const raw of request) {
    const chunk = Buffer.from(raw as Uint8Array);
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
};

const header = (headers: IncomingHttpHeaders, name: string): string => {
  const value = headers[name];
  return typeof value === "string" ? value : "";
};

const optionalHeader = (
  headers: IncomingHttpHeaders,
  name: string,
): string | undefined => {
  const value = header(headers, name);
  return value || undefined;
};
