import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Tag,
  Trash2,
} from "lucide-react";
import { ImageViewer } from "./ImageViewer";
import { MAX_GROUP_IMAGES } from "../types";

interface AssignViewProps {
  imageIds: string[];
  fileNames: string[];
  orderNumber: string;
  onComplete: (orderNumber: string) => void;
  onBack: () => void;
  onRemoveImage: (index: number) => void;
  saving?: boolean;
  error?: string;
}

export function AssignView({
  imageIds,
  fileNames,
  orderNumber,
  onComplete,
  onBack,
  onRemoveImage,
  saving = false,
  error = "",
}: AssignViewProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [orderValue, setOrderValue] = useState(orderNumber);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const total = imageIds.length;
  const safeIndex = Math.min(currentIndex, Math.max(0, total - 1));
  const currentId = imageIds[safeIndex];

  if (!currentId) return null;

  const trimmedOrder = orderValue.trim();

  const handleSave = () => {
    if (!trimmedOrder || saving) return;
    onComplete(trimmedOrder);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleSave();
    }
  };

  const goTo = (index: number) => {
    if (index >= 0 && index < total) {
      setCurrentIndex(index);
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  const removeImage = (index: number) => {
    if (total <= 1) {
      onBack();
      return;
    }

    const nextIndex =
      safeIndex === index
        ? Math.min(index, total - 2)
        : safeIndex > index
          ? safeIndex - 1
          : safeIndex;

    setCurrentIndex(nextIndex);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    onRemoveImage(index);
  };

  return (
    <div className="assign-view page animate-fade-up">
      <header className="page-head assign-head">
        <div className="assign-topline">
          <p className="eyebrow">Paso 2 de 2</p>
          <button
            type="button"
            className="link-btn"
            onClick={onBack}
            disabled={saving}
          >
            <ArrowLeft size={15} />
            Volver
          </button>
        </div>
        <h1 className="page-title">Revisar orden</h1>
        <p className="page-sub">
          N° Orden <span className="accent-mono">{trimmedOrder || "—"}</span> —
          confirma el número y las imágenes antes de guardar. Este número será
          el nombre del grupo y de la orden.
        </p>
      </header>

      <div className="assign-layout delay-2 animate-fade-up">
        <div className="assign-preview-col">
          <div className="assign-preview">
            <ImageViewer
              src={`/api/image/${currentId}`}
              alt={fileNames[safeIndex]}
              zoom={zoom}
              onZoomChange={setZoom}
              pan={pan}
              onPanChange={setPan}
            />

            <div className="preview-nav">
              <button
                type="button"
                className="preview-nav-btn"
                onClick={() => goTo(safeIndex - 1)}
                disabled={safeIndex === 0}
                aria-label="Imagen anterior"
              >
                <ChevronLeft size={20} />
              </button>
              <span className="preview-counter">
                {safeIndex + 1} / {total}
              </span>
              <button
                type="button"
                className="preview-nav-btn"
                onClick={() => goTo(safeIndex + 1)}
                disabled={safeIndex === total - 1}
                aria-label="Imagen siguiente"
              >
                <ChevronRight size={20} />
              </button>
            </div>

            {trimmedOrder && (
              <div className="preview-stamp animate-stamp">
                <Check size={12} />
                {trimmedOrder}
              </div>
            )}
          </div>

          <p className="assign-filename">{fileNames[safeIndex]}</p>
        </div>

        <div className="assign-panel">
          <div className="assign-input-block">
            <label className="field-label" htmlFor="assign-order-input">
              <Tag size={13} />
              N° Orden
            </label>
            <div className="assign-input-row">
              <input
                id="assign-order-input"
                className="input input-mono"
                type="text"
                value={orderValue}
                onChange={(event) => setOrderValue(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ej. 872128"
                inputMode="numeric"
                enterKeyHint="done"
                autoComplete="off"
                autoCapitalize="characters"
                disabled={saving}
              />
            </div>
            <p className="assign-hint">
              Corrígelo si es necesario y guarda la orden.
            </p>
          </div>

          <div className="assign-thumbs-block">
            <p className="thumbs-title">
              Imágenes ({total}/{MAX_GROUP_IMAGES})
            </p>
            <div className="assign-thumbs">
              {imageIds.map((id, index) => {
                const isActive = index === safeIndex;
                return (
                  <div
                    key={id}
                    className={`assign-thumb-row animate-slide-in ${
                      isActive ? "is-active" : ""
                    }`}
                    style={{ animationDelay: `${index * 0.03}s` }}
                  >
                    <button
                      type="button"
                      className="assign-thumb-main"
                      onClick={() => goTo(index)}
                    >
                      <img
                        src={`/api/image/${id}`}
                        alt=""
                        className="assign-thumb-img"
                      />
                      <span className="assign-thumb-info">
                        <span className="assign-thumb-name">
                          {fileNames[index]}
                        </span>
                        <span className="assign-thumb-order">
                          Imagen {index + 1}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="assign-thumb-remove"
                      onClick={() => removeImage(index)}
                      aria-label="Eliminar imagen"
                      title="Eliminar imagen"
                      disabled={saving}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <p className="form-error assign-error">
              <AlertTriangle size={15} />
              {error}
            </p>
          )}

          <button
            type="button"
            className="btn btn-primary btn-block btn-lg assign-finish-btn"
            onClick={handleSave}
            disabled={!trimmedOrder || saving || total === 0}
          >
            {saving ? (
              <>
                <Loader2 size={19} className="animate-spin" />
                Guardando…
              </>
            ) : (
              <>
                Guardar orden
                <ArrowRight size={19} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
