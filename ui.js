// ── UI System: Notifications, Phone Menu, Area Discovery, Achievements, Weapon Wheel ──
import { state } from './state.js';
import { RADIO_STATIONS, CELL, HALF_CITY, GRID } from './constants.js';
import { DISTRICT_MAP, getDistrict } from './city-constants.js';
import { switchRadio } from './audio.js';

// ── District display names ─────────────────────────────────────────────
const DISTRICT_NAMES = {
  DT: 'Downtown',
  COM: 'Commercial District',
  RES: 'Residential Area',
  IND: 'Industrial Zone',
  PARK: 'The Park',
  LOT: 'Parking Lot',
};

// ── Achievement definitions ────────────────────────────────────────────
const ACHIEVEMENT_DEFS = {
  firstBlood:     { title: 'First Blood',      desc: 'Took down your first NPC' },
  grandTheftAuto: { title: 'Grand Theft Auto',  desc: 'Stole your first car' },
  speedDemon:     { title: 'Speed Demon',       desc: 'Hit maximum speed in a vehicle' },
  tourist:        { title: 'Tourist',            desc: 'Visited every district' },
  publicEnemy:    { title: 'Public Enemy',       desc: 'Reached 5-star wanted level' },
  gunOwner:       { title: 'Packing Heat',       desc: 'Purchased your first gun' },
  moneyBags:      { title: 'Money Bags',          desc: 'Accumulated $1,000' },
  survivor:       { title: 'Survivor',            desc: 'Survived a wasted and came back' },
};

// ── Notification queue ─────────────────────────────────────────────────
const MAX_VISIBLE_TOASTS = 3;
let activeToasts = [];
let toastQueue = [];

// ── Phone state ────────────────────────────────────────────────────────
let phoneOpen = false;
let phoneTab = 'stats';
let radioHoverIdx = 0;

// ── Weapon wheel state ─────────────────────────────────────────────────
let weaponWheelOpen = false;
let weaponWheelSelected = 0;

// ── Area name popup timer ──────────────────────────────────────────────
let areaNameTimer = 0;

// ── Money delta animation ──────────────────────────────────────────────
let moneyDeltas = [];
let lastMoney = 0;

// ── Achievement popup queue ────────────────────────────────────────────
let achievementQueue = [];
let activeAchievement = null;
let achievementTimer = 0;

// ── Cached DOM refs ────────────────────────────────────────────────────
let toastContainer;
let phoneEl;
let areaNameEl;
let moneyDeltaContainer;
let achievementBar;
let weaponWheelEl;
let phoneStatsContent;
let phoneMapCanvas;
let phoneMapCtx;
let phoneQuestsContent;
let phoneRadioContent;
let phoneTabButtons = {};

// ── Init ───────────────────────────────────────────────────────────────
export function initUI() {
  toastContainer = document.getElementById('toast-container');
  phoneEl = document.getElementById('phone-menu');
  areaNameEl = document.getElementById('area-name-popup');
  moneyDeltaContainer = document.getElementById('money-delta-container');
  achievementBar = document.getElementById('achievement-bar');
  weaponWheelEl = document.getElementById('weapon-wheel');
  phoneStatsContent = document.getElementById('phone-stats-content');
  phoneMapCanvas = document.getElementById('phone-map-canvas');
  phoneMapCtx = phoneMapCanvas ? phoneMapCanvas.getContext('2d') : null;
  phoneQuestsContent = document.getElementById('phone-quests-content');
  phoneRadioContent = document.getElementById('phone-radio-content');

  phoneTabButtons.stats = document.getElementById('phone-tab-stats');
  phoneTabButtons.map = document.getElementById('phone-tab-map');
  phoneTabButtons.quests = document.getElementById('phone-tab-quests');
  phoneTabButtons.radio = document.getElementById('phone-tab-radio');

  // Wire phone tab clicks
  for (const [tab, btn] of Object.entries(phoneTabButtons)) {
    if (btn) {
      btn.addEventListener('click', () => switchPhoneTab(tab));
    }
  }

  // Wire radio station clicks (built on first open)
  buildRadioList();

  lastMoney = state.money;

  // Key bindings
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);
}

// ── Key handling ───────────────────────────────────────────────────────
const PHONE_TABS = ['stats', 'map', 'quests', 'radio'];

function onKeyDown(e) {
  if (e.code === 'Tab') {
    e.preventDefault();
    togglePhone();
    return;
  }
  if (phoneOpen) {
    e.preventDefault();
    if (e.code === 'Escape') {
      closePhone();
      return;
    }
    const idx = PHONE_TABS.indexOf(phoneTab);
    if (e.code === 'ArrowLeft')  { switchPhoneTab(PHONE_TABS[(idx + 3) % 4]); return; }
    if (e.code === 'ArrowRight') { switchPhoneTab(PHONE_TABS[(idx + 1) % 4]); return; }
    if (phoneTab === 'radio') {
      if (e.code === 'ArrowUp')   { setRadioHover((radioHoverIdx + RADIO_STATIONS.length - 1) % RADIO_STATIONS.length); return; }
      if (e.code === 'ArrowDown') { setRadioHover((radioHoverIdx + 1) % RADIO_STATIONS.length); return; }
      if (e.code === 'Enter' || e.code === 'Space') { selectRadioStation(radioHoverIdx); return; }
    }
    if (e.code === 'Digit1') { switchPhoneTab('stats');  return; }
    if (e.code === 'Digit2') { switchPhoneTab('map');    return; }
    if (e.code === 'Digit3') { switchPhoneTab('quests'); return; }
    if (e.code === 'Digit4') { switchPhoneTab('radio');  return; }
    return;
  }
  if (e.code === 'KeyQ' && !phoneOpen && !state.isDead && !(state.quests && state.quests.dialogOpen)) {
    openWeaponWheel();
  }
}

function onKeyUp(e) {
  if (e.code === 'KeyQ' && weaponWheelOpen) {
    closeWeaponWheel();
  }
}

// ══════════════════════════════════════════════════════════════════════
// 1. NOTIFICATION / TOAST SYSTEM
// ══════════════════════════════════════════════════════════════════════
export function showNotification(message, type = 'info') {
  const toast = { message, type, el: null };

  if (activeToasts.length >= MAX_VISIBLE_TOASTS) {
    toastQueue.push(toast);
    return;
  }

  spawnToast(toast);
}

function spawnToast(toast) {
  const el = document.createElement('div');
  el.className = 'ui-toast ui-toast-' + toast.type;

  // Icon prefix
  let icon = '';
  switch (toast.type) {
    case 'money': icon = '$ '; break;
    case 'success': icon = '+ '; break;
    case 'warning': icon = '! '; break;
    case 'error': icon = 'X '; break;
    default: icon = ''; break;
  }
  el.textContent = icon + toast.message;
  toast.el = el;
  if (!toastContainer) return;
  toastContainer.appendChild(el);
  activeToasts.push(toast);

  // Slide in
  requestAnimationFrame(() => {
    el.classList.add('ui-toast-show');
  });

  // Auto dismiss
  setTimeout(() => dismissToast(toast), 3500);
}

function dismissToast(toast) {
  if (!toast.el) return;
  toast.el.classList.remove('ui-toast-show');
  toast.el.classList.add('ui-toast-hide');
  setTimeout(() => {
    if (toast.el && toast.el.parentNode) {
      toast.el.parentNode.removeChild(toast.el);
    }
    const idx = activeToasts.indexOf(toast);
    if (idx >= 0) activeToasts.splice(idx, 1);
    // Promote from queue
    if (toastQueue.length > 0 && activeToasts.length < MAX_VISIBLE_TOASTS) {
      spawnToast(toastQueue.shift());
    }
  }, 400);
}

// ══════════════════════════════════════════════════════════════════════
// 2. PHONE MENU
// ══════════════════════════════════════════════════════════════════════
function togglePhone() {
  if (phoneOpen) closePhone();
  else openPhone();
}

function openPhone() {
  phoneOpen = true;
  state.ui.phoneOpen = true;
  phoneEl?.classList.add('phone-open');
  switchPhoneTab(phoneTab);
  // Update phone hint for current input mode
  const hint = document.getElementById('phone-close-hint');
  if (hint) {
    hint.innerHTML = state.inputMode === 'gamepad'
      ? 'LB / RB switch tabs &nbsp;|&nbsp; D-Pad navigate &nbsp;|&nbsp; Start close'
      : '\u2190 \u2192 switch tabs &nbsp;|&nbsp; 1-4 jump &nbsp;|&nbsp; TAB / ESC close';
  }
}

function closePhone() {
  phoneOpen = false;
  state.ui.phoneOpen = false;
  phoneEl?.classList.remove('phone-open');
}

function switchPhoneTab(tab) {
  phoneTab = tab;
  // Update tab button active states
  for (const [t, btn] of Object.entries(phoneTabButtons)) {
    if (btn) btn.classList.toggle('phone-tab-active', t === tab);
  }
  // Show/hide panels
  const statsPanel = document.getElementById('phone-panel-stats');
  const mapPanel = document.getElementById('phone-panel-map');
  const questsPanel = document.getElementById('phone-panel-quests');
  const radioPanel = document.getElementById('phone-panel-radio');
  if (statsPanel) statsPanel.style.display = tab === 'stats' ? 'block' : 'none';
  if (mapPanel) mapPanel.style.display = tab === 'map' ? 'block' : 'none';
  if (questsPanel) questsPanel.style.display = tab === 'quests' ? 'block' : 'none';
  if (radioPanel) radioPanel.style.display = tab === 'radio' ? 'block' : 'none';

  if (tab === 'stats') updatePhoneStats();
  if (tab === 'map') drawPhoneMap();
}

function updatePhoneStats() {
  if (!phoneStatsContent) return;
  const s = state.ui.stats;
  const timePlayed = formatTime(state.elapsedTime);
  phoneStatsContent.innerHTML =
    `<div class="phone-stat-row"><span>Money</span><span class="phone-stat-val" style="color:#39FF14">$${state.money.toLocaleString()}</span></div>` +
    `<div class="phone-stat-row"><span>Health</span><span class="phone-stat-val">${Math.round(state.health)}%</span></div>` +
    `<div class="phone-stat-row"><span>Wanted Level</span><span class="phone-stat-val">${'★'.repeat(state.wantedLevel)}${'☆'.repeat(5 - state.wantedLevel)}</span></div>` +
    `<div class="phone-stat-row"><span>People Punched</span><span class="phone-stat-val">${s.peoplePunched}</span></div>` +
    `<div class="phone-stat-row"><span>NPC Kills</span><span class="phone-stat-val">${state.killCount}</span></div>` +
    `<div class="phone-stat-row"><span>Cars Stolen</span><span class="phone-stat-val">${s.carsStolen}</span></div>` +
    `<div class="phone-stat-row"><span>Distance Walked</span><span class="phone-stat-val">${Math.round(s.distanceWalked)}m</span></div>` +
    `<div class="phone-stat-row"><span>Distance Driven</span><span class="phone-stat-val">${Math.round(s.distanceDriven)}m</span></div>` +
    `<div class="phone-stat-row"><span>Time Played</span><span class="phone-stat-val">${timePlayed}</span></div>` +
    `<div class="phone-stat-row"><span>Districts Found</span><span class="phone-stat-val">${state.ui.discoveredAreas.size}/${Object.keys(DISTRICT_NAMES).length}</span></div>`;
}

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}

function drawPhoneMap() {
  if (!phoneMapCtx) return;
  const ctx = phoneMapCtx;
  const w = phoneMapCanvas.width;
  const h = phoneMapCanvas.height;
  ctx.clearRect(0, 0, w, h);

  // Background
  ctx.fillStyle = 'rgba(15, 20, 15, 0.95)';
  ctx.fillRect(0, 0, w, h);

  const cellW = w / GRID;
  const cellH = h / GRID;

  // District colors
  const districtColors = {
    DT:   'rgba(80, 120, 180, 0.7)',
    COM:  'rgba(180, 150, 60, 0.7)',
    RES:  'rgba(140, 100, 60, 0.7)',
    IND:  'rgba(80, 80, 70, 0.7)',
    PARK: 'rgba(40, 140, 40, 0.7)',
    LOT:  'rgba(60, 60, 60, 0.7)',
  };

  // Draw grid cells
  for (let gi = 0; gi < GRID; gi++) {
    for (let gj = 0; gj < GRID; gj++) {
      const dist = getDistrict(gi, gj);
      ctx.fillStyle = districtColors[dist] || 'rgba(50,50,50,0.7)';
      ctx.fillRect(gj * cellW + 1, gi * cellH + 1, cellW - 2, cellH - 2);
    }
  }

  // Draw district labels (centered in largest contiguous area)
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labelPositions = {
    DT:   { x: 4.5, y: 3.5 },
    COM:  { x: 6.5, y: 6.5 },
    RES:  { x: 1, y: 8 },
    IND:  { x: 0.5, y: 0.5 },
    PARK: { x: 9, y: 3 },
  };
  for (const [key, pos] of Object.entries(labelPositions)) {
    const name = DISTRICT_NAMES[key] || key;
    const discovered = state.ui.discoveredAreas.has(key);
    ctx.fillStyle = discovered ? '#ffffff' : 'rgba(255,255,255,0.3)';
    ctx.fillText(name, (pos.x + 0.5) * cellW, (pos.y + 0.5) * cellH);
  }

  // Player position
  const px = state.isInVehicle && state.currentVehicle ? state.currentVehicle.x : state.player.x;
  const pz = state.isInVehicle && state.currentVehicle ? state.currentVehicle.z : state.player.z;
  const mapX = ((px + HALF_CITY) / (HALF_CITY * 2)) * w;
  const mapY = ((pz + HALF_CITY) / (HALF_CITY * 2)) * h;

  // Player dot
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(mapX, mapY, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FF1493';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Player direction indicator
  const rot = state.camera.theta;
  ctx.strokeStyle = '#FF1493';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(mapX, mapY);
  ctx.lineTo(mapX - Math.sin(rot) * 10, mapY - Math.cos(rot) * 10);
  ctx.stroke();
}

function buildRadioList() {
  if (!phoneRadioContent) return;
  phoneRadioContent.innerHTML = '';

  const hint = document.createElement('div');
  hint.className = 'phone-radio-hint';
  hint.textContent = '↑ ↓ navigate  ·  Enter select  ·  click to tune';
  phoneRadioContent.appendChild(hint);

  RADIO_STATIONS.forEach((station, i) => {
    const row = document.createElement('div');
    row.className = 'phone-radio-row';
    row.dataset.idx = i;
    row.textContent = station;
    row.addEventListener('click', () => selectRadioStation(i));
    phoneRadioContent.appendChild(row);
  });

  updateRadioHighlight();
}

function setRadioHover(idx) {
  radioHoverIdx = idx;
  updateRadioHighlight();
  // Scroll into view
  const rows = phoneRadioContent.querySelectorAll('.phone-radio-row');
  if (rows[idx]) rows[idx].scrollIntoView({ block: 'nearest' });
}

function updateRadioHighlight() {
  if (!phoneRadioContent) return;
  const rows = phoneRadioContent.querySelectorAll('.phone-radio-row');
  rows.forEach((r, i) => {
    r.classList.toggle('radio-hover', i === radioHoverIdx);
  });
}

function selectRadioStation(idx) {
  switchRadio(idx);
  const popup = document.getElementById('radio-popup');
  if (!popup) return;
  popup.textContent = '\uD83D\uDCFB ' + RADIO_STATIONS[idx];
  popup.classList.add('show');
  state.radioVisible = true;
  state.radioTimer = 3;
  const rows = phoneRadioContent.querySelectorAll('.phone-radio-row');
  rows.forEach((r, i) => r.classList.toggle('radio-selected', i === idx));
  radioHoverIdx = idx;
  updateRadioHighlight();
}

// ══════════════════════════════════════════════════════════════════════
// 3. AREA DISCOVERY POPUPS
// ══════════════════════════════════════════════════════════════════════
export function showAreaName(name) {
  if (!areaNameEl) return;
  areaNameEl.textContent = name;
  areaNameEl.classList.remove('area-name-show');
  // Force reflow for re-trigger
  void areaNameEl.offsetWidth;
  areaNameEl.classList.add('area-name-show');
  areaNameTimer = 3.5;
}

function checkDistrictChange() {
  const px = state.isInVehicle && state.currentVehicle ? state.currentVehicle.x : state.player.x;
  const pz = state.isInVehicle && state.currentVehicle ? state.currentVehicle.z : state.player.z;

  // Convert world coords to grid indices
  const gj = Math.floor((px + HALF_CITY) / CELL);
  const gi = Math.floor((pz + HALF_CITY) / CELL);

  if (gi < 0 || gi >= GRID || gj < 0 || gj >= GRID) return;

  const district = getDistrict(gi, gj);
  const displayName = DISTRICT_NAMES[district];
  if (!displayName) return;

  // Track current district
  if (state.ui.currentDistrict !== district) {
    state.ui.currentDistrict = district;

    // First time discovering this area
    if (!state.ui.discoveredAreas.has(district)) {
      state.ui.discoveredAreas.add(district);
      showAreaName(displayName);
      showNotification('New area discovered: ' + displayName, 'info');

      // Check tourist achievement
      if (state.ui.discoveredAreas.size >= Object.keys(DISTRICT_NAMES).length) {
        unlockAchievement('tourist');
      }
    }
  }
}

// ══════════════════════════════════════════════════════════════════════
// 4. MONEY DELTA ANIMATION
// ══════════════════════════════════════════════════════════════════════
function checkMoneyChange() {
  const diff = state.money - lastMoney;
  if (diff !== 0) {
    spawnMoneyDelta(diff);
    lastMoney = state.money;

    // Money bags achievement
    if (state.money >= 1000 && !state.ui.achievements.has('moneyBags')) {
      unlockAchievement('moneyBags');
    }
  }
}

function spawnMoneyDelta(amount) {
  const el = document.createElement('div');
  el.className = 'money-delta ' + (amount > 0 ? 'money-delta-plus' : 'money-delta-minus');
  el.textContent = (amount > 0 ? '+$' : '-$') + Math.abs(amount).toLocaleString();
  if (!moneyDeltaContainer) return;
  moneyDeltaContainer.appendChild(el);

  // Trigger animation
  requestAnimationFrame(() => {
    el.classList.add('money-delta-animate');
  });

  // Remove after animation
  setTimeout(() => {
    if (el.parentNode) el.parentNode.removeChild(el);
  }, 1500);
}

// ══════════════════════════════════════════════════════════════════════
// 5. ACHIEVEMENT POPUPS
// ══════════════════════════════════════════════════════════════════════
export function showAchievement(title, description) {
  achievementQueue.push({ title, description });
}

function unlockAchievement(id) {
  if (state.ui.achievements.has(id)) return;
  state.ui.achievements.add(id);
  const def = ACHIEVEMENT_DEFS[id];
  if (def) {
    showAchievement(def.title, def.desc);
  }
}

function updateAchievementPopup(dt) {
  if (activeAchievement) {
    achievementTimer -= dt;
    if (achievementTimer <= 0) {
      achievementBar?.classList.remove('achievement-show');
      activeAchievement = null;
      // Small delay before next
      setTimeout(() => processAchievementQueue(), 400);
    }
  } else if (achievementQueue.length > 0 && !activeAchievement) {
    processAchievementQueue();
  }
}

function processAchievementQueue() {
  if (achievementQueue.length === 0) return;
  if (activeAchievement) return;
  const ach = achievementQueue.shift();
  activeAchievement = ach;
  achievementTimer = 4;

  if (!achievementBar) return;
  achievementBar.innerHTML =
    '<span class="achievement-trophy">&#127942;</span>' +
    '<div class="achievement-text">' +
    '<div class="achievement-title">' + ach.title + '</div>' +
    '<div class="achievement-desc">' + ach.description + '</div>' +
    '</div>';

  requestAnimationFrame(() => {
    achievementBar.classList.add('achievement-show');
  });
}

// ══════════════════════════════════════════════════════════════════════
// 6. WEAPON WHEEL
// ══════════════════════════════════════════════════════════════════════
export function openWeaponWheel() {
  if (state.isInVehicle) return;
  weaponWheelOpen = true;
  if (!weaponWheelEl) return;
  weaponWheelEl.classList.add('weapon-wheel-open');
  renderWeaponWheel();
}

export function closeWeaponWheel() {
  weaponWheelOpen = false;
  weaponWheelEl?.classList.remove('weapon-wheel-open');
}

function renderWeaponWheel() {
  const weapons = [
    { name: 'FIST', icon: '\u270A', hasIt: true, ammo: '' },
    { name: 'PISTOL', icon: '\uD83D\uDD2B', hasIt: state.hasGun, ammo: state.hasGun ? 'INF' : 'LOCKED' },
  ];

  let html = '<div class="ww-center">WEAPONS</div>';
  const count = weapons.length;
  const radius = 70;

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const w = weapons[i];
    const selected = i === weaponWheelSelected ? ' ww-item-selected' : '';
    const locked = !w.hasIt ? ' ww-item-locked' : '';
    html += `<div class="ww-item${selected}${locked}" style="transform:translate(${x}px,${y}px)" data-idx="${i}">
      <div class="ww-icon">${w.icon}</div>
      <div class="ww-name">${w.name}</div>
      <div class="ww-ammo">${w.ammo}</div>
    </div>`;
  }

  weaponWheelEl.innerHTML = html;

  // Mouse-based selection
  const items = weaponWheelEl.querySelectorAll('.ww-item');
  items.forEach((item) => {
    item.addEventListener('mouseenter', () => {
      const idx = parseInt(item.dataset.idx);
      weaponWheelSelected = idx;
      items.forEach(it => it.classList.remove('ww-item-selected'));
      item.classList.add('ww-item-selected');
    });
  });

  // Gamepad stick-based selection
  if (state.inputMode === 'gamepad' && state.gamepadWheelAngle !== null) {
    const stickAngle = state.gamepadWheelAngle;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < count; i++) {
      const itemAngle = (i / count) * Math.PI * 2 - Math.PI / 2;
      let diff = stickAngle - itemAngle;
      while (diff > Math.PI) diff -= 2 * Math.PI;
      while (diff < -Math.PI) diff += 2 * Math.PI;
      if (Math.abs(diff) < bestDist) {
        bestDist = Math.abs(diff);
        bestIdx = i;
      }
    }
    weaponWheelSelected = bestIdx;
    items.forEach((it, i) => {
      it.classList.toggle('ww-item-selected', i === bestIdx);
    });
  }
}

// ══════════════════════════════════════════════════════════════════════
// 7. STATS TRACKING
// ══════════════════════════════════════════════════════════════════════
let prevPx = 0, prevPz = 0;

function trackStats(dt) {
  const s = state.ui.stats;

  // Distance tracking
  const px = state.isInVehicle && state.currentVehicle ? state.currentVehicle.x : state.player.x;
  const pz = state.isInVehicle && state.currentVehicle ? state.currentVehicle.z : state.player.z;
  const dx = px - prevPx;
  const dz = pz - prevPz;
  const moved = Math.sqrt(dx * dx + dz * dz);

  // Clamp to avoid teleport spikes (respawn etc.)
  if (moved < 50) {
    if (state.isInVehicle) {
      s.distanceDriven += moved;
    } else {
      s.distanceWalked += moved;
    }
  }

  prevPx = px;
  prevPz = pz;

  // Speed demon check
  if (state.isInVehicle && state.currentVehicle) {
    const speed = Math.abs(state.currentVehicle.speed);
    if (speed >= state.currentVehicle.maxSpeed * 0.95) {
      unlockAchievement('speedDemon');
    }
  }

  // Public enemy check
  if (state.wantedLevel >= 5) {
    unlockAchievement('publicEnemy');
  }

  // Gun purchase check
  if (state.hasGun && !state.ui.achievements.has('gunOwner')) {
    unlockAchievement('gunOwner');
  }
}

// ══════════════════════════════════════════════════════════════════════
// 8. MAIN UPDATE
// ══════════════════════════════════════════════════════════════════════
export function updateUI(dt) {
  // Re-render weapon wheel while open for gamepad stick selection
  if (weaponWheelOpen && state.inputMode === 'gamepad' && state.gamepadWheelAngle !== null) {
    renderWeaponWheel();
  }

  // Stats
  trackStats(dt);

  // District detection
  checkDistrictChange();

  // Money delta
  checkMoneyChange();

  // Achievement popups
  updateAchievementPopup(dt);

  // Area name fadeout
  if (areaNameTimer > 0) {
    areaNameTimer -= dt;
    if (areaNameTimer <= 0) {
      areaNameEl?.classList.remove('area-name-show');
    }
  }

  // Update phone stats if open
  if (phoneOpen && phoneTab === 'stats') {
    updatePhoneStats();
  }
  if (phoneOpen && phoneTab === 'map') {
    drawPhoneMap();
  }
}

// ══════════════════════════════════════════════════════════════════════
// EXPORTED HELPERS for other systems to trigger
// ══════════════════════════════════════════════════════════════════════
export function notifyCarStolen() {
  state.ui.stats.carsStolen++;
  showNotification('Vehicle acquired', 'warning');
  if (state.ui.stats.carsStolen === 1) {
    unlockAchievement('grandTheftAuto');
  }
}

export function notifyKill() {
  state.ui.stats.peoplePunched++;
  if (state.ui.stats.peoplePunched === 1) {
    unlockAchievement('firstBlood');
  }
}

export function notifyWasted() {
  // Track for survivor achievement on next respawn
  state.ui._wastedOnce = true;
}

export function notifyRespawn() {
  if (state.ui._wastedOnce) {
    unlockAchievement('survivor');
  }
}

export function notifyWantedIncrease(level) {
  showNotification('Wanted Level Increased!  ' + '\u2605'.repeat(level), 'error');
}

export function notifyMoneyCollected(amount) {
  showNotification('Money collected: $' + amount, 'money');
}

export function notifyHealthPickup(amount) {
  showNotification('+' + amount + ' HP', 'success');
}

export function notifyGunPurchased() {
  showNotification('Purchased PISTOL', 'success');
}

export function isPhoneOpen() {
  return phoneOpen;
}
