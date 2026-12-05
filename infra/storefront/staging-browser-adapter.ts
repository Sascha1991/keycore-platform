import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";

import {
  correlationId,
  customerId,
  orderId,
  orderLineId,
  type AuthenticatedCustomerPrincipal,
  type CorrelationId,
  type CustomerInvoiceAccessService,
  type CustomerAccountService,
  type CustomerOrderClaimResult,
  type CustomerId,
  type OrderId,
  type ProductKeyVaultService,
  type PromotionRepository,
  type SupportCaseCategory,
  type SupportCaseService,
} from "../../packages/platform/src/contracts.js";
import { publishableStagingCatalog } from "./staging-catalog.js";
import type { StagingKinguinPreviewReader } from "./staging-kinguin-preview.js";
import {
  type StagingCheckoutPort,
  type StagingPaymentOutcome,
} from "./staging-checkout.js";

export interface StagingStorefrontRequest {
  readonly method: "GET" | "POST" | string;
  readonly path: string;
  readonly body: string;
  readonly timestamp: string;
  readonly signature: string;
  readonly origin: string;
  readonly wpUserId?: string | undefined;
  readonly customerId?: string | undefined;
  readonly csrfVerified?: boolean | undefined;
  readonly remoteAddress?: string | undefined;
}

export interface StagingStorefrontResponse {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface StagingGuestOrderClaimPort {
  claimGuestOrder(input: {
    readonly claimCode: string;
    readonly correlationId: CorrelationId;
    readonly principal: AuthenticatedCustomerPrincipal;
  }): Promise<CustomerOrderClaimResult>;
}

export interface StagingStorefrontBridgeOptions {
  readonly accountService: CustomerAccountService;
  readonly invoiceAccessService: CustomerInvoiceAccessService;
  readonly vaultService: ProductKeyVaultService;
  readonly checkout: StagingCheckoutPort;
  readonly guestOrderClaim: StagingGuestOrderClaimPort;
  readonly promotions?: Pick<PromotionRepository, "quote">;
  readonly storefrontAvailable?: () => Promise<boolean>;
  readonly kinguinPreview?: StagingKinguinPreviewReader;
  readonly supportService?: SupportCaseService;
  readonly sendSupportConfirmation?: (
    recipient: CustomerId,
    caseId: string,
  ) => Promise<{ readonly status: "ACCEPTED" | "FAILED" }>;
  readonly sharedSecret: string;
  readonly allowedOrigin: string;
  readonly identityMappings: ReadonlyMap<string, CustomerId>;
  readonly orderLines: ReadonlyMap<
    string,
    { customerId: CustomerId; orderLineId: string }
  >;
  readonly revealPurchasedKey?: (input: {
    customerId: CustomerId;
    orderId: OrderId;
    correlationId: CorrelationId;
  }) => Promise<Uint8Array | null>;
  readonly now?: (() => Date) | undefined;
  readonly maxClockSkewMs?: number | undefined;
  readonly revealLimit?: number | undefined;
  readonly revealWindowMs?: number | undefined;
  readonly claimLimit?: number | undefined;
  readonly claimWindowMs?: number | undefined;
}

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Type": "application/json; charset=utf-8",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

export class StagingStorefrontBridge {
  private readonly now: () => Date;
  private readonly maxClockSkewMs: number;
  private readonly revealLimit: number;
  private readonly revealWindowMs: number;
  private readonly claimLimit: number;
  private readonly claimWindowMs: number;
  private readonly revealBuckets = new Map<
    string,
    { startsAt: number; count: number }
  >();
  private readonly claimBuckets = new Map<
    string,
    { startsAt: number; count: number }
  >();

  public constructor(private readonly options: StagingStorefrontBridgeOptions) {
    if (Buffer.byteLength(options.sharedSecret, "utf8") < 32) {
      throw new Error("Staging storefront bridge secret is too short");
    }
    const allowed = parseOrigin(options.allowedOrigin);
    if (!allowed || !isAllowedStagingOrigin(allowed)) {
      throw new Error("Explicit KeyRaNo staging origin is required");
    }
    this.now = options.now ?? (() => new Date());
    this.maxClockSkewMs = options.maxClockSkewMs ?? 60_000;
    this.revealLimit = options.revealLimit ?? 5;
    this.revealWindowMs = options.revealWindowMs ?? 60_000;
    this.claimLimit = options.claimLimit ?? 5;
    this.claimWindowMs = options.claimWindowMs ?? 60_000;
  }

  public async handle(
    request: StagingStorefrontRequest,
  ): Promise<StagingStorefrontResponse> {
    const respond = (statusCode: number, payload: unknown) =>
      this.respond(statusCode, payload, request.signature);
    const authenticated = this.authenticateAdapter(request);
    if (!authenticated)
      return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });

    if (request.method === "GET" && request.path === "/v1/storefront-status") {
      return respond(200, {
        status: (await this.storefrontAvailable()) ? "ONLINE" : "MAINTENANCE",
      });
    }

    if (request.method === "GET" && request.path === "/v1/catalog") {
      return respond(200, {
        products: publishableStagingCatalog().map((product) => ({
          activation: product.activation,
          categorySlug: "games",
          currency: product.currency,
          description: product.description,
          platform: product.platform,
          priceMinor: product.priceMinor,
          publicationStatus: "PUBLISHABLE",
          publicReference: product.publicReference,
          region: product.region,
          title: product.title,
        })),
        status: "OK",
      });
    }

    if (
      this.options.storefrontAvailable &&
      !(await this.storefrontAvailable())
    ) {
      return respond(503, { code: "STOREFRONT_MAINTENANCE", status: "ERROR" });
    }

    const previewPath = "/v1/kinguin-sandbox-preview";
    if (
      request.method === "GET" &&
      (request.path === previewPath ||
        request.path.startsWith(previewPath + "/"))
    ) {
      const preview = this.options.kinguinPreview;
      if (
        request.path === previewPath ||
        request.path === previewPath + "/menu"
      ) {
        const menu = request.path.endsWith("/menu");
        const data = await (menu
          ? preview?.storefrontPreview()
          : preview?.storefrontThumbnails());
        if (!data)
          return respond(503, {
            code: "KINGUIN_PREVIEW_UNAVAILABLE",
            status: "ERROR",
          });
        return respond(200, {
          status: "OK",
          ...(menu ? { facets: data.facets } : data),
        });
      }

      const id = request.path.slice(previewPath.length + 1);
      const detail = /^[a-f0-9]{24}$/u.test(id)
        ? await preview?.storefrontProduct(id)
        : null;
      return detail
        ? respond(200, { status: "OK", ...detail })
        : respond(404, unavailable());
    }

    if (request.method === "POST" && request.path === "/v1/promotions/quote") {
      if (!request.csrfVerified || !this.options.promotions)
        return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
      const input = parsePromotionQuoteBody(request.body);
      const product = input
        ? publishableStagingCatalog().find(
            (candidate) => candidate.publicReference === input.productReference,
          )
        : undefined;
      if (!input || !product || input.baseAmountMinor !== product.priceMinor)
        return respond(400, {
          code: "PROMOTION_REQUEST_INVALID",
          status: "ERROR",
        });
      const quote = await this.options.promotions.quote(
        {
          baseAmountMinor: BigInt(input.baseAmountMinor),
          code: input.code,
          currency: "EUR",
          maximumDiscountMinor: 299n,
          productId: product.productId,
        },
        this.now(),
      );
      return quote
        ? respond(200, {
            code: quote.code,
            discountAmountMinor: quote.discountAmountMinor.toString(),
            finalAmountMinor: quote.finalAmountMinor.toString(),
            status: "APPLICABLE",
          })
        : respond(422, { code: "PROMOTION_NOT_APPLICABLE", status: "ERROR" });
    }

    if (request.method === "POST" && request.path === "/v1/checkout") {
      if (!request.csrfVerified) {
        return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
      }
      const command = parseCheckoutBody(request.body);
      if (!command) {
        return respond(400, {
          code: "CHECKOUT_REQUEST_INVALID",
          status: "ERROR",
        });
      }
      const principal = this.resolvePrincipal(request);
      if (command.checkoutMode === "ACCOUNT" && !principal) {
        return respond(401, {
          code: "AUTHENTICATION_REQUIRED",
          status: "ERROR",
        });
      }
      if (command.checkoutMode === "GUEST" && principal) {
        return respond(400, {
          code: "CHECKOUT_REQUEST_INVALID",
          status: "ERROR",
        });
      }
      const result =
        command.checkoutMode === "ACCOUNT"
          ? await this.options.checkout.checkout({
              ...command,
              customerId: requiredPrincipal(principal).customerId,
            })
          : await this.options.checkout.checkout(command);
      const statusCode =
        result.status === "CAPTURED" || result.status === "IDEMPOTENT"
          ? 200
          : result.status === "FAILED"
            ? 402
            : result.status === "CANCELLED"
              ? 409
              : result.status === "DENIED"
                ? 422
                : 503;
      return respond(statusCode, result);
    }

    const principal = this.resolvePrincipal(request);
    if (!principal) {
      return respond(401, {
        code: "AUTHENTICATION_REQUIRED",
        status: "ERROR",
      });
    }
    const requestCorrelationId = correlationId(`storefront-${randomUUID()}`);

    if (request.method === "POST" && request.path === "/v1/account/claim") {
      if (!request.csrfVerified) {
        return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
      }
      const command = parseGuestClaimBody(request.body);
      if (!command) {
        return respond(400, { code: "CLAIM_INVALID", status: "ERROR" });
      }
      if (!this.claimAllowed(principal.customerId)) {
        return respond(429, { code: "RATE_LIMITED", status: "ERROR" });
      }
      try {
        const result = await this.options.guestOrderClaim.claimGuestOrder({
          claimCode: command.claimCode,
          correlationId: requestCorrelationId,
          principal,
        });
        if (result.status !== "CLAIMED") {
          return respond(409, { code: "CLAIM_INVALID", status: "ERROR" });
        }
        return respond(200, { status: "CLAIMED" });
      } catch {
        return respond(503, {
          code: "TEMPORARILY_UNAVAILABLE",
          status: "ERROR",
        });
      }
    }

    if (request.path === "/v1/account/support") {
      if (!this.options.supportService) return respond(503, unavailable());
      if (request.method === "GET") {
        const result = await this.options.supportService.listCustomerCases({
          principal,
        });
        if (result.status !== "LISTED") return respond(404, unavailable());
        return respond(200, {
          cases: result.page.items,
          nextCursor: result.page.nextCursor,
          status: "OK",
        });
      }
      if (request.method === "POST") {
        if (!request.csrfVerified)
          return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
        const command = parseSupportCreateBody(request.body);
        if (!command)
          return respond(400, {
            code: "SUPPORT_REQUEST_INVALID",
            status: "ERROR",
          });
        const result = await this.options.supportService.createCustomerCase({
          ...command,
          correlationId: requestCorrelationId,
          principal,
        });
        if (result.status !== "CREATED")
          return respond(
            result.code === "RESOURCE_NOT_AVAILABLE" ? 404 : 400,
            unavailable(),
          );
        const delivery = await this.options
          .sendSupportConfirmation?.(
            principal.customerId,
            result.detail.case.id,
          )
          .catch(() => ({ status: "FAILED" as const }));
        return respond(201, {
          case: result.detail.case,
          emailAccepted: delivery?.status === "ACCEPTED",
          status: "CREATED",
        });
      }
      return respond(404, unavailable());
    }

    const supportMatch =
      /^\/v1\/account\/support\/([0-9a-f-]{36})(\/reply)?$/iu.exec(
        request.path,
      );
    if (supportMatch?.[1]) {
      if (!this.options.supportService) return respond(503, unavailable());
      if (request.method === "GET" && !supportMatch[2]) {
        const result = await this.options.supportService.getCustomerCase({
          caseId: supportMatch[1],
          principal,
        });
        return result.status === "FOUND"
          ? respond(200, {
              case: result.detail.case,
              messages: result.detail.messages,
              status: "OK",
            })
          : respond(404, unavailable());
      }
      if (request.method === "POST" && supportMatch[2] === "/reply") {
        if (!request.csrfVerified)
          return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
        const command = parseSupportReplyBody(request.body);
        if (!command)
          return respond(400, {
            code: "SUPPORT_REQUEST_INVALID",
            status: "ERROR",
          });
        const result = await this.options.supportService.addCustomerReply({
          caseId: supportMatch[1],
          correlationId: requestCorrelationId,
          message: command.message,
          principal,
        });
        return result.status === "FOUND"
          ? respond(200, { status: "UPDATED" })
          : respond(
              result.code === "RESOURCE_NOT_AVAILABLE" ? 404 : 409,
              unavailable(),
            );
      }
      return respond(404, unavailable());
    }

    if (request.method === "GET" && request.path === "/v1/account/orders") {
      const result = await this.options.accountService.listOwnedOrders({
        correlationId: requestCorrelationId,
        principal,
      });
      if (result.status !== "OK") return respond(404, unavailable());
      return respond(200, {
        orders: result.page.orders.map((order) => ({
          createdAt: order.createdAt,
          currency: order.currency,
          fulfillmentAvailable: order.fulfillmentAvailable,
          fulfillmentStatus: order.fulfillmentStatus,
          orderId: order.orderId,
          productTitle: order.productTitle ?? "Digitales Produkt",
          status: order.status,
          totalMinor: order.total.amountMinor.toString(),
        })),
        status: "OK",
      });
    }

    const match =
      /^\/v1\/account\/orders\/([0-9a-f-]{36})(\/(?:reveal|invoice))?$/iu.exec(
        request.path,
      );
    if (!match?.[1]) return respond(404, unavailable());
    const requestedOrderId = match[1];
    let detail;
    try {
      detail = await this.options.accountService.getOwnedOrderDetail({
        correlationId: requestCorrelationId,
        orderId: requestedOrderId,
        principal,
      });
    } catch {
      return respond(503, {
        code: "TEMPORARILY_UNAVAILABLE",
        status: "ERROR",
      });
    }
    if (detail.status !== "OK") return respond(404, unavailable());

    if (request.method === "GET" && !match[2]) {
      const order = detail.order;
      return respond(200, {
        order: {
          activationInstructions: order.activationInstructions,
          createdAt: order.createdAt,
          currency: order.currency,
          fulfillment: order.fulfillment,
          invoice: order.invoice,
          orderId: order.orderId,
          paymentStatus: order.paymentStatus,
          procurementStatus: order.procurementStatus,
          productTitle: order.productTitle ?? "Digitales Produkt",
          status: order.status,
          totalMinor: order.total.amountMinor.toString(),
          updatedAt: order.updatedAt,
        },
        status: "OK",
      });
    }

    if (request.method === "POST" && match[2] === "/invoice") {
      if (!request.csrfVerified) {
        return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
      }
      if (request.body !== "") {
        return respond(400, { code: "BAD_REQUEST", status: "ERROR" });
      }
      try {
        const result =
          await this.options.invoiceAccessService.getInvoiceDocument({
            correlationId: requestCorrelationId,
            orderId: requestedOrderId,
            principal,
          });
        if (result.status !== "OK") return respond(404, unavailable());
        return respond(200, {
          document: {
            body: Buffer.from(result.bytes).toString("base64"),
            contentType: result.contentType,
            encoding: "base64",
          },
          status: "AVAILABLE",
        });
      } catch {
        return respond(503, {
          code: "TEMPORARILY_UNAVAILABLE",
          status: "ERROR",
        });
      }
    }

    if (request.method !== "POST" || match[2] !== "/reveal") {
      return respond(404, unavailable());
    }
    if (!request.csrfVerified) {
      return respond(403, { code: "ACCESS_DENIED", status: "ERROR" });
    }
    if (request.body !== "") {
      return respond(400, { code: "BAD_REQUEST", status: "ERROR" });
    }
    if (!detail.order.fulfillment?.keyAccessAvailable) {
      return respond(409, { code: "KEY_NOT_AVAILABLE", status: "ERROR" });
    }
    if (!this.revealAllowed(principal.customerId, requestedOrderId)) {
      return respond(429, { code: "RATE_LIMITED", status: "ERROR" });
    }
    const binding = this.options.orderLines.get(requestedOrderId);
    if (binding && binding.customerId !== principal.customerId) {
      return respond(404, unavailable());
    }

    let revealed: Uint8Array | null = null;
    try {
      revealed = binding
        ? await this.options.vaultService.retrieveForAuthorizedReveal({
            actor: { id: principal.customerId, type: "CUSTOMER" },
            correlationId: requestCorrelationId,
            customerId: principal.customerId,
            orderLineId: orderLineId(binding.orderLineId),
            reasonCode: "CUSTOMER_EXPLICIT_BROWSER_REVEAL",
          })
        : ((await this.options.revealPurchasedKey?.({
            correlationId: requestCorrelationId,
            customerId: principal.customerId,
            orderId: orderId(requestedOrderId),
          })) ?? null);
      if (!revealed) return respond(404, unavailable());
      const value = Buffer.from(
        revealed.buffer,
        revealed.byteOffset,
        revealed.byteLength,
      ).toString("utf8");
      if (!value.startsWith("SYNTHETIC_"))
        throw new Error("Non-synthetic reveal blocked");
      return respond(200, { status: "REVEALED", value });
    } catch {
      return respond(404, unavailable());
    } finally {
      if (revealed)
        Buffer.from(
          revealed.buffer,
          revealed.byteOffset,
          revealed.byteLength,
        ).fill(0);
    }
  }

  private async storefrontAvailable(): Promise<boolean> {
    try {
      return (await this.options.storefrontAvailable?.()) === true;
    } catch {
      return false;
    }
  }

  private authenticateAdapter(request: StagingStorefrontRequest): boolean {
    const timestamp = Date.parse(request.timestamp);
    if (
      !Number.isFinite(timestamp) ||
      Math.abs(this.now().getTime() - timestamp) > this.maxClockSkewMs
    ) {
      return false;
    }
    const origin = parseOrigin(request.origin);
    if (!origin || origin !== parseOrigin(this.options.allowedOrigin))
      return false;
    const expected = signStagingStorefrontRequest(
      this.options.sharedSecret,
      request,
    );
    return constantTimeEqual(expected, request.signature);
  }

  private resolvePrincipal(request: StagingStorefrontRequest) {
    if (!request.wpUserId || !request.customerId) return null;
    const mapped = this.options.identityMappings.get(request.wpUserId);
    if (!mapped || mapped !== request.customerId) return null;
    return {
      authenticationContext: {
        assurance: "AUTHENTICATED" as const,
        provider: "WOOCOMMERCE" as const,
      },
      customerId: customerId(request.customerId),
    };
  }

  private revealAllowed(owner: CustomerId, order: string): boolean {
    const key = `${owner}:${order}`;
    const now = this.now().getTime();
    const current = this.revealBuckets.get(key);
    if (!current || now - current.startsAt >= this.revealWindowMs) {
      this.revealBuckets.set(key, { count: 1, startsAt: now });
      return true;
    }
    if (current.count >= this.revealLimit) return false;
    this.revealBuckets.set(key, {
      count: current.count + 1,
      startsAt: current.startsAt,
    });
    return true;
  }

  private claimAllowed(owner: CustomerId): boolean {
    const now = this.now().getTime();
    const current = this.claimBuckets.get(owner);
    if (!current || now - current.startsAt >= this.claimWindowMs) {
      this.claimBuckets.set(owner, { count: 1, startsAt: now });
      return true;
    }
    if (current.count >= this.claimLimit) return false;
    this.claimBuckets.set(owner, {
      count: current.count + 1,
      startsAt: current.startsAt,
    });
    return true;
  }

  private respond(
    statusCode: number,
    payload: unknown,
    requestSignature: string,
  ): StagingStorefrontResponse {
    const body = JSON.stringify(payload);
    const timestamp = this.now().toISOString();
    return {
      body,
      headers: {
        ...privateHeaders,
        "X-KeyRaNo-Response-Timestamp": timestamp,
        "X-KeyRaNo-Response-Signature": signStagingStorefrontResponse(
          this.options.sharedSecret,
          timestamp,
          statusCode,
          body,
          requestSignature,
        ),
      },
      statusCode,
    };
  }
}

const parseGuestClaimBody = (
  body: string,
): { readonly claimCode: string } | null => {
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    const record = value as Record<string, unknown>;
    if (
      Object.keys(record).length !== 1 ||
      typeof record.claimCode !== "string" ||
      record.claimCode.length < 16 ||
      record.claimCode.length > 128
    ) {
      return null;
    }
    return { claimCode: record.claimCode };
  } catch {
    return null;
  }
};

const parseSupportCreateBody = (
  body: string,
): {
  readonly category: SupportCaseCategory;
  readonly orderId?: OrderId;
  readonly message: string;
} | null => {
  const record = parseObject(body);
  if (!record || !exactKeys(record, ["category", "message"], ["orderId"]))
    return null;
  if (
    typeof record.category !== "string" ||
    !supportCategories.includes(record.category as SupportCaseCategory) ||
    typeof record.message !== "string"
  )
    return null;
  if (
    record.orderId !== undefined &&
    (typeof record.orderId !== "string" || !uuidPattern.test(record.orderId))
  )
    return null;
  return {
    category: record.category as SupportCaseCategory,
    message: record.message,
    ...(typeof record.orderId === "string"
      ? { orderId: orderId(record.orderId) }
      : {}),
  };
};

const parseSupportReplyBody = (
  body: string,
): { readonly message: string } | null => {
  const record = parseObject(body);
  return record &&
    exactKeys(record, ["message"], []) &&
    typeof record.message === "string"
    ? { message: record.message }
    : null;
};

const parseObject = (body: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

const exactKeys = (
  record: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): boolean => {
  const keys = Object.keys(record);
  return (
    required.every((key) => keys.includes(key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
  );
};

const supportCategories: readonly SupportCaseCategory[] = [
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
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const signStagingStorefrontRequest = (
  secret: string,
  request: Omit<StagingStorefrontRequest, "signature">,
): string =>
  createHmac("sha256", secret)
    .update(
      [
        request.timestamp,
        request.method,
        request.path,
        request.origin,
        request.wpUserId ?? "",
        request.customerId ?? "",
        request.csrfVerified ? "1" : "0",
        createHash("sha256").update(request.body).digest("hex"),
      ].join("\n"),
    )
    .digest("base64url");

export const signStagingStorefrontResponse = (
  secret: string,
  timestamp: string,
  statusCode: number,
  body: string,
  requestSignature: string,
): string =>
  createHmac("sha256", secret)
    .update(
      `${timestamp}\n${statusCode}\n${requestSignature}\n${createHash("sha256").update(body).digest("hex")}`,
    )
    .digest("base64url");

const parseOrigin = (value: string): string | null => {
  try {
    const url = new URL(value);
    return url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
      ? null
      : url.origin.toLowerCase();
  } catch {
    return null;
  }
};

const isAllowedStagingOrigin = (origin: string): boolean =>
  origin === "https://staging.keyrano.de" ||
  origin === "https://staging.example.invalid" ||
  /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/u.test(origin);

const requiredPrincipal = <TPrincipal>(
  principal: TPrincipal | null,
): TPrincipal => {
  if (!principal) throw new Error("Authenticated principal is required");
  return principal;
};

const constantTimeEqual = (left: string, right: string): boolean => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

const unavailable = () => ({ code: "RESOURCE_NOT_AVAILABLE", status: "ERROR" });

const parseCheckoutBody = (
  body: string,
):
  | {
      readonly checkoutMode: "ACCOUNT";
      readonly checkoutCreatedAt: string;
      readonly checkoutToken: string;
      readonly currency: string;
      readonly expectedTotalMinor: string;
      readonly outcome: StagingPaymentOutcome;
      readonly productReference: string;
      readonly quantity: number;
    }
  | {
      readonly checkoutMode: "GUEST";
      readonly checkoutCreatedAt: string;
      readonly checkoutEmailNormalized: string;
      readonly checkoutToken: string;
      readonly currency: string;
      readonly expectedTotalMinor: string;
      readonly outcome: StagingPaymentOutcome;
      readonly productReference: string;
      readonly quantity: number;
    }
  | null => {
  try {
    const value = JSON.parse(body) as unknown;
    if (!isRecord(value)) return null;
    const commonKeys = [
      "checkoutCreatedAt",
      "checkoutMode",
      "checkoutToken",
      "currency",
      "expectedTotalMinor",
      "outcome",
      "productReference",
      ...(typeof value.promotionCode === "string" ? ["promotionCode"] : []),
      "quantity",
    ];
    if (
      (value.checkoutMode !== "ACCOUNT" && value.checkoutMode !== "GUEST") ||
      Object.keys(value).sort().join("\n") !==
        [
          ...commonKeys,
          ...(value.checkoutMode === "GUEST"
            ? ["checkoutEmailNormalized"]
            : []),
        ]
          .sort()
          .join("\n") ||
      typeof value.checkoutCreatedAt !== "string" ||
      typeof value.checkoutToken !== "string" ||
      typeof value.currency !== "string" ||
      typeof value.expectedTotalMinor !== "string" ||
      !isPaymentOutcome(value.outcome) ||
      typeof value.productReference !== "string" ||
      typeof value.quantity !== "number"
    ) {
      return null;
    }
    const common = {
      checkoutCreatedAt: value.checkoutCreatedAt,
      checkoutMode: value.checkoutMode,
      checkoutToken: value.checkoutToken,
      currency: value.currency,
      expectedTotalMinor: value.expectedTotalMinor,
      outcome: value.outcome,
      productReference: value.productReference,
      ...(typeof value.promotionCode === "string"
        ? { promotionCode: value.promotionCode }
        : {}),
      quantity: value.quantity,
    };
    if (value.checkoutMode === "ACCOUNT") {
      return { ...common, checkoutMode: "ACCOUNT" };
    }
    if (typeof value.checkoutEmailNormalized !== "string") return null;
    return {
      ...common,
      checkoutEmailNormalized: value.checkoutEmailNormalized,
      checkoutMode: "GUEST",
    };
  } catch {
    return null;
  }
};

const parsePromotionQuoteBody = (
  body: string,
): {
  readonly code: string;
  readonly productReference: string;
  readonly baseAmountMinor: number;
} | null => {
  try {
    const value = JSON.parse(body) as unknown;
    if (
      !isRecord(value) ||
      Object.keys(value).sort().join("\n") !==
        ["baseAmountMinor", "code", "currency", "productReference"].join(
          "\n",
        ) ||
      typeof value.code !== "string" ||
      typeof value.productReference !== "string" ||
      value.currency !== "EUR" ||
      typeof value.baseAmountMinor !== "string" ||
      !/^[1-9][0-9]{0,9}$/u.test(value.baseAmountMinor)
    )
      return null;
    return {
      baseAmountMinor: Number(value.baseAmountMinor),
      code: value.code,
      productReference: value.productReference,
    };
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isPaymentOutcome = (value: unknown): value is StagingPaymentOutcome =>
  value === "SUCCESS" || value === "FAILURE" || value === "CANCEL";
