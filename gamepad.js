// ── Gamepad (Xbox Controller) Support ──────────────────────────────────
import { state } from './state.js';
import { fireWeapon, cycleWeapon, switchWeaponByNumber, handleShopInput } from './inventory.js';
import { handleVehicleToggle } from './player.js';
import { isPhoneOpen, openWeaponWheel, closeWeaponWheel } from './ui.js';

// ── Constants ──────────────────────────────────────────────────────────
const DEADZONE_STICK = 0.15;
const CAMERA_SENSITIVITY = 4.0;
const CAMERA_SENSITIVITY_AIM = 2.0;
const CAMERA_PIXEL_SCALE = 300;

// Standard Gamepad API button indices (Xbox layout)
const BTN = {
  A: 0, B: 1, X: 2, Y: 3,
  LB: 4, RB: 5, LT: 6, RT: 7,
  BACK: 8, START: 9,
  L3: 10, R3: 11,
  DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
};

// ── Edge Detection State ───────────────────────────────────────────────
const prevButtons = new Float32Array(17);
let gamepadIndex = -1;
let weaponWheelHeld = false;
let shopNavCooldown = 0;
let menuNavCooldown = 0;

// ── Helpers ────────────────────────────────────────────────────────────
function applyDeadzone(value, deadzone) {
  if (Math.abs(value) < deadzone) return 0;
  const sign = Math.sign(value);
  return sign * (Math.abs(value) - deadzone) / (1 - deadzone);
}

// GTA-style non-linear response: slow inner zone, fast outer zone
function applyCameraResponseCurve(value) {
  return Math.sign(value) * Math.pow(Math.abs(value), 2.5);
}

function justPressed(gp, btnIndex) {
  return gp.buttons[btnIndex].pressed && prevButtons[btnIndex] < 0.5;
}

function justReleased(gp, btnIndex) {
  return !gp.buttons[btnIndex].pressed && prevButtons[btnIndex] >= 0.5;
}

function hasGamepadActivity(gp) {
  for (let i = 0; i < gp.axes.length; i++) {
    if (Math.abs(gp.axes[i]) > DEADZONE_STICK * 2) return true;
  }
  for (let i = 0; i < gp.buttons.length; i++) {
    if (gp.buttons[i].pressed) return true;
  }
  return false;
}

function dispatchKey(code, type) {
  document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
}

// ── Initialization ─────────────────────────────────────────────────────
export function initGamepad() {
  window.addEventListener('gamepadconnected', (e) => {
    gamepadIndex = e.gamepad.index;
    state.gamepadConnected = true;
    state.inputMode = 'gamepad';

    // Auto-hide pointer lock overlay for controller users
    const overlay = document.getElementById('click-overlay');
    if (overlay && !state.isMobile) {
      overlay.style.display = 'none';
    }
  });

  window.addEventListener('gamepaddisconnected', (e) => {
    if (e.gamepad.index === gamepadIndex) {
      gamepadIndex = -1;
      state.gamepadConnected = false;
      state.isAiming = false;
    }
  });
}

// ── Main Update (called every frame) ───────────────────────────────────
export function updateGamepad(dt) {
  if (gamepadIndex < 0) return;
  const gamepads = navigator.getGamepads();
  const gp = gamepads[gamepadIndex];
  if (!gp) return;

  // Switch input mode on any activity
  if (hasGamepadActivity(gp)) {
    state.inputMode = 'gamepad';
  }

  // Tick cooldowns
  shopNavCooldown = Math.max(0, shopNavCooldown - dt);
  menuNavCooldown = Math.max(0, menuNavCooldown - dt);

  handleLeftStick(gp);
  handleRightStick(gp, dt);
  handleTriggers(gp);
  handleButtons(gp);

  // Save previous frame button state
  for (let i = 0; i < gp.buttons.length && i < prevButtons.length; i++) {
    prevButtons[i] = gp.buttons[i].value;
  }
}

// ── Left Stick -> Movement ─────────────────────────────────────────────
function handleLeftStick(gp) {
  if (state.inputMode !== 'gamepad') return;

  const rawX = gp.axes[0];
  const rawY = gp.axes[1]; // -1 = up/forward

  const x = applyDeadzone(rawX, DEADZONE_STICK);
  const y = applyDeadzone(rawY, DEADZONE_STICK);

  const magnitude = Math.min(Math.sqrt(x * x + y * y), 1);
  const threshold = 0.25;

  state.keys['KeyW'] = y < -threshold;
  state.keys['KeyS'] = y > threshold;
  state.keys['KeyA'] = x < -threshold;
  state.keys['KeyD'] = x > threshold;

  // L3 = sprint when stick is deflected
  state.keys['ShiftLeft'] = gp.buttons[BTN.L3].pressed && magnitude > 0.5;
}

// ── Right Stick -> Camera ──────────────────────────────────────────────
function handleRightStick(gp, dt) {
  const rawX = gp.axes[2];
  const rawY = gp.axes[3];

  const x = applyDeadzone(rawX, DEADZONE_STICK);
  const y = applyDeadzone(rawY, DEADZONE_STICK);

  if (x === 0 && y === 0) return;

  const curvedX = applyCameraResponseCurve(x);
  const curvedY = applyCameraResponseCurve(y);

  const sens = state.isAiming ? CAMERA_SENSITIVITY_AIM : CAMERA_SENSITIVITY;

  state.mouse.dx += curvedX * sens * CAMERA_PIXEL_SCALE * dt;
  state.mouse.dy += curvedY * sens * CAMERA_PIXEL_SCALE * dt;
}

// ── Triggers (LT aim, RT fire) ─────────────────────────────────────────
function handleTriggers(gp) {
  const ltValue = gp.buttons[BTN.LT].value;
  const rtValue = gp.buttons[BTN.RT].value;

  state.isAiming = ltValue > 0.3;

  // RT fire: edge-detect for single-shot, continuous for auto weapons
  if (rtValue > 0.3 && !state.isInVehicle && !state.isDead && !state.shopMenuOpen && !state.interiorShopOpen && !isPhoneOpen()) {
    const wasPressed = prevButtons[BTN.RT] > 0.3;
    if (!wasPressed || isAutoWeapon()) {
      fireWeapon();
    }
  }
}

function isAutoWeapon() {
  return state.currentWeaponType === 'smg';
}

// ── Buttons (edge-detected, context-sensitive) ─────────────────────────
function handleButtons(gp) {
  // ── Quest dialog context ──────────────────────────────────────────
  if (state.quests && state.quests.dialogOpen) {
    if (justPressed(gp, BTN.A)) {
      dispatchKey('KeyQ', 'keydown');
      setTimeout(() => dispatchKey('KeyQ', 'keyup'), 50);
    }
    if (justPressed(gp, BTN.B)) {
      dispatchKey('Escape', 'keydown');
      setTimeout(() => dispatchKey('Escape', 'keyup'), 50);
    }
    savePrevButtons(gp);
    return;
  }

  // ── Phone open context ────────────────────────────────────────────
  if (isPhoneOpen()) {
    handlePhoneButtons(gp);
    savePrevButtons(gp);
    return;
  }

  // ── Shop menu context (gun store) ─────────────────────────────────
  if (state.shopMenuOpen) {
    handleShopButtons(gp);
    savePrevButtons(gp);
    return;
  }

  // ── Interior shop menu context ────────────────────────────────────
  if (state.interiorShopOpen) {
    handleInteriorShopButtons(gp);
    savePrevButtons(gp);
    return;
  }

  // ── Gameplay context: A = jump ──────────────────────────────────────
  if (state.inputMode === 'gamepad') {
    state.keys['Space'] = gp.buttons[BTN.A].pressed;
  }

  // ── Weapon wheel: Back button held ────────────────────────────────
  if (gp.buttons[BTN.BACK].pressed) {
    if (!weaponWheelHeld) {
      weaponWheelHeld = true;
      openWeaponWheel();
    }
    // Right stick selects weapon while held
    const wx = applyDeadzone(gp.axes[2], 0.3);
    const wy = applyDeadzone(gp.axes[3], 0.3);
    if (wx !== 0 || wy !== 0) {
      state.gamepadWheelAngle = Math.atan2(wy, wx);
    }
  } else if (weaponWheelHeld) {
    weaponWheelHeld = false;
    state.gamepadWheelAngle = null;
    closeWeaponWheel();
  }

  // ── Y: Enter/exit vehicle ─────────────────────────────────────────
  if (justPressed(gp, BTN.Y)) {
    if (!state.isDead && !isPhoneOpen()) {
      handleVehicleToggle();
    }
  }

  // ── X: Interact (F key) ──────────────────────────────────────────
  if (justPressed(gp, BTN.X)) {
    dispatchKey('KeyF', 'keydown');
    setTimeout(() => dispatchKey('KeyF', 'keyup'), 50);
  }

  // ── B: Rob store (R) in interiors, otherwise Cancel (Escape) ──────
  if (justPressed(gp, BTN.B)) {
    if (state.currentInterior !== null && state.nearInteraction) {
      dispatchKey('KeyR', 'keydown');
      setTimeout(() => dispatchKey('KeyR', 'keyup'), 50);
    } else {
      dispatchKey('Escape', 'keydown');
      setTimeout(() => dispatchKey('Escape', 'keyup'), 50);
    }
  }

  // ── Start: Phone toggle ───────────────────────────────────────────
  if (justPressed(gp, BTN.START)) {
    dispatchKey('Tab', 'keydown');
    setTimeout(() => dispatchKey('Tab', 'keyup'), 50);
  }

  // ── LB/RB: Cycle weapons (not in weapon wheel) ───────────────────
  if (!weaponWheelHeld) {
    if (justPressed(gp, BTN.LB)) cycleWeapon(-1);
    if (justPressed(gp, BTN.RB)) cycleWeapon(1);
  }

  // ── R3: Quest interact ────────────────────────────────────────────
  if (justPressed(gp, BTN.R3)) {
    dispatchKey('KeyQ', 'keydown');
    setTimeout(() => dispatchKey('KeyQ', 'keyup'), 50);
  }

  // ── D-pad: weapon quick-select (gameplay) ─────────────────────────
  if (justPressed(gp, BTN.DPAD_UP))    switchWeaponByNumber(1);
  if (justPressed(gp, BTN.DPAD_RIGHT)) switchWeaponByNumber(3);
  if (justPressed(gp, BTN.DPAD_DOWN))  switchWeaponByNumber(5);
  if (justPressed(gp, BTN.DPAD_LEFT))  switchWeaponByNumber(7);
}

// ── Phone menu buttons ─────────────────────────────────────────────────
function handlePhoneButtons(gp) {
  if (menuNavCooldown > 0) return;

  if (justPressed(gp, BTN.LB) || justPressed(gp, BTN.DPAD_LEFT)) {
    dispatchKey('ArrowLeft', 'keydown');
    menuNavCooldown = 0.2;
  }
  if (justPressed(gp, BTN.RB) || justPressed(gp, BTN.DPAD_RIGHT)) {
    dispatchKey('ArrowRight', 'keydown');
    menuNavCooldown = 0.2;
  }
  if (justPressed(gp, BTN.DPAD_UP)) {
    dispatchKey('ArrowUp', 'keydown');
    menuNavCooldown = 0.2;
  }
  if (justPressed(gp, BTN.DPAD_DOWN)) {
    dispatchKey('ArrowDown', 'keydown');
    menuNavCooldown = 0.2;
  }
  if (justPressed(gp, BTN.A)) {
    dispatchKey('Enter', 'keydown');
    setTimeout(() => dispatchKey('Enter', 'keyup'), 50);
  }
  if (justPressed(gp, BTN.B) || justPressed(gp, BTN.START)) {
    dispatchKey('Tab', 'keydown');
    setTimeout(() => dispatchKey('Tab', 'keyup'), 50);
  }

  // Left stick navigation with repeat delay
  const y = applyDeadzone(gp.axes[1], DEADZONE_STICK);
  if (Math.abs(y) > 0.6 && menuNavCooldown <= 0) {
    dispatchKey(y < 0 ? 'ArrowUp' : 'ArrowDown', 'keydown');
    menuNavCooldown = 0.2;
  }
}

// ── Shop menu buttons (gun store) ──────────────────────────────────────
function handleShopButtons(gp) {
  if (justPressed(gp, BTN.DPAD_UP))   handleShopInput('ArrowUp');
  if (justPressed(gp, BTN.DPAD_DOWN)) handleShopInput('ArrowDown');
  if (justPressed(gp, BTN.A))         handleShopInput('Enter');
  if (justPressed(gp, BTN.B))         handleShopInput('Escape');

  // Left stick navigation with repeat delay
  if (shopNavCooldown <= 0) {
    const y = applyDeadzone(gp.axes[1], DEADZONE_STICK);
    if (y < -0.6) { handleShopInput('ArrowUp');   shopNavCooldown = 0.2; }
    if (y > 0.6)  { handleShopInput('ArrowDown'); shopNavCooldown = 0.2; }
  }
}

// ── Interior shop menu buttons ──────────────────────────────────────────
function handleInteriorShopButtons(gp) {
  if (justPressed(gp, BTN.DPAD_UP)) {
    dispatchKey('ArrowUp', 'keydown');
  }
  if (justPressed(gp, BTN.DPAD_DOWN)) {
    dispatchKey('ArrowDown', 'keydown');
  }
  if (justPressed(gp, BTN.A)) {
    dispatchKey('Enter', 'keydown');
    setTimeout(() => dispatchKey('Enter', 'keyup'), 50);
  }
  if (justPressed(gp, BTN.B)) {
    dispatchKey('Escape', 'keydown');
    setTimeout(() => dispatchKey('Escape', 'keyup'), 50);
  }

  // Left stick navigation with repeat delay
  if (shopNavCooldown <= 0) {
    const y = applyDeadzone(gp.axes[1], DEADZONE_STICK);
    if (y < -0.6) { dispatchKey('ArrowUp', 'keydown'); shopNavCooldown = 0.2; }
    if (y > 0.6)  { dispatchKey('ArrowDown', 'keydown'); shopNavCooldown = 0.2; }
  }
}

// ── Utility ────────────────────────────────────────────────────────────
function savePrevButtons(gp) {
  // No-op: main updateGamepad saves prevButtons at the end of the frame
}

// ── Controls hint text ─────────────────────────────────────────────────
let lastPromptMode = null;

export function updateControlsHint() {
  if (state.inputMode === lastPromptMode) return;
  lastPromptMode = state.inputMode;

  const el = document.getElementById('controls-hint');
  if (!el) return;

  if (state.inputMode === 'gamepad') {
    el.textContent = 'L Stick \u2014 Move | R Stick \u2014 Look | L3 \u2014 Sprint | A \u2014 Jump | Y \u2014 Vehicle | X \u2014 Interact | RT \u2014 Fire | LT \u2014 Aim | Start \u2014 Phone';
    el.style.opacity = '1';
  } else if (state.inputMode === 'touch') {
    el.style.display = 'none';
  } else {
    el.textContent = 'WASD \u2014 Move | Mouse \u2014 Look | Shift \u2014 Sprint | Space \u2014 Jump | E \u2014 Enter/Exit Vehicle | Left Click \u2014 Attack | F \u2014 Interact/Shop | 1-7 \u2014 Weapons | TAB \u2014 Phone | Q \u2014 Talk';
    el.style.opacity = '1';
  }
}
