import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  Quaternion,
  Scene,
  StandardMaterial,
  TransformNode,
  UniversalCamera,
  Vector3,
} from '@babylonjs/core';
import type { ProceduralAudio } from '../audio/proceduralAudio';
import type { PlayerBodyState } from './playerController';
import type { ColliderBox, TrenchWorld } from './trenchWorld';

const MAX_GRENADES = 3;
const FUSE_DURATION_SEC = 4.5;
const GROUND_FUSE_SEC = 2.0;
const BLAST_RADIUS_M = 9.0;
const BLAST_MAX_DAMAGE = 185;
const ENEMY_ALERT_RADIUS_M = 9.5;
const MAX_GROUND_PINS = 24;
const MAX_CRATERS = 16;

interface DroppedPiece {
  mesh: TransformNode;
  vel: Vector3;
  angVel: Vector3;
  age: number;
  maxAge: number;
  resting: boolean;
  bouncedOnce: boolean;
  kind: 'pin' | 'spoon';
}

interface ActiveGrenade {
  root: TransformNode;
  sparkMesh: Mesh;
  pos: Vector3;
  vel: Vector3;
  angVel: Vector3;
  fuseLeft: number;
  alertedBots: boolean;
  alertCheckAccum: number;
  smokeAccum: number;
  resting: boolean;
  bounceCount: number;
  hitGround: boolean;
}

interface SmokePuff {
  mesh: Mesh;
  mat: StandardMaterial;
  vel: Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  baseAlpha: number;
}

interface DebrisChunk {
  mesh: Mesh;
  vel: Vector3;
  angVel: Vector3;
  age: number;
  maxAge: number;
}

interface FlashEffect {
  core: Mesh;
  coreMat: StandardMaterial;
  ring: Mesh;
  ringMat: StandardMaterial;
  light: PointLight;
  age: number;
  maxAge: number;
}

export interface GrenadeSystemCallbacks {
  onEnemyGrenadeAlert: (gx: number, gy: number, gz: number, radiusM: number) => boolean;
  onExplode: (bx: number, by: number, bz: number, radiusM: number, maxDamage: number) => void;
  onPlayerBlast: (bx: number, by: number, bz: number, damage: number, impulsePower: number) => void;
  onThrowPoseUpdate?: (
    pose: {
      timeSec: number;
      pinPullFrac: number;
      pinDropped: boolean;
      grenadeReleased: boolean;
    } | null
  ) => void;
  getPalmAttach?: (outPos: Vector3, outFwd: Vector3, outUp: Vector3) => boolean;
}

export interface GrenadeSystemHandle {
  tryThrowGrenade: () => boolean;
  getGrenadeCount: () => number;
  isThrowing: () => boolean;
  setMaxSmokePuffs?: (count: number) => void;
  reset: () => void;
  refill: (count?: number) => void;
  update: (dt: number, camera: UniversalCamera, bodyState: PlayerBodyState) => void;
  dispose: () => void;
}

function createScorchTexture(scene: Scene): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('grenadeScorchTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);
  const c = size * 0.5;
  const grad = ctx.createRadialGradient(c, c, 4, c, c, c);
  grad.addColorStop(0.0, 'rgba(10, 8, 7, 0.94)');
  grad.addColorStop(0.32, 'rgba(20, 17, 14, 0.82)');
  grad.addColorStop(0.62, 'rgba(34, 28, 22, 0.42)');
  grad.addColorStop(1.0, 'rgba(34, 28, 22, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fill();

  // Radial soot streaks
  for (let i = 0; i < 26; i++) {
    const ang = (i / 26) * Math.PI * 2 + (Math.random() - 0.5) * 0.18;
    const len = c * (0.45 + Math.random() * 0.48);
    ctx.strokeStyle = `rgba(12, 10, 8, ${0.18 + Math.random() * 0.25})`;
    ctx.lineWidth = 4 + Math.random() * 10;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(ang) * 14, c + Math.sin(ang) * 14);
    ctx.lineTo(c + Math.cos(ang) * len, c + Math.sin(ang) * len);
    ctx.stroke();
  }
  tex.hasAlpha = true;
  tex.update(false);
  return tex;
}

function createSmokePuffTexture(scene: Scene): DynamicTexture {
  const size = 128;
  const tex = new DynamicTexture('grenadeSmokeTex', { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, size, size);
  const c = size * 0.5;
  const grad = ctx.createRadialGradient(c, c, 4, c, c, c);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.42, 'rgba(215,212,206,0.72)');
  grad.addColorStop(0.75, 'rgba(130,126,120,0.28)');
  grad.addColorStop(1.0, 'rgba(90,88,84,0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c, 0, Math.PI * 2);
  ctx.fill();
  tex.hasAlpha = true;
  tex.update(false);
  return tex;
}

export function createGrenadeSystem(
  scene: Scene,
  world: TrenchWorld,
  audio: ProceduralAudio,
  callbacks: GrenadeSystemCallbacks
): GrenadeSystemHandle {
  // Shared realistic materials
  const bodyMat = new PBRMaterial('grenadeBodyMat', scene);
  bodyMat.albedoColor = new Color3(0.24, 0.27, 0.17); // matte olive-drab cast iron
  bodyMat.metallic = 0.25;
  bodyMat.roughness = 0.72;

  const bandMat = new PBRMaterial('grenadeBandMat', scene);
  bandMat.albedoColor = new Color3(0.78, 0.64, 0.18); // yellow HE frag identification stripe
  bandMat.metallic = 0.12;
  bandMat.roughness = 0.62;

  const steelMat = new PBRMaterial('grenadeSteelMat', scene);
  steelMat.albedoColor = new Color3(0.68, 0.71, 0.74); // bare steel pin/ring/fuze
  steelMat.metallic = 0.88;
  steelMat.roughness = 0.30;

  const spoonMat = new PBRMaterial('grenadeSpoonMat', scene);
  spoonMat.albedoColor = new Color3(0.32, 0.35, 0.26); // dark parkerized steel lever
  spoonMat.metallic = 0.62;
  spoonMat.roughness = 0.44;

  const sparkMat = new StandardMaterial('grenadeSparkMat', scene);
  sparkMat.emissiveColor = new Color3(1.0, 0.68, 0.22);
  sparkMat.disableLighting = true;

  const debrisMat = new PBRMaterial('grenadeDebrisMat', scene);
  debrisMat.albedoColor = new Color3(0.28, 0.24, 0.19);
  debrisMat.metallic = 0.05;
  debrisMat.roughness = 0.94;

  const scorchTex = createScorchTexture(scene);
  const scorchMat = new StandardMaterial('grenadeScorchMat', scene);
  scorchMat.diffuseTexture = scorchTex;
  scorchMat.opacityTexture = scorchTex;
  scorchMat.useAlphaFromDiffuseTexture = true;
  scorchMat.roughness = 1;
  scorchMat.specularColor = Color3.Black();
  scorchMat.zOffset = -2;

  const smokeTex = createSmokePuffTexture(scene);

  // Cap maxSimultaneousLights on grenade PBR materials for fast shaders
  bodyMat.maxSimultaneousLights = 5;
  bandMat.maxSimultaneousLights = 5;
  steelMat.maxSimultaneousLights = 5;
  spoonMat.maxSimultaneousLights = 5;
  debrisMat.maxSimultaneousLights = 4;

  // Pre-allocated pooled blast light + fireball + shockwave ring (zero runtime PointLight shader recompiles!)
  const pooledBlastLight = new PointLight('gBlastLightPool', new Vector3(0, -900, 0), scene);
  pooledBlastLight.diffuse = new Color3(1.0, 0.66, 0.26);
  pooledBlastLight.specular = new Color3(1.0, 0.55, 0.2);
  pooledBlastLight.intensity = 0;
  pooledBlastLight.range = 28;
  pooledBlastLight.setEnabled(true);

  const pooledCoreMat = new StandardMaterial('gBlastCoreMatPool', scene);
  pooledCoreMat.emissiveColor = new Color3(1.0, 0.72, 0.25);
  pooledCoreMat.alpha = 0;
  pooledCoreMat.disableLighting = true;
  const pooledCoreMesh = MeshBuilder.CreateSphere('gBlastCorePool', { diameter: 1.0, segments: 10 }, scene);
  pooledCoreMesh.material = pooledCoreMat;
  pooledCoreMesh.isPickable = false;
  pooledCoreMesh.setEnabled(false);

  const pooledRingMat = new StandardMaterial('gBlastRingMatPool', scene);
  pooledRingMat.emissiveColor = new Color3(0.86, 0.76, 0.58);
  pooledRingMat.alpha = 0;
  pooledRingMat.disableLighting = true;
  const pooledRingMesh = MeshBuilder.CreateTorus(
    'gBlastRingPool',
    { diameter: 1.0, thickness: 0.22, tessellation: 22 },
    scene
  );
  pooledRingMesh.material = pooledRingMat;
  pooledRingMesh.isPickable = false;
  pooledRingMesh.setEnabled(false);

  const smokePool: Array<{ mesh: Mesh; mat: StandardMaterial }> = [];
  const debrisPool: Mesh[] = [];
  let maxSmokePuffs = 48;

  // Build detailed procedural M67 frag grenade hierarchy
  const buildGrenadeBody = (namePrefix: string, includePinAndSpoon: boolean) => {
    const root = new TransformNode(`${namePrefix}_root`, scene);

    const sphere = MeshBuilder.CreateSphere(
      `${namePrefix}_body`,
      { diameterX: 0.068, diameterY: 0.078, diameterZ: 0.068, segments: 12 },
      scene
    );
    sphere.material = bodyMat;
    sphere.parent = root;

    // Painted fragmentation band
    const band = MeshBuilder.CreateTorus(
      `${namePrefix}_band`,
      { diameter: 0.067, thickness: 0.006, tessellation: 14 },
      scene
    );
    band.position.y = 0.012;
    band.material = bandMat;
    band.parent = root;

    // Subtle cast-iron waffle ribs
    const ribA = MeshBuilder.CreateTorus(
      `${namePrefix}_ribA`,
      { diameter: 0.068, thickness: 0.0035, tessellation: 12 },
      scene
    );
    ribA.position.y = -0.008;
    ribA.material = bodyMat;
    ribA.parent = root;

    // Fuze collar neck
    const collar = MeshBuilder.CreateCylinder(
      `${namePrefix}_collar`,
      { height: 0.026, diameterTop: 0.024, diameterBottom: 0.030, tessellation: 10 },
      scene
    );
    collar.position.y = 0.044;
    collar.material = steelMat;
    collar.parent = root;

    // Striker block housing
    const block = MeshBuilder.CreateBox(
      `${namePrefix}_block`,
      { width: 0.022, height: 0.018, depth: 0.028 },
      scene
    );
    block.position.set(0, 0.058, 0.004);
    block.material = spoonMat;
    block.parent = root;

    let spoonNode: TransformNode | null = null;
    let pinNode: TransformNode | null = null;

    if (includePinAndSpoon) {
      spoonNode = new TransformNode(`${namePrefix}_spoon`, scene);
      spoonNode.position.set(0, 0.062, 0.018);
      spoonNode.parent = root;

      const spoonTop = MeshBuilder.CreateBox(
        `${namePrefix}_spoonTop`,
        { width: 0.018, height: 0.004, depth: 0.030 },
        scene
      );
      spoonTop.position.set(0, 0.001, -0.012);
      spoonTop.material = spoonMat;
      spoonTop.parent = spoonNode;

      const spoonCurve = MeshBuilder.CreateBox(
        `${namePrefix}_spoonSide`,
        { width: 0.017, height: 0.072, depth: 0.004 },
        scene
      );
      spoonCurve.position.set(0, -0.033, 0.018);
      spoonCurve.rotation.x = -0.26;
      spoonCurve.material = spoonMat;
      spoonCurve.parent = spoonNode;

      pinNode = buildPinRingMesh(`${namePrefix}_pin`);
      pinNode.position.set(-0.012, 0.056, 0.004);
      pinNode.parent = root;
    }

    return { root, spoonNode, pinNode };
  };

  const buildPinRingMesh = (name: string): TransformNode => {
    const node = new TransformNode(name, scene);
    // Cotter pin shaft
    const shaft = MeshBuilder.CreateCylinder(
      `${name}_shaft`,
      { height: 0.034, diameter: 0.0032, tessellation: 6 },
      scene
    );
    shaft.rotation.z = Math.PI * 0.5;
    shaft.position.set(0.010, 0, 0);
    shaft.material = steelMat;
    shaft.parent = node;

    // Pull ring
    const ring = MeshBuilder.CreateTorus(
      `${name}_ring`,
      { diameter: 0.028, thickness: 0.0036, tessellation: 14 },
      scene
    );
    ring.position.set(-0.014, -0.002, 0);
    ring.rotation.x = Math.PI * 0.5;
    ring.material = steelMat;
    ring.parent = node;

    return node;
  };

  const buildSpoonOnlyMesh = (name: string): TransformNode => {
    const node = new TransformNode(name, scene);
    const bar = MeshBuilder.CreateBox(
      `${name}_bar`,
      { width: 0.017, height: 0.070, depth: 0.004 },
      scene
    );
    bar.material = spoonMat;
    bar.parent = node;
    const lip = MeshBuilder.CreateBox(
      `${name}_lip`,
      { width: 0.018, height: 0.004, depth: 0.026 },
      scene
    );
    lip.position.set(0, 0.033, -0.012);
    lip.material = spoonMat;
    lip.parent = node;
    return node;
  };

  // First-person grenade viewmodel (positioned directly inside the real gloved soldier palm from soldierSystem)
  const vmRoot = new TransformNode('grenadeViewmodelRoot', scene);
  vmRoot.setEnabled(false);
  const vmGrenade = buildGrenadeBody('vmGrenade', true);
  vmGrenade.root.parent = vmRoot;

  // State
  let grenadesLeft = MAX_GRENADES;
  let throwAnimActive = false;
  let throwAnimTime = 0;
  let pinSoundPlayed = false;
  let pinDropped = false;
  let grenadeReleased = false;

  const activeGrenades: ActiveGrenade[] = [];
  const droppedPieces: DroppedPiece[] = [];
  const smokePuffs: SmokePuff[] = [];
  const debrisChunks: DebrisChunk[] = [];
  const flashEffects: FlashEffect[] = [];
  const craters: Mesh[] = [];
  const collQueryBuf: ColliderBox[] = [];
  const _tmpFwd = new Vector3();
  const _tmpRight = new Vector3();
  const _tmpUp = new Vector3();
  const _tmpPos = new Vector3();
  const _tmpNext = new Vector3();
  const _palmPos = new Vector3();
  const _palmFwd = new Vector3();
  const _palmUp = new Vector3();

  const spawnGroundPin = (worldPos: Vector3, throwDir: Vector3, rightDir: Vector3) => {
    const pinMesh = buildPinRingMesh(`droppedPin_${performance.now()}`);
    pinMesh.position.copyFrom(worldPos);
    pinMesh.rotation.set(Math.random() * 0.4, Math.random() * Math.PI * 2, Math.random() * 0.5);
    const vel = new Vector3(
      -rightDir.x * (0.95 + Math.random() * 0.45) + throwDir.x * 0.25,
      -0.35 + Math.random() * 0.45,
      -rightDir.z * (0.95 + Math.random() * 0.45) + throwDir.z * 0.25
    );
    droppedPieces.push({
      mesh: pinMesh,
      vel,
      angVel: new Vector3(7 + Math.random() * 5, 4 + Math.random() * 4, 8 + Math.random() * 5),
      age: 0,
      maxAge: 65,
      resting: false,
      bouncedOnce: false,
      kind: 'pin',
    });
    // Keep pool bounded
    let pinCount = 0;
    for (let i = 0; i < droppedPieces.length; i++) {
      if (droppedPieces[i].kind === 'pin') pinCount++;
    }
    if (pinCount > MAX_GROUND_PINS) {
      const idx = droppedPieces.findIndex((p) => p.kind === 'pin');
      if (idx >= 0) {
        droppedPieces[idx].mesh.dispose();
        droppedPieces.splice(idx, 1);
      }
    }
  };

  const spawnFlyingSpoon = (worldPos: Vector3, throwDir: Vector3, rightDir: Vector3) => {
    const spoonMesh = buildSpoonOnlyMesh(`droppedSpoon_${performance.now()}`);
    spoonMesh.position.copyFrom(worldPos);
    const vel = new Vector3(
      rightDir.x * (1.8 + Math.random() * 0.9) + throwDir.x * 1.4,
      1.6 + Math.random() * 0.9,
      rightDir.z * (1.8 + Math.random() * 0.9) + throwDir.z * 1.4
    );
    droppedPieces.push({
      mesh: spoonMesh,
      vel,
      angVel: new Vector3(14 + Math.random() * 8, 9 + Math.random() * 6, -12),
      age: 0,
      maxAge: 45,
      resting: false,
      bouncedOnce: false,
      kind: 'spoon',
    });
  };

  const acquireSmokePuff = (): { mesh: Mesh; mat: StandardMaterial } => {
    const recycled = smokePool.pop();
    if (recycled) {
      recycled.mesh.setEnabled(true);
      return recycled;
    }
    const mesh = MeshBuilder.CreatePlane('gSmoke', { size: 1.0 }, scene);
    mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    mesh.isPickable = false;
    const mat = new StandardMaterial('gSmokeMat', scene);
    mat.diffuseTexture = smokeTex;
    mat.opacityTexture = smokeTex;
    mat.useAlphaFromDiffuseTexture = true;
    mat.specularColor = Color3.Black();
    mat.disableLighting = true;
    mesh.material = mat;
    return { mesh, mat };
  };

  const releaseSmokePuff = (s: { mesh: Mesh; mat: StandardMaterial }) => {
    s.mesh.setEnabled(false);
    smokePool.push(s);
  };

  const acquireDebrisChunk = (sz: number): Mesh => {
    let mesh = debrisPool.pop();
    if (!mesh) {
      mesh = MeshBuilder.CreateBox('gDebris', { width: 1, height: 0.7, depth: 1.2 }, scene);
      mesh.material = debrisMat;
      mesh.isPickable = false;
    } else {
      mesh.setEnabled(true);
    }
    mesh.scaling.setAll(sz);
    return mesh;
  };

  const releaseDebrisChunk = (mesh: Mesh) => {
    mesh.setEnabled(false);
    debrisPool.push(mesh);
  };

  const spawnSmokePuff = (
    pos: Vector3,
    vel: Vector3,
    startScale: number,
    endScale: number,
    maxAge: number,
    baseAlpha: number,
    tone: number
  ) => {
    while (smokePuffs.length >= maxSmokePuffs) {
      const old = smokePuffs.shift()!;
      releaseSmokePuff(old);
    }
    const { mesh, mat } = acquireSmokePuff();
    mesh.position.copyFrom(pos);
    mesh.scaling.setAll(startScale);
    mat.diffuseColor.set(tone, tone * 0.97, tone * 0.92);
    mat.emissiveColor.set(tone * 0.16, tone * 0.14, tone * 0.12);
    mat.alpha = baseAlpha;

    smokePuffs.push({ mesh, mat, vel, age: 0, maxAge, startScale, endScale, baseAlpha });
  };

  const spawnScorchCrater = (bx: number, bz: number) => {
    const gy = world.getGroundHeight(bx, bz);
    if (craters.length >= MAX_CRATERS) {
      const oldest = craters.shift()!;
      oldest.dispose();
    }
    const disc = MeshBuilder.CreateDisc(
      `scorch_${performance.now()}`,
      { radius: 2.15 + Math.random() * 0.45, tessellation: 18 },
      scene
    );
    disc.rotation.x = Math.PI * 0.5;
    disc.rotation.y = Math.random() * Math.PI * 2;
    disc.position.set(bx, gy + 0.025, bz);
    disc.material = scorchMat;
    disc.isPickable = false;
    craters.push(disc);
  };

  const detonate = (g: ActiveGrenade, cameraPos: Vector3) => {
    const bx = g.pos.x;
    const by = g.pos.y;
    const bz = g.pos.z;

    g.root.dispose();

    const distToPlayer = Math.hypot(bx - cameraPos.x, by - cameraPos.y, bz - cameraPos.z);
    const occluded =
      distToPlayer > 1.2 &&
      world.raycast(
        cameraPos,
        new Vector3(
          (bx - cameraPos.x) / distToPlayer,
          (by - cameraPos.y) / distToPlayer,
          (bz - cameraPos.z) / distToPlayer
        ),
        distToPlayer - 0.35
      ) !== null;

    // 1. Uploaded realistic explosion audio in 8D binaural + sub shockwave + concussion ring
    audio.playGrenadeExplosion({ x: bx, y: by, z: bz }, distToPlayer, occluded);

    // 2. Fireball flash + expanding ground pressure ring + pooled PointLight (zero shader recompile!)
    pooledCoreMat.alpha = 0.96;
    pooledCoreMesh.position.set(bx, by + 0.25, bz);
    pooledCoreMesh.scaling.setAll(0.6);
    pooledCoreMesh.setEnabled(true);

    pooledRingMat.alpha = 0.55;
    pooledRingMesh.position.set(bx, world.getGroundHeight(bx, bz) + 0.14, bz);
    pooledRingMesh.scaling.set(0.8, 0.25, 0.8);
    pooledRingMesh.setEnabled(true);

    pooledBlastLight.position.set(bx, by + 0.85, bz);
    pooledBlastLight.intensity = 115;

    flashEffects.length = 0;
    flashEffects.push({
      core: pooledCoreMesh,
      coreMat: pooledCoreMat,
      ring: pooledRingMesh,
      ringMat: pooledRingMat,
      light: pooledBlastLight,
      age: 0,
      maxAge: 0.34,
    });

    // 3. Dense rising dark smoke plume (11 billowing puffs)
    for (let i = 0; i < 11; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.random() * 1.1;
      const sPos = new Vector3(
        bx + Math.cos(ang) * rad,
        by + 0.2 + Math.random() * 0.7,
        bz + Math.sin(ang) * rad
      );
      const sVel = new Vector3(
        Math.cos(ang) * (0.9 + Math.random() * 2.1),
        2.1 + Math.random() * 3.1,
        Math.sin(ang) * (0.9 + Math.random() * 2.1)
      );
      const isDark = i < 7;
      spawnSmokePuff(
        sPos,
        sVel,
        0.95 + Math.random() * 0.7,
        3.6 + Math.random() * 2.6,
        2.8 + Math.random() * 2.1,
        isDark ? 0.82 : 0.55,
        isDark ? 0.16 + Math.random() * 0.12 : 0.42 + Math.random() * 0.14
      );
    }

    // 4. Pooled physical dirt / concrete / shrapnel debris chunks
    for (let i = 0; i < 16; i++) {
      if (debrisChunks.length >= 48) {
        const old = debrisChunks.shift()!;
        releaseDebrisChunk(old.mesh);
      }
      const sz = 0.05 + Math.random() * 0.11;
      const chunk = acquireDebrisChunk(sz);
      chunk.position.set(bx, by + 0.18, bz);
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * 9.5;
      debrisChunks.push({
        mesh: chunk,
        vel: new Vector3(Math.cos(ang) * spd, 4.2 + Math.random() * 7.5, Math.sin(ang) * spd),
        angVel: new Vector3((Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18, (Math.random() - 0.5) * 18),
        age: 0,
        maxAge: 1.6 + Math.random() * 1.4,
      });
    }

    // 5. Persistent ground scorch crater decal
    spawnScorchCrater(bx, bz);

    // 6. Damage + Havok ragdoll launch on bots
    callbacks.onExplode(bx, by, bz, BLAST_RADIUS_M, BLAST_MAX_DAMAGE);

    // 7. Player blast camera shake, knockback & splash damage
    if (distToPlayer < BLAST_RADIUS_M * 1.6) {
      const shakePower = Math.max(0.18, 1.0 - distToPlayer / (BLAST_RADIUS_M * 1.6));
      let dmg = 0;
      if (distToPlayer < BLAST_RADIUS_M) {
        const falloff = 1 - distToPlayer / BLAST_RADIUS_M;
        dmg = Math.round(falloff * falloff * (occluded ? 48 : 118));
      }
      callbacks.onPlayerBlast(bx, by, bz, dmg, shakePower);
    }
  };

  const releaseGrenadeProjectile = (camera: UniversalCamera, bodyState: PlayerBodyState) => {
    camera.getDirectionToRef(Vector3.Forward(), _tmpFwd);
    camera.getDirectionToRef(Vector3.Right(), _tmpRight);
    camera.getDirectionToRef(Vector3.Up(), _tmpUp);
    _tmpFwd.normalize();
    _tmpRight.normalize();
    _tmpUp.normalize();

    const hasPalm = callbacks.getPalmAttach?.(_palmPos, _palmFwd, _palmUp) ?? false;
    const startPos = hasPalm
      ? _palmPos.clone().add(_tmpFwd.scale(0.14))
      : camera.position
          .add(_tmpFwd.scale(0.55))
          .add(_tmpRight.scale(0.22))
          .add(_tmpUp.scale(-0.08));

    const throwSpeed = 16.5;
    const playerVelX = bodyState.fwdSpeed * Math.sin(bodyState.yaw) + bodyState.strafeSpeed * Math.cos(bodyState.yaw);
    const playerVelZ = bodyState.fwdSpeed * Math.cos(bodyState.yaw) - bodyState.strafeSpeed * Math.sin(bodyState.yaw);
    const vel = new Vector3(
      _tmpFwd.x * throwSpeed + playerVelX * 0.45,
      _tmpFwd.y * throwSpeed + 3.2,
      _tmpFwd.z * throwSpeed + playerVelZ * 0.45
    );

    const model = buildGrenadeBody(`liveGrenade_${performance.now()}`, false);
    model.root.position.copyFrom(startPos);
    model.root.rotationQuaternion = Quaternion.Identity();

    const sparkMesh = MeshBuilder.CreateSphere(
      'gSpark',
      { diameter: 0.022, segments: 6 },
      scene
    );
    sparkMesh.position.set(0, 0.068, 0);
    sparkMesh.material = sparkMat;
    sparkMesh.parent = model.root;

    activeGrenades.push({
      root: model.root,
      sparkMesh,
      pos: startPos.clone(),
      vel,
      angVel: new Vector3(11.5, 4.2, -6.5),
      fuseLeft: FUSE_DURATION_SEC,
      alertedBots: false,
      alertCheckAccum: 0,
      smokeAccum: 0,
      resting: false,
      bounceCount: 0,
      hitGround: false,
    });

    spawnFlyingSpoon(startPos, _tmpFwd, _tmpRight);
    audio.playGrenadeThrow(startPos);
  };

  const tryThrowGrenade = (): boolean => {
    if (throwAnimActive || grenadesLeft <= 0) return false;
    grenadesLeft -= 1;
    throwAnimActive = true;
    throwAnimTime = 0;
    pinSoundPlayed = false;
    pinDropped = false;
    grenadeReleased = false;
    if (vmGrenade.pinNode) {
      vmGrenade.pinNode.setEnabled(true);
      vmGrenade.pinNode.position.set(-0.012, 0.056, 0.004);
      vmGrenade.pinNode.rotation.set(0, 0, 0);
    }
    if (vmGrenade.spoonNode) {
      vmGrenade.spoonNode.setEnabled(true);
    }
    vmGrenade.root.setEnabled(true);
    vmRoot.setEnabled(true);
    callbacks.onThrowPoseUpdate?.({
      timeSec: 0,
      pinPullFrac: 0,
      pinDropped: false,
      grenadeReleased: false,
    });
    return true;
  };

  const reset = () => {
    grenadesLeft = MAX_GRENADES;
    throwAnimActive = false;
    throwAnimTime = 0;
    vmRoot.setEnabled(false);
    callbacks.onThrowPoseUpdate?.(null);
    for (const g of activeGrenades) g.root.dispose();
    activeGrenades.length = 0;
    for (const p of droppedPieces) p.mesh.dispose();
    droppedPieces.length = 0;
    for (const s of smokePuffs) {
      releaseSmokePuff(s);
    }
    smokePuffs.length = 0;
    for (const d of debrisChunks) releaseDebrisChunk(d.mesh);
    debrisChunks.length = 0;
    pooledCoreMesh.setEnabled(false);
    pooledRingMesh.setEnabled(false);
    pooledBlastLight.intensity = 0;
    pooledBlastLight.position.set(0, -900, 0);
    flashEffects.length = 0;
    for (const c of craters) c.dispose();
    craters.length = 0;
  };

  const update = (dt: number, camera: UniversalCamera, bodyState: PlayerBodyState) => {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    camera.getDirectionToRef(Vector3.Forward(), _tmpFwd);
    camera.getDirectionToRef(Vector3.Right(), _tmpRight);
    camera.getDirectionToRef(Vector3.Up(), _tmpUp);
    _tmpFwd.normalize();
    _tmpRight.normalize();
    _tmpUp.normalize();

    // 1. First-person pin-pull -> drop pin -> wind-up -> throw animation (driven by real gloved hands rig)
    if (throwAnimActive) {
      throwAnimTime += safeDt;
      if (bodyState.isDead) {
        throwAnimActive = false;
        vmRoot.setEnabled(false);
        callbacks.onThrowPoseUpdate?.(null);
      } else {
        const t = throwAnimTime;

        if (!pinSoundPlayed && t >= 0.08) {
          pinSoundPlayed = true;
          audio.playGrenadePinPull();
        }

        // Compute fallback camera-space position + pin pull fraction
        let ox = 0.14;
        let oy = -0.11;
        let oz = 0.34;
        let rx = 0.22;
        let ry = -0.25;
        let rz = 0.12;
        let pinPullFrac = 0;

        if (t < 0.22) {
          const u = t / 0.22;
          const s = u * u * (3 - 2 * u);
          ox = 0.26 - 0.14 * s;
          oy = -0.34 + 0.22 * s;
          oz = 0.24 + 0.10 * s;
          rx = 0.42 - 0.2 * s;
        } else if (t < 0.56) {
          const u = (t - 0.22) / 0.34;
          const pull = u < 0.42 ? u * 0.45 : 0.19 + Math.pow((u - 0.42) / 0.58, 1.35) * 0.81;
          const jitter = Math.sin(t * 78) * 0.003 * (1 - u * 0.5);
          ox = 0.12 + pull * 0.03 + jitter;
          oy = -0.12 + jitter;
          oz = 0.34;
          rx = 0.22 - pull * 0.10;
          rz = 0.12 + pull * 0.16;
          pinPullFrac = pull;
        } else if (t < 0.82) {
          if (!pinDropped) {
            pinDropped = true;
            if (vmGrenade.pinNode) vmGrenade.pinNode.setEnabled(false);
            const hasPalm = callbacks.getPalmAttach?.(_palmPos, _palmFwd, _palmUp) ?? false;
            const dropPos = hasPalm
              ? _palmPos.clone().add(_tmpRight.scale(-0.04))
              : camera.position
                  .add(_tmpFwd.scale(0.36))
                  .add(_tmpRight.scale(-0.04))
                  .add(_tmpUp.scale(-0.10));
            spawnGroundPin(dropPos, _tmpFwd, _tmpRight);
          }
          const u = (t - 0.56) / 0.26;
          const s = u * u * (3 - 2 * u);
          ox = 0.15 + 0.16 * s;
          oy = -0.12 + 0.19 * s;
          oz = 0.34 - 0.14 * s;
          rx = 0.12 - 0.54 * s;
          ry = -0.25 + 0.44 * s;
          rz = 0.28 - 0.38 * s;
        } else if (t < 1.36) {
          if (!grenadeReleased) {
            grenadeReleased = true;
            vmGrenade.root.setEnabled(false);
            releaseGrenadeProjectile(camera, bodyState);
          }
        } else {
          throwAnimActive = false;
          vmRoot.setEnabled(false);
          callbacks.onThrowPoseUpdate?.(null);
        }

        if (throwAnimActive) {
          callbacks.onThrowPoseUpdate?.({
            timeSec: t,
            pinPullFrac,
            pinDropped,
            grenadeReleased,
          });

          const hasPalm = callbacks.getPalmAttach?.(_palmPos, _palmFwd, _palmUp) ?? false;
          if (hasPalm) {
            vmRoot.position.copyFrom(_palmPos);
          } else {
            _tmpPos
              .copyFrom(camera.position)
              .addInPlace(_tmpRight.scale(ox))
              .addInPlace(_tmpUp.scale(oy))
              .addInPlace(_tmpFwd.scale(oz));
            vmRoot.position.copyFrom(_tmpPos);
          }
          vmRoot.rotationQuaternion = null;
          vmRoot.rotation.set(
            camera.rotation.x + rx,
            camera.rotation.y + ry,
            camera.rotation.z + rz
          );

          if (vmGrenade.pinNode && !pinDropped) {
            vmGrenade.pinNode.position.set(-0.012 - pinPullFrac * 0.095, 0.056, 0.004);
            vmGrenade.pinNode.rotation.z = pinPullFrac * 0.65;
          }
        }
      }
    }

    // 2. Active thrown frag grenade physics & proximity bot alert
    const gRadius = 0.055;
    for (let i = activeGrenades.length - 1; i >= 0; i--) {
      const g = activeGrenades[i];
      g.fuseLeft -= safeDt;

      // Subtle glowing fuze spark pulse
      g.sparkMesh.scaling.setAll(0.7 + Math.random() * 0.85);

      if (!g.resting) {
        g.vel.y -= 17.8 * safeDt;
        const drag = Math.exp(-0.22 * safeDt);
        g.vel.x *= drag;
        g.vel.z *= drag;

        _tmpNext.set(
          g.pos.x + g.vel.x * safeDt,
          g.pos.y + g.vel.y * safeDt,
          g.pos.z + g.vel.z * safeDt
        );

        // Collide against trench walls / concrete barriers / crates
        world.queryCollidersInAABB(
          Math.min(g.pos.x, _tmpNext.x) - 0.14,
          Math.max(g.pos.x, _tmpNext.x) + 0.14,
          Math.min(g.pos.z, _tmpNext.z) - 0.14,
          Math.max(g.pos.z, _tmpNext.z) + 0.14,
          collQueryBuf
        );
        for (let b = 0; b < collQueryBuf.length; b++) {
          const box = collQueryBuf[b];
          if (_tmpNext.y + gRadius < box.minY || _tmpNext.y - gRadius > box.maxY) continue;
          const cx = Math.max(box.minX, Math.min(_tmpNext.x, box.maxX));
          const cy = Math.max(box.minY, Math.min(_tmpNext.y, box.maxY));
          const cz = Math.max(box.minZ, Math.min(_tmpNext.z, box.maxZ));
          const dx = _tmpNext.x - cx;
          const dy = _tmpNext.y - cy;
          const dz = _tmpNext.z - cz;
          const d = Math.hypot(dx, dy, dz);
          if (d < gRadius) {
            const nx = d > 0.0001 ? dx / d : 0;
            const ny = d > 0.0001 ? dy / d : 1;
            const nz = d > 0.0001 ? dz / d : 0;
            _tmpNext.x = cx + nx * (gRadius + 0.002);
            _tmpNext.y = cy + ny * (gRadius + 0.002);
            _tmpNext.z = cz + nz * (gRadius + 0.002);
            const vn = g.vel.x * nx + g.vel.y * ny + g.vel.z * nz;
            if (vn < 0) {
              const rest = 0.42;
              g.vel.x -= (1 + rest) * vn * nx;
              g.vel.y -= (1 + rest) * vn * ny;
              g.vel.z -= (1 + rest) * vn * nz;
              g.vel.scaleInPlace(0.76);
              g.angVel.scaleInPlace(0.72);
              const hitSpd = Math.abs(vn);
              if (hitSpd > 1.1 && g.bounceCount < 4) {
                g.bounceCount++;
                audio.playGrenadeBounce(_tmpNext, hitSpd, true);
              }
            }
          }
        }

        // Ground bounce & roll (starts crisp 2.0s detonation timer on first ground impact!)
        const groundY = world.getGroundHeight(_tmpNext.x, _tmpNext.z) + gRadius;
        if (_tmpNext.y <= groundY) {
          if (!g.hitGround) {
            g.hitGround = true;
            g.fuseLeft = Math.min(g.fuseLeft, GROUND_FUSE_SEC);
          }
          _tmpNext.y = groundY;
          const impactVy = -g.vel.y;
          if (impactVy > 1.15) {
            g.vel.y = impactVy * 0.36;
            g.vel.x *= 0.68;
            g.vel.z *= 0.68;
            g.angVel.scaleInPlace(0.68);
            if (g.bounceCount < 4) {
              g.bounceCount++;
              audio.playGrenadeBounce(_tmpNext, impactVy, true);
            }
          } else {
            g.vel.y = 0;
            const rollFric = Math.exp(-3.6 * safeDt);
            g.vel.x *= rollFric;
            g.vel.z *= rollFric;
            g.angVel.scaleInPlace(Math.exp(-4.2 * safeDt));
            if (Math.hypot(g.vel.x, g.vel.z) < 0.09) {
              g.vel.set(0, 0, 0);
              g.angVel.set(0, 0, 0);
              g.resting = true;
            }
          }
        }

        g.pos.copyFrom(_tmpNext);
        g.root.position.copyFrom(g.pos);
        if (g.root.rotationQuaternion) {
          const dRot = Quaternion.RotationYawPitchRoll(
            g.angVel.y * safeDt,
            g.angVel.x * safeDt,
            g.angVel.z * safeDt
          );
          g.root.rotationQuaternion.multiplyInPlace(dRot);
        }
      }

      // Thin white fuze smoke trail
      g.smokeAccum += safeDt;
      if (g.smokeAccum >= 0.09) {
        g.smokeAccum = 0;
        spawnSmokePuff(
          new Vector3(g.pos.x, g.pos.y + 0.06, g.pos.z),
          new Vector3((Math.random() - 0.5) * 0.3, 0.75 + Math.random() * 0.4, (Math.random() - 0.5) * 0.3),
          0.14,
          0.42,
          0.68,
          0.32,
          0.86
        );
      }

      // Trigger enemy "GRANADAAAA!" shout & flee when grenade gets near them!
      g.alertCheckAccum += safeDt;
      if (!g.alertedBots && g.alertCheckAccum >= 0.07) {
        g.alertCheckAccum = 0;
        const shouted = callbacks.onEnemyGrenadeAlert(g.pos.x, g.pos.y, g.pos.z, ENEMY_ALERT_RADIUS_M);
        if (shouted) {
          g.alertedBots = true;
        }
      }

      if (g.fuseLeft <= 0) {
        activeGrenades.splice(i, 1);
        detonate(g, camera.position);
      }
    }

    // 3. Dropped physical safety pins & flying spoon levers (pins stay on the ground!)
    for (let i = droppedPieces.length - 1; i >= 0; i--) {
      const p = droppedPieces[i];
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.mesh.dispose();
        droppedPieces.splice(i, 1);
        continue;
      }
      if (!p.resting) {
        p.vel.y -= 18.2 * safeDt;
        p.mesh.position.addInPlace(p.vel.scale(safeDt));
        p.mesh.rotation.x += p.angVel.x * safeDt;
        p.mesh.rotation.y += p.angVel.y * safeDt;
        p.mesh.rotation.z += p.angVel.z * safeDt;
        const gy = world.getGroundHeight(p.mesh.position.x, p.mesh.position.z) + 0.008;
        if (p.mesh.position.y <= gy) {
          p.mesh.position.y = gy;
          if (!p.bouncedOnce && Math.abs(p.vel.y) > 0.7) {
            p.bouncedOnce = true;
            p.vel.y = Math.abs(p.vel.y) * 0.28;
            p.vel.x *= 0.45;
            p.vel.z *= 0.45;
            p.angVel.scaleInPlace(0.45);
            if (p.kind === 'pin') {
              audio.playGrenadePinDrop(p.mesh.position);
            }
          } else {
            p.resting = true;
            p.vel.set(0, 0, 0);
            p.angVel.set(0, 0, 0);
            p.mesh.rotation.x = Math.PI * 0.5;
            p.mesh.rotation.z = 0;
          }
        }
      }
    }

    // 4. Smoke plumes
    for (let i = smokePuffs.length - 1; i >= 0; i--) {
      const s = smokePuffs[i];
      s.age += safeDt;
      if (s.age >= s.maxAge) {
        releaseSmokePuff(s);
        smokePuffs.splice(i, 1);
        continue;
      }
      const f = s.age / s.maxAge;
      s.mesh.position.x += s.vel.x * safeDt;
      s.mesh.position.y += s.vel.y * safeDt;
      s.mesh.position.z += s.vel.z * safeDt;
      const dampXZ = Math.exp(-1.1 * safeDt);
      s.vel.x *= dampXZ;
      s.vel.z *= dampXZ;
      s.vel.y *= Math.exp(-0.55 * safeDt);
      const sc = s.startScale + (s.endScale - s.startScale) * Math.pow(f, 0.72);
      s.mesh.scaling.setAll(sc);
      s.mat.alpha = s.baseAlpha * (1 - f * f);
    }

    // 5. Debris chunks
    for (let i = debrisChunks.length - 1; i >= 0; i--) {
      const d = debrisChunks[i];
      d.age += safeDt;
      if (d.age >= d.maxAge) {
        releaseDebrisChunk(d.mesh);
        debrisChunks.splice(i, 1);
        continue;
      }
      d.vel.y -= 19.5 * safeDt;
      d.mesh.position.x += d.vel.x * safeDt;
      d.mesh.position.y += d.vel.y * safeDt;
      d.mesh.position.z += d.vel.z * safeDt;
      d.mesh.rotation.x += d.angVel.x * safeDt;
      d.mesh.rotation.y += d.angVel.y * safeDt;
      const gy = world.getGroundHeight(d.mesh.position.x, d.mesh.position.z) + 0.03;
      if (d.mesh.position.y <= gy) {
        d.mesh.position.y = gy;
        d.vel.y = Math.abs(d.vel.y) * 0.25;
        d.vel.x *= 0.6;
        d.vel.z *= 0.6;
        d.angVel.scaleInPlace(0.6);
      }
    }

    // 6. Pooled explosion flash & shockwave ring
    for (let i = flashEffects.length - 1; i >= 0; i--) {
      const f = flashEffects[i];
      f.age += safeDt;
      if (f.age >= f.maxAge) {
        f.core.setEnabled(false);
        f.ring.setEnabled(false);
        f.light.intensity = 0;
        f.light.position.set(0, -900, 0);
        flashEffects.splice(i, 1);
        continue;
      }
      const u = f.age / f.maxAge;
      const coreScale = 0.6 + u * 6.8;
      f.core.scaling.setAll(coreScale);
      f.coreMat.alpha = Math.max(0, (1 - u) * (1 - u));
      const ringScale = 0.8 + u * 15.5;
      f.ring.scaling.set(ringScale, 0.25, ringScale);
      f.ringMat.alpha = Math.max(0, (1 - u) * 0.6);
      f.light.intensity = 115 * Math.pow(1 - u, 2.6);
    }
  };

  return {
    tryThrowGrenade,
    getGrenadeCount: () => grenadesLeft,
    isThrowing: () => throwAnimActive,
    setMaxSmokePuffs: (count: number) => {
      maxSmokePuffs = Math.max(12, Math.min(48, Math.round(count)));
    },
    reset,
    refill: (count = MAX_GRENADES) => {
      grenadesLeft = Math.max(0, Math.min(MAX_GRENADES, count));
    },
    update,
    dispose: () => {
      reset();
      for (const s of smokePool) {
        s.mesh.dispose();
        s.mat.dispose();
      }
      smokePool.length = 0;
      for (const d of debrisPool) d.dispose();
      debrisPool.length = 0;
      pooledCoreMesh.dispose();
      pooledCoreMat.dispose();
      pooledRingMesh.dispose();
      pooledRingMat.dispose();
      pooledBlastLight.dispose();
      vmRoot.dispose();
      bodyMat.dispose();
      bandMat.dispose();
      steelMat.dispose();
      spoonMat.dispose();
      sparkMat.dispose();
      debrisMat.dispose();
      scorchMat.dispose();
      scorchTex.dispose();
      smokeTex.dispose();
    },
  };
}
