import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  dateWeekdayLabel,
  loadDailySchedule,
  SCHEDULE_CATEGORY_COLORS,
  todayDateStr,
  type ScheduleCategory,
  type ScheduleItem,
} from "./dailyScheduleModel";

type MenuHomeTodayScheduleProps = {
  onOpenFull: () => void;
};

function sortScheduleItems(items: ScheduleItem[]): ScheduleItem[] {
  return items
    .map((it, i) => ({
      it,
      i,
      title: (it.title || "").trim(),
      start: it.start || "",
    }))
    .filter((row) => row.title !== "")
    .sort((a, b) => {
      const sa = a.start !== "" ? a.start : "99:99";
      const sb = b.start !== "" ? b.start : "99:99";
      if (sa === sb) return a.i - b.i;
      return sa < sb ? -1 : 1;
    })
    .map((row) => row.it);
}

function scheduleTimeLabel(it: ScheduleItem): string {
  const start = it.start || "";
  const end = it.end || "";
  if (start === "") return "不限时";
  return end !== "" ? `${start}–${end}` : start;
}

function categoryColor(cat: string): string {
  if (cat in SCHEDULE_CATEGORY_COLORS) {
    return SCHEDULE_CATEGORY_COLORS[cat as ScheduleCategory];
  }
  return SCHEDULE_CATEGORY_COLORS.other;
}

export default function MenuHomeTodaySchedule({ onOpenFull }: MenuHomeTodayScheduleProps) {
  const today = todayDateStr();
  const weekday = dateWeekdayLabel(today);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [exists, setExists] = useState(false);
  const [summary, setSummary] = useState("");
  const [items, setItems] = useState<ScheduleItem[]>([]);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const got = await loadDailySchedule(today);
      setExists(got.exists);
      setSummary((got.schedule.summary || "").trim());
      setItems(sortScheduleItems(got.schedule.items || []));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
      setExists(false);
      setSummary("");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [today]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") void reload();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [reload]);

  const openFullBtn = (
    <p className="menu-home-schedule-actions">
      <button type="button" className="menu-home-item" onClick={onOpenFull}>
        打开完整日程表
      </button>
    </p>
  );

  let body: ReactNode;
  if (loading) {
    body = <p className="menu-home-schedule-empty">正在读取今天的日程…</p>;
  } else if (loadError) {
    body = (
      <>
        <p className="menu-home-schedule-empty">
          读不到日程数据（{loadError}）。请确认 chat-proxy(8787) 已启动后刷新本页。
        </p>
        {openFullBtn}
      </>
    );
  } else if (!exists || items.length === 0) {
    body = (
      <>
        <p className="menu-home-schedule-empty">
          今天还没有日程条目。在 ZCode 里说「生成今天日程表」，或打开完整页套用模板。
        </p>
        {openFullBtn}
      </>
    );
  } else {
    const done = items.filter((it) => it.done).length;
    body = (
      <>
        <p className="menu-home-schedule-meta">
          今日完成 {done}/{items.length}
        </p>
        {summary ? <p className="menu-home-schedule-summary">{summary}</p> : null}
        <ul className="menu-home-schedule-list">
          {items.map((it, idx) => (
            <li
              key={`${it.start}-${it.title}-${idx}`}
              className={it.done ? "menu-home-schedule-row is-done" : "menu-home-schedule-row"}
            >
              <span
                className="menu-home-schedule-dot"
                style={{ background: categoryColor(it.category || "other") }}
              />
              <span className="menu-home-schedule-time">{scheduleTimeLabel(it)}</span>
              <span className="menu-home-schedule-title">{it.title}</span>
            </li>
          ))}
        </ul>
        {openFullBtn}
      </>
    );
  }

  return (
    <section className="menu-home-section menu-home-section--schedule" id="menuHomeTodaySchedule">
      <h2 className="menu-home-head">
        <span>今日日程</span>
        <span className="menu-home-schedule-date">
          {today}
          {weekday ? ` · ${weekday}` : ""}
        </span>
      </h2>
      <div id="menuHomeTodayScheduleBody">{body}</div>
    </section>
  );
}