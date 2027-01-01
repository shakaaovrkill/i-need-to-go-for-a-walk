// Intelligent Query Interpretation, Abbreviation/Nickname Resolution,
// Product -> Company Intent Mapping, and Timeout-Guarded Search Helpers.
//
// Zero fabricated physical offices: product/company entries are clearly labelled
// as organisations/products, separated from verified physical locations.
import { validateCoordinateQuery } from './geo.js';

// Verified product-to-company & public abbreviation index (never invents fake coordinates!).
const PRODUCT_COMPANY_INDEX = [
  {
    id: 'prod-chatgpt',
    triggers: ['chatgpt', 'chat gpt', 'gpt-4', 'gpt4', 'sora', 'dall-e', 'dalle'],
    productName: 'ChatGPT',
    companyName: 'OpenAI',
    description: 'AI product created by OpenAI (organisation — not a standalone retail branch).',
    officialUrl: 'https://chatgpt.com',
    companyUrl: 'https://openai.com',
    physicalSearchQuery: 'OpenAI headquarters San Francisco',
  },
  {
    id: 'prod-openai',
    triggers: ['openai', 'open ai'],
    productName: null,
    companyName: 'OpenAI',
    description: 'AI research and deployment company behind ChatGPT.',
    officialUrl: 'https://openai.com',
    companyUrl: 'https://openai.com',
    physicalSearchQuery: 'OpenAI office',
  },
  {
    id: 'prod-gemini',
    triggers: ['gemini'],
    productName: 'Gemini',
    companyName: 'Google',
    description: 'AI product family developed by Google.',
    officialUrl: 'https://gemini.google.com',
    companyUrl: 'https://about.google',
    physicalSearchQuery: 'Googleplex Mountain View',
  },
  {
    id: 'prod-whatsapp',
    triggers: ['whatsapp', 'whats app'],
    productName: 'WhatsApp',
    companyName: 'Meta',
    description: 'Messaging service operated by Meta Platforms.',
    officialUrl: 'https://www.whatsapp.com',
    companyUrl: 'https://about.meta.com',
    physicalSearchQuery: 'Meta headquarters Menlo Park',
  },
  {
    id: 'prod-instagram',
    triggers: ['instagram', 'insta'],
    productName: 'Instagram',
    companyName: 'Meta',
    description: 'Social media platform owned by Meta Platforms.',
    officialUrl: 'https://www.instagram.com',
    companyUrl: 'https://about.meta.com',
    physicalSearchQuery: 'Meta headquarters Menlo Park',
  },
  {
    id: 'prod-youtube',
    triggers: ['youtube', 'you tube'],
    productName: 'YouTube',
    companyName: 'Google',
    description: 'Video platform owned by Google.',
    officialUrl: 'https://www.youtube.com',
    companyUrl: 'https://about.google',
    physicalSearchQuery: 'YouTube headquarters San Bruno',
  },
  {
    id: 'prod-copilot',
    triggers: ['copilot', 'windows', 'xbox'],
    productName: 'Microsoft product',
    companyName: 'Microsoft',
    description: 'Software/service developed by Microsoft Corporation.',
    officialUrl: 'https://www.microsoft.com',
    companyUrl: 'https://www.microsoft.com',
    physicalSearchQuery: 'Microsoft headquarters Redmond',
  },
  {
    id: 'prod-iphone',
    triggers: ['iphone', 'ipad', 'macbook'],
    productName: 'Apple device',
    companyName: 'Apple',
    description: 'Hardware product family designed by Apple Inc.',
    officialUrl: 'https://www.apple.com',
    companyUrl: 'https://www.apple.com',
    physicalSearchQuery: 'Apple Park Cupertino',
  },
];

// Known local abbreviations, acronyms & school nicknames.
// Coordinates are intentionally NOT hardcoded — geocoders verify actual mapped locations!
const ABBREVIATION_INDEX = [
  {
    abbr: 'spena',
    aliases: ['spena', 'st peters naalya', 'st. peters naalya', 'st peter naalya'],
    fullName: "St. Peter's Secondary School Naalya",
    displayHint: "St Peter's Naalya (near Naalya Market, Uganda)",
    category: 'school',
    country: 'Uganda',
    regionHint: 'Naalya, Uganda',
    searchQueries: ["St. Peter's Secondary School Naalya Uganda", 'St Peters Naalya', 'Naalya Market Uganda'],
  },
  {
    abbr: 'bou',
    aliases: ['bou', 'bank ug'],
    fullName: 'Bank of Uganda',
    displayHint: 'Central bank — Kampala, Uganda',
    category: 'institution',
    country: 'Uganda',
    regionHint: 'Kampala, Uganda',
    searchQueries: ['Bank of Uganda Kampala'],
  },
  {
    abbr: 'muk',
    aliases: ['muk', 'mak'],
    fullName: 'Makerere University',
    displayHint: 'Public university — Kampala, Uganda',
    category: 'school',
    country: 'Uganda',
    regionHint: 'Kampala, Uganda',
    searchQueries: ['Makerere University Kampala'],
  },
  {
    abbr: 'kcca',
    aliases: ['kcca'],
    fullName: 'Kampala Capital City Authority',
    displayHint: 'City authority — Kampala, Uganda',
    category: 'institution',
    country: 'Uganda',
    regionHint: 'Kampala, Uganda',
    searchQueries: ['Kampala Capital City Authority'],
  },
  {
    abbr: 'ubos',
    aliases: ['ubos'],
    fullName: 'Uganda Bureau of Statistics',
    displayHint: 'Statistics agency — Kampala, Uganda',
    category: 'institution',
    country: 'Uganda',
    regionHint: 'Kampala, Uganda',
    searchQueries: ['Uganda Bureau of Statistics Kampala'],
  },
  {
    abbr: 'nyu',
    aliases: ['nyu'],
    fullName: 'New York University',
    displayHint: 'University — New York City, USA',
    category: 'school',
    country: 'United States',
    regionHint: 'New York City',
    searchQueries: ['New York University Manhattan'],
  },
  {
    abbr: 'mit',
    aliases: ['mit'],
    fullName: 'Massachusetts Institute of Technology',
    displayHint: 'University — Cambridge, Massachusetts',
    category: 'school',
    country: 'United States',
    regionHint: 'Cambridge, MA',
    searchQueries: ['Massachusetts Institute of Technology Cambridge'],
  },
];

function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lightweight Dice-bigram similarity (0..1) for spelling/fuzzy matching. */
export function fuzzySimilarity(a, b) {
  const s1 = normalize(a).replace(/\s+/g, '');
  const s2 = normalize(b).replace(/\s+/g, '');
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;
  const bigrams = new Map();
  for (let i = 0; i < s1.length - 1; i += 1) {
    const bg = s1.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < s2.length - 1; i += 1) {
    const bg = s2.slice(i, i + 2);
    const c = bigrams.get(bg) ?? 0;
    if (c > 0) {
      hits += 1;
      bigrams.set(bg, c - 1);
    }
  }
  return (2 * hits) / ((s1.length - 1) + (s2.length - 1));
}

/**
 * Compute initialism from a multi-word place name (e.g. "St Peter's Naalya" -> "spn").
 */
export function computeInitialism(name = '') {
  return normalize(String(name ?? '').replace(/['’]s\b/gi, ''))
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .join('');
}

/**
 * Interpret user query into:
 *   - product/company non-physical matches (e.g. ChatGPT -> OpenAI)
 *   - abbreviation/nickname expansion candidates (e.g. SPENA -> St. Peter's Naalya)
 *   - expanded geocoder search queries to run against Photon
 */
export function interpretSmartQuery(raw) {
  const clean = String(raw ?? '').trim();
  const norm = normalize(clean);
  if (!norm) return { intent: 'empty', virtualResults: [], abbreviationMatches: [], expandedQueries: [] };

  const coordCheck = validateCoordinateQuery(clean);
  if (coordCheck.looksLikeCoord) {
    return {
      intent: coordCheck.valid ? 'coordinates' : 'invalid-coordinates',
      coordCheck,
      virtualResults: [],
      abbreviationMatches: [],
      expandedQueries: [],
    };
  }

  const virtualResults = [];
  const expandedQueries = [clean];
  let intent = 'place';

  // 1. Product / Company mapping (distinguishes organisations/products from physical places!)
  for (const entry of PRODUCT_COMPANY_INDEX) {
    const exact = entry.triggers.some((t) => norm === normalize(t) || norm.startsWith(`${normalize(t)} `));
    const fuzzy = !exact && entry.triggers.some((t) => norm.length >= 4 && fuzzySimilarity(norm, t) >= 0.78);
    if (exact || fuzzy) {
      intent = entry.productName ? 'product-company' : 'company';
      if (entry.productName) {
        virtualResults.push({
          id: `${entry.id}-product`,
          shortName: entry.productName,
          name: entry.productName,
          subtitle: `Product of ${entry.companyName} · Not a physical branch`,
          description: entry.description,
          resultType: 'product',
          isVirtual: true,
          companyName: entry.companyName,
          officialUrl: entry.officialUrl,
          searchQuery: entry.physicalSearchQuery,
        });
      }
      virtualResults.push({
        id: `${entry.id}-org`,
        shortName: entry.companyName,
        name: entry.companyName,
        subtitle: 'Organisation / Company · Tap to find verified offices',
        description: entry.description,
        resultType: 'company',
        isVirtual: true,
        companyName: entry.companyName,
        officialUrl: entry.companyUrl,
        searchQuery: entry.physicalSearchQuery,
      });
      if (!expandedQueries.includes(entry.physicalSearchQuery)) {
        expandedQueries.push(entry.physicalSearchQuery);
      }
      break;
    }
  }

  // 2. Abbreviation / acronym / school nickname matching (e.g. SPENA -> St Peter's Naalya)
  const abbreviationMatches = [];
  for (const entry of ABBREVIATION_INDEX) {
    const hitAlias = entry.aliases.some((a) => norm === normalize(a) || (norm.length >= 3 && normalize(a).startsWith(norm)));
    const fuzzy = !hitAlias && norm.length >= 4 && (
      fuzzySimilarity(norm, entry.abbr) >= 0.78
      || fuzzySimilarity(norm, entry.fullName) >= 0.62
    );
    if (hitAlias || fuzzy) {
      abbreviationMatches.push({
        ...entry,
        matchType: hitAlias ? 'abbreviation' : 'fuzzy',
      });
      if (entry.category === 'school' && intent === 'place') intent = 'school';
      for (const q of entry.searchQueries) {
        if (!expandedQueries.includes(q)) expandedQueries.push(q);
      }
    }
  }

  return {
    intent,
    virtualResults,
    abbreviationMatches,
    expandedQueries,
  };
}

/**
 * Group autocomplete results into clear labelled sections required for modern search:
 *   - Organisations
 *   - Products
 *   - Schools
 *   - Businesses
 *   - Landmarks
 *   - Physical locations
 *   - Related matches
 */
export function groupSmartSearchResults(items = [], query = '') {
  const buckets = {
    organisations: { id: 'organisations', label: 'Organisations', items: [] },
    products: { id: 'products', label: 'Products', items: [] },
    schools: { id: 'schools', label: 'Schools', items: [] },
    businesses: { id: 'businesses', label: 'Businesses', items: [] },
    landmarks: { id: 'landmarks', label: 'Landmarks', items: [] },
    locations: { id: 'locations', label: 'Physical locations', items: [] },
    related: { id: 'related', label: 'Related matches', items: [] },
  };

  const qLower = normalize(query);

  for (const item of items) {
    if (!item) continue;
    const blob = `${item.shortName ?? ''} ${item.subtitle ?? ''} ${item.osmValue ?? ''} ${item.resultType ?? ''}`.toLowerCase();
    if (item.resultType === 'product') buckets.products.items.push(item);
    else if (item.resultType === 'company' || /\b(hq|headquarters|campus|office|company|corporation|llc)\b/.test(blob)) buckets.organisations.items.push(item);
    else if (item.resultType === 'school' || /\b(school|university|college|academy|institute|naalya)\b/.test(blob)) buckets.schools.items.push(item);
    else if (/\b(hotel|stadium|museum|monument|tower|palace|cathedral|attraction|park|memorial)\b/.test(blob)) buckets.landmarks.items.push(item);
    else if (/\b(restaurant|cafe|café|shop|mall|store|bank|supermarket|market|pharmacy|clinic|hospital)\b/.test(blob)) buckets.businesses.items.push(item);
    else if (item.isAbbreviationFallback || (qLower && fuzzySimilarity(qLower, item.shortName ?? '') < 0.25 && !item.isVirtual)) buckets.related.items.push(item);
    else buckets.locations.items.push(item);
  }

  return Object.values(buckets).filter((g) => g.items.length > 0);
}

/**
 * Wrap any fetch call with a strict AbortSignal timeout so search NEVER stays stuck
 * on "Finding suggestions...". Respects caller's abort signal cleanly.
 */
export async function fetchWithTimeout(fetchFn, url, { signal, timeoutMs = 4500 } = {}) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = globalThis.setTimeout?.(() => controller.abort('timeout'), timeoutMs);
  try {
    return await fetchFn(url, { signal: controller.signal });
  } finally {
    if (timer) globalThis.clearTimeout?.(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}
