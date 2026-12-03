import { describe, expect, it } from "vitest";
import { renderAdminReportPdf } from "./admin-report-pdf.js";

describe("admin report PDF", () => {
  it("writes aligned cross-references across pages and escapes free-text labels", () => {
    const report: Parameters<typeof renderAdminReportPdf>[0] = [
      {
        area: "catalog",
        basis: "Testdaten für Berichte",
        cards: [{ label: "Erfasst", current: "1", previous: "0" }],
        groups: [
          {
            label: "Produkte",
            rows: [
              { label: "Spiel (Köln) \\ Bundle", count: "1", amount: null },
            ],
            hasAmount: false,
          },
        ],
        trends: [
          {
            label: "Verlauf",
            points: Array.from({ length: 60 }, () => ({
              date: "2026-09-02",
              quantity: 1n,
              value: "1",
            })),
          },
        ],
      },
    ];
    const render = (daily: boolean) =>
      renderAdminReportPdf(report, "02.09.2026", null, daily);
    const pdf = render(true);
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain(String.raw`Spiel \(K\366ln\) \\ Bundle`);
    expect(pdf).not.toMatch(/[^\x00-\x7f]/u);
    expect(render(false)).not.toContain("2026-09-02: 1");
    const xref = Number(/startxref\n(\d+)/u.exec(pdf)?.[1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    for (const [index, offset] of [
      ...pdf.matchAll(/^(\d{10}) 00000 n /gmu),
    ].entries()) {
      expect(pdf.slice(Number(offset[1]))).toMatch(
        new RegExp(`^${index + 1} 0 obj\\n`, "u"),
      );
    }
  });
});
