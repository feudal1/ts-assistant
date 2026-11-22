/**
 * 「文件浏览器」页地址解析：把粘贴进来的各种地址翻译成 dufs 路径（/<盘符>/<路径>）。
 * 支持：
 * - 普通路径：`E:\code\a`、`E:/code/a`
 * - file 链接：`file:///E:/code/a`
 * - 资源管理器「搜索结果」地址：`search-ms:displayname=...&crumb=location:E%3A%5C...`
 * - dufs 链接 / 路径：`http://localhost:8788/E/code/a`、`/E/code/a`
 */
export type FileAddressResult = { path: string } | { error: string };

/** 供其他页触发「文件浏览器」页地址跳转的自定义事件名（detail = 原始地址文本） */
export const FILE_BROWSER_JUMP_EVENT = "file-browser:jump";

/** 跨页待跳转地址：菜单主页识别到地址 → 切页签后由文件浏览器页读取并清掉 */
let pendingJump: string | null = null;

export function requestFileBrowserJump(rawAddress: string): void {
  pendingJump = rawAddress;
  window.dispatchEvent(new CustomEvent(FILE_BROWSER_JUMP_EVENT, { detail: rawAddress }));
}

export function takePendingFileBrowserJump(): string | null {
  const value = pendingJump;
  pendingJump = null;
  return value;
}

function stripQuotes(raw: string): string {
  return raw.trim().replace(/^["'“”]+|["'“”]+$/g, "").trim();
}

/** X:\a\b → /X/a/b；X:\ → /X/。段名逐个 encodeURIComponent，保留结尾斜杠。 */
function windowsPathToDufs(drive: string, rest: string): string {
  const trailing = /[\\/]$/.test(rest);
  const segs = rest.split(/[\\/]+/).filter(Boolean);
  if (segs.length === 0) return `/${drive.toUpperCase()}/`;
  const encoded = segs.map((seg) => encodeURIComponent(seg)).join("/");
  return `/${drive.toUpperCase()}/${encoded}${trailing ? "/" : ""}`;
}

export function fileAddressToDufsPath(raw: string): FileAddressResult {
  let s = stripQuotes(raw);
  if (!s) return { error: "先粘贴一个地址再跳转" };

  // 资源管理器「搜索结果」地址：search-ms:...&crumb=location:<percent编码的盘符路径>
  if (/^search-ms:/i.test(s)) {
    const m = /crumb=location:([^&]+)/i.exec(s);
    if (!m) {
      return { error: "这条 search-ms 地址里没有 crumb=location，识别不出目标文件夹" };
    }
    try {
      s = decodeURIComponent(m[1]);
    } catch {
      s = m[1];
    }
  }

  // file:///E:/a/b → /E:/a/b
  if (/^file:\/\//i.test(s)) {
    try {
      s = decodeURIComponent(new URL(s).pathname);
    } catch {
      s = s.replace(/^file:\/\//i, "/");
    }
  }

  // http(s) 链接（dufs 地址等）→ 取 pathname 按 dufs 路径解析
  if (/^https?:\/\//i.test(s)) {
    try {
      s = new URL(s).pathname;
    } catch {
      /* 不是合法 URL，继续往下按路径解析 */
    }
  }

  // /E:/a/b（file:/// 解码后形态）→ E:\a\b
  const slashDrive = /^\/([A-Za-z]):[\\/]?(.*)$/.exec(s);
  if (slashDrive) {
    return { path: windowsPathToDufs(slashDrive[1], slashDrive[2]) };
  }

  // Windows 绝对路径 E:\a\b 或 E:/a/b（也容忍 E: 不带斜杠）
  const win = /^([A-Za-z]):[\\/]?(.*)$/.exec(s);
  if (win) {
    return { path: windowsPathToDufs(win[1], win[2]) };
  }

  // 已是 dufs 路径 /E/xxx（单字母盘符目录）
  if (/^\/[A-Za-z](\/|$)/.test(s)) {
    return { path: s };
  }

  if (/^\\\\/.test(s)) {
    return { error: "网上邻居（\\\\开头）路径不支持，只支持本机盘符" };
  }
  return { error: `识别不了这个地址：${s.length > 80 ? `${s.slice(0, 80)}…` : s}` };
}
