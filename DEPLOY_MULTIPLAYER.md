# STRADA — 32-Player Multiplayer Deployment Guide (Google Cloud Run)

## Architecture Overview

STRADA's new multiplayer server (`mp-server/index.js`) serves **both** the built Three.js frontend (`dist/`) and the low-latency WebSocket backend (`/ws`) plus REST APIs (`/api/health`, `/api/mp/status`, `/api/mp/keys/verify`) from a **single same-origin container**.

- **Why single-instance MVP (`--max-instances=1 --concurrency=1000 --timeout=3600`)**:
  Cloud Run WebSocket connections remain pinned to the container instance that accepted them. Keeping `max-instances=1` guarantees all rooms, Quick Match pools, and 32-player snapshots share consistent memory with zero cross-instance split-brain.
- **Scaling beyond 1 instance**:
  If you outgrow ~1,000 concurrent players on a single container, add a Redis pub/sub adapter (e.g., Memorystore) inside `mp-server/rooms.js` and configure sticky sessions.

## Managing Creator Keys (Securely!)

Raw creator keys are **never** stored in the frontend, source code, or git. Only salted `scrypt` hashes are stored.

```bash
# List current hashed keys (local dev file is gitignored at mp-server/data/creator-keys.json)
node tools/mp-keys.mjs list

# Generate a batch of 5 new keys for friends (e.g. valid 7 days, max 10 rooms each)
node tools/mp-keys.mjs generate --count 5 --prefix friends --hours 168 --max-uses 10

# Add a custom key safely via stdin (keeps it out of source files and shell history)
echo "YOUR_SECRET_KEY" | node tools/mp-keys.mjs add-stdin --label vip-friend

# Revoke a compromised key by ID
node tools/mp-keys.mjs revoke ck_xxxxxxxxxxxx

# Export hashed JSON for Google Cloud Secret Manager
node tools/mp-keys.mjs export-env
```

## Deploying to Google Cloud Run

> Prerequisites: `gcloud` CLI authenticated (`gcloud auth login`), billing enabled on your GCP project.

1. **Create secrets in Secret Manager** (never commit them):
   ```bash
   # Upload hashed creator keys JSON
   node tools/mp-keys.mjs export-env | gcloud secrets create STRADA_CREATOR_KEYS_JSON --data-file=-

   # Generate and upload admin API bearer token
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))" | gcloud secrets create MP_ADMIN_TOKEN --data-file=-
   ```

2. **Deploy via Cloud Build**:
   ```bash
   gcloud builds submit --config cloudbuild.yaml .
   ```
   Or deploy directly from source:
   ```bash
   gcloud run deploy strada-mp \
     --source . \
     --region asia-south1 \
     --allow-unauthenticated \
     --timeout 3600 \
     --session-affinity \
     --max-instances 1 \
     --concurrency 1000 \
     --memory 1Gi \
     --cpu 1 \
     --set-env-vars MP_MAX_PLAYERS=32,MP_SNAPSHOT_HZ=15,STATIC_DIR=dist \
     --set-secrets STRADA_CREATOR_KEYS_JSON=STRADA_CREATOR_KEYS_JSON:latest,MP_ADMIN_TOKEN=MP_ADMIN_TOKEN:latest
   ```

3. **Verify deployment**:
   - `GET https://<your-service>.run.app/api/health` → `{ "ok": true, "maxPlayers": 32, ... }`
   - Open `https://<your-service>.run.app/` in two browsers → verify Solo Drive, Quick Match, and Private Room creation/joining.

## Running Locally

```bash
# Build frontend once
npm run build

# Start unified HTTP + WebSocket server (serves dist/ + /ws + /api/mp/*)
node mp-server/index.js
```
Open `http://127.0.0.1:8787/` in multiple tabs/profiles!
For hot-reload development, run `node mp-server/index.js` in terminal 1 and `npm run dev` in terminal 2 (`vite.config.js` proxies `/ws` and `/api/mp` automatically).
