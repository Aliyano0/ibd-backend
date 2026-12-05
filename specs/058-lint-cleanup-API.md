# 058 — Backend lint cleanup: API notes

Spec: [058-lint-cleanup.md](./058-lint-cleanup.md)

The cleanup itself changed no endpoint, request, response or status code, and needs no migration or new setting.

- Image uploads (`POST …/products/:id/images`, `POST …/variants/:variantId/images`) answer with
  `aiAnalysis: { "moderationPassed": true }`. The other `aiAnalysis` keys were always absent from the JSON.

## Follow-up fixes (2026-12-03)

| Endpoint | Before | Now |
|---|---|---|
| `POST …/products/:id/images`, `POST …/variants/:variantId/images` | A typed `altText` was ignored; "Product image" was saved | The typed text is saved, trimmed; without it, "Product image" as before |
| `DELETE /api/v1/auth/account`, no body (every Google account) | 500 | 200; a password account gets 400 "Password is required to delete your account" |
| `DELETE /api/v1/auth/account`, `password` not text | 500 | 422 `VALIDATION_ERROR` |
| `POST /api/v1/webhooks/brevo`, `event` or `message-id` not text, or no body | 200 or 500; an object `message-id` reached the database as a filter | 400 "Invalid payload", no database call |
| `POST /api/v1/webhooks/brevo`, unusable `ts` or `reason` | 500 | 200; the current time and the default reason are used |
| `POST …/products/:id/images`, `displayOrder` of new pictures | 0, 1, … for every upload | Continues after the product's highest `displayOrder` |

## Email on a resumed checkout (2026-12-04)

`GET /api/v1/orders/draft/:token` adds `data.draftOrder.email` (string or null): the account's current email for a
signed-in shopper's draft, else the email the guest gave. Nothing else changed. Only the holder of the secret link gets
this answer, which already carried the name, phone and address.

## "Email me my link" for account holders (2026-12-04)

`POST /api/v1/orders/draft/send-link` now also finds a checkout saved on an account, by the account's email (any
letter case), not only a guest's. The newest unexpired one of the two is sent, to the address that was asked about.
The request, the generic answer, the honeypot and the limit (3 an hour) are unchanged, so the answer still does not
tell whether the address is known. As before, asking issues a new link and the older one stops working.

## Saved checkout: keeping the opened link, and account checkouts (2026-12-05)

`POST /api/v1/orders/draft` takes an optional `resumeToken` (string, at most 128 characters).

| Sent | Result |
|---|---|
| The current token of the caller's unexpired draft | Same token returned; the older link keeps working; expiry moves 72 h on |
| Nothing, or any other value | A new token, as before; the older link answers 404 |

`GET /api/v1/orders/draft/:token` adds `data.draftOrder.accountCheckout` (boolean): true when the checkout is saved on
an account. Both changes are additive. An older backend ignores `resumeToken`; an older storefront ignores the field.

## Continue as guest (2026-12-05)

`POST /api/v1/orders/draft/:token/continue-as-guest`, no body. Public: the link token is the proof (no cookie, so no
CSRF token). Limited with the saved-checkout reads (30 per 15 minutes per IP).

| Link | Answer |
|---|---|
| An account's unexpired checkout | 200 `Continuing as guest`; it is now a guest checkout under the account's email, same token |
| Already a guest's | 200, nothing changed |
| Unknown | 404 |
| Expired | 410, `data.expired: true` |
