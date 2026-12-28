import HavokPhysics from '@babylonjs/havok';
import {
  HavokPlugin,
  Matrix,
  Physics6DoFConstraint,
  PhysicsActivationControl,
  PhysicsBody,
  PhysicsConstraintAxis,
  PhysicsConstraintMotorType,
  PhysicsMotionType,
  PhysicsShapeBox,
  PhysicsShapeCapsule,
  PhysicsShapeContainer,
  PhysicsShapeHeightField,
  PhysicsShapeSphere,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import type { TrenchWorld } from './trenchWorld';

export type RagdollMode = 'agony_downed' | 'agony_crawling' | 'dead';

export type RagdollBodyPart =
  | 'pelvis'
  | 'abdomen'
  | 'chest'
  | 'neck'
  | 'head'
  | 'upperArmL'
  | 'forearmL'
  | 'handL'
  | 'upperArmR'
  | 'forearmR'
  | 'handR'
  | 'thighL'
  | 'shinL'
  | 'footL'
  | 'thighR'
  | 'shinR'
  | 'footR';

export interface RagdollSeveredState {
  head: boolean;
  torsoRuptured: boolean;
  leftArm: 'none' | 'forearm' | 'full';
  rightArm: 'none' | 'forearm' | 'full';
  leftLeg: 'none' | 'shin' | 'full';
  rightLeg: 'none' | 'shin' | 'full';
}

export interface RagdollSkeletonNodes {
  root: TransformNode;
  pivot: TransformNode;
  hips?: TransformNode;
  spineLower?: TransformNode;
  spine?: TransformNode;
  spineUpper?: TransformNode;
  neck?: TransformNode;
  head?: TransformNode;
  leftArm?: TransformNode;
  leftForeArm?: TransformNode;
  leftHand?: TransformNode;
  rightArm?: TransformNode;
  rightForeArm?: TransformNode;
  rightHand?: TransformNode;
  leftUpLeg?: TransformNode;
  leftLeg?: TransformNode;
  leftFoot?: TransformNode;
  leftToe?: TransformNode;
  rightUpLeg?: TransformNode;
  rightLeg?: TransformNode;
  rightFoot?: TransformNode;
  rightToe?: TransformNode;
}

export interface PreDeathBodyState {
  /** World-space position of pelvis / torso joints sampled across recent frames */
  partWorldPos: Partial<Record<RagdollBodyPart, Vector3>>;
  partWorldRot: Partial<Record<RagdollBodyPart, Quaternion>>;
  partLinVel: Partial<Record<RagdollBodyPart, Vector3>>;
  partAngVel: Partial<Record<RagdollBodyPart, Vector3>>;
  locomotionVel: Vector3;
}

export interface RagdollSpawnOptions {
  nodes: RagdollSkeletonNodes;
  calibration: HumanoidRigCalibration;
  preDeath?: PreDeathBodyState;
  mode: RagdollMode;
  agonyType?: 'chest' | 'abdomen' | 'limb';
  severedParts: RagdollSeveredState;
  hitPart?: RagdollBodyPart;
  hitWorldPoint?: Vector3;
  hitImpulse?: Vector3;
  locomotionVel?: Vector3;
  phaseOffset?: number;
}

interface CalibratedPartDef {
  part: RagdollBodyPart;
  parentPart: RagdollBodyPart | null;
  nodeKey: keyof RagdollSkeletonNodes;
  mass: number;
  shapeKind: 'capsule' | 'box' | 'sphere';
  length: number;
  radius: number;
  boxExtents?: Vector3;
  /** Offset from the calibrated bone pivot to the rigid body center in the rigid body's local frame */
  localMidOffset: Vector3;
  /** Rigid body rest rotation relative to character rest basis (identity for pelvis/torso, custom for angled limbs) */
  restBodyRotInChar: Quaternion;
  /** Constant rotation offset: boneProperWorldRot = bodyWorldRot * boneOffsetFromBody */
  boneOffsetFromBody: Quaternion;
  /** Inverse of boneOffsetFromBody: bodyWorldRot = boneProperWorldRot * invBoneOffset */
  invBoneOffset: Quaternion;
  /** Collision membership layer */
  layerMask: number;
  /** Collision mask against other layers */
  collideMask: number;
  /** Whether the mesh hierarchy for this model uses a negative-determinant root mirror */
  boneMirrored: boolean;
}

interface JointDef {
  name: string;
  parent: RagdollBodyPart;
  child: RagdollBodyPart;
  pivotParentLocal: Vector3;
  pivotChildLocal: Vector3;
  axisParentLocal: Vector3;
  perpParentLocal: Vector3;
  axisChildLocal: Vector3;
  perpChildLocal: Vector3;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  stiffness: number;
  damping: number;
}

export interface HumanoidRigCalibration {
  parts: Record<RagdollBodyPart, CalibratedPartDef>;
  joints: JointDef[];
  hipsRestWorldY: number;
}

export interface RagdollInstanceHandle {
  id: number;
  isSleeping: boolean;
  setMode: (mode: RagdollMode, agonyType?: 'chest' | 'abdomen' | 'limb') => void;
  setAgonyDrive: (hpFrac: number, crawlDirX: number, crawlDirZ: number, crawlPhase: number, elapsedSec: number) => void;
  applySeveredParts: (severed: RagdollSeveredState) => void;
  applyImpulse: (part: RagdollBodyPart | null, worldPoint: Vector3, impulse: Vector3) => void;
  wake: () => void;
  getPelvisWorldPos: (out?: Vector3) => Vector3;
  getHeadWorldPos: (out?: Vector3) => Vector3;
  getPartBody: (part: RagdollBodyPart) => PhysicsBody | null;
  getMaxSpeed: () => number;
  getJointAngles: () => Record<string, { x: number; y: number; z: number }>;
  writePoseToRig: (basePivotPos: Vector3, basePivotRot: Quaternion) => void;
  dispose: () => void;
}

export interface RagdollPhysicsManager {
  readonly ready: boolean;
  stepPhysics: (dtSec: number) => void;
  syncDynamicTrees: () => void;
  createRagdoll: (opts: RagdollSpawnOptions) => RagdollInstanceHandle;
  capturePreDeathSnapshot: (
    nodes: RagdollSkeletonNodes,
    cal: HumanoidRigCalibration,
    prevSnapshot: PreDeathSnapshotBuffer,
    dtSec: number,
    locomotionVel: Vector3
  ) => PreDeathBodyState;
  getActiveCount: () => number;
  getSleepingCount: () => number;
  disposeAllRagdolls: () => void;
  dispose: () => void;
}

export interface PreDeathSnapshotBuffer {
  hasPrev: boolean;
  positions: Partial<Record<RagdollBodyPart, Vector3>>;
  rotations: Partial<Record<RagdollBodyPart, Quaternion>>;
  outLinVel: Partial<Record<RagdollBodyPart, Vector3>>;
  outAngVel: Partial<Record<RagdollBodyPart, Vector3>>;
  outPositions: Partial<Record<RagdollBodyPart, Vector3>>;
  outRotations: Partial<Record<RagdollBodyPart, Quaternion>>;
  outLocomotionVel: Vector3;
}

export function createPreDeathSnapshotBuffer(): PreDeathSnapshotBuffer {
  return {
    hasPrev: false,
    positions: {},
    rotations: {},
    outLinVel: {},
    outAngVel: {},
    outPositions: {},
    outRotations: {},
    outLocomotionVel: new Vector3(),
  };
}

// Physics collision bitmasks:
// Exclude adjacent 2-hop spine/neck/chin and same-limb self-intersections to eliminate solver chatter,
// while preserving arm<->torso, arm<->head, leg<->leg, torso<->legs, and full world/ragdoll collisions.
const LAYER_WORLD = 1 << 0;
const LAYER_TORSO_LOWER = 1 << 1; // pelvis, abdomen
const LAYER_TORSO_UPPER = 1 << 2; // chest, neck
const LAYER_HEAD = 1 << 3;
const LAYER_ARM_L = 1 << 4;
const LAYER_ARM_R = 1 << 5;
const LAYER_LEG_L = 1 << 6;
const LAYER_LEG_R = 1 << 7;
const COLLIDE_COMMON =
  LAYER_WORLD |
  LAYER_TORSO_LOWER |
  LAYER_TORSO_UPPER |
  LAYER_HEAD |
  LAYER_ARM_L |
  LAYER_ARM_R |
  LAYER_LEG_L |
  LAYER_LEG_R;

const PART_LIST: readonly RagdollBodyPart[] = [
  'pelvis',
  'abdomen',
  'chest',
  'neck',
  'head',
  'upperArmL',
  'forearmL',
  'handL',
  'upperArmR',
  'forearmR',
  'handR',
  'thighL',
  'shinL',
  'footL',
  'thighR',
  'shinR',
  'footR',
];

// Reusable math temporaries
const _tmpMatA = new Matrix();
const _tmpMatC = new Matrix();
const _tmpMatD = new Matrix();
const _tmpArrA = new Float32Array(16);
const _tmpArrB = new Float32Array(16);
const _tmpArrC = new Float32Array(16);
const _tmpQuatA = new Quaternion();
const _tmpQuatB = new Quaternion();
const _tmpVecA = new Vector3();
const _tmpVecB = new Vector3();
const _tmpVecC = new Vector3();

/**
 * Normalizes a Babylon world matrix's 3x3 rotation rows to pure orthonormal basis.
 * Handles glTF `__root__` negative scale reflection (det < 0) without losing exact proper rotation.
 */
export function extractProperWorldRotAndMirror(
  worldMat: Matrix,
  outQuat: Quaternion
): boolean {
  const m = worldMat.m;
  const r0x = m[0], r0y = m[1], r0z = m[2];
  const r1x = m[4], r1y = m[5], r1z = m[6];
  const r2x = m[8], r2y = m[9], r2z = m[10];
  const l0 = Math.hypot(r0x, r0y, r0z) || 1;
  const l1 = Math.hypot(r1x, r1y, r1z) || 1;
  const l2 = Math.hypot(r2x, r2y, r2z) || 1;

  const am = _tmpArrA;
  am[0] = r0x / l0; am[1] = r0y / l0; am[2] = r0z / l0; am[3] = 0;
  am[4] = r1x / l1; am[5] = r1y / l1; am[6] = r1z / l1; am[7] = 0;
  am[8] = r2x / l2; am[9] = r2y / l2; am[10] = r2z / l2; am[11] = 0;
  am[12] = 0; am[13] = 0; am[14] = 0; am[15] = 1;

  const det =
    am[0] * (am[5] * am[10] - am[6] * am[9]) -
    am[1] * (am[4] * am[10] - am[6] * am[8]) +
    am[2] * (am[4] * am[9] - am[5] * am[8]);
  const mirrored = det < 0;
  if (mirrored) {
    am[8] = -am[8];
    am[9] = -am[9];
    am[10] = -am[10];
  }
  Matrix.FromArrayToRef(am, 0, _tmpMatA);
  Quaternion.FromRotationMatrixToRef(_tmpMatA, outQuat);
  outQuat.normalize();
  return mirrored;
}

/**
 * Writes a desired proper world rotation onto a glTF TransformNode bone, handling negative-det parent transforms.
 * Parent world matrix must already be up to date (compute top-down).
 */
export function writeBoneWorldRotation(
  node: TransformNode,
  targetProperWorldRot: Quaternion,
  mirrored: boolean
): void {
  const parent = node.parent as TransformNode | null;
  targetProperWorldRot.toRotationMatrix(_tmpMatA);
  if (mirrored) {
    const rm = _tmpMatA.m;
    _tmpArrA[0] = rm[0]; _tmpArrA[1] = rm[1]; _tmpArrA[2] = rm[2]; _tmpArrA[3] = 0;
    _tmpArrA[4] = rm[4]; _tmpArrA[5] = rm[5]; _tmpArrA[6] = rm[6]; _tmpArrA[7] = 0;
    _tmpArrA[8] = -rm[8]; _tmpArrA[9] = -rm[9]; _tmpArrA[10] = -rm[10]; _tmpArrA[11] = 0;
    _tmpArrA[12] = 0; _tmpArrA[13] = 0; _tmpArrA[14] = 0; _tmpArrA[15] = 1;
    Matrix.FromArrayToRef(_tmpArrA, 0, _tmpMatA);
  }

  if (parent) {
    const pwm = parent.getWorldMatrix().m;
    const p0 = Math.hypot(pwm[0], pwm[1], pwm[2]) || 1;
    const p1 = Math.hypot(pwm[4], pwm[5], pwm[6]) || 1;
    const p2 = Math.hypot(pwm[8], pwm[9], pwm[10]) || 1;
    const bm = _tmpArrB;
    bm[0] = pwm[0] / p0; bm[1] = pwm[1] / p0; bm[2] = pwm[2] / p0; bm[3] = 0;
    bm[4] = pwm[4] / p1; bm[5] = pwm[5] / p1; bm[6] = pwm[6] / p1; bm[7] = 0;
    bm[8] = pwm[8] / p2; bm[9] = pwm[9] / p2; bm[10] = pwm[10] / p2; bm[11] = 0;
    bm[12] = 0; bm[13] = 0; bm[14] = 0; bm[15] = 1;
    // Invert orthonormal/reflected 3x3 = transpose
    const im = _tmpArrC;
    im[0] = bm[0]; im[1] = bm[4]; im[2] = bm[8]; im[3] = 0;
    im[4] = bm[1]; im[5] = bm[5]; im[6] = bm[9]; im[7] = 0;
    im[8] = bm[2]; im[9] = bm[6]; im[10] = bm[10]; im[11] = 0;
    im[12] = 0; im[13] = 0; im[14] = 0; im[15] = 1;
    Matrix.FromArrayToRef(im, 0, _tmpMatC);
    _tmpMatA.multiplyToRef(_tmpMatC, _tmpMatD);
  } else {
    _tmpMatD.copyFrom(_tmpMatA);
  }

  if (!node.rotationQuaternion) {
    node.rotationQuaternion = new Quaternion();
  }
  Quaternion.FromRotationMatrixToRef(_tmpMatD, node.rotationQuaternion);
  node.rotationQuaternion.normalize();
  node.computeWorldMatrix(false);
}

function makeBasisFromXY(xAxis: Vector3, yApprox: Vector3): Quaternion {
  const x = xAxis.clone().normalize();
  const z = Vector3.Cross(x, yApprox);
  if (z.lengthSquared() < 1e-6) {
    z.copyFromFloats(0, 0, 1);
  } else {
    z.normalize();
  }
  const y = Vector3.Cross(z, x).normalize();
  const mat = Matrix.FromValues(
    x.x, x.y, x.z, 0,
    y.x, y.y, y.z, 0,
    z.x, z.y, z.z, 0,
    0, 0, 0, 1
  );
  return Quaternion.FromRotationMatrix(mat).normalize();
}

function makeBasisFromYX(yAxis: Vector3, xApprox: Vector3): Quaternion {
  const y = yAxis.clone().normalize();
  const z = Vector3.Cross(xApprox, y);
  if (z.lengthSquared() < 1e-6) {
    z.copyFromFloats(0, 0, 1);
  } else {
    z.normalize();
  }
  const x = Vector3.Cross(y, z).normalize();
  const mat = Matrix.FromValues(
    x.x, x.y, x.z, 0,
    y.x, y.y, y.z, 0,
    z.x, z.y, z.z, 0,
    0, 0, 0, 1
  );
  return Quaternion.FromRotationMatrix(mat).normalize();
}

function rotateVecByQuat(q: Quaternion, v: Vector3): Vector3 {
  const out = new Vector3();
  v.rotateByQuaternionToRef(q, out);
  return out;
}

function rotateVecInvQuat(q: Quaternion, v: Vector3): Vector3 {
  const invQ = _tmpQuatA;
  q.conjugateToRef(invQ);
  const out = new Vector3();
  v.rotateByQuaternionToRef(invQ, out);
  return out;
}

/**
 * Calibrates exact bone dimensions, joint pivots, and anatomical axes from the soldier skeleton in T/rest pose.
 * Works accurately regardless of model export reflection (__root__ det < 0) or scaling.
 */
export function calibrateHumanoidRig(nodes: RagdollSkeletonNodes): HumanoidRigCalibration {
  nodes.root.computeWorldMatrix(true);
  const wp = (n?: TransformNode): Vector3 | null => {
    if (!n) return null;
    n.computeWorldMatrix(true);
    return n.absolutePosition.clone();
  };

  const hipsPos = wp(nodes.hips) ?? new Vector3(0, 0.96, 0);
  const spineLowerPos = wp(nodes.spineLower) ?? hipsPos.add(new Vector3(0, 0.11, 0));
  const spinePos = wp(nodes.spine) ?? spineLowerPos.add(new Vector3(0, 0.12, 0));
  const spineUpperPos = wp(nodes.spineUpper) ?? spinePos.add(new Vector3(0, 0.15, 0));
  const neckPos = wp(nodes.neck) ?? spineUpperPos.add(new Vector3(0, 0.17, 0));
  const headPos = wp(nodes.head) ?? neckPos.add(new Vector3(0, 0.09, 0));

  const shL = wp(nodes.leftArm) ?? neckPos.add(new Vector3(-0.18, -0.05, 0));
  const elbL = wp(nodes.leftForeArm) ?? shL.add(new Vector3(-0.18, -0.18, 0));
  const wriL = wp(nodes.leftHand) ?? elbL.add(new Vector3(-0.18, -0.18, 0));

  const shR = wp(nodes.rightArm) ?? neckPos.add(new Vector3(0.18, -0.05, 0));
  const elbR = wp(nodes.rightForeArm) ?? shR.add(new Vector3(0.18, -0.18, 0));
  const wriR = wp(nodes.rightHand) ?? elbR.add(new Vector3(0.18, -0.18, 0));

  const hipL = wp(nodes.leftUpLeg) ?? hipsPos.add(new Vector3(-0.095, -0.04, 0));
  const kneeL = wp(nodes.leftLeg) ?? hipL.add(new Vector3(0, -0.42, 0));
  const ankleL = wp(nodes.leftFoot) ?? kneeL.add(new Vector3(0, -0.42, 0));
  const toeL = wp(nodes.leftToe) ?? ankleL.add(new Vector3(0, -0.07, 0.15));

  const hipR = wp(nodes.rightUpLeg) ?? hipsPos.add(new Vector3(0.095, -0.04, 0));
  const kneeR = wp(nodes.rightLeg) ?? hipR.add(new Vector3(0, -0.42, 0));
  const ankleR = wp(nodes.rightFoot) ?? kneeR.add(new Vector3(0, -0.42, 0));
  const toeR = wp(nodes.rightToe) ?? ankleR.add(new Vector3(0, -0.07, 0.15));

  // Derive true anatomical character axes directly from foot->toe & shoulder span
  const charUp = new Vector3(0, 1, 0);
  const footSpan = toeL.subtract(ankleL).add(toeR.subtract(ankleR));
  footSpan.y = 0;
  const charFwd = footSpan.lengthSquared() > 1e-4 ? footSpan.normalize() : new Vector3(0, 0, 1);
  const charRight = Vector3.Cross(charUp, charFwd).normalize();
  // Verify charRight points from Left -> Right shoulder
  if (Vector3.Dot(charRight, shR.subtract(shL)) < 0) {
    charRight.scaleInPlace(-1);
  }

  const charBasisQ = makeBasisFromYX(charUp, charRight);

  const restPositions: Record<RagdollBodyPart, Vector3> = {} as Record<RagdollBodyPart, Vector3>;
  const restRots: Record<RagdollBodyPart, Quaternion> = {} as Record<RagdollBodyPart, Quaternion>;
  const parts: Partial<Record<RagdollBodyPart, CalibratedPartDef>> = {};

  const registerPart = (
    part: RagdollBodyPart,
    parentPart: RagdollBodyPart | null,
    nodeKey: keyof RagdollSkeletonNodes,
    mass: number,
    shapeKind: 'capsule' | 'box' | 'sphere',
    startWorld: Vector3,
    endWorld: Vector3,
    radius: number,
    layerMask: number,
    collideMask: number,
    bodyRotWorld: Quaternion,
    boxExtents?: Vector3
  ) => {
    const centerWorld = Vector3.Lerp(startWorld, endWorld, 0.5);
    const len = Math.max(0.06, Vector3.Distance(startWorld, endWorld));
    restPositions[part] = centerWorld;
    restRots[part] = bodyRotWorld.clone();

    const boneNode = nodes[nodeKey];
    const bonePivotWorld = boneNode ? boneNode.absolutePosition.clone() : startWorld;
    const boneWorldQ = new Quaternion();
    let mirrored = false;
    if (boneNode) {
      mirrored = extractProperWorldRotAndMirror(boneNode.getWorldMatrix(), boneWorldQ);
    } else {
      boneWorldQ.copyFrom(bodyRotWorld);
    }

    const invBodyRot = bodyRotWorld.clone().conjugate();
    const boneOffsetFromBody = invBodyRot.multiply(boneWorldQ).normalize();
    const invBoneOffset = boneOffsetFromBody.clone().conjugate().normalize();
    const localMidOffset = rotateVecInvQuat(bodyRotWorld, centerWorld.subtract(bonePivotWorld));

    parts[part] = {
      part,
      parentPart,
      nodeKey,
      mass,
      shapeKind,
      length: len,
      radius,
      boxExtents,
      localMidOffset,
      restBodyRotInChar: bodyRotWorld.clone(),
      boneOffsetFromBody,
      invBoneOffset,
      layerMask,
      collideMask,
      boneMirrored: mirrored,
    };
  };

  // Torso & Head segments
  const pelvisTop = Vector3.Lerp(hipsPos, spinePos, 0.55);
  const pelvisBot = hipsPos.add(new Vector3(0, -0.06, 0));
  const torsoCollide = COLLIDE_COMMON & ~(LAYER_TORSO_LOWER | LAYER_TORSO_UPPER | LAYER_HEAD);
  registerPart(
    'pelvis',
    null,
    'hips',
    13.0,
    'box',
    pelvisBot,
    pelvisTop,
    0.11,
    LAYER_TORSO_LOWER,
    torsoCollide,
    charBasisQ,
    new Vector3(0.27, Math.max(0.14, Vector3.Distance(pelvisBot, pelvisTop)), 0.19)
  );

  const abdomenStart = pelvisTop.clone();
  const abdomenEnd = Vector3.Lerp(spinePos, spineUpperPos, 0.72);
  registerPart(
    'abdomen',
    'pelvis',
    nodes.spine ? 'spine' : 'spineLower',
    11.0,
    'capsule',
    abdomenStart,
    abdomenEnd,
    0.125,
    LAYER_TORSO_LOWER,
    torsoCollide,
    charBasisQ
  );

  const chestStart = abdomenEnd.clone();
  const chestEnd = neckPos.add(new Vector3(0, -0.02, 0));
  registerPart(
    'chest',
    'abdomen',
    nodes.spineUpper ? 'spineUpper' : 'spine',
    16.0,
    'box',
    chestStart,
    chestEnd,
    0.13,
    LAYER_TORSO_UPPER,
    torsoCollide,
    charBasisQ,
    new Vector3(0.32, Math.max(0.20, Vector3.Distance(chestStart, chestEnd) + 0.04), 0.21)
  );

  const neckEnd = headPos.clone();
  registerPart(
    'neck',
    'chest',
    'neck',
    2.0,
    'capsule',
    neckPos,
    neckEnd,
    0.056,
    LAYER_TORSO_UPPER,
    torsoCollide,
    charBasisQ
  );

  const headTop = headPos.add(new Vector3(0, 0.22, 0));
  registerPart(
    'head',
    'neck',
    'head',
    4.8,
    'capsule',
    headPos.add(new Vector3(0, 0.01, 0)),
    headTop,
    0.098,
    LAYER_HEAD,
    COLLIDE_COMMON & ~(LAYER_TORSO_UPPER | LAYER_HEAD),
    charBasisQ
  );

  // Arms: Y along proximal->distal segment so capsules align with forearm & humerus
  const armBodyBasis = (prox: Vector3, dist: Vector3) => {
    const segY = dist.subtract(prox).normalize();
    return makeBasisFromYX(segY, charFwd);
  };

  const armLCollide = COLLIDE_COMMON & ~LAYER_ARM_L;
  const armRCollide = COLLIDE_COMMON & ~LAYER_ARM_R;
  const legLCollide = COLLIDE_COMMON & ~LAYER_LEG_L;
  const legRCollide = COLLIDE_COMMON & ~LAYER_LEG_R;

  const upperArmRotL = armBodyBasis(shL, elbL);
  registerPart('upperArmL', 'chest', 'leftArm', 2.2, 'capsule', shL, elbL, 0.054, LAYER_ARM_L, armLCollide, upperArmRotL);

  const forearmRotL = armBodyBasis(elbL, wriL);
  registerPart('forearmL', 'upperArmL', 'leftForeArm', 1.4, 'capsule', elbL, wriL, 0.044, LAYER_ARM_L, armLCollide, forearmRotL);

  const handDirL = wriL.subtract(elbL).normalize();
  const handEndL = wriL.add(handDirL.scale(0.15));
  registerPart(
    'handL',
    'forearmL',
    'leftHand',
    0.6,
    'box',
    wriL,
    handEndL,
    0.036,
    LAYER_ARM_L,
    armLCollide,
    armBodyBasis(wriL, handEndL),
    new Vector3(0.082, 0.14, 0.042)
  );

  const upperArmRotR = armBodyBasis(shR, elbR);
  registerPart('upperArmR', 'chest', 'rightArm', 2.2, 'capsule', shR, elbR, 0.054, LAYER_ARM_R, armRCollide, upperArmRotR);

  const forearmRotR = armBodyBasis(elbR, wriR);
  registerPart('forearmR', 'upperArmR', 'rightForeArm', 1.4, 'capsule', elbR, wriR, 0.044, LAYER_ARM_R, armRCollide, forearmRotR);

  const handDirR = wriR.subtract(elbR).normalize();
  const handEndR = wriR.add(handDirR.scale(0.15));
  registerPart(
    'handR',
    'forearmR',
    'rightHand',
    0.6,
    'box',
    wriR,
    handEndR,
    0.036,
    LAYER_ARM_R,
    armRCollide,
    armBodyBasis(wriR, handEndR),
    new Vector3(0.082, 0.14, 0.042)
  );

  // Legs: Y points hip->knee / knee->ankle (downward), X = charRight
  const legBasis = (prox: Vector3, dist: Vector3) => {
    const segY = dist.subtract(prox).normalize();
    return makeBasisFromXY(charRight, segY);
  };
  registerPart('thighL', 'pelvis', 'leftUpLeg', 8.5, 'capsule', hipL, kneeL, 0.074, LAYER_LEG_L, legLCollide, legBasis(hipL, kneeL));
  registerPart('shinL', 'thighL', 'leftLeg', 4.0, 'capsule', kneeL, ankleL, 0.056, LAYER_LEG_L, legLCollide, legBasis(kneeL, ankleL));

  const footBaseL = new Vector3(ankleL.x, Math.max(0.045, ankleL.y - 0.035), ankleL.z).add(charFwd.scale(0.055));
  const footTipL = footBaseL.add(charFwd.scale(0.14));
  registerPart(
    'footL',
    'shinL',
    'leftFoot',
    1.2,
    'box',
    footBaseL.subtract(charFwd.scale(0.07)),
    footTipL,
    0.045,
    LAYER_LEG_L,
    legLCollide,
    charBasisQ,
    new Vector3(0.105, 0.082, 0.24)
  );

  registerPart('thighR', 'pelvis', 'rightUpLeg', 8.5, 'capsule', hipR, kneeR, 0.074, LAYER_LEG_R, legRCollide, legBasis(hipR, kneeR));
  registerPart('shinR', 'thighR', 'rightLeg', 4.0, 'capsule', kneeR, ankleR, 0.056, LAYER_LEG_R, legRCollide, legBasis(kneeR, ankleR));

  const footBaseR = new Vector3(ankleR.x, Math.max(0.045, ankleR.y - 0.035), ankleR.z).add(charFwd.scale(0.055));
  const footTipR = footBaseR.add(charFwd.scale(0.14));
  registerPart(
    'footR',
    'shinR',
    'rightFoot',
    1.2,
    'box',
    footBaseR.subtract(charFwd.scale(0.07)),
    footTipR,
    0.045,
    LAYER_LEG_R,
    legRCollide,
    charBasisQ,
    new Vector3(0.105, 0.082, 0.24)
  );

  // Build exact world-aligned 6DoF anatomical joints so at T-pose every joint angle = 0 rad
  const joints: JointDef[] = [];
  const makeJoint = (
    name: string,
    parent: RagdollBodyPart,
    child: RagdollBodyPart,
    pivotWorld: Vector3,
    wAxis: Vector3,
    wPerp: Vector3,
    limits: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number },
    stiffness = 0,
    damping = 0.22
  ) => {
    const axW = wAxis.clone().normalize();
    const perpRaw = wPerp.clone();
    // Gram-Schmidt orthogonalize perp against axW
    const dot = Vector3.Dot(perpRaw, axW);
    const perpW = perpRaw.subtract(axW.scale(dot)).normalize();

    const pQ = restRots[parent];
    const cQ = restRots[child];
    joints.push({
      name,
      parent,
      child,
      pivotParentLocal: rotateVecInvQuat(pQ, pivotWorld.subtract(restPositions[parent])),
      pivotChildLocal: rotateVecInvQuat(cQ, pivotWorld.subtract(restPositions[child])),
      axisParentLocal: rotateVecInvQuat(pQ, axW).normalize(),
      perpParentLocal: rotateVecInvQuat(pQ, perpW).normalize(),
      axisChildLocal: rotateVecInvQuat(cQ, axW).normalize(),
      perpChildLocal: rotateVecInvQuat(cQ, perpW).normalize(),
      ...limits,
      stiffness,
      damping,
    });
  };

  // Positive rotation around charRight: top swings toward charFwd (forward flexion for spine/neck/head)
  makeJoint(
    'pelvis_abdomen',
    'pelvis',
    'abdomen',
    abdomenStart,
    charRight,
    charFwd,
    { minX: -0.32, maxX: 0.56, minY: -0.34, maxY: 0.34, minZ: -0.28, maxZ: 0.28 },
    0,
    0.72
  );
  makeJoint(
    'abdomen_chest',
    'abdomen',
    'chest',
    chestStart,
    charRight,
    charFwd,
    { minX: -0.28, maxX: 0.48, minY: -0.30, maxY: 0.30, minZ: -0.24, maxZ: 0.24 },
    0,
    0.72
  );
  makeJoint(
    'chest_neck',
    'chest',
    'neck',
    neckPos,
    charRight,
    charFwd,
    { minX: -0.45, maxX: 0.52, minY: -0.45, maxY: 0.45, minZ: -0.32, maxZ: 0.32 },
    0,
    0.55
  );
  makeJoint(
    'neck_head',
    'neck',
    'head',
    headPos,
    charRight,
    charFwd,
    { minX: -0.42, maxX: 0.52, minY: -0.62, maxY: 0.62, minZ: -0.34, maxZ: 0.34 },
    0,
    0.48
  );

  // Shoulders: axis along vertical-ish shSideAxis (+X arm -> +Z forward), perp along charFwd (abduction/adduction around Z)
  const armAxisL = shL.subtract(elbL).normalize();
  const shSideAxisL = Vector3.Cross(charFwd, armAxisL).normalize();
  makeJoint(
    'chest_upperArmL',
    'chest',
    'upperArmL',
    shL,
    shSideAxisL,
    charFwd,
    // X: arm forward/back, Y: around +Z (-1.55 raises Left arm UP, +0.42 stops adduction into ribcage), Z: axial twist
    { minX: -1.45, maxX: 1.55, minY: -1.55, maxY: 0.42, minZ: -0.85, maxZ: 0.85 },
    0,
    0.45
  );
  // Left Elbow hinge: cross(shL->elbL, charFwd) -> +X bends forearm strictly FORWARD toward chest/face!
  const elbowBendAxisL = Vector3.Cross(elbL.subtract(shL), charFwd).normalize();
  const elbowPerpL = Vector3.Cross(elbowBendAxisL, wriL.subtract(elbL)).normalize();
  makeJoint(
    'upperArmL_forearmL',
    'upperArmL',
    'forearmL',
    elbL,
    elbowBendAxisL,
    elbowPerpL,
    { minX: -0.04, maxX: 2.35, minY: -0.06, maxY: 0.06, minZ: -0.25, maxZ: 0.25 },
    0,
    0.42
  );
  makeJoint(
    'forearmL_handL',
    'forearmL',
    'handL',
    wriL,
    elbowBendAxisL,
    elbowPerpL,
    { minX: -0.75, maxX: 0.78, minY: -0.32, maxY: 0.32, minZ: -0.22, maxZ: 0.22 },
    0,
    0.45
  );

  const armAxisR = shR.subtract(elbR).normalize();
  const shSideAxisR = Vector3.Cross(charFwd, armAxisR).normalize();
  makeJoint(
    'chest_upperArmR',
    'chest',
    'upperArmR',
    shR,
    shSideAxisR,
    charFwd,
    // Around +Z: +1.55 raises Right arm UP, -0.42 stops adduction into ribcage
    { minX: -1.45, maxX: 1.55, minY: -0.42, maxY: 1.55, minZ: -0.85, maxZ: 0.85 },
    0,
    0.45
  );
  const elbowBendAxisR = Vector3.Cross(elbR.subtract(shR), charFwd).normalize();
  const elbowPerpR = Vector3.Cross(elbowBendAxisR, wriR.subtract(elbR)).normalize();
  makeJoint(
    'upperArmR_forearmR',
    'upperArmR',
    'forearmR',
    elbR,
    elbowBendAxisR,
    elbowPerpR,
    { minX: -0.04, maxX: 2.35, minY: -0.06, maxY: 0.06, minZ: -0.25, maxZ: 0.25 },
    0,
    0.42
  );
  makeJoint(
    'forearmR_handR',
    'forearmR',
    'handR',
    wriR,
    elbowBendAxisR,
    elbowPerpR,
    { minX: -0.75, maxX: 0.78, minY: -0.32, maxY: 0.32, minZ: -0.22, maxZ: 0.22 },
    0,
    0.45
  );

  // Hips: axis = -charRight (+X forward flex), perp = charFwd (Y = abduction/adduction), third = +charUp (Z = axial twist)
  const hipAxisNegR = charRight.scale(-1);
  makeJoint(
    'pelvis_thighL',
    'pelvis',
    'thighL',
    hipL,
    hipAxisNegR,
    charFwd,
    { minX: -0.38, maxX: 1.85, minY: -0.72, maxY: 0.18, minZ: -0.42, maxZ: 0.42 },
    0,
    0.58
  );
  makeJoint(
    'pelvis_thighR',
    'pelvis',
    'thighR',
    hipR,
    hipAxisNegR,
    charFwd,
    { minX: -0.38, maxX: 1.85, minY: -0.18, maxY: 0.72, minZ: -0.42, maxZ: 0.42 },
    0,
    0.58
  );

  // Knees: axis = +charRight so +X swings hanging shin strictly BACKWARD (-charFwd), blocking forward hyperextension!
  makeJoint(
    'thighL_shinL',
    'thighL',
    'shinL',
    kneeL,
    charRight,
    charFwd,
    { minX: -0.04, maxX: 2.30, minY: -0.04, maxY: 0.04, minZ: -0.04, maxZ: 0.04 },
    0,
    0.48
  );
  makeJoint(
    'thighR_shinR',
    'thighR',
    'shinR',
    kneeR,
    charRight,
    charFwd,
    { minX: -0.04, maxX: 2.30, minY: -0.04, maxY: 0.04, minZ: -0.04, maxZ: 0.04 },
    0,
    0.48
  );

  // Ankles: plantar/dorsi flexion around +charRight, tiny inversion/eversion
  makeJoint(
    'shinL_footL',
    'shinL',
    'footL',
    ankleL,
    charRight,
    charUp,
    { minX: -0.62, maxX: 0.82, minY: -0.22, maxY: 0.22, minZ: -0.24, maxZ: 0.24 },
    0,
    0.45
  );
  makeJoint(
    'shinR_footR',
    'shinR',
    'footR',
    ankleR,
    charRight,
    charUp,
    { minX: -0.62, maxX: 0.82, minY: -0.22, maxY: 0.22, minZ: -0.24, maxZ: 0.24 },
    0,
    0.45
  );

  return {
    parts: parts as Record<RagdollBodyPart, CalibratedPartDef>,
    joints,
    hipsRestWorldY: hipsPos.y,
  };
}

let browserHkInstance: unknown = null;
let browserHkPromise: Promise<unknown> | null = null;

export async function loadBrowserHavokInstance(): Promise<unknown> {
  if (browserHkInstance) return browserHkInstance;
  if (!browserHkPromise) {
    browserHkPromise = import('@babylonjs/havok/lib/esm/HavokPhysics.wasm?url')
      .then(({ default: wasmUrl }) =>
        HavokPhysics({
          locateFile: () => wasmUrl,
        })
      )
      .then((hk) => {
        browserHkInstance = hk;
        return hk;
      });
  }
  return browserHkPromise;
}

export async function createRagdollPhysicsManager(
  scene: Scene,
  world: TrenchWorld,
  injectedHk?: unknown
): Promise<RagdollPhysicsManager> {
  const hk = injectedHk ?? (await loadBrowserHavokInstance());
  const plugin = new HavokPlugin(true, hk);
  scene.enablePhysics(new Vector3(0, -9.81, 0), plugin);
  // Step physics explicitly inside RagdollPhysicsManager.stepPhysics() before bone writeback & scene.render()
  scene.physicsEnabled = false;
  plugin.setVelocityLimits(42, 32);

  const physicsEngine = scene.getPhysicsEngine()!;

  // 1. Static World Physics Colliders (Terrain HeightField + Static Boxes/OBBs/Capsules)
  const worldDisposables: Array<{ dispose: () => void }> = [];

  const snap = world.getPhysicsWorldSnapshot();
  const stride = snap.stride;
  const gridRes = snap.gridRes;
  const terrainSize = snap.terrainHalf * 2;
  const flippedHeights = new Float32Array(snap.heights.length);
  for (let iz = 0; iz <= gridRes; iz++) {
    const srcOff = iz * stride;
    const dstOff = (gridRes - iz) * stride;
    for (let ix = 0; ix <= gridRes; ix++) {
      flippedHeights[dstOff + ix] = snap.heights[srcOff + ix];
    }
  }

  const terrainNode = new TransformNode('havokTerrainBodyNode', scene);
  terrainNode.position.set(0, 0, 0);
  const terrainShape = new PhysicsShapeHeightField(
    terrainSize,
    terrainSize,
    stride,
    stride,
    flippedHeights,
    scene
  );
  terrainShape.material = { friction: 0.78, staticFriction: 0.85, restitution: 0.02 };
  terrainShape.filterMembershipMask = LAYER_WORLD;
  terrainShape.filterCollideMask = 0xffffffff;
  const terrainBody = new PhysicsBody(terrainNode, PhysicsMotionType.STATIC, false, scene);
  terrainBody.shape = terrainShape;
  terrainBody.disablePreStep = true;
  worldDisposables.push(terrainShape, terrainBody, terrainNode);

  // Build single static PhysicsShapeContainer for AABBs, OBBs, static fallen logs, and perimeter safety floor
  const staticWorldNode = new TransformNode('havokStaticWorldNode', scene);
  const staticContainer = new PhysicsShapeContainer(scene);
  staticContainer.material = { friction: 0.72, staticFriction: 0.78, restitution: 0.02 };
  staticContainer.filterMembershipMask = LAYER_WORLD;
  staticContainer.filterCollideMask = 0xffffffff;

  // Deep safety floor outside terrain bounds
  const safetyFloorShape = new PhysicsShapeBox(
    Vector3.Zero(),
    Quaternion.Identity(),
    new Vector3(240, 1.0, 240),
    scene
  );
  safetyFloorShape.material = { friction: 0.78, restitution: 0.02 };
  staticContainer.addChild(safetyFloorShape, new Vector3(0, -6.5, 0), Quaternion.Identity(), Vector3.One());
  worldDisposables.push(safetyFloorShape);

  for (let i = 0; i < snap.staticBoxes.length; i++) {
    const b = snap.staticBoxes[i];
    const w = Math.max(0.04, b.maxX - b.minX);
    const h = Math.max(0.04, b.maxY - b.minY);
    const d = Math.max(0.04, b.maxZ - b.minZ);
    const boxShape = new PhysicsShapeBox(
      Vector3.Zero(),
      Quaternion.Identity(),
      new Vector3(w, h, d),
      scene
    );
    boxShape.material = { friction: 0.72, restitution: 0.02 };
    staticContainer.addChild(
      boxShape,
      new Vector3((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5),
      Quaternion.Identity(),
      Vector3.One()
    );
    worldDisposables.push(boxShape);
  }

  for (let i = 0; i < snap.orientedBoxes.length; i++) {
    const ob = snap.orientedBoxes[i];
    const boxShape = new PhysicsShapeBox(
      Vector3.Zero(),
      Quaternion.Identity(),
      new Vector3(Math.max(0.04, ob.halfW * 2), Math.max(0.04, ob.halfH * 2), Math.max(0.04, ob.halfD * 2)),
      scene
    );
    boxShape.material = { friction: 0.74, restitution: 0.02 };
    const rightV = new Vector3(ob.nx, 0, ob.nz).normalize();
    const upV = new Vector3(0, 1, 0);
    const fwdV = new Vector3(ob.dirX, 0, ob.dirZ).normalize();
    const rotM = Matrix.FromValues(
      rightV.x, rightV.y, rightV.z, 0,
      upV.x, upV.y, upV.z, 0,
      fwdV.x, fwdV.y, fwdV.z, 0,
      0, 0, 0, 1
    );
    const obRotQ = Quaternion.FromRotationMatrix(rotM).normalize();
    if (ob.pitch && Math.abs(ob.pitch) > 1e-4) {
      obRotQ.multiplyInPlace(Quaternion.RotationAxis(Vector3.Right(), ob.pitch));
      obRotQ.normalize();
    }
    staticContainer.addChild(boxShape, new Vector3(ob.cx, ob.cy, ob.cz), obRotQ, Vector3.One());
    worldDisposables.push(boxShape);
  }

  for (let i = 0; i < snap.staticCapsules.length; i++) {
    const c = snap.staticCapsules[i];
    const capShape = new PhysicsShapeCapsule(
      new Vector3(c.ax, c.ay, c.az),
      new Vector3(c.bx, c.by, c.bz),
      Math.max(0.04, c.radius),
      scene
    );
    capShape.material = { friction: 0.74, restitution: 0.02 };
    staticContainer.addChild(capShape, Vector3.Zero(), Quaternion.Identity(), Vector3.One());
    worldDisposables.push(capShape);
  }

  const staticWorldBody = new PhysicsBody(staticWorldNode, PhysicsMotionType.STATIC, false, scene);
  staticWorldBody.shape = staticContainer;
  staticWorldBody.disablePreStep = true;
  worldDisposables.push(staticContainer, staticWorldBody, staticWorldNode);

  // Dynamic Standing / Stump / Fallen Tree Colliders synchronized lazily on delta.version
  let lastTreeVersion = -1;
  let treeNode: TransformNode | null = null;
  let treeContainer: PhysicsShapeContainer | null = null;
  let treeBody: PhysicsBody | null = null;
  let treeShapes: PhysicsShapeCapsule[] = [];

  const syncDynamicTrees = () => {
    const delta = world.getPhysicsDynamicTreeDelta();
    if (delta.version === lastTreeVersion) return;
    lastTreeVersion = delta.version;

    treeBody?.dispose();
    treeContainer?.dispose();
    for (const s of treeShapes) s.dispose();
    treeNode?.dispose();
    treeShapes = [];

    const disabledStandingSet = new Set<number>(delta.disabledStandingIndices);
    const activeStandingCount = Math.max(0, snap.treeStandingColliders.length - disabledStandingSet.size);
    const hasAny =
      activeStandingCount + delta.activeStumpColliders.length + delta.fallenCapsules.length > 0;
    if (!hasAny) {
      treeNode = null;
      treeContainer = null;
      treeBody = null;
      return;
    }

    treeNode = new TransformNode('havokDynamicTreesNode', scene);
    treeContainer = new PhysicsShapeContainer(scene);
    treeContainer.material = { friction: 0.74, restitution: 0.02 };
    treeContainer.filterMembershipMask = LAYER_WORLD;
    treeContainer.filterCollideMask = 0xffffffff;

    const addBoxAsCapsuleOrBox = (b: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }) => {
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const rad = Math.max(0.08, Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.5);
      const yA = b.minY + rad;
      const yB = Math.max(yA + 0.05, b.maxY - rad);
      const cap = new PhysicsShapeCapsule(new Vector3(cx, yA, cz), new Vector3(cx, yB, cz), rad, scene);
      cap.material = { friction: 0.74, restitution: 0.02 };
      treeContainer!.addChild(cap, Vector3.Zero(), Quaternion.Identity(), Vector3.One());
      treeShapes.push(cap);
    };

    for (let i = 0; i < snap.treeStandingColliders.length; i++) {
      if (!disabledStandingSet.has(i)) {
        addBoxAsCapsuleOrBox(snap.treeStandingColliders[i]);
      }
    }
    for (let i = 0; i < delta.activeStumpColliders.length; i++) {
      addBoxAsCapsuleOrBox(delta.activeStumpColliders[i]);
    }
    for (let i = 0; i < delta.fallenCapsules.length; i++) {
      const fc = delta.fallenCapsules[i];
      const cap = new PhysicsShapeCapsule(
        new Vector3(fc.ax, fc.ay, fc.az),
        new Vector3(fc.bx, fc.by, fc.bz),
        Math.max(0.05, fc.radius),
        scene
      );
      cap.material = { friction: 0.74, restitution: 0.02 };
      treeContainer.addChild(cap, Vector3.Zero(), Quaternion.Identity(), Vector3.One());
      treeShapes.push(cap);
    }

    treeBody = new PhysicsBody(treeNode, PhysicsMotionType.STATIC, false, scene);
    treeBody.shape = treeContainer;
    treeBody.disablePreStep = true;
  };
  syncDynamicTrees();

  // Active ragdoll registry
  let nextRagdollId = 1;
  const activeRagdolls = new Set<InternalRagdoll>();
  const MAX_ACTIVE_RAGDOLLS = 12;

  interface InternalRagdoll extends RagdollInstanceHandle {
    stepInternal: (dtSub: number) => void;
    createdSeq: number;
  }

  let subAccum = 0;
  const FIXED_SUBSTEP = 1 / 120;
  const MAX_SUBSTEPS = 4;

  const stepPhysics = (dtSec: number) => {
    syncDynamicTrees();
    const clampedDt = Math.min(0.05, Math.max(0.0005, dtSec));
    if (activeRagdolls.size === 0) return;

    // Check if any ragdoll is awake
    let anyAwake = false;
    activeRagdolls.forEach((r) => {
      if (!r.isSleeping) anyAwake = true;
    });
    if (!anyAwake) return;

    subAccum += clampedDt;
    let steps = 0;
    while (subAccum >= FIXED_SUBSTEP && steps < MAX_SUBSTEPS) {
      activeRagdolls.forEach((r) => {
        if (!r.isSleeping) r.stepInternal(FIXED_SUBSTEP);
      });
      physicsEngine._step(FIXED_SUBSTEP);
      subAccum -= FIXED_SUBSTEP;
      steps++;
    }
    if (steps === 0) {
      // High-FPS frames (<8.3ms) still step once cleanly so visual pose tracks frame delta smoothly
      const stepDt = Math.max(0.002, subAccum);
      activeRagdolls.forEach((r) => {
        if (!r.isSleeping) r.stepInternal(stepDt);
      });
      physicsEngine._step(stepDt);
      subAccum = 0;
    } else if (subAccum > FIXED_SUBSTEP * 2) {
      subAccum = 0;
    }
  };

  const capturePreDeathSnapshot = (
    nodes: RagdollSkeletonNodes,
    cal: HumanoidRigCalibration,
    buf: PreDeathSnapshotBuffer,
    dtSec: number,
    locomotionVel: Vector3
  ): PreDeathBodyState => {
    nodes.root.computeWorldMatrix(true);
    const invDt = dtSec > 1e-4 ? 1 / dtSec : 0;

    for (let i = 0; i < PART_LIST.length; i++) {
      const partName = PART_LIST[i];
      const def = cal.parts[partName];
      const node = nodes[def.nodeKey];
      if (!node) continue;

      node.computeWorldMatrix(true);
      const boneQ = _tmpQuatB;
      extractProperWorldRotAndMirror(node.getWorldMatrix(), boneQ);

      // bodyWorldRot = boneWorldRot * invBoneOffset
      const bodyQ = boneQ.multiply(def.invBoneOffset).normalize();
      const bodyPos = node.absolutePosition.add(rotateVecByQuat(bodyQ, def.localMidOffset));

      if (!buf.outPositions[partName]) buf.outPositions[partName] = new Vector3();
      if (!buf.outRotations[partName]) buf.outRotations[partName] = new Quaternion();
      buf.outPositions[partName]!.copyFrom(bodyPos);
      buf.outRotations[partName]!.copyFrom(bodyQ);

      if (!buf.outLinVel[partName]) buf.outLinVel[partName] = new Vector3();
      if (!buf.outAngVel[partName]) buf.outAngVel[partName] = new Vector3();

      if (buf.hasPrev && buf.positions[partName] && buf.rotations[partName] && invDt > 0) {
        bodyPos.subtractToRef(buf.positions[partName]!, _tmpVecA);
        _tmpVecA.scaleInPlace(invDt);
        // Clamp extreme finite-difference spikes
        const linSpd = _tmpVecA.length();
        if (linSpd > 8.5) _tmpVecA.scaleInPlace(8.5 / linSpd);
        buf.outLinVel[partName]!.copyFrom(_tmpVecA);

        // Angular velocity from qNow * conj(qPrev)
        const qPrev = buf.rotations[partName]!;
        qPrev.conjugateToRef(_tmpQuatA);
        bodyQ.multiplyToRef(_tmpQuatA, _tmpQuatA);
        if (_tmpQuatA.w < 0) _tmpQuatA.scaleInPlace(-1);
        const sinHalf = Math.hypot(_tmpQuatA.x, _tmpQuatA.y, _tmpQuatA.z);
        if (sinHalf > 1e-5) {
          const halfAngle = Math.atan2(sinHalf, _tmpQuatA.w);
          const angRate = Math.min(12.0, (2 * halfAngle) * invDt) / sinHalf;
          buf.outAngVel[partName]!.set(
            _tmpQuatA.x * angRate,
            _tmpQuatA.y * angRate,
            _tmpQuatA.z * angRate
          );
        } else {
          buf.outAngVel[partName]!.set(0, 0, 0);
        }
      } else {
        buf.outLinVel[partName]!.copyFrom(locomotionVel);
        buf.outAngVel[partName]!.set(0, 0, 0);
      }

      if (!buf.positions[partName]) buf.positions[partName] = new Vector3();
      if (!buf.rotations[partName]) buf.rotations[partName] = new Quaternion();
      buf.positions[partName]!.copyFrom(bodyPos);
      buf.rotations[partName]!.copyFrom(bodyQ);
    }

    buf.hasPrev = true;
    buf.outLocomotionVel.copyFrom(locomotionVel);

    return {
      partWorldPos: buf.outPositions,
      partWorldRot: buf.outRotations,
      partLinVel: buf.outLinVel,
      partAngVel: buf.outAngVel,
      locomotionVel: buf.outLocomotionVel,
    };
  };

  const createRagdoll = (opts: RagdollSpawnOptions): RagdollInstanceHandle => {
    // Enforce cap cleanly if somehow exceeded
    if (activeRagdolls.size >= MAX_ACTIVE_RAGDOLLS) {
      let oldest: InternalRagdoll | undefined;
      activeRagdolls.forEach((r) => {
        if (!oldest || r.createdSeq < oldest.createdSeq) oldest = r;
      });
      oldest?.dispose();
    }

    const id = nextRagdollId++;
    const cal = opts.calibration;
    const nodes = opts.nodes;
    let mode: RagdollMode = opts.mode;
    let agonyType: 'chest' | 'abdomen' | 'limb' = opts.agonyType ?? 'chest';
    let agonyAge = 0;
    let modeTransitionBlend = 0;
    let phaseSeed = opts.phaseOffset ?? (id * 1.73) % (Math.PI * 2);
    let stillnessTimer = 0;
    let isSleeping = false;
    let disposed = false;

    const partBodies = new Map<RagdollBodyPart, PhysicsBody>();
    const partShapes = new Map<RagdollBodyPart, PhysicsShapeBox | PhysicsShapeCapsule | PhysicsShapeSphere>();
    const partNodes = new Map<RagdollBodyPart, TransformNode>();
    const jointsByName = new Map<
      string,
      { def: JointDef; constraint: Physics6DoFConstraint; severed: boolean; activeMotors: Set<PhysicsConstraintAxis> }
    >();

    // Ensure matrices up to date at spawn
    nodes.root.computeWorldMatrix(true);

    // 1. Spawn all 17 rigid bodies at EXACT live skeleton world poses with ZERO teleportation
    for (let i = 0; i < PART_LIST.length; i++) {
      const partName = PART_LIST[i];
      const def = cal.parts[partName];
      const boneNode = nodes[def.nodeKey];

      let spawnPos: Vector3 | undefined = opts.preDeath?.partWorldPos[partName]?.clone();
      let spawnRot: Quaternion | undefined = opts.preDeath?.partWorldRot[partName]?.clone();

      if ((!spawnPos || !spawnRot) && boneNode) {
        boneNode.computeWorldMatrix(true);
        const boneQ = new Quaternion();
        extractProperWorldRotAndMirror(boneNode.getWorldMatrix(), boneQ);
        spawnRot = boneQ.multiply(def.invBoneOffset).normalize();
        spawnPos = boneNode.absolutePosition.add(rotateVecByQuat(spawnRot, def.localMidOffset));
      }
      if (!spawnPos) spawnPos = new Vector3(0, 1.0, 0);
      if (!spawnRot) spawnRot = def.restBodyRotInChar.clone();

      const bodyNode = new TransformNode(`ragdoll_${id}_${partName}`, scene);
      bodyNode.position.copyFrom(spawnPos);
      bodyNode.rotationQuaternion = spawnRot.clone();
      bodyNode.computeWorldMatrix(true);

      let shape: PhysicsShapeBox | PhysicsShapeCapsule | PhysicsShapeSphere;
      if (def.shapeKind === 'box' && def.boxExtents) {
        shape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), def.boxExtents, scene);
      } else {
        const halfSeg = Math.max(0.015, def.length * 0.5 - def.radius * 0.65);
        shape = new PhysicsShapeCapsule(
          new Vector3(0, -halfSeg, 0),
          new Vector3(0, halfSeg, 0),
          def.radius,
          scene
        );
      }

      const isCrawlSpawn = mode === 'agony_crawling';
      const isSlideBody =
        isCrawlSpawn &&
        (partName === 'pelvis' ||
          partName === 'abdomen' ||
          partName === 'chest' ||
          partName === 'thighL' ||
          partName === 'thighR' ||
          partName === 'shinL' ||
          partName === 'shinR');
      const isHighGrip = partName === 'footL' || partName === 'footR' || partName === 'handL' || partName === 'handR';
      shape.material = {
        friction: isSlideBody ? 0.42 : isHighGrip ? 0.86 : 0.72,
        staticFriction: isSlideBody ? 0.48 : isHighGrip ? 0.92 : 0.78,
        restitution: 0.02,
      };
      shape.filterMembershipMask = def.layerMask;
      shape.filterCollideMask = def.collideMask;

      const body = new PhysicsBody(bodyNode, PhysicsMotionType.DYNAMIC, false, scene);
      body.shape = shape;
      body.setMassProperties({ mass: def.mass });
      const isDistal =
        partName === 'handL' ||
        partName === 'handR' ||
        partName === 'footL' ||
        partName === 'footR' ||
        partName === 'forearmL' ||
        partName === 'forearmR';
      body.setLinearDamping(mode === 'dead' ? 0.42 : isCrawlSpawn ? 2.4 : 0.65);
      body.setAngularDamping(mode === 'dead' ? (isDistal ? 1.85 : 1.35) : 2.15);

      // Transfer captured live velocity + locomotion velocity cleanly
      const baseLinVel = opts.preDeath?.partLinVel[partName] ?? opts.locomotionVel ?? Vector3.Zero();
      body.setLinearVelocity(baseLinVel);
      const baseAngVel = opts.preDeath?.partAngVel[partName] ?? Vector3.Zero();
      body.setAngularVelocity(baseAngVel);

      partNodes.set(partName, bodyNode);
      partShapes.set(partName, shape);
      partBodies.set(partName, body);
    }

    // 2. Connect all 16 anatomical 6DoF joints (locks linear 0..0, enforces anatomical rotation limits)
    const hkPlugin = plugin;
    for (let i = 0; i < cal.joints.length; i++) {
      const jd = cal.joints[i];
      const pBody = partBodies.get(jd.parent);
      const cBody = partBodies.get(jd.child);
      if (!pBody || !cBody) continue;

      const constraint = new Physics6DoFConstraint(
        {
          pivotA: jd.pivotParentLocal,
          pivotB: jd.pivotChildLocal,
          axisA: jd.axisParentLocal,
          axisB: jd.axisChildLocal,
          perpAxisA: jd.perpParentLocal,
          perpAxisB: jd.perpChildLocal,
          collision: false,
        },
        [
          { axis: PhysicsConstraintAxis.LINEAR_X, minLimit: 0, maxLimit: 0 },
          { axis: PhysicsConstraintAxis.LINEAR_Y, minLimit: 0, maxLimit: 0 },
          { axis: PhysicsConstraintAxis.LINEAR_Z, minLimit: 0, maxLimit: 0 },
          { axis: PhysicsConstraintAxis.ANGULAR_X, minLimit: jd.minX, maxLimit: jd.maxX, stiffness: jd.stiffness, damping: jd.damping },
          { axis: PhysicsConstraintAxis.ANGULAR_Y, minLimit: jd.minY, maxLimit: jd.maxY, stiffness: jd.stiffness, damping: jd.damping },
          { axis: PhysicsConstraintAxis.ANGULAR_Z, minLimit: jd.minZ, maxLimit: jd.maxZ, stiffness: jd.stiffness, damping: jd.damping },
        ],
        scene
      );
      pBody.addConstraint(cBody, constraint);
      jointsByName.set(jd.name, { def: jd, constraint, severed: false, activeMotors: new Set() });
    }

    const disablePartBody = (partName: RagdollBodyPart) => {
      const s = partShapes.get(partName);
      const b = partBodies.get(partName);
      if (s) {
        s.filterMembershipMask = 0;
        s.filterCollideMask = 0;
      }
      if (b) {
        b.setLinearVelocity(Vector3.Zero());
        b.setAngularVelocity(Vector3.Zero());
        b.setGravityFactor(0);
      }
    };

    const severJointAndChildren = (jointName: string, partsToDisable: RagdollBodyPart[]) => {
      const entry = jointsByName.get(jointName);
      if (entry && !entry.severed) {
        entry.severed = true;
        entry.constraint.isEnabled = false;
      }
      for (const p of partsToDisable) disablePartBody(p);
    };

    const applySeveredParts = (sev: RagdollSeveredState) => {
      if (sev.head) severJointAndChildren('neck_head', ['head']);
      if (sev.leftArm === 'full') severJointAndChildren('chest_upperArmL', ['upperArmL', 'forearmL', 'handL']);
      else if (sev.leftArm === 'forearm') severJointAndChildren('upperArmL_forearmL', ['forearmL', 'handL']);
      if (sev.rightArm === 'full') severJointAndChildren('chest_upperArmR', ['upperArmR', 'forearmR', 'handR']);
      else if (sev.rightArm === 'forearm') severJointAndChildren('upperArmR_forearmR', ['forearmR', 'handR']);
      if (sev.leftLeg === 'full') severJointAndChildren('pelvis_thighL', ['thighL', 'shinL', 'footL']);
      else if (sev.leftLeg === 'shin') severJointAndChildren('thighL_shinL', ['shinL', 'footL']);
      if (sev.rightLeg === 'full') severJointAndChildren('pelvis_thighR', ['thighR', 'shinR', 'footR']);
      else if (sev.rightLeg === 'shin') severJointAndChildren('thighR_shinR', ['shinR', 'footR']);
    };

    if (opts.severedParts) {
      applySeveredParts(opts.severedParts);
    }

    // Apply initial localized ballistic impulse (if any) without explosive forces
    if (opts.hitImpulse && opts.hitImpulse.lengthSquared() > 1e-6) {
      const targetPart = opts.hitPart ?? 'chest';
      const targetBody = partBodies.get(targetPart);
      if (targetBody) {
        const pt = opts.hitWorldPoint ?? partNodes.get(targetPart)?.position ?? Vector3.Zero();
        targetBody.applyImpulse(opts.hitImpulse, pt);
      }
    }

    const setJointMotor = (
      jointName: string,
      axis: PhysicsConstraintAxis,
      targetRad: number,
      maxForce: number
    ) => {
      const entry = jointsByName.get(jointName);
      if (!entry || entry.severed) return;
      const c = entry.constraint;
      if (maxForce <= 0.001) {
        if (entry.activeMotors.has(axis)) {
          c.setAxisMotorMaxForce(axis, 0);
        }
      } else {
        if (!entry.activeMotors.has(axis)) {
          c.setAxisMotorType(axis, PhysicsConstraintMotorType.POSITION);
          entry.activeMotors.add(axis);
        }
        c.setAxisMotorMaxForce(axis, maxForce);
        c.setAxisMotorTarget(axis, targetRad);
      }
    };

    const clearAllMotors = () => {
      jointsByName.forEach((entry) => {
        if (entry.severed) return;
        const c = entry.constraint;
        entry.activeMotors.forEach((axis) => {
          c.setAxisMotorMaxForce(axis, 0);
        });
      });
    };

    let agonyHpFrac = 1.0;
    let agonyCrawlDirX = 0;
    let agonyCrawlDirZ = 1;
    let agonyCrawlPhase = 0;
    let agonyElapsed = 0;

    const wake = () => {
      if (disposed) return;
      isSleeping = false;
      stillnessTimer = 0;
      partBodies.forEach((b) => {
        hkPlugin.setActivationControl(b, PhysicsActivationControl.SIMULATION_CONTROLLED);
        const curV = b.getLinearVelocity();
        b.setLinearVelocity(new Vector3(curV.x, curV.y + 0.001, curV.z));
      });
    };

    const setMode = (nextMode: RagdollMode, nextAgonyType?: 'chest' | 'abdomen' | 'limb') => {
      if (disposed) return;
      if (mode !== nextMode) {
        mode = nextMode;
        modeTransitionBlend = 0;
        wake();
        if (mode === 'dead') {
          clearAllMotors();
          partBodies.forEach((b, pName) => {
            const isDistal =
              pName === 'handL' ||
              pName === 'handR' ||
              pName === 'footL' ||
              pName === 'footR' ||
              pName === 'forearmL' ||
              pName === 'forearmR';
            b.setLinearDamping(0.42);
            b.setAngularDamping(isDistal ? 1.85 : 1.35);
            const sh = partShapes.get(pName);
            if (sh) {
              const isHighGrip = pName === 'footL' || pName === 'footR' || pName === 'handL' || pName === 'handR';
              sh.material = {
                friction: isHighGrip ? 0.86 : 0.72,
                staticFriction: isHighGrip ? 0.92 : 0.78,
                restitution: 0.02,
              };
            }
          });
        } else {
          const isCrawl = mode === 'agony_crawling';
          partBodies.forEach((b, pName) => {
            b.setLinearDamping(isCrawl ? 2.4 : 0.65);
            b.setAngularDamping(2.15);
            const sh = partShapes.get(pName);
            if (sh) {
              const isSlideBody =
                isCrawl &&
                (pName === 'pelvis' ||
                  pName === 'abdomen' ||
                  pName === 'chest' ||
                  pName === 'thighL' ||
                  pName === 'thighR' ||
                  pName === 'shinL' ||
                  pName === 'shinR');
              const isHighGrip = pName === 'footL' || pName === 'footR' || pName === 'handL' || pName === 'handR';
              sh.material = {
                friction: isSlideBody ? 0.42 : isHighGrip ? 0.86 : 0.72,
                staticFriction: isSlideBody ? 0.48 : isHighGrip ? 0.92 : 0.78,
                restitution: 0.02,
              };
            }
          });
        }
      }
      if (nextAgonyType) agonyType = nextAgonyType;
    };

    const setAgonyDrive = (
      hpFrac: number,
      crawlDirX: number,
      crawlDirZ: number,
      crawlPhase: number,
      elapsedSec: number
    ) => {
      agonyHpFrac = Math.max(0, Math.min(1, hpFrac));
      agonyCrawlDirX = crawlDirX;
      agonyCrawlDirZ = crawlDirZ;
      agonyCrawlPhase = crawlPhase;
      agonyElapsed = elapsedSec;
    };

    const stepInternal = (dtSub: number) => {
      if (disposed) return;
      modeTransitionBlend += dtSub;

      if (mode === 'agony_downed') {
        agonyAge += dtSub;
        stillnessTimer = 0;
        // Gradual muscle failure: drops onto knees with soft hand brace, slowly fades into rest
        const hpScale = Math.max(0.05, Math.min(1.0, agonyHpFrac));
        const kneeSlump = Math.min(1, agonyAge / 0.55);
        const kneeHoldFade = Math.max(0, 1 - Math.max(0, (agonyAge - 1.4) / 2.2)) * hpScale;
        const fadeOut = Math.max(0, 1 - Math.max(0, (agonyAge - 2.6) / 6.0)) * hpScale;
        const softForce = (4.5 + 6.5 * hpScale) * (0.20 + 0.80 * fadeOut);
        const legHoldForce = (9.0 + 18.0 * kneeHoldFade) * (0.15 + 0.85 * hpScale);
        const limbForce = (2.6 + 3.4 * hpScale) * (0.20 + 0.80 * fadeOut);

        // Slow heavy breathing / weak attempt to stay propped — zero high-frequency jitter!
        const breathWave = Math.sin(agonyElapsed * 1.85 + phaseSeed); // ~0.3 Hz slow exhausted heave
        const headSway = Math.sin(agonyElapsed * 1.15 + phaseSeed * 1.4) * 0.16;

        // Bend knees and hips smoothly so knees reach ground while torso stays briefly propped before collapsing
        setJointMotor('thighL_shinL', PhysicsConstraintAxis.ANGULAR_X, 1.48 * kneeSlump, legHoldForce);
        setJointMotor('thighR_shinR', PhysicsConstraintAxis.ANGULAR_X, 1.42 * kneeSlump, legHoldForce);
        setJointMotor('pelvis_thighL', PhysicsConstraintAxis.ANGULAR_X, 0.48 * kneeSlump, legHoldForce * 0.85);
        setJointMotor('pelvis_thighR', PhysicsConstraintAxis.ANGULAR_X, 0.44 * kneeSlump, legHoldForce * 0.85);

        // Spine pitches forward as if clutching chest/abdomen or bracing toward ground
        const torsoCurl = (agonyType === 'abdomen' ? 0.42 : 0.30) + breathWave * 0.08 * fadeOut;
        setJointMotor('pelvis_abdomen', PhysicsConstraintAxis.ANGULAR_X, torsoCurl * 0.55, softForce);
        setJointMotor('abdomen_chest', PhysicsConstraintAxis.ANGULAR_X, torsoCurl * 0.55, softForce);
        setJointMotor('neck_head', PhysicsConstraintAxis.ANGULAR_X, 0.24 - breathWave * 0.08 * fadeOut, limbForce * 0.7);
        setJointMotor('neck_head', PhysicsConstraintAxis.ANGULAR_Y, headSway * fadeOut, limbForce * 0.6);

        // Arms: one arm reaches toward floor to brace while the other weakly folds near chest/wound
        const reachAngle = 0.82 + breathWave * 0.10;
        setJointMotor('chest_upperArmL', PhysicsConstraintAxis.ANGULAR_X, 0.65 * fadeOut, limbForce);
        setJointMotor('upperArmL_forearmL', PhysicsConstraintAxis.ANGULAR_X, reachAngle, limbForce);
        setJointMotor('chest_upperArmR', PhysicsConstraintAxis.ANGULAR_X, 0.48 * fadeOut, limbForce * 0.85);
        setJointMotor('upperArmR_forearmR', PhysicsConstraintAxis.ANGULAR_X, 1.38 * fadeOut, limbForce * 0.85);
      } else if (mode === 'agony_crawling') {
        agonyAge += dtSub;
        stillnessTimer = 0;
        const fatigue = Math.max(0.55, Math.min(1.0, agonyHpFrac));
        const crawlRamp = Math.min(1, Math.max(0, (agonyAge - 0.18) / 0.42));
        const armF = 11.5 * fatigue;
        const torsoF = 12.0 * fatigue;

        // Keep legs trailing low and weak behind while chest stays slightly propped
        setJointMotor('pelvis_thighL', PhysicsConstraintAxis.ANGULAR_X, 0.10, armF * 0.45);
        setJointMotor('pelvis_thighR', PhysicsConstraintAxis.ANGULAR_X, 0.08, armF * 0.45);
        setJointMotor('thighL_shinL', PhysicsConstraintAxis.ANGULAR_X, 0.28, armF * 0.42);
        setJointMotor('thighR_shinR', PhysicsConstraintAxis.ANGULAR_X, 0.22, armF * 0.42);
        setJointMotor('abdomen_chest', PhysicsConstraintAxis.ANGULAR_X, -0.24, torsoF);
        setJointMotor('neck_head', PhysicsConstraintAxis.ANGULAR_X, -0.34, armF * 0.65);

        // Alternating reach-and-pull arm cycle
        const sinL = Math.sin(agonyCrawlPhase);
        const sinR = Math.sin(agonyCrawlPhase + Math.PI);
        setJointMotor('chest_upperArmL', PhysicsConstraintAxis.ANGULAR_X, 0.86 + sinL * 0.62, armF);
        setJointMotor('upperArmL_forearmL', PhysicsConstraintAxis.ANGULAR_X, 0.92 - sinL * 0.42, armF);
        setJointMotor('chest_upperArmR', PhysicsConstraintAxis.ANGULAR_X, 0.86 + sinR * 0.62, armF);
        setJointMotor('upperArmR_forearmR', PhysicsConstraintAxis.ANGULAR_X, 0.92 - sinR * 0.42, armF);

        // Gentle fallback crawl traction (clamped so speed stays realistic even if used directly)
        const chestBody = partBodies.get('chest');
        const pelvisBody = partBodies.get('pelvis');
        const stroke = Math.max(0, Math.abs(Math.cos(agonyCrawlPhase)));
        const curChestSpd = chestBody ? Math.hypot(chestBody.getLinearVelocity().x, chestBody.getLinearVelocity().z) : 0;
        const speedGate = curChestSpd < 0.35 ? 1 - curChestSpd / 0.35 : 0;
        const pullForce = (65 + 95 * stroke) * fatigue * crawlRamp * speedGate;
        if (chestBody) {
          const chestPt = partNodes.get('chest')?.absolutePosition ?? partNodes.get('chest')?.position ?? Vector3.Zero();
          chestBody.applyForce(
            new Vector3(agonyCrawlDirX * (pullForce * 0.64), 0, agonyCrawlDirZ * (pullForce * 0.64)),
            chestPt
          );
        }
        if (pelvisBody) {
          const pelvisPt = partNodes.get('pelvis')?.absolutePosition ?? partNodes.get('pelvis')?.position ?? Vector3.Zero();
          pelvisBody.applyForce(
            new Vector3(agonyCrawlDirX * (pullForce * 0.36), 0, agonyCrawlDirZ * (pullForce * 0.36)),
            pelvisPt
          );
        }
      } else {
        // Pure passive dead ragdoll: evaluate stillness for sleep optimization
        const pelv = partBodies.get('pelvis');
        const chest = partBodies.get('chest');
        const head = partBodies.get('head');
        if (pelv && chest) {
          const pv = pelv.getLinearVelocity();
          const cv = chest.getLinearVelocity();
          const pa = pelv.getAngularVelocity();
          const ca = chest.getAngularVelocity();
          const hv = head ? head.getLinearVelocity() : Vector3.Zero();
          const maxLin = Math.max(pv.length(), cv.length(), hv.length());
          const maxAng = Math.max(pa.length(), ca.length());
          if (agonyAge > 0.35 || modeTransitionBlend > 0.45) {
            if (maxLin < 0.085 && maxAng < 0.22) {
              stillnessTimer += dtSub;
              if (stillnessTimer >= 0.60) {
                isSleeping = true;
                // Dampen residual micro-velocities cleanly so corpse rests rock-solid
                partBodies.forEach((b) => {
                  b.setLinearVelocity(Vector3.Zero());
                  b.setAngularVelocity(Vector3.Zero());
                });
              }
            } else {
              stillnessTimer = 0;
            }
          }
        }
      }
    };

    const applyImpulse = (part: RagdollBodyPart | null, worldPoint: Vector3, impulse: Vector3) => {
      if (disposed) return;
      wake();
      const target = partBodies.get(part ?? 'chest') ?? partBodies.get('pelvis');
      if (target) {
        // Guard against extreme impulse magnitudes
        const mag = impulse.length();
        const capped = mag > 22 ? impulse.scale(22 / mag) : impulse;
        target.applyImpulse(capped, worldPoint);
      }
    };

    const getPelvisWorldPos = (out = new Vector3()): Vector3 => {
      const pn = partNodes.get('pelvis');
      if (pn) out.copyFrom(pn.position);
      return out;
    };

    const getHeadWorldPos = (out = new Vector3()): Vector3 => {
      const hn = partNodes.get('head') ?? partNodes.get('chest') ?? partNodes.get('pelvis');
      if (hn) out.copyFrom(hn.position);
      return out;
    };

    const getPartBody = (part: RagdollBodyPart): PhysicsBody | null => {
      return partBodies.get(part) ?? null;
    };

    const getMaxSpeed = (): number => {
      let m = 0;
      partBodies.forEach((b) => {
        const s = b.getLinearVelocity().length();
        if (s > m) m = s;
      });
      return m;
    };

    const getJointAngles = (): Record<string, { x: number; y: number; z: number }> => {
      const out: Record<string, { x: number; y: number; z: number }> = {};
      jointsByName.forEach((entry, name) => {
        if (entry.severed) return;
        const pNode = partNodes.get(entry.def.parent);
        const cNode = partNodes.get(entry.def.child);
        if (!pNode?.rotationQuaternion || !cNode?.rotationQuaternion) return;
        const pAx = rotateVecByQuat(pNode.rotationQuaternion, entry.def.axisParentLocal).normalize();
        const pPerp = rotateVecByQuat(pNode.rotationQuaternion, entry.def.perpParentLocal).normalize();
        const pCross = Vector3.Cross(pAx, pPerp).normalize();
        const cAx = rotateVecByQuat(cNode.rotationQuaternion, entry.def.axisChildLocal).normalize();
        const cPerp = rotateVecByQuat(cNode.rotationQuaternion, entry.def.perpChildLocal).normalize();
        const cCross = Vector3.Cross(cAx, cPerp).normalize();
        // Relative rotation matrix from parent joint frame to child joint frame
        const mP = Matrix.FromValues(
          pAx.x, pAx.y, pAx.z, 0,
          pPerp.x, pPerp.y, pPerp.z, 0,
          pCross.x, pCross.y, pCross.z, 0,
          0, 0, 0, 1
        );
        const mC = Matrix.FromValues(
          cAx.x, cAx.y, cAx.z, 0,
          cPerp.x, cPerp.y, cPerp.z, 0,
          cCross.x, cCross.y, cCross.z, 0,
          0, 0, 0, 1
        );
        const rel = mC.multiply(Matrix.Invert(mP));
        const qRel = Quaternion.FromRotationMatrix(rel);
        const eul = qRel.toEulerAngles();
        out[name] = { x: eul.x, y: eul.y, z: eul.z };
      });
      return out;
    };

    const writePoseToRig = (basePivotPos: Vector3, basePivotRot: Quaternion) => {
      if (disposed) return;
      const pelvNode = partNodes.get('pelvis');
      if (!pelvNode || !pelvNode.rotationQuaternion) return;

      // Reset root/pivot cleanly around pelvis so skeleton bones sit directly at rigid body world coordinates
      const pelvDef = cal.parts.pelvis;
      const hipsTargetWorldPos = pelvNode.position.subtract(
        rotateVecByQuat(pelvNode.rotationQuaternion, pelvDef.localMidOffset)
      );

      nodes.root.position.set(pelvNode.position.x, pelvNode.position.y - 0.14, pelvNode.position.z);
      if (!nodes.root.rotationQuaternion) nodes.root.rotationQuaternion = new Quaternion();
      nodes.root.rotationQuaternion.set(0, 0, 0, 1);

      nodes.pivot.position.copyFrom(basePivotPos);
      if (!nodes.pivot.rotationQuaternion) nodes.pivot.rotationQuaternion = new Quaternion();
      nodes.pivot.rotationQuaternion.copyFrom(basePivotRot);
      nodes.root.computeWorldMatrix(true);

      // Place hips translation accurately in parent local space
      if (nodes.hips) {
        const hipsParent = nodes.hips.parent as TransformNode | null;
        if (hipsParent) {
          hipsParent.computeWorldMatrix(true);
          const invParentWM = Matrix.Invert(hipsParent.getWorldMatrix());
          Vector3.TransformCoordinatesToRef(hipsTargetWorldPos, invParentWM, nodes.hips.position);
        } else {
          nodes.hips.position.copyFrom(hipsTargetWorldPos);
        }
      }

      // Write bone rotations strictly top-down (parent world matrix recomputed before each child!)
      for (let i = 0; i < PART_LIST.length; i++) {
        const partName = PART_LIST[i];
        const def = cal.parts[partName];
        const node = nodes[def.nodeKey];
        const bodyNode = partNodes.get(partName);
        if (!node || !bodyNode?.rotationQuaternion) continue;

        // Recompute any intermediate parent (such as clavicle between chest and upperArm)
        const parentNode = node.parent as TransformNode | null;
        if (parentNode) {
          parentNode.computeWorldMatrix(false);
        }
        const targetBoneQ = bodyNode.rotationQuaternion.multiply(def.boneOffsetFromBody).normalize();
        writeBoneWorldRotation(node, targetBoneQ, def.boneMirrored);
      }
      nodes.root.computeWorldMatrix(true);
    };

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      activeRagdolls.delete(handle);
      jointsByName.forEach((j) => {
        j.constraint.dispose();
      });
      jointsByName.clear();
      partBodies.forEach((b) => b.dispose());
      partShapes.forEach((s) => s.dispose());
      partNodes.forEach((n) => n.dispose());
      partBodies.clear();
      partShapes.clear();
      partNodes.clear();
    };

    const handle: InternalRagdoll = {
      id,
      createdSeq: id,
      get isSleeping() {
        return isSleeping;
      },
      setMode,
      setAgonyDrive,
      applySeveredParts,
      applyImpulse,
      wake,
      getPelvisWorldPos,
      getHeadWorldPos,
      getPartBody,
      getMaxSpeed,
      getJointAngles,
      writePoseToRig,
      stepInternal,
      dispose,
    };

    activeRagdolls.add(handle);
    return handle;
  };

  const disposeAllRagdolls = () => {
    const list = Array.from(activeRagdolls);
    for (let i = 0; i < list.length; i++) {
      list[i].dispose();
    }
    activeRagdolls.clear();
  };

  const dispose = () => {
    disposeAllRagdolls();
    treeBody?.dispose();
    treeContainer?.dispose();
    for (const s of treeShapes) s.dispose();
    treeNode?.dispose();
    treeShapes = [];
    for (let i = 0; i < worldDisposables.length; i++) {
      worldDisposables[i].dispose();
    }
    worldDisposables.length = 0;
    physicsEngine.dispose();
  };

  return {
    ready: true,
    stepPhysics,
    syncDynamicTrees,
    createRagdoll,
    capturePreDeathSnapshot,
    getActiveCount: () => activeRagdolls.size,
    getSleepingCount: () => {
      let c = 0;
      activeRagdolls.forEach((r) => {
        if (r.isSleeping) c++;
      });
      return c;
    },
    disposeAllRagdolls,
    dispose,
  };
}
