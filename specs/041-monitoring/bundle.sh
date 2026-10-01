#!/usr/bin/env bash
# Bundles everything related to spec 041 §13's monitoring work into one folder.
#
# Why a *generated* bundle instead of files simply living in one place: each file below is
# load-bearing where it is — `tsc`'s `include`, jest's roots and module mapping, Docker Compose's
# relative mounts (./prometheus/… resolves against the compose file), and roughly ten documented
# commands that name `monitoring/` and `scripts/` explicitly. Moving them would break the build and
# the docs; copying them permanently would drift within a week. So: a fresh snapshot on demand.
#
# Real secrets are excluded by construction (only the *.example twins appear below) and the script
# fails loudly if that ever stops being true.
#
#   bash specs/041-monitoring/bundle.sh                  # → specs/041-monitoring/bundle/<date>/
#   bash specs/041-monitoring/bundle.sh /tmp/handover    # → your own destination
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STAMP="$(date -u +%Y-%m-%d)"
OUT="${1:-$REPO_ROOT/specs/041-monitoring/bundle/spec-041-monitoring-$STAMP}"

FILES=(
  # environment / repo conventions
  ".env.example"
  ".gitattributes"
  # the application side (tsc compiles src/**, so these stay where they are)
  "src/utils/metrics.ts"
  "src/routes/metrics.routes.ts"
  "src/jobs/ops-digest.job.ts"
  "src/jobs/index.ts"
  "src/services/ops-alert.service.ts"
  # tools + tests
  "scripts/send-ops-digest.ts"
  "scripts/send-xpay-reconcile-report.ts"
  "tests/unit/ops-digest.test.ts"
  # the monitoring stack (the deployable unit)
  "monitoring/docker-compose.monitoring.yml"
  "monitoring/prometheus/prometheus.yml"
  "monitoring/prometheus/alert-rules.yml"
  "monitoring/alertmanager/alertmanager.yml"
  "monitoring/alertmanager/templates/ops.tmpl"
  "monitoring/grafana/dashboards/xpay-s13-overview.json"
  "monitoring/grafana/provisioning/datasources/prometheus.yml"
  "monitoring/grafana/provisioning/dashboards/dashboards.yml"
  "monitoring/scripts/point-prometheus-at-wsl.sh"
  "monitoring/scripts/test-alert.sh"
  "monitoring/secrets/metrics_token.example"
  "monitoring/secrets/smtp_password.example"
  # documentation
  "monitoring/README.md"
  "monitoring/ARCHITECTURE.md"
  "specs/041-monitoring/README.md"
  "specs/041-monitoring/ENVIRONMENT.md"
  "specs/041-monitoring/bundle.sh"
  "specs/041-xpay-payment-gateway.md"
  "DOCUMENTATION.md"
)

mkdir -p "$OUT"

copied=0
for path in "${FILES[@]}"; do
  src="$REPO_ROOT/$path"

  if [ ! -f "$src" ]; then
    echo "MISSING (skipped): $path" >&2
    continue
  fi

  mkdir -p "$OUT/$(dirname "$path")"
  cp "$src" "$OUT/$path"
  copied=$((copied + 1))
done

# Safety net: no file under a secrets/ directory may end up in the bundle unless it is a *.example.
if find "$OUT" -path '*/secrets/*' -type f ! -name '*.example' | grep -q .; then
  echo "REFUSING: a non-example secret reached the bundle:" >&2
  find "$OUT" -path '*/secrets/*' -type f ! -name '*.example' >&2
  exit 1
fi

{
  echo "spec 041 §13 — monitoring bundle"
  echo "generated : $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC)"
  echo "source    : $REPO_ROOT"
  echo "files     : $copied"
  echo "secrets   : excluded by construction — only *.example twins are copied"
  echo
  printf '%-72s %s\n' "path" "bytes"
  (cd "$OUT" && find . -type f ! -name MANIFEST.txt -printf '%p\t%s\n' | sort | \
    while IFS=$'\t' read -r file size; do printf '%-72s %s\n' "${file#./}" "$size"; done)
} > "$OUT/MANIFEST.txt"

echo "Bundled $copied files into:"
echo "  $OUT"
echo
echo "File list: $OUT/MANIFEST.txt"
echo "Note: this is a snapshot — regenerate it after any change rather than editing inside bundle/."
