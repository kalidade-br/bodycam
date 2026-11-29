import '@babylonjs/loaders/glTF';
import {
  AbstractMesh,
  AssetContainer,
  Bone,
  Camera,
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  Quaternion,
  Ray,
  Scene,
  SceneLoader,
  Skeleton,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
  Viewport,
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
  fingerTip: TransformNode;
  upperLen: number;
  lowerLen: number;
  fingers: FingerBone[];
  thumbBones: FingerBone[];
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
  skeleton?: Skeleton;
  dispose: () => void;
  heldWeapon?: WeaponAttachment;
}

type NpcCombatStatus = 'active' | 'downed' | 'crawling' | 'dead';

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
  status: NpcCombatStatus;
  deathDir: number;
  flinchTimer: number;
  recoilKick: number;
  fireCooldown: number;
  burstRemaining: number;
  coverTimer: number;
  alertTimer: number;
  lastThreatX: number;
  lastThreatZ: number;
  wounds: BulletWound[];
  bloodPool: BloodPoolDecal | null;
  crawlBloodAccum: number;
  headGoreMeshes: Mesh[];
  injuredSide: 'left' | 'right';
  fatalZone: 'head' | 'torso' | 'leg' | null;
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

/**
 * Exact Babylon LH world-direction bone alignment + twist around bone axis.
 * Uses Vector3.Cross(targetDir, curDir) in local bone space (0.0000m error).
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

  const curVec = child.absolutePosition.subtract(bone.absolutePosition);
  if (curVec.lengthSquared() < 1e-8 || desiredWorldDir.lengthSquared() < 1e-8) return;
  const curDir = curVec.normalize();
  const targetDir = desiredWorldDir.clone().normalize();

  const dot = Math.max(-1, Math.min(1, Vector3.Dot(curDir, targetDir)));
  if (dot < 0.99998) {
    let worldAxis = Vector3.Cross(targetDir, curDir);
    if (worldAxis.lengthSquared() < 1e-6) {
      worldAxis = Vector3.Cross(
        curDir,
        Math.abs(curDir.y) < 0.9 ? Vector3.Up() : Vector3.Right()
      );
    }
    if (worldAxis.lengthSquared() > 1e-7) {
      worldAxis.normalize();
      const angle = Math.acos(dot);
      const invBone = Matrix.Invert(bone.getWorldMatrix());
      const localAxis = Vector3.TransformNormal(worldAxis, invBone);
      if (localAxis.lengthSquared() > 1e-7) {
        localAxis.normalize();
        bone.rotationQuaternion = bone.rotationQuaternion.multiply(
          Quaternion.RotationAxis(localAxis, angle)
        );
        bone.computeWorldMatrix(true);
        child.computeWorldMatrix(true);
      }
    }
  }

  if (desiredWorldUp && refLocalAxis) {
    const curRef = Vector3.TransformNormal(refLocalAxis, bone.getWorldMatrix());
    if (curRef.lengthSquared() > 1e-7) {
      curRef.normalize();
      const curProj = curRef.subtract(targetDir.scale(Vector3.Dot(curRef, targetDir)));
      const desProj = desiredWorldUp.subtract(targetDir.scale(Vector3.Dot(desiredWorldUp, targetDir)));
      if (curProj.lengthSquared() > 1e-5 && desProj.lengthSquared() > 1e-5) {
        curProj.normalize();
        desProj.normalize();
        const rDot = Math.max(-1, Math.min(1, Vector3.Dot(curProj, desProj)));
        const cross = Vector3.Cross(desProj, curProj);
        const sign = Vector3.Dot(cross, targetDir) >= 0 ? 1 : -1;
        const twist = Math.acos(rDot) * sign;
        if (Math.abs(twist) > 0.001) {
          const invBone = Matrix.Invert(bone.getWorldMatrix());
          const localTwist = Vector3.TransformNormal(targetDir, invBone);
          if (localTwist.lengthSquared() > 1e-7) {
            localTwist.normalize();
            bone.rotationQuaternion = bone.rotationQuaternion.multiply(
              Quaternion.RotationAxis(localTwist, twist)
            );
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
  const fDirNorm = desiredFingerDir.clone().normalize();
  const targetWristWorldPos = targetPalmWorldPos.subtract(fDirNorm.scale(palmOffsetMeters));

  ik.arm.rotationQuaternion = ik.armRest.clone();
  ik.foreArm.rotationQuaternion = ik.foreArmRest.clone();
  ik.hand.rotationQuaternion = ik.handRest.clone();
  ik.arm.computeWorldMatrix(true);
  ik.foreArm.computeWorldMatrix(true);
  ik.hand.computeWorldMatrix(true);

  const sPos = ik.arm.absolutePosition.clone();
  const uLen = ik.upperLen;
  const lLen = ik.lowerLen;

  const toTarget = targetWristWorldPos.subtract(sPos);
  const rawDist = toTarget.length();
  if (rawDist < 1e-4) return;
  const d = Math.max(Math.abs(uLen - lLen) + 0.02, Math.min(rawDist, (uLen + lLen) * 0.992));
  const dir = toTarget.scale(1 / rawDist);

  const cosA = Math.max(-1, Math.min(1, (uLen * uLen + d * d - lLen * lLen) / (2 * uLen * d)));
  const bendAngle = Math.acos(cosA);

  const poleVec = poleWorldPos.subtract(sPos);
  const polePerp = poleVec.subtract(dir.scale(Vector3.Dot(poleVec, dir)));
  const bendDir =
    polePerp.lengthSquared() > 1e-5
      ? polePerp.normalize()
      : Vector3.Cross(dir, Vector3.Up()).normalize();

  const elbowPos = sPos
    .add(dir.scale(Math.cos(bendAngle) * uLen))
    .add(bendDir.scale(Math.sin(bendAngle) * uLen));

  const elbowDir = elbowPos.subtract(sPos);
  const elbowDirNorm = elbowDir.lengthSquared() > 1e-6 ? elbowDir.clone().normalize() : dir;
  const palmPerpToArm = desiredPalmDir.subtract(
    elbowDirNorm.scale(Vector3.Dot(desiredPalmDir, elbowDirNorm))
  );
  const armTwistTarget =
    palmPerpToArm.lengthSquared() > 1e-4 ? desiredPalmDir : bendDir;

  // Match upper-arm and forearm twist references toward desiredPalmDir so neither the elbow nor wrist pinches
  orientBoneToWorldDir(ik.arm, ik.foreArm, elbowDir, armTwistTarget, ik.armPalmRefLocal);
  const foreTargetDir = targetWristWorldPos.subtract(ik.foreArm.absolutePosition);
  orientBoneToWorldDir(
    ik.foreArm,
    ik.hand,
    foreTargetDir,
    desiredPalmDir,
    ik.foreArmPalmRefLocal
  );
  orientBoneToWorldDir(ik.hand, ik.fingerTip, fDirNorm, desiredPalmDir, Vector3.Forward());

  for (const fb of ik.fingers) {
    const isIndex = /Index/i.test(fb.node.name);
    const curl = (isIndex ? indexCurl : fingerCurl) * fb.weight;
    fb.node.rotationQuaternion = fb.rest.multiply(Quaternion.RotationAxis(Vector3.Right(), curl));
  }
  for (const tb of ik.thumbBones) {
    tb.node.rotationQuaternion = tb.rest.multiply(
      Quaternion.RotationAxis(Vector3.Right(), thumbCurl * tb.weight)
    );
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

  // Capture exact upper-arm & forearm local axes that point along Hand+Z (palm direction) in anatomical rest pose
  const handFwdWorld = Vector3.TransformNormal(Vector3.Forward(), hand.getWorldMatrix());
  const armPalmRefLocal = Vector3.TransformNormal(
    handFwdWorld,
    Matrix.Invert(arm.getWorldMatrix())
  );
  if (armPalmRefLocal.lengthSquared() > 1e-6) {
    armPalmRefLocal.normalize();
  } else {
    armPalmRefLocal.copyFrom(Vector3.Forward());
  }
  const foreArmPalmRefLocal = Vector3.TransformNormal(
    handFwdWorld,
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

  // Indices: 0 Hips, 1 Spine, 2 Head, 3 HeadTop_End, 4 LeftUpLeg, 5 LeftLeg, 6 LeftFoot, 7 RightUpLeg, 8 RightLeg, 9 RightFoot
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

  bodyMesh.skeleton = skel;
  bodyMesh.numBoneInfluencers = 4;
  bodyMesh.alwaysSelectAsActiveMesh = true;
  bodyMesh.setVerticesData(VertexBuffer.MatricesIndicesKind, idx, false, 4);
  bodyMesh.setVerticesData(VertexBuffer.MatricesWeightsKind, wts, false, 4);

  for (let mIdx = 1; mIdx < meshes.length; mIdx++) {
    const rm = meshes[mIdx];
    const rPos = rm.getVerticesData('position');
    if (!rPos) continue;
    const rn = rPos.length / 3;
    const rIdx = new Float32Array(rn * 4);
    const rWts = new Float32Array(rn * 4);
    for (let i = 0; i < rn; i++) {
      rIdx[i * 4] = 1;
      rWts[i * 4] = 1;
    }
    rm.skeleton = skel;
    rm.numBoneInfluencers = 4;
    rm.alwaysSelectAsActiveMesh = true;
    rm.setVerticesData(VertexBuffer.MatricesIndicesKind, rIdx, false, 4);
    rm.setVerticesData(VertexBuffer.MatricesWeightsKind, rWts, false, 4);
  }

  return { skeleton: skel, nodes };
}

function tuneSoldierMaterials(id: SoldierId, container: AssetContainer): void {
  let eyelashMat: PBRMaterial | null = null;

  container.materials.forEach((mat) => {
    if (!(mat instanceof PBRMaterial)) return;
    const name = mat.name.toLowerCase();

    if (id === 1) {
      mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
      mat.useAlphaFromAlbedoTexture = false;
      mat.forceDepthWrite = true;
      mat.environmentIntensity = 0.85;
      mat.directIntensity = 1.15;
    } else if (id === 3) {
      if (name.includes('eyewear')) {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        mat.needDepthPrePass = true;
        mat.alpha = 0.84;
        mat.roughness = 0.14;
        mat.metallic = 0.18;
        mat.environmentIntensity = 1.1;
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
        mat.roughness = 0.58;
        mat.metallic = 0.0;
        mat.environmentIntensity = 0.82;
        mat.directIntensity = 1.12;
      } else {
        mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
        mat.useAlphaFromAlbedoTexture = false;
        mat.forceDepthWrite = true;
        mat.backFaceCulling = false;
        mat.roughness = name.includes('shoe') ? 0.64 : 0.82;
        mat.metallic = name.includes('shoe') ? 0.05 : 0.03;
        mat.environmentIntensity = 0.82;
        mat.directIntensity = 1.12;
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
  if (lUpLeg) lUpLeg.scaling.setAll(0.001);
  if (rUpLeg) rUpLeg.scaling.setAll(0.001);
  if (neck) neck.scaling.setAll(0.001);
  if (head) head.scaling.setAll(0.001);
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

function createSoldierInstance(
  id: SoldierId,
  container: AssetContainer,
  tag: string,
  isFirstPerson: boolean,
  heldWeaponId: WeaponId | null,
  weaponContainers: Map<WeaponId, AssetContainer>,
  world: TrenchWorld,
  scene: Scene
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
    if (m.isVisible) {
      world.addShadowCaster(m);
      shadowMeshes.push(m);
    }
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
      if (neck) neck.scaling.setAll(0.001);
      if (head) head.scaling.setAll(0.001);
      if (leftArmResolved) leftArmResolved.scaling.setAll(0.001);
      if (rightArmResolved) rightArmResolved.scaling.setAll(0.001);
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
    skeleton: proceduralSkeleton,
    heldWeapon,
    dispose() {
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
  headOffP?: number;
  headOffR?: number;
  torsoOffP?: number;
  torsoOffR?: number;
  limbOffL?: number;
  limbOffR?: number;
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
  const headImpP = impulse?.headOffP ?? 0;
  const headImpR = impulse?.headOffR ?? 0;
  const torsoImpP = impulse?.torsoOffP ?? 0;
  const torsoImpR = impulse?.torsoOffR ?? 0;
  const limbImpL = impulse?.limbOffL ?? 0;
  const limbImpR = impulse?.limbOffR ?? 0;

  // Multi-stage ballistic death-fall curves (knee buckle -> gravity drop -> thud rebound)
  const buckle = Math.min(1, dp / 0.28);
  const buckleSmooth = buckle * buckle * (3 - 2 * buckle);
  const dropNorm = Math.max(0, Math.min(1, (dp - 0.12) / 0.66));
  const gravityDrop = Math.pow(dropNorm, 1.85);
  const thudNorm = dp > 0.78 ? (dp - 0.78) / 0.22 : 0;
  const thudBounce = thudNorm > 0 ? Math.sin(thudNorm * Math.PI) * 0.085 * (1 - thudNorm) : 0;

  // Heavy agonized breathing on downed/crawling soldiers; motionless when dead unless hit
  const heavyPant =
    status === 'downed'
      ? Math.sin(elapsedSec * 6.4 + phaseOffset) * 0.065
      : status === 'crawling'
        ? Math.sin(elapsedSec * 5.2 + phaseOffset) * 0.055
        : 0;

  if (db > 0.005) {
    if (status === 'crawling') {
      // Seated backward-drag pose: reclined back ~45 deg facing the threat while scooting back
      const targetPitch = -0.78;
      const sideBias = injuredSide === 'left' ? -0.13 : 0.13;
      const targetRoll = sideBias + Math.sin(crawlPhase) * 0.07 + torsoImpR * 0.35;
      const qRot = Quaternion.FromEulerAngles(
        (targetPitch + torsoImpP * 0.32) * db,
        0,
        targetRoll * db
      );
      inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y + 0.02 * db,
        inst.basePivotPos.z
      );
    } else if (status === 'dead') {
      // Realistic directional collapse onto mud with gravity acceleration & ground thud rebound
      const fullPitch = fallSign > 0 ? 1.46 : -1.46;
      const stagePitch =
        fallSign * (buckleSmooth * 0.14) + fullPitch * gravityDrop - fallSign * thudBounce;
      const targetRoll =
        deathDir * (0.34 * gravityDrop + 0.10 * buckleSmooth) + torsoImpR * 0.28;
      const qRot = Quaternion.FromEulerAngles(
        stagePitch + torsoImpP * 0.22,
        deathDir * 0.16 * gravityDrop,
        targetRoll
      );
      inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y + 0.14 * gravityDrop + thudBounce * 0.25,
        inst.basePivotPos.z
      );
    } else {
      // Downed collapse onto trench floor (slumped onto side/back breathing heavily)
      const targetPitch = 1.42;
      const targetRoll = deathDir * 0.34 + torsoImpR * 0.25;
      const qRot = Quaternion.FromEulerAngles(
        targetPitch * gravityDrop + torsoImpP * 0.2,
        0,
        targetRoll * db
      );
      inst.pivot.rotationQuaternion = inst.basePivotRot.multiply(qRot);
      inst.pivot.position.set(
        inst.basePivotPos.x,
        inst.basePivotPos.y + 0.14 * gravityDrop,
        inst.basePivotPos.z
      );
    }
  } else {
    inst.pivot.rotationQuaternion = inst.basePivotRot.clone();
    inst.pivot.position.copyFrom(inst.basePivotPos);
  }

  if (!inst.isRigged) {
    const amp = Math.min(1.1, speedMs / 4.2);
    const bobY = !isAirborne && speedMs > 0.25 ? Math.abs(Math.sin(stridePhase)) * 0.045 * amp : 0;
    const crouchScale = 1 - cb * 0.34 - sb * 0.42;
    const dipY = -cb * 0.22 - sb * 0.30;
    inst.pivot.position.y = inst.basePivotPos.y * crouchScale + bobY + dipY;
    inst.pivot.scaling.y = inst.baseScale * crouchScale;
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
  // Positive downward drop in meters (uses hipsDownLocal so both 1.glb and 3.glb drop straight down)
  const crouchDropM = 0.46 * cb * (1 - sb) + 0.56 * sb;
  const deadHipDropM = (0.38 * buckleSmooth * (1 - gravityDrop * 0.35) + 0.28 * gravityDrop) * db;
  const downDropM =
    status === 'crawling' ? 0.78 * db : status === 'dead' ? deadHipDropM : 0.34 * db;
  const totalHipDropM = hipBobDropM + crouchDropM * (1 - db) + downDropM;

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
      ? -fallSign * 0.24 * buckleSmooth * (1 - gravityDrop * 0.65) +
        (fallSign < 0 ? 0.14 : -0.06) * gravityDrop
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
            ? deathDir * 0.38 * gravityDrop
            : 0;
    const deadHeadDrop =
      status === 'dead'
        ? -fallSign * (0.28 * buckleSmooth - 0.16 * gravityDrop)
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
        angle: (status === 'dead' ? deathDir * 0.22 * gravityDrop : 0) + headImpR,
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

  // Seated backward drag leg angles vs downed slump vs multi-stage death buckle/collapse
  const pushCycle = Math.sin(crawlPhase);
  const hurtLeft = injuredSide === 'left';
  const crawlThighL = hurtLeft ? 1.16 + pushCycle * 0.07 : 1.48 + pushCycle * 0.34;
  const crawlThighR = hurtLeft ? 1.48 + pushCycle * 0.34 : 1.16 + pushCycle * 0.07;
  const crawlKneeL = hurtLeft ? 0.24 : Math.max(0.45, 1.38 - pushCycle * 0.52);
  const crawlKneeR = hurtLeft ? Math.max(0.45, 1.38 - pushCycle * 0.52) : 0.24;

  // When dying: knees buckle deep early, then relax to back-lying (bent) or prone (extended)
  const settledDeadThighL = fallSign < 0 ? 0.42 : 0.14;
  const settledDeadThighR = fallSign < 0 ? 0.28 : 0.10;
  const settledDeadKneeL = fallSign < 0 ? 0.72 : 0.24;
  const settledDeadKneeR = fallSign < 0 ? 0.46 : 0.18;
  const deadThighL =
    0.85 * buckleSmooth * (1 - gravityDrop) + settledDeadThighL * gravityDrop + limbImpL;
  const deadThighR =
    0.72 * buckleSmooth * (1 - gravityDrop) + settledDeadThighR * gravityDrop + limbImpR;
  const deadKneeL =
    1.45 * buckleSmooth * (1 - gravityDrop) +
    settledDeadKneeL * gravityDrop +
    Math.abs(limbImpL) * 0.9;
  const deadKneeR =
    1.28 * buckleSmooth * (1 - gravityDrop) +
    settledDeadKneeR * gravityDrop +
    Math.abs(limbImpR) * 0.9;

  const downThighL =
    status === 'crawling'
      ? crawlThighL + limbImpL
      : status === 'dead'
        ? deadThighL
        : 0.28 + limbImpL;
  const downThighR =
    status === 'crawling'
      ? crawlThighR + limbImpR
      : status === 'dead'
        ? deadThighR
        : 0.18 + limbImpR;
  const downKneeL =
    status === 'crawling'
      ? crawlKneeL
      : status === 'dead'
        ? deadKneeL
        : 0.52 + Math.sin(elapsedSec * 3.1 + phaseOffset) * 0.08 + Math.abs(limbImpL) * 0.7;
  const downKneeR =
    status === 'crawling'
      ? crawlKneeR
      : status === 'dead'
        ? deadKneeR
        : 0.42 + Math.sin(elapsedSec * 3.1 + phaseOffset) * 0.06 + Math.abs(limbImpR) * 0.7;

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

  // Collapsed / downed / crawl arm poses for 3.glb soldiers so limbs never freeze floating in mid-air
  if (j.leftArm && j.rightArm && !inst.isFirstPerson) {
    if (status === 'crawling') {
      const pushArmFwd = -0.72 - pushCycle * 0.34;
      const pushForeBend = 0.34 + Math.max(0, pushCycle) * 0.28;
      if (hurtLeft) {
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
      } else {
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
    } else if (status === 'downed') {
      const tremble = Math.sin(elapsedSec * 9.5 + phaseOffset) * 0.04;
      applyJointRotation(
        j.leftArm,
        j.leftArmRest,
        { cal: j.leftArmDown, angle: j.leftRestDrop * 0.82 },
        { cal: j.leftArmFwd, angle: 0.68 + tremble + limbImpL * 0.35 },
        { cal: j.leftArmIn, angle: 0.60 }
      );
      applyJointRotation(j.leftForeArm, j.leftForeArmRest, {
        cal: j.leftForeArmBend,
        angle: 1.48,
      });

      applyJointRotation(
        j.rightArm,
        j.rightArmRest,
        { cal: j.rightArmDown, angle: j.rightRestDrop * 0.62 },
        { cal: j.rightArmFwd, angle: -0.18 + limbImpR * 0.35 },
        { cal: j.rightArmIn, angle: -0.34 }
      );
      applyJointRotation(j.rightForeArm, j.rightForeArmRest, {
        cal: j.rightForeArmBend,
        angle: 0.52,
      });
    } else if (status === 'dead' && db > 0.05) {
      // Arms flail slightly during drop then collapse naturally onto ground plane without sticking out
      const armReach = (1 - gravityDrop) * 0.38;
      const sideSplay = -0.32 - gravityDrop * 0.14;
      const crossChest = deathDir > 0;
      applyJointRotation(
        j.leftArm,
        j.leftArmRest,
        { cal: j.leftArmDown, angle: j.leftRestDrop * (0.72 + 0.20 * gravityDrop) },
        {
          cal: j.leftArmFwd,
          angle: (crossChest ? 0.38 : 0.12) * gravityDrop + armReach + limbImpL * 0.45,
        },
        {
          cal: j.leftArmIn,
          angle: (crossChest ? 0.34 : sideSplay) + torsoImpR * 0.2,
        }
      );
      applyJointRotation(j.leftForeArm, j.leftForeArmRest, {
        cal: j.leftForeArmBend,
        angle: (crossChest ? 1.05 : 0.38) + Math.abs(limbImpL) * 0.5,
      });

      applyJointRotation(
        j.rightArm,
        j.rightArmRest,
        { cal: j.rightArmDown, angle: j.rightRestDrop * (0.72 + 0.20 * gravityDrop) },
        {
          cal: j.rightArmFwd,
          angle: (crossChest ? 0.12 : 0.38) * gravityDrop + armReach + limbImpR * 0.45,
        },
        {
          cal: j.rightArmIn,
          angle: (crossChest ? sideSplay : 0.34) - torsoImpR * 0.2,
        }
      );
      applyJointRotation(j.rightForeArm, j.rightForeArmRest, {
        cal: j.rightForeArmBend,
        angle: (crossChest ? 0.38 : 1.05) + Math.abs(limbImpR) * 0.5,
      });
    }
  }
}

function resolveNpcWorldCollision(
  world: TrenchWorld,
  curX: number,
  curZ: number,
  nextX: number,
  nextZ: number,
  feetY: number,
  radius = NPC_RADIUS,
  bodyHeight = NPC_HEIGHT
): { x: number; z: number } {
  let rx = nextX;
  let rz = nextZ;

  const curGround = world.getGroundHeight(curX, curZ);
  const probeGround = world.getGroundHeight(rx, rz);
  const stepDist = Math.max(0.05, Math.hypot(rx - curX, rz - curZ));
  if ((probeGround - curGround) / stepDist > 1.25 && probeGround - feetY > 0.36) {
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

  // 1. Keep fallen/dying/crawling body horizontal extent clear of trench walls & prop colliders
  if (db > 0.08) {
    const j = inst.joints;
    let dirX = Math.sin(npc.yaw) * npc.fallPitchDir;
    let dirZ = Math.cos(npc.yaw) * npc.fallPitchDir;
    if (j.head && j.hips) {
      inst.root.computeWorldMatrix(true);
      const dx = j.head.absolutePosition.x - j.hips.absolutePosition.x;
      const dz = j.head.absolutePosition.z - j.hips.absolutePosition.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.15) {
        dirX = dx / len;
        dirZ = dz / len;
      }
    }

    const probeOffsets = [0.22, 0.58, 0.96];
    const probeRad = 0.24;
    for (const dist of probeOffsets) {
      const px = npc.x + dirX * dist;
      const pz = npc.z + dirZ * dist;
      for (const box of world.colliders) {
        if (npc.y + 0.06 >= box.maxY || npc.y + 0.72 <= box.minY) continue;
        if (
          px + probeRad > box.minX &&
          px - probeRad < box.maxX &&
          pz + probeRad > box.minZ &&
          pz - probeRad < box.maxZ
        ) {
          const pushL = px + probeRad - box.minX;
          const pushR = box.maxX - (px - probeRad);
          const pushB = pz + probeRad - box.minZ;
          const pushF = box.maxZ - (pz - probeRad);
          const minPush = Math.min(pushL, pushR, pushB, pushF);
          if (minPush === pushL) npc.x -= pushL + 0.004;
          else if (minPush === pushR) npc.x += pushR + 0.004;
          else if (minPush === pushB) npc.z -= pushB + 0.004;
          else npc.z += pushF + 0.004;
        }
      }
      // Keep head/torso from penetrating steep trench embankments
      const gProbe = world.getGroundHeight(px, pz);
      if (gProbe - npc.y > 0.42 && dist > 0.35) {
        npc.x -= dirX * 0.08;
        npc.z -= dirZ * 0.08;
      }
    }
    npc.y = world.getGroundHeight(npc.x, npc.z);
    inst.root.position.set(npc.x, npc.y, npc.z);
  }

  // 2. Live per-bone floor & terrain-slope clamping so head/hips/knees/hands NEVER sink below ground
  inst.root.computeWorldMatrix(true);
  const j = inst.joints;

  if (db > 0.12 && j.hips && (j.head || j.spine)) {
    const endBone = j.head ?? j.spine!;
    const hp = j.hips.absolutePosition;
    const ep = endBone.absolutePosition;
    const span = Math.hypot(ep.x - hp.x, ep.z - hp.z);
    if (span > 0.25) {
      const gHips = world.getGroundHeight(hp.x, hp.z);
      const gHead = world.getGroundHeight(ep.x, ep.z);
      const slopeAngle = Math.max(-0.38, Math.min(0.38, Math.atan2(gHead - gHips, span)));
      if (Math.abs(slopeAngle) > 0.02 && inst.pivot.rotationQuaternion) {
        // Tilt slightly along body's forward slope direction (signed by fallPitchDir)
        const pitchSign = npc.status === 'crawling' ? 1 : -npc.fallPitchDir;
        inst.pivot.rotationQuaternion = inst.pivot.rotationQuaternion.multiply(
          Quaternion.RotationAxis(Vector3.Right(), slopeAngle * pitchSign * db)
        );
        inst.root.computeWorldMatrix(true);
      }
    }
  }

  const samples: Array<{ node?: TransformNode; clearance: number }> = [
    { node: j.hips, clearance: db > 0.2 ? 0.13 : 0.45 },
    { node: j.spine, clearance: db > 0.2 ? 0.14 : 0.65 },
    { node: j.head, clearance: db > 0.2 ? 0.13 : 1.0 },
    { node: j.leftLeg, clearance: db > 0.2 ? 0.09 : 0.35 },
    { node: j.rightLeg, clearance: db > 0.2 ? 0.09 : 0.35 },
    { node: j.leftFoot, clearance: 0.075 },
    { node: j.rightFoot, clearance: 0.075 },
    { node: j.leftHand, clearance: 0.055 },
    { node: j.rightHand, clearance: 0.055 },
  ];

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
      inst.pivot.position.y += Math.min(0.95, maxDeficit);
      inst.root.computeWorldMatrix(true);
    } else if (db > 0.72 && maxDeficit < -0.06) {
      // Gently settle floating corpses down onto mud/duckboard without snapping
      inst.pivot.position.y += Math.max(-0.22, maxDeficit * 0.55);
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

  let vfxSeq = 0;
  const activeTracers: ActiveTracer[] = [];
  const activeBursts: ActiveBurst[] = [];
  const staticGroundBlood: Mesh[] = [];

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
    pushBurst({ particles, age: 0, maxAge: isBlood ? 0.40 : 0.28 });
  };

  const spawnGroundBloodSmear = (x: number, z: number, radius: number) => {
    if (staticGroundBlood.length > 60) {
      const oldest = staticGroundBlood.shift();
      oldest?.dispose();
    }
    const gy = world.getGroundHeight(x, z) + 0.018;
    const disc = MeshBuilder.CreateDisc(
      'bloodTrail',
      { radius, tessellation: 10 },
      scene
    );
    disc.isPickable = false;
    disc.material = bloodPoolMat;
    disc.rotation.x = Math.PI / 2;
    disc.rotation.y = Math.random() * Math.PI * 2;
    disc.position.set(x, gy, z);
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
      const gy = world.getGroundHeight(px, pz) + 0.018;
      const disc = MeshBuilder.CreateDisc('npcBloodPool', { radius: 1.0, tessellation: 14 }, scene);
      disc.isPickable = false;
      disc.material = bloodPoolMat;
      disc.rotation.x = Math.PI / 2;
      disc.rotation.y = Math.random() * Math.PI * 2;
      disc.position.set(px, gy, pz);
      disc.scaling.set(0.08, 0.08, 0.08);
      npc.bloodPool = {
        mesh: disc,
        currentScale: 0.08,
        targetScale: targetRadius,
      };
    } else if (targetRadius > npc.bloodPool.targetScale) {
      npc.bloodPool.targetScale = targetRadius;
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
    const gy = world.getGroundHeight(gx, gz) + 0.025;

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
      chunk.material = goreChunkMat;
      const ang = Math.random() * Math.PI * 2;
      const dist = Math.random() * 0.34;
      const cx = gx + Math.cos(ang) * dist;
      const cz = gz + Math.sin(ang) * dist;
      chunk.position.set(cx, world.getGroundHeight(cx, cz) + 0.02, cz);
      chunk.rotation.set(Math.random() * 0.5, Math.random() * Math.PI, Math.random() * 0.5);
      npc.headGoreMeshes.push(chunk);
    }
    // Visceral head-impact splash disc directly under fallen head
    const splash = MeshBuilder.CreateDisc('headSplash', { radius: 0.42, tessellation: 12 }, scene);
    splash.isPickable = false;
    splash.material = bloodPoolMat;
    splash.rotation.x = Math.PI / 2;
    splash.position.set(gx, gy, gz);
    npc.headGoreMeshes.push(splash);
  };

  const attachWoundHole = (
    npc: NpcSoldier,
    hitZone: 'head' | 'torso' | 'leg',
    impactPoint: Vector3,
    isLeftLeg: boolean
  ) => {
    if (npc.wounds.length >= 6) {
      const old = npc.wounds.shift();
      old?.mesh.dispose();
    }
    const j = npc.instance.joints;
    const targetBone =
      hitZone === 'head'
        ? j.head ?? j.spine ?? npc.instance.pivot
        : hitZone === 'leg'
          ? (isLeftLeg ? j.leftUpLeg : j.rightUpLeg) ?? j.hips ?? npc.instance.pivot
          : j.spine ?? j.hips ?? npc.instance.pivot;

    targetBone.computeWorldMatrix(true);
    const invBoneWM = Matrix.Invert(targetBone.getWorldMatrix());
    const localHit = Vector3.TransformCoordinates(impactPoint, invBoneWM);
    // Keep wound slightly proud of local bone surface so it's clearly visible & oozing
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
    muzzleLight.intensity = 0;
    muzzleLightTimer = 0;
  };

  const disposeNpcVisuals = (npc: NpcSoldier) => {
    npc.wounds.forEach((w) => w.mesh.dispose());
    npc.wounds = [];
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
        true,
        true
      );
      playerWeapon.root.parent = weaponMount;
    }
  };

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
        scene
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
        status: 'active',
        deathDir: idx % 2 === 0 ? 1 : -1,
        flinchTimer: 0,
        recoilKick: 0,
        fireCooldown: 0.4 + idx * 0.25,
        burstRemaining: 0,
        coverTimer: 1.4 + idx * 0.5,
        alertTimer: 0,
        lastThreatX: sx,
        lastThreatZ: sz,
        wounds: [],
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
      tuneSoldierMaterials(profile.id, container);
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
    hitZone: 'head' | 'torso' | 'leg',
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
    const isLeftSide = relX < 0;

    // Horizontal bullet travel vector (from shooter -> impact)
    const bdx = impactPoint.x - attackerX;
    const bdz = impactPoint.z - attackerZ;
    const bLen = Math.max(0.05, Math.hypot(bdx, bdz));
    const bDirX = bdx / bLen;
    const bDirZ = bdz / bLen;
    // Positive bLocalFwd => bullet traveling in soldier's facing dir (shot from behind => falls forward)
    const bLocalFwd = bDirX * npcFwdX + bDirZ * npcFwdZ;
    const bLocalRight = bDirX * npcRightX + bDirZ * npcRightZ;

    attachWoundHole(npc, hitZone, impactPoint, isLeftSide);
    spawnImpactBurst(impactPoint, true, hitZone === 'head' ? 2 : 1);

    if (isPlayerShot && npc.team === 'ally') {
      friendlyFireTimer = 3.2;
    }

    // Apply physical bullet impact impulse on BOTH live AND dead/downed soldiers!
    const deadScale = npc.status === 'dead' ? 1.15 : 0.85;
    if (hitZone === 'head') {
      npc.hitHeadVelP += (bLocalFwd * 9.5 + (Math.random() - 0.5) * 3.0) * deadScale;
      npc.hitHeadVelR += (bLocalRight * 10.5 + (isLeftSide ? -2.2 : 2.2)) * deadScale;
      npc.hitTorsoVelP += bLocalFwd * 3.2 * deadScale;
      npc.hitTorsoVelR += bLocalRight * 3.5 * deadScale;
      npc.hitSlideVx += bDirX * 0.24;
      npc.hitSlideVz += bDirZ * 0.24;
    } else if (hitZone === 'leg') {
      const kick = (4.8 + Math.random() * 2.2) * deadScale * (bLocalFwd >= 0 ? -1 : 1);
      if (isLeftSide) npc.hitLimbVelL += kick;
      else npc.hitLimbVelR += kick;
      npc.hitTorsoVelR += (isLeftSide ? -2.8 : 2.8) * deadScale;
      npc.hitSlideVx += bDirX * 0.22;
      npc.hitSlideVz += bDirZ * 0.22;
    } else {
      npc.hitTorsoVelP += (bLocalFwd * 6.8 + (Math.random() - 0.5) * 2.0) * deadScale;
      npc.hitTorsoVelR += (bLocalRight * 7.4 + (isLeftSide ? -3.0 : 3.0)) * deadScale;
      npc.hitHeadVelP += -bLocalFwd * 3.4 * deadScale;
      npc.hitLimbVelL += (isLeftSide ? 3.8 : 1.5) * deadScale;
      npc.hitLimbVelR += (isLeftSide ? 1.5 : 3.8) * deadScale;
      npc.hitSlideVx += bDirX * 0.36;
      npc.hitSlideVz += bDirZ * 0.36;
    }

    // Wake up corpse springs/settlement whenever a corpse or body takes a bullet
    npc.settledDead = false;

    if (npc.status === 'dead') {
      return;
    }

    npc.deathDir = Math.abs(bLocalRight) > 0.18 ? (bLocalRight > 0 ? 1 : -1) : isLeftSide ? -1 : 1;
    npc.flinchTimer = 0.34;
    npc.alertTimer = 8.0;
    npc.lastThreatX = attackerX;
    npc.lastThreatZ = attackerZ;

    if (hitZone === 'head') {
      npc.hp = 0;
      npc.status = 'dead';
      npc.fatalZone = 'head';
      npc.crouching = false;
      npc.fallPitchDir = bLocalFwd >= -0.15 ? 1 : -1;
      npc.deathProgress = Math.max(npc.deathProgress, 0.08);
      if (npc.instance.joints.head) {
        npc.instance.joints.head.scaling.set(1.08, 0.74, 1.08);
      }
      npc.pendingHeadGore = true;
      audio.playLanding(6.8);
      return;
    }

    npc.hp = Math.max(0, npc.hp - damage);

    if (npc.status === 'active') {
      if (hitZone === 'leg') {
        npc.status = 'crawling';
        npc.fatalZone = 'leg';
        npc.injuredSide = isLeftSide ? 'left' : 'right';
        npc.hp = Math.max(24, Math.min(npc.hp, 45));
        npc.crouching = false;
        audio.playLanding(5.0);
      } else if (npc.hp <= 30) {
        npc.status = 'downed';
        npc.fatalZone = 'torso';
        npc.fallPitchDir = bLocalFwd >= 0 ? 1 : -1;
        npc.hp = Math.max(20, npc.hp);
        npc.crouching = false;
        audio.playLanding(5.4);
      }
    } else {
      // Finishing shot on downed or crawling soldier
      if (npc.hp <= 0) {
        const wasDowned = npc.status === 'downed';
        npc.status = 'dead';
        npc.fallPitchDir = wasDowned ? 1 : bLocalFwd >= 0 ? 1 : -1;
        npc.deathProgress = wasDowned ? Math.max(npc.deathProgress, 0.65) : 0.35;
        if (npc.fatalZone !== 'head') {
          npc.fatalZone = hitZone;
        }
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
    const ray = new Ray(camera.position, shotDir, maxRange);
    const worldHit = scene.pickWithRay(ray, (m) => m.isPickable && m.isVisible);
    let closestDist = worldHit && worldHit.hit ? worldHit.distance : maxRange;
    let hitNpc: NpcSoldier | null = null;
    let hitZone: 'head' | 'torso' | 'leg' = 'torso';
    let damage = isAk ? 38 : 28;

    // Test every soldier using LIVE skeleton bone world positions so hits match exact 3D mesh in all poses
    for (const npc of npcSoldiers) {
      npc.instance.root.computeWorldMatrix(true);
      const j = npc.instance.joints;
      const fallbackUp = npc.status === 'active';

      let headCenter: Vector3;
      let upperChestCenter: Vector3;
      let waistCenter: Vector3;
      const legSpheres: Array<{ center: Vector3; radius: number }> = [];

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

        // Head bone sits at the neck/jaw base -> skull/helmet center is +0.11m along head axis
        headCenter = hPos.add(headUpDir.scale(0.11));
        upperChestCenter = Vector3.Lerp(sPos, hPos, 0.56);
        waistCenter = Vector3.Lerp(pPos, sPos, 0.48);

        if (j.leftUpLeg && j.leftLeg) {
          j.leftUpLeg.computeWorldMatrix(true);
          j.leftLeg.computeWorldMatrix(true);
          const lUp = j.leftUpLeg.absolutePosition;
          const lKn = j.leftLeg.absolutePosition;
          const lDir = lKn.subtract(lUp);
          const lNorm = lDir.lengthSquared() > 1e-4 ? lDir.normalize() : Vector3.Down();
          legSpheres.push({ center: Vector3.Lerp(lUp, lKn, 0.48), radius: 0.14 });
          legSpheres.push({ center: lKn.add(lNorm.scale(0.20)), radius: 0.12 });
        }
        if (j.rightUpLeg && j.rightLeg) {
          j.rightUpLeg.computeWorldMatrix(true);
          j.rightLeg.computeWorldMatrix(true);
          const rUp = j.rightUpLeg.absolutePosition;
          const rKn = j.rightLeg.absolutePosition;
          const rDir = rKn.subtract(rUp);
          const rNorm = rDir.lengthSquared() > 1e-4 ? rDir.normalize() : Vector3.Down();
          legSpheres.push({ center: Vector3.Lerp(rUp, rKn, 0.48), radius: 0.14 });
          legSpheres.push({ center: rKn.add(rNorm.scale(0.20)), radius: 0.12 });
        }
        if (j.leftForeArm && j.leftHand) {
          j.leftForeArm.computeWorldMatrix(true);
          j.leftHand.computeWorldMatrix(true);
          legSpheres.push({
            center: Vector3.Lerp(j.leftForeArm.absolutePosition, j.leftHand.absolutePosition, 0.5),
            radius: 0.11,
          });
        }
        if (j.rightForeArm && j.rightHand) {
          j.rightForeArm.computeWorldMatrix(true);
          j.rightHand.computeWorldMatrix(true);
          legSpheres.push({
            center: Vector3.Lerp(j.rightForeArm.absolutePosition, j.rightHand.absolutePosition, 0.5),
            radius: 0.11,
          });
        }
      } else {
        headCenter = fallbackUp
          ? new Vector3(npc.x, npc.y + 1.58 - (npc.crouching ? 0.45 : 0), npc.z)
          : new Vector3(npc.x, npc.y + 0.30, npc.z);
        upperChestCenter = new Vector3(npc.x, npc.y + (fallbackUp ? 1.18 : 0.26), npc.z);
        waistCenter = new Vector3(npc.x, npc.y + (fallbackUp ? 0.85 : 0.20), npc.z);
        legSpheres.push({
          center: new Vector3(npc.x, npc.y + (fallbackUp ? 0.42 : 0.16), npc.z),
          radius: 0.20,
        });
      }

      let bestNpcT: number | null = null;
      let bestZone: 'head' | 'torso' | 'leg' = 'torso';
      let bestDmg = isAk ? 38 : 28;

      const hT = rayIntersectSegmentSphere(camera.position, shotDir, headCenter, 0.18, closestDist);
      const cT = rayIntersectSegmentSphere(camera.position, shotDir, upperChestCenter, 0.23, closestDist);
      const wT = rayIntersectSegmentSphere(camera.position, shotDir, waistCenter, 0.22, closestDist);

      if (hT !== null) {
        bestNpcT = hT;
        bestZone = 'head';
        bestDmg = 120;
      }
      if (cT !== null && (bestNpcT === null || (cT < bestNpcT - 0.06 && bestZone !== 'head') || cT < bestNpcT - 0.10)) {
        bestNpcT = cT;
        bestZone = 'torso';
        bestDmg = isAk ? 40 : 30;
      }
      if (wT !== null && (bestNpcT === null || (wT < bestNpcT - 0.06 && bestZone !== 'head') || wT < bestNpcT - 0.10)) {
        bestNpcT = wT;
        bestZone = 'torso';
        bestDmg = isAk ? 34 : 26;
      }
      for (const ls of legSpheres) {
        const lT = rayIntersectSegmentSphere(camera.position, shotDir, ls.center, ls.radius, closestDist);
        if (lT !== null && (bestNpcT === null || lT < bestNpcT)) {
          bestNpcT = lT;
          bestZone = 'leg';
          bestDmg = isAk ? 24 : 18;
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
    } else if (worldHit && worldHit.hit) {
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
    const ray = new Ray(muzzlePos, shotDir, maxRange);
    const worldHit = scene.pickWithRay(ray, (m) => m.isPickable && m.isVisible);
    let closestDist = worldHit && worldHit.hit ? worldHit.distance : maxRange;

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
    } else if (worldHit && worldHit.hit) {
      spawnImpactBurst(impactPoint, false);
    }
  };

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
      return npcSoldiers
        .filter((n) => n.status === 'active')
        .map((n) => ({
          x: n.x,
          y: n.y,
          z: n.z,
          radius: NPC_RADIUS,
          height: n.crouching ? 1.15 : NPC_HEIGHT,
        }));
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
          (playerBody.isRigged ? -0.25 : -0.33) -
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
              const rightPalmLocal = new Vector3(0.018, -0.018, -0.052);
              let leftPalmLocal = new Vector3(-0.009, 0.027, 0.285);
              let leftFingerCurl = 0.72 + vmTriggerTwitch * 0.12;

              if (rT >= 0) {
                if (rT < 0.22) {
                  const p = rT / 0.22;
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.009, 0.027, 0.285),
                    new Vector3(-0.022, -0.055, 0.135),
                    p
                  );
                } else if (rT < 0.75) {
                  leftPalmLocal = new Vector3(-0.022, -0.055 - magDropM * 0.85, 0.135);
                  leftFingerCurl = 1.02;
                } else if (rT < 0.95) {
                  const p = Math.sin(((rT - 0.75) / 0.20) * Math.PI);
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.009, 0.027, 0.285),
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
                new Vector3(0.36, -0.38 + vmRecoilZ * 0.35, -0.02 - vmRecoilZ * 0.4),
                camMat
              );
              const lPole = Vector3.TransformCoordinates(
                new Vector3(-0.36, -0.40 + vmRecoilZ * 0.3, 0.04 - vmRecoilZ * 0.3),
                camMat
              );

              const wRight = Vector3.TransformNormal(Vector3.Right(), wm).normalize();
              const wUp = Vector3.TransformNormal(Vector3.Up(), wm).normalize();
              const wFwd = Vector3.TransformNormal(Vector3.Forward(), wm).normalize();

              solveTwoBoneArmIK(
                fpArms.rightIK,
                rightPalmWorld,
                0.095,
                rPole,
                wFwd.scale(0.88).add(wUp.scale(-0.46)),
                wRight.scale(-0.96).add(wUp.scale(0.25)),
                1.18,
                0.56 + vmTriggerTwitch * 0.26,
                0.58
              );
              solveTwoBoneArmIK(
                fpArms.leftIK,
                leftPalmWorld,
                0.092,
                lPole,
                wRight.scale(0.95).add(wUp.scale(0.26)).add(wFwd.scale(0.15)),
                wUp.scale(0.92).add(wRight.scale(0.38)),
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
              // Right hand wraps main grip; Left support hand wraps in front of right knuckles (Z > 0.006)
              const rightPalmLocal = new Vector3(0.024, -0.008, -0.022);
              let leftPalmLocal = new Vector3(-0.028, -0.020, -0.002);
              let leftCurl = 0.92 + vmTriggerTwitch * 0.12;

              if (rT >= 0) {
                if (rT < 0.20) {
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.028, -0.020, -0.002),
                    new Vector3(-0.024, -0.075, -0.030),
                    rT / 0.20
                  );
                } else if (rT < 0.76) {
                  leftPalmLocal = new Vector3(-0.024, -0.075 - magDropM * 0.9, -0.030);
                  leftCurl = 1.08;
                } else if (rT < 0.95) {
                  const p = Math.sin(((rT - 0.76) / 0.19) * Math.PI);
                  leftPalmLocal = Vector3.Lerp(
                    new Vector3(-0.028, -0.020, -0.002),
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
                new Vector3(0.32, -0.34 + vmRecoilZ * 0.35, 0.04 - vmRecoilZ * 0.35),
                camMat
              );
              const lPole = Vector3.TransformCoordinates(
                new Vector3(-0.32, -0.36 + vmRecoilZ * 0.35, 0.04 - vmRecoilZ * 0.35),
                camMat
              );

              const wRight = Vector3.TransformNormal(Vector3.Right(), wm).normalize();
              const wUp = Vector3.TransformNormal(Vector3.Up(), wm).normalize();
              const wFwd = Vector3.TransformNormal(Vector3.Forward(), wm).normalize();

              solveTwoBoneArmIK(
                fpArms.rightIK,
                rightPalmWorld,
                0.095,
                rPole,
                wFwd.scale(0.95).add(wUp.scale(-0.28)),
                wRight.scale(-0.96).add(wUp.scale(0.25)),
                1.18,
                0.52 + vmTriggerTwitch * 0.30,
                0.58
              );
              solveTwoBoneArmIK(
                fpArms.leftIK,
                leftPalmWorld,
                0.092,
                lPole,
                wRight.scale(0.80).add(wFwd.scale(0.56)).add(wUp.scale(-0.18)),
                wRight.scale(0.88).add(wUp.scale(0.45)),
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

      // 3. Update Allied & Enemy NPC AI, Bleeding Wounds, Ground Blood Pools, Dual-Hand IK & Face Blurs
      const engine = scene.getEngine();
      const renderW = Math.max(1, engine.getRenderWidth());
      const renderH = Math.max(1, engine.getRenderHeight());
      const viewport = new Viewport(0, 0, renderW, renderH);
      const transformMat = scene.getTransformMatrix();
      const camForward = camera.getDirection(Vector3.Forward());
      const tanHalfFov = Math.tan((camera.fov || 1.88) * 0.5);

      const candidateBlurs: Array<{ dist: number; box: FaceBlurBox }> = [];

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

        // Damped bullet-impact impulse springs (work on both dead corpses and living soldiers)
        const impK = 92;
        const impDamp = 13.5;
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

        if (Math.abs(npc.hitSlideVx) > 0.004 || Math.abs(npc.hitSlideVz) > 0.004) {
          const slResolved = resolveNpcWorldCollision(
            world,
            npc.x,
            npc.z,
            npc.x + npc.hitSlideVx * clampedDt,
            npc.z + npc.hitSlideVz * clampedDt,
            npc.y,
            0.28,
            npc.status === 'active' ? NPC_HEIGHT : 0.65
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
          const fallSpeed = npc.fatalZone === 'head' ? 1.52 : 1.24;
          npc.deathProgress = Math.min(1, npc.deathProgress + clampedDt * fallSpeed);
          if (prevDp < 0.78 && npc.deathProgress >= 0.78) {
            audio.playLanding(3.8);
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
              const ray = new Ray(npcEye, delta.scale(1 / d), d - 0.35);
              const hit = scene.pickWithRay(ray, (m) => m.isPickable && m.isVisible);
              return !(hit && hit.hit && hit.distance < d - 0.45);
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

            if (Math.abs(diff) < 0.35 && npc.fireCooldown <= 0) {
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

          // Wait until fallen body/head actually hits the ground before spawning gore & expanding blood pool directly beneath the fallen wound/head
          if (npc.instance.downBlend >= 0.78 && (npc.status !== 'dead' || npc.deathProgress >= 0.74)) {
            if (npc.pendingHeadGore) {
              npc.pendingHeadGore = false;
              spawnHeadshotGore(npc);
            } else if (npc.status === 'dead') {
              ensureBloodPool(npc, npc.fatalZone === 'head' ? 0.92 : 0.72);
            } else if (npc.status === 'downed') {
              ensureBloodPool(npc, 0.56);
            }
          }

          // Palm-Anchored Dual-Handed IK Weapon Mount for 3.glb NPCs
          const held = npc.instance.heldWeapon;
          if (held && npc.instance.joints.rightIK && npc.instance.joints.leftIK) {
            npc.instance.root.computeWorldMatrix(true);
            const db = npc.instance.downBlend;

            if (db > 0.05) {
              // Drop weapon cleanly onto ground beside fallen soldier
              const fwdX = Math.sin(npc.yaw);
              const fwdZ = Math.cos(npc.yaw);
              const rgtX = Math.cos(npc.yaw);
              const rgtZ = -Math.sin(npc.yaw);
              const wx = npc.x + rgtX * 0.38 + fwdX * 0.25;
              const wz = npc.z + rgtZ * 0.38 + fwdZ * 0.25;
              const wy = world.getGroundHeight(wx, wz) + 0.05;
              held.root.position.set(wx, wy, wz);
              held.root.rotationQuaternion = Quaternion.FromEulerAngles(0, npc.yaw + 0.5, Math.PI / 2);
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
              const rPole = rArmAbs.add(npcRight.scale(0.34)).add(new Vector3(0, -0.34, 0));
              const lPole = lArmAbs.add(npcRight.scale(-0.34)).add(new Vector3(0, -0.34, 0));

              if (isAk) {
                const rPalmWorld = Vector3.TransformCoordinates(new Vector3(0.018, -0.018, -0.052), wMat);
                const lPalmWorld = Vector3.TransformCoordinates(new Vector3(-0.009, 0.027, 0.285), wMat);

                solveTwoBoneArmIK(
                  npc.instance.joints.rightIK,
                  rPalmWorld,
                  0.095,
                  rPole,
                  wFwd.scale(0.88).add(wUp.scale(-0.46)),
                  wRight.scale(-0.96).add(wUp.scale(0.25)),
                  1.18,
                  0.56,
                  0.58
                );
                solveTwoBoneArmIK(
                  npc.instance.joints.leftIK,
                  lPalmWorld,
                  0.092,
                  lPole,
                  wRight.scale(0.95).add(wUp.scale(0.26)).add(wFwd.scale(0.15)),
                  wUp.scale(0.92).add(wRight.scale(0.38)),
                  0.72,
                  0.68,
                  0.56
                );
              } else {
                const rPalmWorld = Vector3.TransformCoordinates(new Vector3(0.024, -0.008, -0.022), wMat);
                const lPalmWorld = Vector3.TransformCoordinates(new Vector3(-0.028, -0.020, -0.002), wMat);

                solveTwoBoneArmIK(
                  npc.instance.joints.rightIK,
                  rPalmWorld,
                  0.095,
                  rPole,
                  wFwd.scale(0.95).add(wUp.scale(-0.28)),
                  wRight.scale(-0.96).add(wUp.scale(0.25)),
                  1.18,
                  0.55,
                  0.58
                );
                solveTwoBoneArmIK(
                  npc.instance.joints.leftIK,
                  lPalmWorld,
                  0.092,
                  lPole,
                  wRight.scale(0.80).add(wFwd.scale(0.56)).add(wUp.scale(-0.18)),
                  wRight.scale(0.88).add(wUp.scale(0.45)),
                  0.92,
                  0.92,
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
            Math.abs(npc.hitHeadVelP) + Math.abs(npc.hitHeadOffP) +
              Math.abs(npc.hitTorsoVelP) + Math.abs(npc.hitTorsoOffP) +
              Math.abs(npc.hitLimbVelL) + Math.abs(npc.hitLimbVelR) +
              Math.abs(npc.hitSlideVx) + Math.abs(npc.hitSlideVz) <
              0.002
          ) {
            npc.settledDead = true;
          }
        }

        // Face Privacy Blur ONLY for upright/active NPCs
        if (npc.status === 'active') {
          const fwdX = Math.sin(npc.yaw);
          const fwdZ = Math.cos(npc.yaw);
          let headWorldPos: Vector3;
          if (npc.instance.joints.head) {
            npc.instance.joints.head.computeWorldMatrix(true);
            headWorldPos = npc.instance.joints.head.absolutePosition.add(
              new Vector3(fwdX * 0.05, 0.09, fwdZ * 0.05)
            );
          } else {
            const headH = npc.crouching ? 1.18 : 1.59;
            headWorldPos = new Vector3(npc.x + fwdX * 0.05, npc.y + headH, npc.z + fwdZ * 0.05);
          }

          const toHead = headWorldPos.subtract(camera.position);
          const camDist = toHead.length();
          const inFront = camDist > 0.32 && Vector3.Dot(toHead, camForward) > 0.12;

          if (inFront && camDist < 55) {
            const dir = toHead.scale(1 / camDist);
            const ray = new Ray(camera.position, dir, Math.max(0.1, camDist - 0.32));
            const hit = scene.pickWithRay(ray, (m) => m.isPickable && m.isVisible);
            const occluded = Boolean(hit && hit.hit && hit.distance < camDist - 0.38);

            if (!occluded) {
              const proj = Vector3.Project(headWorldPos, Matrix.Identity(), transformMat, viewport);
              const u = proj.x / renderW;
              const v = 1.0 - proj.y / renderH;
              if (proj.z >= 0 && proj.z <= 1 && u >= -0.05 && u <= 1.05 && v >= -0.05 && v <= 1.05) {
                const halfSpan = Math.max(0.25, camDist * tanHalfFov);
                const projectedRadius = (0.5 * 0.21) / halfSpan;
                const radius = Math.max(0.015, Math.min(0.115, projectedRadius));
                candidateBlurs.push({
                  dist: camDist,
                  box: { u, v, radius, active: 1.0 },
                });
              }
            }
          }
        }
      }

      candidateBlurs.sort((a, b) => a.dist - b.dist);
      return candidateBlurs.slice(0, 5).map((item) => item.box);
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
      dustMat.dispose();
      muzzleFlashMat.dispose();
      brassMat.dispose();
      smokeMat.dispose();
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
