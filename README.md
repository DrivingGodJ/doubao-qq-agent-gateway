**简体中文** | [English](README.en.md)

# 豆包 QQ 网关

用豆包官方 CLI 处理 QQ 群聊和私聊。基于 WorkBuddy 网关 0.4.3（`8ad22df`）独立开发，提供 macOS 和 Windows 原生客户端及网页控制台。豆包通过 ACP 接收任务，网关负责选取消息、维护工作区、核验权限和发送目标。

[下载安装包](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/releases/latest) · macOS 14+（Apple 芯片）选 `arm64.pkg`，Windows x64 选 `win-x64-setup.exe`。登录有仓库访问权限的 GitHub 账号后可下载。校验值见同页的 `SHA256SUMS.txt`。

[接入与权限](docs/GUIDE.zh-CN.md) · [Mac 双开](docs/MACOS_VM_DEPLOYMENT.md) · [会话恢复](docs/readme-reference.zh-CN.md) · [Windows](docs/WINDOWS.zh-CN.md) · [Windows 测试交接](docs/WINDOWS_HANDOFF.zh-CN.md) · [安全说明](SECURITY.md)

## 在 Mac 上开始

1. 打开下载的 `.pkg`，按提示安装后从「应用程序」启动 **Doubao QQ Gateway**。应用采用本地临时签名，安装包未签名、未公证。
2. 在向导中检查 Node.js、豆包 CLI 登录和 Colima。已运行 WorkBuddy 的 Mac 可以直接选择现有的 SnowLuma 镜像。展开「独立容器」可核对三个专用数据卷。
3. 填写管理员与机器人 QQ 号。双开要给豆包版准备另一个机器人号。让向导写入独立的 OneBot 配置，在本版扫码桌面登录并验证连通性。
4. 在会话列表添加获准接入的群和私聊，再开启回复和派发。

| macOS 资源 | WorkBuddy 版默认值 | 豆包版默认值 |
| --- | --- | --- |
| 容器 | `snowluma` | `snowluma-doubao` |
| 桥数据 `/app/data` | `snowluma-data` | `snowluma-doubao-data` |
| QQ 配置 `/app/.config` | `snowluma-qq-config` | `snowluma-doubao-qq-config` |
| QQ 本地数据 `/app/.local/share` | `snowluma-qq-data` | `snowluma-doubao-qq-data` |
| OneBot HTTP / WebSocket | `3000 / 3001` | `13000 / 13001` |
| 管理页 / 扫码桌面 | `5099 / 6081` | `15099 / 16081` |
| 网关 / 可选局域网面板 | `3789 / 3790` | `13789 / 13790` |

两版共用 `snowluma` 虚拟机。关闭窗口只收起应用。按 ⌘Q 会停止本版网关和 QQ 容器。另一版仍在运行时，保留开关会临时开启。若手动关掉开关，退出前会列出受影响的服务，请你确认。最后一版退出时默认关闭空闲虚拟机，手动开启的保留设置仍然有效。

## 安装与卸载

Windows 安装包未签名。核对校验值后运行 `.exe`，按[Windows 向导](docs/WINDOWS.zh-CN.md)完成配置。两版分别使用 `DoubaoSnowLuma` 和 `WorkBuddySnowLuma`，重复安装豆包版会核对并复用已有实例。

两个平台都可以只卸载程序，或分别清理 QQ 容器、数据卷和镜像。卸载向导会提示其他软件的使用情况。检测到另一版安装或数据时，会阻止删除 Mac 共享虚拟机。卸载系统 WSL 会影响其他依赖它的应用。两项默认关闭。

## 主要功能

- **会话**　群聊、私聊和关联会话保留待处理队列，支持插话、取消与重试。默认跟随豆包账号的模型和思考强度。人格和固定规则在首轮发送，内容变更或历史缺失时补发。网关不提供上下文压缩或用量统计。
- **QQ 工具**　图片、表情、文件、语音转写、群管理、通知订阅与空间任务。实际可用操作取决于 QQ 桥、账号和会话授权。
- **扩展**　可让 AI 在群聊或私聊里安装、更新和分配网关自己的 Skill 及 MCP。AI 结合多轮对话判断 OWNER 授权。豆包 CLI 仍可能发现内置、用户级和项目扩展，停用网关副本只影响该副本。
- **执行与工作区**　豆包 CLI 使用「全部允许」，QQ 不等待审批。每次建立或加载会话时核对当前目录，允许按需读其他工作区。QQ 文件传输范围只控制网关收发文件，无法限制 CLI 执行命令或第三方工具。请只接入可信会话。
- **恢复**　在豆包里误删对话后，下次请求会自动在原工作区重建对话，重新加载人格和扩展，继续处理排队消息。已删的豆包历史无法还原，丢失的文件内容需要从备份找回。

Mac 应用把会话数据写入 `~/Library/Application Support/DoubaoQQGateway/runtime`。它不会改动豆包桌面的默认工作区设置。CLI 可能额外建立自己的会话目录。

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

[人格配置](docs/PERSONA_GUIDE.md) · [家居权限](docs/HOME_ASSISTANT.md) · [本地配置](docs/LOCAL_CUSTOMIZATION.md) · [离线语音许可](docs/voice-licenses/NOTICE.txt) · [模板来源](persona/QQ-BRIDGE-NOTICE.txt)
