# Admin Panel V1.1 Implementation Report

## Result

Admin Panel V1.1 builds on the merged V1 security and domain architecture. It
introduces a denser KeyRaNo operations workspace with shared page action bars,
KPI cards, filter panels, responsive workspace grids, consistent tables,
product and supplier media fallbacks, and polished empty and unavailable
states. Existing protected mutations remain unchanged.

Human Browser Review Correction Pass 01/13 refines the global shell and
Dashboard against the supplied Übersicht reference. It adds a coherent local
SVG icon system, integrated KeyRaNo Admin branding, active navigation states,
balanced responsive Dashboard composition and real operational modules. The
category was then ready for Human browser review; later correction passes are
recorded below as they reach that same review boundary.

Human Browser Review Correction Pass 04/13 rebuilds `Produkte / Katalog` as
an authoritative read-only workspace. Global Product KPIs, server-side search,
domain filters, stable sorting/pagination and a bounded Product detail use the
canonical Product, active supplier-offer and Storefront publication records.
No Product mutation, invented customer price or supplier-secret path was added.
The subsequent Human correction centralizes field-specific lifecycle,
platform and Product-type labels, removes duplicate fallback options and makes
platform filtering capitalization-insensitive for existing `PC`, `Xbox` and
`PlayStation` data without rewriting stored Product values.

Category 05/13 now separates authoritative Supplier master data from optional
technical integrations. Supplier creation is name-only and persists a neutral
record without credentials, capabilities, sync runs, Products, mappings or
offers. A distinct protected workflow can attach the one actually supported
staging adapter. The existing synthetic Supplier, its four Products, mappings,
offers and synchronization evidence remain unchanged. The final Human browser
review accepted Category 05/13 with this boundary intact.

Category 06/13 adds an authoritative, staging-safe Campaign workspace and a
real code-required discount path through KeyCore pricing, immutable Price Locks,
WooCommerce checkout and captured Orders. Campaigns are created as Drafts,
support percentage or fixed EUR reductions, bounded Product eligibility,
optional minimum subtotal and a concurrency-safe global usage limit. Failed or
cancelled payment attempts release their reservation; confirmed capture consumes
it and preserves an immutable Order snapshot. Final Human browser review accepted
the Campaign overview, Create, Edit and detail workflows and their established
domain boundaries.

The Category 06 UX correction keeps that domain boundary unchanged while making
the Campaign workspace easier to operate and verify. KPI cards now act as
explicit quick filters without opening the advanced filter panel, manual filters
show their active count, Create and Edit use the same grouped form language, and
validation failures retain safe submitted values. Usage limits are an explicit
unlimited/limited choice, percentage and fixed-EUR units follow the selected
rule, Product counts use natural German wording, and confirmed usage names the
operator-facing Order reference before its UUID. Selected Products are still
assigned immediately after Draft creation through the existing bounded,
server-side search; no client script, broader CSP or second Campaign creation
contract was introduced.

## Functional changes

- Dashboard KPI cards are accessible links. `Aufmerksamkeit`, `In Bearbeitung`
  and `Fehlgeschlagen` use validated operational views whose PostgreSQL
  predicates match the dashboard aggregate definitions.
- The Dashboard now ranks at most three qualifying paid Products from the last
  30 days. The PostgreSQL aggregate uses the shared captured-payment state
  contract, sums Order quantity, excludes failed/unpaid Orders and applies a
  deterministic title/ID tie-break.
- Compact service status is limited to the serving Admin application and the
  PostgreSQL query that produced the page. Other services are explicitly not
  evaluated without a current authoritative health check.
- Customer, supplier, support and fraud lists retain their established search,
  filter, KPI and table presentation. The Product workspace now uses global
  Product aggregates independently from its bounded filtered result page.
- Authorized `PROJECT_OWNER` users can create a Supplier with only a normalized
  display name. Canonical UUID, internal code and idempotency identity are
  generated server-side; no provider or adapter is selected during creation.
- A new Supplier starts registered with empty capabilities and no fabricated
  synchronization, Product, mapping, offer, health or publication state. The
  existing list, global KPI, search, filters and sorting reflect the persisted
  record directly.
- A separate `Integration einrichten` workflow is available only for a Supplier
  without an integration. Its adapter registry exposes only the credential-less
  `Synthetischer Testadapter` in `STAGING`. Saving it does not test a connection
  or start synchronization, and unsupported actions are absent.
- Authorized users can rename only the Supplier display name from its detail.
  Supplier ID, integration, internal code, derived states, timestamps and
  aggregates remain immutable in that workflow.
- Product search covers title, Product UUID and verified canonical identifiers.
  Lifecycle, platform, type, current-offer, deliverability and publication
  filters are applied server-side and bound to signed cursor fingerprints.
- Product lifecycle, platform and type filters derive from shared allowlists and
  use the same field-specific German labels as list and detail. Unknown values
  are described by field rather than by the generic status fallback.
- Product detail exposes only canonical identity, lifecycle, publication and a
  maximum of 25 identifiers and supplier-offer relationships. Raw supplier
  metadata, credentials, Product Keys and ambiguous Product pricing are omitted.
- Finance and Reports share the existing captured-payment-volume contract but
  have distinct page descriptions and honest unavailable states for missing
  historical series, margin, tax and accounting authority.
- Settings preserves versioned Operations Controls and clearly separates
  deployment-controlled or unavailable configuration areas.
- Staff keeps the existing audited create, role, permission and lifecycle
  operations while presenting useful status cards and a clearer create entry.
- `Rabatte & Kampagnen` is a permission-protected management workspace with
  global KPIs, bounded search, structured filters, stable sort/pagination,
  Campaign detail, Draft-first creation, versioned editing, bounded Product
  selection and explicit lifecycle confirmations.
- Code-required Campaigns share one uppercase normalization contract between
  Admin, Storefront and persistence. The initial policy allows one non-combinable
  code per checkout. Automatic Campaigns, multiple codes and per-customer limits
  are intentionally not exposed.
- Percentage and fixed-amount discounts use integer arithmetic. A Campaign can
  apply to all eligible Products or canonical selected Product IDs. The optional
  minimum is the single eligible Product subtotal; mixed carts and quantities
  above one remain unsupported by this bounded initial integration.
- Checkout validates the original authoritative Product price, creates one
  promotion reservation, writes the discounted amount into the existing Price
  Lock and consumes usage only after payment capture. Failed, cancelled or
  blocked attempts release usage; replay uses the consumed snapshot even after
  later Campaign disablement.
- Campaign detail shows recent bounded usage and safe monetary evidence. The
  corresponding Admin Order detail renders the immutable Campaign name, code,
  rule and original/discounted/final amounts without customer secrets.

## Security and data boundaries

- Route capabilities, exact-Origin checks, path-bound CSRF, exact form fields,
  optimistic concurrency, session revocation and audit behavior are preserved.
- No second Product Key reveal path was added. No key, claim code, session,
  provider credential, ciphertext or raw audit metadata is rendered.
- Dashboard operational views are allowlisted. Their filters are included in
  signed cursor fingerprints and implemented as parameter-free fixed SQL
  predicates.
- Lists remain server-bounded and the existing independent supplier aggregates
  remain unchanged.
- Supplier viewing does not imply mutation authority. `SUPPLIER_MANAGE` is
  checked independently, and denied attempts are safely audited.
- Supplier create, integration and edit POSTs require exact fields, exact Origin
  and path-bound CSRF. Creation and integration setup are idempotent by their
  server-generated operation identities; renames use optimistic record
  versions. Each successful persistence operation and its safe audit event share
  one PostgreSQL transaction.
- Migration `034_supplier_admin_version` adds only the positive,
  default-initialized `suppliers.record_version` column and preserves all
  existing Supplier, catalog and offer data.
- Reversible migration `035_supplier_integrations` adds the optional one-to-one
  integration boundary and backfills only known legacy synthetic Supplier
  records. Its rollback drops integration metadata while preserving Suppliers,
  catalog records, mappings, offers and synchronization history. No dependency
  or production configuration change is required.
- Reversible migration `036_promotion_campaigns` adds Campaigns, canonical
  Product eligibility and reservation/consumption snapshots. Database
  constraints enforce normalized unique codes, valid schedules and positive
  non-zero payable totals; a trigger prevents mutation or deletion of consumed
  Order evidence. No existing Order, Product, Supplier or UAT fixture is reset.
- `PROMOTION_VIEW` and `PROMOTION_MANAGE` are enforced independently of hidden
  controls. All Admin mutations retain exact Origin, path-bound CSRF, exact-field
  parsing, optimistic versions, transactional audit and no state-changing GET.

## Reference review

| Reference                    | Result                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Gesamtübersicht              | `PARTIALLY_COVERED`: reference composition, icons and real operational modules; no authoritative historic capture series or tax-status domain |
| Berichte & Statistiken       | `PARTIALLY_ALIGNED`: KPI and analysis layout present; no fabricated time series or category split                                             |
| Einstellungen                | `PARTIALLY_ALIGNED`: tabbed hierarchy and real Operations Controls; unsupported settings remain unavailable                                   |
| Bestellungen                 | `ALIGNED`: action bar, real filters, state-rich bounded table and detail path                                                                 |
| Finanzen                     | `PARTIALLY_ALIGNED`: authoritative payment/refund metrics; no invented net profit, tax or margin                                              |
| Lieferanten                  | `HUMAN_ACCEPTED`: Supplier master data, optional staging integration, audited creation and display-name editing                               |
| Kunden                       | `ALIGNED_WITH_DOMAIN_LIMIT`: account/order summaries; no invented names, onboarding or authentication mutation                                |
| Mitarbeiter & Rollen         | `ALIGNED`: real staff lifecycle and permission actions retained in the denser layout                                                          |
| Produkte / Katalog           | `READY_FOR_HUMAN_BROWSER_REVIEW`: global KPIs, real filters, bounded detail and semantic fallback media; no unsafe write or invented price    |
| Rabatte & Kampagnen          | `HUMAN_ACCEPTED`: authoritative code-required Campaign management, checkout application and immutable Order evidence                          |
| Support                      | `HUMAN_ACCEPTED`: customer and internal ticket creation, short IDs, message visibility, transitions and attributable activity                 |
| Admin-Panel Gesamt           | `PARTIALLY_ALIGNED`: shared visual language and operational modules; deep workflows remain constrained by existing authority                  |
| Markierte Produkt-Action-Bar | `ALIGNED`: reusable title/description/search/filter/action composition implemented                                                            |

## Accepted limitations

- There is no customer admin onboarding, catalog import/create mutation,
  supplier credential onboarding, fraud
  resolution, refund initiation or production-shaped identity transport.
- Category 06 intentionally omits automatic Campaigns, multiple codes per
  Campaign, code generation, per-customer limits, audience targeting, category/
  Supplier scope, mixed carts, quantities above one and zero-payable Orders.
  Only EUR is supported. These controls are absent rather than cosmetic.
- Existing Product pricing and profitability selection remains authoritative
  before the Campaign reduction. The bounded Storefront adapter caps the accepted
  discount and never trusts a browser-submitted amount. Full and partial refund
  restoration is not implemented; a consumed use remains consumed because the
  current refund domain has no authoritative reversal event for promotions.
- A historical Dashboard capture series cannot use the established conservative
  `CAPTURED + REFUNDED + PARTIALLY_REFUNDED` contract with one consistent,
  immutable capture timestamp in the current model. The payment-volume panel
  therefore remains an explicit polished limitation instead of showing an
  inferred chart.
- Comparison periods, payment-method distribution, tax, margin and accounting
  authority are unavailable. Dashboard service status reports only states
  proven by the current request; it does not infer health from configuration.
- Product media is not present in the current Admin read model, so a stable
  platform-derived fallback is shown rather than broken or external imagery.
- Product customer pricing is not a singular authoritative field in the current
  Product model. The list and detail therefore omit a price instead of choosing
  an offer or snapshot without a proven pricing contract.
- Local Docker rendered the corrected Dashboard successfully at approximately
  1280 x 720. Direct browser review covered the full Dashboard, sparse Top
  Products and Handlungsbedarf states, refresh, notifications, sidebar active
  state, KPI quick filters, browser Back behavior and recent-order navigation.
  The first render exposed and the implementation corrected a page-level
  horizontal overflow and low-contrast Quick Access labels.
- Local Docker rendered the Product workspace at 1600 x 950 and 390 x 844.
  Browser review covered the global KPI links, expandable filter panel,
  server-applied platform/availability filters, truthful filtered empty state,
  reset, bounded Product detail and return navigation. The page remained free
  of horizontal document overflow at both viewports.
- The Human correction was rendered again at 1600 x 950. Browser inspection
  confirmed unique lifecycle/platform/type choices, German field-specific
  unknown labels, the `Verfügbares Lieferantenangebot` KPI text and consistent
  `PC`, `Xbox` and `PlayStation` presentation. An `XBOX` filter matched the
  existing mixed-case `Xbox` row, and its detail retained the same label.
- Credential management, connection testing and manual synchronization are not
  offered because no safe existing Admin operation supports them. Basic Supplier
  creation truthfully leaves the integration unconfigured and independent from
  any of those operations.
- Local browser validation of the final Supplier correction covered 1600 x 950,
  1280 x 720 and 1025 x 826. It exercised name-only Supplier creation, the
  neutral no-integration state, the separate synthetic-adapter workflow and its
  PRG detail redirect. The configured state rendered `Konfiguriert`; unsupported
  connection and synchronization actions and credential inputs remained absent.
  No page-wide horizontal overflow or browser console error was observed.
- After an Admin service restart, normal email/password login still succeeded
  and both the existing and newly created Suppliers remained visible. The
  existing `Staging Synthetic Mock` retained four Supplier Products and four
  current and available offers.
- Final Human browser review accepted Supplier creation independently from
  integration, the truthful no-integration state, the separate staging-only
  synthetic-adapter workflow, credential omission, master-data editing,
  search, filters, KPIs, detail and multiple-Supplier rendering. The adjacent
  Product workspace remained intact with 10 total and active Products, four
  Products with Supplier offers and four deliverable Products.
- Local Category 06 browser validation covered the Campaign overview and detail
  at 1600 x 950, 1280 x 720 and 1025 x 826 without page-wide horizontal
  overflow. It exercised Draft creation, bounded Product search and assignment,
  explicit activation, optimistic version progression and editable master data.
  At 1025 px the four Campaign KPIs render as a stable two-column grid.
- The Category 06 UX correction rechecked quick-filter selection, the collapsed
  and counted manual filter panel, fixed-EUR Draft creation, retained validation
  input, bounded Product assignment, Edit/Cancel behavior and operator-facing
  usage evidence. The controlled correction Draft remained inactive throughout;
  no production provider, key material or external action was used.
- The real local WooCommerce browser path applied the active code-required
  Campaign to `Neonpfad: Berlin`, showed the authoritative 1,94 EUR reduction
  from 12,99 EUR to 11,05 EUR and completed one synthetic successful payment.
  The confirmation exposed no Product Key. Admin then showed one consumed use,
  zero reservations and immutable Order evidence. Renaming the Campaign after
  capture did not alter the stored Campaign name, code, rule, base amount,
  discount or final amount on that Order.
- Final Human browser review accepted Category 06/13. The review covered the
  Campaign overview, responsive Create and Edit forms, detail, KPI quick filters,
  independent manual filters, percentage/fixed-amount presentation, `%`/`EUR`
  unit switching, unlimited/limited usage, Product scope, bounded Product search
  and assignment, lifecycle/status and technical-information presentation,
  usage history and the operator-facing Order reference. The accepted Product
  workflow remains safe Draft creation followed by bounded server-side Product
  assignment. Intentionally unsupported functionality remains unsupported.

## UAT and approval

Category 05/13 Human browser review is `HUMAN_ACCEPTED`. This category review
does not constitute a KS-11-07 scenario result. No Human-UAT result changed;
the authoritative total remains 11/18 PASS.
Category 06/13 Human browser review is `HUMAN_ACCEPTED`. This category review
also does not add or change a KS-11-07 result; the authoritative total remains
11/18 PASS.
Category 07/13 Human browser review is `HUMAN_ACCEPTED` as of 2026-12-03.
The local category acceptance does not add a KS-11-07 scenario result.
UAT-014 and UAT-017 remain technically ready but not Human-PASS. UAT-008,
UAT-010, UAT-011, UAT-013 and UAT-016 remain blocked at their documented UI or
identity boundaries. Human Acceptance remains `IN_REVIEW`, Human Approval
remains `NOT_APPROVED`, and `SECURITY-READINESS` remains `NOT_APPROVED`.

## Validation

Category 06 Promotions validation:

- Focused Category 06 correction tests: 35 Campaign-domain and Admin HTTP tests
  passed. The focused PostgreSQL promotion and checkout group passed 12 tests,
  including an independent-connection usage-limit race, idempotency, release,
  immutable consumption evidence and the Admin Order projection.
- `npm run check`: 97 test files; 868 tests passed and 150 service-gated tests
  were skipped (1,018 total). Format, lint, typecheck and secret scan passed.
- Security assessment: 36 passed with 369 focused exclusions.
- E2E acceptance: 16/16 passed with PostgreSQL enabled.
- Catalog scale: 10/10 passed; Order concurrency: 38/38 passed.
- Recovery harness: one local test passed and the PostgreSQL client-dependent
  exercise was skipped on the Windows host; the CI runner remains responsible
  for the complete recovery-client execution.
- Migration `036` completed an isolated `up`, `down`, `up` cycle successfully.
- UAT structure: 18 scenarios and five omission-first evidence artifacts valid.
- Development and staging Compose rendering passed.
- Composer validation, PHP 8.3 syntax and the WordPress adapter test passed.
- `npm audit --audit-level=high`: zero vulnerabilities.
- `git diff --check`: passed.

Earlier Category 05 Supplier Extension validation:

- Focused Supplier service, Admin HTTP, presentation and PostgreSQL contracts:
  72 tests passed across eight files.
- The focused PostgreSQL group contributed 18 passing tests against PostgreSQL
  16.10, including migrations `034` and `035`, neutral create, separate
  integration setup, idempotency, rollback preservation, rename, stale-write
  denial, list/search/KPI reflection, seed preservation and audit.
- `npm run check`: 95 test files and 1,004 tests passed; format, lint, typecheck
  and secret scan passed.
- Security assessment: 60 passed with 345 focused exclusions.
- E2E acceptance: 16/16 passed with PostgreSQL enabled.
- UAT structure: 18 scenarios and five omission-first evidence artifacts valid.
- Development and staging Compose rendering passed.
- Composer validation, PHP 8.3 syntax and the WordPress adapter test passed.
- `npm audit --audit-level=high`: zero vulnerabilities.
- `git diff --check`: passed.

Earlier V1.1 validation before this extension:

- Focused Admin/Product presentation: 38 tests passed.
- Product-related PostgreSQL persistence: 7 tests passed against an isolated
  PostgreSQL 16.10 container.
- `npm run check`: 844 passed, 144 service-gated tests skipped; format, lint,
  typecheck and secret scan passed.
- Security assessment: 36 passed, 369 excluded or service-gated.
- E2E acceptance: 15 passed, one PostgreSQL test service-gated.
- UAT structure: 18 scenarios and five omission-first evidence artifacts valid.
- Development/staging Compose rendering: passed.
- `npm audit --audit-level=low`: zero vulnerabilities.
- `git diff --check`: passed.
- GitHub Quality Gates run 34367915914: Node foundation 970/970 passed,
  security assessment 60 passed with 345 focused exclusions, E2E acceptance
  16/16 passed, catalog scale 10/10 passed, concurrency 38/38 passed, recovery
  2/2 passed, PHP/WordPress passed and both Compose configurations passed.

## Category 07 Support review

The Support KPI cards use the shared centered icon treatment for total cases,
open cases, work in progress, and high-priority cases.

- The local review covered the Support list and detail, short-ID search,
  status filters, and customer confirmation with a matching Support ID in
  private staging Mailpit. The customer can also find the short ID in the list
  and detail.
- Customer-visible replies and internal notes stayed separated. Customer
  replies appeared in Admin. Priority stayed internal, and resolved and closed
  cases retained customer-visible history with the reply form hidden.
- Admin ticket creation recorded an internal first note and a central audit
  event without the note body. The unassigned ticket was absent from the
  customer list, and direct access from the customer account was denied.
- The activity timeline displayed recorded transitions, actor names and
  employee IDs, including employee ID `1001` for the local Staging Project Owner.

## Category 08 Fraud Review

The Fraud Review workspace uses the shared action bar and centered KPI icons.
The four KPI counts come from the full PostgreSQL review queue, independently
of search, status and pagination. The KPI links filter the list without opening
the detail filter or dropping the current search. The review table keeps its
column headings when empty.
The order column and related notices use the same readable order reference as
the order workspace. The queue accepts that reference or a technical ID in
search; linking to the order still requires the order-view capability.

The fraud statistics use the same unfiltered PostgreSQL aggregate, including
cancelled reviews and the oldest open review's timestamp. The average decision
time is measured from opening to resolution for approved or rejected reviews
with nonnegative durations. Open and cancelled cases are excluded; the UI
shows the sample size and distinguishes missing data from zero.

The review trend counts the last 14 Berlin calendar days, including the current
partial day. New cases use the opening date; approvals and rejections use the
resolution date and exclude invalid negative durations and cancellations.
The database returns only daily aggregates, independent of list filters.

The dashboard links authorized viewers to the open fraud queue under
Handlungsbedarf using the same open count as the fraud workspace. Order KPIs
continue to count orders, not fraud cases. The notification center links each
authorized open-fraud notice directly to its review detail.

Each review opens a read-only detail with its status, opening and resolution
timestamps. The list and detail share an explicit mapping from known risk
reasons to deduplicated German categories. Unknown or non-display reasons
are omitted and no rule identifiers, thresholds, or raw reasons are shown.
The order link requires order-view
permission. With that permission, the detail also shows the order number,
product, quantity, amount, payment and order statuses, and the available
contact email from the order summary. It does not load claim or fulfillment
secret records. Review and order-context reads are audited without including
raw reasons or internal risk signals. Open cases show their elapsed wait and
the risk-block notice. Resolved cases show the fixed duration between opening
and resolution. The detail also lists up to ten other resolved reviews for
the same order, most recent resolution first, without operator identities or
internal signals. The detail read records the review ID as its audit target.
The default workspace remains read-only. An explicitly enabled, preflight-ready
synthetic staging Admin can resolve a current V1 review for a synthetic
storefront order. The decision requires a case-specific CSRF token, exact
Origin, both review capabilities and explicit human confirmation. The case and
audit record commit together. The action does not change the order, start a
checkout, contact a provider or grant product-key access. No Human-UAT result
or production approval follows from the automated tests.

On 2026-12-03, the human tester used the isolated local staging Admin as the
synthetic Operations reviewer. The list showed readable order references.
The tester approved `KR0000001` and rejected `KR0000002`. A read-only
PostgreSQL check confirmed the matching terminal review states and exactly
one successful audit event per case, with matching operator, timestamp, and
resolution. Both orders remained awaiting payment with procurement and
fulfillment not started, zero fulfillment operations, and zero claim
challenges. The existing UAT environment was not used. This confirms the
local synthetic workflow only, not hosted UAT-010/UAT-011 or production approval.

## Category 09 Finance

The Finance workspace separates captured payments from refunds in a responsive
KPI row, a payment summary by currency, and a dedicated refund panel.
The default all-time snapshot preserves the existing captured-payment
contract; Dashboard and Reports keep their existing metric scope.

Bounded periods (up to 92 Berlin calendar days) count the first persisted
KeyCore transition per order and financial event type, not order creation,
current status, or the last update. A capture is attributed to its own date,
even if the order is refunded later. Full refunds use the full order amount;
partial refunds are counted without guessing their amount. Legacy orders
without matching transitions remain in the all-time snapshot only. The period
drives the KPIs, chart, latest 12 events, and the audited daily aggregate CSV.
The previous comparison is the immediately preceding equal-length span and
is only shown with data. The CSV omits order IDs, customer data, and provider
references, and neutralizes spreadsheet formulas.

The workspace does not infer a payment method from the provider, present a
quoted supplier acquisition amount as settled expense, or claim tax, margin,
invoice, or accounting completeness.

## Category 10: Reports and statistics

The Reports workspace is separate from Finance. Its overview and eight topic
views share a Berlin calendar range (default: last 30 days; custom: at most
92 inclusive days) and use the immediately preceding equally long period
for KPI comparisons. Topic views cover orders and fulfillment, customers,
catalog, suppliers, promotions, support, fraud and finance. Daily series
and breakdowns use the same range; ranked groups are capped at 12 per currency.
Topic KPI cards open a focused detail with days that contributed to the
selected value, its prior-period comparison, and related breakdowns where
available. They also list the contributing records in pages of 25, using the
same source, date basis and predicate as the metric. The Orders topic lists all
matching orders even before selecting a KPI. Individual records require the
topic's permission and are not included in PDF exports. Customer names are not
stored in the KeyCore customer model; the list uses the stored email, current
verification state and order count within the selected period.

Each measure names its time basis: event timestamp for recorded payments,
successful deliveries, decisions and redemptions; creation or start dates
for cohorts whose current status is shown. Captures match the Finance event
ledger, not order creation. Currency amounts are never combined. The reports
do not estimate net revenue, margin, conversion, or missing refund amounts.

The independently filtered PDF can cover one topic or all authorized topics,
with optional daily activity values. The view and export require `REPORT_VIEW`
and the permission for each included topic. PDFs are non-cacheable attachments;
exports are audited without including report contents. No provider calls,
database migration or Human-UAT status changes are part of this work.

## Category 11: Staff and roles

The staff workspace separates the overview, dedicated creation form and
read-only built-in role matrix. Search and status, role and permission
filters use bounded database reads with signed pagination. KPI and role
counts summarize the full staff inventory. Recent staff activity is limited
to explicitly allowlisted audit events and requires audit access. The
session timestamp is labelled as activity, not as a recorded login.

Staff changes retain the POST, CSRF, exact-Origin, audit and session-revocation
paths. An authorized project owner can use the profile's settings control to
edit names and an eligible account's login address in place. Login changes
invalidate existing credentials,
pending links and sessions. Staging staff creation sends an invitation with
the login address and a 45-minute single-use link through Mailpit; the same
flow supports manually requested resets. Passwords are never displayed or
mailed. Production account provisioning is unchanged.

Permanent deletion requires a separate explicit confirmation and a disabled
account. The database enforces that prerequisite again within the deletion
transaction. The reserved owner, current owner accounts and identities
needed for other staff's permission history remain protected. Audit records
are retained.

## Audit protocol

The audit list keeps its bounded, signed pagination and allowlisted details.
Audit date filters use the same Berlin calendar days as the displayed
timestamps, including daylight-saving changes. Existing session checks are
shown separately from successful and denied password logins. Existing event
codes and stored evidence are unchanged.

The operator approved this scoped Audit pass after local review on 2026-12-04.
This does not change overall UAT or production approval status.

## Settings and storefront maintenance

Settings separates Betrieb, Shop, Benachrichtigungen, Sicherheit, Zahlungen
and Integrationen. The overview lists the configured state and makes the
effect of a global pause visible. Read-only roles do not receive operation
forms. Authorized changes require exact Origin, CSRF, a deliberate action,
the record version and an idempotency reference. Payment and provider secrets
remain deployment-owned and are not exposed in any settings tab.

The website switch at the bottom of Betrieb is independent of the global
commerce pause. It starts online and can be changed only by a user with
`OPERATIONS_CONTROL_MANAGE`. Changing it is recorded in the operations history
and audit log. When paused, public WordPress pages, the customer account,
checkout and dynamic API routes receive an HTTP `503` maintenance page with
no-cache headers and `Retry-After`. The separately hosted Admin stays online
and can restore the website. Scheduled backend work and the private staging
catalog sync are not shut down. The storefront also fails closed if it cannot
verify the current setting.

Deployment of this feature requires migration `038_storefront_access` and a
coordinated restart of the Admin, private storefront bridge and WordPress. An
existing WordPress container is not opted in just by sharing the plugin source.
Automated releases hold schema and Compose changes for manual review. Finish
maintenance explicitly before rolling back `038`. A public launch must also
verify that any reverse proxy or CDN does not bypass maintenance by serving
cached pages. No production transport is enabled by this change.

For an existing staging installation, use a verified backup and the existing
Compose project and volumes. Apply `038` before starting the new Admin and
bridge, then recreate WordPress with the new maintenance-control binding.
Do not run a seed, account bootstrap or fresh WordPress install for this
upgrade. Verify the default online shop, customer account and Admin before
testing the maintenance switch with a coordinated staging review.

The synthetic browser run exercised all six tabs at 1600 by 950 and 390 by
844, paused the shop from the authenticated Admin, verified the maintenance
response on Shop, Account, Checkout and REST, then resumed and verified both
the live response in the test stack and both durable audit entries.

## Initial V1.1 deployment (historical)

Migration `037_admin_employee_numbers` reserves employee ID `1001` for the
synthetic Staging Project Owner. Staff creation assigns an ID from a database
sequence starting at `1002` or above existing numeric IDs. It preserves
existing staff IDs and rejects a conflicting assignment of the reserved ID.
Rolling back removes automatic allocation and preserves IDs issued to
managed employees. A later reapplication resumes above those IDs.

The original V1.1 rollout was `MIGRATION_REQUIRED`. Category 06 added reversible
migration `036_promotion_campaigns`; existing volumes and all established
Supplier, Product, Order and UAT data must be preserved. No volume reset is
required. The historical initial hosted-staging procedure applied migrations,
ran the idempotent synthetic seed, and rebuilt the Admin, Storefront and
WordPress services. Do not reuse the seed step for the `038` upgrade above:

```bash
cd ~/keyrano/keycore-platform
git fetch origin
git switch main
git pull --ff-only origin main
set -a
. ./.env.staging.server
set +a
npm run staging:migrate
npm run staging:seed
docker compose --env-file .env.staging.server -f infra/docker/compose.staging.yaml up -d --build keycore-admin keycore-storefront wordpress
docker compose --env-file .env.staging.server -f infra/docker/compose.staging.yaml ps keycore-admin keycore-storefront wordpress postgres redis mail
```

No Hosted Staging or production deployment was performed by this task.
