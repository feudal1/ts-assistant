import { requestRootTab } from "./rootTabs";
import type { KaoyanFormulaBook } from "./kaoyanFormulaData";

export const KAOYAN_FORMULA_BOOK_KEY = "kaoyan-formula-book";
export const KAOYAN_FORMULA_OPEN_EVENT = "kaoyan-formula:open";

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

/** 从刷题页跳到公式大全，并指定默认打开数学/机械分册 */
export function openKaoyanFormulaBook(book: KaoyanFormulaBook): void {
  rememberKaoyanFormulaBook(book);
  window.dispatchEvent(new CustomEvent(KAOYAN_FORMULA_OPEN_EVENT, { detail: book }));
  requestRootTab("kaoyanFormula");
}
