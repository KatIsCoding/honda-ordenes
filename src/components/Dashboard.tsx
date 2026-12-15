import React, { useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  FileText,
  Image,
  ChevronDown,
  Search,
  X,
  Trash2,
  Play,
  Square,
  Loader2,
  Check,
  AlertTriangle,
  Clock,
  Camera,
} from "lucide-react";
import { ImageViewer } from "./ImageViewer";
import type { Factura } from "../types";

type OrderStatus = "idle" | "processing" | "complete" | "error";

interface DashboardProps {
  facturas: Factura[];
  onNewUpload: () => void;
  onDeleteFactura: (numeroFactura: string) => void;
}

interface TaskInfo {
  facturaId: string;
  status: "queued" | "running" | "done" | "cancelled";
  orders: {
    orderId: string;
    numeroOrden: string;
    status: OrderStatus;
    error?: string;
  }[];
}

export function Dashboard({
  facturas,
  onNewUpload,
  onDeleteFactura,
}: DashboardProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    new Set(facturas.slice(0, 1).map((f) => f.numeroFactura)),
  );
  const [search, setSearch] = useState("");
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // Execution state: facturaId -> { running, queued, orderStatuses }
  const [executing, setExecuting] = useState<
    Record<
      string,
      { running: boolean; queued: boolean; statuses: Record<string, OrderStatus> }
    >
  >({});
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoExpandedRef = useRef(facturas.length > 0);

  // Expand the first invoice once it arrives asynchronously.
  useEffect(() => {
    if (autoExpandedRef.current) return;
    if (facturas.length > 0) {
      autoExpandedRef.current = true;
      setExpandedIds((prev) =>
        prev.size > 0 ? prev : new Set([facturas[0]!.numeroFactura]),
      );
    }
  }, [facturas]);

  const stopPolling = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  // Poll task status from backend. Returns whether active tasks remain.
  const pollTasks = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch("/api/tasks");
      if (!res.ok) return false;
      const tasks = (await res.json()) as TaskInfo[];

      let hasActive = false;
      const next: Record<
        string,
        { running: boolean; queued: boolean; statuses: Record<string, OrderStatus> }
      > = {};
      for (const task of tasks) {
        const statuses: Record<string, OrderStatus> = {};
        for (const order of task.orders) {
          statuses[order.orderId] = order.status;
        }
        const active = task.status === "queued" || task.status === "running";
        if (active) hasActive = true;
        next[task.facturaId] = {
          running: active,
          queued: task.status === "queued",
          statuses,
        };
      }
      setExecuting(next);

      if (!hasActive) stopPolling();
      return hasActive;
    } catch {
      return false;
    }
  }, [stopPolling]);

  const startPolling = useCallback(() => {
    if (pollingRef.current) return;
    pollingRef.current = setInterval(() => {
      void pollTasks();
    }, 1500);
  }, [pollTasks]);

  // On mount, check for existing tasks and resume polling if any are active.
  useEffect(() => {
    let cancelled = false;
    void pollTasks().then((hasActive) => {
      if (!cancelled && hasActive) startPolling();
    });
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [pollTasks, startPolling, stopPolling]);

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const executeFactura = useCallback(
    async (factura: Factura) => {
      const numFactura = factura.numeroFactura;

      // Initialize optimistically
      const initialStatuses: Record<string, OrderStatus> = {};
      for (const img of factura.images) {
        initialStatuses[img.id] = "idle";
      }
      setExecuting((prev) => ({
        ...prev,
        [numFactura]: { running: true, queued: true, statuses: initialStatuses },
      }));

      setExpandedIds((prev) => new Set([...prev, numFactura]));

      try {
        await fetch(`/api/tasks/${encodeURIComponent(numFactura)}`, {
          method: "POST",
        });
      } catch {
        // Polling handles the rest.
      }

      startPolling();
    },
    [startPolling],
  );

  const stopFactura = useCallback(
    async (numFactura: string) => {
      try {
        await fetch(`/api/tasks/${encodeURIComponent(numFactura)}`, {
          method: "DELETE",
        });
      } catch {
        // Ignore network errors; refresh state below.
      }
      void pollTasks();
    },
    [pollTasks],
  );

  const filtered = facturas.filter(
    (f) =>
      f.numeroFactura.toLowerCase().includes(search.toLowerCase()) ||
      f.images.some((img) =>
        img.numeroOrden.toLowerCase().includes(search.toLowerCase()),
      ),
  );

  const totalImages = facturas.reduce((acc, f) => acc + f.images.length, 0);

  const getOrderStatus = (facturaId: string, orderId: string): OrderStatus => {
    return executing[facturaId]?.statuses?.[orderId] || "idle";
  };

  const isFacturaRunning = (facturaId: string): boolean => {
    return executing[facturaId]?.running || false;
  };

  const isFacturaQueued = (facturaId: string): boolean => {
    return executing[facturaId]?.queued || false;
  };

  const isFacturaDone = (facturaId: string): boolean => {
    const exec = executing[facturaId];
    if (!exec) return false;
    return (
      !exec.running &&
      Object.values(exec.statuses).every(
        (s) => s === "complete" || s === "error",
      )
    );
  };

  const facturaHasErrors = (facturaId: string): boolean => {
    const exec = executing[facturaId];
    if (!exec) return false;
    return Object.values(exec.statuses).some((s) => s === "error");
  };

  return (
    <div className="dashboard-view page animate-fade-up">
      <header className="page-head dashboard-head">
        <div className="dashboard-title-row">
          <div>
            <p className="eyebrow">Panel</p>
            <h1 className="page-title">Facturas</h1>
            <p className="page-sub">
              {facturas.length} factura{facturas.length !== 1 ? "s" : ""} —{" "}
              {totalImages} imagen{totalImages !== 1 ? "es" : ""}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary dashboard-new-btn"
            onClick={onNewUpload}
          >
            <Plus size={18} />
            Nueva factura
          </button>
        </div>
      </header>

      {facturas.length > 0 && (
        <div className="search-wrap animate-fade-up delay-1">
          <Search size={16} className="search-icon" />
          <input
            type="text"
            className="input search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por factura u orden..."
            autoComplete="off"
            enterKeyHint="search"
          />
        </div>
      )}

      {facturas.length === 0 && (
        <div className="empty-state animate-fade-up delay-1">
          <div className="empty-icon">
            <FileText size={34} />
          </div>
          <p className="empty-title">Sin facturas</p>
          <p className="empty-sub">
            Escanea la primera orden y asigna sus números para comenzar.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={onNewUpload}
          >
            <Camera size={18} />
            Escanear primera orden
          </button>
        </div>
      )}

      <div className="factura-list">
        {filtered.map((factura, fi) => {
          const isExpanded = expandedIds.has(factura.numeroFactura);
          const running = isFacturaRunning(factura.numeroFactura);
          const queued = isFacturaQueued(factura.numeroFactura);
          const done = isFacturaDone(factura.numeroFactura);
          const hasErrors = facturaHasErrors(factura.numeroFactura);
          return (
            <article
              key={factura.numeroFactura}
              className={`factura-card animate-fade-up ${
                queued ? "is-queued" : running ? "is-running" : ""
              }`}
              style={{ animationDelay: `${fi * 0.05}s` }}
            >
              <div className="factura-head">
                <button
                  type="button"
                  className="factura-toggle"
                  onClick={() => toggle(factura.numeroFactura)}
                  aria-expanded={isExpanded}
                >
                  <span className="factura-icon">
                    <FileText size={18} />
                  </span>

                  <span className="factura-title-wrap">
                    <span className="factura-title-row">
                      <span className="factura-number">
                        {factura.numeroFactura}
                      </span>
                      {queued ? (
                        <Clock size={14} className="status-icon is-queued" />
                      ) : running ? (
                        <Loader2
                          size={14}
                          className="animate-spin status-icon is-running"
                        />
                      ) : done ? (
                        hasErrors ? (
                          <AlertTriangle
                            size={14}
                            className="status-icon is-error"
                          />
                        ) : (
                          <Check
                            size={14}
                            className="status-icon is-complete"
                          />
                        )
                      ) : null}
                    </span>
                    <span className="factura-meta">
                      {factura.images.length} imagen
                      {factura.images.length !== 1 ? "es" : ""} —{" "}
                      {new Date(factura.createdAt).toLocaleDateString("es-MX", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  </span>

                  <span className="factura-badges">
                    {factura.images.slice(0, 4).map((img) => (
                      <span key={img.id} className="badge badge-muted">
                        {img.numeroOrden}
                      </span>
                    ))}
                    {factura.images.length > 4 && (
                      <span className="badge badge-muted">
                        +{factura.images.length - 4}
                      </span>
                    )}
                  </span>

                  <ChevronDown
                    size={18}
                    className={`factura-chevron ${
                      isExpanded ? "is-open" : ""
                    }`}
                  />
                </button>

                <div className="factura-actions">
                  <button
                    type="button"
                    className={`icon-action-btn factura-run-btn ${
                      running || queued ? "is-stop" : ""
                    }`}
                    title={running || queued ? "Detener" : "Ejecutar"}
                    aria-label={
                      running || queued
                        ? "Detener procesamiento"
                        : "Ejecutar factura"
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (running || queued) {
                        void stopFactura(factura.numeroFactura);
                      } else {
                        void executeFactura(factura);
                      }
                    }}
                  >
                    {running || queued ? (
                      <Square size={13} />
                    ) : (
                      <Play size={16} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-action-btn factura-delete-btn"
                    title="Eliminar factura"
                    aria-label="Eliminar factura"
                    onClick={(event) => {
                      event.stopPropagation();
                      setConfirmDelete(factura.numeroFactura);
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="factura-expanded animate-fade-in">
                  <div className="order-grid">
                    {factura.images.map((img, i) => {
                      const status = getOrderStatus(
                        factura.numeroFactura,
                        img.id,
                      );
                      return (
                        <button
                          type="button"
                          key={img.id}
                          className={`order-card animate-fade-up status-${status}`}
                          style={{ animationDelay: `${i * 0.04}s` }}
                          onClick={() => setLightbox(img.previewUrl)}
                        >
                          {status !== "idle" && (
                            <span
                              className={`order-status-badge status-${status}`}
                            >
                              {status === "processing" ? (
                                <Loader2
                                  size={14}
                                  className="animate-spin"
                                />
                              ) : status === "error" ? (
                                <AlertTriangle size={14} />
                              ) : (
                                <Check size={14} />
                              )}
                            </span>
                          )}

                          <span className="order-thumb">
                            <img src={img.previewUrl} alt={img.name} />
                          </span>
                          <span className="order-info">
                            <span
                              className={`order-number status-${status}`}
                            >
                              <Image size={12} />
                              {img.numeroOrden}
                            </span>
                            <span className="order-caption">
                              {status === "processing"
                                ? "Procesando..."
                                : status === "complete"
                                  ? "Completado"
                                  : status === "error"
                                    ? "Error"
                                    : img.name}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {search && filtered.length === 0 && facturas.length > 0 && (
        <div className="no-results">
          <Search size={30} />
          <p>Sin resultados para "{search}"</p>
        </div>
      )}

      {confirmDelete &&
        createPortal(
          <div
            className="modal-overlay animate-fade-in"
            onClick={() => setConfirmDelete(null)}
          >
            <div
              className="modal-card animate-fade-up"
              role="dialog"
              aria-modal="true"
              aria-label="Eliminar factura"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-icon is-danger">
                <Trash2 size={22} />
              </div>
              <h3>Eliminar factura</h3>
              <p className="modal-text">
                ¿Estás seguro de eliminar la factura{" "}
                <span className="accent-mono">{confirmDelete}</span>? Se
                eliminarán todas las imágenes asociadas.
              </p>
              <p className="modal-note">Esta acción no se puede deshacer.</p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConfirmDelete(null)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    onDeleteFactura(confirmDelete);
                    setConfirmDelete(null);
                  }}
                >
                  <Trash2 size={14} />
                  Eliminar
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {lightbox &&
        createPortal(
          <div
            className="lightbox-overlay animate-fade-in"
            onClick={() => setLightbox(null)}
          >
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setLightbox(null)}
              aria-label="Cerrar vista previa"
            >
              <X size={22} />
            </button>
            <div
              className="lightbox-content"
              onClick={(event) => event.stopPropagation()}
            >
              <ImageViewer src={lightbox} alt="Preview" minimal />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
