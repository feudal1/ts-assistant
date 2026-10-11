// git-pull-server.mjs
// 本机 HTTP 服务：让目标机器通过 HTTP 直接拉取本机仓库的代码。
// 注意：my_python 不是独立的 git 仓库，它是主仓库 C:\code\code 下的一个子目录，
//       所以服务的是整个主仓库（含 my_python/ 子目录），仓库别名仍叫 my_python。
// 用法：
//   1) 在本机（192.168.1.15）启动： node git-pull-server.mjs
//   2) 目标机器（192.168.1.10）执行：
//        cd D:\code\code
//        git remote add localpc http://192.168.1.15:16000/my_python
//        git pull localpc master --allow-unrelated-histories
// 协议：实现 Git 智能 HTTP（dumb 模式不支持 push，但足够支持 pull/clone）
//   GET /my_python/info/refs?service=git-upload-pack  ->  列出 refs
//   POST /my_python/git-upload-pack                  ->  upload-pack 协商 + pack

import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HOST = '0.0.0.0';
const PORT = Number(process.env.GIT_PULL_PORT || 16000);
// 本脚本位于仓库根目录，REPO_DIR 就是脚本所在目录（真正的 git 仓库）。
const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

// ---- helpers ----
function runGit(args, { input, cwd = REPO_DIR } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn('git', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    const outChunks = [];
    const errChunks = [];
    proc.stdout.on('data', (b) => outChunks.push(b));
    proc.stderr.on('data', (b) => errChunks.push(b));
    proc.on('error', reject);
    proc.on('close', (code) => {
      const stdout = Buffer.concat(outChunks);
      const stderr = Buffer.concat(errChunks).toString('utf8');
      if (code !== 0) {
        reject(new Error(`git ${args.join(' ')} failed (code=${code}): ${stderr}`));
        return;
      }
      resolve({ stdout, stderr });
    });
    if (input) {
      proc.stdin.end(input);
    } else {
      proc.stdin.end();
    }
  });
}

// pkt-line 编码：4 位 16 进制长度 + 数据；0000 表示 flush
function pktLine(data) {
  if (data == null) return Buffer.from('0000', 'ascii');
  const len = data.length + 4;
  return Buffer.concat([
    Buffer.from(len.toString(16).padStart(4, '0'), 'ascii'),
    Buffer.isBuffer(data) ? data : Buffer.from(data, 'binary'),
  ]);
}

function pktFlush() {
  return Buffer.from('0000', 'ascii');
}

// ---- route handlers ----
async function handleInfoRefs(repoPath, service) {
  // git-upload-pack 和 git-receive-pack 都允许列出 refs
  const { stdout } = await runGit(
    ['upload-pack', '--stateless-rpc', '--advertise-refs', repoPath],
    { cwd: REPO_DIR }
  );
  // 服务端广告前缀
  const header = Buffer.concat([
    pktLine(`# service=${service}\n`),
    pktFlush(),
  ]);
  return Buffer.concat([header, stdout]);
}

async function handleUploadPack(repoPath, body) {
  const proc = spawn('git', ['upload-pack', '--stateless-rpc', repoPath], {
    cwd: REPO_DIR,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const outChunks = [];
  proc.stdout.on('data', (b) => outChunks.push(b));
  proc.stderr.on('data', () => {});
  proc.on('error', (e) => console.error('[upload-pack error]', e));
  proc.stdin.end(body);
  await new Promise((resolve) => proc.on('close', resolve));
  return Buffer.concat(outChunks);
}

// ---- server ----
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    // 形如 /my_python/info/refs 或 /my_python/git-upload-pack
    const parts = url.pathname.replace(/^\/+/, '').split('/');
    if (process.env.DEBUG_GIT_PULL) {
      console.log('[debug]', req.method, JSON.stringify(req.url), 'parts=', JSON.stringify(parts));
    }
    const repoAlias = parts[0] || 'my_python';
    const action = parts.slice(1).join('/');

    // 无仓库前缀的运维接口（/health）先于仓库校验处理
    if (req.method === 'GET' && parts.length === 1 && parts[0] === 'health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, repo: REPO_DIR, port: PORT, host: HOST }));
      return;
    }

    // 简单校验：只允许一个仓库别名 "my_python"
    if (repoAlias !== 'my_python') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('repo not found\n');
      return;
    }

    if (req.method === 'GET' && action === 'info/refs') {
      const service = url.searchParams.get('service') || 'git-upload-pack';
      if (!/^git-(upload|receive)-pack$/.test(service)) {
        res.writeHead(403).end('forbidden service');
        return;
      }
      const body = await handleInfoRefs(REPO_DIR, service);
      res.writeHead(200, {
        'Content-Type': `application/x-${service}-advertisement`,
        'Cache-Control': 'no-cache',
      });
      res.end(body);
      return;
    }

    if (req.method === 'POST' && action === 'git-upload-pack') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      const out = await handleUploadPack(REPO_DIR, body);
      res.writeHead(200, {
        'Content-Type': 'application/x-git-upload-pack-result',
        'Cache-Control': 'no-cache',
      });
      res.end(out);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found\n');
  } catch (e) {
    console.error('[server error]', e);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(`server error: ${e.message}\n`);
  }
});

server.listen(PORT, HOST, () => {
  const nets = os.networkInterfaces();
  const addrs = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) addrs.push(net.address);
    }
  }
  console.log(`[git-pull-server] listening on http://0.0.0.0:${PORT}`);
  console.log(`[git-pull-server] repo dir: ${REPO_DIR}`);
  console.log(`[git-pull-server] local IPs: ${addrs.join(', ') || '(none)'}`);
  console.log(`[git-pull-server] target machine should run:`);
  console.log(`  git remote add localpc http://${addrs[0] || '192.168.1.15'}:${PORT}/my_python`);
  console.log(`  git pull localpc master --allow-unrelated-histories`);
});