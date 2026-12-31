<p align="right"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center"><img src="docs/assets/hero-banner.svg" width="100%" alt="Doubao QQ Gateway"></h1>

<p align="center">Use Doubao in QQ chats to summarize updates and handle files with your account’s model settings.</p>

<p align="center">
  <a href="https://github.com/DrivingGodJ/doubao-qq-agent-gateway/releases/latest"><strong>Download</strong></a> ·
  <a href="docs/GUIDE.en.md">Guide</a> ·
  <a href="https://github.com/DrivingGodJ/workbuddy-qq-agent-gateway/blob/main/README.en.md"><strong>WorkBuddy edition ↗</strong></a>
</p>

<a href="docs/screenshots/workspace-macos.png"><img src="docs/screenshots/workspace-macos.png" width="100%" alt="Doubao on macOS drafting an event notice from group messages. The inspector shows Always Allow and the QQ file scope."></a>
<p align="center"><sub>Native macOS app · v0.4.4 · Chinese interface with sample data · Click to enlarge</sub></p>

## Choose an edition

| | [WorkBuddy](https://github.com/DrivingGodJ/workbuddy-qq-agent-gateway/blob/main/README.en.md) | **Doubao** |
| --- | --- | --- |
| Connection | CodeBuddy CLI and Agent SDK | Official Doubao CLI over ACP |
| Execution | Read-only, workspace write or full access | Always Allow, without tool approval prompts |
| Deleted chat | Reuse the session ID on supported CLIs | Start a new session in the same workspace on the next request |

Choose Doubao to follow your account’s model and reasoning settings. After recreating a session, the gateway reloads its persona and extensions and continues processing queued messages. Neither edition can restore deleted chat history.

## Install and connect

1. Download the installer from [GitHub Releases](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/releases/latest). Choose `arm64.pkg` for macOS 14+ on Apple silicon or `win-x64-setup.exe` for [Windows 10 (2004+) or 11 x64](docs/WINDOWS.en.md). To upgrade, quit the old version and install over it.
2. Open **Doubao QQ Gateway**. Follow the six-step wizard to set up dependencies, sign in to the Doubao CLI, and configure SnowLuma and OneBot. Enter the owner and bot QQ IDs, then scan the QR code with a separate bot account.
3. Verify the connection and add trusted groups or contacts. Review the QQ file transfer scope before enabling replies and global dispatch.

> **Review access before connecting**. Doubao runs in native `always_allow` mode. QQ transfer settings govern files sent or saved through the gateway. They cannot restrict local commands. AI can misinterpret owner approval. Third-party MCP servers run with their own permissions. Use trusted chats and extensions only. [Security notes in Chinese](SECURITY.md)

Check the download against `SHA256SUMS.txt` on the release page. The Mac app uses an ad hoc signature. The Mac installer is unsigned and unnotarized. The Windows installer is unsigned.

## Try it in QQ

- **Follow a group discussion.** Once the group settles on a new time and place, ask for an updated event announcement ready to post. Each group and direct message has its own context by default.
- **Work with voice, images and files.** The gateway tries QQ transcription first and falls back to local recognition. It can read merged forwards, exchange images and files, and send native QQ stickers.
- **Route notices.** Add a class group as a read-only source. Batch updates over a collection window, deliver them to subscribed groups or contacts, and check each delivery in the panel.
- **Customize replies and tools.** Import a [persona](docs/PERSONA_GUIDE.md) (Chinese), organize stickers, and assign [Skills and MCP servers](docs/GUIDE.en.md#extensions) per chat. Changes take effect on the next turn. Calendar, reminders, smart home and Qzone features depend on local setup and bridge support.

<details>
<summary>View live replies on your phone · Expand the LAN panel preview</summary>

Enable the LAN panel in the desktop app and set a password. On the same network, open the displayed address on your phone. To preview the read-only demo on your computer, run `npm run demo` from the repository and visit `http://127.0.0.1:13790/client.html`. The demo uses sample data and requires no QQ sign-in.

<p align="center"><a href="docs/screenshots/phone-panel.png"><img src="docs/screenshots/phone-panel.png" width="275" alt="Mobile Doubao panel with incoming messages and a live reply"></a></p>

</details>

## Running both editions

Install either app on its own or run both on one computer with **two separate QQ bot accounts**. The Mac apps share a Colima VM and keep separate containers and volumes. Windows uses a dedicated WSL 2 distribution for each app.

Closing the window hides the app. Quitting from the menu bar or tray stops its container and, by default, the idle engine. If another service needs the same engine, the keep-running switch turns on temporarily. Turn it off to review the impact before quitting. The uninstaller removes only the app by default. You can select additional data to remove.

## Documentation and support

| Topic | Resources |
| --- | --- |
| Setup | [User guide](docs/GUIDE.en.md) · [macOS (Chinese)](docs/MACOS_VM_DEPLOYMENT.md) · [Windows](docs/WINDOWS.en.md) |
| Customization (Chinese) | [Persona format](docs/PERSONA_GUIDE.md) · [Local settings](docs/LOCAL_CUSTOMIZATION.md) · [Home Assistant](docs/HOME_ASSISTANT.md) |
| Development | [Session recovery (Chinese)](docs/readme-reference.zh-CN.md) · [Port map](docs/GUIDE.en.md#running-both-editions-on-a-mac) · [Build from source](docs/GUIDE.en.md#build-and-verify) · [Windows tests (Chinese)](docs/WINDOWS_HANDOFF.zh-CN.md) |
| Feedback | [Report an issue](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/issues) · [Security (Chinese)](SECURITY.md) |

This edition builds on [WorkBuddy QQ Gateway 0.4.3](https://github.com/DrivingGodJ/workbuddy-qq-agent-gateway/tree/v0.4.3) and is maintained independently. Third-party services and assets have their own terms. See [persona credits](persona/QQ-BRIDGE-NOTICE.txt) and [offline voice licenses](docs/voice-licenses/NOTICE.txt).
