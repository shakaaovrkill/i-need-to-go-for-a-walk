// Draws a fake 360 street (equirectangular) so the game can be tried with no
// token and no internet photos. Pure maths: returns RGBA bytes.
// The camera looks along +north at the picture centre, 2 m above the road.
const ROAD = 3.5; // road half-width, metres
const WALL = 8; // buildings stand this far from the centre line
const CAM_H = 2;

function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
const mix = (a, b, t) => a + (b - a) * t;

export function renderPano(width, height, cameraNorth) {
  const out = new Uint8ClampedArray(width * height * 4);
  const fog = [200, 222, 240];
  for (let y = 0; y < height; y += 1) {
    const pitch = (0.5 - (y + 0.5) / height) * Math.PI;
    const tanP = Math.tan(pitch);
    for (let x = 0; x < width; x += 1) {
      const az = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const s = Math.sin(az);
      const c = Math.cos(az);
      const wallDist = Math.abs(s) > 1e-4 ? WALL / Math.abs(s) : Infinity;
      let rgb;
      let dist;

      const groundDist = pitch < 0 ? CAM_H / -tanP : Infinity;
      if (groundDist < wallDist) {
        const east = groundDist * s;
        const north = cameraNorth + groundDist * c;
        dist = groundDist;
        if (Math.abs(east) < ROAD) {
          const dash = Math.abs(east) < 0.12 && ((north % 6) + 6) % 6 < 3;
          const edge = Math.abs(Math.abs(east) - (ROAD - 0.3)) < 0.06;
          rgb = dash || edge ? [225, 225, 215] : [74, 76, 80];
        } else {
          const joint = ((north % 2) + 2) % 2 < 0.05;
          rgb = joint ? [150, 150, 148] : [186, 184, 178];
        }
      } else if (wallDist < Infinity) {
        const north = cameraNorth + wallDist * c;
        const z = CAM_H + wallDist * tanP;
        const side = s > 0 ? 1 : 2;
        const block = Math.floor(north / 24);
        const height = 10 + hash(block * 7 + side) * 18;
        const alley = ((north % 24) + 24) % 24 < 2.5;
        dist = wallDist;
        if (!alley && z <= height) {
          const base = [
            mix(150, 215, hash(block + side * 31)),
            mix(110, 190, hash(block * 3 + side)),
            mix(95, 170, hash(block * 5 + side * 2)),
          ];
          const u = ((north % 3) + 3) % 3;
          const v = ((z % 3.2) + 3.2) % 3.2;
          const cell = Math.floor(north / 3) * 100 + Math.floor(z / 3.2) + side * 9999;
          const window = z > 3.3 && u > 0.6 && u < 2.4 && v > 0.8 && v < 2.5;
          if (window) {
            const lit = hash(cell) > 0.78;
            rgb = lit ? [250, 225, 150] : [60, 80, 105];
          } else if (z < 3.3 && u > 0.3 && u < 1.9 && hash(Math.floor(north / 3) + side) > 0.6) {
            rgb = [70, 50, 40]; // door
          } else {
            rgb = base;
          }
        } else {
          rgb = null; // gap between buildings: sky
        }
      }
      if (!rgb) {
        const t = Math.max(0, Math.min(1, pitch / 1.2));
        rgb = [mix(205, 90, t), mix(225, 160, t), mix(242, 225, t)];
        dist = 0;
      } else {
        const f = Math.min(1, Math.max(0, (dist - 30) / 170));
        rgb = [mix(rgb[0], fog[0], f), mix(rgb[1], fog[1], f), mix(rgb[2], fog[2], f)];
      }
      const i = (y * width + x) * 4;
      out[i] = rgb[0]; out[i + 1] = rgb[1]; out[i + 2] = rgb[2]; out[i + 3] = 255;
    }
  }
  return out;
}
