# 本地部署与可编辑结构

公开源码和自己的部署使用同一套代码。不要把账号、私人画像或运行数据写回公开模板；升级只同步源码，不覆盖实际配置与会话。

## 修改入口

| 想修改什么 | 编辑位置 | 何时生效 |
| --- | --- | --- |
| 网关网页 | `modules/web-console/public/client.html`、`client.css`、`client.js` | 刷新网页 |
| 模型、模式、权限、通知订阅 | 网关面板 | 由后台保存；通常下一轮生效 |
| 可回复群聊 / 私聊白名单 | 网关左侧“Agent 群聊 / Agent 私聊”的“添加” | 加入后立即生效，写入私有 `runtime/qq-only-data/settings.json`；群聊须先让机器人入群 |
| 私聊共享群上下文 | 选择私聊 → 会话参数 → 共享群聊上下文 | 所有关联渠道空闲后保存；映射在私有 `context-links.json`，原私聊 thread 搁置保留，解绑恢复 |
| 私人身份、部署路径 | `config/qq-only.env` | 重启 Hub 与相关恢复服务 |
| 所有会话共用的人格核心和情境示例 | `config/private/persona/core.json`、`examples.json` | 重启 Hub 后作为人格说明加入任务 |
| AI 昵称与固定口头禅 | 网关面板“人格” | 保存后从下一条消息 / 下一轮模型直接生效 |
| 通用人格模板 | `persona/core.json`、`examples.json` | 仅对未配置私人覆盖目录的部署生效 |
| QQ 工具与行为权限 | `src/qq`、`src/security` | 测试通过后重启 Hub |
| Doubao 桥与执行参数 | `src/doubao`、`modules/doubao-agent/bridge.mjs` | 测试通过后重启 Hub |
| 日历 / 提醒事项动作 | `src/automation`、`scripts/macos-notification-action.js` | 相应脚本与权限检查生效 |

macOS 的原生界面位于 `modules/macos-app/Sources/DoubaoQQGateway/UI`。Windows 原生界面位于 `modules/windows-app`。编辑相应源码后重新构建。

## 私人人格覆盖

先创建以下文件，将自己的内容填进去：

~~~bash
mkdir -p config/private/persona
cp persona/core.json config/private/persona/core.json
cp persona/examples.json config/private/persona/examples.json
~~~

再在 `config/qq-only.env` 加入：

~~~bash
DOUBAO_QQ_PERSONA_DIR=config/private/persona
~~~

路径相对于项目根目录，也可用绝对路径。`core.json` 必须是包含非空 `name` 的 JSON 对象，`examples.json` 必须包含 `examples` 数组。配置缺失或损坏时拒绝启动，不悄悄回退至通用人格。

实际 env 按 Node 的 dotenv 格式读取，不执行 shell 命令或展开变量；路径应填写实际值。外部注入的同名环境变量优先。后台恢复与 Hub 均通过 Node 读取配置，避免 launchd shell 直接读取 Documents 时被 macOS 隐私保护拦截；这不绕过系统权限，Node 运行时本身仍需获得相应目录的读取授权。

PRIVATE 目录及实际 env 被 Git 忽略，公开发布审计也会拒绝收录。不要 `git add -f`。每日表达总结和样本采集已经移除；旧版 `persona-rules.json`、群关系与精力状态文件不再读取、写入或注入。升级后确认不需要恢复时，可自行将旧采样文件及旧备份移至项目外的废纸篓；不要删除在用的 Doubao 会话上下文。

网关面板可修改共用 AI 昵称（2–16 个汉字、字母、数字或连接符）。保存后，纯文字喊名的激活词、机器人在消息中的称谓、系统人格提示一起更新；真实 @机器人仍按 QQ 账号识别。这里不修改 QQ 账号资料里的昵称，也不改写旧聊天记录。口头禅可增删并填写使用场景；保存后下一轮立即使用，空列表立即清空手工口头禅。昵称和口头禅只保存在本机私有偏好文件；升级会保留旧版待发布的手工编辑，但删除旧学习规则及统计副本。

## 存储与续接

源码模式默认使用 `runtime`，独立 Mac 应用使用 `~/Library/Application Support/DoubaoQQGateway/runtime`。会话、白名单、扩展、登录凭据和部署环境属于私人配置。请勿把现有 WorkBuddy 运行目录设置成豆包版的数据目录。详见[会话与恢复](readme-reference.zh-CN.md)。

使用 `DB_AGENT_CLI` 可指定官方 CLI 可执行文件或 Node 入口文件。用 `DOUBAO_QQ_GROUP_WORKSPACE_ROOT` 和 `DOUBAO_QQ_PRIVATE_WORKSPACE_ROOT` 在首次建会话前指定各自根目录，已有绑定会检查规范化路径的一致性。
