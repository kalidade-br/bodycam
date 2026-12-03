import { useEffect, useRef, useState } from 'react';
import { Engine, Scene, SceneInstrumentation } from '@babylonjs/core';
import { ProceduralAudio } from '../audio/proceduralAudio';
import { createBodycamPostProcess } from '../engine/bodycamShader';
import { createPlayerController, type PlayerControllerHandle } from '../engine/playerController';
import { createSoldierSystem, type SoldierSystemHandle } from '../engine/soldierSystem';
import { buildTrenchWorld, type TrenchWorld } from '../engine/trenchWorld';
import type { OpticsConfig, TelemetryState } from '../types/bodycam';

interface BodycamViewportProps {
  optics: OpticsConfig;
  isLocked: boolean;
  onLockChange: (locked: boolean) => void;
  onTelemetry: (telemetry: TelemetryState) => void;
  onSoldierLoadState?: (state: 'loading' | 'ready' | 'error') => void;
  resetSignal: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  controllerRef: React.MutableRefObject<PlayerControllerHandle | null>;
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
}: BodycamViewportProps) {
  const [contextError, setContextError] = useState<string | null>(null);
  const opticsRef = useRef<OpticsConfig>(optics);
  const onSoldierLoadStateRef = useRef(onSoldierLoadState);
  const worldRef = useRef<TrenchWorld | null>(null);
  const playerRef = useRef<PlayerControllerHandle | null>(null);
  const soldierSystemRef = useRef<SoldierSystemHandle | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const audioRef = useRef<ProceduralAudio | null>(null);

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
    if (worldRef.current) {
      worldRef.current.applyLightingPreset(optics.lightingPreset);
    }
    if (engineRef.current) {
      engineRef.current.setHardwareScalingLevel(1 / optics.resolutionScale);
    }
    if (audioRef.current) {
      audioRef.current.setEnabled(optics.audioEnabled);
    }
    if (soldierSystemRef.current) {
      soldierSystemRef.current.setSelection(optics.selectedWeapon);
    }
  }, [optics]);

  useEffect(() => {
    if (resetSignal > 0) {
      playerRef.current?.resetPosition();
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
    engine.setHardwareScalingLevel(1 / opticsRef.current.resolutionScale);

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
      }
    );
    soldierSystemRef.current = soldierSystem;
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
      world.update(elapsedSec);
      const faceBlurs = soldierSystem.update(
        dt,
        elapsedSec,
        player.getBodyState(),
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
