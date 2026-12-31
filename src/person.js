// Stylized articulated human character with skeletal hierarchy, PBR materials,
// soft contact shadow, appearance customisation, and AnimationMixer Idle/Walk blending.
// Coordinates: metres, x = east, y = north, z = up. Character faces +y (north).
// Designed so every shoe sole sits flush at z = 0.00 m.
import * as THREE from 'three';

export const SHIRTS = [
  0xc84b44, // brick crimson
  0x2e6ca4, // denim slate blue
  0x3c7a57, // forest sage
  0xd4943a, // warm ochre
  0x6b4f8c, // muted plum
  0xdcdad4, // stone cream
  0x282c34, // charcoal
  0x247f82, // deep teal
];
export const PANTS = [0x243044, 0x32343a, 0x5c4c3a, 0x1e252e, 0x454e45];
export const SKINS = [0xf2ccb0, 0xdeb08a, 0xc08558, 0x92603d, 0x613e28];
export const HAIR_COLORS = [0x1f1916, 0x3b2a1e, 0x6b4b2d, 0xa87d45, 0x4a4a4d, 0x7b3326];
export const SHOE_COLORS = [0x2a2d32, 0x464a52, 0x6a4e3a, 0x2b3e52, 0x8d887f];
export const HAIR_STYLES = ['short', 'fade', 'bob', 'bun', 'cap', 'beanie'];
export const TOP_STYLES = ['jacket', 'hoodie', 'tshirt'];

export const PLAYER_LOOK = {
  skin: SKINS[1],
  hair: HAIR_COLORS[0],
  hairStyle: 'short',
  top: 0xc2483f,
  topStyle: 'jacket',
  bottom: 0x212c3f,
  shoes: 0x2b2e34,
  accessory: 'backpack',
  accessoryColor: 0x2f3b38,
  heightScale: 1.0,
};

// Prebuilt soft radial contact shadow texture (zero external image files).
function createContactShadowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.56)');
  g.addColorStop(0.35, 'rgba(0, 0, 0, 0.34)');
  g.addColorStop(0.7, 'rgba(0, 0, 0, 0.12)');
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Rotate default Three.js Y-up CylinderGeometry to Z-up with optional pivot offset.
function zCyl(rTop, rBot, h, segs = 12, tz = 0) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1);
  g.rotateX(Math.PI / 2);
  if (tz) g.translate(0, 0, tz);
  return g;
}

// Rounded capsule-like profile for torso / shoes / limbs.
function createTorsoGeo() {
  // Lathe in XY then rotate to Z-up; slightly flattened front-to-back after creation.
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.145, 0.01),
    new THREE.Vector2(0.155, 0.08),
    new THREE.Vector2(0.142, 0.22),
    new THREE.Vector2(0.175, 0.38),
    new THREE.Vector2(0.195, 0.45),
    new THREE.Vector2(0.155, 0.50),
    new THREE.Vector2(0.075, 0.51),
    new THREE.Vector2(0.0, 0.51),
  ];
  const g = new THREE.LatheGeometry(pts, 18);
  g.rotateX(Math.PI / 2);
  g.scale(1.08, 0.66, 1.0);
  g.computeVertexNormals();
  return g;
}

function createShoeGeo() {
  const g = new THREE.BoxGeometry(0.105, 0.235, 0.068, 2, 2, 2);
  // Softly round toe vertices
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y > 0.04) {
      pos.setX(i, x * 0.84);
      if (z > 0) pos.setZ(i, z * 0.72);
    }
    if (z > 0 && y < -0.05) pos.setZ(i, z * 0.92);
  }
  g.computeVertexNormals();
  return g;
}

// Shared geometries across all characters (low memory & fast draw calls).
const GEO = {
  shadowCore: new THREE.PlaneGeometry(0.86, 0.86),
  shadowCast: new THREE.PlaneGeometry(0.68, 1.35),
  pelvis: new THREE.SphereGeometry(0.145, 14, 10).scale(1.12, 0.78, 0.72),
  belt: zCyl(0.152, 0.152, 0.04, 16).scale(1.08, 0.72, 1.0),
  torso: createTorsoGeo(),
  collar: zCyl(0.078, 0.095, 0.055, 14).scale(1.05, 0.95, 1.0),
  hood: new THREE.SphereGeometry(0.125, 12, 8).scale(1.12, 0.9, 0.78),
  zipper: new THREE.BoxGeometry(0.018, 0.018, 0.44),
  neck: zCyl(0.052, 0.06, 0.095, 12, 0.04),
  head: new THREE.SphereGeometry(0.118, 18, 14).scale(0.88, 0.97, 1.12),
  ear: new THREE.SphereGeometry(0.022, 8, 8).scale(0.55, 0.8, 1.1),
  nose: new THREE.SphereGeometry(0.018, 8, 8).scale(0.85, 1.35, 1.0),
  eye: new THREE.SphereGeometry(0.012, 8, 8),
  brow: new THREE.BoxGeometry(0.028, 0.008, 0.007),
  hairShort: new THREE.SphereGeometry(0.126, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6).scale(0.9, 1.0, 1.14),
  hairFadeTop: zCyl(0.088, 0.095, 0.048, 14, 0.02),
  hairBob: new THREE.SphereGeometry(0.132, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.78).scale(0.94, 1.02, 1.16),
  hairBun: new THREE.SphereGeometry(0.058, 12, 10),
  capCrown: new THREE.SphereGeometry(0.126, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.92, 1.02, 1.1),
  capBrim: new THREE.BoxGeometry(0.145, 0.095, 0.014),
  beanie: new THREE.SphereGeometry(0.128, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(0.92, 1.02, 1.15),
  beanieRim: zCyl(0.114, 0.116, 0.042, 16).scale(0.94, 1.04, 1.0),
  thigh: zCyl(0.082, 0.062, 0.43, 12, -0.215),
  kneeJoint: new THREE.SphereGeometry(0.061, 10, 8),
  calf: zCyl(0.061, 0.046, 0.375, 12, -0.1875),
  ankle: new THREE.SphereGeometry(0.045, 8, 8),
  shoeUpper: createShoeGeo(),
  shoeSole: new THREE.BoxGeometry(0.112, 0.244, 0.026),
  shoulderJoint: new THREE.SphereGeometry(0.064, 10, 8),
  upperArm: zCyl(0.056, 0.045, 0.275, 10, -0.1375),
  elbowJoint: new THREE.SphereGeometry(0.044, 8, 8),
  forearm: zCyl(0.043, 0.036, 0.255, 10, -0.1275),
  hand: new THREE.SphereGeometry(0.039, 10, 8).scale(0.88, 1.05, 1.25),
  backpackBody: new THREE.BoxGeometry(0.28, 0.13, 0.38, 2, 2, 2),
  backpackPocket: new THREE.BoxGeometry(0.22, 0.055, 0.17),
  backpackStrap: new THREE.BoxGeometry(0.038, 0.022, 0.38),
  crossbodyBag: new THREE.BoxGeometry(0.08, 0.18, 0.14),
  crossbodyStrap: new THREE.BoxGeometry(0.024, 0.21, 0.56),
};

let shadowTexture = null;
function getShadowTexture() {
  if (!shadowTexture) shadowTexture = createContactShadowTexture();
  return shadowTexture;
}

// Helper to build PBR material with subtle roughness/metalness differentiation.
function makeMat(color, { roughness = 0.82, metalness = 0.02 } = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    transparent: false,
    opacity: 1,
  });
}

// Build shared AnimationClips (Idle + Walk) bound to our named bone groups.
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

  // --- Idle clip (2.8 s subtle breathing & weight shift) ---
  const idleTimes = [0, 0.7, 1.4, 2.1, 2.8];
  const idleClip = new THREE.AnimationClip('Idle', 2.8, [
    new THREE.NumberKeyframeTrack('hips.position[z]', idleTimes, [0.89, 0.895, 0.89, 0.887, 0.89]),
    new THREE.NumberKeyframeTrack('hips.position[x]', idleTimes, [0, 0.008, 0, -0.008, 0]),
    quatTrack('spine', idleTimes, [
      [0.01, 0, 0], [-0.015, 0.01, 0.01], [0.01, 0, 0], [-0.01, -0.01, -0.01], [0.01, 0, 0],
    ]),
    quatTrack('head', idleTimes, [
      [0.0, 0, 0], [0.02, 0, -0.05], [0.01, 0, 0.02], [-0.015, 0, 0.06], [0.0, 0, 0],
    ]),
    quatTrack('armL', idleTimes, [
      [0.04, 0.06, 0], [0.06, 0.05, 0], [0.03, 0.06, 0], [0.05, 0.07, 0], [0.04, 0.06, 0],
    ]),
    quatTrack('armR', idleTimes, [
      [0.03, -0.06, 0], [0.05, -0.07, 0], [0.04, -0.06, 0], [0.06, -0.05, 0], [0.03, -0.06, 0],
    ]),
    quatTrack('elbowL', idleTimes, [
      [0.18, 0, 0], [0.22, 0, 0], [0.18, 0, 0], [0.20, 0, 0], [0.18, 0, 0],
    ]),
    quatTrack('elbowR', idleTimes, [
      [0.20, 0, 0], [0.18, 0, 0], [0.22, 0, 0], [0.19, 0, 0], [0.20, 0, 0],
    ]),
    quatTrack('legL', idleTimes, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('legR', idleTimes, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('kneeL', idleTimes, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
    quatTrack('kneeR', idleTimes, [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]),
  ]);

  // --- Walk clip (1.0 s full stride cycle: natural knees, ankles, counter-twist & bounce) ---
  // Remember Z-up: +X tilts leg/arm FORWARD, -X bends knee BACKWARD, +X bends elbow FORWARD.
  const wt = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0];
  const walkClip = new THREE.AnimationClip('Walk', 1.0, [
    // Double bounce per cycle (lowest at double-support, highest at passing pose)
    new THREE.NumberKeyframeTrack('hips.position[z]', wt, [
      0.865, 0.882, 0.912, 0.892, 0.865, 0.882, 0.912, 0.892, 0.865,
    ]),
    new THREE.NumberKeyframeTrack('hips.position[x]', wt, [
      0.012, 0.018, 0.012, 0, -0.012, -0.018, -0.012, 0, 0.012,
    ]),
    quatTrack('hips', wt, [
      [0, 0, 0.08], [0, 0.02, 0.05], [0, 0.03, 0], [0, 0.02, -0.05],
      [0, 0, -0.08], [0, -0.02, -0.05], [0, -0.03, 0], [0, -0.02, 0.05], [0, 0, 0.08],
    ]),
    // Torso counter-rotation + slight forward walking lean
    quatTrack('spine', wt, [
      [0.05, 0, -0.11], [0.045, -0.015, -0.07], [0.055, -0.02, 0], [0.045, -0.015, 0.07],
      [0.05, 0, 0.11], [0.045, 0.015, 0.07], [0.055, 0.02, 0], [0.045, 0.015, -0.07], [0.05, 0, -0.11],
    ]),
    quatTrack('head', wt, [
      [-0.03, 0, 0.03], [-0.02, 0, 0.02], [-0.035, 0, 0], [-0.02, 0, -0.02],
      [-0.03, 0, -0.03], [-0.02, 0, -0.02], [-0.035, 0, 0], [-0.02, 0, 0.02], [-0.03, 0, 0.03],
    ]),
    // Left leg: heel strike -> stance -> push-off -> swing forward
    quatTrack('legL', wt, [
      [0.44, 0, 0], [0.22, 0, 0], [-0.08, 0, 0], [-0.36, 0, 0],
      [-0.42, 0, 0], [-0.14, 0, 0], [0.28, 0, 0], [0.50, 0, 0], [0.44, 0, 0],
    ]),
    quatTrack('kneeL', wt, [
      [-0.08, 0, 0], [-0.22, 0, 0], [-0.08, 0, 0], [-0.18, 0, 0],
      [-0.46, 0, 0], [-0.88, 0, 0], [-0.62, 0, 0], [-0.24, 0, 0], [-0.08, 0, 0],
    ]),
    quatTrack('ankleL', wt, [
      [0.14, 0, 0], [-0.04, 0, 0], [-0.08, 0, 0], [-0.24, 0, 0],
      [-0.30, 0, 0], [0.04, 0, 0], [0.16, 0, 0], [0.18, 0, 0], [0.14, 0, 0],
    ]),
    // Right leg (offset by 0.5 s)
    quatTrack('legR', wt, [
      [-0.42, 0, 0], [-0.14, 0, 0], [0.28, 0, 0], [0.50, 0, 0],
      [0.44, 0, 0], [0.22, 0, 0], [-0.08, 0, 0], [-0.36, 0, 0], [-0.42, 0, 0],
    ]),
    quatTrack('kneeR', wt, [
      [-0.46, 0, 0], [-0.88, 0, 0], [-0.62, 0, 0], [-0.24, 0, 0],
      [-0.08, 0, 0], [-0.22, 0, 0], [-0.08, 0, 0], [-0.18, 0, 0], [-0.46, 0, 0],
    ]),
    quatTrack('ankleR', wt, [
      [-0.30, 0, 0], [0.04, 0, 0], [0.16, 0, 0], [0.18, 0, 0],
      [0.14, 0, 0], [-0.04, 0, 0], [-0.08, 0, 0], [-0.24, 0, 0], [-0.30, 0, 0],
    ]),
    // Arms swing opposite the legs with natural bent elbows
    quatTrack('armL', wt, [
      [-0.36, 0.08, 0], [-0.20, 0.07, 0], [0.05, 0.06, 0], [0.28, 0.07, 0],
      [0.38, 0.08, 0], [0.22, 0.07, 0], [-0.04, 0.06, 0], [-0.28, 0.07, 0], [-0.36, 0.08, 0],
    ]),
    quatTrack('elbowL', wt, [
      [0.26, 0, 0], [0.34, 0, 0], [0.46, 0, 0], [0.58, 0, 0],
      [0.64, 0, 0], [0.54, 0, 0], [0.40, 0, 0], [0.30, 0, 0], [0.26, 0, 0],
    ]),
    quatTrack('armR', wt, [
      [0.38, -0.08, 0], [0.22, -0.07, 0], [-0.04, -0.06, 0], [-0.28, -0.07, 0],
      [-0.36, -0.08, 0], [-0.20, -0.07, 0], [0.05, -0.06, 0], [0.28, -0.07, 0], [0.38, -0.08, 0],
    ]),
    quatTrack('elbowR', wt, [
      [0.64, 0, 0], [0.54, 0, 0], [0.40, 0, 0], [0.30, 0, 0],
      [0.26, 0, 0], [0.34, 0, 0], [0.46, 0, 0], [0.58, 0, 0], [0.64, 0, 0],
    ]),
  ]);

  cachedClips = { idle: idleClip, walk: walkClip };
  return cachedClips;
}

/**
 * Build a stylized, articulated human character with AnimationMixer Idle/Walk blending.
 * Supports full appearance customization (skin, hair, hairStyle, top, topStyle, bottom,
 * shoes, accessory, accessoryColor, heightScale).
 */
export function buildPerson(rawLook = {}) {
  const look = {
    skin: rawLook.skin ?? SKINS[1],
    hair: rawLook.hair ?? HAIR_COLORS[0],
    hairStyle: rawLook.hairStyle ?? 'short',
    top: rawLook.top ?? rawLook.shirt ?? SHIRTS[0],
    topStyle: rawLook.topStyle ?? 'jacket',
    bottom: rawLook.bottom ?? rawLook.pants ?? PANTS[0],
    shoes: rawLook.shoes ?? SHOE_COLORS[0],
    accessory: rawLook.accessory ?? 'none',
    accessoryColor: rawLook.accessoryColor ?? 0x353b42,
    heightScale: rawLook.heightScale ?? 1.0,
  };

  const root = new THREE.Group();
  root.name = 'person';

  // Per-character materials (enables smooth individual opacity fading for NPCs)
  const skinMat = makeMat(look.skin, { roughness: 0.62, metalness: 0.0 });
  const topMat = makeMat(look.top, { roughness: 0.86, metalness: 0.02 });
  const topAccentMat = makeMat(new THREE.Color(look.top).multiplyScalar(0.76).getHex(), { roughness: 0.82, metalness: 0.05 });
  const bottomMat = makeMat(look.bottom, { roughness: 0.88, metalness: 0.01 });
  const hairMat = makeMat(look.hair, { roughness: 0.56, metalness: 0.04 });
  const shoeMat = makeMat(look.shoes, { roughness: 0.72, metalness: 0.05 });
  const soleMat = makeMat(0xdfddd6, { roughness: 0.92, metalness: 0.0 });
  const beltMat = makeMat(0x25211e, { roughness: 0.45, metalness: 0.25 });
  const eyeMat = makeMat(0x1b1918, { roughness: 0.25, metalness: 0.1 });
  const metalMat = makeMat(0x9ca4ad, { roughness: 0.32, metalness: 0.8 });
  const accMat = makeMat(look.accessoryColor, { roughness: 0.78, metalness: 0.06 });

  const characterMaterials = [
    skinMat, topMat, topAccentMat, bottomMat, hairMat, shoeMat, soleMat, beltMat, eyeMat, metalMat, accMat,
  ];

  // Layered ground contact shadows (ambient core + directional offset shadow)
  const shadowTex = getShadowTexture();
  const shadowCoreMat = new THREE.MeshBasicMaterial({
    map: shadowTex, transparent: true, opacity: 0.58, depthWrite: false,
  });
  const shadowCore = new THREE.Mesh(GEO.shadowCore, shadowCoreMat);
  shadowCore.position.set(0, 0, 0.018);
  shadowCore.renderOrder = -2;
  root.add(shadowCore);

  const shadowCastMat = new THREE.MeshBasicMaterial({
    map: shadowTex, transparent: true, opacity: 0.28, depthWrite: false,
  });
  const shadowCast = new THREE.Mesh(GEO.shadowCast, shadowCastMat);
  shadowCast.position.set(-0.22, 0.34, 0.016);
  shadowCast.rotation.z = 0.55;
  shadowCast.renderOrder = -3;
  root.add(shadowCast);

  // Scaled rig root so feet always stay anchored at z = 0
  const rig = new THREE.Group();
  rig.scale.setScalar(look.heightScale);
  root.add(rig);

  // Hips / pelvis root bone
  const hips = new THREE.Group();
  hips.name = 'hips';
  hips.position.set(0, 0, 0.89);
  rig.add(hips);

  const pelvisMesh = new THREE.Mesh(GEO.pelvis, bottomMat);
  pelvisMesh.position.set(0, 0, 0.02);
  hips.add(pelvisMesh);

  const beltMesh = new THREE.Mesh(GEO.belt, beltMat);
  beltMesh.position.set(0, 0, 0.085);
  hips.add(beltMesh);

  // Spine / torso
  const spine = new THREE.Group();
  spine.name = 'spine';
  spine.position.set(0, 0, 0.08);
  hips.add(spine);

  const torsoMesh = new THREE.Mesh(GEO.torso, topMat);
  torsoMesh.position.set(0, 0, -0.02);
  spine.add(torsoMesh);

  if (look.topStyle === 'jacket') {
    const collar = new THREE.Mesh(GEO.collar, topAccentMat);
    collar.position.set(0, 0, 0.495);
    spine.add(collar);
    const zipper = new THREE.Mesh(GEO.zipper, metalMat);
    zipper.position.set(0, 0.118, 0.23);
    spine.add(zipper);
  } else if (look.topStyle === 'hoodie') {
    const hood = new THREE.Mesh(GEO.hood, topAccentMat);
    hood.position.set(0, -0.08, 0.46);
    spine.add(hood);
  } else {
    const collar = new THREE.Mesh(GEO.collar, skinMat);
    collar.position.set(0, 0, 0.485);
    spine.add(collar);
  }

  // Accessories
  if (look.accessory === 'backpack') {
    const pack = new THREE.Mesh(GEO.backpackBody, accMat);
    pack.position.set(0, -0.175, 0.27);
    spine.add(pack);
    const pocket = new THREE.Mesh(GEO.backpackPocket, beltMat);
    pocket.position.set(0, -0.245, 0.19);
    spine.add(pocket);
    for (const sx of [-0.11, 0.11]) {
      const strap = new THREE.Mesh(GEO.backpackStrap, beltMat);
      strap.position.set(sx, 0.11, 0.29);
      strap.rotation.x = 0.08;
      spine.add(strap);
    }
  } else if (look.accessory === 'crossbody') {
    const bag = new THREE.Mesh(GEO.crossbodyBag, accMat);
    bag.position.set(0.19, -0.02, 0.05);
    spine.add(bag);
    const strap = new THREE.Mesh(GEO.crossbodyStrap, beltMat);
    strap.position.set(0, 0.02, 0.25);
    strap.rotation.y = 0.62;
    spine.add(strap);
  }

  // Neck + sculpted head
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, 0, 0.50);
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
  head.add(earL, earR);

  const nose = new THREE.Mesh(GEO.nose, skinMat);
  nose.position.set(0, 0.122, 0.156);
  head.add(nose);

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
    rim.position.set(0, 0.0, 0.218);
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

  // Arms (left / right)
  const buildArm = (side, name) => {
    const sign = side === 'L' ? -1 : 1;
    const arm = new THREE.Group();
    arm.name = name;
    arm.position.set(sign * 0.222, 0, 0.435);
    spine.add(arm);

    const shoulder = new THREE.Mesh(GEO.shoulderJoint, topMat);
    arm.add(shoulder);
    arm.add(new THREE.Mesh(GEO.upperArm, topMat));

    const elbow = new THREE.Group();
    elbow.name = `elbow${side}`;
    elbow.position.set(0, 0, -0.275);
    arm.add(elbow);

    elbow.add(new THREE.Mesh(GEO.elbowJoint, look.topStyle === 'tshirt' ? skinMat : topMat));
    elbow.add(new THREE.Mesh(GEO.forearm, look.topStyle === 'tshirt' ? skinMat : topMat));

    const hand = new THREE.Mesh(GEO.hand, skinMat);
    hand.position.set(0, 0.008, -0.272);
    elbow.add(hand);

    return arm;
  };
  const armL = buildArm('L', 'armL');
  const armR = buildArm('R', 'armR');

  // Legs (left / right)
  const buildLeg = (side, name) => {
    const sign = side === 'L' ? -1 : 1;
    const leg = new THREE.Group();
    leg.name = name;
    leg.position.set(sign * 0.098, 0, 0);
    hips.add(leg);

    leg.add(new THREE.Mesh(GEO.thigh, bottomMat));

    const knee = new THREE.Group();
    knee.name = `knee${side}`;
    knee.position.set(0, 0, -0.43);
    leg.add(knee);

    knee.add(new THREE.Mesh(GEO.kneeJoint, bottomMat));
    knee.add(new THREE.Mesh(GEO.calf, bottomMat));

    const ankle = new THREE.Group();
    ankle.name = `ankle${side}`;
    ankle.position.set(0, 0, -0.375);
    knee.add(ankle);

    ankle.add(new THREE.Mesh(GEO.ankle, bottomMat));

    const shoeUpper = new THREE.Mesh(GEO.shoeUpper, shoeMat);
    shoeUpper.position.set(0, 0.048, -0.025);
    const shoeSole = new THREE.Mesh(GEO.shoeSole, soleMat);
    shoeSole.position.set(0, 0.048, -0.072);
    ankle.add(shoeUpper, shoeSole);

    return leg;
  };
  const legL = buildLeg('L', 'legL');
  const legR = buildLeg('R', 'legR');

  // Real AnimationMixer with Idle + Walk clips blended by velocity.
  const mixer = new THREE.AnimationMixer(rig);
  const clips = getCharacterClips();
  const idleAction = mixer.clipAction(clips.idle);
  const walkAction = mixer.clipAction(clips.walk);
  idleAction.play();
  walkAction.play();
  idleAction.setEffectiveWeight(1);
  walkAction.setEffectiveWeight(0);

  // Store metadata on root for animation, fading, and backwards compatibility.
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
    actions: { idle: idleAction, walk: walkAction },
    shadowCore,
    shadowCast,
    shadowCoreMat,
    shadowCastMat,
    materials: characterMaterials,
    walkWeight: 0,
    opacity: 1,
    look,
  };

  return root;
}

/** Generate a deterministic, varied urban pedestrian look for NPC index `i`. */
export function npcLookFor(index) {
  const hash = (k) => ((index * 2654435761 + k * 97531) >>> 0);
  const pick = (arr, k) => arr[hash(k) % arr.length];
  const topStyle = pick(TOP_STYLES, 5);
  const hairStyle = pick(HAIR_STYLES, 7);
  const accRoll = hash(11) % 10;
  const accessory = accRoll < 3 ? 'backpack' : accRoll < 5 ? 'crossbody' : 'none';
  return {
    skin: pick(SKINS, 1),
    hair: pick(HAIR_COLORS, 2),
    hairStyle,
    top: pick(SHIRTS, 3),
    topStyle,
    bottom: pick(PANTS, 4),
    shoes: pick(SHOE_COLORS, 6),
    accessory,
    accessoryColor: pick([0x2d3238, 0x4c4239, 0x2f3e44, 0x5c3633], 13),
    heightScale: 0.94 + ((hash(17) % 13) / 100), // natural 1.63m - 1.85m range
  };
}

/**
 * Smoothly advance the character's AnimationMixer and cross-fade between Idle and Walk.
 * `targetWalk`: 0 (idle) to 1 (full stride).
 * `cadence`: playback speed multiplier (scales smoothly with walking speed).
 */
export function updateCharacterAnimation(person, dt, targetWalk, cadence = 1.0) {
  const u = person?.userData;
  if (!u?.mixer) return;
  const rate = 1 - Math.exp(-8.5 * Math.max(0, dt));
  u.walkWeight += (targetWalk - u.walkWeight) * rate;
  const w = Math.max(0, Math.min(1, u.walkWeight));
  u.actions.idle.setEffectiveWeight(1 - w);
  u.actions.walk.setEffectiveWeight(w);
  u.actions.walk.timeScale = Math.max(0.55, Math.min(1.65, cadence));
  u.mixer.update(dt);
}

/** Apply smooth overall opacity (used for NPC spawn/despawn, horizon & close-camera fading). */
export function setPersonOpacity(person, opacity) {
  const u = person?.userData;
  if (!u?.materials) return;
  const clamped = Math.max(0, Math.min(1, opacity));
  if (Math.abs((u.opacity ?? 1) - clamped) < 0.015) return;
  u.opacity = clamped;
  const isTransparent = clamped < 0.985;
  for (const m of u.materials) {
    if (m.transparent !== isTransparent) {
      m.transparent = isTransparent;
      m.depthWrite = !isTransparent;
      m.needsUpdate = true;
    }
    m.opacity = clamped;
  }
  if (u.shadowCoreMat) u.shadowCoreMat.opacity = 0.58 * clamped;
  if (u.shadowCastMat) u.shadowCastMat.opacity = 0.28 * clamped;
}

/** Dispose all per-character materials cleanly (shared geometries stay alive). */
export function disposePerson(person) {
  const u = person?.userData;
  if (u?.mixer) u.mixer.stopAllAction();
  if (u?.materials) u.materials.forEach((m) => m.dispose());
  u?.shadowCoreMat?.dispose?.();
  u?.shadowCastMat?.dispose?.();
}

/** Legacy-compatible simple pose function (delegates to mixer when present). */
export function poseWalk(person, phase, amount) {
  const u = person?.userData;
  if (u?.actions?.walk) {
    u.actions.idle.setEffectiveWeight(1 - amount);
    u.actions.walk.setEffectiveWeight(amount);
    u.actions.walk.time = (phase / (Math.PI * 2)) % u.actions.walk.getClip().duration;
    u.mixer.update(0);
    return;
  }
  const swing = Math.sin(phase) * 0.7 * amount;
  if (u?.legL) u.legL.rotation.x = swing;
  if (u?.legR) u.legR.rotation.x = -swing;
  if (u?.armL) u.armL.rotation.x = -swing * 0.8;
  if (u?.armR) u.armR.rotation.x = swing * 0.8;
}
