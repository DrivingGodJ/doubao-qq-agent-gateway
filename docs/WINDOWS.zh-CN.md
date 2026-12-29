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
4. 退出时可通过保留 WSL 引擎的开关选择只停容器，或连同本版 WSL 实例一起停止。

应用数据保存于 `%LOCALAPPDATA%\Doubao QQ Gateway`，桌面凭据由当前用户的 DPAPI 保护。容器 `doubao-qq-snowluma` 使用 `doubao-qq-snowluma-data`、`doubao-qq-snowluma-config`、`doubao-qq-snowluma-home` 三个命名卷。卸载时请检查数据清除选项，注销发行版会删除其虚拟磁盘与全部卷。
