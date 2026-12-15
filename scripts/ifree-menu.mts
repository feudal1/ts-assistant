/**
 * 从 src/rootTabs.ts（工作助手菜单的唯一数据源）生成 InfinityFree 主页用的菜单 JSON。
 * 由 scripts/sync-lan-gist.mjs 的每分钟同步任务调用（tsx 子进程），本地改了
 * 「我的常用/直连/置顶…」的入口后，一分钟内自动同步到 feudal.ifree.page。
 *
 * 用法：
 *   npx tsx scripts/ifree-menu.mts            # stdout 输出 JSON
 *   npx tsx scripts/ifree-menu.mts --out x.json
 *
 * 条目 kind：
 *   - public   外部/静态页，永远显示；
 *   - mesh-tab 工作助手（5173）里的页面，工作助手在线才显示；
 *   - mesh-svc 本机某个端口服务，该端口探测在监听才显示（spec = svc:<port>:<path>）。
 * 手机端看不到本机 action 类链接（如学园偶像大师加速），直接跳过。
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ROOT_NAV_ITEMS, ROOT_TAB_LABELS, ROOT_TAB_PATHS } from "../src/rootTabs.ts";
import { PAGE_ICON_FILE_BY_TAB } from "../src/pageIcons.ts";

export type IfreeMenuItem = {
  id: string;
  label: string;
  spec: string;
  icon: string;
  title: string;
  kind: "public" | "mesh-tab" | "mesh-svc";
  /** mesh-svc 的本地端口（PHP 用它查在线状态） */
  port?: number;
};

export type IfreeMenuSection = { label: string; items: IfreeMenuItem[] };
export type IfreeMenu = {
  version: 1;
  generatedAt: number;
  source: string;
  sections: IfreeMenuSection[];
  /** 需要本机探测的端口（PHP 拿 status.ports 对应） */
  ports: number[];
};

/** 本地动作类入口（rootTabs 里没有 url、点击后由工作助手拉起本机服务）→ 端口与路径。 */
const LOCAL_LINK_SERVICES: Record<string, { port: number; path: string }> = {
  "lazy3d-web": { port: 8897, path: "/" },
  "jlc3d-web": { port: 8898, path: "/" },
  "mari-linear-web": { port: 8899, path: "/" },
  "dsh-web": { port: 3080, path: "/" },
  "stock-web": { port: 5174, path: "/" },
};

/** 手机端点了没用的纯本机动作：infinityfree 主页不显示。 */
const SKIP_LOCAL_ACTION_LINKS = new Set(["gakumas-accel"]);

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function iconPath(file: string | undefined): string {
  const name = file && file.trim() ? file.trim() : "chr_1001.png";
  return `/page-icons/${name}`;
}

function linkToItem(
  link: { id: string; label: string; title?: string; url?: string; icon?: string },
  ports: Set<number>,
): IfreeMenuItem | null {
  const icon = iconPath(link.icon);
  const title = link.title || link.label;
  const url = typeof link.url === "string" ? link.url.trim() : "";
  if (url) {
    try {
      const parsed = new URL(url);
      if (LOOPBACK_HOSTS.has(parsed.hostname)) {
        const port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
        ports.add(port);
        return {
          id: link.id,
          label: link.label,
          spec: `svc:${port}:${parsed.pathname}${parsed.search}${parsed.hash}`,
          icon,
          title,
          kind: "mesh-svc",
          port,
        };
      }
    } catch {
      /* 不是合法 URL 就当普通外链 */
    }
    return { id: link.id, label: link.label, spec: url, icon, title, kind: "public" };
  }
  const svc = LOCAL_LINK_SERVICES[link.id];
  if (svc) {
    ports.add(svc.port);
    return {
      id: link.id,
      label: link.label,
      spec: `svc:${svc.port}:${svc.path}`,
      icon,
      title,
      kind: "mesh-svc",
      port: svc.port,
    };
  }
  if (SKIP_LOCAL_ACTION_LINKS.has(link.id)) return null;
  console.warn(`[ifree-menu] 本地动作链接「${link.label}」(${link.id}) 没有对应端口，InfinityFree 主页跳过`);
  return null;
}

export function buildIfreeMenu(now = Date.now()): IfreeMenu {
  const ports = new Set<number>();
  const sections: IfreeMenuSection[] = [];
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind !== "group") continue;
    for (const sec of item.sections ?? []) {
      const items: IfreeMenuItem[] = [];
      for (const tab of sec.tabs ?? []) {
        if (tab === "home") continue;
        const label = ROOT_TAB_LABELS[tab] ?? tab;
        items.push({
          id: `${sec.label}:${tab}`,
          label,
          spec: ROOT_TAB_PATHS[tab] ?? `/${tab}`,
          icon: iconPath(PAGE_ICON_FILE_BY_TAB[tab]),
          title: label,
          kind: "mesh-tab",
        });
      }
      for (const link of sec.links ?? []) {
        const converted = linkToItem(link, ports);
        if (converted) items.push(converted);
      }
      if (items.length) sections.push({ label: sec.label, items });
    }
  }
  return {
    version: 1,
    generatedAt: Math.floor(now / 1000),
    source: "src/rootTabs.ts",
    sections,
    ports: [...ports].sort((a, b) => a - b),
  };
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const menu = buildIfreeMenu();
  const outIndex = process.argv.indexOf("--out");
  if (outIndex >= 0 && process.argv[outIndex + 1]) {
    writeFileSync(process.argv[outIndex + 1], JSON.stringify(menu, null, 2), "utf8");
    console.log(`menu → ${process.argv[outIndex + 1]} (${menu.sections.length} sections)`);
  } else {
    process.stdout.write(JSON.stringify(menu));
  }
}
