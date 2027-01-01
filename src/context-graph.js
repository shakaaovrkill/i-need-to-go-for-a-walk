// Pure Contextual Evidence Graph, Incomplete-Selection Recovery,
// Related-Element Reasoning, Query Construction, Result Verification,
// and 6-Dimension Confidence Scoring.
//
// Zero DOM imports — deterministically unit-tested in Node.
// Principle: NEVER equate OCR legibility (e.g., 97% confidence reading "ARIZONA")
// with entity-identification certainty, and NEVER invent relationships or matches.

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'our', 'you', 'all',
  'are', 'was', 'have', 'has', 'not', 'but', 'one', 'two', 'new', 'now', 'out',
  'off', 'get', 'see', 'try', 'buy', 'call', 'visit', 'more', 'here', 'open',
  'daily', 'ltd', 'inc', 'llc', 'com', 'org', 'net', 'www', 'http', 'https',
]);

const TOURISM_WORDS = /\b(tourism|visit|rediscover|discover|explore|travel|destination|state|vacation|holiday|welcome to|national park|canyon|safari|beach|heritage|capital|official guide)\b/i;
const RESTAURANT_WORDS = /\b(menu|restaurant|burger|pizza|coffee|café|cafe|delivery|dine|reserve|brunch|happy hour|grill|kitchen|bakery|cuisine|taste|flavor|flavour|drink|bar)\b/i;
const RETAIL_PROMO_WORDS = /\b(sale|discount|save|offer|promo|promotion|special|free|%|deal|cashback|installment|financing|grand opening|limited time|apply now|join now|shop now|order now)\b/i;
const FINANCE_CAMPAIGN_WORDS = /\b(bank|banking|savings|checking|mortgage|auto\s*loan|credit\s*card|invest|investing|financial|finance|apr|apy|wealth|insurance|do\s+it\s+right|start\s+a\s+new\s+year)\b/i;

// Known abbreviations that strongly link a domain or slogan back to a place/brand.
const STATE_OR_REGION_ABBR = {
  arizona: ['az'],
  california: ['ca'],
  texas: ['tx'],
  florida: ['fl'],
  nevada: ['nv'],
  colorado: ['co'],
  utah: ['ut'],
  oregon: ['or'],
  'new york': ['ny', 'nyc'],
  uganda: ['ug'],
  kenya: ['ke'],
  tanzania: ['tz'],
  rwanda: ['rw'],
  'united kingdom': ['uk'],
  london: ['ldn', 'uk'],
};

/** Extract meaningful lowercase alphanumeric tokens for semantic comparison. */
export function tokenizeMeaningful(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/**
 * Compute a compact 12-bin hue + 3-bin luminance palette signature from RGBA pixel bytes.
 * Lightweight enough to run on small downscaled sign crops in < 1 ms.
 */
export function computePaletteSignature(rgbaBytes, width = 0, height = 0) {
  const hueBins = new Array(12).fill(0);
  const lumBins = new Array(3).fill(0); // dark, mid, bright
  if (!rgbaBytes || rgbaBytes.length < 4) {
    return { hueBins, lumBins, chromaRatio: 0, sampleCount: 0, dominantColor: null };
  }

  const totalPixels = Math.floor(rgbaBytes.length / 4);
  const stride = Math.max(1, Math.floor(totalPixels / 1200));
  let chromatic = 0;
  let count = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;

  for (let p = 0; p < totalPixels; p += stride) {
    const i = p * 4;
    const r = rgbaBytes[i] / 255;
    const g = rgbaBytes[i + 1] / 255;
    const b = rgbaBytes[i + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (lum < 0.32) lumBins[0] += 1;
    else if (lum < 0.7) lumBins[1] += 1;
    else lumBins[2] += 1;

    if (delta > 0.14 && max > 0.15) {
      let hue;
      if (max === r) hue = ((g - b) / delta + 6) % 6;
      else if (max === g) hue = (b - r) / delta + 2;
      else hue = (r - g) / delta + 4;
      const bin = Math.min(11, Math.floor((hue / 6) * 12));
      hueBins[bin] += 1;
      chromatic += 1;
      sumR += rgbaBytes[i];
      sumG += rgbaBytes[i + 1];
      sumB += rgbaBytes[i + 2];
    }
    count += 1;
  }

  const norm = (arr, denom) => arr.map((v) => (denom > 0 ? v / denom : 0));
  return {
    hueBins: norm(hueBins, chromatic || 1),
    lumBins: norm(lumBins, count || 1),
    chromaRatio: count > 0 ? chromatic / count : 0,
    sampleCount: count,
    width,
    height,
    dominantColor: chromatic > 0
      ? `rgb(${Math.round(sumR / chromatic)}, ${Math.round(sumG / chromatic)}, ${Math.round(sumB / chromatic)})`
      : null,
  };
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/** Similarity score [0..1] combining chromatic hue distribution and luminance balance. */
export function paletteSimilarity(sigA, sigB) {
  if (!sigA?.sampleCount || !sigB?.sampleCount) return 0;
  const lumSim = cosineSimilarity(sigA.lumBins, sigB.lumBins);
  if (sigA.chromaRatio < 0.08 && sigB.chromaRatio < 0.08) {
    return lumSim * 0.65;
  }
  if (sigA.chromaRatio < 0.06 || sigB.chromaRatio < 0.06) {
    return lumSim * 0.35;
  }
  const hueSim = cosineSimilarity(sigA.hueBins, sigB.hueBins);
  return Math.max(0, Math.min(1, hueSim * 0.72 + lumSim * 0.28));
}

/** Check whether a website domain shares strong lexical/abbreviation affinity with text tokens. */
export function domainMatchesText(domain, text) {
  const cleanDomain = String(domain ?? '').toLowerCase().replace(/^www\./, '');
  const sld = cleanDomain.split('.')[0] ?? '';
  if (sld.length < 3) return { matched: false, score: 0, reason: null };

  const lowerText = String(text ?? '').toLowerCase();
  const tokens = tokenizeMeaningful(text).filter((t) => t.length >= 3);

  // Direct substring match (e.g., "sunrisegrill.ug" ↔ "SUNRISE GRILL").
  const compactText = tokens.join('');
  if (compactText.includes(sld) || sld.includes(tokens[0] ?? '_____')) {
    return { matched: true, score: 0.92, reason: `Domain "${cleanDomain}" directly matches visible text.` };
  }
  for (const t of tokens) {
    if (t.length >= 4 && sld.includes(t)) {
      return { matched: true, score: 0.85, reason: `Domain "${cleanDomain}" contains "${t}".` };
    }
  }

  // Known regional/state abbreviation bridge (e.g., "rediscoveraz.com" ↔ "ARIZONA").
  for (const [placeName, abbrs] of Object.entries(STATE_OR_REGION_ABBR)) {
    if (lowerText.includes(placeName)) {
      for (const abbr of abbrs) {
        if (sld.endsWith(abbr) || sld.includes(abbr)) {
          return {
            matched: true,
            score: 0.78,
            reason: `Domain "${cleanDomain}" uses "${abbr.toUpperCase()}" matching "${placeName}".`,
          };
        }
      }
    }
  }

  return { matched: false, score: 0, reason: null };
}

/**
 * Detect whether the user's manual selection appears incomplete:
 *  - Core text ends mid-word / substring of a fuller word in expanded context
 *  - Expanded context reveals a slogan line or related domain directly attached
 *  - An overlapping Mapillary detection box extends meaningfully outside the user's box
 */
export function detectIncompleteSelection({
  coreText = '',
  expandedText = '',
  coreBbox = null,
  overlappingDetections = [],
  selectionBasicBbox = null,
} = {}) {
  const clues = [];
  let suggestedText = null;
  let truncationDetected = false;

  const coreLines = String(coreText ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const expLines = String(expandedText ?? '').split('\n').map((l) => l.trim()).filter(Boolean);

  // 1. Truncated word / cut-off phrase recovery (e.g., "ARIZON" -> "ARIZONA").
  for (const cl of coreLines) {
    const coreToks = cl.split(/\s+/).filter((w) => w.length >= 3);
    for (const word of coreToks) {
      const lw = word.toLowerCase();
      const fuller = expLines
        .flatMap((l) => l.split(/\s+/))
        .find((ew) => {
          const le = ew.toLowerCase().replace(/[^a-z0-9]/g, '');
          return le.length > lw.length && le.startsWith(lw.replace(/[^a-z0-9]/g, '')) && le.length - lw.length <= 4;
        });
      if (fuller) {
        truncationDetected = true;
        const cleanFuller = fuller.replace(/[^A-Za-z0-9'-]/g, '');
        clues.push(`Selection appears to cut off "${word}" (full nearby wording: "${cleanFuller}").`);
        if (!suggestedText) suggestedText = cleanFuller;
      }
    }
  }

  // 2. Whole slogan/subtitle excluded from tight box (e.g. core="ARIZONA", expanded adds "GRAND CANYON STATE").
  const coreNorm = coreLines.join(' ').toLowerCase();
  const missingLines = expLines.filter((l) => {
    const ll = l.toLowerCase();
    return l.length >= 4 && !coreNorm.includes(ll) && !ll.includes(coreNorm.slice(0, 12) || '____');
  });
  if (missingLines.length && coreLines.length) {
    clues.push(`Expanded context revealed ${missingLines.length} additional nearby line${missingLines.length === 1 ? '' : 's'} outside your box.`);
    if (!suggestedText) {
      suggestedText = [coreLines[0], missingLines[0]].filter(Boolean).join(' — ');
    }
  }

  // 3. Detection bounding box extends beyond selection box.
  let splitDetection = false;
  if (selectionBasicBbox && Array.isArray(overlappingDetections)) {
    for (const det of overlappingDetections) {
      const b = det.bounds;
      if (!b) continue;
      const dx = Math.max(0, selectionBasicBbox.minX - b.xMin) + Math.max(0, b.xMax - selectionBasicBbox.maxX);
      const dy = Math.max(0, selectionBasicBbox.minY - b.yMin) + Math.max(0, b.yMax - selectionBasicBbox.maxY);
      const selW = Math.max(0.01, Math.abs(selectionBasicBbox.maxX - selectionBasicBbox.minX));
      const selH = Math.max(0.01, Math.abs(selectionBasicBbox.maxY - selectionBasicBbox.minY));
      if (dx > selW * 0.25 || dy > selH * 0.25) {
        splitDetection = true;
        clues.push(`Selection covers only part of the detected ${det.label.toLowerCase()}.`);
      }
    }
  }

  const isIncomplete = truncationDetected || splitDetection || missingLines.length > 0;
  return {
    isIncomplete,
    truncationDetected,
    splitDetection,
    missingLines: missingLines.slice(0, 6),
    suggestedText,
    clues,
    coreBbox,
  };
}

/**
 * Evaluate whether surrounding signs / context bands belong to the SAME object,
 * a RELATED campaign/advertisement, or are UNRELATED (with strict thresholds).
 */
export function assessRelatedElements({
  coreText = '',
  corePalette = null,
  coreEntities = null,
  surroundingBands = [],
} = {}) {
  const coreTokens = new Set(tokenizeMeaningful(coreText));
  const related = [];

  for (const band of surroundingBands) {
    const bandText = String(band.text ?? '').trim();
    const bandUrls = band.entities?.urls ?? [];
    const bandTokens = tokenizeMeaningful(bandText);
    const hasSignal = bandText.length >= 3 || bandUrls.length > 0;
    if (!hasSignal) continue;

    const reasons = [];
    let evidence = 0;

    // 1. Visual palette / design-language match.
    const visualSim = (corePalette && band.palette) ? paletteSimilarity(corePalette, band.palette) : 0;
    if (visualSim >= 0.72) {
      evidence += 0.34;
      reasons.push(`Matching colour palette (${Math.round(visualSim * 100)}% visual similarity)`);
    } else if (visualSim >= 0.52) {
      evidence += 0.16;
      reasons.push(`Moderately similar colours (${Math.round(visualSim * 100)}%)`);
    }

    // 2. Domain-to-text affinity (e.g., RediscoverAZ.com ↔ ARIZONA / GRAND CANYON STATE).
    let bestDomainLink = null;
    for (const u of bandUrls) {
      const check = domainMatchesText(u.domain, `${coreText} ${bandText}`);
      if (check.matched && (!bestDomainLink || check.score > bestDomainLink.score)) {
        bestDomainLink = { ...check, domain: u.domain, url: u.url };
      }
    }
    if (bestDomainLink) {
      evidence += 0.42;
      reasons.push(bestDomainLink.reason);
    }

    // 3. Shared brand/campaign vocabulary.
    const sharedTokens = bandTokens.filter((t) => coreTokens.has(t));
    if (sharedTokens.length) {
      evidence += Math.min(0.32, sharedTokens.length * 0.16);
      reasons.push(`Shared keywords: ${[...new Set(sharedTokens)].slice(0, 4).join(', ')}`);
    }

    // 4. Shared tourism/promo campaign phrasing.
    const bothTourism = TOURISM_WORDS.test(coreText + ' ' + bandText) && (TOURISM_WORDS.test(bandText) || Boolean(bestDomainLink));
    const bothRestaurant = RESTAURANT_WORDS.test(coreText) && RESTAURANT_WORDS.test(bandText);
    const bothPromo = RETAIL_PROMO_WORDS.test(coreText) && RETAIL_PROMO_WORDS.test(bandText);
    const bothFinance = FINANCE_CAMPAIGN_WORDS.test(coreText + ' ' + bandText) && (FINANCE_CAMPAIGN_WORDS.test(bandText) || FINANCE_CAMPAIGN_WORDS.test(coreText));
    if (bothTourism && (visualSim >= 0.45 || bestDomainLink || sharedTokens.length)) {
      evidence += 0.22;
      reasons.push('Consistent tourism-campaign messaging');
    } else if (bothRestaurant) {
      evidence += 0.2;
      reasons.push('Consistent restaurant/dining messaging');
    } else if (bothFinance && (visualSim >= 0.42 || band.position === 'above' || band.position === 'below')) {
      evidence += 0.28;
      reasons.push('Consistent financial / brand-campaign messaging');
    } else if (bothPromo && visualSim >= 0.48) {
      evidence += 0.16;
      reasons.push('Consistent promotional language and styling');
    }

    // 5. Close spatial adjacency bonus (above/below on same sign stack).
    if (band.position === 'above' || band.position === 'below') {
      if (evidence > 0.15) {
        evidence += 0.12;
        reasons.push(`Positioned directly ${band.position} the selected sign`);
      }
    }

    // 6. Cross-check core URL domain vs band text as well.
    for (const cu of coreEntities?.urls ?? []) {
      const check = domainMatchesText(cu.domain, bandText);
      if (check.matched) {
        evidence += 0.28;
        reasons.push(check.reason);
      }
    }

    const clamped = Math.max(0, Math.min(1, evidence));
    let relationship = 'unrelated';
    if (clamped >= 0.62) relationship = 'related-campaign';
    else if (clamped >= 0.36) relationship = 'uncertain-relation';

    related.push({
      id: band.id ?? `ctx-${band.position}`,
      position: band.position ?? 'nearby',
      text: bandText,
      urls: bandUrls,
      entities: band.entities ?? null,
      visualSimilarity: Math.round(visualSim * 100) / 100,
      evidenceScore: Math.round(clamped * 100) / 100,
      relationship,
      reasons,
    });
  }

  return related;
}

/** Infer likely high-level intent from combined core + related contextual evidence. */
export function inferSubjectIntent({
  coreText = '',
  relatedTexts = [],
  urls = [],
  detections = [],
  matchedPlace = null,
} = {}) {
  const combined = [coreText, ...relatedTexts, ...urls.map((u) => u.domain)].join(' ');
  const detGroups = new Set(detections.map((d) => d.group));

  if (detGroups.has('vehicle') && !TOURISM_WORDS.test(combined) && !RESTAURANT_WORDS.test(combined)) {
    return { code: 'vehicle', label: 'Vehicle identification' };
  }
  if (TOURISM_WORDS.test(combined) || /rediscover|visit[a-z]{2,}\./i.test(combined)) {
    return { code: 'tourism-campaign', label: 'Tourism promotion / destination advertising' };
  }
  if (RESTAURANT_WORDS.test(combined) && (RETAIL_PROMO_WORDS.test(combined) || detGroups.has('billboard') || detGroups.has('sign'))) {
    return { code: 'restaurant-promo', label: 'Restaurant promotion / menu advertisement' };
  }
  if (FINANCE_CAMPAIGN_WORDS.test(combined) && (detGroups.has('billboard') || detGroups.has('sign') || relatedTexts.length > 0 || /\b(bank|banking|savings|mortgage|loan|invest|financial)\b/i.test(combined))) {
    return { code: 'financial-campaign', label: 'Financial / banking advertisement' };
  }
  if (RETAIL_PROMO_WORDS.test(combined) || detGroups.has('billboard')) {
    return { code: 'commercial-advertising', label: 'Commercial advertisement / campaign' };
  }
  if (matchedPlace?.place?.tier === 'institution') {
    return { code: 'institutional-signage', label: 'Public / civic institution' };
  }
  if (matchedPlace) {
    return { code: 'building-identification', label: 'Building / local establishment' };
  }
  if (combined.trim().length >= 3) {
    return { code: 'general-signage', label: 'Signage / storefront information' };
  }
  return { code: 'unknown', label: 'Unclassified object' };
}

/** Build a unified Contextual Evidence Graph connecting core selection, surroundings, and intent. */
export function buildContextualEvidenceGraph({
  coreText = '',
  expandedText = '',
  coreEntities = null,
  expandedEntities = null,
  corePalette = null,
  surroundingBands = [],
  detections = [],
  matchedPlace = null,
  selectionBasicBbox = null,
  scanMode = 'expanded',
} = {}) {
  const incomplete = detectIncompleteSelection({
    coreText,
    expandedText,
    overlappingDetections: detections,
    selectionBasicBbox,
  });

  const evaluatedNeighbours = assessRelatedElements({
    coreText: `${coreText} ${incomplete.missingLines.join(' ')}`,
    corePalette,
    coreEntities,
    surroundingBands,
  });

  const acceptedRelated = evaluatedNeighbours.filter((r) => r.relationship === 'related-campaign');
  const uncertainRelated = evaluatedNeighbours.filter((r) => r.relationship === 'uncertain-relation');
  const unrelatedCount = evaluatedNeighbours.filter((r) => r.relationship === 'unrelated').length;

  // Merge URLs/emails/phones/socials from core + accepted related elements ONLY (never unrelated noise).
  const mergedUrls = new Map();
  for (const u of [...(coreEntities?.urls ?? []), ...(expandedEntities?.urls ?? [])]) {
    const keep = (coreEntities?.urls ?? []).some((cu) => cu.url === u.url)
      || acceptedRelated.some((r) => r.urls.some((ru) => ru.url === u.url))
      || domainMatchesText(u.domain, `${coreText} ${expandedText}`).matched;
    if (keep) mergedUrls.set(u.url, u);
  }
  for (const rel of acceptedRelated) {
    for (const u of rel.urls) mergedUrls.set(u.url, u);
  }

  const relatedTexts = acceptedRelated.map((r) => r.text);
  const allAcceptedText = [coreText, ...incomplete.missingLines, ...relatedTexts].filter(Boolean).join('\n');
  const intent = inferSubjectIntent({
    coreText,
    relatedTexts: [...incomplete.missingLines, ...relatedTexts],
    urls: [...mergedUrls.values()],
    detections,
    matchedPlace,
  });

  // Build crisp human-friendly "Did you mean...?" suggestion when context meaningfully improves core text.
  let didYouMean = null;
  if (incomplete.isIncomplete || acceptedRelated.length > 0) {
    const topDomain = [...mergedUrls.values()][0]?.domain ?? null;
    const headline = (incomplete.truncationDetected && incomplete.suggestedText)
      ? incomplete.suggestedText
      : (coreEntities?.brandCandidates?.[0] || coreText.split('\n')[0]?.trim() || '');
    const subLine = incomplete.missingLines.find((l) => l.toLowerCase() !== headline.toLowerCase() && l.length <= 42) ?? null;

    let label = null;
    if (intent.code === 'tourism-campaign' && headline) {
      label = `${headline} tourism advertisement${topDomain ? ` (${topDomain})` : ''}`;
    } else if (subLine && headline) {
      label = `${headline} — ${subLine}`;
    } else if (topDomain && headline) {
      label = `${headline} (${topDomain})`;
    } else if (incomplete.suggestedText) {
      label = incomplete.suggestedText;
    }
    if (label && label.toLowerCase() !== coreText.trim().toLowerCase()) {
      didYouMean = {
        label,
        reason: incomplete.clues[0] || acceptedRelated[0]?.reasons?.[0] || 'Context suggests a fuller subject.',
        confidence: acceptedRelated.length > 0 ? 'probable' : 'heuristic',
      };
    }
  }

  const avgRelation = acceptedRelated.length
    ? acceptedRelated.reduce((s, r) => s + r.evidenceScore, 0) / acceptedRelated.length
    : (uncertainRelated.length ? uncertainRelated[0].evidenceScore : 0);

  return {
    scanMode,
    mainObject: detections[0]?.label || (matchedPlace?.place?.category ?? (coreText ? 'Sign / text region' : 'Unknown object')),
    coreText: coreText.trim(),
    expandedText: expandedText.trim(),
    combinedText: allAcceptedText,
    extractedUrls: [...mergedUrls.values()],
    relatedElements: [...acceptedRelated, ...uncertainRelated],
    acceptedRelated,
    uncertainRelated,
    unrelatedFilteredOut: unrelatedCount,
    incomplete,
    didYouMean,
    intent,
    relationshipScore: Math.round(avgRelation * 100) / 100,
    advertiserVsLocationNote: (intent.code === 'tourism-campaign' || intent.code === 'commercial-advertising')
      ? 'An advertised destination or brand may be located far from where this billboard was photographed.'
      : null,
  };
}

/**
 * Construct specific, context-aware search queries rather than bare isolated words.
 * Never returns generic "Arizona" when slogan + website + campaign intent are present.
 */
export function buildContextAwareQueries(graph, { locationName = null } = {}) {
  const queries = [];
  const headline = (graph.coreText || '').split('\n').map((l) => l.trim()).find((l) => l.length >= 3) || '';
  const topDomain = graph.extractedUrls?.[0]?.domain ?? null;
  const sld = topDomain ? topDomain.split('.')[0] : null;
  const slogan = graph.incomplete?.missingLines?.find((l) => {
    const ll = l.toLowerCase();
    return l.length >= 4 && l.length <= 42 && !ll.includes(topDomain || '_____') && ll !== headline.toLowerCase();
  }) || null;

  const isAd = graph.intent?.code === 'tourism-campaign'
    || graph.intent?.code === 'commercial-advertising'
    || graph.intent?.code === 'restaurant-promo'
    || graph.intent?.code === 'financial-campaign';

  // Priority 1: Combined domain + headline + slogan + campaign intent.
  if (topDomain && headline) {
    const parts = [topDomain, headline];
    if (slogan) parts.push(slogan);
    if (graph.intent?.code === 'tourism-campaign') parts.push('tourism');
    else if (graph.intent?.code === 'financial-campaign') parts.push('bank');
    queries.push({ query: parts.join(' '), reason: 'Combined website domain, headline, and related sign wording', specificity: 'high' });
  }

  // Priority 2: Headline + slogan + campaign/intent cue.
  if (headline && slogan) {
    const intentWord = graph.intent?.code === 'tourism-campaign' ? 'tourism advertisement'
      : graph.intent?.code === 'restaurant-promo' ? 'restaurant promotion'
        : graph.intent?.code === 'financial-campaign' ? 'bank advertisement'
          : isAd ? 'advertisement' : '';
    queries.push({
      query: [headline, slogan, intentWord].filter(Boolean).join(' '),
      reason: 'Combined selected headline with surrounding slogan',
      specificity: 'high',
    });
  }

  // Priority 3: Domain brand query alone (often matches exact agency/office).
  if (sld && sld.length >= 4) {
    queries.push({
      query: `${topDomain} official`,
      reason: 'Direct lookup for website found on related advertisement',
      specificity: 'high',
    });
  }

  // Priority 4: Location-scoped query for non-travel local businesses/institutions.
  if (headline && locationName && graph.intent?.code !== 'tourism-campaign' && graph.intent?.code !== 'financial-campaign') {
    queries.push({
      query: `${headline} ${locationName}`,
      reason: 'Narrowed by the photograph location',
      specificity: 'medium',
    });
  }

  // Priority 5: Headline + intent (still avoids bare single-word generic lookup).
  if (!queries.length && headline) {
    const suffix = graph.intent?.code === 'tourism-campaign' ? 'office of tourism'
      : graph.intent?.code === 'restaurant-promo' ? 'restaurant menu'
        : graph.intent?.code === 'financial-campaign' ? 'bank financial services'
          : isAd ? 'brand company' : '';
    queries.push({
      query: [headline, suffix].filter(Boolean).join(' '),
      reason: 'Headline combined with detected subject category',
      specificity: suffix ? 'medium' : 'low',
    });
  }

  // Deduplicate cleanly.
  const seen = new Set();
  return queries.filter((q) => {
    const k = q.query.toLowerCase().trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Score a candidate research result against the contextual evidence graph.
 * Rejects bare generic topic matches (e.g., generic "Arizona" Wikipedia page for a tourism ad).
 */
export function verifyResultAgainstEvidence(candidate, graph) {
  const title = String(candidate?.label || candidate?.title || '').trim();
  const desc = String(candidate?.description || candidate?.snippet || '').trim();
  const site = String(candidate?.website || candidate?.url || '').toLowerCase();
  const blob = `${title} ${desc} ${site}`.toLowerCase();

  let score = 0;
  const matchedOn = [];

  // 1. Direct website domain agreement (strongest evidence).
  for (const u of graph.extractedUrls ?? []) {
    const dom = u.domain.toLowerCase();
    if (site.includes(dom) || blob.includes(dom)) {
      score += 0.55;
      matchedOn.push(`Matches domain ${u.domain}`);
      break;
    }
  }

  // 2. Context token overlap (headline + slogan + related ads).
  const evidenceTokens = [...new Set(tokenizeMeaningful(graph.combinedText || graph.coreText))];
  const hits = evidenceTokens.filter((t) => t.length >= 3 && blob.includes(t));
  if (hits.length) {
    const ratio = hits.length / Math.max(1, Math.min(evidenceTokens.length, 6));
    score += ratio * 0.4;
    matchedOn.push(`Shared terms: ${hits.slice(0, 4).join(', ')}`);
  }

  // 3. Intent alignment bonus (tourism ad matching a tourism board/office/campaign).
  if (graph.intent?.code === 'tourism-campaign') {
    if (/\b(tourism|travel|visit|destination|office of tourism|promotion board|campaign)\b/i.test(blob)) {
      score += 0.25;
      matchedOn.push('Matches tourism promotion intent');
    } else if (title.split(/\s+/).length === 1 && !site.includes('az') && !/tourism|travel|visit/i.test(desc)) {
      // Strongly penalise bare generic state/country encyclopedia page for a billboard ad!
      score -= 0.35;
    }
  }

  const clamped = Math.max(0, Math.min(1, score));
  return {
    accepted: clamped >= 0.34,
    score: Math.round(clamped * 100) / 100,
    matchedOn,
  };
}

/**
 * Compute 6 strictly separated confidence scores so high OCR legibility
 * NEVER inflates entity-identification or factual accuracy certainty.
 */
export function computeSeparatedConfidence({
  ocrConfidence = 0,
  ocrReadable = false,
  detectionMatch = false,
  relationshipScore = 0,
  hasRelatedElements = false,
  entityMatchScore = 0,
  hasVerifiedEntity = false,
  hasMatchedPlace = false,
  placeDistanceM = null,
  sourceClass = 'unverified',
} = {}) {
  const clampPct = (v) => Math.max(0, Math.min(100, Math.round(v)));

  const ocrPct = ocrReadable ? clampPct(ocrConfidence) : 0;
  const objPct = detectionMatch ? 88 : (ocrReadable ? 52 : 25);
  const relPct = hasRelatedElements ? clampPct(relationshipScore * 100) : 0;
  const entPct = hasVerifiedEntity
    ? clampPct(entityMatchScore * 100)
    : (entityMatchScore > 0 ? clampPct(entityMatchScore * 65) : 12);
  const geoPct = hasMatchedPlace
    ? clampPct(Math.max(30, 95 - (Number(placeDistanceM ?? 40) * 0.5)))
    : 0;
  const srcPct = sourceClass === 'official' || sourceClass === 'government' ? 90
    : sourceClass === 'registry' ? 82
      : sourceClass === 'dataset' ? 72
        : sourceClass === 'third-party' ? 58
          : 15;

  return {
    ocr: { score: ocrPct, basis: 'model', label: ocrReadable ? 'Text legibility (OCR output)' : 'No readable text' },
    objectRecognition: { score: objPct, basis: detectionMatch ? 'dataset' : 'heuristic', label: detectionMatch ? 'Mapillary detection' : 'Heuristic estimate' },
    contextualRelationship: { score: relPct, basis: 'heuristic', label: hasRelatedElements ? 'Visual & text linkage (heuristic)' : 'No linked neighbours' },
    entityIdentification: { score: entPct, basis: 'heuristic', label: hasVerifiedEntity ? 'Evidence-verified match (heuristic)' : 'Weak / unconfirmed match' },
    geographicalMatch: { score: geoPct, basis: 'heuristic', label: hasMatchedPlace ? 'Spatial proximity match' : 'Not tied to local building' },
    sourceVerification: { score: srcPct, basis: 'heuristic', label: `Source tier: ${sourceClass}` },
    // Overall quality status reflects the WEAKEST critical link, never OCR alone!
    overallStatus: (hasVerifiedEntity && entPct >= 62) ? 'confirmed'
      : (hasMatchedPlace || entPct >= 42 || relPct >= 60) ? 'probable'
        : (ocrReadable ? 'unverified' : 'unavailable'),
  };
}
