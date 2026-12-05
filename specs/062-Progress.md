# 062 — Progress: email sending rework (Brevo API, shared theme)

Spec: [062-email-sending-rework.md](./062-email-sending-rework.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Current state, React Email measured, design, phases | ✅ done | 2026-12-03 | For discussion; React Email fits (74 MB) but plain templates recommended (§3); 5 owner questions (§7). 2026-12-04: also holds the storefront old-page-after-price-change fault (§8, not email work, not fixed). 2026-12-05: "Download Invoice" button put up for discussion (§9: options, recommendation, 6 questions; nothing built). 2026-12-05: owner answered questions 1–4 (§7: Brevo API only, SMTP removed, WhatsApp and hours in the footer, wording may be improved); reply address decided later the same day (`info@iqbalbookdepot.com`); branch `feat/email-rework` created in both repositories |
| 1. Brevo client | `fetch` client, sending switched, test guard, one real send | ✅ done | 2026-12-05 | `services/email/brevo-client.ts`; SMTP code and `brevo.service.ts` removed; reply address on customer emails; webhook matches ids with or without brackets; idempotency key; test cases in `062-email-sending-rework-TEST-CASES.md`. One real test send to the shop inbox: accepted and reported delivered by Brevo; the owner received it, Reply works, and the live webhook processed it |
| 2. Theme and helpers | `email-theme.json`, helpers, `html` escaping, preview script | ✅ built, approved by the owner ("looks good"), delivery bar removed at their request | 2026-12-05 | `services/email/{theme,html,components,plain-text}.ts`; `npm run email:preview` (shows every customer email since phase 3); logo from the storefront URL; storefront contract test (storefront spec 059); no real email uses it yet |
| 3. Customer emails | 13 templates | ✅ built and tested locally; wording awaits the owner | 2026-12-05 | `services/email/templates/`; plain text sent too; faults in the old emails fixed (spec §4.3 table); real flows run against a local copy with Brevo calls trapped, every link followed in a browser; storefront spec 059 (Contact section id, link test) |
| 4. Staff and ops emails | The 6 staff emails, ops alert and ops digest | ✅ built and tested locally | 2026-12-05 | `templates/staff-*.ts`; faults in the old emails fixed (spec §4.3 table), most serious: cash orders shown as confirmed and order links leading to a 404; real flows on a local copy, links followed in a browser; storefront spec 059. A slip during testing is recorded below |
| 5. Clean-up | Remove Brevo SDK, Nodemailer, SMTP settings; docs | ✅ done | 2026-12-05 | Three packages uninstalled (lockfile loses only those); docs updated; production Docker image built and started locally without them. After the deploy, delete the unused SMTP settings from the Space (list in `DOCUMENTATION.md`) |
| 6. Owner review and go-live | Real inboxes, deploy, watch a day | 🔶 released, being watched | 2026-12-05 | 22 samples sent to the shop inbox. Owner's review: new header behind the logo and no receipt upload on shop-taken orders (spec §10), both built and tested locally; unsubscribe withdrawn. A real sample of the new header was sent; the owner keeps the existing logo for now and will supply a navy-background one later (§10.1). Deploy backend first (§5.1). Logo notes in `062-email-logo-guide.md`. **Released 2026-12-05:** backend `79a5f13` deployed to the Space ("Deploy production", no new migration), then storefront `dedd047` pushed (Vercel and CI green). Live checks (read-only): health and database 200, old staff-email order addresses redirect. Still to do: one real order to see the emails arrive, a day of watching, then delete the old settings (§5.1) |

## Incident during phase 4 testing (2026-12-05)

A test command meant for the local throwaway database ran `prisma migrate deploy` against the **dev** database
(`ep-autumn-smoke`): the local settings file it loaded had been cleared, and the command carried on with `.env`.
Production was not touched. The first migration dev was missing
(`20261201011924_manual_order_created_by_staff_relation`) failed on its first statement (dev has no
`order_items.list_unit_price`), so no table or data changed, but dev's `_prisma_migrations` now holds it as failed,
which blocks further `migrate deploy` there until the owner approves
`prisma migrate resolve --rolled-back 20261201011924_manual_order_created_by_staff_relation`. Dev was already 10
migrations behind. Local test runs now refuse to start unless the database address is the local one.
