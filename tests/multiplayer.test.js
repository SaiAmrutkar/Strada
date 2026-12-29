import test from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { createMultiplayerServer } from '../mp-server/index.js'
import { CreatorKeyStore } from '../mp-server/keys.js'
import { normalizeRoomCode, validateStateFrame } from '../mp-server/rooms.js'
import { MultiSession } from '../src/mp-sync.js'

function waitFor(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg)
      reject(new Error('Timed out waiting for WS message'))
    }, timeoutMs)
    function onMsg(raw) {
      const msg = JSON.parse(raw.toString('utf8'))
      if (predicate(msg)) {
        clearTimeout(timer)
        ws.off('message', onMsg)
        resolve(msg)
      }
    }
    ws.on('message', onMsg)
  })
}

async function openClient(origin) {
  const wsUrl = origin.replace(/^http/, 'ws') + '/ws'
  const ws = new WebSocket(wsUrl)
  const helloPromise = waitFor(ws, m => m.t === 'hello')
  await new Promise((ok, fail) => {
    ws.once('open', ok)
    ws.once('error', fail)
  })
  const hello = await helloPromise
  return { ws, hello }
}

function sampleState(d = 100, l = 1.5, vel = 22, carId = 0, tint = 0, life = 0) {
  return [d, l, vel, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, carId, tint, life]
}

async function makeServer(t, extra = {}) {
  const keyStore = new CreatorKeyStore({ persist: false })
  const k1 = keyStore.generateBatch({ count: 1, labelPrefix: 'alpha' })[0]
  const k2 = keyStore.generateBatch({ count: 1, labelPrefix: 'beta', maxUses: 1 })[0]
  const kRev = keyStore.generateBatch({ count: 1, labelPrefix: 'revoked' })[0]
  keyStore.revoke(kRev.id)
  const kExp = keyStore.generateBatch({ count: 1, labelPrefix: 'expired', expiresInHours: 1 })[0]
  keyStore.records.find(r => r.id === kExp.id).expiresAt = Date.now() - 5000

  const app = createMultiplayerServer({
    port: 0,
    host: '127.0.0.1',
    staticDir: '',
    keyStore,
    adminToken: 'test-admin-secret',
    snapshotHz: 20,
    ...extra,
  })
  const info = await app.listen()
  t.after(() => app.close())
  return { app, info, keyStore, keys: { k1, k2, kRev, kExp } }
}

test('Creator key store hashes keys and enforces invalid, revoked, expired, and usage limits', () => {
  const store = new CreatorKeyStore({ persist: false })
  const [issued] = store.generateBatch({ count: 1, labelPrefix: 'friend', maxUses: 2 })
  const serialized = JSON.stringify(store.records)
  assert.ok(!serialized.includes(issued.key), 'Raw key must never be stored')
  assert.equal(store.verify('WRONG-KEY-1234').valid, false)
  assert.equal(store.verify(issued.key, { consume: true }).remaining, 1)
  assert.equal(store.verify(issued.key, { consume: true }).remaining, 0)
  assert.equal(store.verify(issued.key, { consume: true }).reason, 'limit')
  store.revoke(issued.id)
  assert.equal(store.verify(issued.key).reason, 'revoked')
})

test('HTTP API exposes health, status, key verification, and protected admin endpoints', async t => {
  const { info, keys } = await makeServer(t)
  const health = await fetch(`${info.origin}/api/health`).then(r => r.json())
  assert.equal(health.ok, true)
  assert.equal(health.maxPlayers, 32)

  const badVerify = await fetch(`${info.origin}/api/mp/keys/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ creatorKey: 'nope-1234' }),
  })
  assert.equal(badVerify.status, 403)

  const okVerify = await fetch(`${info.origin}/api/mp/keys/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ creatorKey: keys.k1.key }),
  })
  assert.equal(okVerify.status, 200)
  const okBody = await okVerify.json()
  assert.equal(okBody.valid, true)
  assert.equal(okBody.label, 'alpha-01')

  const unauthAdmin = await fetch(`${info.origin}/api/mp/keys/admin/list`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  })
  assert.equal(unauthAdmin.status, 401)

  const listRes = await fetch(`${info.origin}/api/mp/keys/admin/list`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-secret' },
    body: '{}',
  }).then(r => r.json())
  assert.equal(listRes.keys.length, 4)
  assert.ok(!JSON.stringify(listRes).includes('salt'), 'Admin list must not leak salts/hashes')
})

test('Private room creation enforces creator keys, generates unique readable codes, and allows friends to join without keys', async t => {
  const { info, keys } = await makeServer(t)
  const host = await openClient(info.origin)
  const guest = await openClient(info.origin)
  t.after(() => { host.ws.close(); guest.ws.close() })

  // Invalid, revoked, expired rejected
  for (const bad of ['WRONG-KEY-000', keys.kRev.key, keys.kExp.key]) {
    const p = waitFor(host.ws, m => m.t === 'err')
    host.ws.send(JSON.stringify({ t: 'create', creatorKey: bad, name: 'Host' }))
    const err = await p
    assert.ok(err.code.startsWith('key_'))
  }

  // Valid key creates room
  const createdPromise = waitFor(host.ws, m => m.t === 'joined')
  host.ws.send(JSON.stringify({ t: 'create', creatorKey: keys.k1.key, name: 'Ash', carId: 0, tint: 2, setup: { sector: 1, sky: 2, weather: 0 } }))
  const created = await createdPromise
  const code = created.room.code
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/)
  assert.equal(created.room.mode, 'private')
  assert.equal(created.room.phase, 'lobby')
  assert.equal(normalizeRoomCode(`${code.slice(0, 3)} ${code.slice(3)}`), code)

  // Second independent creator key works simultaneously!
  const host2 = await openClient(info.origin)
  t.after(() => host2.ws.close())
  const created2P = waitFor(host2.ws, m => m.t === 'joined')
  host2.ws.send(JSON.stringify({ t: 'create', creatorKey: keys.k2.key, name: 'Sai' }))
  const created2 = await created2P
  assert.notEqual(created2.room.code, code)

  // Wrong code rejected
  const badJoinP = waitFor(guest.ws, m => m.t === 'err')
  guest.ws.send(JSON.stringify({ t: 'join', code: 'ZZZZZZ', name: 'Friend' }))
  assert.equal((await badJoinP).code, 'not_found')

  // Friend joins WITHOUT any creator key!
  const joinedP = waitFor(guest.ws, m => m.t === 'joined')
  guest.ws.send(JSON.stringify({ t: 'join', code, name: 'Friend', carId: 1, tint: 4 }))
  const joined = await joinedP
  assert.equal(joined.room.playerCount, 2)

  // Owner starts session; both receive started
  const hStart = waitFor(host.ws, m => m.t === 'started')
  const gStart = waitFor(guest.ws, m => m.t === 'started')
  host.ws.send(JSON.stringify({ t: 'start' }))
  await Promise.all([hStart, gStart])

  // Realtime driving state syncs from host to guest
  const snapP = waitFor(guest.ws, m => m.t === 'snap' && m.p.some(e => e[0] === created.slot))
  host.ws.send(JSON.stringify({ t: 's', s: sampleState(4120.5, 1.8, 35, 0, 2, 1) }))
  const snap = await snapP
  const entry = snap.p.find(e => e[0] === created.slot)
  assert.equal(entry[1], 4120.5)
  assert.equal(entry[3], 35)

  // Kick removes guest cleanly
  const kickedP = waitFor(guest.ws, m => m.t === 'kicked')
  host.ws.send(JSON.stringify({ t: 'kick', targetId: joined.playerId }))
  await kickedP
})

test('Quick Match groups up to 32 players in one track and overflows player 33 into a second room', async t => {
  const { info } = await makeServer(t, { maxPlayers: 32, maxTotalPlayers: 64, snapshotHz: 15 })
  const clients = []
  t.after(() => clients.forEach(c => c.ws.close()))

  for (let i = 0; i < 33; i++) {
    const c = await openClient(info.origin)
    clients.push(c)
    const jp = waitFor(c.ws, m => m.t === 'joined')
    c.ws.send(JSON.stringify({ t: 'quick', name: `Racer${i + 1}`, carId: i % 3, tint: i % 8 }))
    c.joined = await jp
  }

  const room1Code = clients[0].joined.room.code
  for (let i = 0; i < 32; i++) {
    assert.equal(clients[i].joined.room.code, room1Code, `Player ${i + 1} must be in room 1`)
  }
  assert.notEqual(clients[32].joined.room.code, room1Code, 'Player 33 must overflow into room 2')

  const status = await fetch(`${info.origin}/api/mp/status`).then(r => r.json())
  assert.equal(status.activePlayers, 33)
  assert.equal(status.publicRooms, 2)
})

test('State frame validator rejects NaN, teleport/speed bounds violations, and bad lengths', () => {
  assert.ok(validateStateFrame(sampleState(500, 0, 40)))
  assert.equal(validateStateFrame(sampleState(NaN, 0, 40)), null)
  assert.equal(validateStateFrame(sampleState(99999, 0, 40)), null)
  assert.equal(validateStateFrame(sampleState(100, 0, 999)), null)
  assert.equal(validateStateFrame([1, 2, 3]), null)
})

test('MultiSession interpolates multiple remote cars including same car model', () => {
  const fakeClient = { slot: 0, snapshotHz: 15, sendState() {} }
  const session = new MultiSession(fakeClient)
  session.applySnapshot([
    [1, ...sampleState(100, -1.5, 25, 0, 1, 0)],
    [2, ...sampleState(112, 1.7, 26, 0, 5, 0)],
  ])
  assert.equal(session.peers.size, 2)
  const local = { d: 95 }
  session.step(local, 1 / 60)
  assert.equal(session.list.length, 2)
  assert.equal(session.list[0].slot, 1)
  assert.equal(session.list[1].slot, 2)
  assert.ok(session.list[0].d > 100, 'Extrapolation advances moving remote car smoothly')
  assert.notEqual(session.list[0].tint, session.list[1].tint)
})

test('Reconnect token restores dropped player slot cleanly', async t => {
  const { info } = await makeServer(t)
  const c1 = await openClient(info.origin)
  const jp1 = waitFor(c1.ws, m => m.t === 'joined')
  c1.ws.send(JSON.stringify({ t: 'quick', name: 'ReconnectTest' }))
  const j1 = await jp1
  c1.ws.close()
  await new Promise(r => setTimeout(r, 80))

  const c2 = await openClient(info.origin)
  t.after(() => c2.ws.close())
  const jp2 = waitFor(c2.ws, m => m.t === 'joined')
  c2.ws.send(JSON.stringify({ t: 'reconnect', reconnectToken: j1.reconnectToken }))
  const j2 = await jp2
  assert.equal(j2.reconnected, true)
  assert.equal(j2.playerId, j1.playerId)
  assert.equal(j2.slot, j1.slot)
  assert.equal(j2.room.code, j1.room.code)
})

test('Async creator key verification rejects bad keys without storing raw secrets', async () => {
  const store = new CreatorKeyStore({ persist: false })
  const [issued] = store.generateBatch({ count: 1, labelPrefix: 'async', maxUses: 1 })
  assert.equal((await store.verifyAsync('WRONG-ASYNC-KEY')).valid, false)
  const ok = await store.verifyAsync(issued.key, { consume: true })
  assert.equal(ok.valid, true)
  assert.equal(ok.remaining, 0)
  const exhausted = await store.verifyAsync(issued.key, { consume: true })
  assert.equal(exhausted.valid, false)
  assert.equal(exhausted.reason, 'limit')
})

test('WebSocket room creation enforces per-IP rate limiting', async t => {
  const { info } = await makeServer(t)
  const c = await openClient(info.origin)
  t.after(() => c.ws.close())
  let rateHit = false
  for (let i = 0; i < 25; i++) {
    const p = waitFor(c.ws, m => m.t === 'err')
    c.ws.send(JSON.stringify({ t: 'create', creatorKey: `GUESS-${i}-XXXX` }))
    const err = await p
    if (err.code === 'key_rate') { rateHit = true; break }
  }
  assert.equal(rateHit, true, 'Expected WS create attempts to trigger per-IP rate limit')
})

test('Private room owner can return everyone to lobby cleanly without closing room', async t => {
  const { info, keys } = await makeServer(t)
  const host = await openClient(info.origin)
  const guest = await openClient(info.origin)
  t.after(() => { host.ws.close(); guest.ws.close() })

  const createdP = waitFor(host.ws, m => m.t === 'joined')
  host.ws.send(JSON.stringify({ t: 'create', creatorKey: keys.k1.key, name: 'Host', setup: { sector: 0, sky: 0, weather: 0, raceMinutes: 5 } }))
  const created = await createdP

  const joinedP = waitFor(guest.ws, m => m.t === 'joined')
  guest.ws.send(JSON.stringify({ t: 'join', code: created.room.code, name: 'MobileGuest' }))
  await joinedP

  const hStart = waitFor(host.ws, m => m.t === 'started')
  const gStart = waitFor(guest.ws, m => m.t === 'started')
  host.ws.send(JSON.stringify({ t: 'start' }))
  await Promise.all([hStart, gStart])

  const hBack = waitFor(host.ws, m => m.t === 'returned_lobby')
  const gBack = waitFor(guest.ws, m => m.t === 'returned_lobby')
  host.ws.send(JSON.stringify({ t: 'return_lobby' }))
  const [rbH, rbG] = await Promise.all([hBack, gBack])
  assert.equal(rbH.room.phase, 'lobby')
  assert.equal(rbG.room.phase, 'lobby')
  assert.equal(rbH.room.playerCount, 2)
  assert.equal(rbH.room.code, created.room.code)
})

test('Crossing finish line (flags & 4) automatically ranks everyone and returns all players to lobby', async t => {
  const { info, keys } = await makeServer(t)
  const host = await openClient(info.origin)
  const guest = await openClient(info.origin)
  t.after(() => { host.ws.close(); guest.ws.close() })

  const createdP = waitFor(host.ws, m => m.t === 'joined')
  host.ws.send(JSON.stringify({ t: 'create', creatorKey: keys.k1.key, name: 'Host', setup: { sector: 0, sky: 0, weather: 0, raceMinutes: 5 } }))
  const created = await createdP

  const joinedP = waitFor(guest.ws, m => m.t === 'joined')
  guest.ws.send(JSON.stringify({ t: 'join', code: created.room.code, name: 'WinnerGuest' }))
  await joinedP

  const hStart = waitFor(host.ws, m => m.t === 'started')
  const gStart = waitFor(guest.ws, m => m.t === 'started')
  host.ws.send(JSON.stringify({ t: 'start' }))
  await Promise.all([hStart, gStart])

  const hEnd = waitFor(host.ws, m => m.t === 'race_end')
  const gEnd = waitFor(guest.ws, m => m.t === 'race_end')
  // Guest sends finished flag (4) at the finish line
  guest.ws.send(JSON.stringify({ t: 's', s: sampleState(23999, 0, 30, 1, 2, 0).map((v, i) => i === 13 ? 4 : v) }))
  const [eH, eG] = await Promise.all([hEnd, gEnd])
  assert.equal(eH.room.phase, 'lobby')
  assert.equal(eG.room.phase, 'lobby')
  assert.equal(eH.results.podium[0].name, 'WinnerGuest')
  assert.equal(eH.results.podium[0].gained, 25)
})
