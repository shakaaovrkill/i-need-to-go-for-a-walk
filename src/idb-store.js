// Structured IndexedDB Persistence & Model Manifest Store (`walk_explorer_db`).
// Provides durable storage for:
//   - savedLocations, savedDiscoveries (auto-migrated from localStorage without data loss)
//   - businessProfiles (verified company intel & cached verified logo URLs)
//   - buildingData, researchHistory, imageMetadata, preferences
//   - modelManifests (versioned AI model cache verification records)
// Works cleanly in Node tests or private browsing via graceful in-memory fallback.

export const IDB_NAME = 'walk_explorer_db';
export const IDB_VERSION = 1;
export const IDB_STORES = Object.freeze([
  'savedLocations',
  'savedDiscoveries',
  'businessProfiles',
  'buildingData',
  'researchHistory',
  'imageMetadata',
  'preferences',
  'modelManifests',
]);

export class StructuredIdbStore {
  constructor({ dbName = IDB_NAME, version = IDB_VERSION, idbFactory = null } = {}) {
    this.dbName = dbName;
    this.version = version;
    this.idbFactory = idbFactory;
    this._dbPromise = null;
    this._mem = new Map(IDB_STORES.map((s) => [s, new Map()]));
  }

  hasNativeIdb() {
    const factory = this.idbFactory === undefined ? globalThis.indexedDB : (this.idbFactory ?? globalThis.indexedDB);
    return typeof factory?.open === 'function';
  }

  open() {
    return this._open();
  }

  async _open() {
    const factory = this.idbFactory === null ? globalThis.indexedDB : this.idbFactory;
    if (typeof factory?.open !== 'function') return null;
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve) => {
      try {
        const req = factory.open(this.dbName, this.version);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const storeName of IDB_STORES) {
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName, { keyPath: 'id' });
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this._dbPromise;
  }

  async put(storeName, record) {
    if (!record || !record.id) return null;
    const item = { ...record, updatedAt: record.updatedAt || new Date().toISOString() };
    this._mem.get(storeName)?.set(item.id, item);

    const db = await this._open();
    if (!db) return item;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(item);
        tx.oncomplete = () => resolve(item);
        tx.onerror = () => resolve(item);
      } catch {
        resolve(item);
      }
    });
  }

  async get(storeName, id) {
    if (!id) return null;
    const db = await this._open();
    if (!db) return this._mem.get(storeName)?.get(id) ?? null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(id);
        req.onsuccess = () => resolve(req.result ?? this._mem.get(storeName)?.get(id) ?? null);
        req.onerror = () => resolve(this._mem.get(storeName)?.get(id) ?? null);
      } catch {
        resolve(this._mem.get(storeName)?.get(id) ?? null);
      }
    });
  }

  async getAll(storeName) {
    const db = await this._open();
    if (!db) return [...(this._mem.get(storeName)?.values() ?? [])];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([...(this._mem.get(storeName)?.values() ?? [])]);
      } catch {
        resolve([...(this._mem.get(storeName)?.values() ?? [])]);
      }
    });
  }

  async remove(storeName, id) {
    if (!id) return false;
    this._mem.get(storeName)?.delete(id);
    const db = await this._open();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  /** Clear a non-user store cleanly (e.g. `modelManifests` or `businessProfiles`) without ever touching `savedDiscoveries`. */
  async clearStore(storeName) {
    if (storeName === 'savedDiscoveries' || storeName === 'savedLocations') {
      throw new Error(`Refusing bulk clear on user store "${storeName}".`);
    }
    this._mem.get(storeName)?.clear();
    const db = await this._open();
    if (!db) return true;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }
}

export const idbStore = new StructuredIdbStore();
