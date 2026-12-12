import type { KaoyanFormulaBook } from "./kaoyanFormulaData";

export const KAOYAN_FORMULA_BOOK_KEY = "kaoyan-formula-book";
export const KAOYAN_FORMULA_OPEN_EVENT = "kaoyan-formula:open";

/** InfinityFree 直连公式页（与菜单「直连」一致） */
export const KAOYAN_FORMULA_DIRECT_URL =
  "https://feudal.ifree.page/kaoyan-formula/?v=20261207-formula1";

export function readKaoyanFormulaBook(): KaoyanFormulaBook {
  try {
    const queryBook = new URLSearchParams(window.location.search).get("book");
    if (queryBook === "math" || queryBook === "mechanical") return queryBook;
    const saved = window.localStorage.getItem(KAOYAN_FORMULA_BOOK_KEY);
    return saved === "mechanical" ? "mechanical" : "math";
  } catch {
    return "math";
  }
}

export function rememberKaoyanFormulaBook(book: KaoyanFormulaBook): void {
  try {
    window.localStorage.setItem(KAOYAN_FORMULA_BOOK_KEY, book);
  } catch {
    /* 忽略隐私模式写入失败 */
  }
}

/** 从刷题页打开公式大全直连页，并指定数学/机械分册 */
export function openKaoyanFormulaBook(book: KaoyanFormulaBook): void {
  rememberKaoyanFormulaBook(book);
  const url = `${KAOYAN_FORMULA_DIRECT_URL}&book=${encodeURIComponent(book)}`;
  window.open(url, "_blank", "noopener");
}
