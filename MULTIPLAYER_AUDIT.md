# STRADA — Passo Sera: Technical & Multiplayer Audit

Date: 2026-12-23
Branch: `feat/multiplayer-32p` (forked from `Leonxlnx/Strada` @ `49c6e86`)

## 1. Existing Architecture

- **Frontend runtime**: Vanilla ES Modules + Three.js `0.180.0` + `qrcode-generator` `2.0.4`, bundled by Vite `7.3.8`.
- **Entry points**: `index.html` → `src/boot.js` → `src/main.js` (`Strada` class).
- **Rendering (`src/renderer.js`)**:
  - Single WebGL 2 renderer with adaptive resolution, temporal reconstruction, cached shadows, road reflection pass, and chunked 80 m road streaming (`corridor`).
  - Pooled traffic car meshes (`this.trafficPool` + `this.standby[variant]`) using lite `.car` models (`public/models/0-lite.car` … `5-lite.car`).
  - Dynamic projected headlights (`u.cars` / `u.axes`) capped at 6 nearest cars.
  - Minimap (`src/navigation.js`) draws route ribbon + all `s.nearby` dots within 564 m.
- **Physics (`src/drive.js`, `src/chassis.js`, `src/contact.js`, `src/traffic.js`)**:
  - Fixed 120 Hz local simulation (`TICK = 1/120`), up to 8 subdivisions near contact.
  - Local solo modes: Free drive (`drive`), Time trial (`trial`), Road race (`race` with 5 AI cars), plus legacy 2-seat `pair`.
- **Audio (`src/audio.js`, `src/sonic-*.js`)**:
  - Web Audio synthesizers + AudioWorklet with spatialized rival/traffic voices (`this.cues.rivals`).
- **Assets**: `public/` contains ~93.9 MB across 67 files (cars, terrain, landmarks, textures, audio, plates).
- **UI**: CSS-driven overlay menus (`src/menu.js`, `src/style.css`, `src/road-menu.css`, `src/controls.css`). No frontend framework.

## 2. Existing Multiplayer Implementation (Why It Fails)

| File | Current Design | Limitations |
| --- | --- | --- |
| `server/index.js` | Cloudflare Worker HTTP endpoint (`POST /api/drive`) | **No WebSockets**, HTTP polling every 172 ms fallback. |
| `server/drizzle/0000_private_drive.sql` | Single row table: `slot INTEGER PRIMARY KEY CHECK (slot = 1)` | **Literally only 1 room per entire deployment** and **2 seats max** (`seat 0` host, `seat 1` guest). |
| `STRADA_HOST_SHA256` env var | Single global SHA-256 host secret | Only one permanent host key; no revocation, expiration, usage limits, or batch generation. |
| `src/private-link.js` | WebRTC 1-to-1 data channel + HTTP polling | Full-mesh WebRTC cannot scale to 32 players (496 peer connections). |
| `src/duo.js` | Requires opening `#host=<token>` URL manually | Confusing host-only flow; no public Quick Match; no multi-player lobby or room list. |
| `src/road-pair.js` | Tracks a single `peer` object | Hardcoded 2-player state and host-authoritative 1v1 collision impulse relay. |
| `src/renderer.js` (`this.partners`) | Caches **one** full `Motor` instance per `carId` | **Critical bug for >2 players**: two remote players in the same car model steal the same Three.js mesh. |

## 3. Existing Tooling & Deployment

- Node.js `v24.18.0`, npm `11.16.0` installed.
- `gh` CLI and `gcloud` CLI are **not installed** in the local environment.
- Current git `origin` points to `https://github.com/Leonxlnx/Strada.git` (upstream).
- Untracked file present prior to audit: `tools/check-host-pass.mjs` (left untouched).
- Deployment targets:
  - Previously: Cloudflare Workers + D1 + Assets (static site + single-slot API).
  - Target: Google Cloud Run (single Node.js HTTP + WebSocket container serving both `dist/` and `/ws` + `/api/mp/*`).

## 4. Reuse vs. Replace

**Reuse (preserve intact):**
- Entire Three.js renderer, shaders, lighting, weather, terrain streaming, cockpit, photo mode, audio engine, and vehicle physics.
- Solo Free Drive, Time Trial, Road Race, Garage/Workshop, Settings, Controls, Route Map, Touch controls.
- Pooled lite car models (`trafficData` + `standby` pool) and minimap dot renderer.
- Existing `invite-qr.js` QR code generator for shareable private room links.
- Existing `server/index.js` & `tests/private-room.test.js` kept untouched for regression compatibility.

**Replace / Add:**
- New `mp-server/` Node.js WebSocket server (`ws`) supporting unlimited concurrent rooms, **32 players per room**, Quick Match public matchmaking, hashed multi-key creator authorization (`scrypt` + per-key salt), short readable room codes, heartbeats, reconnection, rate limiting, and optional static hosting of `dist/`.
- New `src/mp-client.js`, `src/mp-sync.js`, `src/mp-ui.js`, `src/mp.css`.
- Minimal integration hooks in `src/main.js`, `src/drive.js`, `src/traffic.js`, `src/renderer.js`, `src/navigation.js`, `src/audio.js`, `src/hud.js`, `src/menu.js`, `src/settings.js`, `index.html`.
- New `tools/mp-keys.mjs` (admin CLI to seed/generate/list/revoke/hash creator keys).
- New `tests/multiplayer.test.js` (unit/integration tests) and `tools/loadtest-32.mjs` (real 32-client concurrent WebSocket load test + latency/bandwidth/CPU metrics).
- `Dockerfile`, `.dockerignore`, `cloudbuild.yaml`, `.env.example`, and `DEPLOY_MULTIPLAYER.md`.

## 5. Risks & Mitigations for 32 Simultaneous Players

1. **Same-model mesh conflict (`this.partners`)** → Use pooled lite `Motor` instances (`standby[fleetKey]`) for all remote multiplayer players so up to 31 remote cars can share any model with independent paint, livery, steering, suspension, and brake lights.
2. **Bandwidth at 32 players** → Compact numeric array wire format at 15 Hz server-ticked snapshots (~40 KB/s downstream per player, ~1.5 KB/s upstream per player).
3. **Physics teleport/wreck storms** → Keep vehicle physics local; remote vehicles use smooth exponential interpolation + bounded extrapolation (clamped to 0.35 s) with safe ghost pass-through (no host-bottlenecked 32-way collision impulses).
4. **Cloud Run multi-instance state split** → Document clearly; configure MVP for deliberate single-instance Cloud Run with session affinity (`max-instances: 1`, `concurrency: 1000`, `timeout: 3600`), and design `RoomManager` with a clean adapter boundary for Redis pub/sub when scaling horizontally beyond one instance.
5. **Creator-key exposure** → Zero raw creator keys in frontend JS, source code, or git. Store only salted `scrypt` hashes in `STRADA_CREATOR_KEYS_JSON` (Secret Manager) or gitignored `mp-server/data/creator-keys.json`.
6. **Solo mode regression** → Zero blocking startup dependency on the multiplayer server. If `/ws` is offline, solo driving still boots and plays identically.

## 6. Hardening & Polish Completed

- **Async `scrypt` verification (`mp-server/keys.js`)**: Switched HTTP `/api/mp/keys/verify` and WebSocket room creation to non-blocking `crypto.scrypt` so key verification never stalls 32-player snapshot broadcasts (tail RTT latency dropped from `158 ms` to `66 ms` p95 in single-process load test).
- **WebSocket rate limiting (`mp-server/index.js`, `mp-server/rooms.js`)**: Applied the per-IP `RateLimiter` to both HTTP verification and WebSocket `{ t: 'create' }` attempts.
- **Multiplayer Hub & In-Room Setup (`src/mp-ui.js`, `src/menu.js`, `src/mp.css`)**:
  - Added `mpHub` quick chooser (Quick Match / Private Room / Solo Drive) from the top HUD pill.
  - Added `Start region`, `Time of day`, and `Weather` controls in Create Room and host pre-game Lobby.
  - Added `Return to lobby` button in Pause when sitting in a pre-game room lobby.
  - Fixed keyboard left/right arrow navigation across `mp-car`, `mp-sector`, `mp-sky`, and `mp-weather`.
  - Fixed disconnect/kick redirect when kicked from pre-game lobby (`mpLobby` → `mpPrivate` with warning).
- **Remote Player Nameplates (`src/hud.js`, `src/mp-ui.js`, `src/mp.css`, `src/main.js`)**: Lightweight projected DOM nameplates (`#mpTags`) for up to 12 nearest visible remote drivers within 220 m (zero cost in solo mode).
- **Icons (`src/icons.js`)**: Added `rain` weather icon for multiplayer setup rows.
