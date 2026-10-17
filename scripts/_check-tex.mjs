import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("console", (m) => {
  if (m.type() === "error" || /texture|material|map|webp|jpeg/i.test(m.text()))
    console.log("C", m.type(), m.text().slice(0, 180));
});
await page.goto("http://127.0.0.1:5173/?initialTab=endfield&t=" + Date.now(), {
  waitUntil: "domcontentloaded",
  timeout: 120000,
});
await page.waitForTimeout(50000);
const info = await page.evaluate(() => {
  const stage = window.__endfieldStage;
  if (!stage) return { err: "no stage" };
  const mats = [];
  let meshCount = 0;
  stage.traverse((o) => {
    if (!o.isMesh) return;
    meshCount++;
    const list = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of list) {
      if (!m) continue;
      mats.push({
        name: m.name,
        type: m.type,
        color: m.color?.getHexString?.(),
        map: !!m.map,
        mapSize: m.map?.image ? [m.map.image.width, m.map.image.height] : null,
        mapCS: m.map?.colorSpace,
        mapFlip: m.map?.flipY,
        normalMap: !!m.normalMap,
        transparent: m.transparent,
        opacity: m.opacity,
        side: m.side,
        metalness: m.metalness,
        roughness: m.roughness,
      });
    }
  });
  // unique by name
  const by = new Map();
  for (const m of mats) if (!by.has(m.name)) by.set(m.name, m);
  const uniq = [...by.values()];
  return {
    meshCount,
    matCount: uniq.length,
    withMap: uniq.filter((m) => m.map).length,
    withImage: uniq.filter((m) => m.mapSize).length,
    sample: uniq.slice(0, 12),
    noMap: uniq.filter((m) => !m.map).map((m) => m.name).slice(0, 20),
  };
});
console.log(JSON.stringify(info, null, 2));
await page.screenshot({ path: "E:/tmp/endfield-tex.png" });
console.log("saved");
await browser.close();
