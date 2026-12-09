import '@babylonjs/loaders/glTF';
import { RegisterGLTF2Loader } from '@babylonjs/loaders/glTF/2.0/glTFLoader';
import { RegisterGLTFFileLoader } from '@babylonjs/loaders/glTF/glTFFileLoader';
import {
  AbstractMesh,
  AnimationGroup,
  AssetContainer,
  Bone,
  BoundingInfo,
  Camera,
  Color3,
  DynamicTexture,
  Effect,
  Engine,
  FreeCamera,
  Frustum,
  InstancedMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  Node as BabylonNode,
  PBRMaterial,
  Plane,
  PointLight,
  Quaternion,
  RenderTargetTexture,
  Scene,
  SceneLoader,
  ShaderMaterial,
  ShadowGenerator,
  Skeleton,
  SpotLight,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import type {
  NpcAgonyBreathVoiceInput,
  ProceduralAudio,
} from '../audio/proceduralAudio';
import {
  detectTouchDevice,
  ENEMY_MODEL_URL,
  getPublicAssetCandidates,
  TABLET_MODEL_URL,
  TABLET_REMOTE_FALLBACK_URL,
  WEAPON_PROFILES,
  type FaceBlurBox,
  type GraphicsQuality,
  type LaserGlareState,
  type PlayerHitZone,
  type SniperScopeState,
  type TabletScreenPoint,
  type TabletScreenProjection,
  type TacticalDeviceMode,
  type WeaponId,
} from '../types/bodycam';
import type { RemotePlayerSnapshot } from '../types/multiplayer';
import type { CombatStatsSnapshot, DynamicObstacle, PlayerBodyState } from './playerController';
import {
  calibrateHumanoidRig,
  createPreDeathSnapshotBuffer,
  type HumanoidRigCalibration,
  type PreDeathBodyState,
  type PreDeathSnapshotBuffer,
  type RagdollBodyPart,
  type RagdollInstanceHandle,
  type RagdollPhysicsManager,
  type RagdollSkeletonNodes,
} from './ragdollPhysics';
import type { ColliderBox, DebrisFloorSample, DebrisHit, DebrisSurfaceKind, TreeCrashEvent, TrenchWorld } from './trenchWorld';

const IS_MOBILE = detectTouchDevice();

function ensureGltfLoaderRegistered(): void {
  RegisterGLTF2Loader();
  RegisterGLTFFileLoader();
}

ensureGltfLoaderRegistered();

async function fetchGlbBytes(
  url: string,
  onProgress?: (fraction: number) => void,
  timeoutMs = 45000
): Promise<Uint8Array> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : 0;
  try {
    const res = await fetch(url, {
      cache: 'default',
      signal: controller?.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }

    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
    let bytes: Uint8Array;

    if (res.body && typeof res.body.getReader === 'function' && totalBytes > 0) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          received += value.byteLength;
          onProgress?.(Math.min(0.95, received / totalBytes));
        }
      }
      bytes = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      const buf = await res.arrayBuffer();
      bytes = new Uint8Array(buf);
    }

    onProgress?.(0.98);
    const isGlbMagic =
      bytes.byteLength >= 20 &&
      bytes[0] === 0x67 &&
      bytes[1] === 0x6c &&
      bytes[2] === 0x54 &&
      bytes[3] === 0x46;
    if (!isGlbMagic) {
      const contentType = res.headers.get('content-type') || 'unknown';
      throw new Error(`Invalid GLB header from ${url} (${contentType}, ${bytes.byteLength} bytes)`);
    }
    return bytes;
  } finally {
    if (timeoutId) {
      window.clearTimeout(timeoutId);
    }
  }
}

async function loadGlbAssetContainer(
  assetUrl: string,
  scene: Scene,
  isAborted: () => boolean,
  onProgress?: (fraction: number) => void,
  extraFallbackUrls?: string[]
): Promise<AssetContainer> {
  ensureGltfLoaderRegistered();
  const candidates = getPublicAssetCandidates(assetUrl);
  if (extraFallbackUrls) {
    for (const extra of extraFallbackUrls) {
      if (extra && !candidates.includes(extra)) {
        candidates.push(extra);
      }
    }
  }
  const fileName = assetUrl.split('/').pop() || 'model.glb';
  let lastError: unknown = null;

  for (const url of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (isAborted()) {
        throw new Error(`Aborted loading ${assetUrl}`);
      }
      try {
        const bytes = await fetchGlbBytes(url, onProgress);
        if (isAborted()) {
          throw new Error(`Aborted loading ${assetUrl}`);
        }
        const container = await SceneLoader.LoadAssetContainerAsync('', bytes, scene, undefined, '.glb', fileName);
        onProgress?.(1);
        return container;
      } catch (err) {
        lastError = err;
        if (attempt === 0 && !isAborted()) {
          await new Promise((resolve) => window.setTimeout(resolve, 450));
        }
      }
    }
  }

  for (const url of candidates) {
    if (isAborted()) break;
    try {
      const file = url.split('/').pop() || fileName;
      const rootUrl = url.slice(0, url.length - file.length);
      const container = await SceneLoader.LoadAssetContainerAsync(rootUrl, file, scene, undefined, '.glb');
      onProgress?.(1);
      return container;
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`Unable to load GLB asset: ${assetUrl}`);
}

interface AxisCalibration {
  axis: Vector3;
  sign: number;
}

interface FingerBone {
  node: TransformNode;
  rest: Quaternion;
  weight: number;
}

interface HandIKNodes {
  arm: TransformNode;
  armRest: Quaternion;
  armPalmRefLocal: Vector3;
  foreArm: TransformNode;
  foreArmRest: Quaternion;
  foreArmPalmRefLocal: Vector3;
  hand: TransformNode;
  handRest: Quaternion;
  handPalmRefLocal: Vector3;
  fingerTip: TransformNode;
  upperLen: number;
  lowerLen: number;
  fingers: FingerBone[];
  thumbBones: FingerBone[];
}

interface RiggedJoints {
  hips?: TransformNode;
  hipsRestPos?: Vector3;
  hipsRestRot?: Quaternion;
  hipsUnitsPerMeter: number;
  hipsDownLocal?: Vector3;
  hipsRightLocal?: Vector3;
  hipsYaw?: AxisCalibration;
  hipsFwd?: AxisCalibration;
  hipsRoll?: AxisCalibration;
  spine?: TransformNode;
  spineRest?: Quaternion;
  spineLeanFwd?: AxisCalibration;
  spineLeanSide?: AxisCalibration;
  spineTwist?: AxisCalibration;
  spineLower?: TransformNode;
  spineLowerRest?: Quaternion;
  spineLowerLeanFwd?: AxisCalibration;
  spineLowerLeanSide?: AxisCalibration;
  spineLowerTwist?: AxisCalibration;
  spineUpper?: TransformNode;
  spineUpperRest?: Quaternion;
  spineUpperLeanFwd?: AxisCalibration;
  spineUpperLeanSide?: AxisCalibration;
  spineUpperTwist?: AxisCalibration;
  head?: TransformNode;
  headRest?: Quaternion;
  headYaw?: AxisCalibration;
  headPitch?: AxisCalibration;
  headRoll?: AxisCalibration;
  neck?: TransformNode;
  neckRest?: Quaternion;
  neckPitch?: AxisCalibration;
  neckRoll?: AxisCalibration;
  leftClavicle?: TransformNode;
  leftClavicleRest?: Quaternion;
  leftClavicleDrop?: AxisCalibration;
  leftClavicleFwd?: AxisCalibration;
  rightClavicle?: TransformNode;
  rightClavicleRest?: Quaternion;
  rightClavicleDrop?: AxisCalibration;
  rightClavicleFwd?: AxisCalibration;
  leftArm?: TransformNode;
  leftArmRest?: Quaternion;
  leftArmDown?: AxisCalibration;
  leftArmFwd?: AxisCalibration;
  leftArmIn?: AxisCalibration;
  leftRestDrop: number;
  rightArm?: TransformNode;
  rightArmRest?: Quaternion;
  rightArmDown?: AxisCalibration;
  rightArmFwd?: AxisCalibration;
  rightArmIn?: AxisCalibration;
  rightRestDrop: number;
  leftForeArm?: TransformNode;
  leftForeArmRest?: Quaternion;
  leftForeArmBend?: AxisCalibration;
  rightForeArm?: TransformNode;
  rightForeArmRest?: Quaternion;
  rightForeArmBend?: AxisCalibration;
  leftHand?: TransformNode;
  rightHand?: TransformNode;
  leftUpLeg?: TransformNode;
  leftUpLegRest?: Quaternion;
  leftUpLegFwd?: AxisCalibration;
  leftUpLegOut?: AxisCalibration;
  leftUpLegTwist?: AxisCalibration;
  rightUpLeg?: TransformNode;
  rightUpLegRest?: Quaternion;
  rightUpLegFwd?: AxisCalibration;
  rightUpLegOut?: AxisCalibration;
  rightUpLegTwist?: AxisCalibration;
  leftLeg?: TransformNode;
  leftLegRest?: Quaternion;
  leftLegBend?: AxisCalibration;
  rightLeg?: TransformNode;
  rightLegRest?: Quaternion;
  rightLegBend?: AxisCalibration;
  leftFoot?: TransformNode;
  leftFootRest?: Quaternion;
  leftFootDrop?: AxisCalibration;
  rightFoot?: TransformNode;
  rightFootRest?: Quaternion;
  rightFootDrop?: AxisCalibration;
  leftToe?: TransformNode;
  leftToeRest?: Quaternion;
  leftToeCurl?: AxisCalibration;
  rightToe?: TransformNode;
  rightToeRest?: Quaternion;
  rightToeCurl?: AxisCalibration;
  leftIK?: HandIKNodes;
  rightIK?: HandIKNodes;
}

interface WeaponAnimState {
  magDrop01?: number;
  magHidden?: boolean;
  slidePull01?: number;
  boltLift01?: number;
  boltPull01?: number;
  akBoltPull01?: number;
}

interface WeaponAttachment {
  root: TransformNode;
  alignNode: TransformNode;
  weaponId: WeaponId;
  meshes: AbstractMesh[];
  setAnimState?: (state?: WeaponAnimState | null) => void;
  dispose: () => void;
}

type FpAnimClip = 'idle' | 'draw' | 'fire' | 'reload';

interface FirstPersonWeaponRig {
  root: TransformNode;
  alignNode: TransformNode;
  weaponId: WeaponId;
  playAnim: (clip: FpAnimClip, loop?: boolean, speed?: number) => void;
  setSlidePullPose?: (
    grabBlend: number | null,
    pull01?: number,
    bulletState?: { mode: 'hidden' | 'chamber' | 'feed'; feedFrac: number; hasMagAmmo: boolean }
  ) => void;
  setShotgunPumpProgress?: (pull01: number | null) => void;
  setReloadPose: (
    progress01: number | null,
    stress?: number,
    magHidden?: boolean,
    showBullets?: boolean,
    skipFumble?: boolean,
    shotgunExtra?: {
      shellWeight: number;
      portReach: number;
      chestReach: number;
      shellFlip01: number;
      missX: number;
      missY: number;
      missZ: number;
      showHandShell: boolean;
      pumpPull: number;
    }
  ) => void;
  setMagCheckPose: (
    progress01: number | null,
    showBullets?: boolean,
    breathPhase?: number
  ) => void;
  getGlockSlideScreenRect?: (
    camera: Camera,
    lensDistortion: number
  ) => { minX: number; maxX: number; minY: number; maxY: number; pullDirX: number; pullDirY: number } | null;
  getMagazineWorldPose: (outPos: Vector3, outRot: Quaternion) => boolean;
  getMagazineTopWorldPos: (outPos: Vector3, camUp: Vector3) => boolean;
  spawnDroppedEmptyMag: (
    seq: number,
    persistentMat?: PBRMaterial | null
  ) => {
    pivot: TransformNode;
    meshes: AbstractMesh[];
    halfThick: number;
    startPos: Vector3;
    startRot: Quaternion;
    sourceMat: PBRMaterial | null;
  } | null;
  updateAnim: (
    dt: number,
    aimBlend?: number,
    flashlightOn?: boolean,
    leanAmount?: number,
    exertion?: number,
    proneBlend?: number,
    crawlBlend?: number,
    crawlPhase?: number,
    floorWorldY?: number,
    crawlDirFwd?: number,
    crawlDirStrafe?: number
  ) => void;
  consumeGlockSlideSlam?: () => boolean;
  setDeviceMode: (mode: TacticalDeviceMode, animateSwap?: boolean) => void;
  getSwapMotion: () => number;
  setCameraAdjustProgress: (progress01: number | null) => void;
  setBoltCycleProgress?: (
    progress01: number | null,
    overridePose?: { handW: number; lift: number; pull: number }
  ) => void;
  setScopeFade?: (fade01: number) => void;
  setGraphicsQuality?: (quality: GraphicsQuality) => void;
  updateSniperScopeOptic?: (
    camera: Camera,
    aimBlend: number,
    irMode: boolean,
    lightFactor: number
  ) => void;
  getScopeWorld?: (outPos: Vector3, outFwd: Vector3) => boolean;
  setHidden: (hidden: boolean) => void;
  setTunnelDarkness: (darkness: number, flashlightOn: boolean, world: TrenchWorld) => void;
  getMuzzleWorld: (outPos: Vector3, outFwd: Vector3) => void;
  getFlashlightWorld: (outPos: Vector3, outFwd: Vector3) => boolean;
  getLaserWorld: (outPos: Vector3, outFwd: Vector3) => boolean;
  dispose: () => void;
}

interface BloodStainSlot {
  mat: PBRMaterial;
  origMat?: PBRMaterial;
  dynTex: DynamicTexture;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  invertY: boolean;
}

interface SoldierInstance {
  root: TransformNode;
  pivot: TransformNode;
  basePivotRot: Quaternion;
  meshes: AbstractMesh[];
  joints: RiggedJoints;
  isRigged: boolean;
  baseScale: number;
  basePivotPos: Vector3;
  crouchBlend: number;
  slideBlend: number;
  downBlend: number;
  lastPivotPitch: number;
  lastPivotYaw: number;
  lastPivotRoll: number;
  lastHipDropM: number;
  skeleton?: Skeleton;
  headAttach?: TransformNode;
  balaclavaMesh?: Mesh;
  helmetRoot?: TransformNode;
  helmetMesh?: Mesh;
  helmetMat?: PBRMaterial;
  helmetTex?: DynamicTexture;
  balaclavaMat?: PBRMaterial;
  balaclavaTex?: DynamicTexture;
  uniqueGeoMeshes: Set<AbstractMesh>;
  bloodStainMaterials: Map<AbstractMesh, BloodStainSlot>;
  ragdollCalibration?: HumanoidRigCalibration;
  dispose: () => void;
  heldWeapon?: WeaponAttachment;
  leftFlashlight?: {
    root: TransformNode;
    meshes: AbstractMesh[];
    lensMat: PBRMaterial;
    dispose: () => void;
  };
}

type NpcCombatStatus = 'active' | 'downed' | 'crawling' | 'dead';
type HitZone = 'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

interface BulletWound {
  anchor: TransformNode;
  bleedTimer: number;
  dripAccum: number;
}

interface BloodPoolDecal {
  mesh: Mesh;
  currentScale: number;
  targetScale: number;
}

type DeathStyle =
  | 'supine_sprawl'
  | 'prone_sprawl'
  | 'side_crumple'
  | 'wall_slump'
  | 'knee_drop_forward'
  | 'spin_collapse'
  | 'blown_back';

interface DroppedWeaponState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  settled: boolean;
}

interface DroppedHelmetState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotQ: Quaternion;
  angVel: Vector3;
  settled: boolean;
}

interface PartHealthMap {
  head: number;
  torso: number;
  leftArm: number;
  rightArm: number;
  leftLeg: number;
  rightLeg: number;
}

interface SeveredPartsMap {
  head: boolean;
  torsoRuptured: boolean;
  leftArm: 'none' | 'forearm' | 'full';
  rightArm: 'none' | 'forearm' | 'full';
  leftLeg: 'none' | 'shin' | 'full';
  rightLeg: 'none' | 'shin' | 'full';
}

interface NpcSoldier {
  team: 'enemy';
  weaponId: WeaponId;
  instance: SoldierInstance;
  waypoints: Array<[number, number]>;
  waypointIdx: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  aimPitch: number;
  stridePhase: number;
  prevStrideSin: number;
  crawlPhase: number;
  pauseTimer: number;
  crouching: boolean;
  phaseOffset: number;
  hp: number;
  partHp: PartHealthMap;
  severedParts: SeveredPartsMap;
  status: NpcCombatStatus;
  deathDir: number;
  deathStyle: DeathStyle;
  deadSeed: number;
  deathEndYaw: number;
  deathStartPitch: number;
  deathStartYaw: number;
  deathStartRoll: number;
  deathStartHipDropM: number;
  wallNormalX: number;
  wallNormalZ: number;
  wallTargetX: number;
  wallTargetZ: number;
  fallVelX: number;
  fallVelZ: number;
  vy: number;
  grounded: boolean;
  slopeVx: number;
  slopeVz: number;
  flinchTimer: number;
  recoilKick: number;
  fireCooldown: number;
  burstRemaining: number;
  ammo: number;
  maxAmmo: number;
  reloadTimer: number;
  reloadDuration: number;
  coverTimer: number;
  alertTimer: number;
  suppressTimer: number;
  lastThreatX: number;
  lastThreatY: number;
  lastThreatZ: number;
  knowsPlayerPos: boolean;
  wounds: BulletWound[];
  goreStumps: Mesh[];
  bloodPool: BloodPoolDecal | null;
  crawlBloodAccum: number;
  headGoreMeshes: Mesh[];
  injuredSide: 'left' | 'right';
  fatalZone: HitZone | null;
  pendingHeadGore: boolean;
  deathProgress: number;
  fallPitchDir: number;
  hitHeadVelP: number;
  hitHeadVelR: number;
  hitHeadOffP: number;
  hitHeadOffR: number;
  hitTorsoVelP: number;
  hitTorsoVelR: number;
  hitTorsoOffP: number;
  hitTorsoOffR: number;
  hitLimbVelL: number;
  hitLimbVelR: number;
  hitLimbOffL: number;
  hitLimbOffR: number;
  hitSlideVx: number;
  hitSlideVz: number;
  weaponDropState: DroppedWeaponState | null;
  hasHelmet: boolean;
  helmetDropState: DroppedHelmetState | null;
  settledDead: boolean;
  losCheckTimer: number;
  cachedThreatNpcIdx: number; // -2 none, -1 player, >=0 npcSoldiers index
  blurVisTimer: number;
  cachedBlurVisible: boolean;
  flashlight: SpotLight;
  flashlightLens: Mesh;
  forcedCrouch: boolean;
  bleedRate: number;
  agonyType: 'chest' | 'abdomen' | 'limb';
  agonyGroanTimer: number;
  diedFromAgony: boolean;
  tunnelDarkActive: boolean;
  tunnelClonedMats: Array<{ mat: PBRMaterial; origEnv: number }>;
  deathStartCrouchBlend: number;
  sightExposure: number;
  suspicionLookTimer: number;
  ragdoll: RagdollInstanceHandle | null;
  preDeathBuf: PreDeathSnapshotBuffer;
  latestPreDeathState: PreDeathBodyState | null;
  moveVelX: number;
  moveVelY: number;
  moveVelZ: number;
  isRemotePlayer?: boolean;
  remoteId?: string;
  remoteCallsign?: string;
  remoteTargetX?: number;
  remoteTargetY?: number;
  remoteTargetZ?: number;
  remoteTargetYaw?: number;
  remoteTargetAimPitch?: number;
  remoteSpeedMs?: number;
  remoteFwdSpeed?: number;
  remoteStrafeSpeed?: number;
  remoteLeanValue?: number;
  remoteProneBlend?: number;
  remoteIsProne?: boolean;
  remoteIsCrawling?: boolean;
  remoteIsSliding?: boolean;
  remoteIsAirborne?: boolean;
  remoteIsAiming?: boolean;
  remoteFlashlightOn?: boolean;
  remoteTacticalDevice?: TacticalDeviceMode;
  remoteIsReloading?: boolean;
  remoteWasReloading?: boolean;
  remoteIsInspecting?: boolean;
  remoteIsMagChecking?: boolean;
  remoteWasMagChecking?: boolean;
  remoteIsSlidePulling?: boolean;
  remoteReloadFrac?: number;
  remoteSlidePullFrac?: number;
  remoteInspectBlend?: number;
  remoteMagCheckBlend?: number;
  remoteSlidePullBlend?: number;
  remoteSniperBoltTimer?: number;
  remoteShotgunPumpTimer?: number;
  swatMats?: PBRMaterial[];
  swatTextures?: DynamicTexture[];
  remoteLaserBeam?: Mesh;
  remoteLaserMat?: StandardMaterial;
}

interface InstancedMeshPool {
  acquire: () => InstancedMesh;
  release: (inst: InstancedMesh) => void;
  disposeAll: () => void;
}

interface ActiveTracer {
  mesh: InstancedMesh;
  trail: InstancedMesh;
  start: Vector3;
  dir: Vector3;
  dist: number;
  boltSpeed: number;
  flightTime: number;
  age: number;
  maxAge: number;
}

interface ActiveBurstParticle {
  mesh: InstancedMesh;
  pool: InstancedMeshPool;
  vel: Vector3;
  angVel?: Vector3;
  gravityScale?: number;
  mode?: 'fade' | 'shell' | 'spark';
}

interface ActiveBurst {
  particles: ActiveBurstParticle[];
  age: number;
  maxAge: number;
  isBloodBurst?: boolean;
}

export interface SoldierAssetProgressSnapshot {
  enemies: 'loading' | 'ready' | 'error';
  ak: 'loading' | 'ready' | 'error';
  glock: 'loading' | 'ready' | 'error';
  sniper: 'loading' | 'ready' | 'error';
  shotgun: 'loading' | 'ready' | 'error';
  tablet: 'loading' | 'ready' | 'error';
  enemiesProgress: number;
  akProgress: number;
  glockProgress: number;
  sniperProgress: number;
  shotgunProgress: number;
  tabletProgress: number;
  actorsBuilt: boolean;
}

export interface CombatCallbacks {
  onPlayerHit?: (
    damage: number,
    fromX: number,
    fromZ: number,
    hitZone: PlayerHitZone,
    weaponId: WeaponId
  ) => void;
  onPlayerSuppression?: (amount: number) => void;
  onPlayerRecoil?: (
    pitchKick: number,
    yawKick: number,
    rollKick?: number,
    climbFraction?: number
  ) => void;
  onPlayerFlashlightPose?: (pos: Vector3, dir: Vector3) => void;
  onCameraHandAdjust?: () => void;
  onAssetProgress?: (snapshot: SoldierAssetProgressSnapshot) => void;
  multiplayerMode?: boolean;
  onLocalFire?: (
    weaponId: WeaponId,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number
  ) => void;
  onRemotePlayerHit?: (hit: {
    targetId: string;
    weaponId: WeaponId;
    hitZone: PlayerHitZone;
    damage: number;
    ox: number;
    oy: number;
    oz: number;
    hx: number;
    hy: number;
    hz: number;
    headshot: boolean;
    isHelmet: boolean;
  }) => void;
}

export interface SoldierSystemHandle {
  setSelection: (weaponId: WeaponId) => void;
  setNightMode: (enabled: boolean) => void;
  setGraphicsQuality: (quality: GraphicsQuality) => void;
  setTacticalDevice: (mode: TacticalDeviceMode) => void;
  setMenuOpen: (open: boolean) => void;
  setTabletPointer: (u: number, v: number, active: boolean) => void;
  triggerTabletTap: (u: number, v: number, isAction?: boolean) => void;
  getMenuBlurAmount: () => number;
  getTabletProjection: () => TabletScreenProjection | null;
  getMagInspectScreenPoint: (
    camera: Camera,
    lensDistortion: number
  ) => { x: number; y: number } | null;
  getLaserGlareState: () => LaserGlareState;
  getSniperScopeState: () => SniperScopeState;
  triggerReload: () => void;
  setMagCheckHeld: (holding: boolean) => void;
  tryBeginGlockSlidePullAtScreenPoint: (normX: number, normY: number) => boolean;
  beginGlockSlidePullKeyHold: () => boolean;
  dragGlockSlidePull: (deltaNormX: number, deltaNormY: number) => void;
  endGlockSlidePull: () => void;
  toggleWeaponInspect: () => boolean;
  setWeaponInspect: (active: boolean) => void;
  resetCombat: () => void;
  resetLocalCombatLoadout: () => void;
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
  getDynamicObstacles: () => DynamicObstacle[];
  getCombatTelemetry: () => CombatStatsSnapshot;
  update: (
    dt: number,
    elapsedSec: number,
    playerState: PlayerBodyState,
    camera: Camera,
    wantsFire?: boolean,
    hasShotTap?: boolean,
    onShotTapConsumed?: () => void,
    lensDistortion?: number
  ) => FaceBlurBox[];
  getLoadState: () => 'loading' | 'ready' | 'error';
  retryLoad: () => void;
  setRagdollPhysics: (mgr: RagdollPhysicsManager | null) => void;
  dispose: () => void;
}

const NPC_RADIUS = 0.36;
const NPC_HEIGHT = 1.76;

const PATROL_ENEMY_WEST: Array<[number, number]> = [
  [2.5, 19.5],
  [4.5, 19.0],
  [-4.5, 20.5],
  [-0.5, 21.8],
];

const PATROL_ENEMY_EAST: Array<[number, number]> = [
  [15.8, 25.2],
  [15.8, 31.0],
  [18.5, 35.5],
  [15.8, 31.0],
];

const PATROL_ENEMY_RUINS: Array<[number, number]> = [
  [9.9, 24.4],
  [9.9, 30.2],
  [7.8, 30.2],
  [9.9, 27.8],
];

const PATROL_ENEMY_TUNNEL: Array<[number, number]> = [
  [3.6, -10.5],
  [3.6, -7.4],
];

const PATROL_ENEMY_FRONTLINE_WEST: Array<[number, number]> = [
  [-24.5, 2.5],
  [-20.0, 4.0],
  [-14.5, 2.0],
  [-20.0, 4.0],
];

const PATROL_ENEMY_FRONTLINE_EAST: Array<[number, number]> = [
  [14.0, 1.5],
  [19.0, 4.0],
  [24.5, 2.4],
  [19.0, 4.0],
];

const PATROL_ENEMY_CONTESTED_WEST: Array<[number, number]> = [
  [-15.5, 39.4],
  [-9.5, 37.9],
  [-4.5, 37.4],
  [-9.5, 37.9],
];

const PATROL_ENEMY_CONTESTED_CENTER: Array<[number, number]> = [
  [1.5, 39.3],
  [7.0, 41.0],
  [12.5, 39.9],
  [7.0, 41.0],
];

const PATROL_ENEMY_CONTESTED_EAST: Array<[number, number]> = [
  [16.5, 39.1],
  [22.0, 38.0],
  [21.0, 29.0],
  [22.0, 38.0],
];

const PATROL_ENEMY_PYLON: Array<[number, number]> = [
  [-26.0, 20.0],
  [-26.0, 26.0],
  [-23.5, 32.5],
  [-26.0, 24.0],
];

const PATROL_ENEMY_CRATERS: Array<[number, number]> = [
  [-9.5, 13.5],
  [-11.5, 16.5],
  [-7.0, 17.5],
  [-9.5, 14.5],
];

const PATROL_ENEMY_REAR_EAST: Array<[number, number]> = [
  [15.5, -18.0],
  [19.5, -18.0],
  [21.5, -10.5],
  [19.0, -4.5],
];

function findNodeByRegex(nodes: TransformNode[], pattern: RegExp): TransformNode | undefined {
  return nodes.find((n) => pattern.test(n.name));
}

function getChildBone(parent?: TransformNode): TransformNode | undefined {
  if (!parent) return undefined;
  const children = parent.getChildTransformNodes(true);
  return children[0];
}

function captureRestQuaternion(n?: TransformNode): Quaternion | undefined {
  if (!n) return undefined;
  if (!n.rotationQuaternion) {
    n.rotationQuaternion = Quaternion.FromEulerAngles(n.rotation.x, n.rotation.y, n.rotation.z);
  }
  return n.rotationQuaternion.clone();
}

function calibrateWorldAxis(
  joint: TransformNode | undefined,
  child: TransformNode | undefined,
  targetWorldDir: Vector3,
  explicitWorldAxis?: Vector3
): AxisCalibration | undefined {
  if (!joint || !child) return undefined;
  joint.computeWorldMatrix(true);
  child.computeWorldMatrix(true);

  const jointAbs = joint.absolutePosition.clone();
  const restWorldVec = child.absolutePosition.subtract(jointAbs);
  if (restWorldVec.lengthSquared() < 1e-6) return undefined;

  let worldRotAxis: Vector3;
  if (explicitWorldAxis) {
    worldRotAxis = explicitWorldAxis.clone().normalize();
  } else {
    const boneDir = restWorldVec.clone().normalize();
    worldRotAxis = Vector3.Cross(boneDir, targetWorldDir);
    if (worldRotAxis.lengthSquared() < 1e-4) return undefined;
    worldRotAxis.normalize();
  }

  const invJointWorld = Matrix.Invert(joint.getWorldMatrix());
  const localAxis = Vector3.TransformNormal(worldRotAxis, invJointWorld);
  if (localAxis.lengthSquared() < 1e-6) return undefined;
  localAxis.normalize();

  const origQ = captureRestQuaternion(joint)!;
  joint.rotationQuaternion = origQ.multiply(Quaternion.RotationAxis(localAxis, 0.18));
  joint.computeWorldMatrix(true);
  child.computeWorldMatrix(true);
  const deltaPos = child.absolutePosition.subtract(jointAbs).subtract(restWorldVec);
  const dot = Vector3.Dot(deltaPos, targetWorldDir);

  joint.rotationQuaternion = origQ;
  joint.computeWorldMatrix(true);
  child.computeWorldMatrix(true);

  return { axis: localAxis, sign: dot >= 0 ? 1 : -1 };
}

function calibratePureWorldAxis(
  joint: TransformNode | undefined,
  worldAxis: Vector3
): AxisCalibration | undefined {
  if (!joint) return undefined;
  joint.computeWorldMatrix(true);
  const inv = Matrix.Invert(joint.getWorldMatrix());
  const localAxis = Vector3.TransformNormal(worldAxis, inv);
  if (localAxis.lengthSquared() < 1e-6) return undefined;
  localAxis.normalize();
  return { axis: localAxis, sign: 1 };
}

const _ajrQ1 = new Quaternion();
const _ajrQ2 = new Quaternion();

function applyJointRotation(
  joint: TransformNode | undefined,
  rest: Quaternion | undefined,
  rotA?: { cal?: AxisCalibration; angle: number },
  rotB?: { cal?: AxisCalibration; angle: number },
  rotC?: { cal?: AxisCalibration; angle: number }
): void {
  if (!joint || !rest) return;
  _ajrQ1.copyFrom(rest);
  if (rotA?.cal && Math.abs(rotA.angle) > 0.0005) {
    Quaternion.RotationAxisToRef(rotA.cal.axis, rotA.angle * rotA.cal.sign, _ajrQ2);
    _ajrQ1.multiplyInPlace(_ajrQ2);
  }
  if (rotB?.cal && Math.abs(rotB.angle) > 0.0005) {
    Quaternion.RotationAxisToRef(rotB.cal.axis, rotB.angle * rotB.cal.sign, _ajrQ2);
    _ajrQ1.multiplyInPlace(_ajrQ2);
  }
  if (rotC?.cal && Math.abs(rotC.angle) > 0.0005) {
    Quaternion.RotationAxisToRef(rotC.cal.axis, rotC.angle * rotC.cal.sign, _ajrQ2);
    _ajrQ1.multiplyInPlace(_ajrQ2);
  }
  if (!joint.rotationQuaternion) {
    joint.rotationQuaternion = _ajrQ1.clone();
  } else {
    joint.rotationQuaternion.copyFrom(_ajrQ1);
  }
}

const _UNIT_UP = new Vector3(0, 1, 0);
const _UNIT_RIGHT = new Vector3(1, 0, 0);

const _obCurVec = new Vector3();
const _obCurDir = new Vector3();
const _obTargetDir = new Vector3();
const _obWorldAxis = new Vector3();
const _obLocalAxis = new Vector3();
const _obCurRef = new Vector3();
const _obCurProj = new Vector3();
const _obDesProj = new Vector3();
const _obCross = new Vector3();
const _obScaled = new Vector3();
const _obInvBone = new Matrix();
const _obQuat = new Quaternion();

const _ikFDir = new Vector3();
const _ikTargetWrist = new Vector3();
const _ikSPos = new Vector3();
const _ikToTarget = new Vector3();
const _ikDir = new Vector3();
const _ikPoleVec = new Vector3();
const _ikPolePerp = new Vector3();
const _ikBendDir = new Vector3();
const _ikElbowPos = new Vector3();
const _ikElbowDir = new Vector3();
const _ikElbowDirNorm = new Vector3();
const _ikPalmPerp = new Vector3();
const _ikForeTarget = new Vector3();
const _ikScaled = new Vector3();
const _ikCurlQuat = new Quaternion();

const _aiEye = new Vector3();
const _aiDelta = new Vector3();
const _aiTgt = new Vector3();
const _aiBestThreat = new Vector3();
const _aiSuppressTarget = new Vector3();
const _aiClearanceDir = new Vector3();
const _aiMuzzleOrigin = new Vector3();
const _npcReloadRollQ = new Quaternion();
const _npcStepOrigin = new Vector3();
const _npcStepDir = new Vector3();

const _npcAimDir = new Vector3();
const _npcWRight = new Vector3();
const _npcWUp = new Vector3();
const _npcWFwd = new Vector3();
const _npcRotMat = new Matrix();
const _npcToCam = new Vector3();
const _pFlashPos = new Vector3();
const _pFlashDir = new Vector3();
const _pToFlash = new Vector3();
const _laserHitPos = new Vector3();
const _laserHitNormal = new Vector3(0, 1, 0);
const _laserTmpNormal = new Vector3(0, 1, 0);
const _laserMidPos = new Vector3();
const _laserBeamQuat = new Quaternion();
const _laserNpcCenter = new Vector3();
const _laserAimOrigin = new Vector3();
const _laserAimDir = new Vector3();
const _laserWUp = new Vector3();
const _laserReflectOrigin = new Vector3();
const _laserReflectDir = new Vector3();
const _laserReflectHitPos = new Vector3();
const _laserReflectNormal = new Vector3(0, 1, 0);
const _laserReflectMid = new Vector3();
const _laserReflectQuat = new Quaternion();
const _laserDroppedCenter = new Vector3();
const _laserToCam = new Vector3();
const _laserToCamDir = new Vector3();
const _laserCamFwd = new Vector3();
const _laserGlareNdc = new Vector3();
const _laserViewProj = new Matrix();
const _laserReflect2Dir = new Vector3();
const _laserReflect2Origin = new Vector3();
const _npcRPole = new Vector3();
const _npcLPole = new Vector3();
const _npcLocalA = new Vector3();
const _npcLocalB = new Vector3();
const _npcRPalm = new Vector3();
const _npcLPalm = new Vector3();
const _npcDirA = new Vector3();
const _npcDirB = new Vector3();

const _projVA = new Vector3();
const _projVB = new Vector3();
const _projNdcA = new Vector3();
const _projNdcB = new Vector3();

const _visToPt = new Vector3();
const _visDir = new Vector3();

const _blurHipsFallback = new Vector3();
const _blurSpineFallback = new Vector3();
const _blurSpineDir = new Vector3();
const _blurHeadDir = new Vector3();
const _blurTmp = new Vector3();
const _blurHeadFallback = new Vector3();
const _eyeCenter = new Vector3();
const _eyeRightDir = new Vector3();
const _eyeUpDir = new Vector3();
const _eyeFwdDir = new Vector3();
const _eyeToCam = new Vector3();
const _eyeProjR = new Vector3();
const _eyeProjU = new Vector3();
const _eyeFallbackR = new Vector3();
const _eyeBarDir = new Vector3();
const _eyeCamRight = new Vector3();
const _eyeLeftWorld = new Vector3();
const _eyeRightWorld = new Vector3();

const _visPt0 = new Vector3();
const _visPt1 = new Vector3();
const _visPt2 = new Vector3();
const _visPt3 = new Vector3();
const _visPt4 = new Vector3();
const _visPts1: Vector3[] = [_visPt0];
const _visPts3: Vector3[] = [_visPt0, _visPt1, _visPt2];
const _visPts4: Vector3[] = [_visPt0, _visPt1, _visPt2, _visPt3];
const _visPts5: Vector3[] = [_visPt0, _visPt1, _visPt2, _visPt3, _visPt4];

const _ragLShoulder = new Vector3();
const _ragRShoulder = new Vector3();
const _ragHips = new Vector3();
const _ragSpine = new Vector3();
const _ragLat = new Vector3();
const _ragTorsoFlat = new Vector3();
const _ragFwd = new Vector3();
const _ragTarget = new Vector3();
const _ragPole = new Vector3();
const _ragToHand = new Vector3();
const _ragFDir = new Vector3();
const _ragPDir = new Vector3();
const _ragScaled = new Vector3();
const _ragUpperDir = new Vector3();
const _ragLowerDir = new Vector3();
const _ragBendDir = new Vector3();
const _ragElbowPos = new Vector3();
const _ragHandTarget = new Vector3();
const _ragTorsoUp = new Vector3();
const _ragChestOut = new Vector3();
const _ragAgonyTarget = new Vector3();
const _ragTrueLat = new Vector3();
const _ragChestTop = new Vector3();
const _ragBodyTmp = new Vector3();
const _ragBodySeg = new Vector3();
const _ragBodyDiff = new Vector3();
const _ragSolvedLeftHand = new Vector3();
const _ragSolvedRightHand = new Vector3();

const _cnfYawQ = new Quaternion();
const _cnfSlopeQ = new Quaternion();
const _cnfTargetQ = new Quaternion();
const _cnfNormal = new Vector3();
const _cnfVecA = new Vector3();
const _cnfVecB = new Vector3();
const _legSepDir = new Vector3();
const _wepNormal = new Vector3();
const _wepSlopeQ = new Quaternion();
const _wepLocalQ = new Quaternion();

const _npcHandCollQuery: ColliderBox[] = [];
const _npcFloorCollQuery: ColliderBox[] = [];
const _npcMoveCollQuery: ColliderBox[] = [];
const _npcConformCollQuery: ColliderBox[] = [];
const _npcDeadCollQuery: ColliderBox[] = [];

const _vfxTmp = new Vector3();
const _vfxDirTmp = new Vector3();
const _trDelta = new Vector3();
const _trRot = new Quaternion();
const _flashRotBase = new Quaternion();
const _flashRotRoll = new Quaternion();
const _flashOffset = new Vector3();
const _treeEvtOrigin = new Vector3();
const _treeEvtPt = new Vector3();
const _fireEjectLocal = new Vector3();
const _fireMuzzleWorld = new Vector3();
const _fireWFwd = new Vector3();
const _fireEjectWorld = new Vector3();
const _fireWRight = new Vector3();
const _fireWUp = new Vector3();
const _eyeCamFwd = new Vector3();
const _eyeViewProj = new Matrix();

/**
 * Exact Babylon LH world-direction bone alignment + twist around bone axis.
 * Uses Vector3.Cross(targetDir, curDir) in local bone space (0.0000m error) with scratch buffers.
 */
function orientBoneToWorldDir(
  bone: TransformNode,
  child: TransformNode,
  desiredWorldDir: Vector3,
  desiredWorldUp?: Vector3,
  refLocalAxis?: Vector3
): void {
  bone.computeWorldMatrix(true);
  child.computeWorldMatrix(true);
  if (!bone.rotationQuaternion) {
    bone.rotationQuaternion = Quaternion.FromEulerAngles(
      bone.rotation.x,
      bone.rotation.y,
      bone.rotation.z
    );
  }

  child.absolutePosition.subtractToRef(bone.absolutePosition, _obCurVec);
  if (_obCurVec.lengthSquared() < 1e-8 || desiredWorldDir.lengthSquared() < 1e-8) return;
  _obCurDir.copyFrom(_obCurVec).normalize();
  _obTargetDir.copyFrom(desiredWorldDir).normalize();

  const boneWM = bone.getWorldMatrix();
  const detSign = boneWM.determinant() < 0 ? -1 : 1;

  const dot = Math.max(-1, Math.min(1, Vector3.Dot(_obCurDir, _obTargetDir)));
  if (dot < 0.99998) {
    if (detSign < 0) {
      Vector3.CrossToRef(_obTargetDir, _obCurDir, _obWorldAxis);
    } else {
      Vector3.CrossToRef(_obCurDir, _obTargetDir, _obWorldAxis);
    }
    if (_obWorldAxis.lengthSquared() < 1e-6) {
      Vector3.CrossToRef(
        _obCurDir,
        Math.abs(_obCurDir.y) < 0.9 ? _UNIT_UP : _UNIT_RIGHT,
        _obWorldAxis
      );
    }
    if (_obWorldAxis.lengthSquared() > 1e-7) {
      _obWorldAxis.normalize();
      const angle = Math.acos(dot);
      bone.getWorldMatrix().invertToRef(_obInvBone);
      Vector3.TransformNormalToRef(_obWorldAxis, _obInvBone, _obLocalAxis);
      if (_obLocalAxis.lengthSquared() > 1e-7) {
        _obLocalAxis.normalize();
        Quaternion.RotationAxisToRef(_obLocalAxis, angle, _obQuat);
        bone.rotationQuaternion.multiplyInPlace(_obQuat);
        bone.computeWorldMatrix(true);
        child.computeWorldMatrix(true);
      }
    }
  }

  if (desiredWorldUp && refLocalAxis) {
    Vector3.TransformNormalToRef(refLocalAxis, bone.getWorldMatrix(), _obCurRef);
    if (_obCurRef.lengthSquared() > 1e-7) {
      _obCurRef.normalize();
      _obTargetDir.scaleToRef(Vector3.Dot(_obCurRef, _obTargetDir), _obScaled);
      _obCurRef.subtractToRef(_obScaled, _obCurProj);
      _obTargetDir.scaleToRef(Vector3.Dot(desiredWorldUp, _obTargetDir), _obScaled);
      desiredWorldUp.subtractToRef(_obScaled, _obDesProj);
      if (_obCurProj.lengthSquared() > 1e-5 && _obDesProj.lengthSquared() > 1e-5) {
        _obCurProj.normalize();
        _obDesProj.normalize();
        const rDot = Math.max(-1, Math.min(1, Vector3.Dot(_obCurProj, _obDesProj)));
        Vector3.CrossToRef(_obDesProj, _obCurProj, _obCross);
        const sign = (Vector3.Dot(_obCross, _obTargetDir) >= 0 ? 1 : -1) * (-detSign);
        const twist = Math.acos(rDot) * sign;
        if (Math.abs(twist) > 0.001) {
          bone.getWorldMatrix().invertToRef(_obInvBone);
          Vector3.TransformNormalToRef(_obTargetDir, _obInvBone, _obLocalAxis);
          if (_obLocalAxis.lengthSquared() > 1e-7) {
            _obLocalAxis.normalize();
            Quaternion.RotationAxisToRef(_obLocalAxis, twist, _obQuat);
            bone.rotationQuaternion.multiplyInPlace(_obQuat);
            bone.computeWorldMatrix(true);
            child.computeWorldMatrix(true);
          }
        }
      }
    }
  }
}

/**
 * Solves two-bone arm IK anchored at the PALM CENTER (automatically subtracting wrist-to-palm offset)
 * so fingers curl cleanly around grips and handguards without piercing the weapon mesh.
 */
const _ikArmInward = new Vector3();
const _ikForeTwist = new Vector3();

function solveTwoBoneArmIK(
  ik: HandIKNodes,
  targetPalmWorldPos: Vector3,
  palmOffsetMeters: number,
  poleWorldPos: Vector3,
  desiredFingerDir: Vector3,
  desiredPalmDir: Vector3,
  fingerCurl: number,
  indexCurl: number,
  thumbCurl: number,
  lockUpperArmToElbowPlane = false
): void {
  _ikFDir.copyFrom(desiredFingerDir).normalize();
  _ikFDir.scaleToRef(palmOffsetMeters, _ikScaled);
  targetPalmWorldPos.subtractToRef(_ikScaled, _ikTargetWrist);

  if (!ik.arm.rotationQuaternion) ik.arm.rotationQuaternion = new Quaternion();
  if (!ik.foreArm.rotationQuaternion) ik.foreArm.rotationQuaternion = new Quaternion();
  if (!ik.hand.rotationQuaternion) ik.hand.rotationQuaternion = new Quaternion();
  ik.arm.rotationQuaternion.copyFrom(ik.armRest);
  ik.foreArm.rotationQuaternion.copyFrom(ik.foreArmRest);
  ik.hand.rotationQuaternion.copyFrom(ik.handRest);
  ik.arm.computeWorldMatrix(true);
  ik.foreArm.computeWorldMatrix(true);
  ik.hand.computeWorldMatrix(true);

  _ikSPos.copyFrom(ik.arm.absolutePosition);
  const uLen = ik.upperLen;
  const lLen = ik.lowerLen;

  _ikTargetWrist.subtractToRef(_ikSPos, _ikToTarget);
  const rawDist = _ikToTarget.length();
  if (rawDist < 1e-4) return;
  const d = Math.max(Math.abs(uLen - lLen) + 0.02, Math.min(rawDist, (uLen + lLen) * 0.992));
  _ikToTarget.scaleToRef(1 / rawDist, _ikDir);

  const cosA = Math.max(-1, Math.min(1, (uLen * uLen + d * d - lLen * lLen) / (2 * uLen * d)));
  const bendAngle = Math.acos(cosA);

  poleWorldPos.subtractToRef(_ikSPos, _ikPoleVec);
  _ikDir.scaleToRef(Vector3.Dot(_ikPoleVec, _ikDir), _ikScaled);
  _ikPoleVec.subtractToRef(_ikScaled, _ikPolePerp);
  if (_ikPolePerp.lengthSquared() > 1e-5) {
    _ikBendDir.copyFrom(_ikPolePerp).normalize();
  } else {
    Vector3.CrossToRef(_ikDir, _UNIT_UP, _ikBendDir);
    _ikBendDir.normalize();
  }

  _ikDir.scaleToRef(Math.cos(bendAngle) * uLen, _ikScaled);
  _ikSPos.addToRef(_ikScaled, _ikElbowPos);
  _ikBendDir.scaleToRef(Math.sin(bendAngle) * uLen, _ikScaled);
  _ikElbowPos.addInPlace(_ikScaled);

  _ikElbowPos.subtractToRef(_ikSPos, _ikElbowDir);
  if (_ikElbowDir.lengthSquared() > 1e-6) {
    _ikElbowDirNorm.copyFrom(_ikElbowDir).normalize();
  } else {
    _ikElbowDirNorm.copyFrom(_ikDir);
  }
  _ikElbowDirNorm.scaleToRef(Vector3.Dot(desiredPalmDir, _ikElbowDirNorm), _ikScaled);
  desiredPalmDir.subtractToRef(_ikScaled, _ikPalmPerp);

  let armTwistTarget: Vector3;
  let foreTwistTarget: Vector3;
  if (lockUpperArmToElbowPlane) {
    _ikBendDir.scaleToRef(-1, _ikArmInward);
    armTwistTarget = _ikArmInward;
    _ikArmInward.addToRef(desiredPalmDir, _ikForeTwist);
    if (_ikForeTwist.lengthSquared() > 1e-4) {
      _ikForeTwist.normalize();
      foreTwistTarget = _ikForeTwist;
    } else {
      foreTwistTarget = desiredPalmDir;
    }
  } else {
    armTwistTarget = _ikPalmPerp.lengthSquared() > 1e-4 ? desiredPalmDir : _ikBendDir;
    foreTwistTarget = desiredPalmDir;
  }

  // Match upper-arm and forearm twist references cleanly so neither the shoulder nor wrist pinches
  orientBoneToWorldDir(ik.arm, ik.foreArm, _ikElbowDir, armTwistTarget, ik.armPalmRefLocal);
  _ikTargetWrist.subtractToRef(ik.foreArm.absolutePosition, _ikForeTarget);
  orientBoneToWorldDir(
    ik.foreArm,
    ik.hand,
    _ikForeTarget,
    foreTwistTarget,
    ik.foreArmPalmRefLocal
  );
  orientBoneToWorldDir(ik.hand, ik.fingerTip, _ikFDir, desiredPalmDir, ik.handPalmRefLocal);

  for (let i = 0; i < ik.fingers.length; i++) {
    const fb = ik.fingers[i];
    const isIndex = /Index/i.test(fb.node.name);
    const curl = (isIndex ? indexCurl : fingerCurl) * fb.weight;
    Quaternion.RotationAxisToRef(_UNIT_RIGHT, curl, _ikCurlQuat);
    if (!fb.node.rotationQuaternion) fb.node.rotationQuaternion = new Quaternion();
    fb.rest.multiplyToRef(_ikCurlQuat, fb.node.rotationQuaternion);
  }
  for (let i = 0; i < ik.thumbBones.length; i++) {
    const tb = ik.thumbBones[i];
    Quaternion.RotationAxisToRef(_UNIT_RIGHT, thumbCurl * tb.weight, _ikCurlQuat);
    if (!tb.node.rotationQuaternion) tb.node.rotationQuaternion = new Quaternion();
    tb.rest.multiplyToRef(_ikCurlQuat, tb.node.rotationQuaternion);
  }
}

function collectHandIKNodes(
  allTransformNodes: TransformNode[],
  side: 'Left' | 'Right',
  aposeInwardPalm = false
): HandIKNodes | undefined {
  const arm = findNodeByRegex(allTransformNodes, new RegExp(`${side}Arm`, 'i'));
  const foreArm = findNodeByRegex(allTransformNodes, new RegExp(`${side}ForeArm`, 'i'));
  const hand =
    findNodeByRegex(allTransformNodes, new RegExp(`${side}Hand_0|${side}Hand$`, 'i')) ??
    findNodeByRegex(allTransformNodes, new RegExp(`${side}Hand`, 'i'));
  const fingerTip = findNodeByRegex(allTransformNodes, new RegExp(`${side}HandMiddle1`, 'i'));

  if (!arm || !foreArm || !hand || !fingerTip) return undefined;
  arm.computeWorldMatrix(true);
  foreArm.computeWorldMatrix(true);
  hand.computeWorldMatrix(true);

  const armRest = captureRestQuaternion(arm)!;
  const foreArmRest = captureRestQuaternion(foreArm)!;
  const handRest = captureRestQuaternion(hand)!;
  const upperLen = Vector3.Distance(arm.absolutePosition, foreArm.absolutePosition);
  const lowerLen = Vector3.Distance(foreArm.absolutePosition, hand.absolutePosition);
  if (upperLen < 1e-4 || lowerLen < 1e-4) return undefined;

  // Capture exact hand, upper-arm & forearm local axes matching palm direction in rest pose
  const handPalmWorld = aposeInwardPalm
    ? side === 'Left'
      ? Vector3.Right()
      : Vector3.Left()
    : Vector3.TransformNormal(Vector3.Forward(), hand.getWorldMatrix());
  const handPalmRefLocal = Vector3.TransformNormal(
    handPalmWorld,
    Matrix.Invert(hand.getWorldMatrix())
  );
  if (handPalmRefLocal.lengthSquared() > 1e-6) {
    handPalmRefLocal.normalize();
  } else {
    handPalmRefLocal.copyFrom(Vector3.Forward());
  }
  const armPalmRefLocal = Vector3.TransformNormal(
    handPalmWorld,
    Matrix.Invert(arm.getWorldMatrix())
  );
  if (armPalmRefLocal.lengthSquared() > 1e-6) {
    armPalmRefLocal.normalize();
  } else {
    armPalmRefLocal.copyFrom(Vector3.Forward());
  }
  const foreArmPalmRefLocal = Vector3.TransformNormal(
    handPalmWorld,
    Matrix.Invert(foreArm.getWorldMatrix())
  );
  if (foreArmPalmRefLocal.lengthSquared() > 1e-6) {
    foreArmPalmRefLocal.normalize();
  } else {
    foreArmPalmRefLocal.copyFrom(Vector3.Forward());
  }

  const fingers: FingerBone[] = [];
  const thumbBones: FingerBone[] = [];
  for (const n of allTransformNodes) {
    if (!n.name.includes(`${side}Hand`)) continue;
    if (/Index[123]|Middle[123]|Ring[123]|Pinky[123]/i.test(n.name)) {
      const rest = captureRestQuaternion(n);
      if (rest) {
        const w = /1_/.test(n.name) || /1$/.test(n.name) ? 0.9 : 1.05;
        fingers.push({ node: n, rest, weight: w });
      }
    } else if (/Thumb[123]/i.test(n.name)) {
      const rest = captureRestQuaternion(n);
      if (rest) {
        thumbBones.push({ node: n, rest, weight: /1_/.test(n.name) ? 0.55 : 0.75 });
      }
    }
  }

  return {
    arm,
    armRest,
    armPalmRefLocal,
    foreArm,
    foreArmRest,
    foreArmPalmRefLocal,
    hand,
    handRest,
    handPalmRefLocal,
    fingerTip,
    upperLen,
    lowerLen,
    fingers,
    thumbBones,
  };
}

function autoRigSoldier1(
  meshes: AbstractMesh[],
  tag: string,
  scene: Scene
): { skeleton: Skeleton; nodes: TransformNode[] } | null {
  const bodyMesh = meshes[0];
  if (!bodyMesh) return null;
  const pos = bodyMesh.getVerticesData('position');
  if (!pos || pos.length === 0) return null;

  bodyMesh.computeWorldMatrix(true);
  const bodyWM = bodyMesh.getWorldMatrix().clone();
  const invBodyWM = Matrix.Invert(bodyWM);

  const toLocal = (wx: number, wy: number, wz: number) =>
    Vector3.TransformCoordinates(new Vector3(wx, wy, wz), invBodyWM);

  const skel = new Skeleton(`autoRig_${tag}`, `autoRig_${tag}`, scene);
  const caps = scene.getEngine().getCaps();
  if (caps.textureFloat || caps.textureHalfFloat) {
    skel.useTextureToStoreBoneMatrices = true;
  }
  const nodes: TransformNode[] = [];

  const skelRoot = bodyMesh.parent ?? bodyMesh;
  const mkJoint = (
    name: string,
    parentTN: TransformNode | null,
    parentBone: Bone | null,
    wx: number,
    wy: number,
    wz: number
  ) => {
    const tn = new TransformNode(`${tag}_${name}`, scene);
    tn.parent = parentTN ?? skelRoot;
    const targetLocal = toLocal(wx, wy, wz);
    let relLocal: Vector3;
    if (parentTN) {
      parentTN.computeWorldMatrix(true);
      const pInv = Matrix.Invert(parentTN.getWorldMatrix());
      relLocal = Vector3.TransformCoordinates(new Vector3(wx, wy, wz), pInv);
    } else {
      relLocal = targetLocal;
    }
    tn.position.copyFrom(relLocal);
    tn.computeWorldMatrix(true);
    const bone = new Bone(
      name,
      skel,
      parentBone,
      Matrix.Translation(tn.position.x, tn.position.y, tn.position.z)
    );
    bone.linkTransformNode(tn);
    nodes.push(tn);
    return { tn, bone };
  };

  // Indices:
  // 0 Hips, 1 Spine, 2 Head, 3 HeadTop_End,
  // 4 LeftUpLeg, 5 LeftLeg, 6 LeftFoot, 7 RightUpLeg, 8 RightLeg, 9 RightFoot,
  // 10 LeftArm, 11 LeftForeArm, 12 LeftHand, 13 LeftHandMiddle1,
  // 14 RightArm, 15 RightForeArm, 16 RightHand, 17 RightHandMiddle1
  const hips = mkJoint('Hips', null, null, 0, 0.92, 0);
  const spine = mkJoint('Spine', hips.tn, hips.bone, 0, 1.08, 0);
  const head = mkJoint('Head', spine.tn, spine.bone, 0, 1.54, 0);
  mkJoint('HeadTop_End', head.tn, head.bone, 0, 1.76, 0);

  const lUp = mkJoint('LeftUpLeg', hips.tn, hips.bone, -0.10, 0.88, 0);
  const lLeg = mkJoint('LeftLeg', lUp.tn, lUp.bone, -0.10, 0.46, 0);
  mkJoint('LeftFoot', lLeg.tn, lLeg.bone, -0.10, 0.04, 0.04);

  const rUp = mkJoint('RightUpLeg', hips.tn, hips.bone, 0.10, 0.88, 0);
  const rLeg = mkJoint('RightLeg', rUp.tn, rUp.bone, 0.10, 0.46, 0);
  mkJoint('RightFoot', rLeg.tn, rLeg.bone, 0.10, 0.04, 0.04);

  // Anatomical A-pose arms (palms face inward ±X, fingers hang downward toward -Y)
  const lArm = mkJoint('LeftArm', spine.tn, spine.bone, -0.19, 1.40, -0.05);
  const lFore = mkJoint('LeftForeArm', lArm.tn, lArm.bone, -0.35, 1.13, -0.04);
  const lHand = mkJoint('LeftHand', lFore.tn, lFore.bone, -0.49, 0.86, 0.04);
  mkJoint('LeftHandMiddle1', lHand.tn, lHand.bone, -0.51, 0.78, 0.05);

  const rArm = mkJoint('RightArm', spine.tn, spine.bone, 0.19, 1.40, -0.05);
  const rFore = mkJoint('RightForeArm', rArm.tn, rArm.bone, 0.35, 1.13, -0.04);
  const rHand = mkJoint('RightHand', rFore.tn, rFore.bone, 0.49, 0.86, 0.04);
  mkJoint('RightHandMiddle1', rHand.tn, rHand.bone, 0.51, 0.78, 0.05);

  const _wpTmp = new Vector3();
  const worldScale = Vector3.TransformNormal(Vector3.Up(), bodyWM).length();
  const padLocal = 1.8 / Math.max(0.01, worldScale);
  const padVec = new Vector3(padLocal, padLocal, padLocal);

  for (let mi = 0; mi < meshes.length; mi++) {
    const mesh = meshes[mi];
    const mPos = mesh.getVerticesData('position');
    if (!mPos || mPos.length === 0) continue;

    mesh.computeWorldMatrix(true);
    const mWM = mesh.getWorldMatrix();
    const nVerts = mPos.length / 3;
    const idx = new Float32Array(nVerts * 4);
    const wts = new Float32Array(nVerts * 4);
    const isChestGear = mi > 0;

    for (let i = 0; i < nVerts; i++) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        mPos[i * 3],
        mPos[i * 3 + 1],
        mPos[i * 3 + 2],
        mWM,
        _wpTmp
      );
      const wx = _wpTmp.x;
      const wy = _wpTmp.y;
      const wz = _wpTmp.z;
      const absX = Math.abs(wx);

      let b0 = 1;
      let b1 = 0;
      let w0 = 1;
      let w1 = 0;

      if (isChestGear) {
        // Front chest-rig / slung rifle meshes stay anchored to torso/hips so arms never tear them
        if (wy < 0.98) {
          const t = Math.max(0, Math.min(1, (wy - 0.86) / 0.12));
          b0 = 1;
          b1 = 0;
          w0 = t;
          w1 = 1 - t;
        }
      } else if (wy > 1.46 && absX < 0.16 && wz < 0.22) {
        // 1. Head
        const t = Math.max(0, Math.min(1, (wy - 1.46) / 0.08));
        b0 = 2;
        b1 = 1;
        w0 = t;
        w1 = 1 - t;
      } else if (wy >= 0.72 && wy <= 1.50 && absX > (wy > 1.24 ? 0.185 : 0.225)) {
        // 2. A-pose hanging arms with smooth shoulder/torso blend
        const isLeftSide = wx < 0;
        const armB = isLeftSide ? 10 : 14;
        const foreB = isLeftSide ? 11 : 15;
        const handB = isLeftSide ? 12 : 16;

        if (wy <= 0.90) {
          const t = Math.max(0, Math.min(1, (0.90 - wy) / 0.06));
          b0 = handB;
          b1 = foreB;
          w0 = 0.65 + 0.35 * t;
          w1 = 1 - w0;
        } else if (wy < 1.16) {
          const t = Math.max(0, Math.min(1, (1.16 - wy) / 0.08));
          const latFade = Math.max(0, Math.min(1, (absX - 0.225) / 0.035));
          if (latFade < 0.98) {
            b0 = foreB;
            b1 = 1;
            w0 = latFade;
            w1 = 1 - latFade;
          } else {
            b0 = foreB;
            b1 = armB;
            w0 = 0.52 + 0.48 * t;
            w1 = 1 - w0;
          }
        } else {
          const shT = Math.max(0, Math.min(1, (absX - 0.185) / 0.055));
          b0 = armB;
          b1 = 1;
          w0 = 0.25 + 0.75 * shT;
          w1 = 1 - w0;
        }
      } else if (wy < 0.90) {
        // 3. Legs & feet
        const isLeft = wx < 0;
        const upIdx = isLeft ? 4 : 7;
        const lowIdx = isLeft ? 5 : 8;
        const footIdx = isLeft ? 6 : 9;
        const crotchBlend = Math.max(0, 1 - absX / 0.045);

        if (wy > 0.82 && crotchBlend > 0.15) {
          b0 = upIdx;
          b1 = 0;
          w0 = 1 - crotchBlend * 0.55;
          w1 = crotchBlend * 0.55;
        } else if (wy >= 0.50) {
          b0 = upIdx;
          w0 = 1;
        } else if (wy >= 0.42) {
          const t = (wy - 0.42) / 0.08;
          b0 = upIdx;
          b1 = lowIdx;
          w0 = t;
          w1 = 1 - t;
        } else if (wy >= 0.12) {
          b0 = lowIdx;
          w0 = 1;
        } else {
          const t = Math.max(0, Math.min(1, (0.12 - wy) / 0.06));
          b0 = footIdx;
          b1 = lowIdx;
          w0 = 0.5 + 0.5 * t;
          w1 = 1 - w0;
        }
      } else if (wy < 0.98) {
        // 4. Pelvis -> spine transition
        const t = (wy - 0.90) / 0.08;
        b0 = 1;
        b1 = 0;
        w0 = t;
        w1 = 1 - t;
      }

      idx[i * 4] = b0;
      idx[i * 4 + 1] = b1;
      wts[i * 4] = w0;
      wts[i * 4 + 1] = w1;
    }

    mesh.skeleton = skel;
    mesh.numBoneInfluencers = 4;
    const bi = mesh.getBoundingInfo();
    mesh.setBoundingInfo(new BoundingInfo(bi.minimum.subtract(padVec), bi.maximum.add(padVec)));
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, idx, false, 4);
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, wts, false, 4);
  }

  return { skeleton: skel, nodes };
}

function applyMaxAnisotropy(tex: Texture | null | undefined, scene: Scene): void {
  if (!tex) return;
  const maxCaps = scene.getEngine().getCaps().maxAnisotropy || 4;
  tex.anisotropicFilteringLevel = IS_MOBILE ? Math.min(4, maxCaps) : Math.min(16, maxCaps);
  tex.updateSamplingMode(Texture.TRILINEAR_SAMPLINGMODE);
}

function createTacticalMicroTextures(scene: Scene): { fabricBump: DynamicTexture; grimeBump: DynamicTexture } {
  const size = IS_MOBILE ? 256 : 512;
  const fabricBump = new DynamicTexture('tacticalFabricBump', { width: size, height: size }, scene, true);
  const fctx = fabricBump.getContext() as unknown as CanvasRenderingContext2D;
  const fImg = fctx.createImageData(size, size);
  const fData = fImg.data;
  for (let y = 0; y < size; y++) {
    const yRip = y % 12 === 0;
    for (let x = 0; x < size; x++) {
      const xRip = x % 12 === 0;
      const ripstop = xRip || yRip ? 24 : 0;
      const twill = ((x + y) % 4 < 2 ? 10 : -10) + ((x - y + size) % 6 === 0 ? 6 : 0);
      const jitter = Math.floor((Math.random() - 0.5) * 18);
      const v = Math.max(20, Math.min(235, 128 + twill + ripstop + jitter));
      const p = (y * size + x) * 4;
      fData[p] = v;
      fData[p + 1] = v;
      fData[p + 2] = v;
      fData[p + 3] = 255;
    }
  }
  fctx.putImageData(fImg, 0, 0);
  fabricBump.update();
  fabricBump.wrapU = Texture.WRAP_ADDRESSMODE;
  fabricBump.wrapV = Texture.WRAP_ADDRESSMODE;
  fabricBump.uScale = 18;
  fabricBump.vScale = 18;
  applyMaxAnisotropy(fabricBump, scene);

  const grimeBump = new DynamicTexture('tacticalGrimeBump', { width: size, height: size }, scene, true);
  const gctx = grimeBump.getContext() as unknown as CanvasRenderingContext2D;
  const gImg = gctx.createImageData(size, size);
  const gData = gImg.data;
  for (let i = 0; i < gData.length; i += 4) {
    const grain = 122 + Math.floor(Math.random() * 13);
    gData[i] = grain;
    gData[i + 1] = grain;
    gData[i + 2] = grain;
    gData[i + 3] = 255;
  }
  const speckCount = IS_MOBILE ? 4200 : 14000;
  for (let i = 0; i < speckCount; i++) {
    const px = Math.floor(Math.random() * (size - 2));
    const py = Math.floor(Math.random() * (size - 2));
    const v = 78 + Math.floor(Math.random() * 98);
    const sz = Math.random() > 0.72 ? 2 : 1;
    for (let dy = 0; dy < sz; dy++) {
      const row = (py + dy) * size;
      for (let dx = 0; dx < sz; dx++) {
        const p = (row + px + dx) * 4;
        gData[p] = v;
        gData[p + 1] = v;
        gData[p + 2] = v;
      }
    }
  }
  gctx.putImageData(gImg, 0, 0);
  grimeBump.update();
  grimeBump.wrapU = Texture.WRAP_ADDRESSMODE;
  grimeBump.wrapV = Texture.WRAP_ADDRESSMODE;
  grimeBump.uScale = 10;
  grimeBump.vScale = 10;
  applyMaxAnisotropy(grimeBump, scene);

  return { fabricBump, grimeBump };
}

function decimateSoldier1Container(_container: AssetContainer, _scene: Scene): void {
  // Preserve original multi-material GLB geometry intact without vertex clustering
  // so UV seams, thin triangles, and per-part materials stay 100% watertight with zero cracks.
}

function tuneSoldierMaterials(
  container: AssetContainer,
  microTex: { fabricBump: DynamicTexture; grimeBump: DynamicTexture },
  scene: Scene
): void {
  container.materials.forEach((mat) => {
    if (!(mat instanceof PBRMaterial)) return;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    mat.useAlphaFromAlbedoTexture = false;
    mat.backFaceCulling = false;
    mat.forceDepthWrite = true;

    [
      mat.albedoTexture,
      mat.bumpTexture,
      mat.metallicTexture,
      mat.ambientTexture,
      mat.emissiveTexture,
    ].forEach((t) => {
      if (t instanceof Texture) {
        applyMaxAnisotropy(t, scene);
      }
    });

    if (mat.metallicTexture) {
      // Preserve authentic glTF metallic/roughness contrast (boots, buckles, gear, skin)
      if (typeof mat.roughness === 'number') {
        mat.roughness = Math.max(0.28, mat.roughness);
      }
    } else {
      const isEyeOrGloss = /eye|cornea|boot|leather|metal|belt|buckle|glass/i.test(mat.name);
      mat.roughness = isEyeOrGloss ? 0.52 : 0.76;
      mat.metallic = /metal|buckle/i.test(mat.name) ? 0.35 : 0.05;
    }

    if (!mat.bumpTexture) {
      mat.bumpTexture = microTex.fabricBump;
      mat.bumpTexture.level = 0.44;
    } else {
      mat.bumpTexture.level = Math.max(mat.bumpTexture.level, 0.90);
    }

    if (!IS_MOBILE && !mat.metallicTexture) {
      mat.sheen.isEnabled = true;
      mat.sheen.intensity = 0.22;
      mat.sheen.roughness = 0.65;
      mat.sheen.color = new Color3(0.36, 0.38, 0.34);
    }
    mat.environmentIntensity = 0.86;
    mat.directIntensity = 1.18;
    mat.maxSimultaneousLights = 10;
  });
}

function tuneWeaponMaterials(container: AssetContainer, scene: Scene): void {
  container.materials.forEach((mat) => {
    if (!(mat instanceof PBRMaterial)) return;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    mat.useAlphaFromAlbedoTexture = false;
    mat.forceDepthWrite = true;
    [
      mat.albedoTexture,
      mat.bumpTexture,
      mat.metallicTexture,
      mat.ambientTexture,
      mat.emissiveTexture,
    ].forEach((t) => {
      if (t instanceof Texture) {
        applyMaxAnisotropy(t, scene);
      }
    });
    mat.environmentIntensity = 0.96;
    mat.directIntensity = 1.22;
    mat.maxSimultaneousLights = 10;
  });
}

function isArmOverlayMesh(mesh: AbstractMesh): boolean {
  if (/armmesh|arms_0|Object_7/i.test(mesh.name) || Boolean(mesh.skeleton)) {
    return true;
  }
  let cur = mesh.parent;
  while (cur) {
    if (/armmesh|arms_0/i.test(cur.name)) return true;
    cur = cur.parent;
  }
  const matName = mesh.material?.name ?? '';
  if (/arm|glove|sleeve|skin/i.test(matName)) return true;
  return false;
}

function createNormalizedWeapon(
  weaponId: WeaponId,
  container: AssetContainer,
  tag: string,
  world: TrenchWorld,
  scene: Scene,
  castShadow: boolean,
  alwaysActive = true
): WeaponAttachment {
  const inst = container.instantiateModelsToScene((name) => `wpn_${tag}_${name}`, false);
  inst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  const root = new TransformNode(`wpnRoot_${tag}`, scene);
  const alignNode = new TransformNode(`wpnAlign_${tag}`, scene);
  alignNode.parent = root;
  const orientNode = new TransformNode(`wpnOrient_${tag}`, scene);
  orientNode.parent = alignNode;
  if (weaponId === 'shotgun') {
    orientNode.rotation.set(0, Math.PI * 0.5, 0);
  }

  inst.rootNodes.forEach((rn) => {
    rn.parent = orientNode;
  });

  const visibleGunMeshes: AbstractMesh[] = [];
  const magMeshes: AbstractMesh[] = [];
  const bulletMeshes: AbstractMesh[] = [];
  let magNode: TransformNode | null = null;
  let boltNode: TransformNode | null = null;
  let boltRearNode: TransformNode | null = null;
  let slideNode: TransformNode | null = null;
  let slideCatchNode: TransformNode | null = null;

  const collect = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        node.isPickable = false;
        if (isArmOverlayMesh(node)) {
          node.isVisible = false;
        } else {
          node.isVisible = true;
          if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
          if (alwaysActive) node.alwaysSelectAsActiveMesh = true;
          if (castShadow) world.addShadowCaster(node);
          visibleGunMeshes.push(node);
          if (/(_mag_|_clip_|mag_ak|clip_Mat|mag_sniper)/i.test(node.name)) {
            magMeshes.push(node);
          }
          if (/(bullet|shell)/i.test(node.name)) {
            bulletMeshes.push(node);
          }
        }
      }
    } else if (node instanceof TransformNode) {
      if ((weaponId === 'ak' || weaponId === 'sniper') && node.name.endsWith('_mag')) {
        magNode = node;
      } else if (weaponId === 'glock' && node.name.endsWith('_clip')) {
        magNode = node;
      } else if (node.name.endsWith('_bolt')) {
        boltNode = node;
      } else if (weaponId === 'sniper' && node.name.endsWith('_boltrear')) {
        boltRearNode = node;
      } else if (weaponId === 'glock' && node.name.endsWith('_slide')) {
        slideNode = node;
      } else if (weaponId === 'glock' && node.name.endsWith('_slidecatch')) {
        slideCatchNode = node;
      }
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) collect(c);
    });
  };
  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) collect(rn);
  });

  if (magNode) {
    const collectMagMeshes = (node: TransformNode | AbstractMesh) => {
      if (node instanceof AbstractMesh && !isArmOverlayMesh(node) && !magMeshes.includes(node)) {
        magMeshes.push(node);
      }
      node.getChildren().forEach((c) => {
        if (c instanceof TransformNode || c instanceof AbstractMesh) collectMagMeshes(c);
      });
    };
    collectMagMeshes(magNode);
  }

  root.computeWorldMatrix(true);
  let minV = new Vector3(Infinity, Infinity, Infinity);
  let maxV = new Vector3(-Infinity, -Infinity, -Infinity);

  visibleGunMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
    maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
  });

  const rawLength = Math.max(0.01, maxV.z - minV.z);
  const targetLength =
    weaponId === 'sniper' ? 0.96 : weaponId === 'shotgun' ? 0.94 : weaponId === 'ak' ? 0.86 : 0.21;
  const s = targetLength / rawLength;
  alignNode.scaling.setAll(s);

  const cx = ((minV.x + maxV.x) * 0.5) * s;
  const cy = ((minV.y + maxV.y) * 0.5) * s;
  const minZScaled = minV.z * s;
  const minYScaled = minV.y * s;
  const maxYScaled = maxV.y * s;

  const isRifle = weaponId === 'ak' || weaponId === 'sniper' || weaponId === 'shotgun';
  const gripZ = isRifle ? minZScaled + targetLength * 0.34 : minZScaled + targetLength * 0.28;
  const gripY = isRifle ? cy : minYScaled + (maxYScaled - minYScaled) * 0.36;
  alignNode.position.set(-cx, -gripY, -gripZ);

  root.computeWorldMatrix(true);
  visibleGunMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    m.refreshBoundingInfo({ applySkeleton: false, applyMorph: false });
  });

  const magRestPos = (magNode as TransformNode | null)?.position.clone() ?? null;
  const boltRestPos = (boltNode as TransformNode | null)?.position.clone() ?? null;
  const boltRestRot = (boltNode as TransformNode | null)?.rotation.clone() ?? null;
  const boltRestQuat = (boltNode as TransformNode | null)?.rotationQuaternion?.clone() ?? null;
  const boltRearRestPos = (boltRearNode as TransformNode | null)?.position.clone() ?? null;
  const slideRestPos = (slideNode as TransformNode | null)?.position.clone() ?? null;
  const slideCatchRestPos = (slideCatchNode as TransformNode | null)?.position.clone() ?? null;

  return {
    root,
    alignNode,
    weaponId,
    meshes: visibleGunMeshes,
    setAnimState(state?: WeaponAnimState | null) {
      const magHidden = Boolean(state?.magHidden);
      const magDrop = Math.max(0, Math.min(1.5, state?.magDrop01 ?? 0));
      const slidePull = Math.max(0, Math.min(1, state?.slidePull01 ?? 0));
      const boltLift = Math.max(0, Math.min(1, state?.boltLift01 ?? 0));
      const boltPull = Math.max(0, Math.min(1, state?.boltPull01 ?? 0));
      const akBoltPull = Math.max(0, Math.min(1, state?.akBoltPull01 ?? 0));

      for (let i = 0; i < magMeshes.length; i++) {
        magMeshes[i].isVisible = !magHidden;
      }
      for (let i = 0; i < bulletMeshes.length; i++) {
        bulletMeshes[i].isVisible = !magHidden;
      }

      if (magNode && magRestPos) {
        if (weaponId === 'glock') {
          magNode.position.set(
            magRestPos.x,
            magRestPos.y - magDrop * 12.5,
            magRestPos.z - magDrop * 4.5
          );
        } else if (weaponId === 'ak') {
          magNode.position.set(
            magRestPos.x,
            magRestPos.y - magDrop * 16.5,
            magRestPos.z + magDrop * 2.2
          );
        } else {
          magNode.position.set(magRestPos.x, magRestPos.y - magDrop * 15.0, magRestPos.z);
        }
        magNode.markAsDirty();
      }

      if (weaponId === 'glock' && slideNode && slideRestPos) {
        slideNode.position.set(
          slideRestPos.x,
          slideRestPos.y,
          slideRestPos.z + (2.046 - slideRestPos.z) * slidePull
        );
        slideNode.markAsDirty();
      }
      if (weaponId === 'glock' && slideCatchNode && slideCatchRestPos) {
        slideCatchNode.position.set(
          slideCatchRestPos.x,
          slideCatchRestPos.y + (5.525 - slideCatchRestPos.y) * slidePull,
          slideCatchRestPos.z
        );
        slideCatchNode.markAsDirty();
      }

      if (weaponId === 'ak' && boltNode && boltRestPos) {
        boltNode.position.set(
          boltRestPos.x,
          boltRestPos.y,
          boltRestPos.z - akBoltPull * 8.6
        );
        boltNode.markAsDirty();
      }

      if (weaponId === 'sniper' && boltNode) {
        if (boltLift > 0.001 || boltPull > 0.001) {
          boltNode.rotationQuaternion = null;
          boltNode.rotation.set(0, 0, -boltLift * 1.08);
        } else if (boltRestQuat) {
          if (!boltNode.rotationQuaternion) boltNode.rotationQuaternion = boltRestQuat.clone();
          else boltNode.rotationQuaternion.copyFrom(boltRestQuat);
        } else if (boltRestRot) {
          boltNode.rotationQuaternion = null;
          boltNode.rotation.copyFrom(boltRestRot);
        }
        if (boltRestPos) boltNode.position.copyFrom(boltRestPos);
        boltNode.markAsDirty();
      }
      if (weaponId === 'sniper' && boltRearNode && boltRearRestPos) {
        boltRearNode.position.set(
          boltRearRestPos.x,
          boltRearRestPos.y,
          boltRearRestPos.z - boltPull * 6.8
        );
        boltRearNode.markAsDirty();
      }
    },
    dispose() {
      visibleGunMeshes.forEach((m) => world.removeShadowCaster(m));
      inst.dispose();
      orientNode.dispose();
      alignNode.dispose();
      root.dispose();
    },
  };
}

interface ClipRange {
  from: number;
  to: number;
  loop: boolean;
}

const FP_CLIPS: Record<WeaponId, Record<FpAnimClip, ClipRange>> = {
  ak: {
    fire: { from: 0, to: 14, loop: false },
    reload: { from: 16, to: 194, loop: false },
    idle: { from: 396, to: 444, loop: true },
    draw: { from: 450, to: 486, loop: false },
  },
  glock: {
    reload: { from: 18, to: 130, loop: false },
    idle: { from: 354, to: 408, loop: true },
    draw: { from: 422, to: 448, loop: false },
    fire: { from: 450, to: 468, loop: false },
  },
  sniper: {
    fire: { from: 0, to: 14, loop: false },
    reload: { from: 16, to: 194, loop: false },
    idle: { from: 396, to: 444, loop: true },
    draw: { from: 450, to: 486, loop: false },
  },
  shotgun: {
    fire: { from: 0, to: 14, loop: false },
    reload: { from: 16, to: 194, loop: false },
    idle: { from: 396, to: 444, loop: true },
    draw: { from: 396, to: 422, loop: false },
  },
};

function buildTacticalFlashlightMesh(tag: string, scene: Scene, unitScale: number) {
  const root = new TransformNode(`tacFlashRoot_${tag}`, scene);

  const bodyMat = new PBRMaterial(`tacFlashBodyMat_${tag}`, scene);
  bodyMat.albedoColor = new Color3(0.07, 0.075, 0.085);
  bodyMat.metallic = 0.80;
  bodyMat.roughness = 0.36;
  bodyMat.maxSimultaneousLights = 10;

  const bezelMat = new PBRMaterial(`tacFlashBezelMat_${tag}`, scene);
  bezelMat.albedoColor = new Color3(0.14, 0.15, 0.17);
  bezelMat.metallic = 0.84;
  bezelMat.roughness = 0.28;
  bezelMat.maxSimultaneousLights = 10;

  const lensMat = new PBRMaterial(`tacFlashLensMat_${tag}`, scene);
  lensMat.albedoColor = new Color3(0.65, 0.72, 0.80);
  lensMat.emissiveColor = new Color3(0.01, 0.01, 0.015);
  lensMat.metallic = 0.15;
  lensMat.roughness = 0.12;
  lensMat.backFaceCulling = false;
  lensMat.maxSimultaneousLights = 10;

  const laserTipMat = new PBRMaterial(`tacLaserTipMat_${tag}`, scene);
  laserTipMat.albedoColor = new Color3(0.76, 0.05, 0.05);
  laserTipMat.emissiveColor = new Color3(0.08, 0.005, 0.005);
  laserTipMat.metallic = 0.65;
  laserTipMat.roughness = 0.28;
  laserTipMat.maxSimultaneousLights = 10;

  const laserDiodeMat = new PBRMaterial(`tacLaserDiodeMat_${tag}`, scene);
  laserDiodeMat.albedoColor = new Color3(0.55, 0.04, 0.04);
  laserDiodeMat.emissiveColor = new Color3(0.12, 0.01, 0.01);
  laserDiodeMat.metallic = 0.10;
  laserDiodeMat.roughness = 0.10;
  laserDiodeMat.backFaceCulling = false;
  laserDiodeMat.maxSimultaneousLights = 10;

  const body = MeshBuilder.CreateCylinder(
    `tacFlashBody_${tag}`,
    { height: 11.5 * unitScale, diameter: 2.4 * unitScale, tessellation: 14 },
    scene
  );
  body.material = bodyMat;
  body.rotation.x = Math.PI / 2;
  body.parent = root;

  const bezel = MeshBuilder.CreateCylinder(
    `tacFlashBezel_${tag}`,
    {
      height: 3.0 * unitScale,
      diameterTop: 3.1 * unitScale,
      diameterBottom: 2.7 * unitScale,
      tessellation: 14,
    },
    scene
  );
  bezel.material = bezelMat;
  bezel.rotation.x = Math.PI / 2;
  bezel.position.z = 6.4 * unitScale;
  bezel.parent = root;

  const tail = MeshBuilder.CreateCylinder(
    `tacFlashTail_${tag}`,
    { height: 2.0 * unitScale, diameter: 2.55 * unitScale, tessellation: 12 },
    scene
  );
  tail.material = bezelMat;
  tail.rotation.x = Math.PI / 2;
  tail.position.z = -6.2 * unitScale;
  tail.parent = root;

  const lens = MeshBuilder.CreateDisc(
    `tacFlashLens_${tag}`,
    { radius: 1.18 * unitScale, tessellation: 14 },
    scene
  );
  lens.material = lensMat;
  lens.position.z = 7.92 * unitScale;
  lens.parent = root;

  // Red-tipped laser module parts (hidden by default so NPC flashlights stay unchanged)
  const laserFrontHousing = MeshBuilder.CreateCylinder(
    `tacLaserHousing_${tag}`,
    {
      height: 2.4 * unitScale,
      diameterTop: 2.35 * unitScale,
      diameterBottom: 2.45 * unitScale,
      tessellation: 14,
    },
    scene
  );
  laserFrontHousing.material = bezelMat;
  laserFrontHousing.rotation.x = Math.PI / 2;
  laserFrontHousing.position.z = 6.2 * unitScale;
  laserFrontHousing.parent = root;

  const laserRedTip = MeshBuilder.CreateCylinder(
    `tacLaserRedTip_${tag}`,
    {
      height: 1.5 * unitScale,
      diameterTop: 1.95 * unitScale,
      diameterBottom: 2.36 * unitScale,
      tessellation: 14,
    },
    scene
  );
  laserRedTip.material = laserTipMat;
  laserRedTip.rotation.x = Math.PI / 2;
  laserRedTip.position.z = 7.85 * unitScale;
  laserRedTip.parent = root;

  const laserCollarBand = MeshBuilder.CreateCylinder(
    `tacLaserBand_${tag}`,
    { height: 0.75 * unitScale, diameter: 2.52 * unitScale, tessellation: 14 },
    scene
  );
  laserCollarBand.material = laserTipMat;
  laserCollarBand.rotation.x = Math.PI / 2;
  laserCollarBand.position.z = 3.1 * unitScale;
  laserCollarBand.parent = root;

  const laserDiode = MeshBuilder.CreateDisc(
    `tacLaserDiode_${tag}`,
    { radius: 0.62 * unitScale, tessellation: 14 },
    scene
  );
  laserDiode.material = laserDiodeMat;
  laserDiode.position.z = 8.62 * unitScale;
  laserDiode.parent = root;

  const laserRearLed = MeshBuilder.CreateSphere(
    `tacLaserRearLed_${tag}`,
    { diameter: 0.56 * unitScale, segments: 6 },
    scene
  );
  laserRearLed.material = laserDiodeMat;
  laserRearLed.position.set(0, 1.24 * unitScale, -4.3 * unitScale);
  laserRearLed.parent = root;

  const meshes: AbstractMesh[] = [body, bezel, tail, lens];
  const sharedMeshes: AbstractMesh[] = [body, tail];
  const flashOnlyMeshes: AbstractMesh[] = [bezel, lens];
  const laserOnlyMeshes: AbstractMesh[] = [
    laserFrontHousing,
    laserRedTip,
    laserCollarBand,
    laserDiode,
    laserRearLed,
  ];
  const allMeshes: AbstractMesh[] = [...meshes, ...laserOnlyMeshes];

  for (const m of allMeshes) {
    m.isPickable = false;
    m.alwaysSelectAsActiveMesh = true;
    m.receiveShadows = true;
  }
  for (const m of laserOnlyMeshes) {
    m.isVisible = false;
  }

  return {
    root,
    meshes,
    allMeshes,
    bodyMat,
    bezelMat,
    lensMat,
    applyState(visible: boolean, mode: TacticalDeviceMode, isOn: boolean) {
      const showFlash = visible && mode === 'flashlight';
      const showLaser = visible && mode === 'laser';
      for (let i = 0; i < sharedMeshes.length; i++) {
        sharedMeshes[i].isVisible = visible;
      }
      for (let i = 0; i < flashOnlyMeshes.length; i++) {
        flashOnlyMeshes[i].isVisible = showFlash;
      }
      for (let i = 0; i < laserOnlyMeshes.length; i++) {
        laserOnlyMeshes[i].isVisible = showLaser;
      }
      if (isOn) {
        lensMat.emissiveColor.set(0.55, 0.65, 0.80);
        laserTipMat.emissiveColor.set(0.32, 0.015, 0.015);
        laserDiodeMat.emissiveColor.set(1.0, 0.08, 0.08);
      } else {
        lensMat.emissiveColor.set(0.01, 0.01, 0.015);
        laserTipMat.emissiveColor.set(0.08, 0.005, 0.005);
        laserDiodeMat.emissiveColor.set(0.12, 0.01, 0.01);
      }
    },
    dispose() {
      allMeshes.forEach((m) => m.dispose());
      bodyMat.dispose();
      bezelMat.dispose();
      lensMat.dispose();
      laserTipMat.dispose();
      laserDiodeMat.dispose();
      root.dispose();
    },
  };
}

function createFirstPersonWeaponRig(
  weaponId: WeaponId,
  container: AssetContainer,
  scene: Scene,
  armsContainer?: AssetContainer,
  initialGraphicsQuality: GraphicsQuality = 'medium',
  scopeNpcMeshLookup?: WeakMap<AbstractMesh, { x: number; y: number; z: number }>
): FirstPersonWeaponRig {
  const isSniper = weaponId === 'sniper';
  const isShotgun = weaponId === 'shotgun';
  const usesAkArms = isSniper || isShotgun;
  const isRifle = weaponId === 'ak' || usesAkArms;
  const instSource = usesAkArms && armsContainer ? armsContainer : container;
  const inst = instSource.instantiateModelsToScene((name) => `fp_${weaponId}_${name}`, false);
  const sniperInst = isSniper
    ? container.instantiateModelsToScene((name) => `fp_sniper_gun_${name}`, false)
    : null;
  if (sniperInst) {
    sniperInst.animationGroups.forEach((ag) => {
      ag.stop();
      ag.dispose();
    });
  }
  const shotgunInst = isShotgun
    ? container.instantiateModelsToScene((name) => `fp_shotgun_gun_${name}`, false)
    : null;
  if (shotgunInst) {
    shotgunInst.animationGroups.forEach((ag) => {
      ag.stop();
      ag.dispose();
    });
  }
  const caps = scene.getEngine().getCaps();
  if (caps.textureFloat || caps.textureHalfFloat) {
    inst.skeletons.forEach((sk) => {
      sk.useTextureToStoreBoneMatrices = true;
    });
  }

  const root = new TransformNode(`fpWeaponRoot_${weaponId}`, scene);
  const alignNode = new TransformNode(`fpWeaponAlign_${weaponId}`, scene);
  alignNode.parent = root;

  inst.rootNodes.forEach((rn) => {
    rn.parent = alignNode;
  });

  const sniperMount = isSniper ? new TransformNode('fpSniperMount', scene) : null;
  if (sniperMount && sniperInst) {
    sniperMount.parent = alignNode;
    // Compensate sniper.glb internal 0.01 FBX node scale and match AK trigger-grip & forend ergonomics
    sniperMount.scaling.setAll(106);
    sniperMount.position.set(0, 7.66, -1.96);
    sniperInst.rootNodes.forEach((rn) => {
      rn.parent = sniperMount;
    });
  }

  const shotgunFrame = isShotgun ? new TransformNode('fpShotgunFrame', scene) : null;
  const shotgunMount = isShotgun ? new TransformNode('fpShotgunMount', scene) : null;
  if (shotgunFrame) {
    shotgunFrame.parent = alignNode;
  }
  if (shotgunMount && shotgunInst) {
    shotgunMount.parent = alignNode;
    // Remington 870 is Y-up with muzzle along -X in Babylon __root__; +90deg Y puts muzzle +Z, receiver +Y up, ejection port +X right, aligned with AK trigger finger & stock grip
    shotgunMount.scaling.setAll(96);
    shotgunMount.rotation.set(0, Math.PI * 0.5, 0);
    shotgunMount.position.set(0, 2.8, 22.6);
    shotgunInst.rootNodes.forEach((rn) => {
      rn.parent = shotgunMount;
    });
  }

  const fpScale = isRifle ? 0.0086 : 0.0090;
  alignNode.scaling.setAll(fpScale);

  const leftArmRig: {
    arm: TransformNode | null;
    elbow: TransformNode | null;
    wrist: TransformNode | null;
    thumb1: TransformNode | null;
    thumb2: TransformNode | null;
    thumb3: TransformNode | null;
    point1: TransformNode | null;
    point2: TransformNode | null;
    point3: TransformNode | null;
    mid1: TransformNode | null;
    mid2: TransformNode | null;
    mid3: TransformNode | null;
    ring1: TransformNode | null;
    ring2: TransformNode | null;
    ring3: TransformNode | null;
    pink1: TransformNode | null;
    pink2: TransformNode | null;
    pink3: TransformNode | null;
  } = {
    arm: null,
    elbow: null,
    wrist: null,
    thumb1: null,
    thumb2: null,
    thumb3: null,
    point1: null,
    point2: null,
    point3: null,
    mid1: null,
    mid2: null,
    mid3: null,
    ring1: null,
    ring2: null,
    ring3: null,
    pink1: null,
    pink2: null,
    pink3: null,
  };
  const rightArmRig: {
    arm: TransformNode | null;
    elbow: TransformNode | null;
    wrist: TransformNode | null;
    thumb1: TransformNode | null;
    thumb2: TransformNode | null;
    thumb3: TransformNode | null;
    point1: TransformNode | null;
    point2: TransformNode | null;
    point3: TransformNode | null;
    mid1: TransformNode | null;
    mid2: TransformNode | null;
    mid3: TransformNode | null;
  } = {
    arm: null,
    elbow: null,
    wrist: null,
    thumb1: null,
    thumb2: null,
    thumb3: null,
    point1: null,
    point2: null,
    point3: null,
    mid1: null,
    mid2: null,
    mid3: null,
  };
  const weaponRigNodes: {
    akGunNode: TransformNode | null;
    barrel: TransformNode | null;
    magNode: TransformNode | null;
    magMesh: AbstractMesh | null;
    akRefMagNode: TransformNode | null;
    akRefMagMesh: AbstractMesh | null;
    boltNode: TransformNode | null;
    boltRearNode: TransformNode | null;
    scopeNode: TransformNode | null;
    slideNode: TransformNode | null;
    slideCatchNode: TransformNode | null;
    lidNode: TransformNode | null;
    triggerNode: TransformNode | null;
    pistolRootNode: TransformNode | null;
    bulletMeshes: AbstractMesh[];
  } = {
    akGunNode: null,
    barrel: null,
    magNode: null,
    magMesh: null,
    akRefMagNode: null,
    akRefMagMesh: null,
    boltNode: null,
    boltRearNode: null,
    scopeNode: null,
    slideNode: null,
    slideCatchNode: null,
    lidNode: null,
    triggerNode: null,
    pistolRootNode: null,
    bulletMeshes: [],
  };

  let glockMagTopBulletMesh: AbstractMesh | null = null;
  const fpMeshes: AbstractMesh[] = [];
  const walk = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        node.isPickable = false;
        if (usesAkArms && !isArmOverlayMesh(node)) {
          node.isVisible = false;
          if (isSniper && /mag_ak74/i.test(node.name)) weaponRigNodes.akRefMagMesh = node;
        } else {
          node.isVisible = true;
          if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
          node.alwaysSelectAsActiveMesh = true;
          fpMeshes.push(node);
          if (weaponId === 'ak' && /mag_ak74/i.test(node.name)) weaponRigNodes.magMesh = node;
          else if (weaponId === 'glock' && /clip_Mat/i.test(node.name)) weaponRigNodes.magMesh = node;
          if (weaponId === 'glock' && /bullet_Mat/i.test(node.name) && !glockMagTopBulletMesh) {
            glockMagTopBulletMesh = node;
          }
          if (!usesAkArms && /bullet/i.test(node.name)) weaponRigNodes.bulletMeshes.push(node);
        }
      }
    } else if (node instanceof TransformNode) {
      if (/L_arm_\d+$/i.test(node.name)) leftArmRig.arm = node;
      else if (/L_elbow_\d+$/i.test(node.name)) leftArmRig.elbow = node;
      else if (/L_wrist_\d+$/i.test(node.name)) leftArmRig.wrist = node;
      else if (/L_thumb1_\d+$/i.test(node.name)) leftArmRig.thumb1 = node;
      else if (/L_thumb2_\d+$/i.test(node.name)) leftArmRig.thumb2 = node;
      else if (/L_thumb3_\d+$/i.test(node.name)) leftArmRig.thumb3 = node;
      else if (/L_point1_\d+$/i.test(node.name)) leftArmRig.point1 = node;
      else if (/L_point2_\d+$/i.test(node.name)) leftArmRig.point2 = node;
      else if (/L_point3_\d+$/i.test(node.name)) leftArmRig.point3 = node;
      else if (/L_middle1_\d+$/i.test(node.name)) leftArmRig.mid1 = node;
      else if (/L_middle2_\d+$/i.test(node.name)) leftArmRig.mid2 = node;
      else if (/L_middle3_\d+$/i.test(node.name)) leftArmRig.mid3 = node;
      else if (/L_ring1_\d+$/i.test(node.name)) leftArmRig.ring1 = node;
      else if (/L_ring2_\d+$/i.test(node.name)) leftArmRig.ring2 = node;
      else if (/L_ring3_\d+$/i.test(node.name)) leftArmRig.ring3 = node;
      else if (/L_pink1_\d+$/i.test(node.name)) leftArmRig.pink1 = node;
      else if (/L_pink2_\d+$/i.test(node.name)) leftArmRig.pink2 = node;
      else if (/L_pink3_\d+$/i.test(node.name)) leftArmRig.pink3 = node;
      else if (/R_arm_\d+$/i.test(node.name)) rightArmRig.arm = node;
      else if (/R_elbow_\d+$/i.test(node.name)) rightArmRig.elbow = node;
      else if (/R_wrist_\d+$/i.test(node.name)) rightArmRig.wrist = node;
      else if (/R_thumb1_\d+$/i.test(node.name)) rightArmRig.thumb1 = node;
      else if (/R_thumb2_\d+$/i.test(node.name)) rightArmRig.thumb2 = node;
      else if (/R_thumb3_\d+$/i.test(node.name)) rightArmRig.thumb3 = node;
      else if (/R_point1_\d+$/i.test(node.name)) rightArmRig.point1 = node;
      else if (/R_point2_\d+$/i.test(node.name)) rightArmRig.point2 = node;
      else if (/R_point3_\d+$/i.test(node.name)) rightArmRig.point3 = node;
      else if (/R_middle1_\d+$/i.test(node.name)) rightArmRig.mid1 = node;
      else if (/R_middle2_\d+$/i.test(node.name)) rightArmRig.mid2 = node;
      else if (/R_middle3_\d+$/i.test(node.name)) rightArmRig.mid3 = node;
      if (isRifle && node.name.endsWith('_ak')) weaponRigNodes.akGunNode = node;
      if (weaponId === 'ak' && node.name.endsWith('_base')) weaponRigNodes.barrel = node;
      else if (weaponId === 'glock' && node.name.endsWith('_muzzlebreak')) weaponRigNodes.barrel = node;
      if (weaponId === 'ak' && node.name.endsWith('_mag')) weaponRigNodes.magNode = node;
      else if (isSniper && node.name.endsWith('_mag')) weaponRigNodes.akRefMagNode = node;
      else if (weaponId === 'glock' && node.name.endsWith('_clip')) weaponRigNodes.magNode = node;
      else if (weaponId === 'glock' && node.name.endsWith('_BPpistol')) weaponRigNodes.pistolRootNode = node;
      else if (weaponId === 'glock' && node.name.endsWith('_slide')) weaponRigNodes.slideNode = node;
      else if (weaponId === 'glock' && node.name.endsWith('_slidecatch')) weaponRigNodes.slideCatchNode = node;
      else if (weaponId === 'glock' && node.name.endsWith('_lid')) weaponRigNodes.lidNode = node;
      else if (weaponId === 'glock' && node.name.endsWith('_trigger')) weaponRigNodes.triggerNode = node;
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) walk(c);
    });
  };
  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) walk(rn);
  });

  const pistolRootNode = weaponRigNodes.pistolRootNode;
  let glockChamberBulletNode: TransformNode | null = null;
  let glockChamberBulletMesh: AbstractMesh | null = null;
  if (weaponId === 'glock' && pistolRootNode && glockMagTopBulletMesh) {
    glockChamberBulletNode = new TransformNode('fpGlockChamberBulletNode', scene);
    glockChamberBulletNode.parent = pistolRootNode;
    const clonedChamberBullet = (glockMagTopBulletMesh as AbstractMesh).clone(
      'fpGlockChamberBulletMesh',
      glockChamberBulletNode,
      true
    );
    if (clonedChamberBullet) {
      clonedChamberBullet.position.set(0, 0, 0);
      clonedChamberBullet.rotationQuaternion = null;
      clonedChamberBullet.rotation.set(0, 0, 0);
      clonedChamberBullet.scaling.setAll(0.86);
      clonedChamberBullet.isPickable = false;
      if (!(clonedChamberBullet instanceof InstancedMesh)) clonedChamberBullet.receiveShadows = true;
      clonedChamberBullet.alwaysSelectAsActiveMesh = true;
      clonedChamberBullet.isVisible = false;
      glockChamberBulletMesh = clonedChamberBullet;
      fpMeshes.push(clonedChamberBullet);
    }
  }

  if (sniperInst) {
    const walkSniper = (node: TransformNode | AbstractMesh) => {
      if (node instanceof AbstractMesh) {
        if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
          node.isPickable = false;
          node.isVisible = true;
          if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
          node.alwaysSelectAsActiveMesh = true;
          fpMeshes.push(node);
          if (/mag_sniper/i.test(node.name)) weaponRigNodes.magMesh = node;
          if (/bullet_sniper|shell_sniper/i.test(node.name)) weaponRigNodes.bulletMeshes.push(node);
          // Hollow out opaque front/rear scope end-caps so looking through the optic shows clear sight picture
          if (/scope_sniper/i.test(node.name) && node instanceof Mesh) {
            node.makeGeometryUnique();
            const pos = node.getVerticesData(VertexBuffer.PositionKind);
            const idx = node.getIndices();
            if (pos && idx && idx.length >= 3) {
              const filtered: number[] = [];
              for (let i = 0; i < idx.length; i += 3) {
                const ia = idx[i];
                const ib = idx[i + 1];
                const ic = idx[i + 2];
                const ra = Math.hypot(pos[ia * 3], pos[ia * 3 + 1]);
                const rb = Math.hypot(pos[ib * 3], pos[ib * 3 + 1]);
                const rc = Math.hypot(pos[ic * 3], pos[ic * 3 + 1]);
                const za = pos[ia * 3 + 2];
                const zb = pos[ib * 3 + 2];
                const zc = pos[ic * 3 + 2];
                const minR = Math.min(ra, rb, rc);
                const maxZ = Math.max(za, zb, zc);
                const minZ = Math.min(za, zb, zc);
                const isRearCap = maxZ < -11.4 && minR < 1.25;
                const isFrontCap = minZ > 12.0 && minR < 1.90;
                if (!isRearCap && !isFrontCap && minR >= 0.9) {
                  filtered.push(ia, ib, ic);
                }
              }
              if (filtered.length > 0 && filtered.length < idx.length) {
                node.setIndices(filtered);
              }
            }
          }
        }
      } else if (node instanceof TransformNode) {
        if (node.name.endsWith('_base')) weaponRigNodes.barrel = node;
        else if (node.name.endsWith('_mag')) weaponRigNodes.magNode = node;
        else if (node.name.endsWith('_bolt')) weaponRigNodes.boltNode = node;
        else if (node.name.endsWith('_boltrear')) weaponRigNodes.boltRearNode = node;
        else if (node.name.endsWith('_scope')) weaponRigNodes.scopeNode = node;
      }
      node.getChildren().forEach((c) => {
        if (c instanceof TransformNode || c instanceof AbstractMesh) walkSniper(c);
      });
    };
    sniperInst.rootNodes.forEach((rn) => {
      if (rn instanceof TransformNode || rn instanceof AbstractMesh) walkSniper(rn);
    });
  }

  let shotgunHandShellNode: TransformNode | null = null;
  let shotgunHandShellMat: PBRMaterial | null = null;
  let shotgunHandShellMesh: Mesh | null = null;
  if (shotgunInst) {
    const walkShotgun = (node: TransformNode | AbstractMesh) => {
      if (node instanceof AbstractMesh) {
        if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
          node.isPickable = false;
          node.isVisible = true;
          if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
          node.alwaysSelectAsActiveMesh = true;
          fpMeshes.push(node);
        }
      }
      node.getChildren().forEach((c) => {
        if (c instanceof TransformNode || c instanceof AbstractMesh) walkShotgun(c);
      });
    };
    shotgunInst.rootNodes.forEach((rn) => {
      if (rn instanceof TransformNode || rn instanceof AbstractMesh) walkShotgun(rn);
    });
    if (shotgunFrame) {
      weaponRigNodes.barrel = shotgunFrame;
    }
    if (leftArmRig.wrist) {
      shotgunHandShellNode = new TransformNode('fpShotgunHandShellNode', scene);
      shotgunHandShellNode.parent = leftArmRig.wrist;
      shotgunHandShellNode.position.set(-0.25, 4.35, -13.5);
      shotgunHandShellNode.rotation.set(-Math.PI * 0.56, 0.0, 0.03);

      shotgunHandShellMat = new PBRMaterial('fpShotgunHandShellMat', scene);
      shotgunHandShellMat.albedoColor = new Color3(1, 1, 1);
      shotgunHandShellMat.metallic = 0.28;
      shotgunHandShellMat.roughness = 0.36;
      shotgunHandShellMat.maxSimultaneousLights = 10;

      const makeColoredCyl = (
        name: string,
        diam: number,
        h: number,
        py: number,
        rgba: [number, number, number]
      ): Mesh => {
        const part = MeshBuilder.CreateCylinder(name, { diameter: diam, height: h, tessellation: 12 }, scene);
        part.position.y = py;
        part.computeWorldMatrix(true);
        const pos = part.getVerticesData(VertexBuffer.PositionKind);
        if (pos) {
          const vCount = Math.floor(pos.length / 3);
          const cols = new Float32Array(vCount * 4);
          for (let vi = 0; vi < vCount; vi++) {
            cols[vi * 4] = rgba[0];
            cols[vi * 4 + 1] = rgba[1];
            cols[vi * 4 + 2] = rgba[2];
            cols[vi * 4 + 3] = 1.0;
          }
          part.setVerticesData(VertexBuffer.ColorKind, cols);
        }
        return part;
      };
      const basePart = makeColoredCyl('fpSgShellBrass', 2.25, 1.8, -2.55, [0.88, 0.72, 0.32]);
      const hullPart = makeColoredCyl('fpSgShellRed', 2.15, 4.9, 0.8, [0.76, 0.08, 0.08]);
      const crimpPart = makeColoredCyl('fpSgShellCrimp', 2.02, 0.4, 3.45, [0.58, 0.05, 0.05]);
      shotgunHandShellMesh = Mesh.MergeMeshes([basePart, hullPart, crimpPart], true, true, undefined, false, false);
      if (shotgunHandShellMesh) {
        shotgunHandShellMesh.name = 'fpShotgunHandShellMesh';
        shotgunHandShellMesh.parent = shotgunHandShellNode;
        shotgunHandShellMesh.rotationQuaternion = null;
        shotgunHandShellMesh.rotation.set(0, 0, 0);
        shotgunHandShellMesh.material = shotgunHandShellMat;
        shotgunHandShellMesh.isPickable = false;
        shotgunHandShellMesh.receiveShadows = true;
        shotgunHandShellMesh.alwaysSelectAsActiveMesh = true;
        shotgunHandShellMesh.isVisible = false;
      }
    }
  }

  // Real 3D Picture-in-Picture (PiP) optical scope lens inside the hollowed sniper scope tube
  // Renders a ~6x magnified scene via RenderTargetTexture directly onto the curved ocular glass with
  // physical eye-relief parallax shadow and ONLY a tiny, always-visible glowing red dot in the center.
  let sniperScopeGlass: Mesh | null = null;
  let sniperScopeFrontGlass: Mesh | null = null;
  let sniperFrontMat: StandardMaterial | null = null;
  let sniperScopeShaderMat: ShaderMaterial | null = null;
  let sniperScopeCamera: FreeCamera | null = null;
  let sniperScopeRTT: RenderTargetTexture | null = null;
  let scopeRttAttached = false;
  let currentScopeQuality: GraphicsQuality = initialGraphicsQuality;
  const getScopeRtSize = (quality: GraphicsQuality): number => {
    switch (quality) {
      case 'performance':
        return IS_MOBILE ? 192 : 224;
      case 'low':
        return IS_MOBILE ? 224 : 256;
      case 'medium':
        return IS_MOBILE ? 256 : 320;
      case 'high':
        return IS_MOBILE ? 304 : 384;
      case 'ultra':
      case 'dlss5':
      default:
        return IS_MOBILE ? 336 : 448;
    }
  };
  let currentScopeRtSize = getScopeRtSize(currentScopeQuality);
  const scopeChain: BabylonNode[] = [];
  const _scopeWorldPos = new Vector3();
  const _scopeCamPos = new Vector3();
  const _scopeRight = new Vector3();
  const _scopeUp = new Vector3();
  const _scopeFwd = new Vector3();
  const _scopeEyeDelta = new Vector3();
  const _scopeCamRight = new Vector3();
  const _scopeCamUp = new Vector3();
  const _scopeRotMat = new Matrix();
  const _scopeVpMat = new Matrix();
  const _scopeFallbackPlanes: Plane[] = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0));
  const _scopeCustomRenderList: AbstractMesh[] = [];
  const fpMeshSet = new Set<AbstractMesh>();

  if (isSniper && weaponRigNodes.scopeNode) {
    Effect.ShadersStore['sniperScopeLensVertexShader'] = `
      precision highp float;
      attribute vec3 position;
      attribute vec2 uv;
      uniform mat4 worldViewProjection;
      varying vec2 vUV;
      void main(void) {
        vUV = uv;
        gl_Position = worldViewProjection * vec4(position, 1.0);
      }
    `;
    Effect.ShadersStore['sniperScopeLensFragmentShader'] = `
      precision highp float;
      varying vec2 vUV;
      uniform sampler2D uScopeSampler;
      uniform float uAimBlend;
      uniform float uEyeShiftX;
      uniform float uEyeShiftY;
      uniform float uDotGlow;
      uniform float uDotPixelR;
      uniform float uGlassLight;
      uniform float uIrMode;

      void main(void) {
        vec2 p = (vUV - 0.5) * 2.0;
        float r2 = dot(p, p);
        float r = sqrt(r2);

        // Convex ocular pincushion curvature near bezel (zero distortion at center)
        vec2 pWarp = p * (1.0 - 0.048 * (1.0 - r2));
        // Babylon CreateDisc has vUV.y=0 at +Y top and vUV.y=1 at -Y bottom; RTT has v=1 at top
        vec2 texUV = vec2(0.5 + 0.5 * pWarp.x, 0.5 - 0.5 * pWarp.y);

        // Subtle optical dispersion along outer perimeter of glass
        float caAmt = smoothstep(0.45, 1.0, r) * 0.010;
        vec2 caDir = p / max(0.001, r);
        vec2 uvR = clamp(texUV + vec2(caDir.x, -caDir.y) * caAmt, 0.003, 0.997);
        vec2 uvG = clamp(texUV, 0.003, 0.997);
        vec2 uvB = clamp(texUV - vec2(caDir.x, -caDir.y) * caAmt, 0.003, 0.997);

        vec3 scopeCol = vec3(
          texture2D(uScopeSampler, uvR).r,
          texture2D(uScopeSampler, uvG).g,
          texture2D(uScopeSampler, uvB).b
        );

        // Multi-coated optical anti-reflective sapphire/emerald edge tint
        scopeCol *= mix(vec3(1.0, 1.01, 1.02), vec3(0.88, 0.96, 1.03), smoothstep(0.62, 1.0, r));

        // 3D Eye-relief parallax shadow crescent ("eye box"):
        // Clamped so central optical region stays crystal clear while breathing, keeping the red dot 100% visible
        vec2 eyeShift = vec2(uEyeShiftX, uEyeShiftY);
        float eyeDist = length(p - eyeShift);
        float innerClear = mix(0.02, 0.78, uAimBlend);
        float outerDark = mix(0.18, 1.08, uAimBlend);
        float eyeBoxMask = (1.0 - smoothstep(innerClear, outerDark, eyeDist)) * smoothstep(0.03, 0.28, uAimBlend);

        // Physical scope tube lip shadow at outer rim
        float tubeBevel = 1.0 - smoothstep(0.87, 1.01, r) * 0.82;
        float viewMix = clamp(eyeBoxMask * tubeBevel, 0.0, 1.0);

        // Coated dark reflective glass look when hipfiring / off-axis, fading down cleanly when aimed
        float reflDiag = pow(clamp(dot(normalize(p + vec2(0.001)), normalize(vec2(-0.55, 0.78))), 0.0, 1.0), 3.0);
        vec3 glassRefl =
          vec3(0.020, 0.034, 0.044) * uGlassLight +
          vec3(0.044, 0.095, 0.125) * reflDiag * (0.45 + 0.55 * smoothstep(0.35, 0.95, r)) * uGlassLight;

        vec3 col = mix(glassRefl, scopeCol, viewMix);
        col += vec3(0.032, 0.065, 0.085) * reflDiag * smoothstep(0.60, 0.98, r) * uGlassLight * 0.55 * (1.0 - viewMix * 0.78);

        // Crisp illuminated red dot with guaranteed screen-pixel footprint so it never drops between pixels or washes out
        float dotVis = max(smoothstep(0.01, 0.10, uAimBlend), smoothstep(0.01, 0.05, viewMix)) * uDotGlow;
        float pxR = max(0.012, uDotPixelR);
        float rCore = max(0.018, pxR * 1.65);
        float rEdge = rCore + max(0.010, pxR * 1.15);
        float rHot = max(0.008, pxR * 0.75);
        float haloSigma = max(0.036, pxR * 3.5);
        float dotHalo = exp(-r / haloSigma) * 0.52 * dotVis;
        float dotCore = (1.0 - smoothstep(rCore, rEdge, r)) * dotVis;
        float dotHot = (1.0 - smoothstep(0.0, rHot, r)) * dotVis;

        vec3 redLed = uIrMode > 0.5 ? vec3(1.0, 0.28, 0.22) : vec3(1.0, 0.03, 0.02);
        col = mix(col, col * 0.58, clamp(dotHalo * 0.65 + dotCore * 0.45, 0.0, 0.65));
        col += redLed * dotHalo;
        col = mix(col, redLed, clamp(dotCore, 0.0, 1.0));
        col += vec3(0.45, 0.04, 0.03) * (dotHot * 0.45);

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `;

    sniperScopeCamera = new FreeCamera('fpSniperScopeCam', new Vector3(0, 0, 0), scene);
    sniperScopeCamera.fov = 0.255;
    sniperScopeCamera.minZ = 0.25;
    sniperScopeCamera.maxZ = 210;
    sniperScopeCamera.rotationQuaternion = new Quaternion();

    sniperScopeRTT = new RenderTargetTexture(
      'fpSniperScopeRTT',
      { width: currentScopeRtSize, height: currentScopeRtSize },
      scene,
      {
        generateMipMaps: false,
        doNotChangeAspectRatio: false,
        type: Engine.TEXTURETYPE_UNSIGNED_BYTE,
        samplingMode: Texture.BILINEAR_SAMPLINGMODE,
        generateDepthBuffer: true,
      }
    );
    sniperScopeRTT.activeCamera = sniperScopeCamera;
    sniperScopeRTT.useCameraPostProcesses = false;
    sniperScopeRTT.ignoreCameraViewport = true;
    sniperScopeRTT.renderParticles = false;
    sniperScopeRTT.renderSprites = false;
    sniperScopeRTT.samples = 1;
    // Clear renderList & renderListPredicate so ObjectRenderer does not trigger 2x scene-wide _markSubMeshesAsLightDirty() per frame
    sniperScopeRTT.renderListPredicate = undefined as unknown as (mesh: AbstractMesh) => boolean;
    sniperScopeRTT.renderList = null;
    sniperScopeRTT.getCustomRenderList = () => {
      _scopeCustomRenderList.length = 0;
      if (!sniperScopeCamera) return _scopeCustomRenderList;
      let frustumPlanes = scene.frustumPlanes;
      if (!frustumPlanes || frustumPlanes.length < 6) {
        sniperScopeCamera
          .getViewMatrix()
          .multiplyToRef(sniperScopeCamera.getProjectionMatrix(), _scopeVpMat);
        Frustum.GetPlanesToRef(_scopeVpMat, _scopeFallbackPlanes);
        frustumPlanes = _scopeFallbackPlanes;
      }
      const skipGrass = currentScopeQuality !== 'ultra' && currentScopeQuality !== 'dlss5';
      const camX = _scopeCamPos.x;
      const camY = _scopeCamPos.y;
      const camZ = _scopeCamPos.z;
      const allMeshes = scene.meshes;
      for (let i = 0; i < allMeshes.length; i++) {
        const m = allMeshes[i];
        if (!m.isEnabled() || !m.isVisible || m.isBlocked || !m.subMeshes || m.subMeshes.length === 0) {
          continue;
        }
        if (fpMeshSet.has(m)) continue;
        if (m.name.startsWith('fpTab') || m.name.startsWith('fp_')) continue;
        if (skipGrass && m.name === 'dryGrassTuftsMerged') continue;

        if (m.skeleton !== null) {
          const npcPose = scopeNpcMeshLookup?.get(m);
          if (npcPose) {
            const cx = npcPose.x;
            const cy = npcPose.y + 0.85;
            const cz = npcPose.z;
            let inside = true;
            for (let p = 0; p < 6; p++) {
              const pl = frustumPlanes[p];
              if (pl.normal.x * cx + pl.normal.y * cy + pl.normal.z * cz + pl.d < -2.6) {
                inside = false;
                break;
              }
            }
            if (!inside) continue;
          }
        } else {
          if (!m.isInFrustum(frustumPlanes)) continue;
          const bs = m.getBoundingInfo().boundingSphere;
          if (
            bs.radiusWorld < 0.08 &&
            !m.name.startsWith('tacLaser') &&
            !m.name.startsWith('tracer')
          ) {
            const dx = bs.centerWorld.x - camX;
            const dy = bs.centerWorld.y - camY;
            const dz = bs.centerWorld.z - camZ;
            if (dx * dx + dy * dy + dz * dz > 484) continue;
          }
        }
        _scopeCustomRenderList.push(m);
      }
      return _scopeCustomRenderList;
    };

    sniperScopeShaderMat = new ShaderMaterial(
      'fpSniperScopeShaderMat',
      scene,
      { vertex: 'sniperScopeLens', fragment: 'sniperScopeLens' },
      {
        attributes: ['position', 'uv'],
        uniforms: [
          'worldViewProjection',
          'uAimBlend',
          'uEyeShiftX',
          'uEyeShiftY',
          'uDotGlow',
          'uDotPixelR',
          'uGlassLight',
          'uIrMode',
        ],
        samplers: ['uScopeSampler'],
        needAlphaBlending: false,
      }
    );
    sniperScopeShaderMat.backFaceCulling = false;
    sniperScopeShaderMat.setTexture('uScopeSampler', sniperScopeRTT);
    sniperScopeShaderMat.setFloat('uAimBlend', 0);
    sniperScopeShaderMat.setFloat('uEyeShiftX', 0);
    sniperScopeShaderMat.setFloat('uEyeShiftY', 0);
    sniperScopeShaderMat.setFloat('uDotGlow', 1);
    sniperScopeShaderMat.setFloat('uDotPixelR', 0.028);
    sniperScopeShaderMat.setFloat('uGlassLight', 1);
    sniperScopeShaderMat.setFloat('uIrMode', 0);

    sniperScopeGlass = MeshBuilder.CreateDisc(
      'fpSniperScopeGlass',
      { radius: 1.32, tessellation: 48 },
      scene
    );
    sniperScopeGlass.material = sniperScopeShaderMat;
    sniperScopeGlass.isPickable = false;
    sniperScopeGlass.alwaysSelectAsActiveMesh = true;
    sniperScopeGlass.parent = weaponRigNodes.scopeNode;
    sniperScopeGlass.position.set(0, -0.012, -11.66);
    sniperScopeGlass.scaling.x = -1;

    sniperFrontMat = new StandardMaterial('fpSniperFrontMat', scene);
    sniperFrontMat.diffuseColor = new Color3(0.03, 0.08, 0.10);
    sniperFrontMat.emissiveColor = new Color3(0.015, 0.04, 0.055);
    sniperFrontMat.specularColor = new Color3(0.18, 0.32, 0.36);
    sniperFrontMat.alpha = 0.65;
    sniperFrontMat.backFaceCulling = false;

    sniperScopeFrontGlass = MeshBuilder.CreateDisc(
      'fpSniperScopeFrontGlass',
      { radius: 2.02, tessellation: 32 },
      scene
    );
    sniperScopeFrontGlass.material = sniperFrontMat;
    sniperScopeFrontGlass.isPickable = false;
    sniperScopeFrontGlass.alwaysSelectAsActiveMesh = true;
    sniperScopeFrontGlass.parent = weaponRigNodes.scopeNode;
    sniperScopeFrontGlass.position.set(0, -0.02, 12.6);

    for (let cur: BabylonNode | null = sniperScopeGlass; cur && cur !== root; cur = cur.parent) {
      scopeChain.push(cur);
    }
    scopeChain.push(root);
    scopeChain.reverse();
  }

  const sniperBoltRestZ = weaponRigNodes.boltNode?.position.z ?? 1.572;
  const sniperBoltRearRestZ = weaponRigNodes.boltRearNode?.position.z ?? 6.367;
  const sniperMagRestPos = weaponRigNodes.magNode ? weaponRigNodes.magNode.position.clone() : new Vector3(0, 0, 0);
  const boltKnobAnchor =
    isSniper && weaponRigNodes.boltNode
      ? new TransformNode('fpSniperBoltKnobAnchor', scene)
      : null;
  if (boltKnobAnchor && weaponRigNodes.boltNode) {
    boltKnobAnchor.parent = weaponRigNodes.boltNode;
    boltKnobAnchor.position.set(-4.49, -4.1, -0.03);
  }
  const sniperMagBottomAnchor =
    isSniper && weaponRigNodes.magNode
      ? new TransformNode('fpSniperMagBottomAnchor', scene)
      : null;
  if (sniperMagBottomAnchor && weaponRigNodes.magNode) {
    sniperMagBottomAnchor.parent = weaponRigNodes.magNode;
    sniperMagBottomAnchor.position.set(0, -3.97, 0.18);
  }

  const magLocalCenter = weaponRigNodes.magMesh
    ? weaponRigNodes.magMesh.getBoundingInfo().boundingBox.center.clone()
    : new Vector3(0, 0, 0);
  const magLocalHalfExt = weaponRigNodes.magMesh
    ? weaponRigNodes.magMesh.getBoundingInfo().boundingBox.extendSize.clone()
    : new Vector3(0.02, 0.05, 0.02);
  const _magAxisX = new Vector3();
  const _magAxisY = new Vector3();
  const _magAxisZ = new Vector3();
  const akRefMagLocalCenter = weaponRigNodes.akRefMagMesh
    ? weaponRigNodes.akRefMagMesh.getBoundingInfo().boundingBox.center.clone()
    : new Vector3(0, 0, 0);
  const magHalfThick = isRifle ? 0.013 : 0.0145;
  const magSourceMat =
    weaponRigNodes.magMesh && weaponRigNodes.magMesh.material instanceof PBRMaterial
      ? weaponRigNodes.magMesh.material
      : null;

  // Extend rear open sleeve cuffs backward into shoulder socket so ultra-wide 108deg FOV + weapon cant never exposes hollow arm ends
  for (let i = 0; i < fpMeshes.length; i++) {
    const m = fpMeshes[i];
    if (!(m instanceof Mesh) || !m.skeleton) continue;
    m.makeGeometryUnique();
    const posData = m.getVerticesData(VertexBuffer.PositionKind);
    if (posData && posData.length > 0) {
      for (let v = 0; v < posData.length; v += 3) {
        const pz = posData[v + 2];
        if (pz < -24.0) {
          posData[v + 2] = pz - ((-24.0 - pz) / 7.4) * 18.0;
        }
      }
      m.updateVerticesData(VertexBuffer.PositionKind, posData);
      const bi = m.getBoundingInfo();
      const pad = new Vector3(24, 24, 24);
      m.setBoundingInfo(new BoundingInfo(bi.minimum.subtract(pad), bi.maximum.add(pad)));
    }
  }

  // Attach muzzle anchor directly to the weapon barrel node at exact bore centerline
  const muzzleAnchor = new TransformNode(`fpMuzzleAnchor_${weaponId}`, scene);
  if (weaponRigNodes.barrel) {
    muzzleAnchor.parent = weaponRigNodes.barrel;
    if (isSniper) {
      muzzleAnchor.position.set(0, 6.176, 74.37);
    } else if (isShotgun) {
      muzzleAnchor.position.set(0, 12.50, 77.3);
    } else if (weaponId === 'ak') {
      muzzleAnchor.position.set(0, 8.917, 75.95);
    } else {
      muzzleAnchor.position.set(0, 0.42, 5.20);
    }
  } else {
    muzzleAnchor.parent = root;
    muzzleAnchor.position.set(0, isRifle ? 0.1133 : 0.1418, isRifle ? 0.656 : 0.387);
  }
  const muzzleChain: BabylonNode[] = [];
  for (let cur: BabylonNode | null = muzzleAnchor; cur && cur !== root; cur = cur.parent) {
    muzzleChain.push(cur);
  }
  muzzleChain.push(root);
  muzzleChain.reverse();

  // Attach physical tactical flashlight + laser module + forward emitter anchor:
  // - AK / Sniper / Shotgun: rail/clamp-mounted on the front-left of the barrel/tube, emitting from the barrel tip forward
  // - Glock: rail-mounted underneath the front frame/barrel (underbarrel Picatinny rail), emitting forward
  const flashUnitScale = isRifle ? 1.0 : 0.76;
  const flashMesh = buildTacticalFlashlightMesh(`fp_${weaponId}`, scene, flashUnitScale);
  let railClamp: Mesh | null = null;
  const flashAnchor = new TransformNode(`fpFlashAnchor_${weaponId}`, scene);
  const laserAnchor = new TransformNode(`fpLaserAnchor_${weaponId}`, scene);
  laserAnchor.parent = flashMesh.root;
  laserAnchor.position.set(0, 0, 8.62 * flashUnitScale);

  if (isRifle) {
    const rifleParent = weaponRigNodes.barrel ?? root;
    flashMesh.root.parent = rifleParent;
    if (weaponRigNodes.barrel) {
      if (isSniper) {
        flashMesh.root.position.set(2.55, 4.2, 46.0);
        railClamp = MeshBuilder.CreateBox(
          'fpSniperFlashClamp',
          { width: 2.2, height: 1.4, depth: 3.2 },
          scene
        );
        railClamp.material = flashMesh.bodyMat;
        railClamp.isPickable = false;
        railClamp.alwaysSelectAsActiveMesh = true;
        railClamp.parent = rifleParent;
        railClamp.position.set(1.35, 4.3, 46.0);

        flashAnchor.parent = rifleParent;
        flashAnchor.position.set(2.55, 4.2, 74.8);
      } else if (isShotgun) {
        flashMesh.root.position.set(-2.90, 8.9, 65.5);
        railClamp = MeshBuilder.CreateBox(
          'fpShotgunFlashClamp',
          { width: 2.2, height: 1.5, depth: 3.4 },
          scene
        );
        railClamp.material = flashMesh.bodyMat;
        railClamp.isPickable = false;
        railClamp.alwaysSelectAsActiveMesh = true;
        railClamp.parent = rifleParent;
        railClamp.position.set(-1.70, 8.9, 65.5);

        flashAnchor.parent = rifleParent;
        flashAnchor.position.set(-2.90, 8.9, 76.5);
      } else {
        flashMesh.root.position.set(2.85, 7.2, 54.0);
        railClamp = MeshBuilder.CreateBox(
          'fpAkFlashClamp',
          { width: 2.3, height: 1.5, depth: 3.4 },
          scene
        );
        railClamp.material = flashMesh.bodyMat;
        railClamp.isPickable = false;
        railClamp.alwaysSelectAsActiveMesh = true;
        railClamp.parent = rifleParent;
        railClamp.position.set(1.6, 7.3, 54.0);

        flashAnchor.parent = rifleParent;
        flashAnchor.position.set(2.85, 7.2, 76.6);
      }
    } else {
      flashMesh.root.position.set(-0.025, 0.10, 0.48);
      flashAnchor.parent = root;
      flashAnchor.position.set(-0.025, 0.10, 0.66);
    }
  } else {
    const glockParent = weaponRigNodes.pistolRootNode ?? root;
    flashMesh.root.parent = glockParent;
    if (weaponRigNodes.pistolRootNode) {
      flashMesh.root.position.set(0, 2.75, 19.0);
      railClamp = MeshBuilder.CreateBox(
        'fpGlockFlashClamp',
        { width: 1.9, height: 1.4, depth: 4.6 },
        scene
      );
      railClamp.material = flashMesh.bodyMat;
      railClamp.isPickable = false;
      railClamp.alwaysSelectAsActiveMesh = true;
      railClamp.parent = glockParent;
      railClamp.position.set(0, 3.55, 17.5);

      flashAnchor.parent = glockParent;
      flashAnchor.position.set(0, 2.75, 19.0 + 8.2 * flashUnitScale);
    } else {
      flashMesh.root.position.set(0, 0.112, 0.34);
      flashAnchor.parent = root;
      flashAnchor.position.set(0, 0.112, 0.34 + 0.062);
    }
  }

  const flashChain: BabylonNode[] = [];
  for (let cur: BabylonNode | null = flashAnchor; cur && cur !== root; cur = cur.parent) {
    flashChain.push(cur);
  }
  flashChain.push(root);
  flashChain.reverse();

  const laserChain: BabylonNode[] = [];
  for (let cur: BabylonNode | null = laserAnchor; cur && cur !== root; cur = cur.parent) {
    laserChain.push(cur);
  }
  laserChain.push(root);
  laserChain.reverse();

  // AK-47 / M24 shared arm rig has ~115deg axial Z-twist at L_elbow_02 causing candy-wrapper sleeve collapse;
  // transfer axial twist around upper-arm bone axis onto L_arm_01 so elbow bends cleanly while keeping hand grip exact.
  const lArmNode = leftArmRig.arm;
  const lElbowNode = leftArmRig.elbow;
  const lWristNode = leftArmRig.wrist;
  const canUntwistAkElbow =
    isRifle &&
    lArmNode !== null &&
    lElbowNode !== null &&
    lElbowNode.parent === lArmNode;
  const elbowBoneAxis =
    canUntwistAkElbow && lElbowNode.position.lengthSquared() > 1e-6
      ? lElbowNode.position.clone().normalize()
      : new Vector3(0, 0, -1);
  const twistQ = new Quaternion();
  const twistInvQ = new Quaternion();
  const nextArmQ = new Quaternion();
  const nextElbowQ = new Quaternion();

  const untwistLeftElbow = () => {
    if (!canUntwistAkElbow || !lArmNode || !lElbowNode) return;
    const q1 = lArmNode.rotationQuaternion;
    const q2 = lElbowNode.rotationQuaternion;
    if (!q1 || !q2) return;

    const sign = q2.w < 0 ? -1 : 1;
    const qx = q2.x * sign;
    const qy = q2.y * sign;
    const qz = q2.z * sign;
    const qw = q2.w * sign;
    const proj = qx * elbowBoneAxis.x + qy * elbowBoneAxis.y + qz * elbowBoneAxis.z;
    twistQ.set(
      elbowBoneAxis.x * proj,
      elbowBoneAxis.y * proj,
      elbowBoneAxis.z * proj,
      qw
    );
    const lenSq = twistQ.lengthSquared();
    if (lenSq <= 1e-8) return;
    twistQ.scaleInPlace(1 / Math.sqrt(lenSq));
    if (Math.abs(twistQ.w) > 0.99995) return;

    twistInvQ.set(-twistQ.x, -twistQ.y, -twistQ.z, twistQ.w);
    q1.multiplyToRef(twistQ, nextArmQ);
    nextArmQ.normalize();
    twistInvQ.multiplyToRef(q2, nextElbowQ);
    nextElbowQ.normalize();

    q1.copyFrom(nextArmQ);
    q2.copyFrom(nextElbowQ);
    lArmNode.markAsDirty();
    lElbowNode.markAsDirty();
  };

  // Glock tactical module is rail-mounted under the barrel, so keep the left hand in its natural two-handed grip
  const canPoseGlockLeftHand = false;
  const glockUpperLen = 31.832;
  const glockLowerLen = 32.108;
  const glockArmUpRef = new Vector3(-0.75, 0.35, 0.10).normalize();
  const glockPolePos = new Vector3(28.5, -14.0, -14.0);
  const glockTargetWrist = new Vector3();
  const glockToTarget = new Vector3();
  const glockDir = new Vector3();
  const glockToPole = new Vector3();
  const glockPerp = new Vector3();
  const glockBendDir = new Vector3();
  const glockElbowPos = new Vector3();
  const glockUDir = new Vector3();
  const glockFDir = new Vector3();
  const glockNegUDir = new Vector3();
  const glockNegFDir = new Vector3();
  const glockIkArmQ = new Quaternion();
  const glockInvArmQ = new Quaternion();
  const glockIkElbowWorldQ = new Quaternion();
  const glockIkElbowLocalQ = new Quaternion();
  const glockInvElbowWorldQ = new Quaternion();
  const glockIkWristLocalQ = new Quaternion();
  // Exact verified basis R = B * A^T keeping gripAxis -> (0,0,+1) and upright hand anatomy
  const glockWristRotMat = Matrix.FromValues(
    -0.05915, 0.47136, -0.87996, 0,
    0.56442, 0.74286, 0.35998, 0,
    0.82337, -0.47537, -0.30998, 0,
    0, 0, 0, 1
  );
  const glockIkWristWorldQ = Quaternion.FromRotationMatrix(glockWristRotMat);
  const glockFingerCurlY = Quaternion.RotationAxis(Vector3.Up(), -0.34);
  const glockThumbCurl = Quaternion.RotationAxis(new Vector3(0.2, 0.9, 0.2).normalize(), -0.26);
  const glockFingerTargetQ = new Quaternion();

  let currentAimBlend = 0;
  let currentLeanAmount = 0;
  let currentProneBlend = 0;
  let currentCrawlBlend = 0;
  let currentCrawlPhase = 0;
  let currentCrawlDirFwd = 0;
  let currentCrawlDirStrafe = 0;
  let currentFloorWorldY: number | null = null;
  let flashPoseBlend = 0;
  let flashBreathPhase = 0;
  let currentDeviceMode: TacticalDeviceMode = 'flashlight';
  let pendingDeviceMode: TacticalDeviceMode = 'flashlight';
  let deviceSwapTimer = 0;
  const DEVICE_SWAP_DURATION = 0.42;
  let currentClip: FpAnimClip = 'draw';

  // Procedural cadence-adaptive Glock blowback cycle (slide, barrel hood lid, slide catch, trigger, and crisp frame kick)
  let glockLocalClock = 0;
  let glockLastFireClock = -999;
  let glockBlowbackActive = false;
  let glockBlowbackElapsed = 0;
  let glockBlowbackDuration = 0.090;
  let glockBlowbackStartOpen = 0;
  let glockSlideOpen01 = 0;
  let glockTriggerPull01 = 0;
  let glockPistolKick01 = 0;
  let glockKickSideSign = 1;
  let glockBlowbackSlamPending = false;
  let glockSlamTriggered = false;
  const glockTriggerRestQ = new Quaternion(0, 0, 0, 1);
  const glockTriggerPulledQ = new Quaternion(0.1548, 0, 0, 0.9879);
  const glockPoint2PulledQ = new Quaternion(0.0049, 0.4097, -0.0997, 0.9067);
  const _glockKickRotQ = new Quaternion();

  const evalGlockSlideOpen = (p01: number, startOpen: number): number => {
    if (p01 <= 0) return Math.max(0, Math.min(1, startOpen));
    if (p01 >= 0.96) return 0;
    const rearPeakP = 0.24;
    const dwellEndP = 0.31;
    if (p01 < rearPeakP) {
      const u = p01 / rearPeakP;
      const easeOut = 1 - Math.pow(1 - u, 2.2);
      return startOpen + (1 - startOpen) * easeOut;
    }
    if (p01 < dwellEndP) {
      return 1;
    }
    const u = (p01 - dwellEndP) / (0.96 - dwellEndP);
    return Math.max(0, 1 - Math.pow(u, 1.35));
  };

  const resetGlockBlowback = () => {
    glockBlowbackActive = false;
    glockBlowbackElapsed = 0;
    glockBlowbackStartOpen = 0;
    glockSlideOpen01 = 0;
    glockTriggerPull01 = 0;
    glockPistolKick01 = 0;
    glockBlowbackSlamPending = false;
    glockSlamTriggered = false;
  };

  const triggerGlockBlowback = () => {
    const rawInterval = glockLastFireClock >= 0 ? glockLocalClock - glockLastFireClock : 1.0;
    glockLastFireClock = glockLocalClock;
    const adaptedDur =
      rawInterval > 0.004 && rawInterval < 0.22
        ? Math.max(0.046, Math.min(0.090, rawInterval * 0.84))
        : 0.090;
    glockBlowbackDuration = adaptedDur;
    glockBlowbackStartOpen = glockSlideOpen01;
    // Start slightly into ignition impulse so the shot frame immediately shows violent rearward slide travel
    glockBlowbackElapsed = Math.min(adaptedDur * 0.13, 0.011);
    glockBlowbackActive = true;
    glockBlowbackSlamPending = true;
    glockTriggerPull01 = 1;
    glockPistolKick01 = 1;
    glockKickSideSign = -glockKickSideSign;
    glockSlideOpen01 = evalGlockSlideOpen(
      glockBlowbackElapsed / Math.max(0.03, glockBlowbackDuration),
      glockBlowbackStartOpen
    );
  };

  const applyGlockBlowbackPose = () => {
    if (weaponId !== 'glock' || (currentClip === 'reload' && customReloadControlled)) return;
    const open = glockSlideOpen01;
    if (weaponRigNodes.slideNode) {
      weaponRigNodes.slideNode.position.z = 7.91 + (2.046 - 7.91) * open;
      weaponRigNodes.slideNode.markAsDirty();
    }
    if (weaponRigNodes.slideCatchNode) {
      weaponRigNodes.slideCatchNode.position.y = 5.28 + (5.435 - 5.28) * Math.min(1, open * 1.1);
      weaponRigNodes.slideCatchNode.markAsDirty();
    }
    if (weaponRigNodes.lidNode) {
      weaponRigNodes.lidNode.position.y = 7.7862 + (7.5172 - 7.7862) * Math.min(1, open * 1.4);
      weaponRigNodes.lidNode.markAsDirty();
    }
    if (weaponRigNodes.triggerNode) {
      if (!weaponRigNodes.triggerNode.rotationQuaternion) {
        weaponRigNodes.triggerNode.rotationQuaternion = glockTriggerRestQ.clone();
      }
      Quaternion.SlerpToRef(
        glockTriggerRestQ,
        glockTriggerPulledQ,
        glockTriggerPull01,
        weaponRigNodes.triggerNode.rotationQuaternion
      );
      weaponRigNodes.triggerNode.markAsDirty();
    }
    if (glockTriggerPull01 > 0.001 && rightArmRig.point2?.rotationQuaternion) {
      Quaternion.SlerpToRef(
        rightArmRig.point2.rotationQuaternion,
        glockPoint2PulledQ,
        glockTriggerPull01 * 0.85,
        rightArmRig.point2.rotationQuaternion
      );
      rightArmRig.point2.markAsDirty();
    }
    if (glockPistolKick01 > 0.001 && pistolRootNode) {
      const k = glockPistolKick01 * (1 - currentAimBlend * 0.52);
      pistolRootNode.position.z -= 0.36 * k;
      pistolRootNode.position.y += 0.11 * k;
      if (pistolRootNode.rotationQuaternion) {
        Quaternion.RotationYawPitchRollToRef(0, -0.024 * k, 0.008 * glockKickSideSign * k, _glockKickRotQ);
        pistolRootNode.rotationQuaternion.multiplyInPlace(_glockKickRotQ);
        pistolRootNode.rotationQuaternion.normalize();
      }
      pistolRootNode.markAsDirty();
    }
  };

  const applyGlockLeftHandFlashlight = () => {
    if (!canPoseGlockLeftHand || !lArmNode || !lElbowNode || !lWristNode) return;
    const b = flashPoseBlend;
    if (b <= 0.001) return;

    const qArm = lArmNode.rotationQuaternion;
    const qElbow = lElbowNode.rotationQuaternion;
    const qWrist = lWristNode.rotationQuaternion;
    if (!qArm || !qElbow || !qWrist) return;

    const swapP = deviceSwapTimer > 0 ? 1 - deviceSwapTimer / DEVICE_SWAP_DURATION : 0;
    const swapBell = deviceSwapTimer > 0 ? Math.sin(swapP * Math.PI) : 0;
    const swayX = Math.sin(flashBreathPhase * 0.9) * 0.14 + swapBell * 1.8;
    const swayY = Math.cos(flashBreathPhase * 1.15) * 0.16 - swapBell * 3.4;
    const swapZ = -swapBell * 1.9;
    glockTargetWrist.set(
      13.2 + (11.6 - 13.2) * currentAimBlend + swayX,
      4.2 + (3.6 - 4.2) * currentAimBlend + swayY,
      11.8 + (12.6 - 11.8) * currentAimBlend + swapZ
    );

    glockTargetWrist.subtractToRef(lArmNode.position, glockToTarget);
    const rawD = glockToTarget.length();
    if (rawD < 1e-4) return;
    const minD = Math.abs(glockUpperLen - glockLowerLen) + 0.4;
    const maxD = (glockUpperLen + glockLowerLen) * 0.992;
    const d = Math.max(minD, Math.min(maxD, rawD));
    glockToTarget.scaleToRef(1 / rawD, glockDir);

    glockPolePos.subtractToRef(lArmNode.position, glockToPole);
    const proj = Vector3.Dot(glockToPole, glockDir);
    glockPerp.copyFrom(glockToPole).addInPlaceFromFloats(
      -glockDir.x * proj,
      -glockDir.y * proj,
      -glockDir.z * proj
    );
    if (glockPerp.lengthSquared() > 1e-5) {
      glockBendDir.copyFrom(glockPerp).normalize();
    } else {
      glockBendDir.set(0.55, -0.82, -0.15).normalize();
    }

    const cosA = Math.max(
      -1,
      Math.min(1, (glockUpperLen * glockUpperLen + d * d - glockLowerLen * glockLowerLen) / (2 * glockUpperLen * d))
    );
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    glockElbowPos.set(
      lArmNode.position.x + glockDir.x * (cosA * glockUpperLen) + glockBendDir.x * (sinA * glockUpperLen),
      lArmNode.position.y + glockDir.y * (cosA * glockUpperLen) + glockBendDir.y * (sinA * glockUpperLen),
      lArmNode.position.z + glockDir.z * (cosA * glockUpperLen) + glockBendDir.z * (sinA * glockUpperLen)
    );

    glockElbowPos.subtractToRef(lArmNode.position, glockUDir);
    glockUDir.normalize();
    glockTargetWrist.subtractToRef(glockElbowPos, glockFDir);
    glockFDir.normalize();

    glockUDir.scaleToRef(-1, glockNegUDir);
    glockFDir.scaleToRef(-1, glockNegFDir);

    Quaternion.FromLookDirectionLHToRef(glockNegUDir, glockArmUpRef, glockIkArmQ);
    Quaternion.FromLookDirectionLHToRef(glockNegFDir, glockArmUpRef, glockIkElbowWorldQ);

    glockIkArmQ.conjugateToRef(glockInvArmQ);
    glockInvArmQ.multiplyToRef(glockIkElbowWorldQ, glockIkElbowLocalQ);

    glockIkElbowWorldQ.conjugateToRef(glockInvElbowWorldQ);
    glockInvElbowWorldQ.multiplyToRef(glockIkWristWorldQ, glockIkWristLocalQ);

    if (b >= 0.998) {
      qArm.copyFrom(glockIkArmQ);
      qElbow.copyFrom(glockIkElbowLocalQ);
      qWrist.copyFrom(glockIkWristLocalQ);
    } else {
      Quaternion.SlerpToRef(qArm, glockIkArmQ, b, qArm);
      Quaternion.SlerpToRef(qElbow, glockIkElbowLocalQ, b, qElbow);
      Quaternion.SlerpToRef(qWrist, glockIkWristLocalQ, b, qWrist);
    }

    const curlNodes = [leftArmRig.point2, leftArmRig.point3, leftArmRig.mid2, leftArmRig.mid3];
    for (let k = 0; k < curlNodes.length; k++) {
      const fn = curlNodes[k];
      if (fn && fn.rotationQuaternion) {
        fn.rotationQuaternion.multiplyToRef(glockFingerCurlY, glockFingerTargetQ);
        Quaternion.SlerpToRef(fn.rotationQuaternion, glockFingerTargetQ, b, fn.rotationQuaternion);
        fn.markAsDirty();
      }
    }
    if (leftArmRig.thumb1 && leftArmRig.thumb1.rotationQuaternion) {
      leftArmRig.thumb1.rotationQuaternion.multiplyToRef(glockThumbCurl, glockFingerTargetQ);
      Quaternion.SlerpToRef(
        leftArmRig.thumb1.rotationQuaternion,
        glockFingerTargetQ,
        b,
        leftArmRig.thumb1.rotationQuaternion
      );
      leftArmRig.thumb1.markAsDirty();
    }

    lArmNode.markAsDirty();
    lElbowNode.markAsDirty();
    lWristNode.markAsDirty();
  };

  const animGroup: AnimationGroup | null = inst.animationGroups[0] ?? null;
  const animFps = animGroup?.targetedAnimations[0]?.animation.framePerSecond || 60;
  let clipLoop = true;
  let clipElapsed = 0;
  let clipDuration = 0.8;
  let clipSpeed = 1.0;
  let idlePhase = 0;

  // Shoulder-pinned 2-bone IK setup so upper arms stay anchored behind camera while gun/hands cant freely
  const rArmNode = rightArmRig.arm;
  const rElbowNode = rightArmRig.elbow;
  const rWristNode = rightArmRig.wrist;
  const canPinLeftArm =
    lArmNode !== null &&
    lElbowNode !== null &&
    lWristNode !== null &&
    lElbowNode.parent === lArmNode &&
    lWristNode.parent === lElbowNode &&
    lArmNode.parent !== null;
  const canPinRightArm =
    rArmNode !== null &&
    rElbowNode !== null &&
    rWristNode !== null &&
    rElbowNode.parent === rArmNode &&
    rWristNode.parent === rElbowNode &&
    rArmNode.parent !== null;

  let lArmRestPos: Vector3 | null = null;
  let rArmRestPos: Vector3 | null = null;
  let lUpperLen = 0.27;
  let lLowerLen = 0.27;
  let rUpperLen = 0.27;
  let rLowerLen = 0.27;
  let lArmRefLocal = new Vector3(0, 1, 0);
  let lForeRefLocal = new Vector3(0, 1, 0);
  let lWristRefLocal = new Vector3(0, 1, 0);
  let rArmRefLocal = new Vector3(0, 1, 0);
  let rForeRefLocal = new Vector3(0, 1, 0);
  let rWristRefLocal = new Vector3(0, 1, 0);

  let lThumbRefLocal = new Vector3(-0.167, 0.663, -0.73).normalize();
  if (leftArmRig.thumb1 && leftArmRig.thumb1.position.lengthSquared() > 1e-5) {
    lThumbRefLocal = leftArmRig.thumb1.position.clone().normalize();
  }
  let rThumbRefLocal = new Vector3(0.167, 0.664, -0.729).normalize();
  if (rightArmRig.thumb1 && rightArmRig.thumb1.position.lengthSquared() > 1e-5) {
    rThumbRefLocal = rightArmRig.thumb1.position.clone().normalize();
  }
  const rBoltFingerJoints: Array<{ node: TransformNode; weight: number }> = [];
  if (rightArmRig.point1) rBoltFingerJoints.push({ node: rightArmRig.point1, weight: 0.7 });
  if (rightArmRig.point2) rBoltFingerJoints.push({ node: rightArmRig.point2, weight: 1.4 });
  if (rightArmRig.point3) rBoltFingerJoints.push({ node: rightArmRig.point3, weight: 1.1 });
  if (rightArmRig.mid1) rBoltFingerJoints.push({ node: rightArmRig.mid1, weight: 0.6 });
  if (rightArmRig.mid2) rBoltFingerJoints.push({ node: rightArmRig.mid2, weight: 1.3 });
  if (rightArmRig.mid3) rBoltFingerJoints.push({ node: rightArmRig.mid3, weight: 1.0 });
  const rBoltThumbJoints: Array<{ node: TransformNode; weight: number }> = [];
  if (rightArmRig.thumb1) rBoltThumbJoints.push({ node: rightArmRig.thumb1, weight: 0.75 });
  if (rightArmRig.thumb2) rBoltThumbJoints.push({ node: rightArmRig.thumb2, weight: 0.9 });
  if (rightArmRig.thumb3) rBoltThumbJoints.push({ node: rightArmRig.thumb3, weight: 0.7 });

  const lCamFingerJoints: Array<{
    node: TransformNode;
    weight: number;
    sgForendAngle: number;
    sgReloadAngle: number;
    restQ: Quaternion | null;
  }> = [];
  const pushCamFinger = (
    n: TransformNode | null,
    w: number,
    sgForendAngle: number,
    sgReloadAngle: number
  ) => {
    if (n) {
      lCamFingerJoints.push({
        node: n,
        weight: w,
        sgForendAngle,
        sgReloadAngle,
        restQ: null,
      });
    }
  };
  pushCamFinger(leftArmRig.point1, 0.55, -0.26, -0.22);
  pushCamFinger(leftArmRig.point2, 0.95, -0.26, -0.22);
  pushCamFinger(leftArmRig.point3, 0.85, -0.26, -0.22);
  pushCamFinger(leftArmRig.mid1, 0.6, -0.12, -0.10);
  pushCamFinger(leftArmRig.mid2, 1.0, -0.12, -0.10);
  pushCamFinger(leftArmRig.mid3, 0.9, -0.12, -0.10);
  pushCamFinger(leftArmRig.ring1, 0.65, -0.22, -0.22);
  pushCamFinger(leftArmRig.ring2, 1.0, -0.22, -0.22);
  pushCamFinger(leftArmRig.ring3, 0.85, -0.22, -0.22);
  pushCamFinger(leftArmRig.pink1, 0.65, -0.22, -0.22);
  pushCamFinger(leftArmRig.pink2, 0.95, -0.22, -0.22);
  pushCamFinger(leftArmRig.pink3, 0.8, -0.22, -0.22);
  const lCamThumbJoints: Array<{ node: TransformNode; weight: number; restQ: Quaternion | null }> = [];
  if (leftArmRig.thumb1) lCamThumbJoints.push({ node: leftArmRig.thumb1, weight: 0.75, restQ: null });
  if (leftArmRig.thumb2) lCamThumbJoints.push({ node: leftArmRig.thumb2, weight: 0.9, restQ: null });
  if (leftArmRig.thumb3) lCamThumbJoints.push({ node: leftArmRig.thumb3, weight: 0.7, restQ: null });

  const rArmFrame16Transforms: Array<{
    node: TransformNode;
    pos: Vector3;
    rot: Quaternion | null;
  }> = [];
  const glockIdleLockTransforms: Array<{
    node: TransformNode;
    pos: Vector3;
    rot: Quaternion | null;
  }> = [];
  let glockLArmPos358: Vector3 | null = null;
  let glockLArmRot358: Quaternion | null = null;
  let glockLArmSlidePos: Vector3 | null = null;
  let glockLArmSlideRot: Quaternion | null = null;
  const _glockSlidePosTmp = new Vector3();
  let akGunFrame16Pos: Vector3 | null = null;
  let akGunFrame16Rot: Quaternion | null = null;
  const akMagInWristMat = Matrix.Identity();
  let hasAkMagInWristMat = false;
  const _mcInvMat = new Matrix();
  const _mcTargetMagWM = new Matrix();
  const _mcLocalMagMat = new Matrix();
  const _mcLocalMagPos = new Vector3();
  const _mcLocalMagRot = new Quaternion();

  if (animGroup) {
    const setupFrame = isRifle ? 398 : 358;
    const setupRange = FP_CLIPS[weaponId].idle;
    animGroup.start(true, 1.0, setupRange.from, setupRange.to, false);
    animGroup.pause();
    animGroup.goToFrame(setupFrame);
    if (canUntwistAkElbow) untwistLeftElbow();
    root.computeWorldMatrix(true);
    for (let i = 0; i < lCamFingerJoints.length; i++) {
      const q = lCamFingerJoints[i].node.rotationQuaternion;
      if (q) lCamFingerJoints[i].restQ = q.clone();
    }
    for (let i = 0; i < lCamThumbJoints.length; i++) {
      const q = lCamThumbJoints[i].node.rotationQuaternion;
      if (q) lCamThumbJoints[i].restQ = q.clone();
    }

    if (canPinLeftArm && lArmNode && lElbowNode && lWristNode) {
      lArmNode.computeWorldMatrix(true);
      lElbowNode.computeWorldMatrix(true);
      lWristNode.computeWorldMatrix(true);
      lArmRestPos = lArmNode.position.clone();
      lUpperLen = lElbowNode.position.length() * fpScale;
      lLowerLen = lWristNode.position.length() * fpScale;
      lArmRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(lArmNode.getWorldMatrix())).normalize();
      lForeRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(lElbowNode.getWorldMatrix())).normalize();
      lWristRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(lWristNode.getWorldMatrix())).normalize();
    }
    if (canPinRightArm && rArmNode && rElbowNode && rWristNode) {
      rArmNode.computeWorldMatrix(true);
      rElbowNode.computeWorldMatrix(true);
      rWristNode.computeWorldMatrix(true);
      rArmRestPos = rArmNode.position.clone();
      rUpperLen = rElbowNode.position.length() * fpScale;
      rLowerLen = rWristNode.position.length() * fpScale;
      rArmRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(rArmNode.getWorldMatrix())).normalize();
      rForeRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(rElbowNode.getWorldMatrix())).normalize();
      rWristRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(rWristNode.getWorldMatrix())).normalize();
    }
    if (isRifle) {
      const reloadRange = FP_CLIPS[weaponId].reload;
      animGroup.stop();
      animGroup.start(false, 1.0, reloadRange.from, reloadRange.to, false);
      animGroup.pause();
      animGroup.goToFrame(16);
      if (weaponRigNodes.akGunNode) {
        akGunFrame16Pos = weaponRigNodes.akGunNode.position.clone();
        akGunFrame16Rot = weaponRigNodes.akGunNode.rotationQuaternion
          ? weaponRigNodes.akGunNode.rotationQuaternion.clone()
          : new Quaternion(0, 0, 0, 1);
      }
      const rLockNodes: Array<TransformNode | null> = [
        rightArmRig.arm,
        rightArmRig.elbow,
        rightArmRig.wrist,
        rightArmRig.thumb1,
        rightArmRig.thumb2,
        rightArmRig.thumb3,
        rightArmRig.point1,
        rightArmRig.point2,
        rightArmRig.point3,
        rightArmRig.mid1,
        rightArmRig.mid2,
        rightArmRig.mid3,
      ];
      for (let i = 0; i < rLockNodes.length; i++) {
        const rn = rLockNodes[i];
        if (!rn) continue;
        rArmFrame16Transforms.push({
          node: rn,
          pos: rn.position.clone(),
          rot: rn.rotationQuaternion ? rn.rotationQuaternion.clone() : null,
        });
      }

      animGroup.goToFrame(54);
      if (canUntwistAkElbow) untwistLeftElbow();
      root.computeWorldMatrix(true);
      const magRef = isSniper ? weaponRigNodes.akRefMagNode : weaponRigNodes.magNode;
      if (lWristNode && magRef) {
        lWristNode.computeWorldMatrix(true);
        magRef.computeWorldMatrix(true);
        lWristNode.getWorldMatrix().invertToRef(_mcInvMat);
        magRef.getWorldMatrix().multiplyToRef(_mcInvMat, akMagInWristMat);
        hasAkMagInWristMat = true;
      }
    } else if (weaponId === 'glock' && lWristNode && weaponRigNodes.magNode) {
      const idleRange = FP_CLIPS[weaponId].idle;
      animGroup.stop();
      animGroup.start(false, 1.0, idleRange.from, idleRange.to, false);
      animGroup.pause();
      animGroup.goToFrame(358);
      const gLockNodes: Array<TransformNode | null> = [
        pistolRootNode,
        rightArmRig.arm,
        rightArmRig.elbow,
        rightArmRig.wrist,
        rightArmRig.thumb1,
        rightArmRig.thumb2,
        rightArmRig.thumb3,
        rightArmRig.point1,
        rightArmRig.point2,
        rightArmRig.point3,
        rightArmRig.mid1,
        rightArmRig.mid2,
        rightArmRig.mid3,
      ];
      for (let i = 0; i < gLockNodes.length; i++) {
        const gn = gLockNodes[i];
        if (!gn) continue;
        glockIdleLockTransforms.push({
          node: gn,
          pos: gn.position.clone(),
          rot: gn.rotationQuaternion ? gn.rotationQuaternion.clone() : null,
        });
      }
      if (lArmNode) {
        glockLArmPos358 = lArmNode.position.clone();
        glockLArmRot358 = lArmNode.rotationQuaternion ? lArmNode.rotationQuaternion.clone() : null;
      }
      const bpMat358 = pistolRootNode
        ? Matrix.Compose(
            pistolRootNode.scaling,
            pistolRootNode.rotationQuaternion ?? Quaternion.Identity(),
            pistolRootNode.position
          )
        : null;

      const reloadRange = FP_CLIPS[weaponId].reload;
      animGroup.stop();
      animGroup.start(false, 1.0, reloadRange.from, reloadRange.to, false);
      animGroup.pause();
      animGroup.goToFrame(110);
      if (pistolRootNode && lArmNode && bpMat358) {
        const bpMat110 = Matrix.Compose(
          pistolRootNode.scaling,
          pistolRootNode.rotationQuaternion ?? Quaternion.Identity(),
          pistolRootNode.position
        );
        const lArmMat110 = Matrix.Compose(
          lArmNode.scaling,
          lArmNode.rotationQuaternion ?? Quaternion.Identity(),
          lArmNode.position
        );
        const bp110Inv = bpMat110.clone().invert();
        const targetLMat = lArmMat110.multiply(bp110Inv).multiply(bpMat358);
        const tmpS = new Vector3();
        const tmpQ = new Quaternion();
        const tmpP = new Vector3();
        targetLMat.decompose(tmpS, tmpQ, tmpP);
        glockLArmSlidePos = tmpP;
        glockLArmSlideRot = tmpQ;
      }

      animGroup.goToFrame(63.5);
      root.computeWorldMatrix(true);
      lWristNode.computeWorldMatrix(true);
      weaponRigNodes.magNode.computeWorldMatrix(true);
      lWristNode.getWorldMatrix().invertToRef(_mcInvMat);
      weaponRigNodes.magNode.getWorldMatrix().multiplyToRef(_mcInvMat, akMagInWristMat);
      hasAkMagInWristMat = true;
    }
    animGroup.stop();
  }

  const lShoulderCam = isRifle ? new Vector3(-0.17, -0.24, -0.06) : new Vector3(-0.17, -0.16, -0.22);
  const lShoulderShotgunCam = new Vector3(-0.168, -0.232, -0.072);
  const lShoulderAkReloadCam = new Vector3(-0.18, -0.20, -0.14);
  const rShoulderCam = isRifle ? new Vector3(0.08, -0.18, -0.22) : new Vector3(0.07, -0.15, -0.23);
  const lPoleCam = new Vector3(-0.46, -0.62, -0.06);
  const lPoleShotgunCam = new Vector3(-0.42, -0.58, -0.04);
  const lPoleAkReloadCam = new Vector3(-0.38, -0.48, -0.08);
  const rPoleCam = new Vector3(0.36, -0.34, 0.04);
  const rPoleBoltCam = new Vector3(0.43, -0.23, -0.04);
  let akReloadBlend = 0;
  let cameraAdjustProgress: number | null = null;
  let magInspectWeight = 0;
  let magInspectRigidWeight = 0;
  let magInspectBreath = 0;
  let sniperBoltHandWeight = 0;
  let sniperBoltLiftAmt = 0;
  let sniperBoltPullAmt = 0;
  let sniperMagPalmWeight = 0;
  let sniperMagSlapOffset = 0;
  let shotgunPumpPull01 = 0;
  let shotgunReloadShellWeight = 0;
  let shotgunReloadPortReach = 0;
  let shotgunReloadChestReach = 0;
  let shotgunReloadShellFlip01 = 0;
  let shotgunReloadMissX = 0;
  let shotgunReloadMissY = 0;
  let shotgunReloadMissZ = 0;

  const _fpShWorld = new Vector3();
  const _fpPoleWorld = new Vector3();
  const _fpTgtWristPos = new Vector3();
  const _fpTgtWristWM = new Matrix();
  const _fpTgtWristUp = new Vector3();
  const _fpInvMat = new Matrix();
  const _fpToW0 = new Vector3();
  const _fpClampedSh = new Vector3();
  const _fpToW = new Vector3();
  const _fpDir = new Vector3();
  const _fpPoleVec = new Vector3();
  const _fpScaled = new Vector3();
  const _fpPerp = new Vector3();
  const _fpAnimElbowPos = new Vector3();
  const _fpAnimElbowVec = new Vector3();
  const _fpAnimPerp = new Vector3();
  const _fpElbowPos = new Vector3();
  const _fpUDir = new Vector3();
  const _fpFDir = new Vector3();
  const _fpArmTwist = new Vector3();
  const _fpForeTwist = new Vector3();
  const _fpBaseTwist = new Vector3();
  const _fpBlendBase = new Vector3();
  const _fpBlendTgt = new Vector3();
  const _fpBlendOrtho = new Vector3();
  const _fpReloadSh = new Vector3();
  const _fpReloadPole = new Vector3();
  const _fpLeanLSh = new Vector3();
  const _fpLeanLPole = new Vector3();
  const _fpLeanRSh = new Vector3();
  const _fpLeanRPole = new Vector3();
  const _fpProneLSh = new Vector3();
  const _fpProneLPole = new Vector3();
  const _fpProneRSh = new Vector3();
  const _fpProneRPole = new Vector3();
  const _fpUpPerp = new Vector3();
  const _fpFloorDirTmp = new Vector3();
  const _fpCamAdjSh = new Vector3();
  const _fpCamAdjPole = new Vector3();
  const _fpCamAdjWristLocal = new Vector3();
  const _fpCamAdjWristWorld = new Vector3();
  const _fpCamAdjHandFwdCam = new Vector3();
  const _fpCamAdjThumbUpCam = new Vector3();
  const _fpCamAdjHandFwdW = new Vector3();
  const _fpCamAdjThumbUpW = new Vector3();
  const _fpCamAdjAnimWristQ = new Quaternion();
  const _fpCamAdjTargetWristQ = new Quaternion();
  const _fpCamAdjFingerCurlQ = new Quaternion();
  const _fpCamAdjThumbCurlQ = new Quaternion();
  const _fpCamAdjTargetFingerQ = new Quaternion();
  const _fpBoltPole = new Vector3();
  const _fpBoltGunR = new Vector3();
  const _fpBoltGunU = new Vector3();
  const _fpBoltGunF = new Vector3();
  const _fpBoltWristTgt = new Vector3();
  const _fpBoltHandFwdW = new Vector3();
  const _fpBoltThumbUpW = new Vector3();
  const _fpBoltTargetWristQ = new Quaternion();
  const _fpMagWristTgt = new Vector3();
  const _fpMagFwdW = new Vector3();
  const _fpMagThumbUpW = new Vector3();
  const _fpMagTargetWristQ = new Quaternion();
  const _fpLocalMat = new Matrix();
  const _fpChestWristCam = new Vector3();
  const _fpChestWristWorld = new Vector3();
  const _fpChestFwdCam = new Vector3();
  const _fpChestThCam = new Vector3();
  const _fpChestFwdW = new Vector3();
  const _fpChestThW = new Vector3();

  const applyLeanShoulderOffset = (
    baseCam: Vector3,
    lean: number,
    aim: number,
    out: Vector3,
    prone = 0
  ) => {
    if (Math.abs(lean) < 1e-4) {
      out.copyFrom(baseCam);
      return;
    }
    const absLean = Math.abs(lean);
    const pivX = 0;
    const pivY = -0.20 + 0.05 * prone;
    const rz = -lean * ((0.48 + 0.20 * prone) - 0.12 * aim);
    const cosR = Math.cos(rz);
    const sinR = Math.sin(rz);
    const dx = baseCam.x - pivX;
    const dy = baseCam.y - pivY;
    // Head peeks further out than the torso/shoulders, while prone shoulders lift cleanly clear of the floor
    const shiftX = -lean * ((0.068 + 0.032 * prone) - 0.028 * aim);
    const shiftY = -absLean * ((0.024 * (1 - 0.85 * prone)) - 0.008 * aim) + absLean * (0.032 * prone);
    const shiftZ = -absLean * (0.018 + 0.014 * prone);
    out.set(
      pivX + (dx * cosR - dy * sinR) + shiftX,
      pivY + (dx * sinR + dy * cosR) + shiftY,
      baseCam.z + shiftZ
    );
  };

  const blendTwistPerp = (
    baseVec: Vector3,
    targetVec: Vector3,
    axisDir: Vector3,
    weight: number,
    out: Vector3
  ) => {
    axisDir.scaleToRef(Vector3.Dot(baseVec, axisDir), _fpScaled);
    baseVec.subtractToRef(_fpScaled, _fpBlendBase);
    axisDir.scaleToRef(Vector3.Dot(targetVec, axisDir), _fpScaled);
    targetVec.subtractToRef(_fpScaled, _fpBlendTgt);
    const hasBase = _fpBlendBase.lengthSquared() > 1e-6;
    const hasTgt = _fpBlendTgt.lengthSquared() > 1e-6;
    if (!hasBase && !hasTgt) {
      out.copyFrom(baseVec);
      return;
    }
    if (!hasBase) {
      _fpBlendTgt.normalize();
      out.copyFrom(_fpBlendTgt);
      return;
    }
    if (!hasTgt) {
      _fpBlendBase.normalize();
      out.copyFrom(_fpBlendBase);
      return;
    }
    _fpBlendBase.normalize();
    _fpBlendTgt.normalize();
    Vector3.CrossToRef(axisDir, _fpBlendBase, _fpBlendOrtho);
    const cosAng = Math.max(-1, Math.min(1, Vector3.Dot(_fpBlendTgt, _fpBlendBase)));
    const sinAng = Vector3.Dot(_fpBlendTgt, _fpBlendOrtho);
    const ang = Math.atan2(sinAng, cosAng) * weight;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    out.set(
      _fpBlendBase.x * ca + _fpBlendOrtho.x * sa,
      _fpBlendBase.y * ca + _fpBlendOrtho.y * sa,
      _fpBlendBase.z * ca + _fpBlendOrtho.z * sa
    );
    if (out.lengthSquared() > 1e-6) out.normalize();
  };

  const restoreShoulderRestPos = () => {
    if (lArmNode && lArmRestPos) {
      lArmNode.position.copyFrom(lArmRestPos);
    }
    if (rArmNode && rArmRestPos) {
      rArmNode.position.copyFrom(rArmRestPos);
    }
  };

  const solvePinnedArmChain = (
    arm: TransformNode,
    elbow: TransformNode,
    wrist: TransformNode,
    shoulderCam: Vector3,
    poleCam: Vector3,
    camWM: Matrix,
    uLen: number,
    lLen: number,
    armRef: Vector3,
    foreRef: Vector3,
    wristRef: Vector3,
    maxReachFrac = 0.985,
    animElbowWeight = 0.25,
    camAdjustWeight = 0,
    camAdjustPhase = 0
  ) => {
    if (!arm.parent) return;
    elbow.computeWorldMatrix(true);
    _fpAnimElbowPos.copyFrom(elbow.absolutePosition);
    wrist.computeWorldMatrix(true);
    _fpTgtWristPos.copyFrom(wrist.absolutePosition);
    _fpTgtWristWM.copyFrom(wrist.getWorldMatrix());

    const isBoltGripRight =
      wrist === rWristNode &&
      isSniper &&
      sniperBoltHandWeight > 0.001 &&
      boltKnobAnchor !== null &&
      weaponRigNodes.boltRearNode !== null &&
      weaponRigNodes.boltNode !== null;
    const isMagPalmLeft =
      wrist === lWristNode &&
      isSniper &&
      sniperMagPalmWeight > 0.001 &&
      sniperMagBottomAnchor !== null &&
      camAdjustWeight <= 0.001;
    const isMagInspectLeft =
      wrist === lWristNode &&
      magInspectWeight > 0.001 &&
      camAdjustWeight <= 0.001;
    const isShotgunForendLeft =
      wrist === lWristNode &&
      isShotgun &&
      shotgunFrame !== null &&
      !isMagInspectLeft &&
      camAdjustWeight <= 0.001;

    if (camAdjustWeight > 0.001) {
      const beat1 =
        camAdjustPhase >= 0.22 && camAdjustPhase <= 0.48
          ? Math.sin(((camAdjustPhase - 0.22) / 0.26) * Math.PI)
          : 0;
      const beat2 =
        camAdjustPhase >= 0.48 && camAdjustPhase <= 0.76
          ? Math.sin(((camAdjustPhase - 0.48) / 0.28) * Math.PI)
          : 0;
      const pinchAmt = Math.max(beat1, beat2);

      // Place left wrist below-left of the bodycam lens so forearm, knuckles, thumb & fingers visibly reach onto the lens bezel
      _fpCamAdjWristLocal.set(
        -0.088 + 0.015 * beat1 + 0.012 * beat2,
        -0.074 + 0.017 * beat1 + 0.015 * beat2,
        0.118 - 0.014 * beat1 - 0.011 * beat2
      );
      Vector3.TransformCoordinatesToRef(_fpCamAdjWristLocal, camWM, _fpCamAdjWristWorld);
      Vector3.LerpToRef(_fpTgtWristPos, _fpCamAdjWristWorld, camAdjustWeight, _fpTgtWristPos);

      // Fingers reach UP (+Y), INWARD (+X) and BACK (-Z) onto the upper-left lens rim while thumb braces the lower-left side
      _fpCamAdjHandFwdCam.set(0.38 + 0.06 * beat2, 0.62 + 0.08 * beat1, -0.68).normalize();
      _fpCamAdjThumbUpCam.set(-0.74 + 0.1 * beat1, -0.16 + 0.14 * beat2, -0.65).normalize();
      Vector3.TransformNormalToRef(_fpCamAdjHandFwdCam, camWM, _fpCamAdjHandFwdW);
      if (_fpCamAdjHandFwdW.lengthSquared() > 1e-6) _fpCamAdjHandFwdW.normalize();
      Vector3.TransformNormalToRef(_fpCamAdjThumbUpCam, camWM, _fpCamAdjThumbUpW);
      if (_fpCamAdjThumbUpW.lengthSquared() > 1e-6) _fpCamAdjThumbUpW.normalize();

      Vector3.TransformNormalToRef(wristRef, _fpTgtWristWM, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      Vector3.LerpToRef(_fpTgtWristUp, _fpCamAdjThumbUpW, camAdjustWeight, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      else _fpTgtWristUp.copyFrom(_fpCamAdjThumbUpW);
      void pinchAmt;
    } else if (isMagInspectLeft) {
      const bX = Math.sin(magInspectBreath * 1.4) * 0.0022 * magInspectWeight;
      const bY = Math.cos(magInspectBreath * 1.9) * 0.0024 * magInspectWeight;
      const bZ = Math.sin(magInspectBreath * 1.1) * 0.0018 * magInspectWeight;
      if (isRifle) {
        _fpCamAdjWristLocal.set(-0.068 + bX, -0.228 + bY, 0.226 + bZ);
        _fpCamAdjHandFwdCam
          .set(
            -0.127 + Math.sin(magInspectBreath * 1.0) * 0.018,
            0.848 + Math.cos(magInspectBreath * 1.3) * 0.014,
            0.514
          )
          .normalize();
        _fpCamAdjThumbUpCam
          .set(0.714, 0.655 + Math.sin(magInspectBreath * 1.5) * 0.015, 0.246)
          .normalize();
      } else {
        _fpCamAdjWristLocal.set(-0.052 + bX, -0.215 + bY, 0.244 + bZ);
        _fpCamAdjHandFwdCam
          .set(
            -0.28 + Math.sin(magInspectBreath * 1.0) * 0.018,
            0.83 + Math.cos(magInspectBreath * 1.3) * 0.014,
            0.48
          )
          .normalize();
        _fpCamAdjThumbUpCam
          .set(0.70, 0.66 + Math.sin(magInspectBreath * 1.5) * 0.015, 0.27)
          .normalize();
      }
      Vector3.TransformCoordinatesToRef(_fpCamAdjWristLocal, camWM, _fpCamAdjWristWorld);
      Vector3.LerpToRef(_fpTgtWristPos, _fpCamAdjWristWorld, magInspectWeight, _fpTgtWristPos);

      Vector3.TransformNormalToRef(_fpCamAdjHandFwdCam, camWM, _fpCamAdjHandFwdW);
      if (_fpCamAdjHandFwdW.lengthSquared() > 1e-6) _fpCamAdjHandFwdW.normalize();
      Vector3.TransformNormalToRef(_fpCamAdjThumbUpCam, camWM, _fpCamAdjThumbUpW);
      if (_fpCamAdjThumbUpW.lengthSquared() > 1e-6) _fpCamAdjThumbUpW.normalize();

      Vector3.TransformNormalToRef(wristRef, _fpTgtWristWM, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      Vector3.LerpToRef(_fpTgtWristUp, _fpCamAdjThumbUpW, magInspectWeight, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      else _fpTgtWristUp.copyFrom(_fpCamAdjThumbUpW);
    } else if (isShotgunForendLeft && shotgunFrame) {
      shotgunFrame.computeWorldMatrix(true);
      const sgWM = shotgunFrame.getWorldMatrix();
      const shellW = Math.max(0, Math.min(1, shotgunReloadShellWeight));
      const portR = Math.max(0, Math.min(1, shotgunReloadPortReach));
      const chestR = Math.max(0, Math.min(1, shotgunReloadChestReach)) * shellW;
      // Forend spans Z=36..58, X=-2.3..+2.3, Y=6.49..11.32; cup palm flush underneath so thumb grips left cheek and shoulder stays anchored behind camera
      const forendX = -2.30 - 0.15 * shotgunPumpPull01;
      const forendY = 3.55;
      const forendZ = 36.2 - 7.4 * shotgunPumpPull01;
      const enterT = Math.min(1, portR / 0.55);
      const seatT = Math.max(0, Math.min(1, (portR - 0.50) / 0.50));
      const sEnter = enterT * enterT * (3 - 2 * enterT);
      const sSeat = seatT * seatT * (3 - 2 * seatT);
      const loadX = 0.05 + 0.35 * sEnter + 0.15 * sSeat + shotgunReloadMissX;
      const loadY = -5.75 + 4.95 * sEnter + 1.45 * sSeat + shotgunReloadMissY;
      const loadZ = 5.40 + 5.80 * sEnter + 4.90 * sSeat + shotgunReloadMissZ;
      _fpCamAdjWristLocal.set(
        forendX + (loadX - forendX) * shellW,
        forendY + (loadY - forendY) * shellW,
        forendZ + (loadZ - forendZ) * shellW
      );
      Vector3.TransformCoordinatesToRef(_fpCamAdjWristLocal, sgWM, _fpTgtWristPos);

      const fwdForendX = 0.32;
      const fwdForendY = -0.10;
      const fwdForendZ = 0.94;
      const fwdLoadX = -0.06 - 0.03 * sEnter;
      const fwdLoadY = 0.46 - 0.34 * sEnter - 0.05 * sSeat;
      const fwdLoadZ = 0.89 + 0.06 * sEnter + 0.03 * sSeat;
      _fpCamAdjHandFwdCam
        .set(
          fwdForendX + (fwdLoadX - fwdForendX) * shellW,
          fwdForendY + (fwdLoadY - fwdForendY) * shellW,
          fwdForendZ + (fwdLoadZ - fwdForendZ) * shellW
        )
        .normalize();

      const thForendX = -0.46;
      const thForendY = 0.64;
      const thForendZ = 0.61;
      const thLoadX = -0.34 + 0.14 * sEnter;
      const thLoadY = 0.80 + 0.08 * sEnter;
      const thLoadZ = -0.49 + 0.24 * sEnter;
      _fpCamAdjThumbUpCam
        .set(
          thForendX + (thLoadX - thForendX) * shellW,
          thForendY + (thLoadY - thForendY) * shellW,
          thForendZ + (thLoadZ - thForendZ) * shellW
        )
        .normalize();

      Vector3.TransformNormalToRef(_fpCamAdjHandFwdCam, sgWM, _fpCamAdjHandFwdW);
      if (_fpCamAdjHandFwdW.lengthSquared() > 1e-6) _fpCamAdjHandFwdW.normalize();
      Vector3.TransformNormalToRef(_fpCamAdjThumbUpCam, sgWM, _fpCamAdjThumbUpW);
      if (_fpCamAdjThumbUpW.lengthSquared() > 1e-6) _fpCamAdjThumbUpW.normalize();
      const wrUpX = -0.42 + (thLoadX - -0.42) * shellW;
      const wrUpY = 0.68 + (thLoadY - 0.68) * shellW;
      const wrUpZ = 0.60 + (thLoadZ - 0.60) * shellW;
      _fpTgtWristUp.set(wrUpX, wrUpY, wrUpZ).normalize();
      Vector3.TransformNormalToRef(_fpTgtWristUp, sgWM, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      else _fpTgtWristUp.copyFrom(_fpCamAdjThumbUpW);

      if (chestR > 1e-4) {
        _fpChestWristCam.set(-0.065, -0.305, 0.125);
        Vector3.TransformCoordinatesToRef(_fpChestWristCam, camWM, _fpChestWristWorld);
        Vector3.LerpToRef(_fpTgtWristPos, _fpChestWristWorld, chestR, _fpTgtWristPos);

        _fpChestFwdCam.set(0.35, -0.78, 0.52).normalize();
        _fpChestThCam.set(-0.70, 0.25, -0.66).normalize();
        Vector3.TransformNormalToRef(_fpChestFwdCam, camWM, _fpChestFwdW);
        Vector3.TransformNormalToRef(_fpChestThCam, camWM, _fpChestThW);

        Vector3.LerpToRef(_fpCamAdjHandFwdW, _fpChestFwdW, chestR, _fpCamAdjHandFwdW);
        if (_fpCamAdjHandFwdW.lengthSquared() > 1e-6) _fpCamAdjHandFwdW.normalize();
        Vector3.LerpToRef(_fpCamAdjThumbUpW, _fpChestThW, chestR, _fpCamAdjThumbUpW);
        if (_fpCamAdjThumbUpW.lengthSquared() > 1e-6) _fpCamAdjThumbUpW.normalize();
        Vector3.LerpToRef(_fpTgtWristUp, _fpChestThW, chestR, _fpTgtWristUp);
        if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      }
    } else if (isMagPalmLeft && sniperMagBottomAnchor) {
      root.computeWorldMatrix(true);
      sniperMagBottomAnchor.computeWorldMatrix(true);
      const rootWM = root.getWorldMatrix();
      Vector3.TransformNormalToRef(Vector3.Right(), rootWM, _fpBoltGunR);
      _fpBoltGunR.normalize();
      Vector3.TransformNormalToRef(Vector3.Up(), rootWM, _fpBoltGunU);
      _fpBoltGunU.normalize();
      Vector3.TransformNormalToRef(Vector3.Forward(), rootWM, _fpBoltGunF);
      _fpBoltGunF.normalize();

      _fpMagWristTgt.set(
        sniperMagBottomAnchor.absolutePosition.x +
          _fpBoltGunR.x * -0.06 +
          _fpBoltGunU.x * (-0.018 + sniperMagSlapOffset) +
          _fpBoltGunF.x * -0.048,
        sniperMagBottomAnchor.absolutePosition.y +
          _fpBoltGunR.y * -0.06 +
          _fpBoltGunU.y * (-0.018 + sniperMagSlapOffset) +
          _fpBoltGunF.y * -0.048,
        sniperMagBottomAnchor.absolutePosition.z +
          _fpBoltGunR.z * -0.06 +
          _fpBoltGunU.z * (-0.018 + sniperMagSlapOffset) +
          _fpBoltGunF.z * -0.048
      );
      Vector3.LerpToRef(_fpTgtWristPos, _fpMagWristTgt, sniperMagPalmWeight, _fpTgtWristPos);

      _fpMagFwdW
        .set(
          _fpBoltGunR.x * 0.65 + _fpBoltGunU.x * 0.18 + _fpBoltGunF.x * 0.74,
          _fpBoltGunR.y * 0.65 + _fpBoltGunU.y * 0.18 + _fpBoltGunF.y * 0.74,
          _fpBoltGunR.z * 0.65 + _fpBoltGunU.z * 0.18 + _fpBoltGunF.z * 0.74
        )
        .normalize();
      _fpMagThumbUpW
        .set(
          _fpBoltGunR.x * -0.75 + _fpBoltGunU.x * 0.15 + _fpBoltGunF.x * 0.65,
          _fpBoltGunR.y * -0.75 + _fpBoltGunU.y * 0.15 + _fpBoltGunF.y * 0.65,
          _fpBoltGunR.z * -0.75 + _fpBoltGunU.z * 0.15 + _fpBoltGunF.z * 0.65
        )
        .normalize();

      Vector3.TransformNormalToRef(wristRef, _fpTgtWristWM, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      Vector3.LerpToRef(_fpTgtWristUp, _fpMagThumbUpW, sniperMagPalmWeight, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      else _fpTgtWristUp.copyFrom(_fpMagThumbUpW);
    } else if (isBoltGripRight && boltKnobAnchor && weaponRigNodes.boltRearNode && weaponRigNodes.boltNode) {
      weaponRigNodes.boltRearNode.computeWorldMatrix(true);
      weaponRigNodes.boltNode.computeWorldMatrix(true);
      boltKnobAnchor.computeWorldMatrix(true);
      const rootWM = root.getWorldMatrix();
      Vector3.TransformNormalToRef(Vector3.Right(), rootWM, _fpBoltGunR);
      _fpBoltGunR.normalize();
      Vector3.TransformNormalToRef(Vector3.Up(), rootWM, _fpBoltGunU);
      _fpBoltGunU.normalize();
      Vector3.TransformNormalToRef(Vector3.Forward(), rootWM, _fpBoltGunF);
      _fpBoltGunF.normalize();

      _fpBoltWristTgt.set(
        boltKnobAnchor.absolutePosition.x +
          _fpBoltGunR.x * (0.044 - 0.004 * sniperBoltLiftAmt) +
          _fpBoltGunU.x * (-0.01 + 0.004 * sniperBoltLiftAmt) -
          _fpBoltGunF.x * (0.082 + 0.006 * sniperBoltPullAmt),
        boltKnobAnchor.absolutePosition.y +
          _fpBoltGunR.y * (0.044 - 0.004 * sniperBoltLiftAmt) +
          _fpBoltGunU.y * (-0.01 + 0.004 * sniperBoltLiftAmt) -
          _fpBoltGunF.y * (0.082 + 0.006 * sniperBoltPullAmt),
        boltKnobAnchor.absolutePosition.z +
          _fpBoltGunR.z * (0.044 - 0.004 * sniperBoltLiftAmt) +
          _fpBoltGunU.z * (-0.01 + 0.004 * sniperBoltLiftAmt) -
          _fpBoltGunF.z * (0.082 + 0.006 * sniperBoltPullAmt)
      );
      Vector3.LerpToRef(_fpTgtWristPos, _fpBoltWristTgt, sniperBoltHandWeight, _fpTgtWristPos);

      _fpBoltHandFwdW.set(
        _fpBoltGunR.x * (-0.36 - 0.06 * sniperBoltLiftAmt) +
          _fpBoltGunU.x * (0.05 + 0.08 * sniperBoltLiftAmt - 0.04 * sniperBoltPullAmt) +
          _fpBoltGunF.x * 0.93,
        _fpBoltGunR.y * (-0.36 - 0.06 * sniperBoltLiftAmt) +
          _fpBoltGunU.y * (0.05 + 0.08 * sniperBoltLiftAmt - 0.04 * sniperBoltPullAmt) +
          _fpBoltGunF.y * 0.93,
        _fpBoltGunR.z * (-0.36 - 0.06 * sniperBoltLiftAmt) +
          _fpBoltGunU.z * (0.05 + 0.08 * sniperBoltLiftAmt - 0.04 * sniperBoltPullAmt) +
          _fpBoltGunF.z * 0.93
      ).normalize();
      _fpBoltThumbUpW.set(
        _fpBoltGunR.x * (-0.44 - 0.08 * sniperBoltLiftAmt) +
          _fpBoltGunU.x * (0.88 - 0.06 * sniperBoltLiftAmt) +
          _fpBoltGunF.x * 0.14,
        _fpBoltGunR.y * (-0.44 - 0.08 * sniperBoltLiftAmt) +
          _fpBoltGunU.y * (0.88 - 0.06 * sniperBoltLiftAmt) +
          _fpBoltGunF.y * 0.14,
        _fpBoltGunR.z * (-0.44 - 0.08 * sniperBoltLiftAmt) +
          _fpBoltGunU.z * (0.88 - 0.06 * sniperBoltLiftAmt) +
          _fpBoltGunF.z * 0.14
      ).normalize();

      Vector3.TransformNormalToRef(wristRef, _fpTgtWristWM, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      Vector3.LerpToRef(_fpTgtWristUp, _fpBoltThumbUpW, sniperBoltHandWeight, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
      else _fpTgtWristUp.copyFrom(_fpBoltThumbUpW);
    } else {
      Vector3.TransformNormalToRef(wristRef, _fpTgtWristWM, _fpTgtWristUp);
      if (_fpTgtWristUp.lengthSquared() > 1e-6) _fpTgtWristUp.normalize();
    }

    Vector3.TransformCoordinatesToRef(shoulderCam, camWM, _fpShWorld);
    Vector3.TransformCoordinatesToRef(poleCam, camWM, _fpPoleWorld);

    // Keep prone shoulders and elbow poles above the floor before clamping reach so wrists always stay glued to the weapon
    const floorProtect = currentFloorWorldY !== null && currentProneBlend > 0.02 ? currentProneBlend : 0;
    if (floorProtect > 0 && currentFloorWorldY !== null) {
      const minShWorldY = currentFloorWorldY + 0.145;
      if (_fpShWorld.y < minShWorldY) {
        _fpShWorld.y += (minShWorldY - _fpShWorld.y) * floorProtect;
      }
      const minPoleWorldY = currentFloorWorldY + 0.072;
      if (_fpPoleWorld.y < minPoleWorldY) {
        _fpPoleWorld.y += (minPoleWorldY - _fpPoleWorld.y) * floorProtect;
      }
    }

    _fpTgtWristPos.subtractToRef(_fpShWorld, _fpToW0);
    const rawD0 = _fpToW0.length();
    if (rawD0 < 1e-4) return;
    const maxR = (uLen + lLen) * Math.max(0.84, maxReachFrac - 0.008);
    if (rawD0 > maxR) {
      _fpToW0.scaleToRef(maxR / rawD0, _fpScaled);
      _fpTgtWristPos.subtractToRef(_fpScaled, _fpClampedSh);
    } else {
      _fpClampedSh.copyFrom(_fpShWorld);
    }

    arm.parent.computeWorldMatrix(true);
    arm.parent.getWorldMatrix().invertToRef(_fpInvMat);
    Vector3.TransformCoordinatesToRef(_fpClampedSh, _fpInvMat, arm.position);
    arm.computeWorldMatrix(true);

    _fpTgtWristPos.subtractToRef(arm.absolutePosition, _fpToW);
    const rawD = _fpToW.length();
    if (rawD < 1e-4) return;
    const d = Math.max(Math.abs(uLen - lLen) + 0.01, Math.min(rawD, (uLen + lLen) * maxReachFrac));
    _fpToW.scaleToRef(1 / rawD, _fpDir);

    _fpPoleWorld.subtractToRef(arm.absolutePosition, _fpPoleVec);
    _fpDir.scaleToRef(Vector3.Dot(_fpPoleVec, _fpDir), _fpScaled);
    _fpPoleVec.subtractToRef(_fpScaled, _fpPerp);
    if (_fpPerp.lengthSquared() > 1e-5) {
      _fpPerp.normalize();
    } else {
      Vector3.CrossToRef(_fpDir, _UNIT_UP, _fpPerp);
      _fpPerp.normalize();
    }

    if (animElbowWeight > 0.001) {
      _fpAnimElbowPos.subtractToRef(_fpTgtWristPos, _fpAnimElbowVec);
      _fpDir.scaleToRef(Vector3.Dot(_fpAnimElbowVec, _fpDir), _fpScaled);
      _fpAnimElbowVec.subtractToRef(_fpScaled, _fpAnimPerp);
      if (_fpAnimPerp.lengthSquared() > 1e-5) {
        _fpAnimPerp.normalize();
        if (Vector3.Dot(_fpPerp, _fpAnimPerp) > -0.35) {
          _fpPerp.scaleInPlace(1 - animElbowWeight);
          _fpAnimPerp.scaleInPlace(animElbowWeight);
          _fpPerp.addInPlace(_fpAnimPerp);
          if (_fpPerp.lengthSquared() > 1e-5) _fpPerp.normalize();
        }
      }
    }

    const cosA = Math.max(-1, Math.min(1, (uLen * uLen + d * d - lLen * lLen) / (2 * uLen * d)));
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _fpDir.scaleToRef(cosA * uLen, _fpScaled);
    arm.absolutePosition.addToRef(_fpScaled, _fpElbowPos);
    _fpPerp.scaleToRef(sinA * uLen, _fpScaled);
    _fpElbowPos.addInPlace(_fpScaled);

    if (floorProtect > 0 && currentFloorWorldY !== null) {
      const minElbowWorldY = currentFloorWorldY + 0.068;
      if (_fpElbowPos.y < minElbowWorldY) {
        _fpDir.scaleToRef(_fpDir.y, _fpFloorDirTmp);
        _UNIT_UP.subtractToRef(_fpFloorDirTmp, _fpUpPerp);
        if (_fpUpPerp.lengthSquared() > 1e-5) {
          _fpUpPerp.normalize();
          const denomY = (_fpUpPerp.y - _fpPerp.y) * Math.max(1e-4, sinA * uLen);
          const neededT =
            denomY > 1e-4
              ? Math.max(0, Math.min(1, ((minElbowWorldY - _fpElbowPos.y) / denomY) * floorProtect))
              : floorProtect;
          _fpPerp.x += (_fpUpPerp.x - _fpPerp.x) * neededT;
          _fpPerp.y += (_fpUpPerp.y - _fpPerp.y) * neededT;
          _fpPerp.z += (_fpUpPerp.z - _fpPerp.z) * neededT;
          if (_fpPerp.lengthSquared() > 1e-5) {
            _fpPerp.normalize();
            _fpDir.scaleToRef(cosA * uLen, _fpScaled);
            arm.absolutePosition.addToRef(_fpScaled, _fpElbowPos);
            _fpPerp.scaleToRef(sinA * uLen, _fpScaled);
            _fpElbowPos.addInPlace(_fpScaled);
          }
        }
      }
    }

    _fpElbowPos.subtractToRef(arm.absolutePosition, _fpUDir);
    _fpUDir.normalize();
    _fpTgtWristPos.subtractToRef(_fpElbowPos, _fpFDir);
    _fpFDir.normalize();
    _fpPerp.scaleToRef(-1, _fpBaseTwist);
    // Distribute forearm pronation/supination smoothly across upper arm -> forearm -> wrist so the elbow never pinches
    blendTwistPerp(_fpBaseTwist, _fpTgtWristUp, _fpUDir, 0.56, _fpArmTwist);
    blendTwistPerp(_fpBaseTwist, _fpTgtWristUp, _fpFDir, 0.86, _fpForeTwist);

    orientBoneToWorldDir(arm, elbow, _fpUDir, _fpArmTwist, armRef);
    orientBoneToWorldDir(elbow, wrist, _fpFDir, _fpForeTwist, foreRef);

    elbow.computeWorldMatrix(true);
    elbow.getWorldMatrix().invertToRef(_fpInvMat);
    _fpTgtWristWM.multiplyToRef(_fpInvMat, _fpLocalMat);
    if (!wrist.rotationQuaternion) wrist.rotationQuaternion = new Quaternion();
    _fpLocalMat.decompose(undefined, _fpCamAdjAnimWristQ, undefined);

    if (camAdjustWeight > 0.001 && wrist === lWristNode && leftArmRig.mid1) {
      wrist.rotationQuaternion.copyFrom(_fpCamAdjAnimWristQ);
      orientBoneToWorldDir(wrist, leftArmRig.mid1, _fpCamAdjHandFwdW, _fpCamAdjThumbUpW, lThumbRefLocal);
      _fpCamAdjTargetWristQ.copyFrom(wrist.rotationQuaternion);
      Quaternion.SlerpToRef(
        _fpCamAdjAnimWristQ,
        _fpCamAdjTargetWristQ,
        camAdjustWeight,
        wrist.rotationQuaternion
      );

      const beat1 =
        camAdjustPhase >= 0.22 && camAdjustPhase <= 0.48
          ? Math.sin(((camAdjustPhase - 0.22) / 0.26) * Math.PI)
          : 0;
      const beat2 =
        camAdjustPhase >= 0.48 && camAdjustPhase <= 0.76
          ? Math.sin(((camAdjustPhase - 0.48) / 0.28) * Math.PI)
          : 0;
      const pinchAmt = Math.max(beat1, beat2);
      // Open clenched AK handguard grip into a relaxed bezel C-pinch; slightly pinch Glock fingers & thumb onto rim
      const baseFingerDelta =
        isRifle
          ? 0.34 - 0.16 * pinchAmt
          : 0.22 * flashPoseBlend - 0.20 * (1 - flashPoseBlend) - 0.14 * pinchAmt;
      for (let i = 0; i < lCamFingerJoints.length; i++) {
        const fj = lCamFingerJoints[i];
        if (!fj.node.rotationQuaternion) continue;
        Quaternion.RotationAxisToRef(
          Vector3.Up(),
          baseFingerDelta * fj.weight * camAdjustWeight,
          _fpCamAdjFingerCurlQ
        );
        fj.node.rotationQuaternion.multiplyToRef(_fpCamAdjFingerCurlQ, _fpCamAdjTargetFingerQ);
        Quaternion.SlerpToRef(
          fj.node.rotationQuaternion,
          _fpCamAdjTargetFingerQ,
          camAdjustWeight,
          fj.node.rotationQuaternion
        );
        fj.node.markAsDirty();
      }
      const thumbDelta = (0.22 + 0.14 * pinchAmt) * camAdjustWeight;
      for (let i = 0; i < lCamThumbJoints.length; i++) {
        const tj = lCamThumbJoints[i];
        if (!tj.node.rotationQuaternion) continue;
        Quaternion.RotationAxisToRef(Vector3.Right(), thumbDelta * tj.weight, _fpCamAdjThumbCurlQ);
        tj.node.rotationQuaternion.multiplyToRef(_fpCamAdjThumbCurlQ, _fpCamAdjTargetFingerQ);
        Quaternion.SlerpToRef(
          tj.node.rotationQuaternion,
          _fpCamAdjTargetFingerQ,
          camAdjustWeight,
          tj.node.rotationQuaternion
        );
        tj.node.markAsDirty();
      }
    } else if (isMagInspectLeft && leftArmRig.mid1) {
      wrist.rotationQuaternion.copyFrom(_fpCamAdjAnimWristQ);
      orientBoneToWorldDir(wrist, leftArmRig.mid1, _fpCamAdjHandFwdW, _fpCamAdjThumbUpW, lThumbRefLocal);
      _fpCamAdjTargetWristQ.copyFrom(wrist.rotationQuaternion);
      Quaternion.SlerpToRef(
        _fpCamAdjAnimWristQ,
        _fpCamAdjTargetWristQ,
        magInspectWeight,
        wrist.rotationQuaternion
      );
    } else if (isShotgunForendLeft && leftArmRig.mid1) {
      wrist.rotationQuaternion.copyFrom(_fpCamAdjAnimWristQ);
      orientBoneToWorldDir(wrist, leftArmRig.mid1, _fpCamAdjHandFwdW, _fpCamAdjThumbUpW, lThumbRefLocal);
      const shellW = Math.max(0, Math.min(1, shotgunReloadShellWeight));
      const portR = Math.max(0, Math.min(1, shotgunReloadPortReach));
      const seatT = Math.max(0, Math.min(1, (portR - 0.50) / 0.50));
      const sSeat = seatT * seatT * (3 - 2 * seatT);
      const chestR = Math.max(0, Math.min(1, shotgunReloadChestReach)) * shellW;
      const spinArc = Math.sin(Math.max(0, Math.min(1, shotgunReloadShellFlip01)) * Math.PI);
      const pumpCurl = -0.02 * shotgunPumpPull01;
      const fingerRelax = -0.22 * chestR - 0.18 * spinArc - 0.14 * sSeat;
      for (let i = 0; i < lCamFingerJoints.length; i++) {
        const fj = lCamFingerJoints[i];
        if (!fj.node.rotationQuaternion) continue;
        if (fj.restQ) fj.node.rotationQuaternion.copyFrom(fj.restQ);
        const gripAngle = fj.sgForendAngle + pumpCurl;
        const reloadFingerAngle = fj.sgReloadAngle + fingerRelax;
        const finalAngle = gripAngle + (reloadFingerAngle - gripAngle) * shellW;
        Quaternion.RotationAxisToRef(Vector3.Up(), finalAngle * fj.weight, _fpCamAdjFingerCurlQ);
        fj.node.rotationQuaternion.multiplyInPlace(_fpCamAdjFingerCurlQ);
        fj.node.markAsDirty();
      }
      for (let i = 0; i < lCamThumbJoints.length; i++) {
        const tj = lCamThumbJoints[i];
        if (tj.node.rotationQuaternion && tj.restQ) {
          tj.node.rotationQuaternion.copyFrom(tj.restQ);
        }
      }
      const thumbYaw = 0.14 * (1 - shellW);
      if (leftArmRig.thumb1?.rotationQuaternion && Math.abs(thumbYaw) > 1e-4) {
        Quaternion.RotationAxisToRef(Vector3.Up(), thumbYaw, _fpCamAdjThumbCurlQ);
        leftArmRig.thumb1.rotationQuaternion.multiplyInPlace(_fpCamAdjThumbCurlQ);
        leftArmRig.thumb1.markAsDirty();
      }
      const thumbOpen = -0.16 * chestR - 0.14 * spinArc - 0.06 * sSeat;
      const thumbWrap = (-0.02 - 0.01 * shotgunPumpPull01) * (1 - shellW) + (0.14 + thumbOpen) * shellW;
      for (let i = 0; i < lCamThumbJoints.length; i++) {
        const tj = lCamThumbJoints[i];
        if (!tj.node.rotationQuaternion) continue;
        Quaternion.RotationAxisToRef(Vector3.Right(), thumbWrap * tj.weight, _fpCamAdjThumbCurlQ);
        tj.node.rotationQuaternion.multiplyInPlace(_fpCamAdjThumbCurlQ);
        tj.node.markAsDirty();
      }
    } else if (isMagPalmLeft && leftArmRig.mid1) {
      wrist.rotationQuaternion.copyFrom(_fpCamAdjAnimWristQ);
      orientBoneToWorldDir(wrist, leftArmRig.mid1, _fpMagFwdW, _fpMagThumbUpW, lThumbRefLocal);
      _fpMagTargetWristQ.copyFrom(wrist.rotationQuaternion);
      Quaternion.SlerpToRef(
        _fpCamAdjAnimWristQ,
        _fpMagTargetWristQ,
        sniperMagPalmWeight,
        wrist.rotationQuaternion
      );
      const slapSpread = 0.24 * sniperMagPalmWeight;
      for (let i = 0; i < lCamFingerJoints.length; i++) {
        const fj = lCamFingerJoints[i];
        if (!fj.node.rotationQuaternion) continue;
        Quaternion.RotationAxisToRef(Vector3.Up(), slapSpread * fj.weight, _fpCamAdjFingerCurlQ);
        fj.node.rotationQuaternion.multiplyToRef(_fpCamAdjFingerCurlQ, _fpCamAdjTargetFingerQ);
        Quaternion.SlerpToRef(
          fj.node.rotationQuaternion,
          _fpCamAdjTargetFingerQ,
          sniperMagPalmWeight,
          fj.node.rotationQuaternion
        );
        fj.node.markAsDirty();
      }
    } else if (isBoltGripRight && rightArmRig.mid1) {
      wrist.rotationQuaternion.copyFrom(_fpCamAdjAnimWristQ);
      orientBoneToWorldDir(wrist, rightArmRig.mid1, _fpBoltHandFwdW, _fpBoltThumbUpW, rThumbRefLocal);
      _fpBoltTargetWristQ.copyFrom(wrist.rotationQuaternion);
      Quaternion.SlerpToRef(
        _fpCamAdjAnimWristQ,
        _fpBoltTargetWristQ,
        sniperBoltHandWeight,
        wrist.rotationQuaternion
      );
      for (let i = 0; i < rBoltFingerJoints.length; i++) {
        const fj = rBoltFingerJoints[i];
        if (!fj.node.rotationQuaternion) continue;
        Quaternion.RotationAxisToRef(
          Vector3.Up(),
          0.20 * fj.weight * sniperBoltHandWeight,
          _fpCamAdjFingerCurlQ
        );
        fj.node.rotationQuaternion.multiplyToRef(_fpCamAdjFingerCurlQ, _fpCamAdjTargetFingerQ);
        Quaternion.SlerpToRef(
          fj.node.rotationQuaternion,
          _fpCamAdjTargetFingerQ,
          sniperBoltHandWeight,
          fj.node.rotationQuaternion
        );
        fj.node.markAsDirty();
      }
      for (let i = 0; i < rBoltThumbJoints.length; i++) {
        const tj = rBoltThumbJoints[i];
        if (!tj.node.rotationQuaternion) continue;
        Quaternion.RotationAxisToRef(
          Vector3.Right(),
          -0.22 * tj.weight * sniperBoltHandWeight,
          _fpCamAdjThumbCurlQ
        );
        tj.node.rotationQuaternion.multiplyToRef(_fpCamAdjThumbCurlQ, _fpCamAdjTargetFingerQ);
        Quaternion.SlerpToRef(
          tj.node.rotationQuaternion,
          _fpCamAdjTargetFingerQ,
          sniperBoltHandWeight,
          tj.node.rotationQuaternion
        );
        tj.node.markAsDirty();
      }
    } else {
      wrist.rotationQuaternion.copyFrom(_fpCamAdjAnimWristQ);
    }

    arm.markAsDirty();
    elbow.markAsDirty();
    wrist.markAsDirty();
  };

  const pinShouldersAndSolveIK = () => {
    const camNode = root.parent?.parent;
    if (!camNode || !(camNode instanceof TransformNode || camNode instanceof Camera)) return;
    camNode.computeWorldMatrix(false);
    const camWM = camNode.getWorldMatrix();
    root.computeWorldMatrix(true);
    if (canPinLeftArm && lArmNode && lElbowNode && lWristNode && lArmRestPos) {
      let shCam = isShotgun ? lShoulderShotgunCam : lShoulderCam;
      let poleCam = isShotgun ? lPoleShotgunCam : lPoleCam;
      let maxReach = isShotgun ? 0.985 : isRifle ? 0.955 : 0.985;
      let animElbBlend = isShotgun ? 0.14 : isRifle ? 0.24 : 0.18;
      if (isShotgun && shotgunReloadShellWeight > 0.001) {
        const sw = Math.max(0, Math.min(1, shotgunReloadShellWeight));
        _fpReloadSh.set(
          lShoulderShotgunCam.x + (-0.175 - lShoulderShotgunCam.x) * sw,
          lShoulderShotgunCam.y + (-0.245 - lShoulderShotgunCam.y) * sw,
          lShoulderShotgunCam.z + (-0.09 - lShoulderShotgunCam.z) * sw
        );
        _fpReloadPole.set(
          lPoleShotgunCam.x,
          lPoleShotgunCam.y,
          lPoleShotgunCam.z + (-0.12 - lPoleShotgunCam.z) * sw
        );
        shCam = _fpReloadSh;
        poleCam = _fpReloadPole;
        animElbBlend = 0.14 * (1 - sw);
      } else if (isRifle && !isShotgun && akReloadBlend > 0.001) {
        Vector3.LerpToRef(lShoulderCam, lShoulderAkReloadCam, akReloadBlend, _fpReloadSh);
        Vector3.LerpToRef(lPoleCam, lPoleAkReloadCam, akReloadBlend, _fpReloadPole);
        shCam = _fpReloadSh;
        poleCam = _fpReloadPole;
        maxReach = 0.955 - 0.038 * akReloadBlend;
        animElbBlend = 0.24 + 0.34 * akReloadBlend;
        if (isSniper && sniperMagPalmWeight > 0.001) {
          animElbBlend *= 1 - 0.55 * sniperMagPalmWeight;
        }
      }
      if (currentProneBlend > 0.001) {
        const pb = currentProneBlend;
        const cb = currentCrawlBlend * (1 - akReloadBlend);
        const reachL = Math.sin(currentCrawlPhase);
        const recoveryL = Math.max(0, Math.cos(currentCrawlPhase));
        const pullL = Math.max(0, -Math.cos(currentCrawlPhase));
        const strafeInL = Math.max(0, -currentCrawlDirStrafe);
        const backBias = Math.max(0, -currentCrawlDirFwd);
        // Keep left shoulder safely behind camera (-Z) so the sleeve cuff never slices or floats in view
        const targetShX = -0.22 - 0.014 * recoveryL * cb + 0.012 * strafeInL * cb;
        const targetShY = -0.185 + 0.016 * recoveryL * cb - 0.015 * pullL * cb;
        const targetShZ = -0.125 + 0.022 * reachL * cb - 0.012 * backBias * cb;
        const targetPoleX = -0.47 - 0.055 * cb - 0.028 * recoveryL * cb;
        const targetPoleY = -0.255 + 0.045 * recoveryL * cb - 0.024 * pullL * cb;
        const targetPoleZ = 0.13 + 0.115 * reachL * cb;
        _fpProneLSh.set(
          shCam.x + (targetShX - shCam.x) * pb,
          shCam.y + (targetShY - shCam.y) * pb,
          shCam.z + (targetShZ - shCam.z) * pb
        );
        _fpProneLPole.set(
          poleCam.x + (targetPoleX - poleCam.x) * pb,
          poleCam.y + (targetPoleY - poleCam.y) * pb,
          poleCam.z + (targetPoleZ - poleCam.z) * pb
        );
        shCam = _fpProneLSh;
        poleCam = _fpProneLPole;
        animElbBlend *= 1 - 0.65 * pb;
      }
      const effLean = currentLeanAmount * (1 - akReloadBlend);
      if (Math.abs(effLean) > 1e-4) {
        applyLeanShoulderOffset(shCam, effLean, currentAimBlend, _fpLeanLSh, currentProneBlend);
        applyLeanShoulderOffset(poleCam, effLean, currentAimBlend, _fpLeanLPole, currentProneBlend);
        shCam = _fpLeanLSh;
        poleCam = _fpLeanLPole;
      }
      let camAdjustWeight = 0;
      let camAdjustPhase = 0;
      if (cameraAdjustProgress !== null) {
        camAdjustPhase = Math.max(0, Math.min(1, cameraAdjustProgress));
        const smoothIn =
          camAdjustPhase < 0.22
            ? Math.sin((camAdjustPhase / 0.22) * Math.PI * 0.5)
            : 1;
        const smoothOut =
          camAdjustPhase > 0.78
            ? Math.cos(((camAdjustPhase - 0.78) / 0.22) * Math.PI * 0.5)
            : 1;
        camAdjustWeight = Math.max(0, Math.min(1, smoothIn * smoothOut));
        if (camAdjustWeight > 0.001) {
          _fpCamAdjSh.set(
            shCam.x + (-0.185 - shCam.x) * camAdjustWeight,
            shCam.y + (-0.215 - shCam.y) * camAdjustWeight,
            shCam.z + (-0.145 - shCam.z) * camAdjustWeight
          );
          _fpCamAdjPole.set(
            poleCam.x + (-0.42 - poleCam.x) * camAdjustWeight,
            poleCam.y + (-0.52 - poleCam.y) * camAdjustWeight,
            poleCam.z + (-0.05 - poleCam.z) * camAdjustWeight
          );
          shCam = _fpCamAdjSh;
          poleCam = _fpCamAdjPole;
          maxReach = Math.max(maxReach, 0.985);
          animElbBlend = animElbBlend * (1 - camAdjustWeight);
        }
      }
      if (magInspectWeight > 0.001 && cameraAdjustProgress === null) {
        maxReach = Math.max(maxReach, 0.975);
        animElbBlend = animElbBlend * (1 - magInspectWeight * 0.72);
      }
      solvePinnedArmChain(
        lArmNode,
        lElbowNode,
        lWristNode,
        shCam,
        poleCam,
        camWM,
        lUpperLen,
        lLowerLen,
        lArmRefLocal,
        lForeRefLocal,
        lWristRefLocal,
        maxReach,
        animElbBlend,
        camAdjustWeight,
        camAdjustPhase
      );
    }
    if (canPinRightArm && rArmNode && rElbowNode && rWristNode && rArmRestPos) {
      let rShCam = rShoulderCam;
      let rPlCam = rPoleCam;
      if (isSniper && sniperBoltHandWeight > 0.001) {
        Vector3.LerpToRef(rPoleCam, rPoleBoltCam, sniperBoltHandWeight, _fpBoltPole);
        _fpBoltPole.x += 0.05 * sniperBoltPullAmt * sniperBoltHandWeight;
        _fpBoltPole.y -= 0.02 * sniperBoltPullAmt * sniperBoltHandWeight;
        _fpBoltPole.z -= 0.11 * sniperBoltPullAmt * sniperBoltHandWeight;
        rPlCam = _fpBoltPole;
      }
      if (currentProneBlend > 0.001) {
        const pb = currentProneBlend;
        const cb = currentCrawlBlend * (1 - akReloadBlend);
        const reachR = -Math.sin(currentCrawlPhase);
        const recoveryR = Math.max(0, -Math.cos(currentCrawlPhase));
        const pullR = Math.max(0, Math.cos(currentCrawlPhase));
        const strafeInR = Math.max(0, currentCrawlDirStrafe);
        const backBias = Math.max(0, -currentCrawlDirFwd);
        const targetRShX = 0.17 + 0.014 * recoveryR * cb + 0.012 * strafeInR * cb;
        const targetRShY = -0.165 + 0.016 * recoveryR * cb - 0.015 * pullR * cb;
        const targetRShZ = -0.145 + 0.022 * reachR * cb - 0.012 * backBias * cb;
        const targetRPoleX = 0.46 + 0.055 * cb + 0.028 * recoveryR * cb;
        const targetRPoleY = -0.225 + 0.045 * recoveryR * cb - 0.024 * pullR * cb;
        const targetRPoleZ = 0.09 + 0.115 * reachR * cb;
        _fpProneRSh.set(
          rShCam.x + (targetRShX - rShCam.x) * pb,
          rShCam.y + (targetRShY - rShCam.y) * pb,
          rShCam.z + (targetRShZ - rShCam.z) * pb
        );
        _fpProneRPole.set(
          rPlCam.x + (targetRPoleX - rPlCam.x) * pb,
          rPlCam.y + (targetRPoleY - rPlCam.y) * pb,
          rPlCam.z + (targetRPoleZ - rPlCam.z) * pb
        );
        rShCam = _fpProneRSh;
        rPlCam = _fpProneRPole;
      }
      const effLean = currentLeanAmount * (1 - akReloadBlend);
      if (Math.abs(effLean) > 1e-4) {
        applyLeanShoulderOffset(rShCam, effLean, currentAimBlend, _fpLeanRSh, currentProneBlend);
        applyLeanShoulderOffset(rPlCam, effLean, currentAimBlend, _fpLeanRPole, currentProneBlend);
        rShCam = _fpLeanRSh;
        rPlCam = _fpLeanRPole;
      }
      const rMaxReach = isSniper && sniperBoltHandWeight > 0.001 ? 0.985 : 0.975;
      const rAnimElbowBlend = 0.22 * (1 - sniperBoltHandWeight);
      solvePinnedArmChain(
        rArmNode,
        rElbowNode,
        rWristNode,
        rShCam,
        rPlCam,
        camWM,
        rUpperLen,
        rLowerLen,
        rArmRefLocal,
        rForeRefLocal,
        rWristRefLocal,
        rMaxReach,
        rAnimElbowBlend
      );
    }
  };

  const syncRigidMagToLeftWrist = () => {
    if (magInspectRigidWeight <= 0.001 || !hasAkMagInWristMat || !lWristNode) return;
    const targetMagNode = isSniper ? weaponRigNodes.akRefMagNode : weaponRigNodes.magNode;
    if (!targetMagNode || !targetMagNode.parent) return;

    lWristNode.computeWorldMatrix(true);
    akMagInWristMat.multiplyToRef(lWristNode.getWorldMatrix(), _mcTargetMagWM);
    targetMagNode.parent.computeWorldMatrix(true);
    targetMagNode.parent.getWorldMatrix().invertToRef(_mcInvMat);
    _mcTargetMagWM.multiplyToRef(_mcInvMat, _mcLocalMagMat);
    _mcLocalMagMat.decompose(undefined, _mcLocalMagRot, _mcLocalMagPos);
    if (!targetMagNode.rotationQuaternion) {
      targetMagNode.rotationQuaternion = _mcLocalMagRot.clone();
    } else if (magInspectRigidWeight >= 0.999) {
      targetMagNode.rotationQuaternion.copyFrom(_mcLocalMagRot);
    } else {
      Quaternion.SlerpToRef(
        targetMagNode.rotationQuaternion,
        _mcLocalMagRot,
        magInspectRigidWeight,
        targetMagNode.rotationQuaternion
      );
    }
    if (magInspectRigidWeight >= 0.999) {
      targetMagNode.position.copyFrom(_mcLocalMagPos);
    } else {
      Vector3.LerpToRef(
        targetMagNode.position,
        _mcLocalMagPos,
        magInspectRigidWeight,
        targetMagNode.position
      );
    }
    targetMagNode.markAsDirty();
    targetMagNode.computeWorldMatrix(true);

    if (
      isSniper &&
      weaponRigNodes.magNode &&
      weaponRigNodes.magMesh &&
      weaponRigNodes.akRefMagMesh &&
      weaponRigNodes.magNode.parent
    ) {
      weaponRigNodes.akRefMagMesh.computeWorldMatrix(true);
      weaponRigNodes.magNode.parent.computeWorldMatrix(true);
      weaponRigNodes.magNode.parent.getWorldMatrix().invertToRef(_snParentInv);
      _mcTargetMagWM.multiplyToRef(_snParentInv, _mcLocalMagMat);
      _mcLocalMagMat.decompose(undefined, _mcLocalMagRot, undefined);
      if (!weaponRigNodes.magNode.rotationQuaternion) {
        weaponRigNodes.magNode.rotationQuaternion = _mcLocalMagRot.clone();
      } else {
        Quaternion.SlerpToRef(
          _snMagRestRot,
          _mcLocalMagRot,
          magInspectRigidWeight,
          weaponRigNodes.magNode.rotationQuaternion
        );
      }
      weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
      weaponRigNodes.magNode.markAsDirty();
      weaponRigNodes.magNode.computeWorldMatrix(true);
      weaponRigNodes.magMesh.computeWorldMatrix(true);

      Vector3.TransformCoordinatesToRef(
        akRefMagLocalCenter,
        weaponRigNodes.akRefMagMesh.getWorldMatrix(),
        _snAkCenterW
      );
      if (magInspectWeight > 1e-4) {
        Vector3.TransformNormalToRef(Vector3.Up(), weaponRigNodes.magNode.getWorldMatrix(), _snMagUpW);
        if (_snMagUpW.lengthSquared() > 1e-6) {
          _snMagUpW.normalize();
          _snAkCenterW.addInPlace(_snMagUpW.scale(0.015 * magInspectWeight));
        }
      }
      Vector3.TransformCoordinatesToRef(magLocalCenter, weaponRigNodes.magMesh.getWorldMatrix(), _snCenterW);
      _snAkCenterW.subtractToRef(_snCenterW, _snDeltaW);
      Vector3.TransformNormalToRef(_snDeltaW, _snParentInv, _snDeltaL);
      weaponRigNodes.magNode.position.set(
        sniperMagRestPos.x + _snDeltaL.x * magInspectRigidWeight,
        sniperMagRestPos.y + _snDeltaL.y * magInspectRigidWeight,
        sniperMagRestPos.z + _snDeltaL.z * magInspectRigidWeight
      );
      weaponRigNodes.magNode.markAsDirty();
      weaponRigNodes.magNode.computeWorldMatrix(true);
    }
  };

  const beforeAnimObserver = scene.onBeforeAnimationsObservable.add(() => {
    if (!(currentClip === 'reload' && customReloadControlled)) {
      restoreShoulderRestPos();
    }
  });
  const afterAnimObserver = scene.onAfterAnimationsObservable.add(() => {
    if (canUntwistAkElbow) untwistLeftElbow();
    else if (canPoseGlockLeftHand && !(currentClip === 'reload' && customReloadControlled)) {
      applyGlockLeftHandFlashlight();
    }
    applyGlockBlowbackPose();
    pinShouldersAndSolveIK();
    syncRigidMagToLeftWrist();
    if (hasPendingHandMagDelta && magInspectRigidWeight <= 0.001) {
      applyHandAndMagDelta(
        pendingHandMagDelta.dx,
        pendingHandMagDelta.dy,
        pendingHandMagDelta.dz,
        pendingHandMagDelta.pitch,
        pendingHandMagDelta.yaw,
        pendingHandMagDelta.roll
      );
    }
  });

  const evalCurve = (t: number, keys: ReadonlyArray<readonly [number, number]>): number => {
    if (t <= keys[0][0]) return keys[0][1];
    const last = keys.length - 1;
    if (t >= keys[last][0]) return keys[last][1];
    for (let i = 0; i < last; i++) {
      const t0 = keys[i][0];
      const t1 = keys[i + 1][0];
      if (t >= t0 && t <= t1) {
        const u = Math.max(0, Math.min(1, (t - t0) / Math.max(1e-5, t1 - t0)));
        const s = u * u * (3 - 2 * u);
        return keys[i][1] + (keys[i + 1][1] - keys[i][1]) * s;
      }
    }
    return keys[last][1];
  };

  // Non-linear combat reload timelines with authentic pacing:
  // - AK: synchronized millisecond-for-millisecond to the real AK-47 reload MP3 (mag release/out -> pouch swap -> lug hook/slide/lock -> side charging handle pull & slam)
  // - Sniper: preserved 0.0..0.72 mag-swap timeline + right-hand bolt cycle
  // - Glock: release & drop empty mag -> pouch reach -> cant pistol sideways -> 3 nervous magwell misses around the hole -> slide-in & palm slam -> slide drop
  const AK_RELOAD_CURVE: ReadonlyArray<readonly [number, number]> = [
    [0.0, 16],     // 1.240s MP3: Start leaving handguard
    [0.041, 36],   // 1.400s MP3: Hand reaches back toward mag catch paddle
    [0.068, 44],   // 1.508s MP3: Mag catch click (thumb presses latch)
    [0.104, 54],   // 1.646s MP3: Empty mag rocks forward/down out of receiver
    [0.128, 62],   // 1.742s MP3: Empty mag pulled completely free
    [0.135, 64.5], // 1.768s MP3: Empty mag drops clear -> pouch reach
    [0.224, 74],   // 2.120s MP3: Left hand reaches into chest pouch
    [0.281, 79.5], // 2.340s MP3: Grabs fresh loaded 5.45 mag (brass visible)
    [0.367, 86],   // 2.680s MP3: Raises loaded mag cleanly into bodycam frame
    [0.444, 90.2], // 2.980s MP3: Approaches canted magwell opening
    [0.479, 92.8], // 3.118s MP3: Front lug hooks receiver opening
    [0.505, 95.6], // 3.218s MP3: Mag slides/rocks up into magwell
    [0.546, 96.8], // 3.380s MP3: Brief latch tension rock before final lock
    [0.567, 98.0], // 3.464s MP3: Crisp magazine latch click/lock-in!
    [0.612, 103.5], // 3.640s MP3: Left hand releases seated mag
    [0.769, 126],  // 4.255s MP3: Left hand seats on handguard; AK rolls exposing charging handle
    [0.842, 136],  // 4.539s MP3: Right hand hooks right-side charging handle & begins pull
    [0.871, 142],  // 4.654s MP3: Charging handle pulled fully to the rear
    [0.879, 154],  // 4.685s MP3: Peak rear stop hold right before release
    [0.895, 160],  // 4.749s MP3: Charging handle snaps/slams forward into battery
    [0.923, 174],  // 4.860s MP3: Right hand sweeps off charging handle toward grip
    [1.0, 194],    // 5.160s MP3: Heavy return to two-handed combat ready
  ];

  const SNIPER_MAG_CURVE: ReadonlyArray<readonly [number, number]> = [
    [0.0, 16],     // 0.020s MP3: Left hand starts leaving forend toward mag release
    [0.018, 44],   // 0.100s MP3: Thumb hits sniper mag release latch
    [0.058, 54],   // 0.279s MP3: Empty .308 mag slides down out of receiver
    [0.112, 62],   // 0.519s MP3: Empty mag clears receiver & ejects to ground
    [0.167, 69],   // 0.764s MP3: Hand sweeps down into chest pouch
    [0.365, 79],   // 1.648s MP3: Draws fresh loaded .308 mag (brass round visible)
    [0.415, 86],   // 1.871s MP3: Raises fresh mag cleanly into bodycam frame
    [0.448, 94],   // 2.018s MP3: Aligns cleanly below angled magwell mouth
    [0.464, 116],  // 2.090s MP3: Slides fresh .308 mag straight up into receiver
    [0.515, 121],  // 2.317s MP3: Seats against internal latch click
    [0.562, 114.5], // 2.527s MP3: Left palm drops slightly below baseplate to wind up slap
    [0.596, 126.5], // 2.678s MP3: Firm upward palm slap ("batendo") locks mag home
    [0.618, 123.5], // 2.776s MP3: Crisp lock settle right before dropping hand to forend
  ];

  // - Glock: original readable pacing (mag drop -> pouch -> ammo inspection -> 3 misses -> mag insert -> left hand wraps & racks slide)
  const GLOCK_RELOAD_CURVE: ReadonlyArray<readonly [number, number]> = [
    [0.0, 18],
    [0.08, 32],    // Cant pistol & thumb mag release
    [0.17, 43],    // Empty mag drops free to the ground
    [0.23, 49],    // Left hand drops to belt pouch
    [0.28, 55],    // Grabs fresh loaded 9mm mag
    [0.36, 61.5],  // Raises fresh loaded mag into view
    [0.43, 63.5],  // Inspects loaded rounds in magazine ("olha para a munição")
    [0.50, 66.5],  // Finishes checking rounds & starts turning toward magwell
    [0.53, 71.5],  // Approaches magwell opening
    [0.56, 77.6],  // Miss 1: hits outer/left rim of magwell funnel
    [0.60, 69.2],
    [0.63, 78.4],  // Miss 2: nervous correction jabs opposite rim
    [0.67, 70.2],
    [0.70, 77.2],  // Miss 3: quick rim graze around the hole
    [0.73, 72.8],  // Aligns cleanly into magwell funnel
    [0.78, 86],    // Slides loaded mag straight into grip
    [0.82, 98],    // Firm palm-heel tap seats mag cleanly inside grip
    [0.845, 103],  // Left hand leaves baseplate & reaches up toward slide
    [0.875, 108],  // Left hand wraps over top of slide
    [0.910, 114.5], // Hand pulls slide back
    [0.930, 118.5], // Brief rear hold
    [0.950, 121],  // Hand releases & slide slams forward!
    [1.0, 130],    // Recover two-hand grip
  ];

  // Calm mag-check put-back curve for Glock: shares the exact inspect (0.43 -> frame 63.5) and slide rack (0.845..1.0) without combat-panic misses
  const GLOCK_MAGCHECK_PUTBACK_CURVE: ReadonlyArray<readonly [number, number]> = [
    [0.43, 63.5],
    [0.52, 66.5],
    [0.64, 72.8],
    [0.76, 86],
    [0.82, 98],
    [0.845, 103],
    [0.875, 108],
    [0.910, 114.5],
    [0.930, 118.5],
    [0.950, 121],
    [1.0, 130],
  ];

  const SNIPER_RELOAD_RET_CURVE: ReadonlyArray<readonly [number, number]> = [
    [0.618, 182],  // Left hand drops cleanly below receiver after mag slap
    [0.648, 186],  // Slides forward underneath sniper stock forend
    [0.668, 191],  // 2.999s MP3: Left palm seats onto forend grip
    [0.700, 194],  // 3.142s MP3: Forend support hand locked steadily BEFORE right-hand bolt cycle
    [1.0, 194],
  ];

  const _fumbleDeltaWorld = new Vector3();
  const _fumbleInvMat = new Matrix();
  const _fumbleLocalDelta = new Vector3();
  const _rotWorldMat = new Matrix();
  const _p3Mat = new Matrix();
  const _p3InvMat = new Matrix();
  const _localRotMat = new Matrix();
  const _tmpMatA = new Matrix();
  const _tmpMatB = new Matrix();
  const _wristPosBefore = new Vector3();
  const _magOffsetVec = new Vector3();
  const _magOffsetRot = new Vector3();
  const _magWorldScale = new Vector3();
  const _magWorldRot = new Quaternion();
  const _magWorldPos = new Vector3();
  const _snAkCenterW = new Vector3();
  const _snCenterW = new Vector3();
  const _snDeltaW = new Vector3();
  const _snDeltaL = new Vector3();
  const _snParentInv = new Matrix();
  const _snMagUpW = new Vector3();
  const _snMagTargetRot = new Quaternion();
  const _snMagRestRot = new Quaternion(0, 0, 0, 1);
  let customReloadControlled = false;
  let hasPendingHandMagDelta = false;
  const pendingHandMagDelta = { dx: 0, dy: 0, dz: 0, pitch: 0, yaw: 0, roll: 0 };

  const smooth01Scalar = (x: number) => {
    const c = Math.max(0, Math.min(1, x));
    return c * c * (3 - 2 * c);
  };

  const animBlendTargets: Array<{
    node: TransformNode;
    posA: Vector3;
    rotA: Quaternion;
    hasRot: boolean;
  }> = [];
  if (animGroup) {
    const seen = new Set<TransformNode>();
    for (let i = 0; i < animGroup.targetedAnimations.length; i++) {
      const tgt = animGroup.targetedAnimations[i].target;
      if (!(tgt instanceof TransformNode) || seen.has(tgt)) continue;
      seen.add(tgt);
      animBlendTargets.push({
        node: tgt,
        posA: tgt.position.clone(),
        rotA: tgt.rotationQuaternion ? tgt.rotationQuaternion.clone() : new Quaternion(0, 0, 0, 1),
        hasRot: tgt.rotationQuaternion !== null,
      });
    }
  }

  const goToBlendedFrames = (frameA: number, frameB: number, blend01: number) => {
    if (!animGroup) return;
    const b = Math.max(0, Math.min(1, blend01));
    if (b <= 0.001) {
      animGroup.goToFrame(frameA);
      return;
    }
    if (b >= 0.999) {
      animGroup.goToFrame(frameB);
      return;
    }
    const sb = smooth01Scalar(b);
    animGroup.goToFrame(frameA);
    for (let i = 0; i < animBlendTargets.length; i++) {
      const entry = animBlendTargets[i];
      entry.posA.copyFrom(entry.node.position);
      if (entry.node.rotationQuaternion) {
        entry.rotA.copyFrom(entry.node.rotationQuaternion);
        entry.hasRot = true;
      } else {
        entry.hasRot = false;
      }
    }
    animGroup.goToFrame(frameB);
    for (let i = 0; i < animBlendTargets.length; i++) {
      const entry = animBlendTargets[i];
      Vector3.LerpToRef(entry.posA, entry.node.position, sb, entry.node.position);
      if (entry.hasRot && entry.node.rotationQuaternion) {
        Quaternion.SlerpToRef(entry.rotA, entry.node.rotationQuaternion, sb, entry.node.rotationQuaternion);
      }
      entry.node.markAsDirty();
    }
  };

  // Apply world-space translation & rigid wrist-pivoted world rotation to BOTH left arm and magazine
  // without skewing the wrist bone or twisting the hand off the magazine
  const applyHandAndMagDelta = (
    dx: number,
    dy: number,
    dz: number,
    rotPitchCam = 0,
    rotYawCam = 0,
    rotRollCam = 0
  ) => {
    if (!lArmNode || !lWristNode || !weaponRigNodes.magNode) return;
    root.computeWorldMatrix(true);
    const rootWM = root.getWorldMatrix();
    _fumbleLocalDelta.set(dx, dy, dz);
    Vector3.TransformNormalToRef(_fumbleLocalDelta, rootWM, _fumbleDeltaWorld);

    if (lArmNode.parent) {
      lArmNode.parent.computeWorldMatrix(true);
      lArmNode.parent.getWorldMatrix().invertToRef(_fumbleInvMat);
      Vector3.TransformNormalToRef(_fumbleDeltaWorld, _fumbleInvMat, _fumbleLocalDelta);
      lArmNode.position.addInPlace(_fumbleLocalDelta);
      lArmNode.markAsDirty();
    }
    if (weaponRigNodes.magNode.parent) {
      weaponRigNodes.magNode.parent.computeWorldMatrix(true);
      weaponRigNodes.magNode.parent.getWorldMatrix().invertToRef(_fumbleInvMat);
      Vector3.TransformNormalToRef(_fumbleDeltaWorld, _fumbleInvMat, _fumbleLocalDelta);
      weaponRigNodes.magNode.position.addInPlace(_fumbleLocalDelta);
      weaponRigNodes.magNode.markAsDirty();
    }

    const hasRot =
      Math.abs(rotPitchCam) > 1e-4 ||
      Math.abs(rotYawCam) > 1e-4 ||
      Math.abs(rotRollCam) > 1e-4;
    if (!hasRot) return;

    // Build exact world-space rotation matrix from weapon-local Euler angles:
    // row-major: v_world_new = (v_world * inv(P3_root)) * R_local * P3_root
    Matrix.RotationYawPitchRollToRef(rotYawCam, rotPitchCam, rotRollCam, _tmpMatA);
    _p3Mat.copyFrom(rootWM);
    _p3Mat.setTranslationFromFloats(0, 0, 0);
    _p3Mat.invertToRef(_p3InvMat);
    _p3InvMat.multiplyToRef(_tmpMatA, _tmpMatB);
    _tmpMatB.multiplyToRef(_p3Mat, _rotWorldMat);

    // Refresh world matrices after moving lArmNode & magNode
    root.computeWorldMatrix(true);
    _wristPosBefore.copyFrom(lWristNode.absolutePosition);

    const applyWorldRotToNode = (node: TransformNode) => {
      if (!node.parent || !node.rotationQuaternion) return;
      node.parent.computeWorldMatrix(true);
      _p3Mat.copyFrom(node.parent.getWorldMatrix());
      _p3Mat.setTranslationFromFloats(0, 0, 0);
      _p3Mat.invertToRef(_p3InvMat);
      node.rotationQuaternion.toRotationMatrix(_localRotMat);
      // Row-major: local_new = local_old * P3 * R_world * inv(P3)
      _localRotMat.multiplyToRef(_p3Mat, _tmpMatA);
      _tmpMatA.multiplyToRef(_rotWorldMat, _tmpMatB);
      _tmpMatB.multiplyToRef(_p3InvMat, _localRotMat);
      Quaternion.FromRotationMatrixToRef(_localRotMat, node.rotationQuaternion);
      node.rotationQuaternion.normalize();
      node.markAsDirty();
    };

    // Pivot magazine around the wrist joint so fingers stay glued to the mag
    _magOffsetVec.copyFrom(weaponRigNodes.magNode.absolutePosition).subtractInPlace(_wristPosBefore);
    Vector3.TransformNormalToRef(_magOffsetVec, _rotWorldMat, _magOffsetRot);
    _magOffsetRot.subtractInPlace(_magOffsetVec);
    if (weaponRigNodes.magNode.parent) {
      weaponRigNodes.magNode.parent.getWorldMatrix().invertToRef(_fumbleInvMat);
      Vector3.TransformNormalToRef(_magOffsetRot, _fumbleInvMat, _fumbleLocalDelta);
      weaponRigNodes.magNode.position.addInPlace(_fumbleLocalDelta);
    }

    applyWorldRotToNode(lWristNode);
    applyWorldRotToNode(weaponRigNodes.magNode);
  };

  const applySniperBoltPose = (
    phase01: number | null,
    overridePose?: { handW: number; lift: number; pull: number }
  ) => {
    if (!isSniper || !weaponRigNodes.boltNode || !weaponRigNodes.boltRearNode) {
      sniperBoltHandWeight = 0;
      sniperBoltLiftAmt = 0;
      sniperBoltPullAmt = 0;
      return;
    }
    if (phase01 === null && !overridePose) {
      weaponRigNodes.boltNode.rotationQuaternion = null;
      weaponRigNodes.boltNode.rotation.set(0, 0, 0);
      weaponRigNodes.boltNode.position.z = sniperBoltRestZ;
      weaponRigNodes.boltRearNode.position.z = sniperBoltRearRestZ;
      sniperBoltHandWeight = 0;
      sniperBoltLiftAmt = 0;
      sniperBoltPullAmt = 0;
      return;
    }

    let handW = 0;
    let lift = 0;
    let pull = 0;
    if (overridePose) {
      handW = Math.max(0, Math.min(1, overridePose.handW));
      lift = Math.max(0, Math.min(1, overridePose.lift));
      pull = Math.max(0, Math.min(1, overridePose.pull));
    } else if (phase01 !== null) {
      const p = Math.max(0, Math.min(1, phase01));
      handW = 1;
      if (p < 0.15) handW = smooth01Scalar(p / 0.15);
      else if (p > 0.85) handW = smooth01Scalar((1 - p) / 0.15);

      if (p >= 0.12 && p < 0.25) {
        lift = smooth01Scalar((p - 0.12) / 0.13);
      } else if (p >= 0.25 && p < 0.72) {
        lift = 1;
      } else if (p >= 0.72 && p < 0.85) {
        lift = 1 - smooth01Scalar((p - 0.72) / 0.13);
      }

      if (p >= 0.26 && p < 0.48) {
        pull = smooth01Scalar((p - 0.26) / 0.22);
      } else if (p >= 0.48 && p < 0.54) {
        pull = 1;
      } else if (p >= 0.54 && p < 0.71) {
        pull = 1 - smooth01Scalar((p - 0.54) / 0.17);
      }
    }

    sniperBoltHandWeight = handW;
    sniperBoltLiftAmt = lift;
    sniperBoltPullAmt = pull;
    weaponRigNodes.boltNode.rotationQuaternion = null;
    weaponRigNodes.boltNode.rotation.set(0, 0, -lift * 1.08);
    weaponRigNodes.boltNode.position.z = sniperBoltRestZ;
    weaponRigNodes.boltRearNode.position.z = sniperBoltRearRestZ - pull * 6.8;
    weaponRigNodes.boltRearNode.markAsDirty();
    weaponRigNodes.boltNode.markAsDirty();
  };

  const _slViewProj = new Matrix();
  const _slLocalPt = new Vector3();
  const _slWorldPt = new Vector3();
  const _slNdc = new Vector3();
  const cachedSlideRect = {
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    pullDirX: -0.82,
    pullDirY: 0.56,
  };

  const playAnim = (clip: FpAnimClip, loop?: boolean, speed = 1.0) => {
    if (weaponId === 'glock' && clip === 'fire') {
      triggerGlockBlowback();
      if (currentClip !== 'idle') {
        const idleRange = FP_CLIPS.glock.idle;
        currentClip = 'idle';
        clipLoop = true;
        clipElapsed = 0;
        clipDuration = Math.max(0.05, (idleRange.to - idleRange.from) / animFps);
        clipSpeed = 1.0;
        customReloadControlled = false;
        if (animGroup) {
          restoreShoulderRestPos();
          animGroup.stop();
          idlePhase = 0;
          animGroup.start(true, 1.0, idleRange.from, idleRange.to, false);
          animGroup.pause();
          animGroup.goToFrame(358);
        }
      }
      return;
    }
    const range = FP_CLIPS[weaponId][clip];
    const isLoop = loop ?? range.loop;
    currentClip = clip;
    clipLoop = isLoop;
    clipElapsed = 0;
    clipDuration = Math.max(0.05, (range.to - range.from) / animFps);
    clipSpeed = speed;
    customReloadControlled = clip === 'reload';
    if (weaponId === 'glock' && (clip === 'reload' || clip === 'draw')) {
      resetGlockBlowback();
    }
    if (clip !== 'reload') {
      magInspectWeight = 0;
      magInspectRigidWeight = 0;
      hasPendingHandMagDelta = false;
      shotgunReloadShellWeight = 0;
      shotgunReloadPortReach = 0;
      shotgunReloadChestReach = 0;
      shotgunReloadShellFlip01 = 0;
      shotgunReloadMissX = 0;
      shotgunReloadMissY = 0;
      shotgunReloadMissZ = 0;
      if (shotgunHandShellMesh) {
        shotgunHandShellMesh.isVisible = false;
        shotgunHandShellMesh.rotation.x = 0;
      }
    }
    if (weaponRigNodes.magMesh) weaponRigNodes.magMesh.isVisible = true;
    for (let i = 0; i < weaponRigNodes.bulletMeshes.length; i++) {
      weaponRigNodes.bulletMeshes[i].isVisible = true;
    }
    if (glockChamberBulletMesh) {
      glockChamberBulletMesh.isVisible = false;
    }
    if (weaponId === 'glock' && clip !== 'reload' && weaponRigNodes.slideNode && !glockBlowbackActive) {
      weaponRigNodes.slideNode.position.z = 7.91;
      weaponRigNodes.slideNode.markAsDirty();
      if (weaponRigNodes.slideCatchNode) {
        weaponRigNodes.slideCatchNode.position.y = 5.28;
        weaponRigNodes.slideCatchNode.markAsDirty();
      }
      if (weaponRigNodes.lidNode) {
        weaponRigNodes.lidNode.position.y = 7.7862;
        weaponRigNodes.lidNode.markAsDirty();
      }
    }
    if (animGroup) {
      restoreShoulderRestPos();
      animGroup.stop();
      if (clip === 'idle') {
        idlePhase = 0;
        const startFrame = isRifle ? 398 : 358;
        animGroup.start(true, 1.0, range.from, range.to, false);
        animGroup.pause();
        animGroup.goToFrame(startFrame);
      } else if (clip === 'reload') {
        animGroup.start(false, 1.0, range.from, range.to, false);
        animGroup.pause();
        animGroup.goToFrame(isShotgun ? 398 : range.from);
      } else {
        animGroup.start(isLoop, speed, range.from, range.to, false);
        animGroup.goToFrame(range.from);
      }
      if (canUntwistAkElbow) untwistLeftElbow();
      else if (canPoseGlockLeftHand) applyGlockLeftHandFlashlight();
    }
  };

  playAnim('draw', false, 1.0);

  // Clone weapon container materials once for FP rig so tunnel darkening never alters enemy weapons
  const fpMatCache = new Map<PBRMaterial, { mat: PBRMaterial; origEnv: number }>();
  const fpAllMeshes: AbstractMesh[] = [...fpMeshes, ...flashMesh.allMeshes];
  if (railClamp) fpAllMeshes.push(railClamp);
  if (shotgunHandShellMesh) fpAllMeshes.push(shotgunHandShellMesh);
  if (sniperScopeGlass) fpAllMeshes.push(sniperScopeGlass);
  if (sniperScopeFrontGlass) fpAllMeshes.push(sniperScopeFrontGlass);
  for (let i = 0; i < fpAllMeshes.length; i++) {
    fpMeshSet.add(fpAllMeshes[i]);
  }

  const syncScopeRttAttached = (attach: boolean) => {
    if (!sniperScopeRTT) return;
    if (attach && !scopeRttAttached) {
      if (!scene.customRenderTargets.includes(sniperScopeRTT)) {
        scene.customRenderTargets.push(sniperScopeRTT);
      }
      scopeRttAttached = true;
    } else if (!attach && scopeRttAttached) {
      const idx = scene.customRenderTargets.indexOf(sniperScopeRTT);
      if (idx >= 0) scene.customRenderTargets.splice(idx, 1);
      scopeRttAttached = false;
    }
  };
  for (let i = 0; i < fpMeshes.length; i++) {
    const orig = fpMeshes[i].material;
    if (!(orig instanceof PBRMaterial)) continue;
    let entry = fpMatCache.get(orig);
    if (!entry) {
      const cloned = orig.clone(`fpMat_${weaponId}_${fpMatCache.size}`);
      cloned.maxSimultaneousLights = 10;
      if (cloned.albedoTexture && cloned.albedoTexture !== orig.albedoTexture) cloned.albedoTexture.dispose();
      cloned.albedoTexture = orig.albedoTexture;
      if (cloned.bumpTexture && cloned.bumpTexture !== orig.bumpTexture) cloned.bumpTexture.dispose();
      cloned.bumpTexture = orig.bumpTexture;
      if (cloned.metallicTexture && cloned.metallicTexture !== orig.metallicTexture) cloned.metallicTexture.dispose();
      cloned.metallicTexture = orig.metallicTexture;
      if (cloned.ambientTexture && cloned.ambientTexture !== orig.ambientTexture) cloned.ambientTexture.dispose();
      cloned.ambientTexture = orig.ambientTexture;
      if (cloned.emissiveTexture && cloned.emissiveTexture !== orig.emissiveTexture) cloned.emissiveTexture.dispose();
      cloned.emissiveTexture = orig.emissiveTexture;
      if (cloned.opacityTexture && cloned.opacityTexture !== orig.opacityTexture) cloned.opacityTexture.dispose();
      cloned.opacityTexture = orig.opacityTexture;
      entry = { mat: cloned, origEnv: orig.environmentIntensity };
      fpMatCache.set(orig, entry);
    }
    fpMeshes[i].material = entry.mat;
  }
  const fpMatEntries = [
    ...Array.from(fpMatCache.values()),
    { mat: flashMesh.bodyMat, origEnv: flashMesh.bodyMat.environmentIntensity },
    { mat: flashMesh.bezelMat, origEnv: flashMesh.bezelMat.environmentIntensity },
    ...(shotgunHandShellMat
      ? [{ mat: shotgunHandShellMat, origEnv: shotgunHandShellMat.environmentIntensity }]
      : []),
  ];
  let fpOutdoorExcluded = false;
  let fpExclusionWorld: TrenchWorld | null = null;
  let fpRigHidden = false;

  const syncVisibilityEnabled = () => {
    const enabled = !fpRigHidden;
    for (let i = 0; i < fpAllMeshes.length; i++) {
      fpAllMeshes[i].setEnabled(enabled);
    }
    if (fpRigHidden) {
      syncScopeRttAttached(false);
    }
  };

  return {
    root,
    alignNode,
    weaponId,
    playAnim,
    setReloadPose(
      progress01: number | null,
      stress = 0.5,
      magHidden = false,
      showBullets = true,
      skipFumble = false,
      shotgunExtra?: {
        shellWeight: number;
        portReach: number;
        chestReach: number;
        shellFlip01: number;
        missX: number;
        missY: number;
        missZ: number;
        showHandShell: boolean;
        pumpPull: number;
      }
    ) {
      resetGlockBlowback();
      magInspectWeight = 0;
      magInspectRigidWeight = 0;
      hasPendingHandMagDelta = false;
      if (glockChamberBulletMesh) {
        glockChamberBulletMesh.isVisible = false;
      }
      if (weaponRigNodes.magMesh) {
        weaponRigNodes.magMesh.isVisible = !magHidden;
      }
      for (let i = 0; i < weaponRigNodes.bulletMeshes.length; i++) {
        weaponRigNodes.bulletMeshes[i].isVisible = !magHidden && showBullets;
      }
      if (progress01 === null || !animGroup || currentClip !== 'reload') {
        customReloadControlled = false;
        sniperMagPalmWeight = 0;
        sniperMagSlapOffset = 0;
        shotgunReloadShellWeight = 0;
        shotgunReloadPortReach = 0;
        shotgunReloadChestReach = 0;
        shotgunReloadShellFlip01 = 0;
        shotgunReloadMissX = 0;
        shotgunReloadMissY = 0;
        shotgunReloadMissZ = 0;
        shotgunPumpPull01 = 0;
        if (shotgunHandShellMesh) {
          shotgunHandShellMesh.isVisible = false;
          shotgunHandShellMesh.rotation.x = 0;
        }
        if (isSniper && weaponRigNodes.magNode) {
          weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
          weaponRigNodes.magNode.rotationQuaternion = null;
          weaponRigNodes.magNode.rotation.set(0, 0, 0);
        }
        if (isSniper) {
          applySniperBoltPose(null);
        }
        return;
      }
      customReloadControlled = true;
      const t = Math.max(0, Math.min(1, progress01));
      if (isShotgun) {
        shotgunReloadShellWeight = shotgunExtra?.shellWeight ?? 0;
        shotgunReloadPortReach = shotgunExtra?.portReach ?? 0;
        shotgunReloadChestReach = shotgunExtra?.chestReach ?? 0;
        shotgunReloadShellFlip01 = shotgunExtra?.shellFlip01 ?? 0;
        shotgunReloadMissX = shotgunExtra?.missX ?? 0;
        shotgunReloadMissY = shotgunExtra?.missY ?? 0;
        shotgunReloadMissZ = shotgunExtra?.missZ ?? 0;
        shotgunPumpPull01 = shotgunExtra?.pumpPull ?? 0;
        if (shotgunHandShellMesh) {
          shotgunHandShellMesh.isVisible = Boolean(shotgunExtra?.showHandShell) && !fpRigHidden;
          shotgunHandShellMesh.rotation.x = shotgunReloadShellFlip01 * Math.PI;
        }
      } else {
        shotgunReloadShellWeight = 0;
        shotgunReloadPortReach = 0;
        shotgunReloadChestReach = 0;
        shotgunReloadShellFlip01 = 0;
        shotgunReloadMissX = 0;
        shotgunReloadMissY = 0;
        shotgunReloadMissZ = 0;
        if (shotgunHandShellMesh) {
          shotgunHandShellMesh.isVisible = false;
          shotgunHandShellMesh.rotation.x = 0;
        }
      }
      const frame = isShotgun
        ? 398
        : isSniper
          ? t <= 0.618
            ? evalCurve(t, SNIPER_MAG_CURVE)
            : evalCurve(t, SNIPER_RELOAD_RET_CURVE)
          : weaponId === 'ak'
            ? evalCurve(t, AK_RELOAD_CURVE)
            : evalCurve(t, skipFumble ? GLOCK_MAGCHECK_PUTBACK_CURVE : GLOCK_RELOAD_CURVE);

      restoreShoulderRestPos();
      animGroup.goToFrame(frame);

      if (isSniper) {
        if (t >= 0.42 && t < 0.464) {
          sniperMagPalmWeight = smooth01Scalar((t - 0.42) / 0.044);
        } else if (t >= 0.464 && t <= 0.618) {
          sniperMagPalmWeight = 1;
        } else if (t > 0.618 && t < 0.668) {
          sniperMagPalmWeight = 1 - smooth01Scalar((t - 0.618) / 0.05);
        } else {
          sniperMagPalmWeight = 0;
        }

        if (t >= 0.525 && t < 0.574) {
          sniperMagSlapOffset = -0.058 * smooth01Scalar((t - 0.525) / 0.049);
        } else if (t >= 0.574 && t < 0.596) {
          sniperMagSlapOffset = -0.058 + 0.06 * smooth01Scalar((t - 0.574) / 0.022);
        } else if (t >= 0.596 && t < 0.618) {
          sniperMagSlapOffset = 0.002 * (1 - smooth01Scalar((t - 0.596) / 0.022));
        } else if (t >= 0.618 && t < 0.668) {
          sniperMagSlapOffset = -0.032 * smooth01Scalar((t - 0.618) / 0.05);
        } else {
          sniperMagSlapOffset = 0;
        }
      } else {
        sniperMagPalmWeight = 0;
        sniperMagSlapOffset = 0;
      }

      // Attach real sniper .308 mag + brass cartridge cleanly into the left hand during drop, pouch draw, showcase & insertion, then lock into receiver before slap & bolt cycle
      if (isSniper && weaponRigNodes.magNode) {
        let magHandWeight = 0;
        if (t >= 0.035 && t < 0.085) {
          magHandWeight = smooth01Scalar((t - 0.035) / 0.05);
        } else if (t >= 0.085 && t <= 0.448) {
          magHandWeight = 1;
        } else if (t > 0.448 && t <= 0.478) {
          magHandWeight = 1 - smooth01Scalar((t - 0.448) / 0.03);
        }

        if (magHandWeight > 0.001 && weaponRigNodes.akRefMagNode && weaponRigNodes.akRefMagMesh && weaponRigNodes.magMesh && weaponRigNodes.magNode.parent) {
          root.computeWorldMatrix(true);
          weaponRigNodes.akRefMagNode.computeWorldMatrix(true);
          weaponRigNodes.akRefMagMesh.computeWorldMatrix(true);
          const akRotQ = weaponRigNodes.akRefMagNode.rotationQuaternion ?? _snMagRestRot;
          Quaternion.SlerpToRef(_snMagRestRot, akRotQ, magHandWeight, _snMagTargetRot);
          if (!weaponRigNodes.magNode.rotationQuaternion) {
            weaponRigNodes.magNode.rotationQuaternion = _snMagTargetRot.clone();
          } else {
            weaponRigNodes.magNode.rotationQuaternion.copyFrom(_snMagTargetRot);
          }
          weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
          weaponRigNodes.magNode.markAsDirty();
          weaponRigNodes.magNode.computeWorldMatrix(true);
          weaponRigNodes.magMesh.computeWorldMatrix(true);

          Vector3.TransformCoordinatesToRef(akRefMagLocalCenter, weaponRigNodes.akRefMagMesh.getWorldMatrix(), _snAkCenterW);
          // Raise sniper mag slightly inside palm during showcase so the .308 brass cartridge sits clearly above the fingers
          const inspectLift =
            t >= 0.365 && t <= 0.448
              ? Math.sin(((t - 0.365) / 0.083) * Math.PI) * 0.011
              : 0;
          if (inspectLift > 1e-4) {
            Vector3.TransformNormalToRef(Vector3.Up(), weaponRigNodes.magNode.getWorldMatrix(), _snMagUpW);
            if (_snMagUpW.lengthSquared() > 1e-6) {
              _snMagUpW.normalize();
              _snAkCenterW.addInPlace(_snMagUpW.scale(inspectLift));
            }
          }

          Vector3.TransformCoordinatesToRef(magLocalCenter, weaponRigNodes.magMesh.getWorldMatrix(), _snCenterW);
          _snAkCenterW.subtractToRef(_snCenterW, _snDeltaW);
          weaponRigNodes.magNode.parent.computeWorldMatrix(true);
          weaponRigNodes.magNode.parent.getWorldMatrix().invertToRef(_snParentInv);
          Vector3.TransformNormalToRef(_snDeltaW, _snParentInv, _snDeltaL);
          weaponRigNodes.magNode.position.set(
            sniperMagRestPos.x + _snDeltaL.x * magHandWeight,
            sniperMagRestPos.y + _snDeltaL.y * magHandWeight,
            sniperMagRestPos.z + _snDeltaL.z * magHandWeight
          );
          weaponRigNodes.magNode.markAsDirty();
          weaponRigNodes.magNode.computeWorldMatrix(true);
        } else {
          weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
          weaponRigNodes.magNode.rotationQuaternion = null;
          weaponRigNodes.magNode.rotation.set(0, 0, 0);
          weaponRigNodes.magNode.markAsDirty();
        }

        if (t >= 0.708 && t <= 0.968) {
          let boltHandW = 1;
          if (t < 0.738) boltHandW = smooth01Scalar((t - 0.708) / 0.030);
          else if (t > 0.908) boltHandW = 1 - smooth01Scalar((t - 0.908) / 0.060);

          let boltLift = 0;
          if (t >= 0.728 && t < 0.754) {
            boltLift = smooth01Scalar((t - 0.728) / 0.026);
          } else if (t >= 0.754 && t < 0.885) {
            boltLift = 1;
          } else if (t >= 0.885 && t < 0.906) {
            boltLift = 1 - smooth01Scalar((t - 0.885) / 0.021);
          }

          let boltPull = 0;
          if (t >= 0.782 && t < 0.832) {
            boltPull = smooth01Scalar((t - 0.782) / 0.050);
          } else if (t >= 0.832 && t < 0.858) {
            boltPull = 1;
          } else if (t >= 0.858 && t < 0.878) {
            boltPull = 1 - smooth01Scalar((t - 0.858) / 0.020);
          }

          applySniperBoltPose(null, { handW: boltHandW, lift: boltLift, pull: boltPull });
        } else {
          applySniperBoltPose(null);
        }
      }

      // Keep Glock slide closed until the left hand grips & pulls it (0.880..0.912) and slams it forward (0.938..0.958)
      if (weaponId === 'glock' && weaponRigNodes.slideNode) {
        let slideZ = 7.91;
        let catchY = 5.28;
        if (t >= 0.880 && t < 0.912) {
          const u = smooth01Scalar((t - 0.880) / 0.032);
          slideZ = 7.91 + (2.046 - 7.91) * u;
          catchY = 5.28 + (5.525 - 5.28) * u;
        } else if (t >= 0.912 && t < 0.938) {
          slideZ = 2.046;
          catchY = 5.525;
        } else if (t >= 0.938 && t <= 0.958) {
          const u = smooth01Scalar((t - 0.938) / 0.020);
          slideZ = 2.046 + (7.91 - 2.046) * u;
          catchY = 5.525 + (5.28 - 5.525) * u;
        }
        weaponRigNodes.slideNode.position.z = slideZ;
        weaponRigNodes.slideNode.markAsDirty();
        if (weaponRigNodes.slideCatchNode) {
          weaponRigNodes.slideCatchNode.position.y = catchY;
          weaponRigNodes.slideCatchNode.markAsDirty();
        }
      }

      // 1) Loaded-magazine showcase / inspection (deferred post-IK so shoulders/IK never fight the hand+mag pose):
      // - AK: lifts & angles fresh 5.45 mag with visible brass rounds next to sideways-turned rifle (0.281..0.444)
      // - Sniper: lifts & angles fresh .308 mag cleanly into bodycam frame before sliding straight into magwell (0.365..0.448)
      // - Glock: brings fresh 9mm mag clearly up into bodycam view & tilts bullets toward camera ("olha para a munição") before trying to insert
      if (weaponId === 'ak' && t >= 0.281 && t <= 0.444) {
        const u = (t - 0.281) / (0.444 - 0.281);
        const env = Math.sin(u * Math.PI);
        hasPendingHandMagDelta = true;
        pendingHandMagDelta.dx = -0.014 * env;
        pendingHandMagDelta.dy = 0.022 * env;
        pendingHandMagDelta.dz = -0.020 * env;
        pendingHandMagDelta.pitch = -0.08 * env;
        pendingHandMagDelta.yaw = 0.055 * env;
        pendingHandMagDelta.roll = 0.045 * env;
      } else if (isSniper && t >= 0.365 && t <= 0.448) {
        const u = (t - 0.365) / (0.448 - 0.365);
        const env = Math.sin(u * Math.PI);
        hasPendingHandMagDelta = true;
        pendingHandMagDelta.dx = -0.012 * env;
        pendingHandMagDelta.dy = 0.020 * env;
        pendingHandMagDelta.dz = -0.018 * env;
        pendingHandMagDelta.pitch = -0.07 * env;
        pendingHandMagDelta.yaw = 0.050 * env;
        pendingHandMagDelta.roll = 0.040 * env;
      } else if (weaponId === 'glock' && t >= 0.29 && t <= 0.51) {
        const u = (t - 0.29) / (0.51 - 0.29);
        const sIn = Math.min(1, u / 0.28);
        const sOut = Math.min(1, (1 - u) / 0.24);
        const smooth = (x: number) => x * x * (3 - 2 * x);
        const plateau = smooth(sIn) * smooth(sOut);
        hasPendingHandMagDelta = true;
        pendingHandMagDelta.dx = -0.026 * plateau;
        pendingHandMagDelta.dy = 0.062 * plateau;
        pendingHandMagDelta.dz = -0.052 * plateau;
        pendingHandMagDelta.pitch = -0.38 * plateau;
        pendingHandMagDelta.yaw = 0.28 * plateau;
        pendingHandMagDelta.roll = 0.18 * plateau;
      }

      // 2) Physical lateral/fore-aft/rotational rim-miss jitter under combat pressure
      // Glock: unmistakable nervous misses around the magwell hole after checking ammo (skipped on calm mag-check put-back)
      if (weaponId === 'glock' && !skipFumble) {
        const fumbleStart = 0.52;
        const fumbleEnd = 0.74;
        if (t >= fumbleStart && t <= fumbleEnd) {
          const u = (t - fumbleStart) / (fumbleEnd - fumbleStart);
          const env = Math.sin(u * Math.PI);
          const stressMul = 0.78 + 0.50 * Math.min(1, stress);
          const ampScale = stressMul * env;

          const missLateral =
            (Math.sin(u * Math.PI * 3.2) * 0.020 + Math.sin(u * 48.0) * 0.0042) * ampScale;
          const missForeAft =
            (Math.cos(u * Math.PI * 2.8) * 0.017 + Math.cos(u * 39.0) * 0.0036) * ampScale;
          const missVert =
            (Math.sin(u * 54.0) * 0.0035 - Math.abs(Math.sin(u * Math.PI * 3.0)) * 0.0065) * ampScale;
          const wobblePitch = Math.cos(u * Math.PI * 2.7) * 0.08 * ampScale;
          const wobbleYaw = Math.sin(u * Math.PI * 3.1) * 0.09 * ampScale;
          const wobbleRoll = Math.sin(u * Math.PI * 3.5 + 0.6) * 0.11 * ampScale;
          hasPendingHandMagDelta = true;
          pendingHandMagDelta.dx = missLateral;
          pendingHandMagDelta.dy = missVert;
          pendingHandMagDelta.dz = missForeAft;
          pendingHandMagDelta.pitch = wobblePitch;
          pendingHandMagDelta.yaw = wobbleYaw;
          pendingHandMagDelta.roll = wobbleRoll;
        }
      }

      if (canUntwistAkElbow) untwistLeftElbow();
    },
    setMagCheckPose(progress01: number | null, showBullets = true, breathPhase = 0) {
      resetGlockBlowback();
      hasPendingHandMagDelta = false;
      magInspectWeight = 0;
      magInspectRigidWeight = 0;
      magInspectBreath = breathPhase;
      shotgunReloadShellWeight = 0;
      shotgunReloadPortReach = 0;
      shotgunReloadChestReach = 0;
      shotgunReloadShellFlip01 = 0;
      shotgunReloadMissX = 0;
      shotgunReloadMissY = 0;
      shotgunReloadMissZ = 0;
      if (shotgunHandShellMesh) {
        shotgunHandShellMesh.isVisible = false;
        shotgunHandShellMesh.rotation.x = 0;
      }
      if (glockChamberBulletMesh) {
        glockChamberBulletMesh.isVisible = false;
      }
      if (weaponRigNodes.magMesh) {
        weaponRigNodes.magMesh.isVisible = true;
      }
      if (progress01 === null || !animGroup || currentClip !== 'reload') {
        for (let i = 0; i < weaponRigNodes.bulletMeshes.length; i++) {
          weaponRigNodes.bulletMeshes[i].isVisible = true;
        }
        customReloadControlled = false;
        sniperMagPalmWeight = 0;
        sniperMagSlapOffset = 0;
        if (isSniper && weaponRigNodes.magNode) {
          weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
          weaponRigNodes.magNode.rotationQuaternion = null;
          weaponRigNodes.magNode.rotation.set(0, 0, 0);
        }
        if (isSniper) {
          applySniperBoltPose(null);
        }
        return;
      }

      for (let i = 0; i < weaponRigNodes.bulletMeshes.length; i++) {
        weaponRigNodes.bulletMeshes[i].isVisible = showBullets;
      }
      customReloadControlled = true;
      const t = Math.max(0, Math.min(1, progress01));
      restoreShoulderRestPos();

      if (weaponId === 'ak') {
        sniperMagPalmWeight = 0;
        sniperMagSlapOffset = 0;
        // Pull AK mag cleanly out of receiver and raise straight to frame 86 (matches setReloadPose at rT=0.367)
        const frame = evalCurve(t, [
          [0.0, 16],
          [0.14, 36],
          [0.24, 44],
          [0.40, 54],
          [0.56, 62],
          [1.0, 86],
        ]);
        animGroup.goToFrame(frame);

        if (t >= 0.56) {
          const inspectEnvAtHandoff = Math.sin(((0.367 - 0.281) / (0.444 - 0.281)) * Math.PI);
          const u = smooth01Scalar((t - 0.56) / 0.44) * inspectEnvAtHandoff;
          hasPendingHandMagDelta = true;
          pendingHandMagDelta.dx = -0.014 * u;
          pendingHandMagDelta.dy = 0.022 * u;
          pendingHandMagDelta.dz = -0.020 * u;
          pendingHandMagDelta.pitch = -0.08 * u;
          pendingHandMagDelta.yaw = 0.055 * u;
          pendingHandMagDelta.roll = 0.045 * u;
        }
      } else if (isSniper) {
        sniperMagPalmWeight = 0;
        sniperMagSlapOffset = 0;
        applySniperBoltPose(null);
        if (t < 0.22) {
          const frame = evalCurve(t, [
            [0.0, 16],
            [0.14, 44],
            [0.22, 54],
          ]);
          animGroup.goToFrame(frame);
        } else {
          // Smoothly lift .308 mag directly from below receiver (54) to frame 86 (matches setReloadPose at rT=0.415)
          goToBlendedFrames(54, 86, (t - 0.22) / 0.78);
        }

        const magHandWeight = t >= 0.14 ? smooth01Scalar((t - 0.14) / 0.20) : 0;
        if (
          weaponRigNodes.magNode &&
          magHandWeight > 0.001 &&
          weaponRigNodes.akRefMagNode &&
          weaponRigNodes.akRefMagMesh &&
          weaponRigNodes.magMesh &&
          weaponRigNodes.magNode.parent
        ) {
          root.computeWorldMatrix(true);
          weaponRigNodes.akRefMagNode.computeWorldMatrix(true);
          weaponRigNodes.akRefMagMesh.computeWorldMatrix(true);
          const akRotQ = weaponRigNodes.akRefMagNode.rotationQuaternion ?? _snMagRestRot;
          Quaternion.SlerpToRef(_snMagRestRot, akRotQ, magHandWeight, _snMagTargetRot);
          if (!weaponRigNodes.magNode.rotationQuaternion) {
            weaponRigNodes.magNode.rotationQuaternion = _snMagTargetRot.clone();
          } else {
            weaponRigNodes.magNode.rotationQuaternion.copyFrom(_snMagTargetRot);
          }
          weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
          weaponRigNodes.magNode.markAsDirty();
          weaponRigNodes.magNode.computeWorldMatrix(true);
          weaponRigNodes.magMesh.computeWorldMatrix(true);

          Vector3.TransformCoordinatesToRef(
            akRefMagLocalCenter,
            weaponRigNodes.akRefMagMesh.getWorldMatrix(),
            _snAkCenterW
          );
          const inspectLiftAtHandoff =
            Math.sin(((0.415 - 0.365) / 0.083) * Math.PI) * 0.011;
          const inspectLift =
            t >= 0.56 ? smooth01Scalar((t - 0.56) / 0.44) * inspectLiftAtHandoff : 0;
          if (inspectLift > 1e-4) {
            Vector3.TransformNormalToRef(Vector3.Up(), weaponRigNodes.magNode.getWorldMatrix(), _snMagUpW);
            if (_snMagUpW.lengthSquared() > 1e-6) {
              _snMagUpW.normalize();
              _snAkCenterW.addInPlace(_snMagUpW.scale(inspectLift));
            }
          }

          Vector3.TransformCoordinatesToRef(magLocalCenter, weaponRigNodes.magMesh.getWorldMatrix(), _snCenterW);
          _snAkCenterW.subtractToRef(_snCenterW, _snDeltaW);
          weaponRigNodes.magNode.parent.computeWorldMatrix(true);
          weaponRigNodes.magNode.parent.getWorldMatrix().invertToRef(_snParentInv);
          Vector3.TransformNormalToRef(_snDeltaW, _snParentInv, _snDeltaL);
          weaponRigNodes.magNode.position.set(
            sniperMagRestPos.x + _snDeltaL.x * magHandWeight,
            sniperMagRestPos.y + _snDeltaL.y * magHandWeight,
            sniperMagRestPos.z + _snDeltaL.z * magHandWeight
          );
          weaponRigNodes.magNode.markAsDirty();
          weaponRigNodes.magNode.computeWorldMatrix(true);
        } else if (weaponRigNodes.magNode) {
          weaponRigNodes.magNode.position.copyFrom(sniperMagRestPos);
          weaponRigNodes.magNode.rotationQuaternion = null;
          weaponRigNodes.magNode.rotation.set(0, 0, 0);
          weaponRigNodes.magNode.markAsDirty();
        }

        if (t >= 0.56) {
          const inspectEnvAtHandoff = Math.sin(((0.415 - 0.365) / 0.083) * Math.PI);
          const u = smooth01Scalar((t - 0.56) / 0.44) * inspectEnvAtHandoff;
          hasPendingHandMagDelta = true;
          pendingHandMagDelta.dx = -0.012 * u;
          pendingHandMagDelta.dy = 0.020 * u;
          pendingHandMagDelta.dz = -0.018 * u;
          pendingHandMagDelta.pitch = -0.07 * u;
          pendingHandMagDelta.yaw = 0.050 * u;
          pendingHandMagDelta.roll = 0.040 * u;
        }
      } else {
        sniperMagPalmWeight = 0;
        sniperMagSlapOffset = 0;
        // Pull Glock 9mm mag smoothly up to frame 63.5 (matches setReloadPose at rT=0.430)
        if (t < 0.26) {
          const frame = evalCurve(t, [
            [0.0, 18],
            [0.26, 30],
          ]);
          animGroup.goToFrame(frame);
        } else if (t < 0.50) {
          goToBlendedFrames(30, 86, (t - 0.26) / 0.24);
        } else {
          const frame = evalCurve(t, [
            [0.50, 86],
            [0.74, 72.8],
            [1.0, 63.5],
          ]);
          animGroup.goToFrame(frame);
        }

        if (t >= 0.58) {
          const u = smooth01Scalar((t - 0.58) / 0.42);
          hasPendingHandMagDelta = true;
          pendingHandMagDelta.dx = -0.026 * u;
          pendingHandMagDelta.dy = 0.062 * u;
          pendingHandMagDelta.dz = -0.052 * u;
          pendingHandMagDelta.pitch = -0.38 * u;
          pendingHandMagDelta.yaw = 0.28 * u;
          pendingHandMagDelta.roll = 0.18 * u;
        }

        if (weaponRigNodes.slideNode) {
          weaponRigNodes.slideNode.position.z = 7.91;
          weaponRigNodes.slideNode.markAsDirty();
          if (weaponRigNodes.slideCatchNode) {
            weaponRigNodes.slideCatchNode.position.y = 5.28;
            weaponRigNodes.slideCatchNode.markAsDirty();
          }
        }
      }

      if (canUntwistAkElbow) untwistLeftElbow();
    },
    setSlidePullPose(
      grabBlend: number | null,
      pull01 = 0,
      bulletState?: { mode: 'hidden' | 'chamber' | 'feed'; feedFrac: number; hasMagAmmo: boolean }
    ) {
      if (weaponId !== 'glock') return;
      resetGlockBlowback();
      hasPendingHandMagDelta = false;
      magInspectWeight = 0;
      magInspectRigidWeight = 0;
      if (weaponRigNodes.magMesh) {
        weaponRigNodes.magMesh.isVisible = true;
      }
      const hasMag = bulletState ? bulletState.hasMagAmmo : true;
      for (let i = 0; i < weaponRigNodes.bulletMeshes.length; i++) {
        weaponRigNodes.bulletMeshes[i].isVisible = hasMag;
      }
      if (grabBlend === null || !animGroup) {
        customReloadControlled = false;
        if (glockChamberBulletMesh) {
          glockChamberBulletMesh.isVisible = false;
        }
        if (weaponRigNodes.slideNode) {
          weaponRigNodes.slideNode.position.z = 7.91;
          weaponRigNodes.slideNode.markAsDirty();
        }
        if (weaponRigNodes.slideCatchNode) {
          weaponRigNodes.slideCatchNode.position.y = 5.28;
          weaponRigNodes.slideCatchNode.markAsDirty();
        }
        return;
      }
      if (currentClip !== 'reload') {
        playAnim('reload', false, 1.0);
      }
      customReloadControlled = true;
      const gb = Math.max(0, Math.min(1, grabBlend));
      const pull = Math.max(0, Math.min(1, pull01));
      const sb = smooth01Scalar(gb);
      restoreShoulderRestPos();
      goToBlendedFrames(358, 110, gb);

      for (let i = 0; i < glockIdleLockTransforms.length; i++) {
        const entry = glockIdleLockTransforms[i];
        entry.node.position.copyFrom(entry.pos);
        if (entry.rot && entry.node.rotationQuaternion) {
          entry.node.rotationQuaternion.copyFrom(entry.rot);
        }
        entry.node.markAsDirty();
      }
      if (lArmNode && glockLArmPos358 && glockLArmSlidePos) {
        Vector3.LerpToRef(glockLArmPos358, glockLArmSlidePos, sb, _glockSlidePosTmp);
        _glockSlidePosTmp.z += (7.91 - 2.046) * (1 - pull) * sb;
        lArmNode.position.copyFrom(_glockSlidePosTmp);
        if (glockLArmRot358 && glockLArmSlideRot && lArmNode.rotationQuaternion) {
          Quaternion.SlerpToRef(glockLArmRot358, glockLArmSlideRot, sb, lArmNode.rotationQuaternion);
        }
        lArmNode.markAsDirty();
      }

      if (weaponRigNodes.slideNode) {
        weaponRigNodes.slideNode.position.z = 7.91 + (2.046 - 7.91) * pull;
        weaponRigNodes.slideNode.markAsDirty();
      }
      if (weaponRigNodes.slideCatchNode) {
        weaponRigNodes.slideCatchNode.position.y = 5.28 + (5.525 - 5.28) * pull;
        weaponRigNodes.slideCatchNode.markAsDirty();
      }

      if (glockChamberBulletNode && glockChamberBulletMesh) {
        if (!bulletState || bulletState.mode === 'hidden' || pull < 0.04) {
          glockChamberBulletMesh.isVisible = false;
        } else if (bulletState.mode === 'chamber') {
          glockChamberBulletMesh.isVisible = true;
          const extractZ = 5.05 - 2.55 * pull;
          const tiltPull = Math.max(0, Math.min(1, (pull - 0.12) / 0.65));
          glockChamberBulletNode.position.set(-0.18 * tiltPull, 7.46 + 0.14 * tiltPull, extractZ);
          glockChamberBulletNode.rotation.set(-0.04 * tiltPull, -0.09 * tiltPull, -0.10 * tiltPull);
          glockChamberBulletNode.markAsDirty();
        } else {
          glockChamberBulletMesh.isVisible = true;
          const ff = Math.max(0, Math.min(1, bulletState.feedFrac));
          const fSmooth = ff * ff * (3 - 2 * ff);
          const feedZ = 2.60 + fSmooth * (5.05 - 2.60);
          const feedY = 5.95 + fSmooth * (7.46 - 5.95);
          const feedRx = -0.34 * (1 - Math.pow(fSmooth, 1.25));
          glockChamberBulletNode.position.set(-0.08 * (1 - fSmooth), feedY, feedZ);
          glockChamberBulletNode.rotation.set(feedRx, 0, 0);
          glockChamberBulletNode.markAsDirty();
        }
      }
    },
    getGlockSlideScreenRect(camera: Camera, lensDistortion: number) {
      if (weaponId !== 'glock' || !weaponRigNodes.slideNode || fpRigHidden) return null;
      root.computeWorldMatrix(true);
      weaponRigNodes.slideNode.computeWorldMatrix(true);
      const wm = weaponRigNodes.slideNode.getWorldMatrix();
      const engine = scene.getEngine();
      const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
      const kDistort = lensDistortion * 1.45;
      const edgeScale = 1 / (1 + kDistort * (0.25 * aspect * aspect + 0.25) * 0.42);
      camera.computeWorldMatrix();
      camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(), _slViewProj);

      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      const hx = 2.05;
      const hy = 3.05;
      const hz = 12.8;
      for (let ix = -1; ix <= 1; ix += 2) {
        for (let iy = -1; iy <= 1; iy += 2) {
          for (let iz = -1; iz <= 1; iz += 2) {
            _slLocalPt.set(ix * hx, iy * hy, iz * hz);
            Vector3.TransformCoordinatesToRef(_slLocalPt, wm, _slWorldPt);
            const pt = projectWorldToDistortedHtmlPoint(
              _slWorldPt,
              _slViewProj,
              aspect,
              kDistort,
              edgeScale,
              _slNdc
            );
            if (_slNdc.z > 1) continue;
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > maxY) maxY = pt.y;
          }
        }
      }
      if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;

      _slLocalPt.set(0, 0, 0);
      Vector3.TransformCoordinatesToRef(_slLocalPt, wm, _slWorldPt);
      const pFront = projectWorldToDistortedHtmlPoint(
        _slWorldPt,
        _slViewProj,
        aspect,
        kDistort,
        edgeScale,
        _slNdc
      );
      _slLocalPt.set(0, 0, -10);
      Vector3.TransformCoordinatesToRef(_slLocalPt, wm, _slWorldPt);
      const pBack = projectWorldToDistortedHtmlPoint(
        _slWorldPt,
        _slViewProj,
        aspect,
        kDistort,
        edgeScale,
        _slNdc
      );
      const dx = pBack.x - pFront.x;
      const dy = pBack.y - pFront.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-4) {
        cachedSlideRect.pullDirX = dx / len;
        cachedSlideRect.pullDirY = dy / len;
      } else {
        cachedSlideRect.pullDirX = -0.82;
        cachedSlideRect.pullDirY = 0.56;
      }
      cachedSlideRect.minX = Math.max(0, minX - 0.028);
      cachedSlideRect.maxX = Math.min(1, maxX + 0.028);
      cachedSlideRect.minY = Math.max(0, minY - 0.032);
      cachedSlideRect.maxY = Math.min(1, maxY + 0.032);
      return cachedSlideRect;
    },
    getMagazineWorldPose(outPos: Vector3, outRot: Quaternion): boolean {
      const m = weaponRigNodes.magMesh;
      if (!m) return false;
      m.computeWorldMatrix(true);
      const wm = m.getWorldMatrix();
      Vector3.TransformCoordinatesToRef(magLocalCenter, wm, outPos);
      wm.decompose(_magWorldScale, _magWorldRot, _magWorldPos);
      outRot.copyFrom(_magWorldRot);
      return true;
    },
    getMagazineTopWorldPos(outPos: Vector3, camUp: Vector3): boolean {
      const m = weaponRigNodes.magMesh;
      if (!m) return false;
      m.computeWorldMatrix(true);
      const wm = m.getWorldMatrix();
      Vector3.TransformCoordinatesToRef(magLocalCenter, wm, outPos);
      Vector3.TransformNormalToRef(Vector3.Right(), wm, _magAxisX);
      Vector3.TransformNormalToRef(Vector3.Up(), wm, _magAxisY);
      Vector3.TransformNormalToRef(Vector3.Forward(), wm, _magAxisZ);
      const upExtent =
        Math.abs(Vector3.Dot(_magAxisX, camUp)) * magLocalHalfExt.x +
        Math.abs(Vector3.Dot(_magAxisY, camUp)) * magLocalHalfExt.y +
        Math.abs(Vector3.Dot(_magAxisZ, camUp)) * magLocalHalfExt.z;
      outPos.addInPlaceFromFloats(
        camUp.x * (upExtent + 0.012),
        camUp.y * (upExtent + 0.012),
        camUp.z * (upExtent + 0.012)
      );
      return true;
    },
    spawnDroppedEmptyMag(seq: number, persistentMat?: PBRMaterial | null) {
      const m = weaponRigNodes.magMesh;
      if (!m || !(m instanceof Mesh)) return null;
      m.computeWorldMatrix(true);
      const wm = m.getWorldMatrix();
      Vector3.TransformCoordinatesToRef(magLocalCenter, wm, _magWorldPos);
      wm.decompose(_magWorldScale, _magWorldRot, _fumbleDeltaWorld);

      const pivot = new TransformNode(`droppedMagPivot_${weaponId}_${seq}`, scene);
      pivot.position.copyFrom(_magWorldPos);
      pivot.rotationQuaternion = _magWorldRot.clone();

      const mirror = new TransformNode(`droppedMagMirror_${weaponId}_${seq}`, scene);
      mirror.parent = pivot;
      const groundMagScale = isRifle ? 1.30 : 1.42;
      mirror.scaling.copyFrom(_magWorldScale).scaleInPlace(groundMagScale);

      const clone = m.clone(`droppedMagMesh_${weaponId}_${seq}`, mirror, true);
      if (!clone) {
        mirror.dispose();
        pivot.dispose();
        return null;
      }
      clone.isPickable = false;
      clone.isVisible = true;
      clone.receiveShadows = true;
      clone.alwaysSelectAsActiveMesh = false;
      clone.rotationQuaternion = null;
      clone.rotation.set(0, 0, 0);
      clone.scaling.set(1, 1, 1);
      clone.position.set(-magLocalCenter.x, -magLocalCenter.y, -magLocalCenter.z);
      if (persistentMat) {
        clone.material = persistentMat;
      } else if (magSourceMat) {
        clone.material = magSourceMat;
      }
      return {
        pivot,
        meshes: [clone],
        halfThick: magHalfThick * groundMagScale,
        startPos: _magWorldPos.clone(),
        startRot: _magWorldRot.clone(),
        sourceMat: magSourceMat,
      };
    },
    setDeviceMode(mode: TacticalDeviceMode, animateSwap = false) {
      if (!animateSwap) {
        currentDeviceMode = mode;
        pendingDeviceMode = mode;
        deviceSwapTimer = 0;
        return;
      }
      if (mode !== pendingDeviceMode || deviceSwapTimer <= 0) {
        pendingDeviceMode = mode;
        deviceSwapTimer = DEVICE_SWAP_DURATION;
      }
    },
    getSwapMotion(): number {
      if (deviceSwapTimer <= 0) return 0;
      const p = 1 - deviceSwapTimer / DEVICE_SWAP_DURATION;
      return Math.sin(p * Math.PI);
    },
    setCameraAdjustProgress(progress01: number | null) {
      cameraAdjustProgress = progress01;
    },
    setShotgunPumpProgress(pull01: number | null) {
      if (!isShotgun) return;
      shotgunPumpPull01 = pull01 === null ? 0 : Math.max(0, Math.min(1, pull01));
    },
    setBoltCycleProgress(
      progress01: number | null,
      overridePose?: { handW: number; lift: number; pull: number }
    ) {
      if (!isSniper) return;
      applySniperBoltPose(progress01, overridePose);
    },
    setScopeFade(fade01: number) {
      if (sniperScopeShaderMat) {
        sniperScopeShaderMat.setFloat('uAimBlend', Math.max(0, Math.min(1, fade01)));
      }
      if (fade01 <= 0.03) {
        syncScopeRttAttached(false);
      }
    },
    setGraphicsQuality(quality: GraphicsQuality) {
      currentScopeQuality = quality;
      const nextSize = getScopeRtSize(quality);
      if (sniperScopeRTT && nextSize !== currentScopeRtSize) {
        currentScopeRtSize = nextSize;
        sniperScopeRTT.resize({ width: nextSize, height: nextSize });
      }
    },
    updateSniperScopeOptic(camera: Camera, aimBlend: number, irMode: boolean, lightFactor: number) {
      if (!isSniper || !weaponRigNodes.scopeNode || !sniperScopeGlass || !sniperScopeShaderMat || !sniperScopeCamera) {
        return;
      }
      const clampedBlend = Math.max(0, Math.min(1, aimBlend));
      sniperScopeShaderMat.setFloat('uAimBlend', clampedBlend);
      sniperScopeShaderMat.setFloat('uDotGlow', 1);
      sniperScopeShaderMat.setFloat('uGlassLight', Math.max(0.18, Math.min(1.2, lightFactor)));
      sniperScopeShaderMat.setFloat('uIrMode', irMode ? 1 : 0);

      const shouldRenderScope = !fpRigHidden && clampedBlend > 0.03;
      syncScopeRttAttached(shouldRenderScope);
      if (!shouldRenderScope) {
        return;
      }

      for (let i = 0; i < scopeChain.length; i++) {
        scopeChain[i].computeWorldMatrix(true);
      }
      const sm = weaponRigNodes.scopeNode.getWorldMatrix();
      _scopeWorldPos.copyFrom(sniperScopeGlass.absolutePosition);
      Vector3.TransformNormalToRef(Vector3.Up(), sm, _scopeUp);
      _scopeUp.normalize();
      Vector3.TransformNormalToRef(Vector3.Forward(), sm, _scopeFwd);
      _scopeFwd.normalize();
      // Build orthonormal right-handed LH basis (det = +1) even when scopeNode parent has negative X reflection
      Vector3.CrossToRef(_scopeUp, _scopeFwd, _scopeRight);
      _scopeRight.normalize();
      Vector3.CrossToRef(_scopeFwd, _scopeRight, _scopeUp);
      _scopeUp.normalize();

      _scopeCamPos.set(
        _scopeWorldPos.x + _scopeFwd.x * 0.28,
        _scopeWorldPos.y + _scopeFwd.y * 0.28,
        _scopeWorldPos.z + _scopeFwd.z * 0.28
      );
      sniperScopeCamera.position.copyFrom(_scopeCamPos);
      Matrix.FromXYZAxesToRef(_scopeRight, _scopeUp, _scopeFwd, _scopeRotMat);
      if (!sniperScopeCamera.rotationQuaternion) {
        sniperScopeCamera.rotationQuaternion = new Quaternion();
      }
      Quaternion.FromRotationMatrixToRef(_scopeRotMat, sniperScopeCamera.rotationQuaternion);
      sniperScopeCamera.rotationQuaternion.normalize();
      sniperScopeCamera.getViewMatrix(true);

      // Compute physical eye-relief parallax between main camera and ocular glass axis
      _scopeWorldPos.subtractToRef(camera.position, _scopeEyeDelta);
      const eyeDist = Math.max(0.03, Vector3.Dot(_scopeEyeDelta, _scopeFwd));
      const latX = Vector3.Dot(_scopeEyeDelta, _scopeRight) / eyeDist;
      const latY = Vector3.Dot(_scopeEyeDelta, _scopeUp) / eyeDist;
      const camWm = camera.getWorldMatrix();
      Vector3.TransformNormalToRef(Vector3.Right(), camWm, _scopeCamRight);
      _scopeCamRight.normalize();
      Vector3.TransformNormalToRef(Vector3.Up(), camWm, _scopeCamUp);
      _scopeCamUp.normalize();
      const angX = Vector3.Dot(_scopeFwd, _scopeCamRight);
      const angY = Vector3.Dot(_scopeFwd, _scopeCamUp);
      const shiftX = Math.max(-0.22, Math.min(0.22, latX * 2.0 + angX * 2.5));
      const shiftY = Math.max(-0.22, Math.min(0.22, latY * 2.0 + angY * 2.5));

      const renderH = Math.max(240, scene.getEngine().getRenderHeight());
      const scopeRadiusW = Math.max(
        0.008,
        sniperScopeGlass.getBoundingInfo().boundingSphere.radiusWorld || 0.012
      );
      const halfFov = Math.max(0.15, (camera.fov || 1.2) * 0.5);
      const viewHalfH = Math.max(0.02, eyeDist * Math.tan(halfFov));
      const discPxRadius = (scopeRadiusW / viewHalfH) * (renderH * 0.5);
      const dotPixelR = Math.max(0.012, Math.min(0.095, 1.0 / Math.max(8, discPxRadius)));

      sniperScopeShaderMat.setFloat('uEyeShiftX', shiftX);
      sniperScopeShaderMat.setFloat('uEyeShiftY', shiftY);
      sniperScopeShaderMat.setFloat('uDotPixelR', dotPixelR);
    },
    getScopeWorld(outPos: Vector3, outFwd: Vector3): boolean {
      if (!isSniper || !weaponRigNodes.scopeNode || !sniperScopeGlass) return false;
      for (let i = 0; i < scopeChain.length; i++) {
        scopeChain[i].computeWorldMatrix(true);
      }
      const sm = weaponRigNodes.scopeNode.getWorldMatrix();
      outPos.copyFrom(sniperScopeGlass.absolutePosition);
      Vector3.TransformNormalToRef(Vector3.Forward(), sm, outFwd);
      outFwd.normalize();
      return true;
    },
    consumeGlockSlideSlam(): boolean {
      if (!glockSlamTriggered) return false;
      glockSlamTriggered = false;
      return true;
    },
    updateAnim(
      dt: number,
      aimBlend = 0,
      flashlightOn = false,
      leanAmount = 0,
      exertion = 0,
      proneBlend = 0,
      crawlBlend = 0,
      crawlPhase = 0,
      floorWorldY?: number,
      crawlDirFwd = 0,
      crawlDirStrafe = 0
    ) {
      glockLocalClock += dt;
      if (weaponId === 'glock') {
        if (glockBlowbackActive) {
          glockBlowbackElapsed += dt;
          const p = glockBlowbackElapsed / Math.max(0.03, glockBlowbackDuration);
          if (glockBlowbackSlamPending && p >= 0.88) {
            glockBlowbackSlamPending = false;
            glockSlamTriggered = true;
          }
          if (p >= 1) {
            glockBlowbackActive = false;
            glockSlideOpen01 = 0;
          } else {
            glockSlideOpen01 = evalGlockSlideOpen(p, glockBlowbackStartOpen);
          }
        }
        if (glockTriggerPull01 > 0) {
          glockTriggerPull01 = Math.max(
            0,
            glockTriggerPull01 - dt / Math.max(0.042, glockBlowbackDuration * 0.90)
          );
        }
        if (glockPistolKick01 > 0) {
          glockPistolKick01 *= Math.exp(-34 * dt);
          if (glockPistolKick01 < 0.002) glockPistolKick01 = 0;
        }
      }
      currentAimBlend = Math.max(0, Math.min(1, Number.isFinite(aimBlend) ? aimBlend : 0));
      currentLeanAmount = Math.max(-1.1, Math.min(1.1, Number.isFinite(leanAmount) ? leanAmount : 0));
      currentProneBlend = Math.max(0, Math.min(1, Number.isFinite(proneBlend) ? proneBlend : 0));
      currentCrawlBlend = Math.max(0, Math.min(1, Number.isFinite(crawlBlend) ? crawlBlend : 0));
      currentCrawlPhase = Number.isFinite(crawlPhase) ? crawlPhase : 0;
      currentCrawlDirFwd = Number.isFinite(crawlDirFwd) ? Math.max(-1, Math.min(1, crawlDirFwd)) : 0;
      currentCrawlDirStrafe = Number.isFinite(crawlDirStrafe) ? Math.max(-1, Math.min(1, crawlDirStrafe)) : 0;
      currentFloorWorldY = Number.isFinite(floorWorldY) ? (floorWorldY as number) : null;
      const ex = Math.max(0, Math.min(1.5, Number.isFinite(exertion) ? exertion : 0));
      const targetAkReload = isRifle && !isShotgun && currentClip === 'reload' ? 1 : 0;
      akReloadBlend += (targetAkReload - akReloadBlend) * (1 - Math.exp(-16 * dt));
      if (Math.abs(targetAkReload - akReloadBlend) < 0.002) akReloadBlend = targetAkReload;
      flashBreathPhase += dt * (1.35 + ex * 0.95);

      if (deviceSwapTimer > 0) {
        deviceSwapTimer = Math.max(0, deviceSwapTimer - dt);
        const swapP = 1 - deviceSwapTimer / DEVICE_SWAP_DURATION;
        if (swapP >= 0.45 && currentDeviceMode !== pendingDeviceMode) {
          currentDeviceMode = pendingDeviceMode;
        }
        if (deviceSwapTimer <= 0) {
          currentDeviceMode = pendingDeviceMode;
        }
      }
      const swapP = deviceSwapTimer > 0 ? 1 - deviceSwapTimer / DEVICE_SWAP_DURATION : 0;
      const swapBell = deviceSwapTimer > 0 ? Math.sin(swapP * Math.PI) : 0;

      flashPoseBlend = 0;
      flashMesh.applyState(true, currentDeviceMode, flashlightOn);

      if (currentClip === 'reload' && customReloadControlled) {
        // Reload frames are driven explicitly by setReloadPose()
        return;
      } else if (currentClip === 'idle' && animGroup) {
        restoreShoulderRestPos();
        idlePhase += dt * (1.65 + ex * 1.15);
        // Asymmetric inhale/exhale cycle with secondary drift so breathing never feels robotic
        const breathOsc =
          0.5 - 0.36 * Math.cos(idlePhase) - 0.14 * Math.sin(idlePhase * 0.61 + 0.7);
        const adsDamp = 1 - currentAimBlend * 0.74;
        const startFrame = isRifle ? 398 : 358;
        const maxSpan = (isRifle ? 7.6 : 6.8) * (1 + ex * 0.36) * adsDamp;
        animGroup.goToFrame(startFrame + Math.max(0, Math.min(1, breathOsc)) * maxSpan);
        if (canUntwistAkElbow) untwistLeftElbow();
        else if (canPoseGlockLeftHand) applyGlockLeftHandFlashlight();
      } else if (!clipLoop) {
        clipElapsed += dt * clipSpeed;
        if (clipElapsed >= clipDuration || (animGroup && !animGroup.isPlaying)) {
          playAnim('idle', true, 1.0);
        } else if (canPoseGlockLeftHand) {
          applyGlockLeftHandFlashlight();
        }
      } else if (canPoseGlockLeftHand) {
        applyGlockLeftHandFlashlight();
      }
    },
    setHidden(hidden: boolean) {
      if (fpRigHidden === hidden) return;
      fpRigHidden = hidden;
      syncVisibilityEnabled();
    },
    setTunnelDarkness(darkness: number, flashlightOn: boolean, world: TrenchWorld) {
      fpExclusionWorld = world;
      const shouldExclude = darkness > 0.45;
      if (shouldExclude !== fpOutdoorExcluded) {
        fpOutdoorExcluded = shouldExclude;
        world.setOutdoorLightsExcluded(fpAllMeshes, shouldExclude);
      }
      const envFade = Math.max(0, Math.min(1, (darkness - 0.12) / 0.78));
      for (let i = 0; i < fpMatEntries.length; i++) {
        const e = fpMatEntries[i];
        e.mat.environmentIntensity =
          e.origEnv * (1 - envFade) + (flashlightOn ? 0.04 * envFade : 0);
        e.mat.fogEnabled = !shouldExclude;
      }
    },
    getMuzzleWorld(outPos: Vector3, outFwd: Vector3) {
      for (let i = 0; i < muzzleChain.length; i++) {
        muzzleChain[i].computeWorldMatrix(true);
      }
      const m = muzzleAnchor.getWorldMatrix();
      outPos.copyFrom(muzzleAnchor.absolutePosition);
      Vector3.TransformNormalToRef(Vector3.Forward(), m, outFwd);
      outFwd.normalize();
    },
    getFlashlightWorld(outPos: Vector3, outFwd: Vector3): boolean {
      for (let i = 0; i < flashChain.length; i++) {
        flashChain[i].computeWorldMatrix(true);
      }
      const m = flashAnchor.getWorldMatrix();
      outPos.copyFrom(flashAnchor.absolutePosition);
      Vector3.TransformNormalToRef(Vector3.Forward(), m, outFwd);
      outFwd.normalize();
      return true;
    },
    getLaserWorld(outPos: Vector3, outFwd: Vector3): boolean {
      for (let i = 0; i < laserChain.length; i++) {
        laserChain[i].computeWorldMatrix(true);
      }
      const m = laserAnchor.getWorldMatrix();
      outPos.copyFrom(laserAnchor.absolutePosition);
      Vector3.TransformNormalToRef(Vector3.Forward(), m, outFwd);
      outFwd.normalize();
      return true;
    },
    dispose() {
      if (beforeAnimObserver) {
        scene.onBeforeAnimationsObservable.remove(beforeAnimObserver);
      }
      if (afterAnimObserver) {
        scene.onAfterAnimationsObservable.remove(afterAnimObserver);
      }
      if (fpOutdoorExcluded && fpExclusionWorld) {
        fpExclusionWorld.setOutdoorLightsExcluded(fpAllMeshes, false);
      }
      syncScopeRttAttached(false);
      fpMatCache.forEach((e) => e.mat.dispose());
      fpMatCache.clear();
      sniperScopeGlass?.dispose();
      sniperScopeFrontGlass?.dispose();
      sniperFrontMat?.dispose();
      sniperScopeShaderMat?.dispose();
      sniperScopeRTT?.dispose();
      sniperScopeCamera?.dispose();
      laserAnchor.dispose();
      flashAnchor.dispose();
      railClamp?.dispose();
      glockChamberBulletMesh?.dispose();
      glockChamberBulletNode?.dispose();
      shotgunHandShellMesh?.dispose();
      shotgunHandShellNode?.dispose();
      shotgunHandShellMat?.dispose();
      flashMesh.dispose();
      muzzleAnchor.dispose();
      boltKnobAnchor?.dispose();
      inst.animationGroups.forEach((ag) => {
        ag.stop();
        ag.dispose();
      });
      inst.dispose();
      sniperInst?.dispose();
      sniperMount?.dispose();
      shotgunInst?.dispose();
      shotgunMount?.dispose();
      shotgunFrame?.dispose();
      alignNode.dispose();
      root.dispose();
    },
  };
}

interface FirstPersonTabletRig {
  root: TransformNode;
  setVisible: (visible: boolean) => void;
  setPointer: (u: number, v: number, active: boolean) => void;
  triggerTap: (u: number, v: number) => void;
  setTunnelDarkness: (darkness: number, world: TrenchWorld) => void;
  updatePoseAndProject: (
    dt: number,
    elapsedSec: number,
    menuBlend: number,
    camera: Camera,
    lensDistortion: number
  ) => TabletScreenProjection;
  dispose: () => void;
}

function projectWorldToDistortedHtmlPoint(
  worldPos: Vector3,
  viewProj: Matrix,
  aspect: number,
  kDistort: number,
  edgeScale: number,
  outNdc: Vector3
): TabletScreenPoint {
  Vector3.TransformCoordinatesToRef(worldPos, viewProj, outNdc);
  const baseU = outNdc.x * 0.5 + 0.5;
  const baseV = outNdc.y * 0.5 + 0.5;
  const cx = baseU - 0.5;
  const cy = baseV - 0.5;
  const rBase = Math.hypot(cx * aspect, cy);

  let ratio = 1 / Math.max(0.35, edgeScale);
  if (rBase > 1e-5 && kDistort > 1e-5) {
    let r = rBase / Math.max(0.45, edgeScale);
    for (let iter = 0; iter < 5; iter++) {
      const r2 = r * r;
      const r4 = r2 * r2;
      const f = r * (1 + kDistort * r2 + 0.35 * kDistort * r4) * edgeScale - rBase;
      const df = (1 + 3 * kDistort * r2 + 1.75 * kDistort * r4) * edgeScale;
      if (df > 1e-4) {
        r = Math.max(0, r - f / df);
      }
    }
    ratio = r / rBase;
  }

  const screenU = 0.5 + cx * ratio;
  const screenV = 0.5 + cy * ratio;
  return {
    x: screenU,
    y: 1 - screenV,
  };
}

function createFirstPersonTabletRig(
  tabletContainer: AssetContainer,
  armsContainer: AssetContainer,
  scene: Scene
): FirstPersonTabletRig {
  const TABLET_SCALE = 1.35;
  const ARMS_SCALE = 0.0092;

  const root = new TransformNode('fpTabletRoot', scene);
  const tiltNode = new TransformNode('fpTabletTilt', scene);
  tiltNode.parent = root;
  // Rotate tablet mesh -90 deg around Y so glTF front (-X) faces camera (-Z), top handle (+Y) stays +Y up, and width (Z) spans +/-X horizontally
  const bodyAlignNode = new TransformNode('fpTabletBodyAlign', scene);
  bodyAlignNode.parent = tiltNode;
  bodyAlignNode.rotationQuaternion = Quaternion.FromRotationMatrix(Matrix.RotationY(-Math.PI / 2));
  bodyAlignNode.scaling.setAll(TABLET_SCALE);

  // Upright camera-facing screen frame node (shares TABLET_SCALE, zero rotation) so screen glass & projected UI corners stand upright in X-Y
  const screenFrameNode = new TransformNode('fpTabletScreenFrame', scene);
  screenFrameNode.parent = tiltNode;
  screenFrameNode.scaling.setAll(TABLET_SCALE);

  const tabInst = tabletContainer.instantiateModelsToScene(
    (name) => `fp_tab_body_${name}`,
    false
  );
  tabInst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  const allMeshes: AbstractMesh[] = [];
  const matCache = new Map<string, { mat: PBRMaterial; origEnv: number }>();

  const registerClonedMat = (mesh: AbstractMesh) => {
    const m = mesh.material;
    if (!(m instanceof PBRMaterial)) return;
    let entry = matCache.get(m.name);
    if (!entry) {
      const cloned = m.clone(`fpTabMat_${m.name}`);
      cloned.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
      cloned.useAlphaFromAlbedoTexture = false;
      cloned.forceDepthWrite = true;
      cloned.maxSimultaneousLights = 10;
      cloned.directIntensity = 1.26;
      cloned.environmentIntensity = 0.92;
      entry = { mat: cloned, origEnv: cloned.environmentIntensity };
      matCache.set(m.name, entry);
    }
    mesh.material = entry.mat;
  };

  tabInst.rootNodes.forEach((rn) => {
    rn.parent = bodyAlignNode;
  });

  const walkTablet = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        node.isPickable = false;
        node.isVisible = true;
        if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
        node.alwaysSelectAsActiveMesh = true;
        registerClonedMat(node);
        allMeshes.push(node);
      }
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) walkTablet(c);
    });
  };
  tabInst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) walkTablet(rn);
  });

  // Dark anti-glare rugged display glass recessed cleanly inside the horizontal 3D tablet bezel
  const screenGlassMat = new PBRMaterial('fpTabGlassMat', scene);
  screenGlassMat.albedoColor = new Color3(0.014, 0.018, 0.024);
  screenGlassMat.emissiveColor = new Color3(0.008, 0.011, 0.016);
  screenGlassMat.metallic = 0.12;
  screenGlassMat.roughness = 0.16;
  screenGlassMat.maxSimultaneousLights = 10;
  const screenGlass = MeshBuilder.CreatePlane(
    'fpTabGlass',
    { width: 0.198, height: 0.135, sideOrientation: Mesh.DOUBLESIDE },
    scene
  );
  screenGlass.parent = screenFrameNode;
  screenGlass.position.set(-0.00105, -0.0115, -0.0244);
  screenGlass.material = screenGlassMat;
  screenGlass.isPickable = false;
  screenGlass.receiveShadows = true;
  screenGlass.alwaysSelectAsActiveMesh = true;
  allMeshes.push(screenGlass);

  // Exact recessed horizontal landscape display quad corners in screenFrameNode space
  const SCR_X_L = -0.0968;
  const SCR_X_R = 0.0947;
  const SCR_Y_T = 0.0522;
  const SCR_Y_B = -0.0752;
  const SCR_Z = -0.0252;

  const cornerTL = new TransformNode('fpTabCornerTL', scene);
  cornerTL.parent = screenFrameNode;
  cornerTL.position.set(SCR_X_L, SCR_Y_T, SCR_Z);
  const cornerTR = new TransformNode('fpTabCornerTR', scene);
  cornerTR.parent = screenFrameNode;
  cornerTR.position.set(SCR_X_R, SCR_Y_T, SCR_Z);
  const cornerBL = new TransformNode('fpTabCornerBL', scene);
  cornerBL.parent = screenFrameNode;
  cornerBL.position.set(SCR_X_L, SCR_Y_B, SCR_Z);
  const cornerBR = new TransformNode('fpTabCornerBR', scene);
  cornerBR.parent = screenFrameNode;
  cornerBR.position.set(SCR_X_R, SCR_Y_B, SCR_Z);

  // Two-handed gloved arms rig from preloaded glock.glb (armmesh_Mat_0 only)
  const armsRoot = new TransformNode('fpTabArmsRoot', scene);
  armsRoot.parent = root;
  armsRoot.scaling.setAll(ARMS_SCALE);

  const armsInst = armsContainer.instantiateModelsToScene(
    (name) => `fp_tab_arm_${name}`,
    false
  );
  const caps = scene.getEngine().getCaps();
  if (caps.textureFloat || caps.textureHalfFloat) {
    armsInst.skeletons.forEach((sk) => {
      sk.useTextureToStoreBoneMatrices = true;
    });
  }

  armsInst.rootNodes.forEach((rn) => {
    rn.parent = armsRoot;
  });

  let lArm: TransformNode | null = null;
  let lElbow: TransformNode | null = null;
  let lWrist: TransformNode | null = null;
  let lThumb1: TransformNode | null = null;
  let lMiddle1: TransformNode | null = null;
  let rArm: TransformNode | null = null;
  let rElbow: TransformNode | null = null;
  let rWrist: TransformNode | null = null;
  let rThumb1: TransformNode | null = null;
  let rPoint1: TransformNode | null = null;
  let rPoint2: TransformNode | null = null;
  let rPoint3: TransformNode | null = null;
  let rPointTip: TransformNode | null = null;
  let rMiddle1: TransformNode | null = null;

  interface FingerBoneRest {
    node: TransformNode;
    rest: Quaternion;
    weight: number;
  }
  const lGripFingers: FingerBoneRest[] = [];
  const lGripThumbs: FingerBoneRest[] = [];
  const rGripFingers: FingerBoneRest[] = [];
  const rAuxFingers: FingerBoneRest[] = [];
  const rThumbs: FingerBoneRest[] = [];
  let rPoint1BindRest = Quaternion.Identity();
  let rPoint2BindRest = Quaternion.Identity();
  let rPoint3BindRest = Quaternion.Identity();

  const armStack: Array<TransformNode | AbstractMesh> = [];
  armsInst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) armStack.push(rn);
  });
  while (armStack.length > 0) {
    const node = armStack.pop()!;
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        const isArm = isArmOverlayMesh(node);
        node.isPickable = false;
        node.isVisible = isArm;
        if (!(node instanceof InstancedMesh)) node.receiveShadows = isArm;
        node.alwaysSelectAsActiveMesh = isArm;
        if (isArm) {
          if (node instanceof Mesh && node.skeleton) {
            node.makeGeometryUnique();
            const posData = node.getVerticesData(VertexBuffer.PositionKind);
            if (posData && posData.length > 0) {
              for (let v = 0; v < posData.length; v += 3) {
                const pz = posData[v + 2];
                if (pz < -24.0) {
                  posData[v + 2] = pz - ((-24.0 - pz) / 7.4) * 18.0;
                }
              }
              node.updateVerticesData(VertexBuffer.PositionKind, posData);
              const bi = node.getBoundingInfo();
              const pad = new Vector3(24, 24, 24);
              node.setBoundingInfo(new BoundingInfo(bi.minimum.subtract(pad), bi.maximum.add(pad)));
            }
          }
          registerClonedMat(node);
          allMeshes.push(node);
        }
      }
    } else if (node instanceof TransformNode) {
      if (/L_arm_\d+$/i.test(node.name)) lArm = node;
      else if (/L_elbow_\d+$/i.test(node.name)) lElbow = node;
      else if (/L_wrist_\d+$/i.test(node.name)) lWrist = node;
      else if (/L_thumb1_\d+$/i.test(node.name)) lThumb1 = node;
      else if (/L_middle1_\d+$/i.test(node.name)) lMiddle1 = node;
      else if (/R_arm_\d+$/i.test(node.name)) rArm = node;
      else if (/R_elbow_\d+$/i.test(node.name)) rElbow = node;
      else if (/R_wrist_\d+$/i.test(node.name)) rWrist = node;
      else if (/R_thumb1_\d+$/i.test(node.name)) rThumb1 = node;
      else if (/R_point1_\d+$/i.test(node.name)) rPoint1 = node;
      else if (/R_point2_\d+$/i.test(node.name)) rPoint2 = node;
      else if (/R_point3_\d+$/i.test(node.name)) rPoint3 = node;
      else if (/Joint_3_7_\d+$/i.test(node.name)) rPointTip = node;
      else if (/R_middle1_\d+$/i.test(node.name)) rMiddle1 = node;

      if (/^fp_tab_arm_L_(point|middle|ring|pink)[123]_\d+$/i.test(node.name)) {
        const rest = captureRestQuaternion(node);
        if (rest) lGripFingers.push({ node, rest, weight: /1_/.test(node.name) ? 0.85 : 1.05 });
      } else if (/^fp_tab_arm_L_thumb[123]_\d+$/i.test(node.name)) {
        const rest = captureRestQuaternion(node);
        if (rest) lGripThumbs.push({ node, rest, weight: /1_/.test(node.name) ? 0.6 : 0.8 });
      } else if (/^fp_tab_arm_R_(point|middle|ring|pink)[123]_\d+$/i.test(node.name)) {
        const rest = captureRestQuaternion(node);
        if (rest) {
          const isIdx = /point/i.test(node.name);
          const entry = { node, rest, weight: /1_/.test(node.name) ? 0.85 : 1.05 };
          rGripFingers.push(entry);
          if (!isIdx) rAuxFingers.push(entry);
        }
      } else if (/^fp_tab_arm_R_thumb[123]_\d+$/i.test(node.name)) {
        const rest = captureRestQuaternion(node);
        if (rest) rThumbs.push({ node, rest, weight: /1_/.test(node.name) ? 0.55 : 0.75 });
      }
    }
    const children = node.getChildren();
    for (let i = 0; i < children.length; i++) {
      const c = children[i];
      if (c instanceof TransformNode || c instanceof AbstractMesh) armStack.push(c);
    }
  }

  if (rPoint1) rPoint1BindRest = captureRestQuaternion(rPoint1)!;
  if (rPoint2) rPoint2BindRest = captureRestQuaternion(rPoint2)!;
  if (rPoint3) rPoint3BindRest = captureRestQuaternion(rPoint3)!;

  let lUpperLen = 0.292;
  let lLowerLen = 0.295;
  let rUpperLen = 0.292;
  let rLowerLen = 0.295;
  let lArmRefLocal = new Vector3(0, 1, 0);
  let lForeRefLocal = new Vector3(0, 1, 0);
  let rArmRefLocal = new Vector3(0, 1, 0);
  let rForeRefLocal = new Vector3(0, 1, 0);
  let lThumbRefLocal = new Vector3(0, 1, 0);
  let rThumbRefLocal = new Vector3(0, 1, 0);

  const armsAnim = armsInst.animationGroups[0] ?? null;
  if (armsAnim) {
    armsAnim.start(true, 1.0, 357, 368, false);
    armsAnim.pause();
    armsAnim.goToFrame(358);
    root.computeWorldMatrix(true);

    if (lArm && lElbow && lWrist) {
      lArm.computeWorldMatrix(true);
      lElbow.computeWorldMatrix(true);
      lWrist.computeWorldMatrix(true);
      lUpperLen = lElbow.position.length() * ARMS_SCALE;
      lLowerLen = lWrist.position.length() * ARMS_SCALE;
      lArmRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(lArm.getWorldMatrix())).normalize();
      lForeRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(lElbow.getWorldMatrix())).normalize();
    }
    if (rArm && rElbow && rWrist) {
      rArm.computeWorldMatrix(true);
      rElbow.computeWorldMatrix(true);
      rWrist.computeWorldMatrix(true);
      rUpperLen = rElbow.position.length() * ARMS_SCALE;
      rLowerLen = rWrist.position.length() * ARMS_SCALE;
      rArmRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(rArm.getWorldMatrix())).normalize();
      rForeRefLocal = Vector3.TransformNormal(Vector3.Up(), Matrix.Invert(rElbow.getWorldMatrix())).normalize();
    }
    armsAnim.stop();
  }
  armsInst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  if (lThumb1 && lThumb1.position.lengthSquared() > 1e-5) {
    lThumbRefLocal = lThumb1.position.clone().normalize();
  }
  if (rThumb1 && rThumb1.position.lengthSquared() > 1e-5) {
    rThumbRefLocal = rThumb1.position.clone().normalize();
  }

  let fpExclusionWorld: TrenchWorld | null = null;
  let fpOutdoorExcluded = false;
  let isCurrentlyVisible = false;

  const setAllVisible = (visible: boolean) => {
    if (isCurrentlyVisible === visible) return;
    isCurrentlyVisible = visible;
    for (let i = 0; i < allMeshes.length; i++) {
      allMeshes[i].isVisible = visible;
    }
  };
  setAllVisible(false);

  // Interactive finger & tablet tap/tilt state
  let targetU = 0.66;
  let targetV = 0.56;
  let smoothU = 0.66;
  let smoothV = 0.56;
  let pointerActive = false;
  let pointerIdleTimer = 0;
  let touchReachBlend = 0;
  let pendingTapStrike = false;
  let tapGlideBoostTimer = 0;
  let tapHoldTimer = 0;
  let tapPress = 0;
  let tapPressVel = 0;
  let tapPushZ = 0;
  let tapPushZVel = 0;
  let tapPitch = 0;
  let tapPitchVel = 0;
  let tapYaw = 0;
  let tapYawVel = 0;
  let tapRoll = 0;
  let tapRollVel = 0;

  const _tabShL = new Vector3(-0.21, -0.24, -0.13);
  const _tabPoleL = new Vector3(-0.46, -0.44, -0.02);
  const _tabShR = new Vector3(0.21, -0.24, -0.13);
  const _tabPoleR = new Vector3(0.46, -0.44, -0.02);

  const _tShW = new Vector3();
  const _tPoleW = new Vector3();
  const _tClampedSh = new Vector3();
  const _tToW0 = new Vector3();
  const _tToW = new Vector3();
  const _tDir = new Vector3();
  const _tPoleV = new Vector3();
  const _tPerp = new Vector3();
  const _tScaled = new Vector3();
  const _tElbow = new Vector3();
  const _tUDir = new Vector3();
  const _tFDir = new Vector3();
  const _tBaseTwist = new Vector3();
  const _tArmTwist = new Vector3();
  const _tForeTwist = new Vector3();
  const _tInv = new Matrix();

  // Left & Right hands wrap cleanly around the horizontal rugged side grips with thumbs resting on outer front bumper
  const _lGripWristLocal = new Vector3(-0.222, -0.098, -0.056);
  const _lGripHandFwdLocal = new Vector3(0.22, 0.72, 0.65).normalize();
  const _lGripThumbUpLocal = new Vector3(0.55, 0.35, -0.76).normalize();

  const _rGripWristLocal = new Vector3(0.222, -0.098, -0.048);
  const _rGripHandFwdLocal = new Vector3(-0.18, 0.68, 0.71).normalize();
  const _rGripThumbUpLocal = new Vector3(-0.55, 0.35, -0.76).normalize();

  const _rTouchWristLocal = new Vector3();
  const _rTouchTipLocal = new Vector3();
  const _rTouchHandFwdLocal = new Vector3();
  const _rTouchThumbUpLocal = new Vector3(-0.35, 0.86, -0.36).normalize();

  const _lWristW = new Vector3();
  const _lHandFwdW = new Vector3();
  const _lThumbUpW = new Vector3();
  const _rWristW = new Vector3();
  const _rHandFwdW = new Vector3();
  const _rThumbUpW = new Vector3();
  const _rTipW = new Vector3();
  const _rTipErrW = new Vector3();

  const _pDir1 = new Vector3();
  const _pDir2 = new Vector3();
  const _pDir3 = new Vector3();
  const _camFwdW = new Vector3();
  const _curlQ = new Quaternion();
  const _ndcScratch = new Vector3();
  const _blendVecA = new Vector3();
  const _blendVecB = new Vector3();

  const blendPerp = (baseVec: Vector3, tgtVec: Vector3, axisDir: Vector3, w: number, out: Vector3) => {
    axisDir.scaleToRef(Vector3.Dot(baseVec, axisDir), _tScaled);
    baseVec.subtractToRef(_tScaled, _blendVecA);
    axisDir.scaleToRef(Vector3.Dot(tgtVec, axisDir), _tScaled);
    tgtVec.subtractToRef(_tScaled, _blendVecB);
    if (_blendVecA.lengthSquared() < 1e-6 || _blendVecB.lengthSquared() < 1e-6) {
      out.copyFrom(tgtVec);
      return;
    }
    _blendVecA.normalize();
    _blendVecB.normalize();
    Vector3.LerpToRef(_blendVecA, _blendVecB, w, out);
    if (out.lengthSquared() > 1e-6) out.normalize();
    else out.copyFrom(_blendVecB);
  };

  const solveTabletArmIK = (
    arm: TransformNode,
    elbow: TransformNode,
    wrist: TransformNode,
    wristChild: TransformNode,
    shCam: Vector3,
    poleCam: Vector3,
    camWM: Matrix,
    targetWristW: Vector3,
    desiredHandFwdW: Vector3,
    desiredThumbUpW: Vector3,
    uLen: number,
    lLen: number,
    armRef: Vector3,
    foreRef: Vector3,
    wristThumbRef: Vector3
  ) => {
    if (!arm.parent) return;
    Vector3.TransformCoordinatesToRef(shCam, camWM, _tShW);
    Vector3.TransformCoordinatesToRef(poleCam, camWM, _tPoleW);

    targetWristW.subtractToRef(_tShW, _tToW0);
    const rawD0 = _tToW0.length();
    if (rawD0 < 1e-4) return;
    const maxR = (uLen + lLen) * 0.965;
    if (rawD0 > maxR) {
      _tToW0.scaleToRef(maxR / rawD0, _tScaled);
      targetWristW.subtractToRef(_tScaled, _tClampedSh);
    } else {
      _tClampedSh.copyFrom(_tShW);
    }

    arm.parent.computeWorldMatrix(true);
    arm.parent.getWorldMatrix().invertToRef(_tInv);
    Vector3.TransformCoordinatesToRef(_tClampedSh, _tInv, arm.position);
    arm.computeWorldMatrix(true);

    targetWristW.subtractToRef(arm.absolutePosition, _tToW);
    const rawD = _tToW.length();
    if (rawD < 1e-4) return;
    const d = Math.max(Math.abs(uLen - lLen) + 0.01, Math.min(rawD, (uLen + lLen) * 0.985));
    _tToW.scaleToRef(1 / rawD, _tDir);

    _tPoleW.subtractToRef(arm.absolutePosition, _tPoleV);
    _tDir.scaleToRef(Vector3.Dot(_tPoleV, _tDir), _tScaled);
    _tPoleV.subtractToRef(_tScaled, _tPerp);
    if (_tPerp.lengthSquared() > 1e-5) _tPerp.normalize();
    else {
      Vector3.CrossToRef(_tDir, _UNIT_UP, _tPerp);
      _tPerp.normalize();
    }

    const cosA = Math.max(-1, Math.min(1, (uLen * uLen + d * d - lLen * lLen) / (2 * uLen * d)));
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    _tDir.scaleToRef(cosA * uLen, _tScaled);
    arm.absolutePosition.addToRef(_tScaled, _tElbow);
    _tPerp.scaleToRef(sinA * uLen, _tScaled);
    _tElbow.addInPlace(_tScaled);

    _tElbow.subtractToRef(arm.absolutePosition, _tUDir);
    _tUDir.normalize();
    targetWristW.subtractToRef(_tElbow, _tFDir);
    _tFDir.normalize();
    _tPerp.scaleToRef(-1, _tBaseTwist);

    blendPerp(_tBaseTwist, desiredThumbUpW, _tUDir, 0.55, _tArmTwist);
    blendPerp(_tBaseTwist, desiredThumbUpW, _tFDir, 0.85, _tForeTwist);

    orientBoneToWorldDir(arm, elbow, _tUDir, _tArmTwist, armRef);
    orientBoneToWorldDir(elbow, wrist, _tFDir, _tForeTwist, foreRef);
    orientBoneToWorldDir(wrist, wristChild, desiredHandFwdW, desiredThumbUpW, wristThumbRef);

    arm.markAsDirty();
    elbow.markAsDirty();
    wrist.markAsDirty();
  };

  return {
    root,
    setVisible: setAllVisible,
    setPointer(u: number, v: number, active: boolean) {
      if (active) {
        targetU = Math.max(0, Math.min(1, u));
        targetV = Math.max(0, Math.min(1, v));
        if (touchReachBlend < 0.25) {
          smoothU = targetU;
          smoothV = targetV;
        }
        pointerActive = true;
        pointerIdleTimer = Math.max(pointerIdleTimer, 3.6);
      } else if (tapHoldTimer <= 0 && !pendingTapStrike) {
        pointerActive = false;
      }
    },
    triggerTap(u: number, v: number) {
      targetU = Math.max(0, Math.min(1, u));
      targetV = Math.max(0, Math.min(1, v));
      if (touchReachBlend < 0.35) {
        smoothU = targetU;
        smoothV = targetV;
      }
      pointerActive = true;
      pointerIdleTimer = 5.2;
      tapGlideBoostTimer = 0.38;
      pendingTapStrike = true;
      if (touchReachBlend >= 0.72 && Math.hypot(smoothU - targetU, smoothV - targetV) < 0.08) {
        pendingTapStrike = false;
        tapHoldTimer = 0.16;
        tapPressVel = 16.5;
        tapPushZVel += 0.24;
        const dx = targetU - 0.5;
        const dy = targetV - 0.5;
        tapPitchVel += dy * 1.45;
        tapYawVel -= dx * 1.45;
        tapRollVel += dx * 1.15;
      }
    },
    setTunnelDarkness(darkness: number, world: TrenchWorld) {
      fpExclusionWorld = world;
      const shouldExclude = darkness > 0.45;
      if (shouldExclude !== fpOutdoorExcluded) {
        fpOutdoorExcluded = shouldExclude;
        world.setOutdoorLightsExcluded(allMeshes, shouldExclude);
      }
      matCache.forEach((e) => {
        e.mat.environmentIntensity = Math.max(0.26, e.origEnv * (1 - darkness * 0.65));
        e.mat.fogEnabled = !shouldExclude;
      });
    },
    updatePoseAndProject(
      dt: number,
      elapsedSec: number,
      menuBlend: number,
      camera: Camera,
      lensDistortion: number
    ): TabletScreenProjection {
      const clampedDt = Math.min(0.05, Math.max(0.001, dt));

      if (tapGlideBoostTimer > 0) {
        tapGlideBoostTimer = Math.max(0, tapGlideBoostTimer - clampedDt);
      }
      if (tapHoldTimer > 0) {
        tapHoldTimer = Math.max(0, tapHoldTimer - clampedDt);
      }
      if (pointerIdleTimer > 0) {
        pointerIdleTimer = Math.max(0, pointerIdleTimer - clampedDt);
        if (pointerIdleTimer <= 0) pointerActive = false;
      }

      const touchTarget = pointerActive ? 1 : 0;
      const reachRate = pointerActive ? (tapGlideBoostTimer > 0 ? 19.5 : 14.5) : 4.8;
      touchReachBlend += (touchTarget - touchReachBlend) * (1 - Math.exp(-reachRate * clampedDt));
      if (Math.abs(touchTarget - touchReachBlend) < 0.002) touchReachBlend = touchTarget;

      const ptrRate = 1 - Math.exp(-(tapGlideBoostTimer > 0 ? 28 : 21) * clampedDt);
      smoothU += (targetU - smoothU) * ptrRate;
      smoothV += (targetV - smoothV) * ptrRate;

      // Fire the physical glass press the instant the finger arrives at the clicked coordinate
      if (
        pendingTapStrike &&
        touchReachBlend >= 0.72 &&
        Math.hypot(smoothU - targetU, smoothV - targetV) < 0.08
      ) {
        pendingTapStrike = false;
        tapHoldTimer = 0.16;
        tapPressVel = 16.5;
        tapPushZVel += 0.24;
        const dx = targetU - 0.5;
        const dy = targetV - 0.5;
        tapPitchVel += dy * 1.45;
        tapYawVel -= dx * 1.45;
        tapRollVel += dx * 1.15;
      }

      // Damped springs for physical glass tap + tablet chassis tilt recoil
      tapPressVel += (-240 * tapPress - 21.0 * tapPressVel) * clampedDt;
      tapPress = Math.max(0, Math.min(1.2, tapPress + tapPressVel * clampedDt));
      if (tapHoldTimer > 0) {
        tapPress = Math.max(tapPress, 0.94);
      }
      tapPushZVel += (-220 * tapPushZ - 18.0 * tapPushZVel) * clampedDt;
      tapPushZ = Math.max(-0.01, Math.min(0.025, tapPushZ + tapPushZVel * clampedDt));
      tapPitchVel += (-185 * tapPitch - 15.0 * tapPitchVel) * clampedDt;
      tapPitch = Math.max(-0.14, Math.min(0.14, tapPitch + tapPitchVel * clampedDt));
      tapYawVel += (-185 * tapYaw - 15.0 * tapYawVel) * clampedDt;
      tapYaw = Math.max(-0.14, Math.min(0.14, tapYaw + tapYawVel * clampedDt));
      tapRollVel += (-175 * tapRoll - 14.5 * tapRollVel) * clampedDt;
      tapRoll = Math.max(-0.12, Math.min(0.12, tapRoll + tapRollVel * clampedDt));

      const engine = scene.getEngine();
      const renderW = Math.max(1, engine.getRenderWidth());
      const renderH = Math.max(1, engine.getRenderHeight());
      const aspect = renderW / renderH;
      const tanHalfFov = Math.tan(camera.fov * 0.5);
      const kDistort = lensDistortion * 1.45;
      const edgeScale = 1.0 / (1.0 + kDistort * (0.25 * aspect * aspect + 0.25) * 0.42);
      const centerZoom = 1.0 / Math.max(0.45, edgeScale);

      // Frame tablet close to the chest/bodycam lens so text & controls fill the view cleanly
      const halfScreenH = 0.0637 * TABLET_SCALE * centerZoom;
      const halfBezelW = 0.151 * TABLET_SCALE * centerZoom;
      const distByHeight = halfScreenH / (0.43 * tanHalfFov);
      const distByWidth = halfBezelW / (0.50 * tanHalfFov * Math.max(0.56, aspect));
      const baseDist = Math.max(0.16, Math.min(0.245, Math.max(distByHeight, distByWidth)));

      // Smooth raise/stow arc from chest level up to eye-level tactical inspection
      const raiseEase = menuBlend * menuBlend * (3 - 2 * menuBlend);
      const stowDropY = -0.34 * (1 - raiseEase);
      const stowBackZ = -0.05 * (1 - raiseEase);
      const stowPitch = 0.62 * (1 - raiseEase);
      const stowRoll = -0.22 * (1 - raiseEase);

      const breathX = Math.sin(elapsedSec * 1.12) * 0.002;
      const breathY = Math.cos(elapsedSec * 2.05) * 0.0022;
      const breathPitch = Math.sin(elapsedSec * 1.45) * 0.009;
      const breathYaw = Math.cos(elapsedSec * 0.92) * 0.01;
      const breathRoll = Math.sin(elapsedSec * 1.25 + 0.9) * 0.011;

      const hoverPitch = (smoothV - 0.5) * 0.042 * touchReachBlend;
      const hoverYaw = (smoothU - 0.5) * -0.052 * touchReachBlend;

      if (root.parent !== camera) {
        root.parent = camera;
      }
      root.position.set(breathX, 0.006 + breathY + stowDropY, baseDist + stowBackZ);
      root.rotation.set(0, 0, 0);

      tiltNode.position.set(0, 0, tapPushZ);
      tiltNode.rotation.set(
        -0.05 + breathPitch + hoverPitch + tapPitch + stowPitch,
        breathYaw + hoverYaw + tapYaw,
        breathRoll + tapRoll + stowRoll
      );

      camera.computeWorldMatrix();
      root.computeWorldMatrix(true);
      const camWM = camera.getWorldMatrix();
      const tiltWM = tiltNode.getWorldMatrix();
      Vector3.TransformNormalToRef(Vector3.Forward(), camWM, _camFwdW);
      _camFwdW.normalize();

      // 1. Solve Left Hand gripping rugged left handle
      if (lArm && lElbow && lWrist && lMiddle1) {
        Vector3.TransformCoordinatesToRef(_lGripWristLocal, tiltWM, _lWristW);
        Vector3.TransformNormalToRef(_lGripHandFwdLocal, tiltWM, _lHandFwdW);
        _lHandFwdW.normalize();
        Vector3.TransformNormalToRef(_lGripThumbUpLocal, tiltWM, _lThumbUpW);
        _lThumbUpW.normalize();

        solveTabletArmIK(
          lArm,
          lElbow,
          lWrist,
          lMiddle1,
          _tabShL,
          _tabPoleL,
          camWM,
          _lWristW,
          _lHandFwdW,
          _lThumbUpW,
          lUpperLen,
          lLowerLen,
          lArmRefLocal,
          lForeRefLocal,
          lThumbRefLocal
        );
        for (let i = 0; i < lGripFingers.length; i++) {
          const fb = lGripFingers[i];
          Quaternion.RotationAxisToRef(Vector3.Up(), -0.56 * fb.weight, _curlQ);
          if (!fb.node.rotationQuaternion) fb.node.rotationQuaternion = new Quaternion();
          fb.rest.multiplyToRef(_curlQ, fb.node.rotationQuaternion);
        }
        for (let i = 0; i < lGripThumbs.length; i++) {
          const tb = lGripThumbs[i];
          Quaternion.RotationAxisToRef(Vector3.Right(), 0.16 * tb.weight, _curlQ);
          if (!tb.node.rotationQuaternion) tb.node.rotationQuaternion = new Quaternion();
          tb.rest.multiplyToRef(_curlQ, tb.node.rotationQuaternion);
        }
      }

      // 2. Solve Right Hand gliding smoothly between side grip & exact fingertip placement on screen
      if (rArm && rElbow && rWrist && rMiddle1) {
        const scrX = (SCR_X_L + (SCR_X_R - SCR_X_L) * smoothU) * TABLET_SCALE;
        const scrY = (SCR_Y_T + (SCR_Y_B - SCR_Y_T) * smoothV) * TABLET_SCALE;
        const scrZ = SCR_Z * TABLET_SCALE;
        const pressAmt = Math.min(1, tapPress);
        const hoverLift = 0.0135 * (1 - pressAmt) + 0.0005;
        _rTouchTipLocal.set(scrX, scrY, scrZ - hoverLift);

        // Ergonomic pullback so palm stays below-right & clear of the glass while fingertip arches onto (scrX, scrY, scrZ)
        _rTouchWristLocal.set(
          scrX + 0.068,
          scrY - 0.075,
          scrZ - 0.122 - 0.004 * pressAmt
        );
        _rTouchTipLocal.subtractToRef(_rTouchWristLocal, _rTouchHandFwdLocal);
        if (_rTouchHandFwdLocal.lengthSquared() > 1e-6) _rTouchHandFwdLocal.normalize();
        else _rTouchHandFwdLocal.set(-0.4, 0.45, 0.78).normalize();

        Vector3.LerpToRef(_rGripWristLocal, _rTouchWristLocal, touchReachBlend, _blendVecA);
        Vector3.TransformCoordinatesToRef(_blendVecA, tiltWM, _rWristW);

        Vector3.LerpToRef(_rGripHandFwdLocal, _rTouchHandFwdLocal, touchReachBlend, _blendVecA);
        if (_blendVecA.lengthSquared() > 1e-6) _blendVecA.normalize();
        Vector3.TransformNormalToRef(_blendVecA, tiltWM, _rHandFwdW);
        _rHandFwdW.normalize();

        Vector3.LerpToRef(_rGripThumbUpLocal, _rTouchThumbUpLocal, touchReachBlend, _blendVecA);
        if (_blendVecA.lengthSquared() > 1e-6) _blendVecA.normalize();
        Vector3.TransformNormalToRef(_blendVecA, tiltWM, _rThumbUpW);
        _rThumbUpW.normalize();

        const gripCurl = 0.46 * (1 - touchReachBlend) + 0.72 * touchReachBlend;
        const solveRightWithFinger = () => {
          solveTabletArmIK(
            rArm!,
            rElbow!,
            rWrist!,
            rMiddle1!,
            _tabShR,
            _tabPoleR,
            camWM,
            _rWristW,
            _rHandFwdW,
            _rThumbUpW,
            rUpperLen,
            rLowerLen,
            rArmRefLocal,
            rForeRefLocal,
            rThumbRefLocal
          );

          for (let i = 0; i < rAuxFingers.length; i++) {
            const fb = rAuxFingers[i];
            Quaternion.RotationAxisToRef(Vector3.Up(), gripCurl * fb.weight, _curlQ);
            if (!fb.node.rotationQuaternion) fb.node.rotationQuaternion = new Quaternion();
            fb.rest.multiplyToRef(_curlQ, fb.node.rotationQuaternion);
          }
          for (let i = 0; i < rThumbs.length; i++) {
            const tb = rThumbs[i];
            Quaternion.RotationAxisToRef(Vector3.Right(), (0.16 + 0.14 * touchReachBlend) * tb.weight, _curlQ);
            if (!tb.node.rotationQuaternion) tb.node.rotationQuaternion = new Quaternion();
            tb.rest.multiplyToRef(_curlQ, tb.node.rotationQuaternion);
          }

          if (touchReachBlend > 0.08 && rPoint1 && rPoint2 && rPoint3 && rPointTip) {
            rWrist!.computeWorldMatrix(true);
            Vector3.TransformCoordinatesToRef(_rTouchTipLocal, tiltWM, _rTipW);

            if (!rPoint1.rotationQuaternion) rPoint1.rotationQuaternion = new Quaternion();
            if (!rPoint2.rotationQuaternion) rPoint2.rotationQuaternion = new Quaternion();
            if (!rPoint3.rotationQuaternion) rPoint3.rotationQuaternion = new Quaternion();

            const gripP1 = rPoint1.rotationQuaternion.clone();
            const gripP2 = rPoint2.rotationQuaternion.clone();
            const gripP3 = rPoint3.rotationQuaternion.clone();

            rPoint1.rotationQuaternion.copyFrom(rPoint1BindRest);
            rPoint2.rotationQuaternion.copyFrom(rPoint2BindRest);
            rPoint3.rotationQuaternion.copyFrom(rPoint3BindRest);
            rPoint1.computeWorldMatrix(true);
            rPoint2.computeWorldMatrix(true);
            rPoint3.computeWorldMatrix(true);

            _rTipW.subtractToRef(rPoint1.absolutePosition, _pDir1);
            _pDir1.addInPlaceFromFloats(
              -_camFwdW.x * 0.018,
              -_camFwdW.y * 0.018 + 0.006,
              -_camFwdW.z * 0.018
            );
            if (_pDir1.lengthSquared() > 1e-6) {
              orientBoneToWorldDir(rPoint1, rPoint2, _pDir1);
            }

            _rTipW.subtractToRef(rPoint2.absolutePosition, _pDir2);
            _pDir2.addInPlaceFromFloats(
              -_camFwdW.x * 0.005,
              -_camFwdW.y * 0.005,
              -_camFwdW.z * 0.005
            );
            if (_pDir2.lengthSquared() > 1e-6) {
              orientBoneToWorldDir(rPoint2, rPoint3, _pDir2);
            }

            _rTipW.subtractToRef(rPoint3.absolutePosition, _pDir3);
            if (_pDir3.lengthSquared() > 1e-6) {
              orientBoneToWorldDir(rPoint3, rPointTip, _pDir3);
            }

            if (touchReachBlend < 0.995) {
              Quaternion.SlerpToRef(gripP1, rPoint1.rotationQuaternion, touchReachBlend, rPoint1.rotationQuaternion);
              Quaternion.SlerpToRef(gripP2, rPoint2.rotationQuaternion, touchReachBlend, rPoint2.rotationQuaternion);
              Quaternion.SlerpToRef(gripP3, rPoint3.rotationQuaternion, touchReachBlend, rPoint3.rotationQuaternion);
            }
            rPoint1.markAsDirty();
            rPoint2.markAsDirty();
            rPoint3.markAsDirty();
          } else {
            for (let i = 0; i < rGripFingers.length; i++) {
              const fb = rGripFingers[i];
              if (/point/i.test(fb.node.name)) {
                Quaternion.RotationAxisToRef(Vector3.Up(), 0.46 * fb.weight, _curlQ);
                if (!fb.node.rotationQuaternion) fb.node.rotationQuaternion = new Quaternion();
                fb.rest.multiplyToRef(_curlQ, fb.node.rotationQuaternion);
              }
            }
          }
        };

        solveRightWithFinger();
        // Feedback IK refinement so Joint_3_7 fingertip lands within <1mm of the exact clicked glass coordinate
        if (touchReachBlend > 0.25 && rPointTip) {
          for (let pass = 0; pass < 2; pass++) {
            rPointTip.computeWorldMatrix(true);
            _rTipW.subtractToRef(rPointTip.absolutePosition, _rTipErrW);
            const errSq = _rTipErrW.lengthSquared();
            if (errSq < 1e-7 || errSq > 0.025) break;
            _rWristW.addInPlaceFromFloats(
              _rTipErrW.x * touchReachBlend,
              _rTipErrW.y * touchReachBlend,
              _rTipErrW.z * touchReachBlend
            );
            solveRightWithFinger();
          }
        }
      }

      // Compute exact fisheye-compensated viewport coordinates of the 4 upright horizontal tablet screen corners
      screenFrameNode.computeWorldMatrix(true);
      cornerTL.computeWorldMatrix(true);
      cornerTR.computeWorldMatrix(true);
      cornerBL.computeWorldMatrix(true);
      cornerBR.computeWorldMatrix(true);

      const viewProj = camera.getTransformationMatrix();
      const tl = projectWorldToDistortedHtmlPoint(
        cornerTL.absolutePosition,
        viewProj,
        aspect,
        kDistort,
        edgeScale,
        _ndcScratch
      );
      const tr = projectWorldToDistortedHtmlPoint(
        cornerTR.absolutePosition,
        viewProj,
        aspect,
        kDistort,
        edgeScale,
        _ndcScratch
      );
      const bl = projectWorldToDistortedHtmlPoint(
        cornerBL.absolutePosition,
        viewProj,
        aspect,
        kDistort,
        edgeScale,
        _ndcScratch
      );
      const br = projectWorldToDistortedHtmlPoint(
        cornerBR.absolutePosition,
        viewProj,
        aspect,
        kDistort,
        edgeScale,
        _ndcScratch
      );

      return {
        visible: isCurrentlyVisible && menuBlend > 0.08,
        blend: menuBlend,
        tl,
        tr,
        bl,
        br,
        fingerU: smoothU,
        fingerV: smoothV,
        fingerPress: Math.min(1, tapPress),
      };
    },
    dispose() {
      if (fpOutdoorExcluded && fpExclusionWorld) {
        fpExclusionWorld.setOutdoorLightsExcluded(allMeshes, false);
      }
      matCache.forEach((e) => e.mat.dispose());
      matCache.clear();
      screenGlassMat.dispose();
      screenGlass.dispose();
      cornerTL.dispose();
      cornerTR.dispose();
      cornerBL.dispose();
      cornerBR.dispose();
      tabInst.dispose();
      armsInst.dispose();
      bodyAlignNode.dispose();
      screenFrameNode.dispose();
      tiltNode.dispose();
      armsRoot.dispose();
      root.dispose();
    },
  };
}

function buildWarHelmetMesh(
  tag: string,
  grimeBump: DynamicTexture | undefined,
  scene: Scene
): { mesh: Mesh; mat: PBRMaterial; tex: DynamicTexture } {
  const texSize = 512;
  const tex = new DynamicTexture(
    `helmetTex_${tag}`,
    { width: texSize, height: texSize },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
    undefined,
    false
  );
  tex.hasAlpha = true;
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#3b4331';
  ctx.fillRect(0, 0, texSize, texSize);

  // Subtle matte olive-drab steel/kevlar stipple & battle edge scuffs (NO chin strap)
  for (let i = 0; i < 3600; i++) {
    const px = Math.random() * texSize;
    const py = Math.random() * texSize;
    const shade = Math.random() > 0.5 ? 'rgba(84, 94, 70, 0.20)' : 'rgba(26, 30, 22, 0.22)';
    ctx.fillStyle = shade;
    ctx.fillRect(px, py, 2 + Math.random() * 4.5, 2 + Math.random() * 4);
  }
  // Faint metallic wear along lower rim region (v near 0.72..0.84) & dark inner liner (v > 0.84)
  for (let i = 0; i < 84; i++) {
    ctx.fillStyle = 'rgba(144, 150, 140, 0.36)';
    ctx.fillRect(Math.random() * texSize, texSize * (0.68 + Math.random() * 0.14), 4 + Math.random() * 14, 2);
  }
  ctx.fillStyle = '#191b18';
  ctx.fillRect(0, texSize * 0.83, texSize, texSize * 0.17);
  tex.update(false);
  applyMaxAnisotropy(tex, scene);

  const mat = new PBRMaterial(`helmetMat_${tag}`, scene);
  mat.albedoTexture = tex;
  mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  mat.alphaCutOff = 0.45;
  mat.roughness = 0.48;
  mat.metallic = 0.38;
  mat.backFaceCulling = false;
  if (grimeBump) {
    mat.bumpTexture = grimeBump;
    mat.bumpTexture.level = 0.24;
  }
  mat.environmentIntensity = 0.86;
  mat.directIntensity = 1.18;
  mat.maxSimultaneousLights = 10;

  // Classic combat steel/kevlar war helmet shell (outer dome + flared neck skirt + thick lip + inner liner)
  const radSegs = 28;
  const ringSegs = 11;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const evalShellPoint = (theta: number, phi: number, innerOffset: number): [number, number, number] => {
    const cosP = Math.cos(phi);
    const sinP = Math.sin(phi); // +1 = front brow (+Z), -1 = back nape (-Z)
    const front = Math.max(0, sinP);
    const back = Math.max(0, -sinP);
    const side = Math.abs(cosP);

    const f2 = front * front;
    const b2 = back * back;
    const s2 = side * side;

    // Rim elevation relative to Head_06 (eyes at y=+0.095..+0.120, skull crown+balaclava at +0.216)
    const rimY = 0.124 * f2 + 0.092 * s2 + 0.068 * b2;
    const crownY = 0.236;

    const domeAng = theta * (Math.PI * 0.52);
    const sinT = Math.sin(domeAng);
    const cosT = Math.cos(domeAng);

    // Subtle M1/PASGT flared skirt near bottom rim, fitted snugly around balaclava & skull
    const skirtT = Math.max(0, (theta - 0.62) / 0.38);
    const flare = skirtT * skirtT * (0.006 * f2 + 0.011 * s2 + 0.015 * b2);

    const rx = (0.098 + flare) * sinT - innerOffset * sinT;
    const rz = (0.116 * f2 + 0.106 * (1 - f2) + flare) * sinT - innerOffset * sinT;
    const x = cosP * rx;
    const z = 0.017 + sinP * rz;

    // Smooth elliptical crown-to-rim dome interpolation
    const yOuter = rimY + (crownY - rimY) * Math.pow(Math.max(0, cosT), 0.72);
    const y = yOuter - innerOffset * (0.65 + 0.35 * cosT);
    return [x, y, z];
  };

  // Rings 0..ringSegs = outer shell (crown -> rim), ringSegs+1..2*ringSegs+1 = inner liner (rim -> inner crown)
  const totalRings = (ringSegs + 1) * 2;
  for (let r = 0; r <= ringSegs; r++) {
    const theta = r / ringSegs;
    for (let s = 0; s <= radSegs; s++) {
      const phi = (s / radSegs) * Math.PI * 2;
      const [px, py, pz] = evalShellPoint(theta, phi, 0);
      positions.push(px, py, pz);
      uvs.push(s / radSegs, theta * 0.80);
    }
  }
  for (let r = ringSegs; r >= 0; r--) {
    const theta = r / ringSegs;
    const innerDepth = r === ringSegs ? 0.0080 : 0.0095;
    for (let s = 0; s <= radSegs; s++) {
      const phi = (s / radSegs) * Math.PI * 2;
      const [px, py, pz] = evalShellPoint(theta, phi, innerDepth);
      positions.push(px, py, pz);
      uvs.push(s / radSegs, 0.84 + (1 - theta) * 0.15);
    }
  }

  const stride = radSegs + 1;
  for (let r = 0; r < totalRings - 1; r++) {
    for (let s = 0; s < radSegs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const normals = new Array<number>(positions.length).fill(0);
  VertexData.ComputeNormals(positions, indices, normals);

  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.indices = indices;

  const mesh = new Mesh(`warHelmet_${tag}`, scene);
  vd.applyToMesh(mesh, false);
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.receiveShadows = true;

  return { mesh, mat, tex };
}

function buildBalaclavaFromHeadMesh(
  headMesh: Mesh,
  skeleton: Skeleton,
  tag: string,
  fabricBump: DynamicTexture | undefined,
  scene: Scene
): { mesh: Mesh; mat: PBRMaterial; tex: DynamicTexture } | null {
  const rawPos = headMesh.getVerticesData(VertexBuffer.PositionKind);
  const rawNorm = headMesh.getVerticesData(VertexBuffer.NormalKind);
  const rawInd = headMesh.getIndices();
  const bi = headMesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
  const bw = headMesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
  if (!rawPos || !rawInd || !bi || !bw) return null;

  skeleton.prepare();
  headMesh.computeWorldMatrix(true);
  const meshWM = headMesh.getWorldMatrix();
  const boneMats = skeleton.getTransformMatrices(headMesh);
  const nVerts = rawPos.length / 3;

  const newPos = new Float32Array(rawPos.length);
  const newNorm = rawNorm ? new Float32Array(rawNorm.length) : new Float32Array(rawPos.length);
  const newUvs = new Float32Array(nVerts * 2);
  const worldPosArr: Vector3[] = new Array(nVerts);

  const bm0 = new Matrix();
  const bm1 = new Matrix();
  const skinMat = new Matrix();
  const skinArr = new Float32Array(16);
  const invSkin = new Matrix();
  const vLocal = new Vector3();
  const nLocal = new Vector3();
  const vWorld = new Vector3();
  const nWorld = new Vector3();
  const vOutWorld = new Vector3();
  const vOutLocal = new Vector3();

  for (let i = 0; i < nVerts; i++) {
    const b0 = Math.max(0, Math.min(skeleton.bones.length - 1, bi[i * 4]));
    const b1 = Math.max(0, Math.min(skeleton.bones.length - 1, bi[i * 4 + 1]));
    const w0 = bw[i * 4];
    const w1 = bw[i * 4 + 1];
    const wSum = w0 + w1 > 1e-4 ? w0 + w1 : 1;
    const nw0 = w0 / wSum;
    const nw1 = w1 / wSum;

    Matrix.FromArrayToRef(boneMats, b0 * 16, bm0);
    Matrix.FromArrayToRef(boneMats, b1 * 16, bm1);
    const m0 = bm0.m;
    const m1 = bm1.m;
    for (let k = 0; k < 16; k++) {
      skinArr[k] = m0[k] * nw0 + m1[k] * nw1;
    }
    Matrix.FromArrayToRef(skinArr, 0, skinMat);
    skinMat.multiplyToRef(meshWM, skinMat);
    skinMat.invertToRef(invSkin);

    vLocal.set(rawPos[i * 3], rawPos[i * 3 + 1], rawPos[i * 3 + 2]);
    Vector3.TransformCoordinatesToRef(vLocal, skinMat, vWorld);
    worldPosArr[i] = vWorld.clone();

    if (rawNorm) {
      nLocal.set(rawNorm[i * 3], rawNorm[i * 3 + 1], rawNorm[i * 3 + 2]);
      Vector3.TransformNormalToRef(nLocal, skinMat, nWorld);
    } else {
      vWorld.subtractToRef(new Vector3(0, 1.62, 0.01), nWorld);
    }
    if (nWorld.lengthSquared() > 1e-6) nWorld.normalize();
    else nWorld.set(0, 0, 1);

    // 4.8mm outward knit wool shell over skull, cheeks, nose, jaw & neck (prevents any skin z-fighting)
    const inflateM = vWorld.y > 1.48 ? 0.0048 : 0.0032;
    vWorld.addToRef(nWorld.scale(inflateM), vOutWorld);
    Vector3.TransformCoordinatesToRef(vOutWorld, invSkin, vOutLocal);
    newPos[i * 3] = vOutLocal.x;
    newPos[i * 3 + 1] = vOutLocal.y;
    newPos[i * 3 + 2] = vOutLocal.z;
    if (rawNorm) {
      newNorm[i * 3] = rawNorm[i * 3];
      newNorm[i * 3 + 1] = rawNorm[i * 3 + 1];
      newNorm[i * 3 + 2] = rawNorm[i * 3 + 2];
    }

    const angU = (Math.atan2(vWorld.x, vWorld.z) / (Math.PI * 2) + 1) % 1;
    const normV = Math.max(0.02, Math.min(0.98, (vWorld.y - 1.45) / 0.34));
    newUvs[i * 2] = angU;
    newUvs[i * 2 + 1] = normV;
  }

  // Carve clean eye-slit opening directly over Object_9 eyes (|x| < 0.047, y: 1.635..1.674, z > 0.046)
  const keptIndices: number[] = [];
  for (let t = 0; t < rawInd.length; t += 3) {
    const ia = rawInd[t];
    const ib = rawInd[t + 1];
    const ic = rawInd[t + 2];
    const pa = worldPosArr[ia];
    const pb = worldPosArr[ib];
    const pc = worldPosArr[ic];
    const cx = (pa.x + pb.x + pc.x) / 3;
    const cy = (pa.y + pb.y + pc.y) / 3;
    const cz = (pa.z + pb.z + pc.z) / 3;
    if (cy < 1.462) continue;
    if (Math.abs(cx) < 0.047 && cy > 1.634 && cy < 1.674 && cz > 0.046) continue;
    keptIndices.push(ia, ib, ic);
  }

  const texSize = IS_MOBILE ? 256 : 512;
  const tex = new DynamicTexture(
    `balaclavaTex_${tag}`,
    { width: texSize, height: texSize },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
    undefined,
    false
  );
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#17181b';
  ctx.fillRect(0, 0, texSize, texSize);
  // Crisp ribbed wool knit vertical ribbing & tactical seam grain
  const stepX = texSize === 512 ? 4 : 3;
  const stepY = texSize === 512 ? 5 : 4;
  for (let x = 0; x < texSize; x += stepX) {
    ctx.fillStyle = x % (stepX * 2) === 0 ? 'rgba(46, 48, 53, 0.40)' : 'rgba(9, 10, 12, 0.48)';
    ctx.fillRect(x, 0, 1.5, texSize);
  }
  for (let y = 0; y < texSize; y += stepY) {
    ctx.fillStyle = 'rgba(30, 32, 36, 0.28)';
    ctx.fillRect(0, y, texSize, 1.5);
  }
  tex.update(false);
  applyMaxAnisotropy(tex, scene);

  const mat = new PBRMaterial(`balaclavaMat_${tag}`, scene);
  mat.albedoTexture = tex;
  mat.roughness = 0.90;
  mat.metallic = 0.02;
  mat.backFaceCulling = false;
  mat.forceDepthWrite = true;
  if (fabricBump) {
    mat.bumpTexture = fabricBump;
    mat.bumpTexture.level = 0.58;
  }
  if (!IS_MOBILE) {
    mat.sheen.isEnabled = true;
    mat.sheen.intensity = 0.22;
    mat.sheen.roughness = 0.78;
    mat.sheen.color = new Color3(0.28, 0.29, 0.31);
  }
  mat.environmentIntensity = 0.78;
  mat.directIntensity = 1.16;
  mat.maxSimultaneousLights = 10;

  const mesh = new Mesh(`balaclava_${tag}`, scene);
  mesh.setVerticesData(VertexBuffer.PositionKind, newPos, false);
  mesh.setVerticesData(VertexBuffer.NormalKind, newNorm, false);
  mesh.setVerticesData(VertexBuffer.UVKind, newUvs, false);
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, new Float32Array(bi), false, 4);
  mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, new Float32Array(bw), false, 4);
  mesh.setIndices(keptIndices);

  mesh.parent = headMesh.parent;
  mesh.position.copyFrom(headMesh.position);
  if (headMesh.rotationQuaternion) {
    mesh.rotationQuaternion = headMesh.rotationQuaternion.clone();
  } else {
    mesh.rotation.copyFrom(headMesh.rotation);
  }
  mesh.scaling.copyFrom(headMesh.scaling);
  mesh.skeleton = skeleton;
  mesh.numBoneInfluencers = headMesh.numBoneInfluencers || 4;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.isVisible = true;
  mesh.setEnabled(true);
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  mesh.material = mat;

  return { mesh, mat, tex };
}

function createSoldierInstance(
  container: AssetContainer,
  tag: string,
  heldWeaponId: WeaponId | null,
  weaponContainers: Map<WeaponId, AssetContainer>,
  world: TrenchWorld,
  scene: Scene,
  fabricBump?: DynamicTexture,
  grimeBump?: DynamicTexture
): SoldierInstance {
  const inst = container.instantiateModelsToScene((name) => `soldier_${tag}_${name}`, false);

  inst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  const root = new TransformNode(`soldierRoot_${tag}`, scene);
  const pivot = new TransformNode(`soldierPivot_${tag}`, scene);
  pivot.parent = root;

  inst.rootNodes.forEach((rn) => {
    rn.parent = pivot;
  });

  const allMeshes: AbstractMesh[] = [];
  const collectMeshes = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      node.isPickable = false;
      if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
      allMeshes.push(node);
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) {
        collectMeshes(c);
      }
    });
  };
  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) {
      collectMeshes(rn);
    }
  });

  const activeMeshes = allMeshes.filter((m) => m.name !== '__root__' && !m.name.endsWith('__root__'));
  const hasExistingSkeleton = activeMeshes.some((m) => m.skeleton !== null) || inst.skeletons.length > 0;

  const shadowMeshes: AbstractMesh[] = [];
  activeMeshes.forEach((m) => {
    if (/Object_6|Object_12/i.test(m.name)) {
      m.isVisible = false;
    }
    if (hasExistingSkeleton) {
      m.alwaysSelectAsActiveMesh = true;
    }
    if (!m.isVisible) return;
    world.addShadowCaster(m);
    shadowMeshes.push(m);
  });

  const allTransformNodes: TransformNode[] = [];
  const collectTransforms = (n: TransformNode) => {
    allTransformNodes.push(n);
    n.getChildTransformNodes(true).forEach((c) => collectTransforms(c));
  };
  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode) collectTransforms(rn);
  });

  root.computeWorldMatrix(true);
  const bodyRefMeshes = hasExistingSkeleton
    ? activeMeshes
    : activeMeshes[0]
      ? [activeMeshes[0]]
      : activeMeshes;
  let minV = new Vector3(Infinity, Infinity, Infinity);
  let maxV = new Vector3(-Infinity, -Infinity, -Infinity);
  bodyRefMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
    maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
  });

  const rawHeight = Math.max(0.05, maxV.y - minV.y);
  const normScale = 1.78 / rawHeight;
  pivot.scaling.setAll(normScale);

  // Rotate A-pose arms from Z-axis onto X-axis (+90° around Y) if wider along Z than X
  const rawWidthX = maxV.x - minV.x;
  const rawWidthZ = maxV.z - minV.z;
  let yawTurn = rawWidthZ > rawWidthX * 1.18 ? Math.PI / 2 : 0;
  if (yawTurn !== 0) {
    pivot.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), yawTurn);
  }

  root.computeWorldMatrix(true);
  minV = new Vector3(Infinity, Infinity, Infinity);
  maxV = new Vector3(-Infinity, -Infinity, -Infinity);
  bodyRefMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
    maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
  });

  const cx0 = (minV.x + maxV.x) * 0.5;
  const cz0 = (minV.z + maxV.z) * 0.5;
  pivot.position.set(-cx0, -minV.y, -cz0);
  root.computeWorldMatrix(true);

  // Verify toes point toward +Z (footAvgZ - shinAvgZ > 0), flipping 180° if facing -Z
  let footZSum = 0;
  let footCount = 0;
  let shinZSum = 0;
  let shinCount = 0;
  const _vCheck = new Vector3();
  for (const checkMesh of bodyRefMeshes) {
    const cPos = checkMesh.getVerticesData(VertexBuffer.PositionKind);
    if (!cPos || cPos.length === 0) continue;
    checkMesh.computeWorldMatrix(true);
    const wm = checkMesh.getWorldMatrix();
    for (let i = 0; i < cPos.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(cPos[i], cPos[i + 1], cPos[i + 2], wm, _vCheck);
      if (_vCheck.y < 0.22) {
        footZSum += _vCheck.z;
        footCount++;
      } else if (_vCheck.y >= 0.25 && _vCheck.y <= 0.45) {
        shinZSum += _vCheck.z;
        shinCount++;
      }
    }
  }
  if (footCount > 0 && shinCount > 0) {
    const footAvgZ = footZSum / footCount;
    const shinAvgZ = shinZSum / shinCount;
    if (footAvgZ - shinAvgZ < -0.01) {
      yawTurn += Math.PI;
      pivot.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), yawTurn);
      root.computeWorldMatrix(true);
      minV = new Vector3(Infinity, Infinity, Infinity);
      maxV = new Vector3(-Infinity, -Infinity, -Infinity);
      bodyRefMeshes.forEach((m) => {
        m.computeWorldMatrix(true);
        const bi = m.getBoundingInfo();
        minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
        maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
      });
    }
  }

  const basePivotRot =
    yawTurn !== 0 ? Quaternion.RotationAxis(Vector3.Up(), yawTurn) : Quaternion.Identity();
  const cx = (minV.x + maxV.x) * 0.5;
  const cz = (minV.z + maxV.z) * 0.5;
  const basePivotPos = new Vector3(-cx, -minV.y, -cz);
  pivot.position.copyFrom(basePivotPos);
  root.computeWorldMatrix(true);
  allTransformNodes.forEach((n) => n.computeWorldMatrix(true));

  let proceduralSkeleton: Skeleton | undefined;
  if (!hasExistingSkeleton) {
    const auto = autoRigSoldier1(activeMeshes, tag, scene);
    if (auto) {
      proceduralSkeleton = auto.skeleton;
      allTransformNodes.push(...auto.nodes);
      root.computeWorldMatrix(true);
      allTransformNodes.forEach((n) => n.computeWorldMatrix(true));
    }
  }

  const joints: RiggedJoints = {
    hipsUnitsPerMeter: 1,
    leftRestDrop: 0,
    rightRestDrop: 0,
  };
  const hips = findNodeByRegex(allTransformNodes, /Hips/i);
  const spineLower = findNodeByRegex(allTransformNodes, /:Spine(_|$)|Spine_02|Spine$/i);
  const spine = findNodeByRegex(allTransformNodes, /Spine1|Spine_03|Spine$/i) ?? spineLower;
  const spineUpper = findNodeByRegex(allTransformNodes, /Spine2|Spine_04/i);
  const head = findNodeByRegex(allTransformNodes, /:Head(_|$)|Head_06|Head$/i);
  const headTip = findNodeByRegex(allTransformNodes, /HeadTop_End|RightEye/i);
  const neck = findNodeByRegex(allTransformNodes, /Neck/i);
  const leftClavicle = findNodeByRegex(allTransformNodes, /LeftShoulder/i);
  const rightClavicle = findNodeByRegex(allTransformNodes, /RightShoulder/i);
  const leftArmResolved = findNodeByRegex(allTransformNodes, /LeftArm/i);
  const rightArmResolved = findNodeByRegex(allTransformNodes, /RightArm/i);
  const leftForeArm = findNodeByRegex(allTransformNodes, /LeftForeArm/i);
  const rightForeArm = findNodeByRegex(allTransformNodes, /RightForeArm/i);
  const leftHand =
    findNodeByRegex(allTransformNodes, /LeftHand_0|LeftHand$/i) ??
    findNodeByRegex(allTransformNodes, /LeftHand/i);
  const rightHand =
    findNodeByRegex(allTransformNodes, /RightHand_0|RightHand$/i) ??
    findNodeByRegex(allTransformNodes, /RightHand/i);
  const leftUpLeg = findNodeByRegex(allTransformNodes, /LeftUpLeg/i);
  const rightUpLeg = findNodeByRegex(allTransformNodes, /RightUpLeg/i);
  const leftLeg = findNodeByRegex(allTransformNodes, /LeftLeg/i);
  const rightLeg = findNodeByRegex(allTransformNodes, /RightLeg/i);
  const leftFoot = findNodeByRegex(allTransformNodes, /LeftFoot/i);
  const rightFoot = findNodeByRegex(allTransformNodes, /RightFoot/i);
  const leftToe = findNodeByRegex(allTransformNodes, /LeftToeBase/i);
  const rightToe = findNodeByRegex(allTransformNodes, /RightToeBase/i);

  const isRigged = Boolean(hips && leftUpLeg && rightUpLeg);

  if (isRigged && hips) {
    hips.parent?.computeWorldMatrix(true);
    const parentWM = hips.parent ? hips.parent.getWorldMatrix() : Matrix.Identity();
    const worldPerUnit = Vector3.TransformNormal(Vector3.Up(), parentWM).length();
    joints.hipsUnitsPerMeter = worldPerUnit > 1e-5 ? 1 / worldPerUnit : 1;
    const invParentWM = Matrix.Invert(parentWM);
    joints.hipsDownLocal = Vector3.TransformNormal(Vector3.Down(), invParentWM);
    joints.hipsRightLocal = Vector3.TransformNormal(Vector3.Right(), invParentWM);

    joints.hips = hips;
    joints.hipsRestPos = hips.position.clone();
    joints.hipsRestRot = captureRestQuaternion(hips);
    joints.hipsYaw = calibratePureWorldAxis(hips, Vector3.Up());
    joints.hipsFwd = calibratePureWorldAxis(hips, Vector3.Right());
    joints.hipsRoll = calibratePureWorldAxis(hips, Vector3.Forward());

    if (spineLower && spineLower !== spine) {
      joints.spineLower = spineLower;
      joints.spineLowerRest = captureRestQuaternion(spineLower);
      const lowChild = spine ?? head ?? getChildBone(spineLower);
      joints.spineLowerLeanFwd = calibrateWorldAxis(spineLower, lowChild, Vector3.Forward());
      joints.spineLowerLeanSide = calibrateWorldAxis(spineLower, lowChild, Vector3.Right());
      joints.spineLowerTwist = calibrateWorldAxis(spineLower, lowChild, Vector3.Right(), Vector3.Up());
    }

    joints.spine = spine;
    joints.spineRest = captureRestQuaternion(spine);
    const midChild = spineUpper ?? neck ?? head ?? getChildBone(spine);
    joints.spineLeanFwd = calibrateWorldAxis(spine, midChild, Vector3.Forward());
    joints.spineLeanSide = calibrateWorldAxis(spine, midChild, Vector3.Right());
    joints.spineTwist = calibrateWorldAxis(spine, midChild, Vector3.Right(), Vector3.Up());

    if (spineUpper && spineUpper !== spine) {
      joints.spineUpper = spineUpper;
      joints.spineUpperRest = captureRestQuaternion(spineUpper);
      const upChild = neck ?? head ?? getChildBone(spineUpper);
      joints.spineUpperLeanFwd = calibrateWorldAxis(spineUpper, upChild, Vector3.Forward());
      joints.spineUpperLeanSide = calibrateWorldAxis(spineUpper, upChild, Vector3.Right());
      joints.spineUpperTwist = calibrateWorldAxis(spineUpper, upChild, Vector3.Right(), Vector3.Up());
    }

    joints.head = head;
    joints.headRest = captureRestQuaternion(head);
    joints.headYaw = calibrateWorldAxis(head, headTip, Vector3.Right(), Vector3.Up());
    joints.headPitch = calibrateWorldAxis(head, headTip, Vector3.Forward());
    joints.headRoll = calibrateWorldAxis(head, headTip, Vector3.Right());
    joints.neck = neck;
    joints.neckRest = captureRestQuaternion(neck);
    joints.neckPitch = calibrateWorldAxis(neck, head, Vector3.Forward());
    joints.neckRoll = calibrateWorldAxis(neck, head, Vector3.Right());

    if (leftClavicle && leftArmResolved) {
      joints.leftClavicle = leftClavicle;
      joints.leftClavicleRest = captureRestQuaternion(leftClavicle);
      joints.leftClavicleDrop = calibrateWorldAxis(leftClavicle, leftArmResolved, Vector3.Down());
      joints.leftClavicleFwd = calibrateWorldAxis(leftClavicle, leftArmResolved, Vector3.Forward());
    }
    if (rightClavicle && rightArmResolved) {
      joints.rightClavicle = rightClavicle;
      joints.rightClavicleRest = captureRestQuaternion(rightClavicle);
      joints.rightClavicleDrop = calibrateWorldAxis(rightClavicle, rightArmResolved, Vector3.Down());
      joints.rightClavicleFwd = calibrateWorldAxis(rightClavicle, rightArmResolved, Vector3.Forward());
    }

    if (leftArmResolved && rightArmResolved) {
      const targetArmAngle = 0.28;
      joints.leftArm = leftArmResolved;
      joints.leftArmRest = captureRestQuaternion(leftArmResolved);
      joints.leftArmDown = calibrateWorldAxis(leftArmResolved, leftForeArm, Vector3.Down());
      if (leftForeArm) {
        const dirL = leftForeArm.absolutePosition.subtract(leftArmResolved.absolutePosition).normalize();
        const angleL = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(dirL, Vector3.Down()))));
        joints.leftRestDrop = Math.max(0, angleL - targetArmAngle);
      }

      joints.rightArm = rightArmResolved;
      joints.rightArmRest = captureRestQuaternion(rightArmResolved);
      joints.rightArmDown = calibrateWorldAxis(rightArmResolved, rightForeArm, Vector3.Down());
      if (rightForeArm) {
        const dirR = rightForeArm.absolutePosition.subtract(rightArmResolved.absolutePosition).normalize();
        const angleR = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(dirR, Vector3.Down()))));
        joints.rightRestDrop = Math.max(0, angleR - targetArmAngle);
      }

      if (joints.leftArmRest && joints.leftArmDown) {
        leftArmResolved.rotationQuaternion = joints.leftArmRest.multiply(
          Quaternion.RotationAxis(joints.leftArmDown.axis, joints.leftRestDrop * joints.leftArmDown.sign)
        );
        allTransformNodes.forEach((n) => n.computeWorldMatrix(true));
      }
      joints.leftArmFwd = calibrateWorldAxis(leftArmResolved, leftForeArm, Vector3.Forward());
      joints.leftArmIn = calibrateWorldAxis(leftArmResolved, leftForeArm, Vector3.Right());
      joints.leftForeArm = leftForeArm;
      joints.leftForeArmRest = captureRestQuaternion(leftForeArm);
      joints.leftForeArmBend = calibrateWorldAxis(leftForeArm, leftHand, Vector3.Forward());
      if (joints.leftArmRest) {
        leftArmResolved.rotationQuaternion = joints.leftArmRest.clone();
      }

      if (joints.rightArmRest && joints.rightArmDown) {
        rightArmResolved.rotationQuaternion = joints.rightArmRest.multiply(
          Quaternion.RotationAxis(
            joints.rightArmDown.axis,
            joints.rightRestDrop * joints.rightArmDown.sign
          )
        );
        allTransformNodes.forEach((n) => n.computeWorldMatrix(true));
      }
      joints.rightArmFwd = calibrateWorldAxis(rightArmResolved, rightForeArm, Vector3.Forward());
      joints.rightArmIn = calibrateWorldAxis(rightArmResolved, rightForeArm, Vector3.Left());
      joints.rightForeArm = rightForeArm;
      joints.rightForeArmRest = captureRestQuaternion(rightForeArm);
      joints.rightForeArmBend = calibrateWorldAxis(rightForeArm, rightHand, Vector3.Forward());
      if (joints.rightArmRest) {
        rightArmResolved.rotationQuaternion = joints.rightArmRest.clone();
      }

      joints.leftHand = leftHand;
      joints.rightHand = rightHand;
      joints.leftIK = collectHandIKNodes(allTransformNodes, 'Left', true);
      joints.rightIK = collectHandIKNodes(allTransformNodes, 'Right', true);
    }

    joints.leftUpLeg = leftUpLeg;
    joints.leftUpLegRest = captureRestQuaternion(leftUpLeg);
    joints.leftUpLegFwd = calibrateWorldAxis(leftUpLeg, leftLeg, Vector3.Forward());
    joints.leftUpLegOut = calibrateWorldAxis(leftUpLeg, leftLeg, Vector3.Left());
    joints.leftUpLegTwist = calibrateWorldAxis(leftUpLeg, leftLeg, Vector3.Right(), Vector3.Up());

    joints.rightUpLeg = rightUpLeg;
    joints.rightUpLegRest = captureRestQuaternion(rightUpLeg);
    joints.rightUpLegFwd = calibrateWorldAxis(rightUpLeg, rightLeg, Vector3.Forward());
    joints.rightUpLegOut = calibrateWorldAxis(rightUpLeg, rightLeg, Vector3.Right());
    joints.rightUpLegTwist = calibrateWorldAxis(rightUpLeg, rightLeg, Vector3.Left(), Vector3.Up());

    joints.leftLeg = leftLeg;
    joints.leftLegRest = captureRestQuaternion(leftLeg);
    joints.leftLegBend = calibrateWorldAxis(leftLeg, leftFoot, Vector3.Backward());

    joints.rightLeg = rightLeg;
    joints.rightLegRest = captureRestQuaternion(rightLeg);
    joints.rightLegBend = calibrateWorldAxis(rightLeg, rightFoot, Vector3.Backward());
    joints.leftFoot = leftFoot;
    joints.leftFootRest = captureRestQuaternion(leftFoot);
    joints.leftFootDrop = calibratePureWorldAxis(leftFoot, Vector3.Right());
    joints.rightFoot = rightFoot;
    joints.rightFootRest = captureRestQuaternion(rightFoot);
    joints.rightFootDrop = calibratePureWorldAxis(rightFoot, Vector3.Right());

    if (leftToe) {
      joints.leftToe = leftToe;
      joints.leftToeRest = captureRestQuaternion(leftToe);
      joints.leftToeCurl = calibratePureWorldAxis(leftToe, Vector3.Right());
    }
    if (rightToe) {
      joints.rightToe = rightToe;
      joints.rightToeRest = captureRestQuaternion(rightToe);
      joints.rightToeCurl = calibratePureWorldAxis(rightToe, Vector3.Right());
    }
  }

  let balaclavaMesh: Mesh | undefined;
  let balaclavaMat: PBRMaterial | undefined;
  let balaclavaTex: DynamicTexture | undefined;
  const headBaseMesh = activeMeshes.find((m) => /Object_10/i.test(m.name));
  const rigSkeleton = headBaseMesh?.skeleton ?? inst.skeletons[0] ?? proceduralSkeleton;
  if (headBaseMesh instanceof Mesh && rigSkeleton) {
    const builtBala = buildBalaclavaFromHeadMesh(headBaseMesh, rigSkeleton, tag, fabricBump, scene);
    if (builtBala) {
      balaclavaMesh = builtBala.mesh;
      balaclavaMat = builtBala.mat;
      balaclavaTex = builtBala.tex;
      world.addShadowCaster(balaclavaMesh);
      shadowMeshes.push(balaclavaMesh);
    }
  }

  let headAttach: TransformNode | undefined;
  let helmetRoot: TransformNode | undefined;
  let helmetMesh: Mesh | undefined;
  let helmetMat: PBRMaterial | undefined;
  let helmetTex: DynamicTexture | undefined;
  if (joints.head) {
    joints.head.computeWorldMatrix(true);
    const headWM = joints.head.getWorldMatrix();
    const headDet = headWM.determinant();
    const pNoTrans = headWM.clone();
    pNoTrans.setTranslation(Vector3.Zero());
    const invP = Matrix.Invert(pNoTrans);
    // Cancel negative-determinant glTF __root__ reflection (det < 0) so headAttach is upright (+Y) & forward (+Z)
    const uMat = headDet < 0 ? Matrix.Scaling(1, 1, -1).multiply(invP) : invP;
    const uScale = new Vector3();
    const uRot = new Quaternion();
    uMat.decompose(uScale, uRot, new Vector3());

    headAttach = new TransformNode(`headAttach_${tag}`, scene);
    headAttach.parent = joints.head;
    headAttach.position.set(0, 0, 0);
    headAttach.rotationQuaternion = uRot;
    headAttach.scaling.set(
      Math.max(1e-4, Math.abs(uScale.x)),
      Math.max(1e-4, Math.abs(uScale.y)),
      (headDet < 0 ? -1 : 1) * Math.max(1e-4, Math.abs(uScale.z))
    );

    const builtHelmet = buildWarHelmetMesh(tag, grimeBump, scene);
    helmetRoot = new TransformNode(`helmetRoot_${tag}`, scene);
    helmetRoot.parent = headAttach;
    helmetMesh = builtHelmet.mesh;
    helmetMat = builtHelmet.mat;
    helmetTex = builtHelmet.tex;
    helmetMesh.parent = helmetRoot;
    world.addShadowCaster(helmetMesh);
  }

  const allInstanceMeshes = balaclavaMesh ? [...activeMeshes, balaclavaMesh] : activeMeshes;
  const uniqueGeoMeshes = new Set<AbstractMesh>();
  const bloodStainMaterials = new Map<AbstractMesh, BloodStainSlot>();

  let heldWeapon: WeaponAttachment | undefined;
  if (isRigged && rightHand && heldWeaponId) {
    const wContainer = weaponContainers.get(heldWeaponId);
    if (wContainer) {
      heldWeapon = createNormalizedWeapon(
        heldWeaponId,
        wContainer,
        `${tag}_${heldWeaponId}`,
        world,
        scene,
        true
      );
    }
  }

  let leftFlashlight: SoldierInstance['leftFlashlight'];
  if (isRigged) {
    const builtLeftFlash = buildTacticalFlashlightMesh(`${tag}_leftFlash`, scene, 0.01);
    builtLeftFlash.meshes.forEach((m) => {
      m.isVisible = false;
    });
    leftFlashlight = {
      root: builtLeftFlash.root,
      meshes: builtLeftFlash.meshes,
      lensMat: builtLeftFlash.lensMat,
      dispose: builtLeftFlash.dispose,
    };
  }


  return {
    root,
    pivot,
    basePivotRot,
    meshes: allInstanceMeshes,
    joints,
    isRigged,
    baseScale: normScale,
    basePivotPos,
    crouchBlend: 0,
    slideBlend: 0,
    downBlend: 0,
    lastPivotPitch: 0,
    lastPivotYaw: 0,
    lastPivotRoll: 0,
    lastHipDropM: 0,
    skeleton: proceduralSkeleton,
    headAttach,
    balaclavaMesh,
    helmetRoot,
    helmetMesh,
    helmetMat,
    helmetTex,
    balaclavaMat,
    balaclavaTex,
    uniqueGeoMeshes,
    bloodStainMaterials,
    ragdollCalibration: isRigged
      ? calibrateHumanoidRig({
          root,
          pivot,
          hips: joints.hips,
          spineLower: joints.spineLower,
          spine: joints.spine,
          spineUpper: joints.spineUpper,
          neck: joints.neck,
          head: joints.head,
          leftArm: joints.leftArm,
          leftForeArm: joints.leftForeArm,
          leftHand: joints.leftHand,
          rightArm: joints.rightArm,
          rightForeArm: joints.rightForeArm,
          rightHand: joints.rightHand,
          leftUpLeg: joints.leftUpLeg,
          leftLeg: joints.leftLeg,
          leftFoot: joints.leftFoot,
          leftToe: joints.leftToe,
          rightUpLeg: joints.rightUpLeg,
          rightLeg: joints.rightLeg,
          rightFoot: joints.rightFoot,
          rightToe: joints.rightToe,
        })
      : undefined,
    heldWeapon,
    leftFlashlight,
    dispose() {
      leftFlashlight?.dispose();
      heldWeapon?.dispose();
      if (helmetMesh) world.removeShadowCaster(helmetMesh);
      helmetMesh?.dispose();
      helmetRoot?.dispose();
      helmetMat?.dispose();
      helmetTex?.dispose();
      headAttach?.dispose();
      if (balaclavaMesh) world.removeShadowCaster(balaclavaMesh);
      balaclavaMesh?.dispose();
      balaclavaMat?.dispose();
      balaclavaTex?.dispose();
      bloodStainMaterials.forEach((slot) => {
        slot.mat.dispose();
        slot.dynTex.dispose();
      });
      bloodStainMaterials.clear();
      proceduralSkeleton?.dispose();
      shadowMeshes.forEach((m) => world.removeShadowCaster(m));
      inst.dispose();
      pivot.dispose();
      root.dispose();
    },
  };
}

interface PoseHitImpulse {
  deathProgress?: number;
  fallPitchDir?: number;
  deathStyle?: DeathStyle;
  deadSeed?: number;
  deathEndYaw?: number;
  deathStartPitch?: number;
  deathStartYaw?: number;
  deathStartRoll?: number;
  deathStartHipDropM?: number;
  severedParts?: SeveredPartsMap;
  headOffP?: number;
  headOffR?: number;
  torsoOffP?: number;
  torsoOffR?: number;
  limbOffL?: number;
  limbOffR?: number;
  agonyIntensity?: number;
  deathStartCrouchBlend?: number;
  fwdSpeed?: number;
  strafeSpeed?: number;
}

function resetHandAndFingersRelaxed(ik: HandIKNodes | undefined, curl = 0.30): void {
  if (!ik) return;
  ik.hand.rotationQuaternion = ik.handRest.clone();
  for (const fb of ik.fingers) {
    const c = (/Index/i.test(fb.node.name) ? curl * 0.72 : curl) * fb.weight;
    fb.node.rotationQuaternion = fb.rest.multiply(Quaternion.RotationAxis(Vector3.Right(), c));
  }
  for (const tb of ik.thumbBones) {
    tb.node.rotationQuaternion = tb.rest.multiply(Quaternion.RotationAxis(Vector3.Right(), curl * 0.65 * tb.weight));
  }
}

const _poseQuat = new Quaternion();
const _poseQuatRoll = new Quaternion();
const _poseVec = new Vector3();

function composeLyingPivotQuat(pitch: number, yaw: number, spineRoll: number, out: Quaternion): void {
  Quaternion.RotationYawPitchRollToRef(yaw, pitch, 0, out);
  if (Math.abs(spineRoll) > 1e-4) {
    Quaternion.RotationAxisToRef(_UNIT_UP, spineRoll, _poseQuatRoll);
    out.multiplyInPlace(_poseQuatRoll);
  }
}

function animateSoldierPose(
  inst: SoldierInstance,
  dt: number,
  speedMs: number,
  stridePhase: number,
  crawlPhase: number,
  isCrouching: boolean,
  isSliding: boolean,
  isAirborne: boolean,
  leanValue: number,
  elapsedSec: number,
  headLookYaw: number,
  aimPitch: number,
  flinchAmount: number,
  recoilKick: number,
  status: NpcCombatStatus,
  deathDir: number,
  phaseOffset: number,
  injuredSide: 'left' | 'right' = 'left',
  impulse?: PoseHitImpulse
): void {
  const isDown = status !== 'active';
  const blendRate = 1 - Math.exp(-12 * dt);
  inst.crouchBlend += ((isCrouching && !isDown ? 1 : 0) - inst.crouchBlend) * blendRate;
  inst.slideBlend += ((isSliding && !isDown ? 1 : 0) - inst.slideBlend) * blendRate;
  const targetDownRate = status === 'dead' ? 7.2 : 7.5;
  inst.downBlend += ((isDown ? 1 : 0) - inst.downBlend) * (1 - Math.exp(-targetDownRate * dt));

  const cb = inst.crouchBlend;
  const sb = inst.slideBlend;
  const db = inst.downBlend;
  const j = inst.joints;

  const dp = Math.max(0, Math.min(1, impulse?.deathProgress ?? db));
  const fallSign = impulse?.fallPitchDir ?? 1;
  const deathStyle = impulse?.deathStyle ?? 'supine_sprawl';
  const deadSeed = impulse?.deadSeed ?? 0.35;
  const deathEndYaw = impulse?.deathEndYaw ?? deathDir * (0.12 + deadSeed * 0.16);
  const startPitch = impulse?.deathStartPitch ?? 0;
  const startYaw = impulse?.deathStartYaw ?? 0;
  const startRoll = impulse?.deathStartRoll ?? 0;
  const startHipDrop = impulse?.deathStartHipDropM ?? 0;
  const crouchOnDeath = isDown ? Math.max(0, Math.min(1, impulse?.deathStartCrouchBlend ?? 0)) : 0;
  const severed = impulse?.severedParts;
  const headImpP = impulse?.headOffP ?? 0;
  const headImpR = impulse?.headOffR ?? 0;
  const torsoImpP = impulse?.torsoOffP ?? 0;
  const torsoImpR = impulse?.torsoOffR ?? 0;
  const limbImpL = impulse?.limbOffL ?? 0;
  const limbImpR = impulse?.limbOffR ?? 0;

  // Smooth gravity-accelerated multi-joint human collapse (knee/hip muscle release -> torso/neck lag -> soft mud cushion)
  const buckle = Math.min(1, dp / 0.34);
  const buckleSmooth = buckle * buckle * (3 - 2 * buckle);
  const dropNorm = Math.max(0, Math.min(1, (dp - 0.08) / 0.76));
  const gravityDropRaw = Math.pow(dropNorm, 2.02) * (1.18 - 0.18 * dropNorm);
  const kneeStageRaw = Math.min(1, dp / 0.42);
  const kneeStage = kneeStageRaw * kneeStageRaw * (3 - 2 * kneeStageRaw);
  const tipStageRaw = Math.max(0, Math.min(1, (dp - 0.36) / 0.52));
  const tipStage = Math.pow(tipStageRaw, 1.82) * (1.15 - 0.15 * tipStageRaw);
  const headDropNorm = Math.max(0, Math.min(1, (dp - 0.14) / 0.78));
  const headGravityRaw = Math.pow(headDropNorm, 1.50);
  const thudNorm = dp > 0.80 ? (dp - 0.80) / 0.20 : 0;
  const thudBounce = thudNorm > 0 ? Math.sin(thudNorm * Math.PI) * 0.022 * (1 - thudNorm * 0.72) : 0;
  const headThudNorm = dp > 0.81 ? (dp - 0.81) / 0.19 : 0;
  const headFlopBounce =
    headThudNorm > 0 ? Math.sin(headThudNorm * Math.PI) * 0.075 * (1 - headThudNorm * 0.68) : 0;
  const wasAlreadyGrounded = Math.abs(startPitch) > 0.20 || startHipDrop > 0.52;
  const contBlend = wasAlreadyGrounded ? Math.min(1, dp / 0.42) : 1;
  const contSmooth = contBlend * contBlend * (3 - 2 * contBlend);
  // Keep grounded finisher transitions continuous from the downed/crawling pose instead of snapping back to 0
  const gravityDrop = wasAlreadyGrounded ? Math.max(gravityDropRaw, 0.88 + 0.12 * contSmooth) : gravityDropRaw;
  const headGravity = wasAlreadyGrounded ? Math.max(headGravityRaw, 0.84 + 0.16 * contSmooth) : headGravityRaw;

  const agonyStrength =
    status === 'downed' ? Math.max(0.24, Math.min(1, impulse?.agonyIntensity ?? 0.85)) : 1;
  const agonyWave = status === 'downed' ? Math.sin(elapsedSec * 2.5 + phaseOffset) : 0;
  const agonySpasm =
    status === 'downed'
      ? Math.pow(Math.max(0, Math.sin(elapsedSec * 2.05 + phaseOffset * 1.7)), 3) * agonyStrength
      : 0;

  // Heavy agonized breathing on downed/crawling soldiers; motionless when dead unless hit
  const heavyPant =
    status === 'downed'
      ? (Math.sin(elapsedSec * 5.8 + phaseOffset) * 0.055 + agonySpasm * 0.045) * agonyStrength
      : status === 'crawling'
        ? Math.sin(elapsedSec * 5.2 + phaseOffset) * 0.058
        : 0;

  let curPivotPitch = 0;
  let curPivotYaw = 0;
  let curPivotRoll = 0;

  if (!inst.pivot.rotationQuaternion) {
    inst.pivot.rotationQuaternion = inst.basePivotRot.clone();
  }
  if (db > 0.005) {
    if (status === 'crawling') {
      // Prone belly-down hand-pull crawl: chest slightly propped off mud, shoulders rocking with each arm reach/pull
      const pullSideSwing = Math.sin(crawlPhase);
      const targetPitch = 1.46 + Math.abs(pullSideSwing) * 0.032;
      const targetRoll = pullSideSwing * 0.14 + torsoImpR * 0.22;
      curPivotPitch = (targetPitch + torsoImpP * 0.18) * db;
      curPivotRoll = targetRoll * db;
      composeLyingPivotQuat(curPivotPitch, 0, curPivotRoll, _poseQuat);
      inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y + 0.015 * db,
        inst.basePivotPos.z
      );
    } else if (status === 'dead') {
      if (deathStyle === 'wall_slump') {
        // Low collapsed slump onto floor (never frozen upright)
        const slumpCurve = dp * dp * (3 - 2 * dp);
        const endPitch = -(1.46 + deadSeed * 0.08);
        const endRoll = deathDir * (0.34 + deadSeed * 0.22);
        const endYaw = wasAlreadyGrounded ? startYaw : deathDir * (0.16 + deadSeed * 0.16);
        curPivotPitch = startPitch + (endPitch - startPitch) * slumpCurve;
        curPivotYaw = startYaw + (endYaw - startYaw) * slumpCurve;
        curPivotRoll = startRoll + (endRoll - startRoll) * slumpCurve;
        composeLyingPivotQuat(curPivotPitch, curPivotYaw, curPivotRoll, _poseQuat);
        inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y + thudBounce * 0.02,
          inst.basePivotPos.z
        );
      } else if (wasAlreadyGrounded) {
        // Finishing shot on downed or crawling soldier: keep yaw/roll locked in place so the body relaxes straight down with ZERO lateral teleport
        const endPitch = startPitch >= 0 ? 1.56 : -1.56;
        const endRoll = startRoll * 0.92 + Math.sign(startRoll || deathDir) * 0.04;
        curPivotPitch = startPitch + (endPitch - startPitch) * contSmooth;
        curPivotYaw = startYaw;
        curPivotRoll = startRoll + (endRoll - startRoll) * contSmooth;
        composeLyingPivotQuat(curPivotPitch, curPivotYaw, curPivotRoll, _poseQuat);
        inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y,
          inst.basePivotPos.z
        );
      } else if (deathStyle === 'knee_drop_forward') {
        // Two-stage realistic collapse: softens knees slightly then accelerates smoothly face-down under gravity
        const kneelPitch = 0.26 * kneeStage;
        const finalPitch = 1.56;
        curPivotPitch = kneelPitch * (1 - tipStage) + finalPitch * tipStage - thudBounce;
        curPivotRoll = deathDir * (0.10 + deadSeed * 0.10) * tipStage;
        curPivotYaw = deathEndYaw * (0.20 * kneeStage + 0.80 * tipStage);
        composeLyingPivotQuat(curPivotPitch, curPivotYaw, curPivotRoll, _poseQuat);
        inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y + thudBounce * 0.025,
          inst.basePivotPos.z
        );
      } else {
        // Open-ground gravity-accelerated sprawl (blown_back, spin_collapse, side_crumple, prone, supine)
        const fullPitch =
          deathStyle === 'prone_sprawl'
            ? 1.56
            : deathStyle === 'supine_sprawl' || deathStyle === 'blown_back'
              ? -1.56
              : deathStyle === 'spin_collapse'
                ? (fallSign >= 0 ? 1.52 : -1.54)
                : fallSign * 1.54;
        const targetRoll =
          deathStyle === 'side_crumple'
            ? deathDir * (0.88 + deadSeed * 0.18)
            : deathStyle === 'spin_collapse'
              ? deathDir * (0.38 + deadSeed * 0.20)
              : deathDir * (0.08 + deadSeed * 0.10);
        curPivotPitch =
          startPitch * (1 - gravityDrop) +
          fallSign * (buckleSmooth * 0.12 * (1 - gravityDrop)) +
          fullPitch * gravityDrop -
          Math.sign(fullPitch) * thudBounce;
        curPivotRoll = startRoll * (1 - gravityDrop) + targetRoll * gravityDrop;
        curPivotYaw = startYaw * (1 - gravityDrop) + deathEndYaw * gravityDrop;
        composeLyingPivotQuat(curPivotPitch, curPivotYaw, curPivotRoll, _poseQuat);
        inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y + thudBounce * 0.025,
          inst.basePivotPos.z
        );
      }
    } else {
      // Downed agonizing collapse: falls onto back/curled side (or prone if shot from rear) writhing in pain
      const targetPitch = fallSign < 0 ? -1.42 : 1.44;
      const targetRoll =
        deathDir * (0.42 + deadSeed * 0.22) +
        agonyWave * 0.10 * agonyStrength +
        torsoImpR * 0.22;
      curPivotPitch = (targetPitch * gravityDrop + torsoImpP * 0.18) * db;
      curPivotRoll = targetRoll * db;
      composeLyingPivotQuat(curPivotPitch, 0, curPivotRoll, _poseQuat);
      inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y,
        inst.basePivotPos.z
      );
    }
  } else {
    inst.pivot.rotationQuaternion.copyFrom(inst.basePivotRot);
    inst.pivot.position.copyFrom(inst.basePivotPos);
  }
  inst.lastPivotPitch = curPivotPitch;
  inst.lastPivotYaw = curPivotYaw;
  inst.lastPivotRoll = curPivotRoll;

  if (!inst.isRigged) {
    const amp = Math.min(1.1, speedMs / 4.2);
    const bobY = !isAirborne && speedMs > 0.25 ? Math.abs(Math.sin(stridePhase)) * 0.045 * amp : 0;
    const crouchScale = 1 - cb * 0.34 - sb * 0.42;
    const dipY = -cb * 0.22 - sb * 0.30;
    inst.pivot.position.y = inst.basePivotPos.y * crouchScale + bobY + dipY;
    inst.pivot.scaling.y = inst.baseScale * crouchScale;
    inst.lastHipDropM = 0;
    return;
  }

  const moveFactor = Math.min(1.35, speedMs / 3.8) * (1 - db);
  const walkStrideScale = 1 - cb * 0.34;
  const fwdSpd = impulse?.fwdSpeed ?? speedMs;
  const strafeSpd = impulse?.strafeSpeed ?? 0;
  const absVelTotal = Math.max(0.01, Math.abs(fwdSpd) + Math.abs(strafeSpd));
  const fwdWeight = Math.min(1, Math.abs(fwdSpd) / absVelTotal);
  const strafeSigned = Math.max(-1, Math.min(1, strafeSpd / Math.max(0.8, absVelTotal)));
  const fwdSigned = fwdSpd < -0.25 ? -1 : 1;
  const strafeRatio = Math.abs(strafeSigned);
  const swing =
    Math.sin(stridePhase) * 0.62 * moveFactor * walkStrideScale * (0.28 + 0.72 * fwdWeight) * fwdSigned;
  const strafeLegOutL =
    status === 'active'
      ? 0.05 + Math.max(-0.12, Math.sin(stridePhase) * 0.34 * moveFactor * walkStrideScale * strafeRatio)
      : 0;
  const strafeLegOutR =
    status === 'active'
      ? 0.05 + Math.max(-0.12, -Math.sin(stridePhase) * 0.34 * moveFactor * walkStrideScale * strafeRatio)
      : 0;
  const kneeSwingL = Math.max(0, -Math.cos(stridePhase)) * 0.85 * moveFactor * walkStrideScale;
  const kneeSwingR = Math.max(0, Math.cos(stridePhase)) * 0.85 * moveFactor * walkStrideScale;

  const hipBobDropM =
    !isAirborne && !isSliding && speedMs > 0.25
      ? Math.abs(Math.sin(stridePhase)) * 0.042 * moveFactor
      : 0;
  // Positive downward drop along spine/leg axis (matched to knee buckle so feet stay grounded, never levitating!)
  const crouchDropM = 0.46 * cb * (1 - sb) + 0.56 * sb;
  const wasFromCrawling = wasAlreadyGrounded && startHipDrop > 0.50;
  const deadHipDropTarget =
    wasFromCrawling
      ? startHipDrop * 0.86
      : 0.02;
  const bucklePhaseDrop =
    startHipDrop + (Math.max(startHipDrop, 0.24 + crouchOnDeath * 0.22) - startHipDrop) * buckleSmooth;
  const crouchEndHipDrop = 0.02 + crouchOnDeath * 0.03;
  const deadHipDropM =
    wasAlreadyGrounded
      ? startHipDrop + (deadHipDropTarget - startHipDrop) * contSmooth
      : deathStyle === 'wall_slump'
        ? startHipDrop + (0.78 - startHipDrop) * dp
        : deathStyle === 'knee_drop_forward'
          ? (Math.max(startHipDrop, 0.78) * kneeStage * (1 - tipStage) + crouchEndHipDrop * tipStage) * db
          : (bucklePhaseDrop * (1 - gravityDrop) + crouchEndHipDrop * gravityDrop) * db;
  const downDropM =
    status === 'crawling'
      ? 0.025 * db
      : status === 'dead'
        ? deadHipDropM
        : (Math.max(crouchOnDeath * 0.46, 0.20) * (1 - gravityDrop) + crouchEndHipDrop * gravityDrop) * db;
  const totalHipDropM = hipBobDropM + crouchDropM * (1 - db) + downDropM;
  inst.lastHipDropM = totalHipDropM;

  if (j.hips && j.hipsRestPos) {
    if (j.hipsDownLocal) {
      j.hipsDownLocal.scaleToRef(totalHipDropM, _poseVec);
      j.hipsRestPos.addToRef(_poseVec, j.hips.position);
    } else {
      j.hips.position.set(
        j.hipsRestPos.x,
        j.hipsRestPos.y - totalHipDropM * j.hipsUnitsPerMeter,
        j.hipsRestPos.z
      );
    }
  }

  const breathe =
    status === 'dead' ? 0 : Math.sin(elapsedSec * 1.65) * 0.022 * (1 - db) + heavyPant;
  const sprintLean = speedMs > 4.6 ? 0.22 : 0.09 * moveFactor;
  const flinchBack = -flinchAmount * 0.32 - recoilKick * 0.12;
  const crawlSpineHunch =
    status === 'crawling' ? (-0.16 - Math.abs(Math.sin(crawlPhase)) * 0.06) * db : 0;
  const deadSpineBuckle =
    status === 'dead'
      ? deathStyle === 'wall_slump'
        ? (0.36 + deadSeed * 0.16) * dp
        : -fallSign * 0.26 * buckleSmooth * (1 - gravityDrop) +
          (deathStyle === 'supine_sprawl' || deathStyle === 'blown_back'
            ? -0.04 + crouchOnDeath * 0.10
            : deathStyle === 'side_crumple'
              ? 0.26 + deadSeed * 0.12
              : 0.12 + crouchOnDeath * 0.10) *
            gravityDrop +
          headFlopBounce * 0.35
      : status === 'downed'
        ? (0.24 * agonyStrength + agonySpasm * 0.18) * db
        : 0;
  const deadSpineSide =
    status === 'dead'
      ? deathStyle === 'wall_slump'
        ? deathDir * (0.28 + deadSeed * 0.14) * dp
        : deathStyle === 'side_crumple'
          ? deathDir * (0.22 + deadSeed * 0.12) * gravityDrop
          : deathDir * (0.12 + deadSeed * 0.12) * gravityDrop
      : status === 'downed'
        ? (deathDir * 0.18 + agonyWave * 0.09 * agonyStrength) * db
        : 0;
  // AAOS Thoracolumbar Spine ROM clamps: flexion 0..72 deg (1.26), extension 0..-24 deg (-0.42), lateral +-32 deg (0.56), twist +-40 deg (0.70)
  const rawSpineFwd =
    ((sprintLean + cb * 0.26) * (1 - sb) -
      0.24 * sb +
      aimPitch * 0.65 +
      flinchBack) *
      (1 - db) +
    crawlSpineHunch +
    deadSpineBuckle +
    torsoImpP +
    breathe;
  const spineFwd = Math.max(-0.42, Math.min(1.26, rawSpineFwd));

  const rawSpineSide =
    (leanValue * 0.26 + strafeSigned * 0.10 * moveFactor + flinchAmount * 0.16 * deathDir) * (1 - db) +
    (status === 'crawling' ? Math.sin(crawlPhase) * 0.16 * db : 0) +
    deadSpineSide +
    torsoImpR;
  const spineSide = Math.max(-0.56, Math.min(0.56, rawSpineSide));

  const rawSpineTwist =
    status === 'crawling'
      ? Math.sin(crawlPhase) * 0.18 * db
      : status === 'dead'
        ? deathDir * (deathStyle === 'side_crumple' ? 0.24 : 0.14 + deadSeed * 0.14) * gravityDrop
        : status === 'downed'
          ? (deathDir * 0.14 + agonyWave * 0.08 * agonyStrength) * db
          : 0;
  const spineTwist = Math.max(-0.68, Math.min(0.68, rawSpineTwist));

  const hasMultiSpine = Boolean(j.spineLower && j.spineUpper && j.spine !== j.spineLower);
  if (hasMultiSpine) {
    // Distribute natural S-curve across lumbar (Spine_02), lower thoracic (Spine1), upper thoracic (Spine2)
    applyJointRotation(
      j.spineLower,
      j.spineLowerRest,
      { cal: j.spineLowerLeanFwd, angle: spineFwd * 0.34 },
      { cal: j.spineLowerLeanSide, angle: spineSide * 0.30 },
      { cal: j.spineLowerTwist, angle: spineTwist * 0.28 }
    );
    applyJointRotation(
      j.spine,
      j.spineRest,
      { cal: j.spineLeanFwd, angle: spineFwd * 0.38 },
      { cal: j.spineLeanSide, angle: spineSide * 0.38 },
      { cal: j.spineTwist, angle: spineTwist * 0.40 }
    );
    applyJointRotation(
      j.spineUpper,
      j.spineUpperRest,
      { cal: j.spineUpperLeanFwd, angle: spineFwd * 0.28 },
      { cal: j.spineUpperLeanSide, angle: spineSide * 0.32 },
      { cal: j.spineUpperTwist, angle: spineTwist * 0.32 }
    );
  } else {
    applyJointRotation(
      j.spine,
      j.spineRest,
      { cal: j.spineLeanFwd, angle: spineFwd },
      { cal: j.spineLeanSide, angle: spineSide },
      { cal: j.spineTwist, angle: spineTwist }
    );
  }

  // Scapular / Clavicle girdle release when unconscious/dead (AAOS elevation/depression -10..+22 deg, protraction/retraction -14..+18 deg)
  if (j.leftClavicle && j.leftClavicleRest) {
    const clavBlend = db;
    const isSupine = status === 'dead' && (deathStyle === 'supine_sprawl' || deathStyle === 'blown_back');
    const isSide = status === 'dead' && deathStyle === 'side_crumple';
    const dropL =
      clavBlend > 0.02
        ? (isSide && deathDir > 0 ? -0.14 : isSupine ? 0.14 : 0.10 + deadSeed * 0.08) * clavBlend
        : 0;
    const fwdL =
      clavBlend > 0.02
        ? (isSupine ? -0.14 : isSide && deathDir > 0 ? 0.22 : 0.06) * clavBlend
        : 0;
    applyJointRotation(
      j.leftClavicle,
      j.leftClavicleRest,
      { cal: j.leftClavicleDrop, angle: Math.max(-0.22, Math.min(0.32, dropL)) },
      { cal: j.leftClavicleFwd, angle: Math.max(-0.24, Math.min(0.30, fwdL)) }
    );
  }
  if (j.rightClavicle && j.rightClavicleRest) {
    const clavBlend = db;
    const isSupine = status === 'dead' && (deathStyle === 'supine_sprawl' || deathStyle === 'blown_back');
    const isSide = status === 'dead' && deathStyle === 'side_crumple';
    const dropR =
      clavBlend > 0.02
        ? (isSide && deathDir < 0 ? -0.14 : isSupine ? 0.14 : 0.10 + (1 - deadSeed) * 0.08) * clavBlend
        : 0;
    const fwdR =
      clavBlend > 0.02
        ? (isSupine ? -0.14 : isSide && deathDir < 0 ? 0.22 : 0.06) * clavBlend
        : 0;
    applyJointRotation(
      j.rightClavicle,
      j.rightClavicleRest,
      { cal: j.rightClavicleDrop, angle: Math.max(-0.22, Math.min(0.32, dropR)) },
      { cal: j.rightClavicleFwd, angle: Math.max(-0.24, Math.min(0.30, fwdR)) }
    );
  }

  // Cervical spine (AAOS neck+head combined ROM: +-45 deg flexion/ext, +-45 deg lateral, +-65 deg rotation)
  if (j.neck && j.neckRest) {
    const rawNeckPitch =
      status === 'crawling'
        ? -0.22 * db
        : status === 'dead'
          ? deathStyle === 'wall_slump'
            ? (0.34 + deadSeed * 0.10) * dp
            : deathStyle === 'prone_sprawl' || deathStyle === 'knee_drop_forward'
              ? -0.20 * headGravity + headFlopBounce * 0.30
              : (0.18 + deadSeed * 0.10) * headGravity -
                fallSign * 0.14 * buckleSmooth * (1 - gravityDrop) +
                headFlopBounce * 0.55
          : status === 'downed'
            ? (fallSign < 0 ? 0.24 : -0.18) * agonyStrength * db
            : 0;
    const rawNeckRoll =
      status === 'crawling'
        ? -Math.sin(crawlPhase) * 0.08 * db
        : status === 'dead'
          ? deathDir * (0.24 + deadSeed * 0.14) * headGravity + headFlopBounce * deathDir * 0.40
          : status === 'downed'
            ? (deathDir * 0.18 + agonyWave * 0.09 * agonyStrength) * db
            : 0;
    applyJointRotation(
      j.neck,
      j.neckRest,
      { cal: j.neckPitch, angle: Math.max(-0.38, Math.min(0.38, rawNeckPitch + headImpP * 0.45)) },
      { cal: j.neckRoll, angle: Math.max(-0.38, Math.min(0.38, rawNeckRoll + headImpR * 0.45)) }
    );
  }

  if (j.head && j.headRest) {
    const rawHeadTwist =
      status === 'downed'
        ? Math.sin(elapsedSec * 2.3 + phaseOffset) * 0.34 * agonyStrength
        : status === 'crawling'
          ? Math.sin(crawlPhase) * 0.22
          : status === 'dead'
            ? deathStyle === 'wall_slump'
              ? deathDir * (0.36 + deadSeed * 0.16) * dp
              : deathDir * (0.48 + deadSeed * 0.24) * headGravity + headFlopBounce * deathDir * 0.45
            : 0;
    const rawHeadPitch =
      status === 'dead'
        ? deathStyle === 'wall_slump'
          ? (0.40 + deadSeed * 0.12) * dp
          : deathStyle === 'prone_sprawl' || deathStyle === 'knee_drop_forward'
            ? -0.20 * headGravity + headFlopBounce * 0.28
            : -0.04 * headGravity -
              fallSign * 0.18 * buckleSmooth * (1 - gravityDrop) +
              headFlopBounce * 0.45
        : status === 'crawling'
          ? -0.20 * db
          : status === 'downed'
            ? ((fallSign < 0 ? 0.20 : -0.16) + agonyWave * 0.08) * agonyStrength * db
            : 0;
    const rawHeadRoll =
      status === 'dead'
        ? deathStyle === 'wall_slump'
          ? deathDir * (0.34 + deadSeed * 0.12) * dp
          : deathDir * (0.34 + deadSeed * 0.18) * headGravity + headFlopBounce * deathDir * 0.45
        : status === 'downed'
          ? (deathDir * 0.22 + agonyWave * 0.10 * agonyStrength) * db
          : 0;
    applyJointRotation(
      j.head,
      j.headRest,
      {
        cal: j.headYaw,
        angle: Math.max(-1.08, Math.min(1.08, headLookYaw * (1 - db) + rawHeadTwist)),
      },
      {
        cal: j.headPitch,
        angle: Math.max(-0.44, Math.min(0.44, rawHeadPitch + headImpP * 0.65)),
      },
      {
        cal: j.headRoll,
        angle: Math.max(-0.42, Math.min(0.42, rawHeadRoll + headImpR * 0.65)),
      }
    );
  }

  const airThigh = isAirborne ? 0.35 : 0;
  const airKnee = isAirborne ? 0.65 : 0;
  // Full tactical deep crouch (thighs ~67 deg forward, knees ~119 deg bent so feet remain flat on floor)
  const crouchThigh = 1.18 * cb * (1 - sb);
  const crouchKnee = 2.08 * cb * (1 - sb);
  const slideThighL = 1.15 * sb;
  const slideKneeL = 0.30 * sb;
  const slideThighR = 0.32 * sb;
  const slideKneeR = 1.62 * sb;

  // Prone hand-pull crawl: BOTH legs trail limp behind on mud (injured leg completely limp, healthy leg subtle hip sway)
  const pushCycle = Math.sin(crawlPhase);
  const hurtLeft = injuredSide === 'left';
  const crawlThighL = hurtLeft ? 0.01 : 0.02 + Math.max(0, pushCycle) * 0.04;
  const crawlThighR = hurtLeft ? 0.02 + Math.max(0, -pushCycle) * 0.04 : 0.01;
  const crawlKneeL = hurtLeft ? 0.07 : 0.10 + Math.max(0, -pushCycle) * 0.06;
  const crawlKneeR = hurtLeft ? 0.10 + Math.max(0, pushCycle) * 0.06 : 0.07;

  let settledDeadThighL = 0.08;
  let settledDeadThighR = 0.14;
  let settledDeadKneeL = 0.10;
  let settledDeadKneeR = 0.18;
  let deadThighOutL = 0.14 + deadSeed * 0.08;
  let deadThighOutR = 0.16 + (1 - deadSeed) * 0.10;
  let deadThighTwistL = 0.22 + deadSeed * 0.12;
  let deadThighTwistR = 0.26 + (1 - deadSeed) * 0.12;
  let deadFootDropL = 0.44 + deadSeed * 0.14;
  let deadFootDropR = 0.48 + (1 - deadSeed) * 0.14;

  if (deathStyle === 'wall_slump') {
    settledDeadThighL = 1.24 + deadSeed * 0.12;
    settledDeadThighR = 1.18 + (1 - deadSeed) * 0.12;
    settledDeadKneeL = 0.72 + deadSeed * 0.28;
    settledDeadKneeR = 0.90 + (1 - deadSeed) * 0.24;
    deadThighOutL = 0.20 + deadSeed * 0.08;
    deadThighOutR = 0.22 + (1 - deadSeed) * 0.08;
    deadThighTwistL = 0.20;
    deadThighTwistR = 0.22;
    deadFootDropL = 0.28;
    deadFootDropR = 0.32;
  } else if (deathStyle === 'knee_drop_forward') {
    // Settle face-down with relaxed knees (preserves deep bent calves if crouched when shot)
    const bendLeft = deadSeed > 0.45;
    settledDeadThighL = 0.03 + crouchOnDeath * 0.28;
    settledDeadThighR = 0.04 + crouchOnDeath * 0.22;
    settledDeadKneeL = (bendLeft ? 0.26 + deadSeed * 0.14 : 0.12) + crouchOnDeath * 0.92;
    settledDeadKneeR = (bendLeft ? 0.12 : 0.26 + (1 - deadSeed) * 0.14) + crouchOnDeath * 0.84;
    deadThighOutL = 0.14 + deadSeed * 0.08 + crouchOnDeath * 0.12;
    deadThighOutR = 0.16 + (1 - deadSeed) * 0.08 + crouchOnDeath * 0.12;
    deadThighTwistL = 0.16;
    deadThighTwistR = 0.20;
    deadFootDropL = 0.20 + crouchOnDeath * 0.22;
    deadFootDropR = 0.22 + crouchOnDeath * 0.22;
  } else if (deathStyle === 'prone_sprawl') {
    settledDeadThighL = 0.03 + crouchOnDeath * 0.24;
    settledDeadThighR = 0.04 + crouchOnDeath * 0.20;
    settledDeadKneeL = 0.14 + deadSeed * 0.10 + crouchOnDeath * 0.88;
    settledDeadKneeR = 0.20 + (1 - deadSeed) * 0.12 + crouchOnDeath * 0.78;
    deadThighOutL = 0.14 + deadSeed * 0.10 + crouchOnDeath * 0.14;
    deadThighOutR = 0.18 + (1 - deadSeed) * 0.10 + crouchOnDeath * 0.14;
    deadThighTwistL = 0.18 + deadSeed * 0.12;
    deadThighTwistR = 0.22 + (1 - deadSeed) * 0.12;
    deadFootDropL = 0.16 + deadSeed * 0.08 + crouchOnDeath * 0.20;
    deadFootDropR = 0.18 + (1 - deadSeed) * 0.08 + crouchOnDeath * 0.20;
  } else if (deathStyle === 'side_crumple') {
    const leftTop = deathDir < 0;
    settledDeadThighL = (leftTop ? 0.48 + deadSeed * 0.14 : 0.16) + crouchOnDeath * 0.56;
    settledDeadThighR = (leftTop ? 0.16 : 0.48 + deadSeed * 0.14) + crouchOnDeath * 0.56;
    settledDeadKneeL = (leftTop ? 0.74 + deadSeed * 0.20 : 0.28 + deadSeed * 0.10) + crouchOnDeath * 0.92;
    settledDeadKneeR = (leftTop ? 0.28 + deadSeed * 0.10 : 0.74 + deadSeed * 0.20) + crouchOnDeath * 0.92;
    deadThighOutL = (leftTop ? 0.10 : 0.14) + crouchOnDeath * 0.10;
    deadThighOutR = (leftTop ? 0.14 : 0.10) + crouchOnDeath * 0.10;
    deadThighTwistL = leftTop ? -0.10 : 0.16;
    deadThighTwistR = leftTop ? 0.16 : -0.10;
    deadFootDropL = 0.28;
    deadFootDropR = 0.28;
  } else if (deathStyle === 'spin_collapse') {
    const leftCross = deathDir > 0;
    settledDeadThighL = (leftCross ? 0.26 + deadSeed * 0.12 : 0.08) + crouchOnDeath * 0.58;
    settledDeadThighR = (leftCross ? 0.08 : 0.26 + deadSeed * 0.12) + crouchOnDeath * 0.52;
    settledDeadKneeL = (leftCross ? 0.36 + deadSeed * 0.14 : 0.14) + crouchOnDeath * 0.94;
    settledDeadKneeR = (leftCross ? 0.14 : 0.36 + deadSeed * 0.14) + crouchOnDeath * 0.86;
    deadThighOutL = (leftCross ? 0.10 : 0.22) + crouchOnDeath * 0.14;
    deadThighOutR = (leftCross ? 0.22 : 0.10) + crouchOnDeath * 0.14;
    deadThighTwistL = leftCross ? -0.10 : 0.24;
    deadThighTwistR = leftCross ? 0.24 : -0.10;
    deadFootDropL = 0.32;
    deadFootDropR = 0.38;
  } else if (deathStyle === 'blown_back') {
    // Limp supine knees (preserving folded knees if crouched when hit!)
    const kickLeft = deadSeed < 0.52;
    settledDeadThighL = (kickLeft ? 0.28 + deadSeed * 0.12 : 0.10) + crouchOnDeath * 0.64;
    settledDeadThighR = (kickLeft ? 0.10 : 0.28 + (1 - deadSeed) * 0.12) + crouchOnDeath * 0.52;
    settledDeadKneeL = (kickLeft ? 0.42 + deadSeed * 0.16 : 0.16) + crouchOnDeath * 1.02;
    settledDeadKneeR = (kickLeft ? 0.16 : 0.42 + (1 - deadSeed) * 0.16) + crouchOnDeath * 0.86;
    deadThighOutL = 0.20 + deadSeed * 0.10 + crouchOnDeath * 0.16;
    deadThighOutR = 0.22 + (1 - deadSeed) * 0.10 + crouchOnDeath * 0.16;
    deadThighTwistL = 0.28 + deadSeed * 0.12;
    deadThighTwistR = 0.30 + (1 - deadSeed) * 0.12;
    deadFootDropL = 0.42;
    deadFootDropR = 0.44;
  } else {
    // supine_sprawl: limp outward-splayed legs (preserving crouched knee fold if crouched when shot)
    const bendRight = deadSeed > 0.48;
    settledDeadThighL = (bendRight ? 0.08 : 0.24 + deadSeed * 0.08) + crouchOnDeath * 0.62;
    settledDeadThighR = (bendRight ? 0.24 + deadSeed * 0.08 : 0.08) + crouchOnDeath * 0.54;
    settledDeadKneeL = (bendRight ? 0.14 : 0.34 + deadSeed * 0.12) + crouchOnDeath * 1.00;
    settledDeadKneeR = (bendRight ? 0.34 + deadSeed * 0.12 : 0.14) + crouchOnDeath * 0.88;
    deadThighOutL = 0.18 + deadSeed * 0.10 + crouchOnDeath * 0.16;
    deadThighOutR = 0.20 + (1 - deadSeed) * 0.10 + crouchOnDeath * 0.16;
    deadThighTwistL = 0.26 + deadSeed * 0.12;
    deadThighTwistR = 0.28 + (1 - deadSeed) * 0.12;
    deadFootDropL = 0.38 + deadSeed * 0.10;
    deadFootDropR = 0.40 + (1 - deadSeed) * 0.10;
  }

  const legCollapseCurve =
    wasAlreadyGrounded
      ? 0.88 + 0.12 * contSmooth
      : deathStyle === 'wall_slump'
        ? dp
        : deathStyle === 'knee_drop_forward'
          ? tipStage
          : gravityDrop;
  const earlyBuckle =
    wasAlreadyGrounded || deathStyle === 'wall_slump'
      ? 0
      : deathStyle === 'knee_drop_forward'
        ? kneeStage * (1 - tipStage)
        : buckleSmooth * (1 - gravityDrop);
  const buckleThighAmt = (deathStyle === 'knee_drop_forward' ? 0.68 : 0.56) * (1 - crouchOnDeath) + 1.12 * crouchOnDeath;
  const buckleKneeAmt = (deathStyle === 'knee_drop_forward' ? 1.24 : 0.96) * (1 - crouchOnDeath) + 1.96 * crouchOnDeath;
  const deadThighBaseL = buckleThighAmt * earlyBuckle + settledDeadThighL * legCollapseCurve;
  const deadThighBaseR = buckleThighAmt * 0.92 * earlyBuckle + settledDeadThighR * legCollapseCurve;
  const deadKneeBaseL = buckleKneeAmt * earlyBuckle + settledDeadKneeL * legCollapseCurve;
  const deadKneeBaseR = buckleKneeAmt * 0.94 * earlyBuckle + settledDeadKneeR * legCollapseCurve;
  const deadThighL =
    (wasFromCrawling
      ? crawlThighL + (settledDeadThighL + 0.04 - crawlThighL) * contSmooth
      : deadThighBaseL) + limbImpL;
  const deadThighR =
    (wasFromCrawling
      ? crawlThighR + (settledDeadThighR + 0.04 - crawlThighR) * contSmooth
      : deadThighBaseR) + limbImpR;
  const deadKneeL =
    (wasFromCrawling
      ? crawlKneeL + (settledDeadKneeL + 0.06 - crawlKneeL) * contSmooth
      : deadKneeBaseL) +
    Math.abs(limbImpL) * 0.5;
  const deadKneeR =
    (wasFromCrawling
      ? crawlKneeR + (settledDeadKneeR + 0.06 - crawlKneeR) * contSmooth
      : deadKneeBaseR) +
    Math.abs(limbImpR) * 0.5;

  const agonyKickL = Math.sin(elapsedSec * 2.9 + phaseOffset) * 0.08 * agonyStrength;
  const agonyKickR = Math.sin(elapsedSec * 3.4 + phaseOffset + 1.3) * 0.06 * agonyStrength;
  const drawLeftKnee = deathDir > 0;
  const downedThighL = (drawLeftKnee ? 0.52 + agonySpasm * 0.14 : 0.20 + agonyKickL * 0.6) * agonyStrength + 0.08 + crouchOnDeath * 0.42;
  const downedThighR = (drawLeftKnee ? 0.20 + agonyKickR * 0.6 : 0.52 + agonySpasm * 0.14) * agonyStrength + 0.08 + crouchOnDeath * 0.36;
  const downedKneeL = (drawLeftKnee ? 0.84 + agonySpasm * 0.18 : 0.28 + Math.abs(agonyKickL)) * agonyStrength + 0.10 + crouchOnDeath * 0.68;
  const downedKneeR = (drawLeftKnee ? 0.28 + Math.abs(agonyKickR) : 0.84 + agonySpasm * 0.18) * agonyStrength + 0.10 + crouchOnDeath * 0.62;

  const downThighL =
    status === 'crawling'
      ? crawlThighL + limbImpL
      : status === 'dead'
        ? deadThighL
        : downedThighL + limbImpL;
  const downThighR =
    status === 'crawling'
      ? crawlThighR + limbImpR
      : status === 'dead'
        ? deadThighR
        : downedThighR + limbImpR;
  const downKneeL =
    status === 'crawling'
      ? crawlKneeL
      : status === 'dead'
        ? deadKneeL
        : downedKneeL + Math.abs(limbImpL) * 0.5;
  const downKneeR =
    status === 'crawling'
      ? crawlKneeR
      : status === 'dead'
        ? deadKneeR
        : downedKneeR + Math.abs(limbImpR) * 0.5;

  const crawlOutL = (hurtLeft ? 0.24 : 0.14) * db;
  const crawlOutR = (hurtLeft ? 0.14 : 0.24) * db;
  const crawlTwistL = (hurtLeft ? 0.32 : 0.18) * db;
  const crawlTwistR = (hurtLeft ? 0.18 : 0.32) * db;
  const thighOutL =
    status === 'crawling'
      ? crawlOutL
      : status === 'dead'
        ? wasFromCrawling
          ? crawlOutL + (deadThighOutL - crawlOutL) * contSmooth
          : deadThighOutL * legCollapseCurve
        : status === 'downed'
          ? 0.15 * db
          : strafeLegOutL * (1 - db);
  const thighOutR =
    status === 'crawling'
      ? crawlOutR
      : status === 'dead'
        ? wasFromCrawling
          ? crawlOutR + (deadThighOutR - crawlOutR) * contSmooth
          : deadThighOutR * legCollapseCurve
        : status === 'downed'
          ? 0.15 * db
          : strafeLegOutR * (1 - db);
  const thighTwistL =
    status === 'crawling'
      ? crawlTwistL
      : status === 'dead'
        ? (wasFromCrawling
            ? crawlTwistL + (deadThighTwistL - crawlTwistL) * contSmooth
            : deadThighTwistL * legCollapseCurve) +
          limbImpL * 0.4
        : 0.20 * db;
  const thighTwistR =
    status === 'crawling'
      ? crawlTwistR
      : status === 'dead'
        ? (wasFromCrawling
            ? crawlTwistR + (deadThighTwistR - crawlTwistR) * contSmooth
            : deadThighTwistR * legCollapseCurve) +
          limbImpR * 0.4
        : 0.20 * db;

  // AAOS Lower-Limb ROM clamps: Hip flex -25..+115 deg, abd/add -16..+42 deg, twist +-42 deg; Knee hinge 0..+133 deg (no hyperextension); Ankle 0..+45 deg
  const rawHipFwdL =
    (swing * (1 - sb) + crouchThigh + slideThighL + airThigh) * (1 - db) + downThighL * db;
  const rawHipFwdR =
    (-swing * (1 - sb) + crouchThigh + slideThighR + airThigh * 0.7) * (1 - db) + downThighR * db;
  applyJointRotation(
    j.leftUpLeg,
    j.leftUpLegRest,
    { cal: j.leftUpLegFwd, angle: Math.max(-0.44, Math.min(2.02, rawHipFwdL)) },
    { cal: j.leftUpLegOut, angle: Math.max(-0.28, Math.min(0.74, thighOutL)) },
    { cal: j.leftUpLegTwist, angle: Math.max(-0.72, Math.min(0.74, thighTwistL)) }
  );
  applyJointRotation(
    j.rightUpLeg,
    j.rightUpLegRest,
    { cal: j.rightUpLegFwd, angle: Math.max(-0.44, Math.min(2.02, rawHipFwdR)) },
    { cal: j.rightUpLegOut, angle: Math.max(-0.28, Math.min(0.74, thighOutR)) },
    { cal: j.rightUpLegTwist, angle: Math.max(-0.72, Math.min(0.74, thighTwistR)) }
  );

  const rawKneeL =
    (kneeSwingL * (1 - sb) + crouchKnee + slideKneeL + airKnee) * (1 - db) + downKneeL * db;
  const rawKneeR =
    (kneeSwingR * (1 - sb) + crouchKnee + slideKneeR + airKnee * 1.2) * (1 - db) + downKneeR * db;
  const minDeadKnee = isDown ? 0.08 : 0.0;
  applyJointRotation(j.leftLeg, j.leftLegRest, {
    cal: j.leftLegBend,
    angle: Math.max(minDeadKnee, Math.min(2.32, rawKneeL)),
  });
  applyJointRotation(j.rightLeg, j.rightLegRest, {
    cal: j.rightLegBend,
    angle: Math.max(minDeadKnee, Math.min(2.32, rawKneeR)),
  });

  // Relaxed limp ankle plantar-flexion (AAOS 0..50 deg) & toe drop when dead/crawling/downed
  const footAngleL =
    status === 'crawling'
      ? (hurtLeft ? 0.18 : 0.10) * db
      : status === 'dead'
        ? Math.max(0, Math.min(0.78, deadFootDropL * legCollapseCurve + Math.abs(limbImpL) * 0.25))
        : status === 'downed'
          ? Math.max(0, Math.min(0.78, (0.34 + agonyKickL * 0.8) * db))
          : 0;
  const footAngleR =
    status === 'crawling'
      ? (hurtLeft ? 0.10 : 0.18) * db
      : status === 'dead'
        ? Math.max(0, Math.min(0.78, deadFootDropR * legCollapseCurve + Math.abs(limbImpR) * 0.25))
        : status === 'downed'
          ? Math.max(0, Math.min(0.78, (0.34 + agonyKickR * 0.8) * db))
          : 0;
  if (j.leftFoot && j.leftFootRest) {
    applyJointRotation(j.leftFoot, j.leftFootRest, { cal: j.leftFootDrop, angle: footAngleL });
  }
  if (j.rightFoot && j.rightFootRest) {
    applyJointRotation(j.rightFoot, j.rightFootRest, { cal: j.rightFootDrop, angle: footAngleR });
  }
  if (j.leftToe && j.leftToeRest) {
    applyJointRotation(j.leftToe, j.leftToeRest, { cal: j.leftToeCurl, angle: footAngleL * 0.45 });
  }
  if (j.rightToe && j.rightToeRest) {
    applyJointRotation(j.rightToe, j.rightToeRest, { cal: j.rightToeCurl, angle: footAngleR * 0.45 });
  }

  // Arms/wrists/hands: intact crawling/downed/dead arms are solved on mud/chest by solveDeadRagdollArms; severed stumps droop cleanly
  if (j.leftArm && j.rightArm) {
    const lArmSevered = severed && severed.leftArm !== 'none';
    const rArmSevered = severed && severed.rightArm !== 'none';
    if (status === 'crawling') {
      if (lArmSevered) {
        applyJointRotation(
          j.leftArm,
          j.leftArmRest,
          { cal: j.leftArmDown, angle: j.leftRestDrop * 0.90 * db + limbImpL * 0.25 },
          { cal: j.leftArmFwd, angle: 0.15 * db },
          { cal: j.leftArmIn, angle: -0.22 * db }
        );
      }
      if (rArmSevered) {
        applyJointRotation(
          j.rightArm,
          j.rightArmRest,
          { cal: j.rightArmDown, angle: j.rightRestDrop * 0.90 * db + limbImpR * 0.25 },
          { cal: j.rightArmFwd, angle: 0.15 * db },
          { cal: j.rightArmIn, angle: -0.22 * db }
        );
      }
      if (!lArmSevered) resetHandAndFingersRelaxed(j.leftIK, 0.34);
      if (!rArmSevered) resetHandAndFingersRelaxed(j.rightIK, 0.34);
    } else if ((status === 'dead' || status === 'downed') && (lArmSevered || rArmSevered) && db > 0.05) {
      // Severed upper-arm stumps droop naturally with torso collapse (intact arms solved on terrain by solveDeadRagdollArms)
      const dropCurve = status === 'dead' ? (deathStyle === 'wall_slump' ? dp : gravityDrop) : db;
      const sideSplay = status === 'dead' && deathStyle === 'wall_slump' ? 0.10 : -0.18;
      if (severed?.leftArm === 'forearm') {
        applyJointRotation(
          j.leftArm,
          j.leftArmRest,
          { cal: j.leftArmDown, angle: j.leftRestDrop * 0.92 * dropCurve + limbImpL * 0.25 },
          { cal: j.leftArmFwd, angle: -0.10 * dropCurve },
          { cal: j.leftArmIn, angle: sideSplay * dropCurve }
        );
      }
      if (severed?.rightArm === 'forearm') {
        applyJointRotation(
          j.rightArm,
          j.rightArmRest,
          { cal: j.rightArmDown, angle: j.rightRestDrop * 0.92 * dropCurve + limbImpR * 0.25 },
          { cal: j.rightArmFwd, angle: -0.10 * dropCurve },
          { cal: j.rightArmIn, angle: sideSplay * dropCurve }
        );
      }
    } else if (!j.leftIK || !j.rightIK) {
      // Active 1.glb recoil kick & flinch (aimPitch already drives parent Spine cleanly without separating hands from rifle)
      const armAim = (recoilKick * 0.12 - flinchAmount * 0.18) * (1 - db);
      if (!lArmSevered) {
        applyJointRotation(
          j.leftArm,
          j.leftArmRest,
          { cal: j.leftArmFwd, angle: armAim }
        );
      }
      if (!rArmSevered) {
        applyJointRotation(
          j.rightArm,
          j.rightArmRest,
          { cal: j.rightArmFwd, angle: armAim }
        );
      }
    }
  }
}

function solveDeadRagdollArms(npc: NpcSoldier, world: TrenchWorld, elapsedSec: number): void {
  const inst = npc.instance;
  const j = inst.joints;
  if (inst.downBlend <= 0.05) return;
  const solveLeft = npc.severedParts.leftArm === 'none' && Boolean(j.leftArm && j.leftForeArm && j.leftHand);
  const solveRight = npc.severedParts.rightArm === 'none' && Boolean(j.rightArm && j.rightForeArm && j.rightHand);
  if (!solveLeft && !solveRight) return;

  inst.root.computeWorldMatrix(true);
  _ragLShoulder.copyFrom((j.leftArm ?? j.spine ?? inst.pivot).absolutePosition);
  _ragRShoulder.copyFrom((j.rightArm ?? j.spine ?? inst.pivot).absolutePosition);
  if (j.hips) {
    _ragHips.copyFrom(j.hips.absolutePosition);
  } else {
    _ragHips.set(npc.x, npc.y + 0.25, npc.z);
  }
  if (j.spine) {
    _ragSpine.copyFrom(j.spine.absolutePosition);
  } else {
    _ragSpine.set(npc.x, npc.y + 0.40, npc.z);
  }

  _ragFwd.set(Math.sin(npc.yaw), 0, Math.cos(npc.yaw));
  _ragHips.subtractToRef(_ragSpine, _ragTorsoFlat);
  _ragTorsoFlat.y = 0;
  const rawTorsoFlatLen = _ragTorsoFlat.length();
  const dp = npc.status === 'dead' ? npc.deathProgress : inst.downBlend;
  const defaultFlatDirX = -_ragFwd.x * (npc.fallPitchDir < 0 ? 1 : -1);
  const defaultFlatDirZ = -_ragFwd.z * (npc.fallPitchDir < 0 ? 1 : -1);
  if (rawTorsoFlatLen > 0.22) {
    _ragTorsoFlat.scaleInPlace(1 / rawTorsoFlatLen);
  } else if (rawTorsoFlatLen > 1e-4) {
    const t = Math.min(1, rawTorsoFlatLen / 0.22);
    _ragTorsoFlat.scaleInPlace(1 / rawTorsoFlatLen);
    _ragTorsoFlat.x = defaultFlatDirX * (1 - t) + _ragTorsoFlat.x * t;
    _ragTorsoFlat.z = defaultFlatDirZ * (1 - t) + _ragTorsoFlat.z * t;
    _ragTorsoFlat.normalize();
  } else {
    _ragTorsoFlat.set(defaultFlatDirX, 0, defaultFlatDirZ).normalize();
  }

  _ragRShoulder.subtractToRef(_ragLShoulder, _ragLat);
  _ragTrueLat.copyFrom(_ragLat);
  _ragLat.y = 0;
  if (_ragLat.lengthSquared() > 0.02) {
    _ragLat.normalize();
  } else {
    // When lying sideways (shoulders stacked vertically), derive stable horizontal lateral axis from torso/yaw
    _ragLat.set(Math.cos(npc.yaw), 0, -Math.sin(npc.yaw));
    const perpDot = _ragLat.x * _ragTorsoFlat.x + _ragLat.z * _ragTorsoFlat.z;
    _ragLat.x -= _ragTorsoFlat.x * perpDot;
    _ragLat.z -= _ragTorsoFlat.z * perpDot;
    if (_ragLat.lengthSquared() > 1e-4) {
      _ragLat.normalize();
    } else {
      _ragLat.set(-_ragTorsoFlat.z, 0, _ragTorsoFlat.x).normalize();
    }
  }

  // True 3D chest-front normal (Cross(rightShoulder - leftShoulder, spine - hips))
  _ragSpine.subtractToRef(_ragHips, _ragTorsoUp);
  if (_ragTorsoUp.lengthSquared() > 1e-5) {
    _ragTorsoUp.normalize();
  } else {
    _ragTorsoUp.set(-_ragTorsoFlat.x, 0, -_ragTorsoFlat.z);
  }
  if (_ragTrueLat.lengthSquared() > 1e-4) {
    _ragTrueLat.normalize();
  } else {
    _ragTrueLat.copyFrom(_ragLat);
  }
  Vector3.CrossToRef(_ragTrueLat, _ragTorsoUp, _ragChestOut);
  if (_ragChestOut.lengthSquared() > 1e-5) {
    _ragChestOut.normalize();
  } else {
    _ragChestOut.set(0, npc.fallPitchDir < 0 ? 1 : -1, 0);
  }

  const dropNorm = Math.max(0, Math.min(1, (dp - 0.06) / 0.76));
  const gravityDrop = Math.pow(dropNorm, 1.35);
  const armBounceNorm = dp > 0.78 ? (dp - 0.78) / 0.22 : 0;
  const armSoftBounce =
    armBounceNorm > 0 ? Math.sin(armBounceNorm * Math.PI) * 0.022 * (1 - armBounceNorm * 0.6) : 0;
  const seed = npc.deadSeed;

  const pushHandOutOfWalls = (pos: Vector3, pad = 0.075) => {
    world.queryCollidersInAABB(pos.x - pad, pos.x + pad, pos.z - pad, pos.z + pad, _npcHandCollQuery);
    for (let bi = 0; bi < _npcHandCollQuery.length; bi++) {
      const box = _npcHandCollQuery[bi];
      if (pos.y >= box.maxY + 0.05 || pos.y + 0.18 <= box.minY) continue;
      if (
        pos.x + pad > box.minX &&
        pos.x - pad < box.maxX &&
        pos.z + pad > box.minZ &&
        pos.z - pad < box.maxZ
      ) {
        const pL = pos.x + pad - box.minX;
        const pR = box.maxX - (pos.x - pad);
        const pB = pos.z + pad - box.minZ;
        const pF = box.maxZ - (pos.z - pad);
        const m = Math.min(pL, pR, pB, pF);
        if (m === pL) pos.x = box.minX - pad;
        else if (m === pR) pos.x = box.maxX + pad;
        else if (m === pB) pos.z = box.minZ - pad;
        else pos.z = box.maxZ + pad;
      }
    }
  };

  _ragSpine.subtractToRef(_ragHips, _ragScaled);
  const torsoSegLen = Math.max(0.24, _ragScaled.length());
  _ragTorsoUp.scaleToRef(torsoSegLen + 0.14, _ragScaled);
  _ragHips.addToRef(_ragScaled, _ragChestTop);

  const pushPointOutOfSegment = (
    pt: Vector3,
    segA: Vector3,
    segB: Vector3,
    minRadius: number,
    fallbackDir: Vector3
  ) => {
    segB.subtractToRef(segA, _ragBodySeg);
    const lenSq = _ragBodySeg.lengthSquared();
    if (lenSq < 1e-5) return;
    pt.subtractToRef(segA, _ragBodyDiff);
    const t = Math.max(0, Math.min(1, Vector3.Dot(_ragBodyDiff, _ragBodySeg) / lenSq));
    _ragBodySeg.scaleToRef(t, _ragBodyTmp);
    segA.addToRef(_ragBodyTmp, _ragBodyTmp);
    pt.subtractToRef(_ragBodyTmp, _ragBodyDiff);
    const d = _ragBodyDiff.length();
    if (d < minRadius) {
      if (d > 1e-4) {
        _ragBodyDiff.scaleToRef(minRadius / d, _ragBodyDiff);
        _ragBodyTmp.addToRef(_ragBodyDiff, pt);
      } else {
        fallbackDir.scaleToRef(minRadius, _ragBodyDiff);
        _ragBodyTmp.addToRef(_ragBodyDiff, pt);
      }
    }
  };

  const pushOutOfOwnBody = (pt: Vector3, sideSign: -1 | 1, minTorsoRad = 0.185) => {
    _ragBodyDiff.set(
      _ragChestOut.x * 0.65 + _ragLat.x * sideSign * 0.76,
      _ragChestOut.y * 0.65 + 0.15,
      _ragChestOut.z * 0.65 + _ragLat.z * sideSign * 0.76
    );
    if (_ragBodyDiff.lengthSquared() < 1e-4) _ragBodyDiff.set(0, 1, 0);
    else _ragBodyDiff.normalize();

    // 1. Torso / abdomen / chest vest capsule (prevents hands/forearms piercing stomach or ribs)
    pushPointOutOfSegment(pt, _ragHips, _ragChestTop, minTorsoRad, _ragBodyDiff);

    // 2. Head capsule (prevents hands clipping through face/helmet)
    if (j.head && !npc.severedParts.head) {
      const hp = j.head.absolutePosition;
      pt.subtractToRef(hp, _ragBodyTmp);
      const hd = _ragBodyTmp.length();
      if (hd < 0.145) {
        if (hd > 1e-4) _ragBodyTmp.scaleToRef(0.145 / hd, _ragBodyTmp);
        else _ragBodyDiff.scaleToRef(0.145, _ragBodyTmp);
        hp.addToRef(_ragBodyTmp, pt);
      }
    }

    // 3. Intact thigh capsules (prevents hands resting inside upper legs)
    if (npc.severedParts.leftLeg === 'none' && j.leftUpLeg && j.leftLeg) {
      pushPointOutOfSegment(pt, j.leftUpLeg.absolutePosition, j.leftLeg.absolutePosition, 0.125, _ragBodyDiff);
    }
    if (npc.severedParts.rightLeg === 'none' && j.rightUpLeg && j.rightLeg) {
      pushPointOutOfSegment(pt, j.rightUpLeg.absolutePosition, j.rightLeg.absolutePosition, 0.125, _ragBodyDiff);
    }
  };

  const solveProceduralArmTwoBone = (
    arm: TransformNode,
    armRest: Quaternion,
    foreArm: TransformNode,
    foreArmRest: Quaternion,
    hand: TransformNode,
    targetPos: Vector3,
    elbowPole: Vector3
  ) => {
    if (!arm.rotationQuaternion) arm.rotationQuaternion = new Quaternion();
    if (!foreArm.rotationQuaternion) foreArm.rotationQuaternion = new Quaternion();
    arm.rotationQuaternion.copyFrom(armRest);
    foreArm.rotationQuaternion.copyFrom(foreArmRest);
    arm.computeWorldMatrix(true);
    foreArm.computeWorldMatrix(true);
    hand.computeWorldMatrix(true);

    const uLen = Math.max(0.18, Vector3.Distance(arm.absolutePosition, foreArm.absolutePosition));
    const lLen = Math.max(0.16, Vector3.Distance(foreArm.absolutePosition, hand.absolutePosition));
    targetPos.subtractToRef(arm.absolutePosition, _ragToHand);
    const rawDist = _ragToHand.length();
    if (rawDist < 1e-4) return;
    const d = Math.max(Math.abs(uLen - lLen) + 0.02, Math.min(rawDist, (uLen + lLen) * 0.965));
    _ragToHand.scaleToRef(1 / rawDist, _ragUpperDir);

    const cosA = Math.max(-1, Math.min(1, (uLen * uLen + d * d - lLen * lLen) / (2 * uLen * d)));
    const bendAngle = Math.acos(cosA);

    elbowPole.subtractToRef(arm.absolutePosition, _ragScaled);
    _ragUpperDir.scaleToRef(Vector3.Dot(_ragScaled, _ragUpperDir), _ragFDir);
    _ragScaled.subtractToRef(_ragFDir, _ragBendDir);
    if (_ragBendDir.lengthSquared() > 1e-5) {
      _ragBendDir.normalize();
    } else {
      Vector3.CrossToRef(_ragUpperDir, _UNIT_UP, _ragBendDir);
      _ragBendDir.normalize();
    }

    _ragUpperDir.scaleToRef(Math.cos(bendAngle) * uLen, _ragScaled);
    arm.absolutePosition.addToRef(_ragScaled, _ragElbowPos);
    _ragBendDir.scaleToRef(Math.sin(bendAngle) * uLen, _ragScaled);
    _ragElbowPos.addInPlace(_ragScaled);

    _ragElbowPos.subtractToRef(arm.absolutePosition, _ragUpperDir);
    orientBoneToWorldDir(arm, foreArm, _ragUpperDir);
    targetPos.subtractToRef(foreArm.absolutePosition, _ragLowerDir);
    orientBoneToWorldDir(foreArm, hand, _ragLowerDir);
  };

  const computeAgonyHandTarget = (
    _sPos: Vector3,
    sideSign: -1 | 1,
    limbImp: number,
    out: Vector3
  ): { isClutching: boolean; agonyStrength: number } => {
    const primarySide: -1 | 1 =
      solveLeft && !solveRight
        ? -1
        : !solveLeft && solveRight
          ? 1
          : seed > 0.5
            ? 1
            : -1;
    const bothClutch =
      solveLeft && solveRight && (seed > 0.42 || npc.agonyType === 'abdomen');
    const isClutching = sideSign === primarySide || bothClutch;
    const agonyStrength =
      npc.status === 'downed' ? Math.max(0.24, Math.min(1, npc.hp / 22)) : 0.25;
    const tremor =
      Math.sin(elapsedSec * 14.0 + npc.phaseOffset + sideSign * 1.4) * 0.008 * agonyStrength;
    const writhePulse =
      Math.sin(elapsedSec * 3.1 + npc.phaseOffset) * 0.016 * agonyStrength;

    if (isClutching) {
      const baseT =
        npc.agonyType === 'chest'
          ? 0.86
          : npc.agonyType === 'abdomen'
            ? 0.38
            : 0.62;
      const clutchT =
        sideSign === primarySide ? baseT : Math.max(0.28, baseT - 0.14);
      Vector3.LerpToRef(_ragHips, _ragSpine, clutchT, out);

      // Rest hand strictly ON outer vest/plate surface (>= 0.190m from spine axis) so fingers never pierce stomach
      if (_ragChestOut.y >= -0.20) {
        _ragChestOut.scaleToRef(0.192 + Math.max(0, writhePulse * 0.35), _ragScaled);
        out.addInPlace(_ragScaled);
        _ragLat.scaleToRef(
          sideSign * (sideSign === primarySide ? 0.065 : 0.115) + tremor,
          _ragScaled
        );
        out.addInPlace(_ragScaled);
      } else {
        _ragLat.scaleToRef(sideSign * 0.20 + tremor, _ragScaled);
        out.addInPlace(_ragScaled);
        _ragChestOut.scaleToRef(0.055, _ragScaled);
        out.addInPlace(_ragScaled);
      }
      pushOutOfOwnBody(out, sideSign, 0.19);
      out.y = Math.max(
        world.getGroundHeight(out.x, out.z) + 0.055,
        out.y + limbImp * 0.04
      );
      return { isClutching: true, agonyStrength };
    }

    // Secondary non-clutching arm braces weakly on mud beside waist/hip with subtle tremor
    _ragLat.scaleToRef(sideSign * (0.25 + seed * 0.06), _ragScaled);
    out.copyFrom(_ragHips).addInPlace(_ragScaled);
    _ragTorsoFlat.scaleToRef(0.06 + writhePulse, _ragScaled);
    out.addInPlace(_ragScaled);
    pushOutOfOwnBody(out, sideSign, 0.19);
    out.y = world.getGroundHeight(out.x, out.z) + 0.050 + tremor * 0.5;
    return { isClutching: false, agonyStrength };
  };

  let solvedHandCount = 0;

  const solveSide = (
    ik: HandIKNodes | undefined,
    arm: TransformNode,
    armRest: Quaternion | undefined,
    foreArm: TransformNode,
    foreArmRest: Quaternion | undefined,
    hand: TransformNode,
    sPos: Vector3,
    otherSPos: Vector3,
    sideSign: -1 | 1,
    limbImp: number
  ) => {
    const uLen = ik ? ik.upperLen : 0.27;
    const lLen = ik ? ik.lowerLen : 0.26;
    const totalLen = uLen + lLen;
    // Independent per-arm deterministic seed so left & right arms adopt natural asymmetric resting poses
    const seedSide = sideSign < 0 ? seed : (seed * 1.6180339 + 0.37) % 1;
    const posePick = sideSign < 0 ? (seed * 2.71828) % 1 : (seed * 3.14159 + 0.19) % 1;

    const wasGroundedFinish =
      Math.abs(npc.deathStartPitch) > 0.20 || npc.deathStartHipDropM > 0.52;
    const fallBlendRaw = npc.status === 'dead' ? gravityDrop : inst.downBlend;
    const fallBlend = wasGroundedFinish ? Math.max(fallBlendRaw, 0.72) : fallBlendRaw;

    // 1) Initial gravity weapon-release drop: arms fall DOWN & slightly out beside hips as muscle tone fails
    _ragFwd.scaleToRef(0.10, _ragScaled);
    _ragHandTarget.copyFrom(sPos).addInPlace(_ragScaled);
    _ragLat.scaleToRef(sideSign * (0.17 + seedSide * 0.05), _ragScaled);
    _ragHandTarget.addInPlace(_ragScaled);
    _ragHandTarget.y = Math.max(
      world.getGroundHeight(_ragHandTarget.x, _ragHandTarget.z) + 0.055,
      sPos.y - 0.38 + limbImp * 0.08
    );

    if (npc.status === 'crawling') {
      // Prone hand-pull crawl: alternating (or single-arm if other severed) reach forward -> plant & pull on mud!
      const alternating = solveLeft && solveRight;
      const phase = npc.crawlPhase + (alternating && sideSign > 0 ? Math.PI : 0);
      const sinP = Math.sin(phase);
      const cosP = Math.cos(phase);
      const isPulling = sinP >= 0;

      const reachFwd = 0.22 + cosP * 0.19;
      const latOut = 0.14 + Math.max(0, -sinP) * 0.08;
      const lift = sinP < 0 ? (-sinP) * 0.095 : 0;

      _ragFwd.scaleToRef(reachFwd, _ragScaled);
      _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
      _ragLat.scaleToRef(sideSign * latOut, _ragScaled);
      _ragTarget.addInPlace(_ragScaled);
      pushHandOutOfWalls(_ragTarget);
      _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.044 + lift + limbImp * 0.04;

      Vector3.LerpToRef(_ragHandTarget, _ragTarget, inst.downBlend, _ragTarget);

      // AAOS elbow flexion during crawl: 16..125 deg
      _ragTarget.subtractToRef(sPos, _ragToHand);
      const crawlDist = _ragToHand.length();
      const minCrawlReach = totalLen * 0.44;
      const maxCrawlReach = totalLen * 0.96;
      if (crawlDist > maxCrawlReach && crawlDist > 1e-4) {
        _ragToHand.scaleToRef(maxCrawlReach / crawlDist, _ragScaled);
        sPos.addToRef(_ragScaled, _ragTarget);
      } else if (crawlDist < minCrawlReach && crawlDist > 1e-4) {
        _ragToHand.scaleToRef(minCrawlReach / crawlDist, _ragScaled);
        sPos.addToRef(_ragScaled, _ragTarget);
      }
      _ragTarget.y = Math.max(
        world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.044,
        _ragTarget.y
      );

      // Elbow pole outward & slightly above ground so elbows flare naturally during crawl
      Vector3.LerpToRef(sPos, _ragTarget, 0.48, _ragPole);
      _ragLat.scaleToRef(sideSign * 0.28, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      _ragFwd.scaleToRef(-0.10, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      const poleGround = world.getGroundHeight(_ragPole.x, _ragPole.z);
      _ragPole.y = Math.max(poleGround + 0.135, sPos.y + 0.05);

      if (ik) {
        _ragFDir.set(
          _ragFwd.x * 0.92 - _ragLat.x * sideSign * 0.24,
          isPulling ? -0.10 : 0.16,
          _ragFwd.z * 0.92 - _ragLat.z * sideSign * 0.24
        ).normalize();
        _ragPDir.set(
          -_ragLat.x * sideSign * 0.22,
          -0.96,
          -_ragLat.z * sideSign * 0.22
        ).normalize();
        const curl = isPulling ? 0.58 : 0.22;
        solveTwoBoneArmIK(ik, _ragTarget, 0.068, _ragPole, _ragFDir, _ragPDir, curl, curl * 0.85, curl * 0.72, true);
      } else if (armRest && foreArmRest) {
        solveProceduralArmTwoBone(arm, armRest, foreArm, foreArmRest, hand, _ragTarget, _ragPole);
      }
      return;
    }

    if (npc.status === 'downed') {
      const { isClutching } = computeAgonyHandTarget(sPos, sideSign, limbImp, _ragTarget);
      Vector3.LerpToRef(_ragHandTarget, _ragTarget, inst.downBlend, _ragTarget);
      pushOutOfOwnBody(_ragTarget, sideSign, 0.19);
      pushHandOutOfWalls(_ragTarget);

      _ragTarget.subtractToRef(sPos, _ragToHand);
      const agDist = _ragToHand.length();
      // AAOS elbow flexion [12..140 deg]
      const minAgReach = totalLen * (isClutching ? 0.36 : 0.62);
      const maxAgReach = totalLen * 0.965;
      if (agDist > maxAgReach && agDist > 1e-4) {
        _ragToHand.scaleToRef(maxAgReach / agDist, _ragScaled);
        sPos.addToRef(_ragScaled, _ragTarget);
      } else if (agDist < minAgReach && agDist > 1e-4) {
        _ragToHand.scaleToRef(minAgReach / agDist, _ragScaled);
        sPos.addToRef(_ragScaled, _ragTarget);
      }
      pushOutOfOwnBody(_ragTarget, sideSign, 0.19);
      _ragTarget.y = Math.max(
        world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.048,
        _ragTarget.y
      );

      // Gravity drops elbow onto ground beside ribs, NEVER upward into the sky
      Vector3.LerpToRef(sPos, _ragTarget, 0.45, _ragPole);
      _ragLat.scaleToRef(sideSign * 0.28, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      _ragTorsoFlat.scaleToRef(0.10, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      pushOutOfOwnBody(_ragPole, sideSign, 0.21);
      pushHandOutOfWalls(_ragPole, 0.08);
      const agPoleGround = world.getGroundHeight(_ragPole.x, _ragPole.z) + 0.062;
      _ragPole.y = Math.max(agPoleGround, Math.min(sPos.y - 0.01, agPoleGround + 0.025));

      if (ik) {
        if (isClutching) {
          _ragFDir.set(
            -_ragLat.x * sideSign * 0.78 - _ragTorsoFlat.x * 0.40,
            -_ragLat.y * sideSign * 0.78 + 0.10,
            -_ragLat.z * sideSign * 0.78 - _ragTorsoFlat.z * 0.40
          ).normalize();
          _ragPDir.set(
            -_ragChestOut.x * 0.90 - _ragTorsoFlat.x * 0.16,
            -_ragChestOut.y * 0.90,
            -_ragChestOut.z * 0.90 - _ragTorsoFlat.z * 0.16
          ).normalize();
          solveTwoBoneArmIK(ik, _ragTarget, 0.064, _ragPole, _ragFDir, _ragPDir, 0.64, 0.52, 0.48, true);
        } else {
          _ragFDir.set(_ragLat.x * sideSign * 0.58 + _ragTorsoFlat.x * 0.72, -0.15, _ragLat.z * sideSign * 0.58 + _ragTorsoFlat.z * 0.72).normalize();
          _ragPDir.set(-_ragLat.x * sideSign * 0.35, -0.92, -_ragLat.z * sideSign * 0.35).normalize();
          solveTwoBoneArmIK(ik, _ragTarget, 0.066, _ragPole, _ragFDir, _ragPDir, 0.44, 0.34, 0.30, true);
        }
      } else if (armRest && foreArmRest) {
        solveProceduralArmTwoBone(arm, armRest, foreArm, foreArmRest, hand, _ragTarget, _ragPole);
      }
      return;
    }

    // Dead pose resting position using AAOS anatomical ROM:
    // minPalmReach ~0.36 * totalLen (~138 deg elbow flexion), maxPalmReach ~0.965 * totalLen (~16 deg relaxed bend, zero hyperextension)
    const minPalmReach = totalLen * 0.36;
    const maxPalmReach = totalLen * 0.965;
    const isWallSlump = npc.status === 'dead' && npc.deathStyle === 'wall_slump';
    const isSideCrumple = npc.status === 'dead' && npc.deathStyle === 'side_crumple';
    const isProne =
      npc.deathStyle === 'knee_drop_forward' || npc.deathStyle === 'prone_sprawl';

    type DeadArmArchetype =
      | 'lowered_side'
      | 'bent_hip_waist'
      | 'relaxed_splay'
      | 'bent_chest_edge'
      | 'overhead_flung';

    let archetype: DeadArmArchetype = 'lowered_side';
    let gentleAbdomenRest = false;

    if (isWallSlump) {
      const restOnLap = (sideSign > 0 && seed > 0.45) || (sideSign < 0 && seed <= 0.45);
      if (restOnLap) {
        _ragFwd.scaleToRef(0.22 + seedSide * 0.06, _ragScaled);
        _ragTarget.copyFrom(_ragHips).addInPlace(_ragScaled);
        _ragLat.scaleToRef(sideSign * (0.20 + seedSide * 0.04), _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = Math.max(
          world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.055,
          _ragHips.y + 0.10 + limbImp * 0.05
        );
      } else {
        _ragLat.scaleToRef(sideSign * (0.25 + seedSide * 0.08), _ragScaled);
        _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
        _ragFwd.scaleToRef(0.14 + seedSide * 0.08, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = Math.max(
          world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.050,
          sPos.y - 0.40 + limbImp * 0.06
        );
      }
    } else if (isSideCrumple && sPos.y > otherSPos.y + 0.05) {
      // Top arm on side-crumple either drapes forward onto ground near waist/hips or bends gently across outer hip
      if (seedSide < 0.55) {
        archetype = 'bent_hip_waist';
        _ragChestOut.scaleToRef(0.22 + seedSide * 0.05, _ragScaled);
        _ragTarget.copyFrom(_ragHips).addInPlace(_ragScaled);
        _ragLat.scaleToRef(sideSign * 0.08, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTorsoFlat.scaleToRef(0.06, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.052 + armSoftBounce;
      } else {
        archetype = 'lowered_side';
        _ragTorsoFlat.scaleToRef(0.42 + seedSide * 0.06, _ragScaled);
        _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
        _ragChestOut.scaleToRef(0.18, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.054 + armSoftBounce;
      }
    } else if (isSideCrumple) {
      // Bottom arm on side-crumple drops naturally forward/down along mud beside waist (never pinned behind torso)
      archetype = posePick < 0.65 ? 'lowered_side' : 'relaxed_splay';
      const downReach = posePick < 0.65 ? 0.34 + seedSide * 0.10 : 0.18 + seedSide * 0.08;
      _ragTorsoFlat.scaleToRef(downReach, _ragScaled);
      _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
      _ragChestOut.scaleToRef(0.24 + seedSide * 0.08, _ragScaled);
      _ragTarget.addInPlace(_ragScaled);
      _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.050 + armSoftBounce;
    } else {
      // Open-ground supine / prone / spin collapse: realistic human distribution (predominantly lowered & bent!)
      const allowSingleOverhead =
        (npc.deathStyle === 'blown_back' || npc.deathStyle === 'spin_collapse' || isProne) &&
        sideSign === (seed > 0.5 ? 1 : -1);

      if (posePick < 0.36) {
        archetype = 'lowered_side';
      } else if (posePick < 0.66) {
        archetype = 'bent_hip_waist';
      } else if (posePick < 0.85) {
        archetype = 'relaxed_splay';
      } else if (posePick < 0.94 && !isProne) {
        archetype = 'bent_chest_edge';
      } else if (allowSingleOverhead) {
        archetype = 'overhead_flung';
      } else {
        archetype = 'lowered_side';
      }

      if (archetype === 'lowered_side') {
        // Arm dropped naturally downward alongside hips/upper thighs (most common real collapse!)
        const downHip = 0.38 + seedSide * 0.11;
        const latHip = 0.21 + seedSide * 0.06;
        _ragLat.scaleToRef(sideSign * latHip, _ragScaled);
        _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
        _ragTorsoFlat.scaleToRef(downHip + limbImp * 0.08, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.048 + armSoftBounce;
      } else if (archetype === 'bent_hip_waist') {
        // Upper arm lowered beside ribs, elbow bent 75..115 deg so wrist rests beside pelvis/belt (outside torso!)
        const waistDown = 0.36 + seedSide * 0.10;
        const waistLat = 0.195 + seedSide * 0.04;
        _ragLat.scaleToRef(sideSign * waistLat, _ragScaled);
        _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
        _ragTorsoFlat.scaleToRef(waistDown + limbImp * 0.06, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.052 + armSoftBounce;
      } else if (archetype === 'bent_chest_edge') {
        // Forearm folded 95..128 deg resting gently on outer rib/vest flank (strictly >= 0.195m outside spine axis)
        gentleAbdomenRest = true;
        _ragLat.scaleToRef(sideSign * (0.20 + seedSide * 0.03), _ragScaled);
        _ragTarget.copyFrom(_ragHips).addInPlace(_ragScaled);
        _ragChestOut.scaleToRef(0.185, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTorsoFlat.scaleToRef(-(0.08 + seedSide * 0.10), _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = Math.max(
          world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.052,
          _ragHips.y + 0.075 + limbImp * 0.04
        );
      } else if (archetype === 'overhead_flung') {
        // Rare single-arm upward sprawl from violent momentum (~6-7% of arms total)
        const latOut = 0.28 + seedSide * 0.08;
        const headReach = -(0.04 + seedSide * 0.11);
        _ragLat.scaleToRef(sideSign * latOut, _ragScaled);
        _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
        _ragTorsoFlat.scaleToRef(headReach + limbImp * 0.06, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.048 + armSoftBounce;
      } else {
        // relaxed_splay: natural 40..65 deg angled arm down and outward from torso
        const latSplay = 0.29 + seedSide * 0.10;
        const hipStretch = 0.20 + (1 - seedSide) * 0.12;
        _ragLat.scaleToRef(sideSign * latSplay, _ragScaled);
        _ragTarget.copyFrom(sPos).addInPlace(_ragScaled);
        _ragTorsoFlat.scaleToRef(hipStretch + limbImp * 0.08, _ragScaled);
        _ragTarget.addInPlace(_ragScaled);
        _ragTarget.y = world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.048 + armSoftBounce;
      }
    }

    // Smooth blend from gravity-dropped release hang to final ground resting position
    Vector3.LerpToRef(_ragHandTarget, _ragTarget, fallBlend, _ragTarget);

    // If dying directly out of chest-clutching agony, smoothly relax hand off chest onto mud instead of snapping
    if (npc.diedFromAgony && npc.deathProgress < 0.78) {
      computeAgonyHandTarget(sPos, sideSign, limbImp, _ragAgonyTarget);
      const relaxT = Math.min(1, npc.deathProgress / 0.78);
      const smoothRelax = relaxT * relaxT * (3 - 2 * relaxT);
      Vector3.LerpToRef(_ragAgonyTarget, _ragTarget, smoothRelax, _ragTarget);
    }

    pushOutOfOwnBody(_ragTarget, sideSign, 0.19);
    pushHandOutOfWalls(_ragTarget);
    _ragTarget.y = Math.max(
      world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.046,
      _ragTarget.y + Math.abs(limbImp) * 0.06
    );

    // Clamp reach within true AAOS elbow flexion limits [8..140 deg]
    _ragTarget.subtractToRef(sPos, _ragToHand);
    const dist = _ragToHand.length();
    if (dist < 1e-4) {
      _ragLat.scaleToRef(sideSign * minPalmReach, _ragScaled);
      sPos.addToRef(_ragScaled, _ragTarget);
    } else if (dist > maxPalmReach) {
      _ragToHand.scaleToRef(maxPalmReach / dist, _ragScaled);
      sPos.addToRef(_ragScaled, _ragTarget);
    } else if (dist < minPalmReach) {
      _ragToHand.scaleToRef(minPalmReach / dist, _ragScaled);
      sPos.addToRef(_ragScaled, _ragTarget);
    }
    pushOutOfOwnBody(_ragTarget, sideSign, 0.19);
    pushHandOutOfWalls(_ragTarget);

    // Mutual hand separation if first arm was already solved so left & right hands never clip each other
    if (solvedHandCount > 0) {
      const otherHand = sideSign > 0 ? _ragSolvedLeftHand : _ragSolvedRightHand;
      _ragTarget.subtractToRef(otherHand, _ragBodyDiff);
      const hDist = _ragBodyDiff.length();
      if (hDist < 0.115 && hDist > 1e-4) {
        _ragBodyDiff.scaleToRef(0.115 / hDist, _ragBodyDiff);
        otherHand.addToRef(_ragBodyDiff, _ragTarget);
        pushOutOfOwnBody(_ragTarget, sideSign, 0.19);
        pushHandOutOfWalls(_ragTarget);
      }
    }

    _ragTarget.y = Math.max(
      world.getGroundHeight(_ragTarget.x, _ragTarget.z) + 0.046,
      _ragTarget.y
    );

    if (sideSign < 0) _ragSolvedLeftHand.copyFrom(_ragTarget);
    else _ragSolvedRightHand.copyFrom(_ragTarget);
    solvedHandCount++;

    // 3) True gravity-settled anatomical elbow pole (olecranon drops DOWN & OUTWARD toward mud, NEVER lifts into sky!)
    Vector3.LerpToRef(sPos, _ragTarget, 0.48, _ragPole);
    const midPoleY = _ragPole.y;
    if (isWallSlump || fallBlend < 0.36) {
      // Upright slump or mid-fall: elbow hangs naturally BELOW shoulder-hand chord & slightly behind torso
      _ragLat.scaleToRef(sideSign * 0.28, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      _ragFwd.scaleToRef(-0.16, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      pushOutOfOwnBody(_ragPole, sideSign, 0.21);
      pushHandOutOfWalls(_ragPole, 0.08);
      _ragPole.y = Math.max(
        world.getGroundHeight(_ragPole.x, _ragPole.z) + 0.068,
        midPoleY - 0.14
      );
    } else {
      // Grounded body: elbow rests outward from ribs and slightly down-torso (+torsoFlat), pulled DOWN onto ground by gravity!
      const elbowLat =
        archetype === 'bent_hip_waist'
          ? 0.34 + seedSide * 0.04
          : archetype === 'bent_chest_edge'
            ? 0.32 + seedSide * 0.04
            : 0.27 + seedSide * 0.06;
      const elbowDownTorso =
        archetype === 'overhead_flung'
          ? 0.02
          : archetype === 'bent_hip_waist'
            ? 0.16
            : 0.12;
      _ragLat.scaleToRef(sideSign * elbowLat, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      _ragTorsoFlat.scaleToRef(elbowDownTorso, _ragScaled);
      _ragPole.addInPlace(_ragScaled);
      pushOutOfOwnBody(_ragPole, sideSign, 0.215);
      pushHandOutOfWalls(_ragPole, 0.08);
      const poleFloorY = world.getGroundHeight(_ragPole.x, _ragPole.z) + 0.058 + armSoftBounce * 0.4;
      // On supine bodies elbow drops straight to mud; on prone/tucked bodies keep elbow low (<= midPoleY + 0.015) so arms never tent upward!
      _ragPole.y = isProne
        ? Math.max(poleFloorY, Math.min(sPos.y + 0.02, midPoleY + 0.012))
        : Math.max(poleFloorY, Math.min(poleFloorY + 0.018, midPoleY));
    }

    if (ik) {
      _ragTarget.subtractToRef(sPos, _ragToHand);
      const rawLen = _ragToHand.length();
      if (rawLen > 1e-4) {
        const dApprox = Math.max(
          Math.abs(uLen - lLen) + 0.02,
          Math.min(rawLen - 0.03, totalLen * 0.965)
        );
        _ragToHand.scaleToRef(1 / rawLen, _ragUpperDir);
        const cosApprox = Math.max(
          -1,
          Math.min(1, (uLen * uLen + dApprox * dApprox - lLen * lLen) / (2 * uLen * dApprox))
        );
        const bendApprox = Math.acos(cosApprox);
        _ragPole.subtractToRef(sPos, _ragScaled);
        _ragUpperDir.scaleToRef(Vector3.Dot(_ragScaled, _ragUpperDir), _ragLowerDir);
        _ragScaled.subtractToRef(_ragLowerDir, _ragBendDir);
        if (_ragBendDir.lengthSquared() > 1e-5) {
          _ragBendDir.normalize();
        } else {
          Vector3.CrossToRef(_ragUpperDir, _UNIT_UP, _ragBendDir);
          if (_ragBendDir.lengthSquared() > 1e-5) _ragBendDir.normalize();
        }
        _ragUpperDir.scaleToRef(Math.cos(bendApprox) * uLen, _ragScaled);
        sPos.addToRef(_ragScaled, _ragElbowPos);
        _ragBendDir.scaleToRef(Math.sin(bendApprox) * uLen, _ragScaled);
        _ragElbowPos.addInPlace(_ragScaled);

        // Ensure computed elbow joint itself stays clear of torso & mud floor and feed it back as IK pole
        pushOutOfOwnBody(_ragElbowPos, sideSign, 0.195);
        pushHandOutOfWalls(_ragElbowPos, 0.06);
        _ragElbowPos.y = Math.max(
          world.getGroundHeight(_ragElbowPos.x, _ragElbowPos.z) + 0.056,
          _ragElbowPos.y
        );
        _ragPole.copyFrom(_ragElbowPos);

        _ragTarget.subtractToRef(_ragElbowPos, _ragFDir);
        _ragFDir.y = _ragFDir.y * 0.85 - 0.03;
      } else {
        _ragFDir.copyFrom(_ragTorsoFlat);
      }

      if (_ragFDir.lengthSquared() < 1e-4) {
        _ragFDir.copyFrom(_ragTorsoFlat);
      } else {
        _ragFDir.normalize();
      }

      // Natural anatomical forearm pronation/supination (AAOS +-80 deg)
      if (gentleAbdomenRest) {
        _ragChestOut.scaleToRef(-0.86, _ragPDir);
        _ragLat.scaleToRef(-sideSign * 0.42, _ragScaled);
        _ragPDir.addInPlace(_ragScaled);
      } else {
        const palmUp =
          npc.status === 'dead' &&
          !isProne &&
          gravityDrop > 0.55 &&
          (archetype === 'relaxed_splay' || (archetype === 'lowered_side' && seedSide > 0.45));
        _ragLat.scaleToRef(-sideSign * (palmUp ? 0.62 : 0.56), _ragPDir);
        _ragPDir.y = palmUp ? 0.68 : isProne ? -0.80 : -0.45;
      }
      if (_ragPDir.lengthSquared() > 1e-4) _ragPDir.normalize();
      else _ragPDir.set(0, -1, 0);

      // Cadaveric semi-curled neutral hand posture (never stiff flat plank)
      solveTwoBoneArmIK(ik, _ragTarget, 0.066, _ragPole, _ragFDir, _ragPDir, 0.42, 0.28, 0.25, true);
    } else if (armRest && foreArmRest) {
      solveProceduralArmTwoBone(arm, armRest, foreArm, foreArmRest, hand, _ragTarget, _ragPole);
    }
  };

  if (solveLeft) {
    solveSide(
      j.leftIK,
      j.leftArm!,
      j.leftArmRest,
      j.leftForeArm!,
      j.leftForeArmRest,
      j.leftHand!,
      _ragLShoulder,
      _ragRShoulder,
      -1,
      npc.hitLimbOffL
    );
  }
  if (solveRight) {
    solveSide(
      j.rightIK,
      j.rightArm!,
      j.rightArmRest,
      j.rightForeArm!,
      j.rightForeArmRest,
      j.rightHand!,
      _ragRShoulder,
      _ragLShoulder,
      1,
      npc.hitLimbOffR
    );
  }
}

function getNpcFloorY(world: TrenchWorld, x: number, z: number, feetY: number, radius = 0.28): number {
  let floorY = world.getGroundHeight(x, z);
  world.queryCollidersInAABB(x - radius, x + radius, z - radius, z + radius, _npcFloorCollQuery);
  for (let i = 0; i < _npcFloorCollQuery.length; i++) {
    const box = _npcFloorCollQuery[i];
    if (
      x + radius > box.minX &&
      x - radius < box.maxX &&
      z + radius > box.minZ &&
      z - radius < box.maxZ
    ) {
      if (box.maxY <= feetY + 0.26 && box.maxY > floorY) {
        floorY = box.maxY;
      }
    }
  }
  return floorY;
}

function resolveNpcWorldCollision(
  world: TrenchWorld,
  curX: number,
  curZ: number,
  nextX: number,
  nextZ: number,
  feetY: number,
  radius = NPC_RADIUS,
  bodyHeight = NPC_HEIGHT,
  maxStepUp = 0.28,
  maxClimbSlope = 0.72,
  probeAhead = radius * 0.85
): { x: number; z: number } {
  let rx = nextX;
  let rz = nextZ;

  const dx = rx - curX;
  const dz = rz - curZ;
  const moveLen = Math.hypot(dx, dz);

  if (moveLen > 1e-5) {
    const dirX = dx / moveLen;
    const dirZ = dz / moveLen;
    const curGround = getNpcFloorY(world, curX, curZ, feetY, radius * 0.7);
    const nextGround = getNpcFloorY(world, rx, rz, feetY, radius * 0.7);
    const aheadX = rx + dirX * probeAhead;
    const aheadZ = rz + dirZ * probeAhead;
    const aheadGround = getNpcFloorY(world, aheadX, aheadZ, feetY, radius * 0.5);

    const eps = 0.28;
    const gx = (world.getGroundHeight(rx + eps, rz) - world.getGroundHeight(rx - eps, rz)) / (eps * 2);
    const gz = (world.getGroundHeight(rx, rz + eps) - world.getGroundHeight(rx, rz - eps)) / (eps * 2);
    const agx =
      (world.getGroundHeight(aheadX + eps, aheadZ) - world.getGroundHeight(aheadX - eps, aheadZ)) /
      (eps * 2);
    const agz =
      (world.getGroundHeight(aheadX, aheadZ + eps) - world.getGroundHeight(aheadX, aheadZ - eps)) /
      (eps * 2);

    const localSlope = Math.hypot(gx, gz);
    const aheadSlope = Math.hypot(agx, agz);
    const useAhead = aheadSlope > localSlope;
    const gradX = useAhead ? agx : gx;
    const gradZ = useAhead ? agz : gz;
    const slopeMag = useAhead ? aheadSlope : localSlope;

    const movingUphill =
      nextGround > curGround + 0.0005 ||
      aheadGround > curGround + 0.028 ||
      dx * gradX + dz * gradZ > 0.0002;
    const blockedByStep =
      nextGround - feetY > maxStepUp ||
      (aheadGround - feetY > maxStepUp * 1.18 &&
        (aheadGround - curGround) / Math.max(0.16, probeAhead) > maxClimbSlope);
    const blockedBySlope =
      slopeMag > maxClimbSlope &&
      movingUphill &&
      (nextGround > feetY - 0.02 || aheadGround > feetY + 0.025);

    if (blockedByStep || blockedBySlope) {
      if (slopeMag > 0.06) {
        const nx = gradX / slopeMag;
        const nz = gradZ / slopeMag;
        const upDot = dx * nx + dz * nz;
        if (upDot > 0) {
          rx = curX + (dx - upDot * nx);
          rz = curZ + (dz - upDot * nz);
        } else {
          rx = curX;
          rz = curZ;
        }
        const slidGround = getNpcFloorY(world, rx, rz, feetY, radius * 0.7);
        const slidAheadGround = getNpcFloorY(
          world,
          rx + dirX * probeAhead * 0.7,
          rz + dirZ * probeAhead * 0.7,
          feetY,
          radius * 0.5
        );
        const sgx = (world.getGroundHeight(rx + eps, rz) - world.getGroundHeight(rx - eps, rz)) / (eps * 2);
        const sgz = (world.getGroundHeight(rx, rz + eps) - world.getGroundHeight(rx, rz - eps)) / (eps * 2);
        const slidSlope = Math.hypot(sgx, sgz);
        if (
          slidGround - feetY > maxStepUp ||
          (slidGround > curGround + 0.002 && slidSlope > maxClimbSlope) ||
          (slidAheadGround - feetY > maxStepUp * 1.25 && slidSlope > maxClimbSlope)
        ) {
          rx = curX;
          rz = curZ;
        }
      } else {
        rx = curX;
        rz = curZ;
      }
    }
  }

  world.queryCollidersInAABB(
    Math.min(curX, rx) - radius,
    Math.max(curX, rx) + radius,
    Math.min(curZ, rz) - radius,
    Math.max(curZ, rz) + radius,
    _npcMoveCollQuery
  );
  for (let bi = 0; bi < _npcMoveCollQuery.length; bi++) {
    const box = _npcMoveCollQuery[bi];
    if (feetY + 0.34 >= box.maxY || feetY + bodyHeight <= box.minY) continue;
    if (
      rx + radius > box.minX &&
      rx - radius < box.maxX &&
      rz + radius > box.minZ &&
      rz - radius < box.maxZ
    ) {
      const pushL = rx + radius - box.minX;
      const pushR = box.maxX - (rx - radius);
      const pushB = rz + radius - box.minZ;
      const pushF = box.maxZ - (rz - radius);
      const minPush = Math.min(pushL, pushR, pushB, pushF);
      let candX = rx;
      let candZ = rz;
      if (minPush === pushL) candX = box.minX - radius - 0.002;
      else if (minPush === pushR) candX = box.maxX + radius + 0.002;
      else if (minPush === pushB) candZ = box.minZ - radius - 0.002;
      else candZ = box.maxZ + radius + 0.002;

      if (world.getGroundHeight(candX, candZ) - feetY <= maxStepUp + 0.08) {
        rx = candX;
        rz = candZ;
      } else {
        rx = curX;
        rz = curZ;
      }
    }
  }

  return { x: rx, z: rz };
}

function applyNpcGravityAndSlopePhysics(
  npc: NpcSoldier,
  world: TrenchWorld,
  dt: number,
  audio: ProceduralAudio
): void {
  const maxStep = npc.status === 'active' ? 0.28 : 0.06;
  const maxSlope = npc.status === 'active' ? 0.72 : npc.status === 'crawling' ? 0.34 : 0.28;

  // 1. Multi-point Center-of-Mass (COM) ledge tipping + inclined-plane mud gravity & friction
  if (npc.grounded) {
    const isBodyDown = npc.status !== 'active';
    const j = npc.instance.joints;
    const hipsPos = isBodyDown && j.hips ? j.hips.absolutePosition : null;
    const spinePos = isBodyDown && j.spine ? j.spine.absolutePosition : null;
    const headPos = isBodyDown && !npc.severedParts.head && j.head ? j.head.absolutePosition : null;

    const fallSign = npc.fallPitchDir >= 0 ? 1 : -1;
    const fwdX = Math.sin(npc.yaw) * fallSign;
    const fwdZ = Math.cos(npc.yaw) * fallSign;

    const hx = hipsPos ? hipsPos.x : npc.x;
    const hz = hipsPos ? hipsPos.z : npc.z;
    const cx = spinePos ? spinePos.x : npc.x + fwdX * 0.42;
    const cz = spinePos ? spinePos.z : npc.z + fwdZ * 0.42;
    const headX = headPos ? headPos.x : npc.x + fwdX * 0.84;
    const headZ = headPos ? headPos.z : npc.z + fwdZ * 0.84;

    const sampleX = isBodyDown ? hx * 0.52 + cx * 0.48 : npc.x;
    const sampleZ = isBodyDown ? hz * 0.52 + cz * 0.48 : npc.z;

    const eps = isBodyDown ? 0.40 : 0.26;
    const gx = (world.getGroundHeight(sampleX + eps, sampleZ) - world.getGroundHeight(sampleX - eps, sampleZ)) / (eps * 2);
    const gz = (world.getGroundHeight(sampleX, sampleZ + eps) - world.getGroundHeight(sampleX, sampleZ - eps)) / (eps * 2);
    const tanTheta = Math.hypot(gx, gz);

    const muS = npc.status === 'active' ? 0.78 : npc.status === 'crawling' ? 0.36 : 0.44;
    const muK = npc.status === 'active' ? 0.55 : npc.status === 'crawling' ? 0.26 : 0.30;

    if (tanTheta > muS) {
      const secTheta = Math.sqrt(1 + tanTheta * tanTheta);
      const sinTheta = tanTheta / secTheta;
      const cosTheta = 1 / secTheta;
      const accelDown = Math.max(0, 9.81 * (sinTheta - muK * cosTheta));
      const downX = -gx / tanTheta;
      const downZ = -gz / tanTheta;
      npc.slopeVx += downX * accelDown * dt;
      npc.slopeVz += downZ * accelDown * dt;
      npc.settledDead = false;
    } else {
      const mudDrag = Math.exp(-(npc.status === 'dead' ? 11 : 10) * dt);
      npc.slopeVx *= mudDrag;
      npc.slopeVz *= mudDrag;
      if (Math.hypot(npc.slopeVx, npc.slopeVz) < 0.012) {
        npc.slopeVx = 0;
        npc.slopeVz = 0;
      }
    }

    // Center-of-Mass overhang torque: if chest+head or COM hang over a trench drop/sandbag edge, tip & pull corpse off the ledge!
    if (isBodyDown && npc.instance.downBlend > 0.35) {
      const hFloor = getNpcFloorY(world, hx, hz, npc.y, 0.22);
      const cFloor = getNpcFloorY(world, cx, cz, npc.y, 0.22);
      const headFloor = getNpcFloorY(world, headX, headZ, npc.y, 0.20);
      const comFloor = cFloor * 0.58 + headFloor * 0.42;

      if (cFloor < npc.y - 0.16 && headFloor < npc.y - 0.20) {
        const pullDx = cx - hx;
        const pullDz = cz - hz;
        const pullLen = Math.hypot(pullDx, pullDz);
        const dirX = pullLen > 0.04 ? pullDx / pullLen : fwdX;
        const dirZ = pullLen > 0.04 ? pullDz / pullLen : fwdZ;
        npc.slopeVx += dirX * 6.8 * dt;
        npc.slopeVz += dirZ * 6.8 * dt;
        npc.settledDead = false;
      } else if (hFloor < npc.y - 0.12 && comFloor < npc.y - 0.12) {
        // Pelvis itself cleared the support lip -> drop into free-fall
        npc.vy -= 9.81 * dt;
        npc.grounded = false;
        npc.settledDead = false;
      }
    }

    const slopeSpeed = Math.hypot(npc.slopeVx, npc.slopeVz);
    if (slopeSpeed > 0.002) {
      const clampedSpd = Math.min(5.8, slopeSpeed);
      const scale = clampedSpd / slopeSpeed;
      npc.slopeVx *= scale;
      npc.slopeVz *= scale;
      const resolved = resolveNpcWorldCollision(
        world,
        npc.x,
        npc.z,
        npc.x + npc.slopeVx * dt,
        npc.z + npc.slopeVz * dt,
        npc.y,
        npc.status === 'active' ? NPC_RADIUS : 0.28,
        npc.status === 'active' ? NPC_HEIGHT : 0.72,
        0.04,
        maxSlope,
        0.24
      );
      if (Math.hypot(resolved.x - npc.x, resolved.z - npc.z) < 0.0005) {
        npc.slopeVx *= 0.2;
        npc.slopeVz *= 0.2;
      } else {
        npc.x = resolved.x;
        npc.z = resolved.z;
      }
    }
  } else {
    npc.slopeVx *= Math.exp(-3.5 * dt);
    npc.slopeVz *= Math.exp(-3.5 * dt);
  }

  // 2. Newtonian vertical gravity (F_y = -m * g) & normal floor contact
  const floorY = getNpcFloorY(world, npc.x, npc.z, npc.y, npc.status === 'active' ? NPC_RADIUS * 0.7 : 0.22);
  if (npc.y > floorY + 0.005 || npc.vy > 0) {
    npc.vy -= 9.81 * dt;
    npc.y += npc.vy * dt;
    npc.grounded = false;
    npc.settledDead = false;
    if (npc.y <= floorY) {
      if (npc.vy < -2.2) {
        audio.playLanding(Math.min(7.5, -npc.vy), { x: npc.x, y: npc.y, z: npc.z });
      }
      npc.y = floorY;
      npc.vy = 0;
      npc.grounded = true;
    }
  } else if (floorY - npc.y <= maxStep) {
    npc.y = floorY;
    npc.vy = 0;
    npc.grounded = true;
  } else {
    // Ground is a cliff higher than maxStep: never teleport upward!
    npc.vy = 0;
    npc.grounded = true;
  }
}

/**
 * Conforms fallen/crawling/active soldiers to terrain slope and pushes limbs/bodies
 * out of walls, props, and underground floor clipping using live world bone coordinates.
 */
function conformNpcToTerrainAndWalls(npc: NpcSoldier, world: TrenchWorld): void {
  const inst = npc.instance;
  const db = inst.downBlend;
  const j = inst.joints;

  // 1. Keep fallen/dying/crawling body physically clear of walls & steep embankments with inelastic wall rebound
  const stillMoving =
    Math.abs(npc.fallVelX) + Math.abs(npc.fallVelZ) + Math.abs(npc.slopeVx) + Math.abs(npc.slopeVz) > 0.015;
  const skipLateralPush =
    npc.status === 'dead' &&
    !stillMoving &&
    (npc.deathProgress >= 0.96 || Math.abs(npc.deathStartPitch) > 0.20 || npc.deathStartHipDropM > 0.52);

  if (db > 0.25 && !skipLateralPush) {
    const prevX = npc.x;
    const prevZ = npc.z;
    inst.root.computeWorldMatrix(true);
    const wallProbeBones = [
      j.hips,
      j.spine,
      !npc.severedParts.head ? j.head : undefined,
      j.leftLeg,
      j.rightLeg,
      j.leftFoot,
      j.rightFoot,
    ];
    for (let bi = 0; bi < wallProbeBones.length; bi++) {
      const bone = wallProbeBones[bi];
      if (!bone) continue;
      bone.computeWorldMatrix(true);
      const wp = bone.absolutePosition;
      const isCoreBone = bi <= 2;
      if (isCoreBone) {
        const probeRad = 0.17;
        world.queryCollidersInAABB(
          wp.x - probeRad,
          wp.x + probeRad,
          wp.z - probeRad,
          wp.z + probeRad,
          _npcConformCollQuery
        );
        for (let ci = 0; ci < _npcConformCollQuery.length; ci++) {
          const box = _npcConformCollQuery[ci];
          if (wp.y + 0.04 >= box.maxY || wp.y + 0.24 <= box.minY) continue;
          if (
            wp.x + probeRad > box.minX &&
            wp.x - probeRad < box.maxX &&
            wp.z + probeRad > box.minZ &&
            wp.z - probeRad < box.maxZ
          ) {
            const pushL = wp.x + probeRad - box.minX;
            const pushR = box.maxX - (wp.x - probeRad);
            const pushB = wp.z + probeRad - box.minZ;
            const pushF = box.maxZ - (wp.z - probeRad);
            const minPush = Math.min(pushL, pushR, pushB, pushF);
            let nrmX = 0;
            let nrmZ = 0;
            let pushAmt = 0;
            if (minPush === pushL) {
              nrmX = -1;
              pushAmt = Math.min(0.04, pushL + 0.003);
            } else if (minPush === pushR) {
              nrmX = 1;
              pushAmt = Math.min(0.04, pushR + 0.003);
            } else if (minPush === pushB) {
              nrmZ = -1;
              pushAmt = Math.min(0.04, pushB + 0.003);
            } else {
              nrmZ = 1;
              pushAmt = Math.min(0.04, pushF + 0.003);
            }
            const nextX = npc.x + nrmX * pushAmt;
            const nextZ = npc.z + nrmZ * pushAmt;
            if (world.getGroundHeight(nextX, nextZ) <= npc.y + 0.06) {
              npc.x = nextX;
              npc.z = nextZ;
              // Inelastic wall collision: damp/rebound fall & slope velocities into wall normal
              const vn = npc.fallVelX * nrmX + npc.fallVelZ * nrmZ;
              if (vn < 0) {
                npc.fallVelX -= 1.15 * vn * nrmX;
                npc.fallVelZ -= 1.15 * vn * nrmZ;
              }
              const sn = npc.slopeVx * nrmX + npc.slopeVz * nrmZ;
              if (sn < 0) {
                npc.slopeVx -= 1.10 * sn * nrmX;
                npc.slopeVz -= 1.10 * sn * nrmZ;
              }
            }
          }
        }
      }
      const gBone = world.getGroundHeight(wp.x, wp.z);
      if (gBone - npc.y > 0.28) {
        const ax = npc.x - wp.x;
        const az = npc.z - wp.z;
        const al = Math.hypot(ax, az);
        if (al > 0.08) {
          const nrmX = ax / al;
          const nrmZ = az / al;
          const nx = npc.x + nrmX * 0.024;
          const nz = npc.z + nrmZ * 0.024;
          if (world.getGroundHeight(nx, nz) <= npc.y + 0.06) {
            npc.x = nx;
            npc.z = nz;
            const vn = npc.fallVelX * nrmX + npc.fallVelZ * nrmZ;
            if (vn < 0) {
              npc.fallVelX -= 1.15 * vn * nrmX;
              npc.fallVelZ -= 1.15 * vn * nrmZ;
            }
          }
        }
      }
    }
    const dxStep = npc.x - prevX;
    const dzStep = npc.z - prevZ;
    const stepLen = Math.hypot(dxStep, dzStep);
    if (stepLen > 0.045) {
      npc.x = prevX + (dxStep / stepLen) * 0.045;
      npc.z = prevZ + (dzStep / stepLen) * 0.045;
    }
    const gAfter = getNpcFloorY(world, npc.x, npc.z, npc.y, 0.22);
    if (npc.grounded && Math.abs(gAfter - npc.y) <= 0.045) {
      npc.y = gAfter;
    } else if (gAfter < npc.y - 0.045) {
      npc.grounded = false;
    }
    inst.root.position.set(npc.x, npc.y, npc.z);
  }

  // 2. Full-range 3D terrain slope & surface plane conformity (handles 0..58 deg trench banks & mounds with zero levitation!)
  inst.root.computeWorldMatrix(true);

  if (db > 0.12 && j.hips) {
    const endBone = !npc.severedParts.head && j.head ? j.head : j.spine;
    const hp = j.hips.absolutePosition;
    const gCenter = getNpcFloorY(world, hp.x, hp.z, npc.y + 0.25, 0.16);

    let sxFwd = Math.sin(npc.yaw);
    let szFwd = Math.cos(npc.yaw);
    if (endBone) {
      const ep = endBone.absolutePosition;
      const span = Math.hypot(ep.x - hp.x, ep.z - hp.z);
      if (span > 0.24) {
        sxFwd = (ep.x - hp.x) / span;
        szFwd = (ep.z - hp.z) / span;
      }
    }
    const sxRgt = szFwd;
    const szRgt = -sxFwd;
    const probeF = 0.46;
    const probeS = 0.32;
    const gF = getNpcFloorY(world, hp.x + sxFwd * probeF, hp.z + szFwd * probeF, npc.y + 0.45, 0.14);
    const gB = getNpcFloorY(world, hp.x - sxFwd * probeF, hp.z - szFwd * probeF, npc.y + 0.45, 0.14);
    const gR = getNpcFloorY(world, hp.x + sxRgt * probeS, hp.z + szRgt * probeS, npc.y + 0.45, 0.14);
    const gL = getNpcFloorY(world, hp.x - sxRgt * probeS, hp.z - szRgt * probeS, npc.y + 0.45, 0.14);

    // Keep full real slope heights up to ~1.05m drop/rise; clamp only vertical sheer walls
    const hF = Math.max(gCenter - 0.95, Math.min(gCenter + 0.95, gF));
    const hB = Math.max(gCenter - 0.95, Math.min(gCenter + 0.95, gB));
    const hR = Math.max(gCenter - 0.72, Math.min(gCenter + 0.72, gR));
    const hL = Math.max(gCenter - 0.72, Math.min(gCenter + 0.72, gL));

    _cnfVecA.set(sxFwd * (probeF * 2), hF - hB, szFwd * (probeF * 2));
    _cnfVecB.set(sxRgt * (probeS * 2), hR - hL, szRgt * (probeS * 2));
    Vector3.CrossToRef(_cnfVecB, _cnfVecA, _cnfNormal);
    if (_cnfNormal.y < 0) _cnfNormal.scaleInPlace(-1);
    if (_cnfNormal.lengthSquared() > 1e-5) {
      _cnfNormal.normalize();
      // Allow up to ~58 deg corpse slope conformity (matches real trench banks & shell craters!)
      const minUpY = 0.53;
      if (_cnfNormal.y < minUpY) {
        const horiz = Math.hypot(_cnfNormal.x, _cnfNormal.z);
        const targetHoriz = Math.sqrt(1 - minUpY * minUpY);
        if (horiz > 1e-5) {
          _cnfNormal.x = (_cnfNormal.x / horiz) * targetHoriz;
          _cnfNormal.z = (_cnfNormal.z / horiz) * targetHoriz;
        }
        _cnfNormal.y = minUpY;
      }
      Quaternion.FromUnitVectorsToRef(_UNIT_UP, _cnfNormal, _cnfSlopeQ);
      Quaternion.SlerpToRef(Quaternion.Identity(), _cnfSlopeQ, db, _cnfSlopeQ);
      Quaternion.FromEulerAnglesToRef(0, npc.yaw, 0, _cnfYawQ);
      if (!inst.root.rotationQuaternion) inst.root.rotationQuaternion = new Quaternion();
      _cnfSlopeQ.multiplyToRef(_cnfYawQ, inst.root.rotationQuaternion);
      inst.root.computeWorldMatrix(true);
    }
  }

  // Only ground-conform when physically touching floor (never lift airborne falling bodies!)
  if (!npc.grounded) return;

  let maxDeficit = -Infinity;
  let sampledCount = 0;

  const sampleBoneFloor = (
    node: TransformNode | undefined,
    clearance: number,
    refGround: number,
    maxSlopeDelta = 0.85
  ) => {
    if (!node) return;
    node.computeWorldMatrix(true);
    const wp = node.absolutePosition;
    const gy = getNpcFloorY(world, wp.x, wp.z, npc.y + 0.45, 0.12);
    if (Math.abs(gy - refGround) > maxSlopeDelta) return;
    const deficit = gy + clearance - wp.y;
    if (deficit > maxDeficit) {
      maxDeficit = deficit;
    }
    sampledCount++;
  };

  if (db > 0.2) {
    const gHipsFloor = j.hips
      ? getNpcFloorY(world, j.hips.absolutePosition.x, j.hips.absolutePosition.z, npc.y + 0.45, 0.14)
      : npc.y;
    const refFloor = Math.abs(gHipsFloor - npc.y) <= 0.75 ? gHipsFloor : npc.y;
    const isLyingFlat =
      (npc.status === 'dead' && (npc.deathProgress >= 0.42 || Math.abs(npc.deathStartPitch) > 0.20 || npc.deathStartHipDropM > 0.52)) ||
      npc.status === 'downed' ||
      npc.status === 'crawling';

    // Core torso/pelvis/head bones define true contact plane across slopes up to 58 deg
    sampleBoneFloor(j.hips, 0.086, refFloor, 0.85);
    sampleBoneFloor(j.spine, 0.088, refFloor, 0.85);
    if (j.head && !npc.severedParts.head) {
      sampleBoneFloor(j.head, 0.086, refFloor, 0.85);
    }

    if (npc.status === 'crawling') {
      sampleBoneFloor(j.leftLeg, 0.070, refFloor, 0.55);
      sampleBoneFloor(j.rightLeg, 0.070, refFloor, 0.55);
      sampleBoneFloor(j.leftFoot, 0.056, refFloor, 0.55);
      sampleBoneFloor(j.rightFoot, 0.056, refFloor, 0.55);
      if (npc.severedParts.leftArm === 'none') sampleBoneFloor(j.leftHand, 0.048, refFloor, 0.55);
      if (npc.severedParts.rightArm === 'none') sampleBoneFloor(j.rightHand, 0.048, refFloor, 0.55);
    } else if (!isLyingFlat) {
      sampleBoneFloor(j.leftFoot, 0.045, npc.y, 0.35);
      sampleBoneFloor(j.rightFoot, 0.045, npc.y, 0.35);
    } else if (sampledCount === 0) {
      sampleBoneFloor(j.leftLeg, 0.070, refFloor, 0.70);
      sampleBoneFloor(j.rightLeg, 0.070, refFloor, 0.70);
    }
  } else {
    sampleBoneFloor(j.hips, 0.36, npc.y, 0.35);
    sampleBoneFloor(j.leftFoot, 0.05, npc.y, 0.35);
    sampleBoneFloor(j.rightFoot, 0.05, npc.y, 0.35);
  }

  // Fallback bounding-box floor check only for non-rigged meshes (skinned meshes keep bind-pose bbox)
  if (!inst.isRigged && inst.meshes[0]) {
    inst.meshes[0].computeWorldMatrix(true);
    const bi = inst.meshes[0].getBoundingInfo();
    const minW = bi.boundingBox.minimumWorld;
    const maxW = bi.boundingBox.maximumWorld;
    const cx = (minW.x + maxW.x) * 0.5;
    const cz = (minW.z + maxW.z) * 0.5;
    const gyCenter = Math.min(
      world.getGroundHeight(npc.x, npc.z),
      world.getGroundHeight(cx, cz)
    );
    const meshDeficit = gyCenter + 0.015 - minW.y;
    if (meshDeficit > maxDeficit) {
      maxDeficit = meshDeficit;
    }
    sampledCount++;
  }

  if (sampledCount > 0 && Number.isFinite(maxDeficit)) {
    const dpNow = npc.status === 'dead' ? npc.deathProgress : db;
    const bodyIsHorizontal =
      (npc.status === 'dead' && (dpNow >= 0.62 || Math.abs(npc.deathStartPitch) > 0.20 || npc.deathStartHipDropM > 0.52)) ||
      ((npc.status === 'downed' || npc.status === 'crawling') && db >= 0.72);
    if (maxDeficit > 0.002) {
      inst.pivot.position.y += Math.min(0.45, maxDeficit);
      inst.root.computeWorldMatrix(true);
    } else if (bodyIsHorizontal && maxDeficit < -0.004) {
      const settleFactor =
        npc.status === 'dead' && Math.abs(npc.deathStartPitch) <= 0.20 && npc.deathStartHipDropM <= 0.52
          ? Math.min(1, Math.max(0, (dpNow - 0.62) / 0.22))
          : 1;
      if (settleFactor > 0.01) {
        inst.pivot.position.y += Math.max(-0.65, maxDeficit) * settleFactor;
        inst.root.computeWorldMatrix(true);
      }
    }
  }
}

const _legLiftDir = new Vector3();

function conformDeadLegsToGround(npc: NpcSoldier, world: TrenchWorld): void {
  if (!npc.grounded) return;
  const inst = npc.instance;
  const j = inst.joints;
  if (!inst.isRigged || inst.downBlend <= 0.12) return;

  inst.root.computeWorldMatrix(true);

  const clampLimbOutOfWalls = (
    parentPos: Vector3,
    childPos: Vector3,
    minDist: number
  ): Vector3 | null => {
    const pad = 0.08;
    world.queryCollidersInAABB(
      childPos.x - pad,
      childPos.x + pad,
      childPos.z - pad,
      childPos.z + pad,
      _npcConformCollQuery
    );
    let hit = false;
    const out = childPos.clone();
    for (let bi = 0; bi < _npcConformCollQuery.length; bi++) {
      const box = _npcConformCollQuery[bi];
      if (out.y >= box.maxY + 0.06 || out.y + 0.16 <= box.minY) continue;
      if (
        out.x + pad > box.minX &&
        out.x - pad < box.maxX &&
        out.z + pad > box.minZ &&
        out.z - pad < box.maxZ
      ) {
        const pL = out.x + pad - box.minX;
        const pR = box.maxX - (out.x - pad);
        const pB = out.z + pad - box.minZ;
        const pF = box.maxZ - (out.z - pad);
        const m = Math.min(pL, pR, pB, pF);
        if (m === pL) out.x = box.minX - pad;
        else if (m === pR) out.x = box.maxX + pad;
        else if (m === pB) out.z = box.minZ - pad;
        else out.z = box.maxZ + pad;
        hit = true;
      }
    }
    if (!hit) return null;
    out.subtractToRef(parentPos, _legSepDir);
    const len = _legSepDir.length();
    if (len < 1e-4 || minDist < 1e-4) return null;
    return _legSepDir;
  };

  const clampChainAboveGround = (
    upLeg: TransformNode | undefined,
    leg: TransformNode | undefined,
    foot: TransformNode | undefined
  ) => {
    if (!upLeg || !leg || !foot) return;
    upLeg.computeWorldMatrix(true);
    leg.computeWorldMatrix(true);
    const upPos = upLeg.absolutePosition;
    let kneePos = leg.absolutePosition;

    const wallDirK = clampLimbOutOfWalls(upPos, kneePos, 0.12);
    if (wallDirK) {
      orientBoneToWorldDir(upLeg, leg, wallDirK);
      leg.computeWorldMatrix(true);
      kneePos = leg.absolutePosition;
    }

    const gKnee = world.getGroundHeight(kneePos.x, kneePos.z);
    if (gKnee - npc.y <= 0.55) {
      const minKneeY = gKnee + 0.075;
      if (kneePos.y < minKneeY) {
        const dx = kneePos.x - upPos.x;
        const dz = kneePos.z - upPos.z;
        const dy = kneePos.y - upPos.y;
        const len = Math.hypot(dx, dy, dz);
        if (len > 0.08) {
          const desiredDy = Math.min(len * 0.90, minKneeY - upPos.y);
          const horizSq = Math.max(0.0004, len * len - desiredDy * desiredDy);
          const curHoriz = Math.hypot(dx, dz);
          const hScale = curHoriz > 1e-4 ? Math.sqrt(horizSq) / curHoriz : 0;
          _legLiftDir.set(dx * hScale, desiredDy, dz * hScale);
          orientBoneToWorldDir(upLeg, leg, _legLiftDir);
        }
      }
    }

    leg.computeWorldMatrix(true);
    foot.computeWorldMatrix(true);
    const curKneePos = leg.absolutePosition;
    let footPos = foot.absolutePosition;

    const wallDirF = clampLimbOutOfWalls(curKneePos, footPos, 0.12);
    if (wallDirF) {
      orientBoneToWorldDir(leg, foot, wallDirF);
      foot.computeWorldMatrix(true);
      footPos = foot.absolutePosition;
    }

    const gFoot = world.getGroundHeight(footPos.x, footPos.z);
    if (gFoot - npc.y <= 0.55) {
      const minFootY = gFoot + 0.060;
      if (footPos.y < minFootY) {
        const dx = footPos.x - curKneePos.x;
        const dz = footPos.z - curKneePos.z;
        const dy = footPos.y - curKneePos.y;
        const len = Math.hypot(dx, dy, dz);
        if (len > 0.08) {
          const desiredDy = Math.min(len * 0.90, minFootY - curKneePos.y);
          const horizSq = Math.max(0.0004, len * len - desiredDy * desiredDy);
          const curHoriz = Math.hypot(dx, dz);
          const hScale = curHoriz > 1e-4 ? Math.sqrt(horizSq) / curHoriz : 0;
          _legLiftDir.set(dx * hScale, desiredDy, dz * hScale);
          orientBoneToWorldDir(leg, foot, _legLiftDir);
        }
      }
    }
  };

  if (npc.severedParts.leftLeg === 'none') {
    clampChainAboveGround(j.leftUpLeg, j.leftLeg, j.leftFoot);
  }
  if (npc.severedParts.rightLeg === 'none') {
    clampChainAboveGround(j.rightUpLeg, j.rightLeg, j.rightFoot);
  }

  // Prevent left & right knees/shins/boots from intersecting each other after collapse
  if (
    npc.severedParts.leftLeg === 'none' &&
    npc.severedParts.rightLeg === 'none' &&
    j.leftUpLeg &&
    j.rightUpLeg &&
    j.leftLeg &&
    j.rightLeg &&
    j.leftFoot &&
    j.rightFoot
  ) {
    j.leftLeg.computeWorldMatrix(true);
    j.rightLeg.computeWorldMatrix(true);
    const lK = j.leftLeg.absolutePosition;
    const rK = j.rightLeg.absolutePosition;
    const kDx = lK.x - rK.x;
    const kDy = lK.y - rK.y;
    const kDz = lK.z - rK.z;
    const kDist = Math.hypot(kDx, kDy, kDz);
    if (kDist < 0.16 && kDist > 1e-4) {
      const push = (0.16 - kDist) * 0.5;
      const nx = kDx / kDist;
      const nz = kDz / kDist;
      _legLiftDir.set(lK.x + nx * push, lK.y, lK.z + nz * push).subtractInPlace(j.leftUpLeg.absolutePosition);
      orientBoneToWorldDir(j.leftUpLeg, j.leftLeg, _legLiftDir);
      _legLiftDir.set(rK.x - nx * push, rK.y, rK.z - nz * push).subtractInPlace(j.rightUpLeg.absolutePosition);
      orientBoneToWorldDir(j.rightUpLeg, j.rightLeg, _legLiftDir);
    }

    j.leftFoot.computeWorldMatrix(true);
    j.rightFoot.computeWorldMatrix(true);
    const lF = j.leftFoot.absolutePosition;
    const rF = j.rightFoot.absolutePosition;
    const fDx = lF.x - rF.x;
    const fDy = lF.y - rF.y;
    const fDz = lF.z - rF.z;
    const fDist = Math.hypot(fDx, fDy, fDz);
    if (fDist < 0.14 && fDist > 1e-4) {
      const push = (0.14 - fDist) * 0.5;
      const nx = fDx / fDist;
      const nz = fDz / fDist;
      _legLiftDir.set(lF.x + nx * push, lF.y, lF.z + nz * push).subtractInPlace(j.leftLeg.absolutePosition);
      orientBoneToWorldDir(j.leftLeg, j.leftFoot, _legLiftDir);
      _legLiftDir.set(rF.x - nx * push, rF.y, rF.z - nz * push).subtractInPlace(j.rightLeg.absolutePosition);
      orientBoneToWorldDir(j.rightLeg, j.rightFoot, _legLiftDir);
    }
  }
}

function preparePlayerBodyForFPV(inst: SoldierInstance, world: TrenchWorld): void {
  const hideMesh = (m: AbstractMesh | undefined) => {
    if (!m) return;
    m.isVisible = false;
    m.setEnabled(false);
    world.removeShadowCaster(m);
  };
  hideMesh(inst.balaclavaMesh);
  hideMesh(inst.helmetMesh);
  for (let i = 0; i < inst.meshes.length; i++) {
    const m = inst.meshes[i];
    if (/Object_10|Object_11|Object_6|Object_9|Object_12/i.test(m.name)) {
      hideMesh(m);
      continue;
    }
    if (m instanceof Mesh && /Object_8/i.test(m.name) && m.skeleton) {
      const skeleton = m.skeleton;
      const rawPos = m.getVerticesData(VertexBuffer.PositionKind);
      const rawInd = m.getIndices();
      const bi = m.getVerticesData(VertexBuffer.MatricesIndicesKind);
      const bw = m.getVerticesData(VertexBuffer.MatricesWeightsKind);
      if (rawPos && rawInd && bi && bw) {
        m.makeGeometryUnique();
        skeleton.prepare();
        m.computeWorldMatrix(true);
        const meshWM = m.getWorldMatrix();
        const boneMats = skeleton.getTransformMatrices(m);
        const stripArmNeckBones = new Set<number>();
        const stripShoulderBones = new Set<number>();
        for (let b = 0; b < skeleton.bones.length; b++) {
          const bName = skeleton.bones[b].name;
          if (/Neck|Head|LeftArm|LeftForeArm|LeftHand|RightArm|RightForeArm|RightHand/i.test(bName)) {
            stripArmNeckBones.add(b);
          } else if (/LeftShoulder|RightShoulder/i.test(bName)) {
            stripShoulderBones.add(b);
          }
        }
        const nVerts = rawPos.length / 3;
        const vertInvalid = new Uint8Array(nVerts);
        const bm0 = new Matrix();
        const vLocal = new Vector3();
        const vWorld = new Vector3();
        for (let vi = 0; vi < nVerts; vi++) {
          let armNeckWeight = 0;
          let shoulderWeight = 0;
          for (let slot = 0; slot < 4; slot++) {
            const bIdx = Math.max(0, Math.min(skeleton.bones.length - 1, bi[vi * 4 + slot]));
            const w = bw[vi * 4 + slot];
            if (stripArmNeckBones.has(bIdx)) armNeckWeight += w;
            else if (stripShoulderBones.has(bIdx)) shoulderWeight += w;
          }
          if (armNeckWeight > 0.22 || shoulderWeight > 0.44) {
            vertInvalid[vi] = 1;
            continue;
          }
          const b0 = Math.max(0, Math.min(skeleton.bones.length - 1, bi[vi * 4]));
          Matrix.FromArrayToRef(boneMats, b0 * 16, bm0);
          bm0.multiplyToRef(meshWM, bm0);
          vLocal.set(rawPos[vi * 3], rawPos[vi * 3 + 1], rawPos[vi * 3 + 2]);
          Vector3.TransformCoordinatesToRef(vLocal, bm0, vWorld);
          if (vWorld.y > 1.365) {
            vertInvalid[vi] = 1;
          }
        }
        const kept: number[] = [];
        for (let t = 0; t < rawInd.length; t += 3) {
          const ia = rawInd[t];
          const ib = rawInd[t + 1];
          const ic = rawInd[t + 2];
          if (vertInvalid[ia] || vertInvalid[ib] || vertInvalid[ic]) continue;
          kept.push(ia, ib, ic);
        }
        m.setIndices(kept);
      }
    }
  }
}

const _pBodyFwd = new Vector3();
const _pBodyRight = new Vector3();
const _pBodyHipsLat = new Vector3();
const _pBodyHipsDown = new Vector3();
const _pBodyWallQuery: ColliderBox[] = [];
const _pBodySlopeVecA = new Vector3();
const _pBodySlopeVecB = new Vector3();
const _pBodySlopeNormal = new Vector3();
const _pBodySlopeQ = new Quaternion();
const _pBodyYawQ = new Quaternion();
const _pBodyLegLift = new Vector3();
const _pBodySepDir = new Vector3();

function posePlayerFullBody(
  inst: SoldierInstance,
  playerState: PlayerBodyState,
  hipYaw: number,
  world: TrenchWorld,
  elapsedSec: number
): void {
  const j = inst.joints;
  if (!inst.isRigged || !j.hips) return;

  const pb = Math.max(0, Math.min(1, playerState.proneBlend));
  const isCrawling = playerState.isCrawling && pb > 0.25;
  const crawlAct = isCrawling
    ? Math.max(0, Math.min(1, Math.min(1, playerState.speedMs / 0.72) * pb))
    : 0;
  const idleProne = pb * (1 - crawlAct * 0.75);

  const cb = !playerState.isProne && playerState.isCrouching ? 1 - pb : 0;
  const sb = playerState.isSliding ? 1 - pb : 0;
  const uprightWeight = Math.max(0, 1 - pb);
  const upMove = uprightWeight * Math.min(1.25, playerState.speedMs / 3.8);

  const phase = playerState.stridePhase;
  const sinP = Math.sin(phase);
  const cosP = Math.cos(phase);

  // 1. Root & torso pitch/roll orientation (prone leopard-crawl vs standing/crouching)
  if (!inst.pivot.rotationQuaternion) {
    inst.pivot.rotationQuaternion = inst.basePivotRot.clone();
  }
  if (pb > 0.005) {
    const pronePitch = (1.435 + 0.050 * crawlAct) * pb;
    const proneRoll = (-sinP * 0.11 + playerState.crawlDirStrafe * 0.14) * crawlAct * pb;
    composeLyingPivotQuat(pronePitch, 0, proneRoll, _poseQuat);
    inst.basePivotRot.multiplyToRef(_poseQuat, inst.pivot.rotationQuaternion);
  } else {
    inst.pivot.rotationQuaternion.copyFrom(inst.basePivotRot);
  }
  inst.pivot.position.set(
    inst.basePivotPos.x,
    inst.basePivotPos.y + 0.014 * pb * (1 - crawlAct * 0.4),
    inst.basePivotPos.z
  );

  // 2. Pelvis (hips) translation + yaw/roll rotation synced with crawl pushes
  const upHipDrop =
    (Math.abs(sinP) * 0.036 * upMove + 0.46 * cb * (1 - sb) + 0.56 * sb) * uprightWeight;
  const proneHipDrop = (0.018 + 0.024 * crawlAct) * pb;
  const totalHipDropM = upHipDrop + proneHipDrop;
  const hipLatM = -sinP * 0.034 * crawlAct;
  if (j.hips && j.hipsRestPos) {
    if (j.hipsDownLocal) {
      j.hipsDownLocal.scaleToRef(totalHipDropM, _pBodyHipsDown);
    } else {
      _pBodyHipsDown.set(0, -totalHipDropM * j.hipsUnitsPerMeter, 0);
    }
    if (j.hipsRightLocal) {
      j.hipsRightLocal.scaleToRef(hipLatM, _pBodyHipsLat);
    } else {
      _pBodyHipsLat.set(hipLatM * j.hipsUnitsPerMeter, 0, 0);
    }
    j.hips.position.set(
      j.hipsRestPos.x + _pBodyHipsDown.x + _pBodyHipsLat.x,
      j.hipsRestPos.y + _pBodyHipsDown.y + _pBodyHipsLat.y,
      j.hipsRestPos.z + _pBodyHipsDown.z + _pBodyHipsLat.z
    );
  }
  if (j.hips && j.hipsRestRot) {
    const hipTwistYaw = -sinP * 0.145 * crawlAct;
    const hipRoll = cosP * 0.082 * crawlAct;
    applyJointRotation(
      j.hips,
      j.hipsRestRot,
      { cal: j.hipsYaw, angle: hipTwistYaw },
      { cal: j.hipsRoll, angle: hipRoll }
    );
  }

  // 3. Thoracic & lumbar spine: chest propped when stationary prone, counter-rotating & flexing during crawl
  const breathe = Math.sin(elapsedSec * (1.65 + playerState.exertion * 1.4)) * 0.022;
  const upSpineFwd = (0.08 * upMove + 0.24 * cb * (1 - sb) - 0.22 * sb) * uprightWeight;
  const proneSpineFwd = (-0.21 * idleProne - (0.08 + Math.abs(sinP) * 0.05) * crawlAct) * pb;
  const spineFwd = Math.max(-0.42, Math.min(1.10, upSpineFwd + proneSpineFwd + breathe));
  const spineSide = Math.max(
    -0.48,
    Math.min(0.48, (-cosP * 0.125 * crawlAct + playerState.leanValue * 0.22) * pb)
  );
  const spineTwist = Math.max(
    -0.55,
    Math.min(0.55, (sinP * 0.21 * crawlAct + playerState.leanValue * 0.16) * pb)
  );

  if (j.spineLower && j.spineUpper && j.spine !== j.spineLower) {
    applyJointRotation(
      j.spineLower,
      j.spineLowerRest,
      { cal: j.spineLowerLeanFwd, angle: spineFwd * 0.34 },
      { cal: j.spineLowerLeanSide, angle: spineSide * 0.30 },
      { cal: j.spineLowerTwist, angle: spineTwist * 0.28 }
    );
    applyJointRotation(
      j.spine,
      j.spineRest,
      { cal: j.spineLeanFwd, angle: spineFwd * 0.38 },
      { cal: j.spineLeanSide, angle: spineSide * 0.38 },
      { cal: j.spineTwist, angle: spineTwist * 0.40 }
    );
    applyJointRotation(
      j.spineUpper,
      j.spineUpperRest,
      { cal: j.spineUpperLeanFwd, angle: spineFwd * 0.28 },
      { cal: j.spineUpperLeanSide, angle: spineSide * 0.32 },
      { cal: j.spineUpperTwist, angle: spineTwist * 0.32 }
    );
  } else {
    applyJointRotation(
      j.spine,
      j.spineRest,
      { cal: j.spineLeanFwd, angle: spineFwd },
      { cal: j.spineLeanSide, angle: spineSide },
      { cal: j.spineTwist, angle: spineTwist }
    );
  }

  // Clavicles follow arm protraction/retraction subtly
  const clavFwdL = sinP * 0.18 * crawlAct;
  const clavFwdR = -sinP * 0.18 * crawlAct;
  if (j.leftClavicle && j.leftClavicleRest) {
    applyJointRotation(
      j.leftClavicle,
      j.leftClavicleRest,
      { cal: j.leftClavicleDrop, angle: 0.06 * pb },
      { cal: j.leftClavicleFwd, angle: clavFwdL }
    );
  }
  if (j.rightClavicle && j.rightClavicleRest) {
    applyJointRotation(
      j.rightClavicle,
      j.rightClavicleRest,
      { cal: j.rightClavicleDrop, angle: 0.06 * pb },
      { cal: j.rightClavicleFwd, angle: clavFwdR }
    );
  }

  // 4. Upright legs vs AAA Alternating Leopard-Crawl Legs (contralateral hip flexion, abduction, knee bend, ankle push)
  const airThigh = playerState.isAirborne ? 0.32 : 0;
  const airKnee = playerState.isAirborne ? 0.60 : 0;
  const upSwing = Math.sin(phase) * 0.54 * upMove;
  const upKneeL = Math.max(0, -cosP) * 0.78 * upMove;
  const upKneeR = Math.max(0, cosP) * 0.78 * upMove;
  const upThighL = (upSwing * (1 - sb) + 1.18 * cb * (1 - sb) + 1.15 * sb + airThigh) * uprightWeight;
  const upThighR = (-upSwing * (1 - sb) + 1.18 * cb * (1 - sb) + 0.32 * sb + airThigh * 0.7) * uprightWeight;
  const upBendL = (upKneeL * (1 - sb) + 2.08 * cb * (1 - sb) + 0.30 * sb + airKnee) * uprightWeight;
  const upBendR = (upKneeR * (1 - sb) + 2.08 * cb * (1 - sb) + 1.62 * sb + airKnee * 1.1) * uprightWeight;

  // Contralateral leg phases: Left leg drives opposite Left arm (phase + PI), Right leg matches (phase)
  const computeCrawlLeg = (legPhase: number, isLeftLeg: boolean) => {
    const s = Math.sin(legPhase);
    const c = Math.cos(legPhase);
    // Smooth recovery cocking curve (0..1 when drawing knee forward & outward) vs drive push (1..0)
    const rawCock = Math.max(0, Math.min(1, 0.5 + 0.5 * Math.sin(legPhase - 0.32)));
    const cock = rawCock * rawCock * (3 - 2 * rawCock);
    const recovery = Math.max(0, c);
    const push = Math.max(0, -c);
    const strafeMag = Math.abs(playerState.crawlDirStrafe);
    const outerSideBias = isLeftLeg
      ? Math.max(0, -playerState.crawlDirStrafe)
      : Math.max(0, playerState.crawlDirStrafe);

    const idleOut = isLeftLeg ? 0.19 : 0.21;
    const idleFwd = isLeftLeg ? 0.05 : 0.08;
    const idleKnee = isLeftLeg ? 0.16 : 0.22;
    const idleFoot = isLeftLeg ? 0.34 : 0.38;

    const crawlFwd = 0.03 + 0.76 * cock + 0.10 * recovery;
    const crawlOut = 0.20 + 0.36 * cock + 0.14 * outerSideBias + 0.08 * strafeMag;
    const crawlTwist = 0.22 + 0.34 * cock;
    const crawlKnee = 0.14 + 1.14 * cock + 0.12 * Math.max(0, s);
    // Dorsiflex during forward knee recovery so toe skims cleanly; plantarflex hard during push-off!
    const crawlFoot = -0.14 * recovery + 0.44 * push + 0.14 * (1 - cock);
    const crawlToe = Math.max(0, 0.34 * push + 0.10 * (1 - cock));

    return {
      fwd: idleFwd + (crawlFwd - idleFwd) * crawlAct,
      out: idleOut + (crawlOut - idleOut) * crawlAct,
      twist: 0.20 + (crawlTwist - 0.20) * crawlAct,
      knee: idleKnee + (crawlKnee - idleKnee) * crawlAct,
      foot: idleFoot + (crawlFoot - idleFoot) * crawlAct,
      toe: 0.16 + (crawlToe - 0.16) * crawlAct,
    };
  };

  const legL = computeCrawlLeg(phase + Math.PI, true);
  const legR = computeCrawlLeg(phase, false);

  applyJointRotation(
    j.leftUpLeg,
    j.leftUpLegRest,
    { cal: j.leftUpLegFwd, angle: Math.max(-0.40, Math.min(2.02, upThighL + legL.fwd * pb)) },
    { cal: j.leftUpLegOut, angle: Math.max(-0.20, Math.min(0.76, 0.08 * uprightWeight + legL.out * pb)) },
    { cal: j.leftUpLegTwist, angle: Math.max(-0.68, Math.min(0.74, legL.twist * pb)) }
  );
  applyJointRotation(
    j.rightUpLeg,
    j.rightUpLegRest,
    { cal: j.rightUpLegFwd, angle: Math.max(-0.40, Math.min(2.02, upThighR + legR.fwd * pb)) },
    { cal: j.rightUpLegOut, angle: Math.max(-0.20, Math.min(0.76, 0.08 * uprightWeight + legR.out * pb)) },
    { cal: j.rightUpLegTwist, angle: Math.max(-0.68, Math.min(0.74, legR.twist * pb)) }
  );

  applyJointRotation(j.leftLeg, j.leftLegRest, {
    cal: j.leftLegBend,
    angle: Math.max(0.04, Math.min(2.30, upBendL + legL.knee * pb)),
  });
  applyJointRotation(j.rightLeg, j.rightLegRest, {
    cal: j.rightLegBend,
    angle: Math.max(0.04, Math.min(2.30, upBendR + legR.knee * pb)),
  });

  if (j.leftFoot && j.leftFootRest) {
    applyJointRotation(j.leftFoot, j.leftFootRest, {
      cal: j.leftFootDrop,
      angle: Math.max(-0.26, Math.min(0.75, legL.foot * pb)),
    });
  }
  if (j.rightFoot && j.rightFootRest) {
    applyJointRotation(j.rightFoot, j.rightFootRest, {
      cal: j.rightFootDrop,
      angle: Math.max(-0.26, Math.min(0.75, legR.foot * pb)),
    });
  }
  if (j.leftToe && j.leftToeRest) {
    applyJointRotation(j.leftToe, j.leftToeRest, {
      cal: j.leftToeCurl,
      angle: Math.max(0, Math.min(0.65, legL.toe * pb)),
    });
  }
  if (j.rightToe && j.rightToeRest) {
    applyJointRotation(j.rightToe, j.rightToeRest, {
      cal: j.rightToeCurl,
      angle: Math.max(0, Math.min(0.65, legR.toe * pb)),
    });
  }

  // 5. Anchor chest (prone) or hips (upright) precisely to player camera rig + resolve ground slope & walls
  const sinCamY = Math.sin(playerState.yaw);
  const cosCamY = Math.cos(playerState.yaw);
  const rightCamX = cosCamY;
  const rightCamZ = -sinCamY;

  inst.root.position.set(playerState.x, playerState.y, playerState.z);
  if (!inst.root.rotationQuaternion) inst.root.rotationQuaternion = new Quaternion();
  Quaternion.FromEulerAnglesToRef(0, hipYaw, 0, inst.root.rotationQuaternion);
  inst.root.computeWorldMatrix(true);

  const chestAnchor = j.spineUpper ?? j.spine ?? j.hips;
  if (chestAnchor) {
    chestAnchor.computeWorldMatrix(true);
    const cp = chestAnchor.absolutePosition;
    const targetChestOffsetBack = 0.08 * pb + (0.18 + 0.06 * cb) * uprightWeight;
    const targetLatShift = playerState.leanValue * (0.14 * pb + 0.16 * uprightWeight);
    const targetX = playerState.x - sinCamY * targetChestOffsetBack + rightCamX * targetLatShift;
    const targetZ = playerState.z - cosCamY * targetChestOffsetBack + rightCamZ * targetLatShift;
    inst.root.position.x += targetX - cp.x;
    inst.root.position.z += targetZ - cp.z;
    inst.root.computeWorldMatrix(true);
  }

  // If rear prone body overlaps a trench wall behind player, nudge forward cleanly so boots don't pierce concrete/wood
  if (pb > 0.18) {
    const checkBones = [j.hips, j.leftFoot, j.rightFoot];
    for (let bi = 0; bi < checkBones.length; bi++) {
      const b = checkBones[bi];
      if (!b) continue;
      b.computeWorldMatrix(true);
      const wp = b.absolutePosition;
      const pad = 0.12;
      world.queryCollidersInAABB(wp.x - pad, wp.x + pad, wp.z - pad, wp.z + pad, _pBodyWallQuery);
      for (let ci = 0; ci < _pBodyWallQuery.length; ci++) {
        const box = _pBodyWallQuery[ci];
        if (wp.y + 0.04 >= box.maxY || wp.y + 0.24 <= box.minY) continue;
        if (wp.x + pad > box.minX && wp.x - pad < box.maxX && wp.z + pad > box.minZ && wp.z - pad < box.maxZ) {
          const pushL = wp.x + pad - box.minX;
          const pushR = box.maxX - (wp.x - pad);
          const pushB = wp.z + pad - box.minZ;
          const pushF = box.maxZ - (wp.z - pad);
          const m = Math.min(pushL, pushR, pushB, pushF);
          let dx = 0;
          let dz = 0;
          if (m === pushL) dx = -Math.min(0.18, pushL + 0.005);
          else if (m === pushR) dx = Math.min(0.18, pushR + 0.005);
          else if (m === pushB) dz = -Math.min(0.18, pushB + 0.005);
          else dz = Math.min(0.18, pushF + 0.005);
          inst.root.position.x += dx;
          inst.root.position.z += dz;
          inst.root.computeWorldMatrix(true);
        }
      }
    }

    // Terrain slope conformity across pelvis -> chest
    const hp = j.hips.absolutePosition;
    const endPos = (j.spineUpper ?? j.spine ?? j.hips).absolutePosition;
    const span = Math.hypot(endPos.x - hp.x, endPos.z - hp.z);
    if (span > 0.18) {
      _pBodyFwd.set((endPos.x - hp.x) / span, 0, (endPos.z - hp.z) / span);
    } else {
      _pBodyFwd.set(Math.sin(hipYaw), 0, Math.cos(hipYaw));
    }
    _pBodyRight.set(_pBodyFwd.z, 0, -_pBodyFwd.x);
    const probeF = 0.44;
    const probeS = 0.28;
    const gCenter = getNpcFloorY(world, hp.x, hp.z, playerState.y + 0.08, 0.14);
    const gF = getNpcFloorY(world, hp.x + _pBodyFwd.x * probeF, hp.z + _pBodyFwd.z * probeF, playerState.y + 0.08, 0.12);
    const gB = getNpcFloorY(world, hp.x - _pBodyFwd.x * probeF, hp.z - _pBodyFwd.z * probeF, playerState.y + 0.08, 0.12);
    const gR = getNpcFloorY(world, hp.x + _pBodyRight.x * probeS, hp.z + _pBodyRight.z * probeS, playerState.y + 0.08, 0.12);
    const gL = getNpcFloorY(world, hp.x - _pBodyRight.x * probeS, hp.z - _pBodyRight.z * probeS, playerState.y + 0.08, 0.12);

    const hF = Math.max(gCenter - 0.65, Math.min(gCenter + 0.65, gF));
    const hB = Math.max(gCenter - 0.65, Math.min(gCenter + 0.65, gB));
    const hR = Math.max(gCenter - 0.45, Math.min(gCenter + 0.45, gR));
    const hL = Math.max(gCenter - 0.45, Math.min(gCenter + 0.45, gL));

    _pBodySlopeVecA.set(_pBodyFwd.x * (probeF * 2), hF - hB, _pBodyFwd.z * (probeF * 2));
    _pBodySlopeVecB.set(_pBodyRight.x * (probeS * 2), hR - hL, _pBodyRight.z * (probeS * 2));
    Vector3.CrossToRef(_pBodySlopeVecB, _pBodySlopeVecA, _pBodySlopeNormal);
    if (_pBodySlopeNormal.y < 0) _pBodySlopeNormal.scaleInPlace(-1);
    if (_pBodySlopeNormal.lengthSquared() > 1e-5) {
      _pBodySlopeNormal.normalize();
      if (_pBodySlopeNormal.y < 0.62) {
        const horiz = Math.hypot(_pBodySlopeNormal.x, _pBodySlopeNormal.z);
        const tH = Math.sqrt(1 - 0.62 * 0.62);
        if (horiz > 1e-5) {
          _pBodySlopeNormal.x = (_pBodySlopeNormal.x / horiz) * tH;
          _pBodySlopeNormal.z = (_pBodySlopeNormal.z / horiz) * tH;
        }
        _pBodySlopeNormal.y = 0.62;
      }
      Quaternion.FromUnitVectorsToRef(_UNIT_UP, _pBodySlopeNormal, _pBodySlopeQ);
      Quaternion.SlerpToRef(Quaternion.Identity(), _pBodySlopeQ, pb, _pBodySlopeQ);
      Quaternion.FromEulerAnglesToRef(0, hipYaw, 0, _pBodyYawQ);
      _pBodySlopeQ.multiplyToRef(_pBodyYawQ, inst.root.rotationQuaternion);
      inst.root.computeWorldMatrix(true);
    }

    // Clamp whole body vertical contact strictly to ground (no hovering & no sinking under mud/duckboards)
    let maxDeficit = -Infinity;
    let sampled = 0;
    const sampleFloor = (node: TransformNode | undefined, clearance: number) => {
      if (!node) return;
      node.computeWorldMatrix(true);
      const wp = node.absolutePosition;
      const gy = getNpcFloorY(world, wp.x, wp.z, playerState.y + 0.08, 0.10);
      if (Math.abs(gy - gCenter) > 0.45) return;
      const def = gy + clearance - wp.y;
      if (def > maxDeficit) maxDeficit = def;
      sampled++;
    };
    sampleFloor(j.hips, 0.084);
    sampleFloor(j.spine, 0.088);
    sampleFloor(j.leftLeg, 0.068);
    sampleFloor(j.rightLeg, 0.068);
    sampleFloor(j.leftFoot, 0.054);
    sampleFloor(j.rightFoot, 0.054);

    if (sampled > 0 && Number.isFinite(maxDeficit)) {
      if (maxDeficit > 0.002) {
        inst.pivot.position.y += Math.min(0.40, maxDeficit) * pb;
        inst.root.computeWorldMatrix(true);
      } else if (maxDeficit < -0.004) {
        inst.pivot.position.y += Math.max(-0.45, maxDeficit) * pb;
        inst.root.computeWorldMatrix(true);
      }
    }

    // Per-leg IK chain terrain & wall clamping so knees and boots hug mud & slopes without clipping
    const clampPlayerLegChain = (
      upLeg: TransformNode | undefined,
      leg: TransformNode | undefined,
      foot: TransformNode | undefined
    ) => {
      if (!upLeg || !leg || !foot) return;
      upLeg.computeWorldMatrix(true);
      leg.computeWorldMatrix(true);
      const upPos = upLeg.absolutePosition;
      const kneePos = leg.absolutePosition;
      const gKnee = getNpcFloorY(world, kneePos.x, kneePos.z, playerState.y + 0.08, 0.09);
      if (gKnee - playerState.y <= 0.35) {
        const minKneeY = gKnee + 0.068;
        if (kneePos.y < minKneeY) {
          const dx = kneePos.x - upPos.x;
          const dz = kneePos.z - upPos.z;
          const dy = kneePos.y - upPos.y;
          const len = Math.hypot(dx, dy, dz);
          if (len > 0.08) {
            const desiredDy = Math.min(len * 0.90, minKneeY - upPos.y);
            const horizSq = Math.max(0.0004, len * len - desiredDy * desiredDy);
            const curHoriz = Math.hypot(dx, dz);
            const hScale = curHoriz > 1e-4 ? Math.sqrt(horizSq) / curHoriz : 0;
            _pBodyLegLift.set(dx * hScale, desiredDy, dz * hScale);
            orientBoneToWorldDir(upLeg, leg, _pBodyLegLift);
          }
        }
      }
      leg.computeWorldMatrix(true);
      foot.computeWorldMatrix(true);
      const curKneePos = leg.absolutePosition;
      const footPos = foot.absolutePosition;
      const gFoot = getNpcFloorY(world, footPos.x, footPos.z, playerState.y + 0.08, 0.08);
      if (gFoot - playerState.y <= 0.35) {
        const minFootY = gFoot + 0.055;
        if (footPos.y < minFootY) {
          const dx = footPos.x - curKneePos.x;
          const dz = footPos.z - curKneePos.z;
          const dy = footPos.y - curKneePos.y;
          const len = Math.hypot(dx, dy, dz);
          if (len > 0.08) {
            const desiredDy = Math.min(len * 0.90, minFootY - curKneePos.y);
            const horizSq = Math.max(0.0004, len * len - desiredDy * desiredDy);
            const curHoriz = Math.hypot(dx, dz);
            const hScale = curHoriz > 1e-4 ? Math.sqrt(horizSq) / curHoriz : 0;
            _pBodyLegLift.set(dx * hScale, desiredDy, dz * hScale);
            orientBoneToWorldDir(leg, foot, _pBodyLegLift);
          }
        }
      }
    };

    clampPlayerLegChain(j.leftUpLeg, j.leftLeg, j.leftFoot);
    clampPlayerLegChain(j.rightUpLeg, j.rightLeg, j.rightFoot);

    // Keep left & right knees/boots separated cleanly
    if (j.leftUpLeg && j.rightUpLeg && j.leftLeg && j.rightLeg && j.leftFoot && j.rightFoot) {
      j.leftLeg.computeWorldMatrix(true);
      j.rightLeg.computeWorldMatrix(true);
      const lK = j.leftLeg.absolutePosition;
      const rK = j.rightLeg.absolutePosition;
      const kDx = lK.x - rK.x;
      const kDy = lK.y - rK.y;
      const kDz = lK.z - rK.z;
      const kDist = Math.hypot(kDx, kDy, kDz);
      if (kDist < 0.16 && kDist > 1e-4) {
        const push = (0.16 - kDist) * 0.5;
        const nx = kDx / kDist;
        const nz = kDz / kDist;
        _pBodySepDir.set(lK.x + nx * push, lK.y, lK.z + nz * push).subtractInPlace(j.leftUpLeg.absolutePosition);
        orientBoneToWorldDir(j.leftUpLeg, j.leftLeg, _pBodySepDir);
        _pBodySepDir.set(rK.x - nx * push, rK.y, rK.z - nz * push).subtractInPlace(j.rightUpLeg.absolutePosition);
        orientBoneToWorldDir(j.rightUpLeg, j.rightLeg, _pBodySepDir);
      }

      j.leftFoot.computeWorldMatrix(true);
      j.rightFoot.computeWorldMatrix(true);
      const lF = j.leftFoot.absolutePosition;
      const rF = j.rightFoot.absolutePosition;
      const fDx = lF.x - rF.x;
      const fDy = lF.y - rF.y;
      const fDz = lF.z - rF.z;
      const fDist = Math.hypot(fDx, fDy, fDz);
      if (fDist < 0.14 && fDist > 1e-4) {
        const push = (0.14 - fDist) * 0.5;
        const nx = fDx / fDist;
        const nz = fDz / fDist;
        _pBodySepDir.set(lF.x + nx * push, lF.y, lF.z + nz * push).subtractInPlace(j.leftLeg.absolutePosition);
        orientBoneToWorldDir(j.leftLeg, j.leftFoot, _pBodySepDir);
        _pBodySepDir.set(rF.x - nx * push, rF.y, rF.z - nz * push).subtractInPlace(j.rightLeg.absolutePosition);
        orientBoneToWorldDir(j.rightLeg, j.rightFoot, _pBodySepDir);
      }
    }
  }
}

function rayIntersectSegmentSphere(
  origin: Vector3,
  dir: Vector3,
  center: Vector3,
  radius: number,
  maxDist: number
): number | null {
  const oc = origin.subtract(center);
  const b = Vector3.Dot(oc, dir);
  const c = Vector3.Dot(oc, oc) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t > 0.08 && t < maxDist) return t;
  return null;
}

export function createSoldierSystem(
  scene: Scene,
  world: TrenchWorld,
  audio: ProceduralAudio,
  initialWeapon: WeaponId,
  onLoadStateChange?: (state: 'loading' | 'ready' | 'error') => void,
  callbacks?: CombatCallbacks
): SoldierSystemHandle {
  let enemyContainer: AssetContainer | null = null;
  let tabletContainer: AssetContainer | null = null;
  const weaponContainers = new Map<WeaponId, AssetContainer>();
  let loadState: 'loading' | 'ready' | 'error' = 'loading';
  let selectedWeapon: WeaponId = initialWeapon;
  let nightModeActive = false;
  let tacticalDevice: TacticalDeviceMode = 'flashlight';
  let deviceSwapMidClickTimer = -1;
  let playerGunshotRevealTimer = 0;
  let playerBleedDripTimer = 0;
  let playerDeathBloodSpawned = false;
  let menuOpenState = false;
  let tabletRaiseBlend = 0;
  let weaponHideBlend = 0;
  let latestTabletProjection: TabletScreenProjection | null = null;
  const _magProjTopW = new Vector3();
  const _magProjCamUp = new Vector3();
  const _magProjViewProj = new Matrix();
  const _magProjNdc = new Vector3();
  const cachedMagInspectPoint = { x: 0.5, y: 0.5 };
  let laserGlareU = 0.5;
  let laserGlareV = 0.5;
  let laserGlareIntensity = 0;
  let disposed = false;
  let ragdollPhysics: RagdollPhysicsManager | null = null;
  const _ragPelvisTmp = new Vector3();
  const _ragImpulseTmp = new Vector3();
  const _ragLocomotionTmp = new Vector3();

  let weaponMount: TransformNode | null = null;
  let playerWeapon: FirstPersonWeaponRig | null = null;
  let playerTablet: FirstPersonTabletRig | null = null;
  let playerBodyInst: SoldierInstance | null = null;
  let playerBodyHipYaw = 0;
  let playerBodyTunnelDark = false;
  let playerBodyDarkMats: Array<{ mat: PBRMaterial; origEnv: number }> = [];
  let playerBodySwatMats: PBRMaterial[] = [];
  let playerBodySwatTextures: DynamicTexture[] = [];
  let playerBodySwatGen = 0;
  let npcSoldiers: NpcSoldier[] = [];

  let sprintBlend = 0;
  let crouchBlendVm = 0;
  let proneBlendVm = 0;
  let crawlBlendVm = 0;
  let slideBlendVm = 0;
  let aimBlend = 0;
  let aimBlendVel = 0;
  let walkBobBlend = 0;
  let swayYaw = 0;
  let swayYawVel = 0;
  let swayPitch = 0;
  let swayPitchVel = 0;
  let swayX = 0;
  let swayXVel = 0;
  let swayY = 0;
  let swayYVel = 0;
  let swayRoll = 0;
  let swayRollVel = 0;
  let strafeBank = 0;
  let strafeBankVel = 0;
  let strafeShiftX = 0;
  let strafeShiftXVel = 0;
  let airborneLift = 0;
  let vmAirY = 0;
  let vmAirYVel = 0;
  let vmAirPitch = 0;
  let vmAirPitchVel = 0;
  let vmMomZ = 0;
  let vmMomZVel = 0;
  let vmMomPitch = 0;
  let vmMomPitchVel = 0;
  let vmMomRoll = 0;
  let vmMomRollVel = 0;
  let prevFreeAimYaw = 0;
  let freeYawRoll = 0;
  let freeYawRollVel = 0;
  let vmRecoilX = 0;
  let vmRecoilXVel = 0;
  let vmRecoilY = 0;
  let vmRecoilYVel = 0;
  let vmRecoilZ = 0;
  let vmRecoilZVel = 0;
  let vmRecoilPitch = 0;
  let vmRecoilPitchVel = 0;
  let vmRecoilYaw = 0;
  let vmRecoilYawVel = 0;
  let vmRecoilRoll = 0;
  let vmRecoilRollVel = 0;
  let vmClimbPitch = 0;
  let vmClimbYaw = 0;
  let vmClimbDelay = 0;
  let recoilRollSign = 1;
  let recoilHeat = 0;
  let reloadTimer = -1;
  let reloadPoseLock = 0;
  let reloadDuration = 3.92;
  let akReloadUsesSample = false;
  let sniperReloadUsesSample = false;
  let reloadCatchFired = false;
  let reloadMagOutFired = false;
  let reloadMagDropped = false;
  let reloadFumble1Fired = false;
  let reloadFumble2Fired = false;
  let reloadFumble3Fired = false;
  let reloadMagHookFired = false;
  let reloadMagInFired = false;
  let reloadMagTapFired = false;
  let reloadBoltPullFired = false;
  let reloadChamberEjected = false;
  let reloadBoltFired = false;
  let reloadRefilled = false;
  let reloadIsMagCheck = false;
  let pendingChamberEject: { kind: 'live' | 'spent'; weaponId: WeaponId } | null = null;
  let magCheckHeld = false;
  let magCheckActive = false;
  let magCheckT = 0;
  let magCheckAbortReverse = false;
  let magCheckCatchFired = false;
  let magCheckOutFired = false;
  let slidePullActive = false;
  let slidePullMode: 'pointer' | 'key' | null = null;
  let slidePullTarget = 0;
  let slidePullCurrent = 0;
  let slideGrabBlend = 0;
  let slideGrabReleasing = false;
  let slidePullDirX = -0.82;
  let slidePullDirY = 0.56;
  let slidePullOpenedSound = false;
  let slidePullHadOpened = false;
  let slidePullEjectedThisPull = false;
  let slidePullCanFeedOnClose = false;
  let weaponInspectActive = false;
  let weaponInspectBlend = 0;
  let lastActiveCamera: Camera | null = null;
  let lastActiveLensDistortion = 0.34;
  let reloadBumpX = 0;
  let reloadBumpXVel = 0;
  let reloadBumpY = 0;
  let reloadBumpYVel = 0;
  let reloadBumpZ = 0;
  let reloadBumpZVel = 0;
  let reloadBumpPitch = 0;
  let reloadBumpPitchVel = 0;
  let reloadBumpYaw = 0;
  let reloadBumpYawVel = 0;
  let reloadBumpRoll = 0;
  let reloadBumpRollVel = 0;

  const getWeaponMaxMag = (w: WeaponId): number =>
    w === 'ak' ? 30 : w === 'sniper' ? 5 : w === 'shotgun' ? 7 : 17;
  const magAmmoByWeapon: Record<WeaponId, number> = { ak: 29, glock: 16, sniper: 4, shotgun: 6 };
  const chamberByWeapon: Record<WeaponId, boolean> = { ak: true, glock: true, sniper: true, shotgun: true };
  let sniperSpentCaseInChamber = false;
  let shotgunSpentHullInChamber = false;
  const getTotalAmmo = (w: WeaponId): number => magAmmoByWeapon[w] + (chamberByWeapon[w] ? 1 : 0);
  let playerFireCooldown = 0;
  let shotgunPumpTimer = -1;
  let shotgunPumpBackSoundPlayed = false;
  let shotgunPumpHullEjected = false;
  let shotgunPumpFwdSoundPlayed = false;
  let shotgunReloadShellsToAdd = 0;
  let shotgunReloadShellsAdded = 0;
  let shotgunReloadNeedsPump = false;
  let shotgunReloadPumpBackPlayed = false;
  let shotgunReloadPumpFwdPlayed = false;
  let latestPlayerSuppression = 0;
  let shotgunShellPhaseEnd = 0;
  let shotgunReloadSchedule: Array<{
    startSec: number;
    endSec: number;
    hasFumble: boolean;
    pickSoundPlayed: boolean;
    fumbleSoundPlayed: boolean;
    fumbleSideSign: number;
  }> = [];
  let sniperBoltTimer = -1;
  let sniperBoltSliceUsesSample = false;
  let sniperBoltPullPlayed = false;
  let sniperBoltShellEjected = false;
  let sniperBoltRackPlayed = false;
  let sniperScopeBlend = 0;
  const latestSniperScopeState: SniperScopeState = {
    active: false,
    blend: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    dotOffsetX: 0,
    dotOffsetY: 0,
    cantDeg: 0,
  };
  const cachedLaserGlareState: LaserGlareState = { u: 0.5, v: 0.5, intensity: 0 };
  const cachedBlurBoxes: FaceBlurBox[] = [];
  const cachedAgonyVoices: NpcAgonyBreathVoiceInput[] = [];
  let prevWantsFire = false;
  let continuousMagShots = 0;
  let lastPlayerShotElapsed = -999;
  let cameraAdjustTimer = -1;
  let cameraAdjustNudgeFired = false;
  let cameraAdjustSecondNudgeFired = false;
  const CAMERA_ADJUST_DURATION = 1.08;
  let performanceMode = false;
  let currentGraphicsQuality: GraphicsQuality = 'medium';
  const npcMeshLookup = new WeakMap<AbstractMesh, NpcSoldier>();

  const muzzleLight = new PointLight('muzzleFlashLight', new Vector3(0, -100, 0), scene);
  muzzleLight.diffuse = new Color3(1.0, 0.72, 0.34);
  muzzleLight.range = 14;
  muzzleLight.intensity = 0;
  let muzzleLightTimer = 0;

  // High-Power Red Tactical Laser Beam + Long-Range Dot + Specular Reflection Bounce
  const laserBeamMat = new StandardMaterial('tacLaserBeamMat', scene);
  laserBeamMat.emissiveColor = new Color3(1.0, 0.15, 0.11);
  laserBeamMat.alpha = 0.42;
  laserBeamMat.alphaMode = Engine.ALPHA_ADD;
  laserBeamMat.disableLighting = true;
  laserBeamMat.fogEnabled = false;

  const laserBeamMesh = MeshBuilder.CreateCylinder(
    'tacLaserBeam',
    { height: 1, diameter: 0.0040, tessellation: 6 },
    scene
  );
  laserBeamMesh.material = laserBeamMat;
  laserBeamMesh.isPickable = false;
  laserBeamMesh.isVisible = false;
  laserBeamMesh.alwaysSelectAsActiveMesh = true;
  laserBeamMesh.rotationQuaternion = new Quaternion();

  const laserReflectBeamMat = new StandardMaterial('tacLaserReflectBeamMat', scene);
  laserReflectBeamMat.emissiveColor = new Color3(1.0, 0.08, 0.08);
  laserReflectBeamMat.alpha = 0.14;
  laserReflectBeamMat.alphaMode = Engine.ALPHA_ADD;
  laserReflectBeamMat.disableLighting = true;
  laserReflectBeamMat.fogEnabled = false;

  const laserReflectBeamMesh = MeshBuilder.CreateCylinder(
    'tacLaserReflectBeam',
    { height: 1, diameter: 0.0024, tessellation: 6 },
    scene
  );
  laserReflectBeamMesh.material = laserReflectBeamMat;
  laserReflectBeamMesh.isPickable = false;
  laserReflectBeamMesh.isVisible = false;
  laserReflectBeamMesh.alwaysSelectAsActiveMesh = true;
  laserReflectBeamMesh.rotationQuaternion = new Quaternion();

  const laserDotMat = new StandardMaterial('tacLaserDotMat', scene);
  laserDotMat.emissiveColor = new Color3(1.0, 0.42, 0.34);
  laserDotMat.disableLighting = true;
  laserDotMat.fogEnabled = false;

  const laserDotMesh = MeshBuilder.CreateSphere(
    'tacLaserDot',
    { diameter: 0.025, segments: 6 },
    scene
  );
  laserDotMesh.material = laserDotMat;
  laserDotMesh.isPickable = false;
  laserDotMesh.isVisible = false;
  laserDotMesh.alwaysSelectAsActiveMesh = true;

  const laserReflectDotMat = new StandardMaterial('tacLaserReflectDotMat', scene);
  laserReflectDotMat.emissiveColor = new Color3(0.96, 0.16, 0.14);
  laserReflectDotMat.disableLighting = true;
  laserReflectDotMat.fogEnabled = false;

  const laserReflectDotMesh = MeshBuilder.CreateSphere(
    'tacLaserReflectDot',
    { diameter: 0.013, segments: 6 },
    scene
  );
  laserReflectDotMesh.material = laserReflectDotMat;
  laserReflectDotMesh.isPickable = false;
  laserReflectDotMesh.isVisible = false;
  laserReflectDotMesh.alwaysSelectAsActiveMesh = true;

  const laserHaloTex = new DynamicTexture('tacLaserHaloTex', { width: 64, height: 64 }, scene, true);
  laserHaloTex.hasAlpha = true;
  const lhCtx = laserHaloTex.getContext() as unknown as CanvasRenderingContext2D;
  const lhGrad = lhCtx.createRadialGradient(32, 32, 1, 32, 32, 30);
  lhGrad.addColorStop(0.0, 'rgba(255, 210, 195, 1.0)');
  lhGrad.addColorStop(0.24, 'rgba(255, 48, 38, 0.86)');
  lhGrad.addColorStop(0.55, 'rgba(255, 12, 12, 0.36)');
  lhGrad.addColorStop(1.0, 'rgba(255, 0, 0, 0.0)');
  lhCtx.clearRect(0, 0, 64, 64);
  lhCtx.fillStyle = lhGrad;
  lhCtx.fillRect(0, 0, 64, 64);
  laserHaloTex.update();

  const laserHaloMat = new StandardMaterial('tacLaserHaloMat', scene);
  laserHaloMat.diffuseTexture = laserHaloTex;
  laserHaloMat.opacityTexture = laserHaloTex;
  laserHaloMat.emissiveColor = new Color3(1.0, 0.16, 0.14);
  laserHaloMat.alphaMode = Engine.ALPHA_ADD;
  laserHaloMat.alpha = 0.78;
  laserHaloMat.disableLighting = true;
  laserHaloMat.fogEnabled = false;

  const laserHaloMesh = MeshBuilder.CreatePlane('tacLaserHalo', { size: 0.135 }, scene);
  laserHaloMesh.material = laserHaloMat;
  laserHaloMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  laserHaloMesh.isPickable = false;
  laserHaloMesh.isVisible = false;
  laserHaloMesh.alwaysSelectAsActiveMesh = true;

  const laserReflectHaloMat = new StandardMaterial('tacLaserReflectHaloMat', scene);
  laserReflectHaloMat.diffuseTexture = laserHaloTex;
  laserReflectHaloMat.opacityTexture = laserHaloTex;
  laserReflectHaloMat.emissiveColor = new Color3(0.95, 0.10, 0.10);
  laserReflectHaloMat.alphaMode = Engine.ALPHA_ADD;
  laserReflectHaloMat.alpha = 0.28;
  laserReflectHaloMat.disableLighting = true;
  laserReflectHaloMat.fogEnabled = false;

  const laserReflectHaloMesh = MeshBuilder.CreatePlane('tacLaserReflectHalo', { size: 0.055 }, scene);
  laserReflectHaloMesh.material = laserReflectHaloMat;
  laserReflectHaloMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  laserReflectHaloMesh.isPickable = false;
  laserReflectHaloMesh.isVisible = false;
  laserReflectHaloMesh.alwaysSelectAsActiveMesh = true;

  const laserDotLight = new PointLight('tacLaserDotLight', new Vector3(0, -100, 0), scene);
  laserDotLight.diffuse = new Color3(1.0, 0.09, 0.08);
  laserDotLight.specular = new Color3(1.0, 0.14, 0.12);
  laserDotLight.range = 2.6;
  laserDotLight.intensity = 0;

  const tracerMat = new StandardMaterial('tracerMat', scene);
  tracerMat.emissiveColor = new Color3(1.0, 0.90, 0.48);
  tracerMat.disableLighting = true;

  const tracerTrailMat = new StandardMaterial('tracerTrailMat', scene);
  tracerTrailMat.emissiveColor = new Color3(0.96, 0.88, 0.70);
  tracerTrailMat.alpha = 0.34;
  tracerTrailMat.disableLighting = true;

  const bloodMat = new StandardMaterial('bloodImpactMat', scene);
  bloodMat.emissiveColor = new Color3(0.32, 0.015, 0.015);
  bloodMat.diffuseColor = new Color3(0.28, 0.01, 0.01);

  const bloodPoolTex = new DynamicTexture('bloodPoolOrganicTex', { width: 128, height: 128 }, scene, true);
  bloodPoolTex.hasAlpha = true;
  const bCtx = bloodPoolTex.getContext() as unknown as CanvasRenderingContext2D;
  const bImg = bCtx.createImageData(128, 128);
  const bData = bImg.data;
  for (let y = 0; y < 128; y++) {
    const ny = (y - 64) / 56;
    for (let x = 0; x < 128; x++) {
      const nx = (x - 64) / 56;
      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);
      // Organic multi-lobed dark puddle silhouette soaking into mud ruts
      const lobe =
        0.78 +
        0.14 * Math.sin(ang * 3 + 0.7) +
        0.09 * Math.cos(ang * 5 - 1.1) +
        0.05 * Math.sin(ang * 9 + r * 4.0);
      const edge = Math.max(0, Math.min(1, (lobe - r) / 0.16));
      const alpha = Math.round(edge * edge * (3 - 2 * edge) * 244);
      const coreDark = Math.max(0, 1 - r / Math.max(0.2, lobe));
      const p = (y * 128 + x) * 4;
      bData[p] = Math.round(135 - coreDark * 58);
      bData[p + 1] = Math.round(7 - coreDark * 4);
      bData[p + 2] = Math.round(7 - coreDark * 4);
      bData[p + 3] = alpha;
    }
  }
  bCtx.putImageData(bImg, 0, 0);
  bloodPoolTex.update(false);

  const bloodPoolMat = new PBRMaterial('bloodPoolMat', scene);
  bloodPoolMat.albedoTexture = bloodPoolTex;
  bloodPoolMat.albedoColor = new Color3(0.45, 0.025, 0.025);
  bloodPoolMat.useAlphaFromAlbedoTexture = true;
  bloodPoolMat.transparencyMode = PBRMaterial.MATERIAL_ALPHABLEND;
  bloodPoolMat.roughness = 0.09;
  bloodPoolMat.metallic = 0.04;
  bloodPoolMat.backFaceCulling = false;
  bloodPoolMat.maxSimultaneousLights = 6;

  const woundHoleMat = new PBRMaterial('woundHoleMat', scene);
  woundHoleMat.albedoColor = new Color3(0.09, 0.004, 0.004);
  woundHoleMat.emissiveColor = new Color3(0.025, 0.001, 0.001);
  woundHoleMat.roughness = 0.16;
  woundHoleMat.maxSimultaneousLights = 4;

  const goreChunkMat = new PBRMaterial('goreChunkMat', scene);
  goreChunkMat.albedoColor = new Color3(0.28, 0.018, 0.018);
  goreChunkMat.roughness = 0.22;
  goreChunkMat.metallic = 0.02;
  goreChunkMat.maxSimultaneousLights = 4;

  const goreBoneMat = new PBRMaterial('goreBoneMat', scene);
  goreBoneMat.albedoColor = new Color3(0.76, 0.71, 0.62);
  goreBoneMat.roughness = 0.50;
  goreBoneMat.metallic = 0.02;
  goreBoneMat.maxSimultaneousLights = 4;

  const goreBrainMat = new PBRMaterial('goreBrainMat', scene);
  goreBrainMat.albedoColor = new Color3(0.46, 0.12, 0.13);
  goreBrainMat.roughness = 0.18;
  goreBrainMat.metallic = 0.03;
  goreBrainMat.maxSimultaneousLights = 4;

  const goreSleeveMat = new PBRMaterial('goreSleeveMat', scene);
  goreSleeveMat.albedoColor = new Color3(0.15, 0.16, 0.13);
  goreSleeveMat.roughness = 0.88;
  goreSleeveMat.metallic = 0.04;
  goreSleeveMat.maxSimultaneousLights = 4;

  const goreGloveMat = new PBRMaterial('goreGloveMat', scene);
  goreGloveMat.albedoColor = new Color3(0.05, 0.05, 0.05);
  goreGloveMat.roughness = 0.68;
  goreGloveMat.maxSimultaneousLights = 4;

  const goreBootMat = new PBRMaterial('goreBootMat', scene);
  goreBootMat.albedoColor = new Color3(0.08, 0.06, 0.05);
  goreBootMat.roughness = 0.72;
  goreBootMat.maxSimultaneousLights = 4;

  const dustMat = new StandardMaterial('dustImpactMat', scene);
  dustMat.emissiveColor = new Color3(0.42, 0.36, 0.28);
  dustMat.diffuseColor = new Color3(0.35, 0.29, 0.22);

  const muzzleFlashMat = new StandardMaterial('muzzleFlashMat', scene);
  muzzleFlashMat.emissiveColor = new Color3(1.0, 0.82, 0.38);
  muzzleFlashMat.disableLighting = true;

  const brassMat = new PBRMaterial('shellBrassMat', scene);
  brassMat.albedoColor = new Color3(0.98, 0.80, 0.36);
  brassMat.metallic = 0.56;
  brassMat.roughness = 0.26;
  brassMat.emissiveColor = new Color3(0.032, 0.022, 0.006);
  brassMat.directIntensity = 1.35;
  brassMat.maxSimultaneousLights = 6;

  // Reusable master VFX meshes (instanced at runtime -> zero GPU buffer allocations during firefights)
  const tracerMaster = MeshBuilder.CreateBox('tracerMaster', { width: 0.022, height: 0.022, depth: 1.0 }, scene);
  tracerMaster.material = tracerMat;
  tracerMaster.isPickable = false;
  tracerMaster.isVisible = false;

  const tracerTrailMaster = MeshBuilder.CreateBox('tracerTrailMaster', { width: 0.011, height: 0.011, depth: 1.0 }, scene);
  tracerTrailMaster.material = tracerTrailMat;
  tracerTrailMaster.isPickable = false;
  tracerTrailMaster.isVisible = false;

  const bloodPuffMaster = MeshBuilder.CreateBox('bloodPuffMaster', { size: 0.048 }, scene);
  bloodPuffMaster.material = bloodMat;
  bloodPuffMaster.isPickable = false;
  bloodPuffMaster.isVisible = false;

  const dustPuffMaster = MeshBuilder.CreateBox('dustPuffMaster', { size: 0.062 }, scene);
  dustPuffMaster.material = dustMat;
  dustPuffMaster.isPickable = false;
  dustPuffMaster.isVisible = false;

  const bloodDropMaster = MeshBuilder.CreateBox('bloodDropMaster', { size: 0.032 }, scene);
  bloodDropMaster.material = bloodMat;
  bloodDropMaster.isPickable = false;
  bloodDropMaster.isVisible = false;

  const flashCoreMaster = MeshBuilder.CreateSphere('flashCoreMaster', { diameter: 0.12, segments: 4 }, scene);
  flashCoreMaster.material = muzzleFlashMat;
  flashCoreMaster.isPickable = false;
  flashCoreMaster.isVisible = false;

  const flashJetMaster = MeshBuilder.CreateBox('flashJetMaster', { width: 0.22, height: 0.022, depth: 0.022 }, scene);
  flashJetMaster.material = muzzleFlashMat;
  flashJetMaster.isPickable = false;
  flashJetMaster.isVisible = false;

  const paintCartridgePart = (
    part: Mesh,
    bodyColor: [number, number, number],
    topCapColor?: [number, number, number],
    bottomCapColor?: [number, number, number]
  ) => {
    const pos = part.getVerticesData(VertexBuffer.PositionKind);
    const norm = part.getVerticesData(VertexBuffer.NormalKind);
    if (!pos) return part;
    const vCount = Math.floor(pos.length / 3);
    const colors = new Float32Array(vCount * 4);
    for (let vi = 0; vi < vCount; vi++) {
      const ny = norm ? norm[vi * 3 + 1] : 0;
      let col = bodyColor;
      if (topCapColor && ny > 0.72) col = topCapColor;
      else if (bottomCapColor && ny < -0.72) col = bottomCapColor;
      colors[vi * 4] = col[0];
      colors[vi * 4 + 1] = col[1];
      colors[vi * 4 + 2] = col[2];
      colors[vi * 4 + 3] = 1.0;
    }
    part.setVerticesData(VertexBuffer.ColorKind, colors);
    part.computeWorldMatrix(true);
    return part;
  };

  const buildCasingMaster = (kind: 'ak' | 'glock' | 'shotgun'): Mesh => {
    const parts: Mesh[] = [];
    if (kind === 'shotgun') {
      // 12-gauge 2-3/4" spent shotgun shell (low-brass head + ribbed crimson-red hull)
      const rim = MeshBuilder.CreateCylinder('sgShRim', { diameter: 0.029, height: 0.004, tessellation: 12 }, scene);
      rim.position.y = -0.0315;
      parts.push(paintCartridgePart(rim, [0.95, 0.85, 0.52], undefined, [0.48, 0.36, 0.22]));

      const brassHead = MeshBuilder.CreateCylinder(
        'sgShHead',
        { diameter: 0.0265, height: 0.015, tessellation: 12 },
        scene
      );
      brassHead.position.y = -0.022;
      parts.push(paintCartridgePart(brassHead, [0.94, 0.78, 0.36]));

      const redHull = MeshBuilder.CreateCylinder(
        'sgShHull',
        { diameter: 0.0255, height: 0.048, tessellation: 12 },
        scene
      );
      redHull.position.y = 0.0095;
      parts.push(paintCartridgePart(redHull, [0.78, 0.08, 0.08], [0.14, 0.06, 0.06]));

      const mergedSg =
        Mesh.MergeMeshes(parts, true, true, undefined, false, false) ??
        MeshBuilder.CreateCylinder(
          'shotgunShellFallback',
          { diameter: 0.026, height: 0.068, tessellation: 12 },
          scene
        );
      mergedSg.name = 'shotgunShellCasingMaster';
      const sgMat = new PBRMaterial('shotgunShellMasterMat', scene);
      sgMat.albedoColor = new Color3(1, 1, 1);
      sgMat.metallic = 0.28;
      sgMat.roughness = 0.38;
      sgMat.maxSimultaneousLights = 6;
      mergedSg.material = sgMat;
      mergedSg.isPickable = false;
      mergedSg.receiveShadows = true;
      mergedSg.isVisible = false;
      return mergedSg;
    }
    const isAk = kind === 'ak';
    if (isAk) {
      // 5.45/7.62 AK bottleneck rifle brass casing (~7.4 cm long, ~2.2 cm body diameter)
      const rim = MeshBuilder.CreateCylinder('akShRim', { diameter: 0.023, height: 0.005, tessellation: 10 }, scene);
      rim.position.y = -0.0345;
      parts.push(paintCartridgePart(rim, [0.95, 0.90, 0.78], undefined, [0.46, 0.38, 0.30]));

      const groove = MeshBuilder.CreateCylinder('akShGrv', { diameter: 0.019, height: 0.003, tessellation: 10 }, scene);
      groove.position.y = -0.0305;
      parts.push(paintCartridgePart(groove, [0.62, 0.54, 0.42]));

      const body = MeshBuilder.CreateCylinder(
        'akShBody',
        { diameterBottom: 0.022, diameterTop: 0.0195, height: 0.045, tessellation: 10 },
        scene
      );
      body.position.y = -0.0065;
      parts.push(paintCartridgePart(body, [1.0, 0.98, 0.90]));

      const shoulder = MeshBuilder.CreateCylinder(
        'akShShould',
        { diameterBottom: 0.0195, diameterTop: 0.014, height: 0.011, tessellation: 10 },
        scene
      );
      shoulder.position.y = 0.0215;
      parts.push(paintCartridgePart(shoulder, [0.80, 0.72, 0.60]));

      const neck = MeshBuilder.CreateCylinder('akShNeck', { diameter: 0.014, height: 0.010, tessellation: 10 }, scene);
      neck.position.y = 0.032;
      parts.push(paintCartridgePart(neck, [0.74, 0.65, 0.54], [0.14, 0.12, 0.10]));
    } else {
      // 9x19mm Glock straight-wall pistol brass casing (~3.7 cm long, ~1.75 cm diameter)
      const rim = MeshBuilder.CreateCylinder('glShRim', { diameter: 0.0185, height: 0.004, tessellation: 10 }, scene);
      rim.position.y = -0.0165;
      parts.push(paintCartridgePart(rim, [0.95, 0.90, 0.78], undefined, [0.46, 0.38, 0.30]));

      const groove = MeshBuilder.CreateCylinder('glShGrv', { diameter: 0.0155, height: 0.003, tessellation: 10 }, scene);
      groove.position.y = -0.013;
      parts.push(paintCartridgePart(groove, [0.62, 0.54, 0.42]));

      const body = MeshBuilder.CreateCylinder(
        'glShBody',
        { diameterBottom: 0.0175, diameterTop: 0.017, height: 0.030, tessellation: 10 },
        scene
      );
      body.position.y = 0.0035;
      parts.push(paintCartridgePart(body, [1.0, 0.98, 0.90], [0.14, 0.12, 0.10]));
    }

    const merged = Mesh.MergeMeshes(
      parts,
      true,
      true,
      undefined,
      false,
      false
    ) ?? MeshBuilder.CreateCylinder(isAk ? 'akShellFallback' : 'glockShellFallback', {
      diameter: isAk ? 0.022 : 0.0175,
      height: isAk ? 0.074 : 0.037,
      tessellation: 10,
    }, scene);
    merged.name = isAk ? 'akShellCasingMaster' : 'glockShellCasingMaster';
    merged.material = brassMat;
    merged.isPickable = false;
    merged.receiveShadows = true;
    merged.isVisible = false;
    return merged;
  };

  const buildLiveRoundMaster = (kind: WeaponId): Mesh => {
    const parts: Mesh[] = [];
    if (kind === 'ak') {
      // Complete unfired 5.45x39mm cartridge (brass casing + copper FMJ Spitzer bullet tip)
      const rim = MeshBuilder.CreateCylinder('akLvRim', { diameter: 0.023, height: 0.005, tessellation: 10 }, scene);
      rim.position.y = -0.0445;
      parts.push(paintCartridgePart(rim, [0.95, 0.90, 0.78], undefined, [0.46, 0.38, 0.30]));

      const groove = MeshBuilder.CreateCylinder('akLvGrv', { diameter: 0.019, height: 0.003, tessellation: 10 }, scene);
      groove.position.y = -0.0405;
      parts.push(paintCartridgePart(groove, [0.62, 0.54, 0.42]));

      const body = MeshBuilder.CreateCylinder(
        'akLvBody',
        { diameterBottom: 0.022, diameterTop: 0.0195, height: 0.045, tessellation: 10 },
        scene
      );
      body.position.y = -0.0165;
      parts.push(paintCartridgePart(body, [1.0, 0.98, 0.90]));

      const shoulder = MeshBuilder.CreateCylinder(
        'akLvShould',
        { diameterBottom: 0.0195, diameterTop: 0.014, height: 0.011, tessellation: 10 },
        scene
      );
      shoulder.position.y = 0.0115;
      parts.push(paintCartridgePart(shoulder, [0.88, 0.80, 0.66]));

      const neck = MeshBuilder.CreateCylinder('akLvNeck', { diameter: 0.014, height: 0.010, tessellation: 10 }, scene);
      neck.position.y = 0.022;
      parts.push(paintCartridgePart(neck, [0.90, 0.82, 0.68]));

      const bulletCone = MeshBuilder.CreateCylinder(
        'akLvBullet',
        { diameterBottom: 0.0136, diameterTop: 0.0022, height: 0.032, tessellation: 10 },
        scene
      );
      bulletCone.position.y = 0.043;
      parts.push(paintCartridgePart(bulletCone, [0.86, 0.40, 0.14], [0.86, 0.40, 0.14]));
    } else if (kind === 'sniper') {
      // Complete unfired 7.62x51mm (.308) match cartridge
      const rim = MeshBuilder.CreateCylinder('snLvRim', { diameter: 0.025, height: 0.0055, tessellation: 10 }, scene);
      rim.position.y = -0.052;
      parts.push(paintCartridgePart(rim, [0.95, 0.90, 0.78], undefined, [0.46, 0.38, 0.30]));

      const groove = MeshBuilder.CreateCylinder('snLvGrv', { diameter: 0.021, height: 0.0035, tessellation: 10 }, scene);
      groove.position.y = -0.0475;
      parts.push(paintCartridgePart(groove, [0.62, 0.54, 0.42]));

      const body = MeshBuilder.CreateCylinder(
        'snLvBody',
        { diameterBottom: 0.024, diameterTop: 0.0215, height: 0.052, tessellation: 10 },
        scene
      );
      body.position.y = -0.0198;
      parts.push(paintCartridgePart(body, [1.0, 0.98, 0.90]));

      const shoulder = MeshBuilder.CreateCylinder(
        'snLvShould',
        { diameterBottom: 0.0215, diameterTop: 0.0155, height: 0.012, tessellation: 10 },
        scene
      );
      shoulder.position.y = 0.0122;
      parts.push(paintCartridgePart(shoulder, [0.88, 0.80, 0.66]));

      const neck = MeshBuilder.CreateCylinder('snLvNeck', { diameter: 0.0155, height: 0.011, tessellation: 10 }, scene);
      neck.position.y = 0.0237;
      parts.push(paintCartridgePart(neck, [0.90, 0.82, 0.68]));

      const bulletCone = MeshBuilder.CreateCylinder(
        'snLvBullet',
        { diameterBottom: 0.015, diameterTop: 0.0022, height: 0.038, tessellation: 10 },
        scene
      );
      bulletCone.position.y = 0.0482;
      parts.push(paintCartridgePart(bulletCone, [0.86, 0.40, 0.14], [0.86, 0.40, 0.14]));
    } else if (kind === 'shotgun') {
      const rim = MeshBuilder.CreateCylinder('sgLvRim', { diameter: 0.029, height: 0.004, tessellation: 12 }, scene);
      rim.position.y = -0.028;
      parts.push(paintCartridgePart(rim, [0.95, 0.85, 0.52], undefined, [0.48, 0.36, 0.22]));

      const brassHead = MeshBuilder.CreateCylinder('sgLvHead', { diameter: 0.0265, height: 0.015, tessellation: 12 }, scene);
      brassHead.position.y = -0.0185;
      parts.push(paintCartridgePart(brassHead, [0.94, 0.78, 0.36]));

      const redHull = MeshBuilder.CreateCylinder('sgLvHull', { diameter: 0.0255, height: 0.041, tessellation: 12 }, scene);
      redHull.position.y = 0.0095;
      parts.push(paintCartridgePart(redHull, [0.78, 0.08, 0.08], [0.64, 0.06, 0.06]));
    } else {
      // Complete unfired 9x19mm Glock FMJ cartridge (brass case + copper round-nose bullet)
      const rim = MeshBuilder.CreateCylinder('glLvRim', { diameter: 0.0185, height: 0.004, tessellation: 10 }, scene);
      rim.position.y = -0.0225;
      parts.push(paintCartridgePart(rim, [0.95, 0.90, 0.78], undefined, [0.46, 0.38, 0.30]));

      const groove = MeshBuilder.CreateCylinder('glLvGrv', { diameter: 0.0155, height: 0.003, tessellation: 10 }, scene);
      groove.position.y = -0.019;
      parts.push(paintCartridgePart(groove, [0.62, 0.54, 0.42]));

      const body = MeshBuilder.CreateCylinder(
        'glLvBody',
        { diameterBottom: 0.0175, diameterTop: 0.017, height: 0.030, tessellation: 10 },
        scene
      );
      body.position.y = -0.0025;
      parts.push(paintCartridgePart(body, [1.0, 0.98, 0.90]));

      const bulletBody = MeshBuilder.CreateCylinder(
        'glLvBulletBody',
        { diameterBottom: 0.0168, diameterTop: 0.012, height: 0.012, tessellation: 10 },
        scene
      );
      bulletBody.position.y = 0.0185;
      parts.push(paintCartridgePart(bulletBody, [0.86, 0.40, 0.14], [0.86, 0.40, 0.14]));

      const bulletTip = MeshBuilder.CreateCylinder(
        'glLvBulletTip',
        { diameterBottom: 0.012, diameterTop: 0.0045, height: 0.006, tessellation: 10 },
        scene
      );
      bulletTip.position.y = 0.0275;
      parts.push(paintCartridgePart(bulletTip, [0.86, 0.40, 0.14], [0.86, 0.40, 0.14]));
    }

    const merged = Mesh.MergeMeshes(
      parts,
      true,
      true,
      undefined,
      false,
      false
    ) ?? MeshBuilder.CreateCylinder(`${kind}LiveFallback`, {
      diameter: kind === 'glock' ? 0.0175 : 0.022,
      height: kind === 'glock' ? 0.056 : 0.095,
      tessellation: 10,
    }, scene);
    merged.name = `${kind}LiveRoundMaster`;
    if (kind === 'shotgun') {
      const sgLvMat = new PBRMaterial('shotgunLiveMasterMat', scene);
      sgLvMat.albedoColor = new Color3(1, 1, 1);
      sgLvMat.metallic = 0.28;
      sgLvMat.roughness = 0.36;
      sgLvMat.maxSimultaneousLights = 6;
      merged.material = sgLvMat;
    } else {
      merged.material = brassMat;
    }
    merged.isPickable = false;
    merged.receiveShadows = true;
    merged.isVisible = false;
    return merged;
  };

  const akShellMaster = buildCasingMaster('ak');
  const glockShellMaster = buildCasingMaster('glock');
  const shotgunShellMaster = buildCasingMaster('shotgun');
  const akLiveRoundMaster = buildLiveRoundMaster('ak');
  const glockLiveRoundMaster = buildLiveRoundMaster('glock');
  const sniperLiveRoundMaster = buildLiveRoundMaster('sniper');
  const shotgunLiveRoundMaster = buildLiveRoundMaster('shotgun');

  const sparkMat = new StandardMaterial('helmetSparkMat', scene);
  sparkMat.emissiveColor = new Color3(1.0, 0.72, 0.22);
  sparkMat.disableLighting = true;

  const sparkMaster = MeshBuilder.CreateBox('helmetSparkMaster', { width: 0.011, height: 0.011, depth: 0.11 }, scene);
  sparkMaster.material = sparkMat;
  sparkMaster.isPickable = false;
  sparkMaster.isVisible = false;

  const createVfxPool = (master: Mesh, prefix: string, maxKeep = 80): InstancedMeshPool => {
    const free: InstancedMesh[] = [];
    return {
      acquire(): InstancedMesh {
        while (free.length > 0) {
          const inst = free.pop()!;
          if (!inst.isDisposed()) {
            inst.setEnabled(true);
            inst.isVisible = true;
            inst.scaling.set(1, 1, 1);
            inst.rotation.set(0, 0, 0);
            if (inst.rotationQuaternion) inst.rotationQuaternion.set(0, 0, 0, 1);
            return inst;
          }
        }
        const created = master.createInstance(`${prefix}_${vfxSeq++}`);
        created.isPickable = false;
        return created;
      },
      release(inst: InstancedMesh) {
        if (inst.isDisposed()) return;
        inst.isVisible = false;
        inst.setEnabled(false);
        if (free.length < maxKeep) {
          free.push(inst);
        } else {
          inst.dispose();
        }
      },
      disposeAll() {
        for (let i = 0; i < free.length; i++) {
          if (!free[i].isDisposed()) free[i].dispose();
        }
        free.length = 0;
      },
    };
  };

  const tracerPool = createVfxPool(tracerMaster, 'tr', 48);
  const tracerTrailPool = createVfxPool(tracerTrailMaster, 'trt', 48);
  const bloodPuffPool = createVfxPool(bloodPuffMaster, 'impB', 96);
  const dustPuffPool = createVfxPool(dustPuffMaster, 'impD', 96);
  const bloodDropPool = createVfxPool(bloodDropMaster, 'bd', 64);
  const flashCorePool = createVfxPool(flashCoreMaster, 'mfc', 24);
  const flashJetPool = createVfxPool(flashJetMaster, 'mfj', 48);
  const sparkPool = createVfxPool(sparkMaster, 'hsp', 48);

  const npcFlashLensTex = new DynamicTexture('npcFlashLensTex', { width: 128, height: 128 }, scene, true);
  npcFlashLensTex.hasAlpha = true;
  const flCtx = npcFlashLensTex.getContext() as unknown as CanvasRenderingContext2D;
  flCtx.clearRect(0, 0, 128, 128);
  const flGrad = flCtx.createRadialGradient(64, 64, 1, 64, 64, 58);
  flGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
  flGrad.addColorStop(0.18, 'rgba(235, 245, 255, 0.65)');
  flGrad.addColorStop(0.46, 'rgba(190, 220, 255, 0.18)');
  flGrad.addColorStop(0.85, 'rgba(160, 200, 255, 0.02)');
  flGrad.addColorStop(1.0, 'rgba(160, 200, 255, 0.0)');
  flCtx.fillStyle = flGrad;
  flCtx.fillRect(0, 0, 128, 128);
  npcFlashLensTex.update(false);

  const npcFlashLensMat = new StandardMaterial('npcFlashLensMat', scene);
  npcFlashLensMat.emissiveTexture = npcFlashLensTex;
  npcFlashLensMat.opacityTexture = npcFlashLensTex;
  npcFlashLensMat.emissiveColor = new Color3(0.96, 0.98, 1.0);
  npcFlashLensMat.alphaMode = Engine.ALPHA_ADD;
  npcFlashLensMat.disableLighting = true;
  npcFlashLensMat.disableDepthWrite = true;
  npcFlashLensMat.backFaceCulling = false;

  scene.executeWhenReady(() => {
    if (disposed) return;
    tracerMat.freeze();
    tracerTrailMat.freeze();
    bloodMat.freeze();
    bloodPoolMat.freeze();
    woundHoleMat.freeze();
    goreChunkMat.freeze();
    goreBoneMat.freeze();
    goreBrainMat.freeze();
    goreSleeveMat.freeze();
    goreGloveMat.freeze();
    goreBootMat.freeze();
    dustMat.freeze();
    muzzleFlashMat.freeze();
    brassMat.freeze();
    sparkMat.freeze();
    npcFlashLensMat.freeze();
  });

  // ---------------------------------------------------------------------------
  // Permanent 3D Material-Authentic World Bullet Damage & Physical Debris Pool
  // Zero flat black decals: real 3D relief meshes + tangent-space normal maps
  // ---------------------------------------------------------------------------
  const worldDamageTextures: DynamicTexture[] = [];
  const createBumpNormalFromHeight = (
    name: string,
    size: number,
    heightGrid: Float32Array,
    strength: number
  ): DynamicTexture => {
    const bumpTex = new DynamicTexture(name, { width: size, height: size }, scene, true);
    const bCtx = bumpTex.getContext() as unknown as CanvasRenderingContext2D;
    const img = bCtx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(size - 1, y + 1);
      for (let x = 0; x < size; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(size - 1, x + 1);
        const dhdx = (heightGrid[y * size + xp] - heightGrid[y * size + xm]) * strength;
        const dhdy = (heightGrid[yp * size + x] - heightGrid[ym * size + x]) * strength;
        let nx = -dhdx;
        let ny = dhdy;
        let nz = 1.0;
        const inv = 1.0 / Math.hypot(nx, ny, nz);
        nx *= inv;
        ny *= inv;
        nz *= inv;
        const idx = (y * size + x) * 4;
        data[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
        data[idx + 3] = 255;
      }
    }
    bCtx.putImageData(img, 0, 0);
    bumpTex.update(false);
    worldDamageTextures.push(bumpTex);
    return bumpTex;
  };

  const makeMaterialCraterTextures = (
    key: string,
    drawPixel: (
      u: number,
      v: number,
      rNorm: number,
      ang: number,
      jag: number
    ) => { r: number; g: number; b: number; a: number; h: number },
    bumpStrength = 3.2
  ): { albedo: DynamicTexture; bump: DynamicTexture } => {
    const size = 128;
    const albedo = new DynamicTexture(`dmgAlb_${key}`, { width: size, height: size }, scene, true);
    albedo.hasAlpha = true;
    const ctx = albedo.getContext() as unknown as CanvasRenderingContext2D;
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const hGrid = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = ((y + 0.5) / size) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const u = ((x + 0.5) / size) * 2 - 1;
        const rRaw = Math.hypot(u, v);
        const ang = Math.atan2(v, u);
        const jag =
          Math.sin(ang * 5 + 0.7) * 0.08 +
          Math.sin(ang * 11 - 1.3) * 0.05 +
          Math.cos(ang * 17 + 0.4) * 0.03;
        const rNorm = rRaw / (0.82 + jag);
        const p = drawPixel(u, v, rNorm, ang, jag);
        const idx = (y * size + x) * 4;
        data[idx] = Math.max(0, Math.min(255, Math.round(p.r)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(p.g)));
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(p.b)));
        data[idx + 3] = Math.max(0, Math.min(255, Math.round(p.a)));
        hGrid[y * size + x] = p.h;
      }
    }
    ctx.putImageData(img, 0, 0);
    albedo.update(false);
    worldDamageTextures.push(albedo);
    const bump = createBumpNormalFromHeight(`dmgBmp_${key}`, size, hGrid, bumpStrength);
    return { albedo, bump };
  };

  // Sculpted 3D relief disc mesh facing +Y (flush inner cavity + subtle spall/tear lip, exact cylindrical wrap for trees)
  const buildSculptedCraterMaster = (
    name: string,
    mat: PBRMaterial,
    radiusX: number,
    radiusZ: number,
    rimLift: number,
    trunkWrapRadius = 0,
    edgeTuck = 0
  ): Mesh => {
    const rings = 5;
    const segs = 20;
    const positions: number[] = [0, 0.0005, 0];
    const uvs: number[] = [0.5, 0.5];
    const indices: number[] = [];

    for (let ri = 1; ri <= rings; ri++) {
      const t = ri / rings;
      for (let si = 0; si < segs; si++) {
        const ang = (si / segs) * Math.PI * 2;
        const jag =
          1 +
          Math.sin(ang * 5 + ri * 0.8) * 0.10 +
          Math.cos(ang * 9 - ri * 0.5) * 0.06;
        const rx = radiusX * t * jag;
        const rz = radiusZ * t * jag;
        const lx = Math.cos(ang) * rx;
        const lz = Math.sin(ang) * rz;
        // Keep interior >= 0.0005 so solid geometry never Z-occludes the dark bore hole;
        // subtle rim rises cleanly, outer feather tucks flush (or slightly inset on curved/sloped surfaces)
        let ly = 0.0005;
        if (t < 0.46) {
          const inner = t / 0.46;
          ly = 0.0005 + 0.0010 * inner * inner;
        } else if (t < 0.80) {
          const rimT = Math.sin(((t - 0.46) / 0.34) * Math.PI);
          ly = 0.0014 + rimLift * rimT;
        } else {
          const fade = Math.min(1, Math.max(0, (t - 0.80) / 0.20));
          ly = (0.0012 + rimLift * 0.18) * (1 - fade) + edgeTuck * fade;
        }
        if (trunkWrapRadius > 0) {
          ly -= (lx * lx) / (2 * trunkWrapRadius);
        }
        positions.push(lx, ly, lz);
        uvs.push(0.5 + lx / (radiusX * 2.25), 0.5 + lz / (radiusZ * 2.25));
      }
    }

    for (let si = 0; si < segs; si++) {
      const next = (si + 1) % segs;
      indices.push(0, 1 + next, 1 + si);
    }
    for (let ri = 1; ri < rings; ri++) {
      const rowA = 1 + (ri - 1) * segs;
      const rowB = 1 + ri * segs;
      for (let si = 0; si < segs; si++) {
        const next = (si + 1) % segs;
        const a0 = rowA + si;
        const a1 = rowA + next;
        const b0 = rowB + si;
        const b1 = rowB + next;
        indices.push(a0, a1, b1);
        indices.push(a0, b1, b0);
      }
    }

    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    const vd = new VertexData();
    vd.positions = positions;
    vd.normals = normals;
    vd.uvs = uvs;
    vd.indices = indices;

    const mesh = new Mesh(name, scene);
    vd.applyToMesh(mesh, false);
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.isVisible = false;
    return mesh;
  };

  const makeWorldDmgPbr = (
    name: string,
    texPair: { albedo: DynamicTexture; bump: DynamicTexture },
    roughness: number,
    metallic = 0.02
  ): PBRMaterial => {
    const mat = new PBRMaterial(name, scene);
    mat.albedoTexture = texPair.albedo;
    mat.albedoTexture.hasAlpha = true;
    mat.useAlphaFromAlbedoTexture = true;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND;
    mat.alphaCutOff = 0.02;
    mat.bumpTexture = texPair.bump;
    mat.roughness = roughness;
    mat.metallic = metallic;
    mat.backFaceCulling = false;
    mat.maxSimultaneousLights = performanceMode ? 3 : 4;
    return mat;
  };

  // 1) Tree bark tear synced with #38322d charred bark + exposed #c49b63 inner sapwood + deep entry bore
  const treeWoundTex = makeMaterialCraterTextures(
    'treeWound',
    (u, v, rNorm) => {
      if (rNorm > 1.02) return { r: 54, g: 48, b: 43, a: 0, h: 0.5 };
      const fiberWave = Math.sin(u * 48 + Math.sin(v * 9) * 1.4) * 0.5 + 0.5;
      const microGrain = Math.sin(u * 102 + v * 6) * 0.5 + 0.5;
      const barkNoise = Math.sin(u * 32 + v * 4) * 0.5 + 0.5;
      const alpha = rNorm < 0.62 ? 255 : Math.max(0, Math.min(1, (1.02 - rNorm) / 0.40)) * 255;
      if (rNorm < 0.25) {
        // Deep dark bullet entry tunnel in heartwood
        const pitT = rNorm / 0.25;
        return {
          r: 18 + pitT * 36 + fiberWave * 10,
          g: 12 + pitT * 24 + fiberWave * 8,
          b: 8 + pitT * 14 + fiberWave * 5,
          a: alpha,
          h: 0.03 + pitT * 0.09,
        };
      }
      if (rNorm < 0.56) {
        // Exposed warm sapwood fibers matching innerWoodFiberTex (#c49b63)
        const edgeBlend = Math.max(0, (rNorm - 0.44) / 0.12);
        const shade = 0.78 + (fiberWave - 0.5) * 0.26 + (microGrain - 0.5) * 0.12;
        const r = 192 * shade * (1 - edgeBlend) + 58 * edgeBlend;
        const g = 148 * shade * (1 - edgeBlend) + 46 * edgeBlend;
        const b = 88 * shade * (1 - edgeBlend) + 34 * edgeBlend;
        return {
          r,
          g,
          b,
          a: alpha,
          h: 0.18 + fiberWave * 0.26,
        };
      }
      // Peeled dark charred bark collar matching createBarkTexture (#38322d = 56, 50, 45)
      const bv = 38 + barkNoise * 26;
      return {
        r: bv + 6,
        g: bv + 2,
        b: bv - 2,
        a: alpha,
        h: 0.68 + barkNoise * 0.22,
      };
    },
    3.8
  );
  const treeWoundMat = makeWorldDmgPbr('treeWoundMat', treeWoundTex, 0.90, 0.01);
  const treeWoundMaster = buildSculptedCraterMaster('treeWoundMaster', treeWoundMat, 0.048, 0.088, 0.0045, 0.16, -0.0035);

  // 2) Wood deep bullet bore hole (dark center void + fractured honey/olive splinter wall + feather collar)
  const woodHoleTex = makeMaterialCraterTextures(
    'woodHole',
    (u, v, rNorm) => {
      if (rNorm > 1.02) return { r: 70, g: 60, b: 45, a: 0, h: 0.5 };
      const fiber = Math.sin(u * 54 + v * 5) * 0.5 + 0.5;
      const radial = Math.sin(Math.atan2(v, u) * 16 + rNorm * 6) * 0.5 + 0.5;
      const alpha = rNorm < 0.66 ? 255 : Math.max(0, (1.02 - rNorm) / 0.36) * 255;
      if (rNorm < 0.32) {
        const pit = rNorm / 0.32;
        return {
          r: 20 + pit * 46 + fiber * 12,
          g: 13 + pit * 30 + fiber * 8,
          b: 7 + pit * 16 + fiber * 5,
          a: alpha,
          h: 0.03 + pit * 0.08,
        };
      }
      if (rNorm < 0.68) {
        const s = 0.72 + fiber * 0.26 + radial * 0.10;
        return { r: 162 * s, g: 120 * s, b: 68 * s, a: alpha, h: 0.36 + fiber * 0.24 };
      }
      return {
        r: 72 + radial * 24,
        g: 60 + radial * 20,
        b: 42 + radial * 14,
        a: alpha,
        h: 0.68 + radial * 0.20,
      };
    },
    4.0
  );
  const woodHoleMat = makeWorldDmgPbr('woodHoleMat', woodHoleTex, 0.86, 0.01);
  const woodHoleMaster = buildSculptedCraterMaster('woodHoleMaster', woodHoleMat, 0.044, 0.058, 0.0042, 0, 0);

  // 3) Concrete chipped spall crater (deep dark bore cavity + crushed pale aggregate + feather dust)
  const concreteSpallTex = makeMaterialCraterTextures(
    'concreteSpall',
    (u, v, rNorm, ang) => {
      if (rNorm > 1.03) return { r: 130, g: 127, b: 120, a: 0, h: 0.5 };
      const grit = Math.sin(u * 62 + v * 48) * Math.cos(u * 39 - v * 71) * 0.5 + 0.5;
      const facet = Math.sin(ang * 7 + rNorm * 9) * 0.5 + 0.5;
      const alpha = rNorm < 0.64 ? 255 : Math.max(0, (1.03 - rNorm) / 0.39) * 255;
      if (rNorm < 0.30) {
        const base = 32 + (rNorm / 0.30) * 44 + grit * 16;
        return { r: base, g: base - 1, b: base - 4, a: alpha, h: 0.04 + grit * 0.08 };
      }
      if (rNorm < 0.68) {
        const dusty = 136 + grit * 34 + facet * 14;
        return { r: dusty, g: dusty - 3, b: dusty - 8, a: alpha, h: 0.36 + facet * 0.26 };
      }
      return { r: 156 + grit * 18, g: 152 + grit * 16, b: 145 + grit * 16, a: alpha * 0.85, h: 0.60 };
    },
    4.2
  );
  const concreteSpallMat = makeWorldDmgPbr('concreteSpallMat', concreteSpallTex, 0.93, 0.02);
  const concreteSpallMaster = buildSculptedCraterMaster('concreteSpallMaster', concreteSpallMat, 0.068, 0.064, 0.0045, 0, 0);

  // 4) Brick / ruined masonry crater synced with #524e4a grey-brown masonry
  const brickSpallTex = makeMaterialCraterTextures(
    'brickSpall',
    (u, v, rNorm, ang) => {
      if (rNorm > 1.03) return { r: 82, g: 78, b: 72, a: 0, h: 0.5 };
      const grit = Math.sin(u * 58 + v * 41) * Math.cos(u * 44 - v * 65) * 0.5 + 0.5;
      const facet = Math.sin(ang * 8 + rNorm * 7) * 0.5 + 0.5;
      const alpha = rNorm < 0.64 ? 255 : Math.max(0, (1.03 - rNorm) / 0.39) * 255;
      if (rNorm < 0.30) {
        const pit = 24 + (rNorm / 0.30) * 34 + grit * 12;
        return { r: pit + 4, g: pit + 1, b: pit - 2, a: alpha, h: 0.04 + grit * 0.08 };
      }
      if (rNorm < 0.70) {
        const dusty = 104 + grit * 28 + facet * 14;
        return { r: dusty + 6, g: dusty + 1, b: dusty - 6, a: alpha, h: 0.38 + facet * 0.25 };
      }
      return { r: 82 + grit * 18, g: 78 + grit * 16, b: 73 + grit * 14, a: alpha * 0.9, h: 0.62 };
    },
    4.0
  );
  const brickSpallMat = makeWorldDmgPbr('brickSpallMat', brickSpallTex, 0.91, 0.02);
  const brickSpallMaster = buildSculptedCraterMaster('brickSpallMaster', brickSpallMat, 0.064, 0.060, 0.0042, 0, 0);

  // 5) Metal pierced puncture (deep dark void + thin sheared gunmetal tear rim + gunpowder scorch)
  const metalPunctureTex = makeMaterialCraterTextures(
    'metalPuncture',
    (u, v, rNorm, ang) => {
      if (rNorm > 1.02) return { r: 42, g: 40, b: 38, a: 0, h: 0.5 };
      const tear = Math.sin(ang * 10 + rNorm * 5) * 0.5 + 0.5;
      const alpha = rNorm < 0.62 ? 255 : Math.max(0, (1.02 - rNorm) / 0.40) * 255;
      if (rNorm < 0.38) {
        return { r: 10 + tear * 8, g: 11 + tear * 8, b: 13 + tear * 10, a: alpha, h: 0.04 };
      }
      if (rNorm < 0.60) {
        return { r: 134 + tear * 38, g: 140 + tear * 38, b: 148 + tear * 36, a: alpha, h: 0.84 + tear * 0.14 };
      }
      return { r: 34 + tear * 16, g: 32 + tear * 14, b: 30 + tear * 12, a: alpha * 0.85, h: 0.52 };
    },
    3.6
  );
  const metalPunctureMat = makeWorldDmgPbr('metalPunctureMat', metalPunctureTex, 0.36, 0.72);
  const metalPunctureMaster = buildSculptedCraterMaster('metalPunctureMaster', metalPunctureMat, 0.036, 0.036, 0.0045, 0, 0);

  // 6) Mud / Dirt overturned clod crater (deep dark moist soil bore + subtle earthen collar tucked into slope)
  const mudCraterTex = makeMaterialCraterTextures(
    'mudCrater',
    (u, v, rNorm) => {
      if (rNorm > 1.02) return { r: 66, g: 51, b: 35, a: 0, h: 0.5 };
      const clump = Math.sin(u * 34 + v * 28) * Math.cos(u * 23 - v * 39) * 0.5 + 0.5;
      const alpha = rNorm < 0.58 ? 255 : Math.max(0, (1.02 - rNorm) / 0.44) * 255;
      if (rNorm < 0.38) {
        const pit = rNorm / 0.38;
        return { r: 26 + pit * 28 + clump * 12, g: 19 + pit * 22 + clump * 9, b: 12 + pit * 14 + clump * 7, a: alpha, h: 0.06 + clump * 0.10 };
      }
      return { r: 78 + clump * 22, g: 60 + clump * 16, b: 40 + clump * 12, a: alpha * 0.92, h: 0.68 + clump * 0.22 };
    },
    3.6
  );
  const mudCraterMat = makeWorldDmgPbr('mudCraterMat', mudCraterTex, 0.94, 0.01);
  const mudCraterMaster = buildSculptedCraterMaster('mudCraterMaster', mudCraterMat, 0.082, 0.082, 0.0055, 0, -0.005);

  // 7) Sandbag torn burlap + shadowed sand leak pocket
  const sandbagTearTex = makeMaterialCraterTextures(
    'sandbagTear',
    (u, v, rNorm) => {
      if (rNorm > 1.02) return { r: 128, g: 112, b: 84, a: 0, h: 0.5 };
      const weave = Math.sin(u * 66) * Math.sin(v * 66) * 0.5 + 0.5;
      const alpha = rNorm < 0.62 ? 255 : Math.max(0, (1.02 - rNorm) / 0.40) * 255;
      if (rNorm < 0.26) {
        return { r: 52 + weave * 20, g: 44 + weave * 16, b: 30 + weave * 12, a: alpha, h: 0.08 };
      }
      if (rNorm < 0.58) {
        return { r: 176 + weave * 24, g: 160 + weave * 22, b: 122 + weave * 18, a: alpha, h: 0.24 + weave * 0.2 };
      }
      return { r: 118 + weave * 24, g: 102 + weave * 20, b: 76 + weave * 16, a: alpha, h: 0.70 + weave * 0.18 };
    },
    3.2
  );
  const sandbagTearMat = makeWorldDmgPbr('sandbagTearMat', sandbagTearTex, 0.92, 0.01);
  const sandbagTearMaster = buildSculptedCraterMaster('sandbagTearMaster', sandbagTearMat, 0.068, 0.064, 0.0045, 0, -0.002);

  // 8) Flying physical debris & concrete rebar materials
  const rawSplinterMat = new PBRMaterial('rawWoodSplinterMat', scene);
  rawSplinterMat.albedoColor = new Color3(0.76, 0.58, 0.34);
  rawSplinterMat.roughness = 0.80;
  rawSplinterMat.metallic = 0.01;
  rawSplinterMat.maxSimultaneousLights = performanceMode ? 3 : 4;

  const rawBarkFlakeMat = new PBRMaterial('rawBarkFlakeMat', scene);
  rawBarkFlakeMat.albedoColor = new Color3(0.22, 0.19, 0.17);
  rawBarkFlakeMat.roughness = 0.92;
  rawBarkFlakeMat.metallic = 0.01;
  rawBarkFlakeMat.maxSimultaneousLights = performanceMode ? 3 : 4;

  const rawConcreteChunkMat = new PBRMaterial('rawConcreteChunkMat', scene);
  rawConcreteChunkMat.albedoColor = new Color3(0.56, 0.54, 0.50);
  rawConcreteChunkMat.roughness = 0.91;
  rawConcreteChunkMat.metallic = 0.02;
  rawConcreteChunkMat.maxSimultaneousLights = performanceMode ? 3 : 4;

  const rawBrickChipMat = new PBRMaterial('rawBrickChipMat', scene);
  rawBrickChipMat.albedoColor = new Color3(0.36, 0.34, 0.31);
  rawBrickChipMat.roughness = 0.90;
  rawBrickChipMat.metallic = 0.02;
  rawBrickChipMat.maxSimultaneousLights = performanceMode ? 3 : 4;

  const rawDirtClodMat = new PBRMaterial('rawDirtClodMat', scene);
  rawDirtClodMat.albedoColor = new Color3(0.30, 0.23, 0.16);
  rawDirtClodMat.roughness = 0.95;
  rawDirtClodMat.metallic = 0.01;
  rawDirtClodMat.maxSimultaneousLights = performanceMode ? 3 : 4;

  const rawRebarMat = new PBRMaterial('rawRebarMat', scene);
  rawRebarMat.albedoColor = new Color3(0.54, 0.50, 0.47);
  rawRebarMat.roughness = 0.42;
  rawRebarMat.metallic = 0.78;
  rawRebarMat.maxSimultaneousLights = performanceMode ? 3 : 4;

  scene.executeWhenReady(() => {
    if (disposed) return;
    treeWoundMat.freeze();
    woodHoleMat.freeze();
    concreteSpallMat.freeze();
    brickSpallMat.freeze();
    metalPunctureMat.freeze();
    mudCraterMat.freeze();
    sandbagTearMat.freeze();
    rawSplinterMat.freeze();
    rawBarkFlakeMat.freeze();
    rawConcreteChunkMat.freeze();
    rawBrickChipMat.freeze();
    rawDirtClodMat.freeze();
    rawRebarMat.freeze();
  });

  const concreteRebarMaster = MeshBuilder.CreateCylinder(
    'concreteRebarMaster',
    { diameter: 0.012, height: 0.088, tessellation: 6 },
    scene
  );
  concreteRebarMaster.material = rawRebarMat;
  concreteRebarMaster.isPickable = false;
  concreteRebarMaster.receiveShadows = true;
  concreteRebarMaster.isVisible = false;

  const dirtClodMaster = MeshBuilder.CreatePolyhedron('dirtClodMaster', { type: 1, size: 0.032 }, scene);
  dirtClodMaster.scaling.set(1.25, 0.78, 1.05);
  dirtClodMaster.material = rawDirtClodMat;
  dirtClodMaster.isPickable = false;
  dirtClodMaster.receiveShadows = true;
  dirtClodMaster.isVisible = false;

  const concreteChunkMaster = MeshBuilder.CreatePolyhedron('concreteChunkMaster', { type: 2, size: 0.030 }, scene);
  concreteChunkMaster.scaling.set(1.3, 0.68, 0.95);
  concreteChunkMaster.material = rawConcreteChunkMat;
  concreteChunkMaster.isPickable = false;
  concreteChunkMaster.receiveShadows = true;
  concreteChunkMaster.isVisible = false;

  const brickChipMaster = MeshBuilder.CreatePolyhedron('brickChipMaster', { type: 2, size: 0.028 }, scene);
  brickChipMaster.scaling.set(1.35, 0.62, 0.92);
  brickChipMaster.material = rawBrickChipMat;
  brickChipMaster.isPickable = false;
  brickChipMaster.receiveShadows = true;
  brickChipMaster.isVisible = false;

  const woodSplinterMaster = MeshBuilder.CreateBox(
    'woodSplinterMaster',
    { width: 0.012, height: 0.007, depth: 0.072 },
    scene
  );
  woodSplinterMaster.material = rawSplinterMat;
  woodSplinterMaster.isPickable = false;
  woodSplinterMaster.receiveShadows = true;
  woodSplinterMaster.isVisible = false;

  const barkFlakeMaster = MeshBuilder.CreateBox(
    'barkFlakeMaster',
    { width: 0.036, height: 0.009, depth: 0.056 },
    scene
  );
  barkFlakeMaster.material = rawBarkFlakeMat;
  barkFlakeMaster.isPickable = false;
  barkFlakeMaster.receiveShadows = true;
  barkFlakeMaster.isVisible = false;

  interface WorldDamageEntry {
    meshes: InstancedMesh[];
    inTunnel: boolean;
  }
  const worldDamages: WorldDamageEntry[] = [];
  const MAX_WORLD_DAMAGES = IS_MOBILE ? 140 : 280;
  const hitClusterSpots: Array<{ pos: Vector3; surface: DebrisSurfaceKind; treeId?: number; count: number }> = [];

  interface ActiveWorldDebris {
    mesh: InstancedMesh;
    pos: Vector3;
    vel: Vector3;
    angVel: Vector3;
    radius: number;
    restitution: number;
    age: number;
    bounces: number;
    settled: boolean;
    inTunnel: boolean;
  }
  const activeWorldDebris: ActiveWorldDebris[] = [];
  const MAX_WORLD_DEBRIS = IS_MOBILE ? 100 : 220;
  const _dmgAltRight = new Vector3(1, 0, 0);
  const _dmgAltFwd = new Vector3(0, 0, 1);
  const _dmgInvMat = new Matrix();
  const _dmgBasisMat = new Matrix();
  const _dmgLocalPos = new Vector3();
  const _dmgLocalNorm = new Vector3();
  const _dmgGrain = new Vector3();
  const _dmgBasisX = new Vector3();
  const _dmgBasisZ = new Vector3();
  const _dmgDebrisStepVec = new Vector3();
  const _dmgDebrisStepDir = new Vector3();
  const _dmgDebrisDeltaQ = new Quaternion();

  const buildAlignQuatFromYAndGrain = (yNormal: Vector3, grainHint: Vector3, outQuat: Quaternion) => {
    const yn = yNormal.clone();
    if (yn.lengthSquared() < 1e-6) yn.set(0, 1, 0);
    else yn.normalize();
    let gx = Vector3.CrossToRef(yn, grainHint, _dmgBasisX);
    if (gx.lengthSquared() < 1e-4) {
      const alt = Math.abs(yn.x) < 0.85 ? _dmgAltRight : _dmgAltFwd;
      gx = Vector3.CrossToRef(yn, alt, _dmgBasisX);
    }
    gx.normalize();
    const gz = Vector3.CrossToRef(gx, yn, _dmgBasisZ).normalize();
    Matrix.FromXYZAxesToRef(gx, yn, gz, _dmgBasisMat);
    Quaternion.FromRotationMatrixToRef(_dmgBasisMat, outQuat);
  };

  const spawnFlyingSurfaceDebris = (
    origin: Vector3,
    normal: Vector3,
    surface: DebrisSurfaceKind,
    count: number,
    speedMul = 1.0,
    sprayDir?: Vector3
  ) => {
    if (surface === 'puddle' || surface === 'metal') return;
    const actualCount = performanceMode ? Math.max(1, Math.ceil(count * 0.5)) : count;
    const maxDebris = performanceMode ? 48 : MAX_WORLD_DEBRIS;
    const outDir = sprayDir ?? normal;

    for (let k = 0; k < actualCount; k++) {
      while (activeWorldDebris.length >= maxDebris) {
        let evictIdx = activeWorldDebris.findIndex((d) => d.settled);
        if (evictIdx < 0) evictIdx = 0;
        const evicted = activeWorldDebris.splice(evictIdx, 1)[0];
        if (evicted && !evicted.mesh.isDisposed()) {
          if (evicted.inTunnel) world.setOutdoorLightsExcluded([evicted.mesh], false);
          evicted.mesh.dispose();
        }
      }

      let master: Mesh;
      let restitution = 0.22;
      let radius = 0.022;
      let scaleX = 0.8 + Math.random() * 0.6;
      let scaleY = 0.8 + Math.random() * 0.6;
      let scaleZ = 0.8 + Math.random() * 0.6;

      if (surface === 'concrete') {
        master = concreteChunkMaster;
        restitution = 0.34;
        radius = 0.020;
      } else if (surface === 'brick') {
        master = brickChipMaster;
        restitution = 0.32;
        radius = 0.018;
      } else if (surface === 'tree') {
        const isBark = k % 2 === 0;
        master = isBark ? barkFlakeMaster : woodSplinterMaster;
        restitution = 0.24;
        radius = 0.016;
        if (!isBark) {
          scaleX = 0.85 + Math.random() * 0.55;
          scaleY = 0.85 + Math.random() * 0.55;
          scaleZ = 0.8 + Math.random() * 0.9;
        }
      } else if (surface === 'wood') {
        master = woodSplinterMaster;
        restitution = 0.25;
        radius = 0.015;
        scaleZ = 0.75 + Math.random() * 0.85;
      } else {
        master = dirtClodMaster;
        restitution = 0.12;
        radius = 0.024;
      }

      const inst = master.createInstance(`wDeb_${vfxSeq++}`);
      inst.isPickable = false;
      const startPos = origin
        .add(outDir.scale(0.025))
        .addInPlaceFromFloats(
          (Math.random() - 0.5) * 0.04,
          (Math.random() - 0.5) * 0.04,
          (Math.random() - 0.5) * 0.04
        );
      inst.position.copyFrom(startPos);
      inst.scaling.set(scaleX, scaleY, scaleZ);
      inst.rotationQuaternion = Quaternion.FromEulerAngles(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2
      );

      const spraySpd = (1.9 + Math.random() * 3.4) * speedMul;
      const vel = outDir
        .scale(spraySpd)
        .addInPlaceFromFloats(
          (Math.random() - 0.5) * 2.6 * speedMul,
          0.9 + Math.random() * 2.4 * speedMul,
          (Math.random() - 0.5) * 2.6 * speedMul
        );
      const inTun = world.getTunnelDarkness(startPos.x, startPos.z, startPos.y) > 0.35;
      if (inTun) world.setOutdoorLightsExcluded([inst], true);

      activeWorldDebris.push({
        mesh: inst,
        pos: startPos,
        vel,
        angVel: new Vector3(
          (Math.random() - 0.5) * 22,
          (Math.random() - 0.5) * 22,
          (Math.random() - 0.5) * 22
        ),
        radius,
        restitution,
        age: 0,
        bounces: 0,
        settled: false,
        inTunnel: inTun,
      });
    }
  };

  const spawnPermanentWorldDamage = (
    impactPoint: Vector3,
    normal: Vector3,
    surface: DebrisSurfaceKind,
    shotDir: Vector3,
    treeId: number | undefined,
    hitPower = 1.0,
    hitRadius?: number,
    isExit = false
  ) => {
    let clusterCount = 0;
    const matchRadius = surface === 'tree' ? 0.25 : 0.19;
    for (let i = hitClusterSpots.length - 1; i >= 0; i--) {
      const sp = hitClusterSpots[i];
      if (sp.surface === surface && sp.treeId === treeId) {
        if (Vector3.DistanceSquared(sp.pos, impactPoint) < matchRadius * matchRadius) {
          sp.count = Math.min(8, sp.count + 1);
          clusterCount = sp.count;
          break;
        }
      }
    }
    if (clusterCount === 0) {
      if (hitClusterSpots.length >= 90) hitClusterSpots.shift();
      hitClusterSpots.push({ pos: impactPoint.clone(), surface, treeId, count: 0 });
    }

    const exitMul = isExit ? 1.18 : 1.0;
    const cumulativeScale = Math.min(1.85, (0.92 + Math.random() * 0.24) * hitPower * exitMul * (1 + clusterCount * 0.18));
    const sprayDir = isExit ? shotDir : normal;

    if (surface === 'metal') {
      spawnHelmetSparks(impactPoint, sprayDir);
    } else if (surface === 'puddle') {
      spawnImpactBurst(impactPoint, false, 1.3);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'mud', 2, 0.85, sprayDir);
      return;
    } else if (surface === 'mud') {
      spawnImpactBurst(impactPoint, false, isExit ? 1.65 : 1.45);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'mud', 4 + Math.min(3, clusterCount), isExit ? 1.25 : 1.08, sprayDir);
    } else if (surface === 'sandbag') {
      spawnImpactBurst(impactPoint, false, 1.2);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'sandbag', 3, isExit ? 1.15 : 0.85, sprayDir);
    } else if (surface === 'concrete') {
      spawnImpactBurst(impactPoint, false, 1.35);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'concrete', 4 + Math.min(3, clusterCount), 1.05, sprayDir);
    } else if (surface === 'brick') {
      spawnImpactBurst(impactPoint, false, 1.25);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'brick', 4 + Math.min(3, clusterCount), 1.0, sprayDir);
    } else if (surface === 'tree') {
      spawnImpactBurst(impactPoint, false, isExit ? 1.05 : 0.75);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'tree', 4 + Math.min(3, clusterCount), isExit ? 1.25 : 0.95, sprayDir);
    } else if (surface === 'wood') {
      spawnImpactBurst(impactPoint, false, isExit ? 1.05 : 0.8);
      spawnFlyingSurfaceDebris(impactPoint, normal, 'wood', 3 + Math.min(2, clusterCount), isExit ? 1.25 : 0.95, sprayDir);
    }

    while (worldDamages.length >= MAX_WORLD_DAMAGES) {
      const oldest = worldDamages.shift();
      if (oldest) {
        const live = oldest.meshes.filter((m) => !m.isDisposed());
        if (oldest.inTunnel && live.length > 0) world.setOutdoorLightsExcluded(live, false);
        live.forEach((m) => m.dispose());
      }
    }

    const spawnedMeshes: InstancedMesh[] = [];
    const attachNode =
      surface === 'tree' && treeId !== undefined ? world.getTreeAttachNode(treeId, impactPoint.y) : null;
    const inTun = world.getTunnelDarkness(impactPoint.x, impactPoint.z, impactPoint.y) > 0.35;

    const placePos = _dmgLocalPos.copyFrom(impactPoint);
    const placeNorm = _dmgLocalNorm.copyFrom(normal).normalize();
    _dmgGrain.copyFrom(_UNIT_UP);

    if (attachNode) {
      attachNode.computeWorldMatrix(true);
      attachNode.getWorldMatrix().invertToRef(_dmgInvMat);
      Vector3.TransformCoordinatesToRef(impactPoint, _dmgInvMat, placePos);
      Vector3.TransformNormalToRef(normal, _dmgInvMat, placeNorm);
      if (placeNorm.lengthSquared() > 1e-6) placeNorm.normalize();
      else placeNorm.set(0, 0, 1);
      _dmgGrain.set(0, 1, 0);
    } else if (Math.abs(placeNorm.y) > 0.86) {
      const spin = Math.random() * Math.PI * 2;
      _dmgGrain.set(Math.cos(spin), 0, Math.sin(spin));
    } else {
      const refl = shotDir.subtract(placeNorm.scale(Vector3.Dot(shotDir, placeNorm)));
      if (refl.lengthSquared() > 0.04 && surface !== 'tree' && surface !== 'wood') {
        _dmgGrain.copyFrom(refl).normalize();
      } else {
        _dmgGrain.set(0, 1, 0);
      }
    }

    const baseQuat = new Quaternion();
    buildAlignQuatFromYAndGrain(placeNorm, _dmgGrain, baseQuat);
    const rotJitter =
      surface === 'tree' ? (Math.random() - 0.5) * 0.14 : (Math.random() - 0.5) * 0.38;
    baseQuat.multiplyInPlace(Quaternion.RotationAxis(_UNIT_UP, rotJitter));

    let mainMaster: Mesh;
    let mainOffset = 0.0012;
    if (surface === 'tree') {
      mainMaster = treeWoundMaster;
      mainOffset = 0.0012;
    } else if (surface === 'wood') {
      mainMaster = woodHoleMaster;
      mainOffset = 0.0012;
    } else if (surface === 'concrete') {
      mainMaster = concreteSpallMaster;
      mainOffset = 0.0012;
    } else if (surface === 'brick') {
      mainMaster = brickSpallMaster;
      mainOffset = 0.0012;
    } else if (surface === 'metal') {
      mainMaster = metalPunctureMaster;
      mainOffset = 0.0014;
    } else if (surface === 'sandbag') {
      mainMaster = sandbagTearMaster;
      mainOffset = 0.0014;
    } else {
      mainMaster = mudCraterMaster;
      mainOffset = 0.0018;
    }

    const mainMesh = mainMaster.createInstance(`wd_${vfxSeq++}`);
    mainMesh.isPickable = false;
    mainMesh.position.copyFrom(placePos).addInPlace(placeNorm.scale(mainOffset));
    mainMesh.rotationQuaternion = baseQuat.clone();
    if (surface === 'tree') {
      // Scale X and Y equally by trunk radius ratio so cylindrical wrap matches exact trunk curvature at any height
      const trunkScale = Math.min(1.22, Math.max(0.42, (hitRadius ?? 0.16) / 0.16));
      const widthScale = Math.min(trunkScale * 1.15, cumulativeScale * trunkScale);
      mainMesh.scaling.set(
        widthScale,
        widthScale,
        cumulativeScale * (0.92 + Math.random() * 0.24)
      );
    } else {
      mainMesh.scaling.set(
        cumulativeScale * (0.92 + Math.random() * 0.18),
        1.0 + clusterCount * 0.10,
        cumulativeScale * (0.92 + Math.random() * 0.18)
      );
    }
    if (attachNode) mainMesh.parent = attachNode;
    if (inTun) world.setOutdoorLightsExcluded([mainMesh], true);
    spawnedMeshes.push(mainMesh);

    if (surface === 'concrete' && !isExit && (clusterCount >= 1 || hitPower >= 1.1) && Math.random() < 0.45) {
      const rebar = concreteRebarMaster.createInstance(`wdR_${vfxSeq++}`);
      rebar.isPickable = false;
      rebar.position.copyFrom(placePos).addInPlace(placeNorm.scale(0.001));
      const tilt = Quaternion.RotationYawPitchRoll(
        Math.random() * Math.PI,
        Math.PI * 0.5 + (Math.random() - 0.5) * 0.25,
        (Math.random() - 0.5) * 0.4
      );
      rebar.rotationQuaternion = baseQuat.multiply(tilt);
      rebar.scaling.setAll(Math.min(1.3, cumulativeScale));
      if (inTun) world.setOutdoorLightsExcluded([rebar], true);
      spawnedMeshes.push(rebar);
    }

    worldDamages.push({
      meshes: spawnedMeshes,
      inTunnel: inTun,
    });
  };

  let vfxSeq = 0;
  const activeTracers: ActiveTracer[] = [];
  const activeBursts: ActiveBurst[] = [];
  const staticGroundBlood: Mesh[] = [];
  interface DroppedMagazine {
    pivot: TransformNode;
    meshes: AbstractMesh[];
    pos: Vector3;
    vel: Vector3;
    angVel: Vector3;
    halfThick: number;
    yaw: number;
    sideSign: number;
    hasBounced: boolean;
    impactSoundPlayed: boolean;
    settled: boolean;
    inTunnel: boolean;
  }
  const droppedMagazines: DroppedMagazine[] = [];
  const droppedMagMats = new Map<WeaponId, PBRMaterial>();
  interface PhysicalCasing {
    mesh: InstancedMesh;
    pos: Vector3;
    vel: Vector3;
    angVel: Vector3;
    restDir: Vector3;
    radius: number;
    bounces: number;
    age: number;
    settled: boolean;
    inTunnel: boolean;
  }
  const physicalCasings: PhysicalCasing[] = [];
  const MAX_PHYSICAL_CASINGS = IS_MOBILE ? 160 : 280;
  const _debrisHit: DebrisHit = { dist: 0, normal: new Vector3(), surface: 'mud' };
  const _debrisFloor: DebrisFloorSample = { y: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };
  const _debrisFloorA: DebrisFloorSample = { y: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };
  const _debrisFloorB: DebrisFloorSample = { y: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };
  const _casingStepVec = new Vector3();
  const _casingStepDir = new Vector3();
  const _casingTangent = new Vector3();
  const _casingDeltaQ = new Quaternion();
  const _casingTargetQ = new Quaternion();
  const _magSlopeNormal = new Vector3();
  const _magSlopeQ = new Quaternion();
  const _magFlatLocalQ = new Quaternion();
  const _magTargetQ = new Quaternion();
  const _magDeltaRot = new Quaternion();
  const _magStepVec = new Vector3();
  const _magStepDir = new Vector3();
  const sourceTexCanvasCache = new Map<number, HTMLCanvasElement>();

  const cacheContainerTextures = async (container: AssetContainer) => {
    const tasks: Promise<void>[] = [];
    for (const mat of container.materials) {
      if (!(mat instanceof PBRMaterial) || !mat.albedoTexture) continue;
      const tex = mat.albedoTexture;
      if (sourceTexCanvasCache.has(tex.uniqueId)) continue;
      const buf = (tex as unknown as { _buffer?: Uint8Array | ArrayBufferView; _mimeType?: string })._buffer;
      const mime = (tex as unknown as { _mimeType?: string })._mimeType || 'image/jpeg';
      if (buf && typeof createImageBitmap === 'function') {
        const bytes = buf instanceof Uint8Array
          ? new Uint8Array(buf)
          : new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        const blob = new Blob([bytes], { type: mime });
        tasks.push(
          createImageBitmap(blob)
            .then((bmp) => {
              const canvas = document.createElement('canvas');
              canvas.width = bmp.width || 512;
              canvas.height = bmp.height || 512;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
                sourceTexCanvasCache.set(tex.uniqueId, canvas);
              }
              bmp.close();
            })
            .catch(() => {
              // Fallback handled lazily when painting
            })
        );
      }
    }
    await Promise.all(tasks);
  };

  const ensureBloodStainSlot = (npc: NpcSoldier, mesh: AbstractMesh): BloodStainSlot | null => {
    const existing = npc.instance.bloodStainMaterials.get(mesh);
    if (existing) return existing;

    if (mesh === npc.instance.balaclavaMesh && npc.instance.balaclavaMat && npc.instance.balaclavaTex) {
      const sz = npc.instance.balaclavaTex.getSize();
      const ctx = npc.instance.balaclavaTex.getContext() as unknown as CanvasRenderingContext2D;
      const slot: BloodStainSlot = {
        mat: npc.instance.balaclavaMat,
        dynTex: npc.instance.balaclavaTex,
        ctx,
        width: sz.width || 256,
        height: sz.height || 256,
        invertY: false,
      };
      npc.instance.bloodStainMaterials.set(mesh, slot);
      return slot;
    }

    const origMat = mesh.material;
    if (!(origMat instanceof PBRMaterial)) return null;

    const origTex = origMat.albedoTexture;
    const cachedSrc = origTex ? sourceTexCanvasCache.get(origTex.uniqueId) : undefined;
    const origDynSize = origTex instanceof DynamicTexture ? origTex.getSize() : null;
    const width = cachedSrc?.width ?? (origDynSize?.width || 512);
    const height = cachedSrc?.height ?? (origDynSize?.height || 512);
    const invertY = origTex ? Boolean((origTex as Texture).invertY) : false;

    const dynTex = new DynamicTexture(
      `bloodDyeTex_${vfxSeq++}`,
      { width, height },
      scene,
      true,
      Texture.TRILINEAR_SAMPLINGMODE,
      undefined,
      invertY
    );
    const ctx = dynTex.getContext() as unknown as CanvasRenderingContext2D;
    if (cachedSrc) {
      ctx.drawImage(cachedSrc, 0, 0, width, height);
    } else if (origTex instanceof DynamicTexture) {
      const dynCanvas = (origTex.getContext() as unknown as { canvas?: HTMLCanvasElement })?.canvas;
      if (dynCanvas) {
        ctx.drawImage(dynCanvas, 0, 0, width, height);
      } else {
        ctx.fillStyle = '#1d2128';
        ctx.fillRect(0, 0, width, height);
      }
    } else {
      const c = origMat.albedoColor;
      ctx.fillStyle = `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;
      ctx.fillRect(0, 0, width, height);
    }
    dynTex.update(invertY);
    applyMaxAnisotropy(dynTex, scene);

    const clonedMat = origMat.clone(`bloodDyeMat_${vfxSeq++}`);
    // Preserve ready shared micro/PBR textures instead of keeping unready cloned DynamicTextures
    if (clonedMat.albedoTexture && clonedMat.albedoTexture !== origMat.albedoTexture) {
      clonedMat.albedoTexture.dispose();
    }
    clonedMat.albedoTexture = dynTex;
    clonedMat.albedoColor = Color3.White();

    if (clonedMat.bumpTexture && clonedMat.bumpTexture !== origMat.bumpTexture) {
      clonedMat.bumpTexture.dispose();
    }
    clonedMat.bumpTexture = origMat.bumpTexture;

    if (clonedMat.metallicTexture && clonedMat.metallicTexture !== origMat.metallicTexture) {
      clonedMat.metallicTexture.dispose();
    }
    clonedMat.metallicTexture = origMat.metallicTexture;

    if (clonedMat.ambientTexture && clonedMat.ambientTexture !== origMat.ambientTexture) {
      clonedMat.ambientTexture.dispose();
    }
    clonedMat.ambientTexture = origMat.ambientTexture;

    if (clonedMat.emissiveTexture && clonedMat.emissiveTexture !== origMat.emissiveTexture) {
      clonedMat.emissiveTexture.dispose();
    }
    clonedMat.emissiveTexture = origMat.emissiveTexture;

    if (clonedMat.opacityTexture && clonedMat.opacityTexture !== origMat.opacityTexture) {
      clonedMat.opacityTexture.dispose();
    }
    clonedMat.opacityTexture = origMat.opacityTexture;

    mesh.material = clonedMat;

    const slot: BloodStainSlot = {
      mat: clonedMat,
      origMat,
      dynTex,
      ctx,
      width,
      height,
      invertY,
    };
    npc.instance.bloodStainMaterials.set(mesh, slot);
    return slot;
  };

  const paintBloodStainOnNpc = (
    npc: NpcSoldier,
    hitZone: HitZone,
    impactPoint: Vector3,
    severity = 1.0,
    isDismember = false,
    boneBiasPattern?: RegExp
  ) => {
    npc.instance.root.computeWorldMatrix(true);

    const candidateMeshes: AbstractMesh[] = [];
    for (const m of npc.instance.meshes) {
      if (!m.isVisible) continue;
      if (hitZone === 'head') {
        if (m === npc.instance.balaclavaMesh || /Object_10|Object_8/i.test(m.name)) {
          candidateMeshes.push(m);
        }
      } else if (hitZone === 'leftLeg' || hitZone === 'rightLeg') {
        if (/Object_7/i.test(m.name)) {
          candidateMeshes.push(m);
        }
      } else if (hitZone === 'leftArm' || hitZone === 'rightArm') {
        if (/Object_8|Object_11/i.test(m.name)) {
          candidateMeshes.push(m);
        }
      } else {
        if (/Object_8|Object_7/i.test(m.name)) {
          candidateMeshes.push(m);
        }
      }
    }

    const skel = npc.instance.meshes.find((m) => m.skeleton)?.skeleton ?? npc.instance.skeleton;
    if (!skel) return;
    skel.prepare();

    const matchedBoneIndices = new Set<number>();
    if (boneBiasPattern) {
      for (let bi = 0; bi < skel.bones.length; bi++) {
        if (boneBiasPattern.test(skel.bones[bi].name)) {
          matchedBoneIndices.add(bi);
        }
      }
    }

    const bm0 = new Matrix();
    const bm1 = new Matrix();
    const skinMat = new Matrix();
    const skinArr = new Float32Array(16);
    const vLocal = new Vector3();
    const vWorld = new Vector3();
    const maxSearchR = isDismember ? 0.30 : hitZone === 'torso' ? 0.22 : 0.18;
    const maxSearchRSq = maxSearchR * maxSearchR;

    for (const mesh of candidateMeshes) {
      if (!(mesh instanceof Mesh)) continue;
      const mSkel = mesh.skeleton ?? skel;
      const posData = mesh.getVerticesData(VertexBuffer.PositionKind);
      const uvData = mesh.getVerticesData(VertexBuffer.UVKind);
      const jIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
      const jWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
      if (!posData || !uvData || !jIndices || !jWeights) continue;

      mesh.computeWorldMatrix(true);
      const meshWM = mesh.getWorldMatrix();
      const boneMats = mSkel.getTransformMatrices(mesh);
      const nVerts = posData.length / 3;

      const hits: Array<{ u: number; v: number; dSq: number }> = [];
      for (let vi = 0; vi < nVerts; vi++) {
        const b0 = Math.max(0, Math.min(mSkel.bones.length - 1, jIndices[vi * 4]));
        const b1 = Math.max(0, Math.min(mSkel.bones.length - 1, jIndices[vi * 4 + 1]));
        const w0 = jWeights[vi * 4];
        const w1 = jWeights[vi * 4 + 1];
        const wSum = w0 + w1 > 1e-4 ? w0 + w1 : 1;
        const nw0 = w0 / wSum;
        const nw1 = w1 / wSum;

        Matrix.FromArrayToRef(boneMats, b0 * 16, bm0);
        Matrix.FromArrayToRef(boneMats, b1 * 16, bm1);
        const m0 = bm0.m;
        const m1 = bm1.m;
        for (let k = 0; k < 16; k++) skinArr[k] = m0[k] * nw0 + m1[k] * nw1;
        Matrix.FromArrayToRef(skinArr, 0, skinMat);
        skinMat.multiplyToRef(meshWM, skinMat);

        vLocal.set(posData[vi * 3], posData[vi * 3 + 1], posData[vi * 3 + 2]);
        Vector3.TransformCoordinatesToRef(vLocal, skinMat, vWorld);
        const dSq = Vector3.DistanceSquared(vWorld, impactPoint);

        const boneBonus =
          (matchedBoneIndices.has(b0) && nw0 > 0.35) || (matchedBoneIndices.has(b1) && nw1 > 0.35);
        if (dSq <= maxSearchRSq || (boneBonus && dSq <= maxSearchRSq * 2.2)) {
          hits.push({ u: uvData[vi * 2], v: uvData[vi * 2 + 1], dSq });
        }
      }

      if (hits.length === 0) continue;
      hits.sort((a, b) => a.dSq - b.dSq);

      const slot = ensureBloodStainSlot(npc, mesh);
      if (!slot) continue;

      const { ctx, width, height, invertY } = slot;
      const sampleCount = Math.min(hits.length, isDismember ? 26 : 14);
      const baseR = (isDismember ? 26 : 16) * severity * (width / 512);

      const toCanvasX = (u: number) => (((u % 1) + 1) % 1) * width;
      const toCanvasY = (v: number) => {
        const nv = ((v % 1) + 1) % 1;
        return (invertY ? 1 - nv : nv) * height;
      };

      // 1. Deep crimson fabric/skin dye soak ('multiply' keeps folds & weave intact while dyeing red)
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      for (let hi = 0; hi < sampleCount; hi++) {
        const h = hits[hi];
        const px = toCanvasX(h.u);
        const py = toCanvasY(h.v);
        const falloff = 1 - Math.min(0.75, Math.sqrt(h.dSq) / maxSearchR);
        const r = Math.max(5, baseR * (0.7 + falloff * 0.75));
        const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
        grad.addColorStop(0, `rgba(112, 6, 8, ${0.72 * falloff})`);
        grad.addColorStop(0.55, `rgba(148, 12, 12, ${0.48 * falloff})`);
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 2. Arterial wet crimson pigment + wound core + splatter drops ('source-over')
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      for (let hi = 0; hi < Math.min(sampleCount, isDismember ? 16 : 8); hi++) {
        const h = hits[hi];
        const px = toCanvasX(h.u);
        const py = toCanvasY(h.v);
        const falloff = 1 - Math.min(0.8, Math.sqrt(h.dSq) / maxSearchR);
        const r = Math.max(3.5, baseR * 0.56 * (0.65 + falloff * 0.6));
        const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
        grad.addColorStop(0, `rgba(82, 3, 4, ${0.78 * falloff})`);
        grad.addColorStop(0.45, `rgba(128, 7, 9, ${0.52 * falloff})`);
        grad.addColorStop(1, 'rgba(135, 8, 8, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Entry puncture mark & radial blood drips at exact closest vertex
      const core = hits[0];
      const cx = toCanvasX(core.u);
      const cy = toCanvasY(core.v);
      const punctureR = (isDismember ? 9 : 4.2) * (width / 512);
      ctx.fillStyle = 'rgba(28, 2, 3, 0.88)';
      ctx.beginPath();
      ctx.arc(cx, cy, punctureR, 0, Math.PI * 2);
      ctx.fill();

      const dripCount = isDismember ? 12 : 6;
      for (let d = 0; d < dripCount; d++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = (0.35 + Math.random() * 1.15) * baseR;
        const sx = cx + Math.cos(ang) * dist;
        const sy = cy + Math.sin(ang) * dist;
        const dropR = (1.4 + Math.random() * 2.8) * (width / 512);
        ctx.fillStyle = `rgba(122, 6, 8, ${0.42 + Math.random() * 0.36})`;
        ctx.beginPath();
        ctx.arc(sx, sy, dropR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      slot.dynTex.update(false);
    }
  };

  const stripSeveredBoneTriangles = (
    npc: NpcSoldier,
    bonePattern: RegExp,
    targetMeshPattern = /Object_7|Object_8|Object_10|Object_11|balaclava/i,
    weightThreshold = 0.45
  ) => {
    for (const mesh of npc.instance.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.isVisible) continue;
      if (!targetMeshPattern.test(mesh.name)) continue;
      const skel = mesh.skeleton ?? npc.instance.skeleton;
      if (!skel) continue;

      const jIndices = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
      const jWeights = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind);
      const indices = mesh.getIndices();
      if (!jIndices || !jWeights || !indices || indices.length === 0) continue;

      const matchBones = new Set<number>();
      for (let bi = 0; bi < skel.bones.length; bi++) {
        if (bonePattern.test(skel.bones[bi].name)) {
          matchBones.add(bi);
        }
      }
      if (matchBones.size === 0) continue;

      if (!npc.instance.uniqueGeoMeshes.has(mesh)) {
        mesh.makeGeometryUnique();
        npc.instance.uniqueGeoMeshes.add(mesh);
      }

      const nVerts = jIndices.length / 4;
      const severedVert = new Uint8Array(nVerts);
      for (let vi = 0; vi < nVerts; vi++) {
        let wSum = 0;
        for (let k = 0; k < 4; k++) {
          const bi = jIndices[vi * 4 + k];
          if (matchBones.has(bi)) {
            wSum += jWeights[vi * 4 + k];
          }
        }
        if (wSum >= weightThreshold) {
          severedVert[vi] = 1;
        }
      }

      const kept: number[] = [];
      let stripped = 0;
      for (let t = 0; t < indices.length; t += 3) {
        const a = indices[t];
        const b = indices[t + 1];
        const c = indices[t + 2];
        if (severedVert[a] || severedVert[b] || severedVert[c]) {
          stripped++;
          continue;
        }
        kept.push(a, b, c);
      }

      if (stripped > 0) {
        mesh.setIndices(kept);
      }
    }
  };

  const detachHelmetFromNpc = (
    npc: NpcSoldier,
    impulseDir: Vector3,
    forceMul = 1.0
  ) => {
    if (!npc.hasHelmet) return;
    npc.hasHelmet = false;
    const hRoot = npc.instance.helmetRoot;
    const hMesh = npc.instance.helmetMesh;
    if (!hRoot) return;

    npc.instance.root.computeWorldMatrix(true);
    hRoot.computeWorldMatrix(true);
    const wPos = hMesh
      ? Vector3.TransformCoordinates(new Vector3(0, 0.150, 0.017), hRoot.getWorldMatrix())
      : hRoot.absolutePosition.clone();
    const wRot = new Quaternion();
    hRoot.getWorldMatrix().decompose(new Vector3(), wRot, new Vector3());

    if (hMesh) {
      hMesh.position.set(0, -0.150, -0.017);
    }
    hRoot.parent = null;
    hRoot.position.copyFrom(wPos);
    hRoot.rotationQuaternion = wRot;
    hRoot.scaling.setAll(1);

    const latX = -impulseDir.z;
    const latZ = impulseDir.x;
    const latSign = Math.random() > 0.5 ? 1 : -1;
    const horizSpd = (0.48 + Math.random() * 0.42) * forceMul;
    const sideSpd = (0.18 + Math.random() * 0.30) * latSign * forceMul;
    npc.helmetDropState = {
      x: wPos.x,
      y: Math.max(world.getGroundHeight(wPos.x, wPos.z) + 0.12, wPos.y),
      z: wPos.z,
      vx: impulseDir.x * horizSpd + latX * sideSpd,
      vy: (0.85 + Math.random() * 0.45) * forceMul,
      vz: impulseDir.z * horizSpd + latZ * sideSpd,
      rotQ: wRot,
      angVel: new Vector3(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 10,
        (Math.random() > 0.5 ? 1 : -1) * (8 + Math.random() * 6)
      ),
      settled: false,
    };
    npc.settledDead = false;
  };

  const paintBulletHoleOnHelmet = (npc: NpcSoldier, impactPoint: Vector3) => {
    const hMesh = npc.instance.helmetMesh;
    const hTex = npc.instance.helmetTex;
    if (!hMesh || !hTex) return;

    hMesh.computeWorldMatrix(true);
    const invWM = Matrix.Invert(hMesh.getWorldMatrix());
    const localPt = Vector3.TransformCoordinates(impactPoint, invWM);

    const pos = hMesh.getVerticesData(VertexBuffer.PositionKind);
    const uvs = hMesh.getVerticesData(VertexBuffer.UVKind);
    if (!pos || !uvs) return;

    // Outer dome vertices occupy rings 0..11 with stride 29 -> 348 vertices
    const outerLimit = Math.min(348, Math.floor(pos.length / 3));
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < outerLimit; i++) {
      const dx = pos[i * 3] - localPt.x;
      const dy = pos[i * 3 + 1] - localPt.y;
      const dz = pos[i * 3 + 2] - localPt.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    const v = Math.max(0.06, Math.min(0.76, uvs[bestIdx * 2 + 1]));
    const dx = localPt.x;
    const dz = localPt.z - 0.017;
    let u = uvs[bestIdx * 2];
    if (dx * dx + dz * dz > 1e-6) {
      let phi = Math.atan2(dz, dx);
      if (phi < 0) phi += Math.PI * 2;
      u = phi / (Math.PI * 2);
    }

    const texSize = hTex.getSize().width;
    const ctx = hTex.getContext() as unknown as CanvasRenderingContext2D;
    const theta = Math.max(0.08, Math.min(0.95, v / 0.80));
    const sinDome = Math.max(0.24, Math.sin(theta * Math.PI * 0.52));
    const physR = 0.011;
    const rv = physR / 0.214;
    const ru = physR / Math.max(0.07, 0.660 * sinDome);
    const rxPx = Math.max(3.5, ru * texSize);
    const ryPx = Math.max(4.5, rv * texSize);

    const vInner = 0.84 + (1 - theta) * 0.15;
    const rvInner = physR / 1.14;
    const ryInnerPx = Math.max(2.5, rvInner * texSize);

    const jaggedOffsets = Array.from({ length: 12 }, () => 0.82 + Math.random() * 0.26);

    const drawSeamWrapped = (centerX: number, centerY: number, rx: number, ry: number, outerShell: boolean) => {
      for (const wrapOff of [-texSize, 0, texSize]) {
        const cx = centerX + wrapOff;
        if (cx + rx * 2.2 < 0 || cx - rx * 2.2 > texSize) continue;

        ctx.save();
        if (outerShell) {
          // Radial dent/paint fracture lines around entry hole
          ctx.strokeStyle = 'rgba(24, 24, 22, 0.72)';
          ctx.lineWidth = 1.4;
          for (let k = 0; k < 6; k++) {
            const ang = (k / 6) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
            const len = 1.4 + Math.random() * 0.7;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang) * rx * 0.9, centerY + Math.sin(ang) * ry * 0.9);
            ctx.lineTo(cx + Math.cos(ang) * rx * len, centerY + Math.sin(ang) * ry * len);
            ctx.stroke();
          }

          // Gunpowder soot & scorched paint halo
          ctx.fillStyle = 'rgba(15, 14, 13, 0.85)';
          ctx.beginPath();
          ctx.ellipse(cx, centerY, rx * 1.55, ry * 1.55, 0, 0, Math.PI * 2);
          ctx.fill();

          // Bright sheared steel rim around bullet entry
          ctx.fillStyle = '#9aa299';
          ctx.beginPath();
          ctx.ellipse(cx, centerY, rx * 1.16, ry * 1.16, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Inner liner scorched tear & dark blood/soot edge
          ctx.fillStyle = '#2a0d0d';
          ctx.beginPath();
          ctx.ellipse(cx, centerY, rx * 1.45, ry * 1.45, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Punch physical see-through jagged hole via alpha cutout
        ctx.globalCompositeOperation = 'destination-out';
        ctx.fillStyle = 'rgba(0, 0, 0, 1)';
        ctx.beginPath();
        for (let k = 0; k < jaggedOffsets.length; k++) {
          const ang = (k / jaggedOffsets.length) * Math.PI * 2;
          const rScale = jaggedOffsets[k];
          const px = cx + Math.cos(ang) * rx * rScale;
          const py = centerY + Math.sin(ang) * ry * rScale;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    };

    const cxBase = u * texSize;
    drawSeamWrapped(cxBase, v * texSize, rxPx, ryPx, true);
    drawSeamWrapped(cxBase, vInner * texSize, rxPx, ryInnerPx, false);
    hTex.update(false);
  };

  const spawnHelmetSparks = (pos: Vector3, shotDir: Vector3) => {
    muzzleLight.position.copyFrom(pos);
    muzzleLight.intensity = 18;
    muzzleLightTimer = 0.04;

    const particles: ActiveBurstParticle[] = [];
    for (let k = 0; k < 14; k++) {
      const sp = sparkPool.acquire();
      sp.position.copyFrom(pos);
      const spd = 4.6 + Math.random() * 4.8;
      const rx = -shotDir.x * 0.55 + (Math.random() - 0.5) * 1.75;
      const ry = 0.35 + Math.random() * 1.15;
      const rz = -shotDir.z * 0.55 + (Math.random() - 0.5) * 1.75;
      const vel = new Vector3(rx, ry, rz).normalize().scale(spd);
      _vfxDirTmp.copyFrom(vel).normalize();
      if (!sp.rotationQuaternion) sp.rotationQuaternion = new Quaternion();
      Quaternion.FromLookDirectionLHToRef(_vfxDirTmp, _UNIT_UP, sp.rotationQuaternion);
      particles.push({
        mesh: sp,
        pool: sparkPool,
        vel,
        gravityScale: 0.72,
        mode: 'spark',
      });
    }
    pushBurst({
      particles,
      age: 0,
      maxAge: 0.24,
    });
  };

  interface ActiveGorePiece {
    node: TransformNode | Mesh;
    vel: Vector3;
    angVel: Vector3;
    halfH: number;
    blurRadius: number;
    smearOnLand: boolean;
    hasLanded: boolean;
    settled: boolean;
  }
  const activeGoreChunks: ActiveGorePiece[] = [];
  const settledGoreNodes: Array<TransformNode | Mesh> = [];
  const severedLimbNodes: Array<{ node: TransformNode; radius: number }> = [];
  const goreGroundSpots: Array<{ pos: Vector3; radius: number }> = [];

  const recordGoreGroundSpot = (pos: Vector3, radius: number) => {
    for (const spot of goreGroundSpots) {
      if (Vector3.DistanceSquared(spot.pos, pos) < 0.45 * 0.45) {
        spot.pos.set(
          (spot.pos.x + pos.x) * 0.5,
          Math.max(spot.pos.y, pos.y),
          (spot.pos.z + pos.z) * 0.5
        );
        spot.radius = Math.min(0.55, Math.max(spot.radius, radius) + 0.04);
        return;
      }
    }
    if (goreGroundSpots.length >= 14) {
      goreGroundSpots.shift();
    }
    goreGroundSpots.push({ pos: pos.clone(), radius });
  };

  const registerGoreNode = (node: TransformNode | Mesh) => {
    const maxGore = performanceMode ? 24 : 110;
    while (settledGoreNodes.length >= maxGore) {
      const oldest = settledGoreNodes.shift();
      if (oldest) {
        const idx = activeGoreChunks.findIndex((g) => g.node === oldest);
        if (idx >= 0) activeGoreChunks.splice(idx, 1);
        const lIdx = severedLimbNodes.findIndex((s) => s.node === oldest);
        if (lIdx >= 0) severedLimbNodes.splice(lIdx, 1);
        oldest.dispose();
      }
    }
    settledGoreNodes.push(node);
  };

  const pushBurst = (burst: ActiveBurst) => {
    const maxBursts = performanceMode ? 14 : 44;
    while (activeBursts.length >= maxBursts) {
      const oldest = activeBursts.shift();
      if (oldest) {
        for (const p of oldest.particles) p.pool.release(p.mesh);
      }
    }
    activeBursts.push(burst);
  };

  const spawnMuzzleFlash = (pos: Vector3, intensity = 22, fwdDir?: Vector3) => {
    muzzleLight.position.copyFrom(pos);
    muzzleLight.intensity = intensity;
    muzzleLightTimer = 0.044;

    const core = flashCorePool.acquire();
    core.position.copyFrom(pos);
    const sc = 0.85 + Math.random() * 0.45;
    core.scaling.setAll(sc);

    const particles: ActiveBurstParticle[] = [
      { mesh: core, pool: flashCorePool, vel: new Vector3(0, 0, 0), gravityScale: 0, mode: 'fade' },
    ];

    if (fwdDir) {
      Quaternion.FromLookDirectionLHToRef(fwdDir, _UNIT_UP, _flashRotBase);
      fwdDir.scaleToRef(0.05, _flashOffset);
      for (let j = 0; j < 2; j++) {
        const jet = flashJetPool.acquire();
        pos.addToRef(_flashOffset, jet.position);
        if (!jet.rotationQuaternion) jet.rotationQuaternion = new Quaternion();
        Quaternion.RotationAxisToRef(
          Vector3.Forward(),
          j * (Math.PI * 0.5) + Math.random() * 0.6,
          _flashRotRoll
        );
        _flashRotBase.multiplyToRef(_flashRotRoll, jet.rotationQuaternion);
        particles.push({ mesh: jet, pool: flashJetPool, vel: new Vector3(0, 0, 0), gravityScale: 0, mode: 'fade' });
      }
    }

    pushBurst({
      particles,
      age: 0,
      maxAge: 0.038,
    });
  };

  const spawnPhysicalCasing = (
    ejectPos: Vector3,
    wRight: Vector3,
    wUp: Vector3,
    wFwd: Vector3,
    isAk: boolean,
    safeOrigin?: Vector3,
    liveWeaponId?: WeaponId,
    weaponOverride?: WeaponId
  ) => {
    const startPos = ejectPos.clone();
    if (safeOrigin) {
      const toEject = startPos.subtract(safeOrigin);
      const toLen = toEject.length();
      if (toLen > 0.04) {
        const dirE = toEject.scale(1 / toLen);
        if (world.raycastSurface(safeOrigin, dirE, toLen + 0.03, _debrisHit)) {
          const safeD = Math.max(0.04, _debrisHit.dist - 0.03);
          startPos.copyFrom(safeOrigin).addInPlace(dirE.scale(safeD));
        }
      }
    }

    const maxCasings = performanceMode ? 16 : MAX_PHYSICAL_CASINGS;
    while (physicalCasings.length >= maxCasings) {
      let evictIdx = physicalCasings.findIndex((c) => c.settled);
      if (evictIdx < 0) evictIdx = 0;
      const evicted = physicalCasings.splice(evictIdx, 1)[0];
      if (evicted) {
        if (evicted.inTunnel) world.setOutdoorLightsExcluded([evicted.mesh], false);
        evicted.mesh.dispose();
      }
    }

    const masterMesh = liveWeaponId
      ? liveWeaponId === 'ak'
        ? akLiveRoundMaster
        : liveWeaponId === 'sniper'
          ? sniperLiveRoundMaster
          : liveWeaponId === 'shotgun'
            ? shotgunLiveRoundMaster
            : glockLiveRoundMaster
      : weaponOverride === 'shotgun'
        ? shotgunShellMaster
        : isAk
          ? akShellMaster
          : glockShellMaster;
    const shell = masterMesh.createInstance(`sh_${vfxSeq++}`);
    shell.isPickable = false;
    shell.position.copyFrom(startPos);
    const casingJitter = 0.96 + Math.random() * 0.08;
    shell.scaling.set(casingJitter, casingJitter, casingJitter);
    shell.rotationQuaternion = Quaternion.FromEulerAngles(
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2,
      Math.random() * Math.PI * 2
    );

    const isShotgunHull = weaponOverride === 'shotgun' || liveWeaponId === 'shotgun';
    const sideSpd = liveWeaponId
      ? (liveWeaponId === 'glock' ? 1.25 : 1.55) + Math.random() * 0.45
      : (isShotgunHull ? 2.15 : isAk ? 2.35 : 1.75) + Math.random() * 0.95;
    const upSpd = liveWeaponId
      ? 1.35 + Math.random() * 0.45
      : (isShotgunHull ? 1.50 : isAk ? 1.65 : 1.85) + Math.random() * 0.70;
    const fwdSpd = liveWeaponId
      ? (Math.random() - 0.35) * 0.45
      : isShotgunHull
        ? -0.25 + Math.random() * 0.40
        : isAk
          ? 0.35 + Math.random() * 0.75
          : -0.35 + (Math.random() - 0.5) * 0.45;
    const shellVel = wRight.scale(sideSpd).add(wUp.scale(upSpd)).add(wFwd.scale(fwdSpd));

    const inTun = world.getTunnelDarkness(startPos.x, startPos.z, startPos.y) > 0.35;
    if (inTun) {
      world.setOutdoorLightsExcluded([shell], true);
    }
    const restAngle = Math.random() * Math.PI * 2;
    physicalCasings.push({
      mesh: shell,
      pos: startPos,
      vel: shellVel,
      angVel: new Vector3(
        18 + Math.random() * 18,
        14 + Math.random() * 16,
        (Math.random() - 0.5) * 26
      ),
      restDir: new Vector3(Math.cos(restAngle), 0, Math.sin(restAngle)),
      radius: (isAk || liveWeaponId === 'sniper' || isShotgunHull ? 0.012 : 0.009) * casingJitter,
      bounces: 0,
      age: 0,
      settled: false,
      inTunnel: inTun,
    });
  };

  const spawnGunSmokeAndShell = (
    _muzzlePos: Vector3,
    ejectPos: Vector3,
    wRight: Vector3,
    wUp: Vector3,
    wFwd: Vector3,
    isAk: boolean,
    safeOrigin?: Vector3
  ) => {
    // Physical bouncing brass shell casing that persists on the ground (gun smoke removed for clarity & FPS)
    spawnPhysicalCasing(ejectPos, wRight, wUp, wFwd, isAk, safeOrigin);
  };

  const spawnTracer = (start: Vector3, end: Vector3) => {
    end.subtractToRef(start, _trDelta);
    const rawDist = _trDelta.length();
    if (rawDist < 0.2) return;
    const dist = Math.min(rawDist, 6000);
    const dir = _trDelta.scale(1 / rawDist);
    Quaternion.FromLookDirectionLHToRef(dir, _UNIT_UP, _trRot);

    const boltSpeed = Math.max(115, Math.min(920, dist / 0.12));
    const flightTime = dist / boltSpeed;
    const maxAge = Math.max(0.20, flightTime + 0.085);

    const initialLen = Math.min(dist, 0.9);
    dir.scaleToRef(initialLen * 0.5, _vfxTmp);

    const tracer = tracerPool.acquire();
    if (!tracer.rotationQuaternion) tracer.rotationQuaternion = new Quaternion();
    tracer.rotationQuaternion.copyFrom(_trRot);
    start.addToRef(_vfxTmp, tracer.position);
    tracer.scaling.set(1, 1, initialLen);

    const trail = tracerTrailPool.acquire();
    if (!trail.rotationQuaternion) trail.rotationQuaternion = new Quaternion();
    trail.rotationQuaternion.copyFrom(_trRot);
    start.addToRef(_vfxTmp, trail.position);
    trail.scaling.set(1, 1, initialLen);

    activeTracers.push({
      mesh: tracer,
      trail,
      start: start.clone(),
      dir,
      dist,
      boltSpeed,
      flightTime,
      age: 0,
      maxAge,
    });
  };

  const spawnImpactBurst = (pos: Vector3, isBlood: boolean, countMul = 1) => {
    const rawCount = Math.min(10, (isBlood ? 5 : 4) * countMul);
    const count = performanceMode ? Math.max(1, Math.ceil(rawCount * 0.45)) : rawCount;
    const particles: ActiveBurstParticle[] = [];
    const pool = isBlood ? bloodPuffPool : dustPuffPool;
    for (let k = 0; k < count; k++) {
      const m = pool.acquire();
      m.position.copyFrom(pos);
      const vx = (Math.random() - 0.5) * (isBlood ? 3.4 : 2.6);
      const vy = (isBlood ? 0.5 : 0.8) + Math.random() * 2.4;
      const vz = (Math.random() - 0.5) * (isBlood ? 3.4 : 2.6);
      particles.push({ mesh: m, pool, vel: new Vector3(vx, vy, vz), gravityScale: 1.0, mode: 'fade' });
    }
    pushBurst({ particles, age: 0, maxAge: isBlood ? 0.40 : 0.28, isBloodBurst: isBlood });
  };

  const placeDecalOnTerrain = (
    mesh: Mesh,
    x: number,
    z: number,
    radius: number,
    yawSpin: number,
    extraLift = 0.014
  ) => {
    let px = x;
    let pz = z;
    const r = Math.min(0.42, Math.max(0.14, radius * 0.60));
    let gC = world.getGroundHeight(px, pz);
    let gL = world.getGroundHeight(px - r, pz);
    let gR = world.getGroundHeight(px + r, pz);
    let gB = world.getGroundHeight(px, pz - r);
    let gF = world.getGroundHeight(px, pz + r);
    const minG = Math.min(gC, gL, gR, gB, gF);
    const maxG = Math.max(gC, gL, gR, gB, gF);

    // If on a steep trench cliff/lip, flow blood downhill onto the flat trench floor so it never overhangs in mid-air
    if (maxG - minG > 0.20) {
      let lx = px;
      let lz = pz;
      if (gL === minG) lx = px - 0.24;
      else if (gR === minG) lx = px + 0.24;
      else if (gB === minG) lz = pz - 0.24;
      else if (gF === minG) lz = pz + 0.24;
      px = lx;
      pz = lz;
      gC = world.getGroundHeight(px, pz);
      gL = world.getGroundHeight(px - r, pz);
      gR = world.getGroundHeight(px + r, pz);
      gB = world.getGroundHeight(px, pz - r);
      gF = world.getGroundHeight(px, pz + r);
    }

    const normal = new Vector3(gL - gR, 2 * r, gB - gF).normalize();
    const qSlope = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), normal, qSlope);
    mesh.rotationQuaternion = qSlope
      .multiply(Quaternion.RotationAxis(Vector3.Up(), yawSpin))
      .multiply(Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2));

    const minNeighbor = Math.min(gL, gR, gB, gF);
    const hugY = gC - Math.min(0.05, Math.max(0, (gC - minNeighbor) * 0.42));
    mesh.position.set(px, hugY + extraLift, pz);
  };

  const spawnGroundBloodSmear = (x: number, z: number, radius: number) => {
    if (staticGroundBlood.length > 60) {
      const oldest = staticGroundBlood.shift();
      oldest?.dispose();
    }
    const disc = MeshBuilder.CreateDisc(
      'bloodTrail',
      { radius, tessellation: 10 },
      scene
    );
    disc.isPickable = false;
    disc.material = bloodPoolMat;
    placeDecalOnTerrain(disc, x, z, radius, Math.random() * Math.PI * 2, 0.015);
    staticGroundBlood.push(disc);
  };

  const ensureBloodPool = (npc: NpcSoldier, targetRadius: number) => {
    npc.instance.root.computeWorldMatrix(true);
    const j = npc.instance.joints;
    let px = npc.x;
    let pz = npc.z;

    if (npc.fatalZone === 'head' && j.head) {
      j.head.computeWorldMatrix(true);
      px = j.head.absolutePosition.x;
      pz = j.head.absolutePosition.z;
    } else if (npc.wounds.length > 0) {
      const latestWound = npc.wounds[npc.wounds.length - 1].anchor;
      latestWound.computeWorldMatrix(true);
      px = latestWound.absolutePosition.x;
      pz = latestWound.absolutePosition.z;
    } else if (j.spine) {
      j.spine.computeWorldMatrix(true);
      px = j.spine.absolutePosition.x;
      pz = j.spine.absolutePosition.z;
    } else if (j.hips) {
      j.hips.computeWorldMatrix(true);
      px = j.hips.absolutePosition.x;
      pz = j.hips.absolutePosition.z;
    }

    if (!npc.bloodPool) {
      const disc = MeshBuilder.CreateDisc('npcBloodPool', { radius: 1.0, tessellation: 14 }, scene);
      disc.isPickable = false;
      disc.material = bloodPoolMat;
      placeDecalOnTerrain(disc, px, pz, targetRadius * 0.5, Math.random() * Math.PI * 2, 0.014);
      disc.scaling.set(0.08, 0.08, 0.08);
      npc.bloodPool = {
        mesh: disc,
        currentScale: 0.08,
        targetScale: targetRadius,
      };
    } else {
      if (targetRadius > npc.bloodPool.targetScale) {
        npc.bloodPool.targetScale = targetRadius;
      }
      if (!npc.settledDead && npc.bloodPool.currentScale < 0.35) {
        placeDecalOnTerrain(
          npc.bloodPool.mesh,
          px,
          pz,
          Math.max(0.18, npc.bloodPool.currentScale),
          npc.phaseOffset,
          0.014
        );
      }
    }
  };

  const spawnGoreChunks = (
    origin: Vector3,
    dir: Vector3,
    count: number,
    spread: number,
    speedMin: number,
    speedMax: number,
    style: 'head' | 'flesh' | 'torso'
  ) => {
    for (let k = 0; k < count; k++) {
      const roll = Math.random();
      const mat =
        style === 'head'
          ? roll < 0.28
            ? goreBoneMat
            : roll < 0.62
              ? goreBrainMat
              : goreChunkMat
          : style === 'torso'
            ? roll < 0.24
              ? goreBoneMat
              : roll < 0.56
                ? goreBrainMat
                : goreChunkMat
            : roll < 0.16
              ? goreBoneMat
              : goreChunkMat;

      const sizeBase = style === 'head' ? 0.036 + Math.random() * 0.054 : 0.028 + Math.random() * 0.042;
      const chunk = MeshBuilder.CreateBox(
        `goreChunk_${vfxSeq++}`,
        {
          width: sizeBase * (0.75 + Math.random() * 0.7),
          height: sizeBase * (0.45 + Math.random() * 0.6),
          depth: sizeBase * (0.75 + Math.random() * 0.7),
        },
        scene
      );
      chunk.isPickable = false;
      chunk.material = mat;
      chunk.position.set(
        origin.x + (Math.random() - 0.5) * 0.07,
        origin.y + (Math.random() - 0.5) * 0.07,
        origin.z + (Math.random() - 0.5) * 0.07
      );
      chunk.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);

      const spd = speedMin + Math.random() * (speedMax - speedMin);
      const vx = dir.x * spd * 0.65 + (Math.random() - 0.5) * spread;
      const vz = dir.z * spd * 0.65 + (Math.random() - 0.5) * spread;
      const vy = (style === 'head' ? 1.5 : 0.85) + Math.random() * (style === 'head' ? 2.6 : 1.7);

      registerGoreNode(chunk);
      activeGoreChunks.push({
        node: chunk,
        vel: new Vector3(vx, vy, vz),
        angVel: new Vector3(
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18
        ),
        halfH: sizeBase * 0.42,
        blurRadius: style === 'head' ? 0.26 : style === 'torso' ? 0.23 : 0.20,
        smearOnLand: k % 2 === 0,
        hasLanded: false,
        settled: false,
      });
    }
  };

  const spawnSeveredLimbProp = (
    part: 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg',
    level: 'forearm' | 'shin' | 'full',
    upperOnly: boolean,
    origin: Vector3,
    dir: Vector3
  ) => {
    const prop = new TransformNode(`severedLimb_${vfxSeq++}`, scene);
    prop.position.copyFrom(origin);
    prop.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);

    const isArm = part === 'leftArm' || part === 'rightArm';
    const segLen = isArm ? (upperOnly ? 0.24 : 0.25) : upperOnly ? 0.34 : 0.34;
    const rad = isArm ? (upperOnly ? 0.056 : 0.046) : upperOnly ? 0.078 : 0.058;

    const sleeve = MeshBuilder.CreateCylinder(
      'severedSleeve',
      { diameter: rad * 2, height: segLen, tessellation: 8 },
      scene
    );
    sleeve.isPickable = false;
    sleeve.material = goreSleeveMat;
    sleeve.parent = prop;

    // Bloody meat cap + broken bone tip at proximal cut
    const meatCap = MeshBuilder.CreateSphere(
      'severedMeat',
      { diameter: rad * 2.02, segments: 5 },
      scene
    );
    meatCap.isPickable = false;
    meatCap.material = goreChunkMat;
    meatCap.parent = prop;
    meatCap.position.set(0, segLen * 0.5, 0);
    meatCap.scaling.set(1.0, 0.42, 1.0);

    const boneTip = MeshBuilder.CreateCylinder(
      'severedBone',
      { diameter: rad * 0.62, height: 0.065, tessellation: 6 },
      scene
    );
    boneTip.isPickable = false;
    boneTip.material = goreBoneMat;
    boneTip.parent = prop;
    boneTip.position.set(0, segLen * 0.5 + 0.025, 0);

    if (upperOnly) {
      const distMeat = MeshBuilder.CreateSphere(
        'severedMeatDist',
        { diameter: rad * 1.9, segments: 5 },
        scene
      );
      distMeat.isPickable = false;
      distMeat.material = goreChunkMat;
      distMeat.parent = prop;
      distMeat.position.set(0, -segLen * 0.5, 0);
      distMeat.scaling.set(1.0, 0.42, 1.0);
    } else if (isArm) {
      const hand = MeshBuilder.CreateBox(
        'severedHand',
        { width: 0.078, height: 0.13, depth: 0.036 },
        scene
      );
      hand.isPickable = false;
      hand.material = goreGloveMat;
      hand.parent = prop;
      hand.position.set(0, -segLen * 0.5 - 0.05, 0);
      if (level === 'full') {
        const upperArm = MeshBuilder.CreateCylinder(
          'severedUpperArm',
          { diameter: 0.108, height: 0.24, tessellation: 8 },
          scene
        );
        upperArm.isPickable = false;
        upperArm.material = goreSleeveMat;
        upperArm.parent = prop;
        upperArm.position.set(0, segLen * 0.5 + 0.09, 0.08);
        upperArm.rotation.x = 0.72;
        meatCap.position.set(0, segLen * 0.5 + 0.19, 0.16);
        boneTip.position.set(0, segLen * 0.5 + 0.21, 0.17);
      }
    } else {
      const boot = MeshBuilder.CreateBox(
        'severedBoot',
        { width: 0.098, height: 0.10, depth: 0.24 },
        scene
      );
      boot.isPickable = false;
      boot.material = goreBootMat;
      boot.parent = prop;
      boot.position.set(0, -segLen * 0.5 - 0.04, 0.055);
      if (level === 'full') {
        const thigh = MeshBuilder.CreateCylinder(
          'severedThigh',
          { diameter: 0.148, height: 0.34, tessellation: 8 },
          scene
        );
        thigh.isPickable = false;
        thigh.material = goreSleeveMat;
        thigh.parent = prop;
        thigh.position.set(0, segLen * 0.5 + 0.15, -0.05);
        thigh.rotation.x = -0.35;
        meatCap.position.set(0, segLen * 0.5 + 0.30, -0.10);
        boneTip.position.set(0, segLen * 0.5 + 0.32, -0.11);
      }
    }

    const limbBlurR = level === 'full' ? 0.36 : 0.28;
    registerGoreNode(prop);
    severedLimbNodes.push({ node: prop, radius: limbBlurR });
    activeGoreChunks.push({
      node: prop,
      vel: new Vector3(
        dir.x * 2.2 + (Math.random() - 0.5) * 2.4,
        1.45 + Math.random() * 1.4,
        dir.z * 2.2 + (Math.random() - 0.5) * 2.4
      ),
      angVel: new Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      ),
      halfH: 0.055,
      blurRadius: limbBlurR,
      smearOnLand: true,
      hasLanded: false,
      settled: false,
    });
  };

  const attachBloodyStump = (
    npc: NpcSoldier,
    parentBone: TransformNode,
    childBone: TransformNode,
    radiusM: number
  ) => {
    npc.instance.root.computeWorldMatrix(true);
    parentBone.computeWorldMatrix(true);
    childBone.computeWorldMatrix(true);
    const invParentWM = Matrix.Invert(parentBone.getWorldMatrix());
    const localChild = Vector3.TransformCoordinates(childBone.absolutePosition, invParentWM);
    const unitScale = Vector3.TransformNormal(Vector3.Up(), invParentWM).length();

    const dirLocal = localChild.lengthSquared() > 1e-6 ? localChild.normalize() : Vector3.Up();
    const qRot = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Up(), dirLocal, qRot);

    // Flush dark arterial cross-section disc recessed at the severed bone edge (no protruding sphere bubble)
    const cap = MeshBuilder.CreateCylinder(
      `stumpCap_${vfxSeq++}`,
      { diameter: radiusM * 1.56 * unitScale, height: 0.018 * unitScale, tessellation: 10 },
      scene
    );
    cap.isPickable = false;
    cap.material = goreChunkMat;
    cap.parent = parentBone;
    cap.position.copyFrom(localChild.subtract(dirLocal.scale(0.006 * unitScale)));
    cap.rotationQuaternion = qRot.clone();
    npc.goreStumps.push(cap);

    const bone = MeshBuilder.CreateCylinder(
      `stumpBone_${vfxSeq++}`,
      { diameter: radiusM * 0.48 * unitScale, height: 0.044 * unitScale, tessellation: 7 },
      scene
    );
    bone.isPickable = false;
    bone.material = goreBoneMat;
    bone.parent = parentBone;
    bone.position.copyFrom(localChild.add(dirLocal.scale(0.012 * unitScale)));
    bone.rotationQuaternion = qRot;
    npc.goreStumps.push(bone);
  };

  const attachTorsoRupture = (npc: NpcSoldier, impactPoint: Vector3) => {
    const j = npc.instance.joints;
    const bone = j.spine ?? j.hips ?? npc.instance.pivot;
    bone.computeWorldMatrix(true);
    const invBoneWM = Matrix.Invert(bone.getWorldMatrix());
    const localHit = Vector3.TransformCoordinates(impactPoint, invBoneWM);
    const unitScale = Vector3.TransformNormal(Vector3.Up(), invBoneWM).length();

    // Paint deep arterial rupture onto uniform texture instead of spawning a giant sphere bubble
    paintBloodStainOnNpc(npc, 'torso', impactPoint, 2.35, true);

    for (let r = 0; r < 2; r++) {
      const rib = MeshBuilder.CreateBox(
        `ribShard_${vfxSeq++}`,
        { width: 0.072 * unitScale, height: 0.012 * unitScale, depth: 0.014 * unitScale },
        scene
      );
      rib.isPickable = false;
      rib.material = goreBoneMat;
      rib.parent = bone;
      rib.position.set(
        localHit.x + (r === 0 ? -0.016 : 0.016) * unitScale,
        localHit.y + (r === 0 ? -0.022 : 0.022) * unitScale,
        localHit.z * 0.92
      );
      rib.rotation.set(0.22, (r === 0 ? -0.32 : 0.32), (r === 0 ? -0.24 : 0.24));
      npc.goreStumps.push(rib);
    }
  };

  const spawnHeadshotGore = (npc: NpcSoldier) => {
    npc.instance.root.computeWorldMatrix(true);
    ensureBloodPool(npc, 0.92);
    let gx = npc.x;
    let gz = npc.z;
    if (npc.instance.joints.head) {
      npc.instance.joints.head.computeWorldMatrix(true);
      const hp = npc.instance.joints.head.absolutePosition;
      gx = hp.x;
      gz = hp.z;
    }
    if (world.getGroundHeight(gx, gz) > npc.y + 0.18) {
      gx = npc.x + (gx - npc.x) * 0.35;
      gz = npc.z + (gz - npc.z) * 0.35;
    }

    // Subtle blood splash decal under the fallen head (slope-aligned, no blocky gore chunks)
    const splash = MeshBuilder.CreateDisc('headSplash', { radius: 0.36, tessellation: 12 }, scene);
    splash.isPickable = false;
    splash.material = bloodPoolMat;
    placeDecalOnTerrain(splash, gx, gz, 0.36, Math.random() * Math.PI * 2, 0.018);
    npc.headGoreMeshes.push(splash);
  };

  const attachWoundHole = (
    npc: NpcSoldier,
    hitZone: HitZone,
    impactPoint: Vector3
  ) => {
    if (npc.wounds.length >= 6) {
      const old = npc.wounds.shift();
      old?.anchor.dispose();
    }
    const j = npc.instance.joints;
    const targetBone =
      hitZone === 'head'
        ? (npc.severedParts.head ? j.neck ?? j.spine : j.head ?? j.spine) ?? npc.instance.pivot
        : hitZone === 'leftArm'
          ? (npc.severedParts.leftArm !== 'none' ? j.spine : j.leftForeArm ?? j.leftArm) ?? j.spine ?? npc.instance.pivot
          : hitZone === 'rightArm'
            ? (npc.severedParts.rightArm !== 'none' ? j.spine : j.rightForeArm ?? j.rightArm) ?? j.spine ?? npc.instance.pivot
            : hitZone === 'leftLeg'
              ? (npc.severedParts.leftLeg !== 'none' ? j.hips : j.leftUpLeg) ?? j.hips ?? npc.instance.pivot
              : hitZone === 'rightLeg'
                ? (npc.severedParts.rightLeg !== 'none' ? j.hips : j.rightUpLeg) ?? j.hips ?? npc.instance.pivot
                : j.spine ?? j.hips ?? npc.instance.pivot;

    targetBone.computeWorldMatrix(true);
    const invBoneWM = Matrix.Invert(targetBone.getWorldMatrix());
    const localHit = Vector3.TransformCoordinates(impactPoint, invBoneWM);

    const anchor = new TransformNode(`woundAnchor_${vfxSeq++}`, scene);
    anchor.parent = targetBone;
    anchor.position.copyFrom(localHit);

    npc.wounds.push({
      anchor,
      bleedTimer: 16.0,
      dripAccum: 0,
    });
  };

  const clearVfx = () => {
    for (const tr of activeTracers) {
      tracerPool.release(tr.mesh);
      tracerTrailPool.release(tr.trail);
    }
    activeTracers.length = 0;
    for (const b of activeBursts) {
      for (const p of b.particles) p.pool.release(p.mesh);
    }
    activeBursts.length = 0;
    for (const d of staticGroundBlood) d.dispose();
    staticGroundBlood.length = 0;
    for (const g of settledGoreNodes) g.dispose();
    settledGoreNodes.length = 0;
    for (const dm of droppedMagazines) {
      if (dm.inTunnel) world.setOutdoorLightsExcluded(dm.meshes, false);
      dm.meshes.forEach((m) => m.dispose());
      dm.pivot.dispose();
    }
    droppedMagazines.length = 0;
    for (const c of physicalCasings) {
      if (c.inTunnel) world.setOutdoorLightsExcluded([c.mesh], false);
      c.mesh.dispose();
    }
    physicalCasings.length = 0;
    for (const wd of worldDamages) {
      const live = wd.meshes.filter((m) => !m.isDisposed());
      if (wd.inTunnel && live.length > 0) world.setOutdoorLightsExcluded(live, false);
      live.forEach((m) => m.dispose());
    }
    worldDamages.length = 0;
    hitClusterSpots.length = 0;
    for (const d of activeWorldDebris) {
      if (!d.mesh.isDisposed()) {
        if (d.inTunnel) world.setOutdoorLightsExcluded([d.mesh], false);
        d.mesh.dispose();
      }
    }
    activeWorldDebris.length = 0;
    severedLimbNodes.length = 0;
    goreGroundSpots.length = 0;
    activeGoreChunks.length = 0;
    muzzleLight.intensity = 0;
    muzzleLightTimer = 0;
    laserBeamMesh.isVisible = false;
    laserDotMesh.isVisible = false;
    laserHaloMesh.isVisible = false;
    laserDotLight.intensity = 0;
  };

  const collectNpcAllMeshes = (npc: NpcSoldier): AbstractMesh[] => {
    const list: AbstractMesh[] = [...npc.instance.meshes];
    if (npc.instance.helmetMesh) list.push(npc.instance.helmetMesh);
    if (npc.instance.heldWeapon) list.push(...npc.instance.heldWeapon.meshes);
    if (npc.instance.leftFlashlight) list.push(...npc.instance.leftFlashlight.meshes);
    for (let i = 0; i < npc.goreStumps.length; i++) list.push(npc.goreStumps[i]);
    for (let i = 0; i < npc.headGoreMeshes.length; i++) list.push(npc.headGoreMeshes[i]);
    for (let i = 0; i < npc.wounds.length; i++) {
      list.push(...npc.wounds[i].anchor.getChildMeshes());
    }
    if (npc.bloodPool) list.push(npc.bloodPool.mesh);
    return list;
  };

  const syncNpcTunnelDarkness = (npc: NpcSoldier, isDark: boolean) => {
    const meshes = collectNpcAllMeshes(npc);
    if (isDark) {
      if (npc.tunnelClonedMats.length === 0) {
        const cloneMap = new Map<PBRMaterial, { mat: PBRMaterial; origEnv: number }>();
        const sharedMeshes: AbstractMesh[] = [...npc.instance.meshes];
        if (npc.instance.heldWeapon) sharedMeshes.push(...npc.instance.heldWeapon.meshes);
        for (let i = 0; i < sharedMeshes.length; i++) {
          const m = sharedMeshes[i];
          if (m === npc.instance.balaclavaMesh) continue;
          const orig = m.material;
          if (!(orig instanceof PBRMaterial)) continue;
          let entry = cloneMap.get(orig);
          if (!entry) {
            const cloned = orig.clone(`npcDarkMat_${vfxSeq++}`);
            cloned.maxSimultaneousLights = 10;
            if (cloned.albedoTexture && cloned.albedoTexture !== orig.albedoTexture) {
              cloned.albedoTexture.dispose();
            }
            cloned.albedoTexture = orig.albedoTexture;
            if (cloned.bumpTexture && cloned.bumpTexture !== orig.bumpTexture) cloned.bumpTexture.dispose();
            cloned.bumpTexture = orig.bumpTexture;
            if (cloned.metallicTexture && cloned.metallicTexture !== orig.metallicTexture) {
              cloned.metallicTexture.dispose();
            }
            cloned.metallicTexture = orig.metallicTexture;
            if (cloned.ambientTexture && cloned.ambientTexture !== orig.ambientTexture) {
              cloned.ambientTexture.dispose();
            }
            cloned.ambientTexture = orig.ambientTexture;
            if (cloned.emissiveTexture && cloned.emissiveTexture !== orig.emissiveTexture) {
              cloned.emissiveTexture.dispose();
            }
            cloned.emissiveTexture = orig.emissiveTexture;
            if (cloned.opacityTexture && cloned.opacityTexture !== orig.opacityTexture) {
              cloned.opacityTexture.dispose();
            }
            cloned.opacityTexture = orig.opacityTexture;
            entry = { mat: cloned, origEnv: orig.environmentIntensity };
            cloneMap.set(orig, entry);
          }
          m.material = entry.mat;
        }
        npc.tunnelClonedMats = Array.from(cloneMap.values());
      }
      world.setOutdoorLightsExcluded(meshes, true);
      for (let i = 0; i < npc.tunnelClonedMats.length; i++) {
        npc.tunnelClonedMats[i].mat.environmentIntensity = 0;
        npc.tunnelClonedMats[i].mat.fogEnabled = false;
      }
      if (npc.instance.helmetMat) {
        npc.instance.helmetMat.environmentIntensity = 0;
        npc.instance.helmetMat.fogEnabled = false;
      }
      if (npc.instance.balaclavaMat) {
        npc.instance.balaclavaMat.environmentIntensity = 0;
        npc.instance.balaclavaMat.fogEnabled = false;
      }
      npc.instance.bloodStainMaterials.forEach((slot) => {
        slot.mat.environmentIntensity = 0;
        slot.mat.fogEnabled = false;
      });
    } else if (npc.tunnelDarkActive) {
      world.setOutdoorLightsExcluded(meshes, false);
      for (let i = 0; i < npc.tunnelClonedMats.length; i++) {
        npc.tunnelClonedMats[i].mat.environmentIntensity = npc.tunnelClonedMats[i].origEnv;
        npc.tunnelClonedMats[i].mat.fogEnabled = true;
      }
      if (npc.instance.helmetMat) {
        npc.instance.helmetMat.environmentIntensity = 0.86;
        npc.instance.helmetMat.fogEnabled = true;
      }
      if (npc.instance.balaclavaMat) {
        npc.instance.balaclavaMat.environmentIntensity = 0.78;
        npc.instance.balaclavaMat.fogEnabled = true;
      }
      npc.instance.bloodStainMaterials.forEach((slot) => {
        slot.mat.environmentIntensity = 0.86;
        slot.mat.fogEnabled = true;
      });
    }
    npc.tunnelDarkActive = isDark;
  };

  const disposeNpcVisuals = (npc: NpcSoldier) => {
    npc.ragdoll?.dispose();
    npc.ragdoll = null;
    world.setOutdoorLightsExcluded(collectNpcAllMeshes(npc), false);
    npc.tunnelClonedMats.forEach((entry) => entry.mat.dispose());
    npc.tunnelClonedMats = [];
    npc.flashlight.dispose();
    npc.flashlightLens.dispose();
    npc.remoteLaserBeam?.dispose();
    npc.remoteLaserMat?.dispose();
    npc.wounds.forEach((w) => w.anchor.dispose());
    npc.wounds = [];
    npc.goreStumps.forEach((m) => m.dispose());
    npc.goreStumps = [];
    npc.bloodPool?.mesh.dispose();
    npc.bloodPool = null;
    npc.headGoreMeshes.forEach((m) => m.dispose());
    npc.headGoreMeshes = [];
    npc.instance.dispose();
    if (npc.swatMats) {
      npc.swatMats.forEach((m) => m.dispose());
      npc.swatMats = [];
    }
    if (npc.swatTextures) {
      npc.swatTextures.forEach((t) => t.dispose());
      npc.swatTextures = [];
    }
  };

  const resetSlidePullState = () => {
    slidePullActive = false;
    slidePullMode = null;
    slidePullTarget = 0;
    slidePullCurrent = 0;
    slideGrabBlend = 0;
    slideGrabReleasing = false;
    slidePullOpenedSound = false;
    slidePullHadOpened = false;
    slidePullEjectedThisPull = false;
    slidePullCanFeedOnClose = false;
  };

  const setWeaponInspect = (active: boolean) => {
    if (!active) {
      weaponInspectActive = false;
      return;
    }
    if (
      loadState !== 'ready' ||
      !playerWeapon ||
      menuOpenState ||
      reloadTimer >= 0 ||
      magCheckActive ||
      cameraAdjustTimer >= 0
    ) {
      return;
    }
    weaponInspectActive = true;
  };

  const toggleWeaponInspect = (): boolean => {
    if (weaponInspectActive) {
      weaponInspectActive = false;
      return false;
    }
    setWeaponInspect(true);
    return weaponInspectActive;
  };

  const triggerReload = () => {
    if (loadState !== 'ready' || !playerWeapon || reloadTimer >= 0 || magCheckActive || slidePullActive || slideGrabReleasing) return;
    weaponInspectActive = false;
    const maxMag = getWeaponMaxMag(selectedWeapon);
    if (getTotalAmmo(selectedWeapon) >= maxMag) return;
    sniperBoltTimer = -1;
    sniperBoltSliceUsesSample = false;
    audio.stopSniperBoltSlice();
    playerWeapon.setBoltCycleProgress?.(null);
    shotgunPumpTimer = -1;
    shotgunPumpBackSoundPlayed = false;
    shotgunPumpHullEjected = false;
    shotgunPumpFwdSoundPlayed = false;
    playerWeapon.setShotgunPumpProgress?.(null);
    continuousMagShots = 0;
    cameraAdjustTimer = -1;
    cameraAdjustNudgeFired = false;
    cameraAdjustSecondNudgeFired = false;
    playerWeapon.setCameraAdjustProgress(null);
    if (playerWeapon.weaponId === 'ak') {
      const akAudio = audio.playAkReload();
      akReloadUsesSample = akAudio.played;
      sniperReloadUsesSample = false;
      reloadDuration = akAudio.durationSec;
    } else if (playerWeapon.weaponId === 'sniper') {
      const sniperAudio = audio.playSniperReload();
      sniperReloadUsesSample = sniperAudio.played;
      akReloadUsesSample = false;
      reloadDuration = sniperAudio.durationSec;
    } else if (playerWeapon.weaponId === 'shotgun') {
      akReloadUsesSample = false;
      sniperReloadUsesSample = false;
      shotgunReloadShellsToAdd = Math.max(1, maxMag - getTotalAmmo('shotgun'));
      shotgunReloadShellsAdded = 0;
      shotgunReloadNeedsPump = !chamberByWeapon.shotgun || shotgunSpentHullInChamber;
      shotgunReloadPumpBackPlayed = false;
      shotgunReloadPumpFwdPlayed = false;
      let activeHostilesAtReload = 0;
      for (let k = 0; k < npcSoldiers.length; k++) {
        if (npcSoldiers[k].status === 'active') activeHostilesAtReload++;
      }
      const isInCombat =
        activeHostilesAtReload > 0 || latestPlayerSuppression > 0.14 || recoilHeat > 0.18;
      const stressLevel = Math.min(
        1,
        latestPlayerSuppression * 0.65 +
          recoilHeat * 0.35 +
          (activeHostilesAtReload > 0 ? 0.22 : 0)
      );
      const fumbleProb = isInCombat ? Math.min(0.42, 0.18 + stressLevel * 0.24) : 0;
      shotgunReloadSchedule = [];
      let cursorSec = 0.20;
      for (let s = 0; s < shotgunReloadShellsToAdd; s++) {
        const hasFumble = isInCombat && Math.random() < fumbleProb;
        const stepDur = hasFumble ? 0.84 : 0.54;
        shotgunReloadSchedule.push({
          startSec: cursorSec,
          endSec: cursorSec + stepDur,
          hasFumble,
          pickSoundPlayed: false,
          fumbleSoundPlayed: false,
          fumbleSideSign: Math.random() < 0.5 ? -1 : 1,
        });
        cursorSec += stepDur;
      }
      shotgunShellPhaseEnd = cursorSec;
      reloadDuration = shotgunShellPhaseEnd + (shotgunReloadNeedsPump ? 0.68 : 0.22);
    } else {
      akReloadUsesSample = false;
      sniperReloadUsesSample = false;
      reloadDuration = 3.85;
    }
    reloadTimer = 0;
    reloadIsMagCheck = false;
    reloadCatchFired = false;
    reloadMagOutFired = false;
    reloadMagDropped = false;
    reloadFumble1Fired = false;
    reloadFumble2Fired = false;
    reloadFumble3Fired = false;
    reloadMagHookFired = false;
    reloadMagInFired = false;
    reloadMagTapFired = false;
    reloadBoltPullFired = false;
    reloadChamberEjected = false;
    reloadBoltFired = false;
    reloadRefilled = false;
    pendingChamberEject = null;
    playerWeapon.playAnim('reload', false, 1.0);
  };

  const triggerQuickChamberRack = () => {
    if (loadState !== 'ready' || !playerWeapon || reloadTimer >= 0 || magCheckActive || slidePullActive || slideGrabReleasing) return;
    const isAkOnly = playerWeapon.weaponId === 'ak';
    const isSniperOnly = playerWeapon.weaponId === 'sniper';
    const isShotgunOnly = playerWeapon.weaponId === 'shotgun';
    if (isSniperOnly) {
      sniperBoltTimer = 0;
      sniperBoltSliceUsesSample = false;
      sniperBoltPullPlayed = false;
      sniperBoltShellEjected = !sniperSpentCaseInChamber;
      sniperBoltRackPlayed = false;
      return;
    }
    if (isShotgunOnly) {
      shotgunPumpTimer = 0;
      shotgunPumpBackSoundPlayed = false;
      shotgunPumpHullEjected = !shotgunSpentHullInChamber && !chamberByWeapon.shotgun;
      shotgunPumpFwdSoundPlayed = false;
      return;
    }
    reloadIsMagCheck = true;
    akReloadUsesSample = false;
    sniperReloadUsesSample = false;
    reloadDuration = isAkOnly ? 3.92 : 3.60;
    reloadTimer = (isAkOnly ? 0.78 : 0.85) * reloadDuration;
    reloadCatchFired = true;
    reloadMagOutFired = true;
    reloadMagDropped = true;
    reloadFumble1Fired = true;
    reloadFumble2Fired = true;
    reloadFumble3Fired = true;
    reloadMagHookFired = true;
    reloadMagInFired = true;
    reloadMagTapFired = true;
    reloadBoltPullFired = false;
    reloadChamberEjected = false;
    reloadBoltFired = false;
    reloadRefilled = true;
    pendingChamberEject = null;
    playerWeapon.playAnim('reload', false, 1.0);
  };

  const setMagCheckHeld = (holding: boolean) => {
    magCheckHeld = holding;
    if (!holding) return;
    if (loadState !== 'ready' || !playerWeapon || reloadTimer >= 0 || magCheckActive || slidePullActive || slideGrabReleasing) return;
    if (playerWeapon.weaponId === 'shotgun') {
      triggerReload();
      return;
    }
    weaponInspectActive = false;
    sniperBoltTimer = -1;
    sniperBoltSliceUsesSample = false;
    audio.stopSniperBoltSlice();
    playerWeapon.setBoltCycleProgress?.(null);
    continuousMagShots = 0;
    cameraAdjustTimer = -1;
    cameraAdjustNudgeFired = false;
    cameraAdjustSecondNudgeFired = false;
    playerWeapon.setCameraAdjustProgress(null);
    magCheckActive = true;
    magCheckT = 0;
    magCheckAbortReverse = false;
    magCheckCatchFired = false;
    magCheckOutFired = false;
    playerWeapon.playAnim('reload', false, 1.0);
  };

  const initGlockSlidePull = (mode: 'pointer' | 'key', dirX: number, dirY: number) => {
    if (!playerWeapon) return;
    sniperBoltTimer = -1;
    sniperBoltSliceUsesSample = false;
    continuousMagShots = 0;
    cameraAdjustTimer = -1;
    cameraAdjustNudgeFired = false;
    cameraAdjustSecondNudgeFired = false;
    playerWeapon.setCameraAdjustProgress(null);
    slidePullActive = true;
    slidePullMode = mode;
    slideGrabReleasing = false;
    slidePullDirX = dirX;
    slidePullDirY = dirY;
    if (slidePullCurrent <= 0.04) {
      slidePullTarget = 0;
      slidePullOpenedSound = false;
      slidePullHadOpened = false;
      slidePullEjectedThisPull = false;
      slidePullCanFeedOnClose = !chamberByWeapon.glock && magAmmoByWeapon.glock > 0;
    } else {
      slidePullTarget = slidePullCurrent;
    }
    playerWeapon.playAnim('reload', false, 1.0);
  };

  const tryBeginGlockSlidePullAtScreenPoint = (normX: number, normY: number): boolean => {
    if (
      loadState !== 'ready' ||
      !playerWeapon ||
      selectedWeapon !== 'glock' ||
      reloadTimer >= 0 ||
      magCheckActive ||
      menuOpenState ||
      tabletRaiseBlend >= 0.05 ||
      cameraAdjustTimer >= 0 ||
      !lastActiveCamera ||
      !playerWeapon.getGlockSlideScreenRect
    ) {
      return false;
    }
    const rect = playerWeapon.getGlockSlideScreenRect(lastActiveCamera, lastActiveLensDistortion);
    if (!rect) return false;
    if (normX < rect.minX || normX > rect.maxX || normY < rect.minY || normY > rect.maxY) {
      return false;
    }
    initGlockSlidePull('pointer', rect.pullDirX, rect.pullDirY);
    return true;
  };

  const beginGlockSlidePullKeyHold = (): boolean => {
    if (
      loadState !== 'ready' ||
      !playerWeapon ||
      selectedWeapon !== 'glock' ||
      reloadTimer >= 0 ||
      magCheckActive ||
      menuOpenState ||
      tabletRaiseBlend >= 0.05 ||
      cameraAdjustTimer >= 0
    ) {
      return false;
    }
    let dirX = -0.82;
    let dirY = 0.56;
    if (lastActiveCamera && playerWeapon.getGlockSlideScreenRect) {
      const rect = playerWeapon.getGlockSlideScreenRect(lastActiveCamera, lastActiveLensDistortion);
      if (rect) {
        dirX = rect.pullDirX;
        dirY = rect.pullDirY;
      }
    }
    initGlockSlidePull('key', dirX, dirY);
    return true;
  };

  const dragGlockSlidePull = (deltaNormX: number, deltaNormY: number) => {
    if (!slidePullActive) return;
    const proj = deltaNormX * slidePullDirX + deltaNormY * slidePullDirY;
    const sens = slidePullMode === 'key' ? 2.6 : 3.6;
    const prevTarget = slidePullTarget;
    slidePullTarget = Math.max(0, Math.min(1, slidePullTarget + proj * sens));
    if (slidePullTarget < 0.10 && prevTarget >= 0.10 && !chamberByWeapon.glock && magAmmoByWeapon.glock > 0 && slidePullHadOpened) {
      slidePullCanFeedOnClose = true;
    }
  };

  const endGlockSlidePull = () => {
    if (!slidePullActive) return;
    slidePullActive = false;
    slidePullMode = null;
    slidePullTarget = 0;
    slideGrabReleasing = true;
  };

  const rebuildPlayerWeapon = () => {
    if (disposed || loadState !== 'ready') return;
    weaponInspectActive = false;
    weaponInspectBlend = 0;
    resetSlidePullState();
    reloadTimer = -1;
    reloadIsMagCheck = false;
    reloadChamberEjected = false;
    pendingChamberEject = null;
    magCheckHeld = false;
    magCheckActive = false;
    magCheckT = 0;
    magCheckAbortReverse = false;
    akReloadUsesSample = false;
    sniperReloadUsesSample = false;
    audio.stopAkReload();
    audio.stopSniperReload();
    audio.stopSniperBoltSlice();
    audio.stopGlockReload();
    sniperBoltTimer = -1;
    sniperBoltSliceUsesSample = false;
    shotgunPumpTimer = -1;
    shotgunPumpBackSoundPlayed = false;
    shotgunPumpHullEjected = false;
    shotgunPumpFwdSoundPlayed = false;
    sniperScopeBlend = 0;
    continuousMagShots = 0;
    cameraAdjustTimer = -1;
    cameraAdjustNudgeFired = false;
    cameraAdjustSecondNudgeFired = false;
    reloadBumpX = 0;
    reloadBumpXVel = 0;
    reloadBumpY = 0;
    reloadBumpYVel = 0;
    reloadBumpZ = 0;
    reloadBumpZVel = 0;
    reloadBumpPitch = 0;
    reloadBumpPitchVel = 0;
    reloadBumpYaw = 0;
    reloadBumpYawVel = 0;
    reloadBumpRoll = 0;
    reloadBumpRollVel = 0;
    vmRecoilX = 0;
    vmRecoilXVel = 0;
    vmRecoilY = 0;
    vmRecoilYVel = 0;
    vmRecoilZ = 0;
    vmRecoilZVel = 0;
    vmRecoilPitch = 0;
    vmRecoilPitchVel = 0;
    vmRecoilYaw = 0;
    vmRecoilYawVel = 0;
    vmRecoilRoll = 0;
    vmRecoilRollVel = 0;
    vmClimbPitch = 0;
    vmClimbYaw = 0;
    vmClimbDelay = 0;
    recoilHeat = 0;
    playerFireCooldown = 0;
    aimBlendVel = 0;
    swayYawVel = 0;
    swayPitchVel = 0;
    swayXVel = 0;
    swayYVel = 0;
    swayRollVel = 0;
    strafeBankVel = 0;
    strafeShiftXVel = 0;
    freeYawRollVel = 0;
    vmAirY = 0;
    vmAirYVel = 0;
    vmAirPitch = 0;
    vmAirPitchVel = 0;
    vmMomZ = 0;
    vmMomZVel = 0;
    vmMomPitch = 0;
    vmMomPitchVel = 0;
    vmMomRoll = 0;
    vmMomRollVel = 0;
    playerWeapon?.dispose();
    playerWeapon = null;
    weaponMount?.dispose();
    weaponMount = null;

    const wc = weaponContainers.get(selectedWeapon);
    const akArms = weaponContainers.get('ak');
    if (wc && ((selectedWeapon !== 'sniper' && selectedWeapon !== 'shotgun') || akArms)) {
      weaponMount = new TransformNode('fpWeaponMount', scene);
      playerWeapon = createFirstPersonWeaponRig(
        selectedWeapon,
        wc,
        scene,
        akArms,
        currentGraphicsQuality,
        npcMeshLookup
      );
      playerWeapon.setDeviceMode(tacticalDevice, false);
      playerWeapon.setHidden(weaponHideBlend > 0.96);
      playerWeapon.root.parent = weaponMount;
    }
  };

  const rebuildPlayerTablet = () => {
    playerTablet?.dispose();
    playerTablet = null;
    const glockC = weaponContainers.get('glock');
    if (tabletContainer && glockC) {
      playerTablet = createFirstPersonTabletRig(tabletContainer, glockC, scene);
      playerTablet.setVisible(tabletRaiseBlend > 0.008);
    }
  };

  const microTex = createTacticalMicroTextures(scene);

  const syncPlayerBodyTunnelDarkness = (isDark: boolean) => {
    if (!playerBodyInst || playerBodyTunnelDark === isDark) return;
    playerBodyTunnelDark = isDark;
    const meshes = playerBodyInst.meshes;
    if (isDark) {
      if (playerBodyDarkMats.length === 0) {
        const cloneMap = new Map<PBRMaterial, { mat: PBRMaterial; origEnv: number }>();
        for (let i = 0; i < meshes.length; i++) {
          const m = meshes[i];
          if (!m.isVisible) continue;
          const orig = m.material;
          if (!(orig instanceof PBRMaterial)) continue;
          let entry = cloneMap.get(orig);
          if (!entry) {
            const cloned = orig.clone(`pBodyDarkMat_${vfxSeq++}`);
            cloned.maxSimultaneousLights = 10;
            if (cloned.albedoTexture && cloned.albedoTexture !== orig.albedoTexture) {
              cloned.albedoTexture.dispose();
            }
            cloned.albedoTexture = orig.albedoTexture;
            if (cloned.bumpTexture && cloned.bumpTexture !== orig.bumpTexture) cloned.bumpTexture.dispose();
            cloned.bumpTexture = orig.bumpTexture;
            if (cloned.metallicTexture && cloned.metallicTexture !== orig.metallicTexture) {
              cloned.metallicTexture.dispose();
            }
            cloned.metallicTexture = orig.metallicTexture;
            if (cloned.ambientTexture && cloned.ambientTexture !== orig.ambientTexture) {
              cloned.ambientTexture.dispose();
            }
            cloned.ambientTexture = orig.ambientTexture;
            if (cloned.emissiveTexture && cloned.emissiveTexture !== orig.emissiveTexture) {
              cloned.emissiveTexture.dispose();
            }
            cloned.emissiveTexture = orig.emissiveTexture;
            if (cloned.opacityTexture && cloned.opacityTexture !== orig.opacityTexture) {
              cloned.opacityTexture.dispose();
            }
            cloned.opacityTexture = orig.opacityTexture;
            entry = { mat: cloned, origEnv: orig.environmentIntensity };
            cloneMap.set(orig, entry);
          }
          m.material = entry.mat;
        }
        playerBodyDarkMats = Array.from(cloneMap.values());
      }
      world.setOutdoorLightsExcluded(meshes, true);
      for (let i = 0; i < playerBodyDarkMats.length; i++) {
        playerBodyDarkMats[i].mat.environmentIntensity = 0;
        playerBodyDarkMats[i].mat.fogEnabled = false;
      }
    } else {
      world.setOutdoorLightsExcluded(meshes, false);
      for (let i = 0; i < playerBodyDarkMats.length; i++) {
        playerBodyDarkMats[i].mat.environmentIntensity = playerBodyDarkMats[i].origEnv;
        playerBodyDarkMats[i].mat.fogEnabled = true;
      }
    }
  };

  const disposePlayerBody = () => {
    playerBodySwatGen++;
    if (playerBodyInst) {
      world.setOutdoorLightsExcluded(playerBodyInst.meshes, false);
      playerBodyInst.dispose();
      playerBodyInst = null;
    }
    for (let i = 0; i < playerBodyDarkMats.length; i++) {
      playerBodyDarkMats[i].mat.dispose();
    }
    playerBodyDarkMats = [];
    for (let i = 0; i < playerBodySwatMats.length; i++) {
      playerBodySwatMats[i].dispose();
    }
    playerBodySwatMats = [];
    for (let i = 0; i < playerBodySwatTextures.length; i++) {
      playerBodySwatTextures[i].dispose();
    }
    playerBodySwatTextures = [];
    playerBodyTunnelDark = false;
  };

  let latestRemoteSnapshots: RemotePlayerSnapshot[] = [];
  let latestLocalPlayerId: string | null = null;

  const applySwatSkinToSoldier = (
    inst: SoldierInstance,
    outMats: PBRMaterial[],
    outTextures: DynamicTexture[],
    isStillValid?: () => boolean
  ) => {
    const decodeSource = async (tex: Texture): Promise<HTMLCanvasElement | null> => {
      const buf = (tex as unknown as { _buffer?: Uint8Array | ArrayBufferView; _mimeType?: string })._buffer;
      const mime = (tex as unknown as { _mimeType?: string })._mimeType || 'image/jpeg';
      if (buf && typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
        try {
          const bytes =
            buf instanceof Uint8Array
              ? new Uint8Array(buf)
              : new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
          const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
          const canvas = document.createElement('canvas');
          canvas.width = 512;
          canvas.height = 512;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(bmp, 0, 0, 512, 512);
          }
          bmp.close();
          return ctx ? canvas : null;
        } catch {
          return null;
        }
      }
      return null;
    };

    const pendingRefines: Array<{
      origTex: Texture;
      dynTex: DynamicTexture;
      role: 'jacket' | 'pants';
      invertY: boolean;
    }> = [];

    for (let i = 0; i < inst.meshes.length; i++) {
      const m = inst.meshes[i];
      if (!m.isVisible) continue;
      const role: 'jacket' | 'pants' | null = /Object_8/i.test(m.name)
        ? 'jacket'
        : /Object_7/i.test(m.name)
          ? 'pants'
          : null;
      if (!role) continue;
      const origMat = m.material;
      if (!(origMat instanceof PBRMaterial)) continue;

      const origTex = origMat.albedoTexture;
      const invertY = origTex instanceof Texture ? Boolean(origTex.invertY) : false;
      const cachedSrc = origTex ? sourceTexCanvasCache.get(origTex.uniqueId) : undefined;
      // Paint tactical SWAT MultiCam-Black immediately (using cached decoded fabric folds when available)
      const swatTex = buildSwatCamoTextureSync(cachedSrc ?? null, role, invertY, scene, 'player');
      const clonedMat = origMat.clone(`swatMat_${role}_${vfxSeq++}`);
      clonedMat.maxSimultaneousLights = 10;
      if (clonedMat.bumpTexture && clonedMat.bumpTexture !== origMat.bumpTexture) clonedMat.bumpTexture.dispose();
      clonedMat.bumpTexture = origMat.bumpTexture;
      if (clonedMat.metallicTexture && clonedMat.metallicTexture !== origMat.metallicTexture) clonedMat.metallicTexture.dispose();
      clonedMat.metallicTexture = origMat.metallicTexture;
      if (clonedMat.ambientTexture && clonedMat.ambientTexture !== origMat.ambientTexture) clonedMat.ambientTexture.dispose();
      clonedMat.ambientTexture = origMat.ambientTexture;
      if (clonedMat.emissiveTexture && clonedMat.emissiveTexture !== origMat.emissiveTexture) clonedMat.emissiveTexture.dispose();
      clonedMat.emissiveTexture = origMat.emissiveTexture;
      if (clonedMat.opacityTexture && clonedMat.opacityTexture !== origMat.opacityTexture) clonedMat.opacityTexture.dispose();
      clonedMat.opacityTexture = origMat.opacityTexture;
      if (clonedMat.albedoTexture && clonedMat.albedoTexture !== origMat.albedoTexture) {
        clonedMat.albedoTexture.dispose();
      }
      clonedMat.albedoTexture = swatTex;
      clonedMat.albedoColor = Color3.White();
      clonedMat.roughness = role === 'pants' ? 0.72 : 0.70;
      clonedMat.metallic = 0.08;
      clonedMat.environmentIntensity = 0.68;
      clonedMat.directIntensity = 1.24;
      if (!IS_MOBILE) {
        clonedMat.sheen.isEnabled = true;
        clonedMat.sheen.intensity = 0.22;
        clonedMat.sheen.roughness = 0.66;
        clonedMat.sheen.color = new Color3(0.30, 0.33, 0.38);
      }
      m.material = clonedMat;
      outTextures.push(swatTex);
      outMats.push(clonedMat);

      if (!cachedSrc && origTex instanceof Texture) {
        pendingRefines.push({ origTex, dynTex: swatTex, role, invertY });
      }
    }

    if (pendingRefines.length > 0) {
      void (async () => {
        const decodedCache = new Map<number, HTMLCanvasElement | null>();
        for (let i = 0; i < pendingRefines.length; i++) {
          if (disposed || (isStillValid && !isStillValid())) return;
          const item = pendingRefines[i];
          let srcCanvas: HTMLCanvasElement | null = null;
          if (sourceTexCanvasCache.has(item.origTex.uniqueId)) {
            srcCanvas = sourceTexCanvasCache.get(item.origTex.uniqueId) ?? null;
          } else if (decodedCache.has(item.origTex.uniqueId)) {
            srcCanvas = decodedCache.get(item.origTex.uniqueId) ?? null;
          } else {
            srcCanvas = await decodeSource(item.origTex);
            decodedCache.set(item.origTex.uniqueId, srcCanvas);
            if (srcCanvas) {
              sourceTexCanvasCache.set(item.origTex.uniqueId, srcCanvas);
            }
          }
          if (disposed || (isStillValid && !isStillValid())) return;
          if (srcCanvas) {
            paintSwatCamoOnDynamicTexture(item.dynTex, srcCanvas, item.role, item.invertY, scene, 'player');
          }
        }
      })();
    }
  };

  const resetNpcBloodStains = (npc: NpcSoldier) => {
    npc.instance.bloodStainMaterials.forEach((slot, mesh) => {
      if (mesh === npc.instance.balaclavaMesh && npc.instance.balaclavaTex) {
        const bTex = npc.instance.balaclavaTex;
        const sz = bTex.getSize();
        const texSize = sz.width || 256;
        const ctx = bTex.getContext() as unknown as CanvasRenderingContext2D;
        ctx.fillStyle = '#17181b';
        ctx.fillRect(0, 0, texSize, texSize);
        const stepX = texSize === 512 ? 4 : 3;
        const stepY = texSize === 512 ? 5 : 4;
        for (let x = 0; x < texSize; x += stepX) {
          ctx.fillStyle = x % (stepX * 2) === 0 ? 'rgba(46, 48, 53, 0.40)' : 'rgba(9, 10, 12, 0.48)';
          ctx.fillRect(x, 0, 1.5, texSize);
        }
        for (let y = 0; y < texSize; y += stepY) {
          ctx.fillStyle = 'rgba(30, 32, 36, 0.28)';
          ctx.fillRect(0, y, texSize, 1.5);
        }
        bTex.update(false);
        return;
      }
      if (slot.origMat) {
        mesh.material = slot.origMat;
      }
      if (slot.dynTex !== npc.instance.balaclavaTex) {
        slot.dynTex.dispose();
      }
      if (slot.mat !== npc.instance.balaclavaMat) {
        slot.mat.dispose();
      }
    });
    npc.instance.bloodStainMaterials.clear();
  };

  const applyPlayerBodySwatSkin = (inst: SoldierInstance) => {
    const myGen = ++playerBodySwatGen;
    applySwatSkinToSoldier(inst, playerBodySwatMats, playerBodySwatTextures, () => myGen === playerBodySwatGen);
  };

  const swapRemoteNpcWeapon = (npc: NpcSoldier, nextWeaponId: WeaponId) => {
    if (npc.weaponId === nextWeaponId && npc.instance.heldWeapon) return;
    if (npc.instance.heldWeapon) {
      world.setOutdoorLightsExcluded(npc.instance.heldWeapon.meshes, false);
      npc.instance.heldWeapon.dispose();
      npc.instance.heldWeapon = undefined;
    }
    npc.weaponId = nextWeaponId;
    npc.maxAmmo = getWeaponMaxMag(nextWeaponId);
    npc.remoteSniperBoltTimer = -1;
    npc.remoteShotgunPumpTimer = -1;
    const wContainer = weaponContainers.get(nextWeaponId);
    if (npc.instance.isRigged && wContainer) {
      const held = createNormalizedWeapon(
        nextWeaponId,
        wContainer,
        `remote_${npc.remoteId ?? 'swat'}_${nextWeaponId}_${vfxSeq++}`,
        world,
        scene,
        true,
        true
      );
      npc.instance.heldWeapon = held;
      held.root.position.set(npc.x, npc.y + 1.38, npc.z);
      held.root.computeWorldMatrix(true);
      const shouldShow = npc.status !== 'dead' || npc.weaponDropState !== null;
      for (let mIdx = 0; mIdx < held.meshes.length; mIdx++) {
        const m = held.meshes[mIdx];
        m.setEnabled(true);
        m.isVisible = shouldShow;
        m.alwaysSelectAsActiveMesh = true;
        m.computeWorldMatrix(true);
        m.refreshBoundingInfo({ applySkeleton: false, applyMorph: false });
      }
      if (npc.tunnelDarkActive) {
        const cloneMap = new Map<PBRMaterial, { mat: PBRMaterial; origEnv: number }>();
        for (let mIdx = 0; mIdx < held.meshes.length; mIdx++) {
          const m = held.meshes[mIdx];
          const orig = m.material;
          if (!(orig instanceof PBRMaterial)) continue;
          let entry = cloneMap.get(orig);
          if (!entry) {
            const cloned = orig.clone(`npcDarkWpnMat_${vfxSeq++}`);
            cloned.maxSimultaneousLights = 10;
            if (cloned.albedoTexture && cloned.albedoTexture !== orig.albedoTexture) {
              cloned.albedoTexture.dispose();
            }
            cloned.albedoTexture = orig.albedoTexture;
            if (cloned.bumpTexture && cloned.bumpTexture !== orig.bumpTexture) cloned.bumpTexture.dispose();
            cloned.bumpTexture = orig.bumpTexture;
            if (cloned.metallicTexture && cloned.metallicTexture !== orig.metallicTexture) {
              cloned.metallicTexture.dispose();
            }
            cloned.metallicTexture = orig.metallicTexture;
            if (cloned.ambientTexture && cloned.ambientTexture !== orig.ambientTexture) {
              cloned.ambientTexture.dispose();
            }
            cloned.ambientTexture = orig.ambientTexture;
            if (cloned.emissiveTexture && cloned.emissiveTexture !== orig.emissiveTexture) {
              cloned.emissiveTexture.dispose();
            }
            cloned.emissiveTexture = orig.emissiveTexture;
            if (cloned.opacityTexture && cloned.opacityTexture !== orig.opacityTexture) {
              cloned.opacityTexture.dispose();
            }
            cloned.opacityTexture = orig.opacityTexture;
            entry = { mat: cloned, origEnv: orig.environmentIntensity };
            cloneMap.set(orig, entry);
            npc.tunnelClonedMats.push(entry);
          }
          entry.mat.environmentIntensity = 0;
          entry.mat.fogEnabled = false;
          m.material = entry.mat;
        }
        world.setOutdoorLightsExcluded(held.meshes, true);
      }
    }
  };

  const spawnRemoteSwatPlayer = (rp: RemotePlayerSnapshot): NpcSoldier | null => {
    if (!enemyContainer) return null;
    const sy = world.getGroundHeight(rp.x, rp.z);
    const inst = createSoldierInstance(
      enemyContainer,
      `remote_${rp.id}_${vfxSeq++}`,
      rp.weaponId,
      weaponContainers,
      world,
      scene,
      microTex.fabricBump,
      microTex.grimeBump
    );
    const swatMats: PBRMaterial[] = [];
    const swatTextures: DynamicTexture[] = [];
    applySwatSkinToSoldier(inst, swatMats, swatTextures, () => !disposed && npcSoldiers.includes(npc));

    if (rp.isCrouching) {
      inst.crouchBlend = 1.0;
    }
    inst.root.position.set(rp.x, rp.y || sy, rp.z);

    const npcFlashlight = new SpotLight(
      `remoteFlash_${rp.id}_${vfxSeq++}`,
      new Vector3(rp.x, (rp.y || sy) + 1.25, rp.z),
      new Vector3(0, 0, -1),
      1.08,
      3.9,
      scene
    );
    npcFlashlight.diffuse = new Color3(0.96, 0.98, 1.0);
    npcFlashlight.specular = new Color3(0.94, 0.97, 1.0);
    npcFlashlight.range = 78;
    npcFlashlight.intensity = 0;

    const flashlightLens = MeshBuilder.CreatePlane(
      `remoteFlashLens_${rp.id}_${vfxSeq++}`,
      { size: 0.14 },
      scene
    );
    flashlightLens.material = npcFlashLensMat;
    flashlightLens.billboardMode = Mesh.BILLBOARDMODE_ALL;
    flashlightLens.isPickable = false;
    flashlightLens.isVisible = false;

    const remoteLaserMat = new StandardMaterial(`remoteLaserMat_${rp.id}_${vfxSeq++}`, scene);
    remoteLaserMat.emissiveColor = new Color3(1.0, 0.08, 0.06);
    remoteLaserMat.disableLighting = true;
    remoteLaserMat.alpha = 0.42;
    const remoteLaserBeam = MeshBuilder.CreateCylinder(
      `remoteLaser_${rp.id}_${vfxSeq++}`,
      { diameter: 0.0045, height: 1, tessellation: 6 },
      scene
    );
    remoteLaserBeam.rotation.x = Math.PI * 0.5;
    remoteLaserBeam.material = remoteLaserMat;
    remoteLaserBeam.isPickable = false;
    remoteLaserBeam.isVisible = false;

    const npc: NpcSoldier = {
      team: 'enemy',
      weaponId: rp.weaponId,
      instance: inst,
      waypoints: [[rp.x, rp.z]],
      waypointIdx: 0,
      x: rp.x,
      y: rp.y || sy,
      z: rp.z,
      yaw: rp.yaw,
      aimPitch: rp.pitch,
      stridePhase: rp.stridePhase,
      prevStrideSin: Math.sin(rp.stridePhase),
      crawlPhase: rp.stridePhase,
      pauseTimer: 0,
      crouching: rp.isCrouching,
      phaseOffset: (npcSoldiers.length + 1) * 1.37,
      hp: rp.hp,
      partHp: { head: 80, torso: 135, leftArm: 52, rightArm: 52, leftLeg: 56, rightLeg: 56 },
      severedParts: { head: false, torsoRuptured: false, leftArm: 'none', rightArm: 'none', leftLeg: 'none', rightLeg: 'none' },
      status: !rp.alive ? 'dead' : 'active',
      deathDir: 1,
      deathStyle: 'supine_sprawl',
      deadSeed: 0.42,
      deathEndYaw: 0,
      deathStartPitch: 0,
      deathStartYaw: 0,
      deathStartRoll: 0,
      deathStartHipDropM: 0,
      wallNormalX: 0,
      wallNormalZ: 0,
      wallTargetX: rp.x,
      wallTargetZ: rp.z,
      fallVelX: 0,
      fallVelZ: 0,
      vy: 0,
      grounded: !rp.isAirborne,
      slopeVx: 0,
      slopeVz: 0,
      flinchTimer: 0,
      recoilKick: 0,
      fireCooldown: 0,
      burstRemaining: 0,
      ammo: getWeaponMaxMag(rp.weaponId),
      maxAmmo: getWeaponMaxMag(rp.weaponId),
      reloadTimer: 0,
      reloadDuration: 2.5,
      coverTimer: 0,
      alertTimer: 0,
      suppressTimer: 0,
      lastThreatX: rp.x,
      lastThreatY: (rp.y || sy) + 1.35,
      lastThreatZ: rp.z,
      knowsPlayerPos: false,
      wounds: [],
      goreStumps: [],
      bloodPool: null,
      crawlBloodAccum: 0,
      headGoreMeshes: [],
      injuredSide: 'left',
      fatalZone: null,
      pendingHeadGore: false,
      deathProgress: !rp.alive ? 1 : 0,
      fallPitchDir: 1,
      hitHeadVelP: 0,
      hitHeadVelR: 0,
      hitHeadOffP: 0,
      hitHeadOffR: 0,
      hitTorsoVelP: 0,
      hitTorsoVelR: 0,
      hitTorsoOffP: 0,
      hitTorsoOffR: 0,
      hitLimbVelL: 0,
      hitLimbVelR: 0,
      hitLimbOffL: 0,
      hitLimbOffR: 0,
      hitSlideVx: 0,
      hitSlideVz: 0,
      weaponDropState: null,
      hasHelmet: true,
      helmetDropState: null,
      settledDead: !rp.alive,
      losCheckTimer: 0,
      cachedThreatNpcIdx: -2,
      blurVisTimer: 0,
      cachedBlurVisible: true,
      flashlight: npcFlashlight,
      flashlightLens,
      forcedCrouch: false,
      bleedRate: 0,
      agonyType: 'chest',
      agonyGroanTimer: 2,
      diedFromAgony: false,
      tunnelDarkActive: false,
      tunnelClonedMats: [],
      deathStartCrouchBlend: 0,
      sightExposure: 0,
      suspicionLookTimer: 0,
      ragdoll: null,
      preDeathBuf: createPreDeathSnapshotBuffer(),
      latestPreDeathState: null,
      moveVelX: 0,
      moveVelY: 0,
      moveVelZ: 0,
      isRemotePlayer: true,
      remoteId: rp.id,
      remoteCallsign: rp.callsign,
      remoteTargetX: rp.x,
      remoteTargetY: rp.y || sy,
      remoteTargetZ: rp.z,
      remoteTargetYaw: rp.yaw,
      remoteTargetAimPitch: rp.pitch,
      remoteSpeedMs: rp.speedMs,
      remoteFwdSpeed: rp.fwdSpeed,
      remoteStrafeSpeed: rp.strafeSpeed,
      remoteLeanValue: rp.leanValue,
      remoteProneBlend: rp.proneBlend,
      remoteIsProne: rp.isProne,
      remoteIsCrawling: rp.isCrawling,
      remoteIsSliding: rp.isSliding,
      remoteIsAirborne: rp.isAirborne,
      remoteIsAiming: rp.isAiming,
      remoteFlashlightOn: rp.flashlightOn,
      remoteTacticalDevice: rp.tacticalDevice,
      remoteIsReloading: rp.isReloading,
      remoteWasReloading: rp.isReloading,
      remoteIsInspecting: rp.isInspecting,
      remoteIsMagChecking: Boolean(rp.isMagChecking),
      remoteWasMagChecking: Boolean(rp.isMagChecking),
      remoteIsSlidePulling: Boolean(rp.isSlidePulling),
      remoteReloadFrac: rp.reloadFrac ?? 0,
      remoteSlidePullFrac: rp.slidePullFrac ?? 0,
      remoteInspectBlend: rp.isInspecting ? 1 : 0,
      remoteMagCheckBlend: rp.isMagChecking ? 1 : 0,
      remoteSlidePullBlend: rp.isSlidePulling ? 1 : 0,
      remoteSniperBoltTimer: -1,
      remoteShotgunPumpTimer: -1,
      swatMats,
      swatTextures,
      remoteLaserBeam,
      remoteLaserMat,
    };

    for (let mIdx = 0; mIdx < inst.meshes.length; mIdx++) {
      npcMeshLookup.set(inst.meshes[mIdx], npc);
    }
    if (inst.balaclavaMesh) {
      npcMeshLookup.set(inst.balaclavaMesh, npc);
    }
    npcSoldiers.push(npc);
    return npc;
  };

  const applyRemoteSyncList = (players: RemotePlayerSnapshot[], localPlayerId: string | null) => {
    latestRemoteSnapshots = players;
    latestLocalPlayerId = localPlayerId;
    if (disposed || loadState !== 'ready' || !enemyContainer) return;

    const wantedIds = new Set<string>();
    for (let i = 0; i < players.length; i++) {
      if (players[i].id !== localPlayerId) {
        wantedIds.add(players[i].id);
      }
    }

    for (let i = npcSoldiers.length - 1; i >= 0; i--) {
      const n = npcSoldiers[i];
      if (n.isRemotePlayer && (!n.remoteId || !wantedIds.has(n.remoteId))) {
        disposeNpcVisuals(n);
        npcSoldiers.splice(i, 1);
      }
    }

    for (let i = 0; i < players.length; i++) {
      const rp = players[i];
      if (rp.id === localPlayerId) continue;
      let npc = npcSoldiers.find((n) => n.isRemotePlayer && n.remoteId === rp.id);
      if (!npc) {
        npc = spawnRemoteSwatPlayer(rp) ?? undefined;
        continue;
      }
      npc.remoteCallsign = rp.callsign;
      npc.remoteTargetX = rp.x;
      npc.remoteTargetY = rp.y;
      npc.remoteTargetZ = rp.z;
      npc.remoteTargetYaw = rp.yaw;
      npc.remoteTargetAimPitch = rp.pitch;
      npc.remoteSpeedMs = rp.speedMs;
      npc.remoteFwdSpeed = rp.fwdSpeed;
      npc.remoteStrafeSpeed = rp.strafeSpeed;
      npc.remoteLeanValue = rp.leanValue;
      npc.remoteProneBlend = rp.proneBlend;
      npc.remoteIsProne = rp.isProne;
      npc.remoteIsCrawling = rp.isCrawling;
      npc.remoteIsSliding = rp.isSliding;
      npc.remoteIsAirborne = rp.isAirborne;
      npc.remoteIsAiming = rp.isAiming;
      npc.remoteFlashlightOn = rp.flashlightOn;
      npc.remoteTacticalDevice = rp.tacticalDevice;
      npc.crouching = rp.isCrouching;
      npc.hp = rp.hp;

      if (rp.weaponId !== npc.weaponId || !npc.instance.heldWeapon) {
        swapRemoteNpcWeapon(npc, rp.weaponId);
      }

      npc.remoteIsInspecting = Boolean(rp.isInspecting);
      npc.remoteIsMagChecking = Boolean(rp.isMagChecking);
      npc.remoteIsSlidePulling = Boolean(rp.isSlidePulling);
      npc.remoteReloadFrac = Math.max(0, Math.min(1, rp.reloadFrac ?? 0));
      npc.remoteSlidePullFrac = Math.max(0, Math.min(1, rp.slidePullFrac ?? 0));

      if (!npc.remoteWasReloading && rp.isReloading && npc.status === 'active') {
        npc.reloadDuration =
          rp.weaponId === 'ak' ? 3.5 : rp.weaponId === 'sniper' ? 4.46 : rp.weaponId === 'shotgun' ? 3.2 : 3.2;
        npc.reloadTimer = npc.reloadDuration * (1 - (npc.remoteReloadFrac ?? 0));
        if (lastActiveCamera) {
          const distM = Math.hypot(npc.x - lastActiveCamera.position.x, npc.z - lastActiveCamera.position.z);
          if (distM <= 24) {
            audio.playNpcReload(rp.weaponId === 'glock' ? 'glock' : 'ak', { x: npc.x, y: npc.y + 1.32, z: npc.z }, distM, false);
          }
        }
      } else if (npc.remoteWasReloading && !rp.isReloading) {
        npc.reloadTimer = 0;
      }
      if (!npc.remoteWasMagChecking && rp.isMagChecking && npc.status === 'active' && lastActiveCamera) {
        const distM = Math.hypot(npc.x - lastActiveCamera.position.x, npc.z - lastActiveCamera.position.z);
        if (distM <= 18) {
          audio.playNpcReload(rp.weaponId === 'glock' ? 'glock' : 'ak', { x: npc.x, y: npc.y + 1.32, z: npc.z }, distM, false);
        }
      }
      npc.remoteWasMagChecking = Boolean(rp.isMagChecking);
      npc.remoteWasReloading = rp.isReloading;
      npc.remoteIsReloading = rp.isReloading;

      if (rp.alive && npc.status === 'dead') {
        // Remote player respawned cleanly
        const sy = rp.y || world.getGroundHeight(rp.x, rp.z);
        npc.ragdoll?.dispose();
        npc.ragdoll = null;
        npc.wounds.forEach((w) => w.anchor.dispose());
        npc.wounds = [];
        npc.goreStumps.forEach((m) => m.dispose());
        npc.goreStumps = [];
        npc.bloodPool?.mesh.dispose();
        npc.bloodPool = null;
        npc.headGoreMeshes.forEach((m) => m.dispose());
        npc.headGoreMeshes = [];
        npc.weaponDropState = null;
        if (npc.instance.helmetRoot && npc.instance.headAttach) {
          npc.instance.helmetRoot.parent = npc.instance.headAttach;
          npc.instance.helmetRoot.position.set(0, 0, 0);
          npc.instance.helmetRoot.rotationQuaternion = null;
          npc.instance.helmetRoot.scaling.setAll(1);
          if (npc.instance.helmetMesh) {
            npc.instance.helmetMesh.position.set(0, 0, 0);
          }
        }
        npc.hasHelmet = true;
        npc.helmetDropState = null;
        npc.settledDead = false;
        npc.status = 'active';
        npc.hp = 100;
        npc.deathProgress = 0;
        npc.instance.downBlend = 0;
        npc.reloadTimer = 0;
        npc.remoteSniperBoltTimer = -1;
        npc.remoteShotgunPumpTimer = -1;
        if (npc.instance.heldWeapon) {
          npc.instance.heldWeapon.setAnimState?.(null);
          for (let mIdx = 0; mIdx < npc.instance.heldWeapon.meshes.length; mIdx++) {
            const m = npc.instance.heldWeapon.meshes[mIdx];
            m.setEnabled(true);
            m.isVisible = true;
            m.alwaysSelectAsActiveMesh = true;
          }
        }
        resetNpcBloodStains(npc);
        npc.x = rp.x;
        npc.y = sy;
        npc.z = rp.z;
        npc.yaw = rp.yaw;
      } else if (!rp.alive && npc.status === 'active') {
        npc.status = 'dead';
        enterDeadState(npc, 'active', 'torso', Math.sin(rp.yaw), Math.cos(rp.yaw), 0);
      }
    }
  };

  const rebuildActors = () => {
    if (disposed || loadState !== 'ready') return;

    npcSoldiers.forEach(disposeNpcVisuals);
    npcSoldiers = [];
    disposePlayerBody();

    rebuildPlayerWeapon();
    rebuildPlayerTablet();

    if (!enemyContainer) return;

    playerBodyInst = createSoldierInstance(
      enemyContainer,
      'player_fpv_body',
      null,
      weaponContainers,
      world,
      scene,
      microTex.fabricBump,
      microTex.grimeBump
    );
    preparePlayerBodyForFPV(playerBodyInst, world);
    applyPlayerBodySwatSkin(playerBodyInst);
    playerBodyHipYaw = 0;

    if (callbacks?.multiplayerMode) {
      if (latestRemoteSnapshots.length > 0) {
        applyRemoteSyncList(latestRemoteSnapshots, latestLocalPlayerId);
      }
      return;
    }

    const spawns: Array<{
      weaponId: WeaponId;
      route: Array<[number, number]>;
      forcedCrouch?: boolean;
    }> = [
      { weaponId: 'ak', route: PATROL_ENEMY_WEST },
      { weaponId: 'glock', route: PATROL_ENEMY_EAST },
      { weaponId: 'glock', route: PATROL_ENEMY_RUINS },
      { weaponId: 'glock', route: PATROL_ENEMY_TUNNEL },
      { weaponId: 'glock', route: PATROL_ENEMY_FRONTLINE_WEST },
      { weaponId: 'ak', route: PATROL_ENEMY_FRONTLINE_EAST },
      { weaponId: 'ak', route: PATROL_ENEMY_CONTESTED_WEST },
      { weaponId: 'glock', route: PATROL_ENEMY_CONTESTED_CENTER },
      { weaponId: 'glock', route: PATROL_ENEMY_CONTESTED_EAST },
      { weaponId: 'ak', route: PATROL_ENEMY_PYLON },
      { weaponId: 'ak', route: PATROL_ENEMY_CRATERS },
      { weaponId: 'ak', route: PATROL_ENEMY_REAR_EAST },
    ];

    spawns.forEach((spec, idx) => {
      const [sx, sz] = spec.route[0];
      const sy = world.getGroundHeight(sx, sz);
      const inst = createSoldierInstance(
        enemyContainer!,
        `enemy_${idx}`,
        spec.weaponId,
        weaponContainers,
        world,
        scene,
        microTex.fabricBump,
        microTex.grimeBump
      );
      if (spec.forcedCrouch) {
        inst.crouchBlend = 1.0;
      }
      inst.root.position.set(sx, sy, sz);

      const npcFlashlight = new SpotLight(
        `npcFlash_${idx}`,
        new Vector3(sx, sy + 1.25, sz),
        new Vector3(0, 0, -1),
        1.08,
        3.9,
        scene
      );
      npcFlashlight.diffuse = new Color3(0.96, 0.98, 1.0);
      npcFlashlight.specular = new Color3(0.94, 0.97, 1.0);
      npcFlashlight.range = 78;
      npcFlashlight.intensity = 0;

      const flashlightLens = MeshBuilder.CreatePlane(
        `npcFlashLens_${idx}`,
        { size: 0.14 },
        scene
      );
      flashlightLens.material = npcFlashLensMat;
      flashlightLens.billboardMode = Mesh.BILLBOARDMODE_ALL;
      flashlightLens.isPickable = false;
      flashlightLens.isVisible = false;

      const npc: NpcSoldier = {
        team: 'enemy',
        weaponId: spec.weaponId,
        instance: inst,
        waypoints: spec.route,
        waypointIdx: 1 % spec.route.length,
        x: sx,
        y: sy,
        z: sz,
        yaw: spec.forcedCrouch ? 0 : Math.PI,
        aimPitch: 0,
        stridePhase: idx * 1.4,
        prevStrideSin: Math.sin(idx * 1.4),
        crawlPhase: idx * 0.9,
        pauseTimer: idx % 2 === 0 ? 1.1 : 0.3,
        crouching: Boolean(spec.forcedCrouch),
        phaseOffset: idx * 2.1,
        hp: 100,
        partHp: {
          head: 80,
          torso: 135,
          leftArm: 52,
          rightArm: 52,
          leftLeg: 56,
          rightLeg: 56,
        },
        severedParts: {
          head: false,
          torsoRuptured: false,
          leftArm: 'none',
          rightArm: 'none',
          leftLeg: 'none',
          rightLeg: 'none',
        },
        status: 'active',
        deathDir: idx % 2 === 0 ? 1 : -1,
        deathStyle: 'supine_sprawl',
        deadSeed: (idx * 0.37 + 0.19) % 1,
        deathEndYaw: 0,
        deathStartPitch: 0,
        deathStartYaw: 0,
        deathStartRoll: 0,
        deathStartHipDropM: 0,
        wallNormalX: 0,
        wallNormalZ: 0,
        wallTargetX: sx,
        wallTargetZ: sz,
        fallVelX: 0,
        fallVelZ: 0,
        vy: 0,
        grounded: true,
        slopeVx: 0,
        slopeVz: 0,
        flinchTimer: 0,
        recoilKick: 0,
        fireCooldown: 0.4 + idx * 0.25,
        burstRemaining: 0,
        ammo: spec.weaponId === 'ak' ? 18 + Math.floor(Math.random() * 13) : 11 + Math.floor(Math.random() * 7),
        maxAmmo: spec.weaponId === 'ak' ? 30 : 17,
        reloadTimer: 0,
        reloadDuration: spec.weaponId === 'ak' ? 2.85 : 2.05,
        coverTimer: 1.4 + idx * 0.5,
        alertTimer: 0,
        suppressTimer: 0,
        lastThreatX: sx,
        lastThreatY: sy + 1.35,
        lastThreatZ: sz,
        knowsPlayerPos: false,
        wounds: [],
        goreStumps: [],
        bloodPool: null,
        crawlBloodAccum: 0,
        headGoreMeshes: [],
        injuredSide: idx % 2 === 0 ? 'left' : 'right',
        fatalZone: null,
        pendingHeadGore: false,
        deathProgress: 0,
        fallPitchDir: 1,
        hitHeadVelP: 0,
        hitHeadVelR: 0,
        hitHeadOffP: 0,
        hitHeadOffR: 0,
        hitTorsoVelP: 0,
        hitTorsoVelR: 0,
        hitTorsoOffP: 0,
        hitTorsoOffR: 0,
        hitLimbVelL: 0,
        hitLimbVelR: 0,
        hitLimbOffL: 0,
        hitLimbOffR: 0,
        hitSlideVx: 0,
        hitSlideVz: 0,
        weaponDropState: null,
        hasHelmet: true,
        helmetDropState: null,
        settledDead: false,
        losCheckTimer: idx * 0.03,
        cachedThreatNpcIdx: -2,
        blurVisTimer: idx * 0.02,
        cachedBlurVisible: true,
        flashlight: npcFlashlight,
        flashlightLens,
        forcedCrouch: Boolean(spec.forcedCrouch),
        bleedRate: 0,
        agonyType: 'chest',
        agonyGroanTimer: 0.6 + Math.random() * 1.2,
        diedFromAgony: false,
        tunnelDarkActive: false,
        tunnelClonedMats: [],
        deathStartCrouchBlend: 0,
        sightExposure: 0,
        suspicionLookTimer: 0,
        ragdoll: null,
        preDeathBuf: createPreDeathSnapshotBuffer(),
        latestPreDeathState: null,
        moveVelX: 0,
        moveVelY: 0,
        moveVelZ: 0,
      };
      if (world.getTunnelDarkness(sx, sz, sy) > 0.35) {
        syncNpcTunnelDarkness(npc, true);
      }
      for (let mIdx = 0; mIdx < inst.meshes.length; mIdx++) {
        npcMeshLookup.set(inst.meshes[mIdx], npc);
      }
      if (inst.balaclavaMesh) {
        npcMeshLookup.set(inst.balaclavaMesh, npc);
      }
      npcSoldiers.push(npc);
    });
  };

  let loadRunSeq = 0;
  let autoRetryTimer: number | null = null;
  let autoRetryAttempts = 0;
  const assetProgress: SoldierAssetProgressSnapshot = {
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
  const emitAssetProgress = () => {
    callbacks?.onAssetProgress?.({ ...assetProgress });
  };

  const startAssetLoad = (resetRetryBudget: boolean, notifyLoading: boolean) => {
    if (disposed) return;
    if (resetRetryBudget) {
      autoRetryAttempts = 0;
    }
    if (autoRetryTimer !== null) {
      window.clearTimeout(autoRetryTimer);
      autoRetryTimer = null;
    }
    const runSeq = ++loadRunSeq;
    const isAborted = () => disposed || runSeq !== loadRunSeq;

    if (notifyLoading && loadState !== 'ready') {
      loadState = 'loading';
      onLoadStateChange?.('loading');
    }

    if (!enemyContainer) {
      assetProgress.enemies = 'loading';
      assetProgress.enemiesProgress = 0;
    }
    if (!weaponContainers.has('ak')) {
      assetProgress.ak = 'loading';
      assetProgress.akProgress = 0;
    }
    if (!weaponContainers.has('glock')) {
      assetProgress.glock = 'loading';
      assetProgress.glockProgress = 0;
    }
    if (!weaponContainers.has('sniper')) {
      assetProgress.sniper = 'loading';
      assetProgress.sniperProgress = 0;
    }
    if (!weaponContainers.has('shotgun')) {
      assetProgress.shotgun = 'loading';
      assetProgress.shotgunProgress = 0;
    }
    if (!tabletContainer) {
      assetProgress.tablet = 'loading';
      assetProgress.tabletProgress = 0;
    }
    emitAssetProgress();

    const loadEnemyTask = async (): Promise<AssetContainer | null> => {
      if (enemyContainer) {
        assetProgress.enemies = 'ready';
        assetProgress.enemiesProgress = 1;
        emitAssetProgress();
        return enemyContainer;
      }
      const container = await loadGlbAssetContainer(ENEMY_MODEL_URL, scene, isAborted, (f) => {
        if (isAborted()) return;
        assetProgress.enemiesProgress = Math.max(assetProgress.enemiesProgress, f * 0.96);
        emitAssetProgress();
      });
      if (isAborted()) {
        container.dispose();
        return null;
      }
      decimateSoldier1Container(container, scene);
      tuneSoldierMaterials(container, microTex, scene);
      try {
        await cacheContainerTextures(container);
      } catch {
        // Texture pre-cache is optional
      }
      assetProgress.enemies = 'ready';
      assetProgress.enemiesProgress = 1;
      emitAssetProgress();
      return container;
    };

    const loadWeaponTask = async (
      wp: (typeof WEAPON_PROFILES)[number]
    ): Promise<{ id: WeaponId; container: AssetContainer } | null> => {
      const existing = weaponContainers.get(wp.id);
      if (existing) {
        assetProgress[wp.id] = 'ready';
        if (wp.id === 'ak') assetProgress.akProgress = 1;
        else if (wp.id === 'sniper') assetProgress.sniperProgress = 1;
        else if (wp.id === 'shotgun') assetProgress.shotgunProgress = 1;
        else assetProgress.glockProgress = 1;
        emitAssetProgress();
        return { id: wp.id, container: existing };
      }
      const container = await loadGlbAssetContainer(wp.url, scene, isAborted, (f) => {
        if (isAborted()) return;
        if (wp.id === 'ak') assetProgress.akProgress = Math.max(assetProgress.akProgress, f * 0.96);
        else if (wp.id === 'sniper') assetProgress.sniperProgress = Math.max(assetProgress.sniperProgress, f * 0.96);
        else if (wp.id === 'shotgun') assetProgress.shotgunProgress = Math.max(assetProgress.shotgunProgress, f * 0.96);
        else assetProgress.glockProgress = Math.max(assetProgress.glockProgress, f * 0.96);
        emitAssetProgress();
      });
      if (isAborted()) {
        container.dispose();
        return null;
      }
      tuneWeaponMaterials(container, scene);
      assetProgress[wp.id] = 'ready';
      if (wp.id === 'ak') assetProgress.akProgress = 1;
      else if (wp.id === 'sniper') assetProgress.sniperProgress = 1;
      else if (wp.id === 'shotgun') assetProgress.shotgunProgress = 1;
      else assetProgress.glockProgress = 1;
      emitAssetProgress();
      return { id: wp.id, container };
    };

    const loadTabletTask = async (): Promise<AssetContainer | null> => {
      if (tabletContainer) {
        assetProgress.tablet = 'ready';
        assetProgress.tabletProgress = 1;
        emitAssetProgress();
        return tabletContainer;
      }
      const container = await loadGlbAssetContainer(
        TABLET_MODEL_URL,
        scene,
        isAborted,
        (f) => {
          if (isAborted()) return;
          assetProgress.tabletProgress = Math.max(assetProgress.tabletProgress, f * 0.96);
          emitAssetProgress();
        },
        [TABLET_REMOTE_FALLBACK_URL]
      );
      if (isAborted()) {
        container.dispose();
        return null;
      }
      assetProgress.tablet = 'ready';
      assetProgress.tabletProgress = 1;
      emitAssetProgress();
      return container;
    };

    Promise.allSettled([
      loadEnemyTask(),
      loadTabletTask(),
      ...WEAPON_PROFILES.map((wp) => loadWeaponTask(wp)),
    ]).then(([enemyRes, tabletRes, ...weaponResults]) => {
      if (isAborted()) return;

      let loadedAnythingNew = false;
      let anyFailed = false;

      if (enemyRes.status === 'fulfilled') {
        if (enemyRes.value && !enemyContainer) {
          enemyContainer = enemyRes.value;
          loadedAnythingNew = true;
        }
        assetProgress.enemies = 'ready';
        assetProgress.enemiesProgress = 1;
      } else {
        anyFailed = true;
        assetProgress.enemies = 'error';
        console.error(`Failed to load enemy model (${ENEMY_MODEL_URL}):`, enemyRes.reason);
      }

      if (tabletRes.status === 'fulfilled') {
        if (tabletRes.value && !tabletContainer) {
          tabletContainer = tabletRes.value;
          loadedAnythingNew = true;
        }
        assetProgress.tablet = 'ready';
        assetProgress.tabletProgress = 1;
      } else {
        anyFailed = true;
        assetProgress.tablet = 'error';
        console.error(`Failed to load tablet model (${TABLET_MODEL_URL}):`, tabletRes.reason);
      }

      weaponResults.forEach((res, idx) => {
        const wp = WEAPON_PROFILES[idx];
        if (res.status === 'fulfilled') {
          if (res.value && !weaponContainers.has(res.value.id)) {
            weaponContainers.set(res.value.id, res.value.container);
            loadedAnythingNew = true;
          }
          assetProgress[wp.id] = 'ready';
          if (wp.id === 'ak') assetProgress.akProgress = 1;
          else if (wp.id === 'sniper') assetProgress.sniperProgress = 1;
          else if (wp.id === 'shotgun') assetProgress.shotgunProgress = 1;
          else assetProgress.glockProgress = 1;
        } else {
          anyFailed = true;
          assetProgress[wp.id] = 'error';
          console.error(`Failed to load weapon model (${wp.url}):`, res.reason);
        }
      });

      const hasAnyAsset =
        Boolean(enemyContainer) || weaponContainers.size > 0 || Boolean(tabletContainer);
      if (hasAnyAsset) {
        loadState = 'ready';
        onLoadStateChange?.('ready');
        if (loadedAnythingNew) {
          rebuildActors();
        }
        assetProgress.actorsBuilt =
          Boolean(enemyContainer) &&
          weaponContainers.has('ak') &&
          weaponContainers.has('glock') &&
          weaponContainers.has('sniper') &&
          weaponContainers.has('shotgun') &&
          Boolean(tabletContainer);
        emitAssetProgress();
        if (anyFailed && autoRetryAttempts < 2) {
          autoRetryAttempts++;
          autoRetryTimer = window.setTimeout(() => startAssetLoad(false, false), 2500);
        }
      } else {
        loadState = 'error';
        onLoadStateChange?.('error');
        emitAssetProgress();
        if (autoRetryAttempts < 2) {
          autoRetryAttempts++;
          autoRetryTimer = window.setTimeout(() => startAssetLoad(false, true), 2500);
        }
      }
    });
  };

  startAssetLoad(true, true);

  const buildRagdollSkeletonNodes = (inst: SoldierInstance): RagdollSkeletonNodes => {
    const j = inst.joints;
    return {
      root: inst.root,
      pivot: inst.pivot,
      hips: j.hips,
      spineLower: j.spineLower,
      spine: j.spine,
      spineUpper: j.spineUpper,
      neck: j.neck,
      head: j.head,
      leftArm: j.leftArm,
      leftForeArm: j.leftForeArm,
      leftHand: j.leftHand,
      rightArm: j.rightArm,
      rightForeArm: j.rightForeArm,
      rightHand: j.rightHand,
      leftUpLeg: j.leftUpLeg,
      leftLeg: j.leftLeg,
      leftFoot: j.leftFoot,
      leftToe: j.leftToe,
      rightUpLeg: j.rightUpLeg,
      rightLeg: j.rightLeg,
      rightFoot: j.rightFoot,
      rightToe: j.rightToe,
    };
  };

  const mapHitZoneToRagdollPart = (
    hitZone: HitZone,
    organZone: 'chest' | 'abdomen' | 'none' = 'none'
  ): RagdollBodyPart => {
    switch (hitZone) {
      case 'head':
        return 'head';
      case 'leftArm':
        return 'forearmL';
      case 'rightArm':
        return 'forearmR';
      case 'leftLeg':
        return 'thighL';
      case 'rightLeg':
        return 'thighR';
      case 'torso':
      default:
        return organZone === 'abdomen' ? 'abdomen' : 'chest';
    }
  };

  const computeBallisticImpulse = (
    shotDir: Vector3 | undefined,
    bDirX: number,
    bDirZ: number,
    hitZone: HitZone,
    damage: number,
    isCorpse = false
  ): Vector3 => {
    const dir = shotDir
      ? shotDir
      : _ragImpulseTmp.set(bDirX, hitZone === 'head' ? 0.14 : 0.06, bDirZ).normalize();
    const baseMag = damage >= 95 ? 6.8 : damage >= 42 ? 4.4 : 2.9;
    const zoneMul = hitZone === 'head' ? 0.62 : hitZone === 'torso' ? 1.0 : 0.72;
    const corpseMul = isCorpse ? 0.52 : 1.0;
    return dir.scale(baseMag * zoneMul * corpseMul);
  };

  const ensureNpcHavokRagdoll = (
    npc: NpcSoldier,
    mode: 'agony_downed' | 'agony_crawling' | 'dead',
    hitPart?: RagdollBodyPart,
    impactPoint?: Vector3,
    hitImpulse?: Vector3
  ) => {
    if (!ragdollPhysics || !npc.instance.isRigged || !npc.instance.ragdollCalibration) {
      return;
    }
    if (!npc.ragdoll) {
      npc.ragdoll = ragdollPhysics.createRagdoll({
        nodes: buildRagdollSkeletonNodes(npc.instance),
        calibration: npc.instance.ragdollCalibration,
        preDeath: npc.latestPreDeathState ?? undefined,
        mode,
        agonyType: npc.agonyType,
        severedParts: npc.severedParts,
        hitPart,
        hitWorldPoint: impactPoint,
        hitImpulse,
        locomotionVel: _ragLocomotionTmp.set(npc.moveVelX, npc.moveVelY, npc.moveVelZ),
        phaseOffset: npc.phaseOffset,
      });
    } else {
      npc.ragdoll.setMode(mode, npc.agonyType);
      npc.ragdoll.applySeveredParts(npc.severedParts);
      if (hitImpulse && impactPoint) {
        npc.ragdoll.applyImpulse(hitPart ?? null, impactPoint, hitImpulse);
      }
    }
  };

  // Zero-teleport death transition: capture exact live bone/pivot orientation so dying or finishing NEVER teleports or flips!
  const enterDeadState = (
    npc: NpcSoldier,
    prevStatus: NpcCombatStatus,
    zone: HitZone,
    bDirX: number,
    bDirZ: number,
    bLocalFwd: number,
    impactPoint?: Vector3,
    shotDir?: Vector3,
    shotDamage = 45,
    organZone: 'chest' | 'abdomen' | 'none' = 'none'
  ) => {
    npc.deadSeed = Math.random();
    npc.deathStartCrouchBlend = Math.max(
      prevStatus === 'active' ? npc.instance.crouchBlend : npc.deathStartCrouchBlend,
      npc.crouching ? 0.88 : 0
    );
    npc.crouching = false;
    npc.bleedRate = 0;
    npc.diedFromAgony = prevStatus === 'downed';
    npc.status = 'dead';
    npc.deathProgress = 0;
    npc.deathStartPitch = npc.instance.lastPivotPitch;
    npc.deathStartYaw = npc.instance.lastPivotYaw;
    npc.deathStartRoll = npc.instance.lastPivotRoll;
    npc.deathStartHipDropM = npc.instance.lastHipDropM;
    npc.hitSlideVx = 0;
    npc.hitSlideVz = 0;
    npc.hitHeadVelP = Math.max(-2.0, Math.min(2.0, npc.hitHeadVelP));
    npc.hitHeadVelR = Math.max(-2.0, Math.min(2.0, npc.hitHeadVelR));
    npc.hitTorsoVelP = Math.max(-1.2, Math.min(1.2, npc.hitTorsoVelP));
    npc.hitTorsoVelR = Math.max(-1.2, Math.min(1.2, npc.hitTorsoVelR));
    npc.hitLimbVelL = Math.max(-1.5, Math.min(1.5, npc.hitLimbVelL));
    npc.hitLimbVelR = Math.max(-1.5, Math.min(1.5, npc.hitLimbVelR));
    npc.wallTargetX = npc.x;
    npc.wallTargetZ = npc.z;
    npc.deathEndYaw = npc.deathDir * (0.08 + Math.random() * 0.22);
    if (npc.fatalZone !== 'head') {
      npc.fatalZone = zone;
    }

    // Activate genuine Havok ragdoll from live skeleton pose & velocities
    const hitPart = mapHitZoneToRagdollPart(zone, organZone);
    const impulse =
      impactPoint || shotDir
        ? computeBallisticImpulse(shotDir, bDirX, bDirZ, zone, shotDamage, false)
        : undefined;
    ensureNpcHavokRagdoll(npc, 'dead', hitPart, impactPoint, impulse);

    if (prevStatus === 'downed') {
      // Preserve supine vs prone posture while relaxing straight down in place with zero lateral snap
      const isProne = npc.deathStartPitch >= 0;
      npc.deathStyle = isProne ? 'prone_sprawl' : 'supine_sprawl';
      npc.fallPitchDir = isProne ? 1 : -1;
      npc.deathEndYaw = npc.deathStartYaw;
      npc.fallVelX = 0;
      npc.fallVelZ = 0;
      return;
    }

    if (prevStatus === 'crawling') {
      // Already prone belly-down on mud -> relax straight down in place along current orientation
      npc.deathEndYaw = npc.deathStartYaw;
      npc.deathStyle = 'prone_sprawl';
      npc.fallPitchDir = 1;
      npc.fallVelX = 0;
      npc.fallVelZ = 0;
      return;
    }

    // Standing/crouching soldier killed -> check if an obstacle sits right behind their fall trajectory
    let bestScore = -Infinity;
    let bestWall: { nx: number; nz: number } | null = null;

    world.queryCollidersInAABB(npc.x - 0.68, npc.x + 0.68, npc.z - 0.68, npc.z + 0.68, _npcDeadCollQuery);
    for (let bi = 0; bi < _npcDeadCollQuery.length; bi++) {
      const box = _npcDeadCollQuery[bi];
      if (npc.y + 0.24 >= box.maxY || npc.y + 1.35 <= box.minY) continue;
      const cx = Math.max(box.minX, Math.min(npc.x, box.maxX));
      const cz = Math.max(box.minZ, Math.min(npc.z, box.maxZ));
      const dx = npc.x - cx;
      const dz = npc.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01 && dist < 0.68) {
        const nx = dx / dist;
        const nz = dz / dist;
        const align = nx * bDirX + nz * bDirZ;
        if (align < -0.15) {
          const score = (0.72 - dist) - align * 0.5;
          if (score > bestScore) {
            bestScore = score;
            bestWall = { nx, nz };
          }
        }
      }
    }

    if (!bestWall) {
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        const ux = Math.sin(ang);
        const uz = Math.cos(ang);
        const px = npc.x + ux * 0.52;
        const pz = npc.z + uz * 0.52;
        if (world.getGroundHeight(px, pz) - npc.y > 0.56) {
          const nx = -ux;
          const nz = -uz;
          const align = nx * bDirX + nz * bDirZ;
          if (align < -0.15) {
            const score = 0.25 - align * 0.45;
            if (score > bestScore) {
              bestScore = score;
              bestWall = { nx, nz };
            }
          }
        }
      }
    }

    if (bestWall) {
      // Deflect off the wall/bank with inelastic rebound + tangential slide so gravity collapses the body ALL the way onto the floor
      const vn = bDirX * bestWall.nx + bDirZ * bestWall.nz;
      const rebX = vn < 0 ? bDirX - 1.35 * vn * bestWall.nx : bDirX;
      const rebZ = vn < 0 ? bDirZ - 1.35 * vn * bestWall.nz : bDirZ;
      const rebLen = Math.max(0.05, Math.hypot(rebX, rebZ));
      npc.wallNormalX = bestWall.nx;
      npc.wallNormalZ = bestWall.nz;
      npc.fallPitchDir = bLocalFwd >= 0 ? 1 : -1;
      npc.deathStyle = Math.random() < 0.70 ? 'side_crumple' : 'spin_collapse';
      npc.deathEndYaw = npc.deathDir * (0.28 + Math.random() * 0.26);
      npc.fallVelX = (rebX / rebLen) * 0.52;
      npc.fallVelZ = (rebZ / rebLen) * 0.52;
    } else {
      const roll = Math.random();
      let knockSpeed = zone === 'head' ? 0.54 : zone === 'torso' ? 0.68 : 0.48;

      if (bLocalFwd < -0.22) {
        // Shot from front -> falls strictly BACKWARD in the bullet's travel direction
        npc.fallPitchDir = -1;
        if (roll < 0.48) {
          npc.deathStyle = 'blown_back';
          knockSpeed = zone === 'head' ? 0.62 : 0.84;
          npc.deathEndYaw = npc.deathDir * (0.08 + Math.random() * 0.16);
        } else if (roll < 0.76) {
          npc.deathStyle = 'supine_sprawl';
          knockSpeed = 0.58;
        } else if (roll < 0.90) {
          npc.deathStyle = 'spin_collapse';
          knockSpeed = 0.52;
          npc.deathEndYaw = npc.deathDir * (0.28 + Math.random() * 0.22);
        } else {
          npc.deathStyle = 'side_crumple';
          knockSpeed = 0.50;
        }
      } else if (bLocalFwd > 0.22) {
        // Shot from behind -> falls strictly FORWARD in the bullet's travel direction
        npc.fallPitchDir = 1;
        if (roll < 0.50) {
          npc.deathStyle = 'prone_sprawl';
          knockSpeed = 0.64;
        } else if (roll < 0.78) {
          npc.deathStyle = 'knee_drop_forward';
          knockSpeed = 0.42;
          npc.deathEndYaw = npc.deathDir * (0.10 + Math.random() * 0.20);
        } else {
          npc.deathStyle = 'spin_collapse';
          knockSpeed = 0.48;
          npc.deathEndYaw = npc.deathDir * (0.28 + Math.random() * 0.22);
        }
      } else {
        // Pure side shot -> collapses sideways onto the hit-pushed side
        npc.fallPitchDir = bLocalFwd >= 0 ? 1 : -1;
        if (roll < 0.68) {
          npc.deathStyle = 'side_crumple';
          knockSpeed = 0.62;
        } else {
          npc.deathStyle = 'spin_collapse';
          knockSpeed = 0.54;
          npc.deathEndYaw = npc.deathDir * (0.30 + Math.random() * 0.24);
        }
      }

      npc.fallVelX = bDirX * knockSpeed;
      npc.fallVelZ = bDirZ * knockSpeed;
    }
  };

  const applyBulletDamageToNpc = (
    npc: NpcSoldier,
    hitZone: HitZone,
    damage: number,
    impactPoint: Vector3,
    attackerX: number,
    attackerZ: number,
    isPlayerShot: boolean,
    organZone: 'chest' | 'abdomen' | 'none' = 'none',
    shotDir?: Vector3
  ) => {
    const npcFwdX = Math.sin(npc.yaw);
    const npcFwdZ = Math.cos(npc.yaw);
    const npcRightX = Math.cos(npc.yaw);
    const npcRightZ = -Math.sin(npc.yaw);
    const relX = (impactPoint.x - npc.x) * npcRightX + (impactPoint.z - npc.z) * npcRightZ;
    const isLeftSide =
      hitZone === 'leftArm' || hitZone === 'leftLeg'
        ? true
        : hitZone === 'rightArm' || hitZone === 'rightLeg'
          ? false
          : relX < 0;

    // Horizontal bullet travel vector (from shooter -> impact)
    const bdx = impactPoint.x - attackerX;
    const bdz = impactPoint.z - attackerZ;
    const bLen = Math.max(0.05, Math.hypot(bdx, bdz));
    const bDirX = bdx / bLen;
    const bDirZ = bdz / bLen;
    const bLocalFwd = bDirX * npcFwdX + bDirZ * npcFwdZ;
    const bLocalRight = bDirX * npcRightX + bDirZ * npcRightZ;

    attachWoundHole(npc, hitZone, impactPoint);
    paintBloodStainOnNpc(npc, hitZone, impactPoint, hitZone === 'head' ? 1.45 : 1.15, false);
    spawnImpactBurst(impactPoint, true, hitZone === 'head' ? 2 : 1);

    const isLimb = hitZone === 'leftArm' || hitZone === 'rightArm' || hitZone === 'leftLeg' || hitZone === 'rightLeg';
    const ragdollHitPart = mapHitZoneToRagdollPart(hitZone, organZone);

    // Pure conservation-of-momentum & friction physics: an 80kg dead body on mud reacts realistically without flying
    if (npc.status === 'dead') {
      if (npc.ragdoll) {
        const corpseImp = computeBallisticImpulse(shotDir, bDirX, bDirZ, hitZone, damage, true);
        npc.ragdoll.applyImpulse(ragdollHitPart, impactPoint, corpseImp);
      } else if (hitZone === 'head') {
        npc.hitHeadVelP += bLocalFwd * 2.0 + (Math.random() - 0.5) * 0.7;
        npc.hitHeadVelR += bLocalRight * 2.3 + (isLeftSide ? -0.5 : 0.5);
      } else if (hitZone === 'leftLeg' || hitZone === 'rightLeg') {
        const kick = (1.35 + Math.random() * 0.55) * (bLocalFwd >= 0 ? -1 : 1);
        if (isLeftSide) npc.hitLimbVelL += kick;
        else npc.hitLimbVelR += kick;
      } else if (hitZone === 'leftArm' || hitZone === 'rightArm') {
        const kick = (1.65 + Math.random() * 0.65) * (bLocalFwd >= 0 ? -1 : 1);
        if (isLeftSide) npc.hitLimbVelL += kick;
        else npc.hitLimbVelR += kick;
      } else {
        npc.hitTorsoVelP += bLocalFwd * 0.72 + (Math.random() - 0.5) * 0.3;
        npc.hitTorsoVelR += bLocalRight * 0.85 + (isLeftSide ? -0.35 : 0.35);
        npc.hitHeadVelP += -bLocalFwd * 0.55;
      }
      npc.settledDead = false;
      return;
    }

    const liveScale = 0.85;
    if (hitZone === 'head') {
      npc.hitHeadVelP += (bLocalFwd * 8.0 + (Math.random() - 0.5) * 2.4) * liveScale;
      npc.hitHeadVelR += (bLocalRight * 8.5 + (isLeftSide ? -1.8 : 1.8)) * liveScale;
      npc.hitTorsoVelP += bLocalFwd * 2.6 * liveScale;
      npc.hitTorsoVelR += bLocalRight * 2.8 * liveScale;
      npc.hitSlideVx += bDirX * 0.48;
      npc.hitSlideVz += bDirZ * 0.48;
    } else if (isLimb) {
      const kick = (4.2 + Math.random() * 1.8) * liveScale * (bLocalFwd >= 0 ? -1 : 1);
      if (isLeftSide) npc.hitLimbVelL += kick;
      else npc.hitLimbVelR += kick;
      npc.hitTorsoVelR += (isLeftSide ? -2.2 : 2.2) * liveScale;
      npc.hitSlideVx += bDirX * 0.34;
      npc.hitSlideVz += bDirZ * 0.34;
    } else {
      npc.hitTorsoVelP += (bLocalFwd * 5.6 + (Math.random() - 0.5) * 1.6) * liveScale;
      npc.hitTorsoVelR += (bLocalRight * 6.0 + (isLeftSide ? -2.4 : 2.4)) * liveScale;
      npc.hitHeadVelP += -bLocalFwd * 2.6 * liveScale;
      npc.hitLimbVelL += (isLeftSide ? 2.8 : 1.1) * liveScale;
      npc.hitLimbVelR += (isLeftSide ? 1.1 : 2.8) * liveScale;
      npc.hitSlideVx += bDirX * 0.46;
      npc.hitSlideVz += bDirZ * 0.46;
    }

    npc.settledDead = false;
    if (npc.status === 'active') {
      // bLocalRight > 0 pushes soldier right -> left shoulder stays on top (deathDir = -1)
      npc.deathDir = Math.abs(bLocalRight) > 0.14 ? (bLocalRight > 0 ? -1 : 1) : isLeftSide ? -1 : 1;
    }
    npc.flinchTimer = 0.34;
    npc.alertTimer = Math.max(npc.alertTimer, 14.0);
    npc.lastThreatX = attackerX;
    npc.lastThreatY = world.getGroundHeight(attackerX, attackerZ) + 1.32;
    npc.lastThreatZ = attackerZ;
    if (isPlayerShot) {
      npc.knowsPlayerPos = true;
      npc.sightExposure = 1;
      npc.suspicionLookTimer = 0;
      npc.suppressTimer = Math.max(npc.suppressTimer, 4.2);
    }

    if (hitZone === 'head') {
      if (npc.hasHelmet) {
        const dropDir = new Vector3(bDirX, 0.18, bDirZ).normalize();
        detachHelmetFromNpc(npc, dropDir, 0.52);
      }
      const prevStatus = npc.status;
      npc.hp = 0;
      npc.fatalZone = 'head';
      enterDeadState(npc, prevStatus, 'head', bDirX, bDirZ, bLocalFwd, impactPoint, shotDir, damage, organZone);
      if (!npc.severedParts.head) {
        npc.pendingHeadGore = true;
      }
      audio.playLanding(6.8, { x: npc.x, y: npc.y, z: npc.z });
      return;
    }

    npc.hp = Math.max(0, npc.hp - damage);
    npc.bleedRate = Math.min(
      8.5,
      npc.bleedRate + (hitZone === 'torso' ? (organZone === 'chest' ? 1.25 : 0.95) : 0.65)
    );

    const distToAttacker = Math.hypot(npc.x - attackerX, npc.z - attackerZ);

    if (npc.status === 'active') {
      const bothArmsSevered =
        npc.severedParts.leftArm !== 'none' && npc.severedParts.rightArm !== 'none';

      if ((hitZone === 'leftLeg' || hitZone === 'rightLeg') && !bothArmsSevered) {
        npc.deathStartCrouchBlend = Math.max(npc.instance.crouchBlend, npc.crouching ? 0.85 : 0);
        npc.status = 'crawling';
        npc.fatalZone = hitZone;
        npc.injuredSide = hitZone === 'leftLeg' ? 'left' : 'right';
        npc.hitSlideVx += bDirX * 0.72;
        npc.hitSlideVz += bDirZ * 0.72;
        npc.hp =
          npc.severedParts[hitZone] !== 'none'
            ? Math.max(16, Math.min(npc.hp, 24))
            : Math.max(20, Math.min(npc.hp > 0 ? npc.hp : 26, 42));
        npc.bleedRate = Math.max(
          npc.bleedRate,
          npc.severedParts[hitZone] !== 'none' ? 4.4 : 2.3 + Math.random() * 1.1
        );
        npc.agonyGroanTimer = 0.4 + Math.random() * 0.7;
        npc.crouching = false;
        ensureNpcHavokRagdoll(
          npc,
          'agony_crawling',
          ragdollHitPart,
          impactPoint,
          computeBallisticImpulse(shotDir, bDirX, bDirZ, hitZone, damage, false)
        );
        audio.playLanding(5.0, { x: npc.x, y: npc.y, z: npc.z });
        if (isPlayerShot && !audio.hasNpcAgonyBreathSample()) {
          audio.playNpcAgonyGasp(distToAttacker, false, { x: npc.x, y: npc.y + 0.35, z: npc.z });
        }
      } else if (
        hitZone === 'torso' &&
        (npc.hp <= 0 ||
          (organZone === 'chest' && npc.hp <= 60 && Math.random() < 0.78) ||
          (organZone === 'abdomen' && npc.hp <= 64 && Math.random() < 0.82) ||
          npc.hp <= 40)
      ) {
        // Fatal vital-organ / chest hit: drop to ground in bullet direction and agonize clutching wound before bleeding out
        if (npc.severedParts.torsoRuptured || damage >= 95) {
          enterDeadState(npc, 'active', 'torso', bDirX, bDirZ, bLocalFwd, impactPoint, shotDir, damage, organZone);
          audio.playLanding(6.0, { x: npc.x, y: npc.y, z: npc.z });
        } else {
          npc.deathStartCrouchBlend = Math.max(npc.instance.crouchBlend, npc.crouching ? 0.85 : 0);
          npc.status = 'downed';
          npc.fatalZone = 'torso';
          npc.agonyType = organZone === 'abdomen' ? 'abdomen' : 'chest';
          npc.fallPitchDir = bLocalFwd >= 0.18 ? 1 : -1;
          npc.hitSlideVx += bDirX * 0.85;
          npc.hitSlideVz += bDirZ * 0.85;
          npc.hp = npc.hp <= 0 ? 15 + Math.random() * 12 : Math.max(15, Math.min(npc.hp, 27));
          npc.bleedRate = Math.max(
            npc.bleedRate,
            organZone === 'chest' ? 3.1 + Math.random() * 1.4 : 2.5 + Math.random() * 1.2
          );
          npc.agonyGroanTimer = 0.25 + Math.random() * 0.45;
          npc.crouching = false;
          ensureNpcHavokRagdoll(
            npc,
            'agony_downed',
            ragdollHitPart,
            impactPoint,
            computeBallisticImpulse(shotDir, bDirX, bDirZ, hitZone, damage, false)
          );
          audio.playLanding(5.4, { x: npc.x, y: npc.y, z: npc.z });
          if (isPlayerShot && !audio.hasNpcAgonyBreathSample()) {
            audio.playNpcAgonyGasp(distToAttacker, false, { x: npc.x, y: npc.y + 0.35, z: npc.z });
          }
        }
      } else if (
        (hitZone === 'rightArm' && npc.severedParts.rightArm !== 'none') ||
        bothArmsSevered ||
        npc.hp <= 36
      ) {
        npc.deathStartCrouchBlend = Math.max(npc.instance.crouchBlend, npc.crouching ? 0.85 : 0);
        npc.status = 'downed';
        npc.fatalZone = hitZone;
        npc.agonyType = hitZone === 'torso' ? (organZone === 'abdomen' ? 'abdomen' : 'chest') : 'limb';
        npc.fallPitchDir = bLocalFwd >= 0.18 ? 1 : -1;
        npc.hitSlideVx += bDirX * 0.78;
        npc.hitSlideVz += bDirZ * 0.78;
        npc.hp = npc.hp <= 0 ? 16 + Math.random() * 10 : Math.max(16, npc.hp);
        npc.bleedRate = Math.max(npc.bleedRate, 2.6 + Math.random() * 1.2);
        npc.agonyGroanTimer = 0.35 + Math.random() * 0.6;
        npc.crouching = false;
        ensureNpcHavokRagdoll(
          npc,
          'agony_downed',
          ragdollHitPart,
          impactPoint,
          computeBallisticImpulse(shotDir, bDirX, bDirZ, hitZone, damage, false)
        );
        audio.playLanding(5.4, { x: npc.x, y: npc.y, z: npc.z });
        if (isPlayerShot && !audio.hasNpcAgonyBreathSample()) {
          audio.playNpcAgonyGasp(distToAttacker, false, { x: npc.x, y: npc.y + 0.35, z: npc.z });
        }
      }
    } else {
      // Follow-up shot on downed or crawling soldier -> imparts physical impulse & accelerates bleeding or finishes in place
      if (npc.ragdoll) {
        const hitImp = computeBallisticImpulse(shotDir, bDirX, bDirZ, hitZone, damage, false);
        npc.ragdoll.applyImpulse(ragdollHitPart, impactPoint, hitImp);
      }
      npc.bleedRate = Math.min(9.5, npc.bleedRate + (hitZone === 'torso' ? 1.5 : 0.8));
      if (npc.hp <= 0) {
        const prevStatus = npc.status;
        enterDeadState(npc, prevStatus, hitZone, bDirX, bDirZ, bLocalFwd, impactPoint, shotDir, damage, organZone);
        audio.playLanding(4.5, { x: npc.x, y: npc.y, z: npc.z });
      }
    }
  };

  const applyHelmetHitToNpc = (
    npc: NpcSoldier,
    impactPoint: Vector3,
    shotDir: Vector3,
    headDamage: number,
    attackerX: number,
    attackerZ: number
  ) => {
    const bdx = impactPoint.x - attackerX;
    const bdz = impactPoint.z - attackerZ;
    const bLen = Math.max(0.05, Math.hypot(bdx, bdz));
    const bDir = new Vector3(bdx / bLen, 0.22, bdz / bLen).normalize();

    paintBulletHoleOnHelmet(npc, impactPoint);
    detachHelmetFromNpc(npc, bDir, 1.0);
    spawnHelmetSparks(impactPoint, shotDir);

    // 1 shot to the head kills immediately even through a helmet
    applyBulletDamageToNpc(
      npc,
      'head',
      headDamage,
      impactPoint,
      attackerX,
      attackerZ,
      true,
      'none',
      shotDir
    );
  };

  const firePlayerBullet = (
    camera: Camera,
    playerState: PlayerBodyState,
    muzzleWorldPos: Vector3,
    ejectWorldPos: Vector3,
    wRight: Vector3,
    wUp: Vector3,
    wFwd: Vector3,
    shotElapsedSec: number
  ) => {
    const isAk = selectedWeapon === 'ak';
    const isSniper = selectedWeapon === 'sniper';
    const isShotgun = selectedWeapon === 'shotgun';
    const isRifle = isAk || isSniper || isShotgun;
    if (!chamberByWeapon[selectedWeapon]) {
      audio.playEmptyClick();
      if (magAmmoByWeapon[selectedWeapon] > 0) {
        triggerQuickChamberRack();
      } else {
        triggerReload();
      }
      return;
    }

    if (shotElapsedSec - lastPlayerShotElapsed > 0.65) {
      continuousMagShots = 0;
    }
    continuousMagShots += 1;
    lastPlayerShotElapsed = shotElapsedSec;

    chamberByWeapon[selectedWeapon] = false;
    if (isSniper) {
      sniperSpentCaseInChamber = true;
    } else if (isShotgun) {
      shotgunSpentHullInChamber = true;
    } else if (magAmmoByWeapon[selectedWeapon] > 0) {
      // Automatic / semi-auto blowback feeds next round from magazine into chamber
      magAmmoByWeapon[selectedWeapon] -= 1;
      chamberByWeapon[selectedWeapon] = true;
    }

    if (getTotalAmmo(selectedWeapon) <= 0 && continuousMagShots >= (isSniper ? 4 : isShotgun ? 5 : isAk ? 24 : 13)) {
      continuousMagShots = 0;
      cameraAdjustTimer = 0;
      cameraAdjustNudgeFired = false;
      cameraAdjustSecondNudgeFired = false;
      audio.playCameraAdjust();
    }
    // Zero semi-auto trigger delay on Glock 19; crisp ~667 RPM (0.090s) real-world AK-74 cyclic rate; bolt/pump cycle on Sniper/Shotgun
    playerFireCooldown = isSniper
      ? 1.08
      : isShotgun
        ? 0.68
        : isAk
          ? Math.max(0.045, 0.090 + playerFireCooldown)
          : 0;
    if (isSniper) {
      sniperBoltTimer = magAmmoByWeapon[selectedWeapon] > 0 ? 0 : -1;
      sniperBoltSliceUsesSample = false;
      sniperBoltPullPlayed = false;
      sniperBoltShellEjected = false;
      sniperBoltRackPlayed = false;
    } else if (isShotgun) {
      shotgunPumpTimer = magAmmoByWeapon.shotgun > 0 ? 0 : -1;
      shotgunPumpBackSoundPlayed = false;
      shotgunPumpHullEjected = false;
      shotgunPumpFwdSoundPlayed = false;
    }
    playerWeapon?.playAnim('fire', false, isSniper ? 1.15 : isShotgun ? 1.35 : isAk ? 1.65 : 1.75);

    const adsScale = playerState.isAiming ? (isSniper ? 0.42 : isShotgun ? 0.46 : 0.30) : 1.0;
    const crouchScale =
      playerState.isProne && !playerState.isCrawling ? 0.58 : playerState.isCrouching ? 0.82 : 1.0;
    const heatGain = playerState.isAiming ? (isAk ? 0.065 : isShotgun ? 0.14 : 0.08) : (isAk ? 0.11 : isShotgun ? 0.20 : 0.14);
    recoilHeat = Math.min(1, recoilHeat + (isSniper ? 0.25 : heatGain));
    const heatMul = 1.0 + recoilHeat * (playerState.isAiming ? 0.16 : 0.28);
    recoilRollSign = Math.random() < 0.72 ? -recoilRollSign : recoilRollSign;

    const maxClimbP = playerState.isAiming ? (isSniper ? 0.024 : isShotgun ? 0.026 : isAk ? 0.014 : 0.015) : (isShotgun ? 0.048 : isAk ? 0.036 : 0.038);
    const maxClimbY = playerState.isAiming ? 0.005 : 0.016;

    if (isSniper) {
      vmRecoilZ += 0.032 * (playerState.isAiming ? 0.55 : 1.0);
      vmRecoilZVel += 0.48 * (playerState.isAiming ? 0.55 : 1.0);
      vmRecoilY += 0.0065 * adsScale;
      vmRecoilYVel += 0.18 * adsScale;
      vmRecoilXVel += recoilRollSign * (0.055 + Math.random() * 0.04) * adsScale;
      vmRecoilPitch += 0.045 * adsScale;
      vmRecoilPitchVel += 1.38 * adsScale * heatMul;
      vmRecoilRollVel += recoilRollSign * (0.95 + Math.random() * 0.45) * adsScale * heatMul;
      vmRecoilYawVel += (recoilRollSign * 0.28 + (Math.random() - 0.5) * 0.5) * adsScale * heatMul;
      vmClimbPitch = Math.min(maxClimbP, vmClimbPitch + 0.016 * adsScale * crouchScale);
      vmClimbYaw = Math.max(-maxClimbY, Math.min(maxClimbY, vmClimbYaw + (Math.random() - 0.5) * 0.005 * adsScale));
    } else if (isShotgun) {
      vmRecoilZ += 0.036 * (playerState.isAiming ? 0.62 : 1.0);
      vmRecoilZVel += 0.56 * (playerState.isAiming ? 0.62 : 1.0);
      vmRecoilY += 0.0075 * adsScale;
      vmRecoilYVel += 0.22 * adsScale;
      vmRecoilXVel += recoilRollSign * (0.062 + Math.random() * 0.042) * adsScale;
      vmRecoilPitch += 0.052 * adsScale;
      vmRecoilPitchVel += 1.48 * adsScale * heatMul;
      vmRecoilRollVel += recoilRollSign * (0.85 + Math.random() * 0.40) * adsScale * heatMul;
      vmRecoilYawVel += (recoilRollSign * 0.24 + (Math.random() - 0.5) * 0.45) * adsScale * heatMul;
      vmClimbPitch = Math.min(maxClimbP, vmClimbPitch + 0.018 * adsScale * crouchScale);
      vmClimbYaw = Math.max(-maxClimbY, Math.min(maxClimbY, vmClimbYaw + (Math.random() - 0.5) * 0.006 * adsScale));
    } else if (isAk) {
      vmRecoilZ += 0.017 * (playerState.isAiming ? 0.50 : 1.0);
      vmRecoilZVel += 0.28 * (playerState.isAiming ? 0.50 : 1.0);
      vmRecoilY += 0.0028 * adsScale;
      vmRecoilYVel += 0.095 * adsScale;
      vmRecoilXVel += recoilRollSign * (0.04 + Math.random() * 0.035) * adsScale;
      vmRecoilPitch += 0.022 * adsScale;
      vmRecoilPitchVel += 0.84 * adsScale * heatMul;
      vmRecoilRollVel += recoilRollSign * (0.72 + Math.random() * 0.40) * adsScale * heatMul;
      vmRecoilYawVel += (recoilRollSign * 0.24 + (Math.random() - 0.5) * 0.48) * adsScale * heatMul;
      vmClimbPitch = Math.min(maxClimbP, vmClimbPitch + 0.0048 * adsScale * crouchScale);
      vmClimbYaw = Math.max(-maxClimbY, Math.min(maxClimbY, vmClimbYaw + (Math.random() - 0.5) * 0.0038 * adsScale));
    } else {
      vmRecoilZ += 0.0165 * (playerState.isAiming ? 0.50 : 1.0);
      vmRecoilZVel += 0.29 * (playerState.isAiming ? 0.50 : 1.0);
      vmRecoilY += 0.0036 * adsScale;
      vmRecoilYVel += 0.12 * adsScale;
      vmRecoilXVel += recoilRollSign * (0.036 + Math.random() * 0.030) * adsScale;
      vmRecoilPitch += 0.034 * adsScale;
      vmRecoilPitchVel += 1.08 * adsScale * heatMul;
      vmRecoilRollVel += recoilRollSign * (0.74 + Math.random() * 0.38) * adsScale * heatMul;
      vmRecoilYawVel += (Math.random() - 0.5) * 0.44 * adsScale * heatMul;
      vmClimbPitch = Math.min(maxClimbP, vmClimbPitch + 0.0054 * adsScale * crouchScale);
      vmClimbYaw = Math.max(-maxClimbY, Math.min(maxClimbY, vmClimbYaw + (Math.random() - 0.5) * 0.0034 * adsScale));
    }
    vmClimbDelay = playerState.isAiming ? 0.032 : 0.048;

    audio.playGunshot(selectedWeapon, 0);
    playerGunshotRevealTimer = isSniper || isShotgun ? 3.4 : 2.6;
    spawnMuzzleFlash(muzzleWorldPos, isSniper ? 32 : isShotgun ? 30 : isAk ? 26 : 20, wFwd);
    // Bolt-action sniper and pump shotgun delay spent shell ejection until bolt/pump actuation
    if (!isSniper && !isShotgun) {
      spawnGunSmokeAndShell(muzzleWorldPos, ejectWorldPos, wRight, wUp, wFwd, isAk, camera.position);
    }

    const pitchKick = (isSniper ? 0.042 : isShotgun ? 0.048 : isAk ? 0.020 : 0.022) * adsScale * crouchScale * heatMul;
    const yawKick = (Math.random() - 0.5) * (isSniper || isShotgun ? 0.014 : isAk ? 0.012 : 0.0085) * adsScale * heatMul;
    const rollKick = recoilRollSign * (isSniper || isShotgun ? 0.018 : 0.012 + Math.random() * 0.008) * adsScale;
    callbacks?.onPlayerRecoil?.(pitchKick, yawKick, rollKick, playerState.isAiming ? 0.22 : 0.42);

    const laserActiveNow =
      tacticalDevice === 'laser' && playerState.flashlightOn && !(!isRifle && reloadTimer >= 0);
    const baseSpread = isSniper
      ? playerState.isAiming
        ? 0.00005
        : laserActiveNow
          ? 0.00065
          : 0.022
      : isShotgun
        ? playerState.isAiming
          ? 0.015
          : laserActiveNow
            ? 0.019
            : 0.025
        : isAk
          ? playerState.isAiming
            ? laserActiveNow
              ? 0.00014
              : 0.0012
            : laserActiveNow
              ? 0.00055
              : 0.016
          : playerState.isAiming
            ? laserActiveNow
              ? 0.00012
              : 0.0009
            : laserActiveNow
              ? 0.00045
              : 0.012;
    const heatSpread =
      recoilHeat *
      (playerState.isAiming
        ? isSniper
          ? 0.0002
          : isShotgun
            ? 0.004
            : isAk
              ? 0.0020
              : 0.0014
        : (laserActiveNow ? 0.35 : 1.0) * (isRifle ? 0.011 : 0.008));
    const moveSpread =
      Math.min(0.028, playerState.speedMs * (playerState.isAiming ? (isSniper ? 0.0007 : 0.0011) : 0.0040)) *
      (laserActiveNow ? 0.25 : 1.0);
    const crouchMul = playerState.isProne ? 0.56 : playerState.isCrouching ? 0.75 : 1.0;
    const totalSpread = (baseSpread + heatSpread + moveSpread) * crouchMul;

    let sniperScopeOrigin: Vector3 | null = null;
    let sniperScopeFwd: Vector3 | null = null;
    if (isSniper && sniperScopeBlend > 0.35 && playerWeapon?.getScopeWorld) {
      const tmpPos = new Vector3();
      const tmpFwd = new Vector3();
      if (playerWeapon.getScopeWorld(tmpPos, tmpFwd)) {
        sniperScopeOrigin = tmpPos;
        sniperScopeFwd = tmpFwd;
      }
    }

    // Shoot straight down the 3D optical scope axis when scoped so the small center red dot is 100% zeroed on point of impact!
    const zeroUp = playerState.isAiming ? (isAk || isShotgun ? 0.0022 : 0.0007) : 0;
    const fwd =
      sniperScopeFwd
        ? sniperScopeFwd
        : isSniper && sniperScopeBlend > 0.35
          ? camera.getDirection(Vector3.Forward()).normalize()
          : wFwd.add(wUp.scale(zeroUp)).normalize();
    const camUp = camera.getDirection(Vector3.Up());
    const right = Vector3.Cross(camUp, fwd).normalize();
    const up = Vector3.Cross(fwd, right).normalize();

    // Prevent barrel-wall clipping when pressed right against cover
    const toMuzzle = muzzleWorldPos.subtract(camera.position);
    const toMuzzleLen = toMuzzle.length();
    const muzzleBlockDist =
      toMuzzleLen > 0.05 ? world.raycast(camera.position, toMuzzle.scale(1 / toMuzzleLen), toMuzzleLen) : null;
    const rayOrigin =
      sniperScopeOrigin && sniperScopeFwd
        ? (() => {
            const camToScope = sniperScopeOrigin.add(sniperScopeFwd.scale(0.25)).subtract(camera.position);
            const camToScopeLen = camToScope.length();
            const scopeBlockDist =
              camToScopeLen > 0.05
                ? world.raycast(camera.position, camToScope.scale(1 / camToScopeLen), camToScopeLen)
                : null;
            return scopeBlockDist !== null && scopeBlockDist < camToScopeLen - 0.02
              ? camera.position.add(camToScope.scale(Math.max(0.05, scopeBlockDist - 0.02) / camToScopeLen))
              : sniperScopeOrigin.add(sniperScopeFwd.scale(0.25));
          })()
        : isSniper && sniperScopeBlend > 0.35
          ? camera.position.add(fwd.scale(0.32))
          : muzzleBlockDist !== null && muzzleBlockDist < toMuzzleLen - 0.02
            ? camera.position.add(toMuzzle.scale(Math.max(0.05, muzzleBlockDist - 0.02) / toMuzzleLen))
            : muzzleWorldPos.clone();

    const surfacePenResistance = (surface: DebrisSurfaceKind): number => {
      switch (surface) {
        case 'puddle':
          return 0.35;
        case 'wood':
          return 1.05;
        case 'tree':
          return 1.20;
        case 'sandbag':
          return 1.55;
        case 'mud':
          return 1.95;
        case 'metal':
          return 2.35;
        case 'brick':
          return 3.30;
        case 'concrete':
          return 4.20;
        default:
          return 2.50;
      }
    };

    for (const npc of npcSoldiers) {
      if (npc.status !== 'active') continue;
      const earDist = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);
      if (earDist < (isSniper || isShotgun ? 46 : 34)) {
        // Hearing gunfire draws attention toward sound & reveals hostility through fog once turned toward shooter
        npc.alertTimer = Math.max(npc.alertTimer, 10.5);
        npc.lastThreatX = playerState.x;
        npc.lastThreatY =
          playerState.y + (playerState.isProne ? 0.34 : playerState.isCrouching ? 0.90 : 1.46);
        npc.lastThreatZ = playerState.z;
        npc.sightExposure = Math.max(npc.sightExposure, earDist < 18 ? 0.68 : 0.48);
        if (npc.knowsPlayerPos) {
          npc.suppressTimer = Math.max(npc.suppressTimer, 4.5);
        }
      }
    }

    const maxRange = 20000;
    const playerWorldHit: DebrisHit = { dist: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };
    const MAX_PEN_STEPS = 4;
    const pelletCount = isShotgun ? 8 : 1;

    if (callbacks?.multiplayerMode) {
      callbacks.onLocalFire?.(selectedWeapon, rayOrigin.x, rayOrigin.y, rayOrigin.z, fwd.x, fwd.y, fwd.z);
    }

    for (let pelletIdx = 0; pelletIdx < pelletCount; pelletIdx++) {
      let sx = (Math.random() - 0.5) * 2 * totalSpread;
      let sy = (Math.random() - 0.5) * 2 * totalSpread;
      if (isShotgun) {
        if (pelletIdx === 0) {
          sx *= 0.35;
          sy *= 0.35;
        } else {
          const ringAngle =
            ((pelletIdx - 1) / (pelletCount - 1)) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
          const ringMag = totalSpread * (0.38 + Math.random() * 0.62);
          sx = Math.cos(ringAngle) * ringMag;
          sy = Math.sin(ringAngle) * ringMag;
        }
      }
      const shotDir = fwd.add(right.scale(sx)).add(up.scale(sy)).normalize();

      let penPower = isSniper ? 0.85 : isAk ? 0.44 : isShotgun ? 0.22 : 0.19;
      let dmgMul = 1.0;
      let segOrigin = rayOrigin.clone();
      let curDir = shotDir.clone();
      let totalTraveled = 0;
      const hitNpcSet = new Set<NpcSoldier>();
      const choppedTreeSet = new Set<number>();

      for (let step = 0; step < MAX_PEN_STEPS && penPower > 0.02; step++) {
        const hasWorldHit = world.raycastSurface(segOrigin, curDir, maxRange, playerWorldHit);
        const worldHitDist = hasWorldHit ? playerWorldHit.dist : null;
        let closestDist = worldHitDist !== null ? worldHitDist : maxRange;
        let hitNpc: NpcSoldier | null = null;
        let hitZone: HitZone = 'torso';
        let hitOrganZone: 'chest' | 'abdomen' | 'none' = 'none';
        let hitIsHelmet = false;
        let damage = isSniper ? 115 : isAk ? 38 : isShotgun ? 24 : 28;

        // Test every unhit soldier using LIVE skeleton bone world positions across all 6 granular HitZones + helmet dome
        for (const npc of npcSoldiers) {
          if (hitNpcSet.has(npc)) continue;
          npc.instance.root.computeWorldMatrix(true);
          const j = npc.instance.joints;
          const fallbackUp = npc.status === 'active';

          let headBasePos: Vector3 | null = null;
          let headUpAxis = Vector3.Up();
          let headCenter: Vector3 | null = null;
          let helmetCenter: Vector3 | null = null;
          let upperChestCenter: Vector3;
          let waistCenter: Vector3;
          const limbSpheres: Array<{ center: Vector3; radius: number; zone: HitZone; dmg: number }> = [];

          if (j.head && j.spine && j.hips) {
            j.head.computeWorldMatrix(true);
            j.spine.computeWorldMatrix(true);
            j.hips.computeWorldMatrix(true);
            const hPos = j.head.absolutePosition;
            const sPos = j.spine.absolutePosition;
            const pPos = j.hips.absolutePosition;
            const spineToHead = hPos.subtract(sPos);
            headUpAxis = spineToHead.lengthSquared() > 1e-4 ? spineToHead.normalize() : Vector3.Up();
            headBasePos = hPos;

            if (!npc.severedParts.head) {
              headCenter = hPos.add(headUpAxis.scale(0.105));
              if (npc.hasHelmet) {
                helmetCenter = hPos.add(headUpAxis.scale(0.175));
              }
            }
            upperChestCenter = Vector3.Lerp(sPos, hPos, 0.56);
            waistCenter = Vector3.Lerp(pPos, sPos, 0.48);

            const limbDmg = isSniper ? 68 : isAk ? 30 : isShotgun ? 19 : 24;
            if (npc.severedParts.leftLeg !== 'full' && j.leftUpLeg && j.leftLeg) {
              j.leftUpLeg.computeWorldMatrix(true);
              j.leftLeg.computeWorldMatrix(true);
              const lUp = j.leftUpLeg.absolutePosition;
              const lKn = j.leftLeg.absolutePosition;
              const lDir = lKn.subtract(lUp);
              const lNorm = lDir.lengthSquared() > 1e-4 ? lDir.normalize() : Vector3.Down();
              limbSpheres.push({ center: Vector3.Lerp(lUp, lKn, 0.48), radius: 0.14, zone: 'leftLeg', dmg: limbDmg });
              if (npc.severedParts.leftLeg === 'none') {
                limbSpheres.push({ center: lKn.add(lNorm.scale(0.20)), radius: 0.12, zone: 'leftLeg', dmg: limbDmg });
              }
            }
            if (npc.severedParts.rightLeg !== 'full' && j.rightUpLeg && j.rightLeg) {
              j.rightUpLeg.computeWorldMatrix(true);
              j.rightLeg.computeWorldMatrix(true);
              const rUp = j.rightUpLeg.absolutePosition;
              const rKn = j.rightLeg.absolutePosition;
              const rDir = rKn.subtract(rUp);
              const rNorm = rDir.lengthSquared() > 1e-4 ? rDir.normalize() : Vector3.Down();
              limbSpheres.push({ center: Vector3.Lerp(rUp, rKn, 0.48), radius: 0.14, zone: 'rightLeg', dmg: limbDmg });
              if (npc.severedParts.rightLeg === 'none') {
                limbSpheres.push({ center: rKn.add(rNorm.scale(0.20)), radius: 0.12, zone: 'rightLeg', dmg: limbDmg });
              }
            }
            if (npc.severedParts.leftArm !== 'full' && j.leftArm && j.leftForeArm) {
              j.leftArm.computeWorldMatrix(true);
              j.leftForeArm.computeWorldMatrix(true);
              limbSpheres.push({
                center: Vector3.Lerp(j.leftArm.absolutePosition, j.leftForeArm.absolutePosition, 0.5),
                radius: 0.11,
                zone: 'leftArm',
                dmg: limbDmg,
              });
              if (npc.severedParts.leftArm === 'none' && j.leftHand) {
                j.leftHand.computeWorldMatrix(true);
                limbSpheres.push({
                  center: Vector3.Lerp(j.leftForeArm.absolutePosition, j.leftHand.absolutePosition, 0.5),
                  radius: 0.11,
                  zone: 'leftArm',
                  dmg: limbDmg,
                });
              }
            }
            if (npc.severedParts.rightArm !== 'full' && j.rightArm && j.rightForeArm) {
              j.rightArm.computeWorldMatrix(true);
              j.rightForeArm.computeWorldMatrix(true);
              limbSpheres.push({
                center: Vector3.Lerp(j.rightArm.absolutePosition, j.rightForeArm.absolutePosition, 0.5),
                radius: 0.11,
                zone: 'rightArm',
                dmg: limbDmg,
              });
              if (npc.severedParts.rightArm === 'none' && j.rightHand) {
                j.rightHand.computeWorldMatrix(true);
                limbSpheres.push({
                  center: Vector3.Lerp(j.rightForeArm.absolutePosition, j.rightHand.absolutePosition, 0.5),
                  radius: 0.11,
                  zone: 'rightArm',
                  dmg: limbDmg,
                });
              }
            }
          } else {
            if (!npc.severedParts.head) {
              headCenter = fallbackUp
                ? new Vector3(npc.x, npc.y + 1.58 - (npc.crouching ? 0.45 : 0), npc.z)
                : new Vector3(npc.x, npc.y + 0.30, npc.z);
              if (npc.hasHelmet) {
                helmetCenter = headCenter.add(new Vector3(0, 0.09, 0));
              }
            }
            upperChestCenter = new Vector3(npc.x, npc.y + (fallbackUp ? 1.18 : 0.26), npc.z);
            waistCenter = new Vector3(npc.x, npc.y + (fallbackUp ? 0.85 : 0.20), npc.z);
            limbSpheres.push({
              center: new Vector3(npc.x, npc.y + (fallbackUp ? 0.42 : 0.16), npc.z),
              radius: 0.20,
              zone: 'leftLeg',
              dmg: isSniper ? 64 : isAk ? 28 : isShotgun ? 18 : 22,
            });
          }

          let bestNpcT: number | null = null;
          let bestZone: HitZone = 'torso';
          let bestOrganZone: 'chest' | 'abdomen' | 'none' = 'none';
          let bestIsHelmet = false;
          let bestDmg = isSniper ? 115 : isAk ? 38 : isShotgun ? 24 : 28;

          const helmetT = helmetCenter
            ? rayIntersectSegmentSphere(segOrigin, curDir, helmetCenter, 0.138, closestDist)
            : null;
          const hT = headCenter
            ? rayIntersectSegmentSphere(segOrigin, curDir, headCenter, 0.145, closestDist)
            : null;
          const cT = rayIntersectSegmentSphere(segOrigin, curDir, upperChestCenter, 0.23, closestDist);
          const wT = rayIntersectSegmentSphere(segOrigin, curDir, waistCenter, 0.22, closestDist);

          let helmetAboveRim = false;
          if (helmetT !== null) {
            const hitPt = segOrigin.add(curDir.scale(helmetT));
            helmetAboveRim = headBasePos ? Vector3.Dot(hitPt.subtract(headBasePos), headUpAxis) >= 0.088 : true;
            if (helmetAboveRim || hT === null || helmetT < hT - 0.01) {
              bestNpcT = helmetT;
              bestZone = 'head';
              bestOrganZone = 'none';
              bestIsHelmet = true;
              bestDmg = isSniper ? 58 : isAk ? 22 : isShotgun ? 18 : 16;
            }
          }
          if (hT !== null && (!bestIsHelmet || (!helmetAboveRim && bestNpcT !== null && hT < bestNpcT - 0.03))) {
            bestNpcT = hT;
            bestZone = 'head';
            bestOrganZone = 'none';
            bestIsHelmet = false;
            bestDmg = isSniper ? 160 : isAk ? 54 : isShotgun ? 44 : 46;
          }
          if (cT !== null && (bestNpcT === null || (cT < bestNpcT - 0.06 && bestZone !== 'head') || cT < bestNpcT - 0.10)) {
            bestNpcT = cT;
            bestZone = 'torso';
            bestOrganZone = 'chest';
            bestIsHelmet = false;
            bestDmg = isSniper ? 120 : isAk ? 45 : isShotgun ? 28 : 34;
          }
          if (wT !== null && (bestNpcT === null || (wT < bestNpcT - 0.06 && bestZone !== 'head') || wT < bestNpcT - 0.10)) {
            bestNpcT = wT;
            bestZone = 'torso';
            bestOrganZone = 'abdomen';
            bestIsHelmet = false;
            bestDmg = isSniper ? 105 : isAk ? 38 : isShotgun ? 25 : 30;
          }
          for (const ls of limbSpheres) {
            const lT = rayIntersectSegmentSphere(segOrigin, curDir, ls.center, ls.radius, closestDist);
            if (lT !== null && (bestNpcT === null || lT < bestNpcT)) {
              bestNpcT = lT;
              bestZone = ls.zone;
              bestOrganZone = 'none';
              bestIsHelmet = false;
              bestDmg = ls.dmg;
            }
          }

          if (bestNpcT !== null && bestNpcT < closestDist) {
            closestDist = bestNpcT;
            hitNpc = npc;
            hitZone = bestZone;
            hitOrganZone = bestOrganZone;
            hitIsHelmet = bestIsHelmet;
            damage = bestDmg;
          }
        }

        // Test shooting fallen helmets on the ground if no soldier body part is closer
        let hitDroppedHelmetNpc: NpcSoldier | null = null;
        if (!hitNpc) {
          for (const npc of npcSoldiers) {
            const hd = npc.helmetDropState;
            if (npc.hasHelmet || !hd) continue;
            const dhT = rayIntersectSegmentSphere(
              segOrigin,
              curDir,
              new Vector3(hd.x, hd.y, hd.z),
              0.125,
              closestDist
            );
            if (dhT !== null && dhT < closestDist) {
              closestDist = dhT;
              hitDroppedHelmetNpc = npc;
            }
          }
        }

        const impactPoint = segOrigin.add(curDir.scale(closestDist));
        totalTraveled += closestDist;
        if (step === 0 || closestDist > 0.25) {
          spawnTracer(segOrigin, impactPoint);
        }

        const wasAlive = hitNpc ? hitNpc.status !== 'dead' : false;

        if (hitNpc && hitIsHelmet) {
          hitNpcSet.add(hitNpc);
          audio.playHelmetRicochet(totalTraveled, impactPoint);
          audio.playBulletImpact(true, true, totalTraveled, impactPoint);
          if (wasAlive) audio.playHeadshot(impactPoint);
          if (hitNpc.isRemotePlayer && hitNpc.remoteId) {
            spawnHelmetSparks(impactPoint, curDir);
            spawnImpactBurst(impactPoint, true, 1.4);
            if (wasAlive) {
              callbacks?.onRemotePlayerHit?.({
                targetId: hitNpc.remoteId,
                weaponId: selectedWeapon,
                hitZone: 'head',
                damage: Math.round((isSniper ? 145 : isAk ? 54 : isShotgun ? 34 : 46) * dmgMul),
                ox: segOrigin.x,
                oy: segOrigin.y,
                oz: segOrigin.z,
                hx: impactPoint.x,
                hy: impactPoint.y,
                hz: impactPoint.z,
                headshot: true,
                isHelmet: true,
              });
            }
          } else {
            applyHelmetHitToNpc(hitNpc, impactPoint, curDir, Math.round((isSniper ? 145 : isAk ? 54 : isShotgun ? 34 : 46) * dmgMul), playerState.x, playerState.z);
          }
          const penCost = isSniper ? 0.14 : 0.22;
          if (penPower > penCost + 0.03) {
            penPower -= penCost;
            dmgMul *= isSniper ? 0.72 : 0.55;
            spawnImpactBurst(impactPoint.add(curDir.scale(0.24)), true, 0.8);
            segOrigin = impactPoint.add(curDir.scale(0.28));
            continue;
          }
          break;
        } else if (hitNpc) {
          hitNpcSet.add(hitNpc);
          audio.playBulletImpact(true, hitZone === 'head', totalTraveled, impactPoint);
          if (wasAlive && hitZone === 'head') audio.playHeadshot(impactPoint);
          const finalDmg = Math.max(6, Math.round(damage * dmgMul));
          if (hitNpc.isRemotePlayer && hitNpc.remoteId) {
            spawnImpactBurst(impactPoint, true, hitZone === 'head' ? 1.8 : 1.0);
            hitNpc.flinchTimer = 0.24;
            if (wasAlive) {
              callbacks?.onRemotePlayerHit?.({
                targetId: hitNpc.remoteId,
                weaponId: selectedWeapon,
                hitZone: hitZone as PlayerHitZone,
                damage: finalDmg,
                ox: segOrigin.x,
                oy: segOrigin.y,
                oz: segOrigin.z,
                hx: impactPoint.x,
                hy: impactPoint.y,
                hz: impactPoint.z,
                headshot: hitZone === 'head',
                isHelmet: false,
              });
            }
          } else {
            applyBulletDamageToNpc(
              hitNpc,
              hitZone,
              finalDmg,
              impactPoint,
              playerState.x,
              playerState.z,
              true,
              hitOrganZone,
              curDir
            );
          }
          const bodyCost = hitZone === 'torso' ? 0.21 : hitZone === 'head' ? 0.16 : 0.11;
          if (penPower > bodyCost + 0.03) {
            penPower -= bodyCost;
            dmgMul *= isSniper ? 0.72 : 0.56;
            spawnImpactBurst(impactPoint.add(curDir.scale(0.26)), true, 0.9);
            segOrigin = impactPoint.add(curDir.scale(0.32));
            curDir = curDir
              .add(new Vector3((Math.random() - 0.5) * 0.025, (Math.random() - 0.5) * 0.025, (Math.random() - 0.5) * 0.025))
              .normalize();
            continue;
          }
          break;
        } else if (hitDroppedHelmetNpc && hitDroppedHelmetNpc.helmetDropState) {
          const hd = hitDroppedHelmetNpc.helmetDropState;
          paintBulletHoleOnHelmet(hitDroppedHelmetNpc, impactPoint);
          spawnHelmetSparks(impactPoint, curDir);
          audio.playHelmetRicochet(totalTraveled, impactPoint);
          hd.vx += curDir.x * 1.15;
          hd.vz += curDir.z * 1.15;
          hd.vy = Math.max(hd.vy, 0.95);
          hd.angVel.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 14);
          hd.settled = false;
          hitDroppedHelmetNpc.settledDead = false;
          break;
        } else if (worldHitDist !== null) {
          const hitSurf = playerWorldHit.surface;
          const hitTree = playerWorldHit.treeId;
          spawnPermanentWorldDamage(
            impactPoint,
            playerWorldHit.normal,
            hitSurf,
            curDir,
            hitTree,
            (isSniper ? 1.45 : isAk ? 1.15 : isShotgun ? 0.72 : 0.88) * Math.max(0.55, Math.min(1.0, dmgMul + 0.15)),
            playerWorldHit.hitRadius,
            false
          );
          if (hitSurf === 'tree' && hitTree !== undefined && !choppedTreeSet.has(hitTree)) {
            choppedTreeSet.add(hitTree);
            world.applyTreeBulletDamage(hitTree, impactPoint, curDir, (isSniper ? 45 : isAk ? 22 : isShotgun ? 8 : 13) * dmgMul);
          }
          if (!isShotgun || pelletIdx < 3) {
            audio.playMaterialImpact(hitSurf, totalTraveled, impactPoint);
          }

          const exitDist = playerWorldHit.exitDist;
          const thickness = exitDist !== undefined ? exitDist - worldHitDist : 999;
          const penCost = thickness * surfacePenResistance(hitSurf);
          if (thickness > 0.004 && thickness < 2.2 && penCost < penPower) {
            const exitPoint = segOrigin.add(curDir.scale(exitDist!));
            if (hitSurf !== 'puddle' && exitPoint.y > world.getGroundHeight(exitPoint.x, exitPoint.z) + 0.03) {
              spawnPermanentWorldDamage(
                exitPoint,
                curDir,
                hitSurf,
                curDir,
                hitTree,
                (isSniper ? 1.3 : isAk ? 1.05 : isShotgun ? 0.68 : 0.82) * Math.max(0.55, dmgMul),
                playerWorldHit.hitRadius,
                true
              );
            }
            penPower -= penCost;
            dmgMul *= Math.max(0.28, 1 - (penCost / (penPower + penCost)) * 0.52);
            segOrigin = exitPoint.add(curDir.scale(0.03));
            const defl = hitSurf === 'metal' || hitSurf === 'brick' ? 0.035 : 0.018;
            curDir = curDir
              .add(new Vector3((Math.random() - 0.5) * defl, (Math.random() - 0.5) * defl, (Math.random() - 0.5) * defl))
              .normalize();
            continue;
          }
          break;
        } else {
          break;
        }
      }
    }
  };

  const fireNpcBullet = (
    shooter: NpcSoldier,
    targetPos: Vector3,
    playerState: PlayerBodyState,
    aimMode: 'normal' | 'scare_los' | 'suppress_memory' = 'normal'
  ) => {
    const isAk = shooter.weaponId === 'ak';
    shooter.recoilKick = 1.0;

    const eyeH = shooter.crouching ? 1.02 : 1.44;
    const fwdX = Math.sin(shooter.yaw);
    const fwdZ = Math.cos(shooter.yaw);
    const muzzlePos = new Vector3(shooter.x + fwdX * 0.45, shooter.y + eyeH - 0.12, shooter.z + fwdZ * 0.45);

    const pHeadY =
      playerState.y + (playerState.isProne ? 0.34 : playerState.isCrouching ? 0.90 : 1.50);
    const mToHeadX = playerState.x - muzzlePos.x;
    const mToHeadY = pHeadY - muzzlePos.y;
    const mToHeadZ = playerState.z - muzzlePos.z;
    const muzzleToHeadDist = Math.max(0.01, Math.hypot(mToHeadX, mToHeadY, mToHeadZ));
    let muzzleOccluded = false;
    if (muzzleToHeadDist > 1.2) {
      muzzleOccluded =
        world.raycast(
          muzzlePos,
          new Vector3(mToHeadX / muzzleToHeadDist, mToHeadY / muzzleToHeadDist, mToHeadZ / muzzleToHeadDist),
          muzzleToHeadDist - 0.35
        ) !== null;
    }

    const distToPlayer = Math.hypot(shooter.x - playerState.x, shooter.z - playerState.z);
    audio.playGunshot(shooter.weaponId, muzzleToHeadDist, muzzlePos, muzzleOccluded);
    spawnMuzzleFlash(muzzlePos, 14);
    if (distToPlayer < 24) {
      const rightX = fwdZ;
      const rightZ = -fwdX;
      const npcEjectPos = new Vector3(
        shooter.x + fwdX * 0.24 + rightX * 0.14,
        shooter.y + eyeH - 0.18,
        shooter.z + fwdZ * 0.24 + rightZ * 0.14
      );
      spawnPhysicalCasing(
        npcEjectPos,
        new Vector3(rightX, 0, rightZ),
        Vector3.Up(),
        new Vector3(fwdX, 0, fwdZ),
        isAk
      );
    }

    let adjustedTarget = targetPos;
    const nightAimPenalty = nightModeActive && !playerState.flashlightOn ? 1.48 : nightModeActive ? 1.18 : 1.0;
    let spread = (isAk ? 0.058 : 0.068) * nightAimPenalty;

    if (aimMode === 'scare_los') {
      // ~72% of direct-sight shots intentionally graze near the player's head/cover to scare & suppress
      if (Math.random() < 0.72) {
        const toTgtX = targetPos.x - muzzlePos.x;
        const toTgtZ = targetPos.z - muzzlePos.z;
        const flatLen = Math.max(0.2, Math.hypot(toTgtX, toTgtZ));
        const perpX = toTgtZ / flatLen;
        const perpZ = -toTgtX / flatLen;
        const sideSign = Math.random() < 0.5 ? -1 : 1;
        const sideOffset = sideSign * (0.44 + Math.random() * 0.78);
        const upOffset = 0.08 + Math.random() * 0.46;
        adjustedTarget = new Vector3(
          targetPos.x + perpX * sideOffset,
          targetPos.y + upOffset,
          targetPos.z + perpZ * sideOffset
        );
        spread *= 0.55;
      } else {
        spread *= 1.12;
      }
    } else if (aimMode === 'suppress_memory') {
      // Suppressing the remembered position (never tracks live player movement after cover break)
      const toTgtX = targetPos.x - muzzlePos.x;
      const toTgtZ = targetPos.z - muzzlePos.z;
      const flatLen = Math.max(0.2, Math.hypot(toTgtX, toTgtZ));
      const perpX = toTgtZ / flatLen;
      const perpZ = -toTgtX / flatLen;
      const sideOffset = (Math.random() < 0.5 ? -1 : 1) * (0.28 + Math.random() * 0.85);
      const upOffset = 0.14 + Math.random() * 0.44;
      adjustedTarget = new Vector3(
        targetPos.x + perpX * sideOffset,
        targetPos.y + upOffset,
        targetPos.z + perpZ * sideOffset
      );
      spread *= 0.72;
    }

    const rawDir = adjustedTarget.subtract(muzzlePos);
    const distToTarget = Math.max(0.5, rawDir.length());
    const dirNorm = rawDir.scale(1 / distToTarget);

    let curDir = new Vector3(
      dirNorm.x + (Math.random() - 0.5) * 2 * spread,
      dirNorm.y + (Math.random() - 0.5) * 1.4 * spread,
      dirNorm.z + (Math.random() - 0.5) * 2 * spread
    ).normalize();

    const surfacePenResistance = (surface: DebrisSurfaceKind): number => {
      switch (surface) {
        case 'puddle':
          return 0.35;
        case 'wood':
          return 1.05;
        case 'tree':
          return 1.20;
        case 'sandbag':
          return 1.55;
        case 'mud':
          return 1.95;
        case 'metal':
          return 2.35;
        case 'brick':
          return 3.30;
        case 'concrete':
          return 4.20;
        default:
          return 2.50;
      }
    };

    const maxRange = 2000;
    const npcWorldHit: DebrisHit = { dist: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };
    let penPower = isAk ? 0.36 : 0.16;
    let dmgMul = 1.0;
    let segOrigin = muzzlePos.clone();
    const hitNpcSet = new Set<NpcSoldier>([shooter]);
    let nearMissTriggered = false;

    for (let step = 0; step < 3 && penPower > 0.02; step++) {
      const hasNpcWorldHit = world.raycastSurface(segOrigin, curDir, maxRange, npcWorldHit);
      const worldHitDist = hasNpcWorldHit ? npcWorldHit.dist : null;
      let closestDist = worldHitDist !== null ? worldHitDist : maxRange;

      let hitNpc: NpcSoldier | null = null;
      const npcDmg = isAk ? 24 : 18;
      for (const other of npcSoldiers) {
        if (other.status === 'dead' || hitNpcSet.has(other)) continue;
        const isDown = other.status !== 'active';
        const chest = isDown
          ? new Vector3(other.x, other.y + 0.18, other.z)
          : new Vector3(other.x, other.y + 1.15 - (other.crouching ? 0.29 : 0), other.z);
        const t = rayIntersectSegmentSphere(segOrigin, curDir, chest, 0.30, closestDist);
        if (t !== null) {
          closestDist = t;
          hitNpc = other;
        }
      }

      let hitPlayer = false;
      let hitPlayerZone: PlayerHitZone = 'chest';
      let nearMissCpaPos: Vector3 | null = null;
      let nearMissDist = 999;
      let nearMissShotDist = 0;
      if (!playerState.isDead) {
        const rightX = Math.cos(playerState.yaw);
        const rightZ = -Math.sin(playerState.yaw);
        const pFwdX = Math.sin(playerState.yaw);
        const pFwdZ = Math.cos(playerState.yaw);
        const p = playerState.isProne;
        const c = playerState.isCrouching;
        const leanLat = playerState.leanValue * (p ? 0.86 : 0.42);
        const fwdPeek = p ? Math.abs(playerState.leanValue) * 0.20 : 0;
        const zones: Array<{ zone: PlayerHitZone; y: number; lat: number; fwd: number; r: number }> = p
          ? [
              { zone: 'head', y: 0.34, lat: leanLat, fwd: fwdPeek, r: 0.20 },
              { zone: 'arm', y: 0.22, lat: leanLat * 0.82 + 0.24, fwd: fwdPeek + 0.14, r: 0.16 },
              { zone: 'arm', y: 0.22, lat: leanLat * 0.82 - 0.24, fwd: fwdPeek + 0.14, r: 0.16 },
              { zone: 'chest', y: 0.26, lat: leanLat * 0.35, fwd: -0.32, r: 0.26 },
              { zone: 'abdomen', y: 0.22, lat: leanLat * 0.12, fwd: -0.72, r: 0.24 },
              { zone: 'leg', y: 0.18, lat: 0.14, fwd: -1.12, r: 0.19 },
              { zone: 'leg', y: 0.18, lat: -0.14, fwd: -1.12, r: 0.19 },
            ]
          : [
              { zone: 'head', y: c ? 0.96 : 1.56, lat: leanLat * 0.85, fwd: 0, r: 0.21 },
              { zone: 'chest', y: c ? 0.72 : 1.24, lat: leanLat * 0.45, fwd: 0, r: 0.28 },
              { zone: 'abdomen', y: c ? 0.50 : 0.94, lat: leanLat * 0.18, fwd: 0, r: 0.26 },
              { zone: 'arm', y: c ? 0.72 : 1.20, lat: leanLat * 0.45 + 0.28, fwd: 0, r: 0.17 },
              { zone: 'arm', y: c ? 0.72 : 1.20, lat: leanLat * 0.45 - 0.28, fwd: 0, r: 0.17 },
              { zone: 'leg', y: c ? 0.28 : 0.48, lat: 0.15, fwd: 0, r: 0.21 },
              { zone: 'leg', y: c ? 0.28 : 0.48, lat: -0.15, fwd: 0, r: 0.21 },
            ];

        let bestZoneT: number | null = null;
        for (let zi = 0; zi < zones.length; zi++) {
          const zSpec = zones[zi];
          const zCenter = new Vector3(
            playerState.x + rightX * zSpec.lat + pFwdX * zSpec.fwd,
            playerState.y + zSpec.y,
            playerState.z + rightZ * zSpec.lat + pFwdZ * zSpec.fwd
          );
          const tHit = rayIntersectSegmentSphere(segOrigin, curDir, zCenter, zSpec.r, closestDist);
          if (tHit !== null && tHit > 0.4 && (bestZoneT === null || tHit < bestZoneT)) {
            bestZoneT = tHit;
            hitPlayerZone = zSpec.zone;
          }
        }

        if (bestZoneT !== null) {
          closestDist = bestZoneT;
          hitPlayer = true;
          hitNpc = null;
        } else if (!nearMissTriggered) {
          const headCenter = new Vector3(
            playerState.x + rightX * (p ? leanLat : leanLat * 0.85) + pFwdX * fwdPeek,
            playerState.y + (p ? 0.34 : c ? 0.92 : 1.52),
            playerState.z + rightZ * (p ? leanLat : leanLat * 0.85) + pFwdZ * fwdPeek
          );
          const toHead = headCenter.subtract(segOrigin);
          const proj = Vector3.Dot(toHead, curDir);
          if (proj > 0.4 && proj < closestDist) {
            const closestPt = segOrigin.add(curDir.scale(proj));
            const headDist = Vector3.Distance(closestPt, headCenter);
            if (headDist < 4.2) {
              nearMissCpaPos = closestPt;
              nearMissDist = headDist;
              nearMissShotDist = proj;
            }
          }
        }
      }

      const impactPoint = segOrigin.add(curDir.scale(closestDist));
      if (step === 0 || closestDist > 0.25) {
        spawnTracer(segOrigin, impactPoint);
      }

      if (hitPlayer) {
        const wId = shooter.weaponId;
        let baseDmg: number;
        if (wId === 'sniper') {
          baseDmg =
            hitPlayerZone === 'head'
              ? 100
              : hitPlayerZone === 'chest'
                ? 92
                : hitPlayerZone === 'abdomen'
                  ? 74
                  : hitPlayerZone === 'leg'
                    ? 56
                    : 52;
        } else if (wId === 'ak') {
          baseDmg =
            hitPlayerZone === 'head'
              ? 96
              : hitPlayerZone === 'chest'
                ? 56 + Math.floor(Math.random() * 8)
                : hitPlayerZone === 'abdomen'
                  ? 48 + Math.floor(Math.random() * 6)
                  : hitPlayerZone === 'leg'
                    ? 36 + Math.floor(Math.random() * 5)
                    : 30 + Math.floor(Math.random() * 5);
        } else {
          baseDmg =
            hitPlayerZone === 'head'
              ? 84
              : hitPlayerZone === 'chest'
                ? 46 + Math.floor(Math.random() * 7)
                : hitPlayerZone === 'abdomen'
                  ? 38 + Math.floor(Math.random() * 6)
                  : hitPlayerZone === 'leg'
                    ? 26 + Math.floor(Math.random() * 5)
                    : 22 + Math.floor(Math.random() * 4);
        }
        const finalDmg = Math.max(8, Math.round(baseDmg * dmgMul));
        callbacks?.onPlayerHit?.(finalDmg, shooter.x, shooter.z, hitPlayerZone, wId);

        // Very subtle ground blood droplets scaled by caliber and hit zone
        const calDrop = wId === 'sniper' ? 0.088 : wId === 'ak' ? 0.064 : 0.048;
        const zoneScale =
          hitPlayerZone === 'head'
            ? 1.12
            : hitPlayerZone === 'chest'
              ? 1.04
              : hitPlayerZone === 'abdomen'
                ? 0.96
                : 0.78;
        const dropRadius = Math.min(0.095, calDrop * zoneScale * (0.85 + Math.random() * 0.25));
        spawnGroundBloodSmear(
          playerState.x + (Math.random() - 0.5) * 0.26,
          playerState.z + (Math.random() - 0.5) * 0.26,
          dropRadius
        );
        if (calDrop * zoneScale >= 0.060) {
          spawnGroundBloodSmear(
            playerState.x + (Math.random() - 0.5) * 0.36,
            playerState.z + (Math.random() - 0.5) * 0.36,
            0.036 + Math.random() * 0.020
          );
        }
        return;
      }

      if (nearMissCpaPos && !nearMissTriggered) {
        nearMissTriggered = true;
        const c = playerState.isCrouching;
        const headCenter = new Vector3(
          playerState.x,
          playerState.y + (playerState.isProne ? 0.34 : c ? 0.92 : 1.52),
          playerState.z
        );
        const toHeadDir = headCenter.subtract(nearMissCpaPos);
        const toHeadLen = toHeadDir.length();
        const cpaOccluded =
          toHeadLen > 0.45 &&
          world.raycast(nearMissCpaPos, toHeadDir.scale(1 / toHeadLen), toHeadLen - 0.12) !== null;
        const approxBoltSpeed = Math.max(115, Math.min(920, closestDist / 0.12));
        audio.playBulletPassBy({
          weapon: shooter.weaponId,
          missDist: nearMissDist,
          shotDist: nearMissShotDist,
          cpaPos: nearMissCpaPos,
          dir: curDir,
          occluded: cpaOccluded,
          isRicochet: step > 0,
          speedMs: approxBoltSpeed,
        });
        if (!cpaOccluded && nearMissDist < 2.35) {
          callbacks?.onPlayerSuppression?.(Math.min(0.62, Math.max(0.18, (2.35 - nearMissDist) * 0.28)));
        }
      }

      if (hitNpc) {
        hitNpcSet.add(hitNpc);
        applyBulletDamageToNpc(hitNpc, 'torso', Math.max(5, Math.round(npcDmg * dmgMul)), impactPoint, shooter.x, shooter.z, false);
        if (penPower > 0.23) {
          penPower -= 0.20;
          dmgMul *= 0.55;
          spawnImpactBurst(impactPoint.add(curDir.scale(0.24)), true, 0.75);
          segOrigin = impactPoint.add(curDir.scale(0.30));
          continue;
        }
        break;
      } else if (worldHitDist !== null) {
        const hitSurf = npcWorldHit.surface;
        const hitTree = npcWorldHit.treeId;
        spawnPermanentWorldDamage(
          impactPoint,
          npcWorldHit.normal,
          hitSurf,
          curDir,
          hitTree,
          (isAk ? 1.0 : 0.78) * Math.max(0.55, dmgMul),
          npcWorldHit.hitRadius,
          false
        );
        if (hitSurf === 'tree' && hitTree !== undefined) {
          world.applyTreeBulletDamage(hitTree, impactPoint, curDir, (isAk ? 16 : 10) * dmgMul);
        }
        const impactDist = Math.hypot(
          impactPoint.x - playerState.x,
          impactPoint.y - (playerState.y + 1.15),
          impactPoint.z - playerState.z
        );
        if (impactDist < 35) {
          audio.playMaterialImpact(hitSurf, impactDist, impactPoint);
        }

        const exitDist = npcWorldHit.exitDist;
        const thickness = exitDist !== undefined ? exitDist - worldHitDist : 999;
        const penCost = thickness * surfacePenResistance(hitSurf);
        if (thickness > 0.004 && thickness < 1.8 && penCost < penPower) {
          const exitPoint = segOrigin.add(curDir.scale(exitDist!));
          if (hitSurf !== 'puddle' && exitPoint.y > world.getGroundHeight(exitPoint.x, exitPoint.z) + 0.03) {
            spawnPermanentWorldDamage(
              exitPoint,
              curDir,
              hitSurf,
              curDir,
              hitTree,
              (isAk ? 0.92 : 0.72) * Math.max(0.55, dmgMul),
              npcWorldHit.hitRadius,
              true
            );
          }
          penPower -= penCost;
          dmgMul *= Math.max(0.30, 1 - (penCost / (penPower + penCost)) * 0.52);
          segOrigin = exitPoint.add(curDir.scale(0.03));
          const defl = hitSurf === 'metal' || hitSurf === 'brick' ? 0.035 : 0.018;
          curDir = curDir
            .add(new Vector3((Math.random() - 0.5) * defl, (Math.random() - 0.5) * defl, (Math.random() - 0.5) * defl))
            .normalize();
          continue;
        }
        break;
      } else {
        break;
      }
    }
  };

  const dynamicObstaclesCache: DynamicObstacle[] = [];

  return {
    setSelection(weaponId: WeaponId) {
      const weaponChanged = weaponId !== selectedWeapon;
      selectedWeapon = weaponId;
      if (weaponChanged) {
        sniperBoltTimer = -1;
        sniperBoltSliceUsesSample = false;
        audio.stopSniperBoltSlice();
        shotgunPumpTimer = -1;
        shotgunPumpBackSoundPlayed = false;
        shotgunPumpHullEjected = false;
        shotgunPumpFwdSoundPlayed = false;
        sniperScopeBlend = 0;
        latestSniperScopeState.active = false;
        latestSniperScopeState.blend = 0;
        latestSniperScopeState.shadowOffsetX = 0;
        latestSniperScopeState.shadowOffsetY = 0;
        latestSniperScopeState.dotOffsetX = 0;
        latestSniperScopeState.dotOffsetY = 0;
        latestSniperScopeState.cantDeg = 0;
        rebuildPlayerWeapon();
        if (!menuOpenState) {
          // Subtle physical shoulder raise/settle impulse on weapon draw
          reloadBumpY = -0.036;
          reloadBumpYVel = 0.18;
          reloadBumpPitch = 0.14;
          reloadBumpRoll = weaponId === 'glock' ? 0.11 : -0.14;
        }
      }
    },
    setNightMode(enabled: boolean) {
      nightModeActive = enabled;
    },
    setGraphicsQuality(quality: GraphicsQuality) {
      currentGraphicsQuality = quality;
      playerWeapon?.setGraphicsQuality?.(quality);
      const nextPerf = quality === 'performance';
      if (nextPerf === performanceMode) return;
      performanceMode = nextPerf;
      const smallMatLights = performanceMode ? 5 : 4;
      const midMatLights = performanceMode ? 6 : 6;
      const setMatLights = (mat: PBRMaterial, lights: number) => {
        const wasFrozen = mat.isFrozen;
        if (wasFrozen) mat.unfreeze();
        mat.maxSimultaneousLights = lights;
        if (wasFrozen) mat.freeze();
      };
      setMatLights(bloodPoolMat, midMatLights);
      setMatLights(brassMat, midMatLights);
      [
        woundHoleMat,
        goreChunkMat,
        goreBoneMat,
        goreBrainMat,
        goreSleeveMat,
        goreGloveMat,
        goreBootMat,
        treeWoundMat,
        woodHoleMat,
        concreteSpallMat,
        brickSpallMat,
        metalPunctureMat,
        mudCraterMat,
        sandbagTearMat,
        rawSplinterMat,
        rawBarkFlakeMat,
        rawConcreteChunkMat,
        rawBrickChipMat,
        rawDirtClodMat,
        rawRebarMat,
      ].forEach((mat) => {
        setMatLights(mat, smallMatLights);
      });
      if (performanceMode) {
        laserDotLight.intensity = 0;
        for (const npc of npcSoldiers) {
          npc.flashlight.intensity = 0;
        }
      }
    },
    setTacticalDevice(mode: TacticalDeviceMode) {
      if (tacticalDevice === mode) return;
      tacticalDevice = mode;
      if (playerWeapon) {
        playerWeapon.setDeviceMode(mode, true);
        deviceSwapMidClickTimer = 0.19;
        audio.playFlashlightClick();
        reloadBumpRollVel += selectedWeapon === 'glock' ? 0.24 : -0.32;
        reloadBumpPitchVel += 0.22;
      }
    },
    setMenuOpen(open: boolean) {
      if (menuOpenState === open) return;
      menuOpenState = open;
      audio.playTabletRaise(open);
      if (!open) {
        playerTablet?.setPointer(0.5, 0.5, false);
      }
    },
    setTabletPointer(u: number, v: number, active: boolean) {
      playerTablet?.setPointer(u, v, active);
    },
    triggerTabletTap(u: number, v: number, isAction = false) {
      playerTablet?.triggerTap(u, v);
      audio.playTabletTap(isAction);
    },
    getMenuBlurAmount() {
      const t = Math.max(0, Math.min(1, tabletRaiseBlend));
      return t * t * (3 - 2 * t);
    },
    getTabletProjection() {
      return latestTabletProjection;
    },
    getMagInspectScreenPoint(camera: Camera, lensDistortion: number) {
      if (
        !playerWeapon ||
        !magCheckActive ||
        magCheckAbortReverse ||
        magCheckT < 0.72
      ) {
        return null;
      }
      camera.computeWorldMatrix();
      camera.getDirectionToRef(Vector3.Up(), _magProjCamUp);
      _magProjCamUp.normalize();
      if (!playerWeapon.getMagazineTopWorldPos(_magProjTopW, _magProjCamUp)) {
        return null;
      }
      const engine = scene.getEngine();
      const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
      const kDistort = lensDistortion * 1.45;
      const edgeScale = 1 / (1 + kDistort * (0.25 * aspect * aspect + 0.25) * 0.42);
      camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(), _magProjViewProj);
      const projected = projectWorldToDistortedHtmlPoint(
        _magProjTopW,
        _magProjViewProj,
        aspect,
        kDistort,
        edgeScale,
        _magProjNdc
      );
      cachedMagInspectPoint.x = Math.max(0.08, Math.min(0.92, projected.x));
      cachedMagInspectPoint.y = Math.max(0.10, Math.min(0.88, projected.y));
      return cachedMagInspectPoint;
    },
    getLaserGlareState(): LaserGlareState {
      cachedLaserGlareState.u = laserGlareU;
      cachedLaserGlareState.v = laserGlareV;
      cachedLaserGlareState.intensity = laserGlareIntensity;
      return cachedLaserGlareState;
    },
    getSniperScopeState(): SniperScopeState {
      return latestSniperScopeState;
    },
    triggerReload,
    setMagCheckHeld,
    tryBeginGlockSlidePullAtScreenPoint,
    beginGlockSlidePullKeyHold,
    dragGlockSlidePull,
    endGlockSlidePull,
    toggleWeaponInspect,
    setWeaponInspect,
    resetCombat() {
      weaponInspectActive = false;
      weaponInspectBlend = 0;
      resetSlidePullState();
      magAmmoByWeapon.ak = 29;
      magAmmoByWeapon.glock = 16;
      magAmmoByWeapon.sniper = 4;
      magAmmoByWeapon.shotgun = 6;
      chamberByWeapon.ak = true;
      chamberByWeapon.glock = true;
      chamberByWeapon.sniper = true;
      chamberByWeapon.shotgun = true;
      sniperSpentCaseInChamber = false;
      shotgunSpentHullInChamber = false;
      reloadTimer = -1;
      reloadIsMagCheck = false;
      reloadChamberEjected = false;
      pendingChamberEject = null;
      magCheckHeld = false;
      magCheckActive = false;
      magCheckT = 0;
      magCheckAbortReverse = false;
      akReloadUsesSample = false;
      sniperReloadUsesSample = false;
      audio.stopAkReload();
      audio.stopSniperReload();
      audio.stopSniperBoltSlice();
      audio.stopGlockReload();
      audio.stopAllNpcAgonyBreathing();
      sniperBoltTimer = -1;
      sniperBoltSliceUsesSample = false;
      shotgunPumpTimer = -1;
      shotgunPumpBackSoundPlayed = false;
      shotgunPumpHullEjected = false;
      shotgunPumpFwdSoundPlayed = false;
      sniperScopeBlend = 0;
      latestSniperScopeState.active = false;
      latestSniperScopeState.blend = 0;
      latestSniperScopeState.shadowOffsetX = 0;
      latestSniperScopeState.shadowOffsetY = 0;
      latestSniperScopeState.dotOffsetX = 0;
      latestSniperScopeState.dotOffsetY = 0;
      latestSniperScopeState.cantDeg = 0;
      reloadBumpX = 0;
      reloadBumpXVel = 0;
      reloadBumpY = 0;
      reloadBumpYVel = 0;
      reloadBumpZ = 0;
      reloadBumpZVel = 0;
      reloadBumpPitch = 0;
      reloadBumpPitchVel = 0;
      reloadBumpYaw = 0;
      reloadBumpYawVel = 0;
      reloadBumpRoll = 0;
      reloadBumpRollVel = 0;
      playerFireCooldown = 0;
      vmRecoilX = 0;
      vmRecoilXVel = 0;
      vmRecoilY = 0;
      vmRecoilYVel = 0;
      vmRecoilZ = 0;
      vmRecoilZVel = 0;
      vmRecoilPitch = 0;
      vmRecoilPitchVel = 0;
      vmRecoilYaw = 0;
      vmRecoilYawVel = 0;
      vmRecoilRoll = 0;
      vmRecoilRollVel = 0;
      vmClimbPitch = 0;
      vmClimbYaw = 0;
      vmClimbDelay = 0;
      recoilHeat = 0;
      aimBlend = 0;
      aimBlendVel = 0;
      swayYaw = 0;
      swayYawVel = 0;
      swayPitch = 0;
      swayPitchVel = 0;
      swayX = 0;
      swayXVel = 0;
      swayY = 0;
      swayYVel = 0;
      swayRoll = 0;
      swayRollVel = 0;
      strafeBank = 0;
      strafeBankVel = 0;
      strafeShiftX = 0;
      strafeShiftXVel = 0;
      freeYawRoll = 0;
      freeYawRollVel = 0;
      vmAirY = 0;
      vmAirYVel = 0;
      vmAirPitch = 0;
      vmAirPitchVel = 0;
      vmMomZ = 0;
      vmMomZVel = 0;
      vmMomPitch = 0;
      vmMomPitchVel = 0;
      vmMomRoll = 0;
      vmMomRollVel = 0;
      continuousMagShots = 0;
      lastPlayerShotElapsed = -999;
      cameraAdjustTimer = -1;
      cameraAdjustNudgeFired = false;
      cameraAdjustSecondNudgeFired = false;
      playerGunshotRevealTimer = 0;
      playerBleedDripTimer = 0;
      playerDeathBloodSpawned = false;
      laserGlareIntensity = 0;
      clearVfx();
      if (loadState === 'ready') {
        rebuildActors();
      }
    },
    resetLocalCombatLoadout() {
      weaponInspectActive = false;
      weaponInspectBlend = 0;
      resetSlidePullState();
      magAmmoByWeapon.ak = 29;
      magAmmoByWeapon.glock = 16;
      magAmmoByWeapon.sniper = 4;
      magAmmoByWeapon.shotgun = 6;
      chamberByWeapon.ak = true;
      chamberByWeapon.glock = true;
      chamberByWeapon.sniper = true;
      chamberByWeapon.shotgun = true;
      sniperSpentCaseInChamber = false;
      shotgunSpentHullInChamber = false;
      reloadTimer = -1;
      reloadIsMagCheck = false;
      reloadChamberEjected = false;
      pendingChamberEject = null;
      magCheckHeld = false;
      magCheckActive = false;
      magCheckT = 0;
      magCheckAbortReverse = false;
      akReloadUsesSample = false;
      sniperReloadUsesSample = false;
      audio.stopAkReload();
      audio.stopSniperReload();
      audio.stopSniperBoltSlice();
      audio.stopGlockReload();
      sniperBoltTimer = -1;
      shotgunPumpTimer = -1;
      sniperScopeBlend = 0;
      playerFireCooldown = 0;
      recoilHeat = 0;
      aimBlend = 0;
      aimBlendVel = 0;
      playerDeathBloodSpawned = false;
    },
    syncRemotePlayers(players: RemotePlayerSnapshot[], localPlayerId: string | null) {
      applyRemoteSyncList(players, localPlayerId);
    },
    triggerRemoteFire(
      playerId: string,
      weaponId: WeaponId,
      ox: number,
      oy: number,
      oz: number,
      dx: number,
      dy: number,
      dz: number
    ) {
      const shooter = npcSoldiers.find((n) => n.isRemotePlayer && n.remoteId === playerId);
      const origin = new Vector3(ox, oy, oz);
      const dir = new Vector3(dx, dy, dz);
      if (dir.lengthSquared() < 1e-6) dir.set(0, 0, 1);
      else dir.normalize();

      if (shooter) {
        if (shooter.status === 'active' && (shooter.weaponId !== weaponId || !shooter.instance.heldWeapon)) {
          swapRemoteNpcWeapon(shooter, weaponId);
        }
        shooter.recoilKick = 1.0;
        if (weaponId === 'sniper') {
          shooter.remoteSniperBoltTimer = 0;
        } else if (weaponId === 'shotgun') {
          shooter.remoteShotgunPumpTimer = 0;
        }
      }
      const listenerPos = lastActiveCamera ? lastActiveCamera.position : origin;
      const distToListener = Vector3.Distance(listenerPos, origin);
      let occluded = false;
      if (distToListener > 1.2) {
        const toCam = listenerPos.subtract(origin).normalize();
        occluded = world.raycast(origin, toCam, distToListener - 0.35) !== null;
      }
      audio.playGunshot(weaponId, distToListener, origin, occluded);
      spawnMuzzleFlash(origin, weaponId === 'sniper' ? 24 : weaponId === 'shotgun' ? 22 : 16, dir);

      if (shooter && distToListener < 24 && weaponId !== 'sniper' && weaponId !== 'shotgun') {
        const fwdX = Math.sin(shooter.yaw);
        const fwdZ = Math.cos(shooter.yaw);
        const rightX = fwdZ;
        const rightZ = -fwdX;
        const ejectPos = new Vector3(
          shooter.x + fwdX * 0.24 + rightX * 0.14,
          shooter.y + 1.39,
          shooter.z + fwdZ * 0.24 + rightZ * 0.14
        );
        spawnPhysicalCasing(
          ejectPos,
          new Vector3(rightX, 0, rightZ),
          Vector3.Up(),
          new Vector3(fwdX, 0, fwdZ),
          weaponId === 'ak'
        );
      }

      const worldHit: DebrisHit = { dist: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };
      const hasHit = world.raycastSurface(origin, dir, 140, worldHit);
      const endDist = hasHit ? worldHit.dist : 85;
      const endPoint = origin.add(dir.scale(endDist));
      spawnTracer(origin, endPoint);
      if (hasHit) {
        spawnPermanentWorldDamage(endPoint, worldHit.normal, worldHit.surface, dir, worldHit.treeId, 0.9, worldHit.hitRadius, false);
        audio.playMaterialImpact(worldHit.surface, distToListener, endPoint);
      }
    },
    triggerRemoteDamaged(
      targetId: string,
      hp: number,
      hitZone: PlayerHitZone,
      hx: number,
      hy: number,
      hz: number,
      attackerX: number,
      attackerZ: number,
      isHelmet: boolean
    ) {
      const npc = npcSoldiers.find((n) => n.isRemotePlayer && n.remoteId === targetId);
      if (!npc) return;
      npc.hp = hp;
      const impactPoint = new Vector3(hx, hy, hz);
      const zone: HitZone = hitZone as HitZone;
      attachWoundHole(npc, zone, impactPoint);
      paintBloodStainOnNpc(npc, zone, impactPoint, zone === 'head' ? 1.45 : 1.15, false);
      spawnImpactBurst(impactPoint, true, zone === 'head' ? 1.5 : 1.0);
      npc.flinchTimer = 0.28;
      if (isHelmet && npc.hasHelmet) {
        const bDir = new Vector3(hx - attackerX, 0.2, hz - attackerZ).normalize();
        paintBulletHoleOnHelmet(npc, impactPoint);
        detachHelmetFromNpc(npc, bDir, 1.0);
        spawnHelmetSparks(impactPoint, bDir);
        if (lastActiveCamera) {
          audio.playHelmetRicochet(Vector3.Distance(lastActiveCamera.position, impactPoint), impactPoint);
        }
      }
    },
    triggerRemoteKilled(
      victimId: string,
      killerX: number,
      killerZ: number,
      hitZone: PlayerHitZone,
      hx: number,
      hy: number,
      hz: number,
      headshot: boolean
    ) {
      const npc = npcSoldiers.find((n) => n.isRemotePlayer && n.remoteId === victimId);
      if (!npc || npc.status === 'dead') return;
      const impactPoint = new Vector3(hx, hy, hz);
      const bdx = impactPoint.x - killerX;
      const bdz = impactPoint.z - killerZ;
      const bLen = Math.max(0.05, Math.hypot(bdx, bdz));
      const bDirX = bdx / bLen;
      const bDirZ = bdz / bLen;
      const bLocalFwd = bDirX * Math.sin(npc.yaw) + bDirZ * Math.cos(npc.yaw);
      const shotDir = new Vector3(bDirX, 0, bDirZ);
      const zone: HitZone = hitZone as HitZone;
      if (headshot && npc.hasHelmet) {
        detachHelmetFromNpc(npc, new Vector3(bDirX, 0.18, bDirZ).normalize(), 0.72);
      }
      npc.hp = 0;
      npc.fatalZone = zone;
      enterDeadState(npc, npc.status, zone, bDirX, bDirZ, bLocalFwd, impactPoint, shotDir, headshot ? 110 : 50, 'chest');
      if (headshot && !npc.severedParts.head) {
        npc.pendingHeadGore = true;
      }
      audio.playLanding(6.0, { x: npc.x, y: npc.y, z: npc.z });
    },
    triggerRemoteRespawn(
      playerId: string,
      x: number,
      y: number,
      z: number,
      yaw: number,
      weaponId: WeaponId
    ) {
      const npc = npcSoldiers.find((n) => n.isRemotePlayer && n.remoteId === playerId);
      if (!npc) return;
      npc.ragdoll?.dispose();
      npc.ragdoll = null;
      npc.wounds.forEach((w) => w.anchor.dispose());
      npc.wounds = [];
      npc.goreStumps.forEach((m) => m.dispose());
      npc.goreStumps = [];
      npc.bloodPool?.mesh.dispose();
      npc.bloodPool = null;
      npc.headGoreMeshes.forEach((m) => m.dispose());
      npc.headGoreMeshes = [];
      npc.weaponDropState = null;
      if (npc.instance.helmetRoot && npc.instance.headAttach) {
        npc.instance.helmetRoot.parent = npc.instance.headAttach;
        npc.instance.helmetRoot.position.set(0, 0, 0);
        npc.instance.helmetRoot.rotationQuaternion = null;
        npc.instance.helmetRoot.scaling.setAll(1);
        if (npc.instance.helmetMesh) npc.instance.helmetMesh.position.set(0, 0, 0);
      }
      npc.hasHelmet = true;
      npc.helmetDropState = null;
      npc.settledDead = false;
      npc.status = 'active';
      npc.hp = 100;
      npc.deathProgress = 0;
      npc.instance.downBlend = 0;
      resetNpcBloodStains(npc);
      const sy = y || world.getGroundHeight(x, z);
      npc.x = x;
      npc.y = sy;
      npc.z = z;
      npc.yaw = yaw;
      npc.remoteTargetX = x;
      npc.remoteTargetY = sy;
      npc.remoteTargetZ = z;
      npc.remoteTargetYaw = yaw;
      swapRemoteNpcWeapon(npc, weaponId);
    },
    getDynamicObstacles(): DynamicObstacle[] {
      let count = 0;
      for (let i = 0; i < npcSoldiers.length; i++) {
        const n = npcSoldiers[i];
        if (n.status !== 'active') continue;
        let item = dynamicObstaclesCache[count];
        if (!item) {
          item = { x: 0, y: 0, z: 0, radius: NPC_RADIUS, height: NPC_HEIGHT };
          dynamicObstaclesCache[count] = item;
        }
        item.x = n.x;
        item.y = n.y;
        item.z = n.z;
        item.height = n.crouching ? 1.15 : NPC_HEIGHT;
        count++;
      }
      dynamicObstaclesCache.length = count;
      return dynamicObstaclesCache;
    },
    getCombatTelemetry(): CombatStatsSnapshot {
      let enemiesRemaining = 0;
      for (const n of npcSoldiers) {
        if (n.status === 'active') enemiesRemaining++;
      }
      return {
        ammo: getTotalAmmo(selectedWeapon),
        maxAmmo: getWeaponMaxMag(selectedWeapon),
        magAmmo: magAmmoByWeapon[selectedWeapon],
        chambered: chamberByWeapon[selectedWeapon],
        isReloading: reloadTimer >= 0,
        isCheckingMag: magCheckActive && !magCheckAbortReverse && magCheckT >= 0.72,
        isMagCheckBusy: magCheckActive,
        isSlidePullBusy: slidePullActive || slideGrabReleasing,
        isInspectingWeapon: weaponInspectActive,
        reloadFrac: reloadTimer >= 0 ? Math.max(0, Math.min(1, reloadTimer / Math.max(0.1, reloadDuration))) : 0,
        magCheckFrac: magCheckActive ? Math.max(0, Math.min(1, magCheckT)) : 0,
        slidePullFrac: slidePullCurrent,
        friendlyFireTimer: 0,
        enemiesRemaining,
        alliesRemaining: 0,
      };
    },
    getLoadState() {
      return loadState;
    },
    retryLoad() {
      startAssetLoad(true, true);
    },
    setRagdollPhysics(mgr: RagdollPhysicsManager | null) {
      if (ragdollPhysics && ragdollPhysics !== mgr) {
        npcSoldiers.forEach((n) => {
          n.ragdoll?.dispose();
          n.ragdoll = null;
        });
      }
      ragdollPhysics = mgr;
      if (mgr) {
        // Attach physics ragdolls to any NPCs already downed/crawling/dead before WASM finished loading
        for (let i = 0; i < npcSoldiers.length; i++) {
          const n = npcSoldiers[i];
          if (n.status !== 'active' && !n.ragdoll) {
            const mode =
              n.status === 'downed'
                ? 'agony_downed'
                : n.status === 'crawling'
                  ? 'agony_crawling'
                  : 'dead';
            ensureNpcHavokRagdoll(n, mode);
          }
        }
      }
    },
    update(
      dt: number,
      elapsedSec: number,
      playerState: PlayerBodyState,
      camera: Camera,
      wantsFire = false,
      hasShotTap = false,
      onShotTapConsumed?: () => void,
      lensDistortion = 0.34
    ): FaceBlurBox[] {
      lastActiveCamera = camera;
      lastActiveLensDistortion = lensDistortion;
      const clampedDt = Math.max(0.0005, Math.min(Number.isFinite(dt) ? dt : 0.016, 0.05));
      const vmSteps = clampedDt > 0.02 ? 4 : 2;
      const vmSubDt = clampedDt / vmSteps;
      // Preserve up to ~1 frame of sub-frame fire interval carryover during full-auto AK bursts, clamp at 0 when idle
      const rawNextCooldown = playerFireCooldown - clampedDt;
      const akTriggerActive =
        selectedWeapon === 'ak' &&
        wantsFire &&
        !menuOpenState &&
        !playerState.isDead &&
        tabletRaiseBlend < 0.02 &&
        weaponHideBlend < 0.14;
      playerFireCooldown = akTriggerActive ? Math.max(-clampedDt, rawNextCooldown) : Math.max(0, rawNextCooldown);

      const menuWantsOpen = menuOpenState && !playerState.isDead;
      if (menuWantsOpen) {
        // Opening menu: first stow weapon down, then raise tablet
        weaponHideBlend += (1 - weaponHideBlend) * (1 - Math.exp(-15.0 * clampedDt));
        if (weaponHideBlend > 0.996) weaponHideBlend = 1;
        if (weaponHideBlend >= 0.85) {
          tabletRaiseBlend += (1 - tabletRaiseBlend) * (1 - Math.exp(-11.0 * clampedDt));
          if (tabletRaiseBlend > 0.996) tabletRaiseBlend = 1;
        }
      } else {
        // Closing menu: first drop & hide tablet completely, ONLY THEN draw/raise the weapon
        tabletRaiseBlend += (0 - tabletRaiseBlend) * (1 - Math.exp(-13.5 * clampedDt));
        if (tabletRaiseBlend < 0.005) tabletRaiseBlend = 0;
        if (tabletRaiseBlend <= 0.005) {
          weaponHideBlend += (0 - weaponHideBlend) * (1 - Math.exp(-10.0 * clampedDt));
          if (weaponHideBlend < 0.002) weaponHideBlend = 0;
        } else {
          weaponHideBlend = 1;
        }
      }
      const menuStowEase = weaponHideBlend * weaponHideBlend * (3 - 2 * weaponHideBlend);

      const effectiveWantsFire = wantsFire && !menuOpenState && tabletRaiseBlend < 0.02 && weaponHideBlend < 0.14;
      const effectiveShotTap = hasShotTap && !menuOpenState && tabletRaiseBlend < 0.02 && weaponHideBlend < 0.14;
      if (hasShotTap && !effectiveShotTap) {
        onShotTapConsumed?.();
      }

      if (muzzleLightTimer > 0) {
        muzzleLightTimer -= clampedDt;
        if (muzzleLightTimer <= 0) muzzleLight.intensity = 0;
      }
      for (let i = activeTracers.length - 1; i >= 0; i--) {
        const tr = activeTracers[i];
        tr.age += clampedDt;
        if (tr.age >= tr.maxAge) {
          tracerPool.release(tr.mesh);
          tracerTrailPool.release(tr.trail);
          activeTracers.splice(i, 1);
          continue;
        }
        const headDist = Math.min(tr.dist, tr.age * tr.boltSpeed);
        if (tr.age <= tr.flightTime + 0.022) {
          const streakLen = Math.min(headDist, Math.min(3.2, Math.max(0.75, tr.dist * 0.22)));
          const tailDist = Math.max(0, headDist - streakLen);
          const segLen = Math.max(0.08, headDist - tailDist);
          const midDist = (headDist + tailDist) * 0.5;
          const thick = 1.0 + Math.min(1.5, midDist * 0.032);
          tr.dir.scaleToRef(midDist, _vfxTmp);
          tr.start.addToRef(_vfxTmp, tr.mesh.position);
          tr.mesh.scaling.set(thick, thick, segLen);
        } else {
          tr.mesh.isVisible = false;
        }

        const fadeT = tr.age / tr.maxAge;
        const trailThick = Math.max(0.01, (1 - fadeT) * (1 - fadeT)) * (1.0 + Math.min(1.1, tr.dist * 0.02));
        const trailLen = Math.max(0.12, headDist);
        tr.dir.scaleToRef(trailLen * 0.5, _vfxTmp);
        tr.start.addToRef(_vfxTmp, tr.trail.position);
        tr.trail.scaling.set(trailThick, trailThick, trailLen);
        if (fadeT > 0.96) {
          tr.trail.isVisible = false;
        }
      }
      for (let i = activeBursts.length - 1; i >= 0; i--) {
        const b = activeBursts[i];
        b.age += clampedDt;
        if (b.age >= b.maxAge) {
          for (const p of b.particles) p.pool.release(p.mesh);
          activeBursts.splice(i, 1);
        } else {
          const lifeFrac = b.age / b.maxAge;
          for (const p of b.particles) {
            const gScale = p.gravityScale ?? 1.0;
            p.vel.y -= 9.8 * gScale * clampedDt;
            p.vel.scaleToRef(clampedDt, _vfxTmp);
            p.mesh.position.addInPlace(_vfxTmp);
            if (p.angVel) {
              p.mesh.rotation.x += p.angVel.x * clampedDt;
              p.mesh.rotation.y += p.angVel.y * clampedDt;
              p.mesh.rotation.z += p.angVel.z * clampedDt;
            }
            if (p.mode === 'shell') {
              p.mesh.scaling.setAll(lifeFrac > 0.8 ? Math.max(0.1, (1 - lifeFrac) * 5) : 1);
            } else if (p.mode === 'spark') {
              const fade = Math.max(0.05, 1 - lifeFrac);
              p.mesh.scaling.set(fade, fade, Math.max(0.25, fade * 1.15));
              if (p.vel.lengthSquared() > 1e-4) {
                if (!p.mesh.rotationQuaternion) p.mesh.rotationQuaternion = new Quaternion();
                _vfxDirTmp.copyFrom(p.vel).normalize();
                Quaternion.FromLookDirectionLHToRef(_vfxDirTmp, _UNIT_UP, p.mesh.rotationQuaternion);
              }
            } else {
              const fade = Math.max(0.05, 1 - lifeFrac);
              p.mesh.scaling.setAll(fade);
            }
          }
        }
      }

      // Physical gravity + wall/ground bounce for flying gore chunks & severed limbs
      for (let i = activeGoreChunks.length - 1; i >= 0; i--) {
        const g = activeGoreChunks[i];
        if (g.settled) {
          activeGoreChunks.splice(i, 1);
          continue;
        }
        g.vel.y -= 9.8 * clampedDt;
        const pos = g.node.position;
        const nextX = pos.x + g.vel.x * clampedDt;
        const nextZ = pos.z + g.vel.z * clampedDt;
        const resolved = resolveNpcWorldCollision(
          world,
          pos.x,
          pos.z,
          nextX,
          nextZ,
          pos.y,
          0.06,
          0.14,
          0.08,
          0.85,
          0.08
        );
        if (Math.abs(resolved.x - nextX) > 0.002) g.vel.x *= -0.35;
        if (Math.abs(resolved.z - nextZ) > 0.002) g.vel.z *= -0.35;
        pos.x = resolved.x;
        pos.z = resolved.z;
        pos.y += g.vel.y * clampedDt;

        g.node.rotation.x += g.angVel.x * clampedDt;
        g.node.rotation.y += g.angVel.y * clampedDt;
        g.node.rotation.z += g.angVel.z * clampedDt;

        const floorY = world.getGroundHeight(pos.x, pos.z) + g.halfH;
        if (pos.y <= floorY) {
          pos.y = floorY;
          if (!g.hasLanded) {
            g.hasLanded = true;
            if (g.smearOnLand) {
              spawnGroundBloodSmear(pos.x, pos.z, 0.14 + Math.random() * 0.10);
            }
          }
          const ggx = (world.getGroundHeight(pos.x + 0.18, pos.z) - world.getGroundHeight(pos.x - 0.18, pos.z)) / 0.36;
          const ggz = (world.getGroundHeight(pos.x, pos.z + 0.18) - world.getGroundHeight(pos.x, pos.z - 0.18)) / 0.36;
          const gTan = Math.hypot(ggx, ggz);
          if (g.vel.y < -0.65) {
            g.vel.y = -g.vel.y * 0.24;
            g.vel.x *= 0.45;
            g.vel.z *= 0.45;
            g.angVel.scaleInPlace(0.45);
          } else if (gTan > 0.58) {
            const sec = Math.sqrt(1 + gTan * gTan);
            const aDown = Math.max(0.8, 9.81 * (gTan / sec - 0.38 / sec));
            g.vel.x += (-ggx / gTan) * aDown * clampedDt;
            g.vel.z += (-ggz / gTan) * aDown * clampedDt;
            g.vel.y = 0;
          } else {
            g.vel.set(0, 0, 0);
            g.angVel.set(0, 0, 0);
            g.settled = true;
            recordGoreGroundSpot(pos, Math.max(0.24, g.blurRadius));
          }
        }
      }

      // 3D physical trajectories, angle-dependent surface ricochets & persistent ground resting for shell casings
      for (let i = 0; i < physicalCasings.length; i++) {
        const c = physicalCasings[i];
        if (c.settled) continue;
        c.age += clampedDt;

        let remDt = clampedDt;
        for (let step = 0; step < 3 && remDt > 1e-4; step++) {
          c.vel.y -= 9.81 * remDt;
          _casingStepVec.copyFrom(c.vel).scaleInPlace(remDt);
          const stepLen = _casingStepVec.length();
          if (stepLen > 1e-5) {
            _casingStepVec.scaleToRef(1 / stepLen, _casingStepDir);
            if (world.raycastSurface(c.pos, _casingStepDir, stepLen + c.radius, _debrisHit)) {
              const travel = Math.max(0, _debrisHit.dist - c.radius);
              const frac = Math.min(1, travel / (stepLen + c.radius));
              c.pos.addInPlace(_casingStepDir.scale(travel));
              c.pos.addInPlace(_debrisHit.normal.scale(0.0012));

              const vn = Vector3.Dot(c.vel, _debrisHit.normal);
              if (vn < 0) {
                const surf = _debrisHit.surface;
                const restitution =
                  surf === 'metal' ? 0.58 : surf === 'brick' ? 0.50 : surf === 'wood' ? 0.42 : 0.20;
                const tangentKeep =
                  surf === 'metal' ? 0.80 : surf === 'brick' ? 0.75 : surf === 'wood' ? 0.68 : 0.46;

                const nScale = (1 + restitution) * vn;
                c.vel.x = c.vel.x * tangentKeep - _debrisHit.normal.x * (nScale - vn * (1 - tangentKeep));
                c.vel.y = c.vel.y * tangentKeep - _debrisHit.normal.y * (nScale - vn * (1 - tangentKeep));
                c.vel.z = c.vel.z * tangentKeep - _debrisHit.normal.z * (nScale - vn * (1 - tangentKeep));

                // Subtle organic scatter from tumbling cylindrical edge impact
                const impMag = Math.abs(vn);
                if (impMag > 0.35) {
                  const scatter = Math.min(0.32, impMag * 0.11);
                  c.vel.x += (Math.random() - 0.5) * scatter;
                  c.vel.z += (Math.random() - 0.5) * scatter;
                  c.angVel.scaleInPlace(0.65);
                  c.angVel.x += (Math.random() - 0.5) * impMag * 8;
                  c.angVel.y += (Math.random() - 0.5) * impMag * 8;
                  c.angVel.z += (Math.random() - 0.5) * impMag * 8;
                }

                if (c.bounces < 4 && impMag > 0.42) {
                  audio.playShellCasingBounce(surf, impMag, Vector3.Distance(camera.position, c.pos), c.pos);
                }
                c.bounces += 1;
              }
              remDt *= Math.max(0, 1 - frac);
            } else {
              c.pos.addInPlace(_casingStepVec);
              remDt = 0;
            }
          } else {
            remDt = 0;
          }
        }

        world.getFloorSurface(c.pos.x, c.pos.z, c.pos.y + 0.04, _debrisFloor);
        const minRestY = _debrisFloor.y + c.radius;
        if (c.pos.y <= minRestY + 0.001) {
          c.pos.y = minRestY;
          if (c.vel.y < -0.52) {
            const surf = _debrisFloor.surface;
            const restitution =
              surf === 'metal' ? 0.54 : surf === 'brick' ? 0.46 : surf === 'wood' ? 0.38 : 0.18;
            const impMag = -c.vel.y;
            c.vel.y = impMag * restitution;
            c.vel.x *= 0.65;
            c.vel.z *= 0.65;
            c.angVel.scaleInPlace(0.6);
            if (c.bounces < 4) {
              audio.playShellCasingBounce(surf, impMag, Vector3.Distance(camera.position, c.pos), c.pos);
            }
            c.bounces += 1;
          } else if (_debrisFloor.normal.y < 0.78) {
            // Slide down steep trench walls into the trench floor
            c.vel.x += _debrisFloor.normal.x * 7.5 * clampedDt;
            c.vel.z += _debrisFloor.normal.z * 7.5 * clampedDt;
            c.vel.x *= Math.exp(-3.2 * clampedDt);
            c.vel.z *= Math.exp(-3.2 * clampedDt);
            c.vel.y = 0;
          } else {
            const damp = Math.exp(-11.5 * clampedDt);
            c.vel.x *= damp;
            c.vel.z *= damp;
            c.vel.y = 0;
            c.angVel.scaleInPlace(Math.exp(-10 * clampedDt));
          }
        }

        // Compute tangent vector on surface so settled cylinder lies flat on duckboards, crates or sloped terrain
        const dotTN = Vector3.Dot(c.restDir, _debrisFloor.normal);
        _casingTangent.copyFrom(c.restDir).addInPlaceFromFloats(
          -_debrisFloor.normal.x * dotTN,
          -_debrisFloor.normal.y * dotTN,
          -_debrisFloor.normal.z * dotTN
        );
        if (_casingTangent.lengthSquared() < 1e-4) {
          _casingTangent.set(1, 0, 0);
        } else {
          _casingTangent.normalize();
        }
        Quaternion.FromUnitVectorsToRef(_UNIT_UP, _casingTangent, _casingTargetQ);

        const speedSq = c.vel.lengthSquared();
        if (c.pos.y <= minRestY + 0.002 && _debrisFloor.normal.y >= 0.78 && (speedSq < 0.015 || c.age > 4.5)) {
          c.pos.y = minRestY;
          c.vel.set(0, 0, 0);
          c.angVel.set(0, 0, 0);
          c.settled = true;
          if (!c.mesh.rotationQuaternion) c.mesh.rotationQuaternion = new Quaternion();
          c.mesh.rotationQuaternion.copyFrom(_casingTargetQ);
        } else if (c.age > 6.5) {
          c.pos.y = minRestY;
          c.vel.set(0, 0, 0);
          c.angVel.set(0, 0, 0);
          c.settled = true;
          if (!c.mesh.rotationQuaternion) c.mesh.rotationQuaternion = new Quaternion();
          c.mesh.rotationQuaternion.copyFrom(_casingTargetQ);
        } else if (c.mesh.rotationQuaternion) {
          if (c.pos.y <= minRestY + 0.012 && c.vel.y >= -0.25) {
            Quaternion.SlerpToRef(
              c.mesh.rotationQuaternion,
              _casingTargetQ,
              1 - Math.exp(-16 * clampedDt),
              c.mesh.rotationQuaternion
            );
          } else {
            Quaternion.RotationYawPitchRollToRef(
              c.angVel.y * clampedDt,
              c.angVel.x * clampedDt,
              c.angVel.z * clampedDt,
              _casingDeltaQ
            );
            c.mesh.rotationQuaternion.multiplyInPlace(_casingDeltaQ);
          }
        }

        c.mesh.position.copyFrom(c.pos);
        const inTun = world.getTunnelDarkness(c.pos.x, c.pos.z, c.pos.y) > 0.35;
        if (inTun !== c.inTunnel) {
          c.inTunnel = inTun;
          world.setOutdoorLightsExcluded([c.mesh], inTun);
        }
      }

      // Physical gravity + floor/wall bounce + ground settling for chipped concrete, bricks, wood splinters, bark & dirt clods
      for (let i = 0; i < activeWorldDebris.length; i++) {
        const d = activeWorldDebris[i];
        if (d.settled) continue;
        d.age += clampedDt;
        d.vel.y -= 9.81 * clampedDt;
        _dmgDebrisStepVec.copyFrom(d.vel).scaleInPlace(clampedDt);
        const stepLen = _dmgDebrisStepVec.length();
        if (stepLen > 1e-5) {
          _dmgDebrisStepVec.scaleToRef(1 / stepLen, _dmgDebrisStepDir);
          if (world.raycastSurface(d.pos, _dmgDebrisStepDir, stepLen + d.radius, _debrisHit)) {
            const travel = Math.max(0, _debrisHit.dist - d.radius);
            d.pos.addInPlace(_dmgDebrisStepDir.scale(travel));
            d.pos.addInPlace(_debrisHit.normal.scale(0.002));
            const vn = Vector3.Dot(d.vel, _debrisHit.normal);
            if (vn < 0) {
              const nScale = (1 + d.restitution) * vn;
              d.vel.x = d.vel.x * 0.56 - _debrisHit.normal.x * (nScale - vn * 0.44);
              d.vel.y = d.vel.y * 0.56 - _debrisHit.normal.y * (nScale - vn * 0.44);
              d.vel.z = d.vel.z * 0.56 - _debrisHit.normal.z * (nScale - vn * 0.44);
              d.angVel.scaleInPlace(0.5);
              d.bounces += 1;
            }
          } else {
            d.pos.addInPlace(_dmgDebrisStepVec);
          }
        }
        world.getFloorSurface(d.pos.x, d.pos.z, d.pos.y + 0.04, _debrisFloor);
        const minY = _debrisFloor.y + d.radius * 0.65;
        if (d.pos.y <= minY + 0.002) {
          d.pos.y = minY;
          if (d.vel.y < -0.55 && d.bounces < 3) {
            d.vel.y = -d.vel.y * d.restitution;
            d.vel.x *= 0.52;
            d.vel.z *= 0.52;
            d.angVel.scaleInPlace(0.5);
            d.bounces += 1;
          } else {
            d.vel.scaleInPlace(Math.exp(-14 * clampedDt));
            d.vel.y = 0;
            d.angVel.scaleInPlace(Math.exp(-12 * clampedDt));
            if (d.vel.lengthSquared() < 0.015 || d.age > 3.5) {
              d.settled = true;
            }
          }
        } else if (d.age > 5.0) {
          d.settled = true;
        }
        if (d.mesh.rotationQuaternion) {
          Quaternion.RotationYawPitchRollToRef(
            d.angVel.y * clampedDt,
            d.angVel.x * clampedDt,
            d.angVel.z * clampedDt,
            _dmgDebrisDeltaQ
          );
          d.mesh.rotationQuaternion.multiplyInPlace(_dmgDebrisDeltaQ);
        }
        d.mesh.position.copyFrom(d.pos);
        const inTun = world.getTunnelDarkness(d.pos.x, d.pos.z, d.pos.y) > 0.35;
        if (inTun !== d.inTunnel) {
          d.inTunnel = inTun;
          world.setOutdoorLightsExcluded([d.mesh], inTun);
        }
      }

      // Consume tree creak & earth-slam events from TrenchWorld to play spatial audio & spawn splinter/mud shockwaves
      const treeEvents: TreeCrashEvent[] = world.consumeTreeEvents();
      for (let ei = 0; ei < treeEvents.length; ei++) {
        const ev = treeEvents[ei];
        _treeEvtOrigin.set(ev.x, ev.y, ev.z);
        const distM = Vector3.Distance(camera.position, _treeEvtOrigin);
        if (ev.kind === 'creak') {
          audio.playTreeCreakCrack(distM, _treeEvtOrigin);
          spawnFlyingSurfaceDebris(_treeEvtOrigin, _UNIT_UP, 'tree', 6, 0.85);
        } else {
          audio.playTreeCrash(distM, _treeEvtOrigin);
          const steps = 3;
          for (let s = 1; s <= steps; s++) {
            const distAlong = (s / (steps + 0.3)) * Math.max(2.5, ev.length);
            const sx = ev.x + ev.dirX * distAlong;
            const sz = ev.z + ev.dirZ * distAlong;
            const sy = world.getGroundHeight(sx, sz) + 0.14;
            _treeEvtPt.set(sx, sy, sz);
            spawnImpactBurst(_treeEvtPt, false, 1.5);
            spawnFlyingSurfaceDebris(_treeEvtPt, _UNIT_UP, s === 1 ? 'tree' : 'mud', 3, 1.05);
          }
        }
      }

      // Swept 3D wall/duckboard/terrain physics & flat resting for dropped empty magazines
      for (let i = 0; i < droppedMagazines.length; i++) {
        const dm = droppedMagazines[i];
        if (dm.settled) continue;

        const magCollR = dm.hasBounced ? Math.max(0.020, dm.halfThick) : 0.038;
        let remDt = clampedDt;
        for (let step = 0; step < 2 && remDt > 1e-4; step++) {
          dm.vel.y -= 9.81 * remDt;
          _magStepVec.copyFrom(dm.vel).scaleInPlace(remDt);
          const stepLen = _magStepVec.length();
          if (stepLen > 1e-5) {
            _magStepVec.scaleToRef(1 / stepLen, _magStepDir);
            if (world.raycastSurface(dm.pos, _magStepDir, stepLen + magCollR, _debrisHit)) {
              const travel = Math.max(0, _debrisHit.dist - magCollR);
              const frac = Math.min(1, travel / (stepLen + magCollR));
              dm.pos.addInPlace(_magStepDir.scale(travel));
              dm.pos.addInPlace(_debrisHit.normal.scale(0.002));

              const vn = Vector3.Dot(dm.vel, _debrisHit.normal);
              if (vn < 0) {
                const surf = _debrisHit.surface;
                const restitution = surf === 'mud' ? 0.22 : 0.34;
                const tangentKeep = surf === 'mud' ? 0.50 : 0.68;
                const nScale = (1 + restitution) * vn;
                dm.vel.x = dm.vel.x * tangentKeep - _debrisHit.normal.x * (nScale - vn * (1 - tangentKeep));
                dm.vel.y = dm.vel.y * tangentKeep - _debrisHit.normal.y * (nScale - vn * (1 - tangentKeep));
                dm.vel.z = dm.vel.z * tangentKeep - _debrisHit.normal.z * (nScale - vn * (1 - tangentKeep));
                dm.angVel.scaleInPlace(0.45);
              }
              if (!dm.impactSoundPlayed) {
                dm.impactSoundPlayed = true;
                audio.playReloadStage('magDrop');
              }
              dm.hasBounced = true;
              remDt *= Math.max(0, 1 - frac);
            } else {
              dm.pos.addInPlace(_magStepVec);
              remDt = 0;
            }
          } else {
            remDt = 0;
          }
        }

        // Multi-point floor support across magazine's resting footprint (catches wooden duckboards, plank gaps & trench edges)
        const dirX = Math.cos(dm.yaw) * 0.108;
        const dirZ = -Math.sin(dm.yaw) * 0.108;
        world.getFloorSurface(dm.pos.x, dm.pos.z, dm.pos.y + 0.09, _debrisFloor);
        world.getFloorSurface(dm.pos.x + dirX, dm.pos.z + dirZ, dm.pos.y + 0.09, _debrisFloorA);
        world.getFloorSurface(dm.pos.x - dirX, dm.pos.z - dirZ, dm.pos.y + 0.09, _debrisFloorB);

        const supportY = Math.max(_debrisFloor.y, (_debrisFloorA.y + _debrisFloorB.y) * 0.5);
        const floorY = supportY + dm.halfThick + 0.004;

        if (!dm.hasBounced && dm.pivot.rotationQuaternion) {
          Quaternion.RotationYawPitchRollToRef(
            dm.angVel.y * clampedDt,
            dm.angVel.x * clampedDt,
            dm.angVel.z * clampedDt,
            _magDeltaRot
          );
          dm.pivot.rotationQuaternion.multiplyInPlace(_magDeltaRot);
        }

        // Compute resting quaternion aligned to floor / duckboard normal
        const mgx = _debrisFloor.normal.x * 0.5 + (_debrisFloorA.normal.x + _debrisFloorB.normal.x) * 0.25;
        const mgy = _debrisFloor.normal.y * 0.5 + (_debrisFloorA.normal.y + _debrisFloorB.normal.y) * 0.25;
        const mgz = _debrisFloor.normal.z * 0.5 + (_debrisFloorA.normal.z + _debrisFloorB.normal.z) * 0.25;
        _magSlopeNormal.set(mgx, mgy, mgz).normalize();
        Quaternion.FromUnitVectorsToRef(_UNIT_UP, _magSlopeNormal, _magSlopeQ);
        Quaternion.FromEulerAnglesToRef(0, dm.yaw, dm.sideSign * (Math.PI * 0.5), _magFlatLocalQ);
        _magSlopeQ.multiplyToRef(_magFlatLocalQ, _magTargetQ);

        if (dm.pos.y <= floorY + 0.002) {
          dm.pos.y = floorY;
          if (!dm.impactSoundPlayed) {
            dm.impactSoundPlayed = true;
            audio.playReloadStage('magDrop');
          }
          dm.hasBounced = true;

          if (dm.vel.y < -0.58) {
            dm.vel.y = -dm.vel.y * (_debrisFloor.surface === 'mud' ? 0.20 : 0.30);
            dm.vel.x *= 0.45;
            dm.vel.z *= 0.45;
            dm.angVel.scaleInPlace(0.45);
            if (dm.pivot.rotationQuaternion) {
              Quaternion.SlerpToRef(
                dm.pivot.rotationQuaternion,
                _magTargetQ,
                1 - Math.exp(-10 * clampedDt),
                dm.pivot.rotationQuaternion
              );
            }
          } else if (_magSlopeNormal.y < 0.80) {
            // Steep trench wall slope: slide smoothly down into trench floor / duckboard
            dm.vel.x += _magSlopeNormal.x * 7.2 * clampedDt;
            dm.vel.z += _magSlopeNormal.z * 7.2 * clampedDt;
            dm.vel.x *= Math.exp(-3.0 * clampedDt);
            dm.vel.z *= Math.exp(-3.0 * clampedDt);
            dm.vel.y = 0;
            if (dm.pivot.rotationQuaternion) {
              Quaternion.SlerpToRef(
                dm.pivot.rotationQuaternion,
                _magTargetQ,
                1 - Math.exp(-12 * clampedDt),
                dm.pivot.rotationQuaternion
              );
            }
          } else {
            dm.vel.x *= Math.exp(-12 * clampedDt);
            dm.vel.z *= Math.exp(-12 * clampedDt);
            dm.vel.y = 0;
            if (dm.pivot.rotationQuaternion) {
              Quaternion.SlerpToRef(
                dm.pivot.rotationQuaternion,
                _magTargetQ,
                1 - Math.exp(-16 * clampedDt),
                dm.pivot.rotationQuaternion
              );
            }
            if (dm.vel.lengthSquared() < 0.012) {
              dm.vel.set(0, 0, 0);
              dm.angVel.set(0, 0, 0);
              dm.settled = true;
              if (!dm.pivot.rotationQuaternion) dm.pivot.rotationQuaternion = new Quaternion();
              dm.pivot.rotationQuaternion.copyFrom(_magTargetQ);
            }
          }
        } else if (dm.hasBounced && dm.pivot.rotationQuaternion) {
          Quaternion.SlerpToRef(
            dm.pivot.rotationQuaternion,
            _magTargetQ,
            1 - Math.exp(-10 * clampedDt),
            dm.pivot.rotationQuaternion
          );
        }

        dm.pivot.position.copyFrom(dm.pos);
        const inTun = world.getTunnelDarkness(dm.pos.x, dm.pos.z, dm.pos.y) > 0.35;
        if (inTun !== dm.inTunnel) {
          dm.inTunnel = inTun;
          world.setOutdoorLightsExcluded(dm.meshes, inTun);
        }
      }

      const isSprinting =
        playerState.speedMs > 4.6 &&
        !playerState.isCrouching &&
        !playerState.isProne &&
        !playerState.isSliding;
      sprintBlend += ((isSprinting ? 1 : 0) - sprintBlend) * (1 - Math.exp(-8.5 * clampedDt));
      crouchBlendVm +=
        ((playerState.isCrouching ? 1 : 0) - crouchBlendVm) * (1 - Math.exp(-10.5 * clampedDt));
      proneBlendVm +=
        ((playerState.isProne ? 1 : 0) - proneBlendVm) * (1 - Math.exp(-9.5 * clampedDt));
      crawlBlendVm +=
        ((playerState.isCrawling ? 1 : 0) - crawlBlendVm) * (1 - Math.exp(-11.0 * clampedDt));
      slideBlendVm +=
        ((playerState.isSliding ? 1 : 0) - slideBlendVm) * (1 - Math.exp(-11.5 * clampedDt));
      const wantAim =
        playerState.isAiming &&
        !playerState.isCrawling &&
        !isSprinting &&
        reloadTimer < 0 &&
        !magCheckActive &&
        !slidePullActive &&
        !slideGrabReleasing &&
        !playerState.isDead;
      // Unconditionally stable 2nd-order shoulder-pocket ADS spring
      const aimTarget = wantAim ? 1 : 0;
      const isAkSelected = selectedWeapon === 'ak' || selectedWeapon === 'sniper';
      const aimSpringK = isAkSelected ? (wantAim ? 175 : 145) : (wantAim ? 235 : 185);
      const aimSpringDamp = isAkSelected ? (wantAim ? 23.5 : 21.5) : (wantAim ? 27.2 : 24.2);
      const aimDenom = 1 + vmSubDt * aimSpringDamp + vmSubDt * vmSubDt * aimSpringK;
      for (let s = 0; s < vmSteps; s++) {
        aimBlendVel = (aimBlendVel + vmSubDt * aimSpringK * (aimTarget - aimBlend)) / aimDenom;
        aimBlend = Math.max(-0.015, Math.min(1.015, aimBlend + aimBlendVel * vmSubDt));
      }
      if (Math.abs(aimTarget - aimBlend) < 0.0008 && Math.abs(aimBlendVel) < 0.004) {
        aimBlend = aimTarget;
        aimBlendVel = 0;
      }
      const aimClamped = Math.max(0, Math.min(1, aimBlend));
      const aimArc = Math.sin(aimClamped * Math.PI);

      // Sub-stepped implicit spring-dampers for physical weapon recoil & reload jolts
      const recZDenom = 1 + vmSubDt * 18.0 + vmSubDt * vmSubDt * 215;
      const recXDenom = 1 + vmSubDt * 13.0 + vmSubDt * vmSubDt * 155;
      const recYDenom = 1 + vmSubDt * 14.5 + vmSubDt * vmSubDt * 175;
      const recPDenom = 1 + vmSubDt * 14.0 + vmSubDt * vmSubDt * 170;
      const recYADenom = 1 + vmSubDt * 12.2 + vmSubDt * vmSubDt * 145;
      const recRDenom = 1 + vmSubDt * 12.0 + vmSubDt * vmSubDt * 150;
      const bumpPosDenom = 1 + vmSubDt * 16.5 + vmSubDt * vmSubDt * 210;
      const bumpRotDenom = 1 + vmSubDt * 15.5 + vmSubDt * vmSubDt * 195;
      for (let s = 0; s < vmSteps; s++) {
        vmRecoilZVel = (vmRecoilZVel - vmSubDt * 215 * vmRecoilZ) / recZDenom;
        vmRecoilZ = Math.max(-0.016, Math.min(0.115, vmRecoilZ + vmRecoilZVel * vmSubDt));
        vmRecoilXVel = (vmRecoilXVel - vmSubDt * 155 * vmRecoilX) / recXDenom;
        vmRecoilX = Math.max(-0.035, Math.min(0.035, vmRecoilX + vmRecoilXVel * vmSubDt));
        vmRecoilYVel = (vmRecoilYVel - vmSubDt * 175 * vmRecoilY) / recYDenom;
        vmRecoilY = Math.max(-0.025, Math.min(0.040, vmRecoilY + vmRecoilYVel * vmSubDt));
        vmRecoilPitchVel = (vmRecoilPitchVel - vmSubDt * 170 * vmRecoilPitch) / recPDenom;
        vmRecoilPitch = Math.max(-0.055, Math.min(0.36, vmRecoilPitch + vmRecoilPitchVel * vmSubDt));
        vmRecoilYawVel = (vmRecoilYawVel - vmSubDt * 145 * vmRecoilYaw) / recYADenom;
        vmRecoilYaw = Math.max(-0.22, Math.min(0.22, vmRecoilYaw + vmRecoilYawVel * vmSubDt));
        vmRecoilRollVel = (vmRecoilRollVel - vmSubDt * 150 * vmRecoilRoll) / recRDenom;
        vmRecoilRoll = Math.max(-0.28, Math.min(0.28, vmRecoilRoll + vmRecoilRollVel * vmSubDt));

        reloadBumpXVel = (reloadBumpXVel - vmSubDt * 210 * reloadBumpX) / bumpPosDenom;
        reloadBumpX = Math.max(-0.04, Math.min(0.04, reloadBumpX + reloadBumpXVel * vmSubDt));
        reloadBumpYVel = (reloadBumpYVel - vmSubDt * 210 * reloadBumpY) / bumpPosDenom;
        reloadBumpY = Math.max(-0.04, Math.min(0.04, reloadBumpY + reloadBumpYVel * vmSubDt));
        reloadBumpZVel = (reloadBumpZVel - vmSubDt * 210 * reloadBumpZ) / bumpPosDenom;
        reloadBumpZ = Math.max(-0.045, Math.min(0.045, reloadBumpZ + reloadBumpZVel * vmSubDt));
        reloadBumpPitchVel = (reloadBumpPitchVel - vmSubDt * 195 * reloadBumpPitch) / bumpRotDenom;
        reloadBumpPitch = Math.max(-0.22, Math.min(0.22, reloadBumpPitch + reloadBumpPitchVel * vmSubDt));
        reloadBumpYawVel = (reloadBumpYawVel - vmSubDt * 195 * reloadBumpYaw) / bumpRotDenom;
        reloadBumpYaw = Math.max(-0.22, Math.min(0.22, reloadBumpYaw + reloadBumpYawVel * vmSubDt));
        reloadBumpRollVel = (reloadBumpRollVel - vmSubDt * 195 * reloadBumpRoll) / bumpRotDenom;
        reloadBumpRoll = Math.max(-0.28, Math.min(0.28, reloadBumpRoll + reloadBumpRollVel * vmSubDt));
      }

      if (vmClimbDelay > 0) {
        vmClimbDelay = Math.max(0, vmClimbDelay - clampedDt);
      } else {
        const climbReturnRate = wantAim ? 6.8 : 5.4;
        const climbDecay = Math.exp(-climbReturnRate * clampedDt);
        vmClimbPitch *= climbDecay;
        vmClimbYaw *= climbDecay;
        if (vmClimbPitch < 0.0002) vmClimbPitch = 0;
        if (Math.abs(vmClimbYaw) < 0.0002) vmClimbYaw = 0;
      }
      recoilHeat *= Math.exp(-3.4 * clampedDt);
      latestPlayerSuppression = playerState.suppression;
      playerGunshotRevealTimer = Math.max(0, playerGunshotRevealTimer - clampedDt);

      // Subtle ongoing wound blood drips while player is bleeding, plus modest resting spot after fatal collapse
      if (!playerState.isDead && playerState.bleedIntensity > 0.05) {
        playerBleedDripTimer -= clampedDt;
        if (playerBleedDripTimer <= 0) {
          playerBleedDripTimer = 0.78 + (1 - playerState.bleedIntensity) * 0.65 + Math.random() * 0.35;
          const dripR = 0.034 + playerState.bleedIntensity * 0.032;
          spawnGroundBloodSmear(
            playerState.x + (Math.random() - 0.5) * 0.26,
            playerState.z + (Math.random() - 0.5) * 0.26,
            dripR
          );
        }
      } else if (playerState.isDead && playerState.deathElapsed >= 0.78 && !playerDeathBloodSpawned) {
        playerDeathBloodSpawned = true;
        spawnGroundBloodSmear(
          playerState.x + (Math.random() - 0.5) * 0.14,
          playerState.z + (Math.random() - 0.5) * 0.14,
          0.19 + Math.random() * 0.04
        );
      }

      const hideLaser = () => {
        laserBeamMesh.isVisible = false;
        laserDotMesh.isVisible = false;
        laserHaloMesh.isVisible = false;
        laserDotLight.intensity = 0;
        laserReflectBeamMesh.isVisible = false;
        laserReflectDotMesh.isVisible = false;
        laserReflectHaloMesh.isVisible = false;
      };

      if (deviceSwapMidClickTimer > 0) {
        deviceSwapMidClickTimer -= clampedDt;
        if (deviceSwapMidClickTimer <= 0) {
          deviceSwapMidClickTimer = -1;
          audio.playFlashlightClick();
          reloadBumpRollVel += selectedWeapon === 'glock' ? -0.26 : 0.36;
          reloadBumpPitchVel -= 0.24;
        }
      }

      // 1. Sync First-Person Animated Weapon + Arms Rig (ak.glb / glock.glb / sniper.glb)
      if (weaponMount && playerWeapon) {
        if (weaponMount.parent !== camera) {
          weaponMount.parent = camera;
        }

        const playerTunnelDark = world.getTunnelDarkness(playerState.x, playerState.z, playerState.y);
        playerWeapon.setTunnelDarkness(
          playerTunnelDark,
          playerState.flashlightOn && tacticalDevice === 'flashlight' && !playerState.isDead && menuStowEase < 0.35,
          world
        );

        const weaponHiddenByMenu = weaponHideBlend > 0.96;
        playerWeapon.setHidden(weaponHiddenByMenu);

        if (playerState.isDead) {
          hideLaser();
          sniperBoltTimer = -1;
          sniperBoltSliceUsesSample = false;
          audio.stopSniperBoltSlice();
          shotgunPumpTimer = -1;
          shotgunPumpBackSoundPlayed = false;
          shotgunPumpHullEjected = false;
          shotgunPumpFwdSoundPlayed = false;
          sniperScopeBlend = 0;
          playerWeapon.setScopeFade?.(0);
          playerWeapon.setBoltCycleProgress?.(null);
          playerWeapon.setShotgunPumpProgress?.(null);
          latestSniperScopeState.active = false;
          latestSniperScopeState.blend = 0;
          latestSniperScopeState.shadowOffsetX = 0;
          latestSniperScopeState.shadowOffsetY = 0;
          latestSniperScopeState.dotOffsetX = 0;
          latestSniperScopeState.dotOffsetY = 0;
          latestSniperScopeState.cantDeg = 0;
          if (reloadTimer >= 0) {
            reloadTimer = -1;
            reloadIsMagCheck = false;
            reloadChamberEjected = false;
            pendingChamberEject = null;
            akReloadUsesSample = false;
            sniperReloadUsesSample = false;
            audio.stopAkReload();
            audio.stopSniperReload();
            audio.stopGlockReload();
            playerWeapon.setReloadPose(null);
          }
          if (magCheckActive) {
            magCheckHeld = false;
            magCheckActive = false;
            magCheckT = 0;
            magCheckAbortReverse = false;
            playerWeapon.setMagCheckPose(null);
          }
          if (slidePullActive || slideGrabReleasing) {
            resetSlidePullState();
            playerWeapon.setSlidePullPose?.(null);
          }
          weaponInspectActive = false;
          weaponInspectBlend = 0;
          if (cameraAdjustTimer >= 0) {
            cameraAdjustTimer = -1;
            cameraAdjustNudgeFired = false;
            cameraAdjustSecondNudgeFired = false;
            playerWeapon.setCameraAdjustProgress(null);
          }
          const dropT = Math.min(1, playerState.deathElapsed / 0.42);
          const dropEase = 1 - Math.pow(1 - dropT, 2);
          weaponMount.position.set(0.06 + dropEase * 0.22, -0.04 - dropEase * 0.86, 0.05 + dropEase * 0.08);
          weaponMount.rotation.set(dropEase * 0.55, dropEase * -0.25, dropEase * 0.75);
        } else {
          if (playerState.isAiming || menuOpenState || reloadTimer >= 0 || magCheckActive || cameraAdjustTimer >= 0) {
            weaponInspectActive = false;
          }
          const wantWeaponInspect =
            weaponInspectActive &&
            !isSprinting;
          weaponInspectBlend +=
            ((wantWeaponInspect ? 1 : 0) - weaponInspectBlend) *
            (1 - Math.exp(-(wantWeaponInspect ? 11.5 : 13.0) * clampedDt));
          if (Math.abs((wantWeaponInspect ? 1 : 0) - weaponInspectBlend) < 0.002) {
            weaponInspectBlend = wantWeaponInspect ? 1 : 0;
          }

          const targetReloadLock =
            reloadTimer >= 0 ||
            magCheckActive ||
            slidePullActive ||
            slideGrabReleasing ||
            weaponInspectBlend > 0.02
              ? 1
              : 0;
          reloadPoseLock += (targetReloadLock - reloadPoseLock) * (1 - Math.exp(-16 * clampedDt));
          if (Math.abs(targetReloadLock - reloadPoseLock) < 0.002) reloadPoseLock = targetReloadLock;
          const nonReloadWeight = Math.max(0, 1 - reloadPoseLock);

          const isSniper = playerWeapon.weaponId === 'sniper';
          const isShotgun = playerWeapon.weaponId === 'shotgun';
          const isAk = playerWeapon.weaponId === 'ak' || isSniper || isShotgun;

          playerWeapon.updateAnim(
            clampedDt,
            aimClamped,
            playerState.flashlightOn && !playerState.isDead && !weaponInspectActive && !slidePullActive && !slideGrabReleasing,
            playerState.leanValue * nonReloadWeight,
            playerState.exertion,
            proneBlendVm,
            crawlBlendVm,
            playerState.stridePhase,
            playerState.y,
            playerState.crawlDirFwd,
            playerState.crawlDirStrafe
          );
          if (playerWeapon.weaponId === 'glock' && playerWeapon.consumeGlockSlideSlam?.()) {
            const slamAds = 1 - aimClamped * 0.65;
            vmRecoilZVel -= 0.085 * slamAds;
            vmRecoilPitchVel -= 0.24 * slamAds;
          }

          // Soft tanh-saturated sub-stepped implicit 2nd-order arm/wrist inertia springs
          const safeYawRate = Math.max(-16, Math.min(16, Number.isFinite(playerState.yawRate) ? playerState.yawRate : 0));
          const safePitchRate = Math.max(-16, Math.min(16, Number.isFinite(playerState.pitchRate) ? playerState.pitchRate : 0));
          const safeFreeAimYaw = Math.max(-0.32, Math.min(0.32, Number.isFinite(playerState.freeAimYaw) ? playerState.freeAimYaw : 0));
          const safeFreeAimPitch = Math.max(-0.24, Math.min(0.24, Number.isFinite(playerState.freeAimPitch) ? playerState.freeAimPitch : 0));

          const swayK = isAk ? 132 : 184;
          const swayDamp = isAk ? 18.2 : 21.8;
          const swayDenom = 1 + vmSubDt * swayDamp + vmSubDt * vmSubDt * swayK;
          const swayAdsScale = 1 - aimClamped * 0.74;
          const swayAdsPosScale = 1 - aimClamped * 0.80;
          const targetSwayYaw =
            Math.tanh(-safeYawRate * 0.22) * (isAk ? 0.072 : 0.056) * swayAdsScale;
          const targetSwayPitch =
            Math.tanh(-safePitchRate * 0.22) * (isAk ? 0.058 : 0.046) * swayAdsScale;
          const targetSwayX =
            Math.tanh(-safeYawRate * 0.22) * (isAk ? 0.024 : 0.018) * swayAdsPosScale;
          const targetSwayY =
            Math.tanh(safePitchRate * 0.22) * (isAk ? 0.018 : 0.014) * swayAdsPosScale;
          const targetSwayRoll =
            Math.tanh(-safeYawRate * 0.24) * (isAk ? 0.088 : 0.068) * (1 - aimClamped * 0.76);

          const strafeK = isAk ? 115 : 145;
          const strafeDamp = isAk ? 17.2 : 19.6;
          const strafeDenom = 1 + vmSubDt * strafeDamp + vmSubDt * vmSubDt * strafeK;
          const targetStrafeBank =
            Math.tanh(-playerState.strafeSpeed * 0.24) *
            (isAk ? 0.062 : 0.048) *
            (1 - aimClamped * 0.76) *
            nonReloadWeight;
          const targetStrafeShift =
            Math.tanh(-playerState.strafeSpeed * 0.24) *
            (isAk ? 0.017 : 0.013) *
            (1 - aimClamped * 0.78) *
            nonReloadWeight;

          const momK = isAk ? 92 : 118;
          const momDamp = isAk ? 15.2 : 17.6;
          const momDenom = 1 + vmSubDt * momDamp + vmSubDt * vmSubDt * momK;
          const targetMomZ =
            Math.tanh(-playerState.accelFwd * 0.05) * 0.016 * (1 - aimClamped * 0.74) * nonReloadWeight;
          const targetMomPitch =
            Math.tanh(-playerState.accelFwd * 0.055) * 0.036 * (1 - aimClamped * 0.76) * nonReloadWeight;
          const targetMomRoll =
            Math.tanh(-playerState.accelStrafe * 0.05) *
            (isAk ? 0.048 : 0.036) *
            (1 - aimClamped * 0.78) *
            nonReloadWeight;

          const targetAirLift = playerState.isAirborne ? 1 : 0;
          airborneLift += (targetAirLift - airborneLift) * (1 - Math.exp(-7.5 * clampedDt));
          const airScale = (1 - aimClamped * 0.68) * nonReloadWeight;
          const targetAirY = Math.tanh(-playerState.velY * 0.14) * 0.024 * airScale;
          const targetAirPitch = Math.tanh(playerState.velY * 0.12) * 0.054 * airScale;
          const airK = isAk ? 110 : 140;
          const airDamp = isAk ? 15.6 : 18.4;
          const airDenom = 1 + vmSubDt * airDamp + vmSubDt * vmSubDt * airK;
          const safeLandingImpulse = Math.max(-4, Math.min(4, Number.isFinite(playerState.landingImpulse) ? playerState.landingImpulse : 0));

          const freeYawRate = Math.max(-16, Math.min(16, (safeFreeAimYaw - prevFreeAimYaw) / Math.max(0.001, clampedDt)));
          prevFreeAimYaw = safeFreeAimYaw;
          const targetFreeRoll =
            Math.tanh(-freeYawRate * 0.24) *
            (isAk ? 0.074 : 0.058) *
            (1 - aimClamped * 0.85) *
            nonReloadWeight;
          const freeRollDenom = 1 + vmSubDt * 22.5 + vmSubDt * vmSubDt * 190;

          for (let s = 0; s < vmSteps; s++) {
            swayYawVel = (swayYawVel + vmSubDt * swayK * (targetSwayYaw - swayYaw)) / swayDenom;
            swayYaw = Math.max(-0.095, Math.min(0.095, swayYaw + swayYawVel * vmSubDt));
            swayPitchVel = (swayPitchVel + vmSubDt * swayK * (targetSwayPitch - swayPitch)) / swayDenom;
            swayPitch = Math.max(-0.080, Math.min(0.080, swayPitch + swayPitchVel * vmSubDt));
            swayXVel = (swayXVel + vmSubDt * swayK * (targetSwayX - swayX)) / swayDenom;
            swayX = Math.max(-0.032, Math.min(0.032, swayX + swayXVel * vmSubDt));
            swayYVel = (swayYVel + vmSubDt * swayK * (targetSwayY - swayY)) / swayDenom;
            swayY = Math.max(-0.026, Math.min(0.026, swayY + swayYVel * vmSubDt));
            swayRollVel = (swayRollVel + vmSubDt * swayK * (targetSwayRoll - swayRoll)) / swayDenom;
            swayRoll = Math.max(-0.115, Math.min(0.115, swayRoll + swayRollVel * vmSubDt));

            strafeBankVel = (strafeBankVel + vmSubDt * strafeK * (targetStrafeBank - strafeBank)) / strafeDenom;
            strafeBank = Math.max(-0.080, Math.min(0.080, strafeBank + strafeBankVel * vmSubDt));
            strafeShiftXVel = (strafeShiftXVel + vmSubDt * strafeK * (targetStrafeShift - strafeShiftX)) / strafeDenom;
            strafeShiftX = Math.max(-0.024, Math.min(0.024, strafeShiftX + strafeShiftXVel * vmSubDt));

            vmMomZVel = (vmMomZVel + vmSubDt * momK * (targetMomZ - vmMomZ)) / momDenom;
            vmMomZ = Math.max(-0.028, Math.min(0.028, vmMomZ + vmMomZVel * vmSubDt));
            vmMomPitchVel = (vmMomPitchVel + vmSubDt * momK * (targetMomPitch - vmMomPitch)) / momDenom;
            vmMomPitch = Math.max(-0.065, Math.min(0.065, vmMomPitch + vmMomPitchVel * vmSubDt));
            vmMomRollVel = (vmMomRollVel + vmSubDt * momK * (targetMomRoll - vmMomRoll)) / momDenom;
            vmMomRoll = Math.max(-0.085, Math.min(0.085, vmMomRoll + vmMomRollVel * vmSubDt));

            vmAirYVel =
              (vmAirYVel +
                vmSubDt * (airK * (targetAirY - vmAirY) - safeLandingImpulse * 0.26 * airScale)) /
              airDenom;
            vmAirY = Math.max(-0.042, Math.min(0.042, vmAirY + vmAirYVel * vmSubDt));
            vmAirPitchVel =
              (vmAirPitchVel +
                vmSubDt * (airK * (targetAirPitch - vmAirPitch) + safeLandingImpulse * 0.42 * airScale)) /
              airDenom;
            vmAirPitch = Math.max(-0.095, Math.min(0.095, vmAirPitch + vmAirPitchVel * vmSubDt));

            freeYawRollVel = (freeYawRollVel + vmSubDt * 190 * (targetFreeRoll - freeYawRoll)) / freeRollDenom;
            freeYawRoll = Math.max(-0.095, Math.min(0.095, freeYawRoll + freeYawRollVel * vmSubDt));
          }

          // Alive natural idle hand breathing (exertion-modulated + multi-harmonic figure-8 drift)
          const targetWalkBlend = !playerState.isAirborne
            ? Math.min(1, Math.max(0, (playerState.speedMs - 0.10) / 1.85))
            : 0;
          walkBobBlend += (targetWalkBlend - walkBobBlend) * (1 - Math.exp(-8.5 * clampedDt));

          const exertionAmp = 1 + playerState.exertion * 0.72;
          const breathSpeed = 1 + playerState.exertion * 0.42;
          const aimIdleDamp = (1 - aimClamped * 0.80) * (1 + playerState.exertion * 0.22);
          const bT = elapsedSec * breathSpeed;
          const idlePosX =
            (Math.sin(elapsedSec * 1.13) * 0.0042 +
              Math.sin(elapsedSec * 0.51 + 1.2) * 0.0024 +
              Math.cos(elapsedSec * 0.29 + 2.4) * 0.0014) *
            aimIdleDamp;
          const idlePosY =
            (Math.sin(bT * 2.18 + 0.4) * 0.0036 * exertionAmp +
              Math.cos(elapsedSec * 0.83) * 0.0024 +
              Math.sin(elapsedSec * 0.37 + 0.9) * 0.0012) *
            aimIdleDamp;
          const idlePitch =
            (Math.cos(bT * 1.62) * 0.0125 * exertionAmp +
              Math.sin(elapsedSec * 0.67) * 0.0072 +
              Math.cos(elapsedSec * 0.31 + 1.7) * 0.004) *
            aimIdleDamp;
          const idleYaw =
            (Math.sin(elapsedSec * 1.04 + 0.8) * 0.0135 +
              Math.cos(elapsedSec * 0.49) * 0.0075 +
              Math.sin(elapsedSec * 0.27 + 2.1) * 0.004) *
            aimIdleDamp;
          const idleRoll =
            (Math.sin(elapsedSec * 1.34 + 1.9) * 0.019 +
              Math.cos(elapsedSec * 0.63 + 0.5) * 0.009) *
            aimIdleDamp;

          // Rounded anatomical heel-strike & push-off gait bob (no harsh robotic triangle edges)
          const strideS = Math.sin(playerState.stridePhase);
          const strideC = Math.cos(playerState.stridePhase);
          const strideS2 = Math.sin(playerState.stridePhase * 2 - 0.32);
          const heelDrop = Math.pow(Math.abs(strideS), 1.45);
          const stepAsym = 1 + 0.06 * strideS;
          const strideAmp =
            Math.min(1.35, 0.28 + playerState.speedMs / 4.0) *
            (1 - aimClamped * 0.74) *
            walkBobBlend *
            stepAsym;

          const walkPosX = strideC * 0.0185 * strideAmp;
          const walkPosY = -heelDrop * 0.019 * strideAmp;
          const walkPosZ = strideS2 * 0.006 * strideAmp;
          const walkPitch = (strideS2 * 0.016 + heelDrop * 0.011) * strideAmp;
          const walkYaw = strideC * 0.024 * strideAmp;
          const walkRoll = strideC * 0.032 * strideAmp;

          const bobX =
            idlePosX * (1 - walkBobBlend * 0.45) + walkPosX + swayX + strafeShiftX * nonReloadWeight;
          const bobY =
            idlePosY * (1 - walkBobBlend * 0.45) +
            walkPosY +
            swayY +
            vmAirY +
            airborneLift * (1 - aimClamped * 0.65) * 0.012;
          const bobZ = walkPosZ + vmMomZ;
          const handPitch =
            idlePitch * (1 - walkBobBlend * 0.35) +
            walkPitch +
            vmAirPitch +
            vmMomPitch +
            airborneLift * (1 - aimClamped * 0.65) * -0.028;
          const handYaw = idleYaw * (1 - walkBobBlend * 0.35) + walkYaw * (1 - reloadPoseLock * 0.65);
          const handRoll =
            idleRoll * (1 - walkBobBlend * 0.35) + walkRoll * (1 - reloadPoseLock * 0.72) + vmMomRoll;
          let reloadCantPosX = 0;
          let reloadCantPosY = 0;
          let reloadCantPosZ = 0;
          let reloadCantPitch = 0;
          let reloadCantYaw = 0;
          let reloadCantRoll = 0;

          // Phase A (holding R): pull current mag into view; on release, hand off seamlessly into real reload put-back (setReloadPose)
          if (magCheckActive && reloadTimer < 0) {
            const isAkOnly = playerWeapon.weaponId === 'ak';
            const isSniperOnly = playerWeapon.weaponId === 'sniper';
            const isGlockOnly = playerWeapon.weaponId === 'glock';
            const playMagCheckStage = (stage: 'magCatch' | 'magOut') => {
              if (isGlockOnly) {
                audio.playGlockReloadStage(stage);
              } else if (isAkOnly) {
                audio.playAkReloadStage(stage);
              } else {
                audio.playSniperReloadStage(stage);
              }
            };

            if (magCheckHeld && !menuOpenState && !magCheckAbortReverse) {
              if (magCheckT < 1) {
                magCheckT = Math.min(1, magCheckT + clampedDt / 0.74);
              }
            } else {
              if (!magCheckAbortReverse && !magCheckOutFired && magCheckT < 0.30) {
                magCheckAbortReverse = true;
              }
              if (magCheckAbortReverse) {
                magCheckT = Math.max(0, magCheckT - clampedDt / 0.28);
              } else if (magCheckT < 1) {
                magCheckT = Math.min(1, magCheckT + clampedDt / 0.26);
              }
            }

            const showBullets = magAmmoByWeapon[selectedWeapon] > 0;
            playerWeapon.setMagCheckPose(magCheckT, showBullets, elapsedSec);

            if (!magCheckAbortReverse) {
              const catchThreshold = isSniperOnly ? 0.14 : isGlockOnly ? 0.18 : 0.18;
              const outThreshold = isSniperOnly ? 0.26 : isGlockOnly ? 0.36 : 0.44;
              if (magCheckT >= catchThreshold && !magCheckCatchFired) {
                magCheckCatchFired = true;
                playMagCheckStage('magCatch');
                reloadBumpRollVel += isAk ? -0.32 : 0.34;
                reloadBumpPitchVel += 0.20;
              }
              if (magCheckT >= outThreshold && !magCheckOutFired) {
                magCheckOutFired = true;
                playMagCheckStage('magOut');
                reloadBumpYVel -= isAkOnly ? 0.17 : 0.14;
                reloadBumpPitchVel -= isAkOnly ? 0.30 : 0.26;
                if (isAkOnly) reloadBumpRollVel += 0.18;
              }
            }

            const smooth01Mc = (a: number, b: number, x: number) => {
              const u = Math.max(0, Math.min(1, (x - a) / Math.max(1e-4, b - a)));
              return u * u * (3 - 2 * u);
            };
            if (isAkOnly) {
              const sideCant = smooth01Mc(0.08, 0.50, magCheckT);
              reloadCantPosX = -0.028 * sideCant;
              reloadCantPosY = 0.034 * sideCant;
              reloadCantPosZ = 0.012 * sideCant;
              reloadCantPitch = -0.13 * sideCant;
              reloadCantYaw = 0.18 * sideCant;
              reloadCantRoll = -0.56 * sideCant;
            } else if (isSniperOnly) {
              const sideCant = smooth01Mc(0.08, 0.46, magCheckT);
              reloadCantPosX = -0.024 * sideCant;
              reloadCantPosY = 0.030 * sideCant;
              reloadCantPosZ = 0.010 * sideCant;
              reloadCantPitch = -0.12 * sideCant;
              reloadCantYaw = 0.16 * sideCant;
              reloadCantRoll = -0.50 * sideCant;
            } else {
              const initialCant =
                smooth01Mc(0.06, 0.26, magCheckT) * (1 - smooth01Mc(0.45, 0.72, magCheckT));
              const inspectAside = smooth01Mc(0.45, 0.76, magCheckT);
              reloadCantPosX = 0.032 * inspectAside;
              reloadCantPosY = 0.024 * inspectAside;
              reloadCantPosZ = 0.015 * inspectAside;
              reloadCantPitch = -0.10 * initialCant - 0.14 * inspectAside;
              reloadCantYaw = 0.14 * inspectAside;
              reloadCantRoll = -0.28 * initialCant + 0.18 * inspectAside;
            }

            if (magCheckAbortReverse && magCheckT <= 0) {
              magCheckActive = false;
              magCheckT = 0;
              magCheckAbortReverse = false;
              playerWeapon.setMagCheckPose(null);
              playerWeapon.playAnim('idle', true, 1.0);
            } else if (!magCheckHeld && !magCheckAbortReverse && magCheckT >= 1) {
              const inspectRT = isAkOnly ? 0.367 : isSniperOnly ? 0.415 : 0.430;
              magCheckActive = false;
              magCheckT = 0;
              magCheckAbortReverse = false;
              reloadIsMagCheck = true;
              akReloadUsesSample = false;
              sniperReloadUsesSample = false;
              reloadDuration = isAkOnly ? 3.92 : isSniperOnly ? 4.46 : 3.60;
              reloadTimer = inspectRT * reloadDuration;
              reloadCatchFired = true;
              reloadMagOutFired = true;
              reloadMagDropped = true;
              reloadFumble1Fired = true;
              reloadFumble2Fired = true;
              reloadFumble3Fired = true;
              reloadMagHookFired = false;
              reloadMagInFired = false;
              reloadMagTapFired = false;
              reloadBoltPullFired = false;
              reloadChamberEjected = false;
              reloadBoltFired = false;
              reloadRefilled = true;
              pendingChamberEject = null;
            }
          }

          if (reloadTimer >= 0) {
            const isAkOnly = playerWeapon.weaponId === 'ak';
            const isSniperOnly = playerWeapon.weaponId === 'sniper';
            const isGlockOnly = playerWeapon.weaponId === 'glock';
            const isShotgunOnly = playerWeapon.weaponId === 'shotgun';
            const suppressSampleStageSynth =
              (isAkOnly && akReloadUsesSample) || (isSniperOnly && sniperReloadUsesSample);
            const playWeaponReloadStage = (
              stage:
                | 'magCatch'
                | 'magOut'
                | 'magFumble'
                | 'magIn'
                | 'magTap'
                | 'boltPull'
                | 'boltRack'
            ) => {
              if (suppressSampleStageSynth) return;
              if (isGlockOnly) {
                audio.playGlockReloadStage(stage);
              } else if (isAkOnly) {
                audio.playAkReloadStage(stage);
              } else if (isSniperOnly) {
                audio.playSniperReloadStage(stage);
              } else {
                audio.playReloadStage(stage);
              }
            };
            if (isAkOnly && akReloadUsesSample) {
              const audioElapsed = audio.getAkReloadElapsedSec();
              reloadTimer =
                audioElapsed !== null
                  ? Math.max(reloadTimer, audioElapsed)
                  : reloadTimer + clampedDt;
            } else if (isSniperOnly && sniperReloadUsesSample) {
              const audioElapsed = audio.getSniperReloadElapsedSec();
              reloadTimer =
                audioElapsed !== null
                  ? Math.max(reloadTimer, audioElapsed)
                  : reloadTimer + clampedDt;
            } else {
              reloadTimer += clampedDt;
            }
            const rT = Math.min(1, reloadTimer / reloadDuration);
            let activeHostiles = 0;
            for (let k = 0; k < npcSoldiers.length; k++) {
              if (npcSoldiers[k].status === 'active') activeHostiles++;
            }
            const combatStress = reloadIsMagCheck
              ? 0
              : Math.min(
                  1,
                  0.38 +
                    playerState.suppression * 0.55 +
                    recoilHeat * 0.3 +
                    (activeHostiles > 0 ? 0.18 : 0)
                );

            const smooth01 = (a: number, b: number, x: number) => {
              const u = Math.max(0, Math.min(1, (x - a) / Math.max(1e-4, b - a)));
              return u * u * (3 - 2 * u);
            };

            if (isShotgunOnly) {
              const shellPhaseEnd = shotgunShellPhaseEnd;
              const firstStepStart = shotgunReloadSchedule.length > 0 ? shotgunReloadSchedule[0].startSec : 0.20;
              const cantW =
                smooth01(0.0, 0.20, reloadTimer) *
                (1 - smooth01(shellPhaseEnd, shellPhaseEnd + 0.20, reloadTimer));
              let shellWeight = 0;
              let portReach = 0;
              let chestReach = 0;
              let shellFlip01 = 0;
              let missX = 0;
              let missY = 0;
              let missZ = 0;
              let showHandShell = false;
              let pumpPull = 0;

              if (reloadTimer < shellPhaseEnd + 0.14) {
                shellWeight =
                  smooth01(0.02, 0.18, reloadTimer) *
                  (1 - smooth01(shellPhaseEnd, shellPhaseEnd + 0.14, reloadTimer));
                if (reloadTimer < firstStepStart) {
                  chestReach = smooth01(0.03, firstStepStart - 0.01, reloadTimer);
                  showHandShell = false;
                } else if (reloadTimer < shellPhaseEnd) {
                  let activeIdx = shotgunReloadSchedule.length - 1;
                  for (let si = 0; si < shotgunReloadSchedule.length; si++) {
                    if (reloadTimer <= shotgunReloadSchedule[si].endSec) {
                      activeIdx = si;
                      break;
                    }
                  }
                  const step = shotgunReloadSchedule[activeIdx];
                  if (step) {
                    const isLastStep = activeIdx === shotgunReloadSchedule.length - 1;
                    const stepDur = Math.max(1e-4, step.endSec - step.startSec);
                    const u = Math.max(0, Math.min(1, (reloadTimer - step.startSec) / stepDur));
                    if (u >= 0.05 && !step.pickSoundPlayed) {
                      step.pickSoundPlayed = true;
                      audio.playShotgunPumpStage('shellPick');
                    }
                    if (!step.hasFumble) {
                      shellFlip01 = 0;
                      if (u < 0.08) {
                        chestReach = 1;
                        portReach = 0;
                      } else if (u < 0.32) {
                        chestReach = 1 - smooth01(0.08, 0.32, u);
                        portReach = 0.10 * smooth01(0.20, 0.32, u);
                      } else if (u < 0.50) {
                        chestReach = 0;
                        portReach = 0.10 + 0.44 * smooth01(0.32, 0.50, u);
                      } else if (u < 0.70) {
                        chestReach = 0;
                        portReach = 0.54 + 0.46 * smooth01(0.50, 0.70, u);
                      } else {
                        portReach = 1 - smooth01(0.70, 0.96, u);
                        chestReach = isLastStep ? 0 : smooth01(0.74, 0.98, u);
                      }
                      showHandShell = u >= 0.05 && u < 0.70;
                      if (u >= 0.68 && shotgunReloadShellsAdded <= activeIdx) {
                        shotgunReloadShellsAdded = activeIdx + 1;
                        if (getTotalAmmo('shotgun') < getWeaponMaxMag('shotgun')) {
                          magAmmoByWeapon.shotgun += 1;
                        }
                        audio.playShotgunPumpStage('shellIn');
                        reloadBumpYVel += 0.24;
                        reloadBumpPitchVel += 0.48;
                        reloadBumpRollVel += 0.32;
                      }
                    } else {
                      if (u < 0.08) {
                        chestReach = 1;
                        portReach = 0;
                        shellFlip01 = 1;
                      } else if (u < 0.26) {
                        chestReach = 1 - smooth01(0.08, 0.26, u);
                        portReach = 0.10 * smooth01(0.16, 0.26, u);
                        shellFlip01 = 1;
                      } else if (u < 0.40) {
                        chestReach = 0;
                        portReach = 0.10 + 0.32 * smooth01(0.26, 0.40, u);
                        const missW = smooth01(0.26, 0.39, u);
                        missX = -1.65 * step.fumbleSideSign * missW;
                        missY = -1.35 * missW;
                        missZ = -1.65 * missW;
                        shellFlip01 = 1;
                      } else if (u < 0.60) {
                        chestReach = 0;
                        portReach = 0.42 - 0.30 * smooth01(0.40, 0.52, u);
                        const clearMiss = 1 - smooth01(0.40, 0.52, u);
                        missX = -1.65 * step.fumbleSideSign * clearMiss;
                        missY = -1.35 * clearMiss;
                        missZ = -1.65 * clearMiss;
                        shellFlip01 = 1 - smooth01(0.44, 0.60, u);
                      } else if (u < 0.71) {
                        chestReach = 0;
                        portReach = 0.12 + 0.42 * smooth01(0.60, 0.71, u);
                        shellFlip01 = 0;
                      } else if (u < 0.83) {
                        chestReach = 0;
                        portReach = 0.54 + 0.46 * smooth01(0.71, 0.83, u);
                        shellFlip01 = 0;
                      } else {
                        portReach = 1 - smooth01(0.83, 0.98, u);
                        chestReach = isLastStep ? 0 : smooth01(0.84, 0.99, u);
                        shellFlip01 = 0;
                      }
                      if (u >= 0.38 && !step.fumbleSoundPlayed) {
                        step.fumbleSoundPlayed = true;
                        audio.playShotgunPumpStage('shellFumble');
                        reloadBumpPitchVel += 0.52;
                        reloadBumpRollVel -= 0.68 * step.fumbleSideSign;
                        reloadBumpXVel -= 0.15 * step.fumbleSideSign;
                      }
                      showHandShell = u >= 0.05 && u < 0.83;
                      if (u >= 0.81 && shotgunReloadShellsAdded <= activeIdx) {
                        shotgunReloadShellsAdded = activeIdx + 1;
                        if (getTotalAmmo('shotgun') < getWeaponMaxMag('shotgun')) {
                          magAmmoByWeapon.shotgun += 1;
                        }
                        audio.playShotgunPumpStage('shellIn');
                        reloadBumpYVel += 0.24;
                        reloadBumpPitchVel += 0.48;
                        reloadBumpRollVel += 0.32;
                      }
                    }
                  }
                }
              }

              if (shotgunReloadNeedsPump && reloadTimer >= shellPhaseEnd + 0.10) {
                const pumpT = reloadTimer - (shellPhaseEnd + 0.10);
                if (pumpT >= 0.10 && pumpT < 0.24) {
                  pumpPull = smooth01(0.10, 0.24, pumpT);
                } else if (pumpT >= 0.24 && pumpT < 0.32) {
                  pumpPull = 1;
                } else if (pumpT >= 0.32 && pumpT < 0.46) {
                  pumpPull = 1 - smooth01(0.32, 0.46, pumpT);
                }
                if (pumpT >= 0.11 && !shotgunReloadPumpBackPlayed) {
                  shotgunReloadPumpBackPlayed = true;
                  audio.playShotgunPumpStage('pumpBack');
                  reloadBumpZVel -= 0.16;
                  reloadBumpRollVel += 0.16;
                }
                if (pumpT >= 0.23 && !reloadChamberEjected) {
                  reloadChamberEjected = true;
                  if (shotgunSpentHullInChamber) {
                    shotgunSpentHullInChamber = false;
                    pendingChamberEject = { kind: 'spent', weaponId: 'shotgun' };
                  } else if (chamberByWeapon.shotgun) {
                    chamberByWeapon.shotgun = false;
                    pendingChamberEject = { kind: 'live', weaponId: 'shotgun' };
                  }
                }
                if (pumpT >= 0.33 && !shotgunReloadPumpFwdPlayed) {
                  shotgunReloadPumpFwdPlayed = true;
                  if (!chamberByWeapon.shotgun && magAmmoByWeapon.shotgun > 0) {
                    magAmmoByWeapon.shotgun -= 1;
                    chamberByWeapon.shotgun = true;
                  }
                  audio.playShotgunPumpStage('pumpForward');
                  reloadBumpZVel += 0.24;
                  reloadBumpPitchVel -= 0.52;
                }
              }

              playerWeapon.setReloadPose(rT, combatStress, false, false, false, {
                shellWeight,
                portReach,
                chestReach,
                shellFlip01,
                missX,
                missY,
                missZ,
                showHandShell,
                pumpPull,
              });

              reloadCantPosX = 0.115 * cantW;
              reloadCantPosY = 0.025 * cantW;
              reloadCantPosZ = 0.025 * cantW - 0.012 * pumpPull;
              reloadCantPitch = -0.56 * cantW + 0.035 * pumpPull;
              reloadCantYaw = -0.72 * cantW;
              reloadCantRoll = -0.76 * cantW + 0.12 * pumpPull;
            } else {
              const catchThreshold = isAkOnly ? 0.068 : isGlockOnly ? 0.075 : 0.018;
              const magOutThreshold = isAkOnly ? 0.128 : isGlockOnly ? 0.12 : 0.058;
              const magDropThreshold = isAkOnly ? 0.135 : isGlockOnly ? 0.17 : 0.112;
              const magShowThreshold = isAkOnly ? 0.281 : isGlockOnly ? 0.28 : 0.365;
              const fumble1Threshold = reloadIsMagCheck || !isGlockOnly ? 9.99 : 0.56;
              const fumble2Threshold = reloadIsMagCheck || !isGlockOnly ? 9.99 : 0.63;
              const fumble3Threshold = reloadIsMagCheck || !isGlockOnly ? 9.99 : 0.70;
              const magHookThreshold = isAkOnly ? 0.479 : 9.99;
              const magInThreshold = isAkOnly ? 0.505 : isGlockOnly ? (reloadIsMagCheck ? 0.73 : 0.77) : 0.464;
              const refillThreshold = isAkOnly ? 0.567 : isGlockOnly ? 0.80 : 0.596;
              const magTapThreshold = isAkOnly ? 0.567 : isGlockOnly ? 0.82 : 0.596;
              const boltPullThreshold = isAkOnly ? 0.842 : isGlockOnly ? 0.910 : 0.829;
              const chamberEjectThreshold = isAkOnly ? 0.868 : isGlockOnly ? 0.922 : 0.842;
              const boltThreshold = isAkOnly ? 0.895 : isGlockOnly ? 0.950 : 0.902;

              // Empty mag leaves the gun at magDropThreshold and stays hidden during pouch reach until magShowThreshold
              const magHidden = !reloadIsMagCheck && rT >= magDropThreshold && rT < magShowThreshold;
              // On mag-check put-back preserve actual magazine round visibility; on reload empty mag has 0 rounds and fresh mag has full brass
              const showBullets = reloadIsMagCheck
                ? magAmmoByWeapon[selectedWeapon] > 0
                : rT >= magShowThreshold;

              playerWeapon.setReloadPose(rT, combatStress, magHidden, showBullets, reloadIsMagCheck);

              if (rT >= catchThreshold && !reloadCatchFired) {
                reloadCatchFired = true;
                playWeaponReloadStage('magCatch');
                reloadBumpRollVel += isAk ? -0.35 : 0.38;
                reloadBumpPitchVel += 0.24;
              }
              if (rT >= magOutThreshold && !reloadMagOutFired) {
                reloadMagOutFired = true;
                playWeaponReloadStage('magOut');
                reloadBumpYVel -= isAkOnly ? 0.19 : 0.16;
                reloadBumpPitchVel -= isAkOnly ? 0.36 : 0.32;
                if (isAkOnly) reloadBumpRollVel += 0.20;
              }
              if (rT >= magDropThreshold && !reloadMagDropped) {
                reloadMagDropped = true;
                if (!reloadIsMagCheck) {
                  magAmmoByWeapon[selectedWeapon] = 0;
                }
                weaponMount.computeWorldMatrix(true);
                let mat = droppedMagMats.get(playerWeapon.weaponId) ?? null;
                const spawned = playerWeapon.spawnDroppedEmptyMag(vfxSeq++, mat);
                if (spawned) {
                  if (!mat && spawned.sourceMat) {
                    const srcMat = spawned.sourceMat;
                    const cloned = srcMat.clone(`persistentDroppedMagMat_${playerWeapon.weaponId}`);
                    if (cloned.albedoTexture && cloned.albedoTexture !== srcMat.albedoTexture) {
                      cloned.albedoTexture.dispose();
                    }
                    cloned.albedoTexture = srcMat.albedoTexture;
                    if (cloned.bumpTexture && cloned.bumpTexture !== srcMat.bumpTexture) {
                      cloned.bumpTexture.dispose();
                    }
                    cloned.bumpTexture = srcMat.bumpTexture;
                    if (cloned.metallicTexture && cloned.metallicTexture !== srcMat.metallicTexture) {
                      cloned.metallicTexture.dispose();
                    }
                    cloned.metallicTexture = srcMat.metallicTexture;
                    if (cloned.ambientTexture && cloned.ambientTexture !== srcMat.ambientTexture) {
                      cloned.ambientTexture.dispose();
                    }
                    cloned.ambientTexture = srcMat.ambientTexture;
                    cloned.metallic = Math.min(cloned.metallic ?? 0.45, 0.55);
                    cloned.roughness = Math.min(cloned.roughness ?? 0.55, 0.46);
                    cloned.directIntensity = 1.3;
                    droppedMagMats.set(playerWeapon.weaponId, cloned);
                    spawned.meshes.forEach((m) => {
                      m.material = cloned;
                    });
                  }
                  const toMag = spawned.startPos.subtract(camera.position);
                  const toMagLen = toMag.length();
                  if (toMagLen > 0.04) {
                    const dirToMag = toMag.scale(1 / toMagLen);
                    if (world.raycastSurface(camera.position, dirToMag, toMagLen + 0.04, _debrisHit)) {
                      const safeD = Math.max(0.05, _debrisHit.dist - 0.045);
                      spawned.startPos.copyFrom(camera.position).addInPlace(dirToMag.scale(safeD));
                      spawned.pivot.position.copyFrom(spawned.startPos);
                    }
                  }

                  const wm = weaponMount.getWorldMatrix();
                  const wRight = Vector3.TransformNormal(Vector3.Right(), wm).normalize();
                  const wFwd = Vector3.TransformNormal(Vector3.Forward(), wm).normalize();
                  const tossSpeed = isAk ? 0.52 : 0.36;
                  const fwdFlick = isAk ? 0.65 : 0.22;
                  const dropVel = wRight
                    .scale((isAk ? -tossSpeed : -tossSpeed * 0.65) + (Math.random() - 0.5) * 0.22)
                    .add(wFwd.scale(fwdFlick + (Math.random() - 0.5) * 0.18))
                    .add(new Vector3(0, isAk ? -0.95 : -1.25, 0));

                  if (droppedMagazines.length >= 36) {
                    const oldest = droppedMagazines.shift();
                    if (oldest) {
                      if (oldest.inTunnel) world.setOutdoorLightsExcluded(oldest.meshes, false);
                      oldest.meshes.forEach((m) => m.dispose());
                      oldest.pivot.dispose();
                    }
                  }
                  const inTun =
                    world.getTunnelDarkness(
                      spawned.startPos.x,
                      spawned.startPos.z,
                      spawned.startPos.y
                    ) > 0.35;
                  if (inTun) {
                    world.setOutdoorLightsExcluded(spawned.meshes, true);
                  }
                  droppedMagazines.push({
                    pivot: spawned.pivot,
                    meshes: spawned.meshes,
                    pos: spawned.startPos,
                    vel: dropVel,
                    angVel: new Vector3(
                      (isAk ? 7.5 : 10.5) + Math.random() * 4.5,
                      (Math.random() - 0.5) * 7.0,
                      (isAk ? -8.5 : 9.0) + (Math.random() - 0.5) * 4.0
                    ),
                    halfThick: spawned.halfThick,
                    yaw: playerState.yaw + (Math.random() - 0.5) * 1.4,
                    sideSign: Math.random() < 0.5 ? 1 : -1,
                    hasBounced: false,
                    impactSoundPlayed: false,
                    settled: false,
                    inTunnel: inTun,
                  });
                }
              }

              if (rT >= fumble1Threshold && !reloadFumble1Fired) {
                reloadFumble1Fired = true;
                playWeaponReloadStage('magFumble');
                reloadBumpXVel += isAk ? 0.14 : -0.18;
                reloadBumpYVel += 0.18;
                reloadBumpPitchVel += isAk ? 0.55 : 0.72;
                reloadBumpRollVel += isAk ? 0.65 : -0.85;
              }
              if (rT >= fumble2Threshold && !reloadFumble2Fired) {
                reloadFumble2Fired = true;
                playWeaponReloadStage('magFumble');
                reloadBumpXVel += isAk ? -0.15 : 0.20;
                reloadBumpYVel += 0.16;
                reloadBumpPitchVel += isAk ? 0.48 : 0.68;
                reloadBumpRollVel += isAk ? -0.60 : 0.88;
              }
              if (rT >= fumble3Threshold && !reloadFumble3Fired) {
                reloadFumble3Fired = true;
                playWeaponReloadStage('magFumble');
                reloadBumpXVel -= 0.12;
                reloadBumpYVel += 0.14;
                reloadBumpPitchVel += 0.52;
                reloadBumpRollVel -= 0.62;
              }
              if (rT >= magHookThreshold && !reloadMagHookFired) {
                reloadMagHookFired = true;
                reloadBumpYVel += 0.14;
                reloadBumpPitchVel += 0.42;
                reloadBumpRollVel += 0.34;
              }
              if (rT >= magInThreshold && !reloadMagInFired) {
                reloadMagInFired = true;
                playWeaponReloadStage('magIn');
                reloadBumpYVel += isAk ? 0.26 : 0.22;
                reloadBumpPitchVel += isAk ? 0.76 : 0.75;
                reloadBumpRollVel += isAk ? 0.56 : -0.45;
              }
              if (rT >= refillThreshold && !reloadRefilled) {
                reloadRefilled = true;
                magAmmoByWeapon[selectedWeapon] = getWeaponMaxMag(selectedWeapon);
              }
              if (rT >= magTapThreshold && !reloadMagTapFired) {
                reloadMagTapFired = true;
                playWeaponReloadStage('magTap');
                reloadBumpYVel += isAkOnly ? 0.30 : isSniperOnly ? 0.34 : 0.28;
                reloadBumpPitchVel += isAkOnly ? 0.86 : isSniperOnly ? 0.88 : 0.78;
                if (isAkOnly) reloadBumpRollVel += 0.55;
                else if (isSniperOnly) reloadBumpRollVel += 0.32;
              }
              if (rT >= boltPullThreshold && !reloadBoltPullFired) {
                reloadBoltPullFired = true;
                playWeaponReloadStage('boltPull');
                reloadBumpZVel -= isAkOnly ? 0.24 : isSniperOnly ? 0.20 : 0.22;
                reloadBumpRollVel -= isSniperOnly ? 0.36 : 0.82;
                reloadBumpYawVel += isSniperOnly ? 0.22 : 0.35;
              }
              if (rT >= chamberEjectThreshold && !reloadChamberEjected) {
                reloadChamberEjected = true;
                if (chamberByWeapon[selectedWeapon]) {
                  chamberByWeapon[selectedWeapon] = false;
                  pendingChamberEject = { kind: 'live', weaponId: playerWeapon.weaponId };
                } else if (isSniperOnly && sniperSpentCaseInChamber) {
                  sniperSpentCaseInChamber = false;
                  pendingChamberEject = { kind: 'spent', weaponId: 'sniper' };
                }
              }
              if (rT >= boltThreshold && !reloadBoltFired) {
                reloadBoltFired = true;
                if (!chamberByWeapon[selectedWeapon] && magAmmoByWeapon[selectedWeapon] > 0) {
                  magAmmoByWeapon[selectedWeapon] -= 1;
                  chamberByWeapon[selectedWeapon] = true;
                }
                playWeaponReloadStage('boltRack');
                reloadBumpZVel += isAkOnly ? 0.32 : isSniperOnly ? 0.18 : isAk ? 0.30 : 0.22;
                reloadBumpPitchVel -= isAkOnly ? 0.88 : isSniperOnly ? 0.58 : isAk ? 0.85 : 0.72;
                reloadBumpRollVel += isAkOnly ? 0.96 : isSniperOnly ? 0.38 : isAk ? 0.95 : -0.45;
              }

              // Procedural sideways canting & stress micro-tremor on weaponMount:
              // - AK turns sharply sideways (magwell facing bodycam) during mag swap, then levels & rolls to expose right-side charging handle
              // - Sniper cants sideways while presenting & locking .308 mag before cycling bolt
              // - Glock cants inward sideways so you clearly see the magwell hole while fumbling under stress
              if (isAkOnly) {
                const sideCant = smooth01(0.03, 0.15, rT) * (1 - smooth01(0.575, 0.725, rT));
                const boltReadyLift = smooth01(0.72, 0.835, rT) * (1 - smooth01(0.91, 1.0, rT));
                reloadCantPosX = -0.028 * sideCant + 0.012 * boltReadyLift;
                reloadCantPosY = 0.034 * sideCant + 0.014 * boltReadyLift;
                reloadCantPosZ = 0.012 * sideCant + 0.008 * boltReadyLift;
                reloadCantPitch = -0.13 * sideCant - 0.04 * boltReadyLift;
                reloadCantYaw = 0.18 * sideCant - 0.08 * boltReadyLift;
                reloadCantRoll = -0.56 * sideCant - 0.14 * boltReadyLift;
              } else if (isSniperOnly) {
                // Phase 1 (0.02..0.69): cant rifle sideways so mag drop, .308 mag insert (0.464) & palm slap (0.596) read clearly, then level BEFORE forend grip lands (0.700)
                // Phase 2 (0.705..0.97): lift & cant slightly inward to present the right-side bolt handle cleanly during unlock/pull/push/lock
                const sideCant = smooth01(0.02, 0.12, rT) * (1 - smooth01(0.60, 0.69, rT));
                const boltPresent = smooth01(0.705, 0.745, rT) * (1 - smooth01(0.915, 0.985, rT));
                const boltCyclePull = smooth01(0.782, 0.832, rT) * (1 - smooth01(0.858, 0.885, rT));
                reloadCantPosX = -0.024 * sideCant - 0.012 * boltPresent;
                reloadCantPosY = 0.030 * sideCant + 0.020 * boltPresent;
                reloadCantPosZ = 0.010 * sideCant + 0.008 * boltPresent - 0.014 * boltCyclePull;
                reloadCantPitch = -0.12 * sideCant - 0.045 * boltPresent + 0.035 * boltCyclePull;
                reloadCantYaw = 0.16 * sideCant - 0.075 * boltPresent;
                reloadCantRoll = -0.50 * sideCant + 0.18 * boltPresent;
              } else {
                // Phase 1 (0.30 -> 0.51): gently clear pistol right/up slightly while looking at loaded 9mm mag
                // Phase 2 (0.50 -> 0.84): cant pistol sideways exposing magwell hole while inserting
                // Phase 3 (0.85 -> 0.97): tilt pistol cleanly so left hand wraps over & racks the slide
                const inspectAside = smooth01(0.28, 0.38, rT) * (1 - smooth01(0.47, 0.55, rT));
                const sideCant = smooth01(0.47, 0.56, rT) * (1 - smooth01(0.84, 0.92, rT));
                const initialCant = smooth01(0.05, 0.16, rT) * (1 - smooth01(0.26, 0.36, rT));
                const slideRackLift = smooth01(0.845, 0.895, rT) * (1 - smooth01(0.955, 1.0, rT));
                reloadCantPosX = 0.032 * inspectAside - 0.030 * sideCant + 0.012 * slideRackLift;
                reloadCantPosY = 0.024 * inspectAside + 0.044 * sideCant + 0.016 * slideRackLift;
                reloadCantPosZ = 0.015 * inspectAside + 0.034 * sideCant + 0.008 * slideRackLift;
                reloadCantPitch = -0.10 * initialCant - 0.14 * inspectAside - 0.28 * sideCant - 0.08 * slideRackLift;
                reloadCantYaw = 0.14 * inspectAside + 0.22 * sideCant - 0.10 * slideRackLift;
                reloadCantRoll = -0.28 * initialCant + 0.18 * inspectAside - 0.66 * sideCant + 0.14 * slideRackLift;
                if (!reloadIsMagCheck && rT >= 0.52 && rT <= 0.75) {
                  const fEnv = Math.sin(((rT - 0.52) / 0.23) * Math.PI) * combatStress;
                  reloadCantPosX += Math.sin(elapsedSec * 52) * 0.0026 * fEnv;
                  reloadCantPosY += Math.cos(elapsedSec * 46) * 0.0022 * fEnv;
                  reloadCantPitch += Math.sin(elapsedSec * 48) * 0.016 * fEnv;
                  reloadCantRoll += Math.cos(elapsedSec * 41) * 0.026 * fEnv;
                }
              }
            }

            if (reloadTimer >= reloadDuration) {
              reloadTimer = -1;
              reloadIsMagCheck = false;
              akReloadUsesSample = false;
              sniperReloadUsesSample = false;
              playerWeapon.setReloadPose(null);
              playerWeapon.playAnim('idle', true, 1.0);
            }
          }

          if (
            (slidePullActive || slideGrabReleasing) &&
            playerWeapon.weaponId === 'glock' &&
            reloadTimer < 0 &&
            !magCheckActive
          ) {
            if (slidePullActive) {
              slideGrabBlend = Math.min(1, slideGrabBlend + clampedDt / 0.16);
              const pullAlpha = 1 - Math.exp(-32 * clampedDt);
              slidePullCurrent += (slidePullTarget - slidePullCurrent) * pullAlpha;
            } else {
              // Released: return slide forward cleanly under recoil spring tension
              slidePullCurrent = Math.max(0, slidePullCurrent - clampedDt * (2.6 + 1.6 * (1 - slidePullCurrent)));
              if (slidePullCurrent <= 0.015) {
                slidePullCurrent = 0;
                slideGrabBlend = Math.max(0, slideGrabBlend - clampedDt / 0.16);
              }
            }

            if (slidePullCurrent >= 0.14 && !slidePullOpenedSound) {
              slidePullOpenedSound = true;
              audio.playGlockReloadStage('boltPull');
              reloadBumpZVel -= 0.08;
              reloadBumpRollVel -= 0.12;
            }
            if (slidePullCurrent >= 0.54) {
              slidePullHadOpened = true;
              if (!chamberByWeapon.glock && magAmmoByWeapon.glock > 0) {
                slidePullCanFeedOnClose = true;
              }
            }
            if (slidePullCurrent >= 0.80 && !slidePullEjectedThisPull) {
              slidePullEjectedThisPull = true;
              if (chamberByWeapon.glock) {
                chamberByWeapon.glock = false;
                pendingChamberEject = { kind: 'live', weaponId: 'glock' };
                reloadBumpRollVel -= 0.24;
                reloadBumpZVel -= 0.08;
              }
              if (magAmmoByWeapon.glock > 0) {
                slidePullCanFeedOnClose = true;
              }
            }
            if (slidePullCurrent <= 0.05 && slidePullOpenedSound) {
              slidePullOpenedSound = false;
              if (slidePullHadOpened) {
                slidePullHadOpened = false;
                if (slidePullCanFeedOnClose && !chamberByWeapon.glock && magAmmoByWeapon.glock > 0) {
                  magAmmoByWeapon.glock -= 1;
                  chamberByWeapon.glock = true;
                  slidePullCanFeedOnClose = false;
                }
                audio.playGlockReloadStage('boltRack');
                reloadBumpZVel += 0.18;
                reloadBumpPitchVel -= 0.42;
                reloadBumpRollVel -= 0.24;
              } else {
                audio.playGlockReloadStage('magCatch');
              }
            }

            let bulletMode: 'hidden' | 'chamber' | 'feed' = 'hidden';
            let feedFrac = 0;
            if (chamberByWeapon.glock) {
              bulletMode = 'chamber';
            } else if (magAmmoByWeapon.glock > 0 && (slidePullHadOpened || slidePullCurrent >= 0.30)) {
              bulletMode = 'feed';
              feedFrac = slidePullHadOpened
                ? Math.max(0, Math.min(1, (0.76 - slidePullCurrent) / 0.72))
                : 0;
            }

            playerWeapon.setSlidePullPose?.(slideGrabBlend, slidePullCurrent, {
              mode: bulletMode,
              feedFrac,
              hasMagAmmo: magAmmoByWeapon.glock > 0,
            });
            if (slidePullActive && playerWeapon.getGlockSlideScreenRect) {
              const liveRect = playerWeapon.getGlockSlideScreenRect(camera, lensDistortion);
              if (liveRect) {
                slidePullDirX = liveRect.pullDirX;
                slidePullDirY = liveRect.pullDirY;
              }
            }

            if (!slidePullActive && slidePullCurrent <= 0.002 && slideGrabBlend <= 0.002) {
              resetSlidePullState();
              playerWeapon.setSlidePullPose?.(null);
              playerWeapon.playAnim('idle', true, 1.0);
            }
          }

          const presentRaw = Math.max(
            weaponInspectBlend,
            playerWeapon.weaponId === 'glock' ? slideGrabBlend : 0
          );
          let glockPhotoPresentEase = 0;
          if (presentRaw > 0.001 && reloadTimer < 0 && !magCheckActive) {
            const pEase = presentRaw * presentRaw * (3 - 2 * presentRaw);
            if (playerWeapon.weaponId === 'glock') {
              glockPhotoPresentEase = pEase;
              const pullNudge = slidePullActive || slideGrabReleasing ? slidePullCurrent : 0;
              reloadCantPosX += 0.0837 * pEase;
              reloadCantPosY += (-0.0035 + 0.006 * pullNudge) * pEase;
              reloadCantPosZ += (-0.0334 - 0.004 * pullNudge) * pEase;
              reloadCantPitch += (-1.3604 + 0.03 * pullNudge) * pEase;
              reloadCantYaw += -0.7346 * pEase;
              reloadCantRoll += (1.7367 + 0.03 * pullNudge) * pEase;
            } else {
              reloadCantPosX += -0.028 * pEase;
              reloadCantPosY += 0.092 * pEase;
              reloadCantPosZ += -0.024 * pEase;
              reloadCantPitch += -0.12 * pEase;
              reloadCantYaw += -0.44 * pEase;
              reloadCantRoll += 0.46 * pEase;
            }
          }

          if (isSniper && sniperBoltTimer >= 0 && reloadTimer < 0 && !magCheckActive) {
            const boltDur = 1.09;
            const bT = Math.max(0, Math.min(1, sniperBoltTimer / boltDur));
            const s01 = (a: number, b: number, x: number) => {
              const u = Math.max(0, Math.min(1, (x - a) / Math.max(1e-4, b - a)));
              return u * u * (3 - 2 * u);
            };
            const boltCant = s01(0.08, 0.24, bT) * (1 - s01(0.84, 1.0, bT)) * (1 - aimClamped * 0.55);
            const boltPullTilt = s01(0.36, 0.57, bT) * (1 - s01(0.66, 0.77, bT)) * (1 - aimClamped * 0.45);
            reloadCantPosX += -0.01 * boltCant;
            reloadCantPosY += 0.015 * boltCant;
            reloadCantPosZ += 0.006 * boltCant - 0.012 * boltPullTilt;
            reloadCantPitch += -0.036 * boltCant + 0.032 * boltPullTilt;
            reloadCantYaw += -0.062 * boltCant;
            reloadCantRoll += 0.165 * boltCant;
          }

          let camAdjWeaponX = 0;
          let camAdjWeaponY = 0;
          let camAdjWeaponZ = 0;
          let camAdjWeaponPitch = 0;
          let camAdjWeaponYaw = 0;
          let camAdjWeaponRoll = 0;
          if (cameraAdjustTimer >= 0) {
            cameraAdjustTimer += clampedDt;
            const camAdjP = Math.min(1, cameraAdjustTimer / CAMERA_ADJUST_DURATION);
            if (camAdjP >= 0.24 && !cameraAdjustNudgeFired) {
              cameraAdjustNudgeFired = true;
              callbacks?.onCameraHandAdjust?.();
            }
            if (camAdjP >= 0.50 && !cameraAdjustSecondNudgeFired) {
              cameraAdjustSecondNudgeFired = true;
              callbacks?.onCameraHandAdjust?.();
            }
            const camAdjDip = Math.sin(camAdjP * Math.PI);
            const camAdjDipSmooth = camAdjDip * camAdjDip;
            camAdjWeaponX = (isAk ? 0.052 : 0.036) * camAdjDipSmooth;
            camAdjWeaponY = -0.088 * camAdjDipSmooth;
            camAdjWeaponZ = -0.024 * camAdjDipSmooth;
            camAdjWeaponPitch = 0.19 * camAdjDipSmooth;
            camAdjWeaponYaw = 0.11 * camAdjDipSmooth;
            camAdjWeaponRoll = (isAk ? 0.30 : 0.20) * camAdjDipSmooth;
            playerWeapon.setCameraAdjustProgress(camAdjP);
            if (cameraAdjustTimer >= CAMERA_ADJUST_DURATION) {
              cameraAdjustTimer = -1;
              cameraAdjustNudgeFired = false;
              cameraAdjustSecondNudgeFired = false;
              playerWeapon.setCameraAdjustProgress(null);
            }
          } else {
            playerWeapon.setCameraAdjustProgress(null);
          }

          const reloadSprintDamp = 1 - reloadPoseLock * 0.85;
          const freeWeight = (1 - sprintBlend) * nonReloadWeight;
          const freePivotX =
            Math.sin(safeFreeAimYaw) * (isAk ? 0.13 : 0.105) * (1 - aimClamped) * freeWeight;
          const freePivotY =
            -Math.sin(safeFreeAimPitch) * (isAk ? 0.10 : 0.085) * (1 - aimClamped) * freeWeight;

          const fightLevel = Math.min(1, recoilHeat * 0.85 + vmClimbPitch * 9.0);
          const fightScale = fightLevel * 0.55 * (1 - aimClamped * 0.85);
          const fightPitch =
            (Math.sin(elapsedSec * 29.0) * 0.0055 + Math.cos(elapsedSec * 43.0) * 0.0032) * fightScale;
          const fightYaw =
            (Math.sin(elapsedSec * 23.0 + 1.1) * 0.0075 + Math.cos(elapsedSec * 37.0) * 0.0035) * fightScale;
          const fightRoll =
            (Math.sin(elapsedSec * 19.0 + 0.4) * 0.016 + Math.cos(elapsedSec * 31.0) * 0.008) * fightScale;

          // Proportional tactical weapon cant synchronized with camera + shoulder peek
          const lean = playerState.leanValue * nonReloadWeight;
          const absLean = Math.abs(lean);
          const cantRoll = -lean * ((0.56 + 0.24 * proneBlendVm) - 0.14 * aimClamped);
          const hipCantX = -lean * (0.056 + 0.018 * proneBlendVm);
          const hipCantY = absLean * (0.026 * (1 - 0.55 * proneBlendVm)) + absLean * (0.036 * proneBlendVm);
          const hipCantZ = -absLean * (0.020 + 0.012 * proneBlendVm);
          const hipCantYaw = lean * (0.068 + 0.022 * proneBlendVm);
          const hipCantPitch = absLean * 0.022;

          const sightH = isSniper ? 0.1713 : isShotgun ? 0.141 : isAk ? 0.1625 : 0.1561;
          const adsX = sightH * Math.sin(cantRoll);
          const adsY = -sightH * Math.cos(cantRoll);
          const adsZ = isSniper ? 0.052 : isShotgun ? 0.135 : isAk ? 0.20 : 0.16;

          const swapMotion = playerWeapon.getSwapMotion() * nonReloadWeight;
          const swapPosX = isAk ? -0.022 * swapMotion : 0.012 * swapMotion;
          const swapPosY = isAk ? -0.018 * swapMotion : -0.012 * swapMotion;
          const swapPosZ = isAk ? -0.015 * swapMotion : 0.010 * swapMotion;
          const swapPitch = isAk ? -0.14 * swapMotion : -0.09 * swapMotion;
          const swapYaw = isAk ? 0.16 * swapMotion : -0.10 * swapMotion;
          const swapRoll = isAk ? -0.34 * swapMotion : 0.18 * swapMotion;

          const menuStowY = -0.36 * menuStowEase;
          const menuStowZ = -0.09 * menuStowEase;
          const menuStowPitch = 0.62 * menuStowEase;

          // Curved shoulder-elbow arc during ADS raise/lower (zero at both hip=0 and ADS=1)
          const arcScale = aimArc * nonReloadWeight;
          const aimArcX = (isAk ? -0.015 : -0.009) * arcScale;
          const aimArcY = (isAk ? 0.016 : 0.020) * arcScale;
          const aimArcZ = (isAk ? -0.014 : -0.010) * arcScale;
          const aimArcPitch = (isAk ? -0.044 : -0.028) * arcScale;
          const aimArcYaw = (isAk ? -0.032 : -0.022) * arcScale;
          const aimArcRoll = (isAk ? 0.095 : 0.068) * arcScale;

          // Dynamic rhythmic cross-body two-handed arm swing while sprinting
          const sprintSwing = sprintBlend * reloadSprintDamp * (1 - aimClamped);
          const sprintSwingX = strideC * (isAk ? 0.026 : 0.020) * sprintSwing;
          const sprintSwingY = -heelDrop * (isAk ? 0.022 : 0.018) * sprintSwing;
          const sprintSwingZ = strideS2 * (isAk ? 0.012 : 0.009) * sprintSwing;
          const sprintSwingPitch = (strideS2 * 0.034 + heelDrop * 0.020) * sprintSwing;
          const sprintSwingYaw = strideC * (isAk ? 0.056 : 0.044) * sprintSwing;
          const sprintSwingRoll = strideC * (isAk ? 0.072 : 0.054) * sprintSwing;

          // Elbow-supported ground crawl cradle (weapon tilted diagonally across chest/forearms, clear of arms & mud)
          const crawlW = crawlBlendVm * nonReloadWeight * (1 - aimClamped);
          const crawlS = Math.sin(playerState.stridePhase);
          const crawlC = Math.cos(playerState.stridePhase);
          const crawlDouble = Math.sin(playerState.stridePhase * 2 - 0.42);
          const backCradleBias = Math.max(0, -playerState.crawlDirFwd);
          const crawlPosX = (0.052 + crawlC * 0.022 + playerState.crawlDirStrafe * 0.022) * crawlW;
          const crawlPosY = (0.042 + crawlDouble * 0.011) * crawlW;
          const crawlPosZ = (-0.034 + crawlS * 0.014 - 0.012 * backCradleBias) * crawlW;
          const crawlPitch = (-0.052 + crawlDouble * 0.032) * crawlW;
          const crawlYaw = (-0.82 + crawlS * 0.075 + playerState.crawlDirStrafe * 0.09) * crawlW;
          const crawlRoll = (1.24 + crawlC * 0.095 + playerState.crawlDirStrafe * 0.11) * crawlW;

          if (isAk) {
            const hipX =
              0.045 + bobX + freePivotX - sprintBlend * reloadSprintDamp * 0.03 + sprintSwingX + hipCantX + crawlPosX;
            const hipY =
              -0.205 +
              bobY +
              freePivotY -
              sprintBlend * reloadSprintDamp * 0.045 +
              sprintSwingY -
              crouchBlendVm * 0.012 +
              proneBlendVm * 0.048 +
              hipCantY +
              crawlPosY;
            const hipZ =
              (isShotgun ? 0.162 : 0.205) - sprintBlend * reloadSprintDamp * 0.03 + sprintSwingZ + bobZ + proneBlendVm * 0.022 + hipCantZ + crawlPosZ;

            weaponMount.position.set(
              hipX + (adsX - hipX) * aimBlend + aimArcX + vmRecoilX * (1 - aimClamped * 0.78) + reloadCantPosX + reloadBumpX + swapPosX + camAdjWeaponX,
              hipY + (adsY - hipY) * aimBlend + aimArcY + vmRecoilZ * (0.14 - aimClamped * 0.06) + vmRecoilY * (1 - aimClamped * 0.72) + reloadCantPosY + reloadBumpY + swapPosY + camAdjWeaponY + menuStowY,
              hipZ + (adsZ - hipZ) * aimBlend + aimArcZ - vmRecoilZ + reloadCantPosZ + reloadBumpZ + swapPosZ + camAdjWeaponZ + menuStowZ
            );

            const hipRx =
              sprintBlend * reloadSprintDamp * 0.20 +
              sprintSwingPitch +
              slideBlendVm * reloadSprintDamp * 0.14 +
              hipCantPitch +
              crawlPitch;
            const hipRy = -sprintBlend * reloadSprintDamp * 0.38 + sprintSwingYaw + hipCantYaw + crawlYaw;
            const hipRz = sprintBlend * reloadSprintDamp * 0.18 + sprintSwingRoll + crawlRoll;

            weaponMount.rotation.set(
              hipRx * (1 - aimClamped) + aimArcPitch + handPitch + swayPitch * nonReloadWeight + safeFreeAimPitch * freeWeight - (vmRecoilPitch + vmClimbPitch + fightPitch) + reloadCantPitch + reloadBumpPitch + swapPitch + camAdjWeaponPitch + menuStowPitch,
              hipRy * (1 - aimClamped) + aimArcYaw + handYaw + swayYaw * nonReloadWeight + safeFreeAimYaw * freeWeight + vmRecoilYaw * (1 - aimClamped * 0.45) + vmClimbYaw * (1 - aimClamped * 0.65) + fightYaw + reloadCantYaw + reloadBumpYaw + swapYaw + camAdjWeaponYaw,
              hipRz * (1 - aimClamped) + aimArcRoll + cantRoll + handRoll + swayRoll * nonReloadWeight + strafeBank * nonReloadWeight + freeYawRoll * (1 - aimClamped) * nonReloadWeight + vmRecoilRoll * (1 - aimClamped * 0.78) + fightRoll + reloadCantRoll + reloadBumpRoll + swapRoll + camAdjWeaponRoll
            );
          } else {
            const glockIdleWeight = 1 - glockPhotoPresentEase;
            const hipX =
              0.046 + (bobX + freePivotX - sprintBlend * reloadSprintDamp * 0.025 + sprintSwingX + hipCantX * 0.85 + crawlPosX * 0.55) * glockIdleWeight;
            const hipY =
              -0.170 +
              (bobY +
                freePivotY -
                sprintBlend * reloadSprintDamp * 0.045 +
                sprintSwingY -
                crouchBlendVm * 0.010 +
                proneBlendVm * 0.038 +
                hipCantY * 0.9 +
                crawlPosY * 0.85) *
                glockIdleWeight;
            const hipZ =
              0.178 + (-sprintBlend * reloadSprintDamp * 0.03 + sprintSwingZ + bobZ + proneBlendVm * 0.016 + hipCantZ + crawlPosZ * 0.65) * glockIdleWeight;

            weaponMount.position.set(
              hipX + (adsX - hipX) * aimBlend + aimArcX + vmRecoilX * (1 - aimClamped * 0.78) + reloadCantPosX + reloadBumpX + swapPosX + camAdjWeaponX,
              hipY + (adsY - hipY) * aimBlend + aimArcY + vmRecoilZ * (0.16 - aimClamped * 0.06) + vmRecoilY * (1 - aimClamped * 0.72) + reloadCantPosY + reloadBumpY + swapPosY + camAdjWeaponY + menuStowY,
              hipZ + (adsZ - hipZ) * aimBlend + aimArcZ - vmRecoilZ + reloadCantPosZ + reloadBumpZ + swapPosZ + camAdjWeaponZ + menuStowZ
            );

            const hipRx =
              (sprintBlend * reloadSprintDamp * 0.24 +
                sprintSwingPitch +
                slideBlendVm * reloadSprintDamp * 0.14 +
                hipCantPitch +
                crawlPitch * 0.75) *
              glockIdleWeight;
            const hipRy = (-sprintBlend * reloadSprintDamp * 0.28 + sprintSwingYaw + hipCantYaw + crawlYaw * 0.72) * glockIdleWeight;
            const hipRz = (sprintBlend * reloadSprintDamp * 0.14 + sprintSwingRoll + crawlRoll * 0.82) * glockIdleWeight;

            weaponMount.rotation.set(
              hipRx * (1 - aimClamped) + aimArcPitch + handPitch + swayPitch * nonReloadWeight + safeFreeAimPitch * freeWeight - (vmRecoilPitch + vmClimbPitch + fightPitch) + reloadCantPitch + reloadBumpPitch + swapPitch + camAdjWeaponPitch + menuStowPitch,
              hipRy * (1 - aimClamped) + aimArcYaw + handYaw + swayYaw * nonReloadWeight + safeFreeAimYaw * freeWeight + vmRecoilYaw * (1 - aimClamped * 0.45) + vmClimbYaw * (1 - aimClamped * 0.65) + fightYaw + reloadCantYaw + reloadBumpYaw + swapYaw + camAdjWeaponYaw,
              hipRz * (1 - aimClamped) + aimArcRoll + cantRoll + handRoll + swayRoll * nonReloadWeight + strafeBank * nonReloadWeight + freeYawRoll * (1 - aimClamped) * nonReloadWeight + vmRecoilRoll * (1 - aimClamped * 0.78) + fightRoll + reloadCantRoll + reloadBumpRoll + swapRoll + camAdjWeaponRoll
            );
          }

          // World-space weapon floor brace when prone so looking down or crawling onto mounds never clips weapon/hands into ground
          if (proneBlendVm > 0.05) {
            camera.computeWorldMatrix();
            const camMat = camera.getWorldMatrix();
            Vector3.TransformCoordinatesToRef(weaponMount.position, camMat, _pFlashPos);
            const floorAtWeapon = Math.min(
              playerState.y + 0.22,
              getNpcFloorY(world, _pFlashPos.x, _pFlashPos.z, playerState.y, 0.12)
            );
            const minWeaponWorldY = Math.max(playerState.y, floorAtWeapon) + (0.21 + 0.035 * crawlBlendVm);
            if (_pFlashPos.y < minWeaponWorldY) {
              const liftY = (minWeaponWorldY - _pFlashPos.y) * Math.min(1, proneBlendVm);
              // World +Y axis expressed in camera local coordinates equals column 1 of camMat^T -> m[1], m[5], m[9]
              const m = camMat.m;
              weaponMount.position.x += m[1] * liftY;
              weaponMount.position.y += m[5] * liftY;
              weaponMount.position.z += m[9] * liftY;
            }
          }

          let targetLaserGlare = 0;
          let targetLaserGlareU = laserGlareU;
          let targetLaserGlareV = laserGlareV;

          weaponMount.computeWorldMatrix(true);
          if (pendingChamberEject) {
            const ejectReq = pendingChamberEject;
            pendingChamberEject = null;
            const wm = weaponMount.getWorldMatrix();
            if (ejectReq.weaponId === 'sniper') _fireEjectLocal.set(0.019, 0.128, 0.165);
            else if (ejectReq.weaponId === 'shotgun') _fireEjectLocal.set(0.019, 0.102, 0.165);
            else if (ejectReq.weaponId === 'ak') _fireEjectLocal.set(0.017, 0.122, 0.189);
            else _fireEjectLocal.set(0.014, 0.141, 0.196);
            Vector3.TransformCoordinatesToRef(_fireEjectLocal, wm, _fireEjectWorld);
            Vector3.TransformNormalToRef(Vector3.Right(), wm, _fireWRight).normalize();
            Vector3.TransformNormalToRef(Vector3.Up(), wm, _fireWUp).normalize();
            Vector3.TransformNormalToRef(Vector3.Forward(), wm, _fireWFwd).normalize();
            spawnPhysicalCasing(
              _fireEjectWorld,
              _fireWRight,
              _fireWUp,
              _fireWFwd,
              ejectReq.weaponId === 'ak' || ejectReq.weaponId === 'sniper',
              camera.position,
              ejectReq.kind === 'live' ? ejectReq.weaponId : undefined,
              ejectReq.weaponId
            );
          }
          if (
            menuStowEase < 0.25 &&
            playerState.flashlightOn &&
            (callbacks?.onPlayerFlashlightPose || tacticalDevice === 'laser')
          ) {
            const flashReady =
              tacticalDevice === 'laser'
                ? playerWeapon.getLaserWorld(_pFlashPos, _pFlashDir)
                : playerWeapon.getFlashlightWorld(_pFlashPos, _pFlashDir);
            if (!flashReady) {
              playerWeapon.getMuzzleWorld(_pFlashPos, _pFlashDir);
            }
            _pFlashPos.subtractToRef(camera.position, _pToFlash);
            const distToFlash = _pToFlash.length();
            if (distToFlash > 0.06) {
              _pToFlash.scaleInPlace(1 / distToFlash);
              const wallHitDist = world.raycast(camera.position, _pToFlash, distToFlash);
              if (wallHitDist !== null && wallHitDist < distToFlash - 0.05) {
                const safeDist = Math.max(0.05, wallHitDist - 0.05);
                _pFlashPos.set(
                  camera.position.x + _pToFlash.x * safeDist,
                  camera.position.y + _pToFlash.y * safeDist,
                  camera.position.z + _pToFlash.z * safeDist
                );
              }
            }
            callbacks?.onPlayerFlashlightPose?.(_pFlashPos, _pFlashDir);

            // Multi-km bullet-centered tactical red laser: dot-only on matte surfaces, specular reflection off puddles/metal/helmets
            const suppressLaserInSwapOrReload =
              (!isAk && (reloadTimer >= 0 || magCheckActive || slidePullActive || slideGrabReleasing)) ||
              weaponInspectBlend > 0.05 ||
              swapMotion > 0.65;
            if (tacticalDevice === 'laser' && !suppressLaserInSwapOrReload) {
              playerWeapon.getMuzzleWorld(_laserAimOrigin, _laserAimDir);
              Vector3.TransformNormalToRef(_UNIT_UP, weaponMount.getWorldMatrix(), _laserWUp);
              _laserWUp.normalize();
              const zeroUp = playerState.isAiming ? (isAk ? 0.0022 : 0.0007) : 0;
              _laserAimDir.addInPlace(_laserWUp.scale(zeroUp)).normalize();

              _laserAimOrigin.subtractToRef(camera.position, _pToFlash);
              const toAimLen = _pToFlash.length();
              if (toAimLen > 0.05) {
                _pToFlash.scaleInPlace(1 / toAimLen);
                const aimBlockDist = world.raycast(camera.position, _pToFlash, toAimLen);
                if (aimBlockDist !== null && aimBlockDist < toAimLen - 0.02) {
                  const safeDist = Math.max(0.05, aimBlockDist - 0.02);
                  _laserAimOrigin.set(
                    camera.position.x + _pToFlash.x * safeDist,
                    camera.position.y + _pToFlash.y * safeDist,
                    camera.position.z + _pToFlash.z * safeDist
                  );
                }
              }

              const maxLaserRange = 20000;
              let bestDist = maxLaserRange;
              let didHitSurface = false;
              const hitState: { kind: 'none' | 'world' | 'npc' | 'helmet' } = { kind: 'none' };

              if (world.raycastSurface(_laserAimOrigin, _laserAimDir, maxLaserRange, _debrisHit)) {
                bestDist = _debrisHit.dist;
                _laserHitNormal.copyFrom(_debrisHit.normal);
                didHitSurface = true;
                hitState.kind = 'world';
              }

              const testNpcLaserSpheres = (
                rayOrig: Vector3,
                rayDir: Vector3,
                curBest: number,
                outNormal: Vector3,
                onHit: (dist: number, isHelmetSphere: boolean) => void
              ) => {
                let runningBest = curBest;
                for (let k = 0; k < npcSoldiers.length; k++) {
                  const npc = npcSoldiers[k];
                  const boundY = npc.status === 'dead' ? npc.y + 0.25 : npc.y + 0.92;
                  const boundR = npc.status === 'dead' ? 1.05 : 1.15;
                  _laserNpcCenter.set(npc.x, boundY, npc.z);
                  const testSphere = (center: Vector3, radius: number, isHelmetSphere: boolean) => {
                    const tHit = rayIntersectSegmentSphere(rayOrig, rayDir, center, radius, runningBest);
                    if (tHit !== null && tHit < runningBest) {
                      runningBest = tHit;
                      _laserTmpNormal.set(
                        rayOrig.x + rayDir.x * tHit - center.x,
                        rayOrig.y + rayDir.y * tHit - center.y,
                        rayOrig.z + rayDir.z * tHit - center.z
                      );
                      if (_laserTmpNormal.lengthSquared() > 1e-6) {
                        _laserTmpNormal.normalize();
                        outNormal.copyFrom(_laserTmpNormal);
                      } else {
                        outNormal.set(-rayDir.x, -rayDir.y, -rayDir.z);
                      }
                      onHit(tHit, isHelmetSphere);
                    }
                  };

                  if (
                    rayIntersectSegmentSphere(rayOrig, rayDir, _laserNpcCenter, boundR, runningBest) !== null
                  ) {
                    const j = npc.instance.joints;
                    if (j.head && j.spine && j.hips) {
                      if (!npc.severedParts.head) {
                        _laserNpcCenter.copyFrom(j.head.absolutePosition);
                        _laserNpcCenter.y += 0.11;
                        testSphere(_laserNpcCenter, npc.hasHelmet ? 0.155 : 0.145, npc.hasHelmet);
                      }
                      Vector3.LerpToRef(j.spine.absolutePosition, j.head.absolutePosition, 0.52, _laserNpcCenter);
                      testSphere(_laserNpcCenter, 0.22, false);
                      Vector3.LerpToRef(j.hips.absolutePosition, j.spine.absolutePosition, 0.48, _laserNpcCenter);
                      testSphere(_laserNpcCenter, 0.21, false);
                      if (npc.severedParts.leftLeg !== 'full' && j.leftUpLeg && j.leftLeg) {
                        Vector3.LerpToRef(j.leftUpLeg.absolutePosition, j.leftLeg.absolutePosition, 0.5, _laserNpcCenter);
                        testSphere(_laserNpcCenter, 0.13, false);
                      }
                      if (npc.severedParts.rightLeg !== 'full' && j.rightUpLeg && j.rightLeg) {
                        Vector3.LerpToRef(j.rightUpLeg.absolutePosition, j.rightLeg.absolutePosition, 0.5, _laserNpcCenter);
                        testSphere(_laserNpcCenter, 0.13, false);
                      }
                    } else {
                      _laserNpcCenter.set(npc.x, npc.y + (npc.status === 'active' ? 1.15 : 0.24), npc.z);
                      testSphere(_laserNpcCenter, 0.26, false);
                    }
                  }

                  const hd = npc.helmetDropState;
                  if (!npc.hasHelmet && hd) {
                    _laserDroppedCenter.set(hd.x, hd.y, hd.z);
                    testSphere(_laserDroppedCenter, 0.125, true);
                  }
                }
              };

              testNpcLaserSpheres(_laserAimOrigin, _laserAimDir, bestDist, _laserHitNormal, (dist, isHelmetSphere) => {
                bestDist = dist;
                didHitSurface = true;
                hitState.kind = isHelmetSphere ? 'helmet' : 'npc';
              });

              const darkVis = nightModeActive ? 1 : Math.min(1, playerTunnelDark * 1.15);

              // Render high-powered primary laser beam from weapon module toward target so beam is visible at long distance
              const beamStart = flashReady ? _pFlashPos : _laserAimOrigin;
              const beamTargetDist = didHitSurface ? bestDist : 240;
              const beamEndX = didHitSurface
                ? _laserAimOrigin.x + _laserAimDir.x * bestDist
                : _laserAimOrigin.x + _laserAimDir.x * beamTargetDist;
              const beamEndY = didHitSurface
                ? _laserAimOrigin.y + _laserAimDir.y * bestDist
                : _laserAimOrigin.y + _laserAimDir.y * beamTargetDist;
              const beamEndZ = didHitSurface
                ? _laserAimOrigin.z + _laserAimDir.z * bestDist
                : _laserAimOrigin.z + _laserAimDir.z * beamTargetDist;
              const bDx = beamEndX - beamStart.x;
              const bDy = beamEndY - beamStart.y;
              const bDz = beamEndZ - beamStart.z;
              const bLen = Math.hypot(bDx, bDy, bDz);
              if (bLen > 0.04) {
                const beamVisLen = Math.min(bLen, 260);
                const invBLen = 1 / bLen;
                _laserReflectDir.set(bDx * invBLen, bDy * invBLen, bDz * invBLen);
                _laserReflectMid.set(
                  beamStart.x + _laserReflectDir.x * (beamVisLen * 0.5),
                  beamStart.y + _laserReflectDir.y * (beamVisLen * 0.5),
                  beamStart.z + _laserReflectDir.z * (beamVisLen * 0.5)
                );
                Quaternion.FromUnitVectorsToRef(_UNIT_UP, _laserReflectDir, _laserReflectQuat);
                laserBeamMesh.position.copyFrom(_laserReflectMid);
                laserBeamMesh.rotationQuaternion?.copyFrom(_laserReflectQuat);
                const beamWidthScale = playerState.isAiming ? 0.85 : 1.05;
                laserBeamMesh.scaling.set(beamWidthScale, beamVisLen, beamWidthScale);
                laserBeamMat.alpha = Math.min(0.66, 0.34 + darkVis * 0.28);
                laserBeamMesh.isVisible = true;
              } else {
                laserBeamMesh.isVisible = false;
              }

              if (didHitSurface) {
                const primaryWorldSurface = _debrisHit.surface;
                _laserHitPos.set(beamEndX, beamEndY, beamEndZ);

                const isReflectiveHit =
                  hitState.kind === 'helmet' ||
                  (hitState.kind === 'world' &&
                    (primaryWorldSurface === 'puddle' || primaryWorldSurface === 'metal'));

                const dotScale = Math.max(1.05, Math.min(64, 0.95 + bestDist * 0.088));
                laserDotMesh.position.set(
                  _laserHitPos.x + _laserHitNormal.x * 0.008,
                  _laserHitPos.y + _laserHitNormal.y * 0.008,
                  _laserHitPos.z + _laserHitNormal.z * 0.008
                );
                laserDotMesh.scaling.setAll(dotScale);
                laserDotMesh.isVisible = true;

                laserHaloMesh.position.set(
                  _laserHitPos.x + _laserHitNormal.x * 0.011,
                  _laserHitPos.y + _laserHitNormal.y * 0.011,
                  _laserHitPos.z + _laserHitNormal.z * 0.011
                );
                laserHaloMesh.scaling.setAll(dotScale * (1.28 + darkVis * 0.45));
                laserHaloMat.alpha = 0.72 + darkVis * 0.26;
                laserHaloMesh.isVisible = true;

                laserDotLight.position.set(
                  _laserHitPos.x + _laserHitNormal.x * 0.08,
                  _laserHitPos.y + _laserHitNormal.y * 0.08,
                  _laserHitPos.z + _laserHitNormal.z * 0.08
                );
                laserDotLight.intensity = performanceMode ? 0 : 1.05 + darkVis * 2.45;

                if (isReflectiveHit) {
                  const dDotN =
                    _laserAimDir.x * _laserHitNormal.x +
                    _laserAimDir.y * _laserHitNormal.y +
                    _laserAimDir.z * _laserHitNormal.z;
                  _laserReflectDir.set(
                    _laserAimDir.x - 2 * dDotN * _laserHitNormal.x,
                    _laserAimDir.y - 2 * dDotN * _laserHitNormal.y,
                    _laserAimDir.z - 2 * dDotN * _laserHitNormal.z
                  );
                  if (_laserReflectDir.lengthSquared() > 1e-6) {
                    _laserReflectDir.normalize();
                    _laserReflectOrigin.set(
                      _laserHitPos.x + _laserHitNormal.x * 0.025,
                      _laserHitPos.y + _laserHitNormal.y * 0.025,
                      _laserHitPos.z + _laserHitNormal.z * 0.025
                    );

                    const evalCameraLaserGlare = (
                      bouncePos: Vector3,
                      bounceOrigin: Vector3,
                      bounceDir: Vector3,
                      surfaceNormal: Vector3,
                      surfKind: 'helmet' | 'puddle' | 'metal',
                      energyMul: number
                    ) => {
                      camera.position.subtractToRef(bouncePos, _laserToCam);
                      const camDist = _laserToCam.length();
                      if (camDist <= 0.14) return;
                      _laserToCam.scaleToRef(1 / camDist, _laserToCamDir);

                      camera.getDirectionToRef(Vector3.Forward(), _laserCamFwd);
                      const inFrontDot = -(
                        _laserCamFwd.x * _laserToCamDir.x +
                        _laserCamFwd.y * _laserToCamDir.y +
                        _laserCamFwd.z * _laserToCamDir.z
                      );
                      if (inFrontDot <= 0.06) return;

                      const surfFacingCam =
                        surfaceNormal.x * _laserToCamDir.x +
                        surfaceNormal.y * _laserToCamDir.y +
                        surfaceNormal.z * _laserToCamDir.z;
                      if (surfFacingCam <= (surfKind === 'helmet' ? -0.08 : 0.0)) return;

                      if (camDist > 0.32) {
                        const losHit = world.raycast(bounceOrigin, _laserToCamDir, camDist - 0.14);
                        if (losHit !== null && losHit < camDist - 0.18) return;
                      }

                      const reflectDot =
                        bounceDir.x * _laserToCamDir.x +
                        bounceDir.y * _laserToCamDir.y +
                        bounceDir.z * _laserToCamDir.z;

                      // 1. Direct mirror-specular peak when bounce aligns with camera lens
                      const minDot = surfKind === 'puddle' ? 0.84 : surfKind === 'helmet' ? 0.80 : 0.76;
                      const rawAng = Math.max(0, Math.min(1, (reflectDot - minDot) / (0.992 - minDot)));
                      const angMatch = rawAng * rawAng * (2.2 - 1.2 * rawAng);

                      const perpDist =
                        reflectDot > 0.45
                          ? camDist * Math.sqrt(Math.max(0, 1 - reflectDot * reflectDot))
                          : 999;
                      let nearMatch = 0;
                      if (perpDist < 0.55) {
                        const tPerp = Math.max(0, Math.min(1, (0.55 - perpDist) / (0.55 - 0.08)));
                        const smoothPerp = tPerp * tPerp * (3 - 2 * tPerp);
                        const tCone = Math.max(0, Math.min(1, (reflectDot - 0.50) / (0.86 - 0.50)));
                        nearMatch = smoothPerp * tCone * tCone * (3 - 2 * tCone);
                      }
                      const mirrorAlign = Math.max(angMatch, nearMatch * 0.90);

                      // 2. Wet/micro-facet scatter lobe so puddles, rusted metal & curved helmets reliably glint into camera at oblique angles too
                      const facingWeight = Math.max(0, Math.min(1, (surfFacingCam + 0.06) / 0.82));
                      const baseScatter = surfKind === 'puddle' ? 0.40 : surfKind === 'helmet' ? 0.36 : 0.32;
                      const scatterAlign =
                        baseScatter *
                        Math.pow(facingWeight, 0.50) *
                        (0.68 + 0.32 * Math.max(0, reflectDot));

                      const combinedAlign = Math.min(1.0, Math.max(mirrorAlign, scatterAlign));
                      if (combinedAlign <= 0.01) return;

                      // Gentler distance falloff + lower overall reflection cap (less blinding, more consistent)
                      const distAtten = 1 / (1 + 0.008 * camDist + 0.00045 * camDist * camDist);
                      const surfGain = surfKind === 'puddle' ? 0.62 : surfKind === 'helmet' ? 0.60 : 0.54;
                      const darkBoost = 1 + darkVis * 0.25;
                      const glareStrength = Math.min(
                        0.60,
                        combinedAlign * distAtten * surfGain * darkBoost * energyMul
                      );
                      if (glareStrength <= targetLaserGlare) return;

                      const engine = scene.getEngine();
                      const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
                      const kDistort = lensDistortion * 1.45;
                      const edgeScale = 1 / (1 + kDistort * (0.25 * aspect * aspect + 0.25) * 0.42);
                      camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(), _laserViewProj);
                      const projected = projectWorldToDistortedHtmlPoint(
                        bouncePos,
                        _laserViewProj,
                        aspect,
                        kDistort,
                        edgeScale,
                        _laserGlareNdc
                      );
                      targetLaserGlare = glareStrength;
                      targetLaserGlareU = projected.x;
                      targetLaserGlareV = 1 - projected.y;
                    };

                    const primaryReflectSurf: 'helmet' | 'puddle' | 'metal' =
                      hitState.kind === 'helmet'
                        ? 'helmet'
                        : primaryWorldSurface === 'puddle'
                          ? 'puddle'
                          : 'metal';
                    evalCameraLaserGlare(
                      _laserHitPos,
                      _laserReflectOrigin,
                      _laserReflectDir,
                      _laserHitNormal,
                      primaryReflectSurf,
                      1.0
                    );

                    let reflectDist = maxLaserRange;
                    let reflectHit = false;
                    let reflect2IsHelmet = false;
                    if (world.raycastSurface(_laserReflectOrigin, _laserReflectDir, maxLaserRange, _debrisHit)) {
                      reflectDist = _debrisHit.dist;
                      _laserReflectNormal.copyFrom(_debrisHit.normal);
                      reflectHit = true;
                    }
                    const reflect2WorldSurf = _debrisHit.surface;
                    testNpcLaserSpheres(
                      _laserReflectOrigin,
                      _laserReflectDir,
                      reflectDist,
                      _laserReflectNormal,
                      (dist, isHelmetSphere) => {
                        reflectDist = dist;
                        reflectHit = true;
                        reflect2IsHelmet = isHelmetSphere;
                      }
                    );

                    const reflectBeamLen = reflectHit ? Math.min(reflectDist, 180) : 20;
                    _laserReflectMid.set(
                      _laserReflectOrigin.x + _laserReflectDir.x * (reflectBeamLen * 0.5),
                      _laserReflectOrigin.y + _laserReflectDir.y * (reflectBeamLen * 0.5),
                      _laserReflectOrigin.z + _laserReflectDir.z * (reflectBeamLen * 0.5)
                    );
                    Quaternion.FromUnitVectorsToRef(_UNIT_UP, _laserReflectDir, _laserReflectQuat);
                    laserReflectBeamMesh.position.copyFrom(_laserReflectMid);
                    laserReflectBeamMesh.rotationQuaternion?.copyFrom(_laserReflectQuat);
                    laserReflectBeamMesh.scaling.set(1, Math.max(0.02, reflectBeamLen), 1);
                    laserReflectBeamMat.alpha = Math.min(0.24, 0.08 + darkVis * 0.08 + targetLaserGlare * 0.14);
                    laserReflectBeamMesh.isVisible = true;

                    if (reflectHit) {
                      _laserReflectHitPos.set(
                        _laserReflectOrigin.x + _laserReflectDir.x * reflectDist,
                        _laserReflectOrigin.y + _laserReflectDir.y * reflectDist,
                        _laserReflectOrigin.z + _laserReflectDir.z * reflectDist
                      );
                      const reflectDotScale = Math.max(0.42, Math.min(18, 0.40 + reflectDist * 0.025));
                      laserReflectDotMesh.position.set(
                        _laserReflectHitPos.x + _laserReflectNormal.x * 0.008,
                        _laserReflectHitPos.y + _laserReflectNormal.y * 0.008,
                        _laserReflectHitPos.z + _laserReflectNormal.z * 0.008
                      );
                      laserReflectDotMesh.scaling.setAll(reflectDotScale);
                      laserReflectDotMesh.isVisible = true;

                      laserReflectHaloMesh.position.set(
                        _laserReflectHitPos.x + _laserReflectNormal.x * 0.011,
                        _laserReflectHitPos.y + _laserReflectNormal.y * 0.011,
                        _laserReflectHitPos.z + _laserReflectNormal.z * 0.011
                      );
                      laserReflectHaloMesh.scaling.setAll(reflectDotScale * (0.65 + darkVis * 0.20));
                      laserReflectHaloMat.alpha = 0.24 + darkVis * 0.14;
                      laserReflectHaloMesh.isVisible = true;

                      // Secondary bounce specular glint into camera if 2nd surface is also reflective
                      const isReflect2Surface =
                        reflect2IsHelmet ||
                        reflect2WorldSurf === 'metal' ||
                        reflect2WorldSurf === 'puddle';
                      if (isReflect2Surface) {
                        const d2DotN =
                          _laserReflectDir.x * _laserReflectNormal.x +
                          _laserReflectDir.y * _laserReflectNormal.y +
                          _laserReflectDir.z * _laserReflectNormal.z;
                        _laserReflect2Dir.set(
                          _laserReflectDir.x - 2 * d2DotN * _laserReflectNormal.x,
                          _laserReflectDir.y - 2 * d2DotN * _laserReflectNormal.y,
                          _laserReflectDir.z - 2 * d2DotN * _laserReflectNormal.z
                        );
                        if (_laserReflect2Dir.lengthSquared() > 1e-6) {
                          _laserReflect2Dir.normalize();
                          _laserReflect2Origin.set(
                            _laserReflectHitPos.x + _laserReflectNormal.x * 0.025,
                            _laserReflectHitPos.y + _laserReflectNormal.y * 0.025,
                            _laserReflectHitPos.z + _laserReflectNormal.z * 0.025
                          );
                          evalCameraLaserGlare(
                            _laserReflectHitPos,
                            _laserReflect2Origin,
                            _laserReflect2Dir,
                            _laserReflectNormal,
                            reflect2IsHelmet
                              ? 'helmet'
                              : reflect2WorldSurf === 'puddle'
                                ? 'puddle'
                                : 'metal',
                            0.55
                          );
                        }
                      }
                    } else {
                      laserReflectDotMesh.isVisible = false;
                      laserReflectHaloMesh.isVisible = false;
                    }

                    if (targetLaserGlare > 0.05) {
                      laserHaloMesh.scaling.setAll(dotScale * (1.28 + darkVis * 0.45 + targetLaserGlare * 0.35));
                      laserHaloMat.alpha = Math.min(0.98, 0.72 + darkVis * 0.24 + targetLaserGlare * 0.16);
                    }
                  } else {
                    laserReflectBeamMesh.isVisible = false;
                    laserReflectDotMesh.isVisible = false;
                    laserReflectHaloMesh.isVisible = false;
                  }
                } else {
                  laserReflectBeamMesh.isVisible = false;
                  laserReflectDotMesh.isVisible = false;
                  laserReflectHaloMesh.isVisible = false;
                }
              } else {
                laserDotMesh.isVisible = false;
                laserHaloMesh.isVisible = false;
                laserReflectBeamMesh.isVisible = false;
                laserReflectDotMesh.isVisible = false;
                laserReflectHaloMesh.isVisible = false;
                laserDotLight.intensity = 0;
              }
            } else {
              hideLaser();
            }
          } else {
            hideLaser();
          }

          // Smooth eye/CMOS dazzle attack & brief retinal/sensor persistence decay
          if (targetLaserGlare > 0.002) {
            laserGlareU = targetLaserGlareU;
            laserGlareV = targetLaserGlareV;
            const attackAlpha = 1 - Math.exp(-26 * clampedDt);
            laserGlareIntensity += (targetLaserGlare - laserGlareIntensity) * attackAlpha;
          } else {
            const laserSwitchedOff =
              !playerState.flashlightOn ||
              tacticalDevice !== 'laser' ||
              menuStowEase >= 0.25 ||
              playerState.isDead;
            const decayRate = laserSwitchedOff ? 16 : 8.5;
            laserGlareIntensity *= Math.exp(-decayRate * clampedDt);
            if (laserGlareIntensity < 0.002) {
              laserGlareIntensity = 0;
            }
          }

          const canTriggerShot =
            playerWeapon.weaponId === 'ak'
              ? effectiveWantsFire || effectiveShotTap
              : (effectiveWantsFire && !prevWantsFire) || effectiveShotTap;
          const cooldownClear = playerWeapon.weaponId === 'glock' ? true : playerFireCooldown <= 0;
          if (
            canTriggerShot &&
            !playerState.isCrawling &&
            reloadTimer < 0 &&
            !magCheckActive &&
            !slidePullActive &&
            !slideGrabReleasing &&
            cameraAdjustTimer < 0 &&
            cooldownClear &&
            !isSprinting
          ) {
            onShotTapConsumed?.();
            if (weaponInspectActive) {
              weaponInspectActive = false;
              if (playerWeapon.weaponId === 'glock') {
                // Lower Glock back to firing stance first instead of shooting sideways
              } else {
                const wm = weaponMount.getWorldMatrix();
                if (isShotgun) _fireEjectLocal.set(0.019, 0.102, 0.165);
                else if (isAk) _fireEjectLocal.set(0.017, 0.122, 0.189);
                else _fireEjectLocal.set(0.014, 0.141, 0.196);
                playerWeapon.getMuzzleWorld(_fireMuzzleWorld, _fireWFwd);
                Vector3.TransformCoordinatesToRef(_fireEjectLocal, wm, _fireEjectWorld);
                Vector3.TransformNormalToRef(Vector3.Right(), wm, _fireWRight).normalize();
                Vector3.TransformNormalToRef(Vector3.Up(), wm, _fireWUp).normalize();
                firePlayerBullet(
                  camera,
                  playerState,
                  _fireMuzzleWorld,
                  _fireEjectWorld,
                  _fireWRight,
                  _fireWUp,
                  _fireWFwd,
                  elapsedSec
                );
              }
            } else {
              const wm = weaponMount.getWorldMatrix();
              if (isShotgun) _fireEjectLocal.set(0.019, 0.102, 0.165);
              else if (isAk) _fireEjectLocal.set(0.017, 0.122, 0.189);
              else _fireEjectLocal.set(0.014, 0.141, 0.196);
              playerWeapon.getMuzzleWorld(_fireMuzzleWorld, _fireWFwd);
              Vector3.TransformCoordinatesToRef(_fireEjectLocal, wm, _fireEjectWorld);
              Vector3.TransformNormalToRef(Vector3.Right(), wm, _fireWRight).normalize();
              Vector3.TransformNormalToRef(Vector3.Up(), wm, _fireWUp).normalize();
              firePlayerBullet(
                camera,
                playerState,
                _fireMuzzleWorld,
                _fireEjectWorld,
                _fireWRight,
                _fireWUp,
                _fireWFwd,
                elapsedSec
              );
            }
          }

          // Animate sniper bolt-action cycle & delayed .308 brass casing ejection synced to real MP3 bolt slice
          if (isSniper && sniperBoltTimer >= 0 && reloadTimer < 0 && !magCheckActive) {
            const BOLT_AUDIO_DELAY = 0.16;
            const BOLT_TOTAL_DUR = 1.09;
            if (!sniperBoltPullPlayed) {
              sniperBoltTimer += clampedDt;
              if (sniperBoltTimer >= BOLT_AUDIO_DELAY) {
                sniperBoltPullPlayed = true;
                const boltAudio = audio.playSniperBoltSlice();
                sniperBoltSliceUsesSample = boltAudio.played;
                if (!sniperBoltSliceUsesSample) {
                  audio.playReloadStage('boltPull');
                }
                reloadBumpRollVel -= 0.30;
              }
            } else if (sniperBoltSliceUsesSample) {
              const audioElapsed = audio.getSniperBoltSliceElapsedSec();
              sniperBoltTimer =
                audioElapsed !== null
                  ? Math.max(sniperBoltTimer, BOLT_AUDIO_DELAY + audioElapsed)
                  : sniperBoltTimer + clampedDt;
            } else {
              sniperBoltTimer += clampedDt;
            }

            const boltElapsed = Math.max(0, sniperBoltTimer - BOLT_AUDIO_DELAY);
            const smoothBolt = (x: number) => {
              const c = Math.max(0, Math.min(1, x));
              return c * c * (3 - 2 * c);
            };
            let handW = 0;
            if (sniperBoltTimer >= 0.07 && sniperBoltTimer < 0.22) {
              handW = smoothBolt((sniperBoltTimer - 0.07) / 0.15);
            } else if (sniperBoltTimer >= 0.22 && sniperBoltTimer <= 0.95) {
              handW = 1;
            } else if (sniperBoltTimer > 0.95 && sniperBoltTimer < BOLT_TOTAL_DUR) {
              handW = 1 - smoothBolt((sniperBoltTimer - 0.95) / (BOLT_TOTAL_DUR - 0.95));
            }

            let lift = 0;
            if (boltElapsed >= 0.015 && boltElapsed < 0.115) {
              lift = smoothBolt((boltElapsed - 0.015) / 0.1);
            } else if (boltElapsed >= 0.115 && boltElapsed < 0.715) {
              lift = 1;
            } else if (boltElapsed >= 0.715 && boltElapsed < 0.785) {
              lift = 1 - smoothBolt((boltElapsed - 0.715) / 0.07);
            }

            let pull = 0;
            if (boltElapsed >= 0.254 && boltElapsed < 0.46) {
              pull = smoothBolt((boltElapsed - 0.254) / 0.206);
            } else if (boltElapsed >= 0.46 && boltElapsed < 0.55) {
              pull = 1;
            } else if (boltElapsed >= 0.55 && boltElapsed < 0.66) {
              pull = 1 - smoothBolt((boltElapsed - 0.55) / 0.11);
            }

            playerWeapon.setBoltCycleProgress?.(null, { handW, lift, pull });

            if (boltElapsed >= 0.455 && !sniperBoltShellEjected) {
              sniperBoltShellEjected = true;
              sniperSpentCaseInChamber = false;
              const wm = weaponMount.getWorldMatrix();
              _fireEjectLocal.set(0.019, 0.128, 0.165);
              Vector3.TransformCoordinatesToRef(_fireEjectLocal, wm, _fireEjectWorld);
              Vector3.TransformNormalToRef(Vector3.Right(), wm, _fireWRight).normalize();
              Vector3.TransformNormalToRef(Vector3.Up(), wm, _fireWUp).normalize();
              Vector3.TransformNormalToRef(Vector3.Forward(), wm, _fireWFwd).normalize();
              spawnPhysicalCasing(_fireEjectWorld, _fireWRight, _fireWUp, _fireWFwd, true, camera.position);
              reloadBumpZVel -= 0.16;
              reloadBumpRollVel -= 0.34;
            }
            if (boltElapsed >= 0.653 && !sniperBoltRackPlayed) {
              sniperBoltRackPlayed = true;
              if (!chamberByWeapon.sniper && magAmmoByWeapon.sniper > 0) {
                magAmmoByWeapon.sniper -= 1;
                chamberByWeapon.sniper = true;
              }
              if (!sniperBoltSliceUsesSample) {
                audio.playReloadStage('boltRack');
              }
              reloadBumpRollVel += 0.34;
              reloadBumpZVel += 0.18;
              reloadBumpPitchVel -= 0.38;
            }
            if (sniperBoltTimer >= BOLT_TOTAL_DUR) {
              sniperBoltTimer = -1;
              sniperBoltSliceUsesSample = false;
              playerWeapon.setBoltCycleProgress?.(null);
            }
          } else if (reloadTimer < 0 && !magCheckActive) {
            playerWeapon.setBoltCycleProgress?.(null);
          }

          // Animate Remington 870 pump-action cycle & crimson 12ga hull ejection after firing
          if (isShotgun && shotgunPumpTimer >= 0 && reloadTimer < 0 && !magCheckActive) {
            const PUMP_TOTAL_DUR = 0.56;
            shotgunPumpTimer += clampedDt;
            const pS = shotgunPumpTimer;
            const sPump = (x: number) => {
              const c = Math.max(0, Math.min(1, x));
              return c * c * (3 - 2 * c);
            };
            let pumpPull = 0;
            if (pS >= 0.10 && pS < 0.24) {
              pumpPull = sPump((pS - 0.10) / 0.14);
            } else if (pS >= 0.24 && pS < 0.33) {
              pumpPull = 1;
            } else if (pS >= 0.33 && pS < 0.48) {
              pumpPull = 1 - sPump((pS - 0.33) / 0.15);
            }
            playerWeapon.setShotgunPumpProgress?.(pumpPull);

            if (pS >= 0.11 && !shotgunPumpBackSoundPlayed) {
              shotgunPumpBackSoundPlayed = true;
              audio.playShotgunPumpStage('pumpBack');
              reloadBumpZVel -= 0.18;
              reloadBumpRollVel += 0.16;
            }
            if (pS >= 0.23 && !shotgunPumpHullEjected) {
              shotgunPumpHullEjected = true;
              shotgunSpentHullInChamber = false;
              const wm = weaponMount.getWorldMatrix();
              _fireEjectLocal.set(0.020, 0.115, 0.135);
              Vector3.TransformCoordinatesToRef(_fireEjectLocal, wm, _fireEjectWorld);
              Vector3.TransformNormalToRef(Vector3.Right(), wm, _fireWRight).normalize();
              Vector3.TransformNormalToRef(Vector3.Up(), wm, _fireWUp).normalize();
              Vector3.TransformNormalToRef(Vector3.Forward(), wm, _fireWFwd).normalize();
              spawnPhysicalCasing(
                _fireEjectWorld,
                _fireWRight,
                _fireWUp,
                _fireWFwd,
                false,
                camera.position,
                undefined,
                'shotgun'
              );
              reloadBumpZVel -= 0.14;
              reloadBumpRollVel += 0.22;
            }
            if (pS >= 0.34 && !shotgunPumpFwdSoundPlayed) {
              shotgunPumpFwdSoundPlayed = true;
              if (!chamberByWeapon.shotgun && magAmmoByWeapon.shotgun > 0) {
                magAmmoByWeapon.shotgun -= 1;
                chamberByWeapon.shotgun = true;
              }
              audio.playShotgunPumpStage('pumpForward');
              reloadBumpZVel += 0.26;
              reloadBumpPitchVel -= 0.56;
              reloadBumpRollVel -= 0.18;
            }
            if (shotgunPumpTimer >= PUMP_TOTAL_DUR) {
              shotgunPumpTimer = -1;
              playerWeapon.setShotgunPumpProgress?.(null);
            }
          } else if (reloadTimer < 0 && !magCheckActive) {
            playerWeapon.setShotgunPumpProgress?.(null);
          }

          // Realistic 3D Picture-in-Picture Sniper Optical Scope (renders ~6x scene onto curved ocular glass with eye-relief parallax + center red dot)
          const wantScopeOptic =
            isSniper &&
            wantAim &&
            !menuOpenState &&
            menuStowEase < 0.12 &&
            reloadTimer < 0 &&
            !magCheckActive &&
            cameraAdjustTimer < 0;
          const targetScopeBlend = wantScopeOptic
            ? Math.max(0, Math.min(1, (aimClamped - 0.14) / 0.70))
            : 0;
          sniperScopeBlend +=
            (targetScopeBlend - sniperScopeBlend) *
            (1 - Math.exp(-(targetScopeBlend > sniperScopeBlend ? 18 : 24) * clampedDt));
          if (Math.abs(targetScopeBlend - sniperScopeBlend) < 0.002) {
            sniperScopeBlend = targetScopeBlend;
          }
          if (isSniper) {
            const scopeLight = nightModeActive ? 0.35 : 1.0;
            playerWeapon.updateSniperScopeOptic?.(camera, sniperScopeBlend, nightModeActive, scopeLight);
          } else {
            playerWeapon.setScopeFade?.(0);
          }

          if (isSniper && sniperScopeBlend > 0.03) {
            const rawShadowX = Math.max(-0.24, Math.min(0.24, swayYaw * 4.5 + bobX * 14.0 + idlePosX * 26));
            const rawShadowY = Math.max(-0.24, Math.min(0.24, -swayPitch * 4.5 - bobY * 14.0 - idlePosY * 26));
            latestSniperScopeState.active = true;
            latestSniperScopeState.blend = sniperScopeBlend;
            latestSniperScopeState.shadowOffsetX = rawShadowX;
            latestSniperScopeState.shadowOffsetY = rawShadowY;
            latestSniperScopeState.dotOffsetX = 0;
            latestSniperScopeState.dotOffsetY = 0;
            latestSniperScopeState.cantDeg = (cantRoll * 180) / Math.PI * 0.25;
          } else {
            latestSniperScopeState.active = false;
            latestSniperScopeState.blend = 0;
            latestSniperScopeState.shadowOffsetX = 0;
            latestSniperScopeState.shadowOffsetY = 0;
            latestSniperScopeState.dotOffsetX = 0;
            latestSniperScopeState.dotOffsetY = 0;
            latestSniperScopeState.cantDeg = 0;
          }

          prevWantsFire = effectiveWantsFire;
        }
      }

      // 2. Sync First-Person Tactical Tablet Rig + Dual Arms + Fingertip IK
      if (playerTablet) {
        const tabletVisible = tabletRaiseBlend > 0.008 && !playerState.isDead;
        camera.minZ =
          tabletVisible || cameraAdjustTimer >= 0 || selectedWeapon === 'sniper' || proneBlendVm > 0.05
            ? 0.015
            : 0.05;
        playerTablet.setVisible(tabletVisible);
        if (tabletVisible) {
          const playerTunnelDark = world.getTunnelDarkness(playerState.x, playerState.z, playerState.y);
          playerTablet.setTunnelDarkness(playerTunnelDark, world);
          latestTabletProjection = playerTablet.updatePoseAndProject(
            clampedDt,
            elapsedSec,
            tabletRaiseBlend,
            camera,
            lensDistortion
          );
        } else {
          latestTabletProjection = null;
        }
      } else {
        camera.minZ =
          cameraAdjustTimer >= 0 || selectedWeapon === 'sniper' || proneBlendVm > 0.05
            ? 0.015
            : 0.05;
        latestTabletProjection = null;
      }

      // 2b. Sync Full-Body Tactical Player Rig (hips, spine, legs, knees, boots & terrain conformity)
      if (playerBodyInst) {
        const showPlayerBody = !playerState.isDead || playerState.deathElapsed < 0.18;
        for (let mIdx = 0; mIdx < playerBodyInst.meshes.length; mIdx++) {
          const pm = playerBodyInst.meshes[mIdx];
          if (/Object_7|Object_8/i.test(pm.name)) {
            pm.isVisible = showPlayerBody;
          }
        }
        if (showPlayerBody) {
          let yawDiff = playerState.yaw - playerBodyHipYaw;
          while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
          while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
          if (!playerState.isProne && Math.abs(yawDiff) > 1.25) {
            playerBodyHipYaw = playerState.yaw;
          } else {
            const hipRate = playerState.isCrawling ? 6.8 : playerState.isProne ? 2.2 : 11.5;
            playerBodyHipYaw += yawDiff * (1 - Math.exp(-hipRate * clampedDt));
            if (playerState.isProne && Math.abs(yawDiff) > 0.48) {
              playerBodyHipYaw = playerState.yaw - Math.sign(yawDiff) * 0.48;
            }
          }
          const inDarkTun = world.getTunnelDarkness(playerState.x, playerState.z, playerState.y) > 0.45;
          syncPlayerBodyTunnelDarkness(inDarkTun);
          posePlayerFullBody(playerBodyInst, playerState, playerBodyHipYaw, world, elapsedSec);
        }
      }

      // 3. Update Allied & Enemy NPC AI, Bleeding Wounds, Ground Blood Pools & Dual-Hand IK
      for (let i = 0; i < npcSoldiers.length; i++) {
        const npc = npcSoldiers[i];
        const inDarkTunnel = world.getTunnelDarkness(npc.x, npc.z, npc.y) > 0.45;
        syncNpcTunnelDarkness(npc, inDarkTunnel);
        npc.flinchTimer = Math.max(0, npc.flinchTimer - clampedDt);
        npc.recoilKick = Math.max(0, npc.recoilKick - clampedDt * 8.5);
        npc.fireCooldown = Math.max(0, npc.fireCooldown - clampedDt);
        npc.suppressTimer = Math.max(0, npc.suppressTimer - clampedDt);
        if (npc.status !== 'active') {
          npc.reloadTimer = 0;
          npc.remoteSniperBoltTimer = -1;
          npc.remoteShotgunPumpTimer = -1;
          npc.remoteInspectBlend = 0;
          npc.remoteMagCheckBlend = 0;
          npc.remoteSlidePullBlend = 0;
        } else {
          if (npc.reloadTimer > 0) {
            npc.reloadTimer = Math.max(0, npc.reloadTimer - clampedDt);
            if (npc.reloadTimer <= 0) {
              npc.ammo = npc.maxAmmo;
              npc.burstRemaining = 0;
              npc.fireCooldown = Math.min(npc.fireCooldown, 0.25);
            }
          }
          if (npc.isRemotePlayer) {
            const targetInspect =
              npc.remoteIsInspecting && !npc.remoteIsReloading && !npc.remoteIsMagChecking ? 1 : 0;
            const bInspect = npc.remoteInspectBlend ?? 0;
            npc.remoteInspectBlend = bInspect + (targetInspect - bInspect) * (1 - Math.exp(-12 * clampedDt));

            const targetMc = npc.remoteIsMagChecking && !npc.remoteIsReloading ? 1 : 0;
            const bMc = npc.remoteMagCheckBlend ?? 0;
            npc.remoteMagCheckBlend = bMc + (targetMc - bMc) * (1 - Math.exp(-14 * clampedDt));

            const targetSp =
              npc.remoteIsSlidePulling && !npc.remoteIsReloading && !npc.remoteIsMagChecking ? 1 : 0;
            const bSp = npc.remoteSlidePullBlend ?? 0;
            npc.remoteSlidePullBlend = bSp + (targetSp - bSp) * (1 - Math.exp(-16 * clampedDt));

            if (npc.remoteSniperBoltTimer !== undefined && npc.remoteSniperBoltTimer >= 0) {
              npc.remoteSniperBoltTimer += clampedDt;
              if (npc.remoteSniperBoltTimer >= 1.12) npc.remoteSniperBoltTimer = -1;
            }
            if (npc.remoteShotgunPumpTimer !== undefined && npc.remoteShotgunPumpTimer >= 0) {
              npc.remoteShotgunPumpTimer += clampedDt;
              if (npc.remoteShotgunPumpTimer >= 0.62) npc.remoteShotgunPumpTimer = -1;
            }
          }
        }
        npc.suspicionLookTimer = Math.max(0, npc.suspicionLookTimer - clampedDt);
        npc.alertTimer = Math.max(0, npc.alertTimer - clampedDt);
        if (npc.alertTimer <= 0 || playerState.isDead) {
          if (playerState.isDead) {
            npc.alertTimer = 0;
            npc.suppressTimer = 0;
            npc.sightExposure = 0;
            npc.suspicionLookTimer = 0;
            npc.cachedThreatNpcIdx = -2;
          }
          npc.knowsPlayerPos = false;
          npc.suppressTimer = 0;
          if (npc.cachedThreatNpcIdx < 0) {
            npc.burstRemaining = 0;
          }
        }

        // Active bleeding drips from bullet-hole wounds
        for (const w of npc.wounds) {
          if (w.bleedTimer > 0) {
            w.bleedTimer -= clampedDt;
            w.dripAccum += clampedDt;
            const dripInterval = npc.status === 'active' ? 0.34 : 0.24;
            if (w.dripAccum >= dripInterval) {
              w.dripAccum = 0;
              w.anchor.computeWorldMatrix(true);
              const drop = bloodDropPool.acquire();
              drop.position.copyFrom(w.anchor.absolutePosition);
              pushBurst({
                particles: [
                  {
                    mesh: drop,
                    pool: bloodDropPool,
                    vel: new Vector3(
                      (Math.random() - 0.5) * 0.35,
                      -0.4 - Math.random() * 0.6,
                      (Math.random() - 0.5) * 0.35
                    ),
                    gravityScale: 1.0,
                    mode: 'fade',
                  },
                ],
                age: 0,
                maxAge: 0.32,
                isBloodBurst: true,
              });
            }
          }
        }

        // Expand persistent blood pool slowly once it begins pooling on the ground
        if (npc.bloodPool && npc.bloodPool.currentScale < npc.bloodPool.targetScale) {
          npc.bloodPool.currentScale = Math.min(
            npc.bloodPool.targetScale,
            npc.bloodPool.currentScale + clampedDt * 0.14
          );
          const s = npc.bloodPool.currentScale;
          npc.bloodPool.mesh.scaling.set(s, s, s);
        }

        // Soft viscoelastic springs (only used if physics engine hasn't attached yet)
        if (!npc.ragdoll) {
          const isCorpse = npc.status === 'dead';
          const impK = isCorpse ? 96 : 92;
          const impDamp = isCorpse ? 14.5 : 13.5;
          npc.hitHeadVelP += (-impK * npc.hitHeadOffP - impDamp * npc.hitHeadVelP) * clampedDt;
          npc.hitHeadOffP += npc.hitHeadVelP * clampedDt;
          npc.hitHeadVelR += (-impK * npc.hitHeadOffR - impDamp * npc.hitHeadVelR) * clampedDt;
          npc.hitHeadOffR += npc.hitHeadVelR * clampedDt;

          npc.hitTorsoVelP += (-impK * npc.hitTorsoOffP - impDamp * npc.hitTorsoVelP) * clampedDt;
          npc.hitTorsoOffP += npc.hitTorsoVelP * clampedDt;
          npc.hitTorsoVelR += (-impK * npc.hitTorsoOffR - impDamp * npc.hitTorsoVelR) * clampedDt;
          npc.hitTorsoOffR += npc.hitTorsoVelR * clampedDt;

          npc.hitLimbVelL += (-impK * npc.hitLimbOffL - impDamp * npc.hitLimbVelL) * clampedDt;
          npc.hitLimbOffL += npc.hitLimbVelL * clampedDt;
          npc.hitLimbVelR += (-impK * npc.hitLimbOffR - impDamp * npc.hitLimbVelR) * clampedDt;
          npc.hitLimbOffR += npc.hitLimbVelR * clampedDt;

          if (isCorpse) {
            npc.hitHeadOffP = Math.max(-0.18, Math.min(0.18, npc.hitHeadOffP));
            npc.hitHeadOffR = Math.max(-0.20, Math.min(0.20, npc.hitHeadOffR));
            npc.hitTorsoOffP = Math.max(-0.085, Math.min(0.085, npc.hitTorsoOffP));
            npc.hitTorsoOffR = Math.max(-0.095, Math.min(0.095, npc.hitTorsoOffR));
            npc.hitLimbOffL = Math.max(-0.22, Math.min(0.22, npc.hitLimbOffL));
            npc.hitLimbOffR = Math.max(-0.22, Math.min(0.22, npc.hitLimbOffR));
            npc.hitSlideVx = 0;
            npc.hitSlideVz = 0;
          }

          if (Math.abs(npc.hitSlideVx) > 0.004 || Math.abs(npc.hitSlideVz) > 0.004) {
            const slResolved = resolveNpcWorldCollision(
              world,
              npc.x,
              npc.z,
              npc.x + npc.hitSlideVx * clampedDt,
              npc.z + npc.hitSlideVz * clampedDt,
              npc.y,
              0.28,
              npc.status === 'active' ? NPC_HEIGHT : 0.65,
              npc.status === 'active' ? 0.24 : 0.04,
              npc.status === 'active' ? 0.68 : 0.24,
              0.28
            );
            npc.x = slResolved.x;
            npc.z = slResolved.z;
            const slideFric = Math.exp(-11 * clampedDt);
            npc.hitSlideVx *= slideFric;
            npc.hitSlideVz *= slideFric;
          }
        }

        const prevNpcX = npc.x;
        const prevNpcY = npc.y;
        const prevNpcZ = npc.z;
        let npcSpeed = 0;
        let headScan = 0;

        if (npc.status === 'dead') {
          npc.aimPitch = 0;
          const prevDp = npc.deathProgress;
          if (npc.ragdoll) {
            npc.deathProgress = Math.min(1, npc.deathProgress + clampedDt * 1.15);
            if (prevDp < 0.55 && npc.deathProgress >= 0.55 && !npc.diedFromAgony) {
              audio.playLanding(3.8, { x: npc.x, y: npc.y, z: npc.z });
            }
          } else {
            const wasGroundedKill =
              npc.deathStartHipDropM > 0.45 || Math.abs(npc.deathStartPitch) > 0.55;
            const fallSpeed = npc.diedFromAgony
              ? 1.35
              : wasGroundedKill
                ? 2.15
                : npc.deathStyle === 'knee_drop_forward'
                  ? 0.68
                  : npc.deathStyle === 'blown_back'
                    ? 0.92
                    : npc.deathStyle === 'spin_collapse'
                      ? 0.78
                      : npc.fatalZone === 'head'
                        ? 0.84
                        : 0.74;
            npc.deathProgress = Math.min(1, npc.deathProgress + clampedDt * fallSpeed);
            if (prevDp < 0.82 && npc.deathProgress >= 0.82 && !npc.diedFromAgony) {
              audio.playLanding(3.8, { x: npc.x, y: npc.y, z: npc.z });
            }

            if (npc.deathStyle !== 'wall_slump' && (Math.abs(npc.fallVelX) > 0.01 || Math.abs(npc.fallVelZ) > 0.01)) {
              const resolved = resolveNpcWorldCollision(
                world,
                npc.x,
                npc.z,
                npc.x + npc.fallVelX * clampedDt,
                npc.z + npc.fallVelZ * clampedDt,
                npc.y,
                0.28,
                0.85,
                0.04,
                0.24,
                0.28
              );
              npc.x = resolved.x;
              npc.z = resolved.z;
              const fallDamp = Math.exp(-7.5 * clampedDt);
              npc.fallVelX *= fallDamp;
              npc.fallVelZ *= fallDamp;
              if (npc.deathProgress >= 0.80) {
                npc.fallVelX *= Math.exp(-16 * clampedDt);
                npc.fallVelZ *= Math.exp(-16 * clampedDt);
              }
            }
          }
        } else if (npc.status === 'downed') {
          npc.aimPitch = 0;
          npc.deathProgress = Math.min(1, npc.deathProgress + clampedDt * 1.15);

          // Continuous blood loss & agonized breathing until bleeding out right on the spot
          const activeBleed = Math.max(1.8, npc.bleedRate);
          npc.hp = Math.max(0, npc.hp - activeBleed * clampedDt);
          npc.ragdoll?.setAgonyDrive(
            Math.max(0.05, Math.min(1, npc.hp / 26)),
            Math.sin(npc.yaw),
            Math.cos(npc.yaw),
            npc.crawlPhase,
            elapsedSec
          );
          npc.agonyGroanTimer -= clampedDt;
          if (npc.agonyGroanTimer <= 0) {
            npc.agonyGroanTimer = 1.55 + Math.random() * 1.55;
            const dPlayer = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);
            if (dPlayer < 16 && !audio.hasNpcAgonyBreathSample()) {
              audio.playNpcAgonyGasp(dPlayer, false, { x: npc.x, y: npc.y + 0.28, z: npc.z });
            }
          }
          if (npc.hp <= 0) {
            enterDeadState(npc, 'downed', npc.fatalZone ?? 'torso', Math.sin(npc.yaw), Math.cos(npc.yaw), 0);
            const dPlayer = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);
            if (dPlayer < 16 && !audio.hasNpcAgonyBreathSample()) {
              audio.playNpcAgonyGasp(dPlayer, true, { x: npc.x, y: npc.y + 0.28, z: npc.z });
            }
            audio.playLanding(2.2, { x: npc.x, y: npc.y, z: npc.z });
          }
        } else if (npc.status === 'crawling') {
          npc.aimPitch = 0;
          const bothArmsSevered =
            npc.severedParts.leftArm !== 'none' && npc.severedParts.rightArm !== 'none';
          const singleArmCrawl =
            npc.severedParts.leftArm !== 'none' || npc.severedParts.rightArm !== 'none';

          if (bothArmsSevered) {
            // Cannot pull with hands if both arms are gone -> collapse into agony
            npc.status = 'downed';
            npc.agonyType = 'limb';
            npc.fallPitchDir = 1;
            npc.bleedRate = Math.max(npc.bleedRate, 3.8);
            npc.ragdoll?.setMode('agony_downed', 'limb');
          } else {
            // Prone belly-down hand-pull crawl: face crawl direction & pull across real Havok terrain/obstacles
            const awayX = npc.x - npc.lastThreatX;
            const awayZ = npc.z - npc.lastThreatZ;
            const awayDist = Math.hypot(awayX, awayZ);
            const dirX = awayDist > 0.2 ? awayX / awayDist : Math.sin(npc.yaw);
            const dirZ = awayDist > 0.2 ? awayZ / awayDist : Math.cos(npc.yaw);

            const fatigue = Math.max(0.45, Math.min(1, npc.hp / 24));
            npc.crawlPhase += clampedDt * (singleArmCrawl ? 3.2 : 3.7) * (0.7 + 0.3 * fatigue);
            const pullEffort = singleArmCrawl
              ? Math.max(0, Math.sin(npc.crawlPhase)) * 0.72
              : Math.abs(Math.sin(npc.crawlPhase));

            if (npc.ragdoll) {
              npc.ragdoll.setAgonyDrive(fatigue, dirX, dirZ, npc.crawlPhase, elapsedSec);
              npc.crawlBloodAccum += clampedDt * (0.14 + pullEffort * 0.22);
              if (npc.crawlBloodAccum >= 0.26) {
                npc.crawlBloodAccum = 0;
                spawnGroundBloodSmear(npc.x, npc.z, 0.21 + Math.random() * 0.10);
              }
            } else {
              const crawlSpeed = (0.08 + pullEffort * 0.44) * fatigue;
              const step = crawlSpeed * clampedDt;
              const resolved = resolveNpcWorldCollision(
                world,
                npc.x,
                npc.z,
                npc.x + dirX * step,
                npc.z + dirZ * step,
                npc.y,
                0.38,
                0.95,
                0.05,
                0.34,
                0.46
              );
              const moved = Math.hypot(resolved.x - npc.x, resolved.z - npc.z);
              npc.x = resolved.x;
              npc.z = resolved.z;

              for (let j = 0; j < npcSoldiers.length; j++) {
                if (i === j) continue;
                const other = npcSoldiers[j];
                const odx = npc.x - other.x;
                const odz = npc.z - other.z;
                const oDist = Math.hypot(odx, odz);
                const minSep = other.status === 'dead' ? 0.72 : 0.66;
                if (oDist < minSep && oDist > 0.001) {
                  const push = (minSep - oDist) * 0.75;
                  const pushed = resolveNpcWorldCollision(
                    world,
                    npc.x,
                    npc.z,
                    npc.x + (odx / oDist) * push,
                    npc.z + (odz / oDist) * push,
                    npc.y,
                    0.36,
                    0.95,
                    0.05,
                    0.34,
                    0.42
                  );
                  npc.x = pushed.x;
                  npc.z = pushed.z;
                }
              }

              npc.crawlBloodAccum += moved + clampedDt * 0.04;
              if (npc.crawlBloodAccum >= 0.26) {
                npc.crawlBloodAccum = 0;
                spawnGroundBloodSmear(npc.x, npc.z, 0.21 + Math.random() * 0.10);
              }

              const targetYaw = Math.atan2(dirX, dirZ);
              let diff = targetYaw - npc.yaw;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              npc.yaw += diff * (1 - Math.exp(-4.8 * clampedDt));
            }

            // Heavy bleeding while dragging -> die right there on the mud when blood runs out
            const activeBleed = Math.max(1.8, npc.bleedRate) * (0.85 + 0.35 * pullEffort);
            npc.hp = Math.max(0, npc.hp - activeBleed * clampedDt);
            npc.agonyGroanTimer -= clampedDt;
            if (npc.agonyGroanTimer <= 0) {
              npc.agonyGroanTimer = 2.0 + Math.random() * 1.8;
              const dPlayer = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);
              if (dPlayer < 16 && !audio.hasNpcAgonyBreathSample()) {
                audio.playNpcAgonyGasp(dPlayer, false, { x: npc.x, y: npc.y + 0.25, z: npc.z });
              }
            }
            if (npc.hp <= 0) {
              enterDeadState(npc, 'crawling', npc.fatalZone ?? 'leftLeg', dirX, dirZ, 0);
              const dPlayer = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);
              if (dPlayer < 16 && !audio.hasNpcAgonyBreathSample()) {
                audio.playNpcAgonyGasp(dPlayer, true, { x: npc.x, y: npc.y + 0.25, z: npc.z });
              }
              audio.playLanding(2.4, { x: npc.x, y: npc.y, z: npc.z });
            }
          }
        } else if (npc.isRemotePlayer) {
          const tx = npc.remoteTargetX ?? npc.x;
          const ty = npc.remoteTargetY ?? npc.y;
          const tz = npc.remoteTargetZ ?? npc.z;
          const tYaw = npc.remoteTargetYaw ?? npc.yaw;
          const tPitch = npc.remoteTargetAimPitch ?? npc.aimPitch;
          const snapDist = Math.hypot(tx - npc.x, tz - npc.z);
          if (snapDist > 4.5) {
            npc.x = tx;
            npc.y = ty;
            npc.z = tz;
            npc.yaw = tYaw;
            npc.aimPitch = tPitch;
          } else {
            const posAlpha = 1 - Math.exp(-26 * clampedDt);
            npc.x += (tx - npc.x) * posAlpha;
            npc.y += (ty - npc.y) * posAlpha;
            npc.z += (tz - npc.z) * posAlpha;
            let yDiff = tYaw - npc.yaw;
            while (yDiff > Math.PI) yDiff -= Math.PI * 2;
            while (yDiff < -Math.PI) yDiff += Math.PI * 2;
            npc.yaw += yDiff * posAlpha;
            npc.aimPitch += (tPitch - npc.aimPitch) * posAlpha;
          }
          npcSpeed = npc.remoteSpeedMs ?? Math.hypot(npc.x - prevNpcX, npc.z - prevNpcZ) / Math.max(0.001, clampedDt);
          npc.grounded = !npc.remoteIsAirborne;
          const isProneState = Boolean(npc.remoteIsProne || (npc.remoteProneBlend ?? 0) > 0.25);
          if (npcSpeed > 0.18) {
            const rate = isProneState ? 4.4 : npcSpeed > 4.5 ? 2.8 : 2.55;
            npc.stridePhase += Math.max(0.6, npcSpeed) * rate * clampedDt;
            npc.crawlPhase = npc.stridePhase;
          }
        } else {
          // Active combat & patrol AI (Staggered LOS raycasts + scratch vectors for zero-GC mobile performance)
          let threatPos: Vector3 | null = null;
          const npcEye = _aiEye.set(npc.x, npc.y + (npc.crouching ? 1.05 : 1.48), npc.z);
          npc.losCheckTimer -= clampedDt;

          const isInDarkArea = nightModeActive || inDarkTunnel;
          const fogDens = scene.fogDensity ?? 0.0225;
          const playerShotRecent = playerGunshotRevealTimer > 0;
          let maxVisDist: number;
          if (playerShotRecent) {
            // Gunfire flash/sound cuts through the mist so enemies can pinpoint the shooter at long range
            maxVisDist = inDarkTunnel ? 14 : nightModeActive ? 26 : 38;
          } else {
            // In mist/fog, friend-or-foe identification drops sharply with distance & crouching unless flashlight is on
            const fogBaseDist = inDarkTunnel
              ? 4.2
              : nightModeActive
                ? 8.5
                : Math.max(13.0, 21.5 - Math.max(0, fogDens - 0.020) * 420);
            const flashDist = playerState.flashlightOn
              ? inDarkTunnel
                ? 15
                : nightModeActive
                  ? 24
                  : 26
              : 0;
            const crouchMul = playerState.isProne ? 0.56 : playerState.isCrouching ? 0.78 : 1.0;
            maxVisDist = Math.max(fogBaseDist * crouchMul, flashDist);
          }

          const pRightX = Math.cos(playerState.yaw);
          const pRightZ = -Math.sin(playerState.yaw);
          const pFwdX = Math.sin(playerState.yaw);
          const pFwdZ = Math.cos(playerState.yaw);
          const pPeekLat = playerState.leanValue * (playerState.isProne ? 0.80 : 0.42);
          const pPeekFwd = playerState.isProne ? Math.abs(playerState.leanValue) * 0.17 : 0;
          const pTargetX = playerState.x + pRightX * pPeekLat + pFwdX * pPeekFwd;
          const pTargetZ = playerState.z + pRightZ * pPeekLat + pFwdZ * pPeekFwd;
          const pSightY =
            playerState.y + (playerState.isProne ? 0.38 : playerState.isCrouching ? 0.78 : 1.32);
          const pAimY =
            playerState.y + (playerState.isProne ? 0.38 : playerState.isCrouching ? 0.90 : 1.46);

          if (npc.losCheckTimer <= 0) {
            const stepDt = 0.14;
            npc.losCheckTimer = 0.13 + Math.random() * 0.04;
            const wasTrackingPlayer = npc.cachedThreatNpcIdx === -1;
            npc.cachedThreatNpcIdx = -2;

            const hasLineOfSight = (target: Vector3): boolean => {
              target.subtractToRef(npcEye, _aiDelta);
              const d = _aiDelta.length();
              if (d < 0.4) return true;
              _aiDelta.scaleInPlace(1 / d);
              const hitDist = world.raycast(npcEye, _aiDelta, d - 0.35);
              return hitDist === null || hitDist >= d - 0.45;
            };

            let spottedThisTick = false;
            if (!playerState.isDead) {
              _aiTgt.set(pTargetX, pSightY, pTargetZ);
              const d = Vector3.Distance(npcEye, _aiTgt);
              const toDx = _aiTgt.x - npc.x;
              const toDz = _aiTgt.z - npc.z;
              const toHoriz = Math.hypot(toDx, toDz);
              const facingDot =
                toHoriz > 0.05
                  ? (Math.sin(npc.yaw) * toDx + Math.cos(npc.yaw) * toDz) / toHoriz
                  : 1;
              // Human vision cone: ~130 deg when patrolling, ~164 deg when alert; NEVER sees behind back!
              const minFovDot =
                npc.alertTimer > 0 || wasTrackingPlayer ? 0.14 : 0.42;
              const loudRearBump =
                d < 1.65 &&
                !playerState.isCrouching &&
                !playerState.isProne &&
                playerState.speedMs > 2.2;

              if ((facingDot >= minFovDot || loudRearBump) && d < maxVisDist && hasLineOfSight(_aiTgt)) {
                spottedThisTick = true;
                let exposureRate =
                  d < 5.5
                    ? 2.85
                    : d < 11.5
                      ? 1.48
                      : d < 18.0
                        ? 0.88
                        : 0.54;
                if (facingDot < 0.60 && !loudRearBump) exposureRate *= 0.62;
                else if (facingDot > 0.85) exposureRate *= 1.15;
                if (playerState.isProne) exposureRate *= 0.42;
                else if (playerState.isCrouching) exposureRate *= 0.65;
                if (isInDarkArea) exposureRate *= playerState.flashlightOn ? 1.65 : 0.72;
                if (playerShotRecent) exposureRate *= 2.75;
                if (npc.knowsPlayerPos || wasTrackingPlayer) exposureRate *= 2.25;

                const prevExp = npc.sightExposure;
                npc.sightExposure = Math.min(1, npc.sightExposure + exposureRate * stepDt);

                if (npc.sightExposure >= 1.0) {
                  _aiBestThreat.copyFrom(_aiTgt);
                  threatPos = _aiBestThreat;
                  npc.cachedThreatNpcIdx = -1;
                  npc.lastThreatX = pTargetX;
                  npc.lastThreatY = pAimY;
                  npc.lastThreatZ = pTargetZ;
                  npc.knowsPlayerPos = true;
                  npc.suspicionLookTimer = 0;
                  npc.suppressTimer = 4.6 + Math.random() * 2.8;
                  npc.alertTimer = Math.max(npc.alertTimer, 16.5 + Math.random() * 5.5);
                  if (prevExp < 1.0 && !wasTrackingPlayer) {
                    // Brief human trigger-confirmation reaction beat upon first positive ID
                    npc.fireCooldown = Math.max(npc.fireCooldown, 0.24 + Math.random() * 0.22);
                  }
                } else if (npc.sightExposure >= 0.40) {
                  // Unsure silhouette in the mist -> peer/turn toward movement before identifying friend or foe
                  npc.lastThreatX = pTargetX;
                  npc.lastThreatY = pAimY;
                  npc.lastThreatZ = pTargetZ;
                  npc.suspicionLookTimer = Math.max(npc.suspicionLookTimer, 0.85);
                }
              }
            }
            if (!spottedThisTick) {
              npc.sightExposure = Math.max(0, npc.sightExposure - stepDt * 0.45);
            }
          } else if (npc.cachedThreatNpcIdx === -1 && !playerState.isDead) {
            _aiBestThreat.set(pTargetX, pSightY, pTargetZ);
            if (Vector3.Distance(npcEye, _aiBestThreat) < maxVisDist + 2.5) {
              threatPos = _aiBestThreat;
            } else {
              npc.cachedThreatNpcIdx = -2;
            }
          } else if (npc.cachedThreatNpcIdx >= 0 && npc.cachedThreatNpcIdx < npcSoldiers.length) {
            const other = npcSoldiers[npc.cachedThreatNpcIdx];
            if (other.status === 'active') {
              _aiBestThreat.set(other.x, other.y + (other.crouching ? 0.85 : 1.28), other.z);
              if (Vector3.Distance(npcEye, _aiBestThreat) < 46) threatPos = _aiBestThreat;
            } else {
              npc.cachedThreatNpcIdx = -2;
            }
          }

          const triggerNpcReload = (forceCover: boolean) => {
            if (npc.reloadTimer > 0 || npc.weaponDropState) return;
            const isAk = npc.weaponId === 'ak';
            npc.reloadDuration = isAk ? 2.85 : 2.05;
            npc.reloadTimer = npc.reloadDuration;
            npc.burstRemaining = 0;
            npc.fireCooldown = npc.reloadDuration + 0.22;
            if (forceCover && !npc.forcedCrouch) {
              npc.crouching = true;
              npc.coverTimer = npc.reloadDuration + 0.35;
            }
            const rdx = playerState.x - npc.x;
            const rdy =
              playerState.y +
              (playerState.isProne ? 0.34 : playerState.isCrouching ? 0.90 : 1.50) -
              (npc.y + 1.15);
            const rdz = playerState.z - npc.z;
            const rDist = Math.hypot(rdx, rdy, rdz);
            if (!playerState.isDead && rDist <= 22) {
              let rOccluded = false;
              if (rDist > 1.2) {
                _aiMuzzleOrigin.set(npc.x, npc.y + 1.15, npc.z);
                _aiClearanceDir.set(rdx / rDist, rdy / rDist, rdz / rDist);
                const rHit = world.raycast(_aiMuzzleOrigin, _aiClearanceDir, rDist - 0.35);
                rOccluded = rHit !== null;
              }
              audio.playNpcReload(
                isAk ? 'ak' : 'glock',
                { x: npc.x, y: npc.y + 1.12, z: npc.z },
                rDist,
                rOccluded
              );
            }
          };

          const getMuzzleObstacleDist = (aimTarget: Vector3): { hitDist: number | null; targetDist: number } => {
            const fwdX = Math.sin(npc.yaw);
            const fwdZ = Math.cos(npc.yaw);
            const eyeH = npc.crouching ? 1.02 : 1.44;
            _aiMuzzleOrigin.set(npc.x + fwdX * 0.45, npc.y + eyeH - 0.12, npc.z + fwdZ * 0.45);
            aimTarget.subtractToRef(_aiMuzzleOrigin, _aiClearanceDir);
            const targetDist = _aiClearanceDir.length();
            if (targetDist <= 0.35) return { hitDist: null, targetDist };
            _aiClearanceDir.scaleInPlace(1 / targetDist);
            const hitDist = world.raycast(_aiMuzzleOrigin, _aiClearanceDir, targetDist);
            return { hitDist, targetDist };
          };

          if (threatPos) {
            const dx = threatPos.x - npc.x;
            const dz = threatPos.z - npc.z;
            const flatDist = Math.max(0.1, Math.hypot(dx, dz));
            const targetYaw = Math.atan2(dx, dz);
            let diff = targetYaw - npc.yaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            npc.yaw += diff * (1 - Math.exp(-9 * clampedDt));

            const dy = threatPos.y - npcEye.y;
            const targetPitch = Math.max(-0.45, Math.min(0.45, -Math.atan2(dy, flatDist)));
            npc.aimPitch += (targetPitch - npc.aimPitch) * (1 - Math.exp(-8 * clampedDt));

            npc.coverTimer -= clampedDt;
            if (npc.coverTimer <= 0 && npc.reloadTimer <= 0) {
              npc.crouching = npc.forcedCrouch ? true : !npc.crouching;
              npc.coverTimer = npc.crouching ? 1.15 + Math.random() * 0.9 : 1.55 + Math.random() * 1.1;
            }

            if (npc.reloadTimer <= 0 && npc.ammo <= 0) {
              triggerNpcReload(true);
            } else if (
              npc.reloadTimer <= 0 &&
              Math.abs(diff) < 0.35 &&
              npc.fireCooldown <= 0 &&
              !npc.weaponDropState &&
              npc.severedParts.leftArm === 'none' &&
              npc.severedParts.rightArm === 'none'
            ) {
              const { hitDist, targetDist } = getMuzzleObstacleDist(threatPos);
              if (hitDist !== null && hitDist < targetDist - 0.65) {
                // Barrel is blocked by sandbag or wall -> stand up to clear cover, or hold fire until LOS refreshes
                if (npc.crouching && !npc.forcedCrouch && hitDist < 2.4) {
                  npc.crouching = false;
                  npc.coverTimer = 1.45;
                  npc.fireCooldown = 0.22;
                } else {
                  npc.burstRemaining = 0;
                  npc.fireCooldown = 0.18;
                  npc.cachedThreatNpcIdx = -2;
                }
              } else {
                if (npc.burstRemaining <= 0) {
                  npc.burstRemaining =
                    npc.weaponId === 'ak'
                      ? 3 + Math.floor(Math.random() * 4)
                      : 3 + Math.floor(Math.random() * 3);
                }
                fireNpcBullet(npc, threatPos, playerState, npc.cachedThreatNpcIdx === -1 ? 'scare_los' : 'normal');
                npc.ammo = Math.max(0, npc.ammo - 1);
                npc.burstRemaining -= 1;
                if (npc.ammo <= 0) {
                  triggerNpcReload(true);
                } else {
                  npc.fireCooldown =
                    npc.burstRemaining > 0
                      ? npc.weaponId === 'ak'
                        ? 0.10 + Math.random() * 0.05
                        : 0.15 + Math.random() * 0.06
                      : 0.95 + Math.random() * 1.25;
                }
              }
            }
          } else if (npc.alertTimer > 0) {
            npc.coverTimer -= clampedDt;
            if (npc.coverTimer <= 0 && npc.reloadTimer <= 0) {
              npc.crouching = npc.forcedCrouch ? true : !npc.crouching;
              npc.coverTimer = npc.crouching ? 1.6 + Math.random() * 1.4 : 1.1 + Math.random() * 1.0;
            }
            const dx = npc.lastThreatX - npc.x;
            const dz = npc.lastThreatZ - npc.z;
            const flatDist = Math.hypot(dx, dz);
            let yawDiff = 0;
            if (flatDist > 0.5) {
              const targetYaw = Math.atan2(dx, dz);
              yawDiff = targetYaw - npc.yaw;
              while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
              while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
              npc.yaw += yawDiff * (1 - Math.exp(-6.5 * clampedDt));
            }
            if (npc.knowsPlayerPos && !playerState.isDead && flatDist > 2.2 && flatDist < 50) {
              _aiSuppressTarget.set(npc.lastThreatX, npc.lastThreatY + 0.24, npc.lastThreatZ);
              const dy = _aiSuppressTarget.y - npcEye.y;
              const targetPitch = Math.max(-0.45, Math.min(0.45, -Math.atan2(dy, Math.max(0.2, flatDist))));
              npc.aimPitch += (targetPitch - npc.aimPitch) * (1 - Math.exp(-7 * clampedDt));

              if (npc.reloadTimer <= 0 && npc.ammo <= 0) {
                triggerNpcReload(true);
              } else if (npc.suppressTimer > 0) {
                // Active war suppression on the player's last-seen cover, stopping if an intermediate wall blocks fire
                if (
                  npc.reloadTimer <= 0 &&
                  Math.abs(yawDiff) < 0.30 &&
                  npc.fireCooldown <= 0 &&
                  !npc.weaponDropState &&
                  npc.severedParts.leftArm === 'none' &&
                  npc.severedParts.rightArm === 'none'
                ) {
                  const { hitDist, targetDist } = getMuzzleObstacleDist(_aiSuppressTarget);
                  const coverCutoff = Math.max(2.6, targetDist - 2.6);
                  if (hitDist !== null && hitDist < coverCutoff) {
                    if (npc.crouching && !npc.forcedCrouch && hitDist < 2.2) {
                      npc.crouching = false;
                      npc.coverTimer = 1.35;
                      npc.fireCooldown = 0.26;
                    } else {
                      npc.burstRemaining = 0;
                      npc.fireCooldown = 0.38;
                    }
                  } else {
                    if (npc.burstRemaining <= 0) {
                      npc.burstRemaining =
                        npc.weaponId === 'ak'
                          ? 2 + Math.floor(Math.random() * 3)
                          : 2 + Math.floor(Math.random() * 2);
                    }
                    fireNpcBullet(npc, _aiSuppressTarget, playerState, 'suppress_memory');
                    npc.ammo = Math.max(0, npc.ammo - 1);
                    npc.burstRemaining -= 1;
                    if (npc.ammo <= 0) {
                      triggerNpcReload(true);
                    } else {
                      npc.fireCooldown =
                        npc.burstRemaining > 0
                          ? npc.weaponId === 'ak'
                            ? 0.13 + Math.random() * 0.05
                            : 0.19 + Math.random() * 0.07
                          : 1.25 + Math.random() * 1.55;
                    }
                  }
                }
              } else {
                // Suppressive bursts ended -> hold angle in cover (overwatch), tactical reload if low, wait for player to peek
                if (npc.reloadTimer <= 0 && npc.ammo <= Math.floor(npc.maxAmmo * 0.35)) {
                  triggerNpcReload(true);
                }
              }
            } else {
              npc.aimPitch *= 1 - Math.exp(-5 * clampedDt);
            }
            headScan = Math.sin(elapsedSec * 1.9 + npc.phaseOffset) * 0.34;
          } else {
            if (npc.reloadTimer <= 0 && npc.ammo <= Math.floor(npc.maxAmmo * 0.45)) {
              triggerNpcReload(false);
            }
            npc.aimPitch *= 1 - Math.exp(-6 * clampedDt);
            const distToPlayer = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);

            if (npc.suspicionLookTimer > 0) {
              // Pause patrol and turn slowly to squint at unconfirmed silhouette in fog without opening fire yet
              const sdx = npc.lastThreatX - npc.x;
              const sdz = npc.lastThreatZ - npc.z;
              if (Math.hypot(sdx, sdz) > 0.4) {
                const targetYaw = Math.atan2(sdx, sdz);
                let diff = targetYaw - npc.yaw;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                npc.yaw += diff * (1 - Math.exp(-4.2 * clampedDt));
              }
              headScan = Math.sin(elapsedSec * 1.6 + npc.phaseOffset) * 0.14;
            } else if (npc.pauseTimer > 0) {
              npc.pauseTimer -= clampedDt;
              headScan = Math.sin(elapsedSec * 0.95 + npc.phaseOffset) * 0.32;
            } else if (distToPlayer < 1.15) {
              headScan = Math.sin(elapsedSec * 1.1 + npc.phaseOffset) * 0.18;
            } else {
              npc.crouching = npc.forcedCrouch ? true : false;
              const [tx, tz] = npc.waypoints[npc.waypointIdx];
              const dx = tx - npc.x;
              const dz = tz - npc.z;
              const dist = Math.hypot(dx, dz);

              if (dist < 0.38) {
                npc.waypointIdx = (npc.waypointIdx + 1) % npc.waypoints.length;
                npc.pauseTimer = 1.5 + Math.random() * 1.4;
                npc.crouching = npc.forcedCrouch ? true : Math.random() > 0.42;
              } else {
                npcSpeed = npc.forcedCrouch ? 1.18 : npc.team === 'enemy' ? 1.85 : 1.72;
                const step = Math.min(dist, npcSpeed * clampedDt);
                const rawNextX = npc.x + (dx / dist) * step;
                const rawNextZ = npc.z + (dz / dist) * step;

                const worldResolved = resolveNpcWorldCollision(
                  world,
                  npc.x,
                  npc.z,
                  rawNextX,
                  rawNextZ,
                  npc.y,
                  NPC_RADIUS,
                  npc.forcedCrouch ? 1.05 : NPC_HEIGHT
                );
                npc.x = worldResolved.x;
                npc.z = worldResolved.z;

                const targetYaw = Math.atan2(dx, dz);
                let diff = targetYaw - npc.yaw;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                npc.yaw += diff * (1 - Math.exp(-8 * clampedDt));

                npc.stridePhase += npcSpeed * 2.55 * clampedDt;
              }
            }
          }

          // Enforce player & inter-NPC spacing AND re-clamp against world walls for all active NPCs
          const pdx = npc.x - playerState.x;
          const pdz = npc.z - playerState.z;
          const pDist = Math.hypot(pdx, pdz);
          const minPlayerDist = NPC_RADIUS + 0.44;
          if (pDist < minPlayerDist && pDist > 0.001) {
            const push = minPlayerDist - pDist;
            const pushed = resolveNpcWorldCollision(
              world,
              npc.x,
              npc.z,
              npc.x + (pdx / pDist) * push,
              npc.z + (pdz / pDist) * push,
              npc.y,
              NPC_RADIUS,
              npc.forcedCrouch ? 1.05 : NPC_HEIGHT
            );
            npc.x = pushed.x;
            npc.z = pushed.z;
          }

          for (let j = 0; j < npcSoldiers.length; j++) {
            if (i === j || npcSoldiers[j].status !== 'active') continue;
            const other = npcSoldiers[j];
            const odx = npc.x - other.x;
            const odz = npc.z - other.z;
            const oDist = Math.hypot(odx, odz);
            const minNpcDist = NPC_RADIUS * 2.15;
            if (oDist < minNpcDist && oDist > 0.001) {
              const push = (minNpcDist - oDist) * 0.5;
              const pushed = resolveNpcWorldCollision(
                world,
                npc.x,
                npc.z,
                npc.x + (odx / oDist) * push,
                npc.z + (odz / oDist) * push,
                npc.y,
                NPC_RADIUS,
                npc.forcedCrouch ? 1.05 : NPC_HEIGHT
              );
              npc.x = pushed.x;
              npc.z = pushed.z;
            }
          }
        }

        // Apply Newtonian vertical gravity + inclined-plane mud friction ONLY for non-Havok, non-remote-active NPCs
        if (!npc.settledDead && !npc.ragdoll && !(npc.isRemotePlayer && npc.status === 'active')) {
          applyNpcGravityAndSlopePhysics(npc, world, clampedDt, audio);
        }

        if (npc.status === 'active') {
          const invFrameDt = clampedDt > 1e-4 ? 1 / clampedDt : 0;
          npc.moveVelX = (npc.x - prevNpcX) * invFrameDt;
          npc.moveVelY = (npc.y - prevNpcY) * invFrameDt;
          npc.moveVelZ = (npc.z - prevNpcZ) * invFrameDt;
        } else {
          npc.moveVelX = 0;
          npc.moveVelY = 0;
          npc.moveVelZ = 0;
        }

        // Synchronized 3D spatial footsteps for moving active NPCs (soft & muffled from afar/behind walls)
        if (npc.status === 'active' && npc.grounded && npcSpeed > 0.25) {
          const curStrideSin = Math.sin(npc.stridePhase);
          if (
            (npc.prevStrideSin < 0 && curStrideSin >= 0) ||
            (npc.prevStrideSin > 0 && curStrideSin <= 0)
          ) {
            const isLeftStep = curStrideSin < 0;
            const sdx = playerState.x - npc.x;
            const sdy =
              playerState.y +
              (playerState.isProne ? 0.34 : playerState.isCrouching ? 0.9 : 1.5) -
              (npc.y + 0.16);
            const sdz = playerState.z - npc.z;
            const stepDistM = Math.hypot(sdx, sdy, sdz);
            if (!playerState.isDead && stepDistM <= 28) {
              let occluded = false;
              if (stepDistM > 1.2) {
                _npcStepOrigin.set(npc.x, npc.y + 0.22, npc.z);
                _npcStepDir.set(sdx / stepDistM, sdy / stepDistM, sdz / stepDistM);
                const hit = world.raycast(_npcStepOrigin, _npcStepDir, stepDistM - 0.35);
                occluded = hit !== null;
              }
              const surface = world.isOnDuckboard(npc.x, npc.z) && npc.y < -0.95 ? 'wood' : 'mud';
              audio.playNpcFootstep({
                worldPos: { x: npc.x, y: npc.y + 0.08, z: npc.z },
                distanceM: stepDistM,
                speedMs: npcSpeed,
                isLeft: isLeftStep,
                surface,
                occluded,
                crouching: npc.crouching,
              });
            }
          }
          npc.prevStrideSin = curStrideSin;
        }

        if (!npc.settledDead && !npc.ragdoll) {
          const flinchStrength = npc.flinchTimer > 0 ? npc.flinchTimer / 0.34 : 0;
          const remoteProneB = npc.isRemotePlayer ? (npc.remoteProneBlend ?? 0) : 0;
          if (npc.isRemotePlayer && npc.status === 'active' && remoteProneB > 0.04) {
            const remoteBodyProxy: PlayerBodyState = {
              x: npc.x,
              y: npc.y,
              z: npc.z,
              yaw: npc.yaw,
              pitch: npc.aimPitch,
              leanValue: npc.remoteLeanValue ?? 0,
              freeAimYaw: 0,
              freeAimPitch: 0,
              exertion: Math.min(1, npcSpeed / 5.5),
              suppression: 0,
              bleedIntensity: 0,
              isDead: false,
              deathElapsed: 0,
              yawRate: 0,
              pitchRate: 0,
              fwdSpeed: npc.remoteFwdSpeed ?? npcSpeed,
              strafeSpeed: npc.remoteStrafeSpeed ?? 0,
              accelFwd: 0,
              accelStrafe: 0,
              velY: 0,
              landingImpulse: 0,
              speedMs: npcSpeed,
              stridePhase: npc.stridePhase,
              flashlightOn: Boolean(npc.remoteFlashlightOn),
              isCrouching: npc.crouching,
              isProne: Boolean(npc.remoteIsProne),
              isCrawling: Boolean(npc.remoteIsCrawling),
              proneBlend: remoteProneB,
              crawlDirFwd: (npc.remoteFwdSpeed ?? 0) >= 0 ? 1 : -1,
              crawlDirStrafe: Math.max(-1, Math.min(1, (npc.remoteStrafeSpeed ?? 0) / 1.2)),
              isSliding: Boolean(npc.remoteIsSliding),
              isAirborne: Boolean(npc.remoteIsAirborne),
              isAiming: Boolean(npc.remoteIsAiming),
            };
            posePlayerFullBody(npc.instance, remoteBodyProxy, npc.yaw, world, elapsedSec);
          } else {
            npc.instance.root.position.set(npc.x, npc.y, npc.z);
            if (!npc.instance.root.rotationQuaternion) {
              npc.instance.root.rotationQuaternion = new Quaternion();
            }
            Quaternion.FromEulerAnglesToRef(0, npc.yaw, 0, npc.instance.root.rotationQuaternion);

            animateSoldierPose(
              npc.instance,
              clampedDt,
              npcSpeed,
              npc.stridePhase,
              npc.crawlPhase,
              npc.crouching,
              Boolean(npc.isRemotePlayer && npc.remoteIsSliding),
              Boolean(npc.isRemotePlayer && npc.remoteIsAirborne),
              npc.isRemotePlayer ? (npc.remoteLeanValue ?? 0) : 0,
              elapsedSec,
              headScan,
              npc.aimPitch,
              flinchStrength,
              npc.recoilKick,
              npc.status,
              npc.deathDir,
              npc.phaseOffset,
              npc.injuredSide,
              {
                deathProgress: npc.deathProgress,
                fallPitchDir: npc.fallPitchDir,
                deathStyle: npc.deathStyle,
                deadSeed: npc.deadSeed,
                deathEndYaw: npc.deathEndYaw,
                deathStartPitch: npc.deathStartPitch,
                deathStartYaw: npc.deathStartYaw,
                deathStartRoll: npc.deathStartRoll,
                deathStartHipDropM: npc.deathStartHipDropM,
                severedParts: npc.severedParts,
                headOffP: npc.hitHeadOffP,
                headOffR: npc.hitHeadOffR,
                torsoOffP: npc.hitTorsoOffP,
                torsoOffR: npc.hitTorsoOffR,
                limbOffL: npc.hitLimbOffL,
                limbOffR: npc.hitLimbOffR,
                agonyIntensity: Math.max(0.24, Math.min(1, npc.hp / 22)),
                deathStartCrouchBlend: npc.deathStartCrouchBlend,
                fwdSpeed: npc.isRemotePlayer ? npc.remoteFwdSpeed : undefined,
                strafeSpeed: npc.isRemotePlayer ? npc.remoteStrafeSpeed : undefined,
              }
            );
          }

          // Enforce floor & wall collision across live skeleton bones when fallback kinematics run
          if (!(npc.isRemotePlayer && npc.status === 'active')) {
            conformNpcToTerrainAndWalls(npc, world);
          }
          if (npc.status === 'dead' || npc.status === 'downed' || npc.status === 'crawling') {
            conformDeadLegsToGround(npc, world);
            solveDeadRagdollArms(npc, world, elapsedSec);
          } else if (ragdollPhysics && npc.instance.isRigged && npc.instance.ragdollCalibration) {
            npc.latestPreDeathState = ragdollPhysics.capturePreDeathSnapshot(
              buildRagdollSkeletonNodes(npc.instance),
              npc.instance.ragdollCalibration,
              npc.preDeathBuf,
              clampedDt,
              _ragLocomotionTmp.set(npc.moveVelX, npc.moveVelY, npc.moveVelZ)
            );
          }

          if (npc.instance.downBlend >= 0.78 && (npc.status !== 'dead' || npc.deathProgress >= 0.74)) {
            if (npc.pendingHeadGore) {
              npc.pendingHeadGore = false;
              spawnHeadshotGore(npc);
            } else if (npc.status === 'dead') {
              ensureBloodPool(npc, npc.fatalZone === 'head' ? 0.98 : npc.diedFromAgony ? 0.90 : 0.76);
            } else if (npc.status === 'downed') {
              const bleedFrac = 1 - Math.max(0, Math.min(1, npc.hp / 28));
              ensureBloodPool(npc, 0.44 + bleedFrac * 0.42);
            }
          }
        }

          // Physical weapon drop & terrain/NPC clearance for enemy weapons
          const held = npc.instance.heldWeapon;
          const db = npc.instance.downBlend;
          const armDisabled =
            npc.severedParts.leftArm !== 'none' || npc.severedParts.rightArm !== 'none';
          const shouldDropWeapon = npc.status !== 'active' || db > 0.05 || armDisabled;

          if (held && shouldDropWeapon) {
            npc.instance.root.computeWorldMatrix(true);
            if (!npc.weaponDropState) {
              const handPos = npc.instance.joints.rightHand
                ? npc.instance.joints.rightHand.absolutePosition
                : held.root.position;
              const rgtX = Math.cos(npc.yaw);
              const rgtZ = -Math.sin(npc.yaw);
              const sideThrow = 0.62 + npc.deadSeed * 0.42;
              npc.weaponDropState = {
                x: handPos.x + rgtX * 0.16,
                y: Math.max(world.getGroundHeight(handPos.x, handPos.z) + 0.14, handPos.y),
                z: handPos.z + rgtZ * 0.16,
                vx: rgtX * sideThrow + npc.fallVelX * 0.35,
                vy: 0.48,
                vz: rgtZ * sideThrow + npc.fallVelZ * 0.35,
                yaw: npc.yaw + 0.52 + npc.deadSeed * 0.6,
                pitch: 0.12,
                roll: 0.28,
                settled: false,
              };
            }

            const wd = npc.weaponDropState;
            if (!wd.settled) {
              wd.vy -= 9.8 * clampedDt;
              const nextWx = wd.x + wd.vx * clampedDt;
              const nextWz = wd.z + wd.vz * clampedDt;
              const resolvedW = resolveNpcWorldCollision(
                world,
                wd.x,
                wd.z,
                nextWx,
                nextWz,
                wd.y,
                0.16,
                0.25,
                0.12,
                0.62,
                0.16
              );
              wd.x = resolvedW.x;
              wd.z = resolvedW.z;
              wd.y += wd.vy * clampedDt;
              wd.roll += (Math.PI / 2 - wd.roll) * (1 - Math.exp(-8 * clampedDt));
              wd.pitch *= Math.exp(-6 * clampedDt);

              // Keep dropped weapon clear of all NPC bodies so it never clips through torso/legs
              for (let k = 0; k < npcSoldiers.length; k++) {
                const other = npcSoldiers[k];
                const ddx = wd.x - other.x;
                const ddz = wd.z - other.z;
                const dd = Math.hypot(ddx, ddz);
                const minWeaponDist = k === i ? 0.44 : 0.38;
                if (dd < minWeaponDist && dd > 0.001) {
                  const push = minWeaponDist - dd;
                  const pushedW = resolveNpcWorldCollision(
                    world,
                    wd.x,
                    wd.z,
                    wd.x + (ddx / dd) * push,
                    wd.z + (ddz / dd) * push,
                    wd.y,
                    0.15,
                    0.25,
                    0.08,
                    0.45,
                    0.16
                  );
                  wd.x = pushedW.x;
                  wd.z = pushedW.z;
                }
              }

              const floorY = getNpcFloorY(world, wd.x, wd.z, wd.y, 0.14) + 0.048;
              if (wd.y <= floorY) {
                wd.y = floorY;
                const wgx = (world.getGroundHeight(wd.x + 0.2, wd.z) - world.getGroundHeight(wd.x - 0.2, wd.z)) / 0.4;
                const wgz = (world.getGroundHeight(wd.x, wd.z + 0.2) - world.getGroundHeight(wd.x, wd.z - 0.2)) / 0.4;
                const wTan = Math.hypot(wgx, wgz);
                if (wd.vy < -0.75) {
                  wd.vy = -wd.vy * 0.24;
                  wd.vx *= 0.42;
                  wd.vz *= 0.42;
                } else if (wTan > 0.56) {
                  const sec = Math.sqrt(1 + wTan * wTan);
                  const aDown = Math.max(0.8, 9.81 * (wTan / sec - 0.38 / sec));
                  wd.vx += (-wgx / wTan) * aDown * clampedDt;
                  wd.vz += (-wgz / wTan) * aDown * clampedDt;
                  wd.vy = 0;
                } else {
                  wd.vy = 0;
                  wd.vx = 0;
                  wd.vz = 0;
                  wd.roll = Math.PI / 2;
                  wd.pitch = 0;
                  wd.settled = true;
                }
              }
            }

            // Align resting weapon with terrain surface normal so it sits flat on mud/craters
            held.root.position.set(wd.x, wd.y, wd.z);
            if (!held.root.rotationQuaternion) held.root.rotationQuaternion = new Quaternion();
            const wgL = world.getGroundHeight(wd.x - 0.14, wd.z);
            const wgR = world.getGroundHeight(wd.x + 0.14, wd.z);
            const wgB = world.getGroundHeight(wd.x, wd.z - 0.14);
            const wgF = world.getGroundHeight(wd.x, wd.z + 0.14);
            _wepNormal.set(wgL - wgR, 0.28, wgB - wgF).normalize();
            Quaternion.FromUnitVectorsToRef(_UNIT_UP, _wepNormal, _wepSlopeQ);
            Quaternion.FromEulerAnglesToRef(wd.pitch, wd.yaw, wd.roll, _wepLocalQ);
            _wepSlopeQ.multiplyToRef(_wepLocalQ, held.root.rotationQuaternion);
            npc.flashlight.intensity = 0;
            npc.flashlightLens.isVisible = false;
            if (npc.instance.leftFlashlight) {
              for (let m = 0; m < npc.instance.leftFlashlight.meshes.length; m++) {
                npc.instance.leftFlashlight.meshes[m].isVisible = false;
              }
            }
          } else if (held && npc.instance.joints.rightIK && npc.instance.joints.leftIK) {
            npc.instance.root.computeWorldMatrix(true);
            npc.instance.joints.rightIK.arm.computeWorldMatrix(true);
            npc.instance.joints.leftIK.arm.computeWorldMatrix(true);
            const rArmAbs = npc.instance.joints.rightIK.arm.absolutePosition;
            const lArmAbs = npc.instance.joints.leftIK.arm.absolutePosition;

            const sinY = Math.sin(npc.yaw);
            const cosY = Math.cos(npc.yaw);
            const crouchH = npc.instance.crouchBlend * 0.35;
            const recoilZ = npc.recoilKick * 0.045;
            const gaitBob = npcSpeed > 0.2 ? Math.abs(Math.sin(npc.stridePhase)) * 0.025 : 0;

            const isRifle = held.weaponId !== 'glock';
            const isAkOnly = held.weaponId === 'ak';
            const isSniperOnly = held.weaponId === 'sniper';
            const isShotgunOnly = held.weaponId === 'shotgun';
            const isGlockOnly = held.weaponId === 'glock';

            const remoteProneB = npc.isRemotePlayer ? Math.max(0, Math.min(1, npc.remoteProneBlend ?? 0)) : 0;
            const isAdsRemote = Boolean(npc.isRemotePlayer && npc.remoteIsAiming && remoteProneB < 0.3);

            const isReloadActive =
              npc.reloadTimer > 0 || Boolean(npc.isRemotePlayer && npc.remoteIsReloading);
            const localReloadFrac =
              npc.reloadTimer > 0
                ? Math.max(0, Math.min(1, 1 - npc.reloadTimer / Math.max(0.1, npc.reloadDuration)))
                : 0;
            const reloadFrac =
              npc.isRemotePlayer && npc.remoteIsReloading && (npc.remoteReloadFrac ?? 0) > 0.001
                ? Math.max(0, Math.min(1, npc.remoteReloadFrac ?? 0))
                : isReloadActive
                  ? localReloadFrac
                  : 0;
            const reloadEnv = isReloadActive ? Math.sin(reloadFrac * Math.PI) : 0;

            const mcBlend =
              !isReloadActive && npc.isRemotePlayer ? Math.max(0, Math.min(1, npc.remoteMagCheckBlend ?? 0)) : 0;
            const mcFrac = mcBlend > 0.001 ? Math.max(0, Math.min(1, npc.remoteReloadFrac ?? 0.5)) : 0;
            const inspBlend =
              !isReloadActive && mcBlend < 0.05 && npc.isRemotePlayer
                ? Math.max(0, Math.min(1, npc.remoteInspectBlend ?? 0))
                : 0;
            const spBlend =
              !isReloadActive && mcBlend < 0.05 && isGlockOnly && npc.isRemotePlayer
                ? Math.max(0, Math.min(1, npc.remoteSlidePullBlend ?? 0))
                : 0;
            const spPull = spBlend > 0.001 ? Math.max(0, Math.min(1, npc.remoteSlidePullFrac ?? 0)) : 0;

            const sniperBoltT =
              !isReloadActive && isSniperOnly && npc.isRemotePlayer && (npc.remoteSniperBoltTimer ?? -1) >= 0
                ? Math.max(0, Math.min(1, (npc.remoteSniperBoltTimer ?? 0) / 1.12))
                : -1;
            const shotgunPumpT =
              !isReloadActive && isShotgunOnly && npc.isRemotePlayer && (npc.remoteShotgunPumpTimer ?? -1) >= 0
                ? Math.max(0, Math.min(1, (npc.remoteShotgunPumpTimer ?? 0) / 0.62))
                : -1;

            const magSeatJolt =
              isReloadActive && !isShotgunOnly && reloadFrac > 0.52 && reloadFrac < 0.64
                ? Math.sin(((reloadFrac - 0.52) / 0.12) * Math.PI) * 0.025
                : 0;
            const boltJolt =
              isReloadActive && !isShotgunOnly && reloadFrac > 0.80 && reloadFrac < 0.92
                ? Math.sin(((reloadFrac - 0.80) / 0.12) * Math.PI) * 0.030
                : 0;

            const smooth01Npc = (a: number, b: number, v: number) => {
              const u = Math.max(0, Math.min(1, (v - a) / Math.max(1e-4, b - a)));
              return u * u * (3 - 2 * u);
            };
            const pulse01Npc = (a: number, b: number, v: number) => {
              if (v <= a || v >= b) return 0;
              return Math.sin(((v - a) / Math.max(1e-4, b - a)) * Math.PI);
            };

            const sideOff =
              (isRifle ? (isAdsRemote ? 0.058 : 0.076) : 0.068) -
              reloadEnv * 0.028 -
              inspBlend * 0.045 -
              spBlend * 0.02 +
              (npc.isRemotePlayer ? (npc.remoteLeanValue ?? 0) * 0.18 : 0);
            const fwdOff =
              (isRifle ? 0.22 : 0.32) -
              recoilZ -
              reloadEnv * 0.055 -
              boltJolt * 0.6 -
              inspBlend * 0.05 +
              remoteProneB * 0.14;
            const uprightGunY =
              npc.y +
              (isRifle ? (isAdsRemote ? 1.43 : 1.38) : isAdsRemote ? 1.44 : 1.39) -
              crouchH -
              gaitBob +
              reloadEnv * 0.04 +
              magSeatJolt +
              mcBlend * 0.035 +
              inspBlend * 0.05 +
              spBlend * 0.03;
            const proneGunY = (rArmAbs.y + lArmAbs.y) * 0.5 - 0.02 + reloadEnv * 0.03 + magSeatJolt;
            const gunY = uprightGunY + (proneGunY - uprightGunY) * remoteProneB;
            held.root.position.set(
              npc.x + cosY * sideOff + sinY * fwdOff,
              gunY,
              npc.z - sinY * sideOff + cosY * fwdOff
            );

            // Calculate weapon cant/yaw/pitch for reloads, mag checks, inspection & Glock slide pulls
            let cantYaw = 0;
            let cantPitch = 0;
            let cantRoll = 0;

            if (isReloadActive) {
              if (isShotgunOnly) {
                const shotgunCantW = smooth01Npc(0.03, 0.14, reloadFrac) * (1 - smooth01Npc(0.84, 0.98, reloadFrac));
                cantYaw = -0.34 * shotgunCantW;
                cantPitch = -0.36 * shotgunCantW;
                cantRoll = -0.92 * shotgunCantW;
              } else if (isSniperOnly) {
                const magSwapCant = smooth01Npc(0.04, 0.18, reloadFrac) * (1 - smooth01Npc(0.58, 0.70, reloadFrac));
                const boltPhaseCant = smooth01Npc(0.70, 0.78, reloadFrac) * (1 - smooth01Npc(0.92, 1.0, reloadFrac));
                cantYaw = -0.22 * magSwapCant - 0.14 * boltPhaseCant;
                cantPitch = -0.22 * magSwapCant - 0.06 * boltPhaseCant;
                cantRoll = 0.56 * magSwapCant - 0.34 * boltPhaseCant;
              } else if (isGlockOnly) {
                const magSwapCant = smooth01Npc(0.04, 0.16, reloadFrac) * (1 - smooth01Npc(0.80, 0.88, reloadFrac));
                const rackCant = smooth01Npc(0.84, 0.90, reloadFrac) * (1 - smooth01Npc(0.95, 1.0, reloadFrac));
                cantYaw = -0.20 * magSwapCant - 0.35 * rackCant;
                cantPitch = -0.26 * magSwapCant - 0.12 * rackCant;
                cantRoll = 0.54 * magSwapCant + 0.72 * rackCant;
              } else {
                // AK-74 reload cant
                cantYaw = -0.24 * reloadEnv;
                cantPitch = -0.24 * reloadEnv;
                cantRoll = 0.58 * reloadEnv;
              }
            } else if (mcBlend > 0.001) {
              const wMc = mcBlend * smooth01Npc(0.08, 0.45, mcFrac);
              cantYaw = 0.18 * wMc;
              cantPitch = -0.14 * wMc;
              cantRoll = (isGlockOnly ? -0.34 : -0.56) * wMc;
            } else if (spBlend > 0.001) {
              cantYaw = -0.62 * spBlend;
              cantPitch = -0.24 * spBlend;
              cantRoll = 1.08 * spBlend;
            } else if (inspBlend > 0.001) {
              const inspSway = Math.sin(elapsedSec * 1.45 + npc.phaseOffset) * 0.12;
              if (isGlockOnly) {
                cantYaw = (-0.64 + inspSway) * inspBlend;
                cantPitch = (-0.28 + Math.cos(elapsedSec * 1.1) * 0.08) * inspBlend;
                cantRoll = (1.12 + Math.sin(elapsedSec * 1.2) * 0.10) * inspBlend;
              } else {
                cantYaw = (-0.52 + inspSway) * inspBlend;
                cantPitch = (-0.16 + Math.cos(elapsedSec * 1.1) * 0.06) * inspBlend;
                cantRoll = (0.72 + Math.sin(elapsedSec * 1.2) * 0.08) * inspBlend;
              }
            } else if (sniperBoltT >= 0) {
              const boltCant = smooth01Npc(0.08, 0.24, sniperBoltT) * (1 - smooth01Npc(0.84, 1.0, sniperBoltT));
              cantYaw = -0.12 * boltCant;
              cantPitch = -0.05 * boltCant;
              cantRoll = -0.24 * boltCant;
            }

            const patrolSweep =
              nightModeActive && npc.cachedThreatNpcIdx === -2 && npc.alertTimer <= 0 && !npc.isRemotePlayer
                ? headScan * 0.55
                : 0;
            _npcAimDir
              .set(
                Math.sin(npc.yaw + patrolSweep - (isRifle ? 0.05 : 0.02) + cantYaw),
                -npc.aimPitch - 0.015 + npc.recoilKick * 0.09 - cantPitch,
                Math.cos(npc.yaw + patrolSweep - (isRifle ? 0.05 : 0.02) + cantYaw)
              )
              .normalize();

            if (!held.root.rotationQuaternion) held.root.rotationQuaternion = new Quaternion();
            Vector3.CrossToRef(_UNIT_UP, _npcAimDir, _npcWRight);
            if (_npcWRight.lengthSquared() < 1e-6) _npcWRight.set(1, 0, 0);
            else _npcWRight.normalize();
            Vector3.CrossToRef(_npcAimDir, _npcWRight, _npcWUp).normalize();
            Matrix.FromXYZAxesToRef(_npcWRight, _npcWUp, _npcAimDir, _npcRotMat);
            Quaternion.FromRotationMatrixToRef(_npcRotMat, held.root.rotationQuaternion);
            if (Math.abs(cantRoll) > 0.001) {
              Quaternion.RotationAxisToRef(Vector3.Forward(), cantRoll, _npcReloadRollQ);
              held.root.rotationQuaternion.multiplyInPlace(_npcReloadRollQ);
            }
            held.root.computeWorldMatrix(true);

            // Drive actual 3D weapon sub-parts (mags, Glock slide, AK bolt, Sniper bolt)
            if (held.setAnimState) {
              let animMagDrop01 = 0;
              let animMagHidden = false;
              let animSlidePull01 = 0;
              let animBoltLift01 = 0;
              let animBoltPull01 = 0;
              let animAkBoltPull01 = 0;

              if (isReloadActive) {
                if (isAkOnly) {
                  animMagDrop01 = reloadFrac < 0.14 ? smooth01Npc(0.06, 0.135, reloadFrac) : 1 - smooth01Npc(0.45, 0.55, reloadFrac);
                  animMagHidden = reloadFrac >= 0.135 && reloadFrac < 0.281;
                  animAkBoltPull01 = pulse01Npc(0.83, 0.92, reloadFrac);
                } else if (isSniperOnly) {
                  animMagDrop01 = reloadFrac < 0.12 ? smooth01Npc(0.02, 0.112, reloadFrac) : 1 - smooth01Npc(0.42, 0.58, reloadFrac);
                  animMagHidden = reloadFrac >= 0.112 && reloadFrac < 0.365;
                  animBoltLift01 = smooth01Npc(0.72, 0.76, reloadFrac) * (1 - smooth01Npc(0.88, 0.92, reloadFrac));
                  animBoltPull01 = smooth01Npc(0.78, 0.83, reloadFrac) * (1 - smooth01Npc(0.85, 0.89, reloadFrac));
                } else if (isGlockOnly) {
                  animMagDrop01 = reloadFrac < 0.18 ? smooth01Npc(0.07, 0.17, reloadFrac) : 1 - smooth01Npc(0.70, 0.81, reloadFrac);
                  animMagHidden = reloadFrac >= 0.17 && reloadFrac < 0.28;
                  animSlidePull01 = smooth01Npc(0.88, 0.915, reloadFrac) * (1 - smooth01Npc(0.935, 0.96, reloadFrac));
                }
              } else if (mcBlend > 0.01) {
                animMagDrop01 = 0.72 * smooth01Npc(0.14, 0.55, mcFrac);
              } else if (spBlend > 0.01) {
                animSlidePull01 = spPull;
              } else if (sniperBoltT >= 0) {
                animBoltLift01 = smooth01Npc(0.12, 0.25, sniperBoltT) * (1 - smooth01Npc(0.72, 0.85, sniperBoltT));
                animBoltPull01 = smooth01Npc(0.26, 0.48, sniperBoltT) * (1 - smooth01Npc(0.54, 0.71, sniperBoltT));
              }

              held.setAnimState({
                magDrop01: animMagDrop01,
                magHidden: animMagHidden,
                slidePull01: animSlidePull01,
                boltLift01: animBoltLift01,
                boltPull01: animBoltPull01,
                akBoltPull01: animAkBoltPull01,
              });
            }

            const wMat = held.root.getWorldMatrix();
            Vector3.TransformNormalToRef(Vector3.Right(), wMat, _npcWRight).normalize();
            Vector3.TransformNormalToRef(Vector3.Up(), wMat, _npcWUp).normalize();
            Vector3.TransformNormalToRef(Vector3.Forward(), wMat, _npcWFwd).normalize();

            const tunnelFlashOn = inDarkTunnel && (npc.cachedThreatNpcIdx !== -2 || npc.alertTimer > 0);
            const remoteLightOn =
              npc.isRemotePlayer &&
              Boolean(npc.remoteFlashlightOn) &&
              (npc.remoteTacticalDevice ?? 'flashlight') === 'flashlight';
            const remoteLaserOn =
              npc.isRemotePlayer &&
              Boolean(npc.remoteFlashlightOn) &&
              npc.remoteTacticalDevice === 'laser' &&
              npc.status === 'active';
            const enemyFlashAllowed = npc.isRemotePlayer
              ? remoteLightOn
              : (nightModeActive && !inDarkTunnel) || tunnelFlashOn;
            const glockLeftFlashActive = !isRifle && enemyFlashAllowed && npc.status === 'active';

            if (npc.remoteLaserBeam) {
              if (remoteLaserOn) {
                const railZ = isRifle ? 0.44 : 0.17;
                const lStart = held.root.position.add(_npcWFwd.scale(railZ));
                const hitDist = world.raycast(lStart, _npcWFwd, 36) ?? 36;
                const mid = lStart.add(_npcWFwd.scale(hitDist * 0.5));
                npc.remoteLaserBeam.position.copyFrom(mid);
                npc.remoteLaserBeam.scaling.set(1, 1, hitDist);
                if (!npc.remoteLaserBeam.rotationQuaternion) {
                  npc.remoteLaserBeam.rotationQuaternion = new Quaternion();
                }
                Matrix.FromXYZAxesToRef(_npcWRight, _npcWUp, _npcWFwd, _npcRotMat);
                Quaternion.FromRotationMatrixToRef(_npcRotMat, npc.remoteLaserBeam.rotationQuaternion);
                npc.remoteLaserBeam.isVisible = true;
              } else {
                npc.remoteLaserBeam.isVisible = false;
              }
            }
            if (enemyFlashAllowed && npc.status !== 'dead') {
              let lx: number;
              let ly: number;
              let lz: number;
              if (glockLeftFlashActive) {
                lx = held.root.position.x + _npcWRight.x * -0.14 + _npcWUp.x * -0.02 + _npcWFwd.x * 0.24;
                ly = held.root.position.y + _npcWRight.y * -0.14 + _npcWUp.y * -0.02 + _npcWFwd.y * 0.24;
                lz = held.root.position.z + _npcWRight.z * -0.14 + _npcWUp.z * -0.02 + _npcWFwd.z * 0.24;
              } else {
                const railZ = isRifle ? 0.46 : 0.17;
                const railY = isRifle ? -0.022 : -0.018;
                lx = held.root.position.x + _npcWFwd.x * railZ + _npcWUp.x * railY + _npcWRight.x * 0.012;
                ly = held.root.position.y + _npcWFwd.y * railZ + _npcWUp.y * railY + _npcWRight.y * 0.012;
                lz = held.root.position.z + _npcWFwd.z * railZ + _npcWUp.z * railY + _npcWRight.z * 0.012;
              }
              npc.flashlight.position.set(
                lx + _npcWFwd.x * 0.05,
                ly + _npcWFwd.y * 0.05,
                lz + _npcWFwd.z * 0.05
              );
              npc.flashlight.direction.copyFrom(_npcWFwd);
              const allowNpcSpot =
                !performanceMode ||
                (npc.status === 'active' &&
                  Math.hypot(npc.x - playerState.x, npc.z - playerState.z) < 16);
              npc.flashlight.intensity = allowNpcSpot ? (npc.status === 'active' ? 118 : 28) : 0;

              _npcToCam.set(
                camera.position.x - lx,
                camera.position.y - ly,
                camera.position.z - lz
              );
              const camDistSq = _npcToCam.lengthSquared();
              if (npc.status === 'active' && camDistSq > 0.09) {
                const invCamDist = 1 / Math.sqrt(camDistSq);
                const dotCam =
                  (_npcWFwd.x * _npcToCam.x + _npcWFwd.y * _npcToCam.y + _npcWFwd.z * _npcToCam.z) *
                  invCamDist;
                if (dotCam > 0.34) {
                  const tGlare = Math.min(1, (dotCam - 0.34) / 0.60);
                  const smoothGlare = tGlare * tGlare * (3 - 2 * tGlare);
                  const glareScale = 0.42 + smoothGlare * 1.45;
                  npc.flashlightLens.position.set(lx, ly, lz);
                  npc.flashlightLens.scaling.set(glareScale, glareScale, glareScale);
                  npc.flashlightLens.isVisible = true;
                } else {
                  npc.flashlightLens.isVisible = false;
                }
              } else {
                npc.flashlightLens.isVisible = false;
              }
            } else {
              npc.flashlight.intensity = 0;
              npc.flashlightLens.isVisible = false;
            }

            if (npc.instance.leftFlashlight) {
              const lf = npc.instance.leftFlashlight;
              if (glockLeftFlashActive) {
                lf.root.position.set(
                  held.root.position.x + _npcWRight.x * -0.14 + _npcWUp.x * -0.02 + _npcWFwd.x * 0.16,
                  held.root.position.y + _npcWRight.y * -0.14 + _npcWUp.y * -0.02 + _npcWFwd.y * 0.16,
                  held.root.position.z + _npcWRight.z * -0.14 + _npcWUp.z * -0.02 + _npcWFwd.z * 0.16
                );
                if (!lf.root.rotationQuaternion) lf.root.rotationQuaternion = new Quaternion();
                Matrix.FromXYZAxesToRef(_npcWRight, _npcWUp, _npcWFwd, _npcRotMat);
                Quaternion.FromRotationMatrixToRef(_npcRotMat, lf.root.rotationQuaternion);
                lf.lensMat.emissiveColor.set(0.55, 0.65, 0.80);
                for (let m = 0; m < lf.meshes.length; m++) lf.meshes[m].isVisible = true;
              } else {
                for (let m = 0; m < lf.meshes.length; m++) lf.meshes[m].isVisible = false;
              }
            }

            _npcRPole.set(
              rArmAbs.x + cosY * 0.34 - sinY * 0.06,
              rArmAbs.y - 0.20,
              rArmAbs.z - sinY * 0.34 - cosY * 0.06
            );
            _npcLPole.set(
              lArmAbs.x - cosY * 0.32 - sinY * 0.05,
              lArmAbs.y - 0.20,
              lArmAbs.z + sinY * 0.32 - cosY * 0.05
            );

            if (isRifle) {
              _npcLocalA.set(0.018, -0.016, -0.02);
              const handguardZ = isSniperOnly ? 0.23 : isShotgunOnly ? 0.22 : 0.21;
              _npcLocalB.set(-0.012, 0.020, handguardZ);

              if (isReloadActive) {
                if (isShotgunOnly) {
                  // Shotgun shell-by-shell pouch feed + loading port insertion + final pump
                  if (reloadFrac < 0.80) {
                    const u = (reloadFrac * 3) % 1;
                    if (u < 0.32) {
                      const k = smooth01Npc(0.0, 0.32, u);
                      _npcLocalB.set(
                        -0.012 - 0.075 * k,
                        0.020 - 0.26 * k,
                        handguardZ - 0.29 * k
                      );
                    } else if (u < 0.72) {
                      const k = smooth01Npc(0.32, 0.72, u);
                      _npcLocalB.set(
                        -0.087 + 0.082 * k,
                        -0.24 + 0.195 * k,
                        -0.07 + 0.145 * k
                      );
                    } else {
                      const k = smooth01Npc(0.72, 1.0, u);
                      _npcLocalB.set(-0.005 - 0.007 * k, -0.045 - 0.18 * k, 0.075 - 0.12 * k);
                    }
                  } else {
                    const pumpP = pulse01Npc(0.81, 0.95, reloadFrac);
                    _npcLocalB.set(-0.012, 0.015, handguardZ - 0.085 * pumpP);
                  }
                } else if (isSniperOnly) {
                  // Sniper: left hand swaps .308 mag (0..0.66), right hand operates bolt (0.70..0.97)
                  if (reloadFrac < 0.22) {
                    const k = smooth01Npc(0.0, 0.22, reloadFrac);
                    _npcLocalB.set(-0.012 - 0.02 * k, 0.020 - 0.15 * k, handguardZ - 0.15 * k);
                  } else if (reloadFrac < 0.44) {
                    const k = (reloadFrac - 0.22) / 0.22;
                    const s = Math.sin(k * Math.PI);
                    _npcLocalB.set(-0.035 * s - 0.02, -0.13 - 0.20 * s, 0.08 - 0.11 * s);
                  } else if (reloadFrac < 0.64) {
                    const k = smooth01Npc(0.44, 0.64, reloadFrac);
                    _npcLocalB.set(-0.02 + 0.008 * k, -0.26 + 0.20 * k, 0.06 + 0.04 * k);
                  } else if (reloadFrac < 0.72) {
                    const k = smooth01Npc(0.64, 0.72, reloadFrac);
                    _npcLocalB.set(-0.012, -0.06 + 0.08 * k, 0.10 + (handguardZ - 0.10) * k);
                  }
                  if (reloadFrac >= 0.70 && reloadFrac <= 0.97) {
                    const boltGrab =
                      reloadFrac < 0.74
                        ? smooth01Npc(0.70, 0.74, reloadFrac)
                        : reloadFrac > 0.91
                          ? 1 - smooth01Npc(0.91, 0.97, reloadFrac)
                          : 1;
                    const bLift = smooth01Npc(0.72, 0.76, reloadFrac) * (1 - smooth01Npc(0.88, 0.92, reloadFrac));
                    const bPull = smooth01Npc(0.78, 0.83, reloadFrac) * (1 - smooth01Npc(0.85, 0.89, reloadFrac));
                    _npcLocalA.set(
                      0.018 + 0.036 * boltGrab,
                      -0.016 + (0.060 + bLift * 0.028) * boltGrab,
                      -0.02 + (0.055 - bPull * 0.075) * boltGrab
                    );
                  }
                } else {
                  // AK-74 reload: drop mag, chest pouch reach, insert/tap, rack charging handle
                  if (reloadFrac < 0.24) {
                    const k = smooth01Npc(0.0, 0.24, reloadFrac);
                    _npcLocalB.set(-0.012 * (1 - k), 0.020 - 0.14 * k, handguardZ - 0.13 * k);
                  } else if (reloadFrac < 0.46) {
                    const k = (reloadFrac - 0.24) / 0.22;
                    const s = Math.sin(k * Math.PI);
                    _npcLocalB.set(-0.045 * s, -0.12 - 0.22 * s, 0.08 - 0.11 * s);
                  } else if (reloadFrac < 0.65) {
                    const k = smooth01Npc(0.46, 0.65, reloadFrac);
                    _npcLocalB.set(-0.01, -0.26 + 0.19 * k, 0.06 + 0.04 * k);
                  } else if (reloadFrac < 0.92) {
                    const rack = pulse01Npc(0.80, 0.92, reloadFrac);
                    const reachW = smooth01Npc(0.65, 0.78, reloadFrac);
                    _npcLocalB.set(
                      -0.01 + 0.052 * reachW,
                      -0.07 + 0.115 * reachW,
                      0.10 - 0.082 * rack
                    );
                  } else {
                    const k = smooth01Npc(0.92, 1.0, reloadFrac);
                    _npcLocalB.set(
                      0.042 * (1 - k) - 0.012 * k,
                      0.045 * (1 - k) + 0.020 * k,
                      0.10 + (handguardZ - 0.10) * k
                    );
                  }
                }
              } else if (mcBlend > 0.01) {
                const grab = mcBlend * smooth01Npc(0.08, 0.35, mcFrac);
                _npcLocalB.set(
                  -0.012,
                  0.020 - 0.145 * grab,
                  handguardZ + (0.06 - handguardZ) * grab
                );
              } else if (inspBlend > 0.01) {
                _npcLocalB.set(
                  -0.012 - 0.035 * inspBlend,
                  0.020 - 0.105 * inspBlend,
                  handguardZ - 0.11 * inspBlend
                );
              } else if (sniperBoltT >= 0) {
                const boltGrab =
                  sniperBoltT < 0.15
                    ? smooth01Npc(0.0, 0.15, sniperBoltT)
                    : sniperBoltT > 0.85
                      ? 1 - smooth01Npc(0.85, 1.0, sniperBoltT)
                      : 1;
                const bLift = smooth01Npc(0.12, 0.25, sniperBoltT) * (1 - smooth01Npc(0.72, 0.85, sniperBoltT));
                const bPull = smooth01Npc(0.26, 0.48, sniperBoltT) * (1 - smooth01Npc(0.54, 0.71, sniperBoltT));
                _npcLocalA.set(
                  0.018 + 0.036 * boltGrab,
                  -0.016 + (0.060 + bLift * 0.028) * boltGrab,
                  -0.02 + (0.055 - bPull * 0.075) * boltGrab
                );
              } else if (shotgunPumpT >= 0) {
                const pumpPull = pulse01Npc(0.12, 0.88, shotgunPumpT);
                _npcLocalB.set(-0.012, 0.020, handguardZ - 0.085 * pumpPull);
              }

              Vector3.TransformCoordinatesToRef(_npcLocalA, wMat, _npcRPalm);
              Vector3.TransformCoordinatesToRef(_npcLocalB, wMat, _npcLPalm);

              _npcDirA.set(
                _npcWFwd.x * 0.95 + _npcWUp.x * -0.30,
                _npcWFwd.y * 0.95 + _npcWUp.y * -0.30,
                _npcWFwd.z * 0.95 + _npcWUp.z * -0.30
              );
              _npcDirB.set(
                _npcWRight.x * -0.96 + _npcWUp.x * 0.25,
                _npcWRight.y * -0.96 + _npcWUp.y * 0.25,
                _npcWRight.z * -0.96 + _npcWUp.z * 0.25
              );
              solveTwoBoneArmIK(
                npc.instance.joints.rightIK,
                _npcRPalm,
                0.074,
                _npcRPole,
                _npcDirA,
                _npcDirB,
                1.18,
                0.56,
                0.58
              );
              _npcDirA.set(
                _npcWRight.x * 0.95 + _npcWUp.x * 0.26 + _npcWFwd.x * 0.15,
                _npcWRight.y * 0.95 + _npcWUp.y * 0.26 + _npcWFwd.y * 0.15,
                _npcWRight.z * 0.95 + _npcWUp.z * 0.26 + _npcWFwd.z * 0.15
              );
              _npcDirB.set(
                _npcWUp.x * 0.96 + _npcWRight.x * -0.28,
                _npcWUp.y * 0.96 + _npcWRight.y * -0.28,
                _npcWUp.z * 0.96 + _npcWRight.z * -0.28
              );
              solveTwoBoneArmIK(
                npc.instance.joints.leftIK,
                _npcLPalm,
                0.072,
                _npcLPole,
                _npcDirA,
                _npcDirB,
                0.72,
                0.68,
                0.56
              );
            } else {
              _npcLocalA.set(0.020, -0.010, -0.012);
              if (isReloadActive) {
                if (reloadFrac < 0.28) {
                  const s = pulse01Npc(0.0, 0.28, reloadFrac);
                  _npcLocalB.set(-0.045 * s, -0.04 - 0.25 * s, -0.02 - 0.06 * s);
                } else if (reloadFrac < 0.56) {
                  const t = smooth01Npc(0.28, 0.56, reloadFrac);
                  _npcLocalB.set(-0.03 * (1 - t), -0.26 + 0.14 * t, -0.06 + 0.03 * t);
                } else if (reloadFrac < 0.84) {
                  const t = smooth01Npc(0.56, 0.84, reloadFrac);
                  _npcLocalB.set(-0.015 * t, -0.12 + 0.105 * t, -0.03 + 0.02 * t);
                } else if (reloadFrac < 0.96) {
                  const rack = pulse01Npc(0.86, 0.955, reloadFrac);
                  _npcLocalB.set(-0.012, 0.034, 0.055 - 0.068 * rack);
                } else {
                  const t = smooth01Npc(0.96, 1.0, reloadFrac);
                  _npcLocalB.set(-0.012 - 0.014 * t, 0.034 * (1 - t) - 0.014 * t, 0.055 * (1 - t) + 0.004 * t);
                }
              } else if (mcBlend > 0.01) {
                const grab = mcBlend * smooth01Npc(0.10, 0.45, mcFrac);
                _npcLocalB.set(-0.026, -0.014 - 0.145 * grab, 0.004 - 0.04 * grab);
              } else if (spBlend > 0.01) {
                _npcLocalB.set(
                  -0.026 + 0.016 * spBlend,
                  -0.014 + 0.050 * spBlend,
                  0.004 + (0.048 - spPull * 0.068) * spBlend
                );
              } else if (inspBlend > 0.01) {
                _npcLocalB.set(
                  -0.026 - 0.055 * inspBlend,
                  -0.014 - 0.095 * inspBlend,
                  0.004 - 0.03 * inspBlend
                );
              } else if (glockLeftFlashActive) {
                _npcLocalB.set(-0.14, -0.02, 0.14);
              } else {
                _npcLocalB.set(-0.026, -0.014, 0.004);
              }
              Vector3.TransformCoordinatesToRef(_npcLocalA, wMat, _npcRPalm);
              Vector3.TransformCoordinatesToRef(_npcLocalB, wMat, _npcLPalm);

              _npcDirA.set(
                _npcWRight.x * 0.02 + _npcWFwd.x * 0.98 + _npcWUp.x * -0.18,
                _npcWRight.y * 0.02 + _npcWFwd.y * 0.98 + _npcWUp.y * -0.18,
                _npcWRight.z * 0.02 + _npcWFwd.z * 0.98 + _npcWUp.z * -0.18
              );
              _npcDirB.set(
                _npcWRight.x * -0.98 + _npcWUp.x * 0.18 + _npcWFwd.x * 0.02,
                _npcWRight.y * -0.98 + _npcWUp.y * 0.18 + _npcWFwd.y * 0.02,
                _npcWRight.z * -0.98 + _npcWUp.z * 0.18 + _npcWFwd.z * 0.02
              );
              solveTwoBoneArmIK(
                npc.instance.joints.rightIK,
                _npcRPalm,
                0.072,
                _npcRPole,
                _npcDirA,
                _npcDirB,
                1.18,
                0.55,
                0.58
              );
              if (glockLeftFlashActive && !isReloadActive && spBlend < 0.1) {
                _npcDirA.set(
                  _npcWRight.x * 0.94 + _npcWUp.x * 0.25 + _npcWFwd.x * 0.22,
                  _npcWRight.y * 0.94 + _npcWUp.y * 0.25 + _npcWFwd.y * 0.22,
                  _npcWRight.z * 0.94 + _npcWUp.z * 0.25 + _npcWFwd.z * 0.22
                );
                _npcDirB.set(
                  _npcWUp.x * 0.92 + _npcWRight.x * -0.35 + _npcWFwd.x * 0.15,
                  _npcWUp.y * 0.92 + _npcWRight.y * -0.35 + _npcWFwd.y * 0.15,
                  _npcWUp.z * 0.92 + _npcWRight.z * -0.35 + _npcWFwd.z * 0.15
                );
              } else {
                _npcDirA.set(
                  _npcWRight.x * 0.72 + _npcWFwd.x * 0.66 + _npcWUp.x * -0.22,
                  _npcWRight.y * 0.72 + _npcWFwd.y * 0.66 + _npcWUp.y * -0.22,
                  _npcWRight.z * 0.72 + _npcWFwd.z * 0.66 + _npcWUp.z * -0.22
                );
                _npcDirB.set(
                  _npcWRight.x * 0.64 + _npcWUp.x * 0.28 + _npcWFwd.x * -0.71,
                  _npcWRight.y * 0.64 + _npcWUp.y * 0.28 + _npcWFwd.y * -0.71,
                  _npcWRight.z * 0.64 + _npcWUp.z * 0.28 + _npcWFwd.z * -0.71
                );
              }
              solveTwoBoneArmIK(
                npc.instance.joints.leftIK,
                _npcLPalm,
                0.070,
                _npcLPole,
                _npcDirA,
                _npcDirB,
                1.08,
                1.04,
                0.68
              );
            }
          }

          // Physical knock-off helmet ballistics & terrain bounce (flies off head on impact!)
          const hRoot = npc.instance.helmetRoot;
          const hd = npc.helmetDropState;
          if (hRoot && hd && !hd.settled) {
            hd.vy -= 9.81 * clampedDt;
            const nextHx = hd.x + hd.vx * clampedDt;
            const nextHz = hd.z + hd.vz * clampedDt;
            const resolvedH = resolveNpcWorldCollision(
              world,
              hd.x,
              hd.z,
              nextHx,
              nextHz,
              hd.y,
              0.12,
              0.22,
              0.10,
              0.78,
              0.14
            );
            if (Math.abs(resolvedH.x - nextHx) > 0.002) hd.vx *= -0.42;
            if (Math.abs(resolvedH.z - nextHz) > 0.002) hd.vz *= -0.42;
            hd.x = resolvedH.x;
            hd.z = resolvedH.z;
            hd.y += hd.vy * clampedDt;

            const angMag = hd.angVel.length();
            if (angMag > 1e-4) {
              const spinAxis = hd.angVel.scale(1 / angMag);
              Quaternion.RotationAxisToRef(spinAxis, angMag * clampedDt, _poseQuat);
              _poseQuat.multiplyToRef(hd.rotQ, hd.rotQ);
              hd.rotQ.normalize();
            }

            const floorY = getNpcFloorY(world, hd.x, hd.z, hd.y, 0.12) + 0.082;
            if (hd.y <= floorY) {
              hd.y = floorY;
              const hgx = (world.getGroundHeight(hd.x + 0.16, hd.z) - world.getGroundHeight(hd.x - 0.16, hd.z)) / 0.32;
              const hgz = (world.getGroundHeight(hd.x, hd.z + 0.16) - world.getGroundHeight(hd.x, hd.z - 0.16)) / 0.32;
              const hTan = Math.hypot(hgx, hgz);
              if (hd.vy < -0.95) {
                if (hd.vy < -1.8) audio.playLanding(2.2, { x: hd.x, y: hd.y, z: hd.z });
                hd.vy = -hd.vy * 0.24;
                hd.vx *= 0.42;
                hd.vz *= 0.42;
                hd.angVel.scaleInPlace(0.45);
              } else if (hTan > 0.68) {
                const sec = Math.sqrt(1 + hTan * hTan);
                const aDown = Math.max(0.7, 9.81 * (hTan / sec - 0.46 / sec));
                hd.vx += (-hgx / hTan) * aDown * clampedDt;
                hd.vz += (-hgz / hTan) * aDown * clampedDt;
                hd.vy = 0;
                hd.angVel.scaleInPlace(Math.exp(-5 * clampedDt));
              } else {
                hd.vy = 0;
                hd.vx = 0;
                hd.vz = 0;
                hd.angVel.set(0, 0, 0);
                hd.settled = true;
              }
            }

            hRoot.position.set(hd.x, hd.y, hd.z);
            if (!hRoot.rotationQuaternion) hRoot.rotationQuaternion = new Quaternion();
            hRoot.rotationQuaternion.copyFrom(hd.rotQ);
          }

          if (!npc.ragdoll && !npc.settledDead) {
            // Legacy fallback settlement if Havok hasn't attached
            const hipsSupported =
              !npc.instance.joints.hips ||
              getNpcFloorY(
                world,
                npc.instance.joints.hips.absolutePosition.x,
                npc.instance.joints.hips.absolutePosition.z,
                npc.y + 0.35,
                0.18
              ) >=
                npc.y - 0.14;
            const spineSupported =
              !npc.instance.joints.spine ||
              getNpcFloorY(
                world,
                npc.instance.joints.spine.absolutePosition.x,
                npc.instance.joints.spine.absolutePosition.z,
                npc.y + 0.45,
                0.18
              ) >=
                npc.y - 0.22;
            if (
              npc.status === 'dead' &&
              npc.grounded &&
              hipsSupported &&
              spineSupported &&
              npc.deathProgress >= 1 &&
              npc.instance.downBlend > 0.995 &&
              !npc.pendingHeadGore &&
              (!held || !npc.weaponDropState || npc.weaponDropState.settled) &&
              (!npc.helmetDropState || npc.helmetDropState.settled) &&
              Math.abs(npc.fallVelX) + Math.abs(npc.fallVelZ) < 0.01 &&
              Math.abs(npc.slopeVx) + Math.abs(npc.slopeVz) < 0.012 &&
              Math.abs(npc.hitHeadVelP) + Math.abs(npc.hitHeadOffP) +
                Math.abs(npc.hitTorsoVelP) + Math.abs(npc.hitTorsoOffP) +
                Math.abs(npc.hitLimbVelL) + Math.abs(npc.hitLimbVelR) +
                Math.abs(npc.hitSlideVx) + Math.abs(npc.hitSlideVz) <
                0.002
            ) {
              npc.settledDead = true;
            }
          }
      }

      // Step Havok rigid-body physics once for all ragdolls & sync live skeleton transforms immediately before render/censor!
      if (ragdollPhysics) {
        ragdollPhysics.stepPhysics(clampedDt);
      }
      for (let i = 0; i < npcSoldiers.length; i++) {
        const npc = npcSoldiers[i];
        if (!npc.ragdoll) continue;
        if (!npc.ragdoll.isSleeping) {
          npc.ragdoll.writePoseToRig(npc.instance.basePivotPos, npc.instance.basePivotRot);
          npc.ragdoll.getPelvisWorldPos(_ragPelvisTmp);
          npc.x = _ragPelvisTmp.x;
          npc.z = _ragPelvisTmp.z;
          npc.y = _ragPelvisTmp.y - 0.14;
          npc.instance.downBlend = Math.min(1, npc.instance.downBlend + clampedDt * 1.65);

          const floorAtPelvis = getNpcFloorY(world, npc.x, npc.z, npc.y + 0.35, 0.18);
          const nearSupport = _ragPelvisTmp.y <= floorAtPelvis + 0.38 || npc.deathProgress >= 0.65;
          if (nearSupport && npc.instance.downBlend >= 0.55) {
            if (npc.pendingHeadGore) {
              npc.pendingHeadGore = false;
              spawnHeadshotGore(npc);
            } else if (npc.status === 'dead') {
              ensureBloodPool(npc, npc.fatalZone === 'head' ? 0.98 : npc.diedFromAgony ? 0.90 : 0.76);
            } else if (npc.status === 'downed') {
              const bleedFrac = 1 - Math.max(0, Math.min(1, npc.hp / 28));
              ensureBloodPool(npc, 0.44 + bleedFrac * 0.42);
            }
          }
        }
        const heldRag = npc.instance.heldWeapon;
        if (
          npc.status === 'dead' &&
          npc.ragdoll.isSleeping &&
          !npc.pendingHeadGore &&
          (!heldRag || !npc.weaponDropState || npc.weaponDropState.settled) &&
          (!npc.helmetDropState || npc.helmetDropState.settled)
        ) {
          npc.settledDead = true;
        } else {
          npc.settledDead = false;
        }
      }

      // 4. Real-time Strong Rectangular Eye Censor (zero body/face blur elsewhere)
      const blurBoxes = cachedBlurBoxes;
      blurBoxes.length = 0;
      const camPos = camera.position;
      camera.getDirectionToRef(Vector3.Forward(), _eyeCamFwd);
      const camFwd = _eyeCamFwd;
      camera.getDirectionToRef(Vector3.Right(), _eyeCamRight);

      // 3b. Spatialized breathless agony breathing for downed & crawling enemies
      if (playerState.isDead) {
        audio.syncNpcAgonyBreathing([]);
      } else {
        const agonyVoices = cachedAgonyVoices;
        agonyVoices.length = 0;
        for (let i = 0; i < npcSoldiers.length; i++) {
          const npc = npcSoldiers[i];
          if (npc.team !== 'enemy' || (npc.status !== 'downed' && npc.status !== 'crawling')) {
            continue;
          }
          const dx = npc.x - camPos.x;
          const dy = npc.y + 0.22 - camPos.y;
          const dz = npc.z - camPos.z;
          const distM = Math.hypot(dx, dy, dz);
          if (distM > 17.2) continue;
          const invD = distM > 1e-4 ? 1 / distM : 0;
          const pan = (dx * _eyeCamRight.x + dy * _eyeCamRight.y + dz * _eyeCamRight.z) * invD;
          const hpFrac = Math.max(0, Math.min(1, npc.hp / 26));
          const isCrawling = npc.status === 'crawling';
          agonyVoices.push({
            id: i,
            distanceM: distM,
            pan,
            intensity: isCrawling ? 0.85 + 0.20 * hpFrac : 0.68 + 0.24 * hpFrac,
            rate: isCrawling
              ? 1.0 + ((i % 3) - 1) * 0.03 + 0.03 * (1 - hpFrac)
              : 0.94 + (i % 4) * 0.025,
            pos: { x: npc.x, y: npc.y + 0.28, z: npc.z },
          });
        }
        if (agonyVoices.length > 4) {
          agonyVoices.sort((a, b) => a.distanceM - b.distanceM);
          agonyVoices.length = 4;
        }
        audio.syncNpcAgonyBreathing(agonyVoices);
      }
      const tanHalfFov = Math.tan(camera.fov * 0.5);
      const engine = scene.getEngine();
      const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
      camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(), _eyeViewProj);
      const viewProj = _eyeViewProj;

      const distStrength = (d: number) => {
        if (d <= 7.5) return 1.0;
        if (d >= 15.0) return 0.0;
        const t = (d - 7.5) / 7.5;
        return 1.0 - t * t * (3.0 - 2.0 * t);
      };

      const checkLosVisible = (pts: Vector3[]): boolean => {
        for (let k = 0; k < pts.length; k++) {
          pts[k].subtractToRef(camPos, _visToPt);
          const d = _visToPt.length();
          if (d < 0.55) return true;
          _visToPt.scaleToRef(1 / d, _visDir);
          const hit = world.raycast(camPos, _visDir, d - 0.30);
          if (hit === null || hit >= d - 0.42) return true;
        }
        return false;
      };

      for (let i = 0; i < npcSoldiers.length && blurBoxes.length < 8; i++) {
        const npc = npcSoldiers[i];
        const dist = Math.hypot(npc.x - camPos.x, npc.y + 0.9 - camPos.y, npc.z - camPos.z);
        if (dist > 48) continue;

        const censorStrength = distStrength(dist);
        if (censorStrength <= 0.02 || npc.severedParts.head) continue;
        if (
          world.getTunnelDarkness(npc.x, npc.z, npc.y) > 0.45 &&
          !playerState.flashlightOn &&
          npc.flashlight.intensity <= 1 &&
          muzzleLightTimer <= 0
        ) {
          continue;
        }

        npc.instance.root.computeWorldMatrix(true);
        const j = npc.instance.joints;
        if (j.hips) j.hips.computeWorldMatrix(true);
        if (j.spine) j.spine.computeWorldMatrix(true);
        if (j.head) j.head.computeWorldMatrix(true);

        if (npc.instance.headAttach) {
          npc.instance.headAttach.computeWorldMatrix(true);
          const hWM = npc.instance.headAttach.getWorldMatrix();
          // Eye-slit center directly between both eyes in calibrated headAttach coordinates
          Vector3.TransformCoordinatesFromFloatsToRef(0, 0.106, 0.072, hWM, _eyeCenter);
          Vector3.TransformNormalFromFloatsToRef(1, 0, 0, hWM, _eyeRightDir);
          Vector3.TransformNormalFromFloatsToRef(0, 1, 0, hWM, _eyeUpDir);
          Vector3.TransformNormalFromFloatsToRef(0, 0, 1, hWM, _eyeFwdDir);
          if (_eyeRightDir.lengthSquared() > 1e-6) _eyeRightDir.normalize();
          else _eyeRightDir.copyFrom(_eyeCamRight);
          if (_eyeUpDir.lengthSquared() > 1e-6) _eyeUpDir.normalize();
          else _eyeUpDir.copyFrom(_UNIT_UP);
          if (_eyeFwdDir.lengthSquared() > 1e-6) _eyeFwdDir.normalize();
          else _eyeFwdDir.set(Math.sin(npc.yaw), 0, Math.cos(npc.yaw));
        } else {
          const hipsPos = j.hips
            ? j.hips.absolutePosition
            : _blurHipsFallback.set(npc.x, npc.y + (npc.status === 'active' ? 0.9 : 0.18), npc.z);
          const spinePos = j.spine
            ? j.spine.absolutePosition
            : _blurSpineFallback.set(npc.x, npc.y + (npc.status === 'active' ? 1.25 : 0.20), npc.z);
          const headPos = j.head
            ? j.head.absolutePosition
            : _blurHeadFallback.set(npc.x, npc.y + (npc.status === 'active' ? 1.56 : 0.22), npc.z);
          spinePos.subtractToRef(hipsPos, _blurSpineDir);
          if (_blurSpineDir.lengthSquared() < 1e-4) _blurSpineDir.copyFrom(_UNIT_UP);
          else _blurSpineDir.normalize();
          headPos.subtractToRef(spinePos, _blurHeadDir);
          if (_blurHeadDir.lengthSquared() < 1e-4) _blurHeadDir.copyFrom(_blurSpineDir);
          else _blurHeadDir.normalize();
          _eyeUpDir.copyFrom(_blurHeadDir);
          _eyeFwdDir.set(Math.sin(npc.yaw), 0, Math.cos(npc.yaw));
          Vector3.CrossToRef(_eyeUpDir, _eyeFwdDir, _eyeRightDir);
          if (_eyeRightDir.lengthSquared() < 1e-4) _eyeRightDir.copyFrom(_eyeCamRight);
          else _eyeRightDir.normalize();
          _blurHeadDir.scaleToRef(0.11, _blurTmp);
          headPos.addToRef(_blurTmp, _eyeCenter);
        }

        camPos.subtractToRef(_eyeCenter, _eyeToCam);
        const eyeDist = _eyeToCam.length();
        if (eyeDist < 0.18) continue;
        _eyeToCam.scaleInPlace(1 / eyeDist);
        const facingDot = Vector3.Dot(_eyeFwdDir, _eyeToCam);
        // Hide only when viewing strictly from behind the skull/helmet
        if (facingDot < -0.35) continue;

        // Keep horizontal bar well-formed across the eyes even at 3/4 or side angles
        const rDotFwd = Vector3.Dot(_eyeRightDir, camFwd);
        _eyeProjR
          .copyFrom(_eyeRightDir)
          .addInPlaceFromFloats(-camFwd.x * rDotFwd, -camFwd.y * rDotFwd, -camFwd.z * rDotFwd);
        const projRLen = _eyeProjR.length();

        const uDotFwd = Vector3.Dot(_eyeUpDir, camFwd);
        _eyeProjU
          .copyFrom(_eyeUpDir)
          .addInPlaceFromFloats(-camFwd.x * uDotFwd, -camFwd.y * uDotFwd, -camFwd.z * uDotFwd);
        Vector3.CrossToRef(_eyeProjU, camFwd, _eyeFallbackR);
        if (_eyeFallbackR.lengthSquared() < 1e-4) {
          _eyeFallbackR.copyFrom(_eyeCamRight);
        } else {
          _eyeFallbackR.normalize();
        }
        if (projRLen > 1e-4 && Vector3.Dot(_eyeFallbackR, _eyeProjR) < 0) {
          _eyeFallbackR.scaleInPlace(-1);
        }

        if (projRLen > 0.08) {
          _eyeProjR.scaleInPlace(1 / projRLen);
          const blendProj = Math.min(1, projRLen / 0.52);
          _eyeBarDir.set(
            _eyeFallbackR.x * (1 - blendProj) + _eyeProjR.x * blendProj,
            _eyeFallbackR.y * (1 - blendProj) + _eyeProjR.y * blendProj,
            _eyeFallbackR.z * (1 - blendProj) + _eyeProjR.z * blendProj
          );
          if (_eyeBarDir.lengthSquared() > 1e-6) _eyeBarDir.normalize();
          else _eyeBarDir.copyFrom(_eyeFallbackR);
        } else {
          _eyeBarDir.copyFrom(_eyeFallbackR);
        }

        const facing = Math.max(0, Math.min(1, (facingDot + 0.15) / 0.85));
        const halfWidthM = 0.042 + 0.022 * facing;
        const halfHeightM = 0.024;

        _eyeBarDir.scaleToRef(halfWidthM, _blurTmp);
        _eyeCenter.subtractToRef(_blurTmp, _eyeLeftWorld);
        _eyeCenter.addToRef(_blurTmp, _eyeRightWorld);

        npc.blurVisTimer -= clampedDt;
        if (npc.blurVisTimer <= 0) {
          npc.blurVisTimer = 0.075 + Math.random() * 0.03;
          _visPt0.copyFrom(_eyeCenter);
          _visPt1.copyFrom(_eyeLeftWorld);
          _visPt2.copyFrom(_eyeRightWorld);
          npc.cachedBlurVisible = checkLosVisible(_visPts3);
        }
        if (!npc.cachedBlurVisible) continue;

        _eyeCenter.subtractToRef(camPos, _projVA);
        const dCenter = Vector3.Dot(_projVA, camFwd);
        if (dCenter < 0.25) continue;

        Vector3.TransformCoordinatesToRef(_eyeLeftWorld, viewProj, _projNdcA);
        Vector3.TransformCoordinatesToRef(_eyeRightWorld, viewProj, _projNdcB);
        const u1 = _projNdcA.x * 0.5 + 0.5;
        const v1 = _projNdcA.y * 0.5 + 0.5;
        const u2 = _projNdcB.x * 0.5 + 0.5;
        const v2 = _projNdcB.y * 0.5 + 0.5;

        if (
          Math.max(u1, u2) < -0.25 ||
          Math.min(u1, u2) > 1.25 ||
          Math.max(v1, v2) < -0.25 ||
          Math.min(v1, v2) > 1.25
        ) {
          continue;
        }

        const safeCenter = Math.max(0.35, dCenter);
        const halfH = Math.min(0.18, halfHeightM / (2 * safeCenter * tanHalfFov));
        if (halfH < 0.00075) continue;

        const dxA = (u2 - u1) * aspect;
        const dyA = v2 - v1;
        const segLen = Math.hypot(dxA, dyA);
        if (segLen < 0.0012) continue;

        blurBoxes.push({
          u: u1,
          v: v1,
          u2,
          v2,
          radius: halfH,
          radius2: halfH,
          active: 1,
          strength: censorStrength,
        });
      }

      return blurBoxes;
    },
    dispose() {
      disposed = true;
      loadRunSeq++;
      audio.stopAkReload();
      audio.stopSniperReload();
      audio.stopSniperBoltSlice();
      audio.stopGlockReload();
      audio.stopAllNpcAgonyBreathing();
      if (autoRetryTimer !== null) {
        window.clearTimeout(autoRetryTimer);
        autoRetryTimer = null;
      }
      clearVfx();
      muzzleLight.dispose();
      laserDotLight.dispose();
      laserBeamMesh.dispose();
      laserDotMesh.dispose();
      laserHaloMesh.dispose();
      laserReflectBeamMesh.dispose();
      laserReflectDotMesh.dispose();
      laserReflectHaloMesh.dispose();
      laserBeamMat.dispose();
      laserReflectBeamMat.dispose();
      laserDotMat.dispose();
      laserReflectDotMat.dispose();
      laserHaloMat.dispose();
      laserReflectHaloMat.dispose();
      laserHaloTex.dispose();
      tracerPool.disposeAll();
      tracerTrailPool.disposeAll();
      bloodPuffPool.disposeAll();
      dustPuffPool.disposeAll();
      bloodDropPool.disposeAll();
      flashCorePool.disposeAll();
      flashJetPool.disposeAll();
      sparkPool.disposeAll();
      tracerMaster.dispose();
      tracerTrailMaster.dispose();
      bloodPuffMaster.dispose();
      dustPuffMaster.dispose();
      bloodDropMaster.dispose();
      flashCoreMaster.dispose();
      flashJetMaster.dispose();
      akShellMaster.dispose();
      glockShellMaster.dispose();
      shotgunShellMaster.dispose();
      akLiveRoundMaster.dispose();
      glockLiveRoundMaster.dispose();
      sniperLiveRoundMaster.dispose();
      shotgunLiveRoundMaster.dispose();
      sparkMaster.dispose();
      tracerMat.dispose();
      tracerTrailMat.dispose();
      bloodMat.dispose();
      bloodPoolTex.dispose();
      bloodPoolMat.dispose();
      woundHoleMat.dispose();
      goreChunkMat.dispose();
      goreBoneMat.dispose();
      goreBrainMat.dispose();
      goreSleeveMat.dispose();
      goreGloveMat.dispose();
      goreBootMat.dispose();
      dustMat.dispose();
      muzzleFlashMat.dispose();
      brassMat.dispose();
      sparkMat.dispose();
      npcFlashLensTex.dispose();
      npcFlashLensMat.dispose();
      sourceTexCanvasCache.clear();
      for (const dm of droppedMagazines) {
        dm.meshes.forEach((m) => m.dispose());
        dm.pivot.dispose();
      }
      droppedMagazines.length = 0;
      for (const c of physicalCasings) {
        c.mesh.dispose();
      }
      physicalCasings.length = 0;
      treeWoundMaster.dispose();
      woodHoleMaster.dispose();
      concreteSpallMaster.dispose();
      brickSpallMaster.dispose();
      metalPunctureMaster.dispose();
      mudCraterMaster.dispose();
      sandbagTearMaster.dispose();
      concreteRebarMaster.dispose();
      dirtClodMaster.dispose();
      concreteChunkMaster.dispose();
      brickChipMaster.dispose();
      woodSplinterMaster.dispose();
      barkFlakeMaster.dispose();
      treeWoundMat.dispose();
      woodHoleMat.dispose();
      concreteSpallMat.dispose();
      brickSpallMat.dispose();
      metalPunctureMat.dispose();
      mudCraterMat.dispose();
      sandbagTearMat.dispose();
      rawSplinterMat.dispose();
      rawBarkFlakeMat.dispose();
      rawConcreteChunkMat.dispose();
      rawBrickChipMat.dispose();
      rawDirtClodMat.dispose();
      rawRebarMat.dispose();
      for (const tex of worldDamageTextures) {
        tex.dispose();
      }
      worldDamageTextures.length = 0;
      droppedMagMats.forEach((mat) => mat.dispose());
      droppedMagMats.clear();
      microTex.fabricBump.dispose();
      microTex.grimeBump.dispose();
      playerTablet?.dispose();
      playerTablet = null;
      playerWeapon?.dispose();
      playerWeapon = null;
      weaponMount?.dispose();
      weaponMount = null;
      disposePlayerBody();
      npcSoldiers.forEach(disposeNpcVisuals);
      npcSoldiers = [];
      ragdollPhysics?.disposeAllRagdolls();
      ragdollPhysics = null;
      tabletContainer?.dispose();
      tabletContainer = null;
      enemyContainer?.dispose();
      enemyContainer = null;
      weaponContainers.forEach((c) => c.dispose());
      weaponContainers.clear();
    },
  };
}

export interface LobbyRiggedSoldierHandle {
  root: TransformNode;
  pivot: TransformNode;
  headAttach?: TransformNode;
  balaclavaMesh?: Mesh;
  spineNode?: TransformNode;
  rightUpLegNode?: TransformNode;
  heldWeapon?: WeaponAttachment;
  meshes: AbstractMesh[];
  prepareSwatAppearance: () => Promise<void>;
  updatePose: (elapsedSec: number) => void;
  setShadowGenerator: (sg: ShadowGenerator | null) => void;
  dispose: () => void;
}

function paintSwatCamoOnDynamicTexture(
  dynTex: DynamicTexture,
  srcCanvas: HTMLCanvasElement | null,
  role: 'jacket' | 'pants' | 'gloves',
  invertY: boolean,
  scene: Scene,
  variant: 'lobby' | 'player' = 'lobby'
): void {
  const texSize = dynTex.getSize();
  const w = texSize.width || 512;
  const h = texSize.height || 512;
  const ctx = dynTex.getContext() as unknown as CanvasRenderingContext2D;

  if (srcCanvas) {
    const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!srcCtx) return;
    const img = srcCtx.getImageData(0, 0, w, h);
    const d = img.data;

    // Remap enemy olive/brown camo pixels into SWAT MultiCam-Black / Slate-Charcoal & Tactical Grey
    // while keeping 100% of original seams, zippers, pockets, folds, and gear contrast.
    const isPlayer = variant === 'player';
    const gain = role === 'gloves' ? 0.33 : role === 'pants' ? (isPlayer ? 0.44 : 0.42) : (isPlayer ? 0.48 : 0.46);
    const coolR = role === 'gloves' ? 0.88 : isPlayer ? 0.93 : 0.84;
    const coolG = role === 'gloves' ? 0.92 : isPlayer ? 0.95 : 0.91;
    const coolB = role === 'gloves' ? 0.99 : isPlayer ? 0.99 : 1.08;

    for (let y = 0; y < h; y++) {
      const ny = y / h;
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = d[idx] / 255;
        const g = d[idx + 1] / 255;
        const b = d[idx + 2] / 255;

        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        // Extract original camo patch variance & enhance subtle SWAT MultiCam-Black & grey tones
        const patchSignal = Math.max(-0.22, Math.min(0.22, (g - r) * 0.85 + (r - b) * 0.45));
        const macroSwirl =
          Math.sin(x * 0.031 + Math.cos(ny * 14.0) * 1.8) *
          Math.cos(y * 0.027 - Math.sin((x / w) * 12.0) * 1.6);
        const swatCamoMod =
          role === 'gloves'
            ? 0
            : patchSignal * (isPlayer ? 0.22 : 0.18) + macroSwirl * (isPlayer ? 0.030 : 0.024);

        const baseVal = Math.pow(Math.max(0.02, lum), 1.12) * gain + swatCamoMod;
        const clamped = Math.max(0.028, Math.min(isPlayer ? 0.54 : 0.56, baseVal));

        d[idx] = Math.min(255, Math.max(0, Math.round(clamped * coolR * 255)));
        d[idx + 1] = Math.min(255, Math.max(0, Math.round(clamped * coolG * 255)));
        d[idx + 2] = Math.min(255, Math.max(0, Math.round(clamped * coolB * 255)));
      }
    }
    ctx.putImageData(img, 0, 0);
  } else {
    // Procedural SWAT MultiCam-Black & Charcoal-Grey base
    ctx.fillStyle = role === 'gloves' ? '#17191d' : variant === 'player' ? '#1e2024' : '#1d2128';
    ctx.fillRect(0, 0, w, h);
    const patches =
      variant === 'player'
        ? ['#111215', '#32363e', '#181a1e', '#454a54']
        : ['#101216', '#282d37', '#161b24', '#303642'];
    for (let i = 0; i < 48; i++) {
      ctx.fillStyle = patches[i % patches.length];
      ctx.beginPath();
      ctx.ellipse(
        (i * 97) % w,
        (i * 131) % h,
        22 + (i % 5) * 14,
        14 + (i % 4) * 11,
        (i * 0.7) % Math.PI,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }
  }

  dynTex.update(invertY);
  applyMaxAnisotropy(dynTex, scene);
}

function buildSwatCamoTextureSync(
  srcCanvas: HTMLCanvasElement | null,
  role: 'jacket' | 'pants' | 'gloves',
  invertY: boolean,
  scene: Scene,
  variant: 'lobby' | 'player' = 'lobby'
): DynamicTexture {
  const w = srcCanvas?.width ?? 512;
  const h = srcCanvas?.height ?? 512;
  const dynTex = new DynamicTexture(
    `${variant}SwatTex_${role}_${Math.random().toString(36).slice(2, 7)}`,
    { width: w, height: h },
    scene,
    true,
    Texture.TRILINEAR_SAMPLINGMODE,
    undefined,
    invertY
  );
  paintSwatCamoOnDynamicTexture(dynTex, srcCanvas, role, invertY, scene, variant);
  return dynTex;
}

export function createLobbyRiggedSoldier(
  soldierContainer: AssetContainer,
  akContainer: AssetContainer,
  scene: Scene,
  initialShadowGen: ShadowGenerator | null
): LobbyRiggedSoldierHandle {
  let activeShadowGen = initialShadowGen;
  const shadowAdapter = {
    addShadowCaster(mesh: AbstractMesh) {
      activeShadowGen?.addShadowCaster(mesh, false);
    },
    removeShadowCaster(mesh: AbstractMesh) {
      activeShadowGen?.removeShadowCaster(mesh, false);
    },
  } as unknown as TrenchWorld;

  const microTex = createTacticalMicroTextures(scene);
  tuneSoldierMaterials(soldierContainer, microTex, scene);
  tuneWeaponMaterials(akContainer, scene);

  const weaponContainers = new Map<WeaponId, AssetContainer>();
  weaponContainers.set('ak', akContainer);

  const inst = createSoldierInstance(
    soldierContainer,
    'lobby_op',
    'ak',
    weaponContainers,
    shadowAdapter,
    scene,
    microTex.fabricBump,
    microTex.grimeBump
  );

  // Reference Bodycam portrait shows clean ribbed dark balaclava without helmet
  if (inst.helmetMesh) {
    inst.helmetMesh.isVisible = false;
    inst.helmetMesh.setEnabled(false);
  }
  inst.meshes.forEach((m) => {
    if (!m.isVisible) {
      m.setEnabled(false);
    } else if (m.material instanceof PBRMaterial) {
      m.material.maxSimultaneousLights = 6;
    }
  });
  inst.heldWeapon?.meshes.forEach((m) => {
    if (!m.isVisible) {
      m.setEnabled(false);
    } else if (m.material instanceof PBRMaterial) {
      m.material.maxSimultaneousLights = 6;
    }
  });

  const swatMaterials: PBRMaterial[] = [];
  const swatTextures: DynamicTexture[] = [];

  const prepareSwatAppearance = async (): Promise<void> => {
    const decodeSource = async (tex: Texture): Promise<HTMLCanvasElement | null> => {
      const buf = (tex as unknown as { _buffer?: Uint8Array | ArrayBufferView; _mimeType?: string })
        ._buffer;
      const mime = (tex as unknown as { _mimeType?: string })._mimeType || 'image/jpeg';
      if (buf && typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
        try {
          const bytes =
            buf instanceof Uint8Array
              ? new Uint8Array(buf)
              : new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
          const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
          const canvas = document.createElement('canvas');
          canvas.width = bmp.width || 512;
          canvas.height = bmp.height || 512;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
          }
          bmp.close();
          return ctx ? canvas : null;
        } catch {
          return null;
        }
      }
      return null;
    };

    const decodedCache = new Map<number, HTMLCanvasElement | null>();
    for (const m of inst.meshes) {
      const role: 'jacket' | 'pants' | 'gloves' | null = /Object_8/i.test(m.name)
        ? 'jacket'
        : /Object_7/i.test(m.name)
          ? 'pants'
          : /Object_11/i.test(m.name)
            ? 'gloves'
            : null;
      if (!role) continue;
      const origMat = m.material;
      if (!(origMat instanceof PBRMaterial)) continue;

      const origTex = origMat.albedoTexture;
      let srcCanvas: HTMLCanvasElement | null = null;
      let invertY = false;
      if (origTex instanceof Texture) {
        invertY = Boolean(origTex.invertY);
        if (decodedCache.has(origTex.uniqueId)) {
          srcCanvas = decodedCache.get(origTex.uniqueId) ?? null;
        } else {
          srcCanvas = await decodeSource(origTex);
          decodedCache.set(origTex.uniqueId, srcCanvas);
        }
      }

      const swatTex = buildSwatCamoTextureSync(srcCanvas, role, invertY, scene);
      const clonedMat = origMat.clone(`lobbySwatMat_${role}`);
      clonedMat.albedoTexture = swatTex;
      clonedMat.albedoColor = Color3.White();
      clonedMat.roughness = role === 'gloves' ? 0.64 : 0.74;
      clonedMat.metallic = role === 'gloves' ? 0.08 : 0.06;
      clonedMat.environmentIntensity = 0.34;
      clonedMat.directIntensity = 1.24;
      clonedMat.maxSimultaneousLights = 6;
      if (!IS_MOBILE) {
        clonedMat.sheen.isEnabled = true;
        clonedMat.sheen.intensity = 0.2;
        clonedMat.sheen.roughness = 0.68;
        clonedMat.sheen.color = new Color3(0.26, 0.3, 0.38);
      }
      m.material = clonedMat;
      swatTextures.push(swatTex);
      swatMaterials.push(clonedMat);
    }
  };

  const j = inst.joints;
  const rPalmTarget = new Vector3();
  const lPalmTarget = new Vector3();
  const rPole = new Vector3();
  const lPole = new Vector3();
  const aimDir = new Vector3();
  const wRight = new Vector3();
  const wUp = new Vector3();
  const wFwd = new Vector3();
  const fDir = new Vector3();
  const pDir = new Vector3();
  const localPos = new Vector3();
  const akRotMat = new Matrix();
  const cantQ = Quaternion.RotationAxis(Vector3.Forward(), 0.14);

  const updatePose = (elapsedSec: number) => {
    const breath = Math.sin(elapsedSec * 1.45);
    const sway = Math.sin(elapsedSec * 0.48);

    // Grounded, balanced tactical standing stance (facing +Z, right = +X, left = -X)
    const hipDropM = 0.025;
    if (j.hips && j.hipsRestPos) {
      if (j.hipsDownLocal) {
        j.hipsDownLocal.scaleToRef(hipDropM, localPos);
        j.hipsRestPos.addToRef(localPos, j.hips.position);
      } else {
        j.hips.position.set(
          j.hipsRestPos.x,
          j.hipsRestPos.y - hipDropM * j.hipsUnitsPerMeter,
          j.hipsRestPos.z
        );
      }
    }

    applyJointRotation(
      j.leftUpLeg,
      j.leftUpLegRest,
      { cal: j.leftUpLegFwd, angle: 0.08 },
      { cal: j.leftUpLegOut, angle: 0.09 },
      { cal: j.leftUpLegTwist, angle: 0.08 }
    );
    applyJointRotation(
      j.rightUpLeg,
      j.rightUpLegRest,
      { cal: j.rightUpLegFwd, angle: -0.05 },
      { cal: j.rightUpLegOut, angle: 0.09 },
      { cal: j.rightUpLegTwist, angle: 0.06 }
    );
    applyJointRotation(j.leftLeg, j.leftLegRest, { cal: j.leftLegBend, angle: 0.14 });
    applyJointRotation(j.rightLeg, j.rightLegRest, { cal: j.rightLegBend, angle: 0.11 });
    applyJointRotation(j.leftFoot, j.leftFootRest, { cal: j.leftFootDrop, angle: -0.05 });
    applyJointRotation(j.rightFoot, j.rightFootRest, { cal: j.rightFootDrop, angle: -0.04 });

    applyJointRotation(
      j.spine,
      j.spineRest,
      { cal: j.spineLeanFwd, angle: 0.04 + breath * 0.012 },
      { cal: j.spineLeanSide, angle: sway * 0.014 }
    );
    applyJointRotation(
      j.neck,
      j.neckRest,
      { cal: j.neckPitch, angle: -0.02 + breath * 0.008 },
      { cal: j.neckRoll, angle: sway * 0.01 }
    );
    applyJointRotation(
      j.head,
      j.headRest,
      { cal: j.headYaw, angle: 0.05 + sway * 0.022 },
      { cal: j.headPitch, angle: 0.02 - breath * 0.008 },
      { cal: j.headRoll, angle: -0.02 }
    );

    inst.root.computeWorldMatrix(true);
    j.hips?.computeWorldMatrix(true);
    j.spine?.computeWorldMatrix(true);
    j.neck?.computeWorldMatrix(true);
    j.head?.computeWorldMatrix(true);
    inst.headAttach?.computeWorldMatrix(true);
    j.rightUpLeg?.computeWorldMatrix(true);
    j.rightIK?.arm.computeWorldMatrix(true);
    j.leftIK?.arm.computeWorldMatrix(true);

    // Position AK-74 across upper chest/mid-torso at low-ready patrol angle
    const held = inst.heldWeapon;
    if (held && j.rightIK && j.leftIK) {
      held.root.position.set(0.054, 1.21 + breath * 0.004, 0.228);
      // Barrel points forward (+Z) and slightly left (-X) & slightly downward (-Y)
      aimDir.set(-0.56, -0.22, 0.8).normalize();
      Vector3.CrossToRef(Vector3.Up(), aimDir, wRight);
      if (wRight.lengthSquared() < 1e-6) wRight.set(1, 0, 0);
      else wRight.normalize();
      Vector3.CrossToRef(aimDir, wRight, wUp).normalize();
      Matrix.FromXYZAxesToRef(wRight, wUp, aimDir, akRotMat);
      if (!held.root.rotationQuaternion) held.root.rotationQuaternion = new Quaternion();
      Quaternion.FromRotationMatrixToRef(akRotMat, held.root.rotationQuaternion);
      // Slight cant so magazine tilts naturally outward away from chest
      held.root.rotationQuaternion.multiplyInPlace(cantQ);
      held.root.computeWorldMatrix(true);

      const wMat = held.root.getWorldMatrix();
      Vector3.TransformNormalToRef(Vector3.Right(), wMat, wRight).normalize();
      Vector3.TransformNormalToRef(Vector3.Up(), wMat, wUp).normalize();
      Vector3.TransformNormalToRef(Vector3.Forward(), wMat, wFwd).normalize();

      // Right hand (+X) on AK pistol grip, left hand (-X) on AK handguard
      localPos.set(0.015, -0.022, -0.015);
      Vector3.TransformCoordinatesToRef(localPos, wMat, rPalmTarget);
      localPos.set(-0.012, 0.024, 0.225);
      Vector3.TransformCoordinatesToRef(localPos, wMat, lPalmTarget);

      const rArmAbs = j.rightIK.arm.absolutePosition;
      const lArmAbs = j.leftIK.arm.absolutePosition;
      rPole.set(rArmAbs.x + 0.34, rArmAbs.y - 0.24, rArmAbs.z - 0.06);
      lPole.set(lArmAbs.x - 0.34, lArmAbs.y - 0.24, lArmAbs.z - 0.04);

      fDir.set(
        wFwd.x * 0.94 + wUp.x * -0.32,
        wFwd.y * 0.94 + wUp.y * -0.32,
        wFwd.z * 0.94 + wUp.z * -0.32
      );
      pDir.set(
        wRight.x * -0.95 + wUp.x * 0.28,
        wRight.y * -0.95 + wUp.y * 0.28,
        wRight.z * -0.95 + wUp.z * 0.28
      );
      solveTwoBoneArmIK(j.rightIK, rPalmTarget, 0.072, rPole, fDir, pDir, 1.18, 0.56, 0.58);

      fDir.set(
        wRight.x * 0.94 + wUp.x * 0.28 + wFwd.x * 0.16,
        wRight.y * 0.94 + wUp.y * 0.28 + wFwd.y * 0.16,
        wRight.z * 0.94 + wUp.z * 0.28 + wFwd.z * 0.16
      );
      pDir.set(
        wUp.x * 0.95 + wRight.x * -0.3,
        wUp.y * 0.95 + wRight.y * -0.3,
        wUp.z * 0.95 + wRight.z * -0.3
      );
      solveTwoBoneArmIK(j.leftIK, lPalmTarget, 0.072, lPole, fDir, pDir, 0.82, 0.72, 0.58);

      inst.root.computeWorldMatrix(true);
    }
  };

  updatePose(0);

  return {
    root: inst.root,
    pivot: inst.pivot,
    headAttach: inst.headAttach,
    balaclavaMesh: inst.balaclavaMesh,
    spineNode: j.spine,
    rightUpLegNode: j.rightUpLeg,
    heldWeapon: inst.heldWeapon,
    meshes: inst.meshes,
    prepareSwatAppearance,
    updatePose,
    setShadowGenerator(sg: ShadowGenerator | null) {
      if (activeShadowGen === sg) return;
      if (activeShadowGen) {
        inst.meshes.forEach((m) => activeShadowGen?.removeShadowCaster(m, false));
        inst.heldWeapon?.meshes.forEach((m) => activeShadowGen?.removeShadowCaster(m, false));
      }
      activeShadowGen = sg;
      if (sg) {
        inst.meshes.forEach((m) => {
          if (m.isVisible) sg.addShadowCaster(m, false);
        });
        inst.heldWeapon?.meshes.forEach((m) => {
          if (m.isVisible) sg.addShadowCaster(m, false);
        });
      }
    },
    dispose() {
      swatMaterials.forEach((m) => m.dispose());
      swatTextures.forEach((t) => t.dispose());
      inst.dispose();
      microTex.fabricBump.dispose();
      microTex.grimeBump.dispose();
    },
  };
}


