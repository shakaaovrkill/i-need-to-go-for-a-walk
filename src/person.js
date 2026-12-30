// A simple person made of boxes, with a walking animation.
// Placeholder until a real rigged model arrives (PLAN.md phase 3).
// Metres. x = east, y = north, z = up. The person faces +y (north).
import * as THREE from 'three';

// Shared by every person, so 10 NPCs cost almost nothing extra.
const geo = {
  leg: new THREE.BoxGeometry(0.15, 0.16, 0.85).translate(0, 0, -0.425),
  arm: new THREE.BoxGeometry(0.1, 0.1, 0.62).translate(0, 0, -0.31),
  torso: new THREE.BoxGeometry(0.42, 0.22, 0.62),
  head: new THREE.SphereGeometry(0.125, 12, 8),
  nose: new THREE.BoxGeometry(0.05, 0.05, 0.05),
  shadow: new THREE.CircleGeometry(0.45, 20),
};
const materials = new Map();
function material(color) {
  if (!materials.has(color)) {
    materials.set(color, new THREE.MeshLambertMaterial({ color }));
  }
  return materials.get(color);
}
const shadowMaterial = new THREE.MeshBasicMaterial({
  color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false,
});

export const SHIRTS = [0xd9534f, 0x3b82c4, 0x4caf50, 0xf0ad4e, 0x8e5cc4, 0xeeeeee, 0x2d2d2d, 0x20a39e];
export const PANTS = [0x223355, 0x3a3a3a, 0x5c4a32, 0x1f2d3d];
export const SKINS = [0xf1c8a5, 0xd9a47a, 0xb97a4f, 0x8d5a3a, 0x5e3a24];

/** Returns a Group with named limbs (legL, legR, armL, armR) for posing. */
export function buildPerson({ shirt, pants, skin }) {
  const person = new THREE.Group();
  const add = (geometry, mat, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    person.add(mesh);
    return mesh;
  };
  const shadow = add(geo.shadow, shadowMaterial, 0, 0, 0.02);
  shadow.renderOrder = -1;
  person.userData.legL = add(geo.leg, material(pants), -0.1, 0, 0.88);
  person.userData.legR = add(geo.leg, material(pants), 0.1, 0, 0.88);
  add(geo.torso, material(shirt), 0, 0, 1.19);
  person.userData.armL = add(geo.arm, material(shirt), -0.28, 0, 1.48);
  person.userData.armR = add(geo.arm, material(shirt), 0.28, 0, 1.48);
  add(geo.head, material(skin), 0, 0, 1.63);
  add(geo.nose, material(skin), 0, 0.12, 1.62); // shows which way it faces
  return person;
}

/** Swing limbs. phase grows while walking; amount is 0 (idle) to 1. */
export function poseWalk(person, phase, amount) {
  const swing = Math.sin(phase) * 0.7 * amount;
  const { legL, legR, armL, armR } = person.userData;
  legL.rotation.x = swing;
  legR.rotation.x = -swing;
  armL.rotation.x = -swing * 0.8;
  armR.rotation.x = swing * 0.8;
}
