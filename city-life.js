// ── City Life: Street Props, Ambient Details & Interactive Objects ──────
// Adds benches, trash cans, fire hydrants, phone booths, newspaper boxes,
// mailboxes, bus stops, dumpsters, street vendors, birds, stray dogs,
// flag poles, fountains, ATMs, vending machines, payphones, street signs,
// stop signs, speed limit signs, billboards, construction zone, parked
// cars, and parking meters.

import * as THREE from 'three';
import { scene } from './renderer.js';
import { state } from './state.js';
import {
  GRID, BLOCK, ROAD, CELL, CITY_SIZE, HALF_CITY, WORLD_SCALE
} from './constants.js';
import { DISTRICT_MAP, getDistrict } from './city-constants.js';
import { randomSidewalkPos, pushAABB } from './city-helpers.js';
import { registerStaticMesh } from './geometry-merger.js';

const S = WORLD_SCALE;
const dummy = new THREE.Object3D();
const _color = new THREE.Color();

// ── Shared materials (module scope, reused across instanced + static) ──
const metalMat = new THREE.MeshStandardMaterial({ color: 0x666666, roughness: 0.4, metalness: 0.6 });
const woodMat = new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.9 });
const greenBinMat = new THREE.MeshStandardMaterial({ color: 0x336633, roughness: 0.8 });
const redMat = new THREE.MeshStandardMaterial({ color: 0xCC2222, roughness: 0.6 });
const blueMat = new THREE.MeshStandardMaterial({ color: 0x2244AA, roughness: 0.7 });
const orangeMat = new THREE.MeshStandardMaterial({ color: 0xFF8800, roughness: 0.6 });
const yellowMat = new THREE.MeshStandardMaterial({ color: 0xFFCC00, roughness: 0.5 });
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xEEEEEE, roughness: 0.7 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 });
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x88CCFF, transparent: true, opacity: 0.3, roughness: 0.1, metalness: 0.5
});
const concreteMat = new THREE.MeshStandardMaterial({ color: 0x999999, roughness: 0.85 });
const waterParticleMat = new THREE.MeshBasicMaterial({
  color: 0x44AAFF, transparent: true, opacity: 0.6, depthWrite: false
});
const birdMat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.8 });
const birdWhiteMat = new THREE.MeshStandardMaterial({ color: 0xCCCCCC, roughness: 0.8 });
const dogMat = new THREE.MeshStandardMaterial({ color: 0x8B6914, roughness: 0.9 });
const flagMat = new THREE.MeshStandardMaterial({
  color: 0xCC0000, roughness: 0.7, side: THREE.DoubleSide
});
const vendorAwningMats = [
  new THREE.MeshStandardMaterial({ color: 0xFF4444, roughness: 0.6 }),
  new THREE.MeshStandardMaterial({ color: 0x44AA44, roughness: 0.6 }),
  new THREE.MeshStandardMaterial({ color: 0x4444FF, roughness: 0.6 }),
  new THREE.MeshStandardMaterial({ color: 0xFFAA00, roughness: 0.6 }),
];
const atmScreenMat = new THREE.MeshStandardMaterial({
  color: 0x00FF88, emissive: 0x00FF88, emissiveIntensity: 1.5
});
const vendingColors = [0xFF0000, 0x0066FF, 0x00AA00, 0xFF6600, 0xAA00FF, 0x00AAFF];
const signPoleMat = new THREE.MeshStandardMaterial({ color: 0x555555, metalness: 0.5, roughness: 0.4 });
const stopSignMat = new THREE.MeshStandardMaterial({ color: 0xCC0000, roughness: 0.5 });

// ── Helpers ────────────────────────────────────────────────────────────

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function sidewalkPosNear(row, col, side) {
  // Returns a position on the sidewalk near a given grid intersection,
  // offset past the road crossing to avoid placing objects in the road.
  const ix = -HALF_CITY + col * CELL;
  const iz = -HALF_CITY + row * CELL;
  const perpOffset = ROAD / 2 + 1.5;   // distance from road centre to sidewalk
  const minAlong = ROAD / 2 + 2;        // min distance along sidewalk from crossing
  const maxAlong = BLOCK * 0.7;         // max distance along sidewalk (stay in block)
  const sign = Math.random() > 0.5 ? 1 : -1;
  const along = minAlong + Math.random() * (maxAlong - minAlong);
  switch (side) {
    case 0: return { x: ix + perpOffset, z: iz + sign * along };
    case 1: return { x: ix - perpOffset, z: iz + sign * along };
    case 2: return { x: ix + sign * along, z: iz + perpOffset };
    case 3: return { x: ix + sign * along, z: iz - perpOffset };
  }
}

function blockCenter(gi, gj) {
  return {
    cx: -HALF_CITY + gj * CELL + ROAD / 2 + BLOCK / 2,
    cz: -HALF_CITY + gi * CELL + ROAD / 2 + BLOCK / 2,
  };
}

function districtAt(px, pz) {
  const gi = Math.floor((pz + HALF_CITY) / CELL);
  const gj = Math.floor((px + HALF_CITY) / CELL);
  if (gi < 0 || gi >= GRID || gj < 0 || gj >= GRID) return null;
  return DISTRICT_MAP[gi][gj];
}

/** Make a canvas texture with text for signs */
function makeTextTexture(text, bgColor, textColor, width, height, fontSize) {
  const canvas = document.createElement('canvas');
  canvas.width = width || 256;
  canvas.height = height || 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bgColor || '#333';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = `bold ${fontSize || 28}px Arial, sans-serif`;
  ctx.fillStyle = textColor || '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);
  return new THREE.CanvasTexture(canvas);
}

// ── Street name generator ──────────────────────────────────────────────
const STREET_NAMES = [
  'Vice Blvd', 'Ocean Dr', 'Palm Ave', 'Crime St', 'NPC Lane',
  'Pixel Rd', 'Sunset Strip', 'Neon Way', 'Heist Ave', 'Chaos Blvd',
  'Sprunk St', 'Burger Row', 'Dollar Ave', 'Wanted Ln', 'Havoc Dr',
  'Mayhem Blvd', 'Turbo Ave', 'Nitro Ln', 'Starfish Key', 'Gator Rd',
];

// Billboard ads
const BILLBOARD_ADS = [
  'Sprunk - The Essence of Life',
  'Cluckin\' Bell - Taste the Cock',
  'Los Santos Customs',
  'Pisswasser - THIS IS BEER',
  'eCola - Deliciously Infectious',
  'Redwood Cigarettes',
  'FLEECA Bank - Your Money, Our Profit',
  'Maze Bank - Investing in Your Future',
  'Buy Deludamol Today!',
  'WHIZ - Phones for Everyone',
];

// ═════════════════════════════════════════════════════════════════════════
//  INIT
// ═════════════════════════════════════════════════════════════════════════

const yieldFrame = () => new Promise(r => requestAnimationFrame(r));

export async function initCityLife(sc, st) {
  // Initialize city life sub-state
  state.cityLife = {
    hydrants: [],
    hydrantFountains: [],   // active water geysers
    birds: [],
    strayDogs: [],
    flags: [],
    fountainParticles: null,
    fountainTime: 0,
    atms: [],
    vendingMachines: [],
    streetVendors: [],
    payphones: [],
    interactionPrompt: '',
  };

  placeBenches();
  placeTrashCans();
  placeFireHydrants();
  await yieldFrame();
  placePhoneBooths();
  placeNewspaperBoxes();
  placeMailboxes();
  placeBusStops();
  await yieldFrame();
  placeDumpsters();
  placeStreetVendors();
  placeBirds();
  placeStrayDogs();
  placeFlags();
  await yieldFrame();
  placeFountainParticles();
  placeATMs();
  placeVendingMachines();
  placePayphones();
  await yieldFrame();
  placeStreetSigns();
  placeStopSigns();
  placeSpeedLimitSigns();
  placeBillboards();
  await yieldFrame();
  placeConstructionZone();
  placeParkedCars();
  placeParkingMeters();

  // Create the interaction prompt HUD element if not present
  if (!document.getElementById('city-life-prompt')) {
    const el = document.createElement('div');
    el.id = 'city-life-prompt';
    el.style.cssText =
      'position:fixed;bottom:140px;left:50%;transform:translateX(-50%);' +
      'font-family:Arial,sans-serif;font-size:16px;color:#fff;' +
      'background:rgba(0,0,0,0.6);padding:8px 20px;border-radius:6px;' +
      'pointer-events:none;z-index:11;display:none;text-align:center;' +
      'text-shadow:1px 1px 3px #000;';
    document.body.appendChild(el);
  }
}

// ═════════════════════════════════════════════════════════════════════════
//  PLACEMENT FUNCTIONS
// ═════════════════════════════════════════════════════════════════════════

// ── 1. Benches ─────────────────────────────────────────────────────────
function placeBenches() {
  const benchSeatGeo = new THREE.BoxGeometry(2.5, 0.15, 0.8);
  const benchBackGeo = new THREE.BoxGeometry(2.5, 0.8, 0.1);
  const benchLegGeo = new THREE.BoxGeometry(0.15, 0.5, 0.8);

  for (let i = 0; i < 14; i++) {
    const pos = randomSidewalkPos();
    const rotY = Math.random() * Math.PI;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    group.rotation.y = rotY;

    // Seat
    const seat = new THREE.Mesh(benchSeatGeo, woodMat);
    seat.position.y = 0.55;
    group.add(seat);
    registerStaticMesh(seat, woodMat);

    // Back
    const back = new THREE.Mesh(benchBackGeo, woodMat);
    back.position.set(0, 1.0, -0.35);
    group.add(back);
    registerStaticMesh(back, woodMat);

    // Legs
    for (const lx of [-1.0, 1.0]) {
      const leg = new THREE.Mesh(benchLegGeo, metalMat);
      leg.position.set(lx, 0.25, 0);
      group.add(leg);
      registerStaticMesh(leg, metalMat);
    }

    scene.add(group);
    pushAABB(pos.x, pos.z, 2.5, 0.8, 1.2);
  }
}

// ── 2. Trash Cans ──────────────────────────────────────────────────────
function placeTrashCans() {
  const geo = new THREE.CylinderGeometry(0.35, 0.3, 1.0, 8);
  const lidGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.08, 8);

  for (let i = 0; i < 20; i++) {
    const pos = randomSidewalkPos();
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const can = new THREE.Mesh(geo, greenBinMat);
    can.position.y = 0.5;
    group.add(can);
    registerStaticMesh(can, greenBinMat);

    const lid = new THREE.Mesh(lidGeo, darkMat);
    lid.position.y = 1.04;
    group.add(lid);
    registerStaticMesh(lid, darkMat);

    scene.add(group);
    pushAABB(pos.x, pos.z, 0.7, 0.7, 1.0);
  }
}

// ── 3. Fire Hydrants ───────────────────────────────────────────────────
function placeFireHydrants() {
  const bodyGeo = new THREE.CylinderGeometry(0.2, 0.25, 0.7, 8);
  const capGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.15, 8);
  const nozzleGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.2, 6);

  for (let i = 0; i < 12; i++) {
    const row = Math.floor(Math.random() * (GRID + 1));
    const col = Math.floor(Math.random() * (GRID + 1));
    const side = Math.floor(Math.random() * 4);
    const p = sidewalkPosNear(row, col, side);
    if (!p) continue;

    const group = new THREE.Group();
    group.position.set(p.x, 0, p.z);

    const body = new THREE.Mesh(bodyGeo, redMat);
    body.position.y = 0.35;
    group.add(body);
    registerStaticMesh(body, redMat);

    const cap = new THREE.Mesh(capGeo, redMat);
    cap.position.y = 0.77;
    group.add(cap);
    registerStaticMesh(cap, redMat);

    // Side nozzles
    for (const nz of [-1, 1]) {
      const nozzle = new THREE.Mesh(nozzleGeo, metalMat);
      nozzle.rotation.z = Math.PI / 2;
      nozzle.position.set(nz * 0.3, 0.45, 0);
      group.add(nozzle);
      registerStaticMesh(nozzle, metalMat);
    }

    scene.add(group);
    pushAABB(p.x, p.z, 0.6, 0.6, 0.8);

    state.cityLife.hydrants.push({
      group, x: p.x, z: p.z,
      hit: false, fountainTimer: 0
    });
  }
}

// ── 4. Phone Booths ────────────────────────────────────────────────────
function placePhoneBooths() {
  for (let i = 0; i < 6; i++) {
    const pos = randomSidewalkPos();
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    group.rotation.y = Math.random() * Math.PI * 2;

    // Frame
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.5, 1.2), metalMat);
    frame.position.y = 1.25;
    group.add(frame);
    registerStaticMesh(frame, metalMat);

    // Glass panels (front and sides)
    for (const [gx, gz, gw, gd] of [[0, 0.55, 0.9, 0.05], [0.55, 0, 0.05, 0.9], [-0.55, 0, 0.05, 0.9]]) {
      const glass = new THREE.Mesh(new THREE.BoxGeometry(gw, 1.8, gd), glassMat);
      glass.position.set(gx, 1.3, gz);
      group.add(glass);
    }

    // Phone inside (small box)
    const phone = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.1), darkMat);
    phone.position.set(0, 1.5, -0.45);
    group.add(phone);
    registerStaticMesh(phone, darkMat);

    scene.add(group);
    pushAABB(pos.x, pos.z, 1.2, 1.2, 2.5);
  }
}

// ── 5. Newspaper Boxes ─────────────────────────────────────────────────
function placeNewspaperBoxes() {
  const colors = [0xDD2222, 0x2255DD, 0x22AA22, 0xDDAA00];
  const geo = new THREE.BoxGeometry(0.6, 1.0, 0.5);

  for (let i = 0; i < 10; i++) {
    const pos = randomSidewalkPos();
    const c = pick(colors);
    const mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 });
    const box = new THREE.Mesh(geo, mat);
    box.position.set(pos.x, 0.5, pos.z);
    scene.add(box);
    registerStaticMesh(box, mat);
    pushAABB(pos.x, pos.z, 0.6, 0.5, 1.0);
  }
}

// ── 6. Mailboxes ───────────────────────────────────────────────────────
function placeMailboxes() {
  const boxGeo = new THREE.BoxGeometry(0.5, 0.7, 0.4);
  const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 1.0, 6);

  for (let i = 0; i < 8; i++) {
    const pos = randomSidewalkPos();
    const district = districtAt(pos.x, pos.z);
    if (district !== 'RES' && Math.random() > 0.3) continue;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const post = new THREE.Mesh(postGeo, metalMat);
    post.position.y = 0.5;
    group.add(post);
    registerStaticMesh(post, metalMat);

    const box = new THREE.Mesh(boxGeo, blueMat);
    box.position.y = 1.35;
    group.add(box);
    registerStaticMesh(box, blueMat);

    scene.add(group);
    pushAABB(pos.x, pos.z, 0.5, 0.4, 1.7);
  }
}

// ── 7. Bus Stops ───────────────────────────────────────────────────────
function placeBusStops() {
  const shelterPostGeo = new THREE.CylinderGeometry(0.08, 0.08, 3, 6);
  const roofGeo = new THREE.BoxGeometry(4, 0.15, 1.8);
  const benchGeo = new THREE.BoxGeometry(3, 0.12, 0.6);

  for (let i = 0; i < 5; i++) {
    const pos = randomSidewalkPos();
    const district = districtAt(pos.x, pos.z);
    if (district !== 'COM' && district !== 'DT' && Math.random() > 0.3) continue;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    group.rotation.y = Math.random() * Math.PI;

    // 2 posts
    for (const px of [-1.8, 1.8]) {
      const post = new THREE.Mesh(shelterPostGeo, metalMat);
      post.position.set(px, 1.5, 0);
      group.add(post);
      registerStaticMesh(post, metalMat);
    }

    // Roof
    const roof = new THREE.Mesh(roofGeo, glassMat);
    roof.position.y = 3;
    group.add(roof);

    // Bench
    const bench = new THREE.Mesh(benchGeo, woodMat);
    bench.position.set(0, 0.5, -0.5);
    group.add(bench);
    registerStaticMesh(bench, woodMat);

    scene.add(group);
    pushAABB(pos.x, pos.z, 4, 1.8, 3);
  }
}

// ── 8. Dumpsters ───────────────────────────────────────────────────────
function placeDumpsters() {
  const geo = new THREE.BoxGeometry(2.5, 1.5, 1.5);

  for (let i = 0; i < 10; i++) {
    const pos = randomSidewalkPos();
    const district = districtAt(pos.x, pos.z);
    if (district !== 'IND' && district !== 'COM' && Math.random() > 0.3) continue;

    const dumpster = new THREE.Mesh(geo, greenBinMat);
    dumpster.position.set(pos.x, 0.75, pos.z);
    scene.add(dumpster);
    registerStaticMesh(dumpster, greenBinMat);
    pushAABB(pos.x, pos.z, 2.5, 1.5, 1.5);
  }
}

// ── 9. Street Vendors ──────────────────────────────────────────────────
function placeStreetVendors() {
  const cartGeo = new THREE.BoxGeometry(2, 1, 1.2);
  const wheelGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.1, 8);
  const awningGeo = new THREE.BoxGeometry(2.2, 0.08, 1.4);

  for (let i = 0; i < 4; i++) {
    let pos;
    // Place in commercial areas
    for (let attempt = 0; attempt < 20; attempt++) {
      pos = randomSidewalkPos();
      const d = districtAt(pos.x, pos.z);
      if (d === 'COM' || d === 'DT') break;
    }
    if (!pos) continue;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    group.rotation.y = Math.random() * Math.PI * 2;

    // Cart body
    const cart = new THREE.Mesh(cartGeo, whiteMat);
    cart.position.y = 0.8;
    group.add(cart);
    registerStaticMesh(cart, whiteMat);

    // Wheels
    for (const [wx, wz] of [[-0.8, 0.5], [0.8, 0.5], [-0.8, -0.5], [0.8, -0.5]]) {
      const wheel = new THREE.Mesh(wheelGeo, darkMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 0.25, wz);
      group.add(wheel);
      registerStaticMesh(wheel, darkMat);
    }

    // Awning
    const awning = new THREE.Mesh(awningGeo, pick(vendorAwningMats));
    awning.position.y = 2.0;
    group.add(awning);

    // Awning poles
    for (const px of [-0.9, 0.9]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 4), metalMat);
      pole.position.set(px, 1.6, 0.6);
      group.add(pole);
      registerStaticMesh(pole, metalMat);
    }

    scene.add(group);
    pushAABB(pos.x, pos.z, 2, 1.2, 2);

    state.cityLife.streetVendors.push({
      x: pos.x, z: pos.z, group
    });
  }
}

// ── 10. Birds ──────────────────────────────────────────────────────────
function placeBirds() {
  for (let g = 0; g < 5; g++) {
    // Place near parks or plazas
    let cx, cz;
    if (state.parks.length > 0 && g < state.parks.length) {
      const park = state.parks[g % state.parks.length];
      cx = park.cx + (Math.random() - 0.5) * 20;
      cz = park.cz + (Math.random() - 0.5) * 20;
    } else {
      const pos = randomSidewalkPos();
      cx = pos.x; cz = pos.z;
    }

    const birdGroup = {
      birds: [],
      baseX: cx, baseZ: cz,
      scattered: false,
      scatterTimer: 0,
      respawnTimer: 0,
    };

    const count = 3 + Math.floor(Math.random() * 3); // 3-5 birds
    for (let b = 0; b < count; b++) {
      const group = new THREE.Group();
      const bx = cx + (Math.random() - 0.5) * 4;
      const bz = cz + (Math.random() - 0.5) * 4;
      group.position.set(bx, 0.15, bz);

      // Body - small cone
      const isSeagull = Math.random() < 0.3;
      const mat = isSeagull ? birdWhiteMat : birdMat;
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 4), mat);
      body.rotation.x = Math.PI / 2;
      group.add(body);

      // Wings - thin boxes
      const wingGeo = new THREE.BoxGeometry(0.25, 0.02, 0.12);
      const leftWing = new THREE.Mesh(wingGeo, mat);
      leftWing.position.set(-0.15, 0.02, 0);
      group.add(leftWing);
      const rightWing = new THREE.Mesh(wingGeo, mat);
      rightWing.position.set(0.15, 0.02, 0);
      group.add(rightWing);

      scene.add(group);

      birdGroup.birds.push({
        mesh: group, leftWing, rightWing,
        x: bx, y: 0.15, z: bz,
        vx: 0, vy: 0, vz: 0,
        phase: Math.random() * Math.PI * 2,
      });
    }

    state.cityLife.birds.push(birdGroup);
  }
}

// ── 11. Stray Dogs ─────────────────────────────────────────────────────
function placeStrayDogs() {
  for (let i = 0; i < 3; i++) {
    let pos;
    for (let attempt = 0; attempt < 20; attempt++) {
      pos = randomSidewalkPos();
      const d = districtAt(pos.x, pos.z);
      if (d === 'RES') break;
    }
    if (!pos) continue;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    // Body
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.8, 6), dogMat);
    body.rotation.z = Math.PI / 2;
    body.position.y = 0.45;
    group.add(body);

    // Head
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.2, 0.2), dogMat);
    head.position.set(0.5, 0.55, 0);
    group.add(head);

    // Legs
    const legGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.35, 4);
    const legPositions = [[0.25, 0.17, 0.15], [0.25, 0.17, -0.15], [-0.25, 0.17, 0.15], [-0.25, 0.17, -0.15]];
    const legs = [];
    for (const [lx, ly, lz] of legPositions) {
      const leg = new THREE.Mesh(legGeo, dogMat);
      leg.position.set(lx, ly, lz);
      group.add(leg);
      legs.push(leg);
    }

    // Tail
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.3, 4), dogMat);
    tail.position.set(-0.5, 0.6, 0);
    tail.rotation.z = -0.5;
    group.add(tail);

    scene.add(group);

    state.cityLife.strayDogs.push({
      mesh: group, legs, tail,
      x: pos.x, z: pos.z,
      direction: Math.random() * Math.PI * 2,
      speed: 1.5 + Math.random(),
      fleeing: false, fleeTimer: 0,
      walkTimer: 5 + Math.random() * 10,
      legPhase: 0,
    });
  }
}

// ── 12. Flag Poles ─────────────────────────────────────────────────────
function placeFlags() {
  const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, 10, 6);

  for (let i = 0; i < 5; i++) {
    let pos;
    if (state.parks.length > 0 && i < state.parks.length) {
      const park = state.parks[i % state.parks.length];
      pos = { x: park.cx + 15, z: park.cz - 15 };
    } else {
      pos = randomSidewalkPos();
    }

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    // Pole
    const pole = new THREE.Mesh(poleGeo, metalMat);
    pole.position.y = 5;
    group.add(pole);
    registerStaticMesh(pole, metalMat);

    // Flag (plane, will be animated)
    const flagGeo = new THREE.PlaneGeometry(2.5, 1.5, 8, 4);
    const colors = [0xCC0000, 0x0000CC, 0x00CC00, 0xFFCC00, 0xFF6600];
    const flagColor = pick(colors);
    const mat = new THREE.MeshStandardMaterial({
      color: flagColor, roughness: 0.7, side: THREE.DoubleSide
    });
    const flag = new THREE.Mesh(flagGeo, mat);
    flag.position.set(1.25, 9.2, 0);
    group.add(flag);

    scene.add(group);
    pushAABB(pos.x, pos.z, 0.2, 0.2, 10);

    state.cityLife.flags.push({
      mesh: flag, x: pos.x, z: pos.z,
      originalPositions: flagGeo.attributes.position.array.slice()
    });
  }
}

// ── 13. Fountain Particles ─────────────────────────────────────────────
function placeFountainParticles() {
  if (state.parks.length === 0) return;

  // Use first park's fountain location
  const park = state.parks[0];
  const particleCount = 60;
  const positions = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    const angle = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.5;
    positions[i * 3] = park.cx + Math.cos(angle) * r;
    positions[i * 3 + 1] = 4.5 + Math.random() * 2;
    positions[i * 3 + 2] = park.cz + Math.sin(angle) * r;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0x44AAFF, size: 0.2, transparent: true, opacity: 0.6,
    depthWrite: false, sizeAttenuation: true
  });
  const points = new THREE.Points(geo, mat);
  scene.add(points);

  state.cityLife.fountainParticles = {
    points, parkCx: park.cx, parkCz: park.cz,
    count: particleCount,
    velocities: new Float32Array(particleCount) // per-particle phase
  };
  for (let i = 0; i < particleCount; i++) {
    state.cityLife.fountainParticles.velocities[i] = Math.random();
  }
}

// ── 14. ATMs ───────────────────────────────────────────────────────────
function placeATMs() {
  const bodyGeo = new THREE.BoxGeometry(0.8, 1.4, 0.3);
  const screenGeo = new THREE.PlaneGeometry(0.5, 0.35);

  let placed = 0;
  for (let gi = 0; gi < GRID && placed < 5; gi++) {
    for (let gj = 0; gj < GRID && placed < 5; gj++) {
      const d = getDistrict(gi, gj);
      if (d !== 'COM' && d !== 'DT') continue;
      if (Math.random() > 0.12) continue;

      const bc = blockCenter(gi, gj);
      // Place on the south face of the block edge
      const ax = bc.cx + (Math.random() - 0.5) * 10;
      const az = bc.cz + BLOCK / 2 - 1;

      const group = new THREE.Group();
      group.position.set(ax, 0, az);

      const body = new THREE.Mesh(bodyGeo, metalMat);
      body.position.y = 1.0;
      group.add(body);
      registerStaticMesh(body, metalMat);

      const screen = new THREE.Mesh(screenGeo, atmScreenMat);
      screen.position.set(0, 1.15, 0.16);
      group.add(screen);

      scene.add(group);
      pushAABB(ax, az, 0.8, 0.3, 1.4);

      state.cityLife.atms.push({
        x: ax, z: az, group,
        lastUseTime: -999,
        cooldown: 120 // 2 minutes
      });
      placed++;
    }
  }
}

// ── 15. Vending Machines ───────────────────────────────────────────────
function placeVendingMachines() {
  const bodyGeo = new THREE.BoxGeometry(0.9, 1.8, 0.7);
  const frontGeo = new THREE.PlaneGeometry(0.7, 1.4);

  let placed = 0;
  for (let attempt = 0; attempt < 60 && placed < 7; attempt++) {
    const pos = randomSidewalkPos();

    const c = pick(vendingColors);
    const bodyMat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 });
    const frontMat = new THREE.MeshStandardMaterial({
      color: c, emissive: c, emissiveIntensity: 0.8
    });

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.9;
    group.add(body);
    registerStaticMesh(body, bodyMat);

    const front = new THREE.Mesh(frontGeo, frontMat);
    front.position.set(0, 0.95, 0.36);
    group.add(front);

    scene.add(group);
    pushAABB(pos.x, pos.z, 0.9, 0.7, 1.8);

    state.cityLife.vendingMachines.push({
      x: pos.x, z: pos.z, group
    });
    placed++;
  }
}

// ── 16. Payphones ──────────────────────────────────────────────────────
function placePayphones() {
  const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.8, 6);
  const phoneGeo = new THREE.BoxGeometry(0.25, 0.35, 0.15);

  for (let i = 0; i < 6; i++) {
    const pos = randomSidewalkPos();
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const pole = new THREE.Mesh(poleGeo, metalMat);
    pole.position.y = 0.9;
    group.add(pole);
    registerStaticMesh(pole, metalMat);

    const phone = new THREE.Mesh(phoneGeo, darkMat);
    phone.position.y = 1.5;
    group.add(phone);
    registerStaticMesh(phone, darkMat);

    scene.add(group);
    pushAABB(pos.x, pos.z, 0.3, 0.3, 1.8);

    state.cityLife.payphones.push({
      x: pos.x, z: pos.z, group,
      ringTimer: 20 + Math.random() * 60,
      ringing: false
    });
  }
}

// ── 17. Street Signs ───────────────────────────────────────────────────
function placeStreetSigns() {
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 3.5, 6);
  let nameIdx = 0;

  // Place at some intersections
  for (let row = 0; row < GRID; row += 2) {
    for (let col = 0; col < GRID; col += 2) {
      if (Math.random() > 0.5) continue;
      const ix = -HALF_CITY + col * CELL;
      const iz = -HALF_CITY + row * CELL;
      const sx = ix + ROAD / 2 + 0.5;
      const sz = iz + ROAD / 2 + 0.5;

      const group = new THREE.Group();
      group.position.set(sx, 0, sz);

      // Pole
      const pole = new THREE.Mesh(poleGeo, signPoleMat);
      pole.position.y = 1.75;
      group.add(pole);
      registerStaticMesh(pole, signPoleMat);

      // Sign plate with text
      const name = STREET_NAMES[nameIdx % STREET_NAMES.length];
      nameIdx++;
      const tex = makeTextTexture(name, '#1a5c1a', '#fff', 256, 48, 22);
      const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
      const signGeo = new THREE.BoxGeometry(2.0, 0.35, 0.05);
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.y = 3.5;
      group.add(sign);

      // Second direction sign (perpendicular)
      const name2 = STREET_NAMES[(nameIdx) % STREET_NAMES.length];
      nameIdx++;
      const tex2 = makeTextTexture(name2, '#1a5c1a', '#fff', 256, 48, 22);
      const signMat2 = new THREE.MeshStandardMaterial({ map: tex2, roughness: 0.5 });
      const sign2 = new THREE.Mesh(signGeo, signMat2);
      sign2.position.y = 3.2;
      sign2.rotation.y = Math.PI / 2;
      group.add(sign2);

      scene.add(group);
    }
  }
}

// ── 18. Stop Signs ─────────────────────────────────────────────────────
function placeStopSigns() {
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 3, 6);
  // Octagonal sign approximated as cylinder with 8 sides
  const signGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.04, 8);

  for (let i = 0; i < 10; i++) {
    const row = Math.floor(Math.random() * (GRID + 1));
    const col = Math.floor(Math.random() * (GRID + 1));
    const ix = -HALF_CITY + col * CELL;
    const iz = -HALF_CITY + row * CELL;
    const corner = Math.floor(Math.random() * 4);
    const sx = ix + (corner < 2 ? 1 : -1) * (ROAD / 2 + 0.5);
    const sz = iz + (corner % 2 === 0 ? 1 : -1) * (ROAD / 2 + 0.5);

    // Face sign diagonally toward intersection center based on corner
    const faceAngles = [-Math.PI / 4, Math.PI / 4, -3 * Math.PI / 4, 3 * Math.PI / 4];
    const group = new THREE.Group();
    group.position.set(sx, 0, sz);
    group.rotation.y = faceAngles[corner];

    const pole = new THREE.Mesh(poleGeo, signPoleMat);
    pole.position.y = 1.5;
    group.add(pole);
    registerStaticMesh(pole, signPoleMat);

    // STOP sign text texture on a flat octagon
    const tex = makeTextTexture('STOP', '#CC0000', '#fff', 128, 128, 48);
    const smat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
    const sign = new THREE.Mesh(signGeo, smat);
    sign.rotation.x = Math.PI / 2;
    sign.rotation.z = Math.PI / 2 + Math.PI / 8; // fix text orientation + flat edge on top
    sign.position.y = 3.1;
    group.add(sign);

    scene.add(group);
  }
}

// ── 19. Speed Limit Signs ──────────────────────────────────────────────
function placeSpeedLimitSigns() {
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 3, 6);
  const signGeo = new THREE.BoxGeometry(0.6, 0.8, 0.04);

  for (let i = 0; i < 8; i++) {
    const pos = randomSidewalkPos();
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const pole = new THREE.Mesh(poleGeo, signPoleMat);
    pole.position.y = 1.5;
    group.add(pole);
    registerStaticMesh(pole, signPoleMat);

    const tex = makeTextTexture('35', '#ffffff', '#000', 128, 160, 64);
    const smat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
    const sign = new THREE.Mesh(signGeo, smat);
    sign.position.y = 3.2;
    group.add(sign);

    scene.add(group);
  }
}

// ── 20. Billboards ─────────────────────────────────────────────────────
function placeBillboards() {
  const boardGeo = new THREE.BoxGeometry(8, 4, 0.3);
  const postGeo = new THREE.CylinderGeometry(0.2, 0.25, 8, 6);

  for (let i = 0; i < 6; i++) {
    const pos = randomSidewalkPos();
    const district = districtAt(pos.x, pos.z);
    if (district !== 'COM' && district !== 'DT' && Math.random() > 0.3) continue;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    group.rotation.y = Math.random() * Math.PI;

    // Post
    const post = new THREE.Mesh(postGeo, metalMat);
    post.position.y = 4;
    group.add(post);
    registerStaticMesh(post, metalMat);

    // Billboard panel
    const adText = pick(BILLBOARD_ADS);
    const tex = makeTextTexture(adText, '#222', '#ffcc00', 512, 256, 36);
    const boardMat = new THREE.MeshStandardMaterial({
      map: tex, emissive: 0x332200, emissiveIntensity: 0.5
    });
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.position.y = 10;
    group.add(board);

    scene.add(group);
  }
}

// ── 21. Construction Zone ──────────────────────────────────────────────
function placeConstructionZone() {
  // Find an industrial block for construction zone
  let gi = 0, gj = 0;
  for (let r = 0; r < GRID; r++) {
    for (let c = 0; c < GRID; c++) {
      if (DISTRICT_MAP[r][c] === 'IND') { gi = r; gj = c; break; }
    }
    if (DISTRICT_MAP[gi][gj] === 'IND') break;
  }
  const bc = blockCenter(gi, gj);
  const cx = bc.cx, cz = bc.cz;

  // Orange/yellow barriers
  const barrierGeo = new THREE.BoxGeometry(2, 1, 0.3);
  const stripeCanvas = document.createElement('canvas');
  stripeCanvas.width = 64; stripeCanvas.height = 32;
  const sctx = stripeCanvas.getContext('2d');
  for (let s = 0; s < 8; s++) {
    sctx.fillStyle = s % 2 === 0 ? '#FF8800' : '#FFDD00';
    sctx.fillRect(s * 8, 0, 8, 32);
  }
  const stripeTex = new THREE.CanvasTexture(stripeCanvas);
  stripeTex.wrapS = THREE.RepeatWrapping;
  const barrierMat = new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.6 });

  for (let b = 0; b < 6; b++) {
    const bx = cx - 15 + b * 6;
    const bz = cz + BLOCK / 2 - 3;
    const barrier = new THREE.Mesh(barrierGeo, barrierMat);
    barrier.position.set(bx, 0.5, bz);
    scene.add(barrier);
    registerStaticMesh(barrier, barrierMat);
  }

  // Crane — tall thin tower with arm
  const towerGeo = new THREE.BoxGeometry(1.5, 30, 1.5);
  const towerMat = new THREE.MeshStandardMaterial({ color: 0xFFAA00, roughness: 0.5 });
  const tower = new THREE.Mesh(towerGeo, towerMat);
  tower.position.set(cx + 5, 15, cz);
  scene.add(tower);
  registerStaticMesh(tower, towerMat);
  pushAABB(cx + 5, cz, 1.5, 1.5, 30);

  // Crane arm
  const armGeo = new THREE.BoxGeometry(20, 0.8, 0.8);
  const arm = new THREE.Mesh(armGeo, yellowMat);
  arm.position.set(cx + 15, 30, cz);
  scene.add(arm);
  registerStaticMesh(arm, yellowMat);

  // Counter-arm
  const counterArmGeo = new THREE.BoxGeometry(8, 0.8, 0.8);
  const counterArm = new THREE.Mesh(counterArmGeo, yellowMat);
  counterArm.position.set(cx - 1, 30, cz);
  scene.add(counterArm);
  registerStaticMesh(counterArm, yellowMat);

  // Counterweight
  const weightGeo = new THREE.BoxGeometry(2, 2, 2);
  const weight = new THREE.Mesh(weightGeo, concreteMat);
  weight.position.set(cx - 5, 29, cz);
  scene.add(weight);
  registerStaticMesh(weight, concreteMat);

  // Scaffolding (ladder-like structure)
  const scaffGeo = new THREE.BoxGeometry(4, 10, 0.2);
  const scaffMat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.5, metalness: 0.4 });
  for (let s = 0; s < 3; s++) {
    const scaff = new THREE.Mesh(scaffGeo, scaffMat);
    scaff.position.set(cx - 10, 5, cz - 10 + s * 5);
    scene.add(scaff);
    registerStaticMesh(scaff, scaffMat);
  }
  // Cross bars
  for (let r = 0; r < 5; r++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(4, 0.15, 10), scaffMat);
    bar.position.set(cx - 10, 1 + r * 2.5, cz - 5);
    scene.add(bar);
    registerStaticMesh(bar, scaffMat);
  }

  // Construction cones
  const coneGeo = new THREE.ConeGeometry(0.2, 0.5, 6);
  for (let c = 0; c < 8; c++) {
    const cone = new THREE.Mesh(coneGeo, orangeMat);
    cone.position.set(
      cx - 15 + Math.random() * 30,
      0.25,
      cz + BLOCK / 2 - 5 + Math.random() * 4
    );
    scene.add(cone);
    registerStaticMesh(cone, orangeMat);
  }
}

// ── 22. Parked Cars ────────────────────────────────────────────────────
function placeParkedCars() {
  const carColors = [0xCC2222, 0x2222CC, 0x22CC22, 0xCCCC22, 0xCCCCCC, 0x222222, 0xFF6600, 0x660066];
  const bodyGeo = new THREE.BoxGeometry(2.2, 1.0, 4.2);
  const roofGeo = new THREE.BoxGeometry(1.8, 0.7, 2.5);
  const wheelGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.2, 8);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 });

  // Find parking lots
  const parkingLots = [[1,2],[6,3],[8,5]]; // from city-constants.js
  for (const [gi, gj] of parkingLots) {
    const bc = blockCenter(gi, gj);
    const count = 4 + Math.floor(Math.random() * 3);

    for (let c = 0; c < count; c++) {
      const color = pick(carColors);
      const carMat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.3 });

      const px = bc.cx + (c - count / 2) * 5 + (Math.random() - 0.5) * 2;
      const pz = bc.cz + (Math.random() > 0.5 ? -1 : 1) * (BLOCK * 0.2) + (Math.random() - 0.5) * 3;
      const rotY = Math.random() < 0.5 ? 0 : Math.PI / 2;

      const group = new THREE.Group();
      group.position.set(px, 0, pz);
      group.rotation.y = rotY;

      const body = new THREE.Mesh(bodyGeo, carMat);
      body.position.y = 0.7;
      group.add(body);
      registerStaticMesh(body, carMat);

      const roof = new THREE.Mesh(roofGeo, carMat);
      roof.position.y = 1.55;
      group.add(roof);
      registerStaticMesh(roof, carMat);

      // Wheels
      for (const [wx, wz] of [[-1.0, -1.4], [1.0, -1.4], [-1.0, 1.4], [1.0, 1.4]]) {
        const wheel = new THREE.Mesh(wheelGeo, wheelMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(wx, 0.3, wz);
        group.add(wheel);
        registerStaticMesh(wheel, wheelMat);
      }

      scene.add(group);
      pushAABB(px, pz, 2.2, 4.2, 1.5);
    }
  }
}

// ── 23. Parking Meters ─────────────────────────────────────────────────
function placeParkingMeters() {
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.2, 6);
  const meterGeo = new THREE.BoxGeometry(0.2, 0.25, 0.15);

  for (let i = 0; i < 12; i++) {
    const pos = randomSidewalkPos();
    const district = districtAt(pos.x, pos.z);
    if (district !== 'COM' && district !== 'DT' && Math.random() > 0.3) continue;

    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);

    const pole = new THREE.Mesh(poleGeo, metalMat);
    pole.position.y = 0.6;
    group.add(pole);
    registerStaticMesh(pole, metalMat);

    const meter = new THREE.Mesh(meterGeo, metalMat);
    meter.position.y = 1.3;
    group.add(meter);
    registerStaticMesh(meter, metalMat);

    scene.add(group);
  }
}


// ═════════════════════════════════════════════════════════════════════════
//  UPDATE LOOP
// ═════════════════════════════════════════════════════════════════════════

export function updateCityLife(st, delta) {
  if (!state.cityLife) return;
  const cl = state.cityLife;
  const playerX = (state.isInVehicle && state.currentVehicle) ? state.currentVehicle.x : state.player.x;
  const playerZ = (state.isInVehicle && state.currentVehicle) ? state.currentVehicle.z : state.player.z;

  updateBirds(cl, delta, playerX, playerZ);
  updateStrayDogs(cl, delta, playerX, playerZ);
  updateFlags(cl, delta);
  updateFountainParticles(cl, delta);
  updateHydrantFountains(cl, delta);
  updateInteractions(cl, delta, playerX, playerZ);
}

// ── Bird Update ────────────────────────────────────────────────────────
function updateBirds(cl, dt, px, pz) {
  for (const group of cl.birds) {
    if (group.scattered) {
      group.scatterTimer -= dt;
      // Fly birds upward and outward
      for (const bird of group.birds) {
        bird.x += bird.vx * dt;
        bird.y += bird.vy * dt;
        bird.z += bird.vz * dt;
        bird.mesh.position.set(bird.x, bird.y, bird.z);

        // Wing flap
        bird.phase += dt * 15;
        const flap = Math.sin(bird.phase) * 0.8;
        bird.leftWing.rotation.z = flap;
        bird.rightWing.rotation.z = -flap;
      }

      if (group.scatterTimer <= 0) {
        // Hide birds
        for (const bird of group.birds) {
          bird.mesh.visible = false;
        }
        group.scattered = false;
        group.respawnTimer = 30;
      }
    } else if (group.respawnTimer > 0) {
      group.respawnTimer -= dt;
      if (group.respawnTimer <= 0) {
        // Respawn birds at base position
        for (const bird of group.birds) {
          bird.x = group.baseX + (Math.random() - 0.5) * 4;
          bird.y = 0.15;
          bird.z = group.baseZ + (Math.random() - 0.5) * 4;
          bird.vx = 0; bird.vy = 0; bird.vz = 0;
          bird.mesh.position.set(bird.x, bird.y, bird.z);
          bird.mesh.visible = true;
          bird.leftWing.rotation.z = 0;
          bird.rightWing.rotation.z = 0;
        }
      }
    } else {
      // Idle on ground — check player proximity
      const dx = px - group.baseX;
      const dz = pz - group.baseZ;
      const dist2 = dx * dx + dz * dz;

      if (dist2 < 64) { // within 8 units
        // Scatter!
        group.scattered = true;
        group.scatterTimer = 3;
        for (const bird of group.birds) {
          const angle = Math.random() * Math.PI * 2;
          bird.vx = Math.cos(angle) * (3 + Math.random() * 3);
          bird.vy = 4 + Math.random() * 3;
          bird.vz = Math.sin(angle) * (3 + Math.random() * 3);
        }
      } else {
        // Idle pecking animation (subtle head bob)
        for (const bird of group.birds) {
          bird.phase += dt * 2;
          bird.mesh.position.y = 0.15 + Math.abs(Math.sin(bird.phase)) * 0.05;
        }
      }
    }
  }
}

// ── Stray Dog Update ───────────────────────────────────────────────────
function updateStrayDogs(cl, dt, px, pz) {
  for (const dog of cl.strayDogs) {
    const dx = px - dog.x;
    const dz = pz - dog.z;
    const dist2 = dx * dx + dz * dz;

    if (dist2 < 36 && !dog.fleeing) { // within 6 units
      dog.fleeing = true;
      dog.fleeTimer = 4;
      // Run away from player
      const dist = Math.sqrt(dist2);
      dog.direction = Math.atan2(-dz, -dx);
      dog.speed = 5;
    }

    if (dog.fleeing) {
      dog.fleeTimer -= dt;
      if (dog.fleeTimer <= 0) {
        dog.fleeing = false;
        dog.speed = 1.5 + Math.random();
        dog.walkTimer = 5 + Math.random() * 10;
      }
    } else {
      dog.walkTimer -= dt;
      if (dog.walkTimer <= 0) {
        dog.direction += (Math.random() - 0.5) * Math.PI;
        dog.walkTimer = 5 + Math.random() * 10;
      }
    }

    // Move
    dog.x += Math.cos(dog.direction) * dog.speed * dt;
    dog.z += Math.sin(dog.direction) * dog.speed * dt;

    // Keep in city
    if (dog.x < -HALF_CITY + 10) { dog.x = -HALF_CITY + 10; dog.direction += Math.PI; }
    if (dog.x > HALF_CITY - 10) { dog.x = HALF_CITY - 10; dog.direction += Math.PI; }
    if (dog.z < -HALF_CITY + 10) { dog.z = -HALF_CITY + 10; dog.direction += Math.PI; }
    if (dog.z > HALF_CITY - 10) { dog.z = HALF_CITY - 10; dog.direction += Math.PI; }

    dog.mesh.position.set(dog.x, 0, dog.z);
    dog.mesh.rotation.y = -dog.direction + Math.PI / 2;

    // Leg animation
    dog.legPhase += dt * dog.speed * 3;
    const swing = Math.sin(dog.legPhase) * 0.4;
    if (dog.legs.length >= 4) {
      dog.legs[0].rotation.x = swing;
      dog.legs[1].rotation.x = swing;
      dog.legs[2].rotation.x = -swing;
      dog.legs[3].rotation.x = -swing;
    }
    // Tail wag
    if (dog.tail) {
      dog.tail.rotation.z = -0.5 + Math.sin(dog.legPhase * 2) * 0.3;
    }
  }
}

// ── Flag Animation ─────────────────────────────────────────────────────
function updateFlags(cl, dt) {
  cl.fountainTime = (cl.fountainTime || 0) + dt;
  const time = cl.fountainTime;

  for (const flag of cl.flags) {
    const positions = flag.mesh.geometry.attributes.position;
    const orig = flag.originalPositions;
    for (let i = 0; i < positions.count; i++) {
      const ox = orig[i * 3];     // original local x
      const oy = orig[i * 3 + 1]; // original local y
      const oz = orig[i * 3 + 2]; // original local z

      // Wave effect based on x-distance from pole (left edge)
      const wave = Math.sin(ox * 3 + time * 4) * 0.15 * (ox + 1.25);
      positions.setZ(i, oz + wave);
    }
    positions.needsUpdate = true;
    flag._normalFrame = (flag._normalFrame || 0) + 1;
    if (flag._normalFrame % 10 === 0) {
      flag.mesh.geometry.computeVertexNormals();
    }
  }
}

// ── Fountain Particles ─────────────────────────────────────────────────
function updateFountainParticles(cl, dt) {
  if (!cl.fountainParticles) return;
  const fp = cl.fountainParticles;
  const pos = fp.points.geometry.attributes.position;
  const vel = fp.velocities;

  for (let i = 0; i < fp.count; i++) {
    let phase = vel[i];
    phase += dt * 0.8;
    if (phase > 1) phase -= 1;
    vel[i] = phase;

    const angle = (i / fp.count) * Math.PI * 2 + phase * Math.PI;
    const r = 0.3 + phase * 1.5;
    const x = fp.parkCx + Math.cos(angle) * r;
    const y = 4.5 + Math.sin(phase * Math.PI) * 2.5;
    const z = fp.parkCz + Math.sin(angle) * r;

    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
}

// ── Hydrant Fountains (when hit) ───────────────────────────────────────
function updateHydrantFountains(cl, dt) {
  // Check if a vehicle recently hit a hydrant
  if (state.isInVehicle && state.currentVehicle) {
    const vx = state.currentVehicle.x;
    const vz = state.currentVehicle.z;
    const vSpeed = state.currentVehicle.speed || 0;

    if (Math.abs(vSpeed) > 3) {
      for (const hydrant of cl.hydrants) {
        if (hydrant.hit) continue;
        const dx = vx - hydrant.x;
        const dz = vz - hydrant.z;
        if (dx * dx + dz * dz < 4) {
          hydrant.hit = true;
          hydrant.fountainTimer = 10;
          // Create water geyser particle system
          const particleCount = 40;
          const positions = new Float32Array(particleCount * 3);
          for (let i = 0; i < particleCount; i++) {
            positions[i * 3] = hydrant.x + (Math.random() - 0.5) * 0.3;
            positions[i * 3 + 1] = 0.8 + Math.random() * 3;
            positions[i * 3 + 2] = hydrant.z + (Math.random() - 0.5) * 0.3;
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
          const mat = new THREE.PointsMaterial({
            color: 0x44AAFF, size: 0.3, transparent: true, opacity: 0.7,
            depthWrite: false, sizeAttenuation: true
          });
          const points = new THREE.Points(geo, mat);
          scene.add(points);
          cl.hydrantFountains.push({
            points, x: hydrant.x, z: hydrant.z,
            timer: 10, count: particleCount
          });
        }
      }
    }
  }

  // Update active fountains
  for (let i = cl.hydrantFountains.length - 1; i >= 0; i--) {
    const f = cl.hydrantFountains[i];
    f.timer -= dt;
    if (f.timer <= 0) {
      scene.remove(f.points);
      f.points.geometry.dispose();
      f.points.material.dispose();
      cl.hydrantFountains.splice(i, 1);
      continue;
    }

    // Animate particles
    const pos = f.points.geometry.attributes.position;
    for (let p = 0; p < f.count; p++) {
      let y = pos.getY(p);
      y += dt * (5 + Math.random() * 3);
      if (y > 8) {
        y = 0.8;
        pos.setX(p, f.x + (Math.random() - 0.5) * 0.5);
        pos.setZ(p, f.z + (Math.random() - 0.5) * 0.5);
      }
      pos.setY(p, y);
    }
    pos.needsUpdate = true;

    // Fade out in last 2 seconds
    if (f.timer < 2) {
      f.points.material.opacity = f.timer / 2 * 0.7;
    }
  }

  // Reset hydrants after fountain ends
  for (const hydrant of cl.hydrants) {
    if (hydrant.hit) {
      hydrant.fountainTimer -= dt;
      if (hydrant.fountainTimer <= 0) {
        hydrant.hit = false;
      }
    }
  }
}

// ── Interactions (ATM, Vendors, Vending Machines) ──────────────────────
function updateInteractions(cl, dt, px, pz) {
  if (state.isInVehicle || state.isDead) {
    hidePrompt();
    return;
  }

  let promptText = '';
  let interacted = false;

  // ATMs — interact with F
  for (const atm of cl.atms) {
    const dx = px - atm.x, dz = pz - atm.z;
    if (dx * dx + dz * dz < 9) {
      const timeSinceUse = state.elapsedTime - atm.lastUseTime;
      if (timeSinceUse >= atm.cooldown) {
        promptText = state.inputMode === 'gamepad' ? 'Press (X) to use ATM (+$100)'
          : state.isMobile ? 'Tap $ to use ATM (+$100)' : 'Press F to use ATM (+$100)';
        if (state.keys['KeyF']) {
          state.money += 100;
          atm.lastUseTime = state.elapsedTime;
          state.keys['KeyF'] = false;
          interacted = true;
          promptText = 'Withdrew $100!';
        }
      } else {
        const remaining = Math.ceil(atm.cooldown - timeSinceUse);
        promptText = `ATM cooldown: ${remaining}s`;
      }
      break;
    }
  }

  // Street Vendors — buy food with F
  if (!interacted) {
    for (const vendor of cl.streetVendors) {
      const dx = px - vendor.x, dz = pz - vendor.z;
      if (dx * dx + dz * dz < 9) {
        if (state.money >= 5) {
          promptText = state.inputMode === 'gamepad' ? 'Press (X) to buy snack ($5, +15 HP)'
            : state.isMobile ? 'Tap $ to buy snack ($5, +15 HP)' : 'Press F to buy snack ($5, +15 HP)';
          if (state.keys['KeyF']) {
            state.money -= 5;
            state.health = Math.min(100, state.health + 15);
            state.keys['KeyF'] = false;
            interacted = true;
            promptText = 'Bought a snack! +15 HP';
          }
        } else {
          promptText = 'Snack $5 - not enough money';
        }
        break;
      }
    }
  }

  // Vending Machines — buy drink with F
  if (!interacted) {
    for (const vm of cl.vendingMachines) {
      const dx = px - vm.x, dz = pz - vm.z;
      if (dx * dx + dz * dz < 6) {
        if (state.money >= 2) {
          promptText = state.inputMode === 'gamepad' ? 'Press (X) to buy drink ($2, +5 HP)'
            : state.isMobile ? 'Tap $ to buy drink ($2, +5 HP)' : 'Press F to buy drink ($2, +5 HP)';
          if (state.keys['KeyF']) {
            state.money -= 2;
            state.health = Math.min(100, state.health + 5);
            state.keys['KeyF'] = false;
            interacted = true;
            promptText = 'Refreshing! +5 HP';
          }
        } else {
          promptText = 'Drink $2 - not enough money';
        }
        break;
      }
    }
  }

  // Show/hide prompt
  const el = document.getElementById('city-life-prompt');
  if (el) {
    if (promptText) {
      el.textContent = promptText;
      el.style.display = 'block';
      // Auto-hide purchase confirmations after 1.5s
      if (interacted) {
        setTimeout(() => {
          if (el.textContent === promptText) el.style.display = 'none';
        }, 1500);
      }
    } else {
      el.style.display = 'none';
    }
  }
}

function hidePrompt() {
  const el = document.getElementById('city-life-prompt');
  if (el) el.style.display = 'none';
}
