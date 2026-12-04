# 062 — Progress: email sending rework (Brevo API, shared theme)

Spec: [062-email-sending-rework.md](./062-email-sending-rework.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Current state, React Email measured, design, phases | ✅ done | 2026-12-03 | For discussion; React Email fits (74 MB) but plain templates recommended (§3); 5 owner questions (§7). 2026-12-04: also holds the storefront old-page-after-price-change fault (§8, not email work, not fixed). 2026-12-05: "Download Invoice" button put up for discussion (§9: options, recommendation, 6 questions; nothing built). 2026-12-05: owner answered questions 1–4 (§7: Brevo API only, SMTP removed, WhatsApp and hours in the footer, wording may be improved); reply address open; branch `feat/email-rework` created in both repositories |
| 1. Brevo client | `fetch` client, test guard, one real send | ⬜ | | |
| 2. Theme and helpers | `email-theme.json`, helpers, `html` escaping, preview script | ⬜ | | |
| 3. Customer emails | 13 templates | ⬜ | | |
| 4. Staff and ops emails | 6 templates + ops alert + digest | ⬜ | | |
| 5. Clean-up | Remove Brevo SDK, Nodemailer, SMTP settings; docs | ⬜ | | |
| 6. Owner review and go-live | Real inboxes, deploy, watch a day | ⬜ | | |
