# Test Cases: Account Area API (Spec 040)

**Frontend Spec**: 040 (ibd-frontend)
**Backend Spec**: 040 (this spec)
**Status**: Ready for Testing
**Last Updated**: 2026-09-20

> Runtime note: a smoke harness already exercised most of these against the dev
> database (35/35 checks passed on 2026-09-20). Cases marked **[smoke ✅]** have
> machine-verified evidence; the rest need a repeat run or are timing-dependent.

---

## Test Environment Setup

### Prerequisites
- Backend running locally on a current build (`npm run build` + restart) — stale builds mask fixes
- Dev database migrated: `npx prisma migrate status` → up to date, 5 migrations
- A `USER`-role account (the dev DB may only have `ADMIN` accounts; `/user` pages have no role gate, so an admin account works for API testing via its token)
- At least 1 active product with an image
- SMTP configured (or email logs monitored) for the recovery-email cases

### Test Data
- **Auth**: obtain an access token via the login endpoint (JWT, `Authorization: Bearer …`)
- **Guest requests** to `/orders/draft` need a CSRF token: `GET /api/v1/csrf-token`, then send `X-XSRF-TOKEN` + `X-XSRF-SIGNATURE` headers — without them every guest write is `403` and the rate limiter is never reached
- **Cleanup note**: the smoke residue emails are `smoke040@example.com` / `smoke040-guest@example.com`; if a prior run was interrupted, delete those rows first

---

## Phase 1: Profile & Addresses

### TC-040-B-001: `/users/*` smoke
**Steps**:
1. `GET /api/v1/users/profile` with a valid token
2. `PUT /api/v1/users/profile` with `{ fullName, phoneNumber }`
3. Re-fetch the profile

**Expected**:
- ✅ Step 1 → `200`, envelope `success: true`, data contains the session email
- ✅ Step 2 → `200`; step 3 shows the new values (updated in the DB, not just echoed)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** `PUT` reached the DB (re-fetch showed the new value); the original values were restored after the run

---

### TC-040-B-002: Address book live
**Steps**:
1. `POST /users/addresses` (fullName, phoneNumber E.164 like `+923001234567`, addressLine1 ≥5 chars, city, state, postalCode, country)
2. `GET /users/addresses`
3. `PUT /users/addresses/:id` with `{ isDefault: true }`; add a second address and set it default too
4. `DELETE /users/addresses/:id`

**Expected**:
- ✅ Create → `200`; list contains it
- ✅ Default switching works; only one address is `isDefault: true` at a time
- ✅ Delete → `200`; the address no longer appears
- ✅ Invalid phone (`03001234567` without `+`) → **`422`** with a field-level message
  (`VALIDATION_ERROR`, `details: [{ field: "phoneNumber" }]`). `ValidationError` maps to
  `UNPROCESSABLE_ENTITY` in `errors.ts:70`, so **422 is the project-wide convention** for
  every `validateBody` route — this case previously said `400`, which was wrong.

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** create / list / default-switch / delete all pass; invalid phone → `422`

---

### TC-040-B-003: Dormant route retained
**Steps**:
1. `PUT /users/password` with a valid token and a password body

**Expected**:
- ✅ The route still responds (kept reserved/dormant by decision — not deleted)
- ✅ Correct current password → `200`; wrong current password → `400`/`401` — it must not be a bypass

**Status**: [X] Pass [ ] Fail **(negative case only)** — **[verified 2026-09-21]** wrong current password → `400` with a proper JSON envelope (not a `500`, not a bypass). The positive case was **not** run: it needs the account's real current password, and changing it would lock out the account owner.

---


---

## Phase 2: Draft Recovery

### TC-040-B-004: Draft summary when none
**Steps**:
1. With no active draft, `GET /users/me/draft`

**Expected**:
- ✅ → `200` with `data: null` (NOT `204` — the frontend's `apiClient` throws `INVALID_RESPONSE` on an empty body)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** `200` + `data: null` confirmed

---

### TC-040-B-005: Summary after save + GET must not rotate
**Steps**:
1. Save a draft (`POST /orders/draft`), keep the returned `resumeToken` (t1)
2. Fetch `GET /orders/draft/t1` → confirm it resumes
3. `GET /users/me/draft` twice
4. Fetch `GET /orders/draft/t1` again

**Expected**:
- ✅ Step 2 → `200` with revalidated totals
- ✅ Summary shows correct `itemCount`, `total`, item names/images
- ✅ Step 4 → still `200` — the recovery-email link must survive merely *viewing* the account area (GET never rotates)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** summary `itemCount=1 total=940` with the real product name; the `t1` link still resumed after two summary fetches

---

### TC-040-B-006: Resume mint rotates
**Steps**:
1. With an active draft, `POST /users/me/draft/resume`
2. Resume with the new token
3. Resume with the previous token

**Expected**:
- ✅ Step 1 → `200` with a fresh `resumeToken`
- ✅ Step 2 → `200`
- ✅ Step 3 → `404` — rotation invalidates the old link by design

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** rotate `200` → new token resumes `200`, previous token `404`

---

### TC-040-B-007: Discard
**Steps**:
1. `DELETE /users/me/draft`
2. `GET /users/me/draft`
3. Try the last resume token

**Expected**:
- ✅ Step 1 → `200` with `{ deleted: n }`
- ✅ Step 2 → `200`, `data: null`
- ✅ Step 3 → `404` — a discarded draft cannot be resumed

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** `{ deleted: 1 }` → summary `null` → token `404`

---

### TC-040-B-008: Auth required
**Steps**:
1. Call each of `/users/profile`, `/users/me/draft`, `/users/me/wishlist`, `/users/addresses` with no token

**Expected**:
- ✅ Every one → `401`
- ✅ An unknown `/users/…` path → `404` (proves the router is mounted, not swallowing everything)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** all four → `401`; unknown path → `404`

---


---

## Phase 3: Wishlist

### TC-040-B-009: Wishlist CRUD
**Steps**:
1. `POST /users/me/wishlist` `{ productId }` — twice with the same product
2. `GET /users/me/wishlist`
3. `DELETE /users/me/wishlist/:productId`
4. `DELETE` the same product again

**Expected**:
- ✅ Step 1 → both `200` (idempotent — toggle-friendly; NOT `201`)
- ✅ Step 2 → exactly one row for that product, joined with `name`/`slug`/`price`/`image`/`available`
- ✅ Step 3 → `200`; step 4 → `404` ("already gone" is distinguishable from a silent no-op)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** both adds `200` (idempotent), one joined row (`name` + `price`), remove `200` then `404`

---

### TC-040-B-010: Wishlist validation
**Steps**:
1. `POST /users/me/wishlist` with an unknown `productId`
2. With an inactive (deactivated) product

**Expected**:
- ✅ Unknown → `404` (`NotFoundError`)
- ✅ Inactive → `400` ("no longer available")

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** unknown → `404`; inactive → `400` `INVALID_INPUT` ("This product is no longer available"). The product was briefly deactivated via the DB and **restored** afterwards (verified `isActive: true`).

---

### TC-040-B-015: Wishlist merge
**Steps**:
1. `POST /users/me/wishlist/merge` `{ productIds: [realId, "does-not-exist"] }`
2. Check the wishlist list
3. Re-run the same merge

**Expected**:
- ✅ → `200` `{ added: 1, skipped: 1 }` — stale local IDs must not fail the whole merge
- ✅ Idempotent: re-running adds nothing new
- ✅ No duplicate rows

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** `{ added: 1, skipped: 1 }` (stale ID does not fail the merge); re-run `added: 0`; still one row


---

## Phase 4: Abandoned-Cart Email Policy (the "exactly once" rules)

> These need SMTP/log observation and are time-dependent; use a short
> `DRAFT_ORDER_EXPIRY_HOURS` and a manually-triggered job run where possible.

### TC-040-B-011: Gap A — completed checkout never emails
**Steps**:
1. Save a draft
2. Complete the order (`createOrder`)
3. Wait for / trigger the abandoned-cart job
4. Check outbound email

**Expected**:
- ✅ The draft row is deleted inside the order transaction
- ✅ NO recovery email is sent — this was the "email about a cart they already bought" bug

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** guest draft seeded → guest COD order `201` → draft row **gone**; job then logged "No drafts to email" (`considered: 0`), so nothing was emailed about the completed checkout

---

### TC-040-B-012: Gap B — 6h measured from the last save
**Steps**:
1. Create a draft, note `createdAt`
2. >6h after `createdAt` but <6h since `updatedAt`, save again (touch it)
3. Trigger the job immediately

**Expected**:
- ✅ No email yet — the window is measured from `updatedAt` (last save), not `createdAt`
- ✅ ~6h after the *last* save, exactly one email arrives

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** with the real job: `createdAt` 25h old but saved 1h ago → **not** emailed; after the last save passed 6h → emailed **exactly once** (`sent: 1`, flag set). The test row was seeded directly, then the compiled job was invoked for real.

---

### TC-040-B-013: Never twice
**Steps**:
1. Let one email fire for a draft
2. Save the draft again (payload change)
3. Trigger the job again within 24h
4. After the 24h window has elapsed, trigger the job again

**Expected**:
- ✅ Steps 2–3: no second email — the per-recipient 24h window must hold **even for the same draft row**
- ✅ Step 4: a brand-new episode may email once — that is correct behaviour, not a violation

> **Gap found and fixed (2026-09-21).** The first run exposed that every draft save
> reset `lastAbandonedEmailAt` to `null` as well as `abandonedCartEmailSent`, so the
> 24h window only applied across *different* draft rows: a customer who got the
> reminder, returned, edited their cart and left again could be emailed a **second**
> time inside 24h. `createOrUpdateDraft` now preserves `lastAbandonedEmailAt`
> (spec 040 §5), letting the job's window govern the same row.

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-21]** re-save via the real service → `lastAbandonedEmailAt` preserved, flag reset; job re-run inside 24h → `sent: 0`; after the window elapsed → `sent: 1` (the new episode emails once)

---

## Phase 5: Guest Abuse Controls

### TC-040-B-014: Guest-only limiter
**Steps**:
1. As a **guest** (CSRF headers, no Authorization): `POST /orders/draft` 6 times in an hour
2. As **authenticated**, immediately after: `POST /orders/draft`

**Expected**:
- ✅ Guest saves 1–5 → `201`
- ✅ Guest save 6 → `429` with the JSON envelope: `success:false`, `error.code = 'RATE_LIMIT_EXCEEDED'`, `error.details.retryAfter` numeric — never `text/html`
- ✅ The authenticated save → `201` (customers are never counted against the guest cap)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-20]** guest saves 1–5 → `201`; 6th → `429` `application/json` with `error.code: RATE_LIMIT_EXCEEDED` and `retryAfter: 3600`; the authenticated save immediately after → `201`

---

### TC-040-B-016: Send-link non-enumeration (P2)
**Steps**:
1. `POST /orders/draft/send-link` with an email that HAS an active guest draft
2. Same request with an email that has never checked out
3. Same request with `_honeypot: 'bot'` in the body
4. Send more than 3 requests in an hour

**Expected**:
- ✅ Steps 1–3 → identical status (`200`) AND byte-identical generic message — nothing reveals which addresses have drafts
- ✅ The honeypot is answered identically too (bots learn nothing)
- ✅ The real address receives the email with a working resume link
- ✅ Step 4 → `429` (3/hour/IP)

**Status**: [X] Pass [ ] Fail  — **[verified 2026-09-20]** known / unknown / honeypot → three **byte-identical** `200`s with `data: null` (nothing leaks which addresses have drafts); 4th request → `429` with the JSON envelope. The "real address receives a working link" step is not observable with a reserved `example.com` recipient — but the send path itself is proven in TC-040-B-012.

---

## Summary

| Phase | Cases |
|---|---|
| Profile & Addresses | 3 |
| Draft Recovery | 5 |
| Wishlist | 3 |
| Email Policy | 3 |
| Guest Abuse Controls | 2 |

**Pass/Fail Tracking**: [X] 16/16  (TC-040-B-003 is the negative case only — see its status)

---

## Notes

- Cases marked **[verified 2026-09-20/21]** were executed against the dev DB through the running dev server (API cases) and the **compiled job** (`dist/jobs/abandoned-cart-email.job.js`) for the email-policy cases; re-run after any change to the touched services
- The email-policy rows (B-011/012/013) seed their draft rows directly in the DB and invoke the job: the guest draft API is capped at 5/hour/IP and the limiter case consumes that quota, so seeding keeps the runs independent. The job behaviour under test is unaffected.
- Test emails went to reserved `example.com` addresses (Brevo accepted the sends; they will bounce) — 1–2 per run
- TC-040-B-011/012/013 are the spec-023 amendment cases (one email, 6h from last save, never after completion) — they gate the production merge
- The production migration gate lives in spec 040 §12 (see also spec 023): migrations run on production only after test cases pass, and before merging to main

---

## Test Execution Log

| Date | Tester | Passed | Failed | Notes |
|------|--------|--------|--------|-------|
| 2026-09-20 | Smoke harness (auto) | 12/16 | 0 | Remaining 4 need timing/email/browser conditions |
| 2026-09-21 | API harness + real job (auto) | 16/16 | 0 | Email policy exercised with the compiled job + real service calls; B-013's gap found and fixed in the same run; B-003 negative case only |

---
