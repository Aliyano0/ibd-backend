# 058 — Backend lint cleanup: API notes

Spec: [058-lint-cleanup.md](./058-lint-cleanup.md)

**No endpoint, request, response or status code changes.** No migration, no new setting.

- Image uploads (`POST …/products/:id/images`, `POST …/variants/:variantId/images`) still answer with
  `aiAnalysis: { "moderationPassed": true }` and still save `altText: "Product image"`. The other `aiAnalysis` keys were
  always absent from the JSON.

## Known behaviour found during the cleanup (not changed; each to be fixed on its own with a test)

| Endpoint | Behaviour today | Expected |
|---|---|---|
| `POST …/products/:id/images`, `POST …/variants/:variantId/images` | A typed `altText` is ignored; "Product image" is saved | The typed text is saved |
| `DELETE /api/v1/auth/account` | No body schema: no JSON body, or a non-text password, answers 500 | 400 |
| `POST /api/v1/webhooks/brevo` | `event` and `message-id` are checked for presence, not type (needs the webhook secret) | 400 for non-text |
