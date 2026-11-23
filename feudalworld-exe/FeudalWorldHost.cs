// FeudalWorld 独立 exe：WinForms 壳 + WebView2，虚拟域名加载同目录 game/ 静态构建。
// 编译由 scripts/build-feudalworld-exe.mjs 驱动（csc + NuGet 的 WebView2 程序集）。
using System;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class FeudalWorldHost
{
    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        var gameDir = Path.Combine(AppContext.BaseDirectory, "game");
        if (!File.Exists(Path.Combine(gameDir, "index.html")))
        {
            MessageBox.Show(
                "缺少游戏资源：把 game 文件夹（dist-feudalworld 构建产物）放到 FeudalWorld.exe 同目录。",
                "FeudalWorld", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }

        var form = new Form
        {
            Text = "FeudalWorld · 河湾小镇",
            Width = 1600,
            Height = 980,
            StartPosition = FormStartPosition.CenterScreen,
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
            // file:// 下 fetch 本地 GLB 会被 CORS 挡；映射成 https 域名就没有这个问题
            core.SetVirtualHostNameToFolderMapping(
                "feudal.world", gameDir, CoreWebView2HostResourceAccessKind.Allow);
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Navigate("https://feudal.world/index.html");
        };
        form.Shown += async (sender, e) =>
        {
            try { await webView.EnsureCoreWebView2Async(); }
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
}
