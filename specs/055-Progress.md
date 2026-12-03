# 055 — Progress: courier tracking

Spec: [055-courier-tracking.md](./055-courier-tracking.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-28 | |
| 1. Data, service and API | §3–§5 | ✅ done | 2026-12-01 | Additive `shipments` table + `Order.shippedEmailSentAt`, `services/courier/` seam, `PUT /admin/orders/:orderId/shipment`, `GET /admin/orders/courier-names`, SHIPPED-step fields, safe `shipment` in admin/account/track answers. `prisma validate`, `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) pass. Migration applied to local `ibd_test` on 2026-12-01 (Docker `ibd-local-db`, 127.0.0.1:5433); full suite 88 suites / 1548 tests passed there. No remote DB touched. |
| 2. Emails | §6 | ✅ done | 2026-12-01 | `sendOrderShippedEmail` (`EmailType.ORDER_SHIPPED`) sent once via atomic `Order.shippedEmailSentAt` claim, triggered by the SHIPPED status step and by adding a number while shipped; delivery email gains courier name + https link; all values in both templates escaped, items table too. Unit suite 1135 passed, `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) pass. No live email sent; mailer off in tests. |
| 3. Rollout | Owner | ⬜ not started | | |
