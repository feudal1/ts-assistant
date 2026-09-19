const d = JSON.parse((await import("node:fs")).readFileSync("C:/my_data/feudal3d_projects/tmp-face-40x60x288方管4.json", "utf8"));
console.log("top keys:", Object.keys(d));
for (const [k, v] of Object.entries(d)) {
  if (Array.isArray(v)) console.log(k, "array", v.length, v[0] ? Object.keys(v[0]).join(",") : "");
  else if (v && typeof v === "object") console.log(k, "obj", Object.keys(v).slice(0, 10).join(","));
  else console.log(k, "=", String(v).slice(0, 80));
}
