import { useEffect, useRef } from "react";
import type { KLine, MacdData, KdjData } from "./types";

interface Props {
  klines: KLine[];
  macd: MacdData[];
  kdj: KdjData[];
  width?: number;
  height?: number;
}

const MA_PERIODS = [5, 10, 20];

export default function KLineChart({ klines, macd, kdj, width = 960, height = 640 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || klines.length === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    drawChart(ctx, klines, macd, kdj, width, height);
  }, [klines, macd, kdj, width, height]);
  return (
    <canvas
      ref={canvasRef}
      style={{ display: "block", background: "#1a1a1a", borderRadius: 6 }}
    />
  );
}

function drawChart(
  ctx: CanvasRenderingContext2D,
  klines: KLine[],
  macd: MacdData[],
  kdj: KdjData[],
  W: number,
  H: number,
) {
  const padLeft = 56;
  const padRight = 12;
  const padTop = 32;
  const chartW = W - padLeft - padRight;
  const n = klines.length;
  const visibleCount = Math.min(n, Math.floor(chartW / 6));
  const startIdx = n - visibleCount;
  const visibleKlines = klines.slice(startIdx);
  const mainH = H * 0.5;
  const macdH = H * 0.2;
  const kdjH = H * 0.2;
  const gap = 8;
  const prices = visibleKlines.flatMap((k) => [k.high, k.low]);
  const maxP = Math.max(...prices) * 1.01;
  const minP = Math.min(...prices) * 0.99;
  const priceRange = maxP - minP || 1;
  const yMain = (p: number) => padTop + mainH - ((p - minP) / priceRange) * mainH;
  const visibleMacd = macd.slice(startIdx);
  const macdVals = visibleMacd.flatMap((m) => [m.dif, m.dea, m.macd]);
  const macdMax = Math.max(...macdVals, 0.0001) * 1.1;
  const macdMin = Math.min(...macdVals, 0.0001) * 1.1;
  const macdRange = macdMax - macdMin || 1;
  const yMacd = (v: number) => padTop + mainH + gap + macdH - ((v - macdMin) / macdRange) * macdH;
  const macdCenter = padTop + mainH + gap + macdH / 2;
  const visibleKdj = kdj.slice(startIdx);
  const kdjVals = visibleKdj.flatMap((k) => [k.k, k.d, k.j]);
  const kdjMax = Math.max(...kdjVals, 100) * 1.05;
  const kdjMin = Math.min(...kdjVals, 0) * 0.95;
  const kdjRange = kdjMax - kdjMin || 1;
  const yKdj = (v: number) => padTop + mainH + gap + macdH + gap + kdjH - ((v - kdjMin) / kdjRange) * kdjH;
  ctx.strokeStyle = "#333";
  ctx.lineWidth = 0.5;
  ctx.fillStyle = "#999";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "right";
  for (let i = 0; i <= 5; i++) {
    const p = minP + (priceRange / 5) * i;
    const y = yMain(p);
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
    ctx.fillText(p.toFixed(2), padLeft - 4, y + 3);
  }
  for (let i = 0; i <= 2; i++) {
    const y = padTop + mainH + gap + (macdH / 2) * i;
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
  }
  ctx.textAlign = "left";
  ctx.fillText(macdMax.toFixed(2), W - padRight - 4, padTop + mainH + gap + 10);
  ctx.fillText(macdMin.toFixed(2), W - padRight - 4, padTop + mainH + gap + macdH - 4);
  for (let i = 0; i <= 2; i++) {
    const y = padTop + mainH + gap + macdH + gap + (kdjH / 2) * i;
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
  }
  ctx.fillText(kdjMax.toFixed(0), W - padRight - 4, padTop + mainH + gap + macdH + gap + 10);
  ctx.fillText(kdjMin.toFixed(0), W - padRight - 4, padTop + mainH + gap + macdH + gap + kdjH - 4);
  ctx.strokeStyle = "#555";
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(padLeft, macdCenter); ctx.lineTo(W - padRight, macdCenter); ctx.stroke();
  [30, 70].forEach((v) => {
    const y = yKdj(v);
    ctx.beginPath(); ctx.moveTo(padLeft, y); ctx.lineTo(W - padRight, y); ctx.stroke();
  });
  ctx.setLineDash([]);
  ctx.strokeStyle = "#888";
  ctx.font = "10px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText("MACD", padLeft + 4, padTop + mainH + gap + 10);
  ctx.fillText("KDJ", padLeft + 4, padTop + mainH + gap + macdH + gap + 10);
  ctx.textAlign = "center";
  ctx.fillStyle = "#888";
  const dateStep = Math.max(1, Math.floor(visibleKlines.length / 6));
  visibleKlines.forEach((k, i) => {
    if (i % dateStep === 0) {
      const x = padLeft + (i / (visibleKlines.length - 1)) * chartW;
      ctx.fillText(k.date.slice(5), x, H - 4);
    }
  });
  const maCloses = MA_PERIODS.map((p) => sma(visibleKlines.map((k) => k.close), p));
  const maColors = ["#ffeb3b", "#4fc3f7", "#ff8a65"];
  MA_PERIODS.forEach((_, idx) => {
    drawLine(ctx, maCloses[idx], (v: number) => yMain(v), maColors[idx], "#000", 1);
  });
  const candleW = Math.max(2, (chartW / visibleKlines.length) * 0.7);
  visibleKlines.forEach((k, i) => {
    const x = padLeft + (i / (visibleKlines.length - 1)) * chartW;
    const isUp = k.close >= k.open;
    const color = isUp ? "#ef5350" : "#26c6da";
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1;
    const yOpen = yMain(k.open), yClose = yMain(k.close), yHigh = yMain(k.high), yLow = yMain(k.low);
    ctx.beginPath(); ctx.moveTo(x, yHigh); ctx.lineTo(x, yLow); ctx.stroke();
    const top = Math.min(yOpen, yClose);
    const h = Math.max(1, Math.abs(yClose - yOpen));
    ctx.fillRect(x - candleW / 2, top, candleW, h);
  });
  visibleMacd.forEach((m, i) => {
    const x = padLeft + (i / (visibleKlines.length - 1)) * chartW;
    const isPos = m.macd >= 0;
    ctx.fillStyle = isPos ? "#ef5350" : "#26c6da";
    const top = yMacd(0);
    const y = yMacd(m.macd);
    const h = Math.abs(top - y);
    ctx.fillRect(x - candleW / 2, Math.min(top, y), candleW, Math.max(1, h));
  });
  drawLine(ctx, visibleMacd.map((m) => m.dif), (v: number) => yMacd(v), "#ffeb3b", "#000", 1.2);
  drawLine(ctx, visibleMacd.map((m) => m.dea), (v: number) => yMacd(v), "#4fc3f7", "#000", 1.2);
  drawLine(ctx, visibleKdj.map((k) => k.k), (v: number) => yKdj(v), "#ffeb3b", "#000", 1.2);
  drawLine(ctx, visibleKdj.map((k) => k.d), (v: number) => yKdj(v), "#4fc3f7", "#000", 1.2);
  drawLine(ctx, visibleKdj.map((k) => k.j), (v: number) => yKdj(v), "#ff8a65", "#000", 1.2);
  ctx.textAlign = "left";
  ctx.font = "bold 11px sans-serif";
  let lx = padLeft + 4;
  const ly = padTop - 18;
  MA_PERIODS.forEach((p, i) => {
    ctx.fillStyle = maColors[i]; ctx.fillRect(lx, ly, 12, 8);
    ctx.fillStyle = "#ddd"; ctx.fillText("MA" + p, lx + 16, ly + 8);
    lx += 60;
  });
  [{ c: "#ffeb3b", t: "DIF" }, { c: "#4fc3f7", t: "DEA" }, { c: "#aaa", t: "MACD(柱)" }].forEach((item, i) => {
    const x = padLeft + lx + i * 64;
    ctx.fillStyle = item.c; ctx.fillRect(x, ly, 12, 8);
    ctx.fillStyle = "#ddd"; ctx.fillText(item.t, x + 16, ly + 8);
  });
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  values: number[],
  yFn: (v: number) => number,
  color: string,
  _bg: string,
  lineWidth: number,
) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  let started = false;
  values.forEach((v, i) => {
    if (isNaN(v)) return;
    const y = yFn(v);
    if (!started) { ctx.moveTo(i, y); started = true; }
    else { ctx.lineTo(i, y); }
  });
  ctx.stroke();
}

function sma(values: number[], period: number): number[] {
  return values.map((_, i) => {
    if (i < period - 1) return NaN;
    let sum = 0;
    for (let j = 0; j < period; j++) sum += values[i - j];
    return sum / period;
  });
}
