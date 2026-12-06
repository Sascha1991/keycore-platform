import { createHash } from "node:crypto";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import type { KinguinSandboxMedia } from "./kinguin-sandbox-media.js";

type Child = DefaultTreeAdapterTypes.ChildNode;
type Translate = (texts: readonly string[]) => Promise<readonly string[]>;
const ignored = new Set([
  "script",
  "style",
  "template",
  "iframe",
  "object",
  "svg",
  "math",
  "noscript",
]);
const blocks = new Set([
  "p",
  "article",
  "div",
  "section",
  "li",
  "tr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
]);
const localLimit = 480_000;
const characters = (text: string): number => Array.from(text).length;

export const kinguinPlainDescription = (input: string): string => {
  const flatten = (node: Child): string => {
    if ("value" in node) return node.value;
    if (!("tagName" in node)) return "";
    if (
      ignored.has(node.tagName) ||
      node.attrs.some(
        ({ name, value }) =>
          name === "hidden" || (name === "aria-hidden" && value === "true"),
      )
    )
      return "";
    if (node.tagName === "br") return "\n";
    const text = node.childNodes.map(flatten).join("");
    return blocks.has(node.tagName) ? `\n\n${text}\n\n` : text;
  };
  return parseFragment(input)
    .childNodes.map(flatten)
    .join("")
    .replace(/[\t\f\v \u00a0]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
};

const sourceFields = (media: KinguinSandboxMedia) => {
  const description = kinguinPlainDescription(media.description);
  const { languages } = media;
  const sourceHash = createHash("sha256")
    .update(JSON.stringify([description, languages]))
    .digest("hex");
  return { description, languages, sourceHash };
};

export const localizeKinguinSandboxMedia = async (
  source: ReadonlyMap<string, KinguinSandboxMedia>,
  previous: ReadonlyMap<string, KinguinSandboxMedia>,
  translate: Translate,
): Promise<ReadonlyMap<string, KinguinSandboxMedia>> => {
  const output = new Map<string, KinguinSandboxMedia>();
  const pending = new Map<string, ReturnType<typeof sourceFields>>();
  const texts = new Set<string>();
  for (const [id, media] of source) {
    const fields = sourceFields(media);
    const cached = previous.get(id)?.german;
    if (
      cached?.sourceHash === fields.sourceHash &&
      (!fields.description || cached.description) &&
      (!fields.languages.length || cached.languages.length)
    ) {
      output.set(id, { ...media, german: cached });
      continue;
    }
    pending.set(id, fields);
    if (fields.description) texts.add(fields.description);
    for (const language of fields.languages) texts.add(language);
  }
  const inputs = [...texts];
  if (inputs.reduce((total, item) => total + characters(item), 0) > localLimit)
    throw new Error("STAGING_GERMAN_TRANSLATION_CHARACTER_LIMIT");
  const translations = inputs.length > 0 ? await translate(inputs) : [];
  if (
    translations.length !== inputs.length ||
    translations.some((item) => !item.trim())
  )
    throw new Error("STAGING_GERMAN_TRANSLATION_INCOMPLETE");
  const translated = new Map(
    inputs.map((item, index) => [item, translations[index] ?? ""]),
  );
  for (const [id, fields] of pending) {
    const media = source.get(id);
    if (!media) throw new Error("STAGING_GERMAN_TRANSLATION_SOURCE_MISSING");
    const description = translated.get(fields.description) ?? "";
    const languages = fields.languages.map(
      (label) => translated.get(label) ?? "",
    );
    if (
      description.length > 120_000 ||
      languages.some((label) => label.length > 100)
    )
      throw new Error("STAGING_GERMAN_TRANSLATION_SIZE_INVALID");
    output.set(id, {
      ...media,
      german: { sourceHash: fields.sourceHash, description, languages },
    });
  }
  return output;
};

interface Segment {
  readonly text: string;
  readonly separator: string;
}

export const segmentKinguinGermanSource = (input: string): Segment[] => {
  const maximum = 6_000;
  const parts: Segment[] = [];
  let rest = input.trim();
  while (rest.length > maximum) {
    const window = rest.slice(0, maximum);
    const split = [
      window.lastIndexOf("\n\n"),
      window.lastIndexOf("\n"),
      window.lastIndexOf(" "),
    ].find((index) => index >= maximum / 2);
    let cut = split ?? maximum;
    if (/[\uDC00-\uDFFF]/u.test(rest[cut] ?? "")) cut--;
    const separator = rest.slice(cut).startsWith("\n\n") ? "\n\n" : " ";
    parts.push({ text: rest.slice(0, cut).trimEnd(), separator });
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push({ text: rest, separator: "" });
  return parts;
};

const count = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("DEEPL_INVALID_USAGE_RESPONSE");
  return value;
};

export const deeplGermanTranslator = (
  key: string,
  fetcher: typeof fetch = fetch,
): Translate => {
  if (!/^[A-Za-z0-9_-]{20,128}:fx$/u.test(key))
    throw new Error("DEEPL_FREE_API_KEY_REQUIRED");
  const call = async (
    endpoint: "usage" | "translate",
    body?: string,
  ): Promise<unknown> => {
    const response = await fetcher(
      `https://api-free.deepl.com/v2/${endpoint}`,
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: `DeepL-Auth-Key ${key}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body }),
        redirect: "error",
        signal: AbortSignal.timeout(25_000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`DEEPL_HTTP_${response.status}`);
    }
    return response.json();
  };

  return async (texts) => {
    const parts = texts.map(segmentKinguinGermanSource);
    const chunks = parts.flat().map(({ text }) => text);
    if (!chunks.length) return texts.map(() => "");
    const needed = chunks.reduce((total, text) => total + characters(text), 0);
    if (needed > localLimit)
      throw new Error("STAGING_GERMAN_TRANSLATION_CHARACTER_LIMIT");
    const usage = await call("usage");
    if (
      !usage ||
      typeof usage !== "object" ||
      !("character_count" in usage) ||
      !("character_limit" in usage)
    )
      throw new Error("DEEPL_INVALID_USAGE_RESPONSE");
    if (needed + count(usage.character_count) > count(usage.character_limit))
      throw new Error("DEEPL_INSUFFICIENT_REMAINING_QUOTA");

    const batches: string[][] = [];
    let batch: string[] = [];
    let bytes = 40;
    for (const text of chunks) {
      const size = Buffer.byteLength(JSON.stringify(text), "utf8") + 1;
      if (batch.length === 30 || bytes + size > 120_000) {
        batches.push(batch);
        batch = [];
        bytes = 40;
      }
      batch.push(text);
      bytes += size;
    }
    if (batch.length) batches.push(batch);

    const results: string[] = [];
    for (const text of batches) {
      const data = await call(
        "translate",
        JSON.stringify({ text, target_lang: "DE" }),
      );
      const items =
        data && typeof data === "object" && "translations" in data
          ? data.translations
          : null;
      if (!Array.isArray(items) || items.length !== text.length)
        throw new Error("DEEPL_INVALID_RESPONSE");
      for (const item of items as unknown[]) {
        if (
          !item ||
          typeof item !== "object" ||
          !("text" in item) ||
          typeof item.text !== "string" ||
          !item.text.trim() ||
          item.text.length > 20_000
        )
          throw new Error("DEEPL_INVALID_RESPONSE");
        results.push(item.text.trim());
      }
    }
    let index = 0;
    return parts.map((group) =>
      group
        .map(({ separator }) => {
          const result = results[index++];
          if (result === undefined) throw new Error("DEEPL_INVALID_RESPONSE");
          return result + separator;
        })
        .join(""),
    );
  };
};
