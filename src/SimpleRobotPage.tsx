import { useCallback, useEffect, useRef, useState } from "react";
import { readScopedLocal, writeScopedLocal } from "./instanceScope";

const STORAGE_KEY = "simple-robot-panel";
const PRESETS = [0, 45, 90, 135, 180];

type WifiStatus = {
  ssid?: string;
  host?: string;
  port?: number;
  staticIp?: string;
  gateway?: string;
  hasPassword?: boolean;
  reachable?: boolean;
};

type LookEntry = {
  at: number;
  trigger?: string;
  ok?: boolean;
  from?: number | null;
  to?: number | null;
  say?: string;
  screen?: string;
  why?: string;
  note?: string;
  error?: string;
};

type LookState = {
  busy?: boolean;
  history?: LookEntry[];
};

type ApiEndpoint = {
  method?: string;
  path?: string;
  action?: string;
  query?: Record<string, string>;
  body?: unknown;
  summary?: string;
  scope?: string;
};

type ApiInfo = {
  ok?: boolean;
  base?: string;
  url?: string;
  ip?: string | null;
  port?: number;
  source?: string;
  count?: number;
  endpoints?: ApiEndpoint[];
};

type Status = {
  connected?: boolean;
  port?: string | null;
  via?: "usb" | "wifi" | null;
  streamVia?: "usb" | "wifi" | null;
  asleep?: boolean | null;
  wifi?: WifiStatus;
  angle?: number | null;
  look?: LookState;
};

type Step = {
  id: string;
  angle: string;
  speed: string;
  home?: boolean;
};

type Pose = {
  angle: number;
  speed: number;
};

type Stored = {
  angle?: number;
  speed?: number;
  text?: string;
  steps?: Step[];
  baseline?: Partial<Pose>;
  cameraOpen?: boolean;
};

/** 统一读响应 JSON：空响应/半截响应给出人话，而不是浏览器的「Unexpected end of JSON input」。 */
async function readJson<T>(res: Response): Promise<T> {
  const raw = await res.text();
  if (!raw.trim()) {
    throw new Error(
      `服务端没有返回内容（HTTP ${res.status}）。多半是 chat-proxy 没在跑或刚好重启：重启 dev:all（或 dev:api）再刷新页面。`,
    );
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`服务端返回了非 JSON 内容（HTTP ${res.status}）：${raw.slice(0, 120)}`);
  }
}

function stepId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `step-${Date.now()}-${Math.random()}`;
}

function newStep(angle: string, speed: string, home = false): Step {
  const step: Step = { id: stepId(), angle, speed };
  if (home) step.home = true;
  return step;
}

function digitsOf(value: unknown): string {
  return String(value ?? "").replace(/[^\d]/g, "").slice(0, 3);
}

function readSteps(raw: unknown): Step[] {
  if (!Array.isArray(raw)) return [];
  const items = raw.slice(0, 12).filter((item) => item && typeof item === "object") as Array<Record<string, unknown>>;
  if (items.length === 0) return [];
  const legacy = items.some((item) => item.from != null || item.to != null) && items.every((item) => item.angle == null);
  if (!legacy) {
    return items.map((item) => {
      const step: Step = {
        id: typeof item.id === "string" && item.id ? item.id : stepId(),
        angle: digitsOf(item.angle),
        speed: digitsOf(item.speed ?? "90") || "90",
      };
      if (item.home === true) step.home = true;
      return step;
    });
  }
  const points: Step[] = [];
  let prev = "";
  items.forEach((item, index) => {
    const from = digitsOf(item.from);
    const to = digitsOf(item.to);
    const speed = digitsOf(item.speed ?? "90") || "90";
    if (index === 0 || from !== prev) points.push({ id: stepId(), angle: from, speed });
    points.push({ id: typeof item.id === "string" && item.id ? item.id : stepId(), angle: to, speed });
    prev = to;
  });
  return points.slice(0, 12);
}

function readStored(): Stored {
  try {
    const raw = readScopedLocal(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Stored;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function readPose(angle: unknown, speed: unknown, fallback: Pose): Pose {
  const nextAngle = Number(angle);
  const nextSpeed = Number(speed);
  return {
    angle: Number.isFinite(nextAngle) ? clamp(nextAngle, 0, 180) : fallback.angle,
    speed: Number.isFinite(nextSpeed) ? clamp(nextSpeed, 1, 360) : fallback.speed,
  };
}

/** 鼠标抬起之后再选中，避免点击把光标放进数字里，导致再打 5 变成 905。 */
function selectEntire(event: { currentTarget: HTMLInputElement }) {
  const el = event.currentTarget;
  requestAnimationFrame(() => el.select());
}

/** 框里已有 90 时再打一个 5，不要收成 905；只留下刚打的那个数。 */
function nextDegreeDigits(previous: string, raw: string, max = 180): string {
  let digits = raw.replace(/[^\d]/g, "").slice(0, 3);
  if (
    digits !== "" &&
    Number(digits) > max &&
    previous !== "" &&
    digits.startsWith(previous) &&
    digits.length === previous.length + 1
  ) {
    digits = digits.slice(previous.length);
  }
  return digits;
}

export default function SimpleRobotPage() {
  const stored = readStored();
  const initialPose = readPose(stored.angle ?? 90, stored.speed ?? 90, { angle: 90, speed: 90 });
  const [angle, setAngle] = useState(initialPose.angle);
  const [angleText, setAngleText] = useState(String(initialPose.angle));
  const [speed, setSpeed] = useState(initialPose.speed);
  const [speedText, setSpeedText] = useState(String(initialPose.speed));
  const speedDraft = useRef(String(initialPose.speed));
  const [text, setText] = useState(() => String(stored.text ?? "").slice(0, 40));
  const [steps, setSteps] = useState<Step[]>(() => readSteps(stored.steps));
  const [allSpeed, setAllSpeed] = useState(() => {
    const first = readSteps(stored.steps)[0];
    const parsed = Number(first?.speed);
    return parsed >= 1 && parsed <= 360 ? parsed : initialPose.speed;
  });
  const [baseline, setBaseline] = useState<Pose>(() => readPose(stored.baseline?.angle, stored.baseline?.speed, initialPose));
  const [busy, setBusy] = useState<"" | "move" | "show" | "sequence" | "snap" | "aiSay">("");
  const [aiPrompt, setAiPrompt] = useState("这张照片拍到了什么");
  const [hasPhoto, setHasPhoto] = useState(false);
  const [photoVer, setPhotoVer] = useState(0);
  const [aiText, setAiText] = useState("");
  const [screenText, setScreenText] = useState("");
  const [previewOn, setPreviewOn] = useState(false);
  const [streamLive, setStreamLive] = useState(false);
  const [previewNote, setPreviewNote] = useState("");
  const [streamVersion, setStreamVersion] = useState(0);
  const [wiringOpen, setWiringOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(() => stored.cameraOpen !== false);
  const previewOnRef = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [lastAngle, setLastAngle] = useState<number | null>(null);
  const [wifiSsid, setWifiSsid] = useState("");
  const [wifiPassword, setWifiPassword] = useState("");
  const [wifiHost, setWifiHost] = useState("");
  const [wifiPort, setWifiPort] = useState("8080");
  const [wifiStaticIp, setWifiStaticIp] = useState("");
  const [wifiGateway, setWifiGateway] = useState("");
  const [wifiBusy, setWifiBusy] = useState<"" | "save" | "deploy" | "probe" | "scan">("");
  const [wifiNote, setWifiNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const angleDraft = useRef(String(initialPose.angle));
  // WiFi 输入框只在首次加载时用已存配置播种一次；之后的轮询/刷新一律不覆盖，
  // 不然用户正在打的新 SSID/IP 会被旧值顶掉。
  const wifiSeededRef = useRef(false);
  // WiFi 视频期间板端主循环空闲（推流在板端线程里），舵机/屏幕可以照常控制；
  // 只有 USB 视频流要独占串口，才锁控件。
  const usbStream = previewOn && status?.streamVia === "usb";

  useEffect(() => {
    writeScopedLocal(STORAGE_KEY, JSON.stringify({ angle, speed, text, steps, baseline, cameraOpen }));
  }, [angle, speed, text, steps, baseline, cameraOpen]);

  const refreshStatus = useCallback(async (withAngle = false) => {
    try {
      const res = await fetch(withAngle ? "/api/simple-robot?angle=1" : "/api/simple-robot");
      const data = await readJson<Status>(res);
      setStatus(data);
      if (data.wifi && !wifiSeededRef.current) {
        wifiSeededRef.current = true;
        if (data.wifi.ssid) setWifiSsid(data.wifi.ssid);
        if (data.wifi.host) setWifiHost(data.wifi.host);
        if (data.wifi.port) setWifiPort(String(data.wifi.port));
        if (data.wifi.staticIp != null) setWifiStaticIp(data.wifi.staticIp);
        if (data.wifi.gateway != null) setWifiGateway(data.wifi.gateway);
      }
      if (withAngle && typeof data.angle === "number" && data.angle >= 0 && data.angle <= 180) {
        setLastAngle(data.angle);
      }
    } catch {
      setStatus({ connected: false, port: null });
    }
  }, []);

  useEffect(() => {
    void refreshStatus(true);
    return () => {
      previewOnRef.current = false;
    };
  }, [refreshStatus]);

  const [apiInfo, setApiInfo] = useState<ApiInfo | null>(null);

  const refreshApiInfo = useCallback(async () => {
    try {
      const res = await fetch("/api/simple-robot?info=1");
      const data = await readJson<ApiInfo>(res);
      if (!res.ok || data.ok === false) throw new Error("读取接口列表失败");
      setApiInfo(data);
    } catch {
      setApiInfo(null);
    }
  }, []);

  useEffect(() => {
    void refreshApiInfo();
  }, [refreshApiInfo]);

  const runLookOnce = useCallback(async () => {
    try {
      const res = await fetch("/api/simple-robot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lookOnce" }),
      });
      const data = await readJson<{ ok?: boolean; message?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.message || "操作失败");
      }
      setError("");
      setMessage(data.message || "");
    } catch (err) {
      setMessage("");
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      void refreshStatus(true);
    }
  }, [refreshStatus]);

  // 休眠省电 / 唤醒：走板端 /sleep /wake（熄屏+关摄像头+WiFi modem sleep）。
  // game-buddy 在游戏启动/退出时也会自动做同样的事，这里给手动入口。
  const [sleepBusy, setSleepBusy] = useState(false);
  const runSleep = useCallback(
    async (action: "sleep" | "wake") => {
      setSleepBusy(true);
      try {
        const res = await fetch("/api/simple-robot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const data = await readJson<{ ok?: boolean; message?: string }>(res);
        if (!res.ok || !data.ok) {
          throw new Error(data.message || "操作失败");
        }
        setError("");
        setMessage(data.message || "");
      } catch (err) {
        setMessage("");
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSleepBusy(false);
        void refreshStatus();
      }
    },
    [refreshStatus],
  );

  const togglePreview = useCallback(() => {
    if (previewOnRef.current) {
      previewOnRef.current = false;
      setPreviewOn(false);
      setStreamLive(false);
      setPreviewNote("");
      return;
    }
    previewOnRef.current = true;
    setPreviewOn(true);
    setStreamLive(false);
    setPreviewNote("");
    setStreamVersion((version) => version + 1);
    // 等服务端把流拉起来后再刷一次状态，拿到 streamVia（wifi 可边看边控，usb 要锁）
    window.setTimeout(() => void refreshStatus(), 1200);
  }, [refreshStatus]);

  const failStream = useCallback((note?: string) => {
    if (!previewOnRef.current) return;
    previewOnRef.current = false;
    setPreviewOn(false);
    setStreamLive(false);
    setPreviewNote(
      note ||
        (status?.port && !status.wifi?.reachable
          ? "USB 已识别，但板子 WiFi 不通。先点「探测」或「USB 部署 WiFi」让 8080 通了再开视频流；不要反复开流，USB 兜底会打断板端 WiFi 服务。"
          : "视频流连接失败。确认板子 WiFi 已部署，且板子与电脑在同一局域网。"),
    );
    void refreshStatus();
  }, [status, refreshStatus]);

  // 首帧迟迟不来就当失败：WiFi/USB 推流挂住时 <img> 不一定触发 onError，会一直黑屏。
  useEffect(() => {
    if (!previewOn || streamLive) return;
    const timer = window.setTimeout(() => {
      failStream("等了 20 秒还没有画面。多半是摄像头帧起不来或 WiFi 推流卡住：先关流，点「探测」确认 WiFi，再重试；仍不行就重插摄像头排线。");
    }, 20000);
    return () => window.clearTimeout(timer);
  }, [previewOn, streamLive, failStream]);

  const writeAngleDraft = useCallback((raw: string) => {
    const digits = nextDegreeDigits(angleDraft.current, raw);
    angleDraft.current = digits;
    setAngleText(digits);
    if (/^\d{1,3}$/.test(digits) && Number(digits) <= 180) setAngle(Number(digits));
    return digits;
  }, []);

  const commitAngle = useCallback((raw: string) => {
    if (!/^\d{1,3}$/.test(raw) || Number(raw) > 180) {
      const fallback = String(angle);
      angleDraft.current = fallback;
      setAngleText(fallback);
      return angle;
    }
    const next = clamp(Number(raw), 0, 180);
    angleDraft.current = String(next);
    setAngle(next);
    setAngleText(String(next));
    return next;
  }, [angle]);

  const commitSpeed = useCallback((raw: string) => {
    const next = Number(raw);
    if (!/^\d{1,3}$/.test(raw) || next < 1 || next > 360) {
      const fallback = String(speed);
      speedDraft.current = fallback;
      setSpeedText(fallback);
      return speed;
    }
    speedDraft.current = String(next);
    setSpeed(next);
    setSpeedText(String(next));
    return next;
  }, [speed]);

  const applyPose = useCallback((pose: Pose) => {
    const next = readPose(pose.angle, pose.speed, { angle: 90, speed: 90 });
    angleDraft.current = String(next.angle);
    speedDraft.current = String(next.speed);
    setAngle(next.angle);
    setAngleText(String(next.angle));
    setSpeed(next.speed);
    setSpeedText(String(next.speed));
  }, []);

  const move = useCallback(
    async (explicit?: number) => {
      const rate = commitSpeed(speedDraft.current);
      const target = explicit == null ? commitAngle(angleDraft.current) : clamp(explicit, 0, 180);
      if (explicit != null) {
        angleDraft.current = String(target);
        setAngle(target);
        setAngleText(String(target));
      }
      setBusy("move");
      setError("");
      setMessage("正在转动…");
      try {
        const res = await fetch("/api/simple-robot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "move",
            angle: target,
            speed: rate,
            ...(lastAngle == null ? {} : { from: lastAngle }),
          }),
        });
        const data = await readJson<{ ok?: boolean; message?: string; angle?: number }>(res);
        if (!res.ok || !data.ok) {
          throw new Error(data.message || "转动失败");
        }
        setLastAngle(typeof data.angle === "number" ? data.angle : target);
        if (steps.length === 0) setBaseline({ angle: target, speed: rate });
        setMessage(data.message || `已转到 ${target}°`);
        void refreshStatus();
      } catch (err) {
        setMessage("");
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy("");
      }
    },
    [commitAngle, commitSpeed, lastAngle, refreshStatus, steps.length],
  );

  const showText = useCallback(async (override?: string) => {
    const next = (override ?? text).trim();
    if (!next) {
      setError("先填写要显示的文字");
      setMessage("");
      return;
    }
    setBusy("show");
    setError("");
    setMessage("正在显示…");
    try {
      const res = await fetch("/api/simple-robot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "show", text: next }),
      });
      const data = await readJson<{ ok?: boolean; message?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.message || "显示失败");
      }
      setMessage(data.message || "屏幕已更新。");
      void refreshStatus();
    } catch (err) {
      setMessage("");
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [refreshStatus, text]);

  const snap = useCallback(async () => {
    setBusy("snap");
    setError("");
    setMessage("正在拍照…");
    try {
      const res = await fetch("/api/simple-robot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "snap" }),
      });
      const data = await readJson<{ ok?: boolean; message?: string }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.message || "拍照失败");
      }
      setHasPhoto(true);
      setPhotoVer(Date.now());
      setMessage(data.message || "拍好了。");
      void refreshStatus();
    } catch (err) {
      setMessage("");
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [refreshStatus]);

  const aiSay = useCallback(
    async (reuse: boolean) => {
      const prompt = aiPrompt.trim();
      setBusy("aiSay");
      setError("");
      setAiText("");
      setScreenText("");
      setMessage(reuse ? "AI 正在看上次拍的照片…" : "正在拍照并让 AI 看图说话…");
      try {
        const res = await fetch("/api/simple-robot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "aiSay", prompt, reuse }),
        });
        const data = await readJson<{
          ok?: boolean;
          message?: string;
          text?: string;
          screenText?: string;
        }>(res);
        if (!res.ok || !data.ok) {
          throw new Error(data.message || "AI 看图失败");
        }
        setAiText(String(data.text || ""));
        setScreenText(String(data.screenText || ""));
        setHasPhoto(true);
        setPhotoVer(Date.now());
        setMessage(data.message || "");
        void refreshStatus();
      } catch (err) {
        setMessage("");
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy("");
      }
    },
    [aiPrompt, refreshStatus],
  );

  const addStep = useCallback(() => {
    if (steps.length >= 12) return;
    const target = commitAngle(angleText);
    const rate = commitSpeed(speedText);
    setSteps((current) => [...current, newStep(String(target), String(rate))]);
  }, [angleText, commitAngle, commitSpeed, speedText, steps.length]);

  const undoStep = useCallback(() => {
    if (steps.length === 0) return;
    const next = steps.slice(0, -1);
    const previous = next[next.length - 1];
    applyPose(previous ? readPose(previous.angle, previous.speed, baseline) : baseline);
    setSteps(next);
  }, [applyPose, baseline, steps]);

  const setStepSpeed = useCallback((id: string, value: number) => {
    const rate = clamp(value, 1, 360);
    setSteps((current) => current.map((step) => (step.id === id ? { ...step, speed: String(rate) } : step)));
  }, []);

  const setEverySpeed = useCallback((value: number) => {
    const rate = clamp(value, 1, 360);
    setAllSpeed(rate);
    setSteps((current) => current.map((step) => ({ ...step, speed: String(rate) })));
  }, []);

  const playSteps = useCallback(async () => {
    if (steps.length < 1) {
      setError("先添加一个动作。会从当前角度匀速走到它。");
      setMessage("");
      return;
    }
    const points: Array<{ angle: number; speed: number }> = [];
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      const stepAngle = Number(step.angle);
      const stepSpeed = Number(step.speed);
      if (!/^\d{1,3}$/.test(step.angle) || stepAngle > 180) {
        setError(`第 ${index + 1} 行的角度要在 0 到 180`);
        setMessage("");
        return;
      }
      if (!/^\d{1,3}$/.test(step.speed) || stepSpeed < 1 || stepSpeed > 360) {
        setError(`第 ${index + 1} 行的速度要在 1 到 360`);
        setMessage("");
        return;
      }
      points.push({ angle: stepAngle, speed: stepSpeed });
    }
    const homeSpeed = clamp(allSpeed, 1, 360);
    const lastPoint = points[points.length - 1];
    const route = lastPoint.angle === baseline.angle ? points : [...points, { angle: baseline.angle, speed: homeSpeed }];
    setBusy("sequence");
    setError("");
    setMessage(route.length === points.length ? "正在从当前角度匀速按列表走…" : `正在按列表走，最后按 ${homeSpeed} 度/秒回到最初 ${baseline.angle}°…`);
    try {
      const res = await fetch("/api/simple-robot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sequence",
          points: route,
          ...(lastAngle == null ? {} : { from: lastAngle }),
        }),
      });
      const data = await readJson<{ ok?: boolean; stopped?: boolean; message?: string; angle?: number | null }>(res);
      if (!res.ok || !data.ok) {
        throw new Error(data.message || "列表执行失败");
      }
      if (data.stopped) {
        if (typeof data.angle === "number") setLastAngle(data.angle);
        setMessage(data.message || "已退出列表");
        return;
      }
      const endPoint = route[route.length - 1];
      const end = typeof data.angle === "number" ? data.angle : endPoint.angle;
      setLastAngle(end);
      applyPose({ angle: end, speed: endPoint.speed });
      setMessage(data.message || `已匀速走完，停在 ${end}°`);
      void refreshStatus();
    } catch (err) {
      setMessage("");
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy("");
    }
  }, [allSpeed, applyPose, baseline.angle, lastAngle, refreshStatus, steps]);

  const returnNow = useCallback(() => {
    const rate = clamp(allSpeed, 1, 360);
    speedDraft.current = String(rate);
    setSpeed(rate);
    setSpeedText(String(rate));
    void move(baseline.angle);
  }, [allSpeed, baseline.angle, move]);

  const stopSequence = useCallback(async () => {
    try {
      await fetch("/api/simple-robot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop" }),
      });
    } catch {
      setError("退出列表没有发出去");
    }
  }, []);

  const wifiPayload = useCallback(
    () => ({
      ssid: wifiSsid.trim(),
      password: wifiPassword,
      host: wifiHost.trim(),
      port: Number(wifiPort) || 8080,
      staticIp: wifiStaticIp.trim(),
      gateway: wifiGateway.trim(),
    }),
    [wifiGateway, wifiHost, wifiPassword, wifiPort, wifiSsid, wifiStaticIp],
  );

  const runWifiAction = useCallback(
    async (action: "wifiSave" | "wifiDeploy" | "wifiProbe" | "wifiScan") => {
      setWifiBusy(
        action === "wifiSave"
          ? "save"
          : action === "wifiDeploy"
            ? "deploy"
            : action === "wifiScan"
              ? "scan"
              : "probe",
      );
      setWifiNote({
        text:
          action === "wifiDeploy"
            ? "正在经 USB 部署 WiFi 服务：写 main.py + wifi.json，复位等连网。约半分钟到两分钟，别关页面。"
            : action === "wifiScan"
              ? "正在扫描局域网找板子，约十几秒…"
              : action === "wifiProbe"
                ? "正在探测板子…"
                : "正在保存…",
      });
      try {
        const res = await fetch("/api/simple-robot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, ...wifiPayload() }),
        });
        const data = await readJson<{
          ok?: boolean;
          message?: string;
          host?: string;
          port?: number;
          ssid?: string;
        }>(res);
        if (!res.ok || !data.ok) {
          throw new Error(data.message || "WiFi 操作失败");
        }
        if (data.ssid) setWifiSsid(data.ssid);
        if (data.host) setWifiHost(data.host);
        if (data.port) setWifiPort(String(data.port));
        setWifiNote({ text: data.message || "完成" });
        void refreshStatus();
      } catch (err) {
        setWifiNote({ text: err instanceof Error ? err.message : String(err), bad: true });
      } finally {
        setWifiBusy("");
      }
    },
    [refreshStatus, wifiPayload],
  );

  const travel = lastAngle == null ? null : Math.abs(angle - lastAngle) / speed;

  return (
    <div className="workflow-shell workflow-shell--page-scroll about-page" style={{ padding: 16, maxWidth: 720 }}>
      <div className="about-form-row" style={{ marginBottom: 4 }}>
        <h2 style={{ margin: 0 }}>简易机器人</h2>
        <button type="button" onClick={() => setWiringOpen((v) => !v)}>
          {wiringOpen ? "收起接线说明" : "接线说明"}
        </button>
      </div>
      <p className="toolbar-muted" style={{ margin: 0 }}>
        舵机接 GPIO14，红线 5V，棕或黑接 GND。屏幕 VCC 接 3V3，SDA 接 1，SCL 接 21，GND 接 GND。
      </p>

      {wiringOpen ? (
        <section className="about-card">
          <h3>接线说明</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>屏幕 SSD1306</strong>
              <span className="about-muted">头束（琥珀）：GND→GND，VCC→3V3，SDA→1，SCL→21</span>
            </div>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>舵机 MG90S</strong>
              <span className="about-muted">舵机束（蓝）：棕/黑→GND，红→5V，橙/黄→14</span>
            </div>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>摄像头 OV2640</strong>
              <span className="about-muted">头束：24 针排线插板载 FPC 卡座，不另接线（固件按 Freenove 布局）</span>
            </div>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>电池</strong>
              <span className="about-muted">
                3.7V 锂电池 PH2.0 → TP4056 电池座（红对 +）。电压对，不是要买 5V 电池。
              </span>
            </div>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>充电板输出</strong>
              <span className="about-muted">
                普通 TP4056 的 OUT 实际≈电池电压（3.7～4.2V），不是 5V。直接接板 5V
                时：插 USB 正常、拔掉 WiFi 假死，就是电压不够撑发射。稳妥：OUT → 3.7 升 5V
                模块 → 板 5V/GND；或在板 5V–GND 并 470μF～1000μF 电容先缓解。
              </span>
            </div>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>充电口</strong>
              <span className="about-muted">侧面延长线母头 → TP4056 的 Type-C；公头不要插进开发板自己的 USB</span>
            </div>
            <div className="about-form-row">
              <strong style={{ flex: "0 0 128px" }}>下载程序</strong>
              <span className="about-muted">数据线插开发板背面标 UART 的口（CH343，页面会显示为 COM 口）；进下载模式：按住 BOOT 再按一下 RESET</span>
            </div>
          </div>
          <div className="about-muted" style={{ marginTop: 8 }}>
            注意：天线朝上时只用 3V3、5V、GND、1、14、21，其余带下划线的脚是摄像头的不要插；I2C 默认的 8 和 9 已被摄像头占用，屏幕必须 SDA=1、SCL=21；GND 不够用就用一拖三杜邦，把屏幕 GND、舵机棕线、充电板 OUT− 并在一起。摄像头 Freenove 引脚：D0–D7=11,9,8,10,12,18,17,16，VSYNC=6，HREF=7，PCLK=13，XCLK=15，SCCB=4/5。完整表见 `models/简易机器人/简易机器人-接线表.xlsx`。
          </div>
        </section>
      ) : null}

      <section className="about-card">
        <div className="about-card-head">
          <h3>摄像头窗口</h3>
          <button type="button" onClick={() => setCameraOpen((v) => !v)}>
            {cameraOpen ? "收起窗口" : "展开窗口"}
          </button>
        </div>
        {cameraOpen ? (
          <div
            style={{
              position: "relative",
              width: "100%",
              maxWidth: 360,
              aspectRatio: "4 / 3",
              background: "#0e1512",
              borderRadius: 12,
              border: "1px solid #2b3a33",
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 8,
            }}
          >
            {previewOn ? (
              <img
                src={`/api/simple-robot?stream=1&t=${streamVersion}`}
                alt="摄像头实时视频流"
                onError={() => failStream()}
                onLoad={() => {
                  setStreamLive(true);
                  setHasPhoto(true);
                }}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            ) : hasPhoto ? (
              <img
                src={`/api/simple-robot?photo=1&t=${photoVer}`}
                alt="摄像头画面"
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            ) : (
              <span className="about-muted" style={{ padding: 12, textAlign: "center" }}>
                还没有画面。开实时预览，或点拍照。
              </span>
            )}
            <div
              style={{
                position: "absolute",
                top: 8,
                left: 10,
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                color: streamLive ? "#ff7a63" : previewOn ? "#c9b27a" : "#8a9990",
                textShadow: "0 1px 2px rgba(0,0,0,0.7)",
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: streamLive ? "#ff5238" : previewOn ? "#c9a227" : "#5a6a62",
                  boxShadow: streamLive ? "0 0 6px #ff5238" : "none",
                  display: "inline-block",
                }}
              />
              {streamLive ? "MJPEG 视频流中" : previewOn ? "正在连接…" : "窗口空闲"}
            </div>
          </div>
        ) : (
          <div className="about-muted" style={{ marginTop: 8 }}>
            窗口已收起{hasPhoto ? "（仍保留最近一张照片）" : ""}
            {previewOn ? " · MJPEG 视频流保持连接" : ""}
          </div>
        )}
        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="about-card-actions" style={{ marginTop: 0 }}>
            <button type="button" className="primary" onClick={togglePreview}>
              {previewOn ? "关闭视频流" : "开启视频流"}
            </button>
            <button type="button" disabled={Boolean(busy) || previewOn} onClick={() => void snap()}>
              {busy === "snap" ? "拍照中…" : "拍照"}
            </button>
          </div>
          <div className="about-form-row">
            <label htmlFor="robot-ai-prompt">AI 要求</label>
            <input
              id="robot-ai-prompt"
              type="text"
              maxLength={120}
              value={aiPrompt}
              disabled={Boolean(busy) || previewOn}
              placeholder="想问什么，例如：这张照片拍到了什么"
              onChange={(event) => setAiPrompt(event.target.value.slice(0, 120))}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void aiSay(false);
                }
              }}
            />
          </div>
          <div className="about-card-actions" style={{ marginTop: 0 }}>
            <button
              type="button"
              className="primary"
              disabled={Boolean(busy) || previewOn}
              onClick={() => void aiSay(false)}
            >
              {busy === "aiSay" ? "AI 正在看…" : "AI 看图（屏+网页）"}
            </button>
            <button type="button" disabled={Boolean(busy) || previewOn || !hasPhoto} onClick={() => void aiSay(true)}>
              用上次照片再说
            </button>
          </div>
          {screenText ? (
            <div>
              <strong>屏幕显示：</strong>
              <div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{screenText}</div>
            </div>
          ) : null}
          {aiText ? (
            <div>
              <strong>网页显示：</strong>
              <div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{aiText}</div>
            </div>
          ) : null}
          {error && /Key|GLM|看图|照片|aiSay/i.test(error) ? (
            <p className="about-error" style={{ margin: 0 }}>{error}</p>
          ) : null}
        </div>
        {previewNote ? <p className="about-error" style={{ marginTop: 8 }}>预览停了：{previewNote}</p> : null}
        <div className="about-muted" style={{ marginTop: 8 }}>
          视频流优先走局域网；WiFi 不通时通过 USB 串口连续传 JPEG（低帧率）。WiFi 视频期间可以边看边转舵机、写屏；
          拍照和 AI 看图要摄像头，得先关视频流；USB 视频期间先关闭流再控制机器人。AI 会同时给两段：屏幕显示≤18
          字写上小屏；网页显示不限字。摄像头要刷带 camera 模块的 MicroPython 固件。模型是智谱 GLM（glm-5.3-flash），
          Key 在「模型设置」页的 ZCode 卡片。
        </div>
      </section>

      <section className="about-card">
        <div className="about-card-head">
          <h3>接口</h3>
          <button type="button" onClick={() => void refreshApiInfo()}>
            刷新列表
          </button>
          <button type="button" disabled={Boolean(status?.look?.busy)} onClick={() => void runLookOnce()}>
            {status?.look?.busy ? "正在看…" : "lookOnce 看一次"}
          </button>
          <button
            type="button"
            disabled={sleepBusy || status?.asleep == null}
            title={status?.asleep == null ? "板子休眠状态未知：工作助手还没重启（服务端没这个接口）或板子不在线" : undefined}
            onClick={() => void runSleep(status?.asleep ? "wake" : "sleep")}
          >
            {sleepBusy ? "执行中…" : status?.asleep ? "唤醒" : "休眠省电"}
          </button>
          {status?.asleep ? <span className="about-muted">休眠中（游戏退出会自动唤醒）</span> : null}
        </div>
        <div className="about-muted">
          {apiInfo
            ? `正本在舵机板 ${apiInfo.url || `${apiInfo.base || "http://<板子IP>:8080"}/info`}（${
                apiInfo.source === "board" ? "已从板子读到" : "板子暂时不通，先显示本地兜底"
              }）。共 ${apiInfo.count ?? apiInfo.endpoints?.length ?? 0} 个：转头 /move、拍照 /snap、写屏 /show、视频 /stream、休眠 /sleep。`
            : "正在读取板端接口列表…"}
        </div>
        {apiInfo?.endpoints?.length ? (
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflow: "auto" }}>
            {apiInfo.endpoints.map((ep, idx) => (
              <div key={`${ep.method}-${ep.path}-${ep.action || idx}`} className="about-form-row" style={{ alignItems: "flex-start" }}>
                <span className="about-muted" style={{ width: 52, flex: "0 0 52px", fontFamily: "ui-monospace, monospace" }}>
                  {ep.method}
                </span>
                <span>
                  <code style={{ fontSize: 12 }}>
                    {ep.action ? `action=${ep.action}` : ep.query ? `?${Object.keys(ep.query).join("&")}` : ep.path}
                  </code>
                  <span className="about-muted"> — {ep.summary}</span>
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {(status?.look?.history?.length ?? 0) > 0 ? (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            <div className="about-muted">最近 lookOnce</div>
            {status?.look?.history?.slice(0, 5).map((entry) => (
              <div key={entry.at} className="about-form-row">
                <span className="about-muted" style={{ width: 70, flex: "0 0 70px" }}>
                  {new Date(entry.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
                </span>
                <span>{entry.ok ? entry.say || "（没说出什么）" : `没看成：${entry.error}`}</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="about-card">
        <h3>连接</h3>
        <div className="about-muted">
          {status == null
            ? "正在查找板子…"
            : status.via === "wifi"
              ? `WiFi 已通 ${status.wifi?.host}:${status.wifi?.port}${status.port ? `（USB ${status.port} 也在）` : "，可拔 USB"}`
              : status.port
                ? `USB 已看到 ${status.port}${
                    status.wifi?.host
                      ? `；已存 WiFi ${status.wifi.host}（当前不通）`
                      : status.wifi?.ssid
                        ? `；WiFi「${status.wifi.ssid}」已填，还缺板子 IP，点部署或扫描`
                        : ""
                  }`
                : status.wifi?.host
                  ? `还没连上。已存 WiFi ${status.wifi.host}:${status.wifi.port}，点「探测」或检查电池/同一局域网。`
                  : status.wifi?.ssid
                    ? `WiFi「${status.wifi.ssid}」已保存，但还没有板子 IP。插 USB 点部署，或点扫描局域网。`
                    : "还没看到板子。插 USB 部署 WiFi，或填上板子 IP。"}
        </div>
      </section>

      <section className="about-card">
        <h3>WiFi（电池脱机）</h3>
        <div className="about-muted" style={{ marginBottom: 8 }}>
          只填家里 WiFi 还不能预览：必须先「USB 部署 WiFi」一次（部署前先关掉视频流）。ESP32 只支持
          2.4GHz。DHCP 换 IP 也不怕：预览时若旧地址不通会自动扫局域网更新；想一劳永逸可填下面的固定
          IP（选一个路由器空闲地址，如 192.168.1.50）。这里填的内容不会被自动刷新覆盖。
        </div>
        <div className="about-form-row">
          <label htmlFor="robot-wifi-ssid">WiFi 名称</label>
          <input
            id="robot-wifi-ssid"
            type="text"
            value={wifiSsid}
            disabled={Boolean(wifiBusy)}
            placeholder="家里路由器 SSID"
            onChange={(event) => setWifiSsid(event.target.value.slice(0, 64))}
          />
        </div>
        <div className="about-form-row">
          <label htmlFor="robot-wifi-password">WiFi 密码</label>
          <input
            id="robot-wifi-password"
            type="password"
            value={wifiPassword}
            disabled={Boolean(wifiBusy)}
            placeholder={status?.wifi?.hasPassword ? "已保存，留空不改" : "密码"}
            onChange={(event) => setWifiPassword(event.target.value.slice(0, 64))}
          />
        </div>
        <div className="about-form-row">
          <label htmlFor="robot-wifi-host">板子 IP</label>
          <input
            id="robot-wifi-host"
            type="text"
            value={wifiHost}
            disabled={Boolean(wifiBusy)}
            placeholder="部署后自动填，或看屏幕第二行"
            onChange={(event) => setWifiHost(event.target.value.slice(0, 64))}
          />
        </div>
        <div className="about-form-row">
          <label htmlFor="robot-wifi-port">端口</label>
          <input
            id="robot-wifi-port"
            type="text"
            value={wifiPort}
            disabled={Boolean(wifiBusy)}
            placeholder="8080"
            onChange={(event) => setWifiPort(event.target.value.replace(/[^\d]/g, "").slice(0, 5))}
          />
        </div>
        <div className="about-form-row">
          <label htmlFor="robot-wifi-static">固定 IP</label>
          <input
            id="robot-wifi-static"
            type="text"
            value={wifiStaticIp}
            disabled={Boolean(wifiBusy)}
            placeholder="可选，如 192.168.1.50"
            onChange={(event) => setWifiStaticIp(event.target.value.slice(0, 64))}
          />
        </div>
        <div className="about-form-row">
          <label htmlFor="robot-wifi-gateway">网关</label>
          <input
            id="robot-wifi-gateway"
            type="text"
            value={wifiGateway}
            disabled={Boolean(wifiBusy)}
            placeholder="可选，默认 x.x.x.1"
            onChange={(event) => setWifiGateway(event.target.value.slice(0, 64))}
          />
        </div>
        <div className="about-card-actions">
          <button type="button" disabled={Boolean(wifiBusy)} onClick={() => void runWifiAction("wifiSave")}>
            {wifiBusy === "save" ? "保存中…" : "保存设置"}
          </button>
          <button
            type="button"
            className="primary"
            disabled={Boolean(wifiBusy)}
            onClick={() => void runWifiAction("wifiDeploy")}
          >
            {wifiBusy === "deploy" ? "部署中…" : "USB 部署 WiFi"}
          </button>
          <button type="button" disabled={Boolean(wifiBusy)} onClick={() => void runWifiAction("wifiProbe")}>
            {wifiBusy === "probe" ? "探测中…" : "探测"}
          </button>
          <button type="button" disabled={Boolean(wifiBusy)} onClick={() => void runWifiAction("wifiScan")}>
            {wifiBusy === "scan" ? "扫描中…" : "扫描局域网"}
          </button>
        </div>
        {wifiNote ? (
          <div
            className={wifiNote.bad ? "about-error" : "about-muted"}
            style={{ marginTop: 8, whiteSpace: "pre-wrap" }}
          >
            {wifiNote.text}
          </div>
        ) : null}
      </section>

      <section className="about-card">
        <h3>舵机</h3>
        <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.2 }}>
          当前角度 {lastAngle == null ? "…" : `${lastAngle}°`}
        </div>
        <div className="about-muted" style={{ marginTop: 4 }}>
          这是舵机现在停的位置。下面的框是要转到的目标，点一下会选中原来的数字，直接打 5 就是 5 度。
        </div>
        <div className="about-form-row" style={{ marginTop: 10 }}>
          <label htmlFor="robot-angle-value">目标</label>
          <input
            id="robot-angle-value"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            value={angleText}
            disabled={Boolean(busy) || usbStream}
            onFocus={selectEntire}
            onMouseUp={selectEntire}
            onChange={(event) => writeAngleDraft(event.target.value)}
            onBlur={() => commitAngle(angleDraft.current)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void move();
              }
            }}
            style={{ width: 88, flex: "0 0 88px", minWidth: 88 }}
          />
          <span className="about-muted">度，回车就转</span>
          <button
            type="button"
            disabled={Boolean(busy) || usbStream || lastAngle == null}
            onClick={() => void showText(`${lastAngle}°`)}
          >
            显示当前角度
          </button>
        </div>
        <div className="about-form-row" style={{ marginTop: 10 }}>
          <input
            id="robot-angle"
            aria-label="角度滑条"
            type="range"
            min={0}
            max={180}
            step={1}
            value={angle}
            disabled={Boolean(busy) || usbStream}
            onChange={(event) => {
              const next = clamp(Number(event.target.value), 0, 180);
              angleDraft.current = String(next);
              setAngle(next);
              setAngleText(String(next));
            }}
            style={{ flex: "1 1 180px", minWidth: 160 }}
          />
        </div>
        <div className="about-card-actions" style={{ marginTop: 10 }}>
          {PRESETS.map((preset) => (
            <button key={preset} type="button" disabled={Boolean(busy) || usbStream} onClick={() => void move(preset)}>
              {preset}°
            </button>
          ))}
          <button type="button" className="primary" disabled={Boolean(busy) || usbStream} onClick={() => void move()}>
            {busy === "move" ? "转动中…" : "转到"}
          </button>
        </div>
        <div className="about-form-row" style={{ marginTop: 12 }}>
          <label htmlFor="robot-speed">速度</label>
          <input
            id="robot-speed"
            type="range"
            min={1}
            max={360}
            step={1}
            value={speed}
            disabled={Boolean(busy) || usbStream}
            onChange={(event) => {
              const next = clamp(Number(event.target.value), 1, 360);
              speedDraft.current = String(next);
              setSpeed(next);
              setSpeedText(String(next));
            }}
            style={{ flex: "1 1 180px", minWidth: 160 }}
          />
          <input
            aria-label="速度数值"
            type="text"
            inputMode="numeric"
            maxLength={3}
            value={speedText}
            disabled={Boolean(busy) || usbStream}
            onFocus={selectEntire}
            onMouseUp={selectEntire}
            onChange={(event) => {
              const digits = nextDegreeDigits(speedDraft.current, event.target.value, 360);
              speedDraft.current = digits;
              setSpeedText(digits);
              const next = Number(digits);
              if (/^\d{1,3}$/.test(digits) && next >= 1 && next <= 360) setSpeed(next);
            }}
            onBlur={() => commitSpeed(speedDraft.current)}
            style={{ width: 72, flex: "0 0 72px", minWidth: 72 }}
          />
          <span className="about-muted">度/秒，可以填 5</span>
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          {travel == null ? "当前角度读出来之后，这里会显示还要转多久。" : travel < 0.05 ? "目标和当前角度一样，再执行会重新定位一次。" : `从当前 ${lastAngle}° 转到 ${angle}° 大约 ${travel.toFixed(1)} 秒。`}
        </div>
      </section>

      <section className="about-card">
        <div className="about-card-head">
          <h3>动作列表</h3>
          <button type="button" disabled={Boolean(busy) || usbStream || steps.length >= 12} onClick={addStep}>
            添加动作
          </button>
          <button type="button" disabled={Boolean(busy) || usbStream || steps.length === 0} onClick={undoStep}>
            回退
          </button>
        </div>
        <div className="about-form-row" style={{ marginTop: 8 }}>
          <label htmlFor="robot-all-speed">全部速度</label>
          <input
            id="robot-all-speed"
            type="range"
            min={1}
            max={360}
            step={1}
            value={allSpeed}
                  disabled={Boolean(busy) || usbStream}
            onChange={(event) => setEverySpeed(Number(event.target.value))}
            style={{ flex: "1 1 160px", minWidth: 140 }}
          />
          <span className="about-muted">{allSpeed} 度/秒</span>
        </div>
        {steps.length === 0 ? (
          <div className="about-muted">还没有动作。先在上面定好目标，再点添加。第一下会从当前角度匀速走过去，走完再按全部速度回到最初 {baseline.angle}°。</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {steps.map((step, index) => (
              <div key={step.id}>
                <div className="about-form-row">
                  <span className="about-muted" style={{ width: 28 }}>{index + 1}.</span>
                  <span>{step.angle}°</span>
                  <span className="about-muted">{step.home ? "回到最初角度" : index === 0 ? "从当前角度过来" : "从上一步过来"}</span>
                </div>
                <div className="about-form-row" style={{ marginLeft: 28 }}>
                  <label htmlFor={`robot-step-speed-${step.id}`}>速度</label>
                  <input
                    id={`robot-step-speed-${step.id}`}
                    aria-label={`第${index + 1}步速度`}
                    type="range"
                    min={1}
                    max={360}
                    step={1}
                    value={Math.min(360, Math.max(1, Number(step.speed) || 1))}
                    disabled={Boolean(busy) || usbStream}
                    onChange={(event) => setStepSpeed(step.id, Number(event.target.value))}
                    style={{ flex: "1 1 140px", minWidth: 120 }}
                  />
                  <span className="about-muted">{step.speed} 度/秒</span>
                </div>
              </div>
            ))}
            {steps[steps.length - 1]?.angle === String(baseline.angle) ? null : (
              <div className="about-muted">默认结尾：按全部速度 {allSpeed} 度/秒匀速回到最初 {baseline.angle}°</div>
            )}
          </div>
        )}
        <div className="about-card-actions" style={{ marginTop: 10 }}>
          <button type="button" className="primary" disabled={Boolean(busy) || usbStream || steps.length < 1} onClick={() => void playSteps()}>
            {busy === "sequence" ? "列表转动中…" : "按列表执行"}
          </button>
          <button type="button" disabled={Boolean(busy) || usbStream} onClick={returnNow}>
            马上匀速回到最初 {baseline.angle}°
          </button>
          <button type="button" disabled={busy !== "sequence" || usbStream} onClick={() => void stopSequence()}>
            退出列表
          </button>
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          按列表执行会走完各步，再按全部速度匀速回到最初 {baseline.angle}°。马上匀速回到最初不用跑列表，现在就按全部速度转回去。每一行滑条只改这一步，拖全部速度会一起改。
        </div>
      </section>

      <section className="about-card">
        <h3>屏幕</h3>
        <div className="about-form-row">
          <label htmlFor="robot-text">文字</label>
          <input
            id="robot-text"
            type="text"
            maxLength={40}
            value={text}
            disabled={Boolean(busy) || usbStream}
            placeholder="要显示的字"
            onChange={(event) => setText(event.target.value.slice(0, 40))}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void showText();
              }
            }}
          />
          <button type="button" className="primary" disabled={Boolean(busy) || usbStream} onClick={() => void showText()}>
            {busy === "show" ? "显示中…" : "显示"}
          </button>
        </div>
        <div className="about-muted" style={{ marginTop: 8 }}>
          128×32 屏幕，最多两行。中文、英文都可以。点显示不会带动舵机。AI 看图会先限到约 18 字再渲染，写不下的字不会超出屏幕。
        </div>
      </section>
      {message ? <div className="about-muted">{message}</div> : null}
      {error ? <p className="about-error">{error}</p> : null}
    </div>
  );
}
