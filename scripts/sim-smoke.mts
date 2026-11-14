import { SIM_STRATEGIES } from "../src/stock/simStrategies";
import { MINUTE_LIMIT_MAX } from "../src/stock/quote";

const codes = ["600519", "000157", "601398", "300750", "688311", "002594"];
const gfetch = globalThis.fetch;
async function minute(code: string, scale: 15|60) {
  const url = `http://localhost:5173/api/stock-minute?symbol=${code.startsWith("6")?"sh":"sz"}${code}&scale=${scale}&ma=no&datalen=${MINUTE_LIMIT_MAX}`;
  const r = await gfetch(url);
  const rows = await r.json() as any[];
  return rows.map((x:any)=>({date:String(x.day),open:+x.open,high:+x.high,low:+x.low,close:+x.close,volume:+x.volume}));
}
for (const s of SIM_STRATEGIES) {
  console.log("\n=== " + s.name);
  for (const code of codes) {
    try {
      const b15 = await minute(code, 15);
      const b60 = s.needs60m ? await minute(code, 60) : undefined;
      const r = s.run({code, name: code, bars15: b15, bars60: b60, cash0: 100000});
      const buys = r.trades.filter(t=>t.side==="buy").length, sells = r.trades.filter(t=>t.side==="sell").length;
      console.log(`${code} bars15=${b15.length} buys=${buys} sells=${sells} trips=${r.trips} win=${r.winTrips} pnl=${r.cumPnl.toFixed(0)} hold=${r.shares}`);
      for (const t of r.trades.slice(0,3)) console.log("   ", t.side, t.day, t.price, t.reason);
    } catch (e:any) { console.log(code, "ERR", e.message); }
  }
}
