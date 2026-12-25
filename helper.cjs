const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createProtector } = require('./oscrypt.cjs')
const { homeDir, roamingAppData, appRoot, engineBinary, profilesDir, applyProxyEnv } = require('./paths.cjs')

const APP_ROOT = appRoot()
const ENGINE = engineBinary()
const PROFILES = profilesDir()

function argValue(flag, fallback = '') {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] || fallback : fallback
}

const command = argValue('--command', 'status')
const account = argValue('--account', 'default')
const resultPath = argValue('--result')
const directory = argValue('--directory')
const prompt = argValue('--prompt')
const modelArg = argValue('--model')
const timeoutMs = Number(argValue('--timeout-ms', '600000'))

function accountConfig(name) {
  if (!name || name === 'default') {
    return {
      name: 'default',
      home: null,
      electronDir: path.join(roamingAppData(), 'freecode-desktop'),
      dataRoot: path.join(homeDir(), '.freecode', 'native', 'desktop'),
    }
  }

  const home = path.join(PROFILES, name)
  return {
    name,
    home,
    electronDir: path.join(home, 'electron'),
    dataRoot: home,
  }
}

const selected = accountConfig(account)

function writeResult(payload) {
  const text = JSON.stringify(payload, null, 2)
  if (resultPath) fs.writeFileSync(resultPath, text)
  else process.stdout.write(text + '\n')
}

function publicUser(user) {
  if (!user) return null
  return {
    id: user.id || null,
    email: user.email || user.primaryEmail || null,
    name: user.name || user.displayName || null,
  }
}

async function loadRuntime() {
  if (selected.home) process.env.FREECODE_HOME = selected.home
  else delete process.env.FREECODE_HOME

  process.env.FREECODE_ENGINE_BINARY = ENGINE
  process.env.FREECODE_NATIVE_BUILD = 'true'
  process.env.FREECODE_RELEASE_VERSION = process.env.FREECODE_RELEASE_VERSION || '0.1.0-rc.2034'
  applyProxyEnv()

  const runtime = await import(pathToFileURL(path.join(APP_ROOT, 'local', 'runtime.mjs')).href)
  runtime.setCredentialDataProtector(createProtector(selected.electronDir))
  return runtime
}

function collectMessages(snapshot) {
  const messages = snapshot?.messages || snapshot?.history || snapshot?.items || []
  const out = []
  for (const message of messages) {
    const role = message.role || message.type || message.author || null
    let text = message.text || message.content || message.message || ''
    if (Array.isArray(text)) text = text.map(part => (typeof part === 'string' ? part : part?.text || '')).join('')
    if (typeof text === 'string' && text.trim()) out.push({ role, text })
  }
  return out
}

async function waitForIdle(runtime, sessionId) {
  const started = Date.now()
  let sawActive = false
  while (Date.now() - started < timeoutMs) {
    const active = await runtime.activeLocalSessions(AbortSignal.timeout(4000)).catch(() => null)
    if (active && active[sessionId]) sawActive = true
    if (active && sawActive && !active[sessionId]) return
    if (active && !sawActive && Date.now() - started > 8000 && !active[sessionId]) return
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  throw new Error('Timed out waiting for FreeCode to finish.')
}

async function runAsk(runtime) {
  if (!directory) throw new Error('directory is required')
  if (!prompt) throw new Error('prompt is required')

  const user = await runtime.currentAccount()
  if (!user?.id) throw new Error('This FreeCode account is not signed in.')

  const prepared = await runtime.prepareEngine({ verifiedAccount: user })
  if (!prepared) throw new Error('FreeCode engine did not start.')

  const project = await runtime.selectProjectFolder(user.id, directory, () => {})
  const chat = await runtime.createProjectChat(project.id, prepared, () => {}, false)
  const sessionId = chat.id || chat.sessionId || chat.chatId
  if (!sessionId) {
    throw new Error('FreeCode did not return a chat id. Keys: ' + Object.keys(chat || {}).join(', '))
  }

  const model = modelArg || prepared.model
  await runtime.setLocalApprovalMode(sessionId, 'full')

  const funded = Boolean(model) && runtime.isFundedModel?.(model)
  if (funded) {
    await runtime.submitFundedPrompt(
      sessionId,
      prompt,
      model,
      user.id,
      () => true,
      [],
      undefined,
      undefined,
      AbortSignal.timeout(timeoutMs),
    )
  } else {
    if (model) await runtime.api('POST', `/api/session/${sessionId}/model`, { model })
    await runtime.api('POST', `/api/session/${sessionId}/prompt`, { text: prompt })
  }

  await waitForIdle(runtime, sessionId)
  const snapshot = await runtime.localSnapshot(sessionId, sessionId, user.id).catch(() => null)
  const messages = collectMessages(snapshot)
  const lastAssistant = [...messages].reverse().find(item => !item.role || /assistant|model|agent/i.test(String(item.role)))

  return {
    ok: true,
    account: selected.name,
    user: publicUser(user),
    directory,
    projectId: project.id,
    sessionId,
    model: model || null,
    reply: lastAssistant?.text || messages.map(item => item.text).join('\n\n') || null,
    messages,
  }
}

async function main() {
  const runtime = await loadRuntime()
  const finish = async (payload) => {
    writeResult(payload)
    try { await runtime.shutdown?.() } catch {}
  }

  if (command === 'status') {
    let user = null
    let error = null
    try {
      user = await runtime.currentAccount()
    } catch (err) {
      error = String(err && err.message ? err.message : err)
    }
    await finish({
      ok: !error,
      account: selected.name,
      signedIn: Boolean(user && user.id),
      user: publicUser(user),
      error,
    })
    return
  }

  if (command === 'login') {
    const flow = await runtime.startLogin()
    const pending = {
      ok: true,
      account: selected.name,
      phase: 'waiting',
      url: flow.url,
      userCode: flow.userCode || null,
      expiresAt: flow.expiresAt || null,
    }
    writeResult(pending)

    const deadline = Date.parse(flow.expiresAt) || Date.now() + 10 * 60_000
    while (Date.now() < deadline) {
      const done = await runtime.pollLogin(flow)
      if (done) {
        const user = await runtime.currentAccount()
        await finish({
          ok: true,
          account: selected.name,
          phase: 'signed-in',
          signedIn: Boolean(user?.id),
          user: publicUser(user),
        })
        return
      }
    }
    throw new Error('FreeCode sign-in expired.')
  }

  if (command === 'models') {
    const user = await runtime.currentAccount()
    if (!user?.id) throw new Error('This FreeCode account is not signed in.')
    await runtime.prepareEngine({ verifiedAccount: user })
    const models = typeof runtime.fundedModels === 'function' ? await runtime.fundedModels(user.id) : runtime.fundedModels
    await finish({ ok: true, account: selected.name, models })
    return
  }

  if (command === 'ask') {
    await finish(await runAsk(runtime))
    return
  }

  throw new Error('Unknown command: ' + command)
}

main().catch(error => {
  writeResult({
    ok: false,
    account: selected.name,
    error: String(error && error.message ? error.message : error),
  })
  process.exitCode = 1
}).finally(() => {
  setTimeout(() => process.exit(process.exitCode || 0), 250)
})
