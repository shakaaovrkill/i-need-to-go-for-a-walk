// Curated offline demo establishments placed along Demo Avenue (heading north from lat=0, lng=0).
// Clearly marked as offline demo data so the bounded zone, progressive discovery, popups,
// dismissal, and edge-warning flow work without internet access.
import { offsetLngLat } from './geo.js';

const ORIGIN = { lat: 0, lng: 0 };

function demoPlace(id, name, category, east, north, extra = {}) {
  const pos = offsetLngLat(ORIGIN, east, north);
  return {
    id: `demo-${id}`,
    name,
    category,
    tier: extra.tier ?? 'commercial',
    address: extra.address ?? `${Math.max(10, Math.round(north))} Demo Avenue`,
    openingHours: extra.openingHours ?? 'Mo–Su 08:00–21:00',
    phone: extra.phone ?? null,
    email: null,
    website: null,
    cuisine: extra.cuisine ?? null,
    stars: extra.stars ?? null,
    description: `${extra.description ?? ''} (Offline demo listing.)`.trim(),
    lat: pos.lat,
    lng: pos.lng,
    estHeightMetres: extra.height ?? 14,
    hasBuildingFootprint: true,
    buildingId: `demo-bldg-${id}`,
    buildingName: name,
    association: 'building-self',
    infoScore: 6,
    source: 'offline-demo',
    businesses: extra.businesses ?? [],
  };
}

export const DEMO_PLACES = [
  demoPlace('hotel', 'Avenue Grand Hotel', 'Hotel', -11, 24, {
    tier: 'landmark',
    stars: '4',
    height: 22,
    description: 'Corner boutique hotel framing the start of the demo avenue.',
  }),
  demoPlace('cafe', 'Morning Roast Café', 'Café', 10, 42, {
    tier: 'commercial',
    cuisine: 'Coffee',
    height: 11,
    description: 'Window-lit espresso bar on the east pavement.',
  }),
  demoPlace('bookshop', 'Northgate Bookshop', 'Bookshop', -11, 74, {
    tier: 'commercial',
    height: 12,
    description: 'Independent bookshop with travel maps and city guides.',
  }),
  demoPlace('bakery', 'Brass Oven Bakery', 'Bakery', 11, 108, {
    tier: 'commercial',
    cuisine: 'Bakery',
    height: 10,
    description: 'Fresh pastries and sourdough under the striped awning.',
  }),
  demoPlace('civic', 'Demo Civic Hall', 'Public Building', -12, 165, {
    tier: 'institution',
    height: 18,
    description: 'Public civic hall demonstrating red institutional minimap markers.',
  }),
  demoPlace('market', 'Central Arcade Market', 'Shopping Centre', 12, 228, {
    tier: 'landmark',
    height: 18,
    description: 'Indoor arcade gathering small shops and eateries.',
    businesses: [
      { id: 'demo-sub-1', name: 'Arcade Roasters', category: 'Café' },
      { id: 'demo-sub-2', name: 'Corner Florist', category: 'Shop' },
    ],
  }),
  demoPlace('restaurant', 'Lantern Courtyard', 'Restaurant', -11, 310, {
    tier: 'commercial',
    cuisine: 'Contemporary',
    height: 15,
    description: 'Evening dining terrace halfway along the avenue.',
  }),
  demoPlace('theatre', 'Meridian Playhouse', 'Theatre', 13, 415, {
    tier: 'landmark',
    height: 20,
    description: 'Historic stage house near the northern edge of the demo zone.',
  }),
];
