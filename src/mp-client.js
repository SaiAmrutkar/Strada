// WebSocket multiplayer client for STRADA (up to 32 simultaneous players).
// Uses same-origin /ws by default, or VITE_MP_URL when configured.

const RECONNECT_STORE = 'strada-mp-reconnect-v1'
const NAME_STORE = 'strada-mp-name-v1'

export function normalizeRoomCode(input) {
  const raw = String(input || '').trim().split(/#room=|#join=/i).at(-1).toUpperCase().replace(/[\s-]/g, '')
  return /^[A-HJ-NP-Z2-9]{6}$/.test(raw) ? raw : ''
}

export function formatRoomCode(code) {
  const c = normalizeRoomCode(code)
  return c ? `${c.slice(0, 3)} ${c.slice(3)}` : String(code || '')
}

export function arrivalRoom(hash) {
  const p = new URLSearchParams(String(hash || '').replace(/^#/, ''))
  return normalizeRoomCode(p.get('room') || p.get('join') || '')
}

export function savedPlayerName() {
  try {
    const v = localStorage.getItem(NAME_STORE)
    return v ? String(v).slice(0, 20) : ''
  } catch {
    return ''
  }
}

export function savePlayerName(name) {
  const clean = String(name || '').replace(/[\x00-\x1f\x7f<>`]/g, '').trim().slice(0, 20)
  try {
    if (clean) localStorage.setItem(NAME_STORE, clean)
    else localStorage.removeItem(NAME_STORE)
  } catch {}
  return clean
}

function defaultWsUrl() {
  const override = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_MP_URL) || ''
  if (override) return override
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${location.host}/ws`
}

function defaultApiBase() {
  const override = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_MP_URL) || ''
  if (override) {
    try {
      const u = new URL(override)
      u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:'
      u.pathname = ''
      u.search = ''
      u.hash = ''
      return u.toString().replace(/\/$/, '')
    } catch {}
  }
  return ''
}

export class MpClient {
  constructor(hooks = {}) {
    this.hooks = hooks
    this.ws = null
    this.wsUrl = hooks.wsUrl || defaultWsUrl()
    this.apiBase = hooks.apiBase ?? defaultApiBase()
    this.connected = false
    this.connecting = false
    this.closedByUser = false
    this.playerId = ''
    this.slot = -1
    this.reconnectToken = ''
    this.room = null
    this.maxPlayers = 32
    this.snapshotHz = 15
    this.rtt = 0
    this.clockOffset = 0
    this.pingTimer = null
    this.pingSeq = 0
    this.pingSent = new Map()
    this.reconnectAttempts = 0
    this.reconnectTimer = null
    this.pendingAction = null
    this.statusTimer = null
  }

  get clock() {
    return Date.now() + this.clockOffset
  }

  async checkStatus() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3500)
    try {
      const res = await fetch(`${this.apiBase}/api/mp/status`, {
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!res.ok) return { online: false }
      return await res.json()
    } catch {
      return { online: false }
    } finally {
      clearTimeout(timer)
    }
  }

  async fetchLeaderboard(codes = null) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const qs = Array.isArray(codes) && codes.length ? `?codes=${encodeURIComponent(codes.join(','))}` : ''
      const res = await fetch(`${this.apiBase}/api/mp/leaderboard${qs}`, { cache: 'no-store', signal: controller.signal })
      if (!res.ok) return []
      const data = await res.json().catch(() => ({}))
      return Array.isArray(data.entries) ? data.entries : []
    } catch {
      return []
    } finally {
      clearTimeout(timer)
    }
  }

  async submitLeaderboard({ name, plate, code, carId, sec }) {
    try {
      const res = await fetch(`${this.apiBase}/api/mp/leaderboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ name, plate, code, carId, sec }),
      })
      const data = await res.json().catch(() => ({}))
      return Array.isArray(data.entries) ? data.entries : null
    } catch {
      return null
    }
  }

  async verifyAccessPass(passcode) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    try {
      const res = await fetch(`${this.apiBase}/api/mp/access/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify({ passcode }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.valid) {
        return { valid: false, error: data.error || 'Incorrect access password.' }
      }
      return data
    } catch {
      return { valid: false, error: 'Could not verify access password.' }
    } finally {
      clearTimeout(timer)
    }
  }

  async verifyCreatorKey(creatorKey) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    try {
      const res = await fetch(`${this.apiBase}/api/mp/keys/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify({ creatorKey }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.valid) {
        return { valid: false, error: data.error || 'Invalid creator key.', reason: data.reason || 'invalid' }
      }
      return data
    } catch {
      return { valid: false, error: 'Could not reach the multiplayer server.', reason: 'network' }
    } finally {
      clearTimeout(timer)
    }
  }

  connect({ timeoutMs = 8000 } = {}) {
    if (this.connected && this.ws?.readyState === WebSocket.OPEN) return Promise.resolve()
    if (this.connecting && this._connectPromise) return this._connectPromise
    this.closedByUser = false
    this.connecting = true
    this._connectPromise = new Promise((resolve, reject) => {
      let settled = false
      const done = (ok, err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.connecting = false
        if (ok) resolve()
        else reject(err || new Error('Could not connect to multiplayer server.'))
      }
      const timer = setTimeout(() => {
        try { this.ws?.close() } catch {}
        done(false, new Error('Connection timed out.'))
      }, timeoutMs)

      let ws
      try {
        ws = new WebSocket(this.wsUrl)
      } catch {
        done(false, new Error('WebSocket unavailable.'))
        return
      }
      this.ws = ws

      ws.onopen = () => {
        if (this.ws !== ws) return
        this.connected = true
        this.reconnectAttempts = 0
        this.startPing()
        this.hooks.onConnection?.('connected')
        done(true)
      }

      ws.onmessage = event => {
        if (this.ws !== ws || typeof event.data !== 'string') return
        let msg
        try { msg = JSON.parse(event.data) } catch { return }
        this.handleMessage(msg)
      }

      ws.onerror = () => {
        if (this.ws !== ws) return
        if (!settled) done(false, new Error('Multiplayer server is unavailable.'))
      }

      ws.onclose = () => {
        if (this.ws !== ws) return
        this.stopPing()
        const wasConnected = this.connected
        this.connected = false
        this.ws = null
        if (!settled) done(false, new Error('Connection closed.'))
        if (this.closedByUser) return
        if (this.room && this.reconnectToken && wasConnected) {
          this.hooks.onConnection?.('reconnecting')
          this.scheduleReconnect()
        } else {
          this.hooks.onConnection?.('disconnected')
        }
      }
    })
    return this._connectPromise
  }

  startPing() {
    this.stopPing()
    this.sendPing()
    this.pingTimer = setInterval(() => this.sendPing(), 4000)
  }

  stopPing() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    this.pingSent.clear()
  }

  sendPing() {
    if (!this.connected || this.ws?.readyState !== WebSocket.OPEN) return
    const c = ++this.pingSeq
    this.pingSent.set(c, performance.now())
    if (this.pingSent.size > 8) {
      const oldest = this.pingSent.keys().next().value
      this.pingSent.delete(oldest)
    }
    this.send({ t: 'ping', c })
  }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer)
    if (this.closedByUser || !this.reconnectToken) return
    const delay = Math.min(8000, 600 * Math.pow(1.6, this.reconnectAttempts++))
    this.reconnectTimer = setTimeout(async () => {
      if (this.closedByUser || !this.reconnectToken) return
      try {
        await this.connect({ timeoutMs: 7000 })
        this.send({ t: 'reconnect', reconnectToken: this.reconnectToken })
      } catch {
        if (this.reconnectAttempts < 8) this.scheduleReconnect()
        else {
          this.clearReconnect()
          this.hooks.onEnded?.('Connection lost. Returning to solo drive.')
        }
      }
    }, delay)
  }

  saveReconnect() {
    if (!this.reconnectToken || !this.room) return
    try {
      sessionStorage.setItem(RECONNECT_STORE, JSON.stringify({
        token: this.reconnectToken,
        code: this.room.code,
        mode: this.room.mode,
      }))
    } catch {}
  }

  clearReconnect() {
    this.reconnectToken = ''
    try { sessionStorage.removeItem(RECONNECT_STORE) } catch {}
  }

  send(msg) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    try {
      this.ws.send(JSON.stringify(msg))
      return true
    } catch {
      return false
    }
  }

  sendState(stateArr) {
    if (!this.connected || !this.room || this.room.phase !== 'driving') return false
    return this.send({ t: 's', s: stateArr })
  }

  handleMessage(msg) {
    switch (msg.t) {
      case 'hello':
        this.maxPlayers = msg.maxPlayers || 32
        this.snapshotHz = msg.snapshotHz || 15
        if (Number.isFinite(msg.now)) this.clockOffset = msg.now - Date.now()
        break
      case 'pong': {
        const sentAt = this.pingSent.get(msg.c)
        if (sentAt != null) {
          this.pingSent.delete(msg.c)
          const rtt = performance.now() - sentAt
          this.rtt = this.rtt ? this.rtt * 0.65 + rtt * 0.35 : rtt
          if (Number.isFinite(msg.ts)) this.clockOffset = msg.ts - (Date.now() - rtt * 0.5)
        }
        break
      }
      case 'joined':
        this.playerId = msg.playerId
        this.slot = msg.slot
        this.reconnectToken = msg.reconnectToken || ''
        this.room = msg.room
        if (Number.isFinite(msg.now)) this.clockOffset = msg.now - Date.now()
        this.saveReconnect()
        this.hooks.onJoined?.(msg)
        break
      case 'room':
        this.room = msg.room
        this.hooks.onRoom?.(msg.room)
        break
      case 'started':
        this.room = msg.room
        this.hooks.onStarted?.(msg)
        break
      case 'race_end':
        this.room = msg.room
        this.hooks.onRaceEnd?.(msg)
        break
      case 'returned_lobby':
        this.room = msg.room
        this.hooks.onReturnedLobby?.(msg)
        break
      case 'snap':
        this.hooks.onSnapshot?.(msg.p, msg.ts)
        break
      case 'left':
        this.hooks.onPlayerLeft?.(msg)
        break
      case 'kicked':
        this.clearReconnect()
        this.room = null
        this.disconnect()
        this.hooks.onEnded?.(msg.message || 'You were removed from the room.')
        break
      case 'closed':
        this.clearReconnect()
        this.room = null
        this.disconnect()
        this.hooks.onEnded?.(msg.message || 'Room closed.')
        break
      case 'bye':
        this.clearReconnect()
        this.room = null
        break
      case 'err':
        this.hooks.onError?.(msg)
        break
    }
  }

  async quickMatch(profile) {
    await this.connect()
    this.send({ t: 'quick', ...profile })
  }

  async createRoom(creatorKey, setup, profile) {
    await this.connect()
    this.send({ t: 'create', creatorKey, setup, ...profile })
  }

  async joinRoom(code, profile) {
    await this.connect()
    this.send({ t: 'join', code: normalizeRoomCode(code), ...profile })
  }

  startSession() {
    this.send({ t: 'start' })
  }

  returnToLobby() {
    this.send({ t: 'return_lobby' })
  }

  updateSetup(setup) {
    this.send({ t: 'setup', setup })
  }

  updateProfile(profile) {
    this.send({ t: 'profile', ...profile })
  }

  kick(targetId) {
    this.send({ t: 'kick', targetId })
  }

  closeRoom() {
    this.send({ t: 'close' })
    this.clearReconnect()
    this.room = null
    this.disconnect()
  }

  leave() {
    if (this.connected && this.room) this.send({ t: 'leave' })
    this.clearReconnect()
    this.room = null
    this.disconnect()
  }

  disconnect() {
    this.closedByUser = true
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.stopPing()
    this.connected = false
    this.connecting = false
    const ws = this.ws
    this.ws = null
    if (ws) {
      try { ws.close(1000, 'bye') } catch {}
    }
  }
}
