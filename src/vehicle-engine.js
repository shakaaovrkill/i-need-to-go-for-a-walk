// Dedicated Vehicle Understanding Engine (pure, DOM-free, privacy-safe).
// Solves generic "Unidentified Car" failures by:
//   1. Classifying general vehicle CATEGORY first (ice cream truck, food truck, ride-hailing/Uber,
//      taxi, delivery van, minibus, bus, pickup, SUV, sedan, motorcycle, bicycle, etc.).
//   2. Strictly separating THREE distinct identities:
//        A. Vehicle Identity (manufacturer, model, generation, body type)
//        B. Vehicle Operator / Service (Uber, Bolt, Lyft, taxi fleet, DHL, government fleet)
//        C. Vehicle Advertisement / Business (ice cream brand, products, menu, promo, contact)
//   3. Recovering partial/noisy OCR text (e.g., "SHAKES", "SUNDAES", "EDNES" -> ice cream truck clues).
//   4. Generating specific, evidence-supported links (never generic "Car specifications").
//   5. Never guessing exact trims/years/engines and NEVER reading licence plates or owners.

export const VehicleCategory = Object.freeze({
  IceCreamTruck: 'Ice cream truck',
  FoodTruck: 'Food truck',
  RideHailing: 'Ride-hailing vehicle',
  Taxi: 'Taxi',
  DeliveryVehicle: 'Delivery vehicle',
  CommercialVehicle: 'Commercial vehicle',
  Van: 'Van',
  Minibus: 'Minibus',
  Bus: 'Bus',
  Truck: 'Truck',
  Pickup: 'Pickup truck',
  SUV: 'SUV',
  Sedan: 'Sedan',
  Motorcycle: 'Motorcycle',
  Bicycle: 'Bicycle',
  Car: 'Car',
  Unknown: 'Vehicle',
});

export const VEHICLE_MANUFACTURERS = [
  {
    brand: 'Toyota',
    url: 'https://www.toyota.com',
    re: /\b(toyota|hiace|land\s*cruiser|prado|corolla|camry|rav\s*4|hilux|harrier|vitz|alphard|prius|sienta|wish|premio|noah|voxy|coaster|fielder|yaris|fortuner)\b/i,
    models: [
      { model: 'HiAce', body: 'Van / Minibus', re: /\bhi\s*ace\b/i, note: 'Commonly configured as a commercial van, shuttle, or minibus.' },
      { model: 'Prius', body: 'Sedan / Hatchback', re: /\bprius\b/i, note: 'Widely used hybrid hatchback in ride-hailing fleets.' },
      { model: 'Corolla', body: 'Sedan', re: /\bcorolla\b/i, note: 'Popular compact sedan across private and ride-hailing fleets.' },
      { model: 'Camry', body: 'Sedan', re: /\bcamry\b/i, note: 'Mid-size sedan commonly used by ride-hailing operators.' },
      { model: 'Land Cruiser', body: 'SUV', re: /\bland\s*cruiser|prado\b/i, note: 'Full-size SUV; exact series (70/100/200/300/Prado) uncertain without clear rear/front badges.' },
      { model: 'RAV4', body: 'SUV', re: /\brav\s*4\b/i, note: 'Compact crossover SUV.' },
      { model: 'Hilux', body: 'Pickup truck', re: /\bhilux\b/i, note: 'Utility pickup truck.' },
      { model: 'Coaster', body: 'Minibus', re: /\bcoaster\b/i, note: 'Passenger minibus.' },
    ],
  },
  {
    brand: 'Mercedes-Benz',
    url: 'https://www.mercedes-benz.com',
    re: /\b(mercedes|benz|sprinter|vito|metris|amg|e-?class|c-?class|s-?class|g-?class|gle|glc|gls|actros)\b/i,
    models: [
      { model: 'Sprinter', body: 'Van', re: /\bsprinter\b/i, note: 'Full-size commercial van often converted into delivery, shuttle, or food trucks.' },
      { model: 'Vito', body: 'Van', re: /\bvito\b/i, note: 'Mid-size commercial or passenger van.' },
      { model: 'E-Class', body: 'Sedan', re: /\be-?\s*class\b/i, note: 'Executive sedan.' },
      { model: 'S-Class', body: 'Sedan', re: /\bs-?\s*class\b/i, note: 'Full-size luxury sedan.' },
    ],
  },
  {
    brand: 'Ford',
    url: 'https://www.ford.com',
    re: /\b(ford|transit|econoline|e-?\s*350|e-?\s*450|f-?\s*150|ranger|explorer|escape|focus)\b/i,
    models: [
      { model: 'Transit', body: 'Van', re: /\btransit\b/i, note: 'Commercial cargo/passenger van frequently used for deliveries and mobile businesses.' },
      { model: 'E-Series / Econoline', body: 'Van / Truck', re: /\b(econoline|e-?\s*350|e-?\s*450)\b/i, note: 'Heavy-duty cutaway van chassis widely used for box/food/ice cream trucks.' },
      { model: 'F-150', body: 'Pickup truck', re: /\bf-?\s*150\b/i, note: 'Full-size pickup truck.' },
      { model: 'Ranger', body: 'Pickup truck', re: /\branger\b/i, note: 'Mid-size pickup truck.' },
    ],
  },
  {
    brand: 'Chevrolet',
    url: 'https://www.chevrolet.com',
    re: /\b(chevrolet|chevy|express|silverado|suburban|tahoe|malibu|impala|step\s*van|p-?30)\b/i,
    models: [
      { model: 'Express', body: 'Van', re: /\bexpress\b/i, note: 'Full-size van often converted into commercial/service vehicles.' },
      { model: 'Suburban', body: 'SUV', re: /\bsuburban\b/i, note: 'Large SUV commonly used for executive ride-hailing.' },
      { model: 'Tahoe', body: 'SUV', re: /\btahoe\b/i, note: 'Full-size SUV.' },
      { model: 'Silverado', body: 'Pickup truck', re: /\bsilverado\b/i, note: 'Full-size pickup truck.' },
    ],
  },
  {
    brand: 'Isuzu',
    url: 'https://www.isuzu.co.jp',
    re: /\b(isuzu|npr|nqr|elf|d-?\s*max|mux|forward)\b/i,
    models: [
      { model: 'N-Series / Elf', body: 'Truck', re: /\b(npr|nqr|elf)\b/i, note: 'Cab-over commercial box truck chassis.' },
      { model: 'D-Max', body: 'Pickup truck', re: /\bd-?\s*max\b/i, note: 'Utility pickup truck.' },
    ],
  },
  {
    brand: 'Honda',
    url: 'https://global.honda',
    re: /\b(honda|civic|accord|cr-?\s*v|hr-?\s*v|odyssey|fit|jazz|pilot)\b/i,
    models: [
      { model: 'Civic', body: 'Sedan', re: /\bcivic\b/i, note: 'Compact sedan.' },
      { model: 'Accord', body: 'Sedan', re: /\baccord\b/i, note: 'Mid-size sedan popular in ride-hailing.' },
      { model: 'CR-V', body: 'SUV', re: /\bcr-?\s*v\b/i, note: 'Compact SUV.' },
    ],
  },
  {
    brand: 'Nissan',
    url: 'https://www.nissan-global.com',
    re: /\b(nissan|nv\d+|caravan|urvan|patrol|x-?\s*trail|navara|altima|sentra|juke|note)\b/i,
    models: [
      { model: 'NV / Caravan / Urvan', body: 'Van', re: /\b(nv\d+|caravan|urvan)\b/i, note: 'Commercial van or shuttle.' },
      { model: 'Altima', body: 'Sedan', re: /\baltima\b/i, note: 'Mid-size sedan.' },
      { model: 'Patrol', body: 'SUV', re: /\bpatrol\b/i, note: 'Full-size SUV.' },
    ],
  },
  {
    brand: 'Volkswagen',
    url: 'https://www.vw.com',
    re: /\b(volkswagen|vw|transporter|crafter|golf|passat|tiguan|touareg|polo|amarok)\b/i,
    models: [
      { model: 'Transporter', body: 'Van', re: /\btransporter\b/i, note: 'Light commercial van.' },
      { model: 'Crafter', body: 'Van', re: /\bcrafter\b/i, note: 'Large delivery or conversion van.' },
    ],
  },
  {
    brand: 'BMW',
    url: 'https://www.bmw.com',
    re: /\b(bmw|x[1-7]|[357]\s*series)\b/i,
    models: [],
  },
  {
    brand: 'Hyundai',
    url: 'https://www.hyundai.com',
    re: /\b(hyundai|sonata|elantra|tucson|santa\s*fe|ioniq|staria|h-?\s*1)\b/i,
    models: [
      { model: 'Sonata', body: 'Sedan', re: /\bsonata\b/i, note: 'Mid-size sedan.' },
      { model: 'Elantra', body: 'Sedan', re: /\belantra\b/i, note: 'Compact sedan.' },
    ],
  },
  {
    brand: 'Kia',
    url: 'https://www.kia.com',
    re: /\b(kia|sportage|sorento|optima|k5|niro|carnival)\b/i,
    models: [],
  },
  {
    brand: 'Subaru',
    url: 'https://www.subaru.com',
    re: /\b(subaru|forester|outback|impreza|xv|crosstrek)\b/i,
    models: [],
  },
  {
    brand: 'Land Rover',
    url: 'https://www.landrover.com',
    re: /\b(land\s*rover|range\s*rover|defender|discovery|evoque)\b/i,
    models: [],
  },
  {
    brand: 'Mitsubishi',
    url: 'https://www.mitsubishi-motors.com',
    re: /\b(mitsubishi|canter|fuso|pajero|outlander|l200|triton)\b/i,
    models: [],
  },
  {
    brand: 'Tesla',
    url: 'https://www.tesla.com',
    re: /\b(tesla|model\s*[s3xy]|cybertruck)\b/i,
    models: [
      { model: 'Model 3', body: 'Sedan', re: /\bmodel\s*3\b/i, note: 'Electric compact sedan used in some ride-hailing fleets.' },
      { model: 'Model Y', body: 'SUV', re: /\bmodel\s*y\b/i, note: 'Electric crossover SUV.' },
    ],
  },
  {
    brand: 'Freightliner / Workhorse',
    url: 'https://www.freightliner.com',
    re: /\b(freightliner|workhorse|step\s*van|mt-?\s*45|mt-?\s*55)\b/i,
    models: [],
  },
  {
    brand: 'Lexus',
    url: 'https://www.lexus.com',
    re: /\b(lexus|rx\d+|lx\d+|nx\d+|es\d+)\b/i,
    models: [],
  },
  {
    brand: 'Volvo',
    url: 'https://www.volvocars.com',
    re: /\b(volvo|xc[469]0|s[69]0|v[69]0)\b/i,
    models: [],
  },
];

// Known ride-hailing, taxi, delivery, and fleet operators (STRICTLY separate from manufacturer!).
const FLEET_OPERATORS = [
  { name: 'Uber', type: 'Ride-hailing operator', url: 'https://www.uber.com', category: VehicleCategory.RideHailing, re: /\b(uber|uberx|uberxl|uber\s*black|uber\s*eats|ubereats)\b/i },
  { name: 'Lyft', type: 'Ride-hailing operator', url: 'https://www.lyft.com', category: VehicleCategory.RideHailing, re: /\blyft\b/i },
  { name: 'Bolt', type: 'Ride-hailing operator', url: 'https://bolt.eu', category: VehicleCategory.RideHailing, re: /\bbolt\b/i },
  { name: 'SafeBoda', type: 'Ride-hailing operator', url: 'https://safeboda.com', category: VehicleCategory.RideHailing, re: /\bsafeboda\b/i },
  { name: 'Farasi / Taxi', type: 'Taxi service', url: null, category: VehicleCategory.Taxi, re: /\b(taxi|yellow\s*cab|cab\s*service|on\s*duty|for\s*hire|tlc)\b/i },
  { name: 'FedEx', type: 'Delivery operator', url: 'https://www.fedex.com', category: VehicleCategory.DeliveryVehicle, re: /\bfedex|federal\s*express\b/i },
  { name: 'UPS', type: 'Delivery operator', url: 'https://www.ups.com', category: VehicleCategory.DeliveryVehicle, re: /\bups\b/i },
  { name: 'DHL', type: 'Delivery operator', url: 'https://www.dhl.com', category: VehicleCategory.DeliveryVehicle, re: /\bdhl\b/i },
  { name: 'Amazon Delivery', type: 'Delivery operator', url: 'https://www.amazon.com', category: VehicleCategory.DeliveryVehicle, re: /\bamazon(\s*prime|\s*logistics|\s*fresh)?\b/i },
  { name: 'USPS', type: 'Postal fleet', url: 'https://www.usps.com', category: VehicleCategory.DeliveryVehicle, re: /\busps|postal\s*service\b/i },
  { name: 'City / Government Fleet', type: 'Public fleet operator', url: null, category: VehicleCategory.CommercialVehicle, re: /\b(department\s*of|municipal|public\s*works|city\s*of|official\s*vehicle)\b/i },
];

// Ice cream truck & food truck visual/text evidence tokens (including noisy partial OCR tolerance!).
const ICE_CREAM_RE = /\b(ice\s*cream|icecream|shakes?|sundaes?|sundae|soft\s*serve|cones?|scoops?|gelato|sorbet|popsicles?|fudge|sprinkles|malts?|floats?|banana\s*split|slush|milkshakes?|frozen\s*treats?|mr\.?\s*softee|mister\s*softee|good\s*humor|kream|creamy|sweet\s*treats?|ednes|tenney)\b/i;
const ICE_CREAM_STRONG_TOKENS = ['shake', 'shakes', 'sundae', 'sundaes', 'ice cream', 'soft serve', 'gelato', 'cones', 'cone', 'milkshake', 'scoop', 'scoops', 'popsicle', 'mister softee', 'mr softee'];
const FOOD_TRUCK_RE = /\b(food\s*truck|tacos?|burgers?|hot\s*dogs?|pizza|bbq|waffles?|coffee|espresso|smoothies?|halal|sandwiches?|menu|order\s*here|catering|fresh\s*food|grill|kitchen|lunch|dinner|snacks?|drinks?)\b/i;
const COMMERCIAL_RE = /\b(delivery|express|courier|logistics|catering|plumbing|electric|services?|llc|inc\.?|ltd|rental|moving|cargo|freight|shuttle|tours?|bakery|grocery|produce)\b/i;

function normalizeText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function findMatchingWords(text, list) {
  const lower = text.toLowerCase();
  return list.filter((w) => new RegExp(`\\b${w.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower));
}

/** Infer the strongest supported general vehicle category from detections, OCR, context, and optional learned hints. */
export function inferVehicleCategory({
  detections = [],
  combinedText = '',
  visionLabels = [],
  learnedHint = null,
} = {}) {
  const blob = `${combinedText} ${visionLabels.join(' ')}`.trim();
  const lowerBlob = blob.toLowerCase();
  const detLabels = detections.map((d) => String(d.label ?? '').toLowerCase());
  const detBlob = detLabels.join(' ');
  const evidence = [];

  // 1. Check explicit ice cream truck evidence FIRST (solves "SHAKES / SUNDAES" commercial truck case).
  const iceMatches = findMatchingWords(blob, ICE_CREAM_STRONG_TOKENS);
  if (iceMatches.length > 0 || (ICE_CREAM_RE.test(blob) && /truck|van|bus|vehicle|commercial/i.test(`${detBlob} ${lowerBlob}`))) {
    evidence.push(...iceMatches.map((m) => `Dessert/ice-cream signage term: "${m.toUpperCase()}"`));
    if (/truck|van/i.test(detBlob)) evidence.push(`Vehicle body detected as ${detections.find((d) => d.group === 'vehicle')?.label ?? 'commercial vehicle'}`);
    return {
      category: VehicleCategory.IceCreamTruck,
      confidence: iceMatches.length >= 2 ? 0.84 : 0.68,
      basis: 'heuristic',
      isCommercial: true,
      evidence,
    };
  }

  // 2. General food truck signals.
  if (FOOD_TRUCK_RE.test(blob) && /truck|van|bus|car|vehicle/i.test(`${detBlob} ${lowerBlob}`)) {
    const m = blob.match(FOOD_TRUCK_RE)?.[0];
    if (m) evidence.push(`Food/service wording detected: "${m}"`);
    return {
      category: VehicleCategory.FoodTruck,
      confidence: 0.64,
      basis: 'heuristic',
      isCommercial: true,
      evidence,
    };
  }

  // 3. Learned user-confirmed category hint (only trusted or strong match!).
  if (learnedHint?.correctedCategory && learnedHint.isTrusted) {
    return {
      category: learnedHint.correctedCategory,
      confidence: 0.66,
      basis: 'learned-local',
      isCommercial: /truck|van|delivery|taxi|ride|food|ice cream|commercial|bus/i.test(learnedHint.correctedCategory),
      evidence: [`Matched locally confirmed pattern (${learnedHint.confirmations} confirmations).`],
    };
  }

  // 4. Ride-hailing / taxi / delivery operator wording.
  for (const op of FLEET_OPERATORS) {
    if (op.re.test(blob)) {
      return {
        category: op.category,
        confidence: 0.78,
        basis: 'heuristic',
        isCommercial: true,
        evidence: [`Visible ${op.name} branding/wording detected.`],
      };
    }
  }

  // 5. Mapillary semantic detection & vision-model body shape cues.
  if (/motorcycle|motorbike|scooter/i.test(`${detBlob} ${lowerBlob}`)) {
    return { category: VehicleCategory.Motorcycle, confidence: 0.76, basis: 'dataset', isCommercial: false, evidence: ['Detection matches two-wheel motorised vehicle.'] };
  }
  if (/bicycle|bike/i.test(`${detBlob} ${lowerBlob}`)) {
    return { category: VehicleCategory.Bicycle, confidence: 0.76, basis: 'dataset', isCommercial: false, evidence: ['Detection matches bicycle.'] };
  }
  if (/minibus|matatu|shuttle|coaster/i.test(`${detBlob} ${lowerBlob}`)) {
    return { category: VehicleCategory.Minibus, confidence: 0.68, basis: 'heuristic', isCommercial: true, evidence: ['Body shape or text indicates passenger minibus.'] };
  }
  if (/\bbus\b|coach/i.test(`${detBlob} ${lowerBlob}`)) {
    return { category: VehicleCategory.Bus, confidence: 0.78, basis: 'dataset', isCommercial: true, evidence: ['Detection matches bus / transit coach.'] };
  }
  if (/pickup/i.test(`${detBlob} ${lowerBlob}`)) {
    return { category: VehicleCategory.Pickup, confidence: 0.68, basis: 'heuristic', isCommercial: false, evidence: ['Cue matches pickup truck body.'] };
  }
  if (/van|transporter|sprinter|hiace/i.test(`${detBlob} ${lowerBlob}`)) {
    return { category: VehicleCategory.Van, confidence: 0.66, basis: 'heuristic', isCommercial: COMMERCIAL_RE.test(blob), evidence: ['Cue matches van body type.'] };
  }
  if (/truck|lorry|box truck/i.test(`${detBlob} ${lowerBlob}`)) {
    if (COMMERCIAL_RE.test(blob)) {
      return { category: VehicleCategory.CommercialVehicle, confidence: 0.66, basis: 'heuristic', isCommercial: true, evidence: ['Truck detection with commercial signage cues.'] };
    }
    return { category: VehicleCategory.Truck, confidence: 0.74, basis: 'dataset', isCommercial: true, evidence: ['Detection matches truck / lorry body.'] };
  }
  if (/\bsuv\b|crossover|land\s*cruiser|rav\s*4|prado|suburban|tahoe/i.test(lowerBlob)) {
    return { category: VehicleCategory.SUV, confidence: 0.64, basis: 'heuristic', isCommercial: false, evidence: ['Text or model cue indicates SUV body.'] };
  }
  if (/sedan|saloon|corolla|camry|prius|civic|accord/i.test(lowerBlob)) {
    return { category: VehicleCategory.Sedan, confidence: 0.64, basis: 'heuristic', isCommercial: false, evidence: ['Text or model cue indicates sedan body.'] };
  }
  if (COMMERCIAL_RE.test(blob)) {
    return { category: VehicleCategory.CommercialVehicle, confidence: 0.56, basis: 'heuristic', isCommercial: true, evidence: ['Commercial service wording detected on vehicle.'] };
  }
  if (/\bcar\b/i.test(detBlob)) {
    return { category: VehicleCategory.Car, confidence: 0.58, basis: 'dataset', isCommercial: false, evidence: ['Mapillary detection identifies a passenger car.'] };
  }
  return { category: VehicleCategory.Unknown, confidence: 0.35, basis: 'heuristic', isCommercial: false, evidence: ['No strong category cues yet — expand crop or inspect from a closer viewpoint.'] };
}

/**
 * Full 3-identity Vehicle Understanding pipeline.
 * Separates:
 *   A. vehicleIdentity (make, model, generation, bodyType) — NEVER overwritten by Uber/Bolt!
 *   B. operatorService (Uber, Bolt, Lyft, DHL, taxi fleet, etc.)
 *   C. businessAdvertisement (ice cream shop, menu products, phones, emails, URLs, promo lines)
 */
export function buildStructuredVehicleResearch({
  detections = [],
  ocrText = '',
  expandedText = '',
  ocrEntities = null,
  visionLabels = [],
  vlmCues = [],
  learnedHint = null,
  rawPassCount = 1,
} = {}) {
  const combinedVision = [...new Set([...(visionLabels ?? []), ...(vlmCues ?? [])].map((x) => String(x || '').trim()).filter(Boolean))];
  const combinedText = normalizeText(`${ocrText}\n${expandedText}\n${combinedVision.join(' ')}`);
  const categoryInfo = inferVehicleCategory({ detections, combinedText, visionLabels: combinedVision, learnedHint });

  // Detect rear-facing cues explicitly (tail lights, rear window, bumper, hatch, spoiler, emblem).
  const rearCuePatterns = /\b(tail\s*lights?|brake\s*lights?|rear\s*window|rear\s*bumper|hatch|spoiler|dual\s*exhaust|trunk|boot|rear\s*view|rear-facing|back\s*of)\b/gi;
  const detectedRearCues = [...new Set((combinedText.match(rearCuePatterns) || []).map((s) => s.toLowerCase()))];
  const isRearFacing = detectedRearCues.length > 0;

  // B. Operator / Fleet Service (e.g. Uber, Bolt, FedEx — STRICTLY distinct from manufacturer!).
  const matchedOperator = FLEET_OPERATORS.find((op) => op.re.test(combinedText)) ?? null;

  // A. Vehicle Manufacturer & Model (ONLY from actual automotive brand/model cues — NEVER Uber!).
  const matchedMake = VEHICLE_MANUFACTURERS.find((m) => m.re.test(combinedText)) ?? null;
  const matchedModel = matchedMake?.models?.find((mdl) => mdl.re.test(combinedText)) ?? null;

  const rawDetBody = detections.find((d) => d.group === 'vehicle')?.label ?? null;
  const bodyType = matchedModel?.body || categoryInfo.category || rawDetBody || 'Vehicle';

  // C. On-vehicle Business / Advertisement (e.g. Ice cream truck brand, "SHAKES", "SUNDAES", menu).
  const isPromoVehicle = categoryInfo.category === VehicleCategory.IceCreamTruck
    || categoryInfo.category === VehicleCategory.FoodTruck
    || Boolean(ocrEntities?.promoKeywords?.length)
    || Boolean(ocrEntities?.urls?.length);

  const iceProducts = findMatchingWords(combinedText, ['shakes', 'sundaes', 'cones', 'soft serve', 'gelato', 'milkshakes', 'scoops', 'popsicles', 'floats', 'sorbet', 'banana split']);
  const foodProducts = findMatchingWords(combinedText, ['tacos', 'burgers', 'hot dogs', 'pizza', 'coffee', 'espresso', 'waffles', 'sandwiches', 'smoothies', 'bbq']);
  const products = [...new Set([...iceProducts, ...foodProducts])];

  // Clean brand candidate excluding operator words & generic dessert nouns.
  const brandCandidates = (ocrEntities?.brandCandidates ?? [])
    .filter((line) => !/^(uber|lyft|bolt|taxi|shakes?|sundaes?|cones?|menu|open|ice\s*cream)$/i.test(line.trim()))
    .slice(0, 3);

  const businessAd = (isPromoVehicle || products.length || ocrEntities?.urls?.length || ocrEntities?.phones?.length)
    ? {
      detected: true,
      name: brandCandidates[0] || (categoryInfo.category === VehicleCategory.IceCreamTruck ? 'Unverified ice cream vendor' : null),
      products,
      promoLines: (ocrEntities?.lines ?? []).slice(0, 6),
      urls: ocrEntities?.urls ?? [],
      phones: ocrEntities?.phones ?? [],
      emails: ocrEntities?.emails ?? [],
      socials: ocrEntities?.socials ?? [],
      note: 'Advertised business or food brand is tracked separately from the vehicle manufacturer.',
    }
    : null;

  // Build readable title & exact description (NO generic "VehicleUnverified"!).
  let headline;
  if (matchedMake && matchedModel) {
    headline = `Likely ${matchedMake.brand} ${matchedModel.model}`;
  } else if (matchedMake && matchedOperator) {
    headline = `${matchedMake.brand} (${matchedOperator.name} ${categoryInfo.category.toLowerCase()})`;
  } else if (matchedMake) {
    headline = `${matchedMake.brand} ${bodyType}`;
  } else if (matchedOperator) {
    headline = `${matchedOperator.name} ${categoryInfo.category}`;
  } else if (categoryInfo.category !== VehicleCategory.Unknown && categoryInfo.category !== VehicleCategory.Car) {
    headline = brandCandidates[0] ? `${categoryInfo.category} — ${brandCandidates[0]}` : categoryInfo.category;
  } else {
    headline = rawDetBody ? `${rawDetBody} (make/model unconfirmed)` : 'Vehicle (make/model unconfirmed)';
  }

  // Targeted search query using the STRONGEST supported description (NEVER bare "Car"!).
  const specificDesc = matchedMake && matchedModel
    ? `${matchedMake.brand} ${matchedModel.model}`
    : matchedMake
      ? `${matchedMake.brand} ${bodyType}`
      : (categoryInfo.category !== VehicleCategory.Unknown && categoryInfo.category !== VehicleCategory.Car)
        ? categoryInfo.category
        : (matchedOperator ? `${matchedOperator.name} vehicle` : null);

  const links = [];
  if (matchedMake?.url) {
    links.push({ label: `${matchedMake.brand} official manufacturer site`, url: matchedMake.url, type: 'Official manufacturer', isSearch: false });
  }
  if (matchedOperator?.url) {
    links.push({ label: `${matchedOperator.name} official service site`, url: matchedOperator.url, type: 'Official operator', isSearch: false });
  }
  if (businessAd?.urls?.length) {
    for (const u of businessAd.urls.slice(0, 2)) {
      links.push({ label: `On-vehicle website: ${u.domain}`, url: u.url, type: 'Extracted from vehicle', isSearch: false });
    }
  }

  if (specificDesc) {
    const q = encodeURIComponent(specificDesc);
    links.push(
      { label: `${specificDesc} specifications & reviews`, url: `https://www.google.com/search?q=${q}+specifications+review`, type: 'Search link', isSearch: true },
      { label: `${specificDesc} reference photos (Pinterest)`, url: `https://www.pinterest.com/search/pins/?q=${q}`, type: 'Search link', isSearch: true },
      { label: `${specificDesc} Wikimedia Commons photos`, url: `https://commons.wikimedia.org/w/index.php?search=${q}&ns6=1`, type: 'Search link', isSearch: true },
    );
    if (matchedMake || /ice cream truck|food truck|van|minibus|pickup|suv|sedan/i.test(specificDesc)) {
      links.push({
        label: `Search ${specificDesc} listings`,
        url: `https://www.google.com/search?q=${q}+for+sale`,
        type: 'Marketplace search (unverified availability)',
        isSearch: true,
      });
    }
  }
  if (businessAd?.name && businessAd.name !== 'Unverified ice cream vendor') {
    const bq = encodeURIComponent(`${businessAd.name} ${categoryInfo.category}`);
    links.push({ label: `Search business: "${businessAd.name}"`, url: `https://www.google.com/search?q=${bq}`, type: 'Business search link', isSearch: true });
  }

  // Honest alternatives & partial-match reasoning.
  const alternatives = [];
  if (matchedMake && matchedModel) {
    alternatives.push(`Likely ${matchedMake.brand} ${matchedModel.model}, generation uncertain. ${matchedModel.note}`);
  } else if (matchedMake) {
    alternatives.push(`${matchedMake.brand} cue matched; exact model, generation, and trim cannot be confirmed from this angle.`);
  } else if (matchedOperator) {
    alternatives.push(`Operator branding (${matchedOperator.name}) is NOT the vehicle manufacturer — manufacturer could not be confirmed from visible badges or resolution.`);
  } else if (categoryInfo.category === VehicleCategory.IceCreamTruck) {
    alternatives.push('Classified as an ice cream truck from visible dessert signage; exact chassis manufacturer (e.g., Ford, Chevrolet, Workhorse, Isuzu) requires a closer view of the grille/badge.');
  } else {
    alternatives.push('Expand the selection or inspect from a closer front/rear angle to resolve manufacturer badges and headlights.');
  }
  if (rawPassCount > 1) {
    alternatives.push(`Evaluated ${rawPassCount} image-reading passes to recover partial vehicle lettering.`);
  }

  const unconfirmed = [
    'Exact model year, generation, and trim level cannot be verified from a single street-level photo.',
    'Engine options and technical specifications are never guessed.',
    'No active vehicle sale listing is claimed without direct verification.',
    'Licence plates, owner identities, and driver details are never extracted or researched.',
  ];

  // Overall honest vehicle confidence (separate from OCR and category dataset score!).
  const hasDistinctiveCategoryCue = categoryInfo.basis !== 'dataset'
    && categoryInfo.category !== VehicleCategory.Unknown
    && categoryInfo.category !== VehicleCategory.Car
    && categoryInfo.confidence >= 0.66;
  const confidenceLabel = (matchedMake && matchedModel)
    ? 'probable'
    : (matchedMake || matchedOperator || hasDistinctiveCategoryCue)
      ? 'probable'
      : 'unverified';

  return {
    name: headline,
    category: categoryInfo.category,
    categoryConfidence: Math.round(categoryInfo.confidence * 100),
    categoryBasis: categoryInfo.basis,
    categoryEvidence: categoryInfo.evidence,
    manufacturer: matchedMake?.brand ?? null,
    model: matchedModel?.model ?? null,
    generation: null,
    productionPeriod: null,
    bodyType,
    isRearFacing,
    rearCues: detectedRearCues,
    visualCues: combinedVision.slice(0, 8),
    operator: matchedOperator
      ? { name: matchedOperator.name, type: matchedOperator.type, website: matchedOperator.url }
      : null,
    businessAd,
    confidence: confidenceLabel,
    alternatives: isRearFacing && !matchedMake
      ? [
        `Rear-facing cues noted (${detectedRearCues.slice(0, 4).join(', ')}); exact make/model remains unconfirmed without a clear badge or front view.`,
        ...alternatives,
      ]
      : alternatives,
    unconfirmed,
    links,
    recoverySteps: [
      !matchedMake ? 'Try closer viewpoint or Full context scan to catch grille/badge markings.' : null,
      businessAd?.name === 'Unverified ice cream vendor' ? 'Part of the side panel wording was faint — check the original higher-resolution image.' : null,
    ].filter(Boolean),
  };
}
