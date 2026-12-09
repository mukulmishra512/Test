#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/auth-app}"
STATE_DIR="${APP_DIR}/state"
COMPOSE_FILE="${APP_DIR}/docker-compose.prod.yml"
ENV_FILE="${APP_DIR}/.env.prod"
NGINX_UPSTREAM_DEST="/etc/nginx/conf.d/auth-app-upstreams.conf"

if [ -z "${DOCKER_REGISTRY:-}" ] || [ -z "${IMAGE_TAG:-}" ]; then
  echo "ERROR: DOCKER_REGISTRY and IMAGE_TAG must be set."
  exit 1
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Missing production env file at $ENV_FILE"
  exit 1
fi

mkdir -p "$STATE_DIR"
cd "$APP_DIR"

# Export .env.prod variables for docker compose interpolation
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
export DOCKER_REGISTRY

CURRENT_SLOT="none"
if [ -f "${STATE_DIR}/active_slot" ]; then
  CURRENT_SLOT="$(cat "${STATE_DIR}/active_slot")"
fi

CURRENT_TAG=""
if [ -f "${STATE_DIR}/active_tag" ]; then
  CURRENT_TAG="$(cat "${STATE_DIR}/active_tag")"
fi

if [ "$CURRENT_SLOT" = "blue" ]; then
  TARGET_SLOT="green"
  BACKEND_PORT=5002
  FRONTEND_PORT=3002
  export BLUE_TAG="${CURRENT_TAG:-latest}"
  export GREEN_TAG="${IMAGE_TAG}"
else
  TARGET_SLOT="blue"
  BACKEND_PORT=5001
  FRONTEND_PORT=3001
  export BLUE_TAG="${IMAGE_TAG}"
  export GREEN_TAG="${CURRENT_TAG:-latest}"
fi

echo "Active slot: ${CURRENT_SLOT} (tag=${CURRENT_TAG:-none})"
echo "Deploying IMAGE_TAG=${IMAGE_TAG} to standby slot: ${TARGET_SLOT} (ports ${BACKEND_PORT}/${FRONTEND_PORT})"

cleanup_failed_target() {
  echo "Cleaning up failed standby slot ${TARGET_SLOT}..."
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile "$TARGET_SLOT" logs --tail=50 || true
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile "$TARGET_SLOT" stop || true
}

# 1. Pull target images (skip when using locally built images)
if [ "$DOCKER_REGISTRY" != "local" ]; then
  docker pull "${DOCKER_REGISTRY}/mern-mysql-backend:${IMAGE_TAG}"
  docker pull "${DOCKER_REGISTRY}/mern-mysql-frontend:${IMAGE_TAG}"
fi

# 2. Ensure MySQL is running and healthy first
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d mysql

# 3. Start standby blue/green slot alongside current active slot (zero downtime)
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile "$TARGET_SLOT" up -d --no-deps --force-recreate "backend-${TARGET_SLOT}" "frontend-${TARGET_SLOT}"

# 4. Health check polling on standby slot before switching traffic
echo "Waiting for standby slot ${TARGET_SLOT} health checks..."
HEALTHY=false
for attempt in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${BACKEND_PORT}/health" >/dev/null 2>&1 && \
     curl -fsS "http://127.0.0.1:${FRONTEND_PORT}/healthz" >/dev/null 2>&1; then
    HEALTHY=true
    break
  fi
  echo "Health check attempt ${attempt}/30 pending..."
  sleep 2
done

if [ "$HEALTHY" != "true" ]; then
  echo "ERROR: Standby slot ${TARGET_SLOT} failed health checks. Live slot ${CURRENT_SLOT} remains untouched."
  cleanup_failed_target
  exit 1
fi

echo "Standby slot ${TARGET_SLOT} is healthy!"

# 5. Record rollback metadata before switching Nginx upstream
echo "$CURRENT_SLOT" > "${STATE_DIR}/previous_slot"
echo "$CURRENT_TAG" > "${STATE_DIR}/previous_tag"

# 6. Atomically switch Nginx upstream and reload without dropping connections
UPSTREAM_SRC="${APP_DIR}/deploy/nginx/upstreams-${TARGET_SLOT}.inc"
sudo cp "$UPSTREAM_SRC" "$NGINX_UPSTREAM_DEST"

if ! sudo nginx -t; then
  echo "ERROR: Nginx configuration test failed! Rolling back..."
  bash "${APP_DIR}/deploy/scripts/rollback.sh"
  exit 1
fi

sudo systemctl reload nginx
sleep 1

# 7. Verify live traffic via Nginx immediately after cutover
if ! curl -fsS --retry 3 --retry-delay 1 "http://127.0.0.1/health" >/dev/null 2>&1; then
  echo "ERROR: Post-cutover Nginx health check failed! Triggering automatic rollback..."
  bash "${APP_DIR}/deploy/scripts/rollback.sh"
  exit 1
fi

echo "$TARGET_SLOT" > "${STATE_DIR}/active_slot"
echo "$IMAGE_TAG" > "${STATE_DIR}/active_tag"

# 8. Drain & stop old slot after brief grace period
if [ "$CURRENT_SLOT" = "blue" ] || [ "$CURRENT_SLOT" = "green" ]; then
  echo "Draining connections and stopping previous slot ${CURRENT_SLOT}..."
  sleep 5
  docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" --profile "$CURRENT_SLOT" stop "backend-${CURRENT_SLOT}" "frontend-${CURRENT_SLOT}" || true
fi

echo "Zero-downtime deployment complete! Active slot: ${TARGET_SLOT} (tag=${IMAGE_TAG})"
