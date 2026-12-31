[简体中文](README.md) | **English**

# Doubao QQ Gateway

Run QQ group and private conversations through the official Doubao CLI. This edition branches from WorkBuddy QQ Gateway 0.4.3 (`8ad22df`) and includes native macOS and Windows clients and a web console. Doubao accepts tasks over ACP. The gateway selects messages, manages workspaces and checks permissions and reply destinations.

[Download the installer](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/releases/latest) · Choose `arm64.pkg` for macOS 14+ on Apple silicon or `win-x64-setup.exe` for Windows x64. Sign in to a GitHub account with access to this repository. Check the download against `SHA256SUMS.txt` on the release page.

[Setup and permissions](docs/GUIDE.en.md) · [Mac coexistence](docs/MACOS_VM_DEPLOYMENT.md) · [Recovery](docs/readme-reference.zh-CN.md) · [Windows](docs/WINDOWS.en.md) · [Windows handoff in Chinese](docs/WINDOWS_HANDOFF.zh-CN.md) · [Security](SECURITY.md)

## Start on macOS

1. Run the downloaded `.pkg` and open **Doubao QQ Gateway** from Applications. The app uses an ad hoc signature. The installer is unsigned and has no notarization.
2. Check Node.js, Doubao CLI login and Colima in the setup wizard. If WorkBuddy is already running, select the existing SnowLuma image. Expand the container details to inspect all three dedicated volumes.
3. Set the owner and bot QQ IDs. Use a second bot account when running both editions. Apply the separate OneBot configuration, sign in through this edition’s QR desktop and verify connectivity.
4. Add approved groups and private contacts before enabling replies and dispatch.

| macOS resource | WorkBuddy default | Doubao default |
| --- | --- | --- |
| Container | `snowluma` | `snowluma-doubao` |
| Bridge data `/app/data` | `snowluma-data` | `snowluma-doubao-data` |
| QQ configuration `/app/.config` | `snowluma-qq-config` | `snowluma-doubao-qq-config` |
| QQ local data `/app/.local/share` | `snowluma-qq-data` | `snowluma-doubao-qq-data` |
| OneBot HTTP / WebSocket | `3000 / 3001` | `13000 / 13001` |
| Admin / QR desktop | `5099 / 6081` | `15099 / 16081` |
| Hub / optional LAN console | `3789 / 3790` | `13789 / 13790` |

Both editions share the `snowluma` VM. Closing the window leaves the app in the menu bar. ⌘Q stops this gateway and its QQ container. While the other edition runs, the keep-running switch turns on temporarily. Turn it off to review affected services and confirm shutdown on quit. By default, the last gateway stops the idle VM. A manual keep-running preference persists.

## Installation and removal

The Windows installer is unsigned. Verify its checksum, run the `.exe` and follow the [Windows setup guide](docs/WINDOWS.en.md). The two editions use separate `DoubaoSnowLuma` and `WorkBuddySnowLuma` distributions. Reinstalling checks and reuses the existing Doubao instance.

On either platform, remove only the app or select QQ containers, volumes and images separately. The wizard reports other detected users of shared resources. VM removal is blocked if the other edition or its data is detected. Removing system WSL can disable other Windows applications. Both options start unchecked.

## Features

- **Sessions** — Group, private and linked conversations support queued messages, interruptions, cancellation and retries. Model and reasoning settings follow the signed-in account by default. The gateway sends the persona and rules on the first turn and refreshes them when they change or history is missing. It has no controls for context compression or usage statistics.
- **QQ tools** — Images, stickers, files, voice transcripts, group management, subscriptions and Qzone tasks. Availability depends on bridge support, account capabilities and conversation permissions.
- **Extensions** — Ask the agent in group or private chats to install, update and assign gateway Skills and MCP servers. It judges OWNER authorization across turns. The CLI can also discover built-in, user and project extensions. Disabling a gateway copy affects only that copy.
- **Execution and workspaces** — Doubao uses Always Allow so QQ never waits for approval. The gateway checks the working directory when creating or loading a session. The agent can read other workspaces as needed. QQ transfer settings govern files sent or saved by the gateway. They cannot restrict shell commands or third-party tools. Only connect trusted chats.
- **Recovery** — If you delete a conversation in Doubao, the next request creates a replacement in the same workspace, reloads the persona and extensions, and processes queued messages. Deleted Doubao history cannot be restored. File contents require a backup.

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
