import type {
  AssemblyComponentPointCloudRow,
  AssemblyMateRow,
  RegisteredMateEntityRow,
  RegisteredMateRow,
} from "./mateAnnotationTypes";
import { parsePoints, type Point3 } from "./mateAnnotationPointCloudVisual";

export function normalizeMateNameKey(name: string): string {
  return name.trim().toLowerCase();
}

export function assemblyMateNameSet(rows: AssemblyMateRow[]): Set<string> {
  const names = new Set<string>();
  for (const row of rows) {
    const key = normalizeMateNameKey(row.mateName);
    if (key) names.add(key);
  }
  return names;
}

export function mateExistsInAssembly(mateName: string, existingNames: Set<string>): boolean {
  const key = normalizeMateNameKey(mateName);
  return key.length > 0 && existingNames.has(key);
}

export function sortMatesByExistence(
  mates: RegisteredMateRow[],
  existingNames: Set<string>,
): { missing: RegisteredMateRow[]; existing: RegisteredMateRow[]; ordered: RegisteredMateRow[] } {
  const missing: RegisteredMateRow[] = [];
  const existing: RegisteredMateRow[] = [];
  for (const mate of mates) {
    if (mateExistsInAssembly(mate.mateName, existingNames)) existing.push(mate);
    else missing.push(mate);
  }
  return { missing, existing, ordered: [...missing, ...existing] };
}

/** 与 C# NormalizePartNameCore 接近：去掉英文、数字、标点，保留中文核心。 */
export function normalizePartNameCore(rawName: string): string {
  let leaf = rawName.trim();
  if (!leaf) return "";
  const slash = Math.max(leaf.lastIndexOf("/"), leaf.lastIndexOf("\\"));
  if (slash >= 0 && slash + 1 < leaf.length) {
    leaf = leaf.slice(slash + 1).trim();
  }
  const lt = leaf.indexOf("<");
  if (lt > 0) leaf = leaf.slice(0, lt).trim();
  return leaf.replace(/[\u0000-\u007F]+/g, "").trim();
}

function componentCenter(comp: AssemblyComponentPointCloudRow): Point3 | null {
  const min = comp.assemblyBBoxMin;
  const max = comp.assemblyBBoxMax;
  if (min && max && min.length >= 3 && max.length >= 3) {
    return [
      (Number(min[0]) + Number(max[0])) / 2,
      (Number(min[1]) + Number(max[1])) / 2,
      (Number(min[2]) + Number(max[2])) / 2,
    ];
  }
  const pts = parsePoints(comp.points);
  if (pts.length === 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of pts) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  const n = pts.length;
  return [x / n, y / n, z / n];
}

function scoreComponentForEntity(
  ent: RegisteredMateEntityRow,
  comp: AssemblyComponentPointCloudRow,
): number {
  const entName = ent.componentName.trim().toLowerCase();
  const compName = comp.componentName.trim().toLowerCase();
  if (entName && entName === compName) return 100;
  const entCat = (ent.partCategoryType ?? "").trim();
  const compCat = (comp.partCategoryType ?? "").trim();
  if (entCat && entCat === compCat) return 70;
  const entCore = normalizePartNameCore(ent.componentName);
  const compCore = normalizePartNameCore(comp.componentName);
  if (entCore && entCore === compCore) return 50;
  const pathCore = normalizePartNameCore(ent.componentPath);
  const compPathCore = normalizePartNameCore(comp.componentPath);
  if (pathCore && pathCore === compPathCore) return 40;
  return 0;
}

export type MateEntityAnchor = {
  entity: RegisteredMateEntityRow;
  component: AssemblyComponentPointCloudRow | null;
  center: Point3 | null;
};

export function mapMateEntitiesToComponents(
  mate: RegisteredMateRow,
  components: AssemblyComponentPointCloudRow[],
): MateEntityAnchor[] {
  const used = new Set<string>();
  const out: MateEntityAnchor[] = [];
  for (const entity of mate.entities ?? []) {
    let best: AssemblyComponentPointCloudRow | null = null;
    let bestScore = 0;
    for (const comp of components) {
      const key = `${comp.componentName}\0${comp.componentPath}`;
      if (used.has(key)) continue;
      const score = scoreComponentForEntity(entity, comp);
      if (score > bestScore) {
        bestScore = score;
        best = comp;
      }
    }
    if (best && bestScore > 0) {
      used.add(`${best.componentName}\0${best.componentPath}`);
      out.push({ entity, component: best, center: componentCenter(best) });
    } else {
      out.push({ entity, component: null, center: null });
    }
  }
  return out;
}

export function mateLineCenters(anchors: MateEntityAnchor[]): Point3[] {
  return anchors.map((a) => a.center).filter((c): c is Point3 => c != null);
}
