// ── Quest System ────────────────────────────────────────────────────────
import * as THREE from 'three';
import { scene } from './renderer.js';
import { state } from './state.js';
import { CELL, HALF_CITY, GRID, GANG_ZONES } from './constants.js';
import { createDetailedCar } from './vehicles.js';
import { addWeapon } from './inventory.js';

// ── Quest Definitions ──────────────────────────────────────────────────
const QUEST_DEFS = [
  {
    id: 'tutorial',
    title: 'First Day in Vice City',
    description: 'Get to know the city. Visit 3 marked locations to learn the lay of the land.',
    giverPos: { x: 80, z: 80 },
    giverName: 'Tommy',
    rewards: { money: 100 },
    objectives: [
      { type: 'go_to_location', x: -60, z: -60, radius: 10, label: 'Visit Downtown' },
      { type: 'go_to_location', x: 200, z: 50, radius: 10, label: 'Visit Commercial District' },
      { type: 'go_to_location', x: -200, z: 200, radius: 10, label: 'Visit the Park' },
    ],
    prereqs: [],
  },
  {
    id: 'repo_man',
    title: 'Repo Man',
    description: 'A hot pink car has been spotted nearby. Steal it and deliver it to the drop-off point.',
    giverPos: { x: -40, z: 10 },
    giverName: 'Vinnie',
    rewards: { money: 500 },
    objectives: [
      { type: 'collect_vehicle', label: 'Steal the pink car' },
      { type: 'deliver_vehicle', x: 300, z: -200, radius: 12, label: 'Deliver car to drop-off' },
    ],
    prereqs: ['tutorial'],
    spawnVehicle: { x: 60, z: -120, rot: 0.5, color: 0xFF69B4 },
  },
  {
    id: 'street_race',
    title: 'Street Race',
    description: 'Hit all checkpoints before time runs out! Get in a car and floor it.',
    giverPos: { x: 20, z: -50 },
    giverName: 'Racer Mike',
    rewards: { money: 750 },
    objectives: [
      { type: 'checkpoint_race', timeLimit: 60, label: 'Complete the race' },
    ],
    prereqs: ['tutorial'],
    checkpoints: [
      { x: 20, z: -120 },
      { x: -80, z: -120 },
      { x: -80, z: 0 },
      { x: 60, z: 0 },
      { x: 60, z: -200 },
      { x: -120, z: -200 },
      { x: -120, z: -50 },
      { x: 20, z: -50 },
    ],
  },
  {
    id: 'gang_trouble',
    title: 'Gang Trouble',
    description: 'Head into Los Diablos territory and survive for 60 seconds. Good luck.',
    giverPos: { x: 50, z: 50 },
    giverName: 'Rico',
    rewards: { money: 400 },
    objectives: [
      { type: 'go_to_location', x: -HALF_CITY + 1.5 * CELL, z: -HALF_CITY + 0.5 * CELL, radius: 20, label: 'Enter Los Diablos territory' },
      { type: 'survive_time', duration: 60, label: 'Survive 60 seconds' },
    ],
    prereqs: [],
  },
  {
    id: 'hired_muscle',
    title: 'Hired Muscle',
    description: 'Some punks owe me money. Find 5 marked targets and teach them a lesson with your fists.',
    giverPos: { x: -80, z: 80 },
    giverName: 'Big Tony',
    rewards: { money: 300 },
    objectives: [
      { type: 'kill_npcs', count: 5, label: 'Beat up 0/5 targets' },
    ],
    prereqs: [],
    spawnTargets: 5,
  },
  {
    id: 'hot_pursuit',
    title: 'Hot Pursuit',
    description: 'Get 5 wanted stars and survive 90 seconds with the heat on you.',
    giverPos: { x: 120, z: -80 },
    giverName: 'Crazy Dave',
    rewards: { money: 1000 },
    objectives: [
      { type: 'reach_wanted', level: 5, label: 'Reach 5-star wanted level' },
      { type: 'survive_time', duration: 90, label: 'Survive 90 seconds' },
    ],
    prereqs: ['gang_trouble'],
  },
  {
    id: 'pizza_delivery',
    title: 'Pizza Delivery',
    description: 'Deliver pizzas to 4 locations. Stay in a vehicle and keep it above 50% health!',
    giverPos: { x: -120, z: -60 },
    giverName: 'Luigi',
    rewards: { money: 600 },
    objectives: [
      { type: 'delivery_run', timeLimit: 90, minVehicleHealth: 50, label: 'Deliver pizza 0/4' },
    ],
    prereqs: ['tutorial'],
    deliveryPoints: [
      { x: 0, z: -180 },
      { x: 150, z: -100 },
      { x: -100, z: 100 },
      { x: 200, z: 200 },
    ],
  },
  {
    id: 'turf_war',
    title: 'Turf War',
    description: 'Take out 8 Grove Street gang members in their territory. Show them who runs this city.',
    giverPos: { x: -50, z: -100 },
    giverName: 'Santos',
    rewards: { money: 800 },
    objectives: [
      { type: 'kill_gang', gangIndex: 1, count: 8, label: 'Eliminate 0/8 Grove Street' },
    ],
    prereqs: ['gang_trouble'],
  },
  {
    id: 'speed_demon',
    title: 'Speed Demon',
    description: 'Get in the fastest car you can find and maintain top speed for 10 seconds straight.',
    giverPos: { x: 160, z: 60 },
    giverName: 'Turbo',
    rewards: { money: 250 },
    objectives: [
      { type: 'reach_speed', speed: 25, duration: 10, label: 'Maintain top speed 0/10s' },
    ],
    prereqs: [],
  },
  {
    id: 'vigilante',
    title: 'Vigilante',
    description: 'Three dangerous criminals are on the loose. Hunt them down and bring justice.',
    giverPos: { x: -160, z: 120 },
    giverName: 'Detective Ray',
    rewards: { money: 500 },
    objectives: [
      { type: 'kill_targets', count: 3, label: 'Eliminate 0/3 criminals' },
    ],
    prereqs: ['hired_muscle'],
    spawnCriminals: 3,
  },
];

// ── Materials ──────────────────────────────────────────────────────────
const MARKER_COLOR = 0xFFFF00;
const OBJECTIVE_COLOR = 0x00FF88;
const CHECKPOINT_COLOR = 0x00CCFF;
const TARGET_COLOR = 0xFF3333;

let giverIconMat, giverBodyMat, objectiveMarkerGeo, objectiveMarkerMat;
let checkpointGeo, checkpointMat;

function initMaterials() {
  giverIconMat = new THREE.MeshStandardMaterial({
    color: MARKER_COLOR, emissive: MARKER_COLOR, emissiveIntensity: 2.0,
    transparent: true, opacity: 0.9
  });
  giverBodyMat = new THREE.MeshStandardMaterial({
    color: 0xFFDD44, roughness: 0.4
  });
  objectiveMarkerGeo = new THREE.CylinderGeometry(3, 3, 0.3, 24);
  objectiveMarkerMat = new THREE.MeshStandardMaterial({
    color: OBJECTIVE_COLOR, emissive: OBJECTIVE_COLOR, emissiveIntensity: 1.5,
    transparent: true, opacity: 0.5
  });
  checkpointGeo = new THREE.TorusGeometry(4, 0.4, 8, 24);
  checkpointMat = new THREE.MeshStandardMaterial({
    color: CHECKPOINT_COLOR, emissive: CHECKPOINT_COLOR, emissiveIntensity: 2.0,
    transparent: true, opacity: 0.7
  });
}

// ── Quest Giver NPC Creation ───────────────────────────────────────────
function createQuestGiver(def) {
  const group = new THREE.Group();
  group.position.set(def.giverPos.x, 0, def.giverPos.z);

  // Simple NPC body
  const bodyGeo = new THREE.CylinderGeometry(0.3, 0.3, 1.2, 8);
  const body = new THREE.Mesh(bodyGeo, giverBodyMat);
  body.position.y = 0.6;
  group.add(body);

  // Head
  const headGeo = new THREE.SphereGeometry(0.25, 8, 6);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xDEB887 });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.y = 1.45;
  group.add(head);

  // Floating "!" icon above
  const iconGroup = new THREE.Group();
  iconGroup.position.y = 2.5;

  // "!" using a thin tall box (stem) and small sphere (dot)
  const stemGeo = new THREE.BoxGeometry(0.2, 0.6, 0.2);
  const stem = new THREE.Mesh(stemGeo, giverIconMat);
  stem.position.y = 0.2;
  iconGroup.add(stem);

  const dotGeo = new THREE.SphereGeometry(0.12, 6, 6);
  const dot = new THREE.Mesh(dotGeo, giverIconMat);
  dot.position.y = -0.25;
  iconGroup.add(dot);

  group.add(iconGroup);

  scene.add(group);

  return {
    mesh: group,
    icon: iconGroup,
    questId: def.id,
    x: def.giverPos.x,
    z: def.giverPos.z,
    name: def.giverName,
  };
}

// ── Objective Marker (glowing ground circle) ───────────────────────────
function createObjectiveMarker(x, z) {
  const marker = new THREE.Mesh(objectiveMarkerGeo, objectiveMarkerMat.clone());
  marker.position.set(x, 0.2, z);
  scene.add(marker);
  return marker;
}

// ── Checkpoint Ring ────────────────────────────────────────────────────
function createCheckpointRing(x, z) {
  const ring = new THREE.Mesh(checkpointGeo, checkpointMat.clone());
  ring.position.set(x, 3, z);
  ring.rotation.x = Math.PI / 2;
  scene.add(ring);
  return ring;
}

// ── Target NPC (red-highlighted) ───────────────────────────────────────
function createTargetNPC(x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);

  const targetMat = new THREE.MeshStandardMaterial({
    color: TARGET_COLOR, emissive: TARGET_COLOR, emissiveIntensity: 0.8
  });

  // Body
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 8), targetMat);
  body.position.y = 0.6;
  group.add(body);

  // Head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), targetMat);
  head.position.y = 1.45;
  group.add(head);

  // Red arrow above head
  const arrowMat = new THREE.MeshStandardMaterial({
    color: 0xFF0000, emissive: 0xFF0000, emissiveIntensity: 2.0
  });
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.5, 6), arrowMat);
  arrow.position.y = 2.2;
  arrow.rotation.x = Math.PI;
  group.add(arrow);

  scene.add(group);

  return {
    mesh: group,
    x, z,
    alive: true,
    speed: 2 + Math.random() * 2,
    direction: Math.random() * Math.PI * 2,
    moveTimer: 3 + Math.random() * 3,
  };
}

// ── UI Helpers ─────────────────────────────────────────────────────────
function showNotification(text, type) {
  state.quests.notification = { text, timer: 3.5, type: type || 'info' };
  const el = document.getElementById('quest-notification');
  if (el) {
    el.textContent = text;
    el.className = 'quest-notif show ' + (type || 'info');
  }
}

function hideNotification() {
  const el = document.getElementById('quest-notification');
  if (el) el.className = 'quest-notif';
}

function updateObjectiveHUD(text) {
  const el = document.getElementById('quest-objective');
  if (el) {
    el.textContent = text;
    el.style.display = text ? 'block' : 'none';
  }
}

function showQuestDialog(def) {
  state.quests.dialogOpen = true;
  state.quests.dialogQuest = def;
  const el = document.getElementById('quest-dialog');
  if (!el) return;
  const titleEl = document.getElementById('quest-dialog-title');
  const descEl = document.getElementById('quest-dialog-desc');
  const rewardEl = document.getElementById('quest-dialog-reward');
  if (!titleEl || !descEl || !rewardEl) return;
  titleEl.textContent = def.title;
  descEl.textContent = def.description;
  const rewardText = [];
  if (def.rewards.money) rewardText.push('$' + def.rewards.money);
  if (def.rewards.weapon) rewardText.push(def.rewards.weapon);
  rewardEl.textContent = 'Reward: ' + rewardText.join(', ');
  // Update button labels for current input mode
  const acceptBtn = document.getElementById('quest-btn-accept');
  const declineBtn = document.getElementById('quest-btn-decline');
  if (acceptBtn) acceptBtn.textContent = state.inputMode === 'gamepad' ? '(A) ACCEPT' : '[Q] ACCEPT';
  if (declineBtn) declineBtn.textContent = state.inputMode === 'gamepad' ? '(B) DECLINE' : '[ESC] DECLINE';
  el.style.display = 'flex';
}

function hideQuestDialog() {
  state.quests.dialogOpen = false;
  state.quests.dialogQuest = null;
  const el = document.getElementById('quest-dialog');
  if (el) el.style.display = 'none';
}

function showInteractPrompt(show, text) {
  const el = document.getElementById('quest-interact-prompt');
  if (el) {
    el.textContent = text || '';
    el.style.display = show ? 'block' : 'none';
  }
}

function triggerCelebration() {
  state.quests.celebrationTimer = 2.0;
  const el = document.getElementById('quest-celebration');
  if (el) {
    el.style.display = 'flex';
    el.style.opacity = '1';
  }
}

function hideCelebration() {
  const el = document.getElementById('quest-celebration');
  if (el) {
    el.style.display = 'none';
    el.style.opacity = '0';
  }
}

// ── Cleanup helpers ────────────────────────────────────────────────────
function clearMarkers() {
  for (const m of state.quests.markers) {
    scene.remove(m);
    if (m.geometry) m.geometry.dispose();
  }
  state.quests.markers = [];
}

function clearCheckpoints() {
  for (const c of state.quests.checkpoints) {
    scene.remove(c);
    if (c.geometry) c.geometry.dispose();
  }
  state.quests.checkpoints = [];
}

function clearQuestVehicle() {
  if (state.quests.questVehicle) {
    // Remove from vehicles list
    const idx = state.vehicles.indexOf(state.quests.questVehicle);
    if (idx !== -1) state.vehicles.splice(idx, 1);
    scene.remove(state.quests.questVehicle.mesh);
    state.quests.questVehicle = null;
  }
}

function clearTargetNPCs() {
  const os = state.quests.objectiveState;
  if (os.targets) {
    for (const t of os.targets) {
      if (t.mesh) scene.remove(t.mesh);
    }
    os.targets = [];
  }
}

// ── Get quest status ───────────────────────────────────────────────────
function getQuestStatus(def) {
  if (state.quests.completed.includes(def.id)) return 'completed';
  if (state.quests.active === def.id) return 'active';
  // Check prereqs
  for (const p of def.prereqs) {
    if (!state.quests.completed.includes(p)) return 'locked';
  }
  return 'available';
}

// ── Start Quest ────────────────────────────────────────────────────────
function startQuest(def) {
  state.quests.active = def.id;
  state.quests.objectiveState = {
    currentObjective: 0,
    timer: 0,
    kills: 0,
    speedTimer: 0,
    checkpointIndex: 0,
    deliveryIndex: 0,
    raceTimer: 0,
    targets: [],
  };

  showNotification('MISSION STARTED: ' + def.title, 'start');

  // Hide the quest giver that gave this quest (remove "!" icon)
  for (const g of state.quests.givers) {
    if (g.questId === def.id && g.icon) {
      g.icon.visible = false;
    }
  }

  setupObjectives(def);
}

// ── Setup objectives for the current quest ─────────────────────────────
function setupObjectives(def) {
  clearMarkers();
  clearCheckpoints();
  clearQuestVehicle();
  clearTargetNPCs();

  const os = state.quests.objectiveState;
  const objIdx = os.currentObjective;
  if (objIdx >= def.objectives.length) return;

  const obj = def.objectives[objIdx];

  switch (obj.type) {
    case 'go_to_location': {
      const marker = createObjectiveMarker(obj.x, obj.z);
      state.quests.markers.push(marker);
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'collect_vehicle': {
      if (def.spawnVehicle) {
        const sv = def.spawnVehicle;
        const car = createDetailedCar(sv.x, sv.z, sv.rot, sv.color, { castShadow: true });
        car.isQuestVehicle = true;
        state.vehicles.push(car);
        state.quests.questVehicle = car;
        const marker = createObjectiveMarker(sv.x, sv.z);
        state.quests.markers.push(marker);
      }
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'deliver_vehicle': {
      const marker = createObjectiveMarker(obj.x, obj.z);
      state.quests.markers.push(marker);
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'checkpoint_race': {
      if (def.checkpoints) {
        os.raceTimer = obj.timeLimit;
        os.checkpointIndex = 0;
        for (let i = 0; i < def.checkpoints.length; i++) {
          const cp = def.checkpoints[i];
          const ring = createCheckpointRing(cp.x, cp.z);
          ring.visible = (i === 0); // only first visible
          state.quests.checkpoints.push(ring);
        }
      }
      updateObjectiveHUD(obj.label + ' (' + obj.timeLimit + 's)');
      break;
    }
    case 'survive_time': {
      os.timer = obj.duration;
      updateObjectiveHUD(obj.label + ' (' + Math.ceil(os.timer) + 's)');
      break;
    }
    case 'kill_npcs': {
      os.kills = 0;
      if (def.spawnTargets) {
        os.targets = [];
        for (let i = 0; i < def.spawnTargets; i++) {
          const angle = (i / def.spawnTargets) * Math.PI * 2;
          const dist = 40 + Math.random() * 60;
          const px = state.player.x + Math.cos(angle) * dist;
          const pz = state.player.z + Math.sin(angle) * dist;
          const t = createTargetNPC(px, Math.min(pz, HALF_CITY - 5));
          os.targets.push(t);
        }
      }
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'reach_wanted': {
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'delivery_run': {
      os.deliveryIndex = 0;
      os.raceTimer = obj.timeLimit;
      if (def.deliveryPoints && def.deliveryPoints.length > 0) {
        const dp = def.deliveryPoints[0];
        const marker = createObjectiveMarker(dp.x, dp.z);
        state.quests.markers.push(marker);
      }
      updateObjectiveHUD(obj.label.replace('0/', '0/') + ' (' + obj.timeLimit + 's)');
      break;
    }
    case 'kill_gang': {
      os.kills = 0;
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'reach_speed': {
      os.speedTimer = 0;
      updateObjectiveHUD(obj.label);
      break;
    }
    case 'kill_targets': {
      os.kills = 0;
      if (def.spawnCriminals) {
        os.targets = [];
        for (let i = 0; i < def.spawnCriminals; i++) {
          const angle = (i / def.spawnCriminals) * Math.PI * 2;
          const dist = 80 + Math.random() * 100;
          const px = state.player.x + Math.cos(angle) * dist;
          const pz = state.player.z + Math.sin(angle) * dist;
          const t = createTargetNPC(px, Math.min(pz, HALF_CITY - 5));
          os.targets.push(t);
        }
      }
      updateObjectiveHUD(obj.label);
      break;
    }
  }
}

// ── Advance to next objective ──────────────────────────────────────────
function advanceObjective(def) {
  const os = state.quests.objectiveState;
  os.currentObjective++;

  if (os.currentObjective >= def.objectives.length) {
    completeQuest(def);
    return;
  }

  showNotification('Objective Complete!', 'progress');
  setupObjectives(def);
}

// ── Complete Quest ─────────────────────────────────────────────────────
function completeQuest(def) {
  state.quests.completed.push(def.id);
  state.quests.active = null;

  // Give rewards
  if (def.rewards.money) state.money += def.rewards.money;
  if (def.rewards.weapon) addWeapon(def.rewards.weapon);

  clearMarkers();
  clearCheckpoints();
  clearQuestVehicle();
  clearTargetNPCs();
  updateObjectiveHUD('');

  showNotification('MISSION COMPLETE: ' + def.title + '  +$' + (def.rewards.money || 0), 'complete');
  triggerCelebration();

  // Refresh giver icons for newly available quests
  refreshGiverIcons();
}

// ── Fail Quest ─────────────────────────────────────────────────────────
function failQuest(reason) {
  state.quests.active = null;

  clearMarkers();
  clearCheckpoints();
  clearQuestVehicle();
  clearTargetNPCs();
  updateObjectiveHUD('');

  showNotification('MISSION FAILED: ' + (reason || ''), 'fail');

  // Restore giver icon
  refreshGiverIcons();
}

// ── Refresh which givers show icons ────────────────────────────────────
function refreshGiverIcons() {
  for (const g of state.quests.givers) {
    const def = QUEST_DEFS.find(d => d.id === g.questId);
    if (!def) continue;
    const status = getQuestStatus(def);
    if (g.icon) {
      g.icon.visible = (status === 'available');
    }
    g.mesh.visible = (status === 'available' || status === 'active');
  }
}

// ── Get player position helper ─────────────────────────────────────────
function getPlayerPos() {
  if (state.isInVehicle && state.currentVehicle) {
    return { x: state.currentVehicle.x, z: state.currentVehicle.z };
  }
  return { x: state.player.x, z: state.player.z };
}

// ── Check if player is in a gang zone ──────────────────────────────────
function isPlayerInGangZone(gangIndex) {
  const pp = getPlayerPos();
  const col = Math.floor((pp.x + HALF_CITY) / CELL);
  const row = Math.floor((pp.z + HALF_CITY) / CELL);
  const cells = GANG_ZONES[gangIndex].cells;
  for (const [r, c] of cells) {
    if (r === row && c === col) return true;
  }
  return false;
}

// ── Target NPC collision with player bullets ───────────────────────────
function checkTargetHits() {
  const os = state.quests.objectiveState;
  if (!os.targets || os.targets.length === 0) return 0;

  let killCount = 0;
  const pp = getPlayerPos();

  for (const t of os.targets) {
    if (!t.alive) continue;

    // Check player bullets
    for (let i = state.playerBullets.length - 1; i >= 0; i--) {
      const b = state.playerBullets[i];
      const dx = t.x - b.x, dz = t.z - b.z;
      if (dx * dx + dz * dz < 4) {
        t.alive = false;
        t.mesh.visible = false;
        killCount++;
        break;
      }
    }

    // Check punch range
    if (t.alive && !state.isInVehicle && state.isPunching) {
      const dx = t.x - state.player.x, dz = t.z - state.player.z;
      if (dx * dx + dz * dz < 6) {
        t.alive = false;
        t.mesh.visible = false;
        killCount++;
      }
    }
  }

  return killCount;
}

// ── Update target NPC movement ─────────────────────────────────────────
function updateTargetNPCs(dt) {
  const os = state.quests.objectiveState;
  if (!os.targets) return;

  for (const t of os.targets) {
    if (!t.alive) continue;

    t.moveTimer -= dt;
    if (t.moveTimer <= 0) {
      t.direction = Math.random() * Math.PI * 2;
      t.moveTimer = 3 + Math.random() * 3;
    }

    t.x += Math.sin(t.direction) * t.speed * dt;
    t.z += Math.cos(t.direction) * t.speed * dt;
    t.z = Math.min(t.z, HALF_CITY - 5);
    t.mesh.position.set(t.x, 0, t.z);
    t.mesh.rotation.y = t.direction;

    // Bob the arrow
    const arrow = t.mesh.children[2]; // 3rd child is the arrow
    if (arrow) {
      arrow.position.y = 2.2 + Math.sin(state.elapsedTime * 4) * 0.2;
    }
  }
}

// ── INIT ───────────────────────────────────────────────────────────────
export function initQuests() {
  initMaterials();

  state.quests.definitions = QUEST_DEFS;

  // Create quest givers for all quests
  for (const def of QUEST_DEFS) {
    const giver = createQuestGiver(def);
    state.quests.givers.push(giver);
  }

  refreshGiverIcons();

  // Set up Accept / Decline button handlers
  const acceptBtn = document.getElementById('quest-btn-accept');
  const declineBtn = document.getElementById('quest-btn-decline');
  if (acceptBtn) {
    acceptBtn.addEventListener('click', () => {
      const def = state.quests.dialogQuest;
      if (def) {
        hideQuestDialog();
        startQuest(def);
      }
    });
  }
  if (declineBtn) {
    declineBtn.addEventListener('click', () => {
      hideQuestDialog();
    });
  }

  // Set up Q key to interact with quest givers
  document.addEventListener('keydown', (e) => {
    if (e.code === 'KeyQ' && !state.isDead) {
      if (state.quests.dialogOpen) {
        // Accept quest
        const def = state.quests.dialogQuest;
        if (def) {
          hideQuestDialog();
          startQuest(def);
        }
        return;
      }

      // Check nearby quest givers
      const pp = getPlayerPos();
      for (const g of state.quests.givers) {
        const dx = g.x - pp.x, dz = g.z - pp.z;
        if (dx * dx + dz * dz < 25) {
          const def = QUEST_DEFS.find(d => d.id === g.questId);
          if (!def) continue;
          const status = getQuestStatus(def);
          if (status === 'available') {
            showQuestDialog(def);
            return;
          }
        }
      }
    }

    // Escape to decline/close dialog
    if (e.code === 'Escape' && state.quests.dialogOpen) {
      hideQuestDialog();
    }
  });
}

// ── UPDATE (called each frame) ─────────────────────────────────────────
export function updateQuests(dt) {
  if (!state.player) return;

  const pp = getPlayerPos();

  // ── Animate quest giver icons ──────────────────────────────────────
  for (const g of state.quests.givers) {
    if (g.icon && g.icon.visible) {
      g.icon.position.y = 2.5 + Math.sin(state.elapsedTime * 3) * 0.3;
      g.icon.rotation.y = state.elapsedTime * 2;
    }
  }

  // ── Animate objective markers ──────────────────────────────────────
  for (const m of state.quests.markers) {
    m.rotation.y += dt * 2;
    m.material.opacity = 0.3 + Math.sin(state.elapsedTime * 4) * 0.2;
  }

  // ── Animate checkpoints ────────────────────────────────────────────
  for (const c of state.quests.checkpoints) {
    if (c.visible) {
      c.rotation.z += dt * 3;
      c.material.opacity = 0.5 + Math.sin(state.elapsedTime * 5) * 0.2;
    }
  }

  // ── Auto-close dialog if player walks away ─────────────────────────
  if (state.quests.dialogOpen && state.quests.dialogQuest) {
    const qid = state.quests.dialogQuest.id;
    let tooFar = true;
    for (const g of state.quests.givers) {
      if (g.questId === qid) {
        const dx = g.x - pp.x, dz = g.z - pp.z;
        if (dx * dx + dz * dz < 36) { tooFar = false; }
        break;
      }
    }
    if (tooFar) hideQuestDialog();
  }

  // ── Show interact prompt near quest givers ─────────────────────────
  let showPrompt = false;
  if (!state.quests.active && !state.quests.dialogOpen) {
    for (const g of state.quests.givers) {
      const def = QUEST_DEFS.find(d => d.id === g.questId);
      if (!def) continue;
      if (getQuestStatus(def) !== 'available') continue;
      const dx = g.x - pp.x, dz = g.z - pp.z;
      if (dx * dx + dz * dz < 25) {
        showPrompt = true;
        const prefix = state.inputMode === 'gamepad' ? 'Press (R3) to talk to '
          : state.isMobile ? 'Tap Q to talk to ' : 'Press Q to talk to ';
        showInteractPrompt(true, prefix + g.name);
        break;
      }
    }
  }
  if (!showPrompt && !state.quests.dialogOpen) {
    showInteractPrompt(false);
  }

  // ── Notification timer ─────────────────────────────────────────────
  if (state.quests.notification.timer > 0) {
    state.quests.notification.timer -= dt;
    if (state.quests.notification.timer <= 0) {
      hideNotification();
    }
  }

  // ── Celebration timer ──────────────────────────────────────────────
  if (state.quests.celebrationTimer > 0) {
    state.quests.celebrationTimer -= dt;
    const el = document.getElementById('quest-celebration');
    if (el) {
      el.style.opacity = String(Math.min(1, state.quests.celebrationTimer));
    }
    if (state.quests.celebrationTimer <= 0) {
      hideCelebration();
    }
  }

  // ── If no active quest, nothing more to do ─────────────────────────
  if (!state.quests.active) return;

  const def = QUEST_DEFS.find(d => d.id === state.quests.active);
  if (!def) return;

  const os = state.quests.objectiveState;
  const objIdx = os.currentObjective;
  if (objIdx >= def.objectives.length) return;
  const obj = def.objectives[objIdx];

  // ── Fail on death ──────────────────────────────────────────────────
  if (state.isDead) {
    failQuest('You died!');
    return;
  }

  // ── Update target NPCs ────────────────────────────────────────────
  updateTargetNPCs(dt);

  // ── Objective-specific checks ──────────────────────────────────────
  switch (obj.type) {
    case 'go_to_location': {
      const dx = obj.x - pp.x, dz = obj.z - pp.z;
      if (dx * dx + dz * dz < obj.radius * obj.radius) {
        advanceObjective(def);
      }
      break;
    }

    case 'collect_vehicle': {
      // Player must enter the quest vehicle
      if (state.isInVehicle && state.currentVehicle &&
          state.currentVehicle.isQuestVehicle) {
        clearMarkers();
        advanceObjective(def);
      }
      break;
    }

    case 'deliver_vehicle': {
      if (state.isInVehicle && state.currentVehicle &&
          state.currentVehicle.isQuestVehicle) {
        const dx = obj.x - state.currentVehicle.x;
        const dz = obj.z - state.currentVehicle.z;
        if (dx * dx + dz * dz < obj.radius * obj.radius) {
          advanceObjective(def);
        }
      }
      // Fail if they exit the quest vehicle during delivery
      if (!state.isInVehicle && os.currentObjective > 0 &&
          def.objectives[os.currentObjective - 1]?.type === 'collect_vehicle') {
        // They were supposed to deliver but got out - just keep objective active
      }
      break;
    }

    case 'checkpoint_race': {
      os.raceTimer -= dt;
      const cpIdx = os.checkpointIndex;
      if (cpIdx < state.quests.checkpoints.length) {
        const cp = def.checkpoints[cpIdx];
        const dx = cp.x - pp.x, dz = cp.z - pp.z;
        if (dx * dx + dz * dz < 64) {
          // Hit checkpoint
          state.quests.checkpoints[cpIdx].visible = false;
          os.checkpointIndex++;
          if (os.checkpointIndex < state.quests.checkpoints.length) {
            state.quests.checkpoints[os.checkpointIndex].visible = true;
            showNotification('Checkpoint ' + os.checkpointIndex + '/' + def.checkpoints.length, 'progress');
          }
        }
      }
      updateObjectiveHUD(obj.label + ' (' + Math.ceil(os.raceTimer) + 's) ' +
        os.checkpointIndex + '/' + def.checkpoints.length);

      if (os.checkpointIndex >= def.checkpoints.length) {
        advanceObjective(def);
      } else if (os.raceTimer <= 0) {
        failQuest('Time ran out!');
      }
      break;
    }

    case 'survive_time': {
      os.timer -= dt;
      updateObjectiveHUD(obj.label + ' (' + Math.ceil(Math.max(0, os.timer)) + 's)');
      if (os.timer <= 0) {
        advanceObjective(def);
      }
      break;
    }

    case 'kill_npcs': {
      const newKills = checkTargetHits();
      os.kills += newKills;
      updateObjectiveHUD(obj.label.replace(/\d+\//, os.kills + '/'));
      if (os.kills >= obj.count) {
        advanceObjective(def);
      }
      break;
    }

    case 'reach_wanted': {
      if (state.wantedLevel >= obj.level) {
        advanceObjective(def);
      }
      updateObjectiveHUD(obj.label + ' (Current: ' + state.wantedLevel + ' stars)');
      break;
    }

    case 'delivery_run': {
      os.raceTimer -= dt;
      const dp = def.deliveryPoints;
      const di = os.deliveryIndex;

      // Check vehicle health
      if (state.isInVehicle && state.currentVehicle) {
        if (state.currentVehicle.health < obj.minVehicleHealth) {
          failQuest('Vehicle too damaged!');
          break;
        }
      }

      if (di < dp.length) {
        const dx = dp[di].x - pp.x, dz = dp[di].z - pp.z;
        if (dx * dx + dz * dz < 100) {
          os.deliveryIndex++;
          clearMarkers();
          if (os.deliveryIndex < dp.length) {
            const nextDp = dp[os.deliveryIndex];
            const marker = createObjectiveMarker(nextDp.x, nextDp.z);
            state.quests.markers.push(marker);
            showNotification('Delivery ' + os.deliveryIndex + '/' + dp.length, 'progress');
          }
        }
      }

      const total = dp.length;
      updateObjectiveHUD(obj.label.replace(/\d+\//, os.deliveryIndex + '/') +
        ' (' + Math.ceil(os.raceTimer) + 's)');

      if (os.deliveryIndex >= total) {
        advanceObjective(def);
      } else if (os.raceTimer <= 0) {
        failQuest('Time ran out!');
      }
      break;
    }

    case 'kill_gang': {
      // Count dead gang NPCs of the target gang
      // Known limitation: counts all dead gang NPCs, including those killed by rival gangs
      // in ambient violence, not just player kills. Fixing requires cross-file changes.
      let deadCount = 0;
      for (const gnpc of state.gangNpcs) {
        if (gnpc.gangIndex === obj.gangIndex && gnpc.dead) {
          deadCount++;
        }
      }
      // Track delta since quest start
      if (os._gangDeadBaseline === undefined) {
        os._gangDeadBaseline = deadCount;
      }
      const questKills = deadCount - os._gangDeadBaseline;
      os.kills = Math.max(os.kills, questKills);
      updateObjectiveHUD(obj.label.replace(/\d+\//, Math.min(os.kills, obj.count) + '/'));
      if (os.kills >= obj.count) {
        advanceObjective(def);
      }
      break;
    }

    case 'reach_speed': {
      if (state.isInVehicle && state.currentVehicle) {
        const spd = Math.abs(state.currentVehicle.speed);
        if (spd >= obj.speed) {
          os.speedTimer += dt;
        } else {
          os.speedTimer = Math.max(0, os.speedTimer - dt * 2);
        }
      } else {
        os.speedTimer = Math.max(0, os.speedTimer - dt * 2);
      }
      updateObjectiveHUD(obj.label.replace(/\d+\//, Math.floor(os.speedTimer) + '/'));
      if (os.speedTimer >= obj.duration) {
        advanceObjective(def);
      }
      break;
    }

    case 'kill_targets': {
      const newKills = checkTargetHits();
      os.kills += newKills;
      updateObjectiveHUD(obj.label.replace(/\d+\//, os.kills + '/'));
      if (os.kills >= obj.count) {
        advanceObjective(def);
      }
      break;
    }
  }
}

// ── Draw quest markers on minimap ──────────────────────────────────────
export function drawQuestMinimap(ctx, size, viewRadius, px, pz, rot) {
  const scale = size / (viewRadius * 2);
  const halfSize = size / 2;

  ctx.save();
  ctx.translate(halfSize, halfSize);
  ctx.rotate(rot);

  // Quest givers — yellow "!" dots
  for (const g of state.quests.givers) {
    const def = QUEST_DEFS.find(d => d.id === g.questId);
    if (!def) continue;
    if (getQuestStatus(def) !== 'available') continue;
    const gx = (g.x - px) * scale, gz = (g.z - pz) * scale;
    if (Math.abs(gx) < halfSize && Math.abs(gz) < halfSize) {
      // Yellow filled circle with "!" text
      ctx.fillStyle = '#FFD700';
      ctx.beginPath();
      ctx.arc(gx, gz, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.font = 'bold 8px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', gx, gz + 0.5);
    }
  }

  // Active objective markers — green circles
  for (const m of state.quests.markers) {
    const mx = (m.position.x - px) * scale, mz = (m.position.z - pz) * scale;
    if (Math.abs(mx) < halfSize && Math.abs(mz) < halfSize) {
      ctx.strokeStyle = '#00FF88';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(mx, mz, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0, 255, 136, 0.3)';
      ctx.fill();
    }
  }

  // Active checkpoints — cyan ring
  if (state.quests.checkpoints.length > 0) {
    const os = state.quests.objectiveState;
    const cpIdx = os.checkpointIndex || 0;
    const def = QUEST_DEFS.find(d => d.id === state.quests.active);
    if (def && def.checkpoints && cpIdx < def.checkpoints.length) {
      const cp = def.checkpoints[cpIdx];
      const cx = (cp.x - px) * scale, cz = (cp.z - pz) * scale;
      if (Math.abs(cx) < halfSize && Math.abs(cz) < halfSize) {
        ctx.strokeStyle = '#00CCFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cz, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  // Target NPCs — red dots
  const os = state.quests.objectiveState;
  if (os.targets) {
    for (const t of os.targets) {
      if (!t.alive) continue;
      const tx = (t.x - px) * scale, tz = (t.z - pz) * scale;
      if (Math.abs(tx) < halfSize && Math.abs(tz) < halfSize) {
        ctx.fillStyle = '#FF3333';
        ctx.beginPath();
        ctx.arc(tx, tz, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Quest vehicle marker
  if (state.quests.questVehicle && !state.isInVehicle) {
    const qv = state.quests.questVehicle;
    const qx = (qv.x - px) * scale, qz = (qv.z - pz) * scale;
    if (Math.abs(qx) < halfSize && Math.abs(qz) < halfSize) {
      ctx.fillStyle = '#FF69B4';
      ctx.beginPath();
      ctx.arc(qx, qz, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}
