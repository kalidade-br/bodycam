export type LightingPreset = 'overcast' | 'dusk' | 'night';

export type MapId = 'trenches' | 'favela';

export interface MapOption {
  id: MapId;
  name: string;
  subtitle: string;
}

export const MAP_OPTIONS: MapOption[] = [
  { id: 'trenches', name: 'Trincheiras', subtitle: 'Campo de Lama & Mata' },
  { id: 'favela', name: 'Favela', subtitle: 'Viela & Laje Urbana' },
];

export type WeaponId = 'ak' | 'glock' | 'sniper' | 'shotgun';

export const ENEMY_MODEL_URL = '/soldado/2.glb';

export const TABLET_MODEL_URL = '/soldado/tablet.glb';
export const TABLET_REMOTE_FALLBACK_URL = 'https://kalidade-br.github.io/bodycam/soldado/tablet.glb';

export function resolvePublicAssetUrl(assetPath: string): string {
  const cleanRel = assetPath.replace(/^\/+/, '');
  const base = (import.meta.env?.BASE_URL || '/').replace(/\/+$/, '/');
  return `${base}${cleanRel}`;
}

export function getPublicAssetCandidates(assetPath: string): string[] {
  const cleanRel = assetPath.replace(/^\/+/, '');
  const candidates: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !candidates.includes(u)) {
      candidates.push(u);
    }
  };
  pushUnique(resolvePublicAssetUrl(cleanRel));
  if (typeof document !== 'undefined' && document.baseURI) {
    try {
      pushUnique(new URL(cleanRel, document.baseURI).toString());
    } catch {
      // Ignore malformed baseURI
    }
  }
  pushUnique(`/${cleanRel}`);
  pushUnique(`./${cleanRel}`);
  return candidates;
}

export interface WeaponProfile {
  id: WeaponId;
  name: string;
  caliber: string;
  roleLabel: string;
  url: string;
  imageUrl: string;
}

export const LOBBY_BACKDROP_IMAGE_URL =
  '/src/assets/images/tactical_armory_bg_1797087087818.jpg';

export const WEAPON_PROFILES: WeaponProfile[] = [
  {
    id: 'ak',
    name: 'AK-74',
    caliber: '5.45×39mm',
    roleLabel: 'Fuzil de Assalto',
    url: '/soldado/ak.glb',
    imageUrl: '/src/assets/images/ak74_side_profile_1797087087305.jpg',
  },
  {
    id: 'glock',
    name: 'Glock 19',
    caliber: '9×19mm',
    roleLabel: 'Pistola Tática',
    url: '/soldado/glock.glb',
    imageUrl: '/src/assets/images/glock19_side_profile_1797087086614.jpg',
  },
  {
    id: 'sniper',
    name: 'M24 Sniper',
    caliber: '7.62×51mm',
    roleLabel: 'Rifle de Precisão',
    url: '/soldado/sniper.glb',
    imageUrl: '/src/assets/images/m24_sniper_profile_1797087087029.jpg',
  },
  {
    id: 'shotgun',
    name: 'Remington 870',
    caliber: 'Calibre 12',
    roleLabel: 'Escopeta Pump',
    url: '/soldado/shotgun.glb',
    imageUrl: '/src/assets/images/remington_shotgun_profile_1797087087704.jpg',
  },
];

export function getWeaponProfile(weaponId: WeaponId): WeaponProfile {
  return WEAPON_PROFILES.find((w) => w.id === weaponId) ?? WEAPON_PROFILES[0];
}

export type MovementStance =
  | 'IDLE'
  | 'WALK'
  | 'TACTICAL'
  | 'SPRINT'
  | 'CROUCH'
  | 'PRONE'
  | 'CRAWL'
  | 'SLIDE'
  | 'AIRBORNE';

export type ResolutionPreset =
  | '240p'
  | '320p'
  | '480p'
  | '720p'
  | '1080p'
  | '1440p'
  | '2160p'
  | 'native';

export type GraphicsQuality = 'performance' | 'low' | 'medium' | 'high' | 'ultra' | 'dlss5';

export type ShadowQuality = 'off' | 'low' | 'high' | 'ultra';

export type ScreenDisplayMode = 'normal' | 'square' | 'fullscreen';

export type TacticalDeviceMode = 'flashlight' | 'laser';

export interface OpticsConfig {
  fovDegrees: number;
  lensDistortion: number; // 0.0 to 0.55
  chromaticAberration: number; // 0.0 to 1.0
  sensorGrain: number; // 0.0 to 1.0
  vignette: number; // 0.0 to 1.0
  resolutionPreset: ResolutionPreset;
  graphicsQuality: GraphicsQuality;
  shadowQuality: ShadowQuality;
  lightingPreset: LightingPreset;
  showReticle: boolean;
  audioEnabled: boolean;
  irNightMode: boolean;
  touchControls: boolean;
  selectedWeapon: WeaponId;
  tacticalDevice: TacticalDeviceMode;
}

export const LOADING_SCREEN_IMAGE_URL =
  '/src/assets/images/bodycam_loading_3d_1796996922691.jpg';

export type AssetStageStatus = 'loading' | 'ready' | 'error';

export interface BootLoadProgress {
  ready: boolean;
  hasError: boolean;
  percent: number;
  stageLabel: string;
  stages: {
    world: 'loading' | 'ready';
    audio: 'loading' | 'ready';
    enemies: AssetStageStatus;
    ak: AssetStageStatus;
    glock: AssetStageStatus;
    sniper: AssetStageStatus;
    shotgun: AssetStageStatus;
    tablet: AssetStageStatus;
    shaders: 'loading' | 'ready';
  };
}

export interface SniperScopeState {
  active: boolean;
  blend: number; // 0..1 scope zoom transition
  shadowOffsetX: number; // -1..1 eye-relief shadow drift from breathing/sway
  shadowOffsetY: number; // -1..1 eye-relief shadow drift from breathing/sway
  dotOffsetX: number; // px offset from scope center (always clamped safely inside lens!)
  dotOffsetY: number; // px offset from scope center (always clamped safely inside lens!)
  cantDeg: number; // subtle rifle roll degrees
}

export interface TabletScreenPoint {
  x: number; // normalized 0..1 viewport X
  y: number; // normalized 0..1 viewport Y
}

export interface TabletScreenProjection {
  visible: boolean;
  blend: number; // 0..1 raise progress
  tl: TabletScreenPoint;
  tr: TabletScreenPoint;
  bl: TabletScreenPoint;
  br: TabletScreenPoint;
  fingerU: number;
  fingerV: number;
  fingerPress: number; // 0..1
}

export interface FaceBlurBox {
  u: number;
  v: number;
  u2?: number;
  v2?: number;
  radius: number;
  radius2?: number;
  active: number; // 0 = off, 1 = strong rectangular eye censor
  strength?: number; // 0.0 to 1.0 distance-attenuated censor strength
}

export type PlayerHitZone = 'head' | 'chest' | 'abdomen' | 'arm' | 'leg';

export interface TelemetryState {
  fps: number;
  drawCalls: number;
  activeMeshes: number;
  speedMs: number;
  stance: MovementStance;
  stamina: number; // 0 to 100
  leanAmount: number; // -1 to 1
  flashlightOn: boolean;
  altitude: number;
  headingDeg: number;
  distanceTraveled: number;
  isCrouching: boolean;
  isProne: boolean;
  isCrawling: boolean;
  ammo: number;
  maxAmmo: number;
  magAmmo?: number;
  chambered?: boolean;
  isReloading: boolean;
  isCheckingMag: boolean;
  isInspectingWeapon?: boolean;
  isAiming: boolean;
  playerHp: number; // 0 to 1000
  isDead: boolean;
  deathDisconnected: boolean;
  friendlyFireTimer: number;
  enemiesRemaining: number;
  alliesRemaining: number;
  nearbyBenchWeapon?: WeaponId | null;
  trainingHits?: number;
  trainingHeadshots?: number;
  trainingLastDamage?: number;
  trainingLastZone?: string | null;
  trainingMaxHp?: number;
  zombieWave?: number;
  zombiesRemainingInWave?: number;
  zombieKills?: number;
  zombieHordeActive?: boolean;
  zombieIntermissionSec?: number;
  zombieBossActive?: boolean;
  zombieWaveBannerTimer?: number;
}

export interface LaserGlareState {
  u: number;
  v: number;
  intensity: number;
}

export interface VirtualInputState {
  moveX: number; // -1 (left) to 1 (right)
  moveY: number; // -1 (back) to 1 (forward)
  sprint: boolean;
  lean: number; // -1 (left), 0 (center), 1 (right)
}

export interface SensitivityConfig {
  mouseNormal: number; // 0.2 to 3.0 (default 1.0)
  mouseAds: number; // 0.1 to 3.0 (default 0.70)
  touchNormal: number; // 0.2 to 3.0 (default 1.0)
  touchAds: number; // 0.1 to 3.0 (default 0.68)
  gamepadNormal: number; // 0.2 to 3.0 (default 1.0)
  gamepadAds: number; // 0.1 to 3.0 (default 0.60)
  gamepadDeadzone: number; // 0.05 to 0.35 (default 0.14)
  gamepadInvertY: boolean;
}

export type KeyAction =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'slowWalk'
  | 'crouch'
  | 'prone'
  | 'jump'
  | 'leanLeft'
  | 'leanRight'
  | 'reload'
  | 'pressCheck'
  | 'flashlight'
  | 'switchTacticalMode'
  | 'weaponPrimary'
  | 'weaponSecondary'
  | 'weaponTertiary'
  | 'weaponQuaternary'
  | 'fire'
  | 'aim';

export type KeyBindingsConfig = Record<KeyAction, string>;

export type GamepadAction =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'lookUp'
  | 'lookDown'
  | 'lookLeft'
  | 'lookRight'
  | 'fire'
  | 'aim'
  | 'jump'
  | 'crouch'
  | 'prone'
  | 'reload'
  | 'switchWeapon'
  | 'sprint'
  | 'leanLeft'
  | 'leanRight'
  | 'flashlight'
  | 'pause';

export type GamepadInputBinding =
  | { kind: 'button'; index: number }
  | { kind: 'axis'; index: number; dir: 1 | -1; rest: number }
  | { kind: 'hat'; index: number; value: number; rest: number }
  | { kind: 'none' };

export type GamepadBindingsConfig = Record<GamepadAction, GamepadInputBinding>;

export interface GamepadAxisBinding {
  axisIndex: number;
  invert: boolean;
  restOffset: number;
}

export interface GamepadDirectionsConfig {
  moveX: GamepadAxisBinding;
  moveY: GamepadAxisBinding;
  lookX: GamepadAxisBinding;
  lookY: GamepadAxisBinding;
}

export type HudElementId =
  | 'topLeft'
  | 'topRight'
  | 'bottomLeft'
  | 'bottomRight'
  | 'touchTopBar'
  | 'touchJoystick'
  | 'touchFire'
  | 'touchAim'
  | 'touchLean'
  | 'touchLeanLock'
  | 'touchFlashlight'
  | 'touchReload'
  | 'touchCrouch'
  | 'touchProne'
  | 'touchJump';

export interface HudElementTransform {
  offsetX: number;
  offsetY: number;
  scale: number;
  opacity: number;
}

export type HudLayoutConfig = Record<HudElementId, HudElementTransform>;

export interface ControlSettings {
  sensitivity: SensitivityConfig;
  keyBindings: KeyBindingsConfig;
  gamepadBindings: GamepadBindingsConfig;
  gamepadDirections: GamepadDirectionsConfig;
  gamepadEnabled: boolean;
  gamepadIndex: number | null; // null = Auto (polls all connected controllers)
  hudLayout: HudLayoutConfig;
}

export function createDefaultSensitivityConfig(): SensitivityConfig {
  return {
    mouseNormal: 1.0,
    mouseAds: 0.7,
    touchNormal: 1.0,
    touchAds: 0.68,
    gamepadNormal: 1.0,
    gamepadAds: 0.6,
    gamepadDeadzone: 0.14,
    gamepadInvertY: false,
  };
}

export function createDefaultKeyBindings(): KeyBindingsConfig {
  return {
    moveForward: 'KeyW',
    moveBackward: 'KeyS',
    moveLeft: 'KeyA',
    moveRight: 'KeyD',
    sprint: 'ShiftLeft',
    slowWalk: 'AltLeft',
    crouch: 'KeyC',
    prone: 'KeyZ',
    jump: 'Space',
    leanLeft: 'KeyQ',
    leanRight: 'KeyE',
    reload: 'KeyR',
    pressCheck: 'KeyG',
    flashlight: 'KeyF',
    switchTacticalMode: 'KeyL',
    weaponPrimary: 'Digit1',
    weaponSecondary: 'Digit2',
    weaponTertiary: 'Digit3',
    weaponQuaternary: 'Digit4',
    fire: 'Mouse0',
    aim: 'Mouse2',
  };
}

export function createDefaultGamepadBindings(): GamepadBindingsConfig {
  return {
    moveForward: { kind: 'axis', index: 1, dir: -1, rest: 0 },
    moveBackward: { kind: 'axis', index: 1, dir: 1, rest: 0 },
    moveLeft: { kind: 'axis', index: 0, dir: -1, rest: 0 },
    moveRight: { kind: 'axis', index: 0, dir: 1, rest: 0 },
    lookUp: { kind: 'axis', index: 3, dir: -1, rest: 0 },
    lookDown: { kind: 'axis', index: 3, dir: 1, rest: 0 },
    lookLeft: { kind: 'axis', index: 2, dir: -1, rest: 0 },
    lookRight: { kind: 'axis', index: 2, dir: 1, rest: 0 },
    fire: { kind: 'button', index: 7 }, // RT / R2
    aim: { kind: 'button', index: 6 }, // LT / L2
    jump: { kind: 'button', index: 0 }, // A / Cross
    crouch: { kind: 'button', index: 1 }, // B / Circle
    prone: { kind: 'button', index: 13 }, // D-Pad Down
    reload: { kind: 'button', index: 2 }, // X / Square
    switchWeapon: { kind: 'button', index: 3 }, // Y / Triangle
    sprint: { kind: 'button', index: 10 }, // L3
    leanLeft: { kind: 'button', index: 4 }, // LB / L1
    leanRight: { kind: 'button', index: 5 }, // RB / R1
    flashlight: { kind: 'button', index: 12 }, // D-Pad Up
    pause: { kind: 'button', index: 9 }, // Start
  };
}

export function createPs2GamepadBindings(): GamepadBindingsConfig {
  return {
    moveForward: { kind: 'axis', index: 1, dir: -1, rest: 0 },
    moveBackward: { kind: 'axis', index: 1, dir: 1, rest: 0 },
    moveLeft: { kind: 'axis', index: 0, dir: -1, rest: 0 },
    moveRight: { kind: 'axis', index: 0, dir: 1, rest: 0 },
    lookUp: { kind: 'axis', index: 2, dir: -1, rest: 0 },
    lookDown: { kind: 'axis', index: 2, dir: 1, rest: 0 },
    lookLeft: { kind: 'axis', index: 5, dir: -1, rest: 0 },
    lookRight: { kind: 'axis', index: 5, dir: 1, rest: 0 },
    fire: { kind: 'button', index: 7 }, // R1 (PS2 DirectInput)
    aim: { kind: 'button', index: 6 }, // L1 (PS2 DirectInput)
    jump: { kind: 'button', index: 2 }, // ✕ Cross (PS2 DirectInput)
    crouch: { kind: 'button', index: 1 }, // ○ Circle (PS2 DirectInput)
    prone: { kind: 'button', index: 13 }, // D-Pad Down
    reload: { kind: 'button', index: 3 }, // □ Square (PS2 DirectInput)
    switchWeapon: { kind: 'button', index: 0 }, // △ Triangle (PS2 DirectInput)
    sprint: { kind: 'button', index: 10 }, // L3
    leanLeft: { kind: 'button', index: 4 }, // L2 (PS2 DirectInput)
    leanRight: { kind: 'button', index: 5 }, // R2 (PS2 DirectInput)
    flashlight: { kind: 'button', index: 11 }, // R3
    pause: { kind: 'button', index: 9 }, // Start
  };
}

export function createDefaultGamepadDirections(): GamepadDirectionsConfig {
  return {
    moveX: { axisIndex: 0, invert: false, restOffset: 0 },
    moveY: { axisIndex: 1, invert: false, restOffset: 0 },
    lookX: { axisIndex: 2, invert: false, restOffset: 0 },
    lookY: { axisIndex: 3, invert: false, restOffset: 0 },
  };
}

export function createDefaultHudLayout(): HudLayoutConfig {
  const base = (): HudElementTransform => ({ offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
  return {
    topLeft: base(),
    topRight: base(),
    bottomLeft: base(),
    bottomRight: base(),
    touchTopBar: base(),
    touchJoystick: base(),
    touchFire: base(),
    touchAim: base(),
    touchLean: base(),
    touchLeanLock: base(),
    touchFlashlight: base(),
    touchReload: base(),
    touchCrouch: base(),
    touchProne: base(),
    touchJump: base(),
  };
}

export function createDefaultControlSettings(): ControlSettings {
  return {
    sensitivity: createDefaultSensitivityConfig(),
    keyBindings: createDefaultKeyBindings(),
    gamepadBindings: createDefaultGamepadBindings(),
    gamepadDirections: createDefaultGamepadDirections(),
    gamepadEnabled: true,
    gamepadIndex: null,
    hudLayout: createDefaultHudLayout(),
  };
}

const CONTROL_STORAGE_KEY = 'bodycam_control_settings_v1';

function normalizeGamepadBinding(
  raw: unknown,
  fallback: GamepadInputBinding
): GamepadInputBinding {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { kind: 'button', index: raw };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Partial<GamepadInputBinding>;
    if (obj.kind === 'none') return { kind: 'none' };
    if (obj.kind === 'button' && typeof obj.index === 'number' && Number.isFinite(obj.index)) {
      return { kind: 'button', index: obj.index };
    }
    if (
      obj.kind === 'axis' &&
      typeof obj.index === 'number' &&
      Number.isFinite(obj.index) &&
      (obj.dir === 1 || obj.dir === -1)
    ) {
      return {
        kind: 'axis',
        index: obj.index,
        dir: obj.dir,
        rest: typeof obj.rest === 'number' && Number.isFinite(obj.rest) ? obj.rest : 0,
      };
    }
    if (
      obj.kind === 'hat' &&
      typeof obj.index === 'number' &&
      Number.isFinite(obj.index) &&
      typeof obj.value === 'number' &&
      Number.isFinite(obj.value)
    ) {
      return {
        kind: 'hat',
        index: obj.index,
        value: obj.value,
        rest: typeof obj.rest === 'number' && Number.isFinite(obj.rest) ? obj.rest : 3.29,
      };
    }
  }
  return fallback;
}

function normalizeAxisBinding(
  raw: unknown,
  fallback: GamepadAxisBinding
): GamepadAxisBinding {
  if (raw && typeof raw === 'object') {
    const obj = raw as Partial<GamepadAxisBinding>;
    return {
      axisIndex:
        typeof obj.axisIndex === 'number' && Number.isFinite(obj.axisIndex)
          ? Math.max(0, Math.round(obj.axisIndex))
          : fallback.axisIndex,
      invert: typeof obj.invert === 'boolean' ? obj.invert : fallback.invert,
      restOffset:
        typeof obj.restOffset === 'number' && Number.isFinite(obj.restOffset)
          ? Math.max(-1, Math.min(1, obj.restOffset))
          : fallback.restOffset,
    };
  }
  return fallback;
}

export function getTargetGamepads(selectedIndex: number | null): Gamepad[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return [];
  }
  const pads = navigator.getGamepads();
  if (selectedIndex !== null && selectedIndex >= 0 && selectedIndex < pads.length) {
    const specific = pads[selectedIndex];
    return specific && specific.connected ? [specific] : [];
  }
  const result: Gamepad[] = [];
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p && p.connected) {
      result.push(p);
    }
  }
  return result;
}

export function readGamepadBindingStrength(
  pad: Gamepad,
  binding: GamepadInputBinding,
  deadzone = 0.14
): number {
  if (binding.kind === 'none') return 0;
  if (binding.kind === 'button') {
    if (binding.index < 0 || binding.index >= pad.buttons.length) return 0;
    const b = pad.buttons[binding.index];
    if (!b) return 0;
    if (b.value > 0.05) return Math.min(1, b.value);
    return b.pressed ? 1 : 0;
  }
  if (binding.kind === 'hat') {
    if (binding.index < 0 || binding.index >= pad.axes.length) return 0;
    const val = pad.axes[binding.index];
    if (val === undefined || Math.abs(val) > 1.15) return 0;
    return Math.abs(val - binding.value) <= 0.2 ? 1 : 0;
  }
  if (binding.index < 0 || binding.index >= pad.axes.length) return 0;
  const val = pad.axes[binding.index];
  if (val === undefined || Math.abs(val) > 1.25) return 0;

  if (Math.abs(binding.rest) >= 0.55) {
    const span = binding.dir > 0 ? 1 - binding.rest : binding.rest + 1;
    const progress = ((val - binding.rest) * binding.dir) / Math.max(0.5, span);
    const dz = deadzone * 0.5;
    if (progress <= dz) return 0;
    return Math.min(1, (progress - dz) / Math.max(0.1, 1 - dz));
  }

  const raw = (val - binding.rest) * binding.dir;
  if (raw <= deadzone) return 0;
  return Math.min(1, (raw - deadzone) / Math.max(0.1, 1 - deadzone));
}

export function readPadsBindingStrength(
  pads: Gamepad[],
  binding: GamepadInputBinding,
  deadzone = 0.14
): number {
  let max = 0;
  for (let i = 0; i < pads.length; i++) {
    const s = readGamepadBindingStrength(pads[i], binding, deadzone);
    if (s > max) max = s;
  }
  return max;
}

export function isGamepadBindingActive(
  pad: Gamepad,
  binding: GamepadInputBinding
): boolean {
  return readGamepadBindingStrength(pad, binding, 0.22) > 0.28;
}

export function isPadsBindingActive(
  pads: Gamepad[],
  binding: GamepadInputBinding
): boolean {
  for (let i = 0; i < pads.length; i++) {
    if (isGamepadBindingActive(pads[i], binding)) return true;
  }
  return false;
}

export function loadControlSettings(): ControlSettings {
  const defaults = createDefaultControlSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(CONTROL_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ControlSettings>;
    const hudLayout = createDefaultHudLayout();
    if (parsed.hudLayout) {
      (Object.keys(hudLayout) as HudElementId[]).forEach((id) => {
        const entry = parsed.hudLayout?.[id];
        if (entry && typeof entry === 'object') {
          hudLayout[id] = {
            offsetX: Number.isFinite(entry.offsetX) ? entry.offsetX : 0,
            offsetY: Number.isFinite(entry.offsetY) ? entry.offsetY : 0,
            scale: Number.isFinite(entry.scale) ? Math.max(0.55, Math.min(1.65, entry.scale)) : 1,
            opacity: Number.isFinite(entry.opacity) ? Math.max(0.15, Math.min(1, entry.opacity)) : 1,
          };
        }
      });
    }

    const gamepadBindings = createDefaultGamepadBindings();
    const rawBindings = parsed.gamepadBindings as Record<string, unknown> | undefined;
    if (rawBindings) {
      (Object.keys(gamepadBindings) as GamepadAction[]).forEach((act) => {
        const candidate = rawBindings[act];
        // Upgrade old optional 'none' movement slots from previous schema to default analog sticks
        if (
          (act === 'moveForward' || act === 'moveBackward' || act === 'moveLeft' || act === 'moveRight') &&
          !('lookUp' in rawBindings) &&
          candidate &&
          typeof candidate === 'object' &&
          (candidate as { kind?: string }).kind === 'none'
        ) {
          return;
        }
        gamepadBindings[act] = normalizeGamepadBinding(candidate, gamepadBindings[act]);
      });
    }

    const gamepadDirections = createDefaultGamepadDirections();
    if (parsed.gamepadDirections) {
      gamepadDirections.moveX = normalizeAxisBinding(
        parsed.gamepadDirections.moveX,
        gamepadDirections.moveX
      );
      gamepadDirections.moveY = normalizeAxisBinding(
        parsed.gamepadDirections.moveY,
        gamepadDirections.moveY
      );
      gamepadDirections.lookX = normalizeAxisBinding(
        parsed.gamepadDirections.lookX,
        gamepadDirections.lookX
      );
      gamepadDirections.lookY = normalizeAxisBinding(
        parsed.gamepadDirections.lookY,
        gamepadDirections.lookY
      );
    } else if (parsed.sensitivity?.gamepadInvertY) {
      gamepadDirections.lookY.invert = true;
    }

    const mergedSens = { ...defaults.sensitivity, ...(parsed.sensitivity ?? {}) };
    if (typeof parsed.sensitivity?.gamepadInvertY === 'boolean') {
      gamepadDirections.lookY.invert = parsed.sensitivity.gamepadInvertY;
    } else {
      mergedSens.gamepadInvertY = gamepadDirections.lookY.invert;
    }

    return {
      sensitivity: mergedSens,
      keyBindings: { ...defaults.keyBindings, ...(parsed.keyBindings ?? {}) },
      gamepadBindings,
      gamepadDirections,
      gamepadEnabled: typeof parsed.gamepadEnabled === 'boolean' ? parsed.gamepadEnabled : true,
      gamepadIndex:
        typeof parsed.gamepadIndex === 'number' && Number.isFinite(parsed.gamepadIndex)
          ? parsed.gamepadIndex
          : null,
      hudLayout,
    };
  } catch {
    return defaults;
  }
}

export function saveControlSettings(settings: ControlSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONTROL_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatInputCode(code: string): string {
  if (!code) return '---';
  if (code === 'Mouse0') return 'LMB (Botão Esq.)';
  if (code === 'Mouse1') return 'MMB (Botão Meio)';
  if (code === 'Mouse2') return 'RMB (Botão Dir.)';
  if (code === 'Mouse3') return 'Mouse 4';
  if (code === 'Mouse4') return 'Mouse 5';
  if (code === 'Space') return 'Space';
  if (code === 'ShiftLeft') return 'L-Shift';
  if (code === 'ShiftRight') return 'R-Shift';
  if (code === 'ControlLeft') return 'L-Ctrl';
  if (code === 'ControlRight') return 'R-Ctrl';
  if (code === 'AltLeft') return 'L-Alt';
  if (code === 'AltRight') return 'R-Alt';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

export function formatGamepadButton(btnIdx: number): string {
  if (btnIdx === 12) return 'Botão 12 (D-Pad ↑)';
  if (btnIdx === 13) return 'Botão 13 (D-Pad ↓)';
  if (btnIdx === 14) return 'Botão 14 (D-Pad ←)';
  if (btnIdx === 15) return 'Botão 15 (D-Pad →)';
  return `Botão ${btnIdx}`;
}

function formatHatValue(val: number): string {
  if (val < -0.85) return '↑';
  if (val < -0.55) return '↗';
  if (val < -0.28) return '→';
  if (val < 0.0) return '↘';
  if (val < 0.28) return '↓';
  if (val < 0.55) return '↙';
  if (val < 0.85) return '←';
  return '↖';
}

export function formatGamepadBinding(binding: GamepadInputBinding): string {
  if (binding.kind === 'none') return 'Nenhum';
  if (binding.kind === 'button') return formatGamepadButton(binding.index);
  if (binding.kind === 'hat') return `D-Pad Eixo ${binding.index} (${formatHatValue(binding.value)})`;
  return `Eixo ${binding.index} (${binding.dir > 0 ? '+' : '−'})`;
}

export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

export function createDefaultOpticsConfig(): OpticsConfig {
  const isTouch = detectTouchDevice();
  return {
    fovDegrees: 108,
    lensDistortion: 0.34,
    chromaticAberration: 0.48,
    sensorGrain: 0.38,
    vignette: 0.52,
    resolutionPreset: isTouch ? '720p' : 'native',
    graphicsQuality: isTouch ? 'medium' : 'high',
    shadowQuality: isTouch ? 'low' : 'high',
    lightingPreset: 'overcast',
    showReticle: false,
    audioEnabled: true,
    irNightMode: false,
    touchControls: isTouch,
    selectedWeapon: 'ak',
    tacticalDevice: 'flashlight',
  };
}

export const DEFAULT_OPTICS_CONFIG: OpticsConfig = createDefaultOpticsConfig();

const OPTICS_STORAGE_KEY = 'bodycam_optics_settings_v1';
const SCREEN_MODE_STORAGE_KEY = 'bodycam_screen_mode_v1';

const VALID_RESOLUTIONS: readonly ResolutionPreset[] = [
  '240p',
  '320p',
  '480p',
  '720p',
  '1080p',
  '1440p',
  '2160p',
  'native',
];
const VALID_GRAPHICS: readonly GraphicsQuality[] = [
  'performance',
  'low',
  'medium',
  'high',
  'ultra',
  'dlss5',
];
const VALID_SHADOWS: readonly ShadowQuality[] = ['off', 'low', 'high', 'ultra'];
const VALID_LIGHTING: readonly LightingPreset[] = ['overcast', 'dusk', 'night'];
const VALID_WEAPONS: readonly WeaponId[] = ['ak', 'glock', 'sniper', 'shotgun'];
const VALID_DEVICES: readonly TacticalDeviceMode[] = ['flashlight', 'laser'];

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : fallback;
}

function pickValid<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  return typeof val === 'string' && (allowed as readonly string[]).includes(val) ? (val as T) : fallback;
}

export function loadOpticsConfig(): OpticsConfig {
  const defaults = createDefaultOpticsConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(OPTICS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<OpticsConfig>;
    return {
      fovDegrees: clampNum(parsed.fovDegrees, defaults.fovDegrees, 70, 130),
      lensDistortion: clampNum(parsed.lensDistortion, defaults.lensDistortion, 0, 0.55),
      chromaticAberration: clampNum(parsed.chromaticAberration, defaults.chromaticAberration, 0, 1),
      sensorGrain: clampNum(parsed.sensorGrain, defaults.sensorGrain, 0, 1),
      vignette: clampNum(parsed.vignette, defaults.vignette, 0, 1),
      resolutionPreset: pickValid(parsed.resolutionPreset, VALID_RESOLUTIONS, defaults.resolutionPreset),
      graphicsQuality: pickValid(parsed.graphicsQuality, VALID_GRAPHICS, defaults.graphicsQuality),
      shadowQuality: pickValid(parsed.shadowQuality, VALID_SHADOWS, defaults.shadowQuality),
      lightingPreset: pickValid(parsed.lightingPreset, VALID_LIGHTING, defaults.lightingPreset),
      showReticle: typeof parsed.showReticle === 'boolean' ? parsed.showReticle : defaults.showReticle,
      audioEnabled: typeof parsed.audioEnabled === 'boolean' ? parsed.audioEnabled : defaults.audioEnabled,
      irNightMode: typeof parsed.irNightMode === 'boolean' ? parsed.irNightMode : defaults.irNightMode,
      touchControls: typeof parsed.touchControls === 'boolean' ? parsed.touchControls : defaults.touchControls,
      selectedWeapon: pickValid(parsed.selectedWeapon, VALID_WEAPONS, defaults.selectedWeapon),
      tacticalDevice: pickValid(parsed.tacticalDevice, VALID_DEVICES, defaults.tacticalDevice),
    };
  } catch {
    return defaults;
  }
}

export function saveOpticsConfig(optics: OpticsConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OPTICS_STORAGE_KEY, JSON.stringify(optics));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadScreenMode(): ScreenDisplayMode {
  if (typeof window === 'undefined') return 'normal';
  try {
    const raw = window.localStorage.getItem(SCREEN_MODE_STORAGE_KEY);
    return raw === 'square' ? 'square' : 'normal';
  } catch {
    return 'normal';
  }
}

export function saveScreenMode(mode: ScreenDisplayMode): void {
  if (typeof window === 'undefined' || mode === 'fullscreen') return;
  try {
    window.localStorage.setItem(SCREEN_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

export type TrainingTargetMode = 'plates' | 'bots' | 'both';
export type TrainingBotStance = 'standing' | 'crouching' | 'prone';
export type TrainingHealthMode = 'standard' | 'infinite' | 'custom';

export interface TrainingConfig {
  targetMode: TrainingTargetMode;
  botStance: TrainingBotStance;
  botHealthMode: TrainingHealthMode;
  botCustomHealth: number;
  playerHealthMode: TrainingHealthMode;
  playerCustomHealth: number;
  botsShootBack: boolean;
  botCount: number;
}

const TRAINING_CONFIG_STORAGE_KEY = 'bodycam_training_config_v1';
const VALID_TRAINING_TARGETS: readonly TrainingTargetMode[] = ['plates', 'bots', 'both'];
const VALID_TRAINING_STANCES: readonly TrainingBotStance[] = ['standing', 'crouching', 'prone'];
const VALID_TRAINING_HEALTH: readonly TrainingHealthMode[] = ['standard', 'infinite', 'custom'];

export function createDefaultTrainingConfig(): TrainingConfig {
  return {
    targetMode: 'both',
    botStance: 'standing',
    botHealthMode: 'standard',
    botCustomHealth: 250,
    playerHealthMode: 'standard',
    playerCustomHealth: 200,
    botsShootBack: false,
    botCount: 4,
  };
}

export function loadTrainingConfig(): TrainingConfig {
  const defaults = createDefaultTrainingConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(TRAINING_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<TrainingConfig>;
    return {
      targetMode: pickValid(parsed.targetMode, VALID_TRAINING_TARGETS, defaults.targetMode),
      botStance: pickValid(parsed.botStance, VALID_TRAINING_STANCES, defaults.botStance),
      botHealthMode: pickValid(parsed.botHealthMode, VALID_TRAINING_HEALTH, defaults.botHealthMode),
      botCustomHealth: Math.round(clampNum(parsed.botCustomHealth, defaults.botCustomHealth, 20, 1000)),
      playerHealthMode: pickValid(
        parsed.playerHealthMode,
        VALID_TRAINING_HEALTH,
        defaults.playerHealthMode
      ),
      playerCustomHealth: Math.round(
        clampNum(parsed.playerCustomHealth, defaults.playerCustomHealth, 20, 1000)
      ),
      botsShootBack:
        typeof parsed.botsShootBack === 'boolean' ? parsed.botsShootBack : defaults.botsShootBack,
      botCount: Math.round(clampNum(parsed.botCount, defaults.botCount, 1, 6)),
    };
  } catch {
    return defaults;
  }
}

export function saveTrainingConfig(cfg: TrainingConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TRAINING_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

const SELECTED_MAP_STORAGE_KEY = 'bodycam_selected_map_v1';

export function loadSelectedMap(): MapId {
  if (typeof window === 'undefined') return 'favela';
  try {
    const raw = window.localStorage.getItem(SELECTED_MAP_STORAGE_KEY);
    if (raw === 'trenches' || raw === 'favela') return raw;
    return 'favela';
  } catch {
    return 'favela';
  }
}

export function saveSelectedMap(mapId: MapId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SELECTED_MAP_STORAGE_KEY, mapId);
  } catch {
    // Ignore storage quota errors
  }
}

