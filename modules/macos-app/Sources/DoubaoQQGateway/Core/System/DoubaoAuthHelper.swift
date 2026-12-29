import Foundation
import os

public struct DoubaoCLIStatus: Equatable, Sendable {
    public var path: String?
    public var version: String?
    public var loggedIn: Bool
    public var modelCount: Int
    public var detail: String?
}

public final class DoubaoAuthHelper: Sendable {
    private let detector: DeploymentDetector
    private let runner: CommandRunning
    private let activeLogin = OSAllocatedUnfairLock<Process?>(initialState: nil)

    public init(detector: DeploymentDetector = DeploymentDetector(), runner: CommandRunning = ShellRunner()) {
        self.detector = detector
        self.runner = runner
    }
    public static func parseAuthProbeOutput(_ output: String) -> (loggedIn: Bool, modelCount: Int) {
        struct Result: Decodable {
            struct Catalog: Decodable {
                struct Model: Decodable { let id: String }
                let models: [Model]
            }
            let result: Catalog
            let subtype: String
        }
        guard let result = try? JSONDecoder().decode(Result.self, from: Data(output.utf8)),
              result.subtype == "success", !result.result.models.isEmpty else { return (false, 0) }
        return (true, result.result.models.count)
    }

    public func inspectCLI() async -> DoubaoCLIStatus {
        guard let cli = detector.findDoubaoCLI() else {
            return DoubaoCLIStatus(path: nil, version: nil, loggedIn: false, modelCount: 0, detail: "请先安装豆包官方 CLI")
        }
        func run(_ args: [String]) async -> String? {
            guard let res = try? await runner.run(executable: cli, arguments: args, currentDirectory: nil,
                                                  extraEnv: [:], timeoutSeconds: 18), res.succeeded else { return nil }
            return res.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        let version = await run(["--version"])?.replacingOccurrences(of: "doubao ", with: "")
        let auth = await run(["auth", "status", "--verify"])
        let models = auth == nil ? "" : await run(["model", "list", "--json"]) ?? ""
        let result = Self.parseAuthProbeOutput(models)
        return DoubaoCLIStatus(path: cli, version: version, loggedIn: result.loggedIn, modelCount: result.modelCount,
            detail: result.loggedIn ? "已登录，可选 \(result.modelCount) 个模型" : "无法验证登录，请检查网络或扫码登录")
    }

    public func cancelActiveLogin() {
        activeLogin.withLock { if let p = $0, p.isRunning { p.terminate() } }
    }

    public func startQRLogin(workingDirectory: URL,
        onStage: @escaping @Sendable (String) -> Void,
        onAuthURL: @escaping @Sendable (URL) -> Void,
        onLog: @escaping @Sendable (String) -> Void) async throws -> DoubaoCLIStatus {
        guard let cli = detector.findDoubaoCLI() else { throw CocoaError(.fileNoSuchFile) }
        try FileManager.default.createDirectory(at: workingDirectory, withIntermediateDirectories: true)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: cli)
        p.arguments = ["login", "--qr=png"]
        p.environment = ShellRunner.buildWhitelistedEnvironment()
        p.currentDirectoryURL = workingDirectory
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = pipe
        p.standardInput = FileHandle.nullDevice
        try p.run()
        activeLogin.withLock { $0 = p }
        defer { activeLogin.withLock { $0 = nil } }
        onStage("正在获取豆包登录二维码…")
        let timeout = Task {
            try await Task.sleep(for: .seconds(180))
            if p.isRunning { p.terminate() }
        }
        defer { timeout.cancel() }
        for try await line in pipe.fileHandleForReading.bytes.lines {
            if let start = line.range(of: "QR_IMAGE=") {
                let path = line[start.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines)
                if path.hasPrefix("/"), path.hasSuffix(".png"), FileManager.default.isReadableFile(atPath: path) {
                    onAuthURL(URL(fileURLWithPath: path))
                    onStage("使用豆包 App 扫码并确认")
                }
            }
        }
        p.waitUntilExit()
        if p.terminationReason == .uncaughtSignal { throw CancellationError() }
        guard p.terminationStatus == 0 else {
            throw NSError(domain: "Doubao", code: Int(p.terminationStatus), userInfo: [NSLocalizedDescriptionKey: "登录未完成，请刷新二维码后重试。"])
        }
        onLog("扫码完成，正在验证账号。")
        return await inspectCLI()
    }

    public func openTerminalForInteractiveLogin() async throws -> String {
        guard let cli = detector.findDoubaoCLI() else { throw CocoaError(.fileNoSuchFile) }
        let escaped = cli.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        let script = """
        tell application "Terminal"
          activate
          do script (quoted form of "\(escaped)" & " login")
        end tell
        """
        let result = try await runner.run(executable: "/usr/bin/osascript", arguments: ["-e", script],
                                          currentDirectory: nil, extraEnv: [:], timeoutSeconds: 10)
        guard result.succeeded else { throw CocoaError(.executableLoad) }
        return cli
    }
}
