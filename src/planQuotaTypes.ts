export type PlanQuotaResult = {
  ok: boolean;
  error?: string;
  plan?: string;
  renewalDate?: string;
  packageLeft?: string;
  packageUnit?: string;
  dailyLeft?: string;
  dailyUnit?: string;
  weeklyLeft?: string;
  weeklyUnit?: string;
  hint?: string;
};

export type PlanQuotaResponse = {
  ok: boolean;
  message?: string;
  glm?: PlanQuotaResult;
  cursor?: PlanQuotaResult;
  gpt?: PlanQuotaResult;
};
