// Unified dynamic Research Panel (desktop side panel / mobile bottom sheet).
// Strictly separates user-facing research intelligence from raw technical diagnostics:
//   - Verified brand logo + restrained brand accent colour (--rp-brand-accent)
//   - Subject hierarchy (Primary Subject vs Visual Evidence vs Associated vs Nearby Business)
//   - Clean Extracted Text (reliable lines + "Possible text" — zero raw OCR pass debug jargon)
//   - Local Branch vs Global Company (history, founders, current vs former leadership w/ P582 check)
//   - Ordering, delivery & careers links
//   - Verified Wikimedia Commons photos honestly labelled (exact branch vs brand-general)
//   - Interactive DEEP DIG button with real progressive step states
//   - Other branches (in-zone + regional click-to-navigate) & nearby context
//   - Collapsed `<details>` Developer diagnostics drawer at the bottom
//   - Full Saved Discoveries view (Open/Restore Viewpoint, Rename, Delete, Enrichment History)
// Strictly uses safe DOM rendering (`textContent` / `replaceChildren`) and validated `http:`/`https:` URLs.
import { validateExtractedUrl } from './ocr.js';

function h(tag, cls = '', text = null) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== null && text !== undefined) el.textContent = String(text);
  return el;
}

function safeUrl(rawUrl) {
  const check = validateExtractedUrl(rawUrl);
  return check.valid ? check.url : null;
}

function safeLink(label, rawUrl, cls = 'rp-link') {
  const url = safeUrl(rawUrl);
  if (!url) return null;
  const a = document.createElement('a');
  a.className = cls;
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  return a;
}

function addSection(parent, title, bodyNode, extraCls = '') {
  if (!bodyNode) return null;
  const sec = h('section', `rp-section ${extraCls}`.trim());
  sec.appendChild(h('h3', 'rp-section-title', title));
  sec.appendChild(bodyNode);
  parent.appendChild(sec);
  return sec;
}

function kvRow(list, label, value, isUrl = false) {
  if (!value) return;
  const dt = h('dt', '', label);
  const dd = h('dd');
  if (isUrl) {
    const a = safeLink(String(value).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), value);
    if (!a) return;
    dd.appendChild(a);
  } else {
    dd.textContent = String(value);
  }
  list.append(dt, dd);
}

const CONFIDENCE_LABELS = {
  confirmed: { text: 'Confirmed', cls: 'badge-confirmed' },
  probable: { text: 'Probable', cls: 'badge-probable' },
  unverified: { text: 'Unverified', cls: 'badge-unverified' },
  unavailable: { text: 'Not available', cls: 'badge-unavailable' },
};

const CONF_ROW_META = [
  ['ocr', 'Text clarity'],
  ['objectRecognition', 'Object recognition'],
  ['contextualRelationship', 'Context link'],
  ['entityIdentification', 'Entity match'],
  ['geographicalMatch', 'Location match'],
  ['sourceVerification', 'Source strength'],
];

const CATEGORY_SVG_PATHS = {
  bank: ['M3 10h18', 'M5 10v7', 'M9 10v7', 'M15 10v7', 'M19 10v7', 'M2 17h20', 'M12 3l10 5H2z'],
  government: ['M12 3l9 4v2H3V7z', 'M5 11v7', 'M12 11v7', 'M19 11v7', 'M3 20h18'],
  hotel: ['M4 19V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14', 'M9 7h2', 'M13 7h2', 'M9 11h2', 'M13 11h2', 'M9 19v-4h6v4'],
  dining: ['M7 3v18', 'M4 3v5a3 3 0 0 0 6 0V3', 'M17 3v18', 'M17 3c2 2 3 5 0 8'],
  vehicle: ['M3 13l2-5h14l2 5', 'M2 13h20v5H2z', 'M6 18a2 2 0 1 0 0-4', 'M18 18a2 2 0 1 0 0-4'],
  sign: ['M4 6h16v10H4z', 'M12 16v5', 'M8 21h8'],
  landmark: ['M12 2l3 6 6 .8-4.5 4.2 1.2 6.2L12 16l-5.7 3.2 1.2-6.2L3 8.8 9 8z'],
  business: ['M5 20V6l7-3 7 3v14', 'M9 10h2', 'M13 10h2', 'M9 14h2', 'M13 14h2'],
};

function categoryIconKey(category = '') {
  const c = String(category).toLowerCase();
  if (c.includes('bank')) return 'bank';
  if (c.includes('government') || c.includes('public') || c.includes('institution')) return 'government';
  if (c.includes('hotel') || c.includes('hospitality')) return 'hotel';
  if (c.includes('restaurant') || c.includes('café') || c.includes('cafe') || c.includes('dining') || c.includes('food')) return 'dining';
  if (c.includes('vehicle') || c.includes('car') || c.includes('truck') || c.includes('bus') || c.includes('van')) return 'vehicle';
  if (c.includes('sign') || c.includes('billboard') || c.includes('advert')) return 'sign';
  if (c.includes('landmark')) return 'landmark';
  return 'business';
}

function createCategoryIcon(category) {
  const wrap = h('span', 'rp-brand-icon');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of (CATEGORY_SVG_PATHS[categoryIconKey(category)] ?? CATEGORY_SVG_PATHS.business)) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  wrap.appendChild(svg);
  return wrap;
}

/** Shared safe logo image builder with ordered multi-tier fallback chaining. */
export function buildVerifiedLogoNode(candidates = [], alt = '', { className = 'brand-logo-sm', onFallback } = {}) {
  const validUrls = [...new Set(
    (Array.isArray(candidates) ? candidates : [candidates])
      .map((u) => safeUrl(u))
      .filter(Boolean),
  )];
  if (!validUrls.length) return null;

  const img = document.createElement('img');
  img.className = className;
  img.alt = alt || 'Verified logo';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  let idx = 0;
  img.src = validUrls[0];
  img.addEventListener('error', () => {
    idx += 1;
    if (idx < validUrls.length) {
      img.src = validUrls[idx];
    } else {
      onFallback?.(img);
    }
  });
  return img;
}

function createBrandBadgeNode(dossier) {
  const candidates = [
    ...(Array.isArray(dossier.logoCandidates) ? dossier.logoCandidates : []),
    ...(Array.isArray(dossier.companyProfile?.logoCandidates) ? dossier.companyProfile.logoCandidates : []),
    dossier.logoUrl,
    dossier.companyProfile?.logoUrl,
  ];
  const wrap = h('span', 'rp-brand-logo-wrap');
  const img = buildVerifiedLogoNode(candidates, `${dossier.title} logo`, {
    className: 'rp-brand-logo',
    onFallback: () => wrap.replaceWith(createCategoryIcon(dossier.category)),
  });
  if (!img) return createCategoryIcon(dossier.category);
  wrap.appendChild(img);
  return wrap;
}

function initialsOf(name = '') {
  return String(name).trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';
}

function renderPersonRow(person) {
  const row = h('div', 'rp-person-row');
  const thumbUrl = safeUrl(person.imageUrl);
  if (thumbUrl) {
    const img = document.createElement('img');
    img.className = 'rp-person-thumb';
    img.src = thumbUrl;
    img.alt = person.name;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.replaceWith(h('span', 'rp-person-initials', initialsOf(person.name)));
    });
    row.appendChild(img);
  } else {
    row.appendChild(h('span', 'rp-person-initials', initialsOf(person.name)));
  }

  const info = h('div', 'rp-person-info');
  const top = h('div', 'rp-kicker-row');
  if (person.referenceUrl) {
    const a = safeLink(person.name, person.referenceUrl, 'rp-person-name');
    top.appendChild(a || h('strong', 'rp-person-name', person.name));
  } else {
    top.appendChild(h('strong', 'rp-person-name', person.name));
  }
  if (person.role?.includes('CEO') || person.role?.includes('Director')) {
    top.appendChild(h('span', `rp-badge ${person.isCurrent ? 'badge-confirmed' : 'badge-unverified'}`, person.isCurrent ? 'Current' : 'Former'));
  }
  info.appendChild(top);
  const sub = [person.role, person.description].filter(Boolean).join(' · ');
  if (sub) info.appendChild(h('p', 'rp-muted', sub));
  row.appendChild(info);
  return row;
}

function scopeBadgeMeta(scope) {
  if (scope === 'branch') return { text: 'Matches area', cls: 'badge-confirmed' };
  if (scope === 'brand-general') return { text: 'Same brand', cls: 'badge-probable' };
  return { text: 'General', cls: 'badge-unverified' };
}

function buildDeepDigStepsNode(steps = [], error = null) {
  const wrap = h('div', 'rp-deep-dig-steps');
  for (const s of steps) {
    const row = h('div', `rp-step-row status-${s.status}`);
    const dot = h('span', 'rp-step-dot', s.status === 'done' ? '✓' : (s.status === 'loading' ? '…' : (s.status === 'error' ? '!' : '–')));
    const copy = h('div', 'rp-step-copy');
    copy.appendChild(h('strong', '', s.label));
    if (s.detail) copy.appendChild(h('span', 'rp-muted', s.detail));
    row.append(dot, copy);
    wrap.appendChild(row);
  }
  if (error) wrap.appendChild(h('p', 'rp-warn', error));
  return wrap;
}

function buildDiagnosticsDrawer(dossier) {
  const diag = dossier.diagnostics;
  const engines = diag?.engineStatus || dossier.engineStatus || [];
  const hasOcrDiag = Boolean(diag?.ocr);
  const hasCoords = Boolean(diag?.selectionBbox || diag?.basicBbox);
  if (!hasOcrDiag && !engines.length && !hasCoords) return null;

  const details = h('details', 'rp-diagnostics');
  details.appendChild(h('summary', 'rp-diagnostics-summary', 'Developer diagnostics'));
  const content = h('div', 'rp-diagnostics-body');

  if (diag?.ocr) {
    const o = diag.ocr;
    const kv = h('dl', 'rp-kv');
    kvRow(kv, 'OCR engine', o.engine || o.modelTier || 'local');
    kvRow(kv, 'Model tier', o.modelTier);
    kvRow(kv, 'OCR confidence', `${o.rawConfidence ?? o.confidence ?? 0}%`);
    kvRow(kv, 'Best pass', o.bestPass || 'none');
    kvRow(kv, 'Engine agreement', Number.isFinite(o.agreementScore) ? `${Math.round(o.agreementScore * 100)}%` : 'n/a');
    if (o.cropWidth && o.cropHeight) kvRow(kv, 'Crop size', `${o.cropWidth}×${o.cropHeight}px`);
    if (o.sharpness !== undefined && o.sharpness !== null) kvRow(kv, 'Sharpness', String(o.sharpness));
    if (o.detProvider || o.recProvider) kvRow(kv, 'ORT providers', `${o.detProvider || '?'} / ${o.recProvider || '?'}`);
    if (diag.sourceChoice?.sourceKind) kvRow(kv, 'Image source', `${diag.sourceChoice.sourceKind} (${diag.sourceChoice.reason || ''})`.trim());
    if (diag.colorHints?.visualCue) kvRow(kv, 'Palette cue', diag.colorHints.visualCue);
    if (o.disagreementTokens?.length) kvRow(kv, 'Disagreements', o.disagreementTokens.join(', '));
    if (o.originalRawText) kvRow(kv, 'Raw pre-clean text', o.originalRawText.slice(0, 220));
    if (o.uncertainTokens?.length) kvRow(kv, 'Uncertain tokens', o.uncertainTokens.join(', '));
    content.appendChild(kv);

    if (o.passSummaries?.length) {
      const pList = h('ul', 'rp-engine-list');
      for (const ps of o.passSummaries) {
        const li = h('li', 'rp-engine-item');
        li.appendChild(h('span', '', ps.passName || ps.name || ps.pass || 'pass'));
        li.appendChild(h('span', 'mono', `${Math.round(ps.confidence ?? 0)}% · ${ps.length ?? ps.chars ?? ps.charCount ?? 0} ch`));
        pList.appendChild(li);
      }
      content.appendChild(pList);
    }
  }

  if (engines.length) {
    content.appendChild(h('p', 'rp-kicker', `Recognition engines (${diag?.hardwareTier || dossier.hardwareTier || 'balanced'})`));
    const engList = h('ul', 'rp-engine-list');
    for (const e of engines) {
      const li = h('li', `rp-engine-item status-${e.status}`);
      li.appendChild(h('span', '', e.label));
      const right = e.status === 'fulfilled'
        ? `${e.durationMs} ms`
        : (e.status === 'rejected' ? 'Failed (isolated)' : 'Skipped');
      li.appendChild(h('span', 'mono', right));
      engList.appendChild(li);
    }
    content.appendChild(engList);
  }

  if (diag?.selectionBbox) {
    const b = diag.selectionBbox;
    content.appendChild(h('p', 'mono rp-time', `bbox: x=${Math.round(b.minX)} y=${Math.round(b.minY)} w=${Math.round(b.width)} h=${Math.round(b.height)}`));
  }
  if (diag?.basicBbox) {
    const bb = diag.basicBbox;
    content.appendChild(h('p', 'mono rp-time', `pano: [${bb.minX.toFixed(3)}, ${bb.minY.toFixed(3)}] → [${bb.maxX.toFixed(3)}, ${bb.maxY.toFixed(3)}]`));
  }

  details.appendChild(content);
  return details;
}

export class ResearchPanel {
  constructor(root, {
    onClose,
    onBack,
    onSaveToggle,
    onResearchAgain,
    onAcceptSuggestion,
    onSelectClusterPlace,
    onViewLocation,
    onSelectOccupant,
    onRecordCorrection,
    onDeepDig,
    onRunVisualAi,
    onOpenSaved,
    onRenameSaved,
    onDeleteSaved,
    onNavigateBranch,
    onCancel,
    onCopyFeedback,
  } = {}) {
    this.root = root;
    this.onClose = onClose;
    this.onBack = onBack;
    this.onSaveToggle = onSaveToggle;
    this.onResearchAgain = onResearchAgain;
    this.onAcceptSuggestion = onAcceptSuggestion;
    this.onSelectClusterPlace = onSelectClusterPlace;
    this.onViewLocation = onViewLocation;
    this.onSelectOccupant = onSelectOccupant;
    this.onRecordCorrection = onRecordCorrection;
    this.onDeepDig = onDeepDig;
    this.onRunVisualAi = onRunVisualAi;
    this.onOpenSaved = onOpenSaved;
    this.onRenameSaved = onRenameSaved;
    this.onDeleteSaved = onDeleteSaved;
    this.onNavigateBranch = onNavigateBranch;
    this.onCancel = onCancel;
    this.onCopyFeedback = onCopyFeedback;

    this.minimised = false;
    this.expanded = false;
    this.currentDossier = null;
    this._deepDigSlot = null;
  }

  _clearBrandAccent() {
    this.root.style.removeProperty('--rp-brand-accent');
    this.root.style.removeProperty('--rp-brand-soft');
    this.root.classList.remove('has-brand-accent');
  }

  _applyBrandAccent(brandAccent) {
    if (brandAccent?.accent) {
      this.root.style.setProperty('--rp-brand-accent', brandAccent.accent);
      this.root.style.setProperty('--rp-brand-soft', brandAccent.soft || 'rgba(228, 161, 60, 0.14)');
      this.root.classList.add('has-brand-accent');
    } else {
      this._clearBrandAccent();
    }
  }

  hide() {
    this.currentDossier = null;
    this._deepDigSlot = null;
    this._clearBrandAccent();
    this.root.hidden = true;
    this.root.classList.remove('minimised', 'expanded');
    this.root.replaceChildren();
  }

  showLoading(message = 'Investigating selection…') {
    this.currentDossier = null;
    this._deepDigSlot = null;
    this._clearBrandAccent();
    this.minimised = false;
    this.root.hidden = false;
    this.root.classList.remove('minimised');

    const handle = h('div', 'rp-sheet-handle');
    handle.setAttribute('aria-hidden', 'true');
    const header = h('header', 'rp-header');
    const titleBox = h('div');
    titleBox.appendChild(h('p', 'rp-kicker', 'Visual research'));
    titleBox.appendChild(h('h2', 'rp-title', 'Investigating…'));
    const actions = h('div', 'rp-head-actions');
    const cancelBtn = h('button', 'icon-btn', 'Cancel');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => this.onCancel?.());
    actions.appendChild(cancelBtn);
    header.append(titleBox, actions);

    const body = h('div', 'rp-body');
    const bar = h('div', 'progress-track');
    bar.appendChild(h('div', 'progress-bar'));
    body.appendChild(bar);
    body.appendChild(h('p', 'rp-progress-text', message));
    this.root.replaceChildren(handle, header, body);
  }

  showClusterPicker(places) {
    this.currentDossier = null;
    this._deepDigSlot = null;
    this._clearBrandAccent();
    this.minimised = false;
    this.root.hidden = false;
    this.root.classList.remove('minimised', 'expanded');

    const handle = h('div', 'rp-sheet-handle');
    handle.setAttribute('aria-hidden', 'true');
    const header = h('header', 'rp-header');
    const titleBox = h('div');
    titleBox.appendChild(h('p', 'rp-kicker', 'Multiple establishments'));
    titleBox.appendChild(h('h2', 'rp-title', `${places.length} places here`));
    const closeBtn = h('button', 'icon-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close panel');
    closeBtn.addEventListener('click', () => this.onClose?.());
    header.append(titleBox, closeBtn);

    const body = h('div', 'rp-body');
    const list = h('div', 'rp-cluster-list');
    for (const p of places) {
      const btn = h('button', 'search-item');
      btn.type = 'button';
      const dotRow = h('div', 'rp-cluster-item-head');
      dotRow.appendChild(h('span', `legend-dot tier-${p.tier || 'commercial'}`));
      dotRow.appendChild(h('strong', '', p.name));
      btn.appendChild(dotRow);
      btn.appendChild(h('span', '', p.category || 'Establishment'));
      btn.addEventListener('click', () => this.onSelectClusterPlace?.(p));
      list.appendChild(btn);
    }
    body.appendChild(list);
    this.root.replaceChildren(handle, header, body);
  }

  showSavedList(savedItems = []) {
    this.currentDossier = null;
    this._deepDigSlot = null;
    this._clearBrandAccent();
    this.minimised = false;
    this.root.hidden = false;
    this.root.classList.remove('minimised');

    const handle = h('div', 'rp-sheet-handle');
    handle.setAttribute('aria-hidden', 'true');
    const header = h('header', 'rp-header');
    const titleBox = h('div');
    titleBox.appendChild(h('p', 'rp-kicker', 'Saved locally'));
    titleBox.appendChild(h('h2', 'rp-title', `Saved discoveries (${savedItems.length})`));
    const closeBtn = h('button', 'icon-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close panel');
    closeBtn.addEventListener('click', () => this.onClose?.());
    header.append(titleBox, closeBtn);

    const body = h('div', 'rp-body');
    if (!savedItems.length) {
      body.appendChild(h('p', 'rp-muted', 'No saved discoveries yet. Use the bookmark icon top-left or click Save inside any research dossier.'));
    } else {
      const list = h('div', 'rp-cluster-list');
      for (const item of savedItems) {
        const card = h('div', 'rp-saved-card');
        const head = h('div', 'rp-kicker-row');
        head.appendChild(h('span', 'rp-kicker', item.category || 'Discovery'));
        if (item.enrichmentHistory?.length) {
          head.appendChild(h('span', 'rp-badge badge-confirmed', `Enriched ×${item.enrichmentHistory.length}`));
        }
        card.appendChild(head);

        const titleEl = h('strong', 'rp-saved-title', item.title);
        card.appendChild(titleEl);

        const locMeta = [
          item.location?.address,
          item.location?.coords
            ? `${Number(item.location.coords.lat).toFixed(4)}, ${Number(item.location.coords.lng).toFixed(4)}`
            : null,
        ].filter(Boolean).join(' · ');
        if (locMeta) card.appendChild(h('p', 'rp-muted', locMeta));

        const summaryText = item.research?.summary || item.summary;
        if (summaryText) card.appendChild(h('p', 'rp-muted', summaryText.slice(0, 140)));

        const timeParts = [];
        if (item.savedAt || item.retrievedAt) timeParts.push(`Saved ${(item.savedAt || item.retrievedAt).slice(0, 10)}`);
        if (item.lastEnrichedAt) timeParts.push(`Updated ${item.lastEnrichedAt.slice(0, 10)}`);
        if (item.exploration?.nearbySummary?.length) timeParts.push(`${item.exploration.nearbySummary.length} nearby saved`);
        card.appendChild(h('span', 'mono rp-time', timeParts.join(' · ')));

        const actions = h('div', 'rp-saved-actions');
        const openBtn = h('button', 'btn-chip primary-chip', 'Open');
        openBtn.type = 'button';
        openBtn.addEventListener('click', () => this.onOpenSaved?.(item));

        const renameBtn = h('button', 'btn-chip', 'Rename');
        renameBtn.type = 'button';
        const deleteBtn = h('button', 'btn-chip', 'Delete');
        deleteBtn.type = 'button';
        deleteBtn.addEventListener('click', () => this.onDeleteSaved?.(item.id));

        renameBtn.addEventListener('click', () => {
          if (card.querySelector('.rp-saved-rename-form')) return;
          const form = h('form', 'rp-saved-rename-form');
          const input = document.createElement('input');
          input.type = 'text';
          input.value = item.title;
          input.setAttribute('aria-label', 'New discovery name');
          const save = h('button', 'btn-chip primary-chip', 'Save');
          save.type = 'submit';
          const cancel = h('button', 'btn-chip', 'Cancel');
          cancel.type = 'button';
          cancel.addEventListener('click', () => form.remove());
          form.addEventListener('submit', (ev) => {
            ev.preventDefault();
            const val = input.value.trim();
            if (!val) return;
            this.onRenameSaved?.(item.id, val);
            item.title = val;
            titleEl.textContent = val;
            form.remove();
          });
          form.append(input, save, cancel);
          card.appendChild(form);
          input.focus();
          input.select();
        });

        actions.append(openBtn, renameBtn, deleteBtn);
        card.appendChild(actions);
        list.appendChild(card);
      }
      body.appendChild(list);
    }
    this.root.replaceChildren(handle, header, body);
  }

  updateDeepDigProgress(steps = [], error = null) {
    if (!this._deepDigSlot) return;
    this._deepDigSlot.replaceChildren(buildDeepDigStepsNode(steps, error));
  }

  showDossier(dossier, { isSaved = false, hasPrevious = false, arrival = null, deepDigRunning = false, deepDigSteps = null, deepDigError = null } = {}) {
    if (!dossier) return;
    this.currentDossier = dossier;
    this._deepDigSlot = null;
    this.minimised = false;
    this._applyBrandAccent(dossier.brandAccent || dossier.companyProfile?.brandAccent);
    this.root.hidden = false;
    this.root.classList.remove('minimised');

    const handle = h('button', 'rp-sheet-handle');
    handle.type = 'button';
    handle.setAttribute('aria-label', this.expanded ? 'Switch to half sheet height' : 'Expand sheet to full height');
    handle.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.root.classList.toggle('expanded', this.expanded);
      expBtn.textContent = this.expanded ? 'Half' : 'Full';
      expBtn.setAttribute('aria-label', this.expanded ? 'Collapse panel height' : 'Expand panel height');
    });

    const header = h('header', 'rp-header');
    const headerLeft = h('div', 'rp-header-left');
    headerLeft.appendChild(createBrandBadgeNode(dossier));

    const titleBox = h('div', 'rp-title-box');
    const kickerRow = h('div', 'rp-kicker-row');
    kickerRow.appendChild(h('span', 'rp-kicker', dossier.category));
    const badgeInfo = CONFIDENCE_LABELS[dossier.status] ?? CONFIDENCE_LABELS.unverified;
    kickerRow.appendChild(h('span', `rp-badge ${badgeInfo.cls}`, badgeInfo.text));
    if (dossier.usedHighRes) {
      kickerRow.appendChild(h('span', 'rp-badge badge-confirmed', 'HD source'));
    }
    titleBox.appendChild(kickerRow);
    titleBox.appendChild(h('h2', 'rp-title', dossier.title));
    headerLeft.appendChild(titleBox);

    const ctrl = h('div', 'rp-head-actions');
    if (hasPrevious) {
      const backBtn = h('button', 'icon-btn', 'Back');
      backBtn.type = 'button';
      backBtn.addEventListener('click', () => this.onBack?.(dossier.id));
      ctrl.appendChild(backBtn);
    }
    const minBtn = h('button', 'icon-btn', '–');
    minBtn.type = 'button';
    minBtn.setAttribute('aria-label', 'Minimise panel');
    minBtn.addEventListener('click', () => {
      this.minimised = !this.minimised;
      this.root.classList.toggle('minimised', this.minimised);
      minBtn.textContent = this.minimised ? '+' : '–';
    });
    const expBtn = h('button', 'icon-btn', this.expanded ? 'Half' : 'Full');
    expBtn.type = 'button';
    expBtn.setAttribute('aria-label', this.expanded ? 'Collapse panel height' : 'Expand panel height');
    expBtn.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.root.classList.toggle('expanded', this.expanded);
      expBtn.textContent = this.expanded ? 'Half' : 'Full';
      expBtn.setAttribute('aria-label', this.expanded ? 'Collapse panel height' : 'Expand panel height');
    });
    const closeBtn = h('button', 'icon-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close panel');
    closeBtn.addEventListener('click', () => this.onClose?.());
    ctrl.append(minBtn, expBtn, closeBtn);
    header.append(headerLeft, ctrl);

    const body = h('div', 'rp-body');

    // Arrival-aware navigation banner
    if (dossier.place && arrival) {
      if (arrival.state === 'navigate' || arrival.state === 'rotate-only') {
        const navBox = h('div', 'rp-nav-banner');
        const navCopy = h('div', 'rp-nav-copy');
        navCopy.appendChild(h('strong', '', arrival.state === 'rotate-only' ? 'Nearby viewpoint' : 'Move to viewpoint'));
        navCopy.appendChild(h('p', 'rp-muted', arrival.reason));
        const navBtn = h('button', 'btn-chip primary-chip', arrival.state === 'rotate-only' ? 'View building' : 'View this location');
        navBtn.type = 'button';
        navBtn.addEventListener('click', () => this.onViewLocation?.(dossier.place, arrival));
        navBox.append(navCopy, navBtn);
        body.appendChild(navBox);
      } else if (arrival.state === 'at-view') {
        body.appendChild(h('p', 'rp-at-view mono', `✓ ${arrival.reason}`));
      }
    }

    // "Did you mean...?" actionable incomplete-selection suggestion
    const dym = dossier.contextGraph?.didYouMean;
    if (dym && dossier.selectionRef) {
      const box = h('div', 'rp-suggestion');
      box.appendChild(h('span', 'rp-kicker', 'Did you mean'));
      box.appendChild(h('strong', '', dym.label));
      if (dym.reason) box.appendChild(h('p', 'rp-muted', dym.reason));
      const acceptBtn = h('button', 'btn-chip primary-chip', 'Use this subject');
      acceptBtn.type = 'button';
      acceptBtn.addEventListener('click', () => this.onAcceptSuggestion?.(dossier.selectionRef, dym.label));
      box.appendChild(acceptBtn);
      body.appendChild(box);
    }

    // Overview
    addSection(body, 'Overview', h('p', 'rp-text', dossier.overview || 'No summary available.'));

    // Strict Subject Hierarchy (Primary Subject vs Visual Evidence vs Associated vs Nearby Business)
    const sh = dossier.subjectHierarchy;
    if (sh && (sh.nearbyBusiness || sh.associatedBusiness || sh.surroundingContext?.length)) {
      const wrap = h('div', 'rp-hierarchy-card');
      const kv = h('dl', 'rp-kv');
      kvRow(kv, 'Primary subject', sh.primarySubject);
      if (sh.visualEvidence?.length) kvRow(kv, 'Visual evidence', sh.visualEvidence.slice(0, 3).join(' · '));
      if (sh.surroundingContext?.length) kvRow(kv, 'Context', sh.surroundingContext.slice(0, 2).join(' · '));
      wrap.appendChild(kv);

      if (sh.associatedBusiness) {
        const assoc = h('div', 'rp-hierarchy-note linked');
        assoc.appendChild(h('span', 'rp-kicker', 'Associated business'));
        assoc.appendChild(h('strong', '', sh.associatedBusiness.name));
        if (sh.associatedBusiness.evidence) assoc.appendChild(h('p', 'rp-muted', sh.associatedBusiness.evidence));
        wrap.appendChild(assoc);
      }
      if (sh.nearbyBusiness) {
        const nb = h('div', 'rp-hierarchy-note nearby');
        nb.appendChild(h('span', 'rp-kicker', 'Nearby business (separate)'));
        const row = h('div', 'rp-kicker-row');
        row.appendChild(h('strong', '', sh.nearbyBusiness.name));
        if (Number.isFinite(sh.nearbyBusiness.distanceMetres)) {
          row.appendChild(h('span', 'mono rp-muted', `~${sh.nearbyBusiness.distanceMetres} m`));
        }
        nb.appendChild(row);
        nb.appendChild(h('p', 'rp-muted', sh.nearbyBusiness.note));
        if (sh.nearbyBusiness.place) {
          const openNb = h('button', 'btn-chip', `Inspect ${sh.nearbyBusiness.name}`);
          openNb.type = 'button';
          openNb.addEventListener('click', () => this.onSelectClusterPlace?.(sh.nearbyBusiness.place));
          nb.appendChild(openNb);
        }
        wrap.appendChild(nb);
      }
      addSection(body, 'Subject & relationship', wrap);
    }

    // Clean Extracted Text & QR (NO raw OCR pass/confidence/debug text in normal view!)
    const ocr = dossier.extracted?.ocr;
    const qrCodes = dossier.extracted?.qrCodes ?? [];
    const cleanLines = ocr?.cleanLines?.length
      ? ocr.cleanLines
      : (ocr?.rawText ? ocr.rawText.split(/\n+/).map((l) => l.trim()).filter(Boolean) : []);
    const possibleLines = ocr?.possibleLines ?? [];
    if (cleanLines.length || possibleLines.length || ocr?.note || qrCodes.length) {
      const wrap = h('div', 'rp-stack');
      if (cleanLines.length) {
        wrap.appendChild(h('pre', 'rp-ocr-text', cleanLines.join('\n').slice(0, 700)));
      }
      if (possibleLines.length) {
        wrap.appendChild(h('p', 'rp-muted', `Possible text: ${possibleLines.slice(0, 4).join(' · ')}`));
      } else if (!cleanLines.length && ocr?.note) {
        wrap.appendChild(h('p', 'rp-muted', ocr.note));
      }
      if (dossier.resolutionNote) {
        wrap.appendChild(h('p', 'rp-warn', dossier.resolutionNote));
      }
      for (const qr of qrCodes) {
        const box = h('div', 'rp-qr-box');
        if (qr.isUrl && qr.url) {
          box.appendChild(h('span', 'rp-kicker', 'QR code detected'));
          const a = safeLink(qr.url, qr.url);
          if (a) box.appendChild(a);
        } else if (qr.blockedReason === 'unsafe-scheme') {
          box.appendChild(h('p', 'rp-warn', 'QR code blocked because it uses an unsafe link scheme.'));
        } else {
          box.appendChild(h('span', 'rp-kicker', 'QR text'));
          box.appendChild(h('p', 'rp-muted', qr.raw));
        }
        wrap.appendChild(box);
      }
      addSection(body, qrCodes.length ? 'Extracted text & QR' : 'Extracted text', wrap);
    }

    // Related Context & Evidence Graph
    const cg = dossier.contextGraph;
    if (cg && (cg.relatedElements?.length || cg.incomplete?.missingLines?.length)) {
      const wrap = h('div', 'rp-stack');
      if (cg.incomplete?.missingLines?.length) {
        wrap.appendChild(h('p', 'rp-muted', `Additional text around selection: ${cg.incomplete.missingLines.slice(0, 4).join(' · ')}`));
      }
      for (const rel of cg.relatedElements ?? []) {
        const card = h('div', 'rp-context-card');
        const head = h('div', 'rp-kicker-row');
        head.appendChild(h('span', 'rp-kicker', rel.position === 'above' ? 'Sign above' : rel.position === 'below' ? 'Sign below' : 'Nearby element'));
        head.appendChild(h('span', `rp-badge ${rel.relationship === 'related-campaign' ? 'badge-confirmed' : 'badge-unverified'}`,
          rel.relationship === 'related-campaign' ? 'Related campaign' : 'Uncertain link'));
        card.appendChild(head);
        card.appendChild(h('p', 'rp-text', rel.text.slice(0, 140)));
        if (rel.reasons?.length) card.appendChild(h('p', 'rp-muted', rel.reasons.join(' · ')));
        wrap.appendChild(card);
      }
      addSection(body, 'Related context', wrap);
    }

    // 3-Identity Vehicle Understanding section
    if (dossier.vehicle) {
      const v = dossier.vehicle;
      const vWrap = h('div', 'rp-stack');

      const idCard = h('div', 'rp-context-card');
      idCard.appendChild(h('span', 'rp-kicker', 'Vehicle identity'));
      const kv = h('dl', 'rp-kv');
      kvRow(kv, 'Category', `${v.category || v.bodyType}${Number.isFinite(v.categoryConfidence) ? ` (${v.categoryConfidence}%)` : ''}`);
      kvRow(kv, 'Likely vehicle', v.name);
      kvRow(kv, 'Manufacturer', v.manufacturer || 'Not confirmed');
      if (v.model) kvRow(kv, 'Model', v.model);
      kvRow(kv, 'Body type', v.bodyType);
      if (v.isRearFacing && v.rearCues?.length) kvRow(kv, 'Rear-view cues', v.rearCues.slice(0, 5).join(', '));
      idCard.appendChild(kv);
      vWrap.appendChild(idCard);

      if (v.operator) {
        const opCard = h('div', 'rp-context-card');
        opCard.appendChild(h('span', 'rp-kicker', 'Operator / service (separate from manufacturer)'));
        const opKv = h('dl', 'rp-kv');
        kvRow(opKv, 'Operator', v.operator.name);
        kvRow(opKv, 'Service type', v.operator.type);
        kvRow(opKv, 'Official site', v.operator.website, true);
        opCard.appendChild(opKv);
        vWrap.appendChild(opCard);
      }

      if (v.businessAd?.detected) {
        const adCard = h('div', 'rp-context-card');
        adCard.appendChild(h('span', 'rp-kicker', 'Business / advertisement on vehicle'));
        const adKv = h('dl', 'rp-kv');
        kvRow(adKv, 'Brand / vendor', v.businessAd.name || 'Not verified');
        if (v.businessAd.products?.length) kvRow(adKv, 'Visible items', v.businessAd.products.join(', '));
        if (v.businessAd.phones?.length) kvRow(adKv, 'Phone', v.businessAd.phones[0]);
        if (v.businessAd.emails?.length) kvRow(adKv, 'Email', v.businessAd.emails[0]);
        if (v.businessAd.urls?.length) kvRow(adKv, 'Website', v.businessAd.urls[0].url, true);
        adCard.appendChild(adKv);
        vWrap.appendChild(adCard);
      }

      for (const note of v.unconfirmed ?? []) vWrap.appendChild(h('p', 'rp-muted', `• ${note}`));
      addSection(body, 'Vehicle understanding', vWrap);
    }

    // Local Branch vs Global Company separation
    const lb = dossier.localBranch;
    const cp = dossier.companyProfile;
    if (lb || cp) {
      const wrap = h('div', 'rp-stack');
      if (lb && (lb.address || lb.phone || lb.openingHours || lb.buildingName || lb.isBranchOfBrand)) {
        const card = h('div', 'rp-context-card');
        card.appendChild(h('span', 'rp-kicker', lb.isBranchOfBrand ? `This local branch (${lb.brandName})` : 'This location'));
        const kv = h('dl', 'rp-kv');
        kvRow(kv, 'Branch', lb.branchName);
        kvRow(kv, 'Address', lb.address);
        kvRow(kv, 'Building', lb.buildingName);
        kvRow(kv, 'Hours', lb.openingHours);
        kvRow(kv, 'Phone', lb.phone);
        kvRow(kv, 'Email', lb.email);
        if (Number.isFinite(dossier.location?.distanceMetres)) {
          kvRow(kv, 'Distance', `~${dossier.location.distanceMetres} m away`);
        }
        card.appendChild(kv);
        wrap.appendChild(card);
      }

      if (cp) {
        const corp = h('div', 'rp-context-card');
        corp.appendChild(h('span', 'rp-kicker', 'Global brand & origins'));
        const kv = h('dl', 'rp-kv');
        kvRow(kv, 'Company / brand', cp.label);
        kvRow(kv, 'Parent company', cp.parentCompany);
        kvRow(kv, 'Founded', cp.inception);
        kvRow(kv, 'Headquarters', cp.headquarters);
        kvRow(kv, 'Country', cp.country);
        if (cp.industries?.length) kvRow(kv, 'Industry', cp.industries.join(', '));
        kvRow(kv, 'Official website', cp.website, true);
        kvRow(kv, 'Public email', cp.officialEmail);
        corp.appendChild(kv);
        if (cp.historySummary) corp.appendChild(h('p', 'rp-muted', cp.historySummary));
        if (cp.wikipediaUrl) {
          const wa = safeLink('Read full background on Wikipedia', cp.wikipediaUrl);
          if (wa) corp.appendChild(wa);
        }
        wrap.appendChild(corp);
      }
      if (wrap.children.length) addSection(body, lb?.isBranchOfBrand ? 'Branch & parent brand' : 'Location & company profile', wrap);
    } else if (dossier.official) {
      const o = dossier.official;
      const kv = h('dl', 'rp-kv');
      kvRow(kv, 'Website', o.website, true);
      kvRow(kv, 'Address', o.address);
      kvRow(kv, 'Phone', o.phone);
      kvRow(kv, 'Email', o.email);
      kvRow(kv, 'Hours', o.openingHours);
      kvRow(kv, 'Founded', o.inception);
      if (kv.children.length) addSection(body, 'Official information', kv);
    }

    // Founders & Leadership (current vs former clearly distinguished)
    if (cp && (cp.founders?.length || cp.currentLeadership?.length || cp.formerLeadership?.length)) {
      const pWrap = h('div', 'rp-stack');
      for (const person of [...(cp.founders ?? []), ...(cp.currentLeadership ?? []), ...(cp.formerLeadership ?? [])]) {
        pWrap.appendChild(renderPersonRow(person));
      }
      pWrap.appendChild(h('p', 'rp-muted', 'Only verifiable public leadership records are shown. Employee emails are never guessed.'));
      addSection(body, 'Founders & leadership', pWrap);
    }

    // Verified Wikimedia Commons Photographs (honestly labelled branch vs brand-general)
    const ddPhotos = dossier.deepDig?.photos ?? [];
    if (ddPhotos.length) {
      const grid = h('div', 'rp-photo-grid');
      for (const ph of ddPhotos.slice(0, 6)) {
        const imgUrl = safeUrl(ph.url);
        if (!imgUrl) continue;
        const card = h('figure', 'rp-photo-card');
        const img = document.createElement('img');
        img.src = imgUrl;
        img.alt = ph.caption || dossier.title;
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => card.remove());
        card.appendChild(img);

        const cap = h('figcaption', 'rp-photo-cap');
        const badges = h('div', 'rp-kicker-row');
        const sm = scopeBadgeMeta(ph.scope);
        badges.appendChild(h('span', `rp-badge ${sm.cls}`, sm.text));
        if (ph.kind === 'interior') badges.appendChild(h('span', 'rp-badge badge-unverified', 'Interior'));
        cap.appendChild(badges);
        cap.appendChild(h('p', 'rp-photo-label', ph.locationLabel || ph.caption));
        const srcA = safeLink(ph.license || 'Wikimedia Commons', ph.sourceUrl, 'rp-photo-src');
        if (srcA) cap.appendChild(srcA);
        card.appendChild(cap);
        grid.appendChild(card);
      }
      if (grid.children.length) addSection(body, 'Verified photographs', grid);
    }

    // Ordering, delivery & careers links
    const orderLinks = dossier.deepDig?.orderingLinks || dossier.orderingLinks || [];
    if (orderLinks.length) {
      const ul = h('ul', 'rp-links');
      for (const l of orderLinks) {
        const a = safeLink(l.label, l.url);
        if (!a) continue;
        const li = h('li', 'rp-link-item');
        li.appendChild(a);
        li.appendChild(h('span', 'rp-link-tag', l.type || 'Link'));
        ul.appendChild(li);
      }
      if (ul.children.length) addSection(body, 'Ordering, services & careers', ul);
    }

    // Other verified branches (in-zone + outside-zone clickable navigation!)
    const dd = dossier.deepDig;
    if (dd && ((dd.inZoneBranches?.length ?? 0) + (dd.otherBranches?.length ?? 0) > 0)) {
      const bWrap = h('div', 'rp-stack');
      for (const br of [...(dd.inZoneBranches ?? []), ...(dd.otherBranches ?? [])]) {
        const btn = h('button', 'search-item rp-branch-btn');
        btn.type = 'button';
        const row = h('div', 'nearby-item-row');
        const head = h('div', 'nearby-item-head');
        head.appendChild(h('strong', '', br.name));
        head.appendChild(h('span', `rp-badge ${br.scope === 'in-zone' ? 'badge-confirmed' : 'badge-unverified'}`, br.scope === 'in-zone' ? 'In zone' : 'Regional'));
        row.appendChild(head);
        if (Number.isFinite(br.distanceMetres)) {
          row.appendChild(h('span', 'mono', br.distanceMetres >= 1000 ? `${(br.distanceMetres / 1000).toFixed(1)} km` : `${br.distanceMetres} m`));
        }
        btn.appendChild(row);
        if (br.address) btn.appendChild(h('span', '', br.address));
        btn.addEventListener('click', () => this.onNavigateBranch?.(br));
        bWrap.appendChild(btn);
      }
      addSection(body, 'Other verified branches', bWrap);
    }

    // Nearby context from Deep Dig
    if (dd?.nearbyContext?.length) {
      const tagWrap = h('div', 'rp-occupant-tags');
      for (const nb of dd.nearbyContext.slice(0, 8)) {
        const btn = h('button', 'rp-occupant-tag', nb.name);
        btn.type = 'button';
        const meta = [nb.sameBuilding ? 'Same building' : null, Number.isFinite(nb.distanceMetres) ? `${nb.distanceMetres} m` : null].filter(Boolean).join(' · ');
        if (meta) btn.appendChild(h('span', 'rp-occupant-cat', meta));
        btn.addEventListener('click', () => this.onSelectClusterPlace?.(nb.place || nb));
        tagWrap.appendChild(btn);
      }
      addSection(body, `Nearby context (${dd.nearbyContext.length})`, tagWrap);
    }

    // Identification (when no separate branch/company card already captured it)
    if (dossier.identification && !lb && !cp) {
      const kv = h('dl', 'rp-kv');
      kvRow(kv, 'Subject', dossier.identification.name);
      kvRow(kv, 'Category', dossier.identification.category);
      kvRow(kv, 'Assessment', dossier.identification.reason);
      if (dossier.location?.photographedNear) {
        const locStr = Number.isFinite(dossier.location.distanceMetres)
          ? `${dossier.location.photographedNear} (~${dossier.location.distanceMetres} m away)`
          : dossier.location.photographedNear;
        kvRow(kv, 'Location', locStr);
      }
      addSection(body, 'Identification', kv);
    }

    // Separated 6-Dimension Confidence Breakdown
    if (dossier.confidence) {
      const list = h('div', 'rp-conf-grid');
      for (const [key, label] of CONF_ROW_META) {
        const entry = dossier.confidence[key];
        if (!entry) continue;
        const row = h('div', 'rp-conf-row');
        const head = h('div', 'rp-conf-head');
        head.appendChild(h('span', '', label));
        head.appendChild(h('span', 'mono', `${entry.score}%`));
        const track = h('div', 'rp-conf-track');
        const fill = h('div', 'rp-conf-fill');
        fill.style.width = `${entry.score}%`;
        if (entry.score >= 72) fill.classList.add('high');
        else if (entry.score >= 45) fill.classList.add('mid');
        track.appendChild(fill);
        row.append(head, track);
        list.appendChild(row);
      }
      addSection(body, 'Confidence breakdown', list);
    }

    // Links & social media
    if ((dossier.links?.length ?? 0) + (dossier.socials?.length ?? 0) > 0) {
      const ul = h('ul', 'rp-links');
      for (const link of dossier.links ?? []) {
        const a = safeLink(link.label, link.url);
        if (!a) continue;
        const li = h('li', 'rp-link-item');
        li.appendChild(a);
        li.appendChild(h('span', 'rp-link-tag', link.type || 'Reference'));
        ul.appendChild(li);
      }
      for (const soc of dossier.socials ?? []) {
        const a = safeLink(`${soc.platform}: ${soc.handle}`, soc.url);
        if (!a) continue;
        const li = h('li', 'rp-link-item');
        li.appendChild(a);
        li.appendChild(h('span', 'rp-link-tag', 'Social profile'));
        ul.appendChild(li);
      }
      if (ul.children.length) addSection(body, 'Links and social media', ul);
    }

    // Ownership & occupancy
    if (dossier.ownership) {
      const own = dossier.ownership;
      const wrap = h('div', 'rp-stack');
      wrap.appendChild(h('p', 'rp-text', own.summary));
      const kv = h('dl', 'rp-kv');
      kvRow(kv, 'Owner', own.owner || 'Could not be independently verified');
      kvRow(kv, 'Operator', own.operator);
      kvRow(kv, 'Tenant', own.tenant);
      kvRow(kv, 'Building', own.buildingName);
      if (kv.children.length) wrap.appendChild(kv);
      if (own.sourceNote) wrap.appendChild(h('p', 'rp-muted', own.sourceNote));
      addSection(body, 'Ownership and occupancy', wrap);
    }

    // Clickable business/occupant tags inside multi-tenant buildings
    if (dossier.relatedBusinesses?.length) {
      const tagWrap = h('div', 'rp-occupant-tags');
      for (const sub of dossier.relatedBusinesses) {
        const tag = h('button', 'rp-occupant-tag', sub.name);
        tag.type = 'button';
        tag.title = sub.category || 'Business';
        tag.appendChild(h('span', 'rp-occupant-cat', sub.category || 'Establishment'));
        tag.addEventListener('click', () => this.onSelectOccupant?.(sub, dossier.place));
        tagWrap.appendChild(tag);
      }
      addSection(body, `Occupants & businesses (${dossier.relatedBusinesses.length})`, tagWrap);
    }

    // Alternatives / honest uncertainties
    if (dossier.alternatives?.length) {
      const wrap = h('div', 'rp-stack');
      for (const alt of dossier.alternatives) wrap.appendChild(h('p', 'rp-muted', `• ${alt}`));
      addSection(body, 'Notes & alternatives', wrap);
    }

    // Local recognition feedback (localStorage only — never uploaded)
    if (dossier.selectionRef && this.onRecordCorrection) {
      const fbWrap = h('div', 'rp-feedback-box');
      fbWrap.appendChild(h('p', 'rp-muted', 'Spot a misclassification? Save a local correction for future scans on this device.'));
      const form = h('form', 'rp-feedback-form');
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = dossier.vehicle ? 'e.g. Ice cream truck' : 'Correct category or name';
      input.setAttribute('aria-label', 'Corrected category or name');
      const submit = h('button', 'btn-chip', 'Save locally');
      submit.type = 'submit';
      form.append(input, submit);
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const val = input.value.trim();
        if (!val) return;
        this.onRecordCorrection(dossier, val);
        input.value = '';
        submit.textContent = 'Recorded';
        submit.disabled = true;
      });
      fbWrap.appendChild(form);
      addSection(body, 'Improve local recognition', fbWrap);
    }

    // Sources & timestamp
    const srcWrap = h('div', 'rp-stack');
    const srcUl = h('ul', 'rp-links');
    for (const s of dossier.sources ?? []) {
      const li = h('li', 'rp-link-item');
      if (s.url) {
        const a = safeLink(s.label, s.url);
        if (a) li.appendChild(a);
      } else {
        li.appendChild(h('span', '', s.label));
      }
      li.appendChild(h('span', 'rp-link-tag', s.classification || 'Reference'));
      srcUl.appendChild(li);
    }
    if (srcUl.children.length) srcWrap.appendChild(srcUl);
    srcWrap.appendChild(h('p', 'mono rp-time', `Retrieved ${(dossier.retrievedAt || '').replace('T', ' ').slice(0, 16)} UTC`));
    addSection(body, 'Sources', srcWrap);

    // Prominent interactive DEEP DIG control (Part 7)
    if (this.onDeepDig && dossier.place?.source !== 'offline-demo') {
      const ddSec = h('section', 'rp-section rp-deep-dig-section');
      const ddBtn = h('button', 'rp-deep-dig-btn', deepDigRunning ? 'Deep digging…' : (dossier.deepDig ? 'Run Deep Dig again' : 'DEEP DIG'));
      ddBtn.type = 'button';
      ddBtn.disabled = deepDigRunning;
      ddBtn.addEventListener('click', () => this.onDeepDig?.(dossier));
      ddSec.appendChild(ddBtn);

      this._deepDigSlot = h('div', 'rp-deep-dig-slot');
      const stepsToShow = deepDigSteps || dossier.deepDig?.steps || null;
      if (stepsToShow?.length || deepDigError) {
        this._deepDigSlot.appendChild(buildDeepDigStepsNode(stepsToShow || [], deepDigError));
      }
      ddSec.appendChild(this._deepDigSlot);
      body.appendChild(ddSec);
    }

    // Opt-in local VLM analysis (never auto-downloads at startup; hardware-gated).
    if (dossier.selectionRef && this.onRunVisualAi) {
      const vlmWrap = h('div', 'rp-stack');
      if (dossier.vlmResult?.available && dossier.vlmResult.caption) {
        vlmWrap.appendChild(h('p', 'rp-text', `${dossier.vlmResult.modelLabel}: ${dossier.vlmResult.caption}`));
      } else if (dossier.vlmResult && !dossier.vlmResult.available) {
        vlmWrap.appendChild(h('p', 'rp-muted', dossier.vlmResult.reason || 'Visual AI unavailable on this device.'));
      } else {
        vlmWrap.appendChild(h('p', 'rp-muted', 'Optional on-device visual reasoning for difficult signs, ads, or rear-facing vehicles.'));
      }
      const btnRow = h('div', 'rp-kicker-row');
      const flCompat = dossier.vlmCompat?.florence2;
      const qwCompat = dossier.vlmCompat?.qwen3vl;
      const flBtn = h('button', 'btn-chip', flCompat?.eligible ? 'Florence-2 (~340 MB)' : 'Florence-2 (unavailable)');
      flBtn.type = 'button';
      flBtn.disabled = flCompat ? !flCompat.eligible : false;
      flBtn.title = flCompat?.reason || 'Run mid-tier local vision model';
      flBtn.addEventListener('click', () => this.onRunVisualAi?.(dossier, 'florence2'));
      const qwBtn = h('button', 'btn-chip', qwCompat?.eligible ? 'Qwen3-VL-2B (WebGPU)' : 'Qwen3-VL-2B (needs WebGPU)');
      qwBtn.type = 'button';
      qwBtn.disabled = qwCompat ? !qwCompat.eligible : false;
      qwBtn.title = qwCompat?.reason || 'Run Qwen3-VL-2B reasoning model on WebGPU';
      qwBtn.addEventListener('click', () => this.onRunVisualAi?.(dossier, 'qwen3vl'));
      btnRow.append(flBtn, qwBtn);
      vlmWrap.appendChild(btnRow);
      addSection(body, 'Deep Visual AI (optional)', vlmWrap);
    }

    // Collapsed Developer Diagnostics Drawer (Part 3 — hidden by default!)
    const diagDrawer = buildDiagnosticsDrawer(dossier);
    if (diagDrawer) body.appendChild(diagDrawer);

    // Footer actions
    const footer = h('footer', 'rp-footer');
    const saveBtn = h('button', 'btn-chip', isSaved ? 'Saved' : 'Save discovery');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', () => {
      const nowSaved = this.onSaveToggle?.(dossier);
      saveBtn.textContent = nowSaved ? 'Saved' : 'Save discovery';
    });
    footer.appendChild(saveBtn);

    const contactText = [
      dossier.title,
      dossier.official?.address,
      dossier.official?.phone,
      dossier.official?.email,
      dossier.official?.website,
    ].filter(Boolean).join('\n');
    if (contactText) {
      const copyBtn = h('button', 'btn-chip', 'Copy details');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(contactText);
          this.onCopyFeedback?.('Public contact info copied.');
        } catch {
          this.onCopyFeedback?.('Clipboard unavailable in this browser.');
        }
      });
      footer.appendChild(copyBtn);
    }

    if (dossier.place) {
      const refreshBtn = h('button', 'btn-chip primary-chip', 'Refresh research');
      refreshBtn.type = 'button';
      refreshBtn.addEventListener('click', () => this.onResearchAgain?.(dossier.place));
      footer.appendChild(refreshBtn);
    }

    this.root.replaceChildren(handle, header, body, footer);
  }
}
