using System.Text;
using System.Text.Json.Nodes;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;

namespace DoubaoQQGateway;

public sealed partial class MainWindow
{
    private DoubaoAuthStatus? lastDoubaoAuthStatus;

    private sealed class DoubaoAuthSection : IDisposable
    {
        private readonly Action startAutoProbe;
        private readonly Action disposeAction;

        public DoubaoAuthSection(UIElement root, Action startAutoProbe, Action disposeAction)
        {
            Root = root;
            this.startAutoProbe = startAutoProbe;
            this.disposeAction = disposeAction;
        }

        public UIElement Root { get; }

        public void StartAutoProbe() => startAutoProbe();

        public void Dispose() => disposeAction();
    }

    private DoubaoAuthSection CreateDoubaoAuthSection(bool showHeading, Action<bool>? onBlockingChanged = null,
        Action<bool>? onLoginStateChanged = null)
    {
        var container = new StackPanel { Spacing = 10 };
        if (showHeading) container.Children.Add(Heading("豆包官方 CLI"));
        var status = Body("正在验证豆包账号…");
        container.Children.Add(status);
        var lifetime = new CancellationTokenSource();
        bool busy = false;
        async Task Probe()
        {
            if (busy || lifetime.IsCancellationRequested) return;
            busy = true;
            onBlockingChanged?.Invoke(true);
            try
            {
                var result = await DoubaoAuthHelper.Shared.InspectAsync(lifetime.Token);
                if (lifetime.IsCancellationRequested) return;
                lastDoubaoAuthStatus = result;
                status.Text = result.Detail + " " + result.Version;
                onLoginStateChanged?.Invoke(result.LoggedIn);
                if (result.LoggedIn) await RefreshGatewayModelCatalogAsync(lifetime.Token);
            }
            catch (OperationCanceledException) { }
            finally { busy = false; if (!lifetime.IsCancellationRequested) onBlockingChanged?.Invoke(false); }
        }
        container.Children.Add(Row(Button("扫码登录", async () => {
            if (busy) return;
            try { status.Text = await OpenDoubaoLoginAsync(p => status.Text = p.ToString()); }
            catch (Exception error) { status.Text = error.Message; }
        }), Button("检测登录状态", Probe)));
        container.Children.Add(Muted("按官方终端提示登录，完成后点击检测登录状态。关闭网关保留登录状态。"));
        return new DoubaoAuthSection(container, () => { _ = Probe(); }, () => lifetime.Cancel());
    }

    private async Task RefreshGatewayModelCatalogAsync(CancellationToken cancellation = default)
    {
        if (!runtime.Running) return;
        try
        {
            var value = await runtime.ApiAsync("/api/state?refreshModels=1", cancellation: cancellation);
            gatewayState = JsonNode.Parse(value.GetRawText()) as JsonObject;
            QueueRender();
        }
        catch
        {
            // Gateway refresh is best-effort while auth UI updates.
        }
    }
}
