// PWA Lifecycle Manager: Service Worker registration, online/offline state,
// update availability notifications, and in-app install / iOS Add-to-Home-Screen UX.
// Derived from relative ./service-worker.js path so GitHub Pages subpaths work seamlessly.

export function detectPlatformInstallSupport(nav = globalThis.navigator, win = globalThis.window) {
  const ua = String(nav?.userAgent ?? '');
  const isStandalone = Boolean(
    win?.matchMedia?.('(display-mode: standalone)')?.matches
    || nav?.standalone === true,
  );
  const isIos = /iphone|ipad|ipod/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
  const isSafari = /safari/i.test(ua) && !/chrome|chromium|android/i.test(ua);
  return {
    isStandalone,
    isIosSafari: isIos && isSafari,
    canPromptCustomGuide: !isStandalone && isIos,
  };
}

export class PwaManager {
  constructor({
    swPath = './service-worker.js',
    onStateChange,
    onUpdateAvailable,
  } = {}) {
    this.swPath = swPath;
    this.onStateChange = onStateChange;
    this.onUpdateAvailable = onUpdateAvailable;
    this.registration = null;
    this.deferredPrompt = null;
    this.swStatus = 'unregistered'; // 'unregistered' | 'registering' | 'active' | 'unsupported' | 'error'
    this.online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
    this.updateWaiting = false;
  }

  getState() {
    const plat = detectPlatformInstallSupport();
    return {
      online: this.online,
      swStatus: this.swStatus,
      isStandalone: plat.isStandalone,
      isIosSafari: plat.isIosSafari,
      canInstallPrompt: Boolean(this.deferredPrompt) && !plat.isStandalone,
      canShowIosGuide: plat.canPromptCustomGuide && !this.deferredPrompt,
      updateWaiting: this.updateWaiting,
    };
  }

  _emit() {
    this.onStateChange?.(this.getState());
  }

  async init() {
    if (typeof window === 'undefined') return this.getState();

    window.addEventListener('online', () => {
      this.online = true;
      this._emit();
    });
    window.addEventListener('offline', () => {
      this.online = false;
      this._emit();
    });

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferredPrompt = event;
      this._emit();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this._emit();
    });

    if (!('serviceWorker' in navigator)) {
      this.swStatus = 'unsupported';
      this._emit();
      return this.getState();
    }

    this.swStatus = 'registering';
    this._emit();
    try {
      const reg = await navigator.serviceWorker.register(this.swPath, { scope: './' });
      this.registration = reg;
      if (reg.active) this.swStatus = 'active';
      else if (reg.installing || reg.waiting) {
        const sw = reg.installing || reg.waiting;
        sw.addEventListener('statechange', () => {
          if (sw.state === 'activated') {
            this.swStatus = 'active';
            this._emit();
          }
        });
      }

      if (reg.waiting && navigator.serviceWorker.controller) {
        this.updateWaiting = true;
        this.onUpdateAvailable?.(reg);
      }

      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            this.updateWaiting = true;
            this._emit();
            this.onUpdateAvailable?.(reg);
          } else if (nw.state === 'activated') {
            this.swStatus = 'active';
            this._emit();
          }
        });
      });

      this._emit();
    } catch {
      this.swStatus = 'error';
      this._emit();
    }
    return this.getState();
  }

  async promptInstall() {
    if (!this.deferredPrompt) return { outcome: 'unavailable' };
    try {
      await this.deferredPrompt.prompt();
      const choice = await this.deferredPrompt.userChoice;
      this.deferredPrompt = null;
      this._emit();
      return { outcome: choice?.outcome || 'dismissed' };
    } catch {
      return { outcome: 'error' };
    }
  }

  applyUpdate() {
    const waiting = this.registration?.waiting;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    window.location.reload();
  }
}

/** Query device storage quota and whether persistent storage is granted (never throws). */
export async function inspectStorageStatus() {
  let quota = null;
  let usage = null;
  let persisted = null;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      quota = Number.isFinite(est?.quota) ? est.quota : null;
      usage = Number.isFinite(est?.usage) ? est.usage : null;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore storage API limits.
  }

  let cacheSummary = { shellBytes: 0, modelBytes: 0, mediaBytes: 0, modelEntries: 0 };
  try {
    if (typeof caches !== 'undefined') {
      const measureCache = async (name) => {
        const c = await caches.open(name);
        const reqs = await c.keys();
        let bytes = 0;
        for (const req of reqs.slice(0, 60)) {
          const res = await c.match(req);
          const cl = Number(res?.headers?.get?.('content-length'));
          if (Number.isFinite(cl) && cl > 0) bytes += cl;
        }
        return { count: reqs.length, bytes };
      };
      const [sh, md, me] = await Promise.all([
        measureCache('walk-explorer-shell-v1'),
        measureCache('walk-explorer-models-v1'),
        measureCache('walk-explorer-media-v1'),
      ]);
      cacheSummary = {
        shellBytes: sh.bytes,
        modelBytes: md.bytes,
        mediaBytes: me.bytes,
        modelEntries: md.count,
      };
    }
  } catch {
    // Ignore cache inspection failure.
  }

  return { quota, usage, persisted, cacheSummary };
}

export async function requestPersistentDeviceStorage() {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore.
  }
  return false;
}
