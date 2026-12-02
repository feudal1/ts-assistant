/** Run against npm run dev + API: node tests/feudalworld-viewer-ui.mjs */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.FEUDALWORLD_TEST_ORIGIN || "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true, channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  let decisions = 0;
  let sceneImage = "";
  await page.route("**/api/game-buddy/aiped-state", (route) => route.fulfill({ status: 503, json: { ok: false, online: false, message: "test offline" } }));
  await page.route("**/api/endfield/companion", (route) => {
    decisions++;
    const request = route.request().postDataJSON();
    if (request.image) {
      assert.match(request.image, /^data:image\/jpeg;base64,/);
      sceneImage = request.image;
    }
    return route.fulfill({ json: { ...(request.residentId === 'teacher' && request.message ? {skill:'make_lesson_video'} : {}), action: request.message ? "jump" : "follow", say: request.message ? "好，跳一下！" : "我跟着你。", model: "test-model" } });
  });
  await page.addInitScript(() => {
    window.__testButtons = Array.from({length: 17}, () => ({ pressed: false, value: 0 }));
    navigator.getGamepads = () => [{ connected: true, axes: [0,0,0,0], buttons: window.__testButtons }];
  });
  page.on("pageerror", (error) => { if (!errors.length) console.error(error.stack); errors.push(error.message); });
  // Isolate the test's selection from the user's shared character/scene.
  let view = { model: "builtin:riverbend-traveler", scene: "河湾小镇（轻量）" };
  await page.route("**/api/endfield/view", (route) => {
    if (route.request().method() === "PUT") view = { ...view, ...route.request().postDataJSON() };
    return route.fulfill({ json: view });
  });
  // This test mounts a single page without Vite's HTML transform; HMR is unnecessary.
  await page.route("**/@vite/client", (route) => route.fulfill({ contentType: "text/javascript", body: "export const createHotContext = () => ({accept(){},prune(){},dispose(){},invalidate(){},on(){},send(){},data:{}}); export const injectQuery = (url) => url; export const updateStyle = (id, content) => { const style = document.createElement('style'); style.textContent = content; document.head.append(style); }; export const removeStyle = () => {};" }));
  await page.route("**/__feudalworld_viewer_test__", (route) => route.fulfill({ contentType: "text/html", body: `
    <style>html,body,#root{height:100%;margin:0}#root{display:flex}</style><div id="root"></div>
    <script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      const [{default:React},{default:ReactDOM},{default:Page}] = await Promise.all([
        import('/node_modules/.vite/deps/react.js'), import('/node_modules/.vite/deps/react-dom_client.js'),
        import('/src/EndfieldPage.tsx')]);
      ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Page));
    </script>` }));
  const question = { id: 'teacher_generated', subject: 'math', stem: '计算1+1并验算', choices: null, answer: '2', analysis: '整数加法。', copyText: '计算1+1并验算', date: '2026-11-03', generatedAt: '2026-11-03T04:00:00Z' };
  let graded = 0, generated = 0, videoRequests = 0;
  let jobs = [];
  await page.route('**/api/endfield/teacher/study?*', route => route.fulfill({ json: { ok: true, today: '2026-11-03', totalQuestions: 1, daily: [{date:'2026-11-03',generated:1,attempted:graded?1:0,reviewed:graded?1:0,accepted:graded>1?1:0}], note:'生成题目不算做题。' } }));
  await page.route('**/api/endfield/teacher/videos', route => {
    if (route.request().method() === 'POST') {
      assert.equal(route.request().postDataJSON().questionId, question.id);
      videoRequests++;
      jobs = [{id:'tv_test',questionId:question.id,title:'加法精讲',status:'ready',mediaUrl:'/teacher-test.mp4'}];
      return route.fulfill({status:202,json:{ok:true,job:jobs[0]}});
    }
    return route.fulfill({json:{ok:true,jobs}});
  });
  await page.route('**/teacher-test.mp4', route => route.fulfill({status:200,contentType:'video/mp4',body:''}));
  await page.route('**/api/kaoyan/history?*', route => route.fulfill({json:{ok:true,questions:[question]}}));
  await page.route('**/api/kaoyan/generate', route => {generated++;return route.fulfill({json:{ok:true,question,cache:{id:question.id,seq:1}}});});
  await page.route('**/api/endfield/teacher/accept', route => {
    const body=route.request().postDataJSON();
    assert.equal(body.questionId, question.id); assert.ok(body.draft.includes('1+1'));
    graded++;
    return route.fulfill({json:{ok:true,passed:graded>1,score:graded>1?9:3,verdict:graded>1?'通过':'需重做',review:graded>1?'过程完整。[评分:9/10][验收:通过]':'请补验算。[评分:3/10][验收:需重做]'}});
  });
  await page.goto(`${origin}/__feudalworld_viewer_test__`);
  await page.waitForFunction(() => window.__endfieldMesh?.userData.feudalLocomotion, null, { timeout: 60000 });
  console.log("Lightweight character loaded");
  await page.waitForFunction(() => document.querySelectorAll('.feudalworld-resident').length === 8);
  await page.getByRole('button', {name:'镇民 · 七职业街区',exact:true}).click();
  await page.getByRole('button', {name:'与知秋（教师）对话',exact:true}).click();
  await page.getByRole('heading', {name:'河湾学堂 · 知秋老师',exact:true}).waitFor();
  await page.getByText(/题库共 1 题 · 今天做题 0 题/).waitFor();
  const before=await page.evaluate(()=>window.__endfieldMesh.position.toArray());
  await page.keyboard.down('KeyW'); await page.waitForTimeout(250); await page.keyboard.up('KeyW');
  assert.deepEqual(await page.evaluate(()=>window.__endfieldMesh.position.toArray()),before,'classroom must pause player movement');
  await page.getByRole('button',{name:'老师布置一题',exact:true}).click();
  await page.getByText('计算1+1并验算',{exact:true}).first().waitFor();
  assert.equal(generated,1);
  await page.getByLabel('交给老师的解题过程').fill('1+1=2');
  await page.getByRole('button',{name:'交卷验收',exact:true}).click();
  await page.getByText('验收未通过 · 3/10 · 需重做',{exact:true}).waitFor();
  await page.getByLabel('交给老师的解题过程').fill('1+1=2，验算2-1=1');
  await page.getByRole('button',{name:'交卷验收',exact:true}).click();
  await page.getByText('验收通过 · 9/10 · 通过',{exact:true}).waitFor();
  await page.getByText(/今天做题 1 题 · 已批改 1 题 · 验收通过 1 题/).waitFor();
  await page.getByRole('button',{name:'生成本题教学视频',exact:true}).click();
  await page.getByLabel('教学视频任务').locator('video').waitFor({state:'attached'});
  assert.equal(videoRequests,1);
  assert.equal(await page.getByLabel('教学视频任务').locator('video').getAttribute('src'),'/teacher-test.mp4');
  await page.getByText('与知秋对话 / 跟随', {exact:true}).click();
  const aiVideo = page.waitForResponse(response => response.url().endsWith('/api/endfield/teacher/videos') && response.request().method() === 'POST');
  await page.getByLabel('对知秋说话').fill('请生成教学视频');
  await page.getByLabel('知秋对话').getByRole('button',{name:'发送',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="河湾学堂"]').textContent.includes('已有教学视频'));
  await aiVideo;
  assert.equal(videoRequests,2,'teacher AI skill dispatch reaches video endpoint');
  await page.getByLabel('河湾学堂').evaluate(el=>el.parentElement.parentElement.parentElement.scrollTop=0);
  await page.screenshot({path:'E:/tmp/feudalworld-teacher-ui.png'});
  await page.getByRole('button',{name:'关闭课堂',exact:true}).click();
  await page.getByLabel('河湾学堂').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.__endfieldMesh.userData.feudalClassroomOpen),false);
  assert.deepEqual(errors,[]);
  console.log('Teacher classroom, real quiz component, strict acceptance, study counts and video skill dispatch verified');
} finally { await browser.close(); }
