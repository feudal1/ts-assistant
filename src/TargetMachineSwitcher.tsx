/**
 * 「接口电脑」切换器（主界面头部）：把数据接口（chat-proxy 源）切到机群里另一台电脑，
 * 对话 / 图谱 / BOM / 工作流等数据随接口落到目标电脑的 E:\my_data。
 * 机器清单来自源码机机群注册表——每台打开工作项目助手的电脑都会自动登记。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchFleetMachines,
  getFleetMachineOrigin,
  getSelectedTargetMachine,
  setSelectedTargetMachine,
  type FleetMachineRow,
} from "./fleetMachinesApi";
import { getChatProxyDefaultOrigin } from "./chatProxyUrl";

async function probeOrigin(origin: string, timeoutMs = 2500): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${origin}/api/access-info`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export default function TargetMachineSwitcher() {
  const selected = getSelectedTargetMachine();
  const [machines, setMachines] = useState<FleetMachineRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const loadMachines = useCallback(async () => {
    setLoadError("");
    try {
      const rows = await fetchFleetMachines();
      setMachines(rows);
    } catch (e) {
      setMachines([]);
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (open) void loadMachines();
  }, [open, loadMachines]);

  useEffect(() => {
    if (!open) return;
    const onDocPointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && rootRef.current.contains(event.target)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => document.removeEventListener("pointerdown", onDocPointerDown);
  }, [open]);

  const pick = useCallback(
    async (row: FleetMachineRow | null) => {
      if (busyId) return;
      const current = getSelectedTargetMachine();
      if (!row && !current) {
        setOpen(false);
        return;
      }
      if (row && current && row.id === current.id) {
        setOpen(false);
        return;
      }
      const origin = row ? getFleetMachineOrigin(row) : "";
      setBusyId(row?.id ?? "__local");
      setNotice("");
      if (origin) {
        const reachable = await probeOrigin(origin);
        if (!reachable) {
          setNotice(`连不上 ${row?.name}（${origin}），保持原接口不变`);
          setBusyId(null);
          return;
        }
      }
      setSelectedTargetMachine(row && origin ? { id: row.id, name: row.name, origin } : null);
      window.location.reload();
    },
    [busyId],
  );

  const triggerLabel = selected ? selected.name : "本机接口";
  const defaultOrigin = getChatProxyDefaultOrigin();

  return (
    <div className="target-machine" ref={rootRef}>
      <button
        type="button"
        className="app-log-header-toggle target-machine-trigger"
        title="切换数据接口电脑：把对话 / 图谱 / BOM / 工作流等数据接口切到选中的电脑，数据落到那台电脑的 E:\my_data。打开工作助手的电脑会自动登记到这里。"
        aria-pressed={!!selected}
        onClick={() => setOpen((v) => !v)}
      >
        {selected ? <span className="tm-dot tm-dot--remote" /> : null}
        接口:{triggerLabel}
      </button>
      {open ? (
        <div className="target-machine-menu" role="menu">
          <div className="tm-menu-title">选择数据接口电脑（数据将写入该电脑）</div>
          <button
            type="button"
            className="tm-item"
            disabled={busyId === "__local"}
            onClick={() => void pick(null)}
          >
            <span className="tm-dot tm-dot--online" />
            <span className="tm-item-main">
              <span className="tm-item-name">本机 / 自动跟随配置</span>
              <span className="tm-item-sub">{defaultOrigin}</span>
            </span>
            {!selected ? <span className="tm-item-badge">当前</span> : null}
          </button>
          {(machines ?? []).map((row) => {
            const origin = getFleetMachineOrigin(row);
            const isCurrent = selected?.id === row.id;
            return (
              <button
                key={row.id}
                type="button"
                className="tm-item"
                disabled={!origin || isCurrent || busyId === row.id}
                title={
                  origin
                    ? `把数据接口切到 ${origin}`
                    : "这台电脑的接口服务未运行或版本较旧（未上报局域网地址），暂不能切换"
                }
                onClick={() => void pick(row)}
              >
                <span className={`tm-dot${row.online ? " tm-dot--online" : ""}`} />
                <span className="tm-item-main">
                  <span className="tm-item-name">{row.name}</span>
                  <span className="tm-item-sub">
                    {origin || "接口服务未运行"}
                    {row.online ? "" : " · 离线"}
                  </span>
                </span>
                {isCurrent ? <span className="tm-item-badge">当前</span> : null}
              </button>
            );
          })}
          {machines !== null && machines.length === 0 && !loadError ? (
            <div className="tm-menu-notice tm-menu-notice--muted">
              机群里还没有其他电脑登记（打开一次工作助手后会出现在这里）
            </div>
          ) : null}
          {loadError ? <div className="tm-menu-notice">机群清单不可用：{loadError}</div> : null}
          {notice ? <div className="tm-menu-notice">{notice}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
