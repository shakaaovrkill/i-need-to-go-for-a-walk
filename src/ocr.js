// Free, open-source multi-scale browser OCR (Tesseract.js@5 Web Worker) + QR code scanning (jsQR@1.4.0)
// + image preprocessing (contrast stretch, unsharp mask, adaptive threshold, deskew estimator)
// + expanded contextual region slicing & high-resolution Mapillary source fetching.
//
// Performance & Privacy:
//   - Lazy loads Tesseract.js and jsQR from jsDelivr ONLY when the user clicks Research.
//   - Reuses a single OCR worker across selections.
//   - Never modifies the underlying photograph and NEVER invents text via generative upscaling.
//   - Strictly validates all extracted URLs (public http/https only).
import { CONFIG } from './config.js';
import { computePaletteSignature } from './context-graph.js';
import { invertLuminanceForOcr, recommendPreprocessingProfile } from './image-pipeline.js';

const TESSERACT_ESM_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';
const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

const PROMO_PATTERN = /\b(sale|discount|save|offer|promo|promotion|special|new|free|off|%|book now|call now|order now|reserve|delivery|menu|happy hour|grand opening|open daily|24\/7|limited time|apply now|join now|concert|tickets|event|deal|cashback|installment|financing|rediscover|visit|explore|tourism|travel|discover)\b/gi;

const SOCIAL_PATTERNS = [
  { platform: 'X / Twitter', re: /(?:https?:\/\/)?(?:www\.)?(?:twitter\.com|x\.com)\/([A-Za-z0-9_]{1,30})/gi, build: (h) => `https://x.com/${h}` },
  { platform: 'Instagram', re: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/([A-Za-z0-9_.]{1,30})/gi, build: (h) => `https://www.instagram.com/${h}` },
  { platform: 'Facebook', re: /(?:https?:\/\/)?(?:www\.)?facebook\.com\/([A-Za-z0-9_.]{1,50})/gi, build: (h) => `https://www.facebook.com/${h}` },
  { platform: 'LinkedIn', re: /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/(?:company|in)\/([A-Za-z0-9_-]{1,60})/gi, build: (h) => `https://www.linkedin.com/company/${h}` },
  { platform: 'YouTube', re: /(?:https?:\/\/)?(?:www\.)?youtube\.com\/(@?[A-Za-z0-9_-]{1,50})/gi, build: (h) => `https://www.youtube.com/${h}` },
  { platform: 'TikTok', re: /(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]{1,30})/gi, build: (h) => `https://www.tiktok.com/@${h}` },
];

let workerPromise = null;
let workerLang = 'eng';
let jsQrPromise = null;

function isPrivateOrLocalHost(hostname) {
  const h = String(hostname ?? '').toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h === '::1') return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^0\./.test(h)) return true;
  if (/^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

/**
 * Strictly validate any URL extracted from OCR or QR codes.
 * Allows only `http:` and `https:` public destinations with no embedded credentials.
 */
export function validateExtractedUrl(raw) {
  const s = String(raw ?? '').trim().replace(/[),.;:!?'"\]]+$/, '');
  if (!s || s.length > 500) return { valid: false, reason: 'empty-or-too-long' };
  if (/^(javascript|data|vbscript|file|blob|ftp):/i.test(s)) {
    return { valid: false, reason: 'unsafe-scheme' };
  }
  const hasScheme = /^https?:\/\//i.test(s);
  const candidate = hasScheme ? s : `https://${s}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { valid: false, reason: 'unsafe-scheme' };
    }
    if (u.username || u.password) {
      return { valid: false, reason: 'embedded-credentials' };
    }
    if (isPrivateOrLocalHost(u.hostname)) {
      return { valid: false, reason: 'private-host' };
    }
    if (!u.hostname.includes('.') || u.hostname.length < 4) {
      return { valid: false, reason: 'invalid-domain' };
    }
    const tld = u.hostname.split('.').pop();
    if (!/^[a-z]{2,18}$/i.test(tld)) {
      return { valid: false, reason: 'invalid-tld' };
    }
    return { valid: true, url: u.href, domain: u.hostname.replace(/^www\./, '') };
  } catch {
    return { valid: false, reason: 'malformed-url' };
  }
}

/** Classify confidence score (0..100) honestly into confirmed / probable / unverified. */
export function classifyConfidence(score) {
  const n = Number(score) || 0;
  if (n >= 78) return 'confirmed';
  if (n >= 55) return 'probable';
  return 'unverified';
}

/** Pure extractor: pulls URLs, emails, phone numbers, social handles, promos, and candidate brand lines. */
export function extractTextEntities(rawText) {
  const text = String(rawText ?? '').replace(/\r/g, '\n').trim();
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length >= 2);

  // 1. Emails
  const emailSet = new Set();
  const emailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,12}\b/g;
  for (const m of text.matchAll(emailRe)) {
    emailSet.add(m[0].toLowerCase());
  }

  // 2. Social media profiles & @handles
  const socials = [];
  const seenSocial = new Set();
  for (const sp of SOCIAL_PATTERNS) {
    for (const m of text.matchAll(sp.re)) {
      const handle = m[1];
      const url = sp.build(handle);
      if (!seenSocial.has(url)) {
        seenSocial.add(url);
        socials.push({ platform: sp.platform, handle: `@${handle.replace(/^@/, '')}`, url });
      }
    }
  }
  const atHandles = [];
  const seenAt = new Set();
  for (const m of text.matchAll(/(^|\s)@([A-Za-z0-9_.]{3,28})\b/g)) {
    const h = `@${m[2]}`;
    if (!seenAt.has(h.toLowerCase()) && !text.includes(`${m[2]}.com`)) {
      seenAt.add(h.toLowerCase());
      atHandles.push(h);
    }
  }

  // 3. Websites / Domains (excluding emails already captured)
  const urls = [];
  const seenDomains = new Set();
  const urlRe = /(?:https?:\/\/[^\s"'<>]+|\b(?:www\.)?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|org|net|edu|gov|io|co|ug|uk|ke|tz|rw|za|de|fr|ca|au|jp|biz|info|hotel|shop|app|ai|xyz|tv|me|gg|travel|museum)(?:\/[^\s"'<>]*)?)/gi;
  for (const m of text.matchAll(urlRe)) {
    const raw = m[0];
    const idx = m.index ?? 0;
    if (idx > 0 && text[idx - 1] === '@') continue;
    const check = validateExtractedUrl(raw);
    if (check.valid && !seenDomains.has(check.url)) {
      seenDomains.add(check.url);
      urls.push({ raw, url: check.url, domain: check.domain });
    }
  }

  // 4. Phone numbers (7–15 digits)
  const phones = [];
  const seenPhone = new Set();
  const phoneRe = /(?:\+?\d[\d\s().-]{6,18}\d)/g;
  for (const m of text.matchAll(phoneRe)) {
    const raw = m[0].trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15 && !seenPhone.has(digits)) {
      if (digits.length === 8 && /^(19|20)\d{2}(19|20)\d{2}$/.test(digits)) continue;
      seenPhone.add(digits);
      phones.push(raw);
    }
  }

  // 5. Promotional keywords & snippets
  const promoMatches = new Set();
  for (const m of text.matchAll(PROMO_PATTERN)) {
    promoMatches.add(m[0].toLowerCase());
  }
  const promoLines = lines.filter((l) => {
    PROMO_PATTERN.lastIndex = 0;
    return PROMO_PATTERN.test(l);
  });

  // 6. Candidate brand / headline lines
  const brandCandidates = lines
    .filter((l) => l.length >= 3 && l.length <= 44)
    .filter((l) => !l.includes('@') && !/https?:\/\//i.test(l) && !/^\+?[\d\s().-]{7,}$/.test(l))
    .slice(0, 6);

  return {
    rawText: text,
    lines,
    urls,
    emails: [...emailSet],
    phones,
    socials,
    handles: atHandles,
    promoKeywords: [...promoMatches],
    promoLines,
    brandCandidates,
  };
}

/** Compute expanded contextual scan box and directional surrounding bands (above/below/left/right). */
export function computeExpandedScanRegions(bbox, mode = 'expanded', viewportW = 1280, viewportH = 720) {
  if (!bbox) return null;
  const cfg = CONFIG.scanner.contextModes[mode] ?? CONFIG.scanner.contextModes.expanded;
  const factor = cfg.expandFactor;
  const padX = (bbox.width * (factor - 1)) * 0.5;
  const padY = (bbox.height * (factor - 1)) * 0.5;

  const minX = Math.max(0, Math.floor(bbox.minX - padX));
  const minY = Math.max(0, Math.floor(bbox.minY - padY));
  const maxX = Math.min(viewportW, Math.ceil(bbox.maxX + padX));
  const maxY = Math.min(viewportH, Math.ceil(bbox.maxY + padY));

  const expanded = {
    minX, minY, maxX, maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };

  // Directional bands immediately outside the user's box (e.g., an ad directly above a billboard).
  const bands = [];
  const addBand = (position, x1, y1, x2, y2) => {
    const bw = Math.floor(x2 - x1);
    const bh = Math.floor(y2 - y1);
    if (bw >= 24 && bh >= 18) {
      bands.push({
        id: `band-${position}`,
        position,
        minX: Math.max(0, Math.floor(x1)),
        minY: Math.max(0, Math.floor(y1)),
        maxX: Math.min(viewportW, Math.ceil(x2)),
        maxY: Math.min(viewportH, Math.ceil(y2)),
        width: bw,
        height: bh,
      });
    }
  };

  const extraAbove = Math.max(28, padY);
  const extraBelow = Math.max(28, padY);
  addBand('above', minX, Math.max(0, bbox.minY - extraAbove), maxX, bbox.minY + 4);
  addBand('below', minX, bbox.maxY - 4, maxX, Math.min(viewportH, bbox.maxY + extraBelow));
  addBand('left', minX, bbox.minY, bbox.minX + 4, bbox.maxY);
  addBand('right', bbox.maxX - 4, bbox.minY, maxX, bbox.maxY);

  return { mode, expandFactor: factor, core: { ...bbox }, expanded, bands };
}

/** Lightweight contrast-stretch + grayscale enhancement to boost readability on billboards/signs. */
export function enhanceImageDataForOcr(imageData) {
  const src = imageData.data;
  const len = src.length;
  const gray = new Uint8ClampedArray(len / 4);
  let min = 255;
  let max = 0;

  for (let i = 0, p = 0; i < len; i += 4, p += 1) {
    const lum = Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
    gray[p] = lum;
    if (lum < min) min = lum;
    if (lum > max) max = lum;
  }

  const range = Math.max(24, max - min);
  for (let i = 0, p = 0; i < len; i += 4, p += 1) {
    const stretched = Math.max(0, Math.min(255, Math.round(((gray[p] - min) / range) * 255)));
    src[i] = stretched;
    src[i + 1] = stretched;
    src[i + 2] = stretched;
  }
  return imageData;
}

/** Mild unsharp mask to sharpen soft distant lettering without fabricating new characters. */
export function applyUnsharpMask(imageData, amount = 0.65) {
  const { width, height, data } = imageData;
  if (!width || !height || width < 3 || height < 3) return imageData;
  const copy = new Uint8ClampedArray(data);
  const idx = (x, y) => (y * width + x) * 4;

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const c = idx(x, y);
      for (let ch = 0; ch < 3; ch += 1) {
        const blur = (
          copy[idx(x - 1, y) + ch]
          + copy[idx(x + 1, y) + ch]
          + copy[idx(x, y - 1) + ch]
          + copy[idx(x, y + 1) + ch]
          + copy[c + ch] * 2
        ) / 6;
        const val = copy[c + ch] + (copy[c + ch] - blur) * amount;
        data[c + ch] = Math.max(0, Math.min(255, Math.round(val)));
      }
    }
  }
  return imageData;
}

/** Fast local adaptive threshold (integral image) for shadowed or backlit street signage. */
export function applyAdaptiveThreshold(imageData, windowRadius = 7, bias = 8) {
  const { width, height, data } = imageData;
  if (!width || !height) return imageData;
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      rowSum += lum;
      integral[(y + 1) * stride + (x + 1)] = integral[y * stride + (x + 1)] + rowSum;
    }
  }

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - windowRadius);
    const y1 = Math.min(height - 1, y + windowRadius);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - windowRadius);
      const x1 = Math.min(width - 1, x + windowRadius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = integral[(y1 + 1) * stride + (x1 + 1)]
        - integral[y0 * stride + (x1 + 1)]
        - integral[(y1 + 1) * stride + x0]
        + integral[y0 * stride + x0];
      const mean = sum / area;
      const i = (y * width + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const v = lum < (mean - bias) ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
  }
  return imageData;
}

/** Measure crop quality (sharpness, contrast, resolution) honestly before claiming text legibility. */
export function assessCropQuality(imageData) {
  const { width = 0, height = 0, data } = imageData ?? {};
  if (!data || width < 4 || height < 4) {
    return { sharpness: 0, contrast: 0, width, height, readable: false, warning: 'Selected region is too small to read reliably.' };
  }
  let min = 255;
  let max = 0;
  let edgeSum = 0;
  let edgeCount = 0;

  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = (y * width + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const right = 0.299 * data[i + 4] + 0.587 * data[i + 5] + 0.114 * data[i + 6];
      const downIdx = ((y + 1) * width + x) * 4;
      const down = 0.299 * data[downIdx] + 0.587 * data[downIdx + 1] + 0.114 * data[downIdx + 2];
      if (lum < min) min = lum;
      if (lum > max) max = lum;
      edgeSum += Math.abs(lum - right) + Math.abs(lum - down);
      edgeCount += 1;
    }
  }

  const contrast = Math.round(max - min);
  const sharpness = Math.round((edgeSum / Math.max(1, edgeCount)) * 10) / 10;
  const lowRes = width < 80 || height < 28;
  const blurry = sharpness < CONFIG.scanner.minReadableSharpness;
  const warning = lowRes
    ? 'Selected text region is very small; zoom in or find a closer viewpoint for clearer verification.'
    : (blurry ? 'Text appears soft or low-contrast; extracted characters should be treated as uncertain.' : null);

  return { sharpness, contrast, width, height, readable: !lowRes && contrast >= 25, warning };
}

/** Estimate mild tilt/skew angle (-12..+12 deg) via horizontal gradient projection variance. */
export function estimateDominantSkewAngle(imageData) {
  const { width = 0, height = 0, data } = imageData ?? {};
  if (!data || width < 40 || height < 20) return 0;

  // Subsample dark pixels to keep deskew estimation fast (< 4 ms).
  const pts = [];
  const step = Math.max(2, Math.floor(Math.sqrt((width * height) / 900)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < 120) pts.push([x - width * 0.5, y - height * 0.5]);
    }
  }
  if (pts.length < 25) return 0;

  let bestAngle = 0;
  let bestScore = -1;
  for (let deg = -12; deg <= 12; deg += 2) {
    const rad = (deg * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);
    const hist = new Map();
    for (const [x, y] of pts) {
      const ry = Math.round((x * s + y * c) / 3);
      hist.set(ry, (hist.get(ry) ?? 0) + 1);
    }
    let varScore = 0;
    for (const count of hist.values()) varScore += count * count;
    if (varScore > bestScore) {
      bestScore = varScore;
      bestAngle = deg;
    }
  }
  return bestAngle;
}

/** Shrink a bounding box slightly inward to shed adjacent border/logo edge artifacts (e.g. RE|CLUBHOUSE). */
export function trimEdgeBorderRegion(bbox, trimPct = 0.08) {
  if (!bbox) return null;
  const dx = Math.max(2, Math.floor(bbox.width * trimPct));
  const dy = Math.max(1, Math.floor(bbox.height * (trimPct * 0.8)));
  const minX = bbox.minX + dx;
  const minY = bbox.minY + dy;
  const maxX = bbox.maxX - dx;
  const maxY = bbox.maxY - dy;
  if (maxX - minX < 16 || maxY - minY < 10) return { ...bbox };
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) * 0.5, cy: (minY + maxY) * 0.5 };
}

/**
 * Resolve edge-merged OCR artifacts (e.g. "RECLUBHOUSE" vs clean "CLUBHOUSE" inside another pass).
 * Never blindly chooses the longest token; favors clean tokens corroborated across passes.
 */
export function resolveCleanTokenFromPasses(token, allPassTokenSets = []) {
  const clean = String(token ?? '').toUpperCase().replace(/[^A-Z0-9.'&-]/g, '');
  if (clean.length < 4) return clean;
  // Check if a shorter clean token (>= 4 chars) from another pass is contained inside this token
  // with only a 1–3 char prefix/suffix border artifact (e.g. "RE" + "CLUBHOUSE").
  for (const set of allPassTokenSets) {
    for (const other of set) {
      if (other.length >= 4 && other.length < clean.length && clean.length - other.length <= 3) {
        if (clean.endsWith(other) || clean.startsWith(other)) {
          return other;
        }
      }
    }
  }
  return clean;
}

/**
 * Produce clean, human-readable OCR output for the normal UI panel:
 *   - `cleanLines`: reliable readable text (no internal pass names or debug symbols)
 *   - `possibleLines`: uncertain lines shown as "Possible text: …"
 */
export function formatCleanOcrLines(rawText = '', { agreementScore = 0, confidence = 0, uncertainTokens = [], passTokenSets = [] } = {}) {
  const lines = String(rawText ?? '')
    .split(/[\r\n]+/)
    .map((l) => l.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9.!?&'%-]+$/g, '').trim())
    .filter((l) => l.replace(/[^A-Za-z0-9]/g, '').length >= 2);

  const uncertainSet = new Set(uncertainTokens.map((t) => String(t).toUpperCase()));
  const cleanLines = [];
  const possibleLines = [];

  for (const line of lines) {
    const words = line.split(/\s+/).filter(Boolean);
    const cleanedWords = words.map((w) => {
      const up = w.toUpperCase();
      return uncertainSet.has(up) ? resolveCleanTokenFromPasses(up, passTokenSets) : w;
    });
    const rebuilt = cleanedWords.join(' ').trim();
    const isShortNoise = /^[A-Z0-9]{2}$/.test(rebuilt) && confidence < 55;
    if (isShortNoise) continue;

    const allUncertain = cleanedWords.every((w) => uncertainSet.has(w.toUpperCase()));
    const wasArtifact = rebuilt.toUpperCase() !== line.toUpperCase();
    if (wasArtifact && !cleanLines.includes(rebuilt)) {
      cleanLines.push(rebuilt);
    } else if (allUncertain && (confidence < 60 || agreementScore < 0.45)) {
      if (!possibleLines.includes(rebuilt)) possibleLines.push(rebuilt);
    } else if (!cleanLines.includes(rebuilt)) {
      cleanLines.push(rebuilt);
    }
  }

  return {
    cleanLines: cleanLines.slice(0, 8),
    possibleLines: possibleLines.slice(0, 6),
  };
}

/**
 * Reconcile multiple OCR passes (contrast, inner-trim, sharpened, adaptive threshold, deskewed).
 * Avoids blindly rewarding longest/highest-confidence edge-merged garbage ("RECLUBHOUSE")
 * when a cleaner word ("CLUBHOUSE") is corroborated across passes.
 */
export function reconcileOcrPasses(passes = []) {
  const valid = passes.filter((p) => p && typeof p.rawText === 'string');
  if (!valid.length) {
    return {
      ok: false,
      rawText: '',
      cleanLines: [],
      possibleLines: [],
      confidence: 0,
      confidenceLabel: 'unverified',
      words: [],
      entities: extractTextEntities(''),
      bestPass: 'none',
      passSummaries: [],
      agreementScore: 0,
      uncertainTokens: [],
      diagnostics: { passSummaries: [], agreementScore: 0, bestPass: 'none', rawConfidence: 0 },
    };
  }

  // Build per-pass token sets to spot corroboration & prefix/suffix border artifacts.
  const passTokenSets = valid.map((p) => new Set(
    p.rawText.toUpperCase().split(/[^A-Z0-9.]+/).filter((w) => w.length >= 3),
  ));
  const wordVotes = new Map();
  for (const set of passTokenSets) {
    for (const w of set) wordVotes.set(w, (wordVotes.get(w) ?? 0) + 1);
  }

  const scored = valid.map((p, idx) => {
    const ent = extractTextEntities(p.rawText);
    const tokens = [...passTokenSets[idx]];
    const cleanLen = p.rawText.replace(/[^A-Za-z0-9]/g, '').length;
    const urlBonus = ent.urls.length * 14;
    const promoBonus = ent.promoKeywords.length * 4;
    // Reward tokens corroborated by at least 2 passes rather than lone long noise!
    const corroboratedCount = tokens.filter((t) => (wordVotes.get(t) ?? 0) >= 2).length;
    const corrobBonus = corroboratedCount * 10;
    const clutterPenalty = Math.max(0, tokens.length - 4) * 1.5;
    // Penalize passes containing suspected edge-prefix wrappers around shorter corroborated words.
    const wrapperPenalty = tokens.some((t) => {
      const resolved = resolveCleanTokenFromPasses(t, passTokenSets);
      return resolved !== t && (wordVotes.get(resolved) ?? 0) >= 1;
    }) ? 14 : 0;

    const rankScore = (p.confidence ?? 0) * (cleanLen >= 3 ? 0.85 : 0.3)
      + Math.min(14, cleanLen * 0.3)
      + corrobBonus
      + urlBonus
      + promoBonus
      - clutterPenalty
      - wrapperPenalty;
    return { ...p, entities: ent, rankScore };
  });
  scored.sort((a, b) => b.rankScore - a.rankScore);
  const best = scored[0];

  const totalPasses = scored.length;
  const bestWords = [...new Set(best.rawText.toUpperCase().split(/[^A-Z0-9.]+/).filter((w) => w.length >= 3))];
  const agreed = bestWords.filter((w) => (wordVotes.get(w) ?? 0) >= Math.min(2, totalPasses));
  const agreementScore = bestWords.length ? Math.round((agreed.length / bestWords.length) * 100) / 100 : 0;
  const uncertainTokens = bestWords.filter((w) => (wordVotes.get(w) ?? 0) < 2 && totalPasses >= 2).slice(0, 8);

  const mergedUrls = new Map(best.entities.urls.map((u) => [u.url, u]));
  for (const p of scored.slice(1)) {
    for (const u of p.entities.urls) {
      if (!mergedUrls.has(u.url)) mergedUrls.set(u.url, u);
    }
  }
  best.entities.urls = [...mergedUrls.values()];

  const formatted = formatCleanOcrLines(best.rawText, {
    agreementScore,
    confidence: Math.round(best.confidence ?? 0),
    uncertainTokens,
    passTokenSets,
  });
  // Also rescue a clean corroborated word from secondary passes if it didn't make best.rawText.
  for (const [word, votes] of wordVotes.entries()) {
    if (word.length >= 4 && votes >= 2 && !formatted.cleanLines.some((l) => l.toUpperCase().includes(word))) {
      formatted.cleanLines.unshift(word);
    }
  }

  const passSummaries = scored.map((p) => ({
    passName: p.passName ?? 'pass',
    confidence: Math.round(p.confidence ?? 0),
    length: p.rawText.length,
  }));

  return {
    ok: true,
    rawText: formatted.cleanLines.join('\n') || best.rawText,
    originalRawText: best.rawText,
    cleanLines: formatted.cleanLines.slice(0, 8),
    possibleLines: formatted.possibleLines.slice(0, 6),
    confidence: Math.round(best.confidence ?? 0),
    confidenceLabel: classifyConfidence(best.confidence ?? 0),
    words: best.words ?? [],
    entities: best.entities,
    bestPass: best.passName ?? 'default',
    passSummaries,
    agreementScore,
    uncertainTokens,
    diagnostics: {
      bestPass: best.passName ?? 'default',
      rawConfidence: Math.round(best.confidence ?? 0),
      agreementScore,
      passSummaries,
      uncertainTokens,
    },
  };
}

/** Lazy load Tesseract.js@5 worker once and reuse across selections. */
async function getOcrWorker(lang = 'eng') {
  if (workerPromise && workerLang === lang) return workerPromise;
  workerLang = lang;
  workerPromise = (async () => {
    const mod = await import(/* @vite-ignore */ TESSERACT_ESM_URL);
    const createWorker = mod.createWorker ?? mod.default?.createWorker;
    if (!createWorker) throw new Error('OCR worker unavailable.');
    return createWorker(lang);
  })();
  workerPromise.catch(() => { workerPromise = null; });
  return workerPromise;
}

/** Lazy load jsQR@1.4.0 via script tag/global safely. */
async function getJsQr() {
  if (typeof globalThis.jsQR === 'function') return globalThis.jsQR;
  if (jsQrPromise) return jsQrPromise;
  jsQrPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('QR scanner requires browser canvas.'));
      return;
    }
    const script = document.createElement('script');
    script.src = JSQR_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (typeof globalThis.jsQR === 'function') resolve(globalThis.jsQR);
      else reject(new Error('jsQR loaded without expected global.'));
    };
    script.onerror = () => reject(new Error('Could not load QR scanner library.'));
    document.head.appendChild(script);
  });
  jsQrPromise.catch(() => { jsQrPromise = null; });
  return jsQrPromise;
}

/** Load a CORS-enabled high-resolution Mapillary image (thumb_original_url / thumb_2048_url). */
export function loadCorsImage(imageUrl, { timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!imageUrl || typeof Image === 'undefined') {
      reject(new Error('Image URL unavailable'));
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Timed out fetching high-resolution image'));
      }, timeoutMs)
      : 0;
    img.onload = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(new Error('Could not fetch high-resolution image'));
    };
    img.src = imageUrl;
  });
}

/** Safely slice a sub-rectangle canvas from a source canvas or HTMLImageElement. */
export function sliceCanvasRegion(source, bbox, { scale = 1, maxDim = 1400, rotateDeg = 0, logicalWidth = null, logicalHeight = null } = {}) {
  if (!source || !bbox || typeof document === 'undefined') return null;
  try {
    const srcW = source.naturalWidth || source.width || 1;
    const srcH = source.naturalHeight || source.height || 1;
    const rect = source.getBoundingClientRect?.() ?? { width: 0, height: 0 };
    const refW = logicalWidth || rect.width || srcW;
    const refH = logicalHeight || rect.height || srcH;
    const sxScale = srcW / Math.max(1, refW);
    const syScale = srcH / Math.max(1, refH);

    const sx = Math.max(0, Math.floor(bbox.minX * sxScale));
    const sy = Math.max(0, Math.floor(bbox.minY * syScale));
    const sw = Math.max(8, Math.min(srcW - sx, Math.ceil(bbox.width * sxScale)));
    const sh = Math.max(8, Math.min(srcH - sy, Math.ceil(bbox.height * syScale)));

    const rawOutW = Math.round(sw * scale);
    const rawOutH = Math.round(sh * scale);
    const clampScale = Math.max(rawOutW, rawOutH) > maxDim ? maxDim / Math.max(rawOutW, rawOutH) : 1;
    const outW = Math.max(16, Math.round(rawOutW * clampScale));
    const outH = Math.max(16, Math.round(rawOutH * clampScale));

    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (Math.abs(rotateDeg) >= 1.5) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.translate(outW * 0.5, outH * 0.5);
      ctx.rotate((-rotateDeg * Math.PI) / 180);
      ctx.drawImage(source, sx, sy, sw, sh, -outW * 0.5, -outH * 0.5, outW, outH);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);
    }
    // Probe CORS readability early.
    ctx.getImageData(0, 0, 1, 1);
    return out;
  } catch {
    return null;
  }
}

/** Extract compact color palette signature from a cropped canvas. */
export function paletteFromCanvas(canvas) {
  if (!canvas) return null;
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return computePaletteSignature(data.data, canvas.width, canvas.height);
  } catch {
    return null;
  }
}

/** Scan a canvas for QR codes using jsQR (normal + contrast-enhanced pass). */
export async function scanQrCodes(cropCanvas) {
  if (!cropCanvas) return [];
  try {
    const jsQR = await getJsQr();
    const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
    const raw = ctx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
    let code = jsQR(raw.data, raw.width, raw.height, { inversionAttempts: 'attemptBoth' });

    if (!code) {
      const enhancedCopy = new ImageData(new Uint8ClampedArray(raw.data), raw.width, raw.height);
      enhanceImageDataForOcr(enhancedCopy);
      code = jsQR(enhancedCopy.data, enhancedCopy.width, enhancedCopy.height, { inversionAttempts: 'attemptBoth' });
    }
    if (!code?.data) return [];

    const payload = String(code.data).trim();
    const urlCheck = validateExtractedUrl(payload);
    return [{
      raw: payload,
      isUrl: urlCheck.valid,
      url: urlCheck.valid ? urlCheck.url : null,
      domain: urlCheck.valid ? urlCheck.domain : null,
      blockedReason: urlCheck.valid ? null : (
        /^(javascript|data|vbscript|file):/i.test(payload) ? 'unsafe-scheme' : null
      ),
    }];
  } catch {
    return [];
  }
}

function makeProcessedCopy(baseCanvas, transformFn) {
  const work = document.createElement('canvas');
  work.width = baseCanvas.width;
  work.height = baseCanvas.height;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(baseCanvas, 0, 0);
  const imgData = ctx.getImageData(0, 0, work.width, work.height);
  transformFn(imgData);
  ctx.putImageData(imgData, 0, 0);
  return work;
}

/** Run single OCR pass on a working canvas safely. */
async function recognizeCanvas(worker, workCanvas, passName, signal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const { data } = await worker.recognize(workCanvas);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const words = (data?.words ?? [])
    .filter((w) => (w.text || '').trim().length >= 2 && (w.confidence ?? 0) >= 18)
    .map((w) => ({
      text: w.text.trim(),
      confidence: Math.round(w.confidence ?? 0),
      level: classifyConfidence(w.confidence ?? 0),
    }));
  return {
    passName,
    rawText: String(data?.text ?? '').trim(),
    confidence: Math.round(data?.confidence ?? 0),
    words,
  };
}

/**
 * Run intelligent multi-scale OCR on a cropped canvas (tries contrast stretch,
 * sharpen + upscale when small/blurry, adaptive threshold, and optional deskew).
 * Reconciles passes honestly and reports resolution/sharpness limitations.
 */
export async function runLocalOcr(cropCanvas, {
  lang = 'eng',
  multiScale = true,
  signal,
  onProgress,
} = {}) {
  if (!cropCanvas) {
    return {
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
    };
  }

  const baseCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  const baseData = baseCtx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
  const quality = assessCropQuality(baseData);

  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  onProgress?.('Loading local text reader…');
  const worker = await getOcrWorker(lang);

  const preprocProfile = recommendPreprocessingProfile(baseData.data, cropCanvas.width, cropCanvas.height);

  const passes = [];
  const disposeList = [];
  try {
    // Pass 0: Unmodified RGB color crop (CRITICAL: preserves anti-aliased colored billboards & LED signs!).
    onProgress?.('Reading selected text…');
    passes.push(await recognizeCanvas(worker, cropCanvas, 'original-color', signal));

    const skipExtra = !multiScale && passes[0].confidence >= 80 && passes[0].rawText.length >= 6;
    if (!skipExtra) {
      // Pass 1: Dark-background inversion for glowing/white text on black screens (e.g., Times Square LED ads),
      // otherwise contrast-enhanced grayscale.
      if (preprocProfile.isDarkBackground) {
        const cInv = makeProcessedCopy(cropCanvas, (img) => invertLuminanceForOcr(img));
        disposeList.push(cInv);
        passes.push(await recognizeCanvas(worker, cInv, 'invert-grayscale', signal));
      } else {
        const c1 = makeProcessedCopy(cropCanvas, (img) => enhanceImageDataForOcr(img));
        disposeList.push(c1);
        passes.push(await recognizeCanvas(worker, c1, 'contrast-1x', signal));
      }
    }

    const bestSoFar = Math.max(...passes.map((p) => p.confidence));
    const bestLenSoFar = Math.max(...passes.map((p) => p.rawText.length));
    const needsRecovery = multiScale && (
      bestSoFar < 78
      || bestLenSoFar < 6
      || quality.sharpness < 14
      || cropCanvas.width < 320
    );

    if (needsRecovery) {
      // Pass 2: Mild unsharp mask + contrast stretch (helps small/distant signage).
      onProgress?.('Refining difficult text…');
      const c2 = makeProcessedCopy(cropCanvas, (img) => {
        applyUnsharpMask(img, 0.75);
        enhanceImageDataForOcr(img);
      });
      disposeList.push(c2);
      passes.push(await recognizeCanvas(worker, c2, 'sharpen-1.75x', signal));

      // Pass 3: Slightly trimmed inner crop to shed border/logo edge artifacts (fixes RE|CLUBHOUSE).
      const innerBox = trimEdgeBorderRegion({ minX: 0, minY: 0, maxX: cropCanvas.width, maxY: cropCanvas.height, width: cropCanvas.width, height: cropCanvas.height }, 0.08);
      if (innerBox && innerBox.width < cropCanvas.width) {
        const cTrim = sliceCanvasRegion(cropCanvas, innerBox, { scale: 1.35, maxDim: 1300 });
        if (cTrim) {
          const cTrimEnh = makeProcessedCopy(cTrim, (img) => {
            applyUnsharpMask(img, 0.55);
            enhanceImageDataForOcr(img);
          });
          cTrim.width = 0;
          cTrim.height = 0;
          disposeList.push(cTrimEnh);
          passes.push(await recognizeCanvas(worker, cTrimEnh, 'inner-trim', signal));
        }
      }

      // Pass 4: Adaptive threshold (handles shadowed / backlit / uneven billboards).
      if (Math.max(...passes.map((p) => p.confidence)) < 78) {
        const c3 = makeProcessedCopy(cropCanvas, (img) => applyAdaptiveThreshold(img, 7, 9));
        disposeList.push(c3);
        passes.push(await recognizeCanvas(worker, c3, 'adaptive-threshold', signal));
      }

      // Pass 5: Mild deskew if text appears visibly tilted.
      const skew = estimateDominantSkewAngle(baseData);
      if (Math.abs(skew) >= 3 && Math.max(...passes.map((p) => p.confidence)) < 80) {
        const c4 = sliceCanvasRegion(cropCanvas, { minX: 0, minY: 0, width: cropCanvas.width, height: cropCanvas.height }, { rotateDeg: skew, scale: 1.2 });
        if (c4) {
          const c4Enh = makeProcessedCopy(c4, (img) => enhanceImageDataForOcr(img));
          c4.width = 0;
          c4.height = 0;
          disposeList.push(c4Enh);
          passes.push(await recognizeCanvas(worker, c4Enh, `deskew-${skew}deg`, signal));
        }
      }
    }
  } finally {
    for (const c of disposeList) {
      c.width = 0;
      c.height = 0;
    }
  }

  const startedSkew = estimateDominantSkewAngle(baseData);
  const reconciled = reconcileOcrPasses(passes);
  return {
    ...reconciled,
    quality,
    skewDeg: startedSkew,
    diagnostics: {
      ...(reconciled.diagnostics ?? {}),
      cropWidth: cropCanvas.width,
      cropHeight: cropCanvas.height,
      sharpness: quality.sharpness,
      contrast: quality.contrast,
      skewDeg: startedSkew,
    },
  };
}
