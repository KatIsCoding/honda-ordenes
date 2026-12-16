/** Maximum long-edge size of uploaded photos. Keeps uploads fast on mobile
 * while keeping the rest of the order form readable for later processing. */
export const MAX_PHOTO_DIMENSION = 2560;

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface AlignTransform {
  /** Natural size of the source image */
  imageWidth: number;
  imageHeight: number;
  /** Contain-fitted base size in CSS pixels */
  baseWidth: number;
  baseHeight: number;
  /** Pan offset in CSS pixels relative to centered */
  tx: number;
  ty: number;
  /** Zoom multiplier (>= 1) applied around the center */
  zoom: number;
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * Gives the model crop a margin around the pointer frame so digits/borders
 * that touch the box are not clipped and sit inside a quiet paper margin.
 */
export function expandNormalizedRect(
  rect: NormalizedRect,
  marginX = 0.08,
  marginY = 0.12,
): NormalizedRect {
  const x1 = clamp01(rect.x - rect.w * marginX);
  const y1 = clamp01(rect.y - rect.h * marginY);
  const x2 = clamp01(rect.x + rect.w + rect.w * marginX);
  const y2 = clamp01(rect.y + rect.h + rect.h * marginY);
  return {
    x: x1,
    y: y1,
    w: Math.max(0, x2 - x1),
    h: Math.max(0, y2 - y1),
  };
}

/**
 * Maps the on-screen guide rectangle to normalized (0..1) image coordinates
 * for a video rendered with `object-fit: cover`.
 */
export function normalizedCropFromCoverVideo(
  guide: Rect,
  container: Rect,
  videoWidth: number,
  videoHeight: number,
): NormalizedRect | null {
  if (videoWidth <= 0 || videoHeight <= 0) return null;
  if (container.width <= 0 || container.height <= 0) return null;

  const scale = Math.max(
    container.width / videoWidth,
    container.height / videoHeight,
  );
  const displayWidth = videoWidth * scale;
  const displayHeight = videoHeight * scale;
  const offsetX = (container.width - displayWidth) / 2;
  const offsetY = (container.height - displayHeight) / 2;

  const gx = guide.left - container.left;
  const gy = guide.top - container.top;

  const x1 = clamp01((gx - offsetX) / displayWidth);
  const y1 = clamp01((gy - offsetY) / displayHeight);
  const x2 = clamp01((gx + guide.width - offsetX) / displayWidth);
  const y2 = clamp01((gy + guide.height - offsetY) / displayHeight);

  const w = x2 - x1;
  const h = y2 - y1;
  if (w <= 0.01 || h <= 0.005) return null;
  return { x: x1, y: y1, w, h };
}

export interface StageCropResult {
  rect: NormalizedRect | null;
  /** Whether the whole guide lies inside the rendered image. */
  inside: boolean;
}

/**
 * Maps the on-screen guide rectangle to normalized image coordinates for an
 * image rendered with our pan/zoom transform in the alignment step.
 */
export function normalizedCropFromStage(
  guide: Rect,
  container: Rect,
  transform: AlignTransform,
): StageCropResult {
  const { imageWidth, imageHeight, baseWidth, baseHeight, tx, ty, zoom } =
    transform;
  if (imageWidth <= 0 || imageHeight <= 0 || baseWidth <= 0 || baseHeight <= 0) {
    return { rect: null, inside: false };
  }

  const drawnWidth = baseWidth * zoom;
  const drawnHeight = baseHeight * zoom;
  const imageLeft = (container.width - drawnWidth) / 2 + tx;
  const imageTop = (container.height - drawnHeight) / 2 + ty;

  const gx = guide.left - container.left;
  const gy = guide.top - container.top;

  const inside =
    gx >= imageLeft - 1 &&
    gy >= imageTop - 1 &&
    gx + guide.width <= imageLeft + drawnWidth + 1 &&
    gy + guide.height <= imageTop + drawnHeight + 1;

  const x1 = clamp01((gx - imageLeft) / drawnWidth);
  const y1 = clamp01((gy - imageTop) / drawnHeight);
  const x2 = clamp01((gx + guide.width - imageLeft) / drawnWidth);
  const y2 = clamp01((gy + guide.height - imageTop) / drawnHeight);

  const w = x2 - x1;
  const h = y2 - y1;
  if (w <= 0.01 || h <= 0.005) return { rect: null, inside };
  return { rect: { x: x1, y: y1, w, h }, inside };
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  type = "image/jpeg",
  quality = 0.88,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("No se pudo generar la imagen."));
      },
      type,
      quality,
    );
  });
}

export function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality = 0.88,
): Promise<Blob> {
  return canvasToBlob(canvas, "image/jpeg", quality);
}

/**
 * Draws a video frame into a canvas, downscaled to MAX_PHOTO_DIMENSION.
 * When `zoom` is greater than 1 (software fallback on devices without native
 * camera zoom), only the central 1/zoom portion is captured, matching the
 * zoomed preview.
 */
export function captureVideoFrame(
  video: HTMLVideoElement,
  zoom = 1,
): HTMLCanvasElement {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) {
    throw new Error("La cámara aún no está lista.");
  }

  const safeZoom = Number.isFinite(zoom) && zoom > 1 ? zoom : 1;
  const sourceWidth = vw / safeZoom;
  const sourceHeight = vh / safeZoom;
  const sourceX = (vw - sourceWidth) / 2;
  const sourceY = (vh - sourceHeight) / 2;

  const scale = Math.min(
    1,
    MAX_PHOTO_DIMENSION / Math.max(sourceWidth, sourceHeight),
  );
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo procesar la imagen.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    video,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    width,
    height,
  );
  return canvas;
}

export function cropCanvasNormalized(
  source: HTMLCanvasElement,
  rect: NormalizedRect,
): HTMLCanvasElement {
  const sx = Math.max(0, Math.floor(rect.x * source.width));
  const sy = Math.max(0, Math.floor(rect.y * source.height));
  const sw = Math.max(1, Math.round(rect.w * source.width));
  const sh = Math.max(1, Math.round(rect.h * source.height));
  const cw = Math.max(1, Math.min(sw, source.width - sx));
  const ch = Math.max(1, Math.min(sh, source.height - sy));

  const crop = document.createElement("canvas");
  crop.width = cw;
  crop.height = ch;
  const ctx = crop.getContext("2d");
  if (!ctx) throw new Error("No se pudo recortar la imagen.");
  ctx.drawImage(source, sx, sy, cw, ch, 0, 0, cw, ch);
  return crop;
}

export function loadImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar la imagen."));
    img.src = url;
  });
}

/**
 * Decodes an image file (respecting EXIF orientation in modern browsers) into
 * a downscaled canvas, returning the canvas and its object URL for display.
 */
export async function decodeImageFile(
  file: Blob,
): Promise<{ canvas: HTMLCanvasElement; frameUrl: string; blob: Blob }> {
  const sourceUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromUrl(sourceUrl);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) throw new Error("La imagen no es válida.");

    const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(iw, ih));
    const width = Math.max(1, Math.round(iw * scale));
    const height = Math.max(1, Math.round(ih * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo procesar la imagen.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToJpegBlob(canvas);
    const frameUrl = URL.createObjectURL(blob);
    return { canvas, frameUrl, blob };
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export function fitContain(
  containerWidth: number,
  containerHeight: number,
  imageWidth: number,
  imageHeight: number,
): { baseWidth: number; baseHeight: number; scale: number } {
  if (imageWidth <= 0 || imageHeight <= 0) {
    return { baseWidth: 0, baseHeight: 0, scale: 1 };
  }
  const scale = Math.min(
    containerWidth / imageWidth,
    containerHeight / imageHeight,
  );
  return {
    baseWidth: imageWidth * scale,
    baseHeight: imageHeight * scale,
    scale,
  };
}

export async function blobToFile(
  blob: Blob,
  fileName: string,
): Promise<File> {
  if (typeof File !== "undefined") {
    return new File([blob], fileName, { type: blob.type || "image/jpeg" });
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const fallback = new File([reader.result as ArrayBuffer], fileName, {
        type: blob.type || "image/jpeg",
      });
      resolve(fallback);
    };
    reader.onerror = () => reject(new Error("No se pudo crear el archivo."));
    reader.readAsArrayBuffer(blob);
  });
}
