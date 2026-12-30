// STRADA Progression: Coins, Garage Upgrades, Custom Plate, Achievements & Time Trial Records.
// Stored cleanly in localStorage so everything works both offline (solo) and online (MP).

const STORE_KEY = 'strada-progress-v1'

export const UPGRADE_COSTS = [0, 250, 600, 1200]
export const INTERIOR_TRIMS = ['Classic Black', 'Saddle Tan', 'Carbon Slate', 'Alcantara Gold']
export const SPOILER_MODES = ['Auto', 'Low Drag', 'High Downforce']
export const ENGINE_MODES = ['Eco', 'Sport', 'Race']

export const ACHIEVEMENTS = [
  { id: 'first_drive', title: 'First Drive', desc: 'Hit the road on Passo Sera', reward: 50 },
  { id: 'coin_500', title: 'Coin Collector', desc: 'Hold 500+ Strada Coins', reward: 100 },
  { id: 'speed_250', title: 'Speed Demon', desc: 'Reach 250 km/h', reward: 150 },
  { id: 'km_5', title: 'Coastal Runner', desc: 'Drive 5 km total', reward: 75 },
  { id: 'km_24', title: 'Mountain Master', desc: 'Drive 24 km total', reward: 200 },
  { id: 'upgraded', title: 'Tuned Ride', desc: 'Buy any Garage upgrade', reward: 100 },
  { id: 'mp_race', title: 'Online Challenger', desc: 'Join a multiplayer session', reward: 100 },
  { id: 'podium', title: 'Podium Winner', desc: 'Finish Top 3 in a race', reward: 250 },
]

function defaultData() {
  return {
    coins: 300, // Starter coins so players can test Garage upgrades immediately!
    totalKm: 0,
    topSpeed: 0,
    racesWon: 0,
    plate: 'STRADA',
    interior: 0,
    upgrades: [
      { engine: 0, aero: 0 },
      { engine: 0, aero: 0 },
      { engine: 0, aero: 0 },
    ],
    badges: [],
    bestTimes: [], // [{ carId, car, sec, date }]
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
      return {
        coins: Number.isFinite(raw.coins) && raw.coins >= 0 ? Math.floor(raw.coins) : base.coins,
        totalKm: Number.isFinite(raw.totalKm) && raw.totalKm >= 0 ? raw.totalKm : 0,
        topSpeed: Number.isFinite(raw.topSpeed) && raw.topSpeed >= 0 ? raw.topSpeed : 0,
        racesWon: Number.isInteger(raw.racesWon) && raw.racesWon >= 0 ? raw.racesWon : 0,
        plate: typeof raw.plate === 'string' ? raw.plate.replace(/[^A-Z0-9 -]/gi, '').toUpperCase().slice(0, 8) || 'STRADA' : 'STRADA',
        interior: Number.isInteger(raw.interior) && raw.interior >= 0 && raw.interior < INTERIOR_TRIMS.length ? raw.interior : 0,
        upgrades: [0, 1, 2].map(i => ({
          engine: Math.min(3, Math.max(0, Number(raw.upgrades?.[i]?.engine) || 0)),
          aero: Math.min(3, Math.max(0, Number(raw.upgrades?.[i]?.aero) || 0)),
        })),
        badges: Array.isArray(raw.badges) ? raw.badges.filter(b => ACHIEVEMENTS.some(a => a.id === b)) : [],
        bestTimes: Array.isArray(raw.bestTimes) ? raw.bestTimes.slice(0, 15) : [],
      }
    } catch {
      return base
    }
  }

  save() {
    if (this.staging) return
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.data)) } catch {}
  }

  carUpgrades(carId) {
    return this.data.upgrades[carId] || { engine: 0, aero: 0 }
  }

  engineMult(carId) {
    return 1 + this.carUpgrades(carId).engine * 0.045
  }

  aeroMult(carId) {
    return 1 + this.carUpgrades(carId).aero * 0.14
  }

  addCoins(amount, notify) {
    if (!(amount > 0)) return
    this.data.coins += Math.floor(amount)
    if (this.data.coins >= 500) this.unlock('coin_500', notify)
    this.save()
  }

  buyUpgrade(carId, kind, notify) {
    if (!['engine', 'aero'].includes(kind)) return { ok: false, error: 'Invalid upgrade.' }
    const u = this.carUpgrades(carId)
    const next = u[kind] + 1
    if (next > 3) return { ok: false, error: 'Already maxed!' }
    const cost = UPGRADE_COSTS[next]
    if (this.data.coins < cost) return { ok: false, error: `Need ${cost} coins.` }
    this.data.coins -= cost
    u[kind] = next
    this.data.upgrades[carId] = u
    this.unlock('upgraded', notify)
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

  unlock(id, notify) {
    if (this.data.badges.includes(id)) return false
    const meta = ACHIEVEMENTS.find(a => a.id === id)
    if (!meta) return false
    this.data.badges.push(id)
    this.data.coins += meta.reward
    this.save()
    notify?.(`Badge unlocked: ${meta.title} (+${meta.reward} coins)`, 3.4)
    return true
  }

  recordBestTime(carId, carName, sec) {
    if (!(sec > 5 && Number.isFinite(sec))) return
    this.data.bestTimes.push({ carId, car: carName, sec: Number(sec.toFixed(3)), date: new Date().toISOString().slice(0, 10) })
    this.data.bestTimes.sort((a, b) => a.sec - b.sec)
    this.data.bestTimes = this.data.bestTimes.slice(0, 12)
    this.save()
  }

  tickDrive(s, notify) {
    if (s.kmh > 10) this.unlock('first_drive', notify)
    if (s.kmh > this.data.topSpeed) this.data.topSpeed = Math.round(s.kmh)
    if (s.kmh >= 250) this.unlock('speed_250', notify)
    if (this.lastD != null) {
      const delta = s.d - this.lastD
      if (delta > 0 && delta < 40) {
        const km = delta / 1000
        this.data.totalKm += km
        this.kmAccum += km
        if (this.kmAccum >= 0.5) {
          this.kmAccum -= 0.5
          this.addCoins(5, notify)
        }
        if (this.data.totalKm >= 5) this.unlock('km_5', notify)
        if (this.data.totalKm >= 24) this.unlock('km_24', notify)
      }
    }
    this.lastD = s.d
  }
}
