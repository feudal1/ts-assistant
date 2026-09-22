import { useEffect, useState } from "react";
import { getElectronApi } from "./electronApi";
import type { PlanQuotaResponse, PlanQuotaResult } from "./planQuotaTypes";
import {
  emptyQuota,
  readPlanQuotas,
  writePlanQuotas,
  type PlanKey,
  type PlanQuotaFields,
} from "./planQuotaStore";

const SUBS: readonly { key: PlanKey; name: string }[] = [
  { key: "glm", name: "GLM" },
  { key: "cursor", name: "Cursor" },
  { key: "gpt", name: "GPT" },
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function formatQuotaTime(ts: number): string {
  const d = new Date(ts);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.getTime() >= startOfToday().getTime()) return `记录于 ${time}`;
  return `记录于 ${d.getMonth() + 1}月${d.getDate()}日 ${time}`;
}

function sanitizeQuota(value: string): string {
  const cleaned = value.replace(/[^\d.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot < 0) return cleaned.slice(0, 8);
  return `${cleaned.slice(0, dot).slice(0, 8)}.${cleaned.slice(dot + 1).replace(/\./g, "").slice(0, 2)}`;
}

function applyQuotaResult(prev: PlanQuotaFields, result: PlanQuotaResult, nowMs: number): PlanQuotaFields {
  if (!result.ok) {
    return { ...prev, quotaHint: result.error || "查询失败", quotaUpdatedAt: nowMs };
  }
  return {
    packageLeft: result.packageLeft ?? "",
    packageUnit: result.packageUnit ?? "",
    dailyLeft: result.dailyLeft ?? "",
    dailyUnit: result.dailyUnit ?? "",
    weeklyLeft: result.weeklyLeft ?? "",
    weeklyUnit: result.weeklyUnit ?? "",
    quotaHint: [result.plan, result.hint].filter(Boolean).join("。"),
    quotaUpdatedAt: nowMs,
  };
}

async function requestPlanQuotas(): Promise<PlanQuotaResponse> {
  if (window.location.protocol === "file:") {
    const api = getElectronApi();
    if (!api?.queryPlanQuotas) throw new Error("当前窗口不能查询余量");
    return api.queryPlanQuotas();
  }
  const res = await fetch("/api/plan-quota");
  if (!res.ok) throw new Error(`查询失败 HTTP ${res.status}`);
  return (await res.json()) as PlanQuotaResponse;
}

function QuotaField({
  label,
  unit,
  value,
  onChange,
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="plan-weekday-quota">
      <span>
        {label}
        {unit ? <em>{unit}</em> : null}
      </span>
      <input
        type="text"
        inputMode="decimal"
        maxLength={10}
        className={
          value !== "" && Number(value) <= 0
            ? "plan-weekday-quota-input plan-weekday-quota-input--zero"
            : "plan-weekday-quota-input"
        }
        placeholder="—"
        value={value}
        aria-label={unit ? `${label} ${unit}` : label}
        onChange={(event) => onChange(sanitizeQuota(event.target.value))}
      />
    </label>
  );
}

export default function PlanQuotaPage() {
  const [store, setStore] = useState<Record<PlanKey, PlanQuotaFields>>(() => readPlanQuotas());
  const [querying, setQuerying] = useState(false);
  const [queryError, setQueryError] = useState("");

  useEffect(() => {
    writePlanQuotas(store);
  }, [store]);

  const queryQuotas = async () => {
    setQuerying(true);
    setQueryError("");
    try {
      const payload = await requestPlanQuotas();
      if (!payload.ok && payload.message) {
        setQueryError(payload.message);
        return;
      }
      const nowMs = Date.now();
      setStore((prev) => {
        const next = { ...prev };
        for (const key of ["glm", "cursor", "gpt"] as const) {
          const result = payload[key];
          if (!result) continue;
          next[key] = applyQuotaResult(prev[key] ?? emptyQuota(), result, nowMs);
        }
        return next;
      });
    } catch (err) {
      setQueryError(err instanceof Error ? err.message : "查询失败");
    } finally {
      setQuerying(false);
    }
  };

  useEffect(() => {
    void queryQuotas();
  }, []);

  const updateEntry = (key: PlanKey, patch: Partial<PlanQuotaFields>) => {
    setStore((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };

  return (
    <div className="plan-quota-page">
      <div className="plan-quota-page-head">
        <h2>用量查询</h2>
        <button type="button" className="plan-weekday-query" disabled={querying} onClick={() => void queryQuotas()}>
          {querying ? "查询中" : "重新查询"}
        </button>
        {queryError ? <span className="plan-weekday-query-error">{queryError}</span> : null}
      </div>
      <div className="plan-quota-grid">
        {SUBS.map(({ key, name }) => {
          const entry = store[key] ?? emptyQuota();
          return (
            <section className="plan-weekday-sub" key={key} aria-label={`${name} 用量`}>
              <div className="plan-weekday-sub-head">
                <span className="plan-weekday-sub-name">{name}</span>
              </div>
              <div className="plan-weekday-quota-row">
                <QuotaField
                  label="套餐余量"
                  unit={entry.packageUnit}
                  value={entry.packageLeft}
                  onChange={(packageLeft) => updateEntry(key, { packageLeft, quotaUpdatedAt: Date.now() })}
                />
                <QuotaField
                  label="日余量"
                  unit={entry.dailyUnit}
                  value={entry.dailyLeft}
                  onChange={(dailyLeft) => updateEntry(key, { dailyLeft, quotaUpdatedAt: Date.now() })}
                />
                <QuotaField
                  label="周余量"
                  unit={entry.weeklyUnit}
                  value={entry.weeklyLeft}
                  onChange={(weeklyLeft) => updateEntry(key, { weeklyLeft, quotaUpdatedAt: Date.now() })}
                />
              </div>
              {entry.quotaHint ? <span className="plan-weekday-quota-updated">{entry.quotaHint}</span> : null}
              {entry.quotaUpdatedAt > 0 ? (
                <span className="plan-weekday-quota-updated">{formatQuotaTime(entry.quotaUpdatedAt)}</span>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
