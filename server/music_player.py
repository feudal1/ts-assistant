"""听歌房无头播放器：浏览器音乐房页没开时接管 B 站播放。

工作方式与 MusicRoomPage.tsx 等价：
  - 每秒轮询 GET /api/music-room/state（看 consumer/nowPlaying/autoNext）
    和 GET /api/music-room/cmd?who=player（skip/pause/resume/toggle/stop/pick/play）
  - 服务端按「谁最近在轮询 cmd」指定 consumer；页面只有本地真在播/接歌流程中才报 active，
    单纯打开浏览器不抢播放。播放归属看 nowPlaying.client：页面接管时本进程让位，
    页面离线/闪退后本进程再接回 —— 浏览器关了音乐照样放
  - 播放：imageio-ffmpeg 的 ffmpeg 解码 B 站 MP4 直链 → s16le PCM → sounddevice
    （pip install sounddevice，PortAudio 已随 wheel 带）；暂停=停读管道，
    ffmpeg 自然阻塞，恢复零延迟；进度=已写采样数/采样率
  - 歌听完 / skip → POST /ended（autoNext 开就服务端接下一首），stop → POST /stop，
    开始放 → POST /play，pick → POST /pick{mode:single} 后放返回的歌
  - 重启续播：C:\\my_data\\music_room\\player.json 记 {bvid,pos,playing}，
    nowPlaying 的 bvid 对得上就从上次位置 seek
  - 单实例：绑 127.0.0.1:18766 健康口（GET / 返回状态 JSON），占不上就退出；
    chat-proxy 定期探这个口，没起就拉本进程（MUSIC_PLAYER=0 可关）
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import threading
import time
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE = os.environ.get("MUSIC_PLAYER_BASE", "http://127.0.0.1:8787").rstrip("/")
HEALTH_PORT = int(os.environ.get("MUSIC_PLAYER_PORT", "18766"))
DIR_CANDIDATES = [r"C:\my_data\music_room", r"E:\my_data\music_room"]
POLL_SEC = 1.0
STATE_SAVE_SEC = 2.0
LOG_NAME = "player.log"
SAMPLE_RATE = 44100
# B 站 CDN 校验 UA（ffmpeg 默认 Lavf UA 会 403）；Referer 一并带上双保险
BILI_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)

_dir_cache: str | None = None


def data_dir() -> str:
    global _dir_cache
    if _dir_cache:
        return _dir_cache
    for d in DIR_CANDIDATES:
        if Path(d).is_dir():
            _dir_cache = d
            return d
    _dir_cache = DIR_CANDIDATES[0]
    return _dir_cache


def log(msg: str) -> None:
    line = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}"
    try:
        print(line, flush=True)
    except Exception:
        pass
    try:
        Path(data_dir()).mkdir(parents=True, exist_ok=True)
        with open(Path(data_dir()) / LOG_NAME, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def http_json(method: str, path: str, body: dict | None = None, timeout: float = 15.0):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        BASE + path,
        data=data,
        headers={"Content-Type": "application/json"} if data else {},
        method=method,
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def get_ffmpeg() -> str:
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    raise RuntimeError("找不到 ffmpeg（imageio-ffmpeg 未装且 PATH 里也没有）")


FFMPEG = ""
SD = None  # sounddevice module
AUDIOOP = None


class Player:
    """播放引擎：一个 ffmpeg 解码线程 + sounddevice 输出。"""

    def __init__(self) -> None:
        self.song: dict | None = None          # 正在/最后放的歌（服务端 song 对象）
        self.paused = threading.Event()         # set = 暂停
        self._yield_paused = False              # 因为页面接管被暂停的（恢复时只恢复这种）
        self.stopped = threading.Event()        # set = 要求停止当前播放
        self.proc: subprocess.Popen | None = None
        self.stream = None
        self.play_thread: threading.Thread | None = None
        self.position_sec = 0.0                 # 已送进声卡的秒数
        self._bytes_played = 0
        self.playing = False                    # 逻辑上在放（含暂停中）
        self.volume = self._load_volume()
        self._ended_queue: list[dict] = []      # 播放线程上报的结束事件
        self._lock = threading.Lock()
        self._pick_busy = False
        self._gen = 0                           # 播放代数：start() +1，旧线程凭它知道自己已过期

    # ---------- 音量 / 断点 ----------

    def _load_volume(self) -> float:
        try:
            return float(json.loads((Path(data_dir()) / "player.json").read_text(encoding="utf-8")).get("volume", 0.7))
        except Exception:
            return 0.7

    def _save_playback(self) -> None:
        try:
            Path(data_dir()).mkdir(parents=True, exist_ok=True)
            (Path(data_dir()) / "player.json").write_text(
                json.dumps(
                    {
                        "volume": self.volume,
                        "bvid": self.song.get("bvid") if self.song else None,
                        "pos": round(self.position_sec, 1),
                        "playing": self.playing,
                        "ts": time.time(),
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
        except Exception:
            pass

    def _saved_pos_for(self, bvid: str) -> float:
        try:
            d = json.loads((Path(data_dir()) / "player.json").read_text(encoding="utf-8"))
            if d.get("bvid") == bvid and time.time() - float(d.get("ts") or 0) < 86400:
                return max(0.0, float(d.get("pos") or 0))
        except Exception:
            pass
        return 0.0

    # ---------- 传输控制 ----------

    def pause(self, yield_takeover: bool = False) -> None:
        self.paused.set()
        if yield_takeover:
            self._yield_paused = True

    def resume(self) -> None:
        self.paused.clear()
        self._yield_paused = False

    def is_paused(self) -> bool:
        return self.paused.is_set()

    def stop(self) -> None:
        with self._lock:
            self.playing = False
            self._yield_paused = False
            self.stopped.set()
            if self.proc:
                try:
                    self.proc.terminate()
                except Exception:
                    pass
            self.song = None
            self.position_sec = 0.0
            self._bytes_played = 0
        self._save_playback()

    # ---------- 起播 ----------

    def start(self, song: dict, pos: float = 0.0) -> None:
        """切歌/起播：杀旧进程 → POST /play 登记 → 解析直链 → ffmpeg → 声卡。
        pos=0 从头放（页面点歌/自动接歌都是）；自动续播由调用方算好位置传进来。"""
        self.stop()
        self._gen += 1
        gen = self._gen
        self.song = song
        self.playing = True
        self.paused.clear()
        self._yield_paused = False
        self.stopped.clear()
        self._bytes_played = 0
        self.proc = None
        self.stream = None
        try:
            http_json("POST", "/api/music-room/play", {"song": song, "chosenBy": "ai", "client": "player"})
        except Exception as e:
            log(f"/play 上报失败（继续放）: {e}")
        self.play_thread = threading.Thread(target=self._play_loop, args=(song, pos, gen), daemon=True)
        self.play_thread.start()

    def _resolve_stream(self, bvid: str) -> dict:
        return http_json("GET", f"/api/music-room/stream?bvid={bvid}", timeout=20)

    def _play_loop(self, song: dict, pos: float, gen: int) -> None:
        bvid = song["bvid"]
        # 换代检测：start() 又起新歌后，本线程的 proc/stream 已不是 self 上那份，
        # finally 不能清 self.proc/self.stream（实测：旧线程把新 ffmpeg 句柄置 None →
        # 新线程 poll() 炸 'NoneType'，歌被误报结束）
        stale = lambda: self._gen != gen
        try:
            st = self._resolve_stream(bvid)
            url = str(st.get("url") or "")
            if url.startswith("/"):
                # 本地曲库接口回相对地址（浏览器可用）；ffmpeg 必须吃绝对 URL
                url = BASE + url
            if not url:
                raise RuntimeError("直链是空的")
        except Exception as e:
            log(f"直链解析失败 {bvid}: {e}")
            if not stale():
                self._ended_queue.append({"error": str(e)[:200]})
            return
        cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin"]
        if pos > 1:
            cmd += ["-ss", f"{pos:.1f}"]
        cmd += [
            "-headers", f"User-Agent: {BILI_UA}\r\nReferer: https://www.bilibili.com/\r\n",
            "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5",
            "-i", url,
            "-vn", "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "2", "-ar", str(SAMPLE_RATE), "-",
        ]
        # stderr 单独落 player-ffmpeg.log：403/解码错排查全靠它（stdout 是 PCM 不能混）
        try:
            errlog = open(Path(data_dir()) / "player-ffmpeg.log", "ab")
        except Exception:
            errlog = subprocess.DEVNULL
        try:
            popen_kwargs = {}
            if os.name == "nt":
                # pythonw 没有控制台；不给 CREATE_NO_WINDOW 的话，ffmpeg 这种控制台程序会被 Windows 弹到默认终端里
                popen_kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
            proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=errlog, **popen_kwargs)
            self.proc = proc  # stop() 靠它杀当前 ffmpeg；本线程后续一律用局部 proc
            if errlog is not subprocess.DEVNULL:
                errlog.close()  # 子进程已持有句柄，父进程这份关掉防泄漏
        except Exception as e:
            log(f"ffmpeg 起不来: {e}")
            if not stale():
                self._ended_queue.append({"error": f"ffmpeg: {e}"[:200]})
            return
        # RawOutputStream：write() 直接收 PCM 字节；OutputStream 要 (frames,channels)
        # 数组，喂 bytes 会报 "number of channels must match"
        stream = SD.RawOutputStream(samplerate=SAMPLE_RATE, channels=2, dtype="int16", blocksize=2048)
        self.stream = stream
        try:
            stream.start()
        except Exception as e:
            log(f"声卡打开失败: {e}")
            if not stale():
                self._ended_queue.append({"error": f"声卡: {e}"[:200]})
            return
        self.position_sec = pos
        self._bytes_played = int(pos * SAMPLE_RATE * 2 * 2)
        self._carry = b""  # os.read 可能返回奇数字节，s16 立体声要凑偶再写
        natural_end = False
        try:
            while True:
                if stale() or self.stopped.is_set():
                    return
                while self.paused.is_set() and not stale() and not self.stopped.is_set():
                    time.sleep(0.2)
                if stale() or self.stopped.is_set():
                    return
                # os.read 单次返回就到的数据（read(65536) 会攒满才返回，拖节奏）
                chunk = os.read(proc.stdout.fileno(), 65536)
                if not chunk:
                    natural_end = True
                    break
                if self._carry:
                    chunk = self._carry + chunk
                    self._carry = b""
                # s16 立体声一帧 = 4 字节（2 声道 × 2B），不足 4 的零头留到下次拼
                if len(chunk) % 4:
                    self._carry = chunk[-(len(chunk) % 4):]
                    chunk = chunk[: -(len(chunk) % 4)]
                if not chunk:
                    continue
                self._bytes_played += len(chunk)
                self.position_sec = self._bytes_played / (SAMPLE_RATE * 2 * 2)
                if self.volume < 0.999 and AUDIOOP:
                    try:
                        chunk = AUDIOOP.mul(chunk, 2, self.volume)
                    except Exception:
                        pass
                try:
                    stream.write(chunk)
                except Exception as e:
                    log(f"声卡写入失败: {e}")
                    break
            rc = proc.poll()
            if rc not in (0, None) and not stale() and not self.stopped.is_set():
                log(f"ffmpeg 退出码 {rc}（{bvid}）")
        except Exception as e:
            log(f"播放循环异常 {bvid}: {e}")
        finally:
            try:
                stream.stop()
                stream.close()
            except Exception:
                pass
            if proc.poll() is None:
                try:
                    proc.terminate()
                except Exception:
                    pass
            # 只在自己仍是当前代才清 self.proc/self.stream；旧线程的 finally
            # 不能动新一代刚起的句柄
            if self._gen == gen:
                self.stream = None
                self.proc = None
        if stale() or self.stopped.is_set():
            return
        if natural_end:
            self._ended_queue.append({"natural": True})
        else:
            self._ended_queue.append({"error": "播放中断"})

    # ---------- 对外状态 ----------

    def status(self) -> dict:
        return {
            "playing": self.playing,
            "paused": self.paused.is_set(),
            "pos": round(self.position_sec, 1),
            "song": (self.song or {}).get("songName") or (self.song or {}).get("title"),
            "bvid": (self.song or {}).get("bvid"),
        }


PLAYER = Player()


def report_ended(song: dict, played_sec: int) -> None:
    """歌结束（自然/跳过/出错）→ POST /ended → 有 next 就接着放。"""
    try:
        snap = http_json("GET", "/api/music-room/state", timeout=10)
        auto_next = bool((snap.get("state") or {}).get("autoNext"))
    except Exception:
        auto_next = False
    try:
        res = http_json(
            "POST",
            "/api/music-room/ended",
            {"bvid": song.get("bvid"), "playedSec": played_sec, "autoNext": auto_next},
            timeout=90,
        )
    except Exception as e:
        log(f"/ended 上报失败: {e}")
        return
    nxt = res.get("next")
    if res.get("ok") and nxt:
        log(f"自动接歌: {nxt.get('songName') or nxt.get('title')}")
        PLAYER.start(nxt)
    else:
        if res.get("message"):
            log(f"接歌失败: {res['message']}")
        PLAYER.playing = False
        PLAYER.song = None
        PLAYER._save_playback()


def handle_ended(ev: dict) -> None:
    song = PLAYER.song
    if not song:
        return
    played = int(PLAYER.position_sec)
    report_ended(song, played)


def handle_cmd(cmd: dict, snap: dict) -> None:
    action = cmd.get("action")
    log(f"命令 {action} by={cmd.get('by') or '-'}")
    if action == "skip":
        # 跟页面一样走「听完」流程（autoNext 开就接下一首）；先抓歌和进度再停
        song, pos = PLAYER.song, int(PLAYER.position_sec)
        PLAYER.stop()
        if song:
            report_ended(song, pos)
    elif action == "stop":
        PLAYER.stop()
        try:
            http_json("POST", "/api/music-room/stop")
        except Exception as e:
            log(f"/stop 上报失败: {e}")
    elif action == "pause":
        PLAYER.paused.set()
    elif action == "resume":
        PLAYER.resume()
    elif action == "toggle":
        PLAYER.resume() if PLAYER.paused.is_set() else PLAYER.paused.set()
    elif action == "pick":
        if PLAYER._pick_busy:
            return
        PLAYER._pick_busy = True

        def _pick() -> None:
            try:
                res = http_json("POST", "/api/music-room/pick", {"mode": "single"}, timeout=90)
                if res.get("ok") and res.get("song"):
                    PLAYER.start(res["song"])
                else:
                    log(f"pick 失败: {res.get('message') or '无歌'}")
            except Exception as e:
                log(f"pick 异常: {e}")
            finally:
                PLAYER._pick_busy = False

        threading.Thread(target=_pick, daemon=True).start()
    elif action == "play" and cmd.get("song"):
        PLAYER.start(cmd["song"])
    else:
        log(f"不认识的命令: {action}")


def _iso_ts_to_epoch(s: str) -> float:
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def tick() -> None:
    try:
        snap = http_json("GET", "/api/music-room/state", timeout=10)
    except Exception as e:
        log(f"state 拉取失败（chat-proxy 没起？）: {e}")
        return
    consumer = snap.get("consumer") or "player"
    st = snap.get("state") or {}
    np = st.get("nowPlaying")

    # 播放线程上报的 ended 事件（自然放完/中断）
    had_ended = bool(PLAYER._ended_queue)
    while PLAYER._ended_queue:
        handle_ended(PLAYER._ended_queue.pop(0))
    if had_ended:
        # /ended 可能已把 nowPlaying 清掉或换下一首：np 是 tick 开头的旧快照，
        # 不重取会拿旧歌去「自动续播」死循环（2026-11-08 实测每秒重启一遍）
        try:
            snap = http_json("GET", "/api/music-room/state", timeout=10)
            consumer = snap.get("consumer") or consumer
            st = snap.get("state") or {}
            np = st.get("nowPlaying")
        except Exception:
            pass

    # 消费命令（服务端只在自己是 consumer 时才回非空 cmd）
    try:
        res = http_json("GET", "/api/music-room/cmd?who=player", timeout=10)
        cmd = res.get("cmd")
        if cmd:
            handle_cmd(cmd, snap)
            # play/pick/skip/stop 都改了服务端 nowPlaying：snap 是命令前的旧快照，
            # 不重取下面 reconcile 会把刚起的播放当「别人换的歌」杀掉（实测踩过）
            try:
                snap = http_json("GET", "/api/music-room/state", timeout=10)
                consumer = snap.get("consumer") or consumer
                st = snap.get("state") or {}
                np = st.get("nowPlaying")
            except Exception:
                pass
    except Exception as e:
        log(f"cmd 拉取失败: {e}")

    # 播放归属看 nowPlaying.client，不再看「页面是否在线」：单纯打开浏览器但页面本地没播时，
    # 无头播放器继续放；页面真正 startPlay 后 client=page，播放器才让位。
    # startedAt 头 4 秒给页面 active 轮询接管 consumer 的时间；超过后 consumer 仍是 player，
    # 说明页面可能关了/被节流，允许播放器接回，避免页面闪退后音乐永久停住。
    np_client = (np or {}).get("client")
    np_started_epoch = _iso_ts_to_epoch((np or {}).get("startedAt") or "") if np else 0.0
    np_age = time.time() - np_started_epoch if np_started_epoch else 999999.0
    page_owns_playback = bool(np and np_client == "page" and (consumer == "page" or np_age < 4))

    # 与服务端状态对账：歌被别人停了/换了 → 本地跟着停；np 为空也一样
    if PLAYER.playing:
        np_bvid = (np or {}).get("bvid")
        if not np or np_bvid != (PLAYER.song or {}).get("bvid"):
            log(f"服务端播放态变了（nowPlaying={np_bvid or '无'}），本地停止")
            PLAYER.stop()
        elif page_owns_playback:
            if not PLAYER.paused.is_set():
                PLAYER.pause(yield_takeover=True)
                log("页面接管播放，播放器让位（暂停保留进度）")
        elif PLAYER._yield_paused:
            PLAYER.resume()
            log("页面播放态离线，播放器恢复播放")
            try:
                http_json(
                    "POST",
                    "/api/music-room/claim",
                    {"bvid": (PLAYER.song or {}).get("bvid"), "client": "player"},
                    timeout=10,
                )
            except Exception as e:
                log(f"/claim 上报失败（继续放）: {e}")

    # 自动续播：nowPlaying 还新鲜但本地没在放 → 从断点/开始时间 seek 起播；
    # client=page 的有效播放不抢，避免浏览器接管时双声道重播。
    if np and not PLAYER.playing and not page_owns_playback:
        elapsed = time.time() - _iso_ts_to_epoch(np.get("startedAt") or "")
        dur = float(np.get("durationSec") or 300)
        if 0 <= elapsed < dur + 90:
            song = {k: np.get(k) for k in ("bvid", "title", "songName", "author", "durationSec", "cover", "query", "reason", "source", "category", "fileName")}
            pos = PLAYER._saved_pos_for(np["bvid"]) or min(elapsed, max(0.0, dur - 5))
            log(f"自动续播 {np.get('songName') or np.get('title')} @ {pos:.0f}s")
            PLAYER.start(song, pos=pos)

    if time.time() - getattr(tick, "_last_save", 0.0) > STATE_SAVE_SEC:
        tick._last_save = time.time()  # type: ignore[attr-defined]
        PLAYER._save_playback()


def health_server() -> ThreadingHTTPServer:
    class H(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            body = json.dumps({"ok": True, "player": PLAYER.status(), "ts": time.time()}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):  # 静默
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", HEALTH_PORT), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main() -> None:
    global FFMPEG, SD, AUDIOOP
    Path(data_dir()).mkdir(parents=True, exist_ok=True)
    try:
        health_server()
    except OSError as e:
        log(f"健康口 {HEALTH_PORT} 被占用，已有实例在跑，退出: {e}")
        return
    try:
        FFMPEG = get_ffmpeg()
        import audioop
        import sounddevice as sd

        AUDIOOP = audioop
        SD = sd
    except Exception as e:
        log(f"依赖缺失，无法播放: {e}")
        raise SystemExit(2)
    log(f"无头播放器启动 base={BASE} ffmpeg={FFMPEG}")
    while True:
        try:
            tick()
        except Exception as e:
            log(f"tick 异常: {e}")
        time.sleep(POLL_SEC)


if __name__ == "__main__":
    main()
