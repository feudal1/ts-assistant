#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""幻尔/Lobot 总线舵机 HTTP 控制代理（树莓派侧，零依赖）。

- 走 USB HID（/dev/hidraw*，VID:PID = 0483:5750）直连总线舵机控制板；
- 只暴露移动 / 读取 / 卸载三条最小指令，不做自动步态，时序由调用方负责；
- 默认监听 0.0.0.0:8770，供 chat-proxy(/api/hexabot/*) 或浏览器直接访问。

用法：
    python3 pi_servo_agent.py                 # 正常连接控制板
    HEXABOT_MOCK=1 python3 pi_servo_agent.py  # 无硬件演练（内存模拟位置）
    HEXABOT_PORT=8770                         # 改端口

接口（全部返回 JSON）：
    GET  /info                         代理版本 / 控制板路径 / 是否 mock
    GET  /status?ids=1,2,3             电压 + 指定舵机位置（0..1000）
    POST /move   {"items":[{"id":1,"pos":500}], "ms":300}
    POST /scan   {"ids":[1,24]}        批量探测，返回能读到的 ID
    POST /unload {"ids":[1,2]}         卸载（松力），缺省 1..20
"""

import glob
import json
import os
import select
import sys
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock

try:
    from urllib.parse import urlparse, parse_qs
except ImportError:  # pragma: no cover
    from urlparse import urlparse, parse_qs

VERSION = "1.0.0"
PORT = int(os.environ.get("HEXABOT_PORT", "8770"))
HOST = os.environ.get("HEXABOT_BIND", "0.0.0.0")
MOCK = os.environ.get("HEXABOT_MOCK", "") in ("1", "true", "yes", "on")
VID_PID = "0003:00000483:00005750"  # HID_ID in /sys/class/hidraw/*/device/uevent
MAX_ITEMS = 24
MAX_IDS = 64

CMD_SERVO_MOVE = 0x03
CMD_GET_BATTERY_VOLTAGE = 0x0F
CMD_SERVO_STOP = 0x14
CMD_SERVO_POS_READ = 0x15

STARTED = time.time()
IO_LOCK = Lock()


class Board:
    """Hiwonder/Lobot LBSC 总线舵机控制板（USB HID）。"""

    def __init__(self, path=None):
        self.path = path or self._find_path()
        if not self.path:
            raise RuntimeError("没有找到幻尔总线舵机控制板（/dev/hidraw* 里没有 0483:5750）")
        self.fd = os.open(self.path, os.O_RDWR | os.O_NONBLOCK)
        self.known_ids = set()

    @staticmethod
    def _find_path():
        for uevent in sorted(glob.glob("/sys/class/hidraw/hidraw*/device/uevent")):
            try:
                with open(uevent, "r") as handle:
                    text = handle.read().upper()
            except OSError:
                continue
            if VID_PID.upper() in text:
                name = uevent.split("/")[4]
                return "/dev/" + name
        return None

    def close(self):
        try:
            os.close(self.fd)
        except OSError:
            pass

    def _send(self, cmd, data=None):
        data = data or []
        buf = bytes([0, 0x55, 0x55, len(data) + 2, cmd] + list(data))
        os.write(self.fd, buf)

    def _read_report(self, timeout_ms=80):
        ready, _, _ = select.select([self.fd], [], [], timeout_ms / 1000.0)
        if not ready:
            return None
        try:
            return os.read(self.fd, 64)
        except OSError:
            return None

    def _recv(self, cmd, tries=4, wait=0.04):
        for _ in range(tries):
            data = self._read_report(80)
            if data and len(data) >= 4 and data[0] == 0x55 and data[1] == 0x55 and data[3] == cmd:
                return list(data[4:4 + data[2]])
            time.sleep(wait)
        return None

    def battery(self):
        self._send(CMD_GET_BATTERY_VOLTAGE)
        data = self._recv(CMD_GET_BATTERY_VOLTAGE)
        if not data or len(data) < 2:
            return None
        return round((data[1] * 256 + data[0]) / 1000.0, 3)

    def pos_read(self, sid):
        self._send(CMD_SERVO_POS_READ, [1, sid])
        data = self._recv(CMD_SERVO_POS_READ, tries=3, wait=0.03)
        if data and len(data) >= 4 and data[1] == sid:
            position = data[3] * 256 + data[2]
            self.known_ids.add(sid)
            return position
        return None

    def move_multi(self, items, ms=300):
        data = [len(items), ms & 0xFF, (ms >> 8) & 0xFF]
        for sid, pos in items:
            data += [sid, pos & 0xFF, (pos >> 8) & 0xFF]
        self._send(CMD_SERVO_MOVE, data)

    def unload(self, sid):
        self._send(CMD_SERVO_STOP, [1, sid])


class MockBoard:
    def __init__(self):
        self.path = "mock"
        self.known_ids = set(range(1, 13))
        self.positions = dict((sid, 500) for sid in range(1, 13))

    def close(self):
        pass

    def battery(self):
        return 11.1

    def pos_read(self, sid):
        return self.positions.get(sid)

    def move_multi(self, items, ms=300):
        for sid, pos in items:
            self.positions[sid] = pos
            self.known_ids.add(sid)

    def unload(self, sid):
        pass


BOARD = None
BOARD_LOCK = Lock()


def get_board(reconnect=False):
    global BOARD
    with BOARD_LOCK:
        if BOARD is not None and not reconnect:
            return BOARD
        if BOARD is not None:
            BOARD.close()
            BOARD = None
        BOARD = MockBoard() if MOCK else Board()
        print("[hexabot] board ready: %s%s" % (BOARD.path, " (mock)" if MOCK else ""), flush=True)
        return BOARD


def clamp(value, low, high):
    return max(low, min(high, value))


def parse_ids(value, default=None):
    if value is None:
        return list(default or [])
    if isinstance(value, str):
        parts = [part.strip() for part in value.replace(" ", ",").split(",") if part.strip()]
        return [int(part) for part in parts]
    if isinstance(value, (list, tuple)):
        return [int(part) for part in value]
    raise ValueError("ids 必须是数组或逗号分隔的整数")


class Handler(BaseHTTPRequestHandler):
    server_version = "HexabotServo/" + VERSION
    protocol_version = "HTTP/1.1"
    # 空闲 keep-alive 连接 60 秒回收，客户端闪退不会在树莓派上堆线程
    timeout = 60

    def log_message(self, fmt, *args):
        sys.stderr.write("[hexabot] %s - %s\n" % (self.address_string(), fmt % args))

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _json(self, status, body):
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(raw)

    def _fail(self, error):
        """异常也要有回应：宁可回 500 JSON，也不要直接断连接（客户端只会看到 socket hang up）。"""
        traceback.print_exc()
        try:
            self._json(500, {"ok": False, "message": str(error)})
        except OSError:
            self.close_connection = True

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        if length > 64 * 1024:
            raise ValueError("请求体过大")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/info":
                board = get_board()
                self._json(200, {
                    "ok": True,
                    "agent": VERSION,
                    "board": board.path,
                    "mock": MOCK,
                    "pid": os.getpid(),
                    "uptimeSec": round(time.time() - STARTED, 1),
                    "host": os.uname()[1] if hasattr(os, "uname") else os.environ.get("COMPUTERNAME", ""),
                })
                return
            if parsed.path in ("/status", "/scan"):
                query = parse_qs(parsed.query)
                ids = parse_ids(query.get("ids", [""])[0], default=range(1, 21))
                ids = ids[:MAX_IDS]
                with IO_LOCK:
                    board = get_board()
                    voltage = board.battery()
                    servos = {}
                    for sid in ids:
                        if sid < 1 or sid > 253:
                            continue
                        position = board.pos_read(sid)
                        if position is not None:
                            servos[str(sid)] = position
                self._json(200, {
                    "ok": True,
                    "board": board.path,
                    "mock": MOCK,
                    "voltage": voltage,
                    "servos": servos,
                    "ids": ids,
                })
                return
            self._json(404, {"ok": False, "message": "未知接口"})
        except Exception as error:  # noqa: BLE001
            self._fail(error)

    def do_POST(self):
        parsed = urlparse(self.path)
        try:
            body = self._body()
            if parsed.path == "/ping":
                self._json(200, {"ok": True, "agent": VERSION, "mock": MOCK})
                return
            if parsed.path == "/move":
                raw_items = body.get("items") or []
                if not isinstance(raw_items, list) or not raw_items:
                    raise ValueError("items 不能为空")
                if len(raw_items) > MAX_ITEMS:
                    raise ValueError("一次最多 %d 路" % MAX_ITEMS)
                items = []
                for row in raw_items:
                    sid = int(row.get("id"))
                    pos = clamp(int(row.get("pos")), 0, 1000)
                    if sid < 1 or sid > 253:
                        raise ValueError("舵机 ID 必须在 1..253")
                    items.append((sid, pos))
                ms = clamp(int(body.get("ms", 300)), 20, 5000)
                with IO_LOCK:
                    board = get_board()
                    board.move_multi(items, ms)
                    for sid, _pos in items:
                        board.known_ids.add(sid)
                self._json(200, {"ok": True, "moved": [{"id": sid, "pos": pos} for sid, pos in items], "ms": ms})
                return
            if parsed.path == "/unload":
                ids = parse_ids(body.get("ids"), default=range(1, 21))
                ids = ids[:MAX_IDS]
                with IO_LOCK:
                    board = get_board()
                    for sid in ids:
                        if 1 <= sid <= 253:
                            board.unload(sid)
                            time.sleep(0.012)
                self._json(200, {"ok": True, "unloaded": ids})
                return
            if parsed.path == "/scan":
                ids = parse_ids(body.get("ids"), default=range(1, 21))
                ids = ids[:MAX_IDS]
                with IO_LOCK:
                    board = get_board()
                    voltage = board.battery()
                    servos = {}
                    for sid in ids:
                        if sid < 1 or sid > 253:
                            continue
                        position = board.pos_read(sid)
                        if position is not None:
                            servos[str(sid)] = position
                self._json(200, {
                    "ok": True,
                    "board": board.path,
                    "mock": MOCK,
                    "voltage": voltage,
                    "servos": servos,
                    "ids": ids,
                })
                return
            self._json(404, {"ok": False, "message": "未知接口"})
        except Exception as error:  # noqa: BLE001
            self._fail(error)

    def do_PUT(self):
        self._json(405, {"ok": False, "message": "不支持 PUT"})

    def do_DELETE(self):
        self._json(405, {"ok": False, "message": "不支持 DELETE"})


def main():
    print("[hexabot] servo agent %s on http://%s:%d%s" % (VERSION, HOST, PORT, " (MOCK)" if MOCK else ""), flush=True)
    try:
        get_board()
    except Exception as error:  # noqa: BLE001
        # 仍然起服务：控制板没插时页面能看到明确错误，插上后 /status 会自动重连
        print("[hexabot] board not ready: %s" % error, flush=True)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if BOARD is not None:
            BOARD.close()


if __name__ == "__main__":
    main()
