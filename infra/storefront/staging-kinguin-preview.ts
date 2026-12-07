import { createHash } from "node:crypto";
import {
  kinguinReviewCategoryLabel,
  kinguinReviewUnclassified,
  type KinguinReviewPage,
} from "../admin/staging-kinguin-review.js";
import { type KinguinSandboxMedia } from "../suppliers/kinguin/kinguin-sandbox-media.js";

export const kinguinPreviewLimit = 500;

interface PreviewFacet {
  readonly slug: string;
  readonly label: string;
  readonly group: "CATEGORY" | "PLATFORM";
  readonly count: number;
}

export interface PreviewProduct {
  readonly previewId: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly verification: "VERIFIED" | "TITLE_HINT";
}

export interface StagingKinguinPreview {
  readonly products: readonly PreviewProduct[];
  readonly facets: readonly PreviewFacet[];
}

export interface StagingKinguinPreviewDetail {
  readonly product: PreviewProduct;
  readonly facets: readonly PreviewFacet[];
  readonly media: Omit<KinguinSandboxMedia, "german"> & {
    readonly translated: boolean;
  };
}

export interface StagingKinguinPreviewListing extends StagingKinguinPreview {
  readonly thumbnails: Readonly<Record<string, string>>;
  readonly imageAlternatives: Readonly<Record<string, readonly string[]>>;
}

export interface StagingKinguinPreviewReader {
  storefrontPreview(): Promise<StagingKinguinPreview | null>;
  storefrontThumbnails(): Promise<StagingKinguinPreviewListing | null>;
  storefrontProduct(id: string): Promise<StagingKinguinPreviewDetail | null>;
}

export const kinguinPreviewId = (id: string): string =>
  createHash("sha256").update(id).digest("hex").slice(0, 24);

export const projectStagingKinguinPreview = (
  page: KinguinReviewPage,
): StagingKinguinPreview | null => {
  if (
    page.state !== "SUCCEEDED" ||
    page.matched > kinguinPreviewLimit ||
    page.matched !== page.items.length
  )
    return null;

  const facets = new Map<string, PreviewFacet>();
  const products: PreviewProduct[] = [];
  for (const row of page.items) {
    if (row.decision !== "ALLOWED" && row.decision !== "TITLE_HINT")
      return null;
    const tags = [
      ...new Set(
        row.categories.filter((slug) =>
          /^[a-z0-9][a-z0-9-]{0,95}$/u.test(slug),
        ),
      ),
    ];
    if (tags.length === 0) tags.push(kinguinReviewUnclassified);
    for (const slug of tags) {
      const current = facets.get(slug);
      const group = slug.startsWith("games-plattformen-")
        ? "PLATFORM"
        : "CATEGORY";
      const label =
        slug === "games-plattformen-pc"
          ? "PC"
          : kinguinReviewCategoryLabel(slug);
      facets.set(slug, {
        count: (current?.count ?? 0) + 1,
        group,
        label: group === "PLATFORM" ? label.replace(/^Spiele \/ /u, "") : label,
        slug,
      });
    }
    products.push({
      previewId: kinguinPreviewId(row.id),
      tags,
      title: row.title,
      verification: row.decision === "ALLOWED" ? "VERIFIED" : "TITLE_HINT",
    });
  }
  return {
    facets: [...facets.values()].sort((a, b) =>
      a.label.localeCompare(b.label, "de"),
    ),
    products,
  };
};
