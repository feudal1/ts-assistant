/**
 * 每日两题互动视频：题面/答案卡离屏渲染（Electron + KaTeX → 1920x1080 PNG）。
 * 用法：npx electron scripts/render-daily-quiz-card.mjs <spec.json>
 * spec = { out, cards: [{ file, kicker, title, body, foot }] }
 *   body = [{ kind:"math"|"text"|"sep", s }]，math 按 $..$/\(..\)/$$..$$/\[..\] 拆渲染，
 *   text 整段纯文本（可含换行），sep 画一条分隔线。
 * 视觉风格对齐讲题课板书：深色渐变底 + 金色点缀 + 米白文字。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const katexDir = path.join(scriptDir, "..", "node_modules", "katex", "dist");
const katexCss = fs.readFileSync(path.join(katexDir, "katex.min.css"), "utf-8");
const katexJs = fs.readFileSync(path.join(katexDir, "katex.min.js"), "utf-8");
// KaTeX 字体：css 里 url(fonts/...) 相对引用，data: URL 页面没法解析，改成绝对 file://
const fontsBase = "file:///" + path.join(katexDir, "fonts").replace(/\\/g, "/");
const css = katexCss.replace(/url\(fonts\//g, `url(${fontsBase}/`);

const WIDTH = 1920;
const HEIGHT = 1080;

function pageHtml(cards) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${css}
* { margin:0; padding:0; box-sizing:border-box; }
html,body { width:${WIDTH}px; height:${HEIGHT}px; overflow:hidden;
  font-family:"Microsoft YaHei","微软雅黑",sans-serif; }
.card { width:${WIDTH}px; height:${HEIGHT}px; position:relative; overflow:hidden;
  background:linear-gradient(180deg,#080a12 0%,#141a2a 100%); color:#f6f1e8;
  display:none; }
.card.on { display:block; }
.kicker { position:absolute; left:88px; top:48px; font-size:26px; color:#b0b8cc; }
.title { position:absolute; left:0; right:0; top:150px; text-align:center;
  font-size:84px; font-weight:700; }
.rule { position:absolute; left:760px; right:760px; top:290px; height:4px;
  background:rgba(201,169,97,.87); }
.body { position:absolute; left:180px; right:180px; top:360px; bottom:150px;
  display:flex; flex-direction:column; justify-content:center;
  font-size:34px; line-height:1.9; }
.body .mathblock { text-align:center; margin:14px 0; }
.body .katex { font-size:1.15em; }
.body .sep { height:2px; background:rgba(201,169,97,.4); margin:22px 0; }
.body .lbl { color:#96dff0; }
.foot { position:absolute; left:0; right:0; bottom:56px; text-align:center;
  font-size:30px; color:#e3b97e; }
.choices { margin-top:14px; }
</style><script>${katexJs}</script></head><body>
${cards
  .map(
    (c, i) => `<div class="card${i === 0 ? " on" : ""}" data-card="${i}">
      <div class="kicker">${esc(c.kicker)}</div>
      <div class="title">${esc(c.title)}</div>
      <div class="rule"></div>
      <div class="body" data-body="${i}"></div>
      <div class="foot">${esc(c.foot)}</div>
    </div>`,
  )
  .join("")}
<script>
const RE = /\\\\\\[([\\s\\S]*?)\\\\\\]|\\\\\\(([\\s\\S]*?)\\\\\\)|\\$\\$([\\s\\S]*?)\\$\\$|\\$([^$\\n]+?)\\$/g;
function parts(t){
  const out=[];let last=0,m;
  while((m=RE.exec(t))){ if(m.index>last)out.push({k:"t",s:t.slice(last,m.index)});
    out.push({k:(m[1]!=null||m[3]!=null)?"b":"i",s:m[1]??m[2]??m[3]??m[4]??""});last=m.index+m[0].length;}
  if(last<t.length)out.push({k:"t",s:t.slice(last)});return out;
}
function renderMath(t){
  return parts(t).map(p=>p.k==="t"
    ? "<span>"+p.s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/\\n/g,"<br>")+"</span>"
    : '<span class="'+(p.k==="b"?"mathblock":"")+'">'+
      katex.renderToString(p.s,{displayMode:p.k==="b",throwOnError:false,strict:false})+"</span>"
  ).join("");
}
window.__renderCard = function(i, body){
  const el = document.querySelector('[data-body="'+i+'"]');
  el.innerHTML = body.map(b=>{
    if(b.kind==="sep")return '<div class="sep"></div>';
    if(b.kind==="label")return '<div class="lbl">'+b.s.replace(/</g,"&lt;")+"</div>";
    return '<div>'+renderMath(String(b.s))+"</div>";
  }).join("");
  document.querySelectorAll(".card").forEach(c=>c.classList.remove("on"));
  document.querySelector('[data-card="'+i+'"]').classList.add("on");
};
</script></body></html>`;
}

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function main() {
  const spec = JSON.parse(fs.readFileSync(process.argv[2], "utf-8"));
  await app.whenReady();
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    useContentSize: true,
    enableLargerThanScreen: true, // 离屏也要尽量请求满 1920×1080
    webPreferences: { offscreen: true },
  });
  win.setContentSize(WIDTH, HEIGHT);

  /** 窗口常被系统钳到比 1920×1080 小；用宽高比里更紧的一边算 zoom，避免只裁右下角/只剩左上角一坨。 */
  function applyViewportZoom() {
    const [realW, realH] = win.getContentSize();
    const z = Math.min(1, realW / WIDTH, realH / HEIGHT);
    win.webContents.setZoomFactor(z);
    return { realW, realH, z };
  }

  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(pageHtml(spec.cards)));
  let vp = applyViewportZoom();
  console.log("viewport", `${vp.realW}x${vp.realH}`, "zoom", vp.z.toFixed(4));

  // 字体/KaTeX 就绪（load 后偶发 zoom 被重置，再套一次）
  await win.webContents.executeJavaScript("document.fonts ? document.fonts.ready.then(()=>1) : 1");
  await new Promise((r) => setTimeout(r, 500));
  vp = applyViewportZoom();

  fs.mkdirSync(spec.out, { recursive: true });
  for (let i = 0; i < spec.cards.length; i++) {
    const c = spec.cards[i];
    await win.webContents.executeJavaScript(`window.__renderCard(${i}, ${JSON.stringify(c.body)})`);
    await new Promise((r) => setTimeout(r, 300));
    applyViewportZoom();
    let img = await win.webContents.capturePage();
    const { width: cw, height: ch } = img.getSize();
    if (cw !== WIDTH || ch !== HEIGHT) {
      img = img.resize({ width: WIDTH, height: HEIGHT, quality: "best" });
    }
    fs.writeFileSync(path.join(spec.out, c.file), img.toPNG());
    console.log("card", c.file, `${cw}x${ch} -> ${WIDTH}x${HEIGHT}`);
  }
  app.exit(0);
}

main().catch((e) => {
  console.error(e);
  app.exit(1);
});
