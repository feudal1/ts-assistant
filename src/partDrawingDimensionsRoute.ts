/** 浏览器独立入口：http://<主机>:5173/part-drawing-dimensions */
export const PART_DRAWING_DIMENSIONS_ROUTE_PATH = "/part-drawing-dimensions";

/** 局域网独立页完整 URL（Vite 开发服务器；简介中展示） */
export const PART_DRAWING_DIMENSIONS_LAN_URL =
  "http://pc-20251107puiw:5173/part-drawing-dimensions";

export function isPartDrawingDimensionsStandaloneRoute(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const normalized =
    window.location.pathname.replace(/\/+$/, "") || "/";
  return (
    normalized === PART_DRAWING_DIMENSIONS_ROUTE_PATH ||
    normalized.endsWith(`${PART_DRAWING_DIMENSIONS_ROUTE_PATH}`)
  );
}

export function partDrawingDimensionsStandaloneUrl(origin?: string): string {
  const base = (origin ?? (typeof window !== "undefined" ? window.location.origin : "")).replace(
    /\/+$/,
    "",
  );
  return `${base}${PART_DRAWING_DIMENSIONS_ROUTE_PATH}`;
}
