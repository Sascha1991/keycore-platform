import { setTimeout as delay } from "node:timers/promises";

import {
  SupplierError,
  currency,
  money,
  offerId,
  productId,
  regionCode,
  supplierId,
  supplierOfferId,
  supplierProductId,
  type Availability,
  type NormalizedSupplierOffer,
  type NormalizedSupplierProduct,
  type Page,
  type PageRequest,
  type RegionEvidence,
  type RegionSemantic,
  type SupplierProductId,
} from "../../../packages/platform/src/contracts.js";
import type {
  CatalogOfferDiscoveryPort,
  CatalogSyncSource,
} from "../../../packages/platform/src/catalog/synchronization.js";
import { classifyKinguinCatalogProduct } from "./kinguin-catalog-categories.js";
import {
  FetchKinguinHttpTransport,
  KinguinHttpClient,
  createKinguinConfigFromEnv,
  mapRegionEvidence,
  type KinguinHttpTransport,
} from "./kinguin-supplier.js";

export const kinguinSandboxBase = "https://gateway.sandbox.kinguin.net/esa/api";
const catalogPath = "/v2/products";
const operation = "kinguinCatalogV2";
const identity = {
  contractVersion: { major: 2, minor: 0 },
  displayName: "Kinguin",
  supplierId: supplierId("kinguin"),
};
// Verified against Kinguin Sandbox GET /v1/regions. Unlisted regions are not
// inferred from their labels (e.g. "Other" and "Rest of the world").
const verifiedRegions = new Map<
  number,
  {
    semantic: RegionSemantic;
    labels: readonly string[];
  }
>([
  [
    2,
    { semantic: "EU_INCLUDING_DE", labels: ["europe", "eu", "european union"] },
  ],
  [
    3,
    { semantic: "REGION_FREE", labels: ["region free", "global", "worldwide"] },
  ],
  [13, { semantic: "DE", labels: ["germany", "deutschland", "de"] }],
  [23, { semantic: "INCOMPATIBLE", labels: ["eu without germany"] }],
  [27, { semantic: "EU_INCLUDING_DE", labels: ["european union", "eu"] }],
  [
    42,
    { semantic: "EU_INCLUDING_DE", labels: ["european union + uk", "eu + uk"] },
  ],
]);
export const kinguinCatalogRegionSemantics = [...verifiedRegions].map(
  ([id, { semantic }]) => ({
    semantic,
    supplierId: identity.supplierId,
    supplierRegionId: String(id),
  }),
);
type JsonRecord = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nonnegativeInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(value);
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
const labels = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value
        .filter(
          (item): item is string =>
            typeof item === "string" && item.length <= 80,
        )
        .slice(0, 40)
    : [];
const fail = (category: "INVALID_RESPONSE" | "REJECTED") =>
  new SupplierError({ category, operation, supplierId: identity.supplierId });

export const createKinguinSandboxCatalogClient = (
  apiKey: string,
  delegate: KinguinHttpTransport = new FetchKinguinHttpTransport(),
): KinguinHttpClient => {
  let sent = false;
  return new KinguinHttpClient(
    {
      ...createKinguinConfigFromEnv({}),
      apiKeySecretName: "KINGUIN_SANDBOX_API_KEY",
      baseUrl: kinguinSandboxBase,
      environment: "SANDBOX",
      maxResponseBytes: 4 * 1024 * 1024,
      timeoutMs: 15_000,
    },
    {
      getSecret: async (name) =>
        name === "KINGUIN_SANDBOX_API_KEY" ? apiKey : null,
    },
    {
      send: async (request) => {
        if (
          request.method !== "GET" ||
          request.path !== kinguinSandboxBase + catalogPath ||
          request.body !== undefined
        ) {
          throw fail("REJECTED");
        }
        if (sent) await delay(250);
        sent = true;
        const response = await delegate.send(request);
        if (response.status >= 300 && response.status < 400)
          throw fail("REJECTED");
        return response;
      },
    },
  );
};

interface CatalogProductAndOffers {
  readonly legacyId: number;
  readonly record: NormalizedSupplierProduct;
  readonly offers: readonly NormalizedSupplierOffer[];
}

interface CatalogPageV2 {
  readonly entries: readonly CatalogProductAndOffers[];
  readonly totalElements: number;
  readonly totalPages: number;
}

export class KinguinCatalogV2
  implements CatalogSyncSource, CatalogOfferDiscoveryPort
{
  public readonly identity = identity;
  public readonly capabilities = { supportsDeltaCatalog: false };
  private readonly offers = new Map<
    SupplierProductId,
    readonly NormalizedSupplierOffer[]
  >();
  private readonly seenProducts = new Set<SupplierProductId>();
  private nextPage = 1;
  private lastLegacyId = 0;
  private totalElements: number | undefined;

  public constructor(
    private readonly client: KinguinHttpClient,
    private readonly maxPages = 5_000,
    private readonly now = () => new Date(),
  ) {}

  public async probe(limit = 10) {
    const page = await this.readPage(1, limit);
    return {
      totalElements: page.totalElements,
      sampled: page.entries.length,
      classified: page.entries.filter(
        ({ record }) => record.catalogCategories?.length,
      ).length,
      offers: page.entries.reduce(
        (count, entry) => count + entry.offers.length,
        0,
      ),
    };
  }

  public async listCatalog(
    request: PageRequest,
  ): Promise<Page<NormalizedSupplierProduct>> {
    if (request.cursor === undefined) {
      this.nextPage = 1;
      this.lastLegacyId = 0;
      this.totalElements = undefined;
      this.seenProducts.clear();
    } else if (request.cursor !== `kinguin-v2:${this.nextPage}`) {
      throw fail("INVALID_RESPONSE");
    }

    const number = this.nextPage;
    const page = await this.readPage(number, request.limit);
    // An empty or partial snapshot must never trigger stale deactivation.
    if (!page.totalElements || page.totalPages > this.maxPages)
      throw fail("REJECTED");
    if (
      this.totalElements !== undefined &&
      this.totalElements !== page.totalElements
    ) {
      throw fail("INVALID_RESPONSE");
    }
    this.totalElements = page.totalElements;
    this.offers.clear();
    for (const entry of page.entries) {
      const id = entry.record.supplierProductId;
      if (entry.legacyId <= this.lastLegacyId || this.seenProducts.has(id)) {
        throw fail("INVALID_RESPONSE");
      }
      this.lastLegacyId = entry.legacyId;
      this.seenProducts.add(id);
      this.offers.set(id, entry.offers);
    }
    this.nextPage = number + 1;
    return {
      items: page.entries.map((entry) => entry.record),
      ...(number < page.totalPages
        ? { nextCursor: `kinguin-v2:${this.nextPage}` }
        : {}),
    };
  }

  public async listOffersForProduct({
    product,
  }: {
    readonly product: NormalizedSupplierProduct;
  }) {
    const offers = this.offers.get(product.supplierProductId);
    if (!offers) throw fail("INVALID_RESPONSE");
    return offers;
  }

  private async readPage(
    number: number,
    limit: number,
  ): Promise<CatalogPageV2> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw fail("REJECTED");
    const payload = await this.client.requestJson({
      method: "GET",
      operation,
      path: catalogPath,
      query: { page: number, limit, sortBy: "kinguinId", sortType: "asc" },
    });
    if (!isRecord(payload) || !isRecord(payload.page))
      throw fail("INVALID_RESPONSE");
    const {
      totalElements,
      totalPages,
      size,
      number: actualPage,
    } = payload.page;
    if (
      !nonnegativeInt(totalElements) ||
      !nonnegativeInt(totalPages) ||
      size !== limit ||
      actualPage !== number ||
      totalPages !== Math.ceil(totalElements / limit) ||
      number > Math.max(totalPages, 1)
    ) {
      throw fail("INVALID_RESPONSE");
    }
    const products = isRecord(payload._embedded)
      ? payload._embedded.products
      : totalElements === 0 && payload._embedded === undefined
        ? []
        : undefined;
    const expected = Math.min(
      limit,
      Math.max(0, totalElements - (number - 1) * limit),
    );
    if (!Array.isArray(products) || products.length !== expected)
      throw fail("INVALID_RESPONSE");
    const now = this.now();
    return {
      entries: products.map((product) => normalize(product, now)),
      totalElements,
      totalPages,
    };
  }
}

const stock = (quantity: unknown, preorder: boolean): Availability =>
  preorder
    ? "PREORDER"
    : !nonnegativeInt(quantity)
      ? "UNKNOWN"
      : quantity === 0
        ? "OUT_OF_STOCK"
        : quantity < 10
          ? "LIMITED"
          : "IN_STOCK";

const regionEvidence = (product: JsonRecord): RegionEvidence => {
  const countryLimitation = Array.isArray(product.countryLimitation)
    ? product.countryLimitation
        .filter(
          (entry): entry is string =>
            typeof entry === "string" && /^[a-z]{2}$/iu.test(entry),
        )
        .map((entry) => entry.toUpperCase())
    : [];
  const validCountries =
    Array.isArray(product.countryLimitation) &&
    countryLimitation.length === product.countryLimitation.length;
  const regionId =
    nonnegativeInt(product.regionId) && product.regionId > 0
      ? product.regionId
      : undefined;
  const activationDetails = text(product.activationDetails);
  const regionalLimitations = text(product.regionalLimitations);
  const region =
    regionId === undefined ? undefined : verifiedRegions.get(regionId);
  const reportedRegion = regionalLimitations?.trim().toLowerCase();
  if (regionId === 23 && !countryLimitation.includes("DE"))
    countryLimitation.push("DE");
  const evidence = mapRegionEvidence({
    countryLimitation,
    ...(regionId ? { regionId } : {}),
    ...(activationDetails ? { activationDetails } : {}),
    ...(regionalLimitations ? { regionalLimitations } : {}),
  });
  return {
    ...evidence,
    allowedCountries: region?.semantic === "DE" ? [regionCode("DE")] : [],
    hasMissingValues: !validCountries || !regionId || !activationDetails,
    hasContradictoryEvidence:
      evidence.hasContradictoryEvidence ||
      (region !== undefined &&
        reportedRegion !== undefined &&
        !region.labels.includes(reportedRegion)),
    requiresForeignAccount: activationDetails
      ? evidence.requiresForeignAccount
      : "UNKNOWN",
    requiresVpn: activationDetails ? evidence.requiresVpn : "UNKNOWN",
  };
};

const price = (value: unknown) => {
  const input =
    typeof value === "number" || typeof value === "string" ? String(value) : "";
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/u.exec(input);
  if (!match?.[1]) throw fail("INVALID_RESPONSE");
  return money(
    BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0")),
    currency("EUR"),
  );
};

const hasCompleteOffers = (product: JsonRecord, offers: unknown[]): boolean => {
  if (
    product.offersCount === undefined ||
    product.offersCount === offers.length
  )
    return true;
  // The sandbox list and detail can both undercount their inline offers.
  // Only accept the extra entries if quantities account for all product stock.
  if (
    !nonnegativeInt(product.offersCount) ||
    product.offersCount === 0 ||
    product.offersCount > offers.length ||
    !nonnegativeInt(product.totalQty)
  )
    return false;
  let total = 0;
  for (const offer of offers) {
    if (!isRecord(offer) || !nonnegativeInt(offer.qty)) return false;
    total += offer.qty;
  }
  return total === product.totalQty;
};

const normalize = (value: unknown, now: Date): CatalogProductAndOffers => {
  if (
    !isRecord(value) ||
    !identifier(value.productId) ||
    !nonnegativeInt(value.kinguinId) ||
    !value.kinguinId
  ) {
    throw fail("INVALID_RESPONSE");
  }
  const title = text(value.name) ?? text(value.originalName);
  const changedAt = new Date(text(value.updatedAt) ?? "");
  const preorder = value.isPreorder === true;
  if (
    !title ||
    title.length > 500 ||
    !Number.isFinite(changedAt.getTime()) ||
    !Array.isArray(value.offers) ||
    !hasCompleteOffers(value, value.offers)
  ) {
    throw fail("INVALID_RESPONSE");
  }
  const platform = text(value.platform);
  const {
    categories,
    productType,
    platform: canonicalPlatform,
  } = classifyKinguinCatalogProduct({
    tags: labels(value.tags),
    genres: labels(value.genres),
    ...(platform ? { platform } : {}),
    isPreorder: preorder,
    title,
  });
  const reference = supplierProductId(value.productId);
  const legacyId = value.kinguinId;
  const internalRef = productId(`supplier:kinguin:${reference}`);
  const evidence = regionEvidence(value);
  const seenOffers = new Set<string>();
  const offers = value.offers.map((offer: unknown): NormalizedSupplierOffer => {
    if (
      !isRecord(offer) ||
      !identifier(offer.offerId) ||
      seenOffers.has(offer.offerId)
    )
      throw fail("INVALID_RESPONSE");
    seenOffers.add(offer.offerId);
    const currentPrice = price(offer.price);
    const offerRef = supplierOfferId(offer.offerId);
    const offerPreorder = preorder || offer.isPreorder === true;
    return {
      capturedAt: now,
      offer: {
        // KeyRaNo's normal delivery path handles text keys, not image-only stock.
        availability: stock(offer.textQty, offerPreorder),
        currentPrice,
        germanyCompatibility: "REVIEW_REQUIRED",
        offerId: offerId(`supplier:kinguin:${offerRef}`),
        productId: internalRef,
      },
      regionEvidence: evidence,
      supplier: identity,
      supplierOfferId: offerRef,
      supplierProductId: reference,
      supplierReferenceMetadata: {
        isPreorder: offerPreorder,
        kinguinId: legacyId,
        productId: reference,
        textQty: nonnegativeInt(offer.textQty) ? offer.textQty : null,
      },
    };
  });
  return {
    legacyId,
    offers,
    record: {
      catalogCategories: categories,
      changedAt,
      lifecycle: stock(value.totalQty, preorder),
      product: {
        platforms: [canonicalPlatform],
        productId: internalRef,
        title,
        type: productType,
      },
      supplier: identity,
      supplierProductId: reference,
      supplierReferenceMetadata: { kinguinId: legacyId, productId: reference },
    },
  };
};
