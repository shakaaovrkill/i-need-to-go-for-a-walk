// Single-companion Three.js custom renderer inside MapillaryJS 4.1.2.
//
// Audited coordinate pipeline:
//   - MapillaryJS supplies `reference = { lng, lat, alt }`, `viewMatrix`, and `projectionMatrix`
//     in topocentric ENU metres relative to `reference` (+x = East, +y = North, +z = Up).
//   - `origin` is fixed to the starting image's `{ lng, lat }` and `groundAltitude` is the
//     estimated street elevation (`image.computedAltitude - cameraHeight`).
//   - `geodeticToEnu(origin.lng, origin.lat, groundAltitude, r.lng, r.lat, r.alt)` converts
//     our world origin ONCE into `reference` ENU; `localToReferenceEnu()` adds the companion's
//     local `{ x, y, z }` offset in metres without double-transforming.
//   - `bearingToYawRad(heading)` converts clockwise-from-North degrees to right-handed +Z yaw.
//
// Note on occlusion:
// MapillaryJS 4.1.2 ICustomRenderer only supports RenderPass.Opaque and renders the street
// photograph as a backdrop; native per-pixel occlusion behind photo cars/walls does not occur.
// Grounding is reinforced via layered contact shadows and 3-point urban daylight lighting.
import * as THREE from 'three';
import { geodeticToEnu, RenderPass } from 'mapillary-js';
import { bearingToYawRad, localToReferenceEnu } from './geo.js';
import { disposePerson, setShadowDetail, updateCompanionAnimation } from './person.js';

const _invView = new THREE.Matrix4();

export class WorldLayer {
  constructor({ origin, companion, onTick }) {
    this.id = 'companion-world-layer';
    this.renderPass = RenderPass.Opaque;
    this.origin = origin;
    this.companion = companion;
    this.onTick = onTick;
    this.groundAltitude = 0;
    this.clock = new THREE.Clock();
    this.pose = {
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      walkWeight: 0,
      stridePhase: 0,
      gesture: null,
      turnBank: 0,
      visible: true,
    };
  }

  onAdd(viewer, reference, context) {
    this.viewer = viewer;
    this.reference = reference;
    this.renderer = new THREE.WebGLRenderer({ canvas: viewer.getCanvas(), context });
    this.renderer.autoClear = false;
    this.camera = new THREE.Camera();
    this.camera.matrixAutoUpdate = false;
    this.scene = new THREE.Scene();

    // Balanced 3-point urban daylight lighting rig (warm sun key, cool sky/asphalt bounce, crisp rim).
    const hemi = new THREE.HemisphereLight(0xd8e9fc, 0x6f6a62, 1.38);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1dc, 1.9);
    sun.position.set(1.6, -1.2, 2.9);
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0xc2dcfb, 0.78);
    rim.position.set(-1.6, 2.0, 1.35);
    this.scene.add(rim);

    if (this.companion) this.scene.add(this.companion);
    this.clock.start();
  }

  onReference(viewer, reference) {
    this.reference = reference;
  }

  setShadowMode(layered) {
    if (this.companion) setShadowDetail(this.companion, layered);
  }

  render(context, viewMatrix, projectionMatrix) {
    if (!this.scene || !this.renderer || !this.reference) return;
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.onTick?.(dt);

    if (this.companion) {
      this.companion.visible = this.pose.visible !== false;
      if (this.companion.visible) {
        const originEnu = geodeticToEnu(
          this.origin.lng,
          this.origin.lat,
          this.groundAltitude,
          this.reference.lng,
          this.reference.lat,
          this.reference.alt,
        );
        const [ex, ey, ez] = localToReferenceEnu(originEnu, this.pose);
        this.companion.position.set(ex, ey, ez);
        this.companion.rotation.z = bearingToYawRad(this.pose.heading);

        if (this.companion.userData?.mixer) {
          updateCompanionAnimation(this.companion, dt, {
            walkWeight: this.pose.walkWeight,
            stridePhase: this.pose.stridePhase,
            gesture: this.pose.gesture,
            turnBank: this.pose.turnBank,
          });
        }
      }
    }

    _invView.fromArray(viewMatrix).invert();
    this.camera.matrix.copy(_invView);
    this.camera.updateMatrixWorld(true);
    this.camera.projectionMatrix.fromArray(projectionMatrix);

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // Keep rendering smoothly so idle breathing, walking stride, and gestures stay alive.
    this.viewer.triggerRerender();
  }

  onRemove() {
    if (this.companion) disposePerson(this.companion);
    this.scene?.clear();
    this.renderer?.dispose();
  }
}
