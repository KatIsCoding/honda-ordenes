/**
 * Minimal main-thread transport client for the prebuilt PaddleOCR.js worker.
 *
 * We talk to `@paddleocr/paddleocr-js`'s bundled worker directly instead of
 * importing the package on the main thread, which would pull OpenCV.js
 * (~10 MB) into the app bundle for every scan mode.
 */

export interface PaddleOCRItem {
  poly: number[][];
  text: string;
  score: number;
}

export interface PaddleOCRResult {
  image: { width: number; height: number };
  items: PaddleOCRItem[];
  metrics: {
    detMs: number;
    recMs: number;
    totalMs: number;
    detectedBoxes: number;
    recognizedCount: number;
  };
  runtime: Record<string, unknown>;
}

interface WorkerSuccessResponse {
  kind: "worker-transport-response";
  status: "success";
  requestId: number;
  payload: unknown;
}

interface WorkerErrorResponse {
  kind: "worker-transport-response";
  status: "error";
  requestId: number;
  error?: { name?: string; message?: string; stack?: string };
}

type WorkerResponse = WorkerSuccessResponse | WorkerErrorResponse;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const REQUEST_KIND = "worker-transport-request";
const RESPONSE_KIND = "worker-transport-response";

export const PADDLE_MODEL_LABEL = "PP-OCRv6 tiny";
export const PaddleTextDetectionModel = "PP-OCRv6_tiny_det";
export const PaddleTextRecognitionModel = "PP-OCRv6_tiny_rec";

function buildPaddleInitPayload() {
  const det = {
    url: "/paddle/models/PP-OCRv6_tiny_det_onnx_infer.tar",
  };
  const rec = {
    url: "/paddle/models/PP-OCRv6_tiny_rec_onnx_infer.tar",
  };
  const runtimeDefaults = {
    text_det_limit_side_len: 960,
    text_det_limit_type: "max",
    text_det_max_side_limit: 1600,
    text_det_thresh: 0.3,
    text_det_box_thresh: 0.6,
    text_det_unclip_ratio: 1.5,
    text_rec_score_thresh: 0,
  };

  return {
    options: {
      pipelineConfig: {
        pipelineName: "OCR",
        raw: {
          pipeline_name: "OCR",
          text_type: "general",
          use_doc_preprocessor: false,
          use_textline_orientation: false,
          SubModules: {
            TextDetection: {
              module_name: "text_detection",
              model_name: PaddleTextDetectionModel,
              model_dir: null,
              limit_side_len: 960,
              limit_type: "max",
              max_side_limit: 1600,
              thresh: 0.3,
              box_thresh: 0.6,
              unclip_ratio: 1.5,
            },
            TextRecognition: {
              module_name: "text_recognition",
              model_name: PaddleTextRecognitionModel,
              model_dir: null,
              batch_size: 6,
              score_thresh: 0,
            },
          },
        },
        warnings: [],
        unsupportedFeatures: [],
        modelSelection: {
          textDetectionModelName: PaddleTextDetectionModel,
          textRecognitionModelName: PaddleTextRecognitionModel,
        },
        assets: { det, rec },
        runtimeDefaults,
        pipelineBatchSize: 1,
        textDetectionBatchSize: 1,
        textRecognitionBatchSize: 6,
      },
      ortOptions: {
        backend: "wasm",
        wasmPaths: "/paddle-ort/",
        numThreads: 1,
        simd: true,
        disableWasmProxy: true,
      },
    },
  };
}

export class PaddleWorkerClient {
  private worker: Worker | null = null;
  private nextRequestId = 1;
  private pending = new Map<number, PendingRequest>();
  private initPromise: Promise<void> | null = null;
  private disposed = false;

  private ensureWorker(): Worker {
    if (this.disposed) {
      throw new Error("El cliente de PaddleOCR fue reiniciado.");
    }
    if (this.worker) return this.worker;

    const worker = new Worker("/paddle-worker.js", {
      type: "module",
      name: "paddleocr-worker",
    });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      this.handleMessage(event.data);
    };
    worker.onerror = (event) => {
      this.failAll(
        new Error(event.message || "El worker de PaddleOCR falló."),
      );
      this.terminate();
    };
    worker.onmessageerror = () => {
      this.failAll(
        new Error("No se pudo leer la respuesta del worker de PaddleOCR."),
      );
      this.terminate();
    };
    this.worker = worker;
    return worker;
  }

  private handleMessage(message: WorkerResponse) {
    if (!message || typeof message !== "object") return;
    if ((message as WorkerResponse).kind !== RESPONSE_KIND) return;
    const pending = this.pending.get(message.requestId);
    if (!pending) return;
    this.pending.delete(message.requestId);
    if (message.status === "success") {
      pending.resolve(message.payload);
    } else {
      const error = new Error(
        message.error?.message || "Error en el worker de PaddleOCR.",
      );
      if (message.error?.name) error.name = message.error.name;
      pending.reject(error);
    }
  }

  private failAll(error: Error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private request<T>(
    type: string,
    payload: unknown,
    transferables: Transferable[] = [],
  ): Promise<T> {
    const worker = this.ensureWorker();
    const requestId = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      worker.postMessage(
        {
          kind: REQUEST_KIND,
          requestId,
          type,
          payload,
        },
        transferables,
      );
    });
  }

  initialize(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.request<unknown>(
        "init",
        buildPaddleInitPayload(),
      )
        .then(() => undefined)
        .catch((error) => {
          this.initPromise = null;
          this.terminate();
          throw error;
        });
    }
    return this.initPromise;
  }

  async predict(
    image: ImageBitmap,
    params: Record<string, unknown> = {},
  ): Promise<PaddleOCRResult[]> {
    await this.initialize();
    return this.request<PaddleOCRResult[]>(
      "predict",
      {
        sources: [{ kind: "imageBitmap", imageBitmap: image }],
        params,
      },
      [image],
    );
  }

  terminate(): void {
    const current = this.worker;
    this.worker = null;
    this.initPromise = null;
    this.failAll(new Error("PaddleOCR fue reiniciado."));
    try {
      current?.terminate();
    } catch {
      // Ignore termination errors.
    }
  }

  dispose(): void {
    this.disposed = true;
    this.terminate();
  }
}
