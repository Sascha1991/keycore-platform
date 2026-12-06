# KeyRaNo Coming-soon Mode

The WordPress storefront can show the temporary KeyRaNo launch page for
**24 December 2026, 00:00 Europe/Berlin** without changing KeyCore.
The design and bundled logo come from the approved KeyRaNo reference.

- The mode is off by default. Change it in WordPress under
  **Einstellungen > KeyRaNo Coming soon**. Only WordPress administrators can
  save this setting.
- The small **Admin-Login** link opens the existing WordPress login and returns
  to the storefront. WordPress administrators can preview the normal shop.
  An operator can explicitly grant `keyrano_preview_shop` to an authorized
  developer's separate account. A customer session or a URL flag does not
  grant preview access. Revoke the capability when it is no longer needed.
- Visitors see the launch page on the homepage and in place of other
  front-office pages. Read-only page requests return the launch page with
  HTTP 200 and no indexing, including the account URL checked by the
  Staging deploy monitor. Commerce actions, public WooCommerce Store API
  requests and public WordPress content endpoints are restricted while
  the mode is on.
  WordPress administration and authenticated WooCommerce integration routes
  do not use the visitor-facing page guard. The separate Staging maintenance
  control still takes precedence.
- Coming-soon and authorized previews are marked non-cacheable. In an
  environment with a reverse proxy or page cache, invalidate any old shop
  pages on changing the mode and verify both logged-out and authorized
  requests through the actual public hostname.
- At zero the countdown changes its message only. **It never enables the
  shop, payments, or publication.** An administrator must intentionally turn
  off the Coming-soon mode after the release checks.

The page does not grant production release approval or alter payments
or supplier publication eligibility. Test the switch and both access
paths in Staging before a human-operated production release.

## Publishing only the Coming-soon page

1. An approved operator deploys the tested revision with the production
   deployment procedure and a verified rollback. Keep the existing
   access restriction in front of the production WordPress site during
   setup. Do not copy data or credentials from the Staging stack.
2. Before allowing public traffic, enable **KeyRaNo Coming soon** in production
   WordPress. Keep checkout, live payments and supplier publication disabled.
3. Check from an anonymous browser that the homepage, direct product links,
   account and cart pages show only the Coming-soon page and that the public
   Store API cannot return products or take orders. Sign in with the intended
   WordPress administrator account to verify the private shop preview.
4. Only then open public access to the WordPress hostname. Keep the separate
   Admin host protected. Recheck the public hostname and the private login
   after clearing any page cache. The countdown must not change the setting.
