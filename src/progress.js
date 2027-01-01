// STRADA Progression: Coins, Level/XP, 6-Section Garage Upgrades, Custom Plate,
// Funny Achievements, Daily Challenges, Local Friends & Time Trial Records.
// Stored cleanly in localStorage so everything works both offline (solo) and online (MP).

const STORE_KEY = 'strada-progress-v1'

export const UPGRADE_COSTS = [0, 200, 450, 850, 1400, 2200]
export const UPGRADE_SECTIONS = [
  { key: 'engine', label: 'Engine', stat: 'Power & Top Speed', icon: 'tune' },
  { key: 'aero', label: 'Aero / Spoiler', stat: 'Downforce & Stability', icon: 'sun' },
  { key: 'tyres', label: 'Tyres & Grip', stat: 'Cornering Traction', icon: 'car' },
  { key: 'brakes', label: 'Brakes', stat: 'Stopping Force', icon: 'brake' },
  { key: 'suspension', label: 'Suspension', stat: 'Turn-In & Control', icon: 'road' },
  { key: 'turbo', label: 'Turbo / Nitro', stat: 'Boost Power & Refill', icon: 'chequers' },
]
export const INTERIOR_TRIMS = ['Classic Black', 'Saddle Tan', 'Carbon Slate', 'Alcantara Gold']
export const DRIVER_PORTRAITS = [
  { name: 'Carbon',  glyph: '◈', bg: 'linear-gradient(135deg,#2a323b,#0c1015)' },
  { name: 'Monza',   glyph: '▲', bg: 'linear-gradient(135deg,#c91518,#4a090d)' },
  { name: 'Gold',    glyph: '★', bg: 'linear-gradient(135deg,#f2a218,#7a4706)' },
  { name: 'Alpine',  glyph: '◆', bg: 'linear-gradient(135deg,#12806e,#072c26)' },
  { name: 'Riviera', glyph: '●', bg: 'linear-gradient(135deg,#206bc4,#0c2240)' },
  { name: 'Viola',   glyph: '✦', bg: 'linear-gradient(135deg,#7d38c7,#291042)' },
  { name: 'Sunset',  glyph: '⬢', bg: 'linear-gradient(135deg,#f06a14,#6b1e10)' },
  { name: 'Silver',  glyph: 'V', bg: 'linear-gradient(135deg,#b8c4cf,#3a4652)' },
]
export const SPOILER_MODES = ['Auto', 'Low Drag', 'High Downforce']
export const ENGINE_MODES = ['Eco', 'Sport', 'Race']
export const NITRO_FLAMES = [
  { name: 'Purple · Blue · Orange', core: 0xff8c1a, mid: 0x2f88ff, outer: 0xa03bff, css: 'linear-gradient(90deg,#ff8c1a,#2f88ff,#a03bff)' },
  { name: 'Purple & Gold',          core: 0xffe047, mid: 0xc26bff, outer: 0x7b2fff, css: 'linear-gradient(90deg,#ffe047,#9b4dff)' },
  { name: 'Electric Cyan',          core: 0xffffff, mid: 0x38f3ff, outer: 0x1a5cff, css: 'linear-gradient(90deg,#fff,#38f3ff,#1a5cff)' },
  { name: 'Blazing Amber',          core: 0xfff08a, mid: 0xff8a1c, outer: 0xe62e1e, css: 'linear-gradient(90deg,#fff08a,#ff8a1c,#e62e1e)' },
  { name: 'Emerald Surge',          core: 0xc8ffdf, mid: 0x2ee69a, outer: 0x0088cc, css: 'linear-gradient(90deg,#c8ffdf,#2ee69a,#0088cc)' },
  { name: 'Rainbow Drift',          core: 0xffffff, mid: 0x38e8ff, outer: 0xff44cc, css: 'linear-gradient(90deg,#ff4d6d,#ffcf48,#4effa3,#38e8ff,#c77dff)' },
]

export const ACHIEVEMENTS = [
  { id: 'first_drive', title: 'License? What License?', desc: 'Hit the road on Passo Sera', reward: 50 },
  { id: 'coin_500', title: 'Pocket Change Millionaire', desc: 'Hold 500+ Strada Coins', reward: 100 },
  { id: 'speed_250', title: 'Speed Camera’s Nightmare', desc: 'Reach 250 km/h', reward: 150 },
  { id: 'speed_300', title: 'Basically an Airplane', desc: 'Reach 300 km/h', reward: 300 },
  { id: 'km_5', title: 'Warming Up the Coffee', desc: 'Drive 5 km total', reward: 75 },
  { id: 'km_24', title: 'No Bathroom Breaks', desc: 'Drive 24 km total', reward: 200 },
  { id: 'upgraded', title: 'Voided the Warranty', desc: 'Buy any Garage upgrade', reward: 100 },
  { id: 'full_build', title: 'Mechanic’s Favorite ATM', desc: 'Upgrade 3+ car sections', reward: 250 },
  { id: 'first_crash', title: 'That’ll Buff Right Out', desc: 'Survive your first crash', reward: 60 },
  { id: 'repairs_5', title: 'Tow Yard VIP', desc: 'Repair your car 5 times', reward: 120 },
  { id: 'brake_hard', title: 'Brake Pads Left the Chat', desc: 'Slam brakes above 150 km/h', reward: 80 },
  { id: 'spoiler_flip', title: 'Downforce Connoisseur', desc: 'Cycle spoiler mode 3 times', reward: 60 },
  { id: 'boost_junkie', title: 'Warp Speed Engaged', desc: 'Fire up Turbo Boost', reward: 75 },
  { id: 'night_owl', title: 'Missed Curfew', desc: 'Drive during Sunset sky', reward: 60 },
  { id: 'mp_race', title: 'Blamed the Lag', desc: 'Join a multiplayer session', reward: 100 },
  { id: 'podium', title: 'Mom, Get the Camera!', desc: 'Finish Top 3 in a race', reward: 250 },
]

export const DAILY_CHALLENGES = [
  { id: 'd_km', title: 'Drive 3 km today', target: 3, unit: 'km', reward: 150 },
  { id: 'd_spd', title: 'Hit 220 km/h', target: 220, unit: 'km/h', reward: 120 },
  { id: 'd_rep', title: 'Repair or tweak spoiler once', target: 1, unit: 'x', reward: 80 },
]

function makeFriendCode() {
  const alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = 'STR-'
  for (let i = 0; i < 4; i++) out += alpha[Math.floor(Math.random() * alpha.length)]
  return out
}

function emptyUpgrades() {
  return { engine: 0, aero: 0, tyres: 0, brakes: 0, suspension: 0, turbo: 0 }
}

function normalizeUpgrades(raw) {
  const base = emptyUpgrades()
  for (const s of UPGRADE_SECTIONS) {
    base[s.key] = Math.min(5, Math.max(0, Number(raw?.[s.key]) || 0))
  }
  return base
}

function defaultData() {
  return {
    coins: 450,
    xp: 0,
    totalKm: 0,
    topSpeed: 0,
    racesWon: 0,
    repairs: 0,
    spoilerFlips: 0,
    plate: 'STRADA',
    interior: 0,
    flameColor: 0,
    avatar: 0,
    friendCode: makeFriendCode(),
    friends: [], // [{ code, name }]
    googleUser: null, // { name, email, photo } when Firebase Auth is configured
    upgrades: [emptyUpgrades(), emptyUpgrades(), emptyUpgrades()],
    badges: [],
    bestTimes: [], // [{ carId, car, sec, date }]
    daily: { day: new Date().toISOString().slice(0, 10), km: 0, maxSpd: 0, actions: 0, claimed: [] },
  }
}

export class Progress {
  constructor(staging = false) {
    this.staging = staging
    this.data = this.load()
    this.lastD = null
    this.kmAccum = 0
  }

  load() {
    const base = defaultData()
    if (this.staging) return base
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY))
      if (!raw || typeof raw !== 'object') return base
      const today = new Date().toISOString().slice(0, 10)
      const daily = raw.daily?.day === today
        ? {
            day: today,
            km: Number(raw.daily.km) || 0,
            maxSpd: Number(raw.daily.maxSpd) || 0,
            actions: Number(raw.daily.actions) || 0,
            claimed: Array.isArray(raw.daily.claimed) ? raw.daily.claimed : [],
          }
        : { day: today, km: 0, maxSpd: 0, actions: 0, claimed: [] }
      return {
        coins: Number.isFinite(raw.coins) && raw.coins >= 0 ? Math.floor(raw.coins) : base.coins,
        xp: Number.isFinite(raw.xp) && raw.xp >= 0 ? Math.floor(raw.xp) : 0,
        totalKm: Number.isFinite(raw.totalKm) && raw.totalKm >= 0 ? raw.totalKm : 0,
        topSpeed: Number.isFinite(raw.topSpeed) && raw.topSpeed >= 0 ? raw.topSpeed : 0,
        racesWon: Number.isInteger(raw.racesWon) && raw.racesWon >= 0 ? raw.racesWon : 0,
        repairs: Number.isInteger(raw.repairs) && raw.repairs >= 0 ? raw.repairs : 0,
        spoilerFlips: Number.isInteger(raw.spoilerFlips) && raw.spoilerFlips >= 0 ? raw.spoilerFlips : 0,
        plate: typeof raw.plate === 'string' ? raw.plate.replace(/[^A-Z0-9 -]/gi, '').toUpperCase().slice(0, 8) || 'STRADA' : 'STRADA',
        interior: Number.isInteger(raw.interior) && raw.interior >= 0 && raw.interior < INTERIOR_TRIMS.length ? raw.interior : 0,
        flameColor: Number.isInteger(raw.flameColor) && raw.flameColor >= 0 && raw.flameColor < NITRO_FLAMES.length ? raw.flameColor : 0,
        avatar: Number.isInteger(raw.avatar) && raw.avatar >= 0 && raw.avatar < DRIVER_PORTRAITS.length ? raw.avatar : 0,
        friendCode: typeof raw.friendCode === 'string' && /^STR-[A-Z0-9]{4}$/.test(raw.friendCode) ? raw.friendCode : base.friendCode,
        friends: Array.isArray(raw.friends)
          ? raw.friends.filter(f => f && typeof f.code === 'string' && typeof f.name === 'string').slice(0, 50)
          : [],
        googleUser: raw.googleUser && typeof raw.googleUser.email === 'string' ? raw.googleUser : null,
        upgrades: [0, 1, 2].map(i => normalizeUpgrades(raw.upgrades?.[i])),
        badges: Array.isArray(raw.badges) ? raw.badges.filter(b => ACHIEVEMENTS.some(a => a.id === b)) : [],
        bestTimes: Array.isArray(raw.bestTimes) ? raw.bestTimes.slice(0, 15) : [],
        daily,
      }
    } catch {
      return base
    }
  }

  save() {
    if (this.staging) return
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.data)) } catch {}
  }

  get level() {
    return 1 + Math.floor(Math.sqrt(this.data.xp / 100))
  }

  get xpProgress() {
    const lv = this.level
    const floor = (lv - 1) * (lv - 1) * 100
    const next = lv * lv * 100
    return { lv, cur: this.data.xp - floor, need: next - floor, pct: Math.min(100, Math.round(((this.data.xp - floor) / (next - floor)) * 100)) }
  }

  addXp(amount) {
    if (!(amount > 0)) return
    this.data.xp += Math.floor(amount)
  }

  carUpgrades(carId) {
    return this.data.upgrades[carId] || emptyUpgrades()
  }

  engineMult(carId) { return 1 + this.carUpgrades(carId).engine * 0.045 }
  aeroMult(carId) { return 1 + this.carUpgrades(carId).aero * 0.14 }
  tyreMult(carId) { return 1 + this.carUpgrades(carId).tyres * 0.042 }
  brakeMult(carId) { return 1 + this.carUpgrades(carId).brakes * 0.065 }
  suspMult(carId) { return 1 + this.carUpgrades(carId).suspension * 0.07 }
  turboMult(carId) { return 1 + this.carUpgrades(carId).turbo * 0.09 }

  addCoins(amount, notify) {
    if (!(amount > 0)) return
    this.data.coins += Math.floor(amount)
    this.addXp(Math.max(5, Math.floor(amount / 4)))
    if (this.data.coins >= 500) this.unlock('coin_500', notify)
    this.save()
  }

  buyUpgrade(carId, kind, notify) {
    if (!UPGRADE_SECTIONS.some(s => s.key === kind)) return { ok: false, error: 'Invalid upgrade.' }
    const u = this.carUpgrades(carId)
    const next = u[kind] + 1
    if (next > 5) return { ok: false, error: 'Already maxed!' }
    const cost = UPGRADE_COSTS[next]
    if (this.data.coins < cost) return { ok: false, error: `Need ${cost} coins.` }
    this.data.coins -= cost
    u[kind] = next
    this.data.upgrades[carId] = u
    this.addXp(40 * next)
    this.unlock('upgraded', notify)
    const tunedCount = Object.values(u).filter(v => v > 0).length
    if (tunedCount >= 3) this.unlock('full_build', notify)
    this.save()
    return { ok: true, level: next, cost }
  }

  setPlate(raw) {
    const clean = String(raw || '').replace(/[^A-Z0-9 -]/gi, '').toUpperCase().trim().slice(0, 8)
    this.data.plate = clean || 'STRADA'
    this.save()
    return this.data.plate
  }

  setInterior(idx) {
    this.data.interior = ((idx % INTERIOR_TRIMS.length) + INTERIOR_TRIMS.length) % INTERIOR_TRIMS.length
    this.save()
  }

  setFlameColor(idx) {
    this.data.flameColor = ((idx % NITRO_FLAMES.length) + NITRO_FLAMES.length) % NITRO_FLAMES.length
    this.save()
  }

  setAvatar(idx) {
    this.data.avatar = ((idx % DRIVER_PORTRAITS.length) + DRIVER_PORTRAITS.length) % DRIVER_PORTRAITS.length
    this.save()
  }

  signInEmail(emailRaw, nameRaw) {
    const email = String(emailRaw || '').trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, error: 'Enter a valid Gmail or email address.' }
    }
    const localPart = email.split('@')[0].replace(/[._-]+/g, ' ').trim()
    const cleanName = String(nameRaw || localPart || 'Driver').replace(/[<>&"'`]/g, '').trim().slice(0, 20) || 'Driver'
    const provider = /@gmail\.com$/i.test(email) ? 'Gmail' : 'Email'
    this.data.googleUser = { email, name: cleanName, provider, signedInAt: new Date().toISOString().slice(0, 10) }
    this.save()
    return { ok: true, user: this.data.googleUser }
  }

  signOutEmail() {
    this.data.googleUser = null
    this.save()
  }

  redeemCode(raw) {
    const code = String(raw || '').trim()
    if (code === 'Sai12345') {
      this.data.coins = Math.max(this.data.coins, 999999)
      this.save()
      return { ok: true, msg: 'Test coins unlocked: 999,999 ◉!' }
    }
    return { ok: false, msg: 'Invalid code.' }
  }

  addFriend(codeRaw, nameRaw) {
    const code = String(codeRaw || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').trim()
    const formatted = /^STR-[A-Z0-9]{4}$/.test(code) ? code : /^[A-Z0-9]{4}$/.test(code) ? `STR-${code}` : ''
    if (!formatted) return { ok: false, error: 'Use code like STR-AB12' }
    if (formatted === this.data.friendCode) return { ok: false, error: "That's your own code!" }
    if (this.data.friends.some(f => f.code === formatted)) return { ok: false, error: 'Already on your list!' }
    const name = String(nameRaw || formatted).replace(/[<>&"'`]/g, '').trim().slice(0, 20) || formatted
    this.data.friends.push({ code: formatted, name })
    this.save()
    return { ok: true, friend: { code: formatted, name } }
  }

  removeFriend(code) {
    this.data.friends = this.data.friends.filter(f => f.code !== code)
    this.save()
  }

  noteRepair(notify) {
    this.data.repairs++
    this.data.daily.actions++
    if (this.data.repairs >= 5) this.unlock('repairs_5', notify)
    this.checkDaily(notify)
    this.save()
  }

  noteSpoilerFlip(notify) {
    this.data.spoilerFlips++
    this.data.daily.actions++
    if (this.data.spoilerFlips >= 3) this.unlock('spoiler_flip', notify)
    this.checkDaily(notify)
    this.save()
  }

  checkDaily(notify) {
    const d = this.data.daily
    const rules = [
      ['d_km', d.km >= 3, 150, 'Daily: Drive 3 km'],
      ['d_spd', d.maxSpd >= 220, 120, 'Daily: Hit 220 km/h'],
      ['d_rep', d.actions >= 1, 80, 'Daily: Tweak / Repair'],
    ]
    for (const [id, ok, reward, title] of rules) {
      if (ok && !d.claimed.includes(id)) {
        d.claimed.push(id)
        this.addCoins(reward, notify)
        notify?.(`${title} (+${reward} coins!)`, 3.2)
      }
    }
  }

  unlock(id, notify) {
    if (this.data.badges.includes(id)) return false
    const meta = ACHIEVEMENTS.find(a => a.id === id)
    if (!meta) return false
    this.data.badges.push(id)
    this.data.coins += meta.reward
    this.addXp(60)
    this.save()
    notify?.(`Badge: ${meta.title} (+${meta.reward} ◉)`, 3.4)
    return true
  }

  recordBestTime(carId, carName, sec) {
    if (!(sec > 5 && Number.isFinite(sec))) return
    this.data.bestTimes.push({ carId, car: carName, sec: Number(sec.toFixed(3)), date: new Date().toISOString().slice(0, 10) })
    this.data.bestTimes.sort((a, b) => a.sec - b.sec)
    this.data.bestTimes = this.data.bestTimes.slice(0, 12)
    this.addXp(100)
    this.save()
  }

  tickDrive(s, notify) {
    if (s.kmh > 10) this.unlock('first_drive', notify)
    if (s.kmh > this.data.topSpeed) this.data.topSpeed = Math.round(s.kmh)
    if (s.kmh > this.data.daily.maxSpd) this.data.daily.maxSpd = Math.round(s.kmh)
    if (s.kmh >= 250) this.unlock('speed_250', notify)
    if (s.kmh >= 300) this.unlock('speed_300', notify)
    if (s.kmh >= 150 && s.brake > 0.8) this.unlock('brake_hard', notify)
    if (s.boostActive) this.unlock('boost_junkie', notify)
    if (this.lastD != null) {
      const delta = s.d - this.lastD
      if (delta > 0 && delta < 40) {
        const km = delta / 1000
        this.data.totalKm += km
        this.data.daily.km += km
        this.kmAccum += km
        if (this.kmAccum >= 0.5) {
          this.kmAccum -= 0.5
          this.addCoins(6, notify)
          this.checkDaily(notify)
        }
        if (this.data.totalKm >= 5) this.unlock('km_5', notify)
        if (this.data.totalKm >= 24) this.unlock('km_24', notify)
      }
    }
    this.lastD = s.d
  }
}
