/**
 * 多开写入：revStore CAS 状态机 + 文档合并纯函数。
 * 运行：npx tsx scripts/test-multi-writer.ts
 */
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { casWrite, _resetForTest } from "../server/revStore.mjs";
import {
  mergeById,
  mergeCanvasPayloads,
  mergeChatMessageLists,
  mergeTodoPayloads,
} from "../src/docMerge.ts";

let failed = 0;

function assert(cond: unknown, message: string): void {
  if (!cond) {
    failed += 1;
    console.error("FAIL", message);
  }
}

async function writeRev(file: string, rev: number, extra: Record<string, unknown> = {}): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  await writeFile(file, `${JSON.stringify({ rev, ...extra })}\n`, "utf8");
}

async function main(): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "multi-writer-"));
  const file = path.join(dir, "doc.json");
  try {
    _resetForTest();
    const first = await casWrite(file, undefined, async (currentRev) => {
      const rev = currentRev + 1;
      await writeRev(file, rev, { tasks: [{ id: "a" }] });
      return { rev };
    });
    assert(first.ok && first.rev === 1, "首次无 baseRev 应写入 rev=1");

    const second = await casWrite(file, 1, async (currentRev) => {
      const rev = currentRev + 1;
      await writeRev(file, rev, { tasks: [{ id: "a" }, { id: "b" }] });
      return { rev };
    });
    assert(second.ok && second.rev === 2, "baseRev 匹配应写入 rev=2");

    const stale = await casWrite(file, 0, async () => {
      throw new Error("stale 分支不应写盘");
    });
    assert(!stale.ok && stale.reason === "stale" && stale.currentRev === 2, "过期 baseRev 应返回 stale");
    const onDisk = JSON.parse(await readFile(file, "utf8")) as { rev: number; tasks: { id: string }[] };
    assert(onDisk.rev === 2 && onDisk.tasks.length === 2, "stale 不得改文件");

    _resetForTest();
    const raceFile = path.join(dir, "race.json");
    await writeRev(raceFile, 0);
    const [left, right] = await Promise.all([
      casWrite(raceFile, 0, async (currentRev) => {
        await new Promise((r) => setTimeout(r, 20));
        const rev = currentRev + 1;
        await writeRev(raceFile, rev, { who: "left" });
        return { rev };
      }),
      casWrite(raceFile, 0, async (currentRev) => {
        const rev = currentRev + 1;
        await writeRev(raceFile, rev, { who: "right" });
        return { rev };
      }),
    ]);
    const oks = [left, right].filter((r) => r.ok);
    const stales = [left, right].filter((r) => !r.ok);
    assert(oks.length === 1 && stales.length === 1, "并发相同 baseRev 只能有一个成功");

    const merged = mergeById(
      [{ id: "a", v: 1 }, { id: "b", v: 2 }],
      [{ id: "b", v: 9 }, { id: "c", v: 3 }],
      new Set(["b"]),
    );
    assert(merged.map((x) => `${x.id}:${x.v}`).join(",") === "a:1,b:2,c:3", "dirty id 本地优先，远端新增保留");

    const todos = mergeTodoPayloads(
      { tasks: [{ id: "a", title: "local" }] },
      { tasks: [{ id: "a", title: "remote" }, { id: "z", title: "new" }] },
      new Set(),
    );
    const titles = (todos.tasks as { id: string; title: string }[]).map((t) => `${t.id}:${t.title}`).join(",");
    assert(titles === "a:remote,z:new", "未标 dirty 时冲突取远端");

    const chats = mergeChatMessageLists(
      [{ id: "1", createdAt: 1, content: "remote" }],
      [{ id: "1", createdAt: 1, content: "local" }, { id: "2", createdAt: 2, content: "only-local" }],
    );
    assert(chats.map((m) => m.id).join(",") === "1,2", "聊天合并保留本地独有消息");

    const canvases = mergeCanvasPayloads(
      { canvases: [{ id: "c1", name: "L" }] },
      { canvases: [{ id: "c1", name: "R" }, { id: "c2", name: "N" }] },
      new Set(["c1"]),
    );
    const names = (canvases.canvases as { id: string; name: string }[]).map((c) => `${c.id}:${c.name}`).join(",");
    assert(names === "c1:L,c2:N", "画布 dirty 本地优先");

    if (failed) {
      console.error(`${failed} assertion(s) failed`);
      process.exit(1);
    }
    console.log("PASS multi-writer");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

void main();
