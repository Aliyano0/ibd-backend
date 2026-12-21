# 060 — Test cases: move the API to a DigitalOcean droplet

✅ pass · 🔧 failed, fixed and re-verified · ⬜ not run yet (needs the droplet)

## Replica (container `--cpus=1 --memory=2g`, no swap, 2026-12-03)

| # | Case | Result |
|---|---|---|
| DO-1 | API idles under 300 MB | ✅ 206 MB |
| DO-2 | Mixed API load, 0 errors, memory under 1 GB | ✅ 448 MB peak, 0 errors |
| DO-3 | Cache-key flood does not crash; memory falls back afterwards | ✅ 464 MB → 285 MB |
| DO-4 | 5-minute soak: memory flat (no leak) | ✅ about 330 MB minutes 2 to 5 |
| DO-5 | Oversell race and duplicate-order retries stay correct on one CPU | ✅ 5/5/0 and 1 order |
| DO-6 | Database stall: `/health/db` 503 within 3 s, query 503, recovery | ✅ 3.0 s, 20 s, immediate |
| DO-7 | Guest checkout and page sweep through the storefront | ✅ 30/30; sweep 129/135 (6 explained in spec §2) |
| DO-8 | Build (`npm ci`, `prisma generate`, `tsc`) inside 2 GB | 🔧 out of memory → passes after §3 (tsc peak 765 MB) |

## Google sign-in on `google-auth-library`

| # | Case | Result |
|---|---|---|
| GA-1 | Consent URL uses the configured client id, secret, redirect, both scopes and the state | ✅ |
| GA-2 | Callback exchanges the code, reads `oauth2/v2/userinfo`, creates the user, keeps `returnTo` | ✅ |
| GA-3 | A Google profile without an email is refused | ✅ |
| GA-4 | State cookie checks (spec 059 D-04) still pass | ✅ 12/12 |
| GA-5 | Real Google sign-in on production after cutover | ⬜ |

## Deploy pipeline

| # | Case | Result |
|---|---|---|
| DP-1 | Workflow YAML parses; `deploy.sh` passes `bash -n` | ✅ |
| DP-2 | Workflow refuses: no `deploy` typed, a branch other than main, a commit without green CI, a missing setting | ⬜ first run |
| DP-3 | First deploy on an empty droplet starts the API and the public smoke test answers 200 | ⬜ |
| DP-4 | Second deploy: the old container stops, the new one serves; requests during the switch wait instead of failing | ⬜ |
| DP-5 | Broken image (e.g. wrong database port in `backend.env`): workflow fails, previous container serves again | ⬜ |
| DP-6 | Hand rollback to an older tag (spec §5) | ⬜ |
| DP-7 | Only 3 images kept; Docker logs capped | ⬜ |
| DP-8 | Changed host key stops the deploy before upload | ⬜ |

## Safety nets (on the droplet, after `setup.sh`)

| # | Case | Result |
|---|---|---|
| SN-0 | `setup.sh` and `deploy.sh` pass `bash -n` and ShellCheck | ✅ |
| SN-1 | `swapon --show` lists a 2 GB `/swapfile`; `sysctl vm.swappiness` is 10; still there after a reboot | ⬜ |
| SN-2 | `docker inspect ibd-api --format '{{.HostConfig.Memory}}'` is 1258291200 (1200 MiB) | ⬜ |
| SN-3 | `docker kill --signal=KILL ibd-api`: the API is back within 30 s; after `sudo reboot` it starts by itself | ⬜ |
| SN-4 | `docker inspect ibd-api --format '{{.HostConfig.LogConfig}}'` shows max-size 10m, max-file 5 | ⬜ |
| SN-5 | Control panel shows the metrics graphs; a test alert email arrives (temporarily set memory above 1 %) | ⬜ |
| SN-6 | Port 5000 is not reachable from outside (`curl http://<droplet-ip>:5000` times out); 80 and 443 are | ⬜ |
| SN-7 | Password SSH login is refused; `deploy` and root key logins work | ⬜ |
| SN-8 | A deploy to a server without swap prints the swap warning | ⬜ |

## Singapore move (spec §6.3, §6.4, §12)

| # | Case | Result |
|---|---|---|
| SG-1 | `copy-db.sh` refuses a pooled address, a target outside Singapore, the development project and a wrong typed host | ✅ 2026-12-21, 5/5 refused before any database command (made-up addresses, Docker stubbed) |
| SG-2 | Rehearsal copy finishes; table list matches; time noted | ⬜ |
| SG-3 | Droplet log shows the jobs disabled while the Space is live; no customer gets an email twice | ⬜ |
| SG-4 | `api.<domain>` resolves to the droplet's own IP (not Cloudflare's) and has a valid certificate | ⬜ |
| SG-5 | API log shows real, differing customer addresses, not one proxy address | ⬜ |
| SG-6 | Cutover: the paused Space no longer answers; row counts are the same in every table | ⬜ |
| SG-7 | `prisma migrate status` on Singapore: up to date | ⬜ |
| SG-8 | After the switch the droplet runs with jobs on, and `/health/db` reports a low response time (10 ms on the Space, 2026-12-21) | ⬜ |
| SG-9 | A customer signed in before the cutover is still signed in after it; an old order opens | ⬜ |
| SG-10 | New guest order: saved in Singapore, email arrives once | ⬜ |

## Test suite

| # | Case | Result |
|---|---|---|
| TS-1 | Full backend suite, typecheck, lint, format, build | ✅ 113 suites / 2,157 tests (with the two load flakes in spec §9 passing on rerun) |
| TS-2 | `gift-wrap.db` totals independent of other suites' spend deals | 🔧 fixed; no failure in 4 full runs after the fix |
