# 简易机器人 WiFi 服务：连上家里 WiFi 后开 HTTP，电脑按 IP 拉图/控舵机。
# wifi.json: {"ssid":"...","password":"...","port":8080}
# 可选固定 IP: "static":{"ip":"192.168.1.50","mask":"255.255.255.0","gw":"192.168.1.1","dns":"192.168.1.1"}
# 可选省电（默认全开）: "sleep_camera":true "sleep_pm":true "wdt":true
#   /sleep 休眠（关 OLED + 释放摄像头 + WiFi modem sleep，HTTP 服务保活），
#   /wake 唤醒。game-buddy 在游戏启动/退出时自动调（充电宝省电）。
import json
import socket
import time
import uselect
from machine import PWM, Pin, SoftI2C

try:
    import framebuf
except ImportError:
    framebuf = None


def get_network():
    """别在文件头 import：拔 USB/电池欠压时过早加载容易 ImportError，屏上就变成 No network。"""
    last = "import fail"
    for _ in range(5):
        try:
            import network as net

            return net, ""
        except Exception as e:
            last = str(e)[:16] or type(e).__name__
            time.sleep(0.6)
    return None, last

CAM_PRESETS = [
    {"name": "freenove", "d": [11, 9, 8, 10, 12, 18, 17, 16], "vs": 6, "hr": 7, "pc": 13, "xc": 15, "sd": 4, "sc": 5},
    {"name": "xiao", "d": [15, 17, 18, 16, 14, 12, 11, 48], "vs": 38, "hr": 47, "pc": 13, "xc": 10, "sd": 40, "sc": 39},
]

PORT = 8080
SSID = ""
PASSWORD = ""
STATIC = None
TXPOWER = 13
SLEEP_CAMERA = True  # 休眠时释放摄像头（v0.6.2 deinit/reinit 理论上可能 wedge，WDT 兜底自愈；"sleep_camera":false 只关屏）
SLEEP_PM = True  # 休眠时开 modem sleep（闲时关射频省电，来包 beacon 醒）
WDT_ON = True  # 主循环看门狗：摄像头/驱动卡死 15s 自动复位，不用拔电
STATE_FILE = "robot_state.json"
STATUS_FILE = "wifi_status.json"
STREAM_ACTIVE = False
CAMERA = None
CAMERA_SIZE = None
SERVER_SOCK = None
ASLEEP = False
WLAN = None
CUR_IP = ""
WDT = None


def feed_wdt():
    if WDT is not None:
        try:
            WDT.feed()
        except Exception:
            pass


def load_wifi():
    global PORT, SSID, PASSWORD, STATIC, TXPOWER, SLEEP_CAMERA, SLEEP_PM, WDT_ON
    try:
        raw = open("wifi.json").read()
        cfg = json.loads(raw)
        SSID = str(cfg.get("ssid") or "")
        PASSWORD = str(cfg.get("password") or "")
        PORT = int(cfg.get("port") or 8080)
        # 发射功率 dBm：默认 13（8 是给电池欠压准备的最低档，链路差时太容易丢包；
        # 20 只有 USB 供电或电池并联大电容时才顶得住）。wifi.json 可覆盖。
        try:
            TXPOWER = int(cfg.get("txpower") or 13)
        except Exception:
            TXPOWER = 13
        if TXPOWER < 2:
            TXPOWER = 2
        if TXPOWER > 20:
            TXPOWER = 20
        SLEEP_CAMERA = cfg.get("sleep_camera") is not False
        SLEEP_PM = cfg.get("sleep_pm") is not False
        WDT_ON = cfg.get("wdt") is not False
        st = cfg.get("static")
        if isinstance(st, dict) and st.get("ip"):
            STATIC = (
                str(st.get("ip") or ""),
                str(st.get("mask") or "255.255.255.0"),
                str(st.get("gw") or ""),
                str(st.get("dns") or st.get("gw") or ""),
            )
        else:
            STATIC = None
        return ""
    except OSError:
        SSID = ""
        return "no file"
    except Exception as e:
        SSID = ""
        return str(e)[:16]


def save_status(ip, note=""):
    try:
        f = open(STATUS_FILE, "w")
        f.write(json.dumps({"ip": ip, "port": PORT, "note": note, "ssid": SSID}))
        f.close()
    except Exception:
        pass


def read_angle():
    try:
        return int(json.loads(open(STATE_FILE).read()).get("a", 90))
    except Exception:
        return 90


def save_angle(a):
    shown = int(a + 0.5)
    if shown < 0:
        shown = 0
    if shown > 180:
        shown = 180
    try:
        f = open(STATE_FILE, "w")
        f.write(json.dumps({"a": shown}))
        f.close()
    except Exception:
        pass
    return shown


def oled_show_lines(line1, line2=""):
    if framebuf is None:
        return
    try:
        i2c = SoftI2C(sda=Pin(1), scl=Pin(21), freq=100000)

        def cmd(c):
            i2c.writeto(0x3C, bytes((0x80, c)))

        H, W = 32, 128
        for c in (
            0xAE, 0xD5, 0x80, 0xA8, H - 1, 0xD3, 0x00, 0x40, 0x8D, 0x14,
            0x20, 0x00, 0xA1, 0xC8, 0xDA, 0x02, 0x81, 0xCF, 0xD9, 0xF1,
            0xDB, 0x40, 0xA4, 0xA6, 0xAF,
        ):
            cmd(c)
        buf = bytearray(W * H // 8)
        fb = framebuf.FrameBuffer(buf, W, H, framebuf.MONO_VLSB)
        fb.fill(0)
        fb.text(str(line1)[:16], 0, 0, 1)
        if line2:
            fb.text(str(line2)[:16], 0, 16, 1)
        cmd(0x21)
        cmd(0)
        cmd(W - 1)
        cmd(0x22)
        cmd(0)
        cmd(H // 8 - 1)
        i = 0
        while i < len(buf):
            i2c.writeto(0x3C, b"\x40" + buf[i : i + 16])
            i += 16
    except Exception:
        pass


def oled_show_hex(hexdata):
    try:
        try:
            import binascii

            data = binascii.unhexlify(hexdata)
        except Exception:
            data = bytes.fromhex(hexdata)
        i2c = SoftI2C(sda=Pin(1), scl=Pin(21), freq=100000)

        def cmd(c):
            i2c.writeto(0x3C, bytes((0x80, c)))

        H, W = 32, 128
        for c in (
            0xAE, 0xD5, 0x80, 0xA8, H - 1, 0xD3, 0x00, 0x40, 0x8D, 0x14,
            0x20, 0x00, 0xA1, 0xC8, 0xDA, 0x02, 0x81, 0xCF, 0xD9, 0xF1,
            0xDB, 0x40, 0xA4, 0xA6, 0xAF,
        ):
            cmd(c)
        cmd(0x21)
        cmd(0)
        cmd(W - 1)
        cmd(0x22)
        cmd(0)
        cmd(H // 8 - 1)
        i = 0
        while i < len(data):
            i2c.writeto(0x3C, b"\x40" + data[i : i + 16])
            i += 16
        return True
    except Exception:
        return False


def oled_sleep():
    """熄屏省电：显示关 + charge pump 关。唤醒走 oled_show_lines（自带完整初始化）。"""
    if framebuf is None:
        return
    try:
        i2c = SoftI2C(sda=Pin(1), scl=Pin(21), freq=100000)

        def cmd(c):
            i2c.writeto(0x3C, bytes((0x80, c)))

        cmd(0xAE)  # display off
        cmd(0x8D)
        cmd(0x10)  # charge pump off
    except Exception:
        pass


def set_pm(on):
    """休眠开 modem sleep（省射频电），唤醒关掉保持链路低延迟。"""
    if WLAN is None:
        return
    name = "PM_PERFORMANCE" if on else "PM_NONE"
    val = getattr(WLAN, name, None)
    if val is None:
        try:
            import network as net

            val = getattr(net, name, None)
        except Exception:
            val = None
    if val is None:
        return
    try:
        WLAN.config(pm=val)
    except Exception as e:
        print("PM", e)


def board_sleep():
    """休眠：熄屏 + 释放摄像头 + WiFi modem sleep。HTTP 服务保活，/wake 随叫随醒。"""
    global ASLEEP, CAMERA, CAMERA_SIZE
    if ASLEEP:
        return True, "already"
    if STREAM_ACTIVE:
        return False, "streaming"
    if SLEEP_CAMERA and CAMERA is not None:
        try:
            CAMERA.free_buffer()
        except Exception:
            pass
        _release(CAMERA)  # v0.6.2 只有 deinit；万一卡死有 WDT 15s 复位兜底
        CAMERA = None
        CAMERA_SIZE = None
    oled_sleep()
    if SLEEP_PM:
        set_pm(True)
    ASLEEP = True
    return True, "ok"


def board_wake():
    """唤醒：屏幕亮回 IP，WiFi 回低延迟；摄像头不立刻初始化，下次 /snap 现建（相机驱动别碰 deinit 后的时序）。"""
    global ASLEEP
    if not ASLEEP:
        return True, "already"
    ASLEEP = False
    set_pm(False)
    oled_show_lines("Wake", CUR_IP or "ready")
    return True, "ok"


def connect_wifi(load_err=""):
    global WLAN
    if not SSID:
        oled_show_lines("No SSID", load_err or "check json")
        save_status("", "no-ssid")
        return ""
    net, net_err = get_network()
    if net is None:
        oled_show_lines("No network", net_err or "module")
        save_status("", "no-network")
        return ""
    wlan = net.WLAN(net.STA_IF)
    WLAN = wlan  # 存全局：休眠/唤醒要现场切 modem sleep
    wlan.active(True)
    time.sleep(0.5)
    # 先断开再连。软复位后残留关联 / 先写静态 IP 再 connect，容易 connect-timeout。
    try:
        wlan.disconnect()
    except Exception:
        pass
    time.sleep(0.4)
    try:
        wlan.config(txpower=TXPOWER)
    except Exception as e:
        print("TXPOWER", e)
    try:
        wlan.config(pm=wlan.PM_NONE)
    except Exception:
        pass
    oled_show_lines("WiFi...", SSID[:16])
    last_note = "connect-timeout"
    for attempt in range(3):
        if wlan.isconnected():
            break
        try:
            # 先 DHCP 连上，连上后再套静态 IP（先 ifconfig 静态再 connect 在本板不稳定）
            wlan.connect(SSID, PASSWORD)
        except Exception as e:
            print("WIFI CONNECT", attempt, e)
            last_note = "connect-err"
            time.sleep(1)
            continue
        t0 = time.ticks_ms()
        while not wlan.isconnected():
            if time.ticks_diff(time.ticks_ms(), t0) > 20000:
                try:
                    wlan.disconnect()
                except Exception:
                    pass
                last_note = "connect-timeout"
                print("WIFI TIMEOUT", attempt, wlan.status())
                time.sleep(0.5)
                break
            time.sleep(0.3)
    if not wlan.isconnected():
        oled_show_lines("WiFi fail", SSID[:16])
        save_status("", last_note)
        return ""
    if STATIC and STATIC[0]:
        try:
            wlan.ifconfig(STATIC)
            time.sleep(0.2)
        except Exception as e:
            print("STATIC", e)
    ip = wlan.ifconfig()[0]
    if not ip or ip == "0.0.0.0":
        oled_show_lines("WiFi fail", "no ip")
        save_status("", "no-ip")
        return ""
    save_status(ip, "ok")
    oled_show_lines("WiFi OK", ip)
    return ip


def pulse_us(a):
    if a < 0:
        a = 0
    if a > 180:
        a = 180
    return 1000.0 + float(a) * 1000.0 / 180.0


def servo_sweep(target, spd, start=None):
    cur = float(read_angle() if start is None else start)
    if cur < 0:
        cur = 0
    if cur > 180:
        cur = 180
    target = float(target)
    if target < 0:
        target = 0
    if target > 180:
        target = 180
    spd = float(spd)
    if spd < 1:
        spd = 1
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

    span = abs(target - cur)
    if span < 0.2:
        go(target)
        return save_angle(target)
    direction = 1 if target > cur else -1
    duration_ms = int(span / spd * 1000)
    if duration_ms < 20:
        duration_ms = 20
    t0 = time.ticks_ms()
    origin = cur
    while True:
        feed_wdt()  # 慢速转头最长 46s，别让看门狗把转一半的板子复位了
        now = time.ticks_ms()
        elapsed = time.ticks_diff(now, t0)
        if elapsed >= duration_ms:
            break
        pos = origin + direction * span * (float(elapsed) / float(duration_ms))
        go(pos)
        time.sleep(0.02)
    go(target)
    try:
        pwm.deinit()
    except Exception:
        pass
    return save_angle(target)


def _release(cam):
    for m in ("deinit", "close"):
        fn = getattr(cam, m, None)
        if fn is not None:
            try:
                fn()
            except Exception:
                pass


def get_camera(preview=True):
    global CAMERA, CAMERA_SIZE
    from camera import Camera, FrameSize, PixelFormat

    try:
        from camera import GrabMode
    except ImportError:
        GrabMode = None

    # 构造时就要 JPEG + QVGA。默认 RGB565/QQVGA 会先踩 FB-SIZE:0!=38400，
    # 再 reconfigure 往往已经 FB-OVF，后续帧全空。
    # S3 + OV2640：fb_count=2；xclk 10MHz 降低帧率，缓解 FB-OVF。
    small = getattr(FrameSize, "QVGA", None)
    big = getattr(FrameSize, "SVGA", None) or getattr(FrameSize, "VGA", None) or small
    fs = small if preview else big
    if CAMERA is None:
        p = CAM_PRESETS[0]
        kwargs = {
            "data_pins": p["d"],
            "vsync_pin": p["vs"],
            "href_pin": p["hr"],
            "pclk_pin": p["pc"],
            "xclk_pin": p["xc"],
            "sda_pin": p["sd"],
            "scl_pin": p["sc"],
            "powerdown_pin": -1,
            "reset_pin": -1,
            "pixel_format": PixelFormat.JPEG,
            "frame_size": fs,
            "fb_count": 2,
            "xclk_freq": 10000000,
            "jpeg_quality": 12,
        }
        if GrabMode is not None:
            kwargs["grab_mode"] = GrabMode.WHEN_EMPTY
        CAMERA = Camera(**kwargs)
        CAMERA_SIZE = fs
    elif CAMERA_SIZE != fs:
        CAMERA.reconfigure(frame_size=fs, pixel_format=PixelFormat.JPEG, fb_count=2)
        CAMERA_SIZE = fs
    return CAMERA


def capture_jpeg(preview=False):
    cam = get_camera(preview)
    good = 0
    started = time.ticks_ms()
    for _ in range(12):
        feed_wdt()  # 摄像头坏时单次 capture 能到 4s，循环里喂狗防误复位
        img = cam.capture()
        if img and len(img) > 200:
            good += 1
            data = bytes(img)
            cam.free_buffer()
            if good >= 3:
                return data
        time.sleep(0.08)
        # 摄像头坏了（FB-OVF）时单次 capture 要 4 秒，12 次会把单任务的板子
        # 卡住近 1 分钟。总预算 9 秒，快速失败返回 None 让 /snap 回 500。
        if time.ticks_diff(time.ticks_ms(), started) > 9000:
            break
    return None


def parse_req(raw):
    try:
        text = raw.decode("utf-8")
    except Exception:
        text = str(raw)
    line = text.split("\r\n", 1)[0]
    parts = line.split(" ")
    method = parts[0] if parts else "GET"
    path = parts[1] if len(parts) > 1 else "/"
    q = {}
    if "?" in path:
        path, qs = path.split("?", 1)
        for pair in qs.split("&"):
            if "=" in pair:
                k, v = pair.split("=", 1)
                q[k] = v
            elif pair:
                q[pair] = "1"
    body = b""
    if "\r\n\r\n" in text:
        head, rest = text.split("\r\n\r\n", 1)
        cl = 0
        for h in head.split("\r\n"):
            if h.lower().startswith("content-length:"):
                try:
                    cl = int(h.split(":", 1)[1].strip())
                except Exception:
                    cl = 0
        body = rest.encode("utf-8") if isinstance(rest, str) else rest
        # 上面 rest 已是 str；重新从 raw 取更稳
        idx = raw.find(b"\r\n\r\n")
        if idx >= 0:
            body = raw[idx + 4 :]
            while len(body) < cl:
                # 调用方应继续读；这里只处理已有缓冲
                break
    return method, path, q, body


def send_bytes(conn, status, content_type, data):
    data = data or b""
    header = (
        "HTTP/1.0 %s\r\nContent-Type: %s\r\nContent-Length: %d\r\n"
        "Connection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n"
        % (status, content_type, len(data))
    )
    conn.sendall(header.encode() + data)


def send_json(conn, obj, code="200 OK"):
    send_bytes(conn, code, "application/json", json.dumps(obj).encode())


def stream_send(conn, data):
    # 分块发送并盯进度。对端掉线后 send 要么阻塞到超时（单任务下等于冻结整块板子），
    # 要么一直"成功"写进系统缓冲；1 秒发送超时 + 1.5 秒总预算 + 零进度检测，
    # 任何一种都立刻抛错结束推流。
    view = memoryview(data)
    offset = 0
    started = time.ticks_ms()
    while offset < len(view):
        n = conn.send(view[offset : offset + 1024])
        if not n:
            raise RuntimeError("peer stalled")
        offset += n
        if time.ticks_diff(time.ticks_ms(), started) > 1500:
            raise RuntimeError("send too slow")


def drain_pending(ip):
    # 推流期间用非阻塞 accept 把排队的控制请求顺手处理掉：
    # /move /show /status 都很短；/move 转头期间画面会停几帧，转完恢复；
    # /stream 会被 STREAM_ACTIVE 挡成 503。
    server = SERVER_SOCK
    if server is None:
        return
    server.settimeout(0)
    while True:
        try:
            pending, _ = server.accept()
        except OSError:
            return
        try:
            handle(pending, ip, timeout=1)
        except Exception as error:
            print("INLINE", error)
        finally:
            try:
                pending.close()
            except Exception:
                pass


def stream_camera(conn, ip):
    # MJPEG 推流循环，跑在主线程（camera 驱动只能在主线程 + 软复位干净状态下用，
    # 进 _thread 会把整块板子带死）。控制请求靠帧间隙 drain_pending 处理。
    try:
        cam = get_camera(True)
        # Warm up and validate JPEG before committing the multipart response.
        image = capture_jpeg(True)
        if not image:
            send_json(conn, {"ok": False, "message": "camera returned no JPEG frames"}, "500 Internal Server Error")
            return
        conn.settimeout(1)
        stream_send(
            conn,
            b"HTTP/1.0 200 OK\r\n"
            b"Content-Type: multipart/x-mixed-replace; boundary=frame\r\n"
            b"Cache-Control: no-store\r\n"
            b"Access-Control-Allow-Origin: *\r\n"
            b"Connection: close\r\n\r\n",
        )
        while True:
            feed_wdt()
            header = b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(image)).encode() + b"\r\n\r\n"
            stream_send(conn, header)
            stream_send(conn, image)
            stream_send(conn, b"\r\n")
            drain_pending(ip)
            time.sleep(0.02)
            frame = cam.capture()
            image = bytes(frame) if frame and len(frame) > 200 else None
            cam.free_buffer()
            if image is None:
                time.sleep(0.05)
                frame = cam.capture()
                image = bytes(frame) if frame and len(frame) > 200 else None
                cam.free_buffer()
                if image is None:
                    raise RuntimeError("camera stopped returning frames")
    except Exception as error:
        print("STREAM", error)
    finally:
        # Keep the initialized sensor alive. v0.6.2 can wedge after camera deinit/reinit.
        if SERVER_SOCK is not None:
            try:
                SERVER_SOCK.settimeout(None)  # 恢复阻塞 accept，serve 主循环还要用
            except Exception:
                pass
        try:
            conn.close()
        except Exception:
            pass


def handle(conn, ip, timeout=3):
    # STREAM_ACTIVE 在 /stream 分支里有赋值，不声明 global 的话整个函数里
    # 它都是局部变量，/status /snap 一读就 UnboundLocalError（30ms 无回复断连）。
    global STREAM_ACTIVE
    raw = b""
    try:
        conn.settimeout(timeout)
        while b"\r\n\r\n" not in raw and len(raw) < 8192:
            chunk = conn.recv(1024)
            if not chunk:
                break
            raw += chunk
        if not raw:
            return
        head, body = raw.split(b"\r\n\r\n", 1)
        content_length = 0
        for line in head.split(b"\r\n"):
            if line.lower().startswith(b"content-length:"):
                content_length = int(line.split(b":", 1)[1].strip())
        while len(body) < content_length:
            chunk = conn.recv(min(1024, content_length - len(body)))
            if not chunk:
                break
            body += chunk
        method, path, query, _ = parse_req(head + b"\r\n\r\n" + body)
        if path == "/info":
            # 板端能力清单：外部按 IP 调 http://<ip>:8080/info
            endpoints = [
                {"method": "GET", "path": "/info", "summary": "本接口：列出板端全部可用 HTTP 接口"},
                {"method": "GET", "path": "/status", "summary": "状态：ip/angle/ssid/streaming"},
                {"method": "GET", "path": "/", "summary": "同 /status"},
                {"method": "GET", "path": "/stream", "summary": "MJPEG 视频流（推流中其它 /stream 503）"},
                {
                    "method": "GET",
                    "path": "/snap",
                    "query": {"preview": "1"},
                    "summary": "拍一张 JPEG；preview=1 为 QVGA",
                },
                {
                    "method": "POST",
                    "path": "/move",
                    "body": {"angle": "0~180", "speed": "1~360?", "from": "可选"},
                    "summary": "舵机转头（也可 GET ?angle=&speed=）",
                },
                {
                    "method": "POST",
                    "path": "/show",
                    "body": {"hex": "OLED 位图十六进制"},
                    "summary": "写屏（也可 GET ?hex=；休眠中会先自动唤醒）",
                },
                {
                    "method": "POST",
                    "path": "/sleep",
                    "summary": "休眠省电：熄屏+释放摄像头+WiFi modem sleep（推流中 503；/snap /stream 休眠中 503）",
                },
                {"method": "POST", "path": "/wake", "summary": "唤醒：屏幕亮回 IP，摄像头下次 /snap 现建"},
            ]
            send_json(
                conn,
                {
                    "ok": True,
                    "ip": ip,
                    "port": PORT,
                    "base": "http://%s:%d" % (ip, PORT),
                    "count": len(endpoints),
                    "endpoints": endpoints,
                },
            )
        elif path in ("/status", "/"):
            send_json(conn, {"ok": True, "ip": ip, "port": PORT, "angle": read_angle(), "ssid": SSID, "stream": True, "streaming": STREAM_ACTIVE, "asleep": ASLEEP})
        elif path == "/sleep":
            ok, note = board_sleep()
            send_json(conn, {"ok": ok, "state": "asleep" if ok else "awake", "message": note}, "200 OK" if ok else "503 Service Unavailable")
        elif path == "/wake":
            ok, note = board_wake()
            send_json(conn, {"ok": True, "state": "awake", "message": note})
        elif path == "/stream":
            if ASLEEP:
                send_json(conn, {"ok": False, "message": "sleeping; POST /wake first"}, "503 Service Unavailable")
            elif STREAM_ACTIVE:
                send_json(conn, {"ok": False, "message": "camera busy"}, "503 Service Unavailable")
            else:
                STREAM_ACTIVE = True
                try:
                    stream_camera(conn, ip)
                finally:
                    STREAM_ACTIVE = False
        elif path == "/snap":
            if ASLEEP:
                send_json(conn, {"ok": False, "message": "sleeping; POST /wake first"}, "503 Service Unavailable")
            elif STREAM_ACTIVE:
                send_json(conn, {"ok": False, "message": "camera busy; stop stream first"}, "503 Service Unavailable")
            else:
                image = capture_jpeg(query.get("preview") in ("1", "true", "True"))
                if image:
                    send_bytes(conn, "200 OK", "image/jpeg", image)
                else:
                    send_json(conn, {"ok": False, "message": "capture failed"}, "500 Internal Server Error")
        elif path == "/move":
            payload = json.loads(body.decode()) if body else {}
            angle = int(query.get("angle", payload.get("angle", 90)))
            speed = int(query.get("speed", payload.get("speed", 90)))
            done = servo_sweep(angle, speed, payload.get("from"))
            send_json(conn, {"ok": True, "angle": done})
        elif path == "/show":
            if ASLEEP:
                board_wake()  # 写屏是明确的人工操作，先把屏幕点亮
            payload = json.loads(body.decode()) if body else {}
            data = str(query.get("hex") or payload.get("hex") or "")
            send_json(conn, {"ok": bool(data) and oled_show_hex(data)})
        else:
            send_json(conn, {"ok": False, "message": "not found"}, "404 Not Found")
    except Exception as error:
        print("HTTP ERROR", error)
    finally:
        try:
            conn.close()
        except Exception:
            pass


def serve(ip):
    global SERVER_SOCK, CUR_IP, WDT
    addr = socket.getaddrinfo("0.0.0.0", PORT)[0][-1]
    server = socket.socket()
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind(addr)
    server.listen(4)
    server.settimeout(None)
    SERVER_SOCK = server
    CUR_IP = ip
    # 看门狗：主循环/推流/转头/拍照循环里都喂了狗。摄像头驱动一旦卡死（历史上
    # 出过 capture 拖死整板要 esptool 救的事故），15s 自动复位自愈，不用拔电。
    if WDT_ON:
        try:
            from machine import WDT as _WDT

            WDT = _WDT(timeout=15000)
        except Exception as e:
            print("WDT", e)
    print("HTTP", ip, PORT, "MJPEG single-task, cmds in frame gaps")
    poller = uselect.poll()
    poller.register(server, uselect.POLLIN)
    while True:
        try:
            # poll 带超时而不是阻塞 accept：休眠待机时每 2s 醒一次喂狗
            if not poller.poll(2000):
                feed_wdt()
                continue
            feed_wdt()
            conn, _ = server.accept()
            handle(conn, ip)
        except Exception as error:
            print("ERR", error)
            time.sleep(0.05)


def main():
    # 稍等再连 WiFi，减轻拔 USB 掉电后立刻射频拉电流导致启动失败
    time.sleep(2.5)
    load_err = load_wifi()
    ip = connect_wifi(load_err)
    if not ip:
        # 停在屏上错误，方便插回 USB 改 wifi.json；不要疯狂复位
        while True:
            time.sleep(30)
        return
    serve(ip)


main()
