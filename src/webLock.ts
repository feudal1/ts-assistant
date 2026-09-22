/** 同源跨页签临界区：Web Locks API，不支持时退化为页内 Promise 队列 */

const queues = new Map<string, Promise<unknown>>();

export async function withWebLock<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (locks?.request) {
    return locks.request(name, { mode: "exclusive" }, async () => fn());
  }
  // 退化：仅串行本页内的同名任务（跨页签仍靠服务端 CAS / 文件锁兜底）
  const prev = queues.get(name) ?? Promise.resolve();
  const run = prev.then(() => fn());
  queues.set(
    name,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}
