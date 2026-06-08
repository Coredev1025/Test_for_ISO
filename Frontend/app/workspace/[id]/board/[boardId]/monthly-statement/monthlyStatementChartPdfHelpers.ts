import { toJpeg } from "html-to-image";
import type { MutableRefObject } from "react";
import type { ChartCardConfig } from "./monthlyStatementChartTypes";

export function requestDoubleAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = function onChartImageLoad() {
      resolve(img);
    };
    img.onerror = reject;
    img.src = src;
  });
}

export function getPdfChartCellSize(cols: number): { width: number; height: number } {
  if (cols === 3) return { width: 500, height: 600 };
  return { width: 800, height: 600 };
}

export async function waitForFontsAndNextPaint(): Promise<void> {
  try {
    const fonts = (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts?.ready) {
      await fonts.ready;
    }
  } catch {
    // ignore
  }
  await requestDoubleAnimationFrame();
}

function stripDarkVariantClasses(el: Element): void {
  const classList = (el as HTMLElement).classList;
  if (!classList) return;
  const toRemove: string[] = [];
  classList.forEach((cls) => {
    if (cls.startsWith("dark:")) toRemove.push(cls);
  });
  toRemove.forEach((cls) => classList.remove(cls));
}

export async function captureChartAsLightPng(captureEl: HTMLElement): Promise<string> {
  const rect = captureEl.getBoundingClientRect();
  const clone = captureEl.cloneNode(true) as HTMLElement;

  stripDarkVariantClasses(clone);
  clone.querySelectorAll("*").forEach(stripDarkVariantClasses);

  const width = Math.max(1, Math.ceil(rect.width));
  const height = Math.max(1, Math.ceil(rect.height));
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;

  clone.style.backgroundColor = "#ffffff";
  clone.style.color = "#000000";
  clone.style.setProperty("--background", "0 0% 100%");
  clone.style.setProperty("--foreground", "0 0% 0%");
  clone.style.setProperty("--card", "0 0% 100%");
  clone.style.setProperty("--card-foreground", "0 0% 0%");
  clone.style.setProperty("--popover", "0 0% 100%");
  clone.style.setProperty("--popover-foreground", "0 0% 0%");
  clone.style.setProperty("--muted", "0 0% 96%");
  clone.style.setProperty("--muted-foreground", "0 0% 45%");
  clone.style.setProperty("--border", "0 0% 90%");

  const styleEl = document.createElement("style");
  styleEl.textContent = `
      svg text, svg tspan { fill: hsl(var(--foreground)) !important; }
    `;
  clone.prepend(styleEl);

  const wrapper = document.createElement("div");
  wrapper.style.position = "fixed";
  wrapper.style.left = "-100000px";
  wrapper.style.top = "0";
  wrapper.style.width = `${width}px`;
  wrapper.style.height = `${height}px`;
  wrapper.style.pointerEvents = "none";
  wrapper.style.zIndex = "-1";
  wrapper.appendChild(clone);
  document.body.appendChild(wrapper);

  try {
    await requestDoubleAnimationFrame();
    return await toJpeg(clone, {
      pixelRatio: 2,
      cacheBust: true,
      backgroundColor: "white",
      quality: 0.85,
    });
  } finally {
    document.body.removeChild(wrapper);
  }
}

function drawSimpleGridComposite(
  images: HTMLImageElement[],
  cols: number,
  gap: number,
  background: string,
  maxW: number,
  maxH: number,
): string {
  const rows = Math.ceil(images.length / cols);
  const gridW = cols * maxW + (cols - 1) * gap;
  const gridH = rows * maxH + (rows - 1) * gap;
  const canvas = document.createElement("canvas");
  canvas.width = gridW;
  canvas.height = gridH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.imageSmoothingEnabled = true;
  (ctx as unknown as { imageSmoothingQuality?: string }).imageSmoothingQuality = "high";
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  images.forEach((img, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * (maxW + gap);
    const y = row * (maxH + gap);
    ctx.fillStyle = background;
    ctx.fillRect(x, y, maxW, maxH);
    const scale = Math.min(maxW / img.width, maxH / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, x + (maxW - dw) / 2, y + (maxH - dh) / 2, dw, dh);
  });
  return canvas.toDataURL("image/jpeg", 0.82);
}

function compositeChartImagesMatchingAspect(
  images: HTMLImageElement[],
  cols: number,
  rows: number,
  gap: number,
  background: string,
  fit: "contain" | "cover",
  maxW: number,
  maxH: number,
  targetAspect: number,
  dataUrlFallback: string,
): string {
  const target = targetAspect;

  const candA_W = Math.max(1, Math.round(cols * maxW + (cols - 1) * gap));
  const candA_H = Math.max(1, Math.round(candA_W / target));
  const candA_cellW = (candA_W - (cols - 1) * gap) / cols;
  const candA_cellH = (candA_H - (rows - 1) * gap) / rows;
  const candA_scale = Math.min(candA_cellW / maxW, candA_cellH / maxH);

  const candB_H = Math.max(1, Math.round(rows * maxH + (rows - 1) * gap));
  const candB_W = Math.max(1, Math.round(candB_H * target));
  const candB_cellW = (candB_W - (cols - 1) * gap) / cols;
  const candB_cellH = (candB_H - (rows - 1) * gap) / rows;
  const candB_scale = Math.min(candB_cellW / maxW, candB_cellH / maxH);

  const canvasW = candB_scale > candA_scale ? candB_W : candA_W;
  const canvasH = candB_scale > candA_scale ? candB_H : candA_H;
  const cellW = (canvasW - (cols - 1) * gap) / cols;
  const cellH = (canvasH - (rows - 1) * gap) / rows;

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrlFallback;

  ctx.imageSmoothingEnabled = true;
  (ctx as unknown as { imageSmoothingQuality?: string }).imageSmoothingQuality = "high";
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  images.forEach((img, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = col * (cellW + gap);
    const y = row * (cellH + gap);
    ctx.fillStyle = background;
    ctx.fillRect(x, y, cellW, cellH);

    const scale =
      fit === "cover"
        ? Math.max(cellW / img.width, cellH / img.height)
        : Math.min(cellW / img.width, cellH / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    const dx = x + (cellW - dw) / 2;
    const dy = y + (cellH - dh) / 2;
    ctx.drawImage(img, dx, dy, dw, dh);
  });

  return canvas.toDataURL("image/jpeg", 0.82);
}

export async function compositeChartImages(
  dataUrls: string[],
  cols: number,
  cellSize?: { width: number; height: number },
  options?: {
    targetAspect?: number;
    gap?: number;
    background?: string;
    fit?: "contain" | "cover";
  },
): Promise<string> {
  if (dataUrls.length === 0) return "";
  const gap = options?.gap ?? 0;
  const background = options?.background ?? "white";
  const fit = options?.fit ?? "contain";
  const images = await Promise.all(dataUrls.map(loadImageElement));
  const maxW = cellSize?.width ?? Math.max(...images.map((img) => img.width));
  const maxH = cellSize?.height ?? Math.max(...images.map((img) => img.height));
  const rows = Math.ceil(images.length / cols);

  const targetAspect = options?.targetAspect;
  const validTargetAspect =
    !!targetAspect && Number.isFinite(targetAspect) && targetAspect > 0;

  if (!validTargetAspect) {
    return drawSimpleGridComposite(images, cols, gap, background, maxW, maxH);
  }

  return compositeChartImagesMatchingAspect(
    images,
    cols,
    rows,
    gap,
    background,
    fit,
    maxW,
    maxH,
    targetAspect as number,
    dataUrls[0],
  );
}

const SUMMARY_TABLE_ASPECT = 170 / 125.8;

export async function captureMonthlyStatementChartsCompositeImage(
  chartConfigs: ChartCardConfig[],
  chartCardRefs: MutableRefObject<(HTMLDivElement | null)[]>,
): Promise<string | undefined> {
  const chartsWithData = chartConfigs.filter((c) => c.hasData);
  if (chartsWithData.length === 0 || chartCardRefs.current.length === 0) {
    return undefined;
  }

  try {
    const pdfCols = chartsWithData.length === 3 || chartsWithData.length > 4 ? 3 : 2;
    const chartIndicesWithData = chartsWithData.map((c) => chartConfigs.indexOf(c));
    await waitForFontsAndNextPaint();
    const imageDataUrls: string[] = [];

    for (const chartIdx of chartIndicesWithData) {
      const cardEl = chartCardRefs.current[chartIdx];
      const captureEl =
        (cardEl?.querySelector?.("[data-pdf-chart-container=\"true\"]") as HTMLElement | null) ??
        cardEl;
      if (!captureEl) continue;
      const dataUrl = await captureChartAsLightPng(captureEl);
      imageDataUrls.push(dataUrl);
    }

    if (imageDataUrls.length === 0) return undefined;

    return await compositeChartImages(imageDataUrls, pdfCols, getPdfChartCellSize(pdfCols), {
      targetAspect: SUMMARY_TABLE_ASPECT,
      background: "white",
      gap: 0,
      fit: "contain",
    });
  } catch (e) {
    console.warn("Chart capture for PDF failed:", e);
    return undefined;
  }
}
