# 051 — Progress

Spec: [051-production-foundation-and-signed-api.md](./051-production-foundation-and-signed-api.md) · Storefront: `ibd-frontend/specs/048-Progress.md`

| Phase | Status | Date | Notes |
|---|---|---|---|
| 1. Node 24 and dependency updates | ✅ done | 2026-11-25 | `nodemailer` 10 and the `effect` override cleared the 7 high advisories (0 high/critical; 20 moderate remain) |
| 2. Lint and format | ✅ done | 2026-11-25 | ESLint 10 flat config, ratchet at 297 warnings; Prettier reformatted most of the repo, so the diff is large |
| 3. CI and Dependabot | ✅ done | 2026-11-26 | Runs on GitHub since the first push (7a) |
| 4. Manual production deploy | ✅ written, run | 2026-11-26 | First version used a `production` environment gate; changed to manual start only (spec §3). First run 2026-11-29 (phase 20) |
| 5. Tests green without a database | ✅ done | 2026-11-26 | DB suites skip without a database; email guard test no longer depends on quote style |
| 6. Signed storefront calls and IP hashing | ✅ done | 2026-11-26 | 64 unit cases; run locally in `enforce` with the storefront on the dev database |
| 7a. Push and first CI run | ✅ pushed | 2026-11-26 | First run failed: test hang, gitleaks and Semgrep false positives; fixed (test cases, “First CI run”) |
| 7b. Repository variables and secrets, merge | ✅ done | 2026-11-27 | Variables and database secret set by the owner; merged into `main` (`2ac2ab4`, CI green) |
| 8. Rollout: `off` → `log` → `enforce` | ⏳ owner | `log` live since 2026-11-29 | Spec §5. Mode is `log` and logging works (a deliberately unsigned call logged `missing_signature`); the storefront's own calls logged nothing. Left for the owner after a few days of watching: set `enforce` |
| 9. Database tests pass; `database` CI job required | ✅ done | 2026-11-27 | Spec §7.1; passed on GitHub (PostgreSQL 17, run 45883520515, commit `67c47eb`) |
| 10. Route access tests; bugs they found fixed | ✅ done | 2026-11-26 | Spec §7.2–7.3 |
| 11. Tests refuse a remote database; work merged into `chore/foundation-ci-lint-deps` | ✅ done, pushed | 2026-11-27 | Spec §7.1 |
| 12. Add-to-cart stock check fixed; lint limit 289 → 288 | ✅ done | 2026-11-27 | Spec §7.5 |
| 13. Variant ownership and required-option checks; option summaries for the storefront | ✅ done | 2026-11-27 | Spec §7.6 |
| 14. Hotfix for §7.6 point 1 merged to `main` (`3f4f7a9`), then `main` merged back into this branch | ✅ done, deployed | 2026-11-27 | The merge deploys nothing; deployed to the Space the same day with the owner's approval (live: `3f4f7a9`) |
| 15. Secret scan: merge commits are now scanned, and no longer fail the job | ✅ done | 2026-11-27 | Test cases, last section |
| 16. An order must name its delivery method (owner approved for the 2026-12-01 release) | ✅ done, on `main` since 2026-11-29 | 2026-11-27 | Spec §7.7; commit `3bfbd8b` |
| 17. Cancelling restores stock once (owner approved for the 2026-12-01 release) | ✅ done, on `main` since 2026-11-29 | 2026-11-27 | Spec §7.8; commit `5a17e3c` |
| 18. GitHub CI for phases 16–17 | ✅ done | 2026-11-29 | Local before merging: 69 suites, 1309 passed; format, types, build; lint 288 warnings. Merged into `main` (`33c8a99`) and pushed; CI run 46287694223 green, database job included |
| 19. Release step 1: branch on `main` | ✅ done | 2026-11-29 | The repos are public now, so the Actions limit no longer applies. `main` holds phases 16–17 with a passing CI run |
| 20. Production deploy (release step 3) | ✅ done | 2026-11-29 | Actions run 46288243086 from `main` `34f8441`. Migration applied to `ep-raspy-hill` (10 migrations found), Space `RUNNING` on `34f8441`, `GET /api/v1/health` 200 |
| 21. Storefront branch merged and deployed (release steps 2 and 4) | ✅ done | 2026-11-29 | Frontend `chore/foundation-ci-lint-deps` CI rerun green on `6ea634a`, merged into `main` as `5661174` (kept `72fe16a`), CI run 46289324060 green, deployed by Vercel to `https://iqbalbookdepot.com`. The new storefront signs: its calls left no `internal signature check failed`, an unsigned call logged `missing_signature` |
| 22. Tracking answer carries the chosen option (spec §7.9) | ✅ done, deployed | 2026-11-29 | Reported from the live Green pen order: emails showed the colour, the tracking page did not. `tests/unit/order-tracking.test.ts` covers it. Live on Space `419c34d` |
| 23. Spec 052 merged into `main` and deployed | ✅ done | 2026-11-29 | `feat/brand-filters` merged cleanly into `main` (`419c34d`), CI run 46294877448 green, deploy run 46295043081: 11 migrations applied (`20261127000544_brands`), Space `RUNNING`, health 200 |

## Release on 2026-12-01
Live now: API `34f8441` (Space); storefront `main` `5661174` (Vercel, `https://iqbalbookdepot.com`).
`main` here holds phases 16–17, with CI run 46287694223 green on `33c8a99`.

1. ✅ Merge `chore/foundation-ci-lint-deps` into `main` and push. Wait until that exact `main` commit has a passing CI
   run (re-run it if it was pushed while the Actions limit was used up). **Done 2026-11-29, `33c8a99`.**
2. ✅ Get a passing CI run on the latest commit of the storefront's `chore/foundation-ci-lint-deps`.
   **Done 2026-11-29, `6ea634a`.**
3. ✅ Actions → Deploy production from `main` (type `deploy`). The log must show database host `ep-raspy-hill`.
   **Done 2026-11-29, run 46288243086: `ep-raspy-hill-bc0m5zfa.c-16.us-east-1.aws.neon.tech`, Space `RUNNING` on
   `34f8441`, health 200.**
4. ✅ Straight after, merge the storefront branch into its `main` (a normal merge: it must keep `72fe16a`). Vercel
   deploys it. **Done 2026-11-29: `5661174`, CI green, live on `https://iqbalbookdepot.com`.**
5. Save any product in the dashboard to refresh the listing cache. Place one order with an option and check it.
6. Watch the Space logs for `internal signature check failed`. Keep the signature mode at `log` (spec §5).
7. Run the read-only queries in the test cases: orders missing a size or colour, and cancellations whose stock was
   not restored. **Done 2026-11-29** on `ep-raspy-hill`: 0 rows for another product's option, 0 rows for an option
   product ordered with none, and one old cancellation (`IBD-SJ243`, the known live test order) without `cancelledAt`.

**Roll back the API:** `git push --force space 3f4f7a9:main` (keeps the price fix; `3da3801` does not).

## Known gaps
- `package.json` has a `create-admin` script that points to `scripts/create-admin.ts`, which does not exist (older).
- `synthetic-checkout.yml` (older, spec 042) sets `working-directory: ibd-backend`, which does not exist inside this
  repository, so it would fail when scheduled. Only its signing was changed here.
- 20 moderate dependency advisories remain; the audit gate fails on high and critical only.
- A Vercel check on this repository fails on every commit checked, back to `3da3801`. The API is hosted on the Hugging
  Face Space, so it does not affect production. The owner can disconnect the repository in Vercel to remove it.

## 2026-11-26
- Next.js puts all request headers into its fetch cache key, so cached catalogue reads use a signature without a
  timestamp (spec §4.2). Verified: repeat page loads reached the API 0 times.
- Custom headers moved under `X-Internal-*`, so a proxy that adds `X-Request-ID` cannot break a signature.
