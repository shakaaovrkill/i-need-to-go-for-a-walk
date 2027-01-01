// Controlled Local Recognition Learning & Feedback Store.
// Strictly SEPARATED from factual geographical caching (OSM / Wikidata / Wikipedia).
// Privacy & Integrity Rules:
//   - Stored ONLY locally in localStorage (never silently uploaded to any external service).
//   - One accidental/incorrect user correction never immediately overwrites recognition rules;
//     corrections start as 'pending' and promote to 'trusted' after confirmationThreshold votes
//     (or explicit user "Confirm rule" action).
//   - Users can inspect counts and clear all learned patterns at any time.

const STORAGE_KEY = 'recognitionExperienceV1';
const DEFAULT_CONFIRMATION_THRESHOLD = 2;
const MAX_CORRECTIONS = 120;
const MAX_PATTERNS = 80;

function normalizeKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function emptyStore() {
  return {
    version: 1,
    updatedAt: null,
    // Corrections mapped by signature (e.g., detected text/clue -> corrected category/entity).
    corrections: [],
    // Useful OCR preprocessing pass stats (e.g., { 'sharpen-1.75x': { wins: 3, lastAt: '...' } }).
    ocrPassStats: {},
    // Confirmed brand / campaign / vehicle patterns seen repeatedly.
    patterns: [],
  };
}

function readPersisted() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyStore();
    return {
      version: 1,
      updatedAt: parsed.updatedAt ?? null,
      corrections: Array.isArray(parsed.corrections) ? parsed.corrections : [],
      ocrPassStats: parsed.ocrPassStats && typeof parsed.ocrPassStats === 'object' ? parsed.ocrPassStats : {},
      patterns: Array.isArray(parsed.patterns) ? parsed.patterns : [],
    };
  } catch {
    return emptyStore();
  }
}

function writePersisted(data) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export class LearningStore {
  constructor({
    confirmationThreshold = DEFAULT_CONFIRMATION_THRESHOLD,
    persist = true,
    nowFn = () => new Date().toISOString(),
  } = {}) {
    this.confirmationThreshold = Math.max(1, confirmationThreshold);
    this.persist = persist;
    this.nowFn = nowFn;
    this.data = persist ? readPersisted() : emptyStore();
  }

  _save() {
    this.data.updatedAt = this.nowFn();
    if (this.persist) writePersisted(this.data);
  }

  /**
   * Record user-provided recognition feedback (e.g., correcting an "Unidentified Car"
   * into "Ice cream truck", or confirming an operator/brand association).
   * Starts as 'candidate' until confirmed enough times (prevents single-mistake corruption).
   */
  recordCorrection({
    signature,
    originalLabel = '',
    correctedCategory = '',
    correctedName = '',
    ocrKeywords = [],
    kind = 'object',
    explicitTrust = false,
  } = {}) {
    const key = normalizeKey(signature);
    if (!key || (!correctedCategory && !correctedName)) return null;

    const now = this.nowFn();
    const existing = this.data.corrections.find(
      (c) => c.key === key && c.kind === kind
        && normalizeKey(c.correctedCategory) === normalizeKey(correctedCategory)
        && normalizeKey(c.correctedName) === normalizeKey(correctedName),
    );

    if (existing) {
      existing.confirmations += 1;
      existing.lastConfirmedAt = now;
      if (explicitTrust || existing.confirmations >= this.confirmationThreshold) {
        existing.status = 'trusted';
      }
      const mergedKw = new Set([...(existing.ocrKeywords ?? []), ...ocrKeywords.map(normalizeKey).filter(Boolean)]);
      existing.ocrKeywords = [...mergedKw].slice(0, 12);
      this._save();
      return { ...existing };
    }

    const entry = {
      id: `corr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      key,
      kind,
      originalLabel: String(originalLabel ?? '').slice(0, 120),
      correctedCategory: String(correctedCategory ?? '').slice(0, 80),
      correctedName: String(correctedName ?? '').slice(0, 120),
      ocrKeywords: [...new Set(ocrKeywords.map(normalizeKey).filter(Boolean))].slice(0, 12),
      confirmations: explicitTrust ? this.confirmationThreshold : 1,
      status: explicitTrust || this.confirmationThreshold <= 1 ? 'trusted' : 'candidate',
      createdAt: now,
      lastConfirmedAt: now,
    };
    this.data.corrections.unshift(entry);
    this.data.corrections = this.data.corrections.slice(0, MAX_CORRECTIONS);
    this._save();
    return { ...entry };
  }

  /** Find a matching learned hint for an OCR text blob / object signature. */
  findMatchingHint({ text = '', kind = null } = {}) {
    const norm = normalizeKey(text);
    if (!norm) return null;

    let best = null;
    let bestScore = 0;
    for (const c of this.data.corrections) {
      if (kind && c.kind !== kind) continue;
      let score = 0;
      if (c.key && norm.includes(c.key)) score += 3;
      for (const kw of c.ocrKeywords ?? []) {
        if (kw.length >= 3 && norm.includes(kw)) score += 1.5;
      }
      if (score <= 0) continue;
      if (c.status === 'trusted') score += 2;
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (!best || bestScore < 2.5) return null;
    return {
      ...best,
      matchStrength: Math.min(1, bestScore / 6),
      isTrusted: best.status === 'trusted',
    };
  }

  /** Record which OCR preprocessing pass won so we remember useful strategies locally. */
  recordOcrPassWin(passName) {
    const name = String(passName ?? '').trim();
    if (!name) return;
    const prev = this.data.ocrPassStats[name] ?? { wins: 0, lastAt: null };
    this.data.ocrPassStats[name] = { wins: prev.wins + 1, lastAt: this.nowFn() };
    this._save();
  }

  /** Return the historically strongest OCR preprocessing pass (if any). */
  getPreferredOcrPass() {
    let bestName = null;
    let bestWins = 0;
    for (const [name, stat] of Object.entries(this.data.ocrPassStats)) {
      if ((stat?.wins ?? 0) > bestWins) {
        bestWins = stat.wins;
        bestName = name;
      }
    }
    return bestWins >= 2 ? bestName : null;
  }

  /** Store a recurring structural/contextual pattern (e.g., billboard layout or brand cue). */
  recordPattern({ type = 'general', label, evidence = [] } = {}) {
    const cleanLabel = normalizeKey(label);
    if (!cleanLabel) return null;
    const existing = this.data.patterns.find((p) => p.type === type && p.key === cleanLabel);
    if (existing) {
      existing.seenCount += 1;
      existing.lastSeenAt = this.nowFn();
      this._save();
      return { ...existing };
    }
    const rec = {
      type,
      key: cleanLabel,
      label: String(label).slice(0, 100),
      evidence: evidence.slice(0, 6).map((e) => String(e).slice(0, 80)),
      seenCount: 1,
      lastSeenAt: this.nowFn(),
    };
    this.data.patterns.unshift(rec);
    this.data.patterns = this.data.patterns.slice(0, MAX_PATTERNS);
    this._save();
    return { ...rec };
  }

  /** Return concise privacy-safe stats for the Settings drawer. */
  getSummary() {
    const trusted = this.data.corrections.filter((c) => c.status === 'trusted').length;
    const pending = this.data.corrections.length - trusted;
    return {
      totalCorrections: this.data.corrections.length,
      trustedRules: trusted,
      pendingCorrections: pending,
      patterns: this.data.patterns.length,
      preferredOcrPass: this.getPreferredOcrPass(),
      updatedAt: this.data.updatedAt,
      storageLocation: 'Local browser only (never uploaded)',
    };
  }

  /** List stored corrections so users can inspect or delete them. */
  listCorrections() {
    return this.data.corrections.map((c) => ({ ...c }));
  }

  /** Remove one specific correction entry by ID. */
  removeCorrection(id) {
    const before = this.data.corrections.length;
    this.data.corrections = this.data.corrections.filter((c) => c.id !== id);
    if (this.data.corrections.length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  /** Clear all locally stored recognition experience (does NOT touch saved bookmarks or OSM cache). */
  clearAll() {
    this.data = emptyStore();
    if (this.persist) {
      try {
        globalThis.localStorage?.removeItem(STORAGE_KEY);
      } catch {
        // Ignore.
      }
    }
  }
}
