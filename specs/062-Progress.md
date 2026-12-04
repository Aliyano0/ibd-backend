# 062 — Progress: email sending rework (Brevo API, shared theme)

Spec: [062-email-sending-rework.md](./062-email-sending-rework.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Current state, React Email measured, design, phases | ✅ done | 2026-12-03 | For discussion; React Email fits (74 MB) but plain templates recommended (§3); 5 owner questions (§7). 2026-12-04: also holds the storefront old-page-after-price-change fault (§8, not email work, not fixed). 2026-12-05: "Download Invoice" button put up for discussion (§9: options, recommendation, 6 questions; nothing built). 2026-12-05: owner answered questions 1–4 (§7: Brevo API only, SMTP removed, WhatsApp and hours in the footer, wording may be improved); reply address decided later the same day (`info@iqbalbookdepot.com`); branch `feat/email-rework` created in both repositories |
| 1. Brevo client | `fetch` client, sending switched, test guard, one real send | ✅ done | 2026-12-05 | `services/email/brevo-client.ts`; SMTP code and `brevo.service.ts` removed; reply address on customer emails; webhook matches ids with or without brackets; idempotency key; test cases in `062-email-sending-rework-TEST-CASES.md`. One real test send to the shop inbox: accepted and reported delivered by Brevo; the owner received it, Reply works, and the live webhook processed it |
| 2. Theme and helpers | `email-theme.json`, helpers, `html` escaping, preview script | ✅ built, approved by the owner ("looks good"), delivery bar removed at their request | 2026-12-05 | `services/email/{theme,html,components,plain-text}.ts`; `npm run email:preview` (shows every customer email since phase 3); logo from the storefront URL; storefront contract test (storefront spec 059); no real email uses it yet |
| 3. Customer emails | 13 templates | ✅ built and tested locally; wording awaits the owner | 2026-12-05 | `services/email/templates/`; plain text sent too; faults in the old emails fixed (spec §4.3 table); real flows run against a local copy with Brevo calls trapped, every link followed in a browser; storefront spec 059 (Contact section id, link test) |
| 4. Staff and ops emails | 6 templates + ops alert + digest | ⬜ | | |
| 5. Clean-up | Remove Brevo SDK, Nodemailer, SMTP settings; docs | ⬜ | | |
| 6. Owner review and go-live | Real inboxes, deploy, watch a day | ⬜ | | |
