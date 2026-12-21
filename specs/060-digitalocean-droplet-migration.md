# 060 — Move the API from the Hugging Face Space to a DigitalOcean droplet

**Status:** build fix, deploy pipeline and server safety nets are built and on `main`; none of it has run on a real
droplet yet. **Since 2026-12-21 the plan is Singapore:** droplet, database and Vercel functions move together (§6, §12).
Safety net 3 (Node heap limit) is still to be decided. Storefront half: `ibd-frontend/specs/057-api-host-migration.md`.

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
- §11 `.dockerignore` review (not applied).
- §12 Singapore plan: why, and how the database is copied.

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
  expect lower throughput; Ubuntu and the DigitalOcean agent use about 250 to 300 MB; the database was local, so the
  droplet and the production database must be in the **same region**: Singapore for both (§12).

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
- `deploy/droplet/setup.sh`: one-time droplet setup with the safety nets (§6, §7).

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
- It keeps the 3 newest images on the droplet. **Hand rollback:** `docker images ibd-backend` on the droplet lists the tags;
  then, from a checkout of this repository, `ssh deploy@<droplet> "bash -s -- <older tag>" < deploy/droplet/deploy.sh`
  (the script is not stored on the droplet).

**Settings** (repository → Settings → Secrets and variables → Actions):

| Kind | Name | Value |
|---|---|---|
| Variable | `DROPLET_HOST` | The droplet's IP address or host name |
| Variable | `DROPLET_USER` | `deploy` |
| Variable | `API_URL` | `https://api.<domain>` (no trailing slash) |
| Secret | `DROPLET_SSH_KEY` | Private half of a new ed25519 key used only by this workflow |
| Secret | `DROPLET_KNOWN_HOSTS` | The droplet's line from `ssh-keyscan -t ed25519 <host>`, compared by hand with the fingerprint in the droplet console |
| Secret | `PROD_DATABASE_DIRECT_URL` | Exists, with the **US** database. Change it to the Singapore project's direct address before the first droplet deploy, and from then on do not run the Space deploy (§6.3) |

## 6. One-time droplet setup and cutover

Rewritten 2026-12-21 for the Singapore plan (§12): the droplet, the database and the Vercel functions all move to
Singapore in the same cutover.

### 6.1 Buy the droplet

| Setting | Choose | Why |
|---|---|---|
| Region | **SGP1 (Singapore)** | Next to the new database (§12). A droplet cannot change region later without being rebuilt |
| Image | Ubuntu 24.04 LTS, plain | `setup.sh` installs Docker itself, so not the Docker marketplace image |
| Size | Basic, Regular CPU, 1 vCPU / 2 GB / 50 GB | Peak use was 464 MB (§2). Listed at about $12 a month on 2026-12-21; check at checkout |
| Login | **SSH key, never a password** | `setup.sh` turns password logins off. On a droplet created with a password, root has no key, so SSH would be closed to everybody (only the control panel's recovery console would be left) |
| Monitoring | Ticked | Needed for the alerts (§7, net 6) |
| Backups, volume, load balancer, managed database | Not needed | The data is in Neon; the droplet can be rebuilt with `setup.sh` and a deploy. Keep a copy of `backend.env` in a password manager |

### 6.2 Set up the droplet

1. Make an SSH key only for the workflow: `ssh-keygen -t ed25519 -f ibd-deploy -C ibd-deploy -N ""`. The private half
   becomes the `DROPLET_SSH_KEY` secret; the public half is `CI_PUBLIC_KEY` below.
2. In Cloudflare (it hosts the domain's DNS), add an `A` record `api` → the droplet's IP, set to **"DNS only" (grey
   cloud)**. With the proxy on, the API would take Cloudflare's address for the customer's, because it trusts exactly
   one proxy (`trust proxy` is 1, and that one is Caddy), and Caddy may fail to get its certificate.
3. Run the setup script once as root. It applies every safety net in §7 except the Node heap limit:

   ```sh
   scp deploy/droplet/setup.sh deploy/droplet/Caddyfile.example root@<droplet>:/root/
   ssh root@<droplet> "API_HOST=api.<domain> CI_PUBLIC_KEY='ssh-ed25519 AAAA… ibd-deploy' bash /root/setup.sh"
   ```

   It adds a 2 GB swap file; installs Docker (log files capped for every container) and Caddy from their own apt
   repositories; writes `/etc/caddy/Caddyfile` for `API_HOST`; opens only SSH, 80 and 443; creates the `deploy` user
   (docker group, which is as powerful as root and acceptable on a single-purpose server) with root's SSH keys plus
   the workflow key; turns password SSH logins off (root keeps key login); creates `/etc/ibd/backend.env` (empty,
   mode 600) and `/etc/ibd/deploy.env` (`API_MEMORY_LIMIT=1200m`); and installs the DigitalOcean metrics agent. It is
   safe to run again.

4. Fill `/etc/ibd/backend.env` with the Space's production environment, with these differences. Write values **without
   quotes**: Docker keeps quotes as part of the value.

   | Name | Value |
   |---|---|
   | `NODE_ENV`, `PORT` | `production`, `5000` |
   | `DATABASE_URL`, `DIRECT_URL` | The new Singapore project: pooled and direct |
   | `JOBS_ENABLED` | **`false` until the cutover** (§6.4 step 6) |
   | `GOOGLE_CALLBACK_URL` | `https://api.<domain>/api/v1/auth/google/callback` |

   Keep every secret the same as on the Space (JWT, CSRF, request signing, revalidation, receipt token), so customers
   stay signed in and the storefront's signed calls are accepted.
5. Add the memory and disk alerts (§7).

**Changing `backend.env` later:** `docker restart` does **not** read the file again. Recreate the container with the tag
it already runs, from a checkout of this repository:

```sh
ssh deploy@<droplet> docker ps --format '{{.Image}}'                      # ibd-backend:<tag>
ssh deploy@<droplet> "bash -s -- <tag>" < deploy/droplet/deploy.sh
```

### 6.3 Rehearsal (the Space keeps serving customers)

1. Create the Neon project and copy the database once (§12.3). Note how long it takes.
2. Add the settings in §5. **From the moment `PROD_DATABASE_DIRECT_URL` points at Singapore, do not run "Deploy
   production"** (the Space deploy): both workflows use this secret, so it would migrate the Singapore database and
   then put the new code on the US one. Hold releases until the cutover is done.
3. Run "Deploy to droplet". `https://api.<domain>/api/v1/health/db` must answer 200.
4. Check that `docker logs ibd-api` says `Scheduled jobs disabled via JOBS_ENABLED=false`. Two APIs with jobs on would
   send customers duplicate abandoned-cart emails.
5. Try the rollback (test case DP-5) and the safety nets (SN-1 to SN-8).
6. Do not place orders or test Google sign-in yet. The email settings are the real ones, and Google sign-in returns to
   the live storefront, which still talks to the Space.

### 6.4 Cutover

Choose a quiet hour. **The shop cannot take orders from step 2 until step 8**; the rehearsal shows how long to expect.

1. Google Cloud console: add `https://api.<domain>/api/v1/auth/google/callback` as an authorised redirect URI (keep the
   old one). Check that the storefront is up on Vercel (§12.5).
2. **Pause the Space.** This stops its writes and its scheduled jobs. Check that its address no longer answers.
3. Copy the database again (§12.3). This replaces the rehearsal copy.
4. Compare the row counts (§12.3). Any difference stops the cutover: unpause the Space.
5. Run `npx prisma migrate status` against Singapore: it must be up to date.
6. On the droplet set `JOBS_ENABLED=true`, recreate the container (§6.2), and check that `/health/db` answers 200.
7. Vercel: set `NEXT_PUBLIC_API_URL` to `https://api.<domain>/api/v1`, set the function region to **Singapore (`sin1`)**
   only, and **redeploy**. Both take effect only with a new deployment (storefront spec 057).
8. Check the storefront (spec 057 §2): a real guest order, one Google sign-in, the admin dashboard.
9. Update every place that calls the API from outside: the XPay and Brevo webhook URLs (`/api/v1/webhooks/...`), and the
   repository variable `SPACE_URL` used by `synthetic-checkout.yml` (and the paused Grafana scrape target, spec 051).
10. Watch for a day: memory and CPU graphs, `docker logs ibd-api`.
11. After a quiet week: retire `deploy-production.yml` (the Space deploy) in a later change. Leave the Space paused and
    the US database untouched until then.

### 6.5 Going back

| When | How |
|---|---|
| Before step 7 | Set `JOBS_ENABLED=false` on the droplet, unpause the Space. Nothing was lost: the US database did not change |
| After step 7, before any new order or account | The same, and in Vercel roll back to the previous deployment (it still has the old API address and region) |
| After new orders exist in Singapore | Going back would lose them. Fix forward, or pause the API and copy Singapore → US with the same method first |

After any of these, point `PROD_DATABASE_DIRECT_URL` back at the US database before running "Deploy production".

## 7. Server safety nets

Normal use stays under 500 MB (§2), so these are insurance, not a fix: a rare spike or a future bug should cost a few
seconds of one API restart, never a server that has to be rebooted by hand. Owner decision 2026-12-03: **apply nets 1,
2, 4, 5 and 6; keep net 3 as a proposal to discuss before the droplet is built.**

| # | Net | What it does | Setting | State |
|---|---|---|---|---|
| 1 | Swap file | Gives the kernel somewhere to put idle memory during a spike, so it does not kill a process (possibly SSH or Caddy). A new droplet has none | 2 GB `/swapfile`, `vm.swappiness=10` | ✅ `setup.sh` step 1; `deploy.sh` warns on every deploy if a server has no swap |
| 2 | Container memory cap | If the API ever runs away, only the API is killed, and Docker restarts it in seconds; SSH, Caddy and the OS keep running. The API itself never swaps (memory and memory+swap are the same value) | `API_MEMORY_LIMIT=1200m` | ✅ default in `deploy.sh`, written to `/etc/ibd/deploy.env` by `setup.sh`; `API_MEMORY_LIMIT=""` turns it off |
| 3 | Node heap limit | Node collects garbage earlier and fails with a clear "heap out of memory" before the container cap | `NODE_OPTIONS=--max-old-space-size=768` in `/etc/ibd/backend.env` | **Proposed, to discuss before the droplet is built.** Not set anywhere |
| 4 | Restart policy | Docker starts the API again after a crash, an out-of-memory kill or a droplet reboot | `--restart unless-stopped` | ✅ `deploy.sh` |
| 5 | Log size cap | Log files cannot fill the 50 GB disk | 5 × 10 MB per container | ✅ `deploy.sh`, and Docker's default for every container (`setup.sh` step 2); Caddy's access log rolls at 5 × 20 MB |
| 6 | Alerts | An email before memory or disk becomes a problem | Memory above 80 % for 5 min; disk above 80 % for 5 min; CPU above 90 % for 15 min | ✅ metrics agent in `setup.sh` step 7. **The alert policies are set by hand**: control panel → Monitoring → Create alert policy → choose the droplet and the email address |

**Net 3, for discussion.** Inside the 1,200 MB container cap, Node 24 already picks a heap limit of **696 MB** by itself
(measured 2026-12-03; 1,120 MB inside 2 GB), and the whole process peaked at 464 MB under load. A fixed 768 MB:

- **For:** the number is explicit and visible in one place, rather than depending on Node's internal rule, which can
  change with a Node upgrade. It would raise the limit slightly (696 → 768 MB).
- **Against:** it is a second number to keep in step with `API_MEMORY_LIMIT`. If someone raises the cap and forgets the
  heap, the heap limit wins, and the API could crash with memory still free.
- **Question to settle before building:** leave it to Node (recommended for now; revisit if monitoring ever shows heap
  growth), or pin 768 MB and change both numbers together from then on.

## 8. Tests

- `tests/unit/google-auth-library.test.ts` (3): consent URL (client, scopes, `state`), code exchange plus the v2 userinfo
  endpoint plus user creation, and refusal of a profile without an email. With `google-oauth-state.test.ts`: 15/15.
- Full backend suite: 113 suites / 2,157 tests. Lint 0 errors (288 warnings, unchanged), formatting, typecheck, and
  `npm run build` pass. `npm audit --omit=dev`: only the known `node-cron` moderate advisories (spec 053 decision).
- The production image builds and the in-container build test passes (§3).
- `setup.sh` and `deploy.sh` pass `bash -n` and ShellCheck (warnings and above).
- **Not yet run:** `setup.sh`, `deploy.sh` and the workflow on a real droplet. At the owner's request the
  local test images were deleted on 2026-12-03; the first real run is the rehearsal (§6.3), and the rollback path
  should be tried once there on purpose: deploy a tag whose `backend.env` points at a wrong database port, watch it roll
  back, then fix it.
- **Not yet run:** a real Google sign-in through `google-auth-library` (needs Google; do it at cutover step 8, §6.4).

## 9. Test-suite flakes found on the way

DB suites run in parallel against one test database, locally and in CI. Three tests failed now and then. That matters
more now: the deploy refuses a commit whose CI failed.

| Test | Cause | State |
|---|---|---|
| `gift-wrap.db` "charges the fee once per line" (and the other two total checks) | Spend-and-save deals are store-wide, and `basket-quote`, `basket-integrations` and `basket-deals-api` create them while gift-wrap runs, so its order sometimes got another suite's saving | **Fixed:** the totals are compared with the spend-deal saving added back, and any saving must name its spend deal |
| `token-revocation.db` "revokes old access tokens…" | Hits Jest's 5 s limit when the machine is busy (load average 5 to 6 on 8 cores); passes alone | **Fixed 2026-12-05:** 60 s limit for the suite (spec 058) |
| `order-cancel-restock.db` "two cancel actions at the same moment restore stock once" | Under heavy load both cancels were refused (none succeeded); passes alone | **Fixed 2026-12-05:** a test fault. It looked up "the newest order", and a backwards clock step picked an older, cancelled one (spec 058) |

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

**Planned (2026-12-03):** backend steps in [061-shared-code-refactor.md](./061-shared-code-refactor.md), the email
templates in [062-email-sending-rework.md](./062-email-sending-rework.md), storefront steps in
`ibd-frontend/specs/058-shared-code-refactor.md`.

**Recommendation:** do not refactor as part of the migration. Each item is its own small spec, done one at a time
behind the existing tests and a browser check, starting with the email layout (backend) and the product cards
(storefront), where a change today must be made 17 or 3 times.

## 11. `.dockerignore`: measured, not applied (2026-12-05)

The owner asked for non-production files to be left out to make the image smaller, then had the change **reverted**.
`.dockerignore` is unchanged; this is the record for later.

**It cannot make the image smaller.** `.dockerignore` limits what is sent to the build. The final stage copies only
`dist`, `node_modules`, `package*.json` and `prisma`, so nothing excluded here was in the image.

Measured with local builds of the same commit, with and without the additions below:

| | Now | With the additions |
|---|---|---|
| Files sent to the build | 621, 7.5 MB | 244, 2.6 MB |
| Final image | 785 MB | 785 MB |

`dist`, `prisma` and the package files were identical in content in both images, and `node_modules` had the same files.

**What the current file misses:**
- It lists `spec`, but the folder is `specs`, so the specs, tests, root documents and, in local builds, untracked
  documents are sent to the build. They stay out of the final image.
- Only `.env`, `.env.local` and `.env.*.local` are listed; another name such as `.env.production` would be sent.
  `.env.*` covers them.
- The line "monitoring/ is gitignored (see .gitignore)." lacks its `#`.

**Additions tried** (a `*` pattern matches the top folder only):

```
.env.*
*.md
spec
specs
tests
jest.config.cjs
test-load.js
test-index-performance.js
.claude
.github
.editorconfig
.gitattributes
.gitleaks.toml
.nvmrc
.prettierrc
eslint.config.mjs
create-admin.ts
generate-token.ts
make-admin.ts
unlock-admin.ts
update-user-role.ts
verify-user.ts
product-category-mappings.*
email-previews
public
Dockerfile
.dockerignore
docker-compose.yml
docker-*.sh
deploy
```

The same file is used by the droplet workflow and the Hugging Face Space.

**Where the size is** (needs `Dockerfile` or dependency changes, not looked into further): `node_modules` is 424 MB of
the 785 MB, the largest being `@prisma` 167 MB, `prisma` 41 MB, `effect` 34 MB, `@electric-sql` 26 MB and
`typescript` 24 MB. `dist` is 5 MB, of which about 3.4 MB is source maps and type files. This matters here because each
deploy uploads the image to the droplet (§5).

## 12. Singapore plan (2026-12-21)

**Decision (owner, 2026-12-21):** move the production database to Singapore together with the API. This replaces the
earlier advice to put the droplet near the US database.

### 12.1 Why

One network round trip (TCP connect, best of 4) from a connection in Pakistan, 2026-12-21:

| AWS region | Time |
|---|---|
| **Singapore (`ap-southeast-1`)** | **77 ms** |
| Mumbai (`ap-south-1`) | 90 ms. Not in Neon's region list |
| Frankfurt (`eu-central-1`) | 121 ms |
| N. Virginia (`us-east-1`), production today | 187 ms |

One connection on one day, so a guide and not a promise. Pages served from Vercel's cache gain little; uncached pages,
cart, checkout and admin gain most.

### 12.2 All three parts move together

| Part | Today | After |
|---|---|---|
| Database (Neon) | `us-east-1` | New project in `ap-southeast-1` |
| API | Hugging Face Space, US | Droplet in SGP1 |
| Storefront functions (Vercel) | `iad1`, US East (spec 050; no region is set in the repository) | `sin1` |

A page makes several API calls and each call several queries, so distance between these parts costs far more than
distance to the customer. The shop ran split like that until 2026-07-14 (API in the US, database in Singapore): about
250 ms a query, against about 20 ms once both were in one region (`DOCUMENTATION.md`, "Database Migration").

### 12.3 Copying the database

- **Create a new Neon project** in Singapore with the same major Postgres version as production (`SHOW server_version;`).
  A Neon project cannot change region. **Do not reuse the existing Singapore project: it is the development database.**
- The source is the US project the Space uses **now**. Production has moved between two US projects, so read the host from
  the Space's `DATABASE_URL`; do not trust a label in a local `.env`.
- **Singapore project created by the owner and checked read-only on 2026-12-21** (`ep-sweet-dust`, against the US production
  `ep-raspy-hill`): both Postgres 18.7, 44 tables, and columns, indexes, constraints, enums and migration history are
  identical. The data is a copy from about 2026-12-19: 35 of 44 tables have identical content, and 9 are behind (among them
  one product and one address). Good for the rehearsal; the final copy at the cutover is still needed.
  Later that day, at the owner's request, the differing rows were brought over: **44 of 44 tables were then identical** in
  count and content. Production keeps changing, so the final copy at the cutover is still needed. Copy with `pg_dump`, not
  through JSON: a JSON `null` (`draft_orders.kits`) would become an SQL `NULL`.
- The database is 12 MB (`pg_database_size`) and the migrations use no extensions, functions or triggers, so `pg_dump` and
  `pg_restore` are enough. Users, sessions, orders and the migration history all come along. Images stay on Cloudinary.
- Run it on the droplet as `deploy`, so the data goes nowhere else. Use the **direct** (not `-pooler`) addresses.

The restore **empties the target first**, so the script refuses a target that is not in Singapore, a source that is not
in the US, and the development project.

```sh
# copy-db.sh: bash copy-db.sh <Postgres major version>
set -euo pipefail
PG="postgres:${1:?Postgres major version, e.g. 18}"
umask 077
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
read -rsp 'US direct URL (source): ' SRC; echo
read -rsp 'Singapore direct URL (target, WILL BE EMPTIED): ' DST; echo
export SRC DST
case "$SRC$DST" in *-pooler*) echo "Use the direct addresses, not -pooler."; exit 1 ;; esac
case "$SRC" in *.us-east-1.aws.neon.tech*) ;; *) echo "The source is not the US database."; exit 1 ;; esac
case "$DST" in *ep-autumn-smoke*) echo "The target is the DEVELOPMENT database."; exit 1 ;; esac
case "$DST" in *.ap-southeast-1.aws.neon.tech*) ;; *) echo "The target is not in Singapore."; exit 1 ;; esac
host="${DST#*@}"; host="${host%%/*}"
read -rp "Type the target host to empty it (${host}): " answer
[ "$answer" = "$host" ] || { echo "Stopped."; exit 1; }

pg() { docker run --rm -i -e SRC -e DST -v "$WORK:/w" "$PG" sh -euc "$1"; }
pg 'pg_dump -Fc --no-owner --no-acl --schema=public -d "$SRC" -f /w/ibd.dump'
pg 'psql -v ON_ERROR_STOP=1 -qd "$DST" -c "DROP SCHEMA IF EXISTS public CASCADE"'
pg 'pg_restore --no-owner --no-acl --exit-on-error -d "$DST" /w/ibd.dump'
pg 'psql -v ON_ERROR_STOP=1 -qd "$DST" -c "ANALYZE"'

cat > "$WORK/counts.sql" <<'SQL'
SELECT relname, (xpath('/row/c/text()',
  query_to_xml(format('SELECT count(*) AS c FROM public.%I', relname), false, true, '')))[1]::text
FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 1;
SQL
pg 'psql -v ON_ERROR_STOP=1 -Atd "$SRC" -f /w/counts.sql > /w/us.txt'
pg 'psql -v ON_ERROR_STOP=1 -Atd "$DST" -f /w/counts.sql > /w/sg.txt'
diff "$WORK/us.txt" "$WORK/sg.txt" && echo "Same rows in all $(wc -l < "$WORK/sg.txt") tables."
```

**Not run against a database yet:** only its syntax and its refusals were tested (SG-1). The rehearsal (§6.3) is its first run. During the rehearsal the Space
is still writing, so small count differences (sessions, carts) are expected; at the cutover there must be none.

### 12.4 Afterwards

- Update the labels in the local `.env` files, so nobody takes the US database for production. Production and
  development will then **both** be in Singapore: check the endpoint name (`ep-…`), not only the region, before any
  Prisma command.
- Set Neon's compute and restore-window settings on the new project to match the old one; they do not come with the data.
- Keep the US project for at least the quiet week (§6.4 step 11). It costs nothing while no one queries it, apart from
  storage.

### 12.5 Open before the cutover

- [ ] **The live storefront is off:** on 2026-12-21 `iqbalbookdepot.com` answered 402 `DEPLOYMENT_DISABLED` from Vercel on
      every page tried, while the API and its database were healthy. Cause (owner): the Hobby plan's 4 hours of
      Active CPU are used up. The owner plans a Vercel account on the client's email; Hobby is for non-commercial use only,
      so that team should be on Pro, with the project transferred to it (this keeps its variables, domains and region).
- [ ] Node heap limit: leave it to Node (recommended) or pin 768 MB (§7, net 3).

## 13. Option: storefront on the same droplet (measured 2026-12-21, not decided)

One container with the storefront, the API and Caddy, limited to 1,740 MB of memory without swap (what a 2 GB droplet has
free after its system, estimated). Database outside it, scheduled jobs off, real product pictures from Cloudinary.

| | 1 CPU | 2 CPUs |
|---|---|---|
| Highest memory | 905 MB | 1,149 MB (level in a second round) |
| Out-of-memory kills, failed requests | 0, 0 | 0, 0 |
| 20 shoppers, cached pages (median) | 114 ms | 50 ms |
| The same mixed load with searches, admin saves and new pictures (median page) | 2,653 ms | 478 ms |

- 2 GB of memory is enough; the second CPU is what matters. The site must be built in CI, not on the droplet.
- **New pictures are the weak point:** resizing one costs 706 ms of processor time as AVIF and 110 ms as WebP (38 KB and
  74 KB). Before a move: WebP only, or let Cloudinary resize.
- Caddy must remove `x-vercel-forwarded-for` from visitors' requests: `lib/internal-signing.ts` trusts it first.
- A laptop processor is not a droplet's shared one: compare the numbers with each other, not with production.
