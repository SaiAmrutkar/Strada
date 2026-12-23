// Real browser end-to-end verification of STRADA 32-player multiplayer & solo preservation.
// Starts unified mp-server serving dist/, opens real Chromium contexts, tests:
// 1. Solo mode boots & loads cleanly with zero errors
// 2. Private Room creation using a valid hashed creator key (verified server-side)
// 3. Second real browser joins using only the room code (no creator key)
// 4. Both drivers enter the shared track and see each other in state.nearby / renderer pool
// 5. Quick Match works cleanly with two real browsers
//
// Run: node tools/check-mp-browser.mjs

import { chromium } from 'playwright'
import { createMultiplayerServer } from '../mp-server/index.js'
import { CreatorKeyStore } from '../mp-server/keys.js'
import { resolve } from 'node:path'

const keyStore = new CreatorKeyStore({ persist: false })
const [tempKey] = keyStore.generateBatch({ count: 1, labelPrefix: 'browser-e2e' })

const server = createMultiplayerServer({
  port: 0,
  host: '127.0.0.1',
  staticDir: resolve('dist'),
  keyStore,
  snapshotHz: 15,
  maxPlayers: 32,
})

const info = await server.listen()
let browser

console.log(`\n=== STRADA REAL BROWSER E2E CHECK ===`)
console.log(`Origin: ${info.origin}`)

try {
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'],
  })

  const errors = []
  const watch = (page, label) => {
    page.on('pageerror', e => errors.push(`[${label}] pageerror: ${e.message}`))
    page.on('console', m => {
      if (m.type() === 'error') errors.push(`[${label}] console.error: ${m.text()}`)
    })
  }

  const ctxA = await browser.newContext({ viewport: { width: 960, height: 540 } })
  const ctxB = await browser.newContext({ viewport: { width: 960, height: 540 } })
  const wantShots = process.argv.includes('--shots')
  const pageA = await ctxA.newPage()
  const pageB = await ctxB.newPage()
  watch(pageA, 'Host')
  watch(pageB, 'Guest')

  // 1. Load both browsers with diagnostics enabled so we can inspect app state
  await Promise.all([
    pageA.goto(`${info.origin}/?diagnostics=1`),
    pageB.goto(`${info.origin}/?diagnostics=1`),
  ])
  await Promise.all([
    pageA.waitForFunction(() => window.ready === true, null, { timeout: 90000 }),
    pageB.waitForFunction(() => window.ready === true, null, { timeout: 90000 }),
  ])
  console.log('1. Both browsers loaded STRADA cleanly.')

  // Verify Solo mode works (HUD pill appears after non-blocking status check)
  await pageA.waitForFunction(() => !document.getElementById('mpBar')?.hidden, null, { timeout: 10000 })
  const soloCheck = await pageA.evaluate(() => ({
    ready: window.ready,
    hasMp: Boolean(window.app?.mp?.online),
    barVisible: !document.getElementById('mpBar')?.hidden,
    carId: window.state.carId,
    d: window.state.d,
  }))
  console.log('2. Solo boot check:', soloCheck)
  if (!soloCheck.hasMp || !soloCheck.barVisible) throw new Error('Multiplayer HUD pill missing!')

  const click = async (page, selector) => {
    await page.waitForSelector(selector, { state: 'visible', timeout: 10000 })
    await page.evaluate(sel => document.querySelector(sel).click(), selector)
  }

  // 2. Host opens Private Room -> Create Room -> verifies key server-side -> creates room
  await pageA.evaluate(() => {
    window.app.menu.show('mpPrivate')
    window.app.mp.privateTab = 'create'
    window.app.mp.name = 'AshHost'
    window.app.menu.build()
  })
  if (wantShots) await pageA.screenshot({ path: 'C:/Users/saiam/.gemini/antigravity/brain/a0de717a-f3d7-458b-a042-e9de05098cee/scratch/mp-private-create.png' })
  await pageA.evaluate(k => {
    const el = document.getElementById('mpCreatorKey')
    el.value = k
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, tempKey.key)
  await click(pageA, '[data-action="mp-verify-key"]')
  await pageA.waitForSelector('.mpKeyBadge', { timeout: 10000 })
  await click(pageA, '[data-action="mp-create"]')
  await pageA.waitForSelector('.roomCode', { timeout: 10000 })
  if (wantShots) await pageA.screenshot({ path: 'C:/Users/saiam/.gemini/antigravity/brain/a0de717a-f3d7-458b-a042-e9de05098cee/scratch/mp-lobby-host.png' })

  const roomCode = await pageA.evaluate(() => window.app.mp.room?.code)
  console.log(`3. Private room created: ${roomCode}`)

  // 3. Guest joins using ONLY the room code (no creator key!)
  await pageB.evaluate(code => {
    window.app.menu.show('mpPrivate')
    window.app.mp.privateTab = 'join'
    window.app.mp.name = 'SaiGuest'
    window.app.mp.joinCode = code
    window.app.menu.build()
  }, roomCode)
  await click(pageB, '[data-action="mp-join"]')
  await pageB.waitForSelector('.mpRoster', { timeout: 10000 })
  await pageA.waitForFunction(() => window.app.mp.room?.playerCount === 2, null, { timeout: 10000 })
  console.log('4. Guest joined room without creator key (roster 2/32).')

  // 4. Host starts session; both enter shared track & see each other!
  await click(pageA, '[data-action="mp-start"]')
  await Promise.all([
    pageA.waitForFunction(() => Boolean(window.state.mp) && !window.app.menu.page, null, { timeout: 6000 }),
    pageB.waitForFunction(() => Boolean(window.state.mp) && !window.app.menu.page, null, { timeout: 6000 }),
  ])

  // Wait for live state snapshots AND a SwiftShader render frame to place peer in s.nearby & trafficPool
  // (SwiftShader software WebGL takes ~15-40s to render the first live driving frame across 2 tabs.)
  try {
    await Promise.all([
      pageA.waitForFunction(() => window.state.nearby.some(t => t.multi) && [...window.game.trafficPool.keys()].some(t => t.multi), null, { timeout: 90000 }),
      pageB.waitForFunction(() => window.state.nearby.some(t => t.multi) && [...window.game.trafficPool.keys()].some(t => t.multi), null, { timeout: 90000 }),
    ])
  } catch (e) {
    const diagA = await pageA.evaluate(() => ({
      mode: window.state.mode, d: window.state.d, menu: window.app.menu.page,
      peers: [...(window.state.mp?.peers.values() || [])].map(p => ({ slot: p.slot, d: p.d, active: p.active, multi: p.multi, hasTarget: !!p.target, age: p.age })),
      nearby: window.state.nearby.map(t => ({ d: t.d, multi: t.multi, active: t.active, remote: t.remote, id: t.id })),
      pool: [...window.game.trafficPool.keys()].map(t => ({ d: t.d, multi: t.multi, active: t.active, remote: t.remote, id: t.id })),
    }))
    const diagB = await pageB.evaluate(() => ({
      mode: window.state.mode, d: window.state.d, menu: window.app.menu.page,
      peers: [...(window.state.mp?.peers.values() || [])].map(p => ({ slot: p.slot, d: p.d, active: p.active, multi: p.multi, hasTarget: !!p.target, age: p.age })),
      nearby: window.state.nearby.map(t => ({ d: t.d, multi: t.multi, active: t.active, remote: t.remote, id: t.id })),
      pool: [...window.game.trafficPool.keys()].map(t => ({ d: t.d, multi: t.multi, active: t.active, remote: t.remote, id: t.id })),
    }))
    console.error('DIAG HOST:', JSON.stringify(diagA, null, 2))
    console.error('DIAG GUEST:', JSON.stringify(diagB, null, 2))
    console.error('ERRORS SO FAR:', errors)
    throw e
  }
  const syncA = await pageA.evaluate(() => ({
    mode: window.state.mode,
    mpPeers: window.state.mp?.peers.size || 0,
    nearbyMulti: window.state.nearby.filter(t => t.multi).length,
    renderedMulti: [...window.game.trafficPool.keys()].filter(t => t.multi).length,
  }))
  const syncB = await pageB.evaluate(() => ({
    mode: window.state.mode,
    mpPeers: window.state.mp?.peers.size || 0,
    nearbyMulti: window.state.nearby.filter(t => t.multi).length,
    renderedMulti: [...window.game.trafficPool.keys()].filter(t => t.multi).length,
    tagNodes: document.querySelectorAll('#mpTags .mpTagPin').length,
  }))
  console.log('5. Live driving sync Host:', syncA)
  console.log('6. Live driving sync Guest:', syncB)
  if (wantShots) await pageB.screenshot({ path: 'C:/Users/saiam/.gemini/antigravity/brain/a0de717a-f3d7-458b-a042-e9de05098cee/scratch/mp-driving-guest.png' })
  if (syncA.renderedMulti < 1 || syncB.renderedMulti < 1) {
    throw new Error(`Expected renderedMulti >= 1 on both clients! Host=${JSON.stringify(syncA)}, Guest=${JSON.stringify(syncB)}`)
  }

  // 5. Both leave cleanly and verify Quick Match places both into SAME public room!
  await pageA.evaluate(() => window.app.mp.leaveSession(false))
  await pageB.evaluate(() => window.app.mp.leaveSession(false))
  await pageA.waitForTimeout(300)

  await pageA.evaluate(() => window.app.mp.startQuickMatch())
  await pageA.waitForFunction(() => Boolean(window.state.mp) && window.app.mp.room?.mode === 'public', null, { timeout: 6000 })
  await pageB.evaluate(() => window.app.mp.startQuickMatch())
  await pageB.waitForFunction(() => Boolean(window.state.mp) && window.app.mp.room?.mode === 'public', null, { timeout: 6000 })
  await pageA.waitForTimeout(800)

  const qA = await pageA.evaluate(() => ({ code: window.app.mp.room?.code, count: window.app.mp.room?.playerCount }))
  const qB = await pageB.evaluate(() => ({ code: window.app.mp.room?.code, count: window.app.mp.room?.playerCount }))
  console.log('7. Quick Match rooms:', { host: qA, guest: qB })
  if (!qA.code || qA.code !== qB.code) throw new Error('Quick Match placed players in different rooms!')

  if (errors.length) {
    console.warn('Browser errors captured:', errors)
    throw new Error(`Browser errors detected (${errors.length})`)
  }
  console.log('\n=== REAL BROWSER E2E CHECK PASSED (ZERO ERRORS) ===\n')
} finally {
  await browser?.close()
  await server.close()
}
