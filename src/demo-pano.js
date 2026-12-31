// Draws a richer procedural 360 street (equirectangular) so the game runs
// smoothly with no token and no external image downloads.
// Pure maths: returns RGBA bytes. Camera looks along +north at 2 m above the road.
const ROAD = 3.5; // road half-width, metres
const CURB = 0.25;
const WALL = 8.4; // buildings stand this far from the centre line
const CAM_H = 2;

function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const PALETTES = [
  [184, 148, 128], // warm sandstone
  [158, 154, 149], // limestone
  [138, 148, 160], // steel-glass slate
  [172, 122, 108], // terracotta brick
  [196, 186, 168], // cream stone
  [118, 126, 138], // dark granite
];

export function renderPano(width, height, cameraNorth) {
  const out = new Uint8ClampedArray(width * height * 4);
  const horizonFog = [208, 224, 240];
  const sunDirAz = 0.65;
  const sunDirPitch = 0.42;

  for (let y = 0; y < height; y += 1) {
    const pitch = (0.5 - (y + 0.5) / height) * Math.PI;
    const tanP = Math.tan(pitch);
    for (let x = 0; x < width; x += 1) {
      const az = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const s = Math.sin(az);
      const c = Math.cos(az);
      const wallDist = Math.abs(s) > 1e-4 ? WALL / Math.abs(s) : Infinity;
      let rgb = null;
      let dist = 0;

      const groundDist = pitch < 0 ? CAM_H / -tanP : Infinity;
      if (groundDist < wallDist) {
        const east = groundDist * s;
        const absE = Math.abs(east);
        const north = cameraNorth + groundDist * c;
        dist = groundDist;

        if (absE < ROAD) {
          // Asphalt grain + subtle lane markings + periodic crosswalks
          const grain = (hash(Math.floor(east * 4) * 37 + Math.floor(north * 4) * 17) - 0.5) * 10;
          const dash = absE < 0.11 && ((north % 6) + 6) % 6 < 2.8;
          const edge = Math.abs(absE - (ROAD - 0.28)) < 0.06;
          const crosswalkPhase = ((north % 48) + 48) % 48;
          const crosswalk = crosswalkPhase < 3.0 && absE < ROAD - 0.35
            && (((east % 0.75) + 0.75) % 0.75) < 0.42;
          if (dash) {
            rgb = [226, 204, 130]; // subtle urban centreline amber
          } else if (edge || crosswalk) {
            rgb = [218, 220, 214];
          } else {
            const wear = Math.exp(-Math.pow((absE - 1.6) / 0.8, 2)) * 8;
            rgb = [66 + grain + wear, 69 + grain + wear, 74 + grain + wear];
          }
        } else if (absE < ROAD + CURB) {
          rgb = [132, 134, 130]; // stone curb edge
        } else {
          // Sidewalk paving slabs
          const jointN = ((north % 1.8) + 1.8) % 1.8 < 0.04;
          const jointE = ((absE % 1.8) + 1.8) % 1.8 < 0.04;
          const slabTone = (hash(Math.floor(north / 1.8) * 19 + Math.floor(east / 1.8) * 41) - 0.5) * 14;
          if (jointN || jointE) {
            rgb = [128, 130, 128];
          } else {
            rgb = [168 + slabTone, 166 + slabTone, 160 + slabTone];
          }
        }
      } else if (wallDist < Infinity) {
        const north = cameraNorth + wallDist * c;
        const z = CAM_H + wallDist * tanP;
        const side = s > 0 ? 1 : 2;
        const block = Math.floor(north / 24);
        const hSeed = hash(block * 7 + side);
        const bHeight = 14 + hSeed * 26;
        const alley = ((north % 24) + 24) % 24 < 2.2;
        dist = wallDist;

        if (!alley && z <= bHeight) {
          const base = PALETTES[Math.floor(hash(block * 13 + side * 31) * PALETTES.length)];
          // Slight sunlit vs shaded side variation
          const shade = side === 1 ? 0.9 : 1.04;
          const u = ((north % 3.2) + 3.2) % 3.2;
          const v = ((z % 3.4) + 3.4) % 3.4;
          const cell = Math.floor(north / 3.2) * 100 + Math.floor(z / 3.4) + side * 9999;

          // Cornice bands
          if (z > bHeight - 0.55 || (z > 3.6 && z < 4.05)) {
            rgb = [base[0] * 0.78 * shade, base[1] * 0.78 * shade, base[2] * 0.78 * shade];
          } else if (z < 3.6) {
            // Ground-floor storefronts + warm illuminated shop windows
            const inBay = u > 0.35 && u < 2.85;
            if (inBay && z > 0.45 && z < 2.95) {
              const lit = hash(Math.floor(north / 3.2) + side * 17) > 0.35;
              const warm = lit ? [232, 206, 152] : [58, 72, 88];
              const reflection = clamp((z - 1.2) / 1.8, 0, 1) * 28;
              rgb = [warm[0] + reflection * 0.5, warm[1] + reflection * 0.7, warm[2] + reflection];
            } else if (z >= 2.95 && z <= 3.35) {
              // Storefront awning stripe
              const awColor = hash(block * 11 + side) > 0.5 ? [44, 68, 92] : [132, 54, 48];
              rgb = awColor;
            } else {
              rgb = [base[0] * 0.85 * shade, base[1] * 0.85 * shade, base[2] * 0.85 * shade];
            }
          } else if (u > 0.55 && u < 2.65 && v > 0.75 && v < 2.65) {
            // Upper-story windows with subtle sky reflection
            const lit = hash(cell) > 0.76;
            const mullion = Math.abs(u - 1.6) < 0.06 || Math.abs(v - 1.7) < 0.06;
            if (mullion) {
              rgb = [base[0] * 0.72 * shade, base[1] * 0.72 * shade, base[2] * 0.72 * shade];
            } else if (lit) {
              rgb = [242, 214, 146];
            } else {
              const skyMix = clamp(v / 3.4, 0, 1);
              rgb = [mix(44, 102, skyMix), mix(64, 134, skyMix), mix(92, 168, skyMix)];
            }
          } else {
            const masonry = (hash(Math.floor(north * 2) * 29 + Math.floor(z * 2) * 43) - 0.5) * 8;
            rgb = [
              base[0] * shade + masonry,
              base[1] * shade + masonry,
              base[2] * shade + masonry,
            ];
          }
        }
      }

      if (!rgb) {
        // Clear daytime urban sky with soft warm sun glow
        const t = clamp(pitch / 1.1, 0, 1);
        const skyR = mix(208, 72, t);
        const skyG = mix(226, 136, t);
        const skyB = mix(244, 214, t);
        const dSun = Math.hypot(az - sunDirAz, pitch - sunDirPitch);
        const glow = Math.exp(-dSun * dSun * 6.5) * 0.35;
        rgb = [
          mix(skyR, 255, glow),
          mix(skyG, 240, glow),
          mix(skyB, 210, glow),
        ];
      } else {
        const f = clamp((dist - 26) / 150, 0, 1);
        rgb = [
          mix(rgb[0], horizonFog[0], f),
          mix(rgb[1], horizonFog[1], f),
          mix(rgb[2], horizonFog[2], f),
        ];
      }

      const i = (y * width + x) * 4;
      out[i] = clamp(rgb[0], 0, 255);
      out[i + 1] = clamp(rgb[1], 0, 255);
      out[i + 2] = clamp(rgb[2], 0, 255);
      out[i + 3] = 255;
    }
  }
  return out;
}
