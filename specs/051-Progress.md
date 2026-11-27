# 051 — Progress

Spec: [051-production-foundation-and-signed-api.md](./051-production-foundation-and-signed-api.md) · Storefront: `ibd-frontend/specs/048-Progress.md`

| Phase | Status | Date | Notes |
|---|---|---|---|
| 1. Node 24 and dependency updates | ✅ done | 2026-11-25 | `nodemailer` 10 and the `effect` override cleared the 7 high advisories (0 high/critical; 20 moderate remain) |
| 2. Lint and format | ✅ done | 2026-11-25 | ESLint 10 flat config, ratchet at 297 warnings; Prettier reformatted most of the repo, so the diff is large |
| 3. CI and Dependabot | ✅ written | 2026-11-25 | Never run on GitHub yet |
| 4. Manual production deploy | ✅ written | 2026-11-26 | First version used a `production` environment gate; changed to manual start only (spec §3). Never run yet |
| 5. Tests green without a database | ✅ done | 2026-11-26 | DB suites skip without a database; email guard test no longer depends on quote style |
| 6. Signed storefront calls and IP hashing | ✅ done | 2026-11-26 | 64 unit cases; run locally in `enforce` with the storefront on the dev database |
| 7a. Push and first CI run | ✅ pushed | 2026-11-26 | First run failed: test hang, gitleaks and Semgrep false positives; fixed (test cases, “First CI run”) |
| 7b. Repository variables and secrets, merge | ⏳ owner | — | See below |
| 8. Rollout: `off` → `log` → `enforce` | ⏳ owner | not before 2026-12-01 | Spec §5. Storefront first, then the Space secrets |
| 9. Database tests pass; `database` CI job required | ✅ done | 2026-11-27 | Spec §7.1; passed on GitHub (PostgreSQL 17, run 45883520515, commit `67c47eb`) |
| 10. Route access tests; bugs they found fixed | ✅ done | 2026-11-26 | Spec §7.2–7.3 |
| 11. Tests refuse a remote database; work merged into `chore/foundation-ci-lint-deps` | ✅ done, pushed | 2026-11-27 | Spec §7.1 |
| 12. Add-to-cart stock check fixed; lint limit 289 → 288 | ✅ done | 2026-11-27 | Spec §7.5 |
| 13. Variant ownership and required-option checks; option summaries for the storefront | ✅ done | 2026-11-27 | Spec §7.6 |
| 14. Hotfix for §7.6 point 1 merged to `main` (`3f4f7a9`), then `main` merged back into this branch | ✅ done | 2026-11-27 | Not deployed by the merge |
| 15. Secret scan: merge commits are now scanned, and no longer fail the job | ✅ done | 2026-11-27 | Test cases, last section |
| 16. An order must name its delivery method (owner approved for the 2026-12-01 release) | ✅ done locally | 2026-11-27 | Spec §7.7; not run on GitHub (Actions limit) |
| 17. Cancelling restores stock once (owner approved for the 2026-12-01 release) | ✅ done locally | 2026-11-27 | Spec §7.8; not run on GitHub (Actions limit) |

## Owner steps
1. Review and commit (nothing has been committed). Branch in both repos: `chore/foundation-ci-lint-deps`.
2. Push the branch and let CI run. Fix anything that only shows on GitHub before merging.
3. Settings → Secrets and variables → Actions (repository level): variables `SPACE_URL`, `HF_SPACE`; secrets
   `PROD_DATABASE_DIRECT_URL`, `HF_TOKEN`. Add `INTERNAL_API_HMAC_SECRET` when you reach rollout step 5.
4. If your GitHub plan allows branch protection on this private repository, require `checks`, `audit`, `gitleaks`,
   `semgrep` and `docker`.
5. Deploy from Actions → Deploy production (type `deploy`). The button appears once the workflow file is on `main`.
6. Follow the rollout in spec §5.

## Known gaps
- `package.json` has a `create-admin` script that points to `scripts/create-admin.ts`, which does not exist (older).
- `synthetic-checkout.yml` (older, spec 042) sets `working-directory: ibd-backend`, which does not exist inside this
  repository, so it would fail when scheduled. Only its signing was changed here.
- 20 moderate dependency advisories remain; the audit gate fails on high and critical only.

## 2026-11-26
- Next.js puts all request headers into its fetch cache key, so cached catalogue reads use a signature without a
  timestamp (spec §4.2). Verified: repeat page loads reached the API 0 times.
- Custom headers moved under `X-Internal-*`, so a proxy that adds `X-Request-ID` cannot break a signature.
