# 豆包 QQ 网关 · Windows 测试交接

[项目首页](https://github.com/DrivingGodJ/doubao-qq-agent-gateway) · [自动测试](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/actions/workflows/check.yml) · [Windows 安装包](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/actions/workflows/build-windows-installer.yml)

目标是在 Windows x64 上验证豆包版可独立安装、续接、收发和退出，同时保留正在使用的 WorkBuddy 网关。原版代码基线为 0.4.3（`8ad22df`）。仓库只提供程序和公开模板。严禁把旧版 QQ 登录卷、白名单、私聊、真实配置、口令或二维码放进仓库和调试报告。

日常安装请从 [GitHub Releases](https://github.com/DrivingGodJ/doubao-qq-agent-gateway/releases/latest) 下载 Windows x64 安装包和校验文件。下文的工作流压缩包用于测试指定提交。

## 1. 先跑不依赖账号的测试

在 PowerShell 中执行。通过 GitHub CLI 查询工作流时需要登录。源码构建需要 Node.js 22+、npm 和 .NET 10 SDK。附件测试另需 Python 3，CI 使用 3.13。运行现成安装包可以跳过本地编译。

```powershell
gh repo clone DrivingGodJ/doubao-qq-agent-gateway
Set-Location doubao-qq-agent-gateway
git rev-parse HEAD
node --version
dotnet --list-sdks
npm.cmd ci
npm.cmd test
npm.cmd run audit:public
dotnet run --project test/windows-cleanup -c Release
dotnet build modules/windows-app/DoubaoQQGateway.csproj -c Release
```

如果 `dotnet --list-sdks` 为空，用 `Get-Command dotnet.exe -All` 检查用户目录下的 SDK。可在当前 PowerShell 会话中将其目录放到 PATH 首位。如果附件测试报 `Python was not found` 或退出码 9009，请把 `$env:TEST_PYTHON` 设为本机 Python 解释器的完整路径，或在向导装好图像组件后重新运行 `npm.cmd test`。测试会自动查找本版的私有 Python。

验收时确认命令退出码为 0。私有人格样本缺失时允许对应测试跳过。优先排查 `test/doubao-acp.test.js`、`test/doubao-container.test.js` 和 `test/doubao-remote-mcp.test.js`。它们使用本地模拟服务。`test/docker-cleanup.test.js` 模拟两种 Docker 环境。Windows 专项测试遍历 512 种勾选组合，只在临时目录中用合成文件验证转储清理。

从上方安装包工作流选择与目标提交一致的成功运行，下载 `windows-installer`，解压后应有 `dist` 和 `docs`。也可用以下命令获取最近一次成功构建，按输出记录该次提交。

```powershell
$run = gh run list --workflow build-windows-installer.yml --branch main --status success --limit 1 --json databaseId,headSha | ConvertFrom-Json | Select-Object -First 1
if (!$run) { throw '没有成功的 Windows 安装包工作流' }
$run.headSha
$dest = Join-Path $env:TEMP ("DoubaoQQ-" + $run.databaseId)
gh run download $run.databaseId -n windows-installer -D $dest
$exe = Get-Item (Join-Path $dest 'dist\*-win-x64-setup.exe')
$hash = (Get-FileHash -LiteralPath $exe.FullName -Algorithm SHA256).Hash
$expected = ((Get-Content (Join-Path $dest 'dist\SHA256SUMS.txt') -Raw).Trim() -split '\s+')[0]
if ($hash -ne $expected) { throw 'SHA-256 不匹配' }
$exe.FullName
```

安装包未做 Windows 代码签名。核对来源和摘要后再安装。若需从源码自行打包，安装 Inno Setup 6 后运行 `pwsh -File modules/windows-app/Build-Installer.ps1`。CI 只构建和运行离线测试，不会登录用户账号。

## 2. 桌面安装与豆包联调

- 先记录 `wsl.exe --list --verbose` 以及原版服务是否在线。保留原版进程和登录状态。请使用单独的机器人 QQ，管理员号和机器人号也必须不同。
- 在引导页准备 Node.js、WSL 2、豆包 CLI 和图像组件。WSL 实例应为 `DoubaoSnowLuma`。检查私有 CLI 安装路径，确认终端登录后能刷新账号和模型。登录信息不要截图上传。
- 仅在授权用豆包账号发送合成测试消息时，从源码根目录执行下列命令。可在未登录 QQ 的情况下执行，测试走临时 Hub 和回环模拟 OneBot。

```powershell
$root = Join-Path $env:LOCALAPPDATA 'Doubao QQ Gateway'
$cli = Join-Path $root 'python\cli\node_modules\@bytedance\doubao-cli\scripts\run.cjs'
node $cli --version
node $cli auth status --verify
node scripts/verify-doubao.mjs --live-cli
```

通过标准为退出码 0。两条模拟消息各上报两次，每条各收到一次回复，pending 归零。两轮之间脚本会通过 CLI 删除刚核实的临时豆包历史和测试成员文件，网关应自动重建对话、成员索引、人格和扩展说明，保留原工作区的记忆文件。移除再添加同一目标应恢复旧绑定，手动另建会话应得到不同 ID。脚本只清理已核验归属的测试历史。清理失败时请保留路径并按标记核对。

如果登录和模型列表正常，首条消息却报 `MCP server startup failed`，检查安装包中的 `gateway/modules/doubao-agent/bridge.mjs` 是否为 Windows 的 stdio 服务传入了 `SystemRoot`。只传入运行所需变量，避免把网关凭据或整个进程环境交给扩展。

## 3. 检查双开隔离

```powershell
wsl.exe --list --verbose
wsl.exe -d DoubaoSnowLuma -u root -- docker ps -a --format '{{.Names}} {{.Status}} {{.Ports}}'
wsl.exe -d DoubaoSnowLuma -u root -- docker volume ls --format '{{.Name}}'
wsl.exe -d DoubaoSnowLuma -u root -- docker inspect -f '{{range .Mounts}}{{println .Type .Name .Destination}}{{end}}' doubao-qq-snowluma
Get-NetTCPConnection -State Listen -LocalPort 13000,13001,15099,16081,13789,13790,13791 -ErrorAction SilentlyContinue
```

| 项目 | 预期结果 |
| --- | --- |
| 容器与归属 | `doubao-qq-snowluma`，标签 `org.doubao.qq-gateway=windows` |
| `/app/data` | `doubao-qq-snowluma-data` |
| `/app/.config` | `doubao-qq-snowluma-config` |
| `/app/.local/share` | `doubao-qq-snowluma-home` |
| 主机端口 | OneBot `13000 / 13001`，管理页 `15099`，扫码桌面 `16081` |
| 网关 | Hub `13789`，可选局域网面板 `13790`，回调 `http://host.docker.internal:13791/api/onebot/event` |
| 私有数据 | `%LOCALAPPDATA%\Doubao QQ Gateway`，会话在 `runtime\qq-only-data`，映射为 `runtime\doubao-sessions.json` |

检查标签或挂载失败应停止初始化。不要运行 `docker system prune`、`docker volume prune`、`wsl --shutdown`，不要注销已有发行版。无需为测试删除真实卷。

## 4. 实机验收

| 检查 | 操作和通过标准 |
| --- | --- |
| 首次运行 | 试一次包含空格或汉字的用户路径。向导登录后能显示 CLI 版本、模型和推理档位。没有上下文压缩和用量统计入口。 |
| 收发 | 经账号所有者同意后，仅使用指定测试联系人或群。检查一条纯文字、引用、图片和文件，目标正确且不重复发送。未授权情况下用第 2 节的模拟回包。 |
| 工作区 | 让测试会话报告当前目录。群聊应位于 `runtime\group-workspaces\<群号>`，独立私聊位于 `runtime\private-workspaces\<QQ 号>`。重启后口令可续接。 |
| 原生设置 | 新会话默认跟随豆包账号模型和思考强度。执行模式固定为「全部允许」，QQ 不等待审批。切换「QQ 文件传输」只影响网关收发文件。 |
| 扩展 | 在测试群提出安装要求，下一条补充无副作用的测试 Skill 和 MCP 来源及目标。确认无需独立私聊或审批，下一轮能使用、停用后不再分配。CLI 自行发现的工具单独核对。 |
| 人格 | 对同一个临时会话连续发送两轮。第二轮保留当前目录，省去重复的人格全文。修改人格后首轮应有更新。 |
| 恢复 | 只使用临时对话。在豆包端删除后再发测试消息，确认自动建新对话且保留原目录、扩展和队列。另将工作区改名留档，验证补目录和模板，原文件内容依赖备份。手动移出网关后需主动添加才能恢复绑定。 |
| 退出 | 关闭窗口缩到托盘。勾选保留 WSL 后从托盘退出，只停本版容器。未勾选时也停止 `DoubaoSnowLuma`。两种模式都要确认原网关在线和登录不变。 |
| 升级 | 再次启动或覆盖安装后核对配置、工作区和登录卷。记录 `wsl.exe --list --verbose` 和卷名，再次安装轻量引擎应复用原 `DoubaoSnowLuma` 和卷。同名异目录或无注册的非空目录必须报错并保留磁盘。 |

不要在自动验收中控制家居、写入真实日历或发布空间动态。故障时先看 `runtime\logs`，再按层排查 `modules/windows-app/GatewayRuntime*.cs`、`src/server.js`、`src/doubao/client.js` 和 `modules/doubao-agent/bridge.mjs`。Docker 校验位于 `src/qq/doubao-container.js`。

### 卸载与崩溃转储

在日用机只预览和取消。下面涉及实际删除的检查应使用可还原的 Windows 测试机和合成数据。确认系统 WSL 卸载前先保存快照，并关闭依赖 WSL 的程序。

- 「只卸载程序」应取消全部可选项。静默卸载也只移除程序与自启项。保留凭据、网关工作区、登录卷、CLI 和实例时，重装应能复用它们。
- 打开向导时按当前用户注册表和常见安装路径检查 `WorkBuddySnowLuma`、其他发行版及 Docker Desktop 等。无法覆盖其他用户或自定义安装。实例停止时不为扫描主动启动。选择单项清理后才按需启动本版实例并重新核对 Docker。
- 依次测试只删容器、容器加卷、容器加镜像。检查取消勾选时之前的选择能恢复。删卷会丢失 QQ 登录，单删镜像保留卷。其他容器仍引用镜像或卷时拦截对应单项清理。虚拟磁盘大小可能不会立即缩小。
- 删除 `DoubaoSnowLuma` 会注销该实例并删除里面所有数据，包括自行放进去的文件。检查其二次确认并取消，确认不影响 WB。另选「同时卸载系统 WSL」会请求管理员授权，可能令 WB、Docker Desktop 和其他发行版停用。它不逐个注销其他发行版，也不移除独立安装的 Docker Desktop。
- 安装、应用启动、启动引擎和应用运行期间每 10 分钟自动清理临时目录 `wsl-crashes` 中符合 `wsl-crash-数字-数字-_opt_QQ_qq-数字.dmp` 的文件。该名称无法区分 WB 与豆包 QQ。卸载可单独勾选，打开向导只统计数量和字节。测试前如要保留诊断文件，请先备份到别处。其他进程、子目录、链接和非匹配文件应保留。

## 5. 回传结果

记录提交 SHA、Windows 版本和架构、Node / CLI / WSL 版本、安装包摘要、每项通过或未测状态、最短复现步骤、期望与实际结果。只附脱敏后的首条错误和必要上下文。修复后运行同一回归并记录结果，保留用户手动修改。
