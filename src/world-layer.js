// Draws the player and NPCs inside the MapillaryJS photo view using Three.js.
// MapillaryJS owns the canvas and the camera; we are called every frame.
// Coordinates: metres, x = east, y = north, z = up.
//
// Rendering & occlusion note:
// MapillaryJS 4.1.2's ICustomRenderer only supports RenderPass.Opaque and
// draws street photography as a background layer; per-pixel depth occlusion
// against cars/walls inside the photo is NOT natively supported.
// To integrate characters convincingly without heavy ML depth estimation:
//   - Characters occlude EACH OTHER accurately via standard WebGL depth testing.
//   - Layered radial + directional contact shadows ground every shoe sole on z = 0.
//   - Distance-based horizon fade & spawn/despawn fade soften far edges.
//   - Warm key + cool sky hemisphere + cool rim light separate silhouettes cleanly.
import * as THREE from 'three';
import { geodeticToEnu, RenderPass } from 'mapillary-js';
import { disposePerson, poseWalk, setPersonOpacity, updateCharacterAnimation } from './person.js';

// Pre-allocated scratch helpers (zero GC inside per-frame render loop).
const _invView = new THREE.Matrix4();

export class WorldLayer {
  /**
   * origin: { lng, lat }. Entity positions are metres from here.
   * onTick(dtSeconds): game logic, called once per frame before drawing.
   */
  constructor({ origin, onTick }) {
    this.id = 'world-layer';
    this.renderPass = RenderPass.Opaque;
    this.origin = origin;
    this.onTick = onTick;
    this.ground = 0; // estimated altitude of the street, metres
    this.entities = [];
    this.clock = new THREE.Clock();
  }

  add(entity) {
    this.entities.push(entity);
    entity.walkAmount = 0;
    this.scene?.add(entity.object);
  }

  setOrigin(origin) {
    this.origin = origin;
  }

  onAdd(viewer, reference, context) {
    this.viewer = viewer;
    this.reference = reference;
    this.renderer = new THREE.WebGLRenderer({ canvas: viewer.getCanvas(), context });
    this.renderer.autoClear = false;
    this.camera = new THREE.Camera();
    this.camera.matrixAutoUpdate = false;
    this.scene = new THREE.Scene();

    // Balanced 3-point urban daylight lighting rig (warm key, cool sky/ground bounce, subtle rim).
    const hemi = new THREE.HemisphereLight(0xd4e6fa, 0x6c6862, 1.35);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1dc, 1.85);
    sun.position.set(1.6, -1.2, 2.8);
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0xbdd8f8, 0.72);
    rim.position.set(-1.5, 1.9, 1.3);
    this.scene.add(rim);

    this.entities.forEach((e) => this.scene.add(e.object));
    this.clock.start();
  }

  onReference(viewer, reference) {
    this.reference = reference;
  }

  render(context, viewMatrix, projectionMatrix) {
    if (!this.scene || !this.renderer) return;
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.onTick?.(dt);

    const r = this.reference;
    const [ex, ey, ez] = geodeticToEnu(
      this.origin.lng, this.origin.lat, this.ground, r.lng, r.lat, r.alt,
    );

    for (let i = 0; i < this.entities.length; i += 1) {
      const e = this.entities[i];
      const opacity = e.opacity ?? 1;
      const shouldShow = e.visible !== false && opacity > 0.02;
      e.object.visible = shouldShow;
      if (!shouldShow) continue;

      e.object.position.set(ex + e.x, ey + e.y, ez);
      e.object.rotation.z = -(e.heading * Math.PI) / 180;

      // Drive skeletal AnimationMixer cross-fade if present, else fallback poseWalk.
      if (e.object.userData?.mixer) {
        const speedRatio = e.speedRatio ?? (e.moving ? 1 : 0);
        const cadence = e.cadence ?? 1.0;
        updateCharacterAnimation(e.object, dt, speedRatio, cadence);
      } else {
        const target = e.moving ? 1 : 0;
        e.walkAmount += (target - e.walkAmount) * Math.min(1, dt * 8);
        if (e.moving) e.phase += dt * 7;
        poseWalk(e.object, e.phase, e.walkAmount);
      }

      if (e.fadeable !== false) {
        setPersonOpacity(e.object, opacity);
      }
    }

    _invView.fromArray(viewMatrix).invert();
    this.camera.matrix.copy(_invView);
    this.camera.updateMatrixWorld(true);
    this.camera.projectionMatrix.fromArray(projectionMatrix);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // MapillaryJS only draws when something changes; keep rendering smoothly for live animation.
    this.viewer.triggerRerender();
  }

  onRemove() {
    this.entities.forEach((e) => disposePerson(e.object));
    this.scene?.clear();
    this.renderer?.dispose();
  }
}
