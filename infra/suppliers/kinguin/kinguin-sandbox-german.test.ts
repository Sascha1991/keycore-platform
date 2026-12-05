import { describe, expect, it, vi } from "vitest";

import {
  deeplGermanTranslator,
  kinguinPlainDescription,
  localizeKinguinSandboxMedia,
  segmentKinguinGermanSource,
} from "./kinguin-sandbox-german.js";
import { parseKinguinSandboxMedia } from "./kinguin-sandbox-media.js";

const syntheticKey = "fixture-only-not-a-real-key:fx";
const media = parseKinguinSandboxMedia({
  description:
    "<p>Escapa &amp; explora.</p><script>hidden test content</script><p>Un jeu narratif.</p>",
  languages: ["Spanish", "French"],
  developers: ["Studio Name"],
  publishers: ["Official Publisher"],
  releaseDate: "2026-03-26",
});

describe("German sandbox catalog content", () => {
  it("extracts only visible plain text and preserves paragraph order", () => {
    expect(kinguinPlainDescription(media.description)).toBe(
      "Escapa & explora.\n\nUn jeu narratif.",
    );
    expect(
      kinguinPlainDescription(
        '<h2>Info</h2><p hidden>not displayed</p><p>Zeile 1<br>Zeile 2</p><img src="keep-out">',
      ),
    ).toBe("Info\n\nZeile 1\nZeile 2");
  });

  it("translates descriptions and language labels and reuses unchanged content without sending names", async () => {
    const translate = vi.fn(async () => [
      "Entkomme und erkunde.\n\nEin erzählerisches Spiel.",
      "Spanisch",
      "Französisch",
    ]);
    const source = new Map([["fixture", media]]);
    const first = await localizeKinguinSandboxMedia(
      source,
      new Map(),
      translate,
    );
    expect(translate).toHaveBeenCalledExactlyOnceWith([
      "Escapa & explora.\n\nUn jeu narratif.",
      "Spanish",
      "French",
    ]);
    expect(first.get("fixture")).toMatchObject({
      developers: ["Studio Name"],
      publishers: ["Official Publisher"],
      german: {
        description: "Entkomme und erkunde.\n\nEin erzählerisches Spiel.",
        languages: ["Spanisch", "Französisch"],
      },
    });
    expect(await localizeKinguinSandboxMedia(source, first, translate)).toEqual(
      first,
    );
    expect(translate).toHaveBeenCalledTimes(1);
    const changed = new Map([
      ["fixture", { ...media, description: "<p>Neue Quelle</p>" }],
    ]);
    await localizeKinguinSandboxMedia(changed, first, translate);
    expect(translate).toHaveBeenLastCalledWith([
      "Neue Quelle",
      "Spanish",
      "French",
    ]);
  });

  it("keeps all parts of long and non-Latin text without splitting surrogate pairs", () => {
    const parts = [
      "Élément ".repeat(600).trim(),
      "日本語の文章".repeat(900),
      "ความยาว ".repeat(600).trim(),
    ];
    const segmented = segmentKinguinGermanSource(parts.join("\n\n"));
    expect(segmented.map(({ text }) => text)).toEqual(parts);
    expect(
      segmented.map(({ text, separator }) => text + separator).join(""),
    ).toBe(parts.join("\n\n"));
    const emoji = "🚀".repeat(7000);
    expect(
      segmentKinguinGermanSource(emoji)
        .map(({ text }) => text)
        .join(""),
    ).toBe(emoji);
  });

  it("checks quota and sizes provider batches with language auto-detection", async () => {
    const requests: { endpoint: string; init?: RequestInit }[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      requests.push({ endpoint: String(input), ...(init ? { init } : {}) });
      if (String(input).endsWith("/usage"))
        return Response.json({ character_count: 30, character_limit: 500_000 });
      const body = JSON.parse(String(init?.body)) as {
        text: string[];
        target_lang: string;
      };
      expect(body.target_lang).toBe("DE");
      expect(body).not.toHaveProperty("source_lang");
      expect(body.text.length).toBeLessThanOrEqual(30);
      expect(Buffer.byteLength(String(init?.body))).toBeLessThanOrEqual(
        120_000,
      );
      expect(init?.redirect).toBe("error");
      return Response.json({
        translations: body.text.map(() => ({ text: "Deutscher Abschnitt" })),
      });
    };
    const text = ["é".repeat(5900), "文".repeat(5900), "б".repeat(5700)].join(
      "\n\n",
    );
    const results = await deeplGermanTranslator(
      syntheticKey,
      fetcher,
    )(Array.from({ length: 10 }, () => text));
    expect(requests[0]?.endpoint).toBe("https://api-free.deepl.com/v2/usage");
    expect(requests.length).toBeGreaterThan(2);
    expect(results).toHaveLength(10);
    expect(results[0]).toBe(
      "Deutscher Abschnitt\n\nDeutscher Abschnitt\n\nDeutscher Abschnitt",
    );
  });

  it("does not submit text when the free quota is insufficient or a paid key is supplied", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ character_count: 499, character_limit: 500 }),
    );
    await expect(
      deeplGermanTranslator(syntheticKey, fetcher)(["Hello"]),
    ).rejects.toThrow("DEEPL_INSUFFICIENT_REMAINING_QUOTA");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(() =>
      deeplGermanTranslator("fixture-paid-not-a-real-key", fetcher),
    ).toThrow("DEEPL_FREE_API_KEY_REQUIRED");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
