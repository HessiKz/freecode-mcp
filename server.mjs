#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const ROOT = dirname(fileURLToPath(import.meta.url))
const HELPER = join(ROOT, 'helper.cjs')
const PROFILES = process.env.FREECODE_PROFILES_DIR || join(process.env.USERPROFILE || process.env.HOME || '', 'FreeCodeProfiles')
const NODE = process.execPath

function listAccounts() {
  const names = ['default']
  if (existsSync(PROFILES)) {
    for (const entry of readdirSync(PROFILES, { withFileTypes: true })) {
      if (entry.isDirectory() && !names.includes(entry.name)) names.push(entry.name)
    }
  }
  return names
}

function textResult(value, isError = false) {
  return {
    isError,
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
  }
}

function runHelper(args, { timeoutMs = 120000, waitFor } = {}) {
  return new Promise((resolve, reject) => {
    const resultPath = join(tmpdir(), `freecode-mcp-${Date.now()}-${Math.random().toString(16).slice(2)}.json`)
    const child = spawn(NODE, [HELPER, ...args, '--result', resultPath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    })

    let stderr = ''
    child.stderr.on('data', chunk => {
      stderr += chunk.toString()
    })

    const started = Date.now()
    const timer = setInterval(() => {
      if (!existsSync(resultPath)) {
        if (Date.now() - started > timeoutMs) {
          clearInterval(timer)
          child.kill()
          reject(new Error(stderr.trim() || 'FreeCode helper timed out.'))
        }
        return
      }

      let payload
      try {
        payload = JSON.parse(readFileSync(resultPath, 'utf8'))
      } catch {
        return
      }

      if (waitFor && !waitFor(payload)) return

      clearInterval(timer)
      if (!waitFor) {
        // ask/status wait for process exit below
        return
      }
      resolve({ payload, child, resultPath })
    }, 300)

    child.on('error', error => {
      clearInterval(timer)
      reject(error)
    })

    child.on('exit', code => {
      clearInterval(timer)
      if (waitFor) return
      try {
        if (!existsSync(resultPath)) {
          reject(new Error(stderr.trim() || `FreeCode helper exited with code ${code}`))
          return
        }
        const payload = JSON.parse(readFileSync(resultPath, 'utf8'))
        rmSync(resultPath, { force: true })
        resolve({ payload, code })
      } catch (error) {
        reject(error)
      }
    })
  })
}

const server = new McpServer({ name: 'freecode', version: '1.0.0' })

server.tool(
  'freecode_accounts',
  'List FreeCode accounts available to this MCP server and whether each one is signed in.',
  {},
  async () => {
    const accounts = []
    for (const account of listAccounts()) {
      const { payload } = await runHelper(['--command', 'status', '--account', account], { timeoutMs: 60000 })
      accounts.push(payload)
    }
    return textResult({ accounts })
  },
)

server.tool(
  'freecode_status',
  'Check whether one FreeCode account is signed in.',
  {
    account: z.string().default('default').describe('Account name: default, acc2, acc3, or another FreeCodeProfiles folder'),
  },
  async ({ account }) => {
    const { payload } = await runHelper(['--command', 'status', '--account', account], { timeoutMs: 60000 })
    return textResult(payload, payload.ok === false)
  },
)

server.tool(
  'freecode_login',
  'Start FreeCode sign-in for one account. Returns a URL and user code to open in a browser.',
  {
    account: z.string().default('default').describe('Account name to sign in'),
  },
  async ({ account }) => {
    mkdirSync(join(PROFILES, account === 'default' ? '' : account), { recursive: true })
    const { payload, child, resultPath } = await runHelper(
      ['--command', 'login', '--account', account],
      {
        timeoutMs: 60000,
        waitFor: value => Boolean(value.url || value.signedIn || value.ok === false),
      },
    )
    // Leave the helper running so it can finish polling after the user signs in.
    if (child && !payload.signedIn) {
      child.unref()
    } else if (resultPath) {
      rmSync(resultPath, { force: true })
    }
    return textResult(payload, payload.ok === false)
  },
)

server.tool(
  'freecode_models',
  'List models available to a signed-in FreeCode account.',
  {
    account: z.string().default('default'),
  },
  async ({ account }) => {
    const { payload } = await runHelper(['--command', 'models', '--account', account], { timeoutMs: 120000 })
    return textResult(payload, payload.ok === false)
  },
)

server.tool(
  'freecode_ask',
  'Send a coding task to FreeCode on a chosen account and working directory, then return the reply.',
  {
    prompt: z.string().min(1).describe('Task or question for FreeCode'),
    directory: z.string().min(1).describe('Absolute project directory FreeCode should work in'),
    account: z.string().default('default').describe('Which FreeCode account to use'),
    model: z.string().optional().describe('Optional FreeCode model id'),
    timeoutMs: z.number().int().positive().optional().describe('How long to wait for FreeCode, in milliseconds'),
  },
  async ({ prompt, directory, account, model, timeoutMs }) => {
    const args = [
      '--command', 'ask',
      '--account', account,
      '--directory', directory,
      '--prompt', prompt,
      '--timeout-ms', String(timeoutMs || 600000),
    ]
    if (model) args.push('--model', model)
    const { payload } = await runHelper(args, { timeoutMs: (timeoutMs || 600000) + 30000 })
    if (payload.ok === false) return textResult(payload, true)
    return textResult(payload.reply || payload)
  },
)

server.tool(
  'freecode_add_account',
  'Create a new isolated FreeCode account profile for later sign-in.',
  {
    account: z.string().regex(/^[A-Za-z0-9._-]+$/).describe('New account folder name, for example acc4'),
  },
  async ({ account }) => {
    if (account === 'default') return textResult({ ok: false, error: 'default already exists' }, true)
    const home = join(PROFILES, account)
    mkdirSync(join(home, 'electron'), { recursive: true })
    return textResult({ ok: true, account, home })
  },
)

const transport = new StdioServerTransport()
await server.connect(transport)
