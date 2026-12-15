import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ScanSearch,
  SwitchCamera,
  X,
  Zap,
  ZapOff,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  blobToFile,
  canvasToJpegBlob,
  captureVideoFrame,
  cropCanvasNormalized,
  decodeImageFile,
  expandNormalizedRect,
  fitContain,
  normalizedCropFromCoverVideo,
  normalizedCropFromStage,
  type AlignTransform,
  type NormalizedRect,
  type Rect,
} from "../lib/camera";
import {
  DOCUMENT_ASPECT,
  ORDER_BOX_POINTER_PERCENT,
} from "../lib/guide";
import {
  isOcrReady,
  recognizeOrderNumber,
  warmupOcr,
  type OcrProgress,
  type OcrResult,
} from "../lib/ocr";

export interface CameraCaptureResult {
  file: File;
  fileName: string;
  numeroOrden: string;
  confidence: number;
  elapsedMs: number;
}

function formatElapsed(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = (seconds - minutes * 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${remainder} min`;
}

interface CameraCaptureProps {
  onClose: () => void;
  onUse: (result: CameraCaptureResult) => void;
  /**
   * When provided, skips the live camera and opens the alignment screen with
   * this image (used for gallery photos, or as the native-camera fallback).
   */
  alignImage?: File;
}

type Phase = "capture" | "align" | "processing" | "result";
type CamState = "starting" | "live" | "error";
type FacingMode = "environment" | "user";

interface AlignView {
  zoom: number;
  panX: number;
  panY: number;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

function toRect(rect: DOMRect): Rect {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

function errorMessageForCameraError(error: unknown): string {
  const name =
    typeof error === "object" && error && "name" in error
      ? String((error as { name: unknown }).name)
      : "";

  if (
    name === "NotAllowedError" ||
    name === "PermissionDeniedError" ||
    name === "SecurityError"
  ) {
    return "Permiso de cámara denegado. Actívalo en los ajustes del navegador o usa la cámara del dispositivo.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No se encontró una cámara en este dispositivo.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "La cámara está siendo usada por otra aplicación.";
  }
  if (name === "OverconstrainedError") {
    return "La cámara no soporta la configuración solicitada.";
  }
  return "No se pudo iniciar la cámara. Puedes usar la cámara del dispositivo.";
}

function GuideOverlay({
  pointerRef,
  hint = "Incluye el recuadro completo: «N° Orden» y el número a su derecha",
}: {
  pointerRef: React.RefObject<HTMLDivElement | null>;
  hint?: string;
}) {
  return (
    <div className="camera-guide" aria-hidden="true">
      <div
        className="doc-guide-frame"
        style={{ aspectRatio: `${DOCUMENT_ASPECT} / 1` }}
      >
        <span className="guide-corner guide-corner-tl" />
        <span className="guide-corner guide-corner-tr" />
        <span className="guide-corner guide-corner-bl" />
        <span className="guide-corner guide-corner-br" />
        <div
          className="doc-guide-pointer"
          ref={pointerRef}
          style={{
            left: `${ORDER_BOX_POINTER_PERCENT.left}%`,
            top: `${ORDER_BOX_POINTER_PERCENT.top}%`,
            width: `${ORDER_BOX_POINTER_PERCENT.width}%`,
            height: `${ORDER_BOX_POINTER_PERCENT.height}%`,
          }}
        >
          <span className="doc-guide-pointer-tag">N° Orden + número</span>
        </div>
      </div>
      <div className="camera-guide-label">
        <ScanLine size={15} />
        <span>Encuadra la orden completa</span>
      </div>
      <div className="camera-guide-hint">{hint}</div>
    </div>
  );
}

export function CameraCapture({
  onClose,
  onUse,
  alignImage,
}: CameraCaptureProps) {
  const [phase, setPhase] = useState<Phase>(alignImage ? "align" : "capture");
  const [camState, setCamState] = useState<CamState>(
    alignImage ? "error" : "starting",
  );
  const [camError, setCamError] = useState("");
  const [facing, setFacing] = useState<FacingMode>("environment");
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameSize, setFrameSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const [cropPreviewUrl, setCropPreviewUrl] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<OcrResult | null>(null);
  const [ocrError, setOcrError] = useState("");
  const [orderInput, setOrderInput] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [finalElapsedMs, setFinalElapsedMs] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [progress, setProgress] = useState<OcrProgress>({
    stage: "init",
    progress: 0,
    label: "Preparando modelo de visión…",
  });

  const [alignLoading, setAlignLoading] = useState(false);
  const [decodeError, setDecodeError] = useState("");
  const [alignWarning, setAlignWarning] = useState("");
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<AlignView>({ zoom: 1, panX: 0, panY: 0 });
  const viewRef = useRef<AlignView>(view);
  const [capturing, setCapturing] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const captureStageRef = useRef<HTMLDivElement>(null);
  const alignStageRef = useRef<HTMLDivElement>(null);
  const orderBoxRef = useRef<HTMLDivElement>(null);
  const deviceInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestRef = useRef(0);
  const fullCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameBlobRef = useRef<Blob | null>(null);
  const frameUrlRef = useRef<string | null>(null);
  const aliveRef = useRef(true);
  const captureBusyRef = useRef(false);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(
    new Map(),
  );
  const dragRef = useRef<{
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    pinch?: {
      startDist: number;
      startZoom: number;
      anchorX: number;
      anchorY: number;
    };
  } | null>(null);

  const updateView = useCallback((next: AlignView) => {
    viewRef.current = next;
    setView(next);
  }, []);

  const releaseStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    streamRef.current = null;
    const video = videoRef.current;
    if (video) video.srcObject = null;
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const stopStream = useCallback(() => {
    cameraRequestRef.current++;
    releaseStream();
  }, [releaseStream]);

  const startCamera = useCallback(
    async (mode: FacingMode) => {
      releaseStream();
      const requestId = ++cameraRequestRef.current;
      setCamState("starting");
      setCamError("");
      setHasMultipleCameras(false);

      if (!navigator.mediaDevices?.getUserMedia) {
        setCamState("error");
        setCamError(
          "La cámara en vivo no está disponible en este navegador o requiere HTTPS. Usa la cámara del dispositivo.",
        );
        return;
      }

      let stream: MediaStream;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });
        } catch (error) {
          const name =
            typeof error === "object" && error && "name" in error
              ? String((error as { name: unknown }).name)
              : "";
          if (
            name === "OverconstrainedError" ||
            name === "ConstraintNotSatisfiedError" ||
            name === "NotFoundError"
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: true,
            });
          } else {
            throw error;
          }
        }
      } catch (error) {
        if (!aliveRef.current || requestId !== cameraRequestRef.current) {
          return;
        }
        setCamState("error");
        setCamError(errorMessageForCameraError(error));
        return;
      }

      if (
        !aliveRef.current ||
        requestId !== cameraRequestRef.current ||
        phase !== "capture"
      ) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        releaseStream();
        return;
      }
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // iOS sometimes rejects play() until metadata is available; the
        // `autoPlay`/`playsInline` attributes usually take over.
      }
      if (!aliveRef.current || requestId !== cameraRequestRef.current) {
        return;
      }

      try {
        const track = stream.getVideoTracks()[0];
        const capabilities = track?.getCapabilities?.() as
          | (MediaTrackCapabilities & { torch?: boolean })
          | undefined;
        setTorchSupported(Boolean(capabilities?.torch));

        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const cameras = devices.filter((d) => d.kind === "videoinput");
          setHasMultipleCameras(cameras.length > 1);
        }
      } catch {
        // Capabilities/enumeration are best-effort.
      }

      if (aliveRef.current && requestId === cameraRequestRef.current) {
        setCamState("live");
      }
    },
    [phase, releaseStream],
  );

  const installFrame = useCallback(
    (canvas: HTMLCanvasElement, blob: Blob, url: string) => {
      if (frameUrlRef.current && frameUrlRef.current !== url) {
        URL.revokeObjectURL(frameUrlRef.current);
      }
      fullCanvasRef.current = canvas;
      frameBlobRef.current = blob;
      frameUrlRef.current = url;
      setFrameUrl(url);
      setFrameSize({ width: canvas.width, height: canvas.height });
      updateView({ zoom: 1, panX: 0, panY: 0 });
      setAlignWarning("");
    },
    [updateView],
  );

  const clearFrame = useCallback(() => {
    if (frameUrlRef.current) {
      URL.revokeObjectURL(frameUrlRef.current);
    }
    frameUrlRef.current = null;
    frameBlobRef.current = null;
    fullCanvasRef.current = null;
    setFrameUrl(null);
    setFrameSize(null);
    setCropPreviewUrl(null);
    setOcrResult(null);
    setOcrError("");
    setOrderInput("");
    setDecodeError("");
    setElapsedMs(0);
    setFinalElapsedMs(null);
    updateView({ zoom: 1, panX: 0, panY: 0 });
  }, [updateView]);

  const loadFrameFromFile = useCallback(
    async (file: File) => {
      setPhase("align");
      setAlignLoading(true);
      setDecodeError("");
      try {
        const { canvas, frameUrl: url, blob } = await decodeImageFile(file);
        if (!aliveRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        installFrame(canvas, blob, url);
      } catch {
        if (!aliveRef.current) return;
        setDecodeError(
          "No se pudo leer la imagen. Intenta con otra foto o vuelve a tomarla.",
        );
      } finally {
        if (aliveRef.current) setAlignLoading(false);
      }
    },
    [installFrame],
  );

  // Lifecycle: lock body scroll, clean up streams/URLs, warm the vision model.
  useEffect(() => {
    aliveRef.current = true;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    warmupOcr();

    return () => {
      aliveRef.current = false;
      cameraRequestRef.current++;
      for (const track of streamRef.current?.getTracks() ?? []) track.stop();
      streamRef.current = null;
      if (frameUrlRef.current) URL.revokeObjectURL(frameUrlRef.current);
      frameUrlRef.current = null;
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // If opened with an existing image (gallery / native camera), decode it.
  useEffect(() => {
    if (!alignImage) return;
    void loadFrameFromFile(alignImage);
  }, [alignImage, loadFrameFromFile]);

  // Start/stop the live camera when entering/leaving the capture phase.
  useEffect(() => {
    if (alignImage) return;
    if (phase !== "capture") return;
    void startCamera(facing);
    return () => {
      stopStream();
    };
    // `facing` is intentionally read only when (re)entering capture; the flip
    // button calls startCamera directly with the new mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, alignImage, startCamera]);

  // Track the alignment stage size for coordinate mapping.
  useLayoutEffect(() => {
    if (phase !== "align") return;
    const el = alignStageRef.current;
    if (!el) return;
    const measure = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [phase, frameUrl, alignLoading]);

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const runOcr = useCallback(
    async (crop: HTMLCanvasElement) => {
      try {
        setCropPreviewUrl(crop.toDataURL("image/jpeg", 0.86));
      } catch {
        setCropPreviewUrl(null);
      }
      setOcrError("");
      setOcrResult(null);
      setOrderInput("");
      setProgress({
        stage: "init",
        progress: 0,
        label: isOcrReady()
          ? "Preparando lectura…"
          : "Preparando modelo de visión…",
      });

      stopTimer();
      const startedAt = performance.now();
      setElapsedMs(0);
      setFinalElapsedMs(null);
      timerRef.current = setInterval(() => {
        if (aliveRef.current) {
          setElapsedMs(performance.now() - startedAt);
        }
      }, 100);
      setPhase("processing");

      try {
        const result = await recognizeOrderNumber(crop, (next) => {
          if (aliveRef.current) setProgress(next);
        });
        if (!aliveRef.current) return;
        setOcrResult(result);
        setOrderInput(result.orderNumber);
        if (!result.orderNumber) {
          setOcrError(
            "No se detectó el número automáticamente. Escríbelo o ajusta el recorte.",
          );
        }
      } catch (error) {
        if (!aliveRef.current) return;
        setOcrResult(null);
        setOcrError(
          error instanceof Error && error.message
            ? `No se pudo usar el modelo de visión (${error.message}). Escribe el número manualmente.`
            : "No se pudo leer automáticamente. Escribe el número manualmente.",
        );
      } finally {
        stopTimer();
        const total = performance.now() - startedAt;
        if (aliveRef.current) {
          setElapsedMs(total);
          setFinalElapsedMs(total);
          setPhase("result");
        }
      }
    },
    [stopTimer],
  );

  const handleShutter = useCallback(async () => {
    if (camState !== "live" || captureBusyRef.current) return;
    const video = videoRef.current;
    const guideEl = orderBoxRef.current;
    const stageEl = captureStageRef.current;
    if (!video || !guideEl || !stageEl) return;

    captureBusyRef.current = true;
    setCapturing(true);
    try {
      const canvas = captureVideoFrame(video);
      const guide = toRect(guideEl.getBoundingClientRect());
      const container = toRect(stageEl.getBoundingClientRect());
      const cropRect = normalizedCropFromCoverVideo(
        guide,
        container,
        video.videoWidth,
        video.videoHeight,
      );

      // Freeze the camera immediately; we have the frame we need.
      stopStream();

      const blob = await canvasToJpegBlob(canvas);
      if (!aliveRef.current) return;
      const url = URL.createObjectURL(blob);
      installFrame(canvas, blob, url);

      let crop: HTMLCanvasElement;
      if (cropRect) {
        crop = cropCanvasNormalized(canvas, expandNormalizedRect(cropRect));
      } else {
        // Pointer fell outside the video content for some reason; fall back to
        // a generous top-right region where the N° Orden box usually sits.
        crop = cropCanvasNormalized(canvas, {
          x: 0.36,
          y: 0.06,
          w: 0.34,
          h: 0.12,
        });
      }
      await runOcr(crop);
    } catch {
      if (aliveRef.current) {
        setCamState("error");
        setCamError(
          "No se pudo capturar la foto. Intenta de nuevo o usa la cámara del dispositivo.",
        );
      }
    } finally {
      captureBusyRef.current = false;
      if (aliveRef.current) setCapturing(false);
    }
  }, [camState, installFrame, runOcr, stopStream]);

  const handleAlignConfirm = useCallback(async () => {
    const full = fullCanvasRef.current;
    const stageEl = alignStageRef.current;
    const guideEl = orderBoxRef.current;
    if (!full || !stageEl || !guideEl || !frameSize) return;

    const guide = toRect(guideEl.getBoundingClientRect());
    const container = toRect(stageEl.getBoundingClientRect());
    const fit = fitContain(
      container.width,
      container.height,
      frameSize.width,
      frameSize.height,
    );
    const transform: AlignTransform = {
      imageWidth: frameSize.width,
      imageHeight: frameSize.height,
      baseWidth: fit.baseWidth,
      baseHeight: fit.baseHeight,
      tx: view.panX,
      ty: view.panY,
      zoom: view.zoom,
    };
    const { rect, inside } = normalizedCropFromStage(
      guide,
      container,
      transform,
    );
    if (!rect || !inside) {
      setAlignWarning(
        "Mueve o amplía la foto hasta que la marca «N° Orden + número» quede dentro de la imagen.",
      );
      return;
    }
    setAlignWarning("");
    const crop = cropCanvasNormalized(full, expandNormalizedRect(rect));
    await runOcr(crop);
  }, [frameSize, runOcr, view]);

  const handleFlipCamera = useCallback(() => {
    const next: FacingMode = facing === "environment" ? "user" : "environment";
    setFacing(next);
    void startCamera(next);
  }, [facing, startCamera]);

  const handleToggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [
          { torch: next } as unknown as MediaTrackConstraintSet,
        ],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  }, [torchOn]);

  const handleFilePicked = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      stopStream();
      void loadFrameFromFile(file);
    },
    [loadFrameFromFile, stopStream],
  );

  const handleUsePhoto = useCallback(async () => {
    const blob = frameBlobRef.current;
    if (!blob) return;
    const file = await blobToFile(blob, `orden-${Date.now()}.jpg`);
    onUse({
      file,
      fileName: file.name,
      numeroOrden: orderInput.trim(),
      confidence: ocrResult?.confidence ?? 0,
      elapsedMs: finalElapsedMs ?? elapsedMs,
    });
  }, [elapsedMs, finalElapsedMs, ocrResult, onUse, orderInput]);

  const handleRetakeOrCancel = useCallback(() => {
    if (alignImage) {
      onClose();
      return;
    }
    clearFrame();
    setAlignWarning("");
    setCropPreviewUrl(null);
    setOcrResult(null);
    setOrderInput("");
    setOcrError("");
    setPhase("capture");
  }, [alignImage, clearFrame, onClose]);

  const handleAdjustCrop = useCallback(() => {
    setAlignWarning("");
    setPhase("align");
  }, []);

  const handleAlignBack = useCallback(() => {
    // If we already have a previous reading result, return to it; otherwise close.
    if (ocrResult || ocrError) {
      setPhase("result");
    } else if (alignImage) {
      onClose();
    } else {
      setPhase("result");
    }
  }, [alignImage, ocrError, ocrResult, onClose]);

  // ── Alignment gestures ────────────────────────────────────────────────
  const localPoint = useCallback((clientX: number, clientY: number) => {
    const rect = alignStageRef.current?.getBoundingClientRect();
    return {
      x: clientX - (rect?.left ?? 0),
      y: clientY - (rect?.top ?? 0),
    };
  }, []);

  const beginGesture = useCallback(() => {
    const stageEl = alignStageRef.current;
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const pts = Array.from(pointersRef.current.values());
    const current = viewRef.current;
    if (pts.length === 1) {
      const p = pts[0]!;
      dragRef.current = {
        startX: p.x,
        startY: p.y,
        startPanX: current.panX,
        startPanY: current.panY,
      };
    } else if (pts.length >= 2) {
      const a = pts[0]!;
      const b = pts[1]!;
      const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      dragRef.current = {
        startX: midX,
        startY: midY,
        startPanX: current.panX,
        startPanY: current.panY,
        pinch: {
          startDist: dist,
          startZoom: current.zoom,
          anchorX: (midX - cx - current.panX) / current.zoom,
          anchorY: (midY - cy - current.panY) / current.zoom,
        },
      };
    } else {
      dragRef.current = null;
    }
  }, []);

  const handleStagePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (phase !== "align") return;
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      pointersRef.current.set(
        event.pointerId,
        localPoint(event.clientX, event.clientY),
      );
      beginGesture();
    },
    [beginGesture, localPoint, phase],
  );

  const handleStagePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(event.pointerId)) return;
      event.preventDefault();
      const p = localPoint(event.clientX, event.clientY);
      pointersRef.current.set(event.pointerId, p);
      const gesture = dragRef.current;
      const stageEl = alignStageRef.current;
      if (!gesture || !stageEl) return;

      const pts = Array.from(pointersRef.current.values());
      const current = viewRef.current;

      if (pts.length >= 2 && gesture.pinch) {
        const a = pts[0]!;
        const b = pts[1]!;
        const rect = stageEl.getBoundingClientRect();
        const cx = rect.width / 2;
        const cy = rect.height / 2;
        const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const zoom = Math.max(
          MIN_ZOOM,
          Math.min(
            MAX_ZOOM,
            gesture.pinch.startZoom * (dist / gesture.pinch.startDist),
          ),
        );
        updateView({
          zoom,
          panX: midX - cx - gesture.pinch.anchorX * zoom,
          panY: midY - cy - gesture.pinch.anchorY * zoom,
        });
      } else if (pts.length === 1) {
        updateView({
          ...current,
          panX: gesture.startPanX + (p.x - gesture.startX),
          panY: gesture.startPanY + (p.y - gesture.startY),
        });
      }
    },
    [localPoint, updateView],
  );

  const handleStagePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      pointersRef.current.delete(event.pointerId);
      beginGesture();
    },
    [beginGesture],
  );

  const zoomBy = useCallback(
    (delta: number) => {
      const current = viewRef.current;
      const zoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, Math.round((current.zoom + delta) * 100) / 100),
      );
      const ratio = zoom / current.zoom;
      setAlignWarning("");
      updateView({
        zoom,
        panX: current.panX * ratio,
        panY: current.panY * ratio,
      });
    },
    [updateView],
  );

  const resetAlign = useCallback(() => {
    setAlignWarning("");
    updateView({ zoom: 1, panX: 0, panY: 0 });
  }, [updateView]);

  const handleWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      event.preventDefault();
      zoomBy(event.deltaY < 0 ? 0.25 : -0.25);
    },
    [zoomBy],
  );

  // ── Rendering ─────────────────────────────────────────────────────────

  const fit =
    frameSize && stageSize.width > 0 && stageSize.height > 0
      ? fitContain(
          stageSize.width,
          stageSize.height,
          frameSize.width,
          frameSize.height,
        )
      : { baseWidth: 0, baseHeight: 0, scale: 1 };

  const progressPercent = Math.max(
    0,
    Math.min(100, Math.round(progress.progress * 100)),
  );

  const renderCapture = () => (
    <div
      className={`camera-stage ${camState === "error" ? "is-error" : ""}`}
      ref={captureStageRef}
    >
      <video
        ref={videoRef}
        className={`camera-video ${camState === "starting" ? "is-starting" : ""}`}
        playsInline
        muted
        autoPlay
      />

      {camState !== "error" && <GuideOverlay pointerRef={orderBoxRef} />}

      {camState === "starting" && (
        <div className="camera-starting">
          <Loader2 size={28} className="animate-spin" />
          <p>Iniciando cámara…</p>
          <span>Permite el acceso a la cámara si tu navegador lo solicita.</span>
        </div>
      )}

      {camState === "error" && (
        <div className="camera-error-panel">
          <div className="camera-error-icon">
            <AlertTriangle size={26} />
          </div>
          <h2>Cámara no disponible</h2>
          <p>{camError}</p>
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => deviceInputRef.current?.click()}
          >
            <Camera size={18} />
            Abrir cámara del dispositivo
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-block"
            onClick={() => galleryInputRef.current?.click()}
          >
            <ImageIcon size={18} />
            Elegir de galería
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() => void startCamera(facing)}
          >
            <RefreshCw size={16} />
            Reintentar cámara en vivo
          </button>
          <p className="camera-error-note">
            Compatible con Android (Chrome) e iPhone (Safari). Si estás en
            iPhone, también funciona la app Cámara del sistema.
          </p>
        </div>
      )}

      <div className="camera-topbar">
        <button
          type="button"
          className="camera-round-btn"
          onClick={onClose}
          aria-label="Cerrar cámara"
        >
          <X size={22} />
        </button>
        <span className="camera-topbar-title">Escanear orden</span>
        <div className="camera-topbar-right">
          {camState === "live" && torchSupported && (
            <button
              type="button"
              className={`camera-round-btn ${torchOn ? "is-active" : ""}`}
              onClick={() => void handleToggleTorch()}
              aria-label={torchOn ? "Apagar linterna" : "Encender linterna"}
            >
              {torchOn ? <Zap size={20} /> : <ZapOff size={20} />}
            </button>
          )}
        </div>
      </div>

      {camState !== "error" && (
        <div className="camera-bottombar">
          <div className="camera-side-slot">
            {hasMultipleCameras && camState === "live" && (
              <button
                type="button"
                className="camera-round-btn camera-side-btn"
                onClick={handleFlipCamera}
                aria-label="Cambiar cámara"
              >
                <SwitchCamera size={21} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="camera-shutter"
            onClick={() => void handleShutter()}
            disabled={camState !== "live" || capturing}
            aria-label="Capturar foto"
          >
            <span className="camera-shutter-inner" />
          </button>

          <div className="camera-side-slot">
            <button
              type="button"
              className="camera-round-btn camera-side-btn"
              onClick={() => galleryInputRef.current?.click()}
              aria-label="Elegir de galería"
            >
              <ImageIcon size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const renderAlign = () => (
    <div className="camera-panel">
      <div className="camera-panel-top">
        <button
          type="button"
          className="camera-round-btn"
          onClick={handleAlignBack}
          aria-label="Volver"
        >
          <ArrowLeft size={20} />
        </button>
        <span className="camera-panel-title">Alinear orden</span>
        <span className="camera-topbar-right" />
      </div>

      <div className="align-stage-wrap">
        {alignLoading && (
          <div className="align-loading">
            <Loader2 size={26} className="animate-spin" />
            <p>Preparando imagen…</p>
          </div>
        )}

        {!alignLoading && decodeError && (
          <div className="camera-error-panel">
            <div className="camera-error-icon">
              <AlertTriangle size={26} />
            </div>
            <h2>No se pudo abrir la foto</h2>
            <p>{decodeError}</p>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => galleryInputRef.current?.click()}
            >
              <ImageIcon size={18} />
              Elegir otra foto
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={() => deviceInputRef.current?.click()}
            >
              <Camera size={18} />
              Tomar foto con el dispositivo
            </button>
          </div>
        )}

        {!alignLoading && !decodeError && frameUrl && (
          <div
            className="align-stage"
            ref={alignStageRef}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onWheel={handleWheel}
          >
            <img
              src={frameUrl}
              alt="Foto de la orden"
              className="align-image"
              draggable={false}
              style={{
                width: fit.baseWidth,
                height: fit.baseHeight,
                left: "50%",
                top: "50%",
                transform: `translate(-50%, -50%) translate(${view.panX}px, ${view.panY}px) scale(${view.zoom})`,
              }}
            />
            <GuideOverlay
              pointerRef={orderBoxRef}
              hint="Ajusta la foto: la orden completa en el marco y «N° Orden» + número en la marca dorada"
            />
          </div>
        )}
      </div>

      {!alignLoading && !decodeError && frameUrl && (
        <div className="align-controls">
          {alignWarning && <p className="align-warning">{alignWarning}</p>}
          <div className="align-toolbar">
            <button
              type="button"
              className="align-tool-btn"
              onClick={() => zoomBy(-0.5)}
              aria-label="Alejar"
              disabled={view.zoom <= MIN_ZOOM}
            >
              <ZoomOut size={19} />
            </button>
            <button
              type="button"
              className="align-tool-btn"
              onClick={resetAlign}
              aria-label="Restablecer posición"
            >
              <RotateCcw size={17} />
            </button>
            <span className="align-zoom-label">
              {Math.round(view.zoom * 100)}%
            </span>
            <button
              type="button"
              className="align-tool-btn"
              onClick={() => zoomBy(0.5)}
              aria-label="Acercar"
              disabled={view.zoom >= MAX_ZOOM}
            >
              <ZoomIn size={19} />
            </button>
            <button
              type="button"
              className="align-retake-btn"
              onClick={() => deviceInputRef.current?.click()}
            >
              <Camera size={16} />
              Otra foto
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => void handleAlignConfirm()}
          >
            <ScanLine size={18} />
            Leer número de orden
          </button>
        </div>
      )}
    </div>
  );

  const renderProcessing = () => (
    <div className="camera-panel processing-panel">
      <div className="camera-panel-top">
        <button
          type="button"
          className="camera-round-btn"
          onClick={onClose}
          aria-label="Cancelar"
        >
          <X size={20} />
        </button>
        <span className="camera-panel-title">Leyendo orden</span>
        <span className="camera-topbar-right" />
      </div>

      <div className="processing-body">
        <div className="processing-preview-wrap">
          {cropPreviewUrl && (
            <img
              src={cropPreviewUrl}
              alt="Recorte del N° Orden"
              className="processing-preview"
            />
          )}
          <div className="processing-scanline" />
        </div>

        <div className="processing-status">
          <Loader2 size={24} className="animate-spin" />
          <p className="processing-label">{progress.label}</p>
          <div className="processing-timer" aria-label="Tiempo transcurrido">
            <Clock size={16} />
            <span>{formatElapsed(elapsedMs)}</span>
          </div>
          <div className="progress-track">
            <div
              className={`progress-fill ${
                progressPercent === 0 ? "is-indeterminate" : ""
              }`}
              style={{
                width:
                  progressPercent === 0 ? "35%" : `${progressPercent}%`,
              }}
            />
          </div>
          <p className="processing-note">
            {!isOcrReady() || progress.stage !== "recognize"
              ? progress.detail
                ? `${progress.detail} · Se guarda en tu dispositivo para no descargarlo de nuevo.`
                : "PaddleOCR se ejecuta en tu dispositivo. La primera vez se descarga y queda guardado para futuras lecturas."
              : "Procesando en tu dispositivo…"}
          </p>
        </div>
      </div>
    </div>
  );

  const renderResult = () => {
    const detected = Boolean(orderInput.trim());
    return (
      <div className="camera-panel result-panel">
        <div className="camera-panel-top">
          <button
            type="button"
            className="camera-round-btn"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={20} />
          </button>
          <span className="camera-panel-title">N° de Orden</span>
          <span className="camera-topbar-right" />
        </div>

        <div className="result-scroll">
          <div className="result-preview-box">
            {cropPreviewUrl ? (
              <img
                src={cropPreviewUrl}
                alt="Recorte del N° Orden"
                className="result-preview-img"
              />
            ) : (
              <div className="result-preview-empty">
                <ScanLine size={24} />
                <span>Sin vista previa</span>
              </div>
            )}
          </div>

          <div className="result-metrics">
            <span className="result-chip">
              <Clock size={13} />
              {formatElapsed(finalElapsedMs ?? elapsedMs)}
            </span>
            <span className="result-chip is-paddle">
              PaddleOCR · PP-OCRv6
            </span>
          </div>

          <div className={`result-status ${detected ? "is-ok" : "is-warn"}`}>
            {detected ? (
              <CheckCircle2 size={15} />
            ) : (
              <AlertTriangle size={15} />
            )}
            <span>
              {detected
                ? ocrResult?.confidence
                  ? `Número detectado · ${Math.round(ocrResult.confidence)}% de confianza`
                  : "Número detectado"
                : "No se detectó el número"}
            </span>
          </div>

          {ocrError && <p className="result-error">{ocrError}</p>}

          <label className="result-field-label" htmlFor="camera-order-input">
            N° Orden
          </label>
          <input
            id="camera-order-input"
            className="result-input"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="Ej. 872128"
            value={orderInput}
            onChange={(event) =>
              setOrderInput(
                event.target.value.replace(/[^\d]/g, "").slice(0, 12),
              )
            }
          />
          <p className="result-help">
            {detected
              ? "Revisa que coincida con el recuadro. Puedes corregirlo antes de usar la foto."
              : "Puedes escribirlo manualmente o ajustar el recorte para intentar de nuevo."}
          </p>

          <button
            type="button"
            className="btn btn-primary btn-block result-use-btn"
            onClick={() => void handleUsePhoto()}
          >
            <Check size={19} />
            Usar foto
          </button>

          <div className="result-secondary-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleAdjustCrop}
            >
              <ScanSearch size={17} />
              Ajustar recorte
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleRetakeOrCancel}
            >
              {alignImage ? (
                <>
                  <X size={17} />
                  Cancelar
                </>
              ) : (
                <>
                  <RefreshCw size={17} />
                  Repetir
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return createPortal(
    <div
      className="camera-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Escanear orden"
    >
      {phase === "capture" && renderCapture()}
      {phase === "align" && renderAlign()}
      {phase === "processing" && renderProcessing()}
      {phase === "result" && renderResult()}

      <input
        ref={deviceInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: "none" }}
        onChange={handleFilePicked}
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={handleFilePicked}
      />
    </div>,
    document.body,
  );
}
