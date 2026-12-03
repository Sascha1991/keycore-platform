import { describe, expect, it } from "vitest";

import {
  adminFinanceDays,
  resolveAdminFinancePeriod,
} from "./admin-finance.js";

describe("Finance calendar period", () => {
  const now = new Date("2026-03-31T22:15:00Z");

  it("uses the Berlin day across DST and an adjacent equal-length period", () => {
    expect(
      resolveAdminFinancePeriod(new URLSearchParams("period=last7"), now),
    ).toEqual({
      period: "last7",
      range: { from: "2026-03-26", to: "2026-04-01" },
      previous: { from: "2026-03-19", to: "2026-03-25" },
    });
    expect(
      resolveAdminFinancePeriod(
        new URLSearchParams("period=previous-month"),
        now,
      ).range,
    ).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(adminFinanceDays({ from: "2026-03-28", to: "2026-03-30" })).toEqual([
      "2026-03-28",
      "2026-03-29",
      "2026-03-30",
    ]);
  });

  it("rejects malformed, duplicate, reversed, future and oversized date ranges", () => {
    for (const search of [
      "period=custom&from=2026-02-30&to=2026-04-01",
      "period=custom&from=2026-04-01&to=2026-03-31",
      "period=custom&from=2026-04-01&to=2026-04-02",
      "period=custom&from=2025-12-01&to=2026-04-01",
      "period=today&period=all",
    ])
      expect(() =>
        resolveAdminFinancePeriod(new URLSearchParams(search), now),
      ).toThrow();
  });
});
