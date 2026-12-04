export type LightingPreset = 'overcast' | 'dusk' | 'night';

export type WeaponId = 'ak' | 'glock';

export const ENEMY_MODEL_URL = '/soldado/2.glb';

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

export type ResolutionPreset =
  | '240p'
  | '320p'
  | '480p'
  | '720p'
  | '1080p'
  | '1440p'
  | '2160p'
  | 'native';

export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra' | 'dlss5';

export type ShadowQuality = 'off' | 'low' | 'high' | 'ultra';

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
  };
}

export const DEFAULT_OPTICS_CONFIG: OpticsConfig = createDefaultOpticsConfig();
