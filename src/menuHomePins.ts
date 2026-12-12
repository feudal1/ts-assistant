import { readScopedLocal, writeScopedLocal } from "./instanceScope";
import { ROOT_NAV_ITEMS, type RootNavLink, type RootTab } from "./rootTabs";

export type MenuHomePinRef =
  | { kind: "tab"; id: RootTab }
  | { kind: "link"; id: string };

const STORAGE_KEY = "menu-home-pins-v2";
const LEGACY_STORAGE_KEY = "menu-home-pins-v1";

export function menuHomePinKey(ref: MenuHomePinRef): string {
  return `${ref.kind}:${ref.id}`;
}

export type MenuHomeNavCatalog = {
  linksById: ReadonlyMap<string, RootNavLink>;
};

export function buildMenuHomeNavCatalog(): MenuHomeNavCatalog {
  const linksById = new Map<string, RootNavLink>();
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind !== "group") continue;
    for (const sec of item.sections ?? []) {
      for (const link of sec.links ?? []) {
        linksById.set(link.id, link);
      }
    }
  }
  return { linksById };
}

/** 菜单配置里「置顶」分节的默认项；换声网课一并置顶 */
export function getDefaultMenuHomePins(): MenuHomePinRef[] {
  const pins: MenuHomePinRef[] = [];
  for (const item of ROOT_NAV_ITEMS) {
    if (item.kind !== "group") continue;
    for (const sec of item.sections ?? []) {
      if (sec.label !== "置顶") continue;
      for (const id of sec.tabs) pins.push({ kind: "tab", id });
      for (const link of sec.links ?? []) pins.push({ kind: "link", id: link.id });
    }
  }
  return pins;
}

function parsePins(raw: string): MenuHomePinRef[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: MenuHomePinRef[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== "object") continue;
      const kind = (row as { kind?: unknown }).kind;
      const id = (row as { id?: unknown }).id;
      if (kind === "tab" && typeof id === "string") {
        out.push({ kind: "tab", id: id as RootTab });
      } else if (kind === "link" && typeof id === "string") {
        out.push({ kind: "link", id });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function mergeMariLinearPin(pins: MenuHomePinRef[]): MenuHomePinRef[] {
  if (pins.some((p) => p.kind === "link" && p.id === "mari-linear-web")) return pins;
  return [...pins, { kind: "link", id: "mari-linear-web" }];
}

export function readMenuHomePins(): MenuHomePinRef[] {
  const raw = readScopedLocal(STORAGE_KEY);
  if (raw) {
    const pins = parsePins(raw);
    return pins.length ? pins : getDefaultMenuHomePins();
  }
  const legacy = readScopedLocal(LEGACY_STORAGE_KEY);
  if (legacy) {
    const migrated = mergeMariLinearPin(parsePins(legacy));
    writeMenuHomePins(migrated.length ? migrated : getDefaultMenuHomePins());
    return migrated.length ? migrated : getDefaultMenuHomePins();
  }
  return getDefaultMenuHomePins();
}

export function writeMenuHomePins(pins: MenuHomePinRef[]): void {
  writeScopedLocal(STORAGE_KEY, JSON.stringify(pins));
}

export function toggleMenuHomePin(
  pins: readonly MenuHomePinRef[],
  ref: MenuHomePinRef,
): MenuHomePinRef[] {
  const key = menuHomePinKey(ref);
  const idx = pins.findIndex((p) => menuHomePinKey(p) === key);
  if (idx >= 0) {
    return pins.filter((_, i) => i !== idx);
  }
  return [...pins, ref];
}

export function isMenuHomePinned(pins: readonly MenuHomePinRef[], ref: MenuHomePinRef): boolean {
  const key = menuHomePinKey(ref);
  return pins.some((p) => menuHomePinKey(p) === key);
}