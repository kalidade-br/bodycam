import '@babylonjs/loaders/glTF';
import {
  AbstractMesh,
  AssetContainer,
  Bone,
  BoundingInfo,
  Camera,
  Color3,
  DynamicTexture,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  Quaternion,
  Scene,
  SceneLoader,
  Skeleton,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import type { ProceduralAudio } from '../audio/proceduralAudio';
import {
  SOLDIER_PROFILES,
  WEAPON_PROFILES,
  type FaceBlurBox,
  type SoldierId,
  type WeaponId,
} from '../types/bodycam';
import type { CombatStatsSnapshot, DynamicObstacle, PlayerBodyState } from './playerController';
import type { TrenchWorld } from './trenchWorld';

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

interface TacticalMaskMaterials {
  enemyBalaclavaMat: PBRMaterial;
  allyBalaclavaMat: PBRMaterial;
  goggleFrameMat: PBRMaterial;
  goggleLensMat: PBRMaterial;
  darkEyewearMat: PBRMaterial;
  dispose: () => void;
}

interface RiggedJoints {
  hips?: TransformNode;
  hipsRestPos?: Vector3;
  hipsUnitsPerMeter: number;
  hipsDownLocal?: Vector3;
  spine?: TransformNode;
  spineRest?: Quaternion;
  spineLeanFwd?: AxisCalibration;
  spineLeanSide?: AxisCalibration;
  head?: TransformNode;
  headRest?: Quaternion;
  headYaw?: AxisCalibration;
  headPitch?: AxisCalibration;
  headRoll?: AxisCalibration;
  neck?: TransformNode;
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
  rightUpLeg?: TransformNode;
  rightUpLegRest?: Quaternion;
  rightUpLegFwd?: AxisCalibration;
  leftLeg?: TransformNode;
  leftLegRest?: Quaternion;
  leftLegBend?: AxisCalibration;
  rightLeg?: TransformNode;
  rightLegRest?: Quaternion;
  rightLegBend?: AxisCalibration;
  leftFoot?: TransformNode;
  rightFoot?: TransformNode;
  leftIK?: HandIKNodes;
  rightIK?: HandIKNodes;
}

interface WeaponAttachment {
  root: TransformNode;
  alignNode: TransformNode;
  weaponId: WeaponId;
  magMainBone?: TransformNode;
  magMainRestPos?: Vector3;
  magMainDownLocal?: Vector3;
  boltBone?: TransformNode;
  boltRestPos?: Vector3;
  boltBackLocal?: Vector3;
  pistolMagMesh?: AbstractMesh;
  pistolMagRestPos?: Vector3;
  pistolSlideMeshes?: Array<{ mesh: AbstractMesh; restPos: Vector3 }>;
  dispose: () => void;
}

interface FirstPersonArmsRig {
  root: TransformNode;
  pivot: TransformNode;
  leftIK: HandIKNodes;
  rightIK: HandIKNodes;
  dispose: () => void;
}

interface SoldierInstance {
  id: SoldierId;
  root: TransformNode;
  pivot: TransformNode;
  basePivotRot: Quaternion;
  meshes: AbstractMesh[];
  joints: RiggedJoints;
  isRigged: boolean;
  hasBuiltInWeapon: boolean;
  isFirstPerson: boolean;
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
  dispose: () => void;
  heldWeapon?: WeaponAttachment;
}

type NpcCombatStatus = 'active' | 'downed' | 'crawling' | 'dead';
type HitZone = 'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

interface BulletWound {
  mesh: Mesh;
  bleedTimer: number;
  dripAccum: number;
}

interface BloodPoolDecal {
  mesh: Mesh;
  currentScale: number;
  targetScale: number;
}

type DeathStyle = 'supine_sprawl' | 'prone_sprawl' | 'side_crumple' | 'wall_slump';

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
  soldierId: SoldierId;
  team: 'ally' | 'enemy';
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
  flinchTimer: number;
  recoilKick: number;
  fireCooldown: number;
  burstRemaining: number;
  coverTimer: number;
  alertTimer: number;
  lastThreatX: number;
  lastThreatZ: number;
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
  settledDead: boolean;
  losCheckTimer: number;
  cachedThreatNpcIdx: number; // -2 none, -1 player, >=0 npcSoldiers index
}

interface ActiveTracer {
  mesh: AbstractMesh;
  age: number;
  maxAge: number;
}

interface ActiveBurstParticle {
  mesh: AbstractMesh;
  vel: Vector3;
  angVel?: Vector3;
  gravityScale?: number;
  mode?: 'fade' | 'smoke' | 'shell';
}

interface ActiveBurst {
  particles: ActiveBurstParticle[];
  age: number;
  maxAge: number;
  isBloodBurst?: boolean;
}

export interface CombatCallbacks {
  onPlayerHit?: (damage: number, fromX: number, fromZ: number) => void;
  onPlayerSuppression?: (amount: number) => void;
  onPlayerRecoil?: (
    pitchKick: number,
    yawKick: number,
    rollKick?: number,
    climbFraction?: number
  ) => void;
}

export interface SoldierSystemHandle {
  setSelection: (soldierId: SoldierId, weaponId: WeaponId) => void;
  triggerReload: () => void;
  resetCombat: () => void;
  getDynamicObstacles: () => DynamicObstacle[];
  getCombatTelemetry: () => CombatStatsSnapshot;
  update: (
    dt: number,
    elapsedSec: number,
    playerState: PlayerBodyState,
    camera: Camera,
    wantsFire?: boolean,
    hasShotTap?: boolean,
    onShotTapConsumed?: () => void
  ) => FaceBlurBox[];
  getLoadState: () => 'loading' | 'ready' | 'error';
  dispose: () => void;
}

const NPC_RADIUS = 0.36;
const NPC_HEIGHT = 1.76;

const PATROL_ALLY_A: Array<[number, number]> = [
  [3.5, 1.0],
  [9.0, -0.8],
  [16.5, 3.0],
  [9.0, -0.8],
  [0.0, 2.0],
  [-9.0, 0.2],
  [-15.5, 3.0],
  [-9.0, 0.2],
  [0.0, 2.0],
];

const PATROL_ALLY_B: Array<[number, number]> = [
  [1.2, 8.2],
  [-1.8, 16.0],
  [-2.8, 22.0],
  [-1.8, 16.0],
  [1.3, 9.5],
  [0.0, 2.2],
];

const PATROL_ENEMY_WEST: Array<[number, number]> = [
  [-16.0, 39.5],
  [-6.0, 37.0],
  [4.0, 40.0],
  [-6.0, 37.0],
];

const PATROL_ENEMY_EAST: Array<[number, number]> = [
  [19.5, 38.5],
  [8.0, 41.0],
  [14.0, 39.5],
  [21.0, 38.2],
];

const PATROL_ENEMY_RUINS: Array<[number, number]> = [
  [16.2, 20.5],
  [15.2, 25.0],
  [16.0, 31.8],
  [15.2, 25.0],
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

function applyJointRotation(
  joint: TransformNode | undefined,
  rest: Quaternion | undefined,
  rotA?: { cal?: AxisCalibration; angle: number },
  rotB?: { cal?: AxisCalibration; angle: number },
  rotC?: { cal?: AxisCalibration; angle: number }
): void {
  if (!joint || !rest) return;
  let q = rest.clone();
  if (rotA?.cal && Math.abs(rotA.angle) > 0.0005) {
    q = q.multiply(Quaternion.RotationAxis(rotA.cal.axis, rotA.angle * rotA.cal.sign));
  }
  if (rotB?.cal && Math.abs(rotB.angle) > 0.0005) {
    q = q.multiply(Quaternion.RotationAxis(rotB.cal.axis, rotB.angle * rotB.cal.sign));
  }
  if (rotC?.cal && Math.abs(rotC.angle) > 0.0005) {
    q = q.multiply(Quaternion.RotationAxis(rotC.cal.axis, rotC.angle * rotC.cal.sign));
  }
  joint.rotationQuaternion = q;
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

  const dot = Math.max(-1, Math.min(1, Vector3.Dot(_obCurDir, _obTargetDir)));
  if (dot < 0.99998) {
    Vector3.CrossToRef(_obTargetDir, _obCurDir, _obWorldAxis);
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
        const sign = Vector3.Dot(_obCross, _obTargetDir) >= 0 ? 1 : -1;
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
function solveTwoBoneArmIK(
  ik: HandIKNodes,
  targetPalmWorldPos: Vector3,
  palmOffsetMeters: number,
  poleWorldPos: Vector3,
  desiredFingerDir: Vector3,
  desiredPalmDir: Vector3,
  fingerCurl: number,
  indexCurl: number,
  thumbCurl: number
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
  const armTwistTarget = _ikPalmPerp.lengthSquared() > 1e-4 ? desiredPalmDir : _ikBendDir;

  // Match upper-arm and forearm twist references toward desiredPalmDir so neither the elbow nor wrist pinches
  orientBoneToWorldDir(ik.arm, ik.foreArm, _ikElbowDir, armTwistTarget, ik.armPalmRefLocal);
  _ikTargetWrist.subtractToRef(ik.foreArm.absolutePosition, _ikForeTarget);
  orientBoneToWorldDir(
    ik.foreArm,
    ik.hand,
    _ikForeTarget,
    desiredPalmDir,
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
  side: 'Left' | 'Right'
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

  // Capture exact hand, upper-arm & forearm local axes that point along Hand+Z (palm direction) in anatomical rest pose
  const handPalmWorld = Vector3.TransformNormal(Vector3.Forward(), hand.getWorldMatrix());
  const handPalmRefLocal = Vector3.Forward();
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
  isFirstPerson: boolean,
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
  const nodes: TransformNode[] = [];

  const mkJoint = (
    name: string,
    parentTN: TransformNode | null,
    parentBone: Bone | null,
    wx: number,
    wy: number,
    wz: number
  ) => {
    const tn = new TransformNode(`${tag}_${name}`, scene);
    tn.parent = parentTN ?? bodyMesh;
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
  // 10 LeftArm, 11 LeftForeArm, 12 LeftHand, 13 RightArm, 14 RightForeArm, 15 RightHand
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

  const lArm = mkJoint('LeftArm', spine.tn, spine.bone, -0.175, 1.40, 0.01);
  const lFore = mkJoint('LeftForeArm', lArm.tn, lArm.bone, -0.275, 1.16, 0.09);
  mkJoint('LeftHand', lFore.tn, lFore.bone, -0.095, 1.08, 0.23);

  const rArm = mkJoint('RightArm', spine.tn, spine.bone, 0.175, 1.40, 0.01);
  const rFore = mkJoint('RightForeArm', rArm.tn, rArm.bone, 0.275, 1.16, 0.09);
  mkJoint('RightHand', rFore.tn, rFore.bone, 0.095, 1.08, 0.23);

  const nVerts = pos.length / 3;
  const idx = new Float32Array(nVerts * 4);
  const wts = new Float32Array(nVerts * 4);

  for (let i = 0; i < nVerts; i++) {
    const wp = Vector3.TransformCoordinates(
      new Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]),
      bodyWM
    );
    const wx = wp.x;
    const wy = wp.y;
    const wz = wp.z;

    let b0 = 1;
    let b1 = 0;
    let w0 = 1;
    let w1 = 0;

    if (wy > 1.46 && wz < 0.22) {
      const t = Math.max(0, Math.min(1, (wy - 1.46) / 0.08));
      b0 = 2;
      b1 = 1;
      w0 = t;
      w1 = 1 - t;
    } else if (wy < 0.90) {
      const isLeft = wx < 0;
      const upIdx = isLeft ? 4 : 7;
      const lowIdx = isLeft ? 5 : 8;
      const crotchBlend = Math.max(0, 1 - Math.abs(wx) / 0.045);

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
      } else {
        b0 = lowIdx;
        w0 = 1;
      }
    } else if (wy >= 0.91 && wy <= 1.50 && (Math.abs(wx) > 0.162 || (wy < 1.36 && wz > 0.168))) {
      // Assign 1.glb upper arms, elbows, forearms, wrists, and front hands to articulated arm bones
      const isLeftSide = Math.abs(wx) > 0.162 ? wx < 0 : wx < 0.01;
      const armB = isLeftSide ? 10 : 13;
      const foreB = isLeftSide ? 11 : 14;
      const handB = isLeftSide ? 12 : 15;

      if (wz > 0.168 && Math.abs(wx) <= 0.168) {
        const t = Math.max(0, Math.min(1, (wz - 0.168) / 0.045));
        b0 = handB;
        b1 = foreB;
        w0 = 0.65 + 0.35 * t;
        w1 = 1 - w0;
      } else if (wz > 0.13) {
        b0 = handB;
        b1 = foreB;
        w0 = 0.6;
        w1 = 0.4;
      } else if (wy < 1.24) {
        const t = Math.max(0, Math.min(1, (1.24 - wy) / 0.08));
        b0 = foreB;
        b1 = armB;
        w0 = 0.5 + 0.5 * t;
        w1 = 1 - w0;
      } else {
        const shT = Math.max(0, Math.min(1, (Math.abs(wx) - 0.162) / 0.032));
        b0 = armB;
        b1 = 1;
        w0 = 0.55 + 0.45 * shT;
        w1 = 1 - w0;
      }
    } else if (wy < 0.98) {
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

  const worldScale = Vector3.TransformNormal(Vector3.Up(), bodyWM).length();
  const padLocal = 1.8 / Math.max(0.01, worldScale);
  const padVec = new Vector3(padLocal, padLocal, padLocal);

  bodyMesh.skeleton = skel;
  bodyMesh.numBoneInfluencers = 4;
  if (isFirstPerson) {
    bodyMesh.alwaysSelectAsActiveMesh = true;
  } else {
    const bi = bodyMesh.getBoundingInfo();
    bodyMesh.setBoundingInfo(new BoundingInfo(bi.minimum.subtract(padVec), bi.maximum.add(padVec)));
    bodyMesh.doNotSyncBoundingInfo = true;
  }
  bodyMesh.setVerticesData(VertexBuffer.MatricesIndicesKind, idx, false, 4);
  bodyMesh.setVerticesData(VertexBuffer.MatricesWeightsKind, wts, false, 4);

  // Weight 1.glb's built-in rifle (meshes[1..]) cleanly to RightHand (bone 15) so it aims & drops rigidly without tearing
  for (let mIdx = 1; mIdx < meshes.length; mIdx++) {
    const rm = meshes[mIdx];
    const rPos = rm.getVerticesData('position');
    if (!rPos) continue;
    const rn = rPos.length / 3;
    const rIdx = new Float32Array(rn * 4);
    const rWts = new Float32Array(rn * 4);
    for (let i = 0; i < rn; i++) {
      rIdx[i * 4] = 15;
      rWts[i * 4] = 1;
    }
    rm.skeleton = skel;
    rm.numBoneInfluencers = 4;
    if (isFirstPerson) {
      rm.alwaysSelectAsActiveMesh = true;
    } else {
      const rbi = rm.getBoundingInfo();
      rm.setBoundingInfo(new BoundingInfo(rbi.minimum.subtract(padVec), rbi.maximum.add(padVec)));
      rm.doNotSyncBoundingInfo = true;
    }
    rm.setVerticesData(VertexBuffer.MatricesIndicesKind, rIdx, false, 4);
    rm.setVerticesData(VertexBuffer.MatricesWeightsKind, rWts, false, 4);
  }

  return { skeleton: skel, nodes };
}

function createTacticalMicroTextures(scene: Scene): { fabricBump: DynamicTexture; grimeBump: DynamicTexture } {
  const size = 256;
  const fabricBump = new DynamicTexture('tacticalFabricBump', { width: size, height: size }, scene, true);
  const fctx = fabricBump.getContext() as unknown as CanvasRenderingContext2D;
  const fImg = fctx.createImageData(size, size);
  const fData = fImg.data;
  for (let y = 0; y < size; y += 2) {
    const yGrid = y % 16 === 0;
    for (let x = 0; x < size; x += 2) {
      const grid = x % 16 === 0 || yGrid ? 28 : 0;
      const weave = ((x + y) % 4 === 0 ? 12 : -10) + grid;
      const jitter = Math.floor((Math.random() - 0.5) * 26);
      const v = Math.max(20, Math.min(235, 128 + weave + jitter));
      for (let dy = 0; dy < 2; dy++) {
        const row = (y + dy) * size;
        for (let dx = 0; dx < 2; dx++) {
          const p = (row + x + dx) * 4;
          fData[p] = v;
          fData[p + 1] = v;
          fData[p + 2] = v;
          fData[p + 3] = 255;
        }
      }
    }
  }
  fctx.putImageData(fImg, 0, 0);
  fabricBump.update();
  fabricBump.wrapU = Texture.WRAP_ADDRESSMODE;
  fabricBump.wrapV = Texture.WRAP_ADDRESSMODE;
  fabricBump.uScale = 14;
  fabricBump.vScale = 14;

  const grimeBump = new DynamicTexture('tacticalGrimeBump', { width: size, height: size }, scene, true);
  const gctx = grimeBump.getContext() as unknown as CanvasRenderingContext2D;
  const gImg = gctx.createImageData(size, size);
  const gData = gImg.data;
  for (let i = 0; i < gData.length; i += 4) {
    gData[i] = 128;
    gData[i + 1] = 128;
    gData[i + 2] = 128;
    gData[i + 3] = 255;
  }
  for (let i = 0; i < 4200; i++) {
    const px = Math.floor(Math.random() * (size - 2));
    const py = Math.floor(Math.random() * (size - 2));
    const v = 72 + Math.floor(Math.random() * 110);
    for (let dy = 0; dy < 2; dy++) {
      const row = (py + dy) * size;
      for (let dx = 0; dx < 2; dx++) {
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
  grimeBump.uScale = 8;
  grimeBump.vScale = 8;

  return { fabricBump, grimeBump };
}

function createTacticalMaskMaterials(
  scene: Scene,
  fabricBump: DynamicTexture
): TacticalMaskMaterials {
  const enemyBalaclavaMat = new PBRMaterial('enemyBalaclavaMat', scene);
  enemyBalaclavaMat.albedoColor = new Color3(0.052, 0.056, 0.054);
  enemyBalaclavaMat.roughness = 0.92;
  enemyBalaclavaMat.metallic = 0.0;
  enemyBalaclavaMat.bumpTexture = fabricBump;
  enemyBalaclavaMat.bumpTexture.level = 0.48;
  enemyBalaclavaMat.sheen.isEnabled = true;
  enemyBalaclavaMat.sheen.intensity = 0.24;
  enemyBalaclavaMat.sheen.color = new Color3(0.24, 0.26, 0.25);
  enemyBalaclavaMat.backFaceCulling = false;
  enemyBalaclavaMat.environmentIntensity = 0.72;
  enemyBalaclavaMat.directIntensity = 1.08;

  const allyBalaclavaMat = new PBRMaterial('allyBalaclavaMat', scene);
  allyBalaclavaMat.albedoColor = new Color3(0.115, 0.145, 0.105);
  allyBalaclavaMat.roughness = 0.90;
  allyBalaclavaMat.metallic = 0.0;
  allyBalaclavaMat.bumpTexture = fabricBump;
  allyBalaclavaMat.bumpTexture.level = 0.48;
  allyBalaclavaMat.sheen.isEnabled = true;
  allyBalaclavaMat.sheen.intensity = 0.24;
  allyBalaclavaMat.sheen.color = new Color3(0.30, 0.34, 0.26);
  allyBalaclavaMat.backFaceCulling = false;
  allyBalaclavaMat.environmentIntensity = 0.76;
  allyBalaclavaMat.directIntensity = 1.10;

  const goggleFrameMat = new PBRMaterial('tacticalGoggleFrameMat', scene);
  goggleFrameMat.albedoColor = new Color3(0.032, 0.034, 0.036);
  goggleFrameMat.roughness = 0.56;
  goggleFrameMat.metallic = 0.14;
  goggleFrameMat.backFaceCulling = false;
  goggleFrameMat.environmentIntensity = 0.85;

  const goggleLensMat = new PBRMaterial('tacticalGoggleLensMat', scene);
  goggleLensMat.albedoColor = new Color3(0.015, 0.018, 0.022);
  goggleLensMat.roughness = 0.10;
  goggleLensMat.metallic = 0.48;
  goggleLensMat.backFaceCulling = false;
  goggleLensMat.environmentIntensity = 1.35;
  goggleLensMat.directIntensity = 1.15;

  const darkEyewearMat = new PBRMaterial('tacticalDarkEyewearMat', scene);
  darkEyewearMat.albedoColor = new Color3(0.018, 0.020, 0.024);
  darkEyewearMat.roughness = 0.11;
  darkEyewearMat.metallic = 0.44;
  darkEyewearMat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
  darkEyewearMat.alpha = 1.0;
  darkEyewearMat.forceDepthWrite = true;
  darkEyewearMat.backFaceCulling = false;
  darkEyewearMat.environmentIntensity = 1.32;

  return {
    enemyBalaclavaMat,
    allyBalaclavaMat,
    goggleFrameMat,
    goggleLensMat,
    darkEyewearMat,
    dispose() {
      enemyBalaclavaMat.dispose();
      allyBalaclavaMat.dispose();
      goggleFrameMat.dispose();
      goggleLensMat.dispose();
      darkEyewearMat.dispose();
    },
  };
}

function tuneSoldierMaterials(
  id: SoldierId,
  container: AssetContainer,
  microTex: { fabricBump: DynamicTexture; grimeBump: DynamicTexture }
): void {
  let eyelashMat: PBRMaterial | null = null;

  container.materials.forEach((mat) => {
    if (!(mat instanceof PBRMaterial)) return;
    const name = mat.name.toLowerCase();

    if (id === 1) {
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
      mat.useAlphaFromAlbedoTexture = false;
      mat.forceDepthWrite = true;
      mat.roughness = 0.84;
      mat.metallic = 0.04;
      if (!mat.bumpTexture) {
        mat.bumpTexture = microTex.fabricBump;
        mat.bumpTexture.level = 0.32;
      }
      mat.sheen.isEnabled = true;
      mat.sheen.intensity = 0.18;
      mat.sheen.color = new Color3(0.32, 0.34, 0.30);
      mat.environmentIntensity = 0.78;
      mat.directIntensity = 1.14;
    } else if (id === 3) {
      if (name.includes('eyewear')) {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        mat.needDepthPrePass = true;
        mat.alpha = 0.88;
        mat.roughness = 0.12;
        mat.metallic = 0.25;
        mat.environmentIntensity = 1.15;
      } else if (name.includes('body')) {
        eyelashMat = mat.clone('eyelashAlphaTestMat');
        eyelashMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
        eyelashMat.alphaCutOff = 0.48;
        eyelashMat.useAlphaFromAlbedoTexture = true;
        eyelashMat.backFaceCulling = false;
        eyelashMat.roughness = 0.72;
        eyelashMat.metallic = 0.0;

        mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
        mat.useAlphaFromAlbedoTexture = false;
        mat.forceDepthWrite = true;
        mat.backFaceCulling = true;
        mat.roughness = 0.56;
        mat.metallic = 0.0;
        mat.subSurface.isTranslucencyEnabled = false;
        mat.environmentIntensity = 0.76;
        mat.directIntensity = 1.08;
      } else {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
        mat.useAlphaFromAlbedoTexture = false;
        mat.forceDepthWrite = true;
        mat.backFaceCulling = false;
        const isBootOrGlove = name.includes('shoe') || name.includes('glove');
        mat.roughness = isBootOrGlove ? 0.62 : 0.86;
        mat.metallic = isBootOrGlove ? 0.06 : 0.02;
        if (!mat.bumpTexture) {
          mat.bumpTexture = isBootOrGlove ? microTex.grimeBump : microTex.fabricBump;
          mat.bumpTexture.level = isBootOrGlove ? 0.26 : 0.38;
        }
        if (!isBootOrGlove) {
          mat.sheen.isEnabled = true;
          mat.sheen.intensity = 0.20;
          mat.sheen.color = new Color3(0.32, 0.34, 0.31);
        }
        mat.environmentIntensity = 0.78;
        mat.directIntensity = 1.10;
      }
    }
  });

  if (id === 3 && eyelashMat) {
    container.meshes.forEach((m) => {
      if (
        m.name.includes('Object_7') ||
        (m.name.includes('default_Bodymat') && m.getTotalVertices() < 500)
      ) {
        m.material = eyelashMat;
      }
    });
  }
}

function tuneWeaponMaterials(container: AssetContainer): void {
  container.materials.forEach((mat) => {
    if (!(mat instanceof PBRMaterial)) return;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    mat.useAlphaFromAlbedoTexture = false;
    mat.forceDepthWrite = true;
    mat.environmentIntensity = 0.92;
    mat.directIntensity = 1.18;
  });
}

function createNormalizedWeapon(
  weaponId: WeaponId,
  container: AssetContainer,
  tag: string,
  world: TrenchWorld,
  scene: Scene,
  castShadow: boolean,
  alwaysActive = false
): WeaponAttachment {
  const inst = container.instantiateModelsToScene((name) => `wpn_${tag}_${name}`, false);
  inst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  const root = new TransformNode(`wpnRoot_${tag}`, scene);
  const alignNode = new TransformNode(`wpnAlign_${tag}`, scene);
  alignNode.parent = root;

  inst.rootNodes.forEach((rn) => {
    rn.parent = alignNode;
  });

  const meshes: AbstractMesh[] = [];
  const transformNodes: TransformNode[] = [];
  const collect = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        node.isPickable = false;
        node.receiveShadows = true;
        if (alwaysActive) node.alwaysSelectAsActiveMesh = true;
        if (castShadow) world.addShadowCaster(node);
        meshes.push(node);
      }
    } else if (node instanceof TransformNode) {
      transformNodes.push(node);
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) collect(c);
    });
  };
  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) collect(rn);
  });

  let magMainBone: TransformNode | undefined;
  let boltBone: TransformNode | undefined;
  if (weaponId === 'ak47') {
    const floatingMag = findNodeByRegex(transformNodes, /Bone\.002_01/i);
    if (floatingMag) {
      floatingMag.scaling.setAll(0);
    }
    magMainBone = findNodeByRegex(transformNodes, /Bone\.001_02/i);
    boltBone = findNodeByRegex(transformNodes, /Bone\.003_03/i);
    alignNode.rotation.set(0, Math.PI, 0);
  } else {
    alignNode.rotation.set(0, -Math.PI / 2, 0);
  }

  root.computeWorldMatrix(true);
  let minV = new Vector3(Infinity, Infinity, Infinity);
  let maxV = new Vector3(-Infinity, -Infinity, -Infinity);

  const skel = meshes[0]?.skeleton;
  if (weaponId === 'ak47' && meshes.length > 0 && skel) {
    const m = meshes[0];
    m.computeWorldMatrix(true);
    skel.prepare();
    const mats = skel.getTransformMatrices(m);
    const posData = m.getVerticesData('position');
    const jData = m.getVerticesData('matricesIndices');
    const wData = m.getVerticesData('matricesWeights');
    const wm = m.getWorldMatrix();
    if (posData && jData && wData) {
      for (let i = 0; i < posData.length / 3; i++) {
        if (jData[i * 4] === 2 && wData[i * 4] > 0.5) continue;
        const p = new Vector3(posData[i * 3], posData[i * 3 + 1], posData[i * 3 + 2]);
        let sx = 0;
        let sy = 0;
        let sz = 0;
        for (let k = 0; k < 4; k++) {
          const w = wData[i * 4 + k];
          if (w <= 0) continue;
          const jm = Matrix.FromArray(mats, jData[i * 4 + k] * 16);
          const tp = Vector3.TransformCoordinates(p, jm);
          sx += tp.x * w;
          sy += tp.y * w;
          sz += tp.z * w;
        }
        const wp = Vector3.TransformCoordinates(new Vector3(sx, sy, sz), wm);
        minV = Vector3.Minimize(minV, wp);
        maxV = Vector3.Maximize(maxV, wp);
      }
    }
  } else {
    meshes.forEach((m) => {
      m.computeWorldMatrix(true);
      const bi = m.getBoundingInfo();
      minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
      maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
    });
  }

  const rawLength = Math.max(0.01, maxV.z - minV.z);
  const targetLength = weaponId === 'ak47' ? 0.86 : 0.21;
  const s = targetLength / rawLength;
  alignNode.scaling.setAll(s);

  const cx = ((minV.x + maxV.x) * 0.5) * s;
  const cy = ((minV.y + maxV.y) * 0.5) * s;
  const minZScaled = minV.z * s;
  const minYScaled = minV.y * s;
  const maxYScaled = maxV.y * s;

  const gripZ = weaponId === 'ak47' ? minZScaled + targetLength * 0.34 : minZScaled + targetLength * 0.28;
  const gripY = weaponId === 'ak47' ? cy : minYScaled + (maxYScaled - minYScaled) * 0.36;
  alignNode.position.set(-cx, -gripY, -gripZ);

  root.computeWorldMatrix(true);
  transformNodes.forEach((tn) => tn.computeWorldMatrix(true));

  let magMainRestPos: Vector3 | undefined;
  let magMainDownLocal: Vector3 | undefined;
  if (magMainBone && magMainBone.parent) {
    magMainRestPos = magMainBone.position.clone();
    magMainBone.parent.computeWorldMatrix(true);
    const invP = Matrix.Invert(magMainBone.parent.getWorldMatrix());
    magMainDownLocal = Vector3.TransformNormal(new Vector3(0, -1, 0.14), invP);
  }

  let boltRestPos: Vector3 | undefined;
  let boltBackLocal: Vector3 | undefined;
  if (boltBone && boltBone.parent) {
    boltRestPos = boltBone.position.clone();
    boltBone.parent.computeWorldMatrix(true);
    const invP = Matrix.Invert(boltBone.parent.getWorldMatrix());
    boltBackLocal = Vector3.TransformNormal(new Vector3(0, 0, -1), invP);
  }

  let pistolMagMesh: AbstractMesh | undefined;
  let pistolMagRestPos: Vector3 | undefined;
  const pistolSlideMeshes: Array<{ mesh: AbstractMesh; restPos: Vector3 }> = [];
  if (weaponId === 'pistol') {
    for (const m of meshes) {
      const mName = `${m.name}_${m.material?.name ?? ''}`.toLowerCase();
      if (mName.includes('cartucho')) {
        pistolMagMesh = m;
        pistolMagRestPos = m.position.clone();
      } else if (mName.includes('corredera')) {
        pistolSlideMeshes.push({ mesh: m, restPos: m.position.clone() });
      }
    }
  }

  return {
    root,
    alignNode,
    weaponId,
    magMainBone,
    magMainRestPos,
    magMainDownLocal,
    boltBone,
    boltRestPos,
    boltBackLocal,
    pistolMagMesh,
    pistolMagRestPos,
    pistolSlideMeshes,
    dispose() {
      meshes.forEach((m) => world.removeShadowCaster(m));
      inst.dispose();
      alignNode.dispose();
      root.dispose();
    },
  };
}

function createFirstPersonArmsRig(container: AssetContainer, scene: Scene): FirstPersonArmsRig | null {
  const inst = container.instantiateModelsToScene((name) => `fp_arms_${name}`, false);
  inst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  const root = new TransformNode('fpArmsRoot', scene);
  const pivot = new TransformNode('fpArmsPivot', scene);
  pivot.parent = root;

  inst.rootNodes.forEach((rn) => {
    rn.parent = pivot;
  });

  const allMeshes: AbstractMesh[] = [];
  const allTransforms: TransformNode[] = [];
  const walk = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      node.isPickable = false;
      node.receiveShadows = true;
      allMeshes.push(node);
    } else if (node instanceof TransformNode) {
      allTransforms.push(node);
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) walk(c);
    });
  };
  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) walk(rn);
  });

  allMeshes.forEach((m) => {
    const matName = m.material?.name ?? '';
    const keep =
      /Glovemat|Topmat/i.test(matName) ||
      /Object_13|Object_21|Tops|Gloves/i.test(m.name);
    m.isVisible = keep;
    if (keep) {
      m.alwaysSelectAsActiveMesh = true;
    }
  });

  pivot.scaling.setAll(0.01);
  pivot.position.set(0, -1.52, -0.16);
  root.computeWorldMatrix(true);
  allTransforms.forEach((n) => n.computeWorldMatrix(true));

  const spine2 = findNodeByRegex(allTransforms, /Spine2/i);
  const lUpLeg = findNodeByRegex(allTransforms, /LeftUpLeg/i);
  const rUpLeg = findNodeByRegex(allTransforms, /RightUpLeg/i);
  const neck = findNodeByRegex(allTransforms, /Neck/i);
  const head = findNodeByRegex(allTransforms, /Head/i);
  if (lUpLeg) lUpLeg.scaling.setAll(0.0001);
  if (rUpLeg) rUpLeg.scaling.setAll(0.0001);
  if (neck) neck.scaling.setAll(0.0001);
  if (head) head.scaling.setAll(0.0001);
  if (spine2) {
    const s2Rest = captureRestQuaternion(spine2)!;
    spine2.rotationQuaternion = s2Rest.multiply(Quaternion.RotationAxis(Vector3.Right(), -0.24));
  }

  const lSh = findNodeByRegex(allTransforms, /LeftShoulder/i);
  const rSh = findNodeByRegex(allTransforms, /RightShoulder/i);
  const shiftShoulderForward = (sh?: TransformNode) => {
    if (!sh || !sh.parent) return;
    sh.parent.computeWorldMatrix(true);
    const invP = Matrix.Invert(sh.parent.getWorldMatrix());
    const localFwd = Vector3.TransformNormal(new Vector3(0, 0.035, 0.22), invP);
    sh.position.addInPlace(localFwd);
  };
  shiftShoulderForward(lSh);
  shiftShoulderForward(rSh);

  root.computeWorldMatrix(true);
  allTransforms.forEach((n) => n.computeWorldMatrix(true));

  const leftIK = collectHandIKNodes(allTransforms, 'Left');
  const rightIK = collectHandIKNodes(allTransforms, 'Right');

  if (!leftIK || !rightIK) {
    inst.dispose();
    pivot.dispose();
    root.dispose();
    return null;
  }

  return {
    root,
    pivot,
    leftIK,
    rightIK,
    dispose() {
      inst.dispose();
      pivot.dispose();
      root.dispose();
    },
  };
}

function attachTacticalFaceMask(
  id: SoldierId,
  tag: string,
  head: TransformNode,
  activeMeshes: AbstractMesh[],
  maskMats: TacticalMaskMaterials,
  isEnemy: boolean,
  scene: Scene
): Mesh[] {
  const attached: Mesh[] = [];
  const balaclavaMat = isEnemy ? maskMats.enemyBalaclavaMat : maskMats.allyBalaclavaMat;
  head.computeWorldMatrix(true);
  const invHeadWM = Matrix.Invert(head.getWorldMatrix());
  const headPos = head.absolutePosition.clone();

  const scaleX = Math.max(1e-4, Vector3.TransformNormal(Vector3.Right(), invHeadWM).length());
  const scaleY = Math.max(1e-4, Vector3.TransformNormal(Vector3.Up(), invHeadWM).length());
  const scaleZ = Math.max(1e-4, Vector3.TransformNormal(Vector3.Forward(), invHeadWM).length());

  const placeInHeadLocalSpace = (
    mesh: Mesh,
    worldOffset: Vector3,
    worldScale: Vector3,
    worldRotEuler?: Vector3
  ) => {
    const targetWorld = headPos.add(worldOffset);
    mesh.position.copyFrom(Vector3.TransformCoordinates(targetWorld, invHeadWM));
    mesh.scaling.set(worldScale.x * scaleX, worldScale.y * scaleY, worldScale.z * scaleZ);
    if (worldRotEuler) {
      mesh.rotation.copyFrom(worldRotEuler);
    }
    mesh.computeWorldMatrix(true);
  };

  const balaclavaParts: Mesh[] = [];

  if (id === 3) {
    // Conceal eyes & eyelashes and make ballistic eyewear opaque dark smoked polycarbonate (even when dead)
    activeMeshes.forEach((m) => {
      const mName = m.name;
      const matName = m.material?.name ?? '';
      if (/Eyes|Object_7|default_Bodymat/i.test(mName) && m.getTotalVertices() < 1200) {
        m.isVisible = false;
      } else if (/Eyewear/i.test(mName) || /Eyewearmat/i.test(matName)) {
        m.material = maskMats.darkEyewearMat;
      }
    });

    // Full tactical balaclava mask enveloping jaw, chin, cheeks, ears, temples, nose & brow
    const maskHood = MeshBuilder.CreateSphere(`mask_${tag}_hood`, { diameter: 1, segments: 12 }, scene);
    placeInHeadLocalSpace(maskHood, new Vector3(0, 0.030, 0.022), new Vector3(0.214, 0.228, 0.228));
    balaclavaParts.push(maskHood);

    // Snug nose/mouth tactical half-mask ridge
    const noseWrap = MeshBuilder.CreateSphere(`mask_${tag}_nose`, { diameter: 1, segments: 10 }, scene);
    placeInHeadLocalSpace(noseWrap, new Vector3(0, 0.016, 0.094), new Vector3(0.146, 0.128, 0.126));
    balaclavaParts.push(noseWrap);

    // Ribbed tactical neck gaiter bridging smoothly into collar
    const neckGaiter = MeshBuilder.CreateCylinder(
      `mask_${tag}_neck`,
      { diameterTop: 0.174, diameterBottom: 0.194, height: 0.155, tessellation: 14 },
      scene
    );
    placeInHeadLocalSpace(neckGaiter, new Vector3(0, -0.072, -0.004), new Vector3(1, 1, 1));
    balaclavaParts.push(neckGaiter);

    // Brow & temple cover eliminating exposed skin around eyewear from every dead/alive angle
    const browBand = MeshBuilder.CreateCylinder(
      `mask_${tag}_brow`,
      { diameter: 0.208, height: 0.072, tessellation: 14 },
      scene
    );
    placeInHeadLocalSpace(browBand, new Vector3(0, 0.072, 0.012), new Vector3(1, 1, 1.06));
    balaclavaParts.push(browBand);
  } else {
    // 1.glb soldiers: full balaclava hood + neck gaiter + wraparound dark smoked ballistic goggles
    const maskHood = MeshBuilder.CreateSphere(`mask_${tag}_hood`, { diameter: 1, segments: 12 }, scene);
    placeInHeadLocalSpace(maskHood, new Vector3(0, 0.068, 0.036), new Vector3(0.232, 0.244, 0.240));
    balaclavaParts.push(maskHood);

    const noseWrap = MeshBuilder.CreateSphere(`mask_${tag}_nose`, { diameter: 1, segments: 10 }, scene);
    placeInHeadLocalSpace(noseWrap, new Vector3(0, 0.052, 0.104), new Vector3(0.156, 0.128, 0.132));
    balaclavaParts.push(noseWrap);

    const neckGaiter = MeshBuilder.CreateCylinder(
      `mask_${tag}_neck`,
      { diameterTop: 0.192, diameterBottom: 0.214, height: 0.15, tessellation: 14 },
      scene
    );
    placeInHeadLocalSpace(neckGaiter, new Vector3(0, -0.036, 0.014), new Vector3(1, 1, 1));
    balaclavaParts.push(neckGaiter);

    const goggleFrame = MeshBuilder.CreateBox(
      `mask_${tag}_gframe`,
      { width: 0.198, height: 0.068, depth: 0.098 },
      scene
    );
    placeInHeadLocalSpace(goggleFrame, new Vector3(0, 0.110, 0.088), new Vector3(1, 1, 1));

    const goggleStrap = MeshBuilder.CreateCylinder(
      `mask_${tag}_strap`,
      { diameter: 0.228, height: 0.042, tessellation: 14 },
      scene
    );
    placeInHeadLocalSpace(goggleStrap, new Vector3(0, 0.110, 0.020), new Vector3(1, 1, 1.06));

    const mergedFrame = Mesh.MergeMeshes([goggleFrame, goggleStrap], true, true, undefined, false, false);
    if (mergedFrame) {
      mergedFrame.name = `mask_${tag}_gframeMerged`;
      mergedFrame.material = maskMats.goggleFrameMat;
      mergedFrame.isPickable = false;
      mergedFrame.receiveShadows = true;
      mergedFrame.parent = head;
      attached.push(mergedFrame);
    }

    const goggleLens = MeshBuilder.CreateBox(
      `mask_${tag}_glens`,
      { width: 0.180, height: 0.052, depth: 0.026 },
      scene
    );
    goggleLens.material = maskMats.goggleLensMat;
    goggleLens.isPickable = false;
    goggleLens.receiveShadows = true;
    placeInHeadLocalSpace(goggleLens, new Vector3(0, 0.110, 0.129), new Vector3(1, 1, 1));
    goggleLens.parent = head;
    attached.push(goggleLens);
  }

  const mergedMask = Mesh.MergeMeshes(balaclavaParts, true, true, undefined, false, false);
  if (mergedMask) {
    mergedMask.name = `mask_${tag}_balaclavaMerged`;
    mergedMask.material = balaclavaMat;
    mergedMask.isPickable = false;
    mergedMask.receiveShadows = true;
    mergedMask.parent = head;
    attached.push(mergedMask);
  }

  return attached;
}

function createSoldierInstance(
  id: SoldierId,
  container: AssetContainer,
  tag: string,
  isFirstPerson: boolean,
  heldWeaponId: WeaponId | null,
  weaponContainers: Map<WeaponId, AssetContainer>,
  world: TrenchWorld,
  scene: Scene,
  isEnemy = false,
  maskMats?: TacticalMaskMaterials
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
      node.receiveShadows = true;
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

  if (isFirstPerson && id === 1 && activeMeshes.length > 1) {
    activeMeshes.slice(1).forEach((gearMesh) => {
      gearMesh.isVisible = false;
    });
  }
  if (isFirstPerson && id === 3) {
    activeMeshes.forEach((m) => {
      const matName = m.material?.name ?? '';
      if (/Glovemat|Eyewearmat|Hatmat/i.test(matName) || /Gloves|Eyewear|Hats|Eyes/i.test(m.name)) {
        m.isVisible = false;
      }
    });
  }

  const shadowMeshes: AbstractMesh[] = [];
  activeMeshes.forEach((m) => {
    if (!m.isVisible) return;
    if (
      id === 3 &&
      /Eyes|Eyewear|Object_7|default_Bodymat/i.test(m.name) &&
      m.getTotalVertices() < 1200
    ) {
      return;
    }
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

  const measureMeshes = id === 1 && activeMeshes.length > 0 ? [activeMeshes[0]] : activeMeshes;

  root.computeWorldMatrix(true);
  let minV = new Vector3(Infinity, Infinity, Infinity);
  let maxV = new Vector3(-Infinity, -Infinity, -Infinity);
  measureMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
    maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
  });

  const rawHeight = Math.max(0.05, maxV.y - minV.y);
  const normScale = 1.78 / rawHeight;
  pivot.scaling.setAll(normScale);

  root.computeWorldMatrix(true);
  allTransformNodes.forEach((n) => n.computeWorldMatrix(true));
  const leftArmNode = findNodeByRegex(allTransformNodes, /LeftArm/i);
  const rightArmNode = findNodeByRegex(allTransformNodes, /RightArm/i);

  let facingFlip = false;
  if (leftArmNode && rightArmNode) {
    const rightVec = rightArmNode.absolutePosition.subtract(leftArmNode.absolutePosition);
    const fwd = Vector3.Cross(rightVec, Vector3.Up());
    if (fwd.z < 0) facingFlip = true;
  } else if (activeMeshes.length >= 2) {
    const bodyCenter = activeMeshes[0].getBoundingInfo().boundingBox.centerWorld;
    const gearCenter = activeMeshes[1].getBoundingInfo().boundingBox.centerWorld;
    if (gearCenter.z - bodyCenter.z < 0) facingFlip = true;
  }

  const basePivotRot = facingFlip
    ? Quaternion.RotationAxis(Vector3.Up(), Math.PI)
    : Quaternion.Identity();
  if (facingFlip) {
    pivot.rotationQuaternion = basePivotRot.clone();
  }

  root.computeWorldMatrix(true);
  minV = new Vector3(Infinity, Infinity, Infinity);
  maxV = new Vector3(-Infinity, -Infinity, -Infinity);
  measureMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
    maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
  });

  const cx = (minV.x + maxV.x) * 0.5;
  const cz = (minV.z + maxV.z) * 0.5;
  const basePivotPos = new Vector3(-cx, -minV.y, -cz);
  pivot.position.copyFrom(basePivotPos);
  root.computeWorldMatrix(true);
  allTransformNodes.forEach((n) => n.computeWorldMatrix(true));

  let proceduralSkeleton: Skeleton | undefined;
  if (id === 1) {
    const auto = autoRigSoldier1(activeMeshes, tag, isFirstPerson, scene);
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
  const spine = findNodeByRegex(allTransformNodes, /Spine1|Spine_02|Spine$/i);
  const head = findNodeByRegex(allTransformNodes, /:Head(_|$)|Head_06|Head$/i);
  const headTip = findNodeByRegex(allTransformNodes, /HeadTop_End|RightEye/i);
  const neck = findNodeByRegex(allTransformNodes, /Neck/i);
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

  const isRigged = Boolean(hips && leftUpLeg && rightUpLeg);

  if (isRigged && hips) {
    hips.parent?.computeWorldMatrix(true);
    const parentWM = hips.parent ? hips.parent.getWorldMatrix() : Matrix.Identity();
    const worldPerUnit = Vector3.TransformNormal(Vector3.Up(), parentWM).length();
    joints.hipsUnitsPerMeter = worldPerUnit > 1e-5 ? 1 / worldPerUnit : 1;
    joints.hipsDownLocal = Vector3.TransformNormal(Vector3.Down(), Matrix.Invert(parentWM));

    joints.hips = hips;
    joints.hipsRestPos = hips.position.clone();
    joints.spine = spine;
    joints.spineRest = captureRestQuaternion(spine);
    joints.spineLeanFwd = calibrateWorldAxis(spine, head ?? getChildBone(spine), Vector3.Forward());
    joints.spineLeanSide = calibrateWorldAxis(spine, head ?? getChildBone(spine), Vector3.Right());

    joints.head = head;
    joints.headRest = captureRestQuaternion(head);
    joints.headYaw = calibrateWorldAxis(head, headTip, Vector3.Right(), Vector3.Up());
    joints.headPitch = calibrateWorldAxis(head, headTip, Vector3.Forward());
    joints.headRoll = calibrateWorldAxis(head, headTip, Vector3.Right());
    joints.neck = neck;
    if (isFirstPerson) {
      if (neck) neck.scaling.setAll(0.0001);
      if (head) head.scaling.setAll(0.0001);
      if (leftArmResolved) leftArmResolved.scaling.setAll(0.0001);
      if (rightArmResolved) rightArmResolved.scaling.setAll(0.0001);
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

      if (!isFirstPerson) {
        joints.leftIK = collectHandIKNodes(allTransformNodes, 'Left');
        joints.rightIK = collectHandIKNodes(allTransformNodes, 'Right');
      }
    }

    joints.leftUpLeg = leftUpLeg;
    joints.leftUpLegRest = captureRestQuaternion(leftUpLeg);
    joints.leftUpLegFwd = calibrateWorldAxis(leftUpLeg, leftLeg, Vector3.Forward());

    joints.rightUpLeg = rightUpLeg;
    joints.rightUpLegRest = captureRestQuaternion(rightUpLeg);
    joints.rightUpLegFwd = calibrateWorldAxis(rightUpLeg, rightLeg, Vector3.Forward());

    joints.leftLeg = leftLeg;
    joints.leftLegRest = captureRestQuaternion(leftLeg);
    joints.leftLegBend = calibrateWorldAxis(leftLeg, leftFoot, Vector3.Backward());

    joints.rightLeg = rightLeg;
    joints.rightLegRest = captureRestQuaternion(rightLeg);
    joints.rightLegBend = calibrateWorldAxis(rightLeg, rightFoot, Vector3.Backward());
    joints.leftFoot = leftFoot;
    joints.rightFoot = rightFoot;
  }

  const attachedMaskMeshes: Mesh[] =
    !isFirstPerson && head && maskMats
      ? attachTacticalFaceMask(id, tag, head, activeMeshes, maskMats, isEnemy, scene)
      : [];

  let heldWeapon: WeaponAttachment | undefined;
  const hasBuiltInWeapon = id === 1;
  if (!isFirstPerson && !hasBuiltInWeapon && isRigged && rightHand && heldWeaponId) {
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

  return {
    id,
    root,
    pivot,
    basePivotRot,
    meshes: activeMeshes,
    joints,
    isRigged,
    hasBuiltInWeapon,
    isFirstPerson,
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
    heldWeapon,
    dispose() {
      attachedMaskMeshes.forEach((m) => m.dispose());
      heldWeapon?.dispose();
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
  const targetDownRate = status === 'dead' ? 11.5 : 7.5;
  inst.downBlend += ((isDown ? 1 : 0) - inst.downBlend) * (1 - Math.exp(-targetDownRate * dt));

  const cb = inst.crouchBlend;
  const sb = inst.slideBlend;
  const db = inst.downBlend;
  const j = inst.joints;

  const dp = Math.max(0, Math.min(1, impulse?.deathProgress ?? db));
  const fallSign = impulse?.fallPitchDir ?? 1;
  const deathStyle = impulse?.deathStyle ?? 'supine_sprawl';
  const deadSeed = impulse?.deadSeed ?? 0.35;
  const startPitch = impulse?.deathStartPitch ?? 0;
  const startYaw = impulse?.deathStartYaw ?? 0;
  const startRoll = impulse?.deathStartRoll ?? 0;
  const startHipDrop = impulse?.deathStartHipDropM ?? 0;
  const severed = impulse?.severedParts;
  const headImpP = impulse?.headOffP ?? 0;
  const headImpR = impulse?.headOffR ?? 0;
  const torsoImpP = impulse?.torsoOffP ?? 0;
  const torsoImpR = impulse?.torsoOffR ?? 0;
  const limbImpL = impulse?.limbOffL ?? 0;
  const limbImpR = impulse?.limbOffR ?? 0;

  // Multi-stage ballistic death-fall curves (knee buckle -> gravity drop -> thud rebound)
  const buckle = Math.min(1, dp / 0.28);
  const buckleSmooth = buckle * buckle * (3 - 2 * buckle);
  const dropNorm = Math.max(0, Math.min(1, (dp - 0.10) / 0.66));
  const gravityDrop = Math.pow(dropNorm, 1.85);
  const thudNorm = dp > 0.76 ? (dp - 0.76) / 0.24 : 0;
  const thudBounce = thudNorm > 0 ? Math.sin(thudNorm * Math.PI) * 0.045 * (1 - thudNorm) : 0;
  const wasAlreadyGrounded = Math.abs(startPitch) > 0.35;
  const contBlend = wasAlreadyGrounded ? Math.min(1, dp / 0.45) : 1;
  const contSmooth = contBlend * contBlend * (3 - 2 * contBlend);

  // Heavy agonized breathing on downed/crawling soldiers; motionless when dead unless hit
  const heavyPant =
    status === 'downed'
      ? Math.sin(elapsedSec * 6.4 + phaseOffset) * 0.065
      : status === 'crawling'
        ? Math.sin(elapsedSec * 5.2 + phaseOffset) * 0.055
        : 0;

  let curPivotPitch = 0;
  let curPivotYaw = 0;
  let curPivotRoll = 0;

  if (db > 0.005) {
    if (status === 'crawling') {
      // Seated backward-drag pose: reclined back ~45 deg facing the threat while scooting back
      const targetPitch = -0.78;
      const sideBias = injuredSide === 'left' ? -0.13 : 0.13;
      const targetRoll = sideBias + Math.sin(crawlPhase) * 0.07 + torsoImpR * 0.35;
      curPivotPitch = (targetPitch + torsoImpP * 0.32) * db;
      curPivotRoll = targetRoll * db;
      const qRot = Quaternion.FromEulerAngles(curPivotPitch, 0, curPivotRoll);
      inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y + 0.02 * db,
        inst.basePivotPos.z
      );
    } else if (status === 'dead') {
      if (deathStyle === 'wall_slump') {
        // Seated sideways slumped heavy against wall/embankment (seamless blend from live/crawl pose, zero teleport!)
        const slumpCurve = dp * dp * (3 - 2 * dp);
        const endPitch = -(0.38 + deadSeed * 0.16);
        const endRoll = deathDir * (0.28 + deadSeed * 0.20);
        const endYaw = deathDir * (0.12 + deadSeed * 0.14);
        curPivotPitch = startPitch + (endPitch - startPitch) * slumpCurve;
        curPivotYaw = startYaw + (endYaw - startYaw) * slumpCurve;
        curPivotRoll = startRoll + (endRoll - startRoll) * slumpCurve;
        const qRot = Quaternion.FromEulerAngles(curPivotPitch, curPivotYaw, curPivotRoll);
        inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y + 0.02 * slumpCurve,
          inst.basePivotPos.z
        );
      } else if (wasAlreadyGrounded) {
        // Finishing shot on downed or crawling soldier: seamless in-place collapse (ZERO flip/teleport!)
        const endPitch =
          deathStyle === 'prone_sprawl'
            ? 1.52
            : deathStyle === 'supine_sprawl'
              ? -1.51
              : Math.sign(startPitch || fallSign) * 1.44;
        const endRoll =
          deathStyle === 'side_crumple'
            ? deathDir * (0.66 + deadSeed * 0.22)
            : deathDir * (0.14 + deadSeed * 0.14);
        const endYaw = deathDir * (0.06 + deadSeed * 0.10);
        curPivotPitch = startPitch + (endPitch - startPitch) * contSmooth;
        curPivotYaw = startYaw + (endYaw - startYaw) * contSmooth;
        curPivotRoll = startRoll + (endRoll - startRoll) * contSmooth;
        const qRot = Quaternion.FromEulerAngles(curPivotPitch, curPivotYaw, curPivotRoll);
        inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y + 0.04 * contSmooth,
          inst.basePivotPos.z
        );
      } else {
        // Open-ground limp Black-style sprawl: full flat stretch on back, face-down, or side crumple
        const fullPitch =
          deathStyle === 'prone_sprawl'
            ? 1.52
            : deathStyle === 'supine_sprawl'
              ? -1.51
              : fallSign * 1.40;
        curPivotPitch =
          startPitch * (1 - gravityDrop) +
          fallSign * (buckleSmooth * 0.12 * (1 - gravityDrop)) +
          fullPitch * gravityDrop -
          Math.sign(fullPitch) * thudBounce;
        curPivotRoll =
          startRoll * (1 - gravityDrop) +
          (deathStyle === 'side_crumple'
            ? deathDir * (0.68 + deadSeed * 0.24) * gravityDrop
            : deathDir * (0.12 + deadSeed * 0.14) * gravityDrop);
        curPivotYaw = startYaw * (1 - gravityDrop) + deathDir * (0.08 + deadSeed * 0.14) * gravityDrop;
        const qRot = Quaternion.FromEulerAngles(curPivotPitch, curPivotYaw, curPivotRoll);
        inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
        inst.pivot.position.set(
          inst.basePivotPos.x,
          inst.basePivotPos.y + 0.05 * gravityDrop + thudBounce * 0.10,
          inst.basePivotPos.z
        );
      }
    } else {
      // Downed collapse onto trench floor (slumped onto side/back breathing heavily)
      const targetPitch = 1.44;
      const targetRoll = deathDir * 0.36 + torsoImpR * 0.25;
      curPivotPitch = targetPitch * gravityDrop + torsoImpP * 0.2;
      curPivotRoll = targetRoll * db;
      const qRot = Quaternion.FromEulerAngles(curPivotPitch, 0, curPivotRoll);
      inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y + 0.08 * gravityDrop,
        inst.basePivotPos.z
      );
    }
  } else {
    inst.pivot.rotationQuaternion = inst.basePivotRot.clone();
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
  const swing = Math.sin(stridePhase) * 0.62 * moveFactor * walkStrideScale;
  const kneeSwingL = Math.max(0, -Math.cos(stridePhase)) * 0.85 * moveFactor * walkStrideScale;
  const kneeSwingR = Math.max(0, Math.cos(stridePhase)) * 0.85 * moveFactor * walkStrideScale;

  const hipBobDropM =
    !isAirborne && !isSliding && speedMs > 0.25
      ? Math.abs(Math.sin(stridePhase)) * 0.042 * moveFactor
      : 0;
  // Positive downward drop along spine/leg axis (continuous from crawling/downed hips so corpse NEVER shoots across floor!)
  const crouchDropM = 0.46 * cb * (1 - sb) + 0.56 * sb;
  const deadHipDropTarget =
    deathStyle === 'wall_slump'
      ? 0.78
      : startHipDrop > 0.50 && deathStyle === 'supine_sprawl'
        ? 0.46
        : 0.025;
  const deadHipDropM =
    wasAlreadyGrounded
      ? startHipDrop + (deadHipDropTarget - startHipDrop) * contSmooth
      : deathStyle === 'wall_slump'
        ? startHipDrop + (0.78 - startHipDrop) * dp
        : (Math.max(startHipDrop, 0.28) * buckleSmooth * (1 - gravityDrop) + 0.025 * gravityDrop) * db;
  const downDropM =
    status === 'crawling'
      ? 0.78 * db
      : status === 'dead'
        ? deadHipDropM
        : (0.26 * (1 - gravityDrop) + 0.03 * gravityDrop) * db;
  const totalHipDropM = hipBobDropM + crouchDropM * (1 - db) + downDropM;
  inst.lastHipDropM = totalHipDropM;

  if (j.hips && j.hipsRestPos) {
    if (j.hipsDownLocal) {
      j.hips.position
        .copyFrom(j.hipsRestPos)
        .addInPlace(j.hipsDownLocal.scale(totalHipDropM));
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
  const sprintLean = inst.isFirstPerson
    ? speedMs > 4.6
      ? 0.05
      : 0.02 * moveFactor
    : speedMs > 4.6
      ? 0.22
      : 0.09 * moveFactor;
  const flinchBack = -flinchAmount * 0.32 - recoilKick * 0.12;
  const crawlSpineHunch = status === 'crawling' ? 0.28 * db : 0;
  const deadSpineBuckle =
    status === 'dead'
      ? deathStyle === 'wall_slump'
        ? (0.30 + deadSeed * 0.14) * dp
        : -fallSign * 0.18 * buckleSmooth * (1 - gravityDrop) +
          (deathStyle === 'supine_sprawl' ? 0.05 : -0.04) * gravityDrop
      : 0;
  const deadSpineSide =
    status === 'dead'
      ? deathStyle === 'wall_slump'
        ? deathDir * (0.24 + deadSeed * 0.12) * dp
        : deathDir * (0.06 + deadSeed * 0.08) * gravityDrop
      : 0;
  const spineFwd =
    ((sprintLean + cb * (inst.isFirstPerson ? 0.13 : 0.26)) * (1 - sb) -
      0.24 * sb +
      aimPitch * 0.65 +
      flinchBack) *
      (1 - db) +
    crawlSpineHunch +
    deadSpineBuckle +
    torsoImpP +
    breathe;

  applyJointRotation(
    j.spine,
    j.spineRest,
    { cal: j.spineLeanFwd, angle: spineFwd },
    {
      cal: j.spineLeanSide,
      angle:
        (leanValue * 0.26 + flinchAmount * 0.16 * deathDir) * (1 - db) +
        (status === 'crawling' ? Math.sin(crawlPhase) * 0.12 * db : 0) +
        deadSpineSide +
        torsoImpR,
    }
  );

  if (j.head && j.headRest) {
    const agonizedHeadTwist =
      status === 'downed'
        ? Math.sin(elapsedSec * 2.1 + phaseOffset) * 0.22
        : status === 'crawling'
          ? Math.sin(crawlPhase * 0.8) * 0.16
          : status === 'dead'
            ? deathStyle === 'wall_slump'
              ? deathDir * (0.30 + deadSeed * 0.16) * dp
              : deathDir * (0.42 + deadSeed * 0.18) * gravityDrop
            : 0;
    const deadHeadDrop =
      status === 'dead'
        ? deathStyle === 'wall_slump'
          ? (0.48 + deadSeed * 0.14) * dp
          : deathStyle === 'prone_sprawl'
            ? -0.14 * gravityDrop
            : 0.08 * gravityDrop - fallSign * 0.18 * buckleSmooth * (1 - gravityDrop)
        : 0;
    const deadHeadRoll =
      status === 'dead'
        ? deathStyle === 'wall_slump'
          ? deathDir * (0.32 + deadSeed * 0.14) * dp
          : deathDir * (0.24 + deadSeed * 0.12) * gravityDrop
        : 0;
    applyJointRotation(
      j.head,
      j.headRest,
      {
        cal: j.headYaw,
        angle: headLookYaw * (1 - db) + agonizedHeadTwist,
      },
      {
        cal: j.headPitch,
        angle: deadHeadDrop + headImpP,
      },
      {
        cal: j.headRoll,
        angle: deadHeadRoll + headImpR,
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

  // Seated backward drag leg angles vs downed slump vs relaxed ragdoll legs
  const pushCycle = Math.sin(crawlPhase);
  const hurtLeft = injuredSide === 'left';
  const crawlThighL = hurtLeft ? 1.16 + pushCycle * 0.07 : 1.48 + pushCycle * 0.34;
  const crawlThighR = hurtLeft ? 1.48 + pushCycle * 0.34 : 1.16 + pushCycle * 0.07;
  const crawlKneeL = hurtLeft ? 0.24 : Math.max(0.45, 1.38 - pushCycle * 0.52);
  const crawlKneeR = hurtLeft ? Math.max(0.45, 1.38 - pushCycle * 0.52) : 0.24;

  let settledDeadThighL = 0.06;
  let settledDeadThighR = 0.14;
  let settledDeadKneeL = 0.10;
  let settledDeadKneeR = 0.24;

  if (deathStyle === 'wall_slump') {
    settledDeadThighL = 1.10 + deadSeed * 0.18;
    settledDeadThighR = 0.94 + (1 - deadSeed) * 0.18;
    settledDeadKneeL = 0.40 + deadSeed * 0.42;
    settledDeadKneeR = 0.92 + (1 - deadSeed) * 0.38;
  } else if (deathStyle === 'prone_sprawl') {
    settledDeadThighL = 0.03 + deadSeed * 0.04;
    settledDeadThighR = 0.04 + (1 - deadSeed) * 0.05;
    settledDeadKneeL = 0.06 + deadSeed * 0.10;
    settledDeadKneeR = 0.08 + (1 - deadSeed) * 0.12;
  } else if (deathStyle === 'side_crumple') {
    const leftTop = deathDir < 0;
    settledDeadThighL = leftTop ? 0.58 + deadSeed * 0.24 : 0.14;
    settledDeadThighR = leftTop ? 0.14 : 0.58 + deadSeed * 0.24;
    settledDeadKneeL = leftTop ? 0.92 + deadSeed * 0.24 : 0.22;
    settledDeadKneeR = leftTop ? 0.22 : 0.92 + deadSeed * 0.24;
  } else {
    // supine_sprawl: legs sprawled flat and asymmetric on ground
    const bendRight = deadSeed > 0.48;
    settledDeadThighL = bendRight ? 0.06 : 0.18 + deadSeed * 0.10;
    settledDeadThighR = bendRight ? 0.18 + deadSeed * 0.10 : 0.06;
    settledDeadKneeL = bendRight ? 0.10 : 0.30 + deadSeed * 0.20;
    settledDeadKneeR = bendRight ? 0.30 + deadSeed * 0.20 : 0.10;
  }

  const legCollapseCurve = deathStyle === 'wall_slump' ? dp : gravityDrop;
  const earlyBuckle = deathStyle === 'wall_slump' ? 0 : buckleSmooth * (1 - gravityDrop);
  const deadThighL = 0.65 * earlyBuckle + settledDeadThighL * legCollapseCurve + limbImpL;
  const deadThighR = 0.58 * earlyBuckle + settledDeadThighR * legCollapseCurve + limbImpR;
  const deadKneeL =
    1.15 * earlyBuckle + settledDeadKneeL * legCollapseCurve + Math.abs(limbImpL) * 0.7;
  const deadKneeR =
    1.02 * earlyBuckle + settledDeadKneeR * legCollapseCurve + Math.abs(limbImpR) * 0.7;

  const downThighL =
    status === 'crawling'
      ? crawlThighL + limbImpL
      : status === 'dead'
        ? deadThighL
        : 0.14 + limbImpL;
  const downThighR =
    status === 'crawling'
      ? crawlThighR + limbImpR
      : status === 'dead'
        ? deadThighR
        : 0.08 + limbImpR;
  const downKneeL =
    status === 'crawling'
      ? crawlKneeL
      : status === 'dead'
        ? deadKneeL
        : 0.24 + Math.sin(elapsedSec * 3.1 + phaseOffset) * 0.06 + Math.abs(limbImpL) * 0.5;
  const downKneeR =
    status === 'crawling'
      ? crawlKneeR
      : status === 'dead'
        ? deadKneeR
        : 0.16 + Math.sin(elapsedSec * 3.1 + phaseOffset) * 0.05 + Math.abs(limbImpR) * 0.5;

  applyJointRotation(j.leftUpLeg, j.leftUpLegRest, {
    cal: j.leftUpLegFwd,
    angle:
      (swing * (1 - sb) + crouchThigh + slideThighL + airThigh) * (1 - db) +
      downThighL * db,
  });
  applyJointRotation(j.rightUpLeg, j.rightUpLegRest, {
    cal: j.rightUpLegFwd,
    angle:
      (-swing * (1 - sb) + crouchThigh + slideThighR + airThigh * 0.7) * (1 - db) +
      downThighR * db,
  });

  applyJointRotation(j.leftLeg, j.leftLegRest, {
    cal: j.leftLegBend,
    angle:
      (kneeSwingL * (1 - sb) + crouchKnee + slideKneeL + airKnee) * (1 - db) +
      downKneeL * db,
  });
  applyJointRotation(j.rightLeg, j.rightLegRest, {
    cal: j.rightLegBend,
    angle:
      (kneeSwingR * (1 - sb) + crouchKnee + slideKneeR + airKnee * 1.2) * (1 - db) +
      downKneeR * db,
  });

  // Arms/wrists/hands for crawling AND for 1.glb active aiming & relaxed death collapse (3.glb uses dual-hand IK)
  if (j.leftArm && j.rightArm && !inst.isFirstPerson) {
    const lArmSevered = severed && severed.leftArm !== 'none';
    const rArmSevered = severed && severed.rightArm !== 'none';
    if (status === 'crawling') {
      const pushArmFwd = -0.72 - pushCycle * 0.34;
      const pushForeBend = 0.34 + Math.max(0, pushCycle) * 0.28;
      if (hurtLeft) {
        if (!rArmSevered) {
          applyJointRotation(
            j.rightArm,
            j.rightArmRest,
            { cal: j.rightArmDown, angle: j.rightRestDrop * 0.35 },
            { cal: j.rightArmFwd, angle: pushArmFwd + limbImpR * 0.4 },
            { cal: j.rightArmIn, angle: -0.26 }
          );
          applyJointRotation(j.rightForeArm, j.rightForeArmRest, {
            cal: j.rightForeArmBend,
            angle: pushForeBend,
          });
        }

        if (!lArmSevered) {
          applyJointRotation(
            j.leftArm,
            j.leftArmRest,
            { cal: j.leftArmDown, angle: j.leftRestDrop * 0.85 },
            { cal: j.leftArmFwd, angle: 0.62 + limbImpL * 0.4 },
            { cal: j.leftArmIn, angle: 0.56 }
          );
          applyJointRotation(j.leftForeArm, j.leftForeArmRest, {
            cal: j.leftForeArmBend,
            angle: 1.38,
          });
        }
      } else {
        if (!lArmSevered) {
          applyJointRotation(
            j.leftArm,
            j.leftArmRest,
            { cal: j.leftArmDown, angle: j.leftRestDrop * 0.35 },
            { cal: j.leftArmFwd, angle: pushArmFwd + limbImpL * 0.4 },
            { cal: j.leftArmIn, angle: -0.26 }
          );
          applyJointRotation(j.leftForeArm, j.leftForeArmRest, {
            cal: j.leftForeArmBend,
            angle: pushForeBend,
          });
        }

        if (!rArmSevered) {
          applyJointRotation(
            j.rightArm,
            j.rightArmRest,
            { cal: j.rightArmDown, angle: j.rightRestDrop * 0.85 },
            { cal: j.rightArmFwd, angle: 0.62 + limbImpR * 0.4 },
            { cal: j.rightArmIn, angle: 0.56 }
          );
          applyJointRotation(j.rightForeArm, j.rightForeArmRest, {
            cal: j.rightForeArmBend,
            angle: 1.38,
          });
        }
      }
      if (!lArmSevered) resetHandAndFingersRelaxed(j.leftIK, 0.26);
      if (!rArmSevered) resetHandAndFingersRelaxed(j.rightIK, 0.26);
    } else if ((status === 'dead' || status === 'downed') && (!j.leftIK || !j.rightIK || lArmSevered || rArmSevered) && db > 0.05) {
      // Relaxed limp arm & forearm drop for 1.glb corpses (and severed upper-arm stumps)
      const dropCurve = status === 'dead' ? (deathStyle === 'wall_slump' ? dp : gravityDrop) : db;
      const sideSplay = status === 'dead' && deathStyle === 'wall_slump' ? 0.10 : -0.18;
      if (!j.leftIK || severed?.leftArm === 'forearm') {
        applyJointRotation(
          j.leftArm,
          j.leftArmRest,
          { cal: j.leftArmDown, angle: j.leftRestDrop * 0.92 * dropCurve + limbImpL * 0.25 },
          { cal: j.leftArmFwd, angle: -0.12 * dropCurve },
          { cal: j.leftArmIn, angle: sideSplay * dropCurve }
        );
        if (!j.leftIK) {
          applyJointRotation(
            j.leftForeArm,
            j.leftForeArmRest,
            { cal: j.leftForeArmBend, angle: -0.24 * dropCurve + limbImpL * 0.20 }
          );
        }
      }
      if (!j.rightIK || severed?.rightArm === 'forearm') {
        applyJointRotation(
          j.rightArm,
          j.rightArmRest,
          { cal: j.rightArmDown, angle: j.rightRestDrop * 0.92 * dropCurve + limbImpR * 0.25 },
          { cal: j.rightArmFwd, angle: -0.12 * dropCurve },
          { cal: j.rightArmIn, angle: sideSplay * dropCurve }
        );
        if (!j.rightIK) {
          applyJointRotation(
            j.rightForeArm,
            j.rightForeArmRest,
            { cal: j.rightForeArmBend, angle: -0.24 * dropCurve + limbImpR * 0.20 }
          );
        }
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

function solveDeadRagdollArms(npc: NpcSoldier, world: TrenchWorld): void {
  const inst = npc.instance;
  const j = inst.joints;
  if (!j.leftIK || !j.rightIK || inst.downBlend <= 0.05) return;
  const solveLeft = npc.severedParts.leftArm === 'none';
  const solveRight = npc.severedParts.rightArm === 'none';
  if (!solveLeft && !solveRight) return;

  inst.root.computeWorldMatrix(true);
  const lIK = j.leftIK;
  const rIK = j.rightIK;
  const lShoulder = lIK.arm.absolutePosition.clone();
  const rShoulder = rIK.arm.absolutePosition.clone();
  const hipsPos = j.hips ? j.hips.absolutePosition.clone() : new Vector3(npc.x, npc.y + 0.25, npc.z);
  const spinePos = j.spine ? j.spine.absolutePosition.clone() : new Vector3(npc.x, npc.y + 0.40, npc.z);

  const latVec = rShoulder.subtract(lShoulder);
  latVec.y = 0;
  if (latVec.lengthSquared() > 1e-4) {
    latVec.normalize();
  } else {
    latVec.set(Math.cos(npc.yaw), 0, -Math.sin(npc.yaw));
  }

  const torsoFlat = hipsPos.subtract(spinePos);
  torsoFlat.y = 0;
  if (torsoFlat.lengthSquared() > 1e-4) {
    torsoFlat.normalize();
  } else {
    torsoFlat.set(-Math.sin(npc.yaw), 0, -Math.cos(npc.yaw));
  }

  const fwdDir = new Vector3(Math.sin(npc.yaw), 0, Math.cos(npc.yaw));
  const dp = npc.status === 'dead' ? npc.deathProgress : inst.downBlend;
  const dropNorm = Math.max(0, Math.min(1, (dp - 0.10) / 0.66));
  const gravityDrop = Math.pow(dropNorm, 1.85);
  const seed = npc.deadSeed;

  const pushHandOutOfWalls = (pos: Vector3) => {
    for (const box of world.colliders) {
      if (pos.y >= box.maxY + 0.05 || pos.y + 0.16 <= box.minY) continue;
      const pad = 0.06;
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

  const solveSide = (
    ik: HandIKNodes,
    sPos: Vector3,
    sideSign: -1 | 1,
    limbImp: number
  ) => {
    const maxReach = (ik.upperLen + ik.lowerLen) * 0.94;
    const seedSide = sideSign < 0 ? seed : (seed * 1.618) % 1;
    let targetPos: Vector3;
    let elbowPole: Vector3;

    if (npc.status === 'dead' && gravityDrop < 0.34) {
      // Mid-collapse: arms hang limp downward & slightly outward under gravity
      targetPos = sPos
        .add(latVec.scale(sideSign * (0.20 + seedSide * 0.08)))
        .add(torsoFlat.scale(0.10))
        .add(new Vector3(0, -0.44 + limbImp * 0.16, 0));
      const gy = world.getGroundHeight(targetPos.x, targetPos.z);
      targetPos.y = Math.max(gy + 0.055, targetPos.y);
      elbowPole = sPos
        .add(latVec.scale(sideSign * 0.34))
        .add(new Vector3(0, -0.22, 0));
    } else if (npc.status === 'dead' && npc.deathStyle === 'wall_slump') {
      const restOnLap =
        (sideSign > 0 && seed > 0.45) || (sideSign < 0 && seed <= 0.45);
      if (restOnLap && dp > 0.55) {
        targetPos = hipsPos
          .add(fwdDir.scale(0.20 + seedSide * 0.06))
          .add(latVec.scale(sideSign * 0.05))
          .add(new Vector3(0, 0.06 + limbImp * 0.10, 0));
      } else {
        targetPos = sPos
          .add(latVec.scale(sideSign * (0.24 + seedSide * 0.12)))
          .add(fwdDir.scale(0.14 + seedSide * 0.12));
        pushHandOutOfWalls(targetPos);
        targetPos.y = world.getGroundHeight(targetPos.x, targetPos.z) + 0.045;
      }
      const gyT = world.getGroundHeight(targetPos.x, targetPos.z);
      targetPos.y = Math.max(gyT + 0.045, targetPos.y);
      elbowPole = Vector3.Lerp(sPos, targetPos, 0.52)
        .add(latVec.scale(sideSign * 0.26))
        .add(new Vector3(0, -0.14, 0));
      elbowPole.y = Math.max(world.getGroundHeight(elbowPole.x, elbowPole.z) + 0.065, elbowPole.y);
    } else {
      // Sprawled open-ground corpse (or downed): natural relaxed arms splayed onto dirt/belt
      const acrossBelt =
        npc.status === 'dead' &&
        npc.deathStyle === 'supine_sprawl' &&
        seed > 0.58 &&
        sideSign === (npc.deathDir > 0 ? 1 : -1);

      if (acrossBelt) {
        targetPos = hipsPos
          .add(latVec.scale(sideSign * 0.03))
          .add(torsoFlat.scale(-0.04))
          .add(new Vector3(0, 0.075 + limbImp * 0.10, 0));
      } else {
        const latSplay = 0.23 + seedSide * 0.20;
        const hipStretch = 0.26 + (1 - seedSide) * 0.18;
        targetPos = sPos
          .add(latVec.scale(sideSign * latSplay))
          .add(torsoFlat.scale(hipStretch + limbImp * 0.16));
        pushHandOutOfWalls(targetPos);
        const groundY = world.getGroundHeight(targetPos.x, targetPos.z) + 0.042;
        const fallBlend = npc.status === 'dead' ? gravityDrop : inst.downBlend;
        targetPos.y = sPos.y * (1 - fallBlend) + groundY * fallBlend;
      }

      // Clamp reach to anatomical arm length so shoulder never over-stretches
      const toHand = targetPos.subtract(sPos);
      const dist = toHand.length();
      if (dist > maxReach) {
        targetPos.copyFrom(sPos).addInPlace(toHand.scale(maxReach / dist));
      }
      const gyFinal = world.getGroundHeight(targetPos.x, targetPos.z);
      targetPos.y = Math.max(gyFinal + 0.042, targetPos.y);

      elbowPole = Vector3.Lerp(sPos, targetPos, 0.5)
        .add(latVec.scale(sideSign * 0.24))
        .add(torsoFlat.scale(0.06));
      elbowPole.y = world.getGroundHeight(elbowPole.x, elbowPole.z) + 0.065;
    }

    const fDir = targetPos.subtract(sPos);
    fDir.y *= 0.25;
    if (fDir.lengthSquared() < 1e-4) {
      fDir.copyFrom(latVec.scale(sideSign));
    } else {
      fDir.normalize();
    }

    const palmUp =
      npc.status === 'dead' &&
      npc.deathStyle === 'supine_sprawl' &&
      gravityDrop > 0.55;
    const pDir = palmUp
      ? new Vector3(0, 0.78, 0).add(latVec.scale(-sideSign * 0.55)).normalize()
      : new Vector3(0, -0.82, 0).add(latVec.scale(-sideSign * 0.50)).normalize();

    solveTwoBoneArmIK(ik, targetPos, 0.072, elbowPole, fDir, pDir, 0.34, 0.24, 0.22);
  };

  if (solveLeft) solveSide(lIK, lShoulder, -1, npc.hitLimbOffL);
  if (solveRight) solveSide(rIK, rShoulder, 1, npc.hitLimbOffR);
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
  maxStepUp = 0.36
): { x: number; z: number } {
  let rx = nextX;
  let rz = nextZ;

  const curGround = world.getGroundHeight(curX, curZ);
  const probeGround = world.getGroundHeight(rx, rz);
  const stepDist = Math.max(0.05, Math.hypot(rx - curX, rz - curZ));
  if (
    probeGround - feetY > maxStepUp ||
    ((probeGround - curGround) / stepDist > 1.15 && probeGround - feetY > maxStepUp * 0.55)
  ) {
    rx = curX;
    rz = curZ;
  }

  for (const box of world.colliders) {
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
      if (minPush === pushL) rx = box.minX - radius - 0.002;
      else if (minPush === pushR) rx = box.maxX + radius + 0.002;
      else if (minPush === pushB) rz = box.minZ - radius - 0.002;
      else rz = box.maxZ + radius + 0.002;
    }
  }

  return { x: rx, z: rz };
}

/**
 * Conforms fallen/crawling/active soldiers to terrain slope and pushes limbs/bodies
 * out of walls, props, and underground floor clipping using live world bone coordinates.
 */
function conformNpcToTerrainAndWalls(npc: NpcSoldier, world: TrenchWorld): void {
  const inst = npc.instance;
  const db = inst.downBlend;
  const j = inst.joints;
  const isWallSlump = npc.status === 'dead' && npc.deathStyle === 'wall_slump';

  // 1. Keep fallen/dying/crawling body gently clear of walls & steep embankments (capped micro-steps: NEVER teleport!)
  if (db > 0.35) {
    const prevX = npc.x;
    const prevZ = npc.z;
    if (isWallSlump) {
      const probeRad = 0.17;
      for (const box of world.colliders) {
        if (npc.y + 0.08 >= box.maxY || npc.y + 1.25 <= box.minY) continue;
        if (
          npc.x + probeRad > box.minX &&
          npc.x - probeRad < box.maxX &&
          npc.z + probeRad > box.minZ &&
          npc.z - probeRad < box.maxZ
        ) {
          const pushL = npc.x + probeRad - box.minX;
          const pushR = box.maxX - (npc.x - probeRad);
          const pushB = npc.z + probeRad - box.minZ;
          const pushF = box.maxZ - (npc.z - probeRad);
          const minPush = Math.min(pushL, pushR, pushB, pushF);
          if (minPush === pushL) npc.x -= Math.min(0.02, pushL + 0.002);
          else if (minPush === pushR) npc.x += Math.min(0.02, pushR + 0.002);
          else if (minPush === pushB) npc.z -= Math.min(0.02, pushB + 0.002);
          else npc.z += Math.min(0.02, pushF + 0.002);
        }
      }
      inst.root.computeWorldMatrix(true);
      for (const backBone of [j.spine, !npc.severedParts.head ? j.head : undefined]) {
        if (!backBone) continue;
        backBone.computeWorldMatrix(true);
        const bp = backBone.absolutePosition;
        const gBone = world.getGroundHeight(bp.x, bp.z);
        if (gBone - npc.y > 0.48) {
          const nx = npc.x + npc.wallNormalX * 0.015;
          const nz = npc.z + npc.wallNormalZ * 0.015;
          if (world.getGroundHeight(nx, nz) <= npc.y + 0.05) {
            npc.x = nx;
            npc.z = nz;
          }
        }
        for (const box of world.colliders) {
          if (bp.y >= box.maxY || bp.y + 0.18 <= box.minY) continue;
          if (bp.x > box.minX - 0.06 && bp.x < box.maxX + 0.06 && bp.z > box.minZ - 0.06 && bp.z < box.maxZ + 0.06) {
            const nx = npc.x + npc.wallNormalX * 0.014;
            const nz = npc.z + npc.wallNormalZ * 0.014;
            if (world.getGroundHeight(nx, nz) <= npc.y + 0.05) {
              npc.x = nx;
              npc.z = nz;
            }
          }
        }
      }
    } else {
      // Gently clear core torso/hips/head from solid walls without yanking the entire body by an outstretched limb
      inst.root.computeWorldMatrix(true);
      const coreBones = [j.hips, j.spine, !npc.severedParts.head ? j.head : undefined];
      for (const bone of coreBones) {
        if (!bone) continue;
        bone.computeWorldMatrix(true);
        const wp = bone.absolutePosition;
        const probeRad = 0.16;
        for (const box of world.colliders) {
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
            let nextX = npc.x;
            let nextZ = npc.z;
            if (minPush === pushL) nextX -= Math.min(0.018, pushL + 0.002);
            else if (minPush === pushR) nextX += Math.min(0.018, pushR + 0.002);
            else if (minPush === pushB) nextZ -= Math.min(0.018, pushB + 0.002);
            else nextZ += Math.min(0.018, pushF + 0.002);
            if (world.getGroundHeight(nextX, nextZ) <= npc.y + 0.08) {
              npc.x = nextX;
              npc.z = nextZ;
            }
          }
        }
        const gBone = world.getGroundHeight(wp.x, wp.z);
        if (gBone - npc.y > 0.30) {
          const ax = npc.x - wp.x;
          const az = npc.z - wp.z;
          const al = Math.hypot(ax, az);
          if (al > 0.08) {
            const nx = npc.x + (ax / al) * 0.015;
            const nz = npc.z + (az / al) * 0.015;
            if (world.getGroundHeight(nx, nz) <= npc.y + 0.05) {
              npc.x = nx;
              npc.z = nz;
            }
          }
        }
      }
    }
    // Hard per-frame displacement cap (max 2cm/frame) guarantees zero teleporting
    const dxStep = npc.x - prevX;
    const dzStep = npc.z - prevZ;
    const stepLen = Math.hypot(dxStep, dzStep);
    if (stepLen > 0.02) {
      npc.x = prevX + (dxStep / stepLen) * 0.02;
      npc.z = prevZ + (dzStep / stepLen) * 0.02;
    }
    npc.y = world.getGroundHeight(npc.x, npc.z);
    inst.root.position.set(npc.x, npc.y, npc.z);
  }

  // 2. Live per-bone floor & gentle terrain-slope clamping (core torso/pelvis anchored so edges/walls NEVER float the body!)
  inst.root.computeWorldMatrix(true);

  if (db > 0.12 && !isWallSlump && j.hips && (!npc.severedParts.head && j.head ? j.head : j.spine)) {
    const endBone = !npc.severedParts.head && j.head ? j.head : j.spine!;
    const hp = j.hips.absolutePosition;
    const ep = endBone.absolutePosition;
    const span = Math.hypot(ep.x - hp.x, ep.z - hp.z);
    if (span > 0.35) {
      const gHips = world.getGroundHeight(hp.x, hp.z);
      const gHead = world.getGroundHeight(ep.x, ep.z);
      if (Math.abs(gHead - gHips) < 0.34) {
        const slopeAngle = Math.max(-0.22, Math.min(0.22, Math.atan2(gHead - gHips, span)));
        if (Math.abs(slopeAngle) > 0.02 && inst.pivot.rotationQuaternion) {
          const pitchSign = npc.status === 'crawling' ? 1 : -npc.fallPitchDir;
          inst.pivot.rotationQuaternion = inst.pivot.rotationQuaternion.multiply(
            Quaternion.RotationAxis(Vector3.Right(), slopeAngle * pitchSign * db)
          );
          inst.root.computeWorldMatrix(true);
        }
      }
    }
  }

  const samples: Array<{ node?: TransformNode; clearance: number }> = [];
  if (isWallSlump) {
    // Wall slump: anchor pelvis strictly to the floor so sloped wall behind back never lifts the body into air
    samples.push({ node: j.hips, clearance: 0.11 });
  } else if (db > 0.2) {
    const gHipsFloor = j.hips ? world.getGroundHeight(j.hips.absolutePosition.x, j.hips.absolutePosition.z) : npc.y;
    samples.push({ node: j.hips, clearance: 0.11 });
    samples.push({ node: j.spine, clearance: 0.12 });
    if (j.head && !npc.severedParts.head) {
      const gHeadFloor = world.getGroundHeight(j.head.absolutePosition.x, j.head.absolutePosition.z);
      if (gHeadFloor <= gHipsFloor + 0.22) {
        samples.push({ node: j.head, clearance: 0.11 });
      }
    }
  } else {
    samples.push({ node: j.hips, clearance: 0.45 });
    samples.push({ node: j.spine, clearance: 0.65 });
    samples.push({ node: j.leftFoot, clearance: 0.07 });
    samples.push({ node: j.rightFoot, clearance: 0.07 });
  }

  let maxDeficit = -Infinity;
  let sampledCount = 0;

  for (const s of samples) {
    if (!s.node) continue;
    s.node.computeWorldMatrix(true);
    const wp = s.node.absolutePosition;
    const gy = world.getGroundHeight(wp.x, wp.z);
    const deficit = gy + s.clearance - wp.y;
    if (deficit > maxDeficit) {
      maxDeficit = deficit;
    }
    sampledCount++;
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
    if (maxDeficit > 0.002) {
      inst.pivot.position.y += Math.min(0.65, maxDeficit);
      inst.root.computeWorldMatrix(true);
    } else if (db > 0.45 && maxDeficit < -0.012) {
      // Gravity-settle any floating torso/pelvis firmly down onto mud/duckboard
      inst.pivot.position.y += Math.max(-0.55, maxDeficit * 0.85);
      inst.root.computeWorldMatrix(true);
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
  initialSelected: SoldierId,
  initialWeapon: WeaponId,
  onLoadStateChange?: (state: 'loading' | 'ready' | 'error') => void,
  callbacks?: CombatCallbacks
): SoldierSystemHandle {
  const soldierContainers = new Map<SoldierId, AssetContainer>();
  const weaponContainers = new Map<WeaponId, AssetContainer>();
  let loadState: 'loading' | 'ready' | 'error' = 'loading';
  let selectedId: SoldierId = initialSelected;
  let selectedWeapon: WeaponId = initialWeapon;
  let disposed = false;

  let playerBody: SoldierInstance | null = null;
  let fpArms: FirstPersonArmsRig | null = null;
  let weaponMount: TransformNode | null = null;
  let playerWeapon: WeaponAttachment | null = null;
  let npcSoldiers: NpcSoldier[] = [];

  let sprintBlend = 0;
  let crouchBlendVm = 0;
  let slideBlendVm = 0;
  let aimBlend = 0;
  let swayYaw = 0;
  let vmRecoilZ = 0;
  let vmRecoilZVel = 0;
  let vmRecoilPitch = 0;
  let vmRecoilPitchVel = 0;
  let vmRecoilYaw = 0;
  let vmRecoilYawVel = 0;
  let vmRecoilRoll = 0;
  let vmRecoilRollVel = 0;
  let vmClimbPitch = 0;
  let vmTriggerTwitch = 0;
  let recoilHeat = 0;
  let vmSlideKick = 0;
  let reloadTimer = -1;
  let reloadDuration = 2.05;
  let reloadMagOutFired = false;
  let reloadMagInFired = false;
  let reloadBoltFired = false;
  let reloadRefilled = false;

  const ammoByWeapon: Record<WeaponId, number> = { ak47: 30, pistol: 15 };
  let playerFireCooldown = 0;
  let prevWantsFire = false;
  let friendlyFireTimer = 0;

  const muzzleLight = new PointLight('muzzleFlashLight', new Vector3(0, -100, 0), scene);
  muzzleLight.diffuse = new Color3(1.0, 0.72, 0.34);
  muzzleLight.range = 14;
  muzzleLight.intensity = 0;
  let muzzleLightTimer = 0;

  const tracerMat = new StandardMaterial('tracerMat', scene);
  tracerMat.emissiveColor = new Color3(1.0, 0.84, 0.42);
  tracerMat.disableLighting = true;

  const bloodMat = new StandardMaterial('bloodImpactMat', scene);
  bloodMat.emissiveColor = new Color3(0.32, 0.015, 0.015);
  bloodMat.diffuseColor = new Color3(0.28, 0.01, 0.01);

  const bloodPoolMat = new PBRMaterial('bloodPoolMat', scene);
  bloodPoolMat.albedoColor = new Color3(0.20, 0.008, 0.008);
  bloodPoolMat.roughness = 0.12;
  bloodPoolMat.metallic = 0.04;
  bloodPoolMat.backFaceCulling = false;

  const woundHoleMat = new PBRMaterial('woundHoleMat', scene);
  woundHoleMat.albedoColor = new Color3(0.08, 0.004, 0.004);
  woundHoleMat.emissiveColor = new Color3(0.14, 0.005, 0.005);
  woundHoleMat.roughness = 0.18;

  const goreChunkMat = new PBRMaterial('goreChunkMat', scene);
  goreChunkMat.albedoColor = new Color3(0.28, 0.018, 0.018);
  goreChunkMat.roughness = 0.22;
  goreChunkMat.metallic = 0.02;

  const goreBoneMat = new PBRMaterial('goreBoneMat', scene);
  goreBoneMat.albedoColor = new Color3(0.76, 0.71, 0.62);
  goreBoneMat.roughness = 0.50;
  goreBoneMat.metallic = 0.02;

  const goreBrainMat = new PBRMaterial('goreBrainMat', scene);
  goreBrainMat.albedoColor = new Color3(0.46, 0.12, 0.13);
  goreBrainMat.roughness = 0.18;
  goreBrainMat.metallic = 0.03;

  const goreSleeveMat = new PBRMaterial('goreSleeveMat', scene);
  goreSleeveMat.albedoColor = new Color3(0.15, 0.16, 0.13);
  goreSleeveMat.roughness = 0.88;
  goreSleeveMat.metallic = 0.04;

  const goreGloveMat = new PBRMaterial('goreGloveMat', scene);
  goreGloveMat.albedoColor = new Color3(0.05, 0.05, 0.05);
  goreGloveMat.roughness = 0.68;

  const goreBootMat = new PBRMaterial('goreBootMat', scene);
  goreBootMat.albedoColor = new Color3(0.08, 0.06, 0.05);
  goreBootMat.roughness = 0.72;

  const dustMat = new StandardMaterial('dustImpactMat', scene);
  dustMat.emissiveColor = new Color3(0.42, 0.36, 0.28);
  dustMat.diffuseColor = new Color3(0.35, 0.29, 0.22);

  const muzzleFlashMat = new StandardMaterial('muzzleFlashMat', scene);
  muzzleFlashMat.emissiveColor = new Color3(1.0, 0.82, 0.38);
  muzzleFlashMat.disableLighting = true;

  const brassMat = new PBRMaterial('shellBrassMat', scene);
  brassMat.albedoColor = new Color3(0.84, 0.66, 0.28);
  brassMat.metallic = 0.88;
  brassMat.roughness = 0.24;

  const smokeMat = new StandardMaterial('gunSmokeMat', scene);
  smokeMat.diffuseColor = new Color3(0.56, 0.55, 0.52);
  smokeMat.emissiveColor = new Color3(0.14, 0.14, 0.14);
  smokeMat.alpha = 0.24;

  // Reusable master VFX meshes (instanced at runtime -> zero GPU buffer allocations during firefights)
  const tracerMaster = MeshBuilder.CreateBox('tracerMaster', { width: 0.015, height: 0.015, depth: 1.0 }, scene);
  tracerMaster.material = tracerMat;
  tracerMaster.isPickable = false;
  tracerMaster.isVisible = false;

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

  const shellMaster = MeshBuilder.CreateCylinder('shellCasingMaster', { diameter: 0.010, height: 0.028, tessellation: 6 }, scene);
  shellMaster.material = brassMat;
  shellMaster.isPickable = false;
  shellMaster.isVisible = false;

  const smokeMaster = MeshBuilder.CreateSphere('gunSmokeMaster', { diameter: 0.085, segments: 4 }, scene);
  smokeMaster.material = smokeMat;
  smokeMaster.isPickable = false;
  smokeMaster.isVisible = false;

  scene.executeWhenReady(() => {
    if (disposed) return;
    tracerMat.freeze();
    bloodMat.freeze();
    dustMat.freeze();
    muzzleFlashMat.freeze();
    brassMat.freeze();
    smokeMat.freeze();
  });

  let vfxSeq = 0;
  const activeTracers: ActiveTracer[] = [];
  const activeBursts: ActiveBurst[] = [];
  const staticGroundBlood: Mesh[] = [];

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
    if (settledGoreNodes.length >= 110) {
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
    if (activeBursts.length >= 44) {
      const oldest = activeBursts.shift();
      if (oldest) {
        for (const p of oldest.particles) p.mesh.dispose();
      }
    }
    activeBursts.push(burst);
  };

  const spawnMuzzleFlash = (pos: Vector3, intensity = 22, fwdDir?: Vector3) => {
    muzzleLight.position.copyFrom(pos);
    muzzleLight.intensity = intensity;
    muzzleLightTimer = 0.044;

    const core = flashCoreMaster.createInstance(`mfc_${vfxSeq++}`);
    core.position.copyFrom(pos);
    core.isPickable = false;
    const sc = 0.85 + Math.random() * 0.45;
    core.scaling.setAll(sc);

    const particles: ActiveBurstParticle[] = [
      { mesh: core, vel: new Vector3(0, 0, 0), gravityScale: 0, mode: 'fade' },
    ];

    if (fwdDir) {
      for (let j = 0; j < 2; j++) {
        const jet = flashJetMaster.createInstance(`mfj_${vfxSeq++}`);
        jet.position.copyFrom(pos.add(fwdDir.scale(0.05)));
        jet.isPickable = false;
        jet.rotationQuaternion = Quaternion.FromLookDirectionLH(fwdDir, Vector3.Up()).multiply(
          Quaternion.RotationAxis(Vector3.Forward(), j * (Math.PI * 0.5) + Math.random() * 0.6)
        );
        particles.push({ mesh: jet, vel: new Vector3(0, 0, 0), gravityScale: 0, mode: 'fade' });
      }
    }

    pushBurst({
      particles,
      age: 0,
      maxAge: 0.038,
    });
  };

  const spawnGunSmokeAndShell = (
    muzzlePos: Vector3,
    ejectPos: Vector3,
    wRight: Vector3,
    wUp: Vector3,
    wFwd: Vector3,
    isAk: boolean
  ) => {
    // 1. Ejected spinning brass shell casing
    const shell = shellMaster.createInstance(`sh_${vfxSeq++}`);
    shell.isPickable = false;
    shell.position.copyFrom(ejectPos);
    shell.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    const sideSpd = (isAk ? 2.2 : 1.75) + Math.random() * 0.7;
    const upSpd = (isAk ? 1.65 : 1.45) + Math.random() * 0.6;
    const backSpd = (isAk ? -0.35 : -0.45) + (Math.random() - 0.5) * 0.35;
    const shellVel = wRight.scale(sideSpd).add(wUp.scale(upSpd)).add(wFwd.scale(backSpd));
    pushBurst({
      particles: [
        {
          mesh: shell,
          vel: shellVel,
          angVel: new Vector3(16 + Math.random() * 14, 18 + Math.random() * 14, 12),
          gravityScale: 1.0,
          mode: 'shell',
        },
      ],
      age: 0,
      maxAge: 0.48,
    });

    // 2. Two rising propellant smoke wisps
    const smokeParticles: ActiveBurstParticle[] = [];
    for (let s = 0; s < 2; s++) {
      const puff = smokeMaster.createInstance(`sm_${vfxSeq++}`);
      puff.isPickable = false;
      puff.position.copyFrom(muzzlePos.add(wFwd.scale(0.08 + s * 0.09)));
      puff.scaling.setAll(0.45);
      const puffVel = wFwd
        .scale(0.55 + Math.random() * 0.35)
        .add(wUp.scale(0.32 + Math.random() * 0.25))
        .add(wRight.scale((Math.random() - 0.5) * 0.24));
      smokeParticles.push({
        mesh: puff,
        vel: puffVel,
        gravityScale: -0.055,
        mode: 'smoke',
      });
    }
    pushBurst({
      particles: smokeParticles,
      age: 0,
      maxAge: 0.38,
    });
  };

  const spawnTracer = (start: Vector3, end: Vector3) => {
    const delta = end.subtract(start);
    const dist = delta.length();
    if (dist < 0.2) return;
    const len = Math.min(dist, 55);
    const tracer = tracerMaster.createInstance(`tr_${vfxSeq++}`);
    tracer.isPickable = false;
    tracer.scaling.set(1, 1, len);
    tracer.position.copyFrom(start.add(delta.scale(0.5)));
    tracer.rotationQuaternion = Quaternion.FromLookDirectionLH(delta.normalize(), Vector3.Up());
    activeTracers.push({ mesh: tracer, age: 0, maxAge: 0.052 });
  };

  const spawnImpactBurst = (pos: Vector3, isBlood: boolean, countMul = 1) => {
    const count = Math.min(10, (isBlood ? 5 : 4) * countMul);
    const particles: ActiveBurstParticle[] = [];
    const master = isBlood ? bloodPuffMaster : dustPuffMaster;
    for (let k = 0; k < count; k++) {
      const m = master.createInstance(`imp_${vfxSeq++}`);
      m.isPickable = false;
      m.position.copyFrom(pos);
      const vx = (Math.random() - 0.5) * (isBlood ? 3.4 : 2.6);
      const vy = (isBlood ? 0.5 : 0.8) + Math.random() * 2.4;
      const vz = (Math.random() - 0.5) * (isBlood ? 3.4 : 2.6);
      particles.push({ mesh: m, vel: new Vector3(vx, vy, vz), gravityScale: 1.0, mode: 'fade' });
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
      const latestWound = npc.wounds[npc.wounds.length - 1].mesh;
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

    const cap = MeshBuilder.CreateSphere(
      `stumpCap_${vfxSeq++}`,
      { diameter: radiusM * 2.1 * unitScale, segments: 6 },
      scene
    );
    cap.isPickable = false;
    cap.material = goreChunkMat;
    cap.parent = parentBone;
    cap.position.copyFrom(localChild);
    cap.rotationQuaternion = qRot.clone();
    cap.scaling.set(1.0, 0.52, 1.0);
    npc.goreStumps.push(cap);

    const bone = MeshBuilder.CreateCylinder(
      `stumpBone_${vfxSeq++}`,
      { diameter: radiusM * 0.65 * unitScale, height: 0.065 * unitScale, tessellation: 6 },
      scene
    );
    bone.isPickable = false;
    bone.material = goreBoneMat;
    bone.parent = parentBone;
    bone.position.copyFrom(localChild.add(dirLocal.scale(0.025 * unitScale)));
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

    const cavity = MeshBuilder.CreateSphere(
      `torsoCavity_${vfxSeq++}`,
      { diameter: 0.17 * unitScale, segments: 6 },
      scene
    );
    cavity.isPickable = false;
    cavity.material = woundHoleMat;
    cavity.parent = bone;
    cavity.position.copyFrom(localHit);
    cavity.scaling.set(1.15, 0.95, 0.58);
    npc.goreStumps.push(cavity);

    for (let r = 0; r < 3; r++) {
      const rib = MeshBuilder.CreateBox(
        `ribShard_${vfxSeq++}`,
        { width: 0.095 * unitScale, height: 0.016 * unitScale, depth: 0.018 * unitScale },
        scene
      );
      rib.isPickable = false;
      rib.material = goreBoneMat;
      rib.parent = bone;
      rib.position.set(
        localHit.x + (r - 1) * 0.022 * unitScale,
        localHit.y + (r - 1) * 0.032 * unitScale,
        localHit.z + 0.012 * unitScale
      );
      rib.rotation.set(0.25, (r - 1) * 0.35, (r - 1) * 0.28);
      npc.goreStumps.push(rib);
    }
  };

  const spawnHeadshotGore = (npc: NpcSoldier) => {
    if (npc.severedParts.head) {
      ensureBloodPool(npc, 1.05);
      return;
    }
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

    // Gruesome visceral skull/brain splatter chunks on the ground directly beneath the fallen head
    for (let k = 0; k < 8; k++) {
      const chunk = MeshBuilder.CreateBox(
        'headGoreChunk',
        {
          width: 0.045 + Math.random() * 0.075,
          height: 0.02 + Math.random() * 0.035,
          depth: 0.045 + Math.random() * 0.075,
        },
        scene
      );
      chunk.isPickable = false;
      chunk.material = k % 3 === 0 ? goreBrainMat : goreChunkMat;
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * 0.32;
      const cx = gx + Math.cos(ang) * dist;
      const cz = gz + Math.sin(ang) * dist;
      chunk.position.set(cx, world.getGroundHeight(cx, cz) + 0.016, cz);
      chunk.rotation.set(Math.random() * 0.3, Math.random() * Math.PI, Math.random() * 0.3);
      npc.headGoreMeshes.push(chunk);
    }
    // Visceral head-impact splash disc directly under fallen head (slope-aligned!)
    const splash = MeshBuilder.CreateDisc('headSplash', { radius: 0.40, tessellation: 12 }, scene);
    splash.isPickable = false;
    splash.material = bloodPoolMat;
    placeDecalOnTerrain(splash, gx, gz, 0.40, Math.random() * Math.PI * 2, 0.018);
    npc.headGoreMeshes.push(splash);
  };

  const attachWoundHole = (
    npc: NpcSoldier,
    hitZone: HitZone,
    impactPoint: Vector3
  ) => {
    if (npc.wounds.length >= 6) {
      const old = npc.wounds.shift();
      old?.mesh.dispose();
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
    const unitScale = Vector3.TransformNormal(Vector3.Up(), invBoneWM).length();

    const hole = MeshBuilder.CreateSphere('woundHole', { diameter: 0.055 * unitScale, segments: 5 }, scene);
    hole.isPickable = false;
    hole.material = woundHoleMat;
    hole.parent = targetBone;
    hole.position.copyFrom(localHit);
    hole.scaling.set(1.0, 1.0, 0.55);

    npc.wounds.push({
      mesh: hole,
      bleedTimer: 16.0,
      dripAccum: 0,
    });
  };

  const clearVfx = () => {
    for (const tr of activeTracers) tr.mesh.dispose();
    activeTracers.length = 0;
    for (const b of activeBursts) {
      for (const p of b.particles) p.mesh.dispose();
    }
    activeBursts.length = 0;
    for (const d of staticGroundBlood) d.dispose();
    staticGroundBlood.length = 0;
    for (const g of settledGoreNodes) g.dispose();
    settledGoreNodes.length = 0;
    severedLimbNodes.length = 0;
    goreGroundSpots.length = 0;
    activeGoreChunks.length = 0;
    muzzleLight.intensity = 0;
    muzzleLightTimer = 0;
  };

  const disposeNpcVisuals = (npc: NpcSoldier) => {
    npc.wounds.forEach((w) => w.mesh.dispose());
    npc.wounds = [];
    npc.goreStumps.forEach((m) => m.dispose());
    npc.goreStumps = [];
    npc.bloodPool?.mesh.dispose();
    npc.bloodPool = null;
    npc.headGoreMeshes.forEach((m) => m.dispose());
    npc.headGoreMeshes = [];
    npc.instance.dispose();
  };

  const triggerReload = () => {
    if (loadState !== 'ready' || !playerWeapon || reloadTimer >= 0) return;
    const maxMag = selectedWeapon === 'ak47' ? 30 : 15;
    if (ammoByWeapon[selectedWeapon] >= maxMag) return;
    reloadDuration = playerWeapon.weaponId === 'ak47' ? 2.05 : 1.60;
    reloadTimer = 0;
    reloadMagOutFired = false;
    reloadMagInFired = false;
    reloadBoltFired = false;
    reloadRefilled = false;
  };

  const rebuildPlayerWeapon = () => {
    if (disposed || loadState !== 'ready') return;
    reloadTimer = -1;
    playerWeapon?.dispose();
    playerWeapon = null;
    weaponMount?.dispose();
    weaponMount = null;

    const wc = weaponContainers.get(selectedWeapon);
    if (wc) {
      weaponMount = new TransformNode('fpWeaponMount', scene);
      playerWeapon = createNormalizedWeapon(
        selectedWeapon,
        wc,
        `fp_${selectedWeapon}`,
        world,
        scene,
        false,
        true
      );
      playerWeapon.root.parent = weaponMount;
    }
  };

  const microTex = createTacticalMicroTextures(scene);
  const tacticalMaskMats = createTacticalMaskMaterials(scene, microTex.fabricBump);

  const rebuildActors = () => {
    if (disposed || loadState !== 'ready') return;

    playerBody?.dispose();
    playerBody = null;
    fpArms?.dispose();
    fpArms = null;
    npcSoldiers.forEach(disposeNpcVisuals);
    npcSoldiers = [];

    const playerContainer = soldierContainers.get(selectedId);
    if (playerContainer) {
      playerBody = createSoldierInstance(
        selectedId,
        playerContainer,
        'player',
        true,
        null,
        weaponContainers,
        world,
        scene
      );
    }

    const armsContainer = soldierContainers.get(3);
    if (armsContainer) {
      fpArms = createFirstPersonArmsRig(armsContainer, scene);
    }

    rebuildPlayerWeapon();

    const enemyId: SoldierId = selectedId === 1 ? 3 : 1;
    const allyContainer = soldierContainers.get(selectedId);
    const enemyContainer = soldierContainers.get(enemyId);

    const spawns: Array<{
      id: SoldierId;
      team: 'ally' | 'enemy';
      weaponId: WeaponId;
      route: Array<[number, number]>;
      container?: AssetContainer;
    }> = [
      { id: selectedId, team: 'ally', weaponId: 'ak47', route: PATROL_ALLY_A, container: allyContainer },
      { id: selectedId, team: 'ally', weaponId: 'pistol', route: PATROL_ALLY_B, container: allyContainer },
      { id: enemyId, team: 'enemy', weaponId: 'ak47', route: PATROL_ENEMY_WEST, container: enemyContainer },
      { id: enemyId, team: 'enemy', weaponId: 'ak47', route: PATROL_ENEMY_EAST, container: enemyContainer },
      { id: enemyId, team: 'enemy', weaponId: 'pistol', route: PATROL_ENEMY_RUINS, container: enemyContainer },
    ];

    spawns.forEach((spec, idx) => {
      if (!spec.container) return;
      const [sx, sz] = spec.route[0];
      const sy = world.getGroundHeight(sx, sz);
      const inst = createSoldierInstance(
        spec.id,
        spec.container,
        `${spec.team}_${spec.id}_${idx}`,
        false,
        spec.weaponId,
        weaponContainers,
        world,
        scene,
        spec.team === 'enemy',
        tacticalMaskMats
      );
      inst.root.position.set(sx, sy, sz);

      npcSoldiers.push({
        soldierId: spec.id,
        team: spec.team,
        weaponId: spec.weaponId,
        instance: inst,
        waypoints: spec.route,
        waypointIdx: 1 % spec.route.length,
        x: sx,
        y: sy,
        z: sz,
        yaw: spec.team === 'enemy' ? Math.PI : 0,
        aimPitch: 0,
        stridePhase: idx * 1.4,
        crawlPhase: idx * 0.9,
        pauseTimer: idx % 2 === 0 ? 1.1 : 0.3,
        crouching: false,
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
        deadSeed: ((idx * 0.37 + 0.19) % 1),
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
        flinchTimer: 0,
        recoilKick: 0,
        fireCooldown: 0.4 + idx * 0.25,
        burstRemaining: 0,
        coverTimer: 1.4 + idx * 0.5,
        alertTimer: 0,
        lastThreatX: sx,
        lastThreatZ: sz,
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
        settledDead: false,
        losCheckTimer: idx * 0.03,
        cachedThreatNpcIdx: -2,
      });
    });
  };

  Promise.all([
    ...SOLDIER_PROFILES.map(async (profile) => {
      const container = await SceneLoader.LoadAssetContainerAsync(
        'https://kalidade-br.github.io/bodycam/soldado/',
        `${profile.id}.glb`,
        scene
      );
      tuneSoldierMaterials(profile.id, container, microTex);
      return { kind: 'soldier' as const, id: profile.id, container };
    }),
    ...WEAPON_PROFILES.map(async (wp) => {
      const file = wp.url.split('/').pop()!;
      const container = await SceneLoader.LoadAssetContainerAsync(
        'https://kalidade-br.github.io/bodycam/soldado/',
        file,
        scene
      );
      tuneWeaponMaterials(container);
      return { kind: 'weapon' as const, id: wp.id, container };
    }),
  ])
    .then((loaded) => {
      if (disposed) {
        loaded.forEach((item) => item.container.dispose());
        return;
      }
      loaded.forEach((item) => {
        if (item.kind === 'soldier') {
          soldierContainers.set(item.id, item.container);
        } else {
          weaponContainers.set(item.id, item.container);
        }
      });
      loadState = 'ready';
      onLoadStateChange?.('ready');
      rebuildActors();
    })
    .catch(() => {
      if (!disposed) {
        loadState = 'error';
        onLoadStateChange?.('error');
      }
    });

  const applyBulletDamageToNpc = (
    npc: NpcSoldier,
    hitZone: HitZone,
    damage: number,
    impactPoint: Vector3,
    attackerX: number,
    attackerZ: number,
    isPlayerShot: boolean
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
    const bDir = new Vector3(bDirX, 0.18, bDirZ).normalize();
    const bLocalFwd = bDirX * npcFwdX + bDirZ * npcFwdZ;
    const bLocalRight = bDirX * npcRightX + bDirZ * npcRightZ;

    attachWoundHole(npc, hitZone, impactPoint);
    spawnImpactBurst(impactPoint, true, hitZone === 'head' ? 2 : 1);

    // Every bullet rips physical flesh/bone chunks flying off & falling onto the trench mud!
    const isLimb = hitZone === 'leftArm' || hitZone === 'rightArm' || hitZone === 'leftLeg' || hitZone === 'rightLeg';
    spawnGoreChunks(
      impactPoint,
      bDir,
      hitZone === 'head' ? 5 : 3,
      hitZone === 'head' ? 2.4 : 1.7,
      1.3,
      3.4,
      hitZone === 'head' ? 'head' : hitZone === 'torso' ? 'torso' : 'flesh'
    );

    if (isPlayerShot && npc.team === 'ally') {
      friendlyFireTimer = 3.2;
    }

    // Progressive part damage & watermelon-style dismemberment (works on BOTH live AND dead bodies!)
    const prevPartHp = npc.partHp[hitZone];
    const partDamage = hitZone === 'head' ? Math.max(46, damage) : Math.max(26, damage);
    npc.partHp[hitZone] = prevPartHp - partDamage;
    const j = npc.instance.joints;
    let dismemberedNow = false;

    if (hitZone === 'head' && !npc.severedParts.head) {
      if (npc.partHp.head <= 0) {
        // Watermelon head explosion: obliterate head into neck stump + shower of skull/brain chunks!
        npc.severedParts.head = true;
        dismemberedNow = true;
        if (j.head) {
          j.head.getChildMeshes().forEach((m) => {
            m.isVisible = false;
          });
          j.head.scaling.setAll(0.0001);
          const stumpBase = j.neck ?? j.spine;
          if (stumpBase) {
            attachBloodyStump(npc, stumpBase, j.head, 0.068);
          }
        }
        spawnGoreChunks(impactPoint, bDir, 15, 3.6, 1.8, 5.2, 'head');
        spawnGroundBloodSmear(npc.x, npc.z, 0.52);
        npc.pendingHeadGore = false;
        ensureBloodPool(npc, 1.08);
        audio.playLanding(7.4);
      } else if (j.head) {
        // Progressive chunking on shot 1 while keeping the face covered with balaclava/goggles
        j.head.scaling.set(1.06, 0.78, 1.06);
      }
    } else if ((hitZone === 'leftArm' || hitZone === 'rightArm') && npc.severedParts[hitZone] !== 'full') {
      const isLeft = hitZone === 'leftArm';
      const upper = isLeft ? j.leftArm : j.rightArm;
      const fore = isLeft ? j.leftForeArm : j.rightForeArm;
      if (npc.partHp[hitZone] <= 0) {
        if (npc.severedParts[hitZone] === 'none' && upper && fore) {
          npc.severedParts[hitZone] = 'forearm';
          npc.partHp[hitZone] = 44; // Next shot takes off upper arm cleanly
          dismemberedNow = true;
          fore.scaling.setAll(0.0001);
          attachBloodyStump(npc, upper, fore, 0.048);
          spawnSeveredLimbProp(hitZone, 'forearm', false, impactPoint, bDir);
          spawnGoreChunks(impactPoint, bDir, 5, 2.2, 1.5, 3.6, 'flesh');
          if (!isLeft && npc.instance.hasBuiltInWeapon) {
            npc.instance.meshes.slice(1).forEach((m) => {
              m.isVisible = false;
            });
          }
        } else if (upper && j.spine) {
          const hadForearm = npc.severedParts[hitZone] === 'forearm';
          npc.severedParts[hitZone] = 'full';
          dismemberedNow = true;
          upper.scaling.setAll(0.0001);
          attachBloodyStump(npc, j.spine, upper, 0.064);
          spawnSeveredLimbProp(hitZone, 'full', hadForearm, impactPoint, bDir);
          spawnGoreChunks(impactPoint, bDir, 6, 2.3, 1.5, 3.8, 'flesh');
          if (!isLeft && npc.instance.hasBuiltInWeapon) {
            npc.instance.meshes.slice(1).forEach((m) => {
              m.isVisible = false;
            });
          }
        }
      }
    } else if ((hitZone === 'leftLeg' || hitZone === 'rightLeg') && npc.severedParts[hitZone] !== 'full') {
      const isLeft = hitZone === 'leftLeg';
      const upLeg = isLeft ? j.leftUpLeg : j.rightUpLeg;
      const leg = isLeft ? j.leftLeg : j.rightLeg;
      if (npc.partHp[hitZone] <= 0) {
        if (npc.severedParts[hitZone] === 'none' && upLeg && leg) {
          npc.severedParts[hitZone] = 'shin';
          npc.partHp[hitZone] = 48; // Next shot severs full thigh
          dismemberedNow = true;
          leg.scaling.setAll(0.0001);
          attachBloodyStump(npc, upLeg, leg, 0.060);
          spawnSeveredLimbProp(hitZone, 'shin', false, impactPoint, bDir);
          spawnGoreChunks(impactPoint, bDir, 5, 2.2, 1.4, 3.5, 'flesh');
        } else if (upLeg && j.hips) {
          const hadShin = npc.severedParts[hitZone] === 'shin';
          npc.severedParts[hitZone] = 'full';
          dismemberedNow = true;
          upLeg.scaling.setAll(0.0001);
          attachBloodyStump(npc, j.hips, upLeg, 0.082);
          spawnSeveredLimbProp(hitZone, 'full', hadShin, impactPoint, bDir);
          spawnGoreChunks(impactPoint, bDir, 6, 2.4, 1.5, 3.8, 'flesh');
        }
      }
    } else if (hitZone === 'torso' && !npc.severedParts.torsoRuptured && npc.partHp.torso <= 0) {
      npc.severedParts.torsoRuptured = true;
      dismemberedNow = true;
      attachTorsoRupture(npc, impactPoint);
      spawnGoreChunks(impactPoint, bDir, 8, 2.6, 1.6, 4.0, 'torso');
    }

    // Force weapon drop if either arm was severed on 3.glb NPCs
    if (
      (npc.severedParts.leftArm !== 'none' || npc.severedParts.rightArm !== 'none') &&
      npc.instance.heldWeapon &&
      !npc.weaponDropState
    ) {
      const startPos = npc.instance.heldWeapon.root.position.clone();
      const rgtX = Math.cos(npc.yaw);
      const rgtZ = -Math.sin(npc.yaw);
      npc.weaponDropState = {
        x: startPos.x,
        y: Math.max(world.getGroundHeight(startPos.x, startPos.z) + 0.1, startPos.y),
        z: startPos.z,
        vx: rgtX * 0.55 + bDirX * 0.4,
        vy: 0.45,
        vz: rgtZ * 0.55 + bDirZ * 0.4,
        yaw: npc.yaw + 0.45,
        pitch: 0.15,
        roll: 0.25,
        settled: false,
      };
    }

    // Pure conservation-of-momentum & friction physics: an 80kg dead body on mud barely twitches & NEVER slides up walls!
    if (npc.status === 'dead') {
      const mul = dismemberedNow ? 1.55 : 1.0;
      if (hitZone === 'head') {
        npc.hitHeadVelP += (bLocalFwd * 2.0 + (Math.random() - 0.5) * 0.7) * mul;
        npc.hitHeadVelR += (bLocalRight * 2.3 + (isLeftSide ? -0.5 : 0.5)) * mul;
      } else if (hitZone === 'leftLeg' || hitZone === 'rightLeg') {
        const kick = (1.35 + Math.random() * 0.55) * mul * (bLocalFwd >= 0 ? -1 : 1);
        if (isLeftSide) npc.hitLimbVelL += kick;
        else npc.hitLimbVelR += kick;
      } else if (hitZone === 'leftArm' || hitZone === 'rightArm') {
        const kick = (1.65 + Math.random() * 0.65) * mul * (bLocalFwd >= 0 ? -1 : 1);
        if (isLeftSide) npc.hitLimbVelL += kick;
        else npc.hitLimbVelR += kick;
      } else {
        npc.hitTorsoVelP += (bLocalFwd * 0.72 + (Math.random() - 0.5) * 0.3) * mul;
        npc.hitTorsoVelR += (bLocalRight * 0.85 + (isLeftSide ? -0.35 : 0.35)) * mul;
        npc.hitHeadVelP += -bLocalFwd * 0.55;
      }
      npc.settledDead = false;
      return;
    }

    const liveScale = dismemberedNow ? 1.15 : 0.85;
    if (hitZone === 'head') {
      npc.hitHeadVelP += (bLocalFwd * 8.0 + (Math.random() - 0.5) * 2.4) * liveScale;
      npc.hitHeadVelR += (bLocalRight * 8.5 + (isLeftSide ? -1.8 : 1.8)) * liveScale;
      npc.hitTorsoVelP += bLocalFwd * 2.6 * liveScale;
      npc.hitTorsoVelR += bLocalRight * 2.8 * liveScale;
      npc.hitSlideVx += bDirX * 0.14;
      npc.hitSlideVz += bDirZ * 0.14;
    } else if (isLimb) {
      const kick = (4.2 + Math.random() * 1.8) * liveScale * (bLocalFwd >= 0 ? -1 : 1);
      if (isLeftSide) npc.hitLimbVelL += kick;
      else npc.hitLimbVelR += kick;
      npc.hitTorsoVelR += (isLeftSide ? -2.2 : 2.2) * liveScale;
      npc.hitSlideVx += bDirX * 0.12;
      npc.hitSlideVz += bDirZ * 0.12;
    } else {
      npc.hitTorsoVelP += (bLocalFwd * 5.6 + (Math.random() - 0.5) * 1.6) * liveScale;
      npc.hitTorsoVelR += (bLocalRight * 6.0 + (isLeftSide ? -2.4 : 2.4)) * liveScale;
      npc.hitHeadVelP += -bLocalFwd * 2.6 * liveScale;
      npc.hitLimbVelL += (isLeftSide ? 2.8 : 1.1) * liveScale;
      npc.hitLimbVelR += (isLeftSide ? 1.1 : 2.8) * liveScale;
      npc.hitSlideVx += bDirX * 0.20;
      npc.hitSlideVz += bDirZ * 0.20;
    }

    npc.settledDead = false;
    npc.deathDir = Math.abs(bLocalRight) > 0.18 ? (bLocalRight > 0 ? 1 : -1) : isLeftSide ? -1 : 1;
    npc.flinchTimer = 0.34;
    npc.alertTimer = 8.0;
    npc.lastThreatX = attackerX;
    npc.lastThreatZ = attackerZ;

    // Zero-teleport death transition: capture exact live bone/pivot orientation so dying or finishing NEVER teleports or flips!
    const enterDeadState = (prevStatus: NpcCombatStatus, zone: HitZone) => {
      npc.deadSeed = Math.random();
      npc.crouching = false;
      npc.status = 'dead';
      npc.deathProgress = 0;
      npc.deathStartPitch = npc.instance.lastPivotPitch;
      npc.deathStartYaw = npc.instance.lastPivotYaw;
      npc.deathStartRoll = npc.instance.lastPivotRoll;
      npc.deathStartHipDropM = npc.instance.lastHipDropM;
      npc.hitSlideVx = 0;
      npc.hitSlideVz = 0;
      npc.wallTargetX = npc.x;
      npc.wallTargetZ = npc.z;
      if (npc.fatalZone !== 'head') {
        npc.fatalZone = zone;
      }

      if (prevStatus === 'downed') {
        // Already lying face-down/downed -> relax straight into place without rolling over or moving!
        npc.deathStyle = 'prone_sprawl';
        npc.fallPitchDir = 1;
        npc.fallVelX = 0;
        npc.fallVelZ = 0;
        return;
      }

      if (prevStatus === 'crawling') {
        // Already seated on ground facing threat -> slump straight back onto dirt OR rest against immediate rear wall!
        const backX = -Math.sin(npc.yaw);
        const backZ = -Math.cos(npc.yaw);
        let rearWall: { nx: number; nz: number } | null = null;
        for (const box of world.colliders) {
          if (npc.y + 0.15 >= box.maxY || npc.y + 0.95 <= box.minY) continue;
          const cx = Math.max(box.minX, Math.min(npc.x, box.maxX));
          const cz = Math.max(box.minZ, Math.min(npc.z, box.maxZ));
          const dx = npc.x - cx;
          const dz = npc.z - cz;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.01 && dist < 0.62) {
            const nx = dx / dist;
            const nz = dz / dist;
            if (nx * backX + nz * backZ < -0.25) {
              rearWall = { nx, nz };
              break;
            }
          }
        }
        if (rearWall) {
          npc.deathStyle = 'wall_slump';
          npc.wallNormalX = rearWall.nx;
          npc.wallNormalZ = rearWall.nz;
        } else {
          npc.deathStyle = 'supine_sprawl';
          npc.fallPitchDir = -1;
        }
        npc.fallVelX = 0;
        npc.fallVelZ = 0;
        return;
      }

      // Standing/crouching soldier killed -> check if an obstacle sits right behind their fall trajectory
      let bestScore = -Infinity;
      let bestWall: { nx: number; nz: number } | null = null;

      for (const box of world.colliders) {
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
        npc.deathStyle = 'wall_slump';
        npc.wallNormalX = bestWall.nx;
        npc.wallNormalZ = bestWall.nz;
        npc.fallVelX = 0;
        npc.fallVelZ = 0;
      } else {
        const knockSpeed = zone === 'head' ? 0.36 : zone === 'torso' ? 0.32 : 0.22;
        npc.fallVelX = bDirX * knockSpeed;
        npc.fallVelZ = bDirZ * knockSpeed;
        if (zone === 'head' && npc.deadSeed > 0.65) {
          npc.deathStyle = 'side_crumple';
        } else if (bLocalFwd >= 0.05) {
          npc.deathStyle = npc.deadSeed > 0.72 ? 'side_crumple' : 'prone_sprawl';
        } else {
          npc.deathStyle = npc.deadSeed > 0.60 ? 'side_crumple' : 'supine_sprawl';
        }
        npc.fallPitchDir =
          npc.deathStyle === 'prone_sprawl'
            ? 1
            : npc.deathStyle === 'supine_sprawl'
              ? -1
              : bLocalFwd >= 0
                ? 1
                : -1;
      }
    };

    if (hitZone === 'head') {
      const prevStatus = npc.status;
      npc.hp = 0;
      npc.fatalZone = 'head';
      enterDeadState(prevStatus, 'head');
      if (!npc.severedParts.head) {
        npc.pendingHeadGore = true;
      }
      audio.playLanding(6.8);
      return;
    }

    npc.hp = Math.max(0, npc.hp - damage);

    if (npc.status === 'active') {
      if (hitZone === 'leftLeg' || hitZone === 'rightLeg') {
        npc.status = 'crawling';
        npc.fatalZone = hitZone;
        npc.injuredSide = hitZone === 'leftLeg' ? 'left' : 'right';
        npc.hp = npc.severedParts[hitZone] !== 'none' ? Math.min(npc.hp, 24) : Math.max(24, Math.min(npc.hp, 45));
        npc.crouching = false;
        audio.playLanding(5.0);
      } else if (hitZone === 'rightArm' && npc.severedParts.rightArm !== 'none') {
        npc.status = 'downed';
        npc.fatalZone = 'rightArm';
        npc.fallPitchDir = bLocalFwd >= 0 ? 1 : -1;
        npc.hp = Math.max(18, Math.min(npc.hp, 28));
        npc.crouching = false;
        audio.playLanding(5.4);
      } else if (npc.hp <= 30) {
        npc.status = 'downed';
        npc.fatalZone = hitZone;
        npc.fallPitchDir = bLocalFwd >= 0 ? 1 : -1;
        npc.hp = Math.max(20, npc.hp);
        npc.crouching = false;
        audio.playLanding(5.4);
      }
    } else {
      // Finishing shot on downed or crawling soldier -> die cleanly in exact spot with zero teleport!
      if (npc.hp <= 0) {
        const prevStatus = npc.status;
        enterDeadState(prevStatus, hitZone);
        audio.playLanding(4.5);
      }
    }
  };

  const firePlayerBullet = (
    camera: Camera,
    playerState: PlayerBodyState,
    muzzleWorldPos: Vector3,
    ejectWorldPos: Vector3,
    wRight: Vector3,
    wUp: Vector3,
    wFwd: Vector3
  ) => {
    const isAk = selectedWeapon === 'ak47';
    if (ammoByWeapon[selectedWeapon] <= 0) {
      audio.playEmptyClick();
      triggerReload();
      return;
    }

    ammoByWeapon[selectedWeapon] -= 1;
    // Fast semi-auto click response on Pistol (~11.7 rps max) and crisp 612 RPM AK-47
    playerFireCooldown = isAk ? 0.098 : 0.085;

    const adsScale = playerState.isAiming ? 0.72 : 1.0;
    const crouchScale = playerState.isCrouching ? 0.82 : 1.0;
    recoilHeat = Math.min(1, recoilHeat + (isAk ? 0.16 : 0.22));
    const heatMul = 1.0 + recoilHeat * 0.44;

    if (isAk) {
      vmRecoilZ += 0.032 * adsScale;
      vmRecoilZVel += 0.46 * adsScale;
      vmRecoilPitch += 0.054 * adsScale;
      vmRecoilPitchVel += 1.48 * adsScale * heatMul;
      vmRecoilRollVel += (Math.random() > 0.5 ? 1 : -1) * (1.05 + Math.random() * 0.75) * adsScale;
      vmRecoilYawVel += (Math.random() - 0.5) * 1.1 * adsScale;
      vmClimbPitch = Math.min(0.11, vmClimbPitch + 0.013 * adsScale * crouchScale);
    } else {
      vmRecoilZ += 0.026 * adsScale;
      vmRecoilZVel += 0.38 * adsScale;
      vmRecoilPitch += 0.088 * adsScale;
      vmRecoilPitchVel += 2.25 * adsScale * heatMul;
      vmRecoilRollVel += (Math.random() > 0.5 ? 1 : -1) * (1.35 + Math.random() * 0.65) * adsScale;
      vmRecoilYawVel += (Math.random() - 0.5) * 0.9 * adsScale;
      vmClimbPitch = Math.min(0.14, vmClimbPitch + 0.017 * adsScale * crouchScale);
    }
    vmSlideKick = 1.0;
    vmTriggerTwitch = 1.0;

    audio.playGunshot(selectedWeapon, 0);
    spawnMuzzleFlash(muzzleWorldPos, isAk ? 26 : 20, wFwd);
    spawnGunSmokeAndShell(muzzleWorldPos, ejectWorldPos, wRight, wUp, wFwd, isAk);

    const pitchKick = (isAk ? 0.028 : 0.036) * adsScale * crouchScale * heatMul;
    const yawKick = (Math.random() - 0.5) * (isAk ? 0.020 : 0.014) * adsScale * heatMul;
    const rollKick = (Math.random() - 0.5) * (isAk ? 0.024 : 0.020) * adsScale;
    callbacks?.onPlayerRecoil?.(pitchKick, yawKick, rollKick, playerState.isAiming ? 0.36 : 0.46);

    const baseSpread = isAk
      ? playerState.isAiming
        ? 0.0055
        : 0.026
      : playerState.isAiming
        ? 0.004
        : 0.019;
    const heatSpread = recoilHeat * (playerState.isAiming ? (isAk ? 0.008 : 0.006) : (isAk ? 0.024 : 0.018));
    const moveSpread = Math.min(0.035, playerState.speedMs * 0.0045);
    const crouchMul = playerState.isCrouching ? 0.75 : 1.0;
    const totalSpread = (baseSpread + heatSpread + moveSpread) * crouchMul;

    const fwd = camera.getDirection(Vector3.Forward());
    const right = camera.getDirection(Vector3.Right());
    const up = camera.getDirection(Vector3.Up());
    const sx = (Math.random() - 0.5) * 2 * totalSpread;
    const sy = (Math.random() - 0.5) * 2 * totalSpread;
    const shotDir = fwd.add(right.scale(sx)).add(up.scale(sy)).normalize();

    const maxRange = 140;
    const worldHitDist = world.raycast(camera.position, shotDir, maxRange);
    let closestDist = worldHitDist !== null ? worldHitDist : maxRange;
    let hitNpc: NpcSoldier | null = null;
    let hitZone: HitZone = 'torso';
    let damage = isAk ? 38 : 28;

    // Test every soldier using LIVE skeleton bone world positions across all 6 granular HitZones
    for (const npc of npcSoldiers) {
      npc.instance.root.computeWorldMatrix(true);
      const j = npc.instance.joints;
      const fallbackUp = npc.status === 'active';

      let headCenter: Vector3 | null = null;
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
        const headUpDir =
          spineToHead.lengthSquared() > 1e-4 ? spineToHead.normalize() : Vector3.Up();

        if (!npc.severedParts.head) {
          headCenter = hPos.add(headUpDir.scale(0.11));
        }
        upperChestCenter = Vector3.Lerp(sPos, hPos, 0.56);
        waistCenter = Vector3.Lerp(pPos, sPos, 0.48);

        if (npc.severedParts.leftLeg !== 'full' && j.leftUpLeg && j.leftLeg) {
          j.leftUpLeg.computeWorldMatrix(true);
          j.leftLeg.computeWorldMatrix(true);
          const lUp = j.leftUpLeg.absolutePosition;
          const lKn = j.leftLeg.absolutePosition;
          const lDir = lKn.subtract(lUp);
          const lNorm = lDir.lengthSquared() > 1e-4 ? lDir.normalize() : Vector3.Down();
          limbSpheres.push({ center: Vector3.Lerp(lUp, lKn, 0.48), radius: 0.14, zone: 'leftLeg', dmg: isAk ? 30 : 24 });
          if (npc.severedParts.leftLeg === 'none') {
            limbSpheres.push({ center: lKn.add(lNorm.scale(0.20)), radius: 0.12, zone: 'leftLeg', dmg: isAk ? 30 : 24 });
          }
        }
        if (npc.severedParts.rightLeg !== 'full' && j.rightUpLeg && j.rightLeg) {
          j.rightUpLeg.computeWorldMatrix(true);
          j.rightLeg.computeWorldMatrix(true);
          const rUp = j.rightUpLeg.absolutePosition;
          const rKn = j.rightLeg.absolutePosition;
          const rDir = rKn.subtract(rUp);
          const rNorm = rDir.lengthSquared() > 1e-4 ? rDir.normalize() : Vector3.Down();
          limbSpheres.push({ center: Vector3.Lerp(rUp, rKn, 0.48), radius: 0.14, zone: 'rightLeg', dmg: isAk ? 30 : 24 });
          if (npc.severedParts.rightLeg === 'none') {
            limbSpheres.push({ center: rKn.add(rNorm.scale(0.20)), radius: 0.12, zone: 'rightLeg', dmg: isAk ? 30 : 24 });
          }
        }
        if (npc.severedParts.leftArm !== 'full' && j.leftArm && j.leftForeArm) {
          j.leftArm.computeWorldMatrix(true);
          j.leftForeArm.computeWorldMatrix(true);
          limbSpheres.push({
            center: Vector3.Lerp(j.leftArm.absolutePosition, j.leftForeArm.absolutePosition, 0.5),
            radius: 0.11,
            zone: 'leftArm',
            dmg: isAk ? 30 : 24,
          });
          if (npc.severedParts.leftArm === 'none' && j.leftHand) {
            j.leftHand.computeWorldMatrix(true);
            limbSpheres.push({
              center: Vector3.Lerp(j.leftForeArm.absolutePosition, j.leftHand.absolutePosition, 0.5),
              radius: 0.11,
              zone: 'leftArm',
              dmg: isAk ? 30 : 24,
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
            dmg: isAk ? 30 : 24,
          });
          if (npc.severedParts.rightArm === 'none' && j.rightHand) {
            j.rightHand.computeWorldMatrix(true);
            limbSpheres.push({
              center: Vector3.Lerp(j.rightForeArm.absolutePosition, j.rightHand.absolutePosition, 0.5),
              radius: 0.11,
              zone: 'rightArm',
              dmg: isAk ? 30 : 24,
            });
          }
        }
      } else {
        if (!npc.severedParts.head) {
          headCenter = fallbackUp
            ? new Vector3(npc.x, npc.y + 1.58 - (npc.crouching ? 0.45 : 0), npc.z)
            : new Vector3(npc.x, npc.y + 0.30, npc.z);
        }
        upperChestCenter = new Vector3(npc.x, npc.y + (fallbackUp ? 1.18 : 0.26), npc.z);
        waistCenter = new Vector3(npc.x, npc.y + (fallbackUp ? 0.85 : 0.20), npc.z);
        limbSpheres.push({
          center: new Vector3(npc.x, npc.y + (fallbackUp ? 0.42 : 0.16), npc.z),
          radius: 0.20,
          zone: 'leftLeg',
          dmg: isAk ? 28 : 22,
        });
      }

      let bestNpcT: number | null = null;
      let bestZone: HitZone = 'torso';
      let bestDmg = isAk ? 38 : 28;

      const hT = headCenter
        ? rayIntersectSegmentSphere(camera.position, shotDir, headCenter, 0.18, closestDist)
        : null;
      const cT = rayIntersectSegmentSphere(camera.position, shotDir, upperChestCenter, 0.23, closestDist);
      const wT = rayIntersectSegmentSphere(camera.position, shotDir, waistCenter, 0.22, closestDist);

      if (hT !== null) {
        bestNpcT = hT;
        bestZone = 'head';
        bestDmg = isAk ? 54 : 46;
      }
      if (cT !== null && (bestNpcT === null || (cT < bestNpcT - 0.06 && bestZone !== 'head') || cT < bestNpcT - 0.10)) {
        bestNpcT = cT;
        bestZone = 'torso';
        bestDmg = isAk ? 42 : 32;
      }
      if (wT !== null && (bestNpcT === null || (wT < bestNpcT - 0.06 && bestZone !== 'head') || wT < bestNpcT - 0.10)) {
        bestNpcT = wT;
        bestZone = 'torso';
        bestDmg = isAk ? 36 : 28;
      }
      for (const ls of limbSpheres) {
        const lT = rayIntersectSegmentSphere(camera.position, shotDir, ls.center, ls.radius, closestDist);
        if (lT !== null && (bestNpcT === null || lT < bestNpcT)) {
          bestNpcT = lT;
          bestZone = ls.zone;
          bestDmg = ls.dmg;
        }
      }

      if (bestNpcT !== null && bestNpcT < closestDist) {
        closestDist = bestNpcT;
        hitNpc = npc;
        hitZone = bestZone;
        damage = bestDmg;
      }
    }

    const impactPoint = camera.position.add(shotDir.scale(closestDist));
    spawnTracer(muzzleWorldPos, impactPoint);

    for (const npc of npcSoldiers) {
      if (npc.status !== 'active') continue;
      if (Math.hypot(npc.x - playerState.x, npc.z - playerState.z) < 38) {
        npc.alertTimer = 6.5;
        npc.lastThreatX = playerState.x;
        npc.lastThreatZ = playerState.z;
      }
    }

    if (hitNpc) {
      audio.playBulletImpact(true, hitZone === 'head', closestDist);
      applyBulletDamageToNpc(
        hitNpc,
        hitZone,
        damage,
        impactPoint,
        playerState.x,
        playerState.z,
        true
      );
    } else if (worldHitDist !== null) {
      spawnImpactBurst(impactPoint, false);
      audio.playBulletImpact(false, false, closestDist);
    }
  };

  const fireNpcBullet = (
    shooter: NpcSoldier,
    targetPos: Vector3,
    playerState: PlayerBodyState
  ) => {
    const isAk = shooter.weaponId === 'ak47';
    shooter.recoilKick = 1.0;

    const eyeH = shooter.crouching ? 1.02 : 1.44;
    const fwdX = Math.sin(shooter.yaw);
    const fwdZ = Math.cos(shooter.yaw);
    const muzzlePos = new Vector3(shooter.x + fwdX * 0.45, shooter.y + eyeH - 0.12, shooter.z + fwdZ * 0.45);

    const distToPlayer = Math.hypot(shooter.x - playerState.x, shooter.z - playerState.z);
    audio.playGunshot(shooter.weaponId, distToPlayer);
    spawnMuzzleFlash(muzzlePos, 14);

    const rawDir = targetPos.subtract(muzzlePos);
    const distToTarget = Math.max(0.5, rawDir.length());
    const dirNorm = rawDir.scale(1 / distToTarget);

    const spread = isAk ? 0.058 : 0.068;
    const shotDir = new Vector3(
      dirNorm.x + (Math.random() - 0.5) * 2 * spread,
      dirNorm.y + (Math.random() - 0.5) * 1.4 * spread,
      dirNorm.z + (Math.random() - 0.5) * 2 * spread
    ).normalize();

    const maxRange = 90;
    const worldHitDist = world.raycast(muzzlePos, shotDir, maxRange);
    let closestDist = worldHitDist !== null ? worldHitDist : maxRange;

    let hitNpc: NpcSoldier | null = null;
    const npcDmg = isAk ? 24 : 18;
    for (const other of npcSoldiers) {
      if (other.status === 'dead' || other === shooter) continue;
      const isDown = other.status !== 'active';
      const chest = isDown
        ? new Vector3(other.x, other.y + 0.18, other.z)
        : new Vector3(other.x, other.y + 1.15 - (other.crouching ? 0.29 : 0), other.z);
      const t = rayIntersectSegmentSphere(muzzlePos, shotDir, chest, 0.30, closestDist);
      if (t !== null) {
        closestDist = t;
        hitNpc = other;
      }
    }

    let hitPlayer = false;
    let nearMissPlayer = false;
    if (!playerState.isDead) {
      const pHeight = playerState.isCrouching ? 0.72 : 1.18;
      const pCenter = new Vector3(playerState.x, playerState.y + pHeight, playerState.z);
      const toPlayer = pCenter.subtract(muzzlePos);
      const proj = Vector3.Dot(toPlayer, shotDir);
      if (proj > 0.5 && proj < closestDist) {
        const closestPt = muzzlePos.add(shotDir.scale(proj));
        const perpDist = Vector3.Distance(closestPt, pCenter);
        if (perpDist < 0.36 && shooter.team === 'enemy') {
          closestDist = proj;
          hitPlayer = true;
          hitNpc = null;
        } else if (perpDist < 2.2) {
          nearMissPlayer = true;
        }
      }
    }

    const impactPoint = muzzlePos.add(shotDir.scale(closestDist));
    spawnTracer(muzzlePos, impactPoint);

    if (hitPlayer) {
      const dmg = isAk ? 18 + Math.floor(Math.random() * 6) : 14 + Math.floor(Math.random() * 5);
      callbacks?.onPlayerHit?.(dmg, shooter.x, shooter.z);
      return;
    }

    if (nearMissPlayer && shooter.team === 'enemy') {
      audio.playBulletCrack();
      callbacks?.onPlayerSuppression?.(0.42);
    }

    if (hitNpc) {
      applyBulletDamageToNpc(hitNpc, 'torso', npcDmg, impactPoint, shooter.x, shooter.z, false);
    } else if (worldHitDist !== null) {
      spawnImpactBurst(impactPoint, false);
    }
  };

  const dynamicObstaclesCache: DynamicObstacle[] = [];

  return {
    setSelection(soldierId: SoldierId, weaponId: WeaponId) {
      const soldierChanged = soldierId !== selectedId;
      const weaponChanged = weaponId !== selectedWeapon;
      selectedId = soldierId;
      selectedWeapon = weaponId;
      if (soldierChanged) {
        rebuildActors();
      } else if (weaponChanged) {
        rebuildPlayerWeapon();
      }
    },
    triggerReload,
    resetCombat() {
      ammoByWeapon.ak47 = 30;
      ammoByWeapon.pistol = 15;
      reloadTimer = -1;
      friendlyFireTimer = 0;
      playerFireCooldown = 0;
      vmRecoilZ = 0;
      vmRecoilZVel = 0;
      vmRecoilPitch = 0;
      vmRecoilPitchVel = 0;
      vmRecoilYaw = 0;
      vmRecoilYawVel = 0;
      vmRecoilRoll = 0;
      vmRecoilRollVel = 0;
      vmClimbPitch = 0;
      vmTriggerTwitch = 0;
      recoilHeat = 0;
      vmSlideKick = 0;
      clearVfx();
      if (loadState === 'ready') {
        rebuildActors();
      }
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
      let alliesRemaining = 0;
      for (const n of npcSoldiers) {
        if (n.status !== 'active') continue;
        if (n.team === 'enemy') enemiesRemaining++;
        else alliesRemaining++;
      }
      return {
        ammo: ammoByWeapon[selectedWeapon],
        maxAmmo: selectedWeapon === 'ak47' ? 30 : 15,
        isReloading: reloadTimer >= 0,
        friendlyFireTimer,
        enemiesRemaining,
        alliesRemaining,
      };
    },
    getLoadState() {
      return loadState;
    },
    update(
      dt: number,
      elapsedSec: number,
      playerState: PlayerBodyState,
      camera: Camera,
      wantsFire = false,
      hasShotTap = false,
      onShotTapConsumed?: () => void
    ): FaceBlurBox[] {
      const clampedDt = Math.min(dt, 0.05);
      friendlyFireTimer = Math.max(0, friendlyFireTimer - clampedDt);
      playerFireCooldown = Math.max(0, playerFireCooldown - clampedDt);

      if (muzzleLightTimer > 0) {
        muzzleLightTimer -= clampedDt;
        if (muzzleLightTimer <= 0) muzzleLight.intensity = 0;
      }
      for (let i = activeTracers.length - 1; i >= 0; i--) {
        const tr = activeTracers[i];
        tr.age += clampedDt;
        if (tr.age >= tr.maxAge) {
          tr.mesh.dispose();
          activeTracers.splice(i, 1);
        }
      }
      for (let i = activeBursts.length - 1; i >= 0; i--) {
        const b = activeBursts[i];
        b.age += clampedDt;
        if (b.age >= b.maxAge) {
          for (const p of b.particles) p.mesh.dispose();
          activeBursts.splice(i, 1);
        } else {
          const lifeFrac = b.age / b.maxAge;
          for (const p of b.particles) {
            const gScale = p.gravityScale ?? 1.0;
            p.vel.y -= 9.8 * gScale * clampedDt;
            p.mesh.position.addInPlace(p.vel.scale(clampedDt));
            if (p.angVel) {
              p.mesh.rotation.x += p.angVel.x * clampedDt;
              p.mesh.rotation.y += p.angVel.y * clampedDt;
              p.mesh.rotation.z += p.angVel.z * clampedDt;
            }
            if (p.mode === 'smoke') {
              const s = lifeFrac < 0.55 ? 0.45 + lifeFrac * 2.5 : Math.max(0.05, (1 - lifeFrac) * 4.0);
              p.mesh.scaling.setAll(s);
            } else if (p.mode === 'shell') {
              p.mesh.scaling.setAll(lifeFrac > 0.8 ? Math.max(0.1, (1 - lifeFrac) * 5) : 1);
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
        const resolved = resolveNpcWorldCollision(world, pos.x, pos.z, nextX, nextZ, pos.y, 0.06, 0.14, 0.08);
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
          if (g.vel.y < -0.65) {
            g.vel.y = -g.vel.y * 0.24;
            g.vel.x *= 0.45;
            g.vel.z *= 0.45;
            g.angVel.scaleInPlace(0.45);
          } else {
            g.vel.set(0, 0, 0);
            g.angVel.set(0, 0, 0);
            g.settled = true;
            recordGoreGroundSpot(pos, Math.max(0.24, g.blurRadius));
          }
        }
      }

      const isSprinting =
        playerState.speedMs > 4.6 && !playerState.isCrouching && !playerState.isSliding;
      sprintBlend += ((isSprinting ? 1 : 0) - sprintBlend) * (1 - Math.exp(-9 * clampedDt));
      crouchBlendVm +=
        ((playerState.isCrouching ? 1 : 0) - crouchBlendVm) * (1 - Math.exp(-11 * clampedDt));
      slideBlendVm +=
        ((playerState.isSliding ? 1 : 0) - slideBlendVm) * (1 - Math.exp(-12 * clampedDt));
      const wantAim = playerState.isAiming && !isSprinting && reloadTimer < 0 && !playerState.isDead;
      aimBlend += ((wantAim ? 1 : 0) - aimBlend) * (1 - Math.exp(-13 * clampedDt));

      // Multi-axis spring-damper for physical weapon recoil & rapid-fire muzzle climb
      vmRecoilZVel += (-260 * vmRecoilZ - 26 * vmRecoilZVel) * clampedDt;
      vmRecoilZ = Math.max(-0.012, Math.min(0.085, vmRecoilZ + vmRecoilZVel * clampedDt));
      vmRecoilPitchVel += (-240 * vmRecoilPitch - 22 * vmRecoilPitchVel) * clampedDt;
      vmRecoilPitch = Math.max(-0.04, Math.min(0.28, vmRecoilPitch + vmRecoilPitchVel * clampedDt));
      vmRecoilYawVel += (-220 * vmRecoilYaw - 21 * vmRecoilYawVel) * clampedDt;
      vmRecoilYaw += vmRecoilYawVel * clampedDt;
      vmRecoilRollVel += (-230 * vmRecoilRoll - 22 * vmRecoilRollVel) * clampedDt;
      vmRecoilRoll += vmRecoilRollVel * clampedDt;

      vmClimbPitch *= Math.exp(-7.5 * clampedDt);
      recoilHeat *= Math.exp(-4.2 * clampedDt);
      vmTriggerTwitch = Math.max(0, vmTriggerTwitch - clampedDt * 12);
      vmSlideKick = Math.max(0, vmSlideKick - clampedDt * 15);

      // 1. Sync Player First-Person Body cleanly behind chest-cam (never clipping when crouching)
      if (playerBody) {
        const backOffset =
          (playerBody.id === 1 ? -0.31 : playerBody.isRigged ? -0.25 : -0.33) -
          crouchBlendVm * 0.11 -
          sprintBlend * 0.08 -
          slideBlendVm * 0.08;
        const leanSide = playerState.leanValue * 0.16;
        const bx =
          playerState.x +
          Math.sin(playerState.yaw) * backOffset +
          Math.cos(playerState.yaw) * leanSide;
        const bz =
          playerState.z +
          Math.cos(playerState.yaw) * backOffset -
          Math.sin(playerState.yaw) * leanSide;
        playerBody.root.position.set(bx, playerState.y, bz);
        playerBody.root.rotation.y = playerState.yaw;

        animateSoldierPose(
          playerBody,
          clampedDt,
          playerState.speedMs,
          playerState.stridePhase,
          0,
          playerState.isCrouching,
          playerState.isSliding,
          playerState.isAirborne,
          playerState.leanValue,
          elapsedSec,
          0,
          0,
          0,
          0,
          playerState.isDead ? 'dead' : 'active',
          1,
          0
        );

        if (playerState.isDead && playerBody.downBlend > 0.05) {
          playerBody.root.computeWorldMatrix(true);
          const pj = playerBody.joints;
          let maxDef = 0;
          for (const node of [pj.hips, pj.spine, pj.leftLeg, pj.rightLeg, pj.leftFoot, pj.rightFoot]) {
            if (!node) continue;
            node.computeWorldMatrix(true);
            const wp = node.absolutePosition;
            const d = world.getGroundHeight(wp.x, wp.z) + 0.11 - wp.y;
            if (d > maxDef) maxDef = d;
          }
          if (maxDef > 0.002) {
            playerBody.pivot.position.y += Math.min(0.95, maxDef);
          }
        }
      }

      // 2. Sync First-Person Weapon Viewmodel + Palm-Anchored Two-Handed Gloved IK
      if (weaponMount && playerWeapon) {
        if (weaponMount.parent !== camera) {
          weaponMount.parent = camera;
        }
        if (fpArms && fpArms.root.parent !== camera) {
          fpArms.root.parent = camera;
          fpArms.root.position.set(0, 0, 0);
        }

        if (playerState.isDead) {
          weaponMount.position.set(0.25, -0.85, 0.1);
        } else {
          const targetSway = Math.max(-0.08, Math.min(0.08, -playerState.yawRate * 0.018));
          swayYaw += (targetSway - swayYaw) * (1 - Math.exp(-12 * clampedDt));

          const aimDamp = 1 - aimBlend * 0.72;
          const moveAmp = Math.min(1.2, playerState.speedMs / 4.2) * aimDamp;
          const bobX =
            !playerState.isAirborne && playerState.speedMs > 0.3
              ? Math.cos(playerState.stridePhase) * 0.013 * moveAmp
              : Math.sin(elapsedSec * 1.4) * 0.002 * aimDamp;
          const bobY =
            !playerState.isAirborne && playerState.speedMs > 0.3
              ? -Math.abs(Math.sin(playerState.stridePhase)) * 0.014 * moveAmp
              : Math.cos(elapsedSec * 1.4) * 0.002 * aimDamp;

          let rT = -1;
          if (reloadTimer >= 0) {
            reloadTimer += clampedDt;
            rT = Math.min(1, reloadTimer / reloadDuration);
            if (rT >= 0.22 && !reloadMagOutFired) {
              reloadMagOutFired = true;
              audio.playReloadStage('magOut');
            }
            if (rT >= 0.62 && !reloadMagInFired) {
              reloadMagInFired = true;
              audio.playReloadStage('magIn');
            }
            if (rT >= 0.72 && !reloadRefilled) {
              reloadRefilled = true;
              ammoByWeapon[selectedWeapon] = selectedWeapon === 'ak47' ? 30 : 15;
            }
            if (rT >= 0.84 && !reloadBoltFired) {
              reloadBoltFired = true;
              audio.playReloadStage('boltRack');
            }
            if (reloadTimer >= reloadDuration) {
              reloadTimer = -1;
              rT = -1;
            }
          }

          const reloadEnvelope = rT >= 0 ? Math.sin(rT * Math.PI) : 0;

          if (playerWeapon.weaponId === 'ak47') {
            const hipX = 0.105 + bobX - sprintBlend * 0.035 + playerState.leanValue * 0.025;
            const hipY =
              -0.165 + bobY - sprintBlend * 0.04 - crouchBlendVm * 0.012 + reloadEnvelope * 0.02;
            const hipZ = 0.23 - sprintBlend * 0.03 + reloadEnvelope * 0.02;

            const adsX = 0.009 + bobX * 0.35;
            const adsY = -0.105 + bobY * 0.35;
            const adsZ = 0.24;

            weaponMount.position.set(
              hipX + (adsX - hipX) * aimBlend,
              hipY + (adsY - hipY) * aimBlend + vmRecoilZ * 0.14,
              hipZ + (adsZ - hipZ) * aimBlend - vmRecoilZ
            );

            const hipRx =
              0.03 + sprintBlend * 0.16 + slideBlendVm * 0.14 + bobY * 0.7 - reloadEnvelope * 0.18;
            const hipRy = -0.10 - sprintBlend * 0.42 + swayYaw - reloadEnvelope * 0.22;
            const hipRz =
              0.04 + sprintBlend * 0.22 + playerState.leanValue * 0.10 - reloadEnvelope * 0.36;

            weaponMount.rotation.set(
              hipRx * (1 - aimBlend) - (vmRecoilPitch + vmClimbPitch),
              hipRy * (1 - aimBlend) + swayYaw * 0.35 * aimBlend + vmRecoilYaw,
              hipRz * (1 - aimBlend) + playerState.leanValue * 0.06 * aimBlend + vmRecoilRoll
            );

            let magDropM = 0;
            let boltPullM = Math.sin(vmSlideKick * Math.PI) * 0.082;
            if (rT >= 0) {
              if (rT < 0.22) {
                magDropM = 0;
              } else if (rT < 0.48) {
                const p = (rT - 0.22) / 0.26;
                magDropM = p * p * 0.38;
              } else if (rT < 0.54) {
                magDropM = 0.38;
              } else if (rT < 0.74) {
                const p = (rT - 0.54) / 0.20;
                magDropM = (1 - p) * (1 - p) * 0.38;
              }
              if (rT >= 0.80 && rT <= 0.94) {
                const bp = (rT - 0.80) / 0.14;
                boltPullM = Math.max(boltPullM, Math.sin(bp * Math.PI) * 0.085);
              }
            }

            if (playerWeapon.magMainBone && playerWeapon.magMainRestPos && playerWeapon.magMainDownLocal) {
              playerWeapon.magMainBone.position
                .copyFrom(playerWeapon.magMainRestPos)
                .addInPlace(playerWeapon.magMainDownLocal.scale(magDropM));
            }
            if (playerWeapon.boltBone && playerWeapon.boltRestPos && playerWeapon.boltBackLocal) {
              playerWeapon.boltBone.position
                .copyFrom(playerWeapon.boltRestPos)
                .addInPlace(playerWeapon.boltBackLocal.scale(boltPullM));
            }

            if (fpArms) {
              camera.computeWorldMatrix();
              weaponMount.computeWorldMatrix(true);
              const wm = weaponMount.getWorldMatrix();

              // Verified AK-47 palm-centered targets:
              // Pistol grip X:[-0.026..0.008] Z:[-0.09..-0.02]; Handguard X:[-0.033..0.014] Y:[0.057..0.117] Z:[0.22..0.38]
              const rightPalmLocal = new Vector3(0.018, -0.016, -0.048);
              let leftPalmLocal = new Vector3(-0.012, 0.028, 0.285);
              let leftFingerCurl = 0.72 + vmTriggerTwitch * 0.12;

              if (rT >= 0) {
                if (rT < 0.22) {
                  const p = rT / 0.22;
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.012, 0.028, 0.285),
                    new Vector3(-0.022, -0.055, 0.135),
                    p
                  );
                } else if (rT < 0.75) {
                  leftPalmLocal = new Vector3(-0.022, -0.055 - magDropM * 0.85, 0.135);
                  leftFingerCurl = 1.02;
                } else if (rT < 0.95) {
                  const p = Math.sin(((rT - 0.75) / 0.20) * Math.PI);
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.012, 0.028, 0.285),
                    new Vector3(-0.042, 0.078, 0.145 - boltPullM),
                    p
                  );
                  leftFingerCurl = 0.88;
                }
              }

              const rightPalmWorld = Vector3.TransformCoordinates(rightPalmLocal, wm);
              const leftPalmWorld = Vector3.TransformCoordinates(leftPalmLocal, wm);
              const camMat = camera.getWorldMatrix();
              const rPole = Vector3.TransformCoordinates(
                new Vector3(0.36, -0.22 + vmRecoilZ * 0.35, -0.08 - vmRecoilZ * 0.4),
                camMat
              );
              const lPole = Vector3.TransformCoordinates(
                new Vector3(-0.34, -0.28 + vmRecoilZ * 0.3, 0.02 - vmRecoilZ * 0.3),
                camMat
              );

              const wRight = Vector3.TransformNormal(Vector3.Right(), wm).normalize();
              const wUp = Vector3.TransformNormal(Vector3.Up(), wm).normalize();
              const wFwd = Vector3.TransformNormal(Vector3.Forward(), wm).normalize();

              solveTwoBoneArmIK(
                fpArms.rightIK,
                rightPalmWorld,
                0.074,
                rPole,
                wFwd.scale(0.95).add(wUp.scale(-0.30)),
                wRight.scale(-0.96).add(wUp.scale(0.25)),
                1.18,
                0.56 + vmTriggerTwitch * 0.26,
                0.58
              );
              solveTwoBoneArmIK(
                fpArms.leftIK,
                leftPalmWorld,
                0.072,
                lPole,
                wRight.scale(0.95).add(wUp.scale(0.26)).add(wFwd.scale(0.15)),
                wUp.scale(0.96).add(wRight.scale(-0.28)),
                leftFingerCurl,
                leftFingerCurl * 0.95,
                0.56
              );
            }
          } else {
            const hipX = 0.090 + bobX - sprintBlend * 0.03 + playerState.leanValue * 0.02;
            const hipY =
              -0.135 + bobY - sprintBlend * 0.045 - crouchBlendVm * 0.01 + reloadEnvelope * 0.022;
            const hipZ = 0.35 - sprintBlend * 0.03;

            const adsX = 0.0 + bobX * 0.35;
            const adsY = -0.088 + bobY * 0.35;
            const adsZ = 0.33;

            weaponMount.position.set(
              hipX + (adsX - hipX) * aimBlend,
              hipY + (adsY - hipY) * aimBlend + vmRecoilZ * 0.16,
              hipZ + (adsZ - hipZ) * aimBlend - vmRecoilZ
            );

            const hipRx =
              0.03 + sprintBlend * 0.24 + slideBlendVm * 0.14 + bobY * 0.7 - reloadEnvelope * 0.20;
            const hipRy = -0.08 - sprintBlend * 0.28 + swayYaw - reloadEnvelope * 0.26;
            const hipRz =
              0.04 + sprintBlend * 0.14 + playerState.leanValue * 0.08 - reloadEnvelope * 0.32;

            weaponMount.rotation.set(
              hipRx * (1 - aimBlend) - (vmRecoilPitch + vmClimbPitch),
              hipRy * (1 - aimBlend) + swayYaw * 0.35 * aimBlend + vmRecoilYaw,
              hipRz * (1 - aimBlend) + playerState.leanValue * 0.05 * aimBlend + vmRecoilRoll
            );

            let magDropM = 0;
            const emptySlideLock = ammoByWeapon.pistol === 0 && rT < 0 ? 0.030 : 0;
            let slideBackM = Math.max(emptySlideLock, Math.sin(vmSlideKick * Math.PI) * 0.038);
            if (rT >= 0) {
              if (rT >= 0.18 && rT < 0.45) {
                const p = (rT - 0.18) / 0.27;
                magDropM = p * p * 0.22;
              } else if (rT >= 0.45 && rT < 0.52) {
                magDropM = 0.22;
              } else if (rT >= 0.52 && rT < 0.76) {
                const p = (rT - 0.52) / 0.24;
                magDropM = (1 - p) * (1 - p) * 0.22;
              }
              if (rT >= 0.80 && rT <= 0.94) {
                slideBackM = Math.max(slideBackM, Math.sin(((rT - 0.80) / 0.14) * Math.PI) * 0.038);
              }
            }

            if (playerWeapon.pistolMagMesh && playerWeapon.pistolMagRestPos) {
              playerWeapon.pistolMagMesh.position.set(
                playerWeapon.pistolMagRestPos.x,
                playerWeapon.pistolMagRestPos.y - magDropM / Math.max(0.01, playerWeapon.alignNode.scaling.y),
                playerWeapon.pistolMagRestPos.z
              );
            }
            if (playerWeapon.pistolSlideMeshes) {
              const slideUnitDelta = slideBackM / Math.max(0.01, playerWeapon.alignNode.scaling.x);
              for (const sItem of playerWeapon.pistolSlideMeshes) {
                sItem.mesh.position.set(
                  sItem.restPos.x - slideUnitDelta,
                  sItem.restPos.y,
                  sItem.restPos.z
                );
              }
            }

            if (fpArms) {
              camera.computeWorldMatrix();
              weaponMount.computeWorldMatrix(true);
              const wm = weaponMount.getWorldMatrix();

              // Verified 9mm pistol grip: X:[-0.013..0.013], Y:[-0.055..0.050], Z:[-0.055..0.005]
              // Right hand wraps main grip; Left support hand wraps cleanly across front of right knuckles
              const rightPalmLocal = new Vector3(0.022, -0.010, -0.012);
              let leftPalmLocal = new Vector3(-0.028, -0.016, 0.004);
              let leftCurl = 1.02 + vmTriggerTwitch * 0.12;

              if (rT >= 0) {
                if (rT < 0.20) {
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.028, -0.016, 0.004),
                    new Vector3(-0.024, -0.075, -0.030),
                    rT / 0.20
                  );
                } else if (rT < 0.76) {
                  leftPalmLocal = new Vector3(-0.024, -0.075 - magDropM * 0.9, -0.030);
                  leftCurl = 1.08;
                } else if (rT < 0.95) {
                  const p = Math.sin(((rT - 0.76) / 0.19) * Math.PI);
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.028, -0.016, 0.004),
                    new Vector3(-0.036, 0.055, 0.015 - slideBackM),
                    p
                  );
                  leftCurl = 0.90;
                }
              }

              const rightPalmWorld = Vector3.TransformCoordinates(rightPalmLocal, wm);
              const leftPalmWorld = Vector3.TransformCoordinates(leftPalmLocal, wm);
              const camMat = camera.getWorldMatrix();
              const rPole = Vector3.TransformCoordinates(
                new Vector3(0.36, -0.18 + vmRecoilZ * 0.35, -0.08 - vmRecoilZ * 0.35),
                camMat
              );
              const lPole = Vector3.TransformCoordinates(
                new Vector3(-0.34, -0.22 + vmRecoilZ * 0.35, -0.06 - vmRecoilZ * 0.35),
                camMat
              );

              const wRight = Vector3.TransformNormal(Vector3.Right(), wm).normalize();
              const wUp = Vector3.TransformNormal(Vector3.Up(), wm).normalize();
              const wFwd = Vector3.TransformNormal(Vector3.Forward(), wm).normalize();

              solveTwoBoneArmIK(
                fpArms.rightIK,
                rightPalmWorld,
                0.072,
                rPole,
                wRight.scale(0.02).add(wFwd.scale(0.98)).add(wUp.scale(-0.18)),
                wRight.scale(-0.98).add(wUp.scale(0.18)).add(wFwd.scale(0.02)),
                1.18,
                0.52 + vmTriggerTwitch * 0.30,
                0.58
              );
              solveTwoBoneArmIK(
                fpArms.leftIK,
                leftPalmWorld,
                0.070,
                lPole,
                wRight.scale(0.72).add(wFwd.scale(0.66)).add(wUp.scale(-0.22)),
                wRight.scale(0.64).add(wUp.scale(0.28)).add(wFwd.scale(-0.71)),
                leftCurl,
                leftCurl,
                0.56
              );
            }
          }

          const canTriggerShot =
            selectedWeapon === 'ak47'
              ? wantsFire || hasShotTap
              : (wantsFire && !prevWantsFire) || hasShotTap;
          if (canTriggerShot && reloadTimer < 0 && playerFireCooldown <= 0 && !isSprinting) {
            onShotTapConsumed?.();
            weaponMount.computeWorldMatrix(true);
            const wm = weaponMount.getWorldMatrix();
            const isAk = selectedWeapon === 'ak47';
            const muzzleLocal = isAk ? new Vector3(0, 0.088, 0.56) : new Vector3(0, 0.078, 0.16);
            const ejectLocal = isAk ? new Vector3(0.025, 0.082, 0.14) : new Vector3(0.018, 0.078, 0.04);
            const muzzleWorld = Vector3.TransformCoordinates(muzzleLocal, wm);
            const ejectWorld = Vector3.TransformCoordinates(ejectLocal, wm);
            const wRight = Vector3.TransformNormal(Vector3.Right(), wm).normalize();
            const wUp = Vector3.TransformNormal(Vector3.Up(), wm).normalize();
            const wFwd = Vector3.TransformNormal(Vector3.Forward(), wm).normalize();
            firePlayerBullet(camera, playerState, muzzleWorld, ejectWorld, wRight, wUp, wFwd);
          }
          prevWantsFire = wantsFire;
        }
      }

      // 3. Update Allied & Enemy NPC AI, Bleeding Wounds, Ground Blood Pools & Dual-Hand IK
      for (let i = 0; i < npcSoldiers.length; i++) {
        const npc = npcSoldiers[i];
        npc.flinchTimer = Math.max(0, npc.flinchTimer - clampedDt);
        npc.recoilKick = Math.max(0, npc.recoilKick - clampedDt * 8.5);
        npc.fireCooldown = Math.max(0, npc.fireCooldown - clampedDt);
        npc.alertTimer = Math.max(0, npc.alertTimer - clampedDt);

        // Active bleeding drips from bullet-hole wounds
        for (const w of npc.wounds) {
          if (w.bleedTimer > 0) {
            w.bleedTimer -= clampedDt;
            w.dripAccum += clampedDt;
            const dripInterval = npc.status === 'active' ? 0.34 : 0.24;
            if (w.dripAccum >= dripInterval) {
              w.dripAccum = 0;
              w.mesh.computeWorldMatrix(true);
              const wPos = w.mesh.absolutePosition.clone();
              const drop = bloodDropMaster.createInstance(`bd_${vfxSeq++}`);
              drop.isPickable = false;
              drop.position.copyFrom(wPos);
              pushBurst({
                particles: [
                  {
                    mesh: drop,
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

        // Critically-damped heavy corpse springs vs lively combat flinch springs
        const isCorpse = npc.status === 'dead';
        const impK = isCorpse ? 135 : 92;
        const impDamp = isCorpse ? 23.0 : 13.5;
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
          npc.hitHeadOffP = Math.max(-0.11, Math.min(0.11, npc.hitHeadOffP));
          npc.hitHeadOffR = Math.max(-0.12, Math.min(0.12, npc.hitHeadOffR));
          npc.hitTorsoOffP = Math.max(-0.055, Math.min(0.055, npc.hitTorsoOffP));
          npc.hitTorsoOffR = Math.max(-0.06, Math.min(0.06, npc.hitTorsoOffR));
          npc.hitLimbOffL = Math.max(-0.12, Math.min(0.12, npc.hitLimbOffL));
          npc.hitLimbOffR = Math.max(-0.12, Math.min(0.12, npc.hitLimbOffR));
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
            npc.status === 'active' ? 0.36 : 0.08
          );
          npc.x = slResolved.x;
          npc.z = slResolved.z;
          npc.y = world.getGroundHeight(npc.x, npc.z);
          const slideFric = Math.exp(-11 * clampedDt);
          npc.hitSlideVx *= slideFric;
          npc.hitSlideVz *= slideFric;
        }

        let npcSpeed = 0;
        let headScan = 0;

        if (npc.status === 'dead') {
          npc.aimPitch = 0;
          const prevDp = npc.deathProgress;
          // Realistic heavy body collapse duration (no rushed snapping)
          const wasGroundedKill =
            npc.deathStartHipDropM > 0.45 || Math.abs(npc.deathStartPitch) > 0.55;
          const fallSpeed = wasGroundedKill ? 1.45 : npc.fatalZone === 'head' ? 0.92 : 0.72;
          npc.deathProgress = Math.min(1, npc.deathProgress + clampedDt * fallSpeed);
          if (prevDp < 0.78 && npc.deathProgress >= 0.78) {
            audio.playLanding(3.8);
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
              0.08
            );
            npc.x = resolved.x;
            npc.z = resolved.z;
            npc.y = world.getGroundHeight(npc.x, npc.z);
            const fallDamp = Math.exp(-7.5 * clampedDt);
            npc.fallVelX *= fallDamp;
            npc.fallVelZ *= fallDamp;
            if (npc.deathProgress >= 0.80) {
              npc.fallVelX *= Math.exp(-16 * clampedDt);
              npc.fallVelZ *= Math.exp(-16 * clampedDt);
            }
          }
        } else if (npc.status === 'downed') {
          npc.aimPitch = 0;
          npc.deathProgress = Math.min(1, npc.deathProgress + clampedDt * 1.15);
        } else if (npc.status === 'crawling') {
          npc.aimPitch = 0;
          // Seated backward drag: face toward shooter while scooting backward in push strokes
          const awayX = npc.x - npc.lastThreatX;
          const awayZ = npc.z - npc.lastThreatZ;
          const awayDist = Math.hypot(awayX, awayZ);
          const dirX = awayDist > 0.2 ? awayX / awayDist : -Math.sin(npc.yaw);
          const dirZ = awayDist > 0.2 ? awayZ / awayDist : -Math.cos(npc.yaw);

          npc.crawlPhase += clampedDt * 4.2;
          const pushStroke = 0.35 + Math.max(0, Math.sin(npc.crawlPhase)) * 0.90;
          const crawlSpeed = 0.54 * pushStroke;
          const step = crawlSpeed * clampedDt;
          const resolved = resolveNpcWorldCollision(
            world,
            npc.x,
            npc.z,
            npc.x + dirX * step,
            npc.z + dirZ * step,
            npc.y,
            0.34,
            0.95
          );
          const moved = Math.hypot(resolved.x - npc.x, resolved.z - npc.z);
          npc.x = resolved.x;
          npc.z = resolved.z;
          npc.y = world.getGroundHeight(npc.x, npc.z);
          npc.crawlBloodAccum += moved;
          if (npc.crawlBloodAccum >= 0.34) {
            npc.crawlBloodAccum = 0;
            spawnGroundBloodSmear(npc.x, npc.z, 0.19 + Math.random() * 0.08);
          }
          // Face toward the threat (-dirX, -dirZ) while scooting away backward!
          const targetYaw = Math.atan2(-dirX, -dirZ);
          let diff = targetYaw - npc.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          npc.yaw += diff * (1 - Math.exp(-5 * clampedDt));
        } else {
          // Active combat & patrol AI (Staggered LOS raycasts save ~85% scene.pickWithRay overhead)
          let threatPos: Vector3 | null = null;
          const npcEye = new Vector3(npc.x, npc.y + (npc.crouching ? 1.05 : 1.48), npc.z);
          npc.losCheckTimer -= clampedDt;

          if (npc.losCheckTimer <= 0) {
            npc.losCheckTimer = 0.13 + Math.random() * 0.04;
            npc.cachedThreatNpcIdx = -2;
            let closestThreatDist = 44;

            const hasLineOfSight = (target: Vector3): boolean => {
              const delta = target.subtract(npcEye);
              const d = delta.length();
              if (d < 0.4) return true;
              const hitDist = world.raycast(npcEye, delta.scale(1 / d), d - 0.35);
              return hitDist === null || hitDist >= d - 0.45;
            };

            if (npc.team === 'enemy') {
              if (!playerState.isDead) {
                const pTgt = new Vector3(
                  playerState.x,
                  playerState.y + (playerState.isCrouching ? 0.78 : 1.32),
                  playerState.z
                );
                const d = Vector3.Distance(npcEye, pTgt);
                if (d < closestThreatDist && hasLineOfSight(pTgt)) {
                  closestThreatDist = d;
                  threatPos = pTgt;
                  npc.cachedThreatNpcIdx = -1;
                }
              }
              for (let k = 0; k < npcSoldiers.length; k++) {
                const other = npcSoldiers[k];
                if (other.status !== 'active' || other.team !== 'ally') continue;
                const oTgt = new Vector3(other.x, other.y + (other.crouching ? 0.85 : 1.28), other.z);
                const d = Vector3.Distance(npcEye, oTgt);
                if (d < closestThreatDist && hasLineOfSight(oTgt)) {
                  closestThreatDist = d;
                  threatPos = oTgt;
                  npc.cachedThreatNpcIdx = k;
                }
              }
            } else {
              for (let k = 0; k < npcSoldiers.length; k++) {
                const other = npcSoldiers[k];
                if (other.status !== 'active' || other.team !== 'enemy') continue;
                const oTgt = new Vector3(other.x, other.y + (other.crouching ? 0.85 : 1.28), other.z);
                const d = Vector3.Distance(npcEye, oTgt);
                if (d < closestThreatDist && hasLineOfSight(oTgt)) {
                  closestThreatDist = d;
                  threatPos = oTgt;
                  npc.cachedThreatNpcIdx = k;
                }
              }
            }
          } else if (npc.cachedThreatNpcIdx === -1 && !playerState.isDead) {
            const pTgt = new Vector3(
              playerState.x,
              playerState.y + (playerState.isCrouching ? 0.78 : 1.32),
              playerState.z
            );
            if (Vector3.Distance(npcEye, pTgt) < 46) threatPos = pTgt;
          } else if (npc.cachedThreatNpcIdx >= 0 && npc.cachedThreatNpcIdx < npcSoldiers.length) {
            const other = npcSoldiers[npc.cachedThreatNpcIdx];
            if (other.status === 'active') {
              const oTgt = new Vector3(other.x, other.y + (other.crouching ? 0.85 : 1.28), other.z);
              if (Vector3.Distance(npcEye, oTgt) < 46) threatPos = oTgt;
            } else {
              npc.cachedThreatNpcIdx = -2;
            }
          }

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
            if (npc.coverTimer <= 0) {
              npc.crouching = !npc.crouching;
              npc.coverTimer = npc.crouching ? 1.15 + Math.random() * 0.9 : 1.55 + Math.random() * 1.1;
            }

            if (
              Math.abs(diff) < 0.35 &&
              npc.fireCooldown <= 0 &&
              !npc.weaponDropState &&
              npc.severedParts.leftArm === 'none' &&
              npc.severedParts.rightArm === 'none'
            ) {
              if (npc.burstRemaining <= 0) {
                npc.burstRemaining = npc.weaponId === 'ak47' ? 2 + Math.floor(Math.random() * 3) : 2;
              }
              fireNpcBullet(npc, threatPos, playerState);
              npc.burstRemaining -= 1;
              npc.fireCooldown =
                npc.burstRemaining > 0
                  ? npc.weaponId === 'ak47'
                    ? 0.14
                    : 0.24
                  : 0.95 + Math.random() * 0.9;
            }
          } else if (npc.alertTimer > 0) {
            npc.crouching = true;
            npc.aimPitch *= 1 - Math.exp(-5 * clampedDt);
            const dx = npc.lastThreatX - npc.x;
            const dz = npc.lastThreatZ - npc.z;
            if (Math.hypot(dx, dz) > 0.5) {
              const targetYaw = Math.atan2(dx, dz);
              let diff = targetYaw - npc.yaw;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              npc.yaw += diff * (1 - Math.exp(-5 * clampedDt));
            }
            headScan = Math.sin(elapsedSec * 2.2 + npc.phaseOffset) * 0.42;
          } else {
            npc.aimPitch *= 1 - Math.exp(-6 * clampedDt);
            const distToPlayer = Math.hypot(npc.x - playerState.x, npc.z - playerState.z);

            if (npc.pauseTimer > 0) {
              npc.pauseTimer -= clampedDt;
              headScan = Math.sin(elapsedSec * 0.95 + npc.phaseOffset) * 0.32;
            } else if (distToPlayer < 1.15) {
              headScan = Math.sin(elapsedSec * 1.1 + npc.phaseOffset) * 0.18;
            } else {
              npc.crouching = false;
              const [tx, tz] = npc.waypoints[npc.waypointIdx];
              const dx = tx - npc.x;
              const dz = tz - npc.z;
              const dist = Math.hypot(dx, dz);

              if (dist < 0.38) {
                npc.waypointIdx = (npc.waypointIdx + 1) % npc.waypoints.length;
                npc.pauseTimer = 1.5 + Math.random() * 1.4;
                npc.crouching = Math.random() > 0.42;
              } else {
                npcSpeed = npc.team === 'enemy' ? 1.85 : 1.72;
                const step = Math.min(dist, npcSpeed * clampedDt);
                const rawNextX = npc.x + (dx / dist) * step;
                const rawNextZ = npc.z + (dz / dist) * step;

                const worldResolved = resolveNpcWorldCollision(
                  world,
                  npc.x,
                  npc.z,
                  rawNextX,
                  rawNextZ,
                  npc.y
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
              npc.y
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
                npc.y
              );
              npc.x = pushed.x;
              npc.z = pushed.z;
            }
          }
          npc.y = world.getGroundHeight(npc.x, npc.z);
        }

        if (!npc.settledDead) {
          npc.instance.root.position.set(npc.x, npc.y, npc.z);
          npc.instance.root.rotation.y = npc.yaw;

          const flinchStrength = npc.flinchTimer > 0 ? npc.flinchTimer / 0.34 : 0;
          animateSoldierPose(
            npc.instance,
            clampedDt,
            npcSpeed,
            npc.stridePhase,
            npc.crawlPhase,
            npc.crouching,
            false,
            false,
            0,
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
            }
          );

          // Enforce floor & wall collision across live skeleton bones so bodies never clip through ground or walls
          conformNpcToTerrainAndWalls(npc, world);

          // World-space IK ragdoll arms & relaxed open fingers grounded AFTER body/floor placement
          if (npc.status === 'dead' || npc.status === 'downed') {
            solveDeadRagdollArms(npc, world);
          }

          // Wait until fallen body/head actually hits the ground before spawning gore & expanding blood pool directly beneath the fallen wound/head
          if (npc.instance.downBlend >= 0.78 && (npc.status !== 'dead' || npc.deathProgress >= 0.74)) {
            if (npc.pendingHeadGore) {
              npc.pendingHeadGore = false;
              spawnHeadshotGore(npc);
            } else if (npc.status === 'dead') {
              ensureBloodPool(npc, npc.fatalZone === 'head' ? 0.98 : 0.74);
            } else if (npc.status === 'downed') {
              ensureBloodPool(npc, 0.56);
            }
          }

          // Palm-Anchored Dual-Handed IK Weapon Mount & Physical Gravity Weapon Drop for 3.glb NPCs
          const held = npc.instance.heldWeapon;
          if (held && npc.instance.joints.rightIK && npc.instance.joints.leftIK) {
            npc.instance.root.computeWorldMatrix(true);
            const db = npc.instance.downBlend;
            const armDisabled =
              npc.severedParts.leftArm !== 'none' || npc.severedParts.rightArm !== 'none';

            if (db > 0.05 || armDisabled) {
              if (!npc.weaponDropState) {
                const startPos = held.root.position.clone();
                const rgtX = Math.cos(npc.yaw);
                const rgtZ = -Math.sin(npc.yaw);
                npc.weaponDropState = {
                  x: startPos.x,
                  y: Math.max(world.getGroundHeight(startPos.x, startPos.z) + 0.1, startPos.y),
                  z: startPos.z,
                  vx: rgtX * (0.48 + npc.deadSeed * 0.35) + npc.fallVelX * 0.4,
                  vy: 0.42,
                  vz: rgtZ * (0.48 + npc.deadSeed * 0.35) + npc.fallVelZ * 0.4,
                  yaw: npc.yaw + 0.45,
                  pitch: 0.12,
                  roll: 0.25,
                  settled: false,
                };
              }
              const wd = npc.weaponDropState;
              if (!wd.settled) {
                wd.vy -= 9.8 * clampedDt;
                const nextWx = wd.x + wd.vx * clampedDt;
                const nextWz = wd.z + wd.vz * clampedDt;
                const resolvedW = resolveNpcWorldCollision(world, wd.x, wd.z, nextWx, nextWz, wd.y, 0.14, 0.25);
                wd.x = resolvedW.x;
                wd.z = resolvedW.z;
                wd.y += wd.vy * clampedDt;
                wd.roll += (Math.PI / 2 - wd.roll) * (1 - Math.exp(-8 * clampedDt));
                wd.pitch *= Math.exp(-6 * clampedDt);
                const floorY = world.getGroundHeight(wd.x, wd.z) + 0.045;
                if (wd.y <= floorY) {
                  wd.y = floorY;
                  if (wd.vy < -0.75) {
                    wd.vy = -wd.vy * 0.24;
                    wd.vx *= 0.42;
                    wd.vz *= 0.42;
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
              held.root.position.set(wd.x, wd.y, wd.z);
              held.root.rotationQuaternion = Quaternion.FromEulerAngles(wd.pitch, wd.yaw, wd.roll);
            } else {
              const npcFwd = new Vector3(Math.sin(npc.yaw), 0, Math.cos(npc.yaw));
              const npcRight = new Vector3(Math.cos(npc.yaw), 0, -Math.sin(npc.yaw));
              const crouchH = npc.instance.crouchBlend * 0.38;
              const recoilZ = npc.recoilKick * 0.045;
              const gaitBob = npcSpeed > 0.2 ? Math.abs(Math.sin(npc.stridePhase)) * 0.025 : 0;

              const isAk = held.weaponId === 'ak47';
              const mountPos = new Vector3(npc.x, npc.y + (isAk ? 1.24 : 1.28) - crouchH - gaitBob, npc.z)
                .add(npcRight.scale(isAk ? 0.11 : 0.08))
                .add(npcFwd.scale((isAk ? 0.26 : 0.38) - recoilZ));

              const aimDir = new Vector3(
                Math.sin(npc.yaw - (isAk ? 0.06 : 0.02)),
                -npc.aimPitch - 0.04 + npc.recoilKick * 0.09,
                Math.cos(npc.yaw - (isAk ? 0.06 : 0.02))
              ).normalize();

              held.root.position.copyFrom(mountPos);
              held.root.rotationQuaternion = Quaternion.FromLookDirectionLH(aimDir, Vector3.Up());
              held.root.computeWorldMatrix(true);

              const wMat = held.root.getWorldMatrix();
              const wRight = Vector3.TransformNormal(Vector3.Right(), wMat).normalize();
              const wUp = Vector3.TransformNormal(Vector3.Up(), wMat).normalize();
              const wFwd = Vector3.TransformNormal(Vector3.Forward(), wMat).normalize();

              const rArmAbs = npc.instance.joints.rightIK.arm.absolutePosition;
              const lArmAbs = npc.instance.joints.leftIK.arm.absolutePosition;
              const rPole = rArmAbs.add(npcRight.scale(0.34)).add(new Vector3(0, -0.22, -0.04));
              const lPole = lArmAbs.add(npcRight.scale(-0.32)).add(new Vector3(0, -0.24, -0.02));

              if (isAk) {
                const rPalmWorld = Vector3.TransformCoordinates(new Vector3(0.018, -0.016, -0.048), wMat);
                const lPalmWorld = Vector3.TransformCoordinates(new Vector3(-0.012, 0.028, 0.285), wMat);

                solveTwoBoneArmIK(
                  npc.instance.joints.rightIK,
                  rPalmWorld,
                  0.074,
                  rPole,
                  wFwd.scale(0.95).add(wUp.scale(-0.30)),
                  wRight.scale(-0.96).add(wUp.scale(0.25)),
                  1.18,
                  0.56,
                  0.58
                );
                solveTwoBoneArmIK(
                  npc.instance.joints.leftIK,
                  lPalmWorld,
                  0.072,
                  lPole,
                  wRight.scale(0.95).add(wUp.scale(0.26)).add(wFwd.scale(0.15)),
                  wUp.scale(0.96).add(wRight.scale(-0.28)),
                  0.72,
                  0.68,
                  0.56
                );
              } else {
                const rPalmWorld = Vector3.TransformCoordinates(new Vector3(0.022, -0.010, -0.012), wMat);
                const lPalmWorld = Vector3.TransformCoordinates(new Vector3(-0.028, -0.016, 0.004), wMat);

                solveTwoBoneArmIK(
                  npc.instance.joints.rightIK,
                  rPalmWorld,
                  0.072,
                  rPole,
                  wRight.scale(0.02).add(wFwd.scale(0.98)).add(wUp.scale(-0.18)),
                  wRight.scale(-0.98).add(wUp.scale(0.18)).add(wFwd.scale(0.02)),
                  1.18,
                  0.55,
                  0.58
                );
                solveTwoBoneArmIK(
                  npc.instance.joints.leftIK,
                  lPalmWorld,
                  0.070,
                  lPole,
                  wRight.scale(0.72).add(wFwd.scale(0.66)).add(wUp.scale(-0.22)),
                  wRight.scale(0.64).add(wUp.scale(0.28)).add(wFwd.scale(-0.71)),
                  1.02,
                  1.02,
                  0.56
                );
              }
            }
          }

          // Mark fully settled corpses so subsequent frames skip skeletal animation & terrain bone probing
          if (
            npc.status === 'dead' &&
            npc.deathProgress >= 1 &&
            npc.instance.downBlend > 0.995 &&
            !npc.pendingHeadGore &&
            (!npc.instance.heldWeapon || !npc.weaponDropState || npc.weaponDropState.settled) &&
            Math.abs(npc.fallVelX) + Math.abs(npc.fallVelZ) < 0.01 &&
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

      // 4. Compute Unbypassable Censorship Blurs for BOTH Teams (Live Face Privacy + Soft Full-Body Dead/Graphic Blur)
      const engine = scene.getEngine();
      const renderW = Math.max(1, engine.getRenderWidth());
      const renderH = Math.max(1, engine.getRenderHeight());
      const aspect = renderW / renderH;
      camera.computeWorldMatrix();
      const viewMat = camera.getViewMatrix(true);
      const projMat = camera.getProjectionMatrix(true);
      const projScaleY = Math.abs(projMat.m[5]) * 0.5;

      const projectBlurCapsule = (
        worldA: Vector3,
        worldB: Vector3,
        worldR1: number,
        worldR2: number,
        mode: number
      ): FaceBlurBox | null => {
        const zNear = 0.06;
        let vA = Vector3.TransformCoordinates(worldA, viewMat);
        let vB = Vector3.TransformCoordinates(worldB, viewMat);
        if (vA.z < zNear && vB.z < zNear) return null;
        if (vA.z < zNear) {
          const t = (zNear - vA.z) / Math.max(1e-5, vB.z - vA.z);
          vA = Vector3.Lerp(vA, vB, t);
        } else if (vB.z < zNear) {
          const t = (zNear - vB.z) / Math.max(1e-5, vA.z - vB.z);
          vB = Vector3.Lerp(vB, vA, t);
        }
        const ndcA = Vector3.TransformCoordinates(vA, projMat);
        const ndcB = Vector3.TransformCoordinates(vB, projMat);
        const u1 = ndcA.x * 0.5 + 0.5;
        const v1 = ndcA.y * 0.5 + 0.5;
        const u2 = ndcB.x * 0.5 + 0.5;
        const v2 = ndcB.y * 0.5 + 0.5;
        const r1 = Math.max(0.018, Math.min(0.75, (worldR1 * projScaleY) / Math.max(0.16, vA.z)));
        const r2 = Math.max(0.018, Math.min(0.75, (worldR2 * projScaleY) / Math.max(0.16, vB.z)));
        const rMaxV = Math.max(r1, r2) + 0.16;
        const rMaxU = rMaxV / Math.max(0.5, aspect);

        if (
          Math.max(u1, u2) < -rMaxU ||
          Math.min(u1, u2) > 1 + rMaxU ||
          Math.max(v1, v2) < -rMaxV ||
          Math.min(v1, v2) > 1 + rMaxV
        ) {
          return null;
        }
        return { u: u1, v: v1, u2, v2, radius: r1, radius2: r2, active: mode };
      };

      const isAnyPointVisible = (pts: Vector3[]): boolean => {
        for (const pt of pts) {
          const toPt = pt.subtract(camera.position);
          const dist = toPt.length();
          if (dist > 54) continue;
          if (dist < 0.42) return true;
          const dir = toPt.scale(1 / dist);
          const hitDist = world.raycast(camera.position, dir, Math.max(0.08, dist - 0.34));
          if (hitDist === null || hitDist >= dist - 0.40) {
            return true;
          }
        }
        return false;
      };

      const sortedNpcs = npcSoldiers
        .map((n) => ({
          npc: n,
          distSq:
            (n.x - camera.position.x) * (n.x - camera.position.x) +
            (n.z - camera.position.z) * (n.z - camera.position.z),
        }))
        .sort((a, b) => a.distSq - b.distSq);

      const MAX_BLUR_SLOTS = 24;
      const blurBoxes: FaceBlurBox[] = [];
      interface GoreBlurTarget {
        a: Vector3;
        b: Vector3;
        r: number;
        distSq: number;
        priority: number;
      }
      const extraGoreTargets: GoreBlurTarget[] = [];

      for (const { npc } of sortedNpcs) {
        if (blurBoxes.length >= 18) break;
        const j = npc.instance.joints;
        const hipsPos = j.hips ? j.hips.absolutePosition : new Vector3(npc.x, npc.y + 0.18, npc.z);
        const spinePos = j.spine
          ? j.spine.absolutePosition
          : hipsPos.add(new Vector3(0, npc.status === 'active' ? 0.35 : 0.24, 0));

        const isGraphicBody = npc.status === 'dead' || npc.status === 'downed';
        const isDismembered =
          npc.severedParts.head ||
          npc.severedParts.torsoRuptured ||
          npc.severedParts.leftArm !== 'none' ||
          npc.severedParts.rightArm !== 'none' ||
          npc.severedParts.leftLeg !== 'none' ||
          npc.severedParts.rightLeg !== 'none';

        if (isGraphicBody || (npc.status === 'crawling' && isDismembered)) {
          const spineDir = spinePos.subtract(hipsPos);
          const upApprox = spineDir.lengthSquared() > 1e-4 ? spineDir.normalize() : Vector3.Up();
          const headAnchor =
            !npc.severedParts.head && j.head
              ? j.head.absolutePosition.add(
                  (j.head.absolutePosition.subtract(spinePos).lengthSquared() > 1e-4
                    ? j.head.absolutePosition.subtract(spinePos).normalize()
                    : upApprox
                  ).scale(0.16)
                )
              : spinePos.add(upApprox.scale(0.28));

          const leftFootTip =
            npc.severedParts.leftLeg === 'full'
              ? hipsPos
              : npc.severedParts.leftLeg === 'shin'
                ? (j.leftLeg ?? j.leftUpLeg)?.absolutePosition ?? hipsPos
                : (j.leftFoot ?? j.leftLeg ?? j.leftUpLeg)?.absolutePosition ?? hipsPos;
          const rightFootTip =
            npc.severedParts.rightLeg === 'full'
              ? hipsPos
              : npc.severedParts.rightLeg === 'shin'
                ? (j.rightLeg ?? j.rightUpLeg)?.absolutePosition ?? hipsPos
                : (j.rightFoot ?? j.rightLeg ?? j.rightUpLeg)?.absolutePosition ?? hipsPos;
          const feetMid = Vector3.Lerp(leftFootTip, rightFootTip, 0.5);

          const samplePts = [
            headAnchor.add(new Vector3(0, 0.09, 0)),
            spinePos.add(new Vector3(0, 0.09, 0)),
            hipsPos.add(new Vector3(0, 0.09, 0)),
            leftFootTip.add(new Vector3(0, 0.09, 0)),
            rightFootTip.add(new Vector3(0, 0.09, 0)),
          ];
          if (!isAnyPointVisible(samplePts)) continue;

          // Capsule 1: Head / neck stump through torso & hips
          const upperCap = projectBlurCapsule(headAnchor, hipsPos, 0.27, 0.31, 2);
          if (upperCap && blurBoxes.length < 18) blurBoxes.push(upperCap);

          // Capsule 2: Hips through thighs, knees, shins & boots
          const legSpread = Vector3.Distance(leftFootTip, rightFootTip);
          const legEndR = Math.min(0.48, Math.max(0.26, legSpread * 0.52 + 0.15));
          const lowerCap = projectBlurCapsule(hipsPos, feetMid, 0.30, legEndR, 2);
          if (lowerCap && blurBoxes.length < 18) blurBoxes.push(lowerCap);

          // Capsule 3: Splayed arms & hands
          const leftArmTip =
            npc.severedParts.leftArm === 'full'
              ? spinePos
              : npc.severedParts.leftArm === 'forearm'
                ? (j.leftForeArm ?? j.leftArm)?.absolutePosition ?? spinePos
                : (j.leftHand ?? j.leftForeArm ?? j.leftArm)?.absolutePosition ?? spinePos;
          const rightArmTip =
            npc.severedParts.rightArm === 'full'
              ? spinePos
              : npc.severedParts.rightArm === 'forearm'
                ? (j.rightForeArm ?? j.rightArm)?.absolutePosition ?? spinePos
                : (j.rightHand ?? j.rightForeArm ?? j.rightArm)?.absolutePosition ?? spinePos;
          if (Vector3.Distance(leftArmTip, rightArmTip) > 0.22) {
            const armCap = projectBlurCapsule(leftArmTip, rightArmTip, 0.195, 0.195, 2);
            if (armCap && blurBoxes.length < 18) blurBoxes.push(armCap);
          }

          // Queue corpse blood pool & headshot splatter disc for complete censorship
          if (npc.bloodPool) {
            const bp = npc.bloodPool.mesh.position;
            const br = Math.max(0.44, npc.bloodPool.currentScale * 1.12);
            extraGoreTargets.push({
              a: bp,
              b: bp,
              r: br,
              distSq: Vector3.DistanceSquared(bp, camera.position),
              priority: 1,
            });
          }
          if (npc.headGoreMeshes.length > 0) {
            const splash = npc.headGoreMeshes[npc.headGoreMeshes.length - 1];
            const sp = splash.position;
            extraGoreTargets.push({
              a: sp,
              b: sp,
              r: 0.48,
              distSq: Vector3.DistanceSquared(sp, camera.position),
              priority: 1,
            });
          }
        } else if (!npc.severedParts.head) {
          // Alive/crawling tactical face privacy blur for BOTH allies and enemies
          const headBase = j.head
            ? j.head.absolutePosition
            : new Vector3(npc.x, npc.y + (npc.crouching ? 1.05 : 1.46), npc.z);
          const headDirRaw = j.head ? headBase.subtract(spinePos) : Vector3.Up();
          const headUp = headDirRaw.lengthSquared() > 1e-4 ? headDirRaw.normalize() : Vector3.Up();
          const headBot = headBase.add(headUp.scale(0.02));
          const headTop = headBase.add(headUp.scale(0.20));
          const sideVec = new Vector3(Math.cos(npc.yaw) * 0.11, 0, -Math.sin(npc.yaw) * 0.11);

          const headSamples = [
            headBase.add(headUp.scale(0.11)),
            headTop,
            headBase.add(headUp.scale(0.10)).add(sideVec),
            headBase.add(headUp.scale(0.10)).subtract(sideVec),
          ];
          if (!isAnyPointVisible(headSamples)) continue;

          const headCap = projectBlurCapsule(headBot, headTop, 0.165, 0.165, 1);
          if (headCap && blurBoxes.length < 18) blurBoxes.push(headCap);
        }
      }

      // 4b. Flying blood bursts & wound drips (priority 0)
      for (let i = activeBursts.length - 1; i >= 0; i--) {
        const b = activeBursts[i];
        if (!b.isBloodBurst || b.particles.length === 0) continue;
        const center = new Vector3(0, 0, 0);
        for (const p of b.particles) center.addInPlace(p.mesh.position);
        center.scaleInPlace(1 / b.particles.length);
        let maxSpread = 0;
        for (const p of b.particles) {
          const d = Vector3.Distance(center, p.mesh.position);
          if (d > maxSpread) maxSpread = d;
        }
        const r = Math.min(0.58, Math.max(0.24, maxSpread * 0.85 + 0.18));
        extraGoreTargets.push({
          a: center,
          b: center,
          r,
          distSq: Vector3.DistanceSquared(center, camera.position),
          priority: 0,
        });
      }

      // 4c. Flying gore chunks & flying severed limbs (priority 0, clustered for efficiency)
      const flyingClusters: Array<{ a: Vector3; b: Vector3; r: number }> = [];
      for (const g of activeGoreChunks) {
        if (g.settled) continue;
        const p = g.node.position;
        if (g.blurRadius >= 0.27) {
          // Severed limb in mid-air gets its own motion-streaked capsule
          const lead = p.add(g.vel.scale(0.05));
          extraGoreTargets.push({
            a: p,
            b: lead,
            r: g.blurRadius,
            distSq: Vector3.DistanceSquared(p, camera.position),
            priority: 0,
          });
          continue;
        }
        let merged = false;
        for (const c of flyingClusters) {
          if (Vector3.DistanceSquared(c.a, p) < 0.55 * 0.55 || Vector3.DistanceSquared(c.b, p) < 0.55 * 0.55) {
            c.b = p.clone();
            c.r = Math.min(0.45, Math.max(c.r, g.blurRadius + 0.08));
            merged = true;
            break;
          }
        }
        if (!merged) {
          flyingClusters.push({ a: p.clone(), b: p.clone(), r: g.blurRadius + 0.06 });
        }
      }
      for (const c of flyingClusters) {
        const mid = Vector3.Lerp(c.a, c.b, 0.5);
        extraGoreTargets.push({
          a: c.a,
          b: c.b,
          r: c.r,
          distSq: Vector3.DistanceSquared(mid, camera.position),
          priority: 0,
        });
      }

      // 4d. Settled severed limbs (priority 1)
      for (const limb of severedLimbNodes) {
        const lp = limb.node.position;
        extraGoreTargets.push({
          a: lp,
          b: lp,
          r: limb.radius,
          distSq: Vector3.DistanceSquared(lp, camera.position),
          priority: 1,
        });
      }

      // 4e. Settled gore ground spots & recent blood smears (priority 2)
      for (const spot of goreGroundSpots) {
        extraGoreTargets.push({
          a: spot.pos,
          b: spot.pos,
          r: spot.radius,
          distSq: Vector3.DistanceSquared(spot.pos, camera.position),
          priority: 2,
        });
      }
      const smearStart = Math.max(0, staticGroundBlood.length - 10);
      for (let i = smearStart; i < staticGroundBlood.length; i++) {
        const sp = staticGroundBlood[i].position;
        extraGoreTargets.push({
          a: sp,
          b: sp,
          r: 0.34,
          distSq: Vector3.DistanceSquared(sp, camera.position),
          priority: 2,
        });
      }

      extraGoreTargets.sort((x, y) => x.priority - y.priority || x.distSq - y.distSq);
      for (const t of extraGoreTargets) {
        if (blurBoxes.length >= MAX_BLUR_SLOTS) break;
        if (t.distSq > 48 * 48) continue;
        const mid = Vector3.Lerp(t.a, t.b, 0.5);
        if (!isAnyPointVisible([mid.add(new Vector3(0, 0.12, 0))])) continue;
        const cap = projectBlurCapsule(t.a, t.b, t.r, t.r, 2);
        if (cap) blurBoxes.push(cap);
      }

      return blurBoxes;
    },
    dispose() {
      disposed = true;
      clearVfx();
      muzzleLight.dispose();
      tracerMaster.dispose();
      bloodPuffMaster.dispose();
      dustPuffMaster.dispose();
      bloodDropMaster.dispose();
      flashCoreMaster.dispose();
      flashJetMaster.dispose();
      shellMaster.dispose();
      smokeMaster.dispose();
      tracerMat.dispose();
      bloodMat.dispose();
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
      smokeMat.dispose();
      tacticalMaskMats.dispose();
      microTex.fabricBump.dispose();
      microTex.grimeBump.dispose();
      playerBody?.dispose();
      playerBody = null;
      fpArms?.dispose();
      fpArms = null;
      playerWeapon?.dispose();
      playerWeapon = null;
      weaponMount?.dispose();
      weaponMount = null;
      npcSoldiers.forEach(disposeNpcVisuals);
      npcSoldiers = [];
      soldierContainers.forEach((c) => c.dispose());
      soldierContainers.clear();
      weaponContainers.forEach((c) => c.dispose());
      weaponContainers.clear();
    },
  };
}
