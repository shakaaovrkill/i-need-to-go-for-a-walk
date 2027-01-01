// Central Visual Intelligence & Real-World Research Engine (v2 — Contextual & Evidence-Verified).
// Implements the 5-stage tiered pipeline:
//   STAGE A: Lightweight recognition (Mapillary detections, QR scan, crop quality, multi-scale OCR)
//   STAGE B: Contextual expansion & evidence graph (palette matching, domain-to-text links,
//            incomplete-selection recovery, "Did you mean?" suggestions)
//   STAGE C: Optional lazy on-device visual reasoning hook (Transformers.js v3 WebGPU / WASM fallback,
//            only invoked if user explicitly asks — never blocks or downloads at launch)
//   STAGE D: Context-aware public research (OSM + Wikidata + Wikipedia origin=* using combined queries)
//   STAGE E: Strict result verification & 6-dimension separated confidence scoring
//
// Privacy & Integrity:
//   - Never identifies individuals, vehicle owners, or licence plates.
//   - Never inflates entity certainty from a high OCR score.
//   - Never dumps generic topic results as if they identified an advertisement.
import {
  detectHardwareProfile,
  fuseEngineOutputs,
  runMultiModelOrchestration,
} from './ai-orchestrator.js';
import { CONFIG } from './config.js';
import {
  buildContextAwareQueries,
  buildContextualEvidenceGraph,
  computeSeparatedConfidence,
  verifyResultAgainstEvidence,
} from './context-graph.js';
import {
  buildOrderingAndServiceLinks,
  detectBrandName,
  fetchRichCompanyProfile,
  resolveBusinessLogoCandidates,
  resolveKnownBrandQid,
  resolveVerifiedBrandAccent,
  runDeepDig,
} from './business-intel.js';
import { findDetectionsInSelection } from './detections.js';
import { bearingBetweenLngLat, haversineMetres, shortestAngleDelta } from './geo.js';
import { buildImageRepresentationBundle, sliceEquirectangularRegion } from './image-pipeline.js';
import { fetchImageDetails } from './imagery.js';
import { LearningStore } from './learning-store.js';
import {
  computeExpandedScanRegions,
  extractTextEntities,
  loadCorsImage,
  paletteFromCanvas,
  runLocalOcr,
  scanQrCodes,
  sliceCanvasRegion,
  validateExtractedUrl,
} from './ocr.js';
import { runPaddleOcr } from './paddle-ocr.js';
import { SavedDiscoveriesStore, buildSavedDiscoveryRecord } from './saved-discoveries.js';
import { buildStructuredVehicleResearch } from './vehicle-engine.js';
import { assessVlmCompatibility, runFlorence2Analysis, runQwen3VlAnalysis } from './vlm-engine.js';

export const SubjectCategory = Object.freeze({
  Building: 'Building',
  Hotel: 'Hotel',
  Bank: 'Bank',
  Government: 'Government institution',
  Landmark: 'Landmark',
  Business: 'Business',
  Restaurant: 'Restaurant',
  Billboard: 'Billboard',
  Advertisement: 'Advertisement',
  Signboard: 'Signboard',
  Vehicle: 'Vehicle',
  Unknown: 'Unknown object',
});

export const SourceClass = Object.freeze({
  Official: 'Official source',
  Government: 'Government source',
  Registry: 'Public registry',
  GeoDataset: 'Open geographical dataset',
  ThirdParty: 'Reputable third-party source',
  Unverified: 'Unverified reference',
});

const SAVED_KEY = 'savedVisualDiscoveries';
const RESEARCH_CACHE_TTL_MS = 30 * 60 * 1000;

const VEHICLE_BRANDS = [
  { brand: 'Mercedes-Benz', re: /\b(mercedes|benz|amg|c-?class|e-?class|s-?class|g-?class|gle|glc|gls|sprinter)\b/i, url: 'https://www.mercedes-benz.com' },
  { brand: 'Toyota', re: /\b(toyota|land\s*cruiser|prado|corolla|camry|rav4|hilux|harrier|vitz|alphard|hiace)\b/i, url: 'https://www.toyota.com' },
  { brand: 'BMW', re: /\b(bmw|x[1-7]|m[2-8]|3\s*series|5\s*series|7\s*series)\b/i, url: 'https://www.bmw.com' },
  { brand: 'Volkswagen', re: /\b(volkswagen|vw|golf|passat|tiguan|touareg|polo|amarok)\b/i, url: 'https://www.vw.com' },
  { brand: 'Nissan', re: /\b(nissan|patrol|x-?trail|navara|qashqai|juke|note|altima)\b/i, url: 'https://www.nissan-global.com' },
  { brand: 'Honda', re: /\b(honda|civic|accord|cr-?v|hr-?v|fit|jazz|pilot)\b/i, url: 'https://global.honda' },
  { brand: 'Land Rover', re: /\b(land\s*rover|range\s*rover|defender|discovery|evoque)\b/i, url: 'https://www.landrover.com' },
  { brand: 'Ford', re: /\b(ford|ranger|f-?150|mustang|explorer|transit|focus|escape)\b/i, url: 'https://www.ford.com' },
  { brand: 'Subaru', re: /\b(subaru|forester|outback|impreza|wrx|xv|crosstrek)\b/i, url: 'https://www.subaru.com' },
  { brand: 'Audi', re: /\b(audi|q[2-8]|a[1-8]|e-?tron)\b/i, url: 'https://www.audi.com' },
  { brand: 'Hyundai', re: /\b(hyundai|tucson|santa\s*fe|elantra|kona|palisade)\b/i, url: 'https://www.hyundai.com' },
  { brand: 'Kia', re: /\b(kia|sportage|sorento|seltos|cerato|carnival)\b/i, url: 'https://www.kia.com' },
  { brand: 'Lexus', re: /\b(lexus|rx\d+|lx\d+|nx\d+|es\d+|is\d+)\b/i, url: 'https://www.lexus.com' },
  { brand: 'Tesla', re: /\b(tesla|model\s*[s3xy]|cybertruck)\b/i, url: 'https://www.tesla.com' },
  { brand: 'Isuzu', re: /\b(isuzu|d-?max|mux|npr|elf)\b/i, url: 'https://www.isuzu.co.jp' },
  { brand: 'Mitsubishi', re: /\b(mitsubishi|pajero|outlander|l200|triton|lancer)\b/i, url: 'https://www.mitsubishi-motors.com' },
  { brand: 'Porsche', re: /\b(porsche|cayenne|macan|panamera|911|taycan)\b/i, url: 'https://www.porsche.com' },
  { brand: 'Mazda', re: /\b(mazda|cx-?[359]|mazda\s*[236])\b/i, url: 'https://www.mazda.com' },
  { brand: 'Volvo', re: /\b(volvo|xc[469]0|s[69]0|v[69]0)\b/i, url: 'https://www.volvocars.com' },
  { brand: 'Jeep', re: /\b(jeep|wrangler|cherokee|compass|renegade)\b/i, url: 'https://www.jeep.com' },
];

/** Match an establishment in the active ExplorationZone closest to the selection's panoramic bearing. */
export function matchPlaceToSelection(selection, places = [], zone = null) {
  if (!selection?.imageCoords || !Array.isArray(places) || !places.length) return null;
  let best = null;
  let bestScore = Infinity;

  for (const place of places) {
    if (zone && !zone.contains(place)) continue;
    const dist = haversineMetres(selection.imageCoords, place);
    if (dist > 140) continue;
    const placeBearing = bearingBetweenLngLat(selection.imageCoords, place);
    const azDelta = Math.abs(shortestAngleDelta(selection.worldBearing, placeBearing));
    const maxAngle = Math.max(22, (selection.angularWidthDeg ?? 20) * 0.75 + 12);
    if (azDelta > maxAngle) continue;

    const score = azDelta * 2.1 + dist * 0.35 - (place.hasBuildingFootprint ? 10 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { place, distance: dist, bearing: placeBearing, azimuthDelta: azDelta };
    }
  }
  return best;
}

/** Classify the selected subject so it enters the right specialized research pipeline. */
export function classifySubject({ matchedPlace = null, detections = [], ocrEntities = null, contextGraph = null } = {}) {
  const detGroups = new Set(detections.map((d) => d.group));
  const intentCode = contextGraph?.intent?.code ?? '';
  const hasPromo = Boolean(ocrEntities?.promoKeywords?.length)
    || intentCode === 'tourism-campaign'
    || intentCode === 'restaurant-promo'
    || intentCode === 'commercial-advertising';
  const hasText = Boolean(ocrEntities?.lines?.length) || Boolean(contextGraph?.combinedText?.length);

  if (detGroups.has('billboard') || (hasPromo && (hasText || detGroups.has('sign')))) {
    const promoBlob = `${ocrEntities?.rawText ?? ''} ${(ocrEntities?.promoKeywords ?? []).join(' ')}`.toLowerCase();
    const looksRestaurantPromo = intentCode === 'restaurant-promo'
      || /\b(menu|coffee|caf[eé]|pizza|burger|happy hour|lunch|dinner|breakfast|drink|cocktail|grill|kitchen|restaurant|bistro|bakery|latte|espresso|food)\b/i.test(promoBlob);
    if (looksRestaurantPromo) {
      return { category: SubjectCategory.Advertisement, subType: 'restaurant-promo', reason: 'Detected promotional food/restaurant wording in context.' };
    }
    if (intentCode === 'tourism-campaign') {
      return { category: SubjectCategory.Billboard, subType: 'tourism-campaign', reason: 'Detected destination / tourism advertising campaign.' };
    }
    if (intentCode === 'financial-campaign') {
      return { category: SubjectCategory.Billboard, subType: 'financial-campaign', reason: 'Detected financial / banking advertising campaign.' };
    }
    return {
      category: detGroups.has('billboard') ? SubjectCategory.Billboard : SubjectCategory.Advertisement,
      subType: 'promotion',
      reason: detGroups.has('billboard') ? 'Billboard detected in selected region.' : 'Promotional wording detected across sign and context.',
    };
  }

  if (detGroups.has('vehicle') && (!matchedPlace || detections.every((d) => d.group === 'vehicle'))) {
    return {
      category: SubjectCategory.Vehicle,
      subType: detections.find((d) => d.group === 'vehicle')?.label ?? 'Vehicle',
      reason: 'Vehicle detected inside selected region.',
    };
  }

  if (detGroups.has('sign') && !matchedPlace) {
    return { category: SubjectCategory.Signboard, subType: 'sign', reason: 'Signage detected inside selected region.' };
  }

  if (matchedPlace) {
    const p = matchedPlace.place;
    const cat = String(p.category ?? '').toLowerCase();
    const nm = String(p.name ?? '').toLowerCase();
    if (p.tier === 'institution') {
      if (cat.includes('bank') || nm.includes('central bank') || nm.includes('bank of ')) {
        return { category: SubjectCategory.Bank, subType: 'institution', reason: `Matched public institution: ${p.name}.` };
      }
      return { category: SubjectCategory.Government, subType: 'institution', reason: `Matched public institution: ${p.name}.` };
    }
    if (cat.includes('hotel') || cat.includes('guest house') || cat.includes('hostel')) {
      return { category: SubjectCategory.Hotel, subType: 'hospitality', reason: `Matched nearby hotel: ${p.name}.` };
    }
    if (cat.includes('bank')) {
      return { category: SubjectCategory.Bank, subType: 'commercial', reason: `Matched nearby bank: ${p.name}.` };
    }
    if (cat.includes('restaurant') || cat.includes('café') || cat.includes('cafe') || cat.includes('bakery') || cat.includes('bar') || cat.includes('quick bite')) {
      return { category: SubjectCategory.Restaurant, subType: 'dining', reason: `Matched nearby dining venue: ${p.name}.` };
    }
    if (p.tier === 'landmark') {
      return { category: SubjectCategory.Landmark, subType: 'landmark', reason: `Matched major landmark: ${p.name}.` };
    }
    return { category: SubjectCategory.Business, subType: 'commercial', reason: `Matched nearby establishment: ${p.name}.` };
  }

  if (detGroups.has('building')) {
    return { category: SubjectCategory.Building, subType: 'unmatched-building', reason: 'Building facade detected; no matching named record in cached tiles.' };
  }
  if (hasText) {
    return { category: SubjectCategory.Signboard, subType: 'text-region', reason: 'Readable text found in selected region.' };
  }
  return { category: SubjectCategory.Unknown, subType: 'unknown', reason: 'Not enough clear detail or matching data to classify precisely.' };
}

/**
 * Enforce strict separation between the user's PRIMARY SELECTED SUBJECT and any nearby business popup.
 * A nearby establishment is ONLY promoted to `associatedBusiness` when real evidence links them
 * (matching brand/name words, domain, or headline overlap). Otherwise it stays `nearbyBusiness`.
 */
export function buildSubjectHierarchy({
  primaryTitle = 'Selected object',
  classification = null,
  coreOcr = null,
  matchedPlace = null,
  contextGraph = null,
} = {}) {
  const cleanLines = coreOcr?.cleanLines?.length
    ? coreOcr.cleanLines
    : (coreOcr?.rawText ? coreOcr.rawText.split(/\n+/).map((l) => l.trim()).filter(Boolean).slice(0, 4) : []);
  const place = matchedPlace?.place ?? null;
  let associatedBusiness = null;
  let nearbyBusiness = null;

  if (place) {
    const STOP = new Set(['the', 'and', 'for', 'are', 'with', 'ltd', 'inc', 'llc', 'plc', 'bar', 'new']);
    const placeTokens = String(place.name ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !STOP.has(t));
    const ocrBlob = `${cleanLines.join(' ')} ${contextGraph?.combinedText ?? ''}`.toLowerCase();
    const sharedWord = placeTokens.find((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(ocrBlob)) ?? null;
    const websiteDomain = place.website ? place.website.replace(/^https?:\/\/(www\.)?/, '').split('/')[0].toLowerCase() : null;
    const domainMatch = websiteDomain && ocrBlob.includes(websiteDomain.split('.')[0]);

    const isSignOrAd = classification?.category === SubjectCategory.Signboard
      || classification?.category === SubjectCategory.Billboard
      || classification?.category === SubjectCategory.Advertisement;

    if (!isSignOrAd || sharedWord || domainMatch) {
      associatedBusiness = {
        name: place.name,
        category: place.category,
        evidence: sharedWord
          ? `Matching name wording ("${sharedWord}") links this subject to ${place.name}.`
          : (domainMatch
            ? `Matching website reference links this subject to ${place.name}.`
            : 'Selected region directly corresponds to this mapped establishment.'),
        place,
      };
    } else {
      nearbyBusiness = {
        name: place.name,
        category: place.category,
        distanceMetres: Number.isFinite(matchedPlace?.distance) ? Math.round(matchedPlace.distance) : null,
        note: `${place.name} is geographically close, but no matching name/logo/domain confirms it owns the selected sign.`,
        place,
      };
    }
  }

  return {
    primarySubject: primaryTitle,
    subjectCategory: classification?.category ?? SubjectCategory.Unknown,
    visualEvidence: cleanLines.length ? cleanLines : ['Visual shape / image pixels inside selection'],
    surroundingContext: (contextGraph?.relatedElements ?? []).map((r) => r.text.slice(0, 90)),
    associatedBusiness,
    nearbyBusiness,
  };
}

/** Fast non-destructive preview classifier shown immediately after drawing a selection (before Research). */
export function previewSelectionSubject(selection, { detections = [], places = [], zone = null } = {}) {
  if (!selection) return { label: 'Selected region', isSegmented: false };
  const detGroups = new Set((detections ?? []).map((d) => d.group));
  const bb = selection.screenBbox;
  const aspect = bb ? (bb.width / Math.max(1, bb.height)) : 1;
  const matched = matchPlaceToSelection(selection, places, zone);

  if (detGroups.has('vehicle')) {
    const label = detections.find((d) => d.group === 'vehicle')?.label || 'Commercial vehicle';
    return { label: `Selected subject: ${label}`, isSegmented: true };
  }
  if (detGroups.has('billboard')) {
    return { label: 'Selected subject: Billboard', isSegmented: true };
  }
  if (detGroups.has('sign')) {
    return { label: 'Selected subject: Signboard', isSegmented: true };
  }
  // Wide flat wall-style rectangle likely indicates a sign rather than a whole building!
  if (bb && aspect >= 1.75 && bb.height < 180) {
    return { label: 'Selected subject: Sign / lettering', isSegmented: false };
  }
  if (matched?.place && bb && bb.height >= 180) {
    return { label: `Selected subject: Building façade (${matched.place.name})`, isSegmented: false };
  }
  return { label: 'Selected subject: Visual region', isSegmented: false };
}

/** Identify likely vehicle category, manufacturer, model, operator, and ad cues (never plates/owners). */
export function buildVehicleResearch(detections = [], ocrText = '', extra = {}) {
  return buildStructuredVehicleResearch({
    detections,
    ocrText,
    expandedText: extra.expandedText ?? '',
    ocrEntities: extra.ocrEntities ?? extractTextEntities(ocrText),
    visionLabels: extra.visionLabels ?? [],
    vlmCues: extra.vlmCues ?? [],
    learnedHint: extra.learnedHint ?? null,
    rawPassCount: extra.rawPassCount ?? 1,
  });
}

function extractWikidataSocials(claims = {}) {
  const defs = [
    ['P2002', 'X / Twitter', (v) => `https://x.com/${v}`],
    ['P2003', 'Instagram', (v) => `https://www.instagram.com/${v}`],
    ['P2013', 'Facebook', (v) => `https://www.facebook.com/${v}`],
    ['P4264', 'LinkedIn', (v) => `https://www.linkedin.com/company/${v}`],
    ['P2397', 'YouTube', (v) => `https://www.youtube.com/channel/${v}`],
  ];
  const out = [];
  for (const [prop, platform, build] of defs) {
    const val = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
    if (typeof val === 'string' && val.trim()) {
      const url = build(val.trim().replace(/^@/, ''));
      const check = validateExtractedUrl(url);
      if (check.valid) out.push({ platform, handle: val.trim(), url: check.url });
    }
  }
  return out;
}

const wikidataCache = new Map();
const wikiSearchCache = new Map();

/** Query Wikidata free public API (`origin=*`) for official metadata, socials, owner, and operator. */
export async function fetchWikidataProfile(queryOrId, { fetchFn = globalThis.fetch, signal, nowFn = () => Date.now() } = {}) {
  const key = String(queryOrId ?? '').trim().toLowerCase();
  if (!key || key.length < 3) return null;

  const cached = wikidataCache.get(key);
  if (cached && cached.expiresAt > nowFn()) return cached.value;

  try {
    let qid = /^Q\d+$/i.test(queryOrId) ? queryOrId.toUpperCase() : null;
    if (!qid) {
      const searchUrl = new URL(CONFIG.research.wikidataApi);
      searchUrl.search = new URLSearchParams({
        action: 'wbsearchentities',
        search: queryOrId,
        language: 'en',
        format: 'json',
        limit: '2',
        origin: '*',
      });
      const sRes = await fetchFn(searchUrl, { signal });
      if (!sRes.ok) return null;
      const sJson = await sRes.json();
      qid = sJson?.search?.[0]?.id ?? null;
    }
    if (!qid) {
      wikidataCache.set(key, { expiresAt: nowFn() + RESEARCH_CACHE_TTL_MS, value: null });
      return null;
    }

    const entUrl = new URL(CONFIG.research.wikidataApi);
    entUrl.search = new URLSearchParams({
      action: 'wbgetentities',
      ids: qid,
      props: 'labels|descriptions|claims',
      languages: 'en',
      format: 'json',
      origin: '*',
    });
    const eRes = await fetchFn(entUrl, { signal });
    if (!eRes.ok) return null;
    const eJson = await eRes.json();
    const entity = eJson?.entities?.[qid];
    if (!entity) return null;

    const claims = entity.claims ?? {};
    const rawSite = claims.P856?.[0]?.mainsnak?.datavalue?.value;
    const siteCheck = rawSite ? validateExtractedUrl(rawSite) : { valid: false };
    const inceptionRaw = claims.P571?.[0]?.mainsnak?.datavalue?.value?.time ?? '';
    const inceptionYear = inceptionRaw.match(/[+-](\d{4})/)?.[1] ?? null;

    const ownerIds = (claims.P127 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean).slice(0, 3);
    const operatorIds = (claims.P137 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean).slice(0, 3);
    const refIds = [...new Set([...ownerIds, ...operatorIds])];
    const labelsById = {};
    if (refIds.length > 0) {
      const lUrl = new URL(CONFIG.research.wikidataApi);
      lUrl.search = new URLSearchParams({
        action: 'wbgetentities',
        ids: refIds.join('|'),
        props: 'labels',
        languages: 'en',
        format: 'json',
        origin: '*',
      });
      const lRes = await fetchFn(lUrl, { signal });
      if (lRes.ok) {
        const lJson = await lRes.json();
        for (const id of refIds) {
          const val = lJson?.entities?.[id]?.labels?.en?.value;
          if (val) labelsById[id] = val;
        }
      }
    }

    const result = {
      qid,
      label: entity.labels?.en?.value ?? queryOrId,
      description: entity.descriptions?.en?.value ?? null,
      website: siteCheck.valid ? siteCheck.url : null,
      inception: inceptionYear,
      socials: extractWikidataSocials(claims),
      owners: ownerIds.map((id) => labelsById[id] || id),
      operators: operatorIds.map((id) => labelsById[id] || id),
      referenceUrl: `https://www.wikidata.org/wiki/${qid}`,
    };
    wikidataCache.set(key, { expiresAt: nowFn() + RESEARCH_CACHE_TTL_MS, value: result });
    return result;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return null;
  }
}

/** Query Wikipedia free search API (`origin=*`) for verified campaign/organisation articles. */
export async function searchWikipediaVerified(query, { fetchFn = globalThis.fetch, signal, nowFn = () => Date.now() } = {}) {
  const key = String(query ?? '').trim().toLowerCase();
  if (!key || key.length < 4) return [];
  const cached = wikiSearchCache.get(key);
  if (cached && cached.expiresAt > nowFn()) return cached.value;

  try {
    const url = new URL(CONFIG.research.wikipediaApi);
    url.search = new URLSearchParams({
      action: 'query',
      list: 'search',
      srsearch: query,
      srlimit: '4',
      format: 'json',
      origin: '*',
    });
    const res = await fetchFn(url, { signal });
    if (!res.ok) return [];
    const json = await res.json();
    const hits = (json?.query?.search ?? []).map((item) => ({
      title: String(item.title ?? ''),
      snippet: String(item.snippet ?? '').replace(/<[^>]+>/g, '').trim(),
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title ?? '').replace(/\s+/g, '_'))}`,
    }));
    wikiSearchCache.set(key, { expiresAt: nowFn() + RESEARCH_CACHE_TTL_MS, value: hits });
    return hits;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return [];
  }
}

function loadSavedList() {
  try {
    const raw = globalThis.localStorage?.getItem(SAVED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSavedList(list) {
  try {
    globalThis.localStorage?.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 60)));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function buildSpecificSearchLinks(queries = [], { isRestaurant = false, isInstitution = false } = {}) {
  const links = [];
  for (const item of queries.slice(0, 2)) {
    const q = encodeURIComponent(item.query);
    links.push({
      label: `Search: "${item.query}"`,
      url: `https://www.google.com/search?q=${q}`,
      type: `Context query (${item.specificity})`,
      isSearch: true,
    });
  }
  const topQ = queries[0]?.query;
  if (topQ && isRestaurant) {
    links.push({
      label: 'Search menu & reviews',
      url: `https://www.google.com/search?q=${encodeURIComponent(topQ + ' menu reviews')}`,
      type: 'Search link',
      isSearch: true,
    });
  }
  if (topQ && isInstitution) {
    links.push({
      label: 'Search official directory',
      url: `https://www.google.com/search?q=${encodeURIComponent(topQ + ' official site')}`,
      type: 'Search link',
      isSearch: true,
    });
  }
  return links;
}

export class ResearchEngine {
  constructor({
    token = '',
    fetchFn = globalThis.fetch,
    learningStore = new LearningStore(),
    savedStore = new SavedDiscoveriesStore(),
  } = {}) {
    this.token = token;
    this.fetchFn = fetchFn;
    this.learningStore = learningStore;
    this.savedStore = savedStore;
    this.hardware = detectHardwareProfile();
    this.vlmCompat = assessVlmCompatibility(this.hardware);
    this.cache = new Map();
    this.history = [];
    this.saved = this.savedStore.list();
  }

  setToken(token) {
    this.token = token;
  }

  recordCorrection(payload) {
    return this.learningStore?.recordCorrection(payload) ?? null;
  }

  _pushHistory(dossier) {
    this.history = [dossier, ...this.history.filter((d) => d.id !== dossier.id)].slice(0, 20);
  }

  getPrevious(currentId) {
    return this.history.find((d) => d.id !== currentId) ?? null;
  }

  isSaved(id) {
    return this.savedStore.has(id);
  }

  saveDiscovery({ dossier = null, explorerState = null, customName = null } = {}) {
    const rec = buildSavedDiscoveryRecord({ dossier, explorerState, customName });
    const saved = this.savedStore.save(rec);
    this.saved = this.savedStore.list();
    return saved;
  }

  renameSaved(id, newName) {
    const updated = this.savedStore.rename(id, newName);
    this.saved = this.savedStore.list();
    return updated;
  }

  removeSaved(id) {
    const ok = this.savedStore.remove(id);
    this.saved = this.savedStore.list();
    return ok;
  }

  toggleSaved(dossier, explorerState = null) {
    if (!dossier?.id) return false;
    if (this.isSaved(dossier.id)) {
      this.savedStore.remove(dossier.id);
      this.saved = this.savedStore.list();
      return false;
    }
    this.saveDiscovery({ dossier, explorerState });
    return true;
  }

  /** Run progressive Deep Dig research on any dossier. */
  async deepDig(dossier, { zone = null, allPlaces = [], signal, onProgress } = {}) {
    const result = await runDeepDig(dossier, {
      zone,
      allPlaces,
      fetchFn: this.fetchFn,
      signal,
      onProgress,
    });
    const enriched = {
      ...dossier,
      companyProfile: result.companyProfile || dossier.companyProfile || null,
      brandAccent: result.companyProfile?.brandAccent || dossier.brandAccent || resolveVerifiedBrandAccent(dossier.title),
      deepDig: result,
    };
    this._pushHistory(enriched);
    return enriched;
  }

  /** Fast dossier for a known building/place (cached OSM + optional Wikidata). */
  async researchKnownPlace(place, { signal, onProgress, enrichOnline = true } = {}) {
    if (!place) return null;
    const cacheKey = `place:${place.id}`;
    if (!enrichOnline && this.cache.has(cacheKey)) {
      const cached = this.cache.get(cacheKey);
      this._pushHistory(cached);
      return cached;
    }

    onProgress?.('Searching public records…');
    let wiki = null;
    let companyProfile = null;
    const brandName = place.brand || detectBrandName(place.name);
    const richLookupTarget = place.brandWikidata || resolveKnownBrandQid(place.name) || brandName || place.wikidata || null;
    if (enrichOnline && place.source !== 'offline-demo') {
      const [wd, rich] = await Promise.all([
        fetchWikidataProfile(place.wikidata || place.name, { fetchFn: this.fetchFn, signal }),
        richLookupTarget ? fetchRichCompanyProfile(richLookupTarget, { fetchFn: this.fetchFn, signal }) : Promise.resolve(null),
      ]);
      wiki = wd;
      companyProfile = rich;
    }

    const isInstitution = place.tier === 'institution';
    const isRestaurant = /restaurant|café|cafe|bakery|bar|quick bite/i.test(place.category ?? '');
    const cat = isInstitution
      ? (/bank/i.test(place.name) ? SubjectCategory.Bank : SubjectCategory.Government)
      : (/hotel/i.test(place.category ?? '') ? SubjectCategory.Hotel
        : isRestaurant ? SubjectCategory.Restaurant
          : (place.tier === 'landmark' ? SubjectCategory.Landmark : SubjectCategory.Business));

    const dossier = this._compilePlaceDossier({
      id: `place-${place.id}`,
      place,
      wiki,
      companyProfile,
      category: cat,
      isInstitution,
      isRestaurant,
      reason: place.source === 'offline-demo'
        ? 'Curated offline demo establishment.'
        : 'Matched from OpenStreetMap inside your active exploration zone.',
    });
    this.cache.set(cacheKey, dossier);
    this._pushHistory(dossier);
    return dossier;
  }

  /**
   * Full 5-stage contextual selection research pipeline.
   * Supports `scanMode` ('focused' | 'expanded' | 'full') and optional `overrideQuery`
   * (when user clicks "Did you mean...?" acceptance suggestion).
   */
  async researchSelection(selection, {
    sourceCanvas = null,
    cropError = null,
    places = [],
    zone = null,
    scanMode = CONFIG.scanner.defaultContextMode,
    overrideQuery = null,
    signal,
    onProgress,
  } = {}) {
    const retrievedAt = new Date().toISOString();
    const sources = [];
    const vpW = selection?.cameraSnapshot?.width || 1280;
    const vpH = selection?.cameraSnapshot?.height || 720;

    // STAGE A1: Always attempt to fetch native high-resolution Mapillary source photo
    // for BOTH flat images and 360° panoramas (prefer thumb_original_url on balanced/high hardware).
    let highResImg = null;
    if (this.token && selection?.imageId && !String(selection.imageId).startsWith('demo-')) {
      onProgress?.('Checking high-resolution source photo…');
      const details = await fetchImageDetails(this.token, selection.imageId, { signal });
      const candidateUrls = this.hardware.tier === 'low'
        ? [details?.thumb_2048_url, details?.thumb_original_url].filter(Boolean)
        : [details?.thumb_original_url, details?.thumb_2048_url].filter(Boolean);
      for (const url of [...new Set(candidateUrls)]) {
        try {
          highResImg = await loadCorsImage(url, { timeoutMs: url === details?.thumb_original_url ? 9000 : 12000 });
          if (highResImg) {
            sources.push({ label: 'Mapillary high-resolution source image', url, classification: SourceClass.GeoDataset });
            break;
          }
        } catch {
          highResImg = null;
        }
      }
    }

    // Build expanded contextual regions (core + expanded + directional bands: above/below/left/right).
    const regions = computeExpandedScanRegions(selection?.screenBbox, scanMode, vpW, vpH);

    // STAGE A2: Build strictly separated unmodified RGB crop representations (original vs display vs text vs object vs context).
    const imgBundle = buildImageRepresentationBundle({
      selection,
      sourceCanvas,
      highResImg,
      regions,
      viewportWidth: vpW,
      viewportHeight: vpH,
    });
    const usedHighRes = imgBundle.usedHighRes;
    const activeSource = usedHighRes ? highResImg : (sourceCanvas || highResImg);
    const cropOpts = usedHighRes ? { logicalWidth: vpW, logicalHeight: vpH } : {};

    let coreOcr = {
      ok: false,
      rawText: '',
      confidence: 0,
      confidenceLabel: 'unverified',
      words: [],
      entities: extractTextEntities(''),
      quality: null,
      passSummaries: [],
      agreementScore: 0,
      uncertainTokens: [],
      note: cropError || null,
    };
    let detections = [];
    let qrCodes = [];
    let visionLabels = [];
    let vlmResult = null;
    let engineStatus = [];
    let failedEngines = [];
    let expandedText = '';
    let expandedEntities = extractTextEntities('');
    let corePalette = imgBundle.palette;
    const surroundingBands = [];
    const disposables = [];

    try {
      const coreCrop = imgBundle.textCrop || imgBundle.selectionCrop;
      if (!coreCrop && !coreOcr.note && activeSource && regions) {
        coreOcr.note = 'Image pixels could not be read from this browser view; using spatial and public data sources.';
      }

      // HARDWARE-AWARE PARALLEL MULTI-ENGINE EXECUTION:
      //   Engine A: PaddleOCR PP-OCRv6 (small on balanced/high, tiny on low hardware)
      //   Engine B: Tesseract.js@5 (independent cross-check & recovery fallback)
      //   Engine C: Qwen3-VL-2B-Instruct (strictly opt-in via Deep Visual AI button)
      //   Engine D: Florence-2-base-ft (strictly opt-in via Deep Visual AI button)
      //   Engine E: Mapillary semantic detections + jsQR
      onProgress?.(`Running multi-model recognition (${this.hardware.tier} profile)…`);
      const orch = await runMultiModelOrchestration({
        hardware: this.hardware,
        signal,
        engines: [
          {
            id: 'detections',
            label: 'Mapillary semantic detections',
            enabled: Boolean(this.token && selection?.imageId),
            skipReason: 'No live Mapillary token/image',
            run: () => findDetectionsInSelection(this.token, selection?.imageId, selection?.basicBbox, { signal }),
          },
          {
            id: 'qr',
            label: 'QR scanner (jsQR)',
            enabled: Boolean(coreCrop),
            skipReason: 'No readable image crop',
            run: () => scanQrCodes(coreCrop),
          },
          {
            id: 'paddleOcr',
            label: `PaddleOCR PP-OCRv6 (${this.hardware.tier === 'low' ? 'tiny' : 'small'})`,
            enabled: Boolean(coreCrop),
            skipReason: 'No readable image crop',
            run: () => runPaddleOcr(coreCrop, { hardware: this.hardware, signal, onProgress }),
          },
          {
            id: 'tesseractOcr',
            label: 'Tesseract.js (cross-check OCR)',
            enabled: Boolean(coreCrop),
            skipReason: 'No readable image crop',
            run: () => runLocalOcr(coreCrop, { multiScale: true, signal, onProgress }),
          },
          {
            id: 'qwen3vl',
            label: 'Qwen3-VL-2B (opt-in VLM)',
            enabled: false,
            skipReason: this.vlmCompat.qwen3vl.eligible ? 'Opt-in only (click Deep Visual AI)' : this.vlmCompat.qwen3vl.reason,
            run: async () => null,
          },
          {
            id: 'florence2',
            label: 'Florence-2-base-ft (opt-in VLM)',
            enabled: false,
            skipReason: this.vlmCompat.florence2.eligible ? 'Opt-in only (click Deep Visual AI)' : this.vlmCompat.florence2.reason,
            run: async () => null,
          },
        ],
      });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      const fused = fuseEngineOutputs(orch);
      detections = fused.detections;
      qrCodes = fused.qrCodes;
      visionLabels = fused.visionLabels;
      vlmResult = fused.vlm;
      engineStatus = fused.engineStatus;
      failedEngines = fused.failedEngines;
      if (fused.ocr) {
        coreOcr = fused.ocr;
        if (coreOcr.bestPass) this.learningStore?.recordOcrPassWin(coreOcr.bestPass);
      } else if (failedEngines.some((e) => e.id === 'paddleOcr' || e.id === 'tesseractOcr')) {
        coreOcr.note = 'Local text readers could not finish (offline or blocked CDN); other engines continued.';
      }
      if (detections.length) {
        sources.push({ label: 'Mapillary semantic detections', url: 'https://www.mapillary.com', classification: SourceClass.GeoDataset });
      }

      if (activeSource && regions && coreCrop && (scanMode !== 'focused' || coreOcr.rawText.length < 10)) {
        onProgress?.('Scanning surrounding context…');
        const expCrop = imgBundle.contextCrop || sliceCanvasRegion(activeSource, regions.expanded, { ...cropOpts, scale: 1.0, maxDim: 1450 });
        if (expCrop && expCrop !== imgBundle.contextCrop) disposables.push(expCrop);
        if (expCrop) {
          try {
            const expOcr = await runLocalOcr(expCrop, { multiScale: false, signal });
            expandedText = expOcr.rawText;
            expandedEntities = expOcr.entities;
          } catch (err) {
            if (err?.name === 'AbortError') throw err;
          }
        }

        // Check directional neighbouring bands (above/below) for palette + domain/campaign links.
        for (const band of regions.bands.filter((b) => b.position === 'above' || b.position === 'below')) {
          let bCrop = null;
          if (usedHighRes && selection?.basicBbox && selection?.isPano && highResImg) {
            const spanY = Math.max(0.02, selection.basicBbox.maxY - selection.basicBbox.minY);
            const bandBox = band.position === 'above'
              ? {
                ...selection.basicBbox,
                minY: Math.max(0, selection.basicBbox.minY - spanY * 0.95),
                maxY: selection.basicBbox.minY,
              }
              : {
                ...selection.basicBbox,
                minY: selection.basicBbox.maxY,
                maxY: Math.min(1, selection.basicBbox.maxY + spanY * 0.95),
              };
            if (bandBox.maxY - bandBox.minY >= 0.01) {
              bCrop = sliceEquirectangularRegion(highResImg, bandBox, { scale: 1.5, maxDim: 1100 });
            }
          } else if (!usedHighRes && sourceCanvas) {
            bCrop = sliceCanvasRegion(sourceCanvas, band, {
              logicalWidth: vpW,
              logicalHeight: vpH,
              scale: 1.15,
              maxDim: 1000,
            });
          }
          if (!bCrop) continue;
          disposables.push(bCrop);
          const bPalette = paletteFromCanvas(bCrop);
          let bOcrText = '';
          let bEntities = extractTextEntities('');
          try {
            const bOcr = await runLocalOcr(bCrop, { multiScale: false, signal });
            bOcrText = bOcr.rawText;
            bEntities = bOcr.entities;
          } catch (err) {
            if (err?.name === 'AbortError') throw err;
          }
          if (bOcrText.trim()) {
            surroundingBands.push({
              id: band.id,
              position: band.position,
              text: bOcrText,
              entities: bEntities,
              palette: bPalette,
            });
          }
        }
      }
    } finally {
      for (const c of disposables) {
        c.width = 0;
        c.height = 0;
      }
      imgBundle.dispose();
    }

    if (coreOcr.ok && coreOcr.rawText) {
      sources.push({ label: `Multi-engine OCR (${coreOcr.engine || coreOcr.bestPass})`, url: null, classification: SourceClass.Unverified });
    }
    if (qrCodes.length) {
      sources.push({ label: 'Local QR scan (jsQR)', url: null, classification: SourceClass.Unverified });
    }

    // Match nearest building/establishment aligned with selection's panoramic bearing.
    const matched = matchPlaceToSelection(selection, places, zone);

    // STAGE B (pure reasoning): Assemble Contextual Evidence Graph.
    const contextGraph = buildContextualEvidenceGraph({
      coreText: coreOcr.rawText,
      expandedText,
      coreEntities: coreOcr.entities,
      expandedEntities,
      corePalette,
      surroundingBands,
      detections,
      matchedPlace: matched,
      selectionBasicBbox: selection?.basicBbox,
      scanMode,
    });

    const classification = classifySubject({
      matchedPlace: matched,
      detections,
      ocrEntities: coreOcr.entities,
      contextGraph,
    });
    const subjectHierarchy = buildSubjectHierarchy({
      primaryTitle: coreOcr.cleanLines?.[0] || coreOcr.entities?.brandCandidates?.[0] || classification.category,
      classification,
      coreOcr,
      matchedPlace: matched,
      contextGraph,
    });
    // CRITICAL PART 1.2: If user selected a sign/text object, DO NOT substitute a nearby shop
    // unless real evidence (matching name/logo/domain) links them!
    const effectiveMatched = (subjectHierarchy.associatedBusiness?.place)
      ? matched
      : ((classification.category === SubjectCategory.Signboard || classification.category === SubjectCategory.Billboard || classification.category === SubjectCategory.Advertisement)
        ? null
        : matched);

    const locationLabel = zone?.origin?.shortName || zone?.origin?.name || null;
    const queries = overrideQuery
      ? [{ query: overrideQuery, reason: 'Accepted suggested subject', specificity: 'high' }, ...buildContextAwareQueries(contextGraph, { locationName: locationLabel })]
      : buildContextAwareQueries(contextGraph, { locationName: locationLabel });

    // STAGE D & E: Context-aware public research + strict verification against evidence!
    onProgress?.('Searching & verifying public sources…');
    let dossier;

    if (classification.category === SubjectCategory.Vehicle) {
      const learnedHint = this.learningStore?.findMatchingHint({ text: contextGraph.combinedText || coreOcr.rawText, kind: 'vehicle' });
      const vehicle = buildVehicleResearch(detections, coreOcr.rawText, {
        expandedText,
        ocrEntities: coreOcr.entities,
        visionLabels,
        learnedHint,
        rawPassCount: coreOcr.passSummaries?.length || 1,
      });
      const confidence = computeSeparatedConfidence({
        ocrConfidence: coreOcr.confidence,
        ocrReadable: Boolean(coreOcr.rawText),
        detectionMatch: detections.some((d) => d.group === 'vehicle'),
        relationshipScore: vehicle.categoryConfidence / 100,
        hasRelatedElements: Boolean(vehicle.businessAd || vehicle.operator),
        entityMatchScore: vehicle.manufacturer ? 0.72 : (vehicle.operator ? 0.62 : (vehicle.category !== 'Vehicle' && vehicle.category !== 'Car' ? 0.56 : 0.2)),
        hasVerifiedEntity: Boolean(vehicle.manufacturer || vehicle.operator),
        sourceClass: vehicle.manufacturer ? 'official' : (vehicle.operator ? 'third-party' : 'unverified'),
      });
      const overviewParts = [];
      overviewParts.push(`Category: ${vehicle.category}${vehicle.categoryEvidence?.length ? ` (${vehicle.categoryEvidence[0]})` : ''}.`);
      if (vehicle.operator) overviewParts.push(`Operator/service: ${vehicle.operator.name} (tracked separately from the manufacturer).`);
      if (vehicle.businessAd?.products?.length) overviewParts.push(`Visible offerings: ${vehicle.businessAd.products.join(', ')}.`);
      overviewParts.push('Licence plates and owner details are never extracted.');

      dossier = {
        id: `sel-${selection.id}`,
        title: vehicle.name,
        category: vehicle.category || SubjectCategory.Vehicle,
        status: confidence.overallStatus,
        confidence,
        overview: overviewParts.join(' '),
        identification: { name: vehicle.name, category: vehicle.category, confidence: vehicle.confidence, reason: classification.reason },
        extracted: { ocr: coreOcr, qrCodes },
        contextGraph,
        location: locationLabel ? { photographedNear: locationLabel, coords: selection?.imageCoords ?? null } : null,
        official: { website: vehicle.links.find((l) => !l.isSearch)?.url || null },
        links: vehicle.links,
        socials: coreOcr.entities.socials,
        ownership: vehicle.operator
          ? {
            summary: `Operator (${vehicle.operator.name}) is separate from the vehicle manufacturer (${vehicle.manufacturer || 'not confirmed'}).`,
            owner: null,
            operator: vehicle.operator.name,
            tenant: vehicle.businessAd?.name || null,
            sourceNote: 'Vehicle ownership is never inferred from branding.',
          }
          : null,
        vehicle,
        relatedBusinesses: [],
        alternatives: vehicle.alternatives,
        engineStatus,
        hardwareTier: this.hardware.tier,
        sources,
        selectionRef: selection,
        resolutionNote: coreOcr.quality?.warning ?? null,
        usedHighRes,
        retrievedAt,
      };
    } else if (
      classification.category === SubjectCategory.Billboard
      || classification.category === SubjectCategory.Advertisement
      || classification.category === SubjectCategory.Signboard
    ) {
      const verifiedResults = [];
      let matchedWiki = null;
      const topDomain = contextGraph.extractedUrls?.[0]?.domain ?? null;

      // Try most specific combined query first against Wikidata + Wikipedia (never bare "Arizona"!).
      const searchTargets = queries.slice(0, 2);
      if (!zone?.origin?.demo) {
        for (const qObj of searchTargets) {
          const [wd, wpHits] = await Promise.all([
            !matchedWiki ? fetchWikidataProfile(qObj.query, { fetchFn: this.fetchFn, signal }) : Promise.resolve(null),
            searchWikipediaVerified(qObj.query, { fetchFn: this.fetchFn, signal }),
          ]);
          if (wd) {
            const check = verifyResultAgainstEvidence(wd, contextGraph);
            if (check.accepted) {
              matchedWiki = { ...wd, matchScore: check.score, matchedOn: check.matchedOn };
              sources.push({ label: `Wikidata (${wd.qid})`, url: wd.referenceUrl, classification: SourceClass.ThirdParty });
            }
          }
          for (const hit of wpHits) {
            const check = verifyResultAgainstEvidence(hit, contextGraph);
            if (check.accepted && !verifiedResults.some((r) => r.url === hit.url)) {
              verifiedResults.push({ ...hit, matchScore: check.score, matchedOn: check.matchedOn });
            }
          }
          if (matchedWiki && verifiedResults.length >= 2) break;
        }
      }

      verifiedResults.sort((a, b) => b.matchScore - a.matchScore);
      const bestEntity = matchedWiki
        ? { name: matchedWiki.label, score: matchedWiki.matchScore, website: matchedWiki.website, description: matchedWiki.description }
        : (verifiedResults[0]
          ? { name: verifiedResults[0].title, score: verifiedResults[0].matchScore, website: null, description: verifiedResults[0].snippet }
          : null);

      const confidence = computeSeparatedConfidence({
        ocrConfidence: coreOcr.confidence,
        ocrReadable: Boolean(coreOcr.rawText),
        detectionMatch: detections.some((d) => d.group === 'billboard' || d.group === 'sign'),
        relationshipScore: contextGraph.relationshipScore,
        hasRelatedElements: contextGraph.relatedElements.length > 0,
        entityMatchScore: bestEntity?.score ?? (topDomain ? 0.55 : 0.15),
        hasVerifiedEntity: Boolean(matchedWiki?.website || (bestEntity && bestEntity.score >= 0.55)),
        hasMatchedPlace: false,
        sourceClass: matchedWiki?.website ? 'official' : (verifiedResults.length ? 'third-party' : 'unverified'),
      });

      const title = overrideQuery
        || matchedWiki?.label
        || (contextGraph.didYouMean?.label)
        || (topDomain ? `${topDomain} (${classification.category})` : (coreOcr.entities.brandCandidates[0] || classification.category));

      const qrLinks = qrCodes
        .filter((q) => q.isUrl && q.url)
        .map((q) => ({ label: `QR destination: ${q.domain}`, url: q.url, type: 'QR link (unverified)', isSearch: false }));
      const urlLinks = contextGraph.extractedUrls.map((u) => ({
        label: u.domain,
        url: u.url,
        type: 'Extracted website (awaiting verification)',
        isSearch: false,
      }));
      const officialLinks = matchedWiki?.website
        ? [{ label: `Official site (${matchedWiki.label})`, url: matchedWiki.website, type: SourceClass.Official, isSearch: false }]
        : [];
      const wikiLinks = verifiedResults.slice(0, 3).map((r) => ({
        label: `${r.title} (${Math.round(r.matchScore * 100)}% match)`,
        url: r.url,
        type: SourceClass.ThirdParty,
        isSearch: false,
      }));
      // Include context-aware search links (never bare generic single-word queries!).
      const searchLinks = buildSpecificSearchLinks(queries, { isRestaurant: classification.subType === 'restaurant-promo' });

      const alternatives = [];
      if (contextGraph.uncertainRelated.length) {
        alternatives.push(`${contextGraph.uncertainRelated.length} nearby sign(s) showed weak similarity and were kept separate to avoid false grouping.`);
      }
      if (!bestEntity && coreOcr.rawText) {
        alternatives.push('No verified organisation or campaign record cleared the match threshold — only extracted evidence and context-specific queries are shown.');
      }

      dossier = {
        id: `sel-${selection.id}`,
        title,
        category: classification.category,
        status: confidence.overallStatus,
        confidence,
        overview: bestEntity?.description
          || `${classification.reason}${contextGraph.advertiserVsLocationNote ? ` ${contextGraph.advertiserVsLocationNote}` : ''}`,
        identification: {
          name: bestEntity?.name || title,
          category: classification.category,
          confidence: confidence.overallStatus,
          reason: contextGraph.intent?.label || classification.reason,
        },
        extracted: { ocr: coreOcr, qrCodes },
        contextGraph,
        location: locationLabel ? { photographedNear: locationLabel, coords: selection?.imageCoords ?? null } : null,
        official: {
          website: matchedWiki?.website || contextGraph.extractedUrls[0]?.url || null,
          phone: coreOcr.entities.phones[0] || null,
          email: coreOcr.entities.emails[0] || null,
          description: matchedWiki?.description || null,
          inception: matchedWiki?.inception || null,
        },
        links: [...officialLinks, ...urlLinks, ...qrLinks, ...wikiLinks, ...searchLinks],
        socials: [...(matchedWiki?.socials ?? []), ...coreOcr.entities.socials],
        ownership: {
          summary: 'Advertisements are treated independently of the building displaying them. Property ownership could not be independently verified.',
          owner: null,
          operator: matchedWiki?.label || topDomain || null,
          tenant: null,
          sourceNote: 'No property registry claim assumed from signage.',
        },
        vehicle: null,
        relatedBusinesses: [],
        subjectHierarchy,
        brandAccent: resolveVerifiedBrandAccent(title),
        alternatives,
        diagnostics: {
          ocr: coreOcr.diagnostics ?? null,
          engineStatus,
          hardwareTier: this.hardware.tier,
          selectionBbox: selection?.screenBbox ?? null,
          basicBbox: selection?.basicBbox ?? null,
          usedHighRes,
        },
        sources,
        selectionRef: selection,
        resolutionNote: coreOcr.quality?.warning ?? null,
        usedHighRes,
        retrievedAt,
      };
    } else if (effectiveMatched?.place) {
      const p = matched.place;
      const wiki = p.source !== 'offline-demo'
        ? await fetchWikidataProfile(p.wikidata || p.name, { fetchFn: this.fetchFn, signal })
        : null;
      dossier = this._compilePlaceDossier({
        id: `sel-${selection.id}`,
        place: p,
        wiki,
        category: classification.category,
        isInstitution: p.tier === 'institution',
        isRestaurant: classification.category === SubjectCategory.Restaurant,
        reason: classification.reason,
        ocr: coreOcr,
        qrCodes,
        contextGraph,
        distanceMetres: Math.round(matched.distance),
        extraSources: sources,
        selectionRef: selection,
        usedHighRes,
      });
    } else {
      const confidence = computeSeparatedConfidence({
        ocrConfidence: coreOcr.confidence,
        ocrReadable: Boolean(coreOcr.rawText),
        detectionMatch: detections.length > 0,
        relationshipScore: contextGraph.relationshipScore,
        hasRelatedElements: contextGraph.relatedElements.length > 0,
        entityMatchScore: 0.1,
        hasVerifiedEntity: false,
        sourceClass: 'unverified',
      });
      dossier = {
        id: `sel-${selection.id}`,
        title: coreOcr.entities.brandCandidates[0] || classification.category,
        category: classification.category,
        status: confidence.overallStatus,
        confidence,
        overview: coreOcr.rawText
          ? 'Text was extracted from the selection, though no verified public record matched closely enough.'
          : (coreOcr.note || 'No matching building record, object detection, or readable text was found in this selection.'),
        identification: { name: classification.category, category: classification.category, confidence: confidence.overallStatus, reason: classification.reason },
        extracted: { ocr: coreOcr, qrCodes },
        contextGraph,
        location: locationLabel ? { photographedNear: locationLabel, coords: selection?.imageCoords ?? null } : null,
        official: { website: contextGraph.extractedUrls[0]?.url || null },
        links: [
          ...contextGraph.extractedUrls.map((u) => ({ label: u.domain, url: u.url, type: 'Extracted website', isSearch: false })),
          ...buildSpecificSearchLinks(queries),
        ],
        socials: coreOcr.entities.socials,
        ownership: null,
        vehicle: null,
        relatedBusinesses: [],
        alternatives: ['Try selecting "Full context" scan mode or moving to a closer viewpoint for clearer evidence.'],
        sources,
        selectionRef: selection,
        resolutionNote: coreOcr.quality?.warning ?? null,
        usedHighRes,
        retrievedAt,
      };
    }

    // Attach developer diagnostics cleanly to every selection dossier (hidden from normal UI).
    if (dossier && !dossier.diagnostics) {
      dossier.diagnostics = {
        ocr: coreOcr.diagnostics ?? null,
        engineStatus,
        hardwareTier: this.hardware.tier,
        sourceChoice: imgBundle.sourceChoice,
        colorHints: imgBundle.colorHints,
        selectionBbox: selection?.screenBbox ?? null,
        basicBbox: selection?.basicBbox ?? null,
        usedHighRes,
      };
    } else if (dossier?.diagnostics) {
      dossier.diagnostics.sourceChoice = imgBundle.sourceChoice;
      dossier.diagnostics.colorHints = imgBundle.colorHints;
    }
    if (dossier) {
      dossier.vlmCompat = this.vlmCompat;
      dossier.vlmResult = vlmResult;
      if (!dossier.subjectHierarchy) dossier.subjectHierarchy = subjectHierarchy;
    }

    this._pushHistory(dossier);
    return dossier;
  }

  /**
   * Explicitly opt-in Advanced Visual AI analysis on an existing selection dossier.
   * Uses Florence-2-base-ft (~340 MB) or Qwen3-VL-2B-Instruct (~1.7 GB WebGPU).
   */
  async runAdvancedVisualAi(dossier, {
    model = 'florence2',
    sourceCanvas = null,
    signal,
    onProgress,
  } = {}) {
    const selection = dossier?.selectionRef;
    if (!selection) throw new Error('Select a region before running Deep Visual AI.');
    const vpW = selection?.cameraSnapshot?.width || 1280;
    const vpH = selection?.cameraSnapshot?.height || 720;

    let highResImg = null;
    if (this.token && selection?.imageId && !String(selection.imageId).startsWith('demo-')) {
      const details = await fetchImageDetails(this.token, selection.imageId, { signal });
      const bestUrl = details?.thumb_2048_url || details?.thumb_original_url || null;
      if (bestUrl) {
        try { highResImg = await loadCorsImage(bestUrl); } catch { highResImg = null; }
      }
    }
    const regions = computeExpandedScanRegions(selection.screenBbox, 'focused', vpW, vpH);
    const bundle = buildImageRepresentationBundle({
      selection,
      sourceCanvas,
      highResImg,
      regions,
      viewportWidth: vpW,
      viewportHeight: vpH,
    });
    try {
      const crop = bundle.objectCrop || bundle.selectionCrop;
      if (!crop) throw new Error('Image pixels unavailable for Deep Visual AI.');
      const result = model === 'qwen3vl'
        ? await runQwen3VlAnalysis(crop, { hardware: this.hardware, signal, onProgress })
        : await runFlorence2Analysis(crop, { hardware: this.hardware, signal, onProgress });
      const updated = {
        ...dossier,
        vlmResult: result,
        vlmCompat: this.vlmCompat,
        overview: result.available && result.caption
          ? `${result.caption}\n\n${dossier.overview || ''}`.trim()
          : dossier.overview,
        sources: result.available
          ? [...(dossier.sources ?? []), { label: `${result.modelLabel} (${result.backend})`, url: null, classification: SourceClass.Unverified }]
          : dossier.sources,
      };
      this._pushHistory(updated);
      return updated;
    } finally {
      bundle.dispose();
    }
  }

  _compilePlaceDossier({
    id,
    place,
    wiki = null,
    companyProfile = null,
    category,
    isInstitution = false,
    isRestaurant = false,
    reason = '',
    ocr = null,
    qrCodes = [],
    contextGraph = null,
    distanceMetres = null,
    extraSources = [],
    selectionRef = null,
    usedHighRes = false,
  }) {
    const retrievedAt = new Date().toISOString();
    const sources = [...extraSources];
    if (place.source === 'offline-demo') {
      sources.push({ label: 'Offline demo dataset (not real-world data)', url: null, classification: SourceClass.Unverified });
    } else {
      sources.push({
        label: `OpenStreetMap (${place.osmType}/${place.osmId})`,
        url: `https://www.openstreetmap.org/${place.osmType}/${place.osmId}`,
        classification: SourceClass.GeoDataset,
      });
    }
    if (wiki) {
      sources.push({
        label: `Wikidata (${wiki.qid})`,
        url: wiki.referenceUrl,
        classification: isInstitution ? SourceClass.Government : SourceClass.ThirdParty,
      });
    }

    const website = wiki?.website || place.website || ocr?.entities?.urls?.[0]?.url || null;
    const links = [];
    if (website) {
      links.push({
        label: 'Official website',
        url: website,
        type: isInstitution ? SourceClass.Government : SourceClass.Official,
        isSearch: false,
      });
    }
    for (const q of qrCodes.filter((x) => x.isUrl && x.url)) {
      links.push({ label: `QR destination: ${q.domain}`, url: q.url, type: 'QR link (unverified)', isSearch: false });
    }
    if (place.source !== 'offline-demo') {
      links.push(...buildSpecificSearchLinks([{ query: `${place.name}${place.address ? ` ${place.address.split(',').pop().trim()}` : ''}`, specificity: 'high' }], { isRestaurant, isInstitution }));
    }

    const hasOwner = Boolean(wiki?.owners?.length);
    const hasOperator = Boolean(wiki?.operators?.length);
    const ownership = {
      owner: hasOwner ? wiki.owners.join(', ') : null,
      operator: hasOperator ? wiki.operators.join(', ') : (place.category !== 'Building' ? place.name : null),
      tenant: (place.association === 'building-interior' && place.buildingName) ? place.name : null,
      buildingName: place.buildingName || null,
      summary: hasOwner
        ? `Public Wikidata records list ${wiki.owners.join(', ')} as owner.`
        : 'Property ownership could not be independently verified.',
      sourceNote: hasOwner
        ? `Source: Wikidata (${wiki.qid}), retrieved ${retrievedAt.slice(0, 10)}.`
        : 'Signage or occupant listing alone does not prove legal property ownership.',
    };

    const confidence = computeSeparatedConfidence({
      ocrConfidence: ocr?.confidence ?? 0,
      ocrReadable: Boolean(ocr?.rawText),
      detectionMatch: Boolean(place.hasBuildingFootprint),
      relationshipScore: contextGraph?.relationshipScore ?? 0,
      hasRelatedElements: Boolean(contextGraph?.relatedElements?.length),
      entityMatchScore: wiki ? 0.88 : (place.website ? 0.78 : 0.62),
      hasVerifiedEntity: Boolean(wiki?.website || place.website),
      hasMatchedPlace: true,
      placeDistanceM: distanceMetres ?? 35,
      sourceClass: place.source === 'offline-demo' ? 'unverified' : (wiki?.website ? 'official' : 'dataset'),
    });

    const city = place.address?.split(',').pop()?.trim() || '';
    const brandName = place.brand || detectBrandName(place.name);
    const brandAccent = companyProfile?.brandAccent || resolveVerifiedBrandAccent(place.name) || resolveVerifiedBrandAccent(brandName || '');
    const logoCandidates = resolveBusinessLogoCandidates({
      name: place.name,
      website: website || companyProfile?.website,
      wikidataLogoUrl: companyProfile?.logoUrl || null,
    });
    const orderingLinks = buildOrderingAndServiceLinks({
      name: place.name,
      brand: brandName || place.name,
      city,
      category,
      website: website || companyProfile?.website,
    });

    return {
      id,
      placeId: place.id,
      place,
      title: wiki?.label || place.name,
      category,
      tier: place.tier || 'commercial',
      status: confidence.overallStatus,
      confidence,
      brandAccent,
      logoUrl: logoCandidates[0] || null,
      logoCandidates,
      logoSource: companyProfile?.logoSource || (website ? 'Verified website favicon' : null),
      companyProfile,
      localBranch: {
        branchName: place.name,
        address: place.address || null,
        coords: { lat: place.lat, lng: place.lng },
        phone: place.phone || null,
        email: place.email || null,
        openingHours: place.openingHours || null,
        buildingName: place.buildingName || null,
        isBranchOfBrand: Boolean(brandName && brandName.toLowerCase() !== place.name.toLowerCase()),
        brandName,
      },
      orderingLinks,
      overview: companyProfile?.historySummary
        ? companyProfile.historySummary.slice(0, 260)
        : (wiki?.description
          ? `${place.name} — ${wiki.description}.`
          : (place.description || `${place.category} located inside your active exploration zone.`)),
      identification: {
        name: wiki?.label || place.name,
        category,
        confidence: confidence.overallStatus,
        reason,
      },
      extracted: ocr ? { ocr, qrCodes } : { ocr: null, qrCodes: [] },
      contextGraph,
      location: {
        photographedNear: place.address || place.name,
        distanceMetres,
        coords: { lat: place.lat, lng: place.lng },
      },
      official: {
        website: website || companyProfile?.website || null,
        address: place.address || null,
        phone: place.phone || ocr?.entities?.phones?.[0] || null,
        email: place.email || companyProfile?.officialEmail || ocr?.entities?.emails?.[0] || null,
        openingHours: place.openingHours || null,
        description: wiki?.description || companyProfile?.description || place.description || null,
        inception: wiki?.inception || companyProfile?.inception || null,
      },
      links,
      socials: [...(companyProfile?.socials ?? []), ...(wiki?.socials ?? []), ...(ocr?.entities?.socials ?? [])]
        .filter((s, i, arr) => arr.findIndex((x) => x.url === s.url) === i),
      ownership,
      vehicle: null,
      relatedBusinesses: Array.isArray(place.businesses) ? place.businesses : [],
      alternatives: [],
      sources,
      selectionRef,
      resolutionNote: ocr?.quality?.warning ?? null,
      usedHighRes,
      retrievedAt,
    };
  }
}

/**
 * Optional Stage C on-device visual classification check (lazy-loaded Transformers.js v3).
 * Never runs automatically or at startup — invoked ONLY if the user clicks "Local AI check".
 * Automatically selects WebGPU when available, falling back gracefully to WASM/CPU.
 */
let stageCPipeline = null;
export async function runOptionalLocalVisionCheck(cropCanvas, { onProgress } = {}) {
  if (!cropCanvas || typeof document === 'undefined') {
    throw new Error('Image crop unavailable for local AI check.');
  }
  const hasWebGpu = typeof navigator !== 'undefined' && Boolean(navigator.gpu);
  onProgress?.(`Loading lightweight vision model (${hasWebGpu ? 'WebGPU' : 'CPU/WASM'})…`);
  if (!stageCPipeline) {
    const mod = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3/dist/transformers.min.js');
    stageCPipeline = await mod.pipeline(
      'image-classification',
      'Xenova/mobilenet_v4_conv_small.e2400_r224_in1k',
      { device: hasWebGpu ? 'webgpu' : 'wasm', dtype: 'q8' },
    );
  }
  const dataUrl = cropCanvas.toDataURL('image/jpeg', 0.85);
  const preds = await stageCPipeline(dataUrl, { topk: 3 });
  return {
    backend: hasWebGpu ? 'WebGPU' : 'WASM (CPU)',
    predictions: (preds ?? []).map((p) => ({ label: p.label, score: Math.round((p.score ?? 0) * 100) })),
  };
}
