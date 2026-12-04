import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchChatApi } from "./chatProxyUrl";
import MarkdownContent from "./MarkdownContent";

type Air23 = { label: string; level: "sure" | "ok" | "adv" | "bad"; margin: number };

type FleetEquipment = {
  slotIndex?: number;
  equipmentId: number;
  name: string;
  cat: number;
  aa: number;
  improvement: number;
  proficiency: number;
  planes: number;
  maxPlanes: number;
  isPlane: boolean;
  airMin: number;
  airMax: number;
  fullAirMin: number;
  fullAirMax: number;
};

type FleetShip = {
  shipId: number;
  name: string;
  stypeName?: string;
  lv: number;
  cond: number | null;
  slots: FleetEquipment[];
  ex: FleetEquipment | null;
  airMin: number;
  airMax: number;
  fullAirMin: number;
  fullAirMax: number;
};

type FleetDeck = {
  deck: string;
  updated: string;
  ships: FleetShip[];
  airMin: number;
  airMax: number;
  fullAirMin: number;
  fullAirMax: number;
  air23: Air23;
  fullAir23: Air23;
};

type FleetPlan = {
  id: string;
  title: string;
  map: string;
  note: string;
  sourceDeck: string;
  createdAt: string;
  capturedAt: string;
  ships: FleetShip[];
  airMin: number;
  airMax: number;
  fullAirMin: number;
  fullAirMax: number;
  air23: Air23;
  fullAir23: Air23;
};

type FleetDoc = { id: string; file: string; title: string; content: string };

type FleetResponse = {
  ok: boolean;
  message?: string;
  captureAvailable: boolean;
  captureUpdated: string;
  decks: FleetDeck[];
  plans: FleetPlan[];
  docs: FleetDoc[];
  thresholds23: { enemyAirPower: number; advantage: number; supremacy: number };
};

const card: React.CSSProperties = {
  background: "#fff",
  border: "1px solid #d9e2ec",
  borderRadius: 10,
  boxShadow: "0 1px 2px rgba(15, 23, 42, 0.05)",
};

const smallBtn: React.CSSProperties = {
  border: "1px solid #c7d2e0",
  background: "#fff",
  color: "#243b53",
  borderRadius: 7,
  padding: "4px 10px",
  fontSize: 12,
  cursor: "pointer",
};

function fmtAir(min: number, max: number): string {
  return min === max ? String(max) : `${min}–${max}`;
}

function signed(v: number): string {
  return v >= 0 ? `+${v}` : String(v);
}

function badgeStyle(level: Air23["level"]): React.CSSProperties {
  const colors = {
    sure: { bg: "#dcfce7", fg: "#166534", bd: "#86efac" },
    ok: { bg: "#e0f2fe", fg: "#075985", bd: "#7dd3fc" },
    adv: { bg: "#fef3c7", fg: "#92400e", bd: "#fcd34d" },
    bad: { bg: "#fee2e2", fg: "#991b1b", bd: "#fca5a5" },
  }[level];
  return {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: 999,
    border: `1px solid ${colors.bd}`,
    background: colors.bg,
    color: colors.fg,
    fontSize: 12,
    fontWeight: 700,
    whiteSpace: "nowrap",
  };
}

function equipmentLabel(e: FleetEquipment): string {
  const star = e.improvement ? `★${e.improvement}` : "";
  const prof = e.proficiency ? ` 熟练${e.proficiency}` : "";
  return `${e.name}${star}${prof}`;
}

function planeCount(e: FleetEquipment): string {
  if (!e.isPlane) return "";
  return e.maxPlanes && e.maxPlanes !== e.planes ? `${e.planes}/${e.maxPlanes}机` : `${e.planes}机`;
}

function StatusBadge({ status }: { status?: Air23 }) {
  if (!status) return null;
  return <span style={badgeStyle(status.level)}>{status.label} {signed(status.margin)}</span>;
}

function ShipCards({ ships }: { ships: FleetShip[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))", gap: 10 }}>
      {ships.map((ship, idx) => (
        <div key={`${ship.name}-${idx}`} style={{ ...card, padding: "10px 12px" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, borderBottom: "1px solid #e5edf5", paddingBottom: 6 }}>
            <b style={{ fontSize: 14 }}>{idx + 1}. {ship.name}</b>
            <span style={{ fontSize: 12, color: "#52606d" }}>Lv{ship.lv}</span>
            {ship.cond != null ? <span style={{ fontSize: 12, color: ship.cond >= 50 ? "#0e9f6e" : "#9aa5b1" }}>cond{ship.cond}</span> : null}
            <span style={{ marginLeft: "auto", fontSize: 12, color: "#334e68", fontWeight: 700 }}>
              制空 {fmtAir(ship.airMin, ship.airMax)}
              {ship.fullAirMax !== ship.airMax || ship.fullAirMin !== ship.airMin ? ` / 满编 ${fmtAir(ship.fullAirMin, ship.fullAirMax)}` : ""}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingTop: 7 }}>
            {ship.slots.map((e) => (
              <div key={`${e.slotIndex}-${e.equipmentId}-${e.name}`} style={{ display: "grid", gridTemplateColumns: "24px 1fr auto auto", gap: 7, alignItems: "center", fontSize: 12 }}>
                <span style={{ color: "#9aa5b1" }}>{e.slotIndex === 99 ? "增" : e.slotIndex}</span>
                <span style={{ color: "#243b53", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={equipmentLabel(e)}>
                  {equipmentLabel(e)}
                </span>
                <span style={{ color: "#627d98", whiteSpace: "nowrap" }}>{planeCount(e)}</span>
                <span style={{ color: e.airMax ? "#0f609b" : "#b3bdc9", fontWeight: e.airMax ? 700 : 400, minWidth: 34, textAlign: "right" }}>
                  {e.airMax ? fmtAir(e.airMin, e.airMax) : "—"}
                </span>
              </div>
            ))}
            {ship.ex ? (
              <div style={{ display: "grid", gridTemplateColumns: "24px 1fr auto auto", gap: 7, alignItems: "center", fontSize: 12 }}>
                <span style={{ color: "#9aa5b1" }}>增</span>
                <span style={{ color: "#52606d", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>[补强] {equipmentLabel(ship.ex)}</span>
                <span />
                <span style={{ color: "#b3bdc9", minWidth: 34, textAlign: "right" }}>—</span>
              </div>
            ) : null}
            {!ship.slots.length && !ship.ex ? <span style={{ fontSize: 12, color: "#9aa5b1" }}>无装备/未捕获</span> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function KancolleFleetPage() {
  const [data, setData] = useState<FleetResponse | null>(null);
  const [error, setError] = useState("");
  const [deckNo, setDeckNo] = useState("1");
  const [planId, setPlanId] = useState("");
  const [docId, setDocId] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [planTitle, setPlanTitle] = useState("2-3 第一队记录");
  const [planMap, setPlanMap] = useState("2-3");
  const [lastLoadAt, setLastLoadAt] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await fetchChatApi("/api/kancolle-fleet", { cache: "no-store" });
      const json = (await res.json()) as FleetResponse;
      if (!res.ok || !json.ok) throw new Error(json.message || `HTTP ${res.status}`);
      setData(json);
      setError("");
      setLastLoadAt(Date.now());
      if (!planId && json.plans.length) setPlanId(json.plans[0].id);
      if (!docId && json.docs.length) setDocId(json.docs[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [docId, planId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  const selectedDeck = useMemo(
    () => data?.decks.find((d) => d.deck === deckNo) ?? data?.decks[0] ?? null,
    [data, deckNo],
  );
  const selectedPlan = useMemo(
    () => data?.plans.find((p) => p.id === planId) ?? data?.plans[0] ?? null,
    [data, planId],
  );
  const selectedDoc = useMemo(
    () => data?.docs.find((d) => d.id === docId) ?? data?.docs[0] ?? null,
    [data, docId],
  );

  const saveDeck = useCallback(async () => {
    if (!selectedDeck || saving) return;
    setSaving(true);
    setSaveMessage("");
    try {
      const res = await fetchChatApi("/api/kancolle-fleet/save-deck", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          deck: Number(selectedDeck.deck),
          title: planTitle.trim(),
          map: planMap.trim(),
          note: "从舰C配队页保存",
        }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; plan?: FleetPlan };
      if (!res.ok || !json.ok || !json.plan) throw new Error(json.message || `HTTP ${res.status}`);
      setPlanId(json.plan.id);
      setSaveMessage(`已保存：${json.plan.title}`);
      await load();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }, [load, planMap, planTitle, saving, selectedDeck]);

  const current23 = selectedDeck?.fullAir23;
  const supremacy = data?.thresholds23.supremacy ?? 162;
  const advantage = data?.thresholds23.advantage ?? 81;

  return (
    <div style={{ height: "100%", overflowY: "auto", background: "#f4f7fb", color: "#1f2933", padding: "12px 14px 24px" }}>
      <div style={{ maxWidth: 1440, margin: "0 auto", display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>舰C配队 · 制空记录</h2>
            <div style={{ fontSize: 12, color: "#627d98", marginTop: 3 }}>
              读手机捕获编队，按 kc-web/noro6 熟练度口径计算；满编值用历史最大搭载数修正掉机影响。
            </div>
          </div>
          <span style={{ marginLeft: "auto", fontSize: 12, color: "#7b8794" }}>
            捕获：{data?.captureUpdated || "无"} · 页面：{lastLoadAt ? new Date(lastLoadAt).toLocaleTimeString("zh-CN", { hour12: false }) : "加载中"}
          </span>
          <button type="button" style={smallBtn} onClick={() => void load()}>刷新</button>
        </div>

        {error ? <div style={{ ...card, padding: 10, color: "#991b1b", background: "#fff5f5" }}>接口错误：{error}</div> : null}

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
          <div style={{ ...card, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, color: "#627d98" }}>当前第{selectedDeck?.deck ?? "-"}队·现在机数</div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 2 }}>{selectedDeck ? fmtAir(selectedDeck.airMin, selectedDeck.airMax) : "—"}</div>
          </div>
          <div style={{ ...card, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, color: "#627d98" }}>满编出动制空</div>
            <div style={{ fontSize: 24, fontWeight: 800, marginTop: 2, color: "#0f609b" }}>{selectedDeck ? fmtAir(selectedDeck.fullAirMin, selectedDeck.fullAirMax) : "—"}</div>
          </div>
          <div style={{ ...card, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, color: "#627d98" }}>2-3 Boss 线</div>
            <div style={{ fontSize: 14, fontWeight: 700, marginTop: 5 }}>空优 {advantage} / 空确 {supremacy}</div>
            <div style={{ fontSize: 12, color: "#7b8794", marginTop: 2 }}>敌方制空约 54</div>
          </div>
          <div style={{ ...card, padding: "10px 12px" }}>
            <div style={{ fontSize: 12, color: "#627d98" }}>当前配置 2-3 判定</div>
            <div style={{ marginTop: 6 }}><StatusBadge status={current23} /></div>
            <div style={{ fontSize: 12, color: "#7b8794", marginTop: 5 }}>按满编、未计道中击坠</div>
          </div>
        </div>

        <section style={{ ...card, padding: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <b>当前捕获舰队</b>
            {(data?.decks ?? []).map((deck) => (
              <button
                key={deck.deck}
                type="button"
                style={{ ...smallBtn, background: deck.deck === selectedDeck?.deck ? "#0f609b" : "#fff", color: deck.deck === selectedDeck?.deck ? "#fff" : "#243b53" }}
                onClick={() => setDeckNo(deck.deck)}
              >
                第{deck.deck}队
              </button>
            ))}
            <span style={{ fontSize: 12, color: "#7b8794" }}>
              合计 {selectedDeck ? fmtAir(selectedDeck.airMin, selectedDeck.airMax) : "—"}
              {selectedDeck && (selectedDeck.fullAirMax !== selectedDeck.airMax || selectedDeck.fullAirMin !== selectedDeck.airMin)
                ? ` · 满编 ${fmtAir(selectedDeck.fullAirMin, selectedDeck.fullAirMax)}`
                : ""}
            </span>
            <StatusBadge status={selectedDeck?.fullAir23} />
          </div>

          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 7, padding: "8px 0 12px", borderTop: "1px dashed #d9e2ec" }}>
            <span style={{ fontSize: 12, color: "#627d98" }}>保存当前队：</span>
            <input value={planTitle} onChange={(e) => setPlanTitle(e.target.value)} style={{ border: "1px solid #c7d2e0", borderRadius: 6, padding: "4px 7px", fontSize: 12, width: 170 }} />
            <input value={planMap} onChange={(e) => setPlanMap(e.target.value)} style={{ border: "1px solid #c7d2e0", borderRadius: 6, padding: "4px 7px", fontSize: 12, width: 58 }} title="海域" />
            <button type="button" style={{ ...smallBtn, background: "#2563eb", borderColor: "#2563eb", color: "#fff" }} disabled={saving || !selectedDeck} onClick={() => void saveDeck()}>
              {saving ? "保存中…" : `保存第${selectedDeck?.deck ?? "-"}队`}
            </button>
            {saveMessage ? <span style={{ fontSize: 12, color: saveMessage.startsWith("已保存") ? "#166534" : "#991b1b" }}>{saveMessage}</span> : null}
          </div>

          {selectedDeck ? <ShipCards ships={selectedDeck.ships} /> : <div style={{ color: "#7b8794", fontSize: 13 }}>还没有捕获数据。打开舰C回一次母港，让手机捕获端更新。</div>}
        </section>

        <section style={{ ...card, padding: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <b>已存配队</b>
            <span style={{ fontSize: 12, color: "#7b8794" }}>保存在 feudalkancolle/userdata/fleet-plans.json（个人数据不进库）</span>
          </div>
          {data?.plans.length ? (
            <div style={{ display: "grid", gridTemplateColumns: "minmax(210px, 280px) 1fr", gap: 12, alignItems: "start" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                {data.plans.map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setPlanId(plan.id)}
                    style={{
                      ...smallBtn,
                      textAlign: "left",
                      padding: "8px 10px",
                      borderColor: plan.id === selectedPlan?.id ? "#2563eb" : "#c7d2e0",
                      background: plan.id === selectedPlan?.id ? "#eff6ff" : "#fff",
                    }}
                  >
                    <div style={{ fontWeight: 700 }}>{plan.title}</div>
                    <div style={{ fontSize: 11, color: "#627d98", marginTop: 3 }}>
                      {plan.map || "未标海域"} · 满编 {fmtAir(plan.fullAirMin, plan.fullAirMax)} · {plan.createdAt.slice(0, 10)}
                    </div>
                  </button>
                ))}
              </div>
              <div>
                {selectedPlan ? (
                  <>
                    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 9 }}>
                      <b>{selectedPlan.title}</b>
                      {selectedPlan.map === "2-3" ? <StatusBadge status={selectedPlan.fullAir23} /> : null}
                      {selectedPlan.map === "2-2" ? (
                        <span style={badgeStyle(selectedPlan.fullAirMin >= 81 ? "sure" : "bad")}>2-2空确 {signed(selectedPlan.fullAirMin - 81)}</span>
                      ) : null}
                      {selectedPlan.map === "3-3" ? (
                        <span style={badgeStyle(selectedPlan.fullAirMin >= 156 ? "sure" : "bad")}>3-3空确 {signed(selectedPlan.fullAirMin - 156)}</span>
                      ) : null}
                      {selectedPlan.map === "2-4" ? <span style={badgeStyle("ok")}>B/I无空战</span> : null}
                      <span style={{ fontSize: 12, color: "#627d98" }}>
                        现在机数 {fmtAir(selectedPlan.airMin, selectedPlan.airMax)} · 满编 {fmtAir(selectedPlan.fullAirMin, selectedPlan.fullAirMax)} · 捕获 {selectedPlan.capturedAt || "未知"}
                      </span>
                    </div>
                    {selectedPlan.note ? <div style={{ fontSize: 12, color: "#627d98", marginBottom: 8 }}>{selectedPlan.note}</div> : null}
                    <ShipCards ships={selectedPlan.ships} />
                  </>
                ) : null}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 13, color: "#7b8794" }}>还没有保存的方案。上面输入名字后点「保存第N队」。</div>
          )}
        </section>

        <section style={{ ...card, padding: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <b>配队文档</b>
            {(data?.docs ?? []).map((doc) => (
              <button
                key={doc.id}
                type="button"
                style={{ ...smallBtn, background: doc.id === selectedDoc?.id ? "#0f609b" : "#fff", color: doc.id === selectedDoc?.id ? "#fff" : "#243b53" }}
                onClick={() => setDocId(doc.id)}
              >
                {doc.title.replace(/^舰C\s*/, "").slice(0, 18)}
              </button>
            ))}
          </div>
          {selectedDoc ? (
            <>
              <div style={{ fontSize: 12, color: "#7b8794", marginBottom: 8 }}>{selectedDoc.file}</div>
              <MarkdownContent markdown={selectedDoc.content} />
            </>
          ) : (
            <div style={{ fontSize: 13, color: "#7b8794" }}>feudalkancolle/docs 下还没有 Markdown 文档。</div>
          )}
        </section>
      </div>
    </div>
  );
}
