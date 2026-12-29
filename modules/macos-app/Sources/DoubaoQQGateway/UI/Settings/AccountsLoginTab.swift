import AppKit
import SwiftUI

struct AccountsLoginTab: View {
    @Bindable var appState: AppState
    @State private var cliPath: String = "未检测到"
    @State private var cliVersion: String = "—"
    @State private var cliLoggedIn: Bool = false
    @State private var cliModelCount: Int = 0
    @State private var activeTask: String?
    @State private var stageStatus: String?
    @State private var capturedURL: URL?
    @State private var authLog: String = ""
    @State private var statusMessage: String?
    @State private var errorMessage: String?
    @State private var localWebSheet: EmbeddedWebSheetKind?

    var body: some View {
        Form {
            Section("豆包 账号") {
                LabeledContent("CLI 路径") {
                    Text(appState.maintenance?.engine?.cliPath ?? cliPath)
                        .font(.caption.monospaced())
                }
                LabeledContent("CLI 版本") {
                    Text(cliVersion)
                        .font(.caption)
                }
                LabeledContent("账号登录态") {
                    let logged = appState.maintenance?.engine?.account?.loggedIn ?? cliLoggedIn
                    let models = appState.maintenance?.engine?.account?.modelCount ?? cliModelCount
                    StatusPill(
                        text: logged ? (models > 0 ? "已登录（\(models) 个模型）" : "已登录") : "未登录或待探测",
                        color: logged ? .green : .orange
                    )
                }

                HStack(spacing: 10) {
                    if activeTask == "login" {
                        ProgressView().controlSize(.small)
                        Text(stageStatus ?? "正在登录…")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("取消登录", role: .destructive) {
                            appState.authHelper.cancelActiveLogin()
                        }
                        if let capturedURL, let qr = NSImage(contentsOf: capturedURL) {
                            Image(nsImage: qr).resizable().interpolation(.none).scaledToFit().frame(width: 180, height: 180)
                        }
                    } else {
                        Button("扫码登录") {
                            Task { await reloginDoubao() }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(activeTask != nil || cliLoggedIn)

                        Button(activeTask == "probe" ? "探测中…" : "刷新探测") {
                            Task { await refreshCLI() }
                        }
                        .disabled(activeTask != nil)


                        Button("终端手动登录") {
                            Task { await openTerminalFallback() }
                        }
                        .disabled(activeTask != nil)
                    }
                }

                if !authLog.isEmpty {
                    ScrollView {
                        Text(authLog)
                            .font(.caption.monospaced())
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(height: 84)
                }
            }

            Section("豆包原生能力") {
                Text("在豆包管理账号、在线技能和插件。CLI 也可能加载本机或项目中的技能与 MCP。网关的扩展授权只控制网关分配的副本。")
                Text("退出本应用不会注销豆包。切换账号前请先停止网关，原会话只允许原账号续接。")
            }
            Section("QQ 小号 & SnowLuma 容器") {
                LabeledContent("OneBot 状态") {
                    let ok = appState.isQQOneBotOnline
                    StatusPill(text: ok ? "已连通" : "未连接", color: ok ? .green : .red)
                }
                LabeledContent("在线昵称") {
                    Text(appState.isQQOneBotOnline ? appState.qqLoginStatus?.login?.nickname ?? "—" : "—")
                }
                LabeledContent("机器人 QQ 号") {
                    Text(appState.isQQOneBotOnline ? appState.qqLoginStatus?.login?.userIdString ?? "—" : "—")
                        .font(.caption.monospaced())
                }
                if let err = appState.qqLoginStatus?.error {
                    Text(err).font(.caption).foregroundStyle(.red)
                }
                HStack {
                    Button("打开 QQ 扫码桌面 (noVNC)") {
                        localWebSheet = .noVNC
                    }
                    Button("打开 SnowLuma 管理页") {
                        localWebSheet = .snowlumaWebUI
                    }
                }
            }

            if let statusMessage {
                InfoBannerView(message: statusMessage)
            }
            if let errorMessage {
                ErrorBannerView(message: errorMessage)
            }
        }
        .formStyle(.grouped)
        .task { await refreshCLI() }
        .sheet(item: $localWebSheet) { kind in
            EmbeddedWebViewSheet(
                kind: kind,
                vncPassword: appState.keychain.read(account: .snowlumaVncPassword),
                appState: appState
            )
        }
    }

    private func refreshCLI() async {
        activeTask = "probe"
        defer { activeTask = nil }
        let info = await appState.authHelper.inspectCLI()
        cliPath = info.path ?? "未找到 ~/.local/bin/doubao"
        cliVersion = info.version ?? "—"
        cliLoggedIn = info.loggedIn
        cliModelCount = info.modelCount
        await appState.refreshModelCatalog(silent: true)
        await appState.refreshNow()
    }

    private func reloginDoubao() async {
        activeTask = "login"
        stageStatus = "正在准备豆包扫码登录…"
        capturedURL = nil
        authLog = ""
        statusMessage = nil
        errorMessage = nil
        defer {
            activeTask = nil
            stageStatus = nil
        }
        do {
            let status = try await appState.authHelper.startQRLogin(
                workingDirectory: appState.runtimePaths.runtimeDir,
                onStage: { stage in
                    Task { @MainActor in stageStatus = stage }
                },
                onAuthURL: { url in
                    Task { @MainActor in
                        capturedURL = url
                        statusMessage = "请使用豆包 App 扫描二维码"
                    }
                },
                onLog: { chunk in
                    Task { @MainActor in authLog += chunk + "\n" }
                }
            )
            cliPath = status.path ?? cliPath
            cliVersion = status.version ?? cliVersion
            cliLoggedIn = status.loggedIn
            cliModelCount = status.modelCount
            if status.loggedIn {
                statusMessage = status.detail ?? "Doubao 账号登录成功。"
                await appState.refreshModelCatalog(silent: true)
            }
            await appState.refreshNow()
        } catch is CancellationError {
            statusMessage = "已取消 Doubao 登录。"
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func openTerminalFallback() async {
        do {
            let cli = try await appState.authHelper.openTerminalForInteractiveLogin()
            statusMessage = "已在「终端」打开 \(cli)；完成登录后点击「刷新探测」即可。"
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
