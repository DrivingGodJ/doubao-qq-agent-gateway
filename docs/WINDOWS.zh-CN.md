**简体中文** · [English](WINDOWS.en.md)

# Windows 客户端

[返回项目](../README.md) · [会话与扩展](GUIDE.zh-CN.md)

在[测试交接文档](WINDOWS_HANDOFF.zh-CN.md)查看 Windows 自动构建、校验和实机测试流程。桌面登录和 WSL 双开仍需在本机验收。

## 本机构建

在装有 .NET 10 SDK、Node.js 22+ 和 npm 的 Windows x64 环境中，从仓库根目录执行。

```powershell
npm ci
npm test
dotnet publish modules/windows-app/DoubaoQQGateway.csproj -c Release -o dist/DoubaoQQGateway-win-x64
.\dist\DoubaoQQGateway-win-x64\DoubaoQQGateway.exe
```

安装 Inno Setup 6 后，可用 `pwsh -File modules/windows-app/Build-Installer.ps1` 构建安装程序。

## 向导

1. 准备 Node.js、WSL 2 和专用的 `DoubaoSnowLuma` 发行版。向导通过 npm 安装官方豆包 CLI，Python 和 Pillow 只用于图像处理。
2. 在引导终端完成豆包登录，核对账号和模型列表。填写管理员与新机器人 QQ 号，避免复用另一个网关的机器人。
3. 在本版容器中登录 QQ，验证 OneBot 正向连接和回调，再添加会话。Hub 默认使用 `13789`，可选局域网面板使用 `13790`，签名回调端口为 `13791`，OneBot HTTP 使用 `13000`。
4. Windows 两版有各自的 WSL 实例，可同时运行。退出只停止本版容器和空闲实例。若本版实例中还运行着其他容器，开关将临时开启。手动关闭后需在退出时确认影响范围。

应用数据保存于 `%LOCALAPPDATA%\Doubao QQ Gateway`，桌面凭据由当前用户的 DPAPI 保护。容器 `doubao-qq-snowluma` 使用 `doubao-qq-snowluma-data`、`doubao-qq-snowluma-config`、`doubao-qq-snowluma-home` 三个命名卷。重复安装会核对注册目录并复用实例，遇到同名异目录或未注册的非空磁盘目录会停止。WB 继续使用 `WorkBuddySnowLuma`。

## 卸载与清理

向导会扫描当前用户的其他发行版、常见 WSL 软件和容器。可只卸载程序，也可以分别勾选本版容器、QQ 卷、未共享镜像、工作区、凭据和私有依赖。删除 QQ 卷或镜像会同时移除容器。保留卷即可保留本地 QQ 数据。

删除整个 `DoubaoSnowLuma` 会移除其 Docker、全部卷和文件。另选卸载系统 WSL 会影响其他依赖 WSL 的软件。两项默认关闭并要求再次确认。安装、应用启动、启动引擎和应用运行期间每 10 分钟自动清理临时目录中名称精确匹配的 QQ 崩溃转储，文件名不区分 WB 和豆包实例。卸载时可单独选择这一项。
