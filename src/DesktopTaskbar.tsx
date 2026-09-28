import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { getElectronApi } from "./electronApi";
import { getChatLiteApiUrl, getGitPushApiUrl } from "./chatProxyUrl";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import type {
  TaskbarBattery,
  TaskbarOpenWindow,
  TaskbarPinnedShortcut,
  TaskbarTrayIcon,
  TaskbarVolume,
  VirtualTouchpadInput,
} from "./electronApiTypes";
import { ROOT_NAV_ITEMS, ROOT_TAB_LABELS, type RootTab } from "./rootTabs";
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

  const open = (tab: RootTab) => {
    void getElectronApi()?.openAppPage?.(tab);
  };

  return (
    <div className="desktop-menu">
      {sections.map((section) => (
        <section key={section.label} className="desktop-menu-section">
          <h2>{section.label}</h2>
          <div className="desktop-menu-items">
            {section.tabs.map((tab) => (
              <button key={tab} type="button" onClick={() => open(tab)}>
                {ROOT_TAB_LABELS[tab]}
              </button>
            ))}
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

function sendTouchpad(input: VirtualTouchpadInput): void {
  getElectronApi()?.sendVirtualTouchpad?.(input);
}

function VirtualTouchpad() {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: false, x: 0, y: 0, t: 0, dragging: false });
  const moveFrac = useRef({ x: 0, y: 0 });
  const swallowUntil = useRef(0);
  const [dragMode, setDragMode] = useState(false);

  useEffect(() => {
    const swallow = (event: Event) => {
      if (Date.now() >= swallowUntil.current) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("pointerdown", swallow, true);
    window.addEventListener("click", swallow, true);
    return () => {
      window.removeEventListener("pointerdown", swallow, true);
      window.removeEventListener("click", swallow, true);
      if (gesture.current.dragging) sendTouchpad({ kind: "up", button: "left" });
    };
  }, []);

  const close = () => {
    void getElectronApi()?.toggleVirtualTouchpad?.();
  };

  const armSwallow = () => {
    swallowUntil.current = Date.now() + 160;
  };

  const onPadDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (Date.now() < swallowUntil.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size !== 1) return;
    gesture.current = { moved: false, x: event.clientX, y: event.clientY, t: Date.now(), dragging: false };
    if (!dragMode) return;
    gesture.current.dragging = true;
    armSwallow();
    sendTouchpad({ kind: "down", button: "left" });
  };

  const onPadMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(event.pointerId);
    if (!prev) return;
    const dx = event.clientX - prev.x;
    const dy = event.clientY - prev.y;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (Math.abs(dx) + Math.abs(dy) < 0.5) return;
    gesture.current.moved = true;
    if (pointers.current.size >= 2) {
      const delta = Math.round(-dy * 8);
      if (delta !== 0) sendTouchpad({ kind: "wheel", delta });
      return;
    }
    const gain = Math.max(1, window.devicePixelRatio) * 1.6;
    moveFrac.current.x += dx * gain;
    moveFrac.current.y += dy * gain;
    const mx = Math.trunc(moveFrac.current.x);
    const my = Math.trunc(moveFrac.current.y);
    moveFrac.current.x -= mx;
    moveFrac.current.y -= my;
    if (mx !== 0 || my !== 0) sendTouchpad({ kind: "move", dx: mx, dy: my });
  };

  const onPadUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.delete(event.pointerId);
    if (pointers.current.size > 0) return;
    const g = gesture.current;
    if (g.dragging) {
      g.dragging = false;
      armSwallow();
      sendTouchpad({ kind: "up", button: "left" });
      return;
    }
    const dist = Math.hypot(event.clientX - g.x, event.clientY - g.y);
    if (!g.moved && dist < 10 && Date.now() - g.t < 450) {
      armSwallow();
      sendTouchpad({ kind: "click", button: "left" });
    }
  };

  const clickButton = (button: "left" | "middle" | "right") => {
    armSwallow();
    sendTouchpad({ kind: "click", button });
  };

  const toggleDrag = () => {
    setDragMode((on) => {
      if (on && gesture.current.dragging) {
        gesture.current.dragging = false;
        sendTouchpad({ kind: "up", button: "left" });
      }
      return !on;
    });
  };

  return (
    <div className="desktop-touchpad">
      <div className="desktop-touchpad-bar">
        <span>虚拟触摸板</span>
        <button type="button" title="收起" onClick={close}>
          收起
        </button>
      </div>
      <div
        className="desktop-touchpad-pad"
        onPointerDown={onPadDown}
        onPointerMove={onPadMove}
        onPointerUp={onPadUp}
        onPointerCancel={onPadUp}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span>单指滑动移动光标，轻点单击</span>
        <span>双指上下滚动</span>
      </div>
      <div className="desktop-touchpad-actions">
        <button type="button" onClick={() => clickButton("left")}>
          左键
        </button>
        <button type="button" onClick={() => clickButton("middle")}>
          中键
        </button>
        <button type="button" onClick={() => clickButton("right")}>
          右键
        </button>
        <button
          type="button"
          className={dragMode ? "desktop-touchpad-drag--on" : ""}
          aria-pressed={dragMode}
          title="按住后，在触摸板上滑动会拖选"
          onClick={toggleDrag}
        >
          拖选
        </button>
      </div>
    </div>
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
  const [touchpadOpen, setTouchpadOpen] = useState(false);
  const [pushing, setPushing] = useState(false);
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

  /** 右键移除固定快捷方式：删 Quick Launch\User Pinned\TaskBar 下的 .lnk（仅 C# 宿主实现） */
  const removeShortcut = useCallback((item: TaskbarPinnedShortcut) => {
    if (!window.confirm(`从任务栏移除「${item.name}」？\n（只删这条固定快捷方式，不影响程序本身）`)) return;
    void getElectronApi()
      ?.removeTaskbarShortcut?.(item.lnkPath)
      .then((result) => {
        if (result && !result.success) {
          setNotice(result.message || `删不掉 ${item.name}`);
          return;
        }
        setShortcuts((prev) => prev.filter((row) => row.lnkPath !== item.lnkPath));
      })
      .catch((e: unknown) => {
        setNotice(e instanceof Error ? e.message : String(e));
      });
  }, []);

  /** 推送按钮：chat-proxy 在仓库根执行 git add/commit/push（关机不再自动 push，只手动推） */
  const sendPush = useCallback(async () => {
    if (pushing) return;
    setPushing(true);
    setNotice("正在推送…");
    try {
      const res = await fetch(getGitPushApiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json()) as { success?: boolean; message?: string };
      setNotice(data.message || (res.ok ? "推送完成" : `HTTP ${res.status}`));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setPushing(false);
    }
  }, [pushing]);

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

  useEffect(() => {
    return getElectronApi()?.onVirtualTouchpad?.((open) => setTouchpadOpen(open));
  }, []);

  const toggleTouchpad = useCallback(() => {
    void getElectronApi()
      ?.toggleVirtualTouchpad?.()
      .then((result) => {
        if (!result) return;
        setTouchpadOpen(result.open);
        if (result.message) setNotice(result.message);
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
            title={item.title}
            onClick={() => toggleWindow(item)}
          >
            {item.iconDataUrl ? <img src={item.iconDataUrl} alt="" /> : null}
            <span>{item.title}</span>
          </button>
        ))}
      </div>
      <p className="desktop-taskbar-notice" title={notice}>
        {notice}
      </p>
      <button
        type="button"
        className="desktop-taskbar-btn"
        title="git add / commit / push 到 origin（手动推送）"
        disabled={pushing}
        onClick={() => void sendPush()}
      >
        {pushing ? "推送中" : "推送"}
      </button>
      <button type="button" className="desktop-taskbar-btn" title="打开任务管理器" onClick={openTaskManager}>
        任务管理器
      </button>
      <button type="button" className="desktop-taskbar-btn" title="退出助手并恢复 Windows 任务栏" onClick={quit}>
        退出
      </button>
      <button
        type="button"
        className={
          "desktop-taskbar-btn desktop-taskbar-key" + (touchpadOpen ? " desktop-taskbar-key--on" : "")
        }
        title="唤起或收起虚拟触摸板"
        aria-pressed={touchpadOpen}
        onClick={toggleTouchpad}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden focusable="false">
          <rect x="1.2" y="3" width="13.6" height="10" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <circle cx="8" cy="8" r="1.45" fill="currentColor" />
        </svg>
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
      <time className="desktop-taskbar-clock" dateTime={new Date(now).toISOString()}>
        <span className="desktop-taskbar-clock-time">{clock.time}</span>
        <span className="desktop-taskbar-clock-date">{clock.date}</span>
      </time>
    </div>
  );
}

function isTouchpadWindow(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("pad") === "1";
  } catch {
    return false;
  }
}

export default function DesktopTaskbar() {
  if (isPageMenuWindow()) return <PageMenu />;
  if (isVolumeWindow()) return <VolumePopup />;
  if (isTouchpadWindow()) return <VirtualTouchpad />;
  return <TaskbarChrome />;
}
