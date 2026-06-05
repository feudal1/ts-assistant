/** 自然语言意图：与 scripts/sw-ai/session.ts REPL 行为对齐（沿用原 C# 逻辑） */

export function isAskForHelp(input: string): boolean {
  const t = (input ?? "").trim();
  return t.includes("帮助") || t.includes("怎么用") || t.includes("用法");
}

export function isAskClearHistory(input: string): boolean {
  const t = (input ?? "").trim();
  return t.includes("清空") && t.includes("历史");
}

export function isAskShowHistory(input: string): boolean {
  const t = (input ?? "").trim();
  return (
    (t.includes("查看") || t.includes("显示") || t.includes("看一下")) &&
    t.includes("历史")
  );
}

export function isAskForCommandList(input: string): boolean {
  const t = (input ?? "").trim();
  return (
    (t.includes("命令") &&
      (t.includes("列表") || t.includes("有哪些") || t.includes("能执行"))) ||
    t.includes("列一下命令")
  );
}

export function isAskForRefreshCommands(input: string): boolean {
  const t = (input ?? "").trim();
  return (t.includes("刷新") || t.includes("重新")) && t.includes("命令");
}

export function tryExtractAutoToggle(
  input: string,
): { ok: true; enable: boolean } | { ok: false } {
  const t = (input ?? "").trim();
  if (t.includes("关闭自动执行") || t.includes("不要自动执行")) {
    return { ok: true, enable: false };
  }
  if (t.includes("开启自动执行") || t.includes("打开自动执行")) {
    return { ok: true, enable: true };
  }
  return { ok: false };
}

export function isCaptureAssemblyEquationIntent(input: string): boolean {
  const t = (input ?? "").trim();
  const hasCapture = t.includes("采集") || t.includes("收集");
  const hasEquation = t.includes("方程") || t.includes("方程式");
  const hasAssembly = t.includes("装配体") || t.includes("装配");
  return hasCapture && hasEquation && hasAssembly;
}

export function isAskEquationList(input: string): boolean {
  const t = (input ?? "").trim();
  const hasEquation = t.includes("方程") || t.includes("方程式");
  const askList =
    t.includes("哪些") ||
    t.includes("列表") ||
    t.includes("查看") ||
    t.includes("有哪些") ||
    t.includes("列出");
  return hasEquation && askList;
}

export function extractEquationKeyword(input: string): string {
  const t = (input ?? "").trim();
  const m = t.match(/([\u4e00-\u9fa5A-Za-z0-9_]+)\s*(相关)?\s*方程/);
  if (m) {
    const kw = (m[1] ?? "").trim();
    if (kw && kw !== "当前" && kw !== "全部" && kw !== "所有") return kw;
  }
  return "";
}

export function looksLikeExecutionIntent(input: string): boolean {
  const t = (input ?? "").trim();
  const verbs = [
    "修改",
    "改成",
    "设置",
    "导出",
    "创建",
    "新建",
    "采集",
    "应用",
    "删除",
    "检查",
    "转换",
    "打开",
    "复制",
  ];
  const hasVerb = verbs.some((v) => t.includes(v));
  const hasNumber = /\d+/.test(t);
  return hasVerb || hasNumber;
}

export function tryExtractCreateVariantName(
  input: string,
): { ok: true; name: string } | { ok: false } {
  const text = (input ?? "").trim();
  if (!text) return { ok: false };
  if (!(text.includes("新机型") || (text.includes("创建") && text.includes("机型"))))
    return { ok: false };

  const patterns = [
    /名称(?:叫|是|为)\s*[:：]?\s*(.+)$/,
    /(?:机型|新机型)\s*(?:叫|是|为)\s*[:：]?\s*(.+)$/,
    /创建(?:一个)?新?机型\s*[:：]?\s*(.+)$/,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m?.[1]) {
      const name = m[1].trim().replace(/["'"。！!]+$/g, "");
      if (name) return { ok: true, name };
    }
  }
  return { ok: false };
}
