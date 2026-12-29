[简体中文](GUIDE.zh-CN.md) · **English**

# Setup and permissions

[Overview](../README.en.md) · [macOS](MACOS_VM_DEPLOYMENT.md) · [Windows](WINDOWS.en.md) · [Recovery](readme-reference.zh-CN.md)

## Getting started

Use the wizard to prepare and sign in to the official CLI. Verify the active account with `doubao auth status --verify` and inspect the model catalog with `doubao model list --json`. Keep any private details in the output confidential.

Add approved groups and private contacts in the sidebar. Choose a model, reasoning level and local permissions per conversation. Pausing dispatch retains incoming messages. Each conversation also has a reply switch. Home automation, calendars, reminders, group management and Qzone actions have separate controls.

Linking a private chat to a group shares its session and directory. Private messages can affect future group replies. Unlinking the chat leaves prior content in the group session. Only link mutually trusted channels.

## QQ voice transcription

In managed groups and private chats, the gateway first uses a transcript supplied with the message. If none is available, it calls `fetch_ptt_text` on the QQ bridge with the original message ID. On an error, timeout or empty result, it locally transcribes cached QQ SILK recordings, often named `.amr`. Regular audio uploads remain file attachments.

The Mac installer bundles [SenseVoiceSmall](https://github.com/FunAudioLLM/SenseVoice) from Alibaba’s FunASR team, converted to INT8 by the sherpa-onnx team. The fallback runs offline without an extra key or separate installation. No recording is sent to another speech service. The transcript goes to the configured agent with the conversation. For source installations, run `npm run prepare:voice` once after `npm ci` to download, verify and test the model using curl and tar. [Model and third-party licenses](voice-licenses/NOTICE.txt)

The agent receives a voice label and a separate machine transcript. Local results carry an extra source label. Confirm ambiguous names, homophones, numbers and times before important actions. The gateway never posts a separate transcript to QQ or treats it as a typed control command. Group wake rules remain unchanged.

Local recognition processes cached clips up to 90 seconds and 2 MiB each. An expired, oversized or unsupported clip, or a second failure, produces a transcription failure label. Existing attachment permissions and retention rules still apply.

## Extensions

Open **Settings → Extensions** on macOS, Windows or the web console. Calendar, Reminders, home automation, QQ and Qzone retain their own controls. Import any additional Doubao desktop extensions you want the gateway to use.

1. Choose **Skills** or **MCP**. Import from compatible local .agents, Doubao, WorkBuddy or CodeBuddy directories, enter an absolute path on the gateway host, select a ZIP path, or provide a public GitHub repository or `tree` URL. Skills require a directory containing `SKILL.md`. For MCP, use `mcp.json` or paste a server definition. Specify a name when the file lists multiple servers. The gateway copies the configuration only. Use absolute paths and make sure commands, dependencies and sign-in are available on the host.
2. New extensions default to the OWNER private chat with OWNER approval. Choose all chats, include selected chats or exclude selected chats. The **By chat** tab lets you toggle extensions for one group or contact. Linked chats use the actual channel of each turn.
3. Choose **OWNER approval** or **Everyone** for each item. The Agent considers whether the OWNER requested or approved this use across relevant turns. Everyone lets any member of an assigned chat request use. Both settings are prompt instructions and cannot guarantee enforcement.
4. Installation, updates, reloads, disabling, policy changes and deletion take effect on the next ordinary chat turn. No conversation reset is required. Updates retain grants. Confirming deletion removes the gateway copy and grants, preserving the original source. Completed actions remain in effect. Automatic subscriptions, scheduled jobs and temporary background tasks omit extra extensions.

| Local permission | Assigned extensions |
| --- | --- |
| Read only | The Agent can read Skills and sees MCP tools directly. Instructions limit use to queries. |
| Workspace write | The Agent can read Skills and discover MCP tools on demand. The gateway approves in-workspace edits and denies shell commands. |
| Full access | The Agent can read Skills and discover MCP tools on demand. Local tools can operate the entire computer. |

**Install trusted extensions only.** MCP servers act with their own process or account permissions. Local file limits cannot constrain these services. Limit write-capable servers to trusted channels. Protect the management console, which can install executable commands, and local configuration files that may contain credentials.

The OWNER can also ask the Agent to install, update or remove extensions via `list_extensions` and `manage_extensions` in an independent, full-access private chat. The Agent uses `read_extension_skill` to read assigned materials. The gateway manages `skills/<name>/SKILL.md`, `mcp/<name>/server.json` and `permissions.json`. Keep secrets out of QQ.

- macOS defaults to `~/Library/Application Support/DoubaoQQGateway/extensions`.
- Windows defaults to `%LOCALAPPDATA%\Doubao QQ Gateway\extensions`.
- Source deployments default to `runtime/extensions`. When `DOUBAO_QQ_RUNTIME_DIR` is set, the extensions directory sits next to that runtime directory. The console displays the actual location.

## Native Doubao extensions

The gateway manages imported copies, enablement, conversation scopes and approval instructions. The Mac skill list comes from `doubao skill list --json` in the CLI startup directory. Projects can contribute additional skills. This CLI version provides no equivalent native MCP inventory. Disable native sources in Doubao or the corresponding project configuration.

The gateway passes assigned MCP servers through ACP and denies approval requests from unassigned servers when the CLI asks. Third-party processes, built-in extensions and automatic discovery can still affect the environment. These workspace and approval controls provide no OS-level isolation.

[Local configuration](LOCAL_CUSTOMIZATION.md) · [Deployment](DEPLOYMENT.md) · [Security](../SECURITY.md)
