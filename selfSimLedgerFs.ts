import fs from "node:fs";
import path from "node:path";

/** 现场账本候选路径：优先读最新 as_of，避免用到编译进页面的旧副本。 */
export function selfSimLedgerCandidatePaths(...roots: string[]): string[] {
  const out: string[] = [
    "/workspace/stock-sim-qqbot/data/self_sim_ledger.json",
    "C:\\code\\code\\stock-sim-qqbot\\data\\self_sim_ledger.json",
    "E:\\code\\ts-assistant\\src\\stock\\self_sim_ledger.json",
  ];
  for (const root of roots) {
    if (!root) continue;
    out.push(path.join(root, "src/stock/self_sim_ledger.json"));
  }
  return [...new Set(out)];
}

export function readLatestSelfSimLedger(...roots: string[]): { ledger: unknown; path: string } | null {
  let best: { ledger: Record<string, unknown>; path: string; asOf: string; mtime: number } | null = null;
  for (const p of selfSimLedgerCandidatePaths(...roots)) {
    try {
      if (!fs.existsSync(p)) continue;
      const ledger = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
      if (!ledger || typeof ledger !== "object" || !ledger.books) continue;
      const asOf = String(ledger.as_of || "");
      const mtime = fs.statSync(p).mtimeMs;
      if (
        !best ||
        asOf > best.asOf ||
        (asOf === best.asOf && mtime > best.mtime)
      ) {
        best = { ledger, path: p, asOf, mtime };
      }
    } catch {
      // skip unreadable candidates
    }
  }
  return best ? { ledger: best.ledger, path: best.path } : null;
}
