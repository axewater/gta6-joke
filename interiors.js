import * as THREE from 'three';
import { scene } from './renderer.js';
import { state } from './state.js';
import { CELL, HALF_CITY, ROAD, BLOCK, GRID } from './constants.js';
import { getDistrict } from './city-constants.js';
import { makeSignTexture } from './city-helpers.js';
import { registerStaticMesh } from './geometry-merger.js';
import { commitCrime } from './player.js';

// ── Constants ──────────────────────────────────────────────────────────
const INTERIOR_BASE_Y = -80;        // underground to avoid city conflicts
const INTERIOR_SPACING = 60;        // gap between interiors
const DOOR_TRIGGER_DIST = 4;        // how close player must be to enter
const SHOP_MENU_DIST = 3;           // how close to interact inside
const FADE_DURATION = 0.4;          // seconds for fade transition

// ── Interior room dimensions ───────────────────────────────────────────
const ROOM = { w: 20, h: 5, d: 16 };

// ── Shop type definitions ──────────────────────────────────────────────
const SHOP_TYPES = [
  { id: 'clothing',    name: 'Vice Threads',   icon: '👔', color: '#e040fb' },
  { id: 'burger',      name: 'Burger Shot',    icon: '🍔', color: '#ff9800' },
  { id: 'convenience', name: '24/7',           icon: '🏪', color: '#4caf50' },
  { id: 'tattoo',      name: 'Ink Inc',        icon: '💉', color: '#9c27b0' },
  { id: 'club',        name: 'Club Malibu',    icon: '🎵', color: '#e91e63' },
];

// ── Materials (module-scope, shared) ───────────────────────────────────
const floorMat  = new THREE.MeshStandardMaterial({ color: 0x444444, roughness: 0.8 });
const wallMat   = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.9 });
const ceilMat   = new THREE.MeshStandardMaterial({ color: 0x666666, roughness: 0.9 });
const counterMat = new THREE.MeshStandardMaterial({ color: 0x553322, roughness: 0.6 });
const shelfMat  = new THREE.MeshStandardMaterial({ color: 0x8B7355, roughness: 0.7 });
const chairMat  = new THREE.MeshStandardMaterial({ color: 0xcc4444, roughness: 0.7 });
const tableMat  = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.6 });
const signGlowMat = (color) => new THREE.MeshStandardMaterial({
  color, emissive: color, emissiveIntensity: 2.5
});
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x88ccff, transparent: true, opacity: 0.3,
  emissive: 0x88ccff, emissiveIntensity: 0.2, roughness: 0.1
});

// ── Shop Instances (populated during init) ─────────────────────────────
// Each: { type, name, doorX, doorZ, interiorX, interiorY, interiorZ,
//          exitX, exitY, exitZ, group, interiorGroup, interiorLights,
//          interiorNPCs, interactionZones }
const shops = [];

// ── Fade overlay element ───────────────────────────────────────────────
let fadeOverlay = null;
let fadeState = 'none'; // 'none' | 'fading-in' | 'black' | 'fading-out'
let fadeTimer = 0;
let fadeCallback = null;

// ── Drunk effect ───────────────────────────────────────────────────────
let drunkTimer = 0;
let drunkIntensity = 0;

// ── UI element refs ────────────────────────────────────────────────────
let shopPromptEl = null;
let shopMenuEl = null;
let shopMenuTitle = null;
let shopMenuItems = null;
let shopMenuClose = null;

// ========================================================================
//  PUBLIC API
// ========================================================================

export function initInteriors(sceneRef, stateRef) {
  fadeOverlay  = document.getElementById('shop-fade');
  shopPromptEl = document.getElementById('shop-prompt');
  shopMenuEl   = document.getElementById('shop-menu');
  shopMenuTitle = document.getElementById('shop-menu-title');
  shopMenuItems = document.getElementById('shop-menu-items');
  shopMenuClose = document.getElementById('shop-menu-close');

  if (shopMenuClose) {
    shopMenuClose.addEventListener('click', () => closeShopMenu());
  }

  // Keyboard listener for shop interactions
  document.addEventListener('keydown', onShopKeyDown);

  placeShopsInCity();

  // Build interior rooms underground
  for (let i = 0; i < shops.length; i++) {
    buildInterior(shops[i], i);
  }
}

export function updateInteriors(dt) {
  // Fade transitions
  updateFade(dt);

  // Drunk effect
  if (drunkTimer > 0) {
    drunkTimer -= dt;
    if (drunkTimer <= 0) { drunkTimer = 0; drunkIntensity = 0; }
    else { drunkIntensity = Math.min(1, drunkTimer / 15) * 0.03; }
  }

  // Interior NPC animations
  if (state.currentInterior !== null) {
    const shop = shops[state.currentInterior];
    if (shop && shop.interiorNPCs) {
      for (const npc of shop.interiorNPCs) {
        if (npc.animate) npc.animate(dt, state.elapsedTime);
      }
    }
    // Rotating lights for club
    if (shop && shop.type === 'club' && shop.interiorLights) {
      for (const lt of shop.interiorLights) {
        if (lt.isRotating) {
          const hue = ((state.elapsedTime * 0.1 + lt.phaseOffset) % 1);
          lt.color.setHSL(hue, 1, 0.5);
        }
      }
      // Dance floor tiles
      if (shop.danceFloorTiles) {
        for (const tile of shop.danceFloorTiles) {
          const hue = ((state.elapsedTime * 0.15 + tile.phase) % 1);
          tile.material.emissive.setHSL(hue, 1, 0.4);
        }
      }
    }
    // Check interaction zones
    checkInteractionZones(shop);
    return;
  }

  // Outside: check proximity to shop doors
  if (state.isDead || state.isInVehicle || state.ragdoll.active) {
    hidePrompt();
    return;
  }

  let nearestShop = null;
  let nearestDist = DOOR_TRIGGER_DIST * DOOR_TRIGGER_DIST;

  for (const shop of shops) {
    const dx = state.player.x - shop.doorX;
    const dz = state.player.z - shop.doorZ;
    const dist2 = dx * dx + dz * dz;
    if (dist2 < nearestDist) {
      nearestDist = dist2;
      nearestShop = shop;
    }
  }

  if (nearestShop) {
    state.nearShop = nearestShop;
    showPrompt(`Press F to enter ${nearestShop.name}`);
  } else {
    state.nearShop = null;
    hidePrompt();
  }
}

// Apply drunk wobble to camera (called from camera update)
export function getDrunkOffset(time) {
  if (drunkIntensity <= 0) return { x: 0, y: 0 };
  return {
    x: Math.sin(time * 3.1) * drunkIntensity + Math.sin(time * 5.7) * drunkIntensity * 0.5,
    y: Math.cos(time * 2.3) * drunkIntensity * 0.7
  };
}

// ========================================================================
//  SHOP PLACEMENT
// ========================================================================

function placeShopsInCity() {
  // Find commercial district block centers for placement
  const comBlocks = [];
  for (let gi = 0; gi < GRID; gi++) {
    for (let gj = 0; gj < GRID; gj++) {
      const d = getDistrict(gi, gj);
      if (d === 'COM') {
        const cx = -HALF_CITY + gj * CELL + ROAD / 2 + BLOCK / 2;
        const cz = -HALF_CITY + gi * CELL + ROAD / 2 + BLOCK / 2;
        comBlocks.push({ cx, cz, gi, gj });
      }
    }
  }

  // Shuffle commercial blocks
  for (let i = comBlocks.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [comBlocks[i], comBlocks[j]] = [comBlocks[j], comBlocks[i]];
  }

  // Place each shop type in 1-2 locations
  let blockIdx = 0;
  for (const shopType of SHOP_TYPES) {
    const count = 1 + Math.floor(Math.random() * 2); // 1-2
    for (let c = 0; c < count && blockIdx < comBlocks.length; c++) {
      const block = comBlocks[blockIdx++];
      // Position the door on the +Z sidewalk of the block
      const doorX = block.cx;
      const doorZ = block.cz + BLOCK / 2 + 2; // on the sidewalk edge

      const shop = {
        type: shopType.id,
        name: shopType.name,
        icon: shopType.icon,
        color: shopType.color,
        doorX, doorZ,
        interiorX: 0, interiorY: 0, interiorZ: 0,
        exitX: 0, exitY: 0, exitZ: 0,
        group: null,
        interiorGroup: null,
        interiorLights: [],
        interiorNPCs: [],
        interactionZones: [],
        danceFloorTiles: null,
      };

      // Build exterior signage
      buildExteriorSign(shop, block.cx, block.cz);

      shops.push(shop);
    }
  }

  state.shops = shops;
}

// ========================================================================
//  EXTERIOR SIGNAGE
// ========================================================================

function buildExteriorSign(shop, blockCX, blockCZ) {
  const group = new THREE.Group();

  const signColor = new THREE.Color(shop.color).getHex();

  // ── Building body ─────────────────────────────────────────────────
  const bldgW = 20, bldgH = 14, bldgD = 18;
  // Front face of building sits at doorZ; building extends back into block
  const bldgCZ = shop.doorZ - bldgD / 2;
  const bldgMat = new THREE.MeshStandardMaterial({ color: 0xAA9988, roughness: 0.85 });
  const bldg = new THREE.Mesh(new THREE.BoxGeometry(bldgW, bldgH, bldgD), bldgMat);
  bldg.position.set(shop.doorX, bldgH / 2, bldgCZ);
  bldg.castShadow = true;
  bldg.receiveShadow = true;
  scene.add(bldg);
  state.buildingMeshes.push(bldg);

  // Roof trim / parapet
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x776655, roughness: 0.7 });
  const roof = new THREE.Mesh(new THREE.BoxGeometry(bldgW + 0.4, 0.6, bldgD + 0.4), roofMat);
  roof.position.set(shop.doorX, bldgH + 0.3, bldgCZ);
  scene.add(roof);

  // Upper-floor windows (two rows, three per row on the facade)
  const winMat = new THREE.MeshStandardMaterial({
    color: 0x88CCFF, emissive: 0xCCEEFF, emissiveIntensity: 0.4,
    transparent: true, opacity: 0.7, roughness: 0.1
  });
  const winGeo = new THREE.PlaneGeometry(2.2, 2.2);
  for (let row = 0; row < 2; row++) {
    const winY = 5.5 + row * 3.5;
    for (let col = -1; col <= 1; col++) {
      const win = new THREE.Mesh(winGeo, winMat);
      win.position.set(shop.doorX + col * 5.5, winY, shop.doorZ + 0.15);
      scene.add(win);
    }
  }

  // Side walls — small detail strip
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x998877, roughness: 0.8 });
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.3, bldgH, bldgD), sideMat);
    side.position.set(shop.doorX + sx * (bldgW / 2 + 0.15), bldgH / 2, bldgCZ);
    scene.add(side);
  }

  // ── Signage & door ────────────────────────────────────────────────
  // Marquee / sign board
  const signTex = makeSignTexture(shop.name, '#111', shop.color, 512, 128);
  const signTexMat = new THREE.MeshStandardMaterial({
    map: signTex, emissive: signColor, emissiveIntensity: 1.5, transparent: true
  });
  const signMesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.2), signTexMat);
  signMesh.position.set(shop.doorX, 8.5, shop.doorZ + 0.2);
  scene.add(signMesh);

  // Awning over door
  const awningMat = new THREE.MeshStandardMaterial({ color: signColor, roughness: 0.5 });
  const awning = new THREE.Mesh(new THREE.BoxGeometry(8, 0.3, 3), awningMat);
  awning.position.set(shop.doorX, 5, shop.doorZ + 1);
  scene.add(awning);

  // Storefront panel below sign (tiles/cladding)
  const claddingMat = new THREE.MeshStandardMaterial({ color: 0x333344, roughness: 0.6 });
  // Left panel
  const panelL = new THREE.Mesh(new THREE.BoxGeometry(6.5, 5, 0.25), claddingMat);
  panelL.position.set(shop.doorX - 6, 2.5, shop.doorZ + 0.12);
  scene.add(panelL);
  // Right panel
  const panelR = new THREE.Mesh(new THREE.BoxGeometry(6.5, 5, 0.25), claddingMat);
  panelR.position.set(shop.doorX + 6, 2.5, shop.doorZ + 0.12);
  scene.add(panelR);

  // "OPEN" sign
  const openMat = new THREE.MeshStandardMaterial({
    color: 0x00ff00, emissive: 0x00ff00, emissiveIntensity: 3
  });
  const openSign = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.5), openMat);
  openSign.position.set(shop.doorX + 3.5, 3, shop.doorZ + 0.35);
  scene.add(openSign);

  // Glass front door
  const doorMesh = new THREE.Mesh(new THREE.PlaneGeometry(3, 4), glassMat);
  doorMesh.position.set(shop.doorX, 2, shop.doorZ + 0.3);
  scene.add(doorMesh);

  // Point light for sign glow
  const pl = new THREE.PointLight(signColor, 2, 18);
  pl.position.set(shop.doorX, 7, shop.doorZ + 2);
  pl.castShadow = false;
  scene.add(pl);
  state.neonPointLights.push(pl);

  shop.group = group;
}

// ========================================================================
//  INTERIOR CONSTRUCTION
// ========================================================================

function buildInterior(shop, index) {
  const ix = index * INTERIOR_SPACING;
  const iy = INTERIOR_BASE_Y;
  const iz = 0;

  shop.interiorX = ix;
  shop.interiorY = iy;
  shop.interiorZ = iz;

  // Exit position: near the door inside the room
  shop.exitX = ix;
  shop.exitY = iy + 0.1;
  shop.exitZ = iz + ROOM.d / 2 - 1;

  const g = new THREE.Group();
  g.position.set(ix, iy, iz);

  // Floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  g.add(floor);

  // Ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.d), ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = ROOM.h;
  g.add(ceiling);

  // Walls
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.w, ROOM.h), wallMat);
  backWall.position.set(0, ROOM.h / 2, -ROOM.d / 2);
  g.add(backWall);

  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.d, ROOM.h), wallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-ROOM.w / 2, ROOM.h / 2, 0);
  g.add(leftWall);

  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.d, ROOM.h), wallMat);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(ROOM.w / 2, ROOM.h / 2, 0);
  g.add(rightWall);

  // Front wall with door gap
  const frontWallLeft = new THREE.Mesh(new THREE.BoxGeometry(ROOM.w / 2 - 2, ROOM.h, 0.2), wallMat);
  frontWallLeft.position.set(-ROOM.w / 4 - 1, ROOM.h / 2, ROOM.d / 2);
  g.add(frontWallLeft);

  const frontWallRight = new THREE.Mesh(new THREE.BoxGeometry(ROOM.w / 2 - 2, ROOM.h, 0.2), wallMat);
  frontWallRight.position.set(ROOM.w / 4 + 1, ROOM.h / 2, ROOM.d / 2);
  g.add(frontWallRight);

  const frontWallTop = new THREE.Mesh(new THREE.BoxGeometry(4, ROOM.h - 3.5, 0.2), wallMat);
  frontWallTop.position.set(0, ROOM.h - (ROOM.h - 3.5) / 2, ROOM.d / 2);
  g.add(frontWallTop);

  // EXIT sign above door
  const exitSignMat = new THREE.MeshStandardMaterial({
    color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 3
  });
  const exitSign = new THREE.Mesh(new THREE.PlaneGeometry(2, 0.5), exitSignMat);
  exitSign.position.set(0, ROOM.h - 0.5, ROOM.d / 2 - 0.15);
  g.add(exitSign);

  // Base interior lighting
  const ambLight = new THREE.PointLight(0xffffff, 1.5, 30);
  ambLight.position.set(0, ROOM.h - 0.5, 0);
  ambLight.castShadow = false;
  g.add(ambLight);

  // Interior collision AABBs (walls)
  shop.interiorAABBs = [
    // Back wall
    { minX: ix - ROOM.w / 2, maxX: ix + ROOM.w / 2, minZ: iz - ROOM.d / 2 - 0.5, maxZ: iz - ROOM.d / 2 + 0.2, height: ROOM.h },
    // Left wall
    { minX: ix - ROOM.w / 2 - 0.5, maxX: ix - ROOM.w / 2 + 0.2, minZ: iz - ROOM.d / 2, maxZ: iz + ROOM.d / 2, height: ROOM.h },
    // Right wall
    { minX: ix + ROOM.w / 2 - 0.2, maxX: ix + ROOM.w / 2 + 0.5, minZ: iz - ROOM.d / 2, maxZ: iz + ROOM.d / 2, height: ROOM.h },
    // Front wall left
    { minX: ix - ROOM.w / 2, maxX: ix - 2, minZ: iz + ROOM.d / 2 - 0.2, maxZ: iz + ROOM.d / 2 + 0.5, height: ROOM.h },
    // Front wall right
    { minX: ix + 2, maxX: ix + ROOM.w / 2, minZ: iz + ROOM.d / 2 - 0.2, maxZ: iz + ROOM.d / 2 + 0.5, height: ROOM.h },
  ];

  // Build type-specific interior
  switch (shop.type) {
    case 'clothing':   buildClothingInterior(g, shop);   break;
    case 'burger':     buildBurgerInterior(g, shop);     break;
    case 'convenience': buildConvenienceInterior(g, shop); break;
    case 'tattoo':     buildTattooInterior(g, shop);     break;
    case 'club':       buildClubInterior(g, shop);       break;
  }

  scene.add(g);
  shop.interiorGroup = g;
  // Initially hide interior
  g.visible = false;
}

// ── Clothing Store Interior ────────────────────────────────────────────
function buildClothingInterior(g, shop) {
  const floorMatLocal = new THREE.MeshStandardMaterial({ color: 0xEEDDCC, roughness: 0.6 });
  const floor = g.children.find(c => c.geometry && c.geometry.type === 'PlaneGeometry' && c.rotation.x === -Math.PI / 2);
  if (floor) floor.material = floorMatLocal;

  // Clothing racks (3 racks with colorful items)
  const rackMat = new THREE.MeshStandardMaterial({ color: 0x999999, metalness: 0.6 });
  const clothColors = [0xFF6B6B, 0x4ECDC4, 0xFFE66D, 0xFF8C42, 0x95E1D3, 0xAA96DA, 0x45B7D1, 0x333399];

  for (let r = 0; r < 3; r++) {
    const rx = -6 + r * 6;
    // Rack bar
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 5, 6), rackMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.set(rx, 2, -3);
    g.add(bar);
    // Rack legs
    for (const lx of [rx - 2.5, rx + 2.5]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2, 6), rackMat);
      leg.position.set(lx, 1, -3);
      g.add(leg);
    }
    // Hanging clothes (colored boxes)
    for (let c = 0; c < 5; c++) {
      const clr = clothColors[(r * 5 + c) % clothColors.length];
      const clothMat = new THREE.MeshStandardMaterial({ color: clr, roughness: 0.7 });
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 0.15), clothMat);
      cloth.position.set(rx - 2 + c * 1, 1.5, -3);
      g.add(cloth);
    }
  }

  // Mirror on back wall (reflective plane)
  const mirrorMat = new THREE.MeshStandardMaterial({
    color: 0xaaddff, metalness: 0.9, roughness: 0.05, emissive: 0x111122, emissiveIntensity: 0.3
  });
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(4, 3), mirrorMat);
  mirror.position.set(0, 2.5, -ROOM.d / 2 + 0.1);
  g.add(mirror);

  // Counter
  const counter = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 1.5), counterMat);
  counter.position.set(6, 0.5, 4);
  g.add(counter);

  // Register on counter
  const regMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 });
  const register = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.6), regMat);
  register.position.set(6, 1.25, 4);
  g.add(register);

  // Interior name sign
  const nameSignMat = signGlowMat(0xFF69B4);
  const nameSign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1), nameSignMat);
  nameSign.position.set(0, ROOM.h - 0.8, -ROOM.d / 2 + 0.15);
  g.add(nameSign);

  // Interaction zones (browse outfits near racks)
  shop.interactionZones = [
    {
      x: shop.interiorX - 6, z: shop.interiorZ - 3,
      radius: 3, type: 'clothing_browse',
      prompt: 'Press F to browse outfits'
    }
  ];
}

// ── Burger Restaurant Interior ─────────────────────────────────────────
function buildBurgerInterior(g, shop) {
  const floorMatLocal = new THREE.MeshStandardMaterial({ color: 0xCC6633, roughness: 0.7 });
  const floor = g.children.find(c => c.geometry && c.geometry.type === 'PlaneGeometry' && c.rotation.x === -Math.PI / 2);
  if (floor) floor.material = floorMatLocal;

  // Main counter at back
  const mainCounter = new THREE.Mesh(new THREE.BoxGeometry(12, 1.2, 1.5), counterMat);
  mainCounter.position.set(0, 0.6, -ROOM.d / 2 + 2);
  g.add(mainCounter);

  // Menu board on back wall
  const menuBg = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 });
  const menuBoard = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), menuBg);
  menuBoard.position.set(0, 3.5, -ROOM.d / 2 + 0.15);
  g.add(menuBoard);

  // Menu text panels
  const menuItems = [
    { text: 'SMALL BURGER  $10', y: 4.2 },
    { text: 'MEDIUM MEAL   $25', y: 3.5 },
    { text: 'LARGE COMBO   $50', y: 2.8 },
  ];
  for (const item of menuItems) {
    const tex = makeSignTexture(item.text, '#222', '#ffcc00', 512, 64);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, emissive: 0xffcc00, emissiveIntensity: 0.5, transparent: true
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(7, 0.6), mat);
    mesh.position.set(0, item.y, -ROOM.d / 2 + 0.2);
    g.add(mesh);
  }

  // Kitchen area behind counter (partial wall)
  const kitchenWall = new THREE.Mesh(new THREE.BoxGeometry(12, 3, 0.3), wallMat);
  kitchenWall.position.set(0, 1.5, -ROOM.d / 2 + 3);
  g.add(kitchenWall);

  // Tables and chairs
  for (let t = 0; t < 4; t++) {
    const tx = -5 + t * 3.5;
    const tz = 3;

    // Table
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.08, 1.5), tableMat);
    table.position.set(tx, 0.85, tz);
    g.add(table);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.85, 6), tableMat);
    leg.position.set(tx, 0.425, tz);
    g.add(leg);

    // Chairs
    for (const cz of [tz - 1, tz + 1]) {
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.6), chairMat);
      ch.position.set(tx, 0.5, cz);
      g.add(ch);
    }
  }

  // NPC sitting at a table
  const npcGroup = createInteriorNPC(0xCC2222, 0x333333);
  npcGroup.position.set(-5, 0.55, 4);
  g.add(npcGroup);
  shop.interiorNPCs.push({
    mesh: npcGroup,
    animate: (dt, time) => {
      // Subtle idle sway
      npcGroup.rotation.y = Math.sin(time * 0.5) * 0.1;
    }
  });

  // Burger sign
  const signMat2 = signGlowMat(0xFF8C00);
  const nameSign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1), signMat2);
  nameSign.position.set(0, ROOM.h - 0.8, -ROOM.d / 2 + 0.15);
  g.add(nameSign);

  // Warm light
  const warmLight = new THREE.PointLight(0xffaa44, 1, 20);
  warmLight.position.set(0, ROOM.h - 0.3, 0);
  g.add(warmLight);

  shop.interactionZones = [
    {
      x: shop.interiorX, z: shop.interiorZ - ROOM.d / 2 + 3,
      radius: 3, type: 'burger_order',
      prompt: 'Press F to order food'
    }
  ];
}

// ── Convenience Store Interior ─────────────────────────────────────────
function buildConvenienceInterior(g, shop) {
  const floorMatLocal = new THREE.MeshStandardMaterial({ color: 0xCCCCBB, roughness: 0.6 });
  const floor = g.children.find(c => c.geometry && c.geometry.type === 'PlaneGeometry' && c.rotation.x === -Math.PI / 2);
  if (floor) floor.material = floorMatLocal;

  // Shelving units (3 aisles)
  const productColors = [0xFF4444, 0x44FF44, 0x4444FF, 0xFFFF44, 0xFF44FF, 0x44FFFF, 0xFF8800, 0x8800FF];
  for (let a = 0; a < 3; a++) {
    const ax = -6 + a * 6;
    // Shelf frame
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.8), shelfMat);
    shelf.position.set(ax, 1.5, -2);
    g.add(shelf);

    // Product boxes on shelf
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const pc = productColors[(a * 12 + r * 4 + c) % productColors.length];
        const prodMat = new THREE.MeshStandardMaterial({ color: pc, roughness: 0.5 });
        const prod = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.35), prodMat);
        prod.position.set(ax - 1.2 + c * 0.8, 0.5 + r * 0.8, -1.5);
        g.add(prod);
      }
    }
  }

  // Refrigerator on back wall
  const fridgeMat = new THREE.MeshStandardMaterial({
    color: 0x88BBFF, emissive: 0x3366AA, emissiveIntensity: 0.8, roughness: 0.2, metalness: 0.3
  });
  const fridge = new THREE.Mesh(new THREE.BoxGeometry(8, 3.5, 0.8), fridgeMat);
  fridge.position.set(0, 1.75, -ROOM.d / 2 + 0.5);
  g.add(fridge);

  // Counter with register (right side)
  const counter = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 1.5), counterMat);
  counter.position.set(7, 0.5, 5);
  g.add(counter);

  const registerMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 });
  const register = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.6), registerMat);
  register.position.set(7, 1.25, 5);
  g.add(register);

  // Clerk NPC
  const clerkGroup = createInteriorNPC(0x3366CC, 0x333344);
  clerkGroup.position.set(7, 0, 4);
  clerkGroup.rotation.y = Math.PI;
  g.add(clerkGroup);
  shop.interiorNPCs.push({
    mesh: clerkGroup,
    animate: (dt, time) => {
      clerkGroup.children[0].rotation.y = Math.sin(time * 0.3) * 0.05;
    }
  });

  // Fluorescent light tint
  const fluorescentLight = new THREE.PointLight(0xeeeeff, 2, 25);
  fluorescentLight.position.set(0, ROOM.h - 0.3, 0);
  g.add(fluorescentLight);

  // 24/7 sign
  const signMat2 = signGlowMat(0x00FF88);
  const nameSign = new THREE.Mesh(new THREE.PlaneGeometry(4, 1), signMat2);
  nameSign.position.set(0, ROOM.h - 0.8, -ROOM.d / 2 + 0.15);
  g.add(nameSign);

  shop.interactionZones = [
    {
      x: shop.interiorX + 7, z: shop.interiorZ + 5,
      radius: 3, type: 'convenience_buy',
      prompt: 'Press F to buy snacks ($5, +15HP) | Press R to rob store'
    }
  ];
}

// ── Tattoo Parlor Interior ─────────────────────────────────────────────
function buildTattooInterior(g, shop) {
  const floorMatLocal = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.7 });
  const floor = g.children.find(c => c.geometry && c.geometry.type === 'PlaneGeometry' && c.rotation.x === -Math.PI / 2);
  if (floor) floor.material = floorMatLocal;

  // Dark walls with slight purple tint
  const darkWallMat = new THREE.MeshStandardMaterial({ color: 0x2a2030, roughness: 0.9 });
  g.children.forEach(c => {
    if (c.material === wallMat) c.material = darkWallMat;
  });

  // ── Tattoo station 1 (main chair) ────────────────────────────────────
  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5 });
  const chairBase = new THREE.Mesh(new THREE.BoxGeometry(2, 0.5, 4), leatherMat);
  chairBase.position.set(-3, 0.35, -1);
  g.add(chairBase);
  // Padded seat
  const cushionMat = new THREE.MeshStandardMaterial({ color: 0x2a0a0a, roughness: 0.6 });
  const cushion = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.15, 3.6), cushionMat);
  cushion.position.set(-3, 0.65, -1);
  g.add(cushion);
  // Reclined backrest
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(2, 1.5, 0.3), leatherMat);
  chairBack.position.set(-3, 1.2, -3);
  chairBack.rotation.x = -0.3;
  g.add(chairBack);
  // Headrest
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.3, 0.4), cushionMat);
  headrest.position.set(-3, 1.85, -3.3);
  headrest.rotation.x = -0.3;
  g.add(headrest);
  // Armrests
  for (const side of [-1, 1]) {
    const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 3), leatherMat);
    armrest.position.set(-3 + side * 1.1, 0.7, -1.5);
    g.add(armrest);
  }

  // ── Tattoo station 2 (second chair, right side) ──────────────────────
  const chair2Base = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 3.5), leatherMat);
  chair2Base.position.set(3, 0.35, -2);
  g.add(chair2Base);
  const cushion2 = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.15, 3.2), cushionMat);
  cushion2.position.set(3, 0.65, -2);
  g.add(cushion2);
  const chair2Back = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.3, 0.3), leatherMat);
  chair2Back.position.set(3, 1.1, -3.8);
  chair2Back.rotation.x = -0.25;
  g.add(chair2Back);

  // ── Work lamps (adjustable desk lamps near chairs) ───────────────────
  const chromeMat2 = new THREE.MeshStandardMaterial({ color: 0xcccccc, metalness: 0.8, roughness: 0.2 });
  for (const chairX of [-3, 3]) {
    // Lamp pole
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 6), chromeMat2);
    pole.position.set(chairX + 1.5, 1.25, -1);
    g.add(pole);
    // Lamp head
    const lampHead = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.15, 0.15, 8), chromeMat2);
    lampHead.position.set(chairX + 1.5, 2.5, -1);
    g.add(lampHead);
    // Spot light from lamp
    const spotLight = new THREE.PointLight(0xffffff, 1.2, 5);
    spotLight.position.set(chairX + 1.5, 2.4, -1);
    g.add(spotLight);
  }

  // ── Ink supply cart (rolling tray) ───────────────────────────────────
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x666666, metalness: 0.5, roughness: 0.4 });
  const cart = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.8), metalMat);
  cart.position.set(-1, 1.0, -1);
  g.add(cart);
  // Cart legs
  for (const cx of [-0.5, 0.5]) {
    for (const cz of [-0.3, 0.3]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 6), metalMat);
      leg.position.set(-1 + cx, 0.5, -1 + cz);
      g.add(leg);
    }
  }
  // Ink bottles on cart
  const inkColors = [0x111111, 0xff0000, 0x0066ff, 0x00cc44, 0xffcc00];
  for (let b = 0; b < 5; b++) {
    const bottleMat = new THREE.MeshStandardMaterial({ color: inkColors[b], roughness: 0.3 });
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 6), bottleMat);
    bottle.position.set(-1.3 + b * 0.15, 1.15, -1);
    g.add(bottle);
  }

  // ── Wall art (framed tattoo designs) ─────────────────────────────────
  const artColors = [0xFF1493, 0x00FFFF, 0xFF4500, 0x9400D3, 0x39FF14, 0xFFD700];
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.5 });
  for (let a = 0; a < 6; a++) {
    const artMat = new THREE.MeshStandardMaterial({
      color: artColors[a], emissive: artColors[a], emissiveIntensity: 0.5
    });
    // Frame
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.3, 0.08), frameMat);
    // Art inside frame
    const art = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), artMat);
    if (a < 3) {
      frame.position.set(-6 + a * 4, 3, -ROOM.d / 2 + 0.1);
      art.position.set(-6 + a * 4, 3, -ROOM.d / 2 + 0.16);
    } else {
      frame.rotation.y = Math.PI / 2;
      frame.position.set(-ROOM.w / 2 + 0.1, 3, -4 + (a - 3) * 3);
      art.rotation.y = Math.PI / 2;
      art.position.set(-ROOM.w / 2 + 0.16, 3, -4 + (a - 3) * 3);
    }
    g.add(frame);
    g.add(art);
  }

  // ── Right wall — portfolio display (smaller framed pieces) ───────────
  for (let p = 0; p < 4; p++) {
    const portMat = new THREE.MeshStandardMaterial({
      color: [0xFF6EC7, 0x00E5FF, 0xCCFF00, 0xFF3D00][p],
      emissive: [0xFF6EC7, 0x00E5FF, 0xCCFF00, 0xFF3D00][p],
      emissiveIntensity: 0.3
    });
    const portFrame = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.4, 1.4), frameMat);
    portFrame.position.set(ROOM.w / 2 - 0.1, 3, -3 + p * 2.5);
    g.add(portFrame);
    const portArt = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), portMat);
    portArt.rotation.y = -Math.PI / 2;
    portArt.position.set(ROOM.w / 2 - 0.16, 3, -3 + p * 2.5);
    g.add(portArt);
  }

  // ── Counter with register ────────────────────────────────────────────
  const counter = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 1.5), counterMat);
  counter.position.set(6, 0.5, 5);
  g.add(counter);
  // Register
  const regMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 });
  const register = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.6), regMat);
  register.position.set(6, 1.25, 5);
  g.add(register);
  // Card reader
  const cardReader = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.15), regMat);
  cardReader.position.set(5, 1.15, 5.5);
  g.add(cardReader);

  // ── Shelf with supplies against back wall ────────────────────────────
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(6, 0.1, 1), shelfMat);
  shelf.position.set(0, 1.5, -ROOM.d / 2 + 0.6);
  g.add(shelf);
  // Items on shelf (ink bottles, gloves box, disinfectant)
  for (let s = 0; s < 8; s++) {
    const itemColor = [0x111111, 0xcc0000, 0x0044cc, 0x00aa00, 0xffaa00, 0x111111, 0x8800cc, 0x111111][s];
    const itemMat = new THREE.MeshStandardMaterial({ color: itemColor, roughness: 0.4 });
    const item = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2), itemMat);
    item.position.set(-2.5 + s * 0.7, 1.8, -ROOM.d / 2 + 0.6);
    g.add(item);
  }
  // Second shelf higher up
  const shelf2 = new THREE.Mesh(new THREE.BoxGeometry(6, 0.1, 1), shelfMat);
  shelf2.position.set(0, 2.8, -ROOM.d / 2 + 0.6);
  g.add(shelf2);

  // ── Mirror on right wall (near second chair) ────────────────────────
  const mirrorMat = new THREE.MeshStandardMaterial({
    color: 0xaaddff, metalness: 0.9, roughness: 0.05, emissive: 0x111122, emissiveIntensity: 0.2
  });
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(2, 3), mirrorMat);
  mirror.rotation.y = -Math.PI / 2;
  mirror.position.set(ROOM.w / 2 - 0.12, 2.5, -1);
  g.add(mirror);

  // ── Checkerboard floor strip (center aisle) ──────────────────────────
  for (let tx = -4; tx <= 4; tx += 2) {
    for (let tz = -6; tz <= 6; tz += 2) {
      if ((Math.abs(tx) + Math.abs(tz)) % 4 === 0) {
        const tileMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.6 });
        const tile = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8), tileMat);
        tile.rotation.x = -Math.PI / 2;
        tile.position.set(tx, 0.01, tz);
        g.add(tile);
      }
    }
  }

  // ── Atmospheric lighting (red/purple neon vibe) ──────────────────────
  const redLight = new THREE.PointLight(0xFF0066, 2, 20);
  redLight.position.set(-4, ROOM.h - 0.5, -2);
  g.add(redLight);
  shop.interiorLights.push(redLight);

  const purpleLight = new THREE.PointLight(0x9900FF, 1.5, 20);
  purpleLight.position.set(4, ROOM.h - 0.5, 2);
  g.add(purpleLight);
  shop.interiorLights.push(purpleLight);

  // Extra warm light near counter
  const warmLight = new THREE.PointLight(0xFFAA44, 1, 10);
  warmLight.position.set(6, ROOM.h - 0.5, 5);
  g.add(warmLight);

  // ── Neon signs ───────────────────────────────────────────────────────
  // Ink Inc sign (back wall)
  const signMat2 = signGlowMat(0x9400D3);
  const nameSign = new THREE.Mesh(new THREE.PlaneGeometry(5, 1), signMat2);
  nameSign.position.set(0, ROOM.h - 0.8, -ROOM.d / 2 + 0.15);
  g.add(nameSign);

  // "TATTOO" neon on right wall
  const neonMat = new THREE.MeshStandardMaterial({
    color: 0xFF0066, emissive: 0xFF0066, emissiveIntensity: 3
  });
  const neonSign = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.6), neonMat);
  neonSign.rotation.y = -Math.PI / 2;
  neonSign.position.set(ROOM.w / 2 - 0.12, ROOM.h - 0.8, 3);
  g.add(neonSign);

  shop.interactionZones = [
    {
      x: shop.interiorX - 3, z: shop.interiorZ - 1,
      radius: 3, type: 'tattoo_get',
      prompt: 'Press F to get a tattoo ($150)'
    }
  ];
}

// ── Club / Nightclub Interior ──────────────────────────────────────────
function buildClubInterior(g, shop) {
  const floorMatLocal = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.2 });
  const floor = g.children.find(c => c.geometry && c.geometry.type === 'PlaneGeometry' && c.rotation.x === -Math.PI / 2);
  if (floor) floor.material = floorMatLocal;

  // Dark walls
  const darkWallMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
  g.children.forEach(c => {
    if (c.material === wallMat) c.material = darkWallMat;
  });

  // Long bar counter
  const barCounterMat = new THREE.MeshStandardMaterial({ color: 0x442200, roughness: 0.4, metalness: 0.3 });
  const barCounter = new THREE.Mesh(new THREE.BoxGeometry(12, 1.2, 1.5), barCounterMat);
  barCounter.position.set(0, 0.6, -ROOM.d / 2 + 2);
  g.add(barCounter);

  // Bar stools
  const stoolMat = new THREE.MeshStandardMaterial({ color: 0x666666, metalness: 0.5 });
  for (let s = 0; s < 6; s++) {
    const stoolSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 8), stoolMat);
    stoolSeat.position.set(-5 + s * 2, 0.8, -ROOM.d / 2 + 3.5);
    g.add(stoolSeat);
    const stoolLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.8, 6), stoolMat);
    stoolLeg.position.set(-5 + s * 2, 0.4, -ROOM.d / 2 + 3.5);
    g.add(stoolLeg);
  }

  // Dance floor (emissive colored tiles)
  shop.danceFloorTiles = [];
  for (let tx = -3; tx <= 3; tx += 1.5) {
    for (let tz = 0; tz <= 4; tz += 1.5) {
      const tileMat = new THREE.MeshStandardMaterial({
        color: 0x222222, emissive: 0xFF00FF, emissiveIntensity: 0.5, roughness: 0.3
      });
      const tile = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), tileMat);
      tile.rotation.x = -Math.PI / 2;
      tile.position.set(tx, 0.02, tz + 1);
      tile.phase = Math.random();
      g.add(tile);
      shop.danceFloorTiles.push(tile);
    }
  }

  // DJ booth at back
  const djBooth = new THREE.Mesh(new THREE.BoxGeometry(4, 1.5, 2), new THREE.MeshStandardMaterial({ color: 0x222233 }));
  djBooth.position.set(-7, 0.75, 2);
  g.add(djBooth);

  // DJ equipment (turntables)
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.5 });
  for (const dx of [-8, -6]) {
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.1, 16), deckMat);
    deck.position.set(dx, 1.55, 2);
    g.add(deck);
  }

  // Tables along the right wall
  for (let t = 0; t < 3; t++) {
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.08, 8), tableMat);
    table.position.set(7, 0.85, -2 + t * 3);
    g.add(table);
    const tLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.85, 6), tableMat);
    tLeg.position.set(7, 0.425, -2 + t * 3);
    g.add(tLeg);
  }

  // Dancing NPCs
  for (let d = 0; d < 3; d++) {
    const dancerGroup = createInteriorNPC(
      [0xFF1493, 0x00FFFF, 0x9400D3][d],
      0x222222
    );
    dancerGroup.position.set(-1 + d * 2, 0, 3);
    g.add(dancerGroup);
    const phaseOff = d * 2;
    shop.interiorNPCs.push({
      mesh: dancerGroup,
      animate: (dt, time) => {
        // Dance sway
        dancerGroup.children[0].rotation.y = Math.sin(time * 3 + phaseOff) * 0.3;
        dancerGroup.children[0].position.y = Math.abs(Math.sin(time * 4 + phaseOff)) * 0.15;
      }
    });
  }

  // Colored rotating lights
  for (let l = 0; l < 3; l++) {
    const light = new THREE.PointLight(0xFF00FF, 2, 15);
    light.position.set(-5 + l * 5, ROOM.h - 0.5, 2);
    light.castShadow = false;
    light.isRotating = true;
    light.phaseOffset = l * 0.33;
    g.add(light);
    shop.interiorLights.push(light);
  }

  // Club Malibu sign
  const signMat2 = signGlowMat(0xFF1493);
  const nameSign = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.2), signMat2);
  nameSign.position.set(0, ROOM.h - 0.8, -ROOM.d / 2 + 0.15);
  g.add(nameSign);

  shop.interactionZones = [
    {
      x: shop.interiorX, z: shop.interiorZ - ROOM.d / 2 + 3.5,
      radius: 3, type: 'club_drink',
      prompt: 'Press F to buy a drink ($20)'
    }
  ];
}

// ========================================================================
//  INTERIOR NPC HELPER
// ========================================================================

function createInteriorNPC(shirtColor, pantsColor) {
  const group = new THREE.Group();
  const body = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xDEB887 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColor });

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 0.35), shirtMat);
  torso.position.y = 1.2;
  body.add(torso);

  // Head
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.35), skinMat);
  head.position.y = 1.8;
  body.add(head);

  // Legs
  for (const lx of [-0.15, 0.15]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.6, 0.2), pantsMat);
    leg.position.set(lx, 0.5, 0);
    body.add(leg);
  }

  // Arms
  for (const ax of [-0.4, 0.4]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.6, 0.15), shirtMat);
    arm.position.set(ax, 1.2, 0);
    body.add(arm);
  }

  body.scale.set(0.5, 0.625, 0.5);
  group.add(body);
  return group;
}

// ========================================================================
//  TRANSITION SYSTEM
// ========================================================================

function enterShop(shop) {
  if (state.currentInterior !== null) return;
  if (fadeState !== 'none') return;
  if (state.interiorShopOpen) return;

  // Store outdoor player position for return
  state.interiorReturnX = state.player.x;
  state.interiorReturnZ = state.player.z;

  // Start fade-to-black
  startFade(() => {
    // Teleport player to interior
    const idx = shops.indexOf(shop);
    state.currentInterior = idx;

    state.player.x = shop.interiorX;
    state.player.y = shop.interiorY + 0.1;
    state.player.z = shop.interiorZ + ROOM.d / 2 - 2;
    state.player.mesh.position.set(state.player.x, state.player.y, state.player.z);

    // Show interior, activate interior collision
    shop.interiorGroup.visible = true;
    activateInteriorCollision(shop);
  });
}

function exitShop() {
  if (state.currentInterior === null) return;
  if (fadeState !== 'none') return;
  if (state.interiorShopOpen) return;

  const shop = shops[state.currentInterior];

  startFade(() => {
    // Hide interior
    shop.interiorGroup.visible = false;
    deactivateInteriorCollision(shop);

    // Teleport back
    state.player.x = state.interiorReturnX;
    state.player.y = 0;
    state.player.z = state.interiorReturnZ;
    state.player.mesh.position.set(state.player.x, 0, state.player.z);

    state.currentInterior = null;
    hidePrompt();
    closeShopMenu();
  });
}

function startFade(callback) {
  fadeState = 'fading-in';
  fadeTimer = 0;
  fadeCallback = callback;
  if (fadeOverlay) fadeOverlay.style.display = 'block';
}

function updateFade(dt) {
  if (fadeState === 'none') return;

  fadeTimer += dt;

  if (fadeState === 'fading-in') {
    const progress = Math.min(fadeTimer / FADE_DURATION, 1);
    if (fadeOverlay) fadeOverlay.style.opacity = progress;
    if (progress >= 1) {
      fadeState = 'black';
      fadeTimer = 0;
      if (fadeCallback) {
        fadeCallback();
        fadeCallback = null;
      }
    }
  } else if (fadeState === 'black') {
    // Hold black briefly
    if (fadeTimer > 0.15) {
      fadeState = 'fading-out';
      fadeTimer = 0;
    }
  } else if (fadeState === 'fading-out') {
    const progress = Math.min(fadeTimer / FADE_DURATION, 1);
    if (fadeOverlay) fadeOverlay.style.opacity = 1 - progress;
    if (progress >= 1) {
      fadeState = 'none';
      if (fadeOverlay) fadeOverlay.style.display = 'none';
    }
  }
}

// ========================================================================
//  INTERIOR COLLISION
// ========================================================================

function activateInteriorCollision(shop) {
  // Add interior wall AABBs to the buildings array
  shop._collisionActive = true;
  for (const aabb of shop.interiorAABBs) {
    aabb._interiorMarker = true;
    state.buildings.push(aabb);
  }
}

function deactivateInteriorCollision(shop) {
  shop._collisionActive = false;
  // Remove interior AABBs from buildings
  state.buildings = state.buildings.filter(b => !b._interiorMarker);
}

// ========================================================================
//  INTERACTION ZONES & SHOP MENUS
// ========================================================================

function checkInteractionZones(shop) {
  if (state.interiorShopOpen) return;

  // Check exit zone first
  const exitDx = state.player.x - shop.exitX;
  const exitDz = state.player.z - shop.exitZ;
  if (exitDx * exitDx + exitDz * exitDz < DOOR_TRIGGER_DIST * DOOR_TRIGGER_DIST) {
    showPrompt('Press F to exit');
    state.nearExit = true;
    state.nearInteraction = null;
    return;
  }
  state.nearExit = false;

  // Check interaction zones
  for (const zone of shop.interactionZones) {
    const dx = state.player.x - zone.x;
    const dz = state.player.z - zone.z;
    if (dx * dx + dz * dz < zone.radius * zone.radius) {
      showPrompt(zone.prompt);
      state.nearInteraction = zone;
      return;
    }
  }
  state.nearInteraction = null;
  hidePrompt();
}

function onShopKeyDown(e) {
  if (state.isDead) return;

  // F key — enter/exit shops and interact
  if (e.code === 'KeyF') {
    // If a shop menu is open, ignore F (menu handles clicks)
    if (state.interiorShopOpen) return;

    // Outside: enter shop
    if (state.currentInterior === null && state.nearShop) {
      enterShop(state.nearShop);
      return;
    }

    // Inside: exit
    if (state.currentInterior !== null && state.nearExit) {
      exitShop();
      return;
    }

    // Inside: interaction zone
    if (state.currentInterior !== null && state.nearInteraction) {
      handleInteraction(state.nearInteraction);
      return;
    }
  }

  // R key — rob convenience store
  if (e.code === 'KeyR' && state.currentInterior !== null && state.nearInteraction) {
    if (state.nearInteraction.type === 'convenience_buy') {
      robStore();
    }
  }

  // Interior shop menu navigation (keyboard + gamepad D-pad)
  if (state.interiorShopOpen) {
    if (e.code === 'Escape') {
      closeShopMenu();
      return;
    }
    const buttons = shopMenuItems ? shopMenuItems.querySelectorAll('.shop-menu-btn') : [];
    if (buttons.length === 0) return;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') {
      interiorShopSelection = (interiorShopSelection - 1 + buttons.length) % buttons.length;
      updateInteriorShopHighlight();
    } else if (e.code === 'ArrowDown' || e.code === 'KeyS') {
      interiorShopSelection = (interiorShopSelection + 1) % buttons.length;
      updateInteriorShopHighlight();
    } else if (e.code === 'Enter' || e.code === 'Space') {
      buttons[interiorShopSelection]?.click();
    }
    return;
  }
}

function handleInteraction(zone) {
  switch (zone.type) {
    case 'clothing_browse': openClothingMenu(); break;
    case 'burger_order':    openBurgerMenu();   break;
    case 'convenience_buy': openConvenienceMenu(); break;
    case 'tattoo_get':      openTattooMenu();   break;
    case 'club_drink':      openClubMenu();     break;
  }
}

// ── Clothing Store Menu ────────────────────────────────────────────────
function openClothingMenu() {
  const outfits = [
    { name: 'Casual Tee', price: 100, shirtColor: 0x2266CC, pantsColor: 0x3355AA },
    { name: 'Tropical Hawaiian', price: 250, shirtColor: 0xFF6B6B, pantsColor: 0xF5DEB3 },
    { name: 'VIP Gold Suit', price: 500, shirtColor: 0xFFD700, pantsColor: 0x1A1A1A },
  ];

  openShopMenu('Vice Threads - Outfits', outfits.map(o => ({
    label: `${o.name} - $${o.price}`,
    action: () => {
      if (state.money >= o.price) {
        state.money -= o.price;
        changePlayerOutfit(o.shirtColor, o.pantsColor);
        closeShopMenu();
      }
    },
    affordable: state.money >= o.price
  })));
}

// ── Burger Menu ────────────────────────────────────────────────────────
function openBurgerMenu() {
  const items = [
    { name: 'Small Burger', price: 10, hp: 25 },
    { name: 'Medium Meal',  price: 25, hp: 50 },
    { name: 'Large Combo',  price: 50, hp: 100 },
  ];

  openShopMenu('Burger Shot - Menu', items.map(item => ({
    label: `${item.name} - $${item.price} (+${item.hp}HP)`,
    action: () => {
      if (state.money >= item.price) {
        state.money -= item.price;
        state.health = Math.min(100, state.health + item.hp);
        closeShopMenu();
      }
    },
    affordable: state.money >= item.price
  })));
}

// ── Convenience Store Menu ─────────────────────────────────────────────
function openConvenienceMenu() {
  openShopMenu('24/7 - Quick Stop', [
    {
      label: 'Snack Pack - $5 (+15HP)',
      action: () => {
        if (state.money >= 5) {
          state.money -= 5;
          state.health = Math.min(100, state.health + 15);
          closeShopMenu();
        }
      },
      affordable: state.money >= 5
    },
    {
      label: 'Energy Drink - $10 (+30HP)',
      action: () => {
        if (state.money >= 10) {
          state.money -= 10;
          state.health = Math.min(100, state.health + 30);
          closeShopMenu();
        }
      },
      affordable: state.money >= 10
    }
  ]);
}

function robStore() {
  if (state.interiorShopOpen) closeShopMenu();

  const loot = 200 + Math.floor(Math.random() * 300);
  state.money += loot;

  // Instant 2-star wanted + register crime
  commitCrime('robbery');
  state.wantedLevel = Math.max(state.wantedLevel, 2);
  state.wantedDecayTimer = 0;
  state.lastCrimeTime = state.elapsedTime;

  showPrompt(`ROBBED! +$${loot} | Wanted level increased!`);
  setTimeout(() => hidePrompt(), 3000);
}

// ── Tattoo Menu ────────────────────────────────────────────────────────
function openTattooMenu() {
  const tattoos = [
    { name: 'Tribal Arm', price: 150, color: 0x111111 },
    { name: 'Flame Sleeve', price: 150, color: 0xFF4400 },
    { name: 'Neon Dragon', price: 150, color: 0x00FFCC },
  ];

  openShopMenu('Ink Inc - Tattoos', tattoos.map(t => ({
    label: `${t.name} - $${t.price}`,
    action: () => {
      if (state.money >= t.price) {
        state.money -= t.price;
        applyTattoo(t.color);
        closeShopMenu();
      }
    },
    affordable: state.money >= t.price
  })));
}

// ── Club Menu ──────────────────────────────────────────────────────────
function openClubMenu() {
  openShopMenu('Club Malibu - Bar', [
    {
      label: 'Beer - $20 (get drunk for 30s)',
      action: () => {
        if (state.money >= 20) {
          state.money -= 20;
          drunkTimer = 30;
          closeShopMenu();
        }
      },
      affordable: state.money >= 20
    },
    {
      label: 'Cocktail - $35 (+10HP, drunk 30s)',
      action: () => {
        if (state.money >= 35) {
          state.money -= 35;
          state.health = Math.min(100, state.health + 10);
          drunkTimer = 30;
          closeShopMenu();
        }
      },
      affordable: state.money >= 35
    }
  ]);
}

// ========================================================================
//  SHOP MENU UI
// ========================================================================

let interiorShopSelection = 0;

function openShopMenu(title, items) {
  state.interiorShopOpen = true;
  interiorShopSelection = 0;
  if (shopMenuTitle) shopMenuTitle.textContent = title;
  if (shopMenuItems) {
    shopMenuItems.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.className = 'shop-menu-btn' + (item.affordable ? '' : ' disabled');
      btn.textContent = item.label;
      if (item.affordable) {
        btn.addEventListener('click', item.action);
      }
      shopMenuItems.appendChild(btn);
    }
    updateInteriorShopHighlight();
  }
  if (shopMenuEl) shopMenuEl.style.display = 'flex';
  // Unlock pointer for menu interaction (skip for gamepad — no mouse needed)
  if (document.pointerLockElement && state.inputMode !== 'gamepad') {
    document.exitPointerLock();
  }
}

function updateInteriorShopHighlight() {
  if (!shopMenuItems) return;
  const buttons = shopMenuItems.querySelectorAll('.shop-menu-btn');
  buttons.forEach((btn, i) => {
    btn.style.outline = i === interiorShopSelection ? '2px solid #fff' : '';
    btn.style.outlineOffset = i === interiorShopSelection ? '-2px' : '';
  });
}

function closeShopMenu() {
  state.interiorShopOpen = false;
  if (shopMenuEl) shopMenuEl.style.display = 'none';
  // Re-lock pointer
  const canvas = document.querySelector('#gameCanvas');
  if (canvas && !state.isMobile) {
    setTimeout(() => canvas.requestPointerLock(), 100);
  }
}

// ========================================================================
//  PLAYER MODIFICATIONS
// ========================================================================

function changePlayerOutfit(shirtColor, pantsColor) {
  if (!state.player || !state.player.mesh) return;
  const root = state.player.mesh;

  // Walk the mesh tree and swap shirt/pants materials by scanning
  // the torso and legs created in createPlayerBody
  root.traverse((child) => {
    if (!child.isMesh) return;
    if (!child.material) return;

    // Torso and upper arms use shirt material (initially 0x2266cc)
    // We match by geometry type and position heuristics
    const mat = child.material;
    if (mat.isMeshStandardMaterial) {
      // Check if this is a "shirt" piece (torso, upper arms) vs "pants" piece (legs)
      // Use the parent's purpose: bodyGroup children at y>0.8 are upper body
      const worldY = new THREE.Vector3();
      child.getWorldPosition(worldY);

      // Store original colors for first-time detection
      if (child.userData._isShirt) {
        mat.color.setHex(shirtColor);
      } else if (child.userData._isPants) {
        mat.color.setHex(pantsColor);
      }
    }
  });

  // Fallback: directly set on torso if available
  if (state.player.torso && state.player.torso.material) {
    state.player.torso.material.color.setHex(shirtColor);
  }

  // Mark meshes for future outfit changes (tag on first visit)
  if (!state.player._outfitTagged) {
    tagPlayerOutfitMeshes(shirtColor, pantsColor);
    state.player._outfitTagged = true;
  }
}

function tagPlayerOutfitMeshes(shirtColor, pantsColor) {
  // The player body uses shirtMat for torso + upper arms,
  // pantsMat for legs. We iterate bodyGroup children.
  const bodyGroup = state.player.bodyGroup;
  if (!bodyGroup) return;

  bodyGroup.traverse((child) => {
    if (!child.isMesh) return;
    // Torso, upper arms -> shirt
    const geo = child.geometry;
    if (!geo) return;
    // Extruded geometries (torso) and arm geos near the top
    const pos = new THREE.Vector3();
    child.getWorldPosition(pos);
    // Items in bodyGroup at y > hip level (relative y > 0) are shirts
    child.userData._isShirt = true;
    child.material.color.setHex(shirtColor);
  });

  // Legs are in group directly (not bodyGroup)
  const root = state.player.mesh;
  if (state.player.leftLeg) {
    state.player.leftLeg.traverse(c => {
      if (c.isMesh) { c.userData._isPants = true; c.material.color.setHex(pantsColor); }
    });
  }
  if (state.player.rightLeg) {
    state.player.rightLeg.traverse(c => {
      if (c.isMesh) { c.userData._isPants = true; c.material.color.setHex(pantsColor); }
    });
  }
}

function applyTattoo(color) {
  // Add a small colored marking on the player's arm
  if (!state.player || !state.player.rightArm) return;

  const tattooMat = new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 0.3
  });
  const tattoo = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), tattooMat);
  tattoo.position.set(0.15, -0.2, 0);
  tattoo.rotation.y = Math.PI / 2;

  // Add to the first arm child (upper arm mesh area)
  state.player.rightArm.add(tattoo);
}

// ========================================================================
//  UI HELPERS
// ========================================================================

function showPrompt(text) {
  if (shopPromptEl) {
    if (state.inputMode === 'gamepad') {
      text = text.replace(/Press F/g, 'Press (X)')
                 .replace(/Press R/g, 'Press (B)')
                 .replace(/Press E/g, 'Press (Y)');
    }
    shopPromptEl.textContent = text;
    shopPromptEl.style.display = 'block';
  }
}

function hidePrompt() {
  if (shopPromptEl) {
    shopPromptEl.style.display = 'none';
  }
}

// ========================================================================
//  MINIMAP HELPER (called from hud.js)
// ========================================================================

export function drawShopsOnMinimap(ctx, px, pz, scale, size) {
  for (const shop of shops) {
    const sx = (shop.doorX - px) * scale;
    const sz = (shop.doorZ - pz) * scale;
    if (Math.abs(sx) < size / 2 && Math.abs(sz) < size / 2) {
      // Draw shop icon as colored dot
      ctx.fillStyle = shop.color;
      ctx.beginPath();
      ctx.arc(sx, sz, 4, 0, Math.PI * 2);
      ctx.fill();
      // White border
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
  }
}
