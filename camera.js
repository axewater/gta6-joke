import * as THREE from 'three';
import { camera } from './renderer.js';
import { state } from './state.js';

// Reusable vectors to avoid per-frame allocations
const _targetPos = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

export function updateCamera(dt) {
  state.camera.theta -= state.mouse.dx * 0.003;
  const phiMax = state.isAiming ? 1.0 : 1.4;
  state.camera.phi = Math.max(0.1, Math.min(phiMax, state.camera.phi + state.mouse.dy * 0.003));

  // Smooth aim mode camera distance transition
  const baseDist = state.isInVehicle ? 9 : 6;
  const targetDist = state.isAiming ? 3.0 : baseDist;
  state.camera.distance += (targetDist - state.camera.distance) * Math.min(8 * dt, 1);

  const target = state.isInVehicle
    ? _lookTarget.set(state.currentVehicle.x, 1.2, state.currentVehicle.z)
    : _lookTarget.set(state.player.x, state.player.y + 1.5, state.player.z);

  let theta = state.camera.theta;
  let phi = state.camera.phi;
  const dist = state.camera.distance;

  // Camera shake
  if (state.cameraShake.timer > 0) {
    state.cameraShake.timer -= dt;
    const i = state.cameraShake.intensity;
    theta += (Math.random() - 0.5) * i * 0.08;
    phi += (Math.random() - 0.5) * i * 0.04;
    state.cameraShake.intensity *= Math.pow(0.05, dt); // fast decay
    if (state.cameraShake.timer <= 0) state.cameraShake.intensity = 0;
  }

  // Ragdoll: camera spins with player tumble
  if (state.ragdoll.active) {
    theta += state.ragdoll.rotZ * dt * 0.3;
  }

  const camX = target.x + dist * Math.sin(theta) * Math.cos(phi);
  const camY = target.y + dist * Math.sin(phi);
  const camZ = target.z + dist * Math.cos(theta) * Math.cos(phi);

  _targetPos.set(camX, camY, camZ);
  const smoothing = 1 - Math.pow(0.001, dt);
  camera.position.lerp(_targetPos, smoothing);
  camera.lookAt(target);
}
