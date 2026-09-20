import { readFileSync } from "node:fs";
const snapshot = JSON.parse(readFileSync("C:/my_data/feudal3d_projects/斜动力滚筒600x1000x750.f3d.json", "utf8"));
const res = await fetch("http://127.0.0.1:5173/api/feudal3d-assembly-open", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ snapshot }),
});
console.log("push:", res.status, await res.text());
