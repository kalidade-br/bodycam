import {
  AbstractMesh,
  BaseTexture,
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  DynamicTexture,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  RawCubeTexture,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type {
  GraphicsQuality,
  LightingPreset,
  ShadowQuality,
  WeaponId,
} from '../types/bodycam';
import type {
  ColliderBox,
  DebrisFloorSample,
  DebrisHit,
  DebrisSurfaceKind,
  PhysicsDynamicTreeDelta,
  PhysicsWorldSnapshot,
  TrenchWorld,
} from './trenchWorld';

export interface BenchWeaponSlot {
  weaponId: WeaponId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  label: string;
}

export interface PlateHitResult {
  plateIndex: number;
  dist: number;
  point: Vector3;
  normal: Vector3;
  zone: 'head' | 'bullseye' | 'torso' | 'edge';
  damageMultiplier: number;
}

export interface TrainingRangeWorld extends TrenchWorld {
  isTrainingRange: true;
  getTrainingSpawn: () => { x: number; z: number; yaw: number };
  getWeaponBenchSlots: () => BenchWeaponSlot[];
  raycastTargetPlate: (origin: Vector3, dir: Vector3, maxDist: number) => PlateHitResult | null;
  registerPlateHitVisual: (plateIndex: number, hitPoint: Vector3) => void;
  setPlatesVisible: (visible: boolean) => void;
  resetPlates: () => void;
}

const TERRAIN_HALF = 48;
const CELL_SIZE = 0.5;
const GRID_RES = Math.round((TERRAIN_HALF * 2) / CELL_SIZE); // 192

const RANGE_HALF_W = 12.2;
const BAY_MIN_Z = -14.5;
const BAY_END_Z = -7.2;
const BERM_START_Z = 33.2;
const BERM_CREST_Z = 40.8;
const BERM_END_Z = 44.8;
const BERM_HEIGHT = 4.2;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function makeSeededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 0) % 100000) / 100000;
  };
}

function createConcreteTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 512;
  const albedo = new DynamicTexture('trainConcreteAlb', size, scene, true);
  const bump = new DynamicTexture('trainConcreteBmp', size, scene, true);
  const ctxA = albedo.getContext();
  const ctxB = bump.getContext();
  const rand = makeSeededRand(4021);

  ctxA.fillStyle = '#97948e';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1 + rand() * 8;
    const shade = 124 + Math.floor(rand() * 52);
    const tint = Math.floor((rand() - 0.5) * 10);
    ctxA.fillStyle = `rgba(${shade + tint},${shade},${shade - tint},0.22)`;
    ctxA.beginPath();
    ctxA.arc(x, y, r, 0, Math.PI * 2);
    ctxA.fill();

    const b = 100 + Math.floor(rand() * 64);
    ctxB.fillStyle = `rgba(${b},${b},${b},0.28)`;
    ctxB.beginPath();
    ctxB.arc(x, y, r * 0.85, 0, Math.PI * 2);
    ctxB.fill();
  }

  // Subtle formwork seam lines + stains
  ctxA.strokeStyle = 'rgba(72,70,66,0.42)';
  ctxA.lineWidth = 2;
  ctxB.strokeStyle = 'rgba(40,40,40,0.5)';
  ctxB.lineWidth = 2;
  for (let gx = 128; gx < size; gx += 128) {
    ctxA.beginPath();
    ctxA.moveTo(gx, 0);
    ctxA.lineTo(gx, size);
    ctxA.stroke();
    ctxB.beginPath();
    ctxB.moveTo(gx, 0);
    ctxB.lineTo(gx, size);
    ctxB.stroke();
  }
  for (let gy = 128; gy < size; gy += 128) {
    ctxA.beginPath();
    ctxA.moveTo(0, gy);
    ctxA.lineTo(size, gy);
    ctxA.stroke();
    ctxB.beginPath();
    ctxB.moveTo(0, gy);
    ctxB.lineTo(size, gy);
    ctxB.stroke();
  }

  albedo.update();
  bump.update();
  albedo.wrapU = Texture.WRAP_ADDRESSMODE;
  albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  bump.wrapU = Texture.WRAP_ADDRESSMODE;
  bump.wrapV = Texture.WRAP_ADDRESSMODE;
  return { albedo, bump };
}

function createWoodTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 512;
  const albedo = new DynamicTexture('trainWoodAlb', size, scene, true);
  const bump = new DynamicTexture('trainWoodBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(8819);

  ctxA.fillStyle = '#8b7152';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  const plankH = 64;
  for (let py = 0; py < size; py += plankH) {
    const tone = (rand() - 0.5) * 26;
    ctxA.fillStyle = `rgb(${Math.round(140 + tone)},${Math.round(115 + tone * 0.85)},${Math.round(86 + tone * 0.65)})`;
    ctxA.fillRect(0, py, size, plankH - 2);

    for (let g = 0; g < 90; g++) {
      const gy = py + rand() * (plankH - 3);
      const dark = rand() > 0.45;
      ctxA.strokeStyle = dark ? 'rgba(65,48,32,0.22)' : 'rgba(195,172,140,0.16)';
      ctxA.lineWidth = 1 + rand() * 1.5;
      ctxA.beginPath();
      ctxA.moveTo(0, gy);
      ctxA.bezierCurveTo(
        size * 0.33,
        gy + (rand() - 0.5) * 6,
        size * 0.66,
        gy + (rand() - 0.5) * 6,
        size,
        gy + (rand() - 0.5) * 3
      );
      ctxA.stroke();

      const bg = dark ? 96 : 152;
      ctxB.strokeStyle = `rgba(${bg},${bg},${bg},0.35)`;
      ctxB.lineWidth = 1 + rand() * 1.4;
      ctxB.beginPath();
      ctxB.moveTo(0, gy);
      ctxB.lineTo(size, gy);
      ctxB.stroke();
    }

    // Plank gap seam
    ctxA.fillStyle = '#3a2d20';
    ctxA.fillRect(0, py + plankH - 3, size, 3);
    ctxB.fillStyle = '#242424';
    ctxB.fillRect(0, py + plankH - 3, size, 3);
  }

  albedo.update();
  bump.update();
  albedo.wrapU = Texture.WRAP_ADDRESSMODE;
  albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  bump.wrapU = Texture.WRAP_ADDRESSMODE;
  bump.wrapV = Texture.WRAP_ADDRESSMODE;
  return { albedo, bump };
}

function createSandyDirtTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 1024;
  const albedo = new DynamicTexture('trainDirtAlb', size, scene, true);
  const bump = new DynamicTexture('trainDirtBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(1733);

  // Warm natural sandy earth base ("terra de areia normal")
  ctxA.fillStyle = '#c8aa7e';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  // Broad organic soil/sand tone variations
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 24 + rand() * 72;
    const ry = 18 + rand() * 52;
    const ang = rand() * Math.PI;
    const warmShift = (rand() - 0.5) * 30;
    ctxA.fillStyle = `rgba(${clamp(Math.round(198 + warmShift), 145, 228)},${clamp(Math.round(168 + warmShift * 0.88), 120, 200)},${clamp(Math.round(124 + warmShift * 0.72), 85, 160)},0.16)`;
    ctxA.beginPath();
    ctxA.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
    ctxA.fill();
  }

  // Fine sand & dry earth speckles + micro-bump grain
  for (let i = 0; i < 24000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 3.0;
    const delta = Math.floor((rand() - 0.5) * 48);
    ctxA.fillStyle = `rgba(${clamp(200 + delta, 128, 240)},${clamp(171 + delta, 105, 214)},${clamp(128 + delta, 76, 175)},0.30)`;
    ctxA.beginPath();
    ctxA.arc(x, y, r, 0, Math.PI * 2);
    ctxA.fill();

    const bv = clamp(128 + delta * 1.5, 45, 220);
    ctxB.fillStyle = `rgba(${Math.round(bv)},${Math.round(bv)},${Math.round(bv)},0.34)`;
    ctxB.beginPath();
    ctxB.arc(x, y, r * 0.85, 0, Math.PI * 2);
    ctxB.fill();
  }

  // Natural small gravel & quartz sand flecks
  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1.0 + rand() * 2.4;
    const light = rand() > 0.48;
    ctxA.fillStyle = light ? 'rgba(232,214,182,0.46)' : 'rgba(132,108,80,0.44)';
    ctxA.beginPath();
    ctxA.arc(x, y, r, 0, Math.PI * 2);
    ctxA.fill();
    ctxB.fillStyle = light ? 'rgba(182,182,182,0.45)' : 'rgba(84,84,84,0.45)';
    ctxB.beginPath();
    ctxB.arc(x, y, r * 0.9, 0, Math.PI * 2);
    ctxB.fill();
  }

  albedo.update();
  bump.update();
  albedo.wrapU = Texture.WRAP_ADDRESSMODE;
  albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  bump.wrapU = Texture.WRAP_ADDRESSMODE;
  bump.wrapV = Texture.WRAP_ADDRESSMODE;
  return { albedo, bump };
}

function createSilhouetteTargetTexture(scene: Scene): DynamicTexture {
  const w = 512;
  const h = 768;
  const tex = new DynamicTexture('trainSilhouetteTex', { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  // Off-white / cream paperboard
  ctx.fillStyle = '#d4d0c5';
  ctx.fillRect(0, 0, w, h);

  // Outer scoring margin & subtle paper noise
  const rand = makeSeededRand(9921);
  for (let i = 0; i < 1600; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(x, y, 3, 3);
  }
  ctx.strokeStyle = '#6f6c64';
  ctx.lineWidth = 4;
  ctx.strokeRect(12, 12, w - 24, h - 24);

  // Dark charcoal anatomical silhouette (head + neck + shoulders + torso)
  ctx.fillStyle = '#2c2f31';
  // Head oval
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.145, w * 0.115, h * 0.088, 0, 0, Math.PI * 2);
  ctx.fill();
  // Neck
  ctx.fillRect(w * 0.435, h * 0.21, w * 0.13, h * 0.06);
  // Shoulders + Upper/Lower Torso
  ctx.beginPath();
  ctx.moveTo(w * 0.12, h * 0.34);
  ctx.quadraticCurveTo(w * 0.14, h * 0.255, w * 0.435, h * 0.25);
  ctx.lineTo(w * 0.565, h * 0.25);
  ctx.quadraticCurveTo(w * 0.86, h * 0.255, w * 0.88, h * 0.34);
  ctx.lineTo(w * 0.86, h * 0.90);
  ctx.lineTo(w * 0.14, h * 0.90);
  ctx.closePath();
  ctx.fill();

  // Inner silhouette contour + concentric bullseye rings centered on chest
  const cx = w * 0.5;
  const cy = h * 0.50;
  const radii = [165, 132, 100, 70, 42, 18];
  ctx.strokeStyle = '#c8c4b8';
  ctx.lineWidth = 2;
  radii.forEach((rad) => {
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  });

  // Head scoring circle
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.142, 24, 0, Math.PI * 2);
  ctx.stroke();

  // Ring numbers
  ctx.fillStyle = '#dad6ca';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', cx, cy - 148);
  ctx.fillText('8', cx, cy - 116);
  ctx.fillText('9', cx, cy - 84);
  ctx.fillText('10', cx, cy - 55);
  ctx.fillText('X', cx, cy);

  tex.update();
  return tex;
}

function createSkyDomeTexture(scene: Scene): DynamicTexture {
  const w = 1024;
  const h = 512;
  const tex = new DynamicTexture('trainSkyTex', { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(5150);

  // Vivid clear daytime blue sky gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#1455c0');
  grad.addColorStop(0.28, '#2c7be2');
  grad.addColorStop(0.54, '#62abf4');
  grad.addColorStop(0.80, '#a3d3fa');
  grad.addColorStop(1.0, '#d8edfe');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Crisp, bright white cumulus clouds across the clear blue sky
  for (let c = 0; c < 46; c++) {
    const cx = rand() * w;
    const cy = h * (0.14 + rand() * 0.34);
    const puffs = 6 + Math.floor(rand() * 8);
    // Subtle soft cool underside shadow first
    for (let p = 0; p < puffs; p++) {
      const px = cx + (rand() - 0.5) * 115;
      const py = cy + 6 + rand() * 14;
      const rx = 24 + rand() * 44;
      const ry = 9 + rand() * 15;
      const sg = ctx.createRadialGradient(px, py, rx * 0.12, px, py, rx);
      sg.addColorStop(0, 'rgba(210,228,248,0.52)');
      sg.addColorStop(0.65, 'rgba(218,234,252,0.22)');
      sg.addColorStop(1, 'rgba(218,234,252,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Bright sunlit white cloud puffs
    for (let p = 0; p < puffs; p++) {
      const px = cx + (rand() - 0.5) * 110;
      const py = cy + (rand() - 0.5) * 20;
      const rx = 20 + rand() * 42;
      const ry = 10 + rand() * 18;
      const cg = ctx.createRadialGradient(px, py - ry * 0.18, rx * 0.12, px, py, rx);
      cg.addColorStop(0, 'rgba(255,255,255,0.92)');
      cg.addColorStop(0.55, 'rgba(250,253,255,0.56)');
      cg.addColorStop(1, 'rgba(245,250,255,0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  tex.update();
  return tex;
}

function createSunHaloTexture(scene: Scene): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('trainSunHaloTex', size, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const half = size * 0.5;
  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,254,242,1.0)');
  grad.addColorStop(0.16, 'rgba(255,247,212,0.96)');
  grad.addColorStop(0.32, 'rgba(255,232,165,0.58)');
  grad.addColorStop(0.60, 'rgba(255,222,145,0.18)');
  grad.addColorStop(1.0, 'rgba(255,220,145,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  tex.hasAlpha = true;
  tex.update();
  return tex;
}

function createEnvCubemap(scene: Scene): RawCubeTexture {
  const size = 32;
  const faces: Uint8Array[] = [];
  for (let f = 0; f < 6; f++) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      const v = 1 - y / (size - 1);
      for (let x = 0; x < size; x++) {
        const idx = (y * size + x) * 4;
        if (f === 2) {
          // +Y clear sky blue
          data[idx] = 92;
          data[idx + 1] = 160;
          data[idx + 2] = 238;
        } else if (f === 3) {
          // -Y warm sandy ground bounce
          data[idx] = 196;
          data[idx + 1] = 168;
          data[idx + 2] = 126;
        } else {
          // Horizon gradient
          const r = Math.round(188 * (1 - v) + 84 * v);
          const g = Math.round(212 * (1 - v) + 150 * v);
          const b = Math.round(234 * (1 - v) + 232 * v);
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
        }
        data[idx + 3] = 255;
      }
    }
    faces.push(data);
  }
  return new RawCubeTexture(scene, faces, size, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE, false, false, Texture.BILINEAR_SAMPLINGMODE);
}

interface TaggedBoxCollider {
  box: ColliderBox;
  surface: DebrisSurfaceKind;
}

interface TargetPlateEntity {
  index: number;
  x: number;
  z: number;
  yaw: number;
  centerY: number;
  width: number;
  height: number;
  pivot: TransformNode;
  boardMesh: Mesh;
  standGroup: TransformNode;
  wobbleAngle: number;
  wobbleVel: number;
  holeMarkers: Mesh[];
}

export function buildTrainingRangeWorld(scene: Scene): TrainingRangeWorld {
  let worldDisposed = false;
  const disposableNodes: Array<{ dispose: () => void }> = [];
  const colliders: ColliderBox[] = [];
  const taggedBoxes: TaggedBoxCollider[] = [];
  const shadowCasters: AbstractMesh[] = [];

  const envCubeTex = createEnvCubemap(scene);
  scene.environmentTexture = envCubeTex;
  scene.environmentIntensity = 0.72;

  const toSunDayDir = new Vector3(0.46, 0.54, 0.70).normalize();
  const toSunDuskDir = new Vector3(0.68, 0.24, 0.69).normalize();

  const hemiLight = new HemisphericLight('trainHemi', new Vector3(0.1, 1, -0.15), scene);
  const sunLight = new DirectionalLight('trainSun', toSunDayDir.scale(-1), scene);
  sunLight.position = sunLight.direction.scale(-70);
  sunLight.shadowMinZ = 6;
  sunLight.shadowMaxZ = 140;

  let shadowGen: ShadowGenerator = new ShadowGenerator(2048, sunLight);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.bias = 0.00055;
  shadowGen.normalBias = 0.015;

  const registerShadowCaster = (mesh: AbstractMesh) => {
    if (!shadowCasters.includes(mesh)) {
      shadowCasters.push(mesh);
      shadowGen.addShadowCaster(mesh, false);
    }
  };

  // Sky dome + visible Sun disc & atmospheric solar halo
  const skyTex = createSkyDomeTexture(scene);
  const skyDome = MeshBuilder.CreateSphere('trainSkyDome', { diameter: 220, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  const skyMat = new StandardMaterial('trainSkyMat', scene);
  skyMat.disableLighting = true;
  skyMat.emissiveTexture = skyTex;
  skyMat.fogEnabled = false;
  skyDome.material = skyMat;
  skyDome.isPickable = false;
  skyDome.infiniteDistance = true;
  skyDome.alwaysSelectAsActiveMesh = true;

  const sunHaloTex = createSunHaloTexture(scene);
  const sunGlow = MeshBuilder.CreatePlane('trainSunGlow', { size: 30 }, scene);
  const sunGlowMat = new StandardMaterial('trainSunGlowMat', scene);
  sunGlowMat.disableLighting = true;
  sunGlowMat.fogEnabled = false;
  sunGlowMat.backFaceCulling = false;
  sunGlowMat.diffuseTexture = sunHaloTex;
  sunGlowMat.emissiveTexture = sunHaloTex;
  sunGlowMat.opacityTexture = sunHaloTex;
  sunGlowMat.useAlphaFromDiffuseTexture = true;
  sunGlowMat.alphaMode = Constants.ALPHA_ADD;
  sunGlow.material = sunGlowMat;
  sunGlow.billboardMode = Mesh.BILLBOARDMODE_ALL;
  sunGlow.isPickable = false;
  sunGlow.infiniteDistance = true;
  sunGlow.alwaysSelectAsActiveMesh = true;
  sunGlow.position.copyFrom(toSunDayDir.scale(98));

  const sunDisc = MeshBuilder.CreateDisc('trainSunDisc', { radius: 3.1, tessellation: 32 }, scene);
  const sunDiscMat = new StandardMaterial('trainSunDiscMat', scene);
  sunDiscMat.disableLighting = true;
  sunDiscMat.fogEnabled = false;
  sunDiscMat.backFaceCulling = false;
  sunDiscMat.emissiveColor = new Color3(1.0, 0.98, 0.88);
  sunDisc.material = sunDiscMat;
  sunDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
  sunDisc.isPickable = false;
  sunDisc.infiniteDistance = true;
  sunDisc.alwaysSelectAsActiveMesh = true;
  sunDisc.position.copyFrom(toSunDayDir.scale(96));

  disposableNodes.push(skyDome, skyMat, skyTex, sunHaloTex, sunGlow, sunGlowMat, sunDisc, sunDiscMat);

  // Materials
  const concreteTex = createConcreteTextures(scene);
  const concreteMat = new PBRMaterial('trainConcreteMat', scene);
  concreteMat.albedoTexture = concreteTex.albedo;
  concreteMat.bumpTexture = concreteTex.bump;
  concreteMat.bumpTexture.level = 0.65;
  concreteMat.metallic = 0.04;
  concreteMat.roughness = 0.88;
  concreteMat.albedoColor = new Color3(0.95, 0.94, 0.92);

  const concreteFloorMat = concreteMat.clone('trainConcreteFloorMat');
  const floorAlb = concreteTex.albedo.clone() as DynamicTexture;
  floorAlb.uScale = 5;
  floorAlb.vScale = 3;
  concreteFloorMat.albedoTexture = floorAlb;
  concreteFloorMat.roughness = 0.92;

  const concreteWallMat = concreteMat.clone('trainConcreteWallMat');
  const wallAlb = concreteTex.albedo.clone() as DynamicTexture;
  wallAlb.uScale = 14;
  wallAlb.vScale = 2.2;
  concreteWallMat.albedoTexture = wallAlb;

  const woodTex = createWoodTextures(scene);
  const woodMat = new PBRMaterial('trainWoodMat', scene);
  woodMat.albedoTexture = woodTex.albedo;
  woodMat.bumpTexture = woodTex.bump;
  woodMat.bumpTexture.level = 0.72;
  woodMat.metallic = 0.02;
  woodMat.roughness = 0.86;
  woodMat.albedoColor = new Color3(0.94, 0.89, 0.83);

  const dirtTex = createSandyDirtTextures(scene);
  const dirtAlb = dirtTex.albedo;
  dirtAlb.uScale = 32;
  dirtAlb.vScale = 32;
  const dirtBmp = dirtTex.bump;
  dirtBmp.uScale = 32;
  dirtBmp.vScale = 32;
  const dirtMat = new PBRMaterial('trainDirtMat', scene);
  dirtMat.albedoTexture = dirtAlb;
  dirtMat.bumpTexture = dirtBmp;
  dirtMat.bumpTexture.level = 0.72;
  dirtMat.metallic = 0.0;
  dirtMat.roughness = 0.94;
  dirtMat.albedoColor = new Color3(1.0, 0.98, 0.94);

  const ammoBoxMat = new PBRMaterial('trainAmmoBoxMat', scene);
  ammoBoxMat.albedoColor = new Color3(0.11, 0.12, 0.11);
  ammoBoxMat.metallic = 0.45;
  ammoBoxMat.roughness = 0.52;

  const brassMat = new PBRMaterial('trainBrassMat', scene);
  brassMat.albedoColor = new Color3(0.84, 0.68, 0.28);
  brassMat.metallic = 0.85;
  brassMat.roughness = 0.25;

  const copperTipMat = new PBRMaterial('trainCopperMat', scene);
  copperTipMat.albedoColor = new Color3(0.72, 0.40, 0.22);
  copperTipMat.metallic = 0.75;
  copperTipMat.roughness = 0.32;

  const foliageMat = new PBRMaterial('trainFoliageMat', scene);
  foliageMat.albedoColor = new Color3(0.28, 0.40, 0.17);
  foliageMat.metallic = 0.0;
  foliageMat.roughness = 0.86;

  const trunkMat = new PBRMaterial('trainTrunkMat', scene);
  trunkMat.albedoColor = new Color3(0.32, 0.24, 0.18);
  trunkMat.metallic = 0.0;
  trunkMat.roughness = 0.92;

  const bulletHoleMat = new StandardMaterial('trainHoleMat', scene);
  bulletHoleMat.diffuseColor = new Color3(0.06, 0.06, 0.06);
  bulletHoleMat.specularColor = new Color3(0, 0, 0);

  disposableNodes.push(
    concreteTex.albedo,
    concreteTex.bump,
    floorAlb,
    wallAlb,
    concreteMat,
    concreteFloorMat,
    concreteWallMat,
    woodTex.albedo,
    woodTex.bump,
    woodMat,
    dirtTex.albedo,
    dirtTex.bump,
    dirtMat,
    ammoBoxMat,
    brassMat,
    copperTipMat,
    foliageMat,
    trunkMat,
    bulletHoleMat
  );

  // Ground height function: flat compacted yard + sloped earth backstop berm at back
  const computeGroundHeight = (x: number, z: number): number => {
    if (z >= BERM_START_Z) {
      const slope = smoothstep(BERM_START_Z, BERM_CREST_Z, z);
      const backDrop = z > BERM_END_Z ? 1 - smoothstep(BERM_END_Z, BERM_END_Z + 4, z) : 1;
      const micro =
        (Math.sin(x * 0.55 + z * 0.42) * 0.05 + Math.cos(x * 1.15 - z * 0.85) * 0.025) * slope;
      return BERM_HEIGHT * slope * backDrop + micro;
    }
    if (z <= BAY_END_Z) {
      return 0;
    }
    // Subtle organic yard compaction ripples
    return Math.sin(x * 0.35 + z * 0.27) * 0.015 + Math.cos(x * 0.82 - z * 0.65) * 0.008;
  };

  // Build terrain mesh + physics heightfield
  const heights = new Float32Array((GRID_RES + 1) * (GRID_RES + 1));
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= GRID_RES; iz++) {
    const wz = -TERRAIN_HALF + iz * CELL_SIZE;
    for (let ix = 0; ix <= GRID_RES; ix++) {
      const wx = -TERRAIN_HALF + ix * CELL_SIZE;
      const wy = computeGroundHeight(wx, wz);
      heights[iz * (GRID_RES + 1) + ix] = wy;
      positions.push(wx, wy, wz);
      uvs.push((wx + TERRAIN_HALF) / (TERRAIN_HALF * 2), (wz + TERRAIN_HALF) / (TERRAIN_HALF * 2));
    }
  }
  for (let iz = 0; iz < GRID_RES; iz++) {
    for (let ix = 0; ix < GRID_RES; ix++) {
      const a = iz * (GRID_RES + 1) + ix;
      const b = a + 1;
      const c = a + (GRID_RES + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const terrainMesh = new Mesh('trainTerrain', scene);
  const vData = new VertexData();
  vData.positions = positions;
  vData.uvs = uvs;
  vData.indices = indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  vData.normals = normals;
  vData.applyToMesh(terrainMesh);
  terrainMesh.material = dirtMat;
  terrainMesh.receiveShadows = true;
  terrainMesh.isPickable = false;
  disposableNodes.push(terrainMesh);

  const getGroundHeight = (x: number, z: number): number => {
    const fx = clamp((x + TERRAIN_HALF) / CELL_SIZE, 0, GRID_RES - 0.001);
    const fz = clamp((z + TERRAIN_HALF) / CELL_SIZE, 0, GRID_RES - 0.001);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const stride = GRID_RES + 1;
    const h00 = heights[iz * stride + ix];
    const h10 = heights[iz * stride + ix + 1];
    const h01 = heights[(iz + 1) * stride + ix];
    const h11 = heights[(iz + 1) * stride + ix + 1];
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  };

  const addBox = (
    name: string,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    mat: PBRMaterial,
    surface: DebrisSurfaceKind,
    opts?: { collide?: boolean; shadow?: boolean; rotY?: number; rotX?: number; rotZ?: number }
  ): Mesh => {
    const mesh = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    mesh.position.set(cx, cy, cz);
    if (opts?.rotX || opts?.rotY || opts?.rotZ) {
      mesh.rotation.set(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0);
    }
    mesh.material = mat;
    mesh.receiveShadows = true;
    mesh.isPickable = false;
    if (opts?.shadow !== false) {
      registerShadowCaster(mesh);
    }
    mesh.freezeWorldMatrix();
    disposableNodes.push(mesh);

    if (opts?.collide !== false) {
      const box: ColliderBox = {
        minX: cx - w * 0.5,
        maxX: cx + w * 0.5,
        minY: cy - h * 0.5,
        maxY: cy + h * 0.5,
        minZ: cz - d * 0.5,
        maxZ: cz + d * 0.5,
      };
      colliders.push(box);
      taggedBoxes.push({ box, surface });
    }
    return mesh;
  };

  // Covered Shooting Bay Concrete Floor Pad (z = -14.5..-7.0)
  addBox('bayFloorSlab', 0, -0.04, -10.75, 25.0, 0.10, 7.6, concreteFloorMat, 'concrete', {
    collide: false,
    shadow: false,
  });

  // Left & Right Concrete Perimeter Walls (tall weathered cast concrete)
  addBox('leftConcreteWall', -12.45, 2.30, 14.8, 0.55, 4.75, 60.0, concreteWallMat, 'concrete');
  addBox('rightConcreteWall', 12.45, 2.30, 14.8, 0.55, 4.75, 60.0, concreteWallMat, 'concrete');
  // Rear bay concrete boundary wall behind spawn
  addBox('rearConcreteWall', 0, 2.15, -14.65, 25.4, 4.45, 0.5, concreteWallMat, 'concrete');

  // Covered Firing Bay Timber Roof & Support Posts (matching foreground roof + rafters + posts)
  addBox('bayRoofDeck', 0, 3.38, -10.85, 24.8, 0.16, 7.4, woodMat, 'wood');
  // Longitudinal rafters
  for (let rx = -10.5; rx <= 10.5; rx += 3.0) {
    addBox(`bayRafter_${rx}`, rx, 3.16, -10.85, 0.16, 0.28, 7.3, woodMat, 'wood');
  }
  // Cross header beams
  addBox('bayHeaderFront', 0, 2.98, -7.55, 24.6, 0.24, 0.22, woodMat, 'wood');
  addBox('bayHeaderMid', 0, 3.02, -10.8, 24.6, 0.22, 0.20, woodMat, 'wood');
  addBox('bayHeaderRear', 0, 3.02, -14.15, 24.6, 0.22, 0.20, woodMat, 'wood');
  // Vertical square wooden posts
  const postXs = [-11.3, -4.3, 4.3, 11.3];
  postXs.forEach((px, idx) => {
    addBox(`bayPostFront_${idx}`, px, 1.48, -7.55, 0.22, 2.98, 0.22, woodMat, 'wood');
    addBox(`bayPostRear_${idx}`, px, 1.48, -14.1, 0.22, 2.98, 0.22, woodMat, 'wood');
  });

  // Two Concrete Shooting Tables (Mesas) under the Firing Bay
  // Left concrete bench (Glock + Revolver)
  const BENCH_TOP_Y = 0.92;
  addBox('leftBenchTop', -3.35, 0.85, -8.75, 2.55, 0.14, 1.08, concreteMat, 'concrete');
  addBox('leftBenchLegL', -4.25, 0.39, -8.75, 0.34, 0.78, 0.86, concreteMat, 'concrete');
  addBox('leftBenchLegR', -2.45, 0.39, -8.75, 0.34, 0.78, 0.86, concreteMat, 'concrete');

  // Right/Main concrete bench (AK + Shotgun + Sniper + Ammo Box + Rounds + Mag)
  addBox('mainBenchTop', 1.45, 0.85, -8.65, 3.95, 0.14, 1.12, concreteMat, 'concrete');
  addBox('mainBenchLegL', 0.12, 0.39, -8.65, 0.36, 0.78, 0.88, concreteMat, 'concrete');
  addBox('mainBenchLegR', 2.82, 0.39, -8.65, 0.36, 0.78, 0.88, concreteMat, 'concrete');

  // Decorative props on right concrete bench matching the reference image
  // Ammo box
  addBox('benchAmmoBox', 2.96, BENCH_TOP_Y + 0.11, -8.98, 0.34, 0.22, 0.20, ammoBoxMat, 'metal', {
    collide: false,
    rotY: -0.18,
  });
  addBox('benchAmmoBoxLatch', 2.96, BENCH_TOP_Y + 0.225, -8.98, 0.36, 0.03, 0.21, ammoBoxMat, 'metal', {
    collide: false,
    rotY: -0.18,
  });
  // Spare rifle magazine lying flat on table
  addBox('benchSpareMag', 3.24, BENCH_TOP_Y + 0.02, -8.42, 0.08, 0.035, 0.22, ammoBoxMat, 'metal', {
    collide: false,
    rotY: 0.42,
  });
  // Four standing brass cartridges next to ammo box
  for (let c = 0; c < 4; c++) {
    const cx = 3.22 + c * 0.045;
    const cz = -8.78 + (c % 2) * 0.03;
    const casing = MeshBuilder.CreateCylinder(
      `benchBrass_${c}`,
      { height: 0.085, diameter: 0.022, tessellation: 10 },
      scene
    );
    casing.position.set(cx, BENCH_TOP_Y + 0.043, cz);
    casing.material = brassMat;
    casing.isPickable = false;
    casing.freezeWorldMatrix();
    registerShadowCaster(casing);
    disposableNodes.push(casing);

    const tip = MeshBuilder.CreateCylinder(
      `benchTip_${c}`,
      { height: 0.032, diameterTop: 0.004, diameterBottom: 0.019, tessellation: 10 },
      scene
    );
    tip.position.set(cx, BENCH_TOP_Y + 0.10, cz);
    tip.material = copperTipMat;
    tip.isPickable = false;
    tip.freezeWorldMatrix();
    disposableNodes.push(tip);
  }

  // Left-side wooden plank stall structures & stacked wooden ramp/steps (x = -12..-6.5, z = -3..+8.5)
  addBox('leftWoodBenchBack', -8.8, 0.56, -5.8, 6.2, 1.12, 0.35, woodMat, 'wood');
  addBox('leftWoodStallWall1', -9.4, 1.25, 1.2, 5.4, 2.5, 0.20, woodMat, 'wood');
  addBox('leftWoodStallWall2', -9.4, 1.25, 6.2, 5.4, 2.5, 0.20, woodMat, 'wood');
  addBox('leftWoodStallFront', -6.8, 0.92, 3.7, 0.20, 1.84, 5.1, woodMat, 'wood');
  addBox('leftWoodStallDivider', -9.5, 1.25, 3.7, 0.20, 2.5, 4.9, woodMat, 'wood');
  // Stacked wooden steps inside stall
  for (let s = 0; s < 4; s++) {
    addBox(`leftWoodStep_${s}`, -8.35, 0.18 + s * 0.32, 3.6 + s * 0.42, 1.9, 0.34, 0.55, woodMat, 'wood');
  }

  // Right-side low wooden plank wainscoting + leaning planks (matching image right foreground/midground)
  addBox('rightWoodWainscotNear', 12.02, 0.95, -2.5, 0.18, 1.9, 10.5, woodMat, 'wood');
  addBox('rightWoodWainscotMid', 12.02, 0.95, 10.2, 0.18, 1.9, 14.5, woodMat, 'wood');
  for (let b = 0; b < 5; b++) {
    addBox(`rightWoodPost_${b}`, 11.88, 1.05, -5.5 + b * 5.2, 0.22, 2.1, 0.22, woodMat, 'wood');
  }
  // Two leaning planks against right concrete wall
  addBox('rightLeanPlank1', 11.96, 1.05, 15.2, 0.08, 2.1, 0.42, woodMat, 'wood', {
    collide: false,
    rotZ: 0.16,
  });
  addBox('rightLeanPlank2', 11.94, 1.02, 15.68, 0.08, 2.04, 0.42, woodMat, 'wood', {
    collide: false,
    rotZ: 0.18,
  });

  // Horizontal wooden fence along the top of the backstop dirt berm
  const fenceY = BERM_HEIGHT + 0.68;
  for (let p = 0; p < 3; p++) {
    addBox(`bermFenceRail_${p}`, 0, BERM_HEIGHT + 0.32 + p * 0.42, BERM_CREST_Z + 0.45, 25.2, 0.24, 0.10, woodMat, 'wood');
  }
  for (let fx = -11.8; fx <= 11.9; fx += 3.35) {
    addBox(`bermFencePost_${fx}`, fx, fenceY, BERM_CREST_Z + 0.35, 0.22, 1.55, 0.22, woodMat, 'wood');
  }

  // Green trees behind the left concrete perimeter wall (visible above the wall under the blue sky)
  const treeDefs = [
    { x: -16.5, z: 3.5, h: 8.8, r: 2.9 },
    { x: -19.2, z: 8.2, h: 10.2, r: 3.4 },
    { x: -15.8, z: 13.0, h: 8.5, r: 2.8 },
    { x: -18.5, z: 18.8, h: 9.8, r: 3.3 },
    { x: -16.2, z: 24.5, h: 8.4, r: 2.7 },
    { x: -20.5, z: 29.0, h: 9.5, r: 3.1 },
  ];
  treeDefs.forEach((td, idx) => {
    const trunk = MeshBuilder.CreateCylinder(
      `bgTreeTrunk_${idx}`,
      { height: td.h * 0.65, diameterTop: 0.36, diameterBottom: 0.54, tessellation: 8 },
      scene
    );
    trunk.position.set(td.x, td.h * 0.32, td.z);
    trunk.material = trunkMat;
    trunk.isPickable = false;
    trunk.freezeWorldMatrix();
    disposableNodes.push(trunk);

    for (let c = 0; c < 3; c++) {
      const crown = MeshBuilder.CreateSphere(
        `bgTreeCrown_${idx}_${c}`,
        { diameter: td.r * (1.85 - c * 0.22), segments: 7 },
        scene
      );
      crown.position.set(
        td.x + (c === 1 ? -0.9 : c === 2 ? 0.95 : 0),
        td.h * 0.68 + c * 0.85,
        td.z + (c === 1 ? 0.6 : c === 2 ? -0.5 : 0)
      );
      crown.scaling.set(1.15, 0.88, 1.15);
      crown.material = foliageMat;
      crown.isPickable = false;
      crown.freezeWorldMatrix();
      registerShadowCaster(crown);
      disposableNodes.push(crown);
    }
  });

  // Silhouette Target Plates (Placas de Treino) downrange
  const plateTex = createSilhouetteTargetTexture(scene);
  const plateMat = new PBRMaterial('trainPlateMat', scene);
  plateMat.albedoTexture = plateTex;
  plateMat.metallic = 0.02;
  plateMat.roughness = 0.82;
  disposableNodes.push(plateTex, plateMat);

  const plateDefs = [
    { x: 1.15, z: 11.8, yaw: -0.05 },
    { x: -4.25, z: 16.5, yaw: 0.08 },
    { x: 1.85, z: 18.8, yaw: -0.04 },
    { x: 6.45, z: 17.5, yaw: -0.10 },
    { x: -1.45, z: 22.8, yaw: 0.04 },
    { x: 3.95, z: 26.8, yaw: -0.06 },
  ];

  const plates: TargetPlateEntity[] = [];
  const PLATE_W = 0.84;
  const PLATE_H = 1.42;
  const PLATE_CENTER_Y = 1.06;

  plateDefs.forEach((pd, index) => {
    const gy = getGroundHeight(pd.x, pd.z);
    const standGroup = new TransformNode(`plateStand_${index}`, scene);
    standGroup.position.set(pd.x, gy, pd.z);
    standGroup.rotation.y = pd.yaw;

    // Wooden base feet
    const footL = MeshBuilder.CreateBox(`plateFootL_${index}`, { width: 0.10, height: 0.07, depth: 0.72 }, scene);
    footL.position.set(-0.36, 0.035, 0);
    footL.parent = standGroup;
    footL.material = woodMat;
    footL.isPickable = false;
    registerShadowCaster(footL);

    const footR = MeshBuilder.CreateBox(`plateFootR_${index}`, { width: 0.10, height: 0.07, depth: 0.72 }, scene);
    footR.position.set(0.36, 0.035, 0);
    footR.parent = standGroup;
    footR.material = woodMat;
    footR.isPickable = false;
    registerShadowCaster(footR);

    const crossBar = MeshBuilder.CreateBox(`plateCross_${index}`, { width: 0.84, height: 0.07, depth: 0.09 }, scene);
    crossBar.position.set(0, 0.06, 0);
    crossBar.parent = standGroup;
    crossBar.material = woodMat;
    crossBar.isPickable = false;

    const postL = MeshBuilder.CreateBox(`platePostL_${index}`, { width: 0.07, height: 1.56, depth: 0.07 }, scene);
    postL.position.set(-0.36, 0.80, 0.04);
    postL.parent = standGroup;
    postL.material = woodMat;
    postL.isPickable = false;
    registerShadowCaster(postL);

    const postR = MeshBuilder.CreateBox(`platePostR_${index}`, { width: 0.07, height: 1.56, depth: 0.07 }, scene);
    postR.position.set(0.36, 0.80, 0.04);
    postR.parent = standGroup;
    postR.material = woodMat;
    postR.isPickable = false;
    registerShadowCaster(postR);

    const pivot = new TransformNode(`platePivot_${index}`, scene);
    pivot.parent = standGroup;
    pivot.position.set(0, 0.34, 0);

    const boardMesh = MeshBuilder.CreateBox(
      `plateBoard_${index}`,
      { width: PLATE_W, height: PLATE_H, depth: 0.045 },
      scene
    );
    boardMesh.parent = pivot;
    boardMesh.position.set(0, PLATE_CENTER_Y - 0.34, 0);
    boardMesh.material = plateMat;
    boardMesh.receiveShadows = true;
    boardMesh.isPickable = false;
    registerShadowCaster(boardMesh);

    disposableNodes.push(standGroup, footL, footR, crossBar, postL, postR, pivot, boardMesh);

    plates.push({
      index,
      x: pd.x,
      z: pd.z,
      yaw: pd.yaw,
      centerY: gy + PLATE_CENTER_Y,
      width: PLATE_W,
      height: PLATE_H,
      pivot,
      boardMesh,
      standGroup,
      wobbleAngle: 0,
      wobbleVel: 0,
      holeMarkers: [],
    });
  });

  let platesVisible = true;
  const setPlatesVisible = (visible: boolean) => {
    platesVisible = visible;
    plates.forEach((p) => {
      p.standGroup.setEnabled(visible);
    });
  };

  const resetPlates = () => {
    plates.forEach((p) => {
      p.wobbleAngle = 0;
      p.wobbleVel = 0;
      p.pivot.rotation.x = 0;
      for (const h of p.holeMarkers) {
        h.dispose();
      }
      p.holeMarkers.length = 0;
    });
  };

  const registerPlateHitVisual = (plateIndex: number, hitPoint: Vector3) => {
    const p = plates[plateIndex];
    if (!p) return;
    p.wobbleVel += 3.8;
    // Cap hole decals per plate so memory stays light
    if (p.holeMarkers.length >= 28) {
      const oldest = p.holeMarkers.shift();
      oldest?.dispose();
    }
    const localWorldDelta = hitPoint.subtract(p.boardMesh.getAbsolutePosition());
    const cosY = Math.cos(-p.yaw);
    const sinY = Math.sin(-p.yaw);
    const lx = localWorldDelta.x * cosY - localWorldDelta.z * sinY;
    const ly = clamp(localWorldDelta.y, -p.height * 0.46, p.height * 0.46);
    const clampedX = clamp(lx, -p.width * 0.46, p.width * 0.46);

    const hole = MeshBuilder.CreateDisc(`plateHole_${plateIndex}_${p.holeMarkers.length}`, { radius: 0.015, tessellation: 8 }, scene);
    hole.parent = p.boardMesh;
    hole.position.set(clampedX, ly, -0.025);
    hole.rotation.y = Math.PI;
    hole.material = bulletHoleMat;
    hole.isPickable = false;
    p.holeMarkers.push(hole);
  };

  const raycastTargetPlate = (origin: Vector3, dir: Vector3, maxDist: number): PlateHitResult | null => {
    if (!platesVisible) return null;
    let best: PlateHitResult | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < plates.length; i++) {
      const p = plates[i];
      // Transform ray into plate local space centered at board center
      const cx = p.x;
      const cy = p.centerY;
      const cz = p.z;
      const cosY = Math.cos(-p.yaw);
      const sinY = Math.sin(-p.yaw);

      const ox = origin.x - cx;
      const oy = origin.y - cy;
      const oz = origin.z - cz;
      const lox = ox * cosY - oz * sinY;
      const loz = ox * sinY + oz * cosY;

      const ldx = dir.x * cosY - dir.z * sinY;
      const ldz = dir.x * sinY + dir.z * cosY;

      if (Math.abs(ldz) < 0.0001) continue;
      const t = -loz / ldz;
      if (t <= 0.05 || t >= bestDist) continue;

      const hx = lox + ldx * t;
      const hy = oy + dir.y * t;
      if (Math.abs(hx) > p.width * 0.5 || Math.abs(hy) > p.height * 0.5) continue;

      // Classify anatomical zone on silhouette
      const normY = (p.height * 0.5 - hy) / p.height; // 0 top, 1 bottom
      const normX = hx / (p.width * 0.5); // -1..1
      let zone: PlateHitResult['zone'] = 'edge';
      let damageMultiplier = 0.7;

      const headDx = normX / 0.22;
      const headDy = (normY - 0.145) / 0.095;
      if (headDx * headDx + headDy * headDy <= 1.05) {
        zone = 'head';
        damageMultiplier = 2.5;
      } else {
        const bullDx = normX / 0.22;
        const bullDy = (normY - 0.50) / 0.14;
        if (bullDx * bullDx + bullDy * bullDy <= 1.0) {
          zone = 'bullseye';
          damageMultiplier = 1.4;
        } else if (normY >= 0.24 && normY <= 0.88 && Math.abs(normX) <= 0.74) {
          zone = 'torso';
          damageMultiplier = 1.0;
        }
      }

      bestDist = t;
      const normal = new Vector3(Math.sin(p.yaw), 0, -Math.cos(p.yaw)).normalize();
      if (Vector3.Dot(normal, dir) > 0) normal.scaleInPlace(-1);
      best = {
        plateIndex: i,
        dist: t,
        point: origin.add(dir.scale(t)),
        normal,
        zone,
        damageMultiplier,
      };
    }

    return best;
  };

  // Bench slots for all 4 weapons placed on top of the two concrete benches
  const benchSlots: BenchWeaponSlot[] = [
    {
      weaponId: 'glock',
      x: -3.55,
      y: BENCH_TOP_Y,
      z: -8.74,
      yaw: 0.30,
      label: 'Glock 19',
    },
    {
      weaponId: 'ak',
      x: -0.10,
      y: BENCH_TOP_Y,
      z: -8.62,
      yaw: 0.22,
      label: 'AK-74',
    },
    {
      weaponId: 'shotgun',
      x: 1.15,
      y: BENCH_TOP_Y,
      z: -8.56,
      yaw: -0.18,
      label: 'Escopeta 12G',
    },
    {
      weaponId: 'sniper',
      x: 2.35,
      y: BENCH_TOP_Y,
      z: -8.46,
      yaw: 0.14,
      label: 'M24 Sniper',
    },
  ];

  // Static world materials & lighting setup
  const staticWorldMats: PBRMaterial[] = [
    concreteMat,
    concreteFloorMat,
    concreteWallMat,
    woodMat,
    dirtMat,
    ammoBoxMat,
    brassMat,
    copperTipMat,
    foliageMat,
    trunkMat,
    plateMat,
  ];
  const savedBumpTextures = new Map<PBRMaterial, BaseTexture | null>();
  staticWorldMats.forEach((m) => {
    savedBumpTextures.set(m, m.bumpTexture);
  });

  scene.fogMode = Scene.FOGMODE_EXP2;

  const applyLightingPreset = (preset: LightingPreset) => {
    if (preset === 'overcast') {
      // Clear vivid blue sky with white clouds, bright Sun & warm sandy dirt range
      skyDome.isVisible = true;
      sunDisc.isVisible = true;
      sunGlow.isVisible = true;
      sunDisc.position.copyFrom(toSunDayDir.scale(96));
      sunGlow.position.copyFrom(toSunDayDir.scale(98));
      sunDiscMat.emissiveColor = new Color3(1.0, 0.98, 0.88);
      sunGlowMat.emissiveColor = new Color3(1.0, 0.94, 0.78);
      skyMat.emissiveColor = new Color3(1, 1, 1);
      scene.clearColor = new Color4(0.46, 0.72, 0.96, 1.0);
      scene.fogColor = new Color3(0.68, 0.84, 0.97);
      scene.fogDensity = 0.0012;
      hemiLight.intensity = 0.78;
      hemiLight.diffuse = new Color3(0.84, 0.92, 1.0);
      hemiLight.groundColor = new Color3(0.56, 0.46, 0.34);
      sunLight.intensity = 2.65;
      sunLight.diffuse = new Color3(1.0, 0.96, 0.86);
      sunLight.direction = toSunDayDir.scale(-1);
      scene.environmentIntensity = 0.76;
    } else if (preset === 'dusk') {
      skyDome.isVisible = true;
      sunDisc.isVisible = true;
      sunGlow.isVisible = true;
      sunDisc.position.copyFrom(toSunDuskDir.scale(96));
      sunGlow.position.copyFrom(toSunDuskDir.scale(98));
      sunDiscMat.emissiveColor = new Color3(1.0, 0.64, 0.34);
      sunGlowMat.emissiveColor = new Color3(1.0, 0.52, 0.24);
      skyMat.emissiveColor = new Color3(0.58, 0.44, 0.40);
      scene.clearColor = new Color4(0.32, 0.25, 0.24, 1.0);
      scene.fogColor = new Color3(0.36, 0.28, 0.25);
      scene.fogDensity = 0.008;
      hemiLight.intensity = 0.42;
      hemiLight.diffuse = new Color3(0.82, 0.62, 0.56);
      hemiLight.groundColor = new Color3(0.24, 0.18, 0.14);
      sunLight.intensity = 1.75;
      sunLight.diffuse = new Color3(1.0, 0.58, 0.32);
      sunLight.direction = toSunDuskDir.scale(-1);
      scene.environmentIntensity = 0.34;
    } else {
      skyDome.isVisible = false;
      sunDisc.isVisible = false;
      sunGlow.isVisible = false;
      scene.clearColor = new Color4(0.012, 0.018, 0.032, 1.0);
      scene.fogColor = new Color3(0.014, 0.020, 0.036);
      scene.fogDensity = 0.024;
      hemiLight.intensity = 0.08;
      hemiLight.diffuse = new Color3(0.20, 0.28, 0.48);
      hemiLight.groundColor = new Color3(0.02, 0.02, 0.03);
      sunLight.intensity = 0.35;
      sunLight.diffuse = new Color3(0.52, 0.66, 0.96);
      sunLight.direction = new Vector3(0.35, -0.82, -0.45).normalize();
      scene.environmentIntensity = 0.04;
    }
    sunLight.position = sunLight.direction.scale(-70);
  };

  let currentLightingPreset: LightingPreset = 'overcast';
  let appliedShadowQuality: ShadowQuality | null = null;
  let appliedGraphicsQuality: GraphicsQuality | null = null;

  applyLightingPreset('overcast');

  const applyGraphicsQuality = (graphicsQuality: GraphicsQuality, shadowQuality: ShadowQuality) => {
    if (appliedGraphicsQuality !== graphicsQuality) {
      appliedGraphicsQuality = graphicsQuality;
      const isPerf = graphicsQuality === 'performance';
      const bumpScale = isPerf ? 0 : graphicsQuality === 'low' ? 0.45 : 1.0;
      staticWorldMats.forEach((m) => {
        const saved = savedBumpTextures.get(m) ?? null;
        if (bumpScale <= 0) {
          m.bumpTexture = null;
        } else {
          m.bumpTexture = saved;
          if (saved) saved.level = bumpScale * 0.72;
        }
      });
    }

    if (appliedShadowQuality !== shadowQuality) {
      appliedShadowQuality = shadowQuality;
      const targetSize =
        shadowQuality === 'off' ? 0 : shadowQuality === 'low' ? 512 : shadowQuality === 'high' ? 1536 : 2048;
      if (targetSize === 0) {
        shadowGen.dispose();
      } else if (shadowGen.getShadowMap()?.getSize().width !== targetSize) {
        shadowGen.dispose();
        shadowGen = new ShadowGenerator(targetSize, sunLight);
        shadowGen.usePercentageCloserFiltering = shadowQuality !== 'low';
        shadowGen.bias = 0.00055;
        shadowGen.normalBias = 0.015;
        shadowCasters.forEach((m) => shadowGen.addShadowCaster(m, false));
      }
    }
  };

  // Raycast helpers against colliders + ground heightfield
  const raycastBox = (
    origin: Vector3,
    dir: Vector3,
    box: ColliderBox,
    maxDist: number,
    outNormal?: Vector3
  ): number | null => {
    let tmin = 0.01;
    let tmax = maxDist;
    let hitAxis = -1;
    let hitSign = 0;

    // X
    if (Math.abs(dir.x) < 1e-6) {
      if (origin.x < box.minX || origin.x > box.maxX) return null;
    } else {
      const inv = 1 / dir.x;
      let t1 = (box.minX - origin.x) * inv;
      let t2 = (box.maxX - origin.x) * inv;
      let s = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        s = 1;
      }
      if (t1 > tmin) {
        tmin = t1;
        hitAxis = 0;
        hitSign = s;
      }
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }

    // Y
    if (Math.abs(dir.y) < 1e-6) {
      if (origin.y < box.minY || origin.y > box.maxY) return null;
    } else {
      const inv = 1 / dir.y;
      let t1 = (box.minY - origin.y) * inv;
      let t2 = (box.maxY - origin.y) * inv;
      let s = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        s = 1;
      }
      if (t1 > tmin) {
        tmin = t1;
        hitAxis = 1;
        hitSign = s;
      }
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }

    // Z
    if (Math.abs(dir.z) < 1e-6) {
      if (origin.z < box.minZ || origin.z > box.maxZ) return null;
    } else {
      const inv = 1 / dir.z;
      let t1 = (box.minZ - origin.z) * inv;
      let t2 = (box.maxZ - origin.z) * inv;
      let s = -1;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
        s = 1;
      }
      if (t1 > tmin) {
        tmin = t1;
        hitAxis = 2;
        hitSign = s;
      }
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }

    if (outNormal) {
      outNormal.set(
        hitAxis === 0 ? hitSign : 0,
        hitAxis === 1 ? hitSign : 0,
        hitAxis === 2 ? hitSign : 0
      );
      if (hitAxis === -1) outNormal.set(-dir.x, -dir.y, -dir.z).normalize();
    }
    return tmin;
  };

  const _tmpNormal = new Vector3();
  const raycastSurface = (origin: Vector3, dir: Vector3, maxDist: number, outHit: DebrisHit): boolean => {
    let bestDist = maxDist;
    let bestSurface: DebrisSurfaceKind = 'mud';
    let hitFound = false;

    for (let i = 0; i < taggedBoxes.length; i++) {
      const tb = taggedBoxes[i];
      if (tb.box.disabled) continue;
      const d = raycastBox(origin, dir, tb.box, bestDist, _tmpNormal);
      if (d !== null && d < bestDist) {
        bestDist = d;
        bestSurface = tb.surface;
        outHit.normal.copyFrom(_tmpNormal);
        hitFound = true;
      }
    }

    // Step ray against terrain heightfield
    const step = 0.25;
    let prevT = 0;
    let prevDiff = origin.y - getGroundHeight(origin.x, origin.z);
    for (let t = step; t <= bestDist; t += step) {
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      const gy = getGroundHeight(px, pz);
      const diff = py - gy;
      if (diff <= 0 && prevDiff > 0) {
        const frac = prevDiff / (prevDiff - diff);
        const exactT = prevT + (t - prevT) * frac;
        if (exactT < bestDist) {
          bestDist = exactT;
          const hx = origin.x + dir.x * exactT;
          const hz = origin.z + dir.z * exactT;
          const eps = 0.2;
          const nx = getGroundHeight(hx - eps, hz) - getGroundHeight(hx + eps, hz);
          const nz = getGroundHeight(hx, hz - eps) - getGroundHeight(hx, hz + eps);
          outHit.normal.set(nx, eps * 2, nz).normalize();
          bestSurface = hz <= BAY_END_Z ? 'concrete' : 'mud';
          hitFound = true;
        }
        break;
      }
      prevT = t;
      prevDiff = diff;
    }

    if (!hitFound) return false;
    outHit.dist = bestDist;
    outHit.surface = bestSurface;
    return true;
  };

  const _rayHit: DebrisHit = { dist: 0, normal: new Vector3(0, 1, 0), surface: 'mud' };

  return {
    isTrainingRange: true,
    colliders,
    queryCollidersInAABB(minX, maxX, minZ, maxZ, out) {
      out.length = 0;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (c.disabled) continue;
        if (c.maxX >= minX && c.minX <= maxX && c.maxZ >= minZ && c.minZ <= maxZ) {
          out.push(c);
        }
      }
    },
    getGroundHeight,
    raycast(origin, dir, maxDist) {
      if (raycastSurface(origin, dir, maxDist, _rayHit)) {
        return _rayHit.dist;
      }
      return null;
    },
    raycastSurface,
    getFloorSurface(x, z, _refY, outFloor: DebrisFloorSample) {
      outFloor.y = getGroundHeight(x, z);
      outFloor.normal.set(0, 1, 0);
      outFloor.surface = z <= BAY_END_Z ? 'concrete' : 'mud';
    },
    isOnDuckboard: (_x, z) => z <= BAY_END_Z,
    getTunnelDarkness: (_x, _z) => 0,
    setOutdoorLightsExcluded(meshes, excluded) {
      if (excluded) {
        meshes.forEach((m) => {
          if (!sunLight.excludedMeshes.includes(m)) sunLight.excludedMeshes.push(m);
        });
      } else {
        sunLight.excludedMeshes = sunLight.excludedMeshes.filter((m) => !meshes.includes(m));
      }
    },
    addShadowCaster(mesh) {
      registerShadowCaster(mesh);
    },
    removeShadowCaster(mesh) {
      shadowGen.removeShadowCaster(mesh);
    },
    update(_elapsedSec, dt = 0.016) {
      const clampedDt = clamp(dt, 0.001, 0.05);
      for (let i = 0; i < plates.length; i++) {
        const p = plates[i];
        if (Math.abs(p.wobbleAngle) > 0.0005 || Math.abs(p.wobbleVel) > 0.001) {
          const springAcc = -48.0 * p.wobbleAngle - 6.8 * p.wobbleVel;
          p.wobbleVel += springAcc * clampedDt;
          p.wobbleAngle += p.wobbleVel * clampedDt;
          p.wobbleAngle = clamp(p.wobbleAngle, -0.35, 0.55);
          p.pivot.rotation.x = p.wobbleAngle;
        }
      }
    },
    applyTreeBulletDamage() {
      return { felledNow: false, cutY: 0 };
    },
    getTreeAttachNode() {
      return null;
    },
    consumeTreeEvents() {
      return [];
    },
    getPhysicsWorldSnapshot(): PhysicsWorldSnapshot {
      return {
        heights,
        stride: GRID_RES + 1,
        gridRes: GRID_RES,
        cellSize: CELL_SIZE,
        terrainHalf: TERRAIN_HALF,
        staticBoxes: colliders,
        orientedBoxes: [],
        staticCapsules: [],
        treeStandingColliders: [],
      };
    },
    getPhysicsDynamicTreeDelta(): PhysicsDynamicTreeDelta {
      return {
        version: 0,
        disabledStandingIndices: [],
        activeStumpColliders: [],
        fallenCapsules: [],
      };
    },
    resetDestructibles() {
      resetPlates();
    },
    applyLightingPreset(preset) {
      currentLightingPreset = preset;
      applyLightingPreset(preset);
      void currentLightingPreset;
    },
    setZombieMood() {},
    applyGraphicsQuality,
    whenReady: () => Promise.resolve(),
    dispose() {
      worldDisposed = true;
      void worldDisposed;
      resetPlates();
      shadowGen.dispose();
      envCubeTex.dispose();
      hemiLight.dispose();
      sunLight.dispose();
      disposableNodes.forEach((n) => n.dispose());
    },
    getTrainingSpawn: () => ({ x: 0, z: -11.35, yaw: 0 }),
    getWeaponBenchSlots: () => benchSlots,
    raycastTargetPlate,
    registerPlateHitVisual,
    setPlatesVisible,
    resetPlates,
  };
}
