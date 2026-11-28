export type LightingPreset = 'overcast' | 'dusk' | 'night';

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
  };
}

export const DEFAULT_OPTICS_CONFIG: OpticsConfig = createDefaultOpticsConfig();
