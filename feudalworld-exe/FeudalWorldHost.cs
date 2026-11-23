// FeudalWorld 独立 exe：WinForms 壳 + WebView2 跑完整 ts-assistant web 应用（Endfield 页签）。
// 页面资源用虚拟域名映射同目录 game/（dist-web 构建产物）；
// /api/* 请求改写到本机 chat-proxy(8787)——没起的话从仓库 server/ 里拉起。
// 编译由 scripts/build-feudalworld-exe.mjs 驱动（csc + NuGet 的 WebView2 程序集）。
using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class FeudalWorldHost
{
    private const string ApiHost = "127.0.0.1";
    private const int ApiPort = 8787;
    private const string PageOrigin = "https://feudal.world";

    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var gameDir = Path.Combine(AppContext.BaseDirectory, "game");
        if (!File.Exists(Path.Combine(gameDir, "index.html")))
        {
            MessageBox.Show(
                "缺少游戏资源：把 game 文件夹（dist-web 构建产物）放到 FeudalWorld.exe 同目录。",
                "FeudalWorld", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        var form = new Form
        {
            Text = "FeudalWorld · 河湾小镇",
            Width = 1600,
            Height = 980,
            StartPosition = FormStartPosition.CenterScreen,
            WindowState = FormWindowState.Maximized,
        };
        var webView = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(webView);

        // 缓存/存档目录放 %LOCALAPPDATA%，exe 目录只留程序与游戏资源
        webView.CreationProperties = new CoreWebView2CreationProperties
        {
            UserDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "FeudalWorld", "webview2"),
        };
        webView.CoreWebView2InitializationCompleted += (sender, e) =>
        {
            if (!e.IsSuccess)
            {
                var err = e.InitializationException != null ? e.InitializationException.Message : "unknown";
                MessageBox.Show("WebView2 初始化失败：" + err,
                    "FeudalWorld", MessageBoxButtons.OK, MessageBoxIcon.Error);
                form.Close();
                return;
            }
            var core = webView.CoreWebView2;
            // file:// 下 fetch 本地资源会被 CORS 挡；映射成 https 域名就没有这个问题
            core.SetVirtualHostNameToFolderMapping(
                "feudal.world", gameDir, CoreWebView2HostResourceAccessKind.Allow);
            // /api/* 在壳里代理到本机 chat-proxy：页面看来是同源请求，
            // 不触发 CORS，也不会被 https→http 内网访问(PNA)规则挡掉
            core.AddWebResourceRequestedFilter(PageOrigin + "/api/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s2, e2) =>
            {
                var d = e2.GetDeferral();
                ProxyApi(core, e2).ContinueWith(t => d.Complete());
            };
            // 页面里开新窗口的链接交给系统浏览器
            core.NewWindowRequested += (s2, e2) =>
            {
                e2.Handled = true;
                Process.Start(new ProcessStartInfo(e2.Uri) { UseShellExecute = true });
            };
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Navigate(PageOrigin + "/index.html?initialTab=endfield");
        };
        form.Shown += async (sender, e) =>
        {
            try
            {
                EnsureApiUp();
                await webView.EnsureCoreWebView2Async();
            }
            catch (Exception ex)
            {
                MessageBox.Show("WebView2 启动失败：" + ex.Message,
                    "FeudalWorld", MessageBoxButtons.OK, MessageBoxIcon.Error);
                form.Close();
            }
        };
        Application.Run(form);
        return 0;
    }

    private static readonly HttpClient Api = new HttpClient { Timeout = TimeSpan.FromSeconds(120) };

    /** 同源拦截到的 /api/* 转发给 chat-proxy，并把结果作为本站响应交还渲染进程。 */
    private static async Task ProxyApi(CoreWebView2 core, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var req = e.Request;
        var target = "http://" + ApiHost + ":" + ApiPort + new Uri(req.Uri).PathAndQuery;
        try
        {
            using (var msg = new HttpRequestMessage(new HttpMethod(req.Method), target))
            {
                // 请求体（POST/PUT 的 JSON/表单）
                if (req.Content != null)
                {
                    using (var ms = new MemoryStream())
                    {
                        req.Content.CopyTo(ms);
                        var payload = ms.ToArray();
                        if (payload.Length > 0)
                        {
                            msg.Content = new ByteArrayContent(payload);
                            var type = req.Headers.Contains("Content-Type") ? req.Headers.GetHeader("Content-Type") : null;
                            if (type != null) msg.Content.Headers.TryAddWithoutValidation("Content-Type", type);
                        }
                    }
                }
                // 只转发少量安全请求头；Cookie/Host/Referer 等不带过去
                foreach (var name in new[] { "Accept", "Authorization" })
                {
                    if (req.Headers.Contains(name))
                    {
                        try { msg.Headers.TryAddWithoutValidation(name, req.Headers.GetHeader(name)); } catch { }
                    }
                }
                var res = await Api.SendAsync(msg);
                var bytes = await res.Content.ReadAsByteArrayAsync();
                var contentType = res.Content.Headers.ContentType;
                var headers = "Content-Type: " + (contentType != null ? contentType.ToString() : "application/octet-stream");
                e.Response = core.Environment.CreateWebResourceResponse(
                    new MemoryStream(bytes), (int)res.StatusCode, res.ReasonPhrase ?? "OK", headers);
            }
        }
        catch (Exception ex)
        {
            var body = System.Text.Encoding.UTF8.GetBytes(
                "{\"error\":\"exe api proxy: " + ex.Message.Replace("\"", "'") + "\"}");
            e.Response = core.Environment.CreateWebResourceResponse(
                new MemoryStream(body), 502, "Bad Gateway", "Content-Type: application/json");
        }
    }

    private static bool ApiUp()
    {
        try
        {
            using (var client = new TcpClient())
            {
                client.Connect(ApiHost, ApiPort);
                return true;
            }
        }
        catch { return false; }
    }

    /** chat-proxy 没起就从仓库 server/ 拉起（exe 在仓库 dist-* 目录里时找得到；搬走了靠 TS_ASSISTANT_DIR 指）。 */
    private static void EnsureApiUp()
    {
        if (ApiUp()) return;
        var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".."));
        var script = Path.Combine(root, "server", "chat-proxy.mjs");
        if (!File.Exists(script))
        {
            var env = Environment.GetEnvironmentVariable("TS_ASSISTANT_DIR");
            if (!string.IsNullOrEmpty(env))
            {
                root = env;
                script = Path.Combine(root, "server", "chat-proxy.mjs");
            }
        }
        if (!File.Exists(script)) return;
        try
        {
            Directory.CreateDirectory(Path.Combine(root, ".local"));
            Process.Start(new ProcessStartInfo
            {
                FileName = "cmd.exe",
                Arguments = "/c node server\\chat-proxy.mjs > .local\\fw-exe-api.log 2>&1",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
            });
            for (var i = 0; i < 150 && !ApiUp(); i++) Thread.Sleep(100);
        }
        catch { /* 起不来就让页面自己兜底 */ }
    }
}
