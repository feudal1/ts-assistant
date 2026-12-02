import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const repository = fileURLToPath(new URL('../../feudal3d/', import.meta.url));
let child, nextId = 0, idleTimer;
const pending = new Map();
function stop(error = new Error('四足物理进程已停止')) {
  const previous = child; child = undefined;
  previous?.kill();
  for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
  pending.clear(); clearTimeout(idleTimer);
}
export function simulationRequest(request) {
  if (!child) {
    const local = fileURLToPath(new URL('../../feudal3d/.venv-hexapod/Scripts/python.exe', import.meta.url));
    const unix = fileURLToPath(new URL('../../feudal3d/.venv-hexapod/bin/python', import.meta.url));
    const python = process.env.HEXAPOD_PYTHON || (existsSync(local) ? local : existsSync(unix) ? unix : 'python');
    const running = spawn(python, ['-u', 'simulation/hexapod/quad_direct.py', 'serve'], { cwd: repository, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child = running;
    let errors = '';
    running.stderr.on('data', data => { errors = (errors + data.toString()).slice(-1500); });
    running.on('error', error => { if (child === running) stop(error); });
    running.on('exit', () => { if (child === running) stop(new Error(`四足物理引擎退出，请检查 MuJoCo 环境：${errors}`)); });
    createInterface({ input: running.stdout }).on('line', line => {
      try {
        const reply = JSON.parse(line); const entry = pending.get(reply.id);
        if (!entry) return;
        pending.delete(reply.id); clearTimeout(entry.timer);
        if (reply.error) entry.reject(new Error(reply.error)); else entry.resolve(reply.state);
      } catch { /* MuJoCo diagnostics are not RPC replies. */ }
    });
  }
  clearTimeout(idleTimer); idleTimer = setTimeout(() => stop(), 90000); idleTimer.unref();
  if (pending.size > 32) return Promise.reject(new Error('四足仿真请求过多'));
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => stop(new Error('四足物理仿真超时')), 15000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ ...request, id }) + '\n', error => { if (error) stop(error); });
  });
}
export const stopQuadSimulation = stop;
process.once('exit', () => child?.kill());
export async function handleQuadSimulation(req, res) {
  if (String(req.url).split('?')[0] !== '/api/endfield/quad/simulation' || req.method !== 'POST') return false;
  try {
    let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 2000000) throw new Error('仿真场景过大'); }
    const data = JSON.parse(body);
    if (!['reset', 'step', 'close'].includes(data.op) || typeof data.session !== 'string' || data.session.length > 80) throw new Error('无效仿真请求');
    if (data.op === 'reset' && (!Array.isArray(data.terrain) || data.terrain.length > 5000 || !Array.isArray(data.start) || data.start.length !== 3 || !data.start.every(Number.isFinite))) throw new Error('无效仿真地形：需要有限起点和不超过5000个碰撞体');
    if (data.op === 'step' && data.targets !== undefined && (!Array.isArray(data.targets) || data.targets.length !== 12 || !data.targets.every(Number.isFinite))) throw new Error('无效舵机目标：需要12个有限弧度');
    if (data.op === 'step' && data.walk !== undefined && (!Array.isArray(data.walk) || data.walk.length !== 3 || !data.walk.every(Number.isFinite))) throw new Error('无效步行指令：需要3个有限速度');
    if (data.gait !== undefined && !['baseline', 'crawl'].includes(data.gait)) throw new Error('无效步态：需要 baseline 或 crawl');
    const state = await simulationRequest(data);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(state));
  } catch (error) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ message: error.message }));
  }
  return true;
}
