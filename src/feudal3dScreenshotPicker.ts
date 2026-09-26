export type ScreenshotPickRect = { x: number; y: number; width: number; height: number };

type RegionPicker = (rect: ScreenshotPickRect) => string[];

const pickers = new WeakMap<HTMLCanvasElement, RegionPicker>();

export function registerScreenshotRegionPicker(canvas: HTMLCanvasElement, picker: RegionPicker): () => void {
  pickers.set(canvas, picker);
  return () => {
    if (pickers.get(canvas) === picker) pickers.delete(canvas);
  };
}

export function pickScreenshotRegionNames(canvas: HTMLCanvasElement | null, rect: ScreenshotPickRect): string[] {
  if (!canvas) return [];
  return pickers.get(canvas)?.(rect) ?? [];
}
