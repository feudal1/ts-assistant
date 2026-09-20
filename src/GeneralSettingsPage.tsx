import { useCallback, useEffect, useMemo, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";
import type { OpenAtLoginSettings } from "./electronApiTypes";
import { kiraDownload, onKiraDownloadProgress } from "./kiraApi";
import { readKiraProjectPath, writeKiraProjectPath } from "./kiraSettings";
import { readChili3dProjectPath, writeChili3dProjectPath } from "./chili3dSettings";

export default function GeneralSettingsPage() {
  const [openAtLogin, setOpenAtLogin] = useState<OpenAtLoginSettings | null>(null);
  const [openAtLoginBusy, setOpenAtLoginBusy] = useState(false);
  const [openAtLoginError, setOpenAtLoginError] = useState("");

  const electronApi = useMemo(() => getElectronApi(), []);

  const [kiraInput, setKiraInput] = useState("");
  const [kiraBusy, setKiraBusy] = useState(false);
  const [kiraMessage, setKiraMessage] = useState("");
  const [kiraDownloading, setKiraDownloading] = useState(false);
  const [kiraDownloadMessage, setKiraDownloadMessage] = useState("");
  /** 浏览器端没有文件夹选择对话框：手填服务器上的下载目标文件夹 */
  const [kiraDownloadDir, setKiraDownloadDir] = useState("");

  const [chili3dInput, setChili3dInput] = useState("");
  const [chili3dBusy, setChili3dBusy] = useState(false);
  const [chili3dMessage, setChili3dMessage] = useState("");

  // 输入框只在挂载时用已保存值初始化一次，之后不覆盖用户正在编辑的内容
  useEffect(() => {
    void readKiraProjectPath().then((value) => setKiraInput(value));
    void readChili3dProjectPath().then((value) => setChili3dInput(value));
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

  // 镜像下载 KiraAI：桌面版选文件夹 → 主进程 git clone；浏览器端手填服务器上的
  // 目标文件夹 → chat-proxy 执行同样的镜像克隆。完成后自动填入地址
  const downloadKiraFromMirror = useCallback(async () => {
    if (kiraDownloading) return;
    let parentDir = "";
    if (electronApi?.kiraDownload) {
      try {
        const picked = await electronApi.openDirectory?.({
          title: "选择下载 KiraAI 的目标文件夹",
          defaultPath: kiraInput || undefined,
        });
        if (!picked) return; // 用户取消
        parentDir = picked;
      } catch {
        return;
      }
    } else {
      parentDir = kiraDownloadDir.trim();
      if (!parentDir) return;
    }
    setKiraDownloading(true);
    setKiraDownloadMessage("正在准备下载…");
    const offProgress = onKiraDownloadProgress((progress) => {
      setKiraDownloadMessage(
        progress.percent != null
          ? `${progress.message} ${progress.percent}%`
          : progress.message,
      );
    });
    try {
      const result = await kiraDownload({ parentDir });
      setKiraDownloadMessage(result.message);
      if (result.success && result.projectPath) setKiraInput(result.projectPath);
    } catch (err) {
      setKiraDownloadMessage(`下载失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      offProgress();
      setKiraDownloading(false);
    }
  }, [electronApi, kiraDownloading, kiraInput, kiraDownloadDir]);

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

  const browseChili3dFolder = useCallback(async () => {
    if (!electronApi?.openDirectory) return;
    try {
      const picked = await electronApi.openDirectory({
        title: "选择 Chili3D 本地项目文件夹",
        defaultPath: chili3dInput || undefined,
      });
      if (picked) setChili3dInput(picked);
    } catch {
      /* 用户取消或失败时保留原输入 */
    }
  }, [electronApi, chili3dInput]);

  const saveChili3dProjectPath = useCallback(async () => {
    if (chili3dBusy) return;
    setChili3dBusy(true);
    setChili3dMessage("");
    const trimmed = chili3dInput.trim();
    try {
      // 保存前校验目录里确有 Chili3D 产物（项目根含 dist\index.html，或直接选 dist 目录）；
      // 浏览器预览跳过校验
      if (trimmed && electronApi?.pathJoin && electronApi?.pathExists) {
        const distIndex = await electronApi.pathJoin(trimmed, "dist", "index.html");
        const rootIndex = await electronApi.pathJoin(trimmed, "index.html");
        if (!(await electronApi.pathExists(distIndex)) && !(await electronApi.pathExists(rootIndex))) {
          setChili3dMessage(
            `该目录下没有 dist\\index.html，请确认是 Chili3D 项目根目录或 dist 目录：${trimmed}`,
          );
          setChili3dBusy(false);
          return;
        }
      }
      await writeChili3dProjectPath(trimmed);
      setChili3dMessage(
        trimmed
          ? "已保存，主导航「菜单 → 工作流」显示「Chili3D」页；进入页面时会自动启动本地服务。"
          : "已清除，主导航不再显示「Chili3D」页。",
      );
    } catch (err) {
      setChili3dMessage(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setChili3dBusy(false);
    }
  }, [chili3dBusy, chili3dInput, electronApi]);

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
          「启动 KiraAI」按钮也会使用该目录下的 venv，后台无窗口运行，日志在 KiraAI 页显示。留空保存则隐藏该页面。
        </div>
        <div className="about-form-row" style={{ marginTop: 8 }}>
          {electronApi ? (
            <button
              type="button"
              className="btn"
              disabled={kiraDownloading || !electronApi.kiraDownload}
              title="选一个文件夹，从 GitHub 加速镜像克隆官方仓库（xxynet/KiraAI）"
              onClick={() => void downloadKiraFromMirror()}
            >
              {kiraDownloading ? "下载中…" : "镜像下载 KiraAI…"}
            </button>
          ) : (
            <>
              <input
                type="text"
                value={kiraDownloadDir}
                onChange={(event) => setKiraDownloadDir(event.target.value)}
                placeholder="下载目标文件夹（服务器上的路径，如 C:\code）"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="btn"
                disabled={kiraDownloading || !kiraDownloadDir.trim()}
                title="克隆官方仓库到上述文件夹下的 KiraAI 子目录（在服务器上执行）"
                onClick={() => void downloadKiraFromMirror()}
              >
                {kiraDownloading ? "下载中…" : "镜像下载 KiraAI…"}
              </button>
            </>
          )}
          <span className="about-muted">
            {electronApi
              ? "没有本地 KiraAI？选个文件夹，自动从加速镜像下载官方仓库到其下的 KiraAI 子目录。"
              : "没有本地 KiraAI？填服务器上的目标文件夹，自动从加速镜像下载官方仓库到其下的 KiraAI 子目录。"}
          </span>
        </div>
        {kiraDownloadMessage ? (
          <div className="about-muted" style={{ marginTop: 6 }}>
            {kiraDownloadMessage}
          </div>
        ) : null}
        {kiraMessage ? (
          <div className="about-muted" style={{ marginTop: 6 }}>
            {kiraMessage}
          </div>
        ) : null}
      </section>

      <section className="about-card">
        <h3>Chili3D</h3>
        <div className="about-form-row">
          <label htmlFor="chili3d-project-path">本地项目地址</label>
          <input
            id="chili3d-project-path"
            type="text"
            value={chili3dInput}
            onChange={(event) => setChili3dInput(event.target.value)}
            placeholder="例如 C:\othercode\chili3d-0.7.0"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="btn" disabled={!electronApi?.openDirectory} onClick={() => void browseChili3dFolder()}>
            浏览…
          </button>
          <button type="button" className="btn" disabled={chili3dBusy} onClick={() => void saveChili3dProjectPath()}>
            {chili3dBusy ? "保存中…" : "保存"}
          </button>
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          配置 Chili3D 项目根目录（需含 dist\index.html，也可直接选 dist 目录）后，
          主导航「菜单 → 工作流」才会显示「Chili3D」页。不修改 Chili3D 源代码：
          进入页面时由应用内置静态服务托管其 dist 产物并在iframe 中打开。留空保存则隐藏该页面。
        </div>
        {chili3dMessage ? (
          <div className="about-muted" style={{ marginTop: 6 }}>
            {chili3dMessage}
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
