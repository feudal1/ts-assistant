/** 浏览器独立入口：http(s)://<主机>/assembly-bom */
export const ASSEMBLY_BOM_ROUTE_PATH = "/assembly-bom";

/** 局域网独立页完整 URL（Vite 开发服务器；简介中展示） */
export const ASSEMBLY_BOM_LAN_URL = "http://pc-20251107puiw:5173/assembly-bom";

export function isAssemblyBomStandaloneRoute(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const normalized = window.location.pathname.replace(/\/+$/, "") || "/";
  return (
    normalized === ASSEMBLY_BOM_ROUTE_PATH ||
    normalized.endsWith(`${ASSEMBLY_BOM_ROUTE_PATH}`) ||
    normalized.endsWith(`${ASSEMBLY_BOM_ROUTE_PATH}/`)
  );
}

export function assemblyBomStandaloneUrl(origin?: string): string {
  const base = (origin ?? (typeof window !== "undefined" ? window.location.origin : "")).replace(
    /\/+$/,
    "",
  );
  return `${base}${ASSEMBLY_BOM_ROUTE_PATH}`;
}
