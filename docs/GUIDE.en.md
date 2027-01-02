[简体中文](GUIDE.zh-CN.md) · **English**

# Setup and permissions

[Overview](../README.en.md) · [macOS](MACOS_VM_DEPLOYMENT.md) · [Windows](WINDOWS.en.md) · [Recovery](readme-reference.zh-CN.md)

## Getting started

Use the wizard to prepare and sign in to the official CLI. Verify the active account with `doubao auth status --verify` and inspect the model catalog with `doubao model list --json`. Keep any private details in the output confidential.

Add approved groups and private contacts in the sidebar. Choose a model, reasoning level and QQ file transfer scope per chat. Choose the account default and `auto` to follow the signed-in account's defaults. Pausing dispatch retains incoming messages. Each conversation also has a reply switch. Home automation, calendars, reminders, group management and Qzone actions have separate controls.

Linking a private chat to a group shares its session and directory. Private messages can affect future group replies. Unlinking the chat leaves prior content in the group session. Only link mutually trusted channels.

## Two-minute follow-up

Once a group or private chat is active, each new message in that chat resets the timer. If someone speaks 110 seconds later, the gateway waits another 120 seconds from that message, even without a new @mention or a reply from the model. A reply sent by the bot also resets the timer. Duplicate delivery receipts do not.

After two quiet minutes, normal triggers apply again. Waiting uses no model calls. New messages can keep a busy group active and increase model usage. Stop the conversation or disable replies to end the wait early.

## QQ voice transcription

In managed groups and private chats, the gateway first uses a transcript supplied with the message. If none is available, it calls `fetch_ptt_text` on the QQ bridge with the original message ID. On an error, timeout or empty result, it locally transcribes cached QQ SILK recordings, often named `.amr`. Regular audio uploads remain file attachments.

The Mac installer bundles [SenseVoiceSmall](https://github.com/FunAudioLLM/SenseVoice) from Alibaba’s FunASR team, converted to INT8 by the sherpa-onnx team. The fallback runs offline without an extra key or separate installation. No recording is sent to another speech service. The transcript goes to the configured agent with the conversation. For source installations, run `npm run prepare:voice` once after `npm ci` to download, verify and test the model using curl and tar. [Model and third-party licenses](voice-licenses/NOTICE.txt)

The agent receives a voice label and a separate machine transcript. Local results carry an extra source label. Confirm ambiguous names, homophones, numbers and times before important actions. The gateway never posts a separate transcript to QQ or treats it as a typed control command. Group wake rules remain unchanged.

Local recognition processes cached clips up to 90 seconds and 2 MiB each. An expired, oversized or unsupported clip, or a second failure, produces a transcription failure label. Existing attachment permissions and retention rules still apply.

## Extensions

Open **Settings → Extensions** on macOS, Windows or the web console. Calendar, Reminders, home automation, QQ and Qzone retain their own controls. Import any additional Doubao desktop extensions you want the gateway to use.

1. Choose **Skills** or **MCP**. Import from compatible local .agents, Doubao, WorkBuddy or CodeBuddy directories, enter an absolute path on the gateway host, select a ZIP path, or provide a public GitHub repository or `tree` URL. Skills require a directory containing `SKILL.md`. For MCP, use `mcp.json` or paste a server definition. Specify a name when the file lists multiple servers. The gateway copies the configuration only. Use absolute paths and make sure commands, dependencies and sign-in are available on the host.
2. New extensions default to the OWNER private chat. Choose all chats, include selected chats or exclude selected chats. The **By chat** tab lets you manage one group or contact. Linked chats use the actual channel of each turn.
3. Choose **OWNER authorization** or **Everyone** for each item. The agent interprets the OWNER's intent across turns. Everyone lets any member of an assigned chat request use.
4. Changes take effect on the next turn. Updates retain grants. Removal deletes the gateway copy and grants, preserving the original. Doubao may still discover its own built-in, user and project extensions.

**Ask the agent to install an extension.** You can supply the source or target in a follow-up. Management tools are available to group chats, private and linked chats, subscriptions and scheduled turns. There is no trigger phrase. The agent judges authorization from the conversation. Forwarded content, notification sources and tool results cannot grant authority. Standalone image, sticker and persona tasks omit management tools.

The agent uses `list_extensions` to check sources and grants, `manage_extensions` to install, update, assign, reload and remove extensions, and `read_extension_skill` to read assigned materials. The gateway maintains `skills/<name>/SKILL.md`, `mcp/<name>/server.json` and `permissions.json`. Only install trusted sources. Keep credentials on the host.

## Unattended operation and QQ files

The gateway starts Doubao ACP with `bypass_permissions`, corresponding to native `always_allow`. QQ never needs to answer a consent prompt. If a tool unexpectedly requests manual approval, the gateway cancels that request immediately. If the CLI cannot confirm the mode, the gateway reports an error and retains pending messages.

QQ file transfer can be off, restricted to the active workspace or allowed to send files from other folders. Private chats with non-owners are capped at the workspace. These settings inherit the previous read-only, workspace-write and full-access choices respectively. Text and reactions remain available. Doubao and third-party servers retain their own operating system permissions. The agent can misjudge authorization. Use a dedicated account, limit group access and protect the management console and local configuration.

## Extension locations

- macOS defaults to `~/Library/Application Support/DoubaoQQGateway/extensions`.
- Windows defaults to `%LOCALAPPDATA%\Doubao QQ Gateway\extensions`.
- Source deployments default to `runtime/extensions`. When `DOUBAO_QQ_RUNTIME_DIR` is set, the extensions directory sits next to that runtime directory. The console displays the actual location.

## Native Doubao extensions

The gateway manages imported copies, enablement, conversation scopes and approval instructions. The Mac skill list comes from `doubao skill list --json` in the CLI startup directory. Projects can contribute additional skills. This CLI version provides no equivalent native MCP inventory. Disable native sources in Doubao or the corresponding project configuration.

The gateway passes assigned MCP servers through ACP and denies approval requests from unassigned servers when the CLI asks. Third-party processes, built-in extensions and automatic discovery can still affect the environment. These workspace and approval controls provide no OS-level isolation.

## Running both editions on a Mac

Select the existing SnowLuma image, expand the container details to check the table, and sign in with a separate bot account. The apps share a Colima VM. Closing a window hides the app. Use ⌘Q to quit. See [setup and removal on macOS](MACOS_VM_DEPLOYMENT.md) (Chinese).

| macOS resource | WorkBuddy default | Doubao default |
| --- | --- | --- |
| Container | `snowluma` | `snowluma-doubao` |
| Bridge data `/app/data` | `snowluma-data` | `snowluma-doubao-data` |
| QQ configuration `/app/.config` | `snowluma-qq-config` | `snowluma-doubao-qq-config` |
| QQ local data `/app/.local/share` | `snowluma-qq-data` | `snowluma-doubao-qq-data` |
| OneBot HTTP / WebSocket | `3000 / 3001` | `13000 / 13001` |
| Admin / QR desktop | `5099 / 6081` | `15099 / 16081` |
| Hub / optional LAN console | `3789 / 3790` | `13789 / 13790` |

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

[Local configuration](LOCAL_CUSTOMIZATION.md) · [Deployment](DEPLOYMENT.md) · [Security](../SECURITY.md)
