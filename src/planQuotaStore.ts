const STORAGE_KEY = "plan-weekday-card-v1";

export type PlanKey = "glm" | "cursor" | "gpt";

export type PlanCardFields = {
  plan: string;
  renewalDate: string;
};

export type PlanQuotaFields = {
  packageLeft: string;
  packageUnit: string;
  dailyLeft: string;
  dailyUnit: string;
  weeklyLeft: string;
  weeklyUnit: string;
  quotaHint: string;
  quotaUpdatedAt: number;
};

const KEYS: readonly PlanKey[] = ["glm", "cursor", "gpt"];

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readRaw(): Record<string, Record<string, unknown>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, Record<string, unknown>>;
  } catch {
    return {};
  }
}

function writeRaw(next: Record<string, Record<string, unknown>>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式等写失败时忽略 */
  }
}

export function readPlanCards(): Record<PlanKey, PlanCardFields> {
  const raw = readRaw();
  const store = {} as Record<PlanKey, PlanCardFields>;
  for (const key of KEYS) {
    const entry = raw[key];
    store[key] = {
      plan: text(entry?.plan),
      renewalDate: text(entry?.renewalDate),
    };
  }
  return store;
}

export function writePlanCards(store: Record<PlanKey, PlanCardFields>): void {
  const raw = readRaw();
  for (const key of KEYS) {
    raw[key] = {
      ...(raw[key] ?? {}),
      plan: store[key].plan,
      renewalDate: store[key].renewalDate,
    };
  }
  writeRaw(raw);
}

export function emptyQuota(): PlanQuotaFields {
  return {
    packageLeft: "",
    packageUnit: "",
    dailyLeft: "",
    dailyUnit: "",
    weeklyLeft: "",
    weeklyUnit: "",
    quotaHint: "",
    quotaUpdatedAt: 0,
  };
}

export function readPlanQuotas(): Record<PlanKey, PlanQuotaFields> {
  const raw = readRaw();
  const store = {} as Record<PlanKey, PlanQuotaFields>;
  for (const key of KEYS) {
    const entry = raw[key];
    store[key] = {
      packageLeft: text(entry?.packageLeft),
      packageUnit: text(entry?.packageUnit),
      dailyLeft: text(entry?.dailyLeft),
      dailyUnit: text(entry?.dailyUnit),
      weeklyLeft: text(entry?.weeklyLeft),
      weeklyUnit: text(entry?.weeklyUnit),
      quotaHint: text(entry?.quotaHint),
      quotaUpdatedAt: typeof entry?.quotaUpdatedAt === "number" ? entry.quotaUpdatedAt : 0,
    };
  }
  return store;
}

export function writePlanQuotas(store: Record<PlanKey, PlanQuotaFields>): void {
  const raw = readRaw();
  for (const key of KEYS) {
    raw[key] = { ...(raw[key] ?? {}), ...store[key] };
  }
  writeRaw(raw);
}
