import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Hash,
  Images,
  Loader2,
  ScanLine,
  X,
} from "lucide-react";
import { CameraCapture } from "./CameraCapture";
import { blobToFile, decodeImageFile } from "../lib/camera";
import { MAX_GROUP_IMAGES } from "../types";

interface UploadViewProps {
  onNext: (
    orderNumber: string,
    imageIds: string[],
    fileNames: string[],
  ) => void;
  onBack: () => void;
  autoOpenCamera?: boolean;
}

interface ScanEntry {
  id: string;
  file: File;
  previewUrl: string;
  detectedOrder: string;
  detected: boolean;
  confidence: number;
  elapsedMs?: number;
}

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function UploadView({
  onNext,
  onBack,
  autoOpenCamera = false,
}: UploadViewProps) {
  const [orderNumber, setOrderNumber] = useState("");
  const [entries, setEntries] = useState<ScanEntry[]>([]);
  const [cameraOpen, setCameraOpen] = useState(autoOpenCamera);
  const [alignEntryId, setAlignEntryId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [dragOver, setDragOver] = useState(false);

  const galleryInputRef = useRef<HTMLInputElement>(null);
  const entriesRef = useRef<ScanEntry[]>(entries);
  entriesRef.current = entries;

  // Revoke preview URLs when leaving the view.
  useEffect(() => {
    return () => {
      for (const entry of entriesRef.current) {
        URL.revokeObjectURL(entry.previewUrl);
      }
    };
  }, []);

  const addGalleryFiles = useCallback(async (incoming: File[]) => {
    const imageFiles = incoming.filter(
      (file) =>
        file.type.startsWith("image/") ||
        /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name),
    );
    if (imageFiles.length === 0) return;

    setUploadError("");
    const remaining = MAX_GROUP_IMAGES - entriesRef.current.length;
    if (remaining <= 0) {
      setUploadError(`Máximo ${MAX_GROUP_IMAGES} imágenes por orden.`);
      return;
    }

    const accepted = imageFiles.slice(0, remaining);
    const skipped = imageFiles.length - accepted.length;

    setPreparing(true);
    let failed = 0;

    for (const file of accepted) {
      let frameUrl: string | null = null;
      try {
        const decoded = await decodeImageFile(file);
        frameUrl = decoded.frameUrl;
        const normalized = await blobToFile(
          decoded.blob,
          `orden-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`,
        );
        setEntries((prev) => {
          if (prev.length >= MAX_GROUP_IMAGES) {
            URL.revokeObjectURL(decoded.frameUrl);
            return prev;
          }
          return [
            ...prev,
            {
              id: makeId(),
              file: normalized,
              previewUrl: decoded.frameUrl,
              detectedOrder: "",
              detected: false,
              confidence: 0,
            },
          ];
        });
      } catch {
        if (frameUrl) URL.revokeObjectURL(frameUrl);
        failed++;
      }
    }

    setPreparing(false);
    if (skipped > 0) {
      setUploadError(
        `Solo puedes guardar hasta ${MAX_GROUP_IMAGES} imágenes por orden.`,
      );
    } else if (failed > 0) {
      setUploadError(
        `${failed} imagen${failed === 1 ? "" : "es"} no se pudo leer. Intenta con otra foto.`,
      );
    }
  }, []);

  const handleGalleryPicked = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (files.length > 0) void addGalleryFiles(files);
    },
    [addGalleryFiles],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      setDragOver(false);
      void addGalleryFiles(Array.from(event.dataTransfer.files));
    },
    [addGalleryFiles],
  );

  const handleCameraUse = useCallback(
    (result: {
      file: File;
      fileName: string;
      numeroOrden: string;
      confidence: number;
      elapsedMs?: number;
    }) => {
      setCameraOpen(false);
      if (entriesRef.current.length >= MAX_GROUP_IMAGES) {
        setUploadError(`Máximo ${MAX_GROUP_IMAGES} imágenes por orden.`);
        return;
      }

      const entry: ScanEntry = {
        id: makeId(),
        file: result.file,
        previewUrl: URL.createObjectURL(result.file),
        detectedOrder: result.numeroOrden.trim(),
        detected: Boolean(result.numeroOrden.trim()),
        confidence: result.confidence,
        elapsedMs: result.elapsedMs,
      };
      setEntries((prev) =>
        prev.length >= MAX_GROUP_IMAGES ? prev : [...prev, entry],
      );
      if (result.numeroOrden.trim()) {
        setOrderNumber((prev) =>
          prev.trim() ? prev : result.numeroOrden.trim(),
        );
      }
      setUploadError("");
    },
    [],
  );

  const handleAlignUse = useCallback(
    (result: {
      file: File;
      fileName: string;
      numeroOrden: string;
      confidence: number;
      elapsedMs?: number;
    }) => {
      if (!alignEntryId) return;
      const detectedOrder = result.numeroOrden.trim();
      setEntries((prev) =>
        prev.map((entry) =>
          entry.id === alignEntryId
            ? {
                ...entry,
                detectedOrder,
                detected: Boolean(detectedOrder),
                confidence: result.confidence,
                elapsedMs: result.elapsedMs ?? entry.elapsedMs,
              }
            : entry,
        ),
      );
      if (detectedOrder) {
        setOrderNumber((prev) => (prev.trim() ? prev : detectedOrder));
      }
      setAlignEntryId(null);
    },
    [alignEntryId],
  );

  const removeEntry = useCallback((id: string) => {
    setEntries((prev) => {
      const target = prev.find((entry) => entry.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((entry) => entry.id !== id);
    });
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!orderNumber.trim() || entries.length === 0 || uploading) return;
    setUploading(true);
    setUploadError("");

    try {
      const formData = new FormData();
      for (const entry of entries) {
        formData.append("images", entry.file, entry.file.name);
      }

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(
          data?.error || "No se pudieron subir las imágenes.",
        );
      }
      const data = (await res.json()) as { ids?: string[] };
      if (!Array.isArray(data.ids) || data.ids.length !== entries.length) {
        throw new Error("El servidor no devolvió las imágenes subidas.");
      }

      onNext(
        orderNumber.trim(),
        data.ids,
        entries.map((entry) => entry.file.name),
      );
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : "Error de conexión al subir las imágenes.",
      );
      setUploading(false);
    }
  }, [entries, orderNumber, onNext, uploading]);

  const alignEntry = alignEntryId
    ? entries.find((entry) => entry.id === alignEntryId) ?? null
    : null;
  const canSubmit = orderNumber.trim().length > 0 && entries.length > 0;
  const atImageLimit = entries.length >= MAX_GROUP_IMAGES;

  return (
    <div className="upload-view page">
      <header className="page-head animate-fade-up">
        <div className="assign-topline">
          <p className="eyebrow">Paso 1 de 2</p>
          <button
            type="button"
            className="link-btn"
            onClick={onBack}
            aria-label="Volver al panel"
          >
            <ArrowLeft size={15} />
            Volver al panel
          </button>
        </div>
        <h1 className="page-title">Escanear órdenes</h1>
        <p className="page-sub">
          Toma hasta {MAX_GROUP_IMAGES} fotos de la orden completa y coloca el
          recuadro «N° Orden» con su número en la marca dorada. El número se lee
          en tu dispositivo y será el nombre del grupo y de la orden.
        </p>
      </header>

      <section className="card upload-card animate-fade-up delay-1">
        <label className="field-label" htmlFor="order-number">
          <Hash size={14} />
          N° Orden
        </label>
        <input
          id="order-number"
          className="input input-lg"
          type="text"
          value={orderNumber}
          onChange={(event) => setOrderNumber(event.target.value)}
          placeholder="Ej. 872128"
          inputMode="numeric"
          autoComplete="off"
          autoCapitalize="characters"
          enterKeyHint="next"
          disabled={uploading}
        />
        <p className="assign-hint">
          Este número identifica al grupo y a la orden.
        </p>
      </section>

      <section
        className={`scan-actions animate-fade-up delay-2 ${
          dragOver ? "is-drag" : ""
        }`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <button
          type="button"
          className="scan-btn scan-btn-primary"
          onClick={() => setCameraOpen(true)}
          disabled={preparing || uploading || atImageLimit}
        >
          <span className="scan-btn-icon">
            <Camera size={24} />
          </span>
          <span className="scan-btn-text">
            <strong>Tomar foto</strong>
            <small>Encuadra la orden completa</small>
          </span>
        </button>

        <button
          type="button"
          className="scan-btn scan-btn-secondary"
          onClick={() => galleryInputRef.current?.click()}
          disabled={preparing || uploading || atImageLimit}
        >
          <span className="scan-btn-icon">
            <Images size={22} />
          </span>
          <span className="scan-btn-text">
            <strong>Galería</strong>
            <small>Elegir fotos existentes</small>
          </span>
        </button>

        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={handleGalleryPicked}
        />

        {preparing && (
          <p className="scan-preparing">
            <Loader2 size={15} className="animate-spin" />
            Preparando imágenes…
          </p>
        )}

        {atImageLimit && !preparing && (
          <p className="scan-preparing">
            <CheckCircle2 size={15} />
            Máximo {MAX_GROUP_IMAGES} imágenes por orden alcanzado.
          </p>
        )}
      </section>

      {entries.length > 0 && (
        <section className="entries-section animate-fade-up delay-3">
          <div className="entries-head">
            <h2>
              Imágenes escaneadas
              <span className="count-pill">
                {entries.length}/{MAX_GROUP_IMAGES}
              </span>
            </h2>
          </div>

          <div className="entry-list">
            {entries.map((entry, index) => {
              const detectedDiffers =
                Boolean(entry.detectedOrder) &&
                entry.detectedOrder !== orderNumber.trim();
              return (
                <article
                  key={entry.id}
                  className="entry-card animate-fade-up"
                  style={{ animationDelay: `${index * 0.04}s` }}
                >
                  <div className="entry-thumb-wrap">
                    <img
                      src={entry.previewUrl}
                      alt={`Imagen ${index + 1}`}
                      className="entry-thumb"
                    />
                    <span className="entry-index">{index + 1}</span>
                  </div>

                  <div className="entry-body">
                    <p className="entry-filename">{entry.file.name}</p>
                    <div className="entry-meta">
                      {entry.detected ? (
                        <span
                          className={`badge ${
                            detectedDiffers ? "badge-warn" : "badge-success"
                          }`}
                        >
                          {detectedDiffers ? (
                            <AlertTriangle size={12} />
                          ) : (
                            <CheckCircle2 size={12} />
                          )}
                          Detectado {entry.detectedOrder}
                          {entry.confidence
                            ? ` · ${Math.round(entry.confidence)}%`
                            : ""}
                        </span>
                      ) : orderNumber.trim() ? (
                        <span className="badge badge-muted">
                          <ScanLine size={12} />
                          Sin lectura
                        </span>
                      ) : (
                        <span className="badge badge-warn">
                          <AlertTriangle size={12} />
                          Sin número
                        </span>
                      )}

                      {detectedDiffers && (
                        <button
                          type="button"
                          className="entry-use-btn"
                          onClick={() => setOrderNumber(entry.detectedOrder)}
                          disabled={uploading}
                        >
                          Usar este número
                        </button>
                      )}

                      <button
                        type="button"
                        className="entry-detect-btn"
                        onClick={() => setAlignEntryId(entry.id)}
                        disabled={uploading}
                      >
                        <ScanLine size={15} />
                        Leer con guía
                      </button>

                      {entry.elapsedMs !== undefined && (
                        <span className="entry-perf">
                          PADDLE · {(entry.elapsedMs / 1000).toFixed(1)} s
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="entry-remove-btn"
                    onClick={() => removeEntry(entry.id)}
                    aria-label="Quitar imagen"
                    disabled={uploading}
                  >
                    <X size={18} />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <div className="upload-footer">
        <div className="upload-footer-inner">
          {uploadError && (
            <p className="form-error">
              <AlertTriangle size={15} />
              {uploadError}
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary btn-block btn-lg"
            onClick={() => void handleSubmit()}
            disabled={!canSubmit || uploading || preparing}
          >
            {uploading ? (
              <>
                <Loader2 size={19} className="animate-spin" />
                Subiendo…
              </>
            ) : (
              <>
                Continuar
                <ArrowRight size={19} />
              </>
            )}
          </button>
          {!canSubmit && !uploading && (
            <p className="upload-footer-hint">
              {!orderNumber.trim()
                ? "Ingresa el N° Orden"
                : "Escanea o sube al menos una imagen"}
            </p>
          )}
        </div>
      </div>

      {cameraOpen && (
        <CameraCapture
          key="live-camera"
          onClose={() => setCameraOpen(false)}
          onUse={handleCameraUse}
        />
      )}

      {alignEntry && (
        <CameraCapture
          key={`align-${alignEntry.id}`}
          alignImage={alignEntry.file}
          onClose={() => setAlignEntryId(null)}
          onUse={handleAlignUse}
        />
      )}
    </div>
  );
}
