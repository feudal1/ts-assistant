import { useCallback, useEffect, useState } from "react";
import { getElectronApi, isElectron } from "./electronApi";

export default function DistributionBuildButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const handleClick = useCallback(async () => {
    if (!isElectron()) {
      setMessage("仅桌面端可用");
      return;
    }
    const api = getElectronApi();
    if (!api?.buildDistributionAndCopy) {
      setMessage("API 未就绪");
      return;
    }
    setBusy(true);
    setMessage("打包中…");
    try {
      const result = await api.buildDistributionAndCopy();
      setMessage(result.success ? "已复制到剪贴板" : result.message);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(""), 4500);
    return () => clearTimeout(t);
  }, [message]);

  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleClick()}
        style={{
          padding: "2px 8px",
          fontSize: 12,
          lineHeight: 1.4,
          border: "1px solid #e5e6eb",
          borderRadius: 4,
          background: "#fff",
          cursor: busy ? "not-allowed" : "pointer",
          color: busy ? "#86909c" : "#1d2129",
        }}
      >
        {busy ? "打包中…" : "打包分发"}
      </button>
      {message ? (
        <span style={{ fontSize: 12, color: "#86909c" }}>{message}</span>
      ) : null}
    </div>
  );
}
