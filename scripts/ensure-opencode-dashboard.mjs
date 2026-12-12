import { ensureOpenCodeDashboard } from "../server/opencodeDashboardWeb.mjs";

const result = await ensureOpenCodeDashboard();
console.log(JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
