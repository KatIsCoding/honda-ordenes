/**
 * On-device N° Orden reading with PaddleOCR.js (PP-OCRv6 tiny).
 *
 * The camera captures the whole document (which is what gets uploaded), but
 * only the «N° Orden» box crop is sent to PaddleOCR. The OCR worker runs the
 * text detection + recognition pipeline; the resulting text is then processed
 * to strip the «N° Orden» label and extract the order digits.
 */
import { extractOrderNumberFromText } from "./orderBox";
import {
  PaddleWorkerClient,
  PADDLE_MODEL_LABEL,
  type PaddleOCRItem,
  type PaddleOCRResult,
} from "./paddleClient";

export type OcrStage = "init" | "model" | "recognize";

export interface OcrProgress {
  stage: OcrStage;
  /** 0..1 for the current stage */
  progress: number;
  label: string;
  /** Optional secondary detail */
  detail?: string;
}

export interface OcrResult {
  orderNumber: string;
  rawText: string;
  /** 0..100 when available; 0 otherwise */
  confidence: number;
}

type ProgressListener = (progress: OcrProgress) => void;

let paddleClient: PaddleWorkerClient | null = null;
let paddleReady = false;
let paddleInitPromise: Promise<void> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function resetPaddleClient() {
  const client = paddleClient;
  paddleClient = null;
  paddleReady = false;
  paddleInitPromise = null;
  try {
    client?.dispose();
  } catch {
    // Ignore disposal errors.
  }
}

function getPaddleClient(): PaddleWorkerClient {
  if (!paddleClient) paddleClient = new PaddleWorkerClient();
  return paddleClient;
}

function ensurePaddleLoading(): Promise<void> {
  if (paddleReady) return Promise.resolve();
  if (!paddleInitPromise) {
    const client = getPaddleClient();
    const promise = client
      .initialize()
      .then(() => {
        if (paddleClient === client) paddleReady = true;
      })
      .catch((error) => {
        if (paddleClient === client) {
          paddleInitPromise = null;
          resetPaddleClient();
        }
        throw error;
      });
    paddleInitPromise = promise;
    // Warmup callers don't await this promise; avoid unhandled rejections.
    void promise.catch(() => {});
  }
  return paddleInitPromise;
}

export function isOcrReady(): boolean {
  return paddleReady && paddleClient !== null;
}

/**
 * Starts loading PaddleOCR (worker, OpenCV, models, ONNX Runtime) ahead of
 * time (e.g. while the camera viewfinder is open).
 */
export function warmupOcr(): void {
  if (paddleReady || paddleInitPromise) return;
  void ensurePaddleLoading().catch(() => {
    // Errors are surfaced when the user actually scans.
  });
}

/**
 * Prepares the crop for PaddleOCR: upscales small video crops to a stable
 * width, caps very large photos and adds a paper-colored quiet border.
 */
export function preparePaddleCanvas(crop: HTMLCanvasElement): HTMLCanvasElement {
  const srcW = Math.max(1, crop.width);
  const srcH = Math.max(1, crop.height);
  const targetWidth = Math.max(960, Math.min(1600, srcW));
  const scale = targetWidth / srcW;
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const padding = 20;

  const out = document.createElement("canvas");
  out.width = drawW + padding * 2;
  out.height = drawH + padding * 2;
  const ctx = out.getContext("2d");
  if (!ctx) return out;

  ctx.fillStyle = "#f5f2ec";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    crop,
    0,
    0,
    srcW,
    srcH,
    padding,
    padding,
    drawW,
    drawH,
  );
  return out;
}

function sortPaddleItems(items: PaddleOCRItem[]): PaddleOCRItem[] {
  const centerY = (item: PaddleOCRItem) => {
    if (!item.poly.length) return 0;
    return (
      item.poly.reduce((sum, point) => sum + (point[1] ?? 0), 0) /
      item.poly.length
    );
  };
  const minX = (item: PaddleOCRItem) => {
    if (!item.poly.length) return 0;
    return Math.min(...item.poly.map((point) => point[0] ?? 0));
  };
  return [...items].sort((a, b) => {
    const rowDiff = Math.round(centerY(a) / 12) - Math.round(centerY(b) / 12);
    return rowDiff !== 0 ? rowDiff : minX(a) - minX(b);
  });
}

async function runPaddleRecognition(
  cropCanvas: HTMLCanvasElement,
  onProgress?: ProgressListener,
): Promise<OcrResult> {
  const prepared = preparePaddleCanvas(cropCanvas);
  onProgress?.({
    stage: paddleReady ? "init" : "model",
    progress: 0,
    label: paddleReady ? "Preparando lectura…" : "Cargando PaddleOCR…",
    detail: paddleReady
      ? undefined
      : `PaddleOCR ${PADDLE_MODEL_LABEL} + OpenCV/ONNX (~30 MB la primera vez).`,
  });

  try {
    await ensurePaddleLoading();
    const client = getPaddleClient();

    onProgress?.({
      stage: "recognize",
      progress: 0,
      label: "Leyendo número de orden…",
    });

    const bitmap = await createImageBitmap(prepared);
    let results: PaddleOCRResult[];
    try {
      results = await client.predict(bitmap, {
        textDetLimitSideLen: 960,
        textDetLimitType: "max",
        textDetMaxSideLimit: 1600,
        textDetThresh: 0.3,
        textDetBoxThresh: 0.6,
        textDetUnclipRatio: 1.5,
        textRecScoreThresh: 0,
      });
    } catch (error) {
      try {
        bitmap.close();
      } catch {
        // Ignore close errors.
      }
      throw error;
    }

    const items = sortPaddleItems(results[0]?.items ?? []);
    const rawText = items
      .map((item) => item.text.trim())
      .filter(Boolean)
      .join(" ");
    const orderNumber = extractOrderNumberFromText(rawText);
    const bestScore = items.reduce(
      (max, item) => Math.max(max, Number(item.score) || 0),
      0,
    );
    return {
      orderNumber,
      rawText,
      confidence: orderNumber && bestScore > 0 ? Math.round(bestScore * 100) : 0,
    };
  } catch (error) {
    resetPaddleClient();
    throw error;
  }
}

/**
 * Recognizes the order number from the cropped «N° Orden» box (label +
 * number) using PaddleOCR. Calls are serialized.
 */
export function recognizeOrderNumber(
  cropCanvas: HTMLCanvasElement,
  onProgress?: ProgressListener,
): Promise<OcrResult> {
  const run = queue.then(() => runPaddleRecognition(cropCanvas, onProgress));
  queue = run.catch(() => {});
  return run;
}
