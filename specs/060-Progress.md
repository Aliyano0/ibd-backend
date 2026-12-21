# 060 — Progress: move the API to a DigitalOcean droplet

Spec: [060-digitalocean-droplet-migration.md](./060-digitalocean-droplet-migration.md) · Storefront half:
`ibd-frontend/specs/057-Progress.md`

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 1. Replica test | 1 vCPU / 2 GB container: load, flood, soak, race, DB stall, browser | ✅ done | 2026-12-03 | Peak 464 MB, no restarts (§2) |
| 2. Build on 2 GB | In-container `npm ci` + `prisma generate` + `tsc` | ✅ done | 2026-12-03 | Out of memory with `googleapis` (§3) |
| 3. Dependency fix | `googleapis` → `google-auth-library` | ✅ done | 2026-12-03 | Build fits (tsc peak 765 MB), image 1.05 GB → 816 MB, 15/15 Google tests |
| 4. Heavy-library review | Production `node_modules` | ✅ done | 2026-12-03 | Prisma CLI 190 MB kept (optional peer); Brevo SDK candidate (§4) |
| 5. Deploy pipeline | `deploy-droplet.yml`, `deploy/droplet/deploy.sh`, Caddyfile | ✅ built | 2026-12-03 | Syntax-checked; first real run on the droplet (§8) |
| 6. Test flakes | gift-wrap fixed; 2 recorded | ✅ done | 2026-12-03 | §9 |
| 7. Repeated-code audit | Both repos, read-only | ✅ done | 2026-12-03 | BE 12.5 %, FE 20.7 % (§10); refactors to be specced one by one |
| 8. Safety nets | Swap, memory cap, restart, log caps, alerts; heap limit | ✅ built | 2026-12-03 | Owner: apply all but net 3; net 3 (heap) proposed for discussion before the droplet is built (§7). `setup.sh` added, ShellCheck clean; alert policies are a control-panel step |
| 9. Droplet setup + rehearsal | §6.1 to §6.3 | ⬜ next | | Buy in **SGP1** with an SSH key; needs DNS and the Actions settings. `JOBS_ENABLED=false` until the cutover |
| 10. Cutover | Pause the Space, final database copy, Vercel address + `sin1`, checks | ⬜ | | §6.4; way back in §6.5 |
| 11. Retire the Space | Pause it, remove `deploy-production.yml` | ⬜ later | | After a quiet week |
| 12. `.dockerignore` review | Smaller image | ⏸ not applied | 2026-12-05 | Owner had it reverted; it would not shrink the image. Findings in spec §11 |
| 13. Singapore plan | Database, droplet and Vercel functions move together | ✅ planned | 2026-12-21 | Owner decision. §6 rewritten, §12 added with the copy script (syntax and refusals tested; not run against a database). Also corrected: duplicate jobs while two APIs run, Cloudflare "DNS only", SSH key at creation, `docker restart` does not reload `backend.env`, both deploy workflows share one database secret |
| 15. Singapore database | Project created by the owner, compared with production read-only | ✅ done | 2026-12-21 | Structure identical, data from about 12-19 (§12.3). Rehearsal copy is in place; final copy at the cutover |
| 14. Live storefront 402 | Vercel `DEPLOYMENT_DISABLED` seen 2026-12-21 | ⬜ owner | | Blocks the cutover (§12.5) |
