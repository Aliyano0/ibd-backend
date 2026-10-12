# 045 — API reference: inquiries & category photo

Companion to [`045-homepage-support-apis.md`](./045-homepage-support-apis.md). Base path `/api/v1`.

## POST `/inquiries`

Submit a bulk-order or school-list inquiry. **Public** — no login.

### Protection (all required)

| Layer | Behaviour |
|---|---|
| CSRF | `X-XSRF-TOKEN` + `X-XSRF-SIGNATURE` headers, from `GET /csrf-token` (`optionalCsrfProtection` — enforced for unauthenticated callers, same as guest orders). Missing/invalid → `403` |
| Rate limit | `inquiryLimiter` 5 requests / hour / IP, then `inquiryDailyLimiter` 20 / day / IP. Over the limit → `429` `RATE_LIMIT_EXCEEDED` with `error.details.retryAfter` (seconds). The limiters run **before** the CSRF check, so rejected requests still count |
| Honeypot | `website` must be empty. A non-empty value is **discarded silently**: nothing stored, no email, and the response is an ordinary `201` so a bot learns nothing |
| Validation | Zod schema below. Failure → `422` `VALIDATION_ERROR` |

### Request body

| Field | Required | Rule |
|---|---|---|
| `type` | yes | `BULK_ORDER` \| `SCHOOL_LIST` |
| `name` | yes | trimmed, 2–100 chars |
| `phone` | yes | spaces, `-`, `()`, `.` allowed; must reduce to 10–15 digits. Stored as **international digits**: `0333 235 9864`, `+92 333 2359864` and `0092-333-2359864` all become `923332359864` (an 11-digit number starting with `0` gets the `92` country code) |
| `email` | no | valid address ≤ 254 chars; `""` means "not provided" |
| `message` | yes | trimmed, 10–2000 chars |
| `quantity` | no | ≤ 100 chars, free text ("50 reams") |
| `deliveryArea` | no | ≤ 150 chars |
| `source` | no | `hero-bulk` \| `hero-school` \| `home-band` \| `bulk-order-page` |
| `website` | no | honeypot — leave empty |

### Responses

```jsonc
// 201
{ "success": true, "message": "Thank you! We have your request and will reply on WhatsApp or by email.", "data": { "id": "clx…" } }

// 422
{ "success": false, "message": "Validation failed",
  "error": { "code": "VALIDATION_ERROR", "reference": "…",
             "details": [ { "field": "phone", "message": "Please enter a valid phone number" } ] } }

// 429
{ "success": false, "message": "Too many requests. Please try again in an hour, or message us on WhatsApp.",
  "error": { "code": "RATE_LIMIT_EXCEEDED", "details": { "retryAfter": 3600 } } }
```

### Side effects

1. A row in `inquiries` (`status: NEW`). `ipHash` is a salted SHA-256 prefix of the client IP (salt: `INQUIRY_IP_SALT`, falling back to `JWT_SECRET`); the raw IP is never stored.
2. An email to `ADMIN_EMAIL` (`EmailType.INQUIRY_NOTIFICATION`, logged in `EmailLog`) with the details and a `https://wa.me/<digits>` link. All customer text is HTML-escaped; the subject cannot carry a line break. **A failed email does not fail the request.**
3. Nothing about the customer (name, phone, email, message, IP) is written to application logs.

> **Implementation note.** `validateBody` only *checks* the body — it does not replace `req.body` with Zod's cleaned output. The controller therefore parses the body again to obtain the normalised values. (Found against the live endpoint; pinned by `tests/unit/inquiry.controller.test.ts`.)

## Category photo

`POST /admin/categories` and `PUT /admin/categories/:id` accept `imageUrl`:

- must start with `https://res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/` (any Cloudinary account if the variable is unset)
- `null` clears the photo on update; omitted leaves it unchanged
- returned by `GET /categories` and `GET /categories/tree-view`

## `includeInactive` on `GET /products` — admin only

`includeInactive=true` lists soft-deleted products. It is honoured **only** when the request carries a valid admin access token (`Authorization: Bearer …`); for anyone else it is ignored and the normal public list is returned (no error). See spec §7.1.

## Inactive records are admin-only

Inactive (hidden / soft-deleted) products, variants and categories are returned **only** to a request with a valid admin `Authorization: Bearer` token; everyone else gets the same **404** as for a record that does not exist (lists simply omit them). Full table in spec §7.2. `GET /categories/tree-view?includeInactive=true` additionally requires the admin token.

## Request bodies are cleaned by the validation middleware

`req.body` handed to controllers is the schema's parsed output: unknown fields are dropped, defaults/trim/transforms applied (order phone numbers are stored as `+92…`). Query and path parameters are validated but stay raw strings. See spec §8.

## Related fix shipped with this spec

`GET /products` cached each list under a key that left out `locallyManufactured` and `includeInactive`, so a "locally made" list (or an include-inactive list) could be served as the plain public list for up to 5 minutes. Both fields are now part of the key — `tests/unit/product-list-cache-key.test.ts`.
