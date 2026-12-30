import { randomBytes, randomUUID } from 'node:crypto'

// Avoid visually ambiguous characters (0, O, 1, I)
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const CODE_LEN = 6
const ROUTE_LENGTH = 24000

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const finite = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi

export function normalizeRoomCode(input) {
  const raw = String(input || '').trim().split(/#room=|#join=/i).at(-1).toUpperCase().replace(/[\s-]/g, '')
  return /^[A-HJ-NP-Z2-9]{6}$/.test(raw) ? raw : ''
}

export function sanitizeName(raw, fallback = 'Driver') {
  const cleaned = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20)
  return cleaned || fallback
}

export function sanitizePlate(raw) {
  const cleaned = String(raw ?? '').replace(/[^A-Z0-9 -]/gi, '').toUpperCase().trim().slice(0, 8)
  return cleaned || 'STRADA'
}

const PRIX_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]

export function validSetup(s) {
  if (!s || typeof s !== 'object') return { sector: 0, sky: 0, weather: 0, raceMinutes: 0 }
  const raceMinutes = whole(s.raceMinutes, 0, 60) ? s.raceMinutes : 0
  return {
    sector: whole(s.sector, 0, 5) ? s.sector : 0,
    sky: whole(s.sky, 0, 2) ? s.sky : 0,
    weather: whole(s.weather, 0, 3) ? s.weather : 0,
    raceMinutes,
  }
}

export function sanitizeDesign(d) {
  if (!Array.isArray(d) || d.length !== 3) return [0, 0, 0]
  return [
    whole(d[0], 0, 3) ? d[0] : 0,
    whole(d[1], 0, 3) ? d[1] : 0,
    whole(d[2], 0, 3) ? d[2] : 0,
  ]
}

// Validate compact driving state frame from client.
// Layout: [d, l, vel, sideVel, yaw, rot, steer, pitch, roll, heave, brake, fw, rw, flags, carId, tint, life]
export function validateStateFrame(arr) {
  if (!Array.isArray(arr) || arr.length !== 17) return null
  const [d, l, vel, sideVel, yaw, rot, steer, pitch, roll, heave, brake, fw, rw, flags, carId, tint, life] = arr
  if (!finite(d, 0, ROUTE_LENGTH)) return null
  if (!finite(l, -7, 7)) return null
  if (!finite(vel, -60, 140)) return null
  if (!finite(sideVel, -90, 90)) return null
  if (!finite(yaw, -Math.PI - 0.05, Math.PI + 0.05)) return null
  if (!finite(rot, -6, 6)) return null
  if (!finite(steer, -1.5, 1.5)) return null
  if (!finite(pitch, -1, 1) || !finite(roll, -1, 1) || !finite(heave, -1, 1)) return null
  if (!finite(brake, 0, 1)) return null
  if (!finite(fw, -Math.PI - 0.05, Math.PI + 0.05) || !finite(rw, -Math.PI - 0.05, Math.PI + 0.05)) return null
  if (!whole(flags, 0, 63)) return null
  if (!whole(carId, 0, 2) || !whole(tint, 0, 7)) return null
  if (!whole(life, 0, 1e9)) return null
  const q = n => Math.round(n * 1000) / 1000
  return [
    Math.round(d * 100) / 100,
    q(l), q(vel), q(sideVel), q(yaw), q(rot), q(steer),
    q(pitch), q(roll), q(heave), q(brake), q(fw), q(rw),
    flags, carId, tint, life,
  ]
}

export class RoomManager {
  constructor(config, keyStore, { verifyLimiter = null } = {}) {
    this.config = config
    this.keyStore = keyStore
    this.verifyLimiter = verifyLimiter
    this.rooms = new Map()          // code -> Room
    this.socketToPlayer = new Map() // ws -> { room, player }
    this.playerToRoom = new Map()   // playerId -> roomCode
    this.reconnectIndex = new Map() // reconnectToken -> { code, playerId, expiresAt }
    this.timers = new Set()
    this.tickTimer = null
    this.cleanupTimer = null
    this.totalConnections = 0
    this.totalPacketsIn = 0
    this.totalPacketsOut = 0
    this.totalBytesIn = 0
    this.totalBytesOut = 0
  }

  start() {
    if (this.tickTimer) return
    const intervalMs = Math.max(33, Math.round(1000 / this.config.snapshotHz))
    this.tickTimer = setInterval(() => this.broadcastAll(), intervalMs)
    this.tickTimer.unref?.()
    this.cleanupTimer = setInterval(() => this.cleanup(), 10_000)
    this.cleanupTimer.unref?.()
  }

  stop() {
    if (this.tickTimer) { clearInterval(this.tickTimer); this.tickTimer = null }
    if (this.cleanupTimer) { clearInterval(this.cleanupTimer); this.cleanupTimer = null }
    this.rooms.clear()
    this.socketToPlayer.clear()
    this.playerToRoom.clear()
    this.reconnectIndex.clear()
  }

  generateCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = Array.from(randomBytes(CODE_LEN), b => CODE_ALPHABET[b & 31]).join('')
      if (!this.rooms.has(code)) return code
    }
    throw new Error('Could not allocate unique room code')
  }

  send(ws, msg) {
    if (!ws || ws.readyState !== 1) return false
    const raw = typeof msg === 'string' ? msg : JSON.stringify(msg)
    this.totalPacketsOut++
    this.totalBytesOut += raw.length
    try {
      ws.send(raw)
      return true
    } catch {
      return false
    }
  }

  roomInfo(room) {
    const players = []
    for (const p of room.players.values()) {
      players.push({
        id: p.id,
        slot: p.slot,
        name: p.name,
        plate: p.plate || 'STRADA',
        carId: p.carId,
        tint: p.tint,
        design: p.design,
        connected: p.connected,
        owner: p.id === room.ownerId,
        points: room.prixScores?.get(p.id) || 0,
        d: p.state ? p.state[0] : room.setup.sector * 4000,
        finished: p.state ? Boolean(p.state[13] & 4) : false,
      })
    }
    players.sort((a, b) => a.slot - b.slot)
    return {
      code: room.code,
      mode: room.mode,
      phase: room.phase,
      setup: room.setup,
      ownerId: room.ownerId,
      maxPlayers: this.config.maxPlayers,
      playerCount: room.players.size,
      createdAt: room.createdAt,
      startedAt: room.startedAt,
      raceEndsAt: room.raceEndsAt || 0,
      round: room.round || 0,
      lastResults: room.lastResults || null,
      players,
    }
  }

  broadcastRoom(room, msg, excludePlayerId = null) {
    const raw = JSON.stringify(msg)
    for (const p of room.players.values()) {
      if (!p.connected || !p.ws || p.id === excludePlayerId) continue
      this.send(p.ws, raw)
    }
  }

  broadcastRoster(room) {
    this.broadcastRoom(room, { t: 'room', room: this.roomInfo(room) })
  }

  allocateSlot(room) {
    const used = new Set()
    for (const p of room.players.values()) used.add(p.slot)
    for (let i = 0; i < this.config.maxPlayers; i++) {
      if (!used.has(i)) return i
    }
    return -1
  }

  makeRoom({ mode, setup, ownerKeyId = null }) {
    const now = Date.now()
    const code = this.generateCode()
    const room = {
      code,
      mode,
      phase: mode === 'public' ? 'driving' : 'lobby',
      setup: validSetup(setup),
      ownerId: null,
      ownerKeyId,
      createdAt: now,
      startedAt: mode === 'public' ? now : 0,
      raceEndsAt: 0,
      round: 0,
      prixScores: new Map(),
      lastResults: null,
      lastActiveAt: now,
      players: new Map(), // playerId -> Player
      dirty: false,
    }
    this.rooms.set(code, room)
    return room
  }

  makePlayer(ws, { name, plate, carId, tint, design }, slot) {
    const now = Date.now()
    const id = randomUUID()
    const reconnectToken = randomBytes(24).toString('base64url')
    return {
      id,
      slot,
      ws,
      name: sanitizeName(name, `Driver ${slot + 1}`),
      plate: sanitizePlate(plate),
      carId: whole(carId, 0, 2) ? carId : 0,
      tint: whole(tint, 0, 7) ? tint : 0,
      design: sanitizeDesign(design),
      reconnectToken,
      connected: true,
      joinedAt: now,
      lastSeenAt: now,
      disconnectedAt: 0,
      frameTimes: [],
      state: null,
      dirty: false,
    }
  }

  ensureUnbound(ws) {
    const existing = this.socketToPlayer.get(ws)
    if (existing) this.leave(ws, { silent: false, forceRemove: true })
  }

  totalPlayerCount() {
    let n = 0
    for (const r of this.rooms.values()) n += r.players.size
    return n
  }

  async createPrivateRoom(ws, msg, now = Date.now()) {
    this.ensureUnbound(ws)
    if (this.totalPlayerCount() >= this.config.maxTotalPlayers) {
      return this.send(ws, { t: 'err', code: 'full', message: `Server is at capacity (${this.config.maxTotalPlayers} players combined).` })
    }
    if (this.rooms.size >= this.config.maxPrivateRooms + this.config.maxPublicRooms) {
      return this.send(ws, { t: 'err', code: 'capacity', message: 'Server room capacity reached. Try again shortly.' })
    }
    const ip = ws.clientIp || 'local'
    if (this.verifyLimiter && !this.verifyLimiter.allow(ip, now)) {
      return this.send(ws, { t: 'err', code: 'key_rate', message: 'Too many attempts. Wait a minute and try again.' })
    }
    const check = this.keyStore.verifyAsync
      ? await this.keyStore.verifyAsync(msg.creatorKey, { consume: false, now })
      : this.keyStore.verify(msg.creatorKey, { consume: false, now })
    if (ws.readyState !== 1) return
    if (!check.valid) {
      const reasons = {
        revoked: 'This creator key has been revoked.',
        expired: 'This creator key has expired.',
        limit: 'This creator key has reached its usage limit.',
        invalid: 'Invalid creator key.',
      }
      return this.send(ws, { t: 'err', code: 'key_' + check.reason, message: reasons[check.reason] || 'Invalid creator key.' })
    }
    // Re-check and consume atomically now that async scrypt completed.
    const consumed = this.keyStore.records?.find(r => r.id === check.id)
    if (consumed) {
      if (consumed.revoked) {
        return this.send(ws, { t: 'err', code: 'key_revoked', message: 'This creator key has been revoked.' })
      }
      if (consumed.expiresAt != null && Date.now() > consumed.expiresAt) {
        return this.send(ws, { t: 'err', code: 'key_expired', message: 'This creator key has expired.' })
      }
      if (consumed.maxUses != null && consumed.usedCount >= consumed.maxUses) {
        return this.send(ws, { t: 'err', code: 'key_limit', message: 'This creator key has reached its usage limit.' })
      }
      consumed.usedCount++
      consumed.lastUsedAt = Date.now()
      this.keyStore.save?.()
      check.usedCount = consumed.usedCount
      check.remaining = consumed.maxUses == null ? null : Math.max(0, consumed.maxUses - consumed.usedCount)
    }
    this.ensureUnbound(ws)
    const room = this.makeRoom({ mode: 'private', setup: msg.setup, ownerKeyId: check.id })
    const slot = this.allocateSlot(room)
    const player = this.makePlayer(ws, msg, slot)
    room.ownerId = player.id
    room.players.set(player.id, player)
    this.socketToPlayer.set(ws, { room, player })
    this.playerToRoom.set(player.id, room.code)
    this.reconnectIndex.set(player.reconnectToken, { code: room.code, playerId: player.id, expiresAt: Date.now() + this.config.reconnectGraceMs })
    this.send(ws, {
      t: 'joined',
      playerId: player.id,
      slot: player.slot,
      reconnectToken: player.reconnectToken,
      keyInfo: { label: check.label, remaining: check.remaining, expiresAt: check.expiresAt },
      room: this.roomInfo(room),
      now: Date.now(),
    })
  }

  joinPrivateRoom(ws, msg, now = Date.now()) {
    this.ensureUnbound(ws)
    const code = normalizeRoomCode(msg.code)
    if (!code) {
      return this.send(ws, { t: 'err', code: 'bad_code', message: 'Enter a valid 6-character room code.' })
    }
    const room = this.rooms.get(code)
    if (!room || room.mode !== 'private') {
      return this.send(ws, { t: 'err', code: 'not_found', message: 'Room not found or closed.' })
    }
    if (room.players.size >= this.config.maxPlayers) {
      return this.send(ws, { t: 'err', code: 'full', message: `Room ${code} is full (${this.config.maxPlayers}/${this.config.maxPlayers}).` })
    }
    if (this.totalPlayerCount() >= this.config.maxTotalPlayers) {
      return this.send(ws, { t: 'err', code: 'full', message: `Server is at capacity (${this.config.maxTotalPlayers} players combined).` })
    }
    const slot = this.allocateSlot(room)
    if (slot < 0) {
      return this.send(ws, { t: 'err', code: 'full', message: 'Room is full.' })
    }
    const player = this.makePlayer(ws, msg, slot)
    room.players.set(player.id, player)
    room.lastActiveAt = now
    this.socketToPlayer.set(ws, { room, player })
    this.playerToRoom.set(player.id, room.code)
    this.reconnectIndex.set(player.reconnectToken, { code: room.code, playerId: player.id, expiresAt: now + this.config.reconnectGraceMs })
    this.send(ws, {
      t: 'joined',
      playerId: player.id,
      slot: player.slot,
      reconnectToken: player.reconnectToken,
      room: this.roomInfo(room),
      now,
    })
    this.broadcastRoster(room)
    if (room.phase === 'driving') this.sendInitialSnapshot(ws, room, now)
  }

  quickMatch(ws, msg, now = Date.now()) {
    this.ensureUnbound(ws)
    if (this.totalPlayerCount() >= this.config.maxTotalPlayers) {
      return this.send(ws, { t: 'err', code: 'full', message: `Server is at capacity (${this.config.maxTotalPlayers} players combined).` })
    }
    // Prefer the most populated non-full public room so players drive together!
    let target = null
    for (const room of this.rooms.values()) {
      if (room.mode !== 'public' || room.phase !== 'driving') continue
      if (room.players.size >= this.config.maxPlayers) continue
      if (!target || room.players.size > target.players.size) target = room
    }
    if (!target) {
      let publicCount = 0
      for (const r of this.rooms.values()) if (r.mode === 'public') publicCount++
      if (publicCount >= this.config.maxPublicRooms) {
        return this.send(ws, { t: 'err', code: 'capacity', message: 'All public tracks are currently full. Try again shortly.' })
      }
      target = this.makeRoom({
        mode: 'public',
        setup: { sector: 0, sky: 0, weather: 0 },
      })
    }
    const slot = this.allocateSlot(target)
    if (slot < 0) {
      return this.send(ws, { t: 'err', code: 'full', message: 'Match became full. Please search again.' })
    }
    const player = this.makePlayer(ws, msg, slot)
    target.players.set(player.id, player)
    target.lastActiveAt = now
    this.socketToPlayer.set(ws, { room: target, player })
    this.playerToRoom.set(player.id, target.code)
    this.reconnectIndex.set(player.reconnectToken, { code: target.code, playerId: player.id, expiresAt: now + this.config.reconnectGraceMs })
    this.send(ws, {
      t: 'joined',
      playerId: player.id,
      slot: player.slot,
      reconnectToken: player.reconnectToken,
      room: this.roomInfo(target),
      now,
    })
    this.broadcastRoster(target)
    this.sendInitialSnapshot(ws, target, now)
  }

  reconnect(ws, msg, now = Date.now()) {
    const token = typeof msg.reconnectToken === 'string' ? msg.reconnectToken : ''
    const entry = this.reconnectIndex.get(token)
    if (!entry || now > entry.expiresAt) {
      if (entry) this.reconnectIndex.delete(token)
      return this.send(ws, { t: 'err', code: 'reconnect_expired', message: 'Session expired. Please rejoin.' })
    }
    const room = this.rooms.get(entry.code)
    const player = room?.players.get(entry.playerId)
    if (!room || !player) {
      this.reconnectIndex.delete(token)
      return this.send(ws, { t: 'err', code: 'not_found', message: 'Room is no longer active.' })
    }
    if (player.ws && player.ws !== ws) {
      this.socketToPlayer.delete(player.ws)
      try { player.ws.close(4000, 'replaced') } catch {}
    }
    player.ws = ws
    player.connected = true
    player.disconnectedAt = 0
    player.lastSeenAt = now
    room.lastActiveAt = now
    this.socketToPlayer.set(ws, { room, player })
    this.send(ws, {
      t: 'joined',
      playerId: player.id,
      slot: player.slot,
      reconnectToken: player.reconnectToken,
      room: this.roomInfo(room),
      reconnected: true,
      now,
    })
    this.broadcastRoster(room)
    if (room.phase === 'driving') this.sendInitialSnapshot(ws, room, now)
  }

  startRoom(ws, now = Date.now()) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return this.send(ws, { t: 'err', code: 'no_room', message: 'Not in a room.' })
    const { room, player } = ctx
    if (room.mode !== 'private' || room.ownerId !== player.id) {
      return this.send(ws, { t: 'err', code: 'forbidden', message: 'Only the room owner can start the session.' })
    }
    if (room.phase === 'driving') return
    room.phase = 'driving'
    room.startedAt = now
    room.round = (room.round || 0) + 1
    room.raceEndsAt = room.setup.raceMinutes > 0 ? now + room.setup.raceMinutes * 60_000 : 0
    room.lastActiveAt = now
    this.broadcastRoom(room, { t: 'started', startedAt: now, room: this.roomInfo(room), now })
  }

  finishRace(room, now = Date.now(), { force = false, winnerName = '' } = {}) {
    if (room.phase !== 'driving' || (!room.raceEndsAt && !force)) return
    const ranked = [...room.players.values()]
      .map(p => ({ id: p.id, name: p.name, d: p.state ? p.state[0] : room.setup.sector * 4000 }))
      .sort((a, b) => b.d - a.d)
    const results = ranked.map((entry, idx) => {
      const gained = PRIX_POINTS[idx] ?? 1
      room.prixScores.set(entry.id, (room.prixScores.get(entry.id) || 0) + gained)
      return { place: idx + 1, id: entry.id, name: entry.name, gained, total: room.prixScores.get(entry.id) }
    })
    room.lastResults = { round: room.round, endedAt: now, finishedBy: winnerName || results[0]?.name || '', podium: results.slice(0, 5) }
    room.phase = 'lobby'
    room.raceEndsAt = 0
    room.lastActiveAt = now
    for (const p of room.players.values()) p.state = null
    this.broadcastRoom(room, { t: 'race_end', results: room.lastResults, room: this.roomInfo(room), now })
  }

  updateSetup(ws, msg) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (room.mode !== 'private' || room.ownerId !== player.id || room.phase !== 'lobby') return
    room.setup = validSetup(msg.setup)
    room.lastActiveAt = Date.now()
    this.broadcastRoster(room)
  }

  updateProfile(ws, msg) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (msg.name !== undefined) player.name = sanitizeName(msg.name, player.name)
    if (msg.plate !== undefined) player.plate = sanitizePlate(msg.plate)
    if (whole(msg.carId, 0, 2)) player.carId = msg.carId
    if (whole(msg.tint, 0, 7)) player.tint = msg.tint
    if (msg.design !== undefined) player.design = sanitizeDesign(msg.design)
    player.lastSeenAt = Date.now()
    this.broadcastRoster(room)
  }

  kickPlayer(ws, msg) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (room.mode !== 'private' || room.ownerId !== player.id) {
      return this.send(ws, { t: 'err', code: 'forbidden', message: 'Only the room owner can remove players.' })
    }
    const target = room.players.get(String(msg.targetId || ''))
    if (!target || target.id === player.id) return
    this.removePlayer(room, target, 'kicked')
  }

  returnToLobby(ws, now = Date.now()) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (room.mode !== 'private' || room.ownerId !== player.id) {
      return this.send(ws, { t: 'err', code: 'forbidden', message: 'Only the room owner can return the room to lobby.' })
    }
    room.phase = 'lobby'
    room.raceEndsAt = 0
    room.lastActiveAt = now
    for (const p of room.players.values()) p.state = null
    this.broadcastRoom(room, { t: 'returned_lobby', room: this.roomInfo(room), now })
  }

  closeRoom(ws) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (room.mode !== 'private' || room.ownerId !== player.id) {
      return this.send(ws, { t: 'err', code: 'forbidden', message: 'Only the room owner can close the room.' })
    }
    this.destroyRoom(room, 'Room closed by owner.')
  }

  removePlayer(room, player, reason = 'left') {
    if (player.ws) {
      this.socketToPlayer.delete(player.ws)
      if (reason === 'kicked') {
        this.send(player.ws, { t: 'kicked', message: 'You were removed by the room owner.' })
      }
    }
    room.players.delete(player.id)
    this.playerToRoom.delete(player.id)
    this.reconnectIndex.delete(player.reconnectToken)
    if (room.players.size === 0) {
      this.rooms.delete(room.code)
      return
    }
    if (room.ownerId === player.id) {
      const next = [...room.players.values()].find(p => p.connected) || room.players.values().next().value
      if (next) room.ownerId = next.id
    }
    this.broadcastRoom(room, { t: 'left', playerId: player.id, slot: player.slot, reason })
    this.broadcastRoster(room)
  }

  destroyRoom(room, message = 'Room closed.') {
    for (const p of room.players.values()) {
      if (p.ws) {
        this.send(p.ws, { t: 'closed', message })
        this.socketToPlayer.delete(p.ws)
      }
      this.playerToRoom.delete(p.id)
      this.reconnectIndex.delete(p.reconnectToken)
    }
    room.players.clear()
    this.rooms.delete(room.code)
  }

  leave(ws, { forceRemove = true } = {}) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (forceRemove) {
      this.removePlayer(room, player, 'left')
      this.send(ws, { t: 'bye' })
    } else {
      // Unexpected disconnect: keep slot briefly for graceful reconnect
      this.socketToPlayer.delete(ws)
      player.ws = null
      player.connected = false
      player.disconnectedAt = Date.now()
      this.reconnectIndex.set(player.reconnectToken, {
        code: room.code,
        playerId: player.id,
        expiresAt: player.disconnectedAt + this.config.reconnectGraceMs,
      })
      this.broadcastRoster(room)
    }
  }

  handleState(ws, msg, now = Date.now()) {
    const ctx = this.socketToPlayer.get(ws)
    if (!ctx) return
    const { room, player } = ctx
    if (room.phase !== 'driving') return
    // Per-player rate limit (rolling 1-second window)
    const cutoff = now - 1000
    while (player.frameTimes.length && player.frameTimes[0] < cutoff) player.frameTimes.shift()
    if (player.frameTimes.length >= this.config.maxFramesPerSec) return
    const validated = validateStateFrame(msg.s)
    if (!validated) return
    player.frameTimes.push(now)
    player.state = validated
    player.carId = validated[14]
    player.tint = validated[15]
    player.dirty = true
    player.lastSeenAt = now
    room.lastActiveAt = now
    room.dirty = true
    // Automatically rank everyone and return the whole private room to lobby
    // as soon as any player crosses Punta Stella during a race/session.
    if (room.mode === 'private' && (validated[13] & 4) && room.phase === 'driving') {
      this.finishRace(room, now, { force: true, winnerName: player.name })
    }
  }

  sendInitialSnapshot(ws, room, now = Date.now()) {
    const batch = []
    for (const p of room.players.values()) {
      if (!p.state) continue
      batch.push([p.slot, ...p.state])
    }
    if (batch.length) this.send(ws, { t: 'snap', ts: now, p: batch })
  }

  broadcastAll(now = Date.now()) {
    for (const room of this.rooms.values()) {
      if (room.phase === 'driving' && room.raceEndsAt && now >= room.raceEndsAt) {
        this.finishRace(room, now)
        continue
      }
      if (room.phase !== 'driving' || !room.dirty) continue
      const batch = []
      for (const p of room.players.values()) {
        if (!p.dirty || !p.state) continue
        batch.push([p.slot, ...p.state])
        p.dirty = false
      }
      room.dirty = false
      if (!batch.length) continue
      const raw = JSON.stringify({ t: 'snap', ts: now, p: batch })
      for (const p of room.players.values()) {
        if (!p.connected || !p.ws) continue
        // Backpressure guard: drop non-critical snapshot for severely stalled sockets
        // so one slow link cannot stall or bloat memory for a 32-player room.
        if (p.ws.bufferedAmount > 524_288) continue
        this.send(p.ws, raw)
      }
    }
  }

  cleanup(now = Date.now()) {
    for (const [token, entry] of this.reconnectIndex) {
      if (now > entry.expiresAt) this.reconnectIndex.delete(token)
    }
    for (const room of [...this.rooms.values()]) {
      for (const p of [...room.players.values()]) {
        if (!p.connected && p.disconnectedAt && now - p.disconnectedAt > this.config.reconnectGraceMs) {
          this.removePlayer(room, p, 'timeout')
        }
      }
      if (!this.rooms.has(room.code)) continue
      const age = now - room.createdAt
      const idle = now - room.lastActiveAt
      if (room.players.size === 0 || (room.mode === 'private' && idle > this.config.roomIdleMs && room.phase === 'driving') || age > this.config.lobbyExpireMs) {
        this.destroyRoom(room, 'Session expired.')
      }
    }
  }

  handleMessage(ws, rawText, now = Date.now()) {
    this.totalPacketsIn++
    this.totalBytesIn += rawText.length
    if (rawText.length > this.config.maxWsBytes) {
      return this.send(ws, { t: 'err', code: 'oversize', message: 'Message too large.' })
    }
    let msg
    try { msg = JSON.parse(rawText) } catch {
      return this.send(ws, { t: 'err', code: 'bad_json', message: 'Invalid JSON message.' })
    }
    if (!msg || typeof msg.t !== 'string') return
    switch (msg.t) {
      case 'ping':
        return this.send(ws, { t: 'pong', c: msg.c, ts: now })
      case 's':
        return this.handleState(ws, msg, now)
      case 'quick':
        return this.quickMatch(ws, msg, now)
      case 'create':
        return this.createPrivateRoom(ws, msg, now)
      case 'join':
        return this.joinPrivateRoom(ws, msg, now)
      case 'reconnect':
        return this.reconnect(ws, msg, now)
      case 'start':
        return this.startRoom(ws, now)
      case 'return_lobby':
        return this.returnToLobby(ws, now)
      case 'setup':
        return this.updateSetup(ws, msg)
      case 'profile':
        return this.updateProfile(ws, msg)
      case 'kick':
        return this.kickPlayer(ws, msg)
      case 'close':
        return this.closeRoom(ws)
      case 'leave':
        return this.leave(ws, { forceRemove: true })
      default:
        return this.send(ws, { t: 'err', code: 'unknown', message: 'Unknown message type.' })
    }
  }

  stats() {
    let players = 0, publicRooms = 0, privateRooms = 0, connectedPlayers = 0
    for (const r of this.rooms.values()) {
      players += r.players.size
      if (r.mode === 'public') publicRooms++
      else privateRooms++
      for (const p of r.players.values()) if (p.connected) connectedPlayers++
    }
    return {
      rooms: this.rooms.size,
      publicRooms,
      privateRooms,
      players,
      connectedPlayers,
      maxPlayers: this.config.maxPlayers,
      snapshotHz: this.config.snapshotHz,
      totalConnections: this.totalConnections,
      totalPacketsIn: this.totalPacketsIn,
      totalPacketsOut: this.totalPacketsOut,
      totalBytesIn: this.totalBytesIn,
      totalBytesOut: this.totalBytesOut,
    }
  }
}
