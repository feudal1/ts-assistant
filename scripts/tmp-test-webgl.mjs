/**
 * Check if WebGL works in headless Chromium.
 */
import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();

const webglInfo = await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
  if (!gl) return { error: "no webgl" };
  
  return {
    version: gl.getParameter(gl.VERSION),
    vendor: gl.getParameter(gl.VENDOR),
    renderer: gl.getParameter(gl.RENDERER),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
  };
});

console.log("WebGL info:", JSON.stringify(webglInfo, null, 2));

// Test rendering a simple triangle
const testResult = await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 100;
  canvas.height = 100;
  document.body.appendChild(canvas);
  
  const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
  if (!gl) return { error: "no webgl" };
  
  // Set viewport
  gl.viewport(0, 0, canvas.width, canvas.height);
  
  // Clear to red
  gl.clearColor(1.0, 0.0, 0.0, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  
  // Read pixels
  const buf = new Uint8Array(4);
  gl.readPixels(50, 50, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  
  return { pixel: Array.from(buf) };
});

console.log("Test render:", JSON.stringify(testResult, null, 2));

await browser.close();