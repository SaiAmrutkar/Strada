// Real 32-player concurrent WebSocket load test for STRADA Passo Sera.
// Verifies all 32 players drive simultaneously in ONE shared room, measures
// bandwidth, throughput, latency (p50/p95/max), CPU, memory, and 33rd-player overflow/rejection.
//
// Run: node tools/loadtest-32.mjs

import WebSocket from 'ws'
import { createMultiplayerServer } from '../mp-server/index.js'
import { CreatorKeyStore } from '../mp-server/keys.js'

const PLAYER_COUNT = 32
const DURATION_MS = 5000
const SEND_HZ = 15

function waitMsg(ws, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { ws.off('message', on); reject(new Error('timeout')) }, timeoutMs)
    function on(raw) {
      const m = JSON.parse(raw.toString('utf8'))
      if (predicate(m)) { clearTimeout(t); ws.off('message', on); resolve(m) }
    }
    ws.on('message', on)
  })
}

function percentile(arr, p) {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}

const keyStore = new CreatorKeyStore({ persist: false })
const [testKey] = keyStore.generateBatch({ count: 1, labelPrefix: 'loadtest' })
const app = createMultiplayerServer({
  port: 0,
  host: '127.0.0.1',
  staticDir: '',
  keyStore,
  snapshotHz: 15,
  maxPlayers: 32,
})
const info = await app.listen()
const wsUrl = info.origin.replace(/^http/, 'ws') + '/ws'

console.log(`\n=== STRADA 32-PLAYER LOAD TEST ===`)
console.log(`Server: ${info.origin} | WS: ${wsUrl} | Target: ${PLAYER_COUNT} players in ONE room @ ${SEND_HZ} Hz for ${DURATION_MS / 1000}s`)

const cpuStart = process.cpuUsage()
const memStart = process.memoryUsage().heapUsed

const clients = []
let snapsReceived = 0
let bytesReceived = 0
let entriesReceived = 0
const rtts = []

async function connectOne(i) {
  const ws = new WebSocket(wsUrl)
  const hello = waitMsg(ws, m => m.t === 'hello')
  await new Promise((ok, fail) => { ws.once('open', ok); ws.once('error', fail) })
  await hello
  const c = {
    i,
    ws,
    d: i * 11,
    l: i % 2 ? 1.75 : -1.75,
    vel: 24 + (i % 8) * 2.5,
    carId: i % 3,
    tint: i % 8,
    seenSlots: new Set(),
    pings: new Map(),
    seq: 0,
  }
  ws.on('message', raw => {
    const str = raw.toString('utf8')
    bytesReceived += str.length
    const m = JSON.parse(str)
    if (m.t === 'snap') {
      snapsReceived++
      entriesReceived += m.p.length
      for (const e of m.p) c.seenSlots.add(e[0])
    } else if (m.t === 'pong') {
      const t0 = c.pings.get(m.c)
      if (t0 != null) { rtts.push(performance.now() - t0); c.pings.delete(m.c) }
    }
  })
  return c
}

try {
  // 1. Connect all 32 players to the SAME private room
  for (let i = 0; i < PLAYER_COUNT; i++) {
    clients.push(await connectOne(i))
  }
  const owner = clients[0]
  const createdP = waitMsg(owner.ws, m => m.t === 'joined')
  owner.ws.send(JSON.stringify({ t: 'create', creatorKey: testKey.key, name: 'Host-01', carId: 0, tint: 0 }))
  const created = await createdP
  const roomCode = created.room.code

  await Promise.all(clients.slice(1).map(async c => {
    const jp = waitMsg(c.ws, m => m.t === 'joined')
    c.ws.send(JSON.stringify({ t: 'join', code: roomCode, name: `Driver-${String(c.i + 1).padStart(2, '0')}`, carId: c.carId, tint: c.tint }))
    await jp
  }))

  // 2. Verify 33rd player is REJECTED as full!
  const extra = await connectOne(32)
  const fullP = waitMsg(extra.ws, m => m.t === 'err')
  extra.ws.send(JSON.stringify({ t: 'join', code: roomCode, name: 'Overflow-33' }))
  const fullErr = await fullP
  extra.ws.close()
  if (fullErr.code !== 'full') throw new Error(`Expected 33rd player rejected with 'full', got: ${JSON.stringify(fullErr)}`)

  // 3. Start session for all 32 simultaneously
  const startedPromises = clients.map(c => waitMsg(c.ws, m => m.t === 'started'))
  owner.ws.send(JSON.stringify({ t: 'start' }))
  await Promise.all(startedPromises)

  // 4. Drive all 32 players simultaneously at SEND_HZ
  const tStart = performance.now()
  const driveTimer = setInterval(() => {
    const dt = 1 / SEND_HZ
    for (const c of clients) {
      c.d = Math.min(23900, c.d + c.vel * dt)
      const frame = [
        Math.round(c.d * 100) / 100, c.l, c.vel, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, c.carId, c.tint, 0,
      ]
      c.ws.send(JSON.stringify({ t: 's', s: frame }))
    }
  }, Math.round(1000 / SEND_HZ))

  const pingTimer = setInterval(() => {
    for (const c of clients) {
      const seq = ++c.seq
      c.pings.set(seq, performance.now())
      c.ws.send(JSON.stringify({ t: 'ping', c: seq }))
    }
  }, 500)

  await new Promise(r => setTimeout(r, DURATION_MS))
  clearInterval(driveTimer)
  clearInterval(pingTimer)
  const elapsedSec = (performance.now() - tStart) / 1000

  const cpu = process.cpuUsage(cpuStart)
  const memEnd = process.memoryUsage().heapUsed
  const stats = app.rooms.stats()

  const minSeen = Math.min(...clients.map(c => c.seenSlots.size))
  const maxSeen = Math.max(...clients.map(c => c.seenSlots.size))
  const avgKbPerClientSec = (bytesReceived / 1024) / PLAYER_COUNT / elapsedSec
  const cpuPct = ((cpu.user + cpu.system) / 1000) / (elapsedSec * 1000) * 100

  console.log(`\nRoom code: ${roomCode} | Active players: ${stats.players}/${stats.maxPlayers}`)
  console.log(`33rd player rejected: PASS (code: ${fullErr.code})`)
  console.log(`Unique slots seen per client: min=${minSeen}, max=${maxSeen} (expected 32)`)
  console.log(`Total snapshots delivered: ${snapsReceived} (${(snapsReceived / elapsedSec).toFixed(1)}/s total)`)
  console.log(`Total car updates delivered: ${entriesReceived}`)
  console.log(`Downstream bandwidth per client: ${avgKbPerClientSec.toFixed(2)} KB/s`)
  console.log(`RTT latency (ms): p50=${percentile(rtts, 50).toFixed(2)} | p95=${percentile(rtts, 95).toFixed(2)} | max=${percentile(rtts, 100).toFixed(2)}`)
  console.log(`Server CPU utilization: ${cpuPct.toFixed(1)}% of 1 core | Heap delta: ${((memEnd - memStart) / 1024 / 1024).toFixed(2)} MB`)

  if (minSeen < 32) {
    throw new Error(`Not all clients observed all 32 cars! minSeen=${minSeen}`)
  }

  // 5. Clean disconnect of all 32 clients & verify room cleanup
  for (const c of clients) {
    c.ws.send(JSON.stringify({ t: 'leave' }))
    c.ws.close()
  }
  await new Promise(r => setTimeout(r, 200))
  const after = app.rooms.stats()
  console.log(`After disconnect -> rooms=${after.rooms}, players=${after.players}`)
  if (after.rooms !== 0 || after.players !== 0) {
    throw new Error(`Room cleanup failed: ${JSON.stringify(after)}`)
  }
  console.log(`\n=== 32-PLAYER LOAD TEST PASSED ===\n`)
} finally {
  for (const c of clients) try { c.ws.close() } catch {}
  await app.close()
}
