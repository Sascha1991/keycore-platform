import {
  AdminAccessError,
  type GermanyCompatibilityDecision,
} from "../../packages/platform/src/contracts.js";

export const kinguinReviewSource = "kinguin-sandbox";
export const kinguinReviewPageSize = 25;
export const kinguinReviewUnclassified = "unclassified";

export type KinguinReviewDecision =
  GermanyCompatibilityDecision | "TITLE_HINT" | "UNASSESSED";
export const kinguinReviewFilters = [
  "ALLOWED",
  "VERIFIED_ALLOWED",
  "TITLE_HINT",
  "BLOCKED",
  "REVIEW_REQUIRED",
  "DISABLED",
  "UNASSESSED",
] as const satisfies readonly (KinguinReviewDecision | "VERIFIED_ALLOWED")[];
type KinguinReviewFilter = (typeof kinguinReviewFilters)[number];

export interface KinguinReviewQuery {
  readonly category: string;
  readonly decision: KinguinReviewFilter | "";
  readonly page: number;
  readonly search: string;
}

export interface KinguinReviewProduct {
  readonly id: string;
  readonly title: string;
  readonly platform: string;
  readonly type: string;
  readonly categories: readonly string[];
  readonly decision: KinguinReviewDecision;
  readonly offers: number;
  readonly allowed: number;
  readonly blocked: number;
  readonly review: number;
  readonly disabled: number;
}

export interface KinguinReviewPage {
  readonly state: "NOT_IMPORTED" | "RUNNING" | "FAILED" | "SUCCEEDED";
  readonly categories: readonly string[];
  readonly items: readonly KinguinReviewProduct[];
  readonly total: number;
  readonly matched: number;
}

export interface KinguinReviewPort {
  list(query: KinguinReviewQuery): Promise<KinguinReviewPage>;
}

export const emptyKinguinReview = (
  state: KinguinReviewPage["state"] = "NOT_IMPORTED",
): KinguinReviewPage => ({
  state,
  categories: [],
  items: [],
  total: 0,
  matched: 0,
});

export const parseKinguinReviewQuery = (
  params: URLSearchParams,
): KinguinReviewQuery => {
  for (const key of ["source", "category", "decision", "page", "search"])
    if (params.getAll(key).length > 1)
      throw new AdminAccessError("ADMIN_INPUT_INVALID");
  const search = params.get("search")?.trim() ?? "";
  const category = params.get("category") ?? "";
  const decision = params.get("decision") ?? "";
  const page = params.get("page") ?? "1";
  if (
    search.length > 120 ||
    /[\u0000-\u001f]/u.test(search) ||
    (category !== "" && !/^[a-z0-9][a-z0-9-]{0,95}$/u.test(category)) ||
    (decision !== "" &&
      !kinguinReviewFilters.some((value) => value === decision)) ||
    !/^[1-9][0-9]{0,3}$/u.test(page)
  )
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  return {
    category,
    decision: decision as KinguinReviewQuery["decision"],
    page: Number(page),
    search,
  };
};

export const kinguinReviewDecisionLabel = (
  decision: KinguinReviewDecision,
): string =>
  ({
    ALLOWED: "Für Deutschland geeignet",
    TITLE_HINT: "Für Deutschland (Titelhinweis)",
    BLOCKED: "Für Deutschland gesperrt",
    REVIEW_REQUIRED: "Prüfung erforderlich",
    DISABLED: "Deaktiviert",
    UNASSESSED: "Ohne Angebot",
  })[decision];

export const kinguinReviewFilterLabel = (
  filter: KinguinReviewFilter,
): string => {
  if (filter === "ALLOWED") return "Für Deutschland (inkl. Titelhinweise)";
  if (filter === "VERIFIED_ALLOWED") return "Für Deutschland bestätigt";
  if (filter === "TITLE_HINT") return "Nur EU-/Global-Titelhinweise";
  return kinguinReviewDecisionLabel(filter);
};

const categoryLabels: Readonly<Record<string, string>> = {
  games: "Spiele",
  "games-dlc": "Spiele / DLCs & Erweiterungen",
  software: "Software",
  abonnements: "Abonnements",
  "gutscheinkarten-prepaid": "Gutscheinkarten & Prepaid",
  "neuerscheinungen-vorbestellungen": "Neuerscheinungen / Vorbestellungen",
  unclassified: "Nicht zugeordnet",
};

const categoryPrefixes: readonly (readonly [string, string])[] = [
  ["games-plattformen-pc-", "Spiele / PC"],
  ["games-plattformen-konsolen-", "Spiele / Konsolen"],
  ["games-plattformen-mobil-", "Spiele / Mobil"],
  ["games-genres-", "Spiele / Genres"],
  ["gutscheinkarten-prepaid-gaming-", "Gutscheinkarten / Gaming"],
  ["abonnements-gaming-", "Abonnements / Gaming"],
  ["software-", "Software"],
];

const categorySuffixes: Readonly<Record<string, string>> = {
  "battle-net": "Battle.net",
  "ea-app": "EA App",
  gog: "GOG",
  ios: "iOS",
  ps4: "PlayStation 4",
  ps5: "PlayStation 5",
  playstation: "PlayStation",
  rpg: "RPG",
  nintendo: "Nintendo",
  "switch-2": "Nintendo Switch 2",
  switch: "Nintendo Switch",
  "xbox-series": "Xbox Series X|S",
};

export const kinguinReviewCategoryLabel = (slug: string): string => {
  if (Object.hasOwn(categoryLabels, slug)) return categoryLabels[slug] ?? slug;
  const prefix = categoryPrefixes.find(([value]) => slug.startsWith(value));
  if (!prefix) return slug;
  const suffix = slug.slice(prefix[0].length);
  const label = Object.hasOwn(categorySuffixes, suffix)
    ? categorySuffixes[suffix]
    : suffix
        .split("-")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");
  return `${prefix[1]} / ${label}`;
};
