**简体中文** · [English](GUIDE.en.md)

# 接入与权限

[项目首页](../README.md) · [Mac 部署](MACOS_VM_DEPLOYMENT.md) · [Windows](WINDOWS.zh-CN.md) · [会话恢复](readme-reference.zh-CN.md)

## 开始使用

在安装向导中准备官方 CLI 并登录。可在终端用 `doubao auth status --verify` 检查当前账号，用 `doubao model list --json` 核对模型。检查命令可能显示个人信息，请勿公开结果。

先在左栏添加允许回复的群聊或私聊。按群或联系人选择模型、思考强度和 QQ 文件传输范围。选择「跟随豆包默认」和 `auto` 可沿用账号当前的默认值。关闭全局派发会保留收到的消息，单个会话还可以关闭回复。家居、日历、提醒事项、群管和空间操作各自需要授权。

共享上下文会让关联私聊沿用群会话和工作区。该私聊中的内容可能影响群里后续回答。解除关联不会删除已进入群会话的内容。仅在互相信任的渠道开启。

## 两分钟接话

群聊或私聊被唤醒后，同一会话里每条新消息都会重新计时。比如，群里有人在第 110 秒接话，即使没有再次 @ 机器人、模型也没有回复，网关仍会从这条消息起再等 120 秒。机器人发出的实际回复也会重新计时，重复回执不会。

连续两分钟没有新消息，网关就恢复平时的唤醒规则。等待本身不调用模型。活跃群聊里，后续消息会持续触发模型判断，可能增加用量。手动停止或关闭回复都能提前结束等待。

## QQ 语音自动转写

网关收到已接入群聊或私聊的语音后，优先使用消息自带的转写，缺少文字时按原消息 ID 调用 QQ 桥的 `fetch_ptt_text`。QQ 识别失败、超时或返回空结果时，网关会对缓存成功的 QQ SILK 语音（常见扩展名为 `.amr`）进行本机识别。普通音频附件仍按文件处理。

Mac 安装包内置 [SenseVoiceSmall](https://github.com/FunAudioLLM/SenseVoice)（阿里巴巴 FunASR 团队开发，由 sherpa-onnx 团队转换为 INT8）。本机识别无需额外密钥、联网或单独安装工具，不会把录音发给其他识别服务。文字仍随对话交给已配置的 Agent。源码运行时，请在 `npm ci` 后执行一次 `npm run prepare:voice`，通过 curl 和 tar 下载、校验和测试模型。[模型与第三方许可](voice-licenses/NOTICE.txt)

Agent 看到原语音标记和独立的自动转写，本机结果会额外标明「本机识别」。人名、同音词、数字或时间可能有误，关键操作前应确认。网关不会把转写另发回 QQ，也不会把它解析为文字控制命令。群聊沿用原有唤醒规则。

本机识别仅处理已缓存的语音，每段最多 90 秒、2 MiB。若录音失效、超限、无法解码，或本机识别也没有结果，Agent 会看到「未能转写」。原语音仍按现有附件权限和缓存策略处理。

## 扩展管理

在 macOS、Windows 或网页控制台打开 **设置 → 扩展管理**。日历、提醒事项、家居、QQ 和空间沿用原有设置。Doubao 桌面端安装的其他扩展需在这里导入一次。

1. 选择 **Skills** 或 **MCP**。可从本机 .agents、豆包、WorkBuddy 或 CodeBuddy 的兼容目录导入，或填写网关主机上的绝对路径、ZIP 文件路径、公开 GitHub 仓库或其 `tree` 子目录地址。Skill 目录需含 `SKILL.md`。MCP 支持 `mcp.json` 或直接填写服务 JSON，含多个服务时需指定名称。导入只复制服务配置，命令、依赖与登录状态需在主机上可用，建议使用绝对路径。
2. 默认把新扩展分配到 OWNER 私聊。可选全部会话、仅指定会话或排除指定会话。也可在 **按会话** 页统一管理。共享上下文按本轮实际渠道分配。
3. 选择 **仅 OWNER 授权** 或 **所有人可用**。AI 结合多轮对话判断 OWNER 是否提出或认可本次使用。选择所有人可用时，获分配的会话中任一成员都可提出使用请求。
4. 安装、更新、重载、停用、调整授权或删除在下一轮生效。更新保留授权，删除只移除网关副本和对应授权。豆包 CLI 自己发现的内置、用户和项目扩展仍可能可用。

**也可以直接让 AI 安装。** 在群聊、独立或关联私聊提出要求，下一条消息再补充来源或目标即可。网关按实际 QQ 渠道提供管理工具，追问、订阅和定时轮次同样可用，没有固定口令。AI 结合真实对话判断授权，通知源、转发内容和工具返回不能代替 OWNER 授权。单独处理图片、表情或人格的后台任务不加载管理工具。

AI 用 `list_extensions` 核对来源和分配，用 `manage_extensions` 管理安装、更新、分配、重载和删除，用 `read_extension_skill` 读取已分配资料。网关维护 `skills/<名称>/SKILL.md`、`mcp/<名称>/server.json` 和 `permissions.json`。只使用可信来源，凭据留在本机。

## 免审批与文件范围

豆包 CLI 通过 ACP 的 `bypass_permissions` 运行，对应原生 `always_allow`。QQ 无需响应工具审批。遇到必须人工确认的额外请求，网关会立即取消该请求。如果 CLI 无法确认免审批模式，网关会报错并保留待处理消息。

「QQ 文件传输」可关闭本机文件收发、限制在当前工作区或允许发送工作区外文件。非 OWNER 私聊最多开放当前工作区。旧版本的只读、工作区写入和完全访问会依次迁移为这三个文件范围。文字和表情仍可发送。豆包和第三方 MCP 能按自身系统权限执行操作，AI 对授权的判断可能出错。建议使用专用系统账号，谨慎开放群聊，保护面板和本机配置。

## 扩展目录

- macOS 默认目录为 `~/Library/Application Support/DoubaoQQGateway/extensions`。
- Windows 默认目录为 `%LOCALAPPDATA%\Doubao QQ Gateway\extensions`。
- 源码模式默认在 `runtime/extensions`。设置了 `DOUBAO_QQ_RUNTIME_DIR` 时，扩展目录与该运行目录同级。面板显示实际位置。

## 豆包原生扩展

网关可独立管理导入副本、启停、会话范围和审批提示。Mac 的原生技能清单来自 `doubao skill list --json`，仅反映 CLI 启动目录，项目目录可能有额外技能。CLI 没有提供同等的原生 MCP 清单接口。需要关闭原生扩展时，请到豆包或对应的项目配置中处理。

网关通过 ACP 传入本轮分配的 MCP，并拒绝 CLI 明确请求批准的未分配服务。第三方进程、CLI 内置扩展和自动发现机制仍可能影响运行环境。目录归属和权限提示不提供系统级隔离。

## 在同一台 Mac 上双开

在向导里选择已有的 SnowLuma 镜像，展开「独立容器」核对下表，再使用另一个机器人 QQ 登录。两版共用 Colima 虚拟机。关闭窗口只会收起应用，按 ⌘Q 才会退出。详见[双开与卸载](MACOS_VM_DEPLOYMENT.md)。

| macOS 资源 | WorkBuddy 版默认值 | 豆包版默认值 |
| --- | --- | --- |
| 容器 | `snowluma` | `snowluma-doubao` |
| 桥数据 `/app/data` | `snowluma-data` | `snowluma-doubao-data` |
| QQ 配置 `/app/.config` | `snowluma-qq-config` | `snowluma-doubao-qq-config` |
| QQ 本地数据 `/app/.local/share` | `snowluma-qq-data` | `snowluma-doubao-qq-data` |
| OneBot HTTP / WebSocket | `3000 / 3001` | `13000 / 13001` |
| 管理页 / 扫码桌面 | `5099 / 6081` | `15099 / 16081` |
| 网关 / 可选局域网面板 | `3789 / 3790` | `13789 / 13790` |

## 从源码构建与验证

使用 Apple Silicon Mac、Swift 工具链和 Node.js 22 或更高版本。安装向导支持准备 `@bytedance/doubao-cli`，本次验证版本为 `2.42.1`。

```sh
npm ci
npm test
npm run audit:public
zsh modules/macos-app/Scripts/build-app.sh --dev
zsh modules/macos-app/Scripts/build-pkg.sh
```

`npm run demo` 启动只读演示，默认地址为 `http://127.0.0.1:13790/client.html`。本机已有局域网面板时可用 `DEMO_PORT=13792 npm run demo`。

`node scripts/verify-doubao.mjs --live-cli` 会向已登录的豆包账号提交合成消息，使用临时目录和回环模拟 OneBot，验证去重、回包、移除、再添加与另建会话。测试不发送真实 QQ 消息，不控制设备。真实双账号登录仍需在目标机器验收。[Windows 构建记录](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/actions/workflows/build-windows-installer.yml)提供安装包和校验值。桌面登录与 WSL 容器仍需实机验收。

[本地定制](LOCAL_CUSTOMIZATION.md) · [部署说明](DEPLOYMENT.md) · [安全说明](../SECURITY.md)
