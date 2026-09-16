/**
 * Analyze screenshot PNG to check for rendered 3D content.
 */
import * as fs from "node:fs";

const pngPath = "E:/code/code/scripts/tmp-feudal3d-preview.png";
const buf = fs.readFileSync(pngPath);

// Check PNG signature
const sig = buf.subarray(0, 8).toString("hex");
console.log("PNG signature:", sig === "89504e470d0a1a0a" ? "VALID" : "INVALID");

// Parse IHDR
const width = buf.readUInt32BE(16);
const height = buf.readUInt32BE(20);
const bitDepth = buf[24];
const colorType = buf[25];
console.log(`Dimensions: ${width}x${height}, bitDepth=${bitDepth}, colorType=${colorType}`);

// Check IDAT chunk size
let pos = 8;
let idatSize = 0;
while (pos < buf.length) {
  const len = buf.readUInt32BE(pos);
  const type = buf.subarray(pos + 4, pos + 8).toString();
  if (type === "IDAT") idatSize += len;
  pos += 12 + len;
}
console.log("Total IDAT size:", idatSize, "bytes");

// Try to decode with pngjs
try {
  const { PNG } = await import("pngjs");
  const png = PNG.sync.read(buf);
  const pixels = png.data;
  
  let nonBg = 0;
  let total = 0;
  const sampleColors = new Set();
  
  // Background color is likely #edf1f7 (237, 241, 247) or similar
  for (let i = 0; i < pixels.length; i += 4) {
    total++;
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2], a = pixels[i+3];
    // Check if it's NOT the background color
    const isBg = (r >= 230 && g >= 235 && b >= 240) || (r === 0 && g === 0 && b === 0 && a === 0);
    if (!isBg && a > 0) {
      nonBg++;
      if (sampleColors.size < 30) sampleColors.add(`rgb(${r},${g},${b},${a})`);
    }
  }
  
  console.log(`Non-background pixels: ${nonBg}/${total} (${(nonBg/total*100).toFixed(2)}%)`);
  console.log("Sample colors:", Array.from(sampleColors).slice(0, 15));
  
  if (nonBg > 500) {
    console.log("✓ 3D content IS rendered in the screenshot");
  } else if (nonBg > 0) {
    console.log("⚠️  Minimal 3D content detected");
  } else {
    console.log("✗ No 3D content detected in screenshot");
  }
} catch (e) {
  console.log("pngjs not available:", e.message);
  
  // Try sharp
  try {
    const sharp = await import("sharp");
    const metadata = await sharp(pngPath).metadata();
    console.log("Sharp metadata:", JSON.stringify(metadata));
    
    const { data, info } = await sharp(pngPath).raw().toBuffer({ resolveWithObject: true });
    
    let nonBg = 0;
    const sampleColors = new Set();
    for (let i = 0; i < data.length; i += info.channels) {
      const r = data[i], g = data[i+1], b = data[i+2];
      const isBg = (r >= 230 && g >= 235 && b >= 240);
      if (!isBg) {
        nonBg++;
        if (sampleColors.size < 30) sampleColors.add(`rgb(${r},${g},${b})`);
      }
    }
    console.log(`Non-background pixels: ${nonBg}/${data.length/info.channels}`);
    console.log("Sample colors:", Array.from(sampleColors).slice(0, 15));
  } catch (e2) {
    console.log("sharp also not available:", e2.message);
  }
}