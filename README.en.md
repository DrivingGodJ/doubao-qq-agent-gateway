[简体中文](README.md) · **English**

# Doubao QQ Gateway

Run QQ group and private conversations through the official Doubao CLI. This edition branches from WorkBuddy QQ Gateway 0.4.3 (`8ad22df`) and includes the native macOS interface, web console and Windows source. Doubao accepts tasks over ACP. The gateway selects messages, manages workspaces and checks permissions and reply destinations.

[Setup and permissions](docs/GUIDE.en.md) · [Mac coexistence](docs/MACOS_VM_DEPLOYMENT.md) · [Recovery](docs/readme-reference.zh-CN.md) · [Windows](docs/WINDOWS.en.md) · [Windows handoff in Chinese](docs/WINDOWS_HANDOFF.zh-CN.md) · [Security](SECURITY.md)

## Start on macOS

1. Open `DoubaoQQGateway.app` in the local `dist` folder or run `DoubaoQQGateway-Installer.pkg`. This development build uses an ad hoc app signature. The installer is unsigned and has no notarization.
2. Check Node.js, Doubao CLI login and Colima in the setup wizard. If WorkBuddy is already running, select the existing SnowLuma image. Expand the container details to inspect all three dedicated volumes.
3. Set the owner and bot QQ IDs. Use a second bot account when running both editions. Apply the separate OneBot configuration, sign in through this edition’s QR desktop and verify connectivity.
4. Add approved groups and private contacts before enabling replies and dispatch. When running both editions, enable **Keep Colima running on quit** in both apps.

| macOS resource | WorkBuddy default | Doubao default |
| --- | --- | --- |
| Container | `snowluma` | `snowluma-doubao` |
| Bridge data `/app/data` | `snowluma-data` | `snowluma-doubao-data` |
| QQ configuration `/app/.config` | `snowluma-qq-config` | `snowluma-doubao-qq-config` |
| QQ local data `/app/.local/share` | `snowluma-qq-data` | `snowluma-doubao-qq-data` |
| OneBot HTTP / WebSocket | `3000 / 3001` | `13000 / 13001` |
| Admin / QR desktop | `5099 / 6081` | `15099 / 16081` |
| Hub / optional LAN console | `3789 / 3790` | `13789 / 13790` |

The two editions share the `snowluma` VM. With the setting on, ⌘Q stops this gateway and its QQ container. With it off, quitting also shuts down the shared VM, taking the other edition offline. Closing the window leaves the app in the menu bar.

## Installation and removal

Windows uses separate `DoubaoSnowLuma` and `WorkBuddySnowLuma` distributions. Reinstalling checks and reuses the existing Doubao instance. On either platform, remove only the app or select QQ containers, volumes and images separately. The wizard reports other detected users of shared resources. Deleting the shared Mac VM erases WB container data. Removing system WSL can disable other Windows applications. Both options start unchecked.

## Features

- **Sessions** — Group and private chats, linked contexts, pending messages, interruption, cancellation and retries. The signed-in CLI supplies models and reasoning levels. Gateway controls for context compression and usage statistics have been removed.
- **QQ tools** — Images, stickers, files, voice transcripts, group management, subscriptions and Qzone tasks. Availability depends on bridge support, account capabilities and conversation permissions.
- **Extensions** — Import copies of Skills and stdio, HTTP or SSE MCP services and grant them per conversation. The CLI can still discover built-in, user and project extensions. Disabling a gateway copy only affects that copy. The Mac UI can list CLI-reported Skills.
- **Workspaces** — Each turn sets the directory using `-C`, ACP and an explicit task instruction. The gateway checks the returned path. Cross-directory reads are allowed. In workspace-write mode the gateway approves edits inside the assigned directory and denies shell commands. Assess third-party MCP servers and native CLI tools separately.
- **Recovery** — Recreate missing folders, a memory template or a missing binding file from its surviving copy. Adding a removed QQ target again can reconnect its archived binding. If remote history is gone, start a new session with local files and pending messages intact. Recover deleted file contents from backups.

The Mac app stores session data under `~/Library/Application Support/DoubaoQQGateway/runtime`. It leaves the Doubao desktop workspace preference unchanged. The CLI may also create its own session folders.

## Build and verify

Use an Apple Silicon Mac with the Swift toolchain and Node.js 22 or later. The wizard can install `@bytedance/doubao-cli`. This build was tested with version `2.42.1`.

```sh
npm ci
npm test
npm run audit:public
zsh modules/macos-app/Scripts/build-app.sh --dev
zsh modules/macos-app/Scripts/build-pkg.sh
```

`npm run demo` starts a read-only demo at `http://127.0.0.1:13790/client.html`. If the LAN console is already running, use `DEMO_PORT=13792 npm run demo`.

`node scripts/verify-doubao.mjs --live-cli` sends synthetic messages through the signed-in Doubao account. It uses a temporary directory and a loopback OneBot double to test deduplication, delivery, removal, re-adding and rebinding. It sends no real QQ messages and operates no devices. Two live QQ logins still require verification on the destination Mac. The [Windows build workflow](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/actions/workflows/build-windows-installer.yml) produces an installer and checksum. Validate desktop sign-in and WSL containers on a Windows machine.

[Persona](docs/PERSONA_GUIDE.md) · [Home automation](docs/HOME_ASSISTANT.md) · [Local configuration](docs/LOCAL_CUSTOMIZATION.md) · [Voice licenses](docs/voice-licenses/NOTICE.txt) · [Template credits](persona/QQ-BRIDGE-NOTICE.txt)
