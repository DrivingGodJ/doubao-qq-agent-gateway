[简体中文](WINDOWS.zh-CN.md) · **English**

# Windows client

[Overview](../README.en.md) · [Conversations and extensions](GUIDE.en.md)

The [Windows handoff](WINDOWS_HANDOFF.zh-CN.md) covers the automated build, checksums and manual testing. Verify desktop login and WSL coexistence on the target computer.

## Local build

From the repository root on Windows x64, with the .NET 10 SDK, Node.js 22+ and npm installed, run the following commands.

```powershell
npm ci
npm test
dotnet publish modules/windows-app/DoubaoQQGateway.csproj -c Release -o dist/DoubaoQQGateway-win-x64
.\dist\DoubaoQQGateway-win-x64\DoubaoQQGateway.exe
```

With Inno Setup 6 installed, use `pwsh -File modules/windows-app/Build-Installer.ps1` to build the installer.

## Wizard

1. Prepare Node.js, WSL 2 and the dedicated `DoubaoSnowLuma` distribution. The wizard installs the official Doubao CLI via npm. Python and Pillow handle image processing.
2. Sign in through the terminal, then check the account and model list. Enter the owner ID and a bot QQ ID dedicated to this gateway.
3. Sign in to QQ in this edition’s container and verify OneBot connectivity and callbacks before adding conversations. The Hub uses `13789`, the optional LAN panel uses `13790`, the authenticated callback uses `13791` and OneBot HTTP uses `13000`.
4. On quit, the keep-engine setting determines whether the app stops only the container or also stops its WSL instance.

The app stores data in `%LOCALAPPDATA%\Doubao QQ Gateway` and protects desktop credentials with the current user's DPAPI. The `doubao-qq-snowluma` container uses the named volumes `doubao-qq-snowluma-data`, `doubao-qq-snowluma-config` and `doubao-qq-snowluma-home`. Review cleanup options before uninstalling. Unregistering the distribution deletes its virtual disk and all its volumes.
