import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { importVmdMotion, validateVmd } from "../server/endfieldMotionImport.mjs";

function vmd() {
  const data = Buffer.alloc(173);
  data.write("Vocaloid Motion Data 0002");
  data.writeUInt32LE(1, 50);
  data.writeFloatLE(1, 54 + 15 + 4 + 12 + 12);
  return data;
}

test("VMD import rejects truncated keyframe data before writing files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "feudalworld-import-"));
  try {
    await assert.rejects(importVmdMotion(dir, "broken.vmd", vmd().subarray(0, 100)), /不完整/);
    assert.deepEqual(await fs.readdir(dir), []);
    assert.throws(() => validateVmd(Buffer.from("not a VMD")), /有效/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("VMD import preserves an existing motion and confines incoming filenames to the motion library", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "feudalworld-import-"));
  try {
    const data = vmd();
    const a = await importVmdMotion(dir, "../../角色·走路.vmd", data);
    const b = await importVmdMotion(dir, "角色·走路.vmd", data);
    assert.equal(a.file, "角色·走路.vmd");
    assert.equal(b.file, "角色·走路 (2).vmd");
    assert.deepEqual(await fs.readFile(path.join(dir, "motions", a.file)), data);
    assert.deepEqual(await fs.readFile(path.join(dir, "motions", b.file)), data);
    assert.ok(b.mtimeMs > 0);
    await assert.rejects(importVmdMotion(dir, "motion.exe", data), /只支持/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
