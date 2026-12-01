# 056 — Progress: review links after delivery, and review approval

Spec: [056-review-links.md](./056-review-links.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Decisions and spec | Owner answers | ✅ done | 2026-11-28 | |
| 1. Data, moderation and public reads | §3, §7, §8 | ✅ done | 2026-12-02 | Additive `reviews` moderation fields + `review_invites`, backfill, `ReviewStatus`; all new reviews PENDING; admin-only `GET /admin/reviews` and `PUT /admin/reviews/:id/status`; legacy approve `false→PENDING`; public reads APPROVED only with `ratings[]` star counts and display names; dashboard attention count; delivered-purchase rule for signed-in reviews. Migration applied to local `ibd_test`; full suite 90 suites / 1565 tests, `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) pass. |
| 2. Switch, scheduling and email | §4, §5 | ✅ done | 2026-12-02 | `reviewInvites` feature switch off by default (wait 1–30 days, default 3); invite scheduled on first admin DELIVERED only, with an email, while on; daily 10:00 Asia/Karachi job with bounded batch, atomic claim, 3 retries, 14-day stop, 20/day Brevo cap (`REVIEW_INVITE_DAILY_CAP`); token = 32 bytes base64url, SHA-256 hash only, 7-day expiry; private email with escaped copy, no approval language. New `REVIEW_INVITE` EmailType + job metric. Full suite 91 suites / 1569 tests on local `ibd_test`; `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) pass. |
| 3. Guest review API | §6 | ✅ done | 2026-12-02 | `POST /review-invites/lookup` and `/reviews`, token in body, guest CSRF + 10/15min limiter, generic errors, one PENDING verified review per product, hidden products excluded, account attach. Full suite 92 suites / 1575 tests on local `ibd_test`; gates pass. API + TEST-CASES docs written. |
| 4. Rollout | Owner | ⬜ not started | | |
