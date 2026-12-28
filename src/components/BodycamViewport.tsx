import { Engine, Scene, SceneInstrumentation, Vector3 } from '@babylonjs/core';
import { useEffect, useRef } from 'react';
import { ProceduralAudio } from '../audio/proceduralAudio';
import { createBodycamPostProcess, type BodycamPostProcessHandle } from '../engine/bodycamShader';
import { createGrenadeSystem, type GrenadeSystemHandle } from '../engine/grenadeSystem';
import {
  applySceneFastDefaults,
  createPerformanceOptimizer,
} from '../engine/performanceOptimizer';
import { createPlayerController, type PlayerControllerHandle } from '../engine/playerController';
import {
  createRagdollPhysicsManager,
  type RagdollPhysicsManager,
} from '../engine/ragdollPhysics';
import {
  createSoldierSystem,
  type SoldierAssetProgressSnapshot,
  type SoldierSystemHandle,
} from '../engine/soldierSystem';
import { buildTrainingRangeWorld } from '../engine/trainingRangeWorld';
import { buildTrenchWorld, type TrenchWorld, type VegetationPusher } from '../engine/trenchWorld';
import {
  createDefaultTrainingConfig,
  type BootLoadProgress,
  type ControlSettings,
  type OpticsConfig,
  type PlayerHitZone,
  type ResolutionPreset,
  type TabletScreenProjection,
  type TelemetryState,
  type TrainingConfig,
  type WeaponId,
} from '../types/bodycam';
import type { MultiplayerClient } from '../net/multiplayerClient';
import type { GameMode, RemotePlayerSnapshot } from '../types/multiplayer';

export interface TabletInteractionBridge {
  setPointer: (u: number, v: number, active: boolean) => void;
  triggerTap: (u: number, v: number, isAction?: boolean) => void;
}

export interface TrainingViewportBridge {
  pickupBenchWeapon: () => boolean;
  resetRange: () => void;
}

export interface MultiplayerViewportBridge {
  syncRemotePlayers: (players: RemotePlayerSnapshot[], localPlayerId: string | null) => void;
  triggerRemoteFire: (
    playerId: string,
    weaponId: WeaponId,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ) => void;
  triggerRemoteDamaged: (
    targetId: string,
    hp: number,
    hitZone: PlayerHitZone,
    hx: number,
    hy: number,
    hz: number,
    attackerX: number,
    attackerZ: number,
    isHelmet: boolean
  ) => void;
  triggerRemoteKilled: (
    victimId: string,
    killerX: number,
    killerZ: number,
    hitZone: PlayerHitZone,
    hx: number,
    hy: number,
    hz: number,
    headshot: boolean
  ) => void;
  triggerRemoteRespawn: (
    playerId: string,
    x: number,
    y: number,
    z: number,
    yaw: number,
    weaponId: WeaponId
  ) => void;
  applyLocalIncomingHit: (
    damage: number,
    fromX: number,
    fromZ: number,
    hitZone: PlayerHitZone,
    weaponId: WeaponId,
    serverHp: number
  ) => void;
  respawnLocalPlayer: (x: number, z: number, yaw: number, hp: number) => void;
  resetLocalMatchLoadout: (x: number, z: number, yaw: number) => void;
  markLocalDead: () => void;
}

interface BodycamViewportProps {
  optics: OpticsConfig;
  controls: ControlSettings;
  isLocked: boolean;
  isMenuOpen: boolean;
  gameMode?: GameMode;
  trainingConfig?: TrainingConfig;
  trainingBridgeRef?: React.RefObject<TrainingViewportBridge | null>;
  multiplayerClientRef?: React.RefObject<MultiplayerClient | null>;
  multiplayerBridgeRef?: React.RefObject<MultiplayerViewportBridge | null>;
  onLockChange: (locked: boolean) => void;
  onTelemetry: (telemetry: TelemetryState) => void;
  onSoldierLoadState: (state: 'loading' | 'ready' | 'error') => void;
  onBootProgress?: (progress: BootLoadProgress) => void;
  onTabletProjectionFrame?: (projection: TabletScreenProjection | null) => void;
  tabletBridgeRef?: React.RefObject<TabletInteractionBridge | null>;
  onToggleWeapon: () => void;
  onSelectWeapon?: (weaponId: WeaponId) => void;
  onOpenMenu: () => void;
  resetSignal: number;
  retryLoadSignal?: number;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  controllerRef: React.RefObject<PlayerControllerHandle | null>;
  reticleRef: React.RefObject<HTMLDivElement | null>;
  magCheckRef: React.RefObject<HTMLDivElement | null>;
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

function computeHardwareScalingLevel(
  preset: ResolutionPreset,
  canvas?: HTMLCanvasElement | null
): number {
  if (typeof window === 'undefined') return 1;
  if (preset === 'native') {
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    return 1 / dpr;
  }
  const shortPx = RESOLUTION_SHORT_PX[preset];
  const cssW = canvas?.clientWidth || window.innerWidth;
  const cssH = canvas?.clientHeight || window.innerHeight;
  const cssShort = Math.max(1, Math.min(cssW, cssH));
  return Math.max(0.35, Math.min(4.0, cssShort / shortPx));
}

export function BodycamViewport({
  optics,
  controls,
  isLocked,
  isMenuOpen,
  gameMode = 'normal',
  trainingConfig,
  trainingBridgeRef,
  multiplayerClientRef,
  multiplayerBridgeRef,
  onLockChange,
  onTelemetry,
  onSoldierLoadState,
  onBootProgress,
  onTabletProjectionFrame,
  tabletBridgeRef,
  onToggleWeapon,
  onSelectWeapon,
  onOpenMenu,
  resetSignal,
  retryLoadSignal = 0,
  canvasRef,
  controllerRef,
  reticleRef,
  magCheckRef,
}: BodycamViewportProps) {
  const opticsRef = useRef<OpticsConfig>(optics);
  const controlsRef = useRef<ControlSettings>(controls);
  const isLockedRef = useRef<boolean>(isLocked);
  const isMenuOpenRef = useRef<boolean>(isMenuOpen);
  const gameModeRef = useRef<GameMode>(gameMode);
  const trainingConfigRef = useRef<TrainingConfig>(trainingConfig ?? createDefaultTrainingConfig());
  const onLockChangeRef = useRef(onLockChange);
  const onTelemetryRef = useRef(onTelemetry);
  const onSoldierLoadStateRef = useRef(onSoldierLoadState);
  const onBootProgressRef = useRef(onBootProgress);
  const onTabletProjectionFrameRef = useRef(onTabletProjectionFrame);
  const onToggleWeaponRef = useRef(onToggleWeapon);
  const onSelectWeaponRef = useRef(onSelectWeapon);
  const onOpenMenuRef = useRef(onOpenMenu);

  opticsRef.current = optics;
  controlsRef.current = controls;
  isLockedRef.current = isLocked;
  isMenuOpenRef.current = isMenuOpen;
  gameModeRef.current = gameMode;
  trainingConfigRef.current = trainingConfig ?? createDefaultTrainingConfig();
  onLockChangeRef.current = onLockChange;
  onTelemetryRef.current = onTelemetry;
  onSoldierLoadStateRef.current = onSoldierLoadState;
  onBootProgressRef.current = onBootProgress;
  onTabletProjectionFrameRef.current = onTabletProjectionFrame;
  onToggleWeaponRef.current = onToggleWeapon;
  onSelectWeaponRef.current = onSelectWeapon;
  onOpenMenuRef.current = onOpenMenu;

  const engineRef = useRef<Engine | null>(null);
  const worldRef = useRef<TrenchWorld | null>(null);
  const audioRef = useRef<ProceduralAudio | null>(null);
  const soldiersRef = useRef<SoldierSystemHandle | null>(null);
  const grenadeSystemRef = useRef<GrenadeSystemHandle | null>(null);
  const ragdollPhysicsRef = useRef<RagdollPhysicsManager | null>(null);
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
    // Avoid WebGL2 "VERTEX shader uniform block count exceeds GL_MAX_VERTEX_UNIFORM_BUFFERS (12)"
    // when PBR materials bind Scene + Material + Mesh + multiple Light UBOs simultaneously.
    const rawGl = (engine as unknown as { _gl?: WebGL2RenderingContext })._gl;
    if (rawGl && engine.webGLVersion >= 2 && typeof rawGl.getParameter === 'function') {
      const maxVertUbo = Number(rawGl.getParameter(rawGl.MAX_VERTEX_UNIFORM_BLOCKS) || 0);
      const maxFragUbo = Number(rawGl.getParameter(rawGl.MAX_FRAGMENT_UNIFORM_BLOCKS) || 0);
      if ((maxVertUbo > 0 && maxVertUbo <= 14) || (maxFragUbo > 0 && maxFragUbo <= 14)) {
        engine.disableUniformBuffers = true;
      }
    }
    engine.setHardwareScalingLevel(
      computeHardwareScalingLevel(opticsRef.current.resolutionPreset, canvas)
    );

    const scene = new Scene(engine, {
      useGeometryUniqueIdsMap: true,
      useMaterialMeshMap: true,
      useClonedMeshMap: true,
    });
    applySceneFastDefaults(scene);
    const isMobilePerf =
      typeof navigator !== 'undefined' &&
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    const perfOptimizer = createPerformanceOptimizer(scene, isMobilePerf);
    const instrumentation = new SceneInstrumentation(scene);
    instrumentation.captureFrameTime = false;
    instrumentation.captureRenderTime = false;
    instrumentation.captureInterFrameTime = false;
    instrumentation.captureActiveMeshesEvaluationTime = false;

    const isMp = gameModeRef.current === 'multiplayer';
    const isTraining = gameModeRef.current === 'training';
    const isZombies = gameModeRef.current === 'zombies';
    const world = isTraining ? buildTrainingRangeWorld(scene) : buildTrenchWorld(scene);
    if (!isTraining && 'setZombieMood' in world) {
      world.setZombieMood(isZombies);
    }
    const audio = new ProceduralAudio();
    audio.setEnabled(opticsRef.current.audioEnabled);
    audio.setZombieAudioMode(isZombies);

    const controller = createPlayerController(
      scene,
      world,
      audio,
      opticsRef.current,
      controlsRef.current,
      isMp,
      isTraining
    );
    controller.setPointerLocked(isLockedRef.current);
    if (isTraining) {
      controller.setPlayerHealthConfig(
        trainingConfigRef.current.playerHealthMode,
        trainingConfigRef.current.playerCustomHealth
      );
    }

    let effectDisposed = false;
    let worldReady = false;
    let audioReady = false;
    let physicsReady = false;
    let shadersReady = false;
    let shaderWarmupStarted = false;
    let maxReportedPercent = 4;
    let soldierSnap: SoldierAssetProgressSnapshot = {
      enemies: 'loading',
      ak: 'loading',
      glock: 'loading',
      sniper: 'loading',
      shotgun: 'loading',
      tablet: 'loading',
      enemiesProgress: 0,
      akProgress: 0,
      glockProgress: 0,
      sniperProgress: 0,
      shotgunProgress: 0,
      tabletProgress: 0,
      actorsBuilt: false,
    };

    const emitBootProgress = () => {
      if (effectDisposed) return;
      const hasError =
        soldierSnap.enemies === 'error' ||
        soldierSnap.ak === 'error' ||
        soldierSnap.glock === 'error' ||
        soldierSnap.sniper === 'error' ||
        soldierSnap.shotgun === 'error' ||
        soldierSnap.tablet === 'error';

      const rawPercent =
        (worldReady ? 6 : 2) +
        (audioReady ? 4 : 1) +
        (physicsReady ? 6 : 1) +
        (soldierSnap.enemies === 'ready' ? 14 : soldierSnap.enemiesProgress * 13) +
        (soldierSnap.ak === 'ready' ? 14 : soldierSnap.akProgress * 13) +
        (soldierSnap.glock === 'ready' ? 13 : soldierSnap.glockProgress * 12) +
        (soldierSnap.sniper === 'ready' ? 12 : soldierSnap.sniperProgress * 11) +
        (soldierSnap.shotgun === 'ready' ? 12 : soldierSnap.shotgunProgress * 11) +
        (soldierSnap.tablet === 'ready' ? 9 : soldierSnap.tabletProgress * 8) +
        (shadersReady ? 10 : shaderWarmupStarted ? 5 : 0);

      const ready =
        worldReady &&
        audioReady &&
        physicsReady &&
        soldierSnap.enemies === 'ready' &&
        soldierSnap.ak === 'ready' &&
        soldierSnap.glock === 'ready' &&
        soldierSnap.sniper === 'ready' &&
        soldierSnap.shotgun === 'ready' &&
        soldierSnap.tablet === 'ready' &&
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
      } else if (
        soldierSnap.ak !== 'ready' ||
        soldierSnap.glock !== 'ready' ||
        soldierSnap.sniper !== 'ready' ||
        soldierSnap.shotgun !== 'ready'
      ) {
        stageLabel =
          'Carregando armamentos 3D (AK-74, Glock 19, M24 Sniper e Remington 870)...';
      } else if (soldierSnap.tablet !== 'ready') {
        stageLabel = 'Carregando tablet tático 3D e interface...';
      } else if (!audioReady) {
        stageLabel = 'Carregando efeitos sonoros táticos...';
      } else if (!physicsReady) {
        stageLabel = 'Inicializando motor de física Havok 3D...';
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
          sniper: soldierSnap.sniper,
          shotgun: soldierSnap.shotgun,
          tablet: soldierSnap.tablet,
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
        !physicsReady ||
        !soldierSnap.actorsBuilt ||
        soldierSnap.enemies !== 'ready' ||
        soldierSnap.ak !== 'ready' ||
        soldierSnap.glock !== 'ready' ||
        soldierSnap.sniper !== 'ready' ||
        soldierSnap.shotgun !== 'ready' ||
        soldierSnap.tablet !== 'ready'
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
        multiplayerMode: isMp,
        trainingMode: isTraining,
        zombieMode: isZombies,
        onZombieWaveResupply: (healHp) => {
          controller.healPlayer(healHp);
        },
        initialTrainingConfig: trainingConfigRef.current,
        onBenchWeaponPickup: (weaponId) => {
          onSelectWeaponRef.current?.(weaponId);
        },
        onLocalFire: (weaponId, ox, oy, oz, dx, dy, dz) => {
          multiplayerClientRef?.current?.sendFire(weaponId, ox, oy, oz, dx, dy, dz);
        },
        onRemotePlayerHit: (hit) => {
          multiplayerClientRef?.current?.sendHit(hit);
        },
        onPlayerHit: (damage, fromX, fromZ, hitZone, weaponId) =>
          controller.applyIncomingHit(damage, fromX, fromZ, hitZone, weaponId),
        onPlayerSuppression: (amount) => controller.applySuppression(amount),
        onPlayerRecoil: (pitchKick, yawKick, rollKick, climbFraction) =>
          controller.addWeaponRecoil(pitchKick, yawKick, rollKick, climbFraction),
        onCameraHandAdjust: () => controller.triggerCameraHandAdjust(),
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
      if (!isMp && !isTraining) {
        controller.resetPosition();
      }
      emitBootProgress();
      maybeStartShaderWarmup();
      perfOptimizer.cleanCachedMemory();

      void createRagdollPhysicsManager(scene, world)
        .then((mgr) => {
          if (effectDisposed) {
            mgr.dispose();
            return;
          }
          ragdollPhysicsRef.current = mgr;
          soldiers.setRagdollPhysics(mgr);
          physicsReady = true;
          emitBootProgress();
          maybeStartShaderWarmup();
        })
        .catch((err) => {
          console.error('[BodycamViewport] Havok physics init failed:', err);
          if (effectDisposed) return;
          physicsReady = true;
          emitBootProgress();
          maybeStartShaderWarmup();
        });
    });

    void audio.whenSamplesPrefetched().then(() => {
      if (effectDisposed) return;
      audioReady = true;
      emitBootProgress();
      maybeStartShaderWarmup();
    });

    controller.setReloadHandler(() => soldiers.triggerReload());
    controller.setMagCheckHandler((holding) => soldiers.setMagCheckHeld(holding));
    controller.setWeaponSwitchHandler(() => onToggleWeaponRef.current());
    controller.setPauseHandler(() => onOpenMenuRef.current());
    controller.setInteractHandler(() => soldiers.pickupNearbyBenchWeapon());
    const grenadeSystem: GrenadeSystemHandle = createGrenadeSystem(scene, world, audio, {
      onEnemyGrenadeAlert: (gx, gy, gz, radiusM) =>
        soldiers.alertBotsToGrenade(gx, gy, gz, radiusM),
      onExplode: (bx, by, bz, radiusM, maxDamage) =>
        soldiers.applyGrenadeExplosion(bx, by, bz, radiusM, maxDamage),
      onPlayerBlast: (bx, by, bz, damage, shakePower) =>
        controller.applyExplosionImpulse(bx, by, bz, damage, shakePower),
      onThrowPoseUpdate: (pose) => soldiers.setGrenadeThrowPose(pose),
      getPalmAttach: (outPos, outFwd, outUp) =>
        soldiers.getGrenadePalmWorldTransform(outPos, outFwd, outUp),
    });
    grenadeSystemRef.current = grenadeSystem;
    controller.setGrenadeHandler(() => grenadeSystem.tryThrowGrenade());
    controller.setSlidePullHandlers({
      tryBeginAtPoint: soldiers.tryBeginGlockSlidePullAtScreenPoint,
      startKeyHold: soldiers.beginGlockSlidePullKeyHold,
      drag: soldiers.dragGlockSlidePull,
      end: soldiers.endGlockSlidePull,
      toggleInspect: soldiers.toggleWeaponInspect,
      setInspect: soldiers.setWeaponInspect,
    });
    world.applyLightingPreset(opticsRef.current.lightingPreset);
    world.applyGraphicsQuality(opticsRef.current.graphicsQuality, opticsRef.current.shadowQuality);
    soldiers.setGraphicsQuality(opticsRef.current.graphicsQuality);
    soldiers.setNightMode(opticsRef.current.lightingPreset === 'night');
    soldiers.setTacticalDevice(opticsRef.current.tacticalDevice);
    soldiers.setMenuOpen(isMenuOpenRef.current);

    if (tabletBridgeRef) {
      tabletBridgeRef.current = {
        setPointer: (u, v, active) => soldiers.setTabletPointer(u, v, active),
        triggerTap: (u, v, isAction) => soldiers.triggerTabletTap(u, v, isAction),
      };
    }

    if (trainingBridgeRef) {
      trainingBridgeRef.current = {
        pickupBenchWeapon: () => soldiers.pickupNearbyBenchWeapon(),
        resetRange: () => {
          soldiers.resetTrainingRange();
          controller.resetPosition();
        },
      };
    }

    let mpPoseSendTimer = 0;
    let mpPoseHeartbeatTimer = 0;
    let lastMpPoseKey = '';
    let lastMpPoseX = Number.NaN;
    let lastMpPoseY = Number.NaN;
    let lastMpPoseZ = Number.NaN;
    let lastMpPoseYaw = Number.NaN;
    let lastMpPosePitch = Number.NaN;
    let lastMpPoseLean = Number.NaN;
    const round2 = (v: number) => Math.round(v * 100) / 100;
    const round3 = (v: number) => Math.round(v * 1000) / 1000;

    if (multiplayerBridgeRef) {
      multiplayerBridgeRef.current = {
        syncRemotePlayers: (players, localPlayerId) =>
          soldiers.syncRemotePlayers(players, localPlayerId),
        triggerRemoteFire: (playerId, weaponId, ox, oy, oz, dx, dy, dz) =>
          soldiers.triggerRemoteFire(playerId, weaponId, ox, oy, oz, dx, dy, dz),
        triggerRemoteDamaged: (targetId, hp, hitZone, hx, hy, hz, attackerX, attackerZ, isHelmet) =>
          soldiers.triggerRemoteDamaged(
            targetId,
            hp,
            hitZone,
            hx,
            hy,
            hz,
            attackerX,
            attackerZ,
            isHelmet
          ),
        triggerRemoteKilled: (victimId, killerX, killerZ, hitZone, hx, hy, hz, headshot) =>
          soldiers.triggerRemoteKilled(victimId, killerX, killerZ, hitZone, hx, hy, hz, headshot),
        triggerRemoteRespawn: (playerId, x, y, z, yaw, weaponId) =>
          soldiers.triggerRemoteRespawn(playerId, x, y, z, yaw, weaponId),
        applyLocalIncomingHit: (damage, fromX, fromZ, hitZone, weaponId, serverHp) => {
          const safeDmg = Math.max(1, damage);
          controller.setAuthoritativeHp(Math.max(safeDmg, serverHp + safeDmg));
          controller.applyIncomingHit(safeDmg, fromX, fromZ, hitZone, weaponId);
          controller.setAuthoritativeHp(serverHp);
        },
        respawnLocalPlayer: (x, z, yaw, hp) => {
          controller.teleportTo(x, z, yaw);
          controller.setAuthoritativeHp(hp);
          soldiers.resetLocalCombatLoadout();
          mpPoseSendTimer = 1;
          lastMpPoseKey = '';
        },
        resetLocalMatchLoadout: (x, z, yaw) => {
          world.resetDestructibles();
          controller.teleportTo(x, z, yaw);
          controller.setAuthoritativeHp(100);
          soldiers.resetLocalCombatLoadout();
          mpPoseSendTimer = 1;
          lastMpPoseKey = '';
        },
        markLocalDead: () => {
          controller.setAuthoritativeHp(0);
        },
      };
    }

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
      engine.setHardwareScalingLevel(
        computeHardwareScalingLevel(opticsRef.current.resolutionPreset, canvas)
      );
      engine.resize();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            onResize();
          })
        : null;
    resizeObserver?.observe(canvas);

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

    const tabletBounds: [number, number, number, number] = [0, 0, 0, 0];
    let wasTabletProjVisible = false;
    let wasCheckingMag = false;
    let lastReticleLeft = '';
    let lastReticleTop = '';
    let lastMagLeft = '';
    let lastMagTop = '';
    const _audioFwd = new Vector3(0, 0, 1);
    const _audioUp = new Vector3(0, 1, 0);
    const _vegPushers: VegetationPusher[] = [];
    let _prevPlayerX = 0;
    let _prevPlayerZ = 0;
    let _hasPrevPlayerPos = false;

    engine.runRenderLoop(() => {
      const nowMs = performance.now();
      const rawFrameMs = nowMs - lastTimeMs;
      const dt = Math.min(0.05, Math.max(0.001, rawFrameMs / 1000));
      lastTimeMs = nowMs;
      elapsedSec += dt;

      const currentOptics = opticsRef.current;

      if (
        perfOptimizer.recordFrame(
          rawFrameMs,
          currentOptics.graphicsQuality,
          currentOptics.shadowQuality
        )
      ) {
        const ps = perfOptimizer.getState();
        soldiers.setPerfThrottle?.(ps.npcFarIkStride, ps.npcFarIkDistSq);
        grenadeSystem.setMaxSmokePuffs?.(ps.maxSmokePuffs);
      }

      const combatTelemetry = soldiers.getCombatTelemetry();
      combatTelemetry.grenades = grenadeSystem.getGrenadeCount();
      combatTelemetry.isThrowingGrenade = grenadeSystem.isThrowing();
      const dynObstacles = soldiers.getDynamicObstacles();
      controller.setDynamicObstacles(dynObstacles);
      controller.setCombatStats(combatTelemetry);

      const {
        telemetry,
        impactBlur,
        damageShader,
        suppressionShader,
        deathBlurShader,
        eyelidCloseShader,
      } = controller.update(dt, elapsedSec, currentOptics);

      const cam = controller.camera;
      cam.getDirectionToRef(Vector3.Forward(), _audioFwd);
      cam.getDirectionToRef(Vector3.Up(), _audioUp);
      audio.updateListener(cam.position, _audioFwd, _audioUp);

      const bodyState = controller.getBodyState();
      if (world.setVegetationPushers) {
        let pCount = 0;
        if (!bodyState.isDead) {
          const pvx = _hasPrevPlayerPos ? (bodyState.x - _prevPlayerX) / dt : 0;
          const pvz = _hasPrevPlayerPos ? (bodyState.z - _prevPlayerZ) / dt : 0;
          _prevPlayerX = bodyState.x;
          _prevPlayerZ = bodyState.z;
          _hasPrevPlayerPos = true;
          let slot = _vegPushers[pCount];
          if (!slot) {
            slot = { x: 0, y: 0, z: 0, radius: 0.44, height: 1.75, vx: 0, vz: 0 };
            _vegPushers.push(slot);
          }
          slot.x = bodyState.x;
          slot.y = bodyState.y;
          slot.z = bodyState.z;
          slot.radius = 0.44;
          slot.height = 1.75;
          slot.vx = pvx;
          slot.vz = pvz;
          pCount++;
        } else {
          _hasPrevPlayerPos = false;
        }
        for (let i = 0; i < dynObstacles.length; i++) {
          const o = dynObstacles[i];
          let slot = _vegPushers[pCount];
          if (!slot) {
            slot = { x: 0, y: 0, z: 0, radius: 0.4, height: 1.75, vx: 0, vz: 0 };
            _vegPushers.push(slot);
          }
          slot.x = o.x;
          slot.y = o.y;
          slot.z = o.z;
          slot.radius = Math.max(0.38, o.radius);
          slot.height = Math.max(1.0, o.height);
          slot.vx = 0;
          slot.vz = 0;
          pCount++;
        }
        _vegPushers.length = pCount;
        world.setVegetationPushers(_vegPushers);
      }

      world.update(elapsedSec, dt);
      const faceBlurs = soldiers.update(
        dt,
        elapsedSec,
        bodyState,
        controller.camera,
        controller.wantsFire(),
        controller.hasBufferedShotTap(),
        () => controller.consumeBufferedShotTap(),
        currentOptics.lensDistortion
      );
      grenadeSystem.update(dt, controller.camera, bodyState);

      if (isMp && multiplayerClientRef?.current?.localPlayerId && !bodyState.isDead) {
        mpPoseSendTimer += dt;
        mpPoseHeartbeatTimer += dt;
        const rx = round3(bodyState.x);
        const ry = round3(bodyState.y);
        const rz = round3(bodyState.z);
        const ryaw = round3(bodyState.yaw);
        const rpitch = round3(bodyState.pitch);
        const rlean = round2(bodyState.leanValue);
        const reloadFracRaw = combatTelemetry.isReloading
          ? combatTelemetry.reloadFrac ?? 0
          : combatTelemetry.isMagCheckBusy
            ? combatTelemetry.magCheckFrac ?? 0
            : 0;
        const discreteBits =
          (bodyState.isCrouching ? 1 : 0) |
          (bodyState.isProne ? 2 : 0) |
          (bodyState.isSliding ? 4 : 0) |
          (bodyState.flashlightOn ? 8 : 0) |
          (combatTelemetry.isReloading ? 16 : 0) |
          (combatTelemetry.isInspectingWeapon ? 32 : 0) |
          (combatTelemetry.isMagCheckBusy ? 64 : 0) |
          (combatTelemetry.isSlidePullBusy ? 128 : 0) |
          (bodyState.isAiming ? 256 : 0) |
          (bodyState.isAirborne ? 512 : 0) |
          (bodyState.isCrawling ? 1024 : 0);
        const discreteKey = `${currentOptics.selectedWeapon}|${currentOptics.tacticalDevice}|${discreteBits}`;
        const discreteChanged = discreteKey !== lastMpPoseKey;
        const moved =
          rx !== lastMpPoseX ||
          ry !== lastMpPoseY ||
          rz !== lastMpPoseZ ||
          ryaw !== lastMpPoseYaw ||
          rpitch !== lastMpPosePitch ||
          rlean !== lastMpPoseLean;
        const shouldSend =
          discreteChanged ||
          (mpPoseSendTimer >= 0.04 && moved) ||
          mpPoseHeartbeatTimer >= 0.25;
        if (shouldSend) {
          mpPoseSendTimer = 0;
          mpPoseHeartbeatTimer = 0;
          lastMpPoseKey = discreteKey;
          lastMpPoseX = rx;
          lastMpPoseY = ry;
          lastMpPoseZ = rz;
          lastMpPoseYaw = ryaw;
          lastMpPosePitch = rpitch;
          lastMpPoseLean = rlean;
          multiplayerClientRef.current.sendPoseState({
            x: rx,
            y: ry,
            z: rz,
            yaw: ryaw,
            pitch: rpitch,
            freeAimYaw: round3(bodyState.freeAimYaw),
            freeAimPitch: round3(bodyState.freeAimPitch),
            fwdSpeed: round2(bodyState.fwdSpeed),
            strafeSpeed: round2(bodyState.strafeSpeed),
            speedMs: round2(bodyState.speedMs),
            stridePhase: round2(bodyState.stridePhase),
            crawlDirFwd: round2(bodyState.crawlDirFwd),
            crawlDirStrafe: round2(bodyState.crawlDirStrafe),
            isCrouching: bodyState.isCrouching,
            isProne: bodyState.isProne,
            isCrawling: bodyState.isCrawling,
            proneBlend: round2(bodyState.proneBlend),
            isSliding: bodyState.isSliding,
            isAirborne: bodyState.isAirborne,
            leanValue: rlean,
            isAiming: bodyState.isAiming,
            flashlightOn: bodyState.flashlightOn,
            weaponId: currentOptics.selectedWeapon,
            tacticalDevice: currentOptics.tacticalDevice,
            isReloading: combatTelemetry.isReloading,
            isInspecting: Boolean(combatTelemetry.isInspectingWeapon),
            isMagChecking: Boolean(combatTelemetry.isMagCheckBusy),
            isSlidePulling: Boolean(combatTelemetry.isSlidePullBusy),
            reloadFrac: round2(reloadFracRaw),
            slidePullFrac: round2(combatTelemetry.slidePullFrac ?? 0),
          });
        }
      }

      const menuBlurAmount = soldiers.getMenuBlurAmount();
      const tabletProj = soldiers.getTabletProjection();
      const laserGlare = soldiers.getLaserGlareState();
      const isTabletProjVisible = Boolean(tabletProj && tabletProj.visible);
      if (tabletProj && tabletProj.visible) {
        const minU = Math.min(tabletProj.tl.x, tabletProj.tr.x, tabletProj.bl.x, tabletProj.br.x);
        const maxU = Math.max(tabletProj.tl.x, tabletProj.tr.x, tabletProj.bl.x, tabletProj.br.x);
        const minY = Math.min(tabletProj.tl.y, tabletProj.tr.y, tabletProj.bl.y, tabletProj.br.y);
        const maxY = Math.max(tabletProj.tl.y, tabletProj.tr.y, tabletProj.bl.y, tabletProj.br.y);
        tabletBounds[0] = minU - 0.04;
        tabletBounds[1] = 1 - maxY - 0.04;
        tabletBounds[2] = maxU + 0.04;
        tabletBounds[3] = 1 - minY + 0.04;
      } else {
        tabletBounds[0] = 0;
        tabletBounds[1] = 0;
        tabletBounds[2] = 0;
        tabletBounds[3] = 0;
      }

      postProcess.update(
        elapsedSec,
        impactBlur,
        currentOptics,
        faceBlurs,
        damageShader,
        suppressionShader,
        menuBlurAmount,
        tabletBounds,
        laserGlare,
        deathBlurShader,
        eyelidCloseShader
      );

      if (isTabletProjVisible || wasTabletProjVisible) {
        onTabletProjectionFrameRef.current?.(tabletProj);
        wasTabletProjVisible = isTabletProjVisible;
      }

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
        const nextLeft = `${(u * 100).toFixed(2)}%`;
        const nextTop = `${(v * 100).toFixed(2)}%`;
        if (nextLeft !== lastReticleLeft) {
          lastReticleLeft = nextLeft;
          reticleRef.current.style.left = nextLeft;
        }
        if (nextTop !== lastReticleTop) {
          lastReticleTop = nextTop;
          reticleRef.current.style.top = nextTop;
        }
      }

      scene.render();

      if (magCheckRef.current) {
        const magPt = soldiers.getMagInspectScreenPoint(cam, currentOptics.lensDistortion);
        if (magPt) {
          const nextLeft = `${(magPt.x * 100).toFixed(2)}%`;
          const nextTop = `${(magPt.y * 100).toFixed(2)}%`;
          if (nextLeft !== lastMagLeft) {
            lastMagLeft = nextLeft;
            magCheckRef.current.style.left = nextLeft;
          }
          if (nextTop !== lastMagTop) {
            lastMagTop = nextTop;
            magCheckRef.current.style.top = nextTop;
          }
          magCheckRef.current.style.opacity = '1';
        } else {
          lastMagLeft = '';
          lastMagTop = '';
          magCheckRef.current.style.opacity = '0';
        }
      } else {
        lastMagLeft = '';
        lastMagTop = '';
      }

      telemetryTimer += dt;
      if (telemetryTimer >= 0.065 || telemetry.isCheckingMag !== wasCheckingMag) {
        wasCheckingMag = telemetry.isCheckingMag;
        telemetryTimer = 0;
        onTelemetryRef.current({
          ...telemetry,
          drawCalls: instrumentation.drawCallsCounter.current,
        });
      }
    });

    return () => {
      effectDisposed = true;
      if (tabletBridgeRef) {
        tabletBridgeRef.current = null;
      }
      if (trainingBridgeRef) {
        trainingBridgeRef.current = null;
      }
      if (multiplayerBridgeRef) {
        multiplayerBridgeRef.current = null;
      }
      onTabletProjectionFrameRef.current?.(null);
      resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onWebglContextLost);
      canvas.removeEventListener('webglcontextrestored', onWebglContextRestored);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('resize', onResize);
      engine.stopRenderLoop();
      soldiers.dispose();
      grenadeSystem.dispose();
      grenadeSystemRef.current = null;
      ragdollPhysicsRef.current?.dispose();
      ragdollPhysicsRef.current = null;
      postProcess.dispose();
      controller.setGrenadeHandler(null);
      controller.setInteractHandler(null);
      controller.setSlidePullHandlers(null);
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
  }, [
    canvasRef,
    controllerRef,
    reticleRef,
    magCheckRef,
    tabletBridgeRef,
    trainingBridgeRef,
    multiplayerClientRef,
    multiplayerBridgeRef,
  ]);

  useEffect(() => {
    controllerRef.current?.setPointerLocked(isLocked);
    if (isLocked) {
      audioRef.current?.unlock();
    }
  }, [isLocked, controllerRef]);

  useEffect(() => {
    soldiersRef.current?.setMenuOpen(isMenuOpen);
  }, [isMenuOpen]);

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
    soldiersRef.current?.setGraphicsQuality(optics.graphicsQuality);
  }, [optics.graphicsQuality, optics.shadowQuality]);

  useEffect(() => {
    soldiersRef.current?.setSelection(optics.selectedWeapon);
  }, [optics.selectedWeapon]);

  useEffect(() => {
    soldiersRef.current?.setTacticalDevice(optics.tacticalDevice);
  }, [optics.tacticalDevice]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setHardwareScalingLevel(
      computeHardwareScalingLevel(optics.resolutionPreset, canvasRef.current)
    );
    engine.resize();
  }, [optics.resolutionPreset, canvasRef]);

  useEffect(() => {
    if (!trainingConfig || gameMode !== 'training') return;
    soldiersRef.current?.setTrainingConfig(trainingConfig);
    controllerRef.current?.setPlayerHealthConfig(
      trainingConfig.playerHealthMode,
      trainingConfig.playerCustomHealth
    );
  }, [trainingConfig, gameMode, controllerRef]);

  useEffect(() => {
    if (resetSignal === lastResetSignalRef.current) return;
    lastResetSignalRef.current = resetSignal;
    controllerRef.current?.resetPosition();
    worldRef.current?.resetDestructibles();
    grenadeSystemRef.current?.reset();
    if (gameModeRef.current === 'training') {
      soldiersRef.current?.resetTrainingRange();
    } else {
      soldiersRef.current?.resetCombat();
    }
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
