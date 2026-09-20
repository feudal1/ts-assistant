import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { openUrlInDefaultBrowser } from "./electronApi";
import { kiraControlAvailable, kiraRestart, kiraStart, kiraWebUiBase } from "./kiraApi";
import { useKiraProjectPath } from "./kiraSettings";
import { requestRootTab } from "./rootTabs";
import KiraProcessLog from "./KiraProcessLog";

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

/** iframe 外层加 relative，让重启按钮浮在嵌入页右下角 */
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

/** 探测 KiraAI 是否在运行（no-cors 请求：连得上就算在线，不关心响应内容）。
 * 浏览器经 Vite 访问时 KiraAI 与 Vite 同机，基地址用当前主机名。 */
async function probeKira(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    await fetch(`${kiraWebUiBase()}/`, { mode: "no-cors", signal: controller.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

/**
 * KiraAI 数字人控制台：iframe 内嵌本机 KiraAI WebUI。
 * 仅当通用设置里配置了 KiraAI 本地项目地址后才启用本页。
 * 前提：KiraAI 以 --disable-webui-auth 启动（一键启动按钮即带此参数），
 * 其前端会自动静默登录，iframe 里不需要手动输入访问令牌。
 */
export default function KiraConsolePage() {
  const projectPath = useKiraProjectPath();
  const [kiraRunning, setKiraRunning] = useState<boolean | null>(null);
  const [startMessage, setStartMessage] = useState("");
  const [restartMessage, setRestartMessage] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [iframeEpoch, setIframeEpoch] = useState(0);

  const start = useCallback(async () => {
    setKiraRunning(await probeKira());
  }, []);

  useEffect(() => {
    start();
  }, [start]);

  useEffect(() => {
    setStartMessage("");
  }, [projectPath]);

  // KiraAI 未启动时每 8 秒自动重试
  useEffect(() => {
    if (kiraRunning !== false) return;
    const timer = setInterval(start, 8000);
    return () => clearInterval(timer);
  }, [kiraRunning, start]);

  const startKira = useCallback(async () => {
    if (!kiraControlAvailable() || !projectPath) return;
    setStartMessage("正在启动 KiraAI…");
    try {
      const result = await kiraStart({ projectPath });
      setStartMessage(result.message);
    } catch (err) {
      setStartMessage(`启动失败：${err instanceof Error ? err.message : String(err)}`);
    }
    void start();
  }, [projectPath, start]);

  const restartKira = useCallback(async () => {
    if (!kiraControlAvailable() || restarting) return;
    setRestarting(true);
    setRestartMessage("正在结束 KiraAI 进程…");
    try {
      const result = await kiraRestart({ projectPath });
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
    // 等旧进程下线、新进程上线（最多 60 秒），然后刷新内嵌页面
    let sawDown = false;
    for (let i = 1; i <= 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const up = await probeKira();
      setRestartMessage(`等待 KiraAI 重新上线…${i}s`);
      if (!up) sawDown = true;
      else if (sawDown) break;
    }
    setIframeEpoch((n) => n + 1);
    setRestartMessage(sawDown ? "" : "未观察到 KiraAI 下线，重启结果未确认。");
    setRestarting(false);
    setKiraRunning(true);
  }, [projectPath, restarting]);

  // 未配置本地项目地址：不显示 KiraAI 页面，引导去通用设置
  if (!projectPath) {
    return (
      <div style={placeholderStyle}>
        <div style={{ fontSize: 18, fontWeight: 600, color: "#303133" }}>
          KiraAI 页面未启用
        </div>
        <div>在「通用设置」中配置 KiraAI 的本地项目地址后，才会显示本页面。</div>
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
      {kiraRunning === false ? (
        <div style={placeholderStyle}>
          <div style={{ fontSize: 18, fontWeight: 600, color: "#303133" }}>
            KiraAI 未启动
          </div>
          <div>启动后本页面会自动加载（每 8 秒自动探测）。进程在后台跑，日志见下方。</div>
          <div style={buttonRowStyle}>
            {kiraControlAvailable() ? (
              <button type="button" style={primaryButtonStyle} onClick={() => void startKira()}>
                启动 KiraAI
              </button>
            ) : null}
            <button
              type="button"
              style={buttonStyle}
              onClick={() => openUrlInDefaultBrowser(kiraWebUiBase())}
            >
              在浏览器打开
            </button>
          </div>
          {startMessage ? (
            <div style={{ fontSize: 13 }}>{startMessage}</div>
          ) : null}
          <div style={{ fontSize: 12 }}>项目地址：{projectPath}</div>
          <div style={{ width: "100%", maxWidth: 960, marginTop: 12, height: 260 }}>
            <KiraProcessLog projectPath={projectPath} height={260} />
          </div>
        </div>
      ) : (
        <div style={fillWrapperStyle}>
          <div style={iframeWrapperStyle}>
            <iframe key={iframeEpoch} src={kiraWebUiBase()} title="KiraAI" style={fillElementStyle} />
            <button
              type="button"
              style={restartButtonStyle}
              disabled={restarting}
              title="结束 KiraAI 进程并重新拉起"
              onClick={() => void restartKira()}
            >
              {restarting ? "重启中…" : "重启"}
            </button>
            {restartMessage ? <div style={restartBarStyle}>{restartMessage}</div> : null}
          </div>
          <div style={{ flexShrink: 0, padding: "8px 12px 12px" }}>
            <KiraProcessLog projectPath={projectPath} height={160} />
          </div>
        </div>
      )}
    </div>
  );
}
