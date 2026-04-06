import * as THREE from 'three';
import { scene } from './renderer.js';
import { state } from './state.js';
import { GRID, CELL, HALF_CITY, ROAD, TRAFFIC_CAR_COUNT } from './constants.js';
import { createSeatedDriver } from './characters.js';

const yieldFrame = () => new Promise(r => requestAnimationFrame(r));

// ── Shared materials ───────────────────────────────────────────────────
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.1, metalness: 0.9 });
const glassMat = new THREE.MeshStandardMaterial({
  color: 0x88ccff, roughness: 0.05, metalness: 0.1, opacity: 0.55, transparent: true
});
const rubberMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.9 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xaaaaaa, roughness: 0.2, metalness: 0.9 });
const interiorMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 });
const seatMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.8 });
const dashMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7 });
const grilleMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6, metalness: 0.4 });

// ── ExtrudeGeometry body profile helper ──────────────────────────────
// Takes a 2D [z,y] point array (side silhouette), extrudes to `width`.
// Optional `holes` array: each hole is a [z,y] point array defining a window cutout.
// Holes create through-openings from left to right, allowing you to see inside the cabin.
function createBodyProfile(profilePoints, width, material, holes = []) {
  const shape = new THREE.Shape();
  shape.moveTo(profilePoints[0][0], profilePoints[0][1]);
  for (let i = 1; i < profilePoints.length; i++) {
    shape.lineTo(profilePoints[i][0], profilePoints[i][1]);
  }
  shape.lineTo(profilePoints[0][0], profilePoints[0][1]);

  for (const hole of holes) {
    const holePath = new THREE.Path();
    holePath.moveTo(hole[0][0], hole[0][1]);
    for (let i = 1; i < hole.length; i++) {
      holePath.lineTo(hole[i][0], hole[i][1]);
    }
    shape.holes.push(holePath);
  }

  const extrudeSettings = { depth: width, bevelEnabled: false };
  const geo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  // Center the extrusion on X axis
  geo.translate(0, 0, -width / 2);
  // Rotate so the Z profile axis maps to Three.js Z (forward), extrude axis to X
  // The shape is drawn in the XY plane of the geometry, extruded along Z.
  // We drew [z,y] points so X=forward(z), Y=up. Extrude goes along Z=width which we want as X.
  // Rotate -90 deg around Y to swap: geo-X→world-Z, geo-Z→world-X
  geo.rotateY(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  return mesh;
}

// ── Driver door helper ────────────────────────────────────────────────
// Creates a pivot group at the front hinge edge of the driver door.
// The door panel hangs off the pivot so rotating pivot.rotation.y opens/closes it.
// hingeX: left-side X in car local coords (negative), hingeY/Z: hinge position,
// panelH: door height, panelD: door length (Z axis), bodyMat: matching body material.
function addDriverDoor(group, hingeX, hingeY, hingeZ, panelH, panelD, bodyMat) {
  const pivot = new THREE.Group();
  pivot.position.set(hingeX, hingeY, hingeZ);
  // Panel offset -0.04 on X so the inner face is flush with the body outer surface
  // and the panel protrudes outward, avoiding z-fighting
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.1, panelH, panelD), bodyMat);
  panel.position.set(-0.05, panelH / 2, -panelD / 2);
  pivot.add(panel);
  group.add(pivot);
  return pivot;
}

// ── NPC driver attachment ─────────────────────────────────────────────
// Creates a seated driver NPC and parents it to a traffic car's mesh.
function attachDriverNPC(car) {
  if (car.vehicleType === 'bus' || car.vehicleType === 'tank') return;
  const driver = createSeatedDriver();
  if (car.vehicleType === 'motorcycle') {
    // Motorcycle: vehicle scale (1.3, 1.2, 1.3) — compensate for non-uniform Y
    driver.mesh.scale.set(0.29, 0.31, 0.29);
    driver.mesh.position.set(0, 0.9, -0.5);
    driver.mesh.rotation.x = -0.15;
  } else if (car.vehicleType === 'sports') {
    // Sports car: vehicle scale (1.5, 1.15, 1.5) — low cabin
    driver.mesh.scale.set(0.21, 0.27, 0.21);
    driver.mesh.position.set(-0.65, 0.4, -0.2);
  } else if (car.vehicleType === 'pickup' || car.vehicleType === 'suv') {
    // Pickup/SUV: vehicle Y scale 0.95 — taller cabs
    driver.mesh.scale.set(0.31, 0.38, 0.31);
    driver.mesh.position.set(-0.45, 0.88, 0.1);
  } else if (car.vehicleType === 'van') {
    // Van: vehicle Y scale 0.9
    driver.mesh.scale.set(0.31, 0.37, 0.31);
    driver.mesh.position.set(-0.45, 0.88, 0.1);
  } else if (car.vehicleType === 'sedan') {
    // Sedan: vehicle Y scale 1.0
    driver.mesh.scale.set(0.31, 0.34, 0.31);
    driver.mesh.position.set(-0.45, 0.72, 0.1);
  } else {
    // Convertible: vehicle Y scale 0.85
    driver.mesh.scale.set(0.31, 0.40, 0.31);
    driver.mesh.position.set(-0.45, 0.88, 0.1);
  }
  car.mesh.add(driver.mesh);
  car.driver = driver;
}

// ── createDetailedCar (Sedan) ─────────────────────────────────────────
// Replaces createVehicle / createTrafficCar / createPoliceCar
// options: { isPolice, castShadow }
export function createDetailedCar(x, z, rotation, color, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;

  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.6 });

  // ── Extruded body profile (side silhouette) ────────────────────────
  // Points are [z, y] where z is front-to-back (positive = front), y is up.
  // Bottom edge traces AROUND wheel arches to create proper openings.
  // Wheel specs: center Y=0.38, radius=0.38, top=0.76, at Z=±1.5
  const sedanProfile = [
    // ── FRONT FACE (bottom to top) ──
    [2.25, 0.30],   // front bumper bottom
    [2.25, 0.72],   // front bumper top
    // ── UPPER BODY (front to rear) ──
    [2.15, 0.82],   // grille top
    [2.00, 0.95],   // hood leading edge
    [0.85, 1.05],   // hood surface
    [0.65, 1.28],   // windshield base (A-pillar)
    [0.10, 1.62],   // windshield top
    [-0.80, 1.65],  // roof
    [-1.25, 1.42],  // rear window top (C-pillar)
    [-1.60, 1.18],  // trunk lid
    [-2.00, 1.06],  // trunk rear
    [-2.25, 0.78],  // rear upper corner
    // ── REAR FACE (top to bottom) ──
    [-2.25, 0.30],  // rear bumper bottom
    // ── BOTTOM EDGE with wheel arch cutouts (rear to front) ──
    // Rear wheel arch (center Z=-1.5)
    [-2.00, 0.30],
    [-1.90, 0.50],
    [-1.75, 0.72],
    [-1.60, 0.82],
    [-1.50, 0.85],  // rear arch peak
    [-1.40, 0.82],
    [-1.25, 0.72],
    [-1.10, 0.50],
    [-1.00, 0.30],  // back to sill
    // Sill between wheel arches
    [1.00, 0.30],
    // Front wheel arch (center Z=1.5)
    [1.10, 0.50],
    [1.25, 0.72],
    [1.40, 0.82],
    [1.50, 0.85],   // front arch peak
    [1.60, 0.82],
    [1.75, 0.72],
    [1.90, 0.50],
    [2.00, 0.30],   // back to sill at front
    // Auto-closes to first point [2.25, 0.30]
  ];

  // Large window cutout holes — see-through cabin from left to right
  const sedanHoles = [
    // Front side window (A-pillar to B-pillar)
    [[0.50, 1.12], [0.18, 1.55], [-0.18, 1.58], [-0.18, 1.12]],
    // Rear side window (B-pillar to C-pillar)
    [[-0.32, 1.12], [-0.32, 1.55], [-1.00, 1.32], [-1.00, 1.12]],
  ];

  const bodyMesh = createBodyProfile(sedanProfile, 2.2, bodyMat, sedanHoles);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

  // ── Interior (visible through window cutouts) ─────────────────────
  // Cabin floor
  const cabinFloor = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.06, 1.7), interiorMat);
  cabinFloor.position.set(0, 0.42, -0.15);
  group.add(cabinFloor);
  // Dashboard
  const dashboard = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.30, 0.35), dashMat);
  dashboard.position.set(0, 0.92, 0.45);
  group.add(dashboard);
  // Steering wheel
  const steeringWheel = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 6, 12), interiorMat);
  steeringWheel.rotation.x = -0.4;
  steeringWheel.position.set(-0.4, 1.08, 0.25);
  group.add(steeringWheel);
  // Front seats
  const frontSeatGeo = new THREE.BoxGeometry(0.45, 0.10, 0.45);
  const seatBackGeo = new THREE.BoxGeometry(0.45, 0.40, 0.08);
  const seatL = new THREE.Mesh(frontSeatGeo, seatMat);
  seatL.position.set(-0.45, 0.52, -0.1);
  group.add(seatL);
  const seatBackL = new THREE.Mesh(seatBackGeo, seatMat);
  seatBackL.position.set(-0.45, 0.78, -0.32);
  seatBackL.rotation.x = -0.12;
  group.add(seatBackL);
  const seatR = new THREE.Mesh(frontSeatGeo, seatMat);
  seatR.position.set(0.45, 0.52, -0.1);
  group.add(seatR);
  const seatBackR = new THREE.Mesh(seatBackGeo, seatMat);
  seatBackR.position.set(0.45, 0.78, -0.32);
  seatBackR.rotation.x = -0.12;
  group.add(seatBackR);
  // Rear bench seat
  const rearSeat = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.10, 0.38), seatMat);
  rearSeat.position.set(0, 0.48, -0.70);
  group.add(rearSeat);
  const rearBack = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.35, 0.08), seatMat);
  rearBack.position.set(0, 0.70, -0.90);
  rearBack.rotation.x = -0.15;
  group.add(rearBack);

  // ── Front grille slats ────────────────────────────────────────────
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.035, 0.10), grilleMat);
    slat.position.set(0, 0.50 + i * 0.05, 2.26);
    group.add(slat);
  }

  // ── Door seam lines ────────────────────────────────────────────
  const seamMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  // Front door vertical seam (at B-pillar)
  const fDoorSeamL = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.72, 0.02), seamMat);
  fDoorSeamL.position.set(-1.11, 0.82, -0.25);
  group.add(fDoorSeamL);
  const fDoorSeamR = fDoorSeamL.clone(); fDoorSeamR.position.x = 1.11;
  group.add(fDoorSeamR);
  // Rear door vertical seam
  const rDoorSeamL = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.60, 0.02), seamMat);
  rDoorSeamL.position.set(-1.11, 0.78, -0.85);
  group.add(rDoorSeamL);
  const rDoorSeamR = rDoorSeamL.clone(); rDoorSeamR.position.x = 1.11;
  group.add(rDoorSeamR);

  // Front bumper
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.20, 0.16), chromeMat);
  fBumper.position.set(0, 0.40, 2.30);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.20, 0.16), chromeMat);
  rBumper.position.set(0, 0.40, -2.30);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Door handles
  const handleGeo = new THREE.BoxGeometry(0.05, 0.07, 0.22);
  const lHandle = new THREE.Mesh(handleGeo, chromeMat);
  lHandle.position.set(-1.14, 0.85, -0.10);
  group.add(lHandle);
  const rHandle = new THREE.Mesh(handleGeo, chromeMat);
  rHandle.position.set(1.14, 0.85, -0.10);
  group.add(rHandle);

  // Driver door panel (animates open during carjacking)
  const leftDoor = addDriverDoor(group, -1.1, 0.42, 0.45, 0.72, 1.3, bodyMat);

  // Windshield — aligned to profile: base (0.65,1.28) → top (0.10,1.62)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.65, 0.06), glassMat);
  windshield.position.set(0, 1.45, 0.375);
  windshield.rotation.x = -1.02;
  group.add(windshield);

  // Rear window — aligned to profile: top (-0.80,1.65) → bottom (-1.25,1.42)
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.52, 0.06), glassMat);
  rearWin.position.set(0, 1.535, -1.025);
  rearWin.rotation.x = 1.10;
  group.add(rearWin);

  // Side windows — thin glass in the window openings (visible through cutouts)
  // Front side windows
  const fSideWinGeo = new THREE.BoxGeometry(0.04, 0.40, 0.65);
  const fWinL = new THREE.Mesh(fSideWinGeo, glassMat);
  fWinL.position.set(-1.1, 1.35, 0.16);
  group.add(fWinL);
  const fWinR = new THREE.Mesh(fSideWinGeo, glassMat);
  fWinR.position.set(1.1, 1.35, 0.16);
  group.add(fWinR);
  // Rear side windows
  const rSideWinGeo = new THREE.BoxGeometry(0.04, 0.28, 0.60);
  const rWinL = new THREE.Mesh(rSideWinGeo, glassMat);
  rWinL.position.set(-1.1, 1.28, -0.66);
  group.add(rWinL);
  const rWinR = new THREE.Mesh(rSideWinGeo, glassMat);
  rWinR.position.set(1.1, 1.28, -0.66);
  group.add(rWinR);

  // ── Roof details ──────────────────────────────────────────────────
  const rackGeo = new THREE.BoxGeometry(1.8, 0.05, 0.08);
  const rack1 = new THREE.Mesh(rackGeo, chromeMat);
  rack1.position.set(0, 1.68, -0.10);
  group.add(rack1);
  const rack2 = rack1.clone();
  rack2.position.set(0, 1.68, -0.60);
  group.add(rack2);

  // Antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 5), chromeMat);
  antenna.position.set(-0.7, 1.95, -0.50);
  antenna.name = 'antenna';
  group.add(antenna);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.18, 0.10, 0.12);
  const lMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  lMirror.position.set(-1.2, 1.12, 0.60);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  rMirror.position.set(1.2, 1.12, 0.60);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Dual exhaust
  const exhaustGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.22, 6);
  const ex1 = new THREE.Mesh(exhaustGeo, chromeMat);
  ex1.rotation.x = Math.PI / 2;
  ex1.position.set(-0.45, 0.24, -2.40);
  group.add(ex1);
  const ex2 = ex1.clone();
  ex2.position.x = 0.45;
  group.add(ex2);

  // ── Lights ────────────────────────────────────────────────────────
  // Headlights (rectangular)
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.48, 0.16, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.68, 0.62, 2.26);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.68;
  group.add(hl2);

  // Taillights (rectangular red)
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.48, 0.14, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.68, 0.62, -2.26);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.68;
  group.add(tl2);

  // ── Wheels ────────────────────────────────────────────────────────
  const wheels = [];
  const wheelPositions = [
    [-1.15, 0.38, 1.5], [1.15, 0.38, 1.5],
    [-1.15, 0.38, -1.5], [1.15, 0.38, -1.5]
  ];
  const invS = 1 / 1.35; // counteract non-uniform XZ scale for circular wheels
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    wGroup.scale.set(invS, 1.0, invS);
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.28, 10), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  // ── Police extras ─────────────────────────────────────────────────
  let redLight = null, blueLight = null, redMat = null, blueMat = null;
  if (options.isPolice) {
    // Light bar base
    const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 0.45), chromeMat);
    barBase.position.set(0, 1.72, -0.25);
    group.add(barBase);

    redMat = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 2.0 });
    blueMat = new THREE.MeshStandardMaterial({ color: 0x0000ff, emissive: 0x0000ff, emissiveIntensity: 2.0 });
    redLight = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.35), redMat);
    redLight.position.set(-0.45, 1.82, -0.25);
    group.add(redLight);
    blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.35), blueMat);
    blueLight.position.set(0.45, 1.82, -0.25);
    group.add(blueLight);
  }

  group.scale.set(1.35, 1.0, 1.35);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.65, halfD: 3.2,
    redLight, blueLight, redMat, blueMat,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'sedan',
    // Per-vehicle physics
    maxSpeed: 45, accel: 7, brake: 20, friction: 5, turnRate: 2.5, grip: 1.0,
    mass: 1.0,
    // Damage system
    health: 100,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor,
    driver: null,
  };
}

// ── Sports Car ──────────────────────────────────────────────────────────
export function createSportsCar(x, z, rotation, color = 0xFF0000, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.15, metalness: 0.8 });
  const carbonMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.4, metalness: 0.3 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.5 });

  // ── Ultra-aggressive extruded profile with cabin cutouts ─────────
  const sportsProfile = [
    [2.4, 0.15],   // front splitter
    [2.4, 0.35],   // front lip
    [2.2, 0.45],   // nose
    [1.7, 0.45],   // front wheel arch start
    [1.5, 0.3],    // front wheel arch dip
    [1.3, 0.45],   // front wheel arch end
    [1.1, 0.55],   // hood rise
    [0.5, 0.7],    // windshield base (very low)
    [0.0, 1.1],    // windshield top (~55deg rake)
    [-0.5, 1.15],  // short roof
    [-0.8, 1.0],   // rear window top
    [-1.2, 0.75],  // near-flat rear deck
    [-2.0, 0.65],  // tail
    [-2.4, 0.55],  // diffuser top
    [-2.4, 0.45],  // diffuser
    [-1.7, 0.45],  // rear wheel arch start
    [-1.5, 0.3],   // rear wheel arch dip
    [-1.3, 0.45],  // rear wheel arch end
    [-1.3, 0.15],  // lower body
    [-2.4, 0.15],  // diffuser bottom
  ];
  // Window cutout — single opening (sports cars have one side window)
  const sportsHoles = [
    [[0.35, 0.78], [0.05, 1.06], [-0.45, 1.10], [-0.65, 0.92], [-0.65, 0.78]],
  ];
  const bodyMesh = createBodyProfile(sportsProfile, 2.8, bodyMat, sportsHoles);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

  // Wide fender flares (left & right)
  const fenderGeo = new THREE.BoxGeometry(0.2, 0.45, 3.6);
  const fenderL = new THREE.Mesh(fenderGeo, bodyMat);
  fenderL.position.set(-1.5, 0.42, 0.2);
  group.add(fenderL);
  const fenderR = fenderL.clone();
  fenderR.position.x = 1.5;
  group.add(fenderR);

  // Racing stripes (two white lines down the center)
  const stripeGeo = new THREE.BoxGeometry(0.15, 0.02, 4.6);
  const stripe1 = new THREE.Mesh(stripeGeo, stripeMat);
  stripe1.position.set(-0.2, 0.58, 0);
  group.add(stripe1);
  const stripe2 = new THREE.Mesh(stripeGeo, stripeMat);
  stripe2.position.set(0.2, 0.58, 0);
  group.add(stripe2);

  // Hood scoop
  const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.15, 0.5), carbonMat);
  scoop.position.set(0, 0.8, 1.5);
  group.add(scoop);

  // Aggressive front splitter (carbon fiber look)
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.15, 0.35), carbonMat);
  fBumper.position.set(0, 0.22, 2.5);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear diffuser
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.15, 0.35), carbonMat);
  rBumper.position.set(0, 0.22, -2.5);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Side air intakes (triangular look via boxes)
  const intakeGeo = new THREE.BoxGeometry(0.08, 0.25, 0.8);
  const intakeL = new THREE.Mesh(intakeGeo, carbonMat);
  intakeL.position.set(-1.42, 0.45, -0.6);
  group.add(intakeL);
  const intakeR = intakeL.clone();
  intakeR.position.x = 1.42;
  group.add(intakeR);

  // ── Cabin interior (visible through window cutouts) ──────────────
  // Cabin floor
  const cabinFloor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 1.2), interiorMat);
  cabinFloor.position.set(0, 0.38, -0.2);
  group.add(cabinFloor);
  // Dashboard
  const sDash = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.25, 0.35), dashMat);
  sDash.position.set(0, 0.65, 0.3);
  group.add(sDash);
  // Steering wheel
  const sWheel = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.02, 6, 12), interiorMat);
  sWheel.rotation.x = -0.5;
  sWheel.position.set(-0.5, 0.82, 0.1);
  group.add(sWheel);
  // Racing seats (2)
  const raceSeatGeo = new THREE.BoxGeometry(0.4, 0.1, 0.4);
  const raceBackGeo = new THREE.BoxGeometry(0.4, 0.35, 0.08);
  const rsL = new THREE.Mesh(raceSeatGeo, seatMat);
  rsL.position.set(-0.5, 0.48, -0.15);
  group.add(rsL);
  const rsbL = new THREE.Mesh(raceBackGeo, seatMat);
  rsbL.position.set(-0.5, 0.72, -0.38);
  rsbL.rotation.x = -0.1;
  group.add(rsbL);
  const rsR = new THREE.Mesh(raceSeatGeo, seatMat);
  rsR.position.set(0.5, 0.48, -0.15);
  group.add(rsR);
  const rsbR = new THREE.Mesh(raceBackGeo, seatMat);
  rsbR.position.set(0.5, 0.72, -0.38);
  rsbR.rotation.x = -0.1;
  group.add(rsbR);

  // Heavily raked windshield — aligned to profile: base (0.5,0.7) → top (0.0,1.1)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.64, 0.08), glassMat);
  windshield.position.set(0, 1.0, 0.25);
  windshield.rotation.x = -0.85;
  group.add(windshield);

  // Rear window — aligned to profile: top (-0.8,1.0) → bottom (-1.2,0.75)
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.47, 0.08), glassMat);
  rearWin.position.set(0, 0.875, -1.0);
  rearWin.rotation.x = 1.01;
  group.add(rearWin);

  // Side windows — thin glass in the cutout openings
  const sSideWinGeo = new THREE.BoxGeometry(0.04, 0.22, 0.8);
  const sWinL = new THREE.Mesh(sSideWinGeo, glassMat);
  sWinL.position.set(-1.4, 0.92, -0.2);
  group.add(sWinL);
  const sWinR = new THREE.Mesh(sSideWinGeo, glassMat);
  sWinR.position.set(1.4, 0.92, -0.2);
  group.add(sWinR);

  // ── BIG rear spoiler — the most recognizable feature ────────────
  const spoilerWing = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.08, 0.5), carbonMat);
  spoilerWing.position.set(0, 1.35, -2.1);
  group.add(spoilerWing);
  // Spoiler endplates
  const endplateGeo = new THREE.BoxGeometry(0.06, 0.35, 0.5);
  const endplateL = new THREE.Mesh(endplateGeo, carbonMat);
  endplateL.position.set(-1.35, 1.2, -2.1);
  group.add(endplateL);
  const endplateR = endplateL.clone();
  endplateR.position.x = 1.35;
  group.add(endplateR);
  // Spoiler posts
  const postGeo = new THREE.BoxGeometry(0.1, 0.5, 0.1);
  const postL = new THREE.Mesh(postGeo, carbonMat);
  postL.position.set(-0.7, 1.1, -2.1);
  group.add(postL);
  const postR = postL.clone();
  postR.position.x = 0.7;
  group.add(postR);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.18, 0.1, 0.12);
  const lMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  lMirror.position.set(-1.5, 0.8, 0.3);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  rMirror.position.set(1.5, 0.8, 0.3);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Driver door panel
  const leftDoor = addDriverDoor(group, -1.45, 0.18, 0.42, 0.78, 1.4, bodyMat);

  // No antenna on sports car — stubby nub
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 5), carbonMat);
  antenna.position.set(-0.6, 1.15, -0.8);
  antenna.name = 'antenna';
  group.add(antenna);

  // ── Quad exhaust — 4 large pipes ────────────────────────────────
  const exhaustGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.3, 8);
  for (const ex of [[-0.7, 0.25, -2.6], [-0.35, 0.25, -2.6], [0.35, 0.25, -2.6], [0.7, 0.25, -2.6]]) {
    const pipe = new THREE.Mesh(exhaustGeo, chromeMat);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(ex[0], ex[1], ex[2]);
    group.add(pipe);
  }

  // ── Aggressive headlights — sharp, narrow ──────────────────────
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.5 });
  const hlGeo = new THREE.BoxGeometry(0.6, 0.1, 0.1);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.85, 0.5, 2.45);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.85;
  group.add(hl2);

  // DRL strip under headlights
  const drlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.8 });
  const drlGeo = new THREE.BoxGeometry(0.5, 0.04, 0.06);
  const drl1 = new THREE.Mesh(drlGeo, drlMat);
  drl1.position.set(-0.85, 0.42, 2.48);
  group.add(drl1);
  const drl2 = drl1.clone();
  drl2.position.x = 0.85;
  group.add(drl2);

  // Taillights — wide LED bar
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.5 });
  const tlBar = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.08, 0.08), tlMat);
  tlBar.position.set(0, 0.5, -2.45);
  group.add(tlBar);

  // ── Low-profile wide wheels ─────────────────────────────────────
  const wheels = [];
  const wheelPositions = [
    [-1.4, 0.3, 1.5], [1.4, 0.3, 1.5],
    [-1.4, 0.3, -1.5], [1.4, 0.3, -1.5]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.38, 12), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.4, 10), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  group.scale.set(1.5, 1.15, 1.5);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 2.3, halfD: 3.8,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'sports',
    // Sports car physics — low grip for drifting
    maxSpeed: 65, accel: 13, brake: 18, friction: 3, turnRate: 3.0, grip: 0.4,
    mass: 0.9,
    // Damage system
    health: 100,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor,
    driver: null,
  };
}

// ── Motorcycle ──────────────────────────────────────────────────────────
export function createMotorcycle(x, z, rotation, color = 0x222222, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.7 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.4, metalness: 0.8 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const redMat = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 0.5 });

  // Main frame / body — narrow elongated shape
  const frameBody = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 2.4), bodyMat);
  frameBody.position.set(0, 0.7, 0);
  frameBody.castShadow = cs;
  group.add(frameBody);

  // Fuel tank — rounded top
  const tank = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.8), bodyMat);
  tank.position.set(0, 0.95, 0.3);
  group.add(tank);
  // Tank top curve
  const tankTop = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.8, 6), bodyMat);
  tankTop.rotation.x = Math.PI / 2;
  tankTop.position.set(0, 1.05, 0.3);
  group.add(tankTop);

  // Seat — flat pad behind tank
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.9), seatMat);
  seat.position.set(0, 0.95, -0.5);
  group.add(seat);

  // Front fork — two thin cylinders angled forward at realistic ~23deg rake
  const forkGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.1, 6);
  const forkL = new THREE.Mesh(forkGeo, chromeMat);
  forkL.rotation.z = 0.15;
  forkL.rotation.x = -0.4;
  forkL.position.set(-0.15, 0.65, 1.0);
  group.add(forkL);
  const forkR = forkL.clone();
  forkR.position.x = 0.15;
  forkR.rotation.z = -0.15;
  group.add(forkR);

  // Handlebars — repositioned to match fork angle
  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 6), chromeMat);
  handlebar.rotation.z = Math.PI / 2;
  handlebar.position.set(0, 1.1, 0.85);
  group.add(handlebar);
  // Handlebar grips
  const gripGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.15, 6);
  const gripL = new THREE.Mesh(gripGeo, rubberMat);
  gripL.rotation.z = Math.PI / 2;
  gripL.position.set(-0.45, 1.15, 0.95);
  group.add(gripL);
  const gripR = gripL.clone();
  gripR.position.x = 0.45;
  group.add(gripR);

  // Headlight
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const headlight = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), hlMat);
  headlight.position.set(0, 0.85, 1.35);
  group.add(headlight);

  // Taillight
  const taillight = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.06), redMat);
  taillight.position.set(0, 0.75, -1.25);
  group.add(taillight);

  // Exhaust pipe — one side
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 1.2, 6), chromeMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0.3, 0.45, -0.3);
  group.add(exhaust);
  const exhaustTip = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.15, 6), chromeMat);
  exhaustTip.rotation.x = Math.PI / 2;
  exhaustTip.position.set(0.3, 0.45, -0.95);
  group.add(exhaustTip);

  // Front fender — curved cover over front wheel
  const frontFender = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.04, 0.6), bodyMat);
  frontFender.position.set(0, 0.72, 1.2);
  frontFender.rotation.x = 0.15;
  group.add(frontFender);

  // Rear fender
  const rearFender = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.06, 0.6), bodyMat);
  rearFender.position.set(0, 0.55, -0.9);
  group.add(rearFender);

  // Footpegs — small cylinders at frame sides
  const pegGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.2, 6);
  const pegL = new THREE.Mesh(pegGeo, chromeMat);
  pegL.rotation.x = Math.PI / 2;
  pegL.position.set(-0.35, 0.42, -0.1);
  group.add(pegL);
  const pegR = pegL.clone();
  pegR.position.x = 0.35;
  group.add(pegR);

  // Engine block (visible between frame)
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.3, 0.5), frameMat);
  engine.position.set(0, 0.48, 0.1);
  group.add(engine);
  // Cylinder fins
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.02, 0.12), frameMat);
    fin.position.set(0, 0.38 + i * 0.1, 0.1);
    group.add(fin);
  }

  // Chain drive visual — between engine and rear wheel
  const chain = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.9), frameMat);
  chain.position.set(0.15, 0.35, -0.45);
  group.add(chain);

  // ── Wheels — two inline ─────────────────────────────────────────
  const wheels = [];
  // Front wheel
  const fwGroup = new THREE.Group();
  const fwRubber = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.2, 12), rubberMat);
  fwRubber.rotation.z = Math.PI / 2;
  fwGroup.add(fwRubber);
  const fwRim = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.22, 8), rimMat);
  fwRim.rotation.z = Math.PI / 2;
  fwGroup.add(fwRim);
  fwGroup.position.set(0, 0.4, 1.2);
  group.add(fwGroup);
  wheels.push(fwGroup);

  // Rear wheel
  const rwGroup = new THREE.Group();
  const rwRubber = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.25, 12), rubberMat);
  rwRubber.rotation.z = Math.PI / 2;
  rwGroup.add(rwRubber);
  const rwRim = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.27, 8), rimMat);
  rwRim.rotation.z = Math.PI / 2;
  rwGroup.add(rwRim);
  rwGroup.position.set(0, 0.4, -1.0);
  group.add(rwGroup);
  wheels.push(rwGroup);

  // Dummy detachable parts (motorcycle has fewer)
  const fBumper = headlight;  // headlight pops off
  const rBumper = taillight;
  const lMirror = gripL;
  const rMirror = gripR;
  const antennaRef = exhaust;

  group.scale.set(1.3, 1.2, 1.3);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 0.7, halfD: 1.9,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'motorcycle',
    // Motorcycle physics — very fast, nimble, unstable
    maxSpeed: 75, accel: 20, brake: 22, friction: 4, turnRate: 4.0, grip: 0.7,
    mass: 0.4,
    // Damage system — fragile
    health: 50,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna: antennaRef },
    leftDoor: null,
    driver: null,
  };
}

// ── Pickup Truck ───────────────────────────────────────────────────────
export function createPickupTruck(x, z, rotation, color = 0x5C4033, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.4 });
  const bedMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.8 });

  // ── Extruded cab profile with window cutouts and wheel arches ────
  const cabProfile = [
    [2.3, 0.35],   // front bumper bottom
    [2.3, 0.7],    // front bumper top
    [2.1, 0.85],   // grille top
    [1.7, 0.7],    // front wheel arch start
    [1.4, 0.5],    // front wheel arch dip
    [1.1, 0.7],    // front wheel arch end
    [0.9, 1.25],   // hood
    [0.7, 1.8],    // windshield base
    [0.2, 2.3],    // windshield top
    [-0.8, 2.3],   // roof
    [-1.1, 2.0],   // rear window top
    [-1.4, 1.5],   // rear window bottom
    [-1.4, 0.35],  // cab bottom
    [2.3, 0.35],   // close
  ];
  // Window cutout for pickup cab side
  const pickupHoles = [
    [[0.55, 1.83], [0.25, 2.25], [-0.75, 2.25], [-0.75, 1.83]],
  ];
  const cabMesh = createBodyProfile(cabProfile, 2.4, bodyMat, pickupHoles);
  cabMesh.castShadow = cs;
  group.add(cabMesh);

  // ── Pickup cab interior ─────────────────────────────────────────
  const pCabFloor = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.06, 1.5), interiorMat);
  pCabFloor.position.set(0, 0.65, -0.2);
  group.add(pCabFloor);
  const pDash = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.35, 0.4), dashMat);
  pDash.position.set(0, 1.45, 0.5);
  group.add(pDash);
  const pSeatL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.5), seatMat);
  pSeatL.position.set(-0.5, 0.85, -0.1);
  group.add(pSeatL);
  const pSeatR = pSeatL.clone();
  pSeatR.position.x = 0.5;
  group.add(pSeatR);
  const pBackL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.1), seatMat);
  pBackL.position.set(-0.5, 1.18, -0.4);
  pBackL.rotation.x = -0.12;
  group.add(pBackL);
  const pBackR = pBackL.clone();
  pBackR.position.x = 0.5;
  group.add(pBackR);

  // ── Open truck bed ─────────────────────────────────────────────
  // Bed floor
  const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 2.0), bedMat);
  bedFloor.position.set(0, 0.55, -2.4);
  group.add(bedFloor);
  // Bed sides
  const bedSideGeo = new THREE.BoxGeometry(0.1, 0.7, 2.0);
  const bedSideL = new THREE.Mesh(bedSideGeo, bodyMat);
  bedSideL.position.set(-1.15, 0.9, -2.4);
  group.add(bedSideL);
  const bedSideR = bedSideL.clone();
  bedSideR.position.x = 1.15;
  group.add(bedSideR);
  // Bed rear wall
  const bedRear = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.7, 0.1), bodyMat);
  bedRear.position.set(0, 0.9, -3.4);
  group.add(bedRear);
  // Bed front wall (cab back)
  const bedFront = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.7, 0.1), bodyMat);
  bedFront.position.set(0, 0.9, -1.4);
  group.add(bedFront);
  // Tailgate
  const tailgate = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.65, 0.08), chromeMat);
  tailgate.position.set(0, 0.88, -3.45);
  group.add(tailgate);

  // Front bumper (heavy chrome)
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.35, 0.25), chromeMat);
  fBumper.position.set(0, 0.5, 2.4);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.3, 0.2), chromeMat);
  rBumper.position.set(0, 0.45, -3.55);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Windshield — aligned to profile: base (0.7,1.8) → top (0.2,2.3)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.71, 0.08), glassMat);
  windshield.position.set(0, 2.05, 0.45);
  windshield.rotation.x = -0.79;
  group.add(windshield);

  // Rear window — aligned to profile: top (-1.1,2.0) → bottom (-1.4,1.5)
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.58, 0.08), glassMat);
  rearWin.position.set(0, 1.75, -1.25);
  rearWin.rotation.x = 0.54;
  group.add(rearWin);

  // Side windows — thin glass in cutout openings
  const pSideWinGeo = new THREE.BoxGeometry(0.04, 0.4, 1.2);
  const pWinL = new THREE.Mesh(pSideWinGeo, glassMat);
  pWinL.position.set(-1.2, 2.02, -0.1);
  group.add(pWinL);
  const pWinR = new THREE.Mesh(pSideWinGeo, glassMat);
  pWinR.position.set(1.2, 2.02, -0.1);
  group.add(pWinR);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.2, 0.12, 0.14);
  const lMirror = new THREE.Mesh(mirrorGeo, chromeMat);
  lMirror.position.set(-1.4, 1.7, 0.6);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, chromeMat);
  rMirror.position.set(1.4, 1.7, 0.6);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.8, 5), chromeMat);
  antenna.position.set(-0.8, 2.7, -0.6);
  antenna.name = 'antenna';
  group.add(antenna);

  // Headlights (big rectangular)
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.55, 0.3, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.7, 0.85, 2.35);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.7;
  group.add(hl2);

  // Taillights
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.45, 0.25, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.7, 0.7, -3.5);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.7;
  group.add(tl2);

  // Exhaust
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.3, 6), chromeMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0.6, 0.35, -3.65);
  group.add(exhaust);

  // ── Thick wheels with higher ground clearance ───────────────────
  const wheels = [];
  const wheelPositions = [
    [-1.25, 0.45, 1.4], [1.25, 0.45, 1.4],
    [-1.25, 0.45, -2.6], [1.25, 0.45, -2.6]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.32, 10), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.34, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  // Driver door panel
  const leftDoor = addDriverDoor(group, -1.2, 0.45, 0.65, 1.0, 1.3, bodyMat);

  group.scale.set(1.35, 0.95, 1.35);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.8, halfD: 3.9,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'pickup',
    // Pickup physics — heavy, strong
    maxSpeed: 32, accel: 5, brake: 18, friction: 6, turnRate: 2.0, grip: 0.9,
    mass: 1.6,
    // Damage system — tough
    health: 150,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor,
    driver: null,
  };
}

// ── Van / Delivery Truck ──────────────────────────────────────────────
export function createVan(x, z, rotation, color = 0xEEEEEE, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.3 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x666666, roughness: 0.6 });

  // ── Extruded van profile with cab window cutout ──────────────────
  const vanProfile = [
    [2.6, 0.3],    // front bumper bottom
    [2.6, 0.65],   // front bumper top
    [2.4, 1.4],    // sloped front base
    [2.2, 2.3],    // windshield top / roof front
    [-2.8, 2.3],   // roof rear
    [-2.8, 0.3],   // rear bottom
  ];
  // Cab side window cutout (front only — cargo area is windowless)
  const vanHoles = [
    [[2.0, 1.55], [1.8, 2.22], [0.6, 2.22], [0.6, 1.55]],
  ];
  const bodyMesh = createBodyProfile(vanProfile, 2.6, bodyMat, vanHoles);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

  // ── Van cab interior ─────────────────────────────────────────────
  const vanFloor = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.06, 1.6), interiorMat);
  vanFloor.position.set(0, 0.6, 1.4);
  group.add(vanFloor);
  const vanDash = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.4, 0.4), dashMat);
  vanDash.position.set(0, 1.4, 2.3);
  group.add(vanDash);
  const vanSeatL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.5), seatMat);
  vanSeatL.position.set(-0.5, 0.82, 1.3);
  group.add(vanSeatL);
  const vanSeatR = vanSeatL.clone(); vanSeatR.position.x = 0.5;
  group.add(vanSeatR);
  const vanBackL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.1), seatMat);
  vanBackL.position.set(-0.5, 1.15, 1.0);
  vanBackL.rotation.x = -0.12;
  group.add(vanBackL);
  const vanBackR = vanBackL.clone(); vanBackR.position.x = 0.5;
  group.add(vanBackR);

  // Front bumper
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.4, 0.2), chromeMat);
  fBumper.position.set(0, 0.55, 2.65);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.35, 0.2), chromeMat);
  rBumper.position.set(0, 0.5, -2.85);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Large windshield — raked to connect front face to roof
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 0.08), glassMat);
  windshield.position.set(0, 1.75, 2.55);
  windshield.rotation.x = -0.3;
  group.add(windshield);

  // Rear window
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.8, 0.08), glassMat);
  rearWin.position.set(0, 1.7, -2.82);
  group.add(rearWin);

  // Rear doors (two vertical lines showing split)
  const doorLine = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.8, 0.08), trimMat);
  doorLine.position.set(0, 1.3, -2.78);
  group.add(doorLine);
  // Door handles
  const dh1 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.08), chromeMat);
  dh1.position.set(-0.4, 1.3, -2.82);
  group.add(dh1);
  const dh2 = dh1.clone();
  dh2.position.x = 0.4;
  group.add(dh2);

  // Sliding door track (left side)
  const track = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 2.5), chromeMat);
  track.position.set(-1.32, 1.5, -0.3);
  group.add(track);
  // Sliding door handle
  const slideHandle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.3, 0.06), chromeMat);
  slideHandle.position.set(-1.34, 1.3, 0.5);
  group.add(slideHandle);

  // Side windows — thin glass in cab cutout openings
  const vSideWinGeo = new THREE.BoxGeometry(0.04, 0.6, 1.2);
  const vWinL = new THREE.Mesh(vSideWinGeo, glassMat);
  vWinL.position.set(-1.3, 1.85, 1.3);
  group.add(vWinL);
  const vWinR = new THREE.Mesh(vSideWinGeo, glassMat);
  vWinR.position.set(1.3, 1.85, 1.3);
  group.add(vWinR);

  // Company logo stripe (colored band around body)
  const accentColor = [0x2266CC, 0xCC2222, 0x22AA44, 0xFF8800][Math.floor(Math.random() * 4)];
  const stripeMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.4 });
  const stripeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.25, 4.8), stripeMat);
  stripeL.position.set(-1.33, 1.0, -0.2);
  group.add(stripeL);
  const stripeR = stripeL.clone();
  stripeR.position.x = 1.33;
  group.add(stripeR);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.2, 0.15, 0.15);
  const lMirror = new THREE.Mesh(mirrorGeo, chromeMat);
  lMirror.position.set(-1.5, 2.0, 2.3);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, chromeMat);
  rMirror.position.set(1.5, 2.0, 2.3);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 5), chromeMat);
  antenna.position.set(-0.8, 2.9, 0);
  antenna.name = 'antenna';
  group.add(antenna);

  // Headlights
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.5, 0.35, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.75, 0.95, 2.7);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.75;
  group.add(hl2);

  // Taillights
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.4, 0.3, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.8, 0.8, -2.82);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.8;
  group.add(tl2);

  // Exhaust
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 6), chromeMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0.7, 0.35, -2.95);
  group.add(exhaust);

  // Wheels
  const wheels = [];
  const wheelPositions = [
    [-1.3, 0.42, 1.6], [1.3, 0.42, 1.6],
    [-1.3, 0.42, -2.0], [1.3, 0.42, -2.0]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.32, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  // Driver door panel (front-left of van cab)
  const leftDoor = addDriverDoor(group, -1.3, 0.35, 1.45, 1.5, 1.5, bodyMat);

  group.scale.set(1.35, 0.9, 1.35);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.95, halfD: 4.0,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'van',
    // Van physics — boxy, wide
    maxSpeed: 28, accel: 4, brake: 15, friction: 6, turnRate: 1.8, grip: 0.85,
    mass: 1.5,
    // Damage system
    health: 120,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor,
    driver: null,
  };
}

// ── Convertible ────────────────────────────────────────────────────────
export function createConvertible(x, z, rotation, color = 0x00CCCC, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.6 });
  const interiorMat = new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.8 }); // leather
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.7 });

  // ── Extruded body — no roof section ──────────────────────────────
  const convProfile = [
    [2.2, 0.2],    // front bumper bottom
    [2.2, 0.55],   // front bumper top
    [2.0, 0.65],   // front grille top
    [1.2, 1.0],    // hood rises
    [0.6, 1.2],    // windshield base
    [0.6, 1.2],    // (no tall windshield in profile)
    [-1.8, 1.2],   // side body continues flat
    [-2.0, 1.0],   // rear slopes
    [-2.2, 0.85],  // trunk
    [-2.2, 0.2],   // rear bumper bottom
  ];
  const bodyMesh = createBodyProfile(convProfile, 2.3, bodyMat);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

  // Low windshield frame
  const windshieldFrame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.06, 0.06), chromeMat);
  windshieldFrame.position.set(0, 1.5, 0.65);
  group.add(windshieldFrame);
  // Windshield glass (short)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.4, 0.06), glassMat);
  windshield.position.set(0, 1.35, 0.65);
  windshield.rotation.x = -0.35;
  group.add(windshield);
  // A-pillar posts
  const pillarGeo = new THREE.BoxGeometry(0.06, 0.5, 0.06);
  const pillarL = new THREE.Mesh(pillarGeo, chromeMat);
  pillarL.position.set(-1.0, 1.35, 0.65);
  pillarL.rotation.x = -0.35;
  group.add(pillarL);
  const pillarR = pillarL.clone();
  pillarR.position.x = 1.0;
  group.add(pillarR);

  // ── Visible interior ────────────────────────────────────────────
  // Dashboard
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.3, 0.4), dashMat);
  dash.position.set(0, 1.1, 0.35);
  group.add(dash);
  // Steering wheel
  const steeringCol = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 6), chromeMat);
  steeringCol.rotation.x = -0.4;
  steeringCol.position.set(-0.4, 1.25, 0.2);
  group.add(steeringCol);
  const steeringRim = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 6, 12), chromeMat);
  steeringRim.rotation.x = -0.4;
  steeringRim.position.set(-0.4, 1.35, 0.12);
  group.add(steeringRim);

  // Front seats
  const seatGeo = new THREE.BoxGeometry(0.5, 0.4, 0.5);
  const seatL = new THREE.Mesh(seatGeo, interiorMat);
  seatL.position.set(-0.5, 1.0, -0.2);
  group.add(seatL);
  const seatR = seatL.clone();
  seatR.position.x = 0.5;
  group.add(seatR);
  // Seat backs
  const backGeo = new THREE.BoxGeometry(0.5, 0.5, 0.12);
  const backL = new THREE.Mesh(backGeo, interiorMat);
  backL.position.set(-0.5, 1.3, -0.5);
  backL.rotation.x = -0.15;
  group.add(backL);
  const backR = backL.clone();
  backR.position.x = 0.5;
  group.add(backR);

  // Rear seats (smaller)
  const rSeatGeo = new THREE.BoxGeometry(1.4, 0.3, 0.4);
  const rSeat = new THREE.Mesh(rSeatGeo, interiorMat);
  rSeat.position.set(0, 0.9, -1.0);
  group.add(rSeat);
  const rSeatBack = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.4, 0.1), interiorMat);
  rSeatBack.position.set(0, 1.15, -1.25);
  group.add(rSeatBack);

  // Front bumper
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.3, 0.2), chromeMat);
  fBumper.position.set(0, 0.4, 2.3);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.3, 0.2), chromeMat);
  rBumper.position.set(0, 0.4, -2.3);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.18, 0.1, 0.12);
  const lMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  lMirror.position.set(-1.2, 1.25, 0.6);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  rMirror.position.set(1.2, 1.25, 0.6);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // No antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 5), chromeMat);
  antenna.position.set(-0.7, 1.5, -1.5);
  antenna.name = 'antenna';
  group.add(antenna);

  // Door handles
  const handleGeo = new THREE.BoxGeometry(0.05, 0.08, 0.25);
  const lHandle = new THREE.Mesh(handleGeo, chromeMat);
  lHandle.position.set(-1.17, 0.95, -0.1);
  group.add(lHandle);
  const rHandle = new THREE.Mesh(handleGeo, chromeMat);
  rHandle.position.set(1.17, 0.95, -0.1);
  group.add(rHandle);

  // Headlights
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.5, 0.2, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.65, 0.72, 2.25);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.65;
  group.add(hl2);

  // Taillights
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.45, 0.18, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.65, 0.7, -2.25);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.65;
  group.add(tl2);

  // Dual exhaust
  const exhaustGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.25, 6);
  const ex1 = new THREE.Mesh(exhaustGeo, chromeMat);
  ex1.rotation.x = Math.PI / 2;
  ex1.position.set(-0.5, 0.3, -2.4);
  group.add(ex1);
  const ex2 = ex1.clone();
  ex2.position.x = 0.5;
  group.add(ex2);

  // Wheels
  const wheels = [];
  const wheelPositions = [
    [-1.1, 0.36, 1.3], [1.1, 0.36, 1.3],
    [-1.1, 0.36, -1.3], [1.1, 0.36, -1.3]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.28, 10), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  // Driver door panel
  const leftDoor = addDriverDoor(group, -1.15, 0.25, 0.55, 0.75, 1.5, bodyMat);

  group.scale.set(1.35, 0.85, 1.35);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.65, halfD: 3.1,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'convertible',
    // Convertible physics — medium-fast, decent handling
    maxSpeed: 55, accel: 10, brake: 20, friction: 5, turnRate: 2.8, grip: 0.85,
    mass: 0.85,
    // Damage system — lighter
    health: 80,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor,
    driver: null,
  };
}

// ── SUV ──────────────────────────────────────────────────────────────────
export function createSUV(x, z, rotation, color = 0x222222, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.5 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.7 });

  // ── Extruded body profile — tall and boxy with cabin cutouts ─────
  const suvProfile = [
    [2.3, 0.3],    // front bumper bottom
    [2.3, 0.65],   // front bumper top
    [2.1, 0.8],    // grille top
    [1.6, 0.65],   // front wheel arch start
    [1.35, 0.45],  // front wheel arch dip
    [1.1, 0.65],   // front wheel arch end
    [0.9, 1.2],    // hood
    [0.7, 1.7],    // windshield base
    [0.15, 2.2],   // windshield top
    [-1.2, 2.2],   // roof flat
    [-1.5, 2.0],   // rear window top
    [-1.9, 1.6],   // rear window bottom
    [-2.2, 1.3],   // rear slope
    [-2.3, 0.9],   // rear end
    [-2.3, 0.65],  // rear bumper top
    [-1.7, 0.65],  // rear wheel arch start
    [-1.45, 0.45], // rear wheel arch dip
    [-1.2, 0.65],  // rear wheel arch end
    [-1.2, 0.3],   // lower body
    [-2.3, 0.3],   // rear bumper bottom
  ];
  // SUV window cutouts — front and rear side windows with B-pillar
  const suvHoles = [
    // Front side window (A-pillar to B-pillar)
    [[0.55, 1.73], [0.2, 2.15], [-0.2, 2.15], [-0.2, 1.73]],
    // Rear side window (B-pillar to C-pillar)
    [[-0.35, 1.73], [-0.35, 2.12], [-1.15, 1.95], [-1.15, 1.50]],
  ];
  const bodyMesh = createBodyProfile(suvProfile, 2.5, bodyMat, suvHoles);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

  // ── SUV interior (visible through cutouts) ────────────────────
  const suvFloor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 2.0), interiorMat);
  suvFloor.position.set(0, 0.7, -0.2);
  group.add(suvFloor);
  const suvDash = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.35, 0.4), dashMat);
  suvDash.position.set(0, 1.45, 0.5);
  group.add(suvDash);
  const suvSeatGeo = new THREE.BoxGeometry(0.5, 0.12, 0.5);
  const suvBackGeo = new THREE.BoxGeometry(0.5, 0.5, 0.1);
  const svSL = new THREE.Mesh(suvSeatGeo, seatMat);
  svSL.position.set(-0.5, 0.9, -0.05);
  group.add(svSL);
  const svSR = svSL.clone(); svSR.position.x = 0.5;
  group.add(svSR);
  const svBL = new THREE.Mesh(suvBackGeo, seatMat);
  svBL.position.set(-0.5, 1.22, -0.32);
  svBL.rotation.x = -0.12;
  group.add(svBL);
  const svBR = svBL.clone(); svBR.position.x = 0.5;
  group.add(svBR);
  // Rear bench
  const suvRSeat = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 0.45), seatMat);
  suvRSeat.position.set(0, 0.82, -0.8);
  group.add(suvRSeat);

  // Roof rack — visible rails and cross bars
  const rackRailGeo = new THREE.BoxGeometry(0.06, 0.1, 1.8);
  const rackRailL = new THREE.Mesh(rackRailGeo, chromeMat);
  rackRailL.position.set(-0.9, 2.28, -0.5);
  group.add(rackRailL);
  const rackRailR = rackRailL.clone();
  rackRailR.position.x = 0.9;
  group.add(rackRailR);
  // Cross bars
  for (let i = 0; i < 3; i++) {
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.08), chromeMat);
    crossBar.position.set(0, 2.32, 0.1 - i * 0.7);
    group.add(crossBar);
  }

  // Front grille slats
  for (let i = 0; i < 4; i++) {
    const gSlat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.04, 0.12), grilleMat);
    gSlat.position.set(0, 0.75 + i * 0.09, 2.32);
    group.add(gSlat);
  }

  // Front bumper (rugged with skid plate)
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.35, 0.25), chromeMat);
  fBumper.position.set(0, 0.5, 2.4);
  fBumper.name = 'fBumper';
  group.add(fBumper);
  // Skid plate
  const skidPlate = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.08, 0.4), trimMat);
  skidPlate.position.set(0, 0.32, 2.35);
  group.add(skidPlate);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.3, 0.2), chromeMat);
  rBumper.position.set(0, 0.5, -2.4);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Windshield — aligned to profile: base (0.7,1.7) → top (0.15,2.2)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.74, 0.08), glassMat);
  windshield.position.set(0, 1.95, 0.43);
  windshield.rotation.x = -0.83;
  group.add(windshield);

  // Rear window — aligned to profile: top (-1.5,2.0) → bottom (-1.9,1.6)
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.57, 0.08), glassMat);
  rearWin.position.set(0, 1.8, -1.7);
  rearWin.rotation.x = 0.79;
  group.add(rearWin);

  // Side windows — thin glass in cutout openings (front and rear per side)
  const suvFWinGeo = new THREE.BoxGeometry(0.04, 0.4, 0.7);
  const suvRWinGeo = new THREE.BoxGeometry(0.04, 0.38, 0.7);
  // Front side windows
  const svFWL = new THREE.Mesh(suvFWinGeo, glassMat);
  svFWL.position.set(-1.25, 1.92, 0.18);
  group.add(svFWL);
  const svFWR = svFWL.clone(); svFWR.position.x = 1.25;
  group.add(svFWR);
  // Rear side windows
  const svRWL = new THREE.Mesh(suvRWinGeo, glassMat);
  svRWL.position.set(-1.25, 1.80, -0.75);
  group.add(svRWL);
  const svRWR = svRWL.clone(); svRWR.position.x = 1.25;
  group.add(svRWR);

  // Fender flares (subtle)
  const fenderGeo = new THREE.BoxGeometry(0.12, 0.4, 1.2);
  const fenderFL = new THREE.Mesh(fenderGeo, trimMat);
  fenderFL.position.set(-1.3, 0.55, 1.3);
  group.add(fenderFL);
  const fenderFR = fenderFL.clone();
  fenderFR.position.x = 1.3;
  group.add(fenderFR);
  const fenderRL = new THREE.Mesh(fenderGeo, trimMat);
  fenderRL.position.set(-1.3, 0.55, -1.4);
  group.add(fenderRL);
  const fenderRR = fenderRL.clone();
  fenderRR.position.x = 1.3;
  group.add(fenderRR);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.2, 0.12, 0.14);
  const lMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  lMirror.position.set(-1.4, 1.7, 0.7);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  rMirror.position.set(1.4, 1.7, 0.7);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Antenna (shark fin)
  const antenna = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.2, 4), bodyMat);
  antenna.position.set(0, 2.32, -0.8);
  antenna.name = 'antenna';
  group.add(antenna);

  // Door handles
  const handleGeo = new THREE.BoxGeometry(0.05, 0.08, 0.25);
  for (const xPos of [-1.28, 1.28]) {
    for (const zPos of [0.2, -0.8]) {
      const handle = new THREE.Mesh(handleGeo, chromeMat);
      handle.position.set(xPos, 1.5, zPos);
      group.add(handle);
    }
  }

  // Headlights (big, rectangular)
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.55, 0.25, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.75, 0.85, 2.35);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.75;
  group.add(hl2);

  // DRL strip
  const drlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 });
  const drlGeo = new THREE.BoxGeometry(0.45, 0.04, 0.06);
  const drl1 = new THREE.Mesh(drlGeo, drlMat);
  drl1.position.set(-0.75, 0.72, 2.38);
  group.add(drl1);
  const drl2 = drl1.clone();
  drl2.position.x = 0.75;
  group.add(drl2);

  // Taillights
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.5, 0.25, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.75, 0.85, -2.35);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.75;
  group.add(tl2);

  // Exhaust (single large)
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.3, 6), chromeMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0.6, 0.35, -2.55);
  group.add(exhaust);

  // ── Thick wheels — tall with good sidewall ──────────────────────
  const wheels = [];
  const wheelPositions = [
    [-1.25, 0.45, 1.35], [1.25, 0.45, 1.35],
    [-1.25, 0.45, -1.45], [1.25, 0.45, -1.45]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.34, 10), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.36, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  // Driver door panel
  const leftDoor = addDriverDoor(group, -1.25, 0.45, 0.65, 1.1, 1.5, bodyMat);

  group.scale.set(1.4, 0.95, 1.4);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.9, halfD: 3.5,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'suv',
    // SUV physics — medium, sturdy
    maxSpeed: 38, accel: 6, brake: 18, friction: 5, turnRate: 2.2, grip: 0.9,
    mass: 1.4,
    // Damage system — sturdy
    health: 130,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: color,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor,
    driver: null,
  };
}

// ── School Bus ──────────────────────────────────────────────────────────
export function createSchoolBus(x, z, rotation, options = {}) {
  const group = new THREE.Group();
  const cs = options.castShadow || false;
  const busColor = 0xFFCC00;
  const bodyMat = new THREE.MeshStandardMaterial({ color: busColor, roughness: 0.5, metalness: 0.3 });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 });

  // Long tall body
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.8, 8.0), bodyMat);
  body.position.y = 1.3;
  body.castShadow = cs;
  group.add(body);

  // Roof
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.1, 8.1), bodyMat);
  roof.position.set(0, 2.25, 0);
  group.add(roof);

  // Front bumper
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.4, 0.2), chromeMat);
  fBumper.position.set(0, 0.55, 4.1);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.4, 0.2), chromeMat);
  rBumper.position.set(0, 0.55, -4.1);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Flat front face
  const frontFace = new THREE.Mesh(new THREE.BoxGeometry(2.7, 1.6, 0.1), bodyMat);
  frontFace.position.set(0, 1.2, 4.0);
  frontFace.rotation.x = 0.08;
  group.add(frontFace);

  // Large front windshield
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.0, 0.08), glassMat);
  windshield.position.set(0, 1.8, 4.05);
  group.add(windshield);

  // Rear window
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.8, 0.08), glassMat);
  rearWin.position.set(0, 1.7, -4.05);
  group.add(rearWin);

  // Side windows (multiple along the length) — flush with body half-width (2.8/2 = 1.4)
  for (let i = 0; i < 5; i++) {
    const zPos = 2.8 - i * 1.5;
    const winL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.6, 0.8), glassMat);
    winL.position.set(-1.4, 1.8, zPos);
    group.add(winL);
    const winR = winL.clone();
    winR.position.x = 1.4;
    group.add(winR);
  }

  // Black stripe along the side
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.15, 7.8), blackMat);
  stripe.position.set(-1.43, 1.15, 0);
  group.add(stripe);
  const stripeR = stripe.clone();
  stripeR.position.x = 1.43;
  group.add(stripeR);

  // STOP sign arm (left side) — proper octagon
  const stopArmMount = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.8 }));
  stopArmMount.position.set(-1.7, 1.6, 2.5);
  group.add(stopArmMount);

  const octShape = new THREE.Shape();
  const octR = 0.25;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 8) + (i * Math.PI / 4);
    const px = Math.cos(a) * octR;
    const py = Math.sin(a) * octR;
    if (i === 0) octShape.moveTo(px, py);
    else octShape.lineTo(px, py);
  }
  octShape.closePath();
  const stopGeo = new THREE.ExtrudeGeometry(octShape, { depth: 0.04, bevelEnabled: false });
  stopGeo.translate(0, 0, -0.02);
  stopGeo.rotateY(Math.PI / 2);
  const stopMat = new THREE.MeshStandardMaterial({ color: 0xFF0000, roughness: 0.5 });
  const stopSign = new THREE.Mesh(stopGeo, stopMat);
  stopSign.position.set(-2.0, 1.6, 2.5);
  group.add(stopSign);

  // White border ring on stop sign
  const borderShape = new THREE.Shape();
  const borderR = 0.23;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 8) + (i * Math.PI / 4);
    const px = Math.cos(a) * borderR;
    const py = Math.sin(a) * borderR;
    if (i === 0) borderShape.moveTo(px, py);
    else borderShape.lineTo(px, py);
  }
  borderShape.closePath();
  const innerShape = new THREE.Shape();
  const innerR = 0.19;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI / 8) + (i * Math.PI / 4);
    const px = Math.cos(a) * innerR;
    const py = Math.sin(a) * innerR;
    if (i === 0) innerShape.moveTo(px, py);
    else innerShape.lineTo(px, py);
  }
  borderShape.holes.push(innerShape);
  const borderGeo = new THREE.ExtrudeGeometry(borderShape, { depth: 0.05, bevelEnabled: false });
  borderGeo.translate(0, 0, -0.025);
  borderGeo.rotateY(Math.PI / 2);
  const borderMesh = new THREE.Mesh(borderGeo, new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.5 }));
  borderMesh.position.set(-2.01, 1.6, 2.5);
  group.add(borderMesh);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.2, 0.15, 0.15);
  const lMirror = new THREE.Mesh(mirrorGeo, chromeMat);
  lMirror.position.set(-1.6, 1.9, 3.8);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, chromeMat);
  rMirror.position.set(1.6, 1.9, 3.8);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 5), chromeMat);
  antenna.position.set(-0.5, 2.55, -1.0);
  antenna.name = 'antenna';
  group.add(antenna);

  // Headlights
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.5, 0.35, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.8, 0.9, 4.05);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.8;
  group.add(hl2);

  // Taillights
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.5, 0.3, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.8, 0.9, -4.05);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.8;
  group.add(tl2);

  // Exhaust
  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.3, 6), chromeMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0.8, 0.4, -4.2);
  group.add(exhaust);

  // 6 wheels (3 per side)
  const wheels = [];
  const wheelPositions = [
    [-1.4, 0.45, 3.0], [1.4, 0.45, 3.0],
    [-1.4, 0.45, 0], [1.4, 0.45, 0],
    [-1.4, 0.45, -3.0], [1.4, 0.45, -3.0]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
    const rubber = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 10), rubberMat);
    rubber.rotation.z = Math.PI / 2;
    wGroup.add(rubber);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.36, 8), rimMat);
    rim.rotation.z = Math.PI / 2;
    wGroup.add(rim);
    wGroup.position.set(wx, wy, wz);
    group.add(wGroup);
    wheels.push(wGroup);
  }

  group.scale.set(2.0, 1.7, 2.0);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color: busColor,
    halfW: 2.9, halfD: 8.2,
    redLight: null, blueLight: null, redMat: null, blueMat: null,
    flashTimer: 0,
    waypointDist: 0,
    waypointMax: 40 + Math.random() * 40,
    isTraffic: false,
    vehicleType: 'bus',
    // Bus physics — slow and heavy, full grip
    maxSpeed: 16, accel: 6, brake: 12, friction: 8, turnRate: 1.2, grip: 1.0,
    mass: 2.5,
    // Damage system
    health: 100,
    damageLevel: 0,
    isExploded: false,
    explosionTimer: 0,
    originalColor: busColor,
    smokeEmitter: null,
    explosion: null,
    bodyMaterial: bodyMat,
    detachableParts: { fBumper, rBumper, lMirror, rMirror, antenna },
    leftDoor: null,
    driver: null,
  };
}

// ── Spawn player-drivable vehicles ─────────────────────────────────────
export function spawnVehicles() {
  const positions = [
    // Sedans (3)
    { x: 20, z: 6, rot: 0, type: 'sedan', color: 0xff3333 },
    { x: -30, z: -CELL + 6, rot: Math.PI, type: 'sedan', color: 0x3333ff },
    { x: CELL - 6, z: 25, rot: Math.PI / 2, type: 'sedan', color: 0xffcc00 },
    // Sports cars (2)
    { x: -CELL + 6, z: -40, rot: -Math.PI / 2, type: 'sports', color: 0xFF0000 },
    { x: 2 * CELL, z: 6, rot: 0, type: 'sports', color: 0xFFCC00 },
    // Motorcycles (3)
    { x: CELL * 2 + 6, z: -CELL, rot: Math.PI / 2, type: 'motorcycle', color: 0xCC0000 },
    { x: -CELL * 2 - 6, z: CELL, rot: -Math.PI / 2, type: 'motorcycle', color: 0x111111 },
    { x: 6, z: -CELL * 2, rot: 0, type: 'motorcycle', color: 0x0044AA },
    // Pickup trucks (3)
    { x: -2 * CELL, z: -6, rot: Math.PI, type: 'pickup', color: 0x5C4033 },
    { x: 3 * CELL, z: CELL + 6, rot: Math.PI / 2, type: 'pickup', color: 0x2F4F2F },
    { x: -CELL, z: 2 * CELL + 6, rot: 0, type: 'pickup', color: 0x444444 },
    // Vans (2)
    { x: CELL + 6, z: -2 * CELL, rot: -Math.PI / 2, type: 'van', color: 0xEEEEEE },
    { x: -3 * CELL, z: -CELL + 6, rot: Math.PI, type: 'van', color: 0xCCDDEE },
    // Convertibles (2)
    { x: 3 * CELL - 6, z: -CELL * 2, rot: 0, type: 'convertible', color: 0x00CCCC },
    { x: -CELL * 3, z: 2 * CELL - 6, rot: Math.PI, type: 'convertible', color: 0xFF69B4 },
    // SUVs (2)
    { x: 2 * CELL + 6, z: 2 * CELL, rot: Math.PI / 2, type: 'suv', color: 0x111111 },
    { x: -2 * CELL - 6, z: -2 * CELL, rot: -Math.PI / 2, type: 'suv', color: 0xCCCCCC },
    // School bus (1)
    { x: 6, z: 3 * CELL, rot: Math.PI / 2, type: 'bus' },
  ];
  for (const p of positions) {
    let car;
    const opts = { castShadow: true };
    switch (p.type) {
      case 'sports':
        car = createSportsCar(p.x, p.z, p.rot, p.color || 0xFF0000, opts);
        break;
      case 'motorcycle':
        car = createMotorcycle(p.x, p.z, p.rot, p.color || 0x222222, opts);
        break;
      case 'pickup':
        car = createPickupTruck(p.x, p.z, p.rot, p.color || 0x5C4033, opts);
        break;
      case 'van':
        car = createVan(p.x, p.z, p.rot, p.color || 0xEEEEEE, opts);
        break;
      case 'convertible':
        car = createConvertible(p.x, p.z, p.rot, p.color || 0x00CCCC, opts);
        break;
      case 'suv':
        car = createSUV(p.x, p.z, p.rot, p.color || 0x222222, opts);
        break;
      case 'bus':
        car = createSchoolBus(p.x, p.z, p.rot, opts);
        break;
      default: // sedan
        car = createDetailedCar(p.x, p.z, p.rot, p.color || 0xff3333, opts);
        break;
    }
    state.vehicles.push(car);
  }
}

// ── Color palettes per vehicle type ────────────────────────────────────
const SEDAN_COLORS = [
  0xFF6633, 0x33CCFF, 0xFFCC00, 0xCC33FF, 0x33FF66, 0xFF3366,
  0x4488FF, 0xFF8844, 0x44CC88, 0xDD4477, 0x88BBDD, 0xEEAA33,
  0x77AAFF, 0xBB5533, 0x55CC55
];
const SPORTS_COLORS = [0xFF0000, 0xFFCC00, 0xFF8800, 0xFFFFFF, 0x111111, 0x0044FF];
const MOTORCYCLE_COLORS = [0xCC0000, 0x111111, 0x0044AA, 0xFF4400, 0x222222, 0xFFCC00];
const PICKUP_COLORS = [0x5C4033, 0x2F4F2F, 0x333333, 0x555555, 0x3B2F2F, 0x2E2E2E];
const VAN_COLORS = [0xEEEEEE, 0xCCDDEE, 0xDDDDDD, 0x4466AA, 0xAACCDD, 0xFFFFFF];
const CONVERTIBLE_COLORS = [0x00CCCC, 0xFF69B4, 0x87CEEB, 0x32CD32, 0xFF6B8A, 0xADD8E6];
const SUV_COLORS = [0x111111, 0xFFFFFF, 0xCCCCCC, 0x1A2744, 0x333333, 0x888888];

// ── Weighted random vehicle type selection ─────────────────────────────
// 40% sedan, 15% pickup, 15% SUV, 10% sports, 10% van, 5% convertible, 5% motorcycle
function randomVehicleType() {
  const roll = Math.random();
  if (roll < 0.40) return 'sedan';
  if (roll < 0.55) return 'pickup';
  if (roll < 0.70) return 'suv';
  if (roll < 0.80) return 'sports';
  if (roll < 0.90) return 'van';
  if (roll < 0.95) return 'convertible';
  return 'motorcycle';
}

function pickColor(type) {
  let palette;
  switch (type) {
    case 'sports': palette = SPORTS_COLORS; break;
    case 'motorcycle': palette = MOTORCYCLE_COLORS; break;
    case 'pickup': palette = PICKUP_COLORS; break;
    case 'van': palette = VAN_COLORS; break;
    case 'convertible': palette = CONVERTIBLE_COLORS; break;
    case 'suv': palette = SUV_COLORS; break;
    default: palette = SEDAN_COLORS; break;
  }
  return palette[Math.floor(Math.random() * palette.length)];
}

function createVehicleByType(type, x, z, rot, color) {
  switch (type) {
    case 'sports': return createSportsCar(x, z, rot, color);
    case 'motorcycle': return createMotorcycle(x, z, rot, color);
    case 'pickup': return createPickupTruck(x, z, rot, color);
    case 'van': return createVan(x, z, rot, color);
    case 'convertible': return createConvertible(x, z, rot, color);
    case 'suv': return createSUV(x, z, rot, color);
    default: return createDetailedCar(x, z, rot, color);
  }
}

// Traffic speed ranges per type
function trafficSpeed(type) {
  switch (type) {
    case 'sports': return 18 + Math.random() * 4;
    case 'motorcycle': return 16 + Math.random() * 5;
    case 'pickup': return 8 + Math.random() * 4;
    case 'van': return 7 + Math.random() * 3;
    case 'convertible': return 12 + Math.random() * 4;
    case 'suv': return 9 + Math.random() * 4;
    case 'bus': return 7 + Math.random() * 3;
    default: return 10 + Math.random() * 5;
  }
}

// ── Traffic cars ───────────────────────────────────────────────────────
export async function createTrafficCars() {
  for (let i = 0; i < TRAFFIC_CAR_COUNT; i++) {
    if (i > 0 && i % 5 === 0) await yieldFrame();
    const roadIdx = 1 + Math.floor(Math.random() * (GRID - 1));
    const horizontal = Math.random() > 0.5;
    let x, z, rot;
    if (horizontal) {
      const lane = Math.random() > 0.5 ? 1 : -1;
      z = -HALF_CITY + roadIdx * CELL + lane * (ROAD / 4);
      x = -HALF_CITY + Math.random() * (GRID * CELL);
      rot = lane > 0 ? 0 : Math.PI;
    } else {
      const lane = Math.random() > 0.5 ? 1 : -1;
      x = -HALF_CITY + roadIdx * CELL + lane * (ROAD / 4);
      z = -HALF_CITY + Math.random() * (GRID * CELL);
      rot = lane > 0 ? -Math.PI / 2 : Math.PI / 2;
    }
    z = Math.min(z, HALF_CITY - 5);

    // Weighted random but also keep a few buses in the mix
    let type, color;
    const busRoll = Math.random();
    if (busRoll < 0.08) {
      type = 'bus';
      color = 0xFFCC00;
    } else {
      type = randomVehicleType();
      color = pickColor(type);
    }

    let car;
    if (type === 'bus') {
      car = createSchoolBus(x, z, rot);
    } else {
      car = createVehicleByType(type, x, z, rot, color);
    }
    car.speed = trafficSpeed(type);
    car.isTraffic = true;
    car.atIntersection = false;
    attachDriverNPC(car);
    state.trafficCars.push(car);
  }
}

// ── Spawn a single new traffic car (for respawn) ───────────────────────
export function spawnTrafficCar() {
  const roadIdx = 1 + Math.floor(Math.random() * (GRID - 1));
  const horizontal = Math.random() > 0.5;
  let x, z, rot;
  if (horizontal) {
    const lane = Math.random() > 0.5 ? 1 : -1;
    z = -HALF_CITY + roadIdx * CELL + lane * (ROAD / 4);
    x = -HALF_CITY + Math.random() * (GRID * CELL);
    rot = lane > 0 ? 0 : Math.PI;
  } else {
    const lane = Math.random() > 0.5 ? 1 : -1;
    x = -HALF_CITY + roadIdx * CELL + lane * (ROAD / 4);
    z = -HALF_CITY + Math.random() * (GRID * CELL);
    rot = lane > 0 ? -Math.PI / 2 : Math.PI / 2;
  }
  z = Math.min(z, HALF_CITY - 5);

  let type, color;
  const busRoll = Math.random();
  if (busRoll < 0.08) {
    type = 'bus';
    color = 0xFFCC00;
  } else {
    type = randomVehicleType();
    color = pickColor(type);
  }

  let car;
  if (type === 'bus') {
    car = createSchoolBus(x, z, rot);
  } else {
    car = createVehicleByType(type, x, z, rot, color);
  }
  car.speed = trafficSpeed(type);
  car.isTraffic = true;
  car.atIntersection = false;
  attachDriverNPC(car);
  return car;
}

// ── Police car ─────────────────────────────────────────────────────────
export function createPoliceCar(x, z, rotation) {
  const car = createDetailedCar(x, z, rotation, 0x111133, { isPolice: true });
  car.speed = 18;
  return car;
}

// ── Army Tank ───────────────────────────────────────────────────────────
export function createTank(x, z) {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x3a5a1a, roughness: 0.9 });
  const trackMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.95 });

  // Hull — trapezoidal cross-section (sloped armor)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-3, 0);     // bottom-left
  hullShape.lineTo(3, 0);      // bottom-right
  hullShape.lineTo(2.2, 1.2);  // top-right (sloped inward)
  hullShape.lineTo(-2.2, 1.2); // top-left (sloped inward)
  hullShape.closePath();
  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 6, bevelEnabled: false });
  hullGeo.translate(0, 0, -3); // center on Z
  const hull = new THREE.Mesh(hullGeo, hullMat);
  hull.position.y = 0.2;
  group.add(hull);

  // Front glacis plate (angled armor plate)
  const glacisShape = new THREE.Shape();
  glacisShape.moveTo(-2.5, 0);
  glacisShape.lineTo(2.5, 0);
  glacisShape.lineTo(2, 1);
  glacisShape.lineTo(-2, 1);
  glacisShape.closePath();
  const glacisGeo = new THREE.ExtrudeGeometry(glacisShape, { depth: 0.15, bevelEnabled: false });
  glacisGeo.translate(0, 0, -0.075);
  glacisGeo.rotateX(-0.3); // angle forward
  const glacis = new THREE.Mesh(glacisGeo, hullMat);
  glacis.position.set(0, 0.2, 3.1);
  group.add(glacis);

  // Tracks (left & right)
  const trackGeo = new THREE.BoxGeometry(0.8, 0.9, 6.2);
  const trackL = new THREE.Mesh(trackGeo, trackMat);
  trackL.position.set(-2.1, 0.55, 0);
  group.add(trackL);
  const trackR = trackL.clone();
  trackR.position.x = 2.1;
  group.add(trackR);

  // Turret group (rotates independently)
  const turretGroup = new THREE.Group();
  turretGroup.position.set(0, 1.6, 0);
  group.add(turretGroup);

  // Tapered turret
  const turretShape = new THREE.Shape();
  turretShape.moveTo(-1.25, 0);
  turretShape.lineTo(1.25, 0);
  turretShape.lineTo(1.0, 0.8);
  turretShape.lineTo(-1.0, 0.8);
  turretShape.closePath();
  const turretGeo = new THREE.ExtrudeGeometry(turretShape, { depth: 2.5, bevelEnabled: false });
  turretGeo.translate(0, 0, -1.25);
  const turret = new THREE.Mesh(turretGeo, hullMat);
  turretGroup.add(turret);

  // Barrel
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.8, metalness: 0.5 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 2.5, 8), barrelMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, 1.5);
  turretGroup.add(barrel);

  group.scale.set(1.5, 1.5, 1.5);
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    turretGroup,
    x, z,
    rotation: Math.random() * Math.PI * 2,
    halfW: 3.3, halfD: 4.8,
    shootTimer: 4 + Math.random() * 2
  };
}
