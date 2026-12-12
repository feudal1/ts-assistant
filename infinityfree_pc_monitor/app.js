/**
 * 电脑监控直连页（与 src/pcMonitorApi.ts / PcMonitorPage.tsx 同链路）
 */
(function () {
  const API_BASE = "https://h5.saygift.cc";
  const SERIAL_NUMBER = "0q5p9dIu24127BwjHwlB";
  const DEVICE_MAC = "345A602F0BD9";
  const LOGS_API = "api.php";
  const COMPUTER_NAME_KEY = "pcMonitor.computerName";
  const ARM_TIMEOUT_MS = 5000;
  const DEVICE_REFRESH_MS = 30000;

  const $ = (id) => document.getElementById(id);
  const subtitle = $("subtitle");
  const deviceError = $("deviceError");
  const devType = $("devType");
  const devMac = $("devMac");
  const devBuy = $("devBuy");
  const devCreated = $("devCreated");
  const powerBtn = $("powerBtn");
  const powerLabel = $("powerLabel");
  const hint = $("hint");
  const logList = $("logList");
  const logsEmpty = $("logsEmpty");
  const computerNameInput = $("computerName");

  let phase = "idle";
  let armTimer = null;
  let computerName = "";

  function formatMac(mac) {
    if (!mac) return "—";
    return String(mac).replace(/(..)(?=.)/g, "$1-");
  }

  function formatLogTime(t) {
    const ms = Date.parse(t);
    if (Number.isFinite(ms)) {
      return new Date(ms).toLocaleString("zh-CN", { hour12: false });
    }
    return t;
  }

  function hintTime() {
    return new Date().toLocaleTimeString("zh-CN", { hour12: false });
  }

  function readSavedComputerName() {
    try {
      return (localStorage.getItem(COMPUTER_NAME_KEY) || "").trim();
    } catch {
      return "";
    }
  }

  function ensureComputerName() {
    let saved = readSavedComputerName();
    if (!saved) {
      saved = "网页端-" + Math.random().toString(16).slice(2, 6);
      try {
        localStorage.setItem(COMPUTER_NAME_KEY, saved);
      } catch {
        /* ignore */
      }
    }
    computerName = saved;
    if (computerNameInput) computerNameInput.value = saved;
  }

  async function saygiftRequest(path, init, timeoutMs) {
    const ms = timeoutMs || 65000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const res = await fetch(API_BASE + path, {
        ...init,
        headers: { "Content-Type": "application/json", ...((init && init.headers) || {}) },
        signal: controller.signal,
      });
      if (res.status === 504) {
        throw new Error("云端网关超时（开机盒子可能离线），请稍后重试");
      }
      const json = await res.json().catch(() => null);
      if (json == null) throw new Error("响应异常（HTTP " + res.status + "）");
      return json;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("请求超时，请检查网络后重试");
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchDevice() {
    const json = await saygiftRequest(
      "/api/dvsn/findBySerialNumber?serialNumber=" + encodeURIComponent(SERIAL_NUMBER),
      { method: "GET" },
    );
    if (json.flag === false || !json.data) {
      throw new Error(json.errMessage || "设备信息查询失败");
    }
    return json.data;
  }

  async function powerOn() {
    const json = await saygiftRequest("/api/dvsn/excuteMac", {
      method: "POST",
      body: new URLSearchParams({
        serialNumber: SERIAL_NUMBER,
        mac: DEVICE_MAC,
      }).toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    if (json.flag !== false && json.data && json.data.errMessage !== "error") {
      return;
    }
    throw new Error((json.data && json.data.errMessage) || json.errMessage || "指令被拒绝");
  }

  function parseLogs(json) {
    return Array.isArray(json && json.logs) ? json.logs : [];
  }

  async function fetchLogs() {
    const res = await fetch(LOGS_API, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return parseLogs(await res.json());
  }

  async function appendLog(entry) {
    const res = await fetch(LOGS_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return parseLogs(await res.json());
  }

  async function clearLogs() {
    const res = await fetch(LOGS_API, { method: "DELETE" });
    if (!res.ok) throw new Error("HTTP " + res.status);
  }

  function renderLogs(logs) {
    if (!logList) return;
    logList.innerHTML = "";
    if (!logs.length) {
      if (logsEmpty) logsEmpty.hidden = false;
      return;
    }
    if (logsEmpty) logsEmpty.hidden = true;
    logs.forEach((entry, i) => {
      const li = document.createElement("li");
      const msg = document.createElement("span");
      msg.className = "pcm-log-msg";
      msg.textContent = entry.msg || "";
      if (entry.computer) {
        const pc = document.createElement("span");
        pc.className = "pcm-log-pc";
        pc.textContent = entry.computer;
        msg.appendChild(pc);
      }
      const time = document.createElement("span");
      time.className = "pcm-log-time" + (entry.ok ? "" : " pcm-log-time--fail");
      time.textContent = (entry.ok ? "成功 " : "失败 ") + formatLogTime(entry.t || "");
      li.appendChild(msg);
      li.appendChild(time);
      logList.appendChild(li);
    });
  }

  function setPhase(next) {
    phase = next;
    if (!powerBtn || !powerLabel) return;
    powerBtn.classList.remove("pcm-power-btn--armed", "pcm-power-btn--busy");
    if (phase === "armed") powerBtn.classList.add("pcm-power-btn--armed");
    if (phase === "busy") powerBtn.classList.add("pcm-power-btn--busy");
    powerLabel.textContent = phase === "busy" ? "下发中" : phase === "armed" ? "确认开机？" : "开机";
  }

  function setHint(text, kind) {
    if (!hint) return;
    hint.textContent = text;
    hint.classList.remove("pcm-hint--ok", "pcm-hint--err");
    if (kind === "ok") hint.classList.add("pcm-hint--ok");
    if (kind === "err") hint.classList.add("pcm-hint--err");
  }

  async function loadDevice() {
    try {
      const d = await fetchDevice();
      deviceError.hidden = true;
      if (subtitle && d.name) subtitle.textContent = d.name + " · 远程开机与状态监控（直连）";
      devType.textContent = d.type || "—";
      devMac.textContent = formatMac(d.mac);
      devBuy.textContent = d.buyTime || "—";
      devCreated.textContent = d.createdTime || "—";
    } catch (err) {
      deviceError.hidden = false;
      deviceError.textContent = "设备信息获取失败：" + (err && err.message ? err.message : String(err));
    }
  }

  async function refreshLogs() {
    try {
      renderLogs(await fetchLogs());
    } catch {
      renderLogs([]);
    }
  }

  async function recordPowerResult(ok, msg) {
    try {
      renderLogs(
        await appendLog({
          ok,
          msg,
          computer: computerName || "未知电脑",
        }),
      );
    } catch {
      /* 开机结果已发生，记录失败不阻塞 */
    }
  }

  function disarm() {
    if (armTimer != null) {
      clearTimeout(armTimer);
      armTimer = null;
    }
    if (phase === "armed") setPhase("idle");
  }

  async function onPowerClick() {
    if (phase === "busy") return;
    if (phase === "idle") {
      setPhase("armed");
      setHint("再点一次立即开机，5 秒无操作自动取消", "");
      armTimer = setTimeout(() => {
        armTimer = null;
        setPhase("idle");
        setHint("已取消（超时未确认）", "");
      }, ARM_TIMEOUT_MS);
      return;
    }
    disarm();
    setPhase("busy");
    setHint(hintTime() + " 指令发送中，一般 10 秒内返回…", "");
    try {
      await powerOn();
      await recordPowerResult(true, "远程开机");
      setHint("指令已下发，电脑正在启动（约 1 分钟）· " + hintTime(), "ok");
      setTimeout(loadDevice, 3000);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      await recordPowerResult(false, "远程开机：" + msg);
      setHint("开机失败：" + msg, "err");
    } finally {
      setPhase("idle");
    }
  }

  if (computerNameInput) {
    computerNameInput.addEventListener("input", (e) => {
      computerName = e.target.value.trim();
      try {
        localStorage.setItem(COMPUTER_NAME_KEY, computerName);
      } catch {
        /* ignore */
      }
    });
  }
  $("refreshBtn")?.addEventListener("click", () => void loadDevice());
  powerBtn?.addEventListener("click", () => void onPowerClick());
  $("clearLogsBtn")?.addEventListener("click", () => {
    void (async () => {
      try {
        await clearLogs();
      } catch {
        /* ignore */
      }
      await refreshLogs();
    })();
  });

  ensureComputerName();
  void loadDevice();
  void refreshLogs();
  setInterval(() => {
    void loadDevice();
    void refreshLogs();
  }, DEVICE_REFRESH_MS);
})();