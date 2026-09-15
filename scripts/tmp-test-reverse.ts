import { reverseFitPart2, type ReversePartInput } from "../src/feudal3dReverse.ts";

console.log("reverseFitPart2 imported OK");

// Quick synthetic test
const testInput: ReversePartInput = {
  qMm: 0.5,
  minMm: [0, 0, 0],
  pos: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0],
  idx: [0, 2, 1, 0, 1, 3],
  cylinders: [],
};

try {
  const result = reverseFitPart2(testInput);
  console.log("Test reverse-fit OK:", result.features.length, "features,", result.cuts.length, "cuts");
} catch(e) {
  console.log("Test reverse-fit error:", e);
}
