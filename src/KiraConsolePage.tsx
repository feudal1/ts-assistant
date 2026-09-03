import { useCallback, useEffect, useState, type CSSProperties } from "react";

const KIRA_BASE = "http://127.0.0.1:5267";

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

/** 探测本机 KiraAI 是否在运行（no-cors 请求：连得上就算在线，不关心响应内容） */
async function probeKira(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    await fetch(`${KIRA_BASE}/`, { mode: "no-cors", signal: controller.signal });
    clearTimeout(timer);
    return true;
  } catch {
    return false;
  }
}

/**
 * KiraAI 数字人控制台：iframe 内嵌本机 KiraAI WebUI。
 * 前提：KiraAI 以 --disable-webui-auth 启动（见 bin\kira.bat），
 * 其前端会自动静默登录，iframe 里不需要手动输入访问令牌。
 */
export default function KiraConsolePage() {
  const [kiraRunning, setKiraRunning] = useState<boolean | null>(null);

  const start = useCallback(async () => {
    setKiraRunning(await probeKira());
  }, []);

  useEffect(() => {
    start();
  }, [start]);

  // KiraAI 未启动时每 8 秒自动重试
  useEffect(() => {
    if (kiraRunning !== false) return;
    const timer = setInterval(start, 8000);
    return () => clearInterval(timer);
  }, [kiraRunning, start]);

  return (
    <div style={fillWrapperStyle}>
      {kiraRunning === false ? (
        <div
          style={{
            ...fillWrapperStyle,
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            color: "#909399",
          }}
        >
          <div style={{ fontSize: 18, fontWeight: 600, color: "#303133" }}>
            KiraAI 未启动
          </div>
          <div>在终端运行 kira 启动后，本页面会自动加载。</div>
        </div>
      ) : (
        <iframe src={KIRA_BASE} title="KiraAI" style={fillElementStyle} />
      )}
    </div>
  );
}
