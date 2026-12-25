# 072 — Progress: review links made by staff

Spec: [072-staff-review-links.md](./072-staff-review-links.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Spec | Written from the owner's request, checked against the code | ✅ settled | 2026-12-25 | Owner: quick-link reviews are marked verified, everything released together. Decisions 7 and 8 agreed. Added after checking the code: a refund ends the link, the clean-up runs with the email switch off. Waiting for "start" |
| 1. Order links | Migration, §4.1–4.3, §4.5 | ✅ built, tested | 2026-12-25 | Migration `20261225180000_staff_review_links`, applied to local test databases only |
| 2. Quick links | §4.4, list, cancel, source, clean-up | ✅ built, tested | 2026-12-25 | Full suite 2,586 passed |
| 3. Documents | API notes, test cases, `DOCUMENTATION.md`, 056 §5 | ✅ | 2026-12-25 | |
| 4. Release | Both parts together: push, CI, deploy, before the storefront | ⬜ | | |

## What was built (2026-12-25)
- `src/services/review-link.service.ts` (new): make, read, list, cancel, clean up. `review-link.controller.ts` (new).
- `review-invite.service.ts`: products from the order or the quick link, names never from the email, a refund ends the link,
  a failed email only resets its own token.
- Changed while building: the clean-up is in the nightly job; the review routes no longer empty the catalogue cache.
- Branch `feat/staff-review-links`. Together with spec 073 (nightly jobs), which the owner asked for while this was built.
