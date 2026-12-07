import { Pool } from "pg";
import {
  emptyKinguinReview,
  kinguinReviewPageSize,
  kinguinReviewUnclassified,
  type KinguinReviewPage,
  type KinguinReviewPort,
  type KinguinReviewQuery,
} from "../admin/staging-kinguin-review.js";
import { kinguinImportDatabase } from "../suppliers/kinguin/kinguin-local-import.js";
import { parseKinguinSandboxMedia } from "../suppliers/kinguin/kinguin-sandbox-media.js";
import {
  kinguinPreviewId,
  kinguinPreviewLimit,
  projectStagingKinguinPreview,
  type StagingKinguinPreview,
  type StagingKinguinPreviewDetail,
  type StagingKinguinPreviewListing,
} from "../storefront/staging-kinguin-preview.js";
import type { Queryable } from "./client.js";

// Title hints belong to the sandbox view only, not the persisted region decision.
const positiveTitleRegion = String.raw`\m(eu|global)\M`;
const ambiguousTitleRegion = [
  String.raw`\m((non|not)[^[:alnum:]]*(eu|global)|except|excl|excludes?|excluded|excluding|without|vpn|foreign account|ohne|außer|ausgenommen)\M`,
  String.raw`\m(not[[:space:]]+(available|for|in|supported)|nicht[[:space:]]+(für|verfügbar|in|aktivierbar))\M`,
].join("|");

export const openStagingKinguinReviewPool = (
  stagingDatabaseUrl: string,
): Pool => {
  const url = new URL(stagingDatabaseUrl);
  url.pathname = `/${kinguinImportDatabase}`;
  url.search = "";
  return new Pool({
    connectionString: url.toString(),
    connectionTimeoutMillis: 2500,
    max: 2,
    statement_timeout: 5000,
    options: "-c default_transaction_read_only=on",
  });
};

export class PostgresStagingKinguinReview implements KinguinReviewPort {
  public constructor(private readonly database: Queryable) {}

  public async list(query: KinguinReviewQuery): Promise<KinguinReviewPage> {
    return this.readPage(query, kinguinReviewPageSize);
  }

  public async storefrontPreview(): Promise<StagingKinguinPreview | null> {
    return projectStagingKinguinPreview(await this.germanySnapshot());
  }

  public async germanySnapshot(): Promise<KinguinReviewPage> {
    return this.readPage(
      { category: "", decision: "ALLOWED", page: 1, search: "" },
      kinguinPreviewLimit,
    );
  }

  public async storefrontThumbnails(): Promise<StagingKinguinPreviewListing | null> {
    const snapshot = await this.germanySnapshot();
    const preview = projectStagingKinguinPreview(snapshot);
    if (!preview) return null;
    const { rows } = await this.database.query<{ id: string; media: unknown }>(
      `SELECT sp.supplier_product_id AS id, jsonb_build_object(
          'cover', sp.raw_metadata -> 'sandboxDisplay' -> 'cover',
          'thumbnail', sp.raw_metadata -> 'sandboxDisplay' -> 'thumbnail',
          'gallery', jsonb_build_array(sp.raw_metadata -> 'sandboxDisplay' -> 'gallery' -> 0)
        ) AS media
        FROM supplier_products sp JOIN suppliers s ON s.id = sp.supplier_id
        WHERE s.supplier_code = 'kinguin' AND sp.active AND sp.supplier_product_id = ANY($1::text[])`,
      [snapshot.items.map((row) => row.id)],
    );
    const thumbnails: Record<string, string> = {};
    const imageAlternatives: Record<string, readonly string[]> = {};
    for (const row of rows) {
      const media = parseKinguinSandboxMedia(row.media);
      const [image, ...alternatives] = [
        ...new Set(
          [media.cover, media.thumbnail, media.gallery[0]].filter(
            (source): source is string => typeof source === "string",
          ),
        ),
      ];
      const id = kinguinPreviewId(row.id);
      if (image) thumbnails[id] = image;
      if (alternatives.length) imageAlternatives[id] = alternatives;
    }
    return { ...preview, thumbnails, imageAlternatives };
  }

  public async storefrontProduct(
    id: string,
  ): Promise<StagingKinguinPreviewDetail | null> {
    const snapshot = await this.germanySnapshot();
    const preview = projectStagingKinguinPreview(snapshot);
    const product = preview?.products.find((row) => row.previewId === id);
    const row = snapshot.items.find(
      (entry) => kinguinPreviewId(entry.id) === id,
    );
    if (!preview || !product || !row) return null;
    const { rows } = await this.database.query<{ media: unknown }>(
      `SELECT sp.raw_metadata -> 'sandboxDisplay' AS media
        FROM supplier_products sp JOIN suppliers s ON s.id = sp.supplier_id
        WHERE s.supplier_code = 'kinguin' AND sp.active AND sp.supplier_product_id = $1`,
      [row.id],
    );
    if (rows.length !== 1) return null;
    const { german, ...media } = parseKinguinSandboxMedia(rows[0]?.media);
    return {
      product,
      facets: preview.facets.filter((facet) =>
        product.tags.includes(facet.slug),
      ),
      media: {
        ...media,
        description: german?.description ?? "",
        languages: german?.languages ?? [],
        translated: Boolean(german?.description || german?.languages.length),
      },
    };
  }

  private async readPage(
    query: KinguinReviewQuery,
    limit: number,
  ): Promise<KinguinReviewPage> {
    try {
      const { rows } = await this.database.query<KinguinReviewPage>(
        `WITH latest_run AS (
           SELECT run.supplier_id, run.status
           FROM catalog_sync_runs run JOIN suppliers s ON s.id = run.supplier_id
           WHERE s.supplier_code = 'kinguin' AND run.mode = 'FULL'
           ORDER BY run.started_at DESC, run.id DESC LIMIT 1
         ), offer_totals AS (
           SELECT so.supplier_product_id, count(*)::int AS offers,
                    count(*) FILTER (WHERE latest.decision = 'ALLOWED')::int AS allowed,
                    count(*) FILTER (WHERE latest.decision = 'BLOCKED')::int AS blocked,
                    count(*) FILTER (WHERE latest.decision IS NULL OR latest.decision = 'REVIEW_REQUIRED')::int AS review,
                    count(*) FILTER (WHERE latest.decision = 'DISABLED')::int AS disabled,
                    count(*) FILTER (WHERE latest.reason_code = 'REGION_EVIDENCE_CONTRADICTORY')::int AS contradictory
           FROM latest_run run
           JOIN supplier_offers so ON so.supplier_id = run.supplier_id AND so.active
           LEFT JOIN offers o ON o.supplier_offer_id = so.id
           LEFT JOIN LATERAL (
               SELECT rd.decision, rd.reason_code FROM region_decisions rd WHERE rd.offer_id = o.id
               ORDER BY rd.evaluated_at DESC, rd.id DESC LIMIT 1
           ) latest ON true
           WHERE run.status = 'SUCCEEDED'
           GROUP BY so.supplier_product_id
         ), snapshot AS (
           SELECT sp.supplier_product_id AS id, p.title, p.platform, p.product_type AS type,
                  COALESCE(sp.raw_metadata -> 'catalogCategories', '[]'::jsonb) AS categories,
                  COALESCE(totals.offers, 0) AS offers, COALESCE(totals.allowed, 0) AS allowed,
                  COALESCE(totals.blocked, 0) AS blocked, COALESCE(totals.review, 0) AS review,
                  COALESCE(totals.disabled, 0) AS disabled,
                  CASE WHEN totals.allowed > 0 THEN 'ALLOWED'
                       WHEN totals.review > 0 AND totals.blocked = 0 AND totals.disabled = 0
                            AND totals.contradictory = 0 AND p.title ~* $7 AND p.title !~* $8 THEN 'TITLE_HINT'
                       WHEN totals.review > 0 THEN 'REVIEW_REQUIRED'
                       WHEN totals.blocked > 0 THEN 'BLOCKED'
                       WHEN totals.disabled > 0 THEN 'DISABLED'
                       ELSE 'UNASSESSED' END AS decision
           FROM latest_run run
           JOIN supplier_products sp ON sp.supplier_id = run.supplier_id AND sp.active
           JOIN products p ON p.id = sp.product_id
           LEFT JOIN offer_totals totals ON totals.supplier_product_id = sp.id
           WHERE run.status = 'SUCCEEDED'
         ), matched AS (
           SELECT * FROM snapshot
           WHERE ($1 = '' OR strpos(lower(title), lower($1)) > 0 OR id = $1)
             AND ($2 = '' OR categories ? $2 OR ($2 = $4 AND categories = '[]'::jsonb))
             AND ($3 = '' OR decision = $3 OR ($3 = 'ALLOWED' AND decision = 'TITLE_HINT')
                      OR ($3 = 'VERIFIED_ALLOWED' AND decision = 'ALLOWED'))
         ), page AS (
           SELECT * FROM matched ORDER BY lower(title), id LIMIT $5 OFFSET $6
         )
         SELECT COALESCE((SELECT status FROM latest_run), 'NOT_IMPORTED') AS state,
                (SELECT count(*)::int FROM snapshot) AS total,
                (SELECT count(*)::int FROM matched) AS matched,
                (SELECT ARRAY(SELECT DISTINCT slug FROM snapshot
                   CROSS JOIN LATERAL jsonb_array_elements_text(categories) AS slug ORDER BY slug)) AS categories,
                COALESCE((SELECT jsonb_agg(page ORDER BY lower(page.title), page.id) FROM page), '[]'::jsonb) AS items`,
        [
          query.search,
          query.category,
          query.decision,
          kinguinReviewUnclassified,
          limit,
          (query.page - 1) * limit,
          positiveTitleRegion,
          ambiguousTitleRegion,
        ],
      );
      return rows[0] ?? emptyKinguinReview();
    } catch (error) {
      if (isUninitialized(error)) return emptyKinguinReview();
      throw error;
    }
  }
}

const isUninitialized = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  (error.code === "3D000" || error.code === "42P01");
