# 060 — Move the API from the Hugging Face Space to a DigitalOcean droplet

**Status:** findings recorded, build fix and deploy pipeline built (2026-12-03, branch `feat/droplet-deploy`, not pushed).
Server safety nets (§7) wait for the owner's decision. Storefront half: `ibd-frontend/specs/057-api-host-migration.md`.

## 1. Scope

The owner is moving the API from the public Hugging Face Space to a DigitalOcean droplet with **1 vCPU and 2 GB RAM**
within a few days of 2026-12-03. There is no staging environment, so everything below was measured on a local replica.

- §2 Runtime on a replica of the droplet.
- §3 Building on the droplet (it failed) and the dependency fix that makes it fit.
- §4 Other heavy libraries.
- §5 Deploy pipeline: GitHub Actions builds the Docker image and uploads it to the droplet.
- §6 One-time droplet setup and the cutover from the Space.
- §7 Server safety nets (owner decision).
- §8 Tests and what is still unverified.
- §9 Test-suite flakes found on the way.
- §10 Repeated-code audit (both repositories).

## 2. Runtime on a droplet replica (2026-12-03)

The production image (this repo's `Dockerfile`) ran in a container limited to `--cpus=1 --memory=2g --memory-swap=2g`
(no swap, like a new droplet), `NODE_ENV=production`, request signing `enforce`, against the local test database, for
about 47 minutes.

| Test | Result |
|---|---|
| Idle after start | 206 MB |
| Mixed API load, about 98,000 requests (catalogue, product pages, search, quotes, health) | Peak 448 MB, 0 errors. Catalogue reads 500 to 1,400 requests/s, quotes about 300/s. The one CPU sits near 100 % |
| Cache-key flood (the attack that crashed the old cache, spec 059 F-02) | Peak 464 MB, back to 285 MB within 30 s |
| 5-minute steady shop traffic, about 41,000 requests | Flat at about 330 MB from minute 2 to 5: no leak |
| Oversell race (25 concurrent orders for 5 units) / duplicate-order retries | Exactly 5 sold / exactly 1 order |
| Database stall | `/health/db` 503 in 3.0 s; a stuck query 503 after 20 s; memory unchanged with 30 requests stuck; recovery at once |
| Browser: guest checkouts at 375 and 1440 px, through the storefront | 30/30 |
| Browser: page sweep | 129/135. The 6: `/checkout` correctly sends an empty cart back to `/cart` (3), and Cloudinary photos timing out on the test machine's connection (3) |

- No restart and no out-of-memory kill. Highest memory all session: **464 MB of 2,048 MB**.
- Inside a 2 GB container Node chooses a 1,120 MB heap limit by itself.
- **Conclusion:** the API runs comfortably on the droplet. No memory-cleanup routine is needed: every in-memory store
  is capped or expires (product cache 500 entries, public response cache 500, login-user cache 60 s, sign-up tracking
  cleaned hourly, rate-limit counters per window).
- Differences from the real droplet: a DigitalOcean vCPU is shared and usually slower than the test machine's core, so
  expect lower throughput; Ubuntu and the DigitalOcean agent use about 250 to 300 MB; the database was local, so put the
  droplet in the **same region as the production Neon project** (check it in the Neon console).

## 3. Building on the droplet

**Before (with `googleapis`):** in a `--cpus=1 --memory=2g` container, `npm ci` (170 s) and `prisma generate` (11 s)
passed, then `tsc` died with *JavaScript heap out of memory*. Raising the heap to 1,536 MB failed the same way at
1,906 MB. A real droplet also holds the OS and the running API, so building there was impossible.

**Cause:** `googleapis` (204 MB on disk, type definitions for every Google API) was imported for one thing, Google
sign-in. TypeScript loaded 917 of its declaration files.

**Fix (this spec):** `src/services/google-auth.service.ts` now uses `google-auth-library` (10.9, the library
`googleapis` itself used underneath) directly: the same `OAuth2Client`, the same consent URL options, the same code
exchange, and the same profile endpoint (`https://www.googleapis.com/oauth2/v2/userinfo`, read with
`oauth2Client.request`). `googleapis` is removed from `package.json`.

| Measure | Before | After |
|---|---|---|
| Files TypeScript loads | 2,320 | 1,393 |
| Lines of type definitions | 3,572,485 | 193,020 |
| `tsc` memory (its own count / process peak) | 1.70 GB / 2.09 GB | 0.54 GB / 0.71 GB |
| Build in the 1 CPU / 2 GB container | Out of memory | **Passes, `tsc` peak 765 MB, 76 s** (`npm ci` 206 s, `prisma generate` 14 s) |
| Docker image | 1.05 GB | 816 MB |
| Upload size (`docker save \| gzip -1`) | 184 MB | 167 MB |

The build now fits, but the deploy pipeline (§5) still builds on GitHub's runners: a build on the droplet would take
about 5 minutes of its only CPU away from customers.

## 4. Other heavy libraries

Production `node_modules` in the image is 425 MB.

| Package | Size in image | Needed at run time? | Finding |
|---|---|---|---|
| `@prisma/client` + generated client + engines | about 110 MB | Yes | Keep |
| `prisma` (CLI) and what it brings: Prisma Studio (with React, elkjs), `@prisma/dev` (an embedded Postgres, `@electric-sql/pglite`), `effect`, `typescript` | about 190 MB | **No.** Nothing in `src` imports it; migrations run from CI | It is listed in `dependencies`. Moving it to `devDependencies` was tried: npm still installs it, because `@prisma/client` names it as an optional peer, and both `npm prune --production` and a clean `npm ci --omit=dev` kept it (image stayed 816 MB). Removing it would mean deleting folders by hand in the `Dockerfile`, which breaks silently on a Prisma upgrade. **Not done**; it costs disk and upload time only, not memory |
| `@getbrevo/brevo` | 19 MB, and **815 declaration files** in every `tsc` run (now the largest by far) | Two calls (`sendTransacEmail` with a template, and with HTML) | Candidate: replace with two `fetch` calls to Brevo's REST endpoint (`POST https://api.brevo.com/v3/smtp/email`, `api-key` header). Would cut `tsc` time and memory further. Not done: it changes how every email is sent and deserves its own small spec and a real-send test |
| Everything else | under 10 MB each | | Nothing worth changing |

The storefront is not affected (it stays on Vercel).

## 5. Deploy pipeline (GitHub Actions → droplet)

Files:

- `.github/workflows/deploy-droplet.yml`: "Deploy to droplet".
- `deploy/droplet/deploy.sh`: runs on the droplet and switches the API.
- `deploy/droplet/Caddyfile.example`: HTTPS and the reverse proxy.

**How it is started:** like `deploy-production.yml`, never on its own. Push to `main`, wait for CI to pass, then
Actions → Deploy to droplet → Run workflow → branch `main` → type `deploy`. It refuses other branches, other words, and
a commit whose CI run did not pass. It shares the `deploy-production` concurrency group, so it never overlaps the Space
deploy, and a migration is never cut off.

**Steps:**

1. Check the confirmation, the branch, CI, and that every setting below exists.
2. Build the production image on the GitHub runner (`docker build --pull`), tagged with the first 12 characters of the
   commit. A failed build stops here, before anything changes.
3. Open SSH with a key made only for this workflow and a **pinned host key** (an unknown or changed key stops the deploy).
4. Upload the image: `docker save | gzip -1 | ssh droplet 'gunzip | docker load'` (about 167 MB). No registry: no
   registry storage bill (GitHub's free private package storage is 500 MB, smaller than two images), and no registry
   password stored on the droplet.
5. Apply migrations to production (`prisma migrate deploy`, unchanged from the Space deploy; must stay additive).
6. Switch the API with `deploy.sh` (below).
7. Smoke test `API_URL/api/v1/health/db` through the public address (up to a minute).
8. Delete the SSH key from the runner, whatever happened.

**`deploy.sh`** (stop, then start; never two APIs at once):

- The cron jobs (abandoned-cart emails, ops digest, XPay reconciliation) take no database lock, so two containers
  side by side could send the same email twice. One API at a time avoids that.
- Caddy holds requests for up to 20 s while the API restarts (`lb_try_duration`), so customers see a few slow seconds,
  not errors. A refused connection is retried for every method, POSTs included, because nothing reached the API.
- The container runs with `--restart unless-stopped`, listens only on `127.0.0.1:5000`, gets 15 s for a clean shutdown,
  and Docker's log files are capped at 5 × 10 MB.
- If the new image is not healthy (`/health/db` 200) within 2 minutes, it prints the new container's last 40 log lines,
  starts the previous container again, and fails the workflow.
- It keeps the 3 newest images on the droplet. **Hand rollback:** `bash deploy.sh <older tag>` on the droplet
  (`docker images ibd-backend` lists the tags).

**Settings** (repository → Settings → Secrets and variables → Actions):

| Kind | Name | Value |
|---|---|---|
| Variable | `DROPLET_HOST` | The droplet's IP address or host name |
| Variable | `DROPLET_USER` | `deploy` |
| Variable | `API_URL` | `https://api.<domain>` (no trailing slash) |
| Secret | `DROPLET_SSH_KEY` | Private half of a new ed25519 key used only by this workflow |
| Secret | `DROPLET_KNOWN_HOSTS` | The droplet's line from `ssh-keyscan -t ed25519 <host>`, compared by hand with the fingerprint in the droplet console |
| Secret | `PROD_DATABASE_DIRECT_URL` | Already set for the Space deploy |

## 6. One-time droplet setup and cutover

**Droplet** (Ubuntu 24.04 LTS, same region as Neon):

1. Create a `deploy` user. Put the workflow's public key, and your own, in `~deploy/.ssh/authorized_keys`. Turn off
   password and root SSH login. `ufw allow OpenSSH`, `ufw allow 80,443/tcp`, `ufw enable`. Port 5000 is never opened
   (Docker publishes it on 127.0.0.1 only).
2. Install Docker Engine from Docker's apt repository; `usermod -aG docker deploy`. This makes `deploy` as powerful as
   root, which is acceptable on a single-purpose server.
3. Install Caddy; copy `deploy/droplet/Caddyfile.example` to `/etc/caddy/Caddyfile` with the real host name; point the
   DNS `A` record of `api.<domain>` at the droplet; `systemctl reload caddy`.
4. `/etc/ibd/backend.env`: the production environment (the Space's secrets), owned by `deploy`, mode 600. The Docker
   command line reads this file, so the `deploy` user must be able to read it. Set `PORT=5000` and `NODE_ENV=production`.
5. Optional `/etc/ibd/deploy.env`: script settings such as `API_MEMORY_LIMIT` (§7).
6. Add the settings in §5, then run "Deploy to droplet" once. The Space keeps serving until DNS and the storefront move.

**Cutover** (in this order):

1. `https://api.<domain>/api/v1/health/db` answers 200 from the droplet.
2. Google Cloud console: add `https://api.<domain>/api/v1/auth/google/callback` as an authorised redirect URI; set
   `GOOGLE_CALLBACK_URL` to it in `backend.env`.
3. Update every place that calls the API from outside: the XPay and Brevo webhook URLs (`/api/v1/webhooks/...`), and
   the repository variable `SPACE_URL` used by `synthetic-checkout.yml` (and the paused Grafana scrape target, spec 051).
4. Vercel: set `NEXT_PUBLIC_API_URL` to `https://api.<domain>/api/v1` and **redeploy** the storefront. `NEXT_PUBLIC_`
   values are fixed at build time (storefront spec 057).
5. Watch for a day: memory and CPU graphs, a real guest order, one Google sign-in (spec 059 §5.1 D-04 also needs it),
   `docker logs ibd-api`.
6. After a quiet week: pause the Space, and retire `deploy-production.yml` (the Space deploy) in a later change.

## 7. Server safety nets (owner decision, not applied)

What the tests showed: normal use stays under 500 MB, so these are insurance, not a fix. Each is one line.

| Net | What it does | Recommended | Where |
|---|---|---|---|
| Swap file | Gives the kernel somewhere to put idle memory during a spike, so it does not kill a process. A new droplet has none | 2 GB swap file, `vm.swappiness=10` | Droplet, once |
| Container memory cap | If the API ever runs away, only the API is killed and restarted by Docker; SSH, Caddy and the OS keep running | `API_MEMORY_LIMIT=1200m` | `/etc/ibd/deploy.env` |
| Node heap limit | Node collects garbage earlier and fails with a clear "heap out of memory" (then restarts) before the container cap | `NODE_OPTIONS=--max-old-space-size=768` | `/etc/ibd/backend.env` |
| Restart policy | Docker starts the API again after a crash or a droplet reboot | `--restart unless-stopped` | **Already in `deploy.sh`** |
| Log size cap | Docker's log files cannot fill the disk | 5 × 10 MB | **Already in `deploy.sh`** |
| Monitoring alert | An email before memory or disk becomes a problem | DigitalOcean monitoring agent; alerts at memory above 80 % for 5 min and disk above 80 % | DigitalOcean control panel |

## 8. Tests

- `tests/unit/google-auth-library.test.ts` (3): consent URL (client, scopes, `state`), code exchange plus the v2 userinfo
  endpoint plus user creation, and refusal of a profile without an email. With `google-oauth-state.test.ts`: 15/15.
- Full backend suite: 113 suites / 2,157 tests. Lint 0 errors (288 warnings, unchanged), formatting, typecheck, and
  `npm run build` pass. `npm audit --omit=dev`: only the known `node-cron` moderate advisories (spec 053 decision).
- The production image builds and the in-container build test passes (§3).
- **Not yet run:** `deploy.sh` and the workflow against a real droplet (syntax-checked only). At the owner's request the
  local test images were deleted on 2026-12-03; the first real run is the rehearsal (§6 step 6), and the rollback path
  should be tried once there on purpose: deploy a tag whose `backend.env` points at a wrong database port, watch it roll
  back, then fix it.
- **Not yet run:** a real Google sign-in through `google-auth-library` (needs Google; do it at cutover step 5).

## 9. Test-suite flakes found on the way

DB suites run in parallel against one test database, locally and in CI. Three tests failed now and then. That matters
more now: the deploy refuses a commit whose CI failed.

| Test | Cause | State |
|---|---|---|
| `gift-wrap.db` "charges the fee once per line" (and the other two total checks) | Spend-and-save deals are store-wide, and `basket-quote`, `basket-integrations` and `basket-deals-api` create them while gift-wrap runs, so its order sometimes got another suite's saving | **Fixed:** the totals are compared with the spend-deal saving added back, and any saving must name its spend deal |
| `token-revocation.db` "revokes old access tokens…" | Hits Jest's 5 s limit when the machine is busy (load average 5 to 6 on 8 cores); passes alone | Open: give it a longer timeout, or run DB suites with fewer workers |
| `order-cancel-restock.db` "two cancel actions at the same moment restore stock once" | Under heavy load both cancels were refused (none succeeded); passes alone | Open: check whether a serialization conflict is retried; a real admin double-click under load would get two errors |

## 10. Repeated-code audit

Measured with a block finder (8 or more identical meaningful lines, after normalising strings and spacing; tests,
generated code and type files excluded). Read-only; nothing was changed.

| Repository | Files | Meaningful lines | In repeated blocks |
|---|---|---|---|
| Backend (`src`) | 189 | 24,453 | 3,056 (12.5 %) |
| Storefront (`app`, `components`, `lib`, `hooks`, `store`, `types`) | 322 | 47,426 | 9,826 (20.7 %) |

**Backend, worth sharing (most value first):**

1. `services/email.service.ts` (2,731 lines): 17 complete HTML documents, each with its own copy of the page shell,
   header, footer and styles. One `renderEmail({ title, body })` layout would remove most of the file's repetition, and
   a style change would happen in one place. `ops-alert.service.ts` and `jobs/ops-digest.job.ts` carry two more shells.
2. `order.service.ts` and `order-shared.ts`: the order `include` and shaping are still partly copied in `order.service.ts`
   although `order-shared.ts` exports `ORDER_CREATE_INCLUDE` and `shapeCreatedOrder`.
3. `product.service.ts` and `product.service.optimized.ts`: two list and detail implementations, both in use
   (controllers use the optimized one; the category-expansion filter is copied, the comment says "kept consistent").
   Pick one.
4. Within-file repetition in `product.service.ts`, `admin.service.ts`, `campaign.service.ts`, `cart.service.ts` and the
   order, payment and shipping validators (shared Zod pieces).

**Storefront, worth sharing:** product page and quick view (`ProductDetailClient` and `QuickViewModal`: gallery,
variant picking, quantity, add to cart); the three product cards (`ProductCarouselCard`, `ProductGridCard`,
`ProductListCard`); login, register, forgot and reset password (password field, show/hide, strength, error box);
privacy and terms pages (same page frame); admin product new and edit; admin category trees (drag-and-drop and inline
edit); admin deal forms and previews. Details and order: storefront spec 057 §3.

**Recommendation:** do not refactor as part of the migration. Each item is its own small spec, done one at a time
behind the existing tests and a browser check, starting with the email layout (backend) and the product cards
(storefront), where a change today must be made 17 or 3 times.
