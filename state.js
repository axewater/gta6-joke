// ── Shared Mutable Game State ───────────────────────────────────────────
export const state = {
  player: null,
  vehicles: [],
  buildings: [],
  isMobile: false,
  keys: {},
  mouse: { dx: 0, dy: 0 },
  gamepadConnected: false,
  inputMode: 'keyboard',  // 'keyboard' | 'gamepad' | 'touch'
  isAiming: false,
  gamepadWheelAngle: null,
  camera: { theta: 0, phi: 0.5, distance: 6 },
  isInVehicle: false,
  currentVehicle: null,
  health: 100,
  wantedLevel: 0,
  wantedDecayTimer: 0,
  lastCrimeTime: 0,
  playerVelocityY: 0,
  frameCount: 0,
  elapsedTime: 0,
  money: 0,
  gameTime: 0.5,
  npcs: [],
  trafficCars: [],
  trafficLights: [],
  trafficLightGrid: null,
  policeCars: [],
  moneyPickups: [],
  clouds: [],
  palmTrees: [],
  ocean: null,
  neonSigns: [],
  neonPointLights: [],
  streetLights: [],
  buildingMeshes: [],
  parks: [],
  ramps: [],
  sun: null,
  ambient: null,
  hemi: null,
  isPunching: false,
  punchTimer: 0,
  punchHand: 'right',      // alternates left/right
  punchPhase: 'idle',       // idle | windup | strike | retract
  punchHitRegistered: false,// prevents double-hit per punch
  combatTarget: null,       // NPC currently being fought (for health bar)
  isDead: false,
  deathTimer: 0,
  radioTimer: 0,
  radioVisible: false,
  hasGun: false,
  gunStore: null,
  playerBullets: [],
  policeBullets: [],
  policeOfficers: [],
  shootCooldown: 0,
  // Inventory system
  inventory: null,
  currentWeaponSlot: 0,
  currentWeaponType: 'fist',
  armor: 0,
  maxArmor: 100,
  maxHealth: 100,
  upgrades: { sprintBoost: false, healthBoost: false },
  dropPickups: [],
  weaponMesh: null,
  shopMenuOpen: false,
  interiorShopOpen: false,
  shopMenuSelection: 0,
  // Ragdoll
  ragdoll: { active: false, vx: 0, vy: 0, vz: 0, rotX: 0, rotZ: 0, timer: 0, lethal: false },
  // Camera shake
  cameraShake: { intensity: 0, timer: 0 },
  // Post-processing ref
  bloomPass: null,
  // Environment map
  envCubeTexture: null,
  envCanvases: null,
  // Sky dome
  skyDome: null,
  skyDomeMaterial: null,
  starField: null,
  starMaterial: null,
  sunMesh: null,
  moonMesh: null,
  // Post-processing passes
  colorPass: null,
  smaaPass: null,
  // Ocean shader
  oceanMaterial: null,
  // Rain
  rainPoints: null,
  rainActive: false,
  rainToggleTimer: 0,
  // Tire smoke
  tireSmokeParticles: [],
  // Kill tracking for wanted escalation
  killCount: 0,
  policeKilled: 0,
  // Heavy forces
  helicopter: null,
  tanks: [],
  tankShells: [],
  heliMissiles: [],
  // Road material refs for rain toggle
  roadMaterial: null,
  puddleMaterial: null,
  // Restaurant seats
  restaurantSeats: [],
  // Gang system
  gangNpcs: [],
  gangBullets: [],
  // Performance optimization
  bulbMat: null,
  spatialGrid: null,
  mergedMeshes: [],
  grassInstances: [],

  // UI system state
  ui: {
    phoneOpen: false,
    discoveredAreas: new Set(),
    currentDistrict: null,
    achievements: new Set(),
    stats: {
      peoplePunched: 0,
      carsStolen: 0,
      distanceWalked: 0,
      distanceDriven: 0,
    },
    _wastedOnce: false,
  },

  // Interior system
  currentInterior: null,
  interiorReturnX: 0,
  interiorReturnZ: 0,
  nearShop: null,
  nearExit: false,
  nearInteraction: null,
  shops: [],

  // Carjacking animation state machine
  carjackAnim: null,

  // Quest system
  quests: {
    definitions: [],   // all quest definitions
    active: null,      // currently active quest id (or null)
    completed: [],     // list of completed quest ids
    givers: [],        // quest giver NPC objects (scene meshes)
    markers: [],       // active objective markers (scene meshes)
    checkpoints: [],   // race checkpoint rings
    questVehicle: null, // special quest vehicle ref
    objectiveState: {}, // per-quest mutable objective tracking
    notification: { text: '', timer: 0, type: '' },
    dialogOpen: false,
    dialogQuest: null,
    celebrationTimer: 0,
  },
};
