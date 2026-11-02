import { useCallback, useEffect, useRef, useState } from "react";
import { getElectronApi } from "./electronApi";
import { getChatLiteApiUrl, getGameBuddyIdleCamApiUrl, getGameBuddyIdleLookApiUrl } from "./chatProxyUrl";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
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

function PageMenu() {
  const group = ROOT_NAV_ITEMS.find((item) => item.kind === "group");
  const sections = group && group.kind === "group" ? group.sections ?? [] : [];
  const { bind: bindClickVsDrag } = useClickVsDrag();

  const open = (tab: RootTab) => {
    if (isRootTabOpenAsPopup(tab)) {
      openRootTabAsPopup(tab);
      return;
    }
    void getElectronApi()?.openAppPage?.(tab);
  };

  return (
    <div className="desktop-menu">
      {sections.map((section) => (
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
      ))}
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

const TASKBAR_CHAT_RECENT_KEY = "chat-lite-taskbar-recent";
const TASKBAR_CHAT_TIMEOUT_MS = 290_000;

type TaskbarChatTurn = { role: "user" | "assistant"; text: string };

function loadTaskbarChatRecent(): TaskbarChatTurn[] {
  try {
    const raw = readScopedLocal(TASKBAR_CHAT_RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TaskbarChatTurn =>
        !!item &&
        typeof item === "object" &&
        ((item as TaskbarChatTurn).role === "user" || (item as TaskbarChatTurn).role === "assistant") &&
        typeof (item as TaskbarChatTurn).text === "string",
    );
  } catch {
    return [];
  }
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

/** chat-proxy /api/game-buddy/idle-cam 的回包（正本 game-buddy/app/main.py _idle_cam_status）。 */
type IdleCamStatus = {
  ok: boolean;
  online: boolean;
  enabled?: boolean;
  minutes?: number;
  next_at?: number | null; // epoch 秒
  game_online?: boolean;
  busy?: boolean;
};

const IDLE_CAM_POLL_MS = 15000;

function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/**
 * 时钟左边的「AI看摄像头」倒计时：AI（game-buddy）闲时看一眼下次是什么时候。
 * 15s 轮询一次 next_at，中间用本机时钟每秒走；点一下立刻看一眼。
 */
function IdleCamBadge({ now }: { now: number }) {
  const [status, setStatus] = useState<IdleCamStatus | null>(null);
  const [pending, setPending] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(getGameBuddyIdleCamApiUrl(), { cache: "no-store" });
      setStatus((await res.json()) as IdleCamStatus);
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

  if (!status) return null;
  let text: string;
  let title: string;
  let mod = "";
  if (!status.online) {
    text = "离线";
    title = "陪玩字幕 game-buddy 没在跑";
    mod = "off";
  } else if (!status.enabled) {
    text = "关";
    title = "闲时看一眼已关（game-buddy config idle_cam.minutes=0）";
    mod = "off";
  } else if (status.busy || pending) {
    text = "看…";
    title = "AI正在用摄像头看";
    mod = "busy";
  } else {
    text = status.next_at != null ? formatCountdown(status.next_at * 1000 - now) : "—";
    const every = `每 ${status.minutes ?? "?"} 分钟`;
    if (status.game_online) {
      title = `游戏中：到点不看，退出游戏后再看（${every}）`;
      mod = "paused";
    } else {
      title = `${text} 后AI用转头摄像头看你在干嘛（${every}）。点一下立刻看`;
    }
  }
  return (
    <button
      type="button"
      className={`desktop-taskbar-idlecam${mod ? ` desktop-taskbar-idlecam--${mod}` : ""}`}
      title={title}
      disabled={!status.online || pending}
      onClick={() => void lookNow()}
    >
      <span className="desktop-taskbar-idlecam-label">AI看摄像头</span>
      <span className="desktop-taskbar-idlecam-value">{text}</span>
    </button>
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
  const [chatDraft, setChatDraft] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const chatRecent = useRef<TaskbarChatTurn[]>(loadTaskbarChatRecent());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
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

  const sendChat = useCallback(async () => {
    const text = chatDraft.trim();
    if (chatSending) return;
    setChatSending(true);
    setChatDraft("");
    setNotice(text ? "正在回复…" : "正在截屏并回复…");
    try {
      const backend = readScopedLocal("chat-lite-backend") === "cursor" ? "cursor" : "glm";
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), TASKBAR_CHAT_TIMEOUT_MS);
      const res = await fetch(getChatLiteApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          backend,
          shot: true,
          recent: chatRecent.current.slice(-8),
        }),
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        error?: string;
        backend?: string;
        durationMs?: number;
        screenshotPath?: string;
      };
      const reply = (data.reply || data.error || "").trim() || (res.ok ? "（空回复）" : `HTTP ${res.status}`);
      const next = [
        ...chatRecent.current,
        { role: "user" as const, text: text || "（只发截图）" },
        { role: "assistant" as const, text: reply },
      ].slice(-8);
      chatRecent.current = next;
      try {
        writeScopedLocal(TASKBAR_CHAT_RECENT_KEY, JSON.stringify(next));
      } catch {
        /* 任务栏记不住上下文时，这一轮字幕仍然显示 */
      }
      const shown = await getElectronApi()?.showDesktopSubtitle?.(reply);
      if (shown && !shown.success) setNotice(shown.message || "字幕没显示出来");
      else setNotice("");
    } catch (e) {
      const detail =
        e instanceof DOMException && e.name === "AbortError"
          ? "回复超时"
          : e instanceof Error
            ? e.message
            : String(e);
      setChatDraft(text);
      setNotice(detail);
    } finally {
      setChatSending(false);
    }
  }, [chatDraft, chatSending]);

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

  const clock = formatClock(now);

  return (
    <div className="desktop-taskbar">
      <button type="button" className="desktop-taskbar-btn desktop-taskbar-btn--accent" onClick={toggleMenu}>
        菜单
      </button>
      <form
        className="desktop-taskbar-chat"
        onSubmit={(event) => {
          event.preventDefault();
          void sendChat();
        }}
      >
        <input
          type="text"
          value={chatDraft}
          placeholder={chatSending ? "正在回复…" : "对 AI 说，留空只发截图"}
          disabled={chatSending}
          title="留空发送：只附主屏幕截图"
          aria-label="AI 聊天"
          onChange={(event) => setChatDraft(event.target.value)}
        />
        <button type="submit" className="desktop-taskbar-btn" disabled={chatSending} title="留空发送：只附主屏幕截图">
          {chatSending ? "…" : "发送"}
        </button>
      </form>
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
      <div className="desktop-taskbar-windows">
        {openWindows.map((item) => (
          <button
            key={item.hwnd}
            type="button"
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
      <p className="desktop-taskbar-notice" title={notice}>
        {notice}
      </p>
      <button type="button" className="desktop-taskbar-btn" title="打开任务管理器" onClick={openTaskManager}>
        任务管理器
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
              title={item.name}
              onClick={() => openTrayIcon(item)}
            >
              {item.iconDataUrl ? <img src={item.iconDataUrl} alt="" /> : <span>{item.name.slice(0, 1)}</span>}
            </button>
          ))}
        </div>
      ) : null}
      <IdleCamBadge now={now} />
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
  return <TaskbarChrome />;
}
