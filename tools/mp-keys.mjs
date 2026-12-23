// Admin CLI for managing hashed STRADA private-room creator keys.
// Never prints hashes to frontend bundles; never commits raw keys to git.
//
// Usage:
//   node tools/mp-keys.mjs generate --count 5 --prefix friends --hours 168 --max-uses 10
//   node tools/mp-keys.mjs add --label owner --key-env MY_KEY_VAR
//   node tools/mp-keys.mjs add-stdin --label owner   (reads raw key from stdin)
//   node tools/mp-keys.mjs list
//   node tools/mp-keys.mjs revoke <key-id>
//   node tools/mp-keys.mjs export-env

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { CreatorKeyStore } from '../mp-server/keys.js'

const args = process.argv.slice(2)
const cmd = args[0] || 'list'
const flag = (name, fallback = null) => {
  const idx = args.indexOf(`--${name}`)
  return idx >= 0 && args[idx + 1] != null ? args[idx + 1] : fallback
}

const file = resolve(flag('file', process.env.STRADA_CREATOR_KEYS_FILE || 'mp-server/data/creator-keys.json'))
const store = new CreatorKeyStore({ file, persist: true })

if (cmd === 'generate') {
  const count = Number.parseInt(flag('count', '5'), 10)
  const labelPrefix = flag('prefix', 'creator')
  const hours = flag('hours')
  const maxUses = flag('max-uses')
  const issued = store.generateBatch({
    count,
    labelPrefix,
    expiresInHours: hours != null ? Number(hours) : null,
    maxUses: maxUses != null ? Number(maxUses) : null,
  })
  console.log(`Generated ${issued.length} creator key(s) saved (hashed) to ${file}`)
  console.log('Distribute these raw keys privately — they will NOT be shown again:\n')
  for (const item of issued) {
    console.log(`  ${item.id}  [${item.label}]  ${item.key}`)
  }
} else if (cmd === 'add') {
  const envName = flag('key-env')
  const rawKey = envName ? process.env[envName] : flag('key')
  if (!rawKey) {
    console.error('Provide --key-env <ENV_VAR> (recommended) or pipe via add-stdin.')
    process.exit(1)
  }
  const label = flag('label', 'creator')
  const hours = flag('hours')
  const maxUses = flag('max-uses')
  const expiresAt = hours != null && Number(hours) > 0 ? Date.now() + Number(hours) * 3_600_000 : null
  const meta = store.addKey({
    rawKey,
    label,
    expiresAt,
    maxUses: maxUses != null ? Number(maxUses) : null,
  })
  console.log(`Added hashed creator key ${meta.id} [${meta.label}] to ${file}`)
} else if (cmd === 'add-stdin') {
  const rawKey = readFileSync(0, 'utf8').trim()
  if (!rawKey) { console.error('Empty stdin.'); process.exit(1) }
  const label = flag('label', 'creator')
  const meta = store.addKey({ rawKey, label })
  console.log(`Added hashed creator key ${meta.id} [${meta.label}] to ${file}`)
} else if (cmd === 'revoke') {
  const id = args[1]
  if (!id) { console.error('Usage: node tools/mp-keys.mjs revoke <key-id>'); process.exit(1) }
  const updated = store.revoke(id)
  if (!updated) { console.error(`Key not found: ${id}`); process.exit(1) }
  console.log(`Revoked ${updated.id} [${updated.label}]`)
} else if (cmd === 'list') {
  const list = store.list()
  if (!list.length) {
    console.log(`No keys found in ${file}`)
  } else {
    console.table(list.map(k => ({
      id: k.id,
      label: k.label,
      used: `${k.usedCount}/${k.maxUses ?? '∞'}`,
      revoked: k.revoked,
      expires: k.expiresAt ? new Date(k.expiresAt).toISOString() : 'never',
    })))
  }
} else if (cmd === 'export-env') {
  console.log(JSON.stringify(store.records))
} else {
  console.error(`Unknown command: ${cmd}`)
  process.exit(1)
}
