// The offline copy (D50). Only the standalone web build registers the worker: inside claude.ai
// the page is served by the host, which a worker of ours has no business caching, and in the
// apps the files are already on the device (D253). The WebView would register it at
// https://localhost (spike Q3), so this check is the only thing that keeps it off there.
// Saving a file moved to the platform seam (`platform.offerFile`, M2-2).
import type { Platform } from './platform.ts';

export function registerOffline(platform: Platform, onUpdate: () => void): void {
  if (!platform.offlineWorker) return;
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) onUpdate();
  });
  navigator.serviceWorker.register('sw.js').catch(() => {
    // Not fatal: the page works online without it.
  });
}
