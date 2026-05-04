import type { SwCommandBridgeClient } from "./client.js";
import type { BridgeEquationInfo } from "./types.js";
import {
  applyEquationNumericBoundsFilter,
  formatNumericValue,
  normalizeEquationValue,
  parseEquationNumericBoundsFilter,
  scoreEquationCandidate,
  tryParseEquationNumericValue,
  tryParseRelativeValueDirective,
} from "./equationUtils.js";

const EquationTaskMaxAttempts = 4;

function isApplyResultClean(updateMessage: string): {
  clean: boolean;
  issue: string;
} {
  const msg = (updateMessage ?? "").trim();
  if (!msg) return { clean: true, issue: "" };
  const m = msg.match(/失败\s*(\d+)\s*条/);
  if (!m) return { clean: true, issue: "" };
  const failCount = Number.parseInt(m[1]!, 10);
  if (!Number.isFinite(failCount) || failCount <= 0)
    return { clean: true, issue: "" };
  return { clean: false, issue: msg };
}

async function verifyEquationUpdated(
  client: SwCommandBridgeClient,
  variableName: string,
  expectedValue: string,
): Promise<boolean> {
  const { success, equations } =
    await client.listCurrentVariantEquations(variableName);
  if (!success || !equations?.length) return false;
  const expected = normalizeEquationValue(expectedValue);
  return equations.some(
    (e) =>
      (e.variable ?? "").trim().toLowerCase() ===
        (variableName ?? "").trim().toLowerCase() &&
      normalizeEquationValue(e.value) === expected,
  );
}

function rankEquations(
  equations: BridgeEquationInfo[],
  equationKeyword: string,
  userInput: string,
): BridgeEquationInfo[] {
  return [...equations]
    .sort(
      (a, b) =>
        scoreEquationCandidate(b, equationKeyword, userInput) -
        scoreEquationCandidate(a, equationKeyword, userInput),
    )
    .reduce<BridgeEquationInfo[]>((acc, e) => {
      const v = (e.variable ?? "").trim();
      if (!acc.some((x) => (x.variable ?? "").trim().toLowerCase() === v.toLowerCase()))
        acc.push(e);
      return acc;
    }, []);
}

export async function executeRelativeEquationUpdateTaskLoop(
  userInput: string,
  equationKeyword: string,
  delta: number,
  client: SwCommandBridgeClient,
): Promise<{ success: boolean; message: string }> {
  let { success: okList, message: listMessage, equations } =
    await client.listCurrentVariantEquations(equationKeyword);
  if (!okList) return { success: false, message: `[${equationKeyword}] 查询失败：${listMessage}` };

  if (!equations.length) {
    const fb = await client.listCurrentVariantEquations("");
    okList = fb.success;
    listMessage = fb.message;
    equations = fb.equations ?? [];
    if (!okList)
      return {
        success: false,
        message: `[${equationKeyword}] 未命中且回退失败：${listMessage}`,
      };
    if (!equations.length)
      return {
        success: false,
        message: `[${equationKeyword}] 当前机型没有可修改方程式`,
      };
  }

  const bounds = parseEquationNumericBoundsFilter(userInput);
  if (bounds.isActive) {
    const before = equations.length;
    equations = applyEquationNumericBoundsFilter(equations, bounds);
    if (!equations.length) {
      return {
        success: false,
        message: `[${equationKeyword}] 句中含数值范围条件，但当前机型没有「当前值为数字且满足该条件」的方程式（过滤前 ${before} 条）。`,
      };
    }
  }

  const ranked = rankEquations(equations, equationKeyword, userInput);
  const maxAttempts = Math.min(EquationTaskMaxAttempts, ranked.length);
  let lastFailure = "";
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const chosen = ranked[attempt]!;
    const cur = tryParseEquationNumericValue(chosen.value);
    if (!cur.ok) {
      lastFailure = `变量 ${chosen.variable} 当前值非数字：${chosen.value}`;
      continue;
    }
    const target = cur.value + delta;
    const targetText = formatNumericValue(target);
    const { success: okUpdate, message: msgUpdate } =
      await client.updateCurrentVariantEquation(
        chosen.variable,
        targetText,
        true,
      );
    if (!okUpdate) {
      lastFailure = msgUpdate;
      continue;
    }
    const apply = isApplyResultClean(msgUpdate);
    if (!apply.clean) {
      lastFailure = `应用未完全成功（变量 ${chosen.variable}）：${apply.issue}`;
      continue;
    }
    const verifyOk = await verifyEquationUpdated(
      client,
      chosen.variable,
      targetText,
    );
    if (verifyOk) {
      return {
        success: true,
        message: `[${equationKeyword}] 已将 ${chosen.variable} 从 ${formatNumericValue(cur.value)} 调整为 ${targetText}（Δ=${formatNumericValue(delta)}）`,
      };
    }
    lastFailure = `已执行但校验未通过（变量 ${chosen.variable} 目标 ${targetText}）`;
  }
  return {
    success: false,
    message: `[${equationKeyword}] 重试 ${maxAttempts} 次失败：${lastFailure}`,
  };
}

export async function executeEquationUpdateTaskLoopCore(
  userInput: string,
  equationKeyword: string,
  targetValue: string,
  client: SwCommandBridgeClient,
): Promise<{ success: boolean; message: string }> {
  let { success: okList, message: listMessage, equations } =
    await client.listCurrentVariantEquations(equationKeyword);
  if (!okList) return { success: false, message: listMessage };

  if (!equations.length) {
    const fb = await client.listCurrentVariantEquations("");
    okList = fb.success;
    listMessage = fb.message;
    equations = fb.equations ?? [];
    if (!okList)
      return {
        success: false,
        message: `未找到与「${equationKeyword}」相关的方程式（且回退检索失败：${listMessage}）`,
      };
    if (!equations.length)
      return { success: false, message: "当前机型没有可修改的方程式" };
  }

  const boundsAbs = parseEquationNumericBoundsFilter(userInput);
  if (boundsAbs.isActive) {
    const beforeCount = equations.length;
    equations = applyEquationNumericBoundsFilter(equations, boundsAbs);
    if (!equations.length) {
      return {
        success: false,
        message: `句中含数值范围条件，但当前机型没有「当前值为数字且满足该条件」的方程式（过滤前 ${beforeCount} 条）。`,
      };
    }
  }

  const ranked = rankEquations(equations, equationKeyword, userInput);
  const maxAttempts = Math.min(EquationTaskMaxAttempts, ranked.length);
  let lastFailure = "";
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const chosen = ranked[attempt]!;
    let actualTargetValue = targetValue;
    const rel = tryParseRelativeValueDirective(targetValue);
    if (rel.ok) {
      const cur = tryParseEquationNumericValue(chosen.value);
      if (!cur.ok) {
        lastFailure = `变量 ${chosen.variable} 当前值非数字，无法按相对值计算：${chosen.value}`;
        continue;
      }
      actualTargetValue = formatNumericValue(cur.value + rel.delta);
    }

    const { success: okUpdate, message: msgUpdate } =
      await client.updateCurrentVariantEquation(
        chosen.variable,
        actualTargetValue,
        true,
      );
    if (!okUpdate) {
      lastFailure = msgUpdate;
      continue;
    }
    const apply = isApplyResultClean(msgUpdate);
    if (!apply.clean) {
      lastFailure = `应用未完全成功（变量 ${chosen.variable}）：${apply.issue}`;
      continue;
    }
    const verifyOk = await verifyEquationUpdated(
      client,
      chosen.variable,
      actualTargetValue,
    );
    if (verifyOk) {
      return {
        success: true,
        message: `已更新变量 ${chosen.variable} 为 ${actualTargetValue}`,
      };
    }
    lastFailure = `已执行但校验未通过（变量 ${chosen.variable} 仍未确认更新为 ${actualTargetValue}）`;
  }
  const failMessage =
    lastFailure.trim() ||
    `尝试了 ${maxAttempts} 次仍未完成方程式更新`;
  return {
    success: false,
    message: `尝试了 ${maxAttempts} 次仍未完成方程式更新，最后一次：${failMessage}`,
  };
}
