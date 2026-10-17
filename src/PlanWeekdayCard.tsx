import { useEffect, useState } from "react";
import { readPlanCards, writePlanCards, type PlanCardFields, type PlanKey } from "./planQuotaStore";

/** 订阅套餐页：当前周几 + 套餐名与续费日。用量查询在单独页面。 */
type PlanStore = Record<PlanKey, PlanCardFields>;

const SUBS: readonly { key: PlanKey; name: string; planPlaceholder: string }[] = [
  { key: "glm", name: "GLM", planPlaceholder: "套餐（如 GLM Air）" },
  { key: "cursor", name: "Cursor", planPlaceholder: "套餐（如 Cursor Pro）" },
  { key: "gpt", name: "GPT", planPlaceholder: "套餐（如 ChatGPT Plus）" },
];

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseDateParts(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function describeRenewal(value: string): { text: string; weekday: string } | null {
  const parts = parseDateParts(value);
  if (!parts) return null;
  const date = new Date(parts.year, parts.month - 1, parts.day);
  if (date.getFullYear() !== parts.year || date.getMonth() !== parts.month - 1) return null;
  return {
    text: `${parts.month}月${parts.day}日`,
    weekday: WEEKDAY_LABELS[date.getDay()],
  };
}

function daysUntil(value: string): number | null {
  const parts = parseDateParts(value);
  if (!parts) return null;
  const target = new Date(parts.year, parts.month - 1, parts.day);
  if (target.getFullYear() !== parts.year || target.getMonth() !== parts.month - 1) return null;
  return Math.round((target.getTime() - startOfToday().getTime()) / 86_400_000);
}

function renewalStatus(value: string): { text: string; tone: "muted" | "ok" | "warn" | "bad" } {
  const days = daysUntil(value);
  if (days == null) return { text: "未填续费日", tone: "muted" };
  if (days < 0) return { text: `已过期 ${-days} 天`, tone: "bad" };
  if (days === 0) return { text: "今天续费", tone: "warn" };
  if (days <= 3) return { text: `还有 ${days} 天`, tone: "warn" };
  return { text: `还有 ${days} 天`, tone: "ok" };
}

export default function PlanWeekdayCard() {
  const [store, setStore] = useState<PlanStore>(() => readPlanCards());
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    writePlanCards(store);
  }, [store]);

  const updateEntry = (key: PlanKey, patch: Partial<PlanCardFields>) => {
    setStore((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };

  const timeText = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  const dateText = `${now.getMonth() + 1}月${now.getDate()}日`;
  const weekdayText = WEEKDAY_LABELS[now.getDay()];

  return (
    <section className="plan-weekday-card" aria-label="周几与订阅套餐">
      <div className="plan-weekday-clock">
        <span className="plan-weekday-week">{weekdayText}</span>
        <span className="plan-weekday-date">{dateText}</span>
        <span className="plan-weekday-time">{timeText}</span>
      </div>

      <div className="plan-weekday-subs">
        {SUBS.map(({ key, name, planPlaceholder }) => {
          const entry = store[key];
          const renewal = describeRenewal(entry.renewalDate);
          const status = renewalStatus(entry.renewalDate);
          return (
            <div className="plan-weekday-sub" key={key}>
              <div className="plan-weekday-sub-head">
                <span className="plan-weekday-sub-name">{name}</span>
                <span className={`plan-weekday-sub-status plan-weekday-sub-status--${status.tone}`}>
                  {status.text}
                </span>
              </div>
              <input
                type="text"
                className="plan-weekday-plan-input"
                placeholder={planPlaceholder}
                value={entry.plan}
                aria-label={`${name} 套餐`}
                onChange={(event) => updateEntry(key, { plan: event.target.value })}
              />
              <div className="plan-weekday-sub-date-row">
                <input
                  type="date"
                  value={entry.renewalDate}
                  aria-label={`${name} 续费日`}
                  onChange={(event) => updateEntry(key, { renewalDate: event.target.value })}
                />
                {renewal ? (
                  <span className="plan-weekday-renew-label">
                    {renewal.text} {renewal.weekday}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
