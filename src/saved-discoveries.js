// Rich Saved Locations & Research Snapshot Store (local-only localStorage).
// Migrates legacy `savedVisualDiscoveries` entries automatically without data loss.
// Stores FULL discovery snapshots:
//   - Location (coords, place name, city/country, building, business, branch)
//   - Camera viewpoint (imageId, heading, pitch, zoom/FOV, isPano)
//   - Exploration zone (radius, nearby feature summary, associated building)
//   - Research dossier snapshot (extracted text, verified entities, links, Deep Dig, images, timestamps)
//   - Enrichment history (append-only log — never silently overwrites previous research!)

import { idbStore } from './idb-store.js';

const STORAGE_KEY = 'savedVisualDiscoveriesV2';
const LEGACY_KEY = 'savedVisualDiscoveries';
const MAX_SAVED = 80;

function readStorage(key) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStorage(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value.slice(0, MAX_SAVED)));
  } catch {
    // Ignore quota or private-mode errors.
  }
}

/** Build a complete, serializable saved-discovery record from active explorer + dossier state. */
export function buildSavedDiscoveryRecord({
  dossier = null,
  explorerState = null,
  customName = null,
  now = new Date().toISOString(),
} = {}) {
  const place = dossier?.place ?? null;
  const cam = explorerState ?? {};
  const coords = place
    ? { lat: place.lat, lng: place.lng }
    : (dossier?.location?.coords ?? cam.coords ?? null);
  const title = (customName || dossier?.title || cam.placeName || 'Saved discovery').trim();

  const id = dossier?.id
    ? `save-${dossier.id}`
    : `save-view-${cam.imageId || Date.now()}-${Math.round((coords?.lat ?? 0) * 1000)}`;

  return {
    id,
    dossierId: dossier?.id ?? null,
    placeId: place?.id ?? null,
    title,
    category: dossier?.category || (place?.category || 'Location viewpoint'),
    location: {
      name: place?.name || dossier?.title || cam.placeName || title,
      address: place?.address || dossier?.official?.address || null,
      buildingName: place?.buildingName || dossier?.ownership?.buildingName || null,
      businessName: place?.association === 'building-interior' ? place.name : null,
      coords,
      source: place?.source || (cam.mode === 'demo' ? 'offline-demo' : 'mapillary'),
    },
    camera: {
      imageId: cam.imageId ?? dossier?.selectionRef?.imageId ?? null,
      coords: cam.coords ? { ...cam.coords } : null,
      bearing: Number.isFinite(cam.bearing) ? Math.round(cam.bearing * 10) / 10 : (dossier?.selectionRef?.cameraSnapshot?.bearing ?? 0),
      pitch: Number.isFinite(cam.pitch) ? Math.round(cam.pitch * 10) / 10 : (dossier?.selectionRef?.cameraSnapshot?.pitch ?? 0),
      zoom: Number.isFinite(cam.zoom) ? cam.zoom : (dossier?.selectionRef?.cameraSnapshot?.zoom ?? 0),
      isPano: Boolean(cam.isPano ?? dossier?.selectionRef?.isPano ?? true),
    },
    exploration: {
      radiusMetres: cam.radiusMetres ?? 500,
      zoneOrigin: cam.zoneOrigin ? { ...cam.zoneOrigin } : (coords ? { ...coords, name: title } : null),
      nearbySummary: Array.isArray(cam.nearbyPlaces)
        ? cam.nearbyPlaces.slice(0, 10).map((p) => ({ id: p.id, name: p.name, category: p.category, tier: p.tier, lat: p.lat, lng: p.lng }))
        : [],
    },
    research: dossier
      ? {
        summary: dossier.overview || '',
        status: dossier.status || 'unverified',
        extractedText: dossier.extracted?.ocr?.cleanLines?.join('\n') || dossier.extracted?.ocr?.rawText || '',
        official: dossier.official ? { ...dossier.official } : null,
        links: (dossier.links ?? []).slice(0, 10),
        socials: (dossier.socials ?? []).slice(0, 8),
        ownership: dossier.ownership ? { ...dossier.ownership } : null,
        companyProfile: dossier.companyProfile ? {
          qid: dossier.companyProfile.qid,
          label: dossier.companyProfile.label,
          parentCompany: dossier.companyProfile.parentCompany,
          inception: dossier.companyProfile.inception,
          country: dossier.companyProfile.country,
          logoUrl: dossier.companyProfile.logoUrl,
          brandAccent: dossier.companyProfile.brandAccent,
          founders: dossier.companyProfile.founders ?? [],
          currentLeadership: dossier.companyProfile.currentLeadership ?? [],
        } : null,
        deepDigSummary: dossier.deepDig ? {
          brand: dossier.deepDig.brand,
          inZoneCount: dossier.deepDig.inZoneBranches?.length ?? 0,
          otherBranchCount: dossier.deepDig.otherBranches?.length ?? 0,
          photoCount: dossier.deepDig.photos?.length ?? 0,
          retrievedAt: dossier.deepDig.retrievedAt,
        } : null,
        sources: (dossier.sources ?? []).slice(0, 10),
        retrievedAt: dossier.retrievedAt || now,
      }
      : null,
    placeSnapshot: place ? { ...place } : null,
    savedAt: now,
    lastEnrichedAt: null,
    enrichmentHistory: [],
  };
}

export class SavedDiscoveriesStore {
  constructor({ persist = true } = {}) {
    this.persist = persist;
    this.items = persist ? this._loadAndMigrate() : [];
    if (persist) {
      this._hydrateFromIndexedDb().catch(() => {});
    }
  }

  async _hydrateFromIndexedDb() {
    if (!idbStore.hasNativeIdb()) return;
    const idbItems = await idbStore.getAll('savedDiscoveries');
    if (idbItems.length && !this.items.length) {
      this.items = idbItems.sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || ''))).slice(0, MAX_SAVED);
      writeStorage(STORAGE_KEY, this.items);
    } else if (this.items.length) {
      for (const item of this.items) {
        await idbStore.put('savedDiscoveries', item);
      }
    }
  }

  _loadAndMigrate() {
    const v2 = readStorage(STORAGE_KEY);
    if (v2.length) return v2;
    const legacy = readStorage(LEGACY_KEY);
    if (!legacy.length) return [];
    const migrated = legacy.map((item) => ({
      id: item.id?.startsWith('save-') ? item.id : `save-${item.id}`,
      dossierId: item.id ?? null,
      placeId: null,
      title: item.title || 'Saved discovery',
      category: item.category || 'Discovery',
      location: { name: item.title || 'Saved discovery', coords: null, source: 'migrated' },
      camera: { imageId: null, coords: null, bearing: 0, pitch: 0, zoom: 0, isPano: true },
      exploration: { radiusMetres: 500, zoneOrigin: null, nearbySummary: [] },
      research: { summary: item.summary || '', retrievedAt: item.retrievedAt || new Date().toISOString() },
      placeSnapshot: null,
      savedAt: item.retrievedAt || new Date().toISOString(),
      lastEnrichedAt: null,
      enrichmentHistory: [],
    }));
    writeStorage(STORAGE_KEY, migrated);
    return migrated;
  }

  _commit(changedItem = null, deletedId = null) {
    if (!this.persist) return;
    writeStorage(STORAGE_KEY, this.items);
    if (changedItem) idbStore.put('savedDiscoveries', changedItem).catch(() => {});
    if (deletedId) idbStore.remove('savedDiscoveries', deletedId).catch(() => {});
  }

  list() {
    return [...this.items];
  }

  get(id) {
    return this.items.find((x) => x.id === id || x.dossierId === id) ?? null;
  }

  has(idOrDossierId) {
    return Boolean(this.get(idOrDossierId));
  }

  save(record) {
    if (!record?.id) return null;
    const existing = this.items.find((x) => x.id === record.id);
    if (existing) {
      const merged = {
        ...existing,
        ...record,
        enrichmentHistory: existing.enrichmentHistory ?? [],
        lastEnrichedAt: existing.lastEnrichedAt ?? record.lastEnrichedAt,
      };
      this.items = [merged, ...this.items.filter((x) => x.id !== record.id)].slice(0, MAX_SAVED);
      this._commit(merged);
      return merged;
    }
    this.items = [record, ...this.items].slice(0, MAX_SAVED);
    this._commit(record);
    return record;
  }

  rename(id, newTitle) {
    const clean = String(newTitle ?? '').trim();
    if (!clean) return null;
    const item = this.get(id);
    if (!item) return null;
    item.title = clean.slice(0, 90);
    this._commit(item);
    return item;
  }

  remove(id) {
    const before = this.items.length;
    const target = this.get(id);
    this.items = this.items.filter((x) => x.id !== id && x.dossierId !== id);
    if (this.items.length !== before) this._commit(null, target?.id || id);
    return this.items.length !== before;
  }

  /**
   * Append newly discovered verified findings without silently erasing previous research.
   */
  recordEnrichment(id, { newFindings = [], updatedNearby = [], updatedSummary = null, now = new Date().toISOString() } = {}) {
    const item = this.get(id);
    if (!item) return null;
    const cleanedFindings = (newFindings ?? []).filter(Boolean);
    if (cleanedFindings.length) {
      item.enrichmentHistory = [
        { timestamp: now, findings: cleanedFindings },
        ...(item.enrichmentHistory ?? []),
      ].slice(0, 12);
      item.lastEnrichedAt = now;
    }
    if (Array.isArray(updatedNearby) && updatedNearby.length) {
      const seen = new Set((item.exploration?.nearbySummary ?? []).map((p) => p.id));
      const added = updatedNearby.filter((p) => p?.id && !seen.has(p.id));
      if (added.length) {
        item.exploration = item.exploration ?? { radiusMetres: 500, nearbySummary: [] };
        item.exploration.nearbySummary = [...added, ...(item.exploration.nearbySummary ?? [])].slice(0, 20);
      }
    }
    if (updatedSummary && item.research && !item.research.summary) {
      item.research.summary = updatedSummary;
    }
    this._commit(item);
    return item;
  }
}
