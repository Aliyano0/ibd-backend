# 056 — Progress: review links after delivery, and review approval

Spec: [056-review-links.md](./056-review-links.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-28 | |
| 1. Data, moderation and public reads | §3, §7, §8 | ✅ done | 2026-12-02 | Additive `reviews` moderation fields + `review_invites`, backfill, `ReviewStatus`; all new reviews PENDING; admin-only `GET /admin/reviews` and `PUT /admin/reviews/:id/status`; legacy approve `false→PENDING`; public reads APPROVED only with `ratings[]` star counts and display names; dashboard attention count; delivered-purchase rule for signed-in reviews. Migration applied to local `ibd_test`; full suite 90 suites / 1565 tests, `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) pass. |
| 2. Switch, scheduling and email | §4, §5 | ⬜ not started | | |
| 3. Guest review API | §6 | ⬜ not started | | |
| 4. Rollout | Owner | ⬜ not started | | |
