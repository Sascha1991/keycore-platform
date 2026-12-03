import {
  resolveAdminFinancePeriod,
  type AdminFinanceDateRange,
  type AdminFinancePeriod,
} from "./admin-finance.js";
import {
  AdminAccessError,
  hasAdminCapability,
  type AdminCapability,
  type AdminPrincipal,
} from "./admin-orders.js";

export const adminReportAreas = {
  orders: "ORDER_VIEW",
  customers: "CUSTOMER_VIEW",
  catalog: "CATALOG_VIEW",
  suppliers: "SUPPLIER_VIEW",
  promotions: "PROMOTION_VIEW",
  support: "SUPPORT_VIEW",
  fraud: "FRAUD_REVIEW_VIEW",
  finance: "FINANCE_VIEW",
} as const satisfies Record<string, AdminCapability>;

export type AdminReportArea = keyof typeof adminReportAreas;

export interface AdminReportAggregate {
  readonly kind: string;
  readonly bucket: "total" | "day" | "group";
  readonly day: string | null;
  readonly label: string | null;
  readonly currency: string | null;
  readonly count: number;
  readonly amountMinor: string;
}

export interface AdminReportRecord {
  readonly date: string;
  readonly id: string;
  readonly linkId: string | null;
  readonly currency: string | null;
  readonly values: readonly (string | null)[];
}

export interface AdminReportRecords {
  readonly columns: readonly {
    readonly label: string;
    readonly format?: "status" | "money";
  }[];
  readonly linkArea?: AdminReportArea;
  readonly records: readonly AdminReportRecord[];
  readonly nextCursorValue?: string;
}

export interface AdminReportSelection {
  readonly area: AdminReportArea | "overview";
  readonly availableAreas: readonly AdminReportArea[];
  readonly areas: readonly AdminReportArea[];
  readonly period: Exclude<AdminFinancePeriod, "all">;
  readonly range: AdminFinanceDateRange;
  readonly previous: AdminFinanceDateRange | null;
  readonly includeDaily: boolean;
}

export interface AdminReportsWorkspace extends AdminReportSelection {
  readonly current: readonly AdminReportAggregate[];
  readonly comparison: readonly AdminReportAggregate[];
}

export const resolveAdminReportSelection = (
  principal: AdminPrincipal,
  query: URLSearchParams,
  now: Date,
  exportPdf: boolean,
): AdminReportSelection => {
  for (const key of ["area", "detail"]) {
    if (query.getAll(key).length > 1)
      throw new AdminAccessError("ADMIN_INPUT_INVALID");
  }
  const rawArea = query.get("area") ?? "overview";
  if (rawArea !== "overview" && !Object.hasOwn(adminReportAreas, rawArea))
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  const area = rawArea as AdminReportSelection["area"];
  const availableAreas = (
    Object.keys(adminReportAreas) as AdminReportArea[]
  ).filter((name) => hasAdminCapability(principal, adminReportAreas[name]));
  if (area !== "overview" && !availableAreas.includes(area))
    throw new AdminAccessError("ADMIN_ACCESS_DENIED");

  const detail = query.get("detail");
  if (detail !== null && (!exportPdf || detail !== "daily"))
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  const dates = new URLSearchParams(query);
  if (!dates.has("period"))
    dates.set("period", exportPdf ? "custom" : "last30");
  const { period, range, previous } = resolveAdminFinancePeriod(dates, now);
  if (!range || period === "all")
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  return {
    area,
    availableAreas,
    areas: area === "overview" ? availableAreas : [area],
    period,
    range,
    previous,
    includeDaily: detail === "daily",
  };
};
