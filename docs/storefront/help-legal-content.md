# KeyRaNo Help, Legal and Footer Content

## Scope

The staging WordPress bootstrap creates editable native pages for:

- `Häufige Fragen`, `Kontakt`, `Key aktivieren` and `Bestellstatus`;
- `Impressum`, `Datenschutz`, `AGB` and `Widerrufsbelehrung`.

It also completes the existing three-column footer. The manually authored Shop
column remains in place. Only its verified category targets are normalized to
`games`, `software`, `gutscheinkarten-prepaid` and `abonnements`; the two empty
columns become `Hilfe & Service` and `Rechtliches`.

## Editability And Repetition

Pages are located by stable slug, so repeated bootstrap runs do not create
duplicates. Content created by the bootstrap carries a hash of its last managed
version. A later bootstrap may update untouched managed content, but it preserves
any page whose editor content no longer matches that hash. An already existing
manual FAQ page has no managed hash and is therefore reused without replacement.
Existing page titles are not rewritten during managed content updates.

The footer updater asks WordPress for the canonical active `footer` template
part, then parses and mutates that post's native blocks by reference. It keeps
the recognized Shop column, fills only empty columns and stops with an error
instead of overwriting unrecognized manual content. Logo/banner, copyright and
other blocks outside those empty columns remain untouched. A clean WordPress
volume receives the same native, Site-Editor-compatible footer structure.

Page destinations come from the existing page objects through `get_permalink`;
Shop destinations come from the verified `product_cat` terms through
`get_term_link`. The bootstrap therefore does not embed a staging hostname or
assume a WordPress path configuration.

## Safety Boundaries

- The Contact page has no public form and sends no message. It links to the
  authenticated account Support area and WooCommerce password recovery.
- Bestellstatus links to the authenticated `Meine Käufe` area. It provides no
  public order-ID or email lookup.
- Activation help points to the platform specified for the product and its
  official instructions. It does not claim support for specific platforms or
  provide unreviewed vendor procedures.
- Legal pages contain visible placeholders and an explicit warning that they are
  not legally reviewed or production-ready.
- Checkout, identity, ownership, Invoice and Product Key reveal behavior is not
  changed by this presentation bootstrap.

## Staging Bootstrap

Run the normal idempotent bootstrap:

```sh
docker compose --env-file .env.staging -f infra/docker/compose.staging.yaml --profile bootstrap run --rm wordpress-bootstrap
```

The automatic hosted staging release does not run the bootstrap. On an existing
staging installation, apply content separately with operator approval, using the
active release's content-only WP-CLI script, not a catalog or account reseed.
Review manually edited pages in the Site Editor; the script preserves them.
The normal bootstrap command above is for setting up isolated staging.

## Manual Completion

Before production readiness can be considered, the product owner must provide:

- an approved production support workflow and contact details;
- reviewed activation instructions before publishing any vendor-specific steps; and
- complete legal text and business details reviewed by qualified legal counsel.

These content approvals do not approve KS-11-07 or `SECURITY-READINESS`.

## Staging Verification Status

The product owner manually verified that all twelve rendered footer links work
in staging and that the idempotent bootstrap preserves the active footer. This
staging presentation result does not approve placeholder legal/company content,
production deployment, KS-11-07 or `SECURITY-READINESS`.
