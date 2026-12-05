import type { KinguinHttpClient } from "./kinguin-supplier.js";

export interface KinguinSandboxMedia {
  readonly cover: string | null;
  readonly thumbnail: string | null;
  readonly gallery: readonly string[];
  readonly description: string;
  readonly developers: readonly string[];
  readonly publishers: readonly string[];
  readonly languages: readonly string[];
  readonly releaseDate: string | null;
  readonly german?: KinguinSandboxGermanText;
}

export interface KinguinSandboxGermanText {
  readonly sourceHash: string;
  readonly description: string;
  readonly languages: readonly string[];
}

type JsonRecord = Readonly<Record<string, unknown>>;
const record = (value: unknown): JsonRecord =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};

export const kinguinSandboxImageUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 700) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      !["cdns.kinguin.net", "static.kinguin.net"].includes(url.hostname) ||
      !/\.(?:png|jpe?g|webp|avif)$/iu.test(url.pathname)
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
};

const shortLabels = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value
            .filter(
              (item): item is string =>
                typeof item === "string" &&
                item.trim() !== "" &&
                item.length <= 100,
            )
            .map((item) => item.trim()),
        ),
      ].slice(0, 20)
    : [];

export const parseKinguinSandboxMedia = (
  value: unknown,
): KinguinSandboxMedia => {
  const media = record(value);
  const { sourceHash, description, languages } = record(media.german);
  const german =
    typeof sourceHash === "string" &&
    /^[a-f0-9]{64}$/u.test(sourceHash) &&
    typeof description === "string" &&
    description.length <= 120_000 &&
    Array.isArray(languages)
      ? { sourceHash, description, languages: shortLabels(languages) }
      : undefined;
  if (
    typeof media.description === "string" &&
    media.description.length > 60_000
  )
    throw new Error("KINGUIN_MEDIA_DESCRIPTION_TOO_LARGE");
  return {
    cover: kinguinSandboxImageUrl(media.cover),
    thumbnail: kinguinSandboxImageUrl(media.thumbnail),
    gallery: Array.isArray(media.gallery)
      ? [
          ...new Set(
            media.gallery
              .map(kinguinSandboxImageUrl)
              .filter((image) => image !== null),
          ),
        ].slice(0, 6)
      : [],
    description:
      typeof media.description === "string" ? media.description.trim() : "",
    developers: shortLabels(media.developers),
    publishers: shortLabels(media.publishers),
    languages: shortLabels(media.languages),
    releaseDate:
      typeof media.releaseDate === "string" &&
      /^\d{4}-\d{2}-\d{2}(?:$|T)/u.test(media.releaseDate)
        ? media.releaseDate.slice(0, 10)
        : null,
    ...(german ? { german } : {}),
  };
};

export const readKinguinSandboxMedia = async (
  client: Pick<KinguinHttpClient, "requestJson">,
  ids: readonly string[],
): Promise<ReadonlyMap<string, KinguinSandboxMedia>> => {
  if (
    !ids.length ||
    ids.length > 500 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(id))
  ) {
    throw new Error("KINGUIN_MEDIA_SELECTION_INVALID");
  }
  const entries = new Map<string, KinguinSandboxMedia>();
  const batchSize = 25;
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = ids.slice(offset, offset + batchSize);
    const expected = new Set(batch);
    const response = record(
      await client.requestJson({
        method: "GET",
        operation: "kinguinSandboxMedia",
        path: "/v2/products",
        query: { productId: batch.join(","), page: 1, limit: batchSize },
      }),
    );
    const products = record(response._embedded).products;
    const page = record(response.page);
    if (
      !Array.isArray(products) ||
      products.length !== batch.length ||
      page.totalElements !== batch.length ||
      page.totalPages !== 1
    ) {
      throw new Error("KINGUIN_MEDIA_RESPONSE_INCOMPLETE");
    }
    for (const raw of products as unknown[]) {
      const product = record(raw);
      if (
        typeof product.productId !== "string" ||
        !expected.delete(product.productId)
      ) {
        throw new Error("KINGUIN_MEDIA_RESPONSE_MISMATCH");
      }
      const images = record(product.images);
      const cover = record(images.cover);
      entries.set(
        product.productId,
        parseKinguinSandboxMedia({
          cover: cover.url,
          thumbnail: cover.thumbnail,
          gallery: Array.isArray(images.screenshots)
            ? (images.screenshots as unknown[]).map(
                (shot) => record(shot).url ?? record(shot).thumbnail,
              )
            : [],
          description: product.description,
          developers: product.developers,
          publishers: product.publishers,
          languages: product.languages,
          releaseDate: product.releaseDate,
        }),
      );
    }
  }
  return entries;
};
