import { describe, expect, it, vi } from "vitest";

import {
  AdminAccessError,
  AdminAuthenticationService,
  AdminOrderService,
  correlationId,
  hashAdminSession,
  orderId,
  type AdminOrderReadRepository,
  type AdminOrderDetail,
  type AdminPrincipal,
  type AdminSessionRepository,
  type AuditEvent,
  type AuditEventPort,
} from "../contracts.js";

const hmacMaterial = [
  "admin-test",
  "material-longer-than-thirty-two-bytes",
].join("-");
const now = new Date("2026-09-02T10:00:00.000Z");
const owner: AdminPrincipal = {
  adminId: "admin-owner",
  assurance: "MFA",
  displayName: "Project Owner",
  expiresAt: new Date("2026-09-02T18:00:00.000Z"),
  roles: ["PROJECT_OWNER"],
};
const auditor: AdminPrincipal = {
  ...owner,
  adminId: "admin-auditor",
  roles: ["SECURITY_AUDITOR"],
};
const targetOrderId = orderId("20000000-0000-4000-8000-000000000001");

describe("secure admin authentication and orders", () => {
  it("only reads fraud order context with both capabilities and audits the order", async () => {
    const repository = repositoryFixture();
    const audit = new MemoryAudit();
    const service = new AdminOrderService(
      repository,
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );
    const correlation = correlationId("fraud-order-context-test");
    await expect(
      service.fraudOrderContext(auditor, targetOrderId, correlation),
    ).rejects.toMatchObject({
      reasonCode: "ADMIN_ACCESS_DENIED",
    });
    await expect(
      service.fraudOrderContext(
        { ...owner, roles: ["SUPPORT"] },
        targetOrderId,
        correlation,
      ),
    ).rejects.toMatchObject({
      reasonCode: "ADMIN_ACCESS_DENIED",
    });
    expect(repository.findSummary).not.toHaveBeenCalled();
    await expect(
      service.fraudOrderContext(owner, targetOrderId, correlation),
    ).resolves.toMatchObject({ orderId: targetOrderId });
    expect(repository.findSummary).toHaveBeenCalledWith(targetOrderId);
    expect(repository.findDetail).not.toHaveBeenCalled();
    expect(audit.events.at(-1)).toMatchObject({
      correlationId: correlation,
      entity: { id: targetOrderId, type: "ORDER" },
      metadata: { action: "ADMIN_FRAUD_ORDER_CONTEXT_VIEWED", found: true },
    });
  });

  it("stores and looks up only an HMAC session hash", async () => {
    const rawSession = "opaque-admin-session-value-1234567890abcdef";
    const repository: AdminSessionRepository = {
      findByHash: vi.fn(async (hash) =>
        hash === hashAdminSession(rawSession, hmacMaterial)
          ? {
              adminId: owner.adminId,
              assurance: owner.assurance,
              displayName: owner.displayName,
              expiresAt: owner.expiresAt,
              identityStatus: "ACTIVE" as const,
              revokedAt: null,
              roles: owner.roles,
            }
          : null,
      ),
      revoke: vi.fn(async () => undefined),
      touch: vi.fn(async () => undefined),
    };
    const audit = new MemoryAudit();
    const service = new AdminAuthenticationService(
      repository,
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await expect(
      service.authenticate(rawSession, correlationId("admin-auth-test")),
    ).resolves.toMatchObject({
      authenticated: true,
      principal: { adminId: owner.adminId },
    });
    expect(repository.findByHash).toHaveBeenCalledWith(
      expect.stringMatching(/^[a-f0-9]{64}$/u),
    );
    expect(JSON.stringify(repository)).not.toContain(rawSession);
    expect(JSON.stringify(audit.events)).not.toContain(rawSession);
  });

  it("fails closed for expired sessions", async () => {
    const audit = new MemoryAudit();
    const service = new AdminAuthenticationService(
      {
        findByHash: async () => ({
          ...owner,
          identityStatus: "ACTIVE",
          revokedAt: null,
          expiresAt: new Date(now.getTime() - 1_000),
        }),
        revoke: async () => undefined,
        touch: vi.fn(async () => undefined),
      },
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await expect(
      service.authenticate(
        "expired-admin-session-1234567890abcdef",
        correlationId("expired-test"),
      ),
    ).resolves.toEqual({
      authenticated: false,
      reasonCode: "ADMIN_SESSION_UNAVAILABLE",
    });
    expect(audit.events.at(-1)).toMatchObject({
      outcome: "DENIED",
      reasonCode: "ADMIN_SESSION_UNAVAILABLE",
    });
  });

  it("fails closed for a disabled admin identity", async () => {
    const audit = new MemoryAudit();
    const touch = vi.fn(async () => undefined);
    const service = new AdminAuthenticationService(
      {
        findByHash: async () => ({
          ...owner,
          identityStatus: "DISABLED",
          revokedAt: null,
        }),
        revoke: async () => undefined,
        touch,
      },
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await expect(
      service.authenticate(
        "disabled-admin-session-1234567890abcdef",
        correlationId("disabled-test"),
      ),
    ).resolves.toEqual({
      authenticated: false,
      reasonCode: "ADMIN_SESSION_UNAVAILABLE",
    });
    expect(touch).not.toHaveBeenCalled();
  });

  it("denies order access before the repository for an insufficient role and audits it", async () => {
    const repository = repositoryFixture();
    const audit = new MemoryAudit();
    const service = new AdminOrderService(
      repository,
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await expect(
      service.dashboard(auditor, correlationId("admin-denied")),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_ACCESS_DENIED" });
    expect(repository.dashboard).not.toHaveBeenCalled();
    expect(audit.events.at(-1)).toMatchObject({
      outcome: "DENIED",
      reasonCode: "ADMIN_ACCESS_DENIED",
    });
  });

  it("validates exact searches, preserves deterministic pagination and rejects a tampered cursor", async () => {
    const repository = repositoryFixture();
    const audit = new MemoryAudit();
    const service = new AdminOrderService(
      repository,
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );
    vi.mocked(repository.list).mockResolvedValueOnce({
      metrics: orderMetrics,
      orders: [summary()],
      nextCursor: { createdAt: now, orderId: targetOrderId },
      totalCount: 2,
    });

    const first = await service.list(
      owner,
      { search: "ADMIN@EXAMPLE.TEST", status: "COMPLETED" },
      correlationId("admin-list"),
    );
    expect(repository.list).toHaveBeenCalledWith(
      expect.objectContaining({
        cursorDirection: "NEXT",
        filters: {
          exactCustomerEmail: "admin@example.test",
          status: "COMPLETED",
        },
        limit: 25,
        sort: "NEWEST",
      }),
    );
    expect(first.nextCursorValue).toBeTruthy();
    await service.list(
      owner,
      { search: "kr0000001" },
      correlationId("admin-reference-search"),
    );
    expect(repository.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filters: { exactOperatorReference: "KR0000001" },
      }),
    );
    const cursor = required(first.nextCursorValue);
    await service.list(
      owner,
      { cursor, search: "admin@example.test", status: "COMPLETED" },
      correlationId("admin-list-next"),
    );
    expect(repository.list).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cursor: { createdAt: now, orderId: targetOrderId },
      }),
    );
    await expect(
      service.list(
        owner,
        {
          cursor: `${cursor}x`,
          search: "admin@example.test",
          status: "COMPLETED",
        },
        correlationId("admin-list-bad"),
      ),
    ).rejects.toBeInstanceOf(AdminAccessError);
    await expect(
      service.list(
        owner,
        { search: "partial-customer" },
        correlationId("admin-list-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
  });

  it("supports exact order and date filters and enforces page bounds", async () => {
    const repository = repositoryFixture();
    const service = new AdminOrderService(
      repository,
      new MemoryAudit(),
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await service.list(
      owner,
      {
        fromDate: "2026-09-01",
        limit: 50,
        search: targetOrderId,
        toDate: "2026-09-02",
      },
      correlationId("admin-order-filter"),
    );
    expect(repository.list).toHaveBeenCalledWith({
      filters: {
        exactOrderId: targetOrderId,
        fromDate: "2026-09-01",
        toDate: "2026-09-02",
      },
      cursorDirection: "NEXT",
      limit: 50,
      sort: "NEWEST",
    });
    await expect(
      service.list(owner, { limit: 100 }, correlationId("admin-limit-invalid")),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await service.list(
      owner,
      { operationalView: "PROCESSING" },
      correlationId("admin-operational-view"),
    );
    expect(repository.list).toHaveBeenLastCalledWith({
      cursorDirection: "NEXT",
      filters: { operationalView: "PROCESSING" },
      limit: 25,
      sort: "NEWEST",
    });
    await service.list(
      owner,
      {
        customerId: targetOrderId,
        customerEmail: "ADMIN@EXAMPLE.TEST",
        fulfillmentStatus: "SUCCEEDED",
        limit: 10,
        operatorReference: "kr0000001",
        paymentStatus: "CAPTURED",
        procurementStatus: "SUCCEEDED",
        riskStatus: "APPROVED",
        sort: "OLDEST",
      },
      correlationId("admin-dimensional-filters"),
    );
    expect(repository.list).toHaveBeenLastCalledWith({
      cursorDirection: "NEXT",
      filters: {
        exactCustomerId: targetOrderId,
        exactCustomerEmail: "admin@example.test",
        exactOperatorReference: "KR0000001",
        fulfillmentStatus: "SUCCEEDED",
        paymentStatus: "CAPTURED",
        procurementStatus: "SUCCEEDED",
        riskStatus: "APPROVED",
      },
      limit: 10,
      sort: "OLDEST",
    });
    await expect(
      service.list(
        owner,
        { customerId: "not-a-customer-id" },
        correlationId("admin-customer-id-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await expect(
      service.list(
        owner,
        { operatorReference: "KR-PARTIAL" },
        correlationId("admin-reference-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await expect(
      service.list(
        owner,
        {
          operatorReference: "KR0000001",
          search: "KR0000002",
        },
        correlationId("admin-reference-conflict"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await expect(
      service.list(
        owner,
        { operationalView: "EVERYTHING" },
        correlationId("admin-operational-view-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await expect(
      service.list(
        owner,
        { paymentStatus: "PAID" },
        correlationId("admin-payment-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await expect(
      service.list(
        owner,
        { cursorDirection: "SIDEWAYS" },
        correlationId("admin-cursor-direction-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
    await expect(
      service.list(
        owner,
        { fromDate: "2026-09-03", toDate: "2026-09-02" },
        correlationId("admin-dates-invalid"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_INPUT_INVALID" });
  });

  it("makes missing orders enumeration-resistant and audits the denied read", async () => {
    const repository = repositoryFixture();
    vi.mocked(repository.findDetail).mockResolvedValueOnce(null);
    const audit = new MemoryAudit();
    const service = new AdminOrderService(
      repository,
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await expect(
      service.detail(owner, targetOrderId, correlationId("admin-idor")),
    ).rejects.toEqual(new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE"));
    expect(audit.events.at(-1)).toMatchObject({
      outcome: "DENIED",
      reasonCode: "ADMIN_RESOURCE_UNAVAILABLE",
    });
  });

  it("fails closed when protected-read audit persistence is unavailable", async () => {
    const repository = repositoryFixture();
    const failingAudit: AuditEventPort = {
      append: async () => {
        throw new Error("synthetic audit outage");
      },
    };
    const service = new AdminOrderService(
      repository,
      failingAudit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    await expect(
      service.list(owner, {}, correlationId("admin-audit-outage")),
    ).rejects.toThrow("synthetic audit outage");
  });

  it("denies reveal privilege escalation before reading order data", async () => {
    const repository = repositoryFixture();
    const service = new AdminOrderService(
      repository,
      new MemoryAudit(),
      hmacMaterial,
      "STAGING",
      () => now,
    );
    const support: AdminPrincipal = {
      ...owner,
      adminId: "admin-support",
      roles: ["SUPPORT"],
    };

    await expect(
      service.requestProductKeyReveal(
        support,
        targetOrderId,
        correlationId("admin-reveal-denied"),
      ),
    ).rejects.toMatchObject({ reasonCode: "ADMIN_ACCESS_DENIED" });
    expect(repository.findDetail).not.toHaveBeenCalled();
  });

  it("returns no key material and keeps admin reveal fail-closed after authorization", async () => {
    const repository = repositoryFixture();
    const audit = new MemoryAudit();
    const service = new AdminOrderService(
      repository,
      audit,
      hmacMaterial,
      "STAGING",
      () => now,
    );

    const detail = await service.detail(
      owner,
      targetOrderId,
      correlationId("admin-detail"),
    );
    expect(JSON.stringify(detail)).not.toMatch(
      /ciphertext|nonce|wrapped|TEST-[A-Z0-9-]+/u,
    );
    await expect(
      service.requestProductKeyReveal(
        owner,
        targetOrderId,
        correlationId("admin-reveal"),
      ),
    ).resolves.toEqual({
      available: false,
      reasonCode: "ADMIN_KEY_REVEAL_NOT_ENABLED",
    });
    expect(audit.events.at(-1)).toMatchObject({
      eventType: "ADMIN_ACTION",
      outcome: "DENIED",
      reasonCode: "ADMIN_KEY_REVEAL_NOT_ENABLED",
    });
  });
});

class MemoryAudit implements AuditEventPort {
  public readonly events: AuditEvent[] = [];
  public async append(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}

const repositoryFixture = (): AdminOrderReadRepository => ({
  dashboard: vi.fn(async () => ({
    attentionOrders: 0,
    failedOrders: 0,
    processingOrders: 1,
    recentOrders: [summary()],
    revenueByCurrency: [{ amountMinor: "2199", currency: "EUR" }],
    topProducts: [
      {
        productId: "10000000-0000-4000-8000-000000000001",
        productTitle: "Arena Eleven",
        purchasedQuantity: 1,
      },
    ],
    totalOrders: 1,
  })),
  findDetail: vi.fn(async () => detail()),
  findSummary: vi.fn(async () => summary()),
  list: vi.fn(async () => ({
    metrics: orderMetrics,
    orders: [summary()],
    totalCount: 1,
  })),
});

const orderMetrics = {
  attentionOrders: 0,
  failedOrders: 0,
  processingOrders: 1,
  totalOrders: 1,
};

const summary = () => ({
  amountMinor: "2199",
  createdAt: now,
  currency: "EUR",
  customerAccessConfirmed: false,
  customerEmail: "admin@example.test",
  fulfillmentStatus: "PENDING",
  orderId: targetOrderId,
  operatorReference: "KR0000001",
  paymentStatus: "CAPTURED",
  procurementStatus: "SUCCEEDED",
  productPlatform: "WINDOWS",
  productTitle: "Arena Eleven",
  quantity: 1,
  riskStatus: "APPROVED",
  status: "FULFILLMENT_PENDING",
  updatedAt: now,
});
const detail = (): AdminOrderDetail => ({
  ...summary(),
  correlationId: "corr-admin",
  customerId: "10000000-0000-4000-8000-000000000001",
  deliveryState: "PENDING",
  encryptedSecretAvailable: true,
  externalSupplierOrderId: "supplier-order-safe-reference",
  fulfillmentOperationStatus: "DELIVERY_PENDING",
  guestClaimStatus: "NOT_AVAILABLE",
  history: [],
  invoiceStatus: "NOT_AVAILABLE",
  promotion: null,
  retrievalState: "RETRIEVED",
  supplierId: "supplier-reference",
});
const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Expected value");
  return value;
};
