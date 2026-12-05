import type {
  Platform,
  ProductType,
} from "../../../packages/platform/src/contracts.js";

const platformRules = [
  ["WINDOWS", "pc-steam", ["steam", "pc steam"], "steam"],
  ["WINDOWS", "pc-epic-games", ["epic", "epic games", "pc epic games"]],
  ["WINDOWS", "pc-battle-net", ["battle.net", "pc battle.net"], "battle-net"],
  ["WINDOWS", "pc-ubisoft", ["ubisoft connect", "pc ubisoft connect", "uplay"]],
  ["WINDOWS", "pc-gog", ["gog", "gog.com", "pc gog"]],
  ["WINDOWS", "pc-microsoft-store", ["microsoft store", "ms store"]],
  ["WINDOWS", "pc-rockstar", ["rockstar games", "pc rockstar games"]],
  ["WINDOWS", "pc-ea-app", ["ea app", "origin"]],
  ["WINDOWS", "pc", ["pc", "windows", "pc digital download"]],
  ["MACOS", "pc", ["mac", "macos"]],
  ["LINUX", "pc", ["linux"]],
  [
    "PLAYSTATION",
    "konsolen-playstation",
    ["playstation", "playstation network", "psn"],
    "playstation",
  ],
  ["PLAYSTATION", "konsolen-ps5", ["ps5", "playstation 5"], "playstation"],
  ["PLAYSTATION", "konsolen-ps4", ["ps4", "playstation 4"], "playstation"],
  ["XBOX", "konsolen-xbox", ["xbox", "xbox live"], "xbox"],
  [
    "XBOX",
    "konsolen-xbox-series",
    ["xbox series x|s", "xbox series x", "xbox series s", "xbox series"],
    "xbox",
  ],
  ["XBOX", "konsolen-xbox-one", ["xbox one"], "xbox"],
  ["NINTENDO", "konsolen-nintendo", ["nintendo", "nintendo eshop"], "nintendo"],
  ["NINTENDO", "konsolen-switch", ["nintendo switch"], "nintendo"],
  ["NINTENDO", "konsolen-switch-2", ["nintendo switch 2"], "nintendo"],
  ["MOBILE", "mobil-android", ["android"]],
  ["MOBILE", "mobil-ios", ["ios"]],
  ["UNKNOWN", "konsolen-meta-quest", ["meta quest"]],
] as const satisfies readonly (readonly [
  Platform,
  string,
  readonly string[],
  string?,
])[];

const genreRules = new Map([
  ["action", "action"],
  ["adventure", "abenteuer"],
  ["fps", "shooter"],
  ["shooter", "shooter"],
  ["rpg", "rpg"],
  ["strategy", "strategie"],
  ["simulation", "simulation"],
  ["sports", "sport"],
  ["racing", "rennen"],
  ["puzzle", "puzzle"],
  ["indie", "indie"],
  ["visual novel", "visual-novel"],
  ["horror", "horror"],
  ["survival", "survival"],
  ["mmo", "mmo"],
  ["sandbox", "sandbox"],
  ["platformer", "plattformspiele"],
]);

const normalized = (label: string): string => label.trim().toLowerCase();
const platformFor = (label: string) =>
  platformRules.find((candidate) =>
    (candidate[2] as readonly string[]).includes(label),
  );

const gameKeyPlatform =
  /\b(steam|epic games|battle\.net|ubisoft connect|uplay|gog(?:\.com)?|microsoft store|rockstar games|ea app|origin|ps[45]|playstation [45]|xbox (?:series x\|s|series x|series s|one)|xbox|nintendo switch(?: 2)?|meta quest) (?:cd key|game key|digital code|key)\b/u;
const unsupportedFormat =
  /\b(?:account|boosting|top[ -]?up|in[ -]?game (?:currency|items?))\b/u;
const giftCard =
  /\b(?:gift card|wallet(?: card| code)|(?:playstation network|psn|nintendo eshop) card)\b/u;
const subscription =
  /\b(?:subscription|xbox game pass|playstation plus|nintendo switch online)\b/u;
const subscriptionCategories = [
  [/\bxbox game pass\b/u, "gaming-xbox-game-pass"],
  [/\bplaystation plus\b/u, "gaming-playstation-plus"],
  [/\bnintendo switch online\b/u, "gaming-nintendo-online"],
] as const;
const softwareCategories = [
  [/^(?:microsoft )?windows 11\b/u, "betriebssysteme-windows-11"],
  [/^(?:microsoft )?windows 10\b/u, "betriebssysteme-windows-10"],
  [/^(?:microsoft )?windows server\b/u, "betriebssysteme-windows-server"],
  [/^microsoft office\b/u, "buero-office"],
  [/^adobe (?:acrobat|photoshop|illustrator|premiere)\b/u, "kreativ-adobe"],
] as const;
const giftCardPlatforms = [
  [/\bsteam\b/u, "steam"],
  [/\bxbox\b/u, "xbox"],
  [/\b(?:playstation|psn)\b/u, "playstation"],
  [/\bnintendo eshop\b/u, "nintendo"],
  [/\bbattle\.net\b/u, "battle-net"],
] as const;

const classifyType = (
  tags: ReadonlySet<string>,
  title: string,
  hint: {
    readonly safe: boolean;
    readonly subscription: boolean;
    readonly giftCard: boolean;
    readonly softwareCategory?: string;
    readonly keyPlatform?: string;
  },
): ProductType => {
  const types = (["dlc", "software", "prepaid"] as const).filter((tag) =>
    tags.has(tag),
  );
  if (types.length > 1) return "UNKNOWN";
  if (types[0] === "dlc") return "DLC";
  if (types[0] === "software") return "SOFTWARE";
  if (types[0] === "prepaid")
    return hint.subscription && !hint.giftCard ? "SUBSCRIPTION" : "GIFT_CARD";
  if (tags.has("base") || tags.has("indie valley")) return "GAME";
  if (!hint.safe || (hint.subscription && hint.giftCard)) return "UNKNOWN";
  if (hint.subscription) return "SUBSCRIPTION";
  if (hint.giftCard) return "GIFT_CARD";
  if (hint.softwareCategory) return "SOFTWARE";
  if (hint.keyPlatform) return /\bdlc\b/u.test(title) ? "DLC" : "GAME";
  return "UNKNOWN";
};

export const classifyKinguinCatalogProduct = (input: {
  readonly tags: readonly string[];
  readonly genres: readonly string[];
  readonly platform?: string;
  readonly isPreorder: boolean;
  readonly title?: string;
}): {
  readonly productType: ProductType;
  readonly platform: Platform;
  readonly categories: readonly string[];
} => {
  const tags = new Set(input.tags.map(normalized));
  const title = normalized(input.title ?? "").replace(/\s+/gu, " ");
  const keyPlatform = gameKeyPlatform.exec(title)?.[1];
  const softwareCategory = softwareCategories.find(([pattern]) =>
    pattern.test(title),
  )?.[1];
  const knownPlatform = normalized(input.platform ?? "");
  const safeTitle = !unsupportedFormat.test(title);
  // Sandbox records can have empty tags and platform "Other". A title hint
  // can organize the catalog, but it is never evidence for Germany eligibility.
  const productType = classifyType(tags, title, {
    safe: safeTitle,
    subscription: safeTitle && subscription.test(title),
    giftCard: safeTitle && giftCard.test(title),
    ...(softwareCategory ? { softwareCategory } : {}),
    ...(keyPlatform ? { keyPlatform } : {}),
  });
  const rule =
    platformFor(knownPlatform) ??
    ((!knownPlatform || knownPlatform === "other") && safeTitle && keyPlatform
      ? platformFor(keyPlatform)
      : undefined);
  const categories = new Set<string>();
  if (productType === "GAME" || productType === "DLC") {
    categories.add("games");
    if (productType === "DLC") categories.add("games-dlc");
    if (rule) categories.add(`games-plattformen-${rule[1]}`);
    if (input.isPreorder) categories.add("neuerscheinungen-vorbestellungen");
    for (const genre of input.genres) {
      const slug = genreRules.get(normalized(genre));
      if (slug) categories.add(`games-genres-${slug}`);
    }
    if (tags.has("indie valley")) categories.add("games-genres-indie");
  } else if (productType === "SOFTWARE") {
    categories.add("software");
    if (softwareCategory) categories.add(`software-${softwareCategory}`);
  } else if (productType === "GIFT_CARD") {
    categories.add("gutscheinkarten-prepaid");
    const giftPlatform =
      rule?.[3] ??
      giftCardPlatforms.find(([pattern]) => pattern.test(title))?.[1];
    if (giftPlatform)
      categories.add(`gutscheinkarten-prepaid-gaming-${giftPlatform}`);
  } else if (productType === "SUBSCRIPTION") {
    categories.add("abonnements");
    const subcategory = subscriptionCategories.find(([pattern]) =>
      pattern.test(title),
    )?.[1];
    if (subcategory) categories.add(`abonnements-${subcategory}`);
  }
  return {
    categories: [...categories].slice(0, 16),
    platform: rule?.[0] ?? "UNKNOWN",
    productType,
  };
};
