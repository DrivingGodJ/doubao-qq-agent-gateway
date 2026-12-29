**简体中文** · [English](GUIDE.en.md)

# 接入与权限

[项目首页](../README.md) · [Mac 部署](MACOS_VM_DEPLOYMENT.md) · [Windows](WINDOWS.zh-CN.md) · [会话恢复](readme-reference.zh-CN.md)

## 开始使用

在安装向导中准备官方 CLI 并登录。可在终端用 `doubao auth status --verify` 检查当前账号，用 `doubao model list --json` 核对模型。检查命令可能显示个人信息，请勿公开结果。

先在左栏添加允许回复的群聊或私聊。按群或联系人选择模型、推理档位和本机权限。关闭全局派发会保留收到的消息，单个会话还可以关闭回复。家居、日历、提醒事项、群管和空间操作各自需要授权。

共享上下文会让关联私聊沿用群会话和工作区。该私聊中的内容可能影响群里后续回答。解除关联不会删除已进入群会话的内容。仅在互相信任的渠道开启。

## QQ 语音自动转写

网关收到已接入群聊或私聊的语音后，优先使用消息自带的转写，缺少文字时按原消息 ID 调用 QQ 桥的 `fetch_ptt_text`。QQ 识别失败、超时或返回空结果时，网关会对缓存成功的 QQ SILK 语音（常见扩展名为 `.amr`）进行本机识别。普通音频附件仍按文件处理。

Mac 安装包内置 [SenseVoiceSmall](https://github.com/FunAudioLLM/SenseVoice)（阿里巴巴 FunASR 团队开发，由 sherpa-onnx 团队转换为 INT8）。本机识别无需额外密钥、联网或单独安装工具，不会把录音发给其他识别服务。文字仍随对话交给已配置的 Agent。源码运行时，请在 `npm ci` 后执行一次 `npm run prepare:voice`，通过 curl 和 tar 下载、校验和测试模型。[模型与第三方许可](voice-licenses/NOTICE.txt)

Agent 看到原语音标记和独立的自动转写，本机结果会额外标明「本机识别」。人名、同音词、数字或时间可能有误，关键操作前应确认。网关不会把转写另发回 QQ，也不会把它解析为文字控制命令。群聊沿用原有唤醒规则。

本机识别仅处理已缓存的语音，每段最多 90 秒、2 MiB。若录音失效、超限、无法解码，或本机识别也没有结果，Agent 会看到「未能转写」。原语音仍按现有附件权限和缓存策略处理。

## 扩展管理

在 macOS、Windows 或网页控制台打开 **设置 → 扩展管理**。日历、提醒事项、家居、QQ 和空间沿用原有设置。Doubao 桌面端安装的其他扩展需在这里导入一次。

1. 选择 **Skills** 或 **MCP**。可从本机 .agents、豆包、WorkBuddy 或 CodeBuddy 的兼容目录导入，或填写网关主机上的绝对路径、ZIP 文件路径、公开 GitHub 仓库或其 `tree` 子目录地址。Skill 目录需含 `SKILL.md`。MCP 支持 `mcp.json` 或直接填写服务 JSON，含多个服务时需指定名称。导入只复制服务配置，命令、依赖与登录状态需在主机上可用，建议使用绝对路径。
2. 新装默认选中 OWNER 私聊并要求 OWNER 批准。可选择全部会话、仅指定会话或屏蔽指定会话。也可以在 **按会话** 页统一开关某个群或私聊的扩展。共享上下文仍按本轮实际渠道分配。
3. 每项单独选择 **仅 OWNER 批准** 或 **所有人可用**。前者由 Agent 结合多轮对话判断 OWNER 是否亲自提出或认可这次用途。后者允许已分配会话里的任何成员提出使用请求。两项均为提示词软权限，不能保证阻止误用。
4. 安装、更新、重载、停用、授权或删除后，在下一轮普通聊天自动刷新，无需重置会话。更新保留原授权。确认删除会移除网关副本和授权，保留原始文件。不会撤回已经执行的操作。订阅自动处理、定时任务和临时后台任务不加载额外扩展。

| 本机执行权限 | 已分配的扩展 |
| --- | --- |
| 只读 | 可读 Skill，MCP 工具直接加载。提示 Agent 仅查询。 |
| 工作区写入 | 可读 Skill、按需查找 MCP。网关仅批准工作区内的文件编辑，拒绝命令执行。 |
| 完全访问 | 可读 Skill、按需查找 MCP。本机工具能操作整台电脑。 |

**仅安装可信扩展。** 第三方 MCP 可按其进程权限或服务账号执行操作，本机文件限制不能约束这些服务。只给可信渠道分配有写入能力的服务。管理面板可以安装可执行命令，请保护面板和含凭据的本机配置。

还可在完全访问的 OWNER 独立私聊中要求 Agent 通过 `list_extensions` 和 `manage_extensions` 安装、更新或删除。Agent 通过 `read_extension_skill` 读已分配的资料。配置由网关统一写入 `skills/<名称>/SKILL.md`、`mcp/<名称>/server.json` 及 `permissions.json`，无需手改文件或在 QQ 发送密钥。

- macOS 默认目录为 `~/Library/Application Support/DoubaoQQGateway/extensions`。
- Windows 默认目录为 `%LOCALAPPDATA%\Doubao QQ Gateway\extensions`。
- 源码模式默认在 `runtime/extensions`。设置了 `DOUBAO_QQ_RUNTIME_DIR` 时，扩展目录与该运行目录同级。面板显示实际位置。

## 豆包原生扩展

网关可独立管理导入副本、启停、会话范围和审批提示。Mac 的原生技能清单来自 `doubao skill list --json`，仅反映 CLI 启动目录，项目目录可能有额外技能。CLI 没有提供同等的原生 MCP 清单接口。需要关闭原生扩展时，请到豆包或对应的项目配置中处理。

网关通过 ACP 传入本轮分配的 MCP，并拒绝 CLI 明确请求批准的未分配服务。第三方进程、CLI 内置扩展和自动发现机制仍可能影响运行环境。目录归属和权限提示不提供系统级隔离。

[本地定制](LOCAL_CUSTOMIZATION.md) · [部署说明](DEPLOYMENT.md) · [安全说明](../SECURITY.md)
