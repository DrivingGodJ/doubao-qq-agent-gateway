# 在同一台 Mac 上运行两个 QQ 网关

[中文首页](../README.md) · [English](../README.en.md) · [会话与备份](readme-reference.zh-CN.md)

共用 Colima 配置 `snowluma` 和本地镜像，每个机器人各用一个容器、一套凭据和三个独立的 Docker 命名卷。运行中的 WorkBuddy 版可保持在线。请给豆包版使用另一个 QQ 机器人号。

## 第一次启动

1. 打开 Doubao QQ Gateway。确认当前用户已登录豆包 CLI，或按向导扫码登录。CLI 与本机已有豆包环境可能共享账号。更换账号前先暂停派发。
2. 在虚拟机与容器步骤选择已有的本地 SnowLuma 镜像。向导检查 `colima-snowluma`，复用已存在的虚拟机。仅检测到这个配置不会触发接管旧版。
3. 展开「独立容器」检查下表。初始化操作只面向 `snowluma-doubao`，只在本机回环地址发布端口。创建时会标记容器和卷。已有同名容器的标签、卷类型、卷名、挂载点和数量必须匹配。
4. 填写管理员和新机器人 QQ，生成独立凭据并写入 OneBot 配置。宿主机 HTTP 使用 `13000`，容器内 HTTP 仍使用 `3000`。上报地址为 `http://host.docker.internal:13789/api/onebot/event`。
5. 在向导打开扫码桌面（`16081`），用另一个 QQ 账号登录。核对登录 QQ 号、回调连通性和会话白名单，再开启派发。管理页使用 `15099`，WebSocket 使用 `13001`。
6. 两版共用 `snowluma` 虚拟机。关闭窗口只收起应用。按 ⌘Q 会停止本版网关和 QQ 容器。另一版仍在运行时，保留开关会临时开启。若手动关掉开关，退出前会列出受影响的服务，请你确认。最后一版退出时默认关闭空闲虚拟机，手动开启的保留设置仍然有效。

| 容器内路径 | 豆包版命名卷 | 用途 |
| --- | --- | --- |
| `/app/data` | `snowluma-doubao-data` | SnowLuma 和 OneBot 配置 |
| `/app/.config` | `snowluma-doubao-qq-config` | QQ 账号设置和登录状态 |
| `/app/.local/share` | `snowluma-doubao-qq-data` | QQ 本地文件和缓存 |

## 只读核验

在源码根目录运行下列命令。没有创建豆包版容器时，归属检查会返回失败。请勿将输出中的账号信息发到公开渠道。

```sh
docker --context colima-snowluma ps -a --format '{{.Names}} {{.Status}} {{.Ports}}'
docker --context colima-snowluma volume ls --format '{{.Name}}'
docker --context colima-snowluma container inspect -f '{{range .Mounts}}{{println .Type .Name .Destination}}{{end}}' snowluma-doubao
node src/qq/doubao-container.js "$(command -v docker)" colima-snowluma snowluma-doubao
```

出现归属或挂载不符时，先保存现有数据并检查来源。不要手工替换标签、复用原版卷、删除 Colima 配置或运行全局清理。两版共用虚拟机磁盘空间、CPU 和内存。磁盘空间不足时两边都可能受影响。

## 服务与凭据

应用标识为 `local.doubao.qq-agent-gateway`，钥匙串服务为 `Doubao QQ Gateway`。用户登录项、Hub 和 QQ 恢复服务的标签分别以 `.login`、`.chat-hub`、`.qq-runtime` 结尾。Hub 默认监听 `127.0.0.1:13789`，局域网面板另行开启，默认端口 `13790`。

## 按需卸载

在「设置 → 存储、日志与卸载」中打开向导。初次扫描只查看现有资源。它会识别 WB 应用和数据目录，检查 Docker 中的容器、卷和镜像引用，包含已经停止的容器。虚拟机关闭时可手动启动已有配置再扫描。只读检查也可以在仓库运行 `node src/qq/docker-cleanup.js --inspect`。

| 选择 | 影响 |
| --- | --- |
| 只卸载程序 | 移除应用和启动项，保留偏好设置、工作区、钥匙串、QQ 登录数据和 Docker 环境。 |
| 豆包版 QQ 容器 | 只移除 `snowluma-doubao`。重新创建时可以复用原来的专用卷。 |
| QQ 数据卷 | 同时移除本版容器和三个专用卷，丢失本版 QQ 登录状态及卷内文件。不会移除 WB 的卷。 |
| SnowLuma 镜像 | 同时移除本版容器，可以保留卷。其他容器仍有引用时禁用这项。 |
| 整个 `snowluma` 虚拟机 | 会一并删除 WB 在其中的全部容器、镜像、卷和文件。默认关闭，需要再次确认。其他 Colima 配置、Docker 工具和豆包官方 CLI 保留。 |

卸载前可单独选择清理偏好设置、钥匙串或应用数据。应用数据包含会话索引、扩展和工作区文件，请先备份重要内容。单删卷或镜像可能不会立即缩小虚拟磁盘。单项清理前会重新核对归属和引用，清单存在冲突时会停止。

只查看脚本计划可运行 `zsh modules/macos-app/Scripts/uninstall.command --dry-run --remove-container --remove-volumes`。不要用整机删除解决容器归属冲突。
