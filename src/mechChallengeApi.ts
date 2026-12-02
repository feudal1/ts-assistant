import { fetchChatApi } from "./chatProxyUrl";

export type MechChallengeDifficulty = "easy" | "medium" | "hard";

export type MechTrajectoryPoint = { x: number; y: number; z?: number };

export type MechChallenge = {
  id: string;
  title: string;
  mechanism: string;
  scenario: string;
  task: string;
  input: string;
  trajectory: {
    frame: string;
    type: string;
    equation: string;
    points: MechTrajectoryPoint[];
    direction: string;
    phase: string;
  };
  constraints: string[];
  deliverables: string[];
  acceptance: string[];
  hints: string[];
  referenceIdea: string;
  difficulty: MechChallengeDifficulty;
  model?: string;
  generatedAt: string;
};

export async function generateMechChallenge(input: {
  difficulty: MechChallengeDifficulty;
  requirement?: string;
  avoidTitles?: string[];
}): Promise<MechChallenge> {
  const res = await fetchChatApi("/api/mech-challenge/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const text = await res.text();
  let data: { ok?: boolean; message?: string; challenge?: MechChallenge } = {};
  try {
    data = text ? (JSON.parse(text) as typeof data) : {};
  } catch {
    throw new Error("机械需求接口返回不是 JSON");
  }
  if (!res.ok || !data.ok || !data.challenge) {
    throw new Error(data.message || "机械需求题生成失败");
  }
  return data.challenge;
}
