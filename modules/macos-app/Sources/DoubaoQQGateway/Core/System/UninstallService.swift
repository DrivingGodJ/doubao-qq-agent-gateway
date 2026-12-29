import AppKit
import Foundation

public struct UninstallScannedItem: Identifiable, Equatable, Sendable {
    public var id: String
    public var title: String
    public var detail: String
    public var bytes: Int64
    public var paths: [String]
}

public struct UninstallScanReport: Equatable, Sendable {
    public var items: [UninstallScannedItem]
    public var totalBytes: Int64

    public init(items: [UninstallScannedItem], totalBytes: Int64) {
        self.items = items
        self.totalBytes = totalBytes
    }

    public func selectedReclaimBytes(for options: UninstallOptions) -> Int64 {
        let normalized = options.normalized()
        var total: Int64 = 0
        for item in items {
            switch item.id {
            case "data" where normalized.removeAppData:
                total += item.bytes
            case "app" where normalized.removeAppAndPreferences:
                total += item.bytes
            default:
                break
            }
        }
        return total
    }
}

public struct UninstallOptions: Equatable, Sendable {
    public var removeContainer = true
    public var removeVolumes = true
    public var removeAppData = true
    public var removeAppAndPreferences = true
    public var removeKeychain = true

    public init() {}
    public func normalized() -> UninstallOptions {
        var copy = self
        if copy.removeVolumes { copy.removeContainer = true }
        return copy
    }
    public mutating func setRemoveContainer(_ enabled: Bool) {
        removeContainer = enabled
        if !enabled { removeVolumes = false }
    }
    public mutating func setRemoveVolumes(_ enabled: Bool) {
        removeVolumes = enabled
        if enabled { removeContainer = true }
    }
    public var hasAnySelection: Bool {
        removeContainer || removeVolumes || removeAppData || removeAppAndPreferences || removeKeychain
    }
}

public final class UninstallService: Sendable {
    private nonisolated(unsafe) let fileManager: FileManager
    private let homeDirectory: URL
    private let appBundleURL: URL
    private let bundleResourceURL: URL?

    public init(
        fileManager: FileManager = .default,
        homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser,
        appBundleURL: URL = URL(fileURLWithPath: "/Applications/DoubaoQQGateway.app"),
        bundleResourceURL: URL? = Bundle.main.resourceURL
    ) {
        self.fileManager = fileManager
        self.homeDirectory = homeDirectory
        self.appBundleURL = appBundleURL
        self.bundleResourceURL = bundleResourceURL
    }

    public func scan() async -> UninstallScanReport {
        let supportDir = homeDirectory.appendingPathComponent("Library/Application Support/DoubaoQQGateway")
        let cacheDir = homeDirectory.appendingPathComponent("Library/Caches/local.doubao.qq-agent-gateway")
        let prefsFile = homeDirectory.appendingPathComponent("Library/Preferences/local.doubao.qq-agent-gateway.plist")
        let runnerDir = homeDirectory.appendingPathComponent(".doubao-qq-gateway")
        let dataBytes = Self.measureBytes(at: supportDir, fileManager: fileManager)
            + Self.measureBytes(at: cacheDir, fileManager: fileManager)
        let appBytes = Self.measureBytes(at: appBundleURL, fileManager: fileManager)
            + Self.measureBytes(at: prefsFile, fileManager: fileManager)
            + Self.measureBytes(at: runnerDir, fileManager: fileManager)
        let items = [
            UninstallScannedItem(
                id: "data",
                title: "网关数据、工作区与临时缓存",
                detail: "包含 Application Support 下的对话索引、表情库、日志与所有网关工作区文件。",
                bytes: dataBytes,
                paths: [supportDir.path, cacheDir.path]
            ),
            UninstallScannedItem(
                id: "app",
                title: "主应用程序、开机启动项与钥匙串凭据",
                detail: "移除 /Applications/DoubaoQQGateway.app、LaunchAgents 与钥匙串令牌。",
                bytes: appBytes,
                paths: [appBundleURL.path, prefsFile.path, runnerDir.path]
            ),
        ]

        let total = items.reduce(Int64(0)) { $0 + $1.bytes }
        return UninstallScanReport(items: items, totalBytes: total)
    }

    public func locateBundledUninstallScript() -> URL? {
        if let bundled = bundleResourceURL?.appendingPathComponent("uninstall.command"),
           fileManager.isExecutableFile(atPath: bundled.path) {
            return bundled
        }
        let repoFallback = URL(fileURLWithPath: fileManager.currentDirectoryPath)
            .appendingPathComponent("modules/macos-app/Scripts/uninstall.command")
        if fileManager.isExecutableFile(atPath: repoFallback.path) {
            return repoFallback
        }
        return nil
    }

    public static func buildScriptArguments(for options: UninstallOptions) -> [String] {
        let normalized = options.normalized()
        var args = ["--yes", "--delay", "2"]
        args.append(normalized.removeContainer ? "--remove-container" : "--keep-container")
        args.append(normalized.removeVolumes ? "--remove-volumes" : "--keep-volumes")
        args.append(normalized.removeAppData ? "--remove-app-data" : "--keep-app-data")
        args.append(normalized.removeAppAndPreferences ? "--remove-app" : "--keep-app")
        args.append(normalized.removeKeychain ? "--remove-keychain" : "--keep-keychain")
        return args
    }

    @MainActor
    public func launchDetachedUninstall(options: UninstallOptions, appState: AppState) throws {
        guard let sourceScript = locateBundledUninstallScript() else {
            throw NSError(domain: "UninstallService", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "未找到卸载脚本 uninstall.command，请从安装包 .dmg 根目录直接双击「卸载 Doubao QQ Gateway.command」。"
            ])
        }

        let normalized = options.normalized()
        let stamp = UUID().uuidString
        let stagedScript = URL(fileURLWithPath: "/tmp/doubao-qq-uninstall-\(stamp).command")
        let wrapperScript = URL(fileURLWithPath: "/tmp/doubao-qq-run-uninstall-\(stamp).command")
        try? fileManager.removeItem(at: stagedScript)
        try? fileManager.removeItem(at: wrapperScript)
        try fileManager.copyItem(at: sourceScript, to: stagedScript)
        try fileManager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: stagedScript.path)

        let args = Self.buildScriptArguments(for: normalized)

        let escapedArgs = args.joined(separator: " ")
        let wrapper = """
        #!/bin/zsh
        /bin/zsh "\(stagedScript.path)" \(escapedArgs)
        exitCode=$?
        /bin/rm -f "\(stagedScript.path)" "\(wrapperScript.path)"
        echo ""
        if [ "$exitCode" = "0" ]; then
          echo "按任意键或直接关闭此终端窗口…"
        fi
        """
        try wrapper.write(to: wrapperScript, atomically: true, encoding: .utf8)
        try fileManager.setAttributes([.posixPermissions: 0o700], ofItemAtPath: wrapperScript.path)

        NSWorkspace.shared.open(wrapperScript)

        appState.skipServiceShutdownOnNextQuit = false
        Task { @MainActor in
            await appState.performFullShutdown(stopQQRuntime: true, stopColima: false)
            NSApp.terminate(nil)
        }
    }

    public static func measureBytes(at url: URL, fileManager: FileManager = .default) -> Int64 {
        var isDir: ObjCBool = false
        guard fileManager.fileExists(atPath: url.path, isDirectory: &isDir) else {
            return 0
        }
        if !isDir.boolValue {
            let attrs = try? fileManager.attributesOfItem(atPath: url.path)
            return (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        }
        guard let enumerator = fileManager.enumerator(
            at: url,
            includingPropertiesForKeys: [.isSymbolicLinkKey, .isRegularFileKey, .totalFileAllocatedSizeKey, .fileSizeKey],
            options: [.skipsHiddenFiles.intersection([])]
        ) else {
            return 0
        }
        var total: Int64 = 0
        for case let fileURL as URL in enumerator {
            guard let vals = try? fileURL.resourceValues(forKeys: [.isSymbolicLinkKey, .isRegularFileKey, .totalFileAllocatedSizeKey, .fileSizeKey]) else {
                continue
            }
            if vals.isSymbolicLink == true {
                enumerator.skipDescendants()
                continue
            }
            if vals.isRegularFile == true {
                total += Int64(vals.totalFileAllocatedSize ?? vals.fileSize ?? 0)
            }
        }
        return total
    }

    public static func formatByteCount(_ bytes: Int64) -> String {
        let formatter = ByteCountFormatter()
        formatter.allowedUnits = [.useKB, .useMB, .useGB]
        formatter.countStyle = .file
        return formatter.string(fromByteCount: max(0, bytes))
    }
}
