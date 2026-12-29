import SwiftUI

struct UninstallSheetView: View {
    @Bindable var appState: AppState
    @Environment(\.dismiss) private var dismiss

    private let service = UninstallService()
    @State private var scanReport: UninstallScanReport?
    @State private var isScanning = false
    @State private var options = UninstallOptions()
    @State private var showConfirm = false
    @State private var errorMessage: String?

    private var selectedReclaimBytes: Int64 {
        scanReport?.selectedReclaimBytes(for: options) ?? 0
    }

    private var removeContainerBinding: Binding<Bool> {
        Binding(
            get: { options.removeContainer },
            set: { options.setRemoveContainer($0) }
        )
    }

    private var removeVolumesBinding: Binding<Bool> {
        Binding(
            get: { options.removeVolumes },
            set: { options.setRemoveVolumes($0) }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("彻底卸载与空间回收")
                        .font(.title3.weight(.semibold))
                    Text("勾选要删除的组件；预计可释放宿主机磁盘空间约 \(UninstallService.formatByteCount(selectedReclaimBytes))。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button("取消") { dismiss() }
            }

            if isScanning {
                HStack(spacing: 10) {
                    ProgressView().controlSize(.small)
                    Text("正在扫描本版应用、运行数据与缓存占用…")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let scanReport {
                Form {
                    Section("本版 QQ 容器") {
                        dockerSubOptionRow(title: "移除 snowluma-doubao", subtitle: "仅在归属标签和三个专用卷均匹配时移除。", isOn: removeContainerBinding)
                        dockerSubOptionRow(title: "移除豆包版 QQ 数据卷", subtitle: "包含本版 QQ 的登录凭据、配置与文件。", isOn: removeVolumesBinding)
                        Text("共享的 Colima 虚拟机、Docker 镜像和豆包官方 CLI 均保留。")
                    }
                    Section("其他要移除的项目") {
                        ForEach(scanReport.items.filter { $0.id != "vm" }) { item in
                            Toggle(isOn: binding(for: item.id)) {
                                HStack(alignment: .top) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(item.title)
                                            .font(.callout.weight(.medium))
                                        Text(item.detail)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Text(UninstallService.formatByteCount(item.bytes))
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .toggleStyle(.checkbox)
                        }
                    }

                    Section("安全提示") {
                        Text("卸载不会删除你导出的 .laodai-persona.json 人格备份，也不会改动「文稿」「桌面」或「下载」中的任何个人文件。")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        HStack {
                            Button("卸载前先导出人格备份…") {
                                Task { await appState.exportPersonaToPanel() }
                            }
                            Spacer()
                            Button("重新扫描") {
                                Task { await runScan() }
                            }
                            .controlSize(.small)
                        }
                    }
                }
                .formStyle(.grouped)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            if let errorMessage {
                ErrorBannerView(message: errorMessage)
            }

            HStack {
                Button("取消") { dismiss() }
                Spacer()
                if !isScanning && !options.hasAnySelection {
                    Text("请至少勾选一项要清理的内容")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Button("开始彻底卸载…", role: .destructive) {
                    showConfirm = true
                }
                .buttonStyle(.borderedProminent)
                .tint(.red)
                .disabled(isScanning || !options.hasAnySelection)
            }
        }
        .padding(20)
        .frame(width: 620, height: 640)
        .task { await runScan() }
        .confirmationDialog(
            "确认开始彻底卸载并停止全部服务？",
            isPresented: $showConfirm,
            titleVisibility: .visible
        ) {
            Button("确认停止服务并打开终端完成卸载", role: .destructive) {
                executeUninstall()
            }
            Button("取消", role: .cancel) {}
        } message: {
            Text("应用将立即退出并停止后台服务，同时在「终端」执行清理脚本，预计释放宿主机 \(UninstallService.formatByteCount(selectedReclaimBytes)) 磁盘空间。")
        }
    }

    @ViewBuilder
    private func dockerSubOptionRow(
        title: String,
        subtitle: String,
        isOn: Binding<Bool>
    ) -> some View {
        Toggle(isOn: isOn) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(title)
                            .font(.callout.weight(.medium))
                    }
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        }
        .toggleStyle(.checkbox)
    }

    private func binding(for id: String) -> Binding<Bool> {
        switch id {
        case "data":
            return $options.removeAppData
        case "app":
            return Binding(
                get: { options.removeAppAndPreferences },
                set: {
                    options.removeAppAndPreferences = $0
                    options.removeKeychain = $0
                }
            )
        default:
            return .constant(false)
        }
    }

    private func runScan() async {
        isScanning = true
        defer { isScanning = false }
        scanReport = await service.scan()
    }

    private func executeUninstall() {
        do {
            try service.launchDetachedUninstall(options: options, appState: appState)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
