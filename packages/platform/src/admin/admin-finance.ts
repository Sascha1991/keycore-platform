import { AdminAccessError } from "./admin-orders.js";

export const adminFinancePeriods = [
  "all",
  "today",
  "last7",
  "last30",
  "month",
  "previous-month",
  "custom",
] as const;
export type AdminFinancePeriod = (typeof adminFinancePeriods)[number];

export interface AdminFinanceDateRange {
  readonly from: string;
  readonly to: string;
}

export interface AdminFinancePeriodSelection {
  readonly period: AdminFinancePeriod;
  readonly range: AdminFinanceDateRange | null;
  readonly previous: AdminFinanceDateRange | null;
}

const dayMs = 86_400_000;
const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayMsFrom = (day: string | null): number => {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/u.test(day))
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(ms) || dayKey(ms) !== day || day < "2000-01-01")
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  return ms;
};

const berlinDay = (now: Date): string => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((value) => value.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};

export const resolveAdminFinancePeriod = (
  query: URLSearchParams,
  now: Date,
): AdminFinancePeriodSelection => {
  for (const key of ["period", "from", "to"]) {
    if (query.getAll(key).length > 1)
      throw new AdminAccessError("ADMIN_INPUT_INVALID");
  }
  const period = query.get("period") ?? "all";
  if (!adminFinancePeriods.some((value) => value === period))
    throw new AdminAccessError("ADMIN_INPUT_INVALID");
  const selected = period as AdminFinancePeriod;
  if (selected === "all")
    return { period: selected, range: null, previous: null };
  const today = dayMsFrom(berlinDay(now));
  const calendar = new Date(today);
  const monthStart = Date.UTC(
    calendar.getUTCFullYear(),
    calendar.getUTCMonth(),
    1,
  );
  let from = today;
  let to = today;
  if (selected === "last7") from -= 6 * dayMs;
  if (selected === "last30") from -= 29 * dayMs;
  if (selected === "month") from = monthStart;
  if (selected === "previous-month") {
    from = Date.UTC(calendar.getUTCFullYear(), calendar.getUTCMonth() - 1, 1);
    to = monthStart - dayMs;
  }
  if (selected === "custom") {
    from = dayMsFrom(query.get("from"));
    to = dayMsFrom(query.get("to"));
    if (from > to || to > today || (to - from) / dayMs >= 92)
      throw new AdminAccessError("ADMIN_INPUT_INVALID");
  }
  return {
    period: selected,
    range: { from: dayKey(from), to: dayKey(to) },
    previous:
      dayKey(from - (to - from + dayMs)) >= "2000-01-01"
        ? { from: dayKey(from - (to - from + dayMs)), to: dayKey(from - dayMs) }
        : null,
  };
};

export const adminFinanceDays = (
  range: AdminFinanceDateRange,
): readonly string[] => {
  const from = dayMsFrom(range.from);
  const to = dayMsFrom(range.to);
  const days = (to - from) / dayMs + 1;
  if (days < 1 || days > 92) throw new AdminAccessError("ADMIN_INPUT_INVALID");
  return Array.from({ length: days }, (_, i) => dayKey(from + i * dayMs));
};
