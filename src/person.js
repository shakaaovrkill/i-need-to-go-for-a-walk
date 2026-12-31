// Single hero companion character (all NPC generation removed).
// Stylized articulated human (~1.75 m adult proportions), procedural woven fabric
// textures, layered ground contact shadow, and THREE.AnimationMixer with:
//   - Idle (relaxed breathing & weight shift)
//   - Walk (distance-synchronised gait cycle -> zero foot sliding!)
//   - LookAround (subtle city-taking-in head & shoulder glance)
//   - Wave (warm acknowledgement nod / brief wave at intersections or close passes)
//
// Coordinates: metres, +x = East, +y = North, +z = Up. Faces +y (North).
// Shoe soles rest flush at z = 0.00 m.
import * as THREE from 'three';

export const SHIRTS = [0xb8523d, 0x2e5b88, 0x3b6e52, 0x6e5082, 0x2c323b];
export const PANTS = [0x232d3d, 0x31343a, 0x524538, 0x1f252c];
export const SKINS = [0xf2ccb0, 0xdeb08a, 0xc08558, 0x92603d, 0x613e28];
export const HAIR_COLORS = [0x211a16, 0x3d2c20, 0x6b4c2f, 0xa27844, 0x4b4b4e];
export const SHOE_COLORS = [0x2a2d33, 0x5c4230, 0x303b48, 0x827d75];
export const HAIR_STYLES = ['short', 'fade', 'bob', 'bun', 'cap', 'beanie'];
export const TOP_STYLES = ['jacket', 'hoodie', 'tshirt'];

export const PLAYER_LOOK = {
  skin: SKINS[1],
  hair: HAIR_COLORS[0],
  hairStyle: 'short',
  top: 0xb95a3d, // warm urban field-jacket terracotta-ochre
  topStyle: 'jacket',
  bottom: 0x222c3c, // dark indigo selvedge denim
  shoes: 0x2c2f36,
  accessory: 'backpack',
  accessoryColor: 0x33403b, // muted olive-charcoal commuter pack
  heightScale: 1.0, // ~1.75 m total height
};

function createContactShadowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.54)');
  g.addColorStop(0.35, 'rgba(0, 0, 0, 0.30)');
  g.addColorStop(0.7, 'rgba(0, 0, 0, 0.10)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Subtle procedural woven cloth texture so clothes read as fabric, not flat plastic.
function createFabricTexture(hexColor, weaveStrength = 0.07) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const base = new THREE.Color(hexColor);
  const r = Math.round(base.r * 255);
  const g = Math.round(base.g * 255);
  const b = Math.round(base.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const checker = ((x + y) / 2) % 2 === 0 ? 1 : -1;
      const noise = (Math.sin(x * 12.9 + y * 78.2) * 43758.5) % 1;
      const delta = (checker * 0.5 + (noise - 0.5) * 0.8) * 255 * weaveStrength;
      const cr = Math.max(0, Math.min(255, Math.round(r + delta)));
      const cg = Math.max(0, Math.min(255, Math.round(g + delta)));
      const cb = Math.max(0, Math.min(255, Math.round(b + delta)));
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function zCyl(rTop, rBot, h, segs = 14, tz = 0) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1);
  g.rotateX(Math.PI / 2);
  if (tz) g.translate(0, 0, tz);
  return g;
}

function createTorsoGeo() {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.146, 0.01),
    new THREE.Vector2(0.156, 0.08),
    new THREE.Vector2(0.144, 0.22),
    new THREE.Vector2(0.178, 0.39),
    new THREE.Vector2(0.200, 0.455),
    new THREE.Vector2(0.160, 0.505),
    new THREE.Vector2(0.076, 0.515),
    new THREE.Vector2(0.0, 0.515),
  ];
  const g = new THREE.LatheGeometry(pts, 20);
  g.rotateX(Math.PI / 2);
  g.scale(1.08, 0.66, 1.0);
  g.computeVertexNormals();
  return g;
}

function createShoeGeo() {
  const g = new THREE.BoxGeometry(0.106, 0.242, 0.070, 3, 3, 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y > 0.04) {
      pos.setX(i, x * 0.82);
      if (z > 0) pos.setZ(i, z * 0.68);
    }
    if (z > 0 && y < -0.05) pos.setZ(i, z * 0.90);
  }
  g.computeVertexNormals();
  return g;
}

const GEO = {
  shadowCore: new THREE.PlaneGeometry(0.92, 0.92),
  shadowCast: new THREE.PlaneGeometry(0.74, 1.48),
  pelvis: new THREE.SphereGeometry(0.148, 16, 12).scale(1.12, 0.78, 0.72),
  belt: zCyl(0.154, 0.154, 0.042, 18).scale(1.08, 0.72, 1.0),
  beltBuckle: new THREE.BoxGeometry(0.045, 0.018, 0.036),
  torso: createTorsoGeo(),
  collar: zCyl(0.080, 0.098, 0.058, 16).scale(1.05, 0.95, 1.0),
  lapel: new THREE.BoxGeometry(0.042, 0.022, 0.18),
  hood: new THREE.SphereGeometry(0.128, 14, 10).scale(1.14, 0.92, 0.78),
  zipper: new THREE.BoxGeometry(0.018, 0.018, 0.45),
  pocketFlap: new THREE.BoxGeometry(0.082, 0.018, 0.042),
  neck: zCyl(0.052, 0.062, 0.098, 14, 0.042),
  head: new THREE.SphereGeometry(0.118, 22, 16).scale(0.88, 0.97, 1.12),
  ear: new THREE.SphereGeometry(0.022, 10, 8).scale(0.55, 0.8, 1.1),
  nose: new THREE.SphereGeometry(0.018, 10, 8).scale(0.85, 1.38, 1.0),
  eye: new THREE.SphereGeometry(0.012, 10, 8),
  brow: new THREE.BoxGeometry(0.029, 0.008, 0.007),
  hairShort: new THREE.SphereGeometry(0.127, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.61).scale(0.90, 1.01, 1.14),
  hairFadeTop: zCyl(0.089, 0.096, 0.048, 16, 0.02),
  hairBob: new THREE.SphereGeometry(0.133, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.78).scale(0.94, 1.02, 1.16),
  hairBun: new THREE.SphereGeometry(0.058, 14, 10),
  capCrown: new THREE.SphereGeometry(0.126, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.92, 1.02, 1.1),
  capBrim: new THREE.BoxGeometry(0.145, 0.096, 0.014),
  beanie: new THREE.SphereGeometry(0.129, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(0.92, 1.02, 1.15),
  beanieRim: zCyl(0.115, 0.117, 0.044, 18).scale(0.94, 1.04, 1.0),
  thigh: zCyl(0.084, 0.063, 0.435, 14, -0.2175),
  kneeJoint: new THREE.SphereGeometry(0.062, 12, 10),
  calf: zCyl(0.062, 0.046, 0.378, 14, -0.189),
  ankle: new THREE.SphereGeometry(0.046, 10, 8),
  shoeUpper: createShoeGeo(),
  shoeSole: new THREE.BoxGeometry(0.114, 0.250, 0.026),
  heelBump: new THREE.BoxGeometry(0.098, 0.042, 0.044),
  shoulderJoint: new THREE.SphereGeometry(0.066, 12, 10),
  upperArm: zCyl(0.058, 0.046, 0.278, 12, -0.139),
  elbowJoint: new THREE.SphereGeometry(0.045, 10, 8),
  forearm: zCyl(0.044, 0.036, 0.258, 12, -0.129),
  cuff: zCyl(0.041, 0.039, 0.032, 12),
  watch: zCyl(0.040, 0.040, 0.018, 12),
  hand: new THREE.SphereGeometry(0.039, 12, 10).scale(0.88, 1.05, 1.26),
  backpackBody: new THREE.BoxGeometry(0.29, 0.135, 0.39, 2, 2, 2),
  backpackPocket: new THREE.BoxGeometry(0.23, 0.055, 0.17),
  backpackLoop: zCyl(0.035, 0.035, 0.022, 10),
  backpackStrap: new THREE.BoxGeometry(0.040, 0.022, 0.385),
  buckle: new THREE.BoxGeometry(0.044, 0.026, 0.026),
  crossbodyBag: new THREE.BoxGeometry(0.08, 0.18, 0.14),
  crossbodyStrap: new THREE.BoxGeometry(0.024, 0.21, 0.56),
};

let shadowTexture = null;
function getShadowTexture() {
  if (!shadowTexture) shadowTexture = createContactShadowTexture();
  return shadowTexture;
}

function makeMat(color, { roughness = 0.82, metalness = 0.02, map = null } = {}) {
  return new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : color,
    map,
    roughness,
    metalness,
  });
}

let cachedClips = null;

export function getCharacterClips() {
  if (cachedClips) return cachedClips;

  const quatTrack = (name, times, eulers) => {
    const values = [];
    const q = new THREE.Quaternion();
    const e = new THREE.Euler(0, 0, 0, 'XYZ');
    for (const [rx, ry, rz] of eulers) {
      e.set(rx, ry, rz);
      q.setFromEuler(e);
      values.push(q.x, q.y, q.z, q.w);
    }
    return new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, values);
  };

  // --- Idle (breathing + natural weight shift) ---
  const it = [0, 0.8, 1.6, 2.4, 3.2];
  const idleClip = new THREE.AnimationClip('Idle', 3.2, [
    new THREE.NumberKeyframeTrack('hips.position[z]', it, [0.90, 0.906, 0.90, 0.896, 0.90]),
    new THREE.NumberKeyframeTrack('hips.position[x]', it, [0, 0.01, 0, -0.01, 0]),
    quatTrack('spine', it, [
      [0.01, 0, 0], [-0.016, 0.01, 0.01], [0.01, 0, 0], [-0.012, -0.01, -0.01], [0.01, 0, 0],
    ]),
    quatTrack('head', it, [
      [0, 0, 0], [0.02, 0, -0.06], [0.01, 0, 0.02], [-0.015, 0, 0.07], [0, 0, 0],
    ]),
    quatTrack('armL', it, [
      [0.04, 0.07, 0], [0.06, 0.06, 0], [0.03, 0.07, 0], [0.05, 0.08, 0], [0.04, 0.07, 0],
    ]),
    quatTrack('armR', it, [
      [0.03, -0.07, 0], [0.05, -0.08, 0], [0.04, -0.07, 0], [0.06, -0.06, 0], [0.03, -0.07, 0],
    ]),
    quatTrack('elbowL', it, [[0.18, 0, 0], [0.22, 0, 0], [0.18, 0, 0], [0.21, 0, 0], [0.18, 0, 0]]),
    quatTrack('elbowR', it, [[0.20, 0, 0], [0.18, 0, 0], [0.22, 0, 0], [0.19, 0, 0], [0.20, 0, 0]]),
    quatTrack('legL', it, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('legR', it, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('kneeL', it, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('kneeR', it, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
  ]);

  // --- Walk (1.0 normalised cycle -> scrubbed directly from WalkerPhysics.stridePhase!) ---
  const wt = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0];
  const walkClip = new THREE.AnimationClip('Walk', 1.0, [
    new THREE.NumberKeyframeTrack('hips.position[z]', wt, [
      0.875, 0.892, 0.916, 0.898, 0.875, 0.892, 0.916, 0.898, 0.875,
    ]),
    new THREE.NumberKeyframeTrack('hips.position[x]', wt, [
      0.012, 0.019, 0.012, 0, -0.012, -0.019, -0.012, 0, 0.012,
    ]),
    quatTrack('hips', wt, [
      [0, 0, 0.075], [0, 0.02, 0.045], [0, 0.03, 0], [0, 0.02, -0.045],
      [0, 0, -0.075], [0, -0.02, -0.045], [0, -0.03, 0], [0, -0.02, 0.045], [0, 0, 0.075],
    ]),
    quatTrack('spine', wt, [
      [0.045, 0, -0.105], [0.04, -0.015, -0.065], [0.05, -0.02, 0], [0.04, -0.015, 0.065],
      [0.045, 0, 0.105], [0.04, 0.015, 0.065], [0.05, 0.02, 0], [0.04, 0.015, -0.065], [0.045, 0, -0.105],
    ]),
    quatTrack('head', wt, [
      [-0.025, 0, 0.03], [-0.015, 0, 0.02], [-0.03, 0, 0], [-0.015, 0, -0.02],
      [-0.025, 0, -0.03], [-0.015, 0, -0.02], [-0.03, 0, 0], [-0.015, 0, 0.02], [-0.025, 0, 0.03],
    ]),
    quatTrack('legL', wt, [
      [0.42, 0, 0], [0.20, 0, 0], [-0.08, 0, 0], [-0.34, 0, 0],
      [-0.40, 0, 0], [-0.14, 0, 0], [0.26, 0, 0], [0.46, 0, 0], [0.42, 0, 0],
    ]),
    quatTrack('kneeL', wt, [
      [-0.06, 0, 0], [-0.20, 0, 0], [-0.06, 0, 0], [-0.18, 0, 0],
      [-0.44, 0, 0], [-0.82, 0, 0], [-0.58, 0, 0], [-0.22, 0, 0], [-0.06, 0, 0],
    ]),
    quatTrack('ankleL', wt, [
      [0.14, 0, 0], [-0.03, 0, 0], [-0.08, 0, 0], [-0.22, 0, 0],
      [-0.28, 0, 0], [0.04, 0, 0], [0.16, 0, 0], [0.18, 0, 0], [0.14, 0, 0],
    ]),
    quatTrack('legR', wt, [
      [-0.40, 0, 0], [-0.14, 0, 0], [0.26, 0, 0], [0.46, 0, 0],
      [0.42, 0, 0], [0.20, 0, 0], [-0.08, 0, 0], [-0.34, 0, 0], [-0.40, 0, 0],
    ]),
    quatTrack('kneeR', wt, [
      [-0.44, 0, 0], [-0.82, 0, 0], [-0.58, 0, 0], [-0.22, 0, 0],
      [-0.06, 0, 0], [-0.20, 0, 0], [-0.06, 0, 0], [-0.18, 0, 0], [-0.44, 0, 0],
    ]),
    quatTrack('ankleR', wt, [
      [-0.28, 0, 0], [0.04, 0, 0], [0.16, 0, 0], [0.18, 0, 0],
      [0.14, 0, 0], [-0.03, 0, 0], [-0.08, 0, 0], [-0.22, 0, 0], [-0.28, 0, 0],
    ]),
    quatTrack('armL', wt, [
      [-0.34, 0.08, 0], [-0.18, 0.07, 0], [0.04, 0.06, 0], [0.26, 0.07, 0],
      [0.36, 0.08, 0], [0.20, 0.07, 0], [-0.04, 0.06, 0], [-0.26, 0.07, 0], [-0.34, 0.08, 0],
    ]),
    quatTrack('elbowL', wt, [
      [0.24, 0, 0], [0.32, 0, 0], [0.44, 0, 0], [0.56, 0, 0],
      [0.62, 0, 0], [0.52, 0, 0], [0.38, 0, 0], [0.28, 0, 0], [0.24, 0, 0],
    ]),
    quatTrack('armR', wt, [
      [0.36, -0.08, 0], [0.20, -0.07, 0], [-0.04, -0.06, 0], [-0.26, -0.07, 0],
      [-0.34, -0.08, 0], [-0.18, -0.07, 0], [0.04, -0.06, 0], [0.26, -0.07, 0], [0.36, -0.08, 0],
    ]),
    quatTrack('elbowR', wt, [
      [0.62, 0, 0], [0.52, 0, 0], [0.38, 0, 0], [0.28, 0, 0],
      [0.24, 0, 0], [0.32, 0, 0], [0.44, 0, 0], [0.56, 0, 0], [0.62, 0, 0],
    ]),
  ]);

  // --- LookAround (gentle head turn taking in the street scenery) ---
  const lt = [0, 0.7, 1.4, 2.2, 2.8];
  const lookClip = new THREE.AnimationClip('LookAround', 2.8, [
    quatTrack('head', lt, [
      [0, 0, 0], [0.16, 0, -0.44], [0.22, 0, -0.18], [0.12, 0, 0.36], [0, 0, 0],
    ]),
  ]);

  // --- Wave / Nod (brief warm gesture at intersections or close pedestrian passes) ---
  const vt = [0, 0.35, 0.65, 0.95, 1.35];
  const waveClip = new THREE.AnimationClip('Wave', 1.35, [
    quatTrack('head', vt, [
      [0, 0, 0], [-0.16, 0, 0.04], [0.06, 0, -0.03], [-0.10, 0, 0], [0, 0, 0],
    ]),
    quatTrack('armR', vt, [
      [0.05, -0.08, 0], [1.45, -0.35, -0.15], [1.55, -0.42, -0.25], [1.40, -0.30, -0.12], [0.05, -0.08, 0],
    ]),
    quatTrack('elbowR', vt, [
      [0.20, 0, 0], [0.95, 0, 0], [0.68, 0, 0], [0.92, 0, 0], [0.20, 0, 0],
    ]),
  ]);

  cachedClips = { idle: idleClip, walk: walkClip, look: lookClip, wave: waveClip };
  return cachedClips;
}

export function buildPerson(rawLook = {}) {
  const look = { ...PLAYER_LOOK, ...rawLook };
  const root = new THREE.Group();
  root.name = 'companion';

  const topTex = createFabricTexture(look.top, 0.065);
  const bottomTex = createFabricTexture(look.bottom, 0.08);
  const textures = [topTex, bottomTex];

  const skinMat = makeMat(look.skin, { roughness: 0.60, metalness: 0.0 });
  const topMat = makeMat(look.top, { roughness: 0.86, metalness: 0.02, map: topTex });
  const topAccentMat = makeMat(new THREE.Color(look.top).multiplyScalar(0.76).getHex(), { roughness: 0.82, metalness: 0.04 });
  const bottomMat = makeMat(look.bottom, { roughness: 0.88, metalness: 0.02, map: bottomTex });
  const hairMat = makeMat(look.hair, { roughness: 0.54, metalness: 0.05 });
  const shoeMat = makeMat(look.shoes, { roughness: 0.70, metalness: 0.06 });
  const soleMat = makeMat(0xdfddd5, { roughness: 0.92, metalness: 0.0 });
  const beltMat = makeMat(0x26201c, { roughness: 0.45, metalness: 0.20 });
  const eyeMat = makeMat(0x1b1918, { roughness: 0.22, metalness: 0.12 });
  const metalMat = makeMat(0xb2bac2, { roughness: 0.30, metalness: 0.82 });
  const accMat = makeMat(look.accessoryColor, { roughness: 0.76, metalness: 0.06 });

  const materials = [
    skinMat, topMat, topAccentMat, bottomMat, hairMat, shoeMat, soleMat, beltMat, eyeMat, metalMat, accMat,
  ];

  // Layered ground contact shadows
  const shadowTex = getShadowTexture();
  const shadowCoreMat = new THREE.MeshBasicMaterial({
    map: shadowTex, transparent: true, opacity: 0.56, depthWrite: false,
  });
  const shadowCore = new THREE.Mesh(GEO.shadowCore, shadowCoreMat);
  shadowCore.position.set(0, 0, 0.018);
  shadowCore.renderOrder = -2;
  root.add(shadowCore);

  const shadowCastMat = new THREE.MeshBasicMaterial({
    map: shadowTex, transparent: true, opacity: 0.28, depthWrite: false,
  });
  const shadowCast = new THREE.Mesh(GEO.shadowCast, shadowCastMat);
  shadowCast.position.set(-0.22, 0.36, 0.015);
  shadowCast.rotation.z = 0.52;
  shadowCast.renderOrder = -3;
  root.add(shadowCast);

  const rig = new THREE.Group();
  rig.scale.setScalar(look.heightScale);
  root.add(rig);

  // Hips / pelvis
  const hips = new THREE.Group();
  hips.name = 'hips';
  hips.position.set(0, 0, 0.90);
  rig.add(hips);

  const pelvisMesh = new THREE.Mesh(GEO.pelvis, bottomMat);
  pelvisMesh.position.set(0, 0, 0.02);
  hips.add(pelvisMesh);

  const beltMesh = new THREE.Mesh(GEO.belt, beltMat);
  beltMesh.position.set(0, 0, 0.088);
  hips.add(beltMesh);
  const buckleMesh = new THREE.Mesh(GEO.beltBuckle, metalMat);
  buckleMesh.position.set(0, 0.112, 0.088);
  hips.add(buckleMesh);

  // Spine / torso
  const spine = new THREE.Group();
  spine.name = 'spine';
  spine.position.set(0, 0, 0.082);
  hips.add(spine);

  const torsoMesh = new THREE.Mesh(GEO.torso, topMat);
  torsoMesh.position.set(0, 0, -0.02);
  spine.add(torsoMesh);

  if (look.topStyle === 'jacket') {
    const collar = new THREE.Mesh(GEO.collar, topAccentMat);
    collar.position.set(0, 0, 0.498);
    const zipper = new THREE.Mesh(GEO.zipper, metalMat);
    zipper.position.set(0, 0.120, 0.23);
    spine.add(collar, zipper);
    for (const sx of [-0.055, 0.055]) {
      const lapel = new THREE.Mesh(GEO.lapel, topAccentMat);
      lapel.position.set(sx, 0.112, 0.40);
      lapel.rotation.z = sx < 0 ? 0.28 : -0.28;
      const pocket = new THREE.Mesh(GEO.pocketFlap, topAccentMat);
      pocket.position.set(sx * 1.9, 0.105, 0.11);
      spine.add(lapel, pocket);
    }
  } else if (look.topStyle === 'hoodie') {
    const hood = new THREE.Mesh(GEO.hood, topAccentMat);
    hood.position.set(0, -0.082, 0.465);
    spine.add(hood);
  } else {
    const collar = new THREE.Mesh(GEO.collar, skinMat);
    collar.position.set(0, 0, 0.488);
    spine.add(collar);
  }

  // Commuter backpack / accessory
  if (look.accessory === 'backpack') {
    const pack = new THREE.Mesh(GEO.backpackBody, accMat);
    pack.position.set(0, -0.178, 0.275);
    const pocket = new THREE.Mesh(GEO.backpackPocket, beltMat);
    pocket.position.set(0, -0.248, 0.195);
    const topLoop = new THREE.Mesh(GEO.backpackLoop, beltMat);
    topLoop.position.set(0, -0.155, 0.48);
    spine.add(pack, pocket, topLoop);
    for (const sx of [-0.115, 0.115]) {
      const strap = new THREE.Mesh(GEO.backpackStrap, beltMat);
      strap.position.set(sx, 0.112, 0.292);
      strap.rotation.x = 0.08;
      const sb = new THREE.Mesh(GEO.buckle, metalMat);
      sb.position.set(sx, 0.125, 0.17);
      spine.add(strap, sb);
    }
  } else if (look.accessory === 'crossbody') {
    const bag = new THREE.Mesh(GEO.crossbodyBag, accMat);
    bag.position.set(0.19, -0.02, 0.05);
    const strap = new THREE.Mesh(GEO.crossbodyStrap, beltMat);
    strap.position.set(0, 0.02, 0.25);
    strap.rotation.y = 0.62;
    spine.add(bag, strap);
  }

  // Neck + sculpted head
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, 0, 0.505);
  spine.add(head);

  const neck = new THREE.Mesh(GEO.neck, skinMat);
  neck.position.set(0, 0, 0.01);
  head.add(neck);

  const cranium = new THREE.Mesh(GEO.head, skinMat);
  cranium.position.set(0, 0.008, 0.165);
  head.add(cranium);

  const earL = new THREE.Mesh(GEO.ear, skinMat);
  earL.position.set(-0.104, -0.005, 0.165);
  const earR = new THREE.Mesh(GEO.ear, skinMat);
  earR.position.set(0.104, -0.005, 0.165);
  const nose = new THREE.Mesh(GEO.nose, skinMat);
  nose.position.set(0, 0.122, 0.156);
  head.add(earL, earR, nose);

  for (const ex of [-0.036, 0.036]) {
    const eye = new THREE.Mesh(GEO.eye, eyeMat);
    eye.position.set(ex, 0.106, 0.184);
    const brow = new THREE.Mesh(GEO.brow, hairMat);
    brow.position.set(ex, 0.108, 0.207);
    head.add(eye, brow);
  }

  // Hair / headwear
  if (look.hairStyle === 'bob') {
    const h = new THREE.Mesh(GEO.hairBob, hairMat);
    h.position.set(0, -0.008, 0.178);
    h.rotation.x = Math.PI / 2 - 0.16;
    head.add(h);
  } else if (look.hairStyle === 'bun') {
    const h = new THREE.Mesh(GEO.hairShort, hairMat);
    h.position.set(0, -0.005, 0.182);
    h.rotation.x = Math.PI / 2 - 0.2;
    const bun = new THREE.Mesh(GEO.hairBun, hairMat);
    bun.position.set(0, -0.105, 0.245);
    head.add(h, bun);
  } else if (look.hairStyle === 'cap') {
    const crown = new THREE.Mesh(GEO.capCrown, accMat);
    crown.position.set(0, 0.002, 0.19);
    crown.rotation.x = Math.PI / 2;
    const brim = new THREE.Mesh(GEO.capBrim, accMat);
    brim.position.set(0, 0.125, 0.212);
    brim.rotation.x = 0.08;
    head.add(crown, brim);
  } else if (look.hairStyle === 'beanie') {
    const hat = new THREE.Mesh(GEO.beanie, accMat);
    hat.position.set(0, -0.005, 0.19);
    hat.rotation.x = Math.PI / 2 - 0.08;
    const rim = new THREE.Mesh(GEO.beanieRim, accMat);
    rim.position.set(0, 0, 0.218);
    head.add(hat, rim);
  } else if (look.hairStyle === 'fade') {
    const top = new THREE.Mesh(GEO.hairFadeTop, hairMat);
    top.position.set(0, 0.002, 0.258);
    head.add(top);
  } else {
    const h = new THREE.Mesh(GEO.hairShort, hairMat);
    h.position.set(0, -0.006, 0.182);
    h.rotation.x = Math.PI / 2 - 0.18;
    head.add(h);
  }

  // Arms
  const buildArm = (side, name) => {
    const sign = side === 'L' ? -1 : 1;
    const arm = new THREE.Group();
    arm.name = name;
    arm.position.set(sign * 0.226, 0, 0.438);
    spine.add(arm);

    arm.add(new THREE.Mesh(GEO.shoulderJoint, topMat));
    arm.add(new THREE.Mesh(GEO.upperArm, topMat));

    const elbow = new THREE.Group();
    elbow.name = `elbow${side}`;
    elbow.position.set(0, 0, -0.278);
    arm.add(elbow);

    const sleeveMat = look.topStyle === 'tshirt' ? skinMat : topMat;
    elbow.add(new THREE.Mesh(GEO.elbowJoint, sleeveMat));
    elbow.add(new THREE.Mesh(GEO.forearm, sleeveMat));

    if (look.topStyle !== 'tshirt') {
      const cuff = new THREE.Mesh(GEO.cuff, topAccentMat);
      cuff.position.set(0, 0, -0.232);
      elbow.add(cuff);
    }
    if (side === 'L') {
      const watch = new THREE.Mesh(GEO.watch, metalMat);
      watch.position.set(0, 0, -0.252);
      elbow.add(watch);
    }
    const hand = new THREE.Mesh(GEO.hand, skinMat);
    hand.position.set(0, 0.008, -0.276);
    elbow.add(hand);

    return arm;
  };
  const armL = buildArm('L', 'armL');
  const armR = buildArm('R', 'armR');

  // Legs
  const buildLeg = (side, name) => {
    const sign = side === 'L' ? -1 : 1;
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sign * 0.100, 0, 0);
    hips.add(leg);

    leg.add(new THREE.Mesh(GEO.thigh, bottomMat));

    const knee = new THREE.Group();
    knee.name = `knee${side}`;
    knee.position.set(0, 0, -0.435);
    leg.add(knee);

    knee.add(new THREE.Mesh(GEO.kneeJoint, bottomMat));
    knee.add(new THREE.Mesh(GEO.calf, bottomMat));

    const ankle = new THREE.Group();
    ankle.name = `ankle${side}`;
    ankle.position.set(0, 0, -0.378);
    knee.add(ankle);

    ankle.add(new THREE.Mesh(GEO.ankle, bottomMat));

    const shoeUpper = new THREE.Mesh(GEO.shoeUpper, shoeMat);
    shoeUpper.position.set(0, 0.048, -0.025);
    const shoeSole = new THREE.Mesh(GEO.shoeSole, soleMat);
    shoeSole.position.set(0, 0.048, -0.074);
    const heelBump = new THREE.Mesh(GEO.heelBump, topAccentMat);
    heelBump.position.set(0, -0.056, -0.028);
    ankle.add(shoeUpper, shoeSole, heelBump);

    return leg;
  };
  const legL = buildLeg('L', 'legL');
  const legR = buildLeg('R', 'legR');

  // AnimationMixer with Idle, Walk, LookAround, and Wave clips.
  const mixer = new THREE.AnimationMixer(rig);
  const clips = getCharacterClips();
  const actions = {
    idle: mixer.clipAction(clips.idle),
    walk: mixer.clipAction(clips.walk),
    look: mixer.clipAction(clips.look),
    wave: mixer.clipAction(clips.wave),
  };
  actions.idle.play();
  actions.walk.play();
  actions.look.play();
  actions.wave.play();
  actions.idle.setEffectiveWeight(1);
  actions.walk.setEffectiveWeight(0);
  actions.look.setEffectiveWeight(0);
  actions.wave.setEffectiveWeight(0);

  root.userData = {
    rig,
    hips,
    spine,
    head,
    legL,
    legR,
    armL,
    armR,
    mixer,
    actions,
    shadowCore,
    shadowCast,
    shadowCoreMat,
    shadowCastMat,
    materials,
    textures,
    walkWeight: 0,
    lookWeight: 0,
    waveWeight: 0,
    look,
  };

  return root;
}

/**
 * Update AnimationMixer strictly synchronised with ground distance travelled (`stridePhase`).
 * Prevents foot sliding across all frame rates (30 / 60 / 120 FPS).
 */
export function updateCompanionAnimation(person, dt, { walkWeight = 0, stridePhase = 0, gesture = null, turnBank = 0 } = {}) {
  const u = person?.userData;
  if (!u?.mixer) return;

  const rate = 1 - Math.exp(-9.0 * Math.max(0, dt));
  u.walkWeight += (walkWeight - u.walkWeight) * rate;
  const w = Math.max(0, Math.min(1, u.walkWeight));

  const lookTarget = gesture === 'look' ? 0.85 : 0;
  const waveTarget = (gesture === 'wave' || gesture === 'ack') ? 0.92 : 0;
  u.lookWeight += (lookTarget - u.lookWeight) * (1 - Math.exp(-5.0 * Math.max(0, dt)));
  u.waveWeight += (waveTarget - u.waveWeight) * (1 - Math.exp(-7.0 * Math.max(0, dt)));

  u.actions.idle.setEffectiveWeight(1 - w);
  u.actions.walk.setEffectiveWeight(w);
  if (u.actions.look) u.actions.look.setEffectiveWeight(u.lookWeight);
  if (u.actions.wave) u.actions.wave.setEffectiveWeight(u.waveWeight);

  // Lock Walk clip time directly to physical stride distance so feet never slide!
  const walkDuration = u.actions.walk.getClip().duration;
  u.actions.walk.paused = true;
  u.actions.walk.time = ((stridePhase % 1) + 1) % 1 * walkDuration;

  u.mixer.update(dt);

  // Subtle lean into corners driven by real angular velocity.
  if (u.rig) {
    u.rig.rotation.y = Math.max(-0.08, Math.min(0.08, -turnBank * 0.00055));
  }
}

export function setShadowDetail(person, layered) {
  const u = person?.userData;
  if (u?.shadowCast) u.shadowCast.visible = Boolean(layered);
}

export function disposePerson(person) {
  const u = person?.userData;
  if (u?.mixer) u.mixer.stopAllAction();
  if (u?.materials) u.materials.forEach((m) => m.dispose());
  if (u?.textures) u.textures.forEach((t) => t.dispose());
  u?.shadowCoreMat?.dispose?.();
  u?.shadowCastMat?.dispose?.();
}
