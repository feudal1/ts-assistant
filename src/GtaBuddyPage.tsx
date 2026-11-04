import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getGameBuddyChatHistoryApiUrl } from "./chatProxyUrl";

/**
 * GTA陪玩页：看 GTA5 剧情模式（game-dev gta5-story 走 game-buddy 8809 大脑）的对话历史。
 * 正本在 game-buddy 的 app/chat_history.jsonl（time/role/text/source），8797 按来源过滤，
 * chat-proxy 透传 /api/game-buddy/chat-history。玩家文字走全局输入窗（Ctrl+Alt+G），
 * AI 回包走 aiped 心跳，两边都会带上 source=gta5-story。
 * 2026-11-04 之前的旧记录没标 source（当时各游戏混在一起没法区分），这里看不到。
 */

type GtaChatEntry = { time: string; role: string; text: string; source?: string };

type ChatHistoryResp = {
  ok: boolean;
  online: boolean;
  entries: GtaChatEntry[];
  message?: string;
};

const POLL_MS = 10000;
const SOURCE = "gta5-story";
const LIMIT = 500;

function fmtHM(time: string): string {
  // time 形如 "2026-11-04 14:35:07"，冒泡里只显示时分秒
  return time.length >= 19 ? time.slice(11, 19) : time;
}

function StatusDot({ ok, label, sub }: { ok: boolean; label: string; sub?: string }) {
  return (
    <span title={sub || (ok ? "正常" : "未连接")} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "#8b949e" }}>
      <span style={{ width: 8, height: 8, borderRadius: 8, background: ok ? "#2da44e" : "#ccc", display: "inline-block" }} />
      {label}
    </span>
  );
}

export default function GtaBuddyPage() {
  const [entries, setEntries] = useState<GtaChatEntry[]>([]);
  const [online, setOnline] = useState(true);
  const [message, setMessage] = useState("");
  const [lastAt, setLastAt] = useState(0);
  const stickRef = useRef(true); // 用户往上翻历史时不要强行拽回底部
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(getGameBuddyChatHistoryApiUrl({ source: SOURCE, limit: LIMIT }), { cache: "no-store" });
      const data = (await res.json()) as ChatHistoryResp;
      if (!res.ok || !data?.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      setOnline(Boolean(data.online));
      setMessage(data.online ? "" : String(data.message || "game-buddy 不在线"));
      setEntries(Array.isArray(data.entries) ? data.entries : []);
      setLastAt(Date.now());
    } catch (error) {
      setOnline(false);
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  }, []);

  /** 按「YYYY-MM-DD」分组渲染，日期换了插一条分隔线 */
  const rows = useMemo(() => {
    const list: Array<{ kind: "day"; day: string } | { kind: "entry"; entry: GtaChatEntry }> = [];
    let lastDay = "";
    for (const entry of entries) {
      const day = (entry.time || "").slice(0, 10);
      if (day && day !== lastDay) {
        list.push({ kind: "day", day });
        lastDay = day;
      }
      list.push({ kind: "entry", entry });
    }
    return list;
  }, [entries]);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "10px 14px",
          borderBottom: "1px solid #2a2f3a",
          flexWrap: "wrap",
        }}
      >
        <b style={{ fontSize: 14 }}>GTA陪玩 · 对话历史</b>
        <StatusDot ok={online} label={online ? "game-buddy 在线" : "game-buddy 不在线"} sub={message || undefined} />
        <span style={{ fontSize: 12, color: "#8b949e" }}>只看 GTA5 剧情模式（gta5-story）最近 {LIMIT} 条</span>
        <button
          onClick={load}
          style={{
            padding: "3px 12px",
            fontSize: 12,
            cursor: "pointer",
            background: "#1f2430",
            color: "#e6e8eb",
            border: "1px solid #333a46",
            borderRadius: 6,
          }}
        >
          刷新
        </button>
        <span style={{ marginLeft: "auto", fontSize: 12, color: "#8b949e" }}>
          {lastAt ? `上次更新 ${new Date(lastAt).toLocaleTimeString("zh-CN", { hour12: false })} · 每 ${POLL_MS / 1000} 秒自动刷新` : "加载中…"}
        </span>
      </div>

      {!online && message ? (
        <div style={{ padding: "8px 14px", fontSize: 12, color: "#f85149", borderBottom: "1px solid #2a2f3a" }}>
          读不到对话正本：{message}（game-buddy 没起或在别的电脑上）
        </div>
      ) : null}

      <div
        ref={scrollRef}
        onScroll={onScroll}
        style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "14px 16px", background: "#14171a" }}
      >
        {entries.length === 0 ? (
          <div style={{ color: "#8b949e", fontSize: 13, lineHeight: 1.8, padding: "24px 8px" }}>
            还没有 GTA（gta5-story）来源的对话记录。
            <br />
            在 GTA5 里按 Ctrl+Alt+G 说话、AI 回话后，这里就会实时多出来。
            <br />
            <span style={{ fontSize: 12 }}>2026-11-04 之前的旧记录没标来源（当时求生之路/怪猎/GTA 混在一起），所以不在这里。</span>
          </div>
        ) : (
          rows.map((row) =>
            row.kind === "day" ? (
              <div key={`day-${row.day}`} style={{ textAlign: "center", margin: "14px 0 10px" }}>
                <span style={{ fontSize: 12, color: "#8b949e", background: "#1f2430", padding: "2px 12px", borderRadius: 10 }}>
                  {row.day}
                </span>
              </div>
            ) : (
              <div
                key={`${row.entry.time}-${row.entry.role}-${row.entry.text.slice(0, 12)}`}
                style={{ display: "flex", flexDirection: "column", alignItems: row.entry.role === "我" ? "flex-end" : "flex-start", margin: "6px 0" }}
              >
                <div style={{ fontSize: 11, color: "#8b949e", margin: "0 4px 2px" }}>
                  {row.entry.role} · {fmtHM(row.entry.time)}
                </div>
                <div
                  style={{
                    maxWidth: "78%",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    lineHeight: 1.55,
                    fontSize: 13,
                    padding: "7px 11px",
                    borderRadius: 10,
                    color: "#e6e8eb",
                    background: row.entry.role === "我" ? "#244a8f" : "#1f2430",
                    border: "1px solid",
                    borderColor: row.entry.role === "我" ? "#2f5cb8" : "#2a2f3a",
                  }}
                >
                  {row.entry.text}
                </div>
              </div>
            ),
          )
        )}
      </div>
    </div>
  );
}
