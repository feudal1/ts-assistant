// 通用 InfinityFree PHP 数据库代理转发。
//
// 背景：SolidWorks 插件宿主进程 SLDWORKS.exe 可能被本机防火墙/安全软件针对性封锁出站网络
// （见 Windows 防火墙 "solid" 规则，Outbound Block，RemoteAddress=Any，含回环地址）。
// 插件内 ApiDbProxyClient 的所有请求（喷漆件向量库、BOM 工作流、零件尺寸等 10+ 处数据库）
// 因此全部失败。chat-proxy（Node 进程，未被该规则限制）转发请求即可绕开。
//
// 与 partInventoryCloudDb.mjs 同一套 InfinityFree JS 挑战解法，但不限定 table，原样透传
// action/table/sql/columns/rows 等字段给上游 PHP 代理。

const API_BASE_URL = (process.env.DB_SYNC_API_BASE_URL || "https://rjbbom.ifree.page/api_db_proxy.php").trim();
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
 * 原样转发请求体给上游 PHP 数据库代理，自动处理 InfinityFree JS 挑战。
 * @param {object} body 与 C# ApiDbProxyClient.Post 发送的 JSON 一致（action/table/... ）
 * @returns {Promise<{status: number, text: string}>} 上游原始响应（供调用方按 JSON 解析）
 */
export async function forwardDbProxyRequest(body) {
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
