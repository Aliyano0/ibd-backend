// Throwaway validator for monitoring/prometheus/alert-rules.yml (spec 043 verification).
// Confirms the file parses and that every rule carries expr, severity and investigate.
const fs = require("fs");
const yaml = require("js-yaml");

const doc = yaml.load(fs.readFileSync("monitoring/prometheus/alert-rules.yml", "utf8"));

let total = 0;
const all = [];
for (const group of doc.groups) {
  console.log(`${group.name}: ${group.rules.length}`);
  total += group.rules.length;
  for (const rule of group.rules) all.push(rule);
}
console.log(`TOTAL: ${total}`);

const check = (label, bad) => {
  console.log(`${label}: ${bad.length}${bad.length ? " -> " + bad.join(", ") : ""}`);
};

check(
  "NO EXPR",
  all.filter((r) => !r.expr).map((r) => r.alert),
);
check(
  "NO SEVERITY",
  all.filter((r) => !r.labels || !r.labels.severity).map((r) => r.alert),
);
check(
  "NO INVESTIGATE",
  all.filter((r) => !r.annotations || !r.annotations.investigate).map((r) => r.alert),
);
// The 042 O-2 concern specifically: a rule matching Cloud's *scrape job* label
// (`job="ibd-backend"`). Our own `ibd_job_*{task="..."}` label (renamed from `job`, which collided with the scrape label) is
// intentional, so it must not be conflated with the scrape label.
check(
  "LIVE SCRAPE-JOB MATCHER",
  all
    .filter((r) => typeof r.expr === "string" && r.expr.includes('job="ibd-backend"'))
    .map((r) => r.alert),
);
check(
  "UP-BASED EXPR",
  all
    .filter((r) => typeof r.expr === "string" && /(^|[^a-z_])up\{/.test(r.expr))
    .map((r) => r.alert),
);

const dupes = all.map((r) => r.alert).filter((a, i, arr) => arr.indexOf(a) !== i);
check("DUPLICATE NAMES", dupes);

// ── The workflow and the script it calls ─────────────────────────────────────────────────────
const wf = yaml.load(fs.readFileSync(".github/workflows/synthetic-checkout.yml", "utf8"));
console.log(`WORKFLOW jobs: ${Object.keys(wf.jobs ?? {}).join(", ")}`);
check(
  "WORKFLOW USES sandbox GUARD",
  JSON.stringify(wf).includes("SYNTHETIC_XPAY_MODE") ? [] : ["missing sandbox guard"],
);
console.log("SCRIPT EXISTS:", fs.existsSync("scripts/synthetic-checkout.mjs"));
