# 简易机器人 WiFi 服务：连上家里 WiFi 后开 HTTP，电脑按 IP 拉图/控舵机。
# wifi.json: {"ssid":"...","password":"...","port":8080}
# 可选固定 IP: "static":{"ip":"192.168.1.50","mask":"255.255.255.0","gw":"192.168.1.1","dns":"192.168.1.1"}
import json
import socket
import time
from machine import PWM, Pin, SoftI2C

try:
    import _thread
except ImportError:
    _thread = None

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
STATE_FILE = "robot_state.json"
STATUS_FILE = "wifi_status.json"
STREAM_ACTIVE = False


def load_wifi():
    global PORT, SSID, PASSWORD, STATIC
    try:
        raw = open("wifi.json").read()
        cfg = json.loads(raw)
        SSID = str(cfg.get("ssid") or "")
        PASSWORD = str(cfg.get("password") or "")
        PORT = int(cfg.get("port") or 8080)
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


def connect_wifi(load_err=""):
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
    wlan.active(True)
    time.sleep(0.4)
    # 电池供不起默认 20dBm 的发射尖峰：屏显示 WiFi OK 但电脑 ARP 都没有。
    # 降功率换稳定；旁边再并一颗 470μF～1000μF 到 5V-GND 更稳。
    try:
        wlan.config(txpower=8)
    except Exception as e:
        print("TXPOWER", e)
    try:
        wlan.config(pm=wlan.PM_NONE)
    except Exception:
        pass
    if STATIC and STATIC[0]:
        try:
            wlan.ifconfig(STATIC)
        except Exception as e:
            print("STATIC", e)
    if not wlan.isconnected():
        oled_show_lines("WiFi...", SSID[:16])
        wlan.connect(SSID, PASSWORD)
        t0 = time.ticks_ms()
        while not wlan.isconnected():
            if time.ticks_diff(time.ticks_ms(), t0) > 25000:
                oled_show_lines("WiFi fail", SSID[:16])
                save_status("", "connect-timeout")
                return ""
            time.sleep(0.3)
    # 有的固件要连上后再设一次静态地址才稳
    if STATIC and STATIC[0]:
        try:
            wlan.ifconfig(STATIC)
        except Exception:
            pass
    ip = wlan.ifconfig()[0]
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


def capture_jpeg(preview=False):
    try:
        from camera import Camera, FrameSize, PixelFormat
    except ImportError:
        return None
    small = getattr(FrameSize, "QVGA", None)
    big = getattr(FrameSize, "SVGA", None) or getattr(FrameSize, "VGA", None) or small
    fs = small if preview else big
    for p in CAM_PRESETS:
        cam = None
        try:
            cam = Camera(
                data_pins=p["d"],
                vsync_pin=p["vs"],
                href_pin=p["hr"],
                pclk_pin=p["pc"],
                xclk_pin=p["xc"],
                sda_pin=p["sd"],
                scl_pin=p["sc"],
                powerdown_pin=-1,
                reset_pin=-1,
            )
            try:
                cam.reconfigure(frame_size=fs, pixel_format=PixelFormat.JPEG)
            except Exception:
                pass
            good = 0
            for _ in range(10):
                img = cam.capture()
                if img and len(img) > 200:
                    good += 1
                    if good >= 3:
                        data = bytes(img)
                        _release(cam)
                        return data
                time.sleep(0.25)
        except Exception:
            pass
        if cam is not None:
            _release(cam)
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
    if data is None:
        data = b""
    hdr = (
        "HTTP/1.0 %s\r\nContent-Type: %s\r\nContent-Length: %d\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n"
        % (status, content_type, len(data))
    )
    conn.send(hdr.encode("utf-8"))
    if data:
        mv = memoryview(data)
        i = 0
        while i < len(mv):
            conn.send(mv[i : i + 1024])
            i += 1024


def send_json(conn, obj, code="200 OK"):
    raw = json.dumps(obj)
    send_bytes(conn, code, "application/json", raw.encode("utf-8"))


def stream_camera(conn):
    global STREAM_ACTIVE
    if STREAM_ACTIVE:
        send_json(conn, {"ok": False, "message": "camera busy"}, "503 Service Unavailable")
        return
    STREAM_ACTIVE = True
    cam = None
    try:
        from camera import Camera, FrameSize, PixelFormat

        fs = getattr(FrameSize, "QVGA", None)
        preset = CAM_PRESETS[0]
        cam = Camera(
            data_pins=preset["d"],
            vsync_pin=preset["vs"],
            href_pin=preset["hr"],
            pclk_pin=preset["pc"],
            xclk_pin=preset["xc"],
            sda_pin=preset["sd"],
            scl_pin=preset["sc"],
            powerdown_pin=-1,
            reset_pin=-1,
        )
        cam.reconfigure(frame_size=fs, pixel_format=PixelFormat.JPEG)
        conn.settimeout(5)
        conn.send(
            b"HTTP/1.0 200 OK\r\n"
            b"Content-Type: multipart/x-mixed-replace; boundary=frame\r\n"
            b"Cache-Control: no-store\r\n"
            b"Access-Control-Allow-Origin: *\r\n"
            b"Connection: close\r\n\r\n"
        )
        good = 0
        while True:
            img = cam.capture()
            if not img or len(img) < 200:
                time.sleep(0.05)
                continue
            good += 1
            if good <= 2:
                continue
            data = bytes(img)
            head = b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
            head += str(len(data)).encode() + b"\r\n\r\n"
            conn.send(head)
            view = memoryview(data)
            offset = 0
            while offset < len(view):
                end = min(offset + 1024, len(view))
                conn.send(view[offset:end])
                offset = end
            conn.send(b"\r\n")
    except Exception as e:
        print("STREAM", e)
    finally:
        if cam is not None:
            _release(cam)
        STREAM_ACTIVE = False


def handle(conn, ip):
    raw = b""
    try:
        conn.settimeout(3)
        while True:
            chunk = conn.recv(1024)
            if not chunk:
                break
            raw += chunk
            if b"\r\n\r\n" in raw:
                # 若有 Content-Length，补齐 body
                head = raw.split(b"\r\n\r\n", 1)[0]
                cl = 0
                for h in head.split(b"\r\n"):
                    if h.lower().startswith(b"content-length:"):
                        try:
                            cl = int(h.split(b":", 1)[1].strip())
                        except Exception:
                            cl = 0
                body = raw.split(b"\r\n\r\n", 1)[1] if b"\r\n\r\n" in raw else b""
                while len(body) < cl:
                    more = conn.recv(1024)
                    if not more:
                        break
                    body += more
                    raw = head + b"\r\n\r\n" + body
                break
            if len(raw) > 8192:
                break
    except Exception:
        pass
    if not raw:
        conn.close()
        return
    method, path, q, body = parse_req(raw)
    if path == "/status" or path == "/":
        send_json(conn, {"ok": True, "ip": ip, "port": PORT, "angle": read_angle(), "ssid": SSID})
    elif path == "/snap":
        if STREAM_ACTIVE:
            send_json(conn, {"ok": False, "message": "camera busy; stop stream first"}, "503 Service Unavailable")
            conn.close()
            return
        preview = q.get("preview") in ("1", "true", "True")
        img = capture_jpeg(preview)
        if not img:
            send_json(conn, {"ok": False, "message": "capture failed"}, "500 Internal Server Error")
        else:
            send_bytes(conn, "200 OK", "image/jpeg", img)
    elif path == "/stream":
        stream_camera(conn)
        try:
            conn.close()
        except Exception:
            pass
        return
    elif path == "/move":
        try:
            payload = json.loads(body.decode("utf-8")) if body else {}
        except Exception:
            payload = {}
        angle = int(q.get("angle") or payload.get("angle") or 90)
        speed = int(q.get("speed") or payload.get("speed") or 90)
        fr = payload.get("from")
        done = servo_sweep(angle, speed, fr)
        send_json(conn, {"ok": True, "angle": done})
    elif path == "/show":
        try:
            payload = json.loads(body.decode("utf-8")) if body else {}
        except Exception:
            payload = {}
        hexdata = str(q.get("hex") or payload.get("hex") or "")
        ok = bool(hexdata) and oled_show_hex(hexdata)
        send_json(conn, {"ok": ok})
    else:
        send_json(conn, {"ok": False, "message": "not found"}, "404 Not Found")
    try:
        conn.close()
    except Exception:
        pass


def serve(ip):
    addr = socket.getaddrinfo("0.0.0.0", PORT)[0][-1]
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(addr)
    s.listen(2)
    print("HTTP", ip, PORT)
    while True:
        try:
            conn, _ = s.accept()
            if _thread is None:
                handle(conn, ip)
            else:
                _thread.start_new_thread(handle, (conn, ip))
        except Exception as e:
            print("ERR", e)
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
