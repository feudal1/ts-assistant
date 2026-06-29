import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { OpenAtLoginSettings } from "./electronApiTypes";
import {
  describeUiRuntimeMode,
  detectUiRuntimeMode,
  fetchAccessInfo,
  resolveAccessInfoUrl,
  resolveViteDevLanUrls,
  type AccessInfo,
} from "./aboutAccessInfo";
import { fetchSwPluginHostInfo, type SwPluginHostInfo } from "./swMcpClient";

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

export default function AboutPage() {
  const [accessInfo, setAccessInfo] = useState<AccessInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [openAtLogin, setOpenAtLogin] = useState<OpenAtLoginSettings | null>(null);
  const [openAtLoginBusy, setOpenAtLoginBusy] = useState(false);
  const [openAtLoginError, setOpenAtLoginError] = useState("");
  const [swPluginInfo, setSwPluginInfo] = useState<SwPluginHostInfo | null>(null);

  const runtimeMode = useMemo(() => detectUiRuntimeMode(), []);
  const accessInfoUrl = useMemo(() => resolveAccessInfoUrl(), []);
  const electronApi = useMemo(() => getElectronApi(), []);

  const loadOpenAtLogin = useCallback(async () => {
    if (!isElectron() || !electronApi?.getOpenAtLogin) {
      setOpenAtLogin(null);
      return;
    }
    try {
      const settings = await electronApi.getOpenAtLogin();
      setOpenAtLogin(settings);
      setOpenAtLoginError("");
    } catch (err) {
      setOpenAtLoginError(err instanceof Error ? err.message : String(err));
    }
  }, [electronApi]);

  const toggleOpenAtLogin = useCallback(async () => {
    if (!electronApi?.setOpenAtLogin || openAtLoginBusy || openAtLogin == null) {
      return;
    }
    setOpenAtLoginBusy(true);
    setOpenAtLoginError("");
    try {
      const next = await electronApi.setOpenAtLogin(!openAtLogin.enabled);
      setOpenAtLogin(next);
    } catch (err) {
      setOpenAtLoginError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpenAtLoginBusy(false);
    }
  }, [electronApi, openAtLogin, openAtLoginBusy]);

  const load = useCallback(async () => {
    setRefreshing(true);
    setLoadError("");
    const [info, pluginInfo] = await Promise.all([
      fetchAccessInfo(),
      fetchSwPluginHostInfo(),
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
  }, [accessInfoUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadOpenAtLogin();
  }, [loadOpenAtLogin]);

  const viteLanUrls = useMemo(() => {
    if (!import.meta.env.DEV) return [];
    return resolveViteDevLanUrls(accessInfo?.lanAddresses ?? []);
  }, [accessInfo?.lanAddresses]);

  const chatProxy = accessInfo?.services.find((s) => s.id === "chat-proxy");

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page">
      <h2>关于</h2>
      <p className="toolbar-muted">
        工作项目助手整合 AI 对话、SolidWorks / CAXA / CAD 插件桥、流程大厅与出图管理等能力。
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
              <th>运行方式</th>
              <td>
                {describeUiRuntimeMode(runtimeMode)}
                {isElectron() ? "（推荐日常使用）" : null}
              </td>
            </tr>
            {isElectron() && openAtLogin ? (
              <tr>
                <th>开机自启</th>
                <td>
                  <label className="about-toggle">
                    <input
                      type="checkbox"
                      checked={openAtLogin.enabled}
                      disabled={openAtLoginBusy}
                      onChange={() => void toggleOpenAtLogin()}
                    />
                    <span>
                      {openAtLogin.enabled ? "已开启" : "未开启"}
                      {openAtLoginBusy ? "（保存中…）" : null}
                    </span>
                  </label>
                  <div className="about-muted" style={{ marginTop: 6 }}>
                    {openAtLogin.via === "startupShortcut"
                      ? "登录 Windows 后最小化运行 boot-start.ps1（等同 t.ps1 一体化启动）。"
                      : "通过系统登录项启动 Electron 应用。"}
                  </div>
                  {openAtLogin.startupShortcutPath ? (
                    <code className="about-inline-code" style={{ marginTop: 6, display: "inline-block" }}>
                      {openAtLogin.startupShortcutPath}
                    </code>
                  ) : null}
                  {openAtLoginError ? (
                    <p className="about-error" style={{ marginTop: 6 }}>
                      {openAtLoginError}
                    </p>
                  ) : null}
                </td>
              </tr>
            ) : null}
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
          <li>SolidWorks / CAXA / CAD 插件桥仍只监听本机，不可跨机器直连。</li>
        </ol>
      </section>
    </div>
  );
}
