#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把舵机代理部署到树莓派（幻尔总线舵机板，USB HID）。

用法：
    python scripts/deploy-hexabot-pi.py --host 192.168.1.8
    python scripts/deploy-hexabot-pi.py --host 192.168.1.8 --mock   # 演示用，不要求硬件

做的事情：
    1. 上传 firmware/hexabot/pi_servo_agent.py 到 ~/hexabot/
    2. 装 99-hidraw.rules（hidraw 可读写）
    3. 装并启动 systemd 服务 hexabot-servo.service（开机自启）
    4. 在本机请求 http://<pi>:8770/info 验证

凭据默认跟 pi-servo 里的脚本一致（feudal / 123456），可用参数或环境变量覆盖：
    HEXABOT_PI_USER / HEXABOT_PI_PASSWORD / HEXABOT_PI_KEY
"""

import argparse
import json
import os
import sys
import time

try:
    import paramiko
except ImportError:
    print("需要 paramiko：python -m pip install paramiko")
    sys.exit(1)

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT = os.path.join(HERE, "..", "firmware", "hexabot", "pi_servo_agent.py")
REMOTE_DIR = "/home/feudal/hexabot"
REMOTE_AGENT = REMOTE_DIR + "/pi_servo_agent.py"
UNIT_NAME = "hexabot-servo.service"
UNIT_PATH = "/etc/systemd/system/" + UNIT_NAME

UNIT = """[Unit]
Description=Hexabot bus servo HTTP agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 {agent}
WorkingDirectory={directory}
Environment=HEXABOT_PORT={port}
Restart=always
RestartSec=2
User=root

[Install]
WantedBy=multi-user.target
"""


def connect(args):
    key = os.environ.get("HEXABOT_PI_KEY") or os.path.expanduser("~/.ssh/id_ed25519")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    last = None
    for attempt in range(3):
        try:
            if os.path.exists(key):
                try:
                    client.connect(args.host, username=args.user, key_filename=key, timeout=8)
                    return client
                except Exception as error:  # noqa: BLE001
                    last = error
                    client = paramiko.SSHClient()
                    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            client.connect(args.host, username=args.user, password=args.password, timeout=8)
            return client
        except Exception as error:  # noqa: BLE001
            last = error
            time.sleep(1.5)
    raise SystemExit("SSH 连接 %s 失败：%s" % (args.host, last))


def run(client, command, timeout=30, password=None):
    stdin, stdout, stderr = client.exec_command(command, timeout=timeout)
    if password:
        stdin.write(password + "\n")
        stdin.flush()
    out = stdout.read().decode("utf-8", "replace")
    err = stderr.read().decode("utf-8", "replace")
    return out, err


def sudo(client, command, password, timeout=60):
    quoted = command.replace("'", "'\\''")
    return run(client, "echo %s | sudo -S sh -c '%s'" % (password, quoted), timeout=timeout)


def main():
    parser = argparse.ArgumentParser(description="部署树莓派舵机 HTTP 代理")
    parser.add_argument("--host", default=os.environ.get("HEXABOT_PI_HOST", ""), help="树莓派 IP / 主机名")
    parser.add_argument("--user", default=os.environ.get("HEXABOT_PI_USER", "feudal"))
    parser.add_argument("--password", default=os.environ.get("HEXABOT_PI_PASSWORD", "123456"))
    parser.add_argument("--port", type=int, default=8770, help="代理端口（默认 8770）")
    parser.add_argument("--no-service", action="store_true", help="只上传，不装 systemd")
    args = parser.parse_args()
    if not args.host:
        raise SystemExit("缺少 --host（树莓派 IP）")
    if not os.path.exists(AGENT):
        raise SystemExit("找不到舵机代理源码：%s" % AGENT)

    with open(AGENT, "rb") as handle:
        agent_source = handle.read()

    print("连接 %s ..." % args.host)
    client = connect(args)
    try:
        out, _ = run(client, "uname -a; python3 --version; hostname")
        print(out.strip())
        out, _ = run(client, "lsusb 2>/dev/null | grep -i '0483:5750' || true; ls /dev/hidraw* 2>/dev/null || true")
        board = out.strip()
        print("控制板：\n%s" % (board or "  （没看到 0483:5750 / hidraw，插好 USB 再试）"))

        run(client, "mkdir -p %s" % REMOTE_DIR)
        sftp = client.open_sftp()
        with sftp.file(REMOTE_AGENT, "wb") as handle:
            handle.write(agent_source)
        sftp.close()
        run(client, "chmod 755 %s" % REMOTE_AGENT)
        print("已上传 %s" % REMOTE_AGENT)

        if not args.no_service:
            rule = 'KERNEL=="hidraw*", SUBSYSTEM=="hidraw", MODE="0666"'
            out, err = sudo(client, "echo '%s' > /etc/udev/rules.d/99-hidraw.rules && udevadm control --reload-rules && udevadm trigger --subsystem-match=hidraw" % rule, args.password)
            if err.strip() and "password" not in err.lower():
                print("udev:", err.strip()[:300])
            sftp = client.open_sftp()
            with sftp.file("/tmp/hexabot-servo.service", "w") as handle:
                handle.write(UNIT.format(agent=REMOTE_AGENT, directory=REMOTE_DIR, port=args.port))
            sftp.close()
            sudo(client, "cp /tmp/hexabot-servo.service %s" % UNIT_PATH, args.password)
            sudo(client, "systemctl daemon-reload && systemctl enable %s && systemctl restart %s" % (UNIT_NAME, UNIT_NAME), args.password)
            time.sleep(2)
            out, err = run(client, "systemctl --no-pager --lines=5 status %s 2>&1 | head -12" % UNIT_NAME)
            print(out.strip())

        out, _ = run(client, "curl -s --max-time 4 http://127.0.0.1:%d/info || echo '代理没有响应'" % args.port)
        print("本机自检：%s" % out.strip())
    finally:
        client.close()

    # 记住最近部署地址：页面没保存过地址时自动填它
    config_path = os.path.join(HERE, "..", ".local", "hexabot-pi.json")
    try:
        os.makedirs(os.path.dirname(config_path), exist_ok=True)
        with open(config_path, "w", encoding="utf-8") as handle:
            json.dump({"host": args.host, "port": args.port}, handle, ensure_ascii=False, indent=2)
    except OSError as error:
        print("写入本机地址记录失败（不影响使用）：%s" % error)

    print("")
    print("完成：页面 http://localhost:5173/hexabot → 舵机控制 → 实机控制")
    print("      树莓派地址填 %s，端口 %d" % (args.host, args.port))
    print("      如连不上：树莓派 `sudo ufw allow %d/tcp`，并确认控制板 USB 已插。" % args.port)


if __name__ == "__main__":
    main()
