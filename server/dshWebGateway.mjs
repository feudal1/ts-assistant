// DeepSeek Harness Web 常驻入口（开机自启用，2026-12-14 用户要求）。
//
// 为什么不直接 `dsh web --host 192.168.1.230`：
//   - dsh 的启动 token / 会话 cookie 每个进程随机生成，重启就 401，
//     手机书签 http://192.168.1.230:3080/ 每次开机都要换新链接；
//   - dsh 拒绝绑 0.0.0.0（防止把 RCE 暴露到全网）。
// 所以真正的 dsh 只绑回环 3081，本进程在 0.0.0.0:3080 做一层反代：
//   - 没 cookie 访问 / 时 302 到本次进程的 token 链接，浏览器换到 cookie 自动登录；
//   - cookie 过期（dsh 重启会换 secret）时把 401 同样换成 token 跳转；
//   - /api 的 Host/Origin 原样转发，dsh 用 --trusted-host 认本机各网卡地址；
//   - WebSocket（/api/remote.mux）按原始握手透传。
// 代价：同网段任何人都能操作这个 AI（用户 2026-12-14 明确选择免 token 直开）。
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** 对外入口（本机 + 局域网 + Tailscale）。 */
const PUBLIC_PORT = 3080;
/** 真正的 dsh web，只绑 127.0.0.1。 */
const DSH_PORT = 3081;
const UPSTREAM = { host: "127.0.0.1", port: DSH_PORT };
const WORKSPACE = path.join(os.homedir(), "Documents", "Default Project", "deepseek-harness");
const DSH_LOG = path.join(WORKSPACE, "dsh-web.log");
const LOCAL_DIR = path.join(REPO_ROOT, ".local");
const GATEWAY_LOG = path.join(LOCAL_DIR, "dsh-web-gateway.log");
const READY_TIMEOUT_MS = 60_000;
const TOKEN_TAIL_BYTES = 65_536;

mkdirSync(WORKSPACE, { recursive: true });
mkdirSync(LOCAL_DIR, { recursive: true });

let shuttingDown = false;

function log(message) {
  try {
    appendFileSync(GATEWAY_LOG, `[${new Date().toISOString()}] ${message}\n`, "utf8");
  } catch {
    /* 日志失败不影响服务 */
  }
}

/** 本机所有可给局域网 / Tailscale 用的 IPv4（排除回环与 169.254 链路本地）。 */
function lanHosts() {
  const hosts = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (!entry || entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("169.254.")) continue;
      if (!hosts.includes(entry.address)) hosts.push(entry.address);
    }
  }
  return hosts;
}

/**
 * dsh 广播 / 打印 / DSH_WEB_URL 用的地址（`--public-url`）。
 * 手机/平板是经局域网访问的，不能广播 127.0.0.1（那会指到访客设备自己）；
 * 优先 RFC1918 局域网网卡，没有才退 Tailscale 等其它地址；DSH_PUBLIC_HOST 可覆盖。
 * 该地址只影响广播与打印，信任判定仍由 --trusted-host 负责。
 */
function advertisedHost(hosts) {
  const forced = String(process.env.DSH_PUBLIC_HOST || "").trim();
  if (forced) return forced;
  const privateLan = hosts.find((h) => /^(?:192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(h));
  return privateLan || hosts[0] || "127.0.0.1";
}

/** dsh 是本仓库依赖；旧机器上残留的全局安装只作兜底。 */
function dshBinPath() {
  const local = path.join(REPO_ROOT, "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
  if (existsSync(local)) return local;
  const appData = process.env.APPDATA || "";
  return path.join(appData, "npm", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
}

function listenerPids(port) {
  const out = spawnSync("netstat", ["-ano"], { encoding: "utf8", windowsHide: true }).stdout || "";
  const pids = new Set();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/);
    if (m && Number(m[1]) === port) pids.add(Number(m[2]));
  }
  return pids;
}

function killListeners(port) {
  for (const pid of listenerPids(port)) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
  }
}

/** 从 dsh 日志尾部取本次进程的 token（日志行形如 `dsh web: http://...?token=...`）。 */
let tokenCache = { mtime: 0, size: 0, token: "" };
function currentToken() {
  let stat;
  try {
    stat = statSync(DSH_LOG);
  } catch {
    return "";
  }
  if (stat.mtimeMs === tokenCache.mtime && stat.size === tokenCache.size) return tokenCache.token;
  let text = "";
  try {
    const fd = openSync(DSH_LOG, "r");
    try {
      const length = Math.min(stat.size, TOKEN_TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, stat.size - length);
      text = buffer.toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
  const matches = [...text.matchAll(/dsh web: (https?:\/\/\S+)/g)];
  const url = matches.at(-1)?.[1];
  let token = "";
  if (url) {
    try {
      token = new URL(url).searchParams.get("token") || "";
    } catch {
      token = "";
    }
  }
  tokenCache = { mtime: stat.mtimeMs, size: stat.size, token };
  return token;
}

/** dsh 自己认不认这个 Host 都无所谓，这里只判断回环 3081 有没有在响应。 */
function probeDsh() {
  return new Promise((resolve) => {
    const req = http.get(
      { ...UPSTREAM, path: "/", timeout: 1500, headers: { host: `127.0.0.1:${PUBLIC_PORT}` } },
      (res) => {
        res.resume();
        resolve(true);
      },
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function waitForDsh() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  return new Promise((resolve) => {
    const tick = async () => {
      if (shuttingDown) return resolve(false);
      if (await probeDsh()) return resolve(true);
      if (Date.now() >= deadline) return resolve(false);
      setTimeout(tick, 500);
    };
    void tick();
  });
}

let dshChild = null;

function startDsh() {
  const bin = dshBinPath();
  if (!existsSync(bin)) {
    log(`未找到 dsh：${bin}（先在仓库 npm install）`);
    return false;
  }
  const hosts = lanHosts();
  const publicHost = advertisedHost(hosts);
  const publicUrl = `http://${publicHost}:${PUBLIC_PORT}/`;
  if (!hosts.includes(publicHost)) hosts.push(publicHost);
  const adminHosts = hosts.map((host) => `${host}:${PUBLIC_PORT}`);
  const args = [
    bin,
    "web",
    "--host",
    "127.0.0.1",
    "--port",
    String(DSH_PORT),
    "--public-url",
    publicUrl,
  ];
  for (const host of hosts) args.push("--trusted-host", `${host}:${PUBLIC_PORT}`);
  args.push("--no-open");
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  try {
    appendFileSync(DSH_LOG, `\n===== ${stamp} 启动 dsh web（反代入口 ${PUBLIC_PORT}） =====\n`, "utf8");
  } catch {
    /* ignore */
  }
  const outFd = openSync(DSH_LOG, "a");
  try {
    dshChild = spawn(process.execPath, args, {
      cwd: WORKSPACE,
      windowsHide: true,
      stdio: ["ignore", outFd, outFd],
      env: {
        ...process.env,
        // 小鲸鱼挂件的写接口默认只认回环 Host；把网关信任的局域网入口也放进来，
        // 从 192.168.x:3080 打开页面才能保存模型/设置。暴露面与 --trusted-host 一致。
        DSHW_ADMIN_HOSTS: process.env.DSHW_ADMIN_HOSTS || adminHosts.join(","),
        DSHW_TRUSTED_HOSTS: process.env.DSHW_TRUSTED_HOSTS || adminHosts.join(","),
      },
    });
    dshChild.on("error", (err) => log(`dsh 进程错误：${err instanceof Error ? err.message : String(err)}`));
    dshChild.on("exit", (code) => {
      dshChild = null;
      if (shuttingDown) return;
      log(`dsh 退出（code=${code}），3 秒后重启`);
      setTimeout(() => {
        if (shuttingDown) return;
        killListeners(DSH_PORT);
        startDsh();
      }, 3000);
    });
    log(`dsh 已启动 pid=${dshChild.pid}，trusted-host=${hosts.join(",") || "（无局域网地址）"}，public-url=${publicUrl}`);
    return true;
  } catch (err) {
    log(`dsh 启动失败：${err instanceof Error ? err.message : String(err)}`);
    return false;
  } finally {
    // 子进程已继承 fd，父进程关掉自己的句柄。
    try {
      closeSync(outFd);
    } catch {
      /* ignore */
    }
  }
}

/** 导航请求才跟随 token 跳转；API 的 401 原样交给前端。 */
function isHtmlNavigation(req) {
  return req.method === "GET" && String(req.headers.accept || "").includes("text/html");
}

function redirectToToken(res) {
  const token = currentToken();
  if (!token) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("DeepSeek Harness 正在启动，请刷新重试。");
    return;
  }
  res.writeHead(302, { location: `/?token=${encodeURIComponent(token)}`, "cache-control": "no-store" });
  res.end();
}

const server = http.createServer((req, res) => {
  const host = req.headers.host || `127.0.0.1:${PUBLIC_PORT}`;
  const url = new URL(req.url || "/", `http://${host}`);
  const hasCookie = /(?:^|;\s*)dsh-auth-/.test(req.headers.cookie || "");
  const isRootTokenRequest = req.method === "GET" && url.pathname === "/" && url.searchParams.has("token");
  // 第一次（或 cookie 失效后）进站：先去换本次进程的 token，再回 cookie 会话。
  if (req.method === "GET" && url.pathname === "/" && !url.searchParams.has("token") && !hasCookie) {
    redirectToToken(res);
    return;
  }
  const upstream = http.request(
    { ...UPSTREAM, method: req.method, path: req.url, headers: req.headers },
    (up) => {
      // cookie 是上一进程的 → dsh 回 401；导航请求换成 token 跳转。
      if (up.statusCode === 401 && isHtmlNavigation(req)) {
        up.resume();
        if (isRootTokenRequest) {
          // token 本身也失效（dsh 刚重启换了新 token）——别重定向成死循环，给个能自己刷新的提示页。
          res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
          res.end(
            '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>DeepSeek Harness</title></head><body style="font-family:system-ui;padding:24px"><p>登录链接已过期（DeepSeek Harness 刚重启）。</p><p><a href="/">点这里重新进入</a></p><script>setTimeout(function(){location.replace("/");},1500)</script></body></html>',
          );
          return;
        }
        redirectToToken(res);
        return;
      }
      // 从外站（如 https://feudal.ifree.page/ 的按钮）点进来时，「token → cookie」的 303 属于
      // 跨站导航，dsh 的 SameSite=Strict cookie 不会被紧跟着的 "/" 请求带上 → 302/303 死循环
      // （浏览器报 ERR_TOO_MANY_REDIRECTS）。这里把这次 303 改成同源小页（带着 Set-Cookie 返回），
      // 再由页面自己 location.replace("/")：这次跳转是同站发起的，cookie 正常带上。
      if (isRootTokenRequest && up.statusCode === 303) {
        const setCookie = up.headers["set-cookie"];
        up.resume();
        const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" };
        if (setCookie) headers["set-cookie"] = setCookie;
        res.writeHead(200, headers);
        res.end(
          '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/"><title>DeepSeek Harness</title></head><body><script>location.replace("/")</script><noscript><a href="/">打开 DeepSeek Harness</a></noscript></body></html>',
        );
        return;
      }
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", (err) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end(`DeepSeek Harness 反代错误：${err.message}`);
  });
  req.pipe(upstream);
});

server.on("upgrade", (req, socket, head) => {
  const upstream = net.connect(UPSTREAM.port, UPSTREAM.host, () => {
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n`);
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const one of value) upstream.write(`${key}: ${one}\r\n`);
      else upstream.write(`${key}: ${value}\r\n`);
    }
    upstream.write("\r\n");
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    log(`端口 ${PUBLIC_PORT} 已被占用，反代不重复启动（可能已在运行）`);
    process.exit(0);
  }
  log(`反代监听失败：${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    shuttingDown = true;
    process.exit(0);
  });
}

async function main() {
  await new Promise((resolve) => {
    server.listen(PUBLIC_PORT, "0.0.0.0", () => {
      log(`反代已监听 0.0.0.0:${PUBLIC_PORT} → 127.0.0.1:${DSH_PORT}`);
      resolve();
    });
  });
  // 3081 上残留的旧 dsh 会沿用旧 trusted-host，先清掉再起新的。
  if (listenerPids(DSH_PORT).size > 0) {
    log(`清掉 ${DSH_PORT} 上的旧 dsh 监听`);
    killListeners(DSH_PORT);
  }
  if (!startDsh()) return;
  const ready = await waitForDsh();
  log(
    ready
      ? `dsh 就绪，入口 http://${advertisedHost(lanHosts())}:${PUBLIC_PORT}/`
      : `dsh ${READY_TIMEOUT_MS / 1000} 秒内未就绪`,
  );
}

void main();
