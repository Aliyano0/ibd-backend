# 050 — Progress

| Phase | Status | Date | Notes |
|---|---|---|---|
| 1. Read-side cache on public GETs | ✅ done | 2026-11-08 | `src/utils/public-cache.ts`; product, shipping and store-settings routes wrapped; tree-view cached until the next write; `/products/:id/stock` deliberately uncached |
| 2. Write-side invalidation | ✅ done | 2026-11-08 | `clearPublicCacheOnWrite` in `app.ts`; also clears the `products:*` / `categories:*` service caches |
| 3. Non-HTTP writes | ✅ done | 2026-11-08 | Abandoned-order sweep clears the cache after its restock commits |
| 4. Tests | ✅ done | 2026-11-08 | 13 unit cases; local server check L1–L4 (see test cases) |
| 5. Phase 2: `imageCount` on variants | ✅ done | 2026-11-09 | `getVariantsByProduct` + 2 unit cases; used by frontend 047 Phase 10 |
| 6. Deploy and verify on the Space | ✅ done | 2026-11-29 | Deployed from `main` with the later releases (spec 051/052). Live API sends `X-Cache` headers and `/products/:id/variants` answers with `imageCount`; M1–M4 were covered by the release smoke checks |

## Open notes
- The cache is per process. The Space runs one instance; revisit if the API is scaled out (spec §3.4).
- `src/utils/cache.ts` starts a 5-minute `setInterval` at import that is never `unref`'d, so Jest waits for it unless run with `--forceExit`. Pre-existing; not changed here.
