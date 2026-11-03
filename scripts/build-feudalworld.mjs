import { build } from "vite";
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
await build({ root, configFile: join(root, "vite.feudalworld.config.ts") });
const output = join(root, "dist-feudalworld");
await rename(join(output, "feudalworld.html"), join(output, "index.html"));
const files = [];
async function inspect(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) await inspect(file);
    else {
      const data = await readFile(file);
      files.push({ file: relative(output, file).replaceAll("\\", "/"), bytes: data.length, gzipBytes: gzipSync(data).length });
    }
  }
}
await inspect(output);
const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
const gzipBytes = files.reduce((sum, file) => sum + file.gzipBytes, 0);
await writeFile(join(output, "build-info.json"), JSON.stringify({ name: "FeudalWorld", files, bytes, gzipBytes }, null, 2));
console.log(`FeudalWorld: ${(bytes / 1024).toFixed(1)} KiB files, ${(gzipBytes / 1024).toFixed(1)} KiB with HTTP gzip.`);
console.log("Upload the contents of dist-feudalworld/ to htdocs/feudalworld/ on InfinityFree or another static host.");
