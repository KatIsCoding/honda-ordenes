import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const displayModeStandalone = window.matchMedia(
    "(display-mode: standalone)",
  ).matches;
  const iosStandalone =
    typeof navigator !== "undefined" &&
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return displayModeStandalone || iosStandalone;
}

export function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIPhoneOrIPad = /iPad|iPhone|iPod/.test(ua);
  const isIPadOS =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  return isIPhoneOrIPad || isIPadOS;
}

export function registerServiceWorker(): void {
  if (typeof window === "undefined") return;
  if (!("serviceWorker" in navigator)) return;
  if (!window.isSecureContext) return;

  const register = () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.warn("No se pudo registrar el service worker:", error);
    });
  };

  if (document.readyState === "complete") {
    register();
  } else {
    window.addEventListener("load", register, { once: true });
  }
}

/**
 * Initializes PWA listeners. Called once from the app entry point so install
 * prompts that fire before React mounts are not missed.
 */
export function initPwa(): void {
  if (typeof window === "undefined") return;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emit();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    emit();
  });

  registerServiceWorker();
}

export function usePwaInstall() {
  const [canInstall, setCanInstall] = useState<boolean>(
    () => deferredPrompt !== null,
  );
  const [standalone, setStandalone] = useState<boolean>(() =>
    isStandaloneMode(),
  );

  useEffect(() => {
    const update = () => {
      setCanInstall(deferredPrompt !== null);
      setStandalone(isStandaloneMode());
    };
    listeners.add(update);
    window.addEventListener("appinstalled", update);
    const media = window.matchMedia("(display-mode: standalone)");
    media.addEventListener?.("change", update);
    update();
    return () => {
      listeners.delete(update);
      window.removeEventListener("appinstalled", update);
      media.removeEventListener?.("change", update);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<
    "accepted" | "dismissed" | "unavailable"
  > => {
    const event = deferredPrompt;
    if (!event) return "unavailable";
    deferredPrompt = null;
    emit();
    try {
      await event.prompt();
      const choice = await event.userChoice;
      return choice.outcome;
    } catch {
      return "dismissed";
    }
  }, []);

  const isIOS = typeof navigator !== "undefined" && isIOSDevice();

  return { canInstall, standalone, isIOS, promptInstall };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  return online;
}
