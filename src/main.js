import { TransitionMode, Viewer } from 'mapillary-js';
import { detectHardwareProfile } from './ai-orchestrator.js';
import { resolveBusinessLogoCandidates, resolveVerifiedBrandAccent } from './business-intel.js';
import {
  CONFIG,
  EXPLORATION_SETTINGS,
  PREF_KEYS,
  loadPreference,
  resolveMapillaryToken,
  savePreference,
} from './config.js';
import { DEMO_START_ID, DemoProvider } from './demo-provider.js';
import { Explorer, createZoneForDestination } from './explorer.js';
import { cardinalLabel, formatDistance } from './geo.js';
import { idbStore } from './idb-store.js';
import { classifyMapillaryError, findBestStartImage } from './imagery.js';
import { locationService } from './location-service.js';
import { ModelState, formatBytes, modelRegistry } from './model-registry.js';
import { preparePaddleOcr } from './paddle-ocr.js';
import {
  PlacesRepository,
  autocompleteDestinations,
  getSortedNearbyPlaces,
  searchDestination,
} from './places.js';
import { PwaManager, inspectStorageStatus, requestPersistentDeviceStorage } from './pwa.js';
import { ZoneRadar } from './radar.js';
import { ResearchEngine, previewSelectionSubject } from './research-engine.js';
import { ResearchPanel, buildVerifiedLogoNode } from './research-panel.js';
import { SelectionTool } from './selection.js';
import { StartupController } from './startup.js';
import { prepareQwen3Vl } from './vlm-engine.js';

const $ = (s) => document.querySelector(s);

const els = {
  viewer: $('#viewer'),
  veil: $('#transition-veil'),
  markersLayer: $('#markers-layer'),
  selectionCanvas: $('#selection-canvas'),
  netStatusPill: $('#net-status-pill'),
  swUpdateBanner: $('#sw-update-banner'),
  btnSwReload: $('#btn-sw-reload'),
  btnSwDismiss: $('#btn-sw-dismiss'),
  launch: $('#launch'),
  launchLocation: $('#launch-location'),
  launchTierBadge: $('#launch-tier-badge'),
  launchCoords: $('#launch-coords'),
  launchProgress: $('#launch-progress'),
  launchProgressLabel: $('#launch-progress-label'),
  launchProgressPct: $('#launch-progress-pct'),
  launchOverallBar: $('#launch-overall-bar'),
  launchStatus: $('#launch-status'),
  stageApp: $('#stage-app'),
  stageOcr: $('#stage-ocr'),
  stageQwen: $('#stage-qwen'),
  stageWarmup: $('#stage-warmup'),
  launchLightweightRow: $('#launch-lightweight-row'),
  btnLightweight: $('#btn-lightweight'),
  launchError: $('#launch-error'),
  launchActions: $('#launch-actions'),
  btnRetry: $('#btn-retry'),
  btnDemo: $('#btn-demo'),
  launchSearchForm: $('#launch-search-form'),
  launchSearchInput: $('#launch-search-input'),
  launchUseLocation: $('#launch-use-location'),
  launchSearchResults: $('#launch-search-results'),
  hud: $('#hud'),
  hudPlace: $('#hud-place'),
  hudMode: $('#hud-mode'),
  hudZone: $('#hud-zone'),
  hudHeading: $('#hud-heading'),
  hudDiscovered: $('#hud-discovered'),
  hudSaveBtn: $('#hud-save-btn'),
  hudFeedback: $('#hud-feedback'),
  selectToggle: $('#select-toggle'),
  nearbyToggle: $('#nearby-toggle'),
  nearbyPanel: $('#nearby-panel'),
  nearbyCount: $('#nearby-count'),
  nearbyFilters: $('#nearby-filters'),
  nearbyList: $('#nearby-list'),
  selectionToolbar: $('#selection-toolbar'),
  selToolbarCancel: $('#sel-toolbar-cancel'),
  selectionActions: $('#selection-actions'),
  selResearch: $('#sel-research'),
  selExpand: $('#sel-expand'),
  selEdit: $('#sel-edit'),
  selClear: $('#sel-clear'),
  selCancel: $('#sel-cancel'),
  searchOpenBtn: $('#search-open-btn'),
  searchPanel: $('#search-panel'),
  destSearchForm: $('#dest-search-form'),
  destSearchInput: $('#dest-search-input'),
  searchRegionChip: $('#search-region-chip'),
  btnUseLocation: $('#btn-use-location'),
  btnClearRegion: $('#btn-clear-region'),
  destSearchStatus: $('#dest-search-status'),
  destSearchResults: $('#dest-search-results'),
  presetTs: $('#preset-ts'),
  presetKampala: $('#preset-kampala'),
  presetBou: $('#preset-bou'),
  presetDemo: $('#preset-demo'),
  drawerToggle: $('#drawer-toggle'),
  drawer: $('#drawer'),
  radiusOut: $('#radius-out'),
  radiusChoices: $('#radius-choices'),
  discoveryRadius: $('#discoveryRadius'),
  discoveryRadiusOut: $('#discoveryRadiusOut'),
  autoDiscoverToggle: $('#autoDiscoverToggle'),
  visibilityToggle: $('#visibilityToggle'),
  openSavedBtn: $('#open-saved-btn'),
  aiTierPill: $('#ai-tier-pill'),
  modelStorageSummary: $('#model-storage-summary'),
  modelTelemetryList: $('#model-telemetry-list'),
  btnPrecacheQwen: $('#btn-precache-qwen'),
  btnClearModels: $('#btn-clear-models'),
  pwaStatusText: $('#pwa-status-text'),
  btnInstallApp: $('#btn-install-app'),
  btnIosInstall: $('#btn-ios-install'),
  btnClearLocation: $('#btn-clear-location'),
  learningStats: $('#learning-stats'),
  clearLearningBtn: $('#clear-learning-btn'),
  stats: $('#stats'),
  discoveryToast: $('#discovery-toast'),
  toastLogoSlot: $('#toast-logo-slot'),
  toastCategory: $('#toast-category'),
  toastName: $('#toast-name'),
  toastMeta: $('#toast-meta'),
  toastOpen: $('#toast-open'),
  toastDismiss: $('#toast-dismiss'),
  researchPanel: $('#research-panel'),
  edgeBanner: $('#edge-banner'),
  edgeSub: $('#edge-sub'),
  edgeExpand: $('#edge-expand'),
  edgeKeep: $('#edge-keep'),
  radarCard: $('#radar-card'),
  radarToggleBtn: $('#radar-toggle-btn'),
  radarBody: $('#radar-body'),
  radarHost: $('#radar-host'),
  radarLegend: $('#radar-legend'),
  geoConsentModal: $('#geo-consent-modal'),
  geoAllowBtn: $('#geo-allow-btn'),
  geoCancelBtn: $('#geo-cancel-btn'),
  iosInstallModal: $('#ios-install-modal'),
  iosInstallClose: $('#ios-install-close'),
};

const placesRepo = new PlacesRepository();
const researchEngine = new ResearchEngine({ token: resolveMapillaryToken(window.location.search) });

let activeViewer = null;
let activeExplorer = null;
let lastDestination = CONFIG.defaultLocation;
let toastCandidate = null;
let activePlaceId = null;
let currentSelection = null;
let scanContextMode = loadPreference(PREF_KEYS.contextMode, CONFIG.scanner.defaultContextMode);
let nearbyFilter = 'all';
let researchAbort = null;
let toastTimer = 0;
let feedbackTimer = 0;
let searchAbort = null;
let autocompleteTimer = 0;
let autocompleteReqId = 0;
let deepDigAbort = null;
let lastViewNote = null;

function formatCoord(value, pos, neg) {
  return `${Math.abs(value).toFixed(4)}° ${value >= 0 ? pos : neg}`;
}

function setFeedback(text) {
  if (feedbackTimer) {
    window.clearTimeout(feedbackTimer);
    feedbackTimer = 0;
  }
  if (!text) {
    els.hudFeedback.hidden = true;
    els.hudFeedback.textContent = '';
    return;
  }
  els.hudFeedback.textContent = text;
  els.hudFeedback.hidden = false;
  feedbackTimer = window.setTimeout(() => {
    els.hudFeedback.hidden = true;
  }, 4400);
}

function syncContextModeUI() {
  els.selectionToolbar.querySelectorAll('[data-ctx]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ctx === scanContextMode);
  });
}

const hardwareProfile = detectHardwareProfile();
let aiBootPromise = null;
let pendingExploreEnter = null;
let radarCollapsed = typeof window !== 'undefined' ? window.innerWidth <= 520 : false;

function syncRadarCollapseUI() {
  if (!els.radarBody || !els.radarToggleBtn) return;
  els.radarBody.hidden = radarCollapsed;
  els.radarToggleBtn.setAttribute('aria-expanded', radarCollapsed ? 'false' : 'true');
  els.radarToggleBtn.textContent = radarCollapsed ? 'Show' : 'Hide';
  els.radarCard?.classList.toggle('collapsed', radarCollapsed);
}

function syncRegionUI() {
  const reg = locationService.region;
  if (els.searchRegionChip) {
    els.searchRegionChip.textContent = reg?.label ? `Near ${reg.label}` : 'Global priority';
    els.searchRegionChip.classList.toggle('active', Boolean(reg?.label));
  }
  if (els.btnClearRegion) els.btnClearRegion.hidden = !reg;
  if (els.btnClearLocation) els.btnClearLocation.hidden = !reg;
}

function setStageRow(rowEl, status, detail) {
  if (!rowEl) return;
  rowEl.classList.remove('status-pending', 'status-loading', 'status-done', 'status-skipped', 'status-error');
  rowEl.classList.add(`status-${status || 'pending'}`);
  const dot = rowEl.querySelector('.stage-dot');
  if (dot) {
    dot.textContent = status === 'done' ? '✓' : (status === 'loading' ? '…' : (status === 'error' ? '!' : (status === 'skipped' ? '–' : '○')));
  }
  const det = rowEl.querySelector('.stage-detail');
  if (det && detail) det.textContent = detail;
}

function renderModelRegistryUI(snap) {
  if (!snap) return;
  const { stages, models, readinessTier } = snap;
  setStageRow(els.stageApp, stages.appInit?.status, stages.appInit?.detail);
  setStageRow(els.stageOcr, stages.primaryOcr?.status, stages.primaryOcr?.detail);
  setStageRow(els.stageQwen, stages.qwenInit?.status, stages.qwenInit?.detail);
  setStageRow(els.stageWarmup, stages.warmup?.status, stages.warmup?.detail);

  if (els.launchTierBadge) {
    const label = readinessTier === 'advanced-ready'
      ? 'Advanced Ready'
      : (readinessTier === 'core-ready' ? 'Core Ready' : 'Initializing');
    els.launchTierBadge.textContent = label;
    els.launchTierBadge.className = `rp-badge ${readinessTier === 'advanced-ready' ? 'badge-confirmed' : (readinessTier === 'core-ready' ? 'badge-probable' : 'badge-unverified')}`;
  }
  if (els.aiTierPill) {
    els.aiTierPill.textContent = readinessTier === 'advanced-ready' ? 'Advanced (Qwen3-VL)' : (readinessTier === 'core-ready' ? 'Core (PaddleOCR)' : 'Preparing…');
  }

  // Compute honest aggregated startup progress percentage without inflating numbers.
  let pct = 8;
  if (stages.appInit?.status === 'done') pct += 42;
  else if (stages.appInit?.status === 'loading') pct += 16;

  const primaryId = modelRegistry.getPrimaryPaddleId(hardwareProfile);
  const ocrEntry = models[primaryId];
  if (stages.primaryOcr?.status === 'done') {
    pct += 30;
  } else if (ocrEntry?.percent > 0) {
    pct += Math.round((ocrEntry.percent / 100) * 28);
  }
  const qwenEntry = models.qwen3vl;
  if (stages.qwenInit?.status === 'done' || stages.qwenInit?.status === 'skipped') {
    pct += 12;
  } else if (qwenEntry?.percent > 0) {
    pct += Math.round((qwenEntry.percent / 100) * 10);
  }
  if (stages.warmup?.status === 'done') pct += 8;

  if (stages.appInit?.status !== 'done') {
    pct = Math.min(88, pct);
  } else if (stages.warmup?.status === 'done' && (stages.qwenInit?.status === 'done' || stages.qwenInit?.status === 'skipped')) {
    pct = 100;
  }
  pct = Math.max(8, Math.min(100, pct));

  if (els.launchOverallBar) els.launchOverallBar.style.width = `${pct}%`;
  if (els.launchProgressPct) els.launchProgressPct.textContent = `${pct}%`;

  if (els.launchLightweightRow) {
    const showSkip = stages.appInit?.status === 'done' && !els.launch.hidden && Boolean(pendingExploreEnter);
    els.launchLightweightRow.hidden = !showSkip;
    if (els.btnLightweight) {
      els.btnLightweight.textContent = readinessTier === 'core-ready'
        ? 'Enter explorer (Core Ready)'
        : 'Continue in lightweight mode';
    }
  }

  // Update Settings telemetry list
  if (els.modelTelemetryList) {
    const frag = document.createDocumentFragment();
    for (const m of Object.values(models)) {
      const li = document.createElement('li');
      li.className = 'model-telemetry-row';
      const left = document.createElement('span');
      left.textContent = m.label.replace(' (ONNX q4f16)', '');
      const right = document.createElement('span');
      const timing = m.firstInferenceMs !== null ? ` · ${m.firstInferenceMs}ms` : '';
      const files = m.fileCount ? ` (${m.verifiedFiles}/${m.fileCount})` : '';
      right.textContent = `${m.state}${files}${timing}`;
      li.append(left, right);
      frag.appendChild(li);
    }
    els.modelTelemetryList.replaceChildren(frag);
  }
}

async function refreshStorageSummaryUI() {
  if (!els.modelStorageSummary) return;
  const st = await inspectStorageStatus();
  const usageStr = st.usage !== null ? formatBytes(st.usage) : 'Unknown';
  const quotaStr = st.quota !== null ? formatBytes(st.quota) : 'Unknown';
  const modStr = formatBytes(st.cacheSummary.modelBytes);
  const persStr = st.persisted === true ? 'Persistent' : (st.persisted === false ? 'Best-effort' : 'Standard');
  els.modelStorageSummary.textContent = `App storage: ${usageStr} / ${quotaStr} · AI models: ${modStr} (${st.cacheSummary.modelEntries} files) · ${persStr}`;
}

const pwa = new PwaManager({
  onStateChange: (state) => {
    if (els.netStatusPill) els.netStatusPill.hidden = state.online;
    if (els.btnInstallApp) els.btnInstallApp.hidden = !state.canInstallPrompt;
    if (els.btnIosInstall) els.btnIosInstall.hidden = !state.canShowIosGuide;
    if (els.pwaStatusText) {
      if (!state.online) els.pwaStatusText.textContent = 'Offline cached';
      else if (state.isStandalone) els.pwaStatusText.textContent = 'Installed app';
      else if (state.swStatus === 'active') els.pwaStatusText.textContent = 'Offline ready';
      else els.pwaStatusText.textContent = state.swStatus;
    }
  },
  onUpdateAvailable: () => {
    if (els.swUpdateBanner) els.swUpdateBanner.hidden = false;
  },
});

modelRegistry.subscribe(renderModelRegistryUI);

function ensureCoreAiReadyOnce() {
  if (aiBootPromise) return aiBootPromise;
  aiBootPromise = (async () => {
    modelRegistry.setStage('appInit', 'loading', 'Initializing offline storage & runtime…');
    await idbStore.open().catch(() => null);
    try {
      await preparePaddleOcr({ hardware: hardwareProfile });
    } catch {
      const pid = modelRegistry.getPrimaryPaddleId(hardwareProfile);
      modelRegistry._patchEntry(pid, {
        state: ModelState.DEFERRED,
        statusText: navigator.onLine === false ? 'Offline — fallback OCR active' : 'Lazy-loaded on first scan',
      });
      modelRegistry.setStage('primaryOcr', 'done', 'Text scanner ready (fallback OCR standby)');
      modelRegistry.setReadinessTier('core-ready');
    }

    // Evaluate Qwen3-VL sequentially without forcing heavy 1.38 GB download on non-WebGPU hardware.
    await prepareQwen3Vl({ hardware: hardwareProfile, mode: 'auto' }).catch(() => null);
  })();
  return aiBootPromise;
}

function setDrawerOpen(open) {
  els.drawer.hidden = !open;
  els.drawerToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    setSearchOpen(false);
    setNearbyOpen(false);
    refreshStorageSummaryUI();
  }
}

function setSearchOpen(open) {
  els.searchPanel.hidden = !open;
  els.searchOpenBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    setDrawerOpen(false);
    setNearbyOpen(false);
    els.destSearchInput.focus();
  }
}

function setNearbyOpen(open) {
  els.nearbyPanel.hidden = !open;
  els.nearbyToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) {
    setDrawerOpen(false);
    setSearchOpen(false);
    renderNearbyList();
  }
}

function hideSelectionActions() {
  els.selectionActions.hidden = true;
}

function positionSelectionActions(bbox) {
  if (!bbox) return;
  const cx = Math.max(120, Math.min(window.innerWidth - 120, bbox.cx));
  const top = Math.min(window.innerHeight - 72, Math.max(84, bbox.maxY + 12));
  els.selectionActions.style.left = `${Math.round(cx)}px`;
  els.selectionActions.style.top = `${Math.round(top)}px`;
  els.selectionActions.hidden = false;
}

function buildExplorerSaveSnapshot() {
  if (!activeExplorer) return null;
  const cam = activeExplorer.getCameraSnapshot?.() ?? {};
  return {
    imageId: activeExplorer.currentImage?.id ?? cam.imageId ?? null,
    coords: activeExplorer.currentCoords ? { ...activeExplorer.currentCoords } : null,
    bearing: Number.isFinite(activeExplorer.cameraBearing) ? activeExplorer.cameraBearing : (cam.cameraBearing ?? 0),
    pitch: Number.isFinite(cam.cameraPitch) ? cam.cameraPitch : 0,
    zoom: Number.isFinite(cam.zoom) ? cam.zoom : 0,
    isPano: Boolean(activeExplorer.isPano),
    mode: activeExplorer.mode,
    placeName: activeExplorer.zone?.origin?.shortName ?? activeExplorer.zone?.origin?.name ?? null,
    radiusMetres: activeExplorer.zone?.radiusMetres ?? 500,
    zoneOrigin: activeExplorer.zone?.origin ? { ...activeExplorer.zone.origin } : null,
    nearbyPlaces: activeExplorer.allPlaces ?? [],
  };
}

function setSelectActive(active) {
  els.selectToggle.setAttribute('aria-pressed', active ? 'true' : 'false');
  els.selectionToolbar.hidden = !active;
  document.body.classList.toggle('selection-mode-active', active);
  if (active) {
    syncContextModeUI();
    setDrawerOpen(false);
    setSearchOpen(false);
    setNearbyOpen(false);
    hideToast();
    panel.hide();
    selectionTool.activate();
  } else {
    currentSelection = null;
    hideSelectionActions();
    selectionTool.deactivate();
  }
}

const selectionTool = new SelectionTool(els.selectionCanvas, {
  getCameraSnapshot: () => activeExplorer?.getCameraSnapshot(),
  onSelectionReady: (sel) => {
    currentSelection = sel;
    const preview = previewSelectionSubject(sel, {
      places: activeExplorer?.allPlaces ?? [],
      zone: activeExplorer?.zone,
    });
    selectionTool.setPreviewLabel(preview.label, { isSegmented: preview.isSegmented });
    positionSelectionActions(sel.screenBbox);
  },
  onClear: () => {
    currentSelection = null;
    hideSelectionActions();
  },
  onCancel: () => {
    currentSelection = null;
    hideSelectionActions();
    document.body.classList.remove('selection-mode-active');
    els.selectToggle.setAttribute('aria-pressed', 'false');
    els.selectionToolbar.hidden = true;
  },
});

const panel = new ResearchPanel(els.researchPanel, {
  onClose: () => {
    deepDigAbort?.abort();
    activePlaceId = null;
    activeExplorer?.closePlacePopup();
    panel.hide();
  },
  onBack: (currentId) => {
    const prev = researchEngine.getPrevious(currentId);
    if (prev) {
      panel.showDossier(prev, {
        isSaved: researchEngine.isSaved(prev.id),
        hasPrevious: Boolean(researchEngine.getPrevious(prev.id)),
      });
    }
  },
  onSaveToggle: (dossier) => {
    const saved = researchEngine.toggleSaved(dossier, buildExplorerSaveSnapshot());
    els.hudSaveBtn?.classList.toggle('saved', saved);
    setFeedback(saved ? 'Discovery saved.' : 'Removed from saved discoveries.');
    return saved;
  },
  onResearchAgain: (place) => openPlaceResearch(place, { enrichOnline: true }),
  onAcceptSuggestion: (selRef, suggestedLabel) => {
    runSelectionResearch({ overrideSelection: selRef, overrideQuery: suggestedLabel });
  },
  onSelectClusterPlace: (place) => openPlaceResearch(place, { enrichOnline: true }),
  onViewLocation: async (place) => {
    if (!place || !activeExplorer) return;
    setFeedback(`Finding best view of ${place.name}…`);
    const res = await activeExplorer.navigateToPlace(place);
    if (res?.reason) setFeedback(res.reason);
    const updatedArrival = activeExplorer.getArrivalState(place);
    if (panel.currentDossier?.place?.id === place.id) {
      panel.showDossier(panel.currentDossier, {
        isSaved: researchEngine.isSaved(panel.currentDossier.id),
        hasPrevious: Boolean(researchEngine.getPrevious(panel.currentDossier.id)),
        arrival: updatedArrival,
      });
    }
    renderRadar();
  },
  onSelectOccupant: (occupant, parentBuilding) => {
    const full = activeExplorer?.allPlaces?.find((p) => p.id === occupant.id) || {
      ...occupant,
      lat: parentBuilding?.lat ?? activeExplorer?.currentCoords?.lat ?? 0,
      lng: parentBuilding?.lng ?? activeExplorer?.currentCoords?.lng ?? 0,
      tier: 'commercial',
      buildingName: parentBuilding?.name ?? null,
      association: 'building-interior',
    };
    openPlaceResearch(full, { enrichOnline: true });
  },
  onRecordCorrection: (dossier, correctionText) => {
    researchEngine.recordCorrection({
      signature: dossier.extracted?.ocr?.rawText?.slice(0, 80) || dossier.title,
      originalLabel: dossier.title,
      correctedCategory: correctionText,
      ocrKeywords: (dossier.extracted?.ocr?.entities?.brandCandidates ?? []).slice(0, 4),
      kind: dossier.vehicle ? 'vehicle' : 'object',
    });
    syncLearningUI();
    setFeedback('Correction saved locally (never uploaded).');
  },
  onDeepDig: async (dossier) => {
    if (!dossier) return;
    deepDigAbort?.abort();
    deepDigAbort = new AbortController();
    const arrival = dossier.place && activeExplorer ? activeExplorer.getArrivalState(dossier.place) : null;
    panel.showDossier(dossier, {
      isSaved: researchEngine.isSaved(dossier.id),
      hasPrevious: Boolean(researchEngine.getPrevious(dossier.id)),
      arrival,
      deepDigRunning: true,
      deepDigSteps: [{ id: 'init', label: 'Starting Deep Dig', status: 'loading', detail: `Researching ${dossier.title}…` }],
    });
    try {
      const enriched = await researchEngine.deepDig(dossier, {
        zone: activeExplorer?.zone ?? null,
        allPlaces: activeExplorer?.allPlaces ?? [],
        signal: deepDigAbort.signal,
        onProgress: (steps) => panel.updateDeepDigProgress(steps),
      });
      if (researchEngine.isSaved(enriched.id)) {
        const findings = [];
        if (enriched.deepDig?.companyProfile?.founders?.length) findings.push(`Added ${enriched.deepDig.companyProfile.founders.length} founder record(s)`);
        if (enriched.deepDig?.otherBranches?.length) findings.push(`Found ${enriched.deepDig.otherBranches.length} regional branch(es)`);
        if (enriched.deepDig?.photos?.length) findings.push(`Found ${enriched.deepDig.photos.length} licensed reference photo(s)`);
        researchEngine.savedStore.recordEnrichment(enriched.id, {
          newFindings: findings,
          updatedNearby: enriched.deepDig?.nearbyContext ?? [],
        });
        researchEngine.saved = researchEngine.savedStore.list();
      }
      panel.showDossier(enriched, {
        isSaved: researchEngine.isSaved(enriched.id),
        hasPrevious: Boolean(researchEngine.getPrevious(enriched.id)),
        arrival,
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        panel.showDossier(dossier, {
          isSaved: researchEngine.isSaved(dossier.id),
          hasPrevious: Boolean(researchEngine.getPrevious(dossier.id)),
          arrival,
          deepDigError: 'Deep Dig could not finish right now. Existing research is preserved.',
        });
      }
    }
  },
  onRunVisualAi: async (dossier, model = 'florence2') => {
    if (!dossier) return;
    researchAbort?.abort();
    researchAbort = new AbortController();
    const viewerCanvas = activeViewer?.getCanvas?.() ?? els.viewer.querySelector('canvas');
    setFeedback(`Starting ${model === 'qwen3vl' ? 'Qwen3-VL-2B' : 'Florence-2'}…`);
    try {
      const updated = await researchEngine.runAdvancedVisualAi(dossier, {
        model,
        sourceCanvas: viewerCanvas,
        signal: researchAbort.signal,
        onProgress: (msg) => setFeedback(msg),
      });
      panel.showDossier(updated, {
        isSaved: researchEngine.isSaved(updated.id),
        hasPrevious: Boolean(researchEngine.getPrevious(updated.id)),
      });
      setFeedback(updated.vlmResult?.available ? 'Deep Visual AI analysis added.' : (updated.vlmResult?.reason || 'Model unavailable.'));
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setFeedback(`Visual AI could not run: ${err?.message || 'offline or unsupported hardware.'}`);
      }
    }
  },
  onOpenSaved: async (item) => {
    if (!item) return;
    const coords = item.location?.coords || item.camera?.coords || null;
    if (item.camera?.imageId && activeExplorer?.mode === 'mapillary' && !String(item.camera.imageId).startsWith('demo-')) {
      try {
        await activeExplorer.moveToViewpoint(item.camera.imageId);
        if (Number.isFinite(item.camera.bearing) && activeViewer?.setCenter) {
          // Best-effort heading restoration.
          try { await activeViewer.setCenter([0.5, 0.5]); } catch {}
        }
        setFeedback(`Restored saved viewpoint for ${item.title}.`);
      } catch {
        setFeedback('Original image unavailable — showing closest available view.');
      }
    } else if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
      const dist = activeExplorer?.zone ? activeExplorer.zone.contains(coords) : false;
      if (dist && activeExplorer?.navigateToPlace && item.placeSnapshot) {
        await activeExplorer.navigateToPlace(item.placeSnapshot);
      } else {
        await startDestination({
          id: item.placeId || item.id,
          name: item.location?.name || item.title,
          shortName: item.title,
          lat: coords.lat,
          lng: coords.lng,
        }, { isRetry: true, radiusMetres: item.exploration?.radiusMetres });
      }
    }
    if (item.placeSnapshot) {
      await openPlaceResearch(item.placeSnapshot, { enrichOnline: true });
      const newNearby = (activeExplorer?.allPlaces ?? []).filter(
        (p) => !(item.exploration?.nearbySummary ?? []).some((s) => s.id === p.id),
      ).slice(0, 8);
      if (newNearby.length) {
        researchEngine.savedStore.recordEnrichment(item.id, {
          newFindings: [`Detected ${newNearby.length} additional nearby place(s) on reopen`],
          updatedNearby: newNearby,
        });
        researchEngine.saved = researchEngine.savedStore.list();
      }
    } else if (item.research) {
      panel.showDossier({
        id: item.dossierId || item.id,
        title: item.title,
        category: item.category || 'Saved discovery',
        status: item.research.status || 'unverified',
        overview: item.research.summary || 'Restored from saved discovery snapshot.',
        official: item.research.official || null,
        links: item.research.links || [],
        socials: item.research.socials || [],
        ownership: item.research.ownership || null,
        companyProfile: item.research.companyProfile || null,
        sources: item.research.sources || [],
        retrievedAt: item.research.retrievedAt || item.savedAt,
      }, { isSaved: true });
    }
  },
  onRenameSaved: (id, newName) => {
    researchEngine.renameSaved(id, newName);
    setFeedback('Discovery renamed.');
  },
  onDeleteSaved: (id) => {
    researchEngine.removeSaved(id);
    panel.showSavedList(researchEngine.saved);
    setFeedback('Saved discovery deleted.');
  },
  onNavigateBranch: async (branch) => {
    if (!branch || !Number.isFinite(branch.lat) || !Number.isFinite(branch.lng)) return;
    if (activeExplorer?.zone?.contains(branch)) {
      await activeExplorer.navigateToPlace(branch);
      openPlaceResearch(branch, { enrichOnline: true });
    } else {
      await startDestination({
        id: branch.id,
        name: branch.name,
        shortName: branch.name,
        lat: branch.lat,
        lng: branch.lng,
      }, { isRetry: true });
    }
  },
  onCancel: () => {
    researchAbort?.abort();
    panel.hide();
    setFeedback('Research cancelled — your selection is preserved.');
  },
  onCopyFeedback: (msg) => setFeedback(msg),
});

function syncLearningUI() {
  if (!els.learningStats) return;
  const s = researchEngine.learningStore?.getSummary();
  els.learningStats.textContent = s
    ? `${s.trustedRules} trusted · ${s.pendingCorrections} pending`
    : '0 rules';
}

const radar = new ZoneRadar(els.radarHost, {
  onSelectViewpoint: (vp) => activeExplorer?.moveToViewpoint(vp.id),
  onSelectPlace: (place) => openPlaceResearch(place, { enrichOnline: true }),
  onSelectCluster: (places) => {
    hideToast();
    panel.showClusterPicker(places);
  },
});

async function openPlaceResearch(place, { enrichOnline = true } = {}) {
  if (!place || !activeExplorer) return;
  hideToast();
  activePlaceId = place.id;
  activeExplorer.zone.markDiscovered(place.id);
  activeExplorer.zone.markNotified(place.id);

  researchAbort?.abort();
  researchAbort = new AbortController();
  panel.showLoading(`Investigating ${place.name}…`);

  try {
    const dossier = await researchEngine.researchKnownPlace(place, {
      enrichOnline,
      signal: researchAbort.signal,
      onProgress: (msg) => panel.showLoading(msg),
    });
    if (!dossier) return;
    const arrival = activeExplorer?.getArrivalState(place) ?? null;
    panel.showDossier(dossier, {
      isSaved: researchEngine.isSaved(dossier.id),
      hasPrevious: Boolean(researchEngine.getPrevious(dossier.id)),
      arrival,
    });
    renderRadar();
  } catch (err) {
    if (err?.name !== 'AbortError') {
      panel.hide();
      setFeedback('Could not finish research right now.');
    }
  }
}

async function runSelectionResearch({ overrideSelection = null, overrideQuery = null } = {}) {
  const sel = overrideSelection || currentSelection;
  if (!sel || !activeExplorer) return;
  hideSelectionActions();
  researchAbort?.abort();
  researchAbort = new AbortController();

  const viewerCanvas = activeViewer?.getCanvas?.() ?? els.viewer.querySelector('canvas');
  panel.showLoading(overrideQuery ? `Researching "${overrideQuery}"…` : 'Scanning selection & context…');
  try {
    const dossier = await researchEngine.researchSelection(sel, {
      sourceCanvas: viewerCanvas,
      places: activeExplorer.allPlaces,
      zone: activeExplorer.zone,
      scanMode: scanContextMode,
      overrideQuery,
      signal: researchAbort.signal,
      onProgress: (msg) => panel.showLoading(msg),
    });
    setSelectActive(false);
    panel.showDossier(dossier, {
      isSaved: researchEngine.isSaved(dossier.id),
      hasPrevious: Boolean(researchEngine.getPrevious(dossier.id)),
    });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    panel.hide();
    positionSelectionActions(sel.screenBbox);
    setFeedback('Research failed — selection preserved so you can try again.');
  }
}

function renderNearbyList() {
  if (!activeExplorer) return;
  const items = getSortedNearbyPlaces(
    activeExplorer.allPlaces,
    activeExplorer.currentCoords,
    activeExplorer.zone,
    nearbyFilter,
  );
  els.nearbyCount.textContent = String(items.length);
  if (!items.length) {
    const li = document.createElement('li');
    const p = document.createElement('p');
    p.className = 'search-status';
    p.textContent = 'No matching places loaded in this zone yet.';
    li.appendChild(p);
    els.nearbyList.replaceChildren(li);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const place of items.slice(0, 40)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-item';
    const row = document.createElement('div');
    row.className = 'nearby-item-row';
    const head = document.createElement('div');
    head.className = 'nearby-item-head';
    const dot = document.createElement('i');
    dot.className = `legend-dot tier-${place.tier || 'commercial'}`;
    const logoCandidates = resolveBusinessLogoCandidates({
      name: place.name,
      website: place.website,
    });
    const logoImg = logoCandidates.length
      ? buildVerifiedLogoNode(logoCandidates, `${place.name} logo`, {
        className: 'brand-logo-sm',
        onFallback: (el) => el.remove(),
      })
      : null;
    const title = document.createElement('strong');
    title.textContent = place.name;
    if (logoImg) head.append(dot, logoImg, title);
    else head.append(dot, title);
    const dist = document.createElement('span');
    dist.className = 'mono';
    dist.textContent = formatDistance(place.distanceMetres);
    row.append(head, dist);
    const sub = document.createElement('span');
    sub.textContent = place.category || 'Establishment';
    btn.append(row, sub);
    btn.addEventListener('click', async () => {
      setNearbyOpen(false);
      await activeExplorer.navigateToPlace(place);
      openPlaceResearch(place, { enrichOnline: true });
    });
    const li = document.createElement('li');
    li.appendChild(btn);
    frag.appendChild(li);
  }
  els.nearbyList.replaceChildren(frag);
}

function syncRadiusUI(radiusMetres) {
  els.radiusOut.textContent = formatDistance(radiusMetres);
  els.hudZone.textContent = `${formatDistance(radiusMetres)} zone`;
  els.radiusChoices.querySelectorAll('[data-radius]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.radius) === Number(radiusMetres));
  });
}

function hideToast() {
  if (toastTimer) {
    window.clearTimeout(toastTimer);
    toastTimer = 0;
  }
  toastCandidate = null;
  els.discoveryToast.hidden = true;
}

function showToast(candidate) {
  if (!candidate?.place || selectionTool.active || !els.researchPanel.hidden) return;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastCandidate = candidate;
  els.toastCategory.textContent = candidate.place.category || 'Nearby place';
  els.toastName.textContent = candidate.place.name;
  els.toastMeta.textContent = `${formatDistance(candidate.distance)} · ${cardinalLabel(candidate.bearing)}`;

  if (els.toastLogoSlot) {
    const logoCandidates = resolveBusinessLogoCandidates({
      name: candidate.place.name,
      website: candidate.place.website,
    });
    const img = logoCandidates.length
      ? buildVerifiedLogoNode(logoCandidates, `${candidate.place.name} logo`, {
        className: 'brand-logo-sm',
        onFallback: () => { els.toastLogoSlot.hidden = true; els.toastLogoSlot.replaceChildren(); },
      })
      : null;
    if (img) {
      els.toastLogoSlot.replaceChildren(img);
      els.toastLogoSlot.hidden = false;
    } else {
      els.toastLogoSlot.replaceChildren();
      els.toastLogoSlot.hidden = true;
    }
  }

  els.discoveryToast.hidden = false;
  toastTimer = window.setTimeout(() => {
    els.discoveryToast.hidden = true;
  }, 8500);
}

const TAG_SVG_PATHS = {
  bank: ['M3 10h18', 'M5 10v7', 'M9 10v7', 'M15 10v7', 'M19 10v7', 'M2 17h20', 'M12 3l10 5H2z'],
  institution: ['M12 3l9 4v2H3V7z', 'M5 11v7', 'M12 11v7', 'M19 11v7', 'M3 20h18'],
  hotel: ['M4 19V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14', 'M9 7h2', 'M13 7h2', 'M9 11h2', 'M13 11h2', 'M9 19v-4h6v4'],
  stadium: ['M2 12c0 3 4.5 5 10 5s10-2 10-5-4.5-5-10-5-10 2-10 5z', 'M2 12v4c0 2.5 4.5 4.5 10 4.5s10-2 10-4.5v-4'],
  dining: ['M7 3v18', 'M4 3v5a3 3 0 0 0 6 0V3', 'M17 3v18', 'M17 3c2 2 3 5 0 8'],
  shop: ['M3 9l1.5-5h15L21 9', 'M4 9v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9', 'M9 20v-6h6v6'],
  health: ['M12 5v14', 'M5 12h14'],
  edu: ['M2 9l10-5 10 5-10 5z', 'M6 11v5c0 2 3 3 6 3s6-1 6-3v-5'],
  landmark: ['M12 2l3 6 6 .8-4.5 4.2 1.2 6.2L12 16l-5.7 3.2 1.2-6.2L3 8.8 9 8z'],
  business: ['M5 20V6l7-3 7 3v14', 'M9 10h2', 'M13 10h2', 'M9 14h2', 'M13 14h2'],
};

function createTagIcon(iconKey) {
  const wrap = document.createElement('span');
  wrap.className = 'tag-icon';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of (TAG_SVG_PATHS[iconKey] ?? TAG_SVG_PATHS.business)) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  wrap.appendChild(svg);
  return wrap;
}

function renderDiscoveryTags(markers) {
  const frag = document.createDocumentFragment();
  for (const m of markers) {
    const tier = m.place.tier || 'commercial';
    const tag = document.createElement('button');
    tag.type = 'button';
    tag.className = `discovery-tag tier-${tier} vis-${m.visibilityConfidence || 'clear'}`;
    if (activePlaceId === m.place.id) tag.classList.add('selected');
    tag.style.left = `${(m.screenX * 100).toFixed(2)}%`;
    tag.style.top = `${(m.screenY * 100).toFixed(2)}%`;
    tag.setAttribute('aria-label', `${m.place.name}, ${m.place.category}, ${Math.round(m.distance)} m`);
    const brandAccent = resolveVerifiedBrandAccent(m.place.name);
    if (brandAccent?.accent) {
      tag.style.borderColor = brandAccent.accent;
    }

    tag.appendChild(createTagIcon(m.iconKey));
    const label = document.createElement('span');
    label.className = 'tag-label';
    label.textContent = m.place.name;
    tag.appendChild(label);

    if (m.occupantCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'tag-count';
      badge.textContent = `+${m.occupantCount}`;
      tag.appendChild(badge);
    }

    tag.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openPlaceResearch(m.place, { enrichOnline: true });
    });
    frag.appendChild(tag);
  }
  els.markersLayer.replaceChildren(frag);
}

function renderEdgeBanner(edge) {
  if (!edge?.shouldPrompt || !edge.nextRadius) {
    els.edgeBanner.hidden = true;
    return;
  }
  els.edgeSub.textContent = `Extend around ${activeExplorer?.zone.origin.shortName ?? 'this destination'} while keeping cached discoveries.`;
  els.edgeExpand.textContent = `Expand to ${formatDistance(edge.nextRadius)}`;
  els.edgeBanner.hidden = false;
}

function renderRadar() {
  if (!activeExplorer) return;
  radar.render({
    zone: activeExplorer.zone,
    cameraCoords: activeExplorer.currentCoords,
    cameraBearing: activeExplorer.cameraBearing,
    viewpoints: activeExplorer.getVisibleViewpoints(),
    places: activeExplorer.allPlaces,
    currentImageId: activeExplorer.currentImage?.id ?? null,
    discoveryRadius: activeExplorer.settings.buildingDiscoveryRadius,
  });
}

function handleExplorerEvent(event, payload) {
  if (event === 'transition') {
    els.veil.classList.toggle('active', payload.phase === 'start');
    return;
  }
  if (event === 'edge') {
    renderEdgeBanner(payload);
    return;
  }
  if (event === 'zoneChange') {
    syncRadiusUI(payload.zone.radiusMetres);
    setFeedback(`Exploration zone updated to ${formatDistance(payload.zone.radiusMetres)}.`);
    renderRadar();
    if (!els.nearbyPanel.hidden) renderNearbyList();
    return;
  }
  if (event === 'placesUpdated') {
    renderRadar();
    if (!els.nearbyPanel.hidden) renderNearbyList();
    return;
  }
  if (event === 'viewpoint' || event === 'viewpoints') {
    renderRadar();
    return;
  }
  if (event === 'viewpointError') {
    setFeedback(payload?.message || 'Could not load that viewpoint over the network.');
    return;
  }
  if (event === 'discovery') {
    els.hudHeading.textContent = `${cardinalLabel(payload.bearing)} · ${String(Math.round(payload.bearing)).padStart(3, '0')}°`;
    els.hudDiscovered.textContent = `${payload.counts.discovered} discovered`;
    renderDiscoveryTags(payload.visibleMarkers);
    if (payload.toastCandidate && els.researchPanel.hidden && !selectionTool.active) {
      showToast(payload.toastCandidate);
    }
    const modeLabel = activeExplorer?.mode === 'mapillary'
      ? (activeExplorer.isPano ? '360°' : 'Flat')
      : 'Demo';
    const cached = activeExplorer?.allPlaces?.length ?? 0;
    const mapShown = radar.lastDiagnostics?.clustersRendered ?? 0;
    const occluded = payload.counts.occluded ?? 0;
    els.stats.textContent = `${cached} in zone · ${mapShown} markers · ${payload.visibleMarkers.length} tags${occluded ? ` (${occluded} occluded)` : ''} · ${modeLabel}`;
    renderRadar();
  }
}

function teardownSession() {
  researchAbort?.abort();
  setFeedback('');
  hideToast();
  panel.hide();
  setSelectActive(false);
  setNearbyOpen(false);
  els.edgeBanner.hidden = true;
  els.markersLayer.replaceChildren();
  els.veil.classList.remove('active');
  activeExplorer?.dispose();
  activeExplorer = null;
  try { activeViewer?.remove(); } catch {}
  activeViewer = null;
  els.viewer.replaceChildren();
}

function showLoadingScreen(location, statusText) {
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchLocation.textContent = location.name;
  els.launchCoords.textContent = location.demo
    ? 'Offline procedural avenue · Not real-world photography'
    : `${formatCoord(location.lat, 'N', 'S')} · ${formatCoord(location.lng, 'E', 'W')} · ${formatDistance(EXPLORATION_SETTINGS.defaultRadius)} zone`;
  els.launchProgress.hidden = false;
  if (els.launchProgressLabel) els.launchProgressLabel.textContent = statusText;
  els.launchStatus.textContent = statusText;
  els.launchError.hidden = true;
  els.launchActions.hidden = true;
  els.launchSearchForm.hidden = true;
  els.launchSearchResults.hidden = true;
}

function showErrorScreen(message) {
  els.hud.hidden = true;
  els.launch.hidden = false;
  els.launchProgress.hidden = true;
  els.launchError.hidden = false;
  els.launchError.textContent = message;
  els.launchActions.hidden = false;
  els.launchSearchForm.hidden = false;
  els.btnRetry.disabled = false;
  els.btnDemo.disabled = false;
}

function enterExplorerUI(location, isDemo, explorer) {
  pendingExploreEnter = null;
  if (els.launchLightweightRow) els.launchLightweightRow.hidden = true;
  els.hudPlace.textContent = location.shortName ?? location.name;
  els.hudMode.textContent = isDemo ? 'Offline demo' : 'Live street';
  syncRadiusUI(explorer.zone.radiusMetres);
  els.discoveryRadius.value = String(explorer.settings.buildingDiscoveryRadius);
  els.discoveryRadiusOut.textContent = `${explorer.settings.buildingDiscoveryRadius} m`;
  els.autoDiscoverToggle.checked = explorer.settings.automaticDiscovery;
  els.visibilityToggle.checked = explorer.settings.requireCameraVisibility;
  syncLearningUI();
  syncRegionUI();
  syncRadarCollapseUI();
  els.launch.hidden = true;
  els.hud.hidden = false;
  setDrawerOpen(false);
  setSearchOpen(false);
  setNearbyOpen(false);
  if (lastViewNote) {
    setFeedback(lastViewNote);
    lastViewNote = null;
  }
}

function createRealViewer(token) {
  const viewer = new Viewer({
    accessToken: token,
    container: 'viewer',
    imageTiling: CONFIG.viewer.imageTiling,
    component: {
      cover: false,
      direction: true,
      sequence: false,
      cache: Boolean(CONFIG.viewer.cacheComponent),
    },
  });
  try {
    viewer.setTransitionMode(
      CONFIG.viewer.transitionMode === 'instant'
        ? TransitionMode.Instantaneous
        : TransitionMode.Default,
    );
  } catch {}
  return viewer;
}

const startup = new StartupController({
  onTeardown: teardownSession,
  onLoading: (location) => showLoadingScreen(
    location,
    location.demo
      ? 'Preparing offline demo neighbourhood…'
      : `Finding best view of ${location.shortName ?? location.name}…`,
  ),
  onStart: ({ isDemo, explorer }, location) => enterExplorerUI(location, isDemo, explorer),
  onError: (error) => {
    pendingExploreEnter = null;
    const classified = classifyMapillaryError(error);
    showErrorScreen(classified.message);
  },
});

function startDestination(destination, { isRetry = false, radiusMetres } = {}) {
  lastDestination = destination;
  lastViewNote = null;
  const token = resolveMapillaryToken(window.location.search);
  researchEngine.setToken(token);
  const run = isRetry ? startup.retry.bind(startup) : startup.run.bind(startup);

  return run(destination, async ({ isStale }) => {
    const coreBoot = ensureCoreAiReadyOnce();
    const zone = createZoneForDestination(destination, radiusMetres);
    const match = await findBestStartImage(token, zone.origin, {
      maxRadius: zone.radiusMetres,
      onProgress: (msg) => {
        if (isStale()) return;
        if (els.launchProgressLabel) els.launchProgressLabel.textContent = msg;
      },
    });
    if (isStale()) return { isDemo: false, explorer: null };

    lastViewNote = match.viewReason || `${match.distanceMetres} m from target`;
    const openMsg = match.isPano
      ? `Opening 360° view (~${match.distanceMetres} m away)…`
      : `Opening best street view (~${match.distanceMetres} m away)…`;
    if (els.launchProgressLabel) els.launchProgressLabel.textContent = openMsg;
    els.launchStatus.textContent = 'Connecting interactive panorama & local discovery zone…';

    const viewer = createRealViewer(token);
    activeViewer = viewer;
    const explorer = new Explorer(viewer, {
      zone,
      mode: 'mapillary',
      token,
      placesRepo,
      onEvent: handleExplorerEvent,
    });
    activeExplorer = explorer;
    const candidateIds = [match.id, ...(Array.isArray(match.fallbackIds) ? match.fallbackIds : [])].filter(Boolean);
    let startedOk = false;
    let lastStartErr = null;
    for (const candidateId of candidateIds) {
      if (isStale()) return { isDemo: false, explorer: null };
      try {
        await explorer.start(candidateId);
        startedOk = true;
        break;
      } catch (err) {
        lastStartErr = err;
        const msg = String(err?.message || err || '');
        if (!/request timeout|timed out|request error|response empty/i.test(msg)) throw err;
        if (els.launchProgressLabel) els.launchProgressLabel.textContent = 'Connection timed out — trying nearby viewpoint…';
      }
    }
    if (!startedOk && lastStartErr) throw lastStartErr;
    modelRegistry.setStage('appInit', 'done', `${destination.shortName ?? destination.name} street imagery ready`);

    // Allow immediate entry if user taps "Continue in lightweight mode" OR once Core OCR finishes (bounded soft wait).
    await new Promise((resolve) => {
      pendingExploreEnter = () => resolve();
      renderModelRegistryUI(modelRegistry.getSnapshot());
      const softTimer = window.setTimeout(resolve, 4500);
      coreBoot.then(() => {
        window.clearTimeout(softTimer);
        resolve();
      });
    });

    return { isDemo: false, explorer };
  });
}

function startDemoZone() {
  const demoDest = { id: 'demo-avenue', name: 'Demo Avenue', shortName: 'Demo Avenue', lat: 0, lng: 0, demo: true };
  lastViewNote = 'Offline demo neighbourhood (not real-world photography)';
  return startup.retry(demoDest, async ({ isStale }) => {
    const coreBoot = ensureCoreAiReadyOnce();
    if (isStale()) return { isDemo: true, explorer: null };
    const zone = createZoneForDestination(demoDest, EXPLORATION_SETTINGS.defaultRadius);
    const viewer = new Viewer({
      container: 'viewer',
      dataProvider: new DemoProvider(),
      component: { cover: false, direction: true, sequence: false },
    });
    activeViewer = viewer;
    const explorer = new Explorer(viewer, { zone, mode: 'demo', placesRepo, onEvent: handleExplorerEvent });
    activeExplorer = explorer;
    await explorer.start(DEMO_START_ID);
    modelRegistry.setStage('appInit', 'done', 'Offline demo avenue loaded');
    await Promise.race([coreBoot, new Promise((r) => window.setTimeout(r, 1500))]);
    return { isDemo: true, explorer };
  });
}

function renderSearchItems(results, listEl, statusEl, onPick, groups = null) {
  const frag = document.createDocumentFragment();
  const appendItem = (item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-item';
    const head = document.createElement('div');
    head.className = 'search-item-head';
    const logoCandidates = resolveBusinessLogoCandidates({
      name: item.shortName,
      website: item.website,
    });
    const logoImg = logoCandidates.length
      ? buildVerifiedLogoNode(logoCandidates, `${item.shortName} logo`, {
        className: 'brand-logo-sm',
        onFallback: (el) => el.remove(),
      })
      : null;
    const title = document.createElement('strong');
    title.textContent = item.shortName;
    if (logoImg) head.append(logoImg, title);
    else head.appendChild(title);

    const sub = document.createElement('span');
    const coordStr = (Number.isFinite(item.lat) && Number.isFinite(item.lng))
      ? `${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}`
      : 'Search for verified locations';
    sub.textContent = item.subtitle || coordStr;
    btn.append(head, sub);
    btn.addEventListener('click', () => {
      if (item.isVirtual || !Number.isFinite(item.lat) || !Number.isFinite(item.lng)) {
        runSearch(item.searchQuery || item.shortName, listEl, statusEl, onPick);
      } else {
        onPick(item);
      }
    });
    const li = document.createElement('li');
    li.appendChild(btn);
    frag.appendChild(li);
  };

  if (Array.isArray(groups) && groups.length > 1) {
    for (const g of groups) {
      const header = document.createElement('li');
      header.className = 'search-group-label';
      header.textContent = g.label;
      frag.appendChild(header);
      for (const item of g.items) appendItem(item);
    }
  } else {
    for (const item of results) appendItem(item);
  }
  listEl.replaceChildren(frag);
  listEl.hidden = false;
}

/** Policy-compliant debounced Photon autocomplete with hard timeouts & stale-request guard. */
function scheduleAutocomplete(query, listEl, statusEl, onPick) {
  if (autocompleteTimer) window.clearTimeout(autocompleteTimer);
  const clean = query.trim();
  if (clean.length < CONFIG.places.autocompleteMinChars) {
    autocompleteReqId += 1;
    listEl.replaceChildren();
    if (statusEl) statusEl.hidden = true;
    return;
  }
  const reqId = ++autocompleteReqId;
  autocompleteTimer = window.setTimeout(async () => {
    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    if (statusEl) { statusEl.hidden = false; statusEl.textContent = 'Finding suggestions…'; }
    try {
      const { results, groups, notice } = await autocompleteDestinations(clean, {
        biasCoords: activeExplorer?.currentCoords ?? null,
        userRegion: locationService.region,
        limit: 6,
        signal: searchAbort.signal,
      });
      if (reqId !== autocompleteReqId) return;
      if (!results.length) {
        listEl.replaceChildren();
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.textContent = notice || 'No matching suggestions yet.';
        }
        return;
      }
      if (statusEl) {
        if (notice) { statusEl.hidden = false; statusEl.textContent = notice; }
        else statusEl.hidden = true;
      }
      renderSearchItems(results, listEl, statusEl, onPick, groups);
    } catch (err) {
      if (reqId !== autocompleteReqId || err?.name === 'AbortError') return;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = 'Suggestions temporarily unavailable — press Go to search.';
      }
    }
  }, CONFIG.places.autocompleteDebounceMs);
}

async function runSearch(query, listEl, statusEl, onPick) {
  if (autocompleteTimer) window.clearTimeout(autocompleteTimer);
  const clean = query.trim();
  if (!clean) return;
  if (searchAbort) searchAbort.abort();
  searchAbort = new AbortController();

  if (statusEl) { statusEl.hidden = false; statusEl.textContent = 'Searching destinations…'; }
  listEl.replaceChildren();
  listEl.hidden = false;

  try {
    const results = await searchDestination(clean, {
      biasCoords: activeExplorer?.currentCoords ?? null,
      userRegion: locationService.region,
      signal: searchAbort.signal,
    });
    if (!results.length) {
      if (statusEl) statusEl.textContent = 'No matching destination found. Try a city or coordinates.';
      return;
    }
    if (statusEl) statusEl.hidden = true;
    renderSearchItems(results, listEl, statusEl, onPick);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (statusEl) { statusEl.hidden = false; statusEl.textContent = err?.message || 'Search failed. Try entering coordinates.'; }
  }
}

// --- Event wiring ---
els.drawerToggle.addEventListener('click', () => setDrawerOpen(els.drawer.hidden));
els.searchOpenBtn.addEventListener('click', () => setSearchOpen(els.searchPanel.hidden));
els.nearbyToggle.addEventListener('click', () => setNearbyOpen(els.nearbyPanel.hidden));
els.selectToggle.addEventListener('click', () => setSelectActive(!selectionTool.active));
els.selToolbarCancel.addEventListener('click', () => setSelectActive(false));
els.selClear.addEventListener('click', () => selectionTool.clearSelection());
els.selCancel.addEventListener('click', () => setSelectActive(false));
els.selResearch.addEventListener('click', () => runSelectionResearch());
els.selExpand?.addEventListener('click', () => selectionTool.expandCurrentSelection(1.35));
els.selEdit?.addEventListener('click', () => {
  hideSelectionActions();
  selectionTool.editSelection();
  setFeedback('Draw or adjust your selection boundaries.');
});
els.hudSaveBtn?.addEventListener('click', () => {
  if (!activeExplorer) return;
  const saved = researchEngine.saveDiscovery({
    dossier: panel.currentDossier,
    explorerState: buildExplorerSaveSnapshot(),
  });
  if (saved) {
    els.hudSaveBtn.classList.add('saved');
    window.setTimeout(() => els.hudSaveBtn?.classList.remove('saved'), 1800);
    setFeedback('Discovery saved.');
  }
});

els.selectionToolbar.addEventListener('click', (e) => {
  const modeBtn = e.target.closest('[data-mode]');
  if (modeBtn) {
    selectionTool.setMode(modeBtn.dataset.mode);
    els.selectionToolbar.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('active', b === modeBtn));
    hideSelectionActions();
    return;
  }
  const ctxBtn = e.target.closest('[data-ctx]');
  if (ctxBtn) {
    scanContextMode = ctxBtn.dataset.ctx;
    savePreference(PREF_KEYS.contextMode, scanContextMode);
    syncContextModeUI();
  }
});

els.nearbyFilters.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter]');
  if (!btn) return;
  nearbyFilter = btn.dataset.filter;
  els.nearbyFilters.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
  renderNearbyList();
});

els.radarLegend.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tier]');
  if (!btn) return;
  const enabled = radar.toggleTier(btn.dataset.tier);
  btn.classList.toggle('active', enabled);
  btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  renderRadar();
});

els.btnRetry.addEventListener('click', () => {
  els.btnRetry.disabled = true;
  startDestination(lastDestination, { isRetry: true });
});
els.btnDemo.addEventListener('click', () => {
  els.btnDemo.disabled = true;
  startDemoZone();
});

els.destSearchInput.addEventListener('input', () => {
  scheduleAutocomplete(els.destSearchInput.value, els.destSearchResults, els.destSearchStatus, (dest) => {
    setSearchOpen(false);
    startDestination(dest, { isRetry: true });
  });
});

els.destSearchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch(els.destSearchInput.value, els.destSearchResults, els.destSearchStatus, (dest) => {
    setSearchOpen(false);
    startDestination(dest, { isRetry: true });
  });
});

els.launchSearchInput.addEventListener('input', () => {
  scheduleAutocomplete(els.launchSearchInput.value, els.launchSearchResults, null, (dest) => {
    startDestination(dest, { isRetry: true });
  });
});

els.launchSearchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch(els.launchSearchInput.value, els.launchSearchResults, null, (dest) => {
    startDestination(dest, { isRetry: true });
  });
});

els.presetTs.addEventListener('click', () => { setSearchOpen(false); startDestination(CONFIG.locations[0], { isRetry: true }); });
els.presetKampala.addEventListener('click', () => { setSearchOpen(false); startDestination(CONFIG.locations[1], { isRetry: true }); });
els.presetBou.addEventListener('click', () => { setSearchOpen(false); startDestination(CONFIG.locations[2], { isRetry: true }); });
els.presetDemo.addEventListener('click', () => { setSearchOpen(false); startDemoZone(); });

els.radiusChoices.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-radius]');
  if (!btn || !activeExplorer) return;
  activeExplorer.setExplorationRadius(Number(btn.dataset.radius));
});

els.discoveryRadius.addEventListener('input', () => {
  const val = Number(els.discoveryRadius.value);
  els.discoveryRadiusOut.textContent = `${val} m`;
  activeExplorer?.setDiscoveryRadius(val);
});

els.autoDiscoverToggle.addEventListener('change', () => {
  activeExplorer?.setAutomaticDiscovery(els.autoDiscoverToggle.checked);
  if (!els.autoDiscoverToggle.checked) hideToast();
});

els.visibilityToggle.addEventListener('change', () => {
  activeExplorer?.setRequireCameraVisibility(els.visibilityToggle.checked);
});

els.openSavedBtn.addEventListener('click', () => {
  setDrawerOpen(false);
  panel.showSavedList(researchEngine.saved);
});

els.clearLearningBtn?.addEventListener('click', () => {
  researchEngine.learningStore?.clearAll();
  syncLearningUI();
  setFeedback('Local recognition memory cleared.');
});

els.toastOpen.addEventListener('click', () => {
  if (toastCandidate?.place) openPlaceResearch(toastCandidate.place, { enrichOnline: true });
});
els.toastDismiss.addEventListener('click', () => {
  if (toastCandidate?.place) activeExplorer?.dismissPlace(toastCandidate.place.id);
  hideToast();
});

els.edgeExpand.addEventListener('click', () => activeExplorer?.expandZoneToNextTier());
els.edgeKeep.addEventListener('click', () => activeExplorer?.dismissEdgePrompt());

// PWA, Minimap Toggle, AI Model Cache, Geolocation Consent & Modal Wiring
els.btnLightweight?.addEventListener('click', () => {
  pendingExploreEnter?.();
});
els.radarToggleBtn?.addEventListener('click', () => {
  radarCollapsed = !radarCollapsed;
  syncRadarCollapseUI();
});
els.btnSwReload?.addEventListener('click', () => pwa.applyUpdate());
els.btnSwDismiss?.addEventListener('click', () => { if (els.swUpdateBanner) els.swUpdateBanner.hidden = true; });
els.btnInstallApp?.addEventListener('click', async () => {
  const res = await pwa.promptInstall();
  if (res.outcome === 'accepted') setFeedback('Walk Explorer installed!');
});
els.btnIosInstall?.addEventListener('click', () => {
  if (els.iosInstallModal) els.iosInstallModal.hidden = false;
});
els.iosInstallClose?.addEventListener('click', () => {
  if (els.iosInstallModal) els.iosInstallModal.hidden = true;
});

function openLocationConsentModal() {
  if (els.geoConsentModal) els.geoConsentModal.hidden = false;
}

els.btnUseLocation?.addEventListener('click', openLocationConsentModal);
els.launchUseLocation?.addEventListener('click', openLocationConsentModal);
els.geoCancelBtn?.addEventListener('click', () => {
  if (els.geoConsentModal) els.geoConsentModal.hidden = true;
});
els.geoAllowBtn?.addEventListener('click', async () => {
  els.geoAllowBtn.disabled = true;
  els.geoAllowBtn.textContent = 'Detecting area…';
  const res = await locationService.requestCurrentLocation();
  els.geoAllowBtn.disabled = false;
  els.geoAllowBtn.textContent = 'Allow approximate location';
  if (els.geoConsentModal) els.geoConsentModal.hidden = true;
  syncRegionUI();
  if (!els.hud.hidden) setFeedback(res.message);
  else if (els.destSearchStatus && res.message) {
    els.destSearchStatus.hidden = false;
    els.destSearchStatus.textContent = res.message;
  }
  if (res.ok && els.destSearchInput?.value?.trim()) {
    scheduleAutocomplete(els.destSearchInput.value, els.destSearchResults, els.destSearchStatus, (dest) => {
      setSearchOpen(false);
      startDestination(dest, { isRetry: true });
    });
  }
});

const clearSavedRegion = () => {
  locationService.clearLocation();
  syncRegionUI();
  setFeedback('Area priority cleared — using global search ranking.');
};
els.btnClearRegion?.addEventListener('click', clearSavedRegion);
els.btnClearLocation?.addEventListener('click', clearSavedRegion);

els.btnPrecacheQwen?.addEventListener('click', async () => {
  els.btnPrecacheQwen.disabled = true;
  els.btnPrecacheQwen.textContent = 'Caching Qwen3-VL-2B…';
  setFeedback('Caching Qwen3-VL-2B weights persistently…');
  await requestPersistentDeviceStorage().catch(() => false);
  try {
    const out = await prepareQwen3Vl({
      hardware: hardwareProfile,
      mode: hardwareProfile.hasWebGpu && hardwareProfile.memoryGb >= 6 ? 'full' : 'cache-only',
      onProgress: (m) => setFeedback(m),
    });
    setFeedback(out?.ready
      ? 'Qwen3-VL-2B cached and warmed up!'
      : (out?.cachedOnly ? 'Qwen3-VL-2B weights cached & verified.' : (out?.strategy?.reason || 'Could not cache Qwen3-VL-2B.')));
  } catch (err) {
    setFeedback(`Model caching stopped: ${err?.message || 'network or quota issue'}`);
  } finally {
    els.btnPrecacheQwen.disabled = false;
    els.btnPrecacheQwen.textContent = 'Cache Qwen3-VL-2B weights (~1.38 GB)';
    refreshStorageSummaryUI();
  }
});

els.btnClearModels?.addEventListener('click', async () => {
  await modelRegistry.clearModelCaches();
  await refreshStorageSummaryUI();
  setFeedback('AI model cache cleared. Your saved discoveries were preserved.');
});

window.addEventListener('keydown', (e) => {
  const inInput = e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA';
  if (e.key === 'Escape') {
    if (els.geoConsentModal && !els.geoConsentModal.hidden) els.geoConsentModal.hidden = true;
    else if (els.iosInstallModal && !els.iosInstallModal.hidden) els.iosInstallModal.hidden = true;
    else if (selectionTool.active) setSelectActive(false);
    else if (!els.researchPanel.hidden) panel.hide();
    else if (!els.nearbyPanel.hidden) setNearbyOpen(false);
    else if (!els.searchPanel.hidden) setSearchOpen(false);
    else if (!els.drawer.hidden) setDrawerOpen(false);
    return;
  }
  if (inInput) return;
  if (e.key === 'h' || e.key === 'H') setDrawerOpen(els.drawer.hidden);
  else if (e.key === 'n' || e.key === 'N') setNearbyOpen(els.nearbyPanel.hidden);
  else if (e.key === 's' || e.key === 'S') setSelectActive(!selectionTool.active);
  else if (e.key === '/') { e.preventDefault(); setSearchOpen(els.searchPanel.hidden); }
});

// --- Boot PWA lifecycle & initial destination ---
syncRegionUI();
syncRadarCollapseUI();
pwa.init();

const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get('demo') === '1') {
  startDemoZone();
} else {
  startDestination(CONFIG.defaultLocation);
}
