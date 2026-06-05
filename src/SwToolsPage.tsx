import { useCallback, useEffect, useMemo, useState } from "react";
import { swCallTool, isSwBridgeAvailable, swListTools } from "./swMcpClient";
import type { SwCommandBridgeResult, SwMcpToolInfo } from "./electronApiTypes";
import {
  findSwCommandSkillByToolName,
  formatSwDocTypes,
} from "./swCommandSkills";

export default function SwToolsPage() {
  const [tools, setTools] = useState<SwMcpToolInfo[]>([]);
  const [selectedName, setSelectedName] = useState("");
  const [argsText, setArgsText] = useState("{}");
  const [status, setStatus] = useState("");
  const [lastResult, setLastResult] = useState<SwCommandBridgeResult | null>(
    null,
  );

  const selectedSkill = useMemo(
    () => findSwCommandSkillByToolName(selectedName),
    [selectedName],
  );

  const refresh = useCallback(async () => {
    if (!isSwBridgeAvailable()) {
      setStatus("当前无法连接 SolidWorks 桥（无 Electron 且无本机代理）。");
      setTools([]);
      return;
    }
    setStatus("正在拉取工具列表…");
    try {
      const list = await swListTools();
      setTools(list);
      setStatus(`已加载 ${list.length} 个工具`);
      setSelectedName((prev) => {
        if (prev && list.some((x) => x.name === prev)) {
          return prev;
        }
        return list[0]?.name ?? "";
      });
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
      setTools([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const runTool = useCallback(async () => {
    if (!selectedName.trim()) {
      setStatus("请选择工具名");
      return;
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(argsText || "{}") as Record<string, unknown>;
    } catch {
      setStatus("arguments 不是合法 JSON");
      return;
    }
    setStatus(`正在调用 ${selectedName}…`);
    try {
      const res = await swCallTool(selectedName.trim(), parsed, {
        userInitiated: true,
      });
      setLastResult(res);
      setStatus(
        res.success ? res.message || "成功" : res.message || "调用失败",
      );
    } catch (e) {
      setLastResult(null);
      setStatus(e instanceof Error ? e.message : String(e));
    }
  }, [argsText, selectedName]);

  if (!isSwBridgeAvailable()) {
    return (
      <div className="workflow-shell">
        <p className="toolbar-muted">
          通过本机 HTTP 调用 SolidWorks 插件命令桥（默认{" "}
          <code>http://127.0.0.1:8789</code>，与工具栏入队同一类方式）。任选其一：
        </p>
        <ul className="toolbar-muted" style={{ marginTop: "0.5rem" }}>
          <li>
            <code>npm run dev</code> 使用自动打开的 Electron 窗口；或
          </li>
          <li>
            <code>npm run dev:web+sw</code>：浏览器 + <code>chat-proxy</code>（8787）转发至插件
            8789。
          </li>
        </ul>
      </div>
    );
  }

  return (
    <div className="workflow-shell">
      <header className="header-panel workflow-toolbar">
        <button type="button" className="primary" onClick={() => void refresh()}>
          刷新工具列表
        </button>
        <span className="toolbar-muted">{status}</span>
      </header>

      <div className="main-split">
        <aside className="side-list" style={{ maxWidth: 360 }}>
          <ul>
            {tools.map((t) => (
              <li
                key={t.name}
                className={t.name === selectedName ? "active" : ""}
                onClick={() => setSelectedName(t.name)}
                title={t.description}
              >
                {t.name}
              </li>
            ))}
          </ul>
          {tools.length === 0 && !status.startsWith("正在") ? (
            <p
              className="toolbar-muted"
              style={{ padding: "8px 12px", fontSize: 12 }}
            >
              列表为空时：请确认 SolidWorks 已运行且插件已加载（本机 HTTP 8789）；可点「刷新」重试。
            </p>
          ) : null}
        </aside>

        <section className="detail-panel">
          {selectedName ? (
            <>
              <h3 style={{ marginTop: 0 }}>{selectedName}</h3>
              <p className="toolbar-muted">
                {tools.find((x) => x.name === selectedName)?.description ?? ""}
              </p>
              {selectedSkill ? (
                <div
                  className="toolbar-muted"
                  style={{
                    marginTop: "0.75rem",
                    padding: "10px 12px",
                    background: "#f8fafc",
                    borderRadius: 6,
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                >
                  <strong style={{ color: "#334155" }}>Skill 元数据（TS）</strong>
                  <div style={{ marginTop: 6 }}>
                    界面名：{selectedSkill.name} · 键名：
                    <code>{selectedSkill.localizedName}</code>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    适用文档：{formatSwDocTypes(selectedSkill.documentTypes)}
                  </div>
                  <div style={{ marginTop: 4 }}>{selectedSkill.tooltip}</div>
                </div>
              ) : null}
              <h4>inputSchema</h4>
              <pre
                style={{
                  fontSize: 12,
                  overflow: "auto",
                  maxHeight: 180,
                  background: "#f6f6f6",
                  padding: 8,
                }}
              >
                {JSON.stringify(
                  tools.find((x) => x.name === selectedName)?.inputSchema ??
                    {},
                  null,
                  2,
                )}
              </pre>
              <h4>arguments（JSON）</h4>
              <textarea
                style={{ width: "100%", minHeight: 120, fontFamily: "monospace" }}
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                spellCheck={false}
              />
              <p>
                <button type="button" className="primary" onClick={() => void runTool()}>
                  call_tool
                </button>
              </p>
            </>
          ) : (
            <p className="toolbar-muted">请从左侧选择工具</p>
          )}

          {lastResult ? (
            <>
              <h4>上次响应</h4>
              <pre
                style={{
                  fontSize: 12,
                  overflow: "auto",
                  maxHeight: 320,
                  background: "#f0f8ff",
                  padding: 8,
                }}
              >
                {JSON.stringify(lastResult, null, 2)}
              </pre>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
