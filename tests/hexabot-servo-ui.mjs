// 蜘蛛机器人「舵机控制」页自验：虚拟模型 + 实机代理（mock）两条链路。
// 需要 5173 / 8787 在跑；测试自己拉起 mock 舵机代理（默认 8795），不碰真实硬件。
import { spawn } from "node:child_process";
import path from "node:path";
import { chromium } from "playwright";

const origin = process.env.ORIGIN || "http://localhost:5173";
const MOCK_PORT = Number(process.env.HEXABOT_TEST_PORT || 8795);
const agentPath = path.resolve(process.cwd(), "firmware", "hexabot", "pi_servo_agent.py");

const agent = spawn(process.env.HEXABOT_PYTHON || "python", [agentPath], {
  cwd: process.cwd(),
  env: { ...process.env, HEXABOT_MOCK: "1", HEXABOT_PORT: String(MOCK_PORT) },
  stdio: "ignore",
  windowsHide: true,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let originalConfig = null;
try {
  originalConfig = await (await fetch("http://127.0.0.1:8787/api/hexabot/config")).json();
} catch {
  originalConfig = null;
}

async function agentStatus(ids) {
  const response = await fetch(`http://127.0.0.1:${MOCK_PORT}/status?ids=${ids}`);
  if (!response.ok) throw new Error(`mock 代理 HTTP ${response.status}`);
  return response.json();
}

let browser;
try {
  // 等 mock 代理起来
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      await agentStatus("1");
      break;
    } catch {
      await sleep(200);
    }
  }
  await agentStatus("1");

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  let moveRequests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/hexabot/move")) moveRequests += 1;
  });

  await page.goto(`${origin}/hexabot`, { waitUntil: "domcontentloaded" });
  await page.getByText("12 路舵机", { exact: false }).first().waitFor({ timeout: 30000 });

  const sliders = page.locator('input[type="range"]');
  const count = await sliders.count();
  if (count !== 12) throw new Error(`应有 12 个舵机滑块，实际 ${count}`);

  // 切实机前先把地址改成 mock 代理
  const hostInput = page.locator('input[spellcheck="false"]').first();
  await hostInput.fill("127.0.0.1");
  const portInput = page.locator('input[type="number"]').first();
  await portInput.fill(String(MOCK_PORT));

  await page.getByRole("button", { name: "实机控制" }).click();
  await page.getByText("已连接", { exact: false }).first().waitFor({ timeout: 15000 });
  await sleep(500);

  // 实机慢速爬行（mock）：会持续下发 12 路 move，停止后恢复站姿。
  const crawlIds = "1,5,6,7,8,9,10,11,12";
  const beforeCrawl = await agentStatus(crawlIds);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "慢速爬行" }).click();
  try {
    await page.getByRole("button", { name: "停止爬行" }).waitFor({ timeout: 5000 });
  } catch (error) {
    console.log("PAGE TEXT AFTER CRAWL CLICK:\n" + (await page.locator("body").innerText()));
    console.log("PAGE ERRORS:", errors);
    throw error;
  }
  await sleep(2500);
  const duringCrawl = await agentStatus(crawlIds);
  const crawlChanged = Object.keys(beforeCrawl.servos || {}).some(
    (id) => beforeCrawl.servos[id] !== duringCrawl.servos?.[id],
  );
  if (!crawlChanged) throw new Error("慢速爬行 2.5 秒后舵机角度没有变化");
  await page.getByRole("button", { name: "停止爬行" }).click();
  await page.getByRole("button", { name: "慢速爬行" }).waitFor({ timeout: 5000 });
  await sleep(800);
  console.log("slow crawl moved servos and stopped");

  const firstCenter = Number(originalConfig?.servo?.channels?.[0]?.center ?? 120);
  const targetAngle = firstCenter + 10;

  // 拖动第一路到 0 位 +10°，等 90ms 合并下发
  await sliders.first().evaluate((element, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, String(targetAngle));
  await sleep(700);
  const after = await agentStatus("1");
  const position = after.servos?.["1"];
  console.log("servo 1 position after slider:", position);
  if (position === undefined) throw new Error("mock 代理没有读到 1 号舵机位置");
  if (Math.abs(position - Math.round(targetAngle * 1000 / 240)) > 12) {
    throw new Error(`1 号舵机位置应约 ${Math.round(targetAngle * 1000 / 240)}，实际 ${position}`);
  }

  // 默认站姿：实机一键回到 0 位（一级偏航打开、髋/膝 0）
  const offsetBefore = (await page.getByTestId("servo-offset-0").textContent())?.trim();
  console.log("offset before default stance:", offsetBefore);
  if (offsetBefore !== "+10°") throw new Error(`第一路偏移应为 +10°，实际 ${offsetBefore}`);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "默认站姿" }).click();
  await sleep(800);
  const offsetAfter = (await page.getByTestId("servo-offset-0").textContent())?.trim();
  console.log("offset after default stance:", offsetAfter);
  if (offsetAfter !== "0°") throw new Error(`默认站姿后第一路偏移应为 0°，实际 ${offsetAfter}`);
  const afterDefault = await agentStatus("1");
  if (afterDefault.servos?.["1"] !== Math.round(firstCenter * 1000 / 240)) {
    throw new Error(`默认站姿后 1 号舵机应在 ${Math.round(firstCenter * 1000 / 240)}，实际 ${afterDefault.servos?.["1"]}`);
  }

  // 急停卸载
  await page.getByRole("button", { name: "急停 / 卸载" }).click();
  try {
    await page.getByText("已卸载", { exact: false }).first().waitFor({ timeout: 10000 });
  } catch (error) {
    console.log("PAGE TEXT AFTER UNLOAD CLICK:\n" + (await page.locator("body").innerText()));
    throw error;
  }

  // 刷新后默认站姿与 0 位仍保留
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByText("12 路舵机", { exact: false }).first().waitFor({ timeout: 30000 });
  await page.getByText("已设 0 位", { exact: false }).first().waitFor({ timeout: 5000 });
  const persistedOffset = (await page.getByTestId("servo-offset-0").textContent())?.trim();
  if (persistedOffset !== "0°") throw new Error(`刷新后第一路偏移应为 0°，实际 ${persistedOffset}`);
  console.log("default stance persisted");

  // 虚拟模式仍然能拖
  await page.getByRole("button", { name: "虚拟控制" }).click();
  await sliders.nth(1).evaluate((element) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(element, "110");
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(200);

  // 六足 6×2 布局也应当能建模：拖动滑块不能抛错
  await page.locator("select").first().selectOption("hex");
  await sleep(1500);
  const hexSliders = await page.locator('input[type="range"]').count();
  if (hexSliders !== 12) throw new Error(`六足布局也应有 12 个滑块，实际 ${hexSliders}`);
  await page.locator('input[type="range"]').nth(2).evaluate((element) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(element, "128");
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sleep(300);
  await page.screenshot({ path: path.join(process.env.TEMP || ".", "hexabot-servo-ui-hex.png"), fullPage: false });

  // 原来的运动仿真页签仍然能打开
  await page.getByRole("button", { name: "运动仿真" }).click();
  await sleep(2500);
  if (await page.locator("canvas").count() === 0) throw new Error("运动仿真页没有画布");
  await page.getByRole("button", { name: "舵机控制" }).click();
  await sleep(300);

  await page.screenshot({ path: path.join(process.env.TEMP || ".", "hexabot-servo-ui.png"), fullPage: false });
  console.log("page errors:", errors.length ? errors : "none");
  if (errors.length) throw new Error(`页面报错：${errors.join("; ")}`);
  console.log("OK");
} finally {
  await browser?.close();
  agent.kill();
  // 页面连接 mock 时会把 host/port 写进本机配置，测试结束必须连同 0 位配置一起恢复，
  // 否则真实页面会一直指着 127.0.0.1:8795，mock 一停就报「拒绝连接」。
  if (originalConfig) {
    try {
      await fetch("http://127.0.0.1:8787/api/hexabot/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: originalConfig.host || "",
          port: originalConfig.port,
          servo: originalConfig.servo ?? null,
        }),
      });
    } catch {
      /* 恢复失败不影响测试结论 */
    }
  } else {
    // 没读到原配置时，至少别让 mock 地址留在真实配置里。
    try {
      await fetch("http://127.0.0.1:8787/api/hexabot/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host: "", port: 8770 }),
      });
    } catch {
      /* 恢复失败不影响测试结论 */
    }
  }
}
