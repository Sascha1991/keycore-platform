import {
  kinguinReviewCategoryLabel,
  kinguinReviewUnclassified,
  type KinguinReviewPage,
} from "../admin/staging-kinguin-review.js";

export const kinguinPreviewLimit = 500;

interface PreviewFacet {
  readonly slug: string;
  readonly label: string;
  readonly group: "CATEGORY" | "PLATFORM";
  readonly count: number;
}

interface PreviewProduct {
  readonly title: string;
  readonly tags: readonly string[];
  readonly verification: "VERIFIED" | "TITLE_HINT";
}

export interface StagingKinguinPreview {
  readonly products: readonly PreviewProduct[];
  readonly facets: readonly PreviewFacet[];
}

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
