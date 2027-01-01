// User Geolocation Permission & Approximate Region Resolver.
// Rules:
//   - NEVER requests geolocation automatically on page load.
//   - NEVER requests camera or microphone permissions.
//   - Presents a clear pre-permission explanation before invoking navigator.geolocation.
//   - Respects browser denial gracefully without repeated nagging.
//   - Resolves approximate city/country cleanly via CORS-enabled Photon reverse lookup.

import { loadPreference, savePreference } from './config.js';
import { fetchWithTimeout } from './search-intel.js';

const GEO_PREF_KEY = 'walk.geolocation.state';
const GEO_REGION_KEY = 'walk.geolocation.region';

export class LocationPermissionService {
  constructor({
    nav = globalThis.navigator,
    fetchFn = globalThis.fetch,
  } = {}) {
    this.nav = nav;
    this.fetchFn = fetchFn;
    this.state = loadPreference(GEO_PREF_KEY, 'prompt'); // 'prompt' | 'granted' | 'denied' | 'unavailable'
    this.region = this._loadRegion();
  }

  _loadRegion() {
    try {
      const raw = loadPreference(GEO_REGION_KEY, '');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _saveRegion(region) {
    this.region = region;
    try {
      if (region) savePreference(GEO_REGION_KEY, JSON.stringify(region));
    } catch {}
  }

  isSupported() {
    return Boolean(this.nav?.geolocation?.getCurrentPosition);
  }

  async checkPermissionStatus() {
    if (!this.isSupported()) {
      this.state = 'unavailable';
      return this.state;
    }
    try {
      if (this.nav?.permissions?.query) {
        const res = await this.nav.permissions.query({ name: 'geolocation' });
        if (res?.state === 'granted' || res?.state === 'denied' || res?.state === 'prompt') {
          this.state = res.state;
          savePreference(GEO_PREF_KEY, this.state);
        }
      }
    } catch {}
    return this.state;
  }

  /**
   * Request approximate browser location ONLY after explicit user consent.
   * Returns `{ ok, state, coords, region, message }`.
   */
  async requestCurrentLocation({ timeoutMs = 8000 } = {}) {
    if (!this.isSupported()) {
      this.state = 'unavailable';
      savePreference(GEO_PREF_KEY, 'unavailable');
      return { ok: false, state: 'unavailable', coords: null, region: null, message: 'Location services are unavailable in this browser.' };
    }

    try {
      const position = await new Promise((resolve, reject) => {
        this.nav.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          timeout: timeoutMs,
          maximumAge: 10 * 60 * 1000,
        });
      });
      const lat = Number(position?.coords?.latitude);
      const lng = Number(position?.coords?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return { ok: false, state: 'unavailable', coords: null, region: null, message: 'Could not read valid coordinates.' };
      }

      this.state = 'granted';
      savePreference(GEO_PREF_KEY, 'granted');
      const region = await this.resolveApproximateRegion({ lat, lng }).catch(() => ({
        lat,
        lng,
        city: null,
        country: null,
        label: `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
      }));
      this._saveRegion(region);
      return { ok: true, state: 'granted', coords: { lat, lng }, region, message: `Local search prioritised near ${region.label}.` };
    } catch (err) {
      const denied = err?.code === 1; // GeolocationPositionError.PERMISSION_DENIED
      this.state = denied ? 'denied' : 'unavailable';
      savePreference(GEO_PREF_KEY, this.state);
      return {
        ok: false,
        state: this.state,
        coords: null,
        region: this.region,
        message: denied
          ? 'Location access was declined. You can still search any city or landmark anywhere in the world.'
          : 'Could not determine your area right now. Global search remains fully available.',
      };
    }
  }

  /** Resolve approximate city & country from coordinates without storing precise street logs. */
  async resolveApproximateRegion({ lat, lng }) {
    const url = new URL('https://photon.komoot.io/reverse');
    url.search = new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      lang: 'en',
    });
    const res = await fetchWithTimeout(this.fetchFn, url, { timeoutMs: 4500 });
    if (!res.ok) throw new Error('Reverse geocoding unavailable');
    const json = await res.json();
    const p = json?.features?.[0]?.properties ?? {};
    const city = p.city || p.town || p.state || p.county || null;
    const country = p.country || null;
    const label = [city, country].filter(Boolean).join(', ') || `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
    return {
      lat,
      lng,
      city,
      country,
      countryCode: p.countrycode || null,
      label,
      obtainedAt: new Date().toISOString(),
    };
  }

  clearLocation() {
    this.region = null;
    this.state = 'prompt';
    savePreference(GEO_PREF_KEY, 'prompt');
    savePreference(GEO_REGION_KEY, '');
  }
}

export const locationService = new LocationPermissionService();
