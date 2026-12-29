using System.IO.Compression;

namespace DoubaoQQGateway;

internal static class WindowsDependencySetup
{
    private static readonly SemaphoreSlim SdkGate = new(1);
    private static readonly SemaphoreSlim LoginCliGate = new(1);
    private const string PythonPackage = "python/3.13.17/python.3.13.17.nupkg";
    private const string PythonSha256 = "DCE409744B088F94C6E37BA41F8100C384C27E029E843237364C602D30D475E5";
    private static readonly InstallerSource[] PythonSources =
    [
        new("NuGet 官方源", "https://api.nuget.org/v3-flatcontainer/" + PythonPackage),
        new("华为云 NuGet 镜像", "https://repo.huaweicloud.com/artifactory/api/nuget/v3/nuget-remote/" + PythonPackage)
    ];
    private static readonly InstallerSource[] SdkSources =
    [
        new("PyPI 官方源", "https://pypi.org/simple"),
        new("清华大学 PyPI 镜像", "https://pypi.tuna.tsinghua.edu.cn/simple"),
        new("华为云 PyPI 镜像", "https://repo.huaweicloud.com/repository/pypi/simple")
    ];

    public static async Task<string> PrepareLoginCliAsync(string root, Action<SetupProgress> progress, CancellationToken cancellation = default)
    {
        await LoginCliGate.WaitAsync(cancellation);
        try
        {
            if (File.Exists(GatewayRuntime.DoubaoCli)) return GatewayRuntime.DoubaoCli;
            var node = GatewayRuntime.Node ?? throw new IOException("请先安装 Node.js");
            var npm = Path.Combine(Path.GetDirectoryName(node)!, "node_modules", "npm", "bin", "npm-cli.js");
            if (!File.Exists(npm)) throw new IOException("请安装含 npm 的 Node.js 发行版");
            string prefix = Path.Combine(root, "cli");
            Directory.CreateDirectory(prefix);
            progress(new("正在安装豆包官方 CLI 2.42.1…"));
            await GatewayRuntime.RunAsync(node, [npm, "install", "--prefix", prefix, "--no-audit", "--no-fund",
                "--registry=https://registry.npmjs.org", "--foreground-scripts", "@bytedance/doubao-cli@2.42.1"],
                8, cancellation: cancellation);
            if (!File.Exists(GatewayRuntime.DoubaoCli)) throw new IOException("找不到豆包 CLI 入口文件。");
            await GatewayRuntime.RunAsync(node, [GatewayRuntime.DoubaoCli, "--version"], cancellation: cancellation);
            return GatewayRuntime.DoubaoCli;
        }
        finally { LoginCliGate.Release(); }
    }

    public static async Task PrepareSdkAsync(string root, string requirements, Action<SetupProgress> progress)
    {
        await SdkGate.WaitAsync();
        string log = Path.Combine(GatewayRuntime.LogsDirectory, "sdk-setup.log");
        try
        {
            progress(new("正在检查现有 豆包 CLI…"));
            Directory.CreateDirectory(root);
            await PrepareLoginCliAsync(root, progress);
            string tools = Path.Combine(root, "tools");
            string basePython = Path.Combine(tools, "python.exe");
            string venv = Path.Combine(root, "venv");
            string python = Path.Combine(venv, "Scripts", "python.exe");
            const string probe = "import sys, PIL; print(sys.version.split()[0], PIL.__version__)";
            if (File.Exists(python) && File.Exists(GatewayRuntime.DoubaoCli))
            {
                try { await PythonAsync(python, ["-I", "-c", probe], 1, log); return; }
                catch (Exception error) when (Retryable(error)) { Log(log, "现有环境需要修复：" + error.Message); }
            }

            if (!File.Exists(basePython))
            {
                using var staging = new InstallerStaging(root, log);
                var archive = Path.Combine(staging.DirectoryPath, "python.zip");
                await InstallerSources.DownloadAsync(archive, PythonSha256, PythonSources, progress, log, TimeSpan.FromMinutes(3));
                progress(new("正在解压 Python 3.13…"));
                var extracted = Path.Combine(staging.DirectoryPath, "extracted");
                await Task.Run(() => ZipFile.ExtractToDirectory(archive, extracted));
                if (Directory.Exists(tools)) Directory.Delete(tools, recursive: true);
                Directory.Move(Path.Combine(extracted, "tools"), tools);
            }
            if (Directory.Exists(venv)) Directory.Delete(venv, recursive: true);
            await RetryAsync("创建 Python 环境", progress, log,
                () => PythonAsync(basePython, ["-I", "-m", "venv", "--clear", venv], 4, log));
            using var wheels = new InstallerStaging(root, log);
            await DownloadSdkAsync(python, requirements, wheels.DirectoryPath, progress, log);
            await RetryAsync("安装 Python 图像组件", progress, log,
                () => PythonAsync(python, ["-I", "-m", "pip", "--isolated", "install", "--disable-pip-version-check",
                    "--no-index", "--find-links", wheels.DirectoryPath, "--require-hashes", "--only-binary=:all:",
                    "-r", requirements], 4, log));
            await RetryAsync("验证 豆包 CLI", progress, log, () => PythonAsync(python, ["-I", "-c", probe], 1, log));
            if (!File.Exists(GatewayRuntime.DoubaoCli))
                throw new IOException("未找到豆包官方 CLI。请查看 sdk-setup.log 后重试。");
        }
        finally { SdkGate.Release(); }
    }

    private static async Task DownloadSdkAsync(string python, string requirements, string destination, Action<SetupProgress> progress, string log)
    {
        var failures = new List<string>();
        foreach (var source in SdkSources)
        {
            var message = failures.Count == 0 ? $"正在从{source.Name}下载 图像组件" : $"正在切换到{source.Name}下载 图像组件";
            progress(new(message + "…"));
            try
            {
                await PythonAsync(python, ["-I", "-m", "pip", "--isolated", "download", "--disable-pip-version-check",
                    "--index-url", source.Url, "--dest", destination, "--require-hashes", "--only-binary=:all:",
                    "--progress-bar", "raw", "--retries", "1", "--timeout", "12", "-r", requirements], 3, log,
                    SetupProgressOutput.ForPip(message, progress));
                Log(log, source.Name + "下载并校验通过");
                return;
            }
            catch (IOException error)
            {
                failures.Add(source.Name);
                Log(log, source.Name + "：" + error.Message);
            }
        }
        throw new IOException($"以下下载源均未能准备 图像组件：{string.Join("、", failures)}。详情见 {Path.GetFileName(log)}。");
    }

    private static async Task PythonAsync(string python, string[] arguments, int minutes, string log, Action<string>? onOutputLine = null)
    {
        var output = await GatewayRuntime.RunAsync(python, ["-X", "utf8", ..arguments], minutes, environment: new()
        {
            ["PYTHONUTF8"] = "1",
            ["PIP_CONFIG_FILE"] = "nul"
        }, onOutputLine: onOutputLine);
        Log(log, output);
    }

    private static async Task RetryAsync(string label, Action<SetupProgress> progress, string log, Func<Task> operation)
    {
        for (int attempt = 1; ; attempt++)
        {
            progress(new(attempt == 1 ? $"正在{label}…" : $"正在重试{label}（{attempt}/3）…"));
            try
            {
                await operation();
                Log(log, label + "完成");
                return;
            }
            catch (Exception error) when (Retryable(error))
            {
                Log(log, $"{label}，第 {attempt} 次：{error.Message}");
                if (attempt == 3) throw new IOException($"{label}失败。可在「存储、日志与卸载」打开 {Path.GetFileName(log)}。\n{error.Message}", error);
                await Task.Delay(TimeSpan.FromSeconds(attempt * 2));
            }
        }
    }

    private static bool Retryable(Exception error) => error is IOException or HttpRequestException or OperationCanceledException
        or UnauthorizedAccessException or System.ComponentModel.Win32Exception;

    internal static void Log(string log, string message)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(message)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(log)!);
            File.AppendAllText(log, DateTimeOffset.Now + " " + message.Trim() + Environment.NewLine);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
}
