import { createServer } from "node:http";
import { Client } from "pg";
import { describe, expect, it } from "vitest";

import {
  KinguinCatalogV2,
  createKinguinSandboxCatalogClient,
} from "../suppliers/kinguin/kinguin-catalog-v2.js";
import {
  importKinguinCatalogLocally,
  localKinguinDatabaseUrl,
} from "../suppliers/kinguin/kinguin-local-import.js";
import { FetchKinguinHttpTransport } from "../suppliers/kinguin/kinguin-supplier.js";

const databaseUrl = process.env.KEYCORE_KINGUIN_IMPORT_TEST_DATABASE_URL;

const fixture = (n: number) => ({
  kinguinId: n,
  productId: `synthetic-catalog-${n}`,
  name:
    n === 2
      ? "Synthetic Strategy Game Steam CD Key"
      : `Synthetic catalog product ${n}`,
  description: "Not retained by the normalized import",
  platform: n === 2 ? "Other" : n === 51 ? "PC" : "PC Steam",
  tags:
    n === 2 ? [] : n === 51 ? ["software"] : n === 52 ? ["prepaid"] : ["base"],
  genres: n === 1 ? ["FPS"] : [],
  regionId: n === 2 || n === 51 ? 2 : 3,
  countryLimitation: n === 51 ? ["DE"] : [],
  regionalLimitations: n === 2 || n === 51 ? "Europe" : "REGION FREE",
  activationDetails: n === 52 ? undefined : "Redeem in the official launcher.",
  totalQty: 4,
  updatedAt: "2026-10-16T11:24:08.015+00:00",
  offers: [
    { offerId: `synthetic-offer-${n}`, price: 4.29, qty: 4, textQty: 4 },
  ],
});

describe.skipIf(!databaseUrl)(
  "local Kinguin import through HTTP and PostgreSQL",
  () => {
    it("imports two pages, preserves categories on replay and leaves checkout/publication empty", async () => {
      const url = localKinguinDatabaseUrl(databaseUrl);
      const db = new Client({ connectionString: url });
      const stats = { requests: 0 };
      const products = Array.from({ length: 52 }, (_, index) =>
        fixture(index + 1),
      );
      const server = createServer((request, response) => {
        const path = new URL(request.url ?? "", "http://127.0.0.1");
        if (
          request.method !== "GET" ||
          path.pathname !== "/esa/api/v2/products" ||
          request.headers["x-api-key"] !== "fixture-catalog" ||
          path.searchParams.get("sortBy") !== "kinguinId" ||
          path.searchParams.get("sortType") !== "asc"
        ) {
          response.writeHead(400).end();
          return;
        }
        stats.requests++;
        const number = Number(path.searchParams.get("page"));
        const size = Number(path.searchParams.get("limit"));
        response.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            _embedded: {
              products: products.slice((number - 1) * size, number * size),
            },
            page: {
              number,
              size,
              totalElements: products.length,
              totalPages: Math.ceil(products.length / size),
            },
          }),
        );
      });
      try {
        await db.connect();
        const initial = await db.query(
          "SELECT count(*)::int AS count FROM supplier_products",
        );
        expect(initial.rows[0]?.count).toBe(0);
        await new Promise<void>((resolve, reject) => {
          server.once("error", reject).listen(0, "127.0.0.1", resolve);
        });
        const address = server.address();
        if (!address || typeof address === "string")
          throw new Error("Missing HTTP fixture address");
        const fixtureTransport = new FetchKinguinHttpTransport();
        const source = new KinguinCatalogV2(
          createKinguinSandboxCatalogClient("fixture-catalog", {
            send: (request) =>
              fixtureTransport.send({
                ...request,
                path: `http://127.0.0.1:${address.port}${new URL(request.path).pathname}`,
              }),
          }),
        );
        const first = await importKinguinCatalogLocally(source, url);
        expect(first).toMatchObject({
          status: "SUCCEEDED",
          metrics: {
            offersAllowedForGermany: 50,
            offersBlockedForGermany: 1,
            offersReviewRequiredForGermany: 1,
            pagesFetched: 2,
            productsUpserted: 52,
          },
          categories: expect.arrayContaining([
            { category: "games-genres-shooter", count: 1 },
            { category: "games-plattformen-pc-steam", count: 50 },
            { category: "software", count: 1 },
            { category: "gutscheinkarten-prepaid-gaming-steam", count: 1 },
          ]),
        });
        await expect(
          importKinguinCatalogLocally(source, url),
        ).resolves.toMatchObject({
          status: "SUCCEEDED",
          metrics: { pagesFetched: 2, staleProductsDeactivated: 0 },
        });
        expect(stats.requests).toBe(4);
        const rows = await db.query(`
        SELECT supplier_products.raw_metadata, products.canonical_metadata, products.product_type
        FROM supplier_products JOIN products ON products.id = supplier_products.product_id
        WHERE supplier_product_id = 'synthetic-catalog-1'
      `);
        expect(rows.rows).toHaveLength(1);
        expect(rows.rows[0]).toMatchObject({
          raw_metadata: {
            supplierReferences: {
              kinguinId: 1,
              productId: "synthetic-catalog-1",
            },
          },
          canonical_metadata: {
            catalogCategories: [
              "games",
              "games-plattformen-pc-steam",
              "games-genres-shooter",
            ],
          },
          product_type: "GAME",
        });
        expect(rows.rows[0]?.raw_metadata).not.toHaveProperty("description");
        const counts = await db.query(`
        SELECT (SELECT count(*)::int FROM supplier_products) AS products,
          (SELECT count(*)::int FROM supplier_offers) AS offers,
          (SELECT count(*)::int FROM keycore_orders) AS orders,
          (SELECT count(*)::int FROM storefront_publications) AS publications
      `);
        expect(counts.rows[0]).toEqual({
          offers: 52,
          orders: 0,
          products: 52,
          publications: 0,
        });
      } finally {
        server.closeAllConnections();
        server.close();
        await db.end();
      }
    }, 20_000);
  },
);
