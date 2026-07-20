import { requestAssistantReply } from "./chatAssistantReply";

export type BeamDimensionCandidate = {
  featureName: string;
  featureTypeName: string;
  dimensionName: string;
  dimensionFullName: string;
  valueMm: number;
  valueType: string;
  dimensionType: number;
  linkedVariableName?: string;
};

export type BeamDimensionMapping = {
  dimensionFullName: string;
  reason?: string;
};

export type BeamDimensionMatchResult = {
  centerDistance?: BeamDimensionMapping | null;
  edgeDistance?: BeamDimensionMapping | null;
  totalLength?: BeamDimensionMapping | null;
  holeCount?: BeamDimensionMapping | null;
};

export type BeamDimensionConfirmedMapping = {
  partIdentifier: string;
  mapping: Record<string, string | undefined>;
  updatedAt: number;
};

export const BEAM_DIMENSION_MAPPING_STORAGE_KEY = "fixed_beam_dimension_mapping_history";

export function buildBeamDimensionPrompt(
  candidates: BeamDimensionCandidate[],
  expected: {
    centerDistanceMm: number;
    edgeDistanceMm: number;
    totalLengthMm: number;
    holeCount: number;
  },
  previousMappings: BeamDimensionConfirmedMapping[],
): string {
  const uniqueCandidates = Array.from(
    new Map(candidates.map((c) => [c.dimensionFullName, c])).values()
  );

  const candidateLines = uniqueCandidates
    .map(
      (c, i) => {
        const isCount = c.valueType === "阵列数";
        const valueText = isCount ? `${c.valueMm.toFixed(0)} 个` : `${c.valueMm.toFixed(4)} mm`;
        return `${i + 1}. 全名=${c.dimensionFullName} 当前值=${valueText} ` +
          `类型=${c.valueType} 已关联变量=${c.linkedVariableName || "无"}`;
      },
    )
    .join("\n");

  const previousLines = previousMappings
    .filter((m) => uniqueCandidates.some((c) => c.dimensionFullName === m.mapping.centerDistance))
    .map(
      (m) =>
        `- 零件「${m.partIdentifier}」的历史映射：中心距=${m.mapping.centerDistance || "无"}，` +
        `离边=${m.mapping.edgeDistance || "无"}，总长=${m.mapping.totalLength || "无"}，` +
        `孔数=${m.mapping.holeCount || "无"}`,
    )
    .join("\n");

  return `你是一名 SolidWorks 尺寸识别助手。下面是某个固定梁零件里的候选尺寸（只含尺寸全名和当前数值，候选按全名去重）：

${candidateLines || "（无候选尺寸）"}

固定梁计算后需要确定的数值如下：
- 中心距（节距） = ${expected.centerDistanceMm.toFixed(4)} mm
- 单边离边 = ${expected.edgeDistanceMm.toFixed(4)} mm
- 总长 = ${expected.totalLengthMm.toFixed(4)} mm
- 孔数 = ${expected.holeCount}

${previousLines ? `历史已确认映射如下，请优先参考相似零件的尺寸全名：\n${previousLines}\n` : ""}任务：
根据每个候选的“全名”、当前数值、目标值以及历史映射，只从上述候选的“全名”里判断每个目标最可能对应哪个。
- 中心距：通常是相邻两个孔之间的距离，数值接近 ${expected.centerDistanceMm.toFixed(4)} mm。
- 单边离边：孔到梁端边的距离，数值接近 ${expected.edgeDistanceMm.toFixed(4)} mm。
- 总长：整根梁的长度，数值接近 ${expected.totalLengthMm.toFixed(4)} mm。
- 孔数：孔的总数量，是一个整数，数值接近 ${expected.holeCount}。

请只输出一个 JSON 对象，不要任何解释或 markdown 代码块：
{
  "centerDistance": {"dimensionFullName": "尺寸全名", "reason": "简短理由"},
  "edgeDistance": {"dimensionFullName": "尺寸全名", "reason": "简短理由"},
  "totalLength": {"dimensionFullName": "尺寸全名", "reason": "简短理由"},
  "holeCount": {"dimensionFullName": "尺寸全名", "reason": "简短理由"}
}

如果某项在候选中找不到对应尺寸，请将该字段设为 null。`;
}

function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1].trim();
  const firstBrace = text.indexOf("{");
  if (firstBrace >= 0) return text.slice(firstBrace);
  return text.trim();
}

export type BeamDimensionAskResult = {
  prompt: string;
  mapping: BeamDimensionMatchResult;
  raw: string;
  durationMs: number;
};

export async function askDeepSeekForBeamDimensions(
  candidates: BeamDimensionCandidate[],
  expected: {
    centerDistanceMm: number;
    edgeDistanceMm: number;
    totalLengthMm: number;
    holeCount: number;
  },
  previousMappings: BeamDimensionConfirmedMapping[] = [],
): Promise<BeamDimensionAskResult> {
  const prompt = buildBeamDimensionPrompt(candidates, expected, previousMappings);
  const start = Date.now();
  const reply = await requestAssistantReply([], prompt, {
    plainCompletion: true,
    noMemoryInject: true,
  });
  const durationMs = Date.now() - start;
  const raw = extractJson(reply.displayText);
  try {
    const parsed = JSON.parse(raw) as BeamDimensionMatchResult;
    return {
      prompt,
      raw: reply.displayText,
      durationMs,
      mapping: {
        centerDistance: parsed?.centerDistance ?? null,
        edgeDistance: parsed?.edgeDistance ?? null,
        totalLength: parsed?.totalLength ?? null,
        holeCount: parsed?.holeCount ?? null,
      },
    };
  } catch (e) {
    throw new Error(
      `DeepSeek 返回不是合法 JSON：${e instanceof Error ? e.message : String(e)}\n---\n${reply.displayText}`,
    );
  }
}
