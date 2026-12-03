import type {
  AdminFinanceDateRange,
  AdminReportAggregate,
  AdminReportArea,
  AdminReportRecord,
  AdminReportRecords,
  AdminReadCursor,
} from "../../packages/platform/src/contracts.js";
import type { Queryable } from "./client.js";

export const firstPaymentTransition = `
  h.from_payment_status IS DISTINCT FROM h.to_payment_status
  AND NOT EXISTS (
    SELECT 1 FROM order_transition_history prior
    WHERE prior.order_id = h.order_id
      AND prior.to_payment_status = h.to_payment_status
      AND prior.from_payment_status IS DISTINCT FROM prior.to_payment_status
      AND (prior.occurred_at, prior.id) < (h.occurred_at, h.id)
  )`;

const start = "($1::date::timestamp AT TIME ZONE 'Europe/Berlin')";
const end = "(($2::date + 1)::timestamp AT TIME ZONE 'Europe/Berlin')";
const within = (time: string) => `${time} >= ${start} AND ${time} < ${end}`;

// Only static projections can become facts; request values are never SQL fragments.
const fact = (
  kind: string,
  from: string,
  time: string,
  {
    label = "NULL",
    units = "1",
    currency = "NULL",
    amount = "0",
    predicate = "true",
  } = {},
) => ({ kind, from, time, label, units, currency, amount, predicate });

const aggregateFact = ({
  kind,
  from,
  time,
  label,
  units,
  currency,
  amount,
  predicate,
}: ReturnType<typeof fact>) =>
  `SELECT '${kind}'::text AS kind, ${time} AS occurred_at, (${label})::text AS label,
  (${units})::bigint AS units, (${currency})::text AS currency, (${amount})::numeric AS amount
  FROM ${from} WHERE ${within(time)} AND (${predicate})`;

const orderSource = "keycore_orders o";
const supportSource = "support_cases s";
const fraudSource = "fraud_manual_review_cases r";
const catalogSource = "products p";
const captured = { predicate: "pay.status = 'CAPTURED'" };

const facts: Record<AdminReportArea, readonly ReturnType<typeof fact>[]> = {
  orders: [
    fact("orders", orderSource, "o.created_at", { label: "o.status" }),
    fact("order-payments", orderSource, "o.created_at", {
      label: "o.payment_status",
    }),
    fact("fulfillment", orderSource, "o.created_at", {
      label: "o.fulfillment_status",
    }),
    fact("guest", orderSource, "o.created_at", {
      predicate: "o.customer_id IS NULL",
    }),
    fact("delivered", "order_transition_history h", "h.occurred_at", {
      predicate: `h.to_fulfillment_status = 'SUCCEEDED'
        AND h.from_fulfillment_status IS DISTINCT FROM h.to_fulfillment_status
        AND NOT EXISTS (
          SELECT 1 FROM order_transition_history prior
          WHERE prior.order_id = h.order_id AND prior.to_fulfillment_status = 'SUCCEEDED'
            AND prior.from_fulfillment_status IS DISTINCT FROM prior.to_fulfillment_status
            AND (prior.occurred_at, prior.id) < (h.occurred_at, h.id)
        )`,
    }),
  ],
  customers: [
    fact("registrations", "keycore_customers c", "c.created_at", {
      label: "c.email_verification_state",
    }),
    fact("verified", "keycore_customers c", "c.created_at", {
      predicate: "c.email_verification_state = 'VERIFIED'",
    }),
    fact(
      "ordering-customers",
      `(
      SELECT o.customer_id, min(o.created_at) AS first_in_period
      FROM keycore_orders o WHERE o.customer_id IS NOT NULL AND ${within("o.created_at")}
      GROUP BY o.customer_id
    ) customers`,
      "customers.first_in_period",
    ),
  ],
  catalog: [
    fact("products", catalogSource, "p.created_at", {
      label: "p.product_type",
    }),
    fact("active-products", catalogSource, "p.created_at", {
      predicate: "p.active",
    }),
    fact(
      "product-units",
      "payment_events pay JOIN products p ON p.id = pay.product_id",
      "pay.occurred_at",
      {
        ...captured,
        label: "left(p.title, 120)",
        units: "pay.quantity",
      },
    ),
    fact(
      "type-units",
      "payment_events pay JOIN products p ON p.id = pay.product_id",
      "pay.occurred_at",
      {
        ...captured,
        label: "p.product_type",
        units: "pay.quantity",
      },
    ),
  ],
  suppliers: [
    fact("suppliers", "suppliers s", "s.created_at"),
    fact("integrations", "supplier_integrations i", "i.created_at", {
      label: "i.adapter_type",
    }),
    fact("supplier-syncs", "catalog_sync_runs r", "r.started_at", {
      label: "r.status",
    }),
    fact(
      "supplier-syncs-by-name",
      "catalog_sync_runs r JOIN suppliers s ON s.id = r.supplier_id",
      "r.started_at",
      {
        label: "left(s.display_name, 120)",
      },
    ),
    fact("procurements", "procurement_operations p", "p.created_at", {
      label: "p.status",
    }),
  ],
  promotions: [
    fact("campaigns", "promotion_campaigns c", "c.created_at", {
      label: "c.lifecycle",
    }),
    fact("redemptions", "promotion_redemptions r", "r.consumed_at", {
      label: "left(r.campaign_name_snapshot, 120)",
      currency: "r.currency",
      amount: "r.discount_amount_minor",
      predicate: "r.state = 'CONSUMED'",
    }),
  ],
  support: [
    fact("support", supportSource, "s.created_at", { label: "s.status" }),
    fact("support-priority", supportSource, "s.created_at", {
      label: "s.priority",
    }),
    fact("support-category", supportSource, "s.created_at", {
      label: "s.category",
    }),
    fact("support-resolved", supportSource, "s.resolved_at"),
    fact("support-closed", supportSource, "s.closed_at"),
  ],
  fraud: [
    fact("fraud", fraudSource, "r.opened_at", { label: "r.status" }),
    fact("fraud-decisions", fraudSource, "r.resolved_at", {
      label: "r.status",
    }),
  ],
  finance: [
    fact("captures", "payment_events pay", "pay.occurred_at", {
      ...captured,
      currency: "pay.currency",
      amount: "pay.customer_amount_minor",
    }),
    fact("refunds", "payment_events pay", "pay.occurred_at", {
      predicate: "pay.status = 'REFUNDED'",
      currency: "pay.currency",
      amount: "pay.customer_amount_minor",
    }),
    fact("partial-refunds", "payment_events pay", "pay.occurred_at", {
      predicate: "pay.status = 'PARTIALLY_REFUNDED'",
      currency: "pay.currency",
    }),
  ],
};

const reportPayments = (areas: readonly AdminReportArea[]) => {
  const paymentKinds = areas.includes("finance")
    ? "'CAPTURED', 'REFUNDED', 'PARTIALLY_REFUNDED'"
    : areas.includes("catalog")
      ? "'CAPTURED'"
      : null;
  return paymentKinds
    ? `payment_events AS MATERIALIZED (
    SELECT h.occurred_at, h.to_payment_status AS status,
      o.id AS order_id, o.operator_reference, o.product_id, o.quantity, o.currency, o.customer_amount_minor
    FROM order_transition_history h JOIN keycore_orders o ON o.id = h.order_id
    WHERE ${within("h.occurred_at")} AND h.to_payment_status IN (${paymentKinds})
      AND ${firstPaymentTransition}
  ),`
    : "";
};

export const loadAdminReportAggregates = async (
  database: Queryable,
  range: AdminFinanceDateRange,
  areas: readonly AdminReportArea[],
  detail: boolean,
): Promise<readonly AdminReportAggregate[]> => {
  if (!areas.length) return [];
  const summaries = detail
    ? `SELECT kind, currency, label, day, sum(units) AS count, sum(amount) AS amount,
        CASE WHEN grouping(day) = 0 THEN 'day' WHEN grouping(label) = 0 THEN 'group' ELSE 'total' END AS bucket
      FROM dated GROUP BY GROUPING SETS ((kind, currency), (kind, currency, day), (kind, currency, label))`
    : `SELECT kind, currency, NULL::text AS label, NULL::date AS day,
        sum(units) AS count, sum(amount) AS amount, 'total' AS bucket
      FROM dated GROUP BY kind, currency`;
  const result = await database.query<
    Omit<AdminReportAggregate, "count"> & { count: string }
  >(
    `WITH ${reportPayments(areas)} facts AS (
      ${areas
        .flatMap((area) => facts[area])
        .map(aggregateFact)
        .join(" UNION ALL ")}
    ), dated AS (
      SELECT kind, currency, label, units, amount,
        (occurred_at AT TIME ZONE 'Europe/Berlin')::date AS day
      FROM facts
    ), summaries AS (${summaries}), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY kind, currency, bucket ORDER BY count DESC, label, day) AS rank
      FROM summaries WHERE bucket <> 'group' OR label IS NOT NULL
    )
    SELECT kind, bucket, to_char(day, 'YYYY-MM-DD') AS day, label, currency,
      count::text AS count, amount::text AS "amountMinor"
    FROM ranked WHERE bucket <> 'group' OR rank <= 12
    ORDER BY kind, bucket, currency, day, rank`,
    [range.from, range.to],
  );
  return result.rows.map((row) => ({ ...row, count: Number(row.count) }));
};

type Column = readonly [
  label: string,
  expression: string,
  format?: "status" | "money",
];
interface RecordProjection {
  readonly id: string;
  readonly join?: string;
  readonly link?: readonly [area: AdminReportArea, id: string];
  readonly currency?: string;
  readonly fields: readonly Column[];
}

const customerRecord = {
  id: "c.id",
  link: ["customers", "c.id"],
  fields: [
    ["E-Mail-Adresse", "c.email_normalized"],
    ["Verifizierung", "c.email_verification_state", "status"],
    [
      "Bestellungen im Zeitraum",
      `(SELECT count(*) FROM keycore_orders owned
      WHERE owned.customer_id = c.id AND ${within("owned.created_at")})`,
    ],
  ],
} as const satisfies RecordProjection;
const orderRecord = {
  id: "o.id",
  join: "JOIN products p ON p.id = o.product_id LEFT JOIN keycore_customers c ON c.id = o.customer_id",
  link: ["orders", "o.id"],
  currency: "o.currency",
  fields: [
    ["Bestellnummer", "o.operator_reference"],
    [
      "Kunden-E-Mail",
      "coalesce(c.email_normalized, o.checkout_email_normalized)",
    ],
    ["Produkt", "p.title"],
    ["Plattform", "p.platform"],
    ["Menge", "o.quantity"],
    ["Betrag", "o.customer_amount_minor", "money"],
    ["Zahlung", "o.payment_status", "status"],
    ["Risiko", "o.risk_status", "status"],
    ["Beschaffung", "o.procurement_status", "status"],
    ["Auslieferung", "o.fulfillment_status", "status"],
    ["Bestellstatus", "o.status", "status"],
  ],
} as const satisfies RecordProjection;
const productRecord = {
  id: "p.id",
  link: ["catalog", "p.id"],
  fields: [
    ["Produkt", "p.title"],
    ["Produkttyp", "p.product_type", "status"],
    ["Plattform", "p.platform"],
    ["Lebenszyklus", "p.lifecycle", "status"],
  ],
} as const satisfies RecordProjection;
const supportRecord = {
  id: "s.id",
  link: ["support", "s.id"],
  fields: [
    ["Support-ID", "left(s.id::text, 13)"],
    ["Kategorie", "s.category", "status"],
    ["Priorität", "s.priority", "status"],
    ["Aktueller Status", "s.status", "status"],
  ],
} as const satisfies RecordProjection;
const fraudRecord = {
  id: "r.id",
  link: ["fraud", "r.id"],
  join: "JOIN keycore_orders o ON o.id = r.order_id",
  fields: [
    ["Bestellnummer", "o.operator_reference"],
    ["Prüfstatus", "r.status", "status"],
  ],
} as const satisfies RecordProjection;
const paymentRecord = {
  id: "pay.order_id",
  link: ["orders", "pay.order_id"],
  currency: "pay.currency",
  fields: [
    ["Bestellnummer", "pay.operator_reference"],
    ["Zahlungsstatus", "pay.status", "status"],
  ],
} as const satisfies RecordProjection;
const paymentAmountRecord: RecordProjection = {
  ...paymentRecord,
  fields: [
    ...paymentRecord.fields,
    ["Bestellwert", "pay.customer_amount_minor", "money"],
  ],
};

// Each drilldown uses the same source, date expression and predicate as its KPI.
const recordsByKind: Readonly<Record<string, RecordProjection>> = {
  orders: orderRecord,
  guest: orderRecord,
  delivered: {
    ...orderRecord,
    join: `JOIN keycore_orders o ON o.id = h.order_id ${orderRecord.join}`,
  },
  registrations: customerRecord,
  verified: customerRecord,
  "ordering-customers": {
    ...customerRecord,
    join: "JOIN keycore_customers c ON c.id = customers.customer_id",
  },
  products: productRecord,
  "active-products": productRecord,
  "product-units": {
    ...productRecord,
    id: "pay.order_id",
    fields: [...productRecord.fields, ["Einheiten", "pay.quantity"]],
  },
  suppliers: {
    id: "s.id",
    link: ["suppliers", "s.id"],
    fields: [
      ["Lieferant", "s.display_name"],
      ["Lieferantencode", "s.supplier_code"],
    ],
  },
  integrations: {
    id: "i.id",
    join: "JOIN suppliers s ON s.id = i.supplier_id",
    link: ["suppliers", "s.id"],
    fields: [
      ["Lieferant", "s.display_name"],
      ["Adapter", "i.adapter_type", "status"],
      ["Status", "i.status", "status"],
    ],
  },
  "supplier-syncs": {
    id: "r.id",
    join: "JOIN suppliers s ON s.id = r.supplier_id",
    link: ["suppliers", "s.id"],
    fields: [
      ["Lieferant", "s.display_name"],
      ["Modus", "r.mode", "status"],
      ["Status", "r.status", "status"],
    ],
  },
  procurements: {
    id: "p.id",
    join: "JOIN keycore_orders o ON o.id = p.order_id",
    link: ["orders", "o.id"],
    fields: [
      ["Bestellnummer", "o.operator_reference"],
      ["Menge", "p.quantity"],
      ["Beschaffungsstatus", "p.status", "status"],
    ],
  },
  campaigns: {
    id: "c.id",
    link: ["promotions", "c.id"],
    fields: [
      ["Kampagne", "c.name"],
      ["Rabattcode", "c.code"],
      ["Status", "c.lifecycle", "status"],
      ["Typ", "c.discount_type", "status"],
    ],
  },
  redemptions: {
    id: "r.id",
    link: ["promotions", "r.campaign_id"],
    currency: "r.currency",
    join: "JOIN keycore_orders o ON o.id = r.order_id",
    fields: [
      ["Kampagne", "r.campaign_name_snapshot"],
      ["Rabattcode", "r.code_snapshot"],
      ["Bestellnummer", "o.operator_reference"],
      ["Rabatt", "r.discount_amount_minor", "money"],
      ["Endbetrag", "r.final_amount_minor", "money"],
    ],
  },
  support: supportRecord,
  "support-resolved": supportRecord,
  "support-closed": supportRecord,
  fraud: fraudRecord,
  "fraud-decisions": fraudRecord,
  captures: paymentAmountRecord,
  refunds: paymentAmountRecord,
  "partial-refunds": paymentRecord,
};

export const loadAdminReportRecords = async (
  database: Queryable,
  area: AdminReportArea,
  kind: string,
  range: AdminFinanceDateRange,
  after?: AdminReadCursor,
): Promise<AdminReportRecords> => {
  const source = facts[area].find((item) => item.kind === kind);
  const projection = Object.hasOwn(recordsByKind, kind)
    ? recordsByKind[kind]
    : undefined;
  if (!source || !projection) return { columns: [], records: [] };
  const result = await database.query<AdminReportRecord>(
    `WITH ${reportPayments(source.from.startsWith("payment_events") ? [area] : [])} records AS (
      SELECT ${source.time} AS occurred_at, ${projection.id} AS id,
        (${projection.link?.[1] ?? "NULL"})::text AS "linkId",
        (${projection.currency ?? "NULL"})::text AS currency,
        ARRAY[${projection.fields.map(([, expression]) => `(${expression})::text`).join(", ")}] AS "values"
      FROM ${source.from} ${projection.join ?? ""}
      WHERE ${within(source.time)} AND (${source.predicate})
        ${after ? `AND (${source.time}, ${projection.id}) < ($3::timestamptz, $4::uuid)` : ""}
      ORDER BY ${source.time} DESC, ${projection.id} DESC LIMIT 26
    )
    SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS date,
      id::text, "linkId", currency, "values"
    FROM records ORDER BY occurred_at DESC, id DESC`,
    [range.from, range.to, ...(after ? [after.sortValue, after.id] : [])],
  );
  return {
    columns: projection.fields.map(([label, , format]) =>
      format ? { label, format } : { label },
    ),
    ...(projection.link ? { linkArea: projection.link[0] } : {}),
    records: result.rows,
  };
};
