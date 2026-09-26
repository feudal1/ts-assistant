import { useCallback, useEffect, useRef, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { CodeSyncConfig, CodeSyncStatus } from "./electronApiTypes";

const EMPTY_STATUS: CodeSyncStatus = {
  config: { role: "copy", tunnelMachine: false, localPath: "", peerUrl: "", projectId: "work-project", token: "", enabled: false },
  running: false,
  lastRunAt: null,
  lastSuccess: null,
  lastMessage: "尚未同步",
  pendingFiles: null,
  pendingMessage: null,
  history: [],
};

export default function CodeSyncHeaderButton() {
  const [status, setStatus] = useState<CodeSyncStatus>(EMPTY_STATUS);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const pendingRefreshTimer = useRef<number | null>(null);

  const schedulePendingRefresh = useCallback(() => {
    const api = getElectronApi();
    if (!api?.refreshCodeSyncPending) return;
    if (pendingRefreshTimer.current) window.clearTimeout(pendingRefreshTimer.current);
    pendingRefreshTimer.current = window.setTimeout(() => {
      pendingRefreshTimer.current = null;
      void api.refreshCodeSyncPending?.();
    }, 800);
  }, []);

  useEffect(() => {
    if (!isElectron()) return;
    const api = getElectronApi();
    if (!api) return;
    void api.getCodeSyncStatus().then((next) => next && setStatus(next));
    void api.refreshCodeSyncPending?.();
    const unsubscribe = api.onCodeSyncChanged?.((next) => setStatus(next));
    return () => {
      if (pendingRefreshTimer.current) window.clearTimeout(pendingRefreshTimer.current);
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!popoverRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const update = useCallback(async (patch: Partial<CodeSyncConfig>) => {
    const api = getElectronApi();
    if (!api?.setCodeSyncConfig) return;
    const next = await api.setCodeSyncConfig(patch);
    if (next) setStatus(next);
    schedulePendingRefresh();
  }, [schedulePendingRefresh]);

  const register = useCallback(async (role: CodeSyncConfig["role"]) => {
    // 代码机角色与内网穿透机资格相互独立，注册代码机时保留已有隧道机状态。
    await update({ role, enabled: true });
    setOpen(true);
  }, [update]);

  const registerTunnelMachine = useCallback(async () => {
    await update({ tunnelMachine: true });
    setOpen(true);
  }, [update]);

  const syncNow = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.triggerCodeSyncNow || busy || status.running) return;
    setBusy(true);
    setActionMessage("");
    try {
      const result = await api.triggerCodeSyncNow();
      setActionMessage(result.message || (result.success ? "同步完成" : "同步失败"));
      void api.refreshCodeSyncPending?.();
    } finally {
      setBusy(false);
    }
  }, [busy, status.running]);

  const undoSync = useCallback(async (payload?: { steps?: number; sessionId?: string }) => {
    const api = getElectronApi();
    if (!api?.undoCodeSync || busy || status.running) return;
    setBusy(true);
    setActionMessage("");
    try {
      const result = await api.undoCodeSync(payload);
      setActionMessage(result.message || (result.success ? "已撤回" : "撤回失败"));
      void api.refreshCodeSyncPending?.();
    } finally {
      setBusy(false);
    }
  }, [busy, status.running]);

  const cfg = status.config;
  const label = status.running ? "同步中…" : cfg.role === "source" ? "代码上传" : "代码下载";
  const lastRunLabel = status.lastRunAt
    ? new Date(status.lastRunAt).toLocaleString("zh-CN", { hour12: false })
    : "尚未拷贝";
  return (
    <div className="code-sync-header" ref={popoverRef}>
      <button
        type="button"
        className={"code-sync-header-btn" + (cfg.enabled ? " code-sync-header-btn--active" : "")}
        disabled={busy || status.running}
        title="代码自动同步设置"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="code-sync-header-dot" aria-hidden />
        {label}
      </button>
      {open ? (
        <div className="code-sync-header-popover" role="dialog" aria-label="代码同步设置">
          <strong>代码自动同步</strong>
          <div className="code-sync-header-role">当前角色：{cfg.role === "source" ? "源代码机（上传）" : "拷贝机（下载）"}</div>
          {cfg.role === "source" ? (
            <div className="code-sync-header-status">
              源代码机：关屏幕/锁屏时自动 git push（工作区有改动时才会提交推送）
            </div>
          ) : null}
          <label>本机目录<input value={cfg.localPath} placeholder="例如 E:\\code\\code" onChange={(e) => void update({ localPath: e.target.value })} /></label>
          <label>同步 API 地址<input value={cfg.peerUrl} placeholder="留空自动获取；或填 https://域名" onChange={(e) => void update({ peerUrl: e.target.value })} /></label>
          <div className="code-sync-header-actions">
            <button type="button" onClick={() => void register("source")}>注册源代码机</button>
            <button type="button" onClick={() => void register("copy")}>注册拷贝机</button>
            <button type="button" onClick={() => void registerTunnelMachine()}>注册内网穿透机</button>
          </div>
          <div className="code-sync-header-status">内网穿透机：{cfg.tunnelMachine ? "已注册，本机允许启动隧道" : "未注册，本机不启动隧道"}</div>
          <label className="code-sync-header-check">
            <input type="checkbox" checked={cfg.enabled} onChange={(e) => void update({ enabled: e.target.checked })} />
            保存后自动同步
          </label>
          <div className="code-sync-header-pending">
            {cfg.role === "source" ? "待上传文件：" : "待下载文件："}
            {status.pendingMessage ? `计算失败：${status.pendingMessage}` : status.pendingFiles === null ? "计算中…" : `${status.pendingFiles} 个`}
          </div>
          <button type="button" className="code-sync-header-sync" disabled={busy || status.running} onClick={() => void syncNow()}>
            {status.running ? "同步中…" : "立即同步"}
          </button>
          <button
            type="button"
            className="code-sync-header-undo"
            disabled={busy || status.running || (status.history ?? []).length === 0}
            onClick={() => void undoSync({ steps: 1 })}
          >
            撤回上一步
          </button>
          <div className="code-sync-header-status">撤回会还原本机文件并写回同步服务，其它拷贝机将收到还原后的版本。</div>
          {(status.history ?? []).length ? (
            <div className="code-sync-header-history">
              <div className="code-sync-header-history-title">可还原的同步记录（从新到旧，最多 10 步）</div>
              {(status.history ?? []).map((entry, index) => (
                <div key={entry.id} className="code-sync-header-history-item">
                  <div>
                    <div>{new Date(entry.at).toLocaleString("zh-CN", { hour12: false })} · {entry.label}</div>
                    <div className="code-sync-header-history-files">
                      {entry.files.slice(0, 3).join("、")}
                      {entry.fileCount > 3 ? ` 等 ${entry.fileCount} 个` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy || status.running}
                    onClick={() => void undoSync({ sessionId: entry.id })}
                  >
                    {index === 0 ? "还原" : `还原 ${index + 1} 步`}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="code-sync-header-status">尚无同步快照，成功同步后可撤回。</div>
          )}
          {actionMessage ? <div className="code-sync-header-status code-sync-header-status--copyable">{actionMessage}</div> : null}
          <div className="code-sync-header-status">
            <div>{status.lastMessage}</div>
            {cfg.role === "copy" ? <div>本次拷贝时间：{lastRunLabel}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
