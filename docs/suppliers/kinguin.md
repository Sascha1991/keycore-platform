# Kinguin Supplier Connector Foundation

KS-04-01 implements the Kinguin connector foundation from the official Kinguin eCommerce API documentation repository:

https://github.com/kinguinltdhk/Kinguin-eCommerce-API

Documents reviewed:

- `README.md`
- `quickstart/README.md`
- `api/products/v1/README.md`
- `api/products/v2/README.md`
- `api/order/v1/README.md`
- `api/order/v2/README.md`
- `features/Webhooks.md`
- `features/ProductUpdates.md`
- `features/BuyingPreorders.md`
- `features/ReturnKeys.md`
- `CHANGELOG.md`

## Authentication And Environments

Kinguin uses the `X-Api-Key` header. The adapter reads the API key only through the configured `SecretProvider` name `KINGUIN_API_KEY`. It never hard-codes, logs, audits, queues, or exposes the API key.

Sandbox and production use separate configuration:

- `KINGUIN_ENVIRONMENT`
- `KINGUIN_API_BASE_URL`
- `KINGUIN_API_KEY`
- `KINGUIN_WEBHOOK_PRODUCT_UPDATE_SECRET`
- `KINGUIN_WEBHOOK_ORDER_COMPLETE_SECRET`
- `KINGUIN_WEBHOOK_ORDER_STATUS_SECRET`

Production purchasing is disabled in this task. Live read-only testing is not enabled by default and CI uses only synthetic fake transport fixtures.

## HTTP Transport

`KinguinHttpClient` wraps a Kinguin-specific `KinguinHttpTransport`. The transport boundary supports:

- configurable base URL;
- bounded timeout;
- response-size limits;
- safe headers;
- JSON parsing and validation;
- HTTP status to supplier-neutral error mapping;
- deterministic fake transport tests.

The Node fetch transport uses manual redirects. Unit and CI tests do not perform live HTTP calls.

## Products, Offers, And Reference Data

Implemented documented endpoints:

- `GET /v1/products`
- `GET /v1/products/{kinguinId}` through documented v1 search fixtures and `GET /v2/products/{productId}` for direct product lookup
- `GET /v1/regions`
- `GET /v1/platforms`
- `GET /v1/genres`

Search supports `page`, `limit`, `updatedSince`, and `updatedTo`. The documented maximum `limit` is `100`; larger requests fail before transport.

Products and offers normalize into existing supplier-neutral KeyCore records. Kinguin prices are mapped as EUR `Money` minor units without JavaScript floating-point arithmetic in the KeyCore money representation.

Raw Kinguin payloads are not persisted as canonical models.

## Local Catalog Import (ESA v2)

The [official ESA integration guide](https://www.kinguin.net/dev-portal/esa-guide)
recommends `GET /api/v2/products` for the initial import. The local importer
uses the default projection, ascending `kinguinId` sorting and the v2
`_embedded.products` and `page` envelope. It uses the offers in each product
record rather than making one request per product. The older compatibility and
order tools are unchanged.

1. Generate a **sandbox** store API key in Kinguin's sandbox dashboard. Make it
   available to the command as `KINGUIN_SANDBOX_API_KEY` through your local
   secret configuration, not in command arguments, chat, logs or Git. There is
   no fallback to a production key or a production API host.
2. Run `npm run kinguin:import-local -- probe` to validate authentication and
   read one small page. This only prints counts and does not connect to a
   database.
3. Use a separate local PostgreSQL database named `keycore_kinguin_import`.
   Apply the existing migrations to that database. The import command requires
   `KEYCORE_KINGUIN_IMPORT_DATABASE_URL` targeting that name at a loopback IP,
   with no query overrides. It never uses the regular shop database setting.
4. Run `npm run kinguin:import-local -- import`. The output summarizes pages,
   products, offers, region decisions and category counts. Offers are recorded
   with their actual text-key stock and EUR cost. Both supplier product IDs are
   kept internally. No orders, key retrieval, WooCommerce publication, images,
   or customer-facing sale prices are created.

The import reuses the PostgreSQL catalog sync and Germany policy. It stops
on inconsistent pagination, duplicate product identifiers, or a zero-result
full snapshot instead of reconciling missing rows against an incomplete
catalog. If sandbox `offersCount` undercounts the unique inline offers,
the import accepts them only when their quantities reconcile to `totalQty`.
Pages already saved are kept on failure and can be replayed; a
failed run does not deactivate absent catalog entries or advance its
checkpoint. The sandbox region reference (`GET /v1/regions`) confirms IDs
`2` (Europe), `27` (European Union), `42` (European Union + UK), `3`
(Region Free / Global) and `13` (Germany) as positive coverage for Germany.
Missing or inconsistent region evidence stays `REVIEW_REQUIRED`, including
unmapped regions such as `Other` and `Rest of the world`. An explicit DE
exclusion or ID `23` (EU without Germany) blocks the offer, as do VPN and
foreign-account requirements. Product titles never establish compatibility.

Category hints use the existing WooCommerce slugs: known ESA tags `base`,
`dlc`, `software` and `prepaid` distinguish major product families. Exact
platform labels, supported genres and the pre-order flag add more specific
categories. Sandbox responses may leave tags and genres empty and set the
platform to `Other`. Recognizable titles can supply conservative category
hints for supported game-key platforms, DLC, software, gift cards and
subscriptions. A prepaid tag alone does not distinguish a gift card from
a subscription code. Ambiguous formats stay unclassified; genres are never
inferred from the title.
The decisions are stored as metadata for a later approved storefront
projection; importing an offer does not make it saleable. Incremental refresh,
webhooks, pricing and publication must be verified separately before rollout.

## Hosted Staging Admin Review

The Staging Admin links to **Kinguin Sandbox** under **Produkte / Katalog**.
That view has its own search, category and Germany eligibility filters.
Product-level eligibility reflects the current offers: any allowed offer is
enough for the Germany filter, otherwise a pending review takes precedence
over explicit blocks. Individual decision counts are shown in each row.
The Sandbox review filter can additionally include standalone `EU` or
`Global` title hints for unverified products. Explicit restrictions or
contradictory structured evidence take precedence. Title hints are labeled
separately, can be filtered out and never change persisted offer decisions
or unlock storefront publication, checkout or procurement.
Only a completed full snapshot is shown; a running or failed latest import
does not expose partially refreshed rows.

The Staging Admin connects read-only to the sibling PostgreSQL database
`keycore_kinguin_import`. The normal staging **Produkte** menu links directly
to the Kinguin categories and platforms for the same Germany selection
(verified rows and EU/Global title hints). Product cards and details show
available supplier images and descriptions, not prices, stock, offer IDs
or purchase links. Only the authenticated internal Staging bridge can
read those views. A missing,
incomplete or oversized snapshot fails closed instead of showing partial
results. The ordinary WooCommerce catalog, checkout and pricing do not use
this preview, and it has no production entry point.

An operator must provision the separate
database with the existing staging application role, apply the schema there
and run the sandbox-only importer from the deployed image using a loopback
connection. Do not copy data into, migrate or reseed `keycore_staging` for
this review. Do not persist the Sandbox API key on the server.

On hosted Staging, `scripts/kinguin-enrich-staging-preview.ts` enriches the
existing Germany selection independently from import. Run it from the
deployed staging image with the sibling database on loopback and with
`KEYCORE_ENV=STAGING`. Use the protected operator workflow to supply
credentials on standard input, one per line:

- `refresh` (default): database password, Kinguin Sandbox API key, then
  DeepL API Free key.
- `translate-existing`: database password, then DeepL API Free key. This
  only uses existing supplier metadata and does not call Kinguin again.

This only updates the `sandboxDisplay` metadata on the matching sandbox
products in one transaction. It does not reimport the catalog, change
eligibility, create WooCommerce products or contact the live supplier API.
Images are limited to Kinguin's HTTPS image hosts. The operator must verify
they are actually accessible; a returned URL does not guarantee image access.
The staging preview tries the cover, thumbnail and first screenshot returned
for the same product. If none loads, the shop labels the existing KeyRaNo
placeholder as unavailable artwork and removes broken screenshot links.
Images are requested directly by the browser without credentials. A forbidden
CDN response does not trigger a proxy request or a production API lookup.

The enrichment automatically translates visible descriptions and supported
language labels to German without a fixed source language. Official product,
studio and publisher names remain unchanged. No translation call is made
on page load. Only supplier display text is sent; no identifiers, credentials
for other services, image URLs, orders or customer data are sent to DeepL.
Long texts are split without dropping text and rejoined after translation.
The Free API quota is checked first, with an additional 480,000-character
per-run cap. No paid plan is invoked. Unchanged translations are reused
when their source content is still available. Failed runs do not overwrite
valid metadata. Details do not silently fall back to a foreign-language
description. The attribution is a single footer notice, not an inline
label or logo. After a later full sandbox refresh, rerun the enrichment
for the refreshed selection.

## Offer-To-Product Mapping

Kinguin ordering requires the exact Kinguin `productId` and `offerId`. The adapter therefore maintains an explicit `SupplierOfferId` to `SupplierProductId` mapping boundary.

The in-memory foundation index can be seeded by the application/catalog-sync layer and is also populated from known Kinguin product or catalog responses. It fails closed if a supplier offer is later observed under a different supplier product.

Purchase execution does not scan `GET /v1/products` to resolve an offer. The purchase path resolves the mapped supplier product first, refreshes the product through `GET /v2/products/{productId}`, verifies the product still contains the exact offer, and then builds `POST /v2/order` with the exact mapped product and offer identifiers.

Missing mappings fail closed as `NOT_FOUND`. Conflicting mappings fail closed as `CONFLICT`. No title matching or undocumented offer lookup endpoint is used.

## Region Evidence

Kinguin `countryLimitation` is treated as excluded country codes. It is never interpreted as an allow list.

The adapter maps:

- `regionalLimitations`;
- `countryLimitation`;
- `regionId`;
- activation details hints for VPN or foreign-account requirements.

Missing structured region data remains unknown/review-required evidence. Contradictory structured data, such as `Region free` text combined with exclusions, remains contradictory/review-required. Final Germany eligibility is not implemented in this task.

## Order Creation And Reconciliation

Implemented documented order foundation:

- `POST /v2/order`
- `GET /v1/order/{orderId}` for reconciliation

Purchase payload fields:

- `products[].productId`
- `products[].qty`
- `products[].price`
- `products[].keyType`
- `products[].offerId`
- `orderExternalId`

The adapter enforces documented limits before transport:

- maximum quantity per normal offer: `9`;
- maximum products array items: `10`.

`orderExternalId` is used as a supplier-side reference, but the adapter does not claim Kinguin provides full idempotency guarantees. A timeout after `POST /v2/order` is treated as `AMBIGUOUS` and must be reconciled before any cross-supplier fallback.

KS-07-03c adds a controlled `CONTROLLED_VERIFICATION` live-order path for one
explicitly approved Kinguin order. The path uses a separate approval manifest,
hashed one-time execution token, price-bound request fingerprint and controlled
transport that permits only `POST /v2/order`. It does not enable normal
customer procurement, does not retry a dispatched POST and does not retrieve
keys.

KS-07-03e re-checked the official Kinguin Order v2 and error-code
documentation. The verified order-create contract remains `POST /v2/order` with
`products[].productId`, `products[].qty`, `products[].price`,
`products[].keyType`, `products[].offerId` and `orderExternalId`. The docs also
define key retrieval as `GET /v2/order/{orderId}/keys`, which remains forbidden
for controlled procurement.

Kinguin documented non-2xx error payloads include safe machine fields such as
`kind` and `status`, plus human/debug fields such as `detail`, `trace`,
`propertyPath` and `invalidValue`. Controlled procurement stores only sanitized
diagnostic fields derived from HTTP status and documented machine `kind` values:

- `supplierHttpStatus`;
- `supplierErrorCode`;
- `supplierErrorCategory`;
- `safeReasonCode`.

The current Kinguin-specific normalized mappings are:

| Kinguin signal                                              | Category               | Safe reason                         |
| ----------------------------------------------------------- | ---------------------- | ----------------------------------- |
| HTTP `401` or `Authorization` without `403`                 | `AUTHENTICATION`       | `KINGUIN_AUTHENTICATION_REJECTED`   |
| HTTP `403`                                                  | `AUTHORIZATION`        | `KINGUIN_AUTHORIZATION_REJECTED`    |
| HTTP `429`                                                  | `RATE_LIMIT`           | `KINGUIN_RATE_LIMITED`              |
| `InsufficientBalance`                                       | `INSUFFICIENT_BALANCE` | `KINGUIN_INSUFFICIENT_BALANCE`      |
| `ProductUnavailable`                                        | `PRODUCT_UNAVAILABLE`  | `KINGUIN_PRODUCT_UNAVAILABLE`       |
| `ConstraintViolation`, `Preorder`, HTTP `400` or HTTP `422` | `VALIDATION`           | `KINGUIN_ORDER_VALIDATION_REJECTED` |
| `OrderFailed` or `ResourceLock`                             | `SUPPLIER_REJECTION`   | `KINGUIN_SUPPLIER_REJECTED`         |
| Sanitized unclassified machine code                         | `SUPPLIER_REJECTION`   | `KINGUIN_UNKNOWN_REJECTION`         |
| No safe machine code                                        | `UNKNOWN`              | `KINGUIN_UNKNOWN_REJECTION`         |

Raw response bodies, supplier messages, headers and product-key material are not
stored in approval records, audit metadata or CLI output.

## Key Retrieval And KeyVault Boundary

Implemented documented key endpoint:

- `GET /v2/order/{orderId}/keys`

KS-07-04 re-checked the current official Kinguin Order v2 documentation. Key
retrieval is documented as `GET /v2/order/{orderId}/keys` with optional `page`
and `limit` query parameters. The endpoint returns an array of key objects. A
key object includes `id`, `serial`, `type`, `name`, `kinguinId`, `offerId` and
`productId`. The documentation states the key is available once delivered to
the order and recommends periodic key download, `order.status` webhook handling
when order status becomes `completed`, or polling order details until keys are
delivered.

The documentation explicitly recommends periodically calling the Download keys
endpoint with pagination. It also documents the state-changing return flow as
the separate `POST /v2/order/{orderId}/keys/return` endpoint. KS-07-04 therefore
models key download as repeatable read-only while retaining durable retrieval
leases and fail-closed validation. Network, timeout and rate-limit failures can
remain retryable through a later explicit invocation. Malformed key responses
are terminal failures.

Controlled live key retrieval uses finite
`KINGUIN_CONTROLLED_KEY_RETRIEVAL_TIMEOUT_MS`, default `10000`. One execution
invocation sends at most one `GET /v2/order/{orderId}/keys` request; KeyCore
does not run an internal retry loop for key retrieval.

If Kinguin returns key material but local encryption or PostgreSQL persistence
fails before the encrypted secret is committed, KeyCore classifies the failure
as local (`FULFILLMENT_KEY_MANAGEMENT_FAILED` or
`FULFILLMENT_LOCAL_PERSISTENCE_FAILED`), not as supplier rejection. Recovery is
retryable only because the current Kinguin documentation supports repeated
read-only download. Unknown local exceptions are not converted into supplier
retryability.

Supported content types:

- `text/plain`
- `image/jpeg`
- `image/png`
- `image/gif`

The Kinguin `serial` field is product-key material. It is never logged, audited, queued, persisted plaintext, or returned as ordinary product/order DTO content. The adapter can hand serial bytes directly to `ProductKeyVaultPort.storeReceivedKey`.

Tests use synthetic canary keys only.

## Return Keys

Implemented documented mapping for:

- `POST /v2/order/{orderId}/keys/return`

Kinguin return-key behavior is modeled as a supplier refund-claim boundary. Full customer refund and payment workflows remain later tasks.

## Webhooks

Implemented webhook foundation for:

- `product.update`
- `order.status`
- `order.complete`

Kinguin documentation currently documents `product.update` and `order.status`; `CHANGELOG.md` states `order.complete` is deprecated. The adapter classifies `order.complete` only for compatibility and documents it as deprecated.

Verification uses the documented headers:

- `X-Event-Name`
- `X-Event-Secret`

No HMAC/signature algorithm is invented. Missing or mismatched secrets fail closed. Valid events are normalized to safe queue payloads with duplicate detection based on event name, primary reference, and `updatedAt`.

Webhook receipt does not expose keys. Downstream retrieval and customer fulfillment remain later tasks.

## Error Mapping

HTTP and transport failures map into supplier-neutral categories:

- `AUTHENTICATION`
- `AUTHORIZATION`
- `RATE_LIMIT`
- `TIMEOUT`
- `TRANSIENT`
- `INVALID_RESPONSE`
- `NOT_FOUND`
- `OUT_OF_STOCK`
- `REJECTED`
- `CONFLICT`
- `UNKNOWN`

Raw response bodies are not exposed in `SupplierError` messages.

## Rate Limits

The reviewed Kinguin documentation does not define numeric API rate limits. The adapter maps HTTP `429` to `RATE_LIMIT` and omits `rateLimit` metadata from health responses when numeric limits are unknown.

Unknown rate-limit data is not represented as `{ limit: 0, remaining: 0 }`, because supplier routing treats `remaining <= 0` as exhausted capacity. Kinguin can remain routable when policy allows unknown health and all other eligibility rules pass. No fake high capacity value is invented.

## Known Ambiguities

- The docs use `productId` in `POST /v2/order` but one table labels its type as `int`; examples show a string. The adapter treats `productId` as a string as shown in examples and product v2 docs.
- Webhook verification is documented as a shared `X-Event-Secret` header, not as an HMAC signature. The adapter does not invent a signature algorithm.
- `order.complete` is deprecated according to the official changelog but remains listed in KS-04-01 requirements. It is supported only as a compatibility classification.
- Kinguin does not document strong idempotency guarantees for `orderExternalId`; duplicate/timeout behavior remains subject to reconciliation.
- Durable production persistence for `SupplierOfferId` to `SupplierProductId` mappings remains a later application/catalog-sync responsibility. KS-04-01 provides the adapter-local boundary and fail-closed semantics.

## Deferred Work

- Live sandbox read-only tests, disabled by default.
- Production approval artifacts and live credentials.
- Real purchasing enablement.
- Final Germany eligibility.
- Pricing engine, WooCommerce publication, customer checkout, fulfillment, invoice, email, and GAMIVO.
