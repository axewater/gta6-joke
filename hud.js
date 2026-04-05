import * as THREE from 'three';
import { state } from './state.js';
import { camera } from './renderer.js';
import { drawQuestMinimap } from './quests.js';
import { getCurrentWeapon, WEAPON_DEFS } from './inventory.js';

let minimapCtx;
let armorBarEl = null;
let armorLabelEl = null;
let npcHealthBarEl = null;
let npcHealthFillEl = null;

export function initHUD() {
  minimapCtx = document.getElementById('minimap').getContext('2d');

  // Create armor bar (positioned above health bar)
  const hud = document.getElementById('hud');
  if (hud && !document.getElementById('armor-bar-container')) {
    armorLabelEl = document.createElement('div');
    armorLabelEl.id = 'armor-label';
    armorLabelEl.style.cssText = 'position:absolute;bottom:78px;left:20px;color:#4488ff;font-size:14px;font-family:Arial,sans-serif;text-shadow:1px 1px 2px #000;display:none;';
    armorLabelEl.textContent = 'ARMOR';
    hud.appendChild(armorLabelEl);

    const armorContainer = document.createElement('div');
    armorContainer.id = 'armor-bar-container';
    armorContainer.style.cssText = 'position:absolute;bottom:64px;left:20px;width:200px;height:10px;background:rgba(0,0,0,0.6);border:2px solid rgba(68,136,255,0.3);border-radius:3px;display:none;';

    armorBarEl = document.createElement('div');
    armorBarEl.id = 'armor-bar';
    armorBarEl.style.cssText = 'width:0%;height:100%;background:#4488ff;border-radius:2px;transition:width 0.3s;';
    armorContainer.appendChild(armorBarEl);
    hud.appendChild(armorContainer);
  }

  // Create NPC health bar (floating above target)
  if (hud && !document.getElementById('npc-health-bar')) {
    npcHealthBarEl = document.createElement('div');
    npcHealthBarEl.id = 'npc-health-bar';
    npcHealthBarEl.style.cssText = 'position:absolute;width:60px;height:6px;background:rgba(0,0,0,0.7);border:1px solid rgba(255,255,255,0.3);border-radius:3px;display:none;pointer-events:none;transform:translateX(-50%);z-index:100;';

    npcHealthFillEl = document.createElement('div');
    npcHealthFillEl.style.cssText = 'width:100%;height:100%;background:#e53935;border-radius:2px;transition:width 0.15s,background-color 0.15s;';
    npcHealthBarEl.appendChild(npcHealthFillEl);
    hud.appendChild(npcHealthBarEl);
  }
}

export function updateHUD() {
  // Health bar — show vehicle health when driving
  const bar = document.getElementById('health-bar');
  const label = document.getElementById('health-label');
  let displayHealth;
  if (state.isInVehicle && state.currentVehicle) {
    displayHealth = state.currentVehicle.health;
    if (label) label.textContent = 'CAR';
  } else {
    displayHealth = (state.health / (state.maxHealth || 100)) * 100;
    if (label) label.textContent = 'HP';
  }
  bar.style.width = Math.max(0, displayHealth) + '%';
  if (displayHealth > 60) bar.style.backgroundColor = '#4caf50';
  else if (displayHealth > 30) bar.style.backgroundColor = '#ff9800';
  else bar.style.backgroundColor = '#f44336';

  // Armor bar
  const armorContainer = document.getElementById('armor-bar-container');
  if (armorContainer && armorBarEl) {
    if (state.armor > 0) {
      armorContainer.style.display = 'block';
      if (armorLabelEl) armorLabelEl.style.display = 'block';
      armorBarEl.style.width = Math.max(0, (state.maxArmor ? (state.armor / state.maxArmor) * 100 : 0)) + '%';
    } else {
      armorContainer.style.display = 'none';
      if (armorLabelEl) armorLabelEl.style.display = 'none';
    }
  }

  // Wanted stars
  document.querySelectorAll('#wanted-stars .star').forEach((s, i) => {
    s.style.color = i < state.wantedLevel ? '#f5c518' : '#555';
  });

  // Money
  document.getElementById('money').textContent = '$' + state.money.toLocaleString();

  // Game clock
  const totalMinutes = Math.floor(state.gameTime * 24 * 60);
  const hours = Math.floor(totalMinutes / 60) % 24;
  const minutes = totalMinutes % 60;
  document.getElementById('game-clock').textContent =
    String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');

  // Weapon display with ammo
  const weaponEl = document.getElementById('weapon');
  if (state.inventory && state.inventory.length > 0) {
    const weapon = getCurrentWeapon();
    const def = WEAPON_DEFS[weapon.type];
    if (def) {
      let txt = def.icon + ' ' + def.name;
      if (def.type !== 'melee' && weapon.ammo !== Infinity) {
        txt += ' [' + weapon.ammo + '/' + weapon.maxAmmo + ']';
      }
      weaponEl.innerHTML = txt;
    }
  }

  // Gun store prompt (shows when near store but shop is closed)
  if (state.gunStore && !state.isInVehicle && !state.shopMenuOpen) {
    const gs = state.gunStore;
    const dx = gs.x - state.player.x, dz = gs.z - state.player.z;
    if (dx * dx + dz * dz < 25) {
      weaponEl.innerHTML = state.inputMode === 'gamepad'
        ? '\uD83D\uDCB0 Press (X) to open SHOP'
        : state.isMobile
          ? '\uD83D\uDCB0 Tap $ to open SHOP'
          : '\uD83D\uDCB0 Press F to open SHOP';
    }
  }

  // ── NPC Health Bar (floating above combat target) ────────────────────
  if (npcHealthBarEl) {
    const target = state.combatTarget;
    const showBar = target && target.alive !== false && (target.hp ?? 100) > 0 &&
      target.lastHitTime && (state.elapsedTime - target.lastHitTime) < 4;

    if (showBar && camera) {
      const worldPos = new THREE.Vector3(target.x, 2.4, target.z);
      worldPos.project(camera);

      // Check if in front of camera
      if (worldPos.z < 1) {
        const hw = window.innerWidth / 2;
        const hh = window.innerHeight / 2;
        const sx = worldPos.x * hw + hw;
        const sy = -worldPos.y * hh + hh;

        npcHealthBarEl.style.display = 'block';
        npcHealthBarEl.style.left = sx + 'px';
        npcHealthBarEl.style.top = sy + 'px';

        const pct = Math.max(0, (target.hp / 100) * 100);
        npcHealthFillEl.style.width = pct + '%';
        if (pct > 60) npcHealthFillEl.style.backgroundColor = '#4caf50';
        else if (pct > 30) npcHealthFillEl.style.backgroundColor = '#ff9800';
        else npcHealthFillEl.style.backgroundColor = '#e53935';
      } else {
        npcHealthBarEl.style.display = 'none';
      }
    } else {
      npcHealthBarEl.style.display = 'none';
      if (target && (target.alive === false || target.dead || (target.lastHitTime && (state.elapsedTime - target.lastHitTime) >= 4))) {
        state.combatTarget = null;
      }
    }
  }

  // Radio popup fade
  if (state.radioVisible) {
    state.radioTimer -= 1 / 60;
    if (state.radioTimer <= 0) {
      document.getElementById('radio-popup').classList.remove('show');
      state.radioVisible = false;
    }
  }
}

export function updateMinimap() {
  if (!minimapCtx) return;
  const ctx = minimapCtx;
  const size = 150;
  const viewRadius = 200;
  const scale = size / (viewRadius * 2);

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(20, 25, 20, 0.85)';
  ctx.fillRect(0, 0, size, size);

  const px = (state.isInVehicle && state.currentVehicle) ? state.currentVehicle.x : state.player.x;
  const pz = (state.isInVehicle && state.currentVehicle) ? state.currentVehicle.z : state.player.z;
  const rot = state.camera.theta;

  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(rot);

  // Parks — green squares
  ctx.fillStyle = 'rgba(34, 139, 34, 0.7)';
  for (const p of state.parks) {
    const parkX = (p.cx - px) * scale;
    const parkZ = (p.cz - pz) * scale;
    const parkSize = 70 * scale;
    if (Math.abs(parkX) < size && Math.abs(parkZ) < size) {
      ctx.fillRect(parkX - parkSize / 2, parkZ - parkSize / 2, parkSize, parkSize);
    }
  }

  ctx.fillStyle = 'rgba(120, 120, 120, 0.7)';
  for (const b of state.buildings) {
    if (b.isRamp) continue;
    const bx = ((b.minX + b.maxX) / 2 - px) * scale;
    const bz = ((b.minZ + b.maxZ) / 2 - pz) * scale;
    const bw = (b.maxX - b.minX) * scale;
    const bd = (b.maxZ - b.minZ) * scale;
    if (Math.abs(bx) < size && Math.abs(bz) < size) ctx.fillRect(bx - bw / 2, bz - bd / 2, bw, bd);
  }

  // Ramps — yellow dots
  ctx.fillStyle = '#FFDD00';
  for (const r of state.ramps) {
    const rx = (r.x - px) * scale;
    const rz = (r.z - pz) * scale;
    if (Math.abs(rx) < size / 2 && Math.abs(rz) < size / 2) {
      ctx.beginPath(); ctx.arc(rx, rz, 4, 0, Math.PI * 2); ctx.fill();
    }
  }

  for (const v of state.vehicles) {
    const vx = (v.x - px) * scale, vz = (v.z - pz) * scale;
    if (Math.abs(vx) < size / 2 && Math.abs(vz) < size / 2) {
      ctx.fillStyle = '#' + v.color.toString(16).padStart(6, '0');
      ctx.beginPath(); ctx.arc(vx, vz, 3, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.fillStyle = '#6688ff';
  for (const v of state.trafficCars) {
    const vx = (v.x - px) * scale, vz = (v.z - pz) * scale;
    if (Math.abs(vx) < size / 2 && Math.abs(vz) < size / 2) {
      ctx.beginPath(); ctx.arc(vx, vz, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.fillStyle = '#ffcc44';
  for (const npc of state.npcs) {
    if (!npc.alive) continue;
    const nx = (npc.x - px) * scale, nz = (npc.z - pz) * scale;
    if (Math.abs(nx) < size / 2 && Math.abs(nz) < size / 2) {
      ctx.beginPath(); ctx.arc(nx, nz, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.fillStyle = '#ff3333';
  for (const cop of state.policeCars) {
    const cx = (cop.x - px) * scale, cz = (cop.z - pz) * scale;
    if (Math.abs(cx) < size / 2 && Math.abs(cz) < size / 2) {
      ctx.beginPath(); ctx.arc(cx, cz, 3, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.fillStyle = '#44ff44';
  for (const pickup of state.moneyPickups) {
    if (!pickup.active) continue;
    const mx = (pickup.x - px) * scale, mz = (pickup.z - pz) * scale;
    if (Math.abs(mx) < size / 2 && Math.abs(mz) < size / 2) {
      ctx.beginPath(); ctx.arc(mx, mz, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  if (state.gunStore && !state.hasGun) {
    const gx = (state.gunStore.x - px) * scale, gz = (state.gunStore.z - pz) * scale;
    if (Math.abs(gx) < size / 2 && Math.abs(gz) < size / 2) {
      ctx.fillStyle = '#FF44FF';
      ctx.beginPath(); ctx.arc(gx, gz, 4, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.fillStyle = '#ff4444';
  for (const cop of state.policeOfficers) {
    const cx = (cop.x - px) * scale, cz = (cop.z - pz) * scale;
    if (Math.abs(cx) < size / 2 && Math.abs(cz) < size / 2) {
      ctx.beginPath(); ctx.arc(cx, cz, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Gang NPCs — drawn with their gang color
  for (const gnpc of state.gangNpcs) {
    if (gnpc.dead) continue;
    const gx = (gnpc.x - px) * scale, gz = (gnpc.z - pz) * scale;
    if (Math.abs(gx) < size / 2 && Math.abs(gz) < size / 2) {
      const gangColor = gnpc.gangIndex === 0 ? '#ff2222' : '#22ff22';
      ctx.fillStyle = gangColor;
      ctx.beginPath(); ctx.arc(gx, gz, 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  ctx.restore();

  // Quest markers on minimap (has its own save/restore)
  drawQuestMinimap(ctx, size, viewRadius, px, pz, rot);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(size / 2, size / 2, 4, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2); ctx.stroke();
}
