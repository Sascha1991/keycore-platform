# Visible Storefront Smoke Test

Use only the isolated synthetic staging environment. Never record passwords or
the revealed value in evidence.

1. Start Compose and run the bootstrap command from
   `docs/storefront/staging-setup.md`. Do not add a manual `--user` argument;
   the service is already configured as UID/GID `33:33`.
2. Open the configured origin (`http://localhost:18080` locally).
   Local HTTP requires the explicit ignored-environment setting
   `KEYRANO_STAGING_FORCE_SSL_ADMIN=false`; hosted HTTPS keeps it `true`.
3. Confirm the KeyRaNo logo and the catalog, account and cart links. Verify
   Impressum, Kontakt, AGB, Datenschutz and Widerrufsbelehrung in the footer,
   not in the header. Check desktop and narrow mobile widths.
4. Confirm six synthetic products are visible; blocked, review and unavailable
   fixtures are not purchasable. Standard customer text must be German, prices
   must use EUR/German formatting, and no sample page or duplicate theme header
   may be visible. Check native product search, a search with no results and
   price sorting. The plugin uses the configured WordPress logo if available
   and ships the existing KeyRaNo logo as a fallback.
5. Open a product and verify the price and the platform, region and activation
   facts when supplied. Check the product image and the purchase button on
   desktop and narrow mobile widths.
6. Add it to the cart and verify item, quantity, totals and the current step.
   Open checkout, confirm the staging/no-live-payment notice and use the cart
   link to return without placing an order. Verify that removing the last item
   shows the empty cart. Do not submit a live payment.
7. Sign in as `keyrano-customer-a` using its locally generated password.
8. Open `Mein Konto -> Meine Käufe`, then “Neonpfad: Berlin”.
9. Before action, inspect the page and confirm no synthetic reveal value exists.
10. Click `Key anzeigen`. Observe the synthetic value, but do not screenshot,
    copy or record it.
11. Return to account, invoice metadata and history; confirm the value is absent.
12. Sign out, sign in as `keyrano-customer-b`, and request customer A's detail
    URL. Confirm the same safe unavailable state and no ownership disclosure.
13. Submit a reveal form without a valid nonce or from another origin and
    confirm denial.
14. Record only redacted page/status evidence and the human result. Human PASS
    and SECURITY-READINESS remain separate approvals.

For changes to the storefront shell, repeat the registered, guest, failed and
cancelled checkouts in [Staging Storefront End-to-End Journeys](../staging-storefront-end-to-end.md).
Check secure key access again on a **newly created** purchase after confirmed
test fulfillment. The pre-seeded key and invoice fixtures do not cover the
delivery of new orders. Download the freshly issued synthetic invoice PDF;
verify that a different customer sees neither key nor invoice actions.

On desktop and narrow mobile widths, verify that the account sign-in is
readable and the account navigation leads with the overview, purchases and
support. Open a purchase and check that its parent navigation stays active.
In Support, verify that existing cases are above the new request form.
Create a synthetic account inquiry, note its short reference, and open the
case from the confirmation. Send a reply and reopen the same case. Check that
the list, confirmation and detail agree on the reference, that the history
contains both messages, and that a second customer cannot open the case.

Open the help and legal pages from the footer at desktop and mobile widths.
Expand a FAQ item by keyboard. Confirm Contact opens the existing account
Support endpoint and password recovery, Bestellstatus offers purchases and
guest claim, and the legal pages retain their visible draft warning. No
guest order lookup or public support form should be available on those pages.

## Execution Record

The product owner completed the tested smoke-test scope on 2026-08-30. The
Germany-first storefront, product detail, cart, no-live-payment checkout shell,
owned READY purchase, pre-reveal omission, synthetic secure reveal, local HTTP
behavior and cross-owner denial all passed. The revealed synthetic value was not
recorded. See `docs/uat/human-uat-2026-08-30.md`.

This execution passes UAT-001 and UAT-006 only. It does not approve complete
checkout/order creation, guest claim, invoice documents, UAT-015, UAT-018,
overall human UAT or `SECURITY-READINESS`.
