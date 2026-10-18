import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { registerFeudal3dGamepadMenu } from "./feudal3dGamepad";
import {
  clearFeudal3dLog,
  feLogTimeText,
  getFeudal3dLog,
  subscribeFeudal3dLog,
  type Feudal3dLogRecord,
} from "./feudal3dLog";

/**
 * Feudal3D 日志页：全页覆盖在建模视图上，按钮打开、按钮返回。
 * 列出建模操作与「生成到 SolidWorks」结果（最新在前），点条目看完整内容，
 * 支持复制/清空，交互对齐 SW 插件日志页。
 */

const kindColor: Record<Feudal3dLogRecord["kind"], string> = {
  ok: "#15803d",
  error: "#b91c1c",
  info: "#475569",
};

const kindLabel: Record<Feudal3dLogRecord["kind"], string> = {
  ok: "成功",
  error: "失败",
  info: "操作",
};

export default function Feudal3dLogView(props: { onClose: () => void }) {
  const records = useSyncExternalStore(subscribeFeudal3dLog, getFeudal3dLog);
  const [detail, setDetail] = useState<Feudal3dLogRecord | null>(null);
  const [hint, setHint] = useState("");

  const copyAll = async () => {
    const text = records
      .map((r) => `[${feLogTimeText(r.time)}] ${r.title}${r.content ? `\n${r.content}` : ""}`)
      .join("\n\n");
    if (!text) {
      setHint("日志为空，无可复制内容");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setHint(`已复制 ${records.length} 条日志`);
    } catch {
      window.prompt("复制以下日志（Ctrl+C）：", text);
    }
  };

  const copyOne = async (r: Feudal3dLogRecord) => {
    const text = r.content ? `${r.title}\n${r.content}` : r.title;
    try {
      await navigator.clipboard.writeText(text);
      setHint(`已复制「${r.title}」`);
    } catch {
      window.prompt(`复制「${r.title}」日志（Ctrl+C）：`, text);
    }
  };

  const removeClear = () => {
    if (records.length === 0) return;
    if (!window.confirm(`清空全部 ${records.length} 条 Feudal3D 日志？`)) return;
    clearFeudal3dLog();
    setDetail(null);
    setHint("已清空日志");
  };

  const failCount = useMemo(() => records.filter((r) => r.kind === "error").length, [records]);

  useEffect(() => {
    const actions = [
      { id: "copy", label: "复制日志", group: "面板", run: () => { void copyAll(); } },
      { id: "clear", label: "清空日志", group: "面板", disabled: records.length === 0, run: removeClear },
      { id: "close", label: "返回建模", group: "面板", run: props.onClose },
    ];
    if (detail) {
      actions.push(
        { id: "detail-copy", label: "复制这条", group: "面板", run: () => { void copyOne(detail); } },
        { id: "detail-close", label: "关闭详情", group: "面板", run: () => setDetail(null) },
      );
    }
    records.forEach((record, index) => {
      actions.push({
        id: `row-${record.id}`,
        label: detail?.id === record.id ? `· ${record.title}` : record.title,
        group: "面板",
        run: () => setDetail(record),
      });
      void index;
    });
    return registerFeudal3dGamepadMenu("log", actions, { overlay: true });
  }, [records, detail, props.onClose]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 30,
        background: "#f2f4f8",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
      }}
    >
      {/* 顶栏 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flexWrap: "wrap",
          padding: "10px 14px",
          background: "#fff",
          borderBottom: "1px solid #d9dfe8",
        }}
      >
        <span style={{ fontWeight: 700, fontSize: 14 }}>Feudal3D 日志</span>
        <span style={{ fontSize: 12, color: "#6b7280" }}>
          {records.length} 条{failCount > 0 ? ` · 失败 ${failCount} 条` : ""}
        </span>
        <span style={{ fontSize: 12, color: "#909399", flex: 1, minWidth: 120 }}>{hint}</span>
        <button type="button" style={logBtnStyle} onClick={() => void copyAll()}>
          复制日志
        </button>
        <button
          type="button"
          style={{ ...logBtnStyle, ...(records.length === 0 ? disabledStyle : null) }}
          disabled={records.length === 0}
          onClick={removeClear}
        >
          清空日志
        </button>
        <button type="button" style={logPrimaryBtnStyle} onClick={props.onClose}>
          返回建模
        </button>
      </div>

      {/* 列表 */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "10px 14px" }}>
        {records.length === 0 ? (
          <div style={{ fontSize: 13, color: "#909399", padding: "16px 4px" }}>
            暂无日志。建模操作（拉伸 / 圆角 / 删除 / 撤销 / 重命名 / 重置）与「生成到 SolidWorks」的结果会记录在这里。
          </div>
        ) : (
          records.map((r) => (
            <div
              key={r.id}
              role="button"
              tabIndex={0}
              onClick={() => setDetail(r)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setDetail(r);
                }
              }}
              style={{
                display: "flex",
                alignItems: "baseline",
                gap: 10,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid #e5eaf1",
                background: "#fff",
                marginBottom: 6,
                cursor: "pointer",
              }}
              title="点击查看完整内容"
            >
              <span
                style={{
                  flexShrink: 0,
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "0 6px",
                  borderRadius: 999,
                  color: "#fff",
                  background: kindColor[r.kind],
                }}
              >
                {kindLabel[r.kind]}
              </span>
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#303133",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flex: "1 1 auto",
                  minWidth: 80,
                }}
              >
                {r.title}
              </span>
              <span style={{ fontSize: 11, color: "#909399", flexShrink: 0 }}>
                {feLogTimeText(r.time)}
              </span>
            </div>
          ))
        )}
      </div>

      {/* 详情弹窗 */}
      {detail ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="日志详情"
          onClick={() => setDetail(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 40,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            background: "rgba(0,0,0,.38)",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(760px, 92vw)",
              maxHeight: "78vh",
              display: "flex",
              flexDirection: "column",
              padding: 16,
              borderRadius: 12,
              background: "#fff",
              boxShadow: "0 16px 48px rgba(0,0,0,.28)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <strong style={{ color: kindColor[detail.kind] }}>{detail.title}</strong>
                <div style={{ fontSize: 12, color: "#909399", marginTop: 2 }}>
                  {kindLabel[detail.kind]} · {feLogTimeText(detail.time)}
                </div>
              </div>
              <button type="button" onClick={() => setDetail(null)}>
                关闭
              </button>
            </div>
            <div
              style={{
                marginTop: 10,
                padding: 12,
                flex: 1,
                minHeight: 120,
                overflow: "auto",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                border: "1px solid #e5e6eb",
                borderRadius: 8,
                background: "#fafafa",
                fontFamily: "Consolas, ui-monospace, monospace",
                fontSize: 13,
                lineHeight: 1.55,
              }}
            >
              {detail.content || "（无正文）"}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
              <button type="button" onClick={() => void copyOne(detail)}>
                复制
              </button>
              <button type="button" style={logPrimaryBtnStyle} onClick={() => setDetail(null)}>
                完成
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const logBtnStyle: CSSProperties = {
  padding: "6px 12px",
  borderRadius: 8,
  border: "1px solid #c9d2de",
  background: "#fff",
  color: "#303133",
  font: "inherit",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const logPrimaryBtnStyle: CSSProperties = {
  ...logBtnStyle,
  background: "#2563eb",
  borderColor: "#2563eb",
  color: "#fff",
  fontWeight: 600,
};

const disabledStyle: CSSProperties = {
  opacity: 0.5,
  cursor: "not-allowed",
};
