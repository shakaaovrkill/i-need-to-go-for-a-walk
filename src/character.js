// Dual-mode character loader for the single companion character.
// Supports loading a CC0 rigged GLB/glTF model (e.g. Quaternius Universal Base Characters)
// when CONFIG.characterModelUrl is configured, with automatic fallback to our high-detail
// articulated procedural companion (src/person.js).
import * as THREE from 'three';
import { CONFIG, PREF_KEYS, loadPreference, savePreference } from './config.js';
import { PLAYER_LOOK, buildPerson } from './person.js';

export function loadPlayerAppearance() {
  const saved = loadPreference(PREF_KEYS.appearance, null);
  if (!saved) return { ...PLAYER_LOOK };
  try {
    return { ...PLAYER_LOOK, ...JSON.parse(saved) };
  } catch {
    return { ...PLAYER_LOOK };
  }
}

export function savePlayerAppearance(look) {
  savePreference(PREF_KEYS.appearance, JSON.stringify(look));
}

function findClip(clips, patterns) {
  for (const pat of patterns) {
    const found = clips.find((c) => pat.test(c.name));
    if (found) return found;
  }
  return null;
}

/**
 * Load an external CC0 GLB character (e.g. Quaternius Universal Base Characters).
 * Normalises Y-up GLB coordinates to MapillaryJS Z-up ENU facing +Y (North),
 * scales accurately to real adult height in metres, and grounds feet at z = 0.
 */
export async function loadGltfCharacter(url, { heightTarget = CONFIG.walker.heightMetres } = {}) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);

  const root = new THREE.Group();
  root.name = 'companion-gltf';

  const model = gltf.scene;
  model.rotation.x = Math.PI / 2;
  root.add(model);

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);
  if (size.z > 0.01) {
    model.scale.setScalar(heightTarget / size.z);
    root.updateMatrixWorld(true);
    box.setFromObject(model);
  }
  model.position.z -= box.min.z;

  const materials = [];
  model.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      mats.forEach((m) => { if (m && !materials.includes(m)) materials.push(m); });
    }
  });

  const mixer = new THREE.AnimationMixer(model);
  const idleClip = findClip(gltf.animations, [/idle/i, /stand/i]) ?? gltf.animations[0];
  const walkClip = findClip(gltf.animations, [/walk/i, /stride/i, /run/i]) ?? idleClip;
  const actions = {
    idle: idleClip ? mixer.clipAction(idleClip) : null,
    walk: walkClip ? mixer.clipAction(walkClip) : null,
  };
  actions.idle?.play();
  actions.walk?.play();
  actions.idle?.setEffectiveWeight(1);
  actions.walk?.setEffectiveWeight(0);

  root.userData = {
    mixer,
    actions: actions.idle && actions.walk ? actions : null,
    materials,
    walkWeight: 0,
    lookWeight: 0,
    waveWeight: 0,
    source: 'gltf',
  };
  return root;
}

export async function createCompanionCharacter(appearance = loadPlayerAppearance()) {
  if (CONFIG.characterModelUrl) {
    try {
      return await loadGltfCharacter(CONFIG.characterModelUrl);
    } catch (err) {
      console.warn('[character] GLB unavailable, using built-in companion:', err?.message ?? err);
    }
  }
  return buildPerson(appearance);
}
