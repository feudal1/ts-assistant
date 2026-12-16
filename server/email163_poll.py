"""163 邮箱 IMAP（供 chat-proxy email163Msg.mjs 调用，stdlib only）。

用法:
  poll:  python email163_poll.py <user> <auth_code> <last_uid> [--baseline]
  read:  python email163_poll.py read <user> <auth_code> --uid <imap_uid>
  search: python email163_poll.py search <user> <auth_code> [--from steampowered] [--limit N] [--body]

stdout: JSON UTF-8
"""
from __future__ import annotations

import imaplib
import json
import re
import sys
from email import message_from_bytes
from email.header import decode_header

IMAP_HOST = "imap.163.com"
BODY_MAX = 24_000


def netease_id(mail: imaplib.IMAP4_SSL, user: str) -> None:
    if "ID" not in imaplib.Commands:
        imaplib.Commands["ID"] = ("AUTH", "NONAUTH")
    try:
        mail._simple_command(  # noqa: SLF001
            "ID",
            '("name" "ts-assistant" "version" "1.0" '
            f'"vendor" "feudal" "support-email" "{user}")',
        )
    except imaplib.IMAP4.error:
        pass


def _decode_bytes(part: bytes, charset: str | None) -> str:
    tried: set[str] = set()
    order: list[str] = []
    if charset:
        order.append(charset.lower())
    order.extend(["utf-8", "iso-2022-jp", "shift_jis", "cp932", "gb18030", "latin-1"])
    for enc in order:
        if enc in tried:
            continue
        tried.add(enc)
        try:
            return part.decode(enc)
        except (LookupError, UnicodeDecodeError):
            continue
    return part.decode("utf-8", errors="replace")


def decode_mime(value: str | None) -> str:
    if not value:
        return ""
    chunks: list[str] = []
    for part, charset in decode_header(value):
        if isinstance(part, bytes):
            chunks.append(_decode_bytes(part, charset))
        else:
            chunks.append(str(part))
    return "".join(chunks).strip()


def parse_header_block(header_bytes: bytes):
    block = header_bytes.strip()
    if not block.endswith(b"\n"):
        block += b"\n"
    return message_from_bytes(block + b"\r\n")


def header_value(msg, name: str) -> str:
    raw = msg.get(name)
    if raw is None:
        return ""
    return decode_mime(str(raw))


def shorten(text: str, limit: int = 120) -> str:
    t = re.sub(r"\s+", " ", text or "").strip()
    return t if len(t) <= limit else t[: limit - 1] + "…"


def strip_html(html: str) -> str:
    t = re.sub(r"(?is)<(script|style).*?>.*?</\1>", " ", html)
    t = re.sub(r"(?i)<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</p>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip()


def extract_body_text(raw_bytes: bytes, max_chars: int = BODY_MAX) -> str:
    try:
        msg = message_from_bytes(raw_bytes)
    except Exception:
        return _decode_bytes(raw_bytes, None)[:max_chars]

    plain: list[str] = []
    html_parts: list[str] = []
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_maintype() == "multipart":
                continue
            disp = str(part.get("Content-Disposition") or "")
            if "attachment" in disp.lower():
                continue
            ctype = part.get_content_type()
            payload = part.get_payload(decode=True)
            if not payload:
                continue
            charset = part.get_content_charset()
            text = _decode_bytes(payload, charset)
            if ctype == "text/plain":
                plain.append(text)
            elif ctype == "text/html":
                html_parts.append(text)
    else:
        payload = msg.get_payload(decode=True)
        if payload:
            charset = msg.get_content_charset()
            text = _decode_bytes(payload, charset)
            if msg.get_content_type() == "text/html":
                html_parts.append(text)
            else:
                plain.append(text)

    out = "\n".join(plain).strip()
    if not out and html_parts:
        out = strip_html("\n".join(html_parts))
    return out[:max_chars]


def extract_steam_codes(text: str) -> list[str]:
    if not text:
        return []
    found: list[str] = []
    seen: set[str] = set()
    hints = [
        r"(?:登录代码|登入代码|验证码|Steam\s*Guard\s*code|access code)[^\wA-Z]{0,30}([A-Z0-9]{5})\b",
        r"(?:代码为|code is|code:)[^\wA-Z]{0,20}([A-Z0-9]{5})\b",
    ]
    for pat in hints:
        for m in re.finditer(pat, text, re.I):
            c = m.group(1).upper()
            if c not in seen:
                seen.add(c)
                found.append(c)
    if found:
        return found
    for m in re.finditer(r"\b([A-Z0-9]{5})\b", text):
        c = m.group(1).upper()
        if c in seen:
            continue
        if re.fullmatch(r"[A-Z]{5}|[0-9]{5}", c):
            continue
        seen.add(c)
        found.append(c)
        if len(found) >= 3:
            break
    return found


def imap_connect(user: str, auth: str) -> imaplib.IMAP4_SSL:
    mail = imaplib.IMAP4_SSL(IMAP_HOST, 993)
    netease_id(mail, user)
    mail.login(user, auth)
    typ, sel_data = mail.select("INBOX")
    if typ != "OK":
        detail = (sel_data[0] if sel_data else b"").decode(errors="replace")
        raise imaplib.IMAP4.error(f"SELECT INBOX failed: {detail}")
    return mail


def fetch_uid_headers(mail: imaplib.IMAP4_SSL, uid: int) -> dict:
    typ, fetched = mail.uid("FETCH", str(uid), "(BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])")
    if typ != "OK" or not fetched or not fetched[0]:
        raise imaplib.IMAP4.error(f"FETCH header uid {uid} failed (typ={typ}, resp={str(fetched)[:200]})")
    blob = fetched[0]
    header_bytes = blob[1] if isinstance(blob, tuple) and len(blob) > 1 else blob
    if isinstance(header_bytes, str):
        header_bytes = header_bytes.encode("latin-1", errors="replace")
    msg = parse_header_block(header_bytes)
    return {
        "uid": uid,
        "from": shorten(header_value(msg, "From"), 80),
        "subject": shorten(header_value(msg, "Subject") or "（无主题）", 200),
        "date": shorten(header_value(msg, "Date"), 60),
    }


def fetch_uid_body(mail: imaplib.IMAP4_SSL, uid: int) -> str:
    typ, fetched = mail.uid("FETCH", str(uid), "(BODY.PEEK[])")
    if typ != "OK" or not fetched or not fetched[0]:
        raise imaplib.IMAP4.error(f"FETCH body uid {uid} failed (typ={typ}, resp={str(fetched)[:200]})")
    blob = fetched[0]
    raw = blob[1] if isinstance(blob, tuple) and len(blob) > 1 else blob
    if isinstance(raw, str):
        raw = raw.encode("latin-1", errors="replace")
    return extract_body_text(raw)


def run_poll(user: str, auth: str, last_uid: int, baseline: bool) -> int:
    try:
        mail = imap_connect(user, auth)
        typ, data = mail.uid("SEARCH", None, "ALL")
        if typ != "OK":
            print(json.dumps({"ok": False, "error": "UID SEARCH ALL failed"}))
            return 1
        raw = data[0] or b""
        all_uids = [int(x) for x in raw.split() if x.isdigit()]
        max_uid = max(all_uids) if all_uids else last_uid

        if baseline:
            mail.logout()
            print(json.dumps({"ok": True, "max_uid": max_uid, "messages": []}))
            return 0

        typ, data = mail.uid("SEARCH", None, f"UID {last_uid + 1}:*")
        if typ != "OK":
            print(json.dumps({"ok": False, "error": "UID SEARCH range failed"}))
            return 1
        raw = data[0] or b""
        uids = sorted(int(x) for x in raw.split() if x.isdigit() and int(x) > last_uid)
        uids = uids[-15:]

        messages = []
        for uid in uids:
            meta = fetch_uid_headers(mail, uid)
            # 通知要把正文直接交给陪玩 AI（不要只给主题）；单封正文失败不影响其他新邮件。
            try:
                meta["body_text"] = fetch_uid_body(mail, uid)
            except imaplib.IMAP4.error as e:
                meta["body_text"] = ""
                meta["body_error"] = str(e)
            messages.append(meta)

        mail.logout()
        print(json.dumps({"ok": True, "max_uid": max_uid, "messages": messages}, ensure_ascii=False))
        return 0
    except imaplib.IMAP4.error as e:
        print(json.dumps({"ok": False, "error": f"IMAP: {e}"}, ensure_ascii=False))
        return 1
    except OSError as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 1


def run_read(user: str, auth: str, uid: int) -> int:
    try:
        mail = imap_connect(user, auth)
        meta = fetch_uid_headers(mail, uid)
        body = fetch_uid_body(mail, uid)
        mail.logout()
        meta["body_text"] = body
        meta["steam_codes"] = extract_steam_codes(body)
        print(json.dumps({"ok": True, "message": meta}, ensure_ascii=False))
        return 0
    except imaplib.IMAP4.error as e:
        print(json.dumps({"ok": False, "error": f"IMAP: {e}"}, ensure_ascii=False))
        return 1


def run_search(user: str, auth: str, from_hint: str, limit: int, with_body: bool) -> int:
    try:
        mail = imap_connect(user, auth)
        typ, data = mail.uid("SEARCH", None, "ALL")
        if typ != "OK":
            print(json.dumps({"ok": False, "error": "UID SEARCH ALL failed"}))
            return 1
        raw = data[0] or b""
        uids = sorted((int(x) for x in raw.split() if x.isdigit()), reverse=True)
        hint = (from_hint or "").lower()
        hits: list[dict] = []
        for uid in uids[:200]:
            if len(hits) >= limit:
                break
            try:
                meta = fetch_uid_headers(mail, uid)
            except imaplib.IMAP4.error:
                continue
            blob = f"{meta.get('from', '')} {meta.get('subject', '')}".lower()
            if hint and hint not in blob:
                continue
            if with_body:
                body = fetch_uid_body(mail, uid)
                meta["body_text"] = body
                meta["steam_codes"] = extract_steam_codes(body)
            hits.append(meta)
        mail.logout()
        print(json.dumps({"ok": True, "messages": hits}, ensure_ascii=False))
        return 0
    except imaplib.IMAP4.error as e:
        print(json.dumps({"ok": False, "error": f"IMAP: {e}"}, ensure_ascii=False))
        return 1


def _flag_int(name: str, default: int) -> int:
    if name not in sys.argv:
        return default
    i = sys.argv.index(name)
    if i + 1 >= len(sys.argv):
        return default
    try:
        return int(sys.argv[i + 1])
    except ValueError:
        return default


def _flag_str(name: str, default: str = "") -> str:
    if name not in sys.argv:
        return default
    i = sys.argv.index(name)
    if i + 1 >= len(sys.argv):
        return default
    return sys.argv[i + 1].strip()


def main() -> int:
    if len(sys.argv) >= 2 and sys.argv[1] == "read":
        if len(sys.argv) < 4:
            print(json.dumps({"ok": False, "error": "usage: read <user> <auth> --uid N"}))
            return 1
        user, auth = sys.argv[2].strip(), sys.argv[3].strip()
        uid = _flag_int("--uid", 0)
        if not uid:
            print(json.dumps({"ok": False, "error": "missing --uid"}))
            return 1
        return run_read(user, auth, uid)

    if len(sys.argv) >= 2 and sys.argv[1] == "search":
        if len(sys.argv) < 4:
            print(json.dumps({"ok": False, "error": "usage: search <user> <auth> [--from x] [--limit N] [--body]"}))
            return 1
        user, auth = sys.argv[2].strip(), sys.argv[3].strip()
        return run_search(
            user,
            auth,
            _flag_str("--from", "steampowered"),
            max(1, min(_flag_int("--limit", 3), 10)),
            "--body" in sys.argv,
        )

    if len(sys.argv) < 4:
        print(json.dumps({"ok": False, "error": "usage: <user> <auth_code> <last_uid> [--baseline]"}))
        return 1
    user = sys.argv[1].strip()
    auth = sys.argv[2].strip()
    try:
        last_uid = int(sys.argv[3])
    except ValueError:
        print(json.dumps({"ok": False, "error": "invalid last_uid"}))
        return 1
    baseline = "--baseline" in sys.argv[4:]
    return run_poll(user, auth, last_uid, baseline)


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, OSError):
        pass
    raise SystemExit(main())