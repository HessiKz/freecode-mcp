# freecode-mcp

MCP server that lets Cursor, Codex, Claude, OpenCode, and other agents send work to [FreeCode](https://freecode.sh) Desktop, with separate local accounts.

This talks to a local FreeCode Desktop install. It does not include FreeCode itself, and it does not upload anyone's FreeCode login.

## Requirements

- Windows
- Node.js 18+
- FreeCode Desktop installed and signed in
- PowerShell, used only to unlock the local Windows credential key

## Install

```bash
git clone https://github.com/HessiKz/freecode-mcp.git
cd freecode-mcp
npm install
```

## Add it to an agent

Cursor `mcp.json`:

```json
{
  "mcpServers": {
    "freecode": {
      "command": "node",
      "args": ["C:/path/to/freecode-mcp/server.mjs"]
    }
  }
}
```

If this machine needs a local proxy, set `FREECODE_MCP_PROXY`, for example `http://127.0.0.1:10808`.

## Tools

- `freecode_accounts` — list accounts and sign-in state
- `freecode_status` — check one account
- `freecode_login` — start sign-in and return the browser URL
- `freecode_ask` — send a task to FreeCode in a folder
- `freecode_models` — list models for an account
- `freecode_add_account` — create another isolated profile

Accounts:

- `default` uses the normal FreeCode Desktop profile
- any other name uses `~/FreeCodeProfiles/<name>`

## Environment

| Variable | Default |
| --- | --- |
| `FREECODE_INSTALL_DIR` | `%LOCALAPPDATA%\Programs\freecode` |
| `FREECODE_APP_ROOT` | `<install>\resources\app` |
| `FREECODE_ENGINE_BINARY` | `<install>\resources\engine\opencode.exe` |
| `FREECODE_PROFILES_DIR` | `~/FreeCodeProfiles` |
| `FREECODE_MCP_PROXY` | unset |

## Notes

FreeCode's official terminal CLI is paused. This MCP uses the Desktop runtime already installed on the machine.

Do not commit FreeCode session files, `Local State`, or profile folders.
