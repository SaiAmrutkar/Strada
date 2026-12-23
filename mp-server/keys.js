import { randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const SCRYPT_KEYLEN = 32
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 }

function scryptAsync(password, salt, keylen, opts) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, opts, (err, derived) => {
      if (err) reject(err)
      else resolve(derived)
    })
  })
}

export function hashCreatorKey(rawKey, saltHex = randomBytes(16).toString('hex')) {
  if (typeof rawKey !== 'string' || rawKey.trim().length < 4) {
    throw new Error('Creator key must be at least 4 characters.')
  }
  const normalized = rawKey.trim()
  const hash = scryptSync(normalized, Buffer.from(saltHex, 'hex'), SCRYPT_KEYLEN, SCRYPT_OPTS).toString('hex')
  return { salt: saltHex, hash, algo: 'scrypt' }
}

export function verifyKeyRecord(rawKey, record) {
  if (!record || record.algo !== 'scrypt' || typeof record.salt !== 'string' || typeof record.hash !== 'string') {
    return false
  }
  const normalized = typeof rawKey === 'string' ? rawKey.trim() : ''
  if (!normalized || normalized.length > 160) return false
  try {
    const expected = Buffer.from(record.hash, 'hex')
    const actual = scryptSync(normalized, Buffer.from(record.salt, 'hex'), expected.length, SCRYPT_OPTS)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

export async function verifyKeyRecordAsync(rawKey, record) {
  if (!record || record.algo !== 'scrypt' || typeof record.salt !== 'string' || typeof record.hash !== 'string') {
    return false
  }
  const normalized = typeof rawKey === 'string' ? rawKey.trim() : ''
  if (!normalized || normalized.length > 160) return false
  try {
    const expected = Buffer.from(record.hash, 'hex')
    const actual = await scryptAsync(normalized, Buffer.from(record.salt, 'hex'), expected.length, SCRYPT_OPTS)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

export function generateReadableKey(prefix = 'STRADA') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const pick = n => Array.from(randomBytes(n), b => alphabet[b & 31]).join('')
  const cleanPrefix = String(prefix || 'STRADA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'STRADA'
  return `${cleanPrefix}-${pick(4)}-${pick(4)}-${pick(4)}`
}

export class CreatorKeyStore {
  constructor({ json = '', file = '', initialRecords = null, persist = true } = {}) {
    this.file = file || ''
    this.persist = persist && Boolean(this.file) && !json
    this.records = []

    if (Array.isArray(initialRecords)) {
      this.records = initialRecords.map(normalizeRecord).filter(Boolean)
    } else if (json) {
      this.records = parseRecords(json)
    } else if (this.file && existsSync(this.file)) {
      this.records = parseRecords(readFileSync(this.file, 'utf8'))
    }
  }

  get count() {
    return this.records.length
  }

  save() {
    if (!this.persist || !this.file) return false
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(this.records, null, 2) + '\n', { mode: 0o600 })
    return true
  }

  addKey({ rawKey, label = 'Creator key', expiresAt = null, maxUses = null, id = null } = {}) {
    const digest = hashCreatorKey(rawKey)
    const now = Date.now()
    const record = normalizeRecord({
      id: id || `ck_${randomBytes(6).toString('hex')}`,
      label: String(label || 'Creator key').slice(0, 64),
      salt: digest.salt,
      hash: digest.hash,
      algo: digest.algo,
      createdAt: now,
      expiresAt: expiresAt == null ? null : Number(expiresAt),
      maxUses: maxUses == null ? null : Number(maxUses),
      usedCount: 0,
      revoked: false,
      lastUsedAt: null,
    })
    this.records.push(record)
    this.save()
    return publicRecord(record)
  }

  generateBatch({ count = 1, labelPrefix = 'key', expiresInHours = null, maxUses = null } = {}) {
    const n = Math.max(1, Math.min(100, Number.parseInt(count, 10) || 1))
    const expiresAt = expiresInHours != null && Number.isFinite(Number(expiresInHours)) && Number(expiresInHours) > 0
      ? Date.now() + Number(expiresInHours) * 3_600_000
      : null
    const limit = maxUses != null && Number.isInteger(Number(maxUses)) && Number(maxUses) > 0
      ? Number(maxUses)
      : null
    const issued = []
    for (let i = 0; i < n; i++) {
      const rawKey = generateReadableKey('STRADA')
      const meta = this.addKey({
        rawKey,
        label: `${labelPrefix}-${String(i + 1).padStart(2, '0')}`,
        expiresAt,
        maxUses: limit,
      })
      issued.push({ key: rawKey, ...meta })
    }
    return issued
  }

  verify(rawKey, { consume = false, now = Date.now() } = {}) {
    if (typeof rawKey !== 'string' || rawKey.trim().length < 4 || rawKey.trim().length > 160) {
      return { valid: false, reason: 'invalid' }
    }
    for (const record of this.records) {
      if (!verifyKeyRecord(rawKey, record)) continue
      if (record.revoked) return { valid: false, reason: 'revoked', id: record.id }
      if (record.expiresAt != null && now > record.expiresAt) {
        return { valid: false, reason: 'expired', id: record.id }
      }
      if (record.maxUses != null && record.usedCount >= record.maxUses) {
        return { valid: false, reason: 'limit', id: record.id }
      }
      if (consume) {
        record.usedCount++
        record.lastUsedAt = now
        this.save()
      }
      return {
        valid: true,
        id: record.id,
        label: record.label,
        expiresAt: record.expiresAt,
        maxUses: record.maxUses,
        usedCount: record.usedCount,
        remaining: record.maxUses == null ? null : Math.max(0, record.maxUses - record.usedCount),
      }
    }
    return { valid: false, reason: 'invalid' }
  }

  async verifyAsync(rawKey, { consume = false, now = Date.now() } = {}) {
    if (typeof rawKey !== 'string' || rawKey.trim().length < 4 || rawKey.trim().length > 160) {
      return { valid: false, reason: 'invalid' }
    }
    for (const record of this.records) {
      if (!(await verifyKeyRecordAsync(rawKey, record))) continue
      if (record.revoked) return { valid: false, reason: 'revoked', id: record.id }
      if (record.expiresAt != null && now > record.expiresAt) {
        return { valid: false, reason: 'expired', id: record.id }
      }
      if (record.maxUses != null && record.usedCount >= record.maxUses) {
        return { valid: false, reason: 'limit', id: record.id }
      }
      if (consume) {
        record.usedCount++
        record.lastUsedAt = now
        this.save()
      }
      return {
        valid: true,
        id: record.id,
        label: record.label,
        expiresAt: record.expiresAt,
        maxUses: record.maxUses,
        usedCount: record.usedCount,
        remaining: record.maxUses == null ? null : Math.max(0, record.maxUses - record.usedCount),
      }
    }
    return { valid: false, reason: 'invalid' }
  }

  revoke(id) {
    const record = this.records.find(r => r.id === id)
    if (!record) return null
    record.revoked = true
    this.save()
    return publicRecord(record)
  }

  list() {
    return this.records.map(publicRecord)
  }
}

function parseRecords(raw) {
  try {
    const cleaned = String(raw || '').replace(/^\uFEFF/, '').trim()
    if (!cleaned) return []
    const parsed = JSON.parse(cleaned)
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeRecord).filter(Boolean)
  } catch {
    return []
  }
}

function normalizeRecord(r) {
  if (!r || typeof r !== 'object') return null
  if (typeof r.hash !== 'string' || typeof r.salt !== 'string') return null
  return {
    id: String(r.id || `ck_${randomBytes(6).toString('hex')}`),
    label: String(r.label || 'Creator key').slice(0, 64),
    algo: 'scrypt',
    salt: r.salt,
    hash: r.hash,
    createdAt: Number.isFinite(Number(r.createdAt)) ? Number(r.createdAt) : Date.now(),
    expiresAt: r.expiresAt == null || !Number.isFinite(Number(r.expiresAt)) ? null : Number(r.expiresAt),
    maxUses: r.maxUses == null || !Number.isInteger(Number(r.maxUses)) || Number(r.maxUses) <= 0 ? null : Number(r.maxUses),
    usedCount: Number.isInteger(Number(r.usedCount)) && Number(r.usedCount) >= 0 ? Number(r.usedCount) : 0,
    revoked: Boolean(r.revoked),
    lastUsedAt: r.lastUsedAt == null || !Number.isFinite(Number(r.lastUsedAt)) ? null : Number(r.lastUsedAt),
  }
}

function publicRecord(r) {
  return {
    id: r.id,
    label: r.label,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    maxUses: r.maxUses,
    usedCount: r.usedCount,
    remaining: r.maxUses == null ? null : Math.max(0, r.maxUses - r.usedCount),
    revoked: r.revoked,
    lastUsedAt: r.lastUsedAt,
  }
}
