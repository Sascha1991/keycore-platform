import { reportAreaLabels, type ReportView } from "./admin-report-model.js";

type PdfSection = Pick<ReportView[number], "area" | "basis" | "trends"> & {
  readonly cards: readonly Pick<
    ReportView[number]["cards"][number],
    "label" | "current" | "previous"
  >[];
  readonly groups: readonly Pick<
    ReportView[number]["groups"][number],
    "label" | "rows" | "hasAmount"
  >[];
};

interface Line {
  readonly text: string;
  readonly heading?: boolean;
}

// Keep the document byte-for-byte ASCII for Node's string HTTP response.
const pdfText = (value: string): string =>
  Array.from(
    value.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, " "),
    (char) => {
      const code = char.charCodeAt(0);
      if (code >= 160 && code <= 255)
        return `\\${code.toString(8).padStart(3, "0")}`;
      if (char === "€") return "\\200";
      if (code > 126) return "?";
      return /[\\()]/u.test(char) ? `\\${char}` : char;
    },
  ).join("");

const wrap = (text: string): string[] => {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/u)) {
    const parts = word.match(/.{1,50}/gu) ?? [];
    for (const part of parts) {
      if (line && line.length + part.length >= 50) {
        lines.push(line);
        line = "";
      }
      line += line ? ` ${part}` : part;
    }
  }
  if (line) lines.push(line);
  return lines;
};

export const renderAdminReportPdf = (
  sections: readonly PdfSection[],
  period: string,
  previous: string | null,
  includeDaily: boolean,
): string => {
  const pages: { section: string; lines: Line[] }[] = [];
  if (!sections.length)
    pages.push({
      section: "Übersicht",
      lines: [{ text: "Keine freigegebenen Berichtsbereiche." }],
    });
  for (const section of sections) {
    const sectionTitle = reportAreaLabels[section.area];
    let page: Line[] = [];
    const add = (text: string, heading = false) => {
      const lines = wrap(text);
      if (page.length + lines.length + (heading ? 1 : 0) > 40) {
        pages.push({ section: sectionTitle, lines: page });
        page = [];
      }
      page.push(...lines.map((text) => ({ text, heading })));
    };
    add(section.basis);
    add("Kennzahlen", true);
    for (const card of section.cards) {
      add(
        `${card.label}: ${card.current}${card.previous === null ? "" : ` | Vorzeitraum: ${card.previous}`}`,
      );
    }
    for (const group of section.groups) {
      add(group.label, true);
      if (!group.rows.length) add("Keine Daten im Zeitraum");
      for (const row of group.rows)
        add(
          `${row.label}: ${row.count}${row.amount ? ` | ${row.amount}` : ""}`,
        );
    }
    if (includeDaily) {
      for (const trend of section.trends) {
        add(`${trend.label} - Tage mit Aktivität`, true);
        const active = trend.points.filter((point) => point.quantity !== 0n);
        if (!active.length) add("Keine Aktivität im Zeitraum");
        for (const point of active) add(`${point.date}: ${point.value}`);
      }
    }
    pages.push({ section: sectionTitle, lines: page });
  }
  const children = pages.map((_, index) => `${5 + 2 * index} 0 R`);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${children.join(" ")}] /Count ${children.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  const draw = (value: string, y: number, size: number, bold = false) =>
    `BT /${bold ? "F2" : "F1"} ${size} Tf 46 ${y} Td (${pdfText(value)}) Tj ET`;
  for (const [index, page] of pages.entries()) {
    const stream = [
      draw("KeyRaNo | Berichte & Statistiken", 790, 18, true),
      draw(page.section, 765, 14, true),
      draw(`Zeitraum: ${period} | Europe/Berlin`, 744, 10),
      ...(previous ? [draw(`Vorzeitraum: ${previous}`, 729, 10)] : []),
      "0.68 0.74 0.8 RG 46 715 m 549 715 l S",
      ...page.lines.map((line, row) =>
        draw(line.text, 695 - 15 * row, 10, line.heading),
      ),
      draw(`Interner Bericht | Seite ${index + 1} von ${pages.length}`, 43, 9),
    ].join("\n");
    const streamId = objects.length + 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  return (
    pdf +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  );
};
