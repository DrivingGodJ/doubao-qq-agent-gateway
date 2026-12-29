import Testing
@testable import DoubaoQQGateway

@Suite("Doubao uninstall scope")
struct UninstallOptionsTests {
    @Test func sharedAssetsAreNeverRemoved() {
        let args = UninstallService.buildScriptArguments(for: UninstallOptions())
        #expect(args.contains("--remove-container") && args.contains("--remove-volumes"))
        #expect(!args.contains { $0.contains("colima") || $0.contains("image") || $0.contains("doubao") })
    }
    @Test func containerAndVolumesAreLinked() {
        var options = UninstallOptions()
        options.setRemoveContainer(false)
        #expect(!options.removeVolumes)
        options.setRemoveVolumes(true)
        #expect(options.removeContainer)
        options.removeContainer = false
        #expect(options.normalized().removeContainer)
    }
    @Test func selectedDataExcludesSharedVM() {
        let items = ["vm", "app", "data", "doubao"].map { UninstallScannedItem(id: $0, title: $0, detail: "", bytes: 100, paths: []) }
        let report = UninstallScanReport(items: items, totalBytes: 400)
        #expect(report.selectedReclaimBytes(for: UninstallOptions()) == 200)
    }
}
