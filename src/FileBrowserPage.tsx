/**
 * 「文件浏览器」页：内嵌 dufs（python-tools/bin/dufs.exe，默认 8788）。
 * 顶栏地址框支持粘贴资源管理器地址栏/「搜索结果」search-ms 地址/file 链接直接跳目录。
 * 服务没在跑时走 chat-proxy /api/file-browser 拉起。
 */
import { useCallback, useEffect, useState } from "react";
import { getChatProxyOrigin } from "./chatProxyUrl";
import {
  FILE_BROWSER_JUMP_EVENT,
  fileAddressToDufsPath,
  takePendingFileBrowserJump,
} from "./fileBrowserAddress";

const FILE_BROWSER_PORT = 8788;

export default function FileBrowserPage() {
  const [baseUrl, setBaseUrl] = useState("");
  const [frameUrl, setFrameUrl] = useState("");
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState("正在连接文件浏览器服务…");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${getChatProxyOrigin()}/api/file-browser`, { method: "POST" });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          url?: string;
          message?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.ok) {
          setStatus("");
          setError(data.message || `启动文件浏览器失败（HTTP ${res.status}）`);
          return;
        }
        // 跟随当前访问主机：本机 localhost / 局域网手机直连都指向这台电脑的 8788
        const u = new URL(data.url || `http://127.0.0.1:${FILE_BROWSER_PORT}`);
        u.hostname = window.location.hostname;
        setBaseUrl(u.origin);
        setFrameUrl(`${u.origin}/`);
        setStatus("");
      } catch (err) {
        if (cancelled) return;
        setStatus("");
        setError(`无法连接工作助手接口：${err instanceof Error ? err.message : String(err)}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const jumpTo = useCallback(
    (raw: string) => {
      const result = fileAddressToDufsPath(raw);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setError("");
      const base = baseUrl || `http://${window.location.hostname}:${FILE_BROWSER_PORT}`;
      setFrameUrl(`${base}${result.path}`);
    },
    [baseUrl],
  );

  const jump = useCallback(() => jumpTo(address), [address, jumpTo]);

  // 跨页跳转：菜单主页搜索框识别到地址 → 带着地址切到本页；本页已打开时走事件
  useEffect(() => {
    const consume = (raw: string) => {
      setAddress(raw);
      jumpTo(raw);
    };
    const pending = takePendingFileBrowserJump();
    if (pending) consume(pending);
    const onJump = (event: Event) => {
      const raw = (event as CustomEvent<string>).detail;
      if (typeof raw === "string" && raw) consume(raw);
    };
    window.addEventListener(FILE_BROWSER_JUMP_EVENT, onJump);
    return () => window.removeEventListener(FILE_BROWSER_JUMP_EVENT, onJump);
  }, [jumpTo]);

  const openExternal = useCallback(() => {
    if (!frameUrl) return;
    window.open(frameUrl, "file_browser", "noopener,noreferrer");
  }, [frameUrl]);

  return (
    <div className="file-browser-page">
      <div className="file-browser-bar">
        <input
          type="text"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") jump();
          }}
          placeholder={"粘贴地址回车跳转：E:\\code\\… 或资源管理器搜索结果（search-ms:…）地址"}
          spellCheck={false}
        />
        <button type="button" onClick={jump}>
          跳转
        </button>
        <button type="button" onClick={openExternal} disabled={!frameUrl} title="用浏览器新标签打开当前位置">
          新窗口打开
        </button>
      </div>
      {error ? <div className="file-browser-error">{error}</div> : null}
      {status ? <div className="file-browser-status">{status}</div> : null}
      {frameUrl ? <iframe className="file-browser-frame" src={frameUrl} title="文件浏览器" /> : null}
    </div>
  );
}
