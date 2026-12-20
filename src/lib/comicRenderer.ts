export type ComicFormat = "2:3" | "3:4" | "9:16" | "1:1";
export type ReadingDirection = "rtl" | "ltr";
export type BubbleType = "speech" | "thought" | "narration" | "sfx";

export interface ComicBubble {
  id: string;
  type: BubbleType;
  speaker: string;
  text: string;
  x: number; // 0..100 (% inside panel)
  y: number; // 0..100
  w: number; // 0..100
  h: number; // 0..100
  tailX: number; // 0..100
  tailY: number; // 0..100
}

export interface ComicPanel {
  id: string;
  imagePrompt: string;
  cameraAngle: string;
  tempo?: "lambat" | "sedang" | "cepat";
  poseAndExpression?: string;
  customImagePrompt?: string;
  imageAssetId?: string;
  bubbles: ComicBubble[];
}

export interface ComicPageData {
  id: string;
  layoutId: LayoutTemplateId;
  panels: ComicPanel[];
}

export type LayoutTemplateId =
  | "2-split-v"
  | "2-split-h"
  | "3-strip"
  | "3-feature-top"
  | "4-grid"
  | "4-action"
  | "5-dynamic"
  | "6-grid";

export interface PanelRect {
  x: number; // 0..1
  y: number; // 0..1
  w: number; // 0..1
  h: number; // 0..1
  aspectRatio: "1:1" | "3:4" | "4:3" | "16:9" | "9:16";
}

export interface LayoutTemplate {
  id: LayoutTemplateId;
  name: string;
  panelCount: number;
  rects: PanelRect[];
}

export interface FontLoadResult {
  loaded: boolean;
  missingFonts: string[];
}

export async function ensureComicFontsLoaded(): Promise<FontLoadResult> {
  const targets = [
    { family: "Bangers", spec: '400 24px "Bangers"' },
    { family: "Comic Neue", spec: '700 24px "Comic Neue"' },
    { family: "Patrick Hand", spec: '400 24px "Patrick Hand"' },
  ];

  await Promise.all(
    targets.map((t) => document.fonts.load(t.spec).catch(() => []))
  );
  await document.fonts.ready;

  const missingFonts = targets
    .filter((t) => !document.fonts.check(t.spec))
    .map((t) => t.family);

  return {
    loaded: missingFonts.length === 0,
    missingFonts,
  };
}

export const COMIC_LAYOUTS: LayoutTemplate[] = [
  {
    id: "2-split-v",
    name: "2 Panel Vertikal",
    panelCount: 2,
    rects: [
      { x: 0, y: 0, w: 0.49, h: 1, aspectRatio: "3:4" },
      { x: 0.51, y: 0, w: 0.49, h: 1, aspectRatio: "3:4" },
    ],
  },
  {
    id: "2-split-h",
    name: "2 Panel Horizontal",
    panelCount: 2,
    rects: [
      { x: 0, y: 0, w: 1, h: 0.49, aspectRatio: "4:3" },
      { x: 0, y: 0.51, w: 1, h: 0.49, aspectRatio: "4:3" },
    ],
  },
  {
    id: "3-strip",
    name: "3 Panel Susun",
    panelCount: 3,
    rects: [
      { x: 0, y: 0, w: 1, h: 0.32, aspectRatio: "16:9" },
      { x: 0, y: 0.34, w: 1, h: 0.32, aspectRatio: "16:9" },
      { x: 0, y: 0.68, w: 1, h: 0.32, aspectRatio: "16:9" },
    ],
  },
  {
    id: "3-feature-top",
    name: "3 Panel Utama Atas",
    panelCount: 3,
    rects: [
      { x: 0, y: 0, w: 1, h: 0.52, aspectRatio: "4:3" },
      { x: 0, y: 0.54, w: 0.49, h: 0.46, aspectRatio: "3:4" },
      { x: 0.51, y: 0.54, w: 0.49, h: 0.46, aspectRatio: "3:4" },
    ],
  },
  {
    id: "4-grid",
    name: "4 Panel Grid 2x2",
    panelCount: 4,
    rects: [
      { x: 0, y: 0, w: 0.49, h: 0.49, aspectRatio: "3:4" },
      { x: 0.51, y: 0, w: 0.49, h: 0.49, aspectRatio: "3:4" },
      { x: 0, y: 0.51, w: 0.49, h: 0.49, aspectRatio: "3:4" },
      { x: 0.51, y: 0.51, w: 0.49, h: 0.49, aspectRatio: "3:4" },
    ],
  },
  {
    id: "4-action",
    name: "4 Panel Aksi",
    panelCount: 4,
    rects: [
      { x: 0, y: 0, w: 1, h: 0.33, aspectRatio: "16:9" },
      { x: 0, y: 0.35, w: 0.49, h: 0.33, aspectRatio: "1:1" },
      { x: 0.51, y: 0.35, w: 0.49, h: 0.33, aspectRatio: "1:1" },
      { x: 0, y: 0.7, w: 1, h: 0.3, aspectRatio: "16:9" },
    ],
  },
  {
    id: "5-dynamic",
    name: "5 Panel Dinamis",
    panelCount: 5,
    rects: [
      { x: 0, y: 0, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0.51, y: 0, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0, y: 0.34, w: 1, h: 0.32, aspectRatio: "16:9" },
      { x: 0, y: 0.68, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0.51, y: 0.68, w: 0.49, h: 0.32, aspectRatio: "1:1" },
    ],
  },
  {
    id: "6-grid",
    name: "6 Panel 2x3",
    panelCount: 6,
    rects: [
      { x: 0, y: 0, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0.51, y: 0, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0, y: 0.34, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0.51, y: 0.34, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0, y: 0.68, w: 0.49, h: 0.32, aspectRatio: "1:1" },
      { x: 0.51, y: 0.68, w: 0.49, h: 0.32, aspectRatio: "1:1" },
    ],
  },
];

export function getLayoutById(id: string): LayoutTemplate {
  return COMIC_LAYOUTS.find((l) => l.id === id) ?? COMIC_LAYOUTS[4];
}

export function getOrderedPanelIndices(
  layout: LayoutTemplate,
  dir: ReadingDirection
): number[] {
  const indices = layout.rects.map((_, i) => i);
  if (dir === "ltr") return indices;

  const indexed = layout.rects.map((r, i) => ({
    i,
    cy: r.y + r.h / 2,
    cx: r.x + r.w / 2,
  }));
  indexed.sort((a, b) => {
    if (Math.abs(a.cy - b.cy) > 0.12) {
      return a.cy - b.cy;
    }
    return b.cx - a.cx;
  });
  return indexed.map((item) => item.i);
}

export function getStandardPagePixelSize(format: ComicFormat): {
  width: number;
  height: number;
} {
  if (format === "3:4") return { width: 1200, height: 1600 };
  if (format === "9:16") return { width: 1080, height: 1920 };
  if (format === "1:1") return { width: 1400, height: 1400 };
  return { width: 1200, height: 1800 };
}

function loadImgFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Gagal memuat gambar panel."));
    };
    img.src = url;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawBubbleOnCanvas(
  ctx: CanvasRenderingContext2D,
  bubble: ComicBubble,
  panelX: number,
  panelY: number,
  panelW: number,
  panelH: number
) {
  const bx = panelX + (bubble.x / 100) * panelW;
  const by = panelY + (bubble.y / 100) * panelH;
  const bw = Math.max(60, (bubble.w / 100) * panelW);
  const bh = Math.max(36, (bubble.h / 100) * panelH);
  const tx = panelX + (bubble.tailX / 100) * panelW;
  const ty = panelY + (bubble.tailY / 100) * panelH;

  const cx = bx + bw / 2;
  const cy = by + bh / 2;

  ctx.save();

  if (bubble.type === "sfx") {
    const fontSize = Math.max(24, Math.min(64, Math.round(bh * 0.65)));
    ctx.translate(cx, cy);
    ctx.rotate(-0.08);
    ctx.font = `400 ${fontSize}px "Bangers", "Comic Neue", cursive`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(6, fontSize * 0.16);
    ctx.strokeStyle = "#090B0F";
    ctx.fillStyle = "#FACC15";
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = 4;
    ctx.strokeText(bubble.text.toUpperCase(), 0, 0);
    ctx.shadowColor = "transparent";
    ctx.fillText(bubble.text.toUpperCase(), 0, 0);
    ctx.restore();
    return;
  }

  if (bubble.type === "narration") {
    ctx.fillStyle = "#FEF9C3";
    ctx.strokeStyle = "#090B0F";
    ctx.lineWidth = 3;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeRect(bx, by, bw, bh);
  } else if (bubble.type === "thought") {
    const steps = 3;
    for (let s = 1; s <= steps; s++) {
      const f = s / (steps + 1);
      const dx = cx + (tx - cx) * f;
      const dy = cy + (ty - cy) * f;
      const r = Math.max(3, (1 - f) * 9);
      ctx.beginPath();
      ctx.arc(dx, dy, r, 0, Math.PI * 2);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#090B0F";
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.ellipse(cx, cy, bw / 2, bh / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = "#090B0F";
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    const dx = tx - cx;
    const dy = ty - cy;
    const angle = Math.atan2(dy, dx);
    const perp = angle + Math.PI / 2;
    const baseOffset = Math.min(bw, bh) * 0.16;

    const p1x = cx + Math.cos(perp) * baseOffset;
    const p1y = cy + Math.sin(perp) * baseOffset;
    const p2x = cx - Math.cos(perp) * baseOffset;
    const p2y = cy - Math.sin(perp) * baseOffset;

    ctx.beginPath();
    ctx.moveTo(p1x, p1y);
    ctx.lineTo(tx, ty);
    ctx.lineTo(p2x, p2y);
    ctx.closePath();
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#090B0F";
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(cx, cy, bw / 2, bh / 2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#090B0F";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(p1x * 0.99 + cx * 0.01, p1y * 0.99 + cy * 0.01);
    ctx.lineTo(tx * 0.85 + cx * 0.15, ty * 0.85 + cy * 0.15);
    ctx.lineTo(p2x * 0.99 + cx * 0.01, p2y * 0.99 + cy * 0.01);
    ctx.closePath();
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
  }

  const fontSize = Math.max(13, Math.min(24, Math.round(Math.min(bw, bh) * 0.18)));
  ctx.font = `700 ${fontSize}px "Comic Neue", "Patrick Hand", sans-serif`;
  ctx.fillStyle = "#090B0F";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const lines = wrapText(ctx, bubble.text, bw * 0.78);
  const lineHeight = fontSize * 1.18;
  const startY = cy - ((lines.length - 1) * lineHeight) / 2;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], cx, startY + i * lineHeight);
  }

  ctx.restore();
}

export async function renderStandardComicPageCanvas(
  page: ComicPageData,
  format: ComicFormat,
  readingDirection: ReadingDirection,
  getBlobById: (assetId: string) => Promise<Blob | null>
): Promise<HTMLCanvasElement> {
  await ensureComicFontsLoaded();
  const { width, height } = getStandardPagePixelSize(format);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);

  const margin = 36;
  const innerW = width - margin * 2;
  const innerH = height - margin * 2;
  const layout = getLayoutById(page.layoutId);
  const order = getOrderedPanelIndices(layout, readingDirection);

  for (let slotIdx = 0; slotIdx < layout.rects.length; slotIdx++) {
    const rectIdx = order[slotIdx] ?? slotIdx;
    const rect = layout.rects[rectIdx];
    const panel = page.panels[slotIdx];
    if (!rect || !panel) continue;

    const px = margin + rect.x * innerW;
    const py = margin + rect.y * innerH;
    const pw = rect.w * innerW;
    const ph = rect.h * innerH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(px, py, pw, ph);
    ctx.clip();

    ctx.fillStyle = "#E4E4E7";
    ctx.fillRect(px, py, pw, ph);

    if (panel.imageAssetId) {
      const blob = await getBlobById(panel.imageAssetId);
      if (blob) {
        const img = await loadImgFromBlob(blob);
        const scale = Math.max(pw / img.naturalWidth, ph / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
      }
    }
    ctx.restore();

    ctx.strokeStyle = "#090B0F";
    ctx.lineWidth = 4;
    ctx.strokeRect(px, py, pw, ph);

    for (const bubble of panel.bubbles) {
      drawBubbleOnCanvas(ctx, bubble, px, py, pw, ph);
    }
  }

  return canvas;
}

export async function renderWebtoonTallCanvas(
  pages: ComicPageData[],
  getBlobById: (assetId: string) => Promise<Blob | null>
): Promise<HTMLCanvasElement> {
  await ensureComicFontsLoaded();
  const width = 800;
  const gap = 42;
  const sidePad = 24;
  const panelW = width - sidePad * 2;

  const panelsList: Array<{ panel: ComicPanel; img: HTMLImageElement | null; h: number }> = [];
  let totalH = gap;

  for (const page of pages) {
    for (const panel of page.panels) {
      let img: HTMLImageElement | null = null;
      let panelH = 620;
      if (panel.imageAssetId) {
        const blob = await getBlobById(panel.imageAssetId);
        if (blob) {
          img = await loadImgFromBlob(blob);
          panelH = Math.round((img.naturalHeight / img.naturalWidth) * panelW);
        }
      }
      panelsList.push({ panel, img, h: panelH });
      totalH += panelH + gap;
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.max(800, totalH);
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let y = gap;
  for (const item of panelsList) {
    if (item.img) {
      ctx.drawImage(item.img, sidePad, y, panelW, item.h);
    } else {
      ctx.fillStyle = "#E4E4E7";
      ctx.fillRect(sidePad, y, panelW, item.h);
    }
    ctx.strokeStyle = "#090B0F";
    ctx.lineWidth = 3;
    ctx.strokeRect(sidePad, y, panelW, item.h);

    for (const bubble of item.panel.bubbles) {
      drawBubbleOnCanvas(ctx, bubble, sidePad, y, panelW, item.h);
    }
    y += item.h + gap;
  }

  return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Gagal mengonversi halaman ke PNG."));
    }, "image/png");
  });
}

export async function exportComicCbz(
  canvases: HTMLCanvasElement[],
  title: string
): Promise<Blob> {
  await ensureComicFontsLoaded();
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  for (let i = 0; i < canvases.length; i++) {
    const pngBlob = await canvasToPngBlob(canvases[i]);
    zip.file(`page-${String(i + 1).padStart(3, "0")}.png`, pngBlob);
  }
  const safe = title.toLowerCase().replace(/[^a-z0-9-_]+/gi, "-") || "komik";
  const blob = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safe}.cbz`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return blob;
}

export async function exportStandardComicPdf(
  canvases: HTMLCanvasElement[],
  format: ComicFormat,
  title: string
) {
  await ensureComicFontsLoaded();
  const { jsPDF } = await import("jspdf");
  const { width, height } = getStandardPagePixelSize(format);
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "px",
    format: [width, height],
  });

  canvases.forEach((canvas, idx) => {
    if (idx > 0) pdf.addPage([width, height], "portrait");
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    pdf.addImage(dataUrl, "JPEG", 0, 0, width, height);
  });

  const safe = title.toLowerCase().replace(/[^a-z0-9-_]+/gi, "-") || "komik";
  pdf.save(`${safe}.pdf`);
}

export async function exportWebtoonSlicedPdf(
  tallCanvas: HTMLCanvasElement,
  title: string,
  sliceHeight = 1800
) {
  await ensureComicFontsLoaded();
  const { jsPDF } = await import("jspdf");
  const w = tallCanvas.width;
  const totalH = tallCanvas.height;
  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "px",
    format: [w, sliceHeight],
  });

  let offsetY = 0;
  let pageIdx = 0;
  while (offsetY < totalH) {
    const h = Math.min(sliceHeight, totalH - offsetY);
    const sliceCanvas = document.createElement("canvas");
    sliceCanvas.width = w;
    sliceCanvas.height = h;
    const sCtx = sliceCanvas.getContext("2d")!;
    sCtx.fillStyle = "#FFFFFF";
    sCtx.fillRect(0, 0, w, h);
    sCtx.drawImage(tallCanvas, 0, offsetY, w, h, 0, 0, w, h);

    if (pageIdx > 0) pdf.addPage([w, h], "portrait");
    pdf.addImage(sliceCanvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, w, h);
    offsetY += h;
    pageIdx++;
  }

  const safe = title.toLowerCase().replace(/[^a-z0-9-_]+/gi, "-") || "webtoon";
  pdf.save(`${safe}-webtoon.pdf`);
}
