// Dual-mode character loader.
// Supports loading a CC0 rigged GLB/glTF model (e.g. Quaternius Universal Base Characters)
// when CONFIG.characterModelUrl is configured, with automatic fallback to our high-detail
// articulated procedural character (src/person.js).
//
// Also owns saved character appearance preferences for future customisation UI.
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
 * Attempt to load an external CC0 GLB character (e.g. Quaternius Universal Base Characters).
 * Normalises Y-up GLB coordinates into MapillaryJS's Z-up space, grounds feet at z = 0,
 * and binds Idle / Walk clips into a THREE.AnimationMixer.
 */
export async function loadGltfCharacter(url, { heightTarget = 1.72 } = {}) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);

  const root = new THREE.Group();
  root.name = 'person-gltf';

  // GLB models are Y-up facing +Z; MapillaryJS is Z-up facing +Y.
  const model = gltf.scene;
  model.rotation.x = Math.PI / 2;
  root.add(model);

  // Measure & scale to realistic adult height, grounded flush at z = 0.
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = new THREE.Vector3();
  box.getSize(size);
  if (size.z > 0.01) {
    const s = heightTarget / size.z;
    model.scale.setScalar(s);
    root.updateMatrixWorld(true);
    box.setFromObject(model);
  }
  model.position.z -= box.min.z;

  const materials = [];
  model.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = false;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      mats.forEach((m) => { if (m && !materials.includes(m)) materials.push(m); });
    }
  });

  const mixer = new THREE.AnimationMixer(model);
  const idleClip = findClip(gltf.animations, [/idle/i, /stand/i]) ?? gltf.animations[0];
  const walkClip = findClip(gltf.animations, [/walk/i, /stride/i, /run/i]) ?? idleClip;
  const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
  const walkAction = walkClip ? mixer.clipAction(walkClip) : null;
  idleAction?.play();
  walkAction?.play();
  idleAction?.setEffectiveWeight(1);
  walkAction?.setEffectiveWeight(0);

  root.userData = {
    mixer,
    actions: idleAction && walkAction ? { idle: idleAction, walk: walkAction } : null,
    materials,
    walkWeight: 0,
    opacity: 1,
    source: 'gltf',
  };
  return root;
}

/**
 * Create the player character: uses CONFIG.characterModelUrl when present and reachable,
 * otherwise cleanly uses our built-in articulated human character.
 */
export async function createPlayerCharacter(appearance = loadPlayerAppearance()) {
  if (CONFIG.characterModelUrl) {
    try {
      return await loadGltfCharacter(CONFIG.characterModelUrl);
    } catch (err) {
      console.warn('[character] Could not load GLB model, using built-in character:', err?.message ?? err);
    }
  }
  return buildPerson(appearance);
}
