#!/usr/bin/env bash
set -euo pipefail

# One-time provisioning script for Ubuntu 22.04 / 24.04 production server
# Run as root or with sudo: sudo bash setup-ubuntu.sh

APP_DIR="/opt/auth-app"
DEPLOY_USER="${DEPLOY_USER:-deploy}"

echo "=== 1. Updating packages and installing Docker, Nginx, and utilities ==="
apt-get update -y
apt-get install -y ca-certificates curl gnupg lsb-release nginx ufw fail2ban

if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | tee /etc/apt/sources.list.d/docker.list >/dev/null
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

echo "=== 2. Creating deploy user and application directories ==="
if ! id -u "$DEPLOY_USER" >/dev/null 2>&1; then
  useradd -m -s /bin/bash "$DEPLOY_USER"
fi
usermod -aG docker "$DEPLOY_USER"

mkdir -p "${APP_DIR}/deploy/nginx" "${APP_DIR}/deploy/scripts" "${APP_DIR}/deploy/monitoring" "${APP_DIR}/backend/sql" "${APP_DIR}/state"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "$APP_DIR"

# Allow deploy user to validate and reload Nginx without interactive password prompt
cat >/etc/sudoers.d/deploy-nginx <<EOF
${DEPLOY_USER} ALL=(ALL) NOPASSWD: /usr/sbin/nginx -t, /bin/systemctl reload nginx, /usr/bin/cp /opt/auth-app/deploy/nginx/upstreams-*.inc /etc/nginx/conf.d/auth-app-upstreams.conf
EOF
chmod 0440 /etc/sudoers.d/deploy-nginx

echo "=== 3. Configuring initial Nginx upstream & virtual host ==="
if [ -f "${APP_DIR}/deploy/nginx/upstreams-blue.inc" ]; then
  cp "${APP_DIR}/deploy/nginx/upstreams-blue.inc" /etc/nginx/conf.d/auth-app-upstreams.conf
fi
if [ -f "${APP_DIR}/deploy/nginx/app.conf" ]; then
  cp "${APP_DIR}/deploy/nginx/app.conf" /etc/nginx/sites-available/auth-app
  ln -sf /etc/nginx/sites-available/auth-app /etc/nginx/sites-enabled/auth-app
  rm -f /etc/nginx/sites-enabled/default
  nginx -t && systemctl enable --now nginx && systemctl reload nginx
fi

echo "=== 4. Configuring UFW firewall (SSH, HTTP, HTTPS only) ==="
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "=== Ubuntu server provisioning complete ==="
