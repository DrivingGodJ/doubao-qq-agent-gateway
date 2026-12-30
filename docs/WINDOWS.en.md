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
4. The two Windows editions use separate WSL distributions. Quitting stops only this edition’s container and idle distribution. If other containers are running in that distribution, the keep-running switch turns on temporarily. Turning it off prompts for confirmation on quit.

The app stores data in `%LOCALAPPDATA%\Doubao QQ Gateway` and protects desktop credentials with the current user's DPAPI. The `doubao-qq-snowluma` container uses the named volumes `doubao-qq-snowluma-data`, `doubao-qq-snowluma-config` and `doubao-qq-snowluma-home`. Reinstalling reuses a matching registered distribution. A mismatched path or an unregistered nonempty directory stops setup. WB keeps its own `WorkBuddySnowLuma` distribution.

## Uninstall and cleanup

The wizard checks other distributions, common WSL applications and container references. You can remove just the program or select the container, QQ volumes, unused image, workspaces, credentials and private dependencies separately. Removing volumes or the image also removes the container. Keep the volumes to retain local QQ data.

Removing `DoubaoSnowLuma` deletes the entire virtual disk including Docker and every file. Removing system WSL can disable other applications. Both options start unchecked and require confirmation. Setup, app startup and engine startup clean QQ crash dumps matching the specific WSL filename pattern in temporary storage. The check repeats every 10 minutes while the app is open. Dumps can come from either edition. Uninstall provides a separate option for them.
