/**
 * 懒石网（lazystones.com）参考面板用的同源反向代理。
 *
 * 懒石网返回 `X-Frame-Options: SAMEORIGIN`，浏览器不允许直接 iframe 嵌入。
 * 这里在 Vite（dev / preview，公网隧道也走 dev server）上挂 `/lazystones-proxy/<www|m>/...`，
 * 服务端转发到 https://<www|m>.lazystones.com，去掉 XFO/CSP，并把页面里的站内链接、
 * Location、Set-Cookie、XHR/fetch 改写回代理前缀，Feudal3D 右侧面板就能同源 iframe 打开。
 *
 * - www：固定发桌面 UA（否则手机 UA 会被 302 到 m 站）
 * - m：固定发手机 UA（否则桌面 UA 会被 302 回 www）
 * 仅用于个人建模参考浏览；静态资源（html.lazystones.com 图片/CSS/JS）仍由浏览器直连。
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";

export const LAZYSTONES_PROXY_PREFIX = "/lazystones-proxy";

const SITES = {
  www: {
    origin: "https://www.lazystones.com",
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  },
  m: {
    origin: "https://m.lazystones.com",
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  },
} as const;
type SiteKey = keyof typeof SITES;

const FORWARD_REQ_HEADERS = [
  "accept",
  "accept-language",
  "content-type",
  "cookie",
  "x-requested-with",
  "token",
  "range",
];

const DROP_RES_HEADERS = new Set([
  "x-frame-options",
  "content-security-policy",
  "content-security-policy-report-only",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "strict-transport-security",
  "set-cookie",
  "location",
  "alt-svc",
]);

/** 绝对 lazystones 链接 → 代理路径；其它原样返回 */
function mapAbsolute(url: string): string | null {
  const m = /^(?:https?:)?\/\/(www|m)\.lazystones\.com(\/[^\s]*)?$/i.exec(url);
  if (!m) return null;
  return `${LAZYSTONES_PROXY_PREFIX}/${m[1].toLowerCase()}${m[2] || "/"}`;
}

function mapLocation(loc: string, site: SiteKey): string {
  const abs = mapAbsolute(loc);
  if (abs) return abs;
  if (loc.startsWith("/") && !loc.startsWith("//")) return `${LAZYSTONES_PROXY_PREFIX}/${site}${loc}`;
  return loc;
}

function rewriteSetCookie(raw: string, site: SiteKey): string {
  return raw
    .split(";")
    .map((p) => p.trim())
    .filter((p) => !/^(domain|secure|samesite)\b/i.test(p))
    .map((p) => (/^path=/i.test(p) ? `Path=${LAZYSTONES_PROXY_PREFIX}/${site}/` : p))
    .join("; ");
}

/** 注入到被代理页面 <head> 最前：把站内 XHR / fetch / window.open / 链接点击改写到代理前缀 */
function injectedScript(site: SiteKey): string {
  return `<script>(function(){var P=${JSON.stringify(LAZYSTONES_PROXY_PREFIX)},S=${JSON.stringify(site)};
function fix(u){if(typeof u!=="string")return u;var m=/^(?:https?:)?\\/\\/(www|m)\\.lazystones\\.com(\\/.*)?$/i.exec(u);if(m)return P+"/"+m[1].toLowerCase()+(m[2]||"/");
if(u.charAt(0)==="/"&&u.charAt(1)!=="/"&&u.indexOf(P+"/")!==0)return P+"/"+S+u;return u;}
try{var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(){if(arguments.length>1)arguments[1]=fix(String(arguments[1]));return xo.apply(this,arguments);};}catch(e){}
try{if(window.fetch){var fo=window.fetch;window.fetch=function(i,o){if(typeof i==="string")i=fix(i);return fo.call(this,i,o);};}}catch(e){}
try{var wo=window.open;window.open=function(u,t,f){u=fix(u);if(typeof u==="string"&&u.indexOf(P+"/")===0){location.href=u;return window;}return wo.call(window,u,t,f);};}catch(e){}
function onLink(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href")||"";var f=fix(h);if(f!==h)a.setAttribute("href",f);if(f.indexOf(P+"/")===0&&a.target&&a.target!=="_self")a.removeAttribute("target");}
document.addEventListener("click",onLink,true);document.addEventListener("auxclick",onLink,true);
})();</script>`;
}

function rewriteHtml(html: string, site: SiteKey): string {
  let out = html
    // 绝对站内链接
    .replace(/\b(href|src|action)\s*=\s*(["'])((?:https?:)?\/\/(?:www|m)\.lazystones\.com(?:\/[^"']*)?)\2/gi, (all, attr, q, url) => {
      const mapped = mapAbsolute(url);
      return mapped ? `${attr}=${q}${mapped}${q}` : all;
    })
    // 根相对链接（跳过上一步已改写的代理路径）
    .replace(/\b(href|src|action)\s*=\s*(["'])\/(?!\/|lazystones-proxy\/)/gi, (_all, attr, q) => `${attr}=${q}${LAZYSTONES_PROXY_PREFIX}/${site}/`);
  const inject = injectedScript(site);
  out = /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (h) => `${h}\n${inject}`) : inject + out;
  return out;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function handleProxy(req: IncomingMessage, res: ServerResponse, site: SiteKey, rest: string): Promise<void> {
  const target = SITES[site].origin + (rest || "/");
  const headers: Record<string, string> = { "user-agent": SITES[site].ua, "accept-encoding": "gzip, deflate, br" };
  for (const h of FORWARD_REQ_HEADERS) {
    const v = req.headers[h];
    if (typeof v === "string" && v) headers[h] = v;
  }
  // undici 默认 accept-language 是 "*"，懒石网 PHP 解析它直接 500；没给或给 * 时固定中文
  if (!headers["accept-language"] || headers["accept-language"].trim() === "*") headers["accept-language"] = "zh-CN,zh;q=0.9,en;q=0.6";
  if (!headers.accept) headers.accept = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
  headers.referer = SITES[site].origin + "/";
  const method = (req.method || "GET").toUpperCase();
  const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
  if (method !== "GET" && method !== "HEAD") headers.origin = SITES[site].origin;

  const upstream = await fetch(target, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(30_000) });

  res.statusCode = upstream.status;
  upstream.headers.forEach((value, key) => {
    if (!DROP_RES_HEADERS.has(key.toLowerCase())) res.setHeader(key, value);
  });
  const loc = upstream.headers.get("location");
  if (loc) res.setHeader("Location", mapLocation(loc, site));
  const cookies = typeof upstream.headers.getSetCookie === "function" ? upstream.headers.getSetCookie() : [];
  if (cookies.length) res.setHeader("Set-Cookie", cookies.map((c) => rewriteSetCookie(c, site)));
  res.setHeader("X-Lazystones-Proxy", site);

  if (method === "HEAD" || upstream.status === 204 || upstream.status === 304) {
    res.end();
    return;
  }
  const ctype = upstream.headers.get("content-type") || "";
  const buf = Buffer.from(await upstream.arrayBuffer());
  if (/text\/html/i.test(ctype)) {
    const html = rewriteHtml(buf.toString("utf8"), site);
    res.setHeader("Cache-Control", "no-store");
    res.end(Buffer.from(html, "utf8"));
    return;
  }
  res.end(buf);
}

/**
 * 被代理页里 JS 直接 `location.href = "/detail/..."` 这类改写不到的跳转会落到本站根路径，
 * iframe 里就会套娃加载 Feudal 自己。按 Referer 识别后 302 回代理前缀。
 */
function strayIframeNavTarget(req: IncomingMessage): string | null {
  const url = req.url || "/";
  if (url.startsWith(`${LAZYSTONES_PROXY_PREFIX}/`)) return null;
  // 只处理 iframe 内导航；顶层页面、脚本、图片等请求不受影响
  if (String(req.headers["sec-fetch-dest"] || "") !== "iframe") return null;
  const ref = String(req.headers.referer || "");
  const m = /^https?:\/\/[^/]+\/lazystones-proxy\/(www|m)\//.exec(ref);
  if (!m) return null;
  return `${LAZYSTONES_PROXY_PREFIX}/${m[1]}${url}`;
}

function middleware(): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url || "/";
    const stray = strayIframeNavTarget(req);
    if (stray) {
      res.statusCode = 302;
      res.setHeader("Location", stray);
      res.end();
      return;
    }
    if (url === `${LAZYSTONES_PROXY_PREFIX}/__health`) {
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end('{"ok":true}');
      return;
    }
    const m = /^\/lazystones-proxy\/(www|m)(\/.*)?$/.exec(url);
    if (!m) {
      if (url === LAZYSTONES_PROXY_PREFIX || url.startsWith(`${LAZYSTONES_PROXY_PREFIX}/`)) {
        res.statusCode = 302;
        res.setHeader("Location", `${LAZYSTONES_PROXY_PREFIX}/www/`);
        res.end();
        return;
      }
      next();
      return;
    }
    handleProxy(req, res, m[1] as SiteKey, m[2] || "/").catch((err: Error) => {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
      }
      res.end(
        `<!doctype html><meta charset=utf-8><body style="font:14px/1.6 sans-serif;padding:16px;color:#374151">` +
          `<h3>懒石网代理连接失败</h3><p>${String(err?.message || err).replace(/[<>&]/g, "")}</p>` +
          `<p><a href="${SITES[m[1] as SiteKey].origin}${(m[2] || "/").replace(/"/g, "%22")}" target="_blank" rel="noopener">在新窗口打开懒石网</a></p></body>`,
      );
    });
  };
}

/** 须放在 servePackedBuildOnTunnelPlugin 之前，公网隧道 Host 才不会被 dist-web SPA 吞掉 */
export function lazystonesProxyPlugin(): Plugin {
  return {
    name: "lazystones-reference-proxy",
    configureServer(server) {
      server.middlewares.use(middleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware());
    },
  };
}
