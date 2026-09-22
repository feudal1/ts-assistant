/**
 * 服务端项目文件 CAS：每路径一个进程内互斥 + 文件内 rev 字段校验。
 * GET 附带 rev；PUT 带 baseRev 校验——不匹配返回 stale（409 语义），未携带 baseRev 视为旧客户端放行（LWW）。
 * rev 每次直读文件：外部脚本直接改盘也能立刻对上，不依赖内存缓存。
 */
import fs from "node:fs/promises";

const pathLocks = new Map(); // filePath -> tail of promise chain

function withPathLock(filePath, fn) {
  const prev = pathLocks.get(filePath) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  pathLocks.set(
    filePath,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

async function readRevFromFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    if (!text.trim()) return 0;
    const parsed = JSON.parse(text);
    return Number.isFinite(parsed?.rev) ? Number(parsed.rev) : 0;
  } catch (err) {
    if (err && typeof err === "object" && err.code === "ENOENT") return 0;
    throw err;
  }
}

/** 读取文件当前 rev（文件不存在/无 rev 字段 = 0） */
export async function getRev(filePath) {
  return readRevFromFile(filePath);
}

/**
 * CAS 写：进程内按路径串行 → 校验 baseRev → 执行 writer（写盘 + 返回最终 rev）。
 * @param {string} filePath
 * @param {number|undefined} baseRev 客户端最后见到的 rev；undefined/NaN = 旧客户端，放行
 * @param {(currentRev:number)=>Promise<{rev:number}>} writer
 * @returns {Promise<{ok:true, rev:number}|{ok:false, reason:"stale", currentRev:number}>}
 */
export async function casWrite(filePath, baseRev, writer) {
  return withPathLock(filePath, async () => {
    const currentRev = await readRevFromFile(filePath);
    if (baseRev !== undefined && baseRev !== null && Number.isFinite(Number(baseRev)) && Number(baseRev) !== currentRev) {
      return { ok: false, reason: "stale", currentRev };
    }
    const result = await writer(currentRev);
    return { ok: true, rev: result.rev };
  });
}

/** 测试用：清空互斥队列 */
export function _resetForTest() {
  pathLocks.clear();
}
