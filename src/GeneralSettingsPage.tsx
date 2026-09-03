import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { OpenAtLoginSettings } from "./electronApiTypes";
import { readKiraProjectPath, writeKiraProjectPath } from "./kiraSettings";

export default function GeneralSettingsPage() {
  const [openAtLogin, setOpenAtLogin] = useState<OpenAtLoginSettings | null>(null);
  const [openAtLoginBusy, setOpenAtLoginBusy] = useState(false);
  const [openAtLoginError, setOpenAtLoginError] = useState("");

  const electronApi = useMemo(() => getElectronApi(), []);

  const [kiraInput, setKiraInput] = useState("");
  const [kiraBusy, setKiraBusy] = useState(false);
  const [kiraMessage, setKiraMessage] = useState("");

  // 输入框只在挂载时用已保存值初始化一次，之后不覆盖用户正在编辑的内容
  useEffect(() => {
    void readKiraProjectPath().then((value) => setKiraInput(value));
  }, []);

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

  const browseKiraFolder = useCallback(async () => {
    if (!electronApi?.openDirectory) return;
    try {
      const picked = await electronApi.openDirectory({
        title: "选择 KiraAI 本地项目文件夹",
        defaultPath: kiraInput || undefined,
      });
      if (picked) setKiraInput(picked);
    } catch {
      /* 用户取消或失败时保留原输入 */
    }
  }, [electronApi, kiraInput]);

  const saveKiraProjectPath = useCallback(async () => {
    if (kiraBusy) return;
    setKiraBusy(true);
    setKiraMessage("");
    const trimmed = kiraInput.trim();
    try {
      // 保存前校验目录里确有 KiraAI 的 main.py（浏览器预览跳过校验）
      if (trimmed && electronApi?.pathJoin && electronApi?.pathExists) {
        const mainPy = await electronApi.pathJoin(trimmed, "main.py");
        if (!(await electronApi.pathExists(mainPy))) {
          setKiraMessage(`该目录下没有 main.py，请确认是 KiraAI 项目根目录：${trimmed}`);
          setKiraBusy(false);
          return;
        }
      }
      await writeKiraProjectPath(trimmed);
      setKiraMessage(
        trimmed
          ? "已保存，主导航显示「KiraAI」页。"
          : "已清除，主导航不再显示「KiraAI」页。",
      );
    } catch (err) {
      setKiraMessage(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setKiraBusy(false);
    }
  }, [electronApi, kiraBusy, kiraInput]);

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page">
      <h2>通用设置</h2>
      <p className="toolbar-muted">
        工作项目助手的常规选项。开关即改即生效，无需重启应用。
      </p>

      <section className="about-card">
        <h3>KiraAI</h3>
        <div className="about-form-row">
          <label htmlFor="kira-project-path">本地项目地址</label>
          <input
            id="kira-project-path"
            type="text"
            value={kiraInput}
            onChange={(event) => setKiraInput(event.target.value)}
            placeholder="例如 E:\code\KiraAI"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn" disabled={!electronApi?.openDirectory} onClick={() => void browseKiraFolder()}>
            浏览…
          </button>
          <button type="button" className="btn" disabled={kiraBusy} onClick={() => void saveKiraProjectPath()}>
            {kiraBusy ? "保存中…" : "保存"}
          </button>
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          配置 KiraAI 项目根目录（含 main.py）后，主导航才会显示「KiraAI」页；
          「启动 KiraAI」按钮也会使用该目录下的 venv。留空保存则隐藏该页面。
        </div>
        {kiraMessage ? (
          <div className="about-muted" style={{ marginTop: 6 }}>
            {kiraMessage}
          </div>
        ) : null}
      </section>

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
