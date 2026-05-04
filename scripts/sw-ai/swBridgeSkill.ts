import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SkillPath = join(__dirname, "swBridgeSkill.md");

const BeginMarker = "<!-- SW_AI_LLM_BEGIN -->";
const EndMarker = "<!-- SW_AI_LLM_END -->";

function readSkillFile(): string {
  try {
    return readFileSync(SkillPath, "utf8");
  } catch {
    return "";
  }
}

/** 供 LLM system 提示注入的简短规则（从 swBridgeSkill.md 中抽取）。 */
export function getSwBridgeLlmInjectSection(): string {
  const full = readSkillFile();
  const start = full.indexOf(BeginMarker);
  const end = full.indexOf(EndMarker);
  if (start < 0 || end <= start) {
    return "";
  }
  return full.slice(start + BeginMarker.length, end).trim();
}

/** 在原有 system 提示末尾追加 SolidWorks 桥接说明（无标记则原样返回）。 */
export function appendSwBridgeSkillToSystemPrompt(base: string): string {
  const inj = getSwBridgeLlmInjectSection();
  if (!inj) {
    return base.trim();
  }
  return `${base.trim()}\n\n---\n${inj}`;
}
