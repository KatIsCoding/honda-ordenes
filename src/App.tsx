import React, { useEffect, useState } from "react";
import { UploadView } from "./components/UploadView";
import { AssignView } from "./components/AssignView";
import { Dashboard } from "./components/Dashboard";
import { LoginPage } from "./components/LoginPage";
import { Navbar } from "./components/Navbar";
import type { AppView, OrderGroup } from "./types";
import "./index.css";

function getInitialScanParam(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).has("scan");
}

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [initialScan] = useState(getInitialScanParam);
  const [view, setView] = useState<AppView>(initialScan ? "upload" : "dashboard");
  const [orderGroups, setOrderGroups] = useState<OrderGroup[]>([]);
  const [pendingOrderNumber, setPendingOrderNumber] = useState<string>("");
  const [pendingImageIds, setPendingImageIds] = useState<string[]>([]);
  const [pendingFileNames, setPendingFileNames] = useState<string[]>([]);
  const [savingGroup, setSavingGroup] = useState(false);
  const [saveGroupError, setSaveGroupError] = useState("");

  // Check auth on mount
  useEffect(() => {
    fetch("/api/auth/check")
      .then((res) => res.json())
      .then((data) => setAuthenticated(data.authenticated))
      .catch(() => setAuthenticated(false));
  }, []);

  // Load order groups once authenticated
  useEffect(() => {
    if (!authenticated) return;
    fetch("/api/order-groups")
      .then((res) => res.json())
      .then((data) => setOrderGroups(Array.isArray(data) ? data : []))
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
    orderNumber: string,
    imageIds: string[],
    fileNames: string[],
  ) => {
    setSaveGroupError("");
    setPendingOrderNumber(orderNumber);
    setPendingImageIds(imageIds);
    setPendingFileNames(fileNames);
    setView("assign");
  };

  const handleAssignComplete = async (orderNumber: string) => {
    if (savingGroup) return;
    setSavingGroup(true);
    setSaveGroupError("");

    const newGroup: OrderGroup = {
      orderNumber,
      createdAt: Date.now(),
      images: pendingImageIds.map((id, i) => ({
        id,
        name: pendingFileNames[i] || "",
        previewUrl: `/api/image/${id}`,
      })),
    };

    try {
      const res = await fetch("/api/order-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newGroup),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as
          | { error?: string }
          | null;
        throw new Error(data?.error || "No se pudo guardar la orden.");
      }

      setOrderGroups((prev) => [newGroup, ...prev]);
      setPendingOrderNumber("");
      setPendingImageIds([]);
      setPendingFileNames([]);
      setView("dashboard");
    } catch (error) {
      setSaveGroupError(
        error instanceof Error
          ? error.message
          : "Error de conexión al guardar la orden.",
      );
    } finally {
      setSavingGroup(false);
    }
  };

  const handleNewUpload = () => {
    setPendingOrderNumber("");
    setPendingImageIds([]);
    setPendingFileNames([]);
    setSaveGroupError("");
    setView("upload");
  };

  const handleBackToDashboard = () => {
    setPendingOrderNumber("");
    setPendingImageIds([]);
    setPendingFileNames([]);
    setSaveGroupError("");
    setView("dashboard");
  };

  const handleRemoveImage = (index: number) => {
    setPendingImageIds((prev) => prev.filter((_, i) => i !== index));
    setPendingFileNames((prev) => prev.filter((_, i) => i !== index));
  };

  const handleDeleteOrderGroup = (orderNumber: string) => {
    fetch(`/api/order-groups/${encodeURIComponent(orderNumber)}`, {
      method: "DELETE",
    }).catch(console.error);

    setOrderGroups((prev) =>
      prev.filter((group) => group.orderNumber !== orderNumber),
    );
  };

  const handleBackToUpload = () => {
    setSaveGroupError("");
    setView("upload");
  };

  return (
    <div className="app-shell">
      <Navbar view={view} orderCount={orderGroups.length} />

      <main className="app-main">
        {view === "upload" && (
          <UploadView
            onNext={handleUploadNext}
            onBack={handleBackToDashboard}
            autoOpenCamera={initialScan}
          />
        )}

        {view === "assign" && (
          <AssignView
            imageIds={pendingImageIds}
            fileNames={pendingFileNames}
            orderNumber={pendingOrderNumber}
            onComplete={(orderNumber) => void handleAssignComplete(orderNumber)}
            onBack={handleBackToUpload}
            onRemoveImage={handleRemoveImage}
            saving={savingGroup}
            error={saveGroupError}
          />
        )}

        {view === "dashboard" && (
          <Dashboard
            orderGroups={orderGroups}
            onNewUpload={handleNewUpload}
            onDeleteOrderGroup={handleDeleteOrderGroup}
          />
        )}
      </main>
    </div>
  );
}

export default App;
