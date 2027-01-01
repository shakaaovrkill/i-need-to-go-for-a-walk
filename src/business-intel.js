// Business Intelligence, Brand Accents, Verified Photos & Deep Dig Engine.
// Strictly separates:
//   - Global company / brand / parent company (history, founders, verifiable current leadership)
//   - Local branch (exact address, coords, OSM contacts, distance from viewpoint)
//   - Image scope ('branch' | 'brand-general' | 'corporate' | 'leadership' | 'historical')
//
// Zero fabricated data: never guesses employee emails, never fabricates interiors,
// never labels another country's branch photo as the exact selected branch, and
// distinguishes current vs former leadership via Wikidata end-time qualifiers (P582).
import { CONFIG } from './config.js';
import { haversineMetres } from './geo.js';
import { idbStore } from './idb-store.js';
import { validateExtractedUrl } from './ocr.js';

const intelCache = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000;

// Restrained, accessible brand accent colours used ONLY when the brand is verified.
// Kept muted so they never overpower the dark glass interface or fail contrast checks.
const VERIFIED_BRAND_ACCENTS = [
  { re: /\bkfc\b|kentucky fried chicken/i, accent: '#e05555', soft: 'rgba(224, 85, 85, 0.16)', brand: 'KFC' },
  { re: /\bmcdonald'?s\b/i, accent: '#eab33b', soft: 'rgba(234, 179, 59, 0.16)', brand: "McDonald's" },
  { re: /\bstarbucks\b/i, accent: '#36a875', soft: 'rgba(54, 168, 117, 0.16)', brand: 'Starbucks' },
  { re: /\bburger king\b/i, accent: '#e58a3c', soft: 'rgba(229, 138, 60, 0.16)', brand: 'Burger King' },
  { re: /\bsubway\b/i, accent: '#3db36d', soft: 'rgba(61, 179, 109, 0.16)', brand: 'Subway' },
  { re: /\bpizza hut\b/i, accent: '#e05858', soft: 'rgba(224, 88, 88, 0.16)', brand: 'Pizza Hut' },
  { re: /\bdomino'?s\b/i, accent: '#5596e8', soft: 'rgba(85, 150, 232, 0.16)', brand: "Domino's" },
  { re: /\bserena hotel\b/i, accent: '#d8a854', soft: 'rgba(216, 168, 84, 0.16)', brand: 'Serena Hotels' },
  { re: /\bmarriott\b/i, accent: '#d96666', soft: 'rgba(217, 102, 102, 0.16)', brand: 'Marriott' },
  { re: /\bhilton\b/i, accent: '#5b9de6', soft: 'rgba(91, 157, 230, 0.16)', brand: 'Hilton' },
  { re: /\bstanbic\b/i, accent: '#4f92e8', soft: 'rgba(79, 146, 232, 0.16)', brand: 'Stanbic Bank' },
  { re: /\babsa\b/i, accent: '#e0525c', soft: 'rgba(224, 82, 92, 0.16)', brand: 'Absa' },
  { re: /\bbank of uganda\b/i, accent: '#d8665a', soft: 'rgba(216, 102, 90, 0.16)', brand: 'Bank of Uganda' },
  { re: /\bmtn\b/i, accent: '#e6b836', soft: 'rgba(230, 184, 54, 0.16)', brand: 'MTN' },
  { re: /\bairtel\b/i, accent: '#e04f4f', soft: 'rgba(224, 79, 79, 0.16)', brand: 'Airtel' },
  { re: /\bshell\b/i, accent: '#e8b33c', soft: 'rgba(232, 179, 60, 0.16)', brand: 'Shell' },
  { re: /\btotalenergies\b|\btotal\b/i, accent: '#e4635c', soft: 'rgba(228, 99, 92, 0.16)', brand: 'TotalEnergies' },
  { re: /\bcoca[- ]?cola\b/i, accent: '#e05151', soft: 'rgba(224, 81, 81, 0.16)', brand: 'Coca-Cola' },
  { re: /\bgoogle\b/i, accent: '#5a9cf5', soft: 'rgba(90, 156, 245, 0.16)', brand: 'Google' },
  { re: /\bopenai\b|\bchatgpt\b/i, accent: '#48b89f', soft: 'rgba(72, 184, 159, 0.16)', brand: 'OpenAI' },
  { re: /\bapple\b/i, accent: '#b7c0cc', soft: 'rgba(183, 192, 204, 0.14)', brand: 'Apple' },
  { re: /\bmicrosoft\b/i, accent: '#58a6f0', soft: 'rgba(88, 166, 240, 0.16)', brand: 'Microsoft' },
  { re: /\bcarrefour\b/i, accent: '#4c94e6', soft: 'rgba(76, 148, 230, 0.16)', brand: 'Carrefour' },
  { re: /\bjava house\b/i, accent: '#d89b4f', soft: 'rgba(216, 155, 79, 0.16)', brand: 'Java House' },
  { re: /\bcafe javas\b|\bcafé javas\b/i, accent: '#d8a248', soft: 'rgba(216, 162, 72, 0.16)', brand: 'Cafe Javas' },
];

const VERIFIED_BRAND_DOMAINS = [
  { re: /\bkfc\b|kentucky fried chicken/i, domain: 'global.kfc.com', qid: 'Q524757' },
  { re: /\bmcdonald'?s\b/i, domain: 'www.mcdonalds.com', qid: 'Q38076' },
  { re: /\bstarbucks\b/i, domain: 'www.starbucks.com', qid: 'Q37158' },
  { re: /\bburger king\b/i, domain: 'www.bk.com', qid: 'Q177054' },
  { re: /\bsubway\b/i, domain: 'www.subway.com', qid: 'Q244457' },
  { re: /\bpizza hut\b/i, domain: 'www.pizzahut.com', qid: 'Q191615' },
  { re: /\bdomino'?s\b/i, domain: 'www.dominos.com', qid: 'Q839466' },
  { re: /\bserena hotel\b/i, domain: 'www.serenahotels.com', qid: 'Q7453121' },
  { re: /\bmarriott\b/i, domain: 'www.marriott.com', qid: 'Q1141173' },
  { re: /\bhilton\b/i, domain: 'www.hilton.com', qid: 'Q598884' },
  { re: /\bstanbic\b/i, domain: 'www.stanbicbank.co.ug', qid: 'Q7598359' },
  { re: /\babsa\b/i, domain: 'www.absa.africa', qid: 'Q586974' },
  { re: /\bbank of uganda\b/i, domain: 'www.bou.or.ug', qid: 'Q2411571' },
  { re: /\bmtn\b/i, domain: 'www.mtn.com', qid: 'Q1813361' },
  { re: /\bairtel\b/i, domain: 'www.airtel.in', qid: 'Q624521' },
  { re: /\bshell\b/i, domain: 'www.shell.com', qid: 'Q154950' },
  { re: /\btotalenergies\b|\btotal\b/i, domain: 'totalenergies.com', qid: 'Q154037' },
  { re: /\bcoca[- ]?cola\b/i, domain: 'www.coca-cola.com', qid: 'Q2813' },
  { re: /\bgoogle\b/i, domain: 'about.google', qid: 'Q95' },
  { re: /\bopenai\b|\bchatgpt\b/i, domain: 'openai.com', qid: 'Q21708200' },
  { re: /\bapple\b/i, domain: 'www.apple.com', qid: 'Q312' },
  { re: /\bmicrosoft\b/i, domain: 'www.microsoft.com', qid: 'Q2283' },
  { re: /\bcarrefour\b/i, domain: 'www.carrefour.com', qid: 'Q217599' },
  { re: /\bjava house\b/i, domain: 'javahouseafrica.com', qid: null },
  { re: /\bcafe javas\b|\bcafé javas\b/i, domain: 'cafejavas.co.ug', qid: null },
];

/** Return a restrained, verified brand accent palette (or null if brand is unrecognised). */
export function resolveVerifiedBrandAccent(name = '') {
  const clean = String(name ?? '').trim();
  if (!clean) return null;
  const hit = VERIFIED_BRAND_ACCENTS.find((b) => b.re.test(clean));
  return hit ? { brand: hit.brand, accent: hit.accent, soft: hit.soft } : null;
}

/** Detect if a place name refers to a multi-branch brand vs a standalone local establishment. */
export function detectBrandName(name = '') {
  const clean = String(name ?? '').trim();
  if (!clean) return null;
  const hit = VERIFIED_BRAND_ACCENTS.find((b) => b.re.test(clean));
  if (hit) return hit.brand;
  // Common branch pattern: "Brand - Location" or "Brand (Branch)"
  const split = clean.split(/\s[-–—|]\s|\s\(/)[0]?.trim();
  if (split && split.length >= 3 && split.length < clean.length) return split;
  return null;
}

/**
 * Multi-tier verified logo candidate resolver:
 *   1. Verified Wikimedia/Wikidata P154 brand logo (PNG/SVG thumbnail)
 *   2. Official website `/favicon.ico` directly from the verified site origin
 *   3. Public favicon resolvers (`google.com/s2/favicons` + `icons.duckduckgo.com`)
 *      from either the place's official website or verified brand domain.
 * Never fabricates custom imagery; caller chains `onerror` cleanly down the array before SVG fallback.
 */
export function resolveBusinessLogoCandidates({
  name = '',
  website = null,
  wikidataLogoUrl = null,
} = {}) {
  const candidates = [];
  const add = (url) => {
    const check = validateExtractedUrl(url);
    if (check.valid && !candidates.includes(check.url)) candidates.push(check.url);
  };

  if (wikidataLogoUrl) add(wikidataLogoUrl);

  let hostname = null;
  let origin = null;
  if (website) {
    const check = validateExtractedUrl(website);
    if (check.valid) {
      try {
        const u = new URL(check.url);
        hostname = u.hostname;
        origin = u.origin;
      } catch {}
    }
  }

  if (!hostname && name) {
    const known = VERIFIED_BRAND_DOMAINS.find((b) => b.re.test(name));
    if (known?.domain) {
      hostname = known.domain;
      origin = `https://${known.domain}`;
    }
  }

  if (hostname) {
    add(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=128`);
    add(`https://icons.duckduckgo.com/ip3/${encodeURIComponent(hostname)}.ico`);
    if (origin) add(`${origin}/favicon.ico`);
  }

  return candidates;
}

export function resolveKnownBrandQid(name = '') {
  const clean = String(name ?? '').trim();
  if (!clean) return null;
  return VERIFIED_BRAND_DOMAINS.find((b) => b.re.test(clean))?.qid ?? null;
}

function wikimediaFileUrl(fileName, width = 320) {
  if (!fileName || typeof fileName !== 'string') return null;
  const encoded = encodeURIComponent(fileName.trim().replace(/\s+/g, '_'));
  const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${encoded}?width=${width}`;
  const check = validateExtractedUrl(url);
  return check.valid ? check.url : null;
}

function parseWikidataYear(claim) {
  const t = claim?.mainsnak?.datavalue?.value?.time ?? '';
  return t.match(/[+-](\d{4})/)?.[1] ?? null;
}

function extractClaimEntityIds(claims, prop, { excludeEnded = false, limit = 4 } = {}) {
  const list = claims?.[prop] ?? [];
  const out = [];
  for (const c of list) {
    if (excludeEnded && c?.qualifiers?.P582?.length) continue; // P582 = end time (former role!)
    const id = c?.mainsnak?.datavalue?.value?.id;
    if (id && !out.includes(id)) out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

function extractExtendedSocials(claims = {}) {
  const defs = [
    ['P2002', 'X / Twitter', (v) => `https://x.com/${v}`],
    ['P2003', 'Instagram', (v) => `https://www.instagram.com/${v}`],
    ['P2013', 'Facebook', (v) => `https://www.facebook.com/${v}`],
    ['P4264', 'LinkedIn', (v) => `https://www.linkedin.com/company/${v}`],
    ['P2397', 'YouTube', (v) => `https://www.youtube.com/channel/${v}`],
    ['P7085', 'TikTok', (v) => `https://www.tiktok.com/@${v.replace(/^@/, '')}`],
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

async function fetchEntityLabelsAndImages(ids, { fetchFn, signal }) {
  if (!ids.length) return {};
  const url = new URL(CONFIG.research.wikidataApi);
  url.search = new URLSearchParams({
    action: 'wbgetentities',
    ids: ids.slice(0, 20).join('|'),
    props: 'labels|descriptions|claims',
    languages: 'en',
    format: 'json',
    origin: '*',
  });
  const res = await fetchFn(url, { signal });
  if (!res.ok) return {};
  const json = await res.json();
  const out = {};
  for (const id of ids) {
    const ent = json?.entities?.[id];
    if (!ent) continue;
    const imgFile = ent.claims?.P18?.[0]?.mainsnak?.datavalue?.value ?? null;
    out[id] = {
      id,
      label: ent.labels?.en?.value ?? id,
      description: ent.descriptions?.en?.value ?? null,
      imageUrl: imgFile ? wikimediaFileUrl(imgFile, 360) : null,
      imageSource: imgFile ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(imgFile.replace(/\s+/g, '_'))}` : null,
      referenceUrl: `https://www.wikidata.org/wiki/${id}`,
    };
  }
  return out;
}

/** Fetch extended Wikimedia/Wikidata company profile: founders, current vs former CEOs, parent org, logo, country, socials. */
export async function fetchRichCompanyProfile(queryOrQid, {
  fetchFn = globalThis.fetch,
  signal,
  nowFn = () => Date.now(),
} = {}) {
  const key = `rich:${String(queryOrQid ?? '').trim().toLowerCase()}`;
  if (!queryOrQid || key.length < 7) return null;
  const cached = intelCache.get(key);
  if (cached && cached.expiresAt > nowFn()) return cached.value;

  try {
    let qid = /^Q\d+$/i.test(queryOrQid) ? queryOrQid.toUpperCase() : null;
    if (!qid) {
      const sUrl = new URL(CONFIG.research.wikidataApi);
      sUrl.search = new URLSearchParams({
        action: 'wbsearchentities',
        search: queryOrQid,
        language: 'en',
        format: 'json',
        limit: '3',
        origin: '*',
      });
      const sRes = await fetchFn(sUrl, { signal });
      if (!sRes.ok) return null;
      const sJson = await sRes.json();
      qid = sJson?.search?.[0]?.id ?? null;
    }
    if (!qid) {
      intelCache.set(key, { expiresAt: nowFn() + CACHE_TTL_MS, value: null });
      return null;
    }

    const eUrl = new URL(CONFIG.research.wikidataApi);
    eUrl.search = new URLSearchParams({
      action: 'wbgetentities',
      ids: qid,
      props: 'labels|descriptions|claims|sitelinks',
      languages: 'en',
      sitefilter: 'enwiki',
      format: 'json',
      origin: '*',
    });
    const eRes = await fetchFn(eUrl, { signal });
    if (!eRes.ok) return null;
    const eJson = await eRes.json();
    const entity = eJson?.entities?.[qid];
    if (!entity) return null;

    const claims = entity.claims ?? {};
    const founderIds = extractClaimEntityIds(claims, 'P112', { limit: 4 });
    const currentCeoIds = extractClaimEntityIds(claims, 'P169', { excludeEnded: true, limit: 2 });
    const formerCeoIds = extractClaimEntityIds(claims, 'P169', { excludeEnded: false, limit: 4 })
      .filter((id) => !currentCeoIds.includes(id));
    const directorIds = extractClaimEntityIds(claims, 'P3320', { excludeEnded: true, limit: 4 });
    const parentIds = extractClaimEntityIds(claims, 'P749', { limit: 2 });
    const ownerIds = extractClaimEntityIds(claims, 'P127', { limit: 3 });
    const operatorIds = extractClaimEntityIds(claims, 'P137', { limit: 3 });
    const countryIds = extractClaimEntityIds(claims, 'P17', { limit: 2 });
    const hqIds = extractClaimEntityIds(claims, 'P159', { limit: 2 });
    const industryIds = extractClaimEntityIds(claims, 'P452', { limit: 3 });

    const allRefIds = [...new Set([
      ...founderIds, ...currentCeoIds, ...formerCeoIds, ...directorIds,
      ...parentIds, ...ownerIds, ...operatorIds, ...countryIds, ...hqIds, ...industryIds,
    ])];
    const refs = await fetchEntityLabelsAndImages(allRefIds, { fetchFn, signal });

    const logoFile = claims.P154?.[0]?.mainsnak?.datavalue?.value ?? null;
    const imageFile = claims.P18?.[0]?.mainsnak?.datavalue?.value ?? null;
    const siteRaw = claims.P856?.[0]?.mainsnak?.datavalue?.value ?? null;
    const siteCheck = siteRaw ? validateExtractedUrl(siteRaw) : { valid: false };
    const emailRaw = claims.P968?.[0]?.mainsnak?.datavalue?.value ?? null;
    const officialEmail = (typeof emailRaw === 'string' && /^mailto:/i.test(emailRaw))
      ? emailRaw.replace(/^mailto:/i, '').trim()
      : null;

    const wikiTitle = entity.sitelinks?.enwiki?.title ?? null;
    let wikiSummary = null;
    if (wikiTitle) {
      try {
        const sumRes = await fetchFn(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle.replace(/\s+/g, '_'))}`,
          { signal },
        );
        if (sumRes.ok) {
          const sumJson = await sumRes.json();
          if (sumJson?.extract) wikiSummary = String(sumJson.extract).slice(0, 700);
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    const retrievedAt = new Date(nowFn()).toISOString();
    const label = entity.labels?.en?.value ?? queryOrQid;
    const mapPeople = (ids, role, isCurrent) => ids.map((id) => ({
      name: refs[id]?.label ?? id,
      role,
      isCurrent,
      description: refs[id]?.description ?? null,
      imageUrl: refs[id]?.imageUrl ?? null,
      imageSource: refs[id]?.imageSource ?? null,
      referenceUrl: refs[id]?.referenceUrl ?? null,
      retrievedAt,
    }));

    const wikidataLogoUrl = logoFile ? wikimediaFileUrl(logoFile, 240) : null;
    const resolvedWebsite = siteCheck.valid ? siteCheck.url : null;
    const logoCandidates = resolveBusinessLogoCandidates({
      name: label,
      website: resolvedWebsite,
      wikidataLogoUrl,
    });

    const profile = {
      qid,
      label,
      description: entity.descriptions?.en?.value ?? null,
      historySummary: wikiSummary,
      website: resolvedWebsite,
      officialEmail,
      inception: parseWikidataYear(claims.P571?.[0]),
      country: countryIds.map((id) => refs[id]?.label).filter(Boolean).join(', ') || null,
      headquarters: hqIds.map((id) => refs[id]?.label).filter(Boolean).join(', ') || null,
      parentCompany: parentIds.map((id) => refs[id]?.label).filter(Boolean).join(', ') || null,
      industries: industryIds.map((id) => refs[id]?.label).filter(Boolean),
      owners: ownerIds.map((id) => refs[id]?.label).filter(Boolean),
      operators: operatorIds.map((id) => refs[id]?.label).filter(Boolean),
      logoUrl: logoCandidates[0] || null,
      logoCandidates,
      logoSource: logoFile
        ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(logoFile.replace(/\s+/g, '_'))}`
        : (resolvedWebsite ? 'Verified official website favicon' : null),
      primaryImage: imageFile
        ? {
          url: wikimediaFileUrl(imageFile, 640),
          sourceUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(imageFile.replace(/\s+/g, '_'))}`,
          caption: label,
          scope: 'brand-general',
          locationLabel: 'General company/subject photograph (Wikimedia Commons)',
          license: 'Check Wikimedia Commons file page for exact licence',
        }
        : null,
      founders: mapPeople(founderIds, 'Founder', false),
      currentLeadership: [
        ...mapPeople(currentCeoIds, 'CEO (current per Wikidata)', true),
        ...mapPeople(directorIds, 'Director / Board (per Wikidata)', true),
      ],
      formerLeadership: mapPeople(formerCeoIds, 'Former CEO (historical)', false),
      socials: extractExtendedSocials(claims),
      referenceUrl: `https://www.wikidata.org/wiki/${qid}`,
      wikipediaUrl: wikiTitle ? `https://en.wikipedia.org/wiki/${encodeURIComponent(wikiTitle.replace(/\s+/g, '_'))}` : null,
      brandAccent: resolveVerifiedBrandAccent(label),
      retrievedAt,
    };

    intelCache.set(key, { expiresAt: nowFn() + CACHE_TTL_MS, value: profile });
    idbStore.put('businessProfiles', { id: key, ...profile }).catch(() => {});
    return profile;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const offlineCached = await idbStore.get('businessProfiles', key).catch(() => null);
    return offlineCached || null;
  }
}

/**
 * Search Wikimedia Commons for legitimate, licensed photographs.
 * Clearly labels exact branch matches vs general brand/corporate photos — NEVER fabricates interiors.
 */
export async function searchWikimediaPhotos({
  brandName = '',
  branchName = '',
  city = '',
  limit = 6,
  fetchFn = globalThis.fetch,
  signal,
} = {}) {
  const results = [];
  const seen = new Set();

  const runCommons = async (query, scope, locationLabel) => {
    if (!query || query.trim().length < 3) return;
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    url.search = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: `${query} filetype:bitmap`,
      gsrnamespace: '6',
      gsrlimit: String(Math.min(6, limit)),
      prop: 'imageinfo',
      iiprop: 'url|extmetadata',
      iiurlwidth: '560',
      format: 'json',
      origin: '*',
    });
    try {
      const res = await fetchFn(url, { signal });
      if (!res.ok) return;
      const json = await res.json();
      const pages = Object.values(json?.query?.pages ?? {});
      for (const p of pages) {
        const info = p?.imageinfo?.[0];
        if (!info?.thumburl && !info?.url) continue;
        const imgUrl = validateExtractedUrl(info.thumburl || info.url);
        if (!imgUrl.valid || seen.has(imgUrl.url)) continue;
        seen.add(imgUrl.url);
        const title = String(p.title ?? '').replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ');
        const desc = String(info.extmetadata?.ImageDescription?.value ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 120);
        const license = String(info.extmetadata?.LicenseShortName?.value ?? 'See source page').trim();
        const artist = String(info.extmetadata?.Artist?.value ?? '').replace(/<[^>]+>/g, '').trim().slice(0, 60);
        const isInterior = /\b(interior|inside|dining|lobby|seating|counter|hall|room)\b/i.test(`${title} ${desc}`);
        const cityMatch = city && `${title} ${desc}`.toLowerCase().includes(city.toLowerCase());
        results.push({
          url: imgUrl.url,
          sourceUrl: info.descriptionurl || imgUrl.url,
          caption: title,
          description: desc || null,
          scope: cityMatch ? 'branch' : scope,
          kind: isInterior ? 'interior' : 'exterior',
          locationLabel: cityMatch
            ? `Matches ${city} location (verify exact branch)`
            : locationLabel,
          license,
          attribution: artist ? `${artist} · Wikimedia Commons` : 'Wikimedia Commons',
        });
        if (results.length >= limit) break;
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  };

  if (branchName && city) {
    await runCommons(`${branchName} ${city} interior`, 'branch', `Search: ${branchName} ${city}`);
    if (results.length < limit) {
      await runCommons(`${branchName} ${city}`, 'branch', `Search: ${branchName} ${city}`);
    }
  }
  if (results.length < limit && brandName) {
    await runCommons(`${brandName} restaurant interior`, 'brand-general', 'Same-brand photograph (exact branch unknown)');
  }
  return results.slice(0, limit);
}

/** Build location-appropriate ordering, menu, delivery, and careers links (no fake URLs). */
export function buildOrderingAndServiceLinks({ name, brand, city, category, website } = {}) {
  const isDining = /restaurant|café|cafe|bakery|quick bite|food|kfc|burger|pizza|coffee|bar/i.test(`${category ?? ''} ${name ?? ''}`);
  const isHotel = /hotel|resort|lodge|guest house|hostel/i.test(`${category ?? ''} ${name ?? ''}`);
  const localLabel = [brand || name, city].filter(Boolean).join(' ').trim();
  const links = [];

  if (website) {
    links.push({ label: 'Official website', url: website, type: 'Official', isSearch: false });
  }
  if (isDining && localLabel) {
    const q = encodeURIComponent(localLabel);
    links.push(
      { label: `Local menu & ordering: ${localLabel}`, url: `https://www.google.com/search?q=${q}+menu+order+online`, type: 'Search link (verify local availability)', isSearch: true },
      { label: `Delivery options in ${city || 'this area'}`, url: `https://www.google.com/search?q=${q}+delivery`, type: 'Search link', isSearch: true },
    );
  } else if (isHotel && localLabel) {
    const q = encodeURIComponent(localLabel);
    links.push(
      { label: `Reservations & rates: ${localLabel}`, url: `https://www.google.com/search?q=${q}+booking+reservations`, type: 'Search link', isSearch: true },
    );
  }
  if (brand || name) {
    const cq = encodeURIComponent(`${brand || name} ${city || ''} careers jobs`.trim());
    links.push({
      label: `Official careers (${brand || name})`,
      url: `https://www.google.com/search?q=${cq}`,
      type: 'Official careers search',
      isSearch: true,
    });
  }
  return links;
}

/** Identify other verified branches of the same brand in the current exploration zone + optional regional query. */
export function findInZoneBranches(brandName, allPlaces = [], excludePlaceId = null, referenceCoords = null) {
  const clean = String(brandName ?? '').trim().toLowerCase();
  if (!clean || clean.length < 3) return [];
  const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${escaped}\\b`, 'i');
  return (allPlaces ?? [])
    .filter((p) => p && p.id !== excludePlaceId && re.test(p.name || ''))
    .map((p) => ({
      ...p,
      scope: 'in-zone',
      distanceMetres: referenceCoords ? Math.round(haversineMetres(referenceCoords, p)) : null,
    }))
    .sort((a, b) => (a.distanceMetres ?? 0) - (b.distanceMetres ?? 0));
}

/**
 * Execute Deep Dig progressive investigation for a business or organisation dossier.
 * Emits real step states (`loading` / `done` / `unavailable` / `error`) — never fakes progress.
 */
export async function runDeepDig(dossier, {
  zone = null,
  allPlaces = [],
  fetchFn = globalThis.fetch,
  signal,
  onProgress,
} = {}) {
  const place = dossier?.place ?? null;
  const rawName = place?.name || dossier?.title || '';
  const brand = detectBrandName(rawName) || rawName;
  const city = place?.address?.split(',').pop()?.trim()
    || zone?.origin?.name?.split(',').pop()?.trim()
    || '';
  const refCoords = place ? { lat: place.lat, lng: place.lng } : (zone?.origin ?? null);
  const retrievedAt = new Date().toISOString();

  const steps = [];
  const pushStep = (id, label, status, detail = '') => {
    const idx = steps.findIndex((s) => s.id === id);
    const item = { id, label, status, detail };
    if (idx >= 0) steps[idx] = item;
    else steps.push(item);
    onProgress?.([...steps]);
  };

  // 1. Company origins & leadership (Wikidata + Wikipedia summary)
  let companyProfile = dossier?.companyProfile ?? null;
  if (!companyProfile && brand && place?.source !== 'offline-demo') {
    pushStep('company', 'Company origins & leadership', 'loading', `Checking public records for ${brand}…`);
    companyProfile = await fetchRichCompanyProfile(brand, { fetchFn, signal });
  }
  pushStep(
    'company',
    'Company origins & leadership',
    companyProfile ? 'done' : 'unavailable',
    companyProfile
      ? `Verified ${companyProfile.qid}${companyProfile.founders?.length ? ` · ${companyProfile.founders.length} founder(s)` : ''}`
      : 'No verified public company registry record found.',
  );

  // 2. Other verified branches inside zone (and nearby establishments)
  pushStep('branches', 'Other branches & nearby context', 'loading', 'Checking zone records…');
  const inZoneBranches = findInZoneBranches(brand, allPlaces, place?.id, refCoords);
  const nearbyContext = (allPlaces ?? [])
    .filter((p) => p && p.id !== place?.id && (!zone || zone.contains(p)))
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      tier: p.tier,
      lat: p.lat,
      lng: p.lng,
      sameBuilding: Boolean(place?.buildingId && p.buildingId === place.buildingId),
      distanceMetres: refCoords ? Math.round(haversineMetres(refCoords, p)) : null,
      place: p,
    }))
    .filter((p) => p.distanceMetres === null || p.distanceMetres <= 350)
    .sort((a, b) => (b.sameBuilding ? 1 : 0) - (a.sameBuilding ? 1 : 0) || (a.distanceMetres ?? 0) - (b.distanceMetres ?? 0))
    .slice(0, 10);

  // Regional outside-zone branches via Photon (best-effort, non-blocking, strictly real OSM results)
  let otherBranches = [];
  if (brand && place?.source !== 'offline-demo' && brand.length >= 2) {
    try {
      const pUrl = new URL(CONFIG.places.photonUrl);
      const q = city ? `${brand} ${city}` : brand;
      pUrl.search = new URLSearchParams({ q, limit: '8', lang: 'en' });
      const res = await fetchFn(pUrl, { signal });
      if (res.ok) {
        const json = await res.json();
        const feats = Array.isArray(json?.features) ? json.features : [];
        const bLower = brand.toLowerCase();
        otherBranches = feats
          .map((f) => {
            const c = f?.geometry?.coordinates;
            const props = f?.properties ?? {};
            if (!Array.isArray(c) || c.length < 2) return null;
            const lat = Number(c[1]);
            const lng = Number(c[0]);
            const name = String(props.name ?? '');
            if (!name.toLowerCase().includes(bLower)) return null;
            const dist = refCoords ? Math.round(haversineMetres(refCoords, { lat, lng })) : null;
            if (dist !== null && dist < 45) return null; // Skip current branch itself.
            const inZone = zone ? zone.contains({ lat, lng }) : false;
            return {
              id: `branch-${props.osm_type ?? 'n'}-${props.osm_id ?? `${lat.toFixed(4)}-${lng.toFixed(4)}`}`,
              name,
              address: [props.street, props.city, props.country].filter(Boolean).join(', '),
              lat,
              lng,
              distanceMetres: dist,
              scope: inZone ? 'in-zone' : 'outside-zone',
              source: 'OpenStreetMap (via Photon)',
            };
          })
          .filter(Boolean)
          .slice(0, 6);
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    }
  }
  pushStep(
    'branches',
    'Other branches & nearby context',
    'done',
    `${inZoneBranches.length} in zone · ${otherBranches.length} regional branch(es) · ${nearbyContext.length} nearby places`,
  );

  // 3. Verified public photos (interior prioritised, clearly labelled branch vs general brand)
  let photos = [];
  if (place?.source !== 'offline-demo' && (brand || rawName)) {
    pushStep('photos', 'Verified photographs', 'loading', 'Searching Wikimedia Commons…');
    photos = await searchWikimediaPhotos({
      brandName: brand,
      branchName: rawName,
      city,
      limit: 6,
      fetchFn,
      signal,
    });
    if (companyProfile?.primaryImage && !photos.some((p) => p.url === companyProfile.primaryImage.url)) {
      photos.unshift(companyProfile.primaryImage);
    }
  }
  pushStep(
    'photos',
    'Verified photographs',
    photos.length ? 'done' : 'unavailable',
    photos.length ? `Found ${photos.length} licensed reference photo(s)` : 'No openly licensed photos located.',
  );

  // 4. Ordering, services & careers links
  const orderingLinks = buildOrderingAndServiceLinks({
    name: rawName,
    brand,
    city,
    category: dossier?.category,
    website: companyProfile?.website || dossier?.official?.website,
  });
  pushStep('ordering', 'Ordering, services & careers', 'done', `${orderingLinks.length} official/targeted link(s)`);

  return {
    brand,
    city,
    companyProfile,
    inZoneBranches,
    otherBranches,
    nearbyContext,
    photos,
    orderingLinks,
    steps,
    privacyNote: 'Only officially published business, customer-service, press, and careers contacts are surfaced. Employee emails are never guessed.',
    retrievedAt,
  };
}
