import type { BridgeCommandInfo } from "./types.js";
import { similarity } from "./stringMetrics.js";

export type SwCommandMatchResult = {
  bestCommand: BridgeCommandInfo | null;
  bestScore: number;
  candidates: BridgeCommandInfo[];
};

function tokenize(text: string): string[] {
  const list: string[] = [];
  if (!text.trim()) return list;
  for (const part of text.split(/[\s,，。.;；:：()（）/\-_]+/)) {
    const p = part.trim();
    if (p.length >= 2) list.push(p);
  }
  if (list.length <= 1 && text.length >= 4) {
    for (let i = 0; i < text.length - 1; i++) {
      for (let len = 2; len <= 4 && i + len <= text.length; len++) {
        const sub = text.slice(i, i + len).trim();
        if (sub.length >= 2 && !list.includes(sub)) list.push(sub);
      }
    }
  }
  return list;
}

function equalsIgnoreCase(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function scoreCommand(
  input: string,
  tokens: string[],
  cmd: BridgeCommandInfo,
): number {
  const name = (cmd.name ?? "").trim();
  const localizedName = (cmd.localizedName ?? "").trim();
  const tooltip = (cmd.tooltip ?? "").trim();
  if (equalsIgnoreCase(input, name) || equalsIgnoreCase(input, localizedName)) {
    return 1;
  }
  const allText = `${name} ${localizedName} ${tooltip}`.toLowerCase();
  const inputLower = input.toLowerCase();
  let score = 0;
  if (allText.includes(inputLower)) score += 0.65;
  if (tokens.length > 0) {
    const hit = tokens.filter(
      (t) => t.length >= 2 && allText.includes(t.toLowerCase()),
    ).length;
    score += 0.3 * (hit / tokens.length);
  }
  const nameSim = Math.max(
    similarity(inputLower, name.toLowerCase()),
    similarity(inputLower, localizedName.toLowerCase()),
  );
  score += 0.25 * nameSim;
  return Math.min(score, 1);
}

export function matchSwCommand(
  userInput: string,
  commands: BridgeCommandInfo[],
): SwCommandMatchResult {
  const result: SwCommandMatchResult = {
    bestCommand: null,
    bestScore: 0,
    candidates: [],
  };
  if (!userInput.trim() || !commands?.length) return result;
  const input = userInput.trim();
  const tokens = tokenize(input);
  const scored: { cmd: BridgeCommandInfo; score: number }[] = [];
  for (const cmd of commands) {
    const score = scoreCommand(input, tokens, cmd);
    if (score > 0) scored.push({ cmd, score });
  }
  if (scored.length === 0) return result;
  scored.sort((a, b) => b.score - a.score);
  result.bestCommand = scored[0]!.cmd;
  result.bestScore = scored[0]!.score;
  result.candidates = scored.slice(0, 3).map((x) => x.cmd);
  return result;
}
