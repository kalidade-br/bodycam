import { RenderTargetTexture, Scene } from '@babylonjs/core';
import type { GraphicsQuality, ShadowQuality } from '../types/bodycam';

export type FramePressureLevel = 0 | 1 | 2 | 3;

export interface PerfThrottleState {
  pressureLevel: FramePressureLevel;
  avgFrameMs: number;
  shadowRefreshRate: number;
  npcFarIkStride: number;
  npcFarIkDistSq: number;
  maxSmokePuffs: number;
  frameIndex: number;
}

export interface PerformanceOptimizerHandle {
  recordFrame: (rawFrameMs: number, quality: GraphicsQuality, shadowQuality: ShadowQuality) => boolean;
  getState: () => Readonly<PerfThrottleState>;
  cleanCachedMemory: () => void;
}

const SHADOW_REFRESH_BY_LEVEL: readonly number[] = [1, 2, 3, 4];
const FAR_IK_STRIDE_BY_LEVEL: readonly number[] = [1, 2, 3, 4];
const FAR_IK_DIST_SQ_BY_LEVEL: readonly number[] = [30 * 30, 22 * 22, 15 * 15, 10 * 10];
const MAX_SMOKE_BY_LEVEL: readonly number[] = [48, 38, 28, 20];

const UP_THRESHOLDS_MS: readonly number[] = [19.5, 28.5, 42.0];
const DOWN_THRESHOLDS_MS: readonly number[] = [15.8, 23.0, 34.0];

export function applySceneFastDefaults(scene: Scene): void {
  scene.collisionsEnabled = false;
  scene.physicsEnabled = false;
  scene.skipPointerMovePicking = true;
  scene.constantlyUpdateMeshUnderPointer = false;
  scene.skipFrustumClipping = false;
  scene.autoClear = true;
  scene.autoClearDepthAndStencil = true;
  scene.blockMaterialDirtyMechanism = false;
  scene.lightsEnabled = true;
}

export function createPerformanceOptimizer(scene: Scene, isMobile: boolean): PerformanceOptimizerHandle {
  const state: PerfThrottleState = {
    pressureLevel: isMobile ? 1 : 0,
    avgFrameMs: isMobile ? 22 : 16.6,
    shadowRefreshRate: isMobile ? 3 : 1,
    npcFarIkStride: isMobile ? 2 : 1,
    npcFarIkDistSq: isMobile ? 22 * 22 : 30 * 30,
    maxSmokePuffs: isMobile ? 36 : 48,
    frameIndex: 0,
  };

  let holdTimerMs = 0;
  let lastAppliedShadowRefresh = -1;
  let lastShadowQuality: ShadowQuality | null = null;
  let lastGraphicsQuality: GraphicsQuality | null = null;
  let warmupFrames = 24;

  const syncShadowRefreshRates = (targetRate: number, shadowQuality: ShadowQuality) => {
    if (shadowQuality === 'off') {
      targetRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    }
    if (lastAppliedShadowRefresh === targetRate && lastShadowQuality === shadowQuality) return;
    lastAppliedShadowRefresh = targetRate;
    lastShadowQuality = shadowQuality;
    const lights = scene.lights;
    for (let i = 0; i < lights.length; i++) {
      const sg = lights[i].getShadowGenerator();
      if (!sg) continue;
      const sMap = sg.getShadowMap();
      if (sMap && sMap.refreshRate !== targetRate) {
        sMap.refreshRate = targetRate;
      }
    }
  };

  const applyLevel = (
    level: FramePressureLevel,
    quality: GraphicsQuality,
    shadowQuality: ShadowQuality
  ) => {
    state.pressureLevel = level;
    const baseShadowRate =
      shadowQuality === 'off'
        ? RenderTargetTexture.REFRESHRATE_RENDER_ONCE
        : quality === 'performance' || shadowQuality === 'low'
          ? isMobile
            ? 3
            : 2
          : isMobile
            ? 3
            : 1;
    const desiredShadowRate =
      shadowQuality === 'off'
        ? RenderTargetTexture.REFRESHRATE_RENDER_ONCE
        : Math.max(baseShadowRate, SHADOW_REFRESH_BY_LEVEL[level]);
    state.shadowRefreshRate = desiredShadowRate;
    state.npcFarIkStride = Math.max(isMobile ? 2 : 1, FAR_IK_STRIDE_BY_LEVEL[level]);
    state.npcFarIkDistSq = FAR_IK_DIST_SQ_BY_LEVEL[level];
    state.maxSmokePuffs = isMobile ? Math.min(36, MAX_SMOKE_BY_LEVEL[level]) : MAX_SMOKE_BY_LEVEL[level];
    syncShadowRefreshRates(desiredShadowRate, shadowQuality);
  };

  return {
    recordFrame(rawFrameMs: number, quality: GraphicsQuality, shadowQuality: ShadowQuality): boolean {
      state.frameIndex = (state.frameIndex + 1) | 0;
      const qualityChanged = quality !== lastGraphicsQuality || shadowQuality !== lastShadowQuality;
      if (qualityChanged) {
        lastGraphicsQuality = quality;
        applyLevel(state.pressureLevel, quality, shadowQuality);
      }

      // Ignore boot spikes & tab-background stalls
      if (warmupFrames > 0) {
        warmupFrames--;
        if (qualityChanged) return true;
        return false;
      }
      const clampedMs = Math.max(2, Math.min(120, rawFrameMs));
      const alpha = clampedMs > state.avgFrameMs ? 0.14 : 0.05;
      state.avgFrameMs += (clampedMs - state.avgFrameMs) * alpha;
      holdTimerMs += clampedMs;

      // Evaluate transitions with hysteresis so visuals & cadence stay rock-steady
      if (holdTimerMs < 480) {
        return qualityChanged;
      }

      const cur = state.pressureLevel;
      let next: FramePressureLevel = cur;
      if (cur < 3 && state.avgFrameMs > UP_THRESHOLDS_MS[cur]) {
        next = (cur + 1) as FramePressureLevel;
      } else if (cur > 0 && state.avgFrameMs < DOWN_THRESHOLDS_MS[cur - 1] && holdTimerMs > 1800) {
        next = (cur - 1) as FramePressureLevel;
      }

      if (next !== cur) {
        holdTimerMs = 0;
        applyLevel(next, quality, shadowQuality);
        return true;
      }
      if (holdTimerMs > 3000) holdTimerMs = 1800;
      return qualityChanged;
    },
    getState() {
      return state;
    },
    cleanCachedMemory() {
      try {
        scene.cleanCachedTextureBuffer();
      } catch {
        // Ignore if engine does not expose cache cleanup
      }
    },
  };
}
