using System.Diagnostics;
using System.Text.Json;

namespace DoubaoQQGateway;

internal sealed record DoubaoAuthStatus(string? CliPath, string? Version, bool LoggedIn, int ModelCount, string Detail);

internal sealed class DoubaoAuthHelper
{
    public static DoubaoAuthHelper Shared { get; } = new();

    public async Task<DoubaoAuthStatus> InspectAsync(CancellationToken cancellation = default)
    {
        var cli = GatewayRuntime.DoubaoCli;
        if (GatewayRuntime.Node is not { } node || !File.Exists(cli))
            return new(cli, null, false, 0, "请先安装 Node.js 和豆包 CLI");
        try
        {
            var version = await GatewayRuntime.RunAsync(node, [cli, "--version"], cancellation: cancellation);
            await GatewayRuntime.RunAsync(node, [cli, "auth", "status", "--verify"], cancellation: cancellation);
            var output = await GatewayRuntime.RunAsync(node, [cli, "model", "list", "--json"], cancellation: cancellation);
            using var json = JsonDocument.Parse(output);
            var count = json.RootElement.GetProperty("result").GetProperty("models").GetArrayLength();
            return new(cli, version.Trim(), count > 0, count, $"已登录，可选 {count} 个模型");
        }
        catch (OperationCanceledException) { throw; }
        catch { return new(cli, null, false, 0, "无法验证豆包账号，请登录或检查网络。"); }
    }

    public async Task OpenTerminalFallbackAsync(Action<SetupProgress>? onProgress = null)
    {
        var node = GatewayRuntime.Node ?? throw new IOException("请先安装 Node.js");
        var cli = await GatewayRuntime.PrepareLoginCliAsync(onProgress ?? (_ => { }));
        Directory.CreateDirectory(GatewayRuntime.RuntimeDirectory);
        var start = new ProcessStartInfo(node) {
            UseShellExecute = true, WorkingDirectory = GatewayRuntime.RuntimeDirectory
        };
        start.ArgumentList.Add(cli);
        start.ArgumentList.Add("login");
        using var terminal = Process.Start(start) ?? throw new IOException("豆包登录进程启动失败");
    }
}
