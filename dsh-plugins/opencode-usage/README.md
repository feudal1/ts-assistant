# dsh-opencode-usage

把 OpenCode Go 套餐剩余用量（5 小时滚动 / 本周 / 本月）显示在 **DSH Web** 页面侧栏底部（「更多」上方）。

- Host 半（`lib/index.js`）：在 DSH Web 的 `webServer` 上注册同源只读接口 `GET /api/opencode-go-usage`。Key 来源：`OPENCODE_GO_API_KEY` env → `~/.local/share/opencode/auth.json` 的 `opencode-go.key`（`OPENCODE_DATA_DIR` 可覆盖目录）；调用 `https://opencode.ai/zen/go/v1/usage`，45 秒缓存，Key 不下发浏览器。
- Client 半（`lib/client.js`）：`sidebar.footer.action` 插槽注册卡片，60 秒轮询；显示剩余百分比和进度条（≤30% 橙、≤10% 红、限流红），悬停看各窗口已用/重置时间；侧栏收起时不显示。

## 安装到 DSH profile

profile 目录（本机）：`%USERPROFILE%\.dsh\profiles\web`。

1. `package.json` 的 `dependencies` 加（路径按本机仓库位置调整）：

   ```json
   "dsh-opencode-usage": "link:E:/code/ts-assistant/dsh-plugins/opencode-usage"
   ```

2. 同文件 `dsh.profile.bundles` 加 `"dsh-opencode-usage"`。
3. 在该目录运行 `pnpm install`（把 link 包接入 `node_modules`）。
4. 重启 DSH Web（结束 `dsh web` 进程即可，`server/dshWebGateway.mjs` 会 3 秒后自动拉起），刷新 `http://<本机IP>:3080/`。

验证：页面侧栏底部出现「OpenCode Go 剩余」卡片；`curl http://127.0.0.1:3080/api/opencode-go-usage` 返回 `ok:true` 和 `meters.{rolling,weekly,monthly}`。

## 不做的事

- 不把 Key 写进仓库、日志或页面。
- 不请求真实模型；只读官方用量接口。
- 不用 `dsh` 的 `shell.quota-notice`（那是失败提示，不是常驻用量）。
