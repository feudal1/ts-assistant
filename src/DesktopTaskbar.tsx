import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { getElectronApi, openUrlInDefaultBrowser } from "./electronApi";
import {
  getChatProxyOrigin,
  getGameBuddyActivityApiUrl,
  getGameBuddyAiBuddyApiUrl,
  getGameBuddyChatInputApiUrl,
  getGameBuddyIdleCamApiUrl,
  getGameBuddyIdleLookApiUrl,
  getGameBuddyRestartApiUrl,
  getGameBuddyStopApiUrl,
  getTaskbarNotifyApiUrl,
  getCursorQuotaApiUrl,
} from "./chatProxyUrl";
import type {
  TaskbarBattery,
  TaskbarMemory,
  TaskbarOpenWindow,
  TaskbarPinnedShortcut,
  TaskbarTrayIcon,
  TaskbarVolume,
} from "./electronApiTypes";
import { ROOT_NAV_ITEMS, ROOT_TAB_LABELS, isRootTabOpenAsPopup, type RootTab } from "./rootTabs";
import { pageIconUrl } from "./pageIcons";
import {
  SCHEDULE_CATEGORY_COLORS,
  defaultSchedule,
  loadDailySchedule,
  loadScheduleMeta,
  saveDailySchedule,
  saveScheduleGoals,
  type ScheduleLink,
  shiftDateStr,
  sortScheduleItems,
  todayDateStr,
  type DailySchedule,
} from "./dailyScheduleModel";
import { openRootTabAsPopup } from "./openRootTabAsPopup";
import { useClickVsDrag } from "./useClickVsDrag";
import "./desktopTaskbar.css";

/** 本应用自己的浏览器标签页（标题 = <页签名> · 工作项目助手 · <版本>）：
 *  按钮图标直接用仓库 page-icons 的 100px 原图，比浏览器 Favicons 库只存的 32px 清晰。 */
const OWN_TAB_LABELS = Object.entries(ROOT_TAB_LABELS) as [RootTab, string][];
function ownAppTabIcon(title: string): string | null {
  if (!title.includes("工作项目助手")) return null;
  for (const [tab, label] of OWN_TAB_LABELS) {
    if (title === label || title.startsWith(`${label} ·`) || title.startsWith(`${label}-`)) {
      return pageIconUrl(tab);
    }
  }
  return null;
}

function isPageMenuWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("menu") === "1";
  } catch {
    return false;
  }
}

function isVolumeWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("volume") === "1";
  } catch {
    return false;
  }
}

function isActivityWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("activity") === "1";
  } catch {
    return false;
  }
}

function isNotifyWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("notify") === "1";
  } catch {
    return false;
  }
}

function isScheduleWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("schedule") === "1";
  } catch {
    return false;
  }
}

/** 「HH:MM」→ 分钟数，解析不了返回 null */
function hhmmToMin(s: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((s ?? "").trim());
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

const SCHEDULE_WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"];

type ScheduleDayCell = {
  /** 当天 sort 后的下标（toggleDone 用） */
  index: number;
  item: DailySchedule["items"][number];
};

/** 日程表精简弹窗（?schedule=1，任务栏「日程」键唤出）：课程表式周网格，
 *  行=时间段、列=周一~周日（今天的列高亮），每天全同的时段合并成整行（午休那种），
 *  点格子勾选完成；不定时的条目聚在底部「不限时」行。
 *  底部「完整页」才进浏览器打开整页（可选项目/推荐那套都在那边）。Esc/× 关闭。 */
function SchedulePopup() {
  const [week, setWeek] = useState<DailySchedule[]>([]);
  const [weekReal, setWeekReal] = useState<boolean[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  /** 当期目标列表（goal.json）：头部逐条徽章，点击就地改（清空=删），+ 新增 */
  const [goals, setGoals] = useState<string[]>([]);
  const [goalEdit, setGoalEdit] = useState<{ index: number; text: string } | null>(null);
  /** 链接直达（goal.json links）：底部一排按钮，默认浏览器打开 */
  const [links, setLinks] = useState<ScheduleLink[]>([]);
  const today = todayDateStr();

  // 本周一~周日
  const todayDow = (new Date().getDay() + 6) % 7; // 0=周一
  const weekDates = Array.from({ length: 7 }, (_, i) => shiftDateStr(today, i - todayDow));

  const load = useCallback(async () => {
    try {
      const [meta, ...got] = await Promise.all([
        loadScheduleMeta(),
        ...weekDates.map((d) => loadDailySchedule(d)),
      ]);
      setGoals(meta.goals);
      setLinks(meta.links);
      // 没文件的日子用默认作息模板填满，课表永远有东西看；
      // 点格子勾完成会把当天模板落成正式文件
      setWeek(got.map((g) => (g.exists ? g.schedule : defaultSchedule(g.schedule.date))));
      setWeekReal(got.map((g) => g.exists));
      setLoaded(true);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    // weekDates 由 today 推出，只在跨天时变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const toggleDone = useCallback(
    (dayIdx: number, index: number) => {
      if (saving) return;
      setSaving(true);
      void (async () => {
        try {
          // 改动前重读，避免覆盖 ZCode 刚生成的日程；没文件的日子以模板为底落盘
          const fresh = await loadDailySchedule(weekDates[dayIdx]);
          const base = fresh.exists ? fresh.schedule : defaultSchedule(weekDates[dayIdx]);
          const items = sortScheduleItems(base.items).map((it, i) =>
            i === index ? { ...it, done: !it.done } : it,
          );
          await saveDailySchedule({ ...base, items });
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          setSaving(false);
        }
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [saving, today, load],
  );

  /** 目标徽章 Enter 落盘：index<长度=改（空文本=删），index==长度=新增 */
  const commitGoalEdit = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key === "Escape") {
      setGoalEdit(null);
      return;
    }
    if (event.key !== "Enter") return;
    const text = event.currentTarget.value.trim();
    const next = goals.slice();
    if (index < next.length) {
      if (text) next[index] = text;
      else next.splice(index, 1);
    } else if (text) {
      next.push(text);
    }
    void saveScheduleGoals(next).then((ok) => {
      if (ok) setGoals(next);
      setGoalEdit(null);
    });
  };

  // 每天的条目按时间排序，定时/不定时分桶
  const dayItems = week.map((sch) => sortScheduleItems(sch.items));
  const dayTimed: ScheduleDayCell[][] = dayItems.map((items) =>
    items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => hhmmToMin(item.start) != null),
  );
  const dayUntimed: ScheduleDayCell[][] = dayItems.map((items) =>
    items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => hhmmToMin(item.start) == null),
  );

  // 行 = 全周出现过的所有开始时间（去重排序）
  const rowStarts = [
    ...new Set(
      dayTimed.flat().map(({ item }) => item.start),
    ),
  ].sort();

  // 每行每列的格子：start -> day -> cells
  const cellsAt = (start: string, dayIdx: number) =>
    dayTimed[dayIdx]?.filter((c) => c.item.start === start) ?? [];

  // 全周每天同一时段只有一条且标题相同 → 合并整行（像「午休时间」）
  const rowMerged = (start: string): ScheduleDayCell | null => {
    const first = cellsAt(start, 0);
    if (first.length !== 1) return null;
    for (let d = 1; d < 7; d++) {
      const c = cellsAt(start, d);
      if (c.length !== 1 || c[0].item.title !== first[0].item.title) return null;
    }
    return first[0];
  };

  const hasAny = rowStarts.length > 0 || dayUntimed.some((d) => d.length > 0);
  const todayIdx = weekDates.indexOf(today);
  const todayItems = todayIdx >= 0 ? (dayItems[todayIdx] ?? []) : [];
  const doneCount = todayItems.filter((it) => it.done).length;

  const renderItem = (dayIdx: number, { item, index }: ScheduleDayCell) => (
    <button
      type="button"
      key={`${item.start}-${item.title}-${index}`}
      className={
        "schedule-week-item" +
        (item.done ? " is-done" : "") +
        (weekReal[dayIdx] === false ? " is-template" : "")
      }
      style={{
        background: `${SCHEDULE_CATEGORY_COLORS[item.category]}1f`,
        borderColor: SCHEDULE_CATEGORY_COLORS[item.category],
      }}
      title={`${item.title}${item.end ? `（${item.start}–${item.end}）` : ""}${weekReal[dayIdx] === false ? " · 默认模板" : ""} · 点击${item.done ? "取消完成" : "标为完成"}`}
      disabled={saving}
      onClick={() => toggleDone(dayIdx, index)}
    >
      <span className="schedule-week-item-time">
        {item.end ? `–${item.end}` : ""}
      </span>
      <span className="schedule-week-item-title">{item.title}</span>
    </button>
  );

  return (
    <div
      className="schedule-popup"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") window.close();
      }}
    >
      <div className="schedule-popup-head">
        <span className="schedule-popup-title">
          课程表 · {weekDates[0].slice(5).replace("-", "/")}~
          {weekDates[6].slice(5).replace("-", "/")}
        </span>
        <span className="schedule-popup-goals" title="当期目标 · 点徽章改（清空=删），+ 新增">
          {goals.map((g, i) =>
            goalEdit?.index === i ? (
              <input
                key={i}
                className="schedule-popup-goal-input"
                value={goalEdit.text}
                autoFocus
                placeholder="目标（清空=删除），Enter 保存"
                onChange={(event) => setGoalEdit({ index: i, text: event.target.value })}
                onKeyDown={(event) => commitGoalEdit(event, i)}
                onBlur={() => setGoalEdit(null)}
              />
            ) : (
              <button
                type="button"
                key={i}
                className="schedule-popup-goal"
                onClick={() => setGoalEdit({ index: i, text: g })}
              >
                {g}
              </button>
            ),
          )}
          {goalEdit?.index === goals.length ? (
            <input
              className="schedule-popup-goal-input"
              value={goalEdit.text}
              autoFocus
              placeholder="新目标，Enter 保存"
              onChange={(event) =>
                setGoalEdit({ index: goals.length, text: event.target.value })
              }
              onKeyDown={(event) => commitGoalEdit(event, goals.length)}
              onBlur={() => setGoalEdit(null)}
            />
          ) : (
            <button
              type="button"
              className="schedule-popup-goal schedule-popup-goal--add"
              title="新增当期目标"
              onClick={() => setGoalEdit({ index: goals.length, text: "" })}
            >
              +
            </button>
          )}
        </span>
        <button
          type="button"
          className="schedule-popup-close"
          title="关闭（Esc）"
          onClick={() => window.close()}
        >
          ×
        </button>
      </div>
      <div className="schedule-popup-body">
        {error ? <p className="schedule-popup-error">{error}</p> : null}
        {loaded && !hasAny && !error ? (
          <p className="schedule-popup-empty">这周还没有日程</p>
        ) : null}
        {hasAny ? (
          <table className="schedule-week">
            <thead>
              <tr>
                <th className="schedule-week-time-col">时间</th>
                {weekDates.map((d, i) => (
                  <th key={d} className={d === today ? "is-today" : ""}>
                    周{SCHEDULE_WEEKDAY_LABELS[i]}
                    <span className="schedule-week-date">{d.slice(5).replace("-", "/")}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowStarts.map((start) => {
                const merged = rowMerged(start);
                return (
                  <tr key={start}>
                    <td className="schedule-week-time-col">{start}</td>
                    {merged ? (
                      <td
                        colSpan={7}
                        className={
                          "schedule-week-merged" + (merged.item.done ? " is-done" : "")
                        }
                        style={{
                          background: `${SCHEDULE_CATEGORY_COLORS[merged.item.category]}14`,
                        }}
                      >
                        <button
                          type="button"
                          className="schedule-week-item schedule-week-item--merged"
                          style={{ borderColor: SCHEDULE_CATEGORY_COLORS[merged.item.category] }}
                          title={`${merged.item.title} · 点击切换今天这项的完成状态`}
                          disabled={saving}
                          onClick={() => {
                            const c = todayIdx >= 0 ? cellsAt(start, todayIdx)[0] : undefined;
                            if (c) toggleDone(todayIdx, c.index);
                          }}
                        >
                          {merged.item.title}
                        </button>
                      </td>
                    ) : (
                      weekDates.map((d, dayIdx) => (
                        <td
                          key={d}
                          className={"schedule-week-cell" + (d === today ? " is-today" : "")}
                        >
                          {cellsAt(start, dayIdx).map((c) => renderItem(dayIdx, c))}
                        </td>
                      ))
                    )}
                  </tr>
                );
              })}
              {dayUntimed.some((d) => d.length > 0) ? (
                <tr>
                  <td className="schedule-week-time-col">不限时</td>
                  {weekDates.map((d, dayIdx) => (
                    <td
                      key={d}
                      className={"schedule-week-cell" + (d === today ? " is-today" : "")}
                    >
                      {dayUntimed[dayIdx].map((c) => renderItem(dayIdx, c))}
                    </td>
                  ))}
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : null}
      </div>
      <div className="schedule-popup-foot">
        <span className="schedule-popup-progress">
          今日完成 {doneCount}/{todayItems.length}
        </span>
        <button type="button" onClick={() => void load()}>
          刷新
        </button>
        <button
          type="button"
          title="在浏览器里打开完整日程表页"
          onClick={() => {
            void getElectronApi()?.openAppPage?.("dailySchedule");
            window.close();
          }}
        >
          完整页
        </button>
        {links.map((l) => (
          <button
            key={l.url}
            type="button"
            className="schedule-popup-link"
            title={l.url}
            onClick={() => openUrlInDefaultBrowser(l.url)}
          >
            {l.title}
          </button>
        ))}
      </div>
    </div>
  );
}

function PageMenu() {
  const group = ROOT_NAV_ITEMS.find((item) => item.kind === "group");
  const allSections = group && group.kind === "group" ? group.sections ?? [] : [];
  const [search, setSearch] = useState("");
  const keyword = search.trim().toLowerCase();
  // 分节名命中 → 整节保留；否则只留页面名命中的项，空节隐藏
  const sections = allSections
    .map((section) =>
      section.label.toLowerCase().includes(keyword)
        ? section
        : {
            ...section,
            tabs: section.tabs.filter(
              (tab) => ROOT_TAB_LABELS[tab].toLowerCase().includes(keyword),
            ),
          },
    )
    .filter(
      (section) =>
        section.label.toLowerCase().includes(keyword) || section.tabs.length > 0,
    );
  const { bind: bindClickVsDrag } = useClickVsDrag();

  const open = (tab: RootTab) => {
    if (isRootTabOpenAsPopup(tab)) {
      openRootTabAsPopup(tab);
    } else {
      void getElectronApi()?.openAppPage?.(tab);
    }
    // 点完任意一项就收起菜单（WebView2 宿主走 WindowCloseRequested 关弹窗）
    window.close();
  };

  return (
    <div className="desktop-menu">
      <input
        type="search"
        className="desktop-menu-search"
        placeholder="搜索页面…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        autoFocus
      />
      <BuddyMenuSection />
      <SystemMenuSection />
      {sections.length === 0 ? (
        <p className="desktop-menu-empty">没有匹配的页面</p>
      ) : (
        sections.map((section) => (
        <section key={section.label} className="desktop-menu-section">
          <h2>{section.label}</h2>
          <div className="desktop-menu-items">
            {section.tabs.map((tab) => {
              const clickVsDrag = bindClickVsDrag(() => open(tab));
              return (
                <button
                  key={tab}
                  type="button"
                  onPointerDown={clickVsDrag.onPointerDown}
                  onPointerMove={clickVsDrag.onPointerMove}
                  onPointerUp={clickVsDrag.onPointerUp}
                  onPointerCancel={clickVsDrag.onPointerCancel}
                  onClick={clickVsDrag.onClick}
                >
                  {ROOT_TAB_LABELS[tab]}
                </button>
              );
            })}
          </div>
        </section>
        ))
      )}
    </div>
  );
}

/** 任务栏与音量弹窗共用：轮询系统音量，拖动中暂停轮询，防抖下发设置。 */
function useTaskbarVolume() {
  const [volume, setVolume] = useState<TaskbarVolume | null>(null);
  const volumeDrag = useRef(false);
  const volumeTimer = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (volumeDrag.current) return;
      void getElectronApi()
        ?.getTaskbarVolume?.()
        .then((row) => {
          if (!cancelled && !volumeDrag.current) setVolume(row ?? null);
        })
        .catch(() => {
          if (!cancelled && !volumeDrag.current) setVolume(null);
        });
    };
    load();
    const timer = window.setInterval(load, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const changeVolume = useCallback((percent: number) => {
    const next = Math.max(0, Math.min(100, Math.round(percent)));
    volumeDrag.current = true;
    setVolume((prev) => ({ percent: next, muted: next > 0 ? false : (prev?.muted ?? false) }));
    if (volumeTimer.current !== null) window.clearTimeout(volumeTimer.current);
    volumeTimer.current = window.setTimeout(() => {
      volumeTimer.current = null;
      void getElectronApi()
        ?.setTaskbarVolume?.(next)
        .then((row) => {
          if (row) setVolume(row);
        })
        .catch(() => undefined)
        .finally(() => {
          volumeDrag.current = false;
        });
    }, 60);
  }, []);

  const toggleMute = useCallback(() => {
    void getElectronApi()
      ?.toggleTaskbarMute?.()
      .then((row) => {
        if (row) setVolume(row);
      })
      .catch(() => undefined);
  }, []);

  return { volume, changeVolume, toggleMute };
}

function VolumePopup() {
  const { volume, changeVolume, toggleMute } = useTaskbarVolume();
  const shownPercent = volume ? (volume.muted ? 0 : volume.percent) : 0;
  return (
    <div
      className="volume-popup"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") window.close();
      }}
    >
      <div className="volume-popup-title">音量</div>
      <div className="volume-popup-value">{volume ? `${shownPercent}%` : "--"}</div>
      <input
        className="volume-popup-slider"
        type="range"
        min={0}
        max={100}
        value={shownPercent}
        disabled={!volume}
        aria-label="系统音量"
        onChange={(event) => changeVolume(Number(event.target.value))}
      />
      <button type="button" className="volume-popup-mute" onClick={toggleMute} disabled={!volume}>
        {volume?.muted ? "取消静音" : "静音"}
      </button>
    </div>
  );
}

/** 活跃度挡位表：与 game-buddy app/cadence.py ACTIVITY_BANDS 对齐（挡内仍自适应）。
 *  全距「自动」挡已移除：摄像头第一次看到/第一次没看到人会自动切到「中」挡。 */
const ACTIVITY_LEVELS = [
  { key: "high", label: "高", desc: "每 1~5 分钟看一眼" },
  { key: "medium", label: "中", desc: "每 10~40 分钟看一眼（自动切换落点）" },
  { key: "low", label: "低", desc: "每 1~12 小时看一眼" },
] as const;

/** 活跃度挡位弹窗（?activity=1，任务栏「活跃度」徽章唤出）：调 game-buddy 统一节奏的挡位。
 *  挡位只限制自适应范围（看到人加快、没看到放慢不出挡），选择持久保存；
 *  摄像头第一次看到/第一次没看到人时 game-buddy 会自动把挡位切到「中」。 */
function ActivityPopup() {
  const [status, setStatus] = useState<BuddyStatus | null>(null);
  const [setting, setSetting] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(getGameBuddyIdleCamApiUrl(), { cache: "no-store" });
      setStatus((await res.json()) as BuddyStatus);
    } catch {
      setStatus({ ok: false, online: false });
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), IDLE_CAM_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const setLevel = useCallback(
    async (level: string) => {
      if (setting || !status?.online) return;
      setSetting(level);
      try {
        await fetch(getGameBuddyActivityApiUrl(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ level }),
        });
      } catch {
        /* 下一轮轮询会把状态带回来 */
      }
      window.setTimeout(() => {
        void load();
        setSetting(null);
      }, 600);
    },
    [setting, status, load],
  );

  const online = !!status?.online;
  const hasGap = online && status.gap_sec != null;
  const current = status?.level ?? "medium";
  return (
    <div
      className="activity-popup"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") window.close();
      }}
    >
      <div className="activity-popup-title">活跃度挡位</div>
      <div className="activity-popup-sub">
        {!online
          ? "陪玩字幕 game-buddy 没在跑"
          : hasGap
            ? `当前每 ${formatGapLong(status.gap_sec!)} 主动看一眼/说一句`
            : "game-buddy 没报活跃度（版本太旧？）"}
      </div>
      {ACTIVITY_LEVELS.map((row) => (
        <button
          key={row.key}
          type="button"
          className={
            "activity-popup-item" +
            (current === row.key ? " activity-popup-item--active" : "")
          }
          disabled={!online || setting !== null}
          onClick={() => void setLevel(row.key)}
        >
          <span className="activity-popup-item-label">
            {row.label}
            {current === row.key ? "（当前）" : ""}
          </span>
          <span className="activity-popup-item-desc">{row.desc}</span>
        </button>
      ))}
      <p className="activity-popup-note">
        游戏里按这轮间隔里你有没有说话、闲时按摄像头在不在你来调频；第一次变化（有↔没有）自动切到「中」挡，挡内有则加快、无则放慢，不出挡。手动选择会记住，下次自动切换时被「中」挡取代。
      </p>
    </div>
  );
}

function VolumeIcon({ muted, percent }: { muted: boolean; percent: number }) {
  const quiet = muted || percent === 0;
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden focusable="false">
      <path d="M2.2 6.2h2.1L8 3.4v9.2L4.3 9.8H2.2z" fill="currentColor" />
      {quiet ? (
        <path d="M10.2 6.2l3.6 3.6M13.8 6.2l-3.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      ) : percent < 40 ? (
        <path d="M10.2 6.4c.7.7.7 2.5 0 3.2" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      ) : (
        <path d="M10.1 5.5c1.2 1.1 1.2 3.9 0 5M12.2 4c2 1.8 2 6.2 0 8" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      )}
    </svg>
  );
}

function pad2(n: number): string {
  return n.toString().padStart(2, "0");
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"] as const;

function formatClock(now: number): { time: string; date: string } {
  const d = new Date(now);
  return {
    time: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
    date: `${d.getMonth() + 1}月${d.getDate()}日 周${WEEKDAYS[d.getDay()]}`,
  };
}

/** chat-proxy /api/game-buddy/idle-cam 的回包（正本 game-buddy/app/main.py _buddy_status）。 */
type BuddyStatus = {
  ok: boolean;
  online: boolean;
  wake_source?: string;
  ai_buddy?: boolean; // AI陪玩总开关：false = 不主动说话（游戏里巡视 + 闲时看一眼都停）
  game_online?: boolean;
  busy?: boolean; // 闲时看一眼：从拍照到AI说完这一轮
  patrol_enabled?: boolean; // 游戏里巡视（截屏 + 摄像头拍座位）开着
  idle_enabled?: boolean; // 闲时看一眼（转头摄像头）开着
  gap_sec?: number; // 统一节奏：当前多少秒主动看一次（游戏里按你有没有说话、闲时按摄像头在不在：有则 ÷2、无则 ×2，第一次变化回 20 分钟并自动切「中」挡）
  activity?: "off" | "low" | "medium" | "high"; // 按 gap 分档配色；off = 当前状态不会主动看
  level?: "high" | "medium" | "low"; // 当前挡位（「活跃度」弹窗高亮用）；第一次变化（说话↔没说话/摄像头有↔没有）自动切「中」挡
  next_at?: number | null; // 下次到点 epoch 秒；当前状态不会主动看时 null
  last_seen?: boolean | null; // 上一轮看没看到你（游戏里 = 你有没有说话；闲时 = 摄像头）；null = 还没看过
};

const IDLE_CAM_POLL_MS = 15000;

type TaskbarCursorQuota = {
  ok: boolean;
  /** 已用 %（与账单 total usage 一致） */
  percent: number;
  remainingPercent: number;
  tip: string;
  error?: string;
};

/** 任务栏 Cursor 额度条：5s 轮询 chat-proxy（与内存条节奏一致） */
function useTaskbarCursorQuota() {
  const [quota, setQuota] = useState<TaskbarCursorQuota | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(getCursorQuotaApiUrl(), { cache: "no-store" });
        const row = (await res.json()) as TaskbarCursorQuota;
        if (!cancelled) setQuota(row);
      } catch {
        if (!cancelled) setQuota(null);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
  return quota;
}

function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/** 间隔秒数 → 「活跃度」徽章：1 小时内「N分」，1 小时起「N时」（最多 1 位小数，去尾 0）。 */
function formatGapShort(sec: number): string {
  return sec < 3600 ? `${Number((sec / 60).toFixed(1))}分` : `${Number((sec / 3600).toFixed(1))}时`;
}

/** 间隔秒数 → 提示文案「N 分钟」/「N 小时」。 */
function formatGapLong(sec: number): string {
  return sec < 3600 ? `${Number((sec / 60).toFixed(1))} 分钟` : `${Number((sec / 3600).toFixed(1))} 小时`;
}

/**
 * 陪玩三行菜单项的共享状态：15s 轮询 idle-cam + 操作回读。
 * - 「AI陪玩」开/关：只切主动节奏（游戏里巡视 + 闲时看一眼）；不负责拉起/退出主进程，热键照常
 * - 「活跃度」：当前多少分钟主动看一眼/说一句（游戏里巡视和闲时看一眼共用一条节奏：游戏里按这轮
 *   间隔里你有没有说话调频、闲时按摄像头在不在你，有则 ÷2、无则 ×2、第一次变化回 20 分钟并自动切「中」挡）
 * - 「AI下次唤醒」倒计时：下次到点（游戏中 = 截屏 + 摄像头；离线 = 转头摄像头）
 */
function useBuddyStatus() {
  const [status, setStatus] = useState<BuddyStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [toggling, setToggling] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(getGameBuddyIdleCamApiUrl(), { cache: "no-store" });
      setStatus((await res.json()) as BuddyStatus);
    } catch {
      setStatus({ ok: false, online: false });
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), IDLE_CAM_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const lookNow = useCallback(async () => {
    if (pending) return;
    setPending(true);
    try {
      await fetch(getGameBuddyIdleLookApiUrl(), { method: "POST" });
    } catch {
      /* 下一轮轮询会把离线状态带回来 */
    }
    window.setTimeout(() => {
      void load();
      setPending(false);
    }, 1500);
  }, [pending, load]);

  const toggleBuddy = useCallback(async () => {
    if (toggling || !status?.online) return;
    setToggling(true);
    try {
      const turnOn = status.ai_buddy === false;
      await fetch(getGameBuddyAiBuddyApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: turnOn }),
      });
    } catch {
      /* 下一轮轮询会把离线状态带回来 */
    }
    window.setTimeout(() => {
      void load();
      setToggling(false);
    }, 600);
  }, [toggling, status, load]);

  return { status, pending, toggling, lookNow, toggleBuddy };
}

/** 「下次唤醒」一行的值：离线/关/思考…/mm:ss 倒计时。 */
function buddyWakeText(status: BuddyStatus, pending: boolean, now: number): string {
  if (!status.online) return "离线";
  if (status.ai_buddy === false) return "关";
  if (status.busy || pending) return "思考…";
  if (status.next_at == null) return "关";
  return formatCountdown(status.next_at * 1000 - now);
}

/** 菜单里的「陪玩」一节：原来任务栏时钟左边的三个徽章搬进来（点活跃度仍弹挡位小窗）。 */
function BuddyMenuSection() {
  const { status, pending, toggling, lookNow, toggleBuddy } = useBuddyStatus();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!status) return null;
  const buddyOn = status.online && status.ai_buddy !== false;
  const hasGap = status.online && status.gap_sec != null;
  const activity = hasGap ? (status.activity ?? "off") : "off";
  const gapLong = hasGap ? formatGapLong(status.gap_sec!) : "? 分钟";
  const seen = status.last_seen === true ? "上一轮看到你了" : status.last_seen === false ? "上一轮没看到你" : "还没看过";
  const rule = (status.wake_source === "fivem" || status.wake_source === "gta5-story") ? "游戏同伴：下次主动说话时间由AI每次回复自行选择" : "游戏里按这轮间隔里你有没有说话调频、闲时按摄像头在不在你：有就间隔减半、没有就翻倍，第一次变化回 20 分钟并自动切「中」挡";
  const activityTitle = !status.online
    ? "陪玩字幕 game-buddy 没在跑"
    : !hasGap
      ? "game-buddy 没报活跃度（版本太旧？）"
      : `AI陪玩活跃度：当前每 ${gapLong} 主动看一眼/说一句（${seen}）。${rule}${
          activity === "off" ? `。现在不会主动看：${buddyOn ? "当前模式没开（config auto_chat_minutes / idle_cam.minutes）" : "AI陪玩关着"}` : ""
        }`;
  const wakeText = buddyWakeText(status, pending, now);
  const wakeTitle = !status.online
    ? "陪玩字幕 game-buddy 没在跑"
    : status.ai_buddy === false
      ? "AI陪玩已关：不主动说话、不看摄像头"
      : status.busy || pending
        ? "AI正在处理本轮唤醒或对话"
        : status.next_at == null
          ? status.game_online
            ? "游戏里巡视没开（game-buddy config auto_chat_minutes=0）"
            : "闲时看一眼没开（game-buddy config idle_cam.minutes=0）"
          : status.game_online
            ? `游戏中：${wakeText} 后AI主动说一句（本轮等待 ${gapLong}）。点一下立刻看摄像头`
            : `${wakeText} 后AI用转头摄像头看你在干嘛（本轮等待 ${gapLong}）。点一下立刻看摄像头`;
  return (
    <section className="desktop-menu-section">
      <h2>陪玩</h2>
      <div className="desktop-menu-items">
        <button
          type="button"
          title={
            !status.online
              ? "陪玩主进程没在跑（应开机自启）；本键只开/关主动节奏，不负责拉起进程"
              : buddyOn
                ? "AI陪玩开着：游戏里主动聊、离线时闲时看一眼。点一下关掉（热键照常）"
                : "AI陪玩关着：不主动说话。点一下开启主动节奏"
          }
          disabled={toggling || !status.online}
          onClick={() => void toggleBuddy()}
        >
          <span>AI陪玩</span>
          <span className="desktop-menu-item-value">
            {toggling ? "…" : !status.online ? "离线" : buddyOn ? "开" : "关"}
          </span>
        </button>
        <button
          type="button"
          title={`${activityTitle}；点一下弹窗调挡位`}
          onClick={() => {
            void getElectronApi()?.toggleActivityPopup?.();
            window.close();
          }}
        >
          <span>活跃度</span>
          <span className="desktop-menu-item-value">{hasGap ? formatGapShort(status.gap_sec!) : "—"}</span>
        </button>
        <button
          type="button"
          title={wakeTitle}
          disabled={!status.online || pending}
          onClick={() => void lookNow()}
        >
          <span>下次唤醒</span>
          <span className="desktop-menu-item-value">{wakeText}</span>
        </button>
      </div>
    </section>
  );
}

/** 菜单里的「系统」一节：原来任务栏右半的按钮搬进来（虚拟键盘/蓝牙/任务管理器/熄屏/退出）。 */
function SystemMenuSection() {
  const api = getElectronApi();
  const items: { label: string; run: () => void }[] = [];
  // ifree 待办页：公网存任务，关机前写，第二天铃铛读到（chat-proxy /api/ifree-todo 给带 key 的地址）
  items.push({
    label: "待办页",
    run: () => {
      void (async () => {
        try {
          const res = await fetch(`${getChatProxyOrigin()}/api/ifree-todo`, { cache: "no-store" });
          const j = await res.json();
          const url = String(j?.url || "");
          if (!url) return;
          const a = getElectronApi();
          // C# 宿主没有 openExternalUrl，借 launchTaskbarShortcut（ShellOpen http → 默认浏览器）
          if (a?.launchTaskbarShortcut) void a.launchTaskbarShortcut(url);
          else openUrlInDefaultBrowser(url);
        } catch {
          /* 8787 没起就拉倒 */
        }
      })();
    },
  });
  if (api?.toggleTouchKeyboard) items.push({ label: "虚拟键盘", run: () => void api.toggleTouchKeyboard() });
  if (api?.openBluetoothSettings) items.push({ label: "蓝牙设置", run: () => void api.openBluetoothSettings?.() });
  if (api?.openTaskManager) items.push({ label: "任务管理器", run: () => void api.openTaskManager() });
  if (api?.sleepDisplay) items.push({ label: "熄屏", run: () => void api.sleepDisplay?.() });
  if (api?.quitDesktopApp) items.push({ label: "退出助手", run: () => void api.quitDesktopApp() });
  if (items.length === 0) return null;
  return (
    <section className="desktop-menu-section">
      <h2>系统</h2>
      <div className="desktop-menu-items">
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => {
              item.run();
              window.close();
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
    </section>
  );
}

/** 蓝牙耳机连/断键：状态轮询，点一下切（仅 C# 宿主；没这 API 时整个键不渲染） */
function BtHeadsetButton() {
  const [st, setSt] = useState<{ found: boolean; connected: boolean; name: string } | null>(null);
  const supported = Boolean(getElectronApi()?.btHeadsetStatus);
  useEffect(() => {
    if (!supported) return;
    let dead = false;
    const poll = () => {
      void getElectronApi()?.btHeadsetStatus?.()
        .then((s) => { if (!dead && s) setSt(s); })
        .catch(() => {});
    };
    poll();
    const t = window.setInterval(poll, 15000);
    return () => { dead = true; window.clearInterval(t); };
  }, [supported]);
  if (!supported || !st?.found) return null;
  return (
    <button
      type="button"
      className={`desktop-taskbar-btn desktop-taskbar-key${st.connected ? " desktop-taskbar-bt-on" : ""}`}
      title={st.connected ? "蓝牙设备已连接，点击选择" : "蓝牙设备，点击选择连接"}
      onClick={() => {
        const api = getElectronApi();
        const done = () => void api?.btHeadsetStatus?.().then((s) => { if (s) setSt(s); }).catch(() => {});
        if (api?.btHeadsetMenu) void api.btHeadsetMenu().then(done).catch(done);
        else void api?.toggleBtHeadset?.().then(done).catch(done);
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false">
        <path d="M12 3.5 18.5 9l-4.4 3 4.4 3L12 20.5V13l-3.8 3L7 14.6 12 10 7 5.4l1.2-1.4L12 7Z"
          fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

/** 任务栏「陪玩程序」键：点一下打开 game-buddy 对话窗（没在跑不拉起，点了没反应）。
 *  对话窗顶部有 AI陪玩开关 + 「闲时看」应用窗口选择；右键 = 整个进程退出。
 *  亮 = 在跑，暗 = 没在跑；状态轮询 idle-cam 的 online 字段。 */
function BuddyPowerButton() {
  const [online, setOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(getGameBuddyIdleCamApiUrl(), { cache: "no-store" });
      const data = (await res.json()) as { online?: boolean };
      setOnline(Boolean(data?.online));
    } catch {
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), IDLE_CAM_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const openChat = useCallback(async () => {
    try {
      await fetch(getGameBuddyChatInputApiUrl(), { method: "POST" });
    } catch {
      /* 8787 没起就拉倒，下轮轮询照样亮状态 */
    }
  }, []);

  const toggle = useCallback(() => {
    if (busy || !online) return;
    setBusy(true);
    void openChat().finally(() => setBusy(false));
  }, [busy, online, openChat]);

  const stop = useCallback(() => {
    if (busy || !online) return;
    setBusy(true);
    void fetch(getGameBuddyStopApiUrl(), { method: "POST" })
      .catch(() => undefined)
      .finally(() => {
        // 退出也要一小会：2 秒后回读真实状态
        window.setTimeout(() => {
          void load();
          setBusy(false);
        }, 2000);
      });
  }, [busy, online, load]);

  return (
    <button
      type="button"
      className={`desktop-taskbar-btn desktop-taskbar-key${online ? " desktop-taskbar-bt-on" : ""}`}
      title={
        online === null
          ? "陪玩程序状态查询中…"
          : online
            ? "陪玩程序在跑：点一下打开对话窗（窗上可关陪玩/选AI看的窗口），右键退出陪玩"
            : "陪玩程序没在跑"
      }
      disabled={busy || online === null}
      onClick={toggle}
      onContextMenu={(event) => {
        event.preventDefault();
        stop();
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false">
        <rect x="2.5" y="7.5" width="19" height="10" rx="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M8.2 10.3v4.4M6 12.5h4.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="15.6" cy="11.4" r="1" fill="currentColor" />
        <circle cx="18" cy="13.6" r="1" fill="currentColor" />
      </svg>
    </button>
  );
}

/** 任务栏「重启陪玩」键：改了 game-buddy 代码后一键重启（quit → start-on-boot.ps1）。
 *  点一下变灰转圈，等到 8797 重新在线再恢复；没在跑时点它等于拉起。 */
function BuddyRestartButton() {
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch(getGameBuddyIdleCamApiUrl(), { cache: "no-store" });
      const data = (await res.json()) as { online?: boolean };
      const up = Boolean(data?.online);
      setOnline(up);
      return up;
    } catch {
      setOnline(false);
      return false;
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), IDLE_CAM_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const restart = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      await fetch(getGameBuddyRestartApiUrl(), { method: "POST" });
    } catch {
      /* 8787 没起就拉倒 */
    }
    // 等它重新上线（最长 45 秒；冷启动要跑 gsv-lite，慢一点）
    const t0 = Date.now();
    while (Date.now() - t0 < 45000) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      if (await load()) break;
    }
    setBusy(false);
  }, [busy, load]);

  return (
    <button
      type="button"
      className={`desktop-taskbar-btn desktop-taskbar-key${online ? " desktop-taskbar-bt-on" : ""}`}
      title={
        busy
          ? "陪玩重启中…（等徽章重新亮起）"
          : online
            ? "重启陪玩程序（改了陪玩代码后用这个；等几秒自动回来）"
            : "陪玩程序没在跑：点一下拉起"
      }
      disabled={busy}
      onClick={() => void restart()}
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        aria-hidden
        focusable="false"
        style={busy ? { animation: "gb-restart-spin 1s linear infinite" } : undefined}
      >
        <path
          d="M20 12a8 8 0 1 1-2.6-5.9M20 4.5V10h-5.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

interface TaskbarNoticeItem {
  id: string;
  ts: number;
  text: string;
  path?: string;
}

/** 打开通知里的本地文件：Electron 走 openPath，web 版走 chat-proxy /api/open-path */
function openNoticeFile(path: string) {
  const api = getElectronApi();
  if (api?.openPath) {
    void api.openPath(path);
    return;
  }
  void fetch(`${getChatProxyOrigin()}/api/open-path`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  }).catch(() => {});
}

/** 提示队列轮询：chat-proxy /api/taskbar-notify，外部事件（打印完成等）投进来 */
function useTaskbarNotices(intervalMs = 5000) {
  const [items, setItems] = useState<TaskbarNoticeItem[]>([]);
  useEffect(() => {
    let dead = false;
    const load = async () => {
      try {
        const res = await fetch(getTaskbarNotifyApiUrl(), { cache: "no-store" });
        const j = await res.json();
        if (!dead) setItems(Array.isArray(j?.items) ? j.items : []);
      } catch {
        /* 8787 没起来就空着 */
      }
    };
    void load();
    const t = window.setInterval(() => void load(), intervalMs);
    return () => {
      dead = true;
      window.clearInterval(t);
    };
  }, [intervalMs]);
  const dismiss = (id?: string) => {
    setItems((prev) => (id ? prev.filter((x) => x.id !== id) : []));
    void fetch(getTaskbarNotifyApiUrl(id), { method: "DELETE" }).catch(() => {});
  };
  return { items, dismiss };
}

/** 条上的提示按钮：有未读就带计数徽章，点开弹窗看列表 */
function NotifyButton() {
  const { items } = useTaskbarNotices();
  return (
    <button
      type="button"
      className="desktop-taskbar-btn desktop-taskbar-key desktop-taskbar-notify-btn"
      title={items.length ? `${items.length} 条提示（点开查看）` : "提示（暂无）"}
      onClick={() => {
        void getElectronApi()?.toggleNotifyPopup?.();
      }}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false">
        <path
          d="M12 3a6 6 0 0 0-6 6v3.2l-1.6 3.2A1 1 0 0 0 5.3 17h13.4a1 1 0 0 0 .9-1.6L18 12.2V9a6 6 0 0 0-6-6Zm0 18a2.5 2.5 0 0 0 2.5-2.5h-5A2.5 2.5 0 0 0 12 21Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      </svg>
      {items.length ? <span className="desktop-taskbar-notify-count">{items.length}</span> : null}
    </button>
  );
}

/** 提示弹窗（?notify=1 独立小窗）：列出队列，点一条消一条，可清空 */
function NotifyPopup() {
  const { items, dismiss } = useTaskbarNotices(3000);
  return (
    <div className="desktop-taskbar-notify-popup">
      <div className="desktop-taskbar-notify-popup-head">
        <span>提示（{items.length}）</span>
        <div className="desktop-taskbar-notify-popup-actions">
          {items.length ? (
            <button type="button" onClick={() => dismiss()}>
              全部清除
            </button>
          ) : null}
          <button
            type="button"
            className="desktop-taskbar-notify-popup-close"
            title="关闭"
            onClick={() => window.close()}
          >
            ×
          </button>
        </div>
      </div>
      {items.length ? (
        items.map((item) => (
          <div key={item.id} className="desktop-taskbar-notify-row-wrap">
            <button
              type="button"
              className="desktop-taskbar-notify-row"
              title={`${item.text}（点我消除）`}
              onClick={() => dismiss(item.id)}
            >
              <span className="desktop-taskbar-notify-row-text">{item.text}</span>
              <span className="desktop-taskbar-notify-row-time">
                {new Date(item.ts).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
              </span>
            </button>
            {item.path ? (
              <button
                type="button"
                className="desktop-taskbar-notify-open"
                title={item.path}
                onClick={() => openNoticeFile(item.path!)}
              >
                打开文件
              </button>
            ) : null}
          </div>
        ))
      ) : (
        <div className="desktop-taskbar-notify-empty">暂无提示</div>
      )}
    </div>
  );
}

function TaskbarChrome() {
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState("");
  const [shortcuts, setShortcuts] = useState<TaskbarPinnedShortcut[]>([]);
  const [openWindows, setOpenWindows] = useState<TaskbarOpenWindow[]>([]);
  const [trayIcons, setTrayIcons] = useState<TaskbarTrayIcon[]>([]);
  const [nativeStrip, setNativeStrip] = useState(false);
  const [battery, setBattery] = useState<TaskbarBattery | null>(null);
  const [memory, setMemory] = useState<TaskbarMemory | null>(null);
  const cursorQuota = useTaskbarCursorQuota();
  const { volume, changeVolume, toggleMute } = useTaskbarVolume();
  const windowsRef = useRef<HTMLDivElement | null>(null);
  const windowOrderRef = useRef<string[]>([]);
  const [windowsScroll, setWindowsScroll] = useState({ left: false, right: false });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  /** 窗口区两端箭头的可见性：对应方向还有被挡住的窗口才显示。 */
  const updateWindowsScroll = useCallback(() => {
    const el = windowsRef.current;
    if (!el) return;
    const canScroll = el.scrollWidth - el.clientWidth > 1;
    const left = canScroll && el.scrollLeft > 1;
    const right = canScroll && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setWindowsScroll((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // 竖向滚轮转横向滚动：条太矮（40 物理px）放不下滚动条，Chromium 默认也不滚横向容器。
  // preventDefault 需要非 passive 监听，React 的 onWheel 是 passive，走原生 addEventListener。
  useEffect(() => {
    const el = windowsRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      event.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // 列表增减 / 容器尺寸变化（远程桌面换分辨率）后重算箭头
  useEffect(updateWindowsScroll, [openWindows, updateWindowsScroll]);
  useEffect(() => {
    const el = windowsRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateWindowsScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateWindowsScroll]);

  /** 当前活动窗口换了就把它滚进视野（inline nearest = 本来可见就不动，不打扰手动翻找）。 */
  const activeHwnd = openWindows.find((item) => item.active)?.hwnd;
  useEffect(() => {
    if (!activeHwnd) return;
    windowsRef.current
      ?.querySelector(`[data-hwnd="${activeHwnd}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeHwnd]);

  const nudgeWindows = useCallback((dir: number) => {
    windowsRef.current?.scrollBy({ left: dir * 240, behavior: "smooth" });
  }, []);

  const loadShortcuts = useCallback(() => {
    void getElectronApi()
      ?.listTaskbarShortcuts?.()
      .then((rows) => setShortcuts(rows ?? []))
      .catch(() => setShortcuts([]));
  }, []);

  useEffect(() => {
    loadShortcuts();
  }, [loadShortcuts]);

  useEffect(() => {
    let cancelled = false;
    // helper 重置/重启会有一批瞬时失败，直接清空就是「动不动没按钮」；
    // 保留上次结果，连续 ~10 次（10 秒）全败才当真清空。
    let fails = 0;
    const load = () => {
      void getElectronApi()
        ?.listOpenWindows?.()
        .then((rows) => {
          if (cancelled) return;
          fails = 0;
          const list = rows ?? [];
          // 稳定排序：helper 按 Z 序枚举，最小化/激活会让图标跳位；
          // 按首次出现的顺序固定位置，点缩小不换位置
          const order = windowOrderRef.current;
          const seen = new Set(order);
          for (const row of list) {
            if (seen.has(row.hwnd)) continue;
            seen.add(row.hwnd);
            order.push(row.hwnd);
          }
          const rank = new Map(order.map((h, i) => [h, i] as const));
          list.sort((a, b) => (rank.get(a.hwnd) ?? 0) - (rank.get(b.hwnd) ?? 0));
          setOpenWindows(list);
        })
        .catch(() => {
          if (!cancelled && ++fails >= 10) setOpenWindows([]);
        });
    };
    load();
    const timer = window.setInterval(load, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let trayFails = 0; // 同窗口列表：瞬时失败保留旧图标，连续 ~6 次（18 秒）全败才清
    const load = () => {
      const api = getElectronApi();
      void api
        ?.listTrayIcons?.()
        .then((rows) => {
          if (!cancelled) { trayFails = 0; setTrayIcons(rows ?? []); }
        })
        .catch(() => {
          if (!cancelled && ++trayFails >= 6) setTrayIcons([]);
        });
      void api
        ?.barInfo?.()
        .then((row) => {
          if (!cancelled) setNativeStrip(Boolean(row?.strip));
        })
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getElectronApi()
        ?.getTaskbarBattery?.()
        .then((row) => {
          if (!cancelled) setBattery(row ?? null);
        })
        .catch(() => {
          if (!cancelled) setBattery(null);
        });
    };
    load();
    const timer = window.setInterval(load, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // 内存占用：C# 宿主本地直读不走 helper，5s 一刷；宿主没这 API 时徽章不渲染
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getElectronApi()
        ?.getTaskbarMemory?.()
        .then((row) => {
          if (!cancelled) setMemory(row ?? null);
        })
        .catch(() => {
          if (!cancelled) setMemory(null);
        });
    };
    load();
    const timer = window.setInterval(load, 5_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const toggleVolumePanel = useCallback(() => {
    void getElectronApi()
      ?.toggleVolumePopup?.()
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  const toggleMenu = useCallback(() => {
    void getElectronApi()?.togglePageMenu?.();
  }, []);

  /** 右键移除固定快捷方式：原生弹窗确认后删 .lnk（Quick Launch\User Pinned\TaskBar） */
  const removeShortcut = useCallback((item: TaskbarPinnedShortcut) => {
    void (async () => {
      try {
        const confirmed = await getElectronApi()
          ?.taskbarConfirm?.(`从任务栏移除「${item.name}」？\n只删这条固定快捷方式，不影响程序本身。`);
        if (!confirmed?.ok) return;
        const result = await getElectronApi()?.removeTaskbarShortcut?.(item.lnkPath);
        if (result && !result.success) {
          void getElectronApi()?.taskbarAlert?.(result.message || `删不掉 ${item.name}`);
          return;
        }
        setShortcuts((prev) => prev.filter((row) => row.lnkPath !== item.lnkPath));
      } catch (e) {
        void getElectronApi()?.taskbarAlert?.(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  const launchShortcut = useCallback((item: TaskbarPinnedShortcut) => {
    void getElectronApi()
      ?.launchTaskbarShortcut?.(item.lnkPath)
      .then((result) => {
        if (result && !result.success) setNotice(result.message || `打不开 ${item.name}`);
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  const toggleWindow = useCallback((item: TaskbarOpenWindow) => {
    void getElectronApi()
      ?.toggleOpenWindow?.(item.hwnd)
      .then((result) => {
        if (result && !result.success) setNotice(result.message || `切不过去 ${item.title}`);
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  /** 右键关闭窗口：先确认，再发 WM_CLOSE 让程序走正常退出流程（可能弹保存确认） */
  const closeWindow = useCallback((item: TaskbarOpenWindow) => {
    void (async () => {
      try {
        const api = getElectronApi();
        const confirmed = api?.taskbarConfirm
          ? await api.taskbarConfirm(`关闭「${item.title}」？\n未保存的内容可能会丢失。`)
          : { ok: window.confirm(`关闭「${item.title}」？未保存的内容可能会丢失。`) };
        if (!confirmed?.ok) return;
        const result = await api?.closeOpenWindow?.(item.hwnd);
        if (result && !result.success) {
          void api?.taskbarAlert?.(result.message || `关不掉 ${item.title}`);
          setNotice(result.message || `关不掉 ${item.title}`);
        }
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  const openTrayIcon = useCallback((item: TaskbarTrayIcon) => {
    void getElectronApi()
      ?.clickTrayIcon?.(item.id)
      .then((result) => {
        if (result && !result.success) setNotice(result.message || `打不开 ${item.name}`);
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  /** 托盘图标右键「关闭应用」：先确认，再结束该应用全部进程（helper 先 WM_CLOSE 宽限再强杀） */
  const closeTrayApp = useCallback((item: TaskbarTrayIcon) => {
    void (async () => {
      try {
        const api = getElectronApi();
        const confirmed = api?.taskbarConfirm
          ? await api.taskbarConfirm(`关闭「${item.name}」？\n将结束该应用的全部进程，未保存的内容可能会丢失。`)
          : { ok: window.confirm(`关闭「${item.name}」？未保存的内容可能会丢失。`) };
        if (!confirmed?.ok) return;
        const result = await api?.closeTrayApp?.(item.id);
        if (result && !result.success) {
          void api?.taskbarAlert?.(result.message || `关不掉 ${item.name}`);
          setNotice(result.message || `关不掉 ${item.name}`);
        }
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  /** 托盘图标右键：原生菜单「打开 / 关闭应用」（仅 C# 宿主实现，选完才返回） */
  const trayIconMenu = useCallback((item: TaskbarTrayIcon) => {
    void (async () => {
      try {
        const api = getElectronApi();
        const res = await api?.trayIconMenu?.();
        if (res?.action === "open") openTrayIcon(item);
        else if (res?.action === "close") closeTrayApp(item);
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [openTrayIcon, closeTrayApp]);

  /** 窗口图标右键：原生菜单「固定在任务栏 / 打开新窗口 / 关闭窗口」（仅 C# 宿主；其它宿主回退为原来的直接关闭）。
   *  pinnedShortcut 传入时（固定项运行中合并成的按钮）首项变「取消固定」。 */
  const windowMenu = useCallback(
    (item: TaskbarOpenWindow, pinnedShortcut?: TaskbarPinnedShortcut) => {
      void (async () => {
        const api = getElectronApi();
        if (!api?.openWindowMenu) {
          closeWindow(item);
          return;
        }
        try {
          const res = await api.openWindowMenu(Boolean(item.exePath), Boolean(pinnedShortcut));
          if (res?.action === "pin") {
            if (!item.exePath) return;
            const r = await api.pinTaskbarShortcut?.(item.exePath);
            if (r && !r.success) setNotice(r.message || "固定失败");
            else setNotice("");
            loadShortcuts();
          } else if (res?.action === "unpin") {
            if (pinnedShortcut) removeShortcut(pinnedShortcut);
          } else if (res?.action === "new") {
            if (item.exePath) void api.launchExePath?.(item.exePath);
          } else if (res?.action === "close") {
            closeWindow(item);
          }
        } catch (e) {
          setNotice(e instanceof Error ? e.message : String(e));
        }
      })();
    },
    [closeWindow, loadShortcuts, removeShortcut],
  );

  const clock = formatClock(now);

  // 固定快捷方式 ↔ 已开窗口按 exe 合并：命中时快捷方式键就当前窗口按钮用，
  // 该窗口不再在窗口区重复出现（和原版任务栏「固定的运行中应用只占一个图标」一致）
  const shortcutWindows = new Map<string, TaskbarOpenWindow>();
  const consumedHwnd = new Set<string>();
  for (const sc of shortcuts) {
    const target = (sc.target ?? "").trim().toLowerCase();
    if (!target) continue;
    const w = openWindows.find(
      (o) => !consumedHwnd.has(o.hwnd) && (o.exePath ?? "").trim().toLowerCase() === target,
    );
    if (w) {
      shortcutWindows.set(sc.lnkPath, w);
      consumedHwnd.add(w.hwnd);
    }
  }
  const visibleWindows = openWindows.filter((w) => !consumedHwnd.has(w.hwnd));

  return (
    <div className={`desktop-taskbar${nativeStrip ? " native-strip" : ""}`}>
      <button type="button" className="desktop-taskbar-btn desktop-taskbar-btn--accent" onClick={toggleMenu}>
        菜单
      </button>
      <div className="desktop-taskbar-shortcuts">
        {shortcuts.map((item) => {
          const running = shortcutWindows.get(item.lnkPath);
          return (
          <button
            key={item.lnkPath}
            type="button"
            className={`desktop-taskbar-shortcut${running ? " desktop-taskbar-shortcut--running" : ""}`}
            title={running ? `${item.name}（左键切换，右键菜单）` : `${item.name}（左键打开，右键移除）`}
            onClick={() => { if (running) toggleWindow(running); else launchShortcut(item); }}
            onContextMenu={(event) => {
              event.preventDefault();
              if (running) windowMenu(running, item); else removeShortcut(item);
            }}
          >
            {item.iconDataUrl ? (
              <img src={item.iconDataUrl} alt="" />
            ) : (
              <span>{item.name.slice(0, 1)}</span>
            )}
          </button>
          );
        })}
      </div>
      <div className="desktop-taskbar-windows-wrap">
        <div className="desktop-taskbar-windows" ref={windowsRef} onScroll={updateWindowsScroll}>
          {visibleWindows.map((item) => {
            const icon = ownAppTabIcon(item.title) ?? item.iconDataUrl;
            return (
            <button
              key={item.hwnd}
              type="button"
              data-hwnd={item.hwnd}
              className={
                "desktop-taskbar-window" +
                (item.active ? " desktop-taskbar-window--active" : "") +
                (item.minimized ? " desktop-taskbar-window--min" : "")
              }
              title={`${item.title}（左键切换，右键菜单）`}
              onClick={() => toggleWindow(item)}
              onContextMenu={(event) => {
                event.preventDefault();
                windowMenu(item);
              }}
            >
              {icon ? <img src={icon} alt="" /> : <span>{item.title.slice(0, 1)}</span>}
            </button>
            );
          })}
        </div>
        {windowsScroll.left ? (
          <button
            type="button"
            className="desktop-taskbar-windows-arrow desktop-taskbar-windows-arrow--left"
            title="往前翻窗口（窗口区滚滚轮也行）"
            onClick={() => nudgeWindows(-1)}
          >
            <svg viewBox="0 0 8 12" width="8" height="12" aria-hidden focusable="false">
              <path d="M6.5 1L1.5 6l5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ) : null}
        {windowsScroll.right ? (
          <button
            type="button"
            className="desktop-taskbar-windows-arrow desktop-taskbar-windows-arrow--right"
            title="往后翻窗口（窗口区滚滚轮也行）"
            onClick={() => nudgeWindows(1)}
          >
            <svg viewBox="0 0 8 12" width="8" height="12" aria-hidden focusable="false">
              <path d="M1.5 1l5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ) : null}
      </div>
      <NotifyButton />
      {notice ? (
        <p className="desktop-taskbar-notice" title={notice}>
          {notice}
        </p>
      ) : null}
      <BtHeadsetButton />
      <BuddyPowerButton />
      <BuddyRestartButton />
      <button
        type="button"
        className="desktop-taskbar-btn desktop-taskbar-key"
        title="虚拟键盘"
        onClick={() => {
          void getElectronApi()?.toggleTouchKeyboard?.();
        }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false">
          <rect x="2.5" y="6" width="19" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 13.2h.01M10 13.2h.01M14 13.2h.01M18 13.2h.01"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <path d="M8.5 15.8h7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="desktop-taskbar-btn desktop-taskbar-key"
        title="熄屏（关显示器，鼠标键盘唤醒）"
        onClick={() => {
          void getElectronApi()?.sleepDisplay?.();
        }}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden focusable="false">
          <path
            d="M20.4 14.2A8.8 8.8 0 0 1 9.8 3.6a8.8 8.8 0 1 0 10.6 10.6Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {volume ? (
        <div
          className="desktop-taskbar-volume"
          title={volume.muted ? `已静音（音量 ${volume.percent}%）` : `音量 ${volume.percent}%`}
          onWheel={(event) => {
            event.preventDefault();
            const step = event.deltaY > 0 ? -4 : 4;
            changeVolume(volume.percent + step);
          }}
        >
          <button
            type="button"
            className="desktop-taskbar-btn desktop-taskbar-key"
            title="音量面板（滚轮调音量，右键静音）"
            onClick={toggleVolumePanel}
            onContextMenu={(event) => {
              event.preventDefault();
              toggleMute();
            }}
          >
            <VolumeIcon muted={volume.muted} percent={volume.percent} />
          </button>
        </div>
      ) : null}
      {memory ? (
        <span
          className={`desktop-taskbar-mem${memory.percent >= 85 ? " desktop-taskbar-mem-high" : ""}`}
          title={`内存占用 ${memory.percent}%（${memory.usedGb} / ${memory.totalGb} GB）`}
        >
          <svg viewBox="0 0 22 12" width="22" height="12" aria-hidden focusable="false">
            <rect x="0.6" y="0.6" width="20.8" height="10.8" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
            <rect
              x="2"
              y="2"
              width={Math.max(1.2, (16.8 * memory.percent) / 100)}
              height="8"
              rx="0.6"
              fill="currentColor"
            />
          </svg>
          <span>{memory.percent}%</span>
        </span>
      ) : null}
      {cursorQuota?.ok ? (
        <span
          className={`desktop-taskbar-mem desktop-taskbar-cursor${cursorQuota.percent >= 85 ? " desktop-taskbar-mem-high" : ""}`}
          title={cursorQuota.tip}
          onClick={() => openUrlInDefaultBrowser("https://cursor.com/dashboard?tab=usage")}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              openUrlInDefaultBrowser("https://cursor.com/dashboard?tab=usage");
            }
          }}
          role="button"
          tabIndex={0}
        >
          <svg viewBox="0 0 22 12" width="22" height="12" aria-hidden focusable="false">
            <rect x="0.6" y="0.6" width="20.8" height="10.8" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
            <rect
              x="2"
              y="2"
              width={Math.max(1.2, (16.8 * cursorQuota.percent) / 100)}
              height="8"
              rx="0.6"
              fill="currentColor"
            />
          </svg>
          <span>{cursorQuota.remainingPercent}%</span>
        </span>
      ) : null}
      {battery ? (
        <span
          className={`desktop-taskbar-battery${battery.percent <= 20 && !battery.charging ? " desktop-taskbar-battery-low" : ""}`}
          title={battery.charging ? `正在充电 ${battery.percent}%` : `电量 ${battery.percent}%`}
        >
          <svg viewBox="0 0 22 12" width="22" height="12" aria-hidden focusable="false">
            <rect x="0.6" y="0.6" width="18" height="10.8" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
            <rect x="19.2" y="3.4" width="2" height="5.2" rx="0.6" fill="currentColor" />
            <rect
              x="2"
              y="2"
              width={Math.max(1.2, (14.8 * battery.percent) / 100)}
              height="8"
              rx="0.6"
              fill="currentColor"
            />
          </svg>
          <span>{battery.percent}%</span>
          {battery.charging ? <span className="desktop-taskbar-battery-charge">充电</span> : null}
        </span>
      ) : null}
      {trayIcons.length > 0 ? (
        <div className="desktop-taskbar-tray">
          {trayIcons.map((item) => (
            <button
              key={item.id}
              type="button"
              className="desktop-taskbar-tray-btn"
              title={`${item.name}（左键打开，右键菜单）`}
              onClick={() => openTrayIcon(item)}
              onContextMenu={(event) => {
                event.preventDefault();
                trayIconMenu(item);
              }}
            >
              {item.iconDataUrl ? <img src={item.iconDataUrl} alt="" /> : <span>{item.name.slice(0, 1)}</span>}
            </button>
          ))}
        </div>
      ) : null}
      <time className="desktop-taskbar-clock" dateTime={new Date(now).toISOString()}>
        <span className="desktop-taskbar-clock-time">{clock.time}</span>
        <span className="desktop-taskbar-clock-date">{clock.date}</span>
      </time>
    </div>
  );
}

export default function DesktopTaskbar() {
  if (isPageMenuWindow()) return <PageMenu />;
  if (isVolumeWindow()) return <VolumePopup />;
  if (isActivityWindow()) return <ActivityPopup />;
  if (isNotifyWindow()) return <NotifyPopup />;
  if (isScheduleWindow()) return <SchedulePopup />;
  return <TaskbarChrome />;
}
