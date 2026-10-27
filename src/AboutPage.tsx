import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import {
  describeUiRuntimeMode,
  detectUiRuntimeMode,
  fetchAccessInfo,
  resolveAccessInfoUrl,
  resolveViteDevLanUrls,
  type AccessInfo,
} from "./aboutAccessInfo";
import {
  getBomTunnelReconnectApiUrl,
  getBomTunnelStatusApiUrl,
  getFeudalTunnelReconnectApiUrl,
  getFeudalTunnelStatusApiUrl,
  getRestartTApiUrl,
} from "./chatProxyUrl";
import { fetchSwPluginHostInfo, type SwPluginHostInfo } from "./swMcpClient";


type FeudalTunnelStatus = {
  ok?: boolean;
  state?: string;
  backend?: string;
  clientRunning?: boolean;
  sharePid?: number | null;
  publicUrl?: string | null;
  publicOk?: boolean;
  redirectUrl?: string;
  viteOk?: boolean;
  ehProxyOk?: boolean;
  tokenPresent?: boolean;
  checkPresent?: boolean;
  reconnecting?: boolean;
  logTail?: string;
  hint?: string;
  message?: string;
  autoReconnect?: boolean;
};

type BomTunnelStatus = {
  ok?: boolean;
  state?: string;
  backend?: string;
  clientRunning?: boolean;
  leftoverFrpPids?: number[];
  publicUrl?: string | null;
  redirectUrl?: string;
  assemblyBomPath?: string | null;
  gistUrl?: string | null;
  reconnecting?: boolean;
  logTail?: string;
  hint?: string;
  message?: string;
  configPresent?: boolean;
};

function copyText(text: string) {
  void navigator.clipboard?.writeText(text);
}

function AddressRow({ label, urls }: { label: string; urls: string[] }) {
  if (urls.length === 0) {
    return (
      <tr>
        <th>{label}</th>
        <td className="about-muted">—</td>
      </tr>
    );
  }
  return (
    <tr>
      <th>{label}</th>
      <td>
        <ul className="about-url-list">
          {urls.map((url) => (
            <li key={url}>
              <code className="about-url">{url}</code>
              <button
                type="button"
                className="about-copy-btn"
                title="复制"
                onClick={() => copyText(url)}
              >
                复制
              </button>
            </li>
          ))}
        </ul>
      </td>
    </tr>
  );
}

function describeTunnelState(state?: string): string {
  switch (state) {
    case "up":
      return "已连接";
    case "online_locked":
      return "未运行（旧状态）";
    case "starting_or_stuck":
      return "启动中 / 卡住";
    case "down_stale_url":
      return "未运行（有旧 URL）";
    case "down":
      return "未运行";
    case "reconnecting":
      return "重连中…";
    default:
      return "未知";
  }
}


function describeFeudalTunnelState(state?: string): string {
  switch (state) {
    case "up":
      return "已连接";
    case "starting_or_stuck":
      return "启动中 / 卡住";
    case "local_down":
      return "本机服务未就绪";
    case "down":
      return "未运行";
    case "reconnecting":
      return "重连中…";
    default:
      return "未知";
  }
}

export default function AboutPage() {
  const [accessInfo, setAccessInfo] = useState<AccessInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [swPluginInfo, setSwPluginInfo] = useState<SwPluginHostInfo | null>(null);
  const [tunnelStatus, setTunnelStatus] = useState<BomTunnelStatus | null>(null);
  const [tunnelError, setTunnelError] = useState("");
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [tunnelMsg, setTunnelMsg] = useState("");
  const [feudalStatus, setFeudalStatus] = useState<FeudalTunnelStatus | null>(null);
  const [feudalError, setFeudalError] = useState("");
  const [feudalBusy, setFeudalBusy] = useState(false);
  const [feudalMsg, setFeudalMsg] = useState("");
  const [restartTBusy, setRestartTBusy] = useState(false);
  const [restartTGitPull, setRestartTGitPull] = useState(false);
  const [shortcutBusy, setShortcutBusy] = useState(false);
  const [shortcutMsg, setShortcutMsg] = useState("");
  const [shortcutErr, setShortcutErr] = useState("");

  const runtimeMode = useMemo(() => detectUiRuntimeMode(), []);
  const accessInfoUrl = useMemo(() => resolveAccessInfoUrl(), []);

  const loadTunnelStatus = useCallback(async () => {
    setTunnelError("");
    try {
      const res = await fetch(getBomTunnelStatusApiUrl(), { cache: "no-store" });
      if (!res.ok) {
        setTunnelStatus(null);
        setTunnelError(`隧道状态 HTTP ${res.status}`);
        return;
      }
      const data = (await res.json()) as BomTunnelStatus;
      setTunnelStatus(data);
    } catch (err) {
      setTunnelStatus(null);
      setTunnelError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const reconnectTunnel = useCallback(async () => {
    if (tunnelBusy) return;
    setTunnelBusy(true);
    setTunnelMsg("正在强制下线并重连（最多约 2 分钟）…");
    setTunnelError("");
    try {
      const res = await fetch(getBomTunnelReconnectApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json()) as BomTunnelStatus & {
        ok?: boolean;
        message?: string;
        status?: BomTunnelStatus;
        publicUrl?: string | null;
      };
      if (data.status) setTunnelStatus(data.status);
      else await loadTunnelStatus();
      setTunnelMsg(data.message || (data.ok ? "重连完成" : "重连失败"));
      if (!data.ok) {
        setTunnelError(data.message || `HTTP ${res.status}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTunnelError(msg);
      setTunnelMsg("");
      await loadTunnelStatus();
    } finally {
      setTunnelBusy(false);
    }
  }, [loadTunnelStatus, tunnelBusy]);

  const loadFeudalStatus = useCallback(async () => {
    setFeudalError("");
    try {
      const res = await fetch(getFeudalTunnelStatusApiUrl(), { cache: "no-store" });
      if (!res.ok) {
        setFeudalStatus(null);
        setFeudalError(`封建隧道状态 HTTP ${res.status}`);
        return;
      }
      const data = (await res.json()) as FeudalTunnelStatus;
      setFeudalStatus(data);
    } catch (err) {
      setFeudalStatus(null);
      setFeudalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const reconnectFeudal = useCallback(async () => {
    if (feudalBusy) return;
    setFeudalBusy(true);
    setFeudalMsg("正在重开本机服务与 Tailscale 组网代理（最多约 2 分钟）…");
    setFeudalError("");
    try {
      const res = await fetch(getFeudalTunnelReconnectApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json()) as FeudalTunnelStatus & {
        ok?: boolean;
        message?: string;
        status?: FeudalTunnelStatus;
        publicUrl?: string | null;
      };
      if (data.status) setFeudalStatus(data.status);
      else await loadFeudalStatus();
      setFeudalMsg(data.message || (data.ok ? "续连完成" : "续连失败"));
      if (!data.ok) {
        setFeudalError(data.message || `HTTP ${res.status}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeudalError(msg);
      setFeudalMsg("");
      await loadFeudalStatus();
    } finally {
      setFeudalBusy(false);
    }
  }, [loadFeudalStatus, feudalBusy]);

  const restartT = useCallback(async (gitPull: boolean) => {
    if (restartTBusy || tunnelBusy) return;
    const ok = window.confirm(
      gitPull
        ? "确定拉取 origin 当前分支并重启 t.ps1？会先 git pull，再杀掉开发服务 / 隧道并重新编译（约 1–3 分钟后恢复）。pull 失败则中止，现有服务保持运行。"
        : "确定远程重启 t.ps1（不 git pull）？会杀掉当前开发服务、隧道并重新编译（约 1–3 分钟后恢复）。",
    );
    if (!ok) return;
    setRestartTBusy(true);
    setRestartTGitPull(gitPull);
    setTunnelMsg(
      gitPull
        ? "已请求：约 2 秒后 git pull，再重启 t.ps1。本页即将断开…"
        : "已请求重启 t.ps1，约 2 秒后本机服务会断开并重新编译…",
    );
    setTunnelError("");
    try {
      const res = await fetch(getRestartTApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gitPull }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; alreadyQueued?: boolean };
      setTunnelMsg(data.message || (data.ok ? "已接受重启请求" : "重启请求失败"));
      if (!res.ok && !data.ok) {
        setTunnelError(data.message || `HTTP ${res.status}`);
      } else if (data.ok && window.electronAPI?.relaunchApp) {
        setTunnelMsg("t.ps1 已排队重启；桌面应用正在重新启动以加载新主进程和预加载脚本…");
        await window.electronAPI.relaunchApp();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTunnelError(msg);
      setTunnelMsg("");
    } finally {
      setRestartTBusy(false);
    }
  }, [restartTBusy, tunnelBusy]);

  const createDesktopShortcut = useCallback(async () => {
    if (shortcutBusy) return;
    const api = getElectronApi();
    if (!api?.createDesktopShortcut) {
      setShortcutErr("仅桌面版（Electron）支持生成桌面快捷方式。");
      return;
    }
    setShortcutBusy(true);
    setShortcutMsg("");
    setShortcutErr("");
    try {
      const lnkPath = await api.createDesktopShortcut();
      setShortcutMsg(`已生成：${lnkPath}`);
    } catch (err) {
      setShortcutErr(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutBusy(false);
    }
  }, [shortcutBusy]);

  const load = useCallback(async () => {
    setRefreshing(true);
    setLoadError("");
    const [info, pluginInfo] = await Promise.all([
      fetchAccessInfo(),
      fetchSwPluginHostInfo(),
      loadTunnelStatus(),
      loadFeudalStatus(),
    ]);
    setAccessInfo(info);
    setSwPluginInfo(pluginInfo);
    if (!info) {
      setLoadError(
        accessInfoUrl
          ? `无法连接 ${accessInfoUrl}，请先运行 chat-proxy（npm run dev:api 或 t.ps1）。`
          : "未配置 VITE_CHAT_API_URL，且当前非开发代理模式，无法获取服务信息。",
      );
    }
    setRefreshing(false);
  }, [accessInfoUrl, loadTunnelStatus, loadFeudalStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  const viteLanUrls = useMemo(() => {
    if (!import.meta.env.DEV) return [];
    return resolveViteDevLanUrls(accessInfo?.lanAddresses ?? []);
  }, [accessInfo?.lanAddresses]);

  const chatProxy = accessInfo?.services.find((s) => s.id === "chat-proxy");

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page">
      <h2>关于</h2>
      <p className="toolbar-muted">
        工作项目助手整合 AI 聊天、SolidWorks / CAD 插件桥、流程大厅与出图管理等能力。
        同一局域网内的设备可访问下方列出的 HTTP 服务（须本机已启动对应进程）。
      </p>

      <section className="about-card">
        <h3>应用信息</h3>
        <table className="about-table">
          <tbody>
            <tr>
              <th>名称</th>
              <td>{accessInfo?.appName ?? "工作项目助手"}</td>
            </tr>
            <tr>
              <th>版本</th>
              <td>{accessInfo?.appVersion ?? "—"}</td>
            </tr>
            <tr>
              <th>代码版本</th>
              <td>
                {accessInfo?.codeVersion?.label ? (
                  <>
                    <code>{accessInfo.codeVersion.label}</code>
                    {accessInfo.codeVersion.gitRoot ? (
                      <div className="about-muted" style={{ marginTop: 6 }}>
                        Git 根目录：{accessInfo.codeVersion.gitRoot}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <span className="about-muted">
                    {accessInfo ? "无法读取（未安装 git 或当前目录不是仓库）" : "—"}
                  </span>
                )}
              </td>
            </tr>
            <tr>
              <th>运行方式</th>
              <td>
                {describeUiRuntimeMode(runtimeMode)}
                {isElectron() ? "（推荐日常使用）" : null}
              </td>
            </tr>
            <tr>
              <th>SolidWorks 插件</th>
              <td>
                {swPluginInfo?.connected ? (
                  <>
                    <div>
                      版本 <code>{swPluginInfo.pluginVersion ?? "—"}</code>
                      {swPluginInfo.pluginHostMode ? (
                        <span className="about-muted"> · {swPluginInfo.pluginHostMode}</span>
                      ) : null}
                    </div>
                    {swPluginInfo.pluginCoreBuildTime ? (
                      <div className="about-muted" style={{ marginTop: 6 }}>
                        业务 DLL 构建：{swPluginInfo.pluginCoreBuildTime}
                      </div>
                    ) : null}
                    {swPluginInfo.pluginCorePath ? (
                      <code className="about-inline-code" style={{ marginTop: 6, display: "inline-block" }}>
                        {swPluginInfo.pluginCorePath}
                      </code>
                    ) : null}
                  </>
                ) : (
                  <span className="about-muted">
                    {swPluginInfo?.message ??
                      "未连接（请启动 SolidWorks 并加载插件，监听 127.0.0.1:8789）"}
                  </span>
                )}
              </td>
            </tr>
            <tr>
              <th>本机局域网 IPv4</th>
              <td>
                {accessInfo?.lanAddresses?.length ? (
                  <ul className="about-chip-list">
                    {accessInfo.lanAddresses.map((ip) => (
                      <li key={ip}>
                        <code>{ip}</code>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="about-muted">未检测到（或未启动 chat-proxy）</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="about-card">
        <div className="about-card-head">
          <h3>桌面快捷方式</h3>
          <div className="about-card-actions">
            <button
              type="button"
              className="btn"
              disabled={shortcutBusy}
              onClick={() => void createDesktopShortcut()}
              title="在桌面生成「工作项目助手」快捷方式：powershell -File t.ps1 一体化启动（接口 / 桌面窗 / 隧道）"
            >
              {shortcutBusy ? "生成中…" : "生成桌面快捷方式"}
            </button>
          </div>
        </div>
        <p className="about-muted" style={{ marginTop: 0 }}>
          快捷方式指向 <code>t.ps1</code>（一体化启动：chat-proxy 接口 + Vite/Electron
          桌面窗 + BOM 隧道）；桌面已有同名快捷方式时会覆盖更新。
        </p>
        {shortcutErr ? <p className="about-error">{shortcutErr}</p> : null}
        {shortcutMsg ? <p className="about-muted">{shortcutMsg}</p> : null}
      </section>

      <section className="about-card">
        <h3>远程维护</h3>
        <p className="about-muted" style={{ marginTop: 0 }}>
          远程改完代码并 push 后，点「拉取并重启」会在本机 git pull，再跑 t.ps1（约 1–3 分钟后恢复）。
          pull 失败则中止，现有服务保持运行；详情见 <code>restart-t.log</code>。
        </p>
        <div className="about-card-actions" style={{ margin: "10px 0 8px" }}>
          <button
            type="button"
            className="btn primary"
            disabled={tunnelBusy || restartTBusy}
            onClick={() => void restartT(true)}
            title="先 git pull origin 当前分支，再跑 t.ps1 重新编译并拉起隧道"
          >
            {restartTBusy && restartTGitPull ? "已排队拉取并重启…" : "拉取并重启 t.ps1"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={tunnelBusy || restartTBusy}
            onClick={() => void restartT(false)}
            title="不 git pull，只杀掉 dev/隧道并重新 build:web"
          >
            {restartTBusy && !restartTGitPull ? "已排队重启…" : "仅重启"}
          </button>
        </div>
        {accessInfo?.codeVersion?.label ? (
          <p className="about-muted" style={{ marginTop: 0 }}>
            当前代码：<code>{accessInfo.codeVersion.label}</code>
          </p>
        ) : null}
        {tunnelError ? <p className="about-error">{tunnelError}</p> : null}
        {tunnelMsg ? <p className="about-muted">{tunnelMsg}</p> : null}
      </section>

      <section className="about-card">
        <div className="about-card-head">
          <h3>封建组网（Tailscale）</h3>
          <div className="about-card-actions">
            <button
              type="button"
              className="btn"
              disabled={refreshing || feudalBusy}
              onClick={() => void loadFeudalStatus()}
            >
              刷新状态
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={feudalBusy || !feudalStatus?.checkPresent}
              onClick={() => void reconnectFeudal()}
              title="确保本机 Vite/eh-proxy 与 Tailscale 组网代理，并同步 feudal.ifree.page"
            >
              {feudalBusy ? "续连中…" : "续连 / 重开组网"}
            </button>
          </div>
        </div>
        <p className="about-muted" style={{ marginTop: 0 }}>
          自动续连已关闭。组网断了请点上面的按钮重开。
          入口 https://feudal.ifree.page/ 仅引导 Tailscale 组网；也可在聊天里说「续连」。
        </p>
        {feudalError ? <p className="about-error">{feudalError}</p> : null}
        {feudalMsg ? <p className="about-muted">{feudalMsg}</p> : null}
        {feudalStatus && feudalStatus.state !== "up" ? (
          <p className="about-error" style={{ marginTop: 4 }}>
            组网当前异常（{describeFeudalTunnelState(feudalStatus.state)}），可点「续连 / 重开组网」。
          </p>
        ) : null}
        <table className="about-table">
          <tbody>
            <tr>
              <th>状态</th>
              <td>
                {describeFeudalTunnelState(feudalStatus?.state)}
                {feudalStatus?.backend ? (
                  <span className="about-muted"> · {feudalStatus.backend}</span>
                ) : null}
                {feudalStatus?.clientRunning ? (
                  <span className="about-muted"> · 客户端运行中</span>
                ) : (
                  <span className="about-muted"> · 客户端未运行</span>
                )}
                {feudalStatus?.viteOk === false ? (
                  <span className="about-muted"> · Vite 未就绪</span>
                ) : null}
                {feudalStatus?.ehProxyOk === false ? (
                  <span className="about-muted"> · eh-proxy 未就绪</span>
                ) : null}
              </td>
            </tr>
            <tr>
              <th>组网入口</th>
              <td>
                {feudalStatus?.publicUrl ? (
                  <ul className="about-url-list">
                    <li>
                      <code className="about-url">{feudalStatus.publicUrl}</code>
                      <button
                        type="button"
                        className="about-copy-btn"
                        onClick={() => copyText(feudalStatus.publicUrl || "")}
                      >
                        复制
                      </button>
                    </li>
                  </ul>
                ) : (
                  <span className="about-muted">—</span>
                )}
              </td>
            </tr>
            <tr>
              <th>固定跳转</th>
              <td>
                {feudalStatus?.redirectUrl ? (
                  <ul className="about-url-list">
                    <li>
                      <code className="about-url">{feudalStatus.redirectUrl}</code>
                      <button
                        type="button"
                        className="about-copy-btn"
                        onClick={() => copyText(feudalStatus.redirectUrl || "")}
                      >
                        复制
                      </button>
                    </li>
                  </ul>
                ) : (
                  <span className="about-muted">—</span>
                )}
              </td>
            </tr>
            <tr>
              <th>说明</th>
              <td>
                <div className="about-muted">
                  {feudalStatus?.hint ?? "需 chat-proxy 在线。"}
                </div>
              </td>
            </tr>
            {feudalStatus?.logTail ? (
              <tr>
                <th>最近日志</th>
                <td>
                  <pre className="about-log-tail">{feudalStatus.logTail}</pre>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      <section className="about-card">
        <div className="about-card-head">
          <h3>BOM 公网隧道</h3>
          <div className="about-card-actions">
            <button
              type="button"
              className="btn"
              disabled={refreshing || tunnelBusy || restartTBusy}
              onClick={() => void loadTunnelStatus()}
            >
              刷新状态
            </button>
            <button
              type="button"
              className="btn"
              disabled={tunnelBusy || restartTBusy || !tunnelStatus?.configPresent}
              onClick={() => void reconnectTunnel()}
              title="杀掉旧隧道进程后重新拉起公网隧道"
            >
              {tunnelBusy ? "重连中…" : "重启隧道"}
            </button>
          </div>
        </div>
        {tunnelError ? <p className="about-error">{tunnelError}</p> : null}
        {tunnelMsg ? <p className="about-muted">{tunnelMsg}</p> : null}
        <table className="about-table">
          <tbody>
            <tr>
              <th>状态</th>
              <td>
                {describeTunnelState(tunnelStatus?.state)}
                {tunnelStatus?.backend ? (
                  <span className="about-muted"> · {tunnelStatus.backend}</span>
                ) : null}
                {tunnelStatus?.clientRunning ? (
                  <span className="about-muted"> · 客户端运行中</span>
                ) : (
                  <span className="about-muted"> · 客户端未运行</span>
                )}
                {tunnelStatus?.leftoverFrpPids && tunnelStatus.leftoverFrpPids.length > 0 ? (
                  <span className="about-muted"> · 残留 frp PID {tunnelStatus.leftoverFrpPids.join(",")}</span>
                ) : null}
              </td>
            </tr>
            <tr>
              <th>组网入口</th>
              <td>
                {tunnelStatus?.publicUrl ? (
                  <ul className="about-url-list">
                    <li>
                      <code className="about-url">{tunnelStatus.publicUrl}</code>
                      <button
                        type="button"
                        className="about-copy-btn"
                        onClick={() => copyText(tunnelStatus.publicUrl || "")}
                      >
                        复制
                      </button>
                    </li>
                    {tunnelStatus.assemblyBomPath ? (
                      <li>
                        <code className="about-url">{tunnelStatus.assemblyBomPath}</code>
                        <button
                          type="button"
                          className="about-copy-btn"
                          onClick={() => copyText(tunnelStatus.assemblyBomPath || "")}
                        >
                          复制
                        </button>
                      </li>
                    ) : null}
                  </ul>
                ) : (
                  <span className="about-muted">—</span>
                )}
              </td>
            </tr>
            <tr>
              <th>固定跳转</th>
              <td>
                {tunnelStatus?.redirectUrl ? (
                  <ul className="about-url-list">
                    <li>
                      <code className="about-url">{tunnelStatus.redirectUrl}</code>
                      <button
                        type="button"
                        className="about-copy-btn"
                        onClick={() => copyText(tunnelStatus.redirectUrl || "")}
                      >
                        复制
                      </button>
                    </li>
                  </ul>
                ) : (
                  <span className="about-muted">—</span>
                )}
              </td>
            </tr>
            <tr>
              <th>说明</th>
              <td>
                <div className="about-muted">{tunnelStatus?.hint ?? "需 chat-proxy 在线。"}</div>
              </td>
            </tr>
            {tunnelStatus?.logTail ? (
              <tr>
                <th>最近日志</th>
                <td>
                  <pre className="about-log-tail">{tunnelStatus.logTail}</pre>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      <section className="about-card">
        <div className="about-card-head">
          <h3>访问地址</h3>
          <button type="button" className="btn" disabled={refreshing} onClick={() => void load()}>
            {refreshing ? "刷新中…" : "刷新"}
          </button>
        </div>
        {loadError ? <p className="about-error">{loadError}</p> : null}

        <table className="about-table">
          <tbody>
            <AddressRow
              label="前端界面（Vite 开发）"
              urls={import.meta.env.DEV ? viteLanUrls : []}
            />
            {!import.meta.env.DEV && runtimeMode === "electron" ? (
              <tr>
                <th>前端界面（桌面）</th>
                <td className="about-muted">
                  打包后为 Electron 窗口，无浏览器访问地址；局域网请使用下方 chat-proxy API。
                </td>
              </tr>
            ) : null}
            <AddressRow
              label="LLM 代理 (chat-proxy)"
              urls={chatProxy?.lanUrls?.length ? chatProxy.lanUrls : accessInfo?.lanUrls ?? []}
            />
            <tr>
              <th>本机 API 示例</th>
              <td>
                {chatProxy ? (
                  <ul className="about-url-list">
                    {(chatProxy.paths ?? ["/api/chat"]).map((p) => {
                      const url = `${chatProxy.localhostUrl}${p}`;
                      return (
                        <li key={p}>
                          <code className="about-url">{url}</code>
                          <button
                            type="button"
                            className="about-copy-btn"
                            title="复制"
                            onClick={() => copyText(url)}
                          >
                            复制
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <span className="about-muted">—</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {accessInfo?.services?.length ? (
        <section className="about-card">
          <h3>本机服务说明</h3>
          <ul className="about-service-list">
            {accessInfo.services.map((svc) => (
              <li key={svc.id}>
                <strong>{svc.name}</strong>
                <span className="about-muted">
                  {svc.lanAccessible ? " · 局域网可访问" : " · 仅本机"}
                </span>
                <div className="about-muted" style={{ marginTop: 4 }}>
                  {svc.note}
                </div>
                <code className="about-inline-code">{svc.localhostUrl}</code>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="about-card about-card--hint">
        <h3>如何在局域网使用</h3>
        <ol className="about-steps">
          <li>
            在本机运行 <code>t.ps1</code> 或 <code>npm run dev:all</code>，确保 chat-proxy 已启动（默认端口
            8787）。
          </li>
          <li>
            浏览器访问：同网段设备打开 <code>http://&lt;本机IP&gt;:5173</code>（Vite 开发）或配置静态部署；
            出图尺寸记录独立页：<code>http://&lt;本机IP&gt;:5173/part-drawing-dimensions</code>（需 chat-proxy）；
            桌面端日常使用 Electron 窗口即可。
          </li>
          <li>
            其它设备调用 API：将 <code>.env.local</code> 中 <code>VITE_CHAT_API_URL</code> 改为{" "}
            <code>http://&lt;本机IP&gt;:8787/api/chat</code>（仅当需要在另一台机器跑前端时）。
          </li>
          <li>SolidWorks / CAD 插件桥仍只监听本机，不可跨机器直连。</li>
          <li>
            远程改完代码后，打开「关于」页点「拉取并重启 t.ps1」，会先 git pull 再跑一体化启动（约 1–3 分钟）。
          </li>
        </ol>
      </section>
    </div>
  );
}
