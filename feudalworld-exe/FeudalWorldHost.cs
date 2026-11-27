// FeudalWorld 独立 exe：WinForms 壳 + WebView2 跑完整 ts-assistant web 应用（Endfield 页签）。
// 整站请求（https://feudal.world/*）全走 WebResourceRequested：
//   非 /api → 仓库里运行时优先吃紧邻的活跃 dist-web（chat-proxy 巡检：源码比产物新就
//             后台自动重打，所以 exe 永远跟最新代码同步）；旁边没有 dist-web（整个文件夹
//             拷走）或它比打包快照旧，才回落 exe 同目录 game/ 快照；
//   /api/* → chat-proxy(8787) 活着就原样转发，没起就从仓库 server/ 拉起；
//            不可用时壳本地兜底：同机直读 my_data，搬走读同目录 data/ 快照
//           （f3d 工程零件、武器/道具网格、缩略图，build-feudalworld-exe.mjs 烘焙）。
// 注意：不用 SetVirtualHostNameToFolderMapping——映射域名会优先按文件解析，
// /api/* 落到 game/api/ 查无此文件直接 ERR_FILE_NOT_FOUND，拦截事件根本不触发。
// WebView2 对象（Request/Response/Environment）全部 UI 线程限定：
// 事件线程抓齐请求要素 → 线程池算 Resp → BeginInvoke 回 UI 线程交回。
// 环境变量：FW_API_PORT 改代理端口；FW_NO_MYDATA=1 只用 data/ 快照；
//           FW_BUNDLED=1 强制吃打包 game/ 快照（不看 ../dist-web）；
//           FW_NO_RELOAD=1 关掉热重载（默认监视游戏页目录的 index.html，
//           dist-web 一重打就防抖 ~2.5s 自动 Reload WebView2）；
//           FW_TRACE=1 写 host-trace.log；FW_DEBUG_PORT=9223 开 CDP 调试口。
// 编译由 scripts/build-feudalworld-exe.mjs 驱动（Roslyn csc + NuGet WebView2 程序集）。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class FeudalWorldHost
{
    private const string ApiHost = "127.0.0.1";
    // 虚拟源必须是「不存在」的域名：feudal.world 是真实站点，
    // SW 发起的 fetch 绕过 WebResourceRequested 会打到真站 → 登录页。
    // .invalid 是 RFC 2606 保留 TLD，保证永不解析；新源同时甩掉旧 SW 残留。
    private const string PageOrigin = "https://feudalworld.invalid";
    private const string VillageScene = "河湾小镇（轻量）";
    private const string GymScene = "四足爬梯试验场"; // 内置场景：与服务端 isSceneName 白名单同源
    private const string BuiltinModel = "builtin:riverbend-traveler";

    private static readonly int ApiPort =
        int.TryParse(Environment.GetEnvironmentVariable("FW_API_PORT"), out var p) ? p : 8787;
    private static readonly bool NoMyData =
        string.Equals(Environment.GetEnvironmentVariable("FW_NO_MYDATA"), "1", StringComparison.Ordinal);
    private static readonly bool ForceBundled =
        string.Equals(Environment.GetEnvironmentVariable("FW_BUNDLED"), "1", StringComparison.Ordinal);
    private static readonly bool NoReload =
        string.Equals(Environment.GetEnvironmentVariable("FW_NO_RELOAD"), "1", StringComparison.Ordinal);
    private static readonly string GameDir = ResolveGameDir();

    /** 游戏页根目录：同目录 ../dist-web 存在且不比打包快照旧就用它（仓库里跑 =
     *  chat-proxy 自动重打的那份，永远同步）；否则用 exe 同目录打包的 game/。 */
    private static string ResolveGameDir()
    {
        var bundled = Path.Combine(AppContext.BaseDirectory, "game");
        if (ForceBundled) return bundled;
        try
        {
            var liveIndex = Path.GetFullPath(
                Path.Combine(AppContext.BaseDirectory, "..", "dist-web", "index.html"));
            var bundledIndex = Path.Combine(bundled, "index.html");
            if (File.Exists(liveIndex) &&
                (!File.Exists(bundledIndex) ||
                 File.GetLastWriteTimeUtc(liveIndex) >= File.GetLastWriteTimeUtc(bundledIndex)))
                return Path.GetDirectoryName(liveIndex);
        }
        catch { }
        return bundled;
    }
    private static readonly string DataDir = Path.Combine(AppContext.BaseDirectory, "data");
    private static readonly string AppDataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FeudalWorld");
    private static readonly object ViewWriteSync = new object();

    private static readonly bool Trace =
        string.Equals(Environment.GetEnvironmentVariable("FW_TRACE"), "1", StringComparison.Ordinal);
    private static Form _ui;                    // 回 UI 线程用
    private static CoreWebView2Environment _env; // 抓一次存这，后台线程不能碰 core.Environment
    private static WebView2 _webView;           // 热重载用
    private static FileSystemWatcher _gameWatcher;
    private static System.Threading.Timer _reloadTimer;

    private static void Log(string msg)
    {
        if (!Trace) return;
        try
        {
            Directory.CreateDirectory(AppDataDir);
            File.AppendAllText(Path.Combine(AppDataDir, "host-trace.log"),
                DateTime.Now.ToString("HH:mm:ss.fff") + " " + msg + "\r\n");
        }
        catch { }
    }

    [STAThread]
    private static int Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        if (!File.Exists(Path.Combine(GameDir, "index.html")))
        {
            MessageBox.Show(
                "缺少游戏资源：FeudalWorld.exe 同目录要有 game 文件夹（打包快照），或放在仓库里让它吃旁边的 dist-web。",
                "FeudalWorld", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        Log("game dir: " + GameDir);

        var form = new Form
        {
            Text = "FeudalWorld · 河湾小镇",
            Width = 1600,
            Height = 980,
            StartPosition = FormStartPosition.CenterScreen,
            WindowState = FormWindowState.Maximized,
        };
        try { form.Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        _ui = form;
        var webView = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(webView);
        _webView = webView;
        Log("main start");
        if (!NoReload) StartGameWatcher();

        var creationProps = new CoreWebView2CreationProperties
        {
            UserDataFolder = Path.Combine(AppDataDir, "webview2"),
        };
        var dbgPort = Environment.GetEnvironmentVariable("FW_DEBUG_PORT");
        if (!string.IsNullOrEmpty(dbgPort))
            creationProps.AdditionalBrowserArguments = "--remote-debugging-port=" + dbgPort;
        webView.CreationProperties = creationProps;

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
            _env = core.Environment;
            Log("webview2 init ok");
            core.AddWebResourceRequestedFilter(PageOrigin + "/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s2, e2) => OnRequest(e2);
            core.NewWindowRequested += (s2, e2) =>
            {
                e2.Handled = true;
                Process.Start(new ProcessStartInfo(e2.Uri) { UseShellExecute = true });
            };
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Navigate(PageOrigin + "/index.html?initialTab=endfield");
            Log("navigated");
        };
        form.Shown += async (sender, e) =>
        {
            try
            {
                Log("shown, ensure api");
                Task.Run((Action)EnsureApiUp); // TCP 探测可能 ~2s，不能占消息循环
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

    // ================= 热重载：dist-web 一重打就刷新页面 =================

    /** vite 每次构建都重写 index.html（assets 引用带内容哈希），盯这一个文件就够。
     *  构建写文件是一阵一阵的：每次变更重置 2.5s 防抖计时，最后一次写入后才刷一次。
     *  FileSystemWatcher 的缓冲区按目录全部变更计（过滤器只挡投递），一次构建上千次写入
     *  可能溢出→静默死掉，所以再配一个 5s 轮询 index.html mtime 兜底，双保险。 */
    private static DateTime _indexStamp;
    private static System.Threading.Timer _pollTimer;

    private static void StartGameWatcher()
    {
        try
        {
            var indexFile = Path.Combine(GameDir, "index.html");
            _indexStamp = File.Exists(indexFile) ? File.GetLastWriteTimeUtc(indexFile) : DateTime.MinValue;
            _gameWatcher = new FileSystemWatcher(GameDir, "index.html")
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.FileName | NotifyFilters.Size,
                InternalBufferSize = 65536,
                EnableRaisingEvents = true,
            };
            FileSystemEventHandler onChange = (s, e) => { Log("watch " + e.ChangeType); ScheduleReload(); };
            _gameWatcher.Changed += onChange;
            _gameWatcher.Created += onChange;
            _gameWatcher.Renamed += (s, e) => { Log("watch renamed"); ScheduleReload(); };
            _gameWatcher.Error += (s, e) =>
            {
                Log("watch error: " + e.GetException()?.Message + "（重启监视）");
                try { _gameWatcher.EnableRaisingEvents = false; _gameWatcher.EnableRaisingEvents = true; } catch { }
            };
            _pollTimer = new System.Threading.Timer(PollIndexStamp, indexFile,
                TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(5));
            Log("watching " + GameDir);
        }
        catch (Exception ex) { Log("watch err: " + ex.Message); }
    }

    private static void PollIndexStamp(object indexFile)
    {
        try
        {
            var stamp = File.Exists((string)indexFile)
                ? File.GetLastWriteTimeUtc((string)indexFile) : DateTime.MinValue;
            if (stamp > _indexStamp)
            {
                _indexStamp = stamp;
                ScheduleReload();
            }
            else _indexStamp = stamp;
        }
        catch { }
    }

    private static void ScheduleReload()
    {
        try
        {
            if (_reloadTimer == null)
                _reloadTimer = new System.Threading.Timer(ReloadPage, null, Timeout.Infinite, Timeout.Infinite);
            _reloadTimer.Change(TimeSpan.FromMilliseconds(2500), Timeout.InfiniteTimeSpan);
        }
        catch { }
    }

    private static void ReloadPage(object state)
    {
        try
        {
            Log("reload tick");
            _ui.BeginInvoke((Action)(() =>
            {
                try
                {
                    var core = _webView?.CoreWebView2;
                    if (core == null) { Log("reload: core null"); return; }
                    Log("game files changed, reload");
                    core.Reload();
                }
                catch (Exception ex) { Log("reload err: " + ex.Message); }
            }));
        }
        catch { }
    }

    // ================= 请求分发（UI 线程边界） =================

    private sealed class Resp
    {
        public int Status;
        public string Reason;
        public string ContentType;
        public string ExtraHeaders; // Content-Disposition 之类，拼在 Content-Type 后
        public byte[] Body;
    }

    private static Resp Raw(int status, string reason, string contentType, byte[] body, string extra = null)
    {
        return new Resp { Status = status, Reason = reason, ContentType = contentType, Body = body ?? new byte[0], ExtraHeaders = extra };
    }

    private static Resp JsonResp(int status, object body)
    {
        return Raw(status, status == 200 ? "OK" : "ERR", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes(Json.Serialize(body)));
    }

    /** 事件线程（UI）：WebView2 对象只能在这层碰——抓齐请求要素后派给线程池。 */
    private static void OnRequest(CoreWebView2WebResourceRequestedEventArgs e)
    {
        CoreWebView2Deferral deferral = null;
        try
        {
            deferral = e.GetDeferral();
            var req = e.Request;
            var uri = new Uri(req.Uri);
            var method = (req.Method ?? "GET").ToUpperInvariant();
            byte[] body = null;
            if (req.Content != null)
            {
                using (var ms = new MemoryStream())
                {
                    req.Content.CopyTo(ms);
                    body = ms.ToArray();
                }
            }
            string contentType = null, accept = null, auth = null;
            var headers = req.Headers;
            if (headers.Contains("Content-Type")) contentType = headers.GetHeader("Content-Type");
            if (headers.Contains("Accept")) accept = headers.GetHeader("Accept");
            if (headers.Contains("Authorization")) auth = headers.GetHeader("Authorization");
            Task.Run(() => Dispatch(uri, method, body, contentType, accept, auth))
                .ContinueWith(t =>
                {
                    var resp = t.Status == TaskStatus.RanToCompletion
                        ? t.Result
                        : JsonResp(500, new { message = "exe 请求处理异常: " + (t.Exception != null ? t.Exception.GetBaseException().Message : "?") });
                    try
                    {
                        _ui.BeginInvoke((Action)(() =>
                        {
                            try
                            {
                                var heads = "Content-Type: " + resp.ContentType +
                                    (resp.ExtraHeaders != null ? "\r\n" + resp.ExtraHeaders : "");
                                e.Response = _env.CreateWebResourceResponse(
                                    new MemoryStream(resp.Body), resp.Status, resp.Reason ?? "OK", heads);
                            }
                            catch (Exception ex) { Log("resp err: " + ex.Message); }
                            finally { deferral.Complete(); }
                        }));
                    }
                    catch { try { deferral.Complete(); } catch { } }
                });
        }
        catch (Exception ex)
        {
            Log("handler err: " + ex.Message);
            try { deferral?.Complete(); } catch { }
        }
    }

    // ================= /api 代理 + 本地兜底 =================

    private static readonly HttpClient Api = new HttpClient { Timeout = TimeSpan.FromSeconds(120) };
    private static readonly JavaScriptSerializer Json =
        new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 200 };

    // 初始按死了算：后台探针 ~0.4s 就会把活代理翻回来；反过来代理死透时
    // 每个请求要先白等 HttpClient ~20s SYN 重传才发现。
    private static volatile bool _apiAlive = false;
    private static long _lastProbeTicks = DateTime.UtcNow.Ticks;

    private static bool ApiProbablyUp()
    {
        if (_apiAlive) return true;
        var now = DateTime.UtcNow.Ticks;
        if (now - Interlocked.Read(ref _lastProbeTicks) < TimeSpan.FromSeconds(15).Ticks) return false;
        Interlocked.Exchange(ref _lastProbeTicks, now);
        _apiAlive = ApiUp();
        return _apiAlive;
    }

    private static async Task<Resp> Dispatch(
        Uri uri, string method, byte[] body, string contentType, string accept, string auth)
    {
        var path = Uri.UnescapeDataString(uri.AbsolutePath);
        if (!path.StartsWith("/api/", StringComparison.Ordinal))
            return ServeStatic(path);
        if (ApiProbablyUp())
        {
            try
            {
                var target = "http://" + ApiHost + ":" + ApiPort + uri.PathAndQuery;
                using (var msg = new HttpRequestMessage(new HttpMethod(method), target))
                {
                    if (body != null && body.Length > 0)
                    {
                        msg.Content = new ByteArrayContent(body);
                        if (contentType != null)
                            msg.Content.Headers.TryAddWithoutValidation("Content-Type", contentType);
                    }
                    if (accept != null) msg.Headers.TryAddWithoutValidation("Accept", accept);
                    if (auth != null) msg.Headers.TryAddWithoutValidation("Authorization", auth);
                    var res = await Api.SendAsync(msg);
                    var bytes = await res.Content.ReadAsByteArrayAsync();
                    var ct = res.Content.Headers.ContentType;
                    return Raw((int)res.StatusCode, res.ReasonPhrase ?? "OK",
                        ct != null ? ct.ToString() : "application/octet-stream", bytes);
                }
            }
            catch
            {
                _apiAlive = false; // 连不上/半路断了：转本地兜底
            }
        }
        Log("local api " + method + " " + uri.AbsolutePath);
        return ServeLocalApi(uri, method, body);
    }

    // WebView2 的 WebResourceRequested 拦不到 Service Worker 内部发起的 fetch——
    // 真注册上 sw.js 后它的 fetch 会打到真实网络。喂一个「注册即注销」的桩，
    // 页面 register() 不报错，但永远不会有 SW 拦请求。
    private static readonly byte[] SwStub = Encoding.UTF8.GetBytes(
        "self.addEventListener('install',function(){self.skipWaiting()});" +
        "self.addEventListener('activate',function(){self.registration.unregister()});");

    private static Resp ServeStatic(string path)
    {
        if (path == "/sw.js") return Raw(200, "OK", "text/javascript; charset=utf-8", SwStub);
        var rel = path == "/" ? "index.html" : path.TrimStart('/');
        var file = SafeJoin(GameDir, rel);
        if (file == null || !File.Exists(file))
        {
            // SPA fallback：不带扩展名的路径（/kaoyan-math 等页签路由）回 index.html
            if (!Path.HasExtension(rel))
            {
                var index = Path.Combine(GameDir, "index.html");
                if (File.Exists(index))
                    return Raw(200, "OK", "text/html; charset=utf-8", File.ReadAllBytes(index), "Cache-Control: no-cache");
            }
            return JsonResp(404, new { message = "not found: " + path });
        }
        // index.html 不缓存：dist-web 自动重打后下次启动必须吃到新引用，
        // assets/* 都带内容哈希可以照常走 WebView2 缓存。
        var extra = string.Equals(rel, "index.html", StringComparison.OrdinalIgnoreCase)
            ? "Cache-Control: no-cache" : null;
        return Raw(200, "OK", StaticMime(file), File.ReadAllBytes(file), extra);
    }

    private static string StaticMime(string file)
    {
        var ext = Path.GetExtension(file).ToLowerInvariant();
        switch (ext)
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": case ".mjs": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".json": case ".map": return "application/json; charset=utf-8";
            case ".wasm": return "application/wasm";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg": case ".jpeg": return "image/jpeg";
            case ".webp": return "image/webp";
            case ".gif": return "image/gif";
            case ".ico": return "image/x-icon";
            case ".woff": return "font/woff";
            case ".woff2": return "font/woff2";
            case ".ttf": return "font/ttf";
            case ".mp3": return "audio/mpeg";
            case ".wav": return "audio/wav";
            case ".mp4": return "video/mp4";
            case ".webmanifest": return "application/manifest+json";
            default: return "application/octet-stream";
        }
    }

    // ================= 本地数据根 =================

    private static readonly string[] EndfieldRoots = { @"C:\my_data\endfield_mods", @"E:\my_data\endfield_mods" };
    private static readonly string[] F3dDirs = { @"C:\my_data\feudal3d_models", @"E:\my_data\feudal3d_models" };

    private static string EndfieldRoot()
    {
        if (NoMyData) return null;
        foreach (var dir in EndfieldRoots)
            if (Directory.Exists(dir)) return dir;
        return null;
    }

    /** 本机数据根下找文件；没找到回落 exe 同目录 data/ 快照（仅 weapons/models 烘了包）。 */
    private static string FindBundledFile(string rel)
    {
        var root = EndfieldRoot();
        if (root != null)
        {
            var target = SafeJoin(root, rel);
            if (target != null && File.Exists(target)) return target;
        }
        if (!string.IsNullOrEmpty(rel) &&
            (rel.StartsWith("weapons\\") || rel.StartsWith("models\\")))
        {
            var target = SafeJoin(DataDir, rel);
            if (target != null && File.Exists(target)) return target;
        }
        return null;
    }

    private static string SafeJoin(string baseDir, string rel)
    {
        if (string.IsNullOrEmpty(rel)) return null;
        var target = Path.GetFullPath(Path.Combine(baseDir, rel.Replace('/', '\\')));
        var root = Path.GetFullPath(baseDir);
        return target == root || target.StartsWith(root + Path.DirectorySeparatorChar,
            StringComparison.OrdinalIgnoreCase) ? target : null;
    }

    private static string F3dRecentJson()
    {
        var viewDir = Environment.GetEnvironmentVariable("SW_DATA_DIR");
        if (string.IsNullOrEmpty(viewDir)) viewDir = @"E:\my_data";
        return Path.Combine(viewDir.Trim(), "feudal3d_recent.json");
    }

    // ================= f3d 工程（物品栏零件） =================

    private sealed class F3dProject
    {
        public string Path;           // 真实文件路径或 bundled: 虚拟路径
        public DateTime Mtime;
        public Dictionary<string, object> Parts;
    }

    private static F3dProject _f3d;

    private static F3dProject LoadF3dProject()
    {
        string file = null;
        var mtime = DateTime.MinValue;
        if (!NoMyData)
        {
            foreach (var dir in F3dDirs)
            {
                if (!Directory.Exists(dir)) continue;
                foreach (var f in Directory.GetFiles(dir, "*.f3d.json"))
                {
                    var t = File.GetLastWriteTime(f);
                    if (t > mtime) { mtime = t; file = f; }
                }
            }
        }
        var bundledDir = Path.Combine(DataDir, "f3d");
        if (Directory.Exists(bundledDir))
        {
            foreach (var f in Directory.GetFiles(bundledDir, "*.f3d.json"))
            {
                var t = File.GetLastWriteTime(f);
                if (t > mtime) { mtime = t; file = f; }
            }
        }
        if (file == null) return null;
        var bundled = file.StartsWith(bundledDir, StringComparison.OrdinalIgnoreCase);
        var key = bundled ? "bundled:f3d\\" + Path.GetFileName(file) : file;
        if (_f3d != null && _f3d.Path == key && _f3d.Mtime == mtime) return _f3d;
        try
        {
            var doc = Json.Deserialize<Dictionary<string, object>>(
                File.ReadAllText(file, Encoding.UTF8));
            var parts = doc != null && doc.TryGetValue("parts", out var p)
                ? p as Dictionary<string, object> : null;
            _f3d = new F3dProject { Path = key, Mtime = mtime, Parts = parts ?? new Dictionary<string, object>() };
            return _f3d;
        }
        catch { return null; }
    }

    private static string F3dPartName(string key)
    {
        var file = (key ?? "").Split('|')[0];
        var stem = file.Replace('\\', '/');
        var slash = stem.LastIndexOf('/');
        if (slash >= 0) stem = stem.Substring(slash + 1);
        var dot = stem.LastIndexOf('.');
        if (dot > 0) stem = stem.Substring(0, dot);
        return stem.Length > 0 ? stem : key;
    }

    // ================= 缩略图（与服务端相同的 sha1(kind:key) 命名） =================

    private static string ThumbFileName(string kind, string id)
    {
        using (var sha1 = SHA1.Create())
        {
            var bytes = Encoding.UTF8.GetBytes(kind + ":" + (id ?? ""));
            var hex = new StringBuilder(40);
            foreach (var b in sha1.ComputeHash(bytes)) hex.Append(b.ToString("x2"));
            return hex.ToString() + ".png";
        }
    }

    private static string FindThumb(string kind, string id)
    {
        var name = ThumbFileName(kind, id);
        var root = EndfieldRoot();
        if (root != null)
        {
            var f = Path.Combine(root, "thumbs", name);
            if (File.Exists(f)) return f;
        }
        var f2 = Path.Combine(AppDataDir, "thumbs", name);
        if (File.Exists(f2)) return f2;
        f2 = Path.Combine(DataDir, "thumbs", name);
        return File.Exists(f2) ? f2 : null;
    }

    private static bool HasThumb(string kind, string id) { return FindThumb(kind, id) != null; }

    // ================= 本地 /api 实现 =================

    private static Resp ServeLocalApi(Uri uri, string method, byte[] body)
    {
        var path = Uri.UnescapeDataString(uri.AbsolutePath);
        var query = HttpUtility.ParseQueryString(uri.Query);

        if (method == "OPTIONS") return Raw(204, "No Content", "text/plain", new byte[0]);

        try
        {
            if (path == "/api/endfield/view") return LocalView(method, body);
            if (path == "/api/endfield/models" && method == "GET") return LocalModels();
            if (path == "/api/endfield/motions" && method == "GET") return LocalMotions();
            if (path == "/api/endfield/motions" && method == "POST")
                return JsonResp(400, new { message = "离线模式：动作导入需要工作助手后端" });
            if (path == "/api/endfield/rest-pose" && method == "GET") return LocalRestPose();
            if (path == "/api/endfield/scenes" && method == "GET") return LocalScenes();
            if (path == "/api/endfield/weapons" && method == "GET") return LocalWeapons();
            if (path == "/api/endfield/feudal3d-items" && method == "GET") return LocalF3dItems();
            if (path == "/api/endfield/feudal3d-item-mesh" && method == "GET") return LocalF3dItemMesh(query);
            if (path == "/api/endfield/item-thumbnail" && method == "GET") return LocalThumbGet(query);
            if (path == "/api/endfield/item-thumbnail" && method == "POST") return LocalThumbPost(body);
            if (path == "/api/endfield/ensure-thumbnails" && method == "POST") return LocalEnsureThumbs(body);
            if (path == "/api/chat-artifact" && method == "GET") return LocalChatArtifact(query);
            if (path == "/api/feudal3d-projects" && (method == "GET" || method == "POST"))
                return LocalF3dProjects(method, body);
            if (path == "/api/feudal3d-project-save" && method == "POST") return LocalF3dProjectSave(body);
            if (path == "/api/feudal3d-project-write" && method == "POST") return LocalF3dProjectWrite(body);
            if (path == "/api/feudal3d-document" && (method == "GET" || method == "PUT"))
                return LocalF3dDocument(method, query["doc"], body);
            if (path == "/api/feudal3d-assembly-open" &&
                (method == "GET" || method == "POST" || method == "PUT" || method == "DELETE"))
                return LocalF3dAssemblyOpen(method, body);
            if (path == "/api/endfield/companion" && method == "POST")
                return JsonResp(503, new { ok = false, message = "离线模式：小伴需要工作助手后端" });
            if (path.StartsWith("/api/kaoyan/", StringComparison.Ordinal))
                return LocalKaoyan(method, path, query, body);

            foreach (var prefix in new[] { "/api/endfield/models/", "/api/endfield/weapons/", "/api/endfield/motions/", "/api/endfield/scenes/" })
            {
                if (method == "GET" && path.StartsWith(prefix, StringComparison.Ordinal))
                {
                    var baseName = prefix.Substring("/api/endfield/".Length).TrimEnd('/');
                    return LocalServeFile(path.Substring(prefix.Length), baseName);
                }
            }
        }
        catch (Exception ex)
        {
            return JsonResp(500, new { message = "exe 本地接口错误: " + ex.Message });
        }
        return JsonResp(404, new { message = "exe 离线模式：此接口需要工作助手后端" });
    }

    // ---- view（读写同一份 view.json，与 chat-proxy 共用存储） ----

    private static Dictionary<string, object> ReadViewDoc()
    {
        var root = EndfieldRoot();
        var files = new List<string>();
        if (root != null) files.Add(Path.Combine(root, "view.json"));
        files.Add(Path.Combine(AppDataDir, "view.json"));
        files.Add(Path.Combine(DataDir, "view.json"));
        foreach (var f in files)
        {
            try
            {
                if (!File.Exists(f)) continue;
                var doc = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(f, Encoding.UTF8));
                if (doc != null) return doc;
            }
            catch { }
        }
        return new Dictionary<string, object>();
    }

    /** 旧档只有一桶 placed：迁移为「当时场景」那一桶；新档 placedByScene 逐场景保存。 */
    private static Dictionary<string, object> PlacedMapFrom(Dictionary<string, object> doc)
    {
        var map = new Dictionary<string, object>(StringComparer.Ordinal);
        if (doc.TryGetValue("placedByScene", out var raw) && raw is Dictionary<string, object> existing)
        {
            foreach (var kv in existing)
            {
                if (!string.IsNullOrEmpty(kv.Key) && kv.Value is System.Collections.IList) map[kv.Key] = kv.Value;
            }
        }
        var scene = doc.TryGetValue("scene", out var ss) ? ss as string ?? "" : "";
        if (scene != "" && !map.ContainsKey(scene) &&
            doc.TryGetValue("placed", out var legacy) && legacy is System.Collections.IList legacyList && legacyList.Count > 0)
            map[scene] = legacy;
        return map;
    }

    private static object PlacedForScene(Dictionary<string, object> map, string scene)
    {
        return scene != "" && map.TryGetValue(scene, out var rows) ? rows : new System.Collections.ArrayList();
    }

    private static bool ModelFileExists(string model)
    {
        var root = EndfieldRoot();
        if (root == null || string.IsNullOrEmpty(model)) return false;
        var target = SafeJoin(Path.Combine(root, "models"), model);
        return target != null && File.Exists(target);
    }

    private static bool SceneDirExists(string scene)
    {
        var root = EndfieldRoot();
        if (root == null || string.IsNullOrEmpty(scene)) return false;
        var target = SafeJoin(Path.Combine(root, "scenes"), scene);
        return target != null && Directory.Exists(target);
    }

    private static Resp LocalView(string method, byte[] body)
    {
        if (method == "PUT")
        {
            lock (ViewWriteSync)
            {
                var put = ReadBodyJson(body);
                var doc = ReadViewDoc();
                var map = PlacedMapFrom(doc); // 先迁移旧档：legacy placed 属于改场景前的旧场景
                if (put.ContainsKey("model")) doc["model"] = put["model"] as string ?? "";
                if (put.ContainsKey("scene")) doc["scene"] = put["scene"] as string ?? "";
                if (put.TryGetValue("placedByScene", out var rawMap) && rawMap is Dictionary<string, object> patchMap)
                {
                    foreach (var kv in patchMap)
                    {
                        if (!string.IsNullOrEmpty(kv.Key) && kv.Value is System.Collections.IList) map[kv.Key] = kv.Value;
                    }
                }
                var sceneNow = doc.TryGetValue("scene", out var sn) ? sn as string ?? "" : "";
                if (put.TryGetValue("placed", out var pl) && pl is System.Collections.IList)
                {
                    var target = put.TryGetValue("placedScene", out var ps) ? ps as string ?? "" : "";
                    if (target == "") target = sceneNow;
                    if (target != "") map[target] = pl;
                }
                doc["placedByScene"] = map;
                doc["placed"] = PlacedForScene(map, sceneNow);
                doc["updatedAt"] = DateTime.UtcNow.ToString("o");
                var root = EndfieldRoot();
                var file = root != null
                    ? Path.Combine(root, "view.json")
                    : Path.Combine(AppDataDir, "view.json");
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    File.WriteAllText(file, Json.Serialize(doc), Encoding.UTF8);
                }
                catch { }
                return JsonResp(200, doc);
            }
        }
        var cur = ReadViewDoc();
        var model = cur.TryGetValue("model", out var mm) ? mm as string ?? "" : "";
        var scene = cur.TryGetValue("scene", out var ss) ? ss as string ?? "" : "";
        var updatedAt = cur.TryGetValue("updatedAt", out var uu) ? uu as string ?? "" : "";
        var placedMap = PlacedMapFrom(cur);
        // 与服务端一致：模型文件不在本地就回落内置旅人，场景目录不在就回落河湾小镇
        if (model != "" && model != BuiltinModel && !ModelFileExists(model)) model = "";
        if (scene != "" && scene != VillageScene && scene != GymScene && !SceneDirExists(scene)) scene = "";
        var placed = PlacedForScene(placedMap, scene);
        return JsonResp(200, new { model, scene, updatedAt, placed, placedByScene = placedMap });
    }

    // ---- 清单 ----

    private static IEnumerable<string> WalkFiles(string dir)
    {
        if (!Directory.Exists(dir)) yield break;
        var stack = new Stack<string>();
        stack.Push(dir);
        while (stack.Count > 0)
        {
            var cur = stack.Pop();
            string[] files;
            try { files = Directory.GetFiles(cur); } catch { continue; }
            foreach (var f in files) yield return f;
            string[] subs;
            try { subs = Directory.GetDirectories(cur); } catch { continue; }
            foreach (var d in subs) stack.Push(d);
        }
    }

    private static bool IsCharacterDir(string dir)
    {
        if (Path.GetFileName(dir).Contains("游戏模型")) return true;
        foreach (var f in WalkFiles(dir))
            if (f.EndsWith(".pmx", StringComparison.OrdinalIgnoreCase) ||
                f.EndsWith(".pmd", StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    private static Resp LocalModels()
    {
        var rows = new List<Dictionary<string, object>>();
        var root = EndfieldRoot();
        var dir = root != null ? Path.Combine(root, "models") : null;
        if (dir != null && Directory.Exists(dir))
        {
            foreach (var sub in Directory.GetDirectories(dir))
            {
                var mesh = new List<string>();
                var count = 0;
                foreach (var f in WalkFiles(sub))
                {
                    count++;
                    var rel = f.Substring(dir.Length + 1).Replace('\\', '/');
                    if (rel.EndsWith(".pmx", StringComparison.OrdinalIgnoreCase) ||
                        rel.EndsWith(".pmd", StringComparison.OrdinalIgnoreCase) ||
                        rel.EndsWith(".obj", StringComparison.OrdinalIgnoreCase)) mesh.Add(rel);
                }
                if (mesh.Count == 0) continue;
                var character = Path.GetFileName(sub).Contains("游戏模型") ||
                    mesh.Exists(f => f.EndsWith(".pmx", StringComparison.OrdinalIgnoreCase) ||
                                     f.EndsWith(".pmd", StringComparison.OrdinalIgnoreCase));
                if (!character) continue;
                rows.Add(new Dictionary<string, object>
                {
                    ["name"] = Path.GetFileName(sub),
                    ["pmxFiles"] = mesh,
                    ["fileCount"] = count,
                });
            }
            rows.Sort((a, b) => string.Compare((string)a["name"], (string)b["name"], StringComparison.CurrentCulture));
        }
        return JsonResp(200, new { models = rows });
    }

    private static Resp LocalMotions()
    {
        var rows = new List<object>();
        var root = EndfieldRoot();
        var dir = root != null ? Path.Combine(root, "motions") : null;
        if (dir != null && Directory.Exists(dir))
        {
            foreach (var f in Directory.GetFiles(dir, "*.vmd"))
            {
                rows.Add(new Dictionary<string, object>
                {
                    ["name"] = Path.GetFileNameWithoutExtension(f),
                    ["file"] = Path.GetFileName(f),
                    ["mtimeMs"] = (long)(File.GetLastWriteTimeUtc(f) - new DateTime(1970, 1, 1)).TotalMilliseconds,
                });
            }
        }
        return JsonResp(200, new { motions = rows });
    }

    private static Resp LocalRestPose()
    {
        var root = EndfieldRoot();
        var file = root != null ? Path.Combine(root, "motions", "rest_pose.json") : null;
        try
        {
            if (file != null && File.Exists(file))
                return Raw(200, "OK", "application/json; charset=utf-8", File.ReadAllBytes(file));
        }
        catch { }
        return Raw(200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes("{}"));
    }

    private static Resp LocalScenes()
    {
        var rows = new List<object>
        {
            new Dictionary<string, object>
            {
                ["name"] = VillageScene, ["files"] = new List<string>(),
                ["kind"] = "builtin", ["hasVegetation"] = false,
            },
        };
        var root = EndfieldRoot();
        var dir = root != null ? Path.Combine(root, "scenes") : null;
        if (dir != null && Directory.Exists(dir))
        {
            foreach (var sub in Directory.GetDirectories(dir))
            {
                var files = new List<string>();
                foreach (var f in Directory.GetFiles(sub))
                {
                    var n = Path.GetFileName(f).ToLowerInvariant();
                    if (n.EndsWith(".obj") || n.EndsWith(".pmx") || n.EndsWith(".glb") || n.EndsWith(".gltf"))
                        files.Add(Path.GetFileName(sub) + "/" + Path.GetFileName(f));
                }
                if (files.Count == 0) continue;
                files.Sort(StringComparer.Ordinal);
                var kind = files.Exists(f => f.EndsWith(".glb", StringComparison.OrdinalIgnoreCase) ||
                                             f.EndsWith(".gltf", StringComparison.OrdinalIgnoreCase)) ? "glb"
                    : files.Exists(f => f.EndsWith(".pmx", StringComparison.OrdinalIgnoreCase)) ? "pmx" : "obj";
                var row = new Dictionary<string, object>
                {
                    ["name"] = Path.GetFileName(sub),
                    ["files"] = files,
                    ["kind"] = kind,
                    ["hasVegetation"] = Directory.Exists(Path.Combine(sub, "vegetation")),
                };
                // 可选 scene.json：{"scale": 20} 覆盖 GLB 场景缩放（默认 12.5）
                try
                {
                    var confPath = Path.Combine(sub, "scene.json");
                    if (File.Exists(confPath))
                    {
                        var conf = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(confPath, Encoding.UTF8));
                        if (conf != null && conf.TryGetValue("scale", out var sv))
                        {
                            var sc = Convert.ToDouble(sv);
                            if (sc > 0) row["scale"] = sc;
                        }
                    }
                }
                catch { }
                rows.Add(row);
            }
        }
        return JsonResp(200, new { scenes = rows });
    }

    private static Resp LocalWeapons()
    {
        var weapons = new List<object>();
        var props = new List<object>();
        foreach (var baseDir in new[] { EndfieldRoot(), DataDir })
        {
            if (baseDir == null) continue;
            var wdir = Path.Combine(baseDir, "weapons");
            if (Directory.Exists(wdir))
            {
                foreach (var f in Directory.GetFiles(wdir, "*.obj"))
                    weapons.Add(new Dictionary<string, object>
                    {
                        ["name"] = Path.GetFileNameWithoutExtension(f),
                        ["file"] = Path.GetFileName(f),
                    });
            }
            var mdir = Path.Combine(baseDir, "models");
            if (Directory.Exists(mdir))
            {
                foreach (var sub in Directory.GetDirectories(mdir))
                {
                    if (IsCharacterDir(sub)) continue;
                    var objs = new List<string>();
                    foreach (var f in WalkFiles(sub))
                        if (f.EndsWith(".obj", StringComparison.OrdinalIgnoreCase)) objs.Add(f);
                    var lod0 = objs.FindAll(f => f.IndexOf("lod0", StringComparison.OrdinalIgnoreCase) >= 0);
                    foreach (var f in lod0.Count > 0 ? lod0 : objs)
                        props.Add(new Dictionary<string, object>
                        {
                            ["name"] = Path.GetFileName(sub),
                            ["file"] = f.Substring(mdir.Length + 1).Replace('\\', '/'),
                        });
                }
            }
            break; // 有本机根就不用快照（快照只是无 my_data 时的兜底）
        }
        return JsonResp(200, new { weapons, props });
    }

    private static Resp LocalF3dItems()
    {
        var proj = LoadF3dProject();
        if (proj == null)
            return JsonResp(200, new { items = new object[0], project = "", projectPath = "" });
        var items = new List<Dictionary<string, object>>();
        var i = 0;
        foreach (var kv in proj.Parts)
        {
            var part = kv.Value as Dictionary<string, object>;
            items.Add(new Dictionary<string, object>
            {
                ["id"] = (i++).ToString(),
                ["key"] = kv.Key,
                ["name"] = F3dPartName(kv.Key),
                ["hasMesh"] = part != null && part.ContainsKey("mesh"),
            });
        }
        items.Sort((a, b) => string.Compare((string)a["name"], (string)b["name"], StringComparison.CurrentCulture));
        return JsonResp(200, new Dictionary<string, object>
        {
            ["items"] = items,
            ["project"] = Path.GetFileName(proj.Path.Replace("bundled:", "").Replace('\\', '/')),
            ["projectPath"] = proj.Path,
        });
    }

    private static Resp LocalF3dItemMesh(System.Collections.Specialized.NameValueCollection query)
    {
        var key = (query["part"] ?? "").Trim();
        var proj = LoadF3dProject();
        if (proj == null) return JsonResp(500, new { message = "找不到 Feudal3D 工程" });
        Dictionary<string, object> row;
        object mesh;
        if (!proj.Parts.TryGetValue(key, out var part) ||
            (row = part as Dictionary<string, object>) == null ||
            !row.TryGetValue("mesh", out mesh))
            return JsonResp(500, new { message = "该零件没有内嵌网格" });
        // 实体定义一并返回：客户端按体重建网格才能把 body.color 带上
        return JsonResp(200, new
        {
            name = F3dPartName(key),
            mesh,
            nativeBodies = row.TryGetValue("nativeBodies", out var nb) ? nb : null,
            sheet = row.TryGetValue("sheet", out var sh) ? sh : null,
            bodyMeshes = row.TryGetValue("bodyMeshes", out var bm) ? bm : null,
        });
    }

    private static Resp LocalThumbGet(System.Collections.Specialized.NameValueCollection query)
    {
        var weapon = (query["weapon"] ?? "").Trim();
        var part = (query["part"] ?? "").Trim();
        var prop = (query["prop"] ?? "").Trim();
        var kind = weapon.Length > 0 ? "weapon" : prop.Length > 0 ? "prop" : "part";
        var id = weapon.Length > 0 ? weapon : prop.Length > 0 ? prop : part;
        if (id.Length == 0) return JsonResp(400, new { message = "缺少 part、weapon 或 prop" });
        var file = FindThumb(kind, id);
        if (file == null) return JsonResp(404, new { message = "无缩略图" });
        return Raw(200, "OK", "image/png", File.ReadAllBytes(file));
    }

    private static Dictionary<string, object> ReadBodyJson(byte[] body)
    {
        try
        {
            if (body == null || body.Length == 0) return new Dictionary<string, object>();
            return Json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(body))
                ?? new Dictionary<string, object>();
        }
        catch { return new Dictionary<string, object>(); }
    }

    private static Resp LocalThumbPost(byte[] body)
    {
        var data = ReadBodyJson(body);
        var key = data.TryGetValue("key", out var k) ? k as string ?? "" : "";
        var srcStr = data.TryGetValue("source", out var sv) ? sv as string : null;
        var source = srcStr == "weapon" ? "weapon" : srcStr == "prop" ? "prop" : "part";
        var b64 = data.TryGetValue("pngBase64", out var p) ? p as string ?? "" : "";
        var idx = b64.IndexOf(";base64,", StringComparison.Ordinal);
        if (idx >= 0) b64 = b64.Substring(idx + 8);
        if (key.Trim().Length == 0 || b64.Trim().Length == 0)
            return JsonResp(400, new { message = "缺少 key 或 pngBase64" });
        byte[] png;
        try { png = Convert.FromBase64String(b64.Trim()); }
        catch { return JsonResp(400, new { message = "缩略图不是有效 PNG" }); }
        if (png.Length < 32 || png.Length > 2_000_000 || png[0] != 0x89 || png[1] != 0x50)
            return JsonResp(400, new { message = "缩略图不是有效 PNG" });
        var root = EndfieldRoot();
        var dir = Path.Combine(root ?? Path.Combine(AppDataDir, "fallback"), "thumbs");
        try
        {
            Directory.CreateDirectory(dir);
            File.WriteAllBytes(Path.Combine(dir, ThumbFileName(source, key)), png);
        }
        catch { }
        return JsonResp(200, new { ok = true });
    }

    private static Resp LocalEnsureThumbs(byte[] body)
    {
        var data = ReadBodyJson(body);
        var need = new List<object>();
        object raw;
        if (data.TryGetValue("items", out raw) && raw is System.Collections.IList)
        {
            foreach (var item in (System.Collections.IList)raw)
            {
                var row = item as Dictionary<string, object>;
                if (row == null) continue;
                var key = row.TryGetValue("key", out var k) ? (k as string ?? "").Trim() : "";
                if (key.Length == 0) continue;
                var srcStr = row.TryGetValue("source", out var sv) ? sv as string : null;
                var source = srcStr == "weapon" ? "weapon" : srcStr == "prop" ? "prop" : "part";
                var name = row.TryGetValue("name", out var n) ? n as string ?? "" : F3dPartName(key);
                if (!HasThumb(source, key))
                    need.Add(new Dictionary<string, object> { ["key"] = key, ["name"] = name, ["source"] = source });
            }
        }
        return JsonResp(200, new { ok = true, message = "", tried = 0, needRender = need });
    }

    // ---- 文件服务：models/ weapons/ motions/ scenes/ ----

    private static Resp LocalServeFile(string rel, string baseName)
    {
        var relSafe = rel.Replace('/', '\\');
        string file;
        if (baseName == "weapons" || baseName == "models")
        {
            file = FindBundledFile(baseName + "\\" + relSafe);
        }
        else
        {
            var root = EndfieldRoot();
            file = root != null ? SafeJoin(Path.Combine(root, baseName), relSafe) : null;
            if (file != null && !File.Exists(file)) file = null;
        }
        if (file == null) return JsonResp(404, new { message = "文件不存在" });
        return Raw(200, "OK", StaticMime(file), File.ReadAllBytes(file));
    }

    // ---- /api/chat-artifact：直接读盘（与 chat-proxy 同语义），bundled: 前缀读快照 ----

    private static Resp LocalChatArtifact(System.Collections.Specialized.NameValueCollection query)
    {
        var raw = (query["path"] ?? "").Trim();
        if (raw.Length == 0) return JsonResp(400, new { error = "缺少 path" });
        string file;
        if (raw.StartsWith("bundled:", StringComparison.OrdinalIgnoreCase))
        {
            file = SafeJoin(DataDir, raw.Substring(8).Replace('\\', '/'));
        }
        else
        {
            file = NoMyData ? null : Path.GetFullPath(raw);
        }
        var probe = query["probe"] == "1";
        if (file == null || !File.Exists(file))
            return JsonResp(404, probe ? (object)new { ok = false, error = "文件不存在" } : new { error = "文件不存在" });
        if (probe)
        {
            var info = new FileInfo(file);
            return JsonResp(200, new
            {
                ok = true,
                size = info.Length,
                mtimeMs = (long)(info.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds,
            });
        }
        var name = Path.GetFileName(file);
        return Raw(200, "OK", "application/octet-stream", File.ReadAllBytes(file),
            "Content-Disposition: attachment; filename*=UTF-8''" + Uri.EscapeDataString(name));
    }

    // ---- /api/feudal3d-projects：最近项目记录 + 工程目录扫描 ----

    private static Dictionary<string, Dictionary<string, object>> F3dProjectIndex()
    {
        var byKey = new Dictionary<string, Dictionary<string, object>>(StringComparer.OrdinalIgnoreCase);
        Action<string, Action<Dictionary<string, object>>> put = (filePath, patch) =>
        {
            var norm = Path.GetFullPath(filePath);
            if (!norm.EndsWith(".f3d.json", StringComparison.OrdinalIgnoreCase)) return;
            var key = norm.ToLowerInvariant();
            Dictionary<string, object> row;
            if (!byKey.TryGetValue(key, out row))
            {
                row = new Dictionary<string, object>
                {
                    ["path"] = norm,
                    ["name"] = Path.GetFileName(norm).Replace(".f3d.json", ""),
                    ["openedAt"] = 0L,
                    ["mtimeMs"] = 0L,
                    ["size"] = 0L,
                    ["exists"] = true,
                    ["repo"] = false,
                };
                byKey[key] = row;
            }
            patch(row);
        };
        // 最近打开记录
        try
        {
            var recentFile = F3dRecentJson();
            if (File.Exists(recentFile))
            {
                var doc = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(recentFile, Encoding.UTF8));
                object list;
                if (doc != null && doc.TryGetValue("projects", out list) && list is System.Collections.IList)
                {
                    foreach (var r in (System.Collections.IList)list)
                    {
                        var row = r as Dictionary<string, object>;
                        if (row == null) continue;
                        var p = row.TryGetValue("path", out var pp) ? pp as string : null;
                        if (string.IsNullOrEmpty(p) || p.StartsWith("bundled:", StringComparison.OrdinalIgnoreCase)) continue;
                        var openedAt = row.TryGetValue("openedAt", out var o) ? Convert.ToInt64(o) : 0L;
                        put(p, row2 => row2["openedAt"] = Math.Max(Convert.ToInt64(row2["openedAt"]), openedAt));
                    }
                }
            }
        }
        catch { }
        // 工程目录（两层）
        var dirs = new List<string> { @"C:\my_data\feudal3d_projects", @"E:\my_data\feudal3d_projects" };
        var repo = RepoRoot();
        if (repo != null) dirs.Add(Path.Combine(repo, "models"));
        if (!NoMyData)
        {
            foreach (var dir in dirs)
            {
                if (!Directory.Exists(dir)) continue;
                foreach (var f in Directory.GetFiles(dir, "*.f3d.json"))
                    AddF3dFile(put, f);
                foreach (var sub in Directory.GetDirectories(dir))
                    foreach (var f in Directory.GetFiles(sub, "*.f3d.json"))
                        AddF3dFile(put, f);
            }
        }
        // exe 同目录烘的快照工程：bundled: 虚拟路径，chat-artifact 认得
        var bundledDir = Path.Combine(DataDir, "f3d");
        if (Directory.Exists(bundledDir))
        {
            foreach (var f in Directory.GetFiles(bundledDir, "*.f3d.json"))
            {
                var virtualPath = "bundled:f3d\\" + Path.GetFileName(f);
                var key = virtualPath.ToLowerInvariant();
                if (byKey.ContainsKey(key)) continue;
                var info = new FileInfo(f);
                byKey[key] = new Dictionary<string, object>
                {
                    ["path"] = virtualPath,
                    ["name"] = Path.GetFileNameWithoutExtension(Path.GetFileNameWithoutExtension(f)),
                    ["openedAt"] = 0L,
                    ["mtimeMs"] = (long)(info.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds,
                    ["size"] = info.Length,
                    ["exists"] = true,
                    ["repo"] = false,
                };
            }
        }
        return byKey;
    }

    private static void AddF3dFile(
        Action<string, Action<Dictionary<string, object>>> put, string file)
    {
        try
        {
            var info = new FileInfo(file);
            if (!info.Exists) return;
            var mtime = (long)(info.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds;
            put(file, row =>
            {
                row["mtimeMs"] = Math.Max(Convert.ToInt64(row["mtimeMs"]), mtime);
                row["size"] = info.Length;
                row["exists"] = true;
            });
        }
        catch { }
    }

    private static Resp LocalF3dProjects(string method, byte[] body)
    {
        if (method == "POST")
        {
            var data = ReadBodyJson(body);
            var p = data.TryGetValue("path", out var pp) ? pp as string : null;
            var openedAt = data.TryGetValue("openedAt", out var o)
                ? Convert.ToInt64(o) : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (!string.IsNullOrEmpty(p)) RememberF3dRecent(p, openedAt);
            return JsonResp(200, new { success = true });
        }
        var byKey = F3dProjectIndex();
        var projects = new List<Dictionary<string, object>>(byKey.Values);
        foreach (var row in projects)
        {
            var path = row["path"] as string;
            if (Convert.ToInt64(row["mtimeMs"]) == 0 &&
                !path.StartsWith("bundled:", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    var info = new FileInfo(path);
                    row["mtimeMs"] = info.Exists
                        ? (long)(info.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds : 0L;
                    row["size"] = info.Exists ? info.Length : 0L;
                    row["exists"] = info.Exists;
                }
                catch { row["exists"] = false; }
            }
        }
        projects.Sort((a, b) =>
        {
            var ao = Convert.ToInt64(a["openedAt"]);
            var bo = Convert.ToInt64(b["openedAt"]);
            if (ao != bo) return bo.CompareTo(ao);
            return Convert.ToInt64(b["mtimeMs"]).CompareTo(Convert.ToInt64(a["mtimeMs"]));
        });
        return JsonResp(200, new { success = true, recordPath = F3dRecentJson(), projects });
    }

    // ---- Feudal3D 编辑器读写（exe 内嵌装配页 iframe 用；与 feudal3d/server/feudalApi.mjs 同语义） ----

    private static void RememberF3dRecent(string p, long openedAt)
    {
        if (string.IsNullOrEmpty(p) || !p.EndsWith(".f3d.json", StringComparison.OrdinalIgnoreCase)
            || p.StartsWith("bundled:", StringComparison.OrdinalIgnoreCase) || NoMyData) return;
        try
        {
            var file = F3dRecentJson();
            var rows = new List<Dictionary<string, object>>();
            if (File.Exists(file))
            {
                var doc = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
                object list;
                if (doc != null && doc.TryGetValue("projects", out list) && list is System.Collections.IList)
                    foreach (var r in (System.Collections.IList)list)
                    {
                        var row = r as Dictionary<string, object>;
                        if (row != null) rows.Add(row);
                    }
            }
            var norm = Path.GetFullPath(p);
            rows.RemoveAll(r => string.Equals(
                r.TryGetValue("path", out var rp) ? rp as string : "", norm, StringComparison.OrdinalIgnoreCase));
            rows.Insert(0, new Dictionary<string, object> { ["path"] = norm, ["openedAt"] = openedAt });
            if (rows.Count > 40) rows.RemoveRange(40, rows.Count - 40);
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, Json.Serialize(new Dictionary<string, object> { ["projects"] = rows }), Encoding.UTF8);
        }
        catch { }
    }

    /** 服务端 FEUDAL3D_VIEW_DIR = SW_DATA_DIR ?? E:\my_data；搬走时落 AppData 覆盖目录。 */
    private static string F3dViewDir()
    {
        var dir = Environment.GetEnvironmentVariable("SW_DATA_DIR");
        if (string.IsNullOrEmpty(dir)) dir = @"E:\my_data";
        if (!NoMyData && Directory.Exists(dir.Trim())) return dir.Trim();
        if (!NoMyData && Directory.Exists(@"C:\my_data")) return @"C:\my_data";
        var fb = Path.Combine(AppDataDir, "my_data");
        Directory.CreateDirectory(fb);
        return fb;
    }

    private static bool F3dIsProjectDoc(Dictionary<string, object> doc)
    {
        return doc != null && doc.TryGetValue("format", out var f)
            && f as string == "feudal3d-assembly-2";
    }

    private static string F3dStem(object raw)
    {
        var stem = (raw as string ?? "").Trim();
        foreach (var c in Path.GetInvalidFileNameChars()) stem = stem.Replace(c, '_');
        return stem.Length > 0 ? stem : "untitled";
    }

    private static Resp LocalF3dProjectSave(byte[] body)
    {
        try
        {
            var data = ReadBodyJson(body);
            var doc = data.TryGetValue("document", out var d) ? d as Dictionary<string, object> : null;
            if (!F3dIsProjectDoc(doc)) return JsonResp(400, new { success = false, message = "不是 Feudal3D 项目" });
            var name = data.TryGetValue("name", out var n) ? n : null;
            if (name == null) doc.TryGetValue("name", out name);
            var stem = F3dStem(name);
            var dir = Path.Combine(F3dViewDir(), "feudal3d_projects");
            Directory.CreateDirectory(dir);
            var file = Path.Combine(dir, stem + ".f3d.json");
            for (var k = 2; k < 50 && File.Exists(file); k++)
                file = Path.Combine(dir, stem + "-" + k + ".f3d.json");
            var stored = new Dictionary<string, object>(doc);
            stored.Remove("thumbnail");
            stored.Remove("thumbnailFile");
            File.WriteAllText(file, Json.Serialize(stored), Encoding.UTF8);
            var thumb = data.TryGetValue("thumbnailDataUrl", out var t) ? t as string : null;
            const string prefix = "data:image/png;base64,";
            if (!string.IsNullOrEmpty(thumb) && thumb.StartsWith(prefix, StringComparison.Ordinal))
            {
                try
                {
                    File.WriteAllBytes(
                        file.Substring(0, file.Length - ".f3d.json".Length) + ".thumb.png",
                        Convert.FromBase64String(thumb.Substring(prefix.Length)));
                }
                catch { }
            }
            RememberF3dRecent(file, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            return JsonResp(200, new { success = true, path = file });
        }
        catch (Exception ex) { return JsonResp(500, new { success = false, message = ex.Message }); }
    }

    private static Resp LocalF3dProjectWrite(byte[] body)
    {
        try
        {
            var data = ReadBodyJson(body);
            var doc = data.TryGetValue("document", out var d) ? d as Dictionary<string, object> : null;
            if (!F3dIsProjectDoc(doc)) return JsonResp(400, new { success = false, message = "不是 Feudal3D 项目" });
            var p = (data.TryGetValue("path", out var pp) ? pp as string : null ?? "").Trim();
            if (p.Length == 0 || !Path.IsPathRooted(p)
                || !p.EndsWith(".f3d.json", StringComparison.OrdinalIgnoreCase))
                return JsonResp(400, new { success = false, message = "path 须为已有的 .f3d.json" });
            var file = Path.GetFullPath(p);
            if (!File.Exists(file))
                return JsonResp(404, new { success = false, message = "项目文件不存在，未新建" });
            var stored = new Dictionary<string, object>(doc);
            stored.Remove("thumbnail");
            stored.Remove("thumbnailFile");
            File.WriteAllText(file, Json.Serialize(stored), Encoding.UTF8);
            var info = new FileInfo(file);
            return JsonResp(200, new
            {
                success = true,
                path = file,
                mtimeMs = (long)(info.LastWriteTimeUtc - new DateTime(1970, 1, 1)).TotalMilliseconds,
                size = info.Length,
            });
        }
        catch (Exception ex) { return JsonResp(500, new { success = false, message = ex.Message }); }
    }

    private static string F3dDocFile(string raw)
    {
        var key = (raw ?? "").Trim();
        var ok = key.Length >= 1 && key.Length <= 80
            && key.All(c => char.IsLetterOrDigit(c) || c == '_' || c == '-');
        return Path.Combine(F3dViewDir(), ok ? "feudal3d_doc_" + key + ".json" : "feudal3d_last.json");
    }

    private static Resp LocalF3dDocument(string method, string docKey, byte[] body)
    {
        var file = F3dDocFile(docKey);
        if (method == "GET")
        {
            try
            {
                Dictionary<string, object> doc = null;
                if (File.Exists(file))
                    doc = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
                var rev = doc != null && doc.TryGetValue("rev", out var rv) ? Convert.ToInt64(rv) : 0L;
                return JsonResp(200, new { success = doc != null, document = doc, rev, path = file });
            }
            catch { return JsonResp(200, new { success = false, document = (object)null, rev = 0L }); }
        }
        // PUT：rev 乐观锁同 server casWrite（exe 单窗口，冲突只在理论里）
        try
        {
            var data = ReadBodyJson(body);
            var document = data.TryGetValue("document", out var dd) ? dd as Dictionary<string, object> : data;
            if (document == null) return JsonResp(400, new { success = false, message = "缺少 document" });
            var baseRev = data.TryGetValue("baseRev", out var br) ? (long?)Convert.ToInt64(br) : null;
            Dictionary<string, object> current = null;
            var currentRev = 0L;
            if (File.Exists(file))
            {
                try
                {
                    current = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
                    if (current != null && current.TryGetValue("rev", out var rv)) currentRev = Convert.ToInt64(rv);
                }
                catch { current = null; }
            }
            if (baseRev.HasValue && baseRev.Value != currentRev)
                return JsonResp(409, new { success = false, reason = "stale", rev = currentRev, current, document = current });
            var rev2 = currentRev + 1;
            var stored = new Dictionary<string, object>(document);
            stored.Remove("baseRev");
            stored["rev"] = rev2;
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, Json.Serialize(stored), Encoding.UTF8);
            return JsonResp(200, new { success = true, rev = rev2, path = file });
        }
        catch (Exception ex) { return JsonResp(500, new { success = false, message = ex.Message }); }
    }

    private static Resp LocalF3dAssemblyOpen(string method, byte[] body)
    {
        // exe 内只有一个 Feudal3D 窗口：GET 恒空（页面轮询弹外部打开请求用），DELETE 恒成功；
        // POST/PUT = 外部工具推快照 → 落盘（server persistAssemblyOpen 同款规则），不进 pending。
        if (method == "GET") return JsonResp(200, new { success = true, empty = true });
        if (method == "DELETE") return JsonResp(200, new { success = true });
        try
        {
            var data = ReadBodyJson(body);
            var snapshot = (data.TryGetValue("snapshot", out var sn) ? sn : data) as Dictionary<string, object>;
            if (!F3dIsProjectDoc(snapshot))
                return JsonResp(400, new { success = false, message = "缺少 format=feudal3d-assembly-2 的项目快照" });
            var requested = data.TryGetValue("path", out var rp) ? rp as string : null;
            var fromSnap = snapshot.TryGetValue("sourcePath", out var sp) ? sp as string : null;
            string file = null;
            foreach (var cand in new[] { requested, fromSnap })
            {
                if (!string.IsNullOrEmpty(cand) && Path.IsPathRooted(cand)
                    && cand.EndsWith(".f3d.json", StringComparison.OrdinalIgnoreCase))
                { file = Path.GetFullPath(cand); break; }
            }
            if (file == null)
            {
                object nm; snapshot.TryGetValue("name", out nm);
                file = Path.Combine(F3dViewDir(), "feudal3d_projects", F3dStem(nm) + ".f3d.json");
            }
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, Json.Serialize(snapshot), Encoding.UTF8);
            var requestId = data.TryGetValue("requestId", out var rid) && rid is string rs && rs.Trim().Length > 0
                ? rs.Trim() : Guid.NewGuid().ToString("N");
            return JsonResp(200, new
            {
                success = true,
                requestId,
                session = new { path = file, rev = 0L, openedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() },
            });
        }
        catch (Exception ex) { return JsonResp(500, new { success = false, message = ex.Message }); }
    }

    // ================= 考研题库（kaoyan_quiz 日文件 + folders + drafts + reviews） =================
    // 与 server/kaoyanQuizStore.mjs 同一份文件格式：<store>/YYYY-MM-DD.json、folders.json、
    // drafts/{id}.json、reviews/{id}.json。同机直接读写 C:\my_data\kaoyan_quiz（与 chat-proxy
    // 共用一份数据），搬走时 data/kaoyan_quiz 快照首启复制到 AppData 覆盖目录再读写。

    private static readonly string[] KaoyanCandidates = { @"C:\my_data\kaoyan_quiz", @"E:\my_data\kaoyan_quiz" };
    private static readonly object KaoyanLock = new object();
    private static string _kaoyanDir;
    private static readonly System.Text.RegularExpressions.Regex KaoyanIdRe =
        new(@"^[A-Za-z0-9_\-]{1,80}$", System.Text.RegularExpressions.RegexOptions.Compiled);
    private static readonly System.Text.RegularExpressions.Regex KaoyanDateRe =
        new(@"^(\d{4}-\d{2}-\d{2})\.json$", System.Text.RegularExpressions.RegexOptions.Compiled);

    private static string KaoyanStoreDir()
    {
        if (_kaoyanDir != null) return _kaoyanDir;
        lock (KaoyanLock)
        {
            if (_kaoyanDir != null) return _kaoyanDir;
            if (!NoMyData)
            {
                foreach (var d in KaoyanCandidates)
                    if (Directory.Exists(d)) { _kaoyanDir = d; return d; }
            }
            var overlay = Path.Combine(AppDataDir, "kaoyan_quiz");
            try
            {
                Directory.CreateDirectory(overlay);
                var bundled = Path.Combine(DataDir, "kaoyan_quiz");
                var seeded = Path.Combine(overlay, ".seeded");
                if (Directory.Exists(bundled) && !File.Exists(seeded))
                {
                    CopyTree(bundled, overlay);
                    File.WriteAllText(seeded, DateTime.UtcNow.ToString("o"), Encoding.UTF8);
                }
            }
            catch { }
            _kaoyanDir = overlay;
            return overlay;
        }
    }

    private static void CopyTree(string src, string dst)
    {
        Directory.CreateDirectory(dst);
        foreach (var f in Directory.GetFiles(src)) File.Copy(f, Path.Combine(dst, Path.GetFileName(f)), true);
        foreach (var d in Directory.GetDirectories(src)) CopyTree(d, Path.Combine(dst, Path.GetFileName(d)));
    }

    private static Resp LocalKaoyan(string method, string path,
        System.Collections.Specialized.NameValueCollection query, byte[] body)
    {
        // 需要 AI/GLM 的端点离线做不了：出题、批改、md 拆题、git 备份
        if (path == "/api/kaoyan/generate" || path == "/api/kaoyan/check" ||
            path == "/api/kaoyan/import-md" || path == "/api/kaoyan/sync-git")
            return JsonResp(503, new { ok = false, message = "离线模式：此功能需要工作助手后端（AI 出题/批改）" });

        var dir = KaoyanStoreDir();
        if (path == "/api/kaoyan/history" && method == "GET") return KaoyanHistory(dir, query);
        if (path == "/api/kaoyan/folders") return KaoyanFolders(dir, method, query, body);
        if (path == "/api/kaoyan/draft" && method == "GET") return KaoyanDraftGet(dir, query);
        if (path == "/api/kaoyan/draft" && (method == "PUT" || method == "POST")) return KaoyanDraftPut(dir, body);
        if (path == "/api/kaoyan/review" && method == "GET") return KaoyanReviewGet(dir, query);
        if (path == "/api/kaoyan/move" && method == "POST") return KaoyanMove(dir, body);
        if (path == "/api/kaoyan/teach-video" && method == "POST") return KaoyanVideoTask(dir, body);
        return JsonResp(404, new { ok = false, message = "exe 离线模式：此考研接口需要工作助手后端" });
    }

    private static string KaoyanTodayKey(DateTime d) => d.ToString("yyyy-MM-dd");

    private static List<Dictionary<string, object>> KaoyanDayQuestions(string dir, string file)
    {
        try
        {
            var parsed = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
            var list = new List<Dictionary<string, object>>();
            if (parsed != null && parsed.TryGetValue("questions", out var qs) && qs is System.Collections.IList)
                foreach (var q in (System.Collections.IList)qs)
                    if (q is Dictionary<string, object> row) list.Add(row);
            return list;
        }
        catch { return new List<Dictionary<string, object>>(); }
    }

    private static Resp KaoyanHistory(string dir, System.Collections.Specialized.NameValueCollection query)
    {
        var subjectParam = query["subject"] ?? "";
        var subject = subjectParam == "english" || subjectParam == "mechanical" || subjectParam == "math" ? subjectParam : null;
        var folderParam = query["folder"] ?? "";
        var folder = folderParam == "none" || KaoyanIdRe.IsMatch(folderParam) ? folderParam : null;
        var days = int.TryParse(query["days"], out var d) ? Math.Max(1, Math.Min(3650, d)) : 7;
        var limit = int.TryParse(query["limit"], out var l) ? Math.Max(1, Math.Min(5000, l)) : 100;

        var cutoff = KaoyanTodayKey(DateTime.Now.AddDays(-(days - 1)));
        var names = new List<string>();
        try
        {
            foreach (var n in Directory.GetFiles(dir, "*.json"))
            {
                var m = KaoyanDateRe.Match(Path.GetFileName(n));
                if (m.Success && string.CompareOrdinal(m.Groups[1].Value, cutoff) >= 0) names.Add(n);
            }
            names.Sort(StringComparer.Ordinal);
            names.Reverse();
        }
        catch { }

        var all = new List<Dictionary<string, object>>();
        foreach (var file in names)
        {
            var dayQs = KaoyanDayQuestions(dir, file);
            // seq 回填（与 server 一致）：老题没有 seq，按文件内顺序按科目补算
            var counters = new Dictionary<string, int>();
            foreach (var q in dayQs)
            {
                if (!q.ContainsKey("seq") &&
                    !(q.TryGetValue("source", out var s) && s as string == "import"))
                {
                    var key = q.TryGetValue("subject", out var sub) ? sub as string ?? "" : "";
                    counters.TryGetValue(key, out var c);
                    q["seq"] = c + 1;
                    counters[key] = c + 1;
                }
            }
            all.AddRange(dayQs);
        }
        if (subject != null)
            all = all.FindAll(q => q.TryGetValue("subject", out var s) && s as string == subject);
        if (folder == "none")
            all = all.FindAll(q => !q.TryGetValue("folder", out var f) || f as string == null || (f as string) == "");
        else if (folder != null)
            all = all.FindAll(q => q.TryGetValue("folder", out var f) && f as string == folder);
        all.Sort((a, b) => string.CompareOrdinal(
            b.TryGetValue("generatedAt", out var bb) ? bb as string ?? "" : "",
            a.TryGetValue("generatedAt", out var aa) ? aa as string ?? "" : ""));
        if (all.Count > limit) all = all.GetRange(0, limit);
        return JsonResp(200, new { ok = true, count = all.Count, questions = all });
    }

    private static List<Dictionary<string, object>> KaoyanReadFolders(string dir)
    {
        try
        {
            var file = Path.Combine(dir, "folders.json");
            if (!File.Exists(file)) return new List<Dictionary<string, object>>();
            var parsed = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
            var list = new List<Dictionary<string, object>>();
            if (parsed != null && parsed.TryGetValue("folders", out var fs) && fs is System.Collections.IList)
                foreach (var f in (System.Collections.IList)fs)
                    if (f is Dictionary<string, object> row) list.Add(row);
            return list;
        }
        catch { return new List<Dictionary<string, object>>(); }
    }

    private static void KaoyanWriteFolders(string dir, List<Dictionary<string, object>> folders)
    {
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "folders.json"),
            Json.Serialize(new Dictionary<string, object> { ["folders"] = folders }), Encoding.UTF8);
    }

    private static string KaoyanCleanFolderName(string name)
    {
        var clean = System.Text.RegularExpressions.Regex.Replace(name ?? "", @"[\r\n]+", " ").Trim();
        return clean.Length > 60 ? clean.Substring(0, 60) : clean;
    }

    private static List<string> KaoyanFolderDescendants(List<Dictionary<string, object>> folders, string id)
    {
        var outp = new List<string>();
        Action<string> walk = null;
        walk = pid =>
        {
            foreach (var f in folders)
            {
                var fid = f.TryGetValue("id", out var i2) ? i2 as string : null;
                var fp = f.TryGetValue("parent", out var p2) ? p2 as string : null;
                if (fp == pid && fid != null && !outp.Contains(fid))
                {
                    outp.Add(fid);
                    walk(fid);
                }
            }
        };
        walk(id);
        return outp;
    }

    private static Resp KaoyanFolders(string dir, string method,
        System.Collections.Specialized.NameValueCollection query, byte[] body)
    {
        if (method == "GET")
            return JsonResp(200, new { ok = true, folders = KaoyanReadFolders(dir) });

        if (method == "POST")
        {
            var data = ReadBodyJson(body);
            var clean = KaoyanCleanFolderName(data.TryGetValue("name", out var n) ? n as string : null);
            if (clean.Length == 0) return JsonResp(400, new { ok = false, message = "文件夹名不能为空" });
            var pid = data.TryGetValue("parent", out var p) ? p as string ?? "" : "";
            var folders = KaoyanReadFolders(dir);
            if (pid.Length > 0)
            {
                if (!KaoyanIdRe.IsMatch(pid)) return JsonResp(400, new { ok = false, message = "父文件夹 id 不合法" });
                if (!folders.Exists(f => f.TryGetValue("id", out var i2) && i2 as string == pid))
                    return JsonResp(400, new { ok = false, message = "父文件夹不存在" });
            }
            if (folders.Exists(f =>
                    f.TryGetValue("name", out var n2) && n2 as string == clean &&
                    string.Equals(f.TryGetValue("parent", out var p2) ? p2 as string ?? "" : "", pid, StringComparison.Ordinal)))
                return JsonResp(400, new { ok = false, message = $"文件夹「{clean}」已存在" });
            var folder = new Dictionary<string, object>
            {
                ["id"] = "fd_" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString("x") +
                    "_" + Guid.NewGuid().ToString("N").Substring(0, 4),
                ["name"] = clean,
                ["createdAt"] = DateTime.UtcNow.ToString("o"),
            };
            if (pid.Length > 0) folder["parent"] = pid;
            folders.Add(folder);
            KaoyanWriteFolders(dir, folders);
            return JsonResp(200, new { ok = true, folder });
        }

        if (method == "PUT")
        {
            var data = ReadBodyJson(body);
            var id = data.TryGetValue("id", out var i3) ? i3 as string ?? "" : "";
            if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "文件夹 id 不合法" });
            var clean = KaoyanCleanFolderName(data.TryGetValue("name", out var n) ? n as string : null);
            if (clean.Length == 0) return JsonResp(400, new { ok = false, message = "文件夹名不能为空" });
            var folders = KaoyanReadFolders(dir);
            var folder = folders.Find(f => f.TryGetValue("id", out var i4) && i4 as string == id);
            if (folder == null) return JsonResp(400, new { ok = false, message = "文件夹不存在" });
            var pid = folder.TryGetValue("parent", out var p3) ? p3 as string ?? "" : "";
            if (folders.Exists(f =>
                    !(f.TryGetValue("id", out var i5) && i5 as string == id) &&
                    f.TryGetValue("name", out var n3) && n3 as string == clean &&
                    string.Equals(f.TryGetValue("parent", out var p4) ? p4 as string ?? "" : "", pid, StringComparison.Ordinal)))
                return JsonResp(400, new { ok = false, message = $"文件夹「{clean}」已存在" });
            folder["name"] = clean;
            KaoyanWriteFolders(dir, folders);
            return JsonResp(200, new { ok = true, folder });
        }

        if (method == "DELETE")
        {
            var id = (query["id"] ?? "").Trim();
            if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "文件夹 id 不合法" });
            var folders = KaoyanReadFolders(dir);
            var idx = folders.FindIndex(f => f.TryGetValue("id", out var i6) && i6 as string == id);
            if (idx < 0) return JsonResp(400, new { ok = false, message = "文件夹不存在" });
            var doomed = new HashSet<string>(KaoyanFolderDescendants(folders, id)) { id };
            folders.RemoveAll(f => f.TryGetValue("id", out var i7) && i7 is string s && doomed.Contains(s));
            KaoyanWriteFolders(dir, folders);
            try
            {
                foreach (var file in Directory.GetFiles(dir, "*.json"))
                {
                    if (!KaoyanDateRe.IsMatch(Path.GetFileName(file))) continue;
                    var parsed = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
                    if (parsed == null || !parsed.TryGetValue("questions", out var qs) || qs is not System.Collections.IList) continue;
                    var changed = false;
                    foreach (var q in (System.Collections.IList)qs)
                    {
                        if (q is Dictionary<string, object> row &&
                            row.TryGetValue("folder", out var fv) && fv is string fs && doomed.Contains(fs))
                        {
                            row.Remove("folder");
                            changed = true;
                        }
                    }
                    if (changed) File.WriteAllText(file, Json.Serialize(parsed), Encoding.UTF8);
                }
            }
            catch { }
            return JsonResp(200, new { ok = true, id });
        }

        return JsonResp(405, new { ok = false, message = "method not allowed" });
    }

    private static Resp KaoyanDraftGet(string dir, System.Collections.Specialized.NameValueCollection query)
    {
        var id = (query["id"] ?? "").Trim();
        if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "草稿 id 不合法" });
        var file = SafeJoin(Path.Combine(dir, "drafts"), id + ".json");
        if (file == null || !File.Exists(file)) return JsonResp(200, new { ok = true, draft = (object)null });
        try
        {
            var draft = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
            return JsonResp(200, new { ok = true, draft });
        }
        catch (Exception ex) { return JsonResp(500, new { ok = false, message = ex.Message }); }
    }

    private static Resp KaoyanDraftPut(string dir, byte[] body)
    {
        var data = ReadBodyJson(body);
        var id = data.TryGetValue("id", out var i8) ? i8 as string ?? "" : "";
        if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "草稿 id 不合法" });
        if (!data.TryGetValue("blocks", out var blk) || blk is not System.Collections.IList)
            return JsonResp(400, new { ok = false, message = "draft.blocks 必须是数组" });
        // 与 server 同款的清洗：blocks{id,text} ≤500、strokes{id,w≤64,pts≤4000} ≤2000、
        // images{data:image src<4MB} ≤20 —— 超界静默丢弃
        var blocks = new List<Dictionary<string, object>>();
        var bi = 0;
        foreach (var b in (System.Collections.IList)blk)
        {
            if (blocks.Count >= 500) break;
            if (b is not Dictionary<string, object> row) continue;
            var bid = row.TryGetValue("id", out var v) ? v as string ?? $"b{bi}" : $"b{bi}";
            if (!KaoyanIdRe.IsMatch(bid)) continue;
            blocks.Add(new Dictionary<string, object>
            {
                ["id"] = bid,
                ["text"] = row.TryGetValue("text", out var t) ? t as string ?? "" : "",
            });
            bi++;
        }
        var strokes = new List<Dictionary<string, object>>();
        if (data.TryGetValue("strokes", out var st) && st is System.Collections.IList stList)
        {
            var si = 0;
            foreach (var s2 in stList)
            {
                if (strokes.Count >= 2000) break;
                if (s2 is not Dictionary<string, object> row) continue;
                if (!row.TryGetValue("pts", out var pts) || pts is not System.Collections.IList ptsList) continue;
                var pts2 = new List<List<int>>();
                foreach (var p in ptsList)
                {
                    if (pts2.Count >= 4000) break;
                    if (p is System.Collections.IList pv && pv.Count >= 2 &&
                        double.TryParse(Convert.ToString(pv[0]), out var x) && double.TryParse(Convert.ToString(pv[1]), out var y))
                        pts2.Add(new List<int> { (int)Math.Round(x), (int)Math.Round(y) });
                }
                if (pts2.Count < 2) continue;
                var w = row.TryGetValue("w", out var wv) && double.TryParse(Convert.ToString(wv), out var wd) && wd > 0
                    ? Math.Min(64, wd) : 2.5;
                strokes.Add(new Dictionary<string, object>
                {
                    ["id"] = row.TryGetValue("id", out var sv) ? sv as string ?? $"s{si}" : $"s{si}",
                    ["w"] = w,
                    ["pts"] = pts2,
                });
                si++;
            }
        }
        var images = new List<Dictionary<string, object>>();
        if (data.TryGetValue("images", out var im) && im is System.Collections.IList imList)
        {
            var ii = 0;
            foreach (var im0 in imList)
            {
                if (images.Count >= 20) break;
                if (im0 is not Dictionary<string, object> row) continue;
                var src = row.TryGetValue("src", out var sv) ? sv as string : null;
                if (src == null || !src.StartsWith("data:image/", StringComparison.Ordinal) || src.Length >= 4_000_000)
                    continue;
                var w2 = row.TryGetValue("w", out var wv) && double.TryParse(Convert.ToString(wv), out var wd) ? wd : 0;
                var h2 = row.TryGetValue("h", out var hv) && double.TryParse(Convert.ToString(hv), out var hd) ? hd : 0;
                if (w2 <= 10 || h2 <= 10) continue;
                var row2 = new Dictionary<string, object>
                {
                    ["id"] = (row.TryGetValue("id", out var iv) ? iv as string ?? $"img{ii}" : $"img{ii}").Substring(0, Math.Min(80, (row.TryGetValue("id", out var iv2) ? iv2 as string ?? $"img{ii}" : $"img{ii}").Length)),
                    ["src"] = src,
                    ["x"] = row.TryGetValue("x", out var xv) && double.TryParse(Convert.ToString(xv), out var xd) ? xd : 0,
                    ["y"] = row.TryGetValue("y", out var yv) && double.TryParse(Convert.ToString(yv), out var yd) ? yd : 0,
                    ["w"] = w2,
                    ["h"] = h2,
                };
                if (row.TryGetValue("kind", out var kv) && kv as string == "question") row2["kind"] = "question";
                images.Add(row2);
                ii++;
            }
        }
        var subject = data.TryGetValue("subject", out var su) ? su as string : null;
        var clean = new Dictionary<string, object>
        {
            ["id"] = id,
            ["subject"] = subject == "math" || subject == "english" || subject == "mechanical" ? subject : null,
            ["blocks"] = blocks,
            ["strokes"] = strokes,
            ["images"] = images,
            ["updatedAt"] = DateTime.UtcNow.ToString("o"),
        };
        var file = SafeJoin(Path.Combine(dir, "drafts"), id + ".json");
        if (file == null) return JsonResp(400, new { ok = false, message = "草稿 id 不合法" });
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, Json.Serialize(clean), Encoding.UTF8);
            return JsonResp(200, new { ok = true, updatedAt = clean["updatedAt"] });
        }
        catch (Exception ex) { return JsonResp(500, new { ok = false, message = ex.Message }); }
    }

    private static Resp KaoyanReviewGet(string dir, System.Collections.Specialized.NameValueCollection query)
    {
        var id = (query["id"] ?? "").Trim();
        if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "批改缓存 id 不合法" });
        var file = SafeJoin(Path.Combine(dir, "reviews"), id + ".json");
        if (file == null || !File.Exists(file))
            return JsonResp(200, new { ok = true, review = (object)null, model = "", checkedAt = "" });
        try
        {
            var rec = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8));
            return JsonResp(200, new
            {
                ok = true,
                review = rec != null && rec.TryGetValue("review", out var r) ? r : null,
                model = rec != null && rec.TryGetValue("model", out var m) ? m as string ?? "" : "",
                checkedAt = rec != null && rec.TryGetValue("checkedAt", out var c) ? c as string ?? "" : "",
            });
        }
        catch (Exception ex) { return JsonResp(500, new { ok = false, message = ex.Message }); }
    }

    private static Resp KaoyanMove(string dir, byte[] body)
    {
        var data = ReadBodyJson(body);
        var id = data.TryGetValue("id", out var i9) ? i9 as string ?? "" : "";
        var folderId = data.TryGetValue("folder", out var f9) ? f9 as string ?? "" : "";
        if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "题目 id 不合法" });
        if (folderId.Length > 0 && !KaoyanIdRe.IsMatch(folderId))
            return JsonResp(400, new { ok = false, message = "文件夹 id 不合法" });
        if (folderId.Length > 0 && !KaoyanReadFolders(dir).Exists(f => f.TryGetValue("id", out var i0) && i0 as string == folderId))
            return JsonResp(400, new { ok = false, message = "目标文件夹不存在" });
        List<string> names;
        try
        {
            names = Directory.GetFiles(dir, "*.json")
                .Where(f => KaoyanDateRe.IsMatch(Path.GetFileName(f)))
                .OrderByDescending(f => f, StringComparer.Ordinal).ToList();
        }
        catch { return JsonResp(400, new { ok = false, message = "题目目录不可读" }); }
        foreach (var file in names)
        {
            Dictionary<string, object> parsed;
            try { parsed = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file, Encoding.UTF8)); }
            catch { continue; }
            if (parsed == null || !parsed.TryGetValue("questions", out var qs) || qs is not System.Collections.IList) continue;
            Dictionary<string, object> target = null;
            foreach (var q in (System.Collections.IList)qs)
                if (q is Dictionary<string, object> row && row.TryGetValue("id", out var qv) && qv as string == id)
                { target = row; break; }
            if (target == null) continue;
            if (folderId.Length > 0) target["folder"] = folderId;
            else target.Remove("folder");
            File.WriteAllText(file, Json.Serialize(parsed), Encoding.UTF8);
            return JsonResp(200, new { ok = true, id, folder = folderId, date = Path.GetFileNameWithoutExtension(file) });
        }
        return JsonResp(400, new { ok = false, message = "找不到这道题" });
    }

    private static string KaoyanTrunc(Dictionary<string, object> data, string key, int max)
    {
        var v = data.TryGetValue(key, out var o) ? o as string : null;
        return v == null ? null : (v.Length > max ? v.Substring(0, max) : v);
    }

    private static Resp KaoyanVideoTask(string dir, byte[] body)
    {
        var data = ReadBodyJson(body);
        var id = data.TryGetValue("id", out var i1) ? i1 as string ?? "" : "";
        if (!KaoyanIdRe.IsMatch(id)) return JsonResp(400, new { ok = false, message = "视频任务 id 不合法" });
        var stem = KaoyanTrunc(data, "stem", 20_000) ?? "";
        if (stem.Trim().Length == 0) return JsonResp(400, new { ok = false, message = "题面为空" });
        var createdAt = DateTime.UtcNow.ToString("o");
        var taskId = id + "-" + createdAt.Replace(":", "-").Replace(".", "-");
        try
        {
            var dir2 = Path.Combine(dir, "video-tasks");
            Directory.CreateDirectory(dir2);
            File.WriteAllText(Path.Combine(dir2, taskId + ".json"), Json.Serialize(new Dictionary<string, object>
            {
                ["id"] = id,
                ["subject"] = KaoyanTrunc(data, "subject", 60),
                ["stem"] = stem,
                ["choices"] = data.TryGetValue("choices", out var ch) ? ch : null,
                ["answer"] = KaoyanTrunc(data, "answer", 20_000),
                ["analysis"] = KaoyanTrunc(data, "analysis", 40_000),
                ["status"] = "dispatched",
                ["createdAt"] = createdAt,
            }), Encoding.UTF8);
            return JsonResp(200, new { ok = true, taskId, createdAt });
        }
        catch (Exception ex) { return JsonResp(500, new { ok = false, message = ex.Message }); }
    }

    /** exe 在仓库 dist-* 目录里时推出 ts-assistant 根；搬走靠 TS_ASSISTANT_DIR 指。 */
    private static string RepoRoot()
    {
        var env = Environment.GetEnvironmentVariable("TS_ASSISTANT_DIR");
        if (!string.IsNullOrEmpty(env) && File.Exists(Path.Combine(env, "server", "chat-proxy.mjs")))
            return env;
        var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".."));
        return File.Exists(Path.Combine(root, "server", "chat-proxy.mjs")) ? root : null;
    }

    // ================= chat-proxy 拉起 =================

    private static bool ApiUp()
    {
        try
        {
            using (var client = new TcpClient())
            {
                var task = client.ConnectAsync(ApiHost, ApiPort);
                return task.Wait(400) && client.Connected;
            }
        }
        catch { return false; }
    }

    private static void EnsureApiUp()
    {
        Log("ensure: probe");
        if (ApiUp()) { _apiAlive = true; return; }
        var root = RepoRoot();
        Log("ensure: repo=" + (root ?? "null"));
        if (root != null)
        {
            try
            {
                Directory.CreateDirectory(Path.Combine(root, ".local"));
                Log("ensure: spawn");
                Process.Start(new ProcessStartInfo
                {
                    FileName = "cmd.exe",
                    Arguments = "/c node server\\chat-proxy.mjs > .local\\fw-exe-api.log 2>&1",
                    WorkingDirectory = root,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                });
                Log("ensure: wait loop");
                for (var i = 0; i < 40 && !ApiUp(); i++) Thread.Sleep(150);
            }
            catch { /* 起不来就走本地兜底 */ }
        }
        Log("ensure: final probe");
        _apiAlive = ApiUp();
        _lastProbeTicks = DateTime.UtcNow.Ticks;
    }
}
