/**
 * PWA update prompt (plan §14.1 PWA rules; Phase 7b task deliverable D).
 * `vite.config.ts` sets `registerType: 'prompt'` and `injectRegister: false`
 * specifically so update handling is ours to control here, instead of
 * Workbox silently skip-waiting-and-reloading on its own — a member
 * part-way through inviting a partner should never have the page swapped
 * out from under them without being asked.
 *
 * Registered from `PwaUpdater` at the app root (every screen, signed in or
 * not) and consumed by `AppShell` for the banner.
 * `registerSW` is called exactly once, at first use (a module-level guard,
 * not an effect that re-registers on every mount) — React StrictMode's dev
 * double-invoke would otherwise register the update-check twice — and its
 * `updateSW` callback and `needsRefresh` flag are shared by every component
 * that calls this hook (in practice, just `AppShell`, mounted once).
 */
import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

let updateSW: ((reload?: boolean) => Promise<void>) | null = null;
let needsRefresh = false;
const listeners = new Set<() => void>();

function notify(): void {
  listeners.forEach((listener) => listener());
}

/** Coming back to the tab asks for a new version at most this often. */
const RECHECK_MIN_INTERVAL_MS = 60_000;

/**
 * A browser looks for a new service worker when a page loads. A tab left
 * open (on the sign-in page, say) never loads again, so it kept running the
 * build it started with—days old, fixes and all missing (Neil, 2026-12-12).
 * Whenever the tab comes back into view, ask again; a new build then arrives
 * through `onNeedRefresh` like any other.
 */
function recheckOnReturn(registration: ServiceWorkerRegistration): void {
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (Date.now() - lastCheck < RECHECK_MIN_INTERVAL_MS) return;
    lastCheck = Date.now();
    // Offline, or the server unreachable: the next return tries again.
    registration.update().catch(() => undefined);
  });
}

function ensureRegistered(): void {
  if (updateSW) return;
  updateSW = registerSW({
    onNeedRefresh() {
      needsRefresh = true;
      notify();
    },
    onRegisteredSW(_swUrl, registration) {
      if (registration) recheckOnReturn(registration);
    },
  });
}

export interface UsePwaUpdateResult {
  needsRefresh: boolean;
  reload: () => void;
}

export function usePwaUpdate(): UsePwaUpdateResult {
  const [, forceRender] = useState(0);

  useEffect(() => {
    ensureRegistered();
    const listener = () => forceRender((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return {
    needsRefresh,
    reload: () => {
      void updateSW?.(true);
    },
  };
}
