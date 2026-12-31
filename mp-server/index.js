import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { extname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'
import { loadConfig } from './config.js'
import { CreatorKeyStore, verifyKeyRecordAsync } from './keys.js'
import { RoomManager } from './rooms.js'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
  '.car': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
}

function logJson(severity, message, extra = {}) {
  console.log(JSON.stringify({ severity, message, ts: new Date().toISOString(), ...extra }))
}

function sendJson(res, status, obj, originHeader = '') {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  }
  if (originHeader) {
    headers['Access-Control-Allow-Origin'] = originHeader
    headers['Vary'] = 'Origin'
  }
  res.writeHead(status, headers)
  res.end(JSON.stringify(obj))
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((ok, fail) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > maxBytes) {
        req.destroy()
        fail(new Error('Body too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        ok(text ? JSON.parse(text) : {})
      } catch (e) {
        fail(e)
      }
    })
    req.on('error', fail)
  })
}

function isAllowedOrigin(origin, reqHost, allowedOrigins) {
  if (!origin) return true
  try {
    const parsed = new URL(origin)
    if (reqHost && parsed.host === reqHost) return true
    if (allowedOrigins.includes(origin)) return true
    if (allowedOrigins.includes('*')) return true
    return false
  } catch {
    return false
  }
}

function checkAdminAuth(req, adminToken) {
  if (!adminToken) return { ok: false, status: 503, error: 'Admin API disabled (MP_ADMIN_TOKEN not configured).' }
  const auth = req.headers.authorization || ''
  const prefix = 'Bearer '
  if (!auth.startsWith(prefix)) return { ok: false, status: 401, error: 'Unauthorized.' }
  const a = Buffer.from(auth.slice(prefix.length))
  const b = Buffer.from(adminToken)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, status: 403, error: 'Forbidden.' }
  return { ok: true }
}

// Simple fixed-window per-IP throttle for creator-key verification
class RateLimiter {
  constructor(limit = 15, windowMs = 60_000) {
    this.limit = limit
    this.windowMs = windowMs
    this.hits = new Map()
  }
  allow(key, now = Date.now()) {
    const rec = this.hits.get(key)
    if (!rec || now - rec.start > this.windowMs) {
      this.hits.set(key, { start: now, count: 1 })
      return true
    }
    if (rec.count >= this.limit) return false
    rec.count++
    return true
  }
  prune(now = Date.now()) {
    for (const [k, v] of this.hits) if (now - v.start > this.windowMs) this.hits.delete(k)
  }
}

export function createMultiplayerServer(overrides = {}) {
  const config = loadConfig(overrides)
  const keyStore = overrides.keyStore ?? new CreatorKeyStore({
    json: config.creatorKeysJson,
    file: config.creatorKeysFile,
    persist: overrides.persistKeys !== false,
  })
  const verifyLimiter = new RateLimiter(20, 60_000)
  const rooms = new RoomManager(config, keyStore, { verifyLimiter })
  const leaderboard = [] // In-memory Time Trial top times (persists while server process stays warm)
  const startedAt = Date.now()
  const staticRoot = config.staticDir && existsSync(config.staticDir) ? resolve(config.staticDir) : ''
  const staticPrefix = staticRoot ? staticRoot + sep : ''

  const server = createServer(async (req, res) => {
    let url
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    } catch {
      res.writeHead(400); res.end('Bad request'); return
    }
    const origin = req.headers.origin || ''
    const corsOrigin = origin && isAllowedOrigin(origin, req.headers.host, config.allowedOrigins) ? origin : ''

    if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/mp/')) {
      if (!isAllowedOrigin(origin, req.headers.host, config.allowedOrigins)) {
        res.writeHead(403); res.end(); return
      }
      res.writeHead(204, {
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '600',
      })
      res.end()
      return
    }

    if (url.pathname === '/api/health' && req.method === 'GET') {
      const s = rooms.stats()
      return sendJson(res, 200, {
        ok: true,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        keysConfigured: keyStore.count,
        ...s,
      }, corsOrigin)
    }

    if (url.pathname === '/api/mp/status' && req.method === 'GET') {
      const s = rooms.stats()
      return sendJson(res, 200, {
        online: true,
        maxPlayers: s.maxPlayers,
        activePlayers: s.players,
        publicRooms: s.publicRooms,
        snapshotHz: s.snapshotHz,
      }, corsOrigin)
    }

    if (url.pathname === '/api/mp/leaderboard' && req.method === 'GET') {
      const codesParam = String(url.searchParams.get('codes') || '').trim()
      if (codesParam) {
        const allow = new Set(codesParam.toUpperCase().split(',').map(c => c.trim()).filter(Boolean))
        const filtered = leaderboard.filter(e => e.code && allow.has(e.code))
        return sendJson(res, 200, { entries: filtered.slice(0, 20) }, corsOrigin)
      }
      return sendJson(res, 200, { entries: leaderboard.slice(0, 20) }, corsOrigin)
    }

    if (url.pathname === '/api/mp/leaderboard' && req.method === 'POST') {
      if (origin && !isAllowedOrigin(origin, req.headers.host, config.allowedOrigins)) {
        return sendJson(res, 403, { error: 'Origin rejected.' })
      }
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim()
      if (!verifyLimiter.allow(ip)) {
        return sendJson(res, 429, { error: 'Too many submissions.' }, corsOrigin)
      }
      let body
      try { body = await readJsonBody(req) } catch { return sendJson(res, 400, { error: 'Invalid request.' }, corsOrigin) }
      const sec = Number(body?.sec)
      const carId = Number(body?.carId)
      if (!Number.isFinite(sec) || sec < 120 || sec > 7200 || !Number.isInteger(carId) || carId < 0 || carId > 2) {
        return sendJson(res, 400, { error: 'Invalid run data.' }, corsOrigin)
      }
      const name = String(body?.name || 'Driver').replace(/[\x00-\x1f\x7f<>`]/g, '').trim().slice(0, 20) || 'Driver'
      const plate = String(body?.plate || 'STRADA').replace(/[^A-Z0-9 -]/gi, '').toUpperCase().trim().slice(0, 8) || 'STRADA'
      const rawCode = String(body?.code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8)
      const code = /^STR-[A-Z0-9]{4}$/.test(rawCode) ? rawCode : ''
      leaderboard.push({ name, plate, code, carId, sec: Math.round(sec * 100) / 100, ts: Date.now() })
      leaderboard.sort((a, b) => a.sec - b.sec)
      if (leaderboard.length > 100) leaderboard.length = 100
      return sendJson(res, 201, { ok: true, entries: leaderboard.slice(0, 20) }, corsOrigin)
    }

    if (url.pathname === '/api/mp/access/verify' && req.method === 'POST') {
      if (origin && !isAllowedOrigin(origin, req.headers.host, config.allowedOrigins)) {
        return sendJson(res, 403, { valid: false, error: 'Origin rejected.' })
      }
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim()
      if (!verifyLimiter.allow(ip)) {
        return sendJson(res, 429, { valid: false, error: 'Too many attempts. Wait a minute and try again.' }, corsOrigin)
      }
      let body
      try { body = await readJsonBody(req) } catch { return sendJson(res, 400, { valid: false, error: 'Invalid request.' }, corsOrigin) }
      const ok = await verifyKeyRecordAsync(body?.passcode, config.accessKeyRecord)
      if (!ok) {
        return sendJson(res, 403, { valid: false, error: 'Incorrect access password.' }, corsOrigin)
      }
      return sendJson(res, 200, { valid: true }, corsOrigin)
    }

    if (url.pathname === '/api/mp/keys/verify' && req.method === 'POST') {
      if (origin && !isAllowedOrigin(origin, req.headers.host, config.allowedOrigins)) {
        return sendJson(res, 403, { valid: false, error: 'Origin rejected.' })
      }
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim()
      if (!verifyLimiter.allow(ip)) {
        return sendJson(res, 429, { valid: false, error: 'Too many attempts. Wait a minute and try again.' }, corsOrigin)
      }
      let body
      try { body = await readJsonBody(req) } catch { return sendJson(res, 400, { valid: false, error: 'Invalid request.' }, corsOrigin) }
      const result = await keyStore.verifyAsync(body?.creatorKey, { consume: false })
      if (!result.valid) {
        const messages = {
          revoked: 'This creator key has been revoked.',
          expired: 'This creator key has expired.',
          limit: 'This creator key has reached its usage limit.',
          invalid: 'Invalid creator key.',
        }
        return sendJson(res, 403, { valid: false, reason: result.reason, error: messages[result.reason] || 'Invalid creator key.' }, corsOrigin)
      }
      return sendJson(res, 200, {
        valid: true,
        label: result.label,
        remaining: result.remaining,
        expiresAt: result.expiresAt,
      }, corsOrigin)
    }

    if (url.pathname.startsWith('/api/mp/keys/admin/') && req.method === 'POST') {
      const auth = checkAdminAuth(req, config.adminToken)
      if (!auth.ok) return sendJson(res, auth.status, { error: auth.error })
      let body
      try { body = await readJsonBody(req) } catch { return sendJson(res, 400, { error: 'Invalid JSON.' }) }
      if (url.pathname === '/api/mp/keys/admin/list') {
        return sendJson(res, 200, { keys: keyStore.list() })
      }
      if (url.pathname === '/api/mp/keys/admin/generate') {
        const issued = keyStore.generateBatch({
          count: body.count,
          labelPrefix: body.labelPrefix || 'key',
          expiresInHours: body.expiresInHours ?? null,
          maxUses: body.maxUses ?? null,
        })
        return sendJson(res, 201, { issued })
      }
      if (url.pathname === '/api/mp/keys/admin/revoke') {
        const updated = keyStore.revoke(String(body.id || ''))
        if (!updated) return sendJson(res, 404, { error: 'Key not found.' })
        return sendJson(res, 200, { key: updated })
      }
      return sendJson(res, 404, { error: 'Not found.' })
    }

    // Serve built frontend static files when STATIC_DIR exists
    if (staticRoot && (req.method === 'GET' || req.method === 'HEAD')) {
      let reqPath = '/'
      try { reqPath = decodeURIComponent(url.pathname) } catch { res.writeHead(400); res.end(); return }
      if (reqPath === '/') reqPath = '/index.html'
      const candidate = resolve(staticRoot, '.' + reqPath)
      if (!candidate.startsWith(staticPrefix) && candidate !== staticRoot) {
        res.writeHead(403); res.end(); return
      }
      let target = candidate
      if (!existsSync(target) || statSync(target).isDirectory()) {
        if (!extname(reqPath)) target = resolve(staticRoot, 'index.html')
        else { res.writeHead(404); res.end('Not found'); return }
      }
      const stat = statSync(target)
      const ext = extname(target).toLowerCase()
      const isHtml = ext === '.html'
      const isHashedAsset = reqPath.startsWith('/assets/')
      const cacheControl = isHtml
        ? 'no-cache'
        : isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=86400'
      const baseHeaders = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': cacheControl,
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      }
      const rangeHeader = req.headers.range
      if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
        const [startStr, endStr] = rangeHeader.slice(6).split('-')
        const start = startStr ? Number.parseInt(startStr, 10) : 0
        const end = endStr ? Math.min(stat.size - 1, Number.parseInt(endStr, 10)) : stat.size - 1
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= stat.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` })
          res.end()
          return
        }
        res.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1,
        })
        if (req.method === 'HEAD') { res.end(); return }
        const stream = createReadStream(target, { start, end })
        stream.on('error', () => { if (!res.destroyed) res.destroy() })
        stream.pipe(res)
        return
      }
      res.writeHead(200, { ...baseHeaders, 'Content-Length': stat.size })
      if (req.method === 'HEAD') { res.end(); return }
      const stream = createReadStream(target)
      stream.on('error', () => { if (!res.destroyed) res.destroy() })
      stream.pipe(res)
      return
    }

    sendJson(res, 404, { error: 'Not found.' }, corsOrigin)
  })

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: config.maxWsBytes,
    perMessageDeflate: false,
  })

  server.on('upgrade', (req, socket, head) => {
    let url
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    const origin = req.headers.origin || ''
    if (origin && !isAllowedOrigin(origin, req.headers.host, config.allowedOrigins)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, ws => {
      wss.emit('connection', ws, req)
    })
  })

  wss.on('connection', (ws, req) => {
    rooms.totalConnections++
    ws.isAlive = true
    ws.clientIp = String(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress || 'unknown').split(',')[0].trim()
    ws.on('pong', () => { ws.isAlive = true })
    ws.on('message', data => {
      Promise.resolve(rooms.handleMessage(ws, data.toString('utf8'))).catch(() => {})
    })
    ws.on('close', () => {
      rooms.leave(ws, { forceRemove: false })
    })
    ws.on('error', () => {
      rooms.leave(ws, { forceRemove: false })
    })
    rooms.send(ws, { t: 'hello', maxPlayers: config.maxPlayers, snapshotHz: config.snapshotHz, now: Date.now() })
  })

  const heartbeat = setInterval(() => {
    verifyLimiter.prune()
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue }
      ws.isAlive = false
      try { ws.ping() } catch {}
    }
  }, config.heartbeatMs)
  heartbeat.unref?.()

  rooms.start()

  return {
    config,
    keyStore,
    rooms,
    server,
    wss,
    async listen() {
      await new Promise((ok, fail) => {
        server.once('error', fail)
        server.listen(config.port, config.host, ok)
      })
      const addr = server.address()
      return { port: addr.port, host: addr.address, origin: `http://${addr.address === '0.0.0.0' ? '127.0.0.1' : addr.address}:${addr.port}` }
    },
    async close() {
      clearInterval(heartbeat)
      rooms.stop()
      for (const ws of wss.clients) ws.terminate()
      await new Promise(ok => wss.close(ok))
      await new Promise(ok => server.close(ok))
    },
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const app = createMultiplayerServer()
  const info = await app.listen()
  const keysSource = app.config.creatorKeysJson ? 'env:STRADA_CREATOR_KEYS_JSON' : app.config.creatorKeysFile
  logJson('INFO', 'STRADA Multiplayer server started', {
    origin: info.origin,
    wsPath: '/ws',
    maxPlayers: app.config.maxPlayers,
    snapshotHz: app.config.snapshotHz,
    keysConfigured: app.keyStore.count,
    keysSource,
    adminEnabled: Boolean(app.config.adminToken),
    staticDir: app.config.staticDir || 'disabled',
  })
  if (app.keyStore.count === 0) {
    logJson('WARNING', 'No creator keys configured; private room creation will reject all keys until STRADA_CREATOR_KEYS_JSON or STRADA_CREATOR_KEYS_FILE is set.')
  }
  let closing = false
  const shutdown = async sig => {
    if (closing) return
    closing = true
    logJson('INFO', 'Shutting down server', { signal: sig })
    const force = setTimeout(() => process.exit(0), 8000)
    force.unref?.()
    await app.close()
    clearTimeout(force)
    process.exit(0)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}
