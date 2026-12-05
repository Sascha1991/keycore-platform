import { describe, expect, it, vi } from "vitest";

import { CatalogSyncService } from "../../../packages/platform/src/contracts.js";
import { InMemoryCatalogSyncRepository } from "../../catalog/in-memory-catalog-repository.js";
import { classifyKinguinCatalogProduct } from "./kinguin-catalog-categories.js";
import {
  KinguinCatalogV2,
  createKinguinSandboxCatalogClient,
  kinguinSandboxBase,
} from "./kinguin-catalog-v2.js";
import {
  kinguinCatalogEligibility,
  localKinguinDatabaseUrl,
} from "./kinguin-local-import.js";

const game = {
  productId: "catalog-game-a",
  kinguinId: 51,
  name: "Synthetic Strategy Game",
  tags: ["base"],
  genres: ["Strategy", "FPS", "Shooter"],
  platform: "PC Steam",
  updatedAt: "2026-10-16T11:24:08.015+00:00",
  regionId: 3,
  regionalLimitations: "REGION FREE",
  countryLimitation: [],
  activationDetails: "Activate the code in the launcher.",
  totalQty: 22,
  qty: 0,
  offers: [
    { offerId: "offer-text", price: 4.29, qty: 22, textQty: 7 },
    { offerId: "offer-image", price: 3, qty: 19, textQty: 0 },
  ],
};

const envelope = (
  number: number,
  size: number,
  totalElements: number,
  products: unknown[],
) => ({
  _embedded: { products },
  page: {
    number,
    size,
    totalElements,
    totalPages: Math.ceil(totalElements / size),
  },
});

const response = (body: unknown, status = 200) => ({
  body: JSON.stringify(body),
  headers: {},
  status,
});

const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("Missing catalog fixture");
  return value;
};

describe("Kinguin sandbox catalog", () => {
  it("uses the v2 HAL listing and discovers inline offers without a request per product", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(response(envelope(1, 1, 2, [game])))
      .mockResolvedValueOnce(
        response(
          envelope(2, 1, 2, [
            {
              ...game,
              productId: "catalog-voucher-b",
              kinguinId: 52,
              tags: ["prepaid"],
              countryLimitation: ["DE"],
              offers: [
                {
                  offerId: "offer-blocked",
                  price: "15.00",
                  qty: 3,
                  textQty: 3,
                },
              ],
            },
          ]),
        ),
      );
    const source = new KinguinCatalogV2(
      createKinguinSandboxCatalogClient("test-sandbox", { send }),
    );
    const first = await source.listCatalog({ limit: 1 });
    const product = required(first.items[0]);
    expect(product).toMatchObject({
      catalogCategories: [
        "games",
        "games-plattformen-pc-steam",
        "games-genres-strategie",
        "games-genres-shooter",
      ],
      lifecycle: "IN_STOCK",
      supplierReferenceMetadata: { kinguinId: 51, productId: "catalog-game-a" },
    });
    expect(await source.listOffersForProduct({ product })).toMatchObject([
      {
        offer: {
          availability: "LIMITED",
          currentPrice: { amountMinor: 429n, currency: "EUR" },
        },
      },
      { offer: { availability: "OUT_OF_STOCK" } },
    ]);
    expect(first.nextCursor).toBe("kinguin-v2:2");
    const second = await source.listCatalog({
      limit: 1,
      cursor: required(first.nextCursor),
    });
    expect(second.nextCursor).toBeUndefined();
    expect(second.items[0]?.catalogCategories).toEqual([
      "gutscheinkarten-prepaid",
      "gutscheinkarten-prepaid-gaming-steam",
    ]);
    const [offer] = await source.listOffersForProduct({
      product: required(second.items[0]),
    });
    expect(
      kinguinCatalogEligibility().evaluate({
        evidence: required(offer).regionEvidence,
        supplierId: source.identity.supplierId,
      }),
    ).toMatchObject({ decision: "BLOCKED", reasonCode: "REGION_DE_EXCLUDED" });
    expect(send.mock.calls).toHaveLength(2);
    for (const [index, [call]] of send.mock.calls.entries()) {
      expect(call).toMatchObject({
        method: "GET",
        path: kinguinSandboxBase + "/v2/products",
        query: {
          page: index + 1,
          limit: 1,
          sortBy: "kinguinId",
          sortType: "asc",
        },
        headers: { "X-Api-Key": "test-sandbox" },
      });
    }
  });

  it("allows documented region 3 with complete evidence but holds missing and contradictory information", async () => {
    const products = [
      game,
      {
        ...game,
        kinguinId: 52,
        productId: "missing",
        activationDetails: undefined,
      },
      {
        ...game,
        kinguinId: 53,
        productId: "conflict",
        regionalLimitations: "United States",
      },
      { ...game, kinguinId: 54, productId: "unknown", regionId: 401 },
      {
        ...game,
        kinguinId: 55,
        productId: "vpn",
        activationDetails: "Requires a VPN.",
      },
    ];
    const source = new KinguinCatalogV2(
      createKinguinSandboxCatalogClient("test-sandbox", {
        send: async () => response(envelope(1, 5, 5, products)),
      }),
    );
    const page = await source.listCatalog({ limit: 5 });
    const decisions = [];
    for (const product of page.items) {
      const [offer] = await source.listOffersForProduct({ product });
      decisions.push(
        kinguinCatalogEligibility().evaluate({
          evidence: required(offer).regionEvidence,
          supplierId: source.identity.supplierId,
        }).decision,
      );
    }
    expect(decisions).toEqual([
      "ALLOWED",
      "REVIEW_REQUIRED",
      "REVIEW_REQUIRED",
      "REVIEW_REQUIRED",
      "BLOCKED",
    ]);
  });

  it.each([
    [2, "Europe", [], "ALLOWED", "REGION_EU_ALLOWED"],
    [27, "EU", ["GB"], "ALLOWED", "REGION_EU_ALLOWED"],
    [42, "European Union + UK", [], "ALLOWED", "REGION_EU_ALLOWED"],
    [3, "Global", [], "ALLOWED", "REGION_FREE_ALLOWED"],
    [13, "Germany", [], "ALLOWED", "REGION_DE_ALLOWED"],
    [2, "EU", ["de"], "BLOCKED", "REGION_DE_EXCLUDED"],
    [3, "Global", ["DE"], "BLOCKED", "REGION_DE_EXCLUDED"],
    [23, "EU without Germany", [], "BLOCKED", "REGION_DE_EXCLUDED"],
    [
      2,
      "United States",
      [],
      "REVIEW_REQUIRED",
      "REGION_EVIDENCE_CONTRADICTORY",
    ],
    [3, "Global", [null], "REVIEW_REQUIRED", "REGION_EVIDENCE_MISSING"],
    [4, "Other", [], "REVIEW_REQUIRED", "REGION_UNKNOWN_VALUE"],
    [10, "Rest of the world", [], "REVIEW_REQUIRED", "REGION_UNKNOWN_VALUE"],
    [401, "Global", [], "REVIEW_REQUIRED", "REGION_UNKNOWN_VALUE"],
  ])(
    "uses region %s (%s) and explicit country exclusions",
    async (
      regionId,
      regionalLimitations,
      countryLimitation,
      decision,
      reasonCode,
    ) => {
      const source = new KinguinCatalogV2(
        createKinguinSandboxCatalogClient("test-sandbox", {
          send: async () =>
            response(
              envelope(1, 1, 1, [
                {
                  ...game,
                  name: "Synthetic EU Global Steam CD Key",
                  regionId,
                  regionalLimitations,
                  countryLimitation,
                },
              ]),
            ),
        }),
      );
      const page = await source.listCatalog({ limit: 1 });
      const [offer] = await source.listOffersForProduct({
        product: required(page.items[0]),
      });
      expect(
        kinguinCatalogEligibility().evaluate({
          evidence: required(offer).regionEvidence,
          supplierId: source.identity.supplierId,
        }),
      ).toMatchObject({ decision, reasonCode });
    },
  );

  it("does not allow mutations, order or key routes, production hosts or redirects", async () => {
    const send = vi.fn().mockResolvedValue(response({}, 302));
    const client = createKinguinSandboxCatalogClient("test-sandbox", { send });
    for (const [method, path] of [
      ["POST", "/v2/products"],
      ["GET", "/v2/order/opaque/keys"],
      ["GET", "https://gateway.kinguin.net/esa/api/v2/products"],
      ["GET", "/v1/products"],
    ] as const) {
      await expect(
        client.requestJson({ method, path, operation: "test" }),
      ).rejects.toMatchObject({ category: "REJECTED" });
    }
    expect(send).not.toHaveBeenCalled();
    await expect(new KinguinCatalogV2(client).probe()).rejects.toMatchObject({
      category: "REJECTED",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("accepts undercounted inline offers only if unique and reconciled to total stock", async () => {
    const probe = (product: unknown) =>
      new KinguinCatalogV2(
        createKinguinSandboxCatalogClient("test-sandbox", {
          send: async () => response(envelope(1, 1, 1, [product])),
        }),
      ).probe(1);
    const product = { ...game, offersCount: 1, totalQty: 41 };
    await expect(probe(product)).resolves.toMatchObject({ offers: 2 });
    for (const invalid of [
      { ...product, offersCount: 3 },
      { ...product, totalQty: 42 },
      { ...product, offers: [game.offers[0], game.offers[0]], totalQty: 44 },
    ])
      await expect(probe(invalid)).rejects.toMatchObject({
        category: "INVALID_RESPONSE",
      });
  });

  it("does not deactivate an old snapshot or advance its checkpoint when later pages are inconsistent", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(response(envelope(1, 1, 1, [game])))
      .mockResolvedValueOnce(
        response(
          envelope(1, 1, 2, [
            {
              ...game,
              productId: "catalog-game-b",
              kinguinId: 52,
              offers: [{ offerId: "offer-b", price: 2, textQty: 2 }],
            },
          ]),
        ),
      )
      .mockResolvedValueOnce(response(envelope(2, 1, 3, [game])));
    const source = new KinguinCatalogV2(
      createKinguinSandboxCatalogClient("test-sandbox", { send }),
    );
    const repository = new InMemoryCatalogSyncRepository();
    const service = new CatalogSyncService({
      repository,
      offerDiscovery: source,
      pageLimit: 1,
      eligibilityEngine: kinguinCatalogEligibility(),
    });
    const first = await service.runFullSync(source);
    const second = await service.runFullSync(source);
    expect(first.run.status).toEqual("SUCCEEDED");
    expect(second.run).toMatchObject({
      status: "FAILED",
      metrics: { staleProductsDeactivated: 0, staleOffersDeactivated: 0 },
    });
    expect(
      await repository.getCheckpoint({
        mode: "FULL",
        supplierId: source.identity.supplierId,
      }),
    ).toEqual(first.checkpoint);
  });

  it("does not accept an empty catalog as a complete snapshot or treat an oversized sample as a full import", async () => {
    const empty = new KinguinCatalogV2(
      createKinguinSandboxCatalogClient("test-sandbox", {
        send: async () => response(envelope(1, 1, 0, [])),
      }),
    );
    await expect(empty.probe(1)).resolves.toMatchObject({
      totalElements: 0,
      sampled: 0,
    });
    await expect(empty.listCatalog({ limit: 1 })).rejects.toMatchObject({
      category: "REJECTED",
    });
    const capped = new KinguinCatalogV2(
      createKinguinSandboxCatalogClient("test-sandbox", {
        send: async () => response(envelope(1, 1, 2, [game])),
      }),
      1,
    );
    await expect(capped.listCatalog({ limit: 1 })).rejects.toMatchObject({
      category: "REJECTED",
    });
  });

  it("prioritizes structured platform, genre, preorder and type fields", () => {
    const classify = (tags: string[], platform = "PlayStation 5") =>
      classifyKinguinCatalogProduct({
        tags,
        platform,
        genres: ["RPG"],
        isPreorder: true,
      });
    expect(classify(["dlc"])).toEqual({
      productType: "DLC",
      platform: "PLAYSTATION",
      categories: [
        "games",
        "games-dlc",
        "games-plattformen-konsolen-ps5",
        "neuerscheinungen-vorbestellungen",
        "games-genres-rpg",
      ],
    });
    expect(classify(["software"]).categories).toEqual(["software"]);
    expect(classify(["base", "software"]).productType).toBe("SOFTWARE");
    expect(classify(["prepaid", "dlc"]).categories).toEqual([]);
    expect(classify(["invented"], "PC Steam")).toMatchObject({
      productType: "UNKNOWN",
      categories: [],
    });
    expect(classify(["base"], "Steam Account")).toMatchObject({
      platform: "UNKNOWN",
      categories: [
        "games",
        "neuerscheinungen-vorbestellungen",
        "games-genres-rpg",
      ],
    });
  });

  it.each([
    ["Synthetic Racer Steam CD Key", "GAME", "games-plattformen-pc-steam"],
    [
      "Synthetic Expansion DLC Origin CD Key",
      "DLC",
      "games-plattformen-pc-ea-app",
    ],
    [
      "Synthetic RPG PlayStation 5 Digital Code",
      "GAME",
      "games-plattformen-konsolen-ps5",
    ],
    [
      "PlayStation Network Card $10 US",
      "GIFT_CARD",
      "gutscheinkarten-prepaid-gaming-playstation",
    ],
    [
      "Xbox Game Pass Subscription Card EU",
      "SUBSCRIPTION",
      "abonnements-gaming-xbox-game-pass",
    ],
    [
      "Microsoft Windows 11 Pro OEM Key",
      "SOFTWARE",
      "software-betriebssysteme-windows-11",
    ],
  ])(
    "classifies a clear title when Sandbox metadata is empty: %s",
    (title, productType, category) => {
      expect(
        classifyKinguinCatalogProduct({
          tags: [],
          genres: [],
          platform: "Other",
          isPreorder: false,
          title,
        }),
      ).toMatchObject({
        productType,
        categories: expect.arrayContaining([category]),
      });
    },
  );

  it("keeps ambiguous formats out of the game taxonomy and does not invent genres", () => {
    const classify = (title: string, tags: string[] = []) =>
      classifyKinguinCatalogProduct({
        tags,
        genres: [],
        platform: "Other",
        isPreorder: false,
        title,
      });
    expect(classify("Unknown PC CD Key").categories).toEqual([]);
    expect(classify("Synthetic Racer Steam Account").categories).toEqual([]);
    expect(classify("Synthetic Racer Steam Gift").categories).toEqual([]);
    expect(classify("Synthetic Shooter Steam CD Key").categories).toEqual([
      "games",
      "games-plattformen-pc-steam",
    ]);
    expect(
      classify("Synthetic Steam CD Key", ["software", "dlc"]).categories,
    ).toEqual([]);
  });

  it("requires a dedicated loopback database without connection overrides", () => {
    expect(
      localKinguinDatabaseUrl(
        "postgresql://test@127.0.0.1:5433/keycore_kinguin_import",
      ),
    ).toMatch(/kinguin_import$/u);
    for (const value of [
      undefined,
      "postgresql://test@db.example.test/keycore_kinguin_import",
      "postgresql://test@127.0.0.1/keycore_staging",
      "postgresql://test@127.0.0.1/keycore_kinguin_import?host=db.example.test",
    ])
      expect(() => localKinguinDatabaseUrl(value)).toThrow(
        "KINGUIN_LOCAL_DATABASE_REQUIRED",
      );
  });
});
