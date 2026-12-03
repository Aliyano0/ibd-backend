#!/usr/bin/env bash
# Spec 060: switch the API on the DigitalOcean droplet to an image the deploy workflow has just uploaded.
#
# Run by .github/workflows/deploy-droplet.yml over SSH (`ssh deploy@droplet "bash -s -- <tag>" < deploy.sh`), or by
# hand on the droplet: `bash deploy.sh <tag>` (also the way to roll back: give an older tag from `docker images`).
#
# Stop-then-start, never two APIs at once: the cron jobs (abandoned-cart emails, ops digest, XPay reconciliation) take
# no database lock, so two containers side by side could send the same email twice. Caddy holds requests while the
# API restarts (deploy/droplet/Caddyfile.example), so customers see a few slow seconds instead of errors.
# If the new image is not healthy within 2 minutes, the previous container is started again and the deploy fails.
#
# Server files (created once by setup.sh, see spec 060 §6):
#   /etc/ibd/backend.env  the API's environment (owned by the deploy user, mode 600; the docker CLI reads it)
#   /etc/ibd/deploy.env   settings for this script, e.g. API_MEMORY_LIMIT (default 1200m, spec 060 §7); the path
#                         can be changed with IBD_DEPLOY_SETTINGS, and the file may also set ENV_FILE
set -euo pipefail

TAG="${1:?usage: deploy.sh <image tag>}"
IMAGE="ibd-backend:${TAG}"
NAME="ibd-api"
PREVIOUS="ibd-api-previous"
ENV_FILE="/etc/ibd/backend.env"
SETTINGS="${IBD_DEPLOY_SETTINGS:-/etc/ibd/deploy.env}"
PORT="5000"
HEALTH_URL="http://127.0.0.1:${PORT}/api/v1/health/db"
KEEP_IMAGES=3
# Safety net 2 (spec 060 §7): the API may use at most this much memory; above it Docker kills and restarts only the
# API, never SSH, Caddy or the OS. Normal use stays under 500 MB. Set API_MEMORY_LIMIT="" in deploy.env to turn it off.
API_MEMORY_LIMIT="1200m"
# Extra `docker run` arguments, split on spaces. Empty on the droplet; used for the local rehearsal (spec 060 §8).
EXTRA_DOCKER_ARGS=""
# shellcheck disable=SC1090,SC2086
[ -r "$SETTINGS" ] && . "$SETTINGS"

fail() { echo "::error::$*" >&2; exit 1; }
# Safety net 1 (spec 060 §7): without swap, a memory spike makes the kernel kill a process, possibly SSH or Caddy.
if [ "$(swapon --noheadings 2>/dev/null | wc -l)" -eq 0 ]; then
  echo "::warning::This server has no swap. Run deploy/droplet/setup.sh (spec 060 §6) to add it."
fi
docker image inspect "$IMAGE" >/dev/null 2>&1 || fail "Image $IMAGE is not on this server. Upload it first."
[ -r "$ENV_FILE" ] || fail "$ENV_FILE is missing or not readable by $(id -un)."

run_api() {
  local limits=()
  if [ -n "$API_MEMORY_LIMIT" ]; then
    # Same value for memory and memory+swap: the API itself never swaps; the host's swap file is for everything else.
    limits=(--memory "$API_MEMORY_LIMIT" --memory-swap "$API_MEMORY_LIMIT")
  fi
  docker run -d --name "$NAME" \
    --restart unless-stopped \
    --env-file "$ENV_FILE" \
    -p "127.0.0.1:${PORT}:5000" \
    --stop-timeout 15 \
    --log-opt max-size=10m --log-opt max-file=5 \
    "${limits[@]}" \
    ${EXTRA_DOCKER_ARGS} \
    "$1" >/dev/null
}

wait_healthy() {
  local _
  for _ in $(seq 1 60); do
    if [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null)" != "true" ]; then
      return 1
    fi
    if curl -fsS -m 5 -o /dev/null "$HEALTH_URL"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

docker rm -f "$PREVIOUS" >/dev/null 2>&1 || true
previous_image=""
if docker container inspect "$NAME" >/dev/null 2>&1; then
  previous_image="$(docker inspect -f '{{.Config.Image}}' "$NAME")"
  echo "Stopping the API on ${previous_image}"
  docker stop -t 15 "$NAME" >/dev/null
  docker rename "$NAME" "$PREVIOUS"
fi

echo "Starting the API on ${IMAGE}"
run_api "$IMAGE"
if wait_healthy; then
  docker rm "$PREVIOUS" >/dev/null 2>&1 || true
  # Keep the newest images for a hand rollback; never remove the one in use.
  docker images ibd-backend --format '{{.Repository}}:{{.Tag}}' | grep -vx "$IMAGE" | tail -n +"$KEEP_IMAGES" |
    xargs -r docker rmi >/dev/null 2>&1 || true
  docker image prune -f >/dev/null
  echo "Deployed ${IMAGE}: $(curl -fsS -m 5 "$HEALTH_URL")"
  exit 0
fi

echo "::error::${IMAGE} did not become healthy. Its last log lines:" >&2
docker logs --tail 40 "$NAME" >&2 || true
docker rm -f "$NAME" >/dev/null 2>&1 || true
if [ -n "$previous_image" ]; then
  docker rename "$PREVIOUS" "$NAME"
  docker start "$NAME" >/dev/null
  if wait_healthy; then
    echo "::error::Rolled back to ${previous_image}; it is serving again." >&2
  else
    echo "::error::Rolled back to ${previous_image}, but it is not healthy either. Check the server now." >&2
  fi
fi
exit 1
