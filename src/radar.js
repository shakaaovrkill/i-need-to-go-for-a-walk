// Upgraded 3-tier interactive minimap (SVG) with:
//   - Red markers: major public & nationally significant institutions (public identity only)
//   - Gold/amber markers: major landmarks, hotels, stadiums, shopping centres, cultural venues
//   - Blue markers: ordinary commercial establishments (restaurants, shops, offices, retail banks)
//   - Category toggle filtering (user can show/hide Public, Landmark, Business tiers)
//   - Density-aware clustering & priority visibility (never hides institutions inside clusters)
//   - Interactive click handlers opening the Research Panel or multi-business selector
//   - Clickable panoramic viewpoints strictly inside the active ExplorationZone
import { toMetres } from './geo.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 176;
const CENTER = SIZE / 2;
const MAX_R = 72;

const TIER_RANK = { institution: 3, landmark: 2, commercial: 1 };

function el(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

/**
 * Pure clustering & zoom-priority helper (unit-tested in Node).
 * Filters by active tiers first so hidden categories never steal cluster counts.
 * Each cluster retains its highest-priority tier ('institution' > 'landmark' > 'commercial').
 */
export function clusterMinimapPlaces(places, projectFn, {
  minGapPx = 10,
  maxItems = 42,
  enabledTiers = null,
} = {}) {
  const filtered = (places ?? []).filter((p) => {
    const tier = p?.tier ?? 'commercial';
    if (!enabledTiers) return true;
    return enabledTiers.has ? enabledTiers.has(tier) : Boolean(enabledTiers[tier]);
  });

  const sorted = [...filtered].sort(
    (a, b) => (TIER_RANK[b.tier] ?? 1) - (TIER_RANK[a.tier] ?? 1) || (b.infoScore ?? 0) - (a.infoScore ?? 0),
  );

  const clusters = [];
  for (const place of sorted) {
    const pt = projectFn(place);
    if (!Number.isFinite(pt?.x) || !Number.isFinite(pt?.y)) continue;

    const existing = clusters.find((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < minGapPx);
    if (existing) {
      existing.places.push(place);
      if ((TIER_RANK[place.tier] ?? 1) > (TIER_RANK[existing.tier] ?? 1)) {
        existing.tier = place.tier;
      }
      continue;
    }

    if (clusters.length < maxItems) {
      clusters.push({
        x: pt.x,
        y: pt.y,
        tier: place.tier ?? 'commercial',
        places: [place],
      });
    }
  }
  return clusters;
}

export class ZoneRadar {
  constructor(container, { onSelectViewpoint, onSelectPlace, onSelectCluster } = {}) {
    this.container = container;
    this.onSelectViewpoint = onSelectViewpoint;
    this.onSelectPlace = onSelectPlace;
    this.onSelectCluster = onSelectCluster;
    this.enabledTiers = new Set(['institution', 'landmark', 'commercial']);
    this.svg = el('svg', {
      viewBox: `0 0 ${SIZE} ${SIZE}`,
      class: 'radar-svg',
      role: 'img',
      'aria-label': 'Exploration zone minimap with colour-coded buildings and selectable viewpoints',
    });
    this.container?.replaceChildren(this.svg);
  }

  toggleTier(tier) {
    if (this.enabledTiers.has(tier)) {
      if (this.enabledTiers.size > 1) this.enabledTiers.delete(tier);
      else this.enabledTiers.add(tier);
    } else {
      this.enabledTiers.add(tier);
    }
    return this.enabledTiers.has(tier);
  }

  isTierEnabled(tier) {
    return this.enabledTiers.has(tier);
  }

  render({
    zone,
    cameraCoords,
    cameraBearing = 0,
    viewpoints = [],
    places = [],
    currentImageId = null,
    discoveryRadius = 75,
  }) {
    if (!this.svg || !zone || !cameraCoords) return;

    const scale = MAX_R / Math.max(100, zone.radiusMetres);
    const project = (coords) => {
      const m = toMetres(zone.origin, coords);
      return {
        x: CENTER + m.x * scale,
        y: CENTER - m.y * scale,
      };
    };

    const camPt = project(cameraCoords);
    const frag = document.createDocumentFragment();

    frag.appendChild(el('circle', { cx: CENTER, cy: CENTER, r: MAX_R, class: 'radar-boundary' }));
    frag.appendChild(el('circle', { cx: CENTER, cy: CENTER, r: MAX_R * 0.5, class: 'radar-ring-mid' }));

    // North orientation tick.
    frag.appendChild(el('line', {
      x1: CENTER, y1: CENTER - MAX_R, x2: CENTER, y2: CENTER - MAX_R + 6,
      class: 'radar-north-tick',
    }));
    const nLabel = el('text', {
      x: CENTER, y: CENTER - MAX_R - 4,
      'text-anchor': 'middle',
      class: 'radar-north',
    });
    nLabel.textContent = 'N';
    frag.appendChild(nLabel);

    // Local discovery proximity ring.
    const discR = Math.min(MAX_R, Math.max(7, discoveryRadius * scale));
    frag.appendChild(el('circle', {
      cx: camPt.x.toFixed(1), cy: camPt.y.toFixed(1), r: discR.toFixed(1),
      class: 'radar-discovery-ring',
    }));

    // Viewing direction cone wedge.
    const coneLen = Math.max(20, Math.min(36, discR * 1.15));
    const halfFov = (34 * Math.PI) / 180;
    const rad = (cameraBearing * Math.PI) / 180;
    const x1 = camPt.x + Math.sin(rad - halfFov) * coneLen;
    const y1 = camPt.y - Math.cos(rad - halfFov) * coneLen;
    const x2 = camPt.x + Math.sin(rad + halfFov) * coneLen;
    const y2 = camPt.y - Math.cos(rad + halfFov) * coneLen;
    frag.appendChild(el('path', {
      d: `M ${camPt.x.toFixed(1)} ${camPt.y.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${coneLen} ${coneLen} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`,
      class: 'radar-cone',
    }));

    // Selectable panoramic viewpoints beneath building markers.
    for (const vp of viewpoints) {
      if (!zone.contains(vp)) continue;
      const pt = project(vp);
      const isCurrent = vp.id === currentImageId;
      const hit = el('circle', {
        cx: pt.x.toFixed(1),
        cy: pt.y.toFixed(1),
        r: isCurrent ? 4.4 : 2.5,
        class: isCurrent ? 'radar-vp current' : 'radar-vp',
      });
      if (!isCurrent) {
        hit.setAttribute('tabindex', '0');
        hit.setAttribute('role', 'button');
        hit.setAttribute('aria-label', vp.isPano ? 'Move to 360° viewpoint' : 'Move to street viewpoint');
        const go = (ev) => {
          ev.stopPropagation();
          this.onSelectViewpoint?.(vp);
        };
        hit.addEventListener('click', go);
        hit.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(ev); }
        });
      }
      frag.appendChild(hit);
    }

    // Clustered 3-tier building / establishment markers respecting category toggles.
    const inZone = places.filter((p) => zone.contains(p));
    const minGap = zone.radiusMetres <= 300 ? 8 : (zone.radiusMetres <= 600 ? 11 : 13);
    const clusters = clusterMinimapPlaces(inZone, project, {
      minGapPx: minGap,
      maxItems: 42,
      enabledTiers: this.enabledTiers,
    });
    this.lastDiagnostics = {
      inZone: inZone.length,
      clustersRendered: clusters.length,
      enabledTiers: [...this.enabledTiers],
    };

    for (const c of clusters) {
      const isMulti = c.places.length > 1;
      const radius = c.tier === 'institution' ? 4.6 : (c.tier === 'landmark' ? 3.8 : 2.9);
      const marker = el('circle', {
        cx: c.x.toFixed(1),
        cy: c.y.toFixed(1),
        r: isMulti ? radius + 1.3 : radius,
        class: `radar-place tier-${c.tier}${isMulti ? ' cluster' : ''}`,
        tabindex: '0',
        role: 'button',
        'aria-label': isMulti
          ? `${c.places.length} establishments here`
          : `${c.places[0].name} (${c.places[0].category})`,
      });
      const activate = (ev) => {
        ev.stopPropagation();
        if (isMulti) this.onSelectCluster?.(c.places);
        else this.onSelectPlace?.(c.places[0]);
      };
      marker.addEventListener('click', activate);
      marker.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); activate(ev); }
      });
      frag.appendChild(marker);

      if (isMulti) {
        const count = el('text', {
          x: c.x.toFixed(1),
          y: (c.y + 2.6).toFixed(1),
          'text-anchor': 'middle',
          class: 'radar-cluster-count',
        });
        count.textContent = String(c.places.length);
        frag.appendChild(count);
      }
    }

    // Current camera anchor ring drawn cleanly on top.
    frag.appendChild(el('circle', {
      cx: camPt.x.toFixed(1), cy: camPt.y.toFixed(1), r: 3.1,
      class: 'radar-cam-dot',
    }));

    this.svg.replaceChildren(frag);
  }
}
