// Multi-player vehicle state synchronization & smooth interpolation for up to 32 cars.
import { clamp, curve, LENGTH } from './route.js'
import { designFor } from './livery.js'

const { abs, round, sin, cos, max, min, exp, PI } = Math
const TAU = 2 * PI
const wrap = x => x - TAU * round(x / TAU)
const q = x => round(x * 1000) / 1000

const SMOOTH_FIELDS = ['speed', 'sideVel', 'rot', 'steer', 'pitch', 'roll', 'heave']

function advance(p, dt) {
  const dx = cos(p.yaw) * p.speed - sin(p.yaw) * p.sideVel
  const dy = sin(p.yaw) * p.speed + cos(p.yaw) * p.sideVel
  const k = curve(p.d)
  const deltaD = dx * dt / max(0.75, 1 - k * p.l)
  p.d = clamp(p.d + deltaD, 0, LENGTH)
  p.l = clamp(p.l + dy * dt, -5.5, 5.5)
  p.yaw = wrap(p.yaw + p.rot * dt - k * deltaD)
}

function createPeer(slot, meta = {}) {
  return {
    remote: true,
    multi: true,
    slot,
    playerId: meta.id || '',
    name: meta.name || `Driver ${slot + 1}`,
    owner: Boolean(meta.owner),
    active: false,
    id: meta.carId ?? 0,
    tint: meta.tint ?? (slot % 8),
    design: designFor(meta.design),
    sign: 1,
    d: 0,
    l: -1.6 + (slot % 4) * 1.1,
    speed: 0,
    sideVel: 0,
    yaw: 0,
    rot: 0,
    delay: 0,
    steer: 0,
    brake: 0,
    brakeLight: 0,
    reverseLight: 0,
    travel: 0,
    frontWheel: 0,
    rearWheel: 0,
    roll: 0,
    pitch: 0,
    heave: 0,
    paused: false,
    wrecked: false,
    finished: false,
    tyres: 0,
    tyreDamage: [0, 0, 0, 0],
    engineDamage: 0,
    repairs: 0,
    life: 0,
    age: Infinity,
    time: 0,
    target: null,
    variant: 0,
  }
}

export class MultiSession {
  constructor(client) {
    this.client = client
    this.peers = new Map() // slot -> peer state
    this.list = []         // sorted active remote peers for traffic.js / renderer.js
    this.life = 0
    this.lastSend = 0
    this.sendIntervalMs = Math.max(45, Math.round(1000 / (client?.snapshotHz || 15)))
  }

  get mySlot() {
    return this.client.slot
  }

  syncRoster(room) {
    if (!room?.players) return
    const activeSlots = new Set()
    for (const meta of room.players) {
      if (meta.slot === this.mySlot) continue
      activeSlots.add(meta.slot)
      let peer = this.peers.get(meta.slot)
      if (!peer) {
        peer = createPeer(meta.slot, meta)
        this.peers.set(meta.slot, peer)
      } else {
        peer.playerId = meta.id
        peer.name = meta.name
        peer.owner = Boolean(meta.owner)
        if (!peer.target) {
          peer.id = meta.carId ?? peer.id
          peer.tint = meta.tint ?? peer.tint
        }
        peer.design = designFor(meta.design)
      }
      if (!meta.connected) peer.paused = true
    }
    for (const [slot] of this.peers) {
      if (!activeSlots.has(slot)) this.peers.delete(slot)
    }
  }

  removeSlot(slot) {
    this.peers.delete(slot)
  }

  resetCar() {
    this.life++
  }

  encodeLocal(s, p, paused) {
    const flags = (paused ? 1 : 0) | (s.wrecked ? 2 : 0) | (s.finished ? 4 : 0) | (s.reverseLight ? 8 : 0)
    const id = s.carId
    return [
      round(clamp(s.d, 0, LENGTH) * 100) / 100,
      q(clamp(s.l, -6.5, 6.5)),
      q(clamp(s.vel, -55, 135)),
      q(clamp(s.sideVel, -85, 85)),
      q(wrap(s.yaw)),
      q(clamp(s.rot, -5.8, 5.8)),
      q(clamp(s.steer, -1.45, 1.45)),
      q(clamp(s.pitch, -0.95, 0.95)),
      q(clamp(s.roll, -0.95, 0.95)),
      q(clamp(s.heave, -0.95, 0.95)),
      q(clamp(s.brakeLight || 0, 0, 1)),
      q(wrap(s.frontWheel || 0)),
      q(wrap(s.rearWheel || 0)),
      flags,
      id,
      p.paints[id] ?? 0,
      this.life,
    ]
  }

  maybeSend(s, p, paused, nowMs = performance.now()) {
    if (nowMs - this.lastSend < this.sendIntervalMs) return
    this.lastSend = nowMs
    this.client.sendState(this.encodeLocal(s, p, paused))
  }

  applySnapshot(batch) {
    if (!Array.isArray(batch)) return
    for (const entry of batch) {
      if (!Array.isArray(entry) || entry.length !== 18) continue
      const [slot, d, l, vel, sideVel, yaw, rot, steer, pitch, roll, heave, brake, fw, rw, flags, carId, tint, life] = entry
      if (slot === this.mySlot) continue
      let peer = this.peers.get(slot)
      if (!peer) {
        peer = createPeer(slot, { carId, tint })
        this.peers.set(slot, peer)
      }
      const paused = Boolean(flags & 1)
      const wrecked = Boolean(flags & 2)
      const finished = Boolean(flags & 4)
      const reverseLight = (flags & 8) ? 1 : 0
      const target = {
        d, l, speed: vel, sideVel, yaw, rot, steer, pitch, roll, heave,
        brake, fw, rw, paused, wrecked, finished, reverseLight, carId, tint, life,
      }
      // Generous snap thresholds prevent rubber-banding / teleporting on mobile networks
      // with brief jitter or packet bursts at high speed.
      const hardSnap = !peer.target ||
        peer.age > 4.2 ||
        peer.life !== life ||
        abs(peer.d - d) > 125 ||
        abs(peer.l - l) > 11 ||
        paused || finished

      if (hardSnap) {
        if (peer.target && peer.life !== life) peer.repairs++
        peer.d = d
        peer.l = l
        peer.speed = vel
        peer.sideVel = sideVel
        peer.yaw = yaw
        peer.rot = rot
        peer.steer = steer
        peer.pitch = pitch
        peer.roll = roll
        peer.heave = heave
      }

      peer.target = target
      peer.life = life
      peer.age = 0
      peer.active = true
      peer.id = carId
      peer.tint = tint
      peer.frontWheel = fw
      peer.rearWheel = rw
      peer.brake = brake
      peer.brakeLight = brake
      peer.reverseLight = reverseLight
      peer.paused = paused
      peer.wrecked = wrecked
      peer.finished = finished
    }
  }

  step(s, dt) {
    this.list.length = 0
    for (const peer of this.peers.values()) {
      if (!peer.target) continue
      peer.age += dt
      peer.time += dt
      if (peer.age > 6.5) {
        peer.active = false
        continue
      }
      peer.active = true
      const p = peer.target
      // Advance both rendered peer and moving target smoothly up to 0.90 s
      // (with gentle coast damping after 0.45 s) so mobile jitter never jerks cars.
      if (!p.paused && !p.finished && peer.age < 0.90) {
        const dampCoast = peer.age > 0.45 ? max(0.35, 1 - (peer.age - 0.45) * 1.1) : 1
        const prevSpeed = p.speed
        p.speed *= dampCoast
        advance(p, dt)
        p.speed = prevSpeed
        advance(peer, dt)
        const alphaState = 1 - exp(-dt * (peer.age < 0.2 ? 11 : 6.5))
        const alphaPos = 1 - exp(-dt * (peer.age < 0.2 ? 7.5 : 4.5))
        const alphaLat = 1 - exp(-dt * 9.5)
        for (const key of SMOOTH_FIELDS) {
          peer[key] += (p[key] - peer[key]) * alphaState
        }
        peer.d += (p.d - peer.d) * alphaPos
        peer.l += (p.l - peer.l) * alphaLat
        peer.yaw = wrap(peer.yaw + wrap(p.yaw - peer.yaw) * alphaLat)
        peer.frontWheel += dt * peer.speed / 0.343
        peer.rearWheel += dt * peer.speed / 0.351
      } else if (peer.age >= 0.90 && !p.paused && !p.finished) {
        // Gently decay velocity during prolonged packet loss instead of teleporting
        peer.speed *= max(0, 1 - dt * 1.4)
        peer.sideVel *= max(0, 1 - dt * 2.2)
      }
      this.list.push(peer)
    }
    this.list.sort((a, b) => abs(a.d - s.d) - abs(b.d - s.d))
  }

  activeCount() {
    let n = 1
    for (const p of this.peers.values()) if (p.active) n++
    return n
  }

  nearestPeer(d) {
    let best = null, bestDist = Infinity
    for (const p of this.peers.values()) {
      if (!p.active || p.paused) continue
      const gap = abs(p.d - d)
      if (gap < bestDist) { bestDist = gap; best = p }
    }
    return best
  }

  standings(s) {
    const rows = [{
      slot: this.mySlot,
      name: this.client.room?.players?.find(x => x.slot === this.mySlot)?.name || 'You',
      d: s.d,
      speed: s.kmh,
      me: true,
      owner: this.client.room?.ownerId === this.client.playerId,
    }]
    for (const p of this.peers.values()) {
      if (!p.active && !p.target) continue
      rows.push({
        slot: p.slot,
        name: p.name,
        d: p.d,
        speed: abs(p.speed) * 3.6,
        me: false,
        owner: p.owner,
        paused: p.paused,
      })
    }
    rows.sort((a, b) => b.d - a.d)
    return rows
  }
}
