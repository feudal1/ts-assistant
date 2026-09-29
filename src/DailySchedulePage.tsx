import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DAILY_SCHEDULE_DIR_CANDIDATES,
  OPTIONAL_SCHEDULE_ITEMS,
  SCHEDULE_CATEGORY_COLORS,
  SCHEDULE_CATEGORY_LABELS,
  dateWeekdayLabel,
  defaultSchedule,
  loadDailySchedule,
  optionalItemToScheduleItem,
  saveDailySchedule,
  shiftDateStr,
  sortScheduleItems,
  todayDateStr,
  type DailySchedule,
  type OptionalScheduleItem,
  type ScheduleCategory,
  type ScheduleItem,
  type ScheduleTransport,
} from "./dailyScheduleModel";

/**
 * 日程表页：读 <my_data>/daily_schedule/YYYY-MM-DD.json（ZCode 会话每天生成），
 * 页面看进度、勾完成、手动加删条目；没有当天文件时可以一键套默认模板。
 * Electron 端直读文件，浏览器 web 版走 chat-proxy 的 /api/daily-schedule，写的是同一份文件。
 */

/** 站内静态推荐清单：给「看动漫」时段挑片用，也可以在 ZCode 会话里让我现推 */
const ANIME_RECOMMEND_GROUPS: { label: string; reason: string; items: [string, string][] }[] = [
  {
    label: "和约会大作战气质最近",
    reason: "精灵 / 学院 / 战斗后宫，看完约战动画还想续上的选这里",
    items: [
      ["精灵使的剑舞", "同样是「精灵+契约+学院」，男主收精灵的后宫战斗番，约战味最正"],
      ["学战都市 Asterisk", "学院战斗大会 + 多位女主角，群像后宫推进"],
      ["落第骑士英雄谭", "学院战斗 + 主线单推恋爱，节奏爽快不磨叽"],
    ],
  },
  {
    label: "galgame 玩家特供",
    reason: "题材就是 galgame / 由 galgame 改编，玩约战的人会心一笑",
    items: [
      ["只有神知道的世界", "galgame 玩家用「攻略法」攻略现实女生，双厨狂喜"],
      ["路人女主的养成方法", "同人 galgame 社制作本篇，业界梗密集"],
      ["圣诞之吻 SS", "恋爱游戏改编，一位女主一条线，分线感十足"],
      ["白色相簿2", "Leaf 游戏改编，三角关系剧情向巅峰（致郁预警）"],
      ["CLANNAD", "Key 社名作改编，前半学园后半催泪，值得长线看完"],
    ],
  },
  {
    label: "恋爱喜剧下饭",
    reason: "晚上轻松看，不用动脑子也能笑出来",
    items: [
      ["五等分的新娘", "五胞胎姐妹，更像在「选哪条线」的恋爱喜剧"],
      ["败犬女主太多了", "新后宫喜剧，全员败犬节奏欢乐"],
      ["租借女友", "租赁女朋友设定，画面制作在线"],
      ["青春猪头少年不会梦到兔女郎学姐", "恋爱+一点超设定，台词质量很高"],
      ["辉夜大小姐想让我告白", "高智商恋爱攻防喜剧"],
      ["更衣人偶坠入爱河", "cosplay 题材恋爱喜剧，制作精良"],
      ["出包王女 DARKNESS", "后宫喜剧老牌经典，纯娱乐向"],
    ],
  },
];

const ANIME_TIP = "约战 galgame 推完当前线后，可以接《约会大作战 凛绪轮回 HD》（含 Rine 崩坏）补真结局线。";

function timeLabel(item: ScheduleItem): string {
  return item.end ? `${item.start} – ${item.end}` : item.start || "不限时";
}

export default function DailySchedulePage() {
  const [date, setDate] = useState(todayDateStr);
  const [transport, setTransport] = useState<ScheduleTransport | null>(null);
  const [schedule, setSchedule] = useState<DailySchedule | null>(null);
  const [exists, setExists] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  // 新增条目表单
  const [formOpen, setFormOpen] = useState(false);
  const [fStart, setFStart] = useState("");
  const [fEnd, setFEnd] = useState("");
  const [fTitle, setFTitle] = useState("");
  const [fNote, setFNote] = useState("");
  const [fCat, setFCat] = useState<ScheduleCategory>("study");

  const flash = useCallback((ok: boolean, text: string) => {
    setStatus({ ok, text });
    window.setTimeout(() => setStatus(null), 5000);
  }, []);

  const load = useCallback(async (targetDate: string) => {
    try {
      const got = await loadDailySchedule(targetDate);
      setSchedule(got.schedule);
      setExists(got.exists);
      setTransport(got.transport);
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load(date);
  }, [date, load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => void load(date), 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, date, load]);

  /** 改动前重读磁盘/接口，避免覆盖 ZCode 刚生成的日程 */
  const mutate = useCallback(
    async (fn: (fresh: DailySchedule) => DailySchedule) => {
      try {
        const fresh = await loadDailySchedule(date);
        const next = fn(fresh.schedule);
        next.date = date;
        next.generatedAt = fresh.schedule.generatedAt ?? new Date().toISOString();
        const used = await saveDailySchedule(next);
        setTransport(used);
        await load(date);
      } catch (err) {
        flash(false, err instanceof Error ? err.message : String(err));
      }
    },
    [date, flash, load],
  );

  const applyTemplate = useCallback(async () => {
    try {
      const used = await saveDailySchedule(defaultSchedule(date));
      setTransport(used);
      await load(date);
      flash(true, "已按默认模板生成今天的日程");
    } catch (err) {
      flash(false, err instanceof Error ? err.message : String(err));
    }
  }, [date, flash, load]);

  const toggleDone = useCallback(
    (index: number) => {
      void mutate((fresh) => {
        const items = sortScheduleItems(fresh.items).map((it, i) => (i === index ? { ...it, done: !it.done } : it));
        return { ...fresh, items };
      });
    },
    [mutate],
  );

  const removeItem = useCallback(
    (index: number) => {
      void mutate((fresh) => {
        const items = sortScheduleItems(fresh.items).filter((_, i) => i !== index);
        return { ...fresh, items };
      });
    },
    [mutate],
  );

  const addItem = useCallback(() => {
    const title = fTitle.trim();
    if (!title) {
      flash(false, "事项标题不能为空");
      return;
    }
    const item: ScheduleItem = {
      start: fStart,
      end: fEnd || undefined,
      title,
      category: fCat,
      note: fNote.trim() || undefined,
    };
    setFormOpen(false);
    setFStart("");
    setFEnd("");
    setFTitle("");
    setFNote("");
    void mutate((fresh) => ({ ...fresh, items: sortScheduleItems([...fresh.items, item]) }));
  }, [fCat, fEnd, fNote, fStart, fTitle, flash, mutate]);

  /** 从「可选项目」一键加入：若表单已填开始时间则按时长推结束时间，否则不限时并把时长写入备注 */
  const addOptional = useCallback(
    (opt: OptionalScheduleItem) => {
      const item = optionalItemToScheduleItem(opt, fStart.trim());
      void mutate((fresh) => ({ ...fresh, items: sortScheduleItems([...fresh.items, item]) }));
      flash(true, `已加入可选项目：${opt.title}（${opt.durationHours} 小时）`);
    },
    [fStart, flash, mutate],
  );

  const items = useMemo(() => (schedule ? sortScheduleItems(schedule.items) : []), [schedule]);
  const doneCount = items.filter((it) => it.done).length;
  const progressPct = items.length ? Math.round((doneCount / items.length) * 100) : 0;
  const isToday = date === todayDateStr();
  const filePathLabel = transport?.path ?? transport?.dir ?? "";

  return (
    <div className="part-drawing-page mate-annotation-page">
      <header className="part-drawing-header">
        <div>
          <h1 className="part-drawing-title">日程表</h1>
          <p className="part-drawing-subtitle">
            一天一份日程文件，在 ZCode 会话里说「生成今天日程表」即可写入；
            {transport ? (
              <span
                style={{
                  background: transport.kind === "http" ? "#0891b2" : "#7c3aed",
                  color: "#fff",
                  borderRadius: 6,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                {transport.kind === "http" ? "Web 接口" : "本地文件"}
              </span>
            ) : null}
            <span style={{ fontFamily: "monospace", color: "#64748b" }}>{filePathLabel}</span>
          </p>
        </div>
        <div className="part-drawing-actions" style={{ alignItems: "center" }}>
          {status ? <span style={{ fontSize: 12, color: status.ok ? "#166534" : "#b91c1c" }}>{status.text}</span> : null}
          <label style={{ fontSize: 12, color: "#334155" }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} /> 自动刷新
          </label>
          <button type="button" className="part-drawing-btn" onClick={() => void load(date)}>
            刷新
          </button>
        </div>
      </header>

      <div style={{ maxWidth: 980, margin: "0 auto", width: "100%", padding: "0 12px 16px", display: "grid", gap: 12, overflowY: "auto" }}>
        {loadError ? (
          <section className="mate-annotation-preview" style={{ border: "1px dashed #ef4444" }}>
            <h2 className="mate-annotation-preview-title">读不到日程数据</h2>
            <p style={{ fontSize: 12, color: "#b91c1c", margin: "4px 0 8px" }}>
              {loadError}。web 版依赖 chat-proxy(8787) 的 /api/daily-schedule 接口，请确认服务已启动后点「刷新」。
            </p>
          </section>
        ) : null}

        <section className="mate-annotation-preview" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="part-drawing-btn" onClick={() => setDate(shiftDateStr(date, -1))} title="前一天">
            ◀
          </button>
          <input
            type="date"
            className="part-drawing-search"
            style={{ width: 160 }}
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
          <button type="button" className="part-drawing-btn" onClick={() => setDate(shiftDateStr(date, 1))} title="后一天">
            ▶
          </button>
          {!isToday ? (
            <button type="button" className="part-drawing-btn" onClick={() => setDate(todayDateStr())}>
              回到今天
            </button>
          ) : null}
          <span style={{ fontSize: 13, color: "#334155", fontWeight: 700 }}>
            {date} {dateWeekdayLabel(date)}
          </span>
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 12, color: "#475569" }}>
            完成 {doneCount}/{items.length}（{progressPct}%）
          </span>
          <div style={{ width: 120, height: 6, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
            <div style={{ width: `${progressPct}%`, height: "100%", background: "#16a34a", transition: "width .2s" }} />
          </div>
        </section>

        {!exists && !loadError ? (
          <section className="mate-annotation-preview" style={{ border: "1px dashed #f59e0b" }}>
            <h2 className="mate-annotation-preview-title">这一天还没有日程文件</h2>
            <p style={{ fontSize: 12, color: "#475569", margin: "4px 0 8px" }}>
              可以在 ZCode 会话里说「<b>生成今天日程表</b>」让 AI 按你的作息写一份；也可以直接套用默认模板
              （上午线性代数/概率论、机器学习，下午散步一小时，晚上动漫 + 约会大作战 galgame）。
            </p>
            <button type="button" className="part-drawing-btn" onClick={() => void applyTemplate()}>
              按默认模板生成
            </button>
          </section>
        ) : null}

        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">
            时间轴
            {schedule?.summary ? <span className="mate-annotation-preview-meta">{schedule.summary}</span> : null}
            {schedule?.generatedBy ? (
              <span className="mate-annotation-preview-meta">
                {schedule.generatedBy === "zcode" ? "ZCode 生成" : schedule.generatedBy === "template" ? "默认模板" : "手动维护"}
              </span>
            ) : null}
          </h2>
          {items.length === 0 ? (
            <p className="mate-annotation-preview-empty">
              还没有条目。套用默认模板，或在 ZCode 里说「生成今天日程表」，也可以在下方手动添加。
            </p>
          ) : (
            <ul className="mate-face-legend" style={{ flexDirection: "column", alignItems: "stretch", maxHeight: "48vh", overflow: "auto" }}>
              {items.map((item, index) => (
                <li key={`${item.start}-${item.title}-${index}`} style={{ alignItems: "flex-start" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(item.done)}
                    onChange={() => toggleDone(index)}
                    title={item.done ? "标记为未完成" : "标记为已完成"}
                    style={{ marginTop: 2 }}
                  />
                  <span style={{ fontFamily: "monospace", fontSize: 11, color: "#64748b", flexShrink: 0, minWidth: 84 }}>
                    {timeLabel(item)}
                  </span>
                  <span style={{ flex: 1, fontSize: 12 }}>
                    <span
                      style={{
                        background: SCHEDULE_CATEGORY_COLORS[item.category],
                        color: "#fff",
                        borderRadius: 6,
                        padding: "1px 6px",
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      {SCHEDULE_CATEGORY_LABELS[item.category]}
                    </span>
                    <strong style={{ marginLeft: 6, textDecoration: item.done ? "line-through" : "none", color: item.done ? "#94a3b8" : "inherit" }}>
                      {item.title}
                    </strong>
                    {item.note ? <div style={{ color: "#475569", marginTop: 2, fontSize: 11 }}>{item.note}</div> : null}
                  </span>
                  <button
                    type="button"
                    className="part-drawing-btn"
                    style={{ fontSize: 12, flexShrink: 0 }}
                    onClick={() => removeItem(index)}
                    title="删除该条目"
                  >
                    删除
                  </button>
                </li>
              ))}
            </ul>
          )}
          {formOpen ? (
            <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input type="time" className="part-drawing-search" style={{ width: 110 }} value={fStart} onChange={(e) => setFStart(e.target.value)} />
                <input type="time" className="part-drawing-search" style={{ width: 110 }} value={fEnd} onChange={(e) => setFEnd(e.target.value)} />
                <select
                  className="part-drawing-search"
                  style={{ width: 90 }}
                  value={fCat}
                  onChange={(e) => setFCat(e.target.value as ScheduleCategory)}
                >
                  {(Object.keys(SCHEDULE_CATEGORY_LABELS) as ScheduleCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {SCHEDULE_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
                <input
                  className="part-drawing-search"
                  style={{ flex: 1, minWidth: 180 }}
                  value={fTitle}
                  onChange={(e) => setFTitle(e.target.value)}
                  placeholder="事项，如：学习 · 线性代数"
                />
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="part-drawing-search"
                  style={{ flex: 1 }}
                  value={fNote}
                  onChange={(e) => setFNote(e.target.value)}
                  placeholder="备注（可选）"
                />
                <button type="button" className="part-drawing-btn" onClick={addItem}>
                  保存条目
                </button>
                <button type="button" className="part-drawing-btn" onClick={() => setFormOpen(false)}>
                  取消
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button type="button" className="part-drawing-btn" onClick={() => setFormOpen(true)}>
                + 添加条目
              </button>
              <button
                type="button"
                className="part-drawing-btn"
                onClick={() => {
                  if (window.confirm("用默认模板覆盖这一天已有的日程？")) void applyTemplate();
                }}
              >
                重新套默认模板
              </button>
            </div>
          )}
        </section>

        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">可选项目</h2>
          <p style={{ fontSize: 12, color: "#475569", margin: "0 0 8px" }}>
            备选事项，点「加入日程」写入当天时间轴。若上方表单已填开始时间，会按时长自动推结束时间；否则以不限时加入并把时长写进备注。
          </p>
          {OPTIONAL_SCHEDULE_ITEMS.length === 0 ? (
            <p className="mate-annotation-preview-empty">暂无可选项目。</p>
          ) : (
            <ul className="mate-face-legend" style={{ flexDirection: "column", alignItems: "stretch" }}>
              {OPTIONAL_SCHEDULE_ITEMS.map((opt) => (
                <li key={opt.title} style={{ alignItems: "center" }}>
                  <span
                    style={{
                      background: SCHEDULE_CATEGORY_COLORS[opt.category],
                      color: "#fff",
                      borderRadius: 6,
                      padding: "1px 6px",
                      fontSize: 11,
                      fontWeight: 700,
                      flexShrink: 0,
                    }}
                  >
                    {SCHEDULE_CATEGORY_LABELS[opt.category]}
                  </span>
                  <span style={{ flex: 1, fontSize: 12 }}>
                    <strong>{opt.title}</strong>
                    <span style={{ marginLeft: 8, color: "#0f766e", fontWeight: 700 }}>{opt.durationHours} 小时</span>
                    {opt.note ? <span style={{ marginLeft: 8, color: "#64748b" }}>{opt.note}</span> : null}
                  </span>
                  <button
                    type="button"
                    className="part-drawing-btn"
                    style={{ fontSize: 12, flexShrink: 0 }}
                    onClick={() => addOptional(opt)}
                    title="加入当天时间轴"
                  >
                    加入日程
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mate-annotation-preview">
          <h2 className="mate-annotation-preview-title">今晚看什么 · 动漫推荐</h2>
          <div style={{ display: "grid", gap: 10 }}>
            {ANIME_RECOMMEND_GROUPS.map((group) => (
              <div key={group.label}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                  {group.label}
                  <span style={{ fontWeight: 400, color: "#64748b", marginLeft: 8 }}>{group.reason}</span>
                </div>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18, display: "grid", gap: 3 }}>
                  {group.items.map(([name, why]) => (
                    <li key={name} style={{ fontSize: 12, color: "#334155" }}>
                      <b>《{name}》</b>
                      <span style={{ color: "#475569" }}> — {why}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <div style={{ fontSize: 12, color: "#7c3aed", background: "#f5f3ff", borderRadius: 8, padding: "6px 10px" }}>{ANIME_TIP}</div>
          </div>
        </section>

        <details className="mate-annotation-preview">
          <summary style={{ cursor: "pointer", fontWeight: 700 }}>给 ZCode 会话：日程文件格式（生成「今天日程表」用）</summary>
          <p style={{ fontSize: 12, color: "#475569", margin: "8px 0 4px" }}>
            目录：<code>{transport?.dir || DAILY_SCHEDULE_DIR_CANDIDATES.join(" / ")}</code>（候选：{DAILY_SCHEDULE_DIR_CANDIDATES.join(" / ")}），
            文件名 <code>YYYY-MM-DD.json</code>。生成时按下面格式整体写入即可，页面会自动刷出来；<code>generatedBy</code> 写 <code>zcode</code>。
          </p>
          <pre
            style={{
              background: "#0f172a",
              color: "#e2e8f0",
              borderRadius: 8,
              padding: "10px 12px",
              fontSize: 12,
              overflowX: "auto",
              margin: "8px 0 4px",
            }}
          >{JSON.stringify(defaultSchedule(todayDateStr()), null, 2)}</pre>
        </details>
      </div>
    </div>
  );
}
