#!/usr/bin/env bash
# Pushes the checked-out commit to the Hugging Face Space and waits until the Space is running THAT commit, then
# smoke-tests the health endpoint. `git push` returning does not mean the deploy worked: the Space then builds the
# Dockerfile, and a failed build leaves the old container serving (or nothing at all). So this polls the Space's own
# state and fails on BUILD_ERROR or RUNTIME_ERROR, or when it is not running the pushed commit before the timeout.
#
# Environment: HF_TOKEN (write token), HF_SPACE (owner/name), SPACE_URL (https://<owner>-<name>.hf.space),
# GITHUB_SHA. The token is sent as an HTTP header, never put in a URL or a command line, and is masked in the log.
set -euo pipefail

: "${HF_TOKEN:?}" "${HF_SPACE:?}" "${SPACE_URL:?}" "${GITHUB_SHA:?}"
TIMEOUT_SEC="${DEPLOY_TIMEOUT_SEC:-1500}"
INTERVAL_SEC=20

auth="$(printf 'hf-deploy:%s' "$HF_TOKEN" | base64 -w0)"
echo "::add-mask::$auth"

echo "Pushing $GITHUB_SHA to https://huggingface.co/spaces/$HF_SPACE"
git -c http.extraHeader="Authorization: Basic $auth" \
  push "https://huggingface.co/spaces/$HF_SPACE" "$GITHUB_SHA:refs/heads/main"

deadline=$((SECONDS + TIMEOUT_SEC))
while :; do
  info="$(curl -fsS -m 30 -H "Authorization: Bearer $HF_TOKEN" "https://huggingface.co/api/spaces/$HF_SPACE" || true)"
  stage="$(printf '%s' "$info" | jq -r '.runtime.stage // "UNKNOWN"')"
  sha="$(printf '%s' "$info" | jq -r '.sha // ""')"
  echo "Space stage: $stage, commit: ${sha:0:12}"

  case "$stage" in
    BUILD_ERROR | RUNTIME_ERROR | CONFIG_ERROR | NO_APP_FILE)
      echo "::error::The Space reported $stage for the pushed commit"
      exit 1
      ;;
    RUNNING)
      if [ "$sha" = "$GITHUB_SHA" ]; then break; fi
      ;;
  esac

  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::The Space was not running $GITHUB_SHA after ${TIMEOUT_SEC}s (stage $stage)"
    exit 1
  fi
  sleep "$INTERVAL_SEC"
done

# Smoke test: the cheap health route only. /health/db would wake the Neon compute for no reason.
for attempt in 1 2 3 4 5 6; do
  code="$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$SPACE_URL/api/v1/health" || echo 000)"
  echo "GET /api/v1/health -> $code (attempt $attempt)"
  [ "$code" = 200 ] && { echo "Deploy verified."; exit 0; }
  sleep 10
done
echo "::error::The Space is running the new commit but /api/v1/health did not answer 200"
exit 1
