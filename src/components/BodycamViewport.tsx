import { useEffect, useRef, useState } from 'react';
import { Engine, Scene, SceneInstrumentation } from '@babylonjs/core';
import { ProceduralAudio } from '../audio/proceduralAudio';
import { createBodycamPostProcess } from '../engine/bodycamShader';
import { createPlayerController, type PlayerControllerHandle } from '../engine/playerController';
import { createSoldierSystem, type SoldierSystemHandle } from '../engine/soldierSystem';
import { buildTrenchWorld, type TrenchWorld } from '../engine/trenchWorld';
import type { OpticsConfig, ResolutionPreset, TelemetryState } from '../types/bodycam';

const RESOLUTION_SHORT_SIDE: Record<Exclude<ResolutionPreset, 'native'>, number> = {
  '240p': 240,
  '320p': 320,
  '480p': 480,
  '720p': 720,
  '1080p': 1080,
  '1440p': 1440,
  '2160p': 2160,
};

function computeHardwareScalingLevel(
  engine: Engine,
  canvas: HTMLCanvasElement,
  preset: ResolutionPreset
): number {
  const cssW = Math.max(1, canvas.clientWidth || window.innerWidth || 1280);
  const cssH = Math.max(1, canvas.clientHeight || window.innerHeight || 720);
  const maxTex = Math.min(4096, engine.getCaps().maxTextureSize || 4096);
  const maxSide = Math.max(cssW, cssH);

  let level: number;
  if (preset === 'native') {
    const dpr = Math.min(2.5, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    level = 1 / dpr;
  } else {
    const targetShort = RESOLUTION_SHORT_SIDE[preset];
    const currentShort = Math.max(1, Math.min(cssW, cssH));
    level = currentShort / targetShort;
  }

  if (maxSide / level > maxTex) {
    level = maxSide / maxTex;
  }
  return Math.max(0.18, Math.min(8.0, level));
}

interface BodycamViewportProps {
  optics: OpticsConfig;
  isLocked: boolean;
  onLockChange: (locked: boolean) => void;
  onTelemetry: (telemetry: TelemetryState) => void;
  onSoldierLoadState?: (state: 'loading' | 'ready' | 'error') => void;
  resetSignal: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  controllerRef: React.MutableRefObject<PlayerControllerHandle | null>;
  reticleRef?: React.RefObject<HTMLDivElement | null>;
}

export function BodycamViewport({
  optics,
  isLocked,
  onLockChange,
  onTelemetry,
  onSoldierLoadState,
  resetSignal,
  canvasRef,
  controllerRef,
  reticleRef,
}: BodycamViewportProps) {
  const [contextError, setContextError] = useState<string | null>(null);
  const opticsRef = useRef<OpticsConfig>(optics);
  const onSoldierLoadStateRef = useRef(onSoldierLoadState);
  const reticleRefHolder = useRef(reticleRef);
  reticleRefHolder.current = reticleRef;
  const worldRef = useRef<TrenchWorld | null>(null);
  const playerRef = useRef<PlayerControllerHandle | null>(null);
  const soldierSystemRef = useRef<SoldierSystemHandle | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const audioRef = useRef<ProceduralAudio | null>(null);
  const prevLightingPresetRef = useRef(optics.lightingPreset);

  useEffect(() => {
    onSoldierLoadStateRef.current = onSoldierLoadState;
  }, [onSoldierLoadState]);

  useEffect(() => {
    if (playerRef.current) {
      playerRef.current.setPointerLocked(isLocked);
    }
    if (isLocked && audioRef.current) {
      audioRef.current.unlock();
    }
  }, [isLocked]);

  useEffect(() => {
    opticsRef.current = optics;
    const prevPreset = prevLightingPresetRef.current;
    prevLightingPresetRef.current = optics.lightingPreset;
    if (worldRef.current) {
      worldRef.current.applyLightingPreset(optics.lightingPreset);
      worldRef.current.applyGraphicsQuality(optics.graphicsQuality, optics.shadowQuality);
    }
    if (optics.lightingPreset === 'night' && prevPreset !== 'night') {
      playerRef.current?.setFlashlight(true);
    }
    if (engineRef.current && canvasRef.current) {
      engineRef.current.setHardwareScalingLevel(
        computeHardwareScalingLevel(engineRef.current, canvasRef.current, optics.resolutionPreset)
      );
    }
    if (audioRef.current) {
      audioRef.current.setEnabled(optics.audioEnabled);
    }
    if (soldierSystemRef.current) {
      soldierSystemRef.current.setSelection(optics.selectedWeapon);
      soldierSystemRef.current.setNightMode(optics.lightingPreset === 'night');
    }
  }, [optics, canvasRef]);

  useEffect(() => {
    if (resetSignal > 0) {
      playerRef.current?.resetPosition();
      if (opticsRef.current.lightingPreset === 'night') {
        playerRef.current?.setFlashlight(true);
      }
      soldierSystemRef.current?.resetCombat();
    }
  }, [resetSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let engine: Engine;
    try {
      engine = new Engine(canvas, false, {
        preserveDrawingBuffer: false,
        stencil: false,
        antialias: false,
        powerPreference: 'high-performance',
        doNotHandleContextLost: false,
      });
    } catch {
      setContextError('WebGL2 hardware acceleration is unavailable in this browser context.');
      return;
    }

    engineRef.current = engine;
    engine.setHardwareScalingLevel(
      computeHardwareScalingLevel(engine, canvas, opticsRef.current.resolutionPreset)
    );

    const scene = new Scene(engine);
    scene.autoClear = true;
    scene.blockMaterialDirtyMechanism = false;
    scene.pointerMovePredicate = () => false;
    scene.pointerDownPredicate = () => false;
    scene.pointerUpPredicate = () => false;
    scene.spritesEnabled = false;
    scene.probesEnabled = false;
    scene.lensFlaresEnabled = false;
    scene.proceduralTexturesEnabled = false;
    scene.physicsEnabled = false;
    scene.audioEnabled = false;

    const instrumentation = new SceneInstrumentation(scene);
    instrumentation.captureActiveMeshesEvaluationTime = false;
    instrumentation.captureRenderTargetsRenderTime = false;

    const audio = new ProceduralAudio();
    audio.setEnabled(opticsRef.current.audioEnabled);
    audioRef.current = audio;

    const world = buildTrenchWorld(scene);
    world.applyLightingPreset(opticsRef.current.lightingPreset);
    world.applyGraphicsQuality(opticsRef.current.graphicsQuality, opticsRef.current.shadowQuality);
    worldRef.current = world;

    const player = createPlayerController(scene, world, audio, opticsRef.current);
    playerRef.current = player;
    controllerRef.current = player;

    onSoldierLoadStateRef.current?.('loading');
    const soldierSystem = createSoldierSystem(
      scene,
      world,
      audio,
      opticsRef.current.selectedWeapon,
      (state) => onSoldierLoadStateRef.current?.(state),
      {
        onPlayerHit: (damage, fromX, fromZ) => player.applyIncomingHit(damage, fromX, fromZ),
        onPlayerSuppression: (amount) => player.applySuppression(amount),
        onPlayerRecoil: (pitchKick, yawKick, rollKick, climbFraction) =>
          player.addWeaponRecoil(pitchKick, yawKick, rollKick, climbFraction),
        onPlayerFlashlightPose: (pos, dir) => player.setFlashlightTransform(pos, dir),
      }
    );
    soldierSystem.setNightMode(opticsRef.current.lightingPreset === 'night');
    soldierSystemRef.current = soldierSystem;
    if (opticsRef.current.lightingPreset === 'night') {
      player.setFlashlight(true);
    }
    player.setReloadHandler(() => soldierSystem.triggerReload());

    const postProcess = createBodycamPostProcess(player.camera, scene, opticsRef.current);

    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === canvas;
      if (player.isDeadState() && !locked) {
        // Keep active KIA screen visible without re-opening optics overlay until Redeploy
        player.setPointerLocked(false);
        return;
      }
      player.setPointerLocked(locked);
      onLockChange(locked);
      if (locked) {
        audio.unlock();
      }
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextError('WebGL rendering context lost. Attempting recovery...');
    };

    const handleContextRestored = () => {
      setContextError(null);
    };

    document.addEventListener('pointerlockchange', handlePointerLockChange);
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    const handleResize = () => {
      engine.setHardwareScalingLevel(
        computeHardwareScalingLevel(engine, canvas, opticsRef.current.resolutionPreset)
      );
      engine.resize();
    };
    window.addEventListener('resize', handleResize);

    let lastTime = performance.now();
    let elapsedSec = 0;
    let lastHudUpdate = 0;
    let prevDead = false;

    engine.runRenderLoop(() => {
      const now = performance.now();
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      elapsedSec += Math.min(dt, 0.05);

      player.setDynamicObstacles(soldierSystem.getDynamicObstacles());
      player.setCombatStats(soldierSystem.getCombatTelemetry());

      const { telemetry, impactBlur, damageShader, suppressionShader } = player.update(
        dt,
        elapsedSec,
        opticsRef.current
      );
      const bodyState = player.getBodyState();
      world.update(elapsedSec);
      const faceBlurs = soldierSystem.update(
        dt,
        elapsedSec,
        bodyState,
        player.camera,
        player.wantsFire(),
        player.hasBufferedShotTap(),
        () => player.consumeBufferedShotTap()
      );
      postProcess.update(
        elapsedSec,
        impactBlur,
        opticsRef.current,
        faceBlurs,
        damageShader,
        suppressionShader
      );

      const reticleEl = reticleRefHolder.current?.current;
      if (reticleEl && !bodyState.isAiming && !bodyState.isDead) {
        const aspect = Math.max(0.25, engine.getRenderWidth() / Math.max(1, engine.getRenderHeight()));
        const fy = 1 / Math.tan(player.camera.fov * 0.5);
        const fx = fy / aspect;
        const fpCosP = Math.cos(bodyState.freeAimPitch);
        const lx = fpCosP * Math.sin(bodyState.freeAimYaw);
        const ly = -Math.sin(bodyState.freeAimPitch);
        const lz = Math.max(0.1, fpCosP * Math.cos(bodyState.freeAimYaw));
        const scX = (lx / lz) * fx * 0.5;
        const scY = (ly / lz) * fy * 0.5;

        const k = opticsRef.current.lensDistortion;
        const edgeScale = 1 / (1 + k * (0.25 * aspect * aspect + 0.25) * 0.42);
        const s = Math.hypot(scX * aspect, scY);
        let factor = edgeScale;
        if (k > 0.0001 && s > 1e-5) {
          let r = s / edgeScale;
          for (let it = 0; it < 4; it++) {
            const r2 = r * r;
            const poly = (1 + k * r2 + 0.35 * k * r2 * r2) * edgeScale;
            const dPoly = (1 + 3 * k * r2 + 1.75 * k * r2 * r2) * edgeScale;
            r -= (r * poly - s) / Math.max(1e-4, dPoly);
          }
          const r2 = r * r;
          factor = (1 + k * r2 + 0.35 * k * r2 * r2) * edgeScale;
        }
        reticleEl.style.left = `${(0.5 + scX / factor) * 100}%`;
        reticleEl.style.top = `${(0.5 - scY / factor) * 100}%`;
      }

      scene.render();

      if (now - lastHudUpdate >= 100 || telemetry.isDead !== prevDead) {
        lastHudUpdate = now;
        prevDead = telemetry.isDead;
        telemetry.drawCalls = instrumentation.drawCallsCounter.current;
        onTelemetry(telemetry);
      }
    });

    return () => {
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      engine.stopRenderLoop();
      postProcess.dispose();
      soldierSystem.dispose();
      player.dispose();
      world.dispose();
      audio.dispose();
      instrumentation.dispose();
      scene.dispose();
      engine.dispose();
      engineRef.current = null;
      soldierSystemRef.current = null;
      worldRef.current = null;
      playerRef.current = null;
      controllerRef.current = null;
      audioRef.current = null;
    };
  }, [canvasRef, controllerRef, onLockChange, onTelemetry]);

  if (contextError) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-zinc-950 p-6">
        <div className="max-w-md border border-white/10 bg-zinc-900 p-6 text-zinc-200 rounded-lg">
          <h2 className="text-base font-semibold text-white mb-2">Renderer Interrupted</h2>
          <p className="text-sm text-zinc-400 leading-relaxed">{contextError}</p>
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      aria-label="Bodycam 3D Simulation Viewport"
      onClick={() => {
        const canvas = canvasRef.current;
        if (!canvas || !isLocked || opticsRef.current.touchControls) return;
        if (document.pointerLockElement !== canvas) {
          try {
            const p = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {
            // Stay in drag-look fallback
          }
        }
      }}
      className="block w-full h-full outline-none cursor-crosshair touch-none"
    />
  );
}
