import { readFileSync } from "node:fs";
import { applyMotorAngle, defaultMotorAxis, type AssemblyMotor } from "../src/feudal3dMotor.ts";

const path = process.argv[2] ?? "C:/my_data/feudal3d_projects/升降台.f3d.json";
const snapshot = JSON.parse(readFileSync(path, "utf8"));
const arm = snapshot.components.find((c: { id: string }) => c.id === "左臂-1");
const deckBefore = snapshot.components.find((c: { id: string }) => c.id === "台面-1").transformSI[11] * 1000;
const axis = defaultMotorAxis(snapshot, "左臂-1");
if (axis !== "y") throw new Error(`升降台电机轴应为 Y，实际 ${axis}`);
const motor: AssemblyMotor = {
  id: "motor-test",
  name: "左臂-1 转角",
  componentId: "左臂-1",
  axis,
  angleDeg: 0,
  baseTransformSI: [...arm.transformSI],
};
const applied = applyMotorAngle(snapshot, motor, -12);
if (!applied) throw new Error("电机没有转起来");
const deckAfter = applied.snapshot.components.find((c: { id: string }) => c.id === "台面-1").transformSI[11] * 1000;
const rise = deckAfter - deckBefore;
console.log(`轴 ${axis}，台面 ${deckBefore.toFixed(1)} → ${deckAfter.toFixed(1)} mm，升高 ${rise.toFixed(1)} mm`);
if (!(rise > 5)) throw new Error("台面没有随电机转角升高");
console.log("电机测试通过");
