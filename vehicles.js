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

// ── ExtrudeGeometry body profile helper ──────────────────────────────
// Takes a 2D [z,y] point array (side silhouette), extrudes to `width`.
function createBodyProfile(profilePoints, width, material) {
  const shape = new THREE.Shape();
  shape.moveTo(profilePoints[0][0], profilePoints[0][1]);
  for (let i = 1; i < profilePoints.length; i++) {
    shape.lineTo(profilePoints[i][0], profilePoints[i][1]);
  }
  shape.lineTo(profilePoints[0][0], profilePoints[0][1]);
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
    // Motorcycle: scale 1.5 uniform — seat at local y=0.95
    driver.mesh.scale.set(0.25, 0.25, 0.25);
    driver.mesh.position.set(0, 0.9, -0.5);
    driver.mesh.rotation.x = -0.15;
  } else if (car.vehicleType === 'sports') {
    // Sports car: scale 1.75 uniform, very low cabin — roof at local y≈1.15
    // Use small scale so driver fits under roof; head visible at window y≈0.95
    driver.mesh.scale.set(0.18, 0.18, 0.18);
    driver.mesh.position.set(-0.65, 0.35, -0.2);
  } else {
    // Sedan / pickup / van / convertible / SUV — scale ≈1.5
    driver.mesh.scale.set(0.28, 0.28, 0.28);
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

  // ── Extruded body profile (side silhouette) ──────────────────────────
  // Points are [z, y] where z is front-to-back, y is up
  // Front bumper → sloped hood → windshield → roof → rear window → trunk → rear bumper
  const sedanProfile = [
    [2.25, 0.2],   // front bumper bottom
    [2.25, 0.55],  // front bumper top
    [2.1, 0.65],   // front grille top
    [1.2, 1.05],   // hood rises (sloped)
    [0.7, 1.55],   // windshield base
    [0.1, 1.95],   // windshield top (~25deg from vertical)
    [-0.9, 1.95],  // roof flat
    [-1.2, 1.65],  // rear window top
    [-1.6, 1.25],  // rear window bottom / trunk start
    [-2.0, 1.15],  // trunk slope
    [-2.25, 0.9],  // trunk end
    [-2.25, 0.2],  // rear bumper bottom
  ];
  const bodyMesh = createBodyProfile(sedanProfile, 2.2, bodyMat);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

  // Front bumper
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 0.2), chromeMat);
  fBumper.position.set(0, 0.4, 2.35);
  fBumper.name = 'fBumper';
  group.add(fBumper);

  // Rear bumper
  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 0.2), chromeMat);
  rBumper.position.set(0, 0.4, -2.35);
  rBumper.name = 'rBumper';
  group.add(rBumper);

  // Door handles
  const handleGeo = new THREE.BoxGeometry(0.05, 0.08, 0.25);
  const lHandle = new THREE.Mesh(handleGeo, chromeMat);
  lHandle.position.set(-1.14, 1.0, -0.1);
  group.add(lHandle);
  const rHandle = new THREE.Mesh(handleGeo, chromeMat);
  rHandle.position.set(1.14, 1.0, -0.1);
  group.add(rHandle);

  // Driver door panel (animates open during carjacking)
  const leftDoor = addDriverDoor(group, -1.1, 0.55, 0.45, 0.95, 1.5, bodyMat);

  // Windshield — aligned to profile: base (0.7,1.55) → top (0.1,1.95)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.72, 0.08), glassMat);
  windshield.position.set(0, 1.75, 0.4);
  windshield.rotation.x = -0.98;
  group.add(windshield);

  // Rear window — aligned to profile: top (-1.2,1.65) → bottom (-1.6,1.25)
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.57, 0.08), glassMat);
  rearWin.position.set(0, 1.45, -1.4);
  rearWin.rotation.x = 0.79;
  group.add(rearWin);

  // Side windows — flush with body half-width (2.2/2 = 1.1)
  const sideWinGeo = new THREE.BoxGeometry(0.07, 0.5, 1.3);
  const lWin = new THREE.Mesh(sideWinGeo, glassMat);
  lWin.position.set(-1.1, 1.6, -0.1);
  group.add(lWin);
  const rWin = new THREE.Mesh(sideWinGeo, glassMat);
  rWin.position.set(1.1, 1.6, -0.1);
  group.add(rWin);

  // ── Roof details ──────────────────────────────────────────────────
  const rackGeo = new THREE.BoxGeometry(1.8, 0.05, 0.08);
  const rack1 = new THREE.Mesh(rackGeo, chromeMat);
  rack1.position.set(0, 2.0, 0.0);
  group.add(rack1);
  const rack2 = rack1.clone();
  rack2.position.set(0, 2.0, -0.6);
  group.add(rack2);

  // Antenna
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 5), chromeMat);
  antenna.position.set(-0.7, 2.35, -0.5);
  antenna.name = 'antenna';
  group.add(antenna);

  // Side mirrors
  const mirrorGeo = new THREE.BoxGeometry(0.18, 0.1, 0.12);
  const lMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  lMirror.position.set(-1.2, 1.35, 0.7);
  lMirror.name = 'lMirror';
  group.add(lMirror);
  const rMirror = new THREE.Mesh(mirrorGeo, bodyMat);
  rMirror.position.set(1.2, 1.35, 0.7);
  rMirror.name = 'rMirror';
  group.add(rMirror);

  // Dual exhaust
  const exhaustGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.25, 6);
  const ex1 = new THREE.Mesh(exhaustGeo, chromeMat);
  ex1.rotation.x = Math.PI / 2;
  ex1.position.set(-0.5, 0.3, -2.5);
  group.add(ex1);
  const ex2 = ex1.clone();
  ex2.position.x = 0.5;
  group.add(ex2);

  // ── Lights ────────────────────────────────────────────────────────
  // Headlights (rectangular)
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffee, emissive: 0xffffee, emissiveIntensity: 1.0 });
  const hlGeo = new THREE.BoxGeometry(0.5, 0.2, 0.08);
  const hl1 = new THREE.Mesh(hlGeo, hlMat);
  hl1.position.set(-0.7, 0.72, 2.3);
  group.add(hl1);
  const hl2 = hl1.clone();
  hl2.position.x = 0.7;
  group.add(hl2);

  // Taillights (rectangular red)
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xff1111, emissive: 0xff0000, emissiveIntensity: 1.0 });
  const tlGeo = new THREE.BoxGeometry(0.5, 0.18, 0.08);
  const tl1 = new THREE.Mesh(tlGeo, tlMat);
  tl1.position.set(-0.7, 0.72, -2.3);
  group.add(tl1);
  const tl2 = tl1.clone();
  tl2.position.x = 0.7;
  group.add(tl2);

  // ── Wheels ────────────────────────────────────────────────────────
  const wheels = [];
  const wheelPositions = [
    [-1.15, 0.38, 1.35], [1.15, 0.38, 1.35],
    [-1.15, 0.38, -1.35], [1.15, 0.38, -1.35]
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const wGroup = new THREE.Group();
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
    barBase.position.set(0, 2.07, -0.25);
    group.add(barBase);

    redMat = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff0000, emissiveIntensity: 2.0 });
    blueMat = new THREE.MeshStandardMaterial({ color: 0x0000ff, emissive: 0x0000ff, emissiveIntensity: 2.0 });
    redLight = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.35), redMat);
    redLight.position.set(-0.45, 2.18, -0.25);
    group.add(redLight);
    blueLight = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 0.35), blueMat);
    blueLight.position.set(0.45, 2.18, -0.25);
    group.add(blueLight);
  }

  group.scale.set(1.5, 1.2, 1.5);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.95, halfD: 3.75,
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

  // ── Ultra-aggressive extruded profile ──────────────────────────────
  const sportsProfile = [
    [2.4, 0.15],   // front splitter
    [2.4, 0.35],   // front lip
    [2.2, 0.45],   // nose
    [1.5, 0.55],   // long sloping hood
    [0.5, 0.7],    // windshield base (very low)
    [0.0, 1.1],    // windshield top (~55deg rake)
    [-0.5, 1.15],  // short roof
    [-0.8, 1.0],   // rear window top
    [-1.2, 0.75],  // near-flat rear deck
    [-2.0, 0.65],  // tail
    [-2.4, 0.55],  // diffuser top
    [-2.4, 0.15],  // diffuser bottom
  ];
  const bodyMesh = createBodyProfile(sportsProfile, 2.8, bodyMat);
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

  // ── Very low cabin — almost flush with body ─────────────────────
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.4, 1.4), bodyMat);
  cabin.position.set(0, 0.92, -0.4);
  group.add(cabin);

  // Heavily raked windshield — aligned to profile: base (0.5,0.7) → top (0.0,1.1)
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.64, 0.08), glassMat);
  windshield.position.set(0, 0.9, 0.25);
  windshield.rotation.x = -0.90;
  group.add(windshield);

  // Rear window — aligned to profile: top (-0.8,1.0) → bottom (-1.2,0.75)
  const rearWin = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.47, 0.08), glassMat);
  rearWin.position.set(0, 0.875, -1.0);
  rearWin.rotation.x = 1.01;
  group.add(rearWin);

  // Side windows — flush with body half-width (2.8/2 = 1.4)
  const sideWinGeo = new THREE.BoxGeometry(0.07, 0.25, 0.8);
  const lWin = new THREE.Mesh(sideWinGeo, glassMat);
  lWin.position.set(-1.4, 0.95, -0.4);
  group.add(lWin);
  const rWin = new THREE.Mesh(sideWinGeo, glassMat);
  rWin.position.set(1.4, 0.95, -0.4);
  group.add(rWin);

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

  group.scale.set(1.75, 1.75, 1.75);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 2.8, halfD: 4.55,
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

  // Front fork — two thin cylinders angled forward
  const forkGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.0, 6);
  const forkL = new THREE.Mesh(forkGeo, chromeMat);
  forkL.rotation.z = 0.15;
  forkL.rotation.x = -0.15;
  forkL.position.set(-0.15, 0.55, 1.1);
  group.add(forkL);
  const forkR = forkL.clone();
  forkR.position.x = 0.15;
  forkR.rotation.z = -0.15;
  group.add(forkR);

  // Handlebars
  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 6), chromeMat);
  handlebar.rotation.z = Math.PI / 2;
  handlebar.position.set(0, 1.15, 0.95);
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

  // Rear fender
  const rearFender = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.06, 0.6), bodyMat);
  rearFender.position.set(0, 0.55, -0.9);
  group.add(rearFender);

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

  group.scale.set(1.5, 1.5, 1.5);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 0.8, halfD: 2.2,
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

  // ── Extruded cab profile (front half) ────────────────────────────
  const cabProfile = [
    [2.3, 0.35],   // front bumper bottom
    [2.3, 0.7],    // front bumper top
    [2.1, 0.85],   // grille top
    [1.3, 1.25],   // hood (higher than sedan)
    [0.7, 1.8],    // windshield base
    [0.2, 2.3],    // windshield top
    [-0.8, 2.3],   // roof
    [-1.1, 2.0],   // rear window top
    [-1.4, 1.5],   // rear window bottom
    [-1.4, 0.35],  // cab bottom
    [2.3, 0.35],   // close
  ];
  const cabMesh = createBodyProfile(cabProfile, 2.4, bodyMat);
  cabMesh.castShadow = cs;
  group.add(cabMesh);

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

  // Side windows — flush with body half-width (2.4/2 = 1.2)
  const sideWinGeo = new THREE.BoxGeometry(0.07, 0.55, 1.0);
  const lWin = new THREE.Mesh(sideWinGeo, glassMat);
  lWin.position.set(-1.2, 1.85, -0.15);
  group.add(lWin);
  const rWin = new THREE.Mesh(sideWinGeo, glassMat);
  rWin.position.set(1.2, 1.85, -0.15);
  group.add(rWin);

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

  group.scale.set(1.5, 1.3, 1.5);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 2.1, halfD: 4.5,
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

  // Main box body
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 5.0), bodyMat);
  body.position.set(0, 1.45, -0.2);
  body.castShadow = cs;
  group.add(body);

  // Slightly sloped front
  const front = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.8, 0.4), bodyMat);
  front.position.set(0, 1.3, 2.5);
  front.rotation.x = 0.1;
  group.add(front);

  // Roof
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.1, 5.2), bodyMat);
  roof.position.set(0, 2.6, -0.2);
  group.add(roof);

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

  // Large windshield
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 0.08), glassMat);
  windshield.position.set(0, 1.95, 2.55);
  windshield.rotation.x = -0.15;
  group.add(windshield);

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

  // Side windows (front only — cargo area is windowless) — flush with body half-width (2.6/2 = 1.3)
  const sideWinGeo = new THREE.BoxGeometry(0.07, 0.7, 0.8);
  const lWin = new THREE.Mesh(sideWinGeo, glassMat);
  lWin.position.set(-1.3, 1.9, 1.4);
  group.add(lWin);
  const rWin = new THREE.Mesh(sideWinGeo, glassMat);
  rWin.position.set(1.3, 1.9, 1.4);
  group.add(rWin);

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

  group.scale.set(1.5, 1.2, 1.5);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 2.3, halfD: 4.6,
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

  group.scale.set(1.5, 1.2, 1.5);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 1.95, halfD: 3.6,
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

  // ── Extruded body profile — tall and boxy ────────────────────────
  const suvProfile = [
    [2.3, 0.3],    // front bumper bottom
    [2.3, 0.65],   // front bumper top
    [2.1, 0.8],    // grille top
    [1.3, 1.2],    // hood
    [0.7, 1.7],    // windshield base
    [0.15, 2.2],   // windshield top
    [-1.2, 2.2],   // roof flat
    [-1.5, 2.0],   // rear window top
    [-1.9, 1.6],   // rear window bottom
    [-2.2, 1.3],   // rear slope
    [-2.3, 0.9],   // rear end
    [-2.3, 0.3],   // rear bumper bottom
  ];
  const bodyMesh = createBodyProfile(suvProfile, 2.5, bodyMat);
  bodyMesh.castShadow = cs;
  group.add(bodyMesh);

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

  // Side windows (two per side) — flush with body half-width (2.5/2 = 1.25)
  const sideWinGeo1 = new THREE.BoxGeometry(0.07, 0.55, 0.8);
  for (let i = 0; i < 2; i++) {
    const zPos = 0.1 - i * 1.0;
    const winL = new THREE.Mesh(sideWinGeo1, glassMat);
    winL.position.set(-1.25, 1.82, zPos);
    group.add(winL);
    const winR = winL.clone();
    winR.position.x = 1.25;
    group.add(winR);
  }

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

  group.scale.set(1.55, 1.3, 1.55);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color,
    halfW: 2.2, halfD: 4.0,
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

  group.scale.set(2.25, 2.25, 2.25);
  group.rotation.y = rotation;
  group.position.set(x, 0, z);
  scene.add(group);

  return {
    mesh: group,
    x, z, rotation,
    speed: 0,
    wheels,
    color: busColor,
    halfW: 3.375, halfD: 9.45,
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
