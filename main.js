import * as THREE from 'three';
import { initRenderer, renderer, scene, camera, composer } from './renderer.js';
import { state } from './state.js';
import { setupLighting, createCity, createRamps, createOceanAndBeach, createPalmTrees, createClouds, createSkyDome, createMoneyPickups, createGunStore, createTrafficLights, updateTrafficLights, createMountains } from './city.js';
import { createPlayer, createNPCs, createGangNPCs } from './characters.js';
import { spawnVehicles, createTrafficCars } from './vehicles.js';
import { updateRagdoll, checkVehiclePlayerCollision, triggerRagdoll } from './physics.js';
import { updateNPCs, updateTrafficCars, updatePolice, updatePoliceOfficers, updateTanks, updateGangNPCs } from './ai.js';
import { updatePlayer, updateVehicle, handleVehicleToggle, updateMoneyPickups, updateWanted, updateDeath } from './player.js';
import { initInventory, updateInventory, fireWeapon, switchWeaponByNumber, cycleWeapon, openShopMenu, closeShopMenu, handleShopInput, updatePunchParticles } from './inventory.js';
import { initUI, updateUI, isPhoneOpen } from './ui.js';
import { initInteriors, updateInteriors } from './interiors.js';
import { initCityLife, updateCityLife } from './city-life.js';
import { createRain, updateRain } from './weather.js';
import { updateCamera } from './camera.js';
import { initHUD, updateHUD, updateMinimap } from './hud.js';
import { updateDayNight, updateClouds } from './daynight.js';
import { checkPlayerCarNpcCollision, checkCarCarCollisions, checkStreetLightCollision, updateFallingLights } from './collision.js';
import { updateNpcRagdolls } from './npc-ragdoll.js';
import { updateExplosions, setTriggerRagdoll, initExplosionPool } from './vehicle-damage.js';
import { updateHelicopter } from './helicopter.js';
import { finalizeStaticMeshes } from './geometry-merger.js';
import { SpatialGrid } from './spatial-grid.js';
import { playerBulletPool, policeBulletPool, gangBulletPool, tireSmokePool, tankShellPool, missilePool } from './object-pool.js';
import { registerSystem, runSystems, playerBulletSystem, policeBulletSystem, gangBulletSystem, tankShellSystem, missileSystem, tireSmokeSystem } from './systems.js';
import { initTouchControls, updateTouchControls } from './touch-controls.js';
import { createGroundCover, updateGrassCulling } from './city-ground.js';
import { updateElevators } from './city-buildings-downtown.js';
import { updateTimesSquareSigns } from './city-times-square.js';
import { initAudio, updateAudio } from './audio.js';
import { initQuests, updateQuests } from './quests.js';
import { initGamepad, updateGamepad, updateControlsHint } from './gamepad.js';

let clock;

function yieldFrame() {
  return new Promise(resolve => requestAnimationFrame(resolve));
}

async function init() {
  clock = new THREE.Clock();

  const bar = document.getElementById('loading-bar-inner');
  const status = document.getElementById('loading-status');

  const steps = [
    { fn: initRenderer, label: 'Initializing renderer...' },
    { fn: setupLighting, label: 'Setting up lighting...' },
    { fn: createCity, label: 'Building city...' },
    { fn: createRamps, label: 'Placing ramps...' },
    { fn: createOceanAndBeach, label: 'Creating ocean...' },
    { fn: createMountains, label: 'Building mountains...' },
    { fn: createPalmTrees, label: 'Planting trees...' },
    { fn: createGroundCover, label: 'Growing ground cover...' },
    { fn: createClouds, label: 'Generating clouds...' },
    { fn: createSkyDome, label: 'Building sky...' },
    { fn: createRain, label: 'Setting up weather...' },
    { fn: () => {
      playerBulletPool.init();
      policeBulletPool.init();
      gangBulletPool.init();
      tireSmokePool.init();
      tankShellPool.init();
      missilePool.init();
    }, label: 'Pre-allocating pools...' },
    { fn: initExplosionPool, label: 'Loading effects...' },
    { fn: createPlayer, label: 'Creating player...' },
    { fn: spawnVehicles, label: 'Spawning vehicles...' },
    { fn: createNPCs, label: 'Populating city...' },
    { fn: createGangNPCs, label: 'Spawning gangs...' },
    { fn: createTrafficCars, label: 'Adding traffic...' },
    { fn: createTrafficLights, label: 'Installing traffic lights...' },
    { fn: createMoneyPickups, label: 'Placing pickups...' },
    { fn: createGunStore, label: 'Opening stores...' },
    { fn: initInventory, label: 'Setting up inventory...' },
    { fn: initHUD, label: 'Setting up HUD...' },
    { fn: initUI, label: 'Setting up UI...' },
    { fn: () => initInteriors(scene, state), label: 'Building interiors...' },
    { fn: () => initCityLife(scene, state), label: 'Adding city life...' },
    { fn: initQuests, label: 'Setting up missions...' },
    { fn: initAudio, label: 'Initializing audio...' },
    { fn: async () => {
      state.mergedMeshes = await finalizeStaticMeshes();
    }, label: 'Optimizing geometry...' },
    { fn: async () => {
      const grid = new SpatialGrid();
      // Merged chunk meshes are NOT inserted — Three.js frustum culling
      // handles them fine since they're already chunked (~25 per material).
      const allItems = [
        ...state.buildingMeshes.filter(m => m.parent).map(m => ({ obj: m, x: m.position.x, z: m.position.z })),
        ...state.npcs.filter(n => n.mesh).map(n => ({ obj: n.mesh, x: n.x, z: n.z })),
        ...state.trafficCars.filter(c => c.mesh).map(c => ({ obj: c.mesh, x: c.x, z: c.z })),
        ...state.gangNpcs.filter(g => g.mesh).map(g => ({ obj: g.mesh, x: g.x, z: g.z })),
      ];
      for (let i = 0; i < allItems.length; i++) {
        const { obj, x, z } = allItems[i];
        grid.insert(obj, x, z);
        if (i % 100 === 99) await yieldFrame();
      }
      state.spatialGrid = grid;
    }, label: 'Building spatial grid...' },
  ];

  // +2 for the async compile and first-render steps below (geometry merge & spatial grid are already in steps)
  const total = steps.length + 2;

  for (let i = 0; i < steps.length; i++) {
    status.textContent = steps[i].label;
    bar.style.width = Math.round((i / total) * 100) + '%';
    await yieldFrame();
    await steps[i].fn();
  }

  // Batched async shader compilation with progress
  const allMeshes = [];
  scene.traverse(obj => {
    if (obj.isMesh || obj.isPoints || obj.isLine) {
      allMeshes.push(obj);
      obj.visible = false;
    }
  });

  const BATCH = 100;
  const baseWidth = steps.length / total;
  const nextWidth = (steps.length + 1) / total;

  for (let i = 0; i < allMeshes.length; i += BATCH) {
    const end = Math.min(i + BATCH, allMeshes.length);
    for (let j = i; j < end; j++) allMeshes[j].visible = true;

    const progress = Math.min(end / allMeshes.length, 1);
    status.textContent = `Compiling shaders... ${Math.round(progress * 100)}%`;
    bar.style.width = Math.round((baseWidth + progress * (nextWidth - baseWidth)) * 100) + '%';
    await yieldFrame();
    await renderer.compileAsync(scene, camera);
  }

  // ── Starting engine (1/3): wire systems & controls ─────────────────────
  status.textContent = 'Starting engine... (1/3) wiring systems...';
  bar.style.width = '96%';
  await yieldFrame();

  // Wire up triggerRagdoll for vehicle-damage.js (avoids circular import)
  setTriggerRagdoll(triggerRagdoll);

  // Mobile detection
  state.isMobile = (('ontouchstart' in window) || (navigator.maxTouchPoints > 0))
    && window.matchMedia('(pointer: coarse)').matches;
  state.inputMode = state.isMobile ? 'touch' : 'keyboard';

  // Gamepad
  initGamepad();

  // Input
  document.addEventListener('keydown', e => {
    state.keys[e.code] = true;
    // Only switch input mode on real keyboard events (not synthetic from gamepad)
    if (e.isTrusted && state.inputMode !== 'keyboard') state.inputMode = 'keyboard';
  });
  document.addEventListener('keyup', e => { state.keys[e.code] = false; });
  document.addEventListener('mousemove', e => {
    if (document.pointerLockElement) {
      state.mouse.dx += e.movementX;
      state.mouse.dy += e.movementY;
      if (state.inputMode !== 'keyboard') state.inputMode = 'keyboard';
    }
  });

  document.addEventListener('mousedown', e => {
    if (e.button === 0 && document.pointerLockElement && !state.isInVehicle && !state.isDead && !state.shopMenuOpen && !isPhoneOpen()) {
      fireWeapon();
    }
  });

  // Scroll wheel for weapon switching
  document.addEventListener('wheel', e => {
    if (!document.pointerLockElement || state.isDead || state.isInVehicle || state.shopMenuOpen) return;
    cycleWeapon(e.deltaY > 0 ? 1 : -1);
  });

  document.addEventListener('keydown', e => {
    // Shop menu intercepts input
    if (state.shopMenuOpen) {
      if (handleShopInput(e.code)) {
        e.preventDefault();
        return;
      }
    }

    // Weapon switching: 1-7 keys
    if (!state.isDead && !state.isInVehicle && !state.shopMenuOpen && !isPhoneOpen()) {
      const digitMatch = e.code.match(/^Digit([1-7])$/);
      if (digitMatch) {
        switchWeaponByNumber(parseInt(digitMatch[1]));
        return;
      }
    }

    // F key: open shop when near gun store
    if (e.code === 'KeyF' && !state.isDead && !state.isInVehicle && state.gunStore) {
      const gs = state.gunStore;
      const dx = gs.x - state.player.x, dz = gs.z - state.player.z;
      if (dx * dx + dz * dz < 25) {
        if (state.shopMenuOpen) closeShopMenu();
        else openShopMenu();
        return;
      }
    }

    if (e.code === 'KeyE' && !state.isDead && !isPhoneOpen()) handleVehicleToggle();
  });

  // ── Starting engine (2/3): staged warmup ────────────────────────────────
  // Break the first render into 4 stages with yields between each so the
  // browser never sees a single long-running frame during GPU warmup.
  state.bloomPass.enabled = false;
  state.smaaPass.enabled = false;

  // Stage 1: Render scene WITHOUT shadows (compiles geometry/material shaders)
  status.textContent = 'Starting engine... (2/3) compiling scene...';
  bar.style.width = '96%';
  await yieldFrame();
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = false;
  composer.render();
  await yieldFrame();

  // Stage 2: Render WITH shadows (generates 4096x4096 shadow map)
  status.textContent = 'Starting engine... (2/3) computing shadows...';
  bar.style.width = '97%';
  await yieldFrame();
  renderer.shadowMap.autoUpdate = true;
  renderer.shadowMap.needsUpdate = true;
  composer.render();
  await yieldFrame();

  // Stage 3: Warm up bloom shaders
  status.textContent = 'Starting engine... (2/3) initializing bloom...';
  bar.style.width = '98%';
  await yieldFrame();
  state.bloomPass.enabled = true;
  composer.render();
  await yieldFrame();

  // Stage 4: Warm up SMAA shaders
  status.textContent = 'Starting engine... (2/3) initializing anti-aliasing...';
  bar.style.width = '99%';
  await yieldFrame();
  state.smaaPass.enabled = true;
  composer.render();
  await yieldFrame();

  // ── Starting engine (3/3): launch ──────────────────────────────────────
  status.textContent = 'Starting engine... (3/3) launching...';
  bar.style.width = '100%';
  await yieldFrame();

  // Switch from loading screen to "Click to Play"
  document.getElementById('loading-container').style.display = 'none';

  if (state.isMobile) {
    // On mobile: skip pointer lock, hide overlay, init touch controls
    document.getElementById('click-overlay').style.display = 'none';
    const hint = document.getElementById('controls-hint');
    if (hint) hint.style.display = 'none';
    initTouchControls();
  } else {
    document.getElementById('play-text').style.display = '';

    // Pointer lock
    const overlay = document.getElementById('click-overlay');
    overlay.addEventListener('click', () => {
      document.querySelector('#gameCanvas').requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      overlay.style.display = document.pointerLockElement ? 'none' : 'flex';
    });

    // Fade controls hint
    setTimeout(() => {
      const hint = document.getElementById('controls-hint');
      if (hint) hint.style.opacity = '0';
    }, 5000);
  }

  // ── Register all systems ──────────────────────────────────────────────
  // Input polling (runs first so state.keys are set before gameplay reads them)
  registerSystem('gamepad', (dt) => { updateGamepad(dt); updateControlsHint(); });

  // Priority 0: Player movement (disabled while phone is open)
  registerSystem('playerMovement', (dt) => {
    if (isPhoneOpen()) return;
    if (state.isInVehicle) {
      updateVehicle(dt);
      checkPlayerCarNpcCollision();
      checkCarCarCollisions();
      checkStreetLightCollision();
    } else {
      updatePlayer(dt);
      updateRagdoll(dt);
    }
  });

  // Priority 1: Physics & collisions
  registerSystem('vehicleCollision', (dt) => checkVehiclePlayerCollision());
  registerSystem('fallingLights', (dt) => updateFallingLights(dt));
  registerSystem('npcRagdolls', (dt) => updateNpcRagdolls(dt));
  registerSystem('punchParticles', (dt) => updatePunchParticles(dt));
  registerSystem('explosions', (dt) => updateExplosions(dt));

  // Priority 2: Camera & game state
  registerSystem('camera', (dt) => updateCamera(dt));
  registerSystem('death', (dt) => updateDeath(dt));
  registerSystem('wanted', (dt) => updateWanted(dt));
  registerSystem('moneyPickups', (dt) => updateMoneyPickups(dt));
  registerSystem('inventory', (dt) => updateInventory(dt));
  registerSystem('interiors', (dt) => updateInteriors(dt));
  registerSystem('cityLife', (dt) => updateCityLife(state, dt));
  registerSystem('dayNight', (dt) => updateDayNight(dt));
  registerSystem('clouds', (dt) => updateClouds(dt));
  registerSystem('elevators', (dt) => updateElevators(dt));
  registerSystem('timesSquareSigns', (dt) => updateTimesSquareSigns(dt));
  registerSystem('quests', (dt) => updateQuests(dt));

  // Priority 3: AI systems (every 2 frames on desktop, every frame on mobile to avoid stutter)
  const aiInterval = state.isMobile ? 1 : 2;
  registerSystem('npcAI', (dt) => updateNPCs(dt), aiInterval);
  registerSystem('trafficAI', (dt) => updateTrafficCars(dt), aiInterval);
  registerSystem('trafficLights', (dt) => updateTrafficLights(dt), aiInterval);
  registerSystem('gangAI', (dt) => updateGangNPCs(dt), aiInterval);
  registerSystem('grassCulling', () => updateGrassCulling(), 3);
  registerSystem('spatialGrid', () => {
    if (state.spatialGrid) {
      for (const npc of state.npcs) {
        if (npc.mesh) state.spatialGrid.move(npc.mesh, npc.x, npc.z);
      }
      for (const car of state.trafficCars) {
        if (car.mesh) state.spatialGrid.move(car.mesh, car.x, car.z);
      }
      for (const gnpc of state.gangNpcs) {
        if (gnpc.mesh) state.spatialGrid.move(gnpc.mesh, gnpc.x, gnpc.z);
      }
      state.spatialGrid.update(camera);
      // Ensure the driven vehicle is always visible (carjacked cars leave
      // the trafficCars array but their mesh stays in the spatial grid at
      // the old cell, so the grid culls them when you drive away)
      if (state.isInVehicle && state.currentVehicle && state.currentVehicle.mesh) {
        state.currentVehicle.mesh.visible = true;
      }
    }
  }, 2);

  // Priority 4: Law enforcement AI
  registerSystem('policeCars', (dt) => updatePolice(dt));
  registerSystem('policeOfficers', (dt) => updatePoliceOfficers(dt));
  registerSystem('helicopter', (dt) => updateHelicopter(dt));
  registerSystem('tanks', (dt) => updateTanks(dt));

  // Priority 5: Projectile systems (tight loops with swap-and-pop)
  registerSystem('playerBullets', playerBulletSystem);
  registerSystem('policeBullets', policeBulletSystem);
  registerSystem('gangBullets', gangBulletSystem);
  registerSystem('tankShells', tankShellSystem);
  registerSystem('missiles', missileSystem);

  // Priority 6: Particles & effects
  registerSystem('tireSmoke', tireSmokeSystem);
  registerSystem('rain', (dt) => updateRain(dt));

  // Priority 7: Audio
  registerSystem('audio', (dt) => updateAudio(dt));

  // Priority 8: HUD & UI
  registerSystem('hud', () => updateHUD());
  registerSystem('minimap', () => updateMinimap(), 3);
  registerSystem('ui', (dt) => updateUI(dt));

  // Priority 9: Touch controls (mobile only)
  if (state.isMobile) {
    registerSystem('touchControls', () => updateTouchControls());
  }

  gameLoop();
}

function gameLoop() {
  state.rafId = requestAnimationFrame(gameLoop);

  let dt = clock.getDelta();
  if (dt > 0.05) dt = 0.05;
  state.elapsedTime += dt;

  runSystems(dt, state.frameCount);

  if (state.shootCooldown > 0) state.shootCooldown -= dt;

  if (state.gunStore && state.gunStore.icon) {
    state.gunStore.icon.rotation.y += dt * 2;
    state.gunStore.icon.position.y = 6 + Math.sin(state.elapsedTime * 2) * 0.3;
  }

  if (state.oceanMaterial) {
    state.oceanMaterial.uniforms.time.value = state.elapsedTime;
  }

  state.frameCount++;
  state.mouse.dx = 0;
  state.mouse.dy = 0;

  composer.render();
}

init();
