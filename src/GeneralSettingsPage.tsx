import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { OpenAtLoginSettings } from "./electronApiTypes";

export default function GeneralSettingsPage() {
  const [openAtLogin, setOpenAtLogin] = useState<OpenAtLoginSettings | null>(null);
  const [openAtLoginBusy, setOpenAtLoginBusy] = useState(false);
  const [openAtLoginError, setOpenAtLoginError] = useState("");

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

  useEffect(() => {
    void loadOpenAtLogin();
  }, [loadOpenAtLogin]);

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page">
      <h2>通用设置</h2>
      <p className="toolbar-muted">
        工作项目助手的常规选项。开关即改即生效，无需重启应用。
      </p>

      <section className="about-card">
        <h3>启动</h3>
        <table className="about-table">
          <tbody>
            <tr>
              <th>开机自启</th>
              <td>
                {!isElectron() ? (
                  <span className="about-muted">仅桌面版（Electron）支持，浏览器访问时不可用。</span>
                ) : openAtLogin ? (
                  <>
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
                  </>
                ) : (
                  <span className="about-muted">
                    正在读取开机自启状态…
                    {openAtLoginError ? <span className="about-error"> {openAtLoginError}</span> : null}
                  </span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  );
}
