import { describe, expect, it } from "vitest";

import type {
  KinguinReviewPage,
  KinguinReviewProduct,
} from "../admin/staging-kinguin-review.js";
import {
  kinguinPreviewLimit,
  kinguinPreviewId,
  projectStagingKinguinPreview,
} from "./staging-kinguin-preview.js";

const row: KinguinReviewProduct = {
  title: "Synthetic Region-Free Game",
  id: "internal-only",
  platform: "WINDOWS",
  type: "GAME",
  categories: ["games", "games-plattformen-pc-steam"],
  decision: "ALLOWED",
  offers: 2,
  allowed: 2,
  blocked: 0,
  review: 0,
  disabled: 0,
};

const snapshot = (items: KinguinReviewProduct[]): KinguinReviewPage => ({
  items,
  matched: items.length,
  total: items.length + 10,
  categories: [
    "games",
    "games-plattformen-pc-steam",
    "games-plattformen-pc-gog",
  ],
  state: "SUCCEEDED",
});

describe("Staging Kinguin preview projection", () => {
  it("keeps all 220 selected products with distinct evidence and populated facets, without internal IDs or offers", () => {
    const data = snapshot([
      row,
      row,
      ...Array.from({ length: 218 }, (_, i): KinguinReviewProduct => ({
        ...row,
        allowed: 0,
        review: 1,
        categories: ["games", "games-dlc", "games-dlc"],
        title: `Synthetic DLC ${i} EU`,
        decision: "TITLE_HINT",
      })),
    ]);
    const preview = projectStagingKinguinPreview(data);
    expect(preview?.products).toHaveLength(220);
    expect(
      preview?.products.filter((item) => item.verification === "VERIFIED"),
    ).toHaveLength(2);
    expect(
      preview?.products.filter((item) => item.verification === "TITLE_HINT"),
    ).toHaveLength(218);
    expect(preview?.facets).toEqual(
      expect.arrayContaining([
        { slug: "games", label: "Spiele", group: "CATEGORY", count: 220 },
        {
          slug: "games-dlc",
          label: "Spiele / DLCs & Erweiterungen",
          group: "CATEGORY",
          count: 218,
        },
        {
          slug: "games-plattformen-pc-steam",
          label: "PC / Steam",
          group: "PLATFORM",
          count: 2,
        },
      ]),
    );
    expect(preview?.facets).toHaveLength(3);
    expect(preview?.products[0]).toEqual({
      previewId: kinguinPreviewId(row.id),
      title: row.title,
      tags: row.categories,
      verification: "VERIFIED",
    });
  });

  it("does not show truncated or incomplete snapshots, or unexpected decisions", () => {
    expect(
      projectStagingKinguinPreview({ ...snapshot([row]), matched: 2 }),
    ).toBeNull();
    expect(
      projectStagingKinguinPreview({ ...snapshot([row]), state: "FAILED" }),
    ).toBeNull();
    expect(
      projectStagingKinguinPreview(snapshot([{ ...row, decision: "BLOCKED" }])),
    ).toBeNull();
    expect(
      projectStagingKinguinPreview(
        snapshot(Array.from({ length: kinguinPreviewLimit + 1 }, () => row)),
      ),
    ).toBeNull();
    expect(projectStagingKinguinPreview(snapshot([]))).toEqual({
      products: [],
      facets: [],
    });
  });
});
