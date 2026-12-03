import {
  adminFinanceDays,
  type AdminReportAggregate,
  type AdminReportArea,
  type AdminReportsWorkspace,
} from "../../packages/platform/src/contracts.js";

type Value = "amount" | "average" | "count";
type Measure = readonly [kind: string, label: string, value?: Value];
type Breakdown = readonly [
  kind: string,
  label: string,
  showAmount?: boolean,
  literal?: boolean,
];

export const reportAreaLabels: Record<AdminReportsWorkspace["area"], string> = {
  overview: "Übersicht",
  orders: "Bestellungen",
  customers: "Kunden",
  catalog: "Produkte / Katalog",
  suppliers: "Lieferanten",
  promotions: "Rabatte & Kampagnen",
  support: "Support",
  fraud: "Betrugsprüfung",
  finance: "Finanzen",
};

const definitions: Record<
  AdminReportArea,
  {
    readonly measures: readonly Measure[];
    readonly groups: readonly Breakdown[];
    readonly trends: readonly Measure[];
    readonly basis: string;
  }
> = {
  orders: {
    measures: [
      ["orders", "Bestellungen"],
      ["guest", "Aktuell ohne Kontozuordnung"],
      ["delivered", "Erfolgreiche Auslieferungen"],
    ],
    groups: [
      ["orders", "Bestellungen nach Status"],
      ["order-payments", "Nach Zahlungsstatus"],
      ["fulfillment", "Nach Auslieferungsstatus"],
    ],
    trends: [
      ["orders", "Neue Bestellungen"],
      ["delivered", "Erfolgreiche Auslieferungen"],
    ],
    basis:
      "Bestellungen nach Anlagedatum, Auslieferungen nach dem ersten erfolgreichen Übergang. Status und Kontozuordnung entsprechen dem aktuellen Stand.",
  },
  customers: {
    measures: [
      ["registrations", "Neue Kundenkonten"],
      ["verified", "Davon aktuell verifiziert"],
      ["ordering-customers", "Konten mit Bestellungen"],
    ],
    groups: [["registrations", "Nach Verifizierungsstatus"]],
    trends: [
      ["registrations", "Registrierungen"],
      ["ordering-customers", "Konten am ersten Bestelltag im Zeitraum"],
    ],
    basis:
      "Registrierungen nach Anlagedatum; Verifizierung nach aktuellem Stand. Bestellende Konten zählen einmal am ersten Bestelltag im Zeitraum, unabhängig vom Zahlungsstatus.",
  },
  catalog: {
    measures: [
      ["product-units", "Einheiten mit erfasster Zahlung"],
      ["products", "Neue Katalogprodukte"],
      ["active-products", "Davon aktuell aktiv"],
    ],
    groups: [
      ["product-units", "Top-Produkte nach erfassten Einheiten", false, true],
      ["type-units", "Erfasste Einheiten nach Produkttyp"],
      ["products", "Neue Katalogprodukte nach Typ"],
    ],
    trends: [["product-units", "Einheiten mit erfasster Zahlung"]],
    basis:
      "Katalog nach Anlagedatum, Einheiten nach erstem erfassten Zahlungseingang. Spätere Erstattungen werden nicht abgezogen. Gleichnamige Produkte werden im Ranking zusammengefasst.",
  },
  suppliers: {
    measures: [
      ["procurements", "Neue Beschaffungsvorgänge"],
      ["suppliers", "Neue Lieferanten"],
      ["integrations", "Eingerichtete Integrationen"],
      ["supplier-syncs", "Gestartete Synchronisierungen"],
    ],
    groups: [
      ["integrations", "Nach Adaptertyp"],
      ["supplier-syncs", "Synchronisierungen nach Status"],
      [
        "supplier-syncs-by-name",
        "Synchronisierungen nach Lieferant",
        false,
        true,
      ],
      ["procurements", "Beschaffungen nach Status"],
    ],
    trends: [
      ["procurements", "Neue Beschaffungsvorgänge"],
      ["supplier-syncs", "Gestartete Synchronisierungen"],
    ],
    basis:
      "Anlage bzw. Start des jeweiligen Vorgangs; die Statusverteilung zeigt den aktuellen Stand.",
  },
  promotions: {
    measures: [
      ["redemptions", "Bestätigte Einlösungen"],
      ["campaigns", "Neue Kampagnen"],
      ["redemptions", "Gewährte Rabatte", "amount"],
    ],
    groups: [
      ["campaigns", "Kampagnen nach Status"],
      ["redemptions", "Einlösungen nach Kampagne", true, true],
    ],
    trends: [["redemptions", "Bestätigte Einlösungen"]],
    basis:
      "Anlagedatum der Kampagne bzw. Zeitpunkt der bestätigten Einlösung; reservierte und freigegebene Einlösungen zählen nicht.",
  },
  support: {
    measures: [
      ["support", "Eröffnete Fälle"],
      ["support-resolved", "Gelöste Fälle"],
      ["support-closed", "Geschlossene Fälle"],
    ],
    groups: [
      ["support", "Fälle nach Status"],
      ["support-priority", "Fälle nach Priorität"],
      ["support-category", "Fälle nach Kategorie"],
    ],
    trends: [
      ["support", "Eröffnete Fälle"],
      ["support-resolved", "Gelöste Fälle"],
    ],
    basis:
      "Eröffnungs-, Lösungs- oder Schließzeitpunkt der Fälle. Status und Prioritäten der eröffneten Fälle entsprechen dem aktuellen Stand.",
  },
  fraud: {
    measures: [
      ["fraud", "Eröffnete Prüfungen"],
      ["fraud-decisions", "Abgeschlossene Prüfungen"],
    ],
    groups: [
      ["fraud", "Eröffnete Prüfungen nach aktuellem Status"],
      ["fraud-decisions", "Abschlüsse nach Ergebnis"],
    ],
    trends: [
      ["fraud", "Eröffnete Prüfungen"],
      ["fraud-decisions", "Abgeschlossene Prüfungen"],
    ],
    basis:
      "Eröffnung oder Abschluss der Prüfung. Abgeschlossene Prüfungen umfassen Freigaben, Ablehnungen und Stornierungen.",
  },
  finance: {
    measures: [
      ["captures", "Erfasstes Zahlungsvolumen", "amount"],
      ["captures", "Erfasste Zahlungen"],
      ["captures", "Ø erfasster Bestellwert", "average"],
      ["refunds", "Vollständig erstattete Bestellungen"],
      ["refunds", "Vollständig erstatteter Bestellwert", "amount"],
      ["partial-refunds", "Teilweise erstattete Bestellungen"],
    ],
    groups: [],
    trends: [
      ["captures", "Erfasstes Zahlungsvolumen", "amount"],
      ["refunds", "Vollständig erstatteter Bestellwert", "amount"],
    ],
    basis:
      "Erster protokollierter Übergang je Zahlungszustand. Beträge bleiben je Währung getrennt. Teil-Erstattungsbeträge, Nettoumsatz, Steuern, Kosten und Margen werden nicht geschätzt.",
  },
};

const labels: Readonly<Record<string, string>> = {
  CONFIGURED: "Konfiguriert",
  SYNTHETIC: "Synthetisch",
  CANCELLED: "Storniert",
  APPROVED: "Freigegeben",
  REJECTED: "Abgelehnt",
  DRAFT: "Entwurf",
  ARCHIVED: "Archiviert",
  DISABLED: "Deaktiviert",
  VERIFIED: "Verifiziert",
  UNVERIFIED: "Nicht verifiziert",
  FAILED_TERMINAL: "Endgültig fehlgeschlagen",
};

export interface ReportFormats {
  readonly money: (minor: string, currency: string) => string;
  readonly count: (count: number) => string;
  readonly label: (code: string) => string;
}

export const buildReportView = (
  workspace: AdminReportsWorkspace,
  format: ReportFormats,
  selectedMetric: string | null = null,
) => {
  const days = adminFinanceDays(workspace.range);
  const filter = (
    rows: readonly AdminReportAggregate[],
    kind: string,
    bucket: AdminReportAggregate["bucket"],
  ) => rows.filter((row) => row.kind === kind && row.bucket === bucket);
  const value = (rows: readonly AdminReportAggregate[], type: Value) => {
    if (type === "count")
      return format.count(rows.reduce((sum, row) => sum + row.count, 0));
    return (
      rows
        .flatMap((row) => {
          if (!row.currency || row.count === 0) return [];
          const count = BigInt(row.count);
          const amount = BigInt(row.amountMinor);
          return format.money(
            String(type === "average" ? (amount + count / 2n) / count : amount),
            row.currency,
          );
        })
        .join(" / ") || "Nicht verfügbar"
    );
  };
  return workspace.areas.map((area) => {
    const definition = definitions[area];
    const cards = definition.measures.map(([kind, label, type = "count"]) => ({
      id: type === "count" ? kind : `${kind}-${type}`,
      kind,
      type,
      label,
      current: value(filter(workspace.current, kind, "total"), type),
      previous: workspace.previous
        ? value(filter(workspace.comparison, kind, "total"), type)
        : null,
    }));
    const selected =
      workspace.area === area
        ? cards.find((card) => card.id === selectedMetric)
        : undefined;
    const daily = new Map<string, AdminReportAggregate[]>();
    if (selected) {
      for (const row of filter(workspace.current, selected.kind, "day")) {
        if (!row.day || row.count === 0) continue;
        const existing = daily.get(row.day) ?? [];
        existing.push(row);
        daily.set(row.day, existing);
      }
    }
    return {
      area,
      basis: definition.basis,
      cards,
      drilldown: selected
        ? {
            card: selected,
            rows: days.flatMap((date) => {
              const rows = daily.get(date);
              return rows ? [{ date, value: value(rows, selected.type) }] : [];
            }),
          }
        : null,
      groups: definition.groups.map(([kind, label, showAmount, literal]) => ({
        kind,
        label,
        rows: filter(workspace.current, kind, "group").map((row) => ({
          label: literal
            ? (row.label ?? "")
            : (labels[row.label ?? ""] ?? format.label(row.label ?? "")),
          count: format.count(row.count),
          amount:
            showAmount && row.currency
              ? format.money(row.amountMinor, row.currency)
              : null,
        })),
        hasAmount: showAmount === true,
      })),
      trends: definition.trends.flatMap(([kind, label, type = "count"]) => {
        const daily = filter(workspace.current, kind, "day");
        const currencies =
          type === "amount"
            ? [
                ...new Set(
                  daily.flatMap((row) => (row.currency ? [row.currency] : [])),
                ),
              ]
            : [null];
        return currencies.map((currency) => {
          const totals = new Map<string, bigint>();
          for (const row of daily) {
            if (!row.day || (currency && row.currency !== currency)) continue;
            totals.set(
              row.day,
              (totals.get(row.day) ?? 0n) +
                (type === "amount"
                  ? BigInt(row.amountMinor)
                  : BigInt(row.count)),
            );
          }
          return {
            label: currency ? `${label} (${currency})` : label,
            points: days.map((date) => {
              const quantity = totals.get(date) ?? 0n;
              return {
                date,
                quantity,
                value: currency
                  ? format.money(String(quantity), currency)
                  : format.count(Number(quantity)),
              };
            }),
          };
        });
      }),
    };
  });
};

export type ReportView = ReturnType<typeof buildReportView>;

const relatedReportGroups: Readonly<Record<string, readonly string[]>> = {
  orders: ["order-payments", "fulfillment"],
  "product-units": ["type-units"],
  "supplier-syncs": ["supplier-syncs-by-name"],
  support: ["support-priority", "support-category"],
};

export const reportGroupsForMetric = (
  section: ReportView[number],
  kind: string,
) =>
  section.groups.filter(
    (group) =>
      group.kind === kind || relatedReportGroups[kind]?.includes(group.kind),
  );
