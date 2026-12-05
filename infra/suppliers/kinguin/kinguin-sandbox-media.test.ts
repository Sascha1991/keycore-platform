import { describe, expect, it, vi } from "vitest";

import {
  kinguinSandboxImageUrl,
  readKinguinSandboxMedia,
} from "./kinguin-sandbox-media.js";

describe("Kinguin Sandbox display metadata", () => {
  it("requests only the selected product IDs and keeps display metadata without purchase fields", async () => {
    const screenshot = "https://cdns.kinguin.net/products/screenshot.png";
    const requestJson = vi.fn(async () => ({
      _embedded: {
        products: [
          {
            productId: "synthetic-01",
            description: "<p>Official synthetic description.</p>",
            images: {
              cover: { url: "https://unrelated.example/cover.png" },
              screenshots: [
                { url: screenshot },
                { url: screenshot },
                { url: "https://cdns.kinguin.net/graphic.svg" },
              ],
            },
            developers: ["Studio"],
            releaseDate: "2026-03-26T00:00:00Z",
            offers: [{ price: 99 }],
            activationDetails: "Not display metadata",
          },
        ],
      },
      page: { totalElements: 1, totalPages: 1 },
    }));
    const media = await readKinguinSandboxMedia({ requestJson }, [
      "synthetic-01",
    ]);
    expect(requestJson).toHaveBeenCalledWith({
      method: "GET",
      path: "/v2/products",
      operation: "kinguinSandboxMedia",
      query: { productId: "synthetic-01", page: 1, limit: 25 },
    });
    expect(media.get("synthetic-01")).toEqual({
      cover: null,
      thumbnail: null,
      gallery: [screenshot],
      description: "<p>Official synthetic description.</p>",
      developers: ["Studio"],
      publishers: [],
      languages: [],
      releaseDate: "2026-03-26",
    });
  });

  it("rejects foreign, insecure, credentialed and tracking URLs", () => {
    for (const url of [
      "http://cdns.kinguin.net/a.png",
      "https://cdns.kinguin.net.example/a.png",
      "https://attacker@cdns.kinguin.net/a.png",
      "https://cdns.kinguin.net/a.png?x=1",
      "https://cdns.kinguin.net/a.svg",
      "https://cdns.kinguin.net:6443/a.png",
    ])
      expect(kinguinSandboxImageUrl(url)).toBeNull();
  });

  it("rejects incomplete or unexpected provider results before they can be stored", async () => {
    await expect(
      readKinguinSandboxMedia(
        {
          requestJson: async () => ({
            _embedded: { products: [{ productId: "other" }] },
            page: { totalElements: 1, totalPages: 1 },
          }),
        },
        ["wanted"],
      ),
    ).rejects.toThrow("KINGUIN_MEDIA_RESPONSE_MISMATCH");
    await expect(
      readKinguinSandboxMedia(
        {
          requestJson: async () => ({
            _embedded: { products: [] },
            page: { totalElements: 0, totalPages: 0 },
          }),
        },
        ["wanted"],
      ),
    ).rejects.toThrow("KINGUIN_MEDIA_RESPONSE_INCOMPLETE");
  });
});
