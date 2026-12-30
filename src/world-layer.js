// Draws people inside the MapillaryJS photo view using Three.js.
// MapillaryJS owns the canvas and the camera; we are called every frame.
// Mapillary coordinates: x = east, y = north, z = up, in metres.
import * as THREE from 'three';
import { geodeticToEnu, RenderPass } from 'mapillary-js';
import { poseWalk } from './person.js';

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
    this.ground = 0; // altitude of the street, metres
    this.entities = []; // { object, x, y, heading, moving, phase, visible }
    this.clock = new THREE.Clock();
  }

  add(entity) {
    this.entities.push(entity);
    entity.walkAmount = 0;
    this.scene?.add(entity.object);
  }

  onAdd(viewer, reference, context) {
    this.viewer = viewer;
    this.reference = reference;
    this.renderer = new THREE.WebGLRenderer({ canvas: viewer.getCanvas(), context });
    this.renderer.autoClear = false;
    this.camera = new THREE.Camera();
    this.camera.matrixAutoUpdate = false;
    this.scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(1, -1, 2);
    this.scene.add(sun, new THREE.AmbientLight(0xffffff, 1.5));
    this.entities.forEach((e) => this.scene.add(e.object));
    this.clock.start();
  }

  onReference(viewer, reference) {
    this.reference = reference;
  }

  render(context, viewMatrix, projectionMatrix) {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.onTick?.(dt);

    const r = this.reference;
    const [ex, ey, ez] = geodeticToEnu(
      this.origin.lng, this.origin.lat, this.ground, r.lng, r.lat, r.alt,
    );
    for (const e of this.entities) {
      e.object.visible = e.visible !== false;
      if (!e.object.visible) continue;
      e.object.position.set(ex + e.x, ey + e.y, ez);
      e.object.rotation.z = -(e.heading * Math.PI) / 180;
      const target = e.moving ? 1 : 0;
      e.walkAmount += (target - e.walkAmount) * Math.min(1, dt * 8);
      if (e.moving) e.phase += dt * 7;
      poseWalk(e.object, e.phase, e.walkAmount);
    }

    this.camera.matrix.fromArray(viewMatrix).invert();
    this.camera.updateMatrixWorld(true);
    this.camera.projectionMatrix.fromArray(projectionMatrix);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // MapillaryJS only draws when something changes. People move, so ask
    // for another frame. (The browser pauses this when the tab is hidden.)
    this.viewer.triggerRerender();
  }

  onRemove() {
    this.scene.traverse((o) => o.geometry?.dispose?.());
    this.renderer.dispose();
  }
}
