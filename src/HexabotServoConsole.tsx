import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { buildHexapod } from "./feudalworld/hexapod";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import { CRAWL_GAIT, buildCrawlTargets, servoAnglesFromJoints } from "./hexabotGait";
import {
  ANGLE_MAX,
  DEFAULT_ZERO_POSES,
  HEXABOT_LAYOUTS,
  JOINT_LABEL,
  SERVO_POSES,
  angleFromTick,
  clamp,
  jointAngles,
  makeChannels,
  parseStoredState,
  poseAngles,
  restoreChannels,
  tickFromAngle,
  withChannel,
  type HexabotLayoutId,
  type ServoChannel,
  type ServoPose,
} from "./hexabotServo";

const STORAGE_KEY = "hexabot-servo-v8";
const DEFAULT_PI_HOST = "192.168.1.15";
const DEFAULT_PI_PORT = 8770;
const POLL_MS = 3000;
const SEND_DELAY_MS = 90;

type ModelData = {
  components: Parameters<typeof buildHexapod>[0];
  definition: Parameters<typeof buildHexapod>[1];
};
const MODEL_CACHE = new Map<HexabotLayoutId, Promise<ModelData>>();

function loadModel(layoutId: HexabotLayoutId): Promise<ModelData> {
  const cached = MODEL_CACHE.get(layoutId);
  if (cached) return cached;
  const request = fetch(HEXABOT_LAYOUTS[layoutId].modelUrl)
    .then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "模型加载失败");
      return { components: data.components, definition: data.definition } as ModelData;
    })
    .catch((error) => {
      MODEL_CACHE.delete(layoutId);
      throw error;
    });
  MODEL_CACHE.set(layoutId, request);
  return request;
}

/** 12 路舵机 → 真实 CAD 模型（不做物理仿真，直接摆关节）。 */
function ServoModel({ layoutId, angles, view, onStatus }: {
  layoutId: HexabotLayoutId;
  angles: number[];
  view: "photo" | "rear";
  onStatus: (text: string) => void;
}) {
  const root = useMemo(() => {
    const group = new THREE.Group();
    group.name = "hexabot-servo-virtual";
    return group;
  }, []);
  const rigRef = useRef<ReturnType<typeof buildHexapod> | null>(null);
  const anglesRef = useRef(angles);
  anglesRef.current = angles;

  useEffect(() => {
    let alive = true;
    let rig: ReturnType<typeof buildHexapod> | null = null;
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    onStatus("正在加载 CAD 模型…");
    loadModel(layoutId).then((data) => {
      if (!alive) return;
      try {
        rig = buildHexapod(data.components, data.definition, layoutId === "hex" ? 6 : 12.5);
        rigRef.current = rig;
        root.add(rig.model);
        rig.apply(anglesRef.current);
        rig.model.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            geometries.add(object.geometry);
            const material = object.material as THREE.Material;
            if (material) materials.add(material);
          }
        });
        onStatus(`${HEXABOT_LAYOUTS[layoutId].name} 已就绪 · 拖动右侧滑块看关节动作`);
      } catch (error) {
        onStatus(`虚拟模型构建失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }).catch((error) => {
      if (alive) onStatus(`虚拟模型加载失败：${error instanceof Error ? error.message : String(error)}`);
    });
    return () => {
      alive = false;
      rigRef.current = null;
      if (rig) root.remove(rig.model);
      geometries.forEach((geometry) => geometry.dispose());
      materials.forEach((material) => material.dispose());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutId, root]);

  useEffect(() => {
    const rig = rigRef.current;
    if (!rig) return;
    try {
      rig.apply(angles);
    } catch {
      /* 模型还没就绪时忽略 */
    }
  }, [angles]);

  const span = layoutId === "hex" ? 9 : 6;
  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[30, 50, 20]} intensity={1.15} castShadow />
      <primitive object={root} />
      <gridHelper args={[span * 2, 24, "#3d5a50", "#22302b"]} position={[0, -0.01, 0]} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} receiveShadow>
        <planeGeometry args={[span * 2.4, span * 2.4]} />
        <meshStandardMaterial color="#16201b" />
      </mesh>
      <OrbitControls makeDefault target={targetFor(layoutId, view)} maxDistance={span * 6} minDistance={span * 0.4} />
    </>
  );
}

const cameraFor = (layoutId: HexabotLayoutId, view: "photo" | "rear"): [number, number, number] => {
  if (layoutId === "hex") return view === "photo" ? [-8, 10, 9] : [0, 10.5, -14];
  return view === "photo" ? [-7, 11, 8] : [0, 6.4, -9];
};
const targetFor = (layoutId: HexabotLayoutId, view: "photo" | "rear"): [number, number, number] =>
  [0, view === "photo" ? (layoutId === "hex" ? 1.0 : 0.7) : (layoutId === "hex" ? 1.3 : 1.15), 0];

type LogEntry = { at: string; text: string; tone: "ok" | "warn" | "err" };

type AgentStatus = {
  ok?: boolean;
  voltage: number | null;
  servos: Record<string, number>;
  board?: string;
  mock?: boolean;
};

type AgentDevice = { host: string; port: number };
/** 端口上是舵机代理，但读状态就断开的（旧版代理 / 控制板异常）。 */
type AgentBroken = { host: string; port: number; error: string };

export default function HexabotServoConsole() {
  const narrow = useIsNarrow();
  const stored = useMemo(() => parseStoredState(readScopedLocal(STORAGE_KEY)), []);
  const legacyHost = useMemo(() => {
    try {
      const panel = JSON.parse(readScopedLocal("hexabot-panel") || "{}") as { piHost?: string };
      return typeof panel.piHost === "string" ? panel.piHost : "";
    } catch {
      return "";
    }
  }, []);
  const initialLayout: HexabotLayoutId = stored.layoutId === "hex" ? "hex" : "quad";
  const [layoutId, setLayoutId] = useState<HexabotLayoutId>(initialLayout);
  const [channels, setChannels] = useState<ServoChannel[]>(() => restoreChannels(stored, initialLayout));
  const [mode, setMode] = useState<"virtual" | "real">(stored.mode === "real" ? "real" : "virtual");
  const [host, setHost] = useState(stored.host || legacyHost || DEFAULT_PI_HOST);
  const [port, setPort] = useState(Number(stored.port) || DEFAULT_PI_PORT);
  const [center, setCenter] = useState(typeof stored.center === "number" ? clamp(stored.center, 0, ANGLE_MAX) : 120);
  const [zeroPoses, setZeroPoses] = useState<Partial<Record<HexabotLayoutId, number[]>>>(() => ({
    ...DEFAULT_ZERO_POSES,
    ...(stored.zeroPoses || {}),
  }));
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [voltage, setVoltage] = useState<number | null>(null);
  const [boardLabel, setBoardLabel] = useState("");
  const [reads, setReads] = useState<Record<number, number>>({});
  const [scanIds, setScanIds] = useState<number[]>([]);
  const [discovered, setDiscovered] = useState<{ host: string; port: number; board?: string; mock?: boolean }[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [gaitOn, setGaitOn] = useState(false);
  const [crawlOn, setCrawlOn] = useState(false);
  const [status, setStatus] = useState("虚拟舵机台：拖动滑块摆模型，不会连接硬件。");
  const [log, setLog] = useState<LogEntry[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cameraView, setCameraView] = useState<"photo" | "rear">(() =>
    readScopedLocal("hexabot-camera-view") === "rear" ? "rear" : "photo");
  const [profileReady, setProfileReady] = useState(false);
  const [sending, setSending] = useState(false);
  const hostTouched = useRef(false);
  const portTouched = useRef(false);
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
  const crawlActiveRef = useRef(false);
  const crawlSendingRef = useRef(false);
  const crawlStartRef = useRef(0);
  const crawlStartQRef = useRef<number[]>([]);

  const layout = HEXABOT_LAYOUTS[layoutId];
  const angles = useMemo(() => jointAngles(layoutId, channels, zeroPoses[layoutId]), [layoutId, channels, zeroPoses]);
  const duplicateIds = useMemo(() => {
    const seen = new Map<number, number>();
    for (const channel of channels) seen.set(channel.id, (seen.get(channel.id) || 0) + 1);
    return [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id);
  }, [channels]);

  const appendLog = useCallback((text: string, tone: LogEntry["tone"] = "ok") => {
    const at = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    setLog((previous) => [{ at, text, tone }, ...previous].slice(0, 60));
  }, []);

  useEffect(() => {
    writeScopedLocal(STORAGE_KEY, JSON.stringify({
      layoutId,
      mode,
      host,
      port,
      center,
      channels: channels.map((channel) => ({ id: channel.id, angle: channel.angle, dir: channel.dir, center: channel.center, legIndex: channel.legIndex })),
      zeroPoses,
    }));
  }, [layoutId, mode, host, port, center, channels, zeroPoses]);

  useEffect(() => {
    writeScopedLocal("hexabot-camera-view", cameraView);
  }, [cameraView]);

  // 0 位/ID/布局存到 chat-proxy，电脑和手机打开同一套标定；实时角度仍各端本地。
  useEffect(() => {
    let alive = true;
    fetch("/api/hexabot/profile")
      .then((response) => response.json())
      .then((data: { servo?: unknown }) => {
        if (!alive) return;
        const servo = data.servo as {
          layoutId?: HexabotLayoutId;
          center?: number;
          channels?: { id: number; angle: number; dir: 1 | -1; center: number; legIndex?: number }[];
          zeroPoses?: Partial<Record<HexabotLayoutId, number[]>>;
        } | null;
        if (!servo || !servo.layoutId || !Array.isArray(servo.channels)) return;
        const nextLayout: HexabotLayoutId = servo.layoutId === "hex" ? "hex" : "quad";
        setLayoutId(nextLayout);
        setChannels(restoreChannels(servo, nextLayout));
        setZeroPoses(servo.zeroPoses || DEFAULT_ZERO_POSES);
        if (typeof servo.center === "number") setCenter(clamp(servo.center, 0, ANGLE_MAX));
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setProfileReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const profileJson = useMemo(() => JSON.stringify({
    layoutId,
    center,
    channels: channels.map((channel) => ({
      id: channel.id,
      dir: channel.dir,
      center: channel.center,
      legIndex: channel.legIndex,
    })),
    zeroPoses,
  }), [layoutId, center, channels, zeroPoses]);

  useEffect(() => {
    if (!profileReady) return;
    const timer = window.setTimeout(() => {
      fetch("/api/hexabot/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ servo: JSON.parse(profileJson) }),
      }).catch(() => undefined);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [profileJson, profileReady]);

  // 没保存过地址时，用 chat-proxy 记住的最近部署地址（deploy 脚本 / 上次连接会写）。
  useEffect(() => {
    if (stored.host) return;
    let alive = true;
    fetch("/api/hexabot/config")
      .then((response) => response.json())
      .then((data: { host?: string; port?: number }) => {
        if (!alive || !data.host || hostTouched.current || portTouched.current) return;
        setHost(data.host);
        setPort(Number(data.port) || DEFAULT_PI_PORT);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [stored.host]);

  const connQuery = useCallback(() => `host=${encodeURIComponent(host.trim())}&port=${port}`, [host, port]);

  const callApi = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const separator = path.includes("?") ? "&" : "?";
    const response = await fetch(`/api/hexabot${path}${separator}${connQuery()}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `接口 HTTP ${response.status}`);
    return data as T;
  }, [connQuery]);

  /** 停止实机慢速爬行；home=true 时再把四蹄缓动回 0 位站姿（急停/断开不发）。 */
  const stopCrawl = useCallback((reason = "已停止慢速爬行（舵机保持当前姿势）", home = false) => {
    const wasActive = crawlActiveRef.current;
    crawlActiveRef.current = false;
    setCrawlOn(false);
    if (!wasActive) return;
    setStatus(reason);
    appendLog(reason, "warn");
    if (!home || mode !== "real" || !connected) return;
    const base = zeroPoses[layoutId] || DEFAULT_ZERO_POSES.quad;
    const nowChannels = channelsRef.current;
    if (!base || base.length !== nowChannels.length) return;
    const angles = servoAnglesFromJoints(nowChannels, base, base);
    const items = angles.map((angle, index) => ({ id: nowChannels[index].id, pos: tickFromAngle(angle) }));
    void callApi("/move", { method: "POST", body: JSON.stringify({ items, ms: 600 }) })
      .then(() => {
        if (!crawlActiveRef.current) {
          setChannels((previous) => previous.map((channel, index) => ({
            ...channel,
            angle: clamp(angles[index], channel.minAngle, channel.maxAngle),
          })));
        }
      })
      .catch(() => undefined);
  }, [appendLog, callApi, connected, layoutId, mode, zeroPoses]);

  const applyReadPositions = useCallback((servos: Record<string, number>) => {
    setReads((previous) => {
      const next = { ...previous };
      for (const [id, tick] of Object.entries(servos)) next[Number(id)] = tick;
      return next;
    });
    setScanIds(Object.keys(servos).map(Number).sort((a, b) => a - b));
  }, []);

  /** 按指定地址读一次状态：自动找 IP 重连时不依赖 host/port state。 */
  const readAgentStatus = useCallback(async (targetHost: string, targetPort: number, ids: string) => {
    const query = `host=${encodeURIComponent(targetHost)}&port=${targetPort}`;
    const response = await fetch(`/api/hexabot/status?ids=${encodeURIComponent(ids)}&${query}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || `接口 HTTP ${response.status}`);
    return data as AgentStatus;
  }, []);

  const applyAgentStatus = useCallback((data: AgentStatus, targetHost: string, targetPort: number, silent: boolean) => {
    setConnected(true);
    setVoltage(typeof data.voltage === "number" ? data.voltage : null);
    setBoardLabel(`${data.board || "控制板"}${data.mock ? "（模拟）" : ""}`);
    applyReadPositions(data.servos || {});
    // 连接时把滑块同步到实际位置：虚拟模型跟着实机姿势走，且连接本身不下发任何动作。
    const servos = data.servos || {};
    if (Object.keys(servos).length) {
      setChannels((previous) => previous.map((channel) => {
        const tick = servos[String(channel.id)];
        if (tick === undefined) return channel;
        return { ...channel, angle: clamp(angleFromTick(tick), channel.minAngle, channel.maxAngle) };
      }));
    }
    setStatus(`已连接 ${targetHost}:${targetPort} · 电压 ${data.voltage == null ? "未知" : `${data.voltage.toFixed(2)}V`} · 滑块已同步实测角度${data.mock ? " · 模拟模式" : ""}`);
    if (!silent) appendLog(`连接成功：${data.board || "舵机控制板"}${data.mock ? "（mock）" : ""}`, "ok");
  }, [applyReadPositions, appendLog]);

  /** 扫局域网里的舵机代理；多个端口逐个试（旧端口填错也能找到默认 8770）。 */
  const scanAgents = useCallback(async (ports: number[]): Promise<{ devices: AgentDevice[]; broken: AgentBroken[] }> => {
    const devices: AgentDevice[] = [];
    const broken: AgentBroken[] = [];
    const seen = new Set<string>();
    for (const probePort of [...new Set(ports.filter((value) => Number.isInteger(value) && value > 0))]) {
      try {
        const response = await fetch("/api/hexabot/discover", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ port: probePort }),
        });
        if (!response.ok) continue;
        const data = await response.json();
        for (const item of (data.devices || []) as { host?: string; port?: number }[]) {
          if (!item.host) continue;
          const port = Number(item.port) || probePort;
          const key = `${item.host}:${port}`;
          if (seen.has(key)) continue;
          seen.add(key);
          devices.push({ host: item.host, port });
        }
        for (const item of (data.broken || []) as { host?: string; port?: number; error?: string }[]) {
          if (!item.host) continue;
          broken.push({ host: item.host, port: Number(item.port) || probePort, error: item.error || "" });
        }
      } catch {
        /* 这个端口扫不动就跳下一个 */
      }
    }
    return { devices, broken };
  }, []);

  const connectTo = useCallback(async (targetHost: string, targetPort: number, silent: boolean) => {
    const ids = channels.map((channel) => channel.id).join(",");
    await fetch("/api/hexabot/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host: targetHost, port: targetPort }),
    }).catch(() => undefined);
    const data = await readAgentStatus(targetHost, targetPort, ids);
    applyAgentStatus(data, targetHost, targetPort, silent);
    return data;
  }, [applyAgentStatus, channels, readAgentStatus]);

  /** 同一地址最多试 2 次：树莓派走 WiFi，偶尔一次 5 秒超时（板子重启/信道抖动）不该直接判连不上。 */
  const connectWithRetry = useCallback(async (targetHost: string, targetPort: number, silent: boolean) => {
    const failures: string[] = [];
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      if (attempt > 1) {
        setStatus(`${targetHost}:${targetPort} 第一次没响应，重试中（第 ${attempt} 次）…`);
        await new Promise((resolve) => window.setTimeout(resolve, 600));
      }
      try {
        return await connectTo(targetHost, targetPort, silent);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    setConnected(false);
    setBoardLabel("");
    throw new Error(failures[failures.length - 1] || "连接失败");
  }, [connectTo]);

  const connect = useCallback(async (silent = false) => {
    if (!host.trim()) {
      setStatus("先填写树莓派地址");
      return;
    }
    setConnecting(true);
    try {
      const target = { host: host.trim(), port };
      if (!silent) setStatus(`正在连接 ${target.host}:${target.port}…`);
      let failure = "";
      try {
        await connectTo(target.host, target.port, silent);
        return;
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        if (!silent) appendLog(`连接 ${target.host}:${target.port} 失败：${failure}`, "err");
      }
      // 树莓派 IP 会被 DHCP 改掉（端口也可能填错）：自动扫一遍局域网，找到代理再连一次。
      setStatus(`连接失败：${failure} · 正在扫描局域网找舵机代理…`);
      let scan = await scanAgents([DEFAULT_PI_PORT]);
      if (!scan.devices.length && target.port !== DEFAULT_PI_PORT) scan = await scanAgents([target.port]);
      if (!scan.devices.length) {
        const broken = scan.broken[0];
        if (broken) {
          // 端口上有舵机代理，但读状态就断：这不是 IP 变了，别再让人换地址瞎试。
          setStatus(`连接失败：${broken.host}:${broken.port} 上的舵机代理连得上但读不了状态 —— ${broken.error}`);
          appendLog(`自动找 IP：${broken.host}:${broken.port} 是舵机代理但读状态就断开 —— ${broken.error}`, "err");
          return;
        }
        setStatus(`连接失败：${failure} · 局域网里没扫到舵机代理（树莓派开机了吗？）`);
        appendLog("自动找 IP：局域网里没扫到舵机代理", "warn");
        return;
      }
      const { devices } = scan;
      const other = devices.find((item) => !(item.host === target.host && item.port === target.port));
      const pick = other || devices[0];
      if (other) {
        setHost(other.host);
        setPort(other.port);
        if (!silent) setStatus(`发现 ${other.host}:${other.port}，正在连接…`);
      } else if (!silent) {
        setStatus(`扫描到 ${pick.host}:${pick.port}（地址没变），再试一次…`);
      }
      try {
        await connectWithRetry(pick.host, pick.port, silent);
        appendLog(
          other
            ? `自动找到舵机代理 ${pick.host}:${pick.port}（原地址 ${target.host}:${target.port} 不通），已切过去`
            : `地址没变（${pick.host}:${pick.port}），重试后连上了`,
          "ok",
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setStatus(other
          ? `连接失败：${failure}（自动找到 ${pick.host}:${pick.port} 也连不上：${message}）`
          : `连接失败：${message}`);
        appendLog(`自动找 IP 后仍连接失败：${message}`, "err");
        try {
          const report = await fetch(
            `/api/hexabot/diag?host=${encodeURIComponent(pick.host)}&port=${pick.port}`,
          ).then((response) => response.json());
          if (report?.info?.ok && report?.problems?.length) {
            appendLog(
              `诊断：${pick.host}:${report.info.board || "控制板"}${report.info.mock ? "（mock）" : ""} 探活正常，` +
                `但 ${report.problems.join("；")}`,
              "warn",
            );
          }
        } catch {
          /* 诊断只是顺手，失败不挡主流程 */
        }
      }
    } finally {
      setConnecting(false);
    }
  }, [appendLog, connectWithRetry, host, port, scanAgents]);

  const disconnect = useCallback(() => {
    stopCrawl("已断开树莓派连接", false);
    setConnected(false);
    setVoltage(null);
    setBoardLabel("");
    setStatus("已断开实机（虚拟模型仍可操作）。");
    appendLog("已断开树莓派连接", "warn");
  }, [appendLog, stopCrawl]);

  useEffect(() => {
    if (mode !== "real" || !connected) return;
    let alive = true;
    let pollFails = 0;
    const timer = window.setInterval(async () => {
      // 慢速爬行时暂停轮询：树莓派代理读 12 路角度要 ~2 秒并占住 I/O 锁，会卡住迈步指令。
      if (!alive || document.visibilityState === "hidden" || crawlOn) return;
      const ids = channels.map((channel) => channel.id).join(",");
      try {
        const data = await callApi<{ voltage: number | null; servos: Record<string, number> }>(`/status?ids=${encodeURIComponent(ids)}`);
        if (!alive) return;
        if (pollFails > 0) {
          pollFails = 0;
          appendLog("轮询恢复，连接正常", "ok");
        }
        setVoltage(typeof data.voltage === "number" ? data.voltage : null);
        applyReadPositions(data.servos || {});
      } catch (error) {
        if (!alive) return;
        pollFails += 1;
        const message = error instanceof Error ? error.message : String(error);
        // WiFi 偶尔一次 5 秒超时不代表掉线：连续两次读不到才断开，单次只提示。
        if (pollFails < 2) {
          setStatus(`轮询超时（${message}），下一轮再试…`);
          appendLog(`轮询超时，继续重试：${message}`, "warn");
          return;
        }
        pollFails = 0;
        setConnected(false);
        setStatus(`连接已断开：${message}`);
        appendLog(`轮询连续失败，已断开：${message}`, "err");
      }
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [appendLog, applyReadPositions, callApi, channels, connected, crawlOn, mode]);

  const pending = useRef(new Map<number, number>());
  const sendTimer = useRef<number | undefined>(undefined);
  const sendingRef = useRef(false);
  const retryRef = useRef(false);

  const flushMoves = useCallback(async () => {
    sendTimer.current = undefined;
    if (sendingRef.current) {
      retryRef.current = true;
      return;
    }
    if (!connected) return;
    const items = [...pending.current.entries()].map(([id, angle]) => ({ id, pos: tickFromAngle(angle) }));
    pending.current.clear();
    if (!items.length) return;
    sendingRef.current = true;
    setSending(true);
    try {
      await callApi("/move", { method: "POST", body: JSON.stringify({ items, ms: 300 }) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`下发失败：${message}`, "err");
      setConnected(false);
      setStatus(`下发失败，已断开：${message}`);
      pending.current.clear();
    } finally {
      sendingRef.current = false;
      setSending(false);
      if (retryRef.current || pending.current.size) {
        retryRef.current = false;
        sendTimer.current = window.setTimeout(() => void flushMoves(), SEND_DELAY_MS);
      }
    }
  }, [appendLog, callApi, connected]);

  const queueMove = useCallback((id: number, angle: number) => {
    pending.current.set(id, angle);
    if (sendTimer.current === undefined) {
      sendTimer.current = window.setTimeout(() => void flushMoves(), SEND_DELAY_MS);
    }
  }, [flushMoves]);

  useEffect(() => () => {
    if (sendTimer.current !== undefined) window.clearTimeout(sendTimer.current);
  }, []);

  const updateChannel = useCallback((index: number, patch: Partial<ServoChannel>, send = true) => {
    if (crawlActiveRef.current) stopCrawl("手动调节，已停止慢速爬行", false);
    const channel = channels[index];
    const nextAngle = patch.angle ?? channel.angle;
    const nextId = patch.id ?? channel.id;
    setChannels((previous) => previous.map((item, position) => position === index ? withChannel(layoutId, item, patch) : item));
    if (send && mode === "real" && connected) queueMove(nextId, nextAngle);
  }, [channels, connected, layoutId, mode, queueMove, stopCrawl]);

  const setAngle = useCallback((index: number, angle: number) => {
    const channel = channels[index];
    updateChannel(index, { angle: clamp(angle, channel.minAngle, channel.maxAngle) });
  }, [channels, updateChannel]);

  const switchMode = useCallback((next: "virtual" | "real") => {
    stopCrawl("切换模式，已停止慢速爬行", next === "virtual");
    setMode(next);
    if (next === "virtual") {
      setConnected(false);
      setVoltage(null);
      setBoardLabel("");
      setStatus("虚拟控制：只影响左侧模型，不下发硬件。");
      appendLog("切到虚拟控制", "warn");
      return;
    }
    setStatus(`实机控制：连接 ${host.trim()}:${port} 后才能下发`);
    appendLog("切到实机控制", "warn");
    void connect();
  }, [appendLog, connect, host, port, stopCrawl]);

  const applyPose = useCallback((pose: ServoPose) => {
    if (crawlActiveRef.current) stopCrawl("手动姿态操作，已停止慢速爬行", false);
    if (mode === "real" && connected && !window.confirm(`实机模式下把 12 路舵机摆到「${pose.name}」可能大幅移动，确认继续？`)) return;
    const next = poseAngles(pose, channels);
    setChannels(next);
    if (mode === "real" && connected) {
      next.forEach((channel, index) => {
        if (channel.angle !== channels[index]?.angle) queueMove(channel.id, channel.angle);
      });
      appendLog(`实机下发「${pose.name}」`, "ok");
    } else {
      appendLog(`虚拟摆出「${pose.name}」`, "ok");
    }
    setStatus(`姿态：${pose.name} · ${pose.hint}`);
  }, [appendLog, channels, connected, mode, queueMove, stopCrawl]);

  const readOnce = useCallback(async (explicit = true) => {
    if (mode !== "real" || !connected) {
      if (explicit) setStatus("先切到实机控制并连接树莓派，才能读回角度。");
      return;
    }
    try {
      const ids = channels.map((channel) => channel.id).join(",");
      const data = await callApi<{ servos: Record<string, number>; voltage: number | null }>(`/status?ids=${encodeURIComponent(ids)}`);
      applyReadPositions(data.servos || {});
      if (explicit) {
        const count = Object.keys(data.servos || {}).length;
        appendLog(`读取 ${count}/${channels.length} 路舵机`, count ? "ok" : "warn");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`读取失败：${message}`, "err");
      setStatus(`读取失败：${message}`);
    }
  }, [appendLog, applyReadPositions, callApi, channels, connected, mode]);

  const applyReadToTargets = useCallback(() => {
    let updated = 0;
    setChannels((previous) => previous.map((channel) => {
      const tick = reads[channel.id];
      if (tick === undefined) return channel;
      updated += 1;
      return { ...channel, angle: clamp(angleFromTick(tick), channel.minAngle, channel.maxAngle) };
    }));
    appendLog(updated ? `把 ${updated} 路实测角度同步到滑块` : "还没有读回数据，先点「读取」", updated ? "ok" : "warn");
  }, [appendLog, reads]);

  const applyReadToCenter = useCallback(() => {
    let updated = 0;
    setChannels((previous) => previous.map((channel) => {
      const tick = reads[channel.id];
      if (tick === undefined) return channel;
      updated += 1;
      const center = clamp(angleFromTick(tick), 0, ANGLE_MAX);
      return withChannel(layoutId, channel, { center, angle: center });
    }));
    appendLog(updated ? `把 ${updated} 路实测角度设为机械中位（虚拟模型归零，不下发）` : "还没有读回数据，先点「读取」", updated ? "ok" : "warn");
  }, [appendLog, layoutId, reads]);

  const setCurrentAsZero = useCallback(async () => {
    if (mode === "real" && !connected) {
      appendLog("设 0 位需要先连接实机，读取当前角度", "warn");
      setStatus("设 0 位：先点「连接」读取实机当前角度。");
      return;
    }
    let servos = reads;
    if (mode === "real" && connected) {
      try {
        const ids = channels.map((channel) => channel.id).join(",");
        const data = await callApi<{ servos: Record<string, number> }>(`/status?ids=${encodeURIComponent(ids)}`);
        servos = { ...reads, ...(data.servos || {}) };
        applyReadPositions(data.servos || {});
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        appendLog(`读取当前角度失败，用最近一次读数：${message}`, "warn");
      }
    }
    const currentChannels = channels.map((channel) => {
      const tick = servos[channel.id];
      if (tick === undefined) return channel;
      return { ...channel, angle: clamp(angleFromTick(tick), 0, ANGLE_MAX) };
    });
    // 先按当前角度算出模型关节，作为新的 0 位；再把每路中心设成当前角度，
    // 这样滑块偏移全部归 0，模型姿势保持不变，也不会下发任何动作。
    const currentJoints = jointAngles(layoutId, currentChannels, zeroPoses[layoutId]);
    const nextChannels = currentChannels.map((channel) =>
      withChannel(layoutId, channel, { center: channel.angle, angle: channel.angle }));
    setZeroPoses((previous) => ({ ...previous, [layoutId]: currentJoints }));
    setChannels(nextChannels);
    appendLog(`当前姿态已设为 0（${nextChannels.length} 路；模型保持当前姿势，不下发硬件）`, "ok");
    setStatus("0 位已设定：全部舵机的当前状态 = 0，后续滑块相对它运动。");
  }, [appendLog, applyReadPositions, callApi, channels, connected, layoutId, mode, reads, zeroPoses]);

  const scan = useCallback(async () => {
    if (mode !== "real") {
      setStatus("扫描 ID 需要树莓派实机连接。");
      return;
    }
    if (!connected && !connecting) await connect(true);
    try {
      setStatus("扫描 1..40 号舵机…");
      const ids = Array.from({ length: 40 }, (_, index) => index + 1);
      const data = await callApi<{ servos: Record<string, number> }>("/scan", { method: "POST", body: JSON.stringify({ ids }) });
      applyReadPositions(data.servos || {});
      const found = Object.keys(data.servos || {}).map(Number).sort((a, b) => a - b);
      appendLog(`扫描完成：${found.length ? `找到 ID ${found.join(", ")}` : "一个都没读到"}`, found.length ? "ok" : "warn");
      setStatus(`扫描完成：${found.length} 路响应`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`扫描失败：${message}`, "err");
      setStatus(`扫描失败：${message}`);
    }
  }, [appendLog, applyReadPositions, callApi, connect, connected, connecting, mode]);

  const unload = useCallback(async () => {
    setGaitOn(false);
    // 急停不再发回站姿指令，直接松力。
    crawlActiveRef.current = false;
    setCrawlOn(false);
    pending.current.clear();
    if (mode !== "real" || !connected) {
      appendLog("急停：当前是虚拟控制，没有可卸载的实机舵机", "warn");
      setStatus("虚拟模式急停：已停止虚拟步态。");
      return;
    }
    try {
      const ids = channels.map((channel) => channel.id);
      await callApi("/unload", { method: "POST", body: JSON.stringify({ ids }) });
      appendLog(`急停：已卸载 ${ids.length} 路舵机`, "err");
      setStatus("已卸载舵机（松力）。确认安全后重新拖动滑块恢复。");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`急停下发失败：${message}`, "err");
      setStatus(`急停下发失败：${message}`);
    }
  }, [appendLog, callApi, channels, connected, mode]);

  const unloadOne = useCallback(async (id: number) => {
    if (mode !== "real") {
      appendLog("松力需要先切到实机控制", "warn");
      setStatus("松力：切到实机控制后再点。");
      return;
    }
    try {
      pending.current.delete(id);
      await callApi("/unload", { method: "POST", body: JSON.stringify({ ids: [id] }) });
      appendLog(`#${id} 已松力（可以手掰）`, "warn");
      setStatus(`#${id} 已卸载：舵机松力，可用手掰；再拖这一路滑块会重新上力。`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`#${id} 松力失败：${message}`, "err");
      setStatus(`#${id} 松力失败：${message}`);
    }
  }, [appendLog, callApi, mode]);

  const discover = useCallback(async () => {
    setDiscovering(true);
    const ports = [DEFAULT_PI_PORT, port];
    setStatus(`扫描局域网里的舵机代理（端口 ${[...new Set(ports)].join(" / ")}）…`);
    try {
      const scan = await scanAgents(ports);
      setDiscovered(scan.devices);
      if (scan.devices.length) {
        appendLog(`发现 ${scan.devices.length} 个舵机代理`, "ok");
        setStatus("发现设备，点地址填入后连接。");
      } else if (scan.broken.length) {
        const first = scan.broken[0];
        appendLog(`${first.host}:${first.port} 是舵机代理但读状态就断开 —— ${first.error}`, "err");
        setStatus(`没找到可用的舵机代理：${first.host}:${first.port} 连得上但读不了状态。`);
      } else {
        appendLog("没有发现舵机代理（先部署到树莓派？）", "warn");
        setStatus("没有发现设备。");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendLog(`自动发现失败：${message}`, "err");
      setStatus(`自动发现失败：${message}`);
    } finally {
      setDiscovering(false);
    }
  }, [appendLog, port, scanAgents]);

  const changeLayout = useCallback((next: HexabotLayoutId) => {
    if (next === layoutId) return;
    setGaitOn(false);
    setLayoutId(next);
    setReads({});
    setScanIds([]);
    setChannels((previous) => makeChannels(next, previous));
    appendLog(`布局切到 ${HEXABOT_LAYOUTS[next].name}（舵机 ID 与角度尽量保留）`, "warn");
    setStatus(`布局：${HEXABOT_LAYOUTS[next].name}`);
  }, [appendLog, layoutId]);

  const changeCenter = useCallback((value: number) => {
    const nextCenter = clamp(Math.round(value), 0, ANGLE_MAX);
    setCenter(nextCenter);
    setChannels((previous) => previous.map((channel) => {
      const angle = Math.abs(channel.angle - channel.center) < 0.01 ? nextCenter : channel.angle;
      return withChannel(layoutId, channel, { center: nextCenter, angle });
    }));
  }, [layoutId]);

  const mirrorLegs = useCallback(() => {
    const swap = layoutId === "hex" ? [3, 4, 5, 0, 1, 2] : [1, 0, 3, 2];
    setChannels((previous) => previous.map((channel) => {
      const legIndex = swap[channel.legIndex] ?? channel.legIndex;
      const legName = HEXABOT_LAYOUTS[layoutId].legs[legIndex];
      return withChannel(layoutId, {
        ...channel,
        legIndex,
        legName,
        name: `${legName}${JOINT_LABEL[channel.joint]}`,
      }, {});
    }));
    appendLog("腿序左右互换（只改标签和虚拟模型；再点一次换回）", "warn");
  }, [appendLog, layoutId]);

  const clearZero = useCallback(() => {
    setZeroPoses((previous) => {
      const next = { ...previous };
      const fallback = DEFAULT_ZERO_POSES[layoutId];
      if (fallback) next[layoutId] = fallback;
      else delete next[layoutId];
      return next;
    });
    setCenter(120);
    setChannels((previous) => previous.map((channel) => withChannel(layoutId, channel, { center: 120, angle: 120 })));
    appendLog("已恢复默认 0 位（四足为照片里的站立姿势，不下发硬件）", "warn");
    setStatus("已恢复默认 0 位：模型回到站立基准；要回零请再点「全部清零」。");
  }, [appendLog, layoutId]);

  // 虚拟步态演示：只改虚拟角度，绝不下发实机。
  useEffect(() => {
    if (!gaitOn) return;
    if (mode === "real" && connected) {
      setGaitOn(false);
      appendLog("实机模式下不允许步态演示，先切回虚拟控制", "warn");
      return;
    }
    let alive = true;
    const started = performance.now();
    const timer = window.setInterval(() => {
      if (!alive) return;
      const t = (performance.now() - started) / 1000;
      const phase = (t * 0.9) % 1;
      setChannels((previous) => previous.map((channel) => {
        if (channel.joint === "yaw") return channel;
        const legPhase = (phase + channel.legIndex * (layoutId === "hex" ? 0.5 : 0.25)) % 1;
        const swing = Math.sin(legPhase * Math.PI * 2);
        const lift = Math.max(0, Math.sin(legPhase * Math.PI * 2));
        const delta = channel.joint === "hip" ? swing * 7 : lift * 12;
        return { ...channel, angle: clamp(channel.center + delta, channel.minAngle, channel.maxAngle) };
      }));
    }, 60);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [appendLog, connected, gaitOn, layoutId, mode]);

  const startCrawl = useCallback(() => {
    if (mode !== "real") {
      appendLog("慢速爬行需要在实机控制里用", "warn");
      setStatus("先切到「实机控制」并连接树莓派，才能慢速爬行。");
      return;
    }
    if (!connected) {
      appendLog("慢速爬行需要先连接树莓派", "warn");
      setStatus("先点「连接」，确认实机在线后再慢速爬行。");
      return;
    }
    if (layoutId !== "quad") {
      appendLog("现阶段只有四足 4×3 有慢速爬行步态", "warn");
      setStatus("慢速爬行只支持四足 4×3 布局；六足 6×2 还没有步态。");
      return;
    }
    if (duplicateIds.length) {
      appendLog(`舵机 ID 重复（${duplicateIds.join(", ")}），先改好再爬行`, "err");
      setStatus("舵机 ID 重复：无法安全生成步态，先到「ID/方向」里改正。");
      return;
    }
    const base = zeroPoses[layoutId] || DEFAULT_ZERO_POSES.quad;
    if (!base || base.length !== channels.length) {
      appendLog("没有可用的四足 0 位，先设 0 位再爬行", "warn");
      setStatus("缺少四足 0 位基准：先用「当前姿态设为 0」标定站姿。");
      return;
    }
    const seconds = CRAWL_GAIT.periodS.toFixed(1);
    const speed = (CRAWL_GAIT.speedMps * 100).toFixed(1);
    if (!window.confirm(
      `实机四足准备「慢速爬行」：约 ${speed} cm/s，一个周期 ${seconds} 秒，每次只抬一条腿。\n` +
      "确认机器人四蹄着地、前方和两侧没有障碍、急停在手边？",
    )) return;
    pending.current.clear();
    if (sendTimer.current !== undefined) {
      window.clearTimeout(sendTimer.current);
      sendTimer.current = undefined;
    }
    crawlStartRef.current = performance.now();
    crawlStartQRef.current = jointAngles(layoutId, channels, base);
    crawlSendingRef.current = false;
    crawlActiveRef.current = true;
    setGaitOn(false);
    setCrawlOn(true);
    appendLog(`开始慢速爬行（约 ${speed} cm/s，一个周期 ${seconds} 秒，每次只抬一条腿）`, "ok");
    setStatus("慢速爬行中：四足轮流抬腿迈小步；要停就点「急停 / 卸载」松力。");
  }, [appendLog, channels, connected, duplicateIds, layoutId, mode, zeroPoses]);

  const toggleCrawl = useCallback(() => {
    if (crawlOn) {
      stopCrawl("已停止慢速爬行，四蹄缓动回 0 位站姿", true);
    } else {
      startCrawl();
    }
  }, [crawlOn, startCrawl, stopCrawl]);

  // 实机慢速爬行：按时间轴持续下发 12 路目标角，只在实机连接 + 四足布局下运行。
  useEffect(() => {
    if (!crawlOn) return;
    if (mode !== "real" || !connected || layoutId !== "quad") {
      crawlActiveRef.current = false;
      setCrawlOn(false);
      return;
    }
    let alive = true;
    const timer = window.setInterval(async () => {
      if (!alive || !crawlActiveRef.current || crawlSendingRef.current) return;
      const base = zeroPoses[layoutId] || DEFAULT_ZERO_POSES.quad;
      const nowChannels = channelsRef.current;
      if (!base || base.length !== nowChannels.length || nowChannels.length !== 12) return;
      const tSec = (performance.now() - crawlStartRef.current) / 1000;
      const targets = buildCrawlTargets(base, tSec, crawlStartQRef.current);
      const angles = servoAnglesFromJoints(nowChannels, base, targets);
      const items = angles.map((angle, index) => ({
        id: nowChannels[index].id,
        pos: tickFromAngle(angle),
      }));
      crawlSendingRef.current = true;
      try {
        await callApi("/move", { method: "POST", body: JSON.stringify({ items, ms: 180 }) });
        if (!alive) return;
        // 左侧模型跟着实机走（只在没被手动改姿势时同步，避免覆盖用户操作）。
        if (crawlActiveRef.current) {
          setChannels((previous) => previous.map((channel, index) => ({
            ...channel,
            angle: clamp(angles[index], channel.minAngle, channel.maxAngle),
          })));
        }
      } catch (error) {
        if (!alive) return;
        const message = error instanceof Error ? error.message : String(error);
        crawlActiveRef.current = false;
        setCrawlOn(false);
        setConnected(false);
        setStatus(`慢速爬行下发失败，已停止：${message}`);
        appendLog(`慢速爬行下发失败，已停止：${message}`, "err");
      } finally {
        crawlSendingRef.current = false;
      }
    }, 100);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [appendLog, callApi, connected, crawlOn, layoutId, mode, zeroPoses]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && crawlActiveRef.current) {
        stopCrawl("页面切到后台，已停止慢速爬行（舵机保持当前姿势）", false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [stopCrawl]);

  const readFor = (id: number) => reads[id];
  const changed = channels.some((channel) => channel.angle !== channel.center);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, background: "#131a17", color: "#cfe0d8" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 14px", borderBottom: "1px solid #2a3a34", flexWrap: "wrap" }}>
        <div style={{ display: "flex", border: "1px solid #35504a", borderRadius: 5, overflow: "hidden" }}>
          <button type="button" onClick={() => switchMode("virtual")} style={segBtn(mode === "virtual")}>虚拟控制</button>
          <button type="button" onClick={() => switchMode("real")} style={segBtn(mode === "real")}>实机控制</button>
        </div>
        <label style={{ fontSize: 12, color: "#7d9188" }}>
          树莓派
          <input value={host} onChange={(event) => { hostTouched.current = true; setHost(event.target.value.trim()); setConnected(false); }} spellCheck={false}
            style={{ marginLeft: 6, width: 118, background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 4, padding: "3px 6px" }} />
          <input value={port} onChange={(event) => { portTouched.current = true; setPort(Number(event.target.value) || 0); setConnected(false); }} type="number" min={1} max={65535}
            style={{ marginLeft: 4, width: 62, background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 4, padding: "3px 6px" }} />
        </label>
        <button type="button" onClick={() => (connected ? disconnect() : void connect())} disabled={connecting}
          style={actionBtn(connected ? "#5a2320" : "#1d4d2f")}>
          {connecting ? "连接中…" : connected ? "断开" : "连接"}
        </button>
        <button type="button" onClick={() => void discover()} disabled={discovering || crawlOn} style={actionBtn("#223029")}>
          {discovering ? "扫描中…" : "自动发现"}
        </button>
        <span style={{
          fontSize: 11, padding: "2px 9px", borderRadius: 10,
          background: connected ? "#1d4d2f" : mode === "real" ? "#5a2320" : "#3a3520",
          color: connected ? "#7ee2a0" : mode === "real" ? "#ff8d7a" : "#d8c26a",
        }}>
          {connected ? `已连接${sending ? " · 下发中" : ""}` : mode === "real" ? "未连接" : "虚拟"}
        </span>
        {voltage != null && <span style={{ fontSize: 11, color: "#8aa598" }}>电池 {voltage.toFixed(2)}V</span>}
        {boardLabel && <span style={{ fontSize: 11, color: "#6d8378" }}>{boardLabel}</span>}
        {duplicateIds.length > 0 && <span style={{ fontSize: 11, color: "#ffb27a" }}>ID 重复：{duplicateIds.join(", ")}</span>}
        <span style={{ fontSize: 11, color: "#7d9188", flex: narrow ? "1 0 100%" : 1, minWidth: narrow ? 0 : 220, textAlign: narrow ? "left" : "right", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{status}</span>
      </div>

      {discovered.length > 0 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "5px 14px", borderBottom: "1px solid #2a3a34", fontSize: 11, flexWrap: "wrap" }}>
          <span style={{ color: "#7d9188" }}>发现：</span>
          {discovered.map((item) => (
            <button key={item.host} type="button" onClick={() => { setHost(item.host); setPort(item.port); setDiscovered([]); }}
              style={{ background: "#1f2c26", color: "#9fc0b4", border: "1px solid #35504a", borderRadius: 4, padding: "2px 8px", cursor: "pointer" }}>
              {item.host}:{item.port}{item.mock ? "（模拟）" : ""}{item.board ? ` · ${item.board}` : ""}
            </button>
          ))}
          <button type="button" onClick={() => setDiscovered([])} style={{ marginLeft: "auto", background: "transparent", border: "none", color: "#6d8378", cursor: "pointer", fontSize: 11 }}>收起</button>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: narrow ? "column" : "row", flex: 1, minHeight: 0 }}>
        <div style={{
          flex: narrow ? "0 0 32vh" : 1.15, display: "flex", flexDirection: "column",
          minWidth: narrow ? 0 : 320,
          borderRight: narrow ? "none" : "1px solid #2a3a34",
          borderBottom: narrow ? "1px solid #2a3a34" : "none",
        }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", padding: "7px 12px", borderBottom: "1px solid #2a3a34", flexWrap: "wrap" }}>
            <select value={layoutId} disabled={crawlOn} onChange={(event) => changeLayout(event.target.value as HexabotLayoutId)}
              style={{ background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 4, padding: "3px 6px", fontSize: 12 }}>
              {Object.values(HEXABOT_LAYOUTS).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <label style={{ fontSize: 11, color: "#7d9188" }}>
              中位角
              <input type="number" min={0} max={ANGLE_MAX} value={center} disabled={crawlOn} onChange={(event) => changeCenter(Number(event.target.value))}
                style={{ marginLeft: 4, width: 52, background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 4, padding: "2px 4px" }} />
            </label>
            {SERVO_POSES.map((pose) => (
              <button key={pose.name} type="button" title={pose.hint} disabled={crawlOn} onClick={() => applyPose(pose)} style={tinyBtn()}>{pose.name}</button>
            ))}
            <button type="button" title="把 12 路舵机当前角度设为 0 位；模型保持当前姿势，不下发硬件"
              onClick={() => void setCurrentAsZero()} disabled={crawlOn}
              style={tinyBtn(zeroPoses[layoutId] !== undefined)}>当前姿态设为 0</button>
            <button type="button" onClick={() => setGaitOn((value) => !value)} disabled={crawlOn} style={tinyBtn(gaitOn)}>虚拟步态</button>
            <button type="button" onClick={toggleCrawl} title="实机慢速爬行：只抬一条腿、迈小步；按时间轴连续下发 12 路角度"
              style={tinyBtn(crawlOn)}>{crawlOn ? "停止爬行" : "慢速爬行"}</button>
            <button type="button" onClick={() => setCameraView((value) => value === "photo" ? "rear" : "photo")} style={tinyBtn(cameraView === "photo")}>
              {cameraView === "photo" ? "照片视角" : "后视"}
            </button>
            <span style={{ flex: 1 }} />
          </div>
          <div style={{ flex: 1, position: "relative", minHeight: narrow ? 165 : 260 }}>
            <Canvas key={`${layoutId}-${cameraView}`} shadows camera={{ position: cameraFor(layoutId, cameraView), fov: 42, near: 0.1, far: 300 }} style={{ background: "#0d1310" }}>
              <ServoModel key={layoutId} layoutId={layoutId} angles={angles} view={cameraView} onStatus={setStatus} />
            </Canvas>
            <div style={{ position: "absolute", left: 12, bottom: 10, fontSize: 11, color: "#5f7a70", background: "rgba(13,19,16,.75)", padding: "4px 8px", borderRadius: 4, pointerEvents: "none" }}>
              {cameraView === "photo" ? "照片视角（前左 3/4）" : "后视图（屏幕左 = 机器人左侧）"} · 鼠标拖动旋转 · {layout.detail}
              <br />虚拟模型按 CAD 零位；实机中位/方向未标定时姿势可能和实物不同。
            </div>
            <div style={{ position: "absolute", top: 8, left: "50%", transform: "translateX(-50%)", fontSize: 11, color: "#7d9188", background: "rgba(13,19,16,.7)", padding: "2px 10px", borderRadius: 4, pointerEvents: "none" }}>
              {cameraView === "photo" ? "↖ 机器人前方" : "↑ 机器人前方"}
            </div>
            {gaitOn && <div style={{ position: "absolute", right: 12, bottom: 10, fontSize: 11, color: "#ffd27a", background: "rgba(13,19,16,.8)", padding: "4px 8px", borderRadius: 4 }}>虚拟步态演示中（不下发实机）</div>}
            {crawlOn && <div style={{ position: "absolute", right: 12, bottom: 10, fontSize: 11, color: "#ffb3a8", background: "rgba(40,13,13,.85)", padding: "4px 8px", borderRadius: 4 }}>实机慢速爬行中 · 约 {(CRAWL_GAIT.speedMps * 100).toFixed(1)} cm/s · 停 = 急停/卸载</div>}
          </div>
        </div>

        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: narrow ? 0 : 360, minHeight: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 12px", borderBottom: "1px solid #2a3a34", fontSize: 11, color: "#7d9188", flexWrap: "wrap" }}>
            <strong style={{ color: "#cfe0d8", fontSize: 12 }}>12 路舵机</strong>
            <span>滑块 = 0..{ANGLE_MAX}° 行程；黄线 = 0 位；数字 = 相对 0 位角度</span>
            {zeroPoses[layoutId] && <span style={{ color: "#7ee2a0" }}>已设 0 位</span>}
            {scanIds.length > 0 && <span style={{ color: "#7ee2a0" }}>响应 {scanIds.join(",")}</span>}
            <button type="button" onClick={() => setShowAdvanced((value) => !value)} style={{ ...tinyBtn(), marginLeft: "auto" }}>{showAdvanced ? "收起设置" : "ID/方向"}</button>
            {showAdvanced && <button type="button" onClick={mirrorLegs} disabled={crawlOn} title="实物左右和列表相反时点这里" style={tinyBtn()}>左右互换</button>}
            {showAdvanced && zeroPoses[layoutId] && <button type="button" onClick={clearZero} disabled={crawlOn} title="恢复默认 0 位（四足为照片里的站立姿势）" style={tinyBtn()}>默认 0 位</button>}
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: "4px 10px 8px" }}>
            {channels.map((channel, index) => {
              const read = readFor(channel.id);
              return (
                <div key={`${channel.legIndex}-${channel.jointIndex}`} style={{ display: "flex", alignItems: "center", gap: 7, padding: "4px 2px", borderBottom: "1px solid rgba(42,58,52,.5)" }}>
                  <span style={{ width: 64, fontSize: 12, color: "#cfe0d8", flexShrink: 0 }}>{channel.name}</span>
                  <span title={`ID ${channel.id}`} style={{ width: 30, fontSize: 10, color: "#5f7a70", flexShrink: 0 }}>#{channel.id}</span>
                  <div style={{ flex: 1, position: "relative", minWidth: 80, display: "flex", alignItems: "center" }}>
                    <input type="range" min={channel.minAngle} max={channel.maxAngle} step={1} value={Math.round(channel.angle)} disabled={crawlOn}
                      onChange={(event) => setAngle(index, Number(event.target.value))}
                      style={{ width: "100%", accentColor: mode === "real" && connected ? "#e05f4f" : "#59b98c" }} />
                    <div title={`0 位 = ${Math.round(channel.center)}°`}
                      style={{
                        position: "absolute", left: `${(channel.center / ANGLE_MAX) * 100}%`, top: 1, bottom: 1,
                        width: 1, background: "#ffd27a", pointerEvents: "none", opacity: 0.9,
                      }} />
                  </div>
                  <span title={`舵机绝对角度 ${Math.round(channel.angle)}°`} data-testid={`servo-offset-${index}`}
                    style={{ width: 38, textAlign: "right", fontSize: 12, color: "#e8f1ec", flexShrink: 0 }}>
                    {(() => {
                      const offset = Math.round(channel.angle - channel.center);
                      return `${offset > 0 ? "+" : ""}${offset}°`;
                    })()}
                  </span>
                  <span style={{ width: 46, textAlign: "right", fontSize: 10, color: read === undefined ? "#42544c" : "#7ee2a0", flexShrink: 0 }}>
                    {read === undefined ? "读—" : `读${read}`}
                  </span>
                  <button type="button" onClick={() => void unloadOne(channel.id)}
                    title="卸载这一路舵机（松力，可用手掰）" disabled={crawlOn}
                    style={{ ...tinyBtn(), padding: "1px 5px", fontSize: 10, color: "#ffb27a" }}>松</button>
                  {showAdvanced && (
                    <>
                      <input type="number" min={1} max={253} value={channel.id}
                        onChange={(event) => updateChannel(index, { id: clamp(Number(event.target.value) || 1, 1, 253) }, false)}
                        title="总线舵机 ID"
                        style={{ width: 44, background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 3, padding: "1px 3px", fontSize: 10 }} />
                      <input type="number" min={0} max={ANGLE_MAX} value={Math.round(channel.center)}
                        onChange={(event) => updateChannel(index, { center: clamp(Number(event.target.value) || 0, 0, ANGLE_MAX) }, false)}
                        title="这一路的中位角（机械零位）"
                        style={{ width: 44, background: "#0d1310", color: "#cfe0d8", border: "1px solid #35504a", borderRadius: 3, padding: "1px 3px", fontSize: 10 }} />
                      <button type="button" onClick={() => updateChannel(index, { dir: channel.dir === 1 ? -1 : 1 }, false)}
                        title="虚拟模型转向翻转（不会反转真实舵机）"
                        style={{ ...tinyBtn(channel.dir === -1), padding: "1px 5px", fontSize: 10 }}>⇄</button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "7px 10px", borderTop: "1px solid #2a3a34" }}>
            <button type="button" onClick={() => void readOnce()} disabled={crawlOn} style={actionBtn("#223029")}>读取角度</button>
            <button type="button" onClick={applyReadToTargets} disabled={crawlOn} style={actionBtn("#223029")}>实测→滑块</button>
            <button type="button" onClick={applyReadToCenter} disabled={crawlOn} title="把当前读回角度设成该路机械中位；只改虚拟零位，不动实机" style={actionBtn("#223029")}>实测→中位</button>
            <button type="button" onClick={() => void scan()} disabled={crawlOn} style={actionBtn("#223029")}>扫描 ID</button>
            <button type="button" onClick={() => void unload()} style={{ ...actionBtn("#5a2320"), fontWeight: 700 }}>急停 / 卸载</button>
            <span style={{ fontSize: 11, color: changed ? "#ffd27a" : "#5f7a70", alignSelf: "center" }}>
              {mode === "real"
                ? (crawlOn ? "慢速爬行中：滑块已锁定；急停/卸载 立即松力" : connected ? "拖动即下发（90ms 合并）" : "未连接，滑块只改虚拟模型")
                : "虚拟模式：不会动实机"}
            </span>
          </div>
          <div style={{ height: narrow ? 84 : 132, overflowY: "auto", borderTop: "1px solid #2a3a34", padding: "5px 12px", fontSize: 11, fontFamily: "Consolas, monospace", background: "#101713" }}>
            {log.length === 0
              ? <div style={{ color: "#42544c" }}>操作日志会显示在这里。实机第一次试动：先单路 1~2° 看方向，再整组。</div>
              : log.map((entry, index) => (
                <div key={`${entry.at}-${index}`} style={{ color: entry.tone === "err" ? "#ff8d7a" : entry.tone === "warn" ? "#d8c26a" : "#8aa598" }}>
                  <span style={{ color: "#42544c" }}>{entry.at}</span> {entry.text}
                </div>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 900px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 900px)");
    const update = () => setNarrow(query.matches);
    if (query.addEventListener) query.addEventListener("change", update);
    else query.addListener(update);
    return () => {
      if (query.removeEventListener) query.removeEventListener("change", update);
      else query.removeListener(update);
    };
  }, []);
  return narrow;
}

function segBtn(active: boolean): React.CSSProperties {  return {
    padding: "5px 14px", fontSize: 12, border: "none", cursor: "pointer",
    background: active ? "#1d4d2f" : "#0d1310",
    color: active ? "#a8f0c0" : "#7d9188",
  };
}

function actionBtn(background: string): React.CSSProperties {
  return {
    padding: "4px 10px", borderRadius: 4, border: "1px solid #35504a", cursor: "pointer",
    background, color: "#cfe0d8", fontSize: 12,
  };
}

function tinyBtn(active = false): React.CSSProperties {
  return {
    padding: "2px 7px", borderRadius: 4, cursor: "pointer", fontSize: 11,
    border: `1px solid ${active ? "#59b98c" : "#35504a"}`,
    background: active ? "#1d4d2f" : "#1a2520",
    color: active ? "#a8f0c0" : "#9fc0b4",
  };
}
