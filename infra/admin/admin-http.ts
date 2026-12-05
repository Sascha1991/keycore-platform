import { randomUUID } from "node:crypto";

import type {
  AdminAuthenticationService,
  AdminPasswordLoginPort,
  AdminPasswordResetPort,
  AdminOrderDetail,
  AdminOrderListResult,
  AdminOrderService,
  AdminOrderSummary,
  AdminPrincipal,
  AdminStaffDetail,
  AdminStaffService,
  AdminStaffWorkspace,
  AdminAuditEntry,
  AdminRole,
  AdminCapability,
  AdminOperationsService,
  AdminCustomerSummary,
  AdminSupplierDetail,
  AdminSupplierListResult,
  AdminSupplierAdapterOption,
  AdminSupplierService,
  AdminSupportCaseSummary,
  AdminSupportActor,
  AdminSupportCaseDetail,
  AdminFraudReviewSummary,
  AdminFraudReviewDetail,
  AdminFraudReviewMetrics,
  AdminFraudReviewDay,
  AdminOperationsControlSummary,
  AdminFinanceCurrencySummary,
  AdminFinanceDailySummary,
  AdminFinanceDateRange,
  AdminFinanceWorkspace,
  AdminReportArea,
  AdminReportRecords,
  AdminReportsWorkspace,
  AdminOperationsListResult,
  AdminCustomerListResult,
  AdminProductDetail,
  AdminProductListResult,
  AdminNotificationItem,
  OperationsControlReasonCode,
  OperatorSupportCaseDetail,
  SupportCaseCategory,
  SupportCasePriority,
  SupportCaseResolutionCode,
  SupportCaseStatus,
  SupportMessageVisibility,
  AdminPromotionService,
  PromotionDetail,
  PromotionEffectiveStatus,
  PromotionOverview,
  PromotionProductOption,
} from "../../packages/platform/src/contracts.js";
import {
  AdminAccessError,
  AdminSupplierConflictError,
  adminCapabilities,
  adminFinanceDays,
  adminReportAreas,
  adminProductLifecycleValues,
  adminProductPlatformValues,
  adminRoles,
  canAssignAdminRole,
  canCreateStaff,
  canManageStaffProfiles,
  capabilitiesForRole,
  createAdminCsrf,
  effectivePromotionStatus,
  hasAdminCapability,
  newAdminCorrelationId,
  verifyAdminCsrf,
  orderId,
  operationsCapabilities,
  productTypes,
  sensitiveAdminCapabilities,
  PromotionConflictError,
} from "../../packages/platform/src/contracts.js";
import type { StagingDelayedFulfillmentPort } from "../storefront/staging-delayed-fulfillment.js";
import {
  mayDecideStagingFraud,
  type StagingFraudDecisionPort,
} from "./staging-fraud-decisions.js";
import {
  adminAuditCodeLabel,
  adminAuditEventTypeLabel,
  adminAuditOutcomeLabel,
  adminCapabilityLabel,
  adminEntityTypeLabel,
  adminFraudReasonLabels,
  adminOrderStatuses,
  adminProductLifecycleLabel,
  adminProductPlatformLabel,
  adminProductTypeLabel,
  adminRoleLabel,
  adminStaffStatusLabel,
  adminStatusLabel,
  formatAdminAuditSafeDetails,
} from "./admin-presentation.js";
import {
  buildReportView,
  reportAreaLabels,
  reportGroupsForMetric,
  type ReportView,
} from "./admin-report-model.js";
import { renderAdminReportPdf } from "./admin-report-pdf.js";
import {
  kinguinReviewCategoryLabel,
  kinguinReviewDecisionLabel,
  kinguinReviewFilterLabel,
  kinguinReviewFilters,
  kinguinReviewPageSize,
  kinguinReviewSource,
  kinguinReviewUnclassified,
  parseKinguinReviewQuery,
  type KinguinReviewPage,
  type KinguinReviewPort,
  type KinguinReviewQuery,
} from "./staging-kinguin-review.js";

export interface AdminHttpRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly form: URLSearchParams;
}

export interface AdminHttpResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface AdminHttpConfig {
  readonly allowedOrigin: string;
  readonly csrfSecret: string;
  readonly secureCookies: boolean;
}

const sessionCookieName = "keyrano_admin_session";

export class AdminHttpController {
  public constructor(
    private readonly authentication: AdminAuthenticationService,
    private readonly passwordAuthentication: AdminPasswordLoginPort,
    private readonly passwordReset: AdminPasswordResetPort,
    private readonly orders: AdminOrderService,
    private readonly staff: AdminStaffService,
    private readonly config: AdminHttpConfig,
    private readonly delayedFulfillment?: StagingDelayedFulfillmentPort,
    private readonly operations?: AdminOperationsService,
    private readonly supplierManagement?: AdminSupplierService,
    private readonly promotionManagement?: AdminPromotionService,
    private readonly fraudDecisions?: StagingFraudDecisionPort,
    private readonly kinguinReview?: KinguinReviewPort,
  ) {}

  public async handle(request: AdminHttpRequest): Promise<AdminHttpResponse> {
    try {
      if (request.path === "/admin/login")
        return await this.handleLogin(request);
      if (request.path === "/admin/password-reset")
        return await this.handlePasswordResetRequest(request);
      const passwordResetMatch =
        /^\/admin\/password-reset\/([A-Za-z0-9_-]{1,128})$/u.exec(request.path);
      if (passwordResetMatch?.[1])
        return await this.handlePasswordReset(request, passwordResetMatch[1]);
      if (request.path === "/admin/recovery")
        return await this.handleRecovery(request);
      const rawSession = readCookie(request.headers.cookie, sessionCookieName);
      if (!rawSession)
        return redirect(
          "/admin/login",
          clearSessionCookie(this.config.secureCookies),
        );
      const authenticated = await this.authentication.authenticate(
        rawSession,
        newAdminCorrelationId(),
      );
      if (!authenticated.authenticated || !authenticated.principal) {
        return redirect(
          "/admin/login",
          clearSessionCookie(this.config.secureCookies),
        );
      }
      const principal = authenticated.principal;
      if (request.path === "/admin/logout")
        return await this.handleLogout(request, principal, rawSession);
      if (request.method === "GET" && request.path === "/admin/")
        return await this.dashboard(principal);
      if (request.method === "GET" && request.path === "/admin/orders")
        return await this.orderList(principal, request);
      if (request.method === "GET" && request.path === "/admin/customers")
        return await this.customerList(principal, request);
      if (request.method === "GET" && request.path === "/admin/catalog")
        return await this.productList(principal, request);
      if (request.method === "GET" && request.path === "/admin/suppliers")
        return await this.supplierList(principal, request);
      if (request.path === "/admin/suppliers/new") {
        if (request.method === "GET")
          return await this.supplierCreateForm(principal);
        if (request.method === "POST")
          return await this.supplierCreate(principal, request);
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          { Allow: "GET, POST" },
        );
      }
      if (request.method === "GET" && request.path === "/admin/discounts")
        return await this.discounts(principal, request);
      if (request.path === "/admin/discounts/new") {
        if (request.method === "GET")
          return await this.promotionCreateForm(principal);
        if (request.method === "POST")
          return await this.promotionCreate(principal, request);
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          { Allow: "GET, POST" },
        );
      }
      if (request.method === "GET" && request.path === "/admin/support")
        return await this.supportList(principal, request);
      if (request.path === "/admin/support/new") {
        if (request.method === "GET") return this.supportCreateForm(principal);
        if (request.method === "POST")
          return await this.supportCreate(principal, request);
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          {
            Allow: "GET, POST",
          },
        );
      }
      if (request.method === "GET" && request.path === "/admin/fraud")
        return await this.fraudList(principal, request);
      const fraudDetailMatch = /^\/admin\/fraud\/([0-9a-f-]{36})$/iu.exec(
        request.path,
      );
      if (request.method === "GET" && fraudDetailMatch?.[1])
        return await this.fraudDetail(principal, fraudDetailMatch[1]);
      const fraudDecisionMatch =
        /^\/admin\/fraud\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/decision$/u.exec(
          request.path,
        );
      if (fraudDecisionMatch?.[1]) {
        if (request.method !== "POST")
          return this.render(
            405,
            errorContent("Anfrage nicht verfügbar."),
            principal,
            { Allow: "POST" },
          );
        return await this.fraudDecision(
          principal,
          fraudDecisionMatch[1],
          request,
        );
      }
      if (request.method === "GET" && request.path === "/admin/finance")
        return await this.finance(principal, request.query);
      if (request.method === "GET" && request.path === "/admin/finance/export")
        return await this.financeExport(principal, request.query);
      if (request.method === "GET" && request.path === "/admin/reports")
        return await this.reports(principal, request.query);
      if (request.method === "GET" && request.path === "/admin/reports/export")
        return await this.reports(principal, request.query, true);
      if (request.method === "GET" && request.path === "/admin/settings")
        return await this.settings(principal, request.query);
      if (request.method === "GET" && request.path === "/admin/notifications")
        return await this.notifications(principal);
      const customerDetailMatch =
        /^\/admin\/customers\/([0-9a-f-]{36})$/iu.exec(request.path);
      if (request.method === "GET" && customerDetailMatch?.[1])
        return await this.customerDetail(principal, customerDetailMatch[1]);
      const productDetailMatch = /^\/admin\/catalog\/([0-9a-f-]{36})$/iu.exec(
        request.path,
      );
      if (request.method === "GET" && productDetailMatch?.[1])
        return await this.productDetail(
          principal,
          productDetailMatch[1],
          request.query,
        );
      const supplierDetailMatch =
        /^\/admin\/suppliers\/([0-9a-f-]{36})$/iu.exec(request.path);
      if (request.method === "GET" && supplierDetailMatch?.[1])
        return await this.supplierDetail(
          principal,
          supplierDetailMatch[1],
          request.query,
        );
      const supplierEditMatch =
        /^\/admin\/suppliers\/([0-9a-f-]{36})\/edit$/iu.exec(request.path);
      if (supplierEditMatch?.[1]) {
        if (request.method === "GET")
          return await this.supplierEditForm(principal, supplierEditMatch[1]);
        if (request.method === "POST")
          return await this.supplierEdit(
            principal,
            supplierEditMatch[1],
            request,
          );
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          { Allow: "GET, POST" },
        );
      }
      const supplierIntegrationMatch =
        /^\/admin\/suppliers\/([0-9a-f-]{36})\/integration\/new$/iu.exec(
          request.path,
        );
      if (supplierIntegrationMatch?.[1]) {
        if (request.method === "GET")
          return await this.supplierIntegrationForm(
            principal,
            supplierIntegrationMatch[1],
          );
        if (request.method === "POST")
          return await this.supplierIntegrationCreate(
            principal,
            supplierIntegrationMatch[1],
            request,
          );
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          { Allow: "GET, POST" },
        );
      }
      const promotionDetailMatch =
        /^\/admin\/discounts\/([0-9a-f-]{36})$/iu.exec(request.path);
      if (request.method === "GET" && promotionDetailMatch?.[1])
        return await this.promotionDetail(
          principal,
          promotionDetailMatch[1],
          request.query,
        );
      const promotionEditMatch =
        /^\/admin\/discounts\/([0-9a-f-]{36})\/edit$/iu.exec(request.path);
      if (promotionEditMatch?.[1]) {
        if (request.method === "GET")
          return await this.promotionEditForm(principal, promotionEditMatch[1]);
        if (request.method === "POST")
          return await this.promotionEdit(
            principal,
            promotionEditMatch[1],
            request,
          );
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          { Allow: "GET, POST" },
        );
      }
      const promotionProductMatch =
        /^\/admin\/discounts\/([0-9a-f-]{36})\/products$/iu.exec(request.path);
      if (request.method === "POST" && promotionProductMatch?.[1])
        return await this.promotionProductMutation(
          principal,
          promotionProductMatch[1],
          request,
        );
      const promotionTransitionMatch =
        /^\/admin\/discounts\/([0-9a-f-]{36})\/lifecycle$/iu.exec(request.path);
      if (promotionTransitionMatch?.[1]) {
        if (request.method === "POST")
          return await this.promotionTransition(
            principal,
            promotionTransitionMatch[1],
            request,
          );
        return this.render(
          405,
          errorContent("Anfrage nicht verfügbar."),
          principal,
          { Allow: "POST" },
        );
      }
      const controlMatch = /^\/admin\/settings\/controls\/([A-Z_]+)$/u.exec(
        request.path,
      );
      if (controlMatch?.[1]) {
        if (request.method !== "POST")
          return this.render(
            405,
            errorContent("Anfrage nicht verfügbar."),
            principal,
            { Allow: "POST" },
          );
        return await this.changeOperationsControl(
          principal,
          controlMatch[1],
          request,
        );
      }
      if (request.method === "GET" && request.path === "/admin/staff")
        return await this.staffList(principal, request.query);
      if (request.method === "GET" && request.path === "/admin/staff/new")
        return this.staffCreatePage(principal);
      if (request.path === "/admin/staff" && request.method === "POST")
        return await this.createStaff(principal, request);
      if (request.method === "GET" && request.path === "/admin/audit")
        return await this.auditList(principal, request);
      const supportDetailMatch = /^\/admin\/support\/([0-9a-f-]{36})$/iu.exec(
        request.path,
      );
      if (request.method === "GET" && supportDetailMatch?.[1])
        return await this.supportDetail(principal, supportDetailMatch[1]);
      const supportMutationMatch =
        /^\/admin\/support\/([0-9a-f-]{36})\/(note|priority|status)$/iu.exec(
          request.path,
        );
      if (supportMutationMatch?.[1] && supportMutationMatch[2]) {
        if (request.method !== "POST")
          return this.render(
            405,
            errorContent("Anfrage nicht verfügbar."),
            principal,
            { Allow: "POST" },
          );
        return await this.supportMutation(
          principal,
          supportMutationMatch[1],
          supportMutationMatch[2],
          request,
        );
      }
      const staffDetailMatch = /^\/admin\/staff\/([0-9a-f-]{36})$/iu.exec(
        request.path,
      );
      if (request.method === "GET" && staffDetailMatch?.[1])
        return await this.staffDetail(
          principal,
          staffDetailMatch[1],
          request.query.get("notice"),
          request.query.get("edit") === "profile",
        );
      const staffMutationMatch =
        /^\/admin\/staff\/([0-9a-f-]{36})\/(disable|enable|role|profile|password-link|delete|permissions\/(grant|revoke))$/iu.exec(
          request.path,
        );
      if (staffMutationMatch?.[1] && staffMutationMatch[2]) {
        if (request.method !== "POST")
          return this.render(
            405,
            errorContent("Anfrage nicht verfügbar."),
            principal,
            { Allow: "POST" },
          );
        return await this.staffMutation(
          principal,
          staffMutationMatch[1],
          staffMutationMatch[2],
          request,
        );
      }
      const detailMatch = /^\/admin\/orders\/([0-9a-f-]{36})$/iu.exec(
        request.path,
      );
      if (request.method === "GET" && detailMatch?.[1])
        return await this.orderDetail(principal, detailMatch[1], request.query);
      const delayedMatch =
        /^\/admin\/orders\/([0-9a-f-]{36})\/staging-fulfillment$/iu.exec(
          request.path,
        );
      if (delayedMatch?.[1]) {
        if (request.method !== "POST")
          return this.render(
            405,
            errorContent("Anfrage nicht verfügbar."),
            principal,
            { Allow: "POST" },
          );
        return await this.completeStagingFulfillment(
          principal,
          delayedMatch[1],
          request,
        );
      }
      const revealMatch =
        /^\/admin\/orders\/([0-9a-f-]{36})\/product-key\/reveal$/iu.exec(
          request.path,
        );
      if (revealMatch?.[1]) {
        if (request.method !== "POST")
          return this.render(
            405,
            errorContent("Anfrage nicht verfügbar."),
            principal,
            { Allow: "POST" },
          );
        return await this.revealAttempt(principal, revealMatch[1], request);
      }
      return this.render(
        404,
        errorContent("Bereich nicht verfügbar."),
        principal,
      );
    } catch (error) {
      if (error instanceof AdminAccessError) {
        const status =
          error.reasonCode === "ADMIN_ACCESS_DENIED"
            ? 403
            : error.reasonCode === "ADMIN_INPUT_INVALID"
              ? 400
              : 404;
        return this.render(
          status,
          errorContent("Diese Admin-Anfrage ist nicht verfügbar."),
        );
      }
      return this.render(
        503,
        errorContent("Der Admin-Bereich ist vorübergehend nicht verfügbar."),
      );
    }
  }

  private async handleLogin(
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    if (request.method === "GET") return loginPage();
    if (request.method !== "POST")
      return this.render(
        405,
        errorContent("Anfrage nicht verfügbar."),
        undefined,
        { Allow: "GET, POST" },
      );
    if (
      !this.validOrigin(request) ||
      !hasExactFields(request.form, ["email", "password"])
    )
      return this.render(400, errorContent("Anmeldung nicht möglich."));
    const result = await this.passwordAuthentication.login(
      request.form.get("email") ?? "",
      request.form.get("password") ?? "",
      newAdminCorrelationId(),
    );
    if (!result.authenticated || !result.rawSession)
      return this.render(401, errorContent("Anmeldung nicht möglich."));
    return redirect(
      "/admin/",
      sessionCookie(result.rawSession, this.config.secureCookies),
    );
  }

  private async handleRecovery(
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    if (request.method === "GET") return recoveryPage();
    if (request.method !== "POST")
      return this.render(
        405,
        errorContent("Anfrage nicht verfügbar."),
        undefined,
        { Allow: "GET, POST" },
      );
    if (
      !this.validOrigin(request) ||
      !hasExactFields(request.form, ["session_code"])
    )
      return this.render(400, errorContent("Anmeldung nicht möglich."));
    const rawSession = request.form.get("session_code") ?? "";
    const result = await this.authentication.authenticate(
      rawSession,
      newAdminCorrelationId(),
    );
    if (!result.authenticated)
      return this.render(401, errorContent("Anmeldung nicht möglich."));
    return redirect(
      "/admin/",
      sessionCookie(rawSession, this.config.secureCookies),
    );
  }

  private async handlePasswordResetRequest(
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    if (request.method === "GET") return passwordResetRequestPage();
    if (request.method !== "POST")
      return this.render(
        405,
        errorContent("Anfrage nicht verfügbar."),
        undefined,
        {
          Allow: "GET, POST",
        },
      );
    if (!this.validOrigin(request) || !hasExactFields(request.form, ["email"]))
      return this.render(400, errorContent("Anfrage nicht möglich."));
    await this.passwordReset.request(
      request.form.get("email") ?? "",
      newAdminCorrelationId(),
    );
    return passwordResetRequestedPage();
  }

  private async handlePasswordReset(
    request: AdminHttpRequest,
    rawToken: string,
  ): Promise<AdminHttpResponse> {
    if (request.method === "GET") return passwordResetFormPage(rawToken);
    if (request.method !== "POST")
      return this.render(
        405,
        errorContent("Anfrage nicht verfügbar."),
        undefined,
        {
          Allow: "GET, POST",
        },
      );
    if (
      !this.validOrigin(request) ||
      !hasExactFields(request.form, ["password", "password_confirmation"])
    )
      return this.render(400, errorContent("Anfrage nicht möglich."));
    const result = await this.passwordReset.reset(
      rawToken,
      request.form.get("password") ?? "",
      request.form.get("password_confirmation") ?? "",
      newAdminCorrelationId(),
    );
    if (result.status === "PASSWORD_MISMATCH")
      return passwordResetFormPage(
        rawToken,
        "Die Passwörter stimmen nicht überein.",
        400,
      );
    if (result.status === "PASSWORD_INVALID")
      return passwordResetFormPage(
        rawToken,
        "Das Passwort muss zwischen 12 und 256 Zeichen lang sein.",
        400,
      );
    if (result.status === "INVALID_OR_EXPIRED")
      return passwordResetInvalidPage();
    return passwordResetCompletedPage();
  }

  private async handleLogout(
    request: AdminHttpRequest,
    principal: AdminPrincipal,
    rawSession: string,
  ): Promise<AdminHttpResponse> {
    if (request.method !== "POST")
      return this.render(
        405,
        errorContent("Anfrage nicht verfügbar."),
        principal,
        { Allow: "POST" },
      );
    const path = "/admin/logout";
    if (!this.validSensitivePost(request, principal, path))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    await this.authentication.logout(rawSession);
    return redirect(
      "/admin/login",
      clearSessionCookie(this.config.secureCookies),
    );
  }

  private async dashboard(
    principal: AdminPrincipal,
  ): Promise<AdminHttpResponse> {
    const result = await this.orders.dashboard(
      principal,
      newAdminCorrelationId(),
    );
    const revenue =
      result.revenueByCurrency.length > 0
        ? result.revenueByCurrency
            .map(
              (item) =>
                `<li><strong>${escapeHtml(formatMinor(item.amountMinor, item.currency))}</strong><span>${escapeHtml(item.currency)}</span></li>`,
            )
            .join("")
        : "<li><strong>0</strong><span>Kein erfasstes Zahlungsvolumen</span></li>";
    const topProducts =
      result.topProducts.length === 0
        ? emptyState(
            "Noch keine bezahlten Produkte",
            "In den letzten 30 Tagen liegen keine qualifizierenden Bestellungen vor.",
          )
        : `<ol class="top-products">${result.topProducts
            .map(
              (product) =>
                `<li>${icon("package")}<span><strong>${escapeHtml(product.productTitle)}</strong><small>Verkaufte Einheiten, letzte 30 Tage</small></span><b>${product.purchasedQuantity}</b></li>`,
            )
            .join("")}</ol>`;
    const fraud =
      this.operations && hasAdminCapability(principal, "FRAUD_REVIEW_VIEW")
        ? await this.operations.fraudReviewMetrics(principal)
        : null;
    const openFraud = fraud?.open ?? 0;
    const hasActionItems =
      openFraud > 0 || result.attentionOrders > 0 || result.failedOrders > 0;
    return this.render(
      200,
      `
      ${pageActionBar("Übersicht", "Dein operativer Überblick über Bestellungen, Zahlungen und Handlungsbedarf.", `<span class="period-control">${icon("calendar")} Aktueller Datenstand</span><a class="button-quiet icon-button-text" href="/admin/">${icon("refresh")} Aktualisieren</a>`)}
      <section class="metric-grid dashboard-metrics" aria-label="Bestellkennzahlen">
        ${metric("Bestellungen", result.totalOrders, { href: "/admin/orders", iconName: "cart", detail: "Alle Bestellungen" })}${metric("Aufmerksamkeit", result.attentionOrders, { href: "/admin/orders?view=ATTENTION", iconName: "alert", detail: "Manuelle Prüfung" })}${metric("In Bearbeitung", result.processingOrders, { href: "/admin/orders?view=PROCESSING", iconName: "clock", detail: "Aktive Abwicklung" })}${metric("Fehlgeschlagen", result.failedOrders, { href: "/admin/orders?view=FAILED", iconName: "failure", detail: "Fehlgeschlagene Vorgänge" })}
      </section>
      <div class="dashboard-overview-grid">
        <section class="content-section service-panel"><div class="section-heading"><h2>Serverstatus</h2><span>Aktueller Request</span></div><ul class="service-list"><li>${icon("server")}<span>Admin-Anwendung</span><strong>Online</strong></li><li>${icon("database")}<span>PostgreSQL</span><strong>Online</strong></li></ul><p class="module-note">Weitere Dienste werden hier nicht ohne aktuellen Health-Check bewertet.</p></section>
        <section class="content-section chart-panel"><div class="section-heading"><h2>Erfasstes Zahlungsvolumen</h2><span>Autoritative Gesamtsicht</span></div><ul class="revenue-list">${revenue}</ul>${honestChartState("Ein eindeutiger historischer Capture-Zeitpunkt ist noch nicht für alle Zahlungszustände verfügbar.")}</section>
        <section class="content-section top-products-panel"><div class="section-heading"><h2>Top-Produkte</h2><span>30 Tage</span></div>${topProducts}</section>
      </div>
      <section class="content-section order-status-panel"><div class="section-heading"><h2>Operative Bestellzustände</h2><span>Gleiche Definition wie Schnellfilter</span></div><div class="status-overview"><a href="/admin/orders"><strong>${result.totalOrders}</strong><span>Bestellungen gesamt</span></a><a href="/admin/orders?view=PROCESSING"><strong>${result.processingOrders}</strong><span>${icon("clock")} In Bearbeitung</span></a><a href="/admin/orders?view=ATTENTION"><strong>${result.attentionOrders}</strong><span>${icon("alert")} Aufmerksamkeit</span></a><a href="/admin/orders?view=FAILED"><strong>${result.failedOrders}</strong><span>${icon("failure")} Fehlgeschlagen</span></a></div></section>
      <div class="dashboard-lower-grid">
        <section class="content-section dashboard-action-panel"><div class="section-heading"><h2>Handlungsbedarf</h2><a href="/admin/notifications">Alle anzeigen</a></div>${!hasActionItems ? emptyState("Kein aktueller Handlungsbedarf", "Es liegen keine offenen Hinweise in dieser Übersicht vor.") : `<ul class="action-list">${openFraud > 0 ? `<li>${icon("shield")}<span><strong>Offene Betrugsprüfungen</strong><small>${formatCount(openFraud)} ${openFraud === 1 ? "offener Prüffall" : "offene Prüffälle"}</small></span><a href="/admin/fraud?status=OPEN&amp;panel=closed">Prüfliste öffnen ${icon("arrow")}</a></li>` : ""}${result.attentionOrders > 0 ? `<li>${icon("alert")}<span><strong>Bestellungen mit Handlungsbedarf</strong><small>${result.attentionOrders} Bestellung(en) benötigen Aufmerksamkeit.</small></span><a href="/admin/orders?view=ATTENTION">Öffnen ${icon("arrow")}</a></li>` : ""}${result.failedOrders > 0 ? `<li>${icon("failure")}<span><strong>Fehlgeschlagene Bestellungen</strong><small>${result.failedOrders} Vorgang/Vorgänge sind terminal fehlgeschlagen.</small></span><a href="/admin/orders?view=FAILED">Öffnen ${icon("arrow")}</a></li>` : ""}</ul>`}</section>
        <section class="content-section quick-access-panel"><div class="section-heading"><h2>Schnellzugriff</h2></div>${dashboardQuickLinks(principal)}</section>
      </div>
      <section class="content-section orders-section recent-orders"><div class="section-heading"><h2>Letzte Bestellungen</h2><a href="/admin/orders">Alle anzeigen</a></div>${recentOrdersTable(result.recentOrders)}</section>
    `,
      principal,
    );
  }

  private async orderList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    rejectDuplicateParameters(request.query, [
      "search",
      "reference",
      "customer_id",
      "customer",
      "status",
      "payment",
      "risk",
      "procurement",
      "fulfillment",
      "from",
      "to",
      "cursor",
      "direction",
      "limit",
      "sort",
      "view",
      "panel",
    ]);
    const panel = optional(request.query, "panel");
    if (panel && panel !== "filters" && panel !== "closed") {
      throw new AdminAccessError("ADMIN_INPUT_INVALID");
    }
    const result = await this.orders.list(
      principal,
      compactQuery(request.query),
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      `
      ${pageActionBar("Bestellungen", "Alle Bestellungen und ihre operativen Zustände im Überblick.", orderActionBar(request.query))}
      ${orderMetrics(result, request.query)}
      ${orderViewNotice(request.query.get("view"))}
      ${activeOrderFilters(request.query)}
      ${orderFilterPanel(request.query)}
      <section class="content-section orders-section flush"><div class="section-heading"><div><h2>Bestellungen</h2><span>${result.totalCount} Ergebnis${result.totalCount === 1 ? "" : "se"}</span></div>${orderResultControls(request.query, result)}</div>${orderStatusLegend()}${ordersTable(result.orders, request.query)}${pagination(result, request.query)}</section>
    `,
      principal,
    );
  }

  private async orderDetail(
    principal: AdminPrincipal,
    targetOrderId: string,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    rejectDuplicateParameters(query, ["return"]);
    const detail = await this.orders.detail(
      principal,
      targetOrderId,
      newAdminCorrelationId(),
    );
    const revealPath = `/admin/orders/${detail.orderId}/product-key/reveal`;
    const csrf = createAdminCsrf(
      principal,
      "POST",
      revealPath,
      this.config.csrfSecret,
    );
    const delayedPath = `/admin/orders/${detail.orderId}/staging-fulfillment`;
    const delayedCsrf = createAdminCsrf(
      principal,
      "POST",
      delayedPath,
      this.config.csrfSecret,
    );
    return this.render(
      200,
      orderDetailContent(
        detail,
        revealPath,
        csrf,
        delayedPath,
        delayedCsrf,
        Boolean(this.delayedFulfillment) &&
          hasAdminCapability(principal, "SENSITIVE_OPERATION") &&
          detail.status === "PAYMENT_CAPTURED" &&
          detail.paymentStatus === "CAPTURED" &&
          detail.riskStatus === "APPROVED" &&
          detail.procurementStatus === "NOT_STARTED" &&
          detail.fulfillmentStatus === "NOT_STARTED",
        hasAdminCapability(principal, "SUPPLIER_VIEW"),
        safeOrderReturnPath(query.get("return")),
      ),
      principal,
    );
  }

  private async customerList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const operations = this.requireOperations();
    const result = await operations.listCustomers(
      principal,
      customerListQuery(request.query),
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      customerListContent(result, request.query),
      principal,
    );
  }

  private async productList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const operations = this.requireOperations();
    rejectDuplicateParameters(request.query, ["source"]);
    if (request.query.get("source") === kinguinReviewSource) {
      if (!this.kinguinReview)
        throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
      if (
        !hasAdminCapability(principal, "ADMIN_ACCESS") ||
        !hasAdminCapability(principal, "CATALOG_VIEW")
      )
        throw new AdminAccessError("ADMIN_ACCESS_DENIED");
      const filters = parseKinguinReviewQuery(request.query);
      const page = await this.kinguinReview.list(filters);
      await operations.auditStagingCatalogReview(
        principal,
        newAdminCorrelationId(),
        page.items.length,
      );
      return this.render(200, kinguinReviewContent(page, filters), principal);
    }
    const result = await operations.listProducts(
      principal,
      productListQuery(request.query),
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      productListContent(result, request.query, Boolean(this.kinguinReview)),
      principal,
    );
  }

  private async productDetail(
    principal: AdminPrincipal,
    productId: string,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    rejectDuplicateParameters(query, ["return"]);
    const product = await this.requireOperations().productDetail(
      principal,
      productId,
      newAdminCorrelationId(),
    );
    if (!product) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    return this.render(
      200,
      productDetailContent(product, safeProductReturnPath(query.get("return"))),
      principal,
    );
  }

  private async customerDetail(
    principal: AdminPrincipal,
    customerId: string,
  ): Promise<AdminHttpResponse> {
    const customer = await this.requireOperations().customerDetail(
      principal,
      customerId,
      newAdminCorrelationId(),
    );
    if (!customer) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const orders = await this.orders.list(
      principal,
      { customerId: customer.customerId, limit: 10 },
      newAdminCorrelationId(),
    );
    return this.render(200, customerDetailContent(customer, orders), principal);
  }

  private async supplierList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const operations = this.requireOperations();
    const result = await operations.listSuppliers(
      principal,
      supplierListQuery(request.query),
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      supplierListContent(result, request.query, principal),
      principal,
    );
  }

  private async supplierDetail(
    principal: AdminPrincipal,
    supplierId: string,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    rejectDuplicateParameters(query, [
      "return",
      "created",
      "updated",
      "integration",
    ]);
    const supplier = await this.requireOperations().supplierDetail(
      principal,
      supplierId,
      newAdminCorrelationId(),
    );
    if (!supplier) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    return this.render(
      200,
      supplierDetailContent(
        supplier,
        safeSupplierReturnPath(query.get("return")),
        principal,
        query.has("created")
          ? "Lieferant angelegt."
          : query.has("updated")
            ? "Lieferant aktualisiert."
            : query.get("integration") === "created"
              ? "Integration eingerichtet."
              : undefined,
      ),
      principal,
    );
  }

  private async supplierCreateForm(
    principal: AdminPrincipal,
  ): Promise<AdminHttpResponse> {
    await this.requireSupplierManagement().integrationOptions(
      principal,
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      supplierCreateContent(
        createAdminCsrf(
          principal,
          "POST",
          "/admin/suppliers/new",
          this.config.csrfSecret,
        ),
        String(newAdminCorrelationId()),
      ),
      principal,
    );
  }

  private async supplierCreate(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = "/admin/suppliers/new";
    const fields = ["csrf", "display_name", "operation_id"];
    if (!this.validSensitivePost(request, principal, path, fields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const management = this.requireSupplierManagement();
    try {
      const supplierId = await management.create(
        principal,
        {
          displayName: request.form.get("display_name") ?? "",
          operationId: request.form.get("operation_id") ?? "",
        },
        newAdminCorrelationId(),
      );
      return locationRedirect(`/admin/suppliers/${supplierId}?created=1`);
    } catch (error) {
      if (
        error instanceof AdminAccessError &&
        error.reasonCode === "ADMIN_INPUT_INVALID"
      )
        return this.render(
          400,
          supplierCreateContent(
            request.form.get("csrf") ?? "",
            request.form.get("operation_id") ?? "",
            request.form.get("display_name") ?? "",
            "Bitte geben Sie einen gültigen Lieferantennamen ein.",
          ),
          principal,
        );
      throw error;
    }
  }

  private async supplierIntegrationForm(
    principal: AdminPrincipal,
    supplierId: string,
  ): Promise<AdminHttpResponse> {
    const management = this.requireSupplierManagement();
    const supplier = await this.requireOperations().supplierDetail(
      principal,
      supplierId,
      newAdminCorrelationId(),
    );
    if (!supplier || supplier.integration)
      throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const path = `/admin/suppliers/${supplierId}/integration/new`;
    return this.render(
      200,
      supplierIntegrationContent(
        supplier,
        await management.integrationOptions(principal, newAdminCorrelationId()),
        createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
        String(newAdminCorrelationId()),
      ),
      principal,
    );
  }

  private async supplierIntegrationCreate(
    principal: AdminPrincipal,
    supplierId: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/suppliers/${supplierId}/integration/new`;
    const fields = ["csrf", "adapter_type", "operation_id"];
    if (!this.validSensitivePost(request, principal, path, fields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const management = this.requireSupplierManagement();
    const supplier = await this.requireOperations().supplierDetail(
      principal,
      supplierId,
      newAdminCorrelationId(),
    );
    if (!supplier || supplier.integration)
      throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const options = await management.integrationOptions(
      principal,
      newAdminCorrelationId(),
    );
    try {
      await management.configureIntegration(
        principal,
        supplierId,
        {
          adapterType: request.form.get("adapter_type") ?? "",
          operationId: request.form.get("operation_id") ?? "",
        },
        newAdminCorrelationId(),
      );
      return locationRedirect(
        `/admin/suppliers/${supplierId}?integration=created`,
      );
    } catch (error) {
      const content = supplierIntegrationContent(
        supplier,
        options,
        request.form.get("csrf") ?? "",
        request.form.get("operation_id") ?? "",
        request.form.get("adapter_type") ?? "",
        error instanceof AdminSupplierConflictError
          ? "Für diesen Lieferanten ist bereits eine Integration eingerichtet."
          : "Bitte wählen Sie einen unterstützten Integrationstyp.",
      );
      if (error instanceof AdminSupplierConflictError)
        return this.render(409, content, principal);
      if (
        error instanceof AdminAccessError &&
        error.reasonCode === "ADMIN_INPUT_INVALID"
      )
        return this.render(400, content, principal);
      throw error;
    }
  }

  private async supplierEditForm(
    principal: AdminPrincipal,
    supplierId: string,
  ): Promise<AdminHttpResponse> {
    await this.requireSupplierManagement().integrationOptions(
      principal,
      newAdminCorrelationId(),
    );
    const supplier = await this.requireOperations().supplierDetail(
      principal,
      supplierId,
      newAdminCorrelationId(),
    );
    if (!supplier) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const path = `/admin/suppliers/${supplierId}/edit`;
    return this.render(
      200,
      supplierEditContent(
        supplier,
        createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
      ),
      principal,
    );
  }

  private async supplierEdit(
    principal: AdminPrincipal,
    supplierId: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/suppliers/${supplierId}/edit`;
    const fields = ["csrf", "display_name", "expected_version"];
    if (!this.validSensitivePost(request, principal, path, fields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    try {
      await this.requireSupplierManagement().rename(
        principal,
        supplierId,
        {
          displayName: request.form.get("display_name") ?? "",
          expectedVersion: request.form.get("expected_version") ?? "",
        },
        newAdminCorrelationId(),
      );
      return locationRedirect(`/admin/suppliers/${supplierId}?updated=1`);
    } catch (error) {
      const supplier = await this.requireOperations().supplierDetail(
        principal,
        supplierId,
        newAdminCorrelationId(),
      );
      if (!supplier) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
      if (error instanceof AdminSupplierConflictError)
        return this.render(
          409,
          supplierEditContent(
            supplier,
            createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
            request.form.get("display_name") ?? "",
            "Der Lieferant wurde zwischenzeitlich geändert. Prüfen Sie den aktuellen Stand und speichern Sie erneut.",
          ),
          principal,
        );
      if (
        error instanceof AdminAccessError &&
        error.reasonCode === "ADMIN_INPUT_INVALID"
      )
        return this.render(
          400,
          supplierEditContent(
            supplier,
            createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
            request.form.get("display_name") ?? "",
            "Bitte geben Sie einen gültigen Lieferantennamen ein.",
          ),
          principal,
        );
      throw error;
    }
  }

  private async discounts(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const queryFields = [
      "search",
      "status",
      "discount_type",
      "product_scope",
      "usage",
      "sort",
      "page",
      "limit",
      "panel",
    ];
    rejectDuplicateParameters(request.query, queryFields);
    const result = await this.requirePromotionManagement().list(
      principal,
      {
        discountType: request.query.get("discount_type") ?? undefined,
        limit: request.query.get("limit") ?? undefined,
        page: request.query.get("page") ?? undefined,
        productScope: request.query.get("product_scope") ?? undefined,
        search: request.query.get("search") ?? undefined,
        sort: request.query.get("sort") ?? undefined,
        status: request.query.get("status") ?? undefined,
        usage: request.query.get("usage") ?? undefined,
      },
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      discountsContent(result, request.query, principal),
      principal,
    );
  }

  private async promotionCreateForm(
    principal: AdminPrincipal,
  ): Promise<AdminHttpResponse> {
    if (!hasAdminCapability(principal, "PROMOTION_MANAGE"))
      throw new AdminAccessError("ADMIN_ACCESS_DENIED");
    const path = "/admin/discounts/new";
    return this.render(
      200,
      promotionCreateContent(
        createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
        randomUUID(),
      ),
      principal,
    );
  }

  private async promotionCreate(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = "/admin/discounts/new";
    const fields = [
      "csrf",
      "operation_id",
      "name",
      "internal_description",
      "code",
      "discount_type",
      "discount_value",
      "product_scope",
      "starts_at",
      "ends_at",
      "minimum_subtotal",
      "usage_limit",
      "usage_mode",
    ];
    if (!this.validSensitivePost(request, principal, path, fields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    try {
      const id = await this.requirePromotionManagement().create(
        principal,
        {
          name: request.form.get("name") ?? "",
          internalDescription: request.form.get("internal_description") ?? "",
          operationId: request.form.get("operation_id") ?? "",
          code: request.form.get("code") ?? "",
          discountType: request.form.get("discount_type") ?? "",
          discountValue: request.form.get("discount_value") ?? "",
          productScope: request.form.get("product_scope") ?? "",
          startsAt: request.form.get("starts_at") ?? "",
          endsAt: request.form.get("ends_at") ?? "",
          minimumSubtotal: request.form.get("minimum_subtotal") ?? "",
          usageLimit:
            request.form.get("usage_mode") === "LIMITED"
              ? (request.form.get("usage_limit") ?? "")
              : "",
        },
        newAdminCorrelationId(),
      );
      return locationRedirect(`/admin/discounts/${id}?created=1`);
    } catch (error) {
      if (
        error instanceof AdminAccessError &&
        error.reasonCode === "ADMIN_INPUT_INVALID"
      )
        return this.render(
          400,
          promotionCreateContent(
            createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
            request.form.get("operation_id") ?? randomUUID(),
            "Bitte prüfen Sie Code, Rabattwert, Zeitraum und Produktauswahl.",
            promotionFormState(request.form),
          ),
          principal,
        );
      throw error;
    }
  }

  private async promotionDetail(
    principal: AdminPrincipal,
    id: string,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    rejectDuplicateParameters(query, ["created", "updated", "product_search"]);
    const campaign = await this.requirePromotionManagement().detail(
      principal,
      id,
      newAdminCorrelationId(),
    );
    if (!campaign) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const productSearch = query.get("product_search") ?? "";
    const productOptions =
      campaign.productScope === "SELECTED_PRODUCTS" && productSearch
        ? await this.requirePromotionManagement().searchProducts(
            principal,
            productSearch,
            newAdminCorrelationId(),
          )
        : [];
    const path = `/admin/discounts/${id}/lifecycle`;
    return this.render(
      200,
      promotionDetailContent(
        {
          ...campaign,
          productCsrf: createAdminCsrf(
            principal,
            "POST",
            `/admin/discounts/${id}/products`,
            this.config.csrfSecret,
          ),
        },
        productOptions,
        productSearch,
        principal,
        createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
        query.has("created") || query.has("updated"),
      ),
      principal,
    );
  }

  private async promotionTransition(
    principal: AdminPrincipal,
    id: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/discounts/${id}/lifecycle`;
    if (
      !this.validSensitivePost(request, principal, path, [
        "csrf",
        "expected_version",
        "lifecycle",
      ])
    )
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    await this.requirePromotionManagement().transition(
      principal,
      id,
      {
        expectedVersion: request.form.get("expected_version") ?? "",
        lifecycle: request.form.get("lifecycle") ?? "",
      },
      newAdminCorrelationId(),
    );
    return locationRedirect(`/admin/discounts/${id}?updated=1`);
  }

  private async promotionEditForm(
    principal: AdminPrincipal,
    id: string,
  ): Promise<AdminHttpResponse> {
    if (!hasAdminCapability(principal, "PROMOTION_MANAGE"))
      throw new AdminAccessError("ADMIN_ACCESS_DENIED");
    const campaign = await this.requirePromotionManagement().detail(
      principal,
      id,
      newAdminCorrelationId(),
    );
    if (!campaign) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const path = `/admin/discounts/${id}/edit`;
    return this.render(
      200,
      promotionEditContent(
        campaign,
        createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
      ),
      principal,
    );
  }

  private async promotionEdit(
    principal: AdminPrincipal,
    id: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/discounts/${id}/edit`;
    const fields = [
      "csrf",
      "expected_version",
      "name",
      "internal_description",
      "code",
      "discount_type",
      "discount_value",
      "product_scope",
      "starts_at",
      "ends_at",
      "minimum_subtotal",
      "usage_limit",
      "usage_mode",
    ];
    if (!this.validSensitivePost(request, principal, path, fields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    try {
      await this.requirePromotionManagement().update(
        principal,
        id,
        {
          code: request.form.get("code") ?? "",
          discountType: request.form.get("discount_type") ?? "",
          discountValue: request.form.get("discount_value") ?? "",
          endsAt: request.form.get("ends_at") ?? "",
          expectedVersion: request.form.get("expected_version") ?? "",
          internalDescription: request.form.get("internal_description") ?? "",
          minimumSubtotal: request.form.get("minimum_subtotal") ?? "",
          name: request.form.get("name") ?? "",
          productScope: request.form.get("product_scope") ?? "",
          startsAt: request.form.get("starts_at") ?? "",
          usageLimit:
            request.form.get("usage_mode") === "LIMITED"
              ? (request.form.get("usage_limit") ?? "")
              : "",
        },
        newAdminCorrelationId(),
      );
      return locationRedirect(`/admin/discounts/${id}?updated=1`);
    } catch (error) {
      const campaign = await this.requirePromotionManagement().detail(
        principal,
        id,
        newAdminCorrelationId(),
      );
      if (!campaign) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
      if (error instanceof PromotionConflictError)
        return this.render(
          409,
          promotionEditContent(
            campaign,
            createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
            error.reason === "IMMUTABLE"
              ? "Code und Rabattregel sind nach der ersten Nutzung unveränderlich."
              : "Die Kampagne wurde zwischenzeitlich geändert. Prüfen Sie den aktuellen Stand.",
          ),
          principal,
        );
      if (
        error instanceof AdminAccessError &&
        error.reasonCode === "ADMIN_INPUT_INVALID"
      )
        return this.render(
          400,
          promotionEditContent(
            campaign,
            createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
            "Bitte prüfen Sie Rabattwert, Zeitraum und Eingaben.",
            promotionFormState(request.form),
          ),
          principal,
        );
      throw error;
    }
  }

  private async promotionProductMutation(
    principal: AdminPrincipal,
    id: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/discounts/${id}/products`;
    if (
      !this.validSensitivePost(request, principal, path, [
        "csrf",
        "expected_version",
        "product_id",
        "action",
      ])
    )
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    await this.requirePromotionManagement().setProductEligibility(
      principal,
      id,
      {
        action: request.form.get("action") ?? "",
        expectedVersion: request.form.get("expected_version") ?? "",
        productId: request.form.get("product_id") ?? "",
      },
      newAdminCorrelationId(),
    );
    return locationRedirect(`/admin/discounts/${id}?updated=1`);
  }

  private async supportList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const operations = this.requireOperations();
    const result = await operations.listSupportCases(
      principal,
      listQuery(request.query),
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      supportListContent(
        result,
        request.query,
        hasAdminCapability(principal, "SUPPORT_MANAGE"),
      ),
      principal,
    );
  }

  private supportCreateForm(
    principal: AdminPrincipal,
    status = 200,
    values = new URLSearchParams(),
    error?: string,
  ): AdminHttpResponse {
    if (!hasAdminCapability(principal, "SUPPORT_MANAGE"))
      throw new AdminAccessError("ADMIN_ACCESS_DENIED");
    const csrf = createAdminCsrf(
      principal,
      "POST",
      "/admin/support/new",
      this.config.csrfSecret,
    );
    return this.render(
      status,
      supportCreateContent(csrf, values, error),
      principal,
    );
  }

  private async supportCreate(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    if (!hasAdminCapability(principal, "SUPPORT_MANAGE"))
      throw new AdminAccessError("ADMIN_ACCESS_DENIED");
    const path = "/admin/support/new";
    if (
      !this.validSensitivePost(request, principal, path, [
        "csrf",
        "category",
        "priority",
        "message",
        "order_id",
      ])
    )
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const order = request.form.get("order_id")?.trim() ?? "";
    if (order && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(order))
      return this.supportCreateForm(
        principal,
        400,
        request.form,
        "Gib eine gültige Bestell-ID ein.",
      );
    const result = await this.requireOperations().createSupportCase(principal, {
      category: (request.form.get("category") ?? "") as SupportCaseCategory,
      priority: (request.form.get("priority") ?? "") as SupportCasePriority,
      message: request.form.get("message") ?? "",
      orderId: order ? orderId(order.toLowerCase()) : null,
      correlationId: newAdminCorrelationId(),
    });
    if (result.status === "FAILED")
      return this.supportCreateForm(
        principal,
        400,
        request.form,
        result.code === "RESOURCE_NOT_AVAILABLE"
          ? "Die angegebene Bestellung ist nicht verfügbar."
          : "Der Supportfall konnte nicht angelegt werden. Prüfe Kategorie, Priorität und Nachricht.",
      );
    return locationRedirect(
      `/admin/support/${encodeURIComponent(result.detail.case.id)}`,
    );
  }

  private async supportDetail(
    principal: AdminPrincipal,
    caseId: string,
  ): Promise<AdminHttpResponse> {
    const detail = await this.requireOperations().supportDetail(
      principal,
      caseId,
    );
    return this.render(
      200,
      supportDetailContent(detail, principal, (action) => {
        const path = `/admin/support/${caseId}/${action}`;
        return {
          csrf: createAdminCsrf(
            principal,
            "POST",
            path,
            this.config.csrfSecret,
          ),
          path,
        };
      }),
      principal,
    );
  }

  private async supportMutation(
    principal: AdminPrincipal,
    caseId: string,
    action: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/support/${caseId}/${action}`;
    const common = ["csrf", "expected_version"];
    const expectedFields =
      action === "note"
        ? ["csrf", "message", "visibility"]
        : action === "priority"
          ? [...common, "priority"]
          : [...common, "next_status", "resolution_code"];
    if (!this.validSensitivePost(request, principal, path, expectedFields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const operations = this.requireOperations();
    const correlationId = newAdminCorrelationId();
    const expectedVersion = Number(request.form.get("expected_version"));
    const result =
      action === "note"
        ? await operations.addSupportNote(principal, {
            caseId,
            correlationId,
            message: request.form.get("message") ?? "",
            visibility: (request.form.get("visibility") ??
              "") as SupportMessageVisibility,
          })
        : action === "priority"
          ? await operations.changeSupportPriority(principal, {
              caseId,
              correlationId,
              expectedVersion,
              priority: (request.form.get("priority") ??
                "") as SupportCasePriority,
            })
          : await operations.transitionSupportCase(principal, {
              caseId,
              correlationId,
              expectedVersion,
              nextStatus: (request.form.get("next_status") ??
                "") as SupportCaseStatus,
              resolutionCode:
                request.form.get("resolution_code") === ""
                  ? null
                  : (request.form.get(
                      "resolution_code",
                    ) as SupportCaseResolutionCode),
            });
    if (result.status === "FAILED")
      return this.render(
        result.code === "STALE_VERSION" ? 409 : 400,
        `<header class="page-heading"><p>Supportfall</p><h1>Änderung nicht möglich</h1></header><div class="notice notice-warning"><strong>Sicherer Zustand beibehalten</strong><p>Der Supportfall wurde nicht geändert. Lade den Fall neu und prüfe seinen aktuellen Zustand.</p></div><p><a href="/admin/support/${encodeURIComponent(caseId)}">Zurück zum Supportfall</a></p>`,
        principal,
      );
    return locationRedirect(`/admin/support/${caseId}`);
  }

  private async fraudList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const operations = this.requireOperations();
    const result = await operations.listFraudReviews(
      principal,
      listQuery(request.query),
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      fraudListContent(
        result,
        request.query,
        hasAdminCapability(principal, "ORDER_VIEW"),
      ),
      principal,
    );
  }

  private async fraudDetail(
    principal: AdminPrincipal,
    reviewId: string,
  ): Promise<AdminHttpResponse> {
    const correlationId = newAdminCorrelationId();
    const detail = await this.requireOperations().fraudReviewDetail(
      principal,
      reviewId,
      correlationId,
    );
    if (!detail) throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    const canViewOrder = hasAdminCapability(principal, "ORDER_VIEW");
    const order = canViewOrder
      ? await this.orders.fraudOrderContext(
          principal,
          detail.review.orderId,
          correlationId,
        )
      : null;
    const decisionPath = `/admin/fraud/${encodeURIComponent(detail.review.reviewId)}/decision`;
    const decisionForm =
      this.fraudDecisions &&
      detail.review.status === "OPEN" &&
      mayDecideStagingFraud(principal) &&
      (await this.fraudDecisions.canDecide(principal, detail.review.reviewId))
        ? fraudDecisionForm(
            decisionPath,
            createAdminCsrf(
              principal,
              "POST",
              decisionPath,
              this.config.csrfSecret,
            ),
          )
        : "";
    return this.render(
      200,
      fraudDetailContent(detail, order, canViewOrder, decisionForm),
      principal,
    );
  }

  private async fraudDecision(
    principal: AdminPrincipal,
    reviewId: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const resolution = request.form.get("resolution");
    if (
      !this.fraudDecisions ||
      !mayDecideStagingFraud(principal) ||
      request.query.size !== 0 ||
      !this.validSensitivePost(request, principal, request.path, [
        "csrf",
        "resolution",
        "confirm",
      ]) ||
      request.form.get("confirm") !== "CONFIRM_FRAUD_DECISION" ||
      (resolution !== "APPROVE" && resolution !== "REJECT")
    )
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );

    const detailPath = `/admin/fraud/${encodeURIComponent(reviewId)}`;
    const result = await this.fraudDecisions.decide({
      principal,
      reviewId,
      resolution,
      correlationId: newAdminCorrelationId(),
    });
    if (result === "DECIDED" || result === "REPLAY")
      return locationRedirect(detailPath);
    const message =
      result === "CONFLICT"
        ? "Die Prüfung wurde bereits anders entschieden oder der Risikostand hat sich geändert."
        : "Die Entscheidung ist für diesen Prüffall nicht verfügbar.";
    return this.render(
      result === "CONFLICT" ? 409 : 404,
      `${errorContent(message)}<p><a href="${detailPath}">Zurück zum Prüffall</a></p>`,
      principal,
    );
  }

  private async finance(
    principal: AdminPrincipal,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    const result = await this.requireOperations().finance(
      principal,
      newAdminCorrelationId(),
      query,
    );
    return this.render(
      200,
      financeWorkspaceContent(
        result,
        hasAdminCapability(principal, "ORDER_VIEW"),
      ),
      principal,
    );
  }

  private async financeExport(
    principal: AdminPrincipal,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    const daily = await this.requireOperations().exportFinance(
      principal,
      newAdminCorrelationId(),
      query,
    );
    return {
      statusCode: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="keycore-finanzaktivitaet.csv"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
      body: financeCsv(daily),
    };
  }

  private async reports(
    principal: AdminPrincipal,
    query: URLSearchParams,
    exportPdf = false,
  ): Promise<AdminHttpResponse> {
    const operations = this.requireOperations();
    const correlationId = newAdminCorrelationId();
    const result = await operations.reports(
      principal,
      correlationId,
      query,
      exportPdf,
    );
    const view = buildReportView(
      result,
      {
        count: formatCount,
        money: formatMinor,
        label: operationalLabel,
      },
      exportPdf ? null : query.get("metric"),
    );
    if (exportPdf) {
      return {
        statusCode: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="keyrano-bericht-${result.area}-${result.range.from}-${result.range.to}.pdf"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
        body: renderAdminReportPdf(
          view,
          financeRangeLabel(result.range),
          result.previous ? financeRangeLabel(result.previous) : null,
          result.includeDaily,
        ),
      };
    }
    rejectDuplicateParameters(query, ["metric", "cursor"]);
    const selected = view.find(
      (section) => section.area === result.area,
    )?.drilldown;
    const kind =
      selected?.card.kind ?? (result.area === "orders" ? "orders" : undefined);
    const cursor = optional(query, "cursor");
    if (cursor && !kind) throw new AdminAccessError("ADMIN_INPUT_INVALID");
    const records = kind
      ? await operations.reportRecords(
          principal,
          correlationId,
          result,
          kind,
          cursor,
        )
      : null;
    return this.render(
      200,
      reportsContent(result, view, records, principal, Boolean(cursor)),
      principal,
    );
  }

  private async settings(
    principal: AdminPrincipal,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    rejectDuplicateParameters(query, ["tab"]);
    const tab = optional(query, "tab") ?? "betrieb";
    if (!isSettingsTab(tab)) throw new AdminAccessError("ADMIN_INPUT_INVALID");
    const operations = this.requireOperations();
    const result = await operations.controls(
      principal,
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      settingsContent(
        result,
        tab,
        principal,
        operations.canManageControls(principal),
        (capability) => {
          const path = `/admin/settings/controls/${capability}`;
          return {
            csrf: createAdminCsrf(
              principal,
              "POST",
              path,
              this.config.csrfSecret,
            ),
            path,
          };
        },
      ),
      principal,
    );
  }

  private async notifications(
    principal: AdminPrincipal,
  ): Promise<AdminHttpResponse> {
    const result = await this.requireOperations().notifications(
      principal,
      newAdminCorrelationId(),
    );
    return this.render(200, notificationsContent(result), principal);
  }

  private async changeOperationsControl(
    principal: AdminPrincipal,
    rawCapability: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const capability = operationsCapabilities.find(
      (candidate) => candidate === rawCapability,
    );
    const path = `/admin/settings/controls/${rawCapability}`;
    const fields = [
      "capability",
      "confirm",
      "csrf",
      "desired_state",
      "expected_version",
      "operation_id",
      "reason_code",
    ];
    if (
      !capability ||
      request.form.get("capability") !== capability ||
      request.form.get("confirm") !== "CHANGE_OPERATIONS_CONTROL" ||
      !this.validSensitivePost(request, principal, path, fields)
    )
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const desiredState = request.form.get("desired_state");
    const expectedVersion = Number(request.form.get("expected_version"));
    const reason = request.form.get("reason_code") ?? "";
    if (
      (desiredState !== "PAUSED" && desiredState !== "ENABLED") ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion <= 0 ||
      (desiredState === "PAUSED"
        ? capability === "STOREFRONT_ACCESS"
          ? reason !== "MAINTENANCE"
          : !isControlPauseReason(reason)
        : reason !== "")
    )
      return this.render(
        400,
        errorContent("Änderung nicht möglich."),
        principal,
      );
    const result = await this.requireOperations().changeControl(
      principal,
      {
        capability,
        desiredState,
        expectedVersion,
        operationId: request.form.get("operation_id") ?? "",
        reasonCode:
          desiredState === "PAUSED"
            ? (reason as OperationsControlReasonCode)
            : null,
      },
      newAdminCorrelationId(),
    );
    if (result.status === "FAILED")
      return this.render(
        result.code === "STALE_VERSION" ? 409 : 400,
        `<header class="page-heading"><p>Betriebssteuerung</p><h1>Änderung nicht möglich</h1></header><div class="notice notice-warning"><strong>Sicherer Zustand beibehalten</strong><p>Die Betriebssteuerung wurde nicht geändert. Lade die Einstellungen neu und prüfe den aktuellen Zustand.</p></div><p><a href="/admin/settings">Zurück zu Einstellungen</a></p>`,
        principal,
      );
    const heading =
      capability === "STOREFRONT_ACCESS"
        ? result.control.state === "PAUSED"
          ? "Website im Wartungsmodus"
          : "Website wieder online"
        : result.control.state === "PAUSED"
          ? "Funktion pausiert"
          : "Funktion fortgesetzt";
    return this.render(
      200,
      `${pageActionBar(heading, "Betriebssteuerung")}<div class="notice notice-success"><strong>${escapeHtml(operationalLabel(result.control.capability))}</strong><p>Der neue Zustand wurde gespeichert und protokolliert.</p></div><p><a href="/admin/settings${capability === "STOREFRONT_ACCESS" ? "#settings-maintenance" : ""}">Zurück zu Einstellungen</a></p>`,
      principal,
    );
  }

  private async completeStagingFulfillment(
    principal: AdminPrincipal,
    targetOrderId: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/orders/${targetOrderId}/staging-fulfillment`;
    if (
      !this.delayedFulfillment ||
      !hasAdminCapability(principal, "SENSITIVE_OPERATION") ||
      !this.validSensitivePost(request, principal, path, ["confirm", "csrf"]) ||
      request.form.get("confirm") !== "SYNTHETIC_DELAYED_FULFILLMENT"
    ) {
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    }
    const result = await this.delayedFulfillment.complete({
      correlationId: newAdminCorrelationId(),
      orderId: orderId(targetOrderId),
      principal,
    });
    const completed =
      result.status === "COMPLETED" || result.status === "ALREADY_COMPLETED";
    return this.render(
      completed ? 200 : 409,
      `<header class="page-heading"><p>Synthetischer Staging-Vorgang</p><h1>Verzögerte Auslieferung</h1></header><div class="notice ${completed ? "notice-success" : "notice-warning"}"><strong>${completed ? "Auslieferung abgeschlossen" : "Vorgang nicht verfügbar"}</strong><p>${completed ? "Die synthetische Bestellung wurde über die bestehenden Statusgrenzen in den bereiten Zustand überführt." : "Die Bestellung erfüllt die sicheren Voraussetzungen für diesen Vorgang nicht."}</p></div><p><a class="text-link" href="/admin/orders/${encodeURIComponent(targetOrderId)}">Zurück zur Bestellung</a></p>`,
      principal,
    );
  }

  private async revealAttempt(
    principal: AdminPrincipal,
    targetOrderId: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/orders/${targetOrderId}/product-key/reveal`;
    if (!this.validSensitivePost(request, principal, path))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const result = await this.orders.requestProductKeyReveal(
      principal,
      targetOrderId,
      newAdminCorrelationId(),
    );
    return this.render(
      409,
      `
      <header class="page-heading"><p>Sicherer Vorgang</p><h1>Produktschlüsselzugriff</h1></header>
      <div class="notice notice-warning"><strong>Nicht verfügbar</strong><p>Die kontrollierte Admin-Entschlüsselung ist noch nicht freigeschaltet. Es wurde kein Produktschlüssel offengelegt.</p><small>Vorgang: ${escapeHtml(adminAuditCodeLabel(result.reasonCode))}</small></div>
      <p><a class="text-link" href="/admin/orders/${encodeURIComponent(targetOrderId)}">Zurück zur Bestellung</a></p>
    `,
      principal,
    );
  }

  private async staffList(
    principal: AdminPrincipal,
    query: URLSearchParams,
  ): Promise<AdminHttpResponse> {
    const keys = [
      "search",
      "status",
      "role",
      "extra",
      "view",
      "cursor",
      "panel",
    ];
    rejectDuplicateParameters(query, keys);
    const search = query.get("search")?.trim().toLocaleLowerCase("de-DE");
    const workspace = await this.staff.list(
      principal,
      newAdminCorrelationId(),
      {
        ...Object.fromEntries(
          keys.flatMap((key) => {
            const value = query.get(key);
            return value ? [[key, value]] : [];
          }),
        ),
        searchRoles: search
          ? adminRoles.filter((role) =>
              adminRoleLabel(role).toLocaleLowerCase("de-DE").includes(search),
            )
          : [],
      },
    );
    return this.render(
      200,
      staffListContent(workspace, principal, query.get("panel") === "filters"),
      principal,
    );
  }

  private staffCreatePage(
    principal: AdminPrincipal,
    statusCode = 200,
    values: Readonly<Record<string, string>> = {},
  ): AdminHttpResponse {
    if (
      !hasAdminCapability(principal, "STAFF_VIEW") ||
      !canCreateStaff(principal)
    )
      throw new AdminAccessError("ADMIN_ACCESS_DENIED");
    const csrf = createAdminCsrf(
      principal,
      "POST",
      "/admin/staff",
      this.config.csrfSecret,
    );
    return this.render(
      statusCode,
      staffCreateContent(csrf, values, statusCode === 400, principal),
      principal,
    );
  }

  private async createStaff(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = "/admin/staff";
    const fields = ["csrf", "first_name", "last_name", "email", "role"];
    if (!this.validSensitivePost(request, principal, path, fields))
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const values = {
      email: request.form.get("email") ?? "",
      firstName: request.form.get("first_name") ?? "",
      lastName: request.form.get("last_name") ?? "",
      role: request.form.get("role") ?? "",
    };
    try {
      const adminId = await this.staff.create(
        principal,
        values,
        newAdminCorrelationId(),
      );
      const delivery = await this.passwordReset.requestForStaff(
        principal.adminId,
        adminId,
        values.email,
        newAdminCorrelationId(),
        true,
      );
      return locationRedirect(
        `/admin/staff/${adminId}?notice=${delivery === "ACCEPTED" ? "invite-sent" : "mail-failed"}`,
      );
    } catch (error) {
      if (
        error instanceof AdminAccessError &&
        error.reasonCode === "ADMIN_INPUT_INVALID"
      )
        return this.staffCreatePage(principal, 400, values);
      throw error;
    }
  }

  private async staffDetail(
    principal: AdminPrincipal,
    adminId: string,
    notice: string | null,
    editProfile: boolean,
  ): Promise<AdminHttpResponse> {
    const detail = await this.staff.detail(
      principal,
      adminId,
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      staffDetailContent(
        detail,
        principal,
        this.config.csrfSecret,
        notice,
        editProfile,
      ),
      principal,
    );
  }

  private async staffMutation(
    principal: AdminPrincipal,
    adminId: string,
    action: string,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const path = `/admin/staff/${adminId}/${action}`;
    const fields =
      action === "role"
        ? ["csrf", "role", "confirm"]
        : action === "profile"
          ? ["csrf", "first_name", "last_name", "email", "confirm"]
          : action.startsWith("permissions/")
            ? [
                "csrf",
                "capability",
                "confirm",
                ...(action.endsWith("grant") ? ["reason"] : []),
              ]
            : ["csrf", "confirm"];
    if (
      !this.validSensitivePost(request, principal, path, fields) ||
      request.form.get("confirm") !== "yes"
    )
      return this.render(
        403,
        errorContent("Anfrage nicht verfügbar."),
        principal,
      );
    const correlationId = newAdminCorrelationId();
    if (action === "profile") {
      try {
        await this.staff.updateProfile(
          principal,
          adminId,
          {
            firstName: request.form.get("first_name") ?? "",
            lastName: request.form.get("last_name") ?? "",
            email: request.form.get("email") ?? "",
          },
          correlationId,
        );
      } catch (error) {
        if (
          error instanceof AdminAccessError &&
          error.reasonCode === "ADMIN_INPUT_INVALID"
        )
          return locationRedirect(
            `/admin/staff/${adminId}?edit=profile&notice=profile-invalid#staff-profile`,
          );
        throw error;
      }
      return locationRedirect(`/admin/staff/${adminId}?notice=profile-saved`);
    }
    if (action === "delete") {
      const deleted = await this.staff.deleteProfile(
        principal,
        adminId,
        correlationId,
      );
      return locationRedirect(
        deleted
          ? "/admin/staff"
          : `/admin/staff/${adminId}?notice=delete-blocked`,
      );
    }
    if (action === "password-link") {
      const target = await this.staff.credentialTarget(
        principal,
        adminId,
        correlationId,
      );
      const delivery =
        target.emailNormalized && target.status === "ACTIVE"
          ? await this.passwordReset.requestForStaff(
              principal.adminId,
              adminId,
              target.emailNormalized,
              correlationId,
              false,
            )
          : "UNAVAILABLE";
      return locationRedirect(
        `/admin/staff/${adminId}?notice=${delivery === "ACCEPTED" ? "reset-sent" : "mail-failed"}`,
      );
    }
    if (action === "disable" || action === "enable")
      await this.staff.setStatus(
        principal,
        adminId,
        action === "disable" ? "DISABLED" : "ACTIVE",
        correlationId,
      );
    else if (action === "role")
      await this.staff.changeRole(
        principal,
        adminId,
        request.form.get("role") ?? "",
        correlationId,
      );
    else if (action === "permissions/grant")
      await this.staff.grantPermission(
        principal,
        adminId,
        request.form.get("capability") ?? "",
        request.form.get("reason") ?? "",
        correlationId,
      );
    else
      await this.staff.revokePermission(
        principal,
        adminId,
        request.form.get("capability") ?? "",
        correlationId,
      );
    return locationRedirect(`/admin/staff/${adminId}`);
  }

  private async auditList(
    principal: AdminPrincipal,
    request: AdminHttpRequest,
  ): Promise<AdminHttpResponse> {
    const names = [
      "from",
      "to",
      "event_type",
      "outcome",
      "actor_id",
      "entity_id",
      "reason_code",
      "cursor",
    ];
    rejectDuplicateParameters(request.query, names);
    const result = await this.staff.auditList(
      principal,
      {
        actorId: optional(request.query, "actor_id"),
        cursor: optional(request.query, "cursor"),
        entityId: optional(request.query, "entity_id"),
        eventType: optional(request.query, "event_type"),
        from: optional(request.query, "from"),
        outcome: optional(request.query, "outcome"),
        reasonCode: optional(request.query, "reason_code"),
        to: optional(request.query, "to"),
      },
      newAdminCorrelationId(),
    );
    return this.render(
      200,
      auditContent(result.entries, request.query, result.nextCursorValue),
      principal,
    );
  }

  private validSensitivePost(
    request: AdminHttpRequest,
    principal: AdminPrincipal,
    path: string,
    expectedFields: readonly string[] = ["csrf"],
  ): boolean {
    if (
      !this.validOrigin(request) ||
      !hasExactFields(request.form, expectedFields)
    )
      return false;
    const actual = request.form.get("csrf") ?? "";
    return verifyAdminCsrf(
      actual,
      createAdminCsrf(principal, "POST", path, this.config.csrfSecret),
    );
  }

  private validOrigin(request: AdminHttpRequest): boolean {
    return request.headers.origin === this.config.allowedOrigin;
  }

  private requireOperations(): AdminOperationsService {
    if (!this.operations)
      throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    return this.operations;
  }

  private requireSupplierManagement(): AdminSupplierService {
    if (!this.supplierManagement)
      throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    return this.supplierManagement;
  }

  private requirePromotionManagement(): AdminPromotionService {
    if (!this.promotionManagement)
      throw new AdminAccessError("ADMIN_RESOURCE_UNAVAILABLE");
    return this.promotionManagement;
  }

  private render(
    statusCode: number,
    content: string,
    principal?: AdminPrincipal,
    additionalHeaders: Readonly<Record<string, string>> = {},
  ): AdminHttpResponse {
    return page(
      statusCode,
      content,
      principal,
      additionalHeaders,
      this.config.csrfSecret,
    );
  }
}

const page = (
  statusCode: number,
  content: string,
  principal?: AdminPrincipal,
  additionalHeaders: Readonly<Record<string, string>> = {},
  csrfSecret?: string,
): AdminHttpResponse => ({
  body: `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KeyRaNo Admin</title><link rel="stylesheet" href="/admin/assets/admin.css?v=1.1.38"></head><body>${principal ? shell(content, principal, requiredSecret(csrfSecret)) : `<main class="standalone">${content}</main>`}</body></html>`,
  headers: securityHeaders(additionalHeaders),
  statusCode,
});

const loginPage = (): AdminHttpResponse =>
  page(
    200,
    `
  ${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Interne Anmeldung</h1><p>Nur für autorisierte Mitarbeitende.</p><form method="post" action="/admin/login"><label for="email">E-Mail-Adresse</label><input id="email" name="email" type="email" autocomplete="username" required maxlength="254"><label for="password">Passwort</label><input id="password" name="password" type="password" autocomplete="current-password" required minlength="12" maxlength="256"><button type="submit">Anmelden</button></form><a class="login-back-link" href="/admin/password-reset">Passwort zurücksetzen</a></section>
`,
  );

const passwordResetRequestPage = (): AdminHttpResponse =>
  page(
    200,
    `${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Passwort zurücksetzen</h1><p>Fordern Sie einen einmaligen Link für Ihr Admin-Konto an.</p><form method="post" action="/admin/password-reset"><label for="email">E-Mail-Adresse</label><input id="email" name="email" type="email" autocomplete="username" required maxlength="254"><button type="submit">Link zum Zurücksetzen senden</button></form><a class="login-back-link" href="/admin/login">Zur Anmeldung</a></section>`,
  );

const passwordResetRequestedPage = (): AdminHttpResponse =>
  page(
    200,
    `${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Anfrage erhalten</h1><p>Falls für diese E-Mail-Adresse ein aktives Admin-Konto existiert, wurde eine E-Mail zum Zurücksetzen des Passworts versendet.</p><a class="login-back-link" href="/admin/login">Zur Anmeldung</a></section>`,
  );

const passwordResetFormPage = (
  rawToken: string,
  error?: string,
  statusCode = 200,
): AdminHttpResponse =>
  page(
    statusCode,
    `${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Neues Passwort</h1><p>Das neue Passwort muss mindestens 12 Zeichen lang sein.</p>${error ? `<div class="form-error" role="alert">${escapeHtml(error)}</div>` : ""}<form method="post" action="/admin/password-reset/${encodeURIComponent(rawToken)}"><label for="password">Neues Passwort</label><input id="password" name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="256"><label for="password_confirmation">Passwort bestätigen</label><input id="password_confirmation" name="password_confirmation" type="password" autocomplete="new-password" required minlength="12" maxlength="256"><button type="submit">Passwort ändern</button></form></section>`,
  );

const passwordResetInvalidPage = (): AdminHttpResponse =>
  page(
    400,
    `${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Link nicht gültig</h1><p>Dieser Link ist nicht mehr gültig. Bitte fordern Sie einen neuen Link zum Zurücksetzen an.</p><a class="login-back-link" href="/admin/password-reset">Neuen Link anfordern</a></section>`,
  );

const passwordResetCompletedPage = (): AdminHttpResponse =>
  page(
    200,
    `${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Passwort erfolgreich geändert</h1><p>Sie können sich jetzt mit Ihrem neuen Passwort anmelden.</p><a class="login-back-link" href="/admin/login">Zur Anmeldung</a></section>`,
  );

const recoveryPage = (): AdminHttpResponse =>
  page(
    200,
    `
  ${iconSprite()}<section class="login-panel"><div class="brand">${brandContent()}</div><h1>Wiederherstellungszugang</h1><p>Nur für kontrollierte Initialisierung und Wiederherstellung.</p><form method="post" action="/admin/recovery"><label for="session_code">Sicherer Zugangscode</label><input id="session_code" name="session_code" type="password" autocomplete="off" required minlength="32" maxlength="512"><button type="submit">Wiederherstellen</button></form><a class="login-back-link" href="/admin/login">Zur normalen Anmeldung</a></section>
`,
  );

const shell = (
  content: string,
  principal: AdminPrincipal,
  csrfSecret: string,
): string => {
  const csrf = createAdminCsrf(principal, "POST", "/admin/logout", csrfSecret);
  const currentSection = currentAdminSection(content);
  const link = (
    capability: AdminCapability,
    path: string,
    label: string,
    iconName: AdminIconName,
  ): string =>
    hasAdminCapability(
      principal,
      path === "/admin/discounts" ? "PROMOTION_VIEW" : capability,
    )
      ? navigationLink(path, label, iconName, currentSection === path)
      : "";
  return `${iconSprite()}<div class="admin-shell"><aside class="admin-sidebar"><a class="brand" href="/admin/" aria-label="KeyRaNo Admin Übersicht">${brandContent()}</a><nav aria-label="Admin-Navigation">${navigationLink("/admin/", "Übersicht", "home", currentSection === "/admin/")}${link("ORDER_VIEW", "/admin/orders", "Bestellungen", "cart")}${link("CUSTOMER_VIEW", "/admin/customers", "Kunden", "users")}${link("CATALOG_VIEW", "/admin/catalog", "Produkte / Katalog", "package")}${link("SUPPLIER_VIEW", "/admin/suppliers", "Lieferanten", "truck")}${link("PROMOTION_VIEW", "/admin/discounts", "Rabatte &amp; Kampagnen", "tag")}${link("SUPPORT_VIEW", "/admin/support", "Support", "headset")}${link("FRAUD_REVIEW_VIEW", "/admin/fraud", "Betrugsprüfung", "shield")}${link("FINANCE_VIEW", "/admin/finance", "Finanzen", "euro")}${link("REPORT_VIEW", "/admin/reports", "Berichte &amp; Statistiken", "chart")}${hasAdminCapability(principal, "STAFF_VIEW") ? navigationLink("/admin/staff", "Mitarbeiter &amp; Rollen", "users", currentSection === "/admin/staff") : ""}${hasAdminCapability(principal, "AUDIT_VIEW") ? navigationLink("/admin/audit", "Audit-Protokoll", "file", currentSection === "/admin/audit") : ""}${link("OPERATIONS_CONTROL_VIEW", "/admin/settings", "Einstellungen", "settings")}</nav><div class="identity"><div class="identity-summary"><span class="avatar-icon">${icon("user")}</span><span><strong>${escapeHtml(principal.displayName)}</strong><small>${escapeHtml(principal.roles.map(adminRoleLabel).join(", "))}</small></span></div><form method="post" action="/admin/logout"><input type="hidden" name="csrf" value="${csrf}"><button type="submit">${icon("logout")} Abmelden</button></form></div></aside><main><header class="admin-toolbar"><span class="environment-badge">STAGING</span><a class="notification-link" href="/admin/notifications"${currentSection === "/admin/notifications" ? ' aria-current="page"' : ""}>${icon("bell")}<span>Benachrichtigungen</span></a><div class="toolbar-identity"><span class="avatar-icon">${icon("user")}</span><span><strong>${escapeHtml(principal.displayName)}</strong><small>${escapeHtml(principal.roles.map(adminRoleLabel).join(", "))}</small></span></div></header>${content}</main></div>`;
};

type AdminIconName =
  | "alert"
  | "arrow"
  | "bell"
  | "brand"
  | "calendar"
  | "cart"
  | "chart"
  | "check"
  | "clock"
  | "database"
  | "euro"
  | "failure"
  | "filter"
  | "file"
  | "headset"
  | "home"
  | "logout"
  | "package"
  | "plug"
  | "refresh"
  | "search"
  | "server"
  | "settings"
  | "shield"
  | "tag"
  | "truck"
  | "user"
  | "user-plus"
  | "users";

const icon = (name: AdminIconName): string =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-${name}"></use></svg>`;

const iconSprite = (): string => `<svg class="icon-sprite" aria-hidden="true">
  <symbol id="icon-brand" viewBox="0 0 24 24"><path d="M12 2 20 6.5v11L12 22l-8-4.5v-11L12 2Z"/><circle cx="12" cy="10" r="2.4"/><path d="M12 12.5V17"/></symbol>
  <symbol id="icon-home" viewBox="0 0 24 24"><path d="m3 11 9-8 9 8"/><path d="M5 10v10h14V10M9 20v-6h6v6"/></symbol>
  <symbol id="icon-cart" viewBox="0 0 24 24"><path d="M3 4h2l2.2 10h10.9l2-7H6"/><circle cx="9" cy="19" r="1.5"/><circle cx="18" cy="19" r="1.5"/></symbol>
  <symbol id="icon-users" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M16 5a3 3 0 0 1 0 6M17 13a5 5 0 0 1 4 5v2"/></symbol>
  <symbol id="icon-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></symbol>
  <symbol id="icon-user-plus" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M17 8v6M14 11h6"/></symbol>
  <symbol id="icon-package" viewBox="0 0 24 24"><path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/></symbol>
  <symbol id="icon-plug" viewBox="0 0 24 24"><path d="M8 3v6M16 3v6M6 9h12v2a6 6 0 0 1-6 6v4M9 21h6"/></symbol>
  <symbol id="icon-truck" viewBox="0 0 24 24"><path d="M3 6h11v11H3zM14 10h4l3 3v4h-7z"/><circle cx="7" cy="19" r="2"/><circle cx="18" cy="19" r="2"/></symbol>
  <symbol id="icon-tag" viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-7 7L3 12Z"/><circle cx="8" cy="8" r="1.5"/></symbol>
  <symbol id="icon-headset" viewBox="0 0 24 24"><path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h4v6H6a2 2 0 0 1-2-2v-4ZM20 14h-4v6h2a2 2 0 0 0 2-2v-4ZM16 20c0 1-1 2-3 2"/></symbol>
  <symbol id="icon-shield" viewBox="0 0 24 24"><path d="M12 3 20 6v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6l8-3Z"/><path d="M12 8v5M12 17h.01"/></symbol>
  <symbol id="icon-euro" viewBox="0 0 24 24"><path d="M18 6a7 7 0 1 0 0 12M4 10h10M4 14h10"/></symbol>
  <symbol id="icon-chart" viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></symbol>
  <symbol id="icon-file" viewBox="0 0 24 24"><path d="M6 2h8l4 4v16H6zM14 2v5h5M9 12h6M9 16h6"/></symbol>
  <symbol id="icon-settings" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.5 1A7 7 0 0 0 14.7 6L14.4 3h-4.8l-.4 3A7 7 0 0 0 7.6 7L5 6.1 3 9.5 5.1 11a7 7 0 0 0 0 2L3 14.5 5 18l2.6-1a7 7 0 0 0 1.6 1l.4 3h4.8l.3-3a7 7 0 0 0 1.7-1l2.5 1 2-3.5-2-1.5c.1-.3.1-.7.1-1Z"/></symbol>
  <symbol id="icon-logout" viewBox="0 0 24 24"><path d="M10 4H4v16h6M14 8l4 4-4 4M8 12h10"/></symbol>
  <symbol id="icon-bell" viewBox="0 0 24 24"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"/></symbol>
  <symbol id="icon-refresh" viewBox="0 0 24 24"><path d="M20 7V3l-2 2a9 9 0 1 0 2 10M20 3h-4"/></symbol>
  <symbol id="icon-calendar" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/></symbol>
  <symbol id="icon-alert" viewBox="0 0 24 24"><path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5M12 18h.01"/></symbol>
  <symbol id="icon-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/></symbol>
  <symbol id="icon-failure" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></symbol>
  <symbol id="icon-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></symbol>
  <symbol id="icon-filter" viewBox="0 0 24 24"><path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z"/></symbol>
  <symbol id="icon-search" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></symbol>
  <symbol id="icon-server" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01"/></symbol>
  <symbol id="icon-database" viewBox="0 0 24 24"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12v7c0 1.7 3.6 3 8 3s8-1.3 8-3v-7"/></symbol>
  <symbol id="icon-arrow" viewBox="0 0 24 24"><path d="M5 12h14M14 7l5 5-5 5"/></symbol>
</svg>`;

const brandContent = (): string =>
  `<span class="brand-mark">${icon("brand")}</span><span class="brand-copy"><strong>KeyRaNo</strong><small>Admin</small></span>`;

const navigationLink = (
  path: string,
  label: string,
  iconName: AdminIconName,
  current: boolean,
): string =>
  `<a href="${path}"${current ? ' aria-current="page"' : ""}>${icon(iconName)}<span>${label}</span></a>`;

const currentAdminSection = (content: string): string => {
  if (content.includes('class="staff-detail-identity"')) return "/admin/staff";
  const title = /<h1>([^<]+)<\/h1>/u.exec(content)?.[1] ?? "";
  if (title === "Übersicht") return "/admin/";
  if (title.includes("Bestell")) return "/admin/orders";
  if (title.includes("Kunde")) return "/admin/customers";
  if (title.includes("Produkt") || title.includes("Katalog"))
    return "/admin/catalog";
  if (title.includes("Lieferant")) return "/admin/suppliers";
  if (title.includes("Rabatte")) return "/admin/discounts";
  if (title.includes("Support")) return "/admin/support";
  if (title.includes("Betrug")) return "/admin/fraud";
  if (title === "Finanzen") return "/admin/finance";
  if (title.includes("Berichte")) return "/admin/reports";
  if (title.includes("Mitarbeiter")) return "/admin/staff";
  if (title.includes("Audit")) return "/admin/audit";
  if (title.includes("Einstellungen")) return "/admin/settings";
  if (title.includes("Benachrichtigungen")) return "/admin/notifications";
  return "";
};

const securityHeaders = (
  additional: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> => ({
  "Cache-Control": "no-store, max-age=0",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "Content-Type": "text/html; charset=utf-8",
  "Cross-Origin-Opener-Policy": "same-origin",
  // Same-origin form POSTs must retain a concrete Origin for exact validation.
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  ...additional,
});

const redirect = (location: string, cookie: string): AdminHttpResponse => ({
  body: "",
  headers: securityHeaders({ Location: location, "Set-Cookie": cookie }),
  statusCode: 303,
});
const locationRedirect = (location: string): AdminHttpResponse => ({
  body: "",
  headers: securityHeaders({ Location: location }),
  statusCode: 303,
});
const sessionCookie = (value: string, secure: boolean): string =>
  `${sessionCookieName}=${value}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=28800${secure ? "; Secure" : ""}`;
const clearSessionCookie = (secure: boolean): string =>
  `${sessionCookieName}=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;

const readCookie = (
  header: string | undefined,
  name: string,
): string | null => {
  if (!header || header.length > 4096) return null;
  for (const entry of header.split(";")) {
    const separator = entry.indexOf("=");
    if (separator > 0 && entry.slice(0, separator).trim() === name)
      return entry.slice(separator + 1).trim();
  }
  return null;
};

const hasExactFields = (
  form: URLSearchParams,
  expected: readonly string[],
): boolean => {
  const keys = [...form.keys()];
  return (
    keys.length === expected.length &&
    expected.every((key) => form.getAll(key).length === 1)
  );
};

const rejectDuplicateParameters = (
  query: URLSearchParams,
  names: readonly string[],
): void => {
  if (names.some((name) => query.getAll(name).length > 1))
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
};

const optional = (query: URLSearchParams, name: string): string | undefined => {
  const value = query.get(name);
  return value === null || value === "" ? undefined : value;
};

const safeOrderReturnPath = (value: string | null): string => {
  if (!value || value.length > 2048) return "/admin/orders";
  try {
    const parsed = new URL(value, "https://admin.invalid");
    if (
      parsed.origin !== "https://admin.invalid" ||
      parsed.pathname !== "/admin/orders"
    )
      return "/admin/orders";
    const allowed = new Set([...orderQueryKeys, "cursor", "direction"]);
    if ([...parsed.searchParams.keys()].some((key) => !allowed.has(key)))
      return "/admin/orders";
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "/admin/orders";
  }
};

const productQueryKeys = [
  "search",
  "status",
  "platform",
  "type",
  "offers",
  "availability",
  "publication",
  "view",
  "sort",
  "limit",
  "panel",
] as const;

const safeProductReturnPath = (value: string | null): string => {
  if (!value || value.length > 2048) return "/admin/catalog";
  try {
    const parsed = new URL(value, "https://admin.invalid");
    if (
      parsed.origin !== "https://admin.invalid" ||
      parsed.pathname !== "/admin/catalog"
    )
      return "/admin/catalog";
    const allowed = new Set([...productQueryKeys, "cursor"]);
    if ([...parsed.searchParams.keys()].some((key) => !allowed.has(key)))
      return "/admin/catalog";
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "/admin/catalog";
  }
};

const supplierQueryKeys = [
  "search",
  "sync",
  "catalog",
  "offers",
  "view",
  "sort",
  "limit",
  "panel",
] as const;

const safeSupplierReturnPath = (value: string | null): string => {
  if (!value || value.length > 2048) return "/admin/suppliers";
  try {
    const parsed = new URL(value, "https://admin.invalid");
    if (
      parsed.origin !== "https://admin.invalid" ||
      parsed.pathname !== "/admin/suppliers"
    )
      return "/admin/suppliers";
    const allowed = new Set([...supplierQueryKeys, "cursor"]);
    if ([...parsed.searchParams.keys()].some((key) => !allowed.has(key)))
      return "/admin/suppliers";
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "/admin/suppliers";
  }
};

const compactQuery = (query: URLSearchParams) => {
  const cursor = optional(query, "cursor");
  const cursorDirection = optional(query, "direction");
  const customerEmail = optional(query, "customer");
  const customerId = optional(query, "customer_id");
  const fromDate = optional(query, "from");
  const fulfillmentStatus = optional(query, "fulfillment");
  const limitValue = optional(query, "limit");
  const paymentStatus = optional(query, "payment");
  const procurementStatus = optional(query, "procurement");
  const riskStatus = optional(query, "risk");
  const search = optional(query, "search");
  const sort = optional(query, "sort");
  const status = optional(query, "status");
  const toDate = optional(query, "to");
  const operationalView = optional(query, "view");
  const operatorReference = optional(query, "reference");
  return {
    ...(cursor ? { cursor } : {}),
    ...(cursorDirection ? { cursorDirection } : {}),
    ...(customerEmail ? { customerEmail } : {}),
    ...(customerId ? { customerId } : {}),
    ...(fromDate ? { fromDate } : {}),
    ...(fulfillmentStatus ? { fulfillmentStatus } : {}),
    ...(limitValue ? { limit: Number(limitValue) } : {}),
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(procurementStatus ? { procurementStatus } : {}),
    ...(riskStatus ? { riskStatus } : {}),
    ...(search ? { search } : {}),
    ...(sort ? { sort } : {}),
    ...(status ? { status } : {}),
    ...(toDate ? { toDate } : {}),
    ...(operationalView ? { operationalView } : {}),
    ...(operatorReference ? { operatorReference } : {}),
  };
};

const listQuery = (query: URLSearchParams) => {
  rejectDuplicateParameters(query, ["search", "status", "cursor"]);
  const cursor = optional(query, "cursor");
  const search = optional(query, "search");
  const status = optional(query, "status");
  return {
    ...(cursor ? { cursor } : {}),
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
  };
};

const supplierListQuery = (query: URLSearchParams) => {
  rejectDuplicateParameters(query, [
    "search",
    "sync",
    "catalog",
    "offers",
    "view",
    "sort",
    "limit",
    "cursor",
  ]);
  const catalog = optional(query, "catalog");
  const cursor = optional(query, "cursor");
  const limit = optional(query, "limit");
  const offers = optional(query, "offers");
  const search = optional(query, "search");
  const sort = optional(query, "sort");
  const sync = optional(query, "sync");
  const quickView = optional(query, "view");
  return {
    ...(catalog ? { catalog } : {}),
    ...(cursor ? { cursor } : {}),
    ...(limit ? { limit: Number(limit) } : {}),
    ...(offers ? { offers } : {}),
    ...(search ? { search } : {}),
    ...(sort ? { sort } : {}),
    ...(sync ? { sync } : {}),
    ...(quickView ? { quickView } : {}),
  };
};

const customerListQuery = (query: URLSearchParams) => {
  rejectDuplicateParameters(query, [
    "search",
    "status",
    "orders",
    "registered",
    "registered_from",
    "registered_to",
    "sort",
    "limit",
    "cursor",
  ]);
  const cursor = optional(query, "cursor");
  const limit = optional(query, "limit");
  const orderPresence = optional(query, "orders");
  const registrationWindow = optional(query, "registered");
  const registeredFrom = optional(query, "registered_from");
  const registeredTo = optional(query, "registered_to");
  const search = optional(query, "search");
  const sort = optional(query, "sort");
  const status = optional(query, "status");
  return {
    ...(cursor ? { cursor } : {}),
    ...(limit ? { limit: Number(limit) } : {}),
    ...(orderPresence ? { orderPresence } : {}),
    ...(registrationWindow ? { registrationWindow } : {}),
    ...(registeredFrom ? { registeredFrom } : {}),
    ...(registeredTo ? { registeredTo } : {}),
    ...(search ? { search } : {}),
    ...(sort ? { sort } : {}),
    ...(status ? { status } : {}),
  };
};

const productListQuery = (query: URLSearchParams) => {
  rejectDuplicateParameters(query, [...productQueryKeys, "cursor"]);
  const availability = optional(query, "availability");
  const cursor = optional(query, "cursor");
  const limit = optional(query, "limit");
  const offerState = optional(query, "offers");
  const platform = optional(query, "platform");
  const publication = optional(query, "publication");
  const productType = optional(query, "type");
  const quickView = optional(query, "view");
  const search = optional(query, "search");
  const sort = optional(query, "sort");
  const status = optional(query, "status");
  return {
    ...(availability ? { availability } : {}),
    ...(cursor ? { cursor } : {}),
    ...(limit ? { limit: Number(limit) } : {}),
    ...(offerState ? { offerState } : {}),
    ...(platform ? { platform } : {}),
    ...(publication ? { publication } : {}),
    ...(productType ? { productType } : {}),
    ...(quickView ? { quickView } : {}),
    ...(search ? { search } : {}),
    ...(sort ? { sort } : {}),
    ...(status ? { status } : {}),
  };
};

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
const formatMinor = (amountMinor: string, currency: string): string => {
  const amount = BigInt(amountMinor);
  const sign = amount < 0n ? "-" : "";
  const absolute = amount < 0n ? -amount : amount;
  const major = absolute / 100n;
  const minor = (absolute % 100n).toString().padStart(2, "0");
  return `${sign}${major.toLocaleString("de-DE")},${minor} ${currency}`;
};
const formatDate = (date: Date): string =>
  new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Berlin",
  }).format(date);
const formatDateOnly = (date: Date): string =>
  new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium",
    timeZone: "Europe/Berlin",
  }).format(date);
const shortIdentifier = (value: string): string =>
  value.length > 13 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
const metric = (
  label: string,
  value: string | number,
  options: {
    readonly detail?: string;
    readonly href?: string;
    readonly icon?: string;
    readonly iconName?: AdminIconName;
    readonly selected?: boolean;
  } = {},
): string => {
  const content = `<span class="metric-icon" aria-hidden="true">${options.iconName ? icon(options.iconName) : escapeHtml(options.icon ?? label.slice(0, 2).toUpperCase())}</span><span class="metric-copy"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong>${options.detail ? `<small>${escapeHtml(options.detail)}</small>` : ""}</span>`;
  return options.href
    ? `<a class="metric-card" href="${escapeHtml(options.href)}"${options.selected ? ' aria-current="true"' : ""}>${content}</a>`
    : `<article class="metric-card">${content}</article>`;
};

const pageActionBar = (
  title: string,
  description: string,
  actions = "",
): string =>
  `<header class="page-action-bar"><div class="page-heading"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div>${actions ? `<div class="page-actions">${actions}</div>` : ""}</header>`;

const honestChartState = (message: string): string =>
  `<div class="availability-panel"><h3>Auswertung begrenzt</h3><p>${escapeHtml(message)}</p></div>`;

const dashboardQuickLinks = (principal: AdminPrincipal): string => {
  const links: string[] = [];
  if (hasAdminCapability(principal, "ORDER_VIEW"))
    links.push(navigationLink("/admin/orders", "Bestellungen", "cart", false));
  if (hasAdminCapability(principal, "SUPPORT_VIEW"))
    links.push(navigationLink("/admin/support", "Support", "headset", false));
  if (hasAdminCapability(principal, "FRAUD_REVIEW_VIEW"))
    links.push(
      navigationLink("/admin/fraud", "Betrugsprüfung", "shield", false),
    );
  links.push(
    navigationLink("/admin/notifications", "Benachrichtigungen", "bell", false),
  );
  return `<nav class="quick-links" aria-label="Dashboard-Schnellzugriff">${links.join("")}</nav>`;
};

const recentOrdersTable = (
  orders: readonly AdminOrderListResult["orders"][number][],
): string =>
  orders.length === 0
    ? emptyState(
        "Keine Bestellungen gefunden",
        "Es liegen noch keine Bestellungen für den Überblick vor.",
      )
    : `<div class="table-wrap"><table class="recent-orders-table"><thead><tr><th scope="col">Bestellung</th><th scope="col">Kunde</th><th scope="col">Produkt</th><th scope="col">Zahlung</th><th scope="col">Risiko</th><th scope="col">Abwicklung</th><th scope="col">Datum</th><th scope="col"><span class="sr-only">Aktion</span></th></tr></thead><tbody>${orders.map((order) => `<tr><td data-label="Bestellung" class="order-reference"><a href="/admin/orders/${order.orderId}" title="Technische Bestell-ID: ${escapeHtml(order.orderId)}">${escapeHtml(order.operatorReference)}</a></td><td data-label="Kunde" class="customer-reference" title="${escapeHtml(order.customerEmail ?? "Nicht verfügbar")}">${escapeHtml(order.customerEmail ?? "Nicht verfügbar")}</td><td data-label="Produkt"><span class="product-cell">${icon("package")}<span>${escapeHtml(order.productTitle)} × ${order.quantity}</span></span></td><td data-label="Zahlung"><span class="status status-${escapeHtml(order.paymentStatus.toLowerCase())}">${escapeHtml(adminStatusLabel(order.paymentStatus))}</span></td><td data-label="Risiko"><span class="status status-${escapeHtml(order.riskStatus.toLowerCase())}">${escapeHtml(adminStatusLabel(order.riskStatus))}</span></td><td data-label="Abwicklung"><span class="cell-stack"><span>${escapeHtml(adminStatusLabel(order.procurementStatus))}</span><small>${escapeHtml(adminStatusLabel(order.fulfillmentStatus))}</small></span></td><td data-label="Datum">${escapeHtml(formatDate(order.createdAt))}</td><td data-label="Aktion"><a class="row-action" href="/admin/orders/${order.orderId}" aria-label="Bestellung ${escapeHtml(order.operatorReference)} öffnen">Öffnen ${icon("arrow")}</a></td></tr>`).join("")}</tbody></table></div>`;

const orderStateIndicator = (
  tone: "blue" | "green" | "amber" | "red" | "neutral",
  label: string,
): string =>
  `<span class="order-state-indicator state-${tone}"><span class="state-dot" aria-hidden="true"></span><span>${escapeHtml(label)}</span></span>`;

const orderStatusLegend = (): string =>
  `<div class="order-status-legend" aria-label="Legende der Bestellzustände">${orderStateIndicator("blue", "Auslieferung abgeschlossen")}${orderStateIndicator("green", "Kundenabruf bestätigt")}${orderStateIndicator("amber", "Auslieferung ausstehend")}${orderStateIndicator("red", "Auslieferung fehlgeschlagen")}</div>`;

const orderDeliveryIndicators = (
  order: AdminOrderListResult["orders"][number],
): string => {
  const fulfillment =
    order.fulfillmentStatus === "SUCCEEDED"
      ? orderStateIndicator("blue", "Ausgeliefert")
      : order.fulfillmentStatus === "FAILED"
        ? orderStateIndicator("red", "Fehlgeschlagen")
        : order.fulfillmentStatus === "PENDING"
          ? orderStateIndicator("amber", "Ausstehend")
          : order.fulfillmentStatus === "MANUAL_REVIEW"
            ? orderStateIndicator("amber", "Manuelle Prüfung")
            : orderStateIndicator("neutral", "Nicht gestartet");
  const customerAccess = order.customerAccessConfirmed
    ? orderStateIndicator("green", "Kundenabruf bestätigt")
    : orderStateIndicator("neutral", "Kein Abrufnachweis");
  return `<span class="order-state-stack">${fulfillment}${customerAccess}</span>`;
};

const ordersTable = (
  orders: readonly AdminOrderListResult["orders"][number][],
  query: URLSearchParams,
): string =>
  orders.length === 0
    ? `<div class="empty-state order-empty-state">${icon("cart")}<div><strong>Keine Bestellungen gefunden</strong><p>Die aktuelle Suche oder Filterauswahl liefert keine Ergebnisse.</p><a href="/admin/orders">Alle Bestellungen anzeigen</a></div></div>`
    : `<div class="table-wrap orders-table-wrap"><table class="orders-table"><thead><tr><th scope="col">Bestellung</th><th scope="col">Kunde</th><th scope="col">Produkt</th><th scope="col">Betrag</th><th scope="col">Zahlung</th><th scope="col">Risiko</th><th scope="col">Beschaffung</th><th scope="col">Auslieferung</th><th scope="col">Status</th><th scope="col">Datum</th><th scope="col"><span class="sr-only">Aktion</span></th></tr></thead><tbody>${orders
        .map((order) => {
          const returnTo = orderHrefWithout(query, []);
          const detail = `/admin/orders/${order.orderId}?return=${encodeURIComponent(returnTo)}`;
          return `<tr><td data-label="Bestellung" class="order-reference"><a href="${escapeHtml(detail)}" title="Technische Bestell-ID: ${escapeHtml(order.orderId)}">${escapeHtml(order.operatorReference)}</a></td><td data-label="Kunde" class="customer-reference" title="${escapeHtml(order.customerEmail ?? "Nicht verfügbar")}">${escapeHtml(order.customerEmail ?? "Nicht verfügbar")}</td><td data-label="Produkt"><span class="product-cell"><span class="product-media">${icon("package")}</span><span class="cell-stack"><strong>${escapeHtml(order.productTitle)}</strong><small>${escapeHtml(adminStatusLabel(order.productPlatform))} · Menge ${order.quantity}</small></span></span></td><td data-label="Betrag" class="amount-cell">${escapeHtml(formatMinor(order.amountMinor, order.currency))}</td><td data-label="Zahlung"><span class="status status-${escapeHtml(order.paymentStatus.toLowerCase())}">${escapeHtml(adminStatusLabel(order.paymentStatus))}</span></td><td data-label="Risiko"><span class="status status-${escapeHtml(order.riskStatus.toLowerCase())}">${escapeHtml(adminStatusLabel(order.riskStatus))}</span></td><td data-label="Beschaffung"><span class="status status-${escapeHtml(order.procurementStatus.toLowerCase())}">${escapeHtml(adminStatusLabel(order.procurementStatus))}</span></td><td data-label="Auslieferung">${orderDeliveryIndicators(order)}</td><td data-label="Status"><span class="status status-${escapeHtml(order.status.toLowerCase())}">${escapeHtml(adminStatusLabel(order.status))}</span></td><td data-label="Datum" class="date-cell">${escapeHtml(formatDate(order.createdAt))}</td><td data-label="Aktion"><a class="row-action" href="${escapeHtml(detail)}" aria-label="Bestellung ${escapeHtml(order.operatorReference)} öffnen">Öffnen ${icon("arrow")}</a></td></tr>`;
        })
        .join("")}</tbody></table></div>`;

const orderQueryKeys = [
  "search",
  "reference",
  "customer_id",
  "customer",
  "status",
  "payment",
  "risk",
  "procurement",
  "fulfillment",
  "from",
  "to",
  "view",
  "limit",
  "sort",
  "panel",
] as const;

const structuredOrderFilterKeys = [
  "reference",
  "customer_id",
  "customer",
  "status",
  "payment",
  "risk",
  "procurement",
  "fulfillment",
  "from",
  "to",
] as const;

const orderQueryHasValue = (query: URLSearchParams, name: string): boolean =>
  optional(query, name) !== undefined;

const normalizedOrderQuery = (query: URLSearchParams): URLSearchParams => {
  const normalized = new URLSearchParams(query);
  const emptyNames = [...normalized.entries()]
    .filter(([, value]) => value === "")
    .map(([name]) => name);
  for (const name of emptyNames) normalized.delete(name);
  return normalized;
};

const orderFiltersActive = (query: URLSearchParams): boolean =>
  structuredOrderFilterKeys.some((name) => orderQueryHasValue(query, name));

const orderFilterExpanded = (query: URLSearchParams): boolean => {
  if (query.get("panel") === "filters") return true;
  if (query.get("panel") === "closed") return false;
  return orderFiltersActive(query);
};

const hiddenOrderQuery = (
  query: URLSearchParams,
  excluded: readonly string[],
): string =>
  orderQueryKeys
    .filter(
      (name) => !excluded.includes(name) && orderQueryHasValue(query, name),
    )
    .map(
      (name) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(query.get(name) ?? "")}">`,
    )
    .join("");

const orderHrefWithout = (
  query: URLSearchParams,
  removed: readonly string[],
): string => {
  const next = normalizedOrderQuery(query);
  for (const name of [...removed, "cursor", "direction"]) next.delete(name);
  return `/admin/orders${next.toString() ? `?${next.toString()}` : ""}`;
};

const orderActionBar = (query: URLSearchParams): string => {
  const activeFilterCount = structuredOrderFilterKeys.filter((name) =>
    orderQueryHasValue(query, name),
  ).length;
  const expanded = orderFilterExpanded(query);
  const searchValue = query.get("search") ?? "";
  const filterQuery = normalizedOrderQuery(query);
  filterQuery.delete("cursor");
  filterQuery.delete("direction");
  filterQuery.set("panel", expanded ? "closed" : "filters");
  const filterHref = `/admin/orders?${filterQuery.toString()}#order-filter`;
  return `<form class="page-search order-search" method="get" action="/admin/orders">${hiddenOrderQuery(query, ["search"])}<label for="order-search">Bestellungen durchsuchen</label><span class="search-field">${icon("search")}<input id="order-search" type="search" name="search" maxlength="254" placeholder="Bestellreferenz, Bestell-ID oder Kunden-E-Mail" value="${escapeHtml(searchValue)}"></span><button class="button" type="submit">Suchen</button>${searchValue ? `<a class="search-clear" href="${escapeHtml(orderHrefWithout(query, ["search"]))}" aria-label="Suche zurücksetzen">Zurücksetzen</a>` : ""}</form><a class="button-quiet filter-trigger${activeFilterCount > 0 ? " is-active" : ""}" href="${escapeHtml(filterHref)}" role="button" aria-controls="order-filter" aria-expanded="${expanded ? "true" : "false"}">${icon("filter")} Filter${activeFilterCount > 0 ? ` <span>${activeFilterCount}</span>` : ""}</a><span class="button-disabled" aria-disabled="true" title="Ein sicherer vollständiger gefilterter Export ist noch nicht angebunden">${icon("file")} Export</span>`;
};

const orderFilterPanel = (query: URLSearchParams): string => {
  const filtersActive = orderFiltersActive(query);
  const expanded = orderFilterExpanded(query);
  const options = (name: string, values: readonly string[]): string =>
    `<option value="">Alle</option>${values.map((value) => `<option value="${value}"${query.get(name) === value ? " selected" : ""}>${escapeHtml(adminStatusLabel(value))}</option>`).join("")}`;
  const resetHref = orderHrefWithout(query, [
    "reference",
    "customer_id",
    "customer",
    "status",
    "payment",
    "risk",
    "procurement",
    "fulfillment",
    "from",
    "to",
  ]);
  return `<details class="filter-panel order-filter-panel" id="order-filter"${expanded ? " open" : ""}><summary>${icon("filter")} Filter${filtersActive ? " · aktiv" : ""}</summary><form class="order-filter-grid" method="get" action="/admin/orders">${hiddenOrderQuery(query, ["reference", "customer", "status", "payment", "risk", "procurement", "fulfillment", "from", "to"])}<label>Bestellreferenz<input type="text" name="reference" maxlength="9" pattern="KR[0-9A-Fa-f]{7}" placeholder="KR0000001" value="${escapeHtml(query.get("reference") ?? "")}"></label><label>Kunden-E-Mail<input type="email" name="customer" maxlength="254" autocomplete="off" value="${escapeHtml(query.get("customer") ?? "")}"></label><label>Bestellstatus<select name="status">${options("status", adminOrderStatuses)}</select></label><label>Zahlung<select name="payment">${options("payment", ["NOT_STARTED", "PENDING", "AUTHORIZED", "CAPTURED", "FAILED", "CANCELLED", "REFUNDED", "PARTIALLY_REFUNDED"])}</select></label><label>Risiko<select name="risk">${options("risk", ["NOT_EVALUATED", "APPROVED", "REVIEW_REQUIRED", "REJECTED"])}</select></label><label>Beschaffung<select name="procurement">${options("procurement", ["NOT_STARTED", "PENDING", "IN_PROGRESS", "SUCCEEDED", "FAILED_RETRYABLE", "FAILED_TERMINAL", "AMBIGUOUS"])}</select></label><label>Auslieferung<select name="fulfillment">${options("fulfillment", ["NOT_STARTED", "PENDING", "SUCCEEDED", "FAILED", "MANUAL_REVIEW"])}</select></label><label>Von<input type="date" name="from" value="${escapeHtml(query.get("from") ?? "")}"></label><label>Bis<input type="date" name="to" value="${escapeHtml(query.get("to") ?? "")}"></label><div class="filter-actions"><button type="submit">Anwenden</button><a class="reset-link" href="${escapeHtml(resetHref)}">Zurücksetzen</a></div></form></details>`;
};

const orderMetrics = (
  result: AdminOrderListResult,
  query: URLSearchParams,
): string => {
  const href = (view?: string): string => {
    const next = normalizedOrderQuery(query);
    next.delete("cursor");
    next.delete("direction");
    if (view) next.set("view", view);
    else next.delete("view");
    return `/admin/orders${next.toString() ? `?${next.toString()}` : ""}`;
  };
  const selected = query.get("view");
  return `<section class="metric-grid orders-metrics" aria-label="Bestellkennzahlen">${metric("Bestellungen", result.metrics.totalOrders, { href: href(), iconName: "cart", detail: "Aktueller Filterumfang", selected: !selected })}${metric("Aufmerksamkeit", result.metrics.attentionOrders, { href: href("ATTENTION"), iconName: "alert", detail: "Manuelle Prüfung", selected: selected === "ATTENTION" })}${metric("In Bearbeitung", result.metrics.processingOrders, { href: href("PROCESSING"), iconName: "clock", detail: "Aktive Abwicklung", selected: selected === "PROCESSING" })}${metric("Fehlgeschlagen", result.metrics.failedOrders, { href: href("FAILED"), iconName: "failure", detail: "Terminale Vorgänge", selected: selected === "FAILED" })}</section>`;
};

const activeOrderFilters = (query: URLSearchParams): string => {
  const labels: Readonly<Record<string, string>> = {
    customer_id: "Kundenkonto",
    customer: "Kunden-E-Mail",
    from: "Von",
    fulfillment: "Auslieferung",
    payment: "Zahlung",
    procurement: "Beschaffung",
    risk: "Risiko",
    reference: "Bestellreferenz",
    status: "Status",
    to: "Bis",
  };
  const entries = Object.entries(labels).filter(([name]) =>
    orderQueryHasValue(query, name),
  );
  const search = optional(query, "search");
  if (entries.length === 0 && !search) return "";
  const values = [
    ...(search
      ? [`<span><strong>Suche:</strong> ${escapeHtml(search)}</span>`]
      : []),
    ...entries.map(([name, label]) => {
      const value = query.get(name) ?? "";
      const shown =
        name === "from" ||
        name === "to" ||
        name === "reference" ||
        name === "customer" ||
        name === "customer_id"
          ? value
          : adminStatusLabel(value);
      return `<span><strong>${label}:</strong> ${escapeHtml(shown)}</span>`;
    }),
  ];
  return `<div class="active-filters" aria-label="Aktive Filter">${values.join("")}<a href="/admin/orders">Alle zurücksetzen</a></div>`;
};

const orderViewNotice = (view: string | null): string => {
  const labels: Readonly<Record<string, string>> = {
    ATTENTION: "Aufmerksamkeit",
    FAILED: "Fehlgeschlagen",
    PROCESSING: "In Bearbeitung",
  };
  return view && labels[view]
    ? `<div class="notice"><strong>Aktive Schnellansicht: ${labels[view]}</strong><p>Die Bestellliste verwendet dieselbe operative Zustandsdefinition wie die Dashboard-Kennzahl. <a href="/admin/orders">Schnellansicht entfernen</a></p></div>`
    : "";
};

const pagination = (
  result: AdminOrderListResult,
  query: URLSearchParams,
): string => {
  if (!result.nextCursorValue && !result.previousCursorValue) return "";
  const link = (
    label: string,
    cursor: string | undefined,
    direction: "NEXT" | "PREVIOUS",
  ): string => {
    if (!cursor)
      return `<span class="pagination-disabled" aria-disabled="true">${label}</span>`;
    const next = new URLSearchParams(query);
    next.set("cursor", cursor);
    next.set("direction", direction);
    return `<a class="pagination" href="/admin/orders?${escapeHtml(next.toString())}">${label}</a>`;
  };
  return `<nav class="order-pagination" aria-label="Bestellseiten">${link("Zurück", result.previousCursorValue, "PREVIOUS")}<span>${result.orders.length} von ${result.totalCount} in dieser Ansicht</span>${link("Weiter", result.nextCursorValue, "NEXT")}</nav>`;
};

const orderResultControls = (
  query: URLSearchParams,
  result: AdminOrderListResult,
): string =>
  `<form class="result-controls" method="get" action="/admin/orders">${hiddenOrderQuery(query, ["limit", "sort"])}<label>Sortierung<select name="sort"><option value="NEWEST"${result.sort === "NEWEST" ? " selected" : ""}>Neueste zuerst</option><option value="OLDEST"${result.sort === "OLDEST" ? " selected" : ""}>Älteste zuerst</option></select></label><label>Pro Seite<select name="limit">${[10, 25, 50].map((value) => `<option value="${value}"${result.limit === value ? " selected" : ""}>${value}</option>`).join("")}</select></label><button class="button-quiet" type="submit">Übernehmen</button></form>`;

const operationalFilter = (
  action: string,
  query: URLSearchParams,
  placeholder: string,
  statuses: readonly string[],
): string =>
  `<form class="filter-bar compact-filter" method="get" action="${action}"><label>Suche<input type="search" name="search" maxlength="254" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(query.get("search") ?? "")}"></label><label>Status<select name="status"><option value="">Alle</option>${statuses.map((status) => `<option value="${status}"${query.get("status") === status ? " selected" : ""}>${escapeHtml(operationalLabel(status))}</option>`).join("")}</select></label><button type="submit">Filtern</button><a class="reset-link" href="${action}">Zurücksetzen</a></form>`;

const operationalPagination = <T>(
  result: AdminOperationsListResult<T>,
  query: URLSearchParams,
  path: string,
): string => {
  if (!result.nextCursorValue) return "";
  const next = new URLSearchParams(query);
  next.set("cursor", result.nextCursorValue);
  return `<a class="pagination" href="${path}?${escapeHtml(next.toString())}">Weitere Einträge</a>`;
};

const listActionBar = (
  title: string,
  description: string,
  action: string,
  query: URLSearchParams,
  placeholder: string,
  actionLabel: string,
  actionHref?: string,
): string =>
  pageActionBar(
    title,
    description,
    `<form class="page-search" method="get" action="${action}"><label for="${title.toLowerCase().replace(/[^a-z]+/g, "-")}-search">${escapeHtml(title)} durchsuchen</label><input id="${title.toLowerCase().replace(/[^a-z]+/g, "-")}-search" type="search" name="search" maxlength="254" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(query.get("search") ?? "")}"><button class="button" type="submit">Suchen</button></form><a class="button-quiet" href="#list-filter">Filter</a>${actionHref ? `<a class="button" href="${escapeHtml(actionHref)}">${escapeHtml(actionLabel)}</a>` : actionLabel ? `<span class="button-disabled" aria-disabled="true" title="Für diese Aktion besteht noch kein freigegebener sicherer Schreibpfad">${escapeHtml(actionLabel)}</span>` : ""}`,
  );

const customerListContent = (
  result: AdminCustomerListResult,
  query: URLSearchParams,
): string => {
  const hasFilters = [
    "status",
    "orders",
    "registered",
    "registered_from",
    "registered_to",
  ].some((name) => query.has(name));
  const search = escapeHtml(query.get("search") ?? "");
  const actions = `<form class="page-search customer-search" method="get" action="/admin/customers">${customerHiddenQuery(query, ["search", "cursor"])}<label for="customer-search">Kunden durchsuchen</label><span class="search-field">${icon("search")}<input id="customer-search" type="search" name="search" maxlength="254" placeholder="E-Mail oder Kunden-ID" value="${search}"></span><button class="button" type="submit">Suchen</button>${query.has("search") ? '<a class="button-quiet search-clear" href="/admin/customers">Löschen</a>' : ""}</form>`;
  const paymentVolume = formatCustomerPaymentVolumes(
    result.metrics.capturedPaymentVolumes,
  );
  return `${pageActionBar("Kunden", "Kundenkonten, Verifizierung und Bestellbeziehungen auf einen Blick.", actions)}<section class="metric-grid customer-metrics" aria-label="Globale Kundenkennzahlen">${metric("Gesamtkunden", result.metrics.totalCustomers, { detail: "Alle registrierten Konten", href: "/admin/customers", iconName: "users", selected: !hasFilters && !query.has("search") })}${metric("Kunden mit Bestellungen", result.metrics.customersWithOrders, { detail: "Direkt zugeordnete Bestellungen", href: "/admin/customers?orders=WITH_ORDERS", iconName: "cart", selected: query.get("orders") === "WITH_ORDERS" })}${metric("Zahlungsvolumen (Kunden)", paymentVolume.value, { detail: "Beitragende Kunden anzeigen", href: "/admin/customers?orders=WITH_CAPTURED_PAYMENT", iconName: "euro", selected: query.get("orders") === "WITH_CAPTURED_PAYMENT" })}${metric("Neukunden (30 Tage)", result.metrics.newCustomersLast30Days, { detail: "Nach Registrierungszeitpunkt", href: "/admin/customers?registered=LAST_30_DAYS", iconName: "user-plus", selected: query.get("registered") === "LAST_30_DAYS" })}</section><div class="customer-verification-summary">${icon("shield")}<span><strong>${result.metrics.verifiedCustomers} E-Mail bestätigt</strong><small>Globaler Kontostand · in der Tabelle und im Filter weiterhin sichtbar</small></span><a href="/admin/customers?status=VERIFIED"${query.get("status") === "VERIFIED" ? ' aria-current="true"' : ""}>Verifizierte Kunden anzeigen</a></div>${customerFilterPanel(query, hasFilters)}${customerActiveFilters(query)}<section class="content-section operations-section customers-section flush"><div class="section-heading"><div><h2>Kundenkonten</h2><span>${result.items.length} von ${result.totalCount} in dieser Ansicht</span></div>${customerResultControls(query, result)}</div>${result.items.length === 0 ? `<div class="empty-state customer-empty-state">${icon("users")}<div><strong>Keine Kunden gefunden</strong><p>Die aktuelle Suche oder Filterauswahl liefert keine Ergebnisse.</p><a href="/admin/customers">Alle Kunden anzeigen</a></div></div>` : customerTable(result.items)}${customerPagination(result, query)}</section>`;
};

const formatCustomerPaymentVolumes = (
  volumes: AdminCustomerListResult["metrics"]["capturedPaymentVolumes"],
): { readonly value: string; readonly detail: string } => {
  if (volumes.length === 0)
    return { detail: "Direkt zugeordnet · erfasste Zahlungen", value: "0" };
  if (volumes.length === 1) {
    const volume = volumes[0];
    if (!volume)
      return { detail: "Direkt zugeordnet · erfasste Zahlungen", value: "0" };
    return {
      detail: "Direkt zugeordnet · erfasste Zahlungen",
      value: formatMinor(volume.amountMinor, volume.currency),
    };
  }
  return {
    detail: volumes
      .map((volume) => formatMinor(volume.amountMinor, volume.currency))
      .join(" · "),
    value: `${volumes.length} Währungen`,
  };
};

const customerFilterPanel = (query: URLSearchParams, open: boolean): string =>
  `<details class="filter-panel customer-filter-panel" id="list-filter"${open ? " open" : ""}><summary>${icon("filter")} Filter${open ? '<span class="filter-count">Aktiv</span>' : ""}</summary><form class="customer-filter-grid" method="get" action="/admin/customers">${customerHiddenQuery(query, ["status", "orders", "registered_from", "registered_to", "cursor"])}<label>Verifizierung<select name="status"><option value="">Alle</option><option value="VERIFIED"${query.get("status") === "VERIFIED" ? " selected" : ""}>Verifiziert</option><option value="UNVERIFIED"${query.get("status") === "UNVERIFIED" ? " selected" : ""}>Nicht verifiziert</option></select></label><label>Bestellungen<select name="orders"><option value="">Alle</option><option value="WITH_ORDERS"${query.get("orders") === "WITH_ORDERS" ? " selected" : ""}>Mit Bestellungen</option><option value="WITHOUT_ORDERS"${query.get("orders") === "WITHOUT_ORDERS" ? " selected" : ""}>Ohne Bestellungen</option><option value="WITH_CAPTURED_PAYMENT"${query.get("orders") === "WITH_CAPTURED_PAYMENT" ? " selected" : ""}>Mit erfasstem Zahlungsvolumen</option></select></label><label>Registriert von<input type="date" name="registered_from" value="${escapeHtml(query.get("registered_from") ?? "")}"></label><label>Registriert bis<input type="date" name="registered_to" value="${escapeHtml(query.get("registered_to") ?? "")}"></label><div class="filter-actions"><button type="submit">Anwenden</button><a class="reset-link" href="/admin/customers">Zurücksetzen</a></div></form></details>`;

const customerActiveFilters = (query: URLSearchParams): string => {
  const labels: Readonly<Record<string, string>> = {
    orders: "Bestellungen",
    registered: "Registrierung",
    registered_from: "Registriert von",
    registered_to: "Registriert bis",
    status: "Verifizierung",
  };
  const values = Object.entries(labels)
    .filter(([name]) => optional(query, name))
    .map(([name, label]) => {
      const raw = query.get(name) ?? "";
      const shown =
        raw === "WITH_ORDERS"
          ? "Mit Bestellungen"
          : raw === "WITHOUT_ORDERS"
            ? "Ohne Bestellungen"
            : raw === "WITH_CAPTURED_PAYMENT"
              ? "Mit erfasstem Zahlungsvolumen"
              : raw === "LAST_30_DAYS"
                ? "Letzte 30 Tage"
                : operationalLabel(raw);
      return `<span><strong>${label}:</strong> ${escapeHtml(shown)}</span>`;
    });
  if (values.length === 0) return "";
  return `<div class="active-filters" aria-label="Aktive Kundenfilter">${values.join("")}<a href="/admin/customers">Alle zurücksetzen</a></div>`;
};

const customerResultControls = (
  query: URLSearchParams,
  result: AdminCustomerListResult,
): string =>
  `<form class="result-controls" method="get" action="/admin/customers">${customerHiddenQuery(query, ["sort", "limit", "cursor"])}<label>Sortierung<select name="sort"><option value="NEWEST"${result.sort === "NEWEST" ? " selected" : ""}>Neueste zuerst</option><option value="OLDEST"${result.sort === "OLDEST" ? " selected" : ""}>Älteste zuerst</option><option value="EMAIL_ASC"${result.sort === "EMAIL_ASC" ? " selected" : ""}>E-Mail A–Z</option><option value="EMAIL_DESC"${result.sort === "EMAIL_DESC" ? " selected" : ""}>E-Mail Z–A</option></select></label><label>Pro Seite<select name="limit">${[10, 25, 50].map((value) => `<option value="${value}"${result.limit === value ? " selected" : ""}>${value}</option>`).join("")}</select></label><button class="button-quiet" type="submit">Übernehmen</button></form>`;

const customerHiddenQuery = (
  query: URLSearchParams,
  excluded: readonly string[],
): string =>
  [
    "search",
    "status",
    "orders",
    "registered",
    "registered_from",
    "registered_to",
    "sort",
    "limit",
    "cursor",
  ]
    .filter((name) => !excluded.includes(name) && optional(query, name))
    .map(
      (name) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(query.get(name) ?? "")}">`,
    )
    .join("");

const customerTable = (items: readonly AdminCustomerSummary[]): string =>
  `<div class="table-wrap customers-table-wrap"><table class="operations-table customers-table"><thead><tr><th scope="col">Kunde</th><th scope="col">Verifizierung</th><th scope="col">Bestellungen</th><th scope="col">Letzte Bestellung</th><th scope="col">Registriert</th><th scope="col"><span class="sr-only">Aktion</span></th></tr></thead><tbody>${items.map((item) => `<tr><td data-label="Kunde"><span class="customer-identity"><span class="avatar">${icon("user")}</span><span class="cell-stack"><strong>${escapeHtml(item.email)}</strong><small title="Kunden-ID: ${escapeHtml(item.customerId)}">ID ${escapeHtml(shortIdentifier(item.customerId))}</small></span></span></td><td data-label="Verifizierung"><span class="status status-${item.verificationState.toLowerCase()}">${escapeHtml(operationalLabel(item.verificationState))}</span></td><td data-label="Bestellungen"><a class="customer-order-count" href="/admin/orders?customer_id=${encodeURIComponent(item.customerId)}">${item.orderCount}</a></td><td data-label="Letzte Bestellung">${item.lastOrderReference && item.lastOrderAt ? `<span class="cell-stack"><a class="order-reference" href="/admin/orders?reference=${encodeURIComponent(item.lastOrderReference)}">${escapeHtml(item.lastOrderReference)}</a><small>${escapeHtml(formatDate(item.lastOrderAt))}${item.lastOrderStatus ? ` · ${escapeHtml(adminStatusLabel(item.lastOrderStatus))}` : ""}</small></span>` : '<span class="muted-value">Keine Bestellung</span>'}</td><td data-label="Registriert" class="date-cell">${escapeHtml(formatDateOnly(item.createdAt))}</td><td data-label="Aktion"><a class="row-action" href="/admin/customers/${encodeURIComponent(item.customerId)}" aria-label="Kunde ${escapeHtml(item.email)} öffnen">Öffnen ${icon("arrow")}</a></td></tr>`).join("")}</tbody></table></div>`;

const customerPagination = (
  result: AdminCustomerListResult,
  query: URLSearchParams,
): string => {
  if (!result.nextCursorValue) return "";
  const next = new URLSearchParams(query);
  next.set("cursor", result.nextCursorValue);
  return `<nav class="customer-pagination" aria-label="Kundenseiten"><span>${result.items.length} von ${result.totalCount} geladen</span><a class="pagination" href="/admin/customers?${escapeHtml(next.toString())}">Weitere Kunden</a></nav>`;
};

const customerDetailContent = (
  customer: AdminCustomerSummary,
  orders: AdminOrderListResult,
): string =>
  `${pageActionBar("Kundendetail", "Kundenkonto und zugeordnete Bestellhistorie.", `<a class="button-quiet" href="/admin/customers">Zurück zu Kunden</a><a class="button" href="/admin/orders?customer_id=${encodeURIComponent(customer.customerId)}">Alle Bestellungen</a>`)}<section class="customer-detail-identity"><span class="customer-detail-avatar">${icon("user")}</span><div><span class="eyebrow">Kundenkonto</span><h2>${escapeHtml(customer.email)}</h2><p title="Technische Kunden-ID: ${escapeHtml(customer.customerId)}">Kunden-ID ${escapeHtml(customer.customerId)}</p></div><span class="status status-${customer.verificationState.toLowerCase()}">${escapeHtml(operationalLabel(customer.verificationState))}</span></section><section class="state-strip customer-state-strip" aria-label="Kundenstatus"><div><span>Verifizierung</span><strong>${escapeHtml(operationalLabel(customer.verificationState))}</strong></div><div><span>Bestellungen</span><strong>${customer.orderCount}</strong></div><div><span>Registriert</span><strong>${escapeHtml(formatDateOnly(customer.createdAt))}</strong></div><div><span>Letzte Bestellung</span><strong>${customer.lastOrderReference ? escapeHtml(customer.lastOrderReference) : "Keine"}</strong>${customer.lastOrderAt ? `<small>${escapeHtml(formatDate(customer.lastOrderAt))}</small>` : ""}</div></section><section class="content-section customer-orders-section"><div class="section-heading"><div><h2>Letzte Bestellungen</h2><span>Maximal 10 aktuelle Einträge</span></div>${customer.orderCount > 0 ? `<a href="/admin/orders?customer_id=${encodeURIComponent(customer.customerId)}">Vollständigen Bestellverlauf öffnen</a>` : ""}</div>${recentOrdersTable(orders.orders)}</section><p class="page-note">Authentifizierungsdaten, Sitzungen und Verifizierungsnachweise werden in dieser Ansicht nicht ausgegeben.</p>`;

const productListContent = (
  result: AdminProductListResult,
  query: URLSearchParams,
  showKinguinReview: boolean,
): string => {
  const hasFilters = [
    "status",
    "platform",
    "type",
    "offers",
    "availability",
    "publication",
  ].some((name) => optional(query, name));
  const normalized = new URLSearchParams(query);
  normalized.delete("cursor");
  const hidden = (excluded: readonly string[]) =>
    productQueryKeys
      .filter((name) => !excluded.includes(name) && optional(query, name))
      .map(
        (name) =>
          `<input type="hidden" name="${name}" value="${escapeHtml(query.get(name) ?? "")}">`,
      )
      .join("");
  const viewHref = (view?: string) => {
    return view
      ? `/admin/catalog?view=${encodeURIComponent(view)}`
      : "/admin/catalog";
  };
  const returnPath = `/admin/catalog${normalized.toString() ? `?${normalized.toString()}` : ""}`;
  const actions = `<form class="page-search product-search" method="get" action="/admin/catalog">${hidden(["search"])}<label for="product-search">Produkte durchsuchen</label><span class="search-field">${icon("search")}<input id="product-search" type="search" name="search" maxlength="254" placeholder="Produktname, Produkt-ID oder Kennung" value="${escapeHtml(query.get("search") ?? "")}"></span><button class="button" type="submit">Suchen</button>${query.has("search") ? '<a class="button-quiet search-clear" href="/admin/catalog">Löschen</a>' : ""}</form><a class="button-quiet filter-trigger${hasFilters ? " is-active" : ""}" href="/admin/catalog?${escapeHtml(new URLSearchParams([...normalized.entries()].filter(([name]) => name !== "panel").concat([["panel", query.get("panel") === "filters" ? "closed" : "filters"]])).toString())}#product-filter">${icon("filter")} Filter${hasFilters ? " <span>aktiv</span>" : ""}</a>`;
  const rows =
    result.items.length === 0
      ? `<div class="empty-state product-empty-state">${icon("package")}<div><strong>${hasFilters || query.has("search") ? "Keine Produkte gefunden" : "Noch keine Produkte im Katalog"}</strong><p>${hasFilters || query.has("search") ? "Die aktuelle Suche oder Filterauswahl liefert keine Ergebnisse." : "Es liegen noch keine autoritativen Produktdatensätze vor."}</p>${hasFilters || query.has("search") ? '<a href="/admin/catalog">Alle Produkte anzeigen</a>' : ""}</div></div>`
      : `<div class="table-wrap products-table-wrap"><table class="operations-table products-table"><thead><tr><th>Produkt</th><th>Plattform / Typ</th><th>Lebenszyklus</th><th>Angebote</th><th>Veröffentlichung</th><th>Verfügbarkeit</th><th>Aktualisiert</th><th><span class="sr-only">Aktion</span></th></tr></thead><tbody>${result.items
          .map((item) => {
            const detail = `/admin/catalog/${encodeURIComponent(item.productId)}?return=${encodeURIComponent(returnPath)}`;
            return `<tr><td data-label="Produkt"><span class="product-cell"><span class="product-media">${icon("package")}</span><span class="cell-stack"><strong>${escapeHtml(item.title)}</strong><small title="Produkt-ID: ${escapeHtml(item.productId)}">ID ${escapeHtml(shortIdentifier(item.productId))}</small></span></span></td><td data-label="Plattform / Typ"><span class="cell-stack"><strong>${escapeHtml(adminProductPlatformLabel(item.platform))}</strong><small>${escapeHtml(adminProductTypeLabel(item.productType))}</small></span></td><td data-label="Lebenszyklus"><span class="status status-${escapeHtml(item.lifecycle.toLowerCase())}">${escapeHtml(adminProductLifecycleLabel(item.lifecycle))}</span><small>${item.active ? "Aktiv" : "Inaktiv"}</small></td><td data-label="Angebote"><span class="cell-stack"><strong>${item.offerCount}</strong><small>${item.supplierCount} Lieferant${item.supplierCount === 1 ? "" : "en"}</small></span></td><td data-label="Veröffentlichung"><span class="status status-${item.publicationState.toLowerCase()}">${item.publicationState === "PUBLISHED" ? "Veröffentlicht" : "Nicht veröffentlicht"}</span></td><td data-label="Verfügbarkeit"><span class="status status-${item.availableOfferCount > 0 ? "active" : "disabled"}">${item.availableOfferCount > 0 ? `${item.availableOfferCount} lieferbar` : "Nicht lieferbar"}</span></td><td data-label="Aktualisiert">${escapeHtml(formatDate(item.updatedAt))}</td><td data-label="Aktion"><a class="row-action" href="${escapeHtml(detail)}">Öffnen ${icon("arrow")}</a></td></tr>`;
          })
          .join("")}</tbody></table></div>`;
  const reviewLink = showKinguinReview
    ? `<a class="button-quiet" href="/admin/catalog?source=${kinguinReviewSource}">${icon("package")} Kinguin Sandbox</a>`
    : "";
  return `${pageActionBar("Produkte / Katalog", "Digitale Produkte und ihre operativen Katalogzustände verwalten.", actions + reviewLink)}<section class="metric-grid product-metrics" aria-label="Globale Produktkennzahlen">${metric("Gesamtprodukte", result.metrics.totalProducts, { href: viewHref(), iconName: "package", detail: "Alle Katalogprodukte", selected: !query.get("view") })}${metric("Aktive Produkte", result.metrics.activeProducts, { href: viewHref("ACTIVE"), iconName: "tag", detail: "Aktive Datensätze", selected: query.get("view") === "ACTIVE" })}${metric("Mit Lieferantenangebot", result.metrics.productsWithOffers, { href: viewHref("WITH_OFFERS"), iconName: "truck", detail: "Aktive Angebote", selected: query.get("view") === "WITH_OFFERS" })}${metric("Lieferbar", result.metrics.availableProducts, { href: viewHref("AVAILABLE"), iconName: "package", detail: "Verfügbares Lieferantenangebot", selected: query.get("view") === "AVAILABLE" })}</section>${productFilterPanel(query, hidden)}<section class="content-section operations-section products-section flush"><div class="section-heading"><div><h2>Katalogprodukte</h2><span>${result.items.length} von ${result.totalCount} in dieser Ansicht</span></div>${productResultControls(result, hidden)}</div>${rows}${operationalPagination(result, query, "/admin/catalog")}</section>`;
};

const kinguinReviewContent = (
  result: KinguinReviewPage,
  query: KinguinReviewQuery,
): string => {
  const base = `/admin/catalog?source=${kinguinReviewSource}`;
  const heading = pageActionBar(
    "Kinguin Sandbox",
    "Sandbox-Katalog · Nicht im Shop",
    '<a class="button-quiet" href="/admin/catalog">Zurück zum Katalog</a>',
  );
  if (result.state !== "SUCCEEDED") {
    const stateLabel = {
      NOT_IMPORTED: "Noch kein Sandbox-Import vorhanden",
      RUNNING: "Sandbox-Import läuft",
      FAILED: "Letzter Sandbox-Import fehlgeschlagen",
    }[result.state];
    return `${heading}<section class="content-section"><h2>${stateLabel}</h2></section>`;
  }
  const href = (page: number, category = query.category): string => {
    const search = new URLSearchParams({ source: kinguinReviewSource });
    if (query.search) search.set("search", query.search);
    if (category) search.set("category", category);
    if (query.decision) search.set("decision", query.decision);
    if (page > 1) search.set("page", String(page));
    return escapeHtml(`/admin/catalog?${search.toString()}`);
  };
  const option = (value: string, label: string, selected: string) =>
    `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  const categories = [...result.categories].sort((a, b) =>
    kinguinReviewCategoryLabel(a).localeCompare(
      kinguinReviewCategoryLabel(b),
      "de",
    ),
  );
  const filters = `<section class="content-section flush" aria-label="Sandbox-Filter"><form class="product-filter-grid" method="get" action="/admin/catalog"><input type="hidden" name="source" value="${kinguinReviewSource}"><label>Produktname oder Kennung<span class="search-field">${icon("search")}<input type="search" name="search" maxlength="120" value="${escapeHtml(query.search)}"></span></label><label>Kategorie<select name="category">${option("", "Alle Kategorien", query.category)}${[...categories, kinguinReviewUnclassified].map((slug) => option(slug, kinguinReviewCategoryLabel(slug), query.category)).join("")}</select></label><label>Deutschland-Eignung<select name="decision">${option("", "Alle Entscheidungen", query.decision)}${kinguinReviewFilters.map((value) => option(value, kinguinReviewFilterLabel(value), query.decision)).join("")}</select></label><div class="filter-actions"><button type="submit">Anwenden</button><a class="reset-link" href="${base}">Zurücksetzen</a></div></form></section>`;
  const rows = result.items
    .map((row) => {
      const categoryLinks =
        row.categories.length === 0
          ? "Nicht zugeordnet"
          : row.categories
              .map(
                (slug) =>
                  `<a href="${href(1, slug)}">${escapeHtml(kinguinReviewCategoryLabel(slug))}</a>`,
              )
              .join("");
      const tone = {
        ALLOWED: "active",
        TITLE_HINT: "info",
        BLOCKED: "failed",
        REVIEW_REQUIRED: "warning",
        DISABLED: "disabled",
        UNASSESSED: "unknown",
      }[row.decision];
      return `<tr><td data-label="Produkt"><span class="cell-stack"><strong>${escapeHtml(row.title)}</strong><small>ID ${escapeHtml(row.id)}</small></span></td><td data-label="Plattform / Typ"><span class="cell-stack"><strong>${escapeHtml(adminProductPlatformLabel(row.platform))}</strong><small>${escapeHtml(adminProductTypeLabel(row.type))}</small></span></td><td data-label="Kategorien"><span class="cell-stack">${categoryLinks}</span></td><td data-label="Deutschland-Eignung"><span class="status status-${tone}">${escapeHtml(kinguinReviewDecisionLabel(row.decision))}</span></td><td data-label="Sandbox-Angebote"><span class="cell-stack"><strong>${formatCount(row.offers)}</strong>${row.offers ? `<small>${formatCount(row.allowed)} geeignet · ${formatCount(row.blocked)} gesperrt · ${formatCount(row.review)} in Prüfung${row.disabled ? ` · ${formatCount(row.disabled)} deaktiviert` : ""}</small>` : ""}</span></td></tr>`;
    })
    .join("");
  const table = rows
    ? `<div class="table-wrap"><table class="operations-table"><thead><tr><th scope="col">Produkt</th><th scope="col">Plattform / Typ</th><th scope="col">Kategorien</th><th scope="col">Deutschland-Eignung</th><th scope="col">Sandbox-Angebote</th></tr></thead><tbody>${rows}</tbody></table></div>`
    : `<div class="empty-state"><strong>Keine passenden Produkte</strong></div>`;
  const pages = Math.ceil(result.matched / kinguinReviewPageSize);
  const pagination =
    pages > 1 || query.page > 1
      ? `<nav class="order-pagination" aria-label="Sandbox-Katalogseiten">${query.page > 1 ? `<a class="pagination" href="${href(query.page > pages + 1 ? 1 : query.page - 1)}">Zurück</a>` : "<span></span>"}<span>Seite ${query.page} von ${Math.max(1, pages)}</span>${query.page < pages ? `<a class="pagination" href="${href(query.page + 1)}">Weiter</a>` : "<span></span>"}</nav>`
      : "";
  return `${heading}${filters}<section class="content-section operations-section flush"><div class="section-heading"><div><h2>Sandbox-Produkte</h2><span>${formatCount(result.matched)} von ${formatCount(result.total)} Produkten</span></div><span class="status status-info">Nur Staging</span></div>${table}${pagination}</section>`;
};

const productFilterPanel = (
  query: URLSearchParams,
  hidden: (excluded: readonly string[]) => string,
): string => {
  const selected = (name: string, value: string) =>
    query.get(name) === value ? " selected" : "";
  const options = (
    name: string,
    values: readonly string[],
    label: (value: string) => string,
  ) => {
    const seenValues = new Set<string>();
    const seenLabels = new Set<string>();
    return `<option value="">Alle</option>${values
      .filter((value) => {
        const display = label(value);
        if (seenValues.has(value) || seenLabels.has(display)) return false;
        seenValues.add(value);
        seenLabels.add(display);
        return true;
      })
      .map(
        (value) =>
          `<option value="${value}"${selected(name, value)}>${escapeHtml(label(value))}</option>`,
      )
      .join("")}`;
  };
  const expanded =
    query.get("panel") === "filters" ||
    [
      "status",
      "platform",
      "type",
      "offers",
      "availability",
      "publication",
    ].some((name) => optional(query, name));
  return `<details class="filter-panel product-filter-panel" id="product-filter"${expanded ? " open" : ""}><summary>${icon("filter")} Produktfilter</summary><form class="product-filter-grid" method="get" action="/admin/catalog">${hidden(["status", "platform", "type", "offers", "availability", "publication", "panel"])}<label>Lebenszyklus<select name="status">${options("status", adminProductLifecycleValues, adminProductLifecycleLabel)}</select></label><label>Plattform<select name="platform">${options("platform", adminProductPlatformValues, adminProductPlatformLabel)}</select></label><label>Produkttyp<select name="type">${options("type", productTypes, adminProductTypeLabel)}</select></label><label>Angebote<select name="offers"><option value="">Alle</option><option value="WITH_OFFERS"${selected("offers", "WITH_OFFERS")}>Mit Angebot</option><option value="WITHOUT_OFFERS"${selected("offers", "WITHOUT_OFFERS")}>Ohne Angebot</option></select></label><label>Verfügbarkeit<select name="availability"><option value="">Alle</option><option value="AVAILABLE"${selected("availability", "AVAILABLE")}>Lieferbar</option><option value="UNAVAILABLE"${selected("availability", "UNAVAILABLE")}>Nicht lieferbar</option></select></label><label>Veröffentlichung<select name="publication"><option value="">Alle</option><option value="PUBLISHED"${selected("publication", "PUBLISHED")}>Veröffentlicht</option><option value="UNPUBLISHED"${selected("publication", "UNPUBLISHED")}>Nicht veröffentlicht</option></select></label><div class="filter-actions"><button type="submit">Anwenden</button><a class="reset-link" href="/admin/catalog">Zurücksetzen</a></div></form></details>`;
};

const productResultControls = (
  result: AdminProductListResult,
  hidden: (excluded: readonly string[]) => string,
): string =>
  `<form class="result-controls" method="get" action="/admin/catalog">${hidden(["sort", "limit", "cursor"])}<label>Sortierung<select name="sort"><option value="TITLE_ASC"${result.sort === "TITLE_ASC" ? " selected" : ""}>Name A–Z</option><option value="TITLE_DESC"${result.sort === "TITLE_DESC" ? " selected" : ""}>Name Z–A</option><option value="UPDATED_DESC"${result.sort === "UPDATED_DESC" ? " selected" : ""}>Zuletzt aktualisiert</option><option value="UPDATED_ASC"${result.sort === "UPDATED_ASC" ? " selected" : ""}>Älteste Aktualisierung</option></select></label><label>Pro Seite<select name="limit">${[10, 25, 50].map((value) => `<option value="${value}"${result.limit === value ? " selected" : ""}>${value}</option>`).join("")}</select></label><button class="button-quiet" type="submit">Übernehmen</button></form>`;

const productDetailContent = (
  product: AdminProductDetail,
  returnPath: string,
): string => {
  const identifiers =
    product.identifiers.length === 0
      ? emptyState(
          "Keine Kennungen",
          "Für dieses Produkt sind keine kanonischen Kennungen hinterlegt.",
        )
      : `<div class="table-wrap"><table class="operations-table product-identifiers-table"><thead><tr><th>Typ</th><th>Kennung</th><th>Verifiziert</th></tr></thead><tbody>${product.identifiers.map((item) => `<tr><td data-label="Typ">${escapeHtml(item.type)}</td><td data-label="Kennung">${escapeHtml(item.value)}</td><td data-label="Verifiziert"><span class="status status-${item.verified ? "active" : "disabled"}">${item.verified ? "Ja" : "Nein"}</span></td></tr>`).join("")}</tbody></table></div>`;
  const offers =
    product.offers.length === 0
      ? emptyState(
          "Keine Angebote",
          "Für dieses Produkt sind keine Lieferantenangebote hinterlegt.",
        )
      : `<div class="table-wrap"><table class="operations-table product-offers-table"><thead><tr><th>Lieferant</th><th>Angebotsreferenz</th><th>Verfügbarkeit</th><th>Status</th><th>Aktualisiert</th></tr></thead><tbody>${product.offers.map((offer) => `<tr><td data-label="Lieferant">${escapeHtml(offer.supplierName)}</td><td data-label="Angebotsreferenz">${escapeHtml(offer.supplierOfferReference)}</td><td data-label="Verfügbarkeit"><span class="status status-${offer.availability.toLowerCase()}">${escapeHtml(adminProductLifecycleLabel(offer.availability))}</span></td><td data-label="Status">${offer.active ? "Aktiv" : "Inaktiv"}</td><td data-label="Aktualisiert">${escapeHtml(formatDate(offer.updatedAt))}</td></tr>`).join("")}</tbody></table></div>`;
  return `${pageActionBar("Produktdetail", "Katalogzustand, Kennungen und Lieferantenbeziehungen.", `<a class="button-quiet" href="${escapeHtml(returnPath)}">Zurück zu Produkten</a>`)}<section class="product-detail-identity"><span class="product-detail-media">${icon("package")}</span><div><span class="eyebrow">Katalogprodukt</span><h2>${escapeHtml(product.title)}</h2><p>Produkt-ID ${escapeHtml(product.productId)}</p></div><span class="status status-${product.active ? "active" : "disabled"}">${product.active ? "Aktiv" : "Inaktiv"}</span></section><section class="state-strip product-state-strip"><div><span>Lebenszyklus</span><strong>${escapeHtml(adminProductLifecycleLabel(product.lifecycle))}</strong></div><div><span>Verfügbarkeit</span><strong>${product.availableOfferCount > 0 ? `${product.availableOfferCount} lieferbar` : "Nicht lieferbar"}</strong></div><div><span>Veröffentlichung</span><strong>${product.publicationState === "PUBLISHED" ? "Veröffentlicht" : "Nicht veröffentlicht"}</strong></div><div><span>Lieferanten</span><strong>${product.supplierCount}</strong></div></section><section class="detail-grid"><article><h2>Produkt</h2>${detailRow("Plattform", adminProductPlatformLabel(product.platform))}${detailRow("Produkttyp", adminProductTypeLabel(product.productType))}${detailRow("Angelegt", formatDate(product.createdAt))}${detailRow("Aktualisiert", formatDate(product.updatedAt))}</article><article><h2>Storefront</h2>${detailRow("Status", product.publicationState === "PUBLISHED" ? "Veröffentlicht" : "Nicht veröffentlicht")}${detailRow("Veröffentlichte Ziele", product.publicationStorefronts.length > 0 ? product.publicationStorefronts.join(", ") : "Keine")}${detailRow("Aktive Angebote", String(product.offerCount))}${detailRow("Lieferbare Angebote", String(product.availableOfferCount))}</article></section><section class="content-section product-detail-section"><div class="section-heading"><h2>Kanonische Kennungen</h2><span>Maximal 25 Einträge</span></div>${identifiers}</section><section class="content-section product-detail-section"><div class="section-heading"><h2>Lieferantenangebote</h2><span>Maximal 25 Einträge</span></div>${offers}</section><p class="page-note">Provider-Geheimnisse, Rohmetadaten und Produktschlüssel werden in dieser Ansicht nicht ausgegeben.</p>`;
};

const supplierListContent = (
  result: AdminSupplierListResult,
  query: URLSearchParams,
  principal: AdminPrincipal,
): string => {
  const hasFilters = ["sync", "catalog", "offers"].some((name) =>
    optional(query, name),
  );
  const normalized = new URLSearchParams(query);
  normalized.delete("cursor");
  const hidden = (excluded: readonly string[]) =>
    supplierQueryKeys
      .filter((name) => !excluded.includes(name) && optional(query, name))
      .map(
        (name) =>
          `<input type="hidden" name="${name}" value="${escapeHtml(query.get(name) ?? "")}">`,
      )
      .join("");
  const viewHref = (view?: string) =>
    view
      ? `/admin/suppliers?view=${encodeURIComponent(view)}`
      : "/admin/suppliers";
  const actions = `<form class="page-search supplier-search" method="get" action="/admin/suppliers">${hidden(["search"])}<label for="supplier-search">Lieferanten durchsuchen</label><span class="search-field">${icon("search")}<input id="supplier-search" type="search" name="search" maxlength="254" placeholder="Lieferant oder Lieferanten-ID" value="${escapeHtml(query.get("search") ?? "")}"></span><button class="button" type="submit">Suchen</button>${query.has("search") ? '<a class="button-quiet search-clear" href="/admin/suppliers">Löschen</a>' : ""}</form><a class="button-quiet filter-trigger${hasFilters ? " is-active" : ""}" href="/admin/suppliers?${escapeHtml(new URLSearchParams([...normalized.entries()].filter(([name]) => name !== "panel").concat([["panel", query.get("panel") === "filters" ? "closed" : "filters"]])).toString())}#supplier-filter">${icon("filter")} Filter${hasFilters ? " <span>aktiv</span>" : ""}</a>${hasAdminCapability(principal, "SUPPLIER_MANAGE") ? `<a class="button" href="/admin/suppliers/new">${icon("user-plus")} Lieferant hinzufügen</a>` : ""}`;
  const rows =
    result.items.length === 0
      ? `<div class="empty-state supplier-empty-state">${icon("truck")}<div><strong>${hasFilters || query.has("search") || query.has("view") ? "Keine Lieferanten gefunden" : "Noch keine Lieferanten eingerichtet"}</strong><p>${hasFilters || query.has("search") || query.has("view") ? "Die aktuelle Suche oder Filterauswahl liefert keine Ergebnisse." : "Es sind noch keine Lieferantenstammdaten vorhanden."}</p>${hasFilters || query.has("search") || query.has("view") ? '<a href="/admin/suppliers">Alle Lieferanten anzeigen</a>' : ""}</div></div>`
      : `<div class="table-wrap suppliers-table-wrap"><table class="operations-table suppliers-table"><thead><tr><th scope="col">Lieferant</th><th scope="col">Betriebszustand</th><th scope="col">Synchronisierung</th><th scope="col">Katalog / Zuordnungen</th><th scope="col">Angebote</th><th scope="col">Aktualisiert</th><th scope="col"><span class="sr-only">Aktion</span></th></tr></thead><tbody>${result.items
          .map((item) => {
            const attention = supplierAttention(item);
            const returnPath = `/admin/suppliers${normalized.toString() ? `?${normalized.toString()}` : ""}`;
            const detail = `/admin/suppliers/${encodeURIComponent(item.supplierId)}?return=${encodeURIComponent(returnPath)}`;
            return `<tr><td data-label="Lieferant"><span class="supplier-identity"><span class="supplier-media">${icon("truck")}</span><span class="cell-stack"><strong>${escapeHtml(item.displayName)}</strong><small>${escapeHtml(item.supplierCode)} · ID ${escapeHtml(shortIdentifier(item.supplierId))}</small></span></span></td><td data-label="Betriebszustand"><span class="status status-${!item.integration ? "unknown" : attention ? "warning" : item.latestSyncStatus === "SUCCEEDED" ? "active" : "info"}">${escapeHtml(!item.integration ? "Keine Integration" : (attention ?? (item.latestSyncStatus === "SUCCEEDED" ? "Betriebsbereit" : "Integration konfiguriert")))}</span></td><td data-label="Synchronisierung">${supplierSyncSummary(item.integration !== null, item.latestSyncStatus, item.latestSyncAt)}</td><td data-label="Katalog / Zuordnungen"><span class="cell-stack"><strong>${formatCount(item.productCount)} Lieferantenprodukte</strong><small>${formatCount(item.mappedProductCount)} zugeordnet${item.reviewRequiredCount > 0 ? ` · ${formatCount(item.reviewRequiredCount)} zu prüfen` : ""}</small></span></td><td data-label="Angebote"><span class="cell-stack"><strong>${formatCount(item.currentOfferCount)} aktuell</strong><small>${formatCount(item.availableOfferCount)} verfügbar</small></span></td><td data-label="Aktualisiert">${escapeHtml(formatDate(item.updatedAt))}</td><td data-label="Aktion"><a class="row-action" href="${escapeHtml(detail)}" aria-label="Lieferant ${escapeHtml(item.displayName)} öffnen">Öffnen ${icon("arrow")}</a></td></tr>`;
          })
          .join("")}</tbody></table></div>`;
  return `${pageActionBar("Lieferanten", "Lieferanten, Integrationen und Katalogstatus verwalten.", actions)}<section class="metric-grid supplier-metrics" aria-label="Globale Lieferantenkennzahlen">${metric("Lieferanten", result.metrics.totalSuppliers, { href: viewHref(), iconName: "truck", detail: "Alle Lieferanten", selected: !query.get("view") })}${metric("Mit Katalogdaten", result.metrics.suppliersWithProducts, { href: viewHref("WITH_PRODUCTS"), iconName: "package", detail: "Lieferantenprodukte vorhanden", selected: query.get("view") === "WITH_PRODUCTS" })}${metric("Mit Angeboten", result.metrics.suppliersWithOffers, { href: viewHref("WITH_OFFERS"), iconName: "tag", detail: "Aktuelle Angebote vorhanden", selected: query.get("view") === "WITH_OFFERS" })}${metric("Handlungsbedarf", result.metrics.suppliersRequiringAttention, { href: viewHref("ATTENTION"), iconName: "alert", detail: "Sync-Fehler oder Zuordnungsprüfung", selected: query.get("view") === "ATTENTION" })}</section>${supplierFilterPanel(query, hidden)}<section class="content-section operations-section suppliers-section flush"><div class="section-heading"><div><h2>Lieferanten</h2><span>${result.items.length} von ${result.totalCount} in dieser Ansicht</span></div>${supplierResultControls(result, hidden)}</div>${rows}${operationalPagination(result, query, "/admin/suppliers")}</section><p class="page-note">Zugangsdaten, Provider-Rohdaten, Produktschlüssel und kundenbezogene Geheimnisse werden nicht ausgegeben. Lieferantenanlage, Integration und Namenspflege sind revisionssicher getrennt; nicht unterstützte Verbindungs- und Synchronisationsaktionen werden nicht angeboten.</p>`;
};

const supplierCreateContent = (
  csrf: string,
  operationId: string,
  displayName = "",
  error?: string,
): string =>
  `${pageActionBar("Lieferant hinzufügen", "Lieferantenstammdaten sicher registrieren.", '<a class="button-quiet" href="/admin/suppliers">Abbrechen</a>')}<section class="content-section supplier-form-section"><div class="section-heading"><div><h2>Lieferant</h2><span>Stammdaten</span></div></div>${error ? `<div id="supplier-form-error" class="form-error" role="alert">${escapeHtml(error)}</div>` : ""}<form class="admin-form supplier-form" method="post" action="/admin/suppliers/new"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="operation_id" value="${escapeHtml(operationId)}"><label for="supplier-display-name">Name<input id="supplier-display-name" name="display_name" maxlength="120" required value="${escapeHtml(displayName)}" placeholder="z. B. Manueller Testlieferant"${error ? ' aria-describedby="supplier-form-error"' : ""}></label><div class="supplier-form-boundary"><strong>Sicherer Anfangszustand</strong><p>Der Lieferant wird ohne technische Integration angelegt. Katalog, Zuordnungen, Angebote und Synchronisationsdaten beginnen leer.</p></div><div class="form-actions"><a class="button-quiet" href="/admin/suppliers">Abbrechen</a><button type="submit">Lieferant anlegen</button></div></form></section>`;

const supplierIntegrationContent = (
  supplier: AdminSupplierDetail,
  options: readonly AdminSupplierAdapterOption[],
  csrf: string,
  operationId: string,
  adapterType = "",
  error?: string,
): string =>
  `${pageActionBar("Integration einrichten", `Technische Integration für „${escapeHtml(supplier.displayName)}“ konfigurieren.`, `<a class="button-quiet" href="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}">Abbrechen</a>`)}<section class="content-section supplier-form-section"><div class="section-heading"><div><h2>Integration</h2><span>Getrennt von Lieferantenstammdaten</span></div></div>${error ? `<div id="supplier-integration-error" class="form-error" role="alert">${escapeHtml(error)}</div>` : ""}<form class="admin-form supplier-form" method="post" action="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}/integration/new"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="operation_id" value="${escapeHtml(operationId)}"><label for="supplier-adapter-type">Integrationstyp<select id="supplier-adapter-type" name="adapter_type" required${error ? ' aria-describedby="supplier-integration-error"' : ""}><option value="">Bitte auswählen</option>${options.map((option) => `<option value="${escapeHtml(option.type)}"${adapterType === option.type ? " selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}</select><small>Es werden ausschließlich tatsächlich unterstützte Adapter angeboten.</small></label>${options.map((option) => `<div class="supplier-adapter-description"><strong>${escapeHtml(option.label)}</strong><p>${escapeHtml(option.description)}</p><span>${escapeHtml(option.capabilities.join(" · "))}</span></div>`).join("")}<div class="supplier-form-boundary"><strong>Keine Zugangsdaten erforderlich</strong><p>Der synthetische Testadapter benötigt keine Credentials. Das Speichern prüft keine Verbindung und startet keine Synchronisierung.</p></div><div class="form-actions"><a class="button-quiet" href="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}">Abbrechen</a><button type="submit">Integration einrichten</button></div></form></section>`;

const supplierEditContent = (
  supplier: AdminSupplierDetail,
  csrf: string,
  submittedName = supplier.displayName,
  error?: string,
): string =>
  `${pageActionBar("Lieferant bearbeiten", "Operator-geführte Lieferantenstammdaten pflegen.", `<a class="button-quiet" href="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}">Abbrechen</a>`)}<section class="content-section supplier-form-section"><div class="section-heading"><div><h2>${escapeHtml(supplier.displayName)}</h2><span>Version ${supplier.recordVersion}</span></div></div>${error ? `<div id="supplier-form-error" class="form-error" role="alert">${escapeHtml(error)}</div>` : ""}<dl class="supplier-immutable-context">${detailRow("Lieferanten-ID", supplier.supplierId)}${detailRow("Interner Code", supplier.supplierCode)}${detailRow("Integration", supplier.integration ? supplierAdapterLabel(supplier.integration.adapterType) : "Nicht eingerichtet")}</dl><form class="admin-form supplier-form" method="post" action="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}/edit"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="expected_version" value="${supplier.recordVersion}"><label for="supplier-display-name">Name<input id="supplier-display-name" name="display_name" maxlength="120" required value="${escapeHtml(submittedName)}"${error ? ' aria-describedby="supplier-form-error"' : ""}></label><div class="form-actions"><a class="button-quiet" href="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}">Abbrechen</a><button type="submit">Änderungen speichern</button></div></form></section>`;

const supplierAdapterLabel = (adapterType: string): string =>
  adapterType === "SYNTHETIC" ? "Synthetischer Testadapter" : adapterType;

const supplierFilterPanel = (
  query: URLSearchParams,
  hidden: (excluded: readonly string[]) => string,
): string => {
  const selected = (name: string, value: string) =>
    query.get(name) === value ? " selected" : "";
  const expanded =
    query.get("panel") === "filters" ||
    ["sync", "catalog", "offers"].some((name) => optional(query, name));
  return `<details class="filter-panel supplier-filter-panel" id="supplier-filter"${expanded ? " open" : ""}><summary>${icon("filter")} Lieferantenfilter</summary><form class="supplier-filter-grid" method="get" action="/admin/suppliers">${hidden(["sync", "catalog", "offers", "panel"])}<label>Synchronisierung<select name="sync"><option value="">Alle</option><option value="SUCCEEDED"${selected("sync", "SUCCEEDED")}>Erfolgreich</option><option value="RUNNING"${selected("sync", "RUNNING")}>Läuft</option><option value="FAILED"${selected("sync", "FAILED")}>Fehlgeschlagen</option><option value="NEVER"${selected("sync", "NEVER")}>Nie synchronisiert</option></select></label><label>Katalog<select name="catalog"><option value="">Alle</option><option value="WITH_PRODUCTS"${selected("catalog", "WITH_PRODUCTS")}>Mit Lieferantenprodukten</option><option value="WITHOUT_PRODUCTS"${selected("catalog", "WITHOUT_PRODUCTS")}>Ohne Lieferantenprodukte</option><option value="OPEN_MAPPINGS"${selected("catalog", "OPEN_MAPPINGS")}>Zuordnungsprüfung offen</option></select></label><label>Angebote<select name="offers"><option value="">Alle</option><option value="WITH_OFFERS"${selected("offers", "WITH_OFFERS")}>Mit aktuellen Angeboten</option><option value="WITHOUT_OFFERS"${selected("offers", "WITHOUT_OFFERS")}>Ohne aktuelle Angebote</option><option value="AVAILABLE"${selected("offers", "AVAILABLE")}>Mit verfügbaren Angeboten</option><option value="NONE_AVAILABLE"${selected("offers", "NONE_AVAILABLE")}>Angebote, nicht verfügbar</option></select></label><div class="filter-actions"><button type="submit">Anwenden</button><a class="reset-link" href="/admin/suppliers">Zurücksetzen</a></div></form></details>`;
};

const supplierResultControls = (
  result: AdminSupplierListResult,
  hidden: (excluded: readonly string[]) => string,
): string =>
  `<form class="result-controls" method="get" action="/admin/suppliers">${hidden(["sort", "limit", "cursor"])}<label>Sortierung<select name="sort"><option value="NAME_ASC"${result.sort === "NAME_ASC" ? " selected" : ""}>Name A–Z</option><option value="NAME_DESC"${result.sort === "NAME_DESC" ? " selected" : ""}>Name Z–A</option><option value="UPDATED_DESC"${result.sort === "UPDATED_DESC" ? " selected" : ""}>Zuletzt aktualisiert</option><option value="UPDATED_ASC"${result.sort === "UPDATED_ASC" ? " selected" : ""}>Älteste Aktualisierung</option></select></label><label>Pro Seite<select name="limit">${[10, 25, 50].map((value) => `<option value="${value}"${result.limit === value ? " selected" : ""}>${value}</option>`).join("")}</select></label><button class="button-quiet" type="submit">Übernehmen</button></form>`;

const supplierAttention = (
  supplier: Pick<
    AdminSupplierDetail,
    "latestSyncStatus" | "reviewRequiredCount"
  >,
): string | null =>
  supplier.latestSyncStatus === "FAILED"
    ? "Synchronisierung fehlgeschlagen"
    : supplier.reviewRequiredCount > 0
      ? "Zuordnungsprüfung erforderlich"
      : null;

const supplierSyncSummary = (
  hasIntegration: boolean,
  status: string | null,
  at: Date | null,
): string =>
  `<span class="cell-stack"><strong>${escapeHtml(!hasIntegration ? "Nicht verfügbar" : status ? operationalLabel(status) : "Noch nicht synchronisiert")}</strong><small>${!hasIntegration ? "Keine Integration eingerichtet" : at ? escapeHtml(formatDate(at)) : "Keine Synchronisationsdaten"}</small></span>`;

const formatCount = (value: number): string =>
  new Intl.NumberFormat("de-DE").format(value);

const supplierDetailContent = (
  supplier: AdminSupplierDetail,
  returnPath: string,
  principal: AdminPrincipal,
  success?: string,
): string => {
  const attention = supplierAttention(supplier);
  const integration = supplier.integration;
  const capabilities =
    integration && integration.capabilities.length > 0
      ? integration.capabilities
          .map(
            (value) =>
              `<span class="status status-info">${escapeHtml(operationalLabel(value.toUpperCase()))}</span>`,
          )
          .join("")
      : '<span class="muted-value">Keine Adapter-Capabilities hinterlegt</span>';
  const syncRows =
    supplier.recentSyncRuns.length === 0
      ? emptyState(
          integration
            ? "Keine Synchronisationsdaten"
            : "Synchronisierung nicht verfügbar",
          integration
            ? "Für diese Integration wurde noch keine Synchronisierung protokolliert."
            : "Richten Sie zuerst eine Integration ein.",
        )
      : `<div class="table-wrap"><table class="operations-table supplier-sync-table"><thead><tr><th>Zeitpunkt</th><th>Modus</th><th>Ergebnis</th><th>Abschluss</th></tr></thead><tbody>${supplier.recentSyncRuns.map((run) => `<tr><td data-label="Zeitpunkt">${escapeHtml(formatDate(run.startedAt))}</td><td data-label="Modus">${escapeHtml(operationalLabel(run.mode))}</td><td data-label="Ergebnis"><span class="status status-${run.status.toLowerCase()}">${escapeHtml(operationalLabel(run.status))}</span></td><td data-label="Abschluss">${run.completedAt ? escapeHtml(formatDate(run.completedAt)) : run.failedAt ? escapeHtml(formatDate(run.failedAt)) : "Läuft"}</td></tr>`).join("")}</tbody></table></div>`;
  const offerRows =
    supplier.recentOffers.length === 0
      ? emptyState(
          "Keine aktuellen Angebotsdaten",
          "Für diesen Lieferanten sind keine Angebotsdatensätze hinterlegt.",
        )
      : `<div class="table-wrap"><table class="operations-table supplier-offers-table"><thead><tr><th>Lieferantenprodukt</th><th>Kanonisches Produkt</th><th>Angebot</th><th>Verfügbarkeit</th><th>Aktualisiert</th></tr></thead><tbody>${supplier.recentOffers.map((offer) => `<tr><td data-label="Lieferantenprodukt">${escapeHtml(offer.supplierProductTitle)}</td><td data-label="Kanonisches Produkt">${escapeHtml(offer.canonicalProductTitle ?? "Nicht zugeordnet")}</td><td data-label="Angebot"><span class="cell-stack"><strong>${escapeHtml(offer.supplierOfferReference)}</strong><small>${offer.active ? "Aktuell" : "Inaktiv"}</small></span></td><td data-label="Verfügbarkeit"><span class="status status-${offer.availability.toLowerCase()}">${escapeHtml(adminProductLifecycleLabel(offer.availability))}</span></td><td data-label="Aktualisiert">${escapeHtml(formatDate(offer.updatedAt))}</td></tr>`).join("")}</tbody></table></div>`;
  const actions = `<a class="button-quiet" href="${escapeHtml(returnPath)}">Zurück zu Lieferanten</a>${hasAdminCapability(principal, "SUPPLIER_MANAGE") ? `<a class="button" href="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}/edit">Bearbeiten</a>` : ""}`;
  const integrationPanel = integration
    ? `${detailRow("Integrationstyp", supplierAdapterLabel(integration.adapterType))}${detailRow("Konfigurationsstatus", operationalLabel(integration.status))}${detailRow("Zugangsdaten", integration.credentialsConfigured ? "Konfiguriert" : "Nicht erforderlich")}<div class="detail-capabilities"><span>Capabilities</span><div>${capabilities}</div></div><p class="module-note">Verbindungstest und manuelle Synchronisierung werden nur angeboten, wenn eine autoritative Admin-Pipeline sie unterstützt.</p>`
    : `<div class="supplier-integration-empty">${icon("plug")}<div><strong>Keine Integration eingerichtet</strong><p>Dieser Lieferant besteht unabhängig von einem technischen Adapter.</p>${hasAdminCapability(principal, "SUPPLIER_MANAGE") ? `<a class="button" href="/admin/suppliers/${encodeURIComponent(supplier.supplierId)}/integration/new">Integration einrichten</a>` : ""}</div></div>`;
  return `${pageActionBar("Lieferantendetail", "Lieferantenstammdaten, Integration und Katalogbeziehungen.", actions)}${success ? `<div class="notice notice-success"><strong>${escapeHtml(success)}</strong><p>Der autoritative Lieferantenstand wurde gespeichert.</p></div>` : ""}<section class="supplier-detail-identity"><span class="supplier-detail-media">${icon("truck")}</span><div><span class="eyebrow">Lieferant</span><h2>${escapeHtml(supplier.displayName)}</h2><p>${escapeHtml(supplier.supplierCode)} · ID ${escapeHtml(supplier.supplierId)}</p></div><span class="status status-${!integration ? "unknown" : attention ? "warning" : supplier.latestSyncStatus === "SUCCEEDED" ? "active" : "info"}">${escapeHtml(!integration ? "Keine Integration" : (attention ?? (supplier.latestSyncStatus === "SUCCEEDED" ? "Betriebsbereit" : "Integration konfiguriert")))}</span></section><section class="state-strip supplier-state-strip" aria-label="Lieferantenzustand"><div><span>Integration</span><strong>${integration ? supplierAdapterLabel(integration.adapterType) : "Nicht eingerichtet"}</strong><small>${integration ? "Konfiguriert, nicht verifiziert" : "Normaler neutraler Zustand"}</small></div><div><span>Synchronisierung</span><strong>${escapeHtml(!integration ? "Nicht verfügbar" : supplier.latestSyncStatus ? operationalLabel(supplier.latestSyncStatus) : "Noch nicht synchronisiert")}</strong>${supplier.latestSyncAt ? `<small>${escapeHtml(formatDate(supplier.latestSyncAt))}</small>` : ""}</div><div><span>Letzter Erfolg</span><strong>${supplier.lastSuccessfulSyncAt ? escapeHtml(formatDate(supplier.lastSuccessfulSyncAt)) : "Keiner"}</strong></div><div><span>Handlungsbedarf</span><strong>${escapeHtml(attention ?? "Keiner erkannt")}</strong></div></section><section class="detail-grid supplier-detail-grid"><article><h2>Lieferantenstammdaten</h2>${detailRow("Lieferanten-ID", supplier.supplierId)}${detailRow("Interner Code", supplier.supplierCode)}${detailRow("Erstellt", formatDate(supplier.createdAt))}${detailRow("Aktualisiert", formatDate(supplier.updatedAt))}</article><article><h2>Integration</h2>${integrationPanel}</article></section><section class="content-section supplier-catalog-section"><div class="section-heading"><div><h2>Katalog & Zuordnungen</h2><span>Autoritative aktuelle Bestände</span></div></div><div class="supplier-summary-grid"><div><span>Lieferantenprodukte</span><strong>${formatCount(supplier.productCount)}</strong></div><div><span>Zugeordnet</span><strong>${formatCount(supplier.mappedProductCount)}</strong></div><div><span>Prüfung erforderlich</span><strong>${formatCount(supplier.reviewRequiredCount)}</strong></div><div><span>Aktuelle Angebote</span><strong>${formatCount(supplier.currentOfferCount)}</strong></div><div><span>Verfügbare Angebote</span><strong>${formatCount(supplier.availableOfferCount)}</strong></div></div></section><section class="content-section supplier-detail-section"><div class="section-heading"><div><h2>Synchronisierung</h2><span>${integration ? "Maximal 10 aktuelle Läufe" : "Keine Integration eingerichtet"}</span></div></div>${syncRows}</section><section class="content-section supplier-detail-section"><div class="section-heading"><div><h2>Angebote</h2><span>Maximal 25 aktuelle Datensätze</span></div></div>${offerRows}</section><p class="page-note">Lieferant, Integration und Zugangsdaten sind getrennte Sicherheitsgrenzen. Der synthetische Adapter benötigt keine Zugangsdaten; Verbindungstest und manueller Sync sind in dieser Admin-Oberfläche nicht unterstützt.</p>`;
};

const discountsContent = (
  result: PromotionOverview,
  query: URLSearchParams,
  principal: AdminPrincipal,
): string => {
  const actions = `<form class="page-search promotion-search" method="get" action="/admin/discounts"><label for="discount-search">Rabatte durchsuchen</label><span class="search-field">${icon("search")}<input id="discount-search" type="search" name="search" maxlength="120" placeholder="Name, Code oder ID" value="${escapeHtml(query.get("search") ?? "")}"></span><button class="button-quiet" type="submit">Suchen</button></form>${hasAdminCapability(principal, "PROMOTION_MANAGE") ? `<a class="button" href="/admin/discounts/new">${icon("tag")} Kampagne erstellen</a>` : ""}`;
  const rows =
    result.campaigns.length === 0
      ? emptyState(
          "Keine Kampagnen gefunden",
          query.size > 0
            ? "Die aktuelle Suche oder Filterauswahl liefert keine Ergebnisse."
            : "Legen Sie die erste Kampagne als sicheren Entwurf an.",
        )
      : `<div class="table-wrap"><table class="operations-table promotions-table"><thead><tr><th>Kampagne</th><th>Rabatt</th><th>Code</th><th>Produktumfang</th><th>Nutzung</th><th>Status</th><th><span class="sr-only">Aktion</span></th></tr></thead><tbody>${result.campaigns
          .map((campaign) => {
            const effective = effectivePromotionStatus(campaign, new Date());
            return `<tr><td data-label="Kampagne"><span class="cell-stack"><strong>${escapeHtml(campaign.name)}</strong><small>${escapeHtml(campaign.internalDescription || `ID ${campaign.id}`)}</small></span></td><td data-label="Rabatt">${escapeHtml(promotionDiscountLabel(campaign))}</td><td data-label="Code"><code>${escapeHtml(campaign.code)}</code></td><td data-label="Produktumfang">${campaign.productScope === "ALL_ELIGIBLE_PRODUCTS" ? "Alle berechtigten Produkte" : promotionProductCount(campaign.productIds.length)}</td><td data-label="Nutzung">${campaign.consumedCount.toString()}${campaign.usageLimit === null ? " · unbegrenzt" : ` von ${campaign.usageLimit.toString()}`}</td><td data-label="Status"><span class="status status-${promotionStatusTone(effective)}">${promotionStatusLabel(effective)}</span></td><td data-label="Aktion"><a class="row-action" href="/admin/discounts/${encodeURIComponent(campaign.id)}">Öffnen ${icon("arrow")}</a></td></tr>`;
          })
          .join("")}</tbody></table></div>`;
  return `${pageActionBar("Rabatte & Kampagnen", "Rabattcodes sicher planen, begrenzen und nachvollziehen.", actions)}<section class="metric-grid promotion-metrics" aria-label="Rabattkennzahlen">${metric("Kampagnen", result.total, { href: "/admin/discounts", iconName: "tag", detail: "Gesamt", selected: !query.has("status") && !query.has("usage") })}${metric("Aktiv", result.active, { href: "/admin/discounts?status=ACTIVE", iconName: "tag", detail: "Jetzt anwendbar", selected: query.get("status") === "ACTIVE" })}${metric("Geplant", result.planned, { href: "/admin/discounts?status=PLANNED", iconName: "calendar", detail: "Beginnt später", selected: query.get("status") === "PLANNED" })}${metric("Handlungsbedarf", result.attention, { href: "/admin/discounts?usage=LIMIT_REACHED", iconName: "alert", detail: "Kampagnen mit Handlungsbedarf", selected: query.get("usage") === "LIMIT_REACHED" })}</section>${promotionFilters(query)}<section class="content-section operations-section flush"><div class="section-heading"><div><h2>Kampagnen</h2><span>${result.totalCount} Treffer</span></div></div>${rows}${promotionPagination(result, query)}</section><p class="page-note">Rabatte sind nicht kombinierbar. Einlösung wird erst nach bestätigter Zahlung verbraucht; fehlgeschlagene und abgebrochene Zahlungen geben die Reservierung frei.</p>`;
};

const promotionFilters = (query: URLSearchParams): string => {
  const manualFilters = [
    "discount_type",
    "product_scope",
    "sort",
    "limit",
  ].filter((key) => query.has(key)).length;
  return `<details class="filter-panel"${query.get("panel") === "1" ? " open" : ""}><summary>Filter und Sortierung${manualFilters > 0 ? ` <span class="filter-count">${manualFilters} aktiv</span>` : ""}</summary><form class="filter-grid promotion-filter-grid" method="get" action="/admin/discounts"><input type="hidden" name="panel" value="1">${query.get("search") ? `<input type="hidden" name="search" value="${escapeHtml(query.get("search") ?? "")}">` : ""}${selectFilter(
    "Status",
    "status",
    query.get("status") ?? "",
    [
      ["", "Alle Status"],
      ["ACTIVE", "Aktiv"],
      ["PLANNED", "Geplant"],
      ["DRAFT", "Entwurf"],
      ["DISABLED", "Deaktiviert"],
      ["EXPIRED", "Abgelaufen"],
      ["ARCHIVED", "Archiviert"],
    ],
  )}${selectFilter(
    "Rabattart",
    "discount_type",
    query.get("discount_type") ?? "",
    [
      ["", "Alle Rabattarten"],
      ["PERCENTAGE", "Prozent"],
      ["FIXED_AMOUNT", "Fester Betrag"],
    ],
  )}${selectFilter(
    "Produktumfang",
    "product_scope",
    query.get("product_scope") ?? "",
    [
      ["", "Alle Umfänge"],
      ["ALL_ELIGIBLE_PRODUCTS", "Alle berechtigten Produkte"],
      ["SELECTED_PRODUCTS", "Ausgewählte Produkte"],
    ],
  )}${selectFilter("Nutzung", "usage", query.get("usage") ?? "", [
    ["", "Alle Nutzungen"],
    ["UNLIMITED", "Unbegrenzt"],
    ["LIMITED", "Begrenzt"],
    ["LIMIT_REACHED", "Limit erreicht"],
  ])}${selectFilter("Sortierung", "sort", query.get("sort") ?? "UPDATED_DESC", [
    ["UPDATED_DESC", "Zuletzt geändert"],
    ["UPDATED_ASC", "Älteste Änderung"],
    ["NAME_ASC", "Name A–Z"],
    ["NAME_DESC", "Name Z–A"],
  ])}${selectFilter("Pro Seite", "limit", query.get("limit") ?? "10", [
    ["10", "10"],
    ["25", "25"],
    ["50", "50"],
  ])}<div class="filter-actions"><a class="button-quiet" href="/admin/discounts">Zurücksetzen</a><button type="submit">Anwenden</button></div></form></details>`;
};

const selectFilter = (
  label: string,
  name: string,
  selected: string,
  options: readonly (readonly [string, string])[],
): string =>
  `<label>${escapeHtml(label)}<select name="${escapeHtml(name)}">${options.map(([value, text]) => `<option value="${escapeHtml(value)}"${selected === value ? " selected" : ""}>${escapeHtml(text)}</option>`).join("")}</select></label>`;

const promotionPagination = (
  result: PromotionOverview,
  query: URLSearchParams,
): string => {
  const pages = Math.max(1, Math.ceil(result.totalCount / result.limit));
  if (pages <= 1) return "";
  const link = (page: number, label: string): string => {
    const next = new URLSearchParams(query);
    next.set("page", String(page));
    return `<a class="button-quiet" href="/admin/discounts?${escapeHtml(next.toString())}">${label}</a>`;
  };
  return `<nav class="pagination" aria-label="Kampagnenseiten">${result.page > 1 ? link(result.page - 1, "Zurück") : ""}<span>Seite ${result.page} von ${pages}</span>${result.page < pages ? link(result.page + 1, "Weiter") : ""}</nav>`;
};

const promotionCreateContent = (
  csrf: string,
  operationId: string,
  error?: string,
  submitted?: PromotionFormState,
): string =>
  `${pageActionBar("Kampagne erstellen", "Eine codegebundene Rabattaktion als sicheren Entwurf anlegen.", '<a class="button-quiet" href="/admin/discounts">Abbrechen</a>')}<section class="content-section promotion-form-section">${error ? `<div id="promotion-form-error" class="form-error" role="alert">${escapeHtml(error)}</div>` : ""}<form class="admin-form promotion-form" method="post" action="/admin/discounts/new"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="operation_id" value="${escapeHtml(operationId)}">${promotionFields(submitted ?? emptyPromotionFormState(), false, error)}<div class="promotion-boundary"><strong>Sicherer Entwurf</strong><p>Das Anlegen aktiviert keine Kundenpreise. Die Kampagne wird zunächst als Entwurf gespeichert.</p></div><div class="form-actions"><a class="button-quiet" href="/admin/discounts">Abbrechen</a><button type="submit">Entwurf anlegen</button></div></form></section>`;

const promotionEditContent = (
  campaign: PromotionDetail,
  csrf: string,
  error?: string,
  submitted?: PromotionFormState,
): string =>
  `${pageActionBar("Kampagne bearbeiten", "Konfiguration für künftige Preis-Locks ändern.", `<a class="button-quiet" href="/admin/discounts/${encodeURIComponent(campaign.id)}">Abbrechen</a>`)}<section class="content-section promotion-form-section">${error ? `<div id="promotion-form-error" class="form-error" role="alert">${escapeHtml(error)}</div>` : ""}<form class="admin-form promotion-form" method="post" action="/admin/discounts/${encodeURIComponent(campaign.id)}/edit"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="expected_version" value="${campaign.recordVersion}">${promotionFields(submitted ?? promotionFormState(campaign), campaign.hasCommittedUsage, error)}${campaign.hasCommittedUsage ? '<div class="promotion-boundary"><strong>Historische Integrität</strong><p>Code und Rabattregel sind nach der ersten bestätigten Nutzung gesperrt. Stammdaten und künftige Gültigkeit bleiben kontrolliert änderbar.</p></div>' : ""}<div class="form-actions"><a class="button-quiet" href="/admin/discounts/${encodeURIComponent(campaign.id)}">Abbrechen</a><button type="submit">Änderungen speichern</button></div></form></section>`;

interface PromotionFormState {
  readonly name: string;
  readonly internalDescription: string;
  readonly code: string;
  readonly discountType: string;
  readonly discountValue: string;
  readonly minimumSubtotal: string;
  readonly productScope: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly usageMode: string;
  readonly usageLimit: string;
}

const emptyPromotionFormState = (): PromotionFormState => ({
  code: "",
  discountType: "PERCENTAGE",
  discountValue: "",
  endsAt: "",
  internalDescription: "",
  minimumSubtotal: "",
  name: "",
  productScope: "ALL_ELIGIBLE_PRODUCTS",
  startsAt: "",
  usageLimit: "",
  usageMode: "UNLIMITED",
});

const promotionFormState = (
  source: URLSearchParams | PromotionDetail,
): PromotionFormState => {
  if (source instanceof URLSearchParams)
    return {
      code: source.get("code") ?? "",
      discountType: source.get("discount_type") ?? "PERCENTAGE",
      discountValue: source.get("discount_value") ?? "",
      endsAt: source.get("ends_at") ?? "",
      internalDescription: source.get("internal_description") ?? "",
      minimumSubtotal: source.get("minimum_subtotal") ?? "",
      name: source.get("name") ?? "",
      productScope: source.get("product_scope") ?? "ALL_ELIGIBLE_PRODUCTS",
      startsAt: source.get("starts_at") ?? "",
      usageLimit: source.get("usage_limit") ?? "",
      usageMode: source.get("usage_mode") ?? "UNLIMITED",
    };
  return {
    code: source.code,
    discountType: source.discountType,
    discountValue:
      source.discountType === "PERCENTAGE"
        ? formatPercentage(source.discountValue)
        : formatMoneyInput(source.discountValue),
    endsAt: dateTimeInput(source.endsAt),
    internalDescription: source.internalDescription,
    minimumSubtotal:
      source.minimumSubtotalMinor === null
        ? ""
        : formatMoneyInput(source.minimumSubtotalMinor),
    name: source.name,
    productScope: source.productScope,
    startsAt: dateTimeInput(source.startsAt),
    usageLimit: source.usageLimit?.toString() ?? "",
    usageMode: source.usageLimit === null ? "UNLIMITED" : "LIMITED",
  };
};

const promotionFields = (
  state: PromotionFormState,
  immutableRule: boolean,
  error?: string,
): string => {
  const percentage = state.discountType !== "FIXED_AMOUNT";
  const described = error ? ' aria-describedby="promotion-form-error"' : "";
  const discountTypeField = immutableRule
    ? `<input type="hidden" name="discount_type" value="${escapeHtml(state.discountType)}"><select disabled aria-label="Rabattart (nach Nutzung unveränderlich)"><option selected>${percentage ? "Prozent" : "Fester Betrag"}</option></select>`
    : `<select name="discount_type"${described}><option value="PERCENTAGE"${percentage ? " selected" : ""}>Prozent</option><option value="FIXED_AMOUNT"${!percentage ? " selected" : ""}>Fester Betrag</option></select>`;
  return `<fieldset class="promotion-form-group"><legend>Kampagne</legend><div class="promotion-fields"><label class="field-wide">Name<input name="name" maxlength="120" required value="${escapeHtml(state.name)}"${described}></label><label class="field-wide">Interne Beschreibung<textarea name="internal_description" maxlength="500"${described}>${escapeHtml(state.internalDescription)}</textarea><small>Nur für Mitarbeitende sichtbar.</small></label></div></fieldset>
<fieldset class="promotion-form-group promotion-discount-group"><legend>Rabatt</legend><div class="promotion-fields"><label>Rabattart${discountTypeField}</label><label>Rabattwert<span class="input-with-unit"><input name="discount_value" inputmode="decimal" required value="${escapeHtml(state.discountValue)}"${immutableRule ? " readonly" : ""}${described}><span class="discount-unit discount-unit-percentage">%</span><span class="discount-unit discount-unit-fixed">EUR</span></span><small>Positiver Wert unter 100 % beziehungsweise in Euro.</small></label><label class="field-wide">Mindest-Zwischensumme (optional)<span class="input-with-unit"><input name="minimum_subtotal" inputmode="decimal" value="${escapeHtml(state.minimumSubtotal)}"${described}><span>EUR</span></span><small>Bezogen auf das einzelne berechtigte Produkt vor Rabatt.</small></label></div></fieldset>
<fieldset class="promotion-form-group"><legend>Aktionscode</legend><label>Code<input name="code" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,31}" required value="${escapeHtml(state.code)}" placeholder="z. B. SOMMER20"${immutableRule ? " readonly" : ""}${described}><small>3–32 Zeichen; Groß-/Kleinschreibung wird vereinheitlicht.</small></label></fieldset>
<fieldset class="promotion-form-group"><legend>Gültigkeit</legend><div class="promotion-fields"><label>Beginn (optional)<input type="datetime-local" name="starts_at" value="${escapeHtml(state.startsAt)}"${described}></label><label>Ende (optional)<input type="datetime-local" name="ends_at" value="${escapeHtml(state.endsAt)}"${described}></label><p class="field-wide form-helper">Ohne Beginn gilt die Kampagne nach Aktivierung sofort; ohne Ende bleibt sie zeitlich offen.</p></div></fieldset>
<fieldset class="promotion-form-group"><legend>Produktumfang</legend><label>Auswahl<select name="product_scope"${described}><option value="ALL_ELIGIBLE_PRODUCTS"${state.productScope !== "SELECTED_PRODUCTS" ? " selected" : ""}>Alle berechtigten Produkte</option><option value="SELECTED_PRODUCTS"${state.productScope === "SELECTED_PRODUCTS" ? " selected" : ""}>Ausgewählte Produkte</option></select><small>Bei „Ausgewählte Produkte“ erfolgt die Zuordnung nach dem Anlegen im Kampagnendetail.</small></label></fieldset>
<fieldset class="promotion-form-group promotion-usage-group"><legend>Nutzung</legend><div class="segmented-control"><label><input type="radio" name="usage_mode" value="UNLIMITED"${state.usageMode !== "LIMITED" ? " checked" : ""}> Unbegrenzt</label><label><input type="radio" name="usage_mode" value="LIMITED"${state.usageMode === "LIMITED" ? " checked" : ""}> Begrenzt</label></div><label class="usage-limit-field">Maximale Nutzungen<input name="usage_limit" inputmode="numeric" pattern="[1-9][0-9]{0,14}" value="${escapeHtml(state.usageLimit)}"${described}><small>Nur bei „Begrenzt“ erforderlich.</small></label></fieldset>`;
};

const promotionDetailContent = (
  campaign: PromotionDetail & { readonly productCsrf: string },
  productOptions: readonly PromotionProductOption[],
  productSearch: string,
  principal: AdminPrincipal,
  csrf: string,
  success: boolean,
): string => {
  const effective = effectivePromotionStatus(campaign, new Date());
  const canManage = hasAdminCapability(principal, "PROMOTION_MANAGE");
  const transitions =
    campaign.lifecycle === "ENABLED"
      ? ["DISABLED"]
      : campaign.lifecycle === "DRAFT" || campaign.lifecycle === "DISABLED"
        ? ["ENABLED", "ARCHIVED"]
        : [];
  const action =
    canManage && transitions.length > 0
      ? `<section class="content-section promotion-lifecycle"><div class="section-heading"><div><h2>Status ändern</h2><span>Jede Änderung erfordert eine bewusste Bestätigung</span></div></div><div class="promotion-lifecycle-actions">${transitions
          .map((value) => {
            const label =
              value === "ENABLED"
                ? "Aktivieren"
                : value === "DISABLED"
                  ? "Deaktivieren"
                  : "Archivieren";
            const consequence =
              value === "ENABLED"
                ? "Die Kampagne wird entsprechend ihrer Gültigkeit für neue Preisabfragen anwendbar."
                : value === "DISABLED"
                  ? "Neue Preisabfragen erhalten keinen Rabatt; vorhandene Preis-Locks und Nutzungshistorie bleiben erhalten."
                  : "Die Kampagne verschwindet aus der normalen Arbeitsansicht; Konfiguration und Historie bleiben erhalten.";
            return `<details><summary>${label}</summary><p>${consequence}</p><form method="post" action="/admin/discounts/${encodeURIComponent(campaign.id)}/lifecycle"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="expected_version" value="${campaign.recordVersion}"><input type="hidden" name="lifecycle" value="${value}"><button type="submit">${label} bestätigen</button></form></details>`;
          })
          .join("")}</div></section>`
      : "";
  const attention =
    campaign.usageLimit !== null &&
    campaign.consumedCount + campaign.reservedCount >= campaign.usageLimit
      ? "Nutzungslimit erreicht"
      : "Keiner erkannt";
  const headerActions = `<a class="button-quiet" href="/admin/discounts">Zurück zu Kampagnen</a>${canManage && campaign.lifecycle !== "ARCHIVED" ? `<a class="button" href="/admin/discounts/${encodeURIComponent(campaign.id)}/edit">Bearbeiten</a>` : ""}`;
  return `${pageActionBar("Kampagnendetail", "Regel, Gültigkeit und Nutzung nachvollziehen.", headerActions)}${success ? '<div class="notice notice-success"><strong>Kampagne gespeichert.</strong></div>' : ""}<section class="promotion-detail-identity"><span class="promotion-detail-media">${icon("tag")}</span><div><span class="eyebrow">Kampagne</span><h2>${escapeHtml(campaign.name)}</h2><p><code>${escapeHtml(campaign.code)}</code> · ID ${escapeHtml(campaign.id)}</p></div><span class="status status-${promotionStatusTone(effective)}">${promotionStatusLabel(effective)}</span></section><section class="state-strip"><div><span>Status</span><strong>${promotionStatusLabel(effective)}</strong></div><div><span>Handlungsbedarf</span><strong>${attention}</strong></div><div><span>Verbraucht</span><strong>${campaign.consumedCount.toString()}</strong></div><div><span>Reserviert</span><strong>${campaign.reservedCount.toString()}</strong></div></section><section class="detail-grid"><article><h2>Rabattregel</h2>${detailRow("Rabatt", promotionDiscountLabel(campaign))}${detailRow("Anwendung", "Code erforderlich")}${detailRow("Kombination", "Nicht kombinierbar")}${detailRow("Mindest-Zwischensumme", campaign.minimumSubtotalMinor === null ? "Keine" : formatMinor(campaign.minimumSubtotalMinor.toString(), campaign.currency))}</article><article><h2>Gültigkeit & Produktumfang</h2>${detailRow("Beginn", campaign.startsAt ? formatDate(campaign.startsAt) : "Sofort")}${detailRow("Ende", campaign.endsAt ? formatDate(campaign.endsAt) : "Ohne Enddatum")}${detailRow("Produktumfang", campaign.productScope === "ALL_ELIGIBLE_PRODUCTS" ? "Alle berechtigten Produkte" : promotionProductCount(campaign.productIds.length))}${detailRow("Nutzungslimit", campaign.usageLimit?.toString() ?? "Unbegrenzt")}</article></section>${campaign.internalDescription ? `<section class="content-section"><div class="section-heading"><h2>Interne Beschreibung</h2></div><p>${escapeHtml(campaign.internalDescription)}</p></section>` : ""}${campaign.productScope === "SELECTED_PRODUCTS" ? promotionProductPicker(campaign, productOptions, productSearch, principal) : ""}${action}${promotionUsageContent(campaign)}<section class="promotion-technical-notes"><h2>Technische Hinweise</h2><p>Gültige Preis-Locks behalten ihren Rabatt-Snapshot nach späteren Änderungen. Null-Euro-Bestellungen und Rabattkombinationen sind nicht unterstützt.</p></section>`;
};

const promotionProductPicker = (
  campaign: PromotionDetail & { readonly productCsrf: string },
  options: readonly PromotionProductOption[],
  search: string,
  principal: AdminPrincipal,
): string => {
  const canManage =
    hasAdminCapability(principal, "PROMOTION_MANAGE") &&
    campaign.lifecycle !== "ARCHIVED";
  const path = `/admin/discounts/${campaign.id}/products`;
  const csrf = campaign.productCsrf;
  const selected =
    campaign.productIds.length === 0
      ? emptyState(
          "Noch keine Produkte ausgewählt",
          "Vor der Aktivierung muss mindestens ein Produkt zugeordnet werden.",
        )
      : `<ul class="promotion-product-list">${campaign.selectedProducts.map((product) => `<li><span><strong>${escapeHtml(product.title)}</strong><small>${escapeHtml(product.platform)} · ${escapeHtml(product.id)} · ${product.active ? "Aktiv" : "Inaktiv"}</small></span>${canManage ? `<form method="post" action="${path}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="expected_version" value="${campaign.recordVersion}"><input type="hidden" name="product_id" value="${escapeHtml(product.id)}"><input type="hidden" name="action" value="remove"><button class="button-quiet" type="submit">Entfernen</button></form>` : ""}</li>`).join("")}</ul>`;
  const matches = !search
    ? ""
    : options.length === 0
      ? emptyState(
          "Keine Produkte gefunden",
          "Prüfen Sie Suchbegriff oder Produkt-ID.",
        )
      : `<ul class="promotion-product-results">${options.map((product) => `<li><span><strong>${escapeHtml(product.title)}</strong><small>${escapeHtml(product.platform)} · ${escapeHtml(product.id)} · ${product.active ? "Aktiv" : "Inaktiv"}</small></span>${canManage && !campaign.productIds.includes(product.id) ? `<form method="post" action="${path}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><input type="hidden" name="expected_version" value="${campaign.recordVersion}"><input type="hidden" name="product_id" value="${escapeHtml(product.id)}"><input type="hidden" name="action" value="add"><button type="submit">Hinzufügen</button></form>` : ""}</li>`).join("")}</ul>`;
  return `<section class="content-section promotion-products"><div class="section-heading"><div><h2>Ausgewählte Produkte</h2><span>Begrenzte serverseitige Suche, maximal 20 Treffer</span></div></div>${selected}${canManage ? `<form class="page-search" method="get" action="/admin/discounts/${campaign.id}"><label for="product-search">Produkt suchen</label><span class="search-field">${icon("search")}<input id="product-search" name="product_search" maxlength="120" value="${escapeHtml(search)}" placeholder="Titel oder Produkt-ID"></span><button class="button-quiet" type="submit">Suchen</button></form>${matches}` : ""}</section>`;
};

const promotionUsageContent = (campaign: PromotionDetail): string =>
  `<section class="content-section"><div class="section-heading"><div><h2>Nutzung & Verlauf</h2><span>Maximal 10 bestätigte Einlösungen, ohne Kunden-PII</span></div></div>${campaign.recentUsage.length === 0 ? emptyState("Noch keine bestätigte Nutzung", "Reservierungen werden hier nicht als abgeschlossene Einlösung dargestellt.") : `<div class="table-wrap"><table class="operations-table"><thead><tr><th>Bestellung</th><th>Rabatt</th><th>Endbetrag</th><th>Bestätigt</th></tr></thead><tbody>${campaign.recentUsage.map((usage) => `<tr><td data-label="Bestellung"><span class="cell-stack"><a href="/admin/orders/${encodeURIComponent(usage.orderId)}">${escapeHtml(usage.operatorReference)}</a><small>ID ${escapeHtml(usage.orderId)}</small></span></td><td data-label="Rabatt">${escapeHtml(formatMinor(usage.discountAmountMinor.toString(), usage.currency))}</td><td data-label="Endbetrag">${escapeHtml(formatMinor(usage.finalAmountMinor.toString(), usage.currency))}</td><td data-label="Bestätigt">${escapeHtml(formatDate(usage.consumedAt))}</td></tr>`).join("")}</tbody></table></div>`}<div class="promotion-meta">${detailRow("Version", String(campaign.recordVersion))}${detailRow("Erstellt", formatDate(campaign.createdAt))}${detailRow("Aktualisiert", formatDate(campaign.updatedAt))}</div></section>`;

const promotionProductCount = (count: number): string =>
  count === 1 ? "1 Produkt" : `${count} Produkte`;

const promotionDiscountLabel = (
  campaign: Pick<
    PromotionDetail,
    "discountType" | "discountValue" | "currency"
  >,
): string =>
  campaign.discountType === "PERCENTAGE"
    ? `${formatPercentage(campaign.discountValue)} %`
    : formatMinor(campaign.discountValue.toString(), campaign.currency);
const formatPercentage = (basisPoints: bigint): string =>
  `${basisPoints / 100n}${basisPoints % 100n === 0n ? "" : `,${(basisPoints % 100n).toString().padStart(2, "0").replace(/0$/u, "")}`}`;
const formatMoneyInput = (minor: bigint): string =>
  `${minor / 100n},${(minor % 100n).toString().padStart(2, "0")}`;
const dateTimeInput = (value: Date | null): string =>
  value ? escapeHtml(value.toISOString().slice(0, 16)) : "";
const promotionStatusLabel = (status: PromotionEffectiveStatus): string =>
  ({
    ACTIVE: "Aktiv",
    ARCHIVED: "Archiviert",
    DISABLED: "Deaktiviert",
    DRAFT: "Entwurf",
    EXPIRED: "Abgelaufen",
    PLANNED: "Geplant",
  })[status];
const promotionStatusTone = (status: PromotionEffectiveStatus): string =>
  ({
    ACTIVE: "active",
    ARCHIVED: "neutral",
    DISABLED: "disabled",
    DRAFT: "info",
    EXPIRED: "neutral",
    PLANNED: "warning",
  })[status];

const supportListContent = (
  result: AdminOperationsListResult<AdminSupportCaseSummary>,
  query: URLSearchParams,
  canManage: boolean,
): string =>
  `${listActionBar("Support", "Supportanfragen, Prioritäten und Kundenkommunikation sicher bearbeiten.", "/admin/support", query, "Fall-, Bestell-ID oder Kunden-E-Mail", canManage ? "Ticket erstellen" : "", canManage ? "/admin/support/new" : undefined)}<section class="metric-grid" aria-label="Supportkennzahlen">${metric("Supportfälle", result.items.length, { iconName: "headset", detail: "Aktuelle Ergebnisse" })}${metric("Offen", result.items.filter((item) => item.status === "OPEN").length, { iconName: "file", detail: "In dieser Auswahl" })}${metric("In Bearbeitung", result.items.filter((item) => item.status === "IN_PROGRESS").length, { iconName: "clock", detail: "In dieser Auswahl" })}${metric("Hohe Priorität", result.items.filter((item) => item.priority === "HIGH" || item.priority === "URGENT").length, { iconName: "alert", detail: "Hoch oder dringend" })}</section><details class="filter-panel" id="list-filter"${query.has("status") ? " open" : ""}><summary>Detailfilter</summary>${operationalFilter("/admin/support", query, "Fall-, Bestell-ID oder Kunden-E-Mail", ["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "WAITING_FOR_INTERNAL", "RESOLVED", "CLOSED"])}</details><section class="content-section operations-section flush"><div class="section-heading"><h2>Supportfälle</h2><span>${result.items.length} Einträge</span></div>${result.items.length === 0 ? emptyState("Keine Supportfälle gefunden", "Es liegen für diese Auswahl keine Supportfälle vor.") : `<div class="table-wrap"><table class="operations-table"><thead><tr><th>Fall</th><th>Kunde</th><th>Bestellung</th><th>Kategorie</th><th>Priorität</th><th>Status</th><th>Aktualisiert</th></tr></thead><tbody>${result.items.map((item) => `<tr><td data-label="Fall" class="table-reference"><a href="/admin/support/${encodeURIComponent(item.caseId)}">${escapeHtml(item.caseId)}</a></td><td data-label="Kunde">${escapeHtml(item.customerEmail ?? "Nicht verfügbar")}</td><td data-label="Bestellung">${escapeHtml(item.orderId ?? "Nicht zugeordnet")}</td><td data-label="Kategorie">${escapeHtml(operationalLabel(item.category))}</td><td data-label="Priorität"><span class="status status-${item.priority.toLowerCase()}">${escapeHtml(operationalLabel(item.priority))}</span></td><td data-label="Status"><span class="status status-${item.status.toLowerCase()}">${escapeHtml(operationalLabel(item.status))}</span></td><td data-label="Aktualisiert">${escapeHtml(formatDate(item.updatedAt))}</td></tr>`).join("")}</tbody></table></div>`}${operationalPagination(result, query, "/admin/support")}</section>`;

const supportCreateContent = (
  csrf: string,
  values: URLSearchParams,
  error?: string,
): string => {
  const categories: readonly SupportCaseCategory[] = [
    "ACCOUNT_PROBLEM",
    "ACTIVATION_PROBLEM",
    "INVOICE_PROBLEM",
    "KEY_NOT_AVAILABLE",
    "KEY_REVEAL_PROBLEM",
    "ORDER_STATUS",
    "PAYMENT_PROBLEM",
    "REFUND_REQUEST",
    "SUPPLIER_PROBLEM",
    "SUSPECTED_DUPLICATE_ORDER",
    "OTHER",
  ];
  const priorities: readonly SupportCasePriority[] = [
    "LOW",
    "NORMAL",
    "HIGH",
    "URGENT",
  ];
  const options = (items: readonly string[], selected: string) =>
    items
      .map(
        (item) =>
          `<option value="${item}"${item === selected ? " selected" : ""}>${escapeHtml(operationalLabel(item))}</option>`,
      )
      .join("");
  return `${pageActionBar("Ticket erstellen", "Internen Supportfall anlegen.", '<a class="button-quiet" href="/admin/support">Zurück zu Support</a>')}${error ? `<p class="notice notice-warning" role="alert">${escapeHtml(error)}</p>` : ""}<section class="content-section"><form class="staff-form" method="post" action="/admin/support/new"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><label>Kategorie<select name="category" required>${options(categories, values.get("category") ?? "OTHER")}</select></label><label>Priorität<select name="priority" required>${options(priorities, values.get("priority") ?? "NORMAL")}</select></label><label>Bestell-ID (optional)<input name="order_id" maxlength="36" value="${escapeHtml(values.get("order_id") ?? "")}"></label><label>Interne Erstnotiz<textarea name="message" maxlength="5000" required>${escapeHtml(values.get("message") ?? "")}</textarea></label><button type="submit">Ticket erstellen</button></form></section>`;
};

const supportDetailContent = (
  detail: AdminSupportCaseDetail,
  principal: AdminPrincipal,
  form: (action: "note" | "priority" | "status") => {
    readonly path: string;
    readonly csrf: string;
  },
): string => {
  const canManage = hasAdminCapability(principal, "SUPPORT_MANAGE");
  const current = detail.case;
  const transitions = supportTransitions[current.status] ?? [];
  return `${pageActionBar(`Supportfall ${current.id}`, "Kundenkommunikation, Zustand und interner Verlauf.", '<a class="button-quiet" href="/admin/support">Zurück zu Support</a>')}<section class="state-strip" aria-label="Supportfallzustand">${stateItem("Status", current.status)}${stateItem("Priorität", current.priority)}<div><span>Kategorie</span><strong>${escapeHtml(operationalLabel(current.category))}</strong></div><div><span>Quelle</span><strong>${escapeHtml(operationalLabel(current.source))}</strong></div></section><section class="detail-grid"><article><h2>Zuordnung</h2>${detailRow("Kurz-ID", current.id.slice(0, 13))}${detailRow("Kunde", current.customerId ?? "Nicht zugeordnet")}${detailRow("Bestellung", current.orderId ?? "Nicht zugeordnet")}${detailRow("Erstellt", formatDate(current.createdAt))}${detailRow("Aktualisiert", formatDate(current.updatedAt))}${detailRow("Version", String(current.recordVersion))}</article><article><h2>Abschluss</h2>${detailRow("Ergebnis", current.resolutionCode ? operationalLabel(current.resolutionCode) : "Nicht abgeschlossen")}${detailRow("Gelöst", current.resolvedAt ? formatDate(current.resolvedAt) : "Nein")}${detailRow("Geschlossen", current.closedAt ? formatDate(current.closedAt) : "Nein")}</article></section><section class="content-section"><div class="section-heading"><h2>Nachrichtenverlauf</h2><span>${detail.messages.length} Nachrichten</span></div>${detail.messages.length === 0 ? emptyState("Keine Nachrichten", "Dieser Supportfall enthält noch keine Nachrichten.") : `<ol class="message-list">${detail.messages.map((message) => `<li class="message-${message.visibility.toLowerCase()}"><header><strong>${escapeHtml(supportActorLabel(message.authorType))}</strong><span>${message.visibility === "INTERNAL" ? "Interne Notiz" : "Für Kunden sichtbar"} · ${escapeHtml(formatDate(message.createdAt))}</span></header><p>${escapeHtml(message.body)}</p></li>`).join("")}</ol>`}</section>${canManage ? supportManagementContent(current, transitions, form) : ""}<section class="content-section"><div class="section-heading"><h2>Aktivitätsverlauf</h2><span>${detail.events.length} Ereignisse</span></div>${
    detail.events.length === 0
      ? emptyState(
          "Keine Ereignisse",
          "Für diesen Fall liegt noch kein Verlauf vor.",
        )
      : `<ol class="timeline">${detail.events
          .map((event) =>
            supportActivityItem(
              event,
              detail.operators?.find(
                (operator) => operator.adminId === event.actorReference,
              ),
            ),
          )
          .join("")}</ol>`
  }</section>`;
};

const supportManagementContent = (
  current: OperatorSupportCaseDetail["case"],
  transitions: readonly SupportCaseStatus[],
  form: (action: "note" | "priority" | "status") => {
    readonly path: string;
    readonly csrf: string;
  },
): string => {
  const note = form("note");
  const priority = form("priority");
  const status = form("status");
  return `<section class="content-section"><div class="section-heading"><h2>Fall bearbeiten</h2><span>Jede Änderung wird protokolliert</span></div><div class="support-actions"><form method="post" action="${escapeHtml(note.path)}"><input type="hidden" name="csrf" value="${escapeHtml(note.csrf)}"><label>Nachricht<textarea name="message" maxlength="5000" required></textarea></label><label>Sichtbarkeit<select name="visibility"><option value="CUSTOMER_VISIBLE">Für Kunden sichtbar</option><option value="INTERNAL">Interne Notiz</option></select></label><button type="submit">Nachricht hinzufügen</button></form><form method="post" action="${escapeHtml(priority.path)}"><input type="hidden" name="csrf" value="${escapeHtml(priority.csrf)}"><input type="hidden" name="expected_version" value="${current.recordVersion}"><label>Priorität<select name="priority">${["LOW", "NORMAL", "HIGH", "URGENT"].map((value) => `<option value="${value}"${current.priority === value ? " selected" : ""}>${escapeHtml(operationalLabel(value))}</option>`).join("")}</select></label><button class="button-secondary" type="submit">Priorität speichern</button></form>${transitions.length === 0 ? '<p class="muted">Der geschlossene Fall kann nicht weiter verändert werden.</p>' : `<form method="post" action="${escapeHtml(status.path)}"><input type="hidden" name="csrf" value="${escapeHtml(status.csrf)}"><input type="hidden" name="expected_version" value="${current.recordVersion}"><label>Nächster Status<select name="next_status">${transitions.map((value) => `<option value="${value}">${escapeHtml(operationalLabel(value))}</option>`).join("")}</select></label><label>Abschlussgrund<select name="resolution_code"><option value="">Nicht erforderlich</option>${supportResolutionCodes.map((value) => `<option value="${value}">${escapeHtml(operationalLabel(value))}</option>`).join("")}</select></label><button class="button-secondary" type="submit">Status ändern</button></form>`}</div></section>`;
};

const supportTransitions: Readonly<
  Record<SupportCaseStatus, readonly SupportCaseStatus[]>
> = {
  CLOSED: [],
  IN_PROGRESS: [
    "WAITING_FOR_CUSTOMER",
    "WAITING_FOR_INTERNAL",
    "RESOLVED",
    "CLOSED",
  ],
  OPEN: [
    "IN_PROGRESS",
    "WAITING_FOR_CUSTOMER",
    "WAITING_FOR_INTERNAL",
    "RESOLVED",
    "CLOSED",
  ],
  RESOLVED: ["CLOSED"],
  WAITING_FOR_CUSTOMER: ["IN_PROGRESS", "RESOLVED", "CLOSED"],
  WAITING_FOR_INTERNAL: [
    "IN_PROGRESS",
    "WAITING_FOR_CUSTOMER",
    "RESOLVED",
    "CLOSED",
  ],
};

const supportResolutionCodes: readonly SupportCaseResolutionCode[] = [
  "CUSTOMER_ACTION_REQUIRED",
  "DUPLICATE_REQUEST",
  "INFORMATION_PROVIDED",
  "NO_PLATFORM_ERROR_FOUND",
  "ORDER_COMPLETED",
  "REFUND_REFERRED",
  "SUPPLIER_REVIEW_REQUIRED",
];

const fraudNoVisibleReasons = "Keine anzeigbaren Prüfgründe";

const fraudListContent = (
  result: AdminOperationsListResult<AdminFraudReviewSummary> & {
    readonly metrics: AdminFraudReviewMetrics;
    readonly trend: readonly AdminFraudReviewDay[];
  },
  query: URLSearchParams,
  canViewOrder: boolean,
): string => {
  const path = "/admin/fraud";
  const search = query.get("search") ?? "";
  const status = query.get("status") ?? "";
  const panelOpen =
    query.get("panel") === "filters" || (!!status && !query.has("panel"));
  const filterQuery = new URLSearchParams(query);
  filterQuery.set("panel", panelOpen ? "closed" : "filters");
  const actions = `<form class="page-search fraud-search" method="get" action="${path}"><label for="fraud-search">Betrugsprüfung durchsuchen</label>${status ? `<input type="hidden" name="status" value="${escapeHtml(status)}">` : ""}<span class="search-field">${icon("search")}<input type="search" id="fraud-search" name="search" maxlength="254" placeholder="Prüfungs-ID oder Bestellnummer" value="${escapeHtml(search)}"></span><button class="button-quiet" type="submit">Suchen</button></form><a class="button-quiet filter-trigger${status ? " is-active" : ""}" href="${path}?${escapeHtml(filterQuery.toString())}#list-filter" aria-controls="list-filter" aria-expanded="${panelOpen}">${icon("filter")} Filter${status ? " <span>aktiv</span>" : ""}</a>`;
  const quickFilter = (targetStatus?: string): string => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (targetStatus) {
      params.set("status", targetStatus);
      params.set("panel", "closed");
    }
    return params.size ? `${path}?${params}` : path;
  };
  const statuses = ["OPEN", "APPROVED", "REJECTED", "CANCELLED"];
  const filters = `<details class="filter-panel fraud-filter-panel" id="list-filter"${panelOpen ? " open" : ""}><summary>${icon("filter")} Detailfilter</summary><form class="filter-bar compact-filter" action="${path}" method="get">${search ? `<input type="hidden" name="search" value="${escapeHtml(search)}">` : ""}<label>Status<select name="status"><option value="">Alle Status</option>${statuses.map((value) => `<option value="${value}"${status === value ? " selected" : ""}>${escapeHtml(operationalLabel(value))}</option>`).join("")}</select></label><button type="submit">Filtern</button><a class="reset-link" href="${path}">Filter zurücksetzen</a></form></details>`;
  const rows = result.items.length
    ? result.items
        .map(
          (item) =>
            `<tr><td data-label="Prüfung" class="table-reference"><a href="${path}/${encodeURIComponent(item.reviewId)}">${escapeHtml(item.reviewId)}</a></td><td data-label="Bestellung">${fraudOrderReference(item.orderId, item.orderReference, canViewOrder)}</td><td data-label="Status"><span class="status status-${escapeHtml(item.status.toLowerCase())}">${escapeHtml(operationalLabel(item.status))}</span></td><td data-label="Gründe">${escapeHtml(adminFraudReasonLabels(item.reasonCodes).join(", ") || fraudNoVisibleReasons)}</td><td data-label="Geöffnet">${escapeHtml(formatDate(item.openedAt))}</td><td data-label="Abgeschlossen">${item.resolvedAt ? escapeHtml(formatDate(item.resolvedAt)) : "Offen"}</td></tr>`,
        )
        .join("")
    : `<tr class="fraud-empty-row"><td colspan="6"><div class="fraud-empty-state">${icon("shield")}<div><strong>${search || status ? "Keine passenden Prüfungen" : "Aktuell liegen keine manuellen Prüfungen vor."}</strong>${search || status ? `<p><a href="${path}">Filter zurücksetzen</a></p>` : ""}</div></div></td></tr>`;
  return `<div class="fraud-workspace">${pageActionBar("Betrugsprüfung", "Manuelle Risikoprüfungen und ihre Entscheidungen im Überblick.", actions)}<section class="metric-grid fraud-metrics" aria-label="Risikokennzahlen">${metric("Prüfungen", result.metrics.total, { iconName: "shield", detail: "Gesamtbestand", href: quickFilter(), selected: !status })}${metric("Offen", result.metrics.open, { iconName: "clock", detail: "Gesamtbestand", href: quickFilter("OPEN"), selected: status === "OPEN" })}${metric("Freigegeben", result.metrics.approved, { iconName: "check", detail: "Gesamtbestand", href: quickFilter("APPROVED"), selected: status === "APPROVED" })}${metric("Abgelehnt", result.metrics.rejected, { iconName: "failure", detail: "Gesamtbestand", href: quickFilter("REJECTED"), selected: status === "REJECTED" })}</section>${filters}<p class="fraud-review-notice">${icon("shield")}<span>Offene Prüfungen blockieren Beschaffung und Produktschlüsselzugriff.</span></p><section class="content-section operations-section flush"><div class="section-heading"><h2>Manuelle Prüfungen</h2><span>${result.items.length} auf dieser Seite</span></div><div class="table-wrap"><table class="operations-table fraud-table"><thead><tr><th scope="col">Prüfung</th><th scope="col">Bestellung</th><th scope="col">Status</th><th scope="col">Gründe</th><th scope="col">Geöffnet</th><th scope="col">Abgeschlossen</th></tr></thead><tbody>${rows}</tbody></table></div>${operationalPagination(result, query, path)}</section>${fraudStatisticsContent(result.metrics)}${fraudTrendContent(result.trend)}</div>`;
};

const fraudTrendContent = (days: readonly AdminFraudReviewDay[]): string => {
  const first = days[0]?.date;
  const last = days.at(-1)?.date;
  const label = (day: string): string =>
    formatDateOnly(new Date(`${day}T12:00:00Z`));
  const range =
    first && last
      ? `${label(first)} bis ${label(last)}`
      : "Letzte 14 Kalendertage";
  const rows = days
    .map(
      (day) =>
        `<tr><th scope="row"><time datetime="${escapeHtml(day.date)}">${escapeHtml(label(day.date))}</time></th><td>${day.opened.toLocaleString("de-DE")}</td><td>${day.approved.toLocaleString("de-DE")}</td><td>${day.rejected.toLocaleString("de-DE")}</td></tr>`,
    )
    .join("");
  return `<section class="content-section" aria-labelledby="fraud-trend-title"><div class="section-heading"><h2 id="fraud-trend-title">Prüfverlauf</h2></div><p class="muted" id="fraud-trend-period">${escapeHtml(range)} · Berliner Zeit · heute bis jetzt</p>${days.some((day) => day.opened || day.approved || day.rejected) ? `<div class="table-wrap"><table class="fraud-trend-table" aria-labelledby="fraud-trend-title" aria-describedby="fraud-trend-period"><thead><tr><th scope="col">Datum</th><th scope="col">Neu</th><th scope="col">Freigaben</th><th scope="col">Ablehnungen</th></tr></thead><tbody>${rows}</tbody></table></div>` : "<p>Keine neuen Prüfungen, Freigaben oder Ablehnungen im Zeitraum.</p>"}</section>`;
};

const fraudStatisticsContent = (metrics: AdminFraudReviewMetrics): string => {
  const count = (value: number) => value.toLocaleString("de-DE");
  const average =
    metrics.averageDecisionSeconds === null
      ? "Keine auswertbaren Entscheidungen"
      : formatFraudDuration(metrics.averageDecisionSeconds * 1_000);
  const oldest = metrics.oldestOpenAt
    ? formatDate(metrics.oldestOpenAt)
    : "Keine offenen Prüfungen";
  return `<section class="content-section" aria-labelledby="fraud-statistics-title"><div class="section-heading"><h2 id="fraud-statistics-title">Prüfstatistik</h2><span>Gesamtbestand</span></div><div class="detail-grid"><div><h3>Statusverteilung</h3>${detailRow("Offen", count(metrics.open))}${detailRow("Freigegeben", count(metrics.approved))}${detailRow("Abgelehnt", count(metrics.rejected))}${detailRow(operationalLabel("CANCELLED"), count(metrics.cancelled))}</div><div><h3>Prüfzeiten</h3>${detailRow("Ältester offener Fall seit", oldest)}${detailRow("Ø Entscheidungszeit", average)}${detailRow("Ausgewertete Freigaben und Ablehnungen", count(metrics.decisionSampleSize))}</div></div></section>`;
};

const fraudOrderReference = (
  orderId: string,
  reference: string,
  canViewOrder: boolean,
): string =>
  canViewOrder
    ? `<a href="/admin/orders/${encodeURIComponent(orderId)}">${escapeHtml(reference)}</a>`
    : escapeHtml(reference);

const formatFraudDuration = (elapsed: number): string => {
  if (!Number.isFinite(elapsed) || elapsed < 0) return "Nicht verfügbar";
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes === 0) return "Unter 1 Min.";
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor(minutes / 60) % 24;
  const remainder = minutes % 60;
  if (days) return hours ? `${days} T. ${hours} Std.` : `${days} T.`;
  if (hours)
    return remainder ? `${hours} Std. ${remainder} Min.` : `${hours} Std.`;
  return `${minutes} Min.`;
};

const fraudDecisionForm = (path: string, csrf: string): string =>
  `<section class="content-section"><div class="section-heading"><h2>Risikoentscheidung</h2><span>Synthetisches Staging</span></div><form class="fraud-decision-form" method="post" action="${escapeHtml(path)}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><label>Entscheidung<select name="resolution" required><option value="">Bitte auswählen</option><option value="APPROVE">Freigeben</option><option value="REJECT">Ablehnen</option></select></label><p class="muted">Die Entscheidung ändert weder Zahlung noch Auslieferung.</p><label class="fraud-decision-confirm"><input type="checkbox" name="confirm" value="CONFIRM_FRAUD_DECISION" required> Ich bestätige die gewählte Risikoentscheidung.</label><button type="submit">Entscheidung speichern</button></form></section>`;

const fraudDetailContent = (
  { review, history }: AdminFraudReviewDetail,
  order: AdminOrderSummary | null,
  canViewOrder: boolean,
  decisionForm: string,
): string => {
  const reasons = adminFraudReasonLabels(review.reasonCodes);
  const endMs =
    review.status === "OPEN" ? Date.now() : review.resolvedAt?.getTime();
  const duration = formatFraudDuration(
    (endMs ?? Number.NaN) - review.openedAt.getTime(),
  );
  const orderContext = order
    ? `<dl><dt>Bestellnummer</dt><dd><a href="/admin/orders/${encodeURIComponent(order.orderId)}">${escapeHtml(order.operatorReference)}</a></dd></dl>${detailRow("Produkt", order.productTitle)}${detailRow("Menge", String(order.quantity))}${detailRow("Betrag", formatMinor(order.amountMinor, order.currency))}${detailRow("Zahlung", adminStatusLabel(order.paymentStatus))}${detailRow("Bestellstatus", adminStatusLabel(order.status))}${detailRow("Kontakt-E-Mail", order.customerEmail ?? "Nicht verfügbar")}`
    : `${detailRow("Bestellnummer", review.orderReference)}${canViewOrder ? "<p>Bestelldaten sind nicht verfügbar.</p>" : ""}`;
  return `${pageActionBar("Betrugsprüfung im Detail", "", '<a class="button-quiet" href="/admin/fraud">Zurück zu den Prüfungen</a>')}<section class="state-strip fraud-detail-state" aria-label="Prüfstatus">${stateItem("Prüfstatus", review.status)}<div><span>Geöffnet</span><strong>${escapeHtml(formatDate(review.openedAt))}</strong><small>${review.status === "OPEN" ? "Wartezeit" : "Prüfdauer"}: ${escapeHtml(duration)}</small></div><div><span>Abgeschlossen</span><strong>${review.resolvedAt ? escapeHtml(formatDate(review.resolvedAt)) : "Noch nicht abgeschlossen"}</strong></div></section>${review.status === "OPEN" ? `<p class="fraud-review-notice">${icon("shield")}<span>Die offene Prüfung blockiert Beschaffung und Produktschlüsselzugriff.</span></p>` : ""}<section class="detail-grid"><article><h2>Prüffall</h2>${detailRow("Prüfungs-ID", review.reviewId)}<h3>Prüfgründe</h3>${reasons.length ? `<ul>${reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>` : `<p>${fraudNoVisibleReasons}</p>`}</article><article><h2>Bestellung</h2>${orderContext}</article></section>${decisionForm}<section class="content-section" aria-labelledby="fraud-history-title"><div class="section-heading"><h2 id="fraud-history-title">Weitere abgeschlossene Prüfungen</h2>${history.length ? "<span>Bis zu 10 Fälle</span>" : ""}</div>${history.length ? `<ol class="timeline">${history.map((entry) => `<li><strong>${escapeHtml(operationalLabel(entry.status))}</strong><span>${escapeHtml(formatDate(entry.resolvedAt))} · <a href="/admin/fraud/${encodeURIComponent(entry.reviewId)}" aria-label="Prüffall ${escapeHtml(entry.reviewId)} öffnen">${escapeHtml(shortIdentifier(entry.reviewId))}</a></span></li>`).join("")}</ol>` : "<p>Für diese Bestellung sind keine weiteren abgeschlossenen Prüfungen verfügbar.</p>"}</section>`;
};

const financeWorkspaceContent = (
  workspace: AdminFinanceWorkspace,
  canViewOrder: boolean,
): string => {
  const { totals: rows, period, activity, previousTotals } = workspace;
  const cards = (row?: AdminFinanceCurrencySummary): string => {
    const label = (name: string) => (row ? `${name} (${row.currency})` : name);
    return [
      metric(
        label("Erfasstes Zahlungsvolumen"),
        row
          ? formatMinor(row.capturedAmountMinor, row.currency)
          : "Nicht verfügbar",
        { iconName: "euro", detail: "Vor Abzug von Erstattungen" },
      ),
      metric(
        label("Erfasste Zahlungen"),
        row ? formatCount(row.capturedOrders) : "Nicht verfügbar",
        { iconName: "check", detail: "Bestellungen mit erfasster Zahlung" },
      ),
      metric(
        label("Vollständig erstattetes Volumen"),
        row
          ? formatMinor(row.refundedAmountMinor, row.currency)
          : "Nicht verfügbar",
        {
          iconName: "refresh",
          detail: "Bestellwert vollständig erstatteter Vorgänge",
        },
      ),
      metric(
        label("Vollständig erstattete Bestellungen"),
        row ? formatCount(row.refundedOrders) : "Nicht verfügbar",
        {
          iconName: "file",
          detail: "Bestellungen mit vollständiger Erstattung",
        },
      ),
    ].join("");
  };
  const kpis = rows.length
    ? rows
        .map(
          (row) =>
            `<section class="metric-grid finance-metrics" aria-label="Finanzkennzahlen (${escapeHtml(row.currency)})">${cards(row)}</section>`,
        )
        .join("")
    : `<section class="metric-grid finance-metrics" aria-label="Finanzkennzahlen">${cards()}</section>`;
  const paymentRows = rows
    .map(
      (row) =>
        `<tr><th scope="row">${escapeHtml(row.currency)}</th><td>${escapeHtml(formatMinor(row.capturedAmountMinor, row.currency))}</td><td>${formatCount(row.capturedOrders)}</td></tr>`,
    )
    .join("");
  const refunds = rows
    .map(
      (row) =>
        `<div class="finance-refund-group"><h3>${escapeHtml(row.currency)}</h3><dl><div><dt>Vollständig erstatteter Bestellwert</dt><dd>${escapeHtml(formatMinor(row.refundedAmountMinor, row.currency))}</dd></div><div><dt>Vollständig erstattete Bestellungen</dt><dd>${formatCount(row.refundedOrders)}</dd></div><div><dt>Teilweise erstattete Bestellungen (${escapeHtml(row.currency)})</dt><dd>${formatCount(row.partiallyRefundedOrders)}</dd></div></dl></div>`,
    )
    .join("");
  const heading = pageActionBar(
    "Finanzen",
    "Erfasste Zahlungen und Rückerstattungen im Überblick.",
    financePeriodControls(period),
  );
  const periodLabel = period.range
    ? financeRangeLabel(period.range)
    : "Gesamtbestand";
  const paymentTable = rows.length
    ? `<div class="table-wrap"><table class="finance-totals" aria-label="Erfasste Zahlungen nach Währung"><thead><tr><th scope="col">Währung</th><th scope="col">Erfasstes Volumen</th><th scope="col">Bestellungen</th></tr></thead><tbody>${paymentRows}</tbody></table></div>`
    : emptyState(
        "Keine Finanzdaten verfügbar",
        "Im ausgewählten Umfang liegen keine auswertbaren Zahlungen oder Erstattungen vor.",
      );
  const compared =
    period.previous && previousTotals.length
      ? `<section class="content-section finance-comparison"><div class="section-heading"><h2>Vorheriger Vergleichszeitraum</h2><span>${escapeHtml(financeRangeLabel(period.previous))}</span></div><div class="detail-grid"><div>${previousTotals.map((row) => detailRow(`Erfasstes Zahlungsvolumen (${row.currency})`, formatMinor(row.capturedAmountMinor, row.currency))).join("")}</div></div></section>`
      : "";
  const context = period.range
    ? "Berliner Kalendertage. Maßgeblich ist der erste gespeicherte KeyCore-Zustandswechsel je Bestellung und Ereignisart. Bestellungen ohne passenden Verlauf sind nicht im Zeitraum enthalten."
    : "Gesamtsicht ohne Datumsfilter. Das erfasste Zahlungsvolumen enthält auch Zahlungen aus später vollständig oder teilweise erstatteten Bestellungen.";
  return `<div class="finance-workspace">${heading}${kpis}<div class="finance-layout"><section class="content-section finance-payment-panel" aria-labelledby="finance-payment-title"><div class="section-heading"><h2 id="finance-payment-title">Zahlungsübersicht</h2><span>${escapeHtml(periodLabel)}</span></div>${paymentTable}<div class="finance-trend-placeholder"><h3>Zahlungsverlauf</h3>${financeTrend(workspace)}</div></section><section class="content-section finance-refund-panel" aria-labelledby="finance-refund-title"><div class="section-heading"><h2 id="finance-refund-title">Erstattungen</h2></div>${refunds || emptyState("Keine Daten verfügbar", "Es liegen keine auswertbaren Erstattungszustände vor.")}<p class="module-note">Autoritative Teil-Erstattungsbeträge liegen im Bestellmodell derzeit nicht vor und werden nicht geschätzt.</p></section></div>${activity ? financeRecent(activity, canViewOrder) : ""}${compared}<section class="content-section finance-basis"><div class="section-heading"><h2>Datengrundlage</h2><span>${escapeHtml(periodLabel)}</span></div><p>${context} Erstattungen, Kosten, Steuern und Marge werden nicht zum Netto-Umsatz verrechnet.</p></section></div>`;
};

const financeRangeLabel = (range: AdminFinanceDateRange): string =>
  `${formatDateOnly(new Date(`${range.from}T12:00:00Z`))} bis ${formatDateOnly(new Date(`${range.to}T12:00:00Z`))}`;

const financePeriodControls = ({
  period,
  range,
}: AdminFinanceWorkspace["period"]): string => {
  const presets = [
    ["all", "Gesamtbestand"],
    ["today", "Heute"],
    ["last7", "Letzte 7 Tage"],
    ["last30", "Letzte 30 Tage"],
    ["month", "Dieser Monat"],
    ["previous-month", "Letzter Monat"],
  ] as const;
  const exportUrl = range
    ? `/admin/finance/export?${new URLSearchParams({ period: "custom", ...range })}`
    : null;
  return `<form class="finance-period-form" method="get" action="/admin/finance"><label>Zeitraum<select name="period">${period === "custom" ? '<option value="custom" selected disabled>Eigener Zeitraum</option>' : ""}${presets.map(([value, name]) => `<option value="${value}"${period === value ? " selected" : ""}>${name}</option>`).join("")}</select></label><button class="button-quiet" type="submit">Anwenden</button></form><details class="finance-custom-period"${period === "custom" ? " open" : ""}><summary>${icon("calendar")} Eigener Zeitraum</summary><form method="get" action="/admin/finance"><input type="hidden" name="period" value="custom"><label>Von<input type="date" name="from" required value="${escapeHtml(range?.from ?? "")}"></label><label>Bis<input type="date" name="to" required value="${escapeHtml(range?.to ?? "")}"></label><button type="submit">Anwenden</button></form></details>${exportUrl ? `<a class="button-quiet icon-button-text" href="${escapeHtml(exportUrl)}">${icon("file")} CSV exportieren</a>` : ""}`;
};

const financeTrend = ({
  period,
  activity,
  totals,
}: AdminFinanceWorkspace): string => {
  if (!period.range || !activity)
    return honestChartState(
      "Für diese Ansicht ist noch kein zeitbezogener Zahlungsverlauf verfügbar.",
    );
  const days = adminFinanceDays(period.range);
  const charts = totals
    .filter((row) => row.capturedOrders > 0)
    .map((row) => {
      const values = new Map(
        activity.daily
          .filter((day) => day.currency === row.currency)
          .map((day) => [day.date, BigInt(day.capturedAmountMinor)]),
      );
      const points = days.map((date) => ({
        date,
        amount: values.get(date) ?? 0n,
      }));
      const peak = points.reduce(
        (max, point) => (point.amount > max ? point.amount : max),
        1n,
      );
      const xy = points.map((point, index) => ({
        x: points.length === 1 ? 300 : 14 + (572 * index) / (points.length - 1),
        y: 145 - Number((point.amount * 130_000n) / peak) / 1_000,
      }));
      const line = xy
        .map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`)
        .join(" ");
      const markers = xy
        .map(({ x, y }, i) =>
          points[i]?.amount
            ? `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="3"><title>${escapeHtml(points[i]?.date ?? "")}: ${escapeHtml(formatMinor(points[i]?.amount.toString() ?? "0", row.currency))}</title></circle>`
            : "",
        )
        .join("");
      const dataRows = points
        .map(
          (point) =>
            `<tr><th scope="row"><time datetime="${point.date}">${escapeHtml(formatDateOnly(new Date(`${point.date}T12:00:00Z`)))}</time></th><td>${escapeHtml(formatMinor(point.amount.toString(), row.currency))}</td></tr>`,
        )
        .join("");
      return `<figure class="finance-trend"><figcaption>${escapeHtml(row.currency)} · Tagesspitze ${escapeHtml(formatMinor(peak.toString(), row.currency))}</figcaption><svg viewBox="0 0 600 160" role="img" aria-label="Tagesverlauf des erfassten Zahlungsvolumens"><path class="finance-chart-grid" d="M14 15H586M14 80H586M14 145H586"/><polyline points="${line}"/>${markers}</svg><details><summary>Tageswerte (${escapeHtml(row.currency)})</summary><div class="table-wrap"><table class="finance-totals"><thead><tr><th scope="col">Datum</th><th scope="col">Erfasstes Volumen</th></tr></thead><tbody>${dataRows}</tbody></table></div></details></figure>`;
    });
  return (
    charts.join("") ||
    emptyState(
      "Keine erfassten Zahlungen im Zeitraum",
      "Erstattungen werden separat ausgewiesen.",
    )
  );
};

const financeRecent = (
  activity: NonNullable<AdminFinanceWorkspace["activity"]>,
  canViewOrder: boolean,
): string => {
  const labels = {
    CAPTURED: "Zahlung erfasst",
    REFUNDED: "Vollständig erstattet",
    PARTIALLY_REFUNDED: "Teilweise erstattet",
  } as const;
  const rows = activity.recent
    .map(
      (event) =>
        `<tr><td data-label="Datum">${escapeHtml(formatDate(event.occurredAt))}</td><td data-label="Bestellung">${canViewOrder ? `<a href="/admin/orders/${encodeURIComponent(event.orderId)}">${escapeHtml(event.orderReference)}</a>` : escapeHtml(event.orderReference)}</td><td data-label="Ereignis">${labels[event.kind]}</td><td data-label="Betrag">${event.amountMinor === null ? "Nicht verfügbar" : escapeHtml(formatMinor(event.amountMinor, event.currency))}</td></tr>`,
    )
    .join("");
  return `<section class="content-section operations-section flush"><div class="section-heading"><h2>Letzte finanzielle Ereignisse</h2><span>Bis zu 12 im Zeitraum</span></div>${rows ? `<div class="table-wrap"><table class="operations-table finance-events"><thead><tr><th scope="col">Datum</th><th scope="col">Bestellung</th><th scope="col">Ereignis</th><th scope="col">Betrag</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState("Keine finanziellen Ereignisse", "Im gewählten Zeitraum liegen keine bestätigten Zahlungs- oder Erstattungsereignisse vor.")}</section>`;
};

const financeCsv = (daily: readonly AdminFinanceDailySummary[]): string => {
  const csvCell = (value: string | number): string => {
    const cell = String(value);
    const safe =
      /^[\s]*[=+\-@]/u.test(cell) || /^[\t\r\n]/u.test(cell)
        ? `'${cell}`
        : cell;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const lines = [
    [
      "KeyCore-Ereignistag (Europe/Berlin)",
      "Währung",
      "Erfasstes Zahlungsvolumen (Minor Units)",
      "Erfasste Zahlungen",
      "Vollständig erstatteter Bestellwert (Minor Units)",
      "Vollständig erstattete Bestellungen",
      "Teilweise erstattete Bestellungen",
    ],
    ...daily.map((day) => [
      day.date,
      day.currency,
      day.capturedAmountMinor,
      day.capturedOrders,
      day.refundedAmountMinor,
      day.refundedOrders,
      day.partiallyRefundedOrders,
    ]),
  ];
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(";")).join("\r\n")}\r\n`;
};

const reportIcons = {
  orders: "cart",
  customers: "users",
  catalog: "package",
  suppliers: "truck",
  promotions: "tag",
  support: "headset",
  fraud: "shield",
  finance: "euro",
} as const satisfies Record<AdminReportArea, AdminIconName>;

const reportsUrl = (
  workspace: AdminReportsWorkspace,
  area: AdminReportsWorkspace["area"],
  metricId?: string,
  cursor?: string,
) => {
  const query = new URLSearchParams({
    area,
    period: "custom",
    ...workspace.range,
  });
  if (metricId) query.set("metric", metricId);
  if (cursor) query.set("cursor", cursor);
  return `/admin/reports?${query}${cursor ? "#report-records" : metricId ? "#report-kpi-detail" : ""}`;
};

const reportsContent = (
  workspace: AdminReportsWorkspace,
  view: ReportView,
  records: AdminReportRecords | null,
  principal: AdminPrincipal,
  paged: boolean,
): string => {
  const { area, availableAreas, previous, range, period } = workspace;
  const overview = area === "overview";
  const areas = ["overview", ...availableAreas] as const;
  const periodLabel = financeRangeLabel(range);
  const previousLabel = previous ? financeRangeLabel(previous) : null;
  const section = overview ? undefined : view[0];
  const selected = section?.drilldown ?? null;
  const selectionInput = selected
    ? `<input type="hidden" name="metric" value="${escapeHtml(selected.card.id)}">`
    : "";
  const dateInputs = `<label>Von<input type="date" name="from" min="2000-01-01" value="${range.from}" required></label><label>Bis<input type="date" name="to" min="2000-01-01" value="${range.to}" required></label>`;
  const presets = [
    ["today", "Heute"],
    ["last7", "7 Tage"],
    ["last30", "30 Tage"],
    ["month", "Dieser Monat"],
    ["previous-month", "Vormonat"],
  ] as const;
  const links = areas
    .map(
      (name) =>
        `<a href="${escapeHtml(reportsUrl(workspace, name))}"${name === area ? ' aria-current="page"' : ""}>${escapeHtml(reportAreaLabels[name])}</a>`,
    )
    .join("");
  const exportForm = view.length
    ? `<details class="reports-export"><summary class="button-quiet icon-button-text">${icon("file")} PDF exportieren</summary><form action="/admin/reports/export" method="get" class="reports-date-form"><input type="hidden" name="period" value="custom"><label>Bericht<select name="area">${areas.map((name) => `<option value="${name}"${name === area ? " selected" : ""}>${escapeHtml(name === "overview" ? "Alle verfügbaren Bereiche" : reportAreaLabels[name])}</option>`).join("")}</select></label>${dateInputs}<label class="reports-check"><input type="checkbox" name="detail" value="daily"> Tageswerte einschließen</label><button type="submit">${icon("file")} PDF herunterladen</button></form></details>`
    : "";
  const presetLinks = presets
    .map(([key, label]) => {
      const query = new URLSearchParams({ area, period: key });
      if (selected) query.set("metric", selected.card.id);
      return `<a href="/admin/reports?${escapeHtml(query.toString())}${selected ? "#report-kpi-detail" : ""}"${period === key ? ' aria-current="page"' : ""}>${label}</a>`;
    })
    .join("");
  const filters = `<section class="reports-filters" aria-label="Berichtszeitraum"><div class="reports-filter-line"><nav class="section-tabs reports-presets" aria-label="Zeitraum-Schnellauswahl">${presetLinks}</nav><form action="/admin/reports${selected ? "#report-kpi-detail" : ""}" method="get" class="reports-date-form"><input type="hidden" name="area" value="${area}"><input type="hidden" name="period" value="custom">${selectionInput}${dateInputs}<button type="submit">${icon("filter")} Anwenden</button></form></div><p class="reports-context"><strong>${escapeHtml(periodLabel)}</strong> · Berliner Zeit${previousLabel ? ` · Vorzeitraum: ${escapeHtml(previousLabel)}` : ""}</p>${exportForm}</section>`;
  const allCards = view.flatMap((section) =>
    (overview ? section.cards.slice(0, 1) : section.cards).map((card) =>
      metric(card.label, card.current, {
        iconName: reportIcons[section.area],
        ...(card.previous === null
          ? {}
          : { detail: `Vorzeitraum: ${card.previous}` }),
        href: reportsUrl(
          workspace,
          section.area,
          overview ? undefined : card.id,
        ),
        selected: selected?.card.id === card.id,
      }),
    ),
  );
  const groups = view.flatMap((section) =>
    overview
      ? section.area === "orders"
        ? section.groups.slice(0, 1)
        : section.area === "catalog"
          ? section.groups.slice(0, 2)
          : []
      : section.groups,
  );
  const trends = view.flatMap((section) =>
    overview
      ? section.area === "orders"
        ? section.trends
        : section.area === "finance"
          ? section.trends.filter((trend) =>
              trend.label.startsWith("Erfasstes Zahlungsvolumen"),
            )
          : []
      : section.trends,
  );
  const trendPanel = trends.length
    ? `<section class="content-section reports-time"><div class="section-heading"><h2>Zeitverlauf</h2><span>Tageswerte · Berliner Zeit</span></div><div class="reports-trends">${trends.map(reportTrend).join("")}</div></section>`
    : "";
  const details = view.length
    ? `<details class="reports-basis"${overview ? "" : " open"}><summary>Datengrundlage</summary><dl>${view.map((section) => `<dt>${escapeHtml(reportAreaLabels[section.area])}</dt><dd>${escapeHtml(section.basis)}</dd>`).join("")}</dl></details>`
    : "";
  const recordPanel = records
    ? reportRecordTable(records, principal, workspace, selected?.card.id, paged)
    : "";
  const content =
    selected && section
      ? `${reportMetricDetail(selected, periodLabel, previousLabel, reportsUrl(workspace, area))}${recordPanel}<div class="reports-overview">${reportGroupsForMetric(section, selected.card.kind).map(reportBreakdown).join("")}</div>`
      : `${recordPanel}${trendPanel}<div class="reports-overview">${groups.map(reportBreakdown).join("")}</div>`;
  return `${pageActionBar("Berichte & Statistiken", overview ? "Kennzahlen entlang des Bestell- und Betriebsprozesses" : reportAreaLabels[area])}<nav class="section-tabs reports-tabs" aria-label="Berichtsbereiche">${links}</nav>${filters}${allCards.length ? `<section id="report-kpis" class="metric-grid reports-metrics" aria-label="Berichtskennzahlen">${allCards.join("")}</section>${content}${details}` : emptyState("Keine freigegebenen Berichtsbereiche", "Für dieses Konto liegen keine Bereichsberechtigungen vor.")}`;
};

const reportRecordRoutes: Record<AdminReportArea, string> = {
  orders: "/admin/orders",
  customers: "/admin/customers",
  catalog: "/admin/catalog",
  suppliers: "/admin/suppliers",
  promotions: "/admin/discounts",
  support: "/admin/support",
  fraud: "/admin/fraud",
  finance: "/admin/finance",
};

const reportRecordTable = (
  result: AdminReportRecords,
  principal: AdminPrincipal,
  workspace: AdminReportsWorkspace,
  metricId: string | undefined,
  paged: boolean,
): string => {
  const base =
    result.linkArea &&
    hasAdminCapability(principal, adminReportAreas[result.linkArea])
      ? reportRecordRoutes[result.linkArea]
      : null;
  const firstUrl = reportsUrl(workspace, workspace.area, metricId).split(
    "#",
  )[0];
  const pagination =
    paged || result.nextCursorValue
      ? `<nav class="pagination" aria-label="Berichtsdatensätze blättern">${paged ? `<a class="button-quiet" href="${escapeHtml(`${firstUrl}#report-records`)}">Erste Seite</a>` : ""}${result.nextCursorValue ? `<a class="button-quiet" href="${escapeHtml(reportsUrl(workspace, workspace.area, metricId, result.nextCursorValue))}">Nächste Seite ${icon("arrow")}</a>` : ""}</nav>`
      : "";
  const columns = result.columns
    .map(({ label }) => `<th scope="col">${escapeHtml(label)}</th>`)
    .join("");
  const rows = result.records
    .map((row) => {
      const cells = result.columns
        .map(({ label, format }, index) => {
          const raw = row.values[index] ?? null;
          const value =
            raw === null
              ? "Nicht verfügbar"
              : format === "money" && row.currency
                ? formatMinor(raw, row.currency)
                : format === "status"
                  ? operationalLabel(raw)
                  : raw;
          const content =
            index === 0 && base && row.linkId
              ? `<a href="${base}/${encodeURIComponent(row.linkId)}">${escapeHtml(value)}</a>`
              : escapeHtml(value);
          return `<td data-label="${escapeHtml(label)}">${content}</td>`;
        })
        .join("");
      return `<tr>${cells}<td data-label="Zeitpunkt"><time datetime="${escapeHtml(row.date)}">${escapeHtml(formatDate(new Date(row.date)))}</time></td></tr>`;
    })
    .join("");
  const title =
    workspace.area === "orders" && (!metricId || metricId === "orders")
      ? "Bestellungen im Zeitraum"
      : workspace.area === "customers" && metricId === "registrations"
        ? "Neue Kundenkonten im Zeitraum"
        : "Zugehörige Datensätze";
  return `<section class="content-section reports-records" id="report-records" aria-labelledby="report-records-title"><div class="section-heading"><h2 id="report-records-title">${title}</h2><span>${formatCount(result.records.length)} auf dieser Seite</span></div>${rows ? `<div class="table-wrap"><table class="operations-table"><thead><tr>${columns}<th scope="col">Zeitpunkt</th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState("Keine passenden Datensätze", "Für diese Auswahl sind keine Einträge vorhanden.")}${pagination}</section>`;
};

const reportMetricDetail = (
  detail: NonNullable<ReportView[number]["drilldown"]>,
  periodLabel: string,
  previousLabel: string | null,
  returnUrl: string,
): string => {
  const { card, rows } = detail;
  const previous =
    previousLabel && card.previous !== null
      ? `<div><dt>Vorzeitraum · ${escapeHtml(previousLabel)}</dt><dd>${escapeHtml(card.previous)}</dd></div>`
      : "";
  const days = rows
    .map(
      ({ date, value }) =>
        `<tr><th scope="row"><time datetime="${date}">${formatDateOnly(new Date(`${date}T12:00:00Z`))}</time></th><td data-label="Wert">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  return `<section id="report-kpi-detail" class="content-section reports-drilldown" tabindex="-1" aria-labelledby="report-kpi-title"><div class="section-heading"><h2 id="report-kpi-title">${escapeHtml(card.label)}</h2><a href="${escapeHtml(returnUrl)}#report-kpis">Zur Bereichsübersicht</a></div><dl class="reports-drilldown-totals"><div><dt>${escapeHtml(periodLabel)}</dt><dd>${escapeHtml(card.current)}</dd></div>${previous}</dl><h3>Tageswerte</h3>${days ? `<div class="table-wrap"><table class="operations-table"><caption class="sr-only">Tage mit erfassten Vorgängen</caption><thead><tr><th scope="col">Datum</th><th scope="col">Wert</th></tr></thead><tbody>${days}</tbody></table></div>` : emptyState("Keine Tageswerte im Zeitraum", "Keine passenden Vorgänge.")}</section>`;
};

const reportBreakdown = (
  group: ReportView[number]["groups"][number],
): string => {
  const rows = group.rows
    .map(
      (row) =>
        `<tr><th scope="row">${escapeHtml(row.label)}</th><td data-label="Anzahl">${escapeHtml(row.count)}</td>${group.hasAmount ? `<td data-label="Rabatt">${escapeHtml(row.amount ?? "Nicht verfügbar")}</td>` : ""}</tr>`,
    )
    .join("");
  return `<section class="content-section reports-products"><div class="section-heading"><h2>${escapeHtml(group.label)}</h2>${group.rows.length === 12 ? "<span>Top 12 nach Anzahl je Währung</span>" : ""}</div>${rows ? `<div class="table-wrap"><table class="operations-table"><thead><tr><th scope="col">Gruppe</th><th scope="col">Anzahl</th>${group.hasAmount ? '<th scope="col">Rabatt</th>' : ""}</tr></thead><tbody>${rows}</tbody></table></div>` : emptyState("Keine Daten im Zeitraum", "Keine passenden Vorgänge.")}</section>`;
};

const reportTrend = (trend: ReportView[number]["trends"][number]): string => {
  const peak = trend.points.reduce(
    (max, point) => (point.quantity > max ? point.quantity : max),
    0n,
  );
  if (!peak)
    return `<figure class="reports-trend"><figcaption>${escapeHtml(trend.label)}</figcaption><p>Keine Aktivität im gewählten Zeitraum.</p></figure>`;
  const points = trend.points.map((point, index) => {
    const x =
      trend.points.length === 1
        ? 300
        : 15 + (570 * index) / (trend.points.length - 1);
    const y = 110 - Number((point.quantity * 94000n) / peak) / 1000;
    return { ...point, x: x.toFixed(2), y: y.toFixed(2) };
  });
  const markers = points
    .filter(({ quantity }) => quantity > 0n)
    .map(
      ({ x, y, date, value }) =>
        `<circle cx="${x}" cy="${y}" r="3"><title>${date}: ${escapeHtml(value)}</title></circle>`,
    )
    .join("");
  return `<figure class="reports-trend"><figcaption>${escapeHtml(trend.label)}</figcaption><svg viewBox="0 0 600 125" role="img" aria-label="${escapeHtml(trend.label)}: Tagesverlauf"><path class="finance-chart-grid" d="M15 16H585M15 63H585M15 110H585"/><polyline points="${points.map(({ x, y }) => `${x},${y}`).join(" ")}"/>${markers}</svg><div class="reports-chart-axis"><span>${points[0]?.date}</span><span>${points.at(-1)?.date}</span></div><details><summary>Tageswerte</summary><div class="reports-daily-values"><table><thead><tr><th scope="col">Datum</th><th scope="col">Wert</th></tr></thead><tbody>${points.map(({ date, value }) => `<tr><th scope="row"><time datetime="${date}">${date}</time></th><td>${escapeHtml(value)}</td></tr>`).join("")}</tbody></table></div></details></figure>`;
};

const notificationsContent = (
  notifications: readonly AdminNotificationItem[],
): string =>
  `<header class="page-heading"><p>Operative Hinweise</p><h1>Benachrichtigungen</h1></header><section class="content-section"><div class="section-heading"><h2>Aktueller Handlungsbedarf</h2><span>Aus echten offenen Zuständen</span></div>${notifications.length === 0 ? emptyState("Keine offenen Hinweise", "Für deine Berechtigungen liegen aktuell keine offenen Support-, Risiko- oder Betriebszustände vor.") : `<ol class="notification-list">${notifications.map((item) => `<li class="notification-${item.tone.toLowerCase()}"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(notificationDetail(item))}</span><small>${escapeHtml(formatDate(item.occurredAt))}</small></div><a href="${escapeHtml(item.href)}">Öffnen</a></li>`).join("")}</ol>`}</section><p class="page-note">Das Panel zeigt keine erfundene Ungelesen-Zahl. Hinweise verschwinden, sobald der zugrunde liegende operative Zustand abgeschlossen ist.</p>`;

const notificationDetail = (item: AdminNotificationItem): string =>
  item.category === "FRAUD"
    ? item.detail
    : item.detail.split(" · ").map(operationalLabel).join(" · ");

const controlPauseReasonLabels = {
  MAINTENANCE: "Wartung",
  INCIDENT_RESPONSE: "Störungsbehebung",
  SUPPLIER_INCIDENT: "Lieferantenstörung",
  SECURITY_INCIDENT: "Sicherheitsvorfall",
  MANUAL_OPERATIONS_PAUSE: "Manuelle Pause",
} as const satisfies Readonly<Record<OperationsControlReasonCode, string>>;
const isControlPauseReason = (
  reason: string,
): reason is OperationsControlReasonCode =>
  Object.hasOwn(controlPauseReasonLabels, reason);

const settingsTabs = {
  betrieb: "Betrieb",
  shop: "Shop",
  benachrichtigungen: "Benachrichtigungen",
  sicherheit: "Sicherheit",
  zahlungen: "Zahlungen",
  integrationen: "Integrationen",
} as const;
type SettingsTab = keyof typeof settingsTabs;
const isSettingsTab = (value: string): value is SettingsTab =>
  Object.hasOwn(settingsTabs, value);

const settingsContent = (
  controls: readonly AdminOperationsControlSummary[],
  tab: SettingsTab,
  principal: AdminPrincipal,
  canManage: boolean,
  form: (capability: AdminOperationsControlSummary["capability"]) => {
    readonly path: string;
    readonly csrf: string;
  },
): string => {
  const global = controls.find(
    (control) => control.capability === "GLOBAL_COMMERCE_MUTATIONS",
  );
  const storefront = controls.find(
    ({ capability }) => capability === "STOREFRONT_ACCESS",
  );
  const individual = controls.filter(
    (control) => control !== global && control !== storefront,
  );
  const mode = canManage ? "Versionsgeschützte Notfallsteuerung" : "Nur lesend";
  const nav = `<nav class="section-tabs settings-tabs" aria-label="Einstellungsbereiche">${Object.entries(
    settingsTabs,
  )
    .map(
      ([key, label]) =>
        `<a href="/admin/settings${key === "betrieb" ? "" : `?tab=${key}`}"${key === tab ? ' aria-current="page"' : ""}>${label}</a>`,
    )
    .join("")}</nav>`;
  const header = `${pageActionBar("Einstellungen", settingsTabs[tab])}${nav}`;
  const storefrontLabel =
    storefront?.state === "ENABLED"
      ? "Online"
      : storefront?.state === "PAUSED"
        ? "Wartungsmodus"
        : "Nicht verfügbar";
  if (tab !== "betrieb") {
    return (
      header +
      settingsTopic(
        tab,
        principal,
        storefrontLabel,
        individual,
        global?.state === "PAUSED",
      )
    );
  }
  const globalSection = global
    ? `<section class="content-section settings-global" aria-labelledby="settings-global-heading"><div><h2 id="settings-global-heading">Gesamtsteuerung</h2>${operationsStateBadge(global.state)}<dl class="settings-control-meta"><div><dt>Grund</dt><dd>${escapeHtml(controlPauseReasonLabel(global.reasonCode))}</dd></div><div><dt>Version</dt><dd>${global.recordVersion}</dd></div><div><dt>Aktualisiert</dt><dd>${controlTimestamp(global.updatedAt)}</dd></div></dl></div>${canManage ? controlForm(global, form(global.capability)) : ""}</section>`
    : `<section class="content-section settings-global" aria-labelledby="settings-global-heading"><div><h2 id="settings-global-heading">Gesamtsteuerung</h2>${emptyState("Gesamtzustand nicht verfügbar", "Die abhängigen Betriebsfunktionen sind nicht zur Ausführung freigegeben.")}</div></section>`;
  const rows = individual.map((item) => {
    const blocked = item.state === "ENABLED" && global?.state === "PAUSED";
    return `<tr><td data-label="Funktion"><strong>${escapeHtml(operationalLabel(item.capability))}</strong></td><td data-label="Status"><span class="cell-stack">${operationsStateBadge(item.state)}${blocked ? '<small class="settings-blocked">Durch Gesamtpause blockiert</small>' : ""}</span></td><td data-label="Grund">${escapeHtml(controlPauseReasonLabel(item.reasonCode))}</td><td data-label="Version">${item.recordVersion}</td><td data-label="Aktualisiert">${controlTimestamp(item.updatedAt)}</td>${canManage ? `<td data-label="Aktion">${controlForm(item, form(item.capability))}</td>` : ""}</tr>`;
  });
  const inventory = rows.length
    ? `<div class="table-wrap"><table class="operations-table settings-table"><thead><tr><th scope="col">Funktion</th><th scope="col">Status</th><th scope="col">Grund</th><th scope="col">Version</th><th scope="col">Aktualisiert</th>${canManage ? '<th scope="col">Aktion</th>' : ""}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`
    : emptyState(
        "Keine einzelnen Betriebssteuerungen verfügbar",
        "Für diesen Stand liegen keine einzelnen Steuerungen vor.",
      );
  const maintenance = `<section class="content-section settings-global settings-maintenance" id="settings-maintenance" aria-labelledby="settings-maintenance-heading"><div><h2 id="settings-maintenance-heading">Wartungsmodus der Website</h2><p><strong>${storefrontLabel}</strong></p><p class="muted">Im Wartungsmodus ersetzt eine Wartungsseite den öffentlichen Shop. Das Admin-Panel bleibt erreichbar.</p>${storefront ? `<p class="muted">Version ${storefront.recordVersion} · ${controlTimestamp(storefront.updatedAt)}</p>` : ""}</div>${storefront && canManage ? controlForm(storefront, form(storefront.capability)) : ""}</section>`;
  return `${header}<div class="settings-workspace">${globalSection}<section class="content-section settings-controls" aria-labelledby="settings-controls-heading"><div class="section-heading"><h2 id="settings-controls-heading">Betriebssteuerungen</h2><span>${mode}</span></div>${inventory}</section>${maintenance}</div>`;
};

const settingsTopic = (
  tab: Exclude<SettingsTab, "betrieb">,
  principal: AdminPrincipal,
  storefrontLabel: string,
  controls: readonly AdminOperationsControlSummary[],
  globallyPaused: boolean,
): string => {
  const state = (
    capability: AdminOperationsControlSummary["capability"],
  ): string => {
    const control = controls.find(
      (candidate) => candidate.capability === capability,
    );
    return !control
      ? "Nicht verfügbar"
      : control.state === "ENABLED" && globallyPaused
        ? "Durch Gesamtpause blockiert"
        : operationalLabel(control.state);
  };
  const link = (
    href: string,
    label: string,
    capability?: AdminCapability,
  ): string =>
    !capability || hasAdminCapability(principal, capability)
      ? `<a class="button-quiet" href="${href}">${label} ${icon("arrow")}</a>`
      : "";
  const topics = {
    shop: {
      title: "Shopbetrieb",
      rows:
        detailRow("Öffentliche Website", storefrontLabel) +
        detailRow("Neue Checkouts", state("CHECKOUT_CREATE")),
      links:
        link("/admin/settings#settings-maintenance", "Wartungsmodus") +
        link("/admin/catalog", "Produkte / Katalog", "CATALOG_VIEW") +
        link("/admin/discounts", "Rabatte &amp; Kampagnen", "PROMOTION_VIEW"),
    },
    benachrichtigungen: {
      title: "Hinweise und E-Mail",
      rows:
        detailRow("Operative Hinweise", "Nach Berechtigung") +
        detailRow("Staging-E-Mails", "Test-Postfach, kein externer Versand"),
      links:
        link("/admin/notifications", "Benachrichtigungen öffnen") +
        link("/admin/support", "Support", "SUPPORT_VIEW"),
    },
    sicherheit: {
      title: "Konto und Zugriffe",
      rows:
        detailRow(
          "Aktuelle Rolle",
          principal.roles.map(adminRoleLabel).join(", "),
        ) +
        detailRow(
          "Aktuelle Sitzung",
          principal.assurance === "MFA"
            ? "Mehrfaktor bestätigt"
            : "Staging-Anmeldung",
        ) +
        detailRow("Sitzung gültig bis", formatDate(principal.expiresAt)),
      links:
        link("/admin/staff", "Mitarbeiter &amp; Rollen", "STAFF_VIEW") +
        link("/admin/audit", "Audit-Protokoll", "AUDIT_VIEW"),
    },
    zahlungen: {
      title: "Zahlungsbetrieb",
      rows:
        detailRow("Umgebung", "Staging") +
        detailRow("Zahlungsmodus", "Testbetrieb") +
        detailRow("Neue Checkouts", state("CHECKOUT_CREATE")),
      links:
        link("/admin/finance", "Finanzen", "FINANCE_VIEW") +
        link(
          "/admin/settings#settings-controls-heading",
          "Betriebssteuerungen",
        ),
    },
    integrationen: {
      title: "Lieferantenprozesse",
      rows:
        detailRow("Beschaffung", state("PROCUREMENT_CREATE")) +
        detailRow("Schlüsselabruf", state("SUPPLIER_KEY_RETRIEVAL")) +
        detailRow("Reklamationen", state("SUPPLIER_CLAIM_SUBMISSION")),
      links:
        link(
          "/admin/suppliers",
          "Lieferanten &amp; Integrationen",
          "SUPPLIER_VIEW",
        ) +
        link(
          "/admin/settings#settings-controls-heading",
          "Betriebssteuerungen",
        ),
    },
  } as const;
  const topic = topics[tab];
  return `<section class="content-section settings-topic" aria-labelledby="settings-topic-heading"><div class="section-heading"><h2 id="settings-topic-heading">${topic.title}</h2></div><div class="settings-topic-details">${topic.rows}</div>${topic.links ? `<div class="settings-topic-links">${topic.links}</div>` : ""}</section>`;
};

const controlPauseReasonLabel = (reason: string | null): string =>
  !reason
    ? "Keiner"
    : isControlPauseReason(reason)
      ? controlPauseReasonLabels[reason]
      : "Unbekannter Grund";

const operationsStateBadge = (
  state: AdminOperationsControlSummary["state"],
): string =>
  `<span class="status ${state === "PAUSED" ? "status-pending" : "status-active"}">${escapeHtml(operationalLabel(state))}</span>`;

const controlTimestamp = (date: Date): string =>
  `<time datetime="${date.toISOString()}">${escapeHtml(formatDate(date))}</time>`;

const controlForm = (
  control: AdminOperationsControlSummary,
  target: { readonly path: string; readonly csrf: string },
): string => {
  const pause = control.state === "ENABLED";
  const maintenance = control.capability === "STOREFRONT_ACCESS";
  const action = maintenance
    ? pause
      ? "Website offline schalten"
      : "Website wieder online schalten"
    : pause
      ? "Pausieren"
      : "Fortsetzen";
  const reasons = maintenance
    ? `<input type="hidden" name="reason_code" value="${pause ? "MAINTENANCE" : ""}">`
    : pause
      ? `<label>Grund<select name="reason_code" required><option value="" selected disabled>Grund wählen</option>${Object.entries(
          controlPauseReasonLabels,
        )
          .map(
            ([code, label]) =>
              `<option value="${code}">${escapeHtml(label)}</option>`,
          )
          .join("")}</select></label>`
      : '<input type="hidden" name="reason_code" value="">';
  return `<details class="settings-control-action"><summary>${action}<span class="sr-only">: ${escapeHtml(operationalLabel(control.capability))}</span></summary><form class="control-form" method="post" action="${escapeHtml(target.path)}"><input type="hidden" name="csrf" value="${escapeHtml(target.csrf)}"><input type="hidden" name="capability" value="${escapeHtml(control.capability)}"><input type="hidden" name="desired_state" value="${pause ? "PAUSED" : "ENABLED"}"><input type="hidden" name="expected_version" value="${control.recordVersion}"><input type="hidden" name="operation_id" value="${escapeHtml(newAdminCorrelationId())}">${reasons}<label class="control-confirm"><input type="checkbox" name="confirm" value="CHANGE_OPERATIONS_CONTROL" required><span>${action} bestätigen</span></label><button class="${pause ? "button-warning" : "button-secondary"}" type="submit">${action}</button></form></details>`;
};

const emptyState = (title: string, body: string): string =>
  `<div class="empty-state"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p></div>`;

const supportActorLabel = (
  actor: OperatorSupportCaseDetail["events"][number]["actorType"],
): string =>
  ({ CUSTOMER: "Kunde", OPERATOR: "Support-Team", SYSTEM: "System" })[actor];

const supportActivityItem = (
  event: OperatorSupportCaseDetail["events"][number],
  operator?: AdminSupportActor,
): string => {
  const labels: Record<typeof event.eventType, string> = {
    CASE_CREATED: "Supportfall erstellt",
    MESSAGE_ADDED: "Nachricht hinzugefügt",
    STATUS_CHANGED: "Status geändert",
    PRIORITY_CHANGED: "Priorität geändert",
    EVIDENCE_LINKED: "Nachweis verknüpft",
    FRAUD_REVIEW_LINKED: "Betrugsprüfung verknüpft",
    FRAUD_EVALUATION_LINKED: "Risikobewertung verknüpft",
    FULFILLMENT_LINKED: "Auslieferung verknüpft",
    CASE_RESOLVED: "Supportfall gelöst",
    CASE_CLOSED: "Supportfall geschlossen",
  };
  const from = event.fromStatus ?? event.fromPriority;
  const to = event.toStatus ?? event.toPriority;
  const transition =
    from && to
      ? `<span>${escapeHtml(operationalLabel(from))} → ${escapeHtml(operationalLabel(to))}</span>`
      : "";
  const actor = supportActorLabel(event.actorType);
  const actorLabel =
    event.actorType === "OPERATOR" && operator
      ? `${actor} (${operator.displayName}, ${operator.employeeNumber ?? "Mitarbeiter-ID fehlt"})`
      : actor;
  return `<li><strong>${escapeHtml(labels[event.eventType] ?? "Unbekanntes Ereignis")}</strong>${transition}<span>${escapeHtml(actorLabel)} · ${escapeHtml(formatDate(event.occurredAt))}</span></li>`;
};

const operationalLabel = (value: string): string => {
  const labels: Readonly<Record<string, string>> = {
    ACCOUNT_PROBLEM: "Kontoproblem",
    ACTIVATION_PROBLEM: "Aktivierungsproblem",
    ACTIVE_CANDIDATE: "Aktiver Kandidat",
    CATALOG: "Katalog",
    CLOSED: "Geschlossen",
    CUSTOMER: "Kunde",
    CUSTOMER_ACTION_REQUIRED: "Kundenaktion erforderlich",
    CUSTOMER_KEY_DELIVERY: "Kundenzustellung",
    CHECKOUT_CREATE: "Checkout für neue Bestellungen",
    DUPLICATE_REQUEST: "Doppelte Anfrage",
    DLC: "Zusatzinhalt",
    ENABLED: "Aktiviert",
    GAME: "Spiel",
    GIFT_CARD: "Geschenkkarte",
    GLOBAL_COMMERCE_MUTATIONS: "Gesamtsteuerung",
    HIGH: "Hoch",
    INFORMATION_PROVIDED: "Information bereitgestellt",
    IN_PROGRESS: "In Bearbeitung",
    INTERNAL: "Intern",
    INACTIVE: "Inaktiv",
    IN_STOCK: "Auf Lager",
    INVOICE_PROBLEM: "Rechnungsproblem",
    KEY_NOT_AVAILABLE: "Produktschlüssel nicht verfügbar",
    KEY_REVEAL_PROBLEM: "Problem beim Schlüsselzugriff",
    LOW: "Niedrig",
    MAINTENANCE: "Wartung",
    NORMAL: "Normal",
    LIMITED: "Begrenzt verfügbar",
    NO_PLATFORM_ERROR_FOUND: "Kein Plattformfehler festgestellt",
    OPEN: "Offen",
    ORDER_COMPLETED: "Bestellung abgeschlossen",
    ORDER_STATUS: "Bestellstatus",
    OTHER: "Sonstiges",
    OUT_OF_STOCK: "Nicht auf Lager",
    PAUSED: "Pausiert",
    PAYMENT_PROBLEM: "Zahlungsproblem",
    PREORDER: "Vorbestellung",
    PROCUREMENT_CREATE: "Beschaffung anlegen",
    REFUND_REQUEST: "Erstattungsanfrage",
    REFUND_REFERRED: "Erstattung weitergeleitet",
    RESOLVED: "Gelöst",
    RUNNING: "Läuft",
    SOFTWARE: "Software",
    STOREFRONT_ACCESS: "Wartungsmodus der Website",
    SUCCEEDED: "Erfolgreich",
    SUBSCRIPTION: "Abonnement",
    SUPPLIER_CLAIM_SUBMISSION: "Lieferantenreklamation senden",
    SUPPLIER_KEY_RETRIEVAL: "Lieferantenschlüssel abrufen",
    SUPPLIER_PROBLEM: "Lieferantenproblem",
    SUPPLIER_REVIEW_REQUIRED: "Lieferantenprüfung erforderlich",
    SUSPECTED_DUPLICATE_ORDER: "Mögliche Doppelbestellung",
    SYSTEM: "System",
    UNKNOWN: "Unbekannt",
    UNVERIFIED: "Nicht verifiziert",
    URGENT: "Dringend",
    VERIFIED: "Verifiziert",
    FAILED: "Fehlgeschlagen",
    WAITING_FOR_CUSTOMER: "Wartet auf Kunde",
    WAITING_FOR_INTERNAL: "Wartet intern",
  };
  return labels[value] ?? adminStatusLabel(value);
};

const orderDetailContent = (
  order: AdminOrderDetail,
  revealPath: string,
  csrf: string,
  delayedPath: string,
  delayedCsrf: string,
  delayedEligible: boolean,
  canViewSupplier: boolean,
  returnPath: string,
): string => {
  const promotion = order.promotion
    ? `<section class="content-section"><div class="section-heading"><div><p>Unveränderlicher Bestellnachweis</p><h2>Angewandter Rabatt</h2></div></div><div class="detail-grid"><article>${detailRow("Kampagne", order.promotion.campaignName)}${detailRow("Code", order.promotion.code)}${detailRow("Kampagnen-ID", order.promotion.campaignId)}${detailRow("Verbraucht", formatDate(order.promotion.consumedAt))}</article><article>${detailRow("Ausgangsbetrag", formatMinor(order.promotion.baseAmountMinor, order.promotion.currency))}${detailRow("Rabatt", formatMinor(order.promotion.discountAmountMinor, order.promotion.currency))}${detailRow("Bestellbetrag", formatMinor(order.promotion.finalAmountMinor, order.promotion.currency))}${detailRow("Regel", order.promotion.discountType === "PERCENTAGE" ? `${(Number(order.promotion.discountValue) / 100).toLocaleString("de-DE")} %` : `${formatMinor(order.promotion.discountValue, order.promotion.currency)} Festbetrag`)}</article></div><p class="module-note">Dieser Snapshot stammt aus der bestätigten Einlösung und bleibt unabhängig von späteren Kampagnenänderungen erhalten.</p></section>`
    : "";
  return `${pageActionBar(`Bestellung ${order.operatorReference}`, `Technische Bestell-ID ${order.orderId}`, `<a class="button-quiet" href="${escapeHtml(returnPath)}">← Zurück zu Bestellungen</a>`)}<section class="order-detail-identity"><span class="product-media">${icon("package")}</span><div><h2>${escapeHtml(order.productTitle)}</h2><p>${escapeHtml(adminStatusLabel(order.productPlatform))} · Menge ${order.quantity}</p></div><span class="status status-${escapeHtml(order.status.toLowerCase())}">${escapeHtml(adminStatusLabel(order.status))}</span></section><section class="state-strip" aria-label="Bestellzustände">${stateItem("Zahlung", order.paymentStatus)}${stateItem("Risiko", order.riskStatus)}${stateItem("Beschaffung", order.procurementStatus)}${stateItem("Auslieferung", order.fulfillmentStatus)}</section><section class="detail-grid"><article><h2>Bestellung</h2>${detailRow("Bestellreferenz", order.operatorReference)}${detailRow("Technische Bestell-ID", order.orderId)}${detailRow("Kunde", order.customerEmail ?? "Nicht verfügbar")}${detailRow("Betrag", formatMinor(order.amountMinor, order.currency))}${detailRow("Angelegt", formatDate(order.createdAt))}${detailRow("Aktualisiert", formatDate(order.updatedAt))}</article><article><h2>Operativer Kontext</h2>${detailRow("Gastbestellungs-Zuordnung", adminStatusLabel(order.guestClaimStatus))}${detailRow("Rechnung", adminStatusLabel(order.invoiceStatus))}${canViewSupplier ? `${detailRow("Lieferant", order.supplierId ?? "Nicht verfügbar")}${detailRow("Lieferantenbestellung", order.externalSupplierOrderId ?? "Nicht verfügbar")}` : ""}${detailRow("Abrufstatus", order.retrievalState ? adminStatusLabel(order.retrievalState) : "Nicht verfügbar")}${detailRow("Zustellstatus", order.deliveryState ? adminStatusLabel(order.deliveryState) : "Nicht verfügbar")}</article></section>${promotion}${delayedEligible ? `<section class="content-section sensitive"><div class="section-heading"><div><p>Synthetischer Staging-Vorgang</p><h2>Verzögerte Auslieferung abschließen</h2></div></div><p>Dieser Vorgang nutzt keine Lieferantenverbindung und erzeugt ausschließlich verschlüsseltes synthetisches Testmaterial.</p><form method="post" action="${escapeHtml(delayedPath)}"><input type="hidden" name="csrf" value="${escapeHtml(delayedCsrf)}"><input type="hidden" name="confirm" value="SYNTHETIC_DELAYED_FULFILLMENT"><button type="submit">Synthetische Auslieferung bestätigen</button></form></section>` : ""}<section class="content-section sensitive"><div class="section-heading"><div><p>Sensibler Vorgang</p><h2>Produktschlüssel</h2></div></div><p>${order.encryptedSecretAvailable ? "Verschlüsseltes Material ist vorhanden. Eine Offenlegung ist nur über den kontrollierten separaten Vorgang möglich." : "Für diese Bestellung ist kein verschlüsseltes Material verfügbar."}</p><form method="post" action="${escapeHtml(revealPath)}"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button type="submit"${order.encryptedSecretAvailable ? "" : " disabled"}>Kontrollierten Zugriff anfordern</button></form></section><section class="content-section"><div class="section-heading"><h2>Statushistorie</h2></div>${order.history.length === 0 ? '<div class="empty-state"><strong>Keine Statushistorie verfügbar</strong></div>' : `<ol class="timeline">${order.history.map((entry) => `<li><strong>${escapeHtml(adminStatusLabel(entry.toStatus))}</strong><span>${escapeHtml(adminAuditCodeLabel(entry.reasonCode))} · ${escapeHtml(formatDate(entry.occurredAt))}</span></li>`).join("")}</ol>`}</section>`;
};
const stateItem = (label: string, status: string): string =>
  `<div><span>${escapeHtml(label)}</span><strong class="status status-${escapeHtml(status.toLowerCase())}">${escapeHtml(operationalLabel(status))}</strong></div>`;
const detailRow = (label: string, value: string): string =>
  `<dl><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></dl>`;
const staffUrl = (
  filters: AdminStaffWorkspace["filters"],
  updates: Record<string, string | undefined> = {},
) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...updates }))
    if (value) query.set(key, value);
  return `/admin/staff${query.size ? `?${query}` : ""}`;
};

const staffListContent = (
  workspace: AdminStaffWorkspace,
  principal: AdminPrincipal,
  filtersOpen: boolean,
): string => {
  const { staff, metrics, filters, activity } = workspace;
  const rolesView = filters.view === "roles";
  const filterActive = Boolean(filters.status || filters.role || filters.extra);
  const createAction = canCreateStaff(principal)
    ? '<a class="button icon-button-text" href="/admin/staff/new">' +
      icon("user-plus") +
      " Mitarbeiter hinzufügen</a>"
    : "";
  const search = !rolesView
    ? `<form class="page-search staff-search" action="/admin/staff" method="get"><label for="staff-search">Mitarbeitende suchen</label>${[
        "status",
        "role",
        "extra",
      ]
        .map((key) => {
          const val = filters[key as "status" | "role" | "extra"];
          return val
            ? `<input type="hidden" name="${key}" value="${val}">`
            : "";
        })
        .join(
          "",
        )}<input id="staff-search" type="search" name="search" maxlength="160" placeholder="Name, E-Mail oder Rolle" value="${escapeHtml(filters.search ?? "")}"><button type="submit">${icon("search")} Suchen</button></form>`
    : "";
  const actionBar = pageActionBar(
    "Mitarbeiter & Rollen",
    rolesView
      ? "Standardrechte der Systemrollen"
      : "Mitarbeiterkonten, Rollen und Berechtigungen",
    search +
      (!rolesView
        ? `<a class="button-quiet icon-button-text" href="${escapeHtml(staffUrl(filters, { panel: "filters" }))}#staff-filters">${icon("filter")} Filter</a>`
        : "") +
      createAction,
  );
  const tabs = `<nav class="section-tabs" aria-label="Mitarbeiterbereich"><a href="/admin/staff"${!rolesView ? ' aria-current="page"' : ""}>Mitarbeitende</a><a href="/admin/staff?view=roles"${rolesView ? ' aria-current="page"' : ""}>Systemrollen</a></nav>`;
  const roleSummary = `<section class="content-section staff-role-summary"><div class="section-heading"><h2>Rollenübersicht</h2><a href="/admin/staff?view=roles">Matrix</a></div><ul>${adminRoles.map((role) => `<li><a href="${escapeHtml(staffUrl({ view: "roles", role }))}"><span>${escapeHtml(adminRoleLabel(role))}</span><strong>${formatCount(metrics.roles[role] ?? 0)}</strong></a></li>`).join("")}</ul></section>`;
  const recent = hasAdminCapability(principal, "AUDIT_VIEW")
    ? `<section class="content-section staff-activity"><div class="section-heading"><h2>Letzte Aktivitäten</h2><a href="/admin/audit">Audit</a></div>${activity.length ? `<ul>${activity.map((event) => `<li><strong>${escapeHtml(adminAuditCodeLabel(event.reasonCode))}</strong><span>${event.displayName ? `${escapeHtml(event.displayName)} · ` : ""}${escapeHtml(formatDate(event.timestampUtc))}</span></li>`).join("")}</ul>` : emptyState("Keine Mitarbeiteraktivitäten", "Es wurden noch keine passenden Vorgänge protokolliert.")}</section>`
    : "";
  if (rolesView)
    return `${actionBar}${tabs}${staffRolesView(metrics.roles, filters.role)}`;
  const card = (
    label: string,
    value: number,
    iconName: AdminIconName,
    status?: "ACTIVE" | "DISABLED",
    extra?: "yes",
    role?: AdminRole,
  ) =>
    metric(label, formatCount(value), {
      iconName,
      href: staffUrl(filters, { status, extra, role }),
      selected:
        filters.role === role &&
        filters.status === status &&
        filters.extra === extra,
      detail: "Gesamtbestand",
    });
  const cards =
    card("Mitarbeitende", metrics.total, "users") +
    card("Aktive Konten", metrics.active, "check", "ACTIVE") +
    card(
      "Deaktivierte Konten",
      metrics.total - metrics.active,
      "failure",
      "DISABLED",
    ) +
    card(
      "Projektinhaber",
      metrics.roles.PROJECT_OWNER ?? 0,
      "shield",
      undefined,
      undefined,
      "PROJECT_OWNER",
    ) +
    card("Mit Zusatzrechten", metrics.additional, "settings", undefined, "yes");
  const filter = `<details class="filter-panel staff-filters" id="staff-filters"${filterActive || filtersOpen ? " open" : ""}><summary>${icon("filter")} Filter</summary><form action="/admin/staff" method="get" class="filter-bar staff-filter-form">${filters.search ? `<input type="hidden" name="search" value="${escapeHtml(filters.search)}">` : ""}<label>Status<select name="status"><option value="">Alle</option>${(["ACTIVE", "DISABLED"] as const).map((value) => `<option value="${value}"${filters.status === value ? " selected" : ""}>${escapeHtml(adminStaffStatusLabel(value))}</option>`).join("")}</select></label><label>Rolle<select name="role"><option value="">Alle</option>${roleOptions(filters.role)}</select></label><label>Zusatzrechte<select name="extra"><option value="">Alle</option><option value="yes"${filters.extra === "yes" ? " selected" : ""}>Mit Zusatzrechten</option></select></label><button type="submit">Anwenden</button><a class="reset-link" href="/admin/staff">Zurücksetzen</a></form></details>`;
  const rows = staff
    .map((item) => {
      const url = `/admin/staff/${encodeURIComponent(item.adminId)}`;
      return `<tr><td data-label="Name"><span class="staff-person"><span class="avatar" aria-hidden="true">${icon("user")}</span><span class="cell-stack"><a href="${url}">${escapeHtml(item.displayName)}</a><small>${escapeHtml(item.emailNormalized ?? "Keine Anmeldekennung")}</small>${item.adminId === principal.adminId ? '<small class="staff-own-account">Eigenes Konto</small>' : ""}</span></span></td><td data-label="Mitarbeiter-ID" class="order-reference">${escapeHtml(item.employeeNumber ?? "Nicht vergeben")}</td><td data-label="Rolle">${escapeHtml(item.role ? adminRoleLabel(item.role) : "Keine aktive Rolle")}</td><td data-label="Status"><span class="status status-${item.status.toLowerCase()}">${escapeHtml(adminStaffStatusLabel(item.status))}</span></td><td data-label="Zusatzrechte">${item.hasAdditionalPermissions ? "Ja" : "Nein"}</td><td data-label="Letzte Sitzungsaktivität">${item.lastLoginAt ? escapeHtml(formatDate(item.lastLoginAt)) : "Nicht verfügbar"}</td><td data-label="Aktionen"><a class="row-action" href="${url}" aria-label="Mitarbeiterdetails für ${escapeHtml(item.displayName)} öffnen">Öffnen ${icon("arrow")}</a></td></tr>`;
    })
    .join("");
  const table = `<div class="table-wrap"><table class="staff-table"><thead><tr><th scope="col">Name</th><th scope="col">Mitarbeiter-ID</th><th scope="col">Rolle</th><th scope="col">Status</th><th scope="col">Zusatzrechte</th><th scope="col">Letzte Sitzungsaktivität</th><th scope="col">Aktionen</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const paging =
    workspace.hasCursor || workspace.nextCursor
      ? `<nav class="staff-pagination" aria-label="Mitarbeitende blättern">${workspace.hasCursor ? `<a class="button-quiet" href="${escapeHtml(staffUrl(filters))}">Erste Seite</a>` : ""}${workspace.nextCursor ? `<a class="button-quiet icon-button-text" href="${escapeHtml(staffUrl(filters, { cursor: workspace.nextCursor }))}">Nächste Seite ${icon("arrow")}</a>` : ""}</nav>`
      : "";
  return `${actionBar}${tabs}<section class="metric-grid staff-metrics" aria-label="Mitarbeiterkennzahlen">${cards}</section>${filter}<div class="staff-workspace"><section class="content-section staff-section flush"><div class="section-heading"><h2>Mitarbeitende</h2><span>${formatCount(workspace.totalCount)} Treffer</span></div>${table}${staff.length ? "" : emptyState("Keine passenden Mitarbeitenden", "Für die ausgewählten Filter gibt es keine Einträge.")}${paging}</section><div class="staff-secondary">${roleSummary}${recent}</div></div>`;
};

const staffCreateContent = (
  csrf: string,
  values: Readonly<Record<string, string>>,
  failed: boolean,
  principal: AdminPrincipal,
): string => {
  const value = (name: string) => escapeHtml(values[name] ?? "");
  const roles = adminRoles.filter((role) =>
    canAssignAdminRole(principal, role),
  );
  return `${pageActionBar("Mitarbeiter hinzufügen", "Mitarbeiterprofil und Standardrolle anlegen.", '<a class="button-quiet" href="/admin/staff">Zurück zu Mitarbeitenden</a>')}<section class="content-section staff-create-section"><div class="section-heading"><h2>Stammdaten und Rolle</h2></div>${failed ? '<p class="form-error" role="alert">Bitte prüfe die Eingaben. Die Anmeldekennung darf noch nicht vergeben sein.</p>' : ""}<form class="staff-form" action="/admin/staff" method="post"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><label>Vorname<input name="first_name" autocomplete="given-name" maxlength="80" required value="${value("firstName")}"></label><label>Nachname<input name="last_name" autocomplete="family-name" maxlength="80" required value="${value("lastName")}"></label><label>E-Mail / Anmeldekennung<input name="email" type="email" required autocomplete="email" maxlength="254" value="${value("email")}"></label><label>Rolle<select name="role" required><option value="">Bitte wählen</option>${roles.map((role) => `<option value="${role}"${values.role === role ? " selected" : ""}>${escapeHtml(adminRoleLabel(role))}</option>`).join("")}</select></label><div class="staff-form-actions"><p>Die Mitarbeiter-ID wird automatisch vergeben. Der Mitarbeiter erhält einen einmaligen Link per Staging-Mail zur eigenen Kennwortvergabe.</p><button type="submit" class="icon-button-text">${icon("user-plus")} Anlegen und Einladung senden</button></div></form></section>`;
};

const staffRolesView = (
  counts: AdminStaffWorkspace["metrics"]["roles"],
  activeRole?: AdminRole,
) => {
  const roles = activeRole ? [activeRole] : adminRoles;
  const groups = new Map<string, AdminCapability[]>();
  const roleDefaults = roles.map((role) => new Set(capabilitiesForRole(role)));
  for (const capability of adminCapabilities) {
    const area = /^(STAFF|ROLE|PERMISSION)_/u.test(capability)
      ? "Mitarbeitende und Rollen"
      : /^(CATALOG|SUPPLIER|PROMOTION)_/u.test(capability)
        ? "Katalog, Lieferanten und Rabatte"
        : /^(FINANCE|REPORT|REFUND)_/u.test(capability)
          ? "Finanzen und Berichte"
          : /^(ORDER|CUSTOMER|SUPPORT)_/u.test(capability)
            ? "Bestellungen, Kunden und Support"
            : "Sicherheit und Betrieb";
    const group = groups.get(area) ?? [];
    group.push(capability);
    groups.set(area, group);
  }
  const rows = [...groups]
    .map(
      ([label, permissions]) =>
        `<tbody><tr class="staff-matrix-group"><th scope="rowgroup" colspan="${roles.length + 1}">${label}</th></tr>${permissions.map((cap) => `<tr><th scope="row">${escapeHtml(adminCapabilityLabel(cap))}</th>${roleDefaults.map((defaults) => (defaults.has(cap) ? '<td><span class="staff-permitted">Erlaubt</span></td>' : "<td>Nicht enthalten</td>")).join("")}</tr>`).join("")}</tbody>`,
    )
    .join("");
  return `<section class="content-section"><div class="section-heading"><h2>${activeRole ? escapeHtml(adminRoleLabel(activeRole)) : "Berechtigungsmatrix"}</h2><span>Systemrollen · Standardrechte</span></div><nav class="section-tabs" aria-label="Systemrolle auswählen"><a href="/admin/staff?view=roles"${!activeRole ? ' aria-current="page"' : ""}>Alle</a>${adminRoles.map((role) => `<a href="/admin/staff?view=roles&amp;role=${role}"${activeRole === role ? ' aria-current="page"' : ""}>${escapeHtml(adminRoleLabel(role))}</a>`).join("")}</nav><div class="table-wrap staff-matrix-wrap" tabindex="0" role="region" aria-label="Rechte der Systemrollen"><table class="staff-matrix"><thead><tr><th scope="col">Berechtigung</th>${roles.map((role) => `<th scope="col"><a href="/admin/staff?role=${role}">${escapeHtml(adminRoleLabel(role))}</a><small>${formatCount(counts[role] ?? 0)} Konten</small></th>`).join("")}</tr></thead>${rows}</table></div></section>`;
};

const staffDetailContent = (
  staff: AdminStaffDetail,
  principal: AdminPrincipal,
  secret: string,
  notice: string | null,
  editProfile: boolean,
): string => {
  const path = (suffix: string) => `/admin/staff/${staff.adminId}/${suffix}`;
  const csrfFor = (suffix: string) =>
    createAdminCsrf(principal, "POST", path(suffix), secret);
  const self = staff.adminId === principal.adminId;
  const protectedOwner =
    staff.role === "PROJECT_OWNER" || staff.employeeNumber === "1001";
  const profileManager = canManageStaffProfiles(principal);
  const feedback = new Map([
    [
      "invite-sent",
      "Die Einladung zur Kennwortvergabe wurde an die Staging-Mailbox gesendet.",
    ],
    [
      "reset-sent",
      "Der Einmal-Link zur Kennwortvergabe wurde an die Staging-Mailbox gesendet.",
    ],
    [
      "mail-failed",
      "Der Link konnte nicht versendet werden. Prüfe Kontostatus und Anmeldekennung. Ein erneuter Versuch ist nach der Wartezeit möglich.",
    ],
    [
      "profile-saved",
      "Stammdaten gespeichert. Nach einer Änderung der Anmeldekennung benötigt das Konto einen neuen Kennwort-Link.",
    ],
    [
      "profile-invalid",
      "Die Stammdaten sind ungültig oder die Anmeldekennung ist bereits vergeben.",
    ],
    [
      "delete-blocked",
      "Das Konto kann nicht gelöscht werden. Es muss deaktiviert sein und darf keine geschützten Verknüpfungen haben.",
    ],
  ]).get(notice ?? "");
  const roleChoices = adminRoles.filter((role) =>
    canAssignAdminRole(principal, role),
  );
  const confirmation = (label: string) =>
    `<label class="staff-confirm"><input type="checkbox" name="confirm" value="yes" required> ${label}</label>`;
  const profilePath = `/admin/staff/${staff.adminId}`;
  const editing = profileManager && editProfile;
  const lockedLogin = self || protectedOwner;
  const profileField = (label: string, value: string | null, input: string) =>
    `<label class="detail-row staff-profile-field"><span>${label}</span><input ${input} value="${escapeHtml(value ?? "")}"></label>`;
  const profileRows = [
    editing
      ? profileField(
          "Vorname",
          staff.firstName,
          'name="first_name" autocomplete="given-name" required maxlength="80"',
        )
      : detailRow("Vorname", staff.firstName ?? "Nicht hinterlegt"),
    editing
      ? profileField(
          "Nachname",
          staff.lastName,
          'name="last_name" autocomplete="family-name" required maxlength="80"',
        )
      : detailRow("Nachname", staff.lastName ?? "Nicht hinterlegt"),
    detailRow("Mitarbeiter-ID", staff.employeeNumber ?? "Nicht vergeben"),
    editing && !lockedLogin
      ? profileField(
          "E-Mail / Anmeldekennung",
          staff.emailNormalized,
          'type="email" name="email" autocomplete="email" required maxlength="254"',
        )
      : detailRow(
          "Anmeldekennung",
          staff.emailNormalized ?? "Nicht eingerichtet",
        ),
    detailRow("Status", adminStaffStatusLabel(staff.status)),
    detailRow("Erstellt", formatDate(staff.createdAt)),
    detailRow("Geändert", formatDate(staff.updatedAt)),
    detailRow(
      "Letzte Sitzungsaktivität",
      staff.lastLoginAt ? formatDate(staff.lastLoginAt) : "Nicht verfügbar",
    ),
  ].join("");
  const profileControl =
    profileManager && !editing
      ? `<a class="button-quiet staff-edit-toggle" href="${profilePath}?edit=profile#staff-profile" aria-label="Stammdaten bearbeiten" title="Stammdaten bearbeiten">${icon("settings")}</a>`
      : "";
  const profileContent = editing
    ? `<form class="staff-profile-form" method="post" action="${path("profile")}"><input type="hidden" name="csrf" value="${csrfFor("profile")}">${lockedLogin ? `<input type="hidden" name="email" value="${escapeHtml(staff.emailNormalized ?? "")}">` : ""}${profileRows}<div class="staff-profile-actions">${confirmation("Änderung der Stammdaten bestätigen")}<button type="submit">Stammdaten speichern</button><a class="button-quiet" href="${profilePath}#staff-profile">Abbrechen</a></div></form>`
    : profileRows;
  const passwordForm =
    profileManager && !self
      ? `<section class="content-section"><div class="section-heading"><h2>Kennwort</h2></div><p>Das Kennwort ist nicht einsehbar. Das Konto vergibt ein neues Kennwort über den einmaligen Link.</p><form class="inline-form" action="${path("password-link")}" method="post"><input type="hidden" name="csrf" value="${csrfFor("password-link")}">${confirmation("Link an die hinterlegte Adresse senden")}<button type="submit"${staff.status !== "ACTIVE" || !staff.emailNormalized ? " disabled" : ""}>${icon("file")} Kennwort-Link senden</button></form></section>`
      : "";
  const canDelete = staff.status === "DISABLED" && !self && !protectedOwner;
  const deleteForm = profileManager
    ? `<form class="inline-form staff-delete-form" action="${path("delete")}" method="post"><input type="hidden" name="csrf" value="${csrfFor("delete")}">${canDelete ? confirmation("Profil unwiderruflich löschen") : `<p class="muted">${self || protectedOwner ? "Das eigene Konto und Projektinhaberkonten sind geschützt." : "Voraussetzung: Konto deaktiviert."}</p>`}<button class="button-warning" type="submit"${canDelete ? "" : " disabled"}>Löschen</button></form>`
    : "";
  const roleForm =
    !self && roleChoices.length
      ? `<form class="inline-form" method="post" action="${path("role")}"><input type="hidden" name="csrf" value="${csrfFor("role")}"><label>Neue Rolle<select name="role" required><option value="">Bitte wählen</option>${roleChoices
          .filter((role) => role !== staff.role)
          .map(
            (role) =>
              `<option value="${role}">${escapeHtml(adminRoleLabel(role))}</option>`,
          )
          .join(
            "",
          )}</select></label>${confirmation("Rollenänderung bestätigen")}<button type="submit">Rolle ändern</button></form>`
      : "";
  const statusAction = staff.status === "ACTIVE" ? "disable" : "enable";
  const statusForm =
    !self && hasAdminCapability(principal, "STAFF_MANAGE")
      ? `<form class="inline-form" method="post" action="${path(statusAction)}"><input type="hidden" name="csrf" value="${csrfFor(statusAction)}">${confirmation("Statusänderung bestätigen")}<button class="button-secondary" type="submit">${staff.status === "ACTIVE" ? "Mitarbeiter deaktivieren" : "Mitarbeiter reaktivieren"}</button></form>`
      : "";
  const manageGrants =
    !self && hasAdminCapability(principal, "PERMISSION_OVERRIDE_MANAGE");
  const grantable = manageGrants
    ? adminCapabilities.filter(
        (capability) =>
          hasAdminCapability(principal, capability) &&
          !staff.effectiveCapabilities.includes(capability) &&
          (!(sensitiveAdminCapabilities as readonly AdminCapability[]).includes(
            capability,
          ) ||
            principal.roles.includes("PROJECT_OWNER")),
      )
    : [];
  const permissionForm = grantable.length
    ? `<form class="inline-form" method="post" action="${path("permissions/grant")}"><input type="hidden" name="csrf" value="${csrfFor("permissions/grant")}"><label>Zusätzliche Berechtigung<select name="capability" required><option value="">Bitte wählen</option>${grantable.map((capability) => `<option value="${capability}">${escapeHtml(adminCapabilityLabel(capability))}</option>`).join("")}</select></label><label>Grund (optional)<input name="reason" maxlength="240"></label>${confirmation("Erteilung bestätigen")}<button type="submit">Berechtigung erteilen</button></form>`
    : "";
  const grants =
    staff.activeIndividualCapabilities.length === 0
      ? '<div class="empty-state"><strong>Keine individuellen Berechtigungen</strong></div>'
      : `<ul class="capability-list">${staff.activeIndividualCapabilities.map((capability) => `<li><span>${escapeHtml(adminCapabilityLabel(capability))}</span>${manageGrants ? `<form class="staff-revoke-form" method="post" action="${path("permissions/revoke")}"><input type="hidden" name="csrf" value="${csrfFor("permissions/revoke")}"><input type="hidden" name="capability" value="${escapeHtml(capability)}">${confirmation("Widerruf bestätigen")}<button class="button-secondary" type="submit">Widerrufen</button></form>` : ""}</li>`).join("")}</ul>`;
  const auditLink = hasAdminCapability(principal, "AUDIT_VIEW")
    ? `<a class="button-quiet" href="/admin/audit?entity_id=${encodeURIComponent(staff.adminId)}">Audit-Einträge</a>`
    : "";
  const detailHeader = pageActionBar(
    staff.displayName,
    "Mitarbeiterdetails",
    '<a class="button-quiet" href="/admin/staff">Zurück zu Mitarbeitenden</a>' +
      auditLink,
  );
  const currentPermissions = staff.effectiveCapabilities
    .map(
      (capability) =>
        `<li><strong>${escapeHtml(adminCapabilityLabel(capability))}</strong><span class="muted">${staff.roleCapabilities.includes(capability) ? "Standardrecht der Rolle" : ""}${staff.activeIndividualCapabilities.includes(capability) ? `${staff.roleCapabilities.includes(capability) ? " · " : ""}Individuell erteilt` : ""}</span></li>`,
    )
    .join("");
  return `${detailHeader}${feedback ? `<p class="notice" role="status">${escapeHtml(feedback)}</p>` : ""}<div class="staff-detail-identity"><span class="avatar" aria-hidden="true">${icon("user")}</span><span class="status status-${staff.status.toLowerCase()}">${escapeHtml(adminStaffStatusLabel(staff.status))}</span>${staff.employeeNumber ? `<span class="table-reference">Mitarbeiter-ID ${escapeHtml(staff.employeeNumber)}</span>` : ""}</div><section class="detail-grid"><article id="staff-profile"><div class="section-heading staff-profile-heading"><h2>Stammdaten</h2>${profileControl}</div>${profileContent}</article><article><h2>Rolle</h2>${detailRow("Primäre Rolle", staff.role ? adminRoleLabel(staff.role) : "Keine aktive Rolle")}${roleForm}</article></section><section class="content-section"><div class="section-heading"><h2>Standardberechtigungen</h2></div>${capabilityList(staff.roleCapabilities)}</section><section class="content-section"><div class="section-heading"><h2>Zusätzliche Berechtigungen</h2></div>${grants}${permissionForm}</section><section class="content-section"><div class="section-heading"><h2>Effektive Berechtigungen</h2></div>${currentPermissions ? `<ul class="capability-list staff-effective">${currentPermissions}</ul>` : capabilityList([])}</section><section class="content-section"><div class="section-heading"><h2>Rollen- und Berechtigungsverlauf</h2></div><ol class="timeline">${staff.roleHistory.map((entry) => `<li><strong>${escapeHtml(adminRoleLabel(entry.role))}</strong><span>${escapeHtml(formatDate(entry.grantedAt))}${entry.revokedAt ? ` · widerrufen ${escapeHtml(formatDate(entry.revokedAt))}` : " · aktiv"}</span></li>`).join("")}${staff.permissionHistory.map((entry) => `<li><strong>${escapeHtml(adminCapabilityLabel(entry.capability))}</strong><span>${escapeHtml(formatDate(entry.grantedAt))}${entry.revokedAt ? ` · widerrufen ${escapeHtml(formatDate(entry.revokedAt))}` : " · aktiv"}</span></li>`).join("")}</ol></section>${passwordForm}<section class="content-section sensitive"><div class="section-heading"><h2>Sicherheitsaktionen</h2></div>${statusForm}${deleteForm}<p class="muted">Rollen- und Berechtigungsänderungen widerrufen aktive Sitzungen.</p></section>`;
};

const auditContent = (
  entries: readonly AdminAuditEntry[],
  query: URLSearchParams,
  nextCursor?: string,
): string => {
  const rows =
    entries.length === 0
      ? '<div class="empty-state"><strong>Keine Protokolleinträge gefunden</strong></div>'
      : `<div class="table-wrap"><table class="audit-table"><thead><tr><th scope="col">Zeitpunkt</th><th scope="col">Ereignis</th><th scope="col">Ausgeführt von</th><th scope="col">Ziel</th><th scope="col">Ergebnis</th><th scope="col">Vorgang</th><th scope="col">Details</th></tr></thead><tbody>${entries
          .map(
            (entry) =>
              `<tr><td data-label="Zeitpunkt">${escapeHtml(formatDate(entry.timestampUtc))}</td><td data-label="Ereignis">${escapeHtml(adminAuditEventTypeLabel(entry.eventType))}</td><td data-label="Ausgeführt von" class="order-reference">${escapeHtml(entry.actorId)}</td><td data-label="Ziel" class="order-reference">${escapeHtml(`${adminEntityTypeLabel(entry.entityType)}: ${entry.entityId}`)}</td><td data-label="Ergebnis"><span class="status status-${entry.outcome.toLowerCase()}">${escapeHtml(adminAuditOutcomeLabel(entry.outcome))}</span></td><td data-label="Vorgang">${escapeHtml(adminAuditCodeLabel(entry.reasonCode))}</td><td data-label="Details">${escapeHtml(formatAdminAuditSafeDetails(entry.safeDetails))}</td></tr>`,
          )
          .join("")}</tbody></table></div>`;
  const next = nextCursor
    ? (() => {
        const value = new URLSearchParams(query);
        value.set("cursor", nextCursor);
        return `<a class="pagination" href="/admin/audit?${escapeHtml(value.toString())}">Weitere Einträge</a>`;
      })()
    : "";
  return `${pageActionBar("Audit-Protokoll", "Sicherheitsnachweise · Berliner Zeit")}<form class="filter-bar audit-filter" aria-label="Audit-Filter" method="get" action="/admin/audit"><label>Von<input type="date" name="from" value="${escapeHtml(query.get("from") ?? "")}"></label><label>Bis<input type="date" name="to" value="${escapeHtml(query.get("to") ?? "")}"></label><label>Ereignistyp<input name="event_type" maxlength="100" value="${escapeHtml(query.get("event_type") ?? "")}"></label><label>Ergebnis<select name="outcome"><option value="">Alle</option>${(["SUCCEEDED", "FAILED", "DENIED"] as const).map((value) => `<option value="${value}"${query.get("outcome") === value ? " selected" : ""}>${escapeHtml(adminAuditOutcomeLabel(value))}</option>`).join("")}</select></label><label>Ausgeführt-von-ID<input name="actor_id" maxlength="36" value="${escapeHtml(query.get("actor_id") ?? "")}"></label><label>Ziel-ID<input name="entity_id" maxlength="36" value="${escapeHtml(query.get("entity_id") ?? "")}"></label><label>Vorgangscode<input name="reason_code" maxlength="100" value="${escapeHtml(query.get("reason_code") ?? "")}"></label><div class="audit-filter-actions"><button type="submit">${icon("filter")} Filtern</button><a class="button-quiet" href="/admin/audit">Zurücksetzen</a></div></form><section class="content-section audit-section"><div class="section-heading"><h2>Einträge</h2><span>${entries.length} ${entries.length === 1 ? "Eintrag" : "Einträge"} auf dieser Seite</span></div>${rows}${next}</section>`;
};
const roleOptions = (selected?: AdminRole | null): string =>
  adminRoles
    .map(
      (role) =>
        `<option value="${role}"${selected === role ? " selected" : ""}>${escapeHtml(adminRoleLabel(role))}</option>`,
    )
    .join("");
const capabilityList = (capabilities: readonly AdminCapability[]): string =>
  capabilities.length === 0
    ? '<div class="empty-state"><strong>Keine Berechtigungen</strong></div>'
    : `<ul class="capability-list">${capabilities.map((capability) => `<li><span>${escapeHtml(adminCapabilityLabel(capability))}</span></li>`).join("")}</ul>`;
const errorContent = (message: string): string =>
  `<div class="notice notice-error"><strong>KeyRaNo Admin</strong><p>${escapeHtml(message)}</p></div>`;
const requiredSecret = (value: string | undefined): string => {
  if (!value) throw new Error("Admin CSRF secret unavailable");
  return value;
};
