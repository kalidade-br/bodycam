import { Engine, Scene, SceneInstrumentation } from '@babylonjs/core';
import { useEffect, useRef } from 'react';
import { ProceduralAudio } from '../audio/proceduralAudio';
import { createBodycamPostProcess, type BodycamPostProcessHandle } from '../engine/bodycamShader';
import { createPlayerController, type PlayerControllerHandle } from '../engine/playerController';
import {
  createSoldierSystem,
  type SoldierAssetProgressSnapshot,
  type SoldierSystemHandle,
} from '../engine/soldierSystem';
import { buildTrenchWorld, type TrenchWorld } from '../engine/trenchWorld';
import type {
  BootLoadProgress,
  ControlSettings,
  OpticsConfig,
  ResolutionPreset,
  TelemetryState,
} from '../types/bodycam';

interface BodycamViewportProps {
  optics: OpticsConfig;
  controls: ControlSettings;
  isLocked: boolean;
  onLockChange: (locked: boolean) => void;
  onTelemetry: (telemetry: TelemetryState) => void;
  onSoldierLoadState: (state: 'loading' | 'ready' | 'error') => void;
  onBootProgress?: (progress: BootLoadProgress) => void;
  onToggleWeapon: () => void;
  onOpenMenu: () => void;
  resetSignal: number;
  retryLoadSignal?: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  controllerRef: React.RefObject<PlayerControllerHandle | null>;
  reticleRef: React.RefObject<HTMLDivElement | null>;
}

const RESOLUTION_SHORT_PX: Record<Exclude<ResolutionPreset, 'native'>, number> = {
  '240p': 240,
  '320p': 320,
  '480p': 480,
  '720p': 720,
  '1080p': 1080,
  '1440p': 1440,
  '2160p': 2160,
};

function computeHardwareScalingLevel(preset: ResolutionPreset): number {
  if (typeof window === 'undefined') return 1;
  if (preset === 'native') {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    return 1 / dpr;
  }
  const shortPx = RESOLUTION_SHORT_PX[preset];
  const cssShort = Math.max(1, Math.min(window.innerWidth, window.innerHeight));
  return Math.max(0.35, Math.min(4.0, cssShort / shortPx));
}

export function BodycamViewport({
  optics,
  controls,
  isLocked,
  onLockChange,
  onTelemetry,
  onSoldierLoadState,
  onBootProgress,
  onToggleWeapon,
  onOpenMenu,
  resetSignal,
  retryLoadSignal = 0,
  canvasRef,
  controllerRef,
  reticleRef,
}: BodycamViewportProps) {
  const opticsRef = useRef<OpticsConfig>(optics);
  const controlsRef = useRef<ControlSettings>(controls);
  const isLockedRef = useRef<boolean>(isLocked);
  const onLockChangeRef = useRef(onLockChange);
  const onTelemetryRef = useRef(onTelemetry);
  const onSoldierLoadStateRef = useRef(onSoldierLoadState);
  const onBootProgressRef = useRef(onBootProgress);
  const onToggleWeaponRef = useRef(onToggleWeapon);
  const onOpenMenuRef = useRef(onOpenMenu);

  opticsRef.current = optics;
  controlsRef.current = controls;
  isLockedRef.current = isLocked;
  onLockChangeRef.current = onLockChange;
  onTelemetryRef.current = onTelemetry;
  onSoldierLoadStateRef.current = onSoldierLoadState;
  onBootProgressRef.current = onBootProgress;
  onToggleWeaponRef.current = onToggleWeapon;
  onOpenMenuRef.current = onOpenMenu;

  const engineRef = useRef<Engine | null>(null);
  const worldRef = useRef<TrenchWorld | null>(null);
  const audioRef = useRef<ProceduralAudio | null>(null);
  const soldiersRef = useRef<SoldierSystemHandle | null>(null);
  const postProcessRef = useRef<BodycamPostProcessHandle | null>(null);
  const wasPointerLockedRef = useRef(false);
  const lastResetSignalRef = useRef(resetSignal);
  const lastRetryLoadSignalRef = useRef(retryLoadSignal);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new Engine(
      canvas,
      true,
      {
        preserveDrawingBuffer: false,
        stencil: true,
        antialias: true,
        powerPreference: 'high-performance',
      },
      true
    );
    engine.setHardwareScalingLevel(computeHardwareScalingLevel(opticsRef.current.resolutionPreset));

    const scene = new Scene(engine);
    const instrumentation = new SceneInstrumentation(scene);
    instrumentation.captureFrameTime = false;
    instrumentation.captureRenderTime = false;
    instrumentation.captureInterFrameTime = false;
    instrumentation.captureActiveMeshesEvaluationTime = false;

    const world = buildTrenchWorld(scene);
    const audio = new ProceduralAudio();
    audio.setEnabled(opticsRef.current.audioEnabled);

    const controller = createPlayerController(
      scene,
      world,
      audio,
      opticsRef.current,
      controlsRef.current
    );
    controller.setPointerLocked(isLockedRef.current);

    let effectDisposed = false;
    let worldReady = false;
    let audioReady = false;
    let shadersReady = false;
    let shaderWarmupStarted = false;
    let maxReportedPercent = 4;
    let soldierSnap: SoldierAssetProgressSnapshot = {
      enemies: 'loading',
      ak: 'loading',
      glock: 'loading',
      enemiesProgress: 0,
      akProgress: 0,
      glockProgress: 0,
      actorsBuilt: false,
    };

    const emitBootProgress = () => {
      if (effectDisposed) return;
      const hasError =
        soldierSnap.enemies === 'error' ||
        soldierSnap.ak === 'error' ||
        soldierSnap.glock === 'error';

      const rawPercent =
        (worldReady ? 10 : 3) +
        (audioReady ? 10 : 2) +
        (soldierSnap.enemies === 'ready' ? 20 : soldierSnap.enemiesProgress * 19) +
        (soldierSnap.ak === 'ready' ? 25 : soldierSnap.akProgress * 24) +
        (soldierSnap.glock === 'ready' ? 25 : soldierSnap.glockProgress * 24) +
        (shadersReady ? 10 : shaderWarmupStarted ? 5 : 0);

      const ready =
        worldReady &&
        audioReady &&
        soldierSnap.enemies === 'ready' &&
        soldierSnap.ak === 'ready' &&
        soldierSnap.glock === 'ready' &&
        soldierSnap.actorsBuilt &&
        shadersReady;

      const percent = ready
        ? 100
        : Math.min(99, Math.max(maxReportedPercent, Math.round(rawPercent)));
      maxReportedPercent = percent;

      let stageLabel = 'Inicializando simulação tática 3D...';
      if (hasError) {
        stageLabel = 'Falha ao baixar modelos 3D — verifique a conexão e tente novamente';
      } else if (ready) {
        stageLabel = 'Todos os recursos prontos';
      } else if (!worldReady) {
        stageLabel = 'Carregando terreno, trincheiras e iluminação...';
      } else if (soldierSnap.enemies !== 'ready') {
        stageLabel = 'Carregando soldados inimigos 3D...';
      } else if (soldierSnap.ak !== 'ready' || soldierSnap.glock !== 'ready') {
        stageLabel = 'Carregando armamentos 3D (AK-74 e Glock 19)...';
      } else if (!audioReady) {
        stageLabel = 'Carregando efeitos sonoros táticos...';
      } else if (!shadersReady) {
        stageLabel = 'Compilando shaders e preparando cena 3D...';
      }

      onBootProgressRef.current?.({
        ready,
        hasError,
        percent,
        stageLabel,
        stages: {
          world: worldReady ? 'ready' : 'loading',
          audio: audioReady ? 'ready' : 'loading',
          enemies: soldierSnap.enemies,
          ak: soldierSnap.ak,
          glock: soldierSnap.glock,
          shaders: shadersReady ? 'ready' : 'loading',
        },
      });
    };

    const maybeStartShaderWarmup = () => {
      if (
        effectDisposed ||
        shaderWarmupStarted ||
        !worldReady ||
        !audioReady ||
        !soldierSnap.actorsBuilt ||
        soldierSnap.enemies !== 'ready' ||
        soldierSnap.ak !== 'ready' ||
        soldierSnap.glock !== 'ready'
      ) {
        return;
      }
      shaderWarmupStarted = true;
      emitBootProgress();

      const finishShaders = () => {
        if (effectDisposed || shadersReady) return;
        shadersReady = true;
        emitBootProgress();
      };

      const fallbackTimer = window.setTimeout(finishShaders, 3000);
      scene.executeWhenReady(() => {
        if (effectDisposed) {
          window.clearTimeout(fallbackTimer);
          return;
        }
        let frames = 0;
        const obs = scene.onAfterRenderObservable.add(() => {
          frames++;
          if (frames >= 2) {
            scene.onAfterRenderObservable.remove(obs);
            window.clearTimeout(fallbackTimer);
            finishShaders();
          }
        });
      });
    };

    emitBootProgress();

    const postProcess = createBodycamPostProcess(controller.camera, scene, opticsRef.current);
    const soldiers = createSoldierSystem(
      scene,
      world,
      audio,
      opticsRef.current.selectedWeapon,
      (state) => onSoldierLoadStateRef.current(state),
      {
        onPlayerHit: (damage, fromX, fromZ) => controller.applyIncomingHit(damage, fromX, fromZ),
        onPlayerSuppression: (amount) => controller.applySuppression(amount),
        onPlayerRecoil: (pitchKick, yawKick, rollKick, climbFraction) =>
          controller.addWeaponRecoil(pitchKick, yawKick, rollKick, climbFraction),
        onPlayerFlashlightPose: (pos, dir) => controller.setFlashlightTransform(pos, dir),
        onAssetProgress: (snap) => {
          soldierSnap = snap;
          emitBootProgress();
          maybeStartShaderWarmup();
        },
      }
    );

    void world.whenReady().then(() => {
      if (effectDisposed) return;
      worldReady = true;
      emitBootProgress();
      maybeStartShaderWarmup();
    });

    void audio.whenSamplesPrefetched().then(() => {
      if (effectDisposed) return;
      audioReady = true;
      emitBootProgress();
      maybeStartShaderWarmup();
    });

    controller.setReloadHandler(() => soldiers.triggerReload());
    controller.setWeaponSwitchHandler(() => onToggleWeaponRef.current());
    controller.setPauseHandler(() => onOpenMenuRef.current());
    world.applyLightingPreset(opticsRef.current.lightingPreset);
    world.applyGraphicsQuality(opticsRef.current.graphicsQuality, opticsRef.current.shadowQuality);
    soldiers.setNightMode(opticsRef.current.lightingPreset === 'night');

    engineRef.current = engine;
    worldRef.current = world;
    audioRef.current = audio;
    controllerRef.current = controller;
    soldiersRef.current = soldiers;
    postProcessRef.current = postProcess;

    let lastTimeMs = performance.now();
    let elapsedSec = 0;
    let telemetryTimer = 0;

    const onPointerLockChange = () => {
      const lockedToCanvas = document.pointerLockElement === canvas;
      if (lockedToCanvas) {
        wasPointerLockedRef.current = true;
        if (!isLockedRef.current) {
          onLockChangeRef.current(true);
        }
      } else if (wasPointerLockedRef.current) {
        wasPointerLockedRef.current = false;
        if (isLockedRef.current && !opticsRef.current.touchControls) {
          onLockChangeRef.current(false);
        }
      }
    };

    const onResize = () => {
      engine.setHardwareScalingLevel(computeHardwareScalingLevel(opticsRef.current.resolutionPreset));
      engine.resize();
    };

    const onWebglContextLost = (event: Event) => {
      event.preventDefault();
    };
    const onWebglContextRestored = () => {
      engine.resize();
    };

    canvas.addEventListener('webglcontextlost', onWebglContextLost);
    canvas.addEventListener('webglcontextrestored', onWebglContextRestored);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('resize', onResize);

    engine.runRenderLoop(() => {
      const nowMs = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTimeMs) / 1000));
      lastTimeMs = nowMs;
      elapsedSec += dt;

      const currentOptics = opticsRef.current;

      controller.setDynamicObstacles(soldiers.getDynamicObstacles());
      controller.setCombatStats(soldiers.getCombatTelemetry());

      const { telemetry, impactBlur, damageShader, suppressionShader } = controller.update(
        dt,
        elapsedSec,
        currentOptics
      );

      world.update(elapsedSec);

      const bodyState = controller.getBodyState();
      const faceBlurs = soldiers.update(
        dt,
        elapsedSec,
        bodyState,
        controller.camera,
        controller.wantsFire(),
        controller.hasBufferedShotTap(),
        () => controller.consumeBufferedShotTap()
      );

      postProcess.update(
        elapsedSec,
        impactBlur,
        currentOptics,
        faceBlurs,
        damageShader,
        suppressionShader
      );

      if (reticleRef.current && currentOptics.showReticle && !bodyState.isAiming && !bodyState.isDead) {
        const w = Math.max(1, engine.getRenderWidth());
        const h = Math.max(1, engine.getRenderHeight());
        const aspect = w / h;
        const tanHalfFov = Math.tan(controller.camera.fov * 0.5);
        const cosP = Math.cos(bodyState.freeAimPitch);
        const dx = Math.sin(bodyState.freeAimYaw) * cosP;
        const dy = -Math.sin(bodyState.freeAimPitch);
        const dz = Math.max(0.05, Math.cos(bodyState.freeAimYaw) * cosP);
        const ndcX = dx / dz / (tanHalfFov * aspect);
        const ndcY = dy / dz / tanHalfFov;
        const u = Math.max(0.1, Math.min(0.9, 0.5 + 0.5 * ndcX));
        const v = Math.max(0.1, Math.min(0.9, 0.5 - 0.5 * ndcY));
        reticleRef.current.style.left = `${(u * 100).toFixed(2)}%`;
        reticleRef.current.style.top = `${(v * 100).toFixed(2)}%`;
      }

      scene.render();

      telemetryTimer += dt;
      if (telemetryTimer >= 0.065) {
        telemetryTimer = 0;
        onTelemetryRef.current({
          ...telemetry,
          drawCalls: instrumentation.drawCallsCounter.current,
        });
      }
    });

    return () => {
      effectDisposed = true;
      canvas.removeEventListener('webglcontextlost', onWebglContextLost);
      canvas.removeEventListener('webglcontextrestored', onWebglContextRestored);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('resize', onResize);
      engine.stopRenderLoop();
      soldiers.dispose();
      postProcess.dispose();
      controller.dispose();
      world.dispose();
      audio.dispose();
      instrumentation.dispose();
      scene.dispose();
      engine.dispose();
      engineRef.current = null;
      worldRef.current = null;
      audioRef.current = null;
      controllerRef.current = null;
      soldiersRef.current = null;
      postProcessRef.current = null;
    };
  }, [canvasRef, controllerRef, reticleRef]);

  useEffect(() => {
    controllerRef.current?.setPointerLocked(isLocked);
    if (isLocked) {
      audioRef.current?.unlock();
    }
  }, [isLocked, controllerRef]);

  useEffect(() => {
    controllerRef.current?.setControlSettings(controls);
  }, [controls, controllerRef]);

  useEffect(() => {
    audioRef.current?.setEnabled(optics.audioEnabled);
  }, [optics.audioEnabled]);

  useEffect(() => {
    worldRef.current?.applyLightingPreset(optics.lightingPreset);
    soldiersRef.current?.setNightMode(optics.lightingPreset === 'night');
  }, [optics.lightingPreset]);

  useEffect(() => {
    worldRef.current?.applyGraphicsQuality(optics.graphicsQuality, optics.shadowQuality);
  }, [optics.graphicsQuality, optics.shadowQuality]);

  useEffect(() => {
    soldiersRef.current?.setSelection(optics.selectedWeapon);
  }, [optics.selectedWeapon]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setHardwareScalingLevel(computeHardwareScalingLevel(optics.resolutionPreset));
    engine.resize();
  }, [optics.resolutionPreset]);

  useEffect(() => {
    if (resetSignal === lastResetSignalRef.current) return;
    lastResetSignalRef.current = resetSignal;
    controllerRef.current?.resetPosition();
    soldiersRef.current?.resetCombat();
  }, [resetSignal, controllerRef]);

  useEffect(() => {
    if (retryLoadSignal === lastRetryLoadSignalRef.current) return;
    lastRetryLoadSignalRef.current = retryLoadSignal;
    soldiersRef.current?.retryLoad();
  }, [retryLoadSignal]);

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      className="block w-full h-full outline-none touch-none"
      aria-label="Bodycam 3D Tactical Simulation Viewport"
    />
  );
}
