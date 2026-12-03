export type LightingPreset = 'overcast' | 'dusk' | 'night';

export type WeaponId = 'ak' | 'glock';

export const ENEMY_MODEL_URL = 'https://kalidade-br.github.io/bodycam/soldado/1.glb';

export interface WeaponProfile {
  id: WeaponId;
  name: string;
  url: string;
}

export const WEAPON_PROFILES: WeaponProfile[] = [
  {
    id: 'ak',
    name: 'AK-74',
    url: 'https://kalidade-br.github.io/bodycam/soldado/ak.glb',
  },
  {
    id: 'glock',
    name: 'Glock 19',
    url: 'https://kalidade-br.github.io/bodycam/soldado/glock.glb',
  },
];

export type MovementStance =
  | 'IDLE'
  | 'WALK'
  | 'TACTICAL'
  | 'SPRINT'
  | 'CROUCH'
  | 'SLIDE'
  | 'AIRBORNE';

export interface OpticsConfig {
  fovDegrees: number;
  lensDistortion: number; // 0.0 to 0.55
  chromaticAberration: number; // 0.0 to 1.0
  sensorGrain: number; // 0.0 to 1.0
  vignette: number; // 0.0 to 1.0
  resolutionScale: number; // 0.75 | 1.0 | 1.25
  lightingPreset: LightingPreset;
  showReticle: boolean;
  audioEnabled: boolean;
  irNightMode: boolean;
  touchControls: boolean;
  selectedWeapon: WeaponId;
}

export interface FaceBlurBox {
  u: number;
  v: number;
  u2?: number;
  v2?: number;
  radius: number;
  radius2?: number;
  active: number; // 0 = off, 1 = face privacy blur, 2 = full-body soft graphic blur
  strength?: number; // 0.0 to 1.0 distance-attenuated opacity/spread factor
}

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
  ammo: number;
  maxAmmo: number;
  isReloading: boolean;
  isAiming: boolean;
  playerHp: number; // 0 to 100
  isDead: boolean;
  friendlyFireTimer: number;
  enemiesRemaining: number;
  alliesRemaining: number;
}

export interface VirtualInputState {
  moveX: number; // -1 (left) to 1 (right)
  moveY: number; // -1 (back) to 1 (forward)
  sprint: boolean;
  lean: number; // -1 (left), 0 (center), 1 (right)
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
  return {
    fovDegrees: 108,
    lensDistortion: 0.34,
    chromaticAberration: 0.48,
    sensorGrain: 0.38,
    vignette: 0.52,
    resolutionScale: detectTouchDevice() ? 0.75 : 1.0,
    lightingPreset: 'overcast',
    showReticle: true,
    audioEnabled: true,
    irNightMode: false,
    touchControls: detectTouchDevice(),
    selectedWeapon: 'ak',
  };
}

export const DEFAULT_OPTICS_CONFIG: OpticsConfig = createDefaultOpticsConfig();
