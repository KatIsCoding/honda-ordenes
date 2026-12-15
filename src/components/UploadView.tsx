import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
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

interface UploadViewProps {
  onNext: (
    numeroFactura: string,
    imageIds: string[],
    fileNames: string[],
    initialOrders: string[],
  ) => void;
  autoOpenCamera?: boolean;
}

interface ScanEntry {
  id: string;
  file: File;
  previewUrl: string;
  numeroOrden: string;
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

export function UploadView({ onNext, autoOpenCamera = false }: UploadViewProps) {
  const [numeroFactura, setNumeroFactura] = useState("");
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
    setPreparing(true);
    let failed = 0;

    for (const file of imageFiles) {
      let frameUrl: string | null = null;
      try {
        const decoded = await decodeImageFile(file);
        frameUrl = decoded.frameUrl;
        const normalized = await blobToFile(
          decoded.blob,
          `orden-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`,
        );
        setEntries((prev) => [
          ...prev,
          {
            id: makeId(),
            file: normalized,
            previewUrl: decoded.frameUrl,
            numeroOrden: "",
            detected: false,
            confidence: 0,
          },
        ]);
      } catch {
        if (frameUrl) URL.revokeObjectURL(frameUrl);
        failed++;
      }
    }

    setPreparing(false);
    if (failed > 0) {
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
      const entry: ScanEntry = {
        id: makeId(),
        file: result.file,
        previewUrl: URL.createObjectURL(result.file),
        numeroOrden: result.numeroOrden,
        detected: Boolean(result.numeroOrden),
        confidence: result.confidence,
        elapsedMs: result.elapsedMs,
      };
      setEntries((prev) => [...prev, entry]);
      setCameraOpen(false);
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
      setEntries((prev) =>
        prev.map((entry) =>
          entry.id === alignEntryId
            ? {
                ...entry,
                file: result.file,
                numeroOrden: result.numeroOrden || entry.numeroOrden,
                detected:
                  Boolean(result.numeroOrden) || entry.detected,
                confidence: result.confidence || entry.confidence,
                elapsedMs: result.elapsedMs ?? entry.elapsedMs,
              }
            : entry,
        ),
      );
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

  const updateEntryOrder = useCallback((id: string, value: string) => {
    setEntries((prev) =>
      prev.map((entry) =>
        entry.id === id
          ? {
              ...entry,
              numeroOrden: value,
              detected: entry.detected && Boolean(value.trim()),
            }
          : entry,
      ),
    );
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!numeroFactura.trim() || entries.length === 0 || uploading) return;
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
        throw new Error("No se pudieron subir las imágenes.");
      }
      const data = (await res.json()) as { ids?: string[] };
      if (!Array.isArray(data.ids) || data.ids.length !== entries.length) {
        throw new Error("El servidor no devolvió las imágenes subidas.");
      }

      onNext(
        numeroFactura.trim(),
        data.ids,
        entries.map((entry) => entry.file.name),
        entries.map((entry) => entry.numeroOrden.trim()),
      );
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : "Error de conexión al subir las imágenes.",
      );
      setUploading(false);
    }
  }, [entries, numeroFactura, onNext, uploading]);

  const alignEntry = alignEntryId
    ? entries.find((entry) => entry.id === alignEntryId) ?? null
    : null;
  const canSubmit = numeroFactura.trim().length > 0 && entries.length > 0;

  return (
    <div className="upload-view page">
      <header className="page-head animate-fade-up">
        <p className="eyebrow">Paso 1 de 2</p>
        <h1 className="page-title">Escanear órdenes</h1>
        <p className="page-sub">
          Toma una foto de la orden completa y coloca el recuadro «N° Orden» con
          su número en la marca dorada. El número se lee en tu dispositivo.
        </p>
      </header>

      <section className="card upload-card animate-fade-up delay-1">
        <label className="field-label" htmlFor="factura-numero">
          <Hash size={14} />
          Número de Factura
        </label>
        <input
          id="factura-numero"
          className="input input-lg"
          type="text"
          value={numeroFactura}
          onChange={(event) => setNumeroFactura(event.target.value)}
          placeholder="Ej. FAC-2026-001"
          autoComplete="off"
          autoCapitalize="characters"
          enterKeyHint="next"
          disabled={uploading}
        />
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
          disabled={preparing || uploading}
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
          disabled={preparing || uploading}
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
      </section>

      {entries.length > 0 && (
        <section className="entries-section animate-fade-up delay-3">
          <div className="entries-head">
            <h2>
              Órdenes escaneadas
              <span className="count-pill">{entries.length}</span>
            </h2>
          </div>

          <div className="entry-list">
            {entries.map((entry, index) => (
              <article
                key={entry.id}
                className="entry-card animate-fade-up"
                style={{ animationDelay: `${index * 0.04}s` }}
              >
                <div className="entry-thumb-wrap">
                  <img
                    src={entry.previewUrl}
                    alt={`Orden ${index + 1}`}
                    className="entry-thumb"
                  />
                  <span className="entry-index">{index + 1}</span>
                </div>

                <div className="entry-body">
                  <label
                    className="entry-label"
                    htmlFor={`entry-order-${entry.id}`}
                  >
                    N° Orden
                  </label>
                  <input
                    id={`entry-order-${entry.id}`}
                    className="input entry-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    enterKeyHint="next"
                    placeholder="Sin número"
                    value={entry.numeroOrden}
                    onChange={(event) =>
                      updateEntryOrder(entry.id, event.target.value)
                    }
                    disabled={uploading}
                  />
                  <div className="entry-meta">
                    {entry.detected ? (
                      <span className="badge badge-success">
                        <CheckCircle2 size={12} />
                        Detectado
                        {entry.confidence
                          ? ` ${Math.round(entry.confidence)}%`
                          : ""}
                      </span>
                    ) : entry.numeroOrden.trim() ? (
                      <span className="badge badge-muted">Manual</span>
                    ) : (
                      <span className="badge badge-warn">
                        <AlertTriangle size={12} />
                        Sin número
                      </span>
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
            ))}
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
              {!numeroFactura.trim()
                ? "Ingresa el número de factura"
                : "Escanea o sube al menos una orden"}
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
