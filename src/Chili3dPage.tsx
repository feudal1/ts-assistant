import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { getElectronApi, openUrlInDefaultBrowser } from "./electronApi";
import { useChili3dProjectPath } from "./chili3dSettings";
import { requestRootTab } from "./rootTabs";

const CHILI3D_BASE = "http://127.0.0.1:5273";

/** 填满 .root-main（flex 列布局）的剩余空间，跟随窗口伸缩 */
const fillWrapperStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  display: "flex",
  flexDirection: "column",
};

const fillElementStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  border: "none",
  display: "block",
  backgroundColor: "#fff",
};

const placeholderStyle: CSSProperties = {
  ...fillWrapperStyle,
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  color: "#909399",
  padding: 24,
  textAlign: "center",
};

const buttonRowStyle: CSSProperties = {
  display: "flex",
  gap: 10,
  justifyContent: "center",
  flexWrap: "wrap",
  marginTop: 8,
};

const buttonStyle: CSSProperties = {
  padding: "7px 16px",
  borderRadius: 6,
  border: "1px solid #d9dfe8",
  backgroundColor: "#fff",
  color: "#303133",
  font: "inherit",
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  backgroundColor: "#2563eb",
  borderColor: "#2563eb",
  color: "#fff",
};

/** iframe 外层加 relative，让服务按钮浮在嵌入页右下角 */
const iframeWrapperStyle: CSSProperties = {
  ...fillWrapperStyle,
  position: "relative",
};

const restartButtonStyle: CSSProperties = {
  position: "absolute",
  right: 16,
  bottom: 16,
  zIndex: 10,
  padding: "6px 14px",
  borderRadius: 6,
  border: "1px solid #d9dfe8",
  backgroundColor: "rgba(255, 255, 255, 0.92)",
  color: "#303133",
  font: "inherit",
  cursor: "pointer",
};

const restartBarStyle: CSSProperties = {
  position: "absolute",
  left: "50%",
  bottom: 16,
  transform: "translateX(-50%)",
  zIndex: 10,
  maxWidth: "70%",
  padding: "6px 14px",
  borderRadius: 6,
  backgroundColor: "rgba(48, 49, 51, 0.85)",
  color: "#fff",
  fontSize: 13,
  textAlign: "center",
};

/** 探测本机 Chili3D 静态服务是否在运行（no-cors 请求：连得上就算在线，不关心响应内容） */
async function probeChili3d(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    await fetch(`${CHILI3D_BASE}/`, { mode: "no-cors", signal: controller.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

/**
 * Chili3D 三维建模：iframe 内嵌本机 Chili3D Web 应用（OpenCascade WASM）。
 * 不修改 Chili3D 源代码——主进程用内置静态服务器直接托管其 dist 产物，
 * 仅当通用设置里配置了 Chili3D 本地项目地址后才启用本页。
 */
export default function Chili3dPage() {
  const projectPath = useChili3dProjectPath();
  const [running, setRunning] = useState<boolean | null>(null);
  const [startMessage, setStartMessage] = useState("");
  const [restartMessage, setRestartMessage] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [iframeEpoch, setIframeEpoch] = useState(0);

  const probe = useCallback(async () => {
    setRunning(await probeChili3d());
  }, []);

  useEffect(() => {
    probe();
  }, [probe]);

  useEffect(() => {
    setStartMessage("");
  }, [projectPath]);

  // 服务未启动时每 8 秒自动重试
  useEffect(() => {
    if (running !== false) return;
    const timer = setInterval(probe, 8000);
    return () => clearInterval(timer);
  }, [running, probe]);

  const startServe = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.chili3dServe || !projectPath) return;
    setStartMessage("正在启动 Chili3D 本地服务…");
    try {
      const result = await api.chili3dServe({ projectPath });
      setStartMessage(result.message);
    } catch (err) {
      setStartMessage(`启动失败：${err instanceof Error ? err.message : String(err)}`);
    }
    void probe();
  }, [projectPath, probe]);

  const restartServe = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.chili3dServe || restarting) return;
    setRestarting(true);
    setRestartMessage("正在重启 Chili3D 本地服务…");
    try {
      const result = await api.chili3dServe({ projectPath });
      if (!result.success) {
        setRestartMessage(result.message);
        setRestarting(false);
        return;
      }
    } catch (err) {
      setRestartMessage(`重启失败：${err instanceof Error ? err.message : String(err)}`);
      setRestarting(false);
      return;
    }
    setIframeEpoch((n) => n + 1);
    setRestartMessage("");
    setRestarting(false);
    setRunning(true);
  }, [projectPath, restarting]);

  // 未配置本地项目地址：不显示 Chili3D 页面，引导去通用设置
  if (!projectPath) {
    return (
      <div style={placeholderStyle}>
        <div style={{ fontSize: 18, fontWeight: 600, color: "#303133" }}>
          Chili3D 页面未启用
        </div>
        <div>在「通用设置」中配置 Chili3D 的本地项目地址后，才会显示本页面。</div>
        <div style={buttonRowStyle}>
          <button
            type="button"
            style={primaryButtonStyle}
            onClick={() => requestRootTab("generalSettings")}
          >
            打开通用设置
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={fillWrapperStyle}>
      {running === false ? (
        <div style={placeholderStyle}>
          <div style={{ fontSize: 18, fontWeight: 600, color: "#303133" }}>
            Chili3D 服务未启动
          </div>
          <div>启动后本页面会自动加载（每 8 秒自动探测）。</div>
          <div style={buttonRowStyle}>
            {getElectronApi()?.chili3dServe ? (
              <button type="button" style={primaryButtonStyle} onClick={() => void startServe()}>
                启动本地服务
              </button>
            ) : null}
            <button
              type="button"
              style={buttonStyle}
              onClick={() => openUrlInDefaultBrowser(CHILI3D_BASE)}
            >
              在浏览器打开
            </button>
          </div>
          {startMessage ? (
            <div style={{ fontSize: 13 }}>{startMessage}</div>
          ) : null}
          <div style={{ fontSize: 12 }}>项目地址：{projectPath}</div>
        </div>
      ) : (
        <div style={iframeWrapperStyle}>
          <iframe key={iframeEpoch} src={CHILI3D_BASE} title="Chili3D" style={fillElementStyle} />
          <button
            type="button"
            style={restartButtonStyle}
            disabled={restarting}
            title="重启托管 Chili3D 产物的本地静态服务并刷新页面"
            onClick={() => void restartServe()}
          >
            {restarting ? "重启中…" : "重启服务"}
          </button>
          {restartMessage ? <div style={restartBarStyle}>{restartMessage}</div> : null}
        </div>
      )}
    </div>
  );
}
