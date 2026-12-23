# STRADA — 32-Player Multiplayer Deployment & Field Test Guide

## Architecture Overview

STRADA's multiplayer server (`mp-server/index.js`) serves **both** the built Three.js frontend (`dist/`) and the low-latency WebSocket backend (`/ws`) plus REST APIs (`/api/health`, `/api/mp/status`, `/api/mp/keys/verify`, `/api/mp/keys/admin/*`) from a **single same-origin container**.

- **Why single-instance MVP (`--max-instances=1 --session-affinity --no-cpu-throttling --execution-environment=gen2 --concurrency=1000 --timeout=3600`)**:
  - Cloud Run WebSocket connections remain pinned to the container instance that accepted them.
  - Keeping `max-instances=1` guarantees all rooms, Quick Match pools, and 32-player snapshots share consistent memory with zero cross-instance split-brain.
  - `--no-cpu-throttling` keeps `setInterval` snapshot broadcasts, heartbeats, and room cleanup ticking smoothly even between HTTP requests.
  - `STRADA_CREATOR_KEYS_JSON` usage counters (`usedCount`) live in memory when loaded from Secret Manager (not persisted across container restarts). For persistent usage limits across restarts/instances, back `CreatorKeyStore` with a database or Redis.
- **Scaling beyond 1 instance**:
  If you outgrow ~1,000 concurrent players on a single container, add a Redis pub/sub adapter (e.g., Memorystore) inside `mp-server/rooms.js` and keep sticky sessions enabled.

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

### Safe Key Distribution Rules
- Send each friend their **own** unique creator key privately (DM/Signal/password manager).
- Never paste creator keys into public chats, GitHub issues, frontend code, or URLs.
- Only **room creators** need a creator key. Ordinary friends joining a room only need the 6-character room code (or `#room=CODE` invite link).
- If a key leaks, run `node tools/mp-keys.mjs revoke <id>`, re-export `STRADA_CREATOR_KEYS_JSON`, and update the Secret Manager version.

## Deploying to Google Cloud Run

> Prerequisites: `gcloud` CLI installed & authenticated (`gcloud auth login`), billing enabled on your GCP project, project selected (`gcloud config set project <PROJECT_ID>`).

1. **Enable required Google Cloud APIs**:
   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

2. **Create secrets in Secret Manager** (never commit them):
   ```bash
   # Upload hashed creator keys JSON (safe: contains salted scrypt hashes only)
   node tools/mp-keys.mjs export-env | gcloud secrets create STRADA_CREATOR_KEYS_JSON --data-file=-

   # Generate and upload admin API bearer token
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))" | gcloud secrets create MP_ADMIN_TOKEN --data-file=-
   ```
   > Note: Grant your Cloud Run runtime service account `roles/secretmanager.secretAccessor` if needed. To update keys later, use `gcloud secrets versions add STRADA_CREATOR_KEYS_JSON --data-file=-`.

3. **Option A — Simplest deploy directly from source** (auto-provisions Artifact Registry):
   ```bash
   gcloud run deploy strada-mp \
     --source . \
     --region asia-south1 \
     --execution-environment gen2 \
     --allow-unauthenticated \
     --port 8080 \
     --timeout 3600 \
     --session-affinity \
     --no-cpu-throttling \
     --max-instances 1 \
     --concurrency 1000 \
     --memory 1Gi \
     --cpu 1 \
     --set-env-vars MP_MAX_PLAYERS=32,MP_SNAPSHOT_HZ=15,STATIC_DIR=dist \
     --set-secrets STRADA_CREATOR_KEYS_JSON=STRADA_CREATOR_KEYS_JSON:latest,MP_ADMIN_TOKEN=MP_ADMIN_TOKEN:latest
   ```

   **Option B — Deploy via Cloud Build (`cloudbuild.yaml`)**:
   ```bash
   gcloud artifacts repositories create strada --repository-format=docker --location=asia-south1
   gcloud builds submit --config cloudbuild.yaml --substitutions=_REGION=asia-south1,_REPO=strada,_SERVICE=strada-mp,_TAG=v1 .
   ```

4. **Verify production deployment**:
   - `GET https://<your-service>.run.app/api/health` → `{ "ok": true, "maxPlayers": 32, "keysConfigured": 2, ... }`
   - `GET https://<your-service>.run.app/api/mp/status` → `{ "online": true, "maxPlayers": 32, ... }`
   - Check Cloud Run logs for JSON startup message: `STRADA Multiplayer server started` (confirm `keysConfigured > 0` and `adminEnabled: true`).
   - Run the full browser checklist below across separate devices/networks.

## Production Verification Checklist

1. Main game loads cleanly over HTTPS with zero console errors.
2. Solo Drive works (including when offline or if multiplayer isn't opened).
3. Top HUD pill opens the Multiplayer chooser (`Quick Match`, `Private Room`, `Solo Drive`).
4. Valid creator key unlocks **Create Room**; invalid key is rejected (`403`).
5. Friends join the private room using only the 6-character code (or `#room=CODE` link) — no creator key required.
6. All drivers appear on the shared track with smooth movement and floating nameplates.
7. **Quick Match** places players into the same public session without any key.
8. Leaving, disconnecting (brief airplane mode / tab refresh), and reconnecting work.
9. 33rd player is rejected from a full room (`code: full`) and overflowed to a second room in Quick Match.
10. WebSocket stays connected during multi-minute drives and room cleanup removes abandoned sessions.

## Progressive Real-World Multiplayer Test Plan (2 → 4 → 8 → 32 Players)

> Note: Simulated WebSocket load tests (`node tools/loadtest-32.mjs`) prove **server** throughput & bandwidth only. Real-world 32-player readiness must be confirmed with real browsers/devices across different networks.

| Stage | Setup | Record These Metrics |
| --- | --- | --- |
| **2 players** | 2 separate devices (e.g., laptop + phone on cellular) | Join time, ping (HUD pill), nameplate accuracy, car smoothness, leave/rejoin |
| **4 players** | 4 friends across ≥2 networks | Ping variance, teleport/rubber-banding events, private room code & `#room=` link sharing |
| **8 players** | 8 friends in one Private Room or Quick Match | Client FPS (desktop & mobile), Cloud Run CPU/memory chart, audio cues & minimap dots |
| **32 players** | 32 real browser clients in one room | Average/max RTT, packet drops/disconnects, client FPS with multiple visible cars, Cloud Run instance CPU/RAM (target <80% CPU, <700 MB RAM) |

For each stage, log:
- Date, commit SHA, Cloud Run revision URL
- Device/browser mix (Chrome desktop, Safari/iOS, Android)
- Peak player count, observed RTT range (ms), disconnects/reconnects
- Any visual glitches (popping, missing cars, stutter) and Cloud Run metrics screenshot

## Instructions for Friends (How to Join a Private Room)

1. Open the STRADA URL in Chrome, Edge, Firefox, or Safari.
2. Click **Multiplayer** at the top of the screen (or press `Esc` → **Private Room**).
3. Under **Join Room**, enter your driver name and the **6-character room code** shared by your host (no creator key needed). Or simply open the `#room=CODE` invite link.
4. Pick your car and wait for the host to click **Start session**.
5. If you get separated on the 24 km road, press `Esc` → **Regroup to nearest** to jump right behind the closest driver.

## Running Locally

```bash
# Build frontend once
npm run build

# Start unified HTTP + WebSocket server (serves dist/ + /ws + /api/mp/*)
npm run mp
```
Open `http://127.0.0.1:8787/` in multiple tabs/profiles.
For hot-reload development, run `npm run mp` in terminal 1 and `npm run dev` in terminal 2 (`vite.config.js` proxies `/ws` and `/api/mp` automatically).
