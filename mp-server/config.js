import { resolve } from 'node:path'

function intEnv(name, fallback, min, max) {
  const raw = process.env[name]
  if (raw == null || raw === '') return fallback
  const value = Number.parseInt(raw, 10)
  if (!Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

export function loadConfig(overrides = {}) {
  const port = overrides.port ?? intEnv('PORT', 8787, 0, 65535)
  const host = overrides.host ?? (process.env.HOST || '0.0.0.0')
  const staticDir = overrides.staticDir !== undefined
    ? overrides.staticDir
    : (process.env.STATIC_DIR ?? 'dist')
  const allowedRaw = process.env.ALLOWED_ORIGINS || ''
  const allowedOrigins = overrides.allowedOrigins ?? allowedRaw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)

  return {
    port,
    host,
    staticDir: staticDir ? resolve(staticDir) : '',
    maxPlayers: overrides.maxPlayers ?? intEnv('MP_MAX_PLAYERS', 32, 2, 32),
    maxTotalPlayers: overrides.maxTotalPlayers ?? intEnv('MP_MAX_TOTAL_PLAYERS', 32, 2, 1000),
    snapshotHz: overrides.snapshotHz ?? intEnv('MP_SNAPSHOT_HZ', 15, 5, 30),
    adminToken: (overrides.adminToken ?? (process.env.MP_ADMIN_TOKEN || '')).trim(),
    accessKeyRecord: overrides.accessKeyRecord ?? {
      salt: 'e3842f3b010e23f83e4f4d0027cdf715',
      hash: '01335aee9f01941f9fc700bb3dffaeebcc9ff8868802b8847f53c3cd73e10769',
      algo: 'scrypt',
    },
    allowedOrigins,
    creatorKeysJson: (overrides.creatorKeysJson ?? (process.env.STRADA_CREATOR_KEYS_JSON || '')).trim(),
    creatorKeysFile: overrides.creatorKeysFile !== undefined
      ? overrides.creatorKeysFile
      : (process.env.STRADA_CREATOR_KEYS_FILE || resolve('mp-server/data/creator-keys.json')),
    roomIdleMs: overrides.roomIdleMs ?? intEnv('ROOM_IDLE_MS', 120_000, 10_000, 3_600_000),
    lobbyExpireMs: overrides.lobbyExpireMs ?? intEnv('LOBBY_EXPIRE_MS', 7_200_000, 60_000, 86_400_000),
    heartbeatMs: overrides.heartbeatMs ?? intEnv('HEARTBEAT_MS', 15_000, 1_000, 120_000),
    reconnectGraceMs: overrides.reconnectGraceMs ?? intEnv('RECONNECT_GRACE_MS', 45_000, 5_000, 300_000),
    matchTimeoutMs: overrides.matchTimeoutMs ?? intEnv('MATCH_TIMEOUT_MS', 20_000, 5_000, 120_000),
    maxWsBytes: 4096,
    maxFramesPerSec: 25,
    maxPrivateRooms: 200,
    maxPublicRooms: 50,
  }
}
