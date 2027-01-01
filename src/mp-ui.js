// High-level STRADA Multiplayer UI & flow controller.
// Supports Quick Match (public up to 32 players) and Private Rooms (creator-key gated creation, code join).

import { MpClient, arrivalRoom, formatRoomCode, normalizeRoomCode, savePlayerName, savedPlayerName } from './mp-client.js'
import { MultiSession } from './mp-sync.js'
import { scanCode } from './invite-qr.js'
import { sections, STAGE, LENGTH, clamp, roadPoint } from './route.js'
import { lineup } from './motor.js'
import { weatherNames } from './climate.js'
import { icon } from './icons.js'
import { DRIVER_PORTRAITS } from './progress.js'
import { Vector3 } from 'three'

const SKY_NAMES = ['Journey', 'Afternoon', 'Sunset']
const raceModeLabel = m => (m > 0 ? `Race · ${m} min` : 'Free Drive')
const fmtClock = ms => {
  const sec = Math.max(0, Math.ceil(ms / 1000))
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`
}
const _tagWorld = new Vector3()
const _tagNdc = new Vector3()

const $ = id => document.getElementById(id)
const row = (action, label, art, primary = false, right = '') =>
  `<button data-action="mp-${action}" class="row duplex${primary ? ' entry' : ''}">${icon(art)}<span>${label}</span>${right ? `<span class="end">${right}</span>` : ''}</button>`

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]))
}

export class MultiplayerController {
  constructor(app, staging = false) {
    this.app = app
    this.online = !staging && /^https?:$/.test(location.protocol)
    this.name = savedPlayerName() || 'Driver'
    this.sector = 0
    this.sky = 0
    this.weather = 0
    this.raceMinutes = 0
    this.privateTab = 'join' // 'join' | 'create'
    this.creatorKey = ''
    this.unlockedKey = null  // { label, remaining, expiresAt }
    this.joinCode = ''
    this.accessUnlocked = !this.online || (() => {
      try { return sessionStorage.getItem('strada-access-ok') === '1' } catch { return false }
    })()
    this.accessPass = ''
    this.notice = ''
    this.noticeTone = 'info' // 'info' | 'warn' | 'ok'
    this.searchState = ''    // '' | 'searching' | 'connecting' | 'loading' | 'connected'
    this.busy = false
    this.showRoster = false
    this.sideTab = 'drivers' // 'drivers' | 'board'
    this.serverStatus = null
    this.session = null
    this.startedRoomCode = ''
    this.searchTimeout = null
    this.tagNodes = []
    this.client = new MpClient({
      onConnection: state => this.handleConnection(state),
      onJoined: msg => this.handleJoined(msg),
      onRoom: room => this.handleRoom(room),
      onStarted: msg => {
        this.app.progress?.unlock('mp_race', (m, t) => this.app.hud.toast(m, t))
        this.handleStarted(msg)
      },
      onRaceEnd: msg => this.handleRaceEnd(msg),
      onReturnedLobby: msg => this.handleReturnedLobby(msg),
      onSnapshot: (batch, ts) => this.session?.applySnapshot(batch, ts),
      onPlayerLeft: msg => this.session?.removeSlot(msg.slot),
      onEnded: reason => this.handleEnded(reason),
      onError: err => this.handleError(err),
    })

    if (this.online) {
      const code = arrivalRoom(location.hash || '')
      if (code) {
        this.joinCode = code
        this.privateTab = 'join'
        this.inboundJoin = true
        try { history.replaceState(null, '', location.pathname + location.search) } catch {}
      }
    }
  }

  get active() {
    return Boolean(this.app.state.mp)
  }

  get room() {
    return this.client.room
  }

  get setup() {
    return this.client.room?.setup || null
  }

  get isOwner() {
    return Boolean(this.room && this.room.ownerId === this.client.playerId)
  }

  get inviteUrl() {
    if (!this.room?.code) return ''
    return `${location.origin}${location.pathname}#room=${this.room.code}`
  }

  async ready() {
    if (!this.online) return
    // Non-blocking background check so solo mode never stalls if server is offline
    this.client.checkStatus().then(st => {
      this.serverStatus = st
      this.updateCornerPill()
    }).catch(() => {})
    if (this.inboundJoin) {
      this.app.menu.show('mpPrivate')
    }
  }

  profile() {
    const p = this.app.prefs
    const id = this.app.state.carId
    return {
      name: this.name || 'Driver',
      plate: this.app.progress?.data?.plate || 'STRADA',
      carId: id,
      tint: p.paints[id] ?? 0,
      design: p.designs[id] ?? [0, 0, 0],
    }
  }

  setNotice(text, tone = 'info') {
    this.notice = text
    this.noticeTone = tone
    this.refreshPage()
  }

  refreshPage() {
    const page = this.app.menu.page
    if (page && page.startsWith('mp')) {
      this.app.menu.build()
    }
    this.updateCornerPill()
  }

  updateCornerPill() {
    const pill = $('mpBar')
    if (!pill) return
    const s = this.app.state
    if (s.mp && this.room) {
      const count = this.room.playerCount || this.session?.activeCount() || 1
      const maxP = this.room.maxPlayers || 32
      const tag = this.room.mode === 'private' ? `Private · ${this.room.code}` : 'Quick Match'
      const ping = this.client.rtt > 0 ? ` · ${Math.round(this.client.rtt)} ms` : ''
      const raceLeft = this.room.raceEndsAt ? ` · ${fmtClock(this.room.raceEndsAt - this.client.clock)}` : ''
      let rankText = ''
      if (this.session && count > 1) {
        const board = this.session.standings(s)
        const idx = board.findIndex(r => r.me)
        if (idx >= 0) {
          const place = idx + 1
          const ord = place === 1 ? '1st' : place === 2 ? '2nd' : place === 3 ? '3rd' : `${place}th`
          const gapM = place > 1 ? Math.round(board[0].d - s.d) : 0
          rankText = gapM > 1 ? ` · ${ord} (-${gapM}m)` : ` · ${ord}`
        }
      }
      const draftTag = s.drafting ? ' · DRAFT' : ''
      pill.hidden = false
      pill.innerHTML = `<span class="mpDot on"></span><strong>${esc(tag)}</strong><span>${count}/${maxP}${rankText}${raceLeft}${draftTag}${ping}</span>`
      return
    }
    if (this.online && !s.racing && !s.competing && !s.pair) {
      pill.hidden = false
      const players = this.serverStatus?.online && this.serverStatus.activePlayers > 0
        ? ` · ${this.serverStatus.activePlayers} online` : ''
      pill.innerHTML = `<span class="mpDot${this.serverStatus?.online ? ' ready' : ''}"></span><strong>Multiplayer</strong><span>${players ? players.slice(3) : 'Play online'}</span>`
      return
    }
    pill.hidden = true
  }

  handleConnection(state) {
    if (state === 'reconnecting') {
      this.app.hud.toast('Reconnecting to multiplayer…', 2.5)
    } else if (state === 'connected' && this.searchState === 'connecting') {
      this.searchState = 'loading'
      this.refreshPage()
    }
  }

  handleJoined(msg) {
    clearTimeout(this.searchTimeout)
    this.busy = false
    const room = msg.room
    if (!this.session || this.startedRoomCode !== room.code) {
      this.session = new MultiSession(this.client)
      this.startedRoomCode = room.code
    }
    this.session.syncRoster(room)
    if (room.phase === 'driving') {
      this.searchState = 'connected'
      this.enterTrack(room)
    } else {
      this.searchState = ''
      this.notice = msg.keyInfo
        ? `Room ${room.code} created. Share the code with friends.`
        : `Joined room ${room.code}. Waiting for host to start.`
      this.noticeTone = 'ok'
      this.app.menu.show('mpLobby')
    }
    this.updateCornerPill()
  }

  handleRoom(room) {
    this.session?.syncRoster(room)
    if (this.app.menu.page === 'mpLobby') this.app.menu.build()
    this.updateCornerPill()
  }

  handleStarted(msg) {
    this.session?.syncRoster(msg.room)
    this.enterTrack(msg.room)
  }

  handleRaceEnd(msg) {
    const winner = msg.results?.podium?.[0]
    const me = (msg.results?.podium || []).find(p => p.id === this.client.playerId)
    if (this.app.progress) {
      const reward = me?.place === 1 ? 150 : me?.place === 2 ? 100 : me?.place === 3 ? 75 : 40
      this.app.progress.addCoins(reward, (m, t) => this.app.hud.toast(m, t))
      if (me && me.place <= 3) this.app.progress.unlock('podium', (m, t) => this.app.hud.toast(m, t))
    }
    this.notice = winner
      ? `Round ${msg.results.round} finished! Winner: ${winner.name} (+${winner.gained} pts)`
      : `Round ${msg.results?.round || 1} finished!`
    this.noticeTone = 'ok'
    this.startedRoomCode = ''
    this.app.state.mp = null
    this.app.state.finished = false
    this.hideTags()
    this.session?.syncRoster(msg.room)
    this.app.menu.show('mpLobby')
    this.updateCornerPill()
  }

  handleReturnedLobby(msg) {
    this.notice = 'Returned to room lobby. Ready for next race or Free Drive!'
    this.noticeTone = 'info'
    this.startedRoomCode = ''
    this.app.state.mp = null
    this.app.state.finished = false
    this.hideTags()
    this.session?.syncRoster(msg.room)
    this.app.menu.show('mpLobby')
    this.updateCornerPill()
  }

  handleFinish() {
    const a = this.app
    a.hud.toast('Reached Punta Stella! Returning everyone to lobby…', 3.2)
    // Send one final frame with the finished flag (4) so the server immediately
    // ranks everyone and brings the entire room back to the lobby automatically.
    if (this.session) {
      this.client.sendState(this.session.encodeLocal({ ...a.state, finished: true }, a.prefs, false))
    }
    a.state.finished = false
    if (this.room?.mode === 'private' && this.isOwner) {
      setTimeout(() => {
        if (this.room?.phase === 'driving') this.client.returnToLobby()
      }, 600)
    } else {
      a.menu.show('mpLobby')
    }
  }

  enterTrack(room) {
    const a = this.app
    const s = a.state
    if (!this.session) this.session = new MultiSession(this.client)
    this.session.syncRoster(room)
    const alreadyDrivingSame = s.mp && this.startedRoomCode === room.code
    if (alreadyDrivingSame) {
      a.menu.close()
      this.updateCornerPill()
      return
    }
    this.startedRoomCode = room.code
    s.mp = this.session
    const slot = this.client.slot >= 0 ? this.client.slot : 0
    const rowIdx = Math.floor(slot / 2)
    const col = slot % 2
    const baseD = (room.setup?.sector ?? 0) * STAGE
    const spawnD = clamp(baseD + rowIdx * 9.5, 0, LENGTH - 60)
    a.restart(spawnD, 'multi')
    s.l = col === 0 ? -1.75 : 1.75
    this.session.resetCar()
    this.session.lastSend = 0
    this.client.sendState(this.session.encodeLocal(s, a.prefs, false))
    s.updateTraffic(0)
    this.searchState = 'connected'
    this.showRoster = false
    a.audio.cue('confirm')
    const label = room.mode === 'private'
      ? `Private room ${room.code} · ${room.playerCount}/${room.maxPlayers}`
      : `Quick Match · ${room.playerCount}/${room.maxPlayers} drivers`
    a.hud.toast(label, 3.2)
    this.updateCornerPill()
  }

  handleError(err) {
    clearTimeout(this.searchTimeout)
    this.busy = false
    this.searchState = ''
    if (err.code?.startsWith('key_')) {
      this.unlockedKey = null
    }
    this.setNotice(err.message || 'Multiplayer request failed.', 'warn')
  }

  handleEnded(reason) {
    clearTimeout(this.searchTimeout)
    const a = this.app
    const wasDriving = Boolean(a.state.mp)
    const d = a.state.d
    this.busy = false
    this.searchState = ''
    this.session = null
    this.startedRoomCode = ''
    this.showRoster = false
    this.hideTags()
    a.state.mp = null
    if (wasDriving) {
      a.restart(Math.min(d, LENGTH - 7), 'drive')
      a.hud.toast(reason || 'Returned to solo drive.', 3.2)
    } else if (a.menu.page === 'mpLobby') {
      this.notice = reason || 'Disconnected from multiplayer.'
      this.noticeTone = 'warn'
      a.menu.show('mpPrivate')
    } else {
      this.setNotice(reason || 'Disconnected from multiplayer.', 'warn')
    }
    this.refreshStatus()
    this.updateCornerPill()
  }

  refreshStatus() {
    if (!this.online) return
    this.client.checkStatus().then(st => {
      this.serverStatus = st
      this.updateCornerPill()
    }).catch(() => {})
  }

  hideTags() {
    const box = $('mpTags')
    if (box && !box.hidden) box.hidden = true
  }

  drawTags(visible) {
    const box = $('mpTags')
    if (!box) return
    const s = this.app.state
    const g = this.app.game
    if (!visible || !s.mp || !g?.camera) {
      box.hidden = true
      return
    }
    const cam = g.camera
    const w = g.canvas.clientWidth || innerWidth
    const h = g.canvas.clientHeight || innerHeight
    const list = s.mp.list
    const maxTags = 12
    let used = 0
    for (let i = 0; i < list.length && used < maxTags; i++) {
      const peer = list[i]
      if (!peer.active) continue
      const gap = Math.abs(peer.d - s.d)
      if (gap > 220) break
      roadPoint(peer.d, peer.l, 1.95, _tagWorld)
      _tagNdc.copy(_tagWorld).project(cam)
      if (_tagNdc.z < -1 || _tagNdc.z > 1) continue
      const x = (_tagNdc.x * 0.5 + 0.5) * w
      const y = (-_tagNdc.y * 0.5 + 0.5) * h
      if (x < -40 || x > w + 40 || y < -20 || y > h + 20) continue
      let el = this.tagNodes[used]
      if (!el) {
        el = document.createElement('span')
        el.className = 'mpTagPin'
        box.appendChild(el)
        this.tagNodes[used] = el
      }
      el.hidden = false
      el.classList.toggle('owner', Boolean(peer.owner))
      el.classList.toggle('paused', Boolean(peer.paused))
      const label = peer.paused ? `${peer.name} (paused)` : `${peer.name} · ${Math.round(gap)}m`
      if (el.textContent !== label) el.textContent = label
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-100%)`
      used++
    }
    for (let i = used; i < this.tagNodes.length; i++) {
      this.tagNodes[i].hidden = true
    }
    box.hidden = used === 0
  }

  tick(now) {
    const a = this.app
    const s = a.state
    if (!s.mp || !this.room) return
    s.mp.maybeSend(s, a.prefs, Boolean(a.menu.page || document.hidden), now)
  }

  checkpoint() {
    // Graceful cleanup hint only; keep socket open while tab is briefly hidden
  }

  statusText() {
    if (!this.room || !this.session) return ''
    const n = this.room.playerCount || this.session.activeCount()
    const maxP = this.room.maxPlayers || 32
    const tag = this.room.mode === 'private' ? this.room.code : 'Public'
    const ping = this.client.rtt > 0 ? ` · ${Math.round(this.client.rtt)} ms` : ''
    return `${tag} · ${n}/${maxP}${ping}`
  }

  regroup() {
    const a = this.app, s = a.state
    if (!s.mp) return
    const target = s.mp.nearestPeer(s.d)
    if (!target) {
      a.hud.toast('No other active driver nearby.', 2)
      return
    }
    const mp = s.mp
    const station = clamp(target.d - 12, 0, LENGTH - 10)
    a.restart(station, 'multi')
    s.mp = mp
    s.l = target.l >= 0 ? -1.75 : 1.75
    mp.resetCar()
    a.hud.toast(`Regrouped near ${target.name}`, 2)
  }

  leaveSession(closeForAll = false) {
    const a = this.app
    const d = a.state.d
    const wasDriving = Boolean(a.state.mp)
    clearTimeout(this.searchTimeout)
    if (closeForAll && this.isOwner) this.client.closeRoom()
    else this.client.leave()
    this.busy = false
    this.searchState = ''
    this.session = null
    this.startedRoomCode = ''
    this.showRoster = false
    this.hideTags()
    a.state.mp = null
    if (wasDriving) {
      a.restart(Math.min(d, LENGTH - 7), 'drive')
      a.hud.toast('Back in solo drive', 2.2)
    } else {
      a.menu.show('pause')
    }
    this.refreshStatus()
    this.updateCornerPill()
  }

  cancelSearch() {
    clearTimeout(this.searchTimeout)
    this.client.leave()
    this.busy = false
    this.searchState = ''
    this.notice = 'Search cancelled.'
    this.noticeTone = 'info'
    this.refreshPage()
  }

  async startQuickMatch() {
    if (!this.online) {
      this.setNotice('Open the online edition of Strada to play Quick Match.', 'warn')
      return
    }
    this.readNameInput()
    this.notice = ''
    this.busy = true
    this.searchState = 'searching'
    this.app.menu.show('mpQuick')
    clearTimeout(this.searchTimeout)
    this.searchTimeout = setTimeout(() => {
      if (this.searchState === 'searching' || this.searchState === 'connecting') {
        this.client.leave()
        this.busy = false
        this.searchState = ''
        this.setNotice('Matchmaking timed out. Please try again.', 'warn')
      }
    }, 18000)
    try {
      this.searchState = 'connecting'
      this.refreshPage()
      await this.client.quickMatch(this.profile())
    } catch (e) {
      clearTimeout(this.searchTimeout)
      this.busy = false
      this.searchState = ''
      this.setNotice(e?.message || 'Multiplayer server is unavailable. Solo Drive still works.', 'warn')
    }
  }

  async verifyKey() {
    const input = $('mpCreatorKey')
    const raw = (input?.value ?? this.creatorKey).trim()
    this.creatorKey = raw
    if (raw.length < 4) {
      this.setNotice('Enter your creator access key first.', 'warn')
      input?.focus()
      return
    }
    this.busy = true
    this.notice = 'Verifying creator key…'
    this.noticeTone = 'info'
    this.refreshPage()
    const res = await this.client.verifyCreatorKey(raw)
    this.busy = false
    if (!res.valid) {
      this.unlockedKey = null
      this.setNotice(res.error || 'Invalid creator key.', 'warn')
      return
    }
    this.unlockedKey = { label: res.label, remaining: res.remaining, expiresAt: res.expiresAt }
    this.notice = `Key verified (${res.label}). Choose your setup and create the room.`
    this.noticeTone = 'ok'
    this.refreshPage()
  }

  async createPrivate() {
    this.readNameInput()
    if (!this.creatorKey) {
      this.setNotice('Verify a valid creator key first.', 'warn')
      return
    }
    this.busy = true
    this.notice = 'Creating private room…'
    this.noticeTone = 'info'
    this.refreshPage()
    try {
      await this.client.createRoom(this.creatorKey, {
        sector: this.sector,
        sky: this.sky,
        weather: this.weather,
        raceMinutes: this.raceMinutes,
      }, this.profile())
    } catch (e) {
      this.busy = false
      this.setNotice(e?.message || 'Could not reach the multiplayer server.', 'warn')
    }
  }

  async joinPrivate() {
    this.readNameInput()
    const input = $('mpRoomCode')
    const code = normalizeRoomCode(input?.value ?? this.joinCode)
    if (!code) {
      this.setNotice('Enter a valid 6-character room code.', 'warn')
      input?.focus()
      return
    }
    this.joinCode = code
    this.busy = true
    this.notice = `Joining ${formatRoomCode(code)}…`
    this.noticeTone = 'info'
    this.refreshPage()
    try {
      await this.client.joinRoom(code, this.profile())
    } catch (e) {
      this.busy = false
      this.setNotice(e?.message || 'Could not reach the multiplayer server.', 'warn')
    }
  }

  readNameInput() {
    const el = $('mpPlayerName')
    if (el) this.name = savePlayerName(el.value) || 'Driver'
  }

  async copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text)
      this.setNotice(`${label} copied!`, 'ok')
    } catch {
      this.setNotice(`Select and copy: ${text}`, 'info')
    }
  }

  async act(name, step = 1) {
    const a = this.app
    if (name === 'unlock-access') {
      const el = $('mpAccessPass')
      const pass = (el?.value ?? this.accessPass).trim()
      this.accessPass = pass
      if (!pass) { this.setNotice('Enter the access password.', 'warn'); el?.focus(); return }
      this.busy = true
      this.notice = 'Checking access…'
      this.noticeTone = 'info'
      this.refreshPage()
      const res = await this.client.verifyAccessPass(pass)
      this.busy = false
      if (!res.valid) {
        this.setNotice(res.error || 'Incorrect access password.', 'warn')
        return
      }
      this.accessUnlocked = true
      this.accessPass = ''
      this.notice = ''
      try { sessionStorage.setItem('strada-access-ok', '1') } catch {}
      this.refreshPage()
      return
    }
    if (name === 'open-quick') { await this.startQuickMatch(); return }
    if (name === 'open-private') {
      this.notice = ''
      a.menu.go('mpPrivate')
      return
    }
    if (name === 'open-lobby') {
      a.menu.go('mpLobby')
      return
    }
    if (name === 'cancel-search') { this.cancelSearch(); return }
    if (name === 'side-drivers') { this.sideTab = 'drivers'; this.refreshPage(); return }
    if (name === 'side-board') { this.sideTab = 'board'; this.refreshPage(); return }
    if (name === 'tab-join') { this.privateTab = 'join'; this.notice = ''; this.refreshPage(); return }
    if (name === 'tab-create') { this.privateTab = 'create'; this.notice = ''; this.refreshPage(); return }
    if (name === 'verify-key') { await this.verifyKey(); return }
    if (name === 'lock-key') { this.unlockedKey = null; this.creatorKey = ''; this.notice = ''; this.refreshPage(); return }
    if (name === 'create') { await this.createPrivate(); return }
    if (name === 'join') { await this.joinPrivate(); return }
    if (name === 'start') { this.client.startSession(); return }
    if (name === 'start-free') {
      if (this.room && this.isOwner) {
        this.raceMinutes = 0
        this.client.updateSetup({ ...this.room.setup, raceMinutes: 0 })
        this.client.startSession()
      }
      return
    }
    if (name === 'back-lobby') {
      if (this.room && this.isOwner) this.client.returnToLobby()
      return
    }
    if (name === 'leave') { this.leaveSession(false); return }
    if (name === 'close-room') { this.leaveSession(true); return }
    if (name === 'regroup') { this.regroup(); return }
    if (name === 'copy-code' && this.room) { await this.copyText(this.room.code, 'Room code'); return }
    if (name === 'copy-link' && this.room) { await this.copyText(this.inviteUrl, 'Invite link'); return }
    if (name === 'share' && this.room) {
      try { await navigator.share({ title: `Strada · Room ${this.room.code}`, url: this.inviteUrl }) }
      catch (e) { if (e.name !== 'AbortError') await this.copyText(this.inviteUrl, 'Invite link') }
      return
    }
    if (name.startsWith('kick-')) {
      this.client.kick(name.slice(5))
      return
    }
    if (name === 'sector') {
      this.sector = (this.sector + step + sections.length) % sections.length
      if (this.room && this.isOwner && this.room.phase === 'lobby') {
        this.client.updateSetup({ ...this.room.setup, sector: this.sector })
      }
      this.refreshPage()
      return
    }
    if (name === 'sky') {
      const cur = this.room && this.isOwner ? (this.room.setup?.sky ?? this.sky) : this.sky
      this.sky = (cur + step + SKY_NAMES.length) % SKY_NAMES.length
      if (this.room && this.isOwner && this.room.phase === 'lobby') {
        this.client.updateSetup({ ...this.room.setup, sky: this.sky })
      }
      this.refreshPage()
      return
    }
    if (name === 'weather') {
      const cur = this.room && this.isOwner ? (this.room.setup?.weather ?? this.weather) : this.weather
      this.weather = (cur + step + weatherNames.length) % weatherNames.length
      if (this.room && this.isOwner && this.room.phase === 'lobby') {
        this.client.updateSetup({ ...this.room.setup, weather: this.weather })
      }
      this.refreshPage()
      return
    }
    if (name === 'mode') {
      const cur = this.room && this.isOwner ? (this.room.setup?.raceMinutes ?? this.raceMinutes) : this.raceMinutes
      this.raceMinutes = clamp(cur + step, 0, 60)
      if (this.room && this.isOwner && this.room.phase === 'lobby') {
        this.client.updateSetup({ ...this.room.setup, raceMinutes: this.raceMinutes })
      }
      this.refreshPage()
      return
    }
    if (name === 'car') {
      this.readNameInput()
      const next = (a.state.carId + step + 3) % 3
      await a.select(next)
      if (this.room) this.client.updateProfile(this.profile())
      this.refreshPage()
    }
  }

  markup(page, adjust) {
    const noticeHtml = this.notice
      ? `<p class="driveMessage mpNotice ${this.noticeTone}" role="status">${esc(this.notice)}</p>` : ''
    const carRow = adjust('mp-car', 'My car', lineup[this.app.state.carId].name, 'car')
    const nameField = `<label for="mpPlayerName" class="driveTag">Driver name</label>` +
      `<input id="mpPlayerName" class="mpInput" maxlength="20" placeholder="Your name" value="${esc(this.name)}" autocomplete="nickname">`

    if (!this.online) {
      return `<div class="stack lobbyBody"><p class="driveNote">Open the online edition of Strada to play multiplayer. Solo Drive works offline.</p></div>`
    }

    if (page === 'mpHub') {
      if (this.online && !this.accessUnlocked) {
        return `<div class="stack homeTitleBody">${noticeHtml}` +
          `<p class="homeSubtitle">Private Preview · Access Required</p>` +
          `<div class="homeNav">` +
          `<input id="mpAccessPass" class="mpInput homePassInput" type="password" placeholder="Enter access password" autocomplete="off" spellcheck="false" maxlength="80" value="${esc(this.accessPass)}">` +
          row('unlock-access', this.busy ? 'Checking…' : 'Enter STRADA', 'duoKey', true) +
          `</div></div>`
      }
      const statusText = this.serverStatus?.online
        ? `${this.serverStatus.activePlayers} online · ${this.serverStatus.maxPlayers} max`
        : 'Online ready'
      const prog = this.app.progress
      const xp = prog?.xpProgress || { lv: 1, pct: 0 }
      const coins = prog?.data?.coins ?? 0
      const gUser = prog?.data?.googleUser
      const badgeTxt = gUser ? esc(gUser.name) : esc(this.name || 'Driver')
      const av = DRIVER_PORTRAITS[prog?.data?.avatar || 0] || DRIVER_PORTRAITS[0]
      const topBar = `<header class="hubTopBar" aria-label="Player status">` +
        `<button class="hubProfileChip" data-action="profile" title="Profile & Badges">` +
        `<span class="hubAvatar" style="background:${av.bg}">${av.glyph}</span>` +
        `<span class="hubMeta"><strong>${badgeTxt}</strong><small>LV ${xp.lv}<i class="hubXp"><b style="width:${xp.pct}%"></b></i><b>${coins} ◉</b></small></span>` +
        `</button>` +
        `<div class="hubTopRight">` +
        `<span class="hubOnlinePill"><i class="mpDot${this.serverStatus?.online ? ' ready' : ''}"></i>${esc(statusText)}</span>` +
        `<button class="hubIconBtn" data-action="friends" title="Friends & Google Sign-In">${icon('duo', 17)}</button>` +
        `<button class="hubIconBtn" data-action="leaderboard" title="Leaderboards">${icon('chequers', 17)}</button>` +
        `<button class="hubIconBtn" data-action="settings" title="Settings & Graphics">${icon('tune', 17)}</button>` +
        `</div></header>`
      return `${topBar}<div class="stack homeTitleBody">${noticeHtml}` +
        `<p class="homeSubtitle">Passo Sera · Edition</p>` +
        `<nav class="homeNav" aria-label="Main menu">` +
        row('open-quick', 'Quick Match', 'duo', true) +
        row('open-private', 'Private Room', 'duoKey') +
        `<button data-action="resume" class="row duplex">${icon('resume')}<span>Solo Drive</span></button>` +
        `<button data-action="race" class="row duplex">${icon('chequers')}<span>Race Bots</span></button>` +
        `<button data-action="garage" class="row duplex">${icon('car')}<span>Garage</span></button>` +
        `</nav>` +
        `<div class="homeSubRail" aria-label="More">` +
        `<button data-action="friends">${icon('duo', 15)}<span>Friends</span></button>` +
        `<button data-action="leaderboard">${icon('flag', 15)}<span>Ranks</span></button>` +
        `<button data-action="profile">${icon('check', 15)}<span>Badges</span></button>` +
        `<button data-action="credits">${icon('pin', 15)}<span>Credits</span></button>` +
        `</div></div>`
    }

    if (page === 'mpQuick') {
      const stateLabel = {
        searching: 'Searching for players…',
        connecting: 'Connecting to track server…',
        loading: 'Loading shared track…',
        connected: 'Connected!',
      }[this.searchState] || 'Public matchmaking'
      const onlineInfo = this.serverStatus?.online
        ? `${this.serverStatus.activePlayers} active · up to ${this.serverStatus.maxPlayers} players per track`
        : 'Automatic room selection · up to 32 players per track'
      return `<div class="stack lobbyBody">${noticeHtml}` +
        `<div class="mpStatusCard"><span class="mpPulse${this.searchState ? ' on' : ''}"></span><div><strong>${esc(stateLabel)}</strong><p class="driveNote">${esc(onlineInfo)}</p></div></div>` +
        nameField + carRow +
        (this.searchState
          ? row('cancel-search', 'Cancel search', 'close')
          : row('open-quick', 'Find match', 'duo', true)) +
        `</div>`
    }

    if (page === 'mpPrivate') {
      const tabs = `<div class="mpTabs" role="tablist">` +
        `<button data-action="mp-tab-join" role="tab" aria-selected="${this.privateTab === 'join'}">Join Room</button>` +
        `<button data-action="mp-tab-create" role="tab" aria-selected="${this.privateTab === 'create'}">Create Room</button>` +
        `</div>`
      let body = ''
      if (this.privateTab === 'join') {
        body = nameField +
          `<label for="mpRoomCode" class="driveTag">Room code</label>` +
          `<input id="mpRoomCode" class="mpInput mpCodeInput" placeholder="ABC DEF" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="80" enterkeyhint="go" value="${esc(this.joinCode ? formatRoomCode(this.joinCode) : '')}">` +
          row('join', 'Join room', 'duo', true) + carRow +
          `<p class="driveNote">No creator key is needed to join a friend’s room.</p>`
      } else if (!this.unlockedKey) {
        body = `<label for="mpCreatorKey" class="driveTag">Creator key</label>` +
          `<input id="mpCreatorKey" class="mpInput" type="password" placeholder="Enter your access key" autocomplete="off" spellcheck="false" maxlength="160" value="${esc(this.creatorKey)}">` +
          row('verify-key', this.busy ? 'Verifying…' : 'Unlock Room Creation', 'duoKey', true) +
          `<p class="driveNote">Only room creators need an access key. Keys are verified securely on the server.</p>`
      } else {
        const rem = this.unlockedKey.remaining == null ? 'Unlimited uses' : `${this.unlockedKey.remaining} uses left`
        body = `<div class="mpKeyBadge">${icon('check', 16)}<span>Unlocked · ${esc(this.unlockedKey.label)} (${esc(rem)})</span><button data-action="mp-lock-key">Change</button></div>` +
          nameField +
          adjust('mp-sector', 'Start region', sections[this.sector].name, 'pin') +
          adjust('mp-mode', 'Session mode', raceModeLabel(this.raceMinutes), 'chequers') +
          adjust('mp-sky', 'Time of day', SKY_NAMES[this.sky], 'sun') +
          adjust('mp-weather', 'Weather', weatherNames[this.weather], 'rain') +
          carRow +
          row('create', this.busy ? 'Creating…' : 'Create Private Room', 'duo', true) +
          `<p class="driveNote">Up to 32 drivers on one track. You’ll receive a shareable 6-character code.</p>`
      }
      return `<div class="stack lobbyBody">${tabs}${noticeHtml}${body}</div>`
    }

    if (page === 'mpLobby' && this.room) {
      const r = this.room
      const loc = sections[r.setup?.sector ?? 0]?.name || 'Lago di Sera'
      const skyName = SKY_NAMES[r.setup?.sky ?? 0] || 'Journey'
      const wxName = weatherNames[r.setup?.weather ?? 0] || 'Clear'
      const modeName = raceModeLabel(r.setup?.raceMinutes ?? 0)
      const players = (r.players || []).map(p => {
        const isMe = p.id === this.client.playerId
        const ptsBadge = (r.round > 0 || p.points > 0) ? `<em class="mpTag owner">${p.points || 0} pts</em>` : ''
        const badges = [
          p.plate ? `<em class="mpTag">${esc(p.plate)}</em>` : '',
          p.owner ? '<em class="mpTag owner">Host</em>' : '',
          isMe ? '<em class="mpTag">You</em>' : '',
          ptsBadge,
          !p.connected ? '<em class="mpTag off">Reconnecting</em>' : '',
        ].join('')
        const kickBtn = (this.isOwner && !isMe && r.mode === 'private')
          ? `<button class="mpKick" data-action="mp-kick-${esc(p.id)}" title="Remove player">Remove</button>` : ''
        return `<li class="mpPlayer"><span class="mpDot${p.connected ? ' on' : ''}"></span>` +
          `<span class="mpName">${esc(p.name)}</span>${badges}` +
          `<small class="mpCar">${esc(lineup[p.carId]?.name || 'Car')}</small>${kickBtn}</li>`
      }).join('')

      const qr = r.mode === 'private' ? `<div class="inviteBlock">${scanCode(this.inviteUrl)}<div>` +
        `<span class="driveTag">Room code</span><strong class="roomCode">${esc(formatRoomCode(r.code))}</strong>` +
        `<p class="driveNote">${esc(loc)} · ${r.playerCount}/${r.maxPlayers} drivers</p></div></div>` :
        `<p class="driveLead">Public Track · ${r.playerCount}/${r.maxPlayers} drivers</p>`

      const actions = []
      if (r.mode === 'private') {
        actions.push(row('copy-code', 'Copy code', 'duoCopy'))
        actions.push(row('copy-link', 'Copy invite link', 'duoShare'))
        if (navigator.share) actions.push(row('share', 'Share', 'duoShare'))
      }
      if (r.phase === 'lobby') {
        if (this.isOwner) {
          actions.unshift(row('start', r.round > 0 ? 'Start next race' : 'Start session', 'resume', true))
          if (r.round > 0 && (r.setup?.raceMinutes ?? 0) > 0) {
            actions.push(row('start-free', 'Free Drive (same room)', 'road'))
          }
          actions.push(adjust('mp-mode', 'Session mode', modeName, 'chequers'))
          actions.push(adjust('mp-sector', 'Start region', loc, 'pin'))
          actions.push(adjust('mp-sky', 'Time of day', skyName, 'sun'))
          actions.push(adjust('mp-weather', 'Weather', wxName, 'rain'))
        } else {
          actions.unshift(`<p class="driveNote">Waiting for the room host to start… (${esc(modeName)} · ${esc(loc)} · ${esc(skyName)} · ${esc(wxName)})</p>`)
        }
      } else {
        actions.unshift(row('resume', 'Return to road', 'resume', true))
        actions.push(row('regroup', 'Regroup to nearest', 'duo'))
        if (this.isOwner && r.mode === 'private') {
          actions.push(row('back-lobby', 'Bring everyone to lobby', 'left'))
        }
      }
      if (this.isOwner && r.mode === 'private') {
        actions.push(row('close-room', 'Close room', 'close'))
      }
      actions.push(row('leave', 'Leave room', 'left'))

      const podiumHtml = r.lastResults?.podium?.length
        ? `<div class="mpPodium"><strong>Round ${r.lastResults.round} Results</strong><ol>` +
          r.lastResults.podium.slice(0, 3).map(row => `<li><span>${esc(row.name)}</span><b>+${row.gained} pts</b></li>`).join('') +
          `</ol></div>`
        : ''

      const boardRows = r.phase === 'driving' && this.session
        ? this.session.standings(this.app.state).map((row, idx) =>
          `<li class="mpPlayer mpRankRow"><span class="mpRank">#${idx + 1}</span>` +
          `<span class="mpName">${esc(row.name)}</span>` +
          `${row.me ? '<em class="mpTag">You</em>' : ''}` +
          `<small class="mpCar">${(row.d / 1000).toFixed(2)} km</small></li>`
        ).join('')
        : [...(r.players || [])]
          .sort((a, b) => (b.points || 0) - (a.points || 0) || a.slot - b.slot)
          .map((p, idx) =>
            `<li class="mpPlayer mpRankRow"><span class="mpRank">#${idx + 1}</span>` +
            `<span class="mpDot${p.connected ? ' on' : ''}"></span>` +
            `<span class="mpName">${esc(p.name)}</span>` +
            `${p.id === this.client.playerId ? '<em class="mpTag">You</em>' : ''}` +
            `<small class="mpPts">${p.points || 0} pts</small></li>`
          ).join('')

      const sideTabs = `<div class="mpSideTabs" role="tablist">` +
        `<button data-action="mp-side-drivers" role="tab" aria-selected="${this.sideTab === 'drivers'}">Drivers (${r.playerCount}/${r.maxPlayers})</button>` +
        `<button data-action="mp-side-board" role="tab" aria-selected="${this.sideTab === 'board'}">Leaderboard</button>` +
        `</div>`

      return `<div class="stack lobbyBody">${noticeHtml}${podiumHtml}${qr}` +
        actions.join('') + `</div>` +
        `<aside class="mpSideRoster" aria-label="Drivers and Leaderboard">` +
        `${sideTabs}` +
        `<ul class="mpRoster">${this.sideTab === 'board' ? boardRows : players}</ul></aside>`
    }

    return `<div class="stack lobbyBody">${noticeHtml}<p class="driveNote">Choose Quick Match or Private Room to drive with up to 32 players.</p></div>`
  }

  bind() {
    const accessInput = $('mpAccessPass')
    if (accessInput) {
      accessInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); this.act('unlock-access') }
        if (e.key === 'Escape') { e.preventDefault(); accessInput.blur() }
      })
      accessInput.addEventListener('input', () => {
        this.accessPass = accessInput.value
      })
    }
    const codeInput = $('mpRoomCode')
    if (codeInput) {
      codeInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); this.joinPrivate() }
        if (e.key === 'Escape') { e.preventDefault(); codeInput.blur() }
      })
      codeInput.addEventListener('input', () => {
        this.joinCode = codeInput.value.toUpperCase()
      })
    }
    const keyInput = $('mpCreatorKey')
    if (keyInput) {
      keyInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); this.verifyKey() }
        if (e.key === 'Escape') { e.preventDefault(); keyInput.blur() }
      })
      keyInput.addEventListener('input', () => {
        this.creatorKey = keyInput.value
      })
    }
    const nameInput = $('mpPlayerName')
    if (nameInput) {
      nameInput.addEventListener('input', () => {
        this.name = nameInput.value.slice(0, 20)
      })
      nameInput.addEventListener('blur', () => {
        this.name = savePlayerName(nameInput.value) || 'Driver'
        if (this.room) this.client.updateProfile(this.profile())
      })
    }
  }
}
