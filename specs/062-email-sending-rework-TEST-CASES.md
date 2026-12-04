# 062 — Test cases: email sending rework

Spec: [062-email-sending-rework.md](./062-email-sending-rework.md). Added to as each phase is built.

## Phase 1: the Brevo client (2026-12-05)

Automated: `tests/unit/brevo-client.test.ts`, `email-test-guard.test.ts`, `inquiry-email.test.ts`,
`brevo-webhook-payload.test.ts`. `fetch` is a stub: nothing was sent.

| # | Case | Result |
|---|---|---|
| 1 | The request carries the key, sender, recipient, subject, HTML, optional text, reply address, tag and a UUID idempotency key | ✅ |
| 2 | No `BREVO_API_KEY`: nothing is sent; the email is recorded as `FAILED` with the reason | ✅ |
| 3 | `429` or `503` with a short wait: one retry with the same idempotency key | ✅ |
| 4 | Second refusal: gives up. A wait over 5 s: no retry | ✅ |
| 5 | `duplicate_parameter` on the retry: counted as sent | ✅ |
| 6 | Timeout: no retry | ✅ |
| 7 | A refusal records status and code; Brevo's message is not logged | ✅ |
| 8 | Five server errors in a row stop calls for a minute; `4xx` refusals do not | ✅ |
| 9 | Customer emails carry the reply address, emails to the shop do not | ✅ |
| 10 | The webhook finds the email log whether the message id arrives with or without brackets | ✅ |
| 11 | A test that reaches `api.brevo.com` is refused and fails | ✅ (guard checked directly) |

## Still to run

| # | Case | Status |
|---|---|---|
| 12 | One real send to the shop inbox (owner's go-ahead, 2026-12-05 02:34 PKT): Brevo accepted HTML and plain text together, returned the message id in angle brackets, and reports it `delivered` | ✅ |
| 12a | In the inbox: how it looks, and Reply addresses `info@iqbalbookdepot.com` | owner to check |
| 13 | The webhook updates that email's `EmailLog` row (delivered, opened) | after deploy: needs Brevo to reach the backend |
