import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ROOT_TAB_IDS,
  ROOT_TAB_PATHS,
  isRootTab,
  normalizeRootTabId,
  rootTabAddressUrl,
  rootTabFromPath,
  rootTabPath,
} from "../src/rootTabs";

// 每个页面一个独立地址（localhost:5173/kaoyan-math 这类）：
// 页签 id 转 kebab-case 路径，路径反查回页签，根路径 / 不映射任何页（保持菜单主页）。

test("考研数学等页面的 kebab 路径映射", () => {
  assert.equal(rootTabPath("kaoyanMath"), "/kaoyan-math");
  assert.equal(rootTabPath("kaoyanEnglish"), "/kaoyan-english");
  assert.equal(rootTabPath("kaoyanMechanical"), "/kaoyan-mechanical");
  assert.equal(rootTabPath("mechChallenge"), "/mech-challenge");
  assert.equal(rootTabPath("todoTask"), "/todo-task");
  assert.equal(rootTabPath("feudal3d"), "/feudal3d");
  assert.equal(rootTabPath("feudalworld"), "/feudalworld-tab");
  assert.equal(rootTabPath("aiMonitor"), "/ai-monitor");
});

test("菜单主页：默认页签是 home，地址就是根路径 /，/home 也不映射", () => {
  assert.equal(rootTabPath("home"), "/");
  assert.equal(rootTabFromPath("/"), null); // 根路径走正常主壳的默认主页，不按页签直进解析
  assert.equal(rootTabFromPath("/home"), null);
  assert.equal(rootTabFromPath("/no-such-page"), null);
});

test("全部页签路径唯一且可反查", () => {
  const paths = ROOT_TAB_IDS.map((id) => rootTabPath(id));
  assert.equal(new Set(paths).size, ROOT_TAB_IDS.length);
  for (const id of ROOT_TAB_IDS) {
    assert.ok(isRootTab(id));
    assert.equal(ROOT_TAB_PATHS[id], rootTabPath(id));
    // home 的地址就是根路径 /，根路径由正常主壳兜底，不走路径反查
    if (id === "home") continue;
    assert.equal(rootTabFromPath(rootTabPath(id)), id);
  }
});

test("路径反查：结尾斜杠/大小写宽容，多段与未知路径不匹配", () => {
  assert.equal(rootTabFromPath("/kaoyan-math"), "kaoyanMath");
  assert.equal(rootTabFromPath("/kaoyan-math/"), "kaoyanMath");
  assert.equal(rootTabFromPath("/Kaoyan-Math"), "kaoyanMath");
  assert.equal(rootTabFromPath("/feudalworld-tab"), "feudalworld");
  assert.equal(rootTabFromPath("/feudalworld"), null); // 独立试玩页 feudalworld.html 占用
  assert.equal(rootTabFromPath("/"), null);
  assert.equal(rootTabFromPath("/no-such-page"), null);
  assert.equal(rootTabFromPath("/hina-story/sub/page"), null);
  assert.equal(rootTabFromPath("/index.html"), null);
  // Electron file:// 的 pathname 是文件路径，不能误判成页签
  assert.equal(rootTabFromPath("/E:/code/ts-assistant/index.html"), null);
});

test("FeudalWorld 改名前的 endfield 入口继续兼容", () => {
  assert.equal(normalizeRootTabId("endfield"), "feudalworld");
  assert.equal(rootTabFromPath("/endfield"), "feudalworld");
  assert.equal(rootTabFromPath("/endfield/"), "feudalworld");
  assert.equal(isRootTab("endfield"), false);
});

test("hinaStory 例外：避开被代理占用的 /hina-story 前缀", () => {
  assert.equal(rootTabPath("hinaStory"), "/hina-story-tab");
});

test("完整地址拼接：容忍 origin 结尾斜杠", () => {
  assert.equal(
    rootTabAddressUrl("kaoyanMath", "http://localhost:5173"),
    "http://localhost:5173/kaoyan-math",
  );
  assert.equal(
    rootTabAddressUrl("kaoyanMath", "http://localhost:5173/"),
    "http://localhost:5173/kaoyan-math",
  );
});
