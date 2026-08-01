// 通用远程数据库代理转发（自建 api_db_proxy / FRP 公网入口）。
//
// 背景：SolidWorks 插件宿主进程 SLDWORKS.exe 可能被本机防火墙/安全软件针对性封锁出站网络。
// 插件内 ApiDbProxyClient 一律先打本机 chat-proxy /api/db-proxy-forward；
// 拓扑/向量等表由本机 SQLite 直接承接，不再默认走 InfinityFree。
//
// 若仍需转发到远端，必须显式设置：
//   DB_SYNC_API_BASE_URL=http://<frp公网>/api/db-proxy-forward
//   或 =https://your-host/api_db_proxy.php
// 未配置时返回 503，避免静默打到慢速 InfinityFree。

const API_BASE_URL = (process.env.DB_SYNC_API_BASE_URL || "").trim();
const API_AUTH_TOKEN = (process.env.DB_SYNC_API_AUTH_TOKEN || "sw_sync_2026_8f3a").trim();

let challengeCookie = "";

function isChallengeResponse(text) {
  return text.includes("aes.js") || text.includes("toNumbers(");
}

/** InfinityFree "Under Attack" 挑战：AES-128-CBC 解密固定长度密文块，无真实 PKCS 填充，不能剥填充。 */
async function solveChallengeCookie(html) {
  const matches = [...html.matchAll(/toNumbers\("([a-f0-9]+)"\)/gi)];
  if (matches.length < 3) {
    throw new Error("无法解析 InfinityFree JS 挑战");
  }
  const { createDecipheriv } = await import("node:crypto");
  const key = Buffer.from(matches[0][1], "hex");
  const iv = Buffer.from(matches[1][1], "hex");
  const data = Buffer.from(matches[2][1], "hex");
  const decipher = createDecipheriv("aes-128-cbc", key, iv);
  decipher.setAutoPadding(false);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("hex");
}

function buildHeaders() {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Auth-Token": API_AUTH_TOKEN,
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  };
  if (challengeCookie) {
    headers["Cookie"] = `__test=${challengeCookie}`;
  }
  return headers;
}

/**
 * 原样转发请求体给上游数据库代理；若上游仍是 InfinityFree，自动解 JS 挑战。
 * @param {object} body 与 C# ApiDbProxyClient.Post 发送的 JSON 一致（action/table/... ）
 * @returns {Promise<{status: number, text: string}>} 上游原始响应（供调用方按 JSON 解析）
 */
export async function forwardDbProxyRequest(body) {
  if (!API_BASE_URL) {
    return {
      status: 503,
      text: JSON.stringify({
        error:
          "未配置 DB_SYNC_API_BASE_URL：已禁用默认 InfinityFree。拓扑/向量走本机 SQLite；若需跨机同步请设为 FRP 公网地址（如 http://x.x.x.x:port/api/db-proxy-forward）",
        localHint: "topology__* / topology_part_vector__* / painted_parts_vector__* 由本机代理处理，无需该变量",
      }),
    };
  }

  const raw = JSON.stringify(body ?? {});

  let res = await fetch(API_BASE_URL, { method: "POST", headers: buildHeaders(), body: raw });
  let text = await res.text();

  if (isChallengeResponse(text)) {
    challengeCookie = await solveChallengeCookie(text);
    res = await fetch(API_BASE_URL, { method: "POST", headers: buildHeaders(), body: raw });
    text = await res.text();
  }

  return { status: res.status, text };
}

export function getDbSyncApiBaseUrl() {
  return API_BASE_URL;
}
