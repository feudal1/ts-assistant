import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 舰C配队/制空页后端。
 * 数据源在兄弟仓库 feudalkancolle：
 * - userdata/fleet.json       手机捕获的当前舰队（gitignored）
 * - userdata/fleet-plans.json 页面保存的个人配队快照（gitignored）
 * - data/ships/equips.json    舰船/装备正本
 * - docs/*.md                 页面内可阅读的配队文档
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const KC_ROOT = path.resolve(PROJECT_ROOT, "..", "feudalkancolle");
const FLEET_FILE = path.join(KC_ROOT, "userdata", "fleet.json");
const PLANS_FILE = path.join(KC_ROOT, "userdata", "fleet-plans.json");
const CAPACITY_FILE = path.join(KC_ROOT, "userdata", "plane-capacity.json");
const SHIPS_FILE = path.join(KC_ROOT, "data", "ships.json");
const EQUIPS_FILE = path.join(KC_ROOT, "data", "equips.json");
const DOCS_DIR = path.join(KC_ROOT, "docs");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const PLANE_CATS = new Set([6, 7, 8, 9, 10, 11, 25, 26, 41, 45, 47, 48, 49, 53, 56, 57]);
const FIGHTER_CATS = new Set([6, 45, 48, 56]);
const ASW_PLANE_CATS = new Set([25, 26]);
const BAKUSEN_IDS = new Set([60, 154, 219, 447, 487]);
const PROF_BORDERS = [0, 10, 25, 40, 55, 70, 85, 100, 120];

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...CORS,
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

async function readJsonFile(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJsonFile(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function integer(value, fallback = 0) {
  return Math.floor(num(value, fallback));
}

function isPlaneMaster(master) {
  return PLANE_CATS.has(integer(master?.cat));
}

function improvementAntiAir(master, improvement) {
  const lv = Math.max(0, num(improvement));
  if (!lv) return 0;
  const id = integer(master?.id);
  const cat = integer(master?.cat);
  if (id === 486 || id === 487) return 0.3 * lv;
  if (FIGHTER_CATS.has(cat)) return 0.2 * lv;
  if (cat === 7 && BAKUSEN_IDS.has(id)) return 0.25 * lv;
  if (cat === 47) return 0.5 * Math.sqrt(lv);
  return 0;
}

function proficiencyRange(alv) {
  const rank = Math.max(0, Math.min(7, integer(alv)));
  if (rank >= 7) return [PROF_BORDERS[7], 120];
  return [PROF_BORDERS[rank], PROF_BORDERS[rank + 1] - 1];
}

/** kc-web/noro6 口径的熟练度制空补正。舰战/水战/局战高档，水爆次档，其余飞机吃内部熟练平方根。 */
function proficiencyBonus(internalLevel, cat, antiAir) {
  if (!PLANE_CATS.has(cat)) return 0;
  if (ASW_PLANE_CATS.has(cat) && !antiAir) return 0;
  const level = Math.max(0, Math.min(120, num(internalLevel)));
  let sum = Math.sqrt(level / 10);
  const fighterLike = FIGHTER_CATS.has(cat) || ASW_PLANE_CATS.has(cat);
  if (level >= 100) {
    if (fighterLike) sum += 22;
    else if (cat === 11) sum += 6;
  } else if (level >= 70) {
    if (fighterLike) sum += 14;
    else if (cat === 11) sum += 3;
  } else if (level >= 55) {
    if (fighterLike) sum += 9;
    else if (cat === 11) sum += 1;
  } else if (level >= 40) {
    if (fighterLike) sum += 5;
    else if (cat === 11) sum += 1;
  } else if (level >= 25) {
    if (fighterLike) sum += 2;
    else if (cat === 11) sum += 1;
  }
  return sum;
}

function airPowerAtInternal(master, planes, alv, improvement, internalLevel) {
  const cat = integer(master?.cat);
  const count = Math.max(0, num(planes));
  if (!PLANE_CATS.has(cat) || count <= 0) return 0;
  const baseAa = num(master?.aa);
  if (ASW_PLANE_CATS.has(cat) && !baseAa) return 0;
  const aa = baseAa + improvementAntiAir(master, improvement);
  const bonus = proficiencyBonus(internalLevel, cat, baseAa);
  return Math.max(0, Math.floor(aa * Math.sqrt(count) + bonus + 1e-7));
}

function enrichEquipment(raw, master) {
  const mergedMaster = {
    ...(raw || {}),
    ...(master || {}),
    id: integer(master?.id ?? raw?.equipmentId ?? raw?.id),
    cat: integer(master?.cat ?? raw?.cat),
    aa: num(master?.aa ?? raw?.aa),
  };
  const planes = Math.max(0, integer(raw?.planes));
  const maxPlanes = Math.max(planes, integer(raw?.maxPlanes));
  const improvement = Math.max(0, integer(raw?.improvement ?? raw?.lv));
  const proficiency = Math.max(0, Math.min(7, integer(raw?.proficiency ?? raw?.alv)));
  const [profMin, profMax] = proficiencyRange(proficiency);
  const airMin = airPowerAtInternal(mergedMaster, planes, proficiency, improvement, profMin);
  const airMax = airPowerAtInternal(mergedMaster, planes, proficiency, improvement, profMax);
  const fullAirMin = airPowerAtInternal(mergedMaster, maxPlanes, proficiency, improvement, profMin);
  const fullAirMax = airPowerAtInternal(mergedMaster, maxPlanes, proficiency, improvement, profMax);
  return {
    slotIndex: integer(raw?.slotIndex) || undefined,
    equipmentId: integer(mergedMaster.id),
    name: String(master?.name || raw?.name || `id${integer(mergedMaster.id)}`),
    cat: integer(mergedMaster.cat),
    aa: num(mergedMaster.aa),
    improvement,
    proficiency,
    proficiencyInternalMin: profMin,
    proficiencyInternalMax: profMax,
    planes,
    maxPlanes,
    isPlane: isPlaneMaster(mergedMaster),
    airMin,
    airMax,
    fullAirMin,
    fullAirMax,
  };
}

function enrichShip(raw) {
  const slots = Array.isArray(raw?.slots) ? raw.slots.map((e) => enrichEquipment(e, e?.__master)) : [];
  const ex = raw?.ex ? enrichEquipment({ ...raw.ex, planes: 0 }, raw.ex.__master) : null;
  const all = ex ? [...slots, ex] : slots;
  return {
    shipId: integer(raw?.shipId),
    name: String(raw?.name || "未知舰娘"),
    stype: integer(raw?.stype),
    stypeName: String(raw?.stypeName || ""),
    lv: integer(raw?.lv),
    cond: raw?.cond == null ? null : integer(raw.cond),
    slots,
    ex,
    airMin: all.reduce((sum, e) => sum + integer(e.airMin), 0),
    airMax: all.reduce((sum, e) => sum + integer(e.airMax), 0),
    fullAirMin: all.reduce((sum, e) => sum + integer(e.fullAirMin), 0),
    fullAirMax: all.reduce((sum, e) => sum + integer(e.fullAirMax), 0),
  };
}

function extractEquipmentInstance(slotitems, equipsMaster, equipmentUid, planes, maxPlanes, slotIndex) {
  const inst = slotitems?.[String(equipmentUid)];
  if (!inst) {
    return enrichEquipment({
      slotIndex,
      equipmentId: 0,
      name: `未捕获装备(uid${equipmentUid})`,
      planes,
      maxPlanes,
    }, null);
  }
  const equipmentId = integer(inst.slotitem_id);
  const master = equipsMaster?.[String(equipmentId)] || null;
  return enrichEquipment({
    slotIndex,
    equipmentId,
    name: master?.name || `id${equipmentId}`,
    improvement: inst.lv,
    proficiency: inst.alv,
    planes,
    maxPlanes,
  }, master);
}

async function loadPlaneCapacity() {
  const data = await readJsonFile(CAPACITY_FILE, null);
  return data && typeof data.ships === "object" && data.ships ? data.ships : {};
}

/**
 * 记录每型船每格历史上见过的最大搭载数。舰C 捕获只有当前 onslot，
 * 出击掉机后单靠当前值会把「满编制空」算低；这里只向上学习，不回退。
 */
async function learnPlaneCapacity(fleet, shipsMaster) {
  const capacity = await loadPlaneCapacity();
  let changed = false;
  for (const inst of Object.values(fleet?.ships || {})) {
    const shipId = String(integer(inst?.ship_id));
    if (!shipId || shipId === "0") continue;
    const master = shipsMaster?.[shipId] || {};
    const baseMax = Array.isArray(master.max_eq) ? master.max_eq : [];
    const currentMax = Array.isArray(inst.maxeq) ? inst.maxeq : [];
    const onslot = Array.isArray(inst.onslot) ? inst.onslot : [];
    const length = Math.max(baseMax.length, currentMax.length, onslot.length, Array.isArray(inst.slot) ? inst.slot.length : 0);
    const arr = Array.isArray(capacity[shipId]) ? [...capacity[shipId]] : [];
    for (let i = 0; i < length; i += 1) {
      const learned = Math.max(
        integer(arr[i]),
        integer(baseMax[i]),
        integer(currentMax[i]),
        integer(onslot[i]),
      );
      if (learned > integer(arr[i])) {
        arr[i] = learned;
        changed = true;
      }
    }
    if (arr.length && !capacity[shipId]) {
      capacity[shipId] = arr;
      changed = true;
    } else if (arr.length) {
      capacity[shipId] = arr;
    }
  }
  if (changed) {
    await writeJsonFile(CAPACITY_FILE, { version: 1, updated: new Date().toISOString(), ships: capacity });
  }
  return capacity;
}

function extractDeck(fleet, shipsMaster, equipsMaster, deckNo, planeCapacity = {}) {
  const deck = fleet?.decks?.[String(deckNo)];
  if (!deck) return null;
  const shipInstances = fleet?.ships || {};
  const slotitems = fleet?.slotitems || {};
  const ships = [];
  for (const uidRaw of deck.ships || []) {
    const uid = integer(uidRaw, -1);
    if (uid < 0) continue;
    const inst = shipInstances[String(uid)];
    if (!inst) {
      ships.push(enrichShip({
        shipId: 0,
        name: `未知舰娘(uid${uid})`,
        slots: [],
      }));
      continue;
    }
    const shipId = integer(inst.ship_id);
    const master = shipsMaster?.[String(shipId)] || {};
    const maxeq = Array.isArray(inst.maxeq) ? inst.maxeq : (Array.isArray(master.max_eq) ? master.max_eq : []);
    const learnedCapacity = Array.isArray(planeCapacity[String(shipId)]) ? planeCapacity[String(shipId)] : [];
    const slots = [];
    (Array.isArray(inst.slot) ? inst.slot : []).forEach((equipmentUid, index) => {
      const euid = integer(equipmentUid, -1);
      if (euid <= 0) return;
      const planes = Array.isArray(inst.onslot) ? integer(inst.onslot[index]) : 0;
      const maxPlanes = Math.max(integer(maxeq[index]), integer(learnedCapacity[index]), planes);
      slots.push(extractEquipmentInstance(slotitems, equipsMaster, euid, planes, maxPlanes, index + 1));
    });
    const exUid = integer(inst.slot_ex);
    const ex = exUid > 0 ? extractEquipmentInstance(slotitems, equipsMaster, exUid, 0, 0, 99) : null;
    ships.push(enrichShip({
      shipId,
      name: master.name || `ship_id${shipId}`,
      stype: master.stype,
      stypeName: master.stype_name,
      lv: inst.lv,
      cond: inst.cond,
      slots,
      ex,
    }));
  }
  return enrichDeck({
    deck: String(deckNo),
    updated: deck.updated || fleet.updated || "",
    ships,
  });
}

function enrichDeck(raw) {
  const ships = Array.isArray(raw?.ships) ? raw.ships.map((ship) => enrichShip(ship)) : [];
  return {
    deck: String(raw?.deck || ""),
    updated: String(raw?.updated || ""),
    ships,
    airMin: ships.reduce((sum, ship) => sum + integer(ship.airMin), 0),
    airMax: ships.reduce((sum, ship) => sum + integer(ship.airMax), 0),
    fullAirMin: ships.reduce((sum, ship) => sum + integer(ship.fullAirMin), 0),
    fullAirMax: ships.reduce((sum, ship) => sum + integer(ship.fullAirMax), 0),
  };
}

function stripEquipmentForSave(equip) {
  return {
    slotIndex: integer(equip?.slotIndex) || undefined,
    equipmentId: integer(equip?.equipmentId),
    name: String(equip?.name || ""),
    cat: integer(equip?.cat),
    aa: num(equip?.aa),
    improvement: integer(equip?.improvement),
    proficiency: integer(equip?.proficiency),
    planes: integer(equip?.planes),
    maxPlanes: integer(equip?.maxPlanes),
  };
}

function stripShipForSave(ship) {
  return {
    shipId: integer(ship?.shipId),
    name: String(ship?.name || ""),
    stype: integer(ship?.stype),
    stypeName: String(ship?.stypeName || ""),
    lv: integer(ship?.lv),
    cond: ship?.cond == null ? null : integer(ship.cond),
    slots: (ship?.slots || []).map(stripEquipmentForSave),
    ex: ship?.ex ? stripEquipmentForSave(ship.ex) : null,
  };
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function localStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function idStamp(date = new Date()) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
}

async function loadCore() {
  const [fleet, shipsMaster, equipsMaster] = await Promise.all([
    readJsonFile(FLEET_FILE, null),
    readJsonFile(SHIPS_FILE, {}),
    readJsonFile(EQUIPS_FILE, {}),
  ]);
  return { fleet, shipsMaster, equipsMaster };
}

async function loadPlans() {
  const data = await readJsonFile(PLANS_FILE, null);
  if (!data || typeof data !== "object") return { version: 1, plans: [] };
  return { version: integer(data.version, 1) || 1, plans: Array.isArray(data.plans) ? data.plans : [] };
}

function enrichPlan(raw) {
  const ships = Array.isArray(raw?.ships) ? raw.ships.map((ship) => enrichShip(ship)) : [];
  return {
    id: String(raw?.id || ""),
    title: String(raw?.title || "未命名方案"),
    map: String(raw?.map || ""),
    note: String(raw?.note || ""),
    sourceDeck: String(raw?.sourceDeck || ""),
    createdAt: String(raw?.createdAt || ""),
    capturedAt: String(raw?.capturedAt || ""),
    ships,
    airMin: ships.reduce((sum, ship) => sum + integer(ship.airMin), 0),
    airMax: ships.reduce((sum, ship) => sum + integer(ship.airMax), 0),
    fullAirMin: ships.reduce((sum, ship) => sum + integer(ship.fullAirMin), 0),
    fullAirMax: ships.reduce((sum, ship) => sum + integer(ship.fullAirMax), 0),
  };
}

/** 保存当前捕获舰队为个人方案；页面 POST 与命令行自验共用。 */
export async function saveDeckSnapshot(deckNo = 1, options = {}) {
  const { fleet, shipsMaster, equipsMaster } = await loadCore();
  if (!fleet) throw new Error("还没有 userdata/fleet.json 捕获数据");
  const planeCapacity = await learnPlaneCapacity(fleet, shipsMaster);
  const live = extractDeck(fleet, shipsMaster, equipsMaster, deckNo, planeCapacity);
  if (!live || !live.ships.length) throw new Error(`没有第${deckNo}队捕获编成`);
  const now = new Date();
  const map = String(options.map || "").trim().slice(0, 24);
  const title = String(options.title || "").trim()
    || `${map ? `${map} ` : ""}第${deckNo}队记录 ${localStamp(now)}`;
  const store = await loadPlans();
  const baseId = `deck${deckNo}-${idStamp(now)}`;
  let id = baseId;
  let suffix = 2;
  const used = new Set(store.plans.map((p) => String(p?.id || "")));
  while (used.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const plan = {
    id,
    title,
    map,
    note: String(options.note || "").trim(),
    sourceDeck: String(deckNo),
    createdAt: now.toISOString(),
    capturedAt: live.updated,
    ships: live.ships.map(stripShipForSave),
  };
  store.plans.unshift(plan);
  await writeJsonFile(PLANS_FILE, store);
  return enrichPlan(plan);
}

function air23Status(airMax, airMin = airMax) {
  if (airMin >= 162) return { label: "稳定空确", level: "sure", margin: airMin - 162 };
  if (airMax >= 162) return { label: "纸面空确", level: "ok", margin: airMax - 162 };
  if (airMax >= 81) return { label: "空优", level: "adv", margin: airMax - 81 };
  return { label: "不足", level: "bad", margin: airMax - 81 };
}

function markdownTitle(content, fallback) {
  const match = /^#\s+(.+)$/m.exec(content);
  return match ? match[1].trim() : fallback;
}

async function loadDocs() {
  let entries = [];
  try {
    entries = await fs.readdir(DOCS_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const docs = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
    try {
      const content = await fs.readFile(path.join(DOCS_DIR, entry.name), "utf8");
      docs.push({
        id: entry.name.replace(/\.md$/i, ""),
        file: `docs/${entry.name}`,
        title: markdownTitle(content, entry.name),
        content,
      });
    } catch {
      // 单个文档读失败不影响页面
    }
  }
  docs.sort((a, b) => a.title.localeCompare(b.title, "zh-Hans-CN"));
  return docs;
}

export async function getKancolleFleetSnapshot() {
  const { fleet, shipsMaster, equipsMaster } = await loadCore();
  const decks = [];
  if (fleet) {
    const planeCapacity = await learnPlaneCapacity(fleet, shipsMaster);
    for (const deckNo of ["1", "2", "3", "4"]) {
      const deck = extractDeck(fleet, shipsMaster, equipsMaster, deckNo, planeCapacity);
      if (deck) decks.push(deck);
    }
  }
  const store = await loadPlans();
  const plans = store.plans.map(enrichPlan).filter((p) => p.id);
  const docs = await loadDocs();
  return {
    ok: true,
    kancolleRoot: KC_ROOT,
    captureUpdated: String(fleet?.updated || ""),
    captureAvailable: Boolean(fleet),
    decks,
    plans,
    docs,
    thresholds23: { enemyAirPower: 54, advantage: 81, supremacy: 162 },
  };
}

/**
 * GET  /api/kancolle-fleet             当前捕获队 + 已存方案 + 文档
 * POST /api/kancolle-fleet/save-deck   {deck,title,map,note} 把当前捕获队存成方案
 */
export async function handleKancolleFleet(req, res) {
  const method = String(req.method || "GET").toUpperCase();
  const pathname = String(req.url || "").split(/[?#]/)[0];
  if (!pathname.startsWith("/api/kancolle-fleet")) return false;
  if (method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return true;
  }

  try {
    if (method === "GET" && pathname === "/api/kancolle-fleet") {
      const data = await getKancolleFleetSnapshot();
      sendJson(res, 200, {
        ...data,
        decks: data.decks.map((deck) => ({
          ...deck,
          air23: air23Status(deck.airMax, deck.airMin),
          fullAir23: air23Status(deck.fullAirMax, deck.fullAirMin),
        })),
        plans: data.plans.map((plan) => ({
          ...plan,
          air23: air23Status(plan.airMax, plan.airMin),
          fullAir23: air23Status(plan.fullAirMax, plan.fullAirMin),
        })),
      });
      return true;
    }

    if (method === "POST" && pathname === "/api/kancolle-fleet/save-deck") {
      const body = await readJsonBody(req);
      const deckNo = Math.max(1, Math.min(4, integer(body.deck, 1)));
      const plan = await saveDeckSnapshot(deckNo, {
        title: body.title,
        map: body.map,
        note: body.note,
      });
      sendJson(res, 200, {
        ok: true,
        plan: {
          ...plan,
          air23: air23Status(plan.airMax, plan.airMin),
          fullAir23: air23Status(plan.fullAirMax, plan.fullAirMin),
        },
      });
      return true;
    }

    sendJson(res, 404, { ok: false, message: "unknown kancolle-fleet endpoint" });
    return true;
  } catch (error) {
    sendJson(res, 500, { ok: false, message: error instanceof Error ? error.message : String(error) });
    return true;
  }
}
