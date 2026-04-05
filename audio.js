// ── Procedural Audio System ─────────────────────────────────────────────
// All sounds generated via Web Audio API - no external files.

import { state } from './state.js';
import { RADIO_STATIONS, CELL, HALF_CITY, GRID } from './constants.js';
import { DISTRICT_MAP } from './city-constants.js';


// ── AudioContext & Master Nodes ────────────────────────────────────────
let ctx = null;
let masterGain = null;
let compressor = null;
let masterVolume = 0.5;

// ── State Tracking for Change Detection ────────────────────────────────
let prevWantedLevel = 0;
let prevHasGun = false;
let prevMoney = 0;
let prevHealth = 100;
let prevIsInVehicle = false;
let prevRainActive = false;
let prevIsDead = false;
let prevShakeTimer = 0;
let wasMoving = false;
let footstepPhase = 0;
let prevVehicleSpeed = 0;
let gearShiftCooldown = 0;
let currentGear = 0;
let hornCooldown = 0;
let ambientHornTimer = 3 + Math.random() * 8;
let sirenPhase = 0;
let radioAudio = null;       // HTML5 Audio element for MP3 playback
let radioGainNode = null;    // Web Audio gain node for radio volume
let radioSourceNode = null;  // MediaElementSource connecting Audio to Web Audio graph
let radioActive = false;
let currentRadioStation = -1;
let engineOsc = null;
let engineGain = null;
let engineLFO = null;
let engineLFOGain = null;
let engineRunning = false;
let rainSource = null;
let rainGain = null;
let rainFilter = null;
let rainRunning = false;
let ambientSource = null;
let ambientGain = null;
let ambientFilter = null;
let ambientRunning = false;
let heliOsc = null;
let heliGain = null;
let heliLFO = null;
let heliLFOGain = null;
let heliRunning = false;
let sirenOsc = null;
let sirenGain = null;
let sirenLFO = null;
let sirenRunning = false;

// ── Concurrent Sound Limiter ───────────────────────────────────────────
const MAX_ONE_SHOTS = 8;
let activeOneShots = 0;

function trackOneShot(duration) {
  if (activeOneShots >= MAX_ONE_SHOTS) return false;
  activeOneShots++;
  setTimeout(() => { activeOneShots = Math.max(0, activeOneShots - 1); }, duration * 1000);
  return true;
}

// ── Noise Buffer (shared, created once) ────────────────────────────────
let noiseBuffer = null;

function getNoiseBuffer() {
  if (noiseBuffer) return noiseBuffer;
  const length = ctx.sampleRate * 2;
  noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

// ── Helper: create a noise source node ─────────────────────────────────
function createNoiseSource() {
  const source = ctx.createBufferSource();
  source.buffer = getNoiseBuffer();
  source.loop = true;
  return source;
}

// ── Helper: get district at world position ─────────────────────────────
function getDistrictAt(x, z) {
  const col = Math.floor((x + HALF_CITY) / CELL);
  const row = Math.floor((z + HALF_CITY) / CELL);
  if (row < 0 || row >= GRID || col < 0 || col >= GRID) return 'RES';
  return DISTRICT_MAP[row][col];
}

// ── Init Audio ─────────────────────────────────────────────────────────
// Called once. Sets up AudioContext on first user interaction.
export function initAudio() {
  const startAudio = () => {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();

    // Master compressor to prevent clipping
    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 12;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.15;
    compressor.connect(ctx.destination);

    // Master gain
    masterGain = ctx.createGain();
    masterGain.gain.value = masterVolume;
    masterGain.connect(compressor);

    // Pre-generate noise buffer
    getNoiseBuffer();

    // Start ambient city drone
    startAmbientDrone();

    document.removeEventListener('click', startAudio);
    document.removeEventListener('keydown', startAudio);
    document.removeEventListener('touchstart', startAudio);
  };

  document.addEventListener('click', startAudio);
  document.addEventListener('keydown', startAudio);
  document.addEventListener('touchstart', startAudio);
}

// ── Set Master Volume ──────────────────────────────────────────────────
export function setMasterVolume(v) {
  masterVolume = Math.max(0, Math.min(1, v));
  if (masterGain) masterGain.gain.value = masterVolume;
}

// ═══════════════════════════════════════════════════════════════════════
//  CONTINUOUS SOUND SYSTEMS (looping oscillators/sources managed per-frame)
// ═══════════════════════════════════════════════════════════════════════

// ── Engine Sound ───────────────────────────────────────────────────────
function startEngine() {
  if (engineRunning) return;
  engineRunning = true;

  // Base engine oscillator (sawtooth for gritty engine)
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 55;

  // LFO for idle rumble
  engineLFO = ctx.createOscillator();
  engineLFO.type = 'sine';
  engineLFO.frequency.value = 8;

  engineLFOGain = ctx.createGain();
  engineLFOGain.gain.value = 5;

  engineLFO.connect(engineLFOGain);
  engineLFOGain.connect(engineOsc.frequency);

  // Engine output gain
  engineGain = ctx.createGain();
  engineGain.gain.value = 0;

  // Lowpass to soften the sawtooth
  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.value = 300;
  lpf.Q.value = 2;

  engineOsc.connect(lpf);
  lpf.connect(engineGain);
  engineGain.connect(masterGain);

  engineOsc.start();
  engineLFO.start();
}

function stopEngine() {
  if (!engineRunning) return;
  engineRunning = false;
  try {
    engineOsc.stop();
    engineLFO.stop();
  } catch (e) { /* already stopped */ }
  engineOsc = null;
  engineGain = null;
  engineLFO = null;
  engineLFOGain = null;
}

function updateEngine(speed, dt) {
  if (!engineRunning || !engineGain) return;
  const absSpeed = Math.abs(speed);

  // Map speed to frequency: idle ~55Hz, max speed ~220Hz
  const targetFreq = 55 + absSpeed * 5.5;
  engineOsc.frequency.value += (targetFreq - engineOsc.frequency.value) * Math.min(1, dt * 8);

  // Volume: louder at speed
  const targetVol = 0.08 + absSpeed * 0.004;
  engineGain.gain.value += (Math.min(targetVol, 0.22) - engineGain.gain.value) * Math.min(1, dt * 6);

  // LFO intensity: stronger at idle, weaker at speed
  const lfoTarget = absSpeed < 2 ? 8 : 2;
  engineLFOGain.gain.value += (lfoTarget - engineLFOGain.gain.value) * Math.min(1, dt * 4);

  // Gear shift simulation
  gearShiftCooldown -= dt;
  const newGear = absSpeed < 3 ? 0 : absSpeed < 8 ? 1 : absSpeed < 15 ? 2 : absSpeed < 22 ? 3 : 4;
  if (newGear !== currentGear && gearShiftCooldown <= 0) {
    currentGear = newGear;
    gearShiftCooldown = 0.6;
    // Brief dip in frequency on gear change
    engineOsc.frequency.value *= 0.75;
    playGearShift();
  }
}

// ── Siren Sound ────────────────────────────────────────────────────────
function startSiren() {
  if (sirenRunning) return;
  sirenRunning = true;

  sirenOsc = ctx.createOscillator();
  sirenOsc.type = 'sine';
  sirenOsc.frequency.value = 600;

  sirenGain = ctx.createGain();
  sirenGain.gain.value = 0;

  sirenOsc.connect(sirenGain);
  sirenGain.connect(masterGain);

  sirenOsc.start();
  sirenPhase = 0;
}

function stopSiren() {
  if (!sirenRunning) return;
  sirenRunning = false;
  try { sirenOsc.stop(); } catch (e) { /* */ }
  sirenOsc = null;
  sirenGain = null;
}

function updateSiren(dt) {
  if (!sirenRunning || !sirenGain) return;

  sirenPhase += dt * 2.5;
  // Classic two-tone siren oscillation
  const freq = 600 + Math.sin(sirenPhase) * 200;
  sirenOsc.frequency.value = freq;

  // Volume based on distance to nearest police car
  let minDist = 999;
  const px = state.isInVehicle && state.currentVehicle ? state.currentVehicle.x : (state.player ? state.player.x : 0);
  const pz = state.isInVehicle && state.currentVehicle ? state.currentVehicle.z : (state.player ? state.player.z : 0);

  for (const cop of state.policeCars) {
    const dx = cop.x - px, dz = cop.z - pz;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < minDist) minDist = dist;
  }

  // Distance-based volume falloff
  const vol = minDist < 150 ? 0.12 * Math.max(0, 1 - minDist / 150) : 0;
  sirenGain.gain.value += (vol - sirenGain.gain.value) * Math.min(1, dt * 8);
}

// ── Rain Ambience ──────────────────────────────────────────────────────
function startRain() {
  if (rainRunning) return;
  rainRunning = true;

  rainSource = createNoiseSource();

  rainFilter = ctx.createBiquadFilter();
  rainFilter.type = 'bandpass';
  rainFilter.frequency.value = 3000;
  rainFilter.Q.value = 0.5;

  rainGain = ctx.createGain();
  rainGain.gain.value = 0;

  rainSource.connect(rainFilter);
  rainFilter.connect(rainGain);
  rainGain.connect(masterGain);

  rainSource.start();
}

function stopRain() {
  if (!rainRunning) return;
  rainRunning = false;
  try { rainSource.stop(); } catch (e) { /* */ }
  rainSource = null;
  rainGain = null;
  rainFilter = null;
}

function updateRainAudio(dt) {
  if (!rainRunning || !rainGain) return;
  const target = state.rainActive ? 0.04 : 0;
  rainGain.gain.value += (target - rainGain.gain.value) * Math.min(1, dt * 0.8);

  // If volume is near zero and rain is off, stop to save resources
  if (!state.rainActive && rainGain.gain.value < 0.001) {
    stopRain();
  }
}

// ── Ambient City Drone ─────────────────────────────────────────────────
function startAmbientDrone() {
  if (ambientRunning) return;
  ambientRunning = true;

  ambientSource = createNoiseSource();

  ambientFilter = ctx.createBiquadFilter();
  ambientFilter.type = 'lowpass';
  ambientFilter.frequency.value = 200;
  ambientFilter.Q.value = 1;

  ambientGain = ctx.createGain();
  ambientGain.gain.value = 0.04;

  ambientSource.connect(ambientFilter);
  ambientFilter.connect(ambientGain);
  ambientGain.connect(masterGain);

  ambientSource.start();
}

function updateAmbientDrone(dt) {
  if (!ambientRunning || !ambientFilter || !state.player) return;

  const district = getDistrictAt(state.player.x, state.player.z);

  // Different filter cutoff per district
  let targetFreq = 200;
  let targetVol = 0.04;
  switch (district) {
    case 'DT':  targetFreq = 350; targetVol = 0.06; break; // Busy downtown
    case 'COM': targetFreq = 250; targetVol = 0.05; break; // Commercial
    case 'IND': targetFreq = 150; targetVol = 0.05; break; // Industrial hum
    case 'RES': targetFreq = 120; targetVol = 0.03; break; // Quiet residential
    case 'PARK': targetFreq = 100; targetVol = 0.02; break; // Peaceful park
  }

  ambientFilter.frequency.value += (targetFreq - ambientFilter.frequency.value) * Math.min(1, dt * 0.5);
  ambientGain.gain.value += (targetVol - ambientGain.gain.value) * Math.min(1, dt * 0.5);

  // Random distant horn honks
  ambientHornTimer -= dt;
  if (ambientHornTimer <= 0) {
    ambientHornTimer = 4 + Math.random() * 10;
    if (district === 'DT' || district === 'COM') {
      playDistantHorn();
    }
  }
}

// ── Helicopter Rotor ───────────────────────────────────────────────────
function startHelicopter() {
  if (heliRunning) return;
  heliRunning = true;

  // Low-frequency oscillator for rhythmic thumping
  heliOsc = ctx.createOscillator();
  heliOsc.type = 'triangle';
  heliOsc.frequency.value = 20;

  // LFO for chopping effect
  heliLFO = ctx.createOscillator();
  heliLFO.type = 'square';
  heliLFO.frequency.value = 6; // ~6 blade passes per second

  heliLFOGain = ctx.createGain();
  heliLFOGain.gain.value = 0.1;

  heliLFO.connect(heliLFOGain);

  heliGain = ctx.createGain();
  heliGain.gain.value = 0;

  // Bandpass filter to shape the thump
  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = 60;
  bpf.Q.value = 2;

  heliOsc.connect(bpf);
  bpf.connect(heliGain);
  heliLFOGain.connect(heliGain.gain);
  heliGain.connect(masterGain);

  heliOsc.start();
  heliLFO.start();
}

function stopHelicopter() {
  if (!heliRunning) return;
  heliRunning = false;
  try {
    heliOsc.stop();
    heliLFO.stop();
  } catch (e) { /* */ }
  heliOsc = null;
  heliGain = null;
  heliLFO = null;
  heliLFOGain = null;
}

function updateHelicopterAudio(dt) {
  if (!heliRunning || !heliGain || !state.helicopter) return;

  const px = state.isInVehicle && state.currentVehicle ? state.currentVehicle.x : (state.player ? state.player.x : 0);
  const pz = state.isInVehicle && state.currentVehicle ? state.currentVehicle.z : (state.player ? state.player.z : 0);
  const dx = state.helicopter.x - px;
  const dz = state.helicopter.z - pz;
  const dist = Math.sqrt(dx * dx + dz * dz);

  const vol = dist < 200 ? 0.15 * Math.max(0, 1 - dist / 200) : 0;
  heliGain.gain.value += (vol - heliGain.gain.value) * Math.min(1, dt * 4);
}

// ── Radio MP3 Playback System ─────────────────────────────────────────
// Each station maps to an MP3 file in assets/music/
// Filenames: vicecity.mp3, flash.mp3, emotion.mp3, wave103.mp3, vrock.mp3, espantoso.mp3, fever.mp3

const RADIO_FILES = [
  'assets/music/vicecity.mp3',    // VICE CITY FM
  'assets/music/flash.mp3',       // FLASH FM
  'assets/music/emotion.mp3',     // EMOTION 98.3
  'assets/music/wave103.mp3',     // WAVE 103
  'assets/music/vrock.mp3',       // V-ROCK
  'assets/music/espantoso.mp3',   // RADIO ESPANTOSO
  'assets/music/fever.mp3',       // FEVER 105
];

const RADIO_VOLUME = 0.15;

function startRadio(stationIndex) {
  stopRadio();

  const idx = stationIndex % RADIO_FILES.length;
  currentRadioStation = idx;
  radioActive = true;

  radioAudio = new Audio(RADIO_FILES[idx]);
  radioAudio.loop = true;
  radioAudio.crossOrigin = 'anonymous';

  // Start at a random position so it doesn't always begin the same way
  radioAudio.addEventListener('loadedmetadata', () => {
    if (radioAudio && radioAudio.duration) {
      radioAudio.currentTime = Math.random() * radioAudio.duration;
    }
  }, { once: true });

  // Connect through Web Audio graph so it respects master volume
  if (ctx) {
    radioSourceNode = ctx.createMediaElementSource(radioAudio);
    radioGainNode = ctx.createGain();
    radioGainNode.gain.value = RADIO_VOLUME;
    radioSourceNode.connect(radioGainNode);
    radioGainNode.connect(masterGain);
  }

  radioAudio.play().catch(() => { /* autoplay blocked — will retry on interaction */ });
}

export function switchRadio(stationIndex) {
  if (!state.isInVehicle) return;
  startRadio(stationIndex);
}

function stopRadio() {
  radioActive = false;
  if (radioAudio) {
    radioAudio.pause();
    radioAudio.src = '';
  }
  if (radioSourceNode) {
    try { radioSourceNode.disconnect(); } catch (e) { /* */ }
  }
  radioAudio = null;
  radioSourceNode = null;
  radioGainNode = null;
  currentRadioStation = -1;
}

// ═══════════════════════════════════════════════════════════════════════
//  ONE-SHOT SOUND EFFECTS
// ═══════════════════════════════════════════════════════════════════════

// ── Gunshot ────────────────────────────────────────────────────────────
function playGunshot() {
  if (!ctx || !trackOneShot(0.6)) return;

  const now = ctx.currentTime;

  // Sharp noise burst for the crack
  const noise = createNoiseSource();
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.25, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 1000;

  noise.connect(hpf);
  hpf.connect(noiseGain);
  noiseGain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.1);

  // Low thump for body
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150, now);
  osc.frequency.exponentialRampToValueAtTime(50, now + 0.1);

  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(0.2, now);
  oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

  osc.connect(oscGain);
  oscGain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 0.2);

  // Echo / reverb tail using delayed noise
  const echo = createNoiseSource();
  const echoGain = ctx.createGain();
  echoGain.gain.setValueAtTime(0, now);
  echoGain.gain.setValueAtTime(0.06, now + 0.05);
  echoGain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

  const echoBpf = ctx.createBiquadFilter();
  echoBpf.type = 'bandpass';
  echoBpf.frequency.value = 600;
  echoBpf.Q.value = 0.5;

  echo.connect(echoBpf);
  echoBpf.connect(echoGain);
  echoGain.connect(masterGain);
  echo.start(now + 0.04);
  echo.stop(now + 0.55);
}

// ── Distant Gunshot (for NPC/police/gang shooting) ─────────────────────
function playDistantGunshot(distance) {
  if (!ctx || !trackOneShot(0.4)) return;

  const now = ctx.currentTime;
  const vol = Math.max(0, 0.08 * (1 - distance / 120));
  if (vol < 0.005) return;

  const noise = createNoiseSource();
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 2000;

  noise.connect(hpf);
  hpf.connect(gain);
  gain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.08);
}

// ── Punch Whoosh (swing sound) ─────────────────────────────────────────
function playPunchWhoosh() {
  if (!ctx || !trackOneShot(0.15)) return;

  const now = ctx.currentTime;

  // Filtered noise swoosh
  const noise = createNoiseSource();
  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.setValueAtTime(400, now);
  bpf.frequency.exponentialRampToValueAtTime(1200, now + 0.08);
  bpf.Q.value = 2;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

  noise.connect(bpf);
  bpf.connect(gain);
  gain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.15);
}

// ── Punch Impact (beefy hit sound) ────────────────────────────────────
function playPunchImpact() {
  if (!ctx || !trackOneShot(0.3)) return;

  const now = ctx.currentTime;
  // Randomize pitch slightly for variety
  const pitchVar = 0.9 + Math.random() * 0.2;

  // Heavy bass thud
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(120 * pitchVar, now);
  osc.frequency.exponentialRampToValueAtTime(35 * pitchVar, now + 0.2);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.4, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

  osc.connect(gain);
  gain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 0.3);

  // Cracking mid-range hit
  const osc2 = ctx.createOscillator();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(300 * pitchVar, now);
  osc2.frequency.exponentialRampToValueAtTime(100, now + 0.08);

  const gain2 = ctx.createGain();
  gain2.gain.setValueAtTime(0.15, now);
  gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

  osc2.connect(gain2);
  gain2.connect(masterGain);
  osc2.start(now);
  osc2.stop(now + 0.12);

  // Noise slap (sharp flesh impact)
  const noise = createNoiseSource();
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.2, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = 1200 * pitchVar;
  bpf.Q.value = 1.5;

  noise.connect(bpf);
  bpf.connect(nGain);
  nGain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.1);
}

// ── Vehicle Collision Thud ─────────────────────────────────────────────
function playCollisionThud(intensity) {
  if (!ctx || !trackOneShot(0.5)) return;

  const now = ctx.currentTime;
  const vol = Math.min(0.3, intensity * 0.02);

  // Low boom
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(80, now);
  osc.frequency.exponentialRampToValueAtTime(30, now + 0.3);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

  osc.connect(gain);
  gain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 0.45);

  // Metal crunch noise
  const noise = createNoiseSource();
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(vol * 0.6, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = 500;
  bpf.Q.value = 2;

  noise.connect(bpf);
  bpf.connect(nGain);
  nGain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.2);
}

// ── Explosion ──────────────────────────────────────────────────────────
function playExplosion() {
  if (!ctx || !trackOneShot(2.5)) return;

  const now = ctx.currentTime;

  // Deep sub boom
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(60, now);
  osc.frequency.exponentialRampToValueAtTime(15, now + 1.5);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.35, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 2.0);

  osc.connect(gain);
  gain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 2.2);

  // Mid-range crackle
  const osc2 = ctx.createOscillator();
  osc2.type = 'sawtooth';
  osc2.frequency.setValueAtTime(200, now);
  osc2.frequency.exponentialRampToValueAtTime(40, now + 0.5);

  const gain2 = ctx.createGain();
  gain2.gain.setValueAtTime(0.2, now);
  gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

  const distortion = ctx.createWaveShaper();
  const curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const x = (i / 128) - 1;
    curve[i] = (Math.PI + 4) * x / (Math.PI + 4 * Math.abs(x));
  }
  distortion.curve = curve;

  osc2.connect(distortion);
  distortion.connect(gain2);
  gain2.connect(masterGain);
  osc2.start(now);
  osc2.stop(now + 0.7);

  // Noise rumble tail
  const noise = createNoiseSource();
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.2, now + 0.02);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 2.0);

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(800, now);
  lpf.frequency.exponentialRampToValueAtTime(60, now + 1.5);

  noise.connect(lpf);
  lpf.connect(nGain);
  nGain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 2.2);
}

// ── Footstep ───────────────────────────────────────────────────────────
function playFootstep(isSprint) {
  if (!ctx || !trackOneShot(0.15)) return;

  const now = ctx.currentTime;
  const vol = isSprint ? 0.07 : 0.04;

  // Short noise burst filtered to sound like a step
  const noise = createNoiseSource();
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = isSprint ? 400 : 300;
  bpf.Q.value = 1;

  noise.connect(bpf);
  bpf.connect(gain);
  gain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.08);

  // Slight tonal thud
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = isSprint ? 90 : 70;

  const oGain = ctx.createGain();
  oGain.gain.setValueAtTime(vol * 0.5, now);
  oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

  osc.connect(oGain);
  oGain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 0.06);
}

// ── Gear Shift Click ───────────────────────────────────────────────────
function playGearShift() {
  if (!ctx || !trackOneShot(0.15)) return;

  const now = ctx.currentTime;

  const noise = createNoiseSource();
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.06, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 3000;

  noise.connect(hpf);
  hpf.connect(gain);
  gain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.05);
}

// ── Money Pickup Ding ──────────────────────────────────────────────────
function playMoneyPickup() {
  if (!ctx || !trackOneShot(0.5)) return;

  const now = ctx.currentTime;

  // Rising two-tone ding
  const osc1 = ctx.createOscillator();
  osc1.type = 'sine';
  osc1.frequency.value = 880;

  const gain1 = ctx.createGain();
  gain1.gain.setValueAtTime(0.12, now);
  gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

  osc1.connect(gain1);
  gain1.connect(masterGain);
  osc1.start(now);
  osc1.stop(now + 0.25);

  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.value = 1320;

  const gain2 = ctx.createGain();
  gain2.gain.setValueAtTime(0.1, now + 0.08);
  gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

  osc2.connect(gain2);
  gain2.connect(masterGain);
  osc2.start(now + 0.08);
  osc2.stop(now + 0.45);
}

// ── Weapon Switch Click ────────────────────────────────────────────────
function playWeaponSwitch() {
  if (!ctx || !trackOneShot(0.2)) return;

  const now = ctx.currentTime;

  // Metallic click
  const osc = ctx.createOscillator();
  osc.type = 'square';
  osc.frequency.value = 2000;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);

  osc.connect(gain);
  gain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 0.04);

  // Slide noise
  const noise = createNoiseSource();
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.04, now + 0.02);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 4000;

  noise.connect(hpf);
  hpf.connect(nGain);
  nGain.connect(masterGain);
  noise.start(now + 0.02);
  noise.stop(now + 0.1);
}

// ── Wanted Level Change Alert ──────────────────────────────────────────
function playWantedAlert(level) {
  if (!ctx || !trackOneShot(0.8)) return;

  const now = ctx.currentTime;

  // Escalating beeps equal to wanted level
  for (let i = 0; i < level; i++) {
    const t = now + i * 0.12;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 600 + level * 80;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.1, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);

    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(t);
    osc.stop(t + 0.1);
  }
}

// ── Distant Car Horn ───────────────────────────────────────────────────
function playDistantHorn() {
  if (!ctx || !trackOneShot(0.8)) return;

  const now = ctx.currentTime;
  const vol = 0.015 + Math.random() * 0.02;

  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = 340 + Math.random() * 80;

  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.value = osc.frequency.value * 1.5;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(vol, now + 0.05);

  const duration = 0.3 + Math.random() * 0.4;
  gain.gain.setValueAtTime(vol, now + duration - 0.05);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  // Bandpass to simulate distance
  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = 500;
  bpf.Q.value = 2;

  osc.connect(bpf);
  osc2.connect(bpf);
  bpf.connect(gain);
  gain.connect(masterGain);

  osc.start(now);
  osc2.start(now);
  osc.stop(now + duration + 0.05);
  osc2.stop(now + duration + 0.05);
}

// ── NPC Hit Sound ──────────────────────────────────────────────────────
function playNpcHit() {
  if (!ctx || !trackOneShot(0.3)) return;

  const now = ctx.currentTime;

  // Dull impact
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(120, now);
  osc.frequency.exponentialRampToValueAtTime(40, now + 0.12);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.15, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

  osc.connect(gain);
  gain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 0.2);
}

// ── Vehicle Enter/Exit Sound ───────────────────────────────────────────
function playVehicleToggle(entering) {
  if (!ctx || !trackOneShot(0.4)) return;

  const now = ctx.currentTime;

  // Door sound: filtered noise click
  const noise = createNoiseSource();
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.1, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

  const bpf = ctx.createBiquadFilter();
  bpf.type = 'bandpass';
  bpf.frequency.value = entering ? 600 : 400;
  bpf.Q.value = 3;

  noise.connect(bpf);
  bpf.connect(gain);
  gain.connect(masterGain);
  noise.start(now);
  noise.stop(now + 0.2);

  // Metallic latch
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = entering ? 1200 : 800;

  const oGain = ctx.createGain();
  oGain.gain.setValueAtTime(0.06, now + 0.03);
  oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

  osc.connect(oGain);
  oGain.connect(masterGain);
  osc.start(now + 0.03);
  osc.stop(now + 0.1);
}

// ── Death / Wasted Sound ───────────────────────────────────────────────
function playDeathSound() {
  if (!ctx || !trackOneShot(2.0)) return;

  const now = ctx.currentTime;

  // Descending tone
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(300, now);
  osc.frequency.exponentialRampToValueAtTime(60, now + 1.5);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(500, now);
  lpf.frequency.exponentialRampToValueAtTime(80, now + 1.5);

  osc.connect(lpf);
  lpf.connect(gain);
  gain.connect(masterGain);
  osc.start(now);
  osc.stop(now + 2.0);
}

// ═══════════════════════════════════════════════════════════════════════
//  MAIN UPDATE — called every frame from the system runner
// ═══════════════════════════════════════════════════════════════════════

export function updateAudio(dt) {
  if (!ctx || !state.player) return;

  // ── Engine Sound ────────────────────────────────────────────────────
  if (state.isInVehicle && state.currentVehicle && !state.currentVehicle.isExploded) {
    if (!engineRunning) startEngine();
    updateEngine(state.currentVehicle.speed, dt);
  } else {
    if (engineRunning) stopEngine();
    currentGear = 0;
  }

  // ── Vehicle enter/exit ─────────────────────────────────────────────
  if (state.isInVehicle !== prevIsInVehicle) {
    playVehicleToggle(state.isInVehicle);
    if (state.isInVehicle) {
      // Pick a random radio station
      const stationIdx = Math.floor(Math.random() * RADIO_STATIONS.length);
      startRadio(stationIdx);
      // Show station name popup
      const popup = document.getElementById('radio-popup');
      if (popup) {
        popup.textContent = '\uD83D\uDCFB ' + RADIO_STATIONS[stationIdx];
        popup.classList.add('show');
        state.radioVisible = true;
        state.radioTimer = 3;
      }
    } else {
      stopRadio();
    }
    prevIsInVehicle = state.isInVehicle;
  }

  // ── Footsteps ──────────────────────────────────────────────────────
  if (!state.isInVehicle && !state.isDead && !state.ragdoll.active) {
    const p = state.player;
    const k = state.keys;
    const isMoving = k['KeyW'] || k['KeyS'] || k['KeyA'] || k['KeyD'];
    const isSprint = isMoving && (k['ShiftLeft'] || k['ShiftRight']);

    if (isMoving) {
      const stepRate = isSprint ? 8 : 5;
      footstepPhase += dt * stepRate;
      if (footstepPhase >= 1) {
        footstepPhase -= 1;
        playFootstep(isSprint);
      }
    } else {
      footstepPhase = 0;
    }
  }

  // ── Gunshot Detection ──────────────────────────────────────────────
  // Detect player shooting via shootCooldown reset
  if (state.shootCooldown > 0.24 && state.hasGun) {
    playGunshot();
  }

  // ── Punch Detection ────────────────────────────────────────────────
  // Play whoosh at start of punch (wind-up)
  if (state.isPunching && state.punchTimer > 0.28) {
    playPunchWhoosh();
  }
  // Play impact when strike connects (~0.16s elapsed, punchHitRegistered = true)
  if (state.isPunching && state.punchTimer < 0.16 && state.punchTimer > 0.12 && state.punchHitRegistered) {
    playPunchImpact();
  }

  // ── Collision/Impact Detection ─────────────────────────────────────
  // Camera shake is a reliable proxy for collision events.
  // Only trigger sound when shake timer resets (new shake event).
  if (state.cameraShake.timer > prevShakeTimer && state.cameraShake.intensity > 0.3) {
    const intensity = state.cameraShake.intensity;

    if (intensity >= 2.0) {
      // Explosion-level shake
      playExplosion();
    } else if (intensity >= 1.0 && state.isInVehicle) {
      // Major vehicle collision
      playCollisionThud(intensity * 10);
    } else if (intensity >= 0.3 && intensity < 1.0 && state.isInVehicle) {
      // Minor collision (street lights, etc.)
      playCollisionThud(intensity * 5);
    }
  }
  prevShakeTimer = state.cameraShake.timer;

  // Track previous vehicle speed for collision detection
  if (state.isInVehicle && state.currentVehicle) {
    const speedDelta = Math.abs(prevVehicleSpeed) - Math.abs(state.currentVehicle.speed);
    // Sudden speed loss indicates collision
    if (speedDelta > 5 && prevVehicleSpeed !== 0) {
      playCollisionThud(speedDelta);
    }
    prevVehicleSpeed = state.currentVehicle.speed;
  } else {
    prevVehicleSpeed = 0;
  }

  // ── Police Siren ───────────────────────────────────────────────────
  if (state.wantedLevel > 0 && state.policeCars.length > 0) {
    if (!sirenRunning) startSiren();
    updateSiren(dt);
  } else {
    if (sirenRunning) stopSiren();
  }

  // ── Wanted Level Change ────────────────────────────────────────────
  if (state.wantedLevel !== prevWantedLevel) {
    if (state.wantedLevel > prevWantedLevel) {
      playWantedAlert(state.wantedLevel);
    }
    prevWantedLevel = state.wantedLevel;
  }

  // ── Weapon Acquisition ─────────────────────────────────────────────
  if (state.hasGun && !prevHasGun) {
    playWeaponSwitch();
  }
  prevHasGun = state.hasGun;

  // ── Money Pickup ───────────────────────────────────────────────────
  if (state.money > prevMoney && !state.isDead) {
    playMoneyPickup();
  }
  prevMoney = state.money;

  // ── Death ──────────────────────────────────────────────────────────
  if (state.isDead && !prevIsDead) {
    playDeathSound();
    stopRadio();
  }
  prevIsDead = state.isDead;

  // ── NPC/Police Gunfire (distant shots) ─────────────────────────────
  // Sample police bullets being created (check if new bullets appeared)
  if (state.policeBullets.length > 0) {
    for (const b of state.policeBullets) {
      if (b.life > 1.48 && b.life <= 1.5) {
        const px = state.player.x, pz = state.player.z;
        const dx = b.x - px, dz = b.z - pz;
        const dist = Math.sqrt(dx * dx + dz * dz);
        playDistantGunshot(dist);
        break; // Only one per frame
      }
    }
  }

  // Gang gunfire
  if (state.gangBullets.length > 0) {
    for (const b of state.gangBullets) {
      if (b.life > 1.48 && b.life <= 1.5) {
        const px = state.player.x, pz = state.player.z;
        const dx = b.x - px, dz = b.z - pz;
        const dist = Math.sqrt(dx * dx + dz * dz);
        playDistantGunshot(dist);
        break;
      }
    }
  }

  // ── Rain Ambience ──────────────────────────────────────────────────
  if (state.rainActive && !rainRunning) {
    startRain();
  }
  if (rainRunning) {
    updateRainAudio(dt);
  }

  // ── Helicopter Rotor ───────────────────────────────────────────────
  if (state.helicopter && !heliRunning) {
    startHelicopter();
  }
  if (!state.helicopter && heliRunning) {
    stopHelicopter();
  }
  if (heliRunning && state.helicopter) {
    updateHelicopterAudio(dt);
  }

  // ── Ambient City ───────────────────────────────────────────────────
  updateAmbientDrone(dt);

  // ── Health Damage Sound ────────────────────────────────────────────
  if (state.health < prevHealth && state.health > 0 && !state.isDead) {
    const dmg = prevHealth - state.health;
    if (dmg >= 10) {
      playNpcHit();
    }
  }
  prevHealth = state.health;
}
