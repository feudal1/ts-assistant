import { useCallback, useEffect, useState, type CSSProperties } from "react";

const PAGE_URL = "http://127.0.0.1:8876/";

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
  color: "#5c6b7a",
  padding: 24,
  textAlign: "center",
};

const buttonStyle: CSSProperties = {
  padding: "7px 16px",
  borderRadius: 6,
  border: "1px solid #0f6e6e",
  backgroundColor: "#0f6e6e",
  color: "#fff",
  font: "inherit",
  cursor: "pointer",
};

type Status = "starting" | "ok" | "down";

export default function RadarTeachPage() {
  const [status, setStatus] = useState<Status>("starting");
  const [message, setMessage] = useState("正在启动雷达示教服务…");
  const [epoch, setEpoch] = useState(0);

  const start = useCallback(async () => {
    setStatus("starting");
    setMessage("正在启动雷达示教服务…");
    try {
      const res = await fetch("/api/radar-teach/start", { method: "POST" });
      const data = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || !data.ok) {
        setStatus("down");
        setMessage(data.message || "启动失败");
        return;
      }
      setStatus("ok");
      setEpoch((n) => n + 1);
    } catch (err) {
      setStatus("down");
      setMessage(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void start();
  }, [start]);

  if (status !== "ok") {
    return (
      <div style={placeholderStyle}>
        <div>{message}</div>
        {status === "down" ? (
          <button type="button" style={buttonStyle} onClick={() => void start()}>
            重新启动
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div style={fillWrapperStyle}>
      <iframe key={epoch} src={PAGE_URL} title="雷达避让示教" style={fillElementStyle} />
    </div>
  );
}
