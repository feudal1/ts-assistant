import PlanWeekdayCard from "./PlanWeekdayCard";

/** GLM / Cursor / GPT 套餐名与续费日。从待做任务页挪到这里。 */
export default function PlanCardsPage() {
  return (
    <div className="plan-quota-page">
      <div className="plan-quota-page-head">
        <h2>订阅套餐</h2>
      </div>
      <PlanWeekdayCard />
    </div>
  );
}
