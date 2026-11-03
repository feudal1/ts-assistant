import { execFile, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { glmLookAtImage } from "./glmVision.mjs";

/**
 * 简易机器人面板：POST /api/simple-robot
 * 舵机 GPIO14（50Hz，0°=1ms，180°=2ms），屏幕 SSD1306 128×32，SDA=1 SCL=21。
 * 传输：优先 WiFi HTTP（电池供电可脱机）；未配置或 WiFi 不通时退回 USB 串口 mpremote。
 * 摄像头：板端拍 JPEG；USB 用 mpremote 拷回，WiFi 用 GET /snap。
 * action=aiSay 把照片交给智谱 GLM（glm-5.3-flash）看图说话，文案限字后写上屏幕。
 * WiFi：先 USB 部署 firmware/simple-robot/main.py + wifi.json，之后可拔掉 USB。
 */

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WIFI_CONFIG_PATH = path.join(PROJECT_ROOT, ".local", "simple-robot-wifi.json");
const FIRMWARE_DIR = path.join(PROJECT_ROOT, "firmware", "simple-robot");

let chain = Promise.resolve();
let cachedPort = { port: "", at: 0 };
let activeChild = null;
let streamChild = null;
let streamSerial = null;
let streamBusy = false;
let wifiStreamActive = false;
let stopRequested = false;
// USB 串口操作（mpremote run/exec/fs）会打断 main.py，板子从此停在 REPL，
// WiFi HTTP 服务跟着消失。WiFi 用户：USB 操作完延迟 4 秒硬复位一次，把
// main.py 请回来、WiFi 自己恢复；纯 USB 玩法（没配 wifi.json）保持原样不重启。
let usbRestoreTimer = null;

function scheduleUsbRestore() {
  if (usbRestoreTimer) clearTimeout(usbRestoreTimer);
  usbRestoreTimer = setTimeout(async () => {
    usbRestoreTimer = null;
    try {
      const wifi = await loadWifiConfig();
      if (!wifi.ssid) return;
      const port = await findPort();
      if (port) await hardResetUsbBoard(port);
    } catch {
      /* 板子不在了就算了 */
    }
  }, 4000);
  usbRestoreTimer.unref?.();
}

// lookOnce：手动触发一轮「拍照 → GLM 看图写屏 → 可选转头」。没有定时循环。
const LOOK_HISTORY_MAX = 50;
const LOOK_GET_HISTORY = 20;
const LOOK_MOVE_SPEED = 60;
let lookBusy = false;
let lookHistory = [];

function enqueue(task) {
  const result = chain.then(task, task);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** @typedef {{ ssid: string, password: string, host: string, port: number, staticIp: string, gateway: string }} WifiConfig */

function cleanIp(value) {
  const s = String(value || "").trim();
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) ? s : "";
}

async function loadWifiConfig() {
  try {
    const raw = await fs.readFile(WIFI_CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    const staticBlock = parsed?.static && typeof parsed.static === "object" ? parsed.static : null;
    return {
      ssid: String(parsed?.ssid || ""),
      password: String(parsed?.password || ""),
      host: String(parsed?.host || "").trim(),
      port: clampInt(parsed?.port, 1, 65535, 8080),
      staticIp: cleanIp(parsed?.staticIp || staticBlock?.ip || ""),
      gateway: cleanIp(parsed?.gateway || staticBlock?.gw || ""),
      txpower: Number(parsed?.txpower) || undefined,
    };
  } catch {
    return { ssid: "", password: "", host: "", port: 8080, staticIp: "", gateway: "" };
  }
}

async function saveWifiConfig(partial) {
  const cur = await loadWifiConfig();
  const next = {
    ssid: partial.ssid != null ? String(partial.ssid).slice(0, 64) : cur.ssid,
    // 页面密码框留空 = 不改已保存的密码
    password:
      partial.password != null && String(partial.password).length > 0
        ? String(partial.password).slice(0, 64)
        : cur.password,
    host: partial.host != null ? String(partial.host).trim().slice(0, 64) : cur.host,
    port: partial.port != null ? clampInt(partial.port, 1, 65535, cur.port) : cur.port,
    staticIp: partial.staticIp != null ? cleanIp(partial.staticIp) : cur.staticIp,
    gateway: partial.gateway != null ? cleanIp(partial.gateway) : cur.gateway,
    txpower:
      partial.txpower != null && Number.isFinite(Number(partial.txpower))
        ? Math.min(20, Math.max(2, Math.round(Number(partial.txpower))))
        : cur.txpower,
  };
  await fs.mkdir(path.dirname(WIFI_CONFIG_PATH), { recursive: true });
  await fs.writeFile(WIFI_CONFIG_PATH, `${JSON.stringify(next, null, 2)}\n`, "utf8");
  return next;
}

function boardWifiJson(cfg) {
  const body = { ssid: cfg.ssid, password: cfg.password, port: cfg.port };
  // 发射功率可选（2~20 dBm）：8 给电池欠压兜底，20 只有 USB 供电稳。不填板端用 13。
  const txpower = Number(cfg.txpower);
  if (Number.isFinite(txpower) && txpower >= 2 && txpower <= 20) {
    body.txpower = Math.round(txpower);
  }
  if (cfg.staticIp) {
    const gw = cfg.gateway || cfg.staticIp.replace(/\.\d+$/, ".1");
    body.static = {
      ip: cfg.staticIp,
      mask: "255.255.255.0",
      gw,
      dns: gw,
    };
  }
  return body;
}

function wifiBase(cfg) {
  if (!cfg?.host) return "";
  return `http://${cfg.host}:${cfg.port || 8080}`;
}

async function wifiFetch(cfg, pathname, options = {}) {
  const base = wifiBase(cfg);
  if (!base) throw new Error("还没填板子的 IP。先部署 WiFi，或在页面里填上屏幕显示的地址。");
  const timeout = options.timeout ?? 20000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${base}${pathname}`, {
      method: options.method || "GET",
      headers: options.headers,
      body: options.body,
      signal: ctrl.signal,
    });
    return res;
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`WiFi 超时（${base}）。确认板子和电脑在同一 WiFi，屏幕上的 IP 是否还对。`);
    }
    throw new Error(`WiFi 连不上 ${base}：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

async function wifiStatus(cfg) {
  const res = await wifiFetch(cfg, "/status", { timeout: 5000 });
  if (!res.ok) throw new Error(`板子 status ${res.status}`);
  return res.json();
}

function lanPrefixes() {
  const nets = os.networkInterfaces();
  const out = new Set();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      const fam = n.family;
      if ((fam !== "IPv4" && fam !== 4) || n.internal) continue;
      const parts = String(n.address || "").split(".");
      if (parts.length !== 4) continue;
      // 只扫常见家用网段，避免扫到 100.x Tailscale
      if (!(parts[0] === "192" && parts[1] === "168") && parts[0] !== "10") continue;
      out.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
    }
  }
  return [...out];
}

async function probeWifiHost(host, port, timeoutMs = 500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${port}/status`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.ok) return null;
    return { host, port, status: data };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 扫本机局域网 8080，找已经跑着简易机器人 HTTP 的板子。 */
async function discoverWifiHost(port = 8080) {
  const prefixes = lanPrefixes();
  if (prefixes.length === 0) return null;
  for (const prefix of prefixes) {
    const batchSize = 48;
    for (let start = 1; start <= 254; start += batchSize) {
      const end = Math.min(254, start + batchSize - 1);
      const tasks = [];
      for (let i = start; i <= end; i += 1) {
        tasks.push(probeWifiHost(`${prefix}.${i}`, port));
      }
      const hits = (await Promise.all(tasks)).filter(Boolean);
      if (hits.length) return hits[0];
    }
  }
  return null;
}

/** 没 IP 就扫；有 IP 但不通也当 DHCP 变了，重扫并写回。 */
async function ensureWifiHost(cfg) {
  if (!cfg?.ssid && !cfg?.host) return cfg;
  if (cfg.host) {
    const alive = await probeWifiHost(cfg.host, cfg.port || 8080, 900);
    if (alive) return cfg;
  } else if (!cfg.ssid) {
    return cfg;
  }
  const found = await discoverWifiHost(cfg.port || 8080);
  if (!found?.host) return cfg;
  return saveWifiConfig({ host: found.host, port: found.port || cfg.port });
}

function missingWifiHostError() {
  return new Error(
    "家里 WiFi 名称已保存，但还没有板子 IP。只「连上 WiFi」不够：请插回 USB 点「USB 部署 WiFi」，或看屏幕第二行把 IP 填进「板子 IP」，也可以点「扫描局域网」。",
  );
}

async function findPort() {
  if (cachedPort.port && Date.now() - cachedPort.at < 4000) return cachedPort.port;
  try {
    const { stdout } = await execFileAsync("python", ["-m", "mpremote", "connect", "list"], {
      timeout: 8000,
      windowsHide: true,
      encoding: "utf8",
    });
    const lines = String(stdout).split(/\r?\n/);
    // 只认带真实 VID:PID 的 USB 串口（303a=Espressif，10c4=CP210x，1a86=CH340/9102，0403=FTDI…）。
    // 蓝牙串口和主板自带 COM1 都是 0000:0000，不能当成机器人。
    const chip = /303a|10c4|1a86|0403|2e8a|239a|2b04/i;
    let known = "";
    let fallback = "";
    for (const line of lines) {
      const port = line.match(/COM\d+/i)?.[0];
      const vidpid = line.match(/\b[0-9a-f]{4}:[0-9a-f]{4}\b/i)?.[0]?.toLowerCase();
      if (!port || !vidpid || vidpid === "0000:0000") continue;
      if (!fallback) fallback = port.toUpperCase();
      if (!known && chip.test(vidpid)) known = port.toUpperCase();
    }
    const port = known || fallback;
    if (port) cachedPort = { port, at: Date.now() };
    return port;
  } catch {
    return "";
  }
}

const OLED_RENDER_PY = `from PIL import Image, ImageDraw, ImageFont
import json, sys
sys.stdout.reconfigure(encoding="utf-8")
text = open(sys.argv[1], encoding="utf-8").read().replace("\\r", "")
W, H = 128, 32
img = Image.new("1", (W, H), 0)
draw = ImageDraw.Draw(img)
fonts = []
for font_path in (r"C:\\Windows\\Fonts\\msyh.ttc", r"C:\\Windows\\Fonts\\simhei.ttf", r"C:\\Windows\\Fonts\\arial.ttf"):
    loaded = []
    for size in (14, 12):
        try:
            loaded.append((size, ImageFont.truetype(font_path, size)))
        except Exception:
            pass
    if loaded:
        fonts.extend(loaded)
        break
if not fonts:
    fonts.append((14, ImageFont.load_default()))
    fonts.append((12, ImageFont.load_default()))

def wrap_all(s, font):
    lines = []
    for para in s.split("\\n"):
        line = ""
        for ch in para:
            trial = line + ch
            if draw.textlength(trial, font=font) <= W - 2:
                line = trial
            else:
                if line:
                    lines.append(line)
                line = ch
        if line:
            lines.append(line)
    return lines

chosen = None
for size, font in fonts:
    lines = wrap_all(text, font)
    if len(lines) <= 2:
        chosen = (size, font, lines, True)
        break
if chosen is None:
    size, font = fonts[-1]
    lines = wrap_all(text, font)[:2]
    complete = False
else:
    size, font, lines, complete = chosen
lines = [line for line in lines if line]
if not lines:
    lines = [""]
ys = [8] if len(lines) <= 1 else [0, 16]
for i, line in enumerate(lines):
    bbox = draw.textbbox((0, 0), line, font=font)
    tw = bbox[2] - bbox[0]
    x = max(0, (W - tw) // 2)
    draw.text((x, ys[i] - bbox[1]), line, font=font, fill=1)
buf = bytearray(W * (H // 8))
for y in range(H):
    for x in range(W):
        if img.getpixel((x, y)):
            buf[(y // 8) * W + x] |= 1 << (y % 8)
print("SIZE", size)
print("FIT", "1" if complete else "0")
print("TEXT", json.dumps("\\n".join(lines), ensure_ascii=False))
sys.stdout.write(buf.hex())
`;

export async function renderOled(text) {
  const dir = path.join(os.tmpdir(), "simple-robot");
  await fs.mkdir(dir, { recursive: true });
  const scriptPath = path.join(dir, "oled.py");
  const textPath = path.join(dir, "oled.txt");
  await fs.writeFile(scriptPath, OLED_RENDER_PY, "utf8");
  await fs.writeFile(textPath, text, "utf8");
  let stdout = "";
  try {
    const result = await execFileAsync("python", [scriptPath, textPath], {
      timeout: 8000,
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: 1024 * 1024,
    });
    stdout = result.stdout;
  } catch (error) {
    const detail = `${error?.stderr || ""}\n${error?.stdout || ""}`.trim();
    throw new Error(detail.slice(0, 500) || "屏幕画面生成失败");
  }
  const lines = String(stdout).split(/\r?\n/);
  const hex = [...lines].reverse().find((line) => /^[0-9a-f]{1024}$/.test(line)) || "";
  const size = Number(stdout.match(/SIZE\s+(\d+)/)?.[1]) || 14;
  const fit = stdout.match(/FIT\s+([01])/)?.[1] === "1";
  let screenText = "";
  const textRaw = stdout.match(/TEXT (.*)/)?.[1];
  if (textRaw != null) {
    try {
      screenText = JSON.parse(textRaw);
    } catch {
      screenText = "";
    }
  }
  if (!hex) {
    throw new Error("屏幕画面生成失败");
  }
  return { hex, screenText, fontSize: size, fit };
}

/** 128×32 两行大约 18 个汉字（14 号字）；超过会被渲染截断。 */
const OLED_MAX_CHARS = 18;

/** 看图说话：要两段——短句上屏 + 完整说明给网页（网页不限字）。 */
function buildAiPrompt(userPrompt) {
  const ask = String(userPrompt || "")
    .trim()
    .slice(0, 80)
    .replace(/\s+/g, " ");
  const task = ask || "说说这张照片拍到了什么";
  return (
    `你是机器人的眼睛。任务：${task}。` +
    "请严格按下面两段都输出（两段都要有）：\n" +
    `【屏】一句不超过${OLED_MAX_CHARS}个汉字的中文，给 128×32 小屏幕两行显示；不要引号、序号、markdown。\n` +
    "【网】完整说明，字数不限，可多句，面向网页阅读。\n" +
    "不要输出其它前缀或结尾寒暄。"
  );
}

/** 把模型回复压成可上屏的短句：去 markdown / 空白，最多 OLED_MAX_CHARS 字。 */
function compactForScreen(text) {
  return String(text || "")
    .replace(/[*_`#>[\]()]+/g, " ")
    .replace(/\d+\.\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, OLED_MAX_CHARS);
}

/** 从模型回复里拆出上屏短句与网页全文。 */
function parseAiSay(text) {
  const raw = String(text || "").trim();
  const screenMatch = raw.match(/【屏】\s*([\s\S]*?)(?=【网】|$)/);
  const webMatch = raw.match(/【网】\s*([\s\S]*?)$/);
  let screen = compactForScreen(screenMatch?.[1] || "");
  let web = String(webMatch?.[1] || "")
    .trim()
    .replace(/\r\n/g, "\n");
  if (!screen && !web) {
    web = raw;
    screen = compactForScreen(raw);
  } else if (!screen) {
    screen = compactForScreen(web);
  } else if (!web) {
    web = String(screenMatch?.[1] || "")
      .trim()
      .replace(/\s+/g, " ") || screen;
  }
  return { screen, web };
}

function showScript(hex) {
  return `from machine import Pin, SoftI2C
try:
    try:
        import binascii
        data = binascii.unhexlify("${hex}")
    except Exception:
        data = bytes.fromhex("${hex}")
    i2c = SoftI2C(sda=Pin(1), scl=Pin(21), freq=100000)
    def cmd(c):
        i2c.writeto(0x3C, bytes((0x80, c)))
    H = 32
    W = 128
    for c in (0xAE, 0xD5, 0x80, 0xA8, H - 1, 0xD3, 0x00, 0x40, 0x8D, 0x14, 0x20, 0x00, 0xA1, 0xC8, 0xDA, 0x02, 0x81, 0xCF, 0xD9, 0xF1, 0xDB, 0x40, 0xA4, 0xA6, 0xAF):
        cmd(c)
    cmd(0x21); cmd(0); cmd(W - 1)
    cmd(0x22); cmd(0); cmd(H // 8 - 1)
    i = 0
    while i < len(data):
        i2c.writeto(0x3C, b"\\x40" + data[i:i + 16])
        i += 16
    print("OLED ok")
except Exception:
    print("OLED fail")
`;
}

function servoScript(from) {
  const start = from == null ? "read_start()" : String(from);
  return `import json, time
from machine import Pin, PWM

def read_start():
    try:
        f = open("robot_state.json")
        a = int(json.loads(f.read()).get("a", 90))
        f.close()
        return a
    except Exception:
        return 90

cur = float(${start})
if cur < 0:
    cur = 0
if cur > 180:
    cur = 180
print("FROM", int(cur + 0.5))

def pulse_us(a):
    if a < 0:
        a = 0
    if a > 180:
        a = 180
    return 1000.0 + float(a) * 1000.0 / 180.0

start_us = pulse_us(cur)
use_u16 = True
try:
    pwm = PWM(Pin(14), freq=50, duty_u16=int(start_us * 65535 / 20000))
except Exception:
    use_u16 = False
    pwm = PWM(Pin(14), freq=50, duty=int(start_us * 1023 / 20000))

def go(a):
    us = pulse_us(a)
    if use_u16:
        pwm.duty_u16(int(us * 65535 / 20000))
    else:
        pwm.duty(int(us * 1023 / 20000))

def save(a):
    shown = int(float(a) + 0.5)
    if shown < 0:
        shown = 0
    if shown > 180:
        shown = 180
    try:
        f = open("robot_state.json", "w")
        f.write(json.dumps({"a": shown}))
        f.close()
    except Exception:
        pass

def sweep(target, spd):
    global cur
    target = float(target)
    if target < 0:
        target = 0
    if target > 180:
        target = 180
    spd = float(spd)
    if spd < 1:
        spd = 1
    origin = float(cur)
    span = abs(target - origin)
    if span < 0.2:
        go(target)
        cur = target
        save(cur)
        return
    direction = 1 if target > origin else -1
    duration_ms = int(span / spd * 1000)
    if duration_ms < 20:
        duration_ms = 20
    t0 = time.ticks_ms()
    last_report = t0
    while True:
        now = time.ticks_ms()
        elapsed = time.ticks_diff(now, t0)
        if elapsed >= duration_ms:
            break
        pos = origin + direction * span * (float(elapsed) / float(duration_ms))
        go(pos)
        if time.ticks_diff(now, last_report) >= 200:
            shown = int(pos + 0.5)
            if shown < 0:
                shown = 0
            if shown > 180:
                shown = 180
            print("POS", shown)
            last_report = now
        time.sleep(0.02)
    go(target)
    cur = target
    save(cur)
`;
}

function deviceScript(angle, speed, from = null) {
  return `${servoScript(from)}sweep(${angle}, ${speed})
time.sleep(0.12)
print("ANGLE", int(cur + 0.5))
`;
}

function friendlyPortError(detail) {
  if (/could not enter raw repl|failed to access|could not open|no device|ENOENT|busy|access is denied/i.test(detail)) {
    return "连不上这块板。确认 USB 已插好，并且没有别的程序占用串口。";
  }
  return "";
}

function stoppedError(out) {
  const error = new Error("已退出列表");
  error.code = "STOPPED";
  error.out = out || "";
  return error;
}

function requestStop() {
  stopRequested = true;
  if (activeChild && !activeChild.killed) activeChild.kill();
}

function runScript(script, timeout, options = {}) {
  const interruptible = options.interruptible !== false;
  return findPort().then(async (port) => {
    if (!port) throw new Error("没找到 ESP32。把板子的 USB 插到电脑上再试。");
    if (interruptible && stopRequested) throw stoppedError("");
    let mpremoteArgs;
    if (options.viaFile) {
      // 拍照走 run（自带软复位），原因见 runSnap 上方注释
      const file = path.join(os.tmpdir(), `robot_snap_${Date.now()}.py`);
      await fs.writeFile(file, script, "utf8");
      mpremoteArgs = ["-m", "mpremote", "connect", port, "run", file];
    } else {
      mpremoteArgs = ["-m", "mpremote", "connect", port, "exec", script];
    }
    return new Promise((resolve, reject) => {
      const child = execFile(
        "python",
        mpremoteArgs,
        { timeout, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          if (activeChild === child) activeChild = null;
          const out = `${stdout || ""}\n${stderr || ""}`;
          if (interruptible && stopRequested) {
            reject(stoppedError(out));
            return;
          }
          if (error) {
            const detail = `${stderr || ""}\n${stdout || ""}\n${error.message || ""}`.trim();
            const friendly = friendlyPortError(detail);
            cachedPort = { port: "", at: 0 };
            reject(new Error(friendly || detail.slice(0, 400) || "执行失败"));
            return;
          }
          resolve({ port, out });
        },
      );
      activeChild = child;
      if (interruptible && stopRequested) child.kill();
    });
  });
}

function lastReportedAngle(out) {
  const text = String(out || "");
  const poses = [...text.matchAll(/POS\s+(\d+)/g)];
  if (poses.length) return Number(poses[poses.length - 1][1]);
  const angles = [...text.matchAll(/ANGLE\s+(\d+)/g)];
  if (angles.length) return Number(angles[angles.length - 1][1]);
  return null;
}

async function readStoredAngleUsb() {
  try {
    const { port, out } = await runScript(
      `import json
try:
    f = open("robot_state.json")
    print("ANGLE", int(json.loads(f.read()).get("a", 90)))
    f.close()
except Exception:
    print("ANGLE", -1)
`,
      12000,
    );
    const angle = Number(out.match(/ANGLE\s+(-?\d+)/)?.[1]);
    return { port, angle: Number.isFinite(angle) && angle >= 0 ? angle : null, via: "usb" };
  } finally {
    scheduleUsbRestore();
  }
}

async function readStoredAngle() {
  const wifi = await loadWifiConfig();
  if (wifi.host) {
    try {
      const st = await wifiStatus(wifi);
      const angle = Number(st?.angle);
      return {
        port: wifiBase(wifi),
        angle: Number.isFinite(angle) && angle >= 0 ? angle : null,
        via: "wifi",
      };
    } catch {
      /* 退回 USB */
    }
  }
  return readStoredAngleUsb();
}

async function runMoveUsb(angle, speed, from = null) {
  const origin = Number.isFinite(from) ? from : null;
  const span = origin == null ? 180 : Math.abs(angle - origin);
  const timeout = Math.round((span / Math.max(1, speed)) * 1000 + 15000);
  try {
    const { port, out } = await runScript(deviceScript(angle, speed, origin), timeout);
    const started = Number(out.match(/FROM\s+(\d+)/)?.[1]);
    const done = Number(out.match(/ANGLE\s+(\d+)/)?.[1]);
    if (!Number.isFinite(done)) {
      throw new Error(out.trim().slice(0, 400) || "板子没有返回结果");
    }
    return { port, from: Number.isFinite(started) ? started : null, angle: done, via: "usb" };
  } finally {
    scheduleUsbRestore();
  }
}

async function runMoveWifi(wifi, angle, speed, from = null) {
  const span = from == null ? 180 : Math.abs(angle - from);
  const timeout = Math.round((span / Math.max(1, speed)) * 1000 + 20000);
  const res = await wifiFetch(wifi, "/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      angle,
      speed,
      ...(Number.isFinite(from) ? { from } : {}),
    }),
    timeout,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.message || `WiFi 转动失败（HTTP ${res.status}）`);
  }
  const done = Number(data.angle);
  return {
    port: wifiBase(wifi),
    from: Number.isFinite(from) ? from : null,
    angle: Number.isFinite(done) ? done : angle,
    via: "wifi",
  };
}

async function runMove(angle, speed, from = null) {
  let wifi = await ensureWifiHost(await loadWifiConfig());
  if (wifi.host) {
    try {
      return await runMoveWifi(wifi, angle, speed, from);
    } catch (error) {
      const port = await findPort();
      if (!port) throw error;
    }
  } else if (wifi.ssid) {
    const port = await findPort();
    if (!port) throw missingWifiHostError();
  }
  return runMoveUsb(angle, speed, from);
}

async function runShowUsb(hex) {
  try {
    const { port, out } = await runScript(showScript(hex), 15000);
    if (/OLED ok/.test(out)) return { port, oled: "ok", via: "usb" };
    throw new Error("屏幕没写上，对一下 3V3、SDA=1、SCL=21。");
  } finally {
    scheduleUsbRestore();
  }
}

async function runShowWifi(wifi, hex) {
  const res = await wifiFetch(wifi, "/show", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hex }),
    timeout: 15000,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.message || "WiFi 写屏失败");
  }
  return { port: wifiBase(wifi), oled: "ok", via: "wifi" };
}

async function runShow(hex) {
  let wifi = await ensureWifiHost(await loadWifiConfig());
  if (wifi.host) {
    try {
      return await runShowWifi(wifi, hex);
    } catch (error) {
      const port = await findPort();
      if (!port) throw error;
    }
  } else if (wifi.ssid) {
    const port = await findPort();
    if (!port) throw missingWifiHostError();
  }
  return runShowUsb(hex);
}

function photoDir() {
  return path.join(os.tmpdir(), "simple-robot");
}

function photoPath() {
  return path.join(photoDir(), "robot_cap.jpg");
}

/** 24P 排线 OV2640 的常见板载引脚布局，拍照时逐个试，先 Freenove（接线表提示 8/9 被摄像头占用）。 */
const CAM_PIN_PRESETS = [
  { name: "freenove", d: [11, 9, 8, 10, 12, 18, 17, 16], vs: 6, hr: 7, pc: 13, xc: 15, sd: 4, sc: 5 },
  { name: "xiao", d: [15, 17, 18, 16, 14, 12, 11, 48], vs: 38, hr: 47, pc: 13, xc: 10, sd: 40, sc: 39 },
];

function snapScript(preview) {
  // 预览模式拍 QVGA 小图（串口拷回快），正式拍照拍 SVGA（AI 看得更清）。
  // 兼容两代相机驱动：优先 micropython-camera-API 的 Camera 类（可传引脚），
  // 没有再退回老式 camera.init(0, ...) 固件。
  // 注意 v0.6.2 驱动没有 close() 只有 deinit()，拍完不释放的话下一个预设
  // 重复 init 会报 OSError(95, ESP_ERR_NOT_SUPPORTED)。
  const presets = JSON.stringify(CAM_PIN_PRESETS);
  return `import time
ok = False
preset_name = ""
def _release(cam):
    for m in ("deinit", "close"):
        fn = getattr(cam, m, None)
        if fn is not None:
            try:
                fn()
            except Exception:
                pass
try:
    from camera import Camera, FrameSize, PixelFormat
    try:
        from camera import GrabMode
    except ImportError:
        GrabMode = None
    presets = ${presets}
    small = getattr(FrameSize, "QVGA", None)
    big = getattr(FrameSize, "SVGA", None) or getattr(FrameSize, "VGA", None) or small
    fs = small if ${preview ? "True" : "False"} else big
    for p in presets:
        cam = None
        try:
            # 构造就定 JPEG/分辨率/双缓冲；别先默认 RGB565 再 reconfigure（会 FB-SIZE/FB-OVF）
            kwargs = {
                "data_pins": p["d"], "vsync_pin": p["vs"], "href_pin": p["hr"],
                "pclk_pin": p["pc"], "xclk_pin": p["xc"], "sda_pin": p["sd"],
                "scl_pin": p["sc"], "powerdown_pin": -1, "reset_pin": -1,
                "pixel_format": PixelFormat.JPEG, "frame_size": fs,
                "fb_count": 2, "xclk_freq": 10000000, "jpeg_quality": 12,
            }
            if GrabMode is not None:
                kwargs["grab_mode"] = GrabMode.WHEN_EMPTY
            cam = Camera(**kwargs)
            # 千万别 set_brightness：这版固件上调用后出图流直接断掉（帧全 None），实测去掉就正常
            good = 0
            # AEC 收敛前首帧特别暗（实测 47/255），取第 3 张有效帧；无亮度修正收敛态 QVGA≈85/255
            for i in range(10):
                img = cam.capture()
                if img and len(img) > 200:
                    good += 1
                    data = bytes(img)
                    try:
                        cam.free_buffer()
                    except Exception:
                        pass
                    if good >= 3:
                        f = open("robot_cap.jpg", "wb")
                        f.write(data)
                        f.close()
                        ok = True
                        preset_name = p["name"]
                        print("CAP", len(data), preset_name)
                        break
                else:
                    try:
                        cam.free_buffer()
                    except Exception:
                        pass
                time.sleep(0.25)
            if ok:
                _release(cam)
                cam = None
                break
        except Exception as e:
            print("TRY", p.get("name", "?"), repr(e))
        if cam is not None:
            _release(cam)
except ImportError as e:
    print("NOAPI", repr(e))
    try:
        import camera
        try:
            camera.deinit()
        except Exception:
            pass
        cands = []
        if hasattr(camera, "JPEG"):
            cands.append({"format": camera.JPEG})
        cands.append({})
        last_err = None
        for kw in cands:
            try:
                camera.init(0, **kw)
                last_err = None
                break
            except Exception as e:
                last_err = e
                time.sleep(0.2)
        if last_err is not None:
            raise Exception("legacy init fail " + repr(last_err))
        img = None
        for i in range(3):
            img = camera.capture()
            time.sleep(0.12)
        if img:
            f = open("robot_cap.jpg", "wb")
            f.write(img)
            f.close()
            ok = True
            preset_name = "legacy"
            print("CAP", len(img), preset_name)
    except Exception as e:
        print("CAMERR", repr(e))
if not ok:
    print("NOCAP")
`;
}

async function fetchPhotoFromBoard(port) {
  const local = photoPath();
  await fs.mkdir(photoDir(), { recursive: true });
  await fs.rm(local, { force: true });
  try {
    // mpremote 1.29 的 `cp get :src dest` 有 bug，要用 `fs cp :src 本地目录`（按源上的冒号判定方向）。
    await execFileAsync(
      "python",
      ["-m", "mpremote", "connect", port, "fs", "cp", ":robot_cap.jpg", photoDir()],
      { timeout: 120000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 },
    );
  } catch (error) {
    const detail = `${error?.stderr || ""}\n${error?.stdout || ""}`.trim();
    throw new Error(detail.slice(0, 300) || "照片从板子拷回来失败");
  }
  const head = await fs.readFile(local).catch(() => null);
  if (!head || head.length < 4) {
    throw new Error("板子上没有拿到照片文件");
  }
  if (!(head[0] === 0xff && head[1] === 0xd8)) {
    throw new Error("拍到的不是 JPEG（固件相机模块没配成 JPEG 输出），换带 camera.JPEG 支持的固件。");
  }
  return { path: local, size: head.length };
}

// 拍照必须走 mpremote `run`（自带软复位，上面 runScript 的 viaFile 选项）：这个驱动
// （v1.27.0-dirty）在 `exec` 的非软复位状态下建 Camera 不稳定——capture 全空、FB-OVF
// 刷屏把会话淹掉（2026-10-29 实测：同样内容 run 每次成功、exec 反复失败）。
// run 自带软复位，天然避开；重试一次本身就是干净起点，仍不行才 esptool 硬复位。
async function hardResetBoard(port) {
  await execFileAsync(
    "python",
    ["-m", "esptool", "--port", port, "--before", "default-reset", "--after", "hard-reset", "chip-id"],
    { timeout: 45000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 },
  );
}

const FB_DEAD = /FB-SIZE|FB-OVF/;
const snapAttempt = (preview) => runScript(snapScript(preview), 30000, { viaFile: true });
const isRetryable = (error) => /连不上|in use|access|占用|unexpected read|raw paste/i.test(error?.message || "");

async function runSnapWifi(preview = false) {
  const wifi = await loadWifiConfig();
  const res = await wifiFetch(wifi, preview ? "/snap?preview=1" : "/snap", {
    timeout: preview ? 25000 : 45000,
  });
  const ctype = String(res.headers.get("content-type") || "");
  if (!res.ok) {
    const data = ctype.includes("json") ? await res.json().catch(() => ({})) : {};
    throw new Error(data?.message || `WiFi 拍照失败（HTTP ${res.status}）`);
  }
  if (!ctype.includes("jpeg") && !ctype.includes("octet-stream")) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.message || "板子没返回 JPEG");
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 4 || !(buf[0] === 0xff && buf[1] === 0xd8)) {
    throw new Error("WiFi 收到的不是 JPEG");
  }
  await fs.mkdir(photoDir(), { recursive: true });
  await fs.writeFile(photoPath(), buf);
  return {
    port: wifiBase(wifi),
    size: buf.length,
    boardSize: buf.length,
    preset: "wifi",
    via: "wifi",
  };
}

async function runSnapUsb(preview = false) {
  try {
    return await runSnapUsbInner(preview);
  } finally {
    scheduleUsbRestore();
  }
}

async function runSnapUsbInner(preview = false) {
  let port;
  let out;
  try {
    ({ port, out } = await snapAttempt(preview));
  } catch (error) {
    if (!FB_DEAD.test(error?.message || "") && !isRetryable(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 3000));
    try {
      ({ port, out } = await snapAttempt(preview));
    } catch (error2) {
      if (!FB_DEAD.test(error2?.message || "") && !isRetryable(error2)) throw error2;
      if (!port) port = (await findPort()) || "";
      await hardResetBoard(port);
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        ({ port, out } = await snapAttempt(preview));
      } catch (error3) {
        if (FB_DEAD.test(error3?.message || "") || isRetryable(error3)) {
          throw new Error(
            "摄像头帧缓冲起不来（软复位/硬复位自动重试都没救回）。把板子 USB 拔掉等 5 秒再插回，再点一次预览。",
          );
        }
        throw error3;
      }
    }
  }
  if (!/CAP\s+\d+/.test(out) && FB_DEAD.test(out)) {
    throw new Error(
      "摄像头帧缓冲起不来（软复位/硬复位自动重试都没救回）。把板子 USB 拔掉等 5 秒再插回，再点一次预览。",
    );
  }
  if (/CAMERR/.test(out)) {
    const detail = out.match(/CAMERR (.*)/)?.[1]?.trim() || "";
    if (/ImportError|no module|unknown import/i.test(detail)) {
      throw new Error(
        "板子的固件里没有 camera 模块。摄像头排线插上还不够，要刷带摄像头支持的 MicroPython 固件（ESP32-CAM 固件）。",
      );
    }
    throw new Error(`拍照失败：${detail.slice(0, 300)}`);
  }
  const cap = out.match(/CAP\s+(\d+)(?:\s+(\w+))?/);
  const sizeOnBoard = Number(cap?.[1]);
  if (!Number.isFinite(sizeOnBoard)) {
    const tries = [...out.matchAll(/TRY (\w+) ([^\r\n]*)/g)]
      .map((m) => `${m[1]}: ${m[2].trim()}`)
      .join("；");
    if (tries) {
      throw new Error(`摄像头引脚布局没试出来：${tries.slice(0, 280)}。把板子型号告诉我，我加对应的引脚表。`);
    }
    throw new Error(out.trim().slice(0, 300) || "板子没有返回拍照结果");
  }
  const photo = await fetchPhotoFromBoard(port);
  return { port, size: photo.size, boardSize: sizeOnBoard, preset: cap?.[2] || "", via: "usb" };
}

async function runSnap(preview = false) {
  const savedWifi = await loadWifiConfig();
  // 预览会连续取帧。先确认 USB 是否在，避免旧的 DHCP 地址触发局域网扫描
  // 和 25 秒 WiFi 拍照超时后才回退串口，导致看起来像“实时预览卡死”。
  const usbPort = await findPort();
  let wifi = savedWifi;
  if (wifi.host) {
    const alive = await probeWifiHost(wifi.host, wifi.port || 8080, usbPort ? 700 : 900);
    if (alive) {
      try {
        return await runSnapWifi(preview);
      } catch (error) {
        if (!usbPort) throw error;
      }
    } else if (!usbPort) {
      // 没插 USB 时才扫描 DHCP 变更，避免有线直连预览被发现流程拖慢。
      wifi = await ensureWifiHost(wifi);
      if (wifi.host) {
        return runSnapWifi(preview);
      }
    }
  } else if (wifi.ssid && !usbPort) {
    wifi = await ensureWifiHost(wifi);
    if (wifi.host) return runSnapWifi(preview);
    throw missingWifiHostError();
  }
  return runSnapUsb(preview);
}

async function mpremoteFsCp(port, localPath, remoteName) {
  await execFileAsync(
    "python",
    ["-m", "mpremote", "connect", port, "fs", "cp", localPath, `:${remoteName}`],
    { timeout: 60000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 },
  );
}

async function readBoardWifiStatus(port) {
  const dir = path.join(os.tmpdir(), "simple-robot-wifi-status");
  await fs.mkdir(dir, { recursive: true });
  const local = path.join(dir, "wifi_status.json");
  await fs.rm(local, { force: true });
  try {
    await execFileAsync(
      "python",
      ["-m", "mpremote", "connect", port, "fs", "cp", ":wifi_status.json", dir],
      { timeout: 20000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 },
    );
    const raw = await fs.readFile(local, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function softResetBoard(port) {
  await execFileAsync(
    "python",
    ["-m", "mpremote", "connect", port, "reset"],
    { timeout: 20000, windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024 },
  );
}

/** 经 USB 把 WiFi 服务写到板子：main.py + wifi.json，复位后连网，读回 IP。 */
async function deployWifi(partial = {}) {
  const cfg = await saveWifiConfig(partial);
  if (!cfg.ssid) {
    throw new Error("先填写家里 WiFi 名称（SSID）");
  }
  const port = await findPort();
  if (!port) {
    throw new Error("部署需要先插 USB。电池供电连上网之后才可以拔掉。");
  }
  const mainPy = path.join(FIRMWARE_DIR, "main.py");
  await fs.access(mainPy);
  const wifiJsonPath = path.join(os.tmpdir(), `simple-robot-wifi-${Date.now()}.json`);
  await fs.writeFile(wifiJsonPath, JSON.stringify(boardWifiJson(cfg)), "utf8");
  // 填了固定 IP 时，部署后直接按它写回本机配置，少等 DHCP
  if (cfg.staticIp) {
    await saveWifiConfig({ host: cfg.staticIp });
  }
  try {
    await mpremoteFsCp(port, mainPy, "main.py");
    await mpremoteFsCp(port, wifiJsonPath, "wifi.json");
  } finally {
    await fs.rm(wifiJsonPath, { force: true });
  }
  await softResetBoard(port);
  await new Promise((resolve) => setTimeout(resolve, 12000));
  let host = cfg.staticIp || cfg.host;
  const st = await readBoardWifiStatus(port);
  if (st?.ip && /^\d+\.\d+\.\d+\.\d+$/.test(st.ip)) {
    host = st.ip;
  }
  // 读状态会打断 main.py，再软复位一次让 HTTP 起来
  await softResetBoard(port);
  await new Promise((resolve) => setTimeout(resolve, 10000));
  const saved = await saveWifiConfig({ ...cfg, host });
  let reachable = false;
  let probeError = "";
  if (saved.host) {
    try {
      await wifiStatus(saved);
      reachable = true;
    } catch (error) {
      probeError = error instanceof Error ? error.message : String(error);
    }
  }
  return {
    ...saved,
    usbPort: port,
    reachable,
    probeError,
    via: "wifi",
  };
}

async function probeWifi(partial = {}) {
  let cfg = await saveWifiConfig(partial);
  if (!cfg.host) {
    cfg = await ensureWifiHost(cfg);
  }
  if (!cfg.host) throw missingWifiHostError();
  const st = await wifiStatus(cfg);
  return { ...cfg, status: st, reachable: true, via: "wifi" };
}

async function scanWifi(partial = {}) {
  const cfg = await saveWifiConfig(partial);
  const found = await discoverWifiHost(cfg.port || 8080);
  if (!found?.host) {
    throw new Error(
      "局域网没扫到板子（8080）。确认电池已供电、已部署过 WiFi 服务、和电脑同一 WiFi；或插 USB 再部署一次。",
    );
  }
  const saved = await saveWifiConfig({ host: found.host, port: found.port || cfg.port });
  return { ...saved, status: found.status, reachable: true, via: "wifi" };
}

function sequenceScript(points, from = null) {
  const literal = points.map((point) => `(${point.angle}, ${point.speed})`).join(", ");
  return `${servoScript(from)}points = (${literal},)
idx = 0
while idx < len(points):
    if idx > 0:
        print("STEP", int(points[idx - 1][0]), int(points[idx][0]))
    sweep(points[idx][0], points[idx][1])
    idx += 1
time.sleep(0.12)
print("ANGLE", int(cur + 0.5))
`;
}

function sequenceSeconds(points, from = null) {
  let prev = Number.isFinite(from) ? from : null;
  let seconds = 0;
  for (let index = 0; index < points.length; index += 1) {
    const speed = Math.max(1, points[index].speed);
    const leg = prev == null ? 180 : Math.abs(points[index].angle - prev);
    seconds += leg / speed;
    prev = points[index].angle;
  }
  return seconds;
}

async function holdAngle(angle) {
  const target = clampInt(angle, 0, 180, NaN);
  if (!Number.isFinite(target)) return;
  await runScript(
    `${servoScript(target)}save(cur)
print("ANGLE", int(cur + 0.5))
`,
    12000,
    { interruptible: false },
  );
}

async function runSequenceUsb(steps, from = null) {
  const timeout = Math.round(sequenceSeconds(steps, from) * 1000 + 15000);
  const { port, out } = await runScript(sequenceScript(steps, from), timeout);
  const done = Number(out.match(/ANGLE\s+(\d+)/)?.[1]);
  if (!Number.isFinite(done)) {
    throw new Error(out.trim().slice(0, 400) || "板子没有返回结果");
  }
  const count = (out.match(/STEP\s+\d+\s+\d+/g) || []).length;
  return { port, angle: done, count, via: "usb" };
}

async function runSequenceWifi(wifi, steps, from = null) {
  let cur = Number.isFinite(from) ? from : null;
  let last = null;
  for (const step of steps) {
    if (stopRequested) throw stoppedError("");
    last = await runMoveWifi(wifi, step.angle, step.speed, cur);
    cur = last.angle;
  }
  return { port: wifiBase(wifi), angle: last?.angle ?? cur, count: Math.max(0, steps.length - 1), via: "wifi" };
}

async function runSequence(steps, from = null) {
  let wifi = await ensureWifiHost(await loadWifiConfig());
  if (wifi.host) {
    try {
      return await runSequenceWifi(wifi, steps, from);
    } catch (error) {
      if (error?.code === "STOPPED") throw error;
      const port = await findPort();
      if (!port) throw error;
    }
  } else if (wifi.ssid) {
    const port = await findPort();
    if (!port) throw missingWifiHostError();
  }
  return runSequenceUsb(steps, from);
}

function moveMessage(result, speed) {
  const fromText = result.from == null ? "" : `从 ${result.from}° `;
  const seconds = result.from == null ? "" : `，约 ${Math.max(0.2, Math.abs(result.angle - result.from) / speed).toFixed(1)} 秒`;
  return `舵机${fromText}转到 ${result.angle}°，速度 ${speed}°/秒${seconds}。`;
}

async function hardResetUsbBoard(port) {
  try {
    await execFileAsync(
      "python",
      ["-m", "mpremote", "connect", port, "exec", "import machine; machine.reset()"],
      { timeout: 1800, windowsHide: true },
    );
  } catch (error) {
    // machine.reset() intentionally drops the REPL before mpremote can finish.
    if (!error.killed) throw error;
  }
}

async function streamOverUsb(port, req, res) {
  if (streamBusy) {
    sendJson(res, 409, { ok: false, message: "已经有一个 USB 视频流在运行。" });
    return;
  }
  streamBusy = true;
  streamSerial = port;
  const script = path.join(FIRMWARE_DIR, "usb_stream.py");
  try {
    await fs.access(script);
    await hardResetUsbBoard(port);
    await new Promise((resolve) => setTimeout(resolve, 2500));
  } catch (error) {
    streamBusy = false;
    streamSerial = null;
    sendJson(res, 502, { ok: false, message: `复位 USB 板子失败：${error.message}` });
    return;
  }
  const child = spawn("python", ["-m", "mpremote", "connect", port, "run", script], {
    windowsHide: true,
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  streamChild = child;
  let buffer = "";
  let diagnostic = "";
  let started = false;
  let ended = false;
  let startupTimer;
  const finish = async (code) => {
    if (ended) return;
    ended = true;
    clearTimeout(startupTimer);
    if (streamChild === child) streamChild = null;
    const resetPort = streamSerial;
    if (!res.destroyed && !res.writableEnded) {
      if (!started) {
        sendJson(res, 502, {
          ok: false,
          message: diagnostic.trim().slice(-700) || `USB 摄像头流进程已退出（code ${code ?? "?"}）。请检查摄像头排线和固件，再重试。`,
        });
      }
      else res.end();
    }
    if (streamSerial === resetPort) streamSerial = null;
    streamBusy = false;
    // usb_stream.py 是从 raw REPL 跑起来的，进程被杀时板子就停在 raw REPL，
    // main.py 不会自己再跑。延迟复位把板子捞回来，不然 WiFi 服务从此失联。
    scheduleUsbRestore();
  };
  const stop = () => {
    if (!child.killed) child.kill();
  };
  res.on("close", stop);
  startupTimer = setTimeout(() => {
    if (!started) stop();
  }, 20000);
  child.stdout.setEncoding("ascii");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    if (buffer.length > 300000) buffer = buffer.slice(-300000);
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      const match = line.match(/^ROBOT_FRAME:(\d+):([A-Za-z0-9+/=]+)$/);
      if (!match) {
        if (line) diagnostic = `${diagnostic}${line}\n`.slice(-1200);
        continue;
      }
      const jpg = Buffer.from(match[2], "base64");
      if (jpg.length !== Number(match[1]) || jpg[0] !== 0xff || jpg[1] !== 0xd8) continue;
      if (!started) {
        started = true;
        clearTimeout(startupTimer);
        res.writeHead(200, {
          "Content-Type": "multipart/x-mixed-replace; boundary=frame",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
      }
      res.write(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`);
      res.write(jpg);
      res.write("\r\n");
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    diagnostic = `${diagnostic}${chunk}`.slice(-1200);
  });
  child.on("error", finish);
  child.on("close", finish);
}

function lookSnapshot() {
  return {
    busy: lookBusy,
    history: lookHistory.slice(0, LOOK_GET_HISTORY),
  };
}

/** 板端能力清单：正本在舵机板 `http://<ip>:8080/info`。代理只是转发/兜底。 */
function boardApiInfoFallback(host, port = 8080) {
  const base = host ? `http://${host}:${port || 8080}` : "http://<board>:8080";
  const endpoints = [
    { method: "GET", path: "/info", summary: "本接口：列出板端全部可用 HTTP 接口" },
    { method: "GET", path: "/status", summary: "状态：ip/angle/ssid/streaming" },
    { method: "GET", path: "/", summary: "同 /status" },
    { method: "GET", path: "/stream", summary: "MJPEG 视频流（推流中其它 /stream 503）" },
    {
      method: "GET",
      path: "/snap",
      query: { preview: "1" },
      summary: "拍一张 JPEG；preview=1 为 QVGA",
    },
    {
      method: "POST",
      path: "/move",
      body: { angle: "0~180", speed: "1~360?", from: "可选" },
      summary: "舵机转头（也可 GET ?angle=&speed=）",
    },
    {
      method: "POST",
      path: "/show",
      body: { hex: "OLED 位图十六进制" },
      summary: "写屏（也可 GET ?hex=；休眠中会先自动唤醒）",
    },
    {
      method: "POST",
      path: "/sleep",
      summary: "休眠省电：熄屏+释放摄像头+WiFi modem sleep（推流中 503）",
    },
    { method: "POST", path: "/wake", summary: "唤醒：屏幕亮回 IP，摄像头下次 /snap 现建" },
  ];
  return {
    ok: true,
    source: host ? "fallback" : "offline",
    ip: host || null,
    port: port || 8080,
    base,
    url: `${base}/info`,
    count: endpoints.length,
    endpoints,
  };
}

async function buildApiInfoResponse() {
  const wifi = await loadWifiConfig();
  if (wifi.host) {
    try {
      const res = await wifiFetch(wifi, "/info", { timeout: 4000 });
      if (res.ok) {
        const data = await res.json();
        return {
          ...data,
          ok: true,
          source: "board",
          url: `${wifiBase(wifi)}/info`,
          count: Array.isArray(data.endpoints) ? data.endpoints.length : data.count,
        };
      }
    } catch {
      /* 板子暂时不通就用兜底清单 */
    }
  }
  return boardApiInfoFallback(wifi.host, wifi.port);
}

function buildLookPrompt(current, recentAngles) {
  const angleText = current == null ? "未知" : `${current}`;
  const recent = recentAngles.length ? `最近已经看过这些方向：${recentAngles.join("、")}。` : "";
  return (
    `你是一台小机器人，摄像头装在一个舵机上，舵机角度 0° 是最左、180° 是最右，当前镜头朝向 ${angleText}°。${recent}` +
    "看这张照片，完成两件事：\n" +
    `1) 用一句不超过${OLED_MAX_CHARS}个汉字的中文说出你看到了什么；\n` +
    "2) 决定下一步往哪儿看：尽量和最近看过的方向不同，把四周都看一遍。想转头就给 0~180 的整数角度，觉得现在这个方向就合适、不用动就给 null。\n" +
    '只输出一行 JSON，不要 markdown 也不要别的文字：{"say":"你看到的","look":角度数字或null}'
  );
}

/** 解析巡视回复：取第一个 JSON 对象；解析不出就整段当屏幕短句、不转头。 */
function parseLookAnswer(text) {
  const raw = String(text || "").trim();
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const data = JSON.parse(jsonMatch[0]);
      let look = Number(data.look);
      if (data.look == null || !Number.isFinite(look)) look = null;
      else look = clampInt(look, 0, 180, null);
      return { say: compactForScreen(data.say ?? ""), why: String(data.why ?? "").trim(), look };
    } catch {
      /* 掉到兜底 */
    }
  }
  return { say: compactForScreen(raw), why: "", look: null };
}

async function lookAroundTick(trigger = "auto") {
  if (lookBusy) return;
  lookBusy = true;
  const entry = { at: Date.now(), trigger, ok: false };
  try {
    if (streamBusy) throw new Error("USB 视频流占用摄像头，本轮跳过");
    if (wifiStreamActive) throw new Error("WiFi 视频流占用摄像头，本轮跳过");
    // 拍照和读角度都走串行队列，别和页面操作抢串口/相机；GLM 思考放队列外面，不挡用户点按钮
    const current = await enqueue(async () => {
      try {
        const read = await readStoredAngle();
        if (Number.isFinite(read?.angle)) return read.angle;
      } catch {
        /* 读不到就按未知角度问 */
      }
      return null;
    });
    await enqueue(() => runSnap(false));
    const jpg = await fs.readFile(photoPath());
    const recentAngles = lookHistory
      .filter((item) => item.ok && Number.isFinite(item.from))
      .slice(0, 6)
      .map((item) => `${item.from}°`);
    const said = await glmLookAtImage({
      imageBase64: jpg.toString("base64"),
      prompt: buildLookPrompt(current, recentAngles),
      timeoutMs: 90000,
    });
    const parsed = parseLookAnswer(said.text);
    if (!parsed.say && !parsed.why) throw new Error("GLM 回复没有可用文字");
    const moved = await enqueue(async () => {
      let to = null;
      if (parsed.look != null && (current == null || Math.abs(parsed.look - current) >= 5)) {
        try {
          const move = await runMove(parsed.look, LOOK_MOVE_SPEED, current);
          to = move.angle;
        } catch (error) {
          entry.note = `转头没成功：${error instanceof Error ? error.message : String(error)}`;
        }
      }
      if (parsed.say) {
        const render = await renderOled(parsed.say);
        try {
          await runShow(render.hex);
          entry.screen = render.screenText;
        } catch {
          /* 写屏失败不算整轮失败 */
        }
      }
      return to;
    });
    entry.ok = true;
    entry.from = current;
    entry.to = moved;
    entry.say = parsed.say || compactForScreen(parsed.why);
    entry.why = parsed.why;
  } catch (error) {
    entry.error = error instanceof Error ? error.message : String(error);
  } finally {
    lookBusy = false;
    lookHistory.unshift(entry);
    if (lookHistory.length > LOOK_HISTORY_MAX) lookHistory.length = LOOK_HISTORY_MAX;
  }
}

export async function handleSimpleRobot(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname !== "/api/simple-robot") return false;
  if (req.method !== "GET" && req.method !== "POST") return false;

  try {
    if (req.method === "GET") {
      if (url.searchParams.get("info") === "1") {
        sendJson(res, 200, await buildApiInfoResponse());
        return true;
      }
      if (url.searchParams.get("stream") === "1") {
        let wifi = await loadWifiConfig();
        if (streamBusy) {
          sendJson(res, 409, { ok: false, message: "已经有一个 USB 视频流在运行。" });
          return true;
        }
        if (wifiStreamActive) {
          sendJson(res, 409, { ok: false, message: "已经有一个 WiFi 视频流在运行。" });
          return true;
        }
        const port = await findPort();
        // 有板子 IP 时优先走 WiFi。以前先用 900ms 探测，偶发抖动就误判不通，
        // 立刻退到 USB 推流——会打断 main.py，WiFi 服务跟着死，摄像头还经常
        // 在 USB 路径上报 Failed to capture initial frame，页面就一直黑屏。
        if (wifi.host || wifi.ssid) {
          wifi = await ensureWifiHost(wifi);
        }
        if (wifi.host) {
          // 已配置板子 IP：只走 WiFi 推流，绝不自动退 USB。
          // USB 推流会打断 main.py，把 8080 弄挂；板端摄像头瞬时 500/超时
          // 时退 USB 只会更糟（同样抓不到帧，还把 WiFi 服务弄死）。
          wifiStreamActive = true;
          const controller = new AbortController();
          res.on("close", () => controller.abort());
          const connectTimer = setTimeout(() => controller.abort(), 15000);
          try {
            const upstream = await fetch(`${wifiBase(wifi)}/stream`, { signal: controller.signal });
            clearTimeout(connectTimer);
            if (!upstream.ok || !upstream.body) {
              const detail = await upstream.text().catch(() => "");
              let message = detail;
              try {
                message = JSON.parse(detail)?.message || detail;
              } catch {
                /* 板端可能直接回纯文本 */
              }
              sendJson(res, upstream.status || 502, {
                ok: false,
                message:
                  message ||
                  `板端视频流启动失败（HTTP ${upstream.status}）。可点「探测」确认 WiFi，或重插摄像头排线后再开。`,
              });
              return true;
            }
            res.writeHead(200, {
              "Content-Type": upstream.headers.get("content-type") || "multipart/x-mixed-replace; boundary=frame",
              "Cache-Control": "no-store",
              "Access-Control-Allow-Origin": "*",
              "X-Accel-Buffering": "no",
            });
            const reader = upstream.body.getReader();
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done || res.destroyed) break;
                if (!res.write(Buffer.from(value))) {
                  await new Promise((resolve) => res.once("drain", resolve));
                }
              }
            } finally {
              reader.cancel().catch(() => {});
              if (!res.destroyed) res.end();
            }
            return true;
          } catch (error) {
            clearTimeout(connectTimer);
            if (!res.destroyed && !res.headersSent) {
              sendJson(res, 502, {
                ok: false,
                message: controller.signal.aborted
                  ? "视频流连接超时。点「探测」确认板子 WiFi；若 USB 刚操作过，等几秒让 main.py 恢复再开。"
                  : error instanceof Error
                    ? error.message
                    : String(error),
              });
            }
            return true;
          } finally {
            wifiStreamActive = false;
          }
        }
        // 没配板子 IP 才用 USB 推流
        if (port) {
          await streamOverUsb(port, req, res);
          return true;
        }
        sendJson(res, 503, {
          ok: false,
          message: "没检测到 USB 板子，也没有可用的 WiFi 视频服务。先填板子 IP 或插 USB 部署 WiFi。",
        });
        return true;
      }
      if (url.searchParams.get("photo") === "1") {
        const jpg = await fs.readFile(photoPath()).catch(() => null);
        if (!jpg) {
          sendJson(res, 404, { ok: false, message: "还没有拍过照片" });
          return true;
        }
        res.writeHead(200, {
          "Content-Type": "image/jpeg",
          "Content-Length": jpg.length,
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(jpg);
        return true;
      }
      const port = await findPort();
      const wifi = await loadWifiConfig();
      let wifiOk = false;
      let boardAsleep = null;
      if (wifi.host) {
        try {
          const status = await wifiStatus(wifi);
          wifiOk = true;
          boardAsleep = typeof status?.asleep === "boolean" ? status.asleep : null;
        } catch {
          wifiOk = false;
        }
      }
      let angle = null;
      if ((port || wifiOk) && url.searchParams.get("angle") === "1") {
        try {
          const read = await enqueue(() => readStoredAngle());
          angle = read.angle;
        } catch {
          angle = null;
        }
      }
      sendJson(res, 200, {
        ok: true,
        connected: Boolean(port) || wifiOk,
        port: port || null,
        via: wifiOk ? "wifi" : port ? "usb" : null,
        streamVia: streamBusy ? "usb" : wifiStreamActive ? "wifi" : null,
        asleep: boardAsleep,
        look: lookSnapshot(),
        wifi: {
          ssid: wifi.ssid,
          host: wifi.host,
          port: wifi.port,
          staticIp: wifi.staticIp,
          gateway: wifi.gateway,
          hasPassword: Boolean(wifi.password),
          reachable: wifiOk,
        },
        angle,
        servoPin: 14,
        sda: 1,
        scl: 21,
      });
      return true;
    }

    const body = await readBody(req);
    if (body?.action === "stop") {
      requestStop();
      sendJson(res, 200, { ok: true, message: "正在退出列表" });
      return true;
    }
    if (body?.action === "sleep" || body?.action === "wake") {
      // 休眠/唤醒：轻量 WiFi 操作，走板端 /sleep /wake（USB 推流不受影响，也不打断 main.py）
      let wifi = await loadWifiConfig();
      if (!wifi.host && wifi.ssid) {
        wifi = await ensureWifiHost(wifi);
      }
      if (!wifi.host) {
        sendJson(res, 503, { ok: false, message: "休眠/唤醒要走 WiFi（板子 IP）。先部署 WiFi 或在页面里填板子 IP。" });
        return true;
      }
      try {
        const out = await wifiFetch(wifi, `/${body.action}`, { method: "POST", body: "{}", timeout: 10000 });
        const data = await out.json().catch(() => ({}));
        const ok = out.ok && data?.ok !== false;
        sendJson(res, ok ? 200 : 502, {
          ok,
          state: data?.state || (ok ? (body.action === "sleep" ? "asleep" : "awake") : undefined),
          message: ok
            ? body.action === "sleep"
              ? "已休眠：熄屏 + 关摄像头 + WiFi 省电（游戏退出时 game-buddy 会自动唤醒）"
              : "已唤醒：屏幕亮回 IP，摄像头下次拍照现建"
            : data?.message || `板子 /${body.action} HTTP ${out.status}`,
        });
      } catch (error) {
        sendJson(res, 502, {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      return true;
    }
    if (streamBusy) {
      sendJson(res, 409, { ok: false, message: "USB 视频流正在运行。请先关闭视频流，再控制机器人。" });
      return true;
    }
    stopRequested = false;
    const knownActions = new Set([
      "info",
      "show",
      "sequence",
      "move",
      "snap",
      "aiSay",
      "wifiSave",
      "wifiDeploy",
      "wifiProbe",
      "wifiScan",
      "lookOnce",
    ]);
    const action = knownActions.has(body?.action) ? body.action : "move";
    if (action === "info") {
      sendJson(res, 200, await buildApiInfoResponse());
      return true;
    }
    if (action === "lookOnce") {
      if (lookBusy) {
        sendJson(res, 409, { ok: false, message: "上一轮 lookOnce 还没结束" });
        return true;
      }
      void lookAroundTick("manual");
      sendJson(res, 200, { ok: true, look: lookSnapshot(), message: "正在拍照看四周…" });
      return true;
    }
    if (action === "wifiSave") {
      const saved = await saveWifiConfig({
        ssid: body?.ssid,
        password: body?.password,
        host: body?.host,
        port: body?.port,
        staticIp: body?.staticIp,
        gateway: body?.gateway,
      });
      sendJson(res, 200, {
        ok: true,
        wifi: { ...saved, password: undefined, hasPassword: Boolean(saved.password) },
        message: saved.staticIp
          ? `WiFi 设置已保存（固定 IP ${saved.staticIp}）。重新部署后板子会用这个地址。`
          : "WiFi 设置已保存。DHCP 变了也不怕：预览时会自动重扫局域网。",
      });
      return true;
    }
    if (action === "wifiDeploy") {
      const result = await enqueue(() =>
        deployWifi({
          ssid: body?.ssid,
          password: body?.password,
          host: body?.host,
          port: body?.port,
          staticIp: body?.staticIp,
          gateway: body?.gateway,
        }),
      );
      const ipText = result.host ? `IP ${result.host}:${result.port}` : "没读到 IP，看屏幕第二行后手动填";
      const reach = result.reachable
        ? "HTTP 已通，可以拔 USB 用电池。"
        : `HTTP 还不通：${result.probeError || "稍后再点探测"}`;
      sendJson(res, 200, {
        ok: true,
        ...result,
        password: undefined,
        message: `已部署到 ${result.usbPort}，${ipText}。${reach}`,
      });
      return true;
    }
    if (action === "wifiProbe") {
      const result = await enqueue(() =>
        probeWifi({
          ssid: body?.ssid,
          password: body?.password,
          host: body?.host,
          port: body?.port,
          staticIp: body?.staticIp,
          gateway: body?.gateway,
        }),
      );
      sendJson(res, 200, {
        ok: true,
        ...result,
        password: undefined,
        message: `WiFi 通：${result.host}:${result.port}，角度 ${result.status?.angle ?? "?"}°。`,
      });
      return true;
    }
    if (action === "wifiScan") {
      const result = await enqueue(() =>
        scanWifi({
          ssid: body?.ssid,
          password: body?.password,
          host: body?.host,
          port: body?.port,
          staticIp: body?.staticIp,
          gateway: body?.gateway,
        }),
      );
      sendJson(res, 200, {
        ok: true,
        ...result,
        password: undefined,
        message: `扫到板子 ${result.host}:${result.port}，已写入设置。`,
      });
      return true;
    }
    if (action === "snap") {
      const preview = body?.preview === true;
      const result = await enqueue(() => runSnap(preview));
      const layout =
        result.via === "wifi"
          ? "（WiFi）"
          : result.preset
            ? `（引脚布局 ${result.preset}）`
            : "";
      sendJson(res, 200, {
        ok: true,
        ...result,
        message: `拍好了${layout}，照片 ${result.size} 字节（板子上 ${result.boardSize} 字节）。`,
      });
      return true;
    }
    if (action === "aiSay") {
      const promptRaw = String(body?.prompt ?? "").trim();
      const prompt = buildAiPrompt(promptRaw);
      const reuse = body?.reuse === true;
      const result = await enqueue(async () => {
        let size = 0;
        if (!reuse || !(await fs.stat(photoPath()).catch(() => null))) {
          const snap = await runSnap();
          size = snap.size;
        } else {
          size = (await fs.stat(photoPath())).size;
        }
        const jpg = await fs.readFile(photoPath());
        const said = await glmLookAtImage({ imageBase64: jpg.toString("base64"), prompt });
        const parsed = parseAiSay(said.text);
        if (!parsed.screen && !parsed.web) {
          throw new Error("GLM 回复没有可用文字");
        }
        const render = await renderOled(parsed.screen || compactForScreen(parsed.web));
        let screenOk = true;
        let screenError = "";
        try {
          await runShow(render.hex);
        } catch (error) {
          screenOk = false;
          screenError = error instanceof Error ? error.message : String(error);
        }
        return {
          text: parsed.web || render.screenText,
          screenText: render.screenText,
          fontSize: render.fontSize,
          screenOk,
          screenError,
          size,
        };
      });
      const message = result.screenOk
        ? `屏幕：${result.screenText.replace(/\n/g, " / ")}；网页已更新全文`
        : `网页已更新，但屏幕没写上：${result.screenError}`;
      sendJson(res, 200, { ok: true, ...result, prompt, message });
      return true;
    }
    if (action === "sequence") {
      const rawPoints = Array.isArray(body?.points) ? body.points.slice(0, 13) : [];
      if (rawPoints.length < 1) {
        sendJson(res, 400, { ok: false, message: "先添加一个动作。会从当前角度匀速走到它。" });
        return true;
      }
      const points = [];
      for (const raw of rawPoints) {
        const angle = clampInt(raw?.angle, 0, 180, NaN);
        const speed = clampInt(raw?.speed, 1, 360, 90);
        if (!Number.isFinite(angle)) {
          sendJson(res, 400, { ok: false, message: "每一行的角度要在 0 到 180" });
          return true;
        }
        points.push({ angle, speed });
      }
      const fromRaw = Number(body?.from);
      const from = Number.isFinite(fromRaw) ? clampInt(fromRaw, 0, 180, NaN) : null;
      try {
        const result = await enqueue(async () => {
          try {
            return await runSequence(points, from);
          } catch (error) {
            if (error?.code === "STOPPED") {
              const stoppedAt = lastReportedAngle(error.out);
              if (Number.isFinite(stoppedAt)) {
                try {
                  await holdAngle(stoppedAt);
                } catch {
                  /* 板子正在重连时记不住这一下，仍按退出返回 */
                }
              }
              error.angle = Number.isFinite(stoppedAt) ? stoppedAt : null;
            }
            throw error;
          }
        });
        const route = points.map((point) => `${point.angle}°`).join(" → ");
        const fromText = from == null ? "" : `从 ${from}° `;
        sendJson(res, 200, {
          ok: true,
          ...result,
          points,
          message: `已${fromText}匀速走完：${route}。停在 ${result.angle}°。`,
        });
      } catch (error) {
        if (error?.code === "STOPPED") {
          const angle = Number.isFinite(error.angle) ? error.angle : null;
          sendJson(res, 200, {
            ok: true,
            stopped: true,
            angle,
            message: angle == null ? "已退出列表。" : `已退出列表，停在 ${angle}°。`,
          });
          return true;
        }
        throw error;
      }
      return true;
    }
    if (action === "show") {
      const text = String(body?.text ?? "").replace(/\r/g, "").trim().slice(0, 40);
      if (!text) {
        sendJson(res, 400, { ok: false, message: "先填写要显示的文字" });
        return true;
      }
      const result = await enqueue(async () => {
        const { hex } = await renderOled(text);
        return runShow(hex);
      });
      sendJson(res, 200, { ok: true, ...result, text, message: "屏幕已更新。" });
      return true;
    }

    const angle = clampInt(body?.angle, 0, 180, NaN);
    const speed = clampInt(body?.speed, 1, 360, 90);
    if (!Number.isFinite(angle)) {
      sendJson(res, 400, { ok: false, message: "角度要在 0 到 180 之间" });
      return true;
    }
    const fromRaw = Number(body?.from);
    const from = Number.isFinite(fromRaw) ? clampInt(fromRaw, 0, 180, NaN) : null;
    const result = await enqueue(() => runMove(angle, speed, from));
    sendJson(res, 200, {
      ok: true,
      ...result,
      speed,
      message: moveMessage(result, speed),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendJson(res, 502, { ok: false, message });
  }
  return true;
}
