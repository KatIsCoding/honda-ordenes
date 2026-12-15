import React, { useEffect, useState } from "react";
import { UploadView } from "./components/UploadView";
import { AssignView } from "./components/AssignView";
import { Dashboard } from "./components/Dashboard";
import { LoginPage } from "./components/LoginPage";
import { Navbar } from "./components/Navbar";
import type { AppView, Factura } from "./types";
import "./index.css";

function getInitialScanParam(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("scan");
}

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [initialScan] = useState(getInitialScanParam);
  const [view, setView] = useState<AppView>(initialScan ? "upload" : "dashboard");
  const [facturas, setFacturas] = useState<Factura[]>([]);
  const [pendingFactura, setPendingFactura] = useState<string>("");
  const [pendingImageIds, setPendingImageIds] = useState<string[]>([]);
  const [pendingFileNames, setPendingFileNames] = useState<string[]>([]);
  const [pendingOrders, setPendingOrders] = useState<string[]>([]);

  // Check auth on mount
  useEffect(() => {
    fetch("/api/auth/check")
      .then((res) => res.json())
      .then((data) => setAuthenticated(data.authenticated))
      .catch(() => setAuthenticated(false));
  }, []);

  // Load invoices once authenticated
  useEffect(() => {
    if (!authenticated) return;
    fetch("/api/invoices")
      .then((res) => res.json())
      .then((data) => setFacturas(data))
      .catch(console.error);
  }, [authenticated]);

  // Clean the PWA shortcut query param once the app has loaded.
  useEffect(() => {
    if (!initialScan) return;
    window.history.replaceState({}, "", window.location.pathname);
  }, [initialScan]);

  // Loading state
  if (authenticated === null) return null;

  // Show login page
  if (!authenticated) {
    return <LoginPage onSuccess={() => setAuthenticated(true)} />;
  }

  const handleUploadNext = (
    numeroFactura: string,
    imageIds: string[],
    fileNames: string[],
    initialOrders: string[] = [],
  ) => {
    setPendingFactura(numeroFactura);
    setPendingImageIds(imageIds);
    setPendingFileNames(fileNames);
    setPendingOrders(initialOrders);
    setView("assign");
  };

  const handleAssignComplete = (assignments: Record<string, string>) => {
    const newFactura: Factura = {
      numeroFactura: pendingFactura,
      createdAt: Date.now(),
      images: pendingImageIds.map((id, i) => ({
        id,
        name: pendingFileNames[i] || "",
        numeroOrden: assignments[id] || "",
        previewUrl: `/api/image/${id}`,
      })),
    };

    // Save to server, then update local state
    fetch("/api/invoice/new", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newFactura),
    }).catch(console.error);

    setFacturas((prev) => [newFactura, ...prev]);
    setPendingFactura("");
    setPendingImageIds([]);
    setPendingFileNames([]);
    setPendingOrders([]);
    setView("dashboard");
  };

  const handleNewUpload = () => {
    setPendingFactura("");
    setPendingImageIds([]);
    setPendingFileNames([]);
    setPendingOrders([]);
    setView("upload");
  };

  const handleRemoveImage = (index: number) => {
    setPendingImageIds((prev) => prev.filter((_, i) => i !== index));
    setPendingFileNames((prev) => prev.filter((_, i) => i !== index));
    setPendingOrders((prev) => prev.filter((_, i) => i !== index));
  };

  const handleDeleteFactura = (numeroFactura: string) => {
    fetch(`/api/invoices/${encodeURIComponent(numeroFactura)}`, {
      method: "DELETE",
    }).catch(console.error);

    setFacturas((prev) => prev.filter((f) => f.numeroFactura !== numeroFactura));
  };

  const handleBackToUpload = () => {
    setView("upload");
  };

  return (
    <div className="app-shell">
      <Navbar view={view} facturaCount={facturas.length} />

      <main className="app-main">
        {view === "upload" && (
          <UploadView
            onNext={handleUploadNext}
            autoOpenCamera={initialScan}
          />
        )}

        {view === "assign" && (
          <AssignView
            imageIds={pendingImageIds}
            fileNames={pendingFileNames}
            numeroFactura={pendingFactura}
            initialOrders={pendingOrders}
            onComplete={handleAssignComplete}
            onBack={handleBackToUpload}
            onRemoveImage={handleRemoveImage}
          />
        )}

        {view === "dashboard" && (
          <Dashboard
            facturas={facturas}
            onNewUpload={handleNewUpload}
            onDeleteFactura={handleDeleteFactura}
          />
        )}
      </main>
    </div>
  );
}

export default App;
