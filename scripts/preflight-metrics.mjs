// Pre-flight for the Grafana Cloud connection (spec 042 §4.1, extended by 043).
//
// Boots the REAL app.ts composition — not the trimmed express() the unit tests use — so the
// middleware ordering, the /metrics mount point and the route allowlist are exercised the way they
// will be in the Space. Then asserts every series the 42 rules depend on is actually present.
//
// Run:  npm run build && node scripts/preflight-metrics.mjs
// Exits non-zero if anything a rule reads would be missing on the very first scrape.

import { createApp } from '../dist/app.js';

// A pre-flight must never itself hang, so the backstop is armed BEFORE anything that can block.
// A boot that hangs here means the app cannot serve the Space either, which is exactly the
// condition worth failing on loudly rather than waiting on.
const bail = setTimeout(() => {
  console.error('TIMEOUT: preflight did not finish in 60s — boot is hanging.');
  process.exit(2);
}, 60_000);

// Import the modules that register gauges on the process, exactly as boot does. Without this
// xpay_breaker_state is absent from the scrape — which is how the §13 bug happened.
await import('../dist/services/xpay.client.js');
await import('../dist/utils/http-metrics.middleware.js');
await import('../dist/utils/job-metrics.js');

process.env.METRICS_TOKEN = process.env.METRICS_TOKEN || 'preflight-token-not-a-real-secret';

const app = createApp();
const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const scrape = async () => {
  const res = await fetch(`${base}/metrics`, {
    headers: { authorization: `Bearer ${process.env.METRICS_TOKEN}` },
  });
  return { status: res.status, body: await res.text() };
};

const results = [];
const check = (label, ok, detail = '') => {
  results.push({ label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

// ── 1. Auth actually works over real HTTP ──────────────────────────────────────────────────────
const noToken = await fetch(`${base}/metrics`);
check('unauthenticated scrape returns 401', noToken.status === 401, `got ${noToken.status}`);

const wrongToken = await fetch(`${base}/metrics`, {
  headers: { authorization: 'Bearer wrong' },
});
check('wrong token returns 401', wrongToken.status === 401, `got ${wrongToken.status}`);

// Real traffic through the real middleware stack, so the allowlist and the in-flight gauge
// are actually exercised rather than merely imported.
try {
  await fetch(`${base}/api/v1/orders/some-order-id`);
} catch {
  /* route may be absent in this build; the middleware still runs */
}
try {
  await fetch(`${base}/api/v1/boom`);
} catch {
  /* as above */
}

// The ordering bug this guards: `express.json()` runs *after* httpMetrics, so a malformed or
// oversized body throws out of the parser and used to skip the counter entirely. A body-parser
// rejection is still a real client error and belongs in the 4xx rate.
await fetch(`${base}/api/v1/orders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{"broken": ',
});

const { status, body } = await scrape();
check('authenticated scrape returns 200', status === 200, `got ${status}`);

// A body-parser rejection must now appear as 4xx, not vanish.
check(
  'malformed-JSON rejection is counted',
  /ibd_http_requests_total\{[^}]*status_class="4xx"/.test(body),
  'no 4xx series at all',
);

// ── 2. Every series a rule reads must be present ──────────────────────────────────────────────
// A missing family is not a warning: the rule keyed on it silently never fires.
const required = [
  ['ibd-job-runs', 'ibd_job_runs_total'],
  ['ibd-job-freshness', 'ibd_job_last_success_timestamp_seconds'],
  ['ibd-http-rate', 'ibd_http_requests_total'],
  ['ibd-http-duration', 'ibd_http_request_duration_seconds_bucket'],
  ['ibd-http-inflight', 'ibd_http_requests_in_flight'],
  ['ibd-inventory-low', 'ibd_inventory_low_stock'],
  ['ibd-inventory-oos', 'ibd_inventory_out_of_stock'],
  ['ibd-funnel-start', 'ibd_checkout_started_total'],
  ['ibd-funnel-done', 'ibd_checkout_completed_total'],
  ['ibd-db-query', 'ibd_db_query_duration_seconds'],
  ['ibd-db-pool', 'ibd_db_pool_active'],
  ['ibd-synthetic', 'ibd_synthetic_checkout_success'],
  ['ibd-restart (restart rule)', 'ibd_process_start_time_seconds'],
  ['ibd-heap (heap rule)', 'ibd_nodejs_heap_size_used_bytes'],
  ['ibd-heap-limit (heap rule)', 'ibd_nodejs_heap_size_limit_bytes'],
  ['ibd-handles (leak rule)', 'ibd_nodejs_active_handles_total'],
  ['ibd-loop-lag (event loop rules)', 'ibd_nodejs_eventloop_lag_p99_seconds'],
  ['xpay-breaker (scrape-freshness guard)', 'xpay_breaker_state'],
  ['xpay-families (absent() guard)', 'xpay_webhook_received_total'],
  ['xpay-intent-create', 'xpay_intent_create_total'],
  ['xpay-pending-2h', 'xpay_pending_older_than_2h'],
  ['xpay-dead-letter', 'xpay_webhook_dead_letter_backlog'],
];
for (const [label, series] of required) {
  check(`series present: ${label}`, body.includes(series), series);
}

// ── 3. The cardinality guard actually held ─────────────────────────────────────────────────────
const distinct = [
  ...new Set([...body.matchAll(/ibd_http_requests_total\{[^}]*route="([^"]+)"/g)].map((m) => m[1])),
];
check('distinct route groups <= 11', distinct.length <= 11, `saw ${distinct.length}`);

// ── 4. No request-specific value leaked into any label ────────────────────────────────────────
const leaked = body.match(/(?:route|task|operation|path)="[^"]*some-order-id[^"]*"/);
check('no request-specific value leaked into a label', leaked === null, leaked?.[0] ?? 'none');

// The in-flight gauge must return to 0: it is incremented on the unresolved path and decremented
// on that same value, and a mismatch would drift it negative forever.
const inflight = body.match(/^ibd_http_requests_in_flight\{[^}]*\} (-?\d+(?:\.\d+)?)$/m);
check(
  'in-flight gauge is non-negative',
  inflight === null || Number(inflight[1]) >= 0,
  inflight?.[1] ?? 'no in-flight series yet',
);

const families = new Set(
  [...body.matchAll(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{| )/gm)]
    .map((m) => m[1])
    .filter((n) => n.startsWith('ibd_') || n.startsWith('xpay_')),
);
console.log(`\nFAMILIES: ${families.size}`);
console.log(`ROUTE GROUPS SEEN: ${distinct.join(', ') || '(none — no traffic yet)'}`);

// Prisma's connection pool and any timers keep the event loop alive after the server closes, so
// the explicit exit below is what makes this script terminate in a shell.
server.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('FAILED:');
  for (const f of failed) console.log(`  - ${f.label} ${f.detail}`);
}
clearTimeout(bail);
process.exit(failed.length ? 1 : 0);
