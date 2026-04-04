import * as THREE from 'three';
import { scene } from './renderer.js';
import { state } from './state.js';
import { BLOOM_STRENGTH_DAY, BLOOM_STRENGTH_NIGHT, CITY_SIZE, WORLD_SCALE } from './constants.js';

// Reusable Color objects to avoid per-frame allocations
const _nightColor = new THREE.Color(0x05030f);
const _sunsetColor = new THREE.Color(0xFFA062);
const _dayColor = new THREE.Color(0x87ceeb);
const _nightZenith = new THREE.Color(0x020108);
const _sunsetZenith = new THREE.Color(0x6B3A7A);
const _dayZenith = new THREE.Color(0x1a4a8a);
const _tmpSkyColor = new THREE.Color();
const _tmpZenithColor = new THREE.Color();
const _tmpSunNorm = new THREE.Vector3();
const _cloudNight = new THREE.Color(0x1a1a2a);
const _cloudSunset = new THREE.Color(0xFFAA77);
const _cloudDay = new THREE.Color(0xFFEEDD);
const _tmpCloudColor = new THREE.Color();
const _windowGlowColor = new THREE.Color(0xFFCC66);

export function updateDayNight(dt) {
  // 60 real seconds = 1 game day
  state.gameTime += dt / 60;
  if (state.gameTime >= 1) state.gameTime -= 1;

  const t = state.gameTime;

  // Sun orbit
  const sunAngle = t * Math.PI * 2 - Math.PI / 2;
  const sunY = Math.sin(sunAngle) * 120 * WORLD_SCALE;
  const sunXZ = Math.cos(sunAngle) * 150 * WORLD_SCALE;
  state.sun.position.set(sunXZ, Math.max(sunY, -20), 80 * WORLD_SCALE);
  state.sun.intensity = Math.max(0, Math.min(1.5, sunY / (60 * WORLD_SCALE)));

  let skyColor;
  if (t < 0.2 || t > 0.8) {
    skyColor = _tmpSkyColor.copy(_nightColor);
  } else if (t < 0.3) {
    const f = (t - 0.2) / 0.1;
    skyColor = _tmpSkyColor.copy(_nightColor).lerp(_sunsetColor, f);
  } else if (t < 0.4) {
    const f = (t - 0.3) / 0.1;
    skyColor = _tmpSkyColor.copy(_sunsetColor).lerp(_dayColor, f);
  } else if (t < 0.6) {
    skyColor = _tmpSkyColor.copy(_dayColor);
  } else if (t < 0.7) {
    const f = (t - 0.6) / 0.1;
    skyColor = _tmpSkyColor.copy(_dayColor).lerp(_sunsetColor, f);
  } else {
    const f = (t - 0.7) / 0.1;
    skyColor = _tmpSkyColor.copy(_sunsetColor).lerp(_nightColor, f);
  }

  scene.fog.color = skyColor;

  const isNight = (t < 0.2 || t > 0.8);

  // ── Fog density — thicker at night, clearer during day ──────────────
  const fogDayDensity = 0.0004;
  const fogNightDensity = 0.0007;
  const fogTarget = isNight ? fogNightDensity : fogDayDensity;
  scene.fog.density += (fogTarget - scene.fog.density) * dt * 2;

  // ── Sky Dome ──────────────────────────────────────────────────────────
  if (state.skyDomeMaterial) {
    state.skyDomeMaterial.uniforms.horizonColor.value.copy(skyColor);

    let zenithColor;
    if (t < 0.2 || t > 0.8) {
      zenithColor = _tmpZenithColor.copy(_nightZenith);
    } else if (t < 0.3) {
      const f = (t - 0.2) / 0.1;
      zenithColor = _tmpZenithColor.copy(_nightZenith).lerp(_sunsetZenith, f);
    } else if (t < 0.4) {
      const f = (t - 0.3) / 0.1;
      zenithColor = _tmpZenithColor.copy(_sunsetZenith).lerp(_dayZenith, f);
    } else if (t < 0.6) {
      zenithColor = _tmpZenithColor.copy(_dayZenith);
    } else if (t < 0.7) {
      const f = (t - 0.6) / 0.1;
      zenithColor = _tmpZenithColor.copy(_dayZenith).lerp(_sunsetZenith, f);
    } else {
      const f = (t - 0.7) / 0.1;
      zenithColor = _tmpZenithColor.copy(_sunsetZenith).lerp(_nightZenith, f);
    }

    state.skyDomeMaterial.uniforms.zenithColor.value.copy(zenithColor);
  }

  // ── Stars ─────────────────────────────────────────────────────────────
  if (state.starMaterial) {
    const starTarget = isNight ? 0.8 : 0;
    state.starMaterial.opacity += (starTarget - state.starMaterial.opacity) * dt * 2;
  }

  // ── Sun Mesh ──────────────────────────────────────────────────────────
  if (state.sunMesh) {
    _tmpSunNorm.copy(state.sun.position).normalize();
    state.sunMesh.position.copy(_tmpSunNorm).multiplyScalar(400 * WORLD_SCALE);
    state.sunMesh.visible = state.sun.intensity > 0.1;
  }

  // ── Moon Mesh ─────────────────────────────────────────────────────────
  if (state.moonMesh) {
    _tmpSunNorm.copy(state.sun.position).normalize();
    state.moonMesh.position.copy(_tmpSunNorm).multiplyScalar(-400 * WORLD_SCALE);
    state.moonMesh.visible = isNight;
  }

  // ── Environment Map ───────────────────────────────────────────────────
  if (state.envCanvases && state.envCubeTexture) {
    const topCanvas = state.envCanvases[2];
    const ctx = topCanvas.getContext('2d');
    const r = Math.floor(skyColor.r * 255);
    const g = Math.floor(skyColor.g * 255);
    const b = Math.floor(skyColor.b * 255);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 64, 64);
    state.envCubeTexture.needsUpdate = true;
  }

  // ── Color Correction Pass ────────────────────────────────────────────
  if (state.colorPass) {
    // Night: slightly more contrast and less saturation for moody feel
    // Day: vibrant saturated look
    const contrastTarget = isNight ? 1.12 : 1.08;
    const satTarget = isNight ? 1.05 : 1.18;
    const brightTarget = isNight ? 0.95 : 1.02;
    const u = state.colorPass.uniforms;
    u.contrast.value += (contrastTarget - u.contrast.value) * dt * 2;
    u.saturation.value += (satTarget - u.saturation.value) * dt * 2;
    u.brightness.value += (brightTarget - u.brightness.value) * dt * 2;
  }

  // ── Ocean Water ───────────────────────────────────────────────────────
  if (state.oceanMaterial) {
    state.oceanMaterial.uniforms.skyColor.value.copy(skyColor);
    _tmpSunNorm.copy(state.sun.position).normalize();
    state.oceanMaterial.uniforms.sunDirection.value.copy(_tmpSunNorm);
  }

  // ── Ambient ───────────────────────────────────────────────────────────
  const ambientTarget = isNight ? 0.08 : 0.6;
  state.ambient.intensity += (ambientTarget - state.ambient.intensity) * dt * 2;

  // ── Bloom ─────────────────────────────────────────────────────────────
  if (state.bloomPass) {
    const bloomTarget = isNight ? BLOOM_STRENGTH_NIGHT : BLOOM_STRENGTH_DAY;
    state.bloomPass.strength += (bloomTarget - state.bloomPass.strength) * dt * 1.5;
  }

  // ── Street lights ─────────────────────────────────────────────────────
  const lightTarget = isNight ? 1.0 : 0.2;
  for (const sl of state.streetLights) {
    if (sl.destroyed) continue;
    sl.pointLight.intensity += (lightTarget - sl.pointLight.intensity) * dt * 2;
  }
  // Shared bulb material — animate once instead of per-bulb
  if (state.bulbMat) {
    state.bulbMat.emissiveIntensity += (lightTarget - state.bulbMat.emissiveIntensity) * dt * 2;
  }

  // ── Neon ──────────────────────────────────────────────────────────────
  const neonIntensity = isNight
    ? 3.5 + Math.sin(state.elapsedTime * 3) * 0.5
    : 0.5;
  for (const pl of state.neonPointLights) {
    pl.intensity += (neonIntensity - pl.intensity) * dt * 4;
  }

  // ── Building window glow ──────────────────────────────────────────────
  const glowTarget = isNight ? 0.3 : 0;
  for (const mesh of state.buildingMeshes) {
    if (Array.isArray(mesh.material)) {
      for (const mat of mesh.material) {
        if (mat.emissiveIntensity !== undefined) {
          // Ensure emissive color is warm yellow, not black (black * intensity = black)
          if (mat.emissive && mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0) {
            mat.emissive.copy(_windowGlowColor);
          }
          mat.emissiveIntensity += (glowTarget - mat.emissiveIntensity) * dt;
        }
      }
    }
  }
}

export function updateClouds(dt) {
  const t = state.gameTime;
  const isNight = (t < 0.2 || t > 0.8);

  let cloudColor;
  if (isNight) {
    cloudColor = _tmpCloudColor.copy(_cloudNight);
  } else if (t < 0.3 || t > 0.7) {
    cloudColor = _tmpCloudColor.copy(_cloudSunset);
  } else {
    cloudColor = _tmpCloudColor.copy(_cloudDay);
  }

  for (const cloud of state.clouds) {
    cloud.mesh.position.x += cloud.speed * dt;
    if (cloud.mesh.position.x > CITY_SIZE) {
      cloud.mesh.position.x = -CITY_SIZE;
    }
    if (cloud.material) {
      cloud.material.color.lerp(cloudColor, dt * 2);
    }
  }
}
