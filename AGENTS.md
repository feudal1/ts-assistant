# AGENTS.md（ts-assistant 工作助手）

本仓库 = 原 `E:\code\code` 单体仓库中的 TS 工作助手（原 `my_typescript`），已拆分独立。
桌面任务栏宿主（csharp_taskbar / TaskbarHost.exe）已移除，应用以浏览器 web 版为主。

## 应用启动

- 桌面「工作项目助手」快捷方式 = 本仓库 `start-dev.bat`：启动 API(8787) + Vite(5173)，等 Vite 就绪后自动打开默认浏览器 `http://localhost:5173`。
- **开机自启动**：计划任务「工作项目助手-开机启动」（**登录即触发**；注册/重注册/试跑：`powershell -ExecutionPolicy Bypass -File register-boot-task.ps1 [-Test]`）。~~启动文件夹快捷方式~~已弃用——资源管理器对启动文件夹节流，桌面忙（开机同时起游戏等）时晚约 3 分钟才执行（2026-10-20 实测 19:27 登录、19:30:31 才触发）；另设了 `HKCU\...\Explorer\Serialize\StartupDelayInMSec=0` 消除系统默认启动延迟。任务动作 = `conhost --headless powershell -File <仓库>\start-on-boot.ps1`（2026-11-11 起：本机默认终端是 Windows Terminal，`-WindowStyle Hidden` 会被无视、每个服务弹一个终端窗口/页签；`conhost --headless` 仍在交互会话里但完全不分配可见窗口，监督代理 ffmpeg 截屏、TaskbarHost 拉起都不受影响），**全程无终端窗口**：已在跑（5173 有监听）也打开浏览器后退出，否则拉起服务起 API+Vite、5173 就绪后自动开浏览器。服务本体是独立计划任务「工作项目助手-chat-proxy」「工作项目助手-vite」（无触发器，`run-chat-proxy.cmd`/`run-vite.cmd` 直接跑 node），由「工作项目助手-chat-proxy巡检」（登录触发，`keep-chat-proxy.ps1 -Loop`，每 8 秒探 8787/5173，掉了 `schtasks /Run` 补起）守护；boot 脚本优先 `schtasks /Run` 这两个任务，没注册过才退回旧的隐藏 `npm run dev:web+sw` 兜底。四个任务全部由 `register-boot-task.ps1` 统一注册。启动记录追加在仓库 `boot-status.log`（每次一行：triggered / already running / ready Ns / TIMEOUT），npm 输出在 `boot-log.txt`（每次开机覆盖；两者均 gitignore，分两个文件是因为 cmd `>>` 句柄会覆盖同文件后写入的行）。`start-on-boot.bat` 是手动版（有窗口可看进度），服务器同样隐藏启动。不要用 wscript/VBS 做隐藏入口（会间歇性弹「缺少对象」错误窗）；旧的 `boot-start.ps1 → t.ps1`（Electron 链路）已废弃。工作助手这条链只启动 API/Vite 和 TaskbarHost；**game-buddy 是独立可选任务**，由 `E:\code\game-buddy\register-boot-task.ps1` 注册「游戏陪玩-开机启动」，未注册的电脑不会自动启动游戏陪玩。
- **Devin/四足爬楼常驻看守**（2026-12-03）：chat-proxy 启动时 `startGameBuddyDevinWatch()` 拉起 `../game-buddy/app/devinwatch.py` 的轻量 `pythonw` 进程并每分钟自愈；它独立于游戏陪玩本体常驻，扫描 Devin CLI 会话与 `../quadruped-stairs` 爬楼训练状态，训练停稳会按冷却/每日上限呼叫 Devin 续训，Devin 呼叫失败会直接后台续跑实物四足 autopilot 兜底。与 game-buddy 内嵌看守用 Windows 命名互斥协调只留一方扫描，共享快照写 `../game-buddy/app/devinwatch_status.json`，事件能连上 8796 时推给陪玩字幕/语音。
- **手动重启 chat-proxy**：`schtasks /End /TN '工作项目助手-chat-proxy'` 只结束任务外壳，可能留下旧 `node.exe server\chat-proxy.mjs` 占着 8787（2026-11-28 实测）；要按 CommandLine 找到旧 node 并 `Stop-Process`，再 `schtasks /Run /TN '工作项目助手-chat-proxy'`（或等巡检补起），最后 curl `/api/music-room/state` 等接口确认是新进程。
- **外网访问 / 内网穿透**：`npm run dev:tunnel`（API + Vite + Cloudflare quick tunnel 三合一）或 `start-dev.bat tunnel`。穿透对准 Vite **5173**（Vite 已把 `/api` 代理到 8787）。公网 URL 出现在终端醒目一行，并写入 `.tunnel-url`（已 gitignore）。需要本机已装 `cloudflared`（`cloudflared.exe` 在仓库根）。
- **手机直连安装（PWA 按页签）**：App.tsx 按当前页签把 `<link rel="manifest">` 切到 `/pwa/manifest-<tab>.webmanifest`（`vite-pwa-manifest.ts` 插件签发，`start_url`=`/?initialTab=<tab>`、名=页签名、home=「工作项目助手」），在哪个页面「添加到主屏幕/安装应用」就固定直达哪页，图标 = `public/pwa/tabs/<tab>-{192,512,maskable-512}.png`（`scripts/gen-pwa-tab-icons.py` 由 pageIcons.ts 的赛马娘头像批量生成；svg 图标页签与未生成页签回落 `/pwa/icon-*.png`）。**新加页签或换头像后重跑 `python scripts/gen-pwa-tab-icons.py`，且手机走组网/隧道拿 dist-web 时要 `npm run build:web`**。公网穿透 Host 仍只允许 feudal3d manifest（其它 404，保住「公网仅 Feudal3D」）。静态 `/manifest.webmanifest` = 菜单主页兜底。
- **手机安装页面为独立 App（PWA）**：每个页面一个稳定入口：Feudal3D = `https://feudal.ifree.page/app/`，E-Hentai = `https://feudal.ifree.page/eh/`，考研数学 = `https://feudal.ifree.page/kaoyan/`（Edge「添加到手机」/ Chrome「安装应用」）。外壳全屏 iframe 嵌当前穿透的 `/?initialTab=<tab>`。加新页面：在 `infinityfree_pwa/pages.json` 加一条 → `python3 scripts/gen-pwa-icons.py infinityfree_pwa/<dir> <文字> "#色" cube|book` → `node scripts/build-ifree-pwa.mjs` → `node scripts/deploy-ifree-pwa.mjs <dir>`（需 `IFREE_FTP_USER/PASS`）。已发布的 dir 不要改名（= manifest id）。共享外壳在 `infinityfree_pwa/_pwa/shell.inc.php`。
- **考研数学/Feudal3D 局域网固定入口（不走穿透）**：`scripts/sync-lan-gist.mjs` 每分钟探测本机 LAN IPv4，把 `lanUrl=http://<ip>:5173` 写入 InfinityFree `latest.json`（有 GitHub token 时也补写 Gist；FTP 凭据从 `.local/ifree-todo.json` 或 `IFREE_FTP_*` 读）。`/kaoyan/`、`/app/` 外壳发现 `lanUrl` 后做**顶层 302 跳转**到 `http://<ip>:5173/?initialTab=kaoyanMath|feudal3d`，实际流量走局域网不走 Cloudflare/Tailscale；`?mesh=1` 强制旧组网 iframe。主页所有 `mesh-tab`/`mesh-svc` 条目的 PHP 解析也会优先用 `latest.json` 的 `lanUrl`/LAN host，同步失败才回退 mesh；浏览器手动覆盖配置已升 v2，旧 mesh 选择不会覆盖新链接。「考研数学一」「Feudal3D」按钮仍指 `/kaoyan/`、`/app/` 固定入口。注意 HTTPS 外壳不能 iframe HTTP 局域网地址（mixed content），所以必须顶层跳转。注册/重注册后台同步：`powershell -ExecutionPolicy Bypass -File register-lan-gist-task.ps1 -Test`（计划任务 `ts-assistant-lan-gist-watch`）；手动同步 `npm run sync:lan`。
- **feudal.ifree.page 静态菜单主页**：源码 `infinityfree_feudal_index.php`；本地 `src/rootTabs.ts` 菜单/入口/图标有改动时必须同步这个 PHP 并运行 `npm run deploy:ifree-index`（脚本自动补传主页引用但远端缺失的 `public/page-icons`；凭据从 `IFREE_FTP_*` 或 `.local/ifree-todo.json` 读）。首页第一栏「今日日程」：公网 PHP 读服务器 `today-schedule.json`（`scripts/sync-lan-gist.mjs` 从本机 `<my_data>/daily_schedule/YYYY-MM-DD.json` FTP 同步，内容变才上传）；本地 `localhost:5173/` 的 `MenuHomePage.tsx` 同栏直读 `/api/daily-schedule`（同源 my_data，不经 FTP）。任务栏不再放日程弹窗按钮，改在主页看/点链进完整日程表页。`todo-task` 直连页是刻意的公网替代入口，不要把 mesh `/todo-task` 重复加回主页。
- **ifree 待办页（公网记任务，不走组网）**：`https://feudal.ifree.page/todo/?k=<key>`，源码 `infinityfree_pwa/todo/`（手写，不进 pages.json/build 管线），部署 `node scripts/deploy-ifree-todo.mjs`（需 `IFREE_FTP_USER/PASS`；key 与 FTP 凭据存 `.local/ifree-todo.json`，`infinityfree_pwa/todo/key.php` 由脚本生成、gitignore）。数据 = 服务器 `todo-data.json`（.htaccess 挡 HTTP 直读）。**本机到 web 前端（185.27.134.133）经移动宽带的国际路由常断、FTP（.11）正常**——所以 chat-proxy 侧读写一律走 FTP（`server/ifreeTodo.mjs`）：每天读一次，非空逐条投任务栏铃铛 `/api/taskbar-notify`（一天只投一轮，`.local/ifree-todo-state.json` 记日期，拉失败下轮 30 分钟重试；内容不清空就天天提醒；**铃铛队列里还没消掉的同款待办跳过不重复投**（2026-11-27 去重，不然用户不点消队列每天复制一份越堆越长））。`GET /api/ifree-todo` 给带 key 的页地址+当前任务（任务栏菜单「待办页」打开用），`POST /api/ifree-todo` {tasks} FTP 覆盖写。FTP 凭据本机记录在 `python-tools/db_sync/api_db_proxy.php` 的 DB_PASS。
- **ifree 待做任务页（/todo-task/，带图片/待确认的富任务列表）**：`https://feudal.ifree.page/todo-task/`，源码 `infinityfree_todo_task/`（手写不进 build 管线），部署 `node scripts/deploy-ifree-todo-task.mjs`（同一份 FTP 凭据）。2026-12-03 起有服务端同步：`api.php`（GET 读 / POST JSON {tasks} 覆盖写）存同目录 `todo-task-data.json`（.htaccess 挡直读），**图片 dataURL 不进服务端只留各浏览器 localStorage**；app.js 开机拉服务端为准、本地多出来的补传、每次保存 400ms 防抖 POST，改 JS 后记得 bump index.php 里的 `?v=`。chat-proxy 侧 `server/ifreeTodoTask.mjs` 每 30 分钟 FTP 轮询这个 json，**新出现的未完成任务**投任务栏铃铛 `待做：<标题>`——按任务 id 记 `.local/ifree-todo-task-state.json` pushedIds 一条只投一次（已在铃铛队列未消的同款标题也跳过），投前已完成的不投。注意页面和 api 都没鉴权（ obscurity 裸奔，与 `/todo/` 的 key 制不同）。
- **ifree 内容粘贴页（/content-paste/，多机共享剪贴板墙）**：`https://feudal.ifree.page/content-paste/`，源码 `infinityfree_content_paste/`，部署 `npm run deploy:ifree-content-paste`（同份 FTP 凭据）。文字与图片统一成 `items[]` 卡片，多列网格、新粘的 `createdAt` 最大排最上；`api.php` + `content-paste-data.json`（**.htaccess 挡直读**，**图片 dataURL 一并同步进服务端**，单图约 2MB 上限）覆盖写，开机拉服务端为准、本地多出来的补传、400ms 防抖 POST，前台可见时每 20s 轻量拉一次。无鉴权。改 JS/CSS 后 bump `index.php` 的 `?v=`。
- **安卓 APK**：两类。Feudal3D 全量离线包见 feudal3d 仓库；**工作助手离线包**在 `apk-kaoyan/`（考研数学，Capacitor 打包整份 web 构建：`npm run apk:release` = vite build 烘 `VITE_CHAT_API_URL`（默认探测局域网 :8787）+ `VITE_DEFAULT_TAB=kaoyanMath`（打开即停考研数学页）→ 裁剪 www 大资源（3D chunk/occt wasm/贴纸，控制 ≤10MB）→ cap sync → gradlew）。**手机本地题库**（`src/kaoyanLocalBank.ts`，IndexedDB）：App 联网拉题库时整包镜像到手机，断网后翻题/做题/看解析纯离线（页头黄条提示同步时间）。**手机直连出题/批改**（`src/kaoyanDirectGenerate.ts` + `src/kaoyanDirectConfig.ts`）：OpenAI 兼容三件套（base/key/model）唯一来源 = App 内「API 设置」卡手动填的**列表**（localStorage `kaoyan-direct-llm-configs`，只存这台手机不上传；同签名覆盖升级本地数据保留，旧版单条 `kaoyan-direct-llm-config` 自动迁移）。**APK 内置免费兜底（v1.14~v1.15 烘过，v1.16 起默认关闭）**：构建脚本仅在 `KAOYAN_BAKE_BUILTIN=1` 时烘 `VITE_KAOYAN_BUILTIN_CONFIGS`（JSON 数组，op key 构建时从 `~/.zcode` provider_config 读——key 只进包不进仓库，但包公开下载 = key 随包公开，用户怕泄露要求不烘）；模型基线 = 相邻 `../feudal3d/server/feudal3dAiChat.mjs` 的 `FREE_MODEL_PREFERENCE`（正则从源码抠，抠不到用脚本内副本），构建时对照实时 `:free` 列表过滤下架款 + 追加偏好外的免费视觉模型；`vision:false` 的带图请求自动跳过不白试。生效顺序 = **手动配置优先 → 内置免费兜底**（`resolveDirectConfigs` 拼接，「API 设置」卡里内置项只读标「免N」）；不烘包时 App 没有内置配置，手机用「导入文本」导 md 配置（`E:\code\kaoyan-bank\api-keys-免费.md` 现成）。`chatOnce` 按列表顺序逐个尝试、一个失败自动退下一个，返回实际用成功的配置记 model。出题走 `directGenerateKaoyanQuestion`，批改走 `directCheckKaoyanWork`（草稿文本+手写截图 image_url，需视觉模型，提示词与 server checkKaoyanWork 同步），均 CapacitorHttp 免 CORS，失败回落电脑接口；题目落手机镜像库 id=local_*。配置 UI = `KaoyanQuizPage` 页头「API设置」按钮 → `KaoyanApiSettings.tsx`，卡里还有「导入文本」（v1.15 起）：粘贴 `base=/key=/model=` 三行一条的配置文本/md，经 `parseDirectConfigsText`（kaoyanDirectConfig.ts，按字段名归组配对）批量进手动列表。导入题库仍要连电脑。kaoyan 页所有 fetch 已统一走 `getChatProxyOrigin()` 前缀（`KaoyanQuizPage.tsx` / `KaoyanScratchPaper.tsx`，桌面/隧道同源行为不变）。`src/chatProxyUrl.ts` 的 `isCapacitorNative` 分支：App 内不走 webview 同源/Gist；`server/chat-proxy.mjs` 入口对 `/api/*` 统一放 CORS（Capacitor 跨域需要）。产物发到 Gitee 发行版：`npm run apk:publish`（主仓库 `scripts/publish-apks-gitee.mjs`，feudal3d + kaoyan 两个 APK 挂 `feudal_1/code` 的 `apks` 发行版，直链 `.../releases/download/apks/kaoyan.apk`，同名自动覆盖；凭据 `E:\code\gitee_token.txt`）。**注意 Gitee 按文件魔数嗅探 Content-Type**（APK 本身是 zip），附件强制下发 `application/zip`，上传时显式带 `application/vnd.android.package-archive` 也无效——部分浏览器按 MIME 存成 `.zip`，改回 `.apk` 即可安装（v1.15 实测确认无法服务端修正）。InfinityFree `htdocs/apk/` 上传链已弃用；续连页 `infinityfree_feudal_index.php` 的 APK 入口已改指 Gitee 发行版。签名 `apk-kaoyan/android/kaoyan.keystore` + `keystore.properties` 不入库（密码与 feudal3d keystore 相同），**备份好，丢了无法覆盖安装**。
- `run-electron.bat` 打包版已弃用，不要运行（Electron 主进程代码仅作遗留保留）；改渲染端代码也不必 `build:web`。
- **手机来电/短信/App 通知上任务栏（SmsForwarder）**：安卓装 SmsForwarder（短信转发器，pppscn/SmsForwarder，Gitee 镜像 pp/SmsForwarder），发送通道加 Webhook → POST `http://<电脑IP>:8787/api/sms-forwarder`。chat-proxy 端点收默认 form（from/content）或 JSON（{"from","title","content"} 或整段 {"text"}），拼成 `[手机] …` 投 `/api/taskbar-notify` 队列（任务栏铃铛弹出来），历史落 `相关文档/设计笔记/phone-events.jsonl`。前提手机与电脑同网（防火墙已有 kaoyan-apk 8787 放行规则）；手机不在局域网可让手机走 Tailscale 打 `http://<tailscale-ip>:8787`。
- 已下线模块：SW 命令页面（swCommands）、PA Agent 页面（工具本体在 `E:\别人的code\PA_Agent`，部署笔记见原仓库 `PA_AGENT_DEPLOY.md`）、KiraAI / Kira 对话页面与后端控制。

## 文件浏览器

- 「文件浏览器」页（`src/FileBrowserPage.tsx`）内嵌 dufs 网页文件浏览器（`../python-tools/bin/dufs.exe`，端口 8788，只读浏览/下载）；服务没跑时页面走 `POST /api/file-browser`（`server/dufsWeb.mjs` ensureDufsWeb）自动拉起，日志 `.local/dufs-web.log`。
- dufs 服务根 = `../python-tools/bin/dufs-root`（运行时产物，gitignore）：里面是**每个盘一个 junction**（C → C:\、E → E:\，ensure 时自动补齐，Node `symlinkSync(..., "junction")`），网页路径 `/<盘符>/<路径>`，如 `E:\code\a` = `/E/code/a`。
- 顶栏地址框粘贴即跳（`src/fileBrowserAddress.ts` fileAddressToDufsPath）：普通盘符路径、`file:///` 链接、资源管理器「搜索结果」`search-ms:` 地址（取 `crumb=location:` 解码）、dufs 链接全收；iframe 主机跟随当前访问主机（局域网手机直连也能看）。

## Devin 会话总览

- 常用里的「Devin」= `devinDashboard` 页（`src/DevinDashboardPage.tsx`），内嵌兄弟仓库 `../devin-dashboard` 的本地+云端会话总览；原交互页改名「Devin CLI」并放在工作流组。
- 监控组里的「服务监控」= `serviceMonitor` 页（`src/ServiceMonitorPage.tsx`），复用同一个 devin-dashboard 的 `#services` 视图，监控开机任务、常驻守护、按需伴随端口/进程、boot-status.log 与 devinwatch 快照。
- `POST /api/devin-dashboard`（`server/devinDashboardWeb.mjs`）会在 8817 未就绪时拉起 `../devin-dashboard/server.mjs`，日志 `.local/devin-dashboard.log`。
- iframe 必须走 chat-proxy/Vite 的 `/devin-dashboard-proxy/` 反代，不要直连 `127.0.0.1:8817`：手机/组网访问时 127.0.0.1 会指到访客自己的设备。反代特意不用 `/devin-dashboard/`——那是 React 页签自己的地址。devin-dashboard 前端资源与 API 路径保持相对路径，就是为了支持这个子路径反代。

## OpenCode 会话总览

- 常用里的「OpenCode」= `opencodeDashboard` 页（`src/OpenCodeDashboardPage.tsx`），内嵌兄弟仓库 `../opencode-dashboard`（`@opencode/sdk` 在进程内跑 OpenCode，端口 8819）。
- `POST /api/opencode-dashboard`（`server/opencodeDashboardWeb.mjs`）会在 8819 未就绪时拉起 `../opencode-dashboard/server.mjs`，日志 `.local/opencode-dashboard.log`。
- iframe 走 chat-proxy/Vite 的 `/opencode-dashboard-proxy/` 反代，不要直连 `127.0.0.1:8819`（手机/组网时 127.0.0.1 是访客设备）。Vite 配置里有对应 proxy，chat-proxy 里有 ensure + proxy 路由；改完 Vite 需重启 vite 任务。
- 开机由 `start-on-boot.ps1` 的 `Start-OpenCodeDashboard` 预启动 8819（`scripts/ensure-opencode-dashboard.mjs`），只预启动、不自动开浏览器；页面自己也会按需拉起。

## Feudal3D

建模源码在同级仓库 `../feudal3d`（code 的子模块，`npm run dev` 单独开在 5183，不依赖本仓库）。本仓库 `src/Feudal3d*`、`src/feudal3d*` 只再导出那边的文件，页签仍从这里进。改功能改 `feudal3d` 仓库。

## FeudalWorld / Endfield

角色世界源码在同级仓库 `../feudalworld`（code 的子模块，2026-12-03 拆出）。本仓库 `src/endfield/*`、`src/feudalworld/*`、`src/EndfieldPage.tsx` 只再导出那边的文件，页签仍从这里进；改功能改 `feudalworld` 仓库。服务端接口（`/api/endfield/*`、`/api/feudalworld-*`）仍在本仓库 `server/`（endfieldStore、endfieldMotionImport、feudalworld*.mjs；`feudalworldResidentIdentity` 跨仓读 `../feudalworld/src/feudalworld/residentSkills.json`）。页面级验收测试（playwright `tests/*-ui.mjs`，打 5173 或 `FEUDALWORLD_TEST_ORIGIN`）与 exe 打包（`npm run exe:feudalworld`，吃 dist-web）留在本仓库；独立试玩版与纯逻辑单测在 feudalworld 仓库（`npm run dev` 5193 / `npm test`）。vite fs.allow 已含 `../feudalworld`。

## Feudal3D F3D 工程（会话识别）

- 用户说的 **F3D** 通常指 Feudal3D 装配工程，磁盘格式是 `C:\my_data\feudal3d_projects\*.f3d.json`，不是 SolidWorks 原生 `.f3d` 文件。
- 当前最近打开的总装工程从 `C:\my_data\feudal3d_recent.json` 确认；`feudal3d_last.json` 只记录最后编辑的工作区/零件状态。
- 装配、组件与配合数据在 `.f3d.json` 的 `components`、`parts`、`mates` 中；处理配合时先确认当前/最近工程、目标组件实例与接触面，再保存到原工程。
- **用脚本生成/改造 F3D 工程前先读** `feudal3d-assembly-build-notes.md`（装配出图 SOP、transformSI 坐标约定、manifold 轮廓踩坑、行星轮系相位速算、报错速查）；钣金向改造读 `feudal3d-extrude-to-sheet-notes.md`。生成脚本范例：`scripts/build-planetary-gearbox.mts`（行星齿轮减速器）、`build-fourbar.mts`（四杆）、`build-bench-vise.mts`（台虎钳）。

## Feudal3D 草图选中

- 指针或手柄准星移到图形中点附近（鼠标约 24px、粗指针约 32px）就自动亮起：选中高亮、中心圆点、尺寸都出现，**不必先点轮廓线**。中点按图形算：圆/矩形/方管/六角/链轮用自身中心，折线轮廓用包围盒中心。
- 这是临时选中。指针离开中点大约 140px（粗指针 180px）后取消；还停在尺寸标注上则保持，方便去改尺寸。点中尺寸、或在中点按下，变成正式选中，移开不再消失。
- 中点按下可直接拖中心手柄。已经正式选中别的图形时，移到另一个中点只预亮（浅黄轮廓 + 中心点），不抢走当前选中；按下才换成这一个。
- 手柄：准星对准中点按 A，同样选中。临时选中时右上角删除按钮先不出现（避免一闪而过）；正式选中后才显示。Delete 键在临时选中时仍然有效。
- 实现在 `src/feudal3dEngine.ts`：`refreshCenterHover` / `centerArm`（临时选中）、`centerHover`（已有正式选中时的预亮）。

## 「AI 工作流程」编号手册

- 「AI 工作流程」列表 = 本仓库 `scripts/sw-ai/` 下以编号命名的手册（`NN-*.md`，如 `06-mate-clone.md` = 滚筒-链条配合复制）。Electron「AI 工作流程」页的「同步流程到 ZCode」按钮把页面流程定义导出为这里的 `NN-*.md`；带 `<!-- hand-maintained` 标记的是人工维护手册，导出时跳过。
- 用户说「**执行 AI 工作流程 N**」→ 读取对应编号文件，按手册逐步执行。每个 tool 节点按「执行方式」分发：SolidWorks 用命令桥 action；Blender 用节点指定的 HTTP 服务（mod 制作相关已拆到 `mod-making` 仓库）；Python / UE / 系统命令按指定工作目录和参数执行；Agent 节点用当前会话对应工具。「AI 核对」节点由 AI 看图裁决。
- **命令号 90 · 写成 `#90`** = 代码对话记忆（本仓库 `ai-tools/` 目录，由 ZCode `/duihua` 维护），手册 `scripts/sw-ai/90-code-chat-memory.md`。用户写出 `#90`，或说「命令 90」「执行 AI 工作流程 90」时先读该文件，不要把 `#90` 当成新指令。不要用 `§`（键盘打不出）。编号 1–5 已废弃不回收，7 起留给其他流程，90 固定给这条。
- **SolidWorks tool 步骤执行入口**（前提：Windows，SolidWorks 已打开且 `cad-sw-plugin` 仓库的 sw_plugin 已加载，命名管道 `my_c_sw_command_bridge_v1` 可用）：

  ```bash
  npx tsx --input-type=module -e "import {pipeRequest} from 'E:/code/ts-assistant/scripts/sw-ai/pipeBridge.js'; console.log(JSON.stringify(await pipeRequest({action:'list_assembly_mates', latestInserted:true}), null, 2))"
  ```

  桥接协议、全部 action 与参数见 `scripts/sw-ai/swBridgeSkill.md`。
- **执行必须打调用日志**：`pipeRequest` 每次调用自动落盘 `E:\my_data\ai_workflow_runs\calls.jsonl`（`scripts/sw-ai/runLog.ts`）。执行编号流程时参数里带 `_wf: {num:N, step:"...", note:"..."}`；流程开始 / AI 核对结论 / 结束摘要用 `logWorkflowEvent`（`scripts/sw-ai/runLog.js`）打点。
- 配合面/拟用面预览历史存在 `E:\my_data\mate_face_visuals\`，GLB 可 `npx electron scripts/render-mate-face-visual.mjs` 离屏渲染成 PNG 对照图。

## AI 聊天页

- 「AI 聊天」（`src/AiChatLitePage.tsx` + `server/chatLiteHarness.mjs`）**固定走 game-buddy 陪玩 AI**（2026-01 起 GLM/Cursor CLI 后端与后端选择框已删除，`/api/chat-lite` 无视 `backend` 字段、不需要 `recent`——陪玩自己带记忆）：chat-proxy 先把截图文件读成 base64，POST 本机 `8797 /api/chat`；没在跑会经 `ensureGameBuddyForChat` 拉起并等就绪。回复使用 game-buddy 的人设/滚动上下文/话题台账/音乐命令/Devin 派遣，网页显示中文字幕，同一回复仍走陪玩字幕+TTS。改这条链要同步跑 `cd ../game-buddy/app && python selftest.py` 和 `npm run build:web`。

## AI 记忆库

- AI 记忆库 = `C:\my_data\ai_memory\memories.jsonl`，一行一条 JSON：`{"id","ts","source","ai"|"user","title","content","tags":[]}`。「AI 记忆库」页负责查看、搜索、增删改。
- 用户说「记住…」或出现值得跨会话长期记住的事实时，主动加一条：

  ```bash
  npx tsx scripts/ai-memory.ts add "一句话标题" "详细内容" --tags 关键词1,关键词2
  ```

- 回忆/检索：`npx tsx scripts/ai-memory.ts find 关键词`（`list` 全量，`delete <id>` 删除）。
- 应用内「AI 聊天」已接入：聊天 system 自动带相关记忆节选，助手有 `memory_add` / `memory_find` 工具，与上面同一份文件。
- **代码对话记忆 · 命令号 90 · 写成 `#90`** = 本仓库 `ai-tools/` 目录（AI 工具仓库 · 记忆代码库，流程与格式见 `ai-tools/README.md`）：对话原文以 TypeScript 伪代码存在 `ai-tools/memory/*.ts`，由 ZCode 的 `/duihua` 命令记录——**只记以 /duihua 开始的对话**（2026-10-27 前旧名 /takeover），每轮结束由 AI 把原文写回同一份文档并在本仓库 git commit。ts-assistant 内不再自动记录（2026-10-27）：「AI 对话」页签与 `server/codeChatMemory.mjs` 已删除；「代码记忆库」页保留为只读查看（`/api/code-chat-memory` 现由 `server/aiToolsMemory.mjs` 提供，读 `ai-tools/memory/`）。`/duihua` 命令正本在 `ai-tools/command/duihua.md`（活文件 `~/.zcode/commands/duihua.md`，改完同步）。手册 `scripts/sw-ai/90-code-chat-memory.md`。和上面的 JSONL 记忆库是两份东西。回复里不要向用户说明正在记录。不要用 `§`。

## 日程表

- 「日程表」页读 `C:\my_data\daily_schedule\` 下 `YYYY-MM-DD.json`，页面 15 秒自动重读。「当期目标」列表存同目录 `goal.json`（`{"goals":[...],"links":[{title,url}]}`），日程弹窗头部逐条徽章展示（点击就地改，清空=删，+ 新增），底部渲染 links 直达按钮（经 `openExternalUrl` 桥交默认浏览器）；接口 `GET/PUT /api/schedule-goal`，PUT 只传一边时另一边保留。用户说「**生成今天日程表**」→ 按当天日期整体写入该 JSON：ZCode 会话 `generatedBy` 写 `"zcode"`；**陪玩 AI**（game-buddy `schedulectl.py`）在回复末尾 `<schedule>JSON</schedule>` 经 `PUT /api/daily-schedule` 写入，`generatedBy` 写 `"game-buddy"`，重写时按 start+title 保留用户已勾选的 `done`。
- 格式：`{"date","summary","generatedBy","generatedAt","items":[{"start":"HH:MM","end":"HH:MM","title","category":"study|exercise|life|fun|other","note","done":false}]}`。不要动 `done`（用户勾选状态）。
- 页面双通道：Electron 端直读磁盘；**浏览器 web 版走 chat-proxy(8787) 的 `/api/daily-schedule`**（GET `?date=` / PUT）。应用以 web 版为主。
- 默认作息模板：上午线性代数 + 概率论、下午机器学习 + 散步一小时、晚上看动漫 + 约会大作战 galgame。用户日常偏好：喜欢日漫（尤其后宫/恋爱喜剧/galgame 改编）和约会大作战 galgame，推荐动漫时按这个口味来。

## B站消息提醒

- `server/biliMsg.mjs`（2026-11-13）：chat-proxy 常驻轮询 B站私信（`api.vc.bilibili.com` 的 `session_svr` `single_unread`+`get_sessions`；注意 `msgfeed/unread` **不含**私信）+「回复我的」「艾特我的」（`/x/msgfeed/reply|at`）。有新消息 → game-buddy 8796 `{"cmd":"bili_msg","text":"摘要"}` → autochat GLM 人设提醒（字幕+津风朗读）；陪玩不在线按 `settings.auto_start` 拉起，拉不起攒 pending 上线合并补播。**离线热键桩（2026-11-13）**：chat-proxy 启动时拉起 `game-buddy/app/hotkey_stub.py`（`startGameBuddyHotkeyStub`，60s 巡检）——陪玩不在线时桩接管 Ctrl+Alt+G，按下弹 `app/history_viewer.py` 只读历史窗（不启动陪玩服务）；陪玩在线桩让位，本体 hotkey_loop 重试抢回。
- 凭证 = 扫码登录存 `.local/bili-msg.json`（含 refresh_token，官方 cookie 刷新流程已内置约6h一查）。扫码页 `http://localhost:8787/api/bili-msg/login`，状态 `GET /api/bili-msg/status`，全链路自测 `POST /api/bili-msg/test`。
- 过滤：只报真人私信（`msg_source` 白名单 0/1/2/3/4/7，官方推送/自动回复/系统会话不算）；首次轮询只记基线不报历史未读；私信去重用 `session_ts`（微秒）——`msg_key` 超 JS 安全整数别碰。

## 股票页（已迁出）

- 股票功能（股票行情 + 买卖模拟 + 模拟仓 + 经验记录 + AI自选跟盘账本展示）已整体迁到 **`E:\code\stock-sim-qqbot\web/`**，独立 Vite 应用（`cd web && npm run dev`，端口 5174），不再依赖本仓库；本仓库 `src/stock/`、相关 Vite 代理、chat-proxy 的 `/api/stock-experience`、`/api/self-sim-ledger`（原 `vite-self-sim-ledger.ts`）、`/api/stock-sim-detail` 及 Electron 侧 `stock:*` IPC 已随迁移删除。
- 用户说「记住股票经验…」→ 去 stock-sim-qqbot 仓库改 `web/src/stock/experience.json` 加一条并 commit + push；不要写到 `C:\my_data\ai_memory`。

## 监督代理

- 「监督代理」页（菜单 → 监控）：按钮启动、**默认不启动**，启动后每 10 分钟全屏截图交给 AI 分析「用户在干嘛」；重启 chat-proxy 后自动回到未启动。实现看 `server/supervisorAgentControl.mjs`。
- 模型**强制 grok-4.7 @ rab**（2026-09-30 用户拍板，不要换）。

- plainCompletion 支持 `provider=<供应商名>`（2026-12-05，chat-proxy.mjs pickUpstreamChatChain）：wawa/rabit/gongyi 等 providerRules 里的名字，该供应商整条 modelOrder 链优先、其余回退；入口 DEEPSEEK_API_KEY 检查同步放行。背景：zcode GLM Coding Plan key 429（1309/1113）时 free 池垃圾模型（flint 慢、scaledown 坏）堵死回退链实测 267s，game-buddy 点名 wawa 后 5-44s 出结果。
- **`provider=opencode-go`（2026-12-14，用户「模型用 opencode 不用第三方」）**：`pickUpstreamChatChain` 开头专门分支——provider 是 `opencode-go` 或 `opencode` 时**只回 OpenCode Go 一家**（`https://opencode.ai/inference/go/openai/v1`，模型取请求 `model`、缺省 `deepseek-v4.1-flash`），**不掺 wawa/rabit/免费池兜底**；为了扛网络抖动排两条同源候选（fetch failed 自动重试一次，仍然只有 OpenCode）。Key 只读本机 OpenCode 登录态 `~/.local/share/opencode/auth.json` 的 `opencode-go.key`（env `OPENCODE_GO_API_KEY` 优先），不复制不落库；没 Key 直接报错。网关要求带 `x-opencode-session` + 自家 User-Agent（缺 session 直接 400），走 chain entry 的 `extraHeaders`，`completeChatPlain` 会合并。不透传 `reasoning_effort`（思考型模型对陌生值敏感）。实测：文本 1.4~2.7s、带图也能看图（`deepseek-v4.1-flash` 视觉可用）。**game-buddy 本机 config.json 已切 `ai_provider=opencode-go` + `chat_model=deepseek-v4.1-flash`**（陪玩全链路 = 纯 OpenCode）；改 provider 要重启陪玩进程。

## 模型设置（出题 / 日奈 / 剧情 / Ollama / LM Studio）

- 「模型设置」页（菜单 → 设置）：配出题（考研三页共用）、日奈剧情与自定义剧情的模型 + 本地 Ollama / LM Studio 服务地址。出题三页按钮行、日奈页顶栏、自定义剧情页顶栏有同样的下拉，改的都是同一份服务器配置 `C:\my_data\model_settings\model-settings.json`（`/api/model-settings` GET/PUT，实现 `server/modelSettings.mjs`）。
- 选择格式 `{provider:"default"|"ollama"|"lmstudio", model}`：default 空 = 原默认链（出题 = 可用性降级链，日奈/剧情 = `~/.config/hina-story/ai.json`）；default 带模型 = 把默认链路钉到该模型；ollama = 本地 Ollama `/v1/chat/completions`；lmstudio = 本地 LM Studio `/v1/chat/completions`（均无需密钥）。LM Studio 地址单独存 `lmstudio.baseUrl`（默认 `http://127.0.0.1:1234`，粘贴带 /v1 的地址会自动剥掉），模型列表探测走 `/v1/models`（`probeLmstudio`）。前端 API 封装 `src/modelSettingsApi.ts`，下拉组件 `src/ModelPicker.tsx`（page: quiz/hina/story）。
- 模型名统一带供应商标注：下拉显示 `rab · glm-5.2` / `本地Ollama · xxx` / `LM Studio · xxx`；出题返回与缓存里的 model 字段为 `供应商:模型`（如 `rab:glm-5.2`）。供应商从 `~/.zcode/v2/provider_config.json` 按 baseUrl 匹配 providerName（出题链取 rab 规则，日奈/剧情按 ai.json 的 baseUrl，读不到显示「云端」），实现见 `server/modelSettings.mjs` 的 providerLabelForBaseUrl。

## 自定义剧情对话

- 「自定义剧情」页（菜单 → 知识库，`src/CustomStoryPage.tsx` + `src/customStoryStore.ts`）：参考日奈剧情工坊的 AI 演绎——剧情卡（标题/简介/世界观/角色设定/用户扮演/开场白/附加指令）自己写，每张卡下多条会话；流式对话、重新生成、让 AI 开场、消息编辑/删除、查看系统提示、导入导出 JSON。数据在 localStorage `customStory.state.v1`（App/浏览器本地），不存服务器。
- AI 请求走 `POST /api/story/chat`（`server/customStory.mjs`，OpenAI 兼容转发 + SSE 透传，max_tokens 对本地模型抬下限 6000 同 Ollama 逻辑）；`GET /api/story/status` 给页头连接状态。模型用「模型设置」story 节的选择（与日奈独立但默认链同一份 ai.json）；本地选 `ollama:`/`lmstudio:` 即直连本机服务，LM Studio 要勾「Serve on local network」手机才连得上。
- **剧情对话 APK** 在 `apk-story/`（`npm run apk:release`，`VITE_DEFAULT_TAB=customStory`，appId `com.feudal.story`，流程同 apk-kaoyan：vite build → 裁剪 → cap sync → gradlew）；发布 `npm run apk:publish` 挂 Gitee apks 发行版 `story.apk`。签名复用 kaoyan.keystore 同一把钥匙（改名 story.keystore，不入库）。
- 草稿纸 AI 批改模型（2026-12-13 用户要求）：改由「模型设置」的 `check` 节决定，**不再跟随出题选择**；默认 `opencode-go:deepseek-v4.1-flash`（OpenCode Go 套餐的 DeepSeek V4.1 Flash 1017，Go 额度内、能看手写截图）。实现在 `kaoyanQuiz.chatWithFallback`：显式 `provider:"opencode-go"` 时**先于视觉兜底链**直连 `https://opencode.ai/inference/go/openai/v1/chat/completions`（必须带 `x-opencode-session` 和自家 User-Agent，缺 session 网关直接 400；`reasoning_effort:"low"` + `max_tokens:8000`，思考型模型 token 不够会回空正文）。Key 只读本机 `~/.local/share/opencode/auth.json` 的 `opencode-go.key`（env `OPENCODE_GO_API_KEY` 优先），不复制不落库；没 Key 或调用失败自动回落到原出题链/视觉链，不挡批改。`resolveSelection("check")` 供批改入口用，出题仍用 `quiz`。自验 `node --test tests/kaoyan-opencode-check.test.mjs`（mock fetch，不联网）。
- 出题/导入拆题跟随出题页的选择（`quiz`）；`chatWithFallback` 的共用方（musicRoom 等）**不读**这份设置，只在显式传 `modelSel` 时生效。
- 出题回退链（2026-11-02）：云端段（rab 降级链 / KAOYAN_* 直连 / 钉选的云模型——钉的仍首选，只试它一个）失败后，自动按 **Wawazz → 招财猫** 逐家回退（任何请求失败都算"不行"，不只额度错误）；一家成功即停，全挂时汇总各段错误。两家的 API 地址 + 模型名存 model-settings.json（「模型设置」页两张卡可改，`QUIZ_PROVIDER_DEFAULTS` 是默认值），API Key 存本机 `.local/quiz-provider-keys/<wawazz|zhaocaimao>.json`（gitignore；`/api/quiz-provider-key/<provider>` GET/PUT，GET 只回 configured + 掩码），没配 Key 的家跳过。**钉选本地 Ollama 不参与这个回退**（不悄悄切云端；带图批改仍落视觉链）。实现 `server/kaoyanQuiz.mjs` chatWithFallback + `server/modelSettings.mjs`；测试 `tests/kaoyan-quiz-failover.test.mjs`（`node --test`，用 MODEL_SETTINGS_DIR / QUIZ_PROVIDER_KEY_DIR 指临时目录，不碰真实配置）。
- **出题/批改钉 gpt-6.1-sol（2026-11-08）**：用户指定出题用 gpt-6.1-sol、批改同款。sol 不在 rab（vip 组 503 model_not_found），在 wawazz 与招财猫两家（均实测 200）。做法：`model-settings.json` 里 `quiz.model` 钉 `gpt-6.1-sol` + 两家 quizProviders 模型都改 sol + `.local/quiz-provider-keys/` 从 provider_config 的 wawa/造成毛 同步了 Key（此前没配，备用服务一直是跳过的）。链路 = rab:sol 秒 503 → wawazz:sol 命中，返回 model=`wawazz:gpt-6.1-sol`。注意 wawazz 的 gpt-6.1-luna 已无渠道（404），别换回去。模型下拉（出题页/模型设置）现在也会列出配了 Key 的备用服务模型（`buildModelOptions` 第 4 参，日奈下拉不带）。
- 手写批改视觉链（2026-11-03）：候选顺序 `KAOYAN_VISION_*` env → provider_config 的 OpenRouter 免费视觉链 → **共用出题主链**（loadRabbit，当前 = `.env.local` GLM 套餐 Anthropic 直连 glm-5.3，实测能看图；模型跟出题同款 KAOYAN_MODEL/主链降级列表）。三者全缺才报「没有可用的视觉模型配置」。实现 `server/kaoyanQuiz.mjs` loadVisionCandidates。
- 手写批改 VISION_MODELS（2026-11-10 实测更新）：`nemotron-3.5-super-vl` → `dots-3-note-preview` → `nemotron-3-nano-omni-30b` → `gemma-4-31b-it`（全 :free，发图均能作答；gemma-4 当日常 429、inkling-2-small 403 不入链）。只放视觉模型——rabbitapi 公益 key 全部免费模型（glm-5.3/kimi-k3/minimax-m3/qwen3.7-flash 等）实测均无视觉能力不进链；付费 key 的 grok-4.7 能看图但烧额度，免费链够用不放。坑：这些模型先推理后答，max_tokens 太小会返回空 content。
- **出题文本链扁平化 + 免费段 + 赢家提首（2026-11-10，用户要求）**：文本链 = 钉选模型 → **免费文本段**（gongyi 公益 key 模型，/v1/models 实时拉 10min 缓存回落 personalModelIds，取前 5 → OpenRouter :free 实时列表取前 3）→ 主链降级列表（未钉时）→ Wawazz → 招财猫。`quizLastGoodFree` 记上次成功的免费候选（url|key|model），下次 unshift 到绝对链首——同 chat-proxy `plainLastGood` 思路，只记免费赢家、付费兜底不抢位；免费候选 120s 超时（`chatOnce` 新增 `timeoutMs`，主链/付费不传维持旧行为）。实测：钉 sol@rab 503 → gongyi 全组当日 403 → `op:recursive/flint-v1.0:free` 命中，第二次调用直接链首 2.3s。实现 `loadQuizTextCandidates` / `loadFreeTextCandidates` / `fetchModelIds`（server/kaoyanQuiz.mjs）。注意：钉选语义变为「pin 只钉主链那一家，挂了免费段先于 Wawazz 接」——同模型跨网关忠实度让位给免费优先。
- 草稿纸「AI 出教学视频」（2026-11-18 起改走 Devin）：`POST /api/kaoyan/teach-video`（chat-proxy）落任务单到 `<my_data>/kaoyan_quiz/video-tasks/`（.json/.prompt.txt/.result.txt）→ `cmd start` 弹可见窗口跑 `scripts/teach-video-window.mjs`。窗口脚本驱动 **Devin CLI 的 `devin acp`**（`D:\Devin\resources\app\extensions\windsurf\devin\bin\devin.exe`，NDJSON stdio）：initialize → `authenticate`（`_meta.api_key` 从 `%APPDATA%\devin\credentials.toml` 的 `windsurf_api_key` 抠，env `WINDSURF_API_KEY` 优先）→ `session/new`（cwd=主仓库根）→ `session/set_mode` bypass 全自动 → `session/prompt`；权限请求兜底自动选 allow，进度经 `session/update` 滚屏。**`devin -p` 走不了——本机没 `devin auth login`，acp 才吃这把 key**；第 4 参数传 `.cjs` 仍可回退旧 zcode 协议。管线本体在 `python-tools/phil_video`（讲题视频，MATH_VIDEO.md 指南）。
- 草稿纸「空白交卷」「看答案」（2026-11-08）：`KaoyanScratchPaper` 顶栏两个按钮——「空白交卷」= 交白卷给 AI 批改（`checkWork(true)`，不发草稿内容，`/api/kaoyan/check` 透传 `blank:true`，`checkKaoyanWork` 跳过空草稿校验并按 0 分批改+讲解正确做法；判错照常自动记「不会做」清单）；「看答案」= 展开参考答案+解析卡。APK 直连 `directCheckKaoyanWork` 同步支持 `blank`。
- 出题带序号与查重（2026-11-03）：每题落盘时分配 seq（当天同科目第几题；appendKaoyanQuestion 串行化防并发覆盖丢题，seq 机制之前落的老题读历史时按文件顺序补算），题目卡与历史列表显示「第 N 题」。generateKaoyanQuestion 出题前读近 30 天同科目历史题干注入提示词让模型避开，生成后再用字符二元组 Dice 相似度比对（normalizeStem 归一化 + stemSimilarity，阈值 0.7，已导出可单测），疑似重复自动重出（最多 3 次；全撞重复时返回最不相似的一题，前端按返回的 dup 字段提示）。
- 出题记录 git 备份（2026-11-03）：每出一题后台把 `<my_data>/kaoyan_quiz/YYYY-MM-DD.json` 镜像进仓库 `data/kaoyan_quiz/` 并 commit + push（实现 `server/kaoyanQuizGit.mjs`：串行、尽力而为，失败只打 `[kaoyan-quiz] git 备份失败` 日志不影响出题；commit 带 pathspec 只提交镜像目录不碰用户暂存，push 前自动 `pull --rebase --autostash`，冲突则 abort 保住本地提交下次再试）。手动全量补同步：`POST /api/kaoyan/sync-git`。草稿/批改（含图片 data URL 大数据）刻意不入库。`KAOYAN_QUIZ_GIT_SYNC=0` 关闭；store/仓库根可用 `KAOYAN_QUIZ_STORE_DIR` / `KAOYAN_QUIZ_GIT_REPO_DIR` 覆盖（测试用），测试 `tests/kaoyan-quiz-git-sync.test.mjs`（`node --test`，指临时 git 仓库不联网）。
- 出题题库 MD 导入 + 文件夹（2026-11-05）：出题页「导入MD」选 md 题库文件 → AI 按题拆分（`server/kaoyanQuiz.mjs` splitKaoyanQuestionsFromMd：长文按空行分块逐块拆、2 路并发、max_tokens 放宽到 8000 经 chatWithFallback 新增的 extraBody 透传）→ 批量落盘当天日文件（`source:"import"`、`origin`=文件名、`folder`=文件夹 id；无 seq、不参与查重与 seq 补算；生成题的「当天第 N 题」只数 AI 生成题）。文件夹存 `<my_data>/kaoyan_quiz/folders.json`（实现 `server/kaoyanQuizStore.mjs` 的 list/create/rename/deleteKaoyanFolder + appendImportedKaoyanQuestions + moveKaoyanQuestion），题目记录靠 folder 字段归属（无字段=未分组；删文件夹题回未分组）。前端题库面板（原历史记录，days 拉满 limit 2000）按文件夹分片浏览，`/api/kaoyan/history` 加 folder 参数（"none"=未分组）；题目卡「所属文件夹」下拉挪题（`POST /api/kaoyan/move`）；导入路由 `POST /api/kaoyan/import-md`（目标文件夹可传 folderId 或 newFolderName，缺省用文件名建新，同名自动复用）。测试 `tests/kaoyan-quiz-import-folders.test.mjs`（`node --test`，存储/AI 全 mock）。
- 草稿纸选择题 A/B/C/D（2026-12-13 用户要求）：`KaoyanScratchPaper` 顶栏按 `question.choices` 出 A/B/C/D 按钮，点一个立刻展开参考答案并在按钮/答案卡里判对错——正确选项字母由 `src/kaoyanChoice.ts` 的 `resolveChoiceKey` 本地解析（支持「A」「（B）」「答案：C」「选 D」「A. xxx」及直接贴选项原文），**不调 AI**；解析不出字母时只显示「已选 X」，不硬判。实现只在选择题有 `choices` 时出现；APK 同组件自动生效。自验 `npx tsx --test tests/kaoyan-choice.test.ts`、`node tests/kaoyan-scratch-choice-ui.mjs`（需 5173/8787 与库里有选项的数学题）。
- **「每日两题」开机互动视频**（2026-11-19）：开机脚本 `start-on-boot.ps1` 的 `Start-DailyQuiz` 在 `<my_data>/kaoyan_quiz/daily/YYYY-MM-DD.done` 不存在时开 `/?initialTab=dailyQuiz`。页面 `src/DailyQuizPage.tsx` 是分段视频播放器：intro 片段 → 暂停节点出题面（KaTeX）→ 「对答案」→ reveal 片段 → 答案解析节点 + 自评「答对/答错」→ correct/wrong 分支片段 → 第二题 → end。6 个通用片段 mp4 在 `phil_video_build/_quiz/`（下划线目录不进「数学视频」列表，复用 `/api/teaching-videos/file` 流），由该目录 `gen_segments.py` 一次性生成（玛丽 TTS + param 课 make_clear 渲染/编码函数；媒体可再生不进 git，换机器要重跑 `py -3.12 -X utf8 gen_segments.py`）。题目来源 `server/dailyQuiz.mjs`：**先 AI 现场出 2 道 medium**（`generateKaoyanQuestion("math",null,"medium")`，导入题库的「综合题」档全是无答案裸题用不了；AI 出题慢所以 GET 首访只回 `pending` 后台生成，前端 3s 轮询），失败回落题库里带答案的「基础/课后题」档。状态 `<my_data>/kaoyan_quiz/daily/`：日文件 + `used.json`（题库已抽 id）+ `.done` 标记；对错结果 `POST /api/daily-quiz/result` 回写。配套草稿纸页（2026-11-20）：`infinityfree_pwa/scratch/` 纯静态页（画笔/橡皮/撤销/清空/存图，笔迹存访客 localStorage，`?v=<日期>&q=<题号>` 一视频一题一张纸），挂在 **`feudalscratch.infy.click/`**（专用域名根目录，用户面板手动建的；FTP 密码≠面板密码、面板登录有 Turnstile 拦自动化，建域名只能用户手动）。部署 `node scripts/deploy-ifree-scratch.mjs feudalscratch.infy.click --root`（专用域名根目录；借别的站时去掉 --root 传 `htdocs/scratch/` 子目录，凭据回落 ifree-todo.json，上次的域名/路径记 `.local/ifree-scratch.json`）。B站互动视频里做不了草稿——stein 选项只能跳分P、不能开网页，`daily_quiz_video.py` 简介模板（E:\tools\biliup）带 SCRATCH_URL 文字链接。页内「题目」面板（2026-11-20 加）：列当天 `q/<v>/q1.png q2.png` 题卡缩略图，点一下或拖到纸面 = 可拖/缩放/关闭的悬浮题卡层（DOM 层不占画布、橡皮擦不掉、存图时合进 PNG，摆放位置也存 localStorage）；题卡由 `daily_quiz_video.py` 的 `upload_cards_ifree()` 在渲卡后 FTP 传到 `feudalscratch.infy.click/htdocs/q/<日期>/`（复用 ifree-todo.json 凭据，失败只警告不挡投稿）。
- **每日两题答案讲解深度（2026-12-04 用户明确）**：`/api/daily-quiz/narrate` 的讲解稿必须把观众当作**连公式都不知道**。每个公式/定理先用口语讲名字、符号含义、直观意思，再讲它从定义或简单变形怎么推出来，然后才准代入题目；禁止只写「由某某公式得」。基础分布的期望/方差、全期望/全方差、机械转化轮系法等也不能当已知。实现提示词在 `server/dailyQuiz.mjs` 的 `buildDailyNarrationPrompt`，目标长度约 1300~1800 日文字。
- **每日题视频拆分与中文字幕（2026-12-04 用户明确）**：数学、机械分开发到两个 B 站长期多P视频；`/api/daily-quiz/narrate` 优先让模型返回 `{"ja":"日语口播","zh":["中文字幕"],"slides":[板书幻灯片]}` JSON，缓存 `narration`/`narrationZh`/`narrationSlides`，若模型只给合格日语稿会自动再做一次中文字幕翻译。ja 低于约 1200 字或 zh 少于成片汉字都不算有效缓存。slides = `[{t:小标题,at:起始zh行号(≥1且递增),lines:[LaTeX公式/要点]}]`（`normalizeSlides` 校验），已有合格缓存稿但无 slides 时走轻量补生成（`buildNarrationSlidesPrompt` 看着 zh 行号出 slides，不重写稿）。`E:\tools\biliup\daily_quiz_video.py` 用 `COLLECTIONS.math/mech` 分别追加 `math_collection.json`/`mech_collection.json`；答案分P按 GPT-SoVITS 分句时间轴（句数不一致时按字幕长度分摊）烧 ASS 中文字幕，板书幻灯片卡渲染 KaTeX 公式随讲解逐页切换（at 对齐字幕时间轴；模型没给 slides 退回字幕分组「讲解 k/N」页，第 0 组停答案卡）。
- **每日两题暂停开关（2026-12-05 用户要求暂停）**：`<my_data>/kaoyan_quiz/daily/PAUSED` 存在时 `start-on-boot.ps1` 的 `Start-DailyQuiz` 直接跳过，不再启动 B 站每日题管线；用户说恢复/开启每日两题时删除该文件即可。
- Ollama 思考型模型（qwen3 等）已做适配：出题带 `reasoning_effort:"low"` + **流式** + max_tokens 8000，日奈 max_tokens 下限 6000——否则思考烧光 token 导致正文为空、非流式还会撞 undici 300s 头超时。实测 0.40.x 上 `think:false` 与 `reasoning_effort` 同传会互相失效，只能传后者。本机 qwen3:4b（CPU 档）出一题约 5 分钟属正常。
- **plainCompletion 上游回退链（2026-11-08，`completeChatPlain`）**：候选按序试、失败（网络/HTTP/120s 超时）自动换下一家，全挂才 500。`provider=zcode`（或 model 以 glm 开头）请求 = GLM（zcode key）插在 providerRules 同网关规则（bigmodel）所在位置 + 默认上游（DeepSeek/视觉链，没配 key 自动跳过）跟其后（2026-11-10 起 GLM 不再钉死链首——用户要求免费模型优先；providerRules 里没有同网关规则时维持 GLM 打头旧行为）；其余兜底 = `~/.zcode/v2/provider_config.json` 里其它 `openai-chat-completions` 供应商（每家最多带 3 个模型、60s 缓存、**同 url+key 才去重**——同网关不同 key 分组额度不同都保留、anthropic-messages 型供应商不进链）。**OpenRouter 例外（2026-11-09）**：免费模型不写死，运行时实时拉 `openrouter.ai/api/v1/models` 取 `:free` 后缀列表（10min 缓存、失败用旧缓存、拉不到才回落 provider_config 里配的模型），带图请求（`messagesUseVision`）只挑 `architecture.input_modalities` 含 `image` 的——陪玩截图识别靠这条。顺序 = providerRules 顺序（2026-11-08 用户指定：OpenRouter 免费 ×3 打头 → gongyi 公益 → 其余；2026-11-10 调整为 op 免费 → bigmodel 位=GLM 落点 → wawa → rabit → gongyi，付费网关只当最后兜底）。供应商兜底不透传 `reasoning_effort`（怕陌生参数被 400）。**HTTP 200 但正文为空也算失败换下一家**（免费模型常见：视觉不支持/内容被吞，否则会把「（无回复内容）」当成功回复）。实现 `pickUpstreamChatChain` / `pickDefaultUpstreamChat` / `loadProviderFallbackProviders` / `openAiCompatChatUrl` / `openRouterFreeModels`（server/chat-proxy.mjs）。实测链（2026-11-09）：GLM → op 动态免费模型（429/空内容自动跳过）→ gongyi 公益 key（rabbitapi，minimax-m3/glm-5.3/kimi-k3，实测可用）→ bigmodel个人（周额度）→ rabit vip（grok-4.7/glm-5.2/LongCat-2.5-Preview，实测可用；vip 组无 sol 系模型）→ wawa gpt-6.1 系。注意 rabbitapi 网关分组差异大：vip/default key 的 luna 系被「仅限 Coding 客户端」拦截或无渠道，**公益 key（providerId `gongyi-rabit`）能正常出文**；商汤/招财猫在 provider_config 里是 anthropic-messages 型不进此链。game-buddy 陪玩（BuddyBrain/aiped 全走 plainCompletion+provider=zcode）由此获得跨供应商回退，本仓库侧零改动。
- **「数学视频」页在线视频清单**（2026-11-24）：除本地成片外，页面还并入 `.local/math-videos-online.json`（gitignored、每次 GET 现读、改文件即生效）里的在线条目，单独成「在线视频」组排在最后。条目格式 `{ "title": "...", "url": "https://...mp4|m3u8", "group": "分组名" }` 或 `{ "title": "...", "bvid": "BV..." }`（顶层可包 `{"items": [...]}`）；`url` 走 video 标签（m3u8 前端挂 hls.js，非 Safari 也能播），`bvid` 嵌 `player.bilibili.com` iframe。接口 `GET /api/teaching-videos` 返回条目带 `source: "url"|"bilibili"` + `url`/`bvid`/`repo:"online"`；本地条目无 `source` 字段。实现 `loadMathVideosOnline`（server/chat-proxy.mjs）+ `src/MathVideosPage.tsx` 的 `StreamVideo`/bilibili 分支。
## 考研公式大全

- 页面「考研公式大全」= `src/KaoyanFormulaPage.tsx`（页签 id `kaoyanFormula`，路径 `/kaoyan-formula`）；公式数据本地内嵌在 `src/kaoyanFormulaMath.ts`（数学一）与 `src/kaoyanFormulaMechanical.ts`（机械设计基础），随 web/APK 打包离线可用，不依赖服务端。
- 出题页「公式大全」按钮经 `src/kaoyanFormulaNav.ts` 写入目标分册并切页；页面支持搜索、折叠、复制 LaTeX、导出 Markdown、打印。
- 自验：`npm run check:formulas`（KaTeX 编译全部公式并查注释反斜杠控制字符）、`node tests/kaoyan-formula-ui.mjs`（需 5173 在跑）。新增页签后已按惯例重跑 `python scripts/gen-pwa-tab-icons.py`。

## FeudalWorld（原「我的空间」）

- 教师知秋与河湾学堂：`src/feudalworld/TeacherClassroom.tsx` 复用原出题页，服务 `server/feudalworldTeacher*.mjs` 读取真实习题/草稿/批改；做题数与生成数分开。视频经 `scripts/feudalworld-teacher-video.py` 适配同级 python-tools 的 `phil_video` 原管线（先读其 `MATH_VIDEO.md`），只生成JSON讲稿，不执行模型输出的代码；详见 `docs/feudalworld.md`。新批改的逐日事件在习题目录 `review-events.jsonl`，不要提交真实草稿、音频或视频。

- 内置轻量场景「河湾小镇（轻量）」在 `src/feudalworld/villageWorld.ts`；碰撞 `worldPhysics.ts` 与完整角色控制器共享。独立试玩 `npm run build:feudalworld` 输出 `dist-feudalworld`，不依赖 API。详见 `docs/feudalworld.md`。
- 场景库里的「方块世界（我的世界）」来自 `../feudalworld/src/feudalworld/minecraft/scene.ts`（无限区块、平滑地形碰撞、`skipHeightfield` 防止四足物理按 ±18000 采样出上千区块）。新增内置场景名要同步 `server/endfieldStore.mjs` 的 `isSceneName` 白名单，否则 `PUT /api/endfield/view` 会 400、轮询会把场景切回去。
- 大模型与场景单独存在私有 `feudal_1/feudalworld-assets`（本机 `E:\code\feudalworld-assets`），不要提交进源码仓库。其他电脑运行 `python scripts/feudalworld-assets.py update --all` 下载更新；默认还原 `C:\my_data\endfield_mods`。资源变更用同脚本 `pack --output E:/code/feudalworld-assets` 后在资源仓库提交推送；保留原模型说明，排除备份缓存。
- 用户所说的 FeudalWorld = `src/EndfieldPage.tsx` 的角色与场景页；页签 id 已统一为 `feudalworld`（独立地址 `/feudalworld-tab`、`?initialTab=feudalworld`；`/feudalworld` 是独立试玩页 feudalworld.html），旧 `initialTab=endfield`、`/endfield`、`/api/endfield/*` 和 `C:\my_data\endfield_mods` 路径保留兼容。
- AI 小伴对话优先走 game-buddy 8809：`AiCompanion.tsx` 以 `context.source=feudalworld` 每 3 秒 POST `/api/game-buddy/aiped-state`（chat-proxy 转发 8809），Ctrl+Alt+G 手工输入和游戏内「对小伴说话」都进同一个 BuddyBrain 上下文；可用身体指令只有 follow/wait/explore/jump。chat-proxy 把该心跳当浏览器游戏活动交给 game-buddy 看守自动拉起/回收；game-buddy 未在线时小伴**不回退本地 LLM**（2026-12-02 起旧 `/api/endfield/companion` 退路已撤，镇民仍走它，与小伴无关），离线心跳照发、等看守拉起后自动恢复。
- VMD 导入在「人物 → 导入 VMD 动作」，后端 `server/endfieldMotionImport.mjs` 校验文件并保存到动作库，同名自动编号。PMX + VMD 是当前支持的动作组合，FBX/GLB 模型的通用骨架重定向尚未实现，不可只改骨名就宣称兼容。
- 动作缓存必须保存原始 VMD 数据；别缓存绑定某个角色后的 AnimationClip。先按当前角色骨名映射原始帧，再用 PMX 原始 bindPose 建动画，避免加载器把上一段动作姿势叠加进新动作。位置控制由 CharacterController 负责，动画根骨只保留竖直起伏。换角色默认选角色自己的跑步/走路动作。
- 骨架可在「人物 → 显示骨架」检查；同页显示动作匹配结果。专项检查：`node --import tsx --test tests/endfield-rig-binding.test.ts tests/endfield-motion-import.test.mjs`。

## 终末地模型进 FeudalWorld

- 从客户端抽出网格再放进「我的办公空间」前先读 `endfield-unpack-notes.md`。原始 `.ab` 交给 AnimeStudio CLI（`--game ArknightsEndfield`，导出 JSON），不要用 UnityPy 重写 CAB 头。模型库目录是 `C:\my_data\endfield_mods\models\<名字>\*.obj`。

## 简易机器人（simpleRobot）

- 页面「简易机器人」= `src/SimpleRobotPage.tsx`，接口 `server/simpleRobot.mjs`：POST `/api/simple-robot`（action: move/sequence/show/snap/aiSay/stop/wifiSave/wifiDeploy/wifiProbe），GET 同路径查连接与角度，`GET ?photo=1` 返回最近一张照片 JPEG。WiFi 输入框只在首次加载播种（`wifiSeededRef`），之后的轮询/刷新一律不覆盖用户正在输入的内容；WiFi 操作的进度/结果/报错内联显示在 WiFi 区块里（`wifiNote`），不再只落页面底部；部署前提示先关视频流。
- **WiFi（电池脱机/视频流）**：板端 `firmware/simple-robot/main.py` 连家里 WiFi 后开 HTTP（默认 8080：`/status` `/snap?preview=1` `/stream` `/move` `/show`）。本机配置 `.local/simple-robot-wifi.json`（gitignore）。流程：USB 插着填 **2.4GHz** SSID/密码 → 页面「USB 部署 WiFi」→ 屏幕第二行显示 IP → 可拔 USB 只留电池；拍照/舵机/写屏优先走 WiFi，不通且 USB 在才退回串口。实时视频优先 WiFi MJPEG；WiFi 不可达时经 `firmware/simple-robot/usb_stream.py` 用 USB REPL 传 base64 JPEG（实机约 4fps），关闭视频后服务端软复位释放相机。视频中不能发其他 USB 命令。DHCP 变 IP：旧地址不通时自动扫局域网写回；也可填固定 IP（`staticIp`/`gateway`，部署进 `wifi.json` 的 `static`）。
- **game-buddy 也在用这块板子**（2026-11-02）：陪玩字幕「闲时看一眼」游戏离线时直连板端 `/snap`（必要时 `/move`，限速 ≤5°/s）拍一张给 GLM 看用户在干嘛；游戏在线时「游戏里巡视」**不碰摄像头**（2026-11-03 起板子整场休眠，调频靠对话：这轮间隔里用户说过话=加快、一句话没有=放慢）。两条共用一条自适应节奏（game-buddy `buddy_cadence`）：挡内（高/中/低）「有」÷2、「没有」×2（游戏里=说过话/没说话，闲时=摄像头在不在）、第一次变化回 20 分钟并自动把挡位切到「中」（旧配置 auto 按中挡，全距「自动」挡已移除）。代码在 game-buddy `app/camera.py`，**不经 chat-proxy**；页面推流时它拿到 503 会自己跳过。任务栏条右侧「AI陪玩 开/关」+「活跃度」（当前多少分钟/小时主动看一次，按 gap 三档配色）+「AI看摄像头」倒计时 = `src/DesktopTaskbar.tsx` 的 `GameBuddyBadges`（共用一份 15s 轮询），读 `server/gameBuddy.mjs` 的 `/api/game-buddy/idle-cam`（透传 game-buddy 8797 `_buddy_status`：`ai_buddy / game_online / busy / gap_sec / activity / next_at / last_seen`）/ `POST /api/game-buddy/idle-look`（往 8796 发 `{"cmd":"idle_look"}` 立刻看）/ `POST /api/game-buddy/ai-buddy` `{on}`（AI陪玩开关，往 8796 发 `{"cmd":"ai_buddy","on":...}`）。**进程级启停（2026-11-11；2026-11-16 改对话窗入口）**：任务栏条上「陪玩程序」手柄图标键 `BuddyPowerButton`（DesktopTaskbar.tsx，亮=在跑）：**点一下 = 弹 game-buddy 对话窗**——在线 `POST /api/game-buddy/chat-input`（往 8796 发 `{"cmd":"chat_input"}`），**没在跑不拉起、点了没反应**（用户 2026-11-16 定；进程拉起交给游戏进程看守/手动 `start_game_buddy.bat`）；**右键 = 进程退出**（`POST /api/game-buddy/stop` → 8796 `{"cmd":"quit"}`）。start 拉 `../game-buddy/start-on-boot.ps1`（spawn 用 `windowsHide:true` 不加 `detached:true`——Windows 下 detached=DETACHED_PROCESS，powershell 无控制台秒退不跑脚本）；对话窗顶部自带 AI陪玩开关 + 「闲时看」应用窗口选择（默认 Edge，正本 game-buddy `idle_watch`），与息屏暂停各层互不冲突。
- **任务栏「重启陪玩」键（2026-12-13）**：`BuddyRestartButton`（DesktopTaskbar.tsx，紧挨「陪玩程序」手柄右侧，圆形箭头图标，在跑时蓝底）→ `POST /api/game-buddy/restart`（server/gameBuddy.mjs）：先往 8796 发 quit 命令，等端口真关掉（最多 20s，没退就报错、不再拉第二个），再走 `start-on-boot.ps1` 拉起；按钮转圈等到 8797 重新在线（最长 45s）。改了 game-buddy 代码用它一键生效；**不调 `noteGameBuddyUserStop`**——重启不算「本局别再自动拉起」，游戏看守照旧。没在跑时点它 = 直接拉起。
- **省电休眠（2026-11-03）**：板端 `/sleep` `/wake`（POST）：休眠=熄 OLED（display off + charge pump off）+ 释放摄像头（`CAMERA=None`，下次 /snap 现建）+ WiFi `pm=PM_PERFORMANCE` modem sleep，HTTP 服务保活、/wake 秒醒；推流中 /sleep 503 拒绝，休眠中 /snap /stream 503（`/status` 带 `asleep`），/show 会先自动唤醒再写屏。发起方是 game-buddy（游戏启动休眠/退出唤醒，见其 AGENTS.md「game_sleep」）；页面「简易机器人」接口卡有「休眠省电/唤醒」按钮（action=sleep/wake，只走 WiFi，透传 502/503）。wifi.json 三个默认全开的开关：`sleep_camera`（false=休眠不释放摄像头；v0.6.2 deinit/reinit 理论会 wedge）、`sleep_pm`、`wdt`。**看门狗**：serve 主循环 uselect.poll(2s) 喂狗 15s，拍照/推流/慢转循环里也喂——摄像头驱动卡死（历史上 capture 拖死整板要 esptool 救）现在 15s 自动复位自愈；副作用：REPL 里 Ctrl-C 停掉 main.py 后 15s 也会被狗复位，属正常。改固件要重新 fs cp main.py + 软复位才生效。
- **边看视频边控（2026-11-01 定稿）**：⚠️ **camera 驱动绝不能进 `_thread`**——实测线程里建 Camera/推流会把整块板子带死（横幅都出不来）。最终架构：**单任务**，推流跑在主循环里，`drain_pending()` 在帧间隙用非阻塞 `accept()` 顺手处理排队的 `/move` `/show` `/status`（`/move` 转头期间画面停几帧，转完恢复；`/stream` 双开 503；`/snap` 流期间 503）。⚠️ **handle() 里给 `STREAM_ACTIVE` 赋值必须 `global STREAM_ACTIVE`**——不声明的话整个函数里它是局部变量，`/status` `/snap` 一读就 UnboundLocalError，30ms 无回复断连（当时只有 /move 能用，找了一下午）。`stream_send()` 分块发送带 1 秒超时 + 1.5 秒总预算 + 零进度检测——对端掉线时阻塞 send 会冻住整块板子。推流结束必须 `SERVER_SOCK.settimeout(None)` 恢复阻塞 accept。`capture_jpeg()` 有 9 秒总预算：摄像头坏（FB-OVF）时单次 capture 约 4 秒，12 次会把单任务板子卡死近 1 分钟，现在快速 500、舵机不受影响。服务端 GET 状态有 `streamVia`（`usb`/`wifi`/null；`wifiStreamActive` 标记，双开 409）；页面 `streamVia==="wifi"` 时解锁舵机/动作列表/屏幕控件（`usbStream` 派生值），拍照/AI 看图仍要关流。
- **USB 串口操作会把板子留在 REPL（2026-11-01 坑）**：任何 mpremote run/exec/fs 都打断 main.py 且不会自动重启 → 板子停在 REPL、WiFi 服务从此失联（曾把临时故障变成"死机"）。修复：`scheduleUsbRestore()` 在 USB 操作（move/show/snap/读角度/USB 流结束）后 4 秒硬复位一次把 main.py 请回来；`.local` 里没配 wifi.ssid 的纯 USB 玩法不重启。
- **WiFi 链路（2026-11-01 结案）**：罪魁是**供电**——充电宝/电池顶不住 WiFi 发射电流尖峰，链路 300ms+ 延迟、反复掉线；换充电宝单独供电后 ping 27ms 链路大好。txpower 8/20 无差别（不是功率问题）、PM 排除、无 IP 冲突。`wifi.json` 可配 `"txpower":2~20`（默认 13），部署 payload 可带 txpower。**camera 现状（2026-11-01）**：充电宝供电下每次 capture `cam_hal: FB-OVF` + "Failed to capture image"，软复位后第一次也挂，舵机/WiFi/HTTP 全部正常——嫌疑：摄像头 FPC 排线（拆外壳装回来后没插好）或电源纹波干扰相机模拟域；先重插排线、再用 PC USB 供电拍照对比。排障顺序：重插 FPC → 换 PC 供电试拍照 → 手机热点贴板子区分 AP 侧。
- **接口发现 / lookOnce（2026-11-02）**：能力清单正本在舵机板 **`http://<板子IP>:8080/info`**（如 `http://192.168.1.50:8080/info`），列 `/move` `/snap` `/show` `/stream` `/status`。本机 `GET /api/simple-robot?info=1` 只是转发板端（不通时本地兜底）。**没有定时巡视**；「看一眼」用手动 `lookOnce`。状态里 `look` 只剩 `busy` + `history`。
- **chat-proxy 兜底（2026-11-01）**：进程顶部挂了 `unhandledRejection`/`uncaughtException` 只记日志不退出——一个游离异常不再带崩全部请求（症状：页面满屏 "Unexpected end of JSON input"）。页面所有 `res.json()` 走 `readJson()`：空响应/非 JSON 给中文人话。**编辑教训：往 `export async function X` 前插代码时，old_string 别用不带 export 的子串——会把 export 关键字让给新函数**（handleSimpleRobot 就这么丢过导出，chat-proxy 起不来）。
- 硬件（2026-10-29 实测联调通过）：ESP32-S3 **N16R8**（16MB flash + 内嵌 8MB 八线 PSRAM），摄像头 24P 排线 FPC 卡座 OV2640。接线表 `models/简易机器人/简易机器人-接线表.xlsx`：屏幕 SDA=1/SCL=21/3V3，舵机 MG90S GPIO14，走 CH343 的**背面 UART 口**传数据（原生 USB 口做调试口时控制台不一定在上面）。接线/运行记忆也存过 Memorix（topic `simple-robot/wiring`）。
- 固件：`micropython-camera-API v0.6.2`（MicroPython **1.27.0**）`ESP32_GENERIC_S3-SPIRAM_OCT`，esptool `write_flash 0x0`；固件与官方原版 v1.27 存 `.local/robot_fw/`（gitignore）。进下载模式用 esptool `--before default-reset` 即可不按按键；注意 BOOT(GPIO0) 按住时每次复位都回下载模式（当时"串口静默"就是它）。
- **摄像头初始化（2026-11-02）**：以前 `Camera()` 不带参数 → 默认 RGB565/QQVGA，再 `reconfigure(JPEG, fb_count=1)`，ctor 就刷 `FB-SIZE: 0 != 38400` / `FB-OVF`，后续帧全空，页面像「摄像头连不上」。正确做法：**构造时就定** `pixel_format=JPEG`、`frame_size=QVGA/SVGA`、`fb_count=2`、`xclk_freq=10_000_000`、`grab_mode=WHEN_EMPTY`、`jpeg_quality=12`（`main.py` / `usb_stream.py` / USB `snapScript` 已对齐）。修好后 WiFi `/snap?preview=1` ≈4KB、`/stream` MJPEG 正常。
- **摄像头硬件故障（2026-11-01，部分已由上面初始化修正）**：拆外壳后曾判排线/卡座问题；若按正确 JPEG 双缓冲初始化仍 FB-OVF/无帧，再查 FPC 金手指、换排线/OV2640。
- **视频流误切 USB（2026-11-01 晚）**：页面「摄像头连不上/黑屏」常见路径：开流前 **900ms WiFi 探测** 误判 → `streamOverUsb` 打断 `main.py` → 8080 挂掉；USB 再报 `Failed to capture initial frame`，`<img>` 却显示「视频流中」。已改：有 `wifi.host` 时**只走 WiFi**（先 `ensureWifiHost`），板端错误/超时**绝不**自动退 USB；仅未配置 IP 才 USB 推流。页面首帧前「正在连接…」，20 秒无画面自动失败。
- **摄像头会卡死整板（2026-11-01 晚复现）**：硬复位后 `/status` 正常，一碰 `/snap` 或 `/stream`（`Camera()`/`capture`）可 **>20s 无响应并拖死 HTTP**（连 `/status` 都超时），需 esptool hard-reset 恢复。与 FB-OVF/排线嫌疑一致。排障：重插 FPC → 复位后先「探测」再开流；卡死就硬复位。
- 摄像头：驱动是 camera-API 的 `Camera` 类（构造传 data_pins/vsync/pclk/xclk/sccb），**引脚布局 = Freenove**：data 11,9,8,10,12,18,17,16；vsync=6 href=7 pclk=13 xclk=15 SCCB=4/5（powerdown/reset=-1）；服务端 `CAM_PIN_PRESETS` 逐个试并回显命中的布局。preview=true 拍 QVGA（快），拍照/aiSay 拍 SVGA JPEG。曝光（2026-10-29 实测）：AEC 收敛前首帧特别暗（47/255，"画面偏黑"就是它），脚本丢前 2 张有效帧取第 3 张；`set_brightness(1)` 后收敛态 QVGA≈130、SVGA≈162，别再调高以免过曝。坑（2026-10-29 实测）：**mpremote `exec` 不做软复位（`run` 才做），本驱动在非软复位状态下建 Camera 必挂**——ctor 打印 `FB-SIZE: 0 != n` 并 FB-OVF 刷屏（刷屏会挂掉后续 mpremote 会话；硬复位/拔插电源也救不回，唯独 `mpremote reset` 软复位后正常，所以服务端每次拍照前先软复位一次）。v0.6.2 的 `Camera` **没有 `close()` 只有 `deinit()`**，拍完必须释放，否则同一脚本内下一个预设重复 init 报 `OSError(95, ESP_ERR_NOT_SUPPORTED)`（症状像引脚表不对，其实是重复初始化）。
- mpremote 1.29 坑：**`cp get :src dest` 是坏的**，拷文件要用 `fs cp :板端路径 本地目录`（按源侧冒号判方向）；老固件（1.19.1）没有 `bytes.fromhex`，写屏脚本用 `binascii.unhexlify`；OLED 渲染 python 脚本必须 `sys.stdout.reconfigure(encoding="utf-8")`，否则 GBK 控制台崩。
- AI 看图说话：action=aiSay 拍照 → `server/glmVision.mjs` 调智谱 GLM（`glm-5.3-flash`，Key 与 chat-proxy 同源 `.local/zcode-config.json`，`ZCODE_API_BASE/ZCODE_MODEL` 环境变量可换）看图说话 → 限字写上屏幕。屏幕限字：默认提示词要求 ≤18 字，渲染按像素换行两行放不下自动降 12 号字，再放不下截断、绝不超出显示范围（`renderOled` 返回 screenText/fontSize/fit，页面回显实际写屏文案）。串口识别只认带真实 VID:PID 的 USB 串口芯片（303a/1a86/10c4/0403…），蓝牙串口和主板 COM1（0000:0000）不算机器人。
- 2026-10-29 全链路已实测：舵机 90↔45°、屏显、拍照（SVGA 37KB/预览 3KB）、aiSay「近距离拍到深色纹理布料和白色物体。」16 字两行写屏成功。

## 蜘蛛机器人 / 12 路舵机（hexabot）

- 页面 `/hexabot` = `src/HexabotPage.tsx`，顶部两个页签：「舵机控制」`src/HexabotServoConsole.tsx`（默认）和「运动仿真」（原 MuJoCo 六足 + 8081 摄像头）。舵机台默认**后视**（屏幕左 = 机器人左侧，画面上方有「↑ 机器人前方」）；若实物左右和列表相反，展开「ID/方向」点「左右互换」（互换腿标签/虚拟模型，不改 ID，映射会存本地）。
- 舵机控制支持 12 路总线舵机，两种布局：**四足 4×3**（偏航/髋/膝，默认，对齐 `robot-quad.json` 的 1..12 号关节）和 **六足 6×2**（髋/膝；18 舵机机体的偏航暂不接）。虚拟模式直接摆 `/api/endfield/quad` 或 `/api/endfield/hexapod` 的 CAD 模型，不碰硬件；实机模式经 chat-proxy 转发到树莓派。
- 服务端 `server/hexabot.mjs`（chat-proxy 挂 `/api/hexabot/*`）：`GET config`、`PUT config`、`GET status?ids=`、`POST move|scan|unload|discover`；最近树莓派地址存 `.local/hexabot-pi.json`，页面每次请求也带 `host/port` 参数。自动发现扫当前 /24 的 8770 端口。
- **IP 变了不用手填（2026-12-14）**：页面「连接」失败（树莓派 DHCP 换 IP、端口填错）会自动 `POST /api/hexabot/discover` 扫局域网，先扫默认 8770、没结果再扫填的那个端口，命中别的代理就换地址重连并把新地址写回 `.local/hexabot-pi.json`；「自动发现」按钮同样先扫 8770 再扫当前端口。本机树莓派实际地址 2026-12-14 为 `192.168.1.15:8770`（旧记录里的 192.168.1.8 / 8765 是过期配置）。
- 树莓派侧 `firmware/hexabot/pi_servo_agent.py`：零依赖 stdlib HTTP（默认 0.0.0.0:8770），按 `/sys/class/hidraw/*/device/uevent` 找 HID `0483:5750`，走幻尔 0x55 0x55 协议；只做 move/read/unload，不跑自动步态。`HEXABOT_MOCK=1` 可在无硬件时演练（位置存内存）。
- 部署：`python scripts/deploy-hexabot-pi.py --host <树莓派IP>`（默认用户 `feudal`、密码 `123456`，可用 `HEXABOT_PI_USER/PASSWORD/KEY` 覆盖）。脚本上传、写 hidraw udev 规则、装并启动 systemd `hexabot-servo.service`（开机自启，跑在 root 以便读 hidraw），最后在树莓派本机 `curl /info` 自检。页面填树莓派 IP + 端口 8770 后点「连接」。
- 角度与刻度：界面 0..240° ↔ 控制板 0..1000（中位 120° = 500）；每路 ID、机械中位和虚拟方向在「ID/方向」里改，`急停 / 卸载` 发 `CMD_SERVO_STOP` 松力。**连接成功时会把滑块自动同步到实测角度**，避免第一下拖动从 120° 直接跳到实机位置；CAD 关节限位只约束虚拟模型，不限制滑块行程。**「当前姿态设为 0」把 12 路当前关节角捕获为 0 位：每路中心改成当前角度、滑块显示改相对 0 位角度（当前姿势显示 0°），模型保持当前姿势不跳，也不下发硬件；刷新后 0 位保留。** 行内「松」按钮可单路卸载。实机第一次试动先单路 1~2°，确认方向和限位后再整组；「虚拟步态」只在虚拟模式跑。实机点姿态预设会弹确认框。
- 自验：`node tests/hexabot-servo-ui.mjs`（自己拉起 mock 代理 8795，不碰硬件；需 5173 / 8787 在跑）。仓库外 `E:\code\pi-servo` 是早期探测脚本草稿（gitignore），新代码不要再往里加。

## 老滚5随从（skyrimAi）

- 页面「老滚5随从」= `src/SkyrimAiPage.tsx`，接口 `server/skyrimAiControl.mjs`（chat-proxy 挂 `/api/skyrim/*`）。游戏本体/Mod 侧见 skyrim-ai 仓库（Mantella + 津风语音桥 8792）。
- **实时对话**：`server/skyrimLiveProxy.mjs` 独立进程占住 127.0.0.1:4999（游戏 Papyrus 写死的 Mantella 端口），转发到 Mantella.exe（其 config.ini `port=4998`，**别改回 4999 会抢代理**），转发时旁路截取 player_input / npc_talk 追加写 `{my_data}/skyrim_ai/live_conversation.jsonl`（8MB 轮转）。chat-proxy 启动+每 60s 巡检，4999 无人监听就 detached 拉起；`GET /api/skyrim/live` 读尾部 200 条；页面「实时」面板 2s 轮询。代理挂了 = 游戏对话断线（它就是转发体），巡检会自动重新拉起。
- **游戏截图**：ffmpeg 抓屏，自动链路 = gdigrab 抓「Skyrim Special Edition」窗口 → 黑帧（<30KB，独占全屏抓不到）自动改 **ddagrab 桌面复制**（DXGI，全屏也能出图，2026-10-30 实测）→ gdigrab desktop 兜底。存 `E:\my_data\skyrim_ai\screenshots\shot-*.jpg`，保留 300 张；「自动截图」定时器在 chat-proxy 进程内，重启后自动关闭，间隔存 `E:\my_data\skyrim_ai\settings.json`。
- **对话记录**：只读 Mantella 的历史 JSON `{Documents}\My Games\Mantella\data\Skyrim\conversations\{存档名}\{角色名}\{角色名}.json`（数组套数组 = 多段对话，每段 OpenAI 格式 `{role, content}`；`*星号*`=旁白，行首「名字:」=多 NPC）。根目录解析顺序：设置覆盖 → env `SKYRIM_CONVERSATIONS_DIR` → Documents → `%LOCALAPPDATA%\ModOrganizer\*\mods\Mantella\...\MantellaSoftware\data\Skyrim\conversations`。首次对话前目录不存在，页面有提示。
- **ffmpeg**：本机 PATH 里没有，`server/ffmpegPath.mjs` 统一解析（env `FFMPEG_PATH` → `E:\my_data\bin\ffmpeg.exe` [2026-10-30 从 npmmirror 下的静态版 6.1.1，github 直连不通] → ffmpeg-static 包 → PATH）；监督代理截图也改走这个解析。PowerShell 探窗口标题别写 `Get-Process A,B,C`：进程不存在时退出码变 1，Node execFile 会当失败，要用 `Get-Process | Where ProcessName -match ...` 过滤。
- 2026-10-30 实测：全屏游戏 ddagrab 出图（400~550KB/张）、页内按钮截图/自动截图开关/对话列表与气泡渲染全通过（Playwright 在 IAB 里对按钮 click 会超时，evaluate el.click() 能点，不是页面 bug）。

## AI 选课（名校课程视频）

- 页面「AI 选课」= `src/CoursePickerPage.tsx`；前端 API `src/coursePickerApi.ts`；服务端 `server/coursePicker.mjs`（chat-proxy 挂 `/api/course-picker/recommend`）。
- 链路像 AI 选歌但不让 AI 编视频名：LLM 只规划 3~5 条 B 站检索词（MIT/斯坦福/西安交大 + 机械/AI/机器人结构/机械原理），服务端复用 musicRoom 的 wbi B 站搜索验证真实视频；本地再按方向硬过滤（防「同校思政/物理/考研攻略」混入）、按课程号/学科+学校去重、每个检索方向先出代表作，一次返回 5~10 个。
- 前端点卡片用 `player.bilibili.com` 嵌入播放，封面仍走 `/api/proxy?u=` 防 hdslb 防盗链；`localStorage course-picker-shown-v1` 记最近推荐过的 bvid，「换一批」避免重复，页内可清空。

## AI 机械需求（轨迹建模题）

- 页面「AI 机械需求」= `src/MechChallengePage.tsx`（页签 id `mechChallenge`，路径 `/mech-challenge`）；前端 API `src/mechChallengeApi.ts`；服务端 `server/mechChallenge.mjs`（chat-proxy 挂 `POST /api/mech-challenge/generate`）。
- 生成内容不是笔试题，而是 Feudal3D 建模任务书：三维空间目标轨迹（坐标系/类型/参数方程/正好 8 个有序三维采样点，服务端兼容对象/[x,y,z] 并清洗，**x/y/z 三向跨度不足 5mm 的平面轨迹直接判不合格重出**——2026-12-02 用户明确嫌二维平面题太简单）、主动输入、设计约束、交付物、量化验收标准；提示与参考实现方向默认折叠，避免直接泄题。出题模型复用「模型设置」quiz 链候选，但在 `mechChallenge.mjs` 内跨供应商小并发竞速、只接受 JSON 解析与字段校验通过的赢家（串行 `chatWithFallback` 最坏会连续等免费模型超时，接口卡数分钟；不要把这页改回纯串行）。页面轨迹图是 SVG 手写三维投影（可拖动旋转 + 底面投影虚线 + 包围盒），不引 three.js。
- 出题历史只存浏览器 `localStorage mech-challenge-history-v1`（最多 20 条），避免重复靠请求里的 `avoidTitles`；页面可直接跳 Feudal3D 建模。
- 自验：`node --test tests/mech-challenge.test.mjs`、`npx tsx --test tests/root-tab-paths.test.ts`、`npx vite build`。

## 机械原理新片

- 页面「机械原理新片」= `src/MechVideoWatchPage.tsx`（固定搜 B 站「机械原理」，可按细化词追加）；接口 `server/mechVideoWatch.mjs` 的 `GET /api/mech-video-watch/latest`。
- 搜索复用 `server/musicRoom.mjs` 的 `biliSearchVideo(keyword, { order:"pubdate", page, noShorten:true })`；B 站 wbi/buvid 与 5 秒串行软风控都在 musicRoom 里，不要在新页面另写一套直连搜索。接口默认抓 2 页、服务端缓存 5 分钟，B 站失败时有旧缓存会降级返旧数据。

## 听歌房（B站音乐室）

- 页面「B 站听歌房」= `src/MusicRoomPage.tsx`；`App.tsx` 首次打开后常驻挂载（隐藏不卸），切页签不打断 `<video>` 播放。服务端 `server/musicRoom.mjs`（chat-proxy 挂 `/api/music-room/*`），状态/歌单历史存 `C:\my_data\music_room\`（`state.json` + `history.jsonl`）。
- **页面外控制通道（2026-11-07）**：`POST /api/music-room/cmd` body `{action, by?, song?}` 入队**单槽**命令（60s 有效、只留最新一条），消费方约每 1.5s `GET /api/music-room/cmd?who=page|player` 取走执行（取走即清，防重复执行）。action = `skip`/`pause`/`resume`/`toggle`/`stop`/`pick`/`play`；skip 复用「歌听完」路径（autoNext 开着 AI 自动接下一首），play 的 `song` 走 `normalizeIncomingSong` 校验。前端封装 `src/musicRoomApi.ts` 的 `postMusicRoomCmd`/`fetchMusicRoomCmd`。消费方 = game-buddy（`app/musicctl.py`，「歌：」标记 + Ctrl+Alt+G 当前歌曲标签 + skill/music-room + MCP `music_state`/`music_cmd`）。
- **命令消费者仲裁 + 无头播放器（2026-11-09）**：`/cmd` GET 按 `who` 记录最近轮询时间，**10s 内谁轮询谁就是 consumer**（`/state` 与 `/cmd` 响应都带 `consumer` 字段），命令只发给 consumer、非 consumer 的 GET 不清槽。两个消费方：浏览器 `MusicRoomPage`（who 缺省=page）和**无头播放器 `server/music_player.py`**（who=player，pythonw 常驻）——页面只有本地真在播/接歌流程中才带 `active=1` 抢 consumer，单纯打开浏览器不抢（2026-11-27 修：否则一打开浏览器无头播放器就被误暂停、最小化后又恢复）；播放归属看 `nowPlaying.client`（页面 `/play` 带 `client:"page"`、无头播放器带 `client:"player"`），页面真接管时播放器让位（暂停保留进度，ffmpeg 阻塞在管道上恢复零成本），页面离线/闪退后播放器再接回（让位恢复时用 `POST /api/music-room/claim` 把 client 改回 player，不重置 startedAt）。播放器：imageio-ffmpeg 的 ffmpeg 解码 B 站 MP4 直链（**必须带浏览器 UA+Referer headers，否则 CDN 403**）→ s16le PCM → `sounddevice.RawOutputStream`（OutputStream 喂 bytes 会报 "number of channels must match"；PCM 按 4 字节/帧对齐）；暂停=停读管道，进度=已写采样；断点/音量存 `C:\my_data\music_room\player.json`，ffmpeg stderr 落 `player-ffmpeg.log`；Windows 下 `subprocess.Popen` 必须带 `CREATE_NO_WINDOW`，不然 pythonw 拉起的 ffmpeg 控制台程序会弹到默认终端（2026-11-27 实测）。单实例 = 绑 `127.0.0.1:18766` 健康口（GET / 返回状态 JSON），chat-proxy 开机/每 60s 探活自动拉起（`MUSIC_PLAYER=0` 关、`MUSIC_PLAYER_PYTHON`/`MUSIC_PLAYER_PORT` 可覆盖）。依赖：`pip install sounddevice` + `imageio-ffmpeg`（均已装）。注意 tick 里拿 ended/cmd 后必须重取 `/state`——`np` 是旧快照，不然拿已清掉的歌「自动续播」死循环、或把刚起的歌当别人换的杀掉（都实测踩过）。
- **显式播放列表（2026-11-27）**：`state.json` 里 `playlist` = 接下来要播的队列（不含 nowPlaying）、`playlistName` = 列表名。`POST /api/music-room/playlist`：`{action:"set",name?,songs:[song...],play?:true}` 覆盖列表（play=true 时第一首进单槽 cmd 立刻开播，剩余进 playlist）、`{action:"add",songs:[...]}` 追加、`{action:"clear"}` 清空。`/ended` 时 playlist 优先于 GLM autoNext——只要队列非空，即使 autoNext 关着也按列表连播；页面和无头播放器都走 `/ended` 所以两端通用。页面在控制区下面显示「接下来播放」+清空按钮。GLM 候选歌单点一张卡会先播点中的歌，其余候选按「后面的先接、前面的最后补回」顺序 `add` 进持久 playlist（不覆盖已有队列；候选区也有「按列表从第一首放」按钮）。
- **AI 选歌口味与封面（2026-11-27）**：GLM DJ 提示词已按用户要求改成英文/日语优先轮换、韩语也行、近半年到两年的新歌/近期热门优先，候选歌单要求至少一首英文+一首日语；上下文给完整日期让「新歌」按当前日期理解。B 站 hdslb 封面带 localhost Referer 直引会 403，页面显示封面/海报必须用 `musicRoomCoverSrc()` 走 chat-proxy `/api/proxy?u=` 代取（代理会给 B站 CDN 补正确 Referer）。
- 「最近在听」默认只显示 5 行，点「更多在听」展开 `/state` 返回的最多 15 首，再点「收起在听」收回（2026-11-27 用户要求）。
- 「30首新歌（在线）」= `MusicRoomPage.tsx` 顶部 `ONLINE_LIBRARY` 静态清单（真实 B 站 BV 号，按英语/国风/日语分组），播放走原有 `/api/music-room/stream` 在线解析，不依赖 W 盘/U 盘；维护曲目直接改这个数组。后端本地曲库扫描接口仍保留，但页面已不再扫描或展示本地曲库。
- 出题页/草稿纸的音乐浮窗已移除：`MusicFloatWidget.tsx` 删除，`KaoyanScratchPaper` 的音乐 chip/`music-room:pause-state` 事件链一并删除，音乐控制统一归 game-buddy。

## 学园偶像大师加速（主页按钮）

- 主页「常用」里的 **「学园偶像大师加速」** = `src/MenuHomePage.tsx` 的 `gakumas-accel` 分支 → `POST /api/gakumas-accel/start`（`server/gakumasAccel.mjs`）→ 拉起主仓库 `../tools/game-accel/GakumasAccel.bat`。`GET /api/gakumas-accel/status` 只看状态（脚本在不在、记住的入口、游戏是否在跑），不改任何东西。
- bat 只给**这一个进程树**设 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`（自己探测本地代理端口 7890 等），其他应用不代理；入口默认 `C:\Program Files\DMMGamePlayer\DMMGamePlayer.exe`，第一次跑写 `tools/game-accel/game-path.txt`（gitignore）记住。
- 拉起方式 `cmd /c start "" cmd /c "<bat>"`：直接 `start` 跑 .bat 会留一个 `cmd /K` 黑窗口不关。日志 `.local/gakumas-accel.log`。
- **DMM 客户端是 Electron，Windows 上不认 `HTTP_PROXY`**（2026-12-12 实测：只设环境变量 → 「DMM GAMES PLAYER の起動に失敗しました／ネットワークに問題があるため」）。bat 对 `DMMGamePlayer.exe` 自动加 `--proxy-server=http://127.0.0.1:7890`，实测能正常到登录页；环境变量仍设，留给游戏子进程。本机 Clash 里 `dmm.com/dmm.co.jp/dmmgames.com` 规则 =「舰C」组（日本-优化2），走代理即日本出口。
- DMM 客户端是单实例：它已经在跑时游戏继承不到新环境变量，bat 会问一句先关掉再重开（`RESTART_LAUNCHER=0` 关闭该行为）。自验：`node tests/gakumas-accel-ui.mjs`（需 5173/8787 在跑，会顺带真启动一次客户端）。

## 改完验收 → 自动 git push

- AI 可以自行验收（读 diff、跑能跑的检查）。功能做完且自验通过，或用户说 OK / 可用 / 验收通过 → **立刻主动 git push**，不要攒着。
- 推送：`git add` 相关改动（不带 `__pycache__`、日志、密钥）→ `git commit` → 远端超前先 `git pull --rebase --autostash` → `git push`。**不要 force-push**。
- 也可 POST `http://127.0.0.1:8787/api/git-push`（与页面推送按钮同一实现）；chat-proxy 未起则用本地 git。
