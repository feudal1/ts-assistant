/**
 * 配合面核对 GLB 渲染验证脚本（CDP 驱动，无 GUI 自动化）。
 *
 * 用法：node scripts/verify-glb-render.mjs [cdpPort] [outPng]
 * 前置：Electron 以 --remote-debugging-port=<cdpPort> 启动，SolidWorks 桥可用。
 *
 * 步骤：
 *  1. 连接页面 target，收集 console.error / 未捕获异常。
 *  2. 通过 DOM 点击导航到「零件 → 配合面核对」。
 *  3. 轮询等待面片预览 canvas 出现（页面挂载后会自动经 SW 桥采样）。
 *  4. 抓取整页 PNG + figcaption 标题清单，输出 JSON 摘要。
 */
import fs from "node:fs";

const port = process.argv[2] ?? "9223";
const outPng = process.argv[3] ?? "glb-render-check.png";
const base = `http://127.0.0.1:${port}`;

const list = await (await fetch(`${base}/json/list`)).json();
const page = list.find((t) => t.type === "page");
if (!page) throw new Error("no page target: " + JSON.stringify(list.map((t) => t.type)));

const ws = new WebSocket(page.webSocketDebuggerUrl);
let msgId = 0;
const pending = new Map();
const problems = [];

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  } else if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type)) {
    problems.push(`console.${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400));
  } else if (m.method === "Runtime.exceptionThrown") {
    problems.push("exception: " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 400));
  }
};
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error("ws connect failed"));
});

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
const evalJs = async (expression) =>
  (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await send("Runtime.enable");
await send("Page.enable");

// 1) 导航：点「零件」分组，再点「配合面核对」。
// 菜单项是可拖拽按钮，依赖 pointerdown/up 序列，裸 click() 会被当作拖拽忽略。
const pressOnce = (text) => `(() => {
  const el = [...document.querySelectorAll("button,li,[role=menuitem]")].find((e) => e.textContent.trim() === ${JSON.stringify(text)});
  if (!el) return "miss";
  const opts = { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true };
  el.dispatchEvent(new PointerEvent("pointerdown", opts));
  el.dispatchEvent(new PointerEvent("pointerup", opts));
  el.click();
  return "ok:" + el.tagName;
})()`;
const itemExists = `(() => [...document.querySelectorAll("button,li,[role=menuitem]")].some((e) => e.textContent.trim() === "配合面核对"))()`;
let nav1 = "already-open";
if (!(await evalJs(itemExists))) {
  nav1 = await evalJs(pressOnce("零件"));
  await sleep(400);
}
const nav2 = await evalJs(pressOnce("配合面核对"));

// 2) 等待面片预览 canvas（挂载后自动采样，可能耗时较长）
let state = { hasCanvas: false };
for (let i = 0; i < 120; i++) {
  state = await evalJs(
    `(() => ({
       page: document.querySelector(".part-drawing-title")?.textContent ?? "",
       hint: document.querySelector(".part-drawing-bridge-hint")?.textContent ?? "",
       hasCanvas: !!document.querySelector(".part-face-viewer-wrap canvas"),
       captions: [...document.querySelectorAll("figcaption")].map((e) => e.textContent),
       failText: [...document.querySelectorAll(".mate-annotation-preview-empty")].map((e) => e.textContent).filter((t) => t.includes("失败")),
     }))()`,
  );
  if (state.hasCanvas || (state.failText ?? []).length > 0) break;
  await sleep(1000);
}

// 3) 再等几秒让 three 完成首帧
await sleep(5000);
state = { ...state, ...(await evalJs(
  `(() => ({ captions: [...document.querySelectorAll("figcaption")].map((e) => e.textContent),
            failText: [...document.querySelectorAll(".mate-annotation-preview-empty")].map((e) => e.textContent) }))()`,
)) };

// 4) 整页截图
const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
fs.writeFileSync(outPng, Buffer.from(shot.data, "base64"));

console.log(JSON.stringify({ nav1, nav2, ...state, problems }, null, 1));
ws.close();
process.exit(0);
