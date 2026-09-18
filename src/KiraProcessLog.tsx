import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { getElectronApi } from "./electronApi";

const POLL_MS = 1200;

const wrapStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  minHeight: 0,
  width: "100%",
  textAlign: "left",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  flexWrap: "wrap",
  marginBottom: 6,
  color: "#606266",
  fontSize: 12,
};

const boxStyle: CSSProperties = {
  margin: 0,
  padding: 10,
  fontSize: 12,
  lineHeight: 1.45,
  fontFamily: "Consolas, ui-monospace, monospace",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  border: "1px solid #e5e6eb",
  borderRadius: 8,
  overflowX: "hidden",
  overflowY: "auto",
  background: "#1e1e1e",
  color: "#d4d4d4",
  flex: 1,
  minHeight: 0,
};

type Props = {
  projectPath: string;
  /** 未启动页用较大高度；嵌入 WebUI 时用较矮的底栏 */
  height?: number;
};

export default function KiraProcessLog({ projectPath, height = 220 }: Props) {
  const [content, setContent] = useState("");
  const [exists, setExists] = useState(false);
  const [hint, setHint] = useState("");
  const [clearing, setClearing] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const prevLenRef = useRef(0);

  const refresh = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.kiraReadLog) {
      setHint("需要桌面版才能读取 KiraAI 日志");
      return;
    }
    try {
      const result = await api.kiraReadLog({ projectPath });
      setExists(result.exists);
      setContent(result.content);
    } catch (err) {
      setHint(`读取日志失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [projectPath]);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const grew = content.length > prevLenRef.current;
    prevLenRef.current = content.length;
    if (!grew) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 80) el.scrollTop = el.scrollHeight;
  }, [content]);

  const display = useMemo(() => {
    if (!exists) return "（还没有日志：点「启动 KiraAI」后，进程输出会显示在这里）";
    return content.trim() ? content : "（日志为空）";
  }, [content, exists]);

  const copyAll = useCallback(async () => {
    if (!content.trim()) {
      setHint("当前日志为空");
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      setHint("已复制日志");
    } catch {
      setHint("复制失败");
    }
  }, [content]);

  const clearLog = useCallback(async () => {
    const api = getElectronApi();
    if (!api?.kiraClearLog) return;
    setClearing(true);
    try {
      const res = await api.kiraClearLog({ projectPath });
      setHint(res.ok ? "已清空日志" : `清空失败：${res.error ?? "未知错误"}`);
      void refresh();
    } finally {
      setClearing(false);
    }
  }, [projectPath, refresh]);

  return (
    <div style={{ ...wrapStyle, height, maxHeight: height }}>
      <div style={headerStyle}>
        <span style={{ fontWeight: 600, color: "#303133" }}>KiraAI 日志</span>
        <span>后台启动，不弹终端</span>
        <button type="button" className="btn" onClick={() => void refresh()}>
          刷新
        </button>
        <button type="button" className="btn" disabled={!content.trim()} onClick={() => void copyAll()}>
          复制
        </button>
        <button type="button" className="btn" disabled={clearing || !exists} onClick={() => void clearLog()}>
          {clearing ? "清空中…" : "清空"}
        </button>
        {hint ? <span>{hint}</span> : null}
      </div>
      <div ref={boxRef} style={boxStyle}>
        {display}
      </div>
    </div>
  );
}
