// FeudalWorld 独立 exe：WinForms 壳 + WebView2 跑完整 ts-assistant web 应用（Endfield 页签）。
// 整站请求（https://feudal.world/*）全走 WebResourceRequested：
//   非 /api → 壳从同目录 game/（dist-web 构建产物）读文件；
//   /api/* → chat-proxy(8787) 活着就原样转发，没起就从仓库 server/ 拉起；
//            不可用时壳本地兜底：同机直读 my_data，搬走读同目录 data/ 快照
//           （f3d 工程零件、武器/道具网格、缩略图，build-feudalworld-exe.mjs 烘焙）。
// 注意：不用 SetVirtualHostNameToFolderMapping——映射域名会优先按文件解析，
// /api/* 落到 game/api/ 查无此文件直接 ERR_FILE_NOT_FOUND，拦截事件根本不触发。
// WebView2 对象（Request/Response/Environment）全部 UI 线程限定：
// 事件线程抓齐请求要素 → 线程池算 Resp → BeginInvoke 回 UI 线程交回。
// 环境变量：FW_API_PORT 改代理端口；FW_NO_MYDATA=1 只用 data/ 快照；
//           FW_TRACE=1 写 host-trace.log；FW_DEBUG_PORT=9223 开 CDP 调试口。
// 编译由 scripts/build-feudalworld-exe.mjs 驱动（Roslyn csc + NuGet WebView2 程序集）。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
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
    private const string BuiltinModel = "builtin:riverbend-traveler";

    private static readonly int ApiPort =
        int.TryParse(Environment.GetEnvironmentVariable("FW_API_PORT"), out var p) ? p : 8787;
    private static readonly bool NoMyData =
        string.Equals(Environment.GetEnvironmentVariable("FW_NO_MYDATA"), "1", StringComparison.Ordinal);
    private static readonly string GameDir = Path.Combine(AppContext.BaseDirectory, "game");
    private static readonly string DataDir = Path.Combine(AppContext.BaseDirectory, "data");
    private static readonly string AppDataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FeudalWorld");

    private static readonly bool Trace =
        string.Equals(Environment.GetEnvironmentVariable("FW_TRACE"), "1", StringComparison.Ordinal);
    private static Form _ui;                    // 回 UI 线程用
    private static CoreWebView2Environment _env; // 抓一次存这，后台线程不能碰 core.Environment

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
        _ui = form;
        var webView = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(webView);
        Log("main start");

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
            return JsonResp(404, new { message = "not found: " + path });
        return Raw(200, "OK", StaticMime(file), File.ReadAllBytes(file));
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
            if (path == "/api/endfield/companion" && method == "POST")
                return JsonResp(503, new { ok = false, message = "离线模式：小伴需要工作助手后端" });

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
            var put = ReadBodyJson(body);
            var doc = ReadViewDoc();
            if (put.ContainsKey("model")) doc["model"] = put["model"] as string ?? "";
            if (put.ContainsKey("scene")) doc["scene"] = put["scene"] as string ?? "";
            doc["updatedAt"] = DateTime.UtcNow.ToString("o");
            var root = EndfieldRoot();
            var file = root != null
                ? Path.Combine(root, "view.json")
                : Path.Combine(AppDataDir, "view.json");
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                File.WriteAllText(file, Json.Serialize(new Dictionary<string, object>
                {
                    ["model"] = doc.TryGetValue("model", out var m) ? m : "",
                    ["scene"] = doc.TryGetValue("scene", out var s) ? s : "",
                    ["updatedAt"] = doc["updatedAt"],
                }), Encoding.UTF8);
            }
            catch { }
            return JsonResp(200, doc);
        }
        var cur = ReadViewDoc();
        var model = cur.TryGetValue("model", out var mm) ? mm as string ?? "" : "";
        var scene = cur.TryGetValue("scene", out var ss) ? ss as string ?? "" : "";
        var updatedAt = cur.TryGetValue("updatedAt", out var uu) ? uu as string ?? "" : "";
        // 与服务端一致：模型文件不在本地就回落内置旅人，场景目录不在就回落河湾小镇
        if (model != "" && model != BuiltinModel && !ModelFileExists(model)) model = "";
        if (scene != "" && scene != VillageScene && !SceneDirExists(scene)) scene = "";
        return JsonResp(200, new { model, scene, updatedAt });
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
                rows.Add(new Dictionary<string, object>
                {
                    ["name"] = Path.GetFileName(sub),
                    ["files"] = files,
                    ["kind"] = kind,
                    ["hasVegetation"] = Directory.Exists(Path.Combine(sub, "vegetation")),
                });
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
        return JsonResp(200, new { name = F3dPartName(key), mesh });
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
            if (!string.IsNullOrEmpty(p) && p.EndsWith(".f3d.json", StringComparison.OrdinalIgnoreCase)
                && !p.StartsWith("bundled:", StringComparison.OrdinalIgnoreCase) && !NoMyData)
            {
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
