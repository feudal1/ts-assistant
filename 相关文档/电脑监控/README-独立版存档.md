# 电脑监控台（pc-monitor）

远程开机 + 电脑状态监控页面。开机指令走 saygift 云端（h5.saygift.cc），下发到局域网「易键_有线版（新）」设备，由设备向电脑发 WOL 魔术包。

## 使用

```
node server.js        # 或双击 start.bat
# 打开 http://localhost:9218/
```

页面是纯静态的（`public/index.html`），接口 CORS 全开，所以也可以把 `public/` 单独丢到任意静态空间 / 手机上直接开 —— **电脑关机时照样能发开机指令**（浏览器 → saygift 云端 → 易键 → WOL）。

- 开机按钮两段确认（点一次 → 5 秒内再点一次才执行），防误触
- 设备信息 30 秒自动刷新
- 操作记录存 localStorage（最近 50 条）

## 状态监控（当前「未知」占位）

按计划后续用 SSH 探测：`server.js` 里 `GET /api/ssh/status` 预留好了，接入方式：
连得上 `config.json → ssh.host:port` → 在线；连不上 → 离线。前端会自动跟随该接口切换在线/离线徽标。

## SSH 控制（预留）

1. Windows 电脑开启 OpenSSH Server（可选功能里装，`sshd` 服务设自动启动）
2. `config.json` 配置 `ssh: { host, port, user }`
3. `npm i ssh2`，在 `server.js` 的 `POST /api/ssh/exec` 存根里接入（命令白名单放 config）
4. 远程访问：局域网内直接访问 `http://<电脑IP>:9218`；外网建议 Tailscale/frp，别裸暴露端口

## 接口协议（逆向自官方 H5，详见 PROTOCOL.md）

| 用途 | 接口 |
|---|---|
| 设备信息 | `GET https://h5.saygift.cc/api/dvsn/findBySerialNumber?serialNumber=<串号>` |
| 远程开机 | `POST https://h5.saygift.cc/api/dvsn/excuteMac` body `{"serialNumber":"…","mac":"345A602F0BD9"}` |
