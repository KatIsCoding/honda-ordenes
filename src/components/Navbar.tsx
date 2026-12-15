import React, { useState } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  FileText,
  LayoutDashboard,
  Share,
  WifiOff,
} from "lucide-react";
import type { AppView } from "../types";
import { useOnlineStatus, usePwaInstall } from "../lib/pwa";

interface NavbarProps {
  view: AppView;
  facturaCount: number;
}

export function Navbar({ facturaCount }: NavbarProps) {
  const online = useOnlineStatus();
  const { canInstall, standalone, isIOS, promptInstall } = usePwaInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const showInstall = !standalone && (canInstall || isIOS);

  const handleInstall = async () => {
    if (canInstall) {
      const outcome = await promptInstall();
      if (outcome !== "unavailable") return;
    }
    if (isIOS) setShowIOSGuide(true);
  };

  return (
    <nav className="navbar">
      <div className="navbar-inner">
        <div className="brand">
          <div className="brand-mark">
            <FileText size={17} />
          </div>
          <div className="brand-text">
            <span className="brand-title">Honda</span>
            <span className="brand-sub">Gestión de Órdenes</span>
          </div>
        </div>

        <div className="navbar-right">
          {!online && (
            <span className="nav-pill nav-offline" title="Sin conexión">
              <WifiOff size={13} />
              <span className="nav-pill-text">Sin conexión</span>
            </span>
          )}

          {facturaCount > 0 && (
            <span className="nav-pill" title="Facturas guardadas">
              <LayoutDashboard size={13} />
              <span>
                {facturaCount} factura{facturaCount !== 1 ? "s" : ""}
              </span>
            </span>
          )}

          {showInstall && (
            <button
              type="button"
              className="nav-install-btn"
              onClick={() => void handleInstall()}
              aria-label="Instalar aplicación"
              title="Instalar aplicación"
            >
              <Download size={17} />
              <span className="nav-install-label">Instalar</span>
            </button>
          )}
        </div>
      </div>

      {showIOSGuide &&
        createPortal(
          <div
            className="modal-overlay animate-fade-in"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="modal-card install-guide-card animate-fade-up"
              role="dialog"
              aria-modal="true"
              aria-label="Instalar en iPhone"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-icon">
                <Share size={22} />
              </div>
              <h3>Instalar en iPhone</h3>
              <ol className="install-steps">
                <li>
                  Abre esta página en <strong>Safari</strong>.
                </li>
                <li>
                  Toca el botón <strong>Compartir</strong> (cuadrado con flecha
                  hacia arriba).
                </li>
                <li>
                  Desplázate y elige{" "}
                  <strong>Agregar a pantalla de inicio</strong>.
                </li>
                <li>
                  Toca <strong>Agregar</strong>.
                </li>
              </ol>
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => setShowIOSGuide(false)}
              >
                Entendido
              </button>
            </div>
          </div>,
          document.body,
        )}
    </nav>
  );
}
