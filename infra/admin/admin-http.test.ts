import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  AdminAuthenticationService,
  AdminOperationsService,
  AdminPromotionService,
  AdminOrderService,
  AdminStaffService,
  AdminSupplierService,
  hashAdminSession,
  orderId,
  type AdminOrderReadRepository,
  type AdminFinanceCurrencySummary,
  type AdminFinanceActivity,
  type AdminPasswordLoginPort,
  type AdminPasswordResetPort,
  type AdminOperationsRepository,
  type AdminOperationsControlMutationPort,
  type AdminSupportOperationsPort,
  type AdminSupplierMutationRepository,
  type PromotionRepository,
  type AdminSessionRepository,
  type AdminStaffRepository,
  type AuditEvent,
  type AuditEventPort,
} from "../../packages/platform/src/contracts.js";
import { AdminHttpController, type AdminHttpRequest } from "./admin-http.js";
import type { StagingFraudDecisionPort } from "./staging-fraud-decisions.js";
import type { StagingDelayedFulfillmentPort } from "../storefront/staging-delayed-fulfillment.js";
import {
  emptyKinguinReview,
  type KinguinReviewPort,
} from "./staging-kinguin-review.js";

const hmacMaterial = [
  "http-admin-test",
  "material-longer-than-thirty-two-bytes",
].join("-");
const rawSession = "http-admin-opaque-session-1234567890abcdef";
const staffRawSession = "http-staff-opaque-session-1234567890abcdef";
const adminEmail = "admin@example.test";
const adminPassword = ["correct", "admin", "password"].join("-");
const origin = "https://admin.staging.keyrano.de";
const adminId = "a1000000-0000-4000-8000-000000000001";
const staffAdminId = "a1000000-0000-4000-8000-000000000002";
const targetOrderId = orderId("20000000-0000-4000-8000-000000000001");
const fraudReviewId = "20000000-0000-4000-8000-000000000008";
const earlierFraudReviewId = "20000000-0000-4000-8000-000000000009";

describe("AdminHttpController", () => {
  it("keeps the Sandbox review separate and passes its catalog filters through", async () => {
    const audit = new MemoryAudit();
    const list = vi.fn<KinguinReviewPort["list"]>().mockResolvedValue({
      state: "SUCCEEDED",
      categories: ["games-plattformen-pc-steam"],
      total: 130,
      matched: 26,
      items: [
        {
          id: "mock-product",
          title: "Synthetic <img>",
          platform: "WINDOWS",
          type: "GAME",
          categories: ["games-plattformen-pc-steam"],
          decision: "ALLOWED",
          offers: 2,
          allowed: 1,
          blocked: 1,
          review: 0,
          disabled: 0,
        },
      ],
    });
    const controller = fixture({ kinguinReview: { list }, reportAudit: audit });
    const standard = await controller.handle(
      authenticated("GET", "/admin/catalog"),
    );
    expect(standard.body).toContain(
      'href="/admin/catalog?source=kinguin-sandbox"',
    );
    expect(list).not.toHaveBeenCalled();
    const review = {
      ...authenticated("GET", "/admin/catalog"),
      query: new URLSearchParams({
        source: "kinguin-sandbox",
        category: "games-plattformen-pc-steam",
        decision: "ALLOWED",
        search: "Synthetic",
        page: "2",
      }),
    };
    const response = await controller.handle(review);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Synthetic &lt;img&gt;");
    expect(response.body).not.toContain("Synthetic <img>");
    expect(response.body).toContain("Spiele / PC / Steam");
    expect(response.body).toContain("Für Deutschland geeignet");
    expect(response.body).toContain("Für Deutschland (inkl. Titelhinweise)");
    expect(response.body).toContain("Für Deutschland bestätigt");
    expect(response.body).toContain("Nicht im Shop");
    expect(response.body).toContain("1 geeignet · 1 gesperrt");
    expect(response.body).toContain("Seite 2 von 2");
    expect(list).toHaveBeenCalledWith({
      category: "games-plattformen-pc-steam",
      decision: "ALLOWED",
      page: 2,
      search: "Synthetic",
    });
    expect(audit.events).toContainEqual(
      expect.objectContaining({ reasonCode: "ADMIN_KINGUIN_REVIEW_VIEWED" }),
    );
    const denied = await fixture({
      kinguinReview: { list },
      role: "SUPPORT",
    }).handle(review);
    expect(denied.statusCode).toBe(403);
    expect(list).toHaveBeenCalledTimes(1);
    expect((await fixture().handle(review)).statusCode).toBe(404);
  });

  it("labels title hints separately from verified Germany offers", async () => {
    const list = vi.fn<KinguinReviewPort["list"]>().mockResolvedValue({
      state: "SUCCEEDED",
      categories: [],
      total: 1,
      matched: 1,
      items: [
        {
          id: "synthetic-1",
          title: "Synthetic EU",
          platform: "UNKNOWN",
          type: "GAME",
          categories: [],
          decision: "TITLE_HINT",
          offers: 1,
          allowed: 0,
          blocked: 0,
          review: 1,
          disabled: 0,
        },
      ],
    });
    const response = await fixture({ kinguinReview: { list } }).handle({
      ...authenticated("GET", "/admin/catalog"),
      query: new URLSearchParams("source=kinguin-sandbox&decision=TITLE_HINT"),
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(
      '<span class="status status-info">Für Deutschland (Titelhinweis)</span>',
    );
    expect(response.body).toContain('value="TITLE_HINT" selected');
    expect(response.body).toContain("0 geeignet · 0 gesperrt · 1 in Prüfung");
    expect(list).toHaveBeenCalledWith({
      category: "",
      decision: "TITLE_HINT",
      page: 1,
      search: "",
    });
  });

  it("does not present partial snapshots or accept an invalid review filter", async () => {
    const list = vi
      .fn<KinguinReviewPort["list"]>()
      .mockResolvedValue(emptyKinguinReview("FAILED"));
    const controller = fixture({ kinguinReview: { list } });
    const request = authenticated("GET", "/admin/catalog");
    const response = await controller.handle({
      ...request,
      query: new URLSearchParams("source=kinguin-sandbox"),
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Letzter Sandbox-Import fehlgeschlagen");
    expect(response.body).not.toContain("Sandbox-Produkte");
    const invalid = await controller.handle({
      ...request,
      query: new URLSearchParams(
        "source=kinguin-sandbox&decision=ALLOWED&decision=BLOCKED",
      ),
    });
    expect(invalid.statusCode).toBe(400);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("does not accept a customer or missing admin session", async () => {
    const controller = fixture();
    await expect(
      controller.handle(request("GET", "/admin/")),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: "/admin/login" },
    });
    await expect(
      controller.handle(
        request("GET", "/admin/", {
          cookie: "wordpress_logged_in_customer=value",
        }),
      ),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: "/admin/login" },
    });
  });

  it("logs in by email and password and returns hardened cookies and headers", async () => {
    const controller = fixture();
    const response = await controller.handle(
      request(
        "POST",
        "/admin/login",
        { origin },
        { email: adminEmail, password: adminPassword },
      ),
    );
    expect(response).toMatchObject({
      statusCode: 303,
      headers: { Location: "/admin/" },
    });
    expect(response.headers["Set-Cookie"]).toContain("HttpOnly");
    expect(response.headers["Set-Cookie"]).toContain("SameSite=Strict");
    expect(response.headers["Set-Cookie"]).toContain("Secure");
    expect(response.headers["Content-Security-Policy"]).toContain(
      "frame-ancestors 'none'",
    );
    await expect(
      controller.handle(
        request("GET", "/admin/", {
          cookie: cookiePair(required(response.headers["Set-Cookie"])),
        }),
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
  });

  it("keeps owner and synthetic staff sessions independent across separate cookie jars", async () => {
    const controller = fixture({
      additionalSession: {
        adminId: staffAdminId,
        rawSession: staffRawSession,
        role: "SUPPORT",
      },
    });
    const ownerLogin = await controller.handle(
      request(
        "POST",
        "/admin/recovery",
        { origin },
        { session_code: rawSession },
      ),
    );
    const staffLogin = await controller.handle(
      request(
        "POST",
        "/admin/recovery",
        { origin },
        { session_code: staffRawSession },
      ),
    );
    const ownerCookie = required(ownerLogin.headers["Set-Cookie"]);
    const staffCookie = required(staffLogin.headers["Set-Cookie"]);

    expect(ownerLogin.statusCode).toBe(303);
    expect(staffLogin.statusCode).toBe(303);
    expect(ownerCookie).not.toBe(staffCookie);
    await expect(
      controller.handle(
        request("GET", "/admin/staff", {
          cookie: cookiePair(ownerCookie),
        }),
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
    await expect(
      controller.handle(
        request("GET", "/admin/orders", {
          cookie: cookiePair(staffCookie),
        }),
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
    await expect(
      controller.handle(
        request("GET", "/admin/staff", {
          cookie: cookiePair(staffCookie),
        }),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        request("GET", "/admin/", { cookie: cookiePair(ownerCookie) }),
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
  });

  it("keeps browser form POSTs compatible with strict exact-origin validation", async () => {
    const controller = fixture();
    const login = await controller.handle(request("GET", "/admin/login"));
    const dashboard = await controller.handle(authenticated("GET", "/admin/"));

    expect(login.headers["Referrer-Policy"]).toBe("same-origin");
    expect(dashboard.headers["Referrer-Policy"]).toBe("same-origin");
    expect(login.headers["Cache-Control"]).toBe("no-store, max-age=0");
    expect(login.headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(login.headers["X-Frame-Options"]).toBe("DENY");
    expect(login.headers["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(login.body.match(/name="email"/gu)).toHaveLength(1);
    expect(login.body.match(/name="password"/gu)).toHaveLength(1);
    expect(login.body).not.toContain('name="session_code"');
    expect(login.body).not.toMatch(/name="csrf"|name="origin"/u);

    await expect(
      controller.handle(
        request(
          "POST",
          "/admin/login",
          { origin },
          {
            email: adminEmail,
            password: ["invalid", "admin", "password"].join("-"),
          },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 401 });

    for (const headers of [
      {},
      { origin: "null" },
      { origin: "https://attacker.invalid" },
    ]) {
      await expect(
        controller.handle(
          request("POST", "/admin/login", headers, {
            email: adminEmail,
            password: adminPassword,
          }),
        ),
      ).resolves.toMatchObject({ statusCode: 400 });
    }
  });

  it("preserves logout and permits a fresh password login afterward", async () => {
    const controller = fixture();
    const dashboard = await controller.handle(authenticated("GET", "/admin/"));
    const csrf =
      /action="\/admin\/logout"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        dashboard.body,
      )?.[1];
    expect(csrf).toBeTruthy();

    await expect(
      controller.handle(
        authenticated(
          "POST",
          "/admin/logout",
          { origin },
          { csrf: required(csrf) },
        ),
      ),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: "/admin/login" },
    });
    await expect(
      controller.handle(
        request(
          "POST",
          "/admin/login",
          { origin },
          { email: adminEmail, password: adminPassword },
        ),
      ),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: "/admin/" },
    });
  });

  it("keeps the opaque session code on a separate recovery-only form", async () => {
    const controller = fixture();
    const login = await controller.handle(request("GET", "/admin/login"));
    const recovery = await controller.handle(request("GET", "/admin/recovery"));

    expect(login.body).not.toContain("Sicherer Zugangscode");
    expect(recovery.body).toContain("Wiederherstellungszugang");
    expect(recovery.body).toContain('name="session_code"');
    await expect(
      controller.handle(
        request(
          "POST",
          "/admin/login",
          { origin },
          { session_code: rawSession },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
    for (const headers of [
      {},
      { origin: "null" },
      { origin: "https://attacker.invalid" },
    ]) {
      await expect(
        controller.handle(
          request("POST", "/admin/recovery", headers, {
            session_code: rawSession,
          }),
        ),
      ).resolves.toMatchObject({ statusCode: 400 });
    }
  });

  it("provides a generic exact-origin password-reset request flow", async () => {
    const controller = fixture();
    const login = await controller.handle(request("GET", "/admin/login"));
    expect(login.body).toContain('href="/admin/password-reset"');
    expect(login.body).not.toContain('name="session_code"');

    const page = await controller.handle(
      request("GET", "/admin/password-reset"),
    );
    expect(page.body).toContain("Link zum Zurücksetzen senden");
    expect(page.body).toContain('name="email"');

    for (const email of [adminEmail, "unknown@example.test", "invalid"]) {
      const response = await controller.handle(
        request("POST", "/admin/password-reset", { origin }, { email }),
      );
      expect(response.statusCode).toBe(200);
      expect(response.body).toContain(
        "Falls für diese E-Mail-Adresse ein aktives Admin-Konto existiert",
      );
    }
    for (const headers of [
      {},
      { origin: "null" },
      { origin: "https://other.example.test" },
    ]) {
      await expect(
        controller.handle(
          request("POST", "/admin/password-reset", headers, {
            email: adminEmail,
          }),
        ),
      ).resolves.toMatchObject({ statusCode: 400 });
    }
  });

  it("validates and completes one-time password-reset forms without weakening field checks", async () => {
    const controller = fixture();
    const token = "a".repeat(43);
    const page = await controller.handle(
      request("GET", `/admin/password-reset/${token}`),
    );
    expect(page.body).toContain("Neues Passwort");
    expect(page.body).toContain("Passwort bestätigen");

    const mismatch = await controller.handle(
      request(
        "POST",
        `/admin/password-reset/${token}`,
        { origin },
        {
          password: adminPassword,
          password_confirmation: "different-password",
        },
      ),
    );
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.body).toContain("stimmen nicht überein");

    const completed = await controller.handle(
      request(
        "POST",
        `/admin/password-reset/${token}`,
        { origin },
        { password: adminPassword, password_confirmation: adminPassword },
      ),
    );
    expect(completed.statusCode).toBe(200);
    expect(completed.body).toContain("Passwort erfolgreich geändert");
    expect(completed.body).toContain('href="/admin/login"');

    const invalid = await fixture({
      passwordResetResult: "INVALID_OR_EXPIRED",
    }).handle(
      request(
        "POST",
        `/admin/password-reset/${token}`,
        { origin },
        { password: adminPassword, password_confirmation: adminPassword },
      ),
    );
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body).toContain("Dieser Link ist nicht mehr gültig");
    expect(invalid.body).toContain('href="/admin/password-reset"');
  });

  it("renders safe order data and never includes key material", async () => {
    const response = await fixture().handle(
      authenticated("GET", `/admin/orders/${targetOrderId}`),
    );
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Arena Eleven");
    expect(response.body).toContain("Kontrollierten Zugriff anfordern");
    expect(response.body).not.toMatch(
      /ciphertext|wrapped_data|TEST-[A-Z0-9-]+/u,
    );
  });

  it("renders the order list with a responsive card presentation contract", async () => {
    const response = await fixture().handle(
      authenticated("GET", "/admin/orders"),
    );
    const css = readFileSync(
      new URL("../../apps/admin/assets/admin.css", import.meta.url),
      "utf8",
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('class="orders-table"');
    expect(response.body).toContain('class="metric-grid orders-metrics"');
    expect(response.body).toContain('id="order-filter"');
    expect(response.body).toContain('name="payment"');
    expect(response.body).toContain('name="reference"');
    expect(response.body).toContain('name="customer"');
    expect(response.body).toContain('name="risk"');
    expect(response.body).toContain('name="procurement"');
    expect(response.body).toContain('name="fulfillment"');
    expect(response.body).toContain('name="sort"');
    expect(response.body).toContain('name="limit"');
    expect(response.body).toContain('href="#icon-filter"');
    expect(response.body).toContain('href="#icon-search"');
    expect(response.body).toContain(
      "Bestellreferenz, Bestell-ID oder Kunden-E-Mail",
    );
    expect(response.body).toContain(
      'href="/admin/orders?panel=filters#order-filter"',
    );
    expect(response.body).toContain('aria-expanded="false"');
    expect(response.body).toContain(">KR0000001</a>");
    expect(response.body).toContain('<th scope="col">Bestellung</th>');
    for (const label of [
      "Bestellung",
      "Kunde",
      "Produkt",
      "Status",
      "Betrag",
      "Datum",
    ]) {
      expect(response.body).toContain(`data-label="${label}"`);
    }
    expect(response.body).toContain(targetOrderId);
    expect(response.body).toContain("customer@example.test");
    expect(response.body).toContain("Arena Eleven");
    expect(response.body).toContain("Windows · Menge 1");
    expect(response.body).toContain("Auslieferung ausstehend");
    expect(response.body).toContain("Legende der Bestellzustände");
    expect(response.body).toContain("Kein Abrufnachweis");
    expect(response.body).toContain('value="PAYMENT_AUTHORIZED"');
    expect(response.body).toContain("Zahlung autorisiert");
    expect(visibleText(response.body)).not.toMatch(
      /CREATED|AWAITING_PAYMENT|PAYMENT_AUTHORIZED|PAYMENT_CAPTURED|PROCUREMENT_PENDING|PROCUREMENT_IN_PROGRESS|FULFILLMENT_PENDING|COMPLETED|CANCELLED|REFUND_PENDING|REFUNDED|MANUAL_REVIEW/u,
    );
    expect(response.body).toContain("21,99 EUR");
    expect(response.body).not.toMatch(
      /ciphertext|wrapped_data|TEST-[A-Z0-9-]+/u,
    );

    expect(css).toContain("@media (max-width: 768px)");
    expect(css).toMatch(/\.orders-table tbody[^{}]*\{[^}]*display:\s*grid/gu);
    expect(css).toContain("content: attr(data-label)");
    expect(css).toMatch(/\.table-wrap\s*\{[^}]*overflow:\s*visible/gu);
    expect(css).toMatch(
      /\.detail-grid dl\s*\{[^}]*grid-template-columns:\s*1fr/gu,
    );
    expect(css).toMatch(
      /\.metric-grid,\s*\.filter-bar,\s*\.staff-form\s*\{[^}]*grid-template-columns:\s*1fr/gu,
    );
    expect(css).toMatch(
      /\.workspace-grid\s*>\s*aside\s*\{[^}]*position:\s*static/gu,
    );
    expect(css).toMatch(/\.metric-card\s*\{[^}]*border:\s*1px solid/gu);
    expect(css).toMatch(
      /\.metric-icon\s*\{[^}]*display:\s*inline-flex[^}]*align-items:\s*center[^}]*justify-content:\s*center[^}]*width:\s*58px[^}]*height:\s*58px[^}]*padding:\s*15px/gu,
    );
    expect(css).toMatch(
      /\.metric-icon \.icon\s*\{[^}]*display:\s*block[^}]*width:\s*28px[^}]*height:\s*28px/gu,
    );
    expect(css).toContain(
      "Human browser review correction 02: orders workspace and detail",
    );
    expect(css).toMatch(/\.orders-table\s*\{[^}]*table-layout:\s*fixed/gu);
    expect(css).toMatch(/\.orders-table-wrap\s*\{[^}]*border-right:\s*0/gu);
  });

  it("preserves operational order filters and validates detail return navigation", async () => {
    const controller = fixture();
    const opened = authenticated("GET", "/admin/orders");
    opened.query.set("panel", "filters");
    const openedResponse = await controller.handle(opened);
    expect(openedResponse.body).toContain('id="order-filter" open><summary>');
    expect(openedResponse.body).toContain('aria-expanded="true"');
    expect(openedResponse.body).toContain("panel=closed#order-filter");

    const filtered = authenticated("GET", "/admin/orders");
    filtered.query.set("reference", "KR0000001");
    filtered.query.set("customer", "customer@example.test");
    filtered.query.set("status", "");
    filtered.query.set("view", "PROCESSING");
    filtered.query.set("payment", "CAPTURED");
    filtered.query.set("risk", "APPROVED");
    filtered.query.set("procurement", "SUCCEEDED");
    filtered.query.set("fulfillment", "PENDING");
    filtered.query.set("from", "");
    filtered.query.set("to", "");
    filtered.query.set("sort", "OLDEST");
    filtered.query.set("limit", "10");
    const response = await controller.handle(filtered);

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain(
      'class="metric-card" href="/admin/orders?reference=KR0000001&amp;customer=customer%40example.test&amp;view=PROCESSING',
    );
    expect(response.body).toContain('aria-current="true"');
    expect(response.body).toContain('aria-current="true"');
    expect(response.body).toContain(
      '<option value="CAPTURED" selected>Erfasst</option>',
    );
    expect(response.body).toContain(
      'name="reference" maxlength="9" pattern="KR[0-9A-Fa-f]{7}" placeholder="KR0000001" value="KR0000001"',
    );
    expect(response.body).toContain(
      'name="customer" maxlength="254" autocomplete="off" value="customer@example.test"',
    );
    expect(response.body).toContain(
      '<option value="OLDEST" selected>Älteste zuerst</option>',
    );
    expect(response.body).toContain("<strong>Zahlung:</strong> Erfasst");
    expect(response.body).toContain("1 Ergebnis");
    expect(response.body).toContain("panel=closed#order-filter");
    expect(response.body).toContain(
      "<strong>Bestellreferenz:</strong> KR0000001",
    );
    expect(response.body).toContain(
      "<strong>Kunden-E-Mail:</strong> customer@example.test",
    );
    expect(response.body).toContain("Filter <span>6</span>");
    expect(response.body).not.toContain("<strong>Status:</strong>");
    expect(response.body).not.toContain("<strong>Von:</strong>");
    expect(response.body).not.toContain("<strong>Bis:</strong>");
    expect(response.body).not.toContain("status=&amp;");
    expect(response.body).not.toContain("from=&amp;");
    expect(response.body).not.toContain("to=&amp;");
    expect(response.body).toContain(
      'href="/admin/orders?view=PROCESSING&amp;sort=OLDEST&amp;limit=10"',
    );

    const closed = authenticated("GET", "/admin/orders");
    closed.query.set("reference", "KR0000001");
    closed.query.set("customer", "customer@example.test");
    closed.query.set("payment", "CAPTURED");
    closed.query.set("panel", "closed");
    const closedResponse = await controller.handle(closed);
    expect(closedResponse.body).toContain('aria-expanded="false"');
    expect(closedResponse.body).toContain('id="order-filter"><summary>');
    expect(closedResponse.body).toContain('value="KR0000001"');
    expect(closedResponse.body).toContain('value="customer@example.test"');
    expect(closedResponse.body).toContain("panel=filters#order-filter");

    const invalidPanel = authenticated("GET", "/admin/orders");
    invalidPanel.query.set("panel", "unexpected");
    const invalidPanelResponse = await controller.handle(invalidPanel);
    expect(invalidPanelResponse.statusCode).toBe(400);

    const safeDetail = authenticated("GET", `/admin/orders/${targetOrderId}`);
    safeDetail.query.set(
      "return",
      "/admin/orders?view=PROCESSING&payment=CAPTURED",
    );
    const safe = await controller.handle(safeDetail);
    expect(safe.body).toContain("Bestellung KR0000001");
    expect(safe.body).toContain("Technische Bestell-ID");
    expect(safe.body).toContain(
      'href="/admin/orders?view=PROCESSING&amp;payment=CAPTURED"',
    );

    const unsafeDetail = authenticated("GET", `/admin/orders/${targetOrderId}`);
    unsafeDetail.query.set("return", "https://attacker.invalid/admin/orders");
    const unsafe = await controller.handle(unsafeDetail);
    expect(unsafe.body).toContain('href="/admin/orders"');
    expect(unsafe.body).not.toContain("attacker.invalid");
  });

  it("renders customer retrieval only from authoritative delivered evidence", async () => {
    const response = await fixture({ customerAccessConfirmed: true }).handle(
      authenticated("GET", "/admin/orders"),
    );

    expect(response.body).toContain("Kundenabruf bestätigt");
    expect(response.body).not.toContain("Kein Abrufnachweis");
  });

  it("renders immutable consumed promotion evidence on the order detail", async () => {
    const response = await fixture({ promotionEvidence: true }).handle(
      authenticated("GET", `/admin/orders/${targetOrderId}`),
    );

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Unveränderlicher Bestellnachweis");
    expect(response.body).toContain("Staging 20");
    expect(response.body).toContain("STAGING20");
    expect(response.body).toContain("12,99 EUR");
    expect(response.body).toContain("2,59 EUR");
    expect(response.body).toContain("10,40 EUR");
    expect(response.body).toContain("20 %");
  });

  it("renders the shared operational shell without fake active controls", async () => {
    const response = await fixture().handle(authenticated("GET", "/admin/"));

    expect(response.statusCode).toBe(200);
    expect(response.body).toMatch(
      /\/admin\/assets\/admin\.css\?v=\d+\.\d+\.\d+"/u,
    );
    expect(response.body).toContain('class="admin-shell"');
    expect(response.body).toContain('class="admin-toolbar"');
    expect(response.body).toContain('id="icon-home"');
    expect(response.body).toContain('id="icon-brand"');
    expect(response.body).toContain(
      '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-cart"></use></svg>',
    );
    expect(response.body).toContain('href="/admin/" aria-current="page"');
    expect(response.body).toContain('href="#icon-cart"');
    expect(response.body).toContain('href="/admin/orders"');
    expect(response.body).toContain('href="/admin/staff"');
    expect(response.body).toContain('href="/admin/audit"');
    expect(response.body).toContain('href="/admin/discounts"');
    expect(response.body).toContain('class="environment-badge">STAGING');
    expect(response.body).not.toMatch(/>\s*(BE|AU|IB|FG)\s*</u);
    expect(response.body).not.toMatch(/onclick=|alert\(/u);
  });

  it("keeps the fraud workspace usable with no reviews and a selected filter", async () => {
    const request = authenticated("GET", "/admin/fraud");
    request.query.set("search", targetOrderId);
    request.query.set("status", "OPEN");
    const response = await fixture({ emptyFraud: true }).handle(request);
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('class="metric-grid fraud-metrics"');
    expect(response.body).toContain('<use href="#icon-check">');
    expect(response.body).toContain('<option value="OPEN" selected>');
    expect(response.body).toContain(
      'aria-controls="list-filter" aria-expanded="true"',
    );
    expect(response.body).toContain('<th scope="col">Bestellung</th>');
    expect(response.body).toContain("Keine passenden Prüfungen");
    expect(response.body).toContain(
      `href="/admin/fraud?search=${targetOrderId}&amp;status=OPEN&amp;panel=closed" aria-current="true"`,
    );
    expect(response.body).toContain(
      "<strong>9</strong><small>Gesamtbestand</small>",
    );
    expect(response.body).not.toContain("Prüfregeln");
    expect(response.body).toContain("Prüfstatistik");
    expect(response.body).toContain("<dt>Storniert</dt><dd>1</dd>");
    expect(response.body).toContain(
      "<dt>Ø Entscheidungszeit</dt><dd>24 Min.</dd>",
    );
    expect(response.body).toContain(
      "<dt>Ausgewertete Freigaben und Ablehnungen</dt><dd>5</dd>",
    );
    expect(response.body).toContain("Ältester offener Fall seit");
    expect(response.body).toContain("Prüfverlauf");
    expect(response.body).toContain("01.09.2026 bis 02.09.2026");
    expect(response.body).toContain("Berliner Zeit · heute bis jetzt");
    expect(response.body).toContain(
      'datetime="2026-09-02">02.09.2026</time></th><td>0</td><td>1</td><td>0</td>',
    );
  });

  it("shows truthful fraud statistics with no history and keeps them role-scoped", async () => {
    const request = authenticated("GET", "/admin/fraud");
    const empty = await fixture({
      emptyFraud: true,
      noFraudHistory: true,
    }).handle(request);
    expect(empty.statusCode).toBe(200);
    expect(empty.body).toContain(
      "Aktuell liegen keine manuellen Prüfungen vor.",
    );
    expect(empty.body).toContain("<dt>Offen</dt><dd>0</dd>");
    expect(empty.body).toContain("Keine offenen Prüfungen");
    expect(empty.body).toContain("Keine auswertbaren Entscheidungen");
    expect(empty.body).toContain(
      "Keine neuen Prüfungen, Freigaben oder Ablehnungen im Zeitraum.",
    );
    const denied = await fixture({ role: "SUPPORT" }).handle(request);
    expect(denied.statusCode).toBe(403);
    expect(denied.body).not.toContain("Prüfstatistik");
    expect(denied.body).not.toContain("Prüfverlauf");
  });

  it("shows the shared open fraud count on the dashboard only to authorized roles", async () => {
    const request = authenticated("GET", "/admin/");
    const controller = fixture();
    const dashboard = await controller.handle(request);
    expect(dashboard.statusCode).toBe(200);
    expect(dashboard.body).toContain(
      "<strong>Offene Betrugsprüfungen</strong><small>3 offene Prüffälle</small>",
    );
    expect(dashboard.body).toContain(
      'href="/admin/fraud?status=OPEN&amp;panel=closed"',
    );
    expect(dashboard.body).toContain(
      "<span>Aufmerksamkeit</span><strong>0</strong>",
    );
    const queue = await controller.handle(authenticated("GET", "/admin/fraud"));
    expect(queue.body).toContain(
      "<strong>3</strong><small>Gesamtbestand</small>",
    );
    for (const restricted of [
      fixture({ role: "SUPPORT" }),
      fixture({ role: "FINANCE" }),
      fixture({ noFraudHistory: true }),
    ]) {
      const response = await restricted.handle(request);
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toContain("Offene Betrugsprüfungen");
      expect(response.body).not.toContain("/admin/fraud?status=OPEN");
      expect(response.body).toContain("Kein aktueller Handlungsbedarf");
    }
  });

  it("opens a fraud case without exposing raw reasons or unauthorized order links", async () => {
    const path = `/admin/fraud/${fraudReviewId}`;
    const orderLink = `href="/admin/orders/${targetOrderId}"`;
    const owner = fixture();
    const queue = await owner.handle(authenticated("GET", "/admin/fraud"));
    expect(queue.body).toContain(`href="${path}"`);
    expect(queue.body).toContain(`${orderLink}>KR0000001</a>`);
    expect(queue.body).not.toContain(`${orderLink}>${targetOrderId}</a>`);
    expect(queue.body).toContain(
      "Manuelle Prüfung erforderlich, Zahlungsprüfung, Bestellmuster",
    );
    expect(queue.body).not.toContain("VELOCITY_ORDER_COUNT_REVIEW");
    const detail = await owner.handle(authenticated("GET", path));
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain("Betrugsprüfung im Detail");
    expect(detail.body).toContain("Noch nicht abgeschlossen");
    expect(detail.body).toContain("Manuelle Prüfung erforderlich");
    expect(detail.body).toContain(
      "<li>Zahlungsprüfung</li><li>Bestellmuster</li>",
    );
    expect(detail.body).toContain("Zurück zu den Prüfungen");
    expect(detail.body).toContain("Weitere abgeschlossene Prüfungen");
    expect(detail.body).toContain(
      "keine weiteren abgeschlossenen Prüfungen verfügbar",
    );
    expect(detail.body).toContain(orderLink);
    expect(detail.body).toContain("KR0000001");
    expect(detail.body).toContain("<dt>Produkt</dt><dd>Arena Eleven</dd>");
    expect(detail.body).toContain("<dt>Menge</dt><dd>1</dd>");
    expect(detail.body).toContain("21,99 EUR");
    expect(detail.body).toContain("<dt>Zahlung</dt><dd>Erfasst</dd>");
    expect(detail.body).toContain("customer@example.test");
    expect(detail.body).not.toContain("safe-external-reference");
    expect(detail.body).not.toContain("INTERNAL_TEST_SIGNAL");
    expect(detail.body).not.toContain("VELOCITY_ORDER_COUNT_REVIEW");
    expect(detail.body).not.toContain("VELOCITY_AMOUNT_REVIEW");
    const auditor = fixture({ role: "SECURITY_AUDITOR" });
    const auditDetail = await auditor.handle(authenticated("GET", path));
    expect(auditDetail.statusCode).toBe(200);
    expect(auditDetail.body).toContain(
      "<dt>Bestellnummer</dt><dd>KR0000001</dd>",
    );
    expect(auditDetail.body).not.toContain(orderLink);
    expect(auditDetail.body).not.toContain("customer@example.test");
    expect(auditDetail.body).not.toContain("Arena Eleven");
    expect(auditDetail.body).not.toContain("21,99 EUR");
    expect(
      (await auditor.handle(authenticated("GET", "/admin/fraud"))).body,
    ).not.toContain(orderLink);
    await expect(
      fixture({ role: "SUPPORT" }).handle(authenticated("GET", path)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      owner.handle(authenticated("GET", `/admin/fraud/${targetOrderId}`)),
    ).resolves.toMatchObject({ statusCode: 404 });
    const missingOrder = await fixture({ fraudOrderMissing: true }).handle(
      authenticated("GET", path),
    );
    expect(missingOrder.statusCode).toBe(200);
    expect(missingOrder.body).toContain("Bestelldaten sind nicht verfügbar.");
    expect(missingOrder.body).not.toContain(orderLink);
    const hiddenReasons = fixture({ fraudReasons: ["INTERNAL_TEST_SIGNAL"] });
    for (const route of ["/admin/fraud", path]) {
      const noReasons = await hiddenReasons.handle(authenticated("GET", route));
      expect(noReasons.body).toContain("Keine anzeigbaren Prüfgründe");
      expect(noReasons.body).not.toContain("INTERNAL_TEST_SIGNAL");
    }
  });

  it("requires a capable session, exact origin, path-bound CSRF and explicit fraud confirmation", async () => {
    const detailPath = `/admin/fraud/${fraudReviewId}`;
    const path = `${detailPath}/decision`;
    const decide = vi
      .fn<StagingFraudDecisionPort["decide"]>()
      .mockResolvedValue("DECIDED");
    const port: StagingFraudDecisionPort = {
      canDecide: vi.fn().mockResolvedValue(true),
      decide,
    };
    const controller = fixture({ fraudDecisions: port });
    const detail = await controller.handle(authenticated("GET", detailPath));
    const csrf = required(
      new RegExp(
        `action="${path}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
        "u",
      ).exec(detail.body)?.[1],
    );
    expect(detail.body).toContain(
      "Ich bestätige die gewählte Risikoentscheidung.",
    );
    const form = {
      csrf,
      resolution: "APPROVE",
      confirm: "CONFIRM_FRAUD_DECISION",
    };
    const auditor = fixture({ role: "SECURITY_AUDITOR", fraudDecisions: port });
    const view = await auditor.handle(authenticated("GET", detailPath));
    expect(view.body).not.toContain("Entscheidung speichern");
    const closed = await fixture({
      fraudDecisions: port,
      fraudResolvedAt: new Date("2026-09-02T09:32:00Z"),
    }).handle(authenticated("GET", detailPath));
    expect(closed.body).not.toContain("Entscheidung speichern");
    const unconfigured = fixture();
    const disabled = await unconfigured.handle(
      authenticated("GET", detailPath),
    );
    expect(disabled.body).not.toContain("Entscheidung speichern");

    const duplicate = authenticated("POST", path, { origin }, form);
    duplicate.form.append("resolution", "REJECT");
    for (const [server, post] of [
      [auditor, authenticated("POST", path, { origin }, form)],
      [unconfigured, authenticated("POST", path, { origin }, form)],
      [
        controller,
        authenticated(
          "POST",
          path,
          { origin: "https://other.example.test" },
          form,
        ),
      ],
      [
        controller,
        authenticated(
          "POST",
          path,
          { origin },
          { ...form, csrf: "0".repeat(64) },
        ),
      ],
      [
        controller,
        authenticated("POST", path, { origin }, { ...form, confirm: "" }),
      ],
      [
        controller,
        authenticated(
          "POST",
          path,
          { origin },
          { ...form, operatorId: staffAdminId },
        ),
      ],
      [
        controller,
        authenticated(
          "POST",
          path,
          { origin },
          { ...form, resolution: "ALLOW" },
        ),
      ],
      [controller, duplicate],
      [
        controller,
        authenticated(
          "POST",
          `/admin/fraud/${earlierFraudReviewId}/decision`,
          { origin },
          form,
        ),
      ],
    ] as const) {
      await expect(server.handle(post)).resolves.toMatchObject({
        statusCode: 403,
      });
    }
    await expect(
      controller.handle(request("POST", path, { origin }, form)),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: "/admin/login" },
    });
    await expect(
      controller.handle(authenticated("GET", path)),
    ).resolves.toMatchObject({ statusCode: 405 });
    expect(decide).not.toHaveBeenCalled();

    await expect(
      controller.handle(authenticated("POST", path, { origin }, form)),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: detailPath },
    });
    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: expect.objectContaining({ adminId }),
        reviewId: fraudReviewId,
        resolution: "APPROVE",
      }),
    );
    decide.mockResolvedValue("CONFLICT");
    const conflict = await controller.handle(
      authenticated(
        "POST",
        path,
        { origin },
        { ...form, resolution: "REJECT" },
      ),
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).toContain("der Risikostand hat sich geändert");
  });

  it("shows links to other resolved fraud cases only for permitted viewers", async () => {
    const request = authenticated("GET", `/admin/fraud/${fraudReviewId}`);
    const historyHref = `href="/admin/fraud/${earlierFraudReviewId}"`;
    const auditor = await fixture({
      role: "SECURITY_AUDITOR",
      fraudHistory: true,
    }).handle(request);
    expect(auditor.statusCode).toBe(200);
    expect(auditor.body).toContain(historyHref);
    expect(auditor.body).toContain("<strong>Abgelehnt</strong>");
    expect(auditor.body).not.toContain("customer@example.test");
    const denied = await fixture({
      role: "SUPPORT",
      fraudHistory: true,
    }).handle(request);
    expect(denied.statusCode).toBe(403);
    expect(denied.body).not.toContain(historyHref);
  });

  it("shows elapsed wait for an open review and stable duration for a resolved review", async () => {
    const path = `/admin/fraud/${fraudReviewId}`;
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(Date.parse("2026-09-02T11:05:00Z"));
      const open = await fixture().handle(authenticated("GET", path));
      expect(open.body).toContain("Wartezeit: 2 Std. 5 Min.");
      expect(open.body).toContain(
        "Die offene Prüfung blockiert Beschaffung und Produktschlüsselzugriff.",
      );
      const closed = fixture({
        fraudResolvedAt: new Date("2026-09-02T09:32:00Z"),
      });
      clock.mockReturnValue(Date.parse("2026-09-04T11:05:00Z"));
      const resolved = await closed.handle(authenticated("GET", path));
      expect(resolved.body).toContain("Prüfdauer: 32 Min.");
      expect(resolved.body).not.toContain("Wartezeit:");
      expect(resolved.body).not.toContain("Die offene Prüfung blockiert");
      clock.mockReturnValue(Date.parse("2026-09-02T08:59:00Z"));
      const invalid = await fixture().handle(authenticated("GET", path));
      expect(invalid.body).toContain("Wartezeit: Nicht verfügbar");
    } finally {
      clock.mockRestore();
    }
  });

  it("renders bounded finance activity and protects the aggregate CSV export", async () => {
    const days = [
      {
        date: "2026-08-31",
        currency: "EUR",
        capturedAmountMinor: "350",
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
        refundedAmountMinor: "0",
        refundedOrders: 0,
        partiallyRefundedOrders: 1,
      },
    ];
    const activity: AdminFinanceActivity = {
      daily: days,
      recent: [
        {
          orderId: targetOrderId,
          orderReference: "KR0000001",
          kind: "PARTIALLY_REFUNDED",
          occurredAt: new Date("2026-09-02T10:00:00Z"),
          currency: "EUR",
          amountMinor: null,
        },
      ],
    };
    const period = "?period=custom&from=2026-09-01&to=2026-09-02";
    const controller = fixture({ role: "FINANCE", financeActivity: activity });
    const response = await controller.handle(
      authenticated("GET", `/admin/finance${period}`),
    );
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("15,99 EUR");
    expect(response.body).toContain("3,50 EUR");
    expect(response.body).toContain("Vorheriger Vergleichszeitraum");
    expect(response.body).toContain(
      'role="img" aria-label="Tagesverlauf des erfassten Zahlungsvolumens"',
    );
    expect(response.body).toContain("KR0000001");
    expect(response.body).toContain("Teilweise erstattet");
    expect(response.body).toContain(
      '<td data-label="Betrag">Nicht verfügbar</td>',
    );
    expect(response.body).not.toContain("customer@example.test");
    const exportPath = `/admin/finance/export${period}`;
    const csv = await controller.handle(authenticated("GET", exportPath));
    expect(csv).toMatchObject({
      statusCode: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
    expect(csv.body).toContain('"2026-09-02";"EUR";"1599";"1";"0";"0";"1"');
    expect(csv.body).not.toContain("2026-08-31");
    expect(csv.body).not.toContain("KR0000001");
    const guarded = await fixture({
      financeActivity: {
        daily: [
          {
            ...days[1],
            currency: "=2+2",
          } as AdminFinanceActivity["daily"][number],
        ],
        recent: [],
      },
    }).handle(authenticated("GET", exportPath));
    expect(guarded.body).toContain('"\'=2+2"');
    await expect(
      fixture({ role: "SUPPORT" }).handle(authenticated("GET", exportPath)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(authenticated("GET", "/admin/finance/export")),
    ).resolves.toMatchObject({ statusCode: 400 });
  });

  it("preserves the full finance layout without fabricating figures for an empty dataset", async () => {
    const response = await fixture({ financeRows: [] }).handle(
      authenticated("GET", "/admin/finance"),
    );
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('class="metric-grid finance-metrics"');
    expect(
      response.body.match(/<strong>Nicht verfügbar<\/strong>/gu),
    ).toHaveLength(4);
    expect(response.body).toContain("Keine Finanzdaten verfügbar");
    expect(response.body).toContain(
      "Für diese Ansicht ist noch kein zeitbezogener Zahlungsverlauf verfügbar.",
    );
    expect(response.body).toContain('id="finance-refund-title">Erstattungen');
    expect(response.body).not.toContain("0,00 EUR");
  });

  it("lists contributing report records with signed pagination and omits them from PDF", async () => {
    const calls: unknown[] = [];
    const record = (index: number) => ({
      id: targetOrderId,
      linkId: targetOrderId,
      currency: null,
      date: "2026-08-03T08:30:00.123456Z",
      values: [`registrierung-${index}@example.test`],
    });
    const controller = fixture({
      reportRecords: async (area, kind, range, after) => {
        calls.push({ area, kind, range, after });
        return {
          columns: [{ label: "E-Mail-Adresse" }],
          linkArea: "customers",
          records: after
            ? [record(26)]
            : Array.from({ length: 26 }, (_, index) => record(index + 1)),
        };
      },
    });
    const filters = "period=custom&from=2026-08-03&to=2026-08-04";
    const path = `/admin/reports?area=customers&${filters}&metric=registrations`;
    const first = await controller.handle(authenticated("GET", path));
    expect(first.body).toContain("Neue Kundenkonten im Zeitraum");
    expect(first.body).toContain("registrierung-1@example.test");
    expect(first.body).not.toContain("registrierung-26@example.test");
    const cursor = first.body.match(
      /&amp;cursor=([A-Za-z0-9._-]+)#report-records/u,
    )?.[1];
    expect(cursor).toBeTruthy();
    const second = await controller.handle(
      authenticated("GET", `${path}&cursor=${cursor}`),
    );
    expect(second.body).toContain("registrierung-26@example.test");
    expect(second.body).toContain("Erste Seite");
    expect(second.body).not.toContain("registrierung-1@example.test");
    await expect(
      controller.handle(
        authenticated(
          "GET",
          `${path.replace("metric=registrations", "metric=verified")}&cursor=${cursor}`,
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
    const pdf = await controller.handle(
      authenticated(
        "GET",
        `/admin/reports/export?area=customers&${filters}&metric=registrations`,
      ),
    );
    expect(pdf.statusCode).toBe(200);
    expect(pdf.body).not.toContain("@example.test");
    expect(calls).toHaveLength(2);
    const orders = await controller.handle(
      authenticated("GET", `/admin/reports?area=orders&${filters}`),
    );
    expect(orders.body).toContain("Bestellungen im Zeitraum");
    const denied = await fixture({
      role: "FINANCE",
      reportRecords: async () => {
        throw new Error("Forbidden record read");
      },
    }).handle(authenticated("GET", path));
    expect(denied.statusCode).toBe(403);
  });

  it("drills into topic KPIs without changing the report period or mixing counts and amounts", async () => {
    const controller = fixture({
      reportAggregates: async (_range, areas, detail) => {
        const total = {
          bucket: "total" as const,
          label: null,
          day: null,
          currency: null,
          count: 2,
          amountMinor: "0",
        };
        const customers = { ...total, kind: "registrations" };
        const finance = {
          ...total,
          kind: "captures",
          currency: "EUR",
          amountMinor: "2101",
        };
        if (areas.includes("customers"))
          return detail
            ? [
                customers,
                { ...customers, bucket: "day", day: "2026-08-03", count: 1 },
                { ...customers, bucket: "day", day: "2026-08-04", count: 1 },
                { ...customers, bucket: "group", label: "VERIFIED" },
                { ...customers, kind: "verified" },
              ]
            : [{ ...customers, count: 1 }];
        if (areas.includes("finance"))
          return detail
            ? [finance, { ...finance, bucket: "day", day: "2026-08-03" }]
            : [];
        return [];
      },
    });
    const range = "period=custom&from=2026-08-03&to=2026-08-04";
    const topic = await controller.handle(
      authenticated("GET", `/admin/reports?area=customers&${range}`),
    );
    expect(topic.body).toContain(
      "area=customers&amp;period=custom&amp;from=2026-08-03&amp;to=2026-08-04&amp;metric=registrations#report-kpi-detail",
    );
    const registrations = await controller.handle(
      authenticated(
        "GET",
        `/admin/reports?area=customers&${range}&metric=registrations`,
      ),
    );
    expect(registrations.statusCode).toBe(200);
    expect(registrations.body).toContain(
      '#report-kpi-detail" aria-current="true"',
    );
    expect(registrations.body).toContain(
      'id="report-kpi-title">Neue Kundenkonten',
    );
    expect(registrations.body).toContain('datetime="2026-08-03"');
    expect(registrations.body).toContain('datetime="2026-08-04"');
    expect(registrations.body).toContain("Nach Verifizierungsstatus");
    expect(registrations.body).toContain('name="metric" value="registrations"');
    expect(registrations.body).not.toContain("customer@example.test");
    const empty = await controller.handle(
      authenticated(
        "GET",
        `/admin/reports?area=customers&${range}&metric=ordering-customers`,
      ),
    );
    expect(empty.body).toContain("Keine Tageswerte im Zeitraum");
    expect(empty.body).not.toContain("Nach Verifizierungsstatus");
    const average = await controller.handle(
      authenticated(
        "GET",
        `/admin/reports?area=finance&${range}&metric=captures-average`,
      ),
    );
    expect(average.body).toContain('data-label="Wert">10,51 EUR</td>');
    const invalid = await controller.handle(
      authenticated(
        "GET",
        `/admin/reports?area=customers&${range}&metric=captures-average`,
      ),
    );
    expect(invalid.body).not.toContain('id="report-kpi-detail"');
  });

  it("applies one date window across the authorized reports and a separate PDF selection", async () => {
    const audit = new MemoryAudit();
    const calls: unknown[] = [];
    const controller = fixture({
      role: "FINANCE",
      reportAudit: audit,
      reportAggregates: async (range, areas, detail) => {
        calls.push({ range, areas, detail });
        return areas.includes("finance") && detail
          ? [
              {
                kind: "captures",
                bucket: "total",
                currency: "EUR",
                count: 2,
                amountMinor: "2101",
                label: null,
                day: null,
              },
              {
                kind: "captures",
                bucket: "total",
                currency: "USD",
                count: 1,
                amountMinor: "400",
                label: null,
                day: null,
              },
              {
                kind: "captures",
                bucket: "day",
                currency: "EUR",
                count: 2,
                amountMinor: "2101",
                label: null,
                day: range.from,
              },
            ]
          : [];
      },
    });
    const result = await controller.handle(
      authenticated(
        "GET",
        "/admin/reports?period=custom&from=2026-08-03&to=2026-08-05",
      ),
    );
    expect(result.statusCode).toBe(200);
    expect(result.body).toContain("21,01 EUR / 4,00 USD");
    expect(result.body).toContain("21,01 EUR");
    expect(result.body).not.toContain("area=catalog");
    expect(calls).toEqual([
      {
        range: { from: "2026-08-03", to: "2026-08-05" },
        areas: ["orders", "promotions", "finance"],
        detail: true,
      },
      {
        range: { from: "2026-07-31", to: "2026-08-02" },
        areas: ["orders", "promotions", "finance"],
        detail: false,
      },
    ]);
    const finance = await controller.handle(
      authenticated(
        "GET",
        "/admin/reports?area=finance&period=custom&from=2026-08-03&to=2026-08-05",
      ),
    );
    expect(finance.body).toContain("10,51 EUR / 4,00 USD");
    const pdf = await controller.handle(
      authenticated(
        "GET",
        "/admin/reports/export?area=finance&from=2026-07-01&to=2026-07-02&detail=daily",
      ),
    );
    expect(pdf).toMatchObject({
      statusCode: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'attachment; filename="keyrano-bericht-finance-2026-07-01-2026-07-02.pdf"',
        "Cache-Control": "no-store",
      },
    });
    expect(pdf.body).toMatch(/^%PDF-1\.4\n/u);
    expect(pdf.body).toContain("2026-07-01: 21,01 EUR");
    expect(pdf.body).not.toMatch(
      /customer@example\.test|ciphertext|claim_code|session/iu,
    );
    expect(audit.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reasonCode: "ADMIN_REPORTS_EXPORTED",
          metadata: { action: "ADMIN_REPORTS_EXPORTED", resultCount: 2 },
        }),
      ]),
    );
    const count = calls.length;
    for (const [path, statusCode] of [
      ["/admin/reports?area=fraud", 403],
      ["/admin/reports/export?area=catalog&from=2026-07-01&to=2026-07-02", 403],
      ["/admin/reports?area=overview&area=finance", 400],
      ["/admin/reports?period=custom&from=2026-08-05&to=2026-08-03", 400],
      ["/admin/reports?period=custom&from=2026-04-01&to=2026-08-03", 400],
      ["/admin/reports/export?area=finance", 400],
    ] as const) {
      await expect(
        controller.handle(authenticated("GET", path)),
      ).resolves.toMatchObject({ statusCode });
    }
    expect(calls).toHaveLength(count);
    await expect(
      fixture({ role: "SUPPORT" }).handle(
        authenticated(
          "GET",
          "/admin/reports/export?from=2026-07-01&to=2026-07-02",
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
  });

  it("renders real operational read models and keeps finance role-scoped", async () => {
    const controller = fixture();
    const expectations = [
      ["/admin/customers", "customer-a@example.test"],
      ["/admin/catalog", "Neonpfad: Berlin"],
      ["/admin/suppliers", "Synthetic Supplier"],
      ["/admin/discounts", "Staging Rabatt"],
      ["/admin/support", "Bestellstatus"],
      ["/admin/fraud", "Manuelle Prüfungen"],
      ["/admin/finance", "Erfasstes Zahlungsvolumen (EUR)"],
      ["/admin/reports", "Berichte &amp; Statistiken"],
      ["/admin/settings", "Beschaffung anlegen"],
    ] as const;
    for (const [path, visible] of expectations) {
      const response = await controller.handle(authenticated("GET", path));
      expect(response.statusCode, path).toBe(200);
      expect(response.body, path).toContain(visible);
      expect(response.body, path).not.toMatch(
        /TEST-[A-Z0-9-]+|session_hash|claim_code|ciphertext/iu,
      );
    }

    const finance = await controller.handle(
      authenticated("GET", "/admin/finance"),
    );
    expect(finance.body).toContain("9.007.199.254.740.993,12 EUR");
    expect(finance.body).toContain("Teilweise erstattete Bestellungen (EUR)");
    expect(finance.body).toContain("Gesamtsicht ohne Datumsfilter");
    expect(finance.body).toContain('class="metric-grid finance-metrics"');
    expect(finance.body).toContain(
      'id="finance-payment-title">Zahlungsübersicht',
    );
    expect(finance.body).toContain('id="finance-refund-title">Erstattungen');
    expect(finance.body).toContain('type="date"');
    expect(finance.body).not.toContain("CSV exportieren");
    expect(finance.body).toContain(
      "Autoritative Teil-Erstattungsbeträge liegen im Bestellmodell derzeit nicht vor",
    );
    const report = await controller.handle(
      authenticated("GET", "/admin/reports"),
    );
    expect(report.statusCode).toBe(200);
    expect(report.body.match(/class="metric-card"/gu)).toHaveLength(8);
    expect(report.body).toContain("Erfasstes Zahlungsvolumen");
    expect(report.body).toContain("Neonpfad: Berlin");
    expect(report.body).toContain("Bestellungen nach Status");
    expect(report.body).toContain("Zeitverlauf");
    expect(report.body).not.toContain("customer-a@example.test");
    expect(report.body).toContain("Vorzeitraum");
    expect(report.body).not.toContain("finance-workspace");
    const dashboard = await controller.handle(authenticated("GET", "/admin/"));
    expect(dashboard.body).toContain("Erfasstes Zahlungsvolumen");
    expect(dashboard.body).toContain("Serverstatus");
    expect(dashboard.body).toContain("PostgreSQL");
    expect(dashboard.body).toContain("Top-Produkte");
    expect(dashboard.body).toContain("Neonpfad: Berlin");
    expect(dashboard.body).toContain("Operative Bestellzustände");
    expect(dashboard.body).toContain("Gleiche Definition wie Schnellfilter");
    expect(dashboard.body).toContain('class="recent-orders-table"');
    expect(dashboard.body).toContain(
      'class="metric-card" href="/admin/orders"',
    );
    expect(dashboard.body).toContain("/admin/orders?view=PROCESSING");
    expect(dashboard.body).not.toContain("Erfasster Umsatz");
    expect(dashboard.body).not.toContain("Kinguin API: Online");
    expect(dashboard.body).not.toContain("Kleinunternehmerstatus");

    const processingRequest = authenticated("GET", "/admin/orders");
    processingRequest.query.set("view", "PROCESSING");
    const processing = await controller.handle(processingRequest);
    expect(processing.statusCode).toBe(200);
    expect(processing.body).toContain("Aktive Schnellansicht: In Bearbeitung");
    expect(processing.body).toContain('name="view" value="PROCESSING"');

    const discounts = await controller.handle(
      authenticated("GET", "/admin/discounts"),
    );
    expect(discounts.body).toContain("Staging Rabatt");
    expect(discounts.body).toContain('href="/admin/discounts/new"');
    expect(discounts.body).toContain(
      "Einlösung wird erst nach bestätigter Zahlung verbraucht",
    );

    const customerDetail = await controller.handle(
      authenticated("GET", `/admin/customers/${targetOrderId}`),
    );
    expect(customerDetail.statusCode).toBe(200);
    expect(customerDetail.body).toContain("Kundendetail");
    expect(customerDetail.body).toContain("customer-a@example.test");
    expect(customerDetail.body).toContain("Bestellverlauf");
    expect(customerDetail.body).toContain("Arena Eleven");
    expect(customerDetail.body).not.toMatch(
      /password|session_hash|verification_token|claim_code/iu,
    );

    const support = fixture({ role: "SUPPORT" });
    await expect(
      support.handle(authenticated("GET", "/admin/support")),
    ).resolves.toMatchObject({ statusCode: 200 });
    await expect(
      support.handle(authenticated("GET", "/admin/finance")),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      support.handle(authenticated("GET", "/admin/catalog")),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      support.handle(authenticated("GET", "/admin/discounts")),
    ).resolves.toMatchObject({ statusCode: 403 });
  });

  it("renders the supplier workspace and bounded detail with authorized management actions", async () => {
    const controller = fixture({ supplierIntegrated: true });
    const listRequest = authenticated("GET", "/admin/suppliers");
    listRequest.query.set("panel", "filters");
    listRequest.query.set("sync", "NEVER");
    const list = await controller.handle(listRequest);

    expect(list.statusCode).toBe(200);
    expect(list.body).toContain("Globale Lieferantenkennzahlen");
    expect(list.body).toContain("Lieferantenfilter");
    expect(list.body).toContain('name="sync"');
    expect(list.body).toContain("Integration konfiguriert");
    expect(list.body).toContain(`/admin/suppliers/${targetOrderId}`);
    expect(list.body).toContain("Lieferant hinzufügen");
    expect(list.body).not.toMatch(
      /Verbindung testen|Jetzt synchronisieren|Zugangsdaten bearbeiten/u,
    );

    const detail = await controller.handle(
      authenticated("GET", `/admin/suppliers/${targetOrderId}`),
    );
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain("Lieferantendetail");
    expect(detail.body).toContain("Synthetischer Testadapter");
    expect(detail.body).toContain("Konfiguriert");
    expect(detail.body).toContain("Katalog");
    expect(detail.body).not.toContain("Unbekannter Status");
    expect(detail.body).toContain("Maximal 10 aktuelle Läufe");
    expect(detail.body).toContain("Maximal 25 aktuelle Datensätze");
    expect(detail.body).toContain("Bearbeiten");
    expect(detail.body).not.toMatch(
      /ciphertext|raw_payload|claim_code|session_hash/iu,
    );
  });

  it("protects name-only supplier, integration and edit forms with RBAC, exact fields, Origin and CSRF", async () => {
    const mutations = new CapturingSupplierMutations();
    const controller = fixture({ supplierMutations: mutations });
    const createPage = await controller.handle(
      authenticated("GET", "/admin/suppliers/new"),
    );
    expect(createPage.statusCode).toBe(200);
    expect(createPage.body).toContain("Lieferantenstammdaten");
    expect(createPage.body).not.toContain('name="provider_type"');
    expect(createPage.body).not.toMatch(/api.?key|credential|password/iu);
    const createCsrf = required(
      /action="\/admin\/suppliers\/new"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        createPage.body,
      )?.[1],
    );
    const operationId = required(
      /name="operation_id" value="([0-9a-f-]{36})"/u.exec(createPage.body)?.[1],
    );
    const createForm = {
      csrf: createCsrf,
      display_name: "  Prüflieferant  ",
      operation_id: operationId,
    };
    await expect(
      controller.handle(
        authenticated(
          "POST",
          "/admin/suppliers/new",
          { origin },
          { ...createForm, csrf: "0".repeat(64) },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          "/admin/suppliers/new",
          { origin: "https://attacker.invalid" },
          createForm,
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          "/admin/suppliers/new",
          { origin },
          { ...createForm, supplier_id: targetOrderId },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    const created = await controller.handle(
      authenticated("POST", "/admin/suppliers/new", { origin }, createForm),
    );
    expect(created.statusCode).toBe(303);
    expect(created.headers.Location).toMatch(
      /^\/admin\/suppliers\/[0-9a-f-]{36}\?created=1$/u,
    );
    expect(mutations.creates).toHaveLength(1);
    expect(mutations.creates[0]).toMatchObject({
      displayName: "Prüflieferant",
      operationId,
    });

    const integrationPage = await controller.handle(
      authenticated("GET", `/admin/suppliers/${targetOrderId}/integration/new`),
    );
    expect(integrationPage.statusCode).toBe(200);
    expect(integrationPage.body).toContain("Synthetischer Testadapter");
    expect(integrationPage.body).not.toMatch(
      /name="(?:api.?key|password|credential)[^"]*"/iu,
    );
    const integrationCsrf = required(
      /action="\/admin\/suppliers\/20000000-0000-4000-8000-000000000001\/integration\/new"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        integrationPage.body,
      )?.[1],
    );
    const integrationOperationId = required(
      /name="operation_id" value="([0-9a-f-]{36})"/u.exec(
        integrationPage.body,
      )?.[1],
    );
    const integrationForm = {
      adapter_type: "SYNTHETIC",
      csrf: integrationCsrf,
      operation_id: integrationOperationId,
    };
    await expect(
      controller.handle(
        authenticated(
          "POST",
          `/admin/suppliers/${targetOrderId}/integration/new`,
          { origin },
          { ...integrationForm, unexpected_field: "forbidden" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    const integrated = await controller.handle(
      authenticated(
        "POST",
        `/admin/suppliers/${targetOrderId}/integration/new`,
        { origin },
        integrationForm,
      ),
    );
    expect(integrated).toMatchObject({
      headers: {
        Location: `/admin/suppliers/${targetOrderId}?integration=created`,
      },
      statusCode: 303,
    });
    expect(mutations.integrations).toEqual([
      expect.objectContaining({
        adapterType: "SYNTHETIC",
        operationId: integrationOperationId,
        supplierId: targetOrderId,
      }),
    ]);

    const editPage = await controller.handle(
      authenticated("GET", `/admin/suppliers/${targetOrderId}/edit`),
    );
    expect(editPage.statusCode).toBe(200);
    expect(editPage.body).toContain('name="expected_version" value="1"');
    expect(editPage.body).not.toContain('name="provider_type"');
    const editCsrf = required(
      /action="\/admin\/suppliers\/20000000-0000-4000-8000-000000000001\/edit"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        editPage.body,
      )?.[1],
    );
    const edited = await controller.handle(
      authenticated(
        "POST",
        `/admin/suppliers/${targetOrderId}/edit`,
        { origin },
        {
          csrf: editCsrf,
          display_name: "Neuer Anzeigename",
          expected_version: "1",
        },
      ),
    );
    expect(edited).toMatchObject({
      statusCode: 303,
      headers: { Location: `/admin/suppliers/${targetOrderId}?updated=1` },
    });
    expect(mutations.renames).toEqual([
      {
        displayName: "Neuer Anzeigename",
        expectedVersion: 1,
        supplierId: targetOrderId,
      },
    ]);

    const support = fixture({ role: "SUPPORT" });
    await expect(
      support.handle(authenticated("GET", "/admin/suppliers/new")),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      support.handle(
        authenticated(
          "POST",
          `/admin/suppliers/${targetOrderId}/edit`,
          { origin },
          {
            csrf: editCsrf,
            display_name: "Nicht erlaubt",
            expected_version: "1",
          },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
  });

  it("renders the authoritative customer workspace and privacy-bounded detail", async () => {
    const controller = fixture();
    const request = authenticated("GET", "/admin/customers");
    request.query.set("status", "VERIFIED");
    request.query.set("orders", "WITH_ORDERS");
    request.query.set("registered_from", "2026-08-01");
    request.query.set("registered_to", "2026-09-30");
    request.query.set("sort", "EMAIL_ASC");
    const list = await controller.handle(request);

    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('class="metric-grid customer-metrics"');
    expect(list.body).toContain("Gesamtkunden");
    expect(list.body).toContain("Kunden mit Bestellungen");
    expect(list.body).toContain("Zahlungsvolumen (Kunden)");
    expect(list.body).toContain("21,99 EUR");
    expect(list.body).toContain("Neukunden (30 Tage)");
    expect(list.body).toContain(
      'href="/admin/customers?registered=LAST_30_DAYS"',
    );
    expect(list.body).toContain(
      'href="/admin/customers?orders=WITH_CAPTURED_PAYMENT"',
    );
    expect(list.body).toContain("1 E-Mail bestätigt");
    expect(list.body).toContain('href="#icon-user-plus"');
    expect(list.body).not.toContain("Kunde hinzufügen");
    expect(list.body).toContain('id="customer-search"');
    expect(list.body).toContain('class="filter-panel customer-filter-panel"');
    expect(list.body).toContain('name="orders"');
    expect(list.body).toContain('name="registered_from"');
    expect(list.body).toContain('value="EMAIL_ASC" selected');
    expect(list.body).toContain('type="hidden" name="sort" value="EMAIL_ASC"');
    expect(list.body).toContain('type="hidden" name="status" value="VERIFIED"');
    expect(list.body).toContain("customer-a@example.test");
    expect(list.body).toContain("KR-100001");
    expect(list.body).toContain(`/admin/orders?customer_id=${targetOrderId}`);
    expect(list.body).toContain(`/admin/customers/${targetOrderId}`);
    expect(list.body).not.toContain("Max Mustermann");
    expect(list.body).not.toMatch(
      /password|session_hash|verification_token|claim_code/iu,
    );

    const allCustomers = await controller.handle(
      authenticated("GET", "/admin/customers"),
    );
    expect(allCustomers.body).toContain(
      '<a class="metric-card" href="/admin/customers" aria-current="true">',
    );
    const recentRequest = authenticated("GET", "/admin/customers");
    recentRequest.query.set("registered", "LAST_30_DAYS");
    const recentCustomers = await controller.handle(recentRequest);
    expect(recentCustomers.body).toContain(
      'href="/admin/customers?registered=LAST_30_DAYS" aria-current="true"',
    );
    expect(recentCustomers.body).toContain(
      'name="registered" value="LAST_30_DAYS"',
    );
    const paymentRequest = authenticated("GET", "/admin/customers");
    paymentRequest.query.set("orders", "WITH_CAPTURED_PAYMENT");
    const paymentCustomers = await controller.handle(paymentRequest);
    expect(paymentCustomers.body).toContain(
      'href="/admin/customers?orders=WITH_CAPTURED_PAYMENT" aria-current="true"',
    );
    expect(paymentCustomers.body).toContain("Mit erfasstem Zahlungsvolumen");

    const detail = await controller.handle(
      authenticated("GET", `/admin/customers/${targetOrderId}`),
    );
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain("Kundendetail");
    expect(detail.body).toContain(`Kunden-ID ${targetOrderId}`);
    expect(detail.body).toContain("Maximal 10 aktuelle Einträge");
    expect(detail.body).toContain(`/admin/orders?customer_id=${targetOrderId}`);
    expect(detail.body).not.toMatch(
      /password|session_hash|verification_token|claim_code|provider_subject/iu,
    );
  });

  it("renders the authoritative product workspace and bounded read-only detail", async () => {
    const controller = fixture();
    const request = authenticated("GET", "/admin/catalog");
    request.query.set("platform", "PC");
    request.query.set("availability", "AVAILABLE");
    request.query.set("sort", "UPDATED_DESC");
    request.query.set("limit", "25");
    const list = await controller.handle(request);

    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('class="metric-grid product-metrics"');
    expect(list.body).toContain("Gesamtprodukte");
    expect(list.body).toContain("Mit Lieferantenangebot");
    expect(list.body).toContain('href="/admin/catalog?view=ACTIVE"');
    expect(list.body).not.toContain(
      'href="/admin/catalog?platform=PC&amp;availability=AVAILABLE&amp;sort=UPDATED_DESC&amp;limit=25&amp;view=ACTIVE"',
    );
    expect(list.body).toContain('id="product-search"');
    expect(list.body).toContain('class="filter-panel product-filter-panel"');
    expect(list.body).toContain('name="publication"');
    expect(list.body).toContain('<option value="PC" selected>PC</option>');
    expect(list.body).toContain('<option value="WINDOWS">Windows</option>');
    expect(list.body).toContain(">Verfügbares Lieferantenangebot</small>");
    expect(list.body).not.toContain("In Stock oder limitiert");
    expect(list.body).not.toContain("Unbekannter Status");
    for (const name of ["status", "platform", "type"]) {
      const select = new RegExp(
        `<select name="${name}">([\\s\\S]*?)</select>`,
        "u",
      ).exec(list.body)?.[1];
      expect(select).toBeDefined();
      const options = [
        ...(select ?? "").matchAll(
          /<option value="([^"]*)"[^>]*>([^<]+)<\/option>/gu,
        ),
      ];
      expect(new Set(options.map((option) => option[1])).size).toBe(
        options.length,
      );
      expect(new Set(options.map((option) => option[2])).size).toBe(
        options.length,
      );
    }
    expect(list.body).toContain('name="offers"');
    expect(list.body).toContain('name="availability"');
    expect(list.body).toContain('name="publication"');
    expect(list.body).toContain('value="UPDATED_DESC" selected');
    expect(list.body).toContain("Neonpfad: Berlin");
    expect(list.body).toContain("Veröffentlicht");
    expect(list.body).toContain(`/admin/catalog/${targetOrderId}`);
    expect(list.body).not.toContain("Produkt hinzufügen");

    const detail = await controller.handle(
      authenticated("GET", `/admin/catalog/${targetOrderId}`),
    );
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain("Produktdetail");
    expect(detail.body).toContain("Kanonische Kennungen");
    expect(detail.body).toContain("4000000000001");
    expect(detail.body).toContain("Synthetic Supplier");
    expect(detail.body).toContain("<dt>Plattform</dt><dd>PC</dd>");
    expect(detail.body).toContain("<dt>Produkttyp</dt><dd>Spiel</dd>");
    expect(detail.body).not.toMatch(/product.?key|raw_metadata|credential/iu);
  });

  it("builds the notification center from live states and filters it by capability", async () => {
    const ownerResponse = await fixture().handle(
      authenticated("GET", "/admin/notifications"),
    );
    expect(ownerResponse.statusCode).toBe(200);
    expect(ownerResponse.body).toContain("Offener Supportfall");
    expect(ownerResponse.body).toContain(
      "Manuelle Betrugsprüfung erforderlich",
    );
    expect(ownerResponse.body).toContain("Bestellung KR0000001");
    expect(ownerResponse.body).toContain(
      `href="/admin/fraud/${fraudReviewId}"`,
    );
    expect(ownerResponse.body).not.toMatch(
      /class="[^"]*(badge-count|unread-count)/iu,
    );
    expect(ownerResponse.body).toContain(
      "Das Panel zeigt keine erfundene Ungelesen-Zahl.",
    );

    const supportResponse = await fixture({ role: "SUPPORT" }).handle(
      authenticated("GET", "/admin/notifications"),
    );
    expect(supportResponse.statusCode).toBe(200);
    expect(supportResponse.body).toContain("Offener Supportfall");
    expect(supportResponse.body).not.toContain(
      "Manuelle Betrugsprüfung erforderlich",
    );
    expect(supportResponse.body).not.toContain(`/admin/fraud/${fraudReviewId}`);
    expect(supportResponse.body).not.toContain("Betriebsfunktion pausiert");
  });

  it("protects operations controls with manage permission, exact origin, CSRF and version", async () => {
    const mutation = new CapturingControlMutation();
    const controller = fixture({ controlMutation: mutation });
    const settings = await controller.handle(
      authenticated("GET", "/admin/settings"),
    );
    const path = "/admin/settings/controls/PROCUREMENT_CREATE";
    const csrf = new RegExp(
      `action="${path.replaceAll("/", "\\/")}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
      "u",
    ).exec(settings.body)?.[1];
    expect(settings.statusCode).toBe(200);
    expect(settings.body).toContain("Versionsgeschützte Notfallsteuerung");
    expect(settings.body).toContain("Pausieren");
    expect(settings.body).toContain('type="checkbox" name="confirm"');
    expect(settings.body).toContain('value="" selected disabled>Grund wählen');
    expect(csrf).toBeTruthy();

    const validForm = {
      capability: "PROCUREMENT_CREATE",
      confirm: "CHANGE_OPERATIONS_CONTROL",
      csrf: required(csrf),
      desired_state: "PAUSED",
      expected_version: "1",
      operation_id: "browser-control-operation",
      reason_code: "MAINTENANCE",
    };
    await expect(
      controller.handle(authenticated("GET", path)),
    ).resolves.toMatchObject({
      statusCode: 405,
    });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          path,
          { origin: "https://attacker.invalid" },
          validForm,
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          path,
          { origin },
          { ...validForm, csrf: "0".repeat(64) },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated("POST", path, { origin }, { ...validForm, confirm: "" }),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          path,
          { origin },
          { ...validForm, reason_code: "" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
    expect(mutation.inputs).toHaveLength(0);

    const changed = await controller.handle(
      authenticated("POST", path, { origin }, validForm),
    );
    expect(changed.statusCode).toBe(200);
    expect(changed.body).toContain("Funktion pausiert");
    expect(mutation.inputs).toHaveLength(1);
    expect(mutation.inputs[0]).toMatchObject({
      capability: "PROCUREMENT_CREATE",
      desiredState: "PAUSED",
      expectedVersion: 1,
      operationId: "browser-control-operation",
      reasonCode: "MAINTENANCE",
    });

    const supportSettings = await fixture({ role: "SUPPORT" }).handle(
      authenticated("GET", "/admin/settings"),
    );
    expect(supportSettings.statusCode).toBe(403);
  });

  it("renders real settings tabs, localized controls and the effect of a global pause", async () => {
    const updatedAt = new Date("2026-09-02T09:00:00Z");
    const controller = fixture({
      controlMutation: new CapturingControlMutation(),
      listControls: async () => [
        {
          capability: "GLOBAL_COMMERCE_MUTATIONS",
          state: "PAUSED",
          reasonCode: "INCIDENT_RESPONSE",
          recordVersion: 2,
          updatedAt,
        },
        {
          capability: "CHECKOUT_CREATE",
          state: "ENABLED",
          reasonCode: null,
          recordVersion: 1,
          updatedAt,
        },
        {
          capability: "STOREFRONT_ACCESS",
          state: "ENABLED",
          reasonCode: null,
          recordVersion: 1,
          updatedAt,
        },
      ],
    });
    const overview = await controller.handle(
      authenticated("GET", "/admin/settings"),
    );
    expect(overview.body).toContain("Gesamtsteuerung");
    expect(overview.body).toContain("Checkout für neue Bestellungen");
    expect(overview.body).toContain("Störungsbehebung");
    expect(overview.body).toContain("Durch Gesamtpause blockiert");
    expect(overview.body).not.toContain("Unbekannter Status");
    expect(overview.body).toContain("Website offline schalten");
    for (const [tab, title] of [
      ["shop", "Shopbetrieb"],
      ["benachrichtigungen", "Hinweise und E-Mail"],
      ["sicherheit", "Konto und Zugriffe"],
      ["zahlungen", "Zahlungsbetrieb"],
      ["integrationen", "Lieferantenprozesse"],
    ]) {
      const path = `/admin/settings?tab=${tab}`;
      expect(overview.body).toContain(`href="${path}"`);
      const view = await controller.handle(authenticated("GET", path));
      expect(view.statusCode).toBe(200);
      expect(view.body).toContain(`href="${path}" aria-current="page"`);
      expect(view.body).toContain(title);
    }
    await expect(
      controller.handle(
        authenticated("GET", "/admin/settings?tab=shop&tab=zahlungen"),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
  });

  it("requires owner permission and explicit confirmation to switch the storefront offline or online", async () => {
    const mutation = new CapturingControlMutation();
    const path = "/admin/settings/controls/STOREFRONT_ACCESS";
    const listControls: AdminOperationsRepository["listOperationsControls"] =
      async () => [
        {
          capability: "STOREFRONT_ACCESS",
          state: "PAUSED",
          reasonCode: "MAINTENANCE",
          recordVersion: 2,
          updatedAt: new Date("2026-09-02T09:00:00Z"),
        },
      ];
    const controller = fixture({ controlMutation: mutation, listControls });
    const page = await controller.handle(
      authenticated("GET", "/admin/settings"),
    );
    expect(page.body).toContain("Website wieder online schalten");
    const csrf = required(
      /action="\/admin\/settings\/controls\/STOREFRONT_ACCESS"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        page.body,
      )?.[1],
    );
    const fields = {
      capability: "STOREFRONT_ACCESS",
      confirm: "CHANGE_OPERATIONS_CONTROL",
      csrf,
      desired_state: "ENABLED",
      expected_version: "2",
      operation_id: "browser-resume-storefront",
      reason_code: "",
    };
    const auditor = fixture({
      role: "SECURITY_AUDITOR",
      controlMutation: mutation,
      listControls,
    });
    const readOnly = await auditor.handle(
      authenticated("GET", "/admin/settings"),
    );
    expect(readOnly.body).toContain("Nur lesend");
    expect(readOnly.body).not.toContain(`action="${path}"`);
    await expect(
      auditor.handle(authenticated("POST", path, { origin }, fields)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          path,
          { origin },
          {
            ...fields,
            desired_state: "PAUSED",
            reason_code: "SUPPLIER_INCIDENT",
          },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
    expect(mutation.inputs).toHaveLength(0);
    const resumed = await controller.handle(
      authenticated("POST", path, { origin }, fields),
    );
    expect(resumed.statusCode).toBe(200);
    expect(resumed.body).toContain("Website wieder online");
    const paused = await controller.handle(
      authenticated(
        "POST",
        path,
        { origin },
        {
          ...fields,
          desired_state: "PAUSED",
          expected_version: "3",
          operation_id: "browser-pause-storefront",
          reason_code: "MAINTENANCE",
        },
      ),
    );
    expect(paused.statusCode).toBe(200);
    expect(paused.body).toContain("Website im Wartungsmodus");
    expect(
      mutation.inputs.map(({ capability, desiredState }) => [
        capability,
        desiredState,
      ]),
    ).toEqual([
      ["STOREFRONT_ACCESS", "ENABLED"],
      ["STOREFRONT_ACCESS", "PAUSED"],
    ]);
  });

  it("renders semantic icons in the four support KPI cards", async () => {
    const response = await fixture().handle(
      authenticated("GET", "/admin/support"),
    );

    expect(response.statusCode).toBe(200);
    const metrics = response.body
      .split('aria-label="Supportkennzahlen">')[1]
      ?.split("</section>")[0];
    expect(
      [...(metrics ?? "").matchAll(/<use href="#icon-([^"]+)"><\/use>/gu)].map(
        ([, name]) => name,
      ),
    ).toEqual(["headset", "file", "clock", "alert"]);
  });

  it("offers internal ticket creation only to authorized staff and requires exact-origin CSRF", async () => {
    const supportOperations = new CapturingSupportOperations();
    const controller = fixture({ supportOperations });
    const path = "/admin/support/new";
    const list = await controller.handle(
      authenticated("GET", "/admin/support"),
    );
    expect(list.body).toContain('href="/admin/support/new"');
    const page = await controller.handle(authenticated("GET", path));
    expect(page.body).toContain("Interne Erstnotiz");
    const csrf = required(
      /name="csrf" value="([a-f0-9]{64})"/u.exec(
        page.body.slice(page.body.indexOf('action="/admin/support/new"')),
      )?.[1],
    );
    const form = {
      csrf,
      category: "OTHER",
      priority: "HIGH",
      message: "Synthetic internal ticket",
      order_id: "",
    };
    const finance = fixture({ role: "FINANCE", supportOperations });
    await expect(
      finance.handle(authenticated("GET", path)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      finance.handle(authenticated("POST", path, { origin }, form)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(authenticated("POST", path, {}, form)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          path,
          { origin },
          { ...form, customer_id: targetOrderId },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          path,
          { origin },
          { ...form, order_id: "invalid" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
    expect(supportOperations.creations).toHaveLength(0);
    await expect(
      controller.handle(authenticated("POST", path, { origin }, form)),
    ).resolves.toMatchObject({
      headers: { Location: `/admin/support/${targetOrderId}` },
      statusCode: 303,
    });
    expect(supportOperations.creations).toHaveLength(1);
    expect(supportOperations.creations[0]).toMatchObject({
      category: "OTHER",
      priority: "HIGH",
      message: "Synthetic internal ticket",
      orderId: null,
    });
  });

  it("renders support detail and protects customer-visible replies with exact-origin CSRF", async () => {
    const supportOperations = new CapturingSupportOperations();
    const controller = fixture({ supportOperations });
    const detailPath = `/admin/support/${targetOrderId}`;
    const detail = await controller.handle(authenticated("GET", detailPath));
    const action = `${detailPath}/note`;
    const csrf = new RegExp(
      `action="${action.replaceAll("/", "\\/")}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
      "u",
    ).exec(detail.body)?.[1];

    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain("Supportfall ");
    expect(detail.body).toContain("<dt>Kurz-ID</dt><dd>20000000-0000</dd>");
    expect(detail.body).toContain("Supportfall erstellt");
    expect(detail.body).toContain("Priorität geändert");
    expect(detail.body).toContain("Normal → Hoch");
    expect(detail.body).toContain("Supportfall geschlossen");
    expect(detail.body).toContain("Gelöst → Geschlossen");
    expect(detail.body).toContain("Support-Team (Sascha, 1001) ·");
    expect(detail.body).not.toContain("Unbekannter Status");
    expect(detail.body).toContain("Für Kunden sichtbar");
    expect(detail.body).toContain("Interne Notiz");
    expect(detail.body).toContain("Status ändern");
    expect(detail.body).not.toContain("<script>alert(1)</script>");
    expect(csrf).toBeTruthy();

    const form = {
      csrf: required(csrf),
      message: "Sichere Antwort an den Kunden",
      visibility: "CUSTOMER_VISIBLE",
    };
    await expect(
      controller.handle(authenticated("POST", action, {}, form)),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          { origin },
          { ...form, visibility: "OWNER_ONLY" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 400 });
    expect(supportOperations.notes).toHaveLength(1);

    await expect(
      controller.handle(authenticated("POST", action, { origin }, form)),
    ).resolves.toMatchObject({
      headers: { Location: detailPath },
      statusCode: 303,
    });
    expect(supportOperations.notes).toHaveLength(2);
    expect(supportOperations.notes.at(-1)).toMatchObject({
      caseId: targetOrderId,
      message: "Sichere Antwort an den Kunden",
      visibility: "CUSTOMER_VISIBLE",
    });
  });

  it("makes reveal POST-only, rejects invalid CSRF and returns no key after a valid attempt", async () => {
    const controller = fixture();
    const path = `/admin/orders/${targetOrderId}/product-key/reveal`;
    await expect(
      controller.handle(authenticated("GET", path)),
    ).resolves.toMatchObject({ statusCode: 405, headers: { Allow: "POST" } });
    await expect(
      controller.handle(
        authenticated("POST", path, { origin }, { csrf: "0".repeat(64) }),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    const detail = await controller.handle(
      authenticated("GET", `/admin/orders/${targetOrderId}`),
    );
    const csrf = new RegExp(
      `action="${path.replaceAll("/", "\\/")}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
      "u",
    ).exec(detail.body)?.[1];
    expect(csrf).toBeTruthy();
    const response = await controller.handle(
      authenticated("POST", path, { origin }, { csrf: required(csrf) }),
    );
    expect(response.statusCode).toBe(409);
    expect(response.body).toContain(
      "Es wurde kein Produktschlüssel offengelegt",
    );
    expect(response.body).not.toMatch(/TEST-[A-Z0-9-]+/u);
  });

  it("protects the staging fulfillment action with capability, exact origin, CSRF and confirmation", async () => {
    const delayed = new CapturingDelayedFulfillment();
    const controller = fixture({ delayed, delayedEligible: true });
    const path = `/admin/orders/${targetOrderId}/staging-fulfillment`;
    const detail = await controller.handle(
      authenticated("GET", `/admin/orders/${targetOrderId}`),
    );
    const csrf = new RegExp(
      `action="${path.replaceAll("/", "\\/")}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
      "u",
    ).exec(detail.body)?.[1];
    expect(detail.body).toContain("Synthetische Auslieferung bestätigen");
    expect(csrf).toBeTruthy();

    await expect(
      controller.handle(authenticated("GET", path)),
    ).resolves.toMatchObject({ statusCode: 405 });
    for (const candidate of [
      authenticated(
        "POST",
        path,
        { origin: "https://attacker.invalid" },
        {
          confirm: "SYNTHETIC_DELAYED_FULFILLMENT",
          csrf: required(csrf),
        },
      ),
      authenticated(
        "POST",
        path,
        { origin },
        { confirm: "WRONG", csrf: required(csrf) },
      ),
      authenticated(
        "POST",
        path,
        { origin },
        {
          confirm: "SYNTHETIC_DELAYED_FULFILLMENT",
          csrf: "0".repeat(64),
        },
      ),
    ]) {
      await expect(controller.handle(candidate)).resolves.toMatchObject({
        statusCode: 403,
      });
    }
    expect(delayed.calls).toHaveLength(0);

    const completed = await controller.handle(
      authenticated(
        "POST",
        path,
        { origin },
        {
          confirm: "SYNTHETIC_DELAYED_FULFILLMENT",
          csrf: required(csrf),
        },
      ),
    );
    expect(completed.statusCode).toBe(200);
    expect(completed.body).toContain("Auslieferung abgeschlossen");
    expect(delayed.calls).toHaveLength(1);
    expect(completed.body).not.toMatch(/SYNTHETIC_[A-Z0-9_-]{10,}/u);

    const support = fixture({
      delayed: new CapturingDelayedFulfillment(),
      delayedEligible: true,
      role: "SUPPORT",
    });
    const supportDetail = await support.handle(
      authenticated("GET", `/admin/orders/${targetOrderId}`),
    );
    expect(supportDetail.body).not.toContain(
      "Synthetische Auslieferung bestätigen",
    );
  });

  it("rejects duplicate query fields and returns generic backend failures", async () => {
    const malformed = authenticated("GET", "/admin/orders");
    malformed.query.append("search", targetOrderId);
    malformed.query.append("search", targetOrderId);
    await expect(fixture().handle(malformed)).resolves.toMatchObject({
      statusCode: 400,
    });

    const controller = fixture({ backendUnavailable: true });
    const response = await controller.handle(authenticated("GET", "/admin/"));
    expect(response.statusCode).toBe(503);
    expect(response.body).toContain("vorübergehend nicht verfügbar");
    expect(response.body).not.toContain("synthetic backend detail");
  });

  it("protects staff and audit routes server-side and renders responsive safe views", async () => {
    await expect(
      fixture({ role: "SUPPORT" }).handle(authenticated("GET", "/admin/staff")),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      fixture({ role: "SUPPORT" }).handle(authenticated("GET", "/admin/audit")),
    ).resolves.toMatchObject({ statusCode: 403 });

    const staff = await fixture().handle(authenticated("GET", "/admin/staff"));
    const createStaffPage = await fixture().handle(
      authenticated("GET", "/admin/staff/new"),
    );
    expect(staff.body).toContain('href="/admin/staff/new"');
    expect(staff.body).not.toContain('name="first_name"');
    expect(createStaffPage.body).toContain(
      "Die Mitarbeiter-ID wird automatisch vergeben.",
    );
    expect(createStaffPage.body).not.toMatch(
      /name="(employee_number|password)"/u,
    );
    const roles = await fixture().handle(
      authenticated("GET", "/admin/staff?view=roles&role=SUPPORT"),
    );
    expect(roles.body).toContain("Standardrechte");
    expect(roles.body).toContain("Nicht enthalten");
    expect(staff.statusCode).toBe(200);
    expect(staff.body).toContain("Mitarbeiter &amp; Rollen");
    expect(staff.body).toContain('class="staff-table"');
    expect(staff.body).toContain('data-label="Mitarbeiter-ID"');
    expect(staff.body).toContain("synthetic.staff@example.test");
    expect(staff.body).toContain("Support");
    expect(staff.body).toContain("Aktiv");
    expect(staff.body).toContain(
      "Synthetic &lt;script&gt;alert(1)&lt;/script&gt; Staff",
    );
    expect(staff.body).not.toContain("<script>alert(1)</script>");
    expect(staff.body).not.toMatch(
      /TEST-[A-Z0-9-]+|session_code|session_hash/iu,
    );

    const audit = await fixture().handle(authenticated("GET", "/admin/audit"));
    expect(audit.statusCode).toBe(200);
    expect(audit.body).toContain('class="audit-table"');
    expect(audit.body).toContain("Berliner Zeit");
    expect(audit.body).toContain('href="/admin/audit">Zurücksetzen</a>');
    expect(audit.body).toContain("auf dieser Seite");
    expect(audit.body).toContain("Mitarbeiter angelegt");
    expect(audit.body).toContain("Admin-Vorgang");
    expect(audit.body).toContain("Erfolgreich");
    expect(audit.body).toContain("Neue Rolle: Finanzen");
    expect(audit.body).toContain("Vorherige Rolle: Support");
    expect(audit.body).toContain("Berechtigung: Audit-Protokoll anzeigen");
    const auditTable =
      audit.body
        .split('<table class="audit-table">')[1]
        ?.split("</table>")[0] ?? "";
    expect(auditTable).not.toMatch(
      /cookie|authorization|csrf|session.?hash|product.?key/iu,
    );
    expect(visibleText(auditTable)).not.toMatch(
      /ADMIN_STAFF_CREATED|ADMIN_ROLE_CHANGED|FINANCE|SUPPORT|AUDIT_VIEW|SUCCEEDED/u,
    );

    const detail = await fixture().handle(
      authenticated("GET", `/admin/staff/${targetOrderId}`),
    );
    expect(detail.body).toContain("Standardberechtigungen");
    expect(detail.body).toContain("Bestellungen anzeigen");
    expect(detail.body).toContain("Rollen- und Berechtigungsverlauf");
    expect(visibleText(detail.body)).not.toMatch(
      /ADMIN_ACCESS|ORDER_VIEW|PROJECT_OWNER|SECURITY_AUDITOR/u,
    );
  });

  it("accepts real Audit calendar days and rejects normalized or inverted dates", async () => {
    const controller = fixture({ role: "SECURITY_AUDITOR" });
    await expect(
      controller.handle(
        authenticated("GET", "/admin/audit?from=2028-02-29&to=2028-02-29"),
      ),
    ).resolves.toMatchObject({ statusCode: 200 });
    for (const dates of [
      "from=2026-02-29",
      "to=2026-04-31",
      "from=0000-01-01",
      "from=2026-04-02&to=2026-04-01",
    ]) {
      await expect(
        controller.handle(authenticated("GET", `/admin/audit?${dates}`)),
      ).resolves.toMatchObject({ statusCode: 400 });
    }
  });

  it("keeps staff mutations POST-only and exact-origin CSRF-bound", async () => {
    const controller = fixture();
    const detailPath = `/admin/staff/${targetOrderId}`;
    const detail = await controller.handle(authenticated("GET", detailPath));
    expect(detail.statusCode).toBe(200);
    const action = `${detailPath}/role`;
    const csrf = new RegExp(
      `action="${action.replaceAll("/", "\\/")}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
      "u",
    ).exec(detail.body)?.[1];
    expect(csrf).toBeTruthy();
    await expect(
      controller.handle(authenticated("GET", action)),
    ).resolves.toMatchObject({ statusCode: 405 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          {},
          { csrf: required(csrf), role: "FINANCE" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          { origin: "https://attacker.invalid" },
          { csrf: required(csrf), role: "FINANCE" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          { origin },
          { csrf: required(csrf), role: "FINANCE" },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          { origin },
          { csrf: required(csrf), role: "FINANCE", confirm: "yes" },
        ),
      ),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: detailPath },
    });
  });

  it("edits staff profile fields in place only after opening the settings control", async () => {
    const controller = fixture();
    const path = `/admin/staff/${targetOrderId}`;
    const view = await controller.handle(authenticated("GET", path));
    expect(view.body).toContain(
      `href="${path}?edit=profile#staff-profile" aria-label="Stammdaten bearbeiten"`,
    );
    expect(view.body).not.toContain("Stammdaten speichern");
    expect(view.body).not.toContain('name="first_name"');
    const editing = await controller.handle(
      authenticated("GET", `${path}?edit=profile`),
    );
    const form =
      editing.body
        .split('class="staff-profile-form"')[1]
        ?.split("</form>")[0] ?? "";
    expect(form).toContain('name="first_name"');
    expect(form).toContain('name="last_name"');
    expect(form).toContain('name="email"');
    expect(form).toContain("Mitarbeiter-ID");
    expect(form).toContain("Stammdaten speichern");
    expect(form).toContain("Änderung der Stammdaten bestätigen");
    expect(form).toContain(`href="${path}#staff-profile">Abbrechen`);
    const csrf = required(
      /name="csrf" value="([a-f0-9]{64})"/u.exec(form)?.[1],
    );
    const fields = {
      csrf,
      first_name: "Synthetic",
      last_name: "Staff",
      email: "example@example.test",
    };
    await expect(
      controller.handle(
        authenticated("POST", `${path}/profile`, { origin }, fields),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          `${path}/profile`,
          { origin },
          { ...fields, confirm: "yes" },
        ),
      ),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: `${path}?notice=profile-saved` },
    });
  });

  it("only enables confirmed deletion for a disabled employee", async () => {
    const detailPath = `/admin/staff/${targetOrderId}`;
    const action = `${detailPath}/delete`;
    for (const staffStatus of ["ACTIVE", "DISABLED"] as const) {
      const controller = fixture({ staffStatus });
      const detail = await controller.handle(authenticated("GET", detailPath));
      const form =
        detail.body
          .split('class="inline-form staff-delete-form"')[1]
          ?.split("</form>")[0] ?? "";
      expect(form).toContain(
        staffStatus === "ACTIVE"
          ? 'type="submit" disabled>Löschen'
          : 'name="confirm" value="yes" required',
      );
      const csrf = required(
        /name="csrf" value="([a-f0-9]{64})"/u.exec(form)?.[1],
      );
      await expect(
        controller.handle(authenticated("POST", action, { origin }, { csrf })),
      ).resolves.toMatchObject({ statusCode: 403 });
      await expect(
        controller.handle(
          authenticated("POST", action, { origin }, { csrf, confirm: "yes" }),
        ),
      ).resolves.toMatchObject({
        statusCode: 303,
        headers: {
          Location:
            staffStatus === "ACTIVE"
              ? `${detailPath}?notice=delete-blocked`
              : "/admin/staff",
        },
      });
    }
  });

  it("sends a staff invitation to the newly created identity, not a password", async () => {
    const invitations: Parameters<AdminPasswordResetPort["requestForStaff"]>[] =
      [];
    const controller = fixture({
      staffMail: async (...args) => {
        invitations.push(args);
        return "ACCEPTED";
      },
    });
    const create = await controller.handle(
      authenticated("GET", "/admin/staff/new"),
    );
    const form =
      create.body.split('action="/admin/staff" method="post"')[1] ?? "";
    const csrf = required(
      /name="csrf" value="([a-f0-9]{64})"/u.exec(form)?.[1],
    );
    const response = await controller.handle(
      authenticated(
        "POST",
        "/admin/staff",
        { origin },
        {
          csrf,
          first_name: "Synthetic",
          last_name: "Employee",
          email: "new@example.test",
          role: "SUPPORT",
        },
      ),
    );
    expect(response.statusCode).toBe(303);
    expect(invitations).toHaveLength(1);
    expect(invitations[0]).toEqual([
      adminId,
      expect.any(String),
      "new@example.test",
      expect.any(String),
      true,
    ]);
    expect(response.headers.Location).toBe(
      `/admin/staff/${invitations[0]?.[1]}?notice=invite-sent`,
    );
  });

  it("renders the bounded campaign workspace and parses human discount values", async () => {
    const promotions = new CapturingPromotionRepository();
    const controller = fixture({ promotionRepository: promotions });
    const overview = await controller.handle(
      authenticated("GET", "/admin/discounts?status=ACTIVE&limit=10"),
    );
    expect(overview.statusCode).toBe(200);
    expect(overview.body).toContain("Rabatte &amp; Kampagnen");
    expect(overview.body).toContain("Staging Rabatt");
    expect(overview.body).toContain("Handlungsbedarf");
    expect(overview.body).toContain('aria-current="true"');
    expect(overview.body).toMatch(
      /<details class="filter-panel"><summary>Filter und Sortierung/u,
    );
    expect(overview.body).not.toContain("Produkt-IDs");

    const form = await controller.handle(
      authenticated("GET", "/admin/discounts/new"),
    );
    expect(form.body).toContain("discount-unit-percentage");
    expect(form.body).toContain("discount-unit-fixed");
    expect(form.body).toContain(
      "Bei „Ausgewählte Produkte“ erfolgt die Zuordnung nach dem Anlegen im Kampagnendetail.",
    );
    expect(form.body).toContain(
      "Die Kampagne wird zunächst als Entwurf gespeichert.",
    );
    expect(form.body).not.toContain(
      "ordnen Sie Produkte anschließend im Kampagnendetail",
    );
    const csrf =
      /action="\/admin\/discounts\/new"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        form.body,
      )?.[1];
    const operationId = /name="operation_id" value="([0-9a-f-]{36})"/u.exec(
      form.body,
    )?.[1];
    expect(csrf).toBeTruthy();
    expect(operationId).toBeTruthy();
    const response = await controller.handle(
      authenticated(
        "POST",
        "/admin/discounts/new",
        { origin },
        {
          code: "staging20",
          csrf: required(csrf),
          discount_type: "PERCENTAGE",
          discount_value: "20",
          ends_at: "",
          internal_description: "Interner Test",
          minimum_subtotal: "5,00",
          name: "Browser Test",
          operation_id: required(operationId),
          product_scope: "ALL_ELIGIBLE_PRODUCTS",
          starts_at: "",
          usage_limit: "12",
          usage_mode: "LIMITED",
        },
      ),
    );
    expect(response.statusCode).toBe(303);
    expect(promotions.creates[0]).toMatchObject({
      code: "STAGING20",
      discountValue: 2_000n,
      minimumSubtotalMinor: 500n,
      usageLimit: 12n,
    });

    const manuallyFiltered = await controller.handle(
      authenticated("GET", "/admin/discounts?discount_type=PERCENTAGE&panel=1"),
    );
    expect(manuallyFiltered.body).toMatch(
      /<details class="filter-panel" open><summary>Filter und Sortierung <span class="filter-count">1 aktiv/u,
    );
  });

  it("preserves safe promotion fields after validation errors", async () => {
    const controller = fixture();
    const form = await controller.handle(
      authenticated("GET", "/admin/discounts/new"),
    );
    const csrf = required(
      /action="\/admin\/discounts\/new"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"/u.exec(
        form.body,
      )?.[1],
    );
    const operationId = required(
      /name="operation_id" value="([0-9a-f-]{36})"/u.exec(form.body)?.[1],
    );
    const response = await controller.handle(
      authenticated(
        "POST",
        "/admin/discounts/new",
        { origin },
        {
          code: "bad",
          csrf,
          discount_type: "PERCENTAGE",
          discount_value: "100",
          ends_at: "",
          internal_description: "Bleibt erhalten",
          minimum_subtotal: "",
          name: "Sicherer Entwurf",
          operation_id: operationId,
          product_scope: "SELECTED_PRODUCTS",
          starts_at: "",
          usage_limit: "7",
          usage_mode: "LIMITED",
        },
      ),
    );
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('value="Sicherer Entwurf"');
    expect(response.body).toContain("Bleibt erhalten");
    expect(response.body).toContain('value="SELECTED_PRODUCTS" selected');
    expect(response.body).toContain('value="LIMITED" checked');
    expect(response.body).toContain('value="7"');
  });

  it("keeps campaign mutations POST-only, exact-field, origin and CSRF protected", async () => {
    const promotions = new CapturingPromotionRepository();
    const controller = fixture({ promotionRepository: promotions });
    const detailPath = `/admin/discounts/${targetOrderId}`;
    const detail = await controller.handle(authenticated("GET", detailPath));
    expect(detail.statusCode).toBe(200);
    expect(detail.body).toContain("Kampagnendetail");
    expect(detail.body).toContain("<span>Status</span>");
    expect(detail.body).not.toContain("Effektiver Status");
    expect(detail.body).toContain("Technische Hinweise");
    expect(detail.body).toContain(">KR0000042</a>");
    const action = `${detailPath}/lifecycle`;
    const csrf = new RegExp(
      `action="${action.replaceAll("/", "\\/")}"[^>]*><input type="hidden" name="csrf" value="([a-f0-9]{64})"`,
      "u",
    ).exec(detail.body)?.[1];
    expect(csrf).toBeTruthy();
    await expect(
      controller.handle(authenticated("GET", action)),
    ).resolves.toMatchObject({ statusCode: 405 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          {},
          {
            csrf: required(csrf),
            expected_version: "1",
            lifecycle: "DISABLED",
          },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          { origin },
          {
            csrf: required(csrf),
            expected_version: "1",
            lifecycle: "DISABLED",
            usage: "99",
          },
        ),
      ),
    ).resolves.toMatchObject({ statusCode: 403 });
    await expect(
      controller.handle(
        authenticated(
          "POST",
          action,
          { origin },
          {
            csrf: required(csrf),
            expected_version: "1",
            lifecycle: "DISABLED",
          },
        ),
      ),
    ).resolves.toMatchObject({
      statusCode: 303,
      headers: { Location: `${detailPath}?updated=1` },
    });
    expect(promotions.transitions).toHaveLength(1);

    const denied = await fixture({ role: "SUPPORT" }).handle(
      authenticated("GET", "/admin/discounts"),
    );
    expect(denied.statusCode).toBe(403);
    const supportShell = await fixture({ role: "SUPPORT" }).handle(
      authenticated("GET", "/admin/"),
    );
    expect(supportShell.body).not.toContain('href="/admin/discounts"');
  });
});

const fixture = (
  options: {
    readonly additionalSession?: {
      readonly adminId: string;
      readonly rawSession: string;
      readonly role: "FINANCE" | "SUPPORT";
    };
    readonly backendUnavailable?: boolean;
    readonly controlMutation?: AdminOperationsControlMutationPort;
    readonly listControls?: AdminOperationsRepository["listOperationsControls"];
    readonly customerAccessConfirmed?: boolean;
    readonly emptyFraud?: boolean;
    readonly noFraudHistory?: boolean;
    readonly financeRows?: readonly AdminFinanceCurrencySummary[];
    readonly financeActivity?: AdminFinanceActivity;
    readonly reportAggregates?: AdminOperationsRepository["reportAggregates"];
    readonly reportRecords?: AdminOperationsRepository["reportRecords"];
    readonly reportAudit?: MemoryAudit;
    readonly fraudOrderMissing?: boolean;
    readonly fraudDecisions?: StagingFraudDecisionPort;
    readonly kinguinReview?: KinguinReviewPort;
    readonly fraudHistory?: boolean;
    readonly fraudReasons?: readonly string[];
    readonly fraudResolvedAt?: Date;
    readonly supportOperations?: AdminSupportOperationsPort;
    readonly supplierMutations?: AdminSupplierMutationRepository;
    readonly supplierIntegrated?: boolean;
    readonly promotionRepository?: PromotionRepository;
    readonly promotionEvidence?: boolean;
    readonly delayed?: StagingDelayedFulfillmentPort;
    readonly delayedEligible?: boolean;
    readonly role?:
      "PROJECT_OWNER" | "SUPPORT" | "FINANCE" | "SECURITY_AUDITOR";
    readonly passwordResetResult?:
      "COMPLETED" | "INVALID_OR_EXPIRED" | "PASSWORD_INVALID";
    readonly staffMail?: AdminPasswordResetPort["requestForStaff"];
    readonly staffStatus?: "ACTIVE" | "DISABLED";
  } = {},
): AdminHttpController => {
  const audit = options.reportAudit ?? new MemoryAudit();
  const fraudReview = {
    openedAt: new Date("2026-09-02T09:00:00.000Z"),
    orderId: targetOrderId,
    orderReference: "KR0000001",
    reasonCodes: options.fraudReasons ?? [
      "MANUAL_REVIEW_POLICY_MATCH",
      "PAYMENT_NOT_CONFIRMED",
      "VELOCITY_ORDER_COUNT_REVIEW",
      "VELOCITY_AMOUNT_REVIEW",
      "INTERNAL_TEST_SIGNAL",
    ],
    resolvedAt: options.fraudResolvedAt ?? null,
    reviewId: fraudReviewId,
    status: options.fraudResolvedAt ? "APPROVED" : "OPEN",
  };
  const sessions: AdminSessionRepository = {
    findByHash: async (hash) => {
      if (hash === hashAdminSession(rawSession, hmacMaterial)) {
        return {
          adminId,
          assurance: "MFA",
          displayName: "Project Owner",
          expiresAt: new Date("2026-09-03T00:00:00.000Z"),
          identityStatus: "ACTIVE",
          revokedAt: null,
          roles: [options.role ?? "PROJECT_OWNER"],
        };
      }
      const additional = options.additionalSession;
      return additional &&
        hash === hashAdminSession(additional.rawSession, hmacMaterial)
        ? {
            adminId: additional.adminId,
            assurance: "STAGING_SYNTHETIC",
            displayName: "Synthetic Staff",
            expiresAt: new Date("2026-09-03T00:00:00.000Z"),
            identityStatus: "ACTIVE",
            revokedAt: null,
            roles: [additional.role],
          }
        : null;
    },
    revoke: async () => undefined,
    touch: async () => undefined,
  };
  const passwordAuthentication: AdminPasswordLoginPort = {
    login: async (email, password) =>
      email === adminEmail && password === adminPassword
        ? { authenticated: true, rawSession }
        : { authenticated: false },
  };
  const passwordReset: AdminPasswordResetPort = {
    requestForStaff: options.staffMail ?? (async () => "ACCEPTED"),
    request: async () => ({ accepted: true }),
    reset: async (_token, password, confirmation) =>
      password !== confirmation
        ? { status: "PASSWORD_MISMATCH" }
        : { status: options.passwordResetResult ?? "COMPLETED" },
  };
  const orders: AdminOrderReadRepository = {
    dashboard: async () => {
      if (options.backendUnavailable)
        throw new Error("synthetic backend detail");
      return {
        attentionOrders: 0,
        failedOrders: 0,
        processingOrders: 1,
        recentOrders: [
          {
            ...summary(),
            customerAccessConfirmed:
              options.customerAccessConfirmed ??
              summary().customerAccessConfirmed,
          },
        ],
        revenueByCurrency: [],
        topProducts: [
          {
            productId: "10000000-0000-4000-8000-000000000001",
            productTitle: "Neonpfad: Berlin",
            purchasedQuantity: 1,
          },
        ],
        totalOrders: 1,
      };
    },
    findSummary: async () => (options.fraudOrderMissing ? null : summary()),
    findDetail: async () => ({
      ...(options.delayedEligible ? eligibleSummary() : summary()),
      correlationId: "corr-admin",
      customerId: null,
      deliveryState: "PENDING",
      encryptedSecretAvailable: true,
      externalSupplierOrderId: "safe-external-reference",
      fulfillmentOperationStatus: "DELIVERY_PENDING",
      guestClaimStatus: "NOT_AVAILABLE",
      history: [],
      invoiceStatus: "NOT_AVAILABLE",
      promotion: options.promotionEvidence
        ? {
            baseAmountMinor: "1299",
            campaignId: "71000000-0000-4000-8000-000000000001",
            campaignName: "Staging 20",
            code: "STAGING20",
            consumedAt: new Date("2026-09-15T10:01:00.000Z"),
            currency: "EUR",
            discountAmountMinor: "259",
            discountType: "PERCENTAGE",
            discountValue: "2000",
            finalAmountMinor: "1040",
          }
        : null,
      retrievalState: "RETRIEVED",
      supplierId: "supplier-reference",
    }),
    list: async () => ({
      metrics: {
        attentionOrders: 0,
        failedOrders: 0,
        processingOrders: 1,
        totalOrders: 1,
      },
      orders: [
        {
          ...summary(),
          customerAccessConfirmed:
            options.customerAccessConfirmed ??
            summary().customerAccessConfirmed,
        },
      ],
      totalCount: 1,
    }),
  };
  const staff: AdminStaffRepository = {
    changeRole: async () => "UPDATED",
    create: async () => "UPDATED",
    updateProfile: async () => "UPDATED",
    deleteDisabledProfile: async () =>
      options.staffStatus === "DISABLED" ? "UPDATED" : "DELETE_BLOCKED",
    findDetail: async () => ({
      activeIndividualCapabilities: [],
      adminId: targetOrderId,
      createdAt: new Date("2026-09-01T09:00:00.000Z"),
      displayName: "Synthetic <script>alert(1)</script> Staff",
      effectiveCapabilities: ["ADMIN_ACCESS", "ORDER_VIEW"],
      emailNormalized: "synthetic.staff@example.test",
      employeeNumber: "STAFF-001",
      firstName: "Synthetic",
      hasAdditionalPermissions: false,
      lastAuditAt: null,
      lastLoginAt: null,
      lastName: "Staff",
      permissionHistory: [],
      role: "SUPPORT",
      roleCapabilities: ["ADMIN_ACCESS", "ORDER_VIEW"],
      roleHistory: [
        {
          grantedAt: new Date("2026-09-01T09:00:00.000Z"),
          revokedAt: null,
          role: "SUPPORT",
        },
      ],
      status: options.staffStatus ?? "ACTIVE",
      updatedAt: new Date("2026-09-01T09:00:00.000Z"),
    }),
    grantPermission: async () => "UPDATED",
    list: async () => ({
      totalCount: 1,
      metrics: { total: 1, active: 1, additional: 0, roles: { SUPPORT: 1 } },
      activity: [],
      staff: [
        {
          adminId: targetOrderId,
          createdAt: new Date("2026-09-01T09:00:00.000Z"),
          displayName: "Synthetic <script>alert(1)</script> Staff",
          emailNormalized: "synthetic.staff@example.test",
          employeeNumber: "STAFF-001",
          firstName: "Synthetic",
          hasAdditionalPermissions: false,
          lastLoginAt: null,
          lastName: "Staff",
          role: "SUPPORT",
          status: "ACTIVE",
          updatedAt: new Date("2026-09-01T09:00:00.000Z"),
        },
      ],
    }),
    listAudit: async () => ({
      entries: [
        {
          actorId: adminId,
          entityId: targetOrderId,
          entityType: "ADMIN_IDENTITY",
          eventType: "ADMIN_ACTION",
          id: targetOrderId,
          outcome: "SUCCEEDED",
          reasonCode: "ADMIN_STAFF_CREATED",
          safeDetails: {
            action: "ADMIN_ROLE_CHANGED",
            capability: "AUDIT_VIEW",
            newRole: "FINANCE",
            previousRole: "SUPPORT",
            sessionCode: "must-not-render",
          },
          timestampUtc: new Date("2026-09-01T09:00:00.000Z"),
        },
      ],
    }),
    revokePermission: async () => "UPDATED",
    setStatus: async () => "UPDATED",
  };
  const operations: AdminOperationsRepository = {
    reportRecords:
      options.reportRecords ?? (async () => ({ columns: [], records: [] })),
    financeSummary: async () =>
      options.financeRows ?? [
        {
          capturedAmountMinor: "900719925474099312",
          capturedOrders: 1,
          currency: "EUR",
          partiallyRefundedOrders: 1,
          refundedAmountMinor: "0",
          refundedOrders: 0,
        },
      ],
    reportAggregates:
      options.reportAggregates ??
      (async (range, areas, detail) =>
        detail
          ? [
              ...(areas.includes("orders")
                ? [
                    {
                      kind: "orders",
                      bucket: "total" as const,
                      label: null,
                      day: null,
                      currency: null,
                      count: 2,
                      amountMinor: "0",
                    },
                    {
                      kind: "orders",
                      bucket: "day" as const,
                      label: null,
                      day: range.from,
                      currency: null,
                      count: 2,
                      amountMinor: "0",
                    },
                    {
                      kind: "orders",
                      bucket: "group" as const,
                      label: "COMPLETED",
                      day: null,
                      currency: null,
                      count: 2,
                      amountMinor: "0",
                    },
                  ]
                : []),
              ...(areas.includes("catalog")
                ? [
                    {
                      kind: "product-units",
                      bucket: "group" as const,
                      label: "Neonpfad: Berlin",
                      day: null,
                      currency: null,
                      count: 1,
                      amountMinor: "0",
                    },
                  ]
                : []),
            ]
          : []),
    listCustomers: async () => ({
      items: [
        {
          createdAt: new Date("2026-09-01T09:00:00.000Z"),
          customerId: targetOrderId,
          email: "customer-a@example.test",
          lastOrderAt: new Date("2026-09-02T09:00:00.000Z"),
          lastOrderReference: "KR-100001",
          lastOrderStatus: "COMPLETED",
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
        totalCustomers: 1,
        verifiedCustomers: 1,
      },
      totalCount: 1,
    }),
    findCustomer: async () => ({
      createdAt: new Date("2026-09-01T09:00:00.000Z"),
      customerId: targetOrderId,
      email: "customer-a@example.test",
      lastOrderAt: new Date("2026-09-02T09:00:00.000Z"),
      lastOrderReference: "KR-100001",
      lastOrderStatus: "COMPLETED",
      orderCount: 1,
      verificationState: "VERIFIED",
    }),
    fraudReviewMetrics: async () => ({
      total: options.noFraudHistory ? 0 : 9,
      open: options.noFraudHistory ? 0 : 3,
      approved: options.noFraudHistory ? 0 : 4,
      rejected: options.noFraudHistory ? 0 : 1,
      cancelled: options.noFraudHistory ? 0 : 1,
      oldestOpenAt: options.noFraudHistory ? null : fraudReview.openedAt,
      decisionSampleSize: options.noFraudHistory ? 0 : 5,
      averageDecisionSeconds: options.noFraudHistory ? null : 1440,
    }),
    fraudReviewTrend: async () => [
      {
        date: "2026-09-01",
        opened: options.noFraudHistory ? 0 : 1,
        approved: 0,
        rejected: 0,
      },
      {
        date: "2026-09-02",
        opened: 0,
        approved: options.noFraudHistory ? 0 : 1,
        rejected: 0,
      },
    ],
    financeActivity: async (range) => ({
      daily: (options.financeActivity?.daily ?? []).filter(
        (row) => row.date >= range.from && row.date <= range.to,
      ),
      recent: (options.financeActivity?.recent ?? []).filter((event) => {
        const date = event.occurredAt.toISOString().slice(0, 10);
        return date >= range.from && date <= range.to;
      }),
    }),
    listFraudReviews: async () => ({
      items: options.emptyFraud ? [] : [fraudReview],
    }),
    findFraudReview: async (id) =>
      !options.emptyFraud && id === fraudReviewId ? fraudReview : null,
    listFraudReviewHistory: async (order, review) =>
      options.fraudHistory &&
      order === targetOrderId &&
      review === fraudReviewId
        ? [
            {
              reviewId: earlierFraudReviewId,
              status: "REJECTED",
              resolvedAt: new Date("2026-09-01T10:00:00Z"),
            },
          ]
        : [],
    listOperationsControls:
      options.listControls ??
      (async () => [
        {
          capability: "PROCUREMENT_CREATE",
          reasonCode: null,
          recordVersion: 1,
          state: "ENABLED",
          updatedAt: new Date("2026-09-02T09:00:00.000Z"),
        },
      ]),
    listProducts: async () => ({
      items: [
        {
          active: true,
          availableOfferCount: 1,
          lifecycle: "IN_STOCK",
          offerCount: 2,
          platform: "PC",
          productId: targetOrderId,
          productType: "GAME",
          publicationState: "PUBLISHED" as const,
          supplierCount: 1,
          title: "Neonpfad: Berlin",
          updatedAt: new Date("2026-09-02T09:00:00.000Z"),
        },
      ],
      metrics: {
        activeProducts: 1,
        availableProducts: 1,
        productsWithOffers: 1,
        totalProducts: 1,
      },
      totalCount: 1,
    }),
    findProduct: async () => ({
      active: true,
      availableOfferCount: 1,
      createdAt: new Date("2026-09-01T09:00:00.000Z"),
      identifiers: [{ type: "EAN", value: "4000000000001", verified: true }],
      lifecycle: "IN_STOCK",
      offerCount: 2,
      offers: [
        {
          active: true,
          availability: "IN_STOCK",
          offerId: targetOrderId,
          supplierName: "Synthetic Supplier",
          supplierOfferReference: "SYNTHETIC-OFFER",
          updatedAt: new Date("2026-09-02T09:00:00.000Z"),
        },
      ],
      platform: "PC",
      productId: targetOrderId,
      productType: "GAME",
      publicationState: "PUBLISHED" as const,
      publicationStorefronts: ["KEYRANO"],
      supplierCount: 1,
      title: "Neonpfad: Berlin",
      updatedAt: new Date("2026-09-02T09:00:00.000Z"),
    }),
    listSuppliers: async () => ({
      items: [
        {
          availableOfferCount: 1,
          currentOfferCount: 1,
          displayName: "Synthetic Supplier",
          integration: options.supplierIntegrated
            ? supplierIntegrationFixture()
            : null,
          lastSuccessfulSyncAt: null,
          latestSyncAt: null,
          latestSyncStatus: null,
          mappedProductCount: 1,
          productCount: 1,
          recordVersion: 1,
          reviewRequiredCount: 0,
          supplierCode: "synthetic",
          supplierId: targetOrderId,
          updatedAt: new Date("2026-09-02T09:00:00.000Z"),
        },
      ],
      metrics: {
        suppliersRequiringAttention: 0,
        suppliersWithOffers: 1,
        suppliersWithProducts: 1,
        totalSuppliers: 1,
      },
      totalCount: 1,
    }),
    findSupplier: async () => ({
      availableOfferCount: 1,
      capabilities: ["CATALOG"],
      createdAt: new Date("2026-09-01T09:00:00.000Z"),
      currentOfferCount: 1,
      displayName: "Synthetic Supplier",
      integration: options.supplierIntegrated
        ? supplierIntegrationFixture()
        : null,
      lastSuccessfulSyncAt: null,
      latestSyncAt: null,
      latestSyncStatus: null,
      mappedProductCount: 1,
      productCount: 1,
      recordVersion: 1,
      recentOffers: [],
      recentSyncRuns: [],
      reviewRequiredCount: 0,
      supplierCode: "synthetic",
      supplierId: targetOrderId,
      updatedAt: new Date("2026-09-02T09:00:00.000Z"),
    }),
    listSupportCases: async () => ({
      items: [
        {
          caseId: targetOrderId,
          category: "ORDER_STATUS",
          customerEmail: "customer-a@example.test",
          orderId: targetOrderId,
          priority: "NORMAL",
          status: "OPEN",
          updatedAt: new Date("2026-09-02T09:00:00.000Z"),
        },
      ],
    }),
  };
  return new AdminHttpController(
    new AdminAuthenticationService(
      sessions,
      audit,
      hmacMaterial,
      "STAGING",
      () => new Date("2026-09-02T10:00:00.000Z"),
    ),
    passwordAuthentication,
    passwordReset,
    new AdminOrderService(orders, audit, hmacMaterial, "STAGING"),
    new AdminStaffService(staff, audit, hmacMaterial, "STAGING"),
    { allowedOrigin: origin, csrfSecret: hmacMaterial, secureCookies: true },
    options.delayed,
    new AdminOperationsService(
      operations,
      audit,
      hmacMaterial,
      "STAGING",
      undefined,
      options.controlMutation,
      options.supportOperations ?? new CapturingSupportOperations(),
    ),
    new AdminSupplierService(
      options.supplierMutations ?? new CapturingSupplierMutations(),
      audit,
      "STAGING",
      () => new Date("2026-09-02T10:00:00.000Z"),
    ),
    new AdminPromotionService(
      options.promotionRepository ?? new CapturingPromotionRepository(),
      audit,
      "STAGING",
      () => new Date("2026-09-02T10:00:00.000Z"),
    ),
    options.fraudDecisions,
    options.kinguinReview,
  );
};

const supplierIntegrationFixture = () => ({
  adapterType: "SYNTHETIC",
  capabilities: ["catalog"],
  createdAt: new Date("2026-09-01T09:00:00.000Z"),
  credentialsConfigured: false,
  integrationId: "30000000-0000-4000-8000-000000000001",
  recordVersion: 1,
  status: "CONFIGURED",
  supportsConnectionTest: false,
  supportsManualSync: false,
  updatedAt: new Date("2026-09-02T09:00:00.000Z"),
});

class CapturingPromotionRepository implements PromotionRepository {
  public readonly creates: Parameters<PromotionRepository["create"]>[0][] = [];
  public readonly updates: Parameters<PromotionRepository["update"]>[0][] = [];
  public readonly transitions: Parameters<
    PromotionRepository["transition"]
  >[0][] = [];
  public readonly productMutations: Parameters<
    PromotionRepository["setProductEligibility"]
  >[0][] = [];

  public async list(input: Parameters<PromotionRepository["list"]>[0]) {
    const campaign = promotionFixture();
    return {
      active: 1,
      attention: 0,
      campaigns: input.status && input.status !== "ACTIVE" ? [] : [campaign],
      limit: input.limit,
      page: input.page,
      planned: 0,
      total: 1,
      totalCount: 1,
    };
  }

  public async find() {
    return {
      ...promotionFixture(),
      recentUsage: [
        {
          consumedAt: new Date("2026-09-02T10:00:00.000Z"),
          currency: "EUR" as const,
          discountAmountMinor: 100n,
          finalAmountMinor: 1_199n,
          operatorReference: "KR0000042",
          orderId: targetOrderId,
        },
      ],
      selectedProducts: [],
    };
  }

  public async create(input: Parameters<PromotionRepository["create"]>[0]) {
    this.creates.push(input);
    return { id: input.id, status: "CREATED" as const };
  }

  public async update(input: Parameters<PromotionRepository["update"]>[0]) {
    this.updates.push(input);
    return "UPDATED" as const;
  }

  public async setProductEligibility(
    input: Parameters<PromotionRepository["setProductEligibility"]>[0],
  ) {
    this.productMutations.push(input);
    return "UPDATED" as const;
  }

  public async searchProducts() {
    return [
      {
        active: true,
        id: targetOrderId,
        platform: "PC",
        title: "Neonpfad: Berlin",
      },
    ];
  }

  public async transition(
    input: Parameters<PromotionRepository["transition"]>[0],
  ) {
    this.transitions.push(input);
    return "UPDATED" as const;
  }

  public async quote() {
    return null;
  }
  public async findReservation() {
    return null;
  }
  public async reserve() {
    return null;
  }
  public async consume() {
    return "UNAVAILABLE" as const;
  }
  public async release() {
    return undefined;
  }
}

const promotionFixture = () => ({
  code: "STAGING10",
  consumedCount: 0n,
  createdAt: new Date("2026-09-01T09:00:00.000Z"),
  currency: "EUR" as const,
  discountType: "PERCENTAGE" as const,
  discountValue: 1_000n,
  endsAt: null,
  hasCommittedUsage: false,
  id: targetOrderId,
  internalDescription: "Synthetische Kampagne",
  lifecycle: "ENABLED" as const,
  minimumSubtotalMinor: null,
  name: "Staging Rabatt",
  operationId: "a2000000-0000-4000-8000-000000000001",
  productIds: [] as readonly string[],
  productScope: "ALL_ELIGIBLE_PRODUCTS" as const,
  recordVersion: 1,
  reservedCount: 0n,
  startsAt: null,
  updatedAt: new Date("2026-09-02T09:00:00.000Z"),
  usageLimit: 25n,
});

class CapturingSupplierMutations implements AdminSupplierMutationRepository {
  public readonly creates: Parameters<
    AdminSupplierMutationRepository["create"]
  >[0][] = [];
  public readonly renames: Parameters<
    AdminSupplierMutationRepository["rename"]
  >[0][] = [];
  public readonly integrations: Parameters<
    AdminSupplierMutationRepository["configureIntegration"]
  >[0][] = [];

  public async create(
    input: Parameters<AdminSupplierMutationRepository["create"]>[0],
  ) {
    this.creates.push(input);
    return { status: "CREATED" as const, supplierId: input.supplierId };
  }

  public async rename(
    input: Parameters<AdminSupplierMutationRepository["rename"]>[0],
  ) {
    this.renames.push(input);
    return "UPDATED" as const;
  }

  public async configureIntegration(
    input: Parameters<
      AdminSupplierMutationRepository["configureIntegration"]
    >[0],
  ) {
    this.integrations.push(input);
    return "CREATED" as const;
  }
}

class CapturingControlMutation implements AdminOperationsControlMutationPort {
  public readonly inputs: Parameters<
    AdminOperationsControlMutationPort["change"]
  >[0][] = [];
  public async change(
    input: Parameters<AdminOperationsControlMutationPort["change"]>[0],
  ) {
    this.inputs.push(input);
    return {
      control: {
        capability: input.capability,
        createdAt: new Date("2026-09-01T08:00:00.000Z"),
        reasonCode: input.reasonCode,
        recordVersion: input.expectedVersion + 1,
        state: input.desiredState,
        updatedAt: new Date("2026-09-02T10:00:00.000Z"),
      },
      status: "UPDATED" as const,
    };
  }
}

class CapturingSupportOperations implements AdminSupportOperationsPort {
  public readonly creations: Parameters<
    AdminSupportOperationsPort["create"]
  >[0][] = [];
  public readonly notes: Parameters<
    AdminSupportOperationsPort["addNote"]
  >[0][] = [];

  public async detail() {
    return supportDetailFixture();
  }

  public async create(
    input: Parameters<AdminSupportOperationsPort["create"]>[0],
  ) {
    this.creations.push(input);
    return { detail: supportDetailFixture(), status: "OK" as const };
  }

  public async addNote(
    input: Parameters<AdminSupportOperationsPort["addNote"]>[0],
  ) {
    this.notes.push(input);
    if (
      input.visibility !== "CUSTOMER_VISIBLE" &&
      input.visibility !== "INTERNAL"
    )
      return { code: "BAD_REQUEST" as const, status: "FAILED" as const };
    return { detail: supportDetailFixture(), status: "OK" as const };
  }

  public async changePriority() {
    return { detail: supportDetailFixture(), status: "OK" as const };
  }

  public async transition() {
    return { detail: supportDetailFixture(), status: "OK" as const };
  }
}

const supportDetailFixture = () => ({
  operators: [
    {
      adminId: "operator-fixture",
      displayName: "Sascha",
      employeeNumber: "1001",
    },
  ],
  case: {
    category: "ORDER_STATUS" as const,
    closedAt: null,
    correlationId: "support-case-fixture" as never,
    createdAt: new Date("2026-09-02T08:00:00.000Z"),
    customerId: "10000000-0000-4000-8000-000000000001" as never,
    id: targetOrderId,
    orderId: targetOrderId,
    priority: "NORMAL" as const,
    recordVersion: 1,
    resolutionCode: null,
    resolvedAt: null,
    source: "CUSTOMER" as const,
    status: "OPEN" as const,
    updatedAt: new Date("2026-09-02T09:00:00.000Z"),
  },
  events: [
    {
      actorReference: "10000000-0000-4000-8000-000000000001",
      actorType: "CUSTOMER" as const,
      caseId: targetOrderId,
      eventType: "CASE_CREATED" as const,
      fromPriority: null,
      fromStatus: null,
      id: "50000000-0000-4000-8000-000000000001",
      linkTargetId: null,
      linkType: null,
      occurredAt: new Date("2026-09-02T08:00:00.000Z"),
      toPriority: null,
      toStatus: null,
    },
    {
      actorReference: "operator-fixture",
      actorType: "OPERATOR" as const,
      caseId: targetOrderId,
      eventType: "PRIORITY_CHANGED" as const,
      fromPriority: "NORMAL" as const,
      fromStatus: null,
      id: "50000000-0000-4000-8000-000000000002",
      linkTargetId: null,
      linkType: null,
      occurredAt: new Date("2026-09-02T08:30:00.000Z"),
      toPriority: "HIGH" as const,
      toStatus: null,
    },
    {
      actorReference: "operator-fixture",
      actorType: "OPERATOR" as const,
      caseId: targetOrderId,
      eventType: "CASE_CLOSED" as const,
      fromPriority: null,
      fromStatus: "RESOLVED" as const,
      id: "50000000-0000-4000-8000-000000000003",
      linkTargetId: null,
      linkType: null,
      occurredAt: new Date("2026-09-02T09:00:00.000Z"),
      toPriority: null,
      toStatus: "CLOSED" as const,
    },
  ],
  links: [],
  messages: [
    {
      authorType: "CUSTOMER" as const,
      body: "Problem & <script>alert(1)</script>",
      caseId: targetOrderId,
      createdAt: new Date("2026-09-02T08:00:00.000Z"),
      id: "60000000-0000-4000-8000-000000000001",
      visibility: "CUSTOMER_VISIBLE" as const,
    },
    {
      authorType: "OPERATOR" as const,
      body: "Interne Untersuchung",
      caseId: targetOrderId,
      createdAt: new Date("2026-09-02T08:30:00.000Z"),
      id: "60000000-0000-4000-8000-000000000002",
      visibility: "INTERNAL" as const,
    },
  ],
});

class CapturingDelayedFulfillment implements StagingDelayedFulfillmentPort {
  public readonly calls: Parameters<
    StagingDelayedFulfillmentPort["complete"]
  >[0][] = [];
  public async complete(
    input: Parameters<StagingDelayedFulfillmentPort["complete"]>[0],
  ) {
    this.calls.push(input);
    return { status: "COMPLETED" as const };
  }
}

class MemoryAudit implements AuditEventPort {
  public readonly events: AuditEvent[] = [];
  public async append(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}
const summary = () => ({
  amountMinor: "2199",
  createdAt: new Date("2026-09-02T09:00:00.000Z"),
  currency: "EUR",
  customerAccessConfirmed: false,
  customerEmail: "customer@example.test",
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
  updatedAt: new Date("2026-09-02T09:01:00.000Z"),
});
const eligibleSummary = () => ({
  ...summary(),
  fulfillmentStatus: "NOT_STARTED",
  procurementStatus: "NOT_STARTED",
  status: "PAYMENT_CAPTURED",
});
const request = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
  form: Record<string, string> = {},
): AdminHttpRequest => {
  const url = new URL(path, origin);
  return {
    form: new URLSearchParams(form),
    headers,
    method,
    path: url.pathname,
    query: url.searchParams,
  };
};
const authenticated = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
  form: Record<string, string> = {},
): AdminHttpRequest =>
  request(
    method,
    path,
    { cookie: `keyrano_admin_session=${rawSession}`, ...headers },
    form,
  );
const cookiePair = (setCookie: string): string =>
  required(setCookie.split(";", 1)[0]);
const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Expected value");
  return value;
};
const visibleText = (html: string): string =>
  html.replaceAll(/<[^>]+>/gu, " ").replaceAll(/\s+/gu, " ");
