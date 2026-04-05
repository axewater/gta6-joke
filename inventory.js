// ── Inventory & Weapon System ──────────────────────────────────────────
import * as THREE from 'three';
import { scene } from './renderer.js';
import { state } from './state.js';
import { playerBulletPool } from './object-pool.js';
import { commitCrime, registerCivilianKill, registerPoliceKill } from './player.js';
import { notifyKill } from './ui.js';
import { launchNpcRagdoll } from './npc-ragdoll.js';
import { SPRINT_MULT } from './constants.js';

// ── Weapon Definitions ────────────────────────────────────────────────
export const WEAPON_DEFS = {
  fist:     { name: 'FIST',     slot: 1, type: 'melee',    damage: 10,  range: 2.5,  cooldown: 0.3,  cost: 0,    icon: '\u270A', ammoName: null,       maxAmmo: Infinity, ammoCost: 0,   ammoAmount: 0,   bulletSpeed: 0,  bulletLife: 0,   spread: 0,     pellets: 1, color: 0xFFFF00, bulletSize: 0.1, explosive: false, explosionRadius: 0, gravity: 0 },
  bat:      { name: 'BAT',      slot: 2, type: 'melee',    damage: 20,  range: 3.5,  cooldown: 0.4,  cost: 100,  icon: '\uD83C\uDFCF', ammoName: null, maxAmmo: Infinity, ammoCost: 0,   ammoAmount: 0,   bulletSpeed: 0,  bulletLife: 0,   spread: 0,     pellets: 1, color: 0xFFFF00, bulletSize: 0.1, explosive: false, explosionRadius: 0, gravity: 0 },
  pistol:   { name: 'PISTOL',   slot: 3, type: 'ranged',   damage: 15,  range: 100,  cooldown: 0.25, cost: 200,  icon: '\uD83D\uDD2B', ammoName: 'rounds', maxAmmo: 50,  ammoCost: 50,  ammoAmount: 50,  bulletSpeed: 80, bulletLife: 2.0, spread: 0,     pellets: 1, color: 0xFFFF00, bulletSize: 0.1, explosive: false, explosionRadius: 0, gravity: 0 },
  shotgun:  { name: 'SHOTGUN',  slot: 4, type: 'ranged',   damage: 40,  range: 30,   cooldown: 0.8,  cost: 500,  icon: '\uD83D\uDD2B', ammoName: 'shells',  maxAmmo: 20, ammoCost: 80,  ammoAmount: 20,  bulletSpeed: 60, bulletLife: 0.6, spread: 0.2,   pellets: 5, color: 0xFF4400, bulletSize: 0.12, explosive: false, explosionRadius: 0, gravity: 0 },
  smg:      { name: 'SMG',      slot: 5, type: 'ranged',   damage: 8,   range: 60,   cooldown: 0.06, cost: 800,  icon: '\uD83D\uDD2B', ammoName: 'rounds', maxAmmo: 150, ammoCost: 100, ammoAmount: 150, bulletSpeed: 70, bulletLife: 1.5, spread: 0.08,  pellets: 1, color: 0x4488FF, bulletSize: 0.08, explosive: false, explosionRadius: 0, gravity: 0 },
  rpg:      { name: 'RPG',      slot: 6, type: 'ranged',   damage: 80,  range: 200,  cooldown: 2.0,  cost: 2000, icon: '\uD83D\uDE80', ammoName: 'rockets', maxAmmo: 5,  ammoCost: 500, ammoAmount: 5,   bulletSpeed: 30, bulletLife: 4.0, spread: 0,     pellets: 1, color: 0xFF8800, bulletSize: 0.3,  explosive: true,  explosionRadius: 8, gravity: -5 },
  grenade:  { name: 'GRENADE',  slot: 7, type: 'thrown',    damage: 60,  range: 50,   cooldown: 0.8,  cost: 50,   icon: '\uD83D\uDCA3', ammoName: 'grenades', maxAmmo: 10, ammoCost: 50, ammoAmount: 1,   bulletSpeed: 20, bulletLife: 3.0, spread: 0,     pellets: 1, color: 0x44AA44, bulletSize: 0.2,  explosive: true,  explosionRadius: 10, gravity: -15 },
};

// ── Upgrade Definitions ───────────────────────────────────────────────
export const UPGRADE_DEFS = {
  armor:       { name: 'Body Armor',   cost: 300, description: 'Adds 50 armor points' },
  sprintBoost: { name: 'Sprint Boost', cost: 400, description: '20% faster sprint (permanent)' },
  healthBoost: { name: 'Health Boost', cost: 500, description: 'Max health 150 (permanent)' },
};

// ── Pickup pools (for NPC drops) ──────────────────────────────────────
const healthPickupGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
const healthPickupMat = new THREE.MeshStandardMaterial({ color: 0x00FF00, emissive: 0x00FF00, emissiveIntensity: 0.8 });

const ammoPickupGeo = new THREE.BoxGeometry(0.5, 0.4, 0.4);
const ammoPickupMat = new THREE.MeshStandardMaterial({ color: 0xAA7744, emissive: 0xAA7744, emissiveIntensity: 0.4 });

const armorPickupGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
const armorPickupMat = new THREE.MeshStandardMaterial({ color: 0x4488FF, emissive: 0x4488FF, emissiveIntensity: 0.8 });

// Explosion effect pool
const explosionGeo = new THREE.SphereGeometry(1, 8, 8);
const explosionMat = new THREE.MeshBasicMaterial({ color: 0xFF6600, transparent: true, opacity: 0.8 });
const explosionPool = [];
for (let i = 0; i < 5; i++) {
  const m = new THREE.Mesh(explosionGeo, explosionMat.clone());
  m.visible = false;
  explosionPool.push(m);
}
let explosionsInited = false;

function initExplosionMeshes() {
  if (explosionsInited) return;
  explosionsInited = true;
  for (const m of explosionPool) scene.add(m);
}

// Active explosions tracking
const activeExplosions = [];

// Trail particles for RPG
const trailGeo = new THREE.SphereGeometry(0.1, 4, 4);
const trailMat = new THREE.MeshBasicMaterial({ color: 0xFF4400, transparent: true, opacity: 0.6 });
const trailPool = [];
for (let i = 0; i < 30; i++) {
  const m = new THREE.Mesh(trailGeo, trailMat.clone());
  m.visible = false;
  trailPool.push(m);
}
let trailInited = false;
const activeTrails = [];

function initTrailMeshes() {
  if (trailInited) return;
  trailInited = true;
  for (const m of trailPool) scene.add(m);
}

// ── Weapon Visual Meshes ──────────────────────────────────────────────
function createBatMesh() {
  const group = new THREE.Group();
  // Handle
  const handleGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6);
  const handleMat = new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.8 });
  const handle = new THREE.Mesh(handleGeo, handleMat);
  handle.position.y = -0.15;
  group.add(handle);
  // Barrel (slightly wider end)
  const barrelGeo = new THREE.CylinderGeometry(0.05, 0.035, 0.35, 6);
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0xA0522D, roughness: 0.6 });
  const barrel = new THREE.Mesh(barrelGeo, barrelMat);
  barrel.position.y = 0.18;
  group.add(barrel);
  group.rotation.x = Math.PI / 2;
  group.position.set(0, -0.05, 0.15);
  return group;
}

function createPistolMesh() {
  const group = new THREE.Group();
  const bodyGeo = new THREE.BoxGeometry(0.06, 0.06, 0.25);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.6, roughness: 0.4 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);
  const gripGeo = new THREE.BoxGeometry(0.05, 0.12, 0.05);
  const grip = new THREE.Mesh(gripGeo, bodyMat);
  grip.position.set(0, -0.08, 0.06);
  group.add(grip);
  group.position.set(0, -0.05, 0.15);
  return group;
}

function createShotgunMesh() {
  const group = new THREE.Group();
  // Long barrel
  const barrelGeo = new THREE.CylinderGeometry(0.025, 0.03, 0.55, 6);
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x444444, metalness: 0.7, roughness: 0.3 });
  const barrel = new THREE.Mesh(barrelGeo, barrelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.1;
  group.add(barrel);
  // Stock
  const stockGeo = new THREE.BoxGeometry(0.04, 0.06, 0.2);
  const stockMat = new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.8 });
  const stock = new THREE.Mesh(stockGeo, stockMat);
  stock.position.set(0, -0.01, -0.2);
  group.add(stock);
  group.position.set(0, -0.05, 0.15);
  return group;
}

function createSMGMesh() {
  const group = new THREE.Group();
  const bodyGeo = new THREE.BoxGeometry(0.05, 0.08, 0.3);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.7, roughness: 0.3 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);
  const magGeo = new THREE.BoxGeometry(0.04, 0.12, 0.04);
  const mag = new THREE.Mesh(magGeo, bodyMat);
  mag.position.set(0, -0.09, 0.02);
  group.add(mag);
  const barrelGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.12, 6);
  const barrel = new THREE.Mesh(barrelGeo, bodyMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.01, 0.2);
  group.add(barrel);
  group.position.set(0, -0.05, 0.15);
  return group;
}

function createRPGMesh() {
  const group = new THREE.Group();
  // Tube
  const tubeGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.6, 8);
  const tubeMat = new THREE.MeshStandardMaterial({ color: 0x556B2F, metalness: 0.3, roughness: 0.7 });
  const tube = new THREE.Mesh(tubeGeo, tubeMat);
  tube.rotation.x = Math.PI / 2;
  group.add(tube);
  // Warhead cone
  const coneGeo = new THREE.ConeGeometry(0.06, 0.12, 8);
  const coneMat = new THREE.MeshStandardMaterial({ color: 0x8B0000, metalness: 0.5 });
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.rotation.x = -Math.PI / 2;
  cone.position.z = 0.35;
  group.add(cone);
  // Grip
  const gripGeo = new THREE.BoxGeometry(0.03, 0.1, 0.04);
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
  const grip = new THREE.Mesh(gripGeo, gripMat);
  grip.position.set(0, -0.08, -0.05);
  group.add(grip);
  group.position.set(0, -0.02, 0.1);
  return group;
}

function createGrenadeMesh() {
  const group = new THREE.Group();
  const bodyGeo = new THREE.SphereGeometry(0.06, 8, 8);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x556B2F, roughness: 0.7 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);
  // Pin
  const pinGeo = new THREE.TorusGeometry(0.02, 0.005, 4, 8);
  const pinMat = new THREE.MeshStandardMaterial({ color: 0xCCCCCC, metalness: 0.8 });
  const pin = new THREE.Mesh(pinGeo, pinMat);
  pin.position.y = 0.07;
  group.add(pin);
  group.position.set(0, -0.02, 0.1);
  return group;
}

const weaponMeshCreators = {
  fist: null,
  bat: createBatMesh,
  pistol: createPistolMesh,
  shotgun: createShotgunMesh,
  smg: createSMGMesh,
  rpg: createRPGMesh,
  grenade: createGrenadeMesh,
};

// ── Initialize Inventory ──────────────────────────────────────────────
export function initInventory() {
  // Core inventory state
  state.inventory = [
    { type: 'fist', name: 'FIST', ammo: Infinity, maxAmmo: Infinity },
  ];
  state.currentWeaponSlot = 0; // index into inventory array
  state.currentWeaponType = 'fist';
  state.shootCooldown = 0;

  // Armor
  state.armor = 0;
  state.maxArmor = 100;

  // Upgrades
  state.upgrades = {
    sprintBoost: false,
    healthBoost: false,
  };
  state.maxHealth = 100;

  // NPC drop pickups
  state.dropPickups = [];

  // Weapon visual on player
  state.weaponMesh = null;

  // Gun store menu state
  state.shopMenuOpen = false;
  state.shopMenuSelection = 0;

  // Init explosion + trail meshes
  initExplosionMeshes();
  initTrailMeshes();
}

// ── Get Weapon Stats ──────────────────────────────────────────────────
export function getWeaponStats(weaponType) {
  return WEAPON_DEFS[weaponType] || WEAPON_DEFS.fist;
}

// ── Get current weapon info ──────────────────────────────────────────
export function getCurrentWeapon() {
  if (!state.inventory || state.inventory.length === 0) return { type: 'fist', ammo: Infinity, maxAmmo: Infinity };
  return state.inventory[state.currentWeaponSlot] || state.inventory[0];
}

// ── Switch Weapon ─────────────────────────────────────────────────────
export function switchWeapon(slot) {
  if (!state.inventory) return;
  // slot is 0-indexed into inventory
  if (slot < 0 || slot >= state.inventory.length) return;
  if (state.currentWeaponSlot === slot) return;

  state.currentWeaponSlot = slot;
  const weapon = state.inventory[slot];
  state.currentWeaponType = weapon.type;
  state.shootCooldown = 0;

  updateWeaponVisual();
}

// Switch to weapon by slot number (1-7)
export function switchWeaponByNumber(num) {
  if (!state.inventory) return;
  // num=1 => fist (slot 0), num=2 => bat (if owned), etc.
  // Find inventory item matching the desired slot number
  for (let i = 0; i < state.inventory.length; i++) {
    const def = WEAPON_DEFS[state.inventory[i].type];
    if (def && def.slot === num) {
      switchWeapon(i);
      return;
    }
  }
}

// Cycle weapons with scroll wheel
export function cycleWeapon(direction) {
  if (!state.inventory || state.inventory.length <= 1) return;
  let next = state.currentWeaponSlot + direction;
  if (next < 0) next = state.inventory.length - 1;
  if (next >= state.inventory.length) next = 0;
  switchWeapon(next);
}

// ── Add Weapon to Inventory ───────────────────────────────────────────
export function addWeapon(type) {
  if (!state.inventory) return false;
  const def = WEAPON_DEFS[type];
  if (!def) return false;

  // Check if already owned
  for (const item of state.inventory) {
    if (item.type === type) return false; // already have it
  }

  const item = {
    type,
    name: def.name,
    ammo: def.type === 'melee' ? Infinity : def.maxAmmo,
    maxAmmo: def.maxAmmo,
  };

  // Insert in slot order
  let insertIdx = state.inventory.length;
  for (let i = 0; i < state.inventory.length; i++) {
    const existingDef = WEAPON_DEFS[state.inventory[i].type];
    if (existingDef && existingDef.slot > def.slot) {
      insertIdx = i;
      break;
    }
  }
  state.inventory.splice(insertIdx, 0, item);

  // Fix currentWeaponSlot if items shifted
  if (insertIdx <= state.currentWeaponSlot) {
    state.currentWeaponSlot++;
  }

  return true;
}

// ── Add Ammo ──────────────────────────────────────────────────────────
export function addAmmo(weaponType, amount) {
  if (!state.inventory) return false;
  for (const item of state.inventory) {
    if (item.type === weaponType) {
      const def = WEAPON_DEFS[weaponType];
      if (def.type === 'melee') return false;
      item.ammo = Math.min(item.ammo + amount, item.maxAmmo);
      return true;
    }
  }
  return false;
}

// ── Has Weapon ────────────────────────────────────────────────────────
export function hasWeapon(type) {
  if (!state.inventory) return false;
  return state.inventory.some(item => item.type === type);
}

// ── Update Weapon Visual on Player Hand ───────────────────────────────
function updateWeaponVisual() {
  const p = state.player;
  if (!p || !p.rightHand) return;

  // Remove old weapon mesh
  if (state.weaponMesh) {
    p.rightHand.remove(state.weaponMesh);
    state.weaponMesh = null;
  }

  const weaponType = state.currentWeaponType;
  const creator = weaponMeshCreators[weaponType];
  if (creator) {
    state.weaponMesh = creator();
    p.rightHand.add(state.weaponMesh);
  }

  // Backwards compat: update hasGun for systems that still check it
  state.hasGun = weaponType !== 'fist' && weaponType !== 'bat';
}

// ── Fire Weapon ───────────────────────────────────────────────────────
export function fireWeapon() {
  if (state.shootCooldown > 0) return;
  if (state.isDead || state.isInVehicle) return;

  const weapon = getCurrentWeapon();
  const def = WEAPON_DEFS[weapon.type];
  if (!def) return;

  if (def.type === 'melee') {
    fireMelee(weapon, def);
  } else if (def.type === 'ranged') {
    fireRanged(weapon, def);
  } else if (def.type === 'thrown') {
    fireThrown(weapon, def);
  }

  state.shootCooldown = def.cooldown;
}

// ── Melee Attack ──────────────────────────────────────────────────────
function fireMelee(weapon, def) {
  // Alternate punch hand
  state.punchHand = state.punchHand === 'right' ? 'left' : 'right';
  state.isPunching = true;
  state.punchTimer = def.cooldown;
  state.punchHitRegistered = false;

  const p = state.player;
  const fwd = { x: -Math.sin(state.camera.theta), z: -Math.cos(state.camera.theta) };

  // ── Find closest target across all NPC types ────────────────────────
  let target = null, targetDist = def.range, targetType = null;

  for (const npc of state.npcs) {
    if (!npc.alive) continue;
    const dx = npc.x - p.x, dz = npc.z - p.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > targetDist || dist < 0.01) continue;
    const dot = fwd.x * (dx / dist) + fwd.z * (dz / dist);
    if (dot > 0.3) { targetDist = dist; target = npc; targetType = 'civilian'; }
  }

  for (const gnpc of state.gangNpcs) {
    if (gnpc.dead) continue;
    if (gnpc.ragdoll && gnpc.ragdoll.active) continue;
    const dx = gnpc.x - p.x, dz = gnpc.z - p.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > targetDist || dist < 0.01) continue;
    const dot = fwd.x * (dx / dist) + fwd.z * (dz / dist);
    if (dot > 0.3) { targetDist = dist; target = gnpc; targetType = 'gang'; }
  }

  for (const cop of state.policeOfficers) {
    if (cop.ragdoll && cop.ragdoll.active) continue;
    const dx = cop.x - p.x, dz = cop.z - p.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > targetDist || dist < 0.01) continue;
    const dot = fwd.x * (dx / dist) + fwd.z * (dz / dist);
    if (dot > 0.3) { targetDist = dist; target = cop; targetType = 'police'; }
  }

  if (!target) return; // Whiff — no target in range

  state.punchHitRegistered = true;

  // ── Apply damage ────────────────────────────────────────────────────
  target.hp = (target.hp || 100) - def.damage;
  const killed = target.hp <= 0;

  // ── Track combat target for health bar ──────────────────────────────
  if (!killed) {
    target.lastHitTime = state.elapsedTime;
    state.combatTarget = target;
  }

  // ── Hit flash (white flash on NPC mesh) ─────────────────────────────
  flashNpcHit(target);

  // ── Spawn impact particles ──────────────────────────────────────────
  spawnPunchParticles(target.x, (target.mesh ? target.mesh.position.y : 0) + 1.2, target.z, fwd);

  // ── Screen shake on impact ──────────────────────────────────────────
  state.cameraShake.intensity = killed ? 0.6 : 0.3;
  state.cameraShake.timer = killed ? 0.2 : 0.12;

  if (killed) {
    // ── Killing blow: ragdoll launch ────────────────────────────────
    const knockDir = { x: fwd.x, z: fwd.z };
    const knockStrength = 5 + Math.random() * 3;

    if (targetType === 'gang') {
      target.dead = true;
    } else {
      target.alive = false;
    }

    // Ragdoll physics
    target.ragdoll = {
      active: true,
      vx: knockDir.x * knockStrength,
      vy: 3 + Math.random() * 2,
      vz: knockDir.z * knockStrength,
      rotX: (Math.random() - 0.5) * 8,
      rotZ: (Math.random() - 0.5) * 8,
      timer: 3.0,
      y: 0,
      bounceCount: 0
    };
    target.respawnTimer = 15;

    if (targetType === 'civilian') {
      registerCivilianKill();
    } else if (targetType === 'police') {
      registerPoliceKill();
    } else {
      registerCivilianKill();
    }
    spawnNpcDrops(target.x, target.z, targetType === 'police');
    notifyKill();
    state.combatTarget = null;
  } else {
    // ── Non-lethal hit: stagger backward ────────────────────────────
    const staggerDist = 0.4 + Math.random() * 0.3;
    target.x += fwd.x * staggerDist;
    target.z += fwd.z * staggerDist;
    target.mesh.position.x = target.x;
    target.mesh.position.z = target.z;

    // Flinch: tilt NPC briefly
    target.flinch = { timer: 0.25, dirX: fwd.x, dirZ: fwd.z };
  }

  // ── Aggro nearby civilians ──────────────────────────────────────────
  if (targetType === 'civilian') {
    for (const npc of state.npcs) {
      if (!npc.alive || npc === target) continue;
      const dx = npc.x - p.x, dz = npc.z - p.z;
      if (dx * dx + dz * dz < 225) {
        npc.aggressive = true;
        npc.aggroTimer = 10 + Math.random() * 5;
      }
    }
  }

  if (weapon.type !== 'fist') commitCrime();
}

// ── Hit Flash Effect ──────────────────────────────────────────────────
function flashNpcHit(npc) {
  if (!npc.mesh) return;
  const originals = [];
  npc.mesh.traverse(child => {
    if (child.isMesh && child.material) {
      const mat = child.material;
      originals.push({ mat, emissive: mat.emissive ? mat.emissive.getHex() : 0, intensity: mat.emissiveIntensity || 0 });
      if (mat.emissive) {
        mat.emissive.setHex(0xFFFFFF);
        mat.emissiveIntensity = 0.8;
      }
    }
  });
  setTimeout(() => {
    for (const o of originals) {
      if (o.mat.emissive) {
        o.mat.emissive.setHex(o.emissive);
        o.mat.emissiveIntensity = o.intensity;
      }
    }
  }, 80);
}

// ── Punch Impact Particles ────────────────────────────────────────────
const punchParticles = [];
const punchParticleGeo = new THREE.SphereGeometry(0.06, 4, 4);
const punchParticleMat = new THREE.MeshBasicMaterial({ color: 0xFFCC44 });

function spawnPunchParticles(x, y, z, dir) {
  const count = 6 + Math.floor(Math.random() * 4);
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(punchParticleGeo, punchParticleMat.clone());
    mesh.material.color.setHex(Math.random() > 0.5 ? 0xFFCC44 : 0xFF6644);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    const lifetime = 0.3 + Math.random() * 0.2;
    punchParticles.push({
      mesh,
      vx: dir.x * 2 + (Math.random() - 0.5) * 4,
      vy: 1 + Math.random() * 3,
      vz: dir.z * 2 + (Math.random() - 0.5) * 4,
      life: lifetime,
      maxLife: lifetime
    });
  }
}

export function updatePunchParticles(dt) {
  for (let i = punchParticles.length - 1; i >= 0; i--) {
    const pp = punchParticles[i];
    pp.life -= dt;
    pp.vy -= 12 * dt; // gravity
    pp.mesh.position.x += pp.vx * dt;
    pp.mesh.position.y += pp.vy * dt;
    pp.mesh.position.z += pp.vz * dt;
    // Fade out
    pp.mesh.material.opacity = Math.max(0, pp.life / pp.maxLife);
    pp.mesh.material.transparent = true;
    pp.mesh.scale.setScalar(0.5 + (1 - pp.life / pp.maxLife) * 0.5);
    if (pp.life <= 0) {
      scene.remove(pp.mesh);
      pp.mesh.material.dispose();
      punchParticles.splice(i, 1);
    }
  }
}

// ── Ranged Fire ───────────────────────────────────────────────────────
function fireRanged(weapon, def) {
  if (weapon.ammo <= 0) return;
  weapon.ammo -= 1;

  const p = state.player;
  const dir = new THREE.Vector3(0, 0, -1);
  dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), state.camera.theta);

  for (let i = 0; i < def.pellets; i++) {
    const bullet = playerBulletPool.acquire();
    if (!bullet) break;

    // Apply spread
    let bx = dir.x, bz = dir.z, by = 0;
    if (def.spread > 0) {
      bx += (Math.random() - 0.5) * def.spread * 2;
      bz += (Math.random() - 0.5) * def.spread * 2;
      by += (Math.random() - 0.5) * def.spread;
    }

    // Normalize
    const len = Math.sqrt(bx * bx + by * by + bz * bz);
    bx /= len; by /= len; bz /= len;

    bullet.position.set(p.x, p.y + 1.5, p.z);

    // Set color for this bullet type
    if (bullet.material.color) {
      bullet.material.color.setHex(def.color);
    }

    // Scale for bullet size
    const s = def.bulletSize / 0.1;
    bullet.scale.set(s, s, s);

    state.playerBullets.push({
      mesh: bullet,
      x: p.x, y: p.y + 1.5, z: p.z,
      dx: bx * def.bulletSpeed, dy: by * def.bulletSpeed, dz: bz * def.bulletSpeed,
      life: def.bulletLife,
      damage: def.damage / def.pellets,
      weaponType: weapon.type,
      gravity: def.gravity || 0,
      explosive: def.explosive,
      explosionRadius: def.explosionRadius,
      isRocket: weapon.type === 'rpg',
      knockback: weapon.type === 'shotgun',
    });
  }

  commitCrime();
}

// ── Thrown Weapon (Grenades) ──────────────────────────────────────────
function fireThrown(weapon, def) {
  if (weapon.ammo <= 0) return;
  weapon.ammo -= 1;

  // Remove grenade from inventory if ammo is 0
  if (weapon.ammo <= 0) {
    const idx = state.inventory.indexOf(weapon);
    if (idx >= 0) {
      state.inventory.splice(idx, 1);
      // Adjust slot
      if (state.currentWeaponSlot >= state.inventory.length) {
        state.currentWeaponSlot = Math.max(0, state.inventory.length - 1);
      }
      state.currentWeaponType = state.inventory[state.currentWeaponSlot].type;
      updateWeaponVisual();
    }
  }

  const p = state.player;
  const dir = new THREE.Vector3(0, 0, -1);
  dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), state.camera.theta);

  const bullet = playerBulletPool.acquire();
  if (!bullet) return;

  if (bullet.material.color) {
    bullet.material.color.setHex(def.color);
  }
  const s = def.bulletSize / 0.1;
  bullet.scale.set(s, s, s);

  bullet.position.set(p.x, p.y + 1.8, p.z);

  state.playerBullets.push({
    mesh: bullet,
    x: p.x, y: p.y + 1.8, z: p.z,
    dx: dir.x * def.bulletSpeed, dy: 8, dz: dir.z * def.bulletSpeed,
    life: def.bulletLife,
    damage: def.damage,
    weaponType: weapon.type,
    gravity: def.gravity,
    explosive: def.explosive,
    explosionRadius: def.explosionRadius,
    isGrenade: true,
    knockback: false,
  });

  commitCrime();
}

// ── Explosion Logic ───────────────────────────────────────────────────
export function triggerExplosion(x, y, z, radius, damage) {
  // Visual explosion
  let expMesh = null;
  for (const m of explosionPool) {
    if (!m.visible) { expMesh = m; break; }
  }
  if (expMesh) {
    expMesh.position.set(x, y, z);
    expMesh.scale.set(0.5, 0.5, 0.5);
    expMesh.material.opacity = 0.9;
    expMesh.visible = true;
    activeExplosions.push({ mesh: expMesh, timer: 0.6, maxScale: radius * 0.5 });
  }

  // Camera shake
  state.cameraShake.intensity = 1.5;
  state.cameraShake.timer = 0.8;

  // Damage all NPCs in radius
  for (const npc of state.npcs) {
    if (!npc.alive) continue;
    const dx = npc.x - x, dz = npc.z - z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < radius) {
      const falloff = 1 - (dist / radius);
      const dmg = damage * falloff;
      npc.hp = (npc.hp || 100) - dmg;
      if (npc.hp <= 0) {
        npc.alive = false;
        npc.mesh.rotation.x = Math.PI / 2;
        npc.respawnTimer = 15;
        registerCivilianKill();
        spawnNpcDrops(npc.x, npc.z, false);
        setTimeout(() => { npc.mesh.visible = false; }, 1000);
      }
      // Knockback via ragdoll
      if (dist > 0.1) {
        launchNpcRagdoll(npc, 15 * falloff, Math.atan2(dx, dz));
      }
    }
  }

  // Damage police
  for (let j = state.policeOfficers.length - 1; j >= 0; j--) {
    const cop = state.policeOfficers[j];
    const dx = cop.x - x, dz = cop.z - z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < radius) {
      scene.remove(cop.mesh);
      state.policeOfficers.splice(j, 1);
      registerPoliceKill();
      spawnNpcDrops(cop.x, cop.z, true);
    }
  }

  // Damage gang NPCs
  for (const gnpc of state.gangNpcs) {
    if (gnpc.dead) continue;
    if (gnpc.ragdoll && gnpc.ragdoll.active) continue;
    const dx = gnpc.x - x, dz = gnpc.z - z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < radius) {
      const falloff = 1 - dist / radius;
      gnpc.dead = true;
      gnpc.respawnTimer = 15;
      registerCivilianKill();
      spawnNpcDrops(gnpc.x, gnpc.z, false);
      if (dist > 0.1) {
        const dx2 = gnpc.x - x, dz2 = gnpc.z - z;
        launchNpcRagdoll(gnpc, 15 * falloff, Math.atan2(dx2, dz2));
      } else {
        gnpc.mesh.rotation.x = Math.PI / 2;
        setTimeout(() => { gnpc.mesh.visible = false; }, 1000);
      }
    }
  }
}

// ── NPC Drop System ───────────────────────────────────────────────────
function spawnNpcDrops(x, z, isPolice) {
  // Always drop money
  const moneyAmount = 10 + Math.floor(Math.random() * 21); // $10-$30
  spawnDropPickup(x, z, 'money', moneyAmount);

  // 20% chance ammo
  if (Math.random() < 0.20) {
    spawnDropPickup(x + (Math.random() - 0.5) * 2, z + (Math.random() - 0.5) * 2, 'ammo', 0);
  }

  // 10% chance health
  if (Math.random() < 0.10) {
    spawnDropPickup(x + (Math.random() - 0.5) * 2, z + (Math.random() - 0.5) * 2, 'health', 25);
  }

  // 5% from police: armor
  if (isPolice && Math.random() < 0.05) {
    spawnDropPickup(x + (Math.random() - 0.5) * 2, z + (Math.random() - 0.5) * 2, 'armor', 25);
  }
}

function spawnDropPickup(x, z, type, value) {
  let mesh;
  if (type === 'money') {
    const geo = new THREE.BoxGeometry(0.4, 0.4, 0.4);
    const mat = new THREE.MeshStandardMaterial({ color: 0x00FF00, emissive: 0x00FF00, emissiveIntensity: 0.8 });
    mesh = new THREE.Mesh(geo, mat);
  } else if (type === 'health') {
    mesh = new THREE.Mesh(healthPickupGeo, healthPickupMat.clone());
  } else if (type === 'ammo') {
    mesh = new THREE.Mesh(ammoPickupGeo, ammoPickupMat.clone());
  } else if (type === 'armor') {
    mesh = new THREE.Mesh(armorPickupGeo, armorPickupMat.clone());
  }

  if (!mesh) return;
  mesh.position.set(x, 0.8, z);
  scene.add(mesh);

  state.dropPickups.push({
    mesh, x, z, type, value,
    life: 20, // disappear after 20 seconds
  });
}

// ── Apply Damage to Player (respects armor) ──────────────────────────
export function applyPlayerDamage(amount) {
  if (state.armor > 0) {
    const absorbed = Math.min(state.armor, amount);
    state.armor -= absorbed;
    amount -= absorbed;
  }
  if (amount > 0) {
    state.health -= amount;
  }
}

// ── Buy Weapon ────────────────────────────────────────────────────────
export function buyWeapon(type) {
  const def = WEAPON_DEFS[type];
  if (!def) return false;
  if (state.money < def.cost) return false;

  if (hasWeapon(type)) {
    // Already owned — buy ammo instead
    return buyAmmo(type);
  }

  state.money -= def.cost;
  addWeapon(type);
  return true;
}

// ── Buy Ammo ──────────────────────────────────────────────────────────
export function buyAmmo(type) {
  const def = WEAPON_DEFS[type];
  if (!def || def.type === 'melee') return false;
  if (state.money < def.ammoCost) return false;

  // For grenades, add more to inventory or re-add if depleted
  if (type === 'grenade') {
    if (!hasWeapon('grenade')) {
      // Re-add grenade to inventory
      state.money -= def.ammoCost;
      addWeapon('grenade');
      return true;
    }
  }

  // Check if weapon owned and has room for ammo
  for (const item of state.inventory) {
    if (item.type === type) {
      if (item.ammo >= item.maxAmmo) return false;
      state.money -= def.ammoCost;
      item.ammo = Math.min(item.ammo + def.ammoAmount, item.maxAmmo);
      return true;
    }
  }
  return false;
}

// ── Buy Upgrade ───────────────────────────────────────────────────────
export function buyUpgrade(upgradeType) {
  const def = UPGRADE_DEFS[upgradeType];
  if (!def) return false;
  if (state.money < def.cost) return false;

  switch (upgradeType) {
    case 'armor':
      if (state.armor >= state.maxArmor) return false;
      state.money -= def.cost;
      state.armor = Math.min(state.armor + 50, state.maxArmor);
      return true;
    case 'sprintBoost':
      if (state.upgrades.sprintBoost) return false;
      state.money -= def.cost;
      state.upgrades.sprintBoost = true;
      return true;
    case 'healthBoost':
      if (state.upgrades.healthBoost) return false;
      state.money -= def.cost;
      state.upgrades.healthBoost = true;
      state.maxHealth = 150;
      state.health = Math.min(state.health, state.maxHealth);
      return true;
    default:
      return false;
  }
}

// ── Get Sprint Multiplier (with upgrade) ─────────────────────────────
export function getSprintMultiplier() {
  return state.upgrades && state.upgrades.sprintBoost ? SPRINT_MULT * 1.2 : SPRINT_MULT;
}

// ── Get Shop Items (for weapon store UI) ─────────────────────────────
export function getShopItems() {
  const items = [];

  // Weapons
  for (const [type, def] of Object.entries(WEAPON_DEFS)) {
    if (type === 'fist') continue;
    const owned = hasWeapon(type);
    const invItem = owned ? state.inventory.find(i => i.type === type) : null;
    const needsAmmo = owned && def.type !== 'melee' && invItem && invItem.ammo < invItem.maxAmmo;

    items.push({
      category: 'weapon',
      type,
      name: def.name,
      cost: owned ? (needsAmmo ? def.ammoCost : 0) : def.cost,
      owned,
      needsAmmo,
      ammoLabel: needsAmmo ? `+${def.ammoAmount} ${def.ammoName}` : null,
      description: owned ? (needsAmmo ? `Buy ${def.ammoName}` : 'OWNED - FULL') : `$${def.cost}`,
    });
  }

  // Upgrades
  for (const [type, def] of Object.entries(UPGRADE_DEFS)) {
    let owned = false;
    if (type === 'armor') owned = state.armor >= state.maxArmor;
    else if (type === 'sprintBoost') owned = state.upgrades.sprintBoost;
    else if (type === 'healthBoost') owned = state.upgrades.healthBoost;

    items.push({
      category: 'upgrade',
      type,
      name: def.name,
      cost: def.cost,
      owned,
      description: owned ? 'OWNED' : def.description,
    });
  }

  return items;
}

// ── Update Inventory System (called each frame) ──────────────────────
export function updateInventory(dt) {
  if (!state.inventory) return;

  // Update weapon visual if not set yet
  if (state.player && state.player.rightHand && state.weaponMesh === null && state.currentWeaponType !== 'fist') {
    updateWeaponVisual();
  }

  // Update drop pickups
  updateDropPickups(dt);

  // Update active explosions
  updateActiveExplosions(dt);

  // Update trail particles
  updateTrailParticles(dt);

  // Update shop menu
  updateShopMenu();
}

function updateDropPickups(dt) {
  const px = (state.isInVehicle && state.currentVehicle) ? state.currentVehicle.x : state.player.x;
  const pz = (state.isInVehicle && state.currentVehicle) ? state.currentVehicle.z : state.player.z;

  for (let i = state.dropPickups.length - 1; i >= 0; i--) {
    const p = state.dropPickups[i];
    p.life -= dt;

    // Animate float + spin
    p.mesh.rotation.y += dt * 3;
    p.mesh.position.y = 0.8 + Math.sin(state.elapsedTime * 3 + p.x) * 0.15;

    // Expire
    if (p.life <= 0) {
      scene.remove(p.mesh);
      if (p.mesh.geometry && !sharedGeoCheck(p.mesh.geometry)) p.mesh.geometry.dispose();
      state.dropPickups.splice(i, 1);
      continue;
    }

    // Fade when close to expiring
    if (p.life < 3 && p.mesh.material) {
      p.mesh.material.opacity = p.life / 3;
      p.mesh.material.transparent = true;
    }

    // Pickup collision
    const dx = p.x - px, dz = p.z - pz;
    if (dx * dx + dz * dz < 4) {
      let picked = false;

      switch (p.type) {
        case 'money':
          state.money += p.value;
          picked = true;
          break;
        case 'health':
          if (state.health < state.maxHealth) {
            state.health = Math.min(state.health + p.value, state.maxHealth);
            picked = true;
          }
          break;
        case 'ammo': {
          const current = getCurrentWeapon();
          const def = WEAPON_DEFS[current.type];
          if (def && def.type !== 'melee' && current.ammo < current.maxAmmo) {
            const refillAmount = Math.ceil(def.ammoAmount * 0.25);
            current.ammo = Math.min(current.ammo + refillAmount, current.maxAmmo);
            picked = true;
          }
          break;
        }
        case 'armor':
          if (state.armor < state.maxArmor) {
            state.armor = Math.min(state.armor + p.value, state.maxArmor);
            picked = true;
          }
          break;
      }

      if (picked) {
        scene.remove(p.mesh);
        if (p.mesh.geometry && !sharedGeoCheck(p.mesh.geometry)) p.mesh.geometry.dispose();
        state.dropPickups.splice(i, 1);
      }
    }
  }
}

function sharedGeoCheck(geo) {
  return geo === healthPickupGeo || geo === ammoPickupGeo || geo === armorPickupGeo;
}

function updateActiveExplosions(dt) {
  for (let i = activeExplosions.length - 1; i >= 0; i--) {
    const exp = activeExplosions[i];
    exp.timer -= dt;
    const progress = 1 - exp.timer / 0.6;
    const s = 0.5 + progress * exp.maxScale;
    exp.mesh.scale.set(s, s, s);
    exp.mesh.material.opacity = Math.max(0, 0.9 * (1 - progress));

    if (exp.timer <= 0) {
      exp.mesh.visible = false;
      activeExplosions.splice(i, 1);
    }
  }
}

function updateTrailParticles(dt) {
  for (let i = activeTrails.length - 1; i >= 0; i--) {
    const t = activeTrails[i];
    t.life -= dt;
    const progress = 1 - t.life / t.maxLife;
    t.mesh.material.opacity = Math.max(0, 0.6 * (1 - progress));
    const s = 1 + progress * 2;
    t.mesh.scale.set(s, s, s);
    t.mesh.position.y += dt * 0.5;

    if (t.life <= 0) {
      t.mesh.visible = false;
      activeTrails.splice(i, 1);
    }
  }
}

// Spawn a trail particle at position (for rockets)
export function spawnTrail(x, y, z) {
  let mesh = null;
  for (const m of trailPool) {
    if (!m.visible) { mesh = m; break; }
  }
  if (!mesh) return;
  mesh.position.set(x + (Math.random() - 0.5) * 0.3, y, z + (Math.random() - 0.5) * 0.3);
  mesh.scale.set(1, 1, 1);
  mesh.material.opacity = 0.6;
  mesh.visible = true;
  activeTrails.push({ mesh, life: 0.5, maxLife: 0.5 });
}

// ── Shop Menu ─────────────────────────────────────────────────────────
let shopMenuEl = null;

function createShopMenuElement() {
  if (shopMenuEl) return;
  shopMenuEl = document.createElement('div');
  shopMenuEl.id = 'weapon-store-menu';
  shopMenuEl.style.cssText = `
    position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
    background: rgba(0,0,0,0.9); border: 2px solid #f5c518; border-radius: 8px;
    padding: 20px; color: #fff; font-family: Arial, sans-serif; z-index: 16;
    pointer-events: auto; min-width: 320px; display: none;
  `;
  document.body.appendChild(shopMenuEl);
}

function updateShopMenu() {
  if (!state.gunStore) return;

  const gs = state.gunStore;
  const dx = gs.x - state.player.x, dz = gs.z - state.player.z;
  const nearStore = dx * dx + dz * dz < 25;

  if (!nearStore || state.isInVehicle || state.isDead) {
    if (state.shopMenuOpen) closeShopMenu();
    return;
  }

  // Show prompt to open shop if not open
  if (!state.shopMenuOpen) return;

  // Update shop display
  renderShopMenu();
}

function renderShopMenu() {
  if (!shopMenuEl) createShopMenuElement();
  const items = getShopItems();

  let html = `<div style="text-align:center;color:#f5c518;font-size:20px;font-weight:bold;margin-bottom:12px;">WEAPON SHOP</div>`;
  html += `<div style="text-align:center;color:#4caf50;margin-bottom:12px;">Your cash: $${state.money.toLocaleString()}</div>`;

  html += `<div style="max-height:400px;overflow-y:auto;">`;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const selected = i === state.shopMenuSelection;
    const canBuy = !item.owned && state.money >= item.cost;
    const canBuyAmmo = item.needsAmmo && state.money >= item.cost;
    const bgColor = selected ? 'rgba(245,197,24,0.2)' : 'transparent';
    const border = selected ? '1px solid #f5c518' : '1px solid transparent';

    let labelColor = '#fff';
    if (item.owned && !item.needsAmmo) labelColor = '#888';
    else if (canBuy || canBuyAmmo) labelColor = '#4caf50';
    else labelColor = '#ff4444';

    html += `<div style="padding:8px;margin:2px 0;background:${bgColor};border:${border};border-radius:4px;display:flex;justify-content:space-between;align-items:center;cursor:pointer;" data-idx="${i}">`;
    html += `<span style="color:${labelColor}">${item.name}</span>`;
    if (item.owned && !item.needsAmmo) {
      html += `<span style="color:#888;font-size:12px;">OWNED${item.category === 'weapon' ? ' - FULL' : ''}</span>`;
    } else if (item.needsAmmo) {
      html += `<span style="color:#4caf50;font-size:12px;">${item.ammoLabel} - $${item.cost}</span>`;
    } else {
      html += `<span style="color:${canBuy ? '#4caf50' : '#ff4444'};font-size:12px;">$${item.cost}</span>`;
    }
    html += `</div>`;
  }
  html += `</div>`;
  const navHint = state.inputMode === 'gamepad'
    ? 'D-Pad to navigate | (A) to buy | (B) to close'
    : 'W/S to navigate | ENTER to buy | F to close';
  html += `<div style="text-align:center;color:#888;font-size:11px;margin-top:10px;">${navHint}</div>`;

  shopMenuEl.innerHTML = html;
  shopMenuEl.style.display = 'block';

  // Add click handlers
  const rows = shopMenuEl.querySelectorAll('[data-idx]');
  rows.forEach(row => {
    row.onclick = () => {
      const idx = parseInt(row.getAttribute('data-idx'));
      state.shopMenuSelection = idx;
      handleShopPurchase(idx);
    };
  });
}

function handleShopPurchase(idx) {
  const items = getShopItems();
  if (idx < 0 || idx >= items.length) return;
  const item = items[idx];

  if (item.category === 'weapon') {
    if (item.owned && item.needsAmmo) {
      buyAmmo(item.type);
    } else if (!item.owned) {
      buyWeapon(item.type);
    }
  } else if (item.category === 'upgrade') {
    buyUpgrade(item.type);
  }
}

export function openShopMenu() {
  if (state.shopMenuOpen) return;
  createShopMenuElement();
  state.shopMenuOpen = true;
  state.shopMenuSelection = 0;
  renderShopMenu();
}

export function closeShopMenu() {
  state.shopMenuOpen = false;
  if (shopMenuEl) shopMenuEl.style.display = 'none';
}

export function handleShopInput(code) {
  if (!state.shopMenuOpen) return false;

  const items = getShopItems();

  if (code === 'KeyW' || code === 'ArrowUp') {
    state.shopMenuSelection = Math.max(0, state.shopMenuSelection - 1);
    renderShopMenu();
    return true;
  }
  if (code === 'KeyS' || code === 'ArrowDown') {
    state.shopMenuSelection = Math.min(items.length - 1, state.shopMenuSelection + 1);
    renderShopMenu();
    return true;
  }
  if (code === 'Enter' || code === 'NumpadEnter') {
    handleShopPurchase(state.shopMenuSelection);
    renderShopMenu();
    return true;
  }
  if (code === 'KeyF' || code === 'Escape') {
    closeShopMenu();
    return true;
  }

  return false;
}

// ── Export spawnNpcDrops for external use ──────────────────────────────
export { spawnNpcDrops };
