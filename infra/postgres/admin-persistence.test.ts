import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  adminReportAreas,
  correlationId,
  hashAdminPassword,
  hashAdminSession,
  orderId,
  type AdminReportArea,
} from "../../packages/platform/src/contracts.js";
import { buildReportView } from "../admin/admin-report-model.js";
import {
  PostgresAdminOrderReadRepository,
  PostgresAdminPasswordCredentialRepository,
  PostgresAdminPasswordResetRepository,
  PostgresAdminSessionRepository,
  PostgresAdminStaffRepository,
} from "./admin-repositories.js";
import { PostgresAdminOperationsRepository } from "./admin-operations-repository.js";
import { PostgresAdminSupplierMutationRepository } from "./admin-supplier-repository.js";
import { loadMigrations } from "./migrations.js";
import { PostgresTestDatabase } from "./test-database.js";

const connectionString = process.env.KEYCORE_TEST_DATABASE_URL;
const describePostgres = connectionString ? describe : describe.skip;
const now = new Date("2026-09-02T10:00:00.000Z");
const hmacMaterial = [
  "postgres-admin",
  "material-longer-than-thirty-two-bytes",
].join("-");

describePostgres("secure admin PostgreSQL persistence", () => {
  it("filters Audit events by Berlin calendar day across the spring time change", async () => {
    const database = await initDatabase();
    try {
      const before = new Date("2026-03-28T22:59:59Z");
      const first = new Date("2026-03-28T23:00:00Z");
      const last = new Date("2026-03-29T21:59:59Z");
      const after = new Date("2026-03-29T22:00:00Z");
      await database.query(
        `INSERT INTO audit_events (event_type, timestamp_utc, actor, correlation_id, entity, environment, outcome, reason_code)
         SELECT 'AUTH_SECURITY_EVENT', event_time, '{"id":"synthetic-auditor","type":"ADMIN"}',
           'audit-time-test', '{"id":"admin-portal","type":"ADMIN_PORTAL"}', 'STAGING', 'SUCCEEDED', 'ADMIN_AUTHENTICATED'
         FROM unnest($1::timestamptz[]) AS events(event_time)`,
        [[before, first, last, after]],
      );
      const repository = new PostgresAdminStaffRepository(database);
      const filters = { from: "2026-03-29", to: "2026-03-29" };
      const page = await repository.listAudit({ filters, limit: 1 });
      expect(page.entries.map((entry) => entry.timestampUtc)).toEqual([last]);
      if (!page.nextCursor) throw new Error("Expected a second Audit page");
      const next = await repository.listAudit({
        filters,
        limit: 1,
        after: page.nextCursor,
      });
      expect(next.entries.map((entry) => entry.timestampUtc)).toEqual([first]);
      expect(next.nextCursor).toBeUndefined();
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("reports dated financial events by Berlin calendar day without counting replays or unknown partial amounts", async () => {
    const database = await initDatabase();
    try {
      const product = await insertProduct(database);
      const createdAt = new Date("2026-08-31T19:00:00Z");
      const refunded = await insertOrder(database, product, null, {
        createdAt,
        paymentStatus: "REFUNDED",
        amountMinor: 2499,
      });
      const partial = await insertOrder(database, product, null, {
        createdAt,
        paymentStatus: "PARTIALLY_REFUNDED",
        amountMinor: 1599,
      });
      const outside = await insertOrder(database, product, null, {
        createdAt,
        amountMinor: 699,
      });
      await insertOrder(database, product, null, {
        createdAt,
        amountMinor: 799,
      });
      await database.query(
        `INSERT INTO order_transition_history(
          order_id, from_status, to_status, from_payment_status, to_payment_status,
          reason_code, correlation_id, actor_type, occurred_at
        ) VALUES
          ($1, 'AWAITING_PAYMENT', 'PAYMENT_CAPTURED', 'PENDING', 'CAPTURED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-08-31T22:00:00Z'),
          ($1, 'PAYMENT_CAPTURED', 'FULFILLMENT_PENDING', 'CAPTURED', 'CAPTURED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-09-01T04:00:00Z'),
          ($1, 'REFUND_PENDING', 'REFUNDED', 'CAPTURED', 'REFUNDED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-09-01T22:00:00Z'),
          ($2, 'AWAITING_PAYMENT', 'PAYMENT_CAPTURED', 'PENDING', 'CAPTURED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-09-02T18:00:00Z'),
          ($2, 'COMPLETED', 'COMPLETED', 'CAPTURED', 'PARTIALLY_REFUNDED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-09-02T21:59:59Z'),
          ($3, 'AWAITING_PAYMENT', 'PAYMENT_CAPTURED', 'PENDING', 'CAPTURED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-08-31T21:59:59Z'),
          ($3, 'AWAITING_PAYMENT', 'PAYMENT_CAPTURED', 'PENDING', 'CAPTURED', 'ADMIN_TEST_FIXTURE', 'finance-test', 'SYSTEM', '2026-09-01T07:00:00Z')`,
        [refunded, partial, outside],
      );
      const repository = new PostgresAdminOperationsRepository(database);
      const period = await repository.financeActivity({
        from: "2026-09-01",
        to: "2026-09-02",
      });
      expect(period.daily).toEqual([
        {
          date: "2026-09-01",
          currency: "EUR",
          capturedAmountMinor: "2499",
          capturedOrders: 1,
          refundedAmountMinor: "0",
          refundedOrders: 0,
          partiallyRefundedOrders: 0,
        },
        {
          date: "2026-09-02",
          currency: "EUR",
          capturedAmountMinor: "1599",
          capturedOrders: 1,
          refundedAmountMinor: "2499",
          refundedOrders: 1,
          partiallyRefundedOrders: 1,
        },
      ]);
      expect(period.recent).toHaveLength(4);
      expect(period.recent[0]).toMatchObject({
        orderId: partial,
        kind: "PARTIALLY_REFUNDED",
        amountMinor: null,
        orderReference: expect.stringMatching(/^KR/u),
      });
      expect(period.recent[0]?.occurredAt).toEqual(
        new Date("2026-09-02T21:59:59Z"),
      );
      await expect(
        repository.financeActivity({ from: "2026-08-31", to: "2026-08-31" }),
      ).resolves.toMatchObject({
        daily: [
          { date: "2026-08-31", capturedOrders: 1, capturedAmountMinor: "699" },
        ],
      });
      await expect(repository.financeSummary()).resolves.toMatchObject([
        { currency: "EUR", capturedOrders: 4, capturedAmountMinor: "5596" },
      ]);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("reserves 1001 for the staging owner and allocates staff IDs from 1002", async () => {
    const database = await initDatabase();
    try {
      const ownerId = randomUUID();
      await database.query(
        `INSERT INTO admin_identities(id, provider, provider_subject, display_name, status, created_at, updated_at)
         VALUES ($1, 'STAGING_SYNTHETIC', 'keyrano-staging-project-owner', 'Staging Project Owner', 'ACTIVE', $2, $2)`,
        [ownerId, now],
      );
      const repository = new PostgresAdminStaffRepository(database);
      const staffIds = [randomUUID(), randomUUID()];
      const context = {
        actorId: ownerId,
        at: now,
        correlationId: correlationId("corr-auto-employee-number"),
        environment: "CI" as const,
      };
      for (const id of staffIds) {
        await expect(
          repository.create(
            {
              adminId: id,
              displayName: "Synthetic Staff",
              emailNormalized: null,
              firstName: "Synthetic",
              lastName: "Staff",
              role: "SUPPORT",
            },
            context,
          ),
        ).resolves.toBe("UPDATED");
      }
      const summaries = await repository.findSupportActors([
        ownerId,
        ...staffIds,
      ]);
      const numbers = new Map(
        summaries.map((staff) => [staff.adminId, staff.employeeNumber]),
      );
      expect([ownerId, ...staffIds].map((id) => numbers.get(id))).toEqual([
        "1001",
        "1002",
        "1003",
      ]);
      const migration = (await loadMigrations()).find(
        ({ version }) => version === "037",
      );
      if (!migration) throw new Error("Missing employee-number migration");
      await database.query(migration.downSql);
      expect(
        (await repository.findSupportActors([ownerId]))[0]?.employeeNumber,
      ).toBeNull();
      await database.query(migration.upSql);
      const restored = await repository.findSupportActors([
        ownerId,
        ...staffIds,
      ]);
      expect(restored.map((staff) => staff.employeeNumber).sort()).toEqual([
        "1001",
        "1002",
        "1003",
      ]);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("persists only a hashed admin session and returns active roles", async () => {
    const database = await initDatabase();
    try {
      const rawSession = "postgres-admin-session-1234567890abcdef";
      const adminId = await insertAdmin(
        database,
        hashAdminSession(rawSession, hmacMaterial),
      );
      const repository = new PostgresAdminSessionRepository(database);

      await expect(
        repository.findByHash(hashAdminSession(rawSession, hmacMaterial)),
      ).resolves.toMatchObject({
        adminId,
        identityStatus: "ACTIVE",
        roles: ["PROJECT_OWNER"],
      });
      const stored = await database.query<{ readonly session_hash: string }>(
        "SELECT session_hash FROM admin_sessions WHERE admin_id = $1",
        [adminId],
      );
      expect(stored.rows[0]?.session_hash).toMatch(/^[a-f0-9]{64}$/u);
      expect(stored.rows[0]?.session_hash).not.toBe(rawSession);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("searches and hydrates orders without selecting fulfillment secret material", async () => {
    const database = await initDatabase();
    try {
      const customerId = randomUUID();
      const productId = await insertProduct(database);
      await database.query(
        `INSERT INTO keycore_customers(id, email_normalized, email_verification_state, record_version, created_at, updated_at) VALUES ($1, 'admin-customer@example.test', 'VERIFIED', 1, $2, $2)`,
        [customerId, now],
      );
      const createdOrderId = await insertOrder(database, productId, customerId);
      await insertConfirmedCustomerAccess(database, createdOrderId, customerId);
      await database.query(
        `INSERT INTO order_transition_history(order_id, from_status, to_status, reason_code, correlation_id, actor_type, occurred_at) VALUES ($1, NULL, 'FULFILLMENT_PENDING', 'ADMIN_TEST_FIXTURE', 'corr-admin-pg', 'SYSTEM', $2)`,
        [createdOrderId, now],
      );
      const repository = new PostgresAdminOrderReadRepository(database);

      const page = await repository.list({
        cursorDirection: "NEXT",
        filters: { exactCustomerEmail: "admin-customer@example.test" },
        limit: 25,
        sort: "NEWEST",
      });
      expect(page.orders).toHaveLength(1);
      expect(page.orders[0]).toMatchObject({
        orderId: orderId(createdOrderId),
        operatorReference: expect.stringMatching(/^KR[0-9A-F]{7}$/u),
        customerAccessConfirmed: true,
        productPlatform: "WINDOWS",
        productTitle: "Admin Persistence Product",
      });
      expect(page).toMatchObject({
        metrics: {
          attentionOrders: 0,
          failedOrders: 0,
          processingOrders: 1,
          totalOrders: 1,
        },
        totalCount: 1,
      });
      const operatorReference = page.orders[0]?.operatorReference;
      if (!operatorReference) throw new Error("Operator reference unavailable");
      const byReference = await repository.list({
        cursorDirection: "NEXT",
        filters: { exactOperatorReference: operatorReference },
        limit: 10,
        sort: "NEWEST",
      });
      expect(byReference.orders.map((item) => item.orderId)).toEqual([
        orderId(createdOrderId),
      ]);
      const combined = await repository.list({
        cursorDirection: "NEXT",
        filters: {
          exactCustomerEmail: "admin-customer@example.test",
          exactOperatorReference: operatorReference,
          fulfillmentStatus: "PENDING",
          paymentStatus: "CAPTURED",
        },
        limit: 10,
        sort: "NEWEST",
      });
      expect(combined.orders.map((item) => item.orderId)).toEqual([
        orderId(createdOrderId),
      ]);
      const dimensional = await repository.list({
        cursorDirection: "NEXT",
        filters: {
          fulfillmentStatus: "PENDING",
          paymentStatus: "CAPTURED",
          procurementStatus: "SUCCEEDED",
          riskStatus: "APPROVED",
        },
        limit: 10,
        sort: "OLDEST",
      });
      expect(dimensional.orders.map((item) => item.orderId)).toContain(
        orderId(createdOrderId),
      );
      const processing = await repository.list({
        cursorDirection: "NEXT",
        filters: { operationalView: "PROCESSING" },
        limit: 25,
        sort: "NEWEST",
      });
      expect(processing.orders.map((item) => item.orderId)).toContain(
        orderId(createdOrderId),
      );
      const failed = await repository.list({
        cursorDirection: "NEXT",
        filters: { operationalView: "FAILED" },
        limit: 25,
        sort: "NEWEST",
      });
      expect(failed.orders).toHaveLength(0);
      const detail = await repository.findDetail(orderId(createdOrderId));
      expect(detail).toMatchObject({
        encryptedSecretAvailable: false,
        history: [{ reasonCode: "ADMIN_TEST_FIXTURE" }],
        invoiceStatus: "NOT_AVAILABLE",
        operatorReference,
      });
      expect(JSON.stringify(detail)).not.toMatch(
        /ciphertext|encryption_nonce|wrapped_data_encryption_key/iu,
      );
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("histories roles and grants, revokes sessions and protects the final active owner", async () => {
    const database = await initDatabase();
    try {
      const ownerId = await insertAdmin(database, "a".repeat(64));
      const repository = new PostgresAdminStaffRepository(database);
      const context = {
        actorId: ownerId,
        at: now,
        correlationId: correlationId("corr-admin-staff-pg"),
        environment: "CI" as const,
      };

      await expect(
        repository.setStatus(ownerId, "DISABLED", context),
      ).resolves.toBe("LAST_OWNER_PROTECTED");
      await expect(
        database.query<{ reason_code: string; outcome: string }>(
          `SELECT reason_code, outcome FROM audit_events WHERE entity->>'id' = $1 ORDER BY timestamp_utc DESC, id DESC LIMIT 1`,
          [ownerId],
        ),
      ).resolves.toMatchObject({
        rows: [
          {
            outcome: "DENIED",
            reason_code: "ADMIN_LAST_OWNER_PROTECTED",
          },
        ],
      });
      const targetId = randomUUID();
      await expect(
        repository.create(
          {
            adminId: targetId,
            displayName: "Ada Lovelace",
            emailNormalized: "ada@example.test",
            firstName: "Ada",
            lastName: "Lovelace",
            role: "SUPPORT",
          },
          context,
        ),
      ).resolves.toBe("UPDATED");
      await database.query(
        `INSERT INTO admin_sessions(id, admin_id, session_hash, assurance, issued_at, expires_at) VALUES ($1, $2, $3, 'STAGING_SYNTHETIC', $4, $5)`,
        [
          randomUUID(),
          targetId,
          "b".repeat(64),
          now,
          new Date(now.getTime() + 60_000),
        ],
      );

      const firstStaffPage = await repository.list({
        filters: {},
        limit: 1,
        searchRoles: [],
        includeActivity: true,
      });
      expect(firstStaffPage).toMatchObject({
        staff: [{ adminId: targetId }],
        totalCount: 2,
        metrics: {
          total: 2,
          active: 2,
          additional: 0,
          roles: { SUPPORT: 1, PROJECT_OWNER: 1 },
        },
        activity: [
          { displayName: "Ada Lovelace", reasonCode: "ADMIN_STAFF_CREATED" },
        ],
      });
      await expect(
        repository.list({
          filters: {},
          limit: 1,
          after: targetId,
          searchRoles: [],
          includeActivity: false,
        }),
      ).resolves.toMatchObject({
        staff: [{ adminId: ownerId }],
        totalCount: 2,
        activity: [],
      });
      await expect(
        repository.list({
          filters: { search: "LovElaCe", status: "ACTIVE", role: "SUPPORT" },
          limit: 25,
          searchRoles: [],
          includeActivity: false,
        }),
      ).resolves.toMatchObject({
        staff: [{ adminId: targetId }],
        totalCount: 1,
        metrics: { total: 2 },
      });
      await expect(
        repository.list({
          filters: { search: "%_" },
          limit: 25,
          searchRoles: [],
          includeActivity: false,
        }),
      ).resolves.toMatchObject({ staff: [], totalCount: 0 });

      await expect(
        repository.grantPermission(
          targetId,
          "AUDIT_VIEW",
          "Synthetic UAT duty",
          context,
        ),
      ).resolves.toBe("UPDATED");
      await expect(
        repository.grantPermission(
          targetId,
          "AUDIT_VIEW",
          "Synthetic UAT duty",
          context,
        ),
      ).resolves.toBe("UNCHANGED");
      let detail = await repository.findDetail(targetId);
      expect(detail?.effectiveCapabilities).toEqual([
        "ADMIN_ACCESS",
        "AUDIT_VIEW",
        "CUSTOMER_VIEW",
        "ORDER_VIEW",
        "SUPPORT_MANAGE",
        "SUPPORT_VIEW",
      ]);
      expect(detail?.permissionHistory).toHaveLength(1);
      expect(
        (
          await database.query<{ revoked_at: Date | null }>(
            `SELECT revoked_at FROM admin_sessions WHERE admin_id = $1`,
            [targetId],
          )
        ).rows[0]?.revoked_at,
      ).toEqual(now);

      await expect(
        repository.revokePermission(targetId, "AUDIT_VIEW", context),
      ).resolves.toBe("UPDATED");
      await expect(
        repository.changeRole(targetId, "FINANCE", context),
      ).resolves.toBe("UPDATED");
      detail = await repository.findDetail(targetId);
      expect(detail?.role).toBe("FINANCE");
      expect(detail?.activeIndividualCapabilities).toEqual([]);
      expect(detail?.roleHistory).toHaveLength(2);
      expect(
        detail?.roleHistory.filter((entry) => entry.revokedAt === null),
      ).toHaveLength(1);
      expect(detail?.permissionHistory[0]?.revokedAt).toEqual(now);
      const audit = await repository.listAudit({
        filters: { entityId: targetId },
        limit: 20,
      });
      expect(audit.entries.map((entry) => entry.reasonCode)).toEqual(
        expect.arrayContaining([
          "ADMIN_STAFF_CREATED",
          "ADMIN_PERMISSION_GRANTED",
          "ADMIN_PERMISSION_REVOKED",
          "ADMIN_ROLE_CHANGED",
        ]),
      );
      expect(JSON.stringify(audit.entries)).not.toMatch(
        /session_hash|cookie|authorization|TEST-[A-Z0-9-]+/iu,
      );
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("enrolls and updates staff, then deletes only disabled accounts without removing their audit trail", async () => {
    const database = await initDatabase();
    try {
      const ownerId = await insertAdmin(database, "a".repeat(64));
      const id = randomUUID();
      const staff = new PostgresAdminStaffRepository(database);
      const reset = new PostgresAdminPasswordResetRepository(database);
      const credentials = new PostgresAdminPasswordCredentialRepository(
        database,
      );
      const context = {
        actorId: ownerId,
        at: now,
        correlationId: correlationId("corr-admin-staff-lifecycle"),
        environment: "STAGING" as const,
      };
      const original = {
        displayName: "Synthetic Staff",
        firstName: "Synthetic",
        lastName: "Staff",
        emailNormalized: "staff@example.test",
      };
      await expect(
        staff.create({ ...original, adminId: id, role: "SUPPORT" }, context),
      ).resolves.toBe("UPDATED");
      await expect(staff.deleteDisabledProfile(id, context)).resolves.toBe(
        "DELETE_BLOCKED",
      );
      await expect(staff.findDetail(id)).resolves.toMatchObject({
        status: "ACTIVE",
      });

      const invitation = {
        emailNormalized: original.emailNormalized,
        expiresAt: new Date(now.getTime() + 45 * 60_000),
        issuedAt: now,
        resetId: randomUUID(),
        throttleSince: new Date(now.getTime() - 5 * 60_000),
        tokenHash: "b".repeat(64),
      };
      const passwordHash = await hashAdminPassword(
        ["synthetic", "staff", "password"].join("-"),
      );
      await expect(reset.begin(invitation)).resolves.toEqual({
        status: "IGNORED",
      });
      await expect(
        reset.begin({ ...invitation, targetAdminId: ownerId }),
      ).resolves.toEqual({ status: "IGNORED" });
      await expect(
        reset.begin({ ...invitation, targetAdminId: id }),
      ).resolves.toMatchObject({ status: "ISSUED", adminId: id });
      const complete = {
        completedAt: new Date(now.getTime() + 1_000),
        passwordHash,
        tokenHash: invitation.tokenHash,
      };
      await expect(reset.complete(complete)).resolves.toEqual({ adminId: id });
      await expect(reset.complete(complete)).resolves.toBeNull();
      const session = {
        adminId: id,
        emailNormalized: original.emailNormalized,
        passwordHash,
        issuedAt: complete.completedAt,
        expiresAt: invitation.expiresAt,
        sessionHash: "e".repeat(64),
      };
      await expect(credentials.issueSession(session)).resolves.toBe(true);
      await expect(
        database.query(
          "SELECT 1 FROM admin_password_credentials WHERE admin_id = $1",
          [id],
        ),
      ).resolves.toMatchObject({ rowCount: 1 });

      const later = new Date(now.getTime() + 6 * 60_000);
      const pending = {
        ...invitation,
        issuedAt: later,
        throttleSince: new Date(later.getTime() - 5 * 60_000),
        resetId: randomUUID(),
        tokenHash: "c".repeat(64),
      };
      await expect(reset.begin(pending)).resolves.toMatchObject({
        status: "ISSUED",
      });
      const changed = {
        ...original,
        displayName: "Synthetic Example",
        lastName: "Example",
        emailNormalized: "changed@example.test",
      };
      const updated = { ...context, at: new Date(later.getTime() + 1_000) };
      await expect(staff.updateProfile(id, changed, updated)).resolves.toBe(
        "UPDATED",
      );
      await expect(staff.findDetail(id)).resolves.toMatchObject(changed);
      await expect(
        credentials.issueSession({ ...session, sessionHash: "f".repeat(64) }),
      ).resolves.toBe(false);
      await expect(
        database.query(
          "SELECT revoked_at FROM admin_sessions WHERE admin_id = $1",
          [id],
        ),
      ).resolves.toMatchObject({ rows: [{ revoked_at: updated.at }] });
      await expect(
        reset.complete({
          ...complete,
          completedAt: updated.at,
          tokenHash: pending.tokenHash,
        }),
      ).resolves.toBeNull();
      await expect(
        database.query(
          "SELECT 1 FROM admin_password_credentials WHERE admin_id = $1",
          [id],
        ),
      ).resolves.toMatchObject({ rowCount: 0 });

      await expect(staff.setStatus(id, "DISABLED", updated)).resolves.toBe(
        "UPDATED",
      );
      await expect(
        reset.begin({
          ...invitation,
          emailNormalized: changed.emailNormalized,
          targetAdminId: id,
        }),
      ).resolves.toEqual({ status: "IGNORED" });
      await expect(staff.deleteDisabledProfile(id, updated)).resolves.toBe(
        "UPDATED",
      );
      await expect(staff.findDetail(id)).resolves.toBeNull();
      await expect(
        database.query(
          "SELECT 1 FROM admin_password_reset_requests WHERE admin_id = $1",
          [id],
        ),
      ).resolves.toMatchObject({ rowCount: 0 });
      await expect(staff.deleteDisabledProfile(ownerId, updated)).resolves.toBe(
        "DELETE_BLOCKED",
      );
      const audit = await staff.listAudit({
        filters: { entityId: id },
        limit: 20,
      });
      expect(audit.entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            reasonCode: "ADMIN_STAFF_DELETE_DENIED",
            outcome: "DENIED",
          }),
          expect.objectContaining({
            reasonCode: "ADMIN_STAFF_DELETED",
            outcome: "SUCCEEDED",
          }),
          expect.objectContaining({
            reasonCode: "ADMIN_STAFF_PROFILE_UPDATED",
            outcome: "SUCCEEDED",
          }),
        ]),
      );
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("projects bounded operational admin pages without secret-bearing columns", async () => {
    const database = await initDatabase();
    try {
      const customerId = randomUUID();
      const customerWithoutOrdersId = randomUUID();
      const productId = await insertProduct(database);
      const recentRegistration = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await database.query(
        `INSERT INTO keycore_customers(id, email_normalized, email_verification_state, record_version, created_at, updated_at) VALUES ($1, 'operations-customer@example.test', 'VERIFIED', 1, $2, $2)`,
        [customerId, recentRegistration],
      );
      await database.query(
        `INSERT INTO keycore_customers(id, email_normalized, email_verification_state, record_version, created_at, updated_at) VALUES ($1, 'customer-without-orders@example.test', 'UNVERIFIED', 1, $2, $2)`,
        [customerWithoutOrdersId, new Date("2025-08-15T09:00:00.000Z")],
      );
      const createdOrderId = await insertOrder(database, productId, customerId);
      const sameEmailGuestOrderId = await insertOrder(
        database,
        productId,
        null,
        {
          amountMinor: 999,
          checkoutEmail: "customer-without-orders@example.test",
        },
      );
      const supportId = randomUUID();
      await database.query(
        `INSERT INTO support_cases(id, customer_id, order_id, category, status, priority, source, resolution_code, record_version, correlation_id, created_at, updated_at, resolved_at, closed_at) VALUES ($1, $2, $3, 'ORDER_STATUS', 'OPEN', 'NORMAL', 'CUSTOMER', NULL, 1, 'admin-operations-pg', $4, $4, NULL, NULL)`,
        [supportId, customerId, createdOrderId, now],
      );
      const repository = new PostgresAdminOperationsRepository(database);

      await expect(
        repository.listCustomers({
          limit: 25,
          search: "operations-customer",
          sort: "NEWEST",
        }),
      ).resolves.toMatchObject({
        items: [
          {
            customerId,
            lastOrderReference: expect.stringMatching(/^KR/u),
            orderCount: 1,
            verificationState: "VERIFIED",
          },
        ],
        metrics: {
          capturedPaymentVolumes: [
            {
              amountMinor: "2199",
              currency: "EUR",
            },
          ],
          customersWithOrders: 1,
          newCustomersLast30Days: 1,
          totalCustomers: 2,
          verifiedCustomers: 1,
        },
        totalCount: 1,
      });
      await expect(
        repository.listCustomers({
          limit: 25,
          orderPresence: "WITHOUT_ORDERS",
          sort: "EMAIL_ASC",
          status: "UNVERIFIED",
        }),
      ).resolves.toMatchObject({
        items: [
          {
            customerId: customerWithoutOrdersId,
            lastOrderAt: null,
            lastOrderReference: null,
            orderCount: 0,
          },
        ],
        metrics: {
          capturedPaymentVolumes: [
            {
              amountMinor: "2199",
              currency: "EUR",
            },
          ],
          customersWithOrders: 1,
          newCustomersLast30Days: 1,
          totalCustomers: 2,
          verifiedCustomers: 1,
        },
        totalCount: 1,
      });
      await expect(
        repository.listCustomers({
          limit: 25,
          registrationWindow: "LAST_30_DAYS",
          sort: "NEWEST",
        }),
      ).resolves.toMatchObject({
        items: [{ customerId, orderCount: 1 }],
        totalCount: 1,
      });
      await expect(
        repository.listCustomers({
          limit: 25,
          orderPresence: "WITH_CAPTURED_PAYMENT",
          sort: "NEWEST",
        }),
      ).resolves.toMatchObject({
        items: [{ customerId, orderCount: 1 }],
        totalCount: 1,
      });
      await expect(repository.findCustomer(customerId)).resolves.toMatchObject({
        customerId,
        email: "operations-customer@example.test",
        orderCount: 1,
      });
      await expect(
        repository.findCustomer(customerWithoutOrdersId),
      ).resolves.toMatchObject({
        customerId: customerWithoutOrdersId,
        lastOrderAt: null,
        lastOrderReference: null,
        orderCount: 0,
      });
      const orderRepository = new PostgresAdminOrderReadRepository(database);
      await expect(
        orderRepository.list({
          cursorDirection: "NEXT",
          filters: { exactCustomerId: customerWithoutOrdersId },
          limit: 10,
          sort: "NEWEST",
        }),
      ).resolves.toMatchObject({ orders: [], totalCount: 0 });
      await expect(
        orderRepository.list({
          cursorDirection: "NEXT",
          filters: {
            exactCustomerEmail: "customer-without-orders@example.test",
          },
          limit: 10,
          sort: "NEWEST",
        }),
      ).resolves.toMatchObject({
        orders: [{ orderId: sameEmailGuestOrderId }],
        totalCount: 1,
      });
      await expect(
        orderRepository.list({
          cursorDirection: "NEXT",
          filters: { exactCustomerId: customerId },
          limit: 10,
          sort: "NEWEST",
        }),
      ).resolves.toMatchObject({
        orders: [{ orderId: createdOrderId }],
        totalCount: 1,
      });
      await expect(
        repository.listProducts({
          limit: 25,
          search: "Admin Persistence",
          sort: "TITLE_ASC",
        }),
      ).resolves.toMatchObject({
        items: [
          { active: true, productId, title: "Admin Persistence Product" },
        ],
      });
      await expect(
        repository.listProducts({
          limit: 25,
          platform: "windows",
          sort: "TITLE_ASC",
        }),
      ).resolves.toMatchObject({ items: [{ productId }] });
      await expect(
        repository.listSuppliers({ limit: 25 }),
      ).resolves.toMatchObject({
        items: [],
        metrics: {
          suppliersRequiringAttention: 0,
          suppliersWithOffers: 0,
          suppliersWithProducts: 0,
          totalSuppliers: 0,
        },
        totalCount: 0,
      });
      await expect(
        repository.listSupportCases({ limit: 25, status: "OPEN" }),
      ).resolves.toMatchObject({
        items: [
          {
            caseId: supportId,
            customerEmail: "operations-customer@example.test",
            orderId: createdOrderId,
          },
        ],
      });
      await expect(repository.financeSummary()).resolves.toMatchObject([
        { capturedAmountMinor: "3198", capturedOrders: 2, currency: "EUR" },
      ]);
      await expect(
        repository.reportAggregates(
          { from: "2026-09-02", to: "2026-09-02" },
          [
            "orders",
            "customers",
            "catalog",
            "suppliers",
            "promotions",
            "support",
            "fraud",
            "finance",
          ],
          true,
        ),
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "orders",
            bucket: "group",
            label: "FULFILLMENT_PENDING",
            count: 2,
          }),
          expect.objectContaining({ kind: "guest", bucket: "total", count: 1 }),
          expect.objectContaining({
            kind: "support",
            bucket: "group",
            label: "OPEN",
            count: 1,
          }),
        ]),
      );
      const controls = await repository.listOperationsControls();
      expect(controls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            capability: "PROCUREMENT_CREATE",
            recordVersion: expect.any(Number),
            state: "ENABLED",
          }),
        ]),
      );
      expect(
        JSON.stringify({
          customers: await repository.listCustomers({
            limit: 25,
            sort: "NEWEST",
          }),
          products: await repository.listProducts({
            limit: 25,
            sort: "TITLE_ASC",
          }),
          support: await repository.listSupportCases({ limit: 25 }),
        }),
      ).not.toMatch(/ciphertext|session_hash|claim_code|verification_token/iu);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("aggregates supplier products and offers independently at realistic scale", async () => {
    const database = await initDatabase();
    try {
      const supplierId = randomUUID();
      await database.query(
        `INSERT INTO suppliers(id, supplier_code, display_name) VALUES ($1, 'scale-supplier', 'Scale Supplier')`,
        [supplierId],
      );
      await database.query(
        `INSERT INTO supplier_products(supplier_id, supplier_product_id, title)
         SELECT $1, 'scale-product-' || ordinal, 'Scale Product ' || ordinal
         FROM generate_series(1, 3000) ordinal`,
        [supplierId],
      );
      await database.query(
        `INSERT INTO supplier_offers(supplier_id, supplier_product_id, supplier_offer_id, active)
         SELECT $1, product.id, 'scale-offer-' || row_number() OVER (ORDER BY product.id),
           row_number() OVER (ORDER BY product.id) % 4 <> 0
         FROM supplier_products product
         WHERE product.supplier_id = $1`,
        [supplierId],
      );

      await database.transaction(async (client) => {
        await client.query("SET LOCAL statement_timeout = '1500ms'");
        const repository = new PostgresAdminOperationsRepository(client);
        await expect(
          repository.listSuppliers({ limit: 25 }),
        ).resolves.toMatchObject({
          items: [
            expect.objectContaining({
              availableOfferCount: 0,
              currentOfferCount: 2250,
              productCount: 3000,
              supplierId,
            }),
          ],
          metrics: {
            suppliersWithOffers: 1,
            suppliersWithProducts: 1,
            totalSuppliers: 1,
          },
          totalCount: 1,
        });
      });
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("creates and renames an inert supplier with idempotency, versioning and audit", async () => {
    const database = await initDatabase();
    try {
      const repository = new PostgresAdminSupplierMutationRepository(database);
      const supplierId = randomUUID();
      const operationId = randomUUID();
      const context = {
        actorId: randomUUID(),
        at: now,
        correlationId: correlationId("corr-admin-supplier-pg"),
        environment: "STAGING" as const,
      };
      const createInput = {
        displayName: "Zweiter Testlieferant",
        operationId,
        supplierCode: `admin-supplier-${operationId}`,
        supplierId,
      };

      await expect(repository.create(createInput, context)).resolves.toEqual({
        status: "CREATED",
        supplierId,
      });
      await expect(
        repository.create(
          { ...createInput, supplierId: randomUUID() },
          context,
        ),
      ).resolves.toEqual({ status: "IDEMPOTENT", supplierId });
      await expect(
        repository.rename(
          {
            displayName: "Umbenannter Testlieferant",
            expectedVersion: 1,
            supplierId,
          },
          context,
        ),
      ).resolves.toBe("UPDATED");
      await expect(
        repository.rename(
          {
            displayName: "Veralteter Schreibversuch",
            expectedVersion: 1,
            supplierId,
          },
          context,
        ),
      ).resolves.toBe("STALE");

      const operations = new PostgresAdminOperationsRepository(database);
      await expect(
        operations.listSuppliers({
          limit: 25,
          search: "Umbenannter Testlieferant",
          sort: "NAME_ASC",
        }),
      ).resolves.toMatchObject({
        items: [
          {
            displayName: "Umbenannter Testlieferant",
            integration: null,
            productCount: 0,
            recordVersion: 2,
            supplierId,
          },
        ],
        metrics: {
          suppliersWithOffers: 0,
          suppliersWithProducts: 0,
          totalSuppliers: 1,
        },
        totalCount: 1,
      });
      await expect(
        database.query(
          `SELECT id FROM supplier_integrations WHERE supplier_id = $1::uuid`,
          [supplierId],
        ),
      ).resolves.toMatchObject({ rowCount: 0 });

      const integrationId = randomUUID();
      const integrationOperationId = randomUUID();
      await expect(
        repository.configureIntegration(
          {
            adapterType: "SYNTHETIC",
            capabilities: { catalog: true },
            integrationId,
            operationId: integrationOperationId,
            supplierId,
          },
          context,
        ),
      ).resolves.toBe("CREATED");
      await expect(
        repository.configureIntegration(
          {
            adapterType: "SYNTHETIC",
            capabilities: { catalog: true },
            integrationId: randomUUID(),
            operationId: integrationOperationId,
            supplierId,
          },
          context,
        ),
      ).resolves.toBe("IDEMPOTENT");
      await expect(operations.findSupplier(supplierId)).resolves.toMatchObject({
        integration: {
          adapterType: "SYNTHETIC",
          capabilities: ["catalog"],
          credentialsConfigured: false,
          integrationId,
          supportsConnectionTest: false,
          supportsManualSync: false,
        },
      });

      await expect(
        database.query<{
          readonly capabilities: Record<string, unknown>;
          readonly display_name: string;
          readonly record_version: number;
        }>(
          `SELECT capabilities, display_name, record_version FROM suppliers WHERE id = $1`,
          [supplierId],
        ),
      ).resolves.toMatchObject({
        rows: [
          {
            capabilities: {},
            display_name: "Umbenannter Testlieferant",
            record_version: 2,
          },
        ],
      });
      await expect(
        database.query<{ readonly reason_code: string }>(
          `SELECT reason_code FROM audit_events WHERE entity->>'id' = $1 ORDER BY timestamp_utc, reason_code`,
          [supplierId],
        ),
      ).resolves.toMatchObject({
        rows: [
          { reason_code: "ADMIN_SUPPLIER_CREATED" },
          { reason_code: "ADMIN_SUPPLIER_INTEGRATION_CONFIGURED" },
          { reason_code: "ADMIN_SUPPLIER_RENAMED" },
        ],
      });
      expect(
        JSON.stringify(
          await database.query(
            `SELECT supplier_code, display_name, capabilities FROM suppliers WHERE id = $1`,
            [supplierId],
          ),
        ),
      ).not.toMatch(/credential|secret|token|password/iu);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("backfills only legacy synthetic integrations and preserves suppliers on rollback", async () => {
    const database = await initDatabase();
    try {
      const migration = (await loadMigrations()).find(
        (candidate) => candidate.version === "035",
      );
      if (!migration) throw new Error("Migration 035 is required");
      await database.query(migration.downSql);
      const legacySupplierId = randomUUID();
      const neutralSupplierId = randomUUID();
      await database.query(
        `INSERT INTO suppliers(id, supplier_code, display_name, capabilities)
         VALUES
           ($1::uuid, 'synthetic-admin-legacy', 'Legacy Synthetic', '{"catalog":true}'::jsonb),
           ($2::uuid, 'ordinary-supplier', 'Ordinary Supplier', '{}'::jsonb)`,
        [legacySupplierId, neutralSupplierId],
      );

      await database.query(migration.upSql);
      await expect(
        database.query<{
          readonly adapter_type: string;
          readonly supplier_id: string;
        }>(
          `SELECT supplier_id::text, adapter_type
           FROM supplier_integrations
           WHERE supplier_id IN ($1::uuid, $2::uuid)
           ORDER BY supplier_id`,
          [legacySupplierId, neutralSupplierId],
        ),
      ).resolves.toMatchObject({
        rows: [{ adapter_type: "SYNTHETIC", supplier_id: legacySupplierId }],
      });

      await database.query(migration.downSql);
      await expect(
        database.query<{ readonly count: string }>(
          `SELECT count(*)::text AS count
           FROM suppliers
           WHERE id IN ($1::uuid, $2::uuid)`,
          [legacySupplierId, neutralSupplierId],
        ),
      ).resolves.toMatchObject({ rows: [{ count: "2" }] });
      await database.query(migration.upSql);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("filters reporting across a Berlin DST boundary and agrees with the finance event ledger", async () => {
    const database = await initDatabase();
    try {
      const product = await insertProduct(database);
      const order = await insertOrder(database, product, null, {
        checkoutEmail: "reporting-fixture@example.test",
        createdAt: new Date("2026-03-28T22:59:59Z"),
        paymentStatus: "REFUNDED",
      });
      const inside = new Date("2026-03-28T23:00:00Z");
      await database.query(
        `INSERT INTO order_transition_history(id, order_id, from_status, to_status, from_payment_status, to_payment_status, reason_code, correlation_id, actor_type, occurred_at)
         VALUES
          (gen_random_uuid(), $1, 'PAYMENT_PENDING', 'PAYMENT_CAPTURED', 'PENDING', 'CAPTURED', 'TEST', 'report-test', 'SYSTEM', $2),
          (gen_random_uuid(), $1, 'PAYMENT_PENDING', 'PAYMENT_CAPTURED', 'PENDING', 'CAPTURED', 'TEST', 'report-test', 'SYSTEM', $2::timestamptz + interval '1 hour'),
          (gen_random_uuid(), $1, 'PAYMENT_CAPTURED', 'REFUNDED', 'CAPTURED', 'REFUNDED', 'TEST', 'report-test', 'SYSTEM', '2026-03-29T22:00:00Z')`,
        [order, inside],
      );
      const repository = new PostgresAdminOperationsRepository(database);
      const range = { from: "2026-03-29", to: "2026-03-29" };
      const reports = await repository.reportAggregates(
        range,
        ["orders", "catalog", "finance"],
        true,
      );
      const finance = await repository.financeActivity(range);
      expect(finance.daily).toHaveLength(1);
      expect(reports).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "captures",
            bucket: "day",
            day: "2026-03-29",
            count: finance.daily[0]?.capturedOrders,
            amountMinor: finance.daily[0]?.capturedAmountMinor,
            currency: "EUR",
          }),
          expect.objectContaining({
            kind: "product-units",
            bucket: "group",
            label: "Admin Persistence Product",
            count: 1,
          }),
        ]),
      );
      expect(reports.filter((row) => row.bucket === "total")).toHaveLength(3);
      expect(
        reports.some((row) => ["orders", "refunds"].includes(row.kind)),
      ).toBe(false);
      expect(
        await repository.reportAggregates(range, ["customers"], true),
      ).toEqual([]);
      expect(
        (await repository.reportAggregates(range, ["finance"], false)).every(
          (row) => row.bucket === "total",
        ),
      ).toBe(true);
      const areas = Object.keys(adminReportAreas) as AdminReportArea[];
      const view = buildReportView(
        {
          area: "overview",
          availableAreas: areas,
          areas,
          period: "custom",
          range,
          previous: null,
          includeDaily: false,
          current: reports,
          comparison: [],
        },
        { money: String, count: String, label: String },
      );
      for (const section of view) {
        for (const kind of new Set(section.cards.map((card) => card.kind))) {
          expect(
            (await repository.reportRecords(section.area, kind, range)).columns
              .length,
            `${section.area}/${kind}`,
          ).toBeGreaterThan(0);
        }
      }
      const payments = await repository.reportRecords(
        "finance",
        "captures",
        range,
      );
      expect(payments.records).toEqual([
        expect.objectContaining({
          id: order,
          date: "2026-03-28T23:00:00.000000Z",
          currency: "EUR",
          values: [expect.any(String), "CAPTURED", "2199"],
        }),
      ]);
      expect(
        (
          await repository.reportRecords("finance", "captures", range, {
            id: order,
            sortValue: payments.records[0]?.date ?? "",
          })
        ).records,
      ).toEqual([]);
      expect(
        (await repository.reportRecords("orders", "orders", range)).records,
      ).toEqual([]);
      const older = await repository.reportRecords("orders", "orders", {
        from: "2026-03-28",
        to: "2026-03-28",
      });
      expect(older.records[0]?.values).toContain(
        "reporting-fixture@example.test",
      );
      expect(
        (await repository.reportRecords("customers", "captures", range))
          .records,
      ).toEqual([]);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("uses one captured-payment-volume contract across dashboard and finance", async () => {
    const database = await initDatabase();
    try {
      const { rows } = await database.query<{ order_at: Date }>(
        "SELECT CURRENT_TIMESTAMP - INTERVAL '1 day' AS order_at",
      );
      const createdAt = rows[0]?.order_at;
      if (!createdAt) throw new Error("Missing database timestamp");
      const customerId = randomUUID();
      const productId = await insertProduct(database);
      await database.query(
        `INSERT INTO keycore_customers(id, email_normalized, email_verification_state, record_version, created_at, updated_at) VALUES ($1, 'finance-customer@example.test', 'VERIFIED', 1, $2, $2)`,
        [customerId, createdAt],
      );
      await insertOrder(database, productId, customerId, {
        amountMinor: 2199,
        createdAt,
        paymentStatus: "CAPTURED",
      });
      await insertOrder(database, productId, customerId, {
        amountMinor: 3000,
        createdAt,
        paymentStatus: "REFUNDED",
      });
      await insertOrder(database, productId, customerId, {
        amountMinor: 1500,
        createdAt,
        paymentStatus: "PARTIALLY_REFUNDED",
      });
      const failedProductId = await insertProduct(
        database,
        "Failed Admin Product",
      );
      await insertOrder(database, failedProductId, customerId, {
        amountMinor: 9999,
        createdAt,
        paymentStatus: "FAILED",
      });

      const dashboard = await new PostgresAdminOrderReadRepository(
        database,
      ).dashboard();
      const finance = await new PostgresAdminOperationsRepository(
        database,
      ).financeSummary();

      expect(dashboard.revenueByCurrency).toEqual([
        { amountMinor: "6699", currency: "EUR" },
      ]);
      expect(dashboard.topProducts).toEqual([
        {
          productId,
          productTitle: "Admin Persistence Product",
          purchasedQuantity: 3,
        },
      ]);
      expect(finance).toEqual([
        {
          capturedAmountMinor: "6699",
          capturedOrders: 3,
          currency: "EUR",
          partiallyRefundedOrders: 1,
          refundedAmountMinor: "3000",
          refundedOrders: 1,
        },
      ]);
    } finally {
      await database.cleanup();
    }
  }, 30_000);

  it("enforces staff uniqueness, capability allowlists and audit-atomic permission grants", async () => {
    const database = await initDatabase();
    try {
      const ownerId = await insertAdmin(database, "c".repeat(64));
      const repository = new PostgresAdminStaffRepository(database);
      const context = {
        actorId: ownerId,
        at: now,
        correlationId: correlationId("corr-admin-atomic-pg"),
        environment: "CI" as const,
      };
      const targetId = randomUUID();
      await expect(
        repository.create(
          {
            adminId: targetId,
            displayName: "Grace Hopper",
            emailNormalized: "grace@example.test",
            firstName: "Grace",
            lastName: "Hopper",
            role: "SUPPORT",
          },
          context,
        ),
      ).resolves.toBe("UPDATED");
      await expect(
        repository.create(
          {
            adminId: randomUUID(),
            displayName: "Duplicate Email",
            emailNormalized: "grace@example.test",
            firstName: "Duplicate",
            lastName: "Email",
            role: "SUPPORT",
          },
          context,
        ),
      ).resolves.toBe("DUPLICATE");
      await expect(
        database.query(
          `INSERT INTO admin_permission_grants(admin_id, capability, granted_at, granted_by_admin_id) VALUES ($1, 'ROOT', $2, $3)`,
          [targetId, now, ownerId],
        ),
      ).rejects.toThrow();

      await database.query(
        `CREATE FUNCTION reject_admin_permission_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.reason_code = 'ADMIN_PERMISSION_GRANTED' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`,
      );
      await database.query(
        `CREATE TRIGGER reject_admin_permission_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION reject_admin_permission_audit()`,
      );
      await expect(
        repository.grantPermission(targetId, "AUDIT_VIEW", null, context),
      ).rejects.toThrow("synthetic audit failure");
      expect(
        (
          await database.query<{ count: string }>(
            `SELECT count(*)::text AS count FROM admin_permission_grants WHERE admin_id = $1`,
            [targetId],
          )
        ).rows[0]?.count,
      ).toBe("0");
    } finally {
      await database.cleanup();
    }
  }, 30_000);
});

const initDatabase = async (): Promise<PostgresTestDatabase> =>
  PostgresTestDatabase.initialize({
    connectionString,
    schemaName: `admin_${randomUUID().replaceAll("-", "_")}`,
  });

const insertAdmin = async (
  database: PostgresTestDatabase,
  sessionHash: string,
): Promise<string> => {
  const adminId = randomUUID();
  await database.query(
    `INSERT INTO admin_identities(id, provider, provider_subject, display_name, status, created_at, updated_at) VALUES ($1, 'STAGING_SYNTHETIC', 'admin-persistence-test', 'Admin Test', 'ACTIVE', $2, $2)`,
    [adminId, now],
  );
  await database.query(
    `INSERT INTO admin_role_assignments(admin_id, role, granted_by, granted_at) VALUES ($1, 'PROJECT_OWNER', 'test-fixture', $2)`,
    [adminId, now],
  );
  await database.query(
    `INSERT INTO admin_sessions(id, admin_id, session_hash, assurance, issued_at, expires_at) VALUES ($1, $2, $3, 'STAGING_SYNTHETIC', $4, $5)`,
    [randomUUID(), adminId, sessionHash, now, new Date(now.getTime() + 60_000)],
  );
  return adminId;
};

const insertProduct = async (
  database: PostgresTestDatabase,
  title = "Admin Persistence Product",
): Promise<string> => {
  const result = await database.query<{ readonly id: string }>(
    `INSERT INTO products(product_type, title, platform, lifecycle, active, canonical_metadata_confidence) VALUES ('GAME', $1, 'WINDOWS', 'IN_STOCK', true, 'HIGH') RETURNING id::text`,
    [title],
  );
  return required(result.rows[0]).id;
};

const insertOrder = async (
  database: PostgresTestDatabase,
  productId: string,
  customerId: string | null,
  options: {
    readonly amountMinor?: number;
    readonly checkoutEmail?: string;
    readonly createdAt?: Date;
    readonly paymentStatus?:
      "CAPTURED" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED";
  } = {},
): Promise<string> => {
  const amountMinor = options.amountMinor ?? 2199;
  const createdAt = options.createdAt ?? now;
  const paymentStatus = options.paymentStatus ?? "CAPTURED";
  const refunded = paymentStatus === "REFUNDED";
  const priceLockId = randomUUID();
  await database.query(
    `INSERT INTO price_locks(id, product_id, currency, locked_sell_price_minor, pricing_quote_fingerprint, source_fingerprint, pricing_policy_version, pricing_policy_record_version, tax_policy_version, fee_policy_version, status, record_version, idempotency_key, idempotency_fingerprint, correlation_id, created_at, expires_at) VALUES ($1, $2, 'EUR', $3, $4, $5, 'policy-v1', 1, 'tax-v1', 'fee-v1', 'CONSUMED', 1, $6, $7, 'corr-admin-pg', $8, $9)`,
    [
      priceLockId,
      productId,
      amountMinor,
      `quote-${priceLockId}`,
      `source-${priceLockId}`,
      `lock-${priceLockId}`,
      `lock-fingerprint-${priceLockId}`,
      createdAt,
      new Date(createdAt.getTime() + 60_000),
    ],
  );
  const id = randomUUID();
  await database.query(
    `INSERT INTO keycore_orders(id, product_id, price_lock_id, customer_id, checkout_email_normalized, customer_amount_minor, currency, quantity, status, payment_status, procurement_status, fulfillment_status, risk_status, refund_status, record_version, idempotency_key, idempotency_fingerprint, correlation_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, 'EUR', 1, $7, $8, 'SUCCEEDED', 'PENDING', 'APPROVED', $9, 1, $10, $11, 'corr-admin-pg', $12, $12)`,
    [
      id,
      productId,
      priceLockId,
      customerId,
      options.checkoutEmail ?? null,
      amountMinor,
      refunded
        ? "REFUNDED"
        : paymentStatus === "FAILED"
          ? "FAILED"
          : "FULFILLMENT_PENDING",
      paymentStatus,
      refunded
        ? "SUCCEEDED"
        : paymentStatus === "PARTIALLY_REFUNDED"
          ? "PENDING"
          : "NOT_REQUESTED",
      `order-${id}`,
      `order-fingerprint-${id}`,
      createdAt,
    ],
  );
  return id;
};

const insertConfirmedCustomerAccess = async (
  database: PostgresTestDatabase,
  targetOrderId: string,
  customerId: string,
): Promise<void> => {
  const fulfillmentId = randomUUID();
  const approvalId = randomUUID();
  await database.query(
    `INSERT INTO fulfillment_operations(id, order_id, supplier_id, external_supplier_order_id, expected_quantity, status, retrieval_state, delivery_state, record_version, correlation_id, created_at, updated_at, retrieved_at, delivered_at) VALUES ($1, $2, 'synthetic-admin-supplier', 'synthetic-admin-order', 1, 'DELIVERED', 'RETRIEVED', 'DELIVERED', 1, 'corr-admin-access', $3, $3, $3, $3)`,
    [fulfillmentId, targetOrderId, now],
  );
  await database.query(
    `INSERT INTO customer_key_delivery_approvals(id, fulfillment_id, order_id, customer_id, purpose, version, token_hash, context_fingerprint, status, issued_at, expires_at, consumed_at, correlation_id, record_version, created_at, updated_at) VALUES ($1, $2, $3, $4, 'customer-key-delivery', 1, $5, $6, 'CONSUMED', $7, $8, $7, 'corr-admin-access', 1, $7, $7)`,
    [
      approvalId,
      fulfillmentId,
      targetOrderId,
      customerId,
      "a".repeat(64),
      "b".repeat(64),
      now,
      new Date(now.getTime() + 60_000),
    ],
  );
  await database.query(
    `INSERT INTO customer_key_delivery_attempts(approval_id, fulfillment_id, order_id, customer_id, channel, status, delivered_at, delivery_reference, correlation_id, record_version, created_at, updated_at) VALUES ($1, $2, $3, $4, 'TEST', 'DELIVERED', $5, 'synthetic-admin-delivery', 'corr-admin-access', 1, $5, $5)`,
    [approvalId, fulfillmentId, targetOrderId, customerId, now],
  );
};

const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Expected fixture row");
  return value;
};
