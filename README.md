# TS 工作助手（Web 版）

工作项目助手主应用：API(chat-proxy 8787) + Vite(5173)，从原 `code` 单体仓库拆分而来（保留 git 历史）。

## 启动

- 开发：`start-dev.bat`（API + Vite，等 Vite 就绪后自动打开默认浏览器 `http://localhost:5173`）
- 公网穿透：`start-dev.bat tunnel` 或 `npm run dev:tunnel`（Cloudflare quick tunnel，URL 写入 `.tunnel-url`）
- 桌面任务栏宿主（csharp_taskbar / TaskbarHost.exe）已随拆分移除，不在本仓库；如需可另行启用原仓库中的构建。

## 已随拆分下线的模块

- 「SW 命令」页面（SolidWorks 插件桥的手动命令面板已下线；SolidWorks 插件本体见独立的
  `cad-sw-plugin` 仓库，配合面核对、AI 工作流程等桥接页面不受影响）
- PA Agent 页面与后端控制（工具本体仍部署在 `E:\别人的code\PA_Agent`，启停改走其部署脚本/页面外方式）
- KiraAI / Kira 对话页面与后端控制、通用设置里的 KiraAI 项目地址与镜像下载

## 相关仓库

- `cad-sw-plugin`：SolidWorks 命令桥插件（命名管道 + HTTP 8789，协议见本仓库 `scripts/sw-ai/swBridgeSkill.md`）
- `mod-making`：游戏角色 mod 制作脚本与手册
