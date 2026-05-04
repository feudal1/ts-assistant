import fs from "node:fs";
import path from "node:path";
import type { ChatTurn } from "./types.js";
import { localMyCDir } from "./paths.js";

const DefaultMaxTurns = 20;

export class ChatHistoryStore {
  private readonly historyFilePath: string;

  constructor() {
    const dir = localMyCDir("ai_chat");
    fs.mkdirSync(dir, { recursive: true });
    this.historyFilePath = path.join(dir, "history.json");
  }

  getHistoryFilePath(): string {
    return this.historyFilePath;
  }

  load(): ChatTurn[] {
    try {
      if (!fs.existsSync(this.historyFilePath)) return [];
      const json = fs.readFileSync(this.historyFilePath, "utf8");
      const data = JSON.parse(json) as ChatTurn[];
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  save(turns: ChatTurn[], maxTurns = DefaultMaxTurns): void {
    try {
      let safeTurns = (turns ?? []).filter(
        (t) => t.role?.trim() && t.content?.trim(),
      );
      if (safeTurns.length > maxTurns) {
        safeTurns = safeTurns.slice(safeTurns.length - maxTurns);
      }
      fs.writeFileSync(
        this.historyFilePath,
        JSON.stringify(safeTurns, null, 2),
        "utf8",
      );
    } catch {
      /* ignore */
    }
  }

  clear(): void {
    this.save([]);
  }
}
