import { useCallback, useEffect, useRef, useState } from "react";
import { getElectronApi } from "./electronApi";
import {
  getGameBuddyActivityApiUrl,
  getGameBuddyAiBuddyApiUrl,
  getGameBuddyIdleCamApiUrl,
  getGameBuddyIdleLookApiUrl,
} from "./chatProxyUrl";
import type {
  TaskbarBattery,
  TaskbarOpenWindow,
  TaskbarPinnedShortcut,
  TaskbarTrayIcon,
  TaskbarVolume,
} from "./electronApiTypes";
import { ROOT_NAV_ITEMS, ROOT_TAB_LABELS, isRootTabOpenAsPopup, type RootTab } from "./rootTabs";
import { openRootTabAsPopup } from "./openRootTabAsPopup";
import { useClickVsDrag } from "./useClickVsDrag";
import "./desktopTaskbar.css";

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
 * 时钟左边的 game-buddy 三个徽章，共用一份 15s 轮询的状态（倒计时中间用本机时钟每秒走）：
 * - 「AI陪玩」开/关：关 = AI 不主动说话（游戏里巡视 + 闲时看一眼都停），热键照常
 * - 「活跃度」：当前多少分钟主动看一眼/说一句（游戏里巡视和闲时看一眼共用一条节奏：游戏里按这轮
 *   间隔里你有没有说话调频、闲时按摄像头在不在你，有则 ÷2、无则 ×2、第一次变化回 20 分钟并自动切「中」挡）。
 *   点一下弹窗调挡位（high / medium / low = 夹在挡位区间内自适应，持久保存）
 * - 「AI下次唤醒」倒计时：下次到点（游戏中 = 截屏 + 摄像头；离线 = 转头摄像头）。点一下立刻看摄像头一眼
 */
function GameBuddyBadges({ now }: { now: number }) {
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
      await fetch(getGameBuddyAiBuddyApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: status.ai_buddy === false }),
      });
    } catch {
      /* 下一轮轮询会把离线状态带回来 */
    }
    window.setTimeout(() => {
      void load();
      setToggling(false);
    }, 600);
  }, [toggling, status, load]);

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
  let text: string;
  let title: string;
  let mod = "";
  if (!status.online) {
    text = "离线";
    title = "陪玩字幕 game-buddy 没在跑";
    mod = "off";
  } else if (status.ai_buddy === false) {
    text = "关";
    title = "AI陪玩已关：不主动说话、不看摄像头（点左边「AI陪玩」开启）";
    mod = "off";
  } else if (status.busy || pending) {
    text = "思考…";
    title = "AI正在处理本轮唤醒或对话";
    mod = "busy";
  } else if (status.next_at == null) {
    text = "关";
    title = status.game_online
      ? "游戏里巡视没开（game-buddy config auto_chat_minutes=0）"
      : "闲时看一眼没开（game-buddy config idle_cam.minutes=0）";
    mod = "off";
  } else {
    text = formatCountdown(status.next_at * 1000 - now);
    title = status.game_online
      ? `游戏中：${text} 后AI主动说一句（本轮等待 ${gapLong}）。点一下立刻看摄像头`
      : `${text} 后AI用转头摄像头看你在干嘛（本轮等待 ${gapLong}）。点一下立刻看摄像头`;
  }
  return (
    <>
      <button
        type="button"
        className={`desktop-taskbar-idlecam desktop-taskbar-idlecam--${buddyOn ? "on" : "off"}`}
        title={
          !status.online
            ? "陪玩字幕 game-buddy 没在跑"
            : buddyOn
              ? "AI陪玩开着：游戏里陪你聊，离线时闲时看一眼。点一下关掉（热键照常）"
              : "AI陪玩关着：不主动说话。点一下开启"
        }
        disabled={!status.online || toggling}
        onClick={() => void toggleBuddy()}
      >
        <span className="desktop-taskbar-idlecam-label">AI陪玩</span>
        <span className="desktop-taskbar-idlecam-value">{!status.online ? "离线" : buddyOn ? "开" : "关"}</span>
      </button>
      <button
        type="button"
        className={`desktop-taskbar-activity desktop-taskbar-activity--${activity}`}
        title={`${activityTitle}；点一下弹窗调挡位`}
        onClick={() => {
          void getElectronApi()?.toggleActivityPopup?.();
        }}
      >
        <span className="desktop-taskbar-idlecam-label">活跃度</span>
        <span className="desktop-taskbar-idlecam-value">{hasGap ? formatGapShort(status.gap_sec!) : "—"}</span>
      </button>
      <button
        type="button"
        className={`desktop-taskbar-idlecam${mod ? ` desktop-taskbar-idlecam--${mod}` : ""}`}
        title={title}
        disabled={!status.online || pending}
        onClick={() => void lookNow()}
      >
        <span className="desktop-taskbar-idlecam-label">AI下次唤醒</span>
        <span className="desktop-taskbar-idlecam-value">{text}</span>
      </button>
    </>
  );
}

function TaskbarChrome() {
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState("");
  const [shortcuts, setShortcuts] = useState<TaskbarPinnedShortcut[]>([]);
  const [openWindows, setOpenWindows] = useState<TaskbarOpenWindow[]>([]);
  const [trayIcons, setTrayIcons] = useState<TaskbarTrayIcon[]>([]);
  const [battery, setBattery] = useState<TaskbarBattery | null>(null);
  const { volume, changeVolume, toggleMute } = useTaskbarVolume();
  const windowsRef = useRef<HTMLDivElement | null>(null);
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

  useEffect(() => {
    void getElectronApi()
      ?.listTaskbarShortcuts?.()
      .then((rows) => setShortcuts(rows ?? []))
      .catch(() => setShortcuts([]));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getElectronApi()
        ?.listOpenWindows?.()
        .then((rows) => {
          if (!cancelled) setOpenWindows(rows ?? []);
        })
        .catch(() => {
          if (!cancelled) setOpenWindows([]);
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
    const load = () => {
      void getElectronApi()
        ?.listTrayIcons?.()
        .then((rows) => {
          if (!cancelled) setTrayIcons(rows ?? []);
        })
        .catch(() => {
          if (!cancelled) setTrayIcons([]);
        });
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

  const quit = useCallback(() => {
    void getElectronApi()?.quitDesktopApp?.();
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

  const openTaskManager = useCallback(() => {
    void getElectronApi()
      ?.openTaskManager?.()
      .then((result) => {
        if (result && !result.success) setNotice(result.message || "打不开任务管理器");
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  const toggleKeyboard = useCallback(() => {
    void getElectronApi()
      ?.toggleTouchKeyboard?.()
      .then((result) => {
        if (result?.message) setNotice(result.message);
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  /** 一键熄屏：启动屏保并关闭显示器，动鼠标/键盘恢复（WebView2 宿主原生能力） */
  const sleepDisplay = useCallback(() => {
    void getElectronApi()
      ?.sleepDisplay?.()
      .then((result) => {
        if (result && !result.success) setNotice(result.message || "熄屏失败");
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  const clock = formatClock(now);

  return (
    <div className="desktop-taskbar">
      <button type="button" className="desktop-taskbar-btn desktop-taskbar-btn--accent" onClick={toggleMenu}>
        菜单
      </button>
      <div className="desktop-taskbar-shortcuts">
        {shortcuts.map((item) => (
          <button
            key={item.lnkPath}
            type="button"
            className="desktop-taskbar-shortcut"
            title={`${item.name}（左键打开，右键移除）`}
            onClick={() => launchShortcut(item)}
            onContextMenu={(event) => {
              event.preventDefault();
              removeShortcut(item);
            }}
          >
            {item.iconDataUrl ? (
              <img src={item.iconDataUrl} alt="" />
            ) : (
              <span>{item.name.slice(0, 1)}</span>
            )}
          </button>
        ))}
      </div>
      <div className="desktop-taskbar-windows-wrap">
        <div className="desktop-taskbar-windows" ref={windowsRef} onScroll={updateWindowsScroll}>
          {openWindows.map((item) => (
            <button
              key={item.hwnd}
              type="button"
              data-hwnd={item.hwnd}
              className={
                "desktop-taskbar-window" +
                (item.active ? " desktop-taskbar-window--active" : "") +
                (item.minimized ? " desktop-taskbar-window--min" : "")
              }
              title={`${item.title}（左键切换，右键关闭）`}
              onClick={() => toggleWindow(item)}
              onContextMenu={(event) => {
                event.preventDefault();
                closeWindow(item);
              }}
            >
              {item.iconDataUrl ? <img src={item.iconDataUrl} alt="" /> : null}
              <span>{item.title}</span>
            </button>
          ))}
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
      <p className="desktop-taskbar-notice" title={notice}>
        {notice}
      </p>
      {getElectronApi()?.sleepDisplay ? (
        <button
          type="button"
          className="desktop-taskbar-btn desktop-taskbar-key"
          title="一键熄屏：启动屏保并关闭显示器（动一下鼠标键盘恢复）"
          onClick={sleepDisplay}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden focusable="false">
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </button>
      ) : null}
      <button type="button" className="desktop-taskbar-btn" title="打开任务管理器" onClick={openTaskManager}>
        管
      </button>
      <button type="button" className="desktop-taskbar-btn" title="退出助手并恢复 Windows 任务栏" onClick={quit}>
        退出
      </button>
      <button
        type="button"
        className="desktop-taskbar-btn desktop-taskbar-key"
        title="唤起或收起虚拟键盘"
        onClick={toggleKeyboard}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden focusable="false">
          <rect x="1" y="3" width="14" height="10" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M3.5 6h1.2M7.4 6h1.2M11.3 6h1.2M3.5 8.4h1.2M7.4 8.4h1.2M11.3 8.4h1.2M5 11h6" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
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
      <GameBuddyBadges now={now} />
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
  return <TaskbarChrome />;
}
