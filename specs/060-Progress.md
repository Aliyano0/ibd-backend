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
| 9. Droplet setup + first deploy | §6 | ⬜ owner | | Needs the droplet, DNS and the Actions settings |
| 10. Cutover | Google redirect, webhooks, Vercel `NEXT_PUBLIC_API_URL`, watch a day | ⬜ owner | | §6 |
| 11. Retire the Space | Pause it, remove `deploy-production.yml` | ⬜ later | | After a quiet week |
| 12. `.dockerignore` review | Smaller image | ⏸ not applied | 2026-12-05 | Owner had it reverted; it would not shrink the image. Findings in spec §11 |
