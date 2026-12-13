import { useCallback, useEffect, useState, type CSSProperties } from "react";
import {
  buildModelOptions,
  fetchModelSettings,
  saveModelSettings,
  selectionToValue,
  valueToSelection,
  type ModelSelection,
  type ModelSettingsSnapshot,
} from "./modelSettingsApi";

/**
 * 模型切换下拉：出题三页、日奈页与自定义剧情页共用。
 * 自己拉 /api/model-settings（也可由父组件传 snapshot 共享一次探测）；
 * 切换即 PUT 保存到服务器，各页后端按这份选择调用。
 */
export default function ModelPicker({
  page,
  snapshot: externalSnapshot,
  onSnapshot,
  defaultLabel = "默认（云端自动降级）",
  style,
  selectStyle,
}: {
  page: "quiz" | "check" | "hina" | "story";
  /** 父组件已拉到的快照（设置页共用一次探测时传）；不传则自己拉 */
  snapshot?: ModelSettingsSnapshot | null;
  onSnapshot?: (snap: ModelSettingsSnapshot) => void;
  defaultLabel?: string;
  style?: CSSProperties;
  selectStyle?: CSSProperties;
}) {
  const [snap, setSnap] = useState<ModelSettingsSnapshot | null>(externalSnapshot ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (externalSnapshot != null) {
      setSnap(externalSnapshot);
      return;
    }
    let alive = true;
    let timer: number | undefined;
    const load = () => {
      void fetchModelSettings()
        .then((s) => {
          if (!alive) return;
          setError("");
          setSnap(s);
          // 初始探测也回传父级（如日奈页悬浮按钮要显示当前模型名）
          onSnapshot?.(s);
        })
        .catch((e) => {
          if (!alive) return;
          setError(e instanceof Error ? e.message : String(e));
          timer = window.setTimeout(load, 2000);
        });
    };
    load();
    return () => {
      alive = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [externalSnapshot, onSnapshot]);

  const current = snap ? selectionToValue(snap.settings[page]) : "default";
  const chainProvider = snap
    ? page === "quiz"
      ? snap.defaults.chainProvider
      : snap.defaults.hinaProvider
    : "云端"; // story 与日奈共用 ai.json 默认链，供应商标注同 hina
  const options = snap
    ? buildModelOptions(snap, defaultLabel, chainProvider, page === "quiz", page === "check")
    : // 拉不到设置（APK 里电脑不在同一个网/关机等）：不卡「加载中」，给默认项 + 错误提示
      [{ value: "default", label: error ? defaultLabel : "加载中…" }];
  // 之前选的模型已从本地服务删除/改名时，补一项避免下拉显示成空白
  const known = options.some((o) => o.value === current);
  if (snap && !known) {
    const anyLocal = snap.ollama.online || snap.lmstudio?.online;
    options.unshift({
      value: current,
      label: `${current}${anyLocal ? "" : "（本地服务离线）"}`,
    });
  }

  const change = useCallback(
    async (value: string) => {
      const sel: ModelSelection = valueToSelection(value);
      setSaving(true);
      setError("");
      try {
        const next = await saveModelSettings({ [page]: sel });
        setSnap(next);
        onSnapshot?.(next);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(false);
      }
    },
    [page, onSnapshot],
  );

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, ...style }}>
      <span style={{ fontSize: "0.85rem", color: "#5c6b7a" }}>模型</span>
      <select
        value={current}
        disabled={saving || !snap}
        onChange={(e) => void change(e.target.value)}
        style={{
          font: "inherit",
          fontSize: "0.85rem",
          padding: "4px 8px",
          borderRadius: 8,
          border: "1px solid #c8d2cc",
          background: "#fff",
          color: "#2f3a4a",
          maxWidth: 260,
          ...selectStyle,
        }}
      >
        {options.length ? (
          options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))
        ) : (
          <option value="default">加载中…</option>
        )}
      </select>
      {saving ? <span style={{ fontSize: "0.78rem", color: "#8a94a4" }}>保存中…</span> : null}
      {!saving && error ? (
        <span style={{ fontSize: "0.78rem", color: "#9b2c2c" }}>{error}</span>
      ) : null}
    </span>
  );
}
