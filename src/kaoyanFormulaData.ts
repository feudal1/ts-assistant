export type KaoyanFormulaBook = "math" | "mechanical";

export type KaoyanFormulaItem = {
  title: string;
  /** KaTeX 数学体内容（不含 \[ \] 定界符） */
  formula: string;
  note?: string;
  keywords?: string[];
};

export type KaoyanFormulaSection = {
  id: string;
  title: string;
  items: KaoyanFormulaItem[];
};

export function item(title: string, formula: string, note = "", keywords: string[] = []): KaoyanFormulaItem {
  return { title, formula, ...(note ? { note } : {}), ...(keywords.length ? { keywords } : {}) };
}

export function section(id: string, title: string, items: KaoyanFormulaItem[]): KaoyanFormulaSection {
  return { id, title, items };
}

export function countFormulaItems(sections: readonly KaoyanFormulaSection[]): number {
  return sections.reduce((sum, s) => sum + s.items.length, 0);
}

export function formulaSearchText(item: KaoyanFormulaItem): string {
  return [item.title, item.note ?? "", item.formula, ...(item.keywords ?? [])].join("\n").toLowerCase();
}
