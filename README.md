# MERN + MySQL Authentication App with Jenkins CI/CD, Nginx & Monitoring

Full-stack Login & Sign-Up web application built with **React (Vite)**, **Node.js + Express**, and **MySQL**, packaged with **Docker**, fronted by **Nginx** reverse proxy, monitored with **Prometheus + Grafana**, and deployed with **zero-downtime blue-green deployment & automatic rollback** via **Jenkins**.

## Architecture

- **Frontend (`frontend/`)**: React 18 SPA with Login, Sign-Up, form validation, JWT persistence, and authenticated Dashboard showing live API/MySQL health.
- **Backend (`backend/`)**: Express API (`POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`), `bcryptjs` password hashing, JWT auth, Helmet + CORS + rate limiting, health probes (`/health`, `/health/live`, `/health/ready`, `/api/health`), and Prometheus metrics (`/metrics`).
- **Database (`backend/sql/init.sql`)**: MySQL 8.4 `users` table (auto-initialized on startup and via Docker entrypoint).
- **Reverse Proxy (`deploy/nginx/`)**: Nginx routing `/api/` and `/health` to active Node.js upstream and `/` to active React static container, with rate limiting and security headers.
- **CI/CD (`Jenkinsfile` & `deploy/scripts/`)**: Checkout -> `npm ci` -> Jest & Vitest unit tests + Vite build -> Docker image build/push -> Zero-downtime Blue-Green deploy on Ubuntu -> Health checks -> Automatic rollback on failure.
- **Monitoring (`deploy/monitoring/`)**: Prometheus, Grafana, Node Exporter, and Nginx Prometheus Exporter with alert rules (`AuthBackendHighErrorRate`, `AuthBackendHighLatency`, `BothBackendSlotsDown`).

---

## Quick Start (Local Development)

### Option 1: Docker Compose (Full Stack + MySQL + Nginx)
```bash
cp .env.example .env
docker compose up --build
```
Open `http://localhost` in your browser.

### Option 2: Run Backend & Frontend Locally
1. Start MySQL and run `backend/sql/init.sql` (or let the backend auto-create the `users` table).
2. Backend:
   ```bash
   cd backend
   cp .env.example .env
   npm install
   npm test
   npm run dev
   ```
3. Frontend:
   ```bash
   cd frontend
   cp .env.example .env
   npm install
   npm test
   npm run dev
   ```
Open `http://localhost:5173`.

---

## Ubuntu Production Setup

1. Provision your Ubuntu 22.04/24.04 server (as root/sudo):
   ```bash
   sudo bash deploy/scripts/setup-ubuntu.sh
   ```
2. Start the monitoring stack on the server (optional, bound to `127.0.0.1` for SSH-tunnel access):
   ```bash
   cd /opt/auth-app/deploy/monitoring
   docker compose -f docker-compose.monitoring.yml up -d
   ```
   - Prometheus: `http://127.0.0.1:9090`
   - Grafana: `http://127.0.0.1:3030`

---

## Jenkins Pipeline Configuration

### Required Jenkins Plugins
- Pipeline, Git, Docker Pipeline, SSH Agent / Credentials Binding, JUnit, Workspace Cleanup

### Required Jenkins Credentials (`Manage Jenkins -> Credentials`)
1. `docker-registry-creds` (**Username with password**): Docker Hub or GHCR credentials.
2. `prod-ubuntu-ssh` (**SSH Username with private key**): Private key for the `deploy` user on the Ubuntu server.
3. `env-production` (and `env-staging` if used) (**Secret file**): Environment file containing production `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `JWT_SECRET`, `CORS_ORIGIN`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`.

### Jenkins Environment Variables (`Manage Jenkins -> System -> Global Properties`)
- `DOCKER_REGISTRY` (e.g. `ghcr.io/your-org` or `docker.io/youruser`)
- `PROD_HOST` (Ubuntu server IP or domain)
- `PROD_USER` (`deploy`)

### How Zero-Downtime & Automatic Rollback Work
1. `deploy.sh` checks `/opt/auth-app/state/active_slot` (`blue` on ports `5001/3001` or `green` on `5002/3002`).
2. It deploys the new release to the **inactive** slot alongside the running live slot.
3. It polls `/health` (API + MySQL ping) and `/healthz` (Frontend) up to 30 times before touching Nginx.
4. If the standby slot fails health checks, it stops the standby containers and exits non-zero — live traffic is never interrupted.
5. Once healthy, it updates `/etc/nginx/conf.d/auth-app-upstreams.conf`, validates via `nginx -t`, and reloads Nginx seamlessly (`systemctl reload nginx`).
6. If post-cutover verification or Jenkins' external smoke check fails, `rollback.sh` automatically restores the previous slot and reloads Nginx.
