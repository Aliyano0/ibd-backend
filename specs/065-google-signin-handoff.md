# 065 — Google sign-in: one-time code instead of cookies between two hosts (backend)

**Status:** planned 2026-12-08, not built. Storefront half: `ibd-frontend/specs/064-google-signin-handoff.md`. State: [065-Progress.md](./065-Progress.md).

## 1. Fault

On production, after the Google consent screen the storefront page shows "OAuth tokens not found. Please try signing in again."

What was checked (2026-12-08):

- The backend half works: the log shows `/auth/google/login` and `/auth/google/callback` both answering 302 without an error, and the account exists.
- The code of both halves is the same before and after the shared-code release (spec 061): a faked-Google run of the old and new backend gave identical redirects, cookies and attributes, and a browser run of the old and new storefront both sign in when the cookies are present.
- The Vercel request logs show, per attempt, the callback page, then two `POST /auth/google/callback` (the storefront action that reads the cookies) and never the sign-in request that follows a successful read.

How the tokens travel today: the callback sets three cookies (`oauth_temp_accessToken`, `oauth_temp_refreshToken`, `oauth_temp_user`, `httpOnly: false`) **on the backend's host**, then redirects to the storefront, whose server action reads them from **its own host's** request. A browser sends a cookie only to the host that set it. The API is `ibd-landhi-ibd-backend.hf.space` and the storefront is `iqbalbookdepot.com`, so the storefront cannot see them. It works locally only because both run on `localhost` (cookies are not separated by port). Why it worked on production before is not explained (owner's report; nothing in the code history gives a second path).

Checked and not the cause: the `google-auth-library` switch (spec 060), the shared `startSession` (spec 061 B3), a `www` redirect (`FRONTEND_URL` without `www` still fails).

## 2. Change

The tokens stop travelling in cookies. After Google, the backend gives the browser a **short-lived, single-use code**; the storefront's server exchanges it for the tokens over its signed server-to-server call.

1. **Callback** (`GET /auth/google/callback`): after the state check and the profile, find or create the user as now, then store a handoff row and redirect to `${FRONTEND_URL}/auth/google/callback?code=<code>&returnTo=<path>`. No session is created yet and no `oauth_temp_*` cookie is set.
2. **Table `oauth_handoffs`** (new migration): `id`, `codeHash` (unique, SHA-256 of the code), `userId`, `returnTo`, `expiresAt` (60 s), `usedAt` (null), `createdAt`. The code is 32 random bytes, base64url; only its hash is stored. Expired rows are deleted when a new one is written.
3. **Exchange** (`POST /auth/oauth/exchange`, body `{ code }`): one atomic update (`usedAt = now` where `codeHash` matches, `usedAt` is null and `expiresAt` is in the future). One row changed means the caller holds the code; zero means unknown, used or expired (the same answer, 401 `Invalid or expired code`). Then check the account is still active, call `startSession(user)` and answer `{ accessToken, refreshToken, user }` (user without `password`), with the same shape the cookies carried.
4. **Not under `/auth/google/`.** That prefix is exempt from the storefront's signature (`UNSIGNED_PREFIXES`, spec 053) because the browser goes there. The exchange must be signed, so it lives under `/auth/oauth/`: only the storefront's server holds the signing secret.
5. Rate limit: the existing refresh limiter's style, per visitor IP, so a code cannot be guessed (the code space is 2^256 anyway).

Unchanged: `oauth_state` (spec 059 D-04), the Google calls, account linking by email, the deactivated-account check, `FRONTEND_URL`.

## 3. Why this and not the alternatives

- **Cookie on a shared domain** (`Domain=.iqbalbookdepot.com`) only works after the API moves to `api.iqbalbookdepot.com` (spec 060), and leaves the tokens in cookies that page scripts can read.
- **A cookie consent dialog** does nothing: consent does not change which host a cookie belongs to.
- **Tokens in the redirect URL**: they would sit in history, logs and Referer. The code is single-use, expires in 60 s and holds no token; the storefront removes it from the address bar at once.

## 4. Release

The tokens in cookies never worked on production, so there is nothing to keep compatible. Backend first (new table: `prisma migrate deploy` in the deploy workflow), then the storefront. Between the two, Google sign-in stays as broken as it is now. Rollback: the previous commits; the table can stay.

## 5. Checks planned

Database tests: a code works once; a second use, an expired code, a wrong code and a code for a deactivated user are all refused with the same 401; the code is stored only as a hash; no `oauth_temp_*` cookie is set; the exchange without the storefront's signature is refused. A faked-Google run of the whole callback. The storefront half is in its own spec.

## 6. To decide (owner)

Code in the URL for up to 60 s is the plan above. The alternative is a small HTML page from the backend that POSTs the code to the storefront (no code in the address bar), at the price of one more route and a CSP exception. Recommended: the URL code.
