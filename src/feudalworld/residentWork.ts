import catalog from "./residentSkills.json";
import { NPC_ROSTER } from "./npcRoster";

export type Resource = "coins" | "seeds" | "crops" | "grain" | "ore" | "ingots" | "tools" | "herbs" | "potions" | "meals" | "health" | "energy" | "security" | "training";
export const RESOURCE_NAMES: Record<Resource, string> = { coins: "金币", seeds: "种子", crops: "庄稼", grain: "粮食", ore: "矿石", ingots: "铁锭", tools: "工具", herbs: "草药", potions: "药剂", meals: "热饭", health: "生命", energy: "体力", security: "治安", training: "训练经验" };
export type Skill = { id: string; resident: string; kind?: string; name: string; seconds: number; cost: Partial<Record<Resource, number>>; gain: Partial<Record<Resource, number>>; description: string };
export const RESIDENT_SKILLS = catalog as Skill[];
export type WorkState = {
  resources: Record<Resource, number>;
  jobs: { resident: string; skill: string; started: number; ends: number }[];
  readyAt: Record<string, number>; automatic: boolean; log: string[];
};
export function initialWorkState(): WorkState {
  return { resources: { coins: 30, seeds: 4, crops: 0, grain: 6, ore: 6, ingots: 0, tools: 0, herbs: 2, potions: 0, meals: 0, health: 65, energy: 60, security: 40, training: 0 }, jobs: [], readyAt: {}, automatic: true, log: [] };
}
export function skillsFor(resident: string) { return RESIDENT_SKILLS.filter(skill => skill.resident === resident || skill.resident === "all"); }
export function skillUnavailable(state: WorkState, resident: string, id: string, now: number): string {
  const skill = NPC_ROSTER.some(npc => npc.id === resident) ? skillsFor(resident).find(skill => skill.id === id) : undefined;
  if (!skill) return "没有这项职业技能";
  if (skill.kind === "teacher") return "请在河湾学堂中执行";
  if (state.jobs.some(job => job.resident === resident)) return "正在工作，请等完成";
  if ((state.readyAt[resident] ?? 0) > now) return "稍作休息后才能继续";
  for (const [key, count] of Object.entries(skill.cost)) if (state.resources[key as Resource] < count!) return `${RESOURCE_NAMES[key as Resource]}不足`;
  if (Object.entries(skill.gain).every(([key]) => ["health", "energy", "security"].includes(key) && state.resources[key as Resource] >= 100)) return "已经恢复到上限";
  return "";
}
export function startWork(state: WorkState, resident: string, id: string, now: number): { state: WorkState; message: string; ok: boolean } {
  const reason = skillUnavailable(state, resident, id, now);
  if (reason) return { state, message: reason, ok: false };
  const skill = skillsFor(resident).find(skill => skill.id === id)!;
  const resources = { ...state.resources };
  for (const [key, count] of Object.entries(skill.cost)) resources[key as Resource] -= count!;
  return { state: { ...state, resources, jobs: [...state.jobs, { resident, skill: id, started: now, ends: now + skill.seconds * 1000 }] }, message: `开始${skill.name}（${skill.seconds}秒）`, ok: true };
}
export function finishWork(state: WorkState, now: number): WorkState {
  const completed = state.jobs.filter(job => job.ends <= now);
  if (!completed.length) return state;
  const resources = { ...state.resources }, readyAt = { ...state.readyAt }, log = [...state.log];
  for (const job of completed) {
    const skill = skillsFor(job.resident).find(skill => skill.id === job.skill)!;
    const gains: string[] = [];
    for (const [key, count] of Object.entries(skill.gain)) {
      const resource = key as Resource;
      const before = resources[resource];
      resources[resource] = ["health", "energy", "security"].includes(resource) ? Math.min(100, before + count!) : before + count!;
      gains.push(`${RESOURCE_NAMES[resource]}+${resources[resource] - before}`);
    }
    readyAt[job.resident] = now + 8000;
    log.push(`${job.resident} 完成${skill.name}：${gains.join("、")}`);
  }
  return { ...state, resources, readyAt, log: log.slice(-30), jobs: state.jobs.filter(job => job.ends > now) };
}
export function automaticSkill(state: WorkState, resident: string, now: number): string | undefined {
  const priorities: Record<string, string[]> = { farmer: ["harvest", "sow"], smith: ["forge", "smelt"], merchant: ["sell", "restock"], healer: ["brew", "gather"], guard: ["patrol"], innkeeper: ["cook"] };
  return priorities[resident]?.find(id => !skillUnavailable(state, resident, id, now));
}

const STORAGE_KEY = "feudalworld-resident-work-v1";
export function loadWorkState(): WorkState {
  const base = initialWorkState();
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!stored || typeof stored !== "object") return base;
    for (const key of Object.keys(base.resources) as Resource[]) {
      const value = stored.resources?.[key];
      if (Number.isFinite(value) && value >= 0) base.resources[key] = Math.min(value, ["health", "energy", "security"].includes(key) ? 100 : 1000000);
    }
    // Pending jobs have already reserved ingredients. Restore only validated catalog entries.
    const restored = new Set<string>();
    base.jobs = Array.isArray(stored.jobs) ? stored.jobs.filter((job: WorkState["jobs"][number]) => {
      if (!job || restored.has(job.resident) || !NPC_ROSTER.some(npc => npc.id === job.resident) || !Number.isFinite(job.started) || !Number.isFinite(job.ends) || job.ends < job.started || !skillsFor(job.resident).some(skill => skill.id === job.skill)) return false;
      restored.add(job.resident); return true;
    }).slice(0, NPC_ROSTER.length) : [];
    for (const npc of NPC_ROSTER) if (Number.isFinite(stored.readyAt?.[npc.id])) base.readyAt[npc.id] = Math.min(Date.now() + 8000, stored.readyAt[npc.id]);
    base.log = Array.isArray(stored.log) ? stored.log.slice(-30).map((line: unknown) => String(line).slice(0, 200)) : [];
    base.automatic = stored.automatic !== false;
  } catch { /* A blocked or corrupt browser store does not prevent playing. */ }
  return base;
}
export function saveWorkState(state: WorkState) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Keep playing in memory. */ } }
