import React, { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Tag,
  Trash2,
} from "lucide-react";
import { ImageViewer } from "./ImageViewer";

interface AssignViewProps {
  imageIds: string[];
  fileNames: string[];
  numeroFactura: string;
  initialOrders?: string[];
  onComplete: (assignments: Record<string, string>) => void;
  onBack: () => void;
  onRemoveImage: (index: number) => void;
}

export function AssignView({
  imageIds,
  fileNames,
  numeroFactura,
  initialOrders = [],
  onComplete,
  onBack,
  onRemoveImage,
}: AssignViewProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [assignments, setAssignments] = useState<Record<string, string>>(
    () => {
      const initial: Record<string, string> = {};
      imageIds.forEach((id, index) => {
        const value = initialOrders[index]?.trim();
        if (value) initial[id] = value;
      });
      return initial;
    },
  );
  const [inputValue, setInputValue] = useState(
    () => initialOrders[0]?.trim() ?? "",
  );
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const total = imageIds.length;
  const safeIndex = Math.min(currentIndex, Math.max(0, total - 1));
  const currentId = imageIds[safeIndex];

  if (!currentId) return null;

  const assignedCount = Object.keys(assignments).length;
  const allAssigned = total > 0 && assignedCount === total;

  const assignCurrent = () => {
    const value = inputValue.trim();
    if (!value) return;
    setAssignments((prev) => ({ ...prev, [currentId]: value }));

    if (safeIndex < total - 1) {
      const nextIndex = safeIndex + 1;
      const nextId = imageIds[nextIndex];
      setCurrentIndex(nextIndex);
      setInputValue((nextId && assignments[nextId]) || "");
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setInputValue(value);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      assignCurrent();
    }
  };

  const goTo = (index: number) => {
    if (index >= 0 && index < total) {
      setCurrentIndex(index);
      const id = imageIds[index];
      setInputValue((id && assignments[id]) || "");
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  const removeImage = (index: number) => {
    const id = imageIds[index];
    if (!id) return;
    if (total <= 1) {
      onBack();
      return;
    }

    const nextAssignments = { ...assignments };
    delete nextAssignments[id];

    const remainingIds = imageIds.filter((_, i) => i !== index);
    const nextIndex =
      safeIndex === index
        ? Math.min(index, remainingIds.length - 1)
        : safeIndex > index
          ? safeIndex - 1
          : safeIndex;
    const nextId = remainingIds[nextIndex];

    setAssignments(nextAssignments);
    setCurrentIndex(nextIndex);
    setInputValue((nextId && nextAssignments[nextId]) || "");
    onRemoveImage(index);
  };

  return (
    <div className="assign-view page animate-fade-up">
      <header className="page-head assign-head">
        <div className="assign-topline">
          <p className="eyebrow">Paso 2 de 2</p>
          <button type="button" className="link-btn" onClick={onBack}>
            <ArrowLeft size={15} />
            Volver
          </button>
        </div>
        <h1 className="page-title">Asignar órdenes</h1>
        <p className="page-sub">
          Factura <span className="accent-mono">{numeroFactura}</span> — revisa
          o asigna un número de orden a cada imagen.
        </p>
      </header>

      <div className="progress-bar delay-1 animate-fade-up">
        <div
          className={`progress-bar-fill ${allAssigned ? "is-complete" : ""}`}
          style={{ width: `${total ? (assignedCount / total) * 100 : 0}%` }}
        />
      </div>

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

            {assignments[currentId] && (
              <div className="preview-stamp animate-stamp">
                <Check size={12} />
                {assignments[currentId]}
              </div>
            )}
          </div>

          <p className="assign-filename">{fileNames[safeIndex]}</p>
        </div>

        <div className="assign-panel">
          <div className="assign-input-block">
            <label className="field-label" htmlFor="assign-order-input">
              <Tag size={13} />
              Número de Orden
            </label>
            <div className="assign-input-row">
              <input
                id="assign-order-input"
                className="input input-mono"
                type="text"
                value={inputValue}
                onChange={(event) => setInputValue(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ej. 872128"
                inputMode="numeric"
                enterKeyHint="next"
                autoComplete="off"
                autoCapitalize="characters"
              />
              <button
                type="button"
                className="btn btn-primary assign-confirm-btn"
                onClick={assignCurrent}
                disabled={!inputValue.trim()}
                aria-label="Asignar número de orden"
              >
                <Check size={20} />
              </button>
            </div>
            <p className="assign-hint">
              Escribe o corrige el número y presiona Enter para avanzar.
            </p>
          </div>

          <div className="assign-thumbs-block">
            <p className="thumbs-title">
              Imágenes ({assignedCount}/{total} asignadas)
            </p>
            <div className="assign-thumbs">
              {imageIds.map((id, index) => {
                const isActive = index === safeIndex;
                const isAssigned = Boolean(assignments[id]);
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
                        {isAssigned ? (
                          <span className="assign-thumb-order is-assigned">
                            {assignments[id]}
                          </span>
                        ) : (
                          <span className="assign-thumb-order">
                            Sin asignar
                          </span>
                        )}
                      </span>
                      {isAssigned && (
                        <Check size={15} className="assign-thumb-check" />
                      )}
                    </button>
                    <button
                      type="button"
                      className="assign-thumb-remove"
                      onClick={() => removeImage(index)}
                      aria-label="Eliminar imagen"
                      title="Eliminar imagen"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-block btn-lg assign-finish-btn"
            onClick={() => onComplete(assignments)}
            disabled={!allAssigned}
          >
            {allAssigned ? (
              <>
                Guardar factura
                <ArrowRight size={19} />
              </>
            ) : (
              `Asigna las ${total - assignedCount} restantes`
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
