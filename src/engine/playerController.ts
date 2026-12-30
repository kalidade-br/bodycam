import { Color3, Scene, SpotLight, UniversalCamera, Vector3 } from '@babylonjs/core';
import type { ProceduralAudio } from '../audio/proceduralAudio';
import {
  createDefaultControlSettings,
  getTargetGamepads,
  isPadsBindingActive,
  readPadsBindingStrength,
  type ControlSettings,
  type GamepadAction,
  type KeyBindingsConfig,
  type MovementStance,
  type OpticsConfig,
  type PlayerHitZone,
  type TelemetryState,
  type TrainingHealthMode,
  type VirtualInputState,
  type WeaponId,
} from '../types/bodycam';
import { createDefaultAcousticProfile, probeAcousticSpace } from './acousticSpace';
import type { ColliderBox, TrenchWorld } from './trenchWorld';

const PLAYER_RADIUS = 0.38;
const STAND_HEIGHT = 1.80;
const CROUCH_HEIGHT = 1.05;
const PRONE_HEIGHT = 0.50;
const STAND_CAM_OFFSET = 1.52; // Collarbone/visor chest-cam height clear of torso mesh
const CROUCH_CAM_OFFSET = 0.95;
const PRONE_CAM_OFFSET = 0.42;
const SLIDE_CAM_OFFSET = 0.74;
const GRAVITY = -21.5;
const JUMP_IMPULSE = 7.8;
const SAFE_SPAWN_X = -7.6;
const SAFE_SPAWN_Z = -18.0;
const SAFE_SPAWN_YAW = Math.PI * 0.5;

export interface DynamicObstacle {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export interface CombatStatsSnapshot {
  ammo: number;
  maxAmmo: number;
  magAmmo?: number;
  chambered?: boolean;
  isReloading: boolean;
  isCheckingMag: boolean;
  isMagCheckBusy?: boolean;
  isSlidePullBusy?: boolean;
  isInspectingWeapon?: boolean;
  reloadFrac?: number;
  magCheckFrac?: number;
  slidePullFrac?: number;
  friendlyFireTimer: number;
  enemiesRemaining: number;
  alliesRemaining: number;
  grenades?: number;
  isThrowingGrenade?: boolean;
  nearbyBenchWeapon?: WeaponId | null;
  trainingHits?: number;
  trainingHeadshots?: number;
  trainingLastDamage?: number;
  trainingLastZone?: string | null;
  zombieWave?: number;
  zombiesRemainingInWave?: number;
  zombieKills?: number;
  zombieHordeActive?: boolean;
  zombieIntermissionSec?: number;
  zombieBossActive?: boolean;
  zombieWaveBannerTimer?: number;
}

export interface SlidePullHandlers {
  tryBeginAtPoint: (normX: number, normY: number) => boolean;
  startKeyHold: () => boolean;
  drag: (deltaNormX: number, deltaNormY: number) => void;
  end: () => void;
  toggleInspect?: () => boolean;
  setInspect?: (active: boolean) => void;
}

export interface PlayerBodyState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  freeAimYaw: number;
  freeAimPitch: number;
  yawRate: number;
  pitchRate: number;
  fwdSpeed: number;
  strafeSpeed: number;
  velY: number;
  accelFwd: number;
  accelStrafe: number;
  speedMs: number;
  stridePhase: number;
  isCrouching: boolean;
  isProne: boolean;
  isCrawling: boolean;
  proneBlend: number;
  crawlDirFwd: number;
  crawlDirStrafe: number;
  isSliding: boolean;
  isAirborne: boolean;
  leanValue: number;
  isAiming: boolean;
  flashlightOn: boolean;
  isDead: boolean;
  suppression: number;
  exertion: number;
  landingImpulse: number;
  bleedIntensity: number;
  deathElapsed: number;
  playerHp?: number;
  playerMaxHp?: number;
  timeSinceHit?: number;
}

export interface PlayerControllerHandle {
  camera: UniversalCamera;
  update: (dt: number, elapsedSec: number, optics: OpticsConfig) => {
    telemetry: TelemetryState;
    impactBlur: number;
    damageShader: number;
    suppressionShader: number;
    deathBlurShader: number;
    eyelidCloseShader: number;
  };
  getBodyState: () => PlayerBodyState;
  wantsFire: () => boolean;
  hasBufferedShotTap: () => boolean;
  consumeBufferedShotTap: () => void;
  isAiming: () => boolean;
  isDeadState: () => boolean;
  applyIncomingHit: (
    damage: number,
    fromX: number,
    fromZ: number,
    hitZone?: PlayerHitZone,
    weaponId?: WeaponId
  ) => void;
  applySuppression: (amount: number) => void;
  addWeaponRecoil: (pitchKick: number, yawKick: number, rollKick?: number, climbFraction?: number) => void;
  triggerCameraHandAdjust: () => void;
  setCombatStats: (stats: CombatStatsSnapshot) => void;
  setDynamicObstacles: (obstacles: DynamicObstacle[]) => void;
  setReloadHandler: (handler: (() => void) | null) => void;
  setMagCheckHandler: (handler: ((holding: boolean) => void) | null) => void;
  setWeaponSwitchHandler: (handler: (() => void) | null) => void;
  setPauseHandler: (handler: (() => void) | null) => void;
  setInteractHandler: (handler: (() => boolean) | null) => void;
  setGrenadeHandler: (handler: (() => boolean) | null) => void;
  triggerGrenade: () => boolean;
  applyExplosionImpulse: (blastX: number, blastY: number, blastZ: number, damage: number, shakePower: number) => void;
  setPlayerHealthConfig: (mode: TrainingHealthMode, customHp: number) => void;
  setSlidePullHandlers: (handlers: SlidePullHandlers | null) => void;
  setControlSettings: (settings: ControlSettings) => void;
  triggerReload: () => void;
  beginReloadHold: () => void;
  endReloadHold: () => void;
  tryBeginSlidePull: (clientX: number, clientY: number) => boolean;
  updateSlidePullDrag: (dxPx: number, dyPx: number) => void;
  endSlidePull: () => void;
  toggleWeaponInspect: () => boolean;
  toggleFlashlight: () => boolean;
  setFlashlight: (on: boolean) => void;
  setFlashlightTransform: (worldPos: Vector3, worldDir: Vector3) => void;
  triggerJump: () => void;
  triggerCrouchOrSlide: () => void;
  triggerProne: () => void;
  setVirtualInput: (input: Partial<VirtualInputState>) => void;
  setVirtualFire: (firing: boolean) => void;
  toggleAim: () => boolean;
  addLookDelta: (dx: number, dy: number) => void;
  resetPosition: () => void;
  teleportTo: (x: number, z: number, yaw?: number) => void;
  setAuthoritativeHp: (hp: number) => void;
  healPlayer: (amount: number) => void;
  setPointerLocked: (locked: boolean) => void;
  dispose: () => void;
}

export function createPlayerController(
  scene: Scene,
  world: TrenchWorld,
  audio: ProceduralAudio,
  initialOptics: OpticsConfig,
  initialControls?: ControlSettings,
  isMultiplayer = false,
  isTrainingMode = false
): PlayerControllerHandle {
  const trainingSpawn =
    isTrainingMode &&
    'getTrainingSpawn' in world &&
    typeof (world as { getTrainingSpawn?: () => { x: number; z: number; yaw: number } }).getTrainingSpawn === 'function'
      ? (world as { getTrainingSpawn: () => { x: number; z: number; yaw: number } }).getTrainingSpawn()
      : null;
  const defaultSpawnX = trainingSpawn ? trainingSpawn.x : SAFE_SPAWN_X;
  const defaultSpawnZ = trainingSpawn ? trainingSpawn.z : SAFE_SPAWN_Z;
  const defaultSpawnYaw = trainingSpawn ? trainingSpawn.yaw : SAFE_SPAWN_YAW;
  const spawnY = world.getGroundHeight(defaultSpawnX, defaultSpawnZ);
  const camera = new UniversalCamera(
    'bodycamRig',
    new Vector3(defaultSpawnX, spawnY + STAND_CAM_OFFSET, defaultSpawnZ),
    scene
  );
  camera.minZ = 0.05;
  camera.maxZ = 2000;
  camera.fov = (initialOptics.fovDegrees * Math.PI) / 180;
  camera.rotationQuaternion = null;

  let dynamicObstacles: DynamicObstacle[] = [];
  let reloadHandler: (() => void) | null = null;
  let magCheckHandler: ((holding: boolean) => void) | null = null;
  let weaponSwitchHandler: (() => void) | null = null;
  let pauseHandler: (() => void) | null = null;
  let interactHandler: (() => boolean) | null = null;
  let grenadeHandler: (() => boolean) | null = null;
  let slidePullHandlers: SlidePullHandlers | null = null;
  let controlSettings: ControlSettings = initialControls ?? createDefaultControlSettings();
  let currentTacticalDevice = initialOptics.tacticalDevice;
  let currentWeapon = initialOptics.selectedWeapon;
  const cachedAcousticProfile = createDefaultAcousticProfile();
  let lastAcousticProbeMs = 0;

  // Tactical Chest/Weapon Flashlight
  const flashlight = new SpotLight(
    'tacFlashlight',
    new Vector3(defaultSpawnX + 0.14, spawnY + STAND_CAM_OFFSET - 0.12, defaultSpawnZ),
    new Vector3(Math.sin(defaultSpawnYaw), 0, Math.cos(defaultSpawnYaw)),
    1.38,
    2.6,
    scene
  );
  flashlight.diffuse = new Color3(0.96, 0.98, 1.0);
  flashlight.specular = new Color3(0.94, 0.97, 1.0);
  flashlight.intensity = 0;
  flashlight.range = 72;
  flashlight.renderPriority = 85;
  scene.sortLightsByPriority();

  // Physical state
  const pos = new Vector3(defaultSpawnX, spawnY, defaultSpawnZ);
  const vel = new Vector3(0, 0, 0);
  let grounded = true;
  let coyoteTimer = 0;
  let crouchToggled = false;
  let effectiveCrouching = false;
  let proneToggled = false;
  let effectiveProne = false;
  let effectiveCrawling = false;
  let proneBlend = 0;
  let crawlDirFwd = 0;
  let crawlDirStrafe = 0;
  let currentHeight = STAND_HEIGHT;
  let camMountY = STAND_CAM_OFFSET;
  let camMountVel = 0;
  let stamina = 100;
  let distanceTraveled = 0;
  let prevVelX = 0;
  let prevVelZ = 0;
  let prevHorizSpeed = 0;
  let smoothAccelFwd = 0;
  let smoothAccelStrafe = 0;
  let bodyMomentumPitch = 0;
  let bodyMomentumPitchVel = 0;
  let bodyMomentumRoll = 0;
  let bodyMomentumRollVel = 0;

  // Combat, health, suppression & weapon recoil state
  let playerHealthMode: TrainingHealthMode = 'standard';
  let playerCustomMaxHp = 100;
  let playerMaxHp = 100;
  let playerHp = 100;
  let isDead = false;
  let damageFlash = 0;
  let suppression = 0;
  let timeSinceHit = 10;
  let heartbeatTimer = 0;
  let deathFallRoll = 0;
  let deathElapsed = 0;
  let deathFallSide = 1;
  let deathFallStyle = 0;
  let deathImpactPlayed = false;
  let deathHeartbeatStage = 0;
  let deathStartCamY = STAND_CAM_OFFSET;
  let deathTargetPitch = -0.40;
  let deathTargetRoll = 1.24;
  let deathTargetYawOffset = 0.34;
  let playerBleedTimer = 0;
  let playerBleedDuration = 0;
  let playerBleedSeverity = 0;
  let recoilPitch = 0;
  let recoilYaw = 0;
  let recoilRoll = 0;
  let shotFovPunch = 0;
  let recoilVelPitch = 0;
  let recoilVelYaw = 0;
  let recoilVelRoll = 0;
  let recoilClimbPitch = 0;
  let recoilClimbYaw = 0;
  let recoilRecoveryDelay = 0;
  let fireTapBufferTimer = 0;

  let combatStats: CombatStatsSnapshot = {
    ammo: 30,
    maxAmmo: 30,
    magAmmo: 29,
    chambered: true,
    isReloading: false,
    isCheckingMag: false,
    isMagCheckBusy: false,
    isSlidePullBusy: false,
    isInspectingWeapon: false,
    reloadFrac: 0,
    magCheckFrac: 0,
    slidePullFrac: 0,
    friendlyFireTimer: 0,
    enemiesRemaining: 12,
    alliesRemaining: 0,
  };

  // Slide state
  let slideTimer = 0;
  const slideDir = new Vector3(0, 0, 1);

  // Camera look, Bodycam free-aim deadzone & chest-rig dynamics
  const MAX_FREE_YAW = 0.24; // ~13.8 deg horizontal free weapon sweep with soft torso transfer
  const MAX_FREE_PITCH_UP = 0.16; // ~9.2 deg upward free weapon sweep
  const MAX_FREE_PITCH_DOWN = 0.13; // ~7.4 deg downward free weapon sweep
  const MAX_PITCH = (84 * Math.PI) / 180;

  let targetYaw = defaultSpawnYaw;
  let targetPitch = 0.02;
  let smoothYaw = defaultSpawnYaw;
  let smoothYawVel = 0;
  let smoothPitch = 0.02;
  let smoothPitchVel = 0;
  let freeAimYaw = 0;
  let freeAimPitch = 0;
  let smoothFreeYaw = 0;
  let smoothFreeYawVel = 0;
  let smoothFreePitch = 0;
  let smoothFreePitchVel = 0;
  let prevSmoothYaw = defaultSpawnYaw;
  let prevSmoothPitch = 0.02;
  let latestYawRate = 0;
  let latestPitchRate = 0;
  let latestFwdSpeed = 0;
  let latestStrafeSpeed = 0;
  let smoothTurnRoll = 0;
  let smoothTurnRollVel = 0;
  let smoothTurnPitchDip = 0;
  let pointerLocked = false;

  // Gait / bob / landing / lean / bodycam harness springs
  let stridePhase = 0;
  let prevSinPhase = 0;
  let gaitBlend = 0;
  let landingDip = 0;
  let landingDipVel = 0;
  let harnessDip = 0;
  let harnessDipVel = 0;
  let stepJoltPitch = 0;
  let stepJoltPitchVel = 0;
  let stepJoltRoll = 0;
  let stepJoltRollVel = 0;
  let impactBlur = 0;

  // Bodycam recoil rattle, heavy crooked jolt & post-fire operator adjustment
  let timeSinceLastShot = 10;
  let burstShotCount = 0;
  let shotShakeAmp = 0;
  let camSkewPitch = 0;
  let camSkewPitchVel = 0;
  let camSkewYaw = 0;
  let camSkewYawVel = 0;
  let camSkewRoll = 0;
  let camSkewRollVel = 0;
  let camSkewX = 0;
  let camSkewY = 0;
  let adjustPending = false;
  let adjustDelayTimer = 0;
  let adjustPulseStage = 0; // 0 = idle/waiting, 1 = tactile hand nudge, 2 = active straighten + settle
  let adjustNudgeTimer = 0;

  let leanValue = 0;
  let leanVel = 0;
  let smoothLeanOffset = 0;
  let smoothLeanForwardPeek = 0;
  let breathTimer = 0.8;
  let exertion = 0;
  let breathInhale = true;
  let flashlightOn = false;
  let hasRigFlashPose = false;
  const rigFlashPos = new Vector3();
  const rigFlashDir = new Vector3(0, 0, 1);
  const smoothFlashDir = new Vector3(0, 0, 1);
  const _pcLocalFlashDir = new Vector3();
  const _pcLookDir = new Vector3();
  const _pcFloorCollQuery: ColliderBox[] = [];
  const _pcMoveCollQuery: ColliderBox[] = [];
  const _pcLeanCollQuery: ColliderBox[] = [];

  let isDragging = false;
  let keySlidePullActive = false;
  let inspectMouseSlidePullActive = false;
  let mouseDragSlidePullActive = false;
  let pointerSlidePullActive = false;
  let pressCheckDownTime = 0;
  let pressCheckDragAccum = 0;
  let lastMouseDragX = 0;
  let lastMouseDragY = 0;
  let virtualFireHeld = false;
  let virtualAimToggled = false;
  let touchControlsActive = initialOptics.touchControls;

  // Gamepad & reload-hold state
  const HOLD_MAG_CHECK_SEC = 0.24;
  let prevGamepadActions: Partial<Record<GamepadAction, boolean>> = {};
  let gamepadAimHeld = false;
  let gamepadFireHeld = false;
  let gamepadLeanLeftHeld = false;
  let gamepadLeanRightHeld = false;
  let gamepadSprintHeld = false;
  let gamepadSprintToggled = false;
  let reloadInputHeld = false;
  let reloadHoldElapsed = 0;
  let reloadCheckTriggered = false;
  let wasGamepadReloadHeld = false;

  // Input map & Virtual Touch state
  const keys = new Set<string>();
  const activeMouseButtons = new Set<string>();
  const virtualInput: VirtualInputState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    lean: 0,
  };

  const isActionHeld = (action: keyof KeyBindingsConfig): boolean => {
    const bound = controlSettings.keyBindings[action];
    if (!bound) return false;
    if (bound.startsWith('Mouse')) {
      return activeMouseButtons.has(bound);
    }
    return keys.has(bound);
  };

  const isAimInputHeld = () => isActionHeld('aim') || virtualAimToggled || gamepadAimHeld;
  const isFireInputHeld = () => isActionHeld('fire') || virtualFireHeld || gamepadFireHeld;

  const doJump = () => {
    if (isDead) return;
    if (proneToggled) {
      const { ceilingY } = getFloorAndCeiling(pos.x, pos.z, pos.y);
      const headroom = ceilingY - pos.y;
      if (headroom >= STAND_HEIGHT + 0.04) {
        proneToggled = false;
        crouchToggled = false;
        landingDipVel += 0.38;
        harnessDipVel -= 0.26;
        stepJoltPitchVel -= 0.28;
        audio.playProneToggle(false);
      } else if (headroom >= CROUCH_HEIGHT + 0.04) {
        proneToggled = false;
        crouchToggled = true;
        landingDipVel += 0.26;
        harnessDipVel -= 0.18;
        stepJoltPitchVel -= 0.18;
        audio.playProneToggle(false);
      }
      return;
    }
    if (grounded || coyoteTimer > 0) {
      vel.y = JUMP_IMPULSE;
      grounded = false;
      coyoteTimer = 0;
      slideTimer = 0;
      landingDipVel += 0.34;
      harnessDipVel -= 0.24;
      recoilVelPitch -= 0.16;
      exertion = Math.min(1, exertion + 0.14);
      audio.playCrouchToggle(false);
    }
  };

  const doProneToggle = () => {
    if (isDead) return;
    if (proneToggled) {
      const { ceilingY } = getFloorAndCeiling(pos.x, pos.z, pos.y);
      const headroom = ceilingY - pos.y;
      if (headroom >= STAND_HEIGHT + 0.04) {
        proneToggled = false;
        crouchToggled = false;
        landingDipVel += 0.38;
        harnessDipVel -= 0.26;
        stepJoltPitchVel -= 0.28;
        audio.playProneToggle(false);
      } else if (headroom >= CROUCH_HEIGHT + 0.04) {
        proneToggled = false;
        crouchToggled = true;
        landingDipVel += 0.26;
        harnessDipVel -= 0.18;
        stepJoltPitchVel -= 0.18;
        audio.playProneToggle(false);
      }
      return;
    }
    if (!grounded && slideTimer <= 0) return;
    proneToggled = true;
    crouchToggled = false;
    slideTimer = 0;
    gamepadSprintToggled = false;
    landingDipVel -= 0.72;
    harnessDipVel -= 0.48;
    stepJoltPitchVel += 0.42;
    stepJoltRollVel += (Math.random() < 0.5 ? 1 : -1) * 0.22;
    recoilVelPitch -= 0.18;
    audio.playProneToggle(true);
  };

  const doCrouchOrSlide = (sprintHeld: boolean) => {
    if (isDead) return;
    if (proneToggled) {
      const { ceilingY } = getFloorAndCeiling(pos.x, pos.z, pos.y);
      if (ceilingY - pos.y >= CROUCH_HEIGHT + 0.04) {
        proneToggled = false;
        crouchToggled = true;
        landingDipVel += 0.26;
        harnessDipVel -= 0.18;
        stepJoltPitchVel -= 0.18;
        audio.playCrouchToggle(true);
      }
      return;
    }
    const horizSpeed = Math.hypot(vel.x, vel.z);
    if (!crouchToggled && grounded && sprintHeld && horizSpeed > 4.6 && slideTimer <= 0) {
      slideTimer = 0.56;
      slideDir.set(vel.x, 0, vel.z).normalize();
      crouchToggled = true;
      exertion = Math.min(1, exertion + 0.18);
      audio.playSlide();
    } else {
      crouchToggled = !crouchToggled;
      audio.playCrouchToggle(crouchToggled);
    }
  };

  const isSlidePullBusyNow = () =>
    Boolean(combatStats.isSlidePullBusy) ||
    keySlidePullActive ||
    inspectMouseSlidePullActive ||
    mouseDragSlidePullActive ||
    pointerSlidePullActive;

  const endSlidePullAll = () => {
    if (
      keySlidePullActive ||
      inspectMouseSlidePullActive ||
      mouseDragSlidePullActive ||
      pointerSlidePullActive
    ) {
      keySlidePullActive = false;
      inspectMouseSlidePullActive = false;
      mouseDragSlidePullActive = false;
      pointerSlidePullActive = false;
      slidePullHandlers?.end();
    }
  };

  const beginReloadHoldInput = () => {
    if (isDead || reloadInputHeld || isSlidePullBusyNow()) return;
    reloadInputHeld = true;
    reloadHoldElapsed = 0;
    reloadCheckTriggered = false;
  };

  const endReloadHoldInput = () => {
    if (!reloadInputHeld) return;
    const didCheck = reloadCheckTriggered;
    reloadInputHeld = false;
    reloadHoldElapsed = 0;
    reloadCheckTriggered = false;
    if (didCheck) {
      magCheckHandler?.(false);
    } else if (!isDead) {
      reloadHandler?.();
    }
  };

  const cancelReloadHoldInput = () => {
    const didCheck = reloadCheckTriggered;
    reloadInputHeld = false;
    reloadHoldElapsed = 0;
    reloadCheckTriggered = false;
    wasGamepadReloadHeld = false;
    if (didCheck) {
      magCheckHandler?.(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!pointerLocked || isDead) return;
    if (e.repeat) return;
    const code = e.code;
    if (code === 'KeyE' && interactHandler?.()) {
      return;
    }
    keys.add(code);

    const kb = controlSettings.keyBindings;
    if (code === kb.fire) {
      if (!isSlidePullBusyNow() && !effectiveCrawling) {
        fireTapBufferTimer = 0.075;
      }
    } else if (code === kb.pressCheck) {
      if (currentWeapon !== 'glock') {
        slidePullHandlers?.toggleInspect?.();
      } else if (!isSlidePullBusyNow()) {
        pressCheckDownTime = performance.now();
        pressCheckDragAccum = 0;
        if (slidePullHandlers?.startKeyHold()) {
          keySlidePullActive = true;
          fireTapBufferTimer = 0;
          cancelReloadHoldInput();
        }
      }
    } else if (code === kb.aim) {
      slidePullHandlers?.setInspect?.(false);
    } else if (code === kb.crouch || (kb.crouch === 'KeyC' && (code === 'ControlLeft' || code === 'ControlRight'))) {
      doCrouchOrSlide(isActionHeld('sprint'));
    } else if (code === kb.prone) {
      doProneToggle();
    } else if (code === kb.reload) {
      beginReloadHoldInput();
    } else if (code === kb.grenade) {
      slidePullHandlers?.setInspect?.(false);
      grenadeHandler?.();
    } else if (code === kb.flashlight) {
      flashlightOn = !flashlightOn;
      flashlight.intensity = flashlightOn && currentTacticalDevice !== 'laser' ? 42 : 0;
      audio.playFlashlightClick();
    } else if (code === kb.jump) {
      e.preventDefault();
      doJump();
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
    if (e.code === controlSettings.keyBindings.reload) {
      endReloadHoldInput();
    } else if (e.code === controlSettings.keyBindings.pressCheck) {
      if (keySlidePullActive) {
        keySlidePullActive = false;
        slidePullHandlers?.end();
        if (
          pressCheckDragAccum < 0.025 &&
          performance.now() - pressCheckDownTime < 280
        ) {
          slidePullHandlers?.toggleInspect?.();
        }
      }
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    if (!pointerLocked || isDead || touchControlsActive) return;
    const canvas = scene.getEngine().getRenderingCanvas();
    const hasCanvasLock = canvas !== null && document.pointerLockElement === canvas;
    const mouseCode = `Mouse${e.button}`;

    if (!hasCanvasLock && e.button === 0 && e.target === canvas) {
      if (!isSlidePullBusyNow() && slidePullHandlers && canvas) {
        const rect = canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const normX = (e.clientX - rect.left) / rect.width;
          const normY = (e.clientY - rect.top) / rect.height;
          if (
            slidePullHandlers.tryBeginAtPoint(normX, normY) ||
            (combatStats.isInspectingWeapon &&
              currentWeapon === 'glock' &&
              slidePullHandlers.startKeyHold())
          ) {
            mouseDragSlidePullActive = true;
            lastMouseDragX = e.clientX;
            lastMouseDragY = e.clientY;
            activeMouseButtons.delete('Mouse0');
            fireTapBufferTimer = 0;
            cancelReloadHoldInput();
            return;
          }
        }
      }
      // Drag-look fallback only pans camera and never fires on screen click
      isDragging = true;
      activeMouseButtons.delete('Mouse0');
      fireTapBufferTimer = 0;
      return;
    }

    if (hasCanvasLock || e.target === canvas) {
      activeMouseButtons.add(mouseCode);
      const kb = controlSettings.keyBindings;
      if (
        mouseCode === kb.fire &&
        combatStats.isInspectingWeapon &&
        currentWeapon === 'glock'
      ) {
        if (!isSlidePullBusyNow() && slidePullHandlers?.startKeyHold()) {
          inspectMouseSlidePullActive = true;
          fireTapBufferTimer = 0;
          cancelReloadHoldInput();
        }
      } else if (mouseCode === kb.fire) {
        if (!isSlidePullBusyNow() && !effectiveCrawling) {
          fireTapBufferTimer = 0.075;
        }
      } else if (mouseCode === kb.pressCheck) {
        if (currentWeapon !== 'glock') {
          slidePullHandlers?.toggleInspect?.();
        } else if (!isSlidePullBusyNow()) {
          pressCheckDownTime = performance.now();
          pressCheckDragAccum = 0;
          if (slidePullHandlers?.startKeyHold()) {
            keySlidePullActive = true;
            fireTapBufferTimer = 0;
            cancelReloadHoldInput();
          }
        }
      } else if (mouseCode === kb.aim) {
        slidePullHandlers?.setInspect?.(false);
      } else if (mouseCode === kb.crouch) {
        doCrouchOrSlide(isActionHeld('sprint'));
      } else if (mouseCode === kb.prone) {
        doProneToggle();
      } else if (mouseCode === kb.reload) {
        beginReloadHoldInput();
      } else if (mouseCode === kb.flashlight) {
        flashlightOn = !flashlightOn;
        flashlight.intensity = flashlightOn && currentTacticalDevice !== 'laser' ? 42 : 0;
        audio.playFlashlightClick();
      } else if (mouseCode === kb.jump) {
        doJump();
      } else if (
        mouseCode === kb.weaponPrimary ||
        mouseCode === kb.weaponSecondary ||
        mouseCode === kb.weaponTertiary ||
        mouseCode === kb.weaponQuaternary
      ) {
        endSlidePullAll();
        weaponSwitchHandler?.();
      }
    }
  };

  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) {
      isDragging = false;
      if (mouseDragSlidePullActive) {
        mouseDragSlidePullActive = false;
        slidePullHandlers?.end();
      }
    }
    const mouseCode = `Mouse${e.button}`;
    activeMouseButtons.delete(mouseCode);
    if (mouseCode === controlSettings.keyBindings.fire && inspectMouseSlidePullActive) {
      inspectMouseSlidePullActive = false;
      slidePullHandlers?.end();
    }
    if (mouseCode === controlSettings.keyBindings.reload) {
      endReloadHoldInput();
    } else if (mouseCode === controlSettings.keyBindings.pressCheck) {
      if (keySlidePullActive) {
        keySlidePullActive = false;
        slidePullHandlers?.end();
        if (
          pressCheckDragAccum < 0.025 &&
          performance.now() - pressCheckDownTime < 280
        ) {
          slidePullHandlers?.toggleInspect?.();
        }
      }
    }
  };

  const onContextMenu = (e: MouseEvent) => {
    if (pointerLocked) {
      e.preventDefault();
    }
  };

  const clampPitch = (p: number) => Math.max(-MAX_PITCH, Math.min(MAX_PITCH, p));

  const applyLookInput = (deltaYaw: number, deltaPitch: number) => {
    const busyReloadOrCheck =
      combatStats.isReloading || Boolean(combatStats.isMagCheckBusy) || isSlidePullBusyNow();
    const aimingNow = !isDead && pointerLocked && isAimInputHeld() && !busyReloadOrCheck;
    if (aimingNow || (!isDead && busyReloadOrCheck)) {
      targetYaw += deltaYaw;
      targetPitch = clampPitch(targetPitch + deltaPitch);
      return;
    }

    // Soft-knee elastic deadzone: wrists/arms lead effortlessly while torso progressively follows
    // without hitting a jarring brick wall at the edge of the free-aim zone.
    const outwardYaw = deltaYaw * freeAimYaw >= 0;
    const yawEdge = Math.min(1, Math.abs(freeAimYaw) / MAX_FREE_YAW);
    const armShareYaw = outwardYaw ? 0.80 * (1 - Math.pow(yawEdge, 1.75)) : 0.86;
    const armYawStep = deltaYaw * armShareYaw;
    const torsoYawStep = deltaYaw - armYawStep;

    freeAimYaw += armYawStep;
    targetYaw += torsoYawStep;
    if (freeAimYaw > MAX_FREE_YAW) {
      targetYaw += freeAimYaw - MAX_FREE_YAW;
      freeAimYaw = MAX_FREE_YAW;
    } else if (freeAimYaw < -MAX_FREE_YAW) {
      targetYaw += freeAimYaw + MAX_FREE_YAW;
      freeAimYaw = -MAX_FREE_YAW;
    }

    const pitchLimit = deltaPitch < 0 ? MAX_FREE_PITCH_UP : MAX_FREE_PITCH_DOWN;
    const outwardPitch = deltaPitch * freeAimPitch >= 0;
    const pitchEdge = Math.min(1, Math.abs(freeAimPitch) / pitchLimit);
    const armSharePitch = outwardPitch ? 0.78 * (1 - Math.pow(pitchEdge, 1.75)) : 0.84;
    const armPitchStep = deltaPitch * armSharePitch;
    const torsoPitchStep = deltaPitch - armPitchStep;

    freeAimPitch += armPitchStep;
    targetPitch = clampPitch(targetPitch + torsoPitchStep);
    if (freeAimPitch > MAX_FREE_PITCH_DOWN) {
      targetPitch = clampPitch(targetPitch + (freeAimPitch - MAX_FREE_PITCH_DOWN));
      freeAimPitch = MAX_FREE_PITCH_DOWN;
    } else if (freeAimPitch < -MAX_FREE_PITCH_UP) {
      targetPitch = clampPitch(targetPitch + (freeAimPitch + MAX_FREE_PITCH_UP));
      freeAimPitch = -MAX_FREE_PITCH_UP;
    }
  };

  const applyPlayerLookWithRecoilComp = (deltaYaw: number, deltaPitch: number) => {
    if (recoilClimbPitch < 0 && deltaPitch > 0) {
      recoilClimbPitch = Math.min(0, recoilClimbPitch + deltaPitch);
    } else if (recoilClimbPitch > 0 && deltaPitch < 0) {
      recoilClimbPitch = Math.max(0, recoilClimbPitch + deltaPitch);
    }
    if (recoilClimbYaw > 0 && deltaYaw < 0) {
      recoilClimbYaw = Math.max(0, recoilClimbYaw + deltaYaw);
    } else if (recoilClimbYaw < 0 && deltaYaw > 0) {
      recoilClimbYaw = Math.min(0, recoilClimbYaw + deltaYaw);
    }
    applyLookInput(deltaYaw, deltaPitch);
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!pointerLocked || isDead) return;
    if (mouseDragSlidePullActive) {
      const canvas = scene.getEngine().getRenderingCanvas();
      const rect = canvas?.getBoundingClientRect();
      const dx = e.clientX - lastMouseDragX;
      const dy = e.clientY - lastMouseDragY;
      lastMouseDragX = e.clientX;
      lastMouseDragY = e.clientY;
      if (rect && rect.width > 0 && rect.height > 0) {
        slidePullHandlers?.drag(dx / rect.width, dy / rect.height);
      }
      return;
    }
    const hasLock = document.pointerLockElement !== null;
    if (!hasLock && !isDragging) return;
    const rawDx = Number.isFinite(e.movementX) ? Math.max(-350, Math.min(350, e.movementX)) : 0;
    const rawDy = Number.isFinite(e.movementY) ? Math.max(-350, Math.min(350, e.movementY)) : 0;
    if (keySlidePullActive || inspectMouseSlidePullActive) {
      const canvas = scene.getEngine().getRenderingCanvas();
      const rect = canvas?.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.height > 0) {
        const dnx = rawDx / rect.width;
        const dny = rawDy / rect.height;
        if (keySlidePullActive) {
          pressCheckDragAccum += Math.hypot(dnx, dny);
        }
        slidePullHandlers?.drag(dnx, dny);
      }
      return;
    }
    const aimingNow = isAimInputHeld();
    const sniperZoomFactor = aimingNow && currentWeapon === 'sniper' ? 0.34 : 1;
    const sensScale =
      (aimingNow ? controlSettings.sensitivity.mouseAds : controlSettings.sensitivity.mouseNormal) *
      sniperZoomFactor;
    const sensitivity = 0.00185 * sensScale;
    applyPlayerLookWithRecoilComp(rawDx * sensitivity, rawDy * sensitivity);
  };

  const onBlur = () => {
    keys.clear();
    activeMouseButtons.clear();
    isDragging = false;
    endSlidePullAll();
    virtualFireHeld = false;
    gamepadAimHeld = false;
    gamepadFireHeld = false;
    gamepadLeanLeftHeld = false;
    gamepadLeanRightHeld = false;
    gamepadSprintHeld = false;
    gamepadSprintToggled = false;
    cancelReloadHoldInput();
    fireTapBufferTimer = 0;
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('blur', onBlur);

  const overlapsXZ = (x: number, z: number, r: number, box: ColliderBox): boolean => {
    return (
      x + r > box.minX &&
      x - r < box.maxX &&
      z + r > box.minZ &&
      z - r < box.maxZ
    );
  };

  const getFloorAndCeiling = (x: number, z: number, feetY: number): { floorY: number; ceilingY: number } => {
    let floorY = world.getGroundHeight(x, z);
    let ceilingY = 999;

    world.queryCollidersInAABB(
      x - PLAYER_RADIUS,
      x + PLAYER_RADIUS,
      z - PLAYER_RADIUS,
      z + PLAYER_RADIUS,
      _pcFloorCollQuery
    );
    for (let i = 0; i < _pcFloorCollQuery.length; i++) {
      const box = _pcFloorCollQuery[i];
      if (!overlapsXZ(x, z, PLAYER_RADIUS, box)) continue;
      if (box.maxY <= feetY + 0.42 && box.maxY > floorY) {
        floorY = box.maxY;
      }
      if (box.minY >= feetY + 0.55 && box.minY < ceilingY) {
        ceilingY = box.minY;
      }
    }

    return { floorY, ceilingY };
  };

  const resolveHorizontalCollisions = (nextX: number, nextZ: number, feetY: number, height: number) => {
    let rx = nextX;
    let rz = pos.z;
    const currentGround = world.getGroundHeight(pos.x, pos.z);

    // Slope-gradient steep trench earth wall check along X
    const dxStep = rx - pos.x;
    if (Math.abs(dxStep) > 0.0001) {
      const probeOffset = Math.sign(dxStep) * (PLAYER_RADIUS * 0.65);
      const probeX = rx + probeOffset;
      const distX = Math.max(0.16, Math.abs(probeX - pos.x));
      const groundAheadX = world.getGroundHeight(probeX, pos.z);
      const slopeX = (groundAheadX - currentGround) / distX;
      if (slopeX > 1.05 && groundAheadX - feetY > 0.34) {
        rx = pos.x;
        vel.x = 0;
      }
    }

    // Resolve X axis box colliders
    world.queryCollidersInAABB(
      Math.min(pos.x, rx) - PLAYER_RADIUS,
      Math.max(pos.x, rx) + PLAYER_RADIUS,
      pos.z - PLAYER_RADIUS,
      pos.z + PLAYER_RADIUS,
      _pcMoveCollQuery
    );
    for (let i = 0; i < _pcMoveCollQuery.length; i++) {
      const box = _pcMoveCollQuery[i];
      if (feetY + 0.35 >= box.maxY || feetY + height <= box.minY) continue;
      if (
        rx + PLAYER_RADIUS > box.minX &&
        rx - PLAYER_RADIUS < box.maxX &&
        pos.z + PLAYER_RADIUS > box.minZ &&
        pos.z - PLAYER_RADIUS < box.maxZ
      ) {
        const pushLeft = rx + PLAYER_RADIUS - box.minX;
        const pushRight = box.maxX - (rx - PLAYER_RADIUS);
        if (pushLeft < pushRight) {
          rx = box.minX - PLAYER_RADIUS - 0.0005;
        } else {
          rx = box.maxX + PLAYER_RADIUS + 0.0005;
        }
        vel.x = 0;
      }
    }

    rz = nextZ;
    const baseAfterX = world.getGroundHeight(rx, pos.z);
    const dzStep = rz - pos.z;
    if (Math.abs(dzStep) > 0.0001) {
      const probeOffset = Math.sign(dzStep) * (PLAYER_RADIUS * 0.65);
      const probeZ = rz + probeOffset;
      const distZ = Math.max(0.16, Math.abs(probeZ - pos.z));
      const groundAheadZ = world.getGroundHeight(rx, probeZ);
      const slopeZ = (groundAheadZ - baseAfterX) / distZ;
      if (slopeZ > 1.05 && groundAheadZ - feetY > 0.34) {
        rz = pos.z;
        vel.z = 0;
      }
    }

    // Resolve Z axis box colliders
    world.queryCollidersInAABB(
      rx - PLAYER_RADIUS,
      rx + PLAYER_RADIUS,
      Math.min(pos.z, rz) - PLAYER_RADIUS,
      Math.max(pos.z, rz) + PLAYER_RADIUS,
      _pcMoveCollQuery
    );
    for (let i = 0; i < _pcMoveCollQuery.length; i++) {
      const box = _pcMoveCollQuery[i];
      if (feetY + 0.35 >= box.maxY || feetY + height <= box.minY) continue;
      if (
        rx + PLAYER_RADIUS > box.minX &&
        rx - PLAYER_RADIUS < box.maxX &&
        rz + PLAYER_RADIUS > box.minZ &&
        rz - PLAYER_RADIUS < box.maxZ
      ) {
        const pushBack = rz + PLAYER_RADIUS - box.minZ;
        const pushFront = box.maxZ - (rz - PLAYER_RADIUS);
        if (pushBack < pushFront) {
          rz = box.minZ - PLAYER_RADIUS - 0.0005;
        } else {
          rz = box.maxZ + PLAYER_RADIUS + 0.0005;
        }
        vel.z = 0;
      }
    }

    // Resolve smooth cylinder-vs-cylinder collisions against living NPC soldiers
    for (const obs of dynamicObstacles) {
      if (feetY + 0.35 >= obs.y + obs.height || feetY + height <= obs.y) continue;
      const dx = rx - obs.x;
      const dz = rz - obs.z;
      const minDist = PLAYER_RADIUS + obs.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        const nx = dist > 0.0001 ? dx / dist : 0;
        const nz = dist > 0.0001 ? dz / dist : 1;
        const push = minDist - dist + 0.001;
        rx += nx * push;
        rz += nz * push;
        const vDot = vel.x * nx + vel.z * nz;
        if (vDot < 0) {
          vel.x -= vDot * nx;
          vel.z -= vDot * nz;
        }
      }
    }

    return { x: rx, z: rz };
  };

  return {
    camera,
    setDynamicObstacles(obstacles: DynamicObstacle[]) {
      dynamicObstacles = obstacles;
    },
    setReloadHandler(handler: (() => void) | null) {
      reloadHandler = handler;
    },
    setMagCheckHandler(handler: ((holding: boolean) => void) | null) {
      magCheckHandler = handler;
    },
    setWeaponSwitchHandler(handler: (() => void) | null) {
      weaponSwitchHandler = handler;
    },
    setPauseHandler(handler: (() => void) | null) {
      pauseHandler = handler;
    },
    setInteractHandler(handler: (() => boolean) | null) {
      interactHandler = handler;
    },
    setGrenadeHandler(handler: (() => boolean) | null) {
      grenadeHandler = handler;
    },
    triggerGrenade(): boolean {
      if (isDead) return false;
      slidePullHandlers?.setInspect?.(false);
      return grenadeHandler ? grenadeHandler() : false;
    },
    applyExplosionImpulse(blastX: number, blastY: number, blastZ: number, damage: number, shakePower: number) {
      if (isDead) return;
      const pwr = Math.max(0, Math.min(1, shakePower));
      suppression = Math.min(1, suppression + pwr * 0.92);
      impactBlur = Math.min(1, impactBlur + pwr * 0.72);
      shotFovPunch = Math.min(3.8, shotFovPunch + pwr * 3.2);
      recoilVelPitch -= pwr * 0.42;
      recoilVelYaw += (Math.random() - 0.5) * pwr * 0.55;
      recoilVelRoll += (Math.random() - 0.5) * pwr * 0.48;
      // Subtle radial pressure push
      const dx = pos.x - blastX;
      const dz = pos.z - blastZ;
      const d = Math.max(0.4, Math.hypot(dx, dz));
      vel.x += (dx / d) * pwr * 4.8;
      vel.z += (dz / d) * pwr * 4.8;
      if (d < 6.5 && pos.y >= blastY - 1.5) {
        vel.y = Math.max(vel.y, pwr * 2.2);
      }
      if (damage > 0 && playerHealthMode !== 'infinite') {
        playerHp = Math.max(0, playerHp - damage);
        timeSinceHit = 0;
        damageFlash = Math.min(1, damageFlash + Math.min(0.95, damage / 65));
        if (playerHp <= 0) {
          isDead = true;
          deathElapsed = 0;
          deathImpactPlayed = false;
          deathHeartbeatStage = 0;
          deathStartCamY = camMountY;
        }
      }
    },
    setPlayerHealthConfig(mode: TrainingHealthMode, customHp: number) {
      playerHealthMode = mode;
      playerCustomMaxHp = Math.max(20, Math.min(1000, Math.round(customHp || 100)));
      if (mode === 'infinite') {
        playerMaxHp = 999999;
        playerHp = 999999;
        isDead = false;
      } else if (mode === 'custom') {
        playerMaxHp = playerCustomMaxHp;
        playerHp = playerMaxHp;
        isDead = false;
      } else {
        playerMaxHp = 100;
        playerHp = Math.min(playerHp, 100);
        if (playerHp <= 0 || playerHp > 100) {
          playerHp = 100;
          isDead = false;
        }
      }
    },
    setSlidePullHandlers(handlers: SlidePullHandlers | null) {
      slidePullHandlers = handlers;
    },
    setControlSettings(settings: ControlSettings) {
      controlSettings = settings;
    },
    triggerReload() {
      if (!isDead && !isSlidePullBusyNow()) reloadHandler?.();
    },
    beginReloadHold() {
      beginReloadHoldInput();
    },
    endReloadHold() {
      endReloadHoldInput();
    },
    tryBeginSlidePull(clientX: number, clientY: number) {
      if (isDead || !slidePullHandlers || isSlidePullBusyNow()) return false;
      const canvas = scene.getEngine().getRenderingCanvas();
      if (!canvas) return false;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const normX = (clientX - rect.left) / rect.width;
      const normY = (clientY - rect.top) / rect.height;
      if (!slidePullHandlers.tryBeginAtPoint(normX, normY)) return false;
      pointerSlidePullActive = true;
      fireTapBufferTimer = 0;
      cancelReloadHoldInput();
      return true;
    },
    updateSlidePullDrag(dxPx: number, dyPx: number) {
      if (!pointerSlidePullActive || !slidePullHandlers) return;
      const canvas = scene.getEngine().getRenderingCanvas();
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      slidePullHandlers.drag(dxPx / rect.width, dyPx / rect.height);
    },
    endSlidePull() {
      endSlidePullAll();
    },
    toggleWeaponInspect() {
      if (isDead || isSlidePullBusyNow()) return false;
      return slidePullHandlers?.toggleInspect?.() ?? false;
    },
    setCombatStats(stats: CombatStatsSnapshot) {
      combatStats = stats;
    },
    wantsFire() {
      const blockGlockInspectFire =
        !touchControlsActive &&
        Boolean(combatStats.isInspectingWeapon) &&
        currentWeapon === 'glock';
      return (
        !isDead &&
        pointerLocked &&
        !effectiveCrawling &&
        !isSlidePullBusyNow() &&
        !blockGlockInspectFire &&
        isFireInputHeld()
      );
    },
    hasBufferedShotTap() {
      const blockGlockInspectFire =
        !touchControlsActive &&
        Boolean(combatStats.isInspectingWeapon) &&
        currentWeapon === 'glock';
      return (
        !isDead &&
        pointerLocked &&
        !effectiveCrawling &&
        !isSlidePullBusyNow() &&
        !blockGlockInspectFire &&
        fireTapBufferTimer > 0
      );
    },
    consumeBufferedShotTap() {
      fireTapBufferTimer = 0;
    },
    isAiming() {
      return !isDead && pointerLocked && !effectiveCrawling && !isSlidePullBusyNow() && isAimInputHeld();
    },
    isDeadState() {
      return isDead;
    },
    applyIncomingHit(
      damage: number,
      fromX: number,
      fromZ: number,
      hitZone: PlayerHitZone = 'chest',
      weaponId: WeaponId = 'ak'
    ) {
      if (isDead) return;
      if (playerHealthMode !== 'infinite') {
        playerHp = Math.max(0, playerHp - damage);
      }
      timeSinceHit = 0;

      const calSev =
        weaponId === 'sniper'
          ? 1.0
          : weaponId === 'shotgun'
            ? 0.92
            : weaponId === 'ak'
              ? 0.68
              : 0.44;
      const zoneSev =
        hitZone === 'head'
          ? 1.0
          : hitZone === 'chest'
            ? 0.84
            : hitZone === 'abdomen'
              ? 0.76
              : hitZone === 'leg'
                ? 0.56
                : 0.46;
      const woundSeverity = Math.min(1, calSev * 0.52 + zoneSev * 0.48);

      damageFlash = Math.min(1, damageFlash + 0.48 + woundSeverity * 0.34);
      suppression = Math.min(1, suppression + 0.42 + woundSeverity * 0.28);
      impactBlur = Math.min(1, impactBlur + 0.45 + woundSeverity * 0.38);

      playerBleedSeverity = Math.max(playerBleedSeverity, woundSeverity);
      playerBleedDuration = Math.max(playerBleedDuration, 3.0 + woundSeverity * 5.8);
      playerBleedTimer = playerBleedDuration;

      // True horizontal bullet travel vector (shooter -> player)
      const shotDist = Math.max(0.25, Math.hypot(pos.x - fromX, pos.z - fromZ));
      const bDirX = (pos.x - fromX) / shotDist;
      const bDirZ = (pos.z - fromZ) / shotDist;
      const pFwdX = Math.sin(smoothYaw);
      const pFwdZ = Math.cos(smoothYaw);
      const pRightX = Math.cos(smoothYaw);
      const pRightZ = -Math.sin(smoothYaw);
      const bLocalFwd = bDirX * pFwdX + bDirZ * pFwdZ;
      const bLocalRight = bDirX * pRightX + bDirZ * pRightZ;

      const dx = fromX - pos.x;
      const dz = fromZ - pos.z;
      const threatYaw = Math.atan2(dx, dz);
      const rel = threatYaw - smoothYaw;
      const flinchMul = 0.75 + zoneSev * 0.45;
      recoilVelPitch += (bLocalFwd < 0 ? -0.78 : 0.68) * flinchMul;
      recoilVelYaw += -bLocalRight * 0.48 * flinchMul;
      const hitSkewSign =
        Math.abs(bLocalRight) > 0.12
          ? bLocalRight > 0
            ? -1
            : 1
          : Math.sin(rel) >= 0
            ? -1
            : 1;
      camSkewRoll = Math.max(-0.21, Math.min(0.21, camSkewRoll + hitSkewSign * 0.085 * flinchMul));
      camSkewPitch = Math.max(
        -0.095,
        Math.min(0.095, camSkewPitch + (bLocalFwd < 0 ? -0.046 : 0.042) * flinchMul)
      );
      shotFovPunch = Math.min(3.2, shotFovPunch + 1.45 * flinchMul);
      adjustPending = true;
      adjustDelayTimer = 0.32;
      adjustPulseStage = 0;
      exertion = Math.min(1, exertion + 0.32 + woundSeverity * 0.22);
      audio.playPlayerHit();
      if (playerHp > 0) {
        audio.playBreath(true, Math.max(0.82, exertion), true);
        breathInhale = false;
        breathTimer = 0.28;

        const nonLethalStagger =
          (weaponId === 'sniper'
            ? 1.05
            : weaponId === 'shotgun'
              ? 0.96
              : weaponId === 'ak'
                ? 0.72
                : 0.48) *
          (0.75 + zoneSev * 0.35);
        vel.x += bDirX * nonLethalStagger;
        vel.z += bDirZ * nonLethalStagger;
      }

      if (playerHp <= 0) {
        isDead = true;
        deathElapsed = 0;
        deathImpactPlayed = false;
        deathHeartbeatStage = 0;
        deathStartCamY = camMountY;

        deathFallSide =
          Math.abs(bLocalRight) > 0.14
            ? bLocalRight > 0
              ? -1
              : 1
            : Math.random() > 0.5
              ? 1
              : -1;
        deathFallStyle = bLocalFwd > 0.28 ? 2 : Math.floor(Math.random() * 2);
        deathTargetRoll = deathFallSide * (1.20 + Math.random() * 0.22);
        if (bLocalFwd < -0.15) {
          // Shot from front -> falls backward in bullet travel direction (looking up)
          deathTargetPitch = -0.40 - Math.random() * 0.22;
        } else if (bLocalFwd > 0.15) {
          // Shot from behind -> falls forward in bullet travel direction (toward mud)
          deathTargetPitch = 0.36 + Math.random() * 0.18;
        } else {
          deathTargetPitch = -0.18 - Math.random() * 0.14;
        }
        deathTargetYawOffset = deathFallSide * (0.28 + Math.random() * 0.36);

        const kbSpeed =
          (weaponId === 'sniper'
            ? 3.2
            : weaponId === 'shotgun'
              ? 2.9
              : weaponId === 'ak'
                ? 2.4
                : 1.7) *
          (hitZone === 'head' ? 1.15 : 1.0);
        vel.x += bDirX * kbSpeed;
        vel.z += bDirZ * kbSpeed;

        activeMouseButtons.clear();
        endSlidePullAll();
        virtualFireHeld = false;
        virtualAimToggled = false;
        gamepadAimHeld = false;
        gamepadFireHeld = false;
        gamepadLeanLeftHeld = false;
        gamepadLeanRightHeld = false;
        gamepadSprintHeld = false;
        gamepadSprintToggled = false;
        cancelReloadHoldInput();
        fireTapBufferTimer = 0;
        recoilClimbPitch = 0;
        recoilClimbYaw = 0;
        recoilRecoveryDelay = 0;
        adjustPending = false;
        adjustPulseStage = 0;
        deathFallRoll = 0;
      }
    },
    applySuppression(amount: number) {
      if (isDead) return;
      suppression = Math.min(1, suppression + amount);
      recoilVelPitch -= amount * 0.14;
      recoilVelYaw += (Math.random() - 0.5) * amount * 0.18;
    },
    addWeaponRecoil(pitchKick: number, yawKick: number, rollKick = 0, climbFraction = 0.40) {
      const aimingNow =
        !isDead &&
        pointerLocked &&
        isAimInputHeld() &&
        !combatStats.isReloading &&
        !combatStats.isMagCheckBusy &&
        !isSlidePullBusyNow();

      if (timeSinceLastShot > 0.55) {
        burstShotCount = 0;
      }
      timeSinceLastShot = 0;
      burstShotCount += 1;

      // Real muzzle climb lifts aim upward (negative pitch in Babylon UniversalCamera)
      // and tracks accumulated offset so operator stance actively recovers back toward original aim
      const proneBraceScale = effectiveProne && !effectiveCrawling ? 0.68 : 1.0;
      const rawClimbPitch = -pitchKick * climbFraction * proneBraceScale;
      const maxClimbPitch = aimingNow ? -0.055 : -0.14;
      const nextClimbPitch = Math.max(maxClimbPitch, recoilClimbPitch + rawClimbPitch);
      const appliedClimbPitch = nextClimbPitch - recoilClimbPitch;

      const rawClimbYaw = yawKick * (aimingNow ? 0.14 : 0.24) * proneBraceScale;
      const maxClimbYaw = aimingNow ? 0.024 : 0.065;
      const nextClimbYaw = Math.max(-maxClimbYaw, Math.min(maxClimbYaw, recoilClimbYaw + rawClimbYaw));
      const appliedClimbYaw = nextClimbYaw - recoilClimbYaw;

      applyLookInput(appliedClimbYaw, appliedClimbPitch);
      recoilClimbPitch = nextClimbPitch;
      recoilClimbYaw = nextClimbYaw;
      recoilRecoveryDelay = aimingNow ? 0.032 : 0.048;

      // Controlled bodycam jolt with reduced intensity so rapid shots stay manageable
      const burstFactor = Math.min(1, (burstShotCount - 1) / 6);
      const heavyChance = (aimingNow ? 0.05 : 0.10) + burstFactor * (aimingNow ? 0.05 : 0.10);
      const isHeavyJolt = Math.random() < heavyChance || (burstShotCount >= 6 && burstShotCount % 6 === 0);

      // Crisp underdamped spring kick + rotational bodycam shock
      const shockScale = (aimingNow ? 0.44 : 0.78) * proneBraceScale;
      recoilPitch -= pitchKick * 0.85 * shockScale;
      recoilYaw += yawKick * 0.85 * shockScale;
      recoilRoll += rollKick * 0.85 * shockScale;
      recoilVelPitch -= pitchKick * 6.4 * shockScale;
      recoilVelYaw += yawKick * 5.8 * shockScale;
      recoilVelRoll += rollKick * 7.6 * shockScale;
      shotShakeAmp = Math.min(0.95, shotShakeAmp + (isHeavyJolt ? 0.36 : 0.18) * shockScale);
      shotFovPunch = Math.min(2.2, shotFovPunch + (aimingNow ? 0.42 : 0.85) * (isHeavyJolt ? 1.4 : 1.0));

      const skewScale = aimingNow ? 0.38 : 0.72;
      if (isHeavyJolt) {
        const joltSide = Math.random() < 0.5 ? -1 : 1;
        recoilVelRoll += joltSide * (1.0 + Math.random() * 0.6) * shockScale;
        recoilVelPitch -= (0.42 + Math.random() * 0.28) * shockScale;
        recoilVelYaw += (Math.random() - 0.5) * 0.75 * shockScale;
        landingDipVel -= 0.12 * shockScale;

        camSkewRoll = Math.max(
          -0.095,
          Math.min(0.095, camSkewRoll + joltSide * (0.026 + Math.random() * 0.022) * skewScale)
        );
        camSkewPitch = Math.max(
          -0.045,
          Math.min(0.045, camSkewPitch - (0.011 + Math.random() * 0.014) * skewScale)
        );
        camSkewYaw = Math.max(
          -0.035,
          Math.min(0.035, camSkewYaw + (Math.random() - 0.5) * 0.024 * skewScale)
        );
        camSkewX = Math.max(-0.009, Math.min(0.009, camSkewX + joltSide * 0.003 * skewScale));
        camSkewY = Math.max(-0.010, Math.min(0.010, camSkewY - 0.004 * skewScale));
        impactBlur = Math.min(0.65, impactBlur + 0.14 * shockScale);
      } else {
        camSkewRoll = Math.max(-0.095, Math.min(0.095, camSkewRoll + rollKick * 0.24 * skewScale));
        camSkewPitch = Math.max(-0.045, Math.min(0.045, camSkewPitch - pitchKick * 0.12 * skewScale));
        impactBlur = Math.min(0.65, impactBlur + Math.min(0.16, pitchKick * (aimingNow ? 1.5 : 2.6)));
      }

      adjustPending = true;
      adjustDelayTimer = aimingNow ? 0.18 : 0.24;
      adjustPulseStage = 0;
    },
    triggerCameraHandAdjust() {
      if (isDead) return;
      const fixSign = camSkewRoll !== 0 ? -Math.sign(camSkewRoll) : 1;
      camSkewRollVel += fixSign * 0.72;
      camSkewPitchVel += camSkewPitch < 0 ? 0.42 : -0.36;
      camSkewYawVel += -Math.sign(camSkewYaw || fixSign) * 0.28;
      camSkewX = Math.max(-0.012, Math.min(0.012, camSkewX + fixSign * 0.004));
      camSkewY = Math.max(-0.012, Math.min(0.012, camSkewY + 0.004));
      recoilVelRoll += fixSign * 0.58;
      recoilVelPitch += 0.28;
      landingDipVel -= 0.22;
      impactBlur = Math.max(impactBlur, 0.24);
      recoilRecoveryDelay = 0;
      adjustPending = true;
      adjustDelayTimer = 0.075;
      adjustPulseStage = 1;
    },
    setVirtualFire(firing: boolean) {
      if (firing && !virtualFireHeld && !effectiveCrawling) {
        fireTapBufferTimer = 0.075;
      }
      virtualFireHeld = firing;
    },
    toggleAim() {
      if (isDead) return false;
      if (effectiveCrawling) {
        virtualAimToggled = false;
        return false;
      }
      virtualAimToggled = !virtualAimToggled;
      if (virtualAimToggled) {
        slidePullHandlers?.setInspect?.(false);
      }
      return virtualAimToggled;
    },
    setPointerLocked(locked: boolean) {
      pointerLocked = locked;
      if (!locked) {
        keys.clear();
        activeMouseButtons.clear();
        isDragging = false;
        endSlidePullAll();
        virtualFireHeld = false;
        gamepadAimHeld = false;
        gamepadFireHeld = false;
        gamepadLeanLeftHeld = false;
        gamepadLeanRightHeld = false;
        gamepadSprintHeld = false;
        gamepadSprintToggled = false;
        cancelReloadHoldInput();
        fireTapBufferTimer = 0;
        virtualInput.moveX = 0;
        virtualInput.moveY = 0;
        virtualInput.sprint = false;
        virtualInput.lean = 0;
      }
    },
    toggleFlashlight() {
      if (isDead) return flashlightOn;
      flashlightOn = !flashlightOn;
      flashlight.intensity = flashlightOn && currentTacticalDevice !== 'laser' ? 44 : 0;
      audio.playFlashlightClick();
      return flashlightOn;
    },
    setFlashlight(on: boolean) {
      if (isDead) return;
      if (flashlightOn !== on) {
        flashlightOn = on;
        flashlight.intensity = flashlightOn && currentTacticalDevice !== 'laser' ? 44 : 0;
      }
    },
    setFlashlightTransform(worldPos: Vector3, worldDir: Vector3) {
      hasRigFlashPose = true;
      rigFlashPos.copyFrom(worldPos);
      rigFlashDir.copyFrom(worldDir);
      if (rigFlashDir.lengthSquared() > 1e-6) {
        rigFlashDir.normalize();
      } else {
        rigFlashDir.set(0, 0, 1);
      }
      flashlight.position.copyFrom(rigFlashPos);
      flashlight.direction.copyFrom(rigFlashDir);
    },
    triggerJump() {
      doJump();
    },
    triggerCrouchOrSlide() {
      doCrouchOrSlide(isActionHeld('sprint') || virtualInput.sprint || gamepadSprintHeld || gamepadSprintToggled);
    },
    triggerProne() {
      doProneToggle();
    },
    setVirtualInput(partial: Partial<VirtualInputState>) {
      if (partial.moveX !== undefined) virtualInput.moveX = partial.moveX;
      if (partial.moveY !== undefined) virtualInput.moveY = partial.moveY;
      if (partial.sprint !== undefined) virtualInput.sprint = partial.sprint;
      if (partial.lean !== undefined) virtualInput.lean = partial.lean;
    },
    addLookDelta(dx: number, dy: number) {
      if (isDead) return;
      const aimingNow = isAimInputHeld();
      const sniperZoomFactor = aimingNow && currentWeapon === 'sniper' ? 0.34 : 1;
      const sensScale =
        (aimingNow ? controlSettings.sensitivity.touchAds : controlSettings.sensitivity.touchNormal) *
        sniperZoomFactor;
      const sensitivity = 0.0038 * sensScale;
      applyPlayerLookWithRecoilComp(dx * sensitivity, dy * sensitivity);
    },
    resetPosition() {
      this.teleportTo(defaultSpawnX, defaultSpawnZ, defaultSpawnYaw);
    },
    teleportTo(spawnX: number, spawnZ: number, spawnYaw = defaultSpawnYaw) {
      const y0 = world.getGroundHeight(spawnX, spawnZ);
      pos.set(spawnX, y0, spawnZ);
      vel.set(0, 0, 0);
      grounded = true;
      crouchToggled = false;
      effectiveCrouching = false;
      proneToggled = false;
      effectiveProne = false;
      effectiveCrawling = false;
      proneBlend = 0;
      crawlDirFwd = 0;
      crawlDirStrafe = 0;
      currentHeight = STAND_HEIGHT;
      slideTimer = 0;
      targetYaw = spawnYaw;
      targetPitch = 0.02;
      smoothYaw = spawnYaw;
      smoothYawVel = 0;
      smoothPitch = 0.02;
      smoothPitchVel = 0;
      prevSmoothYaw = spawnYaw;
      prevSmoothPitch = 0.02;
      latestYawRate = 0;
      latestPitchRate = 0;
      latestFwdSpeed = 0;
      latestStrafeSpeed = 0;
      smoothTurnRoll = 0;
      smoothTurnRollVel = 0;
      smoothTurnPitchDip = 0;
      gaitBlend = 0;
      freeAimYaw = 0;
      freeAimPitch = 0;
      smoothFreeYaw = 0;
      smoothFreeYawVel = 0;
      smoothFreePitch = 0;
      smoothFreePitchVel = 0;
      camMountY = STAND_CAM_OFFSET;
      camMountVel = 0;
      prevVelX = 0;
      prevVelZ = 0;
      prevHorizSpeed = 0;
      smoothAccelFwd = 0;
      smoothAccelStrafe = 0;
      bodyMomentumPitch = 0;
      bodyMomentumPitchVel = 0;
      bodyMomentumRoll = 0;
      bodyMomentumRollVel = 0;
      harnessDip = 0;
      harnessDipVel = 0;
      stamina = 100;
      distanceTraveled = 0;
      leanValue = 0;
      leanVel = 0;
      smoothLeanOffset = 0;
      smoothLeanForwardPeek = 0;
      virtualInput.lean = 0;
      playerHp = playerHealthMode === 'infinite' ? 999999 : playerMaxHp;
      isDead = false;
      damageFlash = 0;
      suppression = 0;
      timeSinceHit = 10;
      exertion = 0;
      breathInhale = true;
      breathTimer = 0.8;
      deathFallRoll = 0;
      deathElapsed = 0;
      deathFallSide = 1;
      deathFallStyle = 0;
      deathImpactPlayed = false;
      deathHeartbeatStage = 0;
      deathStartCamY = STAND_CAM_OFFSET;
      deathTargetPitch = -0.40;
      deathTargetRoll = 1.24;
      deathTargetYawOffset = 0.34;
      playerBleedTimer = 0;
      playerBleedDuration = 0;
      playerBleedSeverity = 0;
      recoilPitch = 0;
      recoilYaw = 0;
      recoilRoll = 0;
      shotFovPunch = 0;
      recoilVelPitch = 0;
      recoilVelYaw = 0;
      recoilVelRoll = 0;
      recoilClimbPitch = 0;
      recoilClimbYaw = 0;
      recoilRecoveryDelay = 0;
      stepJoltPitch = 0;
      stepJoltPitchVel = 0;
      stepJoltRoll = 0;
      stepJoltRollVel = 0;
      timeSinceLastShot = 10;
      burstShotCount = 0;
      shotShakeAmp = 0;
      camSkewPitch = 0;
      camSkewPitchVel = 0;
      camSkewYaw = 0;
      camSkewYawVel = 0;
      camSkewRoll = 0;
      camSkewRollVel = 0;
      camSkewX = 0;
      camSkewY = 0;
      adjustPending = false;
      adjustDelayTimer = 0;
      adjustPulseStage = 0;
      adjustNudgeTimer = 0;
      fireTapBufferTimer = 0;
      activeMouseButtons.clear();
      virtualFireHeld = false;
      virtualAimToggled = false;
      gamepadAimHeld = false;
      gamepadFireHeld = false;
      gamepadLeanLeftHeld = false;
      gamepadLeanRightHeld = false;
      gamepadSprintHeld = false;
      gamepadSprintToggled = false;
    },
    setAuthoritativeHp(hp: number) {
      playerHp = Math.max(0, Math.min(100, hp));
      if (playerHp <= 0 && !isDead) {
        isDead = true;
        deathElapsed = 0;
        deathImpactPlayed = false;
        deathHeartbeatStage = 0;
        deathStartCamY = camMountY;
      }
    },
    healPlayer(amount: number) {
      if (isDead || playerHealthMode === 'infinite') return;
      playerHp = Math.min(playerMaxHp, playerHp + Math.max(0, amount));
      playerBleedTimer = 0;
      playerBleedSeverity = 0;
      damageFlash = Math.max(0, damageFlash - 0.5);
    },
    update(dt: number, elapsedSec: number, optics: OpticsConfig) {
      const clampedDt = Math.max(0.0005, Math.min(Number.isFinite(dt) ? dt : 0.016, 0.05));
      const springSteps = clampedDt > 0.02 ? 4 : 2;
      const subDt = clampedDt / springSteps;
      touchControlsActive = optics.touchControls;
      currentWeapon = optics.selectedWeapon;
      if (currentWeapon !== 'glock') {
        endSlidePullAll();
      }

      timeSinceHit += clampedDt;
      damageFlash = Math.max(0, damageFlash - clampedDt * 0.85);
      suppression = Math.max(0, suppression - clampedDt * 0.36);

      if (!isDead && playerBleedTimer > 0) {
        playerBleedTimer = Math.max(0, playerBleedTimer - clampedDt);
        if (!isMultiplayer && playerHealthMode !== 'infinite' && playerHp > 12) {
          const bleedDrain = (0.45 + playerBleedSeverity * 0.90) * clampedDt;
          playerHp = Math.max(12, playerHp - bleedDrain);
        }
        if (playerBleedTimer <= 0) {
          playerBleedSeverity = 0;
          playerBleedDuration = 0;
        }
      }

      if (
        !isMultiplayer &&
        !isDead &&
        playerHealthMode !== 'infinite' &&
        playerBleedTimer <= 0 &&
        timeSinceHit > 5.0 &&
        playerHp < playerMaxHp
      ) {
        playerHp = Math.min(playerMaxHp, playerHp + 3.2 * clampedDt);
      }

      if (isTrainingMode && isDead && deathElapsed >= 2.6) {
        this.resetPosition();
      }

      if (isDead) {
        deathElapsed += clampedDt;
        if (deathElapsed >= 1.15 && deathHeartbeatStage === 0) {
          deathHeartbeatStage = 1;
          audio.playHeartbeat(0.76);
        } else if (deathElapsed >= 2.45 && deathHeartbeatStage === 1) {
          deathHeartbeatStage = 2;
          audio.playHeartbeat(0.46);
        } else if (deathElapsed >= 3.85 && deathHeartbeatStage === 2) {
          deathHeartbeatStage = 3;
          audio.playHeartbeat(0.22);
        }
        if (deathElapsed >= 5.25 && document.pointerLockElement) {
          document.exitPointerLock();
        }
      }

      // Heartbeat audio when wounded or pinned under heavy fire
      if (!isDead && (playerHp < 52 || suppression > 0.38)) {
        heartbeatTimer -= clampedDt;
        if (heartbeatTimer <= 0) {
          const stress = Math.max((55 - playerHp) / 55, suppression);
          audio.playHeartbeat(stress);
          heartbeatTimer = Math.max(0.46, 0.92 - stress * 0.44);
        }
      }

      // 0. Poll USB Gamepad (HTML5 Gamepad API)
      let gpForward = 0;
      let gpStrafe = 0;
      gamepadAimHeld = false;
      gamepadFireHeld = false;
      gamepadLeanLeftHeld = false;
      gamepadLeanRightHeld = false;
      gamepadSprintHeld = false;

      if (controlSettings.gamepadEnabled && pointerLocked) {
        const activePads = getTargetGamepads(controlSettings.gamepadIndex);
        if (activePads.length > 0) {
          const dz = Math.max(0.03, Math.min(0.45, controlSettings.sensitivity.gamepadDeadzone));
          const gb = controlSettings.gamepadBindings;

          gpForward =
            readPadsBindingStrength(activePads, gb.moveForward, dz) -
            readPadsBindingStrength(activePads, gb.moveBackward, dz);
          gpStrafe =
            readPadsBindingStrength(activePads, gb.moveRight, dz) -
            readPadsBindingStrength(activePads, gb.moveLeft, dz);

          const rx =
            readPadsBindingStrength(activePads, gb.lookRight, dz) -
            readPadsBindingStrength(activePads, gb.lookLeft, dz);
          const rawRy =
            readPadsBindingStrength(activePads, gb.lookDown, dz) -
            readPadsBindingStrength(activePads, gb.lookUp, dz);
          const ry = controlSettings.sensitivity.gamepadInvertY ? -rawRy : rawRy;

          const nextActions: Partial<Record<GamepadAction, boolean>> = {};
          const checkAction = (action: GamepadAction): boolean => {
            const active = isPadsBindingActive(activePads, gb[action]);
            nextActions[action] = active;
            return active;
          };
          const justPressed = (action: GamepadAction, active: boolean): boolean =>
            active && !(prevGamepadActions[action] ?? false);

          if (!isDead) {
            gamepadAimHeld = checkAction('aim');
            gamepadFireHeld = checkAction('fire');
            if (justPressed('fire', gamepadFireHeld) && !effectiveCrawling) {
              fireTapBufferTimer = 0.075;
            }
            gamepadLeanLeftHeld = checkAction('leanLeft');
            gamepadLeanRightHeld = checkAction('leanRight');
            gamepadSprintHeld = checkAction('sprint');
            if (justPressed('sprint', gamepadSprintHeld)) {
              gamepadSprintToggled = !gamepadSprintToggled;
            }
            if (gpForward <= 0.15) {
              gamepadSprintToggled = false;
            }
            if (justPressed('jump', checkAction('jump'))) {
              doJump();
            }
            if (justPressed('crouch', checkAction('crouch'))) {
              doCrouchOrSlide(gamepadSprintHeld || gamepadSprintToggled || isActionHeld('sprint'));
            }
            if (justPressed('prone', checkAction('prone'))) {
              doProneToggle();
            }
            const gpReloadHeld = checkAction('reload');
            if (gpReloadHeld && !wasGamepadReloadHeld) {
              beginReloadHoldInput();
            } else if (!gpReloadHeld && wasGamepadReloadHeld) {
              endReloadHoldInput();
            }
            wasGamepadReloadHeld = gpReloadHeld;
            if (justPressed('flashlight', checkAction('flashlight'))) {
              flashlightOn = !flashlightOn;
              flashlight.intensity = flashlightOn && currentTacticalDevice !== 'laser' ? 44 : 0;
              audio.playFlashlightClick();
            }
            if (justPressed('switchWeapon', checkAction('switchWeapon'))) {
              weaponSwitchHandler?.();
            }
          } else if (wasGamepadReloadHeld) {
            wasGamepadReloadHeld = false;
            endReloadHoldInput();
          }
          if (justPressed('pause', checkAction('pause'))) {
            pauseHandler?.();
          }

          if (!isDead && (Math.abs(rx) > 0 || Math.abs(ry) > 0)) {
            const aimingLook = gamepadAimHeld || isActionHeld('aim') || virtualAimToggled;
            const sniperZoomFactor = aimingLook && currentWeapon === 'sniper' ? 0.34 : 1;
            const sens =
              (aimingLook
                ? controlSettings.sensitivity.gamepadAds
                : controlSettings.sensitivity.gamepadNormal) * sniperZoomFactor;
            const curve = (v: number) =>
              Math.sign(v) * (Math.abs(v) * 0.45 + Math.pow(Math.abs(v), 2.0) * 0.55);
            const yawDelta = curve(rx) * 2.65 * sens * clampedDt;
            const pitchDelta = curve(ry) * 1.85 * sens * clampedDt;
            applyPlayerLookWithRecoilComp(yawDelta, pitchDelta);
          }

          prevGamepadActions = nextActions;
        } else {
          prevGamepadActions = {};
          gamepadSprintToggled = false;
          if (wasGamepadReloadHeld) {
            wasGamepadReloadHeld = false;
            endReloadHoldInput();
          }
        }
      } else {
        prevGamepadActions = {};
        gamepadSprintToggled = false;
        if (wasGamepadReloadHeld) {
          wasGamepadReloadHeld = false;
          endReloadHoldInput();
        }
      }

      if (isDead) {
        cancelReloadHoldInput();
      } else if (reloadInputHeld && !reloadCheckTriggered) {
        reloadHoldElapsed += clampedDt;
        if (reloadHoldElapsed >= HOLD_MAG_CHECK_SEC) {
          reloadCheckTriggered = true;
          magCheckHandler?.(true);
        }
      }

      // 1. Determine stance & desired speed
      const { ceilingY } = getFloorAndCeiling(pos.x, pos.z, pos.y);
      const forcedProne = ceilingY - pos.y < CROUCH_HEIGHT + 0.04;
      const forcedCrouch = !forcedProne && ceilingY - pos.y < STAND_HEIGHT + 0.04;
      const isProne = (proneToggled || forcedProne) && !isDead && slideTimer <= 0;
      const isCrouching = !isProne && (crouchToggled || forcedCrouch || isDead);
      effectiveProne = isProne;
      effectiveCrouching = isCrouching;
      proneBlend += ((isProne ? 1 : 0) - proneBlend) * (1 - Math.exp(-9.5 * clampedDt));

      const busyReloadOrCheck =
        combatStats.isReloading || Boolean(combatStats.isMagCheckBusy) || isSlidePullBusyNow();

      const kbFwdCode = controlSettings.keyBindings.moveForward;
      const kbBackCode = controlSettings.keyBindings.moveBackward;
      const kbLeftCode = controlSettings.keyBindings.moveLeft;
      const kbRightCode = controlSettings.keyBindings.moveRight;

      const kbForward = isDead
        ? 0
        : (keys.has(kbFwdCode) || activeMouseButtons.has(kbFwdCode) || keys.has('ArrowUp') ? 1 : 0) -
          (keys.has(kbBackCode) || activeMouseButtons.has(kbBackCode) || keys.has('ArrowDown') ? 1 : 0);
      const kbStrafe = isDead
        ? 0
        : (keys.has(kbRightCode) || activeMouseButtons.has(kbRightCode) || keys.has('ArrowRight') ? 1 : 0) -
          (keys.has(kbLeftCode) || activeMouseButtons.has(kbLeftCode) || keys.has('ArrowLeft') ? 1 : 0);

      const forwardInput = isDead
        ? 0
        : Math.abs(kbForward) > 0.05
          ? kbForward
          : Math.abs(gpForward) > 0.05
            ? gpForward
            : virtualInput.moveY;
      const strafeInput = isDead
        ? 0
        : Math.abs(kbStrafe) > 0.05
          ? kbStrafe
          : Math.abs(gpStrafe) > 0.05
            ? gpStrafe
            : virtualInput.moveX;
      const effectiveStrafeInput = strafeInput;
      const analogMagnitude = Math.min(1, Math.hypot(forwardInput, effectiveStrafeInput));

      const isCrawlingNow = isProne && grounded && (analogMagnitude > 0.08 || prevHorizSpeed > 0.18);
      effectiveCrawling = isCrawlingNow;
      if (isCrawlingNow) {
        fireTapBufferTimer = 0;
        virtualAimToggled = false;
      }

      const aimingNow =
        !isDead && pointerLocked && !isCrawlingNow && isAimInputHeld() && !busyReloadOrCheck;

      const wantsWalkSlow =
        isActionHeld('slowWalk') ||
        (controlSettings.keyBindings.slowWalk === 'AltLeft' && keys.has('AltRight')) ||
        aimingNow;
      const wantsSprint =
        !isDead &&
        !aimingNow &&
        !isProne &&
        (isActionHeld('sprint') || virtualInput.sprint || gamepadSprintHeld || gamepadSprintToggled) &&
        forwardInput > 0.25 &&
        !isCrouching &&
        !wantsWalkSlow &&
        stamina > 4;

      if (slideTimer > 0) {
        slideTimer = Math.max(0, slideTimer - clampedDt);
      }

      const sinY = Math.sin(targetYaw);
      const cosY = Math.cos(targetYaw);
      const fwdX = sinY;
      const fwdZ = cosY;
      const rightX = cosY;
      const rightZ = -sinY;

      let wishX = fwdX * forwardInput + rightX * effectiveStrafeInput;
      let wishZ = fwdZ * forwardInput + rightZ * effectiveStrafeInput;
      const wishLen = Math.hypot(wishX, wishZ);
      if (wishLen > 0.001) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }

      let maxSpeed = 4.05 * analogMagnitude;
      if (isDead) {
        maxSpeed = 0;
      } else if (slideTimer > 0) {
        maxSpeed = 8.4 * (0.45 + 0.55 * (slideTimer / 0.56));
        wishX = slideDir.x;
        wishZ = slideDir.z;
      } else if (isProne) {
        const absFwd = Math.abs(forwardInput);
        const absStr = Math.abs(effectiveStrafeInput);
        const dirWeight = Math.max(0.001, absFwd + absStr);
        const baseFwdSpeed = forwardInput < 0 ? 0.94 : 1.24;
        const blendedCrawlCap = (baseFwdSpeed * absFwd + 0.68 * absStr) / dirWeight;
        maxSpeed = blendedCrawlCap * analogMagnitude;
      } else if (isCrouching) {
        maxSpeed = 2.35 * analogMagnitude;
      } else if (wantsWalkSlow) {
        maxSpeed = 2.1 * analogMagnitude;
      } else if (wantsSprint && wishLen > 0.1) {
        maxSpeed = 6.75;
      }

      if (wantsSprint && grounded && wishLen > 0.1 && slideTimer <= 0) {
        stamina = Math.max(0, stamina - 22 * clampedDt);
        exertion = Math.min(1, exertion + 0.34 * clampedDt);
      } else {
        stamina = Math.min(100, stamina + 16 * clampedDt);
        const recoveryRate = analogMagnitude > 0.2 ? 0.065 : 0.12;
        exertion = Math.max(0, exertion - recoveryRate * clampedDt);
      }
      const fatigueFloor = Math.max(
        (100 - stamina) / 115,
        playerHp < 72 ? (72 - playerHp) / 72 : 0,
        suppression * 0.65
      );
      const effectiveExertion = Math.min(1, Math.max(exertion, fatigueFloor));

      const currentHorizSpeed = Math.hypot(vel.x, vel.z);
      const targetSpeedMag = Math.hypot(wishX * maxSpeed, wishZ * maxSpeed);
      const isStopping = targetSpeedMag < 0.25 && currentHorizSpeed > 0.35;
      const isStarting = currentHorizSpeed < 0.8 && targetSpeedMag > 0.8;
      const accel = grounded
        ? slideTimer > 0
          ? 18
          : isStarting
            ? 10.2
            : isStopping
              ? 11.4
              : 13.0
        : 4.2;
      const targetVx = wishX * maxSpeed;
      const targetVz = wishZ * maxSpeed;
      const lerpAlpha = 1 - Math.exp(-accel * clampedDt);
      vel.x += (targetVx - vel.x) * lerpAlpha;
      vel.z += (targetVz - vel.z) * lerpAlpha;

      const rawAccelX = (vel.x - prevVelX) / Math.max(0.001, clampedDt);
      const rawAccelZ = (vel.z - prevVelZ) / Math.max(0.001, clampedDt);
      prevVelX = vel.x;
      prevVelZ = vel.z;
      const cosSmooth = Math.cos(smoothYaw);
      const sinSmooth = Math.sin(smoothYaw);
      const localAccelFwd = rawAccelX * sinSmooth + rawAccelZ * cosSmooth;
      const localAccelStrafe = rawAccelX * cosSmooth - rawAccelZ * sinSmooth;
      const accelSmoothAlpha = 1 - Math.exp(-10.5 * clampedDt);
      smoothAccelFwd += (localAccelFwd - smoothAccelFwd) * accelSmoothAlpha;
      smoothAccelStrafe += (localAccelStrafe - smoothAccelStrafe) * accelSmoothAlpha;

      if (!grounded) {
        vel.y += GRAVITY * clampedDt;
        coyoteTimer = Math.max(0, coyoteTimer - clampedDt);
      } else {
        coyoteTimer = 0.11;
      }

      const targetH = isProne
        ? PRONE_HEIGHT
        : isCrouching || slideTimer > 0
          ? CROUCH_HEIGHT
          : STAND_HEIGHT;
      currentHeight += (targetH - currentHeight) * (1 - Math.exp(-11.5 * clampedDt));

      const prevX = pos.x;
      const prevZ = pos.z;

      const resolved = resolveHorizontalCollisions(
        pos.x + vel.x * clampedDt,
        pos.z + vel.z * clampedDt,
        pos.y,
        currentHeight
      );
      pos.x = resolved.x;
      pos.z = resolved.z;

      let nextY = pos.y + vel.y * clampedDt;
      const fc = getFloorAndCeiling(pos.x, pos.z, pos.y);

      if (nextY + currentHeight > fc.ceilingY) {
        nextY = fc.ceilingY - currentHeight;
        if (vel.y > 0) vel.y = 0;
      }

      if (nextY <= fc.floorY + 0.01 && vel.y <= 0) {
        if (!grounded && vel.y < -3.2) {
          const impactSpeed = Math.abs(vel.y);
          landingDipVel -= Math.min(2.6, impactSpeed * 0.23);
          harnessDipVel -= Math.min(2.2, impactSpeed * 0.19);
          impactBlur = Math.min(1.0, impactSpeed / 11.0);
          if (impactSpeed > 4.2) {
            const landSide = Math.random() < 0.5 ? -1 : 1;
            camSkewRoll = Math.max(-0.16, Math.min(0.16, camSkewRoll + landSide * 0.055));
            camSkewPitch = Math.max(-0.07, Math.min(0.07, camSkewPitch + 0.032));
            adjustPending = true;
            adjustDelayTimer = 0.26;
            adjustPulseStage = 0;
          }
          audio.playLanding(impactSpeed);
        }
        nextY = fc.floorY;
        vel.y = 0;
        grounded = true;
      } else if (nextY > fc.floorY + 0.05) {
        grounded = false;
      }

      pos.y = nextY;

      const actualMoveX = pos.x - prevX;
      const actualMoveZ = pos.z - prevZ;
      const actualHorizDist = Math.hypot(actualMoveX, actualMoveZ);
      const dispFwd = actualMoveX * sinSmooth + actualMoveZ * cosSmooth;
      const dispStrafe = actualMoveX * cosSmooth - actualMoveZ * sinSmooth;

      const horizSpeed = Math.hypot(vel.x, vel.z);
      latestFwdSpeed = vel.x * sinSmooth + vel.z * cosSmooth;
      latestStrafeSpeed = vel.x * cosSmooth - vel.z * sinSmooth;
      if (grounded && prevHorizSpeed > 3.6 && horizSpeed < prevHorizSpeed - 1.5 * clampedDt && isStopping) {
        // Sudden stop weight-shift forward impulse
        bodyMomentumPitchVel += 0.24;
        harnessDipVel -= 0.14;
      }
      prevHorizSpeed = horizSpeed;
      distanceTraveled += actualHorizDist;

      const dirAlpha = 1 - Math.exp(-10.5 * clampedDt);
      const targetCrawlDirFwd = isProne
        ? Math.max(-1, Math.min(1, latestFwdSpeed / (latestFwdSpeed < 0 ? 0.94 : 1.24)))
        : 0;
      const targetCrawlDirStrafe = isProne
        ? Math.max(-1, Math.min(1, latestStrafeSpeed / 0.68))
        : 0;
      crawlDirFwd += (targetCrawlDirFwd - crawlDirFwd) * dirAlpha;
      crawlDirStrafe += (targetCrawlDirStrafe - crawlDirStrafe) * dirAlpha;
      if (Math.abs(crawlDirFwd) < 0.005) crawlDirFwd = 0;
      if (Math.abs(crawlDirStrafe) < 0.005) crawlDirStrafe = 0;

      let stance: MovementStance = 'IDLE';
      if (!grounded) {
        stance = 'AIRBORNE';
      } else if (slideTimer > 0) {
        stance = 'SLIDE';
      } else if (isProne) {
        stance = horizSpeed > 0.14 || analogMagnitude > 0.08 ? 'CRAWL' : 'PRONE';
      } else if (isCrouching) {
        stance = 'CROUCH';
      } else if (horizSpeed > 5.1) {
        stance = 'SPRINT';
      } else if (horizSpeed > 0.35) {
        stance = wantsWalkSlow ? 'TACTICAL' : 'WALK';
      }
      effectiveCrawling = isProne && grounded && (horizSpeed > 0.14 || analogMagnitude > 0.08);

      const blockLean =
        isDead ||
        combatStats.isReloading ||
        Boolean(combatStats.isMagCheckBusy) ||
        isSlidePullBusyNow();
      const kbLean = blockLean ? 0 : (isActionHeld('leanRight') ? 1 : 0) - (isActionHeld('leanLeft') ? 1 : 0);
      const gpLean = blockLean ? 0 : (gamepadLeanRightHeld ? 1 : 0) - (gamepadLeanLeftHeld ? 1 : 0);
      const leanInput = blockLean
        ? 0
        : kbLean !== 0
          ? kbLean
          : gpLean !== 0
            ? gpLean
            : Math.abs(virtualInput.lean) > 0.02
              ? Math.max(-1, Math.min(1, virtualInput.lean))
              : 0;

      // Smooth organic second-order spring so leaning / prone corner-peek accelerates & settles fluidly
      const leanStiffness = isProne ? 68 : 78;
      const leanDamping = isProne ? 14.8 : 15.6;
      const leanDenom = 1 + subDt * leanDamping + subDt * subDt * leanStiffness;
      for (let s = 0; s < springSteps; s++) {
        leanVel = (leanVel + subDt * leanStiffness * (leanInput - leanValue)) / leanDenom;
        leanValue = Math.max(-1.05, Math.min(1.05, leanValue + subDt * leanVel));
      }
      if (Math.abs(leanInput) < 0.002 && Math.abs(leanValue) < 0.002 && Math.abs(leanVel) < 0.005) {
        leanValue = 0;
        leanVel = 0;
      }

      // While prone, Q/E peeks laterally around L-shaped trench corners with a controlled shoulder roll
      const desiredLeanOffset = leanValue * (0.56 + 0.24 * proneBlend);
      const desiredForwardPeek = Math.abs(leanValue) * (0.075 + 0.095 * proneBlend);
      let safeLeanOffset = desiredLeanOffset;
      let safeForwardPeek = desiredForwardPeek;
      if (Math.abs(desiredLeanOffset) > 0.005 || desiredForwardPeek > 0.005) {
        const leanRightX = Math.cos(smoothYaw);
        const leanRightZ = -Math.sin(smoothYaw);
        const leanFwdX = Math.sin(smoothYaw);
        const leanFwdZ = Math.cos(smoothYaw);
        const minHeadCheckY = isProne ? pos.y + 0.18 : pos.y + 0.35;
        const maxHeadCheckY = pos.y + Math.max(currentHeight, isProne ? 0.54 : currentHeight);
        const collidesAt = (latDist: number, fwdDist: number) => {
          const testX = pos.x + leanRightX * latDist + leanFwdX * fwdDist;
          const testZ = pos.z + leanRightZ * latDist + leanFwdZ * fwdDist;
          world.queryCollidersInAABB(testX - 0.24, testX + 0.24, testZ - 0.24, testZ + 0.24, _pcLeanCollQuery);
          for (let i = 0; i < _pcLeanCollQuery.length; i++) {
            const box = _pcLeanCollQuery[i];
            if (minHeadCheckY >= box.maxY || maxHeadCheckY <= box.minY) continue;
            if (overlapsXZ(testX, testZ, 0.24, box)) return true;
          }
          return false;
        };
        if (collidesAt(desiredLeanOffset, desiredForwardPeek)) {
          let lo = 0;
          let hi = 1;
          for (let step = 0; step < 5; step++) {
            const mid = (lo + hi) * 0.5;
            if (collidesAt(desiredLeanOffset * mid, desiredForwardPeek * mid)) hi = mid;
            else lo = mid;
          }
          safeLeanOffset = desiredLeanOffset * lo;
          safeForwardPeek = desiredForwardPeek * lo;
        }
      }
      const leanFollowAlpha = 1 - Math.exp(-16 * clampedDt);
      smoothLeanOffset += (safeLeanOffset - smoothLeanOffset) * leanFollowAlpha;
      smoothLeanForwardPeek += (safeForwardPeek - smoothLeanForwardPeek) * leanFollowAlpha;

      let deadMountTarget = deathStartCamY;
      let deadFallGravCurve = 0;
      if (isDead) {
        const fallP = Math.min(1, deathElapsed / 0.84);
        deadFallGravCurve =
          fallP < 0.76
            ? Math.pow(fallP / 0.76, 1.85) * 0.90
            : 0.90 + (1 - Math.pow(1 - (fallP - 0.76) / 0.24, 2.0)) * 0.10;
        if (deathFallStyle === 2) {
          const kneePhase = Math.min(1, fallP / 0.38);
          const topplePhase = Math.max(0, (fallP - 0.38) / 0.62);
          const kneeY = deathStartCamY * 0.56;
          deadMountTarget =
            fallP < 0.38
              ? deathStartCamY + (kneeY - deathStartCamY) * Math.pow(kneePhase, 1.4)
              : kneeY + (0.18 - kneeY) * Math.pow(topplePhase, 1.75);
        } else {
          deadMountTarget = deathStartCamY + (0.18 - deathStartCamY) * deadFallGravCurve;
        }
        if (fallP >= 0.84 && !deathImpactPlayed) {
          deathImpactPlayed = true;
          audio.playLanding(4.4);
          camMountVel -= 1.05;
          landingDipVel -= 1.15;
          impactBlur = Math.min(1, impactBlur + 0.65);
        }
      }

      const crawlCycleActivity =
        isProne && grounded ? Math.min(1, gaitBlend * Math.min(1, actualHorizDist / Math.max(0.0005, clampedDt * 0.42))) : 0;
      const proneMountY = PRONE_CAM_OFFSET - 0.052 * crawlCycleActivity;
      const baseMountTargetY =
        slideTimer > 0
          ? SLIDE_CAM_OFFSET
          : isProne
            ? proneMountY
            : isCrouching
              ? CROUCH_CAM_OFFSET
              : STAND_CAM_OFFSET;
      const targetMountY = isDead ? deadMountTarget : baseMountTargetY;
      const mountK = isDead ? 102 : isProne ? 92 : 118;
      const mountDamp = isDead ? 14.5 : isProne ? 16.0 : 17.6;
      const mountDenom = 1 + subDt * mountDamp + subDt * subDt * mountK;

      // Body momentum lean from acceleration, braking & lateral weight transfer
      const targetMomPitch = !isDead
        ? Math.tanh(-smoothAccelFwd * 0.0022 + latestFwdSpeed * 0.0026) * 0.032 * (aimingNow ? 0.45 : 1.0)
        : 0;
      const targetMomRoll = !isDead
        ? Math.tanh(-smoothAccelStrafe * 0.0030 - latestStrafeSpeed * 0.0022) * 0.038 * (aimingNow ? 0.35 : 1.0)
        : 0;
      const momPitchDenom = 1 + subDt * 11.5 + subDt * subDt * 64;
      const momRollDenom = 1 + subDt * 11.8 + subDt * subDt * 68;
      for (let s = 0; s < springSteps; s++) {
        camMountVel = (camMountVel + subDt * mountK * (targetMountY - camMountY)) / mountDenom;
        camMountY = Math.max(0.16, Math.min(1.72, camMountY + subDt * camMountVel));
        bodyMomentumPitchVel =
          (bodyMomentumPitchVel + subDt * 64 * (targetMomPitch - bodyMomentumPitch)) / momPitchDenom;
        bodyMomentumPitch += subDt * bodyMomentumPitchVel;
        bodyMomentumRollVel =
          (bodyMomentumRollVel + subDt * 68 * (targetMomRoll - bodyMomentumRoll)) / momRollDenom;
        bodyMomentumRoll += subDt * bodyMomentumRollVel;
      }

      const targetGait = !isDead && grounded && slideTimer <= 0
        ? Math.min(1, Math.max(0, (horizSpeed - (isProne ? 0.07 : 0.14)) / (isProne ? 0.38 : 0.85)))
        : 0;
      gaitBlend += (targetGait - gaitBlend) * (1 - Math.exp(-8.5 * clampedDt));

      const aimDamp = aimingNow ? (optics.selectedWeapon === 'sniper' ? 0.24 : optics.selectedWeapon === 'shotgun' ? 0.30 : 0.34) : 1.0;
      let walkBobY = 0;
      let walkBobX = 0;
      let walkBobRoll = 0;
      let walkBobPitch = 0;
      let walkBobYaw = 0;
      if (gaitBlend > 0.005) {
        const absDispFwd = Math.abs(dispFwd);
        const absDispStrafe = Math.abs(dispStrafe);
        const strafeShare = absDispStrafe / Math.max(1e-5, absDispFwd + absDispStrafe);
        const phaseSign = dispFwd < -0.0004 && absDispFwd >= absDispStrafe * 0.65 ? -1 : 1;
        if (isProne) {
          // Displacement-locked crawl phase (zero limb sliding when blocked against walls or stationary)
          const cycleMeters = 0.96 - 0.28 * strafeShare;
          stridePhase += phaseSign * (actualHorizDist / cycleMeters) * Math.PI * 2;
        } else {
          // Displacement-locked bipedal stride (1 full cycle = 2 steps = 2π rad).
          // Real tactical stride lengths prevent moon-walking / gliding across terrain.
          let baseCycleMeters: number;
          if (isCrouching) {
            baseCycleMeters = 1.24 + Math.min(0.14, horizSpeed * 0.04);
          } else if (aimingNow) {
            baseCycleMeters = 1.32 + Math.min(0.16, horizSpeed * 0.05);
          } else if (horizSpeed <= 4.15) {
            const wT = Math.min(1, horizSpeed / 4.15);
            baseCycleMeters = 1.40 + (1.76 - 1.40) * wT;
          } else {
            const sT = Math.min(1, (horizSpeed - 4.15) / 2.65);
            baseCycleMeters = 1.76 + (2.22 - 1.76) * sT;
          }
          const cycleMeters = Math.max(0.95, baseCycleMeters - 0.16 * strafeShare);
          stridePhase += (actualHorizDist / cycleMeters) * Math.PI * 2;
        }
        const s = Math.sin(stridePhase);
        const c = Math.cos(stridePhase);
        // Rounded anatomical foot-strike or elbow-crawl pull & asymmetric left/right stride
        const heelWave = Math.pow(Math.abs(s), 1.38);
        const pushWave = Math.sin(stridePhase * 2 - 0.48);
        const asym = 1 + 0.055 * Math.sin(stridePhase * 0.5);
        const mudRollNoise = Math.sin(stridePhase * 1.5 + 0.8) * 0.12 + Math.cos(elapsedSec * 2.7) * 0.07;
        const moveRatio = isProne
          ? Math.min(1.0, actualHorizDist / Math.max(0.0005, clampedDt * 0.72))
          : Math.min(1.0, actualHorizDist / Math.max(0.0008, clampedDt * 1.25));
        const ampScale = isProne
          ? Math.min(1.12, (0.32 + horizSpeed / 1.15) * (0.25 + 0.75 * moveRatio)) * gaitBlend
          : Math.min(1.22, 0.28 + horizSpeed / 4.35) * (isCrouching ? 0.56 : 1.0) * aimDamp * (0.35 + 0.65 * moveRatio) * gaitBlend;

        if (isProne) {
          const crawlStrafeRatio = Math.min(1, Math.abs(latestStrafeSpeed) / Math.max(0.15, horizSpeed));
          // Chest dips during pull-through, rocks toward the bracing elbow & twists slightly with each thrust
          walkBobY = (-heelWave * 0.015 + pushWave * 0.009) * ampScale * asym;
          walkBobX = (c * 0.026 + s * 0.009 * crawlStrafeRatio) * ampScale;
          walkBobRoll = (c * 0.038 + mudRollNoise * 0.009) * ampScale;
          walkBobPitch = (pushWave * 0.015 + heelWave * 0.008) * ampScale;
          walkBobYaw = s * 0.018 * ampScale;
        } else {
          walkBobY = (-heelWave * 0.038 + pushWave * 0.0055) * ampScale * asym;
          walkBobX = (c * 0.023 + Math.sin(stridePhase * 2) * 0.0025) * ampScale;
          walkBobRoll = (c * 0.020 + mudRollNoise * 0.010) * ampScale;
          walkBobPitch = (pushWave * 0.0095 + heelWave * 0.0045) * ampScale;
          walkBobYaw = (s * 0.009 + Math.sin(stridePhase * 0.5) * 0.0025) * ampScale;
        }

        const stepThreshold = isProne ? 0.16 : 0.35;
        const didActuallyAdvance = actualHorizDist > (isProne ? 0.0008 : 0.0012);
        if (didActuallyAdvance && horizSpeed > stepThreshold && ((prevSinPhase < 0 && s >= 0) || (prevSinPhase > 0 && s <= 0))) {
          const isLeft = s >= 0;
          const stepSide = isLeft ? 1 : -1;
          const surface = world.isOnDuckboard(pos.x, pos.z) && pos.y < -0.95 ? 'wood' : 'mud';
          if (isProne) {
            const crawlInt = 0.52 + Math.min(1, horizSpeed / 1.18) * 0.48;
            stepJoltPitchVel += 0.15 * crawlInt;
            stepJoltRollVel += stepSide * 0.20 * crawlInt;
            harnessDipVel -= 0.09 * crawlInt;
            audio.playProneCrawl(crawlInt, isLeft, surface);
          } else {
            const stepIntensity = Math.min(1.32, 0.32 + horizSpeed / 5.1) * (isCrouching ? 0.54 : 1.0) * aimDamp;
            stepJoltPitchVel += 0.22 * stepIntensity;
            stepJoltRollVel += stepSide * (0.22 + (isLeft ? 0.03 : 0)) * stepIntensity;
            landingDipVel -= 0.13 * stepIntensity;
            harnessDipVel -= 0.16 * stepIntensity;

            const stepAudioIntensity =
              (0.34 + (horizSpeed / 6.75) * 0.72) * (isCrouching ? 0.66 : 1.0);
            audio.playFootstep(stepAudioIntensity, isLeft, surface, horizSpeed);
          }
        }
        prevSinPhase = s;
      }

      // Continuous multi-frequency chest-harness sway & breathing (authentic bodycam micro-motion)
      const breathRate = 1.45 + effectiveExertion * 3.1;
      const breathAmp = (0.0068 + effectiveExertion * 0.012) * (1 - gaitBlend * 0.55);
      const breathBobY = !isDead ? Math.sin(elapsedSec * breathRate) * breathAmp * aimDamp : 0;
      const breathBobX = !isDead ? Math.sin(elapsedSec * (breathRate * 0.55) + 0.5) * 0.0046 * (1 - gaitBlend * 0.55) * aimDamp : 0;
      const breathBobPitch = !isDead
        ? Math.cos(elapsedSec * breathRate) * (0.0034 + effectiveExertion * 0.0064) * (1 - gaitBlend * 0.55) * aimDamp
        : 0;

      const harnessEnergy = (1 + effectiveExertion * 1.15) * aimDamp;
      const harnessSwayRoll = !isDead
        ? (Math.sin(elapsedSec * 0.85) * 0.0115 +
            Math.sin(elapsedSec * 1.93 + 0.7) * 0.0058 +
            Math.cos(elapsedSec * 3.41) * 0.0024) *
          harnessEnergy
        : 0;
      const harnessSwayPitch = !isDead
        ? (Math.sin(elapsedSec * 1.17 + 0.4) * 0.0068 + Math.cos(elapsedSec * 2.53) * 0.0032) *
          harnessEnergy
        : 0;
      const harnessSwayYaw = !isDead
        ? (Math.cos(elapsedSec * 0.73 + 1.1) * 0.0078 + Math.sin(elapsedSec * 1.61) * 0.0034) *
          harnessEnergy
        : 0;

      const bobY = walkBobY + breathBobY;
      const bobX = walkBobX + breathBobX;
      const bobRoll = walkBobRoll;
      const bobPitch = walkBobPitch + breathBobPitch;

      if (!isDead) {
        // Trigger faster breathing promptly when starting sprint or recovering from exertion
        if (stance === 'SPRINT' && breathTimer > 0.42 && effectiveExertion > 0.18) {
          breathTimer = 0.12;
        }
        breathTimer -= clampedDt;
        if (breathTimer <= 0) {
          const adsSteady = aimingNow && effectiveExertion < 0.45 ? 0.45 : 1.0;
          const level = Math.max(0.06, effectiveExertion * adsSteady);
          const isHeavy = level >= 0.30 || stance === 'SPRINT';
          audio.playBreath(isHeavy, level, breathInhale);

          if (level < 0.16) {
            // Calm ambient chest-mic breath cycle
            breathTimer = breathInhale ? 1.15 : 1.75;
          } else if (level < 0.45) {
            // Brisk tactical breathing
            breathTimer = breathInhale ? 0.46 : 0.64;
          } else {
            // Heavy ragged sprint panting ("ofegante")
            const halfCycle = Math.max(0.24, 0.52 - level * 0.25);
            breathTimer = breathInhale ? halfCycle * 0.85 : halfCycle * 1.12;
          }
          breathInhale = !breathInhale;
        }
      }

      fireTapBufferTimer = Math.max(0, fireTapBufferTimer - clampedDt);
      timeSinceLastShot += clampedDt;
      shotShakeAmp *= Math.exp(-8.5 * clampedDt);

      // Sub-stepped implicit spring-dampers for landing, footfalls, vest harness & ballistic recoil
      const landDenom = 1 + subDt * 15.2 + subDt * subDt * 136;
      const harnDenom = 1 + subDt * 10.2 + subDt * subDt * 86;
      const joltPDenom = 1 + subDt * 16.5 + subDt * subDt * 175;
      const joltRDenom = 1 + subDt * 14.4 + subDt * subDt * 152;
      const recPDenom = 1 + subDt * 13.6 + subDt * subDt * 148;
      const recYDenom = 1 + subDt * 12.8 + subDt * subDt * 135;
      const recRDenom = 1 + subDt * 13.8 + subDt * subDt * 155;
      for (let s = 0; s < springSteps; s++) {
        landingDipVel = (landingDipVel - subDt * 136 * landingDip) / landDenom;
        landingDip += landingDipVel * subDt;
        harnessDipVel = (harnessDipVel - subDt * 86 * harnessDip) / harnDenom;
        harnessDip += harnessDipVel * subDt;
        stepJoltPitchVel = (stepJoltPitchVel - subDt * 175 * stepJoltPitch) / joltPDenom;
        stepJoltPitch += stepJoltPitchVel * subDt;
        stepJoltRollVel = (stepJoltRollVel - subDt * 152 * stepJoltRoll) / joltRDenom;
        stepJoltRoll += stepJoltRollVel * subDt;

        recoilVelPitch = (recoilVelPitch - subDt * 148 * recoilPitch) / recPDenom;
        recoilPitch += recoilVelPitch * subDt;
        recoilVelYaw = (recoilVelYaw - subDt * 135 * recoilYaw) / recYDenom;
        recoilYaw += recoilVelYaw * subDt;
        recoilVelRoll = (recoilVelRoll - subDt * 155 * recoilRoll) / recRDenom;
        recoilRoll += recoilVelRoll * subDt;
      }
      impactBlur = Math.max(0, impactBlur - clampedDt * 2.8);
      shotFovPunch *= Math.exp(-13.5 * clampedDt);
      if (shotFovPunch < 0.01) shotFovPunch = 0;

      // Post-fire bodycam readjustment ("se balança muito forte ele tenta ajustar quando para de atirar")
      if (!isDead) {
        const skewMag = Math.abs(camSkewRoll) + Math.abs(camSkewPitch) + Math.abs(camSkewYaw);
        if (timeSinceLastShot >= 0.22 && adjustPending) {
          if (adjustDelayTimer > 0) {
            adjustDelayTimer = Math.max(0, adjustDelayTimer - clampedDt);
          } else if (adjustPulseStage === 0) {
            if (skewMag > 0.012) {
              adjustPulseStage = 1;
              adjustNudgeTimer = 0.14;
              const fixRollSign = camSkewRoll !== 0 ? -Math.sign(camSkewRoll) : 1;
              const mag = Math.min(1, skewMag / 0.12);
              // Tactile hand nudge / vest re-seat impulse
              camSkewRollVel += fixRollSign * (0.28 + 0.36 * mag);
              camSkewPitchVel += -Math.sign(camSkewPitch || -1) * (0.14 + 0.20 * mag);
              landingDipVel += 0.16 * mag;
              recoilVelRoll += fixRollSign * 0.20 * mag;
            } else {
              adjustPulseStage = 2;
            }
          } else if (adjustPulseStage === 1) {
            adjustNudgeTimer -= clampedDt;
            camSkewRoll += camSkewRollVel * clampedDt;
            camSkewPitch += camSkewPitchVel * clampedDt;
            camSkewYaw += camSkewYawVel * clampedDt;
            camSkewRollVel *= Math.exp(-5.5 * clampedDt);
            camSkewPitchVel *= Math.exp(-5.5 * clampedDt);
            camSkewYawVel *= Math.exp(-5.5 * clampedDt);
            if (adjustNudgeTimer <= 0) {
              adjustPulseStage = 2;
            }
          } else if (adjustPulseStage === 2) {
            // Underdamped human correction spring (ζ ≈ 0.63 -> slight natural overshoot & settle)
            const adjK = 42;
            const adjDamp = 8.2;
            camSkewRollVel += (-adjK * camSkewRoll - adjDamp * camSkewRollVel) * clampedDt;
            camSkewRoll += camSkewRollVel * clampedDt;
            camSkewPitchVel += (-adjK * camSkewPitch - adjDamp * camSkewPitchVel) * clampedDt;
            camSkewPitch += camSkewPitchVel * clampedDt;
            camSkewYawVel += (-adjK * camSkewYaw - adjDamp * camSkewYawVel) * clampedDt;
            camSkewYaw += camSkewYawVel * clampedDt;

            const shiftDecay = Math.exp(-6.5 * clampedDt);
            camSkewX *= shiftDecay;
            camSkewY *= shiftDecay;

            const velMag =
              Math.abs(camSkewRollVel) + Math.abs(camSkewPitchVel) + Math.abs(camSkewYawVel);
            if (skewMag < 0.0025 && velMag < 0.008) {
              camSkewRoll = 0;
              camSkewPitch = 0;
              camSkewYaw = 0;
              camSkewRollVel = 0;
              camSkewPitchVel = 0;
              camSkewYawVel = 0;
              camSkewX = 0;
              camSkewY = 0;
              adjustPending = false;
              adjustPulseStage = 0;
            }
          }
        } else {
          // While still firing or waiting during reaction delay, damp skew velocities softly
          const waitDamp = Math.exp(-10 * clampedDt);
          camSkewRollVel *= waitDamp;
          camSkewPitchVel *= waitDamp;
          camSkewYawVel *= waitDamp;
        }
      }

      // Active operator recoil recovery: fights muzzle climb between shots and returns aim to original point
      if (recoilRecoveryDelay > 0) {
        recoilRecoveryDelay = Math.max(0, recoilRecoveryDelay - clampedDt);
      } else if (!isDead && (Math.abs(recoilClimbPitch) > 1e-5 || Math.abs(recoilClimbYaw) > 1e-5)) {
        const recRate = aimingNow ? 11.5 : 7.4;
        const alpha = 1 - Math.exp(-recRate * clampedDt);
        let stepPitch = -recoilClimbPitch * alpha;
        let stepYaw = -recoilClimbYaw * alpha;

        const minSettle = 0.035 * clampedDt;
        if (Math.abs(recoilClimbPitch) <= minSettle) {
          stepPitch = -recoilClimbPitch;
        } else if (Math.abs(stepPitch) < minSettle) {
          stepPitch = Math.sign(-recoilClimbPitch) * minSettle;
        }
        if (Math.abs(recoilClimbYaw) <= minSettle) {
          stepYaw = -recoilClimbYaw;
        } else if (Math.abs(stepYaw) < minSettle) {
          stepYaw = Math.sign(-recoilClimbYaw) * minSettle;
        }

        applyLookInput(stepYaw, stepPitch);
        recoilClimbPitch += stepPitch;
        recoilClimbYaw += stepYaw;
      }

      // 5. Free-aim ADS/sprint/reload transitions, natural torso alignment & chest-rig rotational inertia
      if (aimingNow || (!isDead && busyReloadOrCheck)) {
        // Transfer free-aim offset into camera/body orientation so sights/reload stay centered in front of the bodycam
        const adsDecay = Math.exp(-16 * clampedDt);
        const nextFreeYaw = freeAimYaw * adsDecay;
        const nextFreePitch = freeAimPitch * adsDecay;
        targetYaw += freeAimYaw - nextFreeYaw;
        targetPitch = clampPitch(targetPitch + (freeAimPitch - nextFreePitch));
        freeAimYaw = Math.abs(nextFreeYaw) < 1e-5 ? 0 : nextFreeYaw;
        freeAimPitch = Math.abs(nextFreePitch) < 1e-5 ? 0 : nextFreePitch;
      } else if (stance === 'SPRINT' || isDead) {
        const sprintDecay = Math.exp((isDead ? -6 : -7.5) * clampedDt);
        freeAimYaw *= sprintDecay;
        freeAimPitch *= sprintDecay;
      } else {
        // Natural human posture catch-up: torso gently squares behind aimed arms without drifting world aim!
        const alignRate = horizSpeed > 0.35 ? 1.85 : 0.42;
        const alignDecay = Math.exp(-alignRate * clampedDt);
        const nextFreeYaw = freeAimYaw * alignDecay;
        const nextFreePitch = freeAimPitch * Math.exp(-(alignRate * 0.55) * clampedDt);
        targetYaw += freeAimYaw - nextFreeYaw;
        targetPitch = clampPitch(targetPitch + (freeAimPitch - nextFreePitch));
        freeAimYaw = nextFreeYaw;
        freeAimPitch = nextFreePitch;
      }

      // Unconditionally stable sub-stepped 2nd-order torso & chest-cam spring
      const camSpringK = aimingNow ? 520 : 320;
      const camSpringDamp = aimingNow ? 43.0 : 32.5;
      const camDenom = 1 + subDt * camSpringDamp + subDt * subDt * camSpringK;
      const freeSpringK = 360;
      const freeSpringDamp = 32.0;
      const freeDenom = 1 + subDt * freeSpringDamp + subDt * subDt * freeSpringK;
      for (let s = 0; s < springSteps; s++) {
        smoothYawVel = (smoothYawVel + subDt * camSpringK * (targetYaw - smoothYaw)) / camDenom;
        smoothYaw += smoothYawVel * subDt;
        smoothPitchVel =
          (smoothPitchVel + subDt * camSpringK * (targetPitch - smoothPitch)) / camDenom;
        smoothPitch = clampPitch(smoothPitch + smoothPitchVel * subDt);

        smoothFreeYawVel =
          (smoothFreeYawVel + subDt * freeSpringK * (freeAimYaw - smoothFreeYaw)) / freeDenom;
        smoothFreeYaw = Math.max(
          -MAX_FREE_YAW * 1.12,
          Math.min(MAX_FREE_YAW * 1.12, smoothFreeYaw + smoothFreeYawVel * subDt)
        );
        smoothFreePitchVel =
          (smoothFreePitchVel + subDt * freeSpringK * (freeAimPitch - smoothFreePitch)) / freeDenom;
        smoothFreePitch = Math.max(
          -MAX_FREE_PITCH_UP * 1.12,
          Math.min(MAX_FREE_PITCH_DOWN * 1.12, smoothFreePitch + smoothFreePitchVel * subDt)
        );
      }

      if (!Number.isFinite(smoothYaw)) {
        smoothYaw = targetYaw;
        smoothYawVel = 0;
      }
      if (!Number.isFinite(smoothPitch)) {
        smoothPitch = targetPitch;
        smoothPitchVel = 0;
      }

      const invDt = 1 / Math.max(0.001, clampedDt);
      const yawRate = Math.max(-16, Math.min(16, (smoothYaw - prevSmoothYaw) * invDt));
      const pitchRate = Math.max(-16, Math.min(16, (smoothPitch - prevSmoothPitch) * invDt));
      prevSmoothYaw = smoothYaw;
      prevSmoothPitch = smoothPitch;
      latestYawRate = yawRate;
      latestPitchRate = pitchRate;

      // Soft-saturated chest-harness turn roll + subtle turn pitch dip (human shoulder inertia)
      const targetTurnRoll = Math.tanh(-yawRate * 0.24) * 0.088;
      const turnDenom = 1 + subDt * 16.5 + subDt * subDt * 125;
      for (let s = 0; s < springSteps; s++) {
        smoothTurnRollVel =
          (smoothTurnRollVel + subDt * 125 * (targetTurnRoll - smoothTurnRoll)) / turnDenom;
        smoothTurnRoll = Math.max(-0.11, Math.min(0.11, smoothTurnRoll + smoothTurnRollVel * subDt));
      }
      const targetTurnDip = Math.min(0.028, Math.abs(yawRate) * 0.0065);
      smoothTurnPitchDip += (targetTurnDip - smoothTurnPitchDip) * (1 - Math.exp(-12 * clampedDt));

      const leanRoll = -leanValue * (0.32 + 0.34 * proneBlend);
      const leanDrop = -Math.abs(leanValue) * (0.072 * (1 - 0.80 * proneBlend));
      const strafeCamRoll = -latestStrafeSpeed * 0.0085 * (busyReloadOrCheck ? 0.25 : 1);
      const slideRoll = slideTimer > 0 ? 0.14 * (slideTimer / 0.56) : 0;
      const sprintPitchTilt = stance === 'SPRINT' ? 0.024 : 0;

      let deadPitchTilt = 0;
      let deadYawOffset = 0;
      if (isDead) {
        const fallP = Math.min(1, deathElapsed / 0.84);
        const rollCurve = Math.pow(fallP, 1.48);
        const pitchCurve = deadFallGravCurve;
        const settleJolt = fallP > 0.78 ? Math.sin(((fallP - 0.78) / 0.22) * Math.PI) * 0.055 : 0;
        deathFallRoll = deathTargetRoll * rollCurve + deathFallSide * settleJolt;
        deadPitchTilt = deathTargetPitch * pitchCurve - settleJolt * 0.65;
        deadYawOffset = deathTargetYawOffset * rollCurve;
      } else {
        deathFallRoll = 0;
      }

      const shotJitterPitch = !isDead ? Math.sin(elapsedSec * 58.0) * 0.0072 * shotShakeAmp : 0;
      const shotJitterYaw = !isDead ? Math.cos(elapsedSec * 49.0 + 1.3) * 0.0062 * shotShakeAmp : 0;
      const shotJitterRoll = !isDead ? Math.sin(elapsedSec * 43.0 + 0.6) * 0.016 * shotShakeAmp : 0;

      const totalHarnessDip = landingDip * 0.55 + harnessDip * 0.45;
      const camX =
        pos.x +
        Math.cos(smoothYaw) * (smoothLeanOffset + bobX + camSkewX) +
        Math.sin(smoothYaw) * smoothLeanForwardPeek;
      const camZ =
        pos.z -
        Math.sin(smoothYaw) * (smoothLeanOffset + bobX + camSkewX) +
        Math.cos(smoothYaw) * smoothLeanForwardPeek;
      const rawCamY = pos.y + camMountY + leanDrop + bobY + totalHarnessDip + camSkewY;
      const camY = !isDead ? Math.max(pos.y + (isProne || proneBlend > 0.15 ? 0.31 : 0.24), rawCamY) : rawCamY;

      camera.position.set(camX, camY, camZ);
      camera.rotation.set(
        smoothPitch +
          recoilPitch +
          camSkewPitch +
          shotJitterPitch +
          stepJoltPitch +
          bobPitch +
          harnessSwayPitch +
          bodyMomentumPitch +
          smoothTurnPitchDip +
          sprintPitchTilt +
          deadPitchTilt -
          totalHarnessDip * 0.28,
        smoothYaw +
          deadYawOffset +
          recoilYaw +
          camSkewYaw +
          shotJitterYaw +
          walkBobYaw +
          harnessSwayYaw,
        bobRoll +
          stepJoltRoll +
          harnessSwayRoll +
          smoothTurnRoll +
          strafeCamRoll +
          bodyMomentumRoll +
          leanRoll +
          slideRoll +
          deathFallRoll +
          recoilRoll +
          camSkewRoll +
          shotJitterRoll
      );
      camera.computeWorldMatrix();
      const targetMinZ =
        combatStats.isInspectingWeapon || isSlidePullBusyNow() || isProne || proneBlend > 0.05
          ? 0.015
          : 0.05;
      if (camera.minZ !== targetMinZ) {
        camera.minZ = targetMinZ;
      }

      // Dynamic velocity & ADS scaled FOV
      const speedFovBoost = stance === 'SPRINT' ? 6.5 : stance === 'SLIDE' ? 8.5 : 0;
      const baseFov = aimingNow
        ? optics.selectedWeapon === 'sniper'
          ? optics.fovDegrees * 0.80
          : optics.fovDegrees * 0.78
        : optics.fovDegrees;
      const targetFovRad = ((baseFov + speedFovBoost + shotFovPunch) * Math.PI) / 180;
      camera.fov += (targetFovRad - camera.fov) * (1 - Math.exp(-9.5 * clampedDt));

      // Update tactical flashlight parameters (exact emitter pos & forward dir come from weapon tip / left-hand rig)
      currentTacticalDevice = optics.tacticalDevice;
      const isNight = optics.lightingPreset === 'night';
      const tunnelDark = world.getTunnelDarkness(pos.x, pos.z, pos.y);
      const trenchDepth = Math.max(0, Math.min(1, (-0.35 - pos.y) / 1.05));
      const nowAcousticMs = performance.now();
      if (nowAcousticMs - lastAcousticProbeMs >= 70) {
        lastAcousticProbeMs = nowAcousticMs;
        probeAcousticSpace(
          camera.position,
          world,
          tunnelDark,
          trenchDepth,
          'full',
          cachedAcousticProfile
        );
      }
      audio.setEnvironment(tunnelDark, trenchDepth, cachedAcousticProfile);
      const darkBoost = isNight ? 1 : tunnelDark;
      flashlight.angle = isNight ? 1.62 : 1.38 + 0.24 * darkBoost;
      flashlight.exponent = isNight ? 2.1 : 2.9 - 0.8 * darkBoost;
      flashlight.range = isNight ? 96 : 72 + 24 * darkBoost;
      flashlight.intensity =
        flashlightOn && !isDead && optics.tacticalDevice !== 'laser'
          ? isNight
            ? 148
            : 78 + 70 * darkBoost
          : 0;
      if (hasRigFlashPose) {
        flashlight.position.copyFrom(rigFlashPos);
        flashlight.direction.copyFrom(rigFlashDir);
      } else {
        const camMat = camera.getWorldMatrix();
        const flCosP = Math.cos(smoothFreePitch);
        _pcLocalFlashDir.set(
          flCosP * Math.sin(smoothFreeYaw),
          -Math.sin(smoothFreePitch),
          flCosP * Math.cos(smoothFreeYaw)
        );
        Vector3.TransformNormalToRef(_pcLocalFlashDir, camMat, _pcLookDir).normalize();
        smoothFlashDir.copyFrom(_pcLookDir);
        flashlight.position.set(
          camX + _pcLookDir.x * 0.65,
          camY - 0.14 + _pcLookDir.y * 0.65,
          camZ + _pcLookDir.z * 0.65
        );
        flashlight.direction.copyFrom(smoothFlashDir);
      }

      const headingDeg = (((smoothYaw * 180) / Math.PI) % 360 + 360) % 360;
      const sprintImpact = stance === 'SPRINT' ? 0.22 : stance === 'SLIDE' ? 0.45 : 0;
      const woundDamageShader = isDead
        ? Math.max(0.35, 0.92 - Math.min(0.55, deathElapsed * 0.12))
        : Math.min(1, Math.max(damageFlash, Math.max(0, (70 - playerHp) / 70) * 0.72));

      let deathBlurShader = 0;
      let eyelidCloseShader = 0;
      if (isDead) {
        if (deathElapsed <= 0.85) {
          deathBlurShader = (deathElapsed / 0.85) * 0.34;
        } else {
          deathBlurShader = Math.min(
            1,
            0.34 + 0.66 * Math.pow(Math.min(1, (deathElapsed - 0.85) / 3.80), 0.85)
          );
        }

        const easeCos = (u: number) => 0.5 - 0.5 * Math.cos(Math.max(0, Math.min(1, u)) * Math.PI);
        if (deathElapsed <= 0.90) {
          eyelidCloseShader = easeCos(deathElapsed / 0.90) * 0.16;
        } else if (deathElapsed <= 1.60) {
          eyelidCloseShader = 0.16 + easeCos((deathElapsed - 0.90) / 0.70) * 0.66;
        } else if (deathElapsed <= 2.30) {
          eyelidCloseShader = 0.82 - easeCos((deathElapsed - 1.60) / 0.70) * 0.52;
        } else if (deathElapsed <= 3.05) {
          eyelidCloseShader = 0.30 + easeCos((deathElapsed - 2.30) / 0.75) * 0.65;
        } else if (deathElapsed <= 3.80) {
          eyelidCloseShader = 0.95 - easeCos((deathElapsed - 3.05) / 0.75) * 0.39;
        } else if (deathElapsed <= 5.20) {
          eyelidCloseShader = 0.56 + easeCos((deathElapsed - 3.80) / 1.40) * 0.44;
        } else {
          eyelidCloseShader = 1.0;
        }
      }
      const deathDisconnected = isDead && deathElapsed >= 5.32;

      return {
        impactBlur: Math.max(impactBlur, sprintImpact),
        damageShader: woundDamageShader,
        suppressionShader: suppression,
        deathBlurShader,
        eyelidCloseShader,
        telemetry: {
          fps: Math.round(scene.getEngine().getFps()),
          drawCalls: 0,
          activeMeshes: scene.getActiveMeshes().length,
          speedMs: horizSpeed,
          stance,
          stamina,
          leanAmount: leanValue,
          flashlightOn,
          altitude: pos.y,
          headingDeg,
          distanceTraveled,
          isCrouching,
          isProne,
          isCrawling: effectiveCrawling,
          ammo: combatStats.ammo,
          maxAmmo: combatStats.maxAmmo,
          magAmmo: combatStats.magAmmo,
          chambered: combatStats.chambered,
          isReloading: combatStats.isReloading,
          isCheckingMag: combatStats.isCheckingMag,
          isInspectingWeapon: Boolean(combatStats.isInspectingWeapon),
          isAiming: aimingNow,
          playerHp: playerHealthMode === 'infinite' ? 999999 : Math.round(playerHp),
          isDead,
          deathDisconnected,
          friendlyFireTimer: combatStats.friendlyFireTimer,
          enemiesRemaining: combatStats.enemiesRemaining,
          alliesRemaining: combatStats.alliesRemaining,
          grenades: combatStats.grenades ?? 0,
          isThrowingGrenade: Boolean(combatStats.isThrowingGrenade),
          nearbyBenchWeapon: combatStats.nearbyBenchWeapon ?? null,
          trainingHits: combatStats.trainingHits ?? 0,
          trainingHeadshots: combatStats.trainingHeadshots ?? 0,
          trainingLastDamage: combatStats.trainingLastDamage ?? 0,
          trainingLastZone: combatStats.trainingLastZone ?? null,
          trainingMaxHp: playerHealthMode === 'infinite' ? 999999 : playerMaxHp,
          zombieWave: combatStats.zombieWave,
          zombiesRemainingInWave: combatStats.zombiesRemainingInWave,
          zombieKills: combatStats.zombieKills,
          zombieHordeActive: combatStats.zombieHordeActive,
          zombieIntermissionSec: combatStats.zombieIntermissionSec,
          zombieBossActive: combatStats.zombieBossActive,
          zombieWaveBannerTimer: combatStats.zombieWaveBannerTimer,
        },
      };
    },
    getBodyState(): PlayerBodyState {
      const bleedIntensity =
        !isDead && playerBleedTimer > 0
          ? Math.min(1, playerBleedSeverity * Math.min(1, playerBleedTimer / 1.5))
          : 0;
      return {
        x: pos.x,
        y: pos.y,
        z: pos.z,
        yaw: smoothYaw,
        pitch: smoothPitch,
        freeAimYaw: smoothFreeYaw,
        freeAimPitch: smoothFreePitch,
        yawRate: latestYawRate,
        pitchRate: latestPitchRate,
        fwdSpeed: latestFwdSpeed,
        strafeSpeed: latestStrafeSpeed,
        velY: vel.y,
        accelFwd: smoothAccelFwd,
        accelStrafe: smoothAccelStrafe,
        speedMs: Math.hypot(vel.x, vel.z),
        stridePhase,
        isCrouching: effectiveCrouching,
        isProne: effectiveProne,
        isCrawling: effectiveCrawling,
        proneBlend,
        crawlDirFwd,
        crawlDirStrafe,
        isSliding: slideTimer > 0,
        isAirborne: !grounded,
        leanValue,
        isAiming: !isDead && pointerLocked && !effectiveCrawling && isAimInputHeld(),
        flashlightOn,
        isDead,
        suppression,
        exertion,
        landingImpulse: landingDipVel,
        bleedIntensity,
        deathElapsed,
        playerHp: playerHealthMode === 'infinite' ? playerMaxHp : playerHp,
        playerMaxHp,
        timeSinceHit,
      };
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('blur', onBlur);
      flashlight.dispose();
    },
  };
}
