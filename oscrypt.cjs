const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

function dpapi(method, bytes) {
  const b64 = Buffer.from(bytes).toString('base64')
  const script = `
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String('${b64}')
$out = [System.Security.Cryptography.ProtectedData]::${method}($bytes, $null, 'CurrentUser')
[Convert]::ToBase64String($out)
`
  const encoded = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim()
  return Buffer.from(encoded, 'base64')
}

function localStatePath(electronDir) {
  return path.join(electronDir, 'Local State')
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function ensureAesKey(electronDir) {
  fs.mkdirSync(electronDir, { recursive: true })
  const file = localStatePath(electronDir)
  let state = {}
  if (fs.existsSync(file)) state = readJson(file)
  if (!state.os_crypt?.encrypted_key) {
    const rawKey = randomBytes(32)
    const wrapped = Buffer.concat([Buffer.from('DPAPI'), dpapi('Protect', rawKey)])
    state.os_crypt = { ...(state.os_crypt || {}), encrypted_key: wrapped.toString('base64') }
    fs.writeFileSync(file, JSON.stringify(state))
    return rawKey
  }

  const encryptedKey = Buffer.from(state.os_crypt.encrypted_key, 'base64')
  if (encryptedKey.subarray(0, 5).toString() !== 'DPAPI') {
    throw new Error('FreeCode Local State key is not DPAPI-wrapped.')
  }
  return dpapi('Unprotect', encryptedKey.subarray(5))
}

function createProtector(electronDir) {
  const key = ensureAesKey(electronDir)
  return {
    protection: 'electron-safe-storage',
    protect(value) {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce)
      const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return Buffer.concat([Buffer.from('v10'), nonce, encrypted, tag]).toString('base64')
    },
    unprotect(value) {
      const raw = Buffer.from(String(value), 'base64')
      if (raw.subarray(0, 3).toString() !== 'v10') throw new Error('Unsupported FreeCode credential format.')
      const nonce = raw.subarray(3, 15)
      const tag = raw.subarray(raw.length - 16)
      const data = raw.subarray(15, raw.length - 16)
      const decipher = createDecipheriv('aes-256-gcm', key, nonce)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    },
  }
}

module.exports = { createProtector }
