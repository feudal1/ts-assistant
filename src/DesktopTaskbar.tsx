import { useCallback, useEffect, useRef, useState } from "react";
import { getElectronApi } from "./electronApi";
import type {
  TaskbarBattery,
  TaskbarOpenWindow,
  TaskbarPinnedShortcut,
  TaskbarTrayIcon,
  TaskbarVolume,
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

function TaskbarChrome() {
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState("");
  const [shortcuts, setShortcuts] = useState<TaskbarPinnedShortcut[]>([]);
  const [openWindows, setOpenWindows] = useState<TaskbarOpenWindow[]>([]);
  const [trayIcons, setTrayIcons] = useState<TaskbarTrayIcon[]>([]);
  const [battery, setBattery] = useState<TaskbarBattery | null>(null);
  const [volume, setVolume] = useState<TaskbarVolume | null>(null);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeDrag = useRef(false);
  const volumeTimer = useRef<number | null>(null);
  const volumeBox = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    if (!volumeOpen) return;
    const onDown = (event: PointerEvent) => {
      if (volumeBox.current?.contains(event.target as Node)) return;
      setVolumeOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [volumeOpen]);

  const toggleMute = useCallback(() => {
    void getElectronApi()
      ?.toggleTaskbarMute?.()
      .then((row) => {
        if (row) setVolume(row);
      })
      .catch(() => undefined);
  }, []);

  const toggleMenu = useCallback(() => {
    void getElectronApi()?.togglePageMenu?.();
  }, []);

  const quit = useCallback(() => {
    void getElectronApi()?.quitDesktopApp?.();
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
      <div className="desktop-taskbar-shortcuts">
        {shortcuts.map((item) => (
          <button
            key={item.lnkPath}
            type="button"
            className="desktop-taskbar-shortcut"
            title={item.name}
            onClick={() => launchShortcut(item)}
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
          ref={volumeBox}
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
            title={volumeOpen ? "收起音量" : "调节音量"}
            onClick={() => setVolumeOpen((open) => !open)}
            onContextMenu={(event) => {
              event.preventDefault();
              toggleMute();
            }}
          >
            <VolumeIcon muted={volume.muted} percent={volume.percent} />
          </button>
          {volumeOpen ? (
            <input
              type="range"
              min={0}
              max={100}
              value={volume.muted ? 0 : volume.percent}
              aria-label="系统音量"
              onPointerDown={() => {
                volumeDrag.current = true;
              }}
              onPointerUp={() => {
                if (volumeTimer.current === null) volumeDrag.current = false;
              }}
              onPointerCancel={() => {
                if (volumeTimer.current === null) volumeDrag.current = false;
              }}
              onChange={(event) => changeVolume(Number(event.target.value))}
            />
          ) : null}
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

export default function DesktopTaskbar() {
  if (isPageMenuWindow()) return <PageMenu />;
  return <TaskbarChrome />;
}
