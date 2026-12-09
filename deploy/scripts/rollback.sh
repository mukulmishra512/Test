#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/auth-app}"
STATE_DIR="${APP_DIR}/state"
COMPOSE_FILE="${APP_DIR}/docker-compose.prod.yml"
ENV_FILE="${APP_DIR}/.env.prod"
NGINX_UPSTREAM_DEST="/etc/nginx/conf.d/auth-app-upstreams.conf"

cd "$APP_DIR"

if [ ! -f "${STATE_DIR}/previous_slot" ]; then
  echo "ERROR: No previous_slot state found. Cannot roll back automatically."
  exit 1
fi

PREV_SLOT="$(cat "${STATE_DIR}/previous_slot")"
PREV_TAG="$(cat "${STATE_DIR}/previous_tag" 2>/dev/null || echo 'latest')"
CURR_SLOT="$(cat "${STATE_DIR}/active_slot" 2>/dev/null || echo 'none')"

if [ "$PREV_SLOT" != "blue" ] && [ "$PREV_SLOT" != "green" ]; then
  echo "ERROR: Invalid previous slot '${PREV_SLOT}'. Nothing to roll back to."
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

if [ "$PREV_SLOT" = "blue" ]; then
  BACKEND_PORT=5001
  FRONTEND_PORT=3001
  export BLUE_TAG="${PREV_TAG:-latest}"
else
  BACKEND_PORT=5002
  FRONTEND_PORT=3002
  export GREEN_TAG="${PREV_TAG:-latest}"
fi

echo "=== Rolling back to slot=${PREV_SLOT} (tag=${PREV_TAG}) ==="

# Ensure previous slot containers are up
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile "$PREV_SLOT" up -d --no-deps "backend-${PREV_SLOT}" "frontend-${PREV_SLOT}"

# Wait for previous slot health
for attempt in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${BACKEND_PORT}/health" >/dev/null 2>&1 && \
     curl -fsS "http://127.0.0.1:${FRONTEND_PORT}/healthz" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

# Restore Nginx upstream
sudo cp "${APP_DIR}/deploy/nginx/upstreams-${PREV_SLOT}.inc" "$NGINX_UPSTREAM_DEST"
sudo nginx -t
sudo systemctl reload nginx
sleep 1

# Verify restored live endpoint
curl -fsS --retry 3 --retry-delay 1 "http://127.0.0.1/health" >/dev/null

echo "$PREV_SLOT" > "${STATE_DIR}/active_slot"
echo "$PREV_TAG" > "${STATE_DIR}/active_tag"

if [ "$CURR_SLOT" = "blue" ] || [ "$CURR_SLOT" = "green" ]; then
  if [ "$CURR_SLOT" != "$PREV_SLOT" ]; then
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile "$CURR_SLOT" stop "backend-${CURR_SLOT}" "frontend-${CURR_SLOT}" || true
  fi
fi

echo "=== Rollback successful! Active slot restored to ${PREV_SLOT} (tag=${PREV_TAG}) ==="
