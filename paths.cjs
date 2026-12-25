const os = require('node:os')
const path = require('node:path')

function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir()
}

function localAppData() {
  return process.env.LOCALAPPDATA || path.join(homeDir(), 'AppData', 'Local')
}

function roamingAppData() {
  return process.env.APPDATA || path.join(homeDir(), 'AppData', 'Roaming')
}

function installDir() {
  return process.env.FREECODE_INSTALL_DIR || path.join(localAppData(), 'Programs', 'freecode')
}

function appRoot() {
  return process.env.FREECODE_APP_ROOT || path.join(installDir(), 'resources', 'app')
}

function engineBinary() {
  return process.env.FREECODE_ENGINE_BINARY || path.join(installDir(), 'resources', 'engine', process.platform === 'win32' ? 'opencode.exe' : 'opencode')
}

function profilesDir() {
  return process.env.FREECODE_PROFILES_DIR || path.join(homeDir(), 'FreeCodeProfiles')
}

function applyProxyEnv() {
  const proxy = process.env.FREECODE_MCP_PROXY || process.env.HTTPS_PROXY || process.env.HTTP_PROXY
  if (!proxy) return
  process.env.HTTP_PROXY ||= proxy
  process.env.HTTPS_PROXY ||= proxy
  process.env.NODE_USE_ENV_PROXY ||= '1'
}

module.exports = {
  homeDir,
  roamingAppData,
  appRoot,
  engineBinary,
  profilesDir,
  applyProxyEnv,
}
