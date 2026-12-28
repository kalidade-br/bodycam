import {
  AbstractMesh,
  BaseTexture,
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  DynamicTexture,
  Engine,
  HemisphericLight,
  InstancedMesh,
  MaterialPluginBase,
  Matrix,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  PointLight,
  Quaternion,
  RawCubeTexture,
  RenderTargetTexture,
  Scene,
  ShadowGenerator,
  SpotLight,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import {
  detectTouchDevice,
  resolvePublicAssetUrl,
  type GraphicsQuality,
  type LightingPreset,
  type ShadowQuality,
  type WeaponId,
} from '../types/bodycam';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  disabled?: boolean;
}

export type DebrisSurfaceKind =
  | 'mud'
  | 'wood'
  | 'tree'
  | 'metal'
  | 'brick'
  | 'concrete'
  | 'sandbag'
  | 'puddle';

export interface DebrisHit {
  dist: number;
  normal: Vector3;
  surface: DebrisSurfaceKind;
  treeId?: number;
  exitDist?: number;
  hitRadius?: number;
}

export interface DebrisFloorSample {
  y: number;
  normal: Vector3;
  surface: DebrisSurfaceKind;
}

export interface TreeCrashEvent {
  kind: 'creak' | 'crash';
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  length: number;
}

export interface PhysicsOrientedBox {
  cx: number;
  cy: number;
  cz: number;
  halfW: number;
  halfH: number;
  halfD: number;
  nx: number;
  nz: number;
  dirX: number;
  dirZ: number;
  pitch?: number;
}

export interface PhysicsTrunkCapsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
}

export interface PhysicsWorldSnapshot {
  heights: Float32Array;
  stride: number;
  gridRes: number;
  cellSize: number;
  terrainHalf: number;
  staticBoxes: ColliderBox[];
  orientedBoxes: PhysicsOrientedBox[];
  staticCapsules: PhysicsTrunkCapsule[];
  treeStandingColliders: ColliderBox[];
}

export interface PhysicsDynamicTreeDelta {
  version: number;
  disabledStandingIndices: number[];
  activeStumpColliders: ColliderBox[];
  fallenCapsules: PhysicsTrunkCapsule[];
}

export interface VegetationPusher {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  vx?: number;
  vz?: number;
}

export interface TrenchWorld {
  colliders: ColliderBox[];
  queryCollidersInAABB: (minX: number, maxX: number, minZ: number, maxZ: number, out: ColliderBox[]) => void;
  getGroundHeight: (x: number, z: number) => number;
  raycast: (origin: Vector3, dir: Vector3, maxDist: number) => number | null;
  raycastSurface: (origin: Vector3, dir: Vector3, maxDist: number, outHit: DebrisHit) => boolean;
  getFloorSurface: (x: number, z: number, refY: number, outFloor: DebrisFloorSample) => void;
  isOnDuckboard: (x: number, z: number) => boolean;
  getTunnelDarkness: (x: number, z: number, y?: number) => number;
  setOutdoorLightsExcluded: (meshes: AbstractMesh[], excluded: boolean) => void;
  addShadowCaster: (mesh: AbstractMesh) => void;
  removeShadowCaster: (mesh: AbstractMesh) => void;
  setVegetationPushers?: (pushers: ReadonlyArray<VegetationPusher>) => void;
  update: (elapsedSec: number, dt?: number) => void;
  applyTreeBulletDamage: (
    treeId: number,
    impactPoint: Vector3,
    shotDir: Vector3,
    damage: number
  ) => { felledNow: boolean; cutY: number };
  getTreeAttachNode: (treeId: number, worldY?: number) => TransformNode | null;
  consumeTreeEvents: () => TreeCrashEvent[];
  getPhysicsWorldSnapshot: () => PhysicsWorldSnapshot;
  getPhysicsDynamicTreeDelta: () => PhysicsDynamicTreeDelta;
  resetDestructibles: () => void;
  applyLightingPreset: (preset: LightingPreset) => void;
  setZombieMood: (enabled: boolean) => void;
  applyGraphicsQuality: (graphicsQuality: GraphicsQuality, shadowQuality: ShadowQuality) => void;
  whenReady: () => Promise<void>;
  dispose: () => void;
}

interface TrenchSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
  depth: number;
  hasDuckboard?: boolean;
  isUnderground?: boolean;
}

interface CraterDef {
  x: number;
  z: number;
  radius: number;
  depth: number;
  hasPuddle?: boolean;
}

interface RampCut {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
  startY: number;
  endY: number;
}

const IS_MOBILE = detectTouchDevice();
const TERRAIN_HALF = 60;
const CELL_SIZE = IS_MOBILE ? 0.375 : 0.25; // 0.25m desktop / 0.375m mobile for crisp small holes & micro-undulations
const GRID_RES = Math.round((TERRAIN_HALF * 2) / CELL_SIZE); // 320 (mobile) or 480 (desktop) — both divisible by 8

function distToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { dist: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 0.0001 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  const cx = ax + vx * t;
  const cz = az + vz * t;
  return { dist: Math.hypot(px - cx, pz - cz), t };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function terrainNoise(x: number, z: number): number {
  const n1 = Math.sin(x * 0.13 + z * 0.10) * Math.cos(z * 0.15 - x * 0.08);
  const n2 = Math.sin(x * 0.42 - z * 0.36) * Math.cos(x * 0.29 + z * 0.44);
  const n3 = Math.cos(x * 1.15 + z * 0.96) * Math.sin(z * 1.24 - x * 0.88);
  const n4 = Math.sin(x * 2.55 - z * 2.25) * Math.cos(x * 2.10 + z * 2.68);
  const n5 = Math.sin(x * 4.85 + z * 4.35);
  return n1 * 0.19 + n2 * 0.095 + n3 * 0.042 + n4 * 0.022 + n5 * 0.011;
}

class WarEarthTerrainPlugin extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, 'WarEarthTerrainPlugin', 200, { WAR_EARTH_TERRAIN: true }, true, true);
  }

  getClassName(): string {
    return 'WarEarthTerrainPlugin';
  }

  getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        float warHash2(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float warNoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = warHash2(i);
          float b = warHash2(i + vec2(1.0, 0.0));
          float c = warHash2(i + vec2(0.0, 1.0));
          float d = warHash2(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }
        float warFbm2(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            v += a * warNoise2(p);
            p = rot * p * 2.04 + vec2(17.1, 31.7);
            a *= 0.5;
          }
          return v;
        }
        float warFbm2Fast(vec2 p) {
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          return 0.67 * warNoise2(p) + 0.33 * warNoise2(rot * p * 2.04 + vec2(17.1, 31.7));
        }
      `,
      CUSTOM_FRAGMENT_UPDATE_ALBEDO: `
        #ifdef ALBEDO
          vec2 warUvA = vPositionW.xz * 0.36;
          mat2 warRotA = mat2(0.829, -0.559, 0.559, 0.829);
          vec2 warUvB = (warRotA * vPositionW.xz) * 0.145 + vec2(0.37, 0.71);
          vec2 warUvDetail = vPositionW.xz * 0.88 + vec2(0.19, 0.43);

          float warMacro = warFbm2(vPositionW.xz * 0.17);
          float warMicro = warFbm2(vPositionW.xz * 0.85);
          float warBlend = smoothstep(0.24, 0.76, warMacro * 0.68 + warMicro * 0.32);

          vec3 texTopA = texture2D(albedoSampler, warUvA).rgb;
          vec3 texTopB = texture2D(albedoSampler, warUvB).rgb;
          vec3 texDetail = texture2D(albedoSampler, warUvDetail).rgb;
          vec3 topEarth = mix(texTopA, texTopB, warBlend);
          topEarth = mix(topEarth, topEarth * (0.68 + 0.64 * texDetail), 0.34);

          #ifdef NORMAL
            vec3 wn = normalize(vNormalW);
          #else
            vec3 wn = vec3(0.0, 1.0, 0.0);
          #endif
          float wallFactor = smoothstep(0.42, 0.92, 1.0 - abs(wn.y));
          if (wallFactor > 0.01) {
            vec3 texWallX = texture2D(albedoSampler, vec2(vPositionW.z * 0.44, vPositionW.y * 0.58 + warMacro * 0.15)).rgb;
            vec3 texWallZ = texture2D(albedoSampler, vec2(vPositionW.x * 0.44, vPositionW.y * 0.58 + warMicro * 0.15)).rgb;
            float sideBias = abs(wn.x) / (abs(wn.x) + abs(wn.z) + 0.001);
            vec3 wallEarth = mix(texWallZ, texWallX, sideBias);
            float strata = 0.80 + 0.34 * sin(vPositionW.y * 9.5 + (warNoise2(vPositionW.xz * 1.4) * 0.65 + warMicro * 0.35) * 3.8);
            wallEarth *= clamp(strata, 0.68, 1.10);
            topEarth = mix(topEarth, wallEarth, wallFactor * 0.88);
          }

          // Subtle ash, scorched mud & damp clay variation across the battlefield
          float ashPatch = smoothstep(0.55, 0.88, warNoise2(vPositionW.xz * 0.24 + vec2(11.3, 5.7)) * 0.65 + warMacro * 0.35);
          float dampDepth = smoothstep(0.18, -2.05, vPositionW.y);
          vec3 mudTint = mix(vec3(1.03, 1.00, 0.96), vec3(0.76, 0.72, 0.68), ashPatch * 0.42);
          mudTint *= mix(1.0, 0.68, dampDepth * (0.45 + 0.55 * warMicro));
          topEarth *= mudTint;

          #ifdef GAMMAALBEDO
            surfaceAlbedo = vAlbedoColor.rgb * toLinearSpace(topEarth) * albedoInfos.y;
          #else
            surfaceAlbedo = vAlbedoColor.rgb * topEarth * albedoInfos.y;
          #endif
          #if defined(VERTEXCOLOR) || defined(INSTANCESCOLOR) && defined(INSTANCES)
            surfaceAlbedo *= vColor.rgb;
          #endif
        #endif
      `,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        #if defined(NORMAL) && defined(BUMP)
          vec3 warGeoN = normalize(vNormalW);
          float wallSlope = smoothstep(0.32, 0.88, 1.0 - abs(warGeoN.y));
          if (wallSlope > 0.02) {
            vec2 wallUv = abs(warGeoN.x) > abs(warGeoN.z)
              ? vec2(vPositionW.z * 0.44, vPositionW.y * 0.58)
              : vec2(vPositionW.x * 0.44, vPositionW.y * 0.58);
            vec3 wallBumpSample = texture2D(bumpSampler, wallUv).xyz * 2.0 - 1.0;
            vec3 tAxis = abs(warGeoN.x) > abs(warGeoN.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
            vec3 bAxis = vec3(0.0, 1.0, 0.0);
            vec3 wallPerturbedN = normalize(warGeoN + (tAxis * wallBumpSample.x + bAxis * wallBumpSample.y) * (vBumpInfos.y * 0.65));
            normalW = normalize(mix(normalW, wallPerturbedN, wallSlope * 0.85));
          }
        #endif
      `,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        #if defined(METALLICWORKFLOW) && defined(NORMAL)
          float mudWetNoise = warFbm2Fast(vPositionW.xz * 0.92 + vec2(4.2, 9.1));
          float lowBasin = smoothstep(-0.08, -1.98, vPositionW.y);
          float puddleMask = smoothstep(0.50, 0.80, mudWetNoise * 0.65 + lowBasin * 0.55);
          float pitDamp = smoothstep(-0.04, -0.34, vPositionW.y) * smoothstep(0.46, 0.72, mudWetNoise);
          float wetFactor = clamp(max(puddleMask * 0.85, pitDamp * 0.72), 0.0, 0.92);
          metallicRoughness.g = mix(0.88, 0.24, wetFactor);
        #endif
      `,
    };
  }
}

const GROUND_TEXTURE_URL = resolvePublicAssetUrl('/assets/trench_war_earth.jpg');

function createMudTexture(
  scene: Scene,
  isDisposed: () => boolean,
  isMobile: boolean
): { albedo: Texture; groundBump: DynamicTexture; propBump: DynamicTexture; readyPromise: Promise<void> } {
  const uScale = 42;
  const vScale = 42;

  let albedo: Texture;
  let mobileAlbedoDyn: DynamicTexture | null = null;
  let texLoadPromise: Promise<void>;
  if (isMobile) {
    mobileAlbedoDyn = new DynamicTexture('mudAlbedoTex', { width: 1024, height: 1024 }, scene, true);
    const actx = mobileAlbedoDyn.getContext() as unknown as CanvasRenderingContext2D;
    actx.fillStyle = '#3c342c';
    actx.fillRect(0, 0, 1024, 1024);
    mobileAlbedoDyn.update();
    albedo = mobileAlbedoDyn;
    texLoadPromise = Promise.resolve();
  } else {
    albedo = new Texture(GROUND_TEXTURE_URL, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
    albedo.name = 'mudAlbedoTex';
    texLoadPromise = new Promise<void>((resolve) => {
      if (albedo.isReady()) {
        resolve();
        return;
      }
      const timeoutId = window.setTimeout(resolve, 6000);
      albedo.onLoadObservable.addOnce(() => {
        window.clearTimeout(timeoutId);
        resolve();
      });
    });
  }
  albedo.wrapU = Texture.WRAP_ADDRESSMODE;
  albedo.wrapV = Texture.WRAP_ADDRESSMODE;
  albedo.uScale = uScale;
  albedo.vScale = vScale;
  albedo.anisotropicFilteringLevel = isMobile ? 2 : 8;

  const bumpW = isMobile ? 512 : 1024;
  const bumpH = isMobile ? 512 : 1024;
  const groundBump = new DynamicTexture('groundMudNormalTex', { width: bumpW, height: bumpH }, scene, true);
  const gctx = groundBump.getContext() as unknown as CanvasRenderingContext2D;
  gctx.fillStyle = 'rgb(128, 128, 255)';
  gctx.fillRect(0, 0, bumpW, bumpH);
  groundBump.update();
  groundBump.wrapU = Texture.WRAP_ADDRESSMODE;
  groundBump.wrapV = Texture.WRAP_ADDRESSMODE;
  groundBump.uScale = uScale;
  groundBump.vScale = vScale;
  groundBump.anisotropicFilteringLevel = isMobile ? 2 : 8;

  // Derive seamless wrap-around tangent-space normal map from soil photo luminance
  const imgLoadPromise = new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      resolve();
    };
    const timeoutId = window.setTimeout(finish, 6000);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        if (isDisposed()) return;
        if (mobileAlbedoDyn) {
          const actx = mobileAlbedoDyn.getContext() as unknown as CanvasRenderingContext2D;
          actx.drawImage(img, 0, 0, 1024, 1024);
          mobileAlbedoDyn.update();
        }
        const offscreen = document.createElement('canvas');
        offscreen.width = bumpW;
        offscreen.height = bumpH;
        const octx = offscreen.getContext('2d', { willReadFrequently: true });
        if (!octx) return;
        octx.drawImage(img, 0, 0, bumpW, bumpH);
        const src = octx.getImageData(0, 0, bumpW, bumpH).data;
        const lum = new Float32Array(bumpW * bumpH);
        for (let i = 0; i < lum.length; i++) {
          const p = i * 4;
          lum[i] = (0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]) / 255;
        }

        const outImg = gctx.createImageData(bumpW, bumpH);
        const out = outImg.data;
        const strength = isMobile ? 2.4 : 3.0;
        const sampleL = (x: number, y: number) => {
          const wx = ((x % bumpW) + bumpW) % bumpW;
          const wy = ((y % bumpH) + bumpH) % bumpH;
          return lum[wy * bumpW + wx];
        };

        for (let y = 0; y < bumpH; y++) {
          for (let x = 0; x < bumpW; x++) {
            const dx =
              sampleL(x + 1, y - 1) + 2 * sampleL(x + 1, y) + sampleL(x + 1, y + 1) -
              (sampleL(x - 1, y - 1) + 2 * sampleL(x - 1, y) + sampleL(x - 1, y + 1));
            const dy =
              sampleL(x - 1, y + 1) + 2 * sampleL(x, y + 1) + sampleL(x + 1, y + 1) -
              (sampleL(x - 1, y - 1) + 2 * sampleL(x, y - 1) + sampleL(x + 1, y - 1));

            const nx = -dx * strength;
            const ny = -dy * strength;
            const nz = 1.0;
            const invLen = 1 / Math.hypot(nx, ny, nz);
            const p = (y * bumpW + x) * 4;
            out[p] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
            out[p + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
            out[p + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
            out[p + 3] = 255;
          }
        }
        gctx.putImageData(outImg, 0, 0);
        groundBump.update();
      } finally {
        finish();
      }
    };
    img.onerror = finish;
    img.src = GROUND_TEXTURE_URL;
  });

  const propSize = 256;
  const propBump = new DynamicTexture('mudBumpTex', { width: propSize, height: propSize }, scene, true);
  const bctx = propBump.getContext() as unknown as CanvasRenderingContext2D;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, propSize, propSize);
  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * propSize;
    const y = Math.random() * propSize;
    const g = 65 + Math.floor(Math.random() * 125);
    bctx.fillStyle = `rgb(${g},${g},${g})`;
    bctx.fillRect(x, y, 2, 2);
  }
  propBump.update();
  propBump.wrapU = Texture.WRAP_ADDRESSMODE;
  propBump.wrapV = Texture.WRAP_ADDRESSMODE;
  propBump.uScale = 20;
  propBump.vScale = 20;

  return {
    albedo,
    groundBump,
    propBump,
    readyPromise: Promise.all([texLoadPromise, imgLoadPromise]).then(() => undefined),
  };
}

function detHash2D(x: number, y: number, seed = 1337): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function createNormalTextureFromHeight(
  name: string,
  heightBuf: Float32Array,
  size: number,
  strength: number,
  scene: Scene,
  uScale = 1,
  vScale = 1
): DynamicTexture {
  const bump = new DynamicTexture(name, { width: size, height: size }, scene, true);
  const ctx = bump.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  const out = img.data;
  const at = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightBuf[wy * size + wx];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx =
        at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy =
        at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      const nx = -dx * strength;
      const ny = -dy * strength;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const p = (y * size + x) * 4;
      out[p] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      out[p + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      out[p + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      out[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  bump.update();
  bump.wrapU = Texture.WRAP_ADDRESSMODE;
  bump.wrapV = Texture.WRAP_ADDRESSMODE;
  bump.uScale = uScale;
  bump.vScale = vScale;
  return bump;
}

function createWoodTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const S = 512;
  const tex = new DynamicTexture('timberWoodTex', { width: S, height: S }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(S, S);
  const data = img.data;
  const hBuf = new Float32Array(S * S);

  const planks = 6;
  const plankH = S / planks;
  for (let y = 0; y < S; y++) {
    const plankIdx = Math.floor(y / plankH);
    const localY = (y % plankH) / plankH;
    const gapMask = smoothstep(0.0, 0.055, localY) * (1 - smoothstep(0.945, 1.0, localY));
    const plankTint = 0.88 + detHash2D(plankIdx, 3, 19) * 0.24;
    const phaseOff = detHash2D(plankIdx, 9, 41) * 40;

    for (let x = 0; x < S; x++) {
      const grain =
        Math.sin((localY * 22 + Math.sin(x * 0.025 + phaseOff) * 2.2) * Math.PI) * 0.5 + 0.5;
      const fine = detHash2D(x * 0.35, y * 1.8, plankIdx * 7 + 5);
      const fiber = grain * 0.65 + fine * 0.35;
      const dirtStreak = Math.sin(x * 0.032 + plankIdx) * 0.5 + 0.5;

      // Subtle weathered nail heads at x=22 and x=490
      const dNailA = Math.hypot(x - 22, (localY - 0.5) * plankH);
      const dNailB = Math.hypot(x - (S - 22), (localY - 0.5) * plankH);
      const nail = dNailA < 4.2 || dNailB < 4.2 ? 1 : 0;

      const baseShade = (42 + fiber * 36) * plankTint * (0.42 + 0.58 * gapMask);
      const r = nail ? 28 : Math.min(255, Math.round(baseShade * (1.28 - dirtStreak * 0.14)));
      const g = nail ? 27 : Math.min(255, Math.round(baseShade * (1.03 - dirtStreak * 0.10)));
      const b = nail ? 25 : Math.min(255, Math.round(baseShade * (0.76 - dirtStreak * 0.06)));

      const idx = y * S + x;
      const p = idx * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = 255;

      hBuf[idx] = gapMask * (0.35 + fiber * 0.52) + (nail ? 0.22 : 0);
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const bump = createNormalTextureFromHeight('timberWoodBumpTex', hBuf, S, 2.4, scene);
  return { albedo: tex, bump };
}

function createBarkTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const S = 512;
  const tex = new DynamicTexture('charredBarkTex', { width: S, height: S }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(S, S);
  const data = img.data;
  const hBuf = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const furrow = Math.sin(x * 0.14 + Math.sin(y * 0.038) * 2.4) * 0.5 + 0.5;
      const ridge = Math.pow(furrow, 0.72);
      const micro = detHash2D(x * 0.5, y * 0.22, 83);
      const scorch = smoothstep(0.42, 0.86, Math.sin(y * 0.018 + x * 0.008) * 0.5 + 0.5);
      const shade = (28 + ridge * 46 + micro * 18) * (1 - scorch * 0.28);

      const idx = y * S + x;
      const p = idx * 4;
      data[p] = Math.min(255, Math.round(shade * 1.16));
      data[p + 1] = Math.min(255, Math.round(shade * 1.02));
      data[p + 2] = Math.min(255, Math.round(shade * 0.90));
      data[p + 3] = 255;
      hBuf[idx] = ridge * 0.78 + micro * 0.22;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const bump = createNormalTextureFromHeight('charredBarkBumpTex', hBuf, S, 3.2, scene);
  return { albedo: tex, bump };
}

function createRuinedBrickTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const S = 512;
  const tex = new DynamicTexture('ruinedBrickTex', { width: S, height: S }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(S, S);
  const data = img.data;
  const hBuf = new Float32Array(S * S);

  const rowH = 32;
  const colW = 64;
  for (let y = 0; y < S; y++) {
    const row = Math.floor(y / rowH);
    const ly = y % rowH;
    const isHJoint = ly < 3 || ly >= rowH - 2;
    const offset = (row % 2) * (colW / 2);
    for (let x = 0; x < S; x++) {
      const shiftedX = (x + offset) % S;
      const col = Math.floor(shiftedX / colW);
      const lx = shiftedX % colW;
      const isVJoint = lx < 3 || lx >= colW - 2;
      const isMortar = isHJoint || isVJoint;
      const grit = detHash2D(x * 0.7, y * 0.7, 307);
      const brickTone = 0.78 + detHash2D(col, row, 91) * 0.42;
      const soot = smoothstep(0.55, 0.95, Math.sin(x * 0.015 + y * 0.018) * 0.5 + 0.5);

      let r: number;
      let g: number;
      let b: number;
      let hVal: number;
      if (isMortar) {
        const m = 66 + grit * 26;
        r = m * 1.02;
        g = m * 0.99;
        b = m * 0.94;
        hVal = 0.16 + grit * 0.14;
      } else {
        const base = (78 + grit * 28) * brickTone * (1 - soot * 0.35);
        r = Math.min(255, base * 1.18);
        g = Math.min(255, base * 0.96);
        b = Math.min(255, base * 0.84);
        hVal = 0.68 + grit * 0.28;
      }

      const idx = y * S + x;
      const p = idx * 4;
      data[p] = Math.round(r);
      data[p + 1] = Math.round(g);
      data[p + 2] = Math.round(b);
      data[p + 3] = 255;
      hBuf[idx] = hVal;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 2;
  tex.vScale = 2;
  const bump = createNormalTextureFromHeight('ruinedBrickBumpTex', hBuf, S, 2.8, scene, 2, 2);
  return { albedo: tex, bump };
}

function createCorrugatedIronTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const S = 512;
  const tex = new DynamicTexture('corrugatedIronTex', { width: S, height: S }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(S, S);
  const data = img.data;
  const hBuf = new Float32Array(S * S);

  const waves = 14;
  for (let y = 0; y < S; y++) {
    const seam = y < 4 || y > S - 5 ? 0.55 : 1.0;
    for (let x = 0; x < S; x++) {
      const wavePhase = (x / S) * waves * Math.PI * 2;
      const waveH = Math.sin(wavePhase) * 0.5 + 0.5;
      const spangle = detHash2D(Math.floor(x / 3), Math.floor(y / 3), 512);
      const rustNoise =
        (Math.sin(x * 0.03 + y * 0.025) * 0.5 + 0.5) * 0.55 + detHash2D(x * 0.2, y * 0.2, 99) * 0.45;
      const rust = smoothstep(0.56, 0.82, rustNoise + (1 - waveH) * 0.18);

      const zinc = (58 + waveH * 42 + spangle * 16) * seam;
      const r = zinc * (1 - rust) + (82 + spangle * 28) * rust;
      const g = zinc * (1 - rust) + (48 + spangle * 18) * rust;
      const b = zinc * (1 - rust) + (32 + spangle * 12) * rust;

      const idx = y * S + x;
      const p = idx * 4;
      data[p] = Math.min(255, Math.round(r));
      data[p + 1] = Math.min(255, Math.round(g));
      data[p + 2] = Math.min(255, Math.round(b));
      data[p + 3] = 255;
      hBuf[idx] = waveH * 0.85 * seam + rust * 0.08 + spangle * 0.06;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const bump = createNormalTextureFromHeight('corrugatedIronBumpTex', hBuf, S, 3.4, scene);
  return { albedo: tex, bump };
}

function createSandbagTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const S = 512;
  const tex = new DynamicTexture('sandbagBurlapTex', { width: S, height: S }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(S, S);
  const data = img.data;
  const hBuf = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const seamFade = smoothstep(0, 14, y) * smoothstep(0, 14, S - 1 - y);
    for (let x = 0; x < S; x++) {
      const warp = Math.sin(x * 0.78) * 0.5 + 0.5;
      const weft = Math.sin(y * 0.78) * 0.5 + 0.5;
      const weave = (warp * 0.52 + weft * 0.48) * 0.7 + detHash2D(x * 0.5, y * 0.5, 221) * 0.3;
      const mudPatch = smoothstep(0.52, 0.86, Math.sin(x * 0.025 - y * 0.019) * 0.5 + 0.5);
      const dirt = (0.72 + weave * 0.36) * (0.68 + 0.32 * seamFade) * (1 - mudPatch * 0.24);

      const idx = y * S + x;
      const p = idx * 4;
      data[p] = Math.min(255, Math.round(118 * dirt));
      data[p + 1] = Math.min(255, Math.round(104 * dirt));
      data[p + 2] = Math.min(255, Math.round(80 * dirt));
      data[p + 3] = 255;
      hBuf[idx] = weave * 0.75 * seamFade + 0.15;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const bump = createNormalTextureFromHeight('sandbagBurlapBumpTex', hBuf, S, 2.6, scene);
  return { albedo: tex, bump };
}

/**
 * Builds a single unified dead tree mesh with root flares (-0.8m anchor)
 * and firmly attached broken branches so nothing can ever float.
 */
function buildDeadTreeArchetype(
  name: string,
  height: number,
  baseRadius: number,
  seedOffset: number,
  mat: PBRMaterial,
  scene: Scene
): Mesh {
  const parts: Mesh[] = [];

  // Main trunk anchored from y = -0.8 up to y = height - 0.8
  const trunk = MeshBuilder.CreateCylinder(
    `${name}_trunk`,
    {
      diameterTop: baseRadius * 0.26,
      diameterBottom: baseRadius * 2.0,
      height,
      tessellation: 14,
    },
    scene
  );
  trunk.position.y = height * 0.5 - 0.8;
  parts.push(trunk);

  // 3 gnarled root buttresses embedded into the ground
  for (let r = 0; r < 3; r++) {
    const yaw = (r * Math.PI * 2) / 3 + seedOffset;
    const root = MeshBuilder.CreateCylinder(
      `${name}_root_${r}`,
      { diameterTop: baseRadius * 0.45, diameterBottom: baseRadius * 0.85, height: 1.5, tessellation: 5 },
      scene
    );
    root.position.set(Math.cos(yaw) * baseRadius * 0.85, -0.25, Math.sin(yaw) * baseRadius * 0.85);
    root.rotation.set(0, -yaw, -0.68);
    parts.push(root);
  }

  // 4 broken branch stubs anchored directly inside the trunk center
  for (let b = 0; b < 4; b++) {
    const frac = 0.42 + b * 0.14;
    const by = height * frac - 0.8;
    const bLen = 1.4 + ((b + seedOffset) % 2) * 0.7;
    const bYaw = b * 1.9 + seedOffset * 2.1;

    const br = MeshBuilder.CreateCylinder(
      `${name}_br_${b}`,
      { diameterTop: 0.025, diameterBottom: 0.085, height: bLen, tessellation: 5 },
      scene
    );
    // Pivot midpoint outward from exact trunk center (0, by, 0)
    const tilt = 0.88 + (b % 2) * 0.25;
    const dx = Math.sin(tilt) * (bLen * 0.42);
    const dy = Math.cos(tilt) * (bLen * 0.42);
    br.position.set(Math.cos(bYaw) * dx, by + dy, Math.sin(bYaw) * dx);
    br.rotation.set(0, -bYaw, -tilt);
    parts.push(br);
  }

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = name;
  merged.material = mat;
  merged.receiveShadows = true;
  merged.isVisible = false;
  return merged;
}

function createConcreteTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const S = 512;
  const tex = new DynamicTexture('concreteTex', { width: S, height: S }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const img = ctx.createImageData(S, S);
  const data = img.data;
  const hBuf = new Float32Array(S * S);

  for (let y = 0; y < S; y++) {
    const seamY = y % 128 < 3 ? 0.55 : 1.0;
    for (let x = 0; x < S; x++) {
      const grit = detHash2D(x * 0.65, y * 0.65, 411);
      const blotch = Math.sin(x * 0.02 + y * 0.024) * 0.5 + 0.5;
      const base = (86 + grit * 34 - blotch * 14) * seamY;
      const idx = y * S + x;
      const p = idx * 4;
      data[p] = Math.round(base * 1.02);
      data[p + 1] = Math.round(base);
      data[p + 2] = Math.round(base * 0.95);
      data[p + 3] = 255;
      hBuf[idx] = (0.45 + grit * 0.45) * seamY;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  const bump = createNormalTextureFromHeight('concreteBumpTex', hBuf, S, 2.2, scene);
  return { albedo: tex, bump };
}

function createInnerWoodFiberTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('innerWoodFiberTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#c49b63';
  ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 2) {
    const tone = 148 + Math.floor(Math.random() * 58);
    ctx.fillStyle = `rgba(${tone + 18}, ${tone - 12}, ${tone - 56}, 0.52)`;
    ctx.fillRect(x, 0, 2, 256);
  }
  for (let i = 0; i < 480; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(235, 206, 152, 0.36)' : 'rgba(96, 64, 32, 0.30)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 10 + Math.random() * 24);
  }
  tex.update();
  return tex;
}

function createArmorSteelTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('armorSteelTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#3c403a';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = i % 4 === 0 ? 'rgba(92, 56, 34, 0.28)' : 'rgba(98, 104, 108, 0.16)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 4 + Math.random() * 14, 2 + Math.random() * 6);
  }
  for (let x = 14; x < 256; x += 28) {
    for (const ry of [14, 242]) {
      ctx.fillStyle = 'rgba(24, 24, 22, 0.65)';
      ctx.beginPath();
      ctx.arc(x, ry, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(130, 136, 138, 0.45)';
      ctx.beginPath();
      ctx.arc(x - 1, ry - 1, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  tex.update();
  return tex;
}

function createAmmoCrateTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('ammoCrateTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#3d422d';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    const shade = 44 + Math.floor(Math.random() * 24);
    ctx.fillStyle = `rgba(${shade + 8}, ${shade + 12}, ${shade - 8}, 0.42)`;
    ctx.fillRect(0, y, 256, 2);
  }
  ctx.fillStyle = 'rgba(22, 24, 18, 0.55)';
  ctx.fillRect(0, 62, 256, 4);
  ctx.fillRect(0, 126, 256, 4);
  ctx.fillRect(0, 190, 256, 4);
  ctx.fillStyle = '#2d3025';
  ctx.fillRect(0, 0, 22, 256);
  ctx.fillRect(234, 0, 22, 256);
  ctx.fillStyle = 'rgba(196, 174, 92, 0.48)';
  ctx.fillRect(42, 82, 172, 10);
  ctx.fillRect(58, 104, 140, 7);
  tex.update();
  return tex;
}

/**
 * Builds splintered stump & cut upper trunk meshes with raw inner-wood fibers at the fracture zone.
 */
function buildCutTreeArchetype(
  name: string,
  height: number,
  baseRadius: number,
  seedOffset: number,
  barkMat: PBRMaterial,
  innerWoodMat: PBRMaterial,
  scene: Scene
): {
  stumpBark: Mesh;
  stumpCore: Mesh;
  upperBark: Mesh;
  upperCore: Mesh;
} {
  // Stump bark cylinder extending downward from y = 0 to y = -2.4
  const stumpParts: Mesh[] = [];
  const stTrunk = MeshBuilder.CreateCylinder(
    `${name}_stBark`,
    { diameterTop: baseRadius * 1.72, diameterBottom: baseRadius * 2.18, height: 2.4, tessellation: 14 },
    scene
  );
  stTrunk.position.y = -1.2;
  stumpParts.push(stTrunk);
  const stumpBark = Mesh.MergeMeshes(stumpParts, true, true, undefined, false, false)!;
  stumpBark.material = barkMat;
  stumpBark.receiveShadows = true;
  stumpBark.isVisible = false;

  // Stump top splintered inner-wood spikes at y = 0
  const stCoreParts: Mesh[] = [];
  const stCap = MeshBuilder.CreateCylinder(
    `${name}_stCap`,
    { diameterTop: baseRadius * 1.56, diameterBottom: baseRadius * 1.66, height: 0.08, tessellation: 8 },
    scene
  );
  stCap.position.y = -0.02;
  stCoreParts.push(stCap);
  for (let s = 0; s < 6; s++) {
    const ang = (s / 6) * Math.PI * 2 + seedOffset;
    const rad = baseRadius * (0.28 + (s % 2) * 0.24);
    const spH = 0.14 + ((s * 7) % 5) * 0.045;
    const sp = MeshBuilder.CreateCylinder(
      `${name}_stSp_${s}`,
      { diameterTop: 0.008, diameterBottom: baseRadius * 0.34, height: spH, tessellation: 4 },
      scene
    );
    sp.position.set(Math.cos(ang) * rad, spH * 0.42, Math.sin(ang) * rad);
    sp.rotation.set((Math.sin(ang) - 0.3) * 0.18, ang, (Math.cos(ang) + 0.2) * 0.16);
    stCoreParts.push(sp);
  }
  const stumpCore = Mesh.MergeMeshes(stCoreParts, true, true, undefined, false, false)!;
  stumpCore.material = innerWoodMat;
  stumpCore.receiveShadows = true;
  stumpCore.isVisible = false;

  // Upper cut trunk (starts at y = 0 fracture butt, rises upward)
  const upHeight = Math.max(6.5, height - 2.0);
  const upParts: Mesh[] = [];
  const upTrunk = MeshBuilder.CreateCylinder(
    `${name}_upTrunk`,
    { diameterTop: baseRadius * 0.26, diameterBottom: baseRadius * 1.72, height: upHeight, tessellation: 14 },
    scene
  );
  upTrunk.position.y = upHeight * 0.5;
  upParts.push(upTrunk);

  for (let b = 0; b < 4; b++) {
    const frac = 0.32 + b * 0.17;
    const by = upHeight * frac;
    const bLen = 1.35 + ((b + seedOffset) % 2) * 0.65;
    const bYaw = b * 1.9 + seedOffset * 2.1;
    const br = MeshBuilder.CreateCylinder(
      `${name}_upBr_${b}`,
      { diameterTop: 0.025, diameterBottom: 0.085, height: bLen, tessellation: 5 },
      scene
    );
    const tilt = 0.88 + (b % 2) * 0.25;
    const dx = Math.sin(tilt) * (bLen * 0.42);
    const dy = Math.cos(tilt) * (bLen * 0.42);
    br.position.set(Math.cos(bYaw) * dx, by + dy, Math.sin(bYaw) * dx);
    br.rotation.set(0, -bYaw, -tilt);
    upParts.push(br);
  }
  const upperBark = Mesh.MergeMeshes(upParts, true, true, undefined, false, false)!;
  upperBark.material = barkMat;
  upperBark.receiveShadows = true;
  upperBark.isVisible = false;

  // Splintered raw inner wood butt on the bottom of the falling upper trunk
  const upCoreParts: Mesh[] = [];
  const upCap = MeshBuilder.CreateCylinder(
    `${name}_upCap`,
    { diameterTop: baseRadius * 1.66, diameterBottom: baseRadius * 1.54, height: 0.09, tessellation: 8 },
    scene
  );
  upCap.position.y = 0.02;
  upCoreParts.push(upCap);
  for (let s = 0; s < 6; s++) {
    const ang = (s / 6) * Math.PI * 2 + seedOffset + 0.5;
    const rad = baseRadius * (0.26 + (s % 2) * 0.26);
    const spH = 0.16 + ((s * 5) % 4) * 0.05;
    const sp = MeshBuilder.CreateCylinder(
      `${name}_upSp_${s}`,
      { diameterTop: baseRadius * 0.32, diameterBottom: 0.008, height: spH, tessellation: 4 },
      scene
    );
    sp.position.set(Math.cos(ang) * rad, -spH * 0.38, Math.sin(ang) * rad);
    sp.rotation.set(Math.sin(ang) * 0.18, ang, Math.cos(ang) * 0.18);
    upCoreParts.push(sp);
  }
  const upperCore = Mesh.MergeMeshes(upCoreParts, true, true, undefined, false, false)!;
  upperCore.material = innerWoodMat;
  upperCore.receiveShadows = true;
  upperCore.isVisible = false;

  return { stumpBark, stumpCore, upperBark, upperCore };
}

/**
 * Builds a single unified barbed-wire entanglement unit (2 crossed stakes + 3 twisted steel coils)
 * extending -0.35m below y=0 so it anchors cleanly into uneven mud.
 */
function buildBarbedWireUnit(
  woodMat: PBRMaterial,
  steelMat: PBRMaterial,
  scene: Scene
): Mesh {
  const parts: Mesh[] = [];
  const xOffsets = [-0.62, 0.62];

  xOffsets.forEach((ox, idx) => {
    const s1 = MeshBuilder.CreateBox(`ws1_${idx}`, { width: 0.08, height: 1.25, depth: 0.08 }, scene);
    s1.position.set(ox, 0.28, 0);
    s1.rotation.x = 0.56;
    parts.push(s1);

    const s2 = MeshBuilder.CreateBox(`ws2_${idx}`, { width: 0.08, height: 1.25, depth: 0.08 }, scene);
    s2.position.set(ox, 0.28, 0);
    s2.rotation.x = -0.56;
    parts.push(s2);
  });

  // Crossbar pole
  const bar = MeshBuilder.CreateCylinder(
    'wireCrossbar',
    { diameter: 0.07, height: 1.55, tessellation: 5 },
    scene
  );
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, 0.36, 0);
  parts.push(bar);

  // Coiled barbed wire loops
  const coilOffsets = [-0.46, -0.15, 0.16, 0.48];
  coilOffsets.forEach((cx, idx) => {
    const coil = MeshBuilder.CreateTorus(
      `wireCoil_${idx}`,
      { diameter: 0.72, thickness: 0.022, tessellation: 12 },
      scene
    );
    coil.position.set(cx, 0.42, (idx % 2 === 0 ? 1 : -1) * 0.04);
    coil.rotation.set(0.22 * (idx % 2 === 0 ? 1 : -1), Math.PI / 2 + 0.18, 0);
    parts.push(coil);
  });

  const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
  merged.name = 'barbedWireUnitMaster';
  merged.material = steelMat;
  merged.receiveShadows = true;
  merged.isVisible = false;
  return merged;
}

interface OrientedDebrisBox {
  cx: number;
  cy: number;
  cz: number;
  halfW: number;
  halfH: number;
  halfD: number;
  nx: number;
  nz: number;
  dirX: number;
  dirZ: number;
  surface: DebrisSurfaceKind;
  isDuckboard?: boolean;
  pitch?: number;
}

interface TrunkCapsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
  treeId?: number;
}

interface DestructibleTreeState {
  id: number;
  x: number;
  y: number;
  z: number;
  scaleW: number;
  scaleH: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  baseRadius: number;
  trunkHeight: number;
  archHeight: number;
  archBaseRadius: number;
  rotMatrix: Matrix;
  invRotMatrix: Matrix;
  hp: number;
  maxHp: number;
  cutY: number;
  cutYLocked: boolean;
  colliderIdx: number;
  stumpColliderIdx: number;
  fallenColliderIdxs: number[];
  standingMesh: AbstractMesh;
  pivotNode: TransformNode | null;
  woundsGroup: TransformNode | null;
  upperWoundsGroup: TransformNode | null;
  stumpBarkMesh: AbstractMesh | null;
  stumpCoreMesh: AbstractMesh | null;
  upperBarkMesh: AbstractMesh | null;
  upperCoreMesh: AbstractMesh | null;
  fallState: 'standing' | 'falling' | 'fallen';
  fallDirX: number;
  fallDirZ: number;
  fallAngle: number;
  fallAngVel: number;
  targetFallAngle: number;
  bouncedOnce: boolean;
  shudderAmp: number;
  shudderPhase: number;
  castsShadow: boolean;
}

export function buildTrenchWorld(scene: Scene): TrenchWorld {
  const colliders: ColliderBox[] = [];
  const colliderMeta: Array<{
    surface: DebrisSurfaceKind;
    skipDebris?: boolean;
    isTreeTrunkCollider?: boolean;
    excludeFromPhysics?: boolean;
  }> = [];
  const debrisObbs: OrientedDebrisBox[] = [];
  const trunkCapsules: TrunkCapsule[] = [];
  const trees: DestructibleTreeState[] = [];
  const activeAnimatingTreeIds = new Set<number>();
  const pendingTreeEvents: TreeCrashEvent[] = [];
  let physicsTreeVersion = 1;

  // 2D Spatial Hash Grid covering [-64, 64]m in 4m x 4m cells for O(1) collision & DDA raycasts
  const SPATIAL_MIN = -64;
  const SPATIAL_MAX = 64;
  const SPATIAL_CELL = 4;
  const SPATIAL_DIM = 32; // (64 - (-64)) / 4
  const SPATIAL_CELL_COUNT = SPATIAL_DIM * SPATIAL_DIM;
  const colliderCells: number[][] = Array.from({ length: SPATIAL_CELL_COUNT }, () => []);
  const largeColliderIdxs: number[] = [];
  const debrisCells: number[][] = Array.from({ length: SPATIAL_CELL_COUNT }, () => []);
  const treeCells: number[][] = Array.from({ length: SPATIAL_CELL_COUNT }, () => []);
  const capsuleCells: number[][] = Array.from({ length: SPATIAL_CELL_COUNT }, () => []);
  const largeCapsuleIdxs: number[] = [];

  let colliderStamp = new Int32Array(1024);
  let debrisStamp = new Int32Array(2048);
  let treeStamp = new Int32Array(128);
  let capsuleStamp = new Int32Array(128);
  let aabbQueryGen = 1;
  let rayQueryGen = 1;

  const toGridIdx = (v: number): number =>
    Math.max(0, Math.min(SPATIAL_DIM - 1, Math.floor((v - SPATIAL_MIN) / SPATIAL_CELL)));

  const ensureStampCapacity = (
    arr: Int32Array<ArrayBuffer>,
    needed: number
  ): Int32Array<ArrayBuffer> => {
    if (needed <= arr.length) return arr;
    const next = new Int32Array(Math.max(needed, arr.length * 2));
    return next;
  };

  const registerColliderInGrid = (idx: number) => {
    const b = colliders[idx];
    const c0x = toGridIdx(b.minX);
    const c1x = toGridIdx(b.maxX);
    const c0z = toGridIdx(b.minZ);
    const c1z = toGridIdx(b.maxZ);
    if ((c1x - c0x + 1) * (c1z - c0z + 1) > 24) {
      largeColliderIdxs.push(idx);
      return;
    }
    for (let cz = c0z; cz <= c1z; cz++) {
      const row = cz * SPATIAL_DIM;
      for (let cx = c0x; cx <= c1x; cx++) {
        colliderCells[row + cx].push(idx);
      }
    }
  };

  const registerCapsuleInGrid = (idx: number) => {
    const cap = trunkCapsules[idx];
    const minX = Math.min(cap.ax, cap.bx) - cap.radius - 0.1;
    const maxX = Math.max(cap.ax, cap.bx) + cap.radius + 0.1;
    const minZ = Math.min(cap.az, cap.bz) - cap.radius - 0.1;
    const maxZ = Math.max(cap.az, cap.bz) + cap.radius + 0.1;
    const c0x = toGridIdx(minX);
    const c1x = toGridIdx(maxX);
    const c0z = toGridIdx(minZ);
    const c1z = toGridIdx(maxZ);
    if ((c1x - c0x + 1) * (c1z - c0z + 1) > 24) {
      largeCapsuleIdxs.push(idx);
      return;
    }
    for (let cz = c0z; cz <= c1z; cz++) {
      const row = cz * SPATIAL_DIM;
      for (let cx = c0x; cx <= c1x; cx++) {
        capsuleCells[row + cx].push(idx);
      }
    }
  };

  const pushCollider = (
    box: ColliderBox,
    surface: DebrisSurfaceKind,
    skipDebris = false,
    isTreeTrunkCollider = false,
    excludeFromPhysics = false
  ): number => {
    colliders.push(box);
    colliderMeta.push({ surface, skipDebris, isTreeTrunkCollider, excludeFromPhysics });
    const idx = colliders.length - 1;
    registerColliderInGrid(idx);
    return idx;
  };

  const queryCollidersInAABB = (
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    out: ColliderBox[]
  ): void => {
    out.length = 0;
    colliderStamp = ensureStampCapacity(colliderStamp, colliders.length);
    const gen = ++aabbQueryGen;
    if (gen >= 2147483640) {
      colliderStamp.fill(0);
      aabbQueryGen = 1;
    }
    const stamp = aabbQueryGen;

    for (let i = 0; i < largeColliderIdxs.length; i++) {
      const idx = largeColliderIdxs[i];
      const b = colliders[idx];
      if (!b.disabled) {
        colliderStamp[idx] = stamp;
        out.push(b);
      }
    }

    const c0x = toGridIdx(minX);
    const c1x = toGridIdx(maxX);
    const c0z = toGridIdx(minZ);
    const c1z = toGridIdx(maxZ);
    for (let cz = c0z; cz <= c1z; cz++) {
      const row = cz * SPATIAL_DIM;
      for (let cx = c0x; cx <= c1x; cx++) {
        const list = colliderCells[row + cx];
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          if (colliderStamp[idx] === stamp) continue;
          colliderStamp[idx] = stamp;
          const b = colliders[idx];
          if (!b.disabled) out.push(b);
        }
      }
    }
  };
  const disposableNodes: Array<AbstractMesh | TransformNode> = [];
  let baseBunkerIntensity = 5;
  let worldDisposed = false;

  // Disable automatic pointer-move scene picking (prevents costly raycasts every mouse movement)
  scene.skipPointerMovePicking = true;
  scene.constantlyUpdateMeshUnderPointer = false;

  // 1. Lighting Rig + Procedural Overcast IBL Environment for realistic soldier PBR shading
  const hemiLight = new HemisphericLight('hemiFill', new Vector3(0.05, 1, -0.15), scene);
  hemiLight.renderPriority = 100;
  const sunLight = new DirectionalLight('sunKey', new Vector3(-0.52, -0.76, 0.36).normalize(), scene);
  sunLight.renderPriority = 95;
  sunLight.position = new Vector3(34, 58, -26);

  const envSize = 8;
  const envFaces = Array.from({ length: 6 }, (_, faceIdx) => {
    const data = new Uint8Array(envSize * envSize * 4);
    for (let y = 0; y < envSize; y++) {
      const v = y / (envSize - 1);
      for (let x = 0; x < envSize; x++) {
        const idx = (y * envSize + x) * 4;
        if (faceIdx === 2) {
          // +Y Overcast sky zenith
          data[idx] = 205;
          data[idx + 1] = 212;
          data[idx + 2] = 220;
        } else if (faceIdx === 3) {
          // -Y Muddy ground bounce
          data[idx] = 52;
          data[idx + 1] = 46;
          data[idx + 2] = 40;
        } else {
          // Horizon gradient sky -> dark forest/mud
          const sky = 1 - v;
          data[idx] = Math.round(58 + sky * 132);
          data[idx + 1] = Math.round(52 + sky * 142);
          data[idx + 2] = Math.round(46 + sky * 154);
        }
        data[idx + 3] = 255;
      }
    }
    return data;
  });
  const envCubeTex = new RawCubeTexture(
    scene,
    envFaces,
    envSize,
    Constants.TEXTUREFORMAT_RGBA,
    Constants.TEXTURETYPE_UNSIGNED_BYTE,
    true
  );
  scene.environmentTexture = envCubeTex;
  scene.environmentIntensity = 0.42;

  const shadowGen = new ShadowGenerator(IS_MOBILE ? 512 : 1536, sunLight);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = IS_MOBILE ? ShadowGenerator.QUALITY_LOW : ShadowGenerator.QUALITY_MEDIUM;
  shadowGen.bias = IS_MOBILE ? 0.0012 : 0.0006;
  shadowGen.normalBias = IS_MOBILE ? 0.022 : 0.014;
  const shadowMap = shadowGen.getShadowMap();
  if (shadowMap) {
    shadowMap.refreshRate = IS_MOBILE ? 3 : 2;
  }
  sunLight.shadowMinZ = 4;
  sunLight.shadowMaxZ = 175;

  const activeShadowCasters = new Set<AbstractMesh>();
  const setShadowCaster = (mesh: AbstractMesh, enabled: boolean) => {
    const has = activeShadowCasters.has(mesh);
    if (enabled && !has) {
      shadowGen.addShadowCaster(mesh, false);
      activeShadowCasters.add(mesh);
    } else if (!enabled && has) {
      shadowGen.removeShadowCaster(mesh, false);
      activeShadowCasters.delete(mesh);
    }
  };
  const terrainTileCasters: Mesh[] = [];
  const trenchStructureCasters: Mesh[] = [];
  const outerTreeCasters: AbstractMesh[] = [];

  // 2. Large, Deep, Connected Frontline Trench Network (Full Standing Clearance & Connected Flanks)
  const trenches: TrenchSegment[] = [
    // Rear Support Trench (Dugout Bunker at x: -12..-2, z: -18; connects West & East flanks)
    { ax: -24, az: -18, bx: -12, bz: -18, halfWidth: 1.32, depth: 1.92, hasDuckboard: true },
    { ax: -12, az: -18, bx: -2, bz: -18, halfWidth: 1.35, depth: 1.92, hasDuckboard: true },
    { ax: -2, az: -18, bx: 20, bz: -18, halfWidth: 1.32, depth: 1.92, hasDuckboard: true },

    // Main Communication Trench (Player spawn at 0, -6 looking North along +Z)
    { ax: -2, az: -18, bx: -2, bz: -11, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: -2, az: -11, bx: 0, bz: -6, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: 0, az: -6, bx: 0, bz: 2, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },

    // West Connecting Communication Trench (Rear Support West <-> Main Frontline West)
    { ax: -23, az: -18, bx: -24, bz: -7, halfWidth: 1.26, depth: 1.90, hasDuckboard: true },
    { ax: -24, az: -7, bx: -20, bz: 4, halfWidth: 1.26, depth: 1.90, hasDuckboard: true },

    // East Connecting Communication Trench (Rear Support East <-> Main Frontline East)
    { ax: 19, az: -18, bx: 22, bz: -7, halfWidth: 1.26, depth: 1.90, hasDuckboard: true },
    { ax: 22, az: -7, bx: 19, bz: 4, halfWidth: 1.26, depth: 1.90, hasDuckboard: true },

    // Main Frontline Zig-Zag Trench
    { ax: -29, az: 1, bx: -20, bz: 4, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: -20, az: 4, bx: -9, bz: 0, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: -9, az: 0, bx: 0, bz: 2, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: 0, az: 2, bx: 9, bz: -1, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: 9, az: -1, bx: 19, bz: 4, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },
    { ax: 19, az: 4, bx: 29, bz: 1, halfWidth: 1.30, depth: 1.92, hasDuckboard: true },

    // Forward Center Sap into No Man's Land
    { ax: 0, az: 2, bx: 1.5, bz: 10.5, halfWidth: 1.22, depth: 1.82, hasDuckboard: true },
    { ax: 1.5, az: 10.5, bx: -2.0, bz: 17.0, halfWidth: 1.22, depth: 1.74, hasDuckboard: true },

    // Long West Flanking Trench (Frontline West -> Contested Forward West, passing West of Pylon)
    { ax: -20, az: 4, bx: -26, bz: 16, halfWidth: 1.25, depth: 1.88, hasDuckboard: true },
    { ax: -26, az: 16, bx: -26, bz: 29, halfWidth: 1.25, depth: 1.88, hasDuckboard: true },
    { ax: -26, az: 29, bx: -18, bz: 40, halfWidth: 1.25, depth: 1.88, hasDuckboard: true },

    // Long East Flanking Trench (Frontline East -> Contested Forward East, passing East of Ruins)
    { ax: 19, az: 4, bx: 23, bz: 15, halfWidth: 1.25, depth: 1.88, hasDuckboard: true },
    { ax: 23, az: 15, bx: 21, bz: 27, halfWidth: 1.25, depth: 1.88, hasDuckboard: true },
    { ax: 21, az: 27, bx: 22, bz: 38, halfWidth: 1.25, depth: 1.88, hasDuckboard: true },

    // Contested Forward Trench beyond Ruins
    { ax: -20, az: 40, bx: -6, bz: 37, halfWidth: 1.30, depth: 1.88, hasDuckboard: true },
    { ax: -6, az: 37, bx: 7, bz: 41, halfWidth: 1.30, depth: 1.88, hasDuckboard: true },
    { ax: 7, az: 41, bx: 22, bz: 38, halfWidth: 1.30, depth: 1.88, hasDuckboard: true },

    // Full Standing-Height Underground Connecting Gallery (Z-bend connecting Frontline x:6.5 to Rear Support x:6.5)
    { ax: 6.5, az: -1.1, bx: 6.5, bz: -5.8, halfWidth: 1.18, depth: 2.55, hasDuckboard: true, isUnderground: true },
    { ax: 6.5, az: -5.8, bx: 3.6, bz: -5.8, halfWidth: 1.18, depth: 2.55, hasDuckboard: true, isUnderground: true },
    { ax: 3.6, az: -5.8, bx: 3.6, bz: -12.4, halfWidth: 1.18, depth: 2.55, hasDuckboard: true, isUnderground: true },
    { ax: 3.6, az: -12.4, bx: 6.5, bz: -12.4, halfWidth: 1.18, depth: 2.55, hasDuckboard: true, isUnderground: true },
    { ax: 6.5, az: -12.4, bx: 6.5, bz: -17.0, halfWidth: 1.18, depth: 2.55, hasDuckboard: true, isUnderground: true },
  ];

  // Wide gentle trench exit slopes (so exiting to No Man's Land & entering underground gallery is smooth)
  const ramps: RampCut[] = [
    { ax: -2.0, az: 17.0, bx: -3.2, bz: 23.5, halfWidth: 1.35, startY: -1.74, endY: 0.04 },
    { ax: -26.0, az: 22.5, bx: -21.0, bz: 22.5, halfWidth: 1.30, startY: -1.88, endY: 0.04 },
    { ax: 21.5, az: 21.0, bx: 16.5, bz: 22.0, halfWidth: 1.30, startY: -1.88, endY: 0.04 },
    { ax: -20.0, az: 4.0, bx: -19.0, bz: 10.5, halfWidth: 1.30, startY: -1.92, endY: 0.04 },
    { ax: 7.0, az: 41.0, bx: 7.0, bz: 34.5, halfWidth: 1.35, startY: -1.88, endY: 0.04 },
    { ax: 20.0, az: -18.0, bx: 26.0, bz: -18.0, halfWidth: 1.30, startY: -1.92, endY: 0.04 },
    // Underground gallery portal ramps (-1.92m trench floor <-> -2.55m subterranean floor)
    { ax: 6.5, az: -0.2, bx: 6.5, bz: -2.4, halfWidth: 1.12, startY: -1.92, endY: -2.55 },
    { ax: 6.5, az: -15.6, bx: 6.5, bz: -17.9, halfWidth: 1.12, startY: -2.55, endY: -1.92 },
  ];

  // Shell craters across No Man's Land (selected deep ones have muddy rainwater puddles, clear of all trenches)
  const craters: CraterDef[] = [
    { x: -10, z: 12, radius: 3.6, depth: 0.95, hasPuddle: true },
    { x: 9, z: 12, radius: 4.2, depth: 1.05, hasPuddle: true },
    { x: -4.5, z: 26, radius: 4.4, depth: 1.15, hasPuddle: true },
    { x: -16.5, z: 17.5, radius: 3.2, depth: 0.85 },
    { x: 2, z: 32, radius: 3.2, depth: 0.82 },
    { x: -12, z: 32, radius: 3.8, depth: 0.98, hasPuddle: true },
    { x: 29.5, z: 24, radius: 3.8, depth: 1.0 },
    { x: -33.5, z: 18, radius: 3.5, depth: 0.88 },
    { x: 14, z: -10, radius: 3.0, depth: 0.72 },
    { x: -14, z: -9, radius: 3.3, depth: 0.78 },
    { x: 30, z: -10, radius: 3.8, depth: 0.95 },
    { x: -32, z: -10, radius: 3.6, depth: 0.88 },
    { x: 0, z: 47, radius: 4.5, depth: 1.1, hasPuddle: true },
    { x: -15, z: 47, radius: 3.7, depth: 0.88 },
    { x: 18, z: 47, radius: 4.0, depth: 0.95 },
  ];

  // Deterministic small mortar craters, boot potholes & micro-pits across the terrain
  interface SmallPit {
    x: number;
    z: number;
    r: number;
    depth: number;
    rim: number;
    hasPuddle: boolean;
  }
  const smallPits: SmallPit[] = [];
  let pitSeed = 7391;
  const pitRand = () => {
    pitSeed = (pitSeed * 16807) % 2147483647;
    return (pitSeed - 1) / 2147483646;
  };
  for (let i = 0; i < 155; i++) {
    const px = (pitRand() - 0.5) * 96;
    const pz = -42 + pitRand() * 94;
    if (px > 3.5 && px < 15.5 && pz > 24.5 && pz < 35.5) continue; // Keep ruins floor clear
    if (Math.hypot(px + 21, pz - 25) < 3.0) continue; // Keep pylon piers clear
    let nearTrenchOrRamp = false;
    for (const seg of trenches) {
      if (distToSegment(px, pz, seg.ax, seg.az, seg.bx, seg.bz).dist < seg.halfWidth + 1.05) {
        nearTrenchOrRamp = true;
        break;
      }
    }
    if (nearTrenchOrRamp) continue;
    for (const r of ramps) {
      if (distToSegment(px, pz, r.ax, r.az, r.bx, r.bz).dist < r.halfWidth + 1.05) {
        nearTrenchOrRamp = true;
        break;
      }
    }
    if (nearTrenchOrRamp) continue;
    const radius = 0.36 + pitRand() * 0.84;
    const depth = 0.11 + pitRand() * 0.27;
    smallPits.push({
      x: px,
      z: pz,
      r: radius,
      depth,
      rim: depth * (0.14 + pitRand() * 0.16),
      hasPuddle: pitRand() > 0.80 && radius > 0.78 && depth > 0.24,
    });
  }

  const computeAnalyticalHeight = (x: number, z: number): number => {
    let h = terrainNoise(x, z);

    for (const c of craters) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.radius * 1.45) {
        const bowl = 1 - smoothstep(0.15 * c.radius, c.radius * 0.95, d);
        const rim =
          Math.exp(-Math.pow((d - c.radius * 1.02) / (c.radius * 0.24), 2)) * (c.depth * 0.26);
        h -= bowl * c.depth;
        h += rim;
      }
    }

    for (const p of smallPits) {
      const dx = x - p.x;
      const dz = z - p.z;
      const dSq = dx * dx + dz * dz;
      const outer = p.r * 1.38;
      if (dSq < outer * outer) {
        const d = Math.sqrt(dSq);
        const bowl = 1 - smoothstep(0.08 * p.r, p.r * 0.92, d);
        const rim = Math.exp(-Math.pow((d - p.r * 1.04) / (p.r * 0.26), 2)) * p.rim;
        h -= bowl * p.depth;
        h += rim;
      }
    }

    let trenchCut = 0;
    let trenchTargetDepth = 1.9;
    let bermLift = 0;
    let isUndergroundMask = 0;
    for (const seg of trenches) {
      const { dist } = distToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      // Organic hand-dug & shell-crumbled wall wobble on open-air trenches
      const edgeWobble = seg.isUnderground
        ? 0
        : Math.sin(x * 1.45 + z * 1.15) * 0.048 + Math.cos(x * 2.9 - z * 2.4) * 0.028;
      const inner = seg.halfWidth * 0.82 + edgeWobble * 0.65;
      const wallOuter = seg.halfWidth + 0.62 + edgeWobble;
      if (dist < wallOuter + 1.5) {
        const cut = 1 - smoothstep(inner, wallOuter, dist);
        const targetDepth = seg.depth * cut;
        if (targetDepth > trenchCut) {
          trenchCut = targetDepth;
          trenchTargetDepth = seg.depth;
        }
        if (seg.isUnderground && cut > isUndergroundMask) {
          isUndergroundMask = cut;
        }
        const berm = Math.exp(-Math.pow((dist - (wallOuter + 0.45)) / 0.6, 2)) * 0.36;
        if (berm > bermLift) {
          bermLift = berm;
        }
      }
    }

    if (trenchCut > 0.05) {
      const floorBlend = Math.min(1, trenchCut / Math.max(1.05, trenchTargetDepth * 0.68));
      // Muddy trench floor ruts & small shallow depressions (attenuated under bunker/underground)
      const mudFloorRipple =
        (Math.sin(x * 1.35 + z * 0.95) * 0.020 +
          Math.cos(x * 2.85 - z * 2.55) * 0.013 +
          Math.sin(x * 5.1 + z * 4.7) * 0.007) *
        (1 - isUndergroundMask);
      h = h * (1 - floorBlend) - trenchCut + mudFloorRipple * floorBlend;
    } else {
      h += bermLift;
    }

    for (const r of ramps) {
      const { dist, t } = distToSegment(x, z, r.ax, r.az, r.bx, r.bz);
      if (dist < r.halfWidth + 0.7) {
        const blend = 1 - smoothstep(r.halfWidth * 0.72, r.halfWidth + 0.7, dist);
        const rampH = r.startY + (r.endY - r.startY) * t;
        h = h * (1 - blend) + rampH * blend;
      }
    }

    return h;
  };

  // 3. High-Resolution Terrain Mesh split into 8x8 (64) Frustum-Culled Tiles + Seamless Normals
  const stride = GRID_RES + 1;
  const heights = new Float32Array(stride * stride);
  const fullNormals = new Float32Array(stride * stride * 3);
  const fullColors = new Float32Array(stride * stride * 4);

  for (let iz = 0; iz <= GRID_RES; iz++) {
    const z = -TERRAIN_HALF + iz * CELL_SIZE;
    for (let ix = 0; ix <= GRID_RES; ix++) {
      const x = -TERRAIN_HALF + ix * CELL_SIZE;
      const y = computeAnalyticalHeight(x, z);
      const idx = iz * stride + ix;
      heights[idx] = y;

      const mudFactor = smoothstep(-1.98, 0.25, y);
      const microTone = 0.94 + Math.sin(x * 1.7 + z * 1.3) * 0.04 + Math.cos(x * 3.9 - z * 3.4) * 0.02;
      fullColors[idx * 4] = (0.48 + mudFactor * 0.48) * microTone;
      fullColors[idx * 4 + 1] = (0.45 + mudFactor * 0.47) * microTone;
      fullColors[idx * 4 + 2] = (0.42 + mudFactor * 0.44) * microTone;
      fullColors[idx * 4 + 3] = 1.0;
    }
  }

  for (let iz = 0; iz <= GRID_RES; iz++) {
    const izPrev = Math.max(0, iz - 1);
    const izNext = Math.min(GRID_RES, iz + 1);
    const dzSpan = (izNext - izPrev) * CELL_SIZE;
    for (let ix = 0; ix <= GRID_RES; ix++) {
      const ixPrev = Math.max(0, ix - 1);
      const ixNext = Math.min(GRID_RES, ix + 1);
      const dxSpan = (ixNext - ixPrev) * CELL_SIZE;
      const hL = heights[iz * stride + ixPrev];
      const hR = heights[iz * stride + ixNext];
      const hB = heights[izPrev * stride + ix];
      const hF = heights[izNext * stride + ix];
      const nx = (hL - hR) / dxSpan;
      const ny = 1.0;
      const nz = (hB - hF) / dzSpan;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const nIdx = (iz * stride + ix) * 3;
      fullNormals[nIdx] = nx * invLen;
      fullNormals[nIdx + 1] = ny * invLen;
      fullNormals[nIdx + 2] = nz * invLen;
    }
  }

  const { albedo: mudAlbedo, groundBump, propBump: mudBump, readyPromise: mudReadyPromise } = createMudTexture(
    scene,
    () => worldDisposed,
    IS_MOBILE
  );
  const terrainMat = new PBRMaterial('terrainMudMat', scene);
  terrainMat.albedoTexture = mudAlbedo;
  terrainMat.albedoColor = new Color3(1.0, 0.99, 0.97);
  terrainMat.bumpTexture = groundBump;
  terrainMat.bumpTexture.level = 0.95;
  terrainMat.metallic = 0.03;
  terrainMat.roughness = 0.84;
  new WarEarthTerrainPlugin(terrainMat);

  const TILE_DIVS = 8;
  const TILE_CELLS = GRID_RES / TILE_DIVS; // 40 (mobile) or 60 (desktop) cells per tile
  const tileStride = TILE_CELLS + 1;
  for (let tzIdx = 0; tzIdx < TILE_DIVS; tzIdx++) {
    const zStart = tzIdx * TILE_CELLS;
    for (let txIdx = 0; txIdx < TILE_DIVS; txIdx++) {
      const xStart = txIdx * TILE_CELLS;
      const posArr: number[] = [];
      const normArr: number[] = [];
      const uvArr: number[] = [];
      const colArr: number[] = [];
      const idxArr: number[] = [];

      for (let lz = 0; lz <= TILE_CELLS; lz++) {
        const iz = zStart + lz;
        const z = -TERRAIN_HALF + iz * CELL_SIZE;
        for (let lx = 0; lx <= TILE_CELLS; lx++) {
          const ix = xStart + lx;
          const x = -TERRAIN_HALF + ix * CELL_SIZE;
          const gIdx = iz * stride + ix;
          posArr.push(x, heights[gIdx], z);
          normArr.push(fullNormals[gIdx * 3], fullNormals[gIdx * 3 + 1], fullNormals[gIdx * 3 + 2]);
          uvArr.push(ix / GRID_RES, iz / GRID_RES);
          colArr.push(
            fullColors[gIdx * 4],
            fullColors[gIdx * 4 + 1],
            fullColors[gIdx * 4 + 2],
            fullColors[gIdx * 4 + 3]
          );
        }
      }

      for (let lz = 0; lz < TILE_CELLS; lz++) {
        for (let lx = 0; lx < TILE_CELLS; lx++) {
          const a = lz * tileStride + lx;
          const b = a + 1;
          const c = a + tileStride;
          const d = c + 1;
          idxArr.push(a, b, c);
          idxArr.push(b, d, c);
        }
      }

      const tileMesh = new Mesh(`frontlineTerrain_${txIdx}_${tzIdx}`, scene);
      const vData = new VertexData();
      vData.positions = posArr;
      vData.indices = idxArr;
      vData.normals = normArr;
      vData.uvs = uvArr;
      vData.colors = colArr;
      vData.applyToMesh(tileMesh);

      tileMesh.material = terrainMat;
      tileMesh.isPickable = false;
      tileMesh.receiveShadows = true;
      tileMesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_BOUNDINGSPHERE_ONLY;
      tileMesh.doNotSyncBoundingInfo = true;
      tileMesh.freezeWorldMatrix();
      terrainTileCasters.push(tileMesh);
      disposableNodes.push(tileMesh);
    }
  }

  // Seamless outer horizon ground skirts outside ±60m (separate material without vertex colors)
  const skirtMat = new PBRMaterial('skirtMudMat', scene);
  skirtMat.albedoTexture = mudAlbedo;
  skirtMat.albedoColor = new Color3(0.85, 0.82, 0.78);
  skirtMat.metallic = 0.03;
  skirtMat.roughness = 0.84;

  const skirtSpecs: Array<[string, number, number, number, number]> = [
    ['skirtN', 360, 120, 0, 120],
    ['skirtS', 360, 120, 0, -120],
    ['skirtE', 120, 120, 120, 0],
    ['skirtW', 120, 120, -120, 0],
  ];
  skirtSpecs.forEach(([name, w, h, sx, sz]) => {
    const skirt = MeshBuilder.CreateGround(name, { width: w, height: h, subdivisions: 1 }, scene);
    skirt.position.set(sx, -0.05, sz);
    skirt.material = skirtMat;
    skirt.isPickable = false;
    skirt.receiveShadows = false;
    skirt.doNotSyncBoundingInfo = true;
    skirt.freezeWorldMatrix();
    disposableNodes.push(skirt);
  });

  const getGroundHeight = (x: number, z: number): number => {
    const fx = Math.max(0, Math.min(GRID_RES - 0.001, (x + TERRAIN_HALF) / CELL_SIZE));
    const fz = Math.max(0, Math.min(GRID_RES - 0.001, (z + TERRAIN_HALF) / CELL_SIZE));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const h00 = heights[iz * stride + ix];
    const h10 = heights[iz * stride + ix + 1];
    const h01 = heights[(iz + 1) * stride + ix];
    const h11 = heights[(iz + 1) * stride + ix + 1];
    const hx0 = h00 + (h10 - h00) * tx;
    const hx1 = h01 + (h11 - h01) * tx;
    return hx0 + (hx1 - hx0) * tz;
  };

  const minGroundInRadius = (x: number, z: number, r: number): number => {
    return Math.min(
      getGroundHeight(x, z),
      getGroundHeight(x + r, z),
      getGroundHeight(x - r, z),
      getGroundHeight(x, z + r),
      getGroundHeight(x, z - r)
    );
  };

  // Realistic Paired PBR Materials (Albedo + Tangent-Space Normal Maps)
  const woodTextures = createWoodTextures(scene);
  const woodMat = new PBRMaterial('timberWoodMat', scene);
  woodMat.albedoTexture = woodTextures.albedo;
  woodMat.bumpTexture = woodTextures.bump;
  woodMat.bumpTexture.level = 0.85;
  woodMat.metallic = 0.02;
  woodMat.roughness = 0.85;

  const barkTextures = createBarkTextures(scene);
  const barkMat = new PBRMaterial('charredBarkMat', scene);
  barkMat.albedoTexture = barkTextures.albedo;
  barkMat.bumpTexture = barkTextures.bump;
  barkMat.bumpTexture.level = 0.95;
  barkMat.metallic = 0.0;
  barkMat.roughness = 0.93;

  const sandbagTextures = createSandbagTextures(scene);
  const sandbagMat = new PBRMaterial('sandbagMat', scene);
  sandbagMat.albedoTexture = sandbagTextures.albedo;
  sandbagMat.bumpTexture = sandbagTextures.bump;
  sandbagMat.bumpTexture.level = 0.78;
  sandbagMat.metallic = 0.01;
  sandbagMat.roughness = 0.93;

  const brickTextures = createRuinedBrickTextures(scene);
  const brickMat = new PBRMaterial('ruinedBrickMat', scene);
  brickMat.albedoTexture = brickTextures.albedo;
  brickMat.bumpTexture = brickTextures.bump;
  brickMat.bumpTexture.level = 0.92;
  brickMat.metallic = 0.03;
  brickMat.roughness = 0.90;

  const corrugatedTextures = createCorrugatedIronTextures(scene);
  const corrugatedMat = new PBRMaterial('corrugatedIronMat', scene);
  corrugatedMat.albedoTexture = corrugatedTextures.albedo;
  corrugatedMat.bumpTexture = corrugatedTextures.bump;
  corrugatedMat.bumpTexture.level = 1.05;
  corrugatedMat.metallic = 0.62;
  corrugatedMat.roughness = 0.56;

  const rustySteelMat = new PBRMaterial('rustySteelMat', scene);
  rustySteelMat.albedoColor = new Color3(0.24, 0.20, 0.17);
  rustySteelMat.bumpTexture = mudBump;
  rustySteelMat.bumpTexture.level = 0.35;
  rustySteelMat.metallic = 0.66;
  rustySteelMat.roughness = 0.58;

  const crateMat = new PBRMaterial('crateOliveMat', scene);
  crateMat.albedoColor = new Color3(0.25, 0.28, 0.21);
  crateMat.bumpTexture = woodTextures.bump;
  crateMat.bumpTexture.level = 0.45;
  crateMat.metallic = 0.08;
  crateMat.roughness = 0.78;

  const concreteTextures = createConcreteTextures(scene);
  const concreteMat = new PBRMaterial('concreteBarrierMat', scene);
  concreteMat.albedoTexture = concreteTextures.albedo;
  concreteMat.bumpTexture = concreteTextures.bump;
  concreteMat.bumpTexture.level = 0.72;
  concreteMat.metallic = 0.02;
  concreteMat.roughness = 0.88;

  const innerWoodMat = new PBRMaterial('innerWoodFiberMat', scene);
  innerWoodMat.albedoTexture = createInnerWoodFiberTexture(scene);
  innerWoodMat.bumpTexture = woodTextures.bump;
  innerWoodMat.bumpTexture.level = 0.45;
  innerWoodMat.metallic = 0.0;
  innerWoodMat.roughness = 0.88;

  const armorSteelMat = new PBRMaterial('armorSteelMat', scene);
  armorSteelMat.albedoTexture = createArmorSteelTexture(scene);
  armorSteelMat.bumpTexture = mudBump;
  armorSteelMat.bumpTexture.level = 0.32;
  armorSteelMat.metallic = 0.68;
  armorSteelMat.roughness = 0.54;

  const ammoWoodMat = new PBRMaterial('ammoCrateWoodMat', scene);
  ammoWoodMat.albedoTexture = createAmmoCrateTexture(scene);
  ammoWoodMat.bumpTexture = woodTextures.bump;
  ammoWoodMat.bumpTexture.level = 0.62;
  ammoWoodMat.metallic = 0.04;
  ammoWoodMat.roughness = 0.80;

  const puddleMat = new PBRMaterial('mudPuddleMat', scene);
  puddleMat.albedoColor = new Color3(0.12, 0.11, 0.09);
  puddleMat.metallic = 0.16;
  puddleMat.roughness = 0.07;

  const dryGrassMat = new PBRMaterial('dryGrassMat', scene);
  dryGrassMat.albedoColor = Color3.White();
  dryGrassMat.metallic = 0.0;
  dryGrassMat.roughness = 0.94;
  dryGrassMat.environmentIntensity = 0.28;
  dryGrassMat.backFaceCulling = false;

  const dryTwigMat = new PBRMaterial('dryTwigMat', scene);
  dryTwigMat.albedoColor = Color3.White();
  dryTwigMat.metallic = 0.0;
  dryTwigMat.roughness = 0.93;
  dryTwigMat.environmentIntensity = 0.24;
  dryTwigMat.backFaceCulling = false;

  // Perimeter Boundary Barriers
  pushCollider({ minX: -54, maxX: 54, minY: -5, maxY: 10, minZ: 52, maxZ: 58 }, 'mud');
  pushCollider({ minX: -54, maxX: 54, minY: -5, maxY: 10, minZ: -52, maxZ: -46 }, 'mud');
  pushCollider({ minX: 48, maxX: 54, minY: -5, maxY: 10, minZ: -52, maxZ: 56 }, 'mud');
  pushCollider({ minX: -54, maxX: -48, minY: -5, maxY: 10, minZ: -52, maxZ: 56 }, 'mud');

  const addSolidBox = (
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    yCenter: number,
    z: number,
    mat: PBRMaterial,
    castShadow = true,
    mergeCollector?: Mesh[]
  ): Mesh => {
    const box = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    box.position.set(x, yCenter, z);
    const surf: DebrisSurfaceKind =
      mat === concreteMat
        ? 'concrete'
        : mat === brickMat
          ? 'brick'
          : mat === sandbagMat
            ? 'sandbag'
            : mat === woodMat || mat === ammoWoodMat || mat === innerWoodMat
              ? 'wood'
              : mat === corrugatedMat || mat === rustySteelMat || mat === armorSteelMat
                ? 'metal'
                : 'mud';
    pushCollider(
      {
        minX: x - w / 2,
        maxX: x + w / 2,
        minY: yCenter - h / 2,
        maxY: yCenter + h / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
      },
      surf
    );
    if (mergeCollector) {
      box.computeWorldMatrix(true);
      mergeCollector.push(box);
      return box;
    }
    box.material = mat;
    box.isPickable = false;
    box.receiveShadows = true;
    box.doNotSyncBoundingInfo = true;
    box.freezeWorldMatrix();
    if (castShadow) shadowGen.addShadowCaster(box, false);
    disposableNodes.push(box);
    return box;
  };

  // 4. Glossy Muddy Rainwater Puddles inside Deep Shell Craters, Potholes & Low Trench Hollows
  const puddleParts: Mesh[] = [];
  const puddleDiscs: Array<{ x: number; y: number; z: number; rSq: number }> = [];
  craters.forEach((c, idx) => {
    if (!c.hasPuddle) return;
    const centerY = getGroundHeight(c.x, c.z);
    const rad = c.radius * 0.42;
    const py = centerY + 0.08;
    const puddle = MeshBuilder.CreateDisc(
      `puddle_${idx}`,
      { radius: rad, tessellation: 16 },
      scene
    );
    puddle.rotation.x = Math.PI / 2;
    puddle.position.set(c.x, py, c.z);
    puddle.computeWorldMatrix(true);
    puddleParts.push(puddle);
    puddleDiscs.push({ x: c.x, y: py, z: c.z, rSq: rad * rad });
  });
  smallPits.forEach((p, idx) => {
    if (!p.hasPuddle) return;
    const centerY = getGroundHeight(p.x, p.z);
    const rad = p.r * 0.44;
    const py = centerY + 0.035;
    const puddle = MeshBuilder.CreateDisc(
      `pitPuddle_${idx}`,
      { radius: rad, tessellation: 12 },
      scene
    );
    puddle.rotation.x = Math.PI / 2;
    puddle.position.set(p.x, py, p.z);
    puddle.computeWorldMatrix(true);
    puddleParts.push(puddle);
    puddleDiscs.push({ x: p.x, y: py, z: p.z, rSq: rad * rad });
  });
  // Shallow standing rainwater puddles in bare muddy trench hollows (duckboards pause cleanly around them)
  const trenchPuddleCoords: Array<[number, number, number]> = [
    [-1.4, -13.8, 0.54],
    [-0.1, -1.8, 0.56],
    [-13.5, 2.0, 0.54],
    [14.2, 1.5, 0.54],
    [-25.8, 22.0, 0.52],
    [22.0, 21.5, 0.52],
    [-11.8, 38.4, 0.56],
    [14.5, 39.5, 0.54],
  ];
  trenchPuddleCoords.forEach(([px, pz, rad], idx) => {
    const floorY = getGroundHeight(px, pz);
    const py = floorY + 0.018;
    const puddle = MeshBuilder.CreateDisc(
      `trenchPuddle_${idx}`,
      { radius: rad, tessellation: 14 },
      scene
    );
    puddle.rotation.x = Math.PI / 2;
    puddle.position.set(px, py, pz);
    puddle.computeWorldMatrix(true);
    puddleParts.push(puddle);
    puddleDiscs.push({ x: px, y: py, z: pz, rSq: rad * rad });
  });

  if (puddleParts.length > 0) {
    const puddlesMerged = Mesh.MergeMeshes(puddleParts, true, true, undefined, false, false)!;
    puddlesMerged.name = 'mudPuddlesMerged';
    puddlesMerged.material = puddleMat;
    puddlesMerged.isPickable = false;
    puddlesMerged.receiveShadows = true;
    puddlesMerged.doNotSyncBoundingInfo = true;
    puddlesMerged.freezeWorldMatrix();
    disposableNodes.push(puddlesMerged);
  }

  // 5. Realistic Trench Construction: Continuous Timber & Corrugated Revetments, Shoring Bents, Firing Steps & Slatted Duckboards
  const isInsideOtherTrench = (px: number, pz: number, selfSeg: TrenchSegment): boolean => {
    for (const other of trenches) {
      if (other === selfSeg) continue;
      if (distToSegment(px, pz, other.ax, other.az, other.bx, other.bz).dist < other.halfWidth + 0.35) {
        return true;
      }
    }
    for (const r of ramps) {
      if (distToSegment(px, pz, r.ax, r.az, r.bx, r.bz).dist < r.halfWidth + 0.45) {
        return true;
      }
    }
    return false;
  };

  const postParts: Mesh[] = [];
  const revetmentParts: Mesh[] = [];
  const trenchWoodWallParts: Mesh[] = [];
  let postIdx = 0;
  let revIdx = 0;
  let wallWoodIdx = 0;

  const sandbagParts: Mesh[] = [];
  let sbIdx = 0;

  for (let segIdx = 0; segIdx < trenches.length; segIdx++) {
    const seg = trenches[segIdx];
    if (seg.isUnderground) continue;

    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const dirX = dx / len;
    const dirZ = dz / len;
    const nx = -dirZ;
    const nz = dirX;
    const count = Math.max(1, Math.floor(len / 1.55));
    const stepLen = len / count;

    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const px = seg.ax + dx * t;
      const pz = seg.az + dz * t;
      const hCenter = getGroundHeight(px, pz);

      // Place vertical shoring posts + continuous alternating timber/corrugated revetments flush OUTSIDE walkway
      const offsetW = seg.halfWidth + 0.08;
      for (const sideSign of [1, -1]) {
        const sx = px + nx * sideSign * offsetW;
        const sz = pz + nz * sideSign * offsetW;
        if (isInsideOtherTrench(sx, sz, seg)) continue;
        const sy = getGroundHeight(sx, sz);

        // Timber shoring post at every bay
        const post = MeshBuilder.CreateBox(
          `post_${postIdx++}`,
          { width: 0.14, height: 2.08, depth: 0.14 },
          scene
        );
        post.position.set(sx, hCenter + 0.96, sz);
        post.rotation.y = angle;
        post.computeWorldMatrix(true);
        postParts.push(post);
        debrisObbs.push({
          cx: sx,
          cy: hCenter + 0.96,
          cz: sz,
          halfW: 0.07,
          halfH: 1.04,
          halfD: 0.07,
          nx: dirZ,
          nz: -dirX,
          dirX,
          dirZ,
          surface: 'wood',
        });

        // Continuous revetment bays: 2 timber plank walls, 1 galvanized corrugated iron bay
        const isIronBay = (i + segIdx + (sideSign > 0 ? 0 : 1)) % 3 === 1;
        const panelW = stepLen * 0.96;
        const pxWall = sx + nx * sideSign * 0.055;
        const pzWall = sz + nz * sideSign * 0.055;
        if (isIronBay) {
          const rev = MeshBuilder.CreateBox(
            `rev_${revIdx++}`,
            { width: 0.06, height: 1.66, depth: panelW },
            scene
          );
          rev.position.set(pxWall, hCenter + 0.74, pzWall);
          rev.rotation.y = angle;
          rev.computeWorldMatrix(true);
          revetmentParts.push(rev);
          debrisObbs.push({
            cx: pxWall,
            cy: hCenter + 0.74,
            cz: pzWall,
            halfW: 0.03,
            halfH: 0.83,
            halfD: panelW * 0.5,
            nx: dirZ,
            nz: -dirX,
            dirX,
            dirZ,
            surface: 'metal',
          });
        } else {
          const woodWall = MeshBuilder.CreateBox(
            `wWall_${wallWoodIdx++}`,
            { width: 0.07, height: 1.66, depth: panelW },
            scene
          );
          woodWall.position.set(pxWall, hCenter + 0.74, pzWall);
          woodWall.rotation.y = angle;
          woodWall.computeWorldMatrix(true);
          trenchWoodWallParts.push(woodWall);
          debrisObbs.push({
            cx: pxWall,
            cy: hCenter + 0.74,
            cz: pzWall,
            halfW: 0.035,
            halfH: 0.83,
            halfD: panelW * 0.5,
            nx: dirZ,
            nz: -dirX,
            dirX,
            dirZ,
            surface: 'wood',
          });
        }

        const isFrontlineBay = pz > -2 && pz < 8 && Math.abs(px) < 28;
        const isContestedBay = pz > 34 && pz < 44 && Math.abs(px) < 23;
        const isFirelineBay = isFrontlineBay || isContestedBay;

        // Parapet sandbag lip crowns outside frontline & contested trenches
        const rimX = px + nx * sideSign * (seg.halfWidth + 0.68);
        const rimZ = pz + nz * sideSign * (seg.halfWidth + 0.68);
        if (
          isFirelineBay &&
          (i + segIdx) % 3 !== 2 &&
          !isInsideOtherTrench(rimX, rimZ, seg) &&
          sy > -0.8
        ) {
          const rimY = getGroundHeight(rimX, rimZ);
          if (rimY > -0.35) {
            for (let row = 0; row < 2; row++) {
              const bag = MeshBuilder.CreateBox(
                `pBag_${sbIdx++}`,
                { width: 0.42, height: 0.22, depth: 0.78 },
                scene
              );
              const alongOff = row === 1 ? 0.14 : 0;
              bag.position.set(
                rimX + dirX * alongOff,
                rimY + 0.06 + row * 0.19,
                rimZ + dirZ * alongOff
              );
              bag.rotation.y = angle;
              bag.computeWorldMatrix(true);
              sandbagParts.push(bag);
              debrisObbs.push({
                cx: bag.position.x,
                cy: bag.position.y,
                cz: bag.position.z,
                halfW: 0.21,
                halfH: 0.11,
                halfD: 0.39,
                nx: dirZ,
                nz: -dirX,
                dirX,
                dirZ,
                surface: 'sandbag',
              });
            }
          }
        }
      }
    }
  }

  if (postParts.length > 0) {
    const shoringPostsMerged = Mesh.MergeMeshes(postParts, true, true, undefined, false, false)!;
    shoringPostsMerged.name = 'shoringPostsMerged';
    shoringPostsMerged.material = woodMat;
    shoringPostsMerged.receiveShadows = true;
    shoringPostsMerged.doNotSyncBoundingInfo = true;
    shoringPostsMerged.freezeWorldMatrix();
    trenchStructureCasters.push(shoringPostsMerged);
    disposableNodes.push(shoringPostsMerged);
  }
  if (trenchWoodWallParts.length > 0) {
    const woodWallsMerged = Mesh.MergeMeshes(trenchWoodWallParts, true, true, undefined, false, false)!;
    woodWallsMerged.name = 'trenchWoodWallsMerged';
    woodWallsMerged.material = woodMat;
    woodWallsMerged.receiveShadows = true;
    woodWallsMerged.doNotSyncBoundingInfo = true;
    woodWallsMerged.freezeWorldMatrix();
    trenchStructureCasters.push(woodWallsMerged);
    disposableNodes.push(woodWallsMerged);
  }
  if (revetmentParts.length > 0) {
    const revetmentsMerged = Mesh.MergeMeshes(revetmentParts, true, true, undefined, false, false)!;
    revetmentsMerged.name = 'revetmentsMerged';
    revetmentsMerged.material = corrugatedMat;
    revetmentsMerged.receiveShadows = true;
    revetmentsMerged.doNotSyncBoundingInfo = true;
    revetmentsMerged.freezeWorldMatrix();
    trenchStructureCasters.push(revetmentsMerged);
    disposableNodes.push(revetmentsMerged);
  }

  // 6. Standing-Height Covered Timber Dugout Bunker (Rear Trench x: -12..-3.5, z: -18) + Covered Comm Canopy (x: -2, z: -16.4..-11.2)
  // Full standing clearance (>= 2.00m headroom), anchored cleanly on vertical timber columns and ground-seated side berms
  const bunkerFloorY = getGroundHeight(-7.7, -18);
  addSolidBox('bunkerRoofTimber', 8.6, 0.30, 3.6, -7.7, bunkerFloorY + 2.15, -18.0, woodMat);
  addSolidBox('bunkerRoofEarth', 8.2, 0.48, 3.3, -7.7, bunkerFloorY + 2.48, -18.0, sandbagMat);
  for (const bzSide of [-19.55, -16.45]) {
    addSolidBox(`bunkerSideCrib_${bzSide}`, 8.2, 0.72, 0.45, -7.7, bunkerFloorY + 2.04, bzSide, woodMat);
  }
  for (let bxCol = -11.6; bxCol <= -3.8; bxCol += 1.95) {
    for (const bzCol of [-19.42, -16.58]) {
      addSolidBox(`bunkerCol_${bxCol.toFixed(1)}_${bzCol}`, 0.18, 2.28, 0.18, bxCol, bunkerFloorY + 1.04, bzCol, woodMat);
    }
  }

  // Standing-height covered gallery section along North turn of Main Comm Trench (2.00m headroom, anchored to walls & ground)
  const commBunkerFloorY = getGroundHeight(-2.0, -13.9);
  addSolidBox('commGalleryRoofTimber', 3.5, 0.30, 5.2, -2.0, commBunkerFloorY + 2.15, -13.9, woodMat);
  addSolidBox('commGalleryRoofEarth', 3.2, 0.46, 4.9, -2.0, commBunkerFloorY + 2.46, -13.9, sandbagMat);
  for (const cxSide of [-3.52, -0.48]) {
    addSolidBox(`commSideCrib_${cxSide}`, 0.45, 0.72, 4.9, cxSide, commBunkerFloorY + 2.04, -13.9, woodMat);
  }
  for (let czCol = -16.1; czCol <= -11.7; czCol += 1.46) {
    for (const cxCol of [-3.40, -0.60]) {
      addSolidBox(`commCol_${cxCol}_${czCol.toFixed(1)}`, 0.18, 2.28, 0.18, cxCol, commBunkerFloorY + 1.04, czCol, woodMat);
    }
  }

  const bunkerLampMat = new PBRMaterial('bunkerLampMat', scene);
  bunkerLampMat.albedoColor = new Color3(1.0, 0.78, 0.42);
  bunkerLampMat.emissiveColor = new Color3(0.9, 0.5, 0.14);
  const bunkerLampMesh = MeshBuilder.CreateBox('bunkerLamp', { width: 0.24, height: 0.10, depth: 0.24 }, scene);
  bunkerLampMesh.position.set(-7.2, bunkerFloorY + 2.04, -18.0);
  bunkerLampMesh.material = bunkerLampMat;
  bunkerLampMesh.isPickable = false;
  bunkerLampMesh.doNotSyncBoundingInfo = true;
  bunkerLampMesh.freezeWorldMatrix();
  disposableNodes.push(bunkerLampMesh);

  const bunkerLight = new PointLight('bunkerLight', new Vector3(-7.2, bunkerFloorY + 1.88, -18.0), scene);
  bunkerLight.diffuse = new Color3(1.0, 0.70, 0.34);
  bunkerLight.range = 17;
  bunkerLight.intensity = 5;
  bunkerLight.renderPriority = 60;

  // Natural daylight spill lights shining through both open tunnel portals
  const northPortalLight = new SpotLight(
    'northPortalDaylight',
    new Vector3(6.5, -0.58, -1.05),
    new Vector3(0, -0.32, -0.95).normalize(),
    1.95,
    1.25,
    scene
  );
  northPortalLight.diffuse = new Color3(0.86, 0.90, 0.96);
  northPortalLight.specular = new Color3(0.65, 0.68, 0.72);
  northPortalLight.range = 6.8;
  northPortalLight.intensity = 18;
  northPortalLight.renderPriority = 50;

  const southPortalLight = new SpotLight(
    'southPortalDaylight',
    new Vector3(6.5, -0.58, -17.15),
    new Vector3(0, -0.32, 0.95).normalize(),
    1.95,
    1.25,
    scene
  );
  southPortalLight.diffuse = new Color3(0.86, 0.90, 0.96);
  southPortalLight.specular = new Color3(0.65, 0.68, 0.72);
  southPortalLight.range = 6.8;
  southPortalLight.intensity = 18;
  southPortalLight.renderPriority = 50;
  scene.sortLightsByPriority();

  // 6b. Pitch-Black Standing-Height Underground Connecting Gallery (Sealed Blackout Interior + Exterior Earth Mound)
  const tunnelDirtMat = new PBRMaterial('tunnelDirtMat', scene);
  tunnelDirtMat.albedoTexture = mudAlbedo;
  tunnelDirtMat.albedoColor = new Color3(0.42, 0.38, 0.34);
  tunnelDirtMat.bumpTexture = groundBump;
  tunnelDirtMat.bumpTexture.level = 0.75;
  tunnelDirtMat.metallic = 0.02;
  tunnelDirtMat.roughness = 0.90;
  tunnelDirtMat.environmentIntensity = 0.0;
  tunnelDirtMat.fogEnabled = false;

  const tunnelWoodMat = new PBRMaterial('tunnelWoodMat', scene);
  tunnelWoodMat.albedoTexture = woodMat.albedoTexture;
  tunnelWoodMat.bumpTexture = woodMat.bumpTexture;
  tunnelWoodMat.bumpTexture.level = 0.80;
  tunnelWoodMat.albedoColor = new Color3(0.56, 0.50, 0.44);
  tunnelWoodMat.metallic = 0.02;
  tunnelWoodMat.roughness = 0.88;
  tunnelWoodMat.environmentIntensity = 0.0;
  tunnelWoodMat.fogEnabled = false;

  const tunnelIronMat = new PBRMaterial('tunnelIronMat', scene);
  tunnelIronMat.albedoTexture = corrugatedMat.albedoTexture;
  tunnelIronMat.bumpTexture = corrugatedMat.bumpTexture;
  tunnelIronMat.bumpTexture.level = 0.95;
  tunnelIronMat.albedoColor = new Color3(0.46, 0.44, 0.42);
  tunnelIronMat.metallic = 0.56;
  tunnelIronMat.roughness = 0.64;
  tunnelIronMat.environmentIntensity = 0.0;
  tunnelIronMat.fogEnabled = false;

  const outdoorLightExcludedSet = new Set<AbstractMesh>();
  const setOutdoorLightsExcluded = (meshes: AbstractMesh[], excluded: boolean) => {
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (excluded) {
        if (!outdoorLightExcludedSet.has(m)) {
          outdoorLightExcludedSet.add(m);
          hemiLight.excludedMeshes.push(m);
          sunLight.excludedMeshes.push(m);
          bunkerLight.excludedMeshes.push(m);
        }
      } else if (outdoorLightExcludedSet.has(m)) {
        outdoorLightExcludedSet.delete(m);
        const hi = hemiLight.excludedMeshes.indexOf(m);
        if (hi >= 0) hemiLight.excludedMeshes.splice(hi, 1);
        const si = sunLight.excludedMeshes.indexOf(m);
        if (si >= 0) sunLight.excludedMeshes.splice(si, 1);
        const bi = bunkerLight.excludedMeshes.indexOf(m);
        if (bi >= 0) bunkerLight.excludedMeshes.splice(bi, 1);
        (m as unknown as { _resyncLightSources?: () => void })._resyncLightSources?.();
      }
    }
  };

  const tunnelDirtParts: Mesh[] = [];
  const tunnelWoodParts: Mesh[] = [];
  const tunnelIronParts: Mesh[] = [];
  const tunnelOutdoorSandParts: Mesh[] = [];
  const tunnelOutdoorWoodParts: Mesh[] = [];
  const tunnelOutdoorIronParts: Mesh[] = [];
  let tunSeq = 0;

  const addTunnelColliderOnly = (
    w: number,
    h: number,
    d: number,
    x: number,
    yCenter: number,
    z: number,
    surface: DebrisSurfaceKind = 'wood'
  ) => {
    pushCollider(
      {
        minX: x - w / 2,
        maxX: x + w / 2,
        minY: yCenter - h / 2,
        maxY: yCenter + h / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
      },
      surface
    );
  };

  const pushPart = (
    collector: Mesh[],
    w: number,
    h: number,
    d: number,
    x: number,
    yCenter: number,
    z: number,
    withCollider = false
  ) => {
    const b = MeshBuilder.CreateBox(`tun_${tunSeq++}`, { width: w, height: h, depth: d }, scene);
    b.position.set(x, yCenter, z);
    b.computeWorldMatrix(true);
    collector.push(b);
    if (withCollider) {
      addTunnelColliderOnly(w, h, d, x, yCenter, z, collector === tunnelIronParts ? 'metal' : 'wood');
    } else if (collector === tunnelDirtParts) {
      debrisObbs.push({
        cx: x,
        cy: yCenter,
        cz: z,
        halfW: w * 0.5,
        halfH: h * 0.5,
        halfD: d * 0.5,
        nx: 1,
        nz: 0,
        dirX: 0,
        dirZ: 1,
        surface: 'mud',
        isDuckboard: true,
      });
    }
  };

  // Subterranean standing-height walls (y: -2.75..-0.20, clear interior width ~1.94m & 2.13m headroom!)
  pushPart(tunnelIronParts, 0.36, 2.55, 5.45, 7.65, -1.475, -4.195, true); // North Branch East
  pushPart(tunnelIronParts, 0.36, 2.55, 3.55, 5.35, -1.475, -3.255, true); // North Branch West
  pushPart(tunnelIronParts, 3.16, 2.55, 0.36, 4.10, -1.475, -4.65, true); // Upper Dogleg North
  pushPart(tunnelIronParts, 3.36, 2.55, 0.36, 6.10, -1.475, -6.95, true); // Upper Dogleg South
  pushPart(tunnelIronParts, 0.36, 2.55, 9.20, 2.45, -1.475, -9.10, true); // Central Chamber West
  pushPart(tunnelIronParts, 0.36, 2.55, 4.92, 4.75, -1.475, -9.10, true); // Central Chamber East
  pushPart(tunnelIronParts, 3.36, 2.55, 0.36, 6.10, -1.475, -11.25, true); // Lower Dogleg North
  pushPart(tunnelIronParts, 3.16, 2.55, 0.36, 4.10, -1.475, -13.55, true); // Lower Dogleg South
  pushPart(tunnelIronParts, 0.36, 2.55, 3.55, 5.35, -1.475, -14.945, true); // South Branch West
  pushPart(tunnelIronParts, 0.36, 2.55, 5.60, 7.65, -1.475, -13.925, true); // South Branch East

  // Deep blackout mud floor slabs (-2.55m subterranean level)
  pushPart(tunnelDirtParts, 2.12, 0.04, 3.60, 6.50, -2.555, -4.35, false);
  pushPart(tunnelDirtParts, 4.70, 0.04, 2.12, 5.05, -2.555, -5.80, false);
  pushPart(tunnelDirtParts, 2.12, 0.04, 8.40, 3.60, -2.555, -9.10, false);
  pushPart(tunnelDirtParts, 4.70, 0.04, 2.12, 5.05, -2.555, -12.40, false);
  pushPart(tunnelDirtParts, 2.12, 0.04, 3.60, 6.50, -2.555, -13.75, false);

  // Standing-height timber plank ceiling (minY = -0.42m -> 2.13m headroom above -2.55m floor!)
  pushPart(tunnelWoodParts, 3.00, 0.16, 4.65, 6.50, -0.34, -4.90, false);
  pushPart(tunnelWoodParts, 5.40, 0.16, 3.00, 5.05, -0.34, -5.80, false);
  pushPart(tunnelWoodParts, 3.00, 0.16, 9.40, 3.60, -0.34, -9.10, false);
  pushPart(tunnelWoodParts, 5.40, 0.16, 3.00, 5.05, -0.34, -12.40, false);
  pushPart(tunnelWoodParts, 3.00, 0.16, 4.65, 6.50, -0.34, -13.30, false);

  // Standing-height ceiling colliders (smooth 2.13m–2.18m clearance right through both portals)
  addTunnelColliderOnly(2.85, 0.56, 0.60, 6.50, 0.04, -1.80);   // North Portal Lintel 1 (minY=-0.24)
  addTunnelColliderOnly(2.85, 0.62, 0.60, 6.50, -0.05, -2.35);  // North Portal Lintel 2 (minY=-0.36)
  addTunnelColliderOnly(3.15, 0.72, 4.65, 6.50, -0.06, -4.925); // North Branch Roof (minY=-0.42)
  addTunnelColliderOnly(5.60, 0.72, 3.15, 5.05, -0.06, -5.80);  // Upper Dogleg Roof
  addTunnelColliderOnly(3.15, 0.72, 9.60, 3.60, -0.06, -9.10);  // Central Chamber Roof
  addTunnelColliderOnly(5.60, 0.72, 3.15, 5.05, -0.06, -12.40); // Lower Dogleg Roof
  addTunnelColliderOnly(3.15, 0.72, 4.65, 6.50, -0.06, -13.275); // South Branch Roof
  addTunnelColliderOnly(2.85, 0.62, 0.60, 6.50, -0.05, -15.85); // South Portal Lintel 2 (minY=-0.36)
  addTunnelColliderOnly(2.85, 0.56, 0.60, 6.50, 0.04, -16.40);  // South Portal Lintel 1 (minY=-0.24)

  // Portal ceiling steps & side cheek fillers
  pushPart(tunnelOutdoorWoodParts, 2.55, 0.22, 0.62, 6.50, -0.15, -1.80, false);
  pushPart(tunnelWoodParts, 2.55, 0.22, 0.62, 6.50, -0.26, -2.35, false);
  pushPart(tunnelOutdoorWoodParts, 2.55, 0.22, 0.62, 6.50, -0.15, -16.40, false);
  pushPart(tunnelWoodParts, 2.55, 0.22, 0.62, 6.50, -0.26, -15.85, false);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.78, 0.95, 5.35, -0.45, -1.95, true);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.78, 0.95, 7.65, -0.45, -1.95, true);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.78, 0.95, 5.35, -0.45, -16.25, true);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.78, 0.95, 7.65, -0.45, -16.25, true);

  // Full standing-height timber shoring bents inside the underground gallery
  const ribPositions: Array<[number, number, number]> = [
    [6.50, -2.75, 0],
    [6.50, -4.15, 0],
    [5.05, -5.80, Math.PI / 2],
    [3.60, -6.90, 0],
    [3.60, -8.40, 0],
    [3.60, -9.90, 0],
    [3.60, -11.40, 0],
    [5.05, -12.40, Math.PI / 2],
    [6.50, -14.05, 0],
    [6.50, -15.45, 0],
  ];
  ribPositions.forEach(([rx, rz, rotY]) => {
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    for (const s of [-0.90, 0.90]) {
      const p = MeshBuilder.CreateBox(`tunPost_${tunSeq++}`, { width: 0.15, height: 2.08, depth: 0.15 }, scene);
      p.position.set(rx + cosR * s, -1.49, rz - sinR * s);
      p.rotation.y = rotY;
      p.computeWorldMatrix(true);
      tunnelWoodParts.push(p);
    }
    const cap = MeshBuilder.CreateBox(`tunCap_${tunSeq++}`, { width: 1.96, height: 0.15, depth: 0.16 }, scene);
    cap.position.set(rx, -0.44, rz);
    cap.rotation.y = rotY;
    cap.computeWorldMatrix(true);
    tunnelWoodParts.push(cap);
  });

  // Exterior earth-and-sandbag bunker roof mound (walkable from surface, seals all seams above -0.24..0.28)
  pushPart(tunnelOutdoorSandParts, 3.35, 0.40, 5.95, 6.50, 0.16, -4.55, false);
  pushPart(tunnelOutdoorSandParts, 5.95, 0.40, 3.35, 5.05, 0.16, -5.80, false);
  pushPart(tunnelOutdoorSandParts, 3.35, 0.40, 9.80, 3.60, 0.16, -9.10, false);
  pushPart(tunnelOutdoorSandParts, 5.95, 0.40, 3.35, 5.05, 0.16, -12.40, false);
  pushPart(tunnelOutdoorSandParts, 3.35, 0.40, 5.95, 6.50, 0.16, -13.65, false);

  // Weathered outdoor timber entrance portal frames + sandbag lintel caps at North (-1.50) & South (-16.70)
  [-1.50, -16.70].forEach((pz) => {
    pushPart(tunnelOutdoorWoodParts, 0.20, 2.38, 0.24, 5.44, -1.09, pz, false);
    pushPart(tunnelOutdoorWoodParts, 0.20, 2.38, 0.24, 7.56, -1.09, pz, false);
    pushPart(tunnelOutdoorWoodParts, 2.48, 0.28, 0.30, 6.50, -0.14, pz, false);
    pushPart(tunnelOutdoorSandParts, 2.75, 0.44, 0.72, 6.50, 0.14, pz + (pz > -9 ? -0.18 : 0.18), false);
  });

  const finalizeTunnelMesh = (parts: Mesh[], name: string, mat: PBRMaterial, blackout: boolean) => {
    if (parts.length === 0) return;
    const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
    merged.name = name;
    merged.material = mat;
    merged.isPickable = false;
    merged.receiveShadows = !blackout;
    merged.doNotSyncBoundingInfo = true;
    merged.freezeWorldMatrix();
    if (blackout) {
      setOutdoorLightsExcluded([merged], true);
    } else {
      shadowGen.addShadowCaster(merged, false);
    }
    disposableNodes.push(merged);
  };

  finalizeTunnelMesh(tunnelDirtParts, 'tunnelFloorMerged', tunnelDirtMat, true);
  finalizeTunnelMesh(tunnelWoodParts, 'tunnelTimberMerged', tunnelWoodMat, true);
  finalizeTunnelMesh(tunnelIronParts, 'tunnelWallsMerged', tunnelIronMat, true);
  finalizeTunnelMesh(tunnelOutdoorSandParts, 'tunnelRoofMoundMerged', sandbagMat, false);
  finalizeTunnelMesh(tunnelOutdoorWoodParts, 'tunnelPortalsMerged', woodMat, false);
  finalizeTunnelMesh(tunnelOutdoorIronParts, 'tunnelPortalCheeksMerged', corrugatedMat, false);

  const isClearOfTrenches = (px: number, pz: number, clearance = 1.8): boolean => {
    for (const seg of trenches) {
      if (distToSegment(px, pz, seg.ax, seg.az, seg.bx, seg.bz).dist < seg.halfWidth + clearance) {
        return false;
      }
    }
    for (const r of ramps) {
      if (distToSegment(px, pz, r.ax, r.az, r.bx, r.bz).dist < r.halfWidth + clearance) {
        return false;
      }
    }
    return true;
  };

  // 7. Grounded Sandbag Firing Positions (Set back cleanly on outer parapet rims, never blocking trenches)
  const sandbagClusters: Array<{ x: number; z: number; rotY: number; rows: number }> = [
    { x: -12.0, z: 5.0, rotY: 0.2, rows: 3 },
    { x: -4.2, z: 4.3, rotY: -0.14, rows: 3 },
    { x: 14.5, z: 4.6, rotY: -0.22, rows: 3 },
    { x: -3.5, z: 34.4, rotY: 0.15, rows: 3 },
  ];

  sandbagClusters.forEach((cl) => {
    if (!isClearOfTrenches(cl.x, cl.z, 1.75)) return;
    const baseY = minGroundInRadius(cl.x, cl.z, 0.9);
    for (let r = 0; r < cl.rows; r++) {
      for (let k = -1; k <= 1; k++) {
        const bag = MeshBuilder.CreateBox(
          `sb_${sbIdx++}`,
          { width: 0.72, height: 0.24, depth: 0.38 },
          scene
        );
        const off = k * 0.68 + (r % 2) * 0.18;
        bag.position.set(
          cl.x + Math.cos(cl.rotY) * off,
          baseY + 0.04 + r * 0.21,
          cl.z - Math.sin(cl.rotY) * off
        );
        bag.rotation.y = cl.rotY;
        bag.computeWorldMatrix(true);
        sandbagParts.push(bag);
      }
    }
    const dirX = Math.sin(cl.rotY);
    const dirZ = Math.cos(cl.rotY);
    const nx = dirZ;
    const nz = -dirX;
    const halfW = 1.15;
    const halfH = cl.rows * 0.105 + 0.20;
    const halfD = 0.28;
    const cy = baseY + halfH - 0.15;
    debrisObbs.push({
      cx: cl.x,
      cy,
      cz: cl.z,
      halfW,
      halfH,
      halfD,
      nx,
      nz,
      dirX,
      dirZ,
      surface: 'sandbag',
    });
    const rx = Math.abs(nx) * halfW + Math.abs(dirX) * halfD;
    const rz = Math.abs(nz) * halfW + Math.abs(dirZ) * halfD;
    pushCollider(
      {
        minX: cl.x - rx,
        maxX: cl.x + rx,
        minY: baseY - 0.3,
        maxY: baseY + cl.rows * 0.21 + 0.1,
        minZ: cl.z - rz,
        maxZ: cl.z + rz,
      },
      'sandbag',
      true,
      false,
      true
    );
  });
  // 7b. Protective Sandbag Traverse Chicane in Rear Support Trench (seals East-West LOS into starting Dugout Bunker while leaving a 1.20m walkable S-bend)
  const rearChicaneY = minGroundInRadius(3.3, -18.0, 1.5);
  addSolidBox('rearTraverseChicaneA', 0.65, 1.85, 1.35, 2.2, rearChicaneY + 0.80, -18.55, sandbagMat, true, sandbagParts);
  addSolidBox('rearTraverseChicaneB', 0.65, 1.85, 1.35, 4.4, rearChicaneY + 0.80, -17.45, sandbagMat, true, sandbagParts);

  if (sandbagParts.length > 0) {
    const sandbagsMerged = Mesh.MergeMeshes(sandbagParts, true, true, undefined, false, false)!;
    sandbagsMerged.name = 'sandbagsMerged';
    sandbagsMerged.material = sandbagMat;
    sandbagsMerged.isPickable = false;
    sandbagsMerged.receiveShadows = true;
    sandbagsMerged.doNotSyncBoundingInfo = true;
    sandbagsMerged.freezeWorldMatrix();
    shadowGen.addShadowCaster(sandbagsMerged, false);
    disposableNodes.push(sandbagsMerged);
  }

  // 8. Shattered Brick & Concrete Building Ruins (Merged into 1 static mesh + individual colliders)
  const brickParts: Mesh[] = [];
  const ruinsMinY = minGroundInRadius(9.5, 29.5, 4.5);
  const addRuinedWall = (
    name: string,
    w: number,
    topY: number,
    d: number,
    x: number,
    z: number
  ) => {
    const bottomY = ruinsMinY - 0.85;
    const h = topY - bottomY;
    addSolidBox(name, w, h, d, x, bottomY + h * 0.5, z, brickMat, true, brickParts);
  };

  // Front masonry wall with open doorway at x: 8.7..11.1
  addRuinedWall('ruinFrontL', 3.4, ruinsMinY + 3.4, 0.55, 7.0, 26.2);
  addRuinedWall('ruinFrontLTooth', 1.4, ruinsMinY + 4.1, 0.55, 6.0, 26.2);
  addRuinedWall('ruinFrontR', 2.8, ruinsMinY + 2.7, 0.55, 12.6, 26.2);
  addSolidBox('ruinLintel', 2.8, 0.75, 0.55, 9.9, ruinsMinY + 2.85, 26.2, brickMat, true, brickParts);

  // Side stepped broken walls
  addRuinedWall('ruinWestA', 0.55, ruinsMinY + 4.0, 4.4, 5.5, 28.4);
  addRuinedWall('ruinWestB', 0.55, ruinsMinY + 2.2, 3.2, 5.5, 32.2);
  addRuinedWall('ruinEastA', 0.55, ruinsMinY + 3.1, 4.8, 13.8, 28.8);
  addRuinedWall('ruinBack', 4.6, ruinsMinY + 2.3, 0.55, 7.8, 33.6);

  // Protruding bent rusted rebar rods (merged)
  const rebarCoords: Array<[number, number, number, number]> = [
    [6.6, ruinsMinY + 4.1, 26.2, 0.35],
    [7.2, ruinsMinY + 3.5, 26.2, -0.45],
    [12.4, ruinsMinY + 2.8, 26.2, 0.5],
    [5.5, ruinsMinY + 4.0, 29.5, -0.35],
  ];
  const rebarParts: Mesh[] = [];
  rebarCoords.forEach(([rx, ry, rz, tilt], idx) => {
    const rod = MeshBuilder.CreateCylinder(`rebar_${idx}`, { diameter: 0.04, height: 1.1, tessellation: 5 }, scene);
    rod.position.set(rx, ry + 0.35, rz);
    rod.rotation.set(tilt, 0, tilt * 0.6);
    rod.computeWorldMatrix(true);
    rebarParts.push(rod);
  });
  if (rebarParts.length > 0) {
    const rebarsMerged = Mesh.MergeMeshes(rebarParts, true, true, undefined, false, false)!;
    rebarsMerged.name = 'rebarsMerged';
    rebarsMerged.material = rustySteelMat;
    rebarsMerged.isPickable = false;
    rebarsMerged.receiveShadows = false;
    rebarsMerged.doNotSyncBoundingInfo = true;
    rebarsMerged.freezeWorldMatrix();
    disposableNodes.push(rebarsMerged);
  }

  // 9. Grounded Damaged Steel Lattice Pylon (Concrete Pier Footings + Single Merged Steel Truss!)
  const pylonX = -21;
  const pylonZ = 25;
  const pylonMinY = minGroundInRadius(pylonX, pylonZ, 1.8);

  // 4 concrete pier blocks sunk -0.9m into earth
  const pierOffsets: Array<[number, number]> = [
    [-1.05, -1.05],
    [1.05, -1.05],
    [-1.05, 1.05],
    [1.05, 1.05],
  ];
  pierOffsets.forEach(([ox, oz], idx) => {
    const gy = getGroundHeight(pylonX + ox, pylonZ + oz);
    const pierTop = Math.max(gy + 0.25, pylonMinY + 0.45);
    const bottomY = pylonMinY - 1.0;
    addSolidBox(
      `pylonPier_${idx}`,
      0.52,
      pierTop - bottomY,
      0.52,
      pylonX + ox,
      bottomY + (pierTop - bottomY) * 0.5,
      pylonZ + oz,
      brickMat,
      true,
      brickParts
    );
  });

  if (brickParts.length > 0) {
    const brickMerged = Mesh.MergeMeshes(brickParts, true, true, undefined, false, false)!;
    brickMerged.name = 'ruinsAndPiersMerged';
    brickMerged.material = brickMat;
    brickMerged.receiveShadows = true;
    brickMerged.doNotSyncBoundingInfo = true;
    brickMerged.freezeWorldMatrix();
    shadowGen.addShadowCaster(brickMerged, false);
    disposableNodes.push(brickMerged);
  }

  // Build unified tilted lattice tower from individual bars -> single MergeMeshes (ZERO child freeze bugs!)
  const pylonParts: Mesh[] = [];
  const legSpecs: Array<[number, number, number, number]> = [
    [-1.05, -1.05, -0.045, 0.045],
    [1.05, -1.05, -0.045, -0.045],
    [-1.05, 1.05, 0.045, 0.045],
    [1.05, 1.05, 0.045, -0.045],
  ];
  legSpecs.forEach(([ox, oz, rx, rz], idx) => {
    const leg = MeshBuilder.CreateBox(`pLeg_${idx}`, { width: 0.14, height: 19.5, depth: 0.14 }, scene);
    leg.position.set(ox * 0.72, 9.6, oz * 0.72);
    leg.rotation.set(rx, 0, rz);
    pylonParts.push(leg);
  });

  for (let tier = 0; tier < 7; tier++) {
    const y = 2.0 + tier * 2.45;
    const w = (1.15 - tier * 0.095) * 2;
    const hw = w * 0.5;
    const bN = MeshBuilder.CreateBox(`pBN_${tier}`, { width: w, height: 0.09, depth: 0.09 }, scene);
    bN.position.set(0, y, hw);
    const bS = MeshBuilder.CreateBox(`pBS_${tier}`, { width: w, height: 0.09, depth: 0.09 }, scene);
    bS.position.set(0, y, -hw);
    const bE = MeshBuilder.CreateBox(`pBE_${tier}`, { width: 0.09, height: 0.09, depth: w }, scene);
    bE.position.set(hw, y, 0);
    const bW = MeshBuilder.CreateBox(`pBW_${tier}`, { width: 0.09, height: 0.09, depth: w }, scene);
    bW.position.set(-hw, y, 0);
    pylonParts.push(bN, bS, bE, bW);

    // Diagonal brace on N/S faces
    const diag = MeshBuilder.CreateBox(`pDiag_${tier}`, { width: w * 1.18, height: 0.07, depth: 0.07 }, scene);
    diag.position.set(0, y - 1.15, hw);
    diag.rotation.z = tier % 2 === 0 ? 0.72 : -0.72;
    pylonParts.push(diag);
  }

  // Bent top cross-arm
  const crossArm = MeshBuilder.CreateBox('pCrossArm', { width: 4.8, height: 0.14, depth: 0.14 }, scene);
  crossArm.position.set(0, 17.8, 0);
  crossArm.rotation.z = -0.18;
  pylonParts.push(crossArm);

  const pylonTower = Mesh.MergeMeshes(pylonParts, true, true, undefined, false, false)!;
  pylonTower.name = 'damagedSteelPylon';
  pylonTower.position.set(pylonX, pylonMinY + 0.15, pylonZ);
  pylonTower.rotation.set(0.03, 0.22, -0.07);
  pylonTower.material = rustySteelMat;
  pylonTower.receiveShadows = true;
  pylonTower.computeWorldMatrix(true);
  pylonTower.freezeWorldMatrix();
  shadowGen.addShadowCaster(pylonTower, false);
  disposableNodes.push(pylonTower);

  // 10. Grounded Shattered Dead Pine Forest (Destructible Standing Trees with Falling Physics!)
  const treeArchA = buildDeadTreeArchetype('deadTreeA', 13.5, 0.22, 0.2, barkMat, scene);
  const treeArchB = buildDeadTreeArchetype('deadTreeB', 11.0, 0.19, 1.4, barkMat, scene);
  const cutArchA = buildCutTreeArchetype('cutTreeA', 13.5, 0.22, 0.2, barkMat, innerWoodMat, scene);
  const cutArchB = buildCutTreeArchetype('cutTreeB', 11.0, 0.19, 1.4, barkMat, innerWoodMat, scene);
  disposableNodes.push(
    treeArchA,
    treeArchB,
    cutArchA.stumpBark,
    cutArchA.stumpCore,
    cutArchA.upperBark,
    cutArchA.upperCore,
    cutArchB.stumpBark,
    cutArchB.stumpCore,
    cutArchB.upperBark,
    cutArchB.upperCore
  );

  const isNearTrenchOrRuins = (tx: number, tz: number): boolean => {
    if (tx > 3.5 && tx < 16 && tz > 24 && tz < 36) return true;
    if (Math.hypot(tx - pylonX, tz - pylonZ) < 3.6) return true;
    for (const seg of trenches) {
      if (distToSegment(tx, tz, seg.ax, seg.az, seg.bx, seg.bz).dist < seg.halfWidth + 2.0) {
        return true;
      }
    }
    for (const r of ramps) {
      if (distToSegment(tx, tz, r.ax, r.az, r.bx, r.bz).dist < r.halfWidth + 1.8) {
        return true;
      }
    }
    return false;
  };

  let seed = 2027;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  let placedTrees = 0;
  let attempts = 0;
  while (placedTrees < 92 && attempts < 700) {
    attempts++;
    const tx = (rand() - 0.5) * 98;
    const tz = -42 + rand() * 94;
    if (isNearTrenchOrRuins(tx, tz)) continue;

    // Sample minimum ground across root radius so roots NEVER float even on crater slopes
    const ty = minGroundInRadius(tx, tz, 0.45);
    const scaleH = 0.65 + rand() * 0.72;
    const scaleW = 0.72 + rand() * 0.55;
    const isArchA = placedTrees % 2 === 0;
    const master = isArchA ? treeArchA : treeArchB;
    const baseR = isArchA ? 0.22 : 0.19;
    const baseH = isArchA ? 13.5 : 11.0;

    const tree = master.createInstance(`tree_${placedTrees}`);
    const rotX = (rand() - 0.5) * 0.03;
    const rotY = rand() * Math.PI * 2;
    const rotZ = (rand() - 0.5) * 0.03;
    tree.position.set(tx, ty + 0.1, tz);
    tree.scaling.set(scaleW, scaleH, scaleW);
    tree.rotation.set(rotX, rotY, rotZ);
    tree.isPickable = false;
    tree.doNotSyncBoundingInfo = true;
    tree.freezeWorldMatrix();
    const shadowLimX = IS_MOBILE ? 24 : 34;
    const shadowMinZ = IS_MOBILE ? -16 : -28;
    const shadowMaxZ = IS_MOBILE ? 38 : 46;
    const castsShadow = Math.abs(tx) < shadowLimX && tz > shadowMinZ && tz < shadowMaxZ;
    if (castsShadow) {
      setShadowCaster(tree, true);
    } else {
      outerTreeCasters.push(tree);
    }

    const colliderIdx = pushCollider(
      {
        minX: tx - 0.24 * scaleW,
        maxX: tx + 0.24 * scaleW,
        minY: ty - 0.5,
        maxY: ty + 4.0,
        minZ: tz - 0.24 * scaleW,
        maxZ: tz + 0.24 * scaleW,
      },
      'tree',
      false,
      true
    );
    const maxHp = Math.round(105 * scaleW);
    const rotQ = Quaternion.RotationYawPitchRoll(rotY, rotX, rotZ);
    const rotMatrix = new Matrix();
    Matrix.FromQuaternionToRef(rotQ, rotMatrix);
    const invRotMatrix = Matrix.Invert(rotMatrix);
    trees.push({
      id: placedTrees,
      x: tx,
      y: ty,
      z: tz,
      scaleW,
      scaleH,
      rotX,
      rotY,
      rotZ,
      baseRadius: baseR * scaleW,
      trunkHeight: (baseH - 0.8) * scaleH,
      archHeight: baseH,
      archBaseRadius: baseR,
      rotMatrix,
      invRotMatrix,
      hp: maxHp,
      maxHp,
      cutY: ty + 1.05,
      cutYLocked: false,
      colliderIdx,
      stumpColliderIdx: -1,
      fallenColliderIdxs: [],
      standingMesh: tree,
      pivotNode: null,
      woundsGroup: null,
      upperWoundsGroup: null,
      stumpBarkMesh: null,
      stumpCoreMesh: null,
      upperBarkMesh: null,
      upperCoreMesh: null,
      fallState: 'standing',
      fallDirX: Math.cos(rotY),
      fallDirZ: Math.sin(rotY),
      fallAngle: 0,
      fallAngVel: 0,
      targetFallAngle: Math.PI * 0.5,
      bouncedOnce: false,
      shudderAmp: 0,
      shudderPhase: 0,
      castsShadow,
    });
    placedTrees++;
  }

  // 10B. Fallen Trees Bridging Over Trenches, Crater Cover Logs & Tactical War Assets
  const fallenBarkParts: Mesh[] = [];
  const fallenInnerParts: Mesh[] = [];
  const fallenChockParts: Mesh[] = [];
  let ftSeq = 0;

  const addFallenTreeCover = (
    cx: number,
    cz: number,
    yaw: number,
    length: number,
    radius: number,
    isTrenchBridge: boolean
  ) => {
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    const nx = dirZ;
    const nz = -dirX;
    const halfL = length * 0.5;
    const ax = cx - dirX * halfL;
    const az = cz - dirZ * halfL;
    const bx = cx + dirX * halfL;
    const bz = cz + dirZ * halfL;

    const endGroundA = getGroundHeight(ax, az);
    const endGroundB = getGroundHeight(bx, bz);
    let cy: number;
    let pitch = 0;
    if (isTrenchBridge) {
      const bankTop = Math.max(endGroundA, endGroundB, 0.12);
      cy = bankTop + radius * 0.55;
      pitch = 0;
    } else {
      const midG = getGroundHeight(cx, cz);
      const ayG = endGroundA + radius * 0.45;
      const byG = endGroundB + radius * 0.45;
      cy = Math.min(midG + radius * 0.55, (ayG + byG) * 0.5);
      pitch = Math.atan2(ayG - byG, length);
    }

    const ay = cy + Math.sin(pitch) * halfL;
    const by = cy - Math.sin(pitch) * halfL;

    // Main tapered bark trunk oriented horizontally along (dirX, dirZ)
    const trunk = MeshBuilder.CreateCylinder(
      `fallenTrunk_${ftSeq++}`,
      { diameterTop: radius * 1.45, diameterBottom: radius * 2.15, height: length, tessellation: 8 },
      scene
    );
    trunk.position.set(cx, cy, cz);
    trunk.rotation.set(Math.PI * 0.5 + pitch, yaw, 0);
    trunk.computeWorldMatrix(true);
    fallenBarkParts.push(trunk);

    // Jagged inner-wood snapped ends (visible golden fibers where shell blast snapped the tree!)
    for (const endSign of [-1, 1]) {
      const endPosX = endSign < 0 ? ax : bx;
      const endPosY = endSign < 0 ? ay : by;
      const endPosZ = endSign < 0 ? az : bz;
      const endR = endSign < 0 ? radius * 1.04 : radius * 0.72;
      const cap = MeshBuilder.CreateCylinder(
        `fallenCap_${ftSeq++}`,
        { diameterTop: endR * 1.85, diameterBottom: endR * 1.65, height: 0.08, tessellation: 8 },
        scene
      );
      cap.position.set(endPosX, endPosY, endPosZ);
      cap.rotation.set(Math.PI * 0.5 + pitch, yaw, 0);
      cap.computeWorldMatrix(true);
      fallenInnerParts.push(cap);

      for (let spIdx = 0; spIdx < 4; spIdx++) {
        const ang = (spIdx / 4) * Math.PI * 2 + ftSeq * 0.7;
        const sp = MeshBuilder.CreateCylinder(
          `fallenSp_${ftSeq++}`,
          { diameterTop: 0.01, diameterBottom: endR * 0.42, height: 0.22 + (spIdx % 2) * 0.1, tessellation: 4 },
          scene
        );
        const radOff = endR * 0.45;
        sp.position.set(
          endPosX + nx * Math.cos(ang) * radOff + dirX * endSign * 0.08,
          endPosY + Math.sin(ang) * radOff,
          endPosZ + nz * Math.cos(ang) * radOff + dirZ * endSign * 0.08
        );
        sp.rotation.set(Math.PI * 0.5 + pitch + (spIdx % 2 === 0 ? 0.16 : -0.14), yaw + endSign * 0.12, 0);
        sp.computeWorldMatrix(true);
        fallenInnerParts.push(sp);
      }

      // Ground-anchored earth/mud berm chocks under ends so bridges & logs sit grounded cleanly
      if (isTrenchBridge) {
        const chockX = cx + dirX * endSign * (halfL * 0.62);
        const chockZ = cz + dirZ * endSign * (halfL * 0.62);
        const gChock = getGroundHeight(chockX, chockZ);
        if (gChock > -0.45) {
          const chock = MeshBuilder.CreateBox(
            `fallenChock_${ftSeq++}`,
            { width: radius * 2.6, height: Math.max(0.28, cy - gChock + 0.12), depth: 0.85 },
            scene
          );
          chock.position.set(chockX, (gChock + cy - radius * 0.4) * 0.5, chockZ);
          chock.rotation.y = yaw;
          chock.computeWorldMatrix(true);
          fallenChockParts.push(chock);
        }
      }
    }

    // Broken side branch stubs sticking off the fallen trunk (keeps overhead area clear above walkways)
    for (let b = 0; b < 3; b++) {
      const frac = -0.32 + b * 0.34;
      const bPosX = cx + dirX * (length * frac);
      const bPosY = cy - Math.sin(pitch) * (length * frac);
      const bPosZ = cz + dirZ * (length * frac);
      const side = b % 2 === 0 ? 1 : -1;
      const bLen = 0.72 + (b % 2) * 0.35;
      const br = MeshBuilder.CreateCylinder(
        `fallenBr_${ftSeq++}`,
        { diameterTop: 0.025, diameterBottom: 0.075, height: bLen, tessellation: 5 },
        scene
      );
      br.position.set(bPosX + nx * side * bLen * 0.36, bPosY + bLen * 0.25, bPosZ + nz * side * bLen * 0.36);
      br.rotation.set(0.55, yaw + side * 0.85, side * 0.75);
      br.computeWorldMatrix(true);
      fallenBarkParts.push(br);
    }

    // Shootable cylinder capsule ('tree') + walk/cover colliders along the trunk
    trunkCapsules.push({ ax, ay, az, bx, by, bz, radius });
    const segCount = isTrenchBridge ? 4 : 5;
    for (let s = 0; s < segCount; s++) {
      const u = (s + 0.5) / segCount;
      // Skip center collider right over trench walkway on overhead bridges so players walk under freely
      if (isTrenchBridge && s > 0 && s < segCount - 1) {
        const px = ax + (bx - ax) * u;
        const py = ay + (by - ay) * u;
        const pz = az + (bz - az) * u;
        pushCollider(
          {
            minX: px - radius * 1.15,
            maxX: px + radius * 1.15,
            minY: py - radius * 0.92,
            maxY: py + radius * 0.92,
            minZ: pz - radius * 1.15,
            maxZ: pz + radius * 1.15,
          },
          'tree',
          true,
          false,
          true
        );
      } else {
        const px = ax + (bx - ax) * u;
        const py = ay + (by - ay) * u;
        const pz = az + (bz - az) * u;
        pushCollider(
          {
            minX: px - radius * 1.15,
            maxX: px + radius * 1.15,
            minY: py - radius * 1.3,
            maxY: py + radius * 0.95,
            minZ: pz - radius * 1.15,
            maxZ: pz + radius * 1.15,
          },
          'tree',
          true,
          false,
          true
        );
      }
    }
  };

  // Grounded Fallen Logs resting flush on the earth in No Man's Land (no floating overhead bridge logs)
  addFallenTreeCover(-7.6, 17.6, 1.24, 5.6, 0.23, false);
  addFallenTreeCover(7.4, 16.4, -1.12, 5.4, 0.22, false);
  addFallenTreeCover(-15.2, 29.0, 0.65, 5.8, 0.23, false);

  if (fallenBarkParts.length > 0) {
    const fallenTreesMerged = Mesh.MergeMeshes(fallenBarkParts, true, true, undefined, false, false)!;
    fallenTreesMerged.name = 'fallenTrenchTreesMerged';
    fallenTreesMerged.material = barkMat;
    fallenTreesMerged.isPickable = false;
    fallenTreesMerged.receiveShadows = true;
    fallenTreesMerged.doNotSyncBoundingInfo = true;
    fallenTreesMerged.freezeWorldMatrix();
    shadowGen.addShadowCaster(fallenTreesMerged, false);
    disposableNodes.push(fallenTreesMerged);
  }
  if (fallenInnerParts.length > 0) {
    const fallenFibersMerged = Mesh.MergeMeshes(fallenInnerParts, true, true, undefined, false, false)!;
    fallenFibersMerged.name = 'fallenTreeFibersMerged';
    fallenFibersMerged.material = innerWoodMat;
    fallenFibersMerged.isPickable = false;
    fallenFibersMerged.receiveShadows = true;
    fallenFibersMerged.doNotSyncBoundingInfo = true;
    fallenFibersMerged.freezeWorldMatrix();
    disposableNodes.push(fallenFibersMerged);
  }
  if (fallenChockParts.length > 0) {
    const fallenChocksMerged = Mesh.MergeMeshes(fallenChockParts, true, true, undefined, false, false)!;
    fallenChocksMerged.name = 'fallenTreeChocksMerged';
    fallenChocksMerged.material = sandbagMat;
    fallenChocksMerged.isPickable = false;
    fallenChocksMerged.receiveShadows = true;
    fallenChocksMerged.doNotSyncBoundingInfo = true;
    fallenChocksMerged.freezeWorldMatrix();
    disposableNodes.push(fallenChocksMerged);
  }

  // 10C. Minimal Grounded Military Ammo Crates (placed strictly outside trenches for unobstructed movement)
  const concreteParts: Mesh[] = [];
  const armorParts: Mesh[] = [];
  const ammoCrateParts: Mesh[] = [];
  const steelPropParts: Mesh[] = [];
  let warSeq = 0;

  const pushOrientedBox = (
    collector: Mesh[],
    w: number,
    h: number,
    d: number,
    cx: number,
    cy: number,
    cz: number,
    yaw: number,
    surface: DebrisSurfaceKind,
    addCollider = true,
    pitch = 0
  ) => {
    const box = MeshBuilder.CreateBox(`warBox_${warSeq++}`, { width: w, height: h, depth: d }, scene);
    box.position.set(cx, cy, cz);
    box.rotation.set(pitch, yaw, 0);
    box.computeWorldMatrix(true);
    collector.push(box);

    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    const nx = dirZ;
    const nz = -dirX;
    debrisObbs.push({
      cx,
      cy,
      cz,
      halfW: w * 0.5,
      halfH: h * 0.5,
      halfD: d * 0.5,
      nx,
      nz,
      dirX,
      dirZ,
      surface,
    });
    if (addCollider) {
      const rx = Math.abs(nx) * (w * 0.5) + Math.abs(dirX) * (d * 0.5);
      const rz = Math.abs(nz) * (w * 0.5) + Math.abs(dirZ) * (d * 0.5);
      pushCollider(
        {
          minX: cx - rx,
          maxX: cx + rx,
          minY: cy - h * 0.5,
          maxY: cy + h * 0.5,
          minZ: cz - rz,
          maxZ: cz + rz,
        },
        surface,
        true,
        false,
        true
      );
    }
  };

  // Military Wooden Ammo Crates tucked strictly outside all trenches & walkways
  const crateStacks: Array<[number, number, number, number]> = [
    [7.4, 29.8, 0.45, 2],
    [-1.5, -20.6, 0.14, 2],
    [2.8, 19.8, -0.22, 1],
  ];
  crateStacks.forEach(([cx, cz, yaw, levels]) => {
    if (!isClearOfTrenches(cx, cz, 1.5)) return;
    const baseY = minGroundInRadius(cx, cz, 0.55);
    pushOrientedBox(ammoCrateParts, 0.96, 0.46, 0.58, cx, baseY + 0.21, cz, yaw, 'wood', true);
    if (levels > 1) {
      pushOrientedBox(ammoCrateParts, 0.72, 0.38, 0.46, cx + 0.06, baseY + 0.62, cz - 0.04, yaw + 0.22, 'wood', true);
    }
  });

  const finalizeWarGroup = (parts: Mesh[], name: string, mat: PBRMaterial) => {
    if (parts.length === 0) return;
    const merged = Mesh.MergeMeshes(parts, true, true, undefined, false, false)!;
    merged.name = name;
    merged.material = mat;
    merged.isPickable = false;
    merged.receiveShadows = true;
    merged.doNotSyncBoundingInfo = true;
    merged.freezeWorldMatrix();
    shadowGen.addShadowCaster(merged, false);
    disposableNodes.push(merged);
  };
  finalizeWarGroup(concreteParts, 'warConcreteBarriersMerged', concreteMat);
  finalizeWarGroup(armorParts, 'warArmorCoversMerged', armorSteelMat);
  finalizeWarGroup(ammoCrateParts, 'warAmmoCratesMerged', ammoWoodMat);
  finalizeWarGroup(steelPropParts, 'warSteelPropsMerged', rustySteelMat);

  // 11. Dry Autumn/Winter Battlefield Vegetation:
  //     (a) Low dry golden-straw grass carpet merged into 1 draw call
  //     (b) Interactive instanced tall dry grass tufts
  //     (c) Interactive instanced bare/twiggy autumn bushes & saplings (with sparse russet dried leaves)
  //     All interactive items use a spatial hash grid + damped spring bend-aside physics.
  const pushColoredQuad = (
    pos: number[],
    norm: number[],
    col: number[],
    idx: number[],
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number
  ) => {
    const base = pos.length / 3;
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(r0, g0, b0, 1, r0, g0, b0, 1, r1, g1, b1, 1, r1, g1, b1, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const pushTaperedBlade = (
    pos: number[],
    norm: number[],
    col: number[],
    idx: number[],
    ox: number, oy: number, oz: number,
    yaw: number,
    height: number,
    baseW: number,
    lean: number,
    bendArch: number,
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number
  ) => {
    const dirX = Math.cos(yaw);
    const dirZ = Math.sin(yaw);
    const sideX = -dirZ;
    const sideZ = dirX;
    const hw0 = baseW * 0.5;
    const hw1 = baseW * 0.28;

    const midY = oy + height * 0.52;
    const midOff = lean * 0.42;
    const tipY = oy + height * (1.0 - bendArch * 0.14);
    const tipOff = lean + bendArch * height * 0.28;

    const b0x = ox - sideX * hw0, b0z = oz - sideZ * hw0;
    const b1x = ox + sideX * hw0, b1z = oz + sideZ * hw0;
    const m0x = ox + dirX * midOff - sideX * hw1, m0z = oz + dirZ * midOff - sideZ * hw1;
    const m1x = ox + dirX * midOff + sideX * hw1, m1z = oz + dirZ * midOff + sideZ * hw1;
    const tx = ox + dirX * tipOff, tz = oz + dirZ * tipOff;

    const rm = (r0 + r1) * 0.52;
    const gm = (g0 + g1) * 0.52;
    const bm = (b0 + b1) * 0.52;

    const base = pos.length / 3;
    pos.push(
      b0x, oy, b0z,
      b1x, oy, b1z,
      m1x, midY, m1z,
      m0x, midY, m0z,
      tx, tipY, tz
    );
    const nx = -dirX * 0.25;
    const ny = 0.94;
    const nz = -dirZ * 0.25;
    norm.push(
      nx, ny, nz,
      nx, ny, nz,
      nx, ny, nz,
      nx, ny, nz,
      nx, ny, nz
    );
    col.push(
      r0, g0, b0, 1,
      r0, g0, b0, 1,
      rm, gm, bm, 1,
      rm, gm, bm, 1,
      r1, g1, b1, 1
    );
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3, base + 3, base + 2, base + 4);
  };

  const pushBranchRibbon = (
    pos: number[],
    norm: number[],
    col: number[],
    idx: number[],
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    w0: number, w1: number,
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number
  ) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len, ty = dy / len, tz = dz / len;
    // Two crossed thin ribbons so twigs read crisply from every angle
    let px = -tz, py = 0, pz = tx;
    let pl = Math.hypot(px, pz);
    if (pl < 0.05) {
      px = 1; py = 0; pz = 0; pl = 1;
    }
    px /= pl; pz /= pl;
    const qx = ty * pz - tz * py;
    const qy = tz * px - tx * pz;
    const qz = tx * py - ty * px;
    const ql = Math.hypot(qx, qy, qz) || 1;
    const s2x = qx / ql, s2y = qy / ql, s2z = qz / ql;

    const hw0 = w0 * 0.5, hw1 = w1 * 0.5;
    pushColoredQuad(
      pos, norm, col, idx,
      ax - px * hw0, ay - py * hw0, az - pz * hw0,
      ax + px * hw0, ay + py * hw0, az + pz * hw0,
      bx + px * hw1, by + py * hw1, bz + pz * hw1,
      bx - px * hw1, by - py * hw1, bz - pz * hw1,
      r0, g0, b0, r1, g1, b1
    );
    pushColoredQuad(
      pos, norm, col, idx,
      ax - s2x * hw0, ay - s2y * hw0, az - s2z * hw0,
      ax + s2x * hw0, ay + s2y * hw0, az + s2z * hw0,
      bx + s2x * hw1, by + s2y * hw1, bz + s2z * hw1,
      bx - s2x * hw1, by - s2y * hw1, bz - s2z * hw1,
      r0, g0, b0, r1, g1, b1
    );
  };

  const pushDriedLeafCard = (
    pos: number[],
    norm: number[],
    col: number[],
    idx: number[],
    cx: number, cy: number, cz: number,
    yaw: number, tilt: number, size: number,
    r: number, g: number, b: number
  ) => {
    const sy = Math.sin(yaw), cyw = Math.cos(yaw);
    const st = Math.sin(tilt), ct = Math.cos(tilt);
    const fx = cyw * ct, fy = st, fz = sy * ct;
    const sx = -sy, sz = cyw;
    const hw = size * 0.55;
    const hl = size * 0.85;
    const base = pos.length / 3;
    pos.push(
      cx - fx * hl * 0.4, cy - fy * hl * 0.4, cz - fz * hl * 0.4,
      cx + sx * hw, cy - size * 0.08, cz + sz * hw,
      cx + fx * hl, cy + fy * hl - size * 0.16, cz + fz * hl,
      cx - sx * hw, cy - size * 0.08, cz - sz * hw
    );
    norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    col.push(
      r * 0.82, g * 0.78, b * 0.72, 1,
      r, g, b, 1,
      r * 1.12, g * 1.04, b * 0.94, 1,
      r * 0.92, g * 0.88, b * 0.82, 1
    );
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const distToSeg2D = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
    const abx = bx - ax, abz = bz - az;
    const ab2 = abx * abx + abz * abz;
    if (ab2 < 1e-6) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / ab2));
    return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
  };

  const isInsideAnyTrenchClearance = (px: number, pz: number, margin: number): boolean => {
    for (const seg of trenches) {
      if (distToSeg2D(px, pz, seg.ax, seg.az, seg.bx, seg.bz) < seg.halfWidth + margin) {
        return true;
      }
    }
    for (const rm of ramps) {
      if (distToSeg2D(px, pz, rm.ax, rm.az, rm.bx, rm.bz) < rm.halfWidth + margin * 0.7) {
        return true;
      }
    }
    return false;
  };

  const isInsideWaterCrater = (px: number, pz: number, pad = 0.25): boolean => {
    for (const c of craters) {
      if (c.hasPuddle && Math.hypot(px - c.x, pz - c.z) < c.radius * 0.74 + pad) {
        return true;
      }
    }
    return false;
  };

  // (a) Low dry golden-straw grass carpet (merged single draw call)
  const carpetPos: number[] = [];
  const carpetNorm: number[] = [];
  const carpetCol: number[] = [];
  const carpetIdx: number[] = [];

  const appendCarpetTuft = (gx: number, gz: number, sc: number, blades: number) => {
    const gy = getGroundHeight(gx, gz);
    const baseYaw = rand() * Math.PI * 2;
    const tone = rand();
    // Mix pale straw-wheat, warm dry khaki, and dead autumn brown like the reference battlefield photo
    const r1 = tone < 0.48 ? 0.56 + rand() * 0.14 : tone < 0.80 ? 0.45 + rand() * 0.10 : 0.36 + rand() * 0.08;
    const g1 = tone < 0.48 ? 0.48 + rand() * 0.12 : tone < 0.80 ? 0.38 + rand() * 0.08 : 0.27 + rand() * 0.06;
    const b1 = tone < 0.48 ? 0.28 + rand() * 0.09 : tone < 0.80 ? 0.23 + rand() * 0.06 : 0.18 + rand() * 0.05;
    const r0 = r1 * 0.42;
    const g0 = g1 * 0.40;
    const b0 = b1 * 0.36;
    for (let b = 0; b < blades; b++) {
      const yaw = baseYaw + (b * Math.PI * 2) / blades + (rand() - 0.5) * 0.45;
      const offR = (0.04 + rand() * 0.10) * sc;
      const bh = (0.18 + rand() * 0.22) * sc;
      const lean = (0.07 + rand() * 0.12) * sc;
      pushTaperedBlade(
        carpetPos, carpetNorm, carpetCol, carpetIdx,
        gx + Math.cos(yaw) * offR, gy - 0.03, gz + Math.sin(yaw) * offR,
        yaw, bh, (0.042 + rand() * 0.022) * sc, lean, 0.35 + rand() * 0.45,
        r0, g0, b0, r1, g1, b1
      );
    }
  };

  // Dense tufts along trench parapets & lips
  for (const seg of trenches) {
    if (seg.isUnderground) continue;
    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    const nx = -dz / len;
    const nz = dx / len;
    const steps = Math.max(2, Math.floor(len / 1.45));
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.2 + rand() * 0.6) / steps;
      const side = rand() > 0.5 ? 1 : -1;
      const gx = seg.ax + dx * t + nx * side * (seg.halfWidth + 0.52 + rand() * 0.85);
      const gz = seg.az + dz * t + nz * side * (seg.halfWidth + 0.52 + rand() * 0.85);
      if (isInsideOtherTrench(gx, gz, seg) || isInsideWaterCrater(gx, gz, 0.15)) continue;
      appendCarpetTuft(gx, gz, 0.85 + rand() * 0.55, IS_MOBILE ? 5 : 6);
    }
  }

  // Broad dry grass carpet across No Man's Land, flanks & crater rims
  const carpetTargetCount = IS_MOBILE ? 290 : 680;
  let carpetAdded = 0;
  let carpetTries = 0;
  while (carpetAdded < carpetTargetCount && carpetTries < carpetTargetCount * 5) {
    carpetTries++;
    const gx = (rand() - 0.5) * 90;
    const gz = -30 + rand() * 78;
    if (Math.abs(gx) > 45 || gz > 49 || gz < -30) continue;
    if (isInsideAnyTrenchClearance(gx, gz, 0.35)) continue;
    if (isInsideWaterCrater(gx, gz, 0.1)) continue;
    // Slight clustering in natural patches
    const sc = 0.78 + rand() * 0.68;
    appendCarpetTuft(gx, gz, sc, IS_MOBILE ? 4 : 6);
    if (carpetAdded + 1 < carpetTargetCount && rand() < 0.42) {
      const ang = rand() * Math.PI * 2;
      const rad = 0.42 + rand() * 0.85;
      const gx2 = gx + Math.cos(ang) * rad;
      const gz2 = gz + Math.sin(ang) * rad;
      if (!isInsideAnyTrenchClearance(gx2, gz2, 0.35) && !isInsideWaterCrater(gx2, gz2, 0.1)) {
        appendCarpetTuft(gx2, gz2, 0.70 + rand() * 0.58, IS_MOBILE ? 4 : 5);
        carpetAdded++;
      }
    }
    carpetAdded++;
  }

  let grassMergedMesh: Mesh | null = null;
  if (carpetPos.length > 0) {
    const gvd = new VertexData();
    gvd.positions = carpetPos;
    gvd.normals = carpetNorm;
    gvd.colors = carpetCol;
    gvd.indices = carpetIdx;
    const grassMerged = new Mesh('dryGrassTuftsMerged', scene);
    gvd.applyToMesh(grassMerged);
    grassMerged.material = dryGrassMat;
    grassMerged.isPickable = false;
    grassMerged.receiveShadows = true;
    grassMerged.doNotSyncBoundingInfo = true;
    grassMerged.freezeWorldMatrix();
    grassMergedMesh = grassMerged;
    disposableNodes.push(grassMerged);
  }

  // (b) Master mesh: Interactive tall dry grass clump (vertex-colored straw/khaki)
  const buildTallDryGrassMaster = (): Mesh => {
    const pos: number[] = [];
    const norm: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const bladeCount = IS_MOBILE ? 8 : 11;
    for (let b = 0; b < bladeCount; b++) {
      const yaw = (b * Math.PI * 2) / bladeCount + (rand() - 0.5) * 0.4;
      const offR = 0.03 + rand() * 0.10;
      const bh = 0.44 + rand() * 0.34;
      const lean = 0.09 + rand() * 0.16;
      const tone = rand();
      const r1 = tone < 0.55 ? 0.62 + rand() * 0.10 : 0.48 + rand() * 0.09;
      const g1 = tone < 0.55 ? 0.53 + rand() * 0.09 : 0.38 + rand() * 0.07;
      const b1 = tone < 0.55 ? 0.30 + rand() * 0.08 : 0.22 + rand() * 0.05;
      pushTaperedBlade(
        pos, norm, col, idx,
        Math.cos(yaw) * offR, -0.04, Math.sin(yaw) * offR,
        yaw, bh, 0.044 + rand() * 0.018, lean, 0.45 + rand() * 0.45,
        r1 * 0.38, g1 * 0.36, b1 * 0.32, r1, g1, b1
      );
    }
    const vd = new VertexData();
    vd.positions = pos;
    vd.normals = norm;
    vd.colors = col;
    vd.indices = idx;
    const mesh = new Mesh('tallDryGrassMaster', scene);
    vd.applyToMesh(mesh);
    mesh.material = dryGrassMat;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.setEnabled(false);
    disposableNodes.push(mesh);
    return mesh;
  };

  // (c) Master mesh: Interactive dry bare/twiggy bush sub-stem fan (grey-brown woody branches + sparse dried russet leaves)
  const buildDryTwigFanMaster = (isSapling: boolean): Mesh => {
    const pos: number[] = [];
    const norm: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const stemCount = isSapling ? 2 : IS_MOBILE ? 3 : 4;

    for (let s = 0; s < stemCount; s++) {
      const ang = (s / stemCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const sx0 = Math.cos(ang) * (isSapling ? 0.02 : 0.04 + rand() * 0.05);
      const sz0 = Math.sin(ang) * (isSapling ? 0.02 : 0.04 + rand() * 0.05);
      const mainH = isSapling ? 2.15 + rand() * 0.85 : 1.15 + rand() * 0.65;
      const spread = isSapling ? 0.24 + rand() * 0.16 : 0.36 + rand() * 0.28;
      const r0 = 0.20 + rand() * 0.05, g0 = 0.17 + rand() * 0.04, b0 = 0.13 + rand() * 0.03;
      const r1 = 0.31 + rand() * 0.06, g1 = 0.26 + rand() * 0.05, b1 = 0.20 + rand() * 0.04;

      const x1 = sx0 + Math.cos(ang) * spread * 0.32 + (rand() - 0.5) * 0.10;
      const y1 = mainH * 0.42;
      const z1 = sz0 + Math.sin(ang) * spread * 0.32 + (rand() - 0.5) * 0.10;

      const x2 = x1 + Math.cos(ang + (rand() - 0.5) * 0.6) * spread * 0.48;
      const y2 = mainH * 0.78;
      const z2 = z1 + Math.sin(ang + (rand() - 0.5) * 0.6) * spread * 0.48;

      const x3 = x2 + Math.cos(ang + (rand() - 0.5) * 0.8) * spread * 0.38;
      const y3 = mainH;
      const z3 = z2 + Math.sin(ang + (rand() - 0.5) * 0.8) * spread * 0.38;

      const baseW = isSapling ? 0.052 : 0.036;
      pushBranchRibbon(pos, norm, col, idx, sx0, -0.05, sz0, x1, y1, z1, baseW, baseW * 0.74, r0, g0, b0, r0 * 1.15, g0 * 1.15, b0 * 1.15);
      pushBranchRibbon(pos, norm, col, idx, x1, y1, z1, x2, y2, z2, baseW * 0.74, baseW * 0.46, r0 * 1.15, g0 * 1.15, b0 * 1.15, r1, g1, b1);
      pushBranchRibbon(pos, norm, col, idx, x2, y2, z2, x3, y3, z3, baseW * 0.46, baseW * 0.22, r1, g1, b1, r1 * 1.18, g1 * 1.14, b1 * 1.10);

      // Secondary forked twigs + occasional tiny dried russet autumn leaf clusters
      const forkCount = isSapling ? 4 : IS_MOBILE ? 3 : 4;
      for (let f = 0; f < forkCount; f++) {
        const useUpper = f >= 1;
        const fx0 = useUpper ? (x1 + (x2 - x1) * (0.3 + rand() * 0.7)) : x1;
        const fy0 = useUpper ? (y1 + (y2 - y1) * (0.3 + rand() * 0.7)) : y1;
        const fz0 = useUpper ? (z1 + (z2 - z1) * (0.3 + rand() * 0.7)) : z1;
        const fAng = ang + (f % 2 === 0 ? 1 : -1) * (0.45 + rand() * 0.75);
        const fLen = (isSapling ? 0.48 : 0.36) + rand() * 0.34;
        const fx1 = fx0 + Math.cos(fAng) * fLen * 0.72;
        const fy1 = fy0 + fLen * (0.55 + rand() * 0.38);
        const fz1 = fz0 + Math.sin(fAng) * fLen * 0.72;
        pushBranchRibbon(pos, norm, col, idx, fx0, fy0, fz0, fx1, fy1, fz1, baseW * 0.38, baseW * 0.14, r0 * 1.2, g0 * 1.18, b0 * 1.15, r1 * 1.22, g1 * 1.18, b1 * 1.12);

        // One more fine sub-twig
        const tAng = fAng + (rand() - 0.5) * 1.2;
        const tLen = 0.22 + rand() * 0.24;
        const tx1 = fx1 + Math.cos(tAng) * tLen * 0.78;
        const ty1 = fy1 + tLen * (0.45 + rand() * 0.45);
        const tz1 = fz1 + Math.sin(tAng) * tLen * 0.78;
        pushBranchRibbon(pos, norm, col, idx, fx1, fy1, fz1, tx1, ty1, tz1, baseW * 0.16, 0.008, r1 * 1.1, g1 * 1.08, b1 * 1.04, r1 * 1.28, g1 * 1.22, b1 * 1.16);

        // Sparse clinging dead russet-brown autumn leaves (matching upper-right twigs in the photo)
        if (rand() < 0.48) {
          const leafN = 1 + (rand() < 0.45 ? 1 : 0);
          for (let l = 0; l < leafN; l++) {
            const lr = 0.34 + rand() * 0.12;
            const lg = 0.21 + rand() * 0.08;
            const lb = 0.11 + rand() * 0.05;
            pushDriedLeafCard(
              pos, norm, col, idx,
              fx1 + (rand() - 0.5) * 0.12, fy1 + (rand() - 0.5) * 0.08, fz1 + (rand() - 0.5) * 0.12,
              rand() * Math.PI * 2, (rand() - 0.5) * 0.9, 0.07 + rand() * 0.045,
              lr, lg, lb
            );
          }
        }
      }
    }

    const vd = new VertexData();
    vd.positions = pos;
    vd.normals = norm;
    vd.colors = col;
    vd.indices = idx;
    const mesh = new Mesh(isSapling ? 'drySaplingMaster' : 'dryTwigBushMaster', scene);
    vd.applyToMesh(mesh);
    mesh.material = dryTwigMat;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.setEnabled(false);
    disposableNodes.push(mesh);
    return mesh;
  };

  const tallDryGrassMaster = buildTallDryGrassMaster();
  const dryTwigBushMaster = buildDryTwigFanMaster(false);
  const drySaplingMaster = buildDryTwigFanMaster(true);

  interface InteractiveVegItem {
    inst: InstancedMesh;
    x: number;
    y: number;
    z: number;
    baseFwdX: number;
    baseFwdZ: number;
    restTiltX: number;
    restTiltZ: number;
    radius: number;
    height: number;
    maxBend: number;
    stiffness: number;
    damping: number;
    bendX: number;
    bendZ: number;
    velX: number;
    velZ: number;
    seed: number;
    active: boolean;
    frozen: boolean;
  }

  const vegItems: InteractiveVegItem[] = [];
  const activeVegIds = new Set<number>();
  const vegGrid = new Map<number, number[]>();
  const VEG_CELL = 4.0;
  const vegCellKey = (cx: number, cz: number): number => ((cx + 64) << 8) | (cz + 64);

  const registerInteractiveVeg = (
    master: Mesh,
    name: string,
    x: number,
    z: number,
    yaw: number,
    scaleXZ: number,
    scaleY: number,
    radius: number,
    height: number,
    maxBend: number,
    stiffness: number,
    damping: number
  ) => {
    const y = getGroundHeight(x, z);
    const inst = master.createInstance(name);
    inst.position.set(x, y, z);
    inst.scaling.set(scaleXZ, scaleY, scaleXZ);
    const baseFwdX = Math.sin(yaw);
    const baseFwdZ = Math.cos(yaw);
    const restTiltX = (rand() - 0.5) * 0.08;
    const restTiltZ = (rand() - 0.5) * 0.08;
    const rq = new Quaternion();
    Quaternion.RotationYawPitchRollToRef(yaw, restTiltZ, -restTiltX, rq);
    inst.rotationQuaternion = rq;
    inst.isPickable = false;
    inst.doNotSyncBoundingInfo = true;
    inst.freezeWorldMatrix();
    disposableNodes.push(inst);

    const id = vegItems.length;
    vegItems.push({
      inst,
      x,
      y,
      z,
      baseFwdX,
      baseFwdZ,
      restTiltX,
      restTiltZ,
      radius,
      height,
      maxBend,
      stiffness,
      damping,
      bendX: restTiltX,
      bendZ: restTiltZ,
      velX: 0,
      velZ: 0,
      seed: rand() * Math.PI * 2,
      active: false,
      frozen: true,
    });

    const cx = Math.floor(x / VEG_CELL);
    const cz = Math.floor(z / VEG_CELL);
    const k = vegCellKey(cx, cz);
    let bucket = vegGrid.get(k);
    if (!bucket) {
      bucket = [];
      vegGrid.set(k, bucket);
    }
    bucket.push(id);
  };

  // Curated + scattered dry twiggy bush clusters (each composed of 3–4 individually rooted sub-stems
  // so characters walking through the middle genuinely part branches to the sides).
  const bushAnchors: Array<{ x: number; z: number; scale: number; isSapling?: boolean }> = [
    // Foreground flanks & No Man's Land approaches (visible immediately on match start)
    { x: -6.5, z: 5.5, scale: 1.05 },
    { x: 5.8, z: 6.2, scale: 1.1 },
    { x: -12.5, z: 9.0, scale: 1.15 },
    { x: 13.8, z: 9.2, scale: 1.2 },
    { x: -7.2, z: 16.5, scale: 1.1 },
    { x: 4.5, z: 17.5, scale: 1.15 },
    { x: -14.8, z: 22.8, scale: 1.25 },
    { x: 12.6, z: 22.2, scale: 1.18 },
    { x: -8.8, z: 27.5, scale: 1.12 },
    { x: 7.4, z: 27.0, scale: 1.22 },
    { x: 14.5, z: 32.5, scale: 1.3 },
    { x: -16.8, z: 33.8, scale: 1.25 },
    { x: -3.2, z: 33.0, scale: 0.96 },
    { x: 2.8, z: 21.5, scale: 0.92 },
    { x: -11.5, z: -4.5, scale: 1.08 },
    { x: 12.5, z: -5.2, scale: 1.1 },
    { x: -15.5, z: -13.5, scale: 1.18 },
    { x: 14.8, z: -13.2, scale: 1.15 },
    // Taller spindly bare winter saplings framing the battlefield
    { x: -29.5, z: 9.5, scale: 1.05, isSapling: true },
    { x: 28.5, z: 10.5, scale: 1.12, isSapling: true },
    { x: -30.5, z: 28.0, scale: 1.18, isSapling: true },
    { x: 27.5, z: 31.0, scale: 1.15, isSapling: true },
    { x: -19.0, z: 45.5, scale: 1.1, isSapling: true },
    { x: 12.0, z: 46.0, scale: 1.15, isSapling: true },
  ];

  // Add randomized dry bush clusters across the map flanks, rear, and battlefield
  const extraBushes = IS_MOBILE ? 10 : 28;
  let bTries = 0;
  while (bushAnchors.length < (IS_MOBILE ? 28 : 52) && bTries < extraBushes * 10) {
    bTries++;
    const bx = (rand() - 0.5) * 86;
    const bz = -28 + rand() * 76;
    if (Math.abs(bx) > 43 || bz > 47 || bz < -27) continue;
    if (isInsideAnyTrenchClearance(bx, bz, 1.35)) continue;
    if (isInsideWaterCrater(bx, bz, 0.7)) continue;
    let tooClose = false;
    for (let i = 0; i < bushAnchors.length; i++) {
      if (Math.hypot(bx - bushAnchors[i].x, bz - bushAnchors[i].z) < 4.2) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    bushAnchors.push({
      x: bx,
      z: bz,
      scale: 0.88 + rand() * 0.44,
      isSapling: rand() < 0.24,
    });
  }

  let vegSerial = 0;
  for (const ba of bushAnchors) {
    if (isInsideAnyTrenchClearance(ba.x, ba.z, 0.95) || isInsideWaterCrater(ba.x, ba.z, 0.4)) continue;
    const subCount = ba.isSapling ? (IS_MOBILE ? 2 : 3) : IS_MOBILE ? 3 : 4;
    for (let s = 0; s < subCount; s++) {
      const ang = (s / subCount) * Math.PI * 2 + rand() * 0.7;
      const offR = ba.isSapling ? 0.14 + rand() * 0.16 : 0.18 + rand() * 0.16;
      const sx = ba.x + Math.cos(ang) * offR;
      const sz = ba.z + Math.sin(ang) * offR;
      const scXZ = ba.scale * (0.86 + rand() * 0.28);
      const scY = ba.scale * (0.88 + rand() * 0.30);
      registerInteractiveVeg(
        ba.isSapling ? drySaplingMaster : dryTwigBushMaster,
        `dryBush_${vegSerial++}`,
        sx,
        sz,
        ang + (rand() - 0.5) * 0.9,
        scXZ,
        scY,
        ba.isSapling ? 0.44 * scXZ : 0.48 * scXZ,
        ba.isSapling ? 2.6 * scY : 1.55 * scY,
        ba.isSapling ? 0.54 : 0.76,
        ba.isSapling ? 22.0 : 28.0,
        ba.isSapling ? 5.8 : 6.4
      );
    }
    // Carpet of dry straw grass right around the base of each bush
    const baseGrass = IS_MOBILE ? 2 : 4;
    for (let g = 0; g < baseGrass; g++) {
      const ga = rand() * Math.PI * 2;
      const gr = 0.28 + rand() * 0.52;
      const gx = ba.x + Math.cos(ga) * gr;
      const gz = ba.z + Math.sin(ga) * gr;
      if (isInsideAnyTrenchClearance(gx, gz, 0.4)) continue;
      registerInteractiveVeg(
        tallDryGrassMaster,
        `tallGrass_${vegSerial++}`,
        gx,
        gz,
        rand() * Math.PI * 2,
        0.92 + rand() * 0.42,
        0.95 + rand() * 0.52,
        0.38,
        0.66,
        0.86,
        34.0,
        7.0
      );
    }
  }

  // Additional scattered interactive tall dry grass patches across open ground & trench lips
  const tallGrassCount = IS_MOBILE ? 70 : 165;
  let tgTries = 0;
  let tgAdded = 0;
  while (tgAdded < tallGrassCount && tgTries < tallGrassCount * 5) {
    tgTries++;
    const gx = (rand() - 0.5) * 80;
    const gz = -24 + rand() * 68;
    if (isInsideAnyTrenchClearance(gx, gz, 0.55) || isInsideWaterCrater(gx, gz, 0.25)) continue;
    const scXZ = 0.85 + rand() * 0.48;
    const scY = 0.86 + rand() * 0.54;
    registerInteractiveVeg(
      tallDryGrassMaster,
      `tallGrass_${vegSerial++}`,
      gx,
      gz,
      rand() * Math.PI * 2,
      scXZ,
      scY,
      0.38 * scXZ,
      0.64 * scY,
      0.88,
      36.0,
      7.2
    );
    tgAdded++;
  }

  let vegPushers: ReadonlyArray<VegetationPusher> = [];
  const vegTargetX = new Float32Array(vegItems.length);
  const vegTargetZ = new Float32Array(vegItems.length);
  const vegTouchedFrame = new Uint32Array(vegItems.length);
  let vegFrameStamp = 0;
  const _vegUp = new Vector3();
  const _vegFwd = new Vector3();
  const _vegRight = new Vector3();
  const _vegMat = new Matrix();
  const _vegQuat = new Quaternion();

  // 12. Barbed-Wire Entanglements in No Man's Land (Trench paths & crates cleared for clean movement)
  const wireMaster = buildBarbedWireUnit(woodMat, rustySteelMat, scene);
  wireMaster.material = rustySteelMat;

  const wirePlacements: Array<{ x: number; z: number; yaw: number }> = [
    { x: -10.5, z: 7.4, yaw: 0.05 },
    { x: -7.5, z: 7.5, yaw: -0.05 },
    { x: -4.5, z: 7.6, yaw: 0.08 },
    { x: 6.2, z: 7.0, yaw: -0.06 },
    { x: 9.2, z: 7.1, yaw: 0.04 },
    { x: 12.2, z: 7.0, yaw: -0.08 },
    { x: -12.0, z: 34.4, yaw: 0.06 },
    { x: -9.0, z: 34.5, yaw: -0.04 },
    { x: -6.0, z: 34.6, yaw: 0.05 },
  ];

  wirePlacements.forEach((wp, idx) => {
    const wy = minGroundInRadius(wp.x, wp.z, 0.7);
    const wInst = wireMaster.createInstance(`barbedWire_${idx}`);
    wInst.position.set(wp.x, wy, wp.z);
    wInst.rotation.y = wp.yaw;
    wInst.doNotSyncBoundingInfo = true;
    wInst.freezeWorldMatrix();
    shadowGen.addShadowCaster(wInst, false);

    pushCollider(
      {
        minX: wp.x - 0.78,
        maxX: wp.x + 0.78,
        minY: wy - 0.3,
        maxY: wy + 0.88,
        minZ: wp.z - 0.48,
        maxZ: wp.z + 0.48,
      },
      'metal',
      true
    );
  });

  // 13. Subtle Drifting Ash & Dust Motes
  const dustTex = new DynamicTexture('ashSpeckTex', { width: 32, height: 32 }, scene, false);
  const dctx = dustTex.getContext() as unknown as CanvasRenderingContext2D;
  const grad = dctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(220, 215, 205, 0.72)');
  grad.addColorStop(1, 'rgba(220, 215, 205, 0.0)');
  dctx.fillStyle = grad;
  dctx.fillRect(0, 0, 32, 32);
  dustTex.hasAlpha = true;
  dustTex.update();

  const ashParticles = new ParticleSystem('battlefieldAsh', IS_MOBILE ? 45 : 85, scene);
  ashParticles.particleTexture = dustTex;
  ashParticles.emitter = new Vector3(0, 1.4, 14);
  ashParticles.minEmitBox = new Vector3(-26, -1.5, -24);
  ashParticles.maxEmitBox = new Vector3(26, 7.0, 28);
  ashParticles.minSize = 0.025;
  ashParticles.maxSize = 0.075;
  ashParticles.minLifeTime = 4.0;
  ashParticles.maxLifeTime = 8.0;
  ashParticles.emitRate = IS_MOBILE ? 8 : 15;
  ashParticles.gravity = new Vector3(0.45, -0.06, 0.22);
  ashParticles.minEmitPower = 0.2;
  ashParticles.maxEmitPower = 0.65;
  ashParticles.color1 = new Color4(0.84, 0.83, 0.80, 0.34);
  ashParticles.color2 = new Color4(0.62, 0.60, 0.56, 0.18);
  ashParticles.start();

  // 14. Moon Disc & Atmospheric Moonlight Halo for Night Ops
  const moonTex = new DynamicTexture('nightMoonTex', { width: 128, height: 128 }, scene, true);
  moonTex.hasAlpha = true;
  const mctx = moonTex.getContext() as unknown as CanvasRenderingContext2D;
  mctx.clearRect(0, 0, 128, 128);
  const mGrad = mctx.createRadialGradient(64, 64, 4, 64, 64, 60);
  mGrad.addColorStop(0, 'rgba(232, 242, 255, 1.0)');
  mGrad.addColorStop(0.76, 'rgba(205, 224, 252, 0.96)');
  mGrad.addColorStop(0.92, 'rgba(170, 200, 245, 0.45)');
  mGrad.addColorStop(1, 'rgba(140, 180, 240, 0.0)');
  mctx.fillStyle = mGrad;
  mctx.beginPath();
  mctx.arc(64, 64, 60, 0, Math.PI * 2);
  mctx.fill();
  // Subtle lunar maria craters
  mctx.fillStyle = 'rgba(128, 146, 178, 0.22)';
  [
    [52, 48, 14],
    [76, 56, 11],
    [58, 76, 16],
    [42, 66, 8],
  ].forEach(([cx, cy, cr]) => {
    mctx.beginPath();
    mctx.arc(cx, cy, cr, 0, Math.PI * 2);
    mctx.fill();
  });
  moonTex.update(false);

  const moonMat = new StandardMaterial('nightMoonMat', scene);
  moonMat.emissiveTexture = moonTex;
  moonMat.opacityTexture = moonTex;
  moonMat.emissiveColor = new Color3(0.84, 0.91, 1.0);
  moonMat.disableLighting = true;
  moonMat.fogEnabled = false;
  moonMat.backFaceCulling = false;

  const moonDir = new Vector3(-0.35, 0.82, 0.45).normalize();
  const moonDisc = MeshBuilder.CreateDisc('nightMoonDisc', { radius: 7.5, tessellation: 24 }, scene);
  moonDisc.position = moonDir.scale(155);
  moonDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
  moonDisc.material = moonMat;
  moonDisc.isPickable = false;
  moonDisc.isVisible = false;
  disposableNodes.push(moonDisc);

  const moonHaloTex = new DynamicTexture('nightMoonHaloTex', { width: 128, height: 128 }, scene, true);
  moonHaloTex.hasAlpha = true;
  const hctx = moonHaloTex.getContext() as unknown as CanvasRenderingContext2D;
  const hGrad = hctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  hGrad.addColorStop(0, 'rgba(155, 190, 245, 0.42)');
  hGrad.addColorStop(0.35, 'rgba(110, 150, 215, 0.16)');
  hGrad.addColorStop(0.75, 'rgba(70, 110, 180, 0.04)');
  hGrad.addColorStop(1, 'rgba(40, 70, 140, 0.0)');
  hctx.fillStyle = hGrad;
  hctx.fillRect(0, 0, 128, 128);
  moonHaloTex.update(false);

  const moonHaloMat = new StandardMaterial('nightMoonHaloMat', scene);
  moonHaloMat.emissiveTexture = moonHaloTex;
  moonHaloMat.opacityTexture = moonHaloTex;
  moonHaloMat.emissiveColor = new Color3(0.56, 0.72, 1.0);
  moonHaloMat.alphaMode = Engine.ALPHA_ADD;
  moonHaloMat.disableLighting = true;
  moonHaloMat.fogEnabled = false;
  moonHaloMat.disableDepthWrite = true;
  moonHaloMat.backFaceCulling = false;

  const moonHalo = MeshBuilder.CreateDisc('nightMoonHalo', { radius: 26, tessellation: 24 }, scene);
  moonHalo.position = moonDir.scale(156);
  moonHalo.billboardMode = Mesh.BILLBOARDMODE_ALL;
  moonHalo.material = moonHaloMat;
  moonHalo.isPickable = false;
  moonHalo.isVisible = false;
  disposableNodes.push(moonHalo);

  // Allow up to 10 lights (moon, hemi, bunker, player flashlight, muzzle flash, enemy flashlights)
  // before freezing static world materials
  const staticWorldMats = [
    terrainMat,
    skirtMat,
    woodMat,
    barkMat,
    sandbagMat,
    brickMat,
    corrugatedMat,
    rustySteelMat,
    crateMat,
    concreteMat,
    innerWoodMat,
    armorSteelMat,
    ammoWoodMat,
    puddleMat,
    dryGrassMat,
    dryTwigMat,
    tunnelDirtMat,
    tunnelWoodMat,
    tunnelIronMat,
  ];
  staticWorldMats.forEach((m) => {
    m.maxSimultaneousLights = 6;
  });

  let freezeGen = 0;
  let freezeObs: ReturnType<typeof scene.onAfterRenderObservable.add> | null = null;
  const scheduleFreezeWorldMaterials = () => {
    freezeGen += 1;
    const myGen = freezeGen;
    if (freezeObs) {
      scene.onAfterRenderObservable.remove(freezeObs);
      freezeObs = null;
    }
    scene.executeWhenReady(() => {
      if (worldDisposed || myGen !== freezeGen) return;
      let frames = 0;
      freezeObs = scene.onAfterRenderObservable.add(() => {
        if (worldDisposed || myGen !== freezeGen) {
          if (freezeObs) {
            scene.onAfterRenderObservable.remove(freezeObs);
            freezeObs = null;
          }
          return;
        }
        frames++;
        if (frames >= 3) {
          if (freezeObs) {
            scene.onAfterRenderObservable.remove(freezeObs);
            freezeObs = null;
          }
          staticWorldMats.forEach((m) => m.freeze());
          moonMat.freeze();
          moonHaloMat.freeze();
        }
      });
    });
  };

  // Freeze static prop & terrain materials once shaders are compiled and rendered cleanly
  scheduleFreezeWorldMaterials();

  scene.fogMode = Scene.FOGMODE_EXP2;

  const applyLightingPreset = (preset: LightingPreset) => {
    const isNight = preset === 'night';
    moonDisc.isVisible = isNight;
    moonHalo.isVisible = isNight;

    if (preset === 'overcast') {
      // Crisp bleak frontline overcast daylight (reduced distant mist so soldiers stay sharp)
      scene.clearColor = new Color4(0.62, 0.65, 0.69, 1.0);
      scene.fogColor = new Color3(0.58, 0.61, 0.64);
      scene.fogDensity = 0.0068;
      hemiLight.intensity = 0.56;
      hemiLight.diffuse = new Color3(0.85, 0.88, 0.93);
      hemiLight.groundColor = new Color3(0.18, 0.16, 0.14);
      sunLight.intensity = 2.05;
      sunLight.diffuse = new Color3(1.0, 0.95, 0.87);
      sunLight.direction = new Vector3(-0.55, -0.74, 0.38).normalize();
      scene.environmentIntensity = 0.42;
      baseBunkerIntensity = 5;
      bunkerLampMat.emissiveColor = new Color3(0.9, 0.5, 0.14);
      northPortalLight.intensity = 18;
      northPortalLight.diffuse = new Color3(0.86, 0.90, 0.96);
      southPortalLight.intensity = 18;
      southPortalLight.diffuse = new Color3(0.86, 0.90, 0.96);
    } else if (preset === 'dusk') {
      scene.clearColor = new Color4(0.28, 0.23, 0.22, 1.0);
      scene.fogColor = new Color3(0.28, 0.23, 0.22);
      scene.fogDensity = 0.0095;
      hemiLight.intensity = 0.36;
      hemiLight.diffuse = new Color3(0.68, 0.56, 0.62);
      hemiLight.groundColor = new Color3(0.10, 0.09, 0.08);
      sunLight.intensity = 1.55;
      sunLight.diffuse = new Color3(1.0, 0.54, 0.30);
      sunLight.direction = new Vector3(-0.78, -0.26, 0.56).normalize();
      scene.environmentIntensity = 0.28;
      baseBunkerIntensity = 11;
      bunkerLampMat.emissiveColor = new Color3(1.0, 0.58, 0.18);
      northPortalLight.intensity = 10.5;
      northPortalLight.diffuse = new Color3(0.92, 0.56, 0.38);
      southPortalLight.intensity = 10.5;
      southPortalLight.diffuse = new Color3(0.92, 0.56, 0.38);
    } else {
      // Pitch-dark Night Ops: cold moonlight + dark mist, requiring tactical flashlights
      scene.clearColor = new Color4(0.006, 0.009, 0.017, 1.0);
      scene.fogColor = new Color3(0.007, 0.011, 0.020);
      scene.fogDensity = 0.022;
      hemiLight.intensity = 0.022;
      hemiLight.diffuse = new Color3(0.14, 0.20, 0.36);
      hemiLight.groundColor = new Color3(0.008, 0.010, 0.016);
      sunLight.intensity = 0.22;
      sunLight.diffuse = new Color3(0.44, 0.58, 0.90);
      sunLight.direction = new Vector3(0.35, -0.82, -0.45).normalize();
      scene.environmentIntensity = 0.018;
      baseBunkerIntensity = 1.4;
      bunkerLampMat.emissiveColor = new Color3(0.35, 0.18, 0.05);
      northPortalLight.intensity = 0.65;
      northPortalLight.diffuse = new Color3(0.28, 0.40, 0.68);
      southPortalLight.intensity = 0.65;
      southPortalLight.diffuse = new Color3(0.28, 0.40, 0.68);
    }
    sunLight.position = sunLight.direction.scale(-68);
  };

  let currentLightingPreset: LightingPreset = 'overcast';
  let currentEnvBoost = 1.0;
  let zombieMoodActive = false;
  const savedBumpTextures = new Map<PBRMaterial, BaseTexture | null>();
  staticWorldMats.forEach((m) => {
    savedBumpTextures.set(m, m.bumpTexture);
  });

  let appliedShadowQuality: ShadowQuality | null = null;
  let appliedGraphicsQuality: GraphicsQuality | null = null;

  const applyLightingPresetTracked = (preset: LightingPreset) => {
    currentLightingPreset = preset;
    applyLightingPreset(preset);
    if (zombieMoodActive) {
      if (preset === 'overcast') {
        scene.clearColor = new Color4(0.15, 0.20, 0.18, 1.0);
        scene.fogColor = new Color3(0.16, 0.21, 0.19);
        scene.fogDensity = 0.015;
        hemiLight.intensity = 0.36;
        hemiLight.diffuse = new Color3(0.62, 0.72, 0.66);
        sunLight.intensity = 1.05;
        sunLight.diffuse = new Color3(0.76, 0.84, 0.76);
      } else if (preset === 'dusk') {
        scene.clearColor = new Color4(0.11, 0.13, 0.12, 1.0);
        scene.fogColor = new Color3(0.12, 0.14, 0.13);
        scene.fogDensity = 0.017;
        hemiLight.intensity = 0.28;
        sunLight.intensity = 0.95;
      } else {
        scene.clearColor = new Color4(0.007, 0.012, 0.012, 1.0);
        scene.fogColor = new Color3(0.008, 0.014, 0.013);
        scene.fogDensity = 0.026;
      }
    }
    if (appliedGraphicsQuality === 'performance') {
      scene.environmentIntensity = 0;
      bunkerLight.setEnabled(preset === 'night');
    } else if (preset === 'overcast') {
      scene.environmentIntensity = (zombieMoodActive ? 0.24 : 0.42) * currentEnvBoost;
    } else if (preset === 'dusk') {
      scene.environmentIntensity = (zombieMoodActive ? 0.18 : 0.28) * currentEnvBoost;
    }
  };

  applyLightingPresetTracked('overcast');

  const worldTextures: Texture[] = [
    mudAlbedo,
    groundBump,
    mudBump,
    woodMat.albedoTexture as Texture,
    woodTextures.bump,
    barkMat.albedoTexture as Texture,
    barkTextures.bump,
    sandbagTextures.albedo,
    sandbagTextures.bump,
    brickMat.albedoTexture as Texture,
    brickTextures.bump,
    corrugatedMat.albedoTexture as Texture,
    corrugatedTextures.bump,
    concreteMat.albedoTexture as Texture,
    concreteTextures.bump,
    innerWoodMat.albedoTexture as Texture,
    armorSteelMat.albedoTexture as Texture,
    ammoWoodMat.albedoTexture as Texture,
  ].filter(Boolean);

  const applyGraphicsQuality = (graphicsQuality: GraphicsQuality, shadowQuality: ShadowQuality) => {
    if (appliedGraphicsQuality !== graphicsQuality) {
      appliedGraphicsQuality = graphicsQuality;
      const isPerf = graphicsQuality === 'performance';
      const caps = scene.getEngine().getCaps();
      const maxAniso = Math.max(1, caps.maxAnisotropy || 4);
      const targetAniso =
        isPerf || graphicsQuality === 'low'
          ? 1
          : graphicsQuality === 'medium'
            ? Math.min(4, maxAniso)
            : graphicsQuality === 'high'
              ? Math.min(8, maxAniso)
              : Math.min(16, maxAniso);
      worldTextures.forEach((tex) => {
        tex.anisotropicFilteringLevel = targetAniso;
      });

      const bumpScale = isPerf
        ? 0
        : graphicsQuality === 'low'
          ? 0.72
          : graphicsQuality === 'medium'
            ? 0.95
            : graphicsQuality === 'high'
              ? 1.05
              : 1.28;
      staticWorldMats.forEach((m) => m.unfreeze());
      groundBump.level = 0.95 * bumpScale;
      mudBump.level = 0.45 * bumpScale;
      woodTextures.bump.level = 0.88 * bumpScale;
      barkTextures.bump.level = 0.95 * bumpScale;
      sandbagTextures.bump.level = 0.78 * bumpScale;
      brickTextures.bump.level = 0.92 * bumpScale;
      corrugatedTextures.bump.level = 1.05 * bumpScale;
      concreteTextures.bump.level = 0.72 * bumpScale;
      staticWorldMats.forEach((m) => {
        m.unfreeze();
        m.bumpTexture = isPerf ? null : (savedBumpTextures.get(m) ?? null);
        m.maxSimultaneousLights = isPerf ? 4 : 6;
        m.markAsDirty(Constants.MATERIAL_TextureDirtyFlag | Constants.MATERIAL_LightDirtyFlag);
      });
      if (isPerf) {
        puddleMat.roughness = 0.22;
        puddleMat.metallic = 0.35;
      } else {
        puddleMat.roughness = 0.03;
        puddleMat.metallic = 0.72;
      }

      if (grassMergedMesh) {
        grassMergedMesh.isVisible = !isPerf;
      }
      scene.environmentTexture = envCubeTex;
      if (isPerf) {
        ashParticles.stop();
        ashParticles.reset();
        scene.environmentIntensity = 0;
        bunkerLight.setEnabled(currentLightingPreset === 'night');
      } else {
        ashParticles.start();
        bunkerLight.setEnabled(true);
        currentEnvBoost =
          graphicsQuality === 'ultra' ? 1.12 : graphicsQuality === 'dlss5' ? 1.18 : 1.0;
        if (currentLightingPreset === 'overcast') {
          scene.environmentIntensity = 0.42 * currentEnvBoost;
        } else if (currentLightingPreset === 'dusk') {
          scene.environmentIntensity = 0.28 * currentEnvBoost;
        } else {
          scene.environmentIntensity = 0.018;
        }
      }
      scheduleFreezeWorldMaterials();
    }

    if (appliedShadowQuality !== shadowQuality) {
      appliedShadowQuality = shadowQuality;
      const maxTex = Math.max(512, scene.getEngine().getCaps().maxTextureSize || 2048);
      const sMap = shadowGen.getShadowMap();

      if (shadowQuality === 'off') {
        scene.shadowsEnabled = false;
        sunLight.shadowEnabled = false;
        if (sMap) sMap.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
        trenchStructureCasters.forEach((m) => setShadowCaster(m, false));
        outerTreeCasters.forEach((m) => setShadowCaster(m, false));
        terrainTileCasters.forEach((m) => setShadowCaster(m, false));
      } else if (shadowQuality === 'low') {
        scene.shadowsEnabled = true;
        sunLight.shadowEnabled = true;
        shadowGen.mapSize = 512;
        shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
        shadowGen.bias = 0.0012;
        shadowGen.normalBias = 0.024;
        if (sMap) sMap.refreshRate = IS_MOBILE ? 3 : 2;
        trenchStructureCasters.forEach((m) => setShadowCaster(m, false));
        outerTreeCasters.forEach((m) => setShadowCaster(m, false));
        terrainTileCasters.forEach((m) => setShadowCaster(m, false));
      } else if (shadowQuality === 'high') {
        scene.shadowsEnabled = true;
        sunLight.shadowEnabled = true;
        shadowGen.mapSize = Math.min(2048, maxTex);
        shadowGen.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        shadowGen.bias = 0.0007;
        shadowGen.normalBias = 0.016;
        if (sMap) sMap.refreshRate = 1;
        trenchStructureCasters.forEach((m) => setShadowCaster(m, true));
        outerTreeCasters.forEach((m) => setShadowCaster(m, true));
        terrainTileCasters.forEach((m) => setShadowCaster(m, false));
      } else {
        // Ultra ("Tudo"): 4K soft shadows casting from ALL trees, trench woodwork/iron, AND full trench/crater terrain
        scene.shadowsEnabled = true;
        sunLight.shadowEnabled = true;
        shadowGen.mapSize = Math.min(4096, maxTex);
        shadowGen.filteringQuality = ShadowGenerator.QUALITY_HIGH;
        shadowGen.bias = 0.00085;
        shadowGen.normalBias = 0.019;
        if (sMap) sMap.refreshRate = 1;
        trenchStructureCasters.forEach((m) => setShadowCaster(m, true));
        outerTreeCasters.forEach((m) => setShadowCaster(m, true));
        terrainTileCasters.forEach((m) => setShadowCaster(m, true));
      }
    }
  };

  // Populate spatial hash grids for static OBBs, standing trees, and static fallen logs
  const largeDebrisIdxs: number[] = [];
  for (let i = 0; i < debrisObbs.length; i++) {
    const ob = debrisObbs[i];
    const rx = Math.abs(ob.nx) * ob.halfW + Math.abs(ob.dirX) * ob.halfD + 0.05;
    const rz = Math.abs(ob.nz) * ob.halfW + Math.abs(ob.dirZ) * ob.halfD + 0.05;
    const c0x = toGridIdx(ob.cx - rx);
    const c1x = toGridIdx(ob.cx + rx);
    const c0z = toGridIdx(ob.cz - rz);
    const c1z = toGridIdx(ob.cz + rz);
    if ((c1x - c0x + 1) * (c1z - c0z + 1) > 24) {
      largeDebrisIdxs.push(i);
    } else {
      for (let cz = c0z; cz <= c1z; cz++) {
        const row = cz * SPATIAL_DIM;
        for (let cx = c0x; cx <= c1x; cx++) {
          debrisCells[row + cx].push(i);
        }
      }
    }
  }
  for (let i = 0; i < trees.length; i++) {
    const tr = trees[i];
    const r = tr.baseRadius * 1.45 + 0.35;
    const c0x = toGridIdx(tr.x - r);
    const c1x = toGridIdx(tr.x + r);
    const c0z = toGridIdx(tr.z - r);
    const c1z = toGridIdx(tr.z + r);
    for (let cz = c0z; cz <= c1z; cz++) {
      const row = cz * SPATIAL_DIM;
      for (let cx = c0x; cx <= c1x; cx++) {
        treeCells[row + cx].push(i);
      }
    }
  }
  const staticCapsuleCount = trunkCapsules.length;
  const rebuildCapsuleGrid = () => {
    for (let c = 0; c < SPATIAL_CELL_COUNT; c++) capsuleCells[c].length = 0;
    largeCapsuleIdxs.length = 0;
    for (let i = 0; i < trunkCapsules.length; i++) {
      registerCapsuleInGrid(i);
    }
  };
  rebuildCapsuleGrid();

  const _rayTmpHit: DebrisHit = { dist: 0, normal: Vector3.Up(), surface: 'mud' };

  const isOnDuckboard = (_x: number, _z: number): boolean => false;

  const raycast = (origin: Vector3, dir: Vector3, maxDist: number): number | null => {
    if (raycastSurface(origin, dir, maxDist, _rayTmpHit)) {
      return _rayTmpHit.dist;
    }
    return null;
  };

  const raycastSurface = (
    origin: Vector3,
    dir: Vector3,
    maxDist: number,
    outHit: DebrisHit
  ): boolean => {
    let bestT = maxDist;
    let bestExitT: number | undefined;
    let bestRadius: number | undefined;
    let hitFound = false;
    let hitNx = 0;
    let hitNy = 1;
    let hitNz = 0;
    let hitSurface: DebrisSurfaceKind = 'mud';
    let hitTreeId: number | undefined;

    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = dir.x;
    const dy = dir.y;
    const dz = dir.z;
    const minT = 0.0002;

    colliderStamp = ensureStampCapacity(colliderStamp, colliders.length);
    debrisStamp = ensureStampCapacity(debrisStamp, debrisObbs.length);
    treeStamp = ensureStampCapacity(treeStamp, trees.length);
    capsuleStamp = ensureStampCapacity(capsuleStamp, trunkCapsules.length);
    rayQueryGen++;
    if (rayQueryGen >= 2147483640) {
      colliderStamp.fill(0);
      debrisStamp.fill(0);
      treeStamp.fill(0);
      capsuleStamp.fill(0);
      rayQueryGen = 1;
    }
    const rGen = rayQueryGen;

    const testCollider = (i: number) => {
      const b = colliders[i];
      if (b.disabled) return;
      const meta = colliderMeta[i];
      if (meta?.skipDebris || meta?.isTreeTrunkCollider) return;

      let txMin: number;
      let txMax: number;
      if (Math.abs(dx) < 1e-8) {
        if (ox < b.minX || ox > b.maxX) return;
        txMin = -1e9;
        txMax = 1e9;
      } else {
        const inv = 1 / dx;
        const a = (b.minX - ox) * inv;
        const b2 = (b.maxX - ox) * inv;
        txMin = a < b2 ? a : b2;
        txMax = a > b2 ? a : b2;
      }

      let tyMin: number;
      let tyMax: number;
      if (Math.abs(dy) < 1e-8) {
        if (oy < b.minY || oy > b.maxY) return;
        tyMin = -1e9;
        tyMax = 1e9;
      } else {
        const inv = 1 / dy;
        const a = (b.minY - oy) * inv;
        const b2 = (b.maxY - oy) * inv;
        tyMin = a < b2 ? a : b2;
        tyMax = a > b2 ? a : b2;
      }

      let tzMin: number;
      let tzMax: number;
      if (Math.abs(dz) < 1e-8) {
        if (oz < b.minZ || oz > b.maxZ) return;
        tzMin = -1e9;
        tzMax = 1e9;
      } else {
        const inv = 1 / dz;
        const a = (b.minZ - oz) * inv;
        const b2 = (b.maxZ - oz) * inv;
        tzMin = a < b2 ? a : b2;
        tzMax = a > b2 ? a : b2;
      }

      let tmin = txMin;
      let hitAxis = 0;
      if (tyMin > tmin) {
        tmin = tyMin;
        hitAxis = 1;
      }
      if (tzMin > tmin) {
        tmin = tzMin;
        hitAxis = 2;
      }
      const tmax = Math.min(txMax, tyMax, tzMax);
      if (tmax >= Math.max(minT, tmin) && tmin >= minT && tmin < bestT) {
        bestT = tmin;
        bestExitT = tmax;
        bestRadius = undefined;
        hitFound = true;
        hitSurface = meta ? meta.surface : 'brick';
        hitTreeId = undefined;
        if (hitAxis === 0) {
          hitNx = dx >= 0 ? -1 : 1;
          hitNy = 0;
          hitNz = 0;
        } else if (hitAxis === 1) {
          hitNx = 0;
          hitNy = dy >= 0 ? -1 : 1;
          hitNz = 0;
        } else {
          hitNx = 0;
          hitNy = 0;
          hitNz = dz >= 0 ? -1 : 1;
        }
      }
    };

    const testTree = (i: number) => {
      const tr = trees[i];
      const basePosY = tr.y + 0.1;
      const rxW = ox - tr.x;
      const ryW = oy - basePosY;
      const rzW = oz - tr.z;

      const bDotW = rxW * dx + rzW * dz;
      const maxR = tr.baseRadius * 1.45 + 0.35;
      const xzSqW = dx * dx + dz * dz;
      if (xzSqW > 1e-8) {
        const tClosest = Math.max(0, -bDotW / xzSqW);
        if (tClosest > bestT + maxR) return;
        const cx = rxW + dx * tClosest;
        const cz = rzW + dz * tClosest;
        if (cx * cx + cz * cz > maxR * maxR * 4) return;
      }

      const invM = tr.invRotMatrix.m;
      const invSW = 1 / tr.scaleW;
      const invSH = 1 / tr.scaleH;
      const lox = (rxW * invM[0] + ryW * invM[4] + rzW * invM[8]) * invSW;
      const loy = (rxW * invM[1] + ryW * invM[5] + rzW * invM[9]) * invSH;
      const loz = (rxW * invM[2] + ryW * invM[6] + rzW * invM[10]) * invSW;

      const ldx = (dx * invM[0] + dy * invM[4] + dz * invM[8]) * invSW;
      const ldy = (dx * invM[1] + dy * invM[5] + dz * invM[9]) * invSH;
      const ldz = (dx * invM[2] + dy * invM[6] + dz * invM[10]) * invSW;

      const rBase = tr.archBaseRadius;
      const mSlope = (-0.87 * rBase) / tr.archHeight;
      const rAtZero = rBase + mSlope * 0.8;
      const minLocalY = -0.85;
      const maxLocalY =
        tr.fallState === 'standing'
          ? tr.archHeight - 0.8
          : Math.min(tr.archHeight - 0.8, (tr.cutY - basePosY) * invSH);
      if (maxLocalY <= minLocalY) return;

      const rLin = rAtZero + mSlope * loy;
      const kSlope = mSlope * ldy;
      const aCoef = ldx * ldx + ldz * ldz - kSlope * kSlope;
      const bCoef = lox * ldx + loz * ldz - rLin * kSlope;
      const cCoef = lox * lox + loz * loz - rLin * rLin;

      let tEntry = -1;
      let tExit = -1;
      const isValidConeT = (tVal: number) => {
        if (tVal < minT) return false;
        const ly = loy + ldy * tVal;
        return ly >= minLocalY && ly <= maxLocalY && rAtZero + mSlope * ly > 0.005;
      };
      if (Math.abs(aCoef) > 1e-8) {
        const disc = bCoef * bCoef - aCoef * cCoef;
        if (disc < 0) return;
        const sqrtDisc = Math.sqrt(disc);
        const t1 = (-bCoef - sqrtDisc) / aCoef;
        const t2 = (-bCoef + sqrtDisc) / aCoef;
        const tLo = Math.min(t1, t2);
        const tHi = Math.max(t1, t2);
        if (isValidConeT(tLo)) {
          tEntry = tLo;
          tExit = isValidConeT(tHi) ? tHi : tLo + 0.18;
        } else if (isValidConeT(tHi)) {
          tEntry = tHi;
          tExit = tHi + 0.18;
        } else {
          return;
        }
      } else if (Math.abs(bCoef) > 1e-8) {
        const tc = -cCoef / (2 * bCoef);
        if (!isValidConeT(tc)) return;
        tEntry = tc;
        tExit = tc + 0.16;
      } else {
        return;
      }

      if (tEntry < minT || tEntry >= bestT) return;
      const hitLocalY = loy + ldy * tEntry;

      const hxL = lox + ldx * tEntry;
      const hzL = loz + ldz * tEntry;
      const rHitLocal = Math.max(0.01, rAtZero + mSlope * hitLocalY);
      const lnx = (hxL / rHitLocal) * invSW;
      const lny = -mSlope * invSH;
      const lnz = (hzL / rHitLocal) * invSW;

      const rotM = tr.rotMatrix.m;
      let wnx = lnx * rotM[0] + lny * rotM[4] + lnz * rotM[8];
      let wny = lnx * rotM[1] + lny * rotM[5] + lnz * rotM[9];
      let wnz = lnx * rotM[2] + lny * rotM[6] + lnz * rotM[10];
      const wnLen = Math.hypot(wnx, wny, wnz) || 1;
      wnx /= wnLen;
      wny /= wnLen;
      wnz /= wnLen;

      bestT = tEntry;
      bestExitT = tExit > tEntry ? tExit : tEntry + rHitLocal * tr.scaleW * 2;
      bestRadius = rHitLocal * tr.scaleW;
      hitFound = true;
      hitSurface = 'tree';
      hitTreeId = tr.id;
      hitNx = wnx;
      hitNy = wny;
      hitNz = wnz;
    };

    const testCapsule = (i: number) => {
      const cap = trunkCapsules[i];
      const ux = cap.bx - cap.ax;
      const uy = cap.by - cap.ay;
      const uz = cap.bz - cap.az;
      const uLen = Math.hypot(ux, uy, uz);
      if (uLen < 1e-4) return;
      const invU = 1 / uLen;
      const hxU = ux * invU;
      const hyU = uy * invU;
      const hzU = uz * invU;

      const wx = ox - cap.ax;
      const wy = oy - cap.ay;
      const wz = oz - cap.az;
      const dDotU = dx * hxU + dy * hyU + dz * hzU;
      const wDotU = wx * hxU + wy * hyU + wz * hzU;

      const dpx = dx - dDotU * hxU;
      const dpy = dy - dDotU * hyU;
      const dpz = dz - dDotU * hzU;
      const wpx = wx - wDotU * hxU;
      const wpy = wy - wDotU * hyU;
      const wpz = wz - wDotU * hzU;

      const a = dpx * dpx + dpy * dpy + dpz * dpz;
      if (a < 1e-8) return;
      const bCoef = wpx * dpx + wpy * dpy + wpz * dpz;
      const cCoef = wpx * wpx + wpy * wpy + wpz * wpz - cap.radius * cap.radius;
      const disc = bCoef * bCoef - a * cCoef;
      if (disc < 0) return;
      const sqrtDisc = Math.sqrt(disc);
      const tHit = (-bCoef - sqrtDisc) / a;
      const tExit = (-bCoef + sqrtDisc) / a;
      if (tHit < minT || tHit >= bestT) return;
      const hitPx = ox + dx * tHit - cap.ax;
      const hitPy = oy + dy * tHit - cap.ay;
      const hitPz = oz + dz * tHit - cap.az;
      const axial = hitPx * hxU + hitPy * hyU + hitPz * hzU;
      if (axial < -0.05 || axial > uLen + 0.05) return;

      bestT = tHit;
      bestExitT = tExit;
      bestRadius = cap.radius;
      hitFound = true;
      hitSurface = 'tree';
      hitTreeId = cap.treeId;
      const nX = hitPx - axial * hxU;
      const nY = hitPy - axial * hyU;
      const nZ = hitPz - axial * hzU;
      const nL = Math.hypot(nX, nY, nZ) || 1;
      hitNx = nX / nL;
      hitNy = nY / nL;
      hitNz = nZ / nL;
    };

    const testDebrisObb = (i: number) => {
      const ob = debrisObbs[i];
      const rx = ox - ob.cx;
      const rz = oz - ob.cz;
      const boundR = ob.halfW + ob.halfD + bestT + 0.15;
      if (rx * rx + rz * rz > boundR * boundR) return;

      const lx = rx * ob.nx + rz * ob.nz;
      const ly = oy - ob.cy;
      const lz = rx * ob.dirX + rz * ob.dirZ;
      const ldx = dx * ob.nx + dz * ob.nz;
      const ldy = dy;
      const ldz = dx * ob.dirX + dz * ob.dirZ;

      let txMin: number;
      let txMax: number;
      if (Math.abs(ldx) < 1e-8) {
        if (lx < -ob.halfW || lx > ob.halfW) return;
        txMin = -1e9;
        txMax = 1e9;
      } else {
        const inv = 1 / ldx;
        const a = (-ob.halfW - lx) * inv;
        const b2 = (ob.halfW - lx) * inv;
        txMin = a < b2 ? a : b2;
        txMax = a > b2 ? a : b2;
      }

      let tyMin: number;
      let tyMax: number;
      if (Math.abs(ldy) < 1e-8) {
        if (ly < -ob.halfH || ly > ob.halfH) return;
        tyMin = -1e9;
        tyMax = 1e9;
      } else {
        const inv = 1 / ldy;
        const a = (-ob.halfH - ly) * inv;
        const b2 = (ob.halfH - ly) * inv;
        tyMin = a < b2 ? a : b2;
        tyMax = a > b2 ? a : b2;
      }

      let tzMin: number;
      let tzMax: number;
      if (Math.abs(ldz) < 1e-8) {
        if (lz < -ob.halfD || lz > ob.halfD) return;
        tzMin = -1e9;
        tzMax = 1e9;
      } else {
        const inv = 1 / ldz;
        const a = (-ob.halfD - lz) * inv;
        const b2 = (ob.halfD - lz) * inv;
        tzMin = a < b2 ? a : b2;
        tzMax = a > b2 ? a : b2;
      }

      let tmin = txMin;
      let hitAxis = 0;
      if (tyMin > tmin) {
        tmin = tyMin;
        hitAxis = 1;
      }
      if (tzMin > tmin) {
        tmin = tzMin;
        hitAxis = 2;
      }
      const tmax = Math.min(txMax, tyMax, tzMax);
      if (tmax >= Math.max(minT, tmin) && tmin >= minT && tmin < bestT) {
        bestT = tmin;
        bestExitT = tmax;
        bestRadius = undefined;
        hitFound = true;
        hitSurface = ob.surface;
        hitTreeId = undefined;
        if (hitAxis === 0) {
          const lnx = ldx >= 0 ? -1 : 1;
          hitNx = lnx * ob.nx;
          hitNy = 0;
          hitNz = lnx * ob.nz;
        } else if (hitAxis === 1) {
          hitNx = 0;
          hitNy = ldy >= 0 ? -1 : 1;
          hitNz = 0;
        } else {
          const lnz = ldz >= 0 ? -1 : 1;
          hitNx = lnz * ob.dirX;
          hitNy = 0;
          hitNz = lnz * ob.dirZ;
        }
      }
    };

    // Always test oversized perimeter colliders / capsules / OBBs (only ~4 items)
    for (let i = 0; i < largeColliderIdxs.length; i++) {
      testCollider(largeColliderIdxs[i]);
    }
    for (let i = 0; i < largeCapsuleIdxs.length; i++) {
      testCapsule(largeCapsuleIdxs[i]);
    }
    for (let i = 0; i < largeDebrisIdxs.length; i++) {
      testDebrisObb(largeDebrisIdxs[i]);
    }

    // 2D DDA grid traversal through [-64, 64]m across colliders, standing trees, fallen capsules & OBBs
    const invDxG = Math.abs(dx) > 1e-8 ? 1 / dx : 1e12;
    const invDzG = Math.abs(dz) > 1e-8 ? 1 / dz : 1e12;
    const gxA = (SPATIAL_MIN - ox) * invDxG;
    const gxB = (SPATIAL_MAX - ox) * invDxG;
    const gzA = (SPATIAL_MIN - oz) * invDzG;
    const gzB = (SPATIAL_MAX - oz) * invDzG;
    const tEnter2D = Math.max(Math.min(gxA, gxB), Math.min(gzA, gzB));
    const tExit2D = Math.min(Math.max(gxA, gxB), Math.max(gzA, gzB));

    if (tExit2D >= 0 && tEnter2D <= tExit2D && tEnter2D < bestT) {
      const tStart2D = Math.max(0, tEnter2D);
      const sx = ox + dx * tStart2D;
      const sz = oz + dz * tStart2D;
      let ix = toGridIdx(sx);
      let iz = toGridIdx(sz);
      const stepX = dx > 1e-8 ? 1 : dx < -1e-8 ? -1 : 0;
      const stepZ = dz > 1e-8 ? 1 : dz < -1e-8 ? -1 : 0;
      const tDeltaX = stepX !== 0 ? Math.abs(SPATIAL_CELL / dx) : 1e12;
      const tDeltaZ = stepZ !== 0 ? Math.abs(SPATIAL_CELL / dz) : 1e12;
      let tMaxX =
        stepX > 0
          ? tStart2D + (SPATIAL_MIN + (ix + 1) * SPATIAL_CELL - sx) / dx
          : stepX < 0
            ? tStart2D + (SPATIAL_MIN + ix * SPATIAL_CELL - sx) / dx
            : 1e12;
      let tMaxZ =
        stepZ > 0
          ? tStart2D + (SPATIAL_MIN + (iz + 1) * SPATIAL_CELL - sz) / dz
          : stepZ < 0
            ? tStart2D + (SPATIAL_MIN + iz * SPATIAL_CELL - sz) / dz
            : 1e12;

      let curT = tStart2D;
      for (let guard = 0; guard < 80; guard++) {
        if (curT > bestT || curT > tExit2D) break;
        const cell = iz * SPATIAL_DIM + ix;

        const cList = colliderCells[cell];
        for (let k = 0; k < cList.length; k++) {
          const idx = cList[k];
          if (colliderStamp[idx] !== rGen) {
            colliderStamp[idx] = rGen;
            testCollider(idx);
          }
        }
        const tList = treeCells[cell];
        for (let k = 0; k < tList.length; k++) {
          const idx = tList[k];
          if (treeStamp[idx] !== rGen) {
            treeStamp[idx] = rGen;
            testTree(idx);
          }
        }
        const capList = capsuleCells[cell];
        for (let k = 0; k < capList.length; k++) {
          const idx = capList[k];
          if (capsuleStamp[idx] !== rGen) {
            capsuleStamp[idx] = rGen;
            testCapsule(idx);
          }
        }
        const obList = debrisCells[cell];
        for (let k = 0; k < obList.length; k++) {
          const idx = obList[k];
          if (debrisStamp[idx] !== rGen) {
            debrisStamp[idx] = rGen;
            testDebrisObb(idx);
          }
        }

        if (tMaxX < tMaxZ) {
          curT = tMaxX;
          tMaxX += tDeltaX;
          ix += stepX;
          if (ix < 0 || ix >= SPATIAL_DIM) break;
        } else {
          curT = tMaxZ;
          tMaxZ += tDeltaZ;
          iz += stepZ;
          if (iz < 0 || iz >= SPATIAL_DIM) break;
        }
      }
    }

    // 2b. Standing rainwater puddle discs (specular reflective water surfaces)
    if (dy < -1e-4) {
      for (let i = 0; i < puddleDiscs.length; i++) {
        const pd = puddleDiscs[i];
        const tPd = (pd.y - oy) / dy;
        if (tPd >= minT && tPd < bestT) {
          const hx = ox + dx * tPd - pd.x;
          const hz = oz + dz * tPd - pd.z;
          if (hx * hx + hz * hz <= pd.rSq) {
            bestT = tPd;
            bestExitT = undefined;
            bestRadius = undefined;
            hitFound = true;
            hitNx = 0;
            hitNy = 1;
            hitNz = 0;
            hitSurface = 'puddle';
            hitTreeId = undefined;
          }
        }
      }
    }

    // 3. Fine heightfield march bounded strictly inside [-TERRAIN_HALF, TERRAIN_HALF] + O(1) outer ground plane
    const invDx = Math.abs(dx) > 1e-8 ? 1 / dx : 1e9;
    const invDz = Math.abs(dz) > 1e-8 ? 1 / dz : 1e9;
    const txA = (-TERRAIN_HALF - ox) * invDx;
    const txB = (TERRAIN_HALF - ox) * invDx;
    const tzA = (-TERRAIN_HALF - oz) * invDz;
    const tzB = (TERRAIN_HALF - oz) * invDz;
    const tBoxEnter = Math.max(Math.min(txA, txB), Math.min(tzA, tzB));
    const tBoxExit = Math.min(Math.max(txA, txB), Math.max(tzA, tzB));

    let terrainHit = false;
    if (tBoxExit >= minT && tBoxEnter <= tBoxExit) {
      let t = Math.max(0.001, tBoxEnter);
      let prevT = t;
      const marchLimit = Math.min(bestT, tBoxExit);
      while (t < marchLimit) {
        const px = ox + dx * t;
        const py = oy + dy * t;
        const pz = oz + dz * t;
        if (py > 1.8 && dy >= 0) break;

        const gy = getGroundHeight(px, pz);
        const diff = py - gy;
        if (diff <= 0) {
          let lo = prevT;
          let hi = t;
          for (let iter = 0; iter < 6; iter++) {
            const mid = (lo + hi) * 0.5;
            const mx = ox + dx * mid;
            const mz = oz + dz * mid;
            if (oy + dy * mid <= getGroundHeight(mx, mz)) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          if (hi < bestT) {
            bestT = hi;
            bestExitT = undefined;
            // Check if grazing a thin mud trench berm lip (< 0.45m chord)
            for (let probeStep = 0.06; probeStep <= 0.46; probeStep += 0.05) {
              const pt = hi + probeStep;
              const emx = ox + dx * pt;
              const emy = oy + dy * pt;
              const emz = oz + dz * pt;
              if (emy > getGroundHeight(emx, emz) + 0.015) {
                bestExitT = pt;
                break;
              }
            }
            bestRadius = undefined;
            hitFound = true;
            terrainHit = true;
            hitSurface = 'mud';
            hitTreeId = undefined;
            const hx = ox + dx * hi;
            const hz = oz + dz * hi;
            const eps = 0.06;
            const hL = getGroundHeight(hx - eps, hz);
            const hR = getGroundHeight(hx + eps, hz);
            const hB = getGroundHeight(hx, hz - eps);
            const hF = getGroundHeight(hx, hz + eps);
            const gnx = hL - hR;
            const gny = eps * 2;
            const gnz = hB - hF;
            const invL = 1 / Math.hypot(gnx, gny, gnz);
            hitNx = gnx * invL;
            hitNy = gny * invL;
            hitNz = gnz * invL;
          }
          break;
        }
        prevT = t;
        t += Math.max(0.018, Math.min(0.22, diff * 0.42));
      }
    }

    if (!terrainHit && dy < -1e-5) {
      const tSkirt = (-0.05 - oy) / dy;
      if (tSkirt >= minT && tSkirt < bestT) {
        const sx = ox + dx * tSkirt;
        const sz = oz + dz * tSkirt;
        if (Math.abs(sx) > TERRAIN_HALF || Math.abs(sz) > TERRAIN_HALF) {
          bestT = tSkirt;
          bestExitT = undefined;
          bestRadius = undefined;
          hitFound = true;
          hitNx = 0;
          hitNy = 1;
          hitNz = 0;
          hitSurface = 'mud';
          hitTreeId = undefined;
        }
      }
    }

    if (!hitFound) return false;
    outHit.dist = bestT;
    outHit.normal.set(hitNx, hitNy, hitNz);
    outHit.surface = hitSurface;
    outHit.treeId = hitTreeId;
    outHit.exitDist = bestExitT;
    outHit.hitRadius = bestRadius;
    return true;
  };

  const getFloorSurface = (x: number, z: number, refY: number, outFloor: DebrisFloorSample): void => {
    let bestY = getGroundHeight(x, z);
    const eps = 0.10;
    const hL = getGroundHeight(x - eps, z);
    const hR = getGroundHeight(x + eps, z);
    const hB = getGroundHeight(x, z - eps);
    const hF = getGroundHeight(x, z + eps);
    const gnx = hL - hR;
    const gny = eps * 2;
    const gnz = hB - hF;
    const invL = 1 / Math.hypot(gnx, gny, gnz);
    let bestNx = gnx * invL;
    let bestNy = gny * invL;
    let bestNz = gnz * invL;
    let bestSurf: DebrisSurfaceKind = 'mud';

    const cell = toGridIdx(z) * SPATIAL_DIM + toGridIdx(x);
    const cList = colliderCells[cell];
    for (let k = 0; k < cList.length; k++) {
      const i = cList[k];
      const b = colliders[i];
      if (b.disabled) continue;
      const meta = colliderMeta[i];
      if (meta?.skipDebris) continue;
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        if (b.maxY <= refY + 0.16 && b.maxY > bestY) {
          bestY = b.maxY;
          bestNx = 0;
          bestNy = 1;
          bestNz = 0;
          bestSurf = meta ? meta.surface : 'brick';
        }
      }
    }

    const obList = debrisCells[cell];
    for (let k = 0; k < obList.length; k++) {
      const ob = debrisObbs[obList[k]];
      if (!ob.isDuckboard) continue;
      const rx = x - ob.cx;
      const rz = z - ob.cz;
      if (rx * rx + rz * rz > (ob.halfW + ob.halfD + 0.05) ** 2) continue;
      const lx = rx * ob.nx + rz * ob.nz;
      const lz = rx * ob.dirX + rz * ob.dirZ;
      if (Math.abs(lx) <= ob.halfW && Math.abs(lz) <= ob.halfD) {
        const pitch = ob.pitch ?? 0;
        const topY = ob.cy + ob.halfH - lz * Math.sin(pitch);
        if (topY <= refY + 0.16 && topY > bestY) {
          bestY = topY;
          const sinP = Math.sin(pitch);
          const cosP = Math.cos(pitch);
          bestNx = ob.dirX * sinP;
          bestNy = cosP;
          bestNz = ob.dirZ * sinP;
          bestSurf = ob.surface;
        }
      }
    }

    outFloor.y = bestY;
    outFloor.normal.set(bestNx, bestNy, bestNz);
    outFloor.surface = bestSurf;
  };

  const ensureTreeWoundsGroup = (tr: DestructibleTreeState): TransformNode => {
    if (!tr.woundsGroup) {
      const wg = new TransformNode(`treeWounds_${tr.id}`, scene);
      wg.position.set(tr.x, tr.y + 0.1, tr.z);
      wg.rotationQuaternion = Quaternion.RotationYawPitchRoll(tr.rotY, tr.rotX, tr.rotZ);
      tr.woundsGroup = wg;
    }
    return tr.woundsGroup;
  };

  const applyTreeBulletDamage = (
    treeId: number,
    impactPoint: Vector3,
    shotDir: Vector3,
    damage: number
  ): { felledNow: boolean; cutY: number } => {
    const tr = trees[treeId];
    if (!tr) return { felledNow: false, cutY: impactPoint.y };

    if (tr.fallState !== 'standing') {
      return { felledNow: false, cutY: tr.cutY };
    }

    tr.shudderAmp = Math.min(0.032, tr.shudderAmp + 0.012);
    tr.shudderPhase = 0;
    activeAnimatingTreeIds.add(tr.id);

    if (!tr.cutYLocked) {
      const clampedHitY = Math.max(tr.y + 0.42, Math.min(tr.y + 2.15, impactPoint.y));
      tr.cutY = clampedHitY;
    }

    tr.hp -= damage;
    if (tr.hp > 0) {
      return { felledNow: false, cutY: tr.cutY };
    }

    // Fell the tree with physical torque!
    tr.hp = 0;
    tr.cutYLocked = true;
    tr.fallState = 'falling';
    colliders[tr.colliderIdx].disabled = true;

    const hLen = Math.hypot(shotDir.x, shotDir.z);
    if (hLen > 0.05) {
      tr.fallDirX = shotDir.x / hLen + (Math.random() - 0.5) * 0.24;
      tr.fallDirZ = shotDir.z / hLen + (Math.random() - 0.5) * 0.24;
    } else {
      const a = Math.random() * Math.PI * 2;
      tr.fallDirX = Math.cos(a);
      tr.fallDirZ = Math.sin(a);
    }
    const fNorm = Math.hypot(tr.fallDirX, tr.fallDirZ) || 1;
    tr.fallDirX /= fNorm;
    tr.fallDirZ /= fNorm;

    // Sample terrain height along the fall path so the tree slams accurately onto ground / trench banks
    const h3 = getGroundHeight(tr.x + tr.fallDirX * 3.5 * tr.scaleH, tr.z + tr.fallDirZ * 3.5 * tr.scaleH);
    const h7 = getGroundHeight(tr.x + tr.fallDirX * 7.2 * tr.scaleH, tr.z + tr.fallDirZ * 7.2 * tr.scaleH);
    const tipDist = 7.2 * tr.scaleH;
    const dropDelta = tr.cutY - Math.max(h7, h3 * 0.65 + tr.y * 0.35) - tr.baseRadius * 0.62;
    tr.targetFallAngle = Math.PI * 0.5 + Math.atan2(dropDelta, tipDist) * 0.72;
    tr.targetFallAngle = Math.max(Math.PI * 0.40, Math.min(Math.PI * 0.62, tr.targetFallAngle));
    tr.fallAngle = 0.04;
    tr.fallAngVel = 0.28;
    tr.bouncedOnce = false;

    // Hide intact frozen tree mesh
    tr.standingMesh.isVisible = false;
    if (tr.castsShadow) setShadowCaster(tr.standingMesh, false);

    // Spawn splintered stump & falling upper trunk
    const isArchA = tr.id % 2 === 0;
    const cutArch = isArchA ? cutArchA : cutArchB;

    const stBark = cutArch.stumpBark.createInstance(`stumpBark_${tr.id}`);
    stBark.position.set(tr.x, tr.cutY, tr.z);
    stBark.scaling.set(tr.scaleW, 1.0, tr.scaleW);
    stBark.rotation.set(0, tr.rotY, 0);
    stBark.isPickable = false;
    tr.stumpBarkMesh = stBark;

    const stCore = cutArch.stumpCore.createInstance(`stumpCore_${tr.id}`);
    stCore.position.set(tr.x, tr.cutY, tr.z);
    stCore.scaling.set(tr.scaleW, 1.0, tr.scaleW);
    stCore.rotation.set(0, tr.rotY, 0);
    stCore.isPickable = false;
    tr.stumpCoreMesh = stCore;

    tr.stumpColliderIdx = pushCollider(
      {
        minX: tr.x - tr.baseRadius * 1.15,
        maxX: tr.x + tr.baseRadius * 1.15,
        minY: tr.y - 0.3,
        maxY: tr.cutY,
        minZ: tr.z - tr.baseRadius * 1.15,
        maxZ: tr.z + tr.baseRadius * 1.15,
      },
      'tree',
      true
    );
    physicsTreeVersion++;

    const pivot = new TransformNode(`treeFallPivot_${tr.id}`, scene);
    pivot.position.set(tr.x, tr.cutY, tr.z);
    pivot.rotationQuaternion = Quaternion.Identity();
    tr.pivotNode = pivot;

    const upBark = cutArch.upperBark.createInstance(`upBark_${tr.id}`);
    upBark.parent = pivot;
    upBark.position.set(0, 0, 0);
    upBark.scaling.set(tr.scaleW, tr.scaleH, tr.scaleW);
    upBark.rotation.set(0, tr.rotY, 0);
    upBark.isPickable = false;
    if (tr.castsShadow) setShadowCaster(upBark, true);
    tr.upperBarkMesh = upBark;

    const upCore = cutArch.upperCore.createInstance(`upCore_${tr.id}`);
    upCore.parent = pivot;
    upCore.position.set(0, 0, 0);
    upCore.scaling.set(tr.scaleW, 1.0, tr.scaleW);
    upCore.rotation.set(0, tr.rotY, 0);
    upCore.isPickable = false;
    tr.upperCoreMesh = upCore;

    // Transfer any bullet wounds above cutY onto the falling trunk!
    if (tr.upperWoundsGroup) {
      pivot.computeWorldMatrix(true);
      tr.upperWoundsGroup.computeWorldMatrix(true);
      tr.upperWoundsGroup.setParent(pivot);
    }

    pendingTreeEvents.push({
      kind: 'creak',
      x: tr.x,
      y: tr.cutY,
      z: tr.z,
      dirX: tr.fallDirX,
      dirZ: tr.fallDirZ,
      length: tr.trunkHeight,
    });

    return { felledNow: true, cutY: tr.cutY };
  };

  const getTreeAttachNode = (treeId: number, worldY?: number): TransformNode | null => {
    const tr = trees[treeId];
    if (!tr) return null;
    if (tr.fallState !== 'standing') {
      const target = worldY !== undefined && worldY < tr.cutY ? ensureTreeWoundsGroup(tr) : tr.pivotNode;
      target?.computeWorldMatrix(true);
      return target;
    }
    if (worldY !== undefined && worldY >= tr.cutY - 0.12) {
      if (!tr.upperWoundsGroup) {
        const uw = new TransformNode(`treeUpWounds_${tr.id}`, scene);
        uw.position.set(tr.x, tr.y + 0.1, tr.z);
        uw.rotationQuaternion = Quaternion.RotationYawPitchRoll(tr.rotY, tr.rotX, tr.rotZ);
        tr.upperWoundsGroup = uw;
      }
      tr.upperWoundsGroup.computeWorldMatrix(true);
      return tr.upperWoundsGroup;
    }
    const wg = ensureTreeWoundsGroup(tr);
    wg.computeWorldMatrix(true);
    return wg;
  };

  const getTunnelDarkness = (x: number, z: number, y?: number): number => {
    if (y !== undefined && y > -0.75) return 0;
    // Deep pitch-black doglegs & central chamber
    if (x >= 2.3 && x <= 4.9 && z >= -13.7 && z <= -4.5) return 1;
    if (x >= 4.2 && x <= 7.8 && ((z >= -7.1 && z <= -4.5) || (z >= -13.7 && z <= -11.1))) return 1;
    if (x >= 5.2 && x <= 7.8) {
      // Deep center of tunnel stays dark; entrance corridors ease smoothly from sunlit doorway -> dark dogleg
      if (z <= -5.15 && z >= -13.05) return 1;
      if (z > -5.15 && z < -1.85) return smoothstep(-1.85, -5.15, z);
      if (z < -13.05 && z > -16.35) return smoothstep(-16.35, -13.05, z);
    }
    return 0;
  };

  const _fallAxisVec = new Vector3();

  return {
    colliders,
    queryCollidersInAABB,
    getGroundHeight,
    raycast,
    raycastSurface,
    getFloorSurface,
    isOnDuckboard,
    getTunnelDarkness,
    setOutdoorLightsExcluded,
    addShadowCaster(mesh: AbstractMesh) {
      shadowGen.addShadowCaster(mesh, false);
    },
    removeShadowCaster(mesh: AbstractMesh) {
      shadowGen.removeShadowCaster(mesh, false);
    },
    applyTreeBulletDamage,
    getTreeAttachNode,
    consumeTreeEvents(): TreeCrashEvent[] {
      if (pendingTreeEvents.length === 0) return [];
      return pendingTreeEvents.splice(0, pendingTreeEvents.length);
    },
    getPhysicsWorldSnapshot(): PhysicsWorldSnapshot {
      const staticBoxes: ColliderBox[] = [];
      for (let i = 0; i < colliders.length; i++) {
        const meta = colliderMeta[i];
        if (meta?.excludeFromPhysics || meta?.isTreeTrunkCollider) continue;
        staticBoxes.push(colliders[i]);
      }
      const treeStandingColliders: ColliderBox[] = trees.map((tr) => colliders[tr.colliderIdx]);
      return {
        heights,
        stride,
        gridRes: GRID_RES,
        cellSize: CELL_SIZE,
        terrainHalf: TERRAIN_HALF,
        staticBoxes,
        orientedBoxes: debrisObbs,
        staticCapsules: trunkCapsules.slice(0, staticCapsuleCount),
        treeStandingColliders,
      };
    },
    getPhysicsDynamicTreeDelta(): PhysicsDynamicTreeDelta {
      const disabledStandingIndices: number[] = [];
      const activeStumpColliders: ColliderBox[] = [];
      for (let i = 0; i < trees.length; i++) {
        const tr = trees[i];
        if (colliders[tr.colliderIdx].disabled) {
          disabledStandingIndices.push(i);
        }
        if (tr.stumpColliderIdx >= 0 && !colliders[tr.stumpColliderIdx].disabled) {
          activeStumpColliders.push(colliders[tr.stumpColliderIdx]);
        }
      }
      return {
        version: physicsTreeVersion,
        disabledStandingIndices,
        activeStumpColliders,
        fallenCapsules: trunkCapsules.slice(staticCapsuleCount),
      };
    },
    resetDestructibles() {
      pendingTreeEvents.length = 0;
      activeAnimatingTreeIds.clear();
      trunkCapsules.length = staticCapsuleCount;
      physicsTreeVersion++;
      rebuildCapsuleGrid();
      for (let i = 0; i < trees.length; i++) {
        const tr = trees[i];
        colliders[tr.colliderIdx].disabled = false;
        if (tr.stumpColliderIdx >= 0) {
          colliders[tr.stumpColliderIdx].disabled = true;
        }
        for (const fcIdx of tr.fallenColliderIdxs) {
          colliders[fcIdx].disabled = true;
        }
        tr.fallenColliderIdxs.length = 0;
        tr.hp = tr.maxHp;
        tr.cutY = tr.y + 1.05;
        tr.cutYLocked = false;
        tr.fallState = 'standing';
        tr.fallAngle = 0;
        tr.fallAngVel = 0;
        tr.bouncedOnce = false;
        tr.shudderAmp = 0;

        tr.standingMesh.isVisible = true;
        tr.standingMesh.unfreezeWorldMatrix();
        tr.standingMesh.rotation.set(tr.rotX, tr.rotY, tr.rotZ);
        tr.standingMesh.freezeWorldMatrix();
        if (tr.castsShadow) setShadowCaster(tr.standingMesh, true);

        tr.stumpBarkMesh?.dispose();
        tr.stumpCoreMesh?.dispose();
        tr.upperBarkMesh?.dispose();
        tr.upperCoreMesh?.dispose();
        tr.pivotNode?.dispose();
        tr.woundsGroup?.dispose();
        tr.upperWoundsGroup?.dispose();
        tr.stumpBarkMesh = null;
        tr.stumpCoreMesh = null;
        tr.upperBarkMesh = null;
        tr.upperCoreMesh = null;
        tr.pivotNode = null;
        tr.woundsGroup = null;
        tr.upperWoundsGroup = null;
      }
    },
    setVegetationPushers(pushers: ReadonlyArray<VegetationPusher>) {
      vegPushers = pushers;
    },
    update(elapsedSec: number, dt = 0.016) {
      const clampedDt = Math.min(0.05, Math.max(0.001, dt));

      // Interactive dry bush & tall grass bend-aside spring-damper physics (O(1) when untouched)
      if (vegItems.length > 0) {
        vegFrameStamp = (vegFrameStamp + 1) >>> 0;
        if (vegFrameStamp === 0) {
          vegTouchedFrame.fill(0);
          vegFrameStamp = 1;
        }
        const pCount = vegPushers.length;
        for (let pi = 0; pi < pCount; pi++) {
          const p = vegPushers[pi];
          const minCx = Math.floor((p.x - p.radius - 0.85) / VEG_CELL);
          const maxCx = Math.floor((p.x + p.radius + 0.85) / VEG_CELL);
          const minCz = Math.floor((p.z - p.radius - 0.85) / VEG_CELL);
          const maxCz = Math.floor((p.z + p.radius + 0.85) / VEG_CELL);
          const pTop = p.y + p.height;
          for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cz = minCz; cz <= maxCz; cz++) {
              const bucket = vegGrid.get(vegCellKey(cx, cz));
              if (!bucket) continue;
              for (let bi = 0; bi < bucket.length; bi++) {
                const id = bucket[bi];
                const it = vegItems[id];
                if (pTop <= it.y || p.y >= it.y + it.height) continue;
                const dx = it.x - p.x;
                const dz = it.z - p.z;
                const combinedR = it.radius + p.radius;
                const d2 = dx * dx + dz * dz;
                if (d2 >= combinedR * combinedR) continue;

                const dist = Math.sqrt(d2);
                let dirX: number;
                let dirZ: number;
                if (dist > 0.08) {
                  dirX = dx / dist;
                  dirZ = dz / dist;
                } else {
                  // Passing dead-center over stem root: part sideways perpendicular to motion or seed angle
                  const pvLen = Math.hypot(p.vx ?? 0, p.vz ?? 0);
                  const side = Math.sin(it.seed) >= 0 ? 1 : -1;
                  if (pvLen > 0.25) {
                    dirX = (-(p.vz ?? 0) / pvLen) * side;
                    dirZ = ((p.vx ?? 0) / pvLen) * side;
                  } else {
                    dirX = Math.cos(it.seed);
                    dirZ = Math.sin(it.seed);
                  }
                }
                const pen = 1.0 - dist / combinedR;
                const mag = Math.min(it.maxBend, (0.38 + 0.82 * pen) * it.maxBend);
                if (vegTouchedFrame[id] !== vegFrameStamp) {
                  vegTouchedFrame[id] = vegFrameStamp;
                  vegTargetX[id] = dirX * mag;
                  vegTargetZ[id] = dirZ * mag;
                } else {
                  vegTargetX[id] += dirX * mag;
                  vegTargetZ[id] += dirZ * mag;
                }
                if (!it.active) {
                  it.active = true;
                  activeVegIds.add(id);
                }
                if (it.frozen) {
                  it.inst.unfreezeWorldMatrix();
                  it.frozen = false;
                }
              }
            }
          }
        }

        if (activeVegIds.size > 0) {
          activeVegIds.forEach((id) => {
            const it = vegItems[id];
            const isTouched = vegTouchedFrame[id] === vegFrameStamp;
            let tx = it.restTiltX;
            let tz = it.restTiltZ;
            if (isTouched) {
              tx = vegTargetX[id];
              tz = vegTargetZ[id];
              const tSq = tx * tx + tz * tz;
              const maxSq = it.maxBend * it.maxBend;
              if (tSq > maxSq) {
                const inv = it.maxBend / Math.sqrt(tSq);
                tx *= inv;
                tz *= inv;
              }
            }
            // Fast push outward when touched, smooth damped spring return when released
            const k = isTouched ? it.stiffness * 2.15 : it.stiffness;
            const d = isTouched ? it.damping * 1.35 : it.damping;
            const ax = (tx - it.bendX) * k - it.velX * d;
            const az = (tz - it.bendZ) * k - it.velZ * d;
            it.velX += ax * clampedDt;
            it.velZ += az * clampedDt;
            it.bendX += it.velX * clampedDt;
            it.bendZ += it.velZ * clampedDt;

            const bSq = it.bendX * it.bendX + it.bendZ * it.bendZ;
            let bx = it.bendX;
            let bz = it.bendZ;
            let clampSq = bSq;
            if (bSq > 0.88) {
              const inv = Math.sqrt(0.88 / bSq);
              bx *= inv;
              bz *= inv;
              clampSq = 0.88;
            }
            const upY = Math.sqrt(Math.max(0.12, 1.0 - clampSq));
            _vegUp.set(bx, upY, bz).normalize();
            const dotFU = it.baseFwdX * _vegUp.x + it.baseFwdZ * _vegUp.z;
            _vegFwd.set(
              it.baseFwdX - dotFU * _vegUp.x,
              -dotFU * _vegUp.y,
              it.baseFwdZ - dotFU * _vegUp.z
            );
            if (_vegFwd.lengthSquared() < 1e-5) {
              _vegFwd.set(1, 0, 0);
            } else {
              _vegFwd.normalize();
            }
            Vector3.CrossToRef(_vegUp, _vegFwd, _vegRight);
            _vegRight.normalize();
            Matrix.FromXYZAxesToRef(_vegRight, _vegUp, _vegFwd, _vegMat);
            Quaternion.FromRotationMatrixToRef(_vegMat, _vegQuat);
            if (!it.inst.rotationQuaternion) {
              it.inst.rotationQuaternion = _vegQuat.clone();
            } else {
              it.inst.rotationQuaternion.copyFrom(_vegQuat);
            }

            if (
              !isTouched &&
              Math.abs(it.bendX - it.restTiltX) < 0.004 &&
              Math.abs(it.bendZ - it.restTiltZ) < 0.004 &&
              Math.abs(it.velX) < 0.008 &&
              Math.abs(it.velZ) < 0.008
            ) {
              it.bendX = it.restTiltX;
              it.bendZ = it.restTiltZ;
              it.velX = 0;
              it.velZ = 0;
              it.active = false;
              it.inst.freezeWorldMatrix();
              it.frozen = true;
              activeVegIds.delete(id);
            }
          });
        }
      }

      // Update only actively shuddering or falling trees (O(1) when forest is at rest)
      if (activeAnimatingTreeIds.size > 0) {
        activeAnimatingTreeIds.forEach((treeId) => {
          const tr = trees[treeId];
          if (!tr) {
            activeAnimatingTreeIds.delete(treeId);
            return;
          }
          if (tr.fallState === 'standing') {
            if (tr.shudderAmp > 0.0005) {
              tr.shudderPhase += clampedDt * 42;
              tr.shudderAmp *= Math.exp(-9.5 * clampedDt);
              const sway = Math.sin(tr.shudderPhase) * tr.shudderAmp;
              tr.standingMesh.unfreezeWorldMatrix();
              const sx = tr.rotX + sway;
              const sz = tr.rotZ + sway * 0.7;
              tr.standingMesh.rotation.set(sx, tr.rotY, sz);
              if (tr.woundsGroup?.rotationQuaternion) {
                Quaternion.RotationYawPitchRollToRef(tr.rotY, sx, sz, tr.woundsGroup.rotationQuaternion);
              }
              if (tr.upperWoundsGroup?.rotationQuaternion) {
                Quaternion.RotationYawPitchRollToRef(tr.rotY, sx, sz, tr.upperWoundsGroup.rotationQuaternion);
              }
              if (tr.shudderAmp <= 0.0005) {
                tr.shudderAmp = 0;
                tr.standingMesh.rotation.set(tr.rotX, tr.rotY, tr.rotZ);
                tr.standingMesh.freezeWorldMatrix();
                if (tr.woundsGroup?.rotationQuaternion) {
                  Quaternion.RotationYawPitchRollToRef(tr.rotY, tr.rotX, tr.rotZ, tr.woundsGroup.rotationQuaternion);
                }
                if (tr.upperWoundsGroup?.rotationQuaternion) {
                  Quaternion.RotationYawPitchRollToRef(tr.rotY, tr.rotX, tr.rotZ, tr.upperWoundsGroup.rotationQuaternion);
                }
                activeAnimatingTreeIds.delete(treeId);
              }
            } else {
              activeAnimatingTreeIds.delete(treeId);
            }
            return;
          }

          if (tr.fallState === 'falling' && tr.pivotNode) {
            const effLen = Math.max(4.5, tr.trunkHeight * 0.65);
            const angAccel = ((1.5 * 9.81) / effLen) * Math.sin(tr.fallAngle + 0.10);
            tr.fallAngVel += angAccel * clampedDt;
            tr.fallAngle += tr.fallAngVel * clampedDt;

            if (tr.fallAngle >= tr.targetFallAngle) {
              tr.fallAngle = tr.targetFallAngle;
              if (!tr.bouncedOnce && tr.fallAngVel > 0.55) {
                tr.bouncedOnce = true;
                tr.fallAngVel = -tr.fallAngVel * 0.22;
                pendingTreeEvents.push({
                  kind: 'crash',
                  x: tr.x,
                  y: tr.cutY,
                  z: tr.z,
                  dirX: tr.fallDirX,
                  dirZ: tr.fallDirZ,
                  length: tr.trunkHeight * 0.72,
                });
              } else {
                tr.fallAngVel = 0;
                tr.fallState = 'fallen';
                activeAnimatingTreeIds.delete(treeId);
                const trunkLen = Math.max(5.5, tr.trunkHeight * 0.78);
                const sinA = Math.sin(tr.fallAngle);
                const cosA = Math.cos(tr.fallAngle);
                const ax = tr.x + tr.fallDirX * 0.45 * sinA;
                const ay = tr.cutY + 0.45 * cosA;
                const az = tr.z + tr.fallDirZ * 0.45 * sinA;
                const bx = tr.x + tr.fallDirX * trunkLen * sinA;
                const by = tr.cutY + trunkLen * cosA;
                const bz = tr.z + tr.fallDirZ * trunkLen * sinA;
                trunkCapsules.push({
                  ax,
                  ay,
                  az,
                  bx,
                  by,
                  bz,
                  radius: tr.baseRadius * 0.76,
                  treeId: tr.id,
                });
                registerCapsuleInGrid(trunkCapsules.length - 1);
                for (let s = 1; s <= 4; s++) {
                  const u = s / 4.5;
                  const px = ax + (bx - ax) * u;
                  const py = ay + (by - ay) * u;
                  const pz = az + (bz - az) * u;
                  const rSeg = tr.baseRadius * (0.95 - u * 0.35);
                  const cIdx = pushCollider(
                    {
                      minX: px - rSeg,
                      maxX: px + rSeg,
                      minY: py - rSeg * 1.15,
                      maxY: py + rSeg * 0.9,
                      minZ: pz - rSeg,
                      maxZ: pz + rSeg,
                    },
                    'tree',
                    true,
                    false,
                    true
                  );
                  tr.fallenColliderIdxs.push(cIdx);
                }
                physicsTreeVersion++;
              }
            }

            _fallAxisVec.set(tr.fallDirZ, 0, -tr.fallDirX);
            if (!tr.pivotNode.rotationQuaternion) tr.pivotNode.rotationQuaternion = Quaternion.Identity();
            Quaternion.RotationAxisToRef(
              _fallAxisVec,
              tr.fallAngle,
              tr.pivotNode.rotationQuaternion
            );
          } else {
            activeAnimatingTreeIds.delete(treeId);
          }
        });
      }

      if (!bunkerLight.isEnabled()) return;
      // Subtle eerie electrical bulb flicker inside the timber dugout bunker
      const flicker =
        1.0 +
        Math.sin(elapsedSec * 19.0) * 0.04 +
        Math.sin(elapsedSec * 47.0) * 0.03 +
        (Math.sin(elapsedSec * 3.1) > 0.96 ? -0.38 : 0.0);
      bunkerLight.intensity = Math.max(0.5, baseBunkerIntensity * flicker);
    },
    applyLightingPreset: applyLightingPresetTracked,
    setZombieMood(enabled: boolean) {
      if (zombieMoodActive === enabled) return;
      zombieMoodActive = enabled;
      applyLightingPresetTracked(currentLightingPreset);
    },
    applyGraphicsQuality,
    whenReady: () => mudReadyPromise,
    dispose() {
      worldDisposed = true;
      ashParticles.dispose();
      northPortalLight.dispose();
      southPortalLight.dispose();
      shadowGen.dispose();
      envCubeTex.dispose();
      mudAlbedo.dispose();
      groundBump.dispose();
      mudBump.dispose();
      woodTextures.albedo.dispose();
      woodTextures.bump.dispose();
      barkTextures.albedo.dispose();
      barkTextures.bump.dispose();
      sandbagTextures.albedo.dispose();
      sandbagTextures.bump.dispose();
      brickTextures.albedo.dispose();
      brickTextures.bump.dispose();
      corrugatedTextures.albedo.dispose();
      corrugatedTextures.bump.dispose();
      concreteTextures.albedo.dispose();
      concreteTextures.bump.dispose();
      moonTex.dispose();
      moonMat.dispose();
      moonHaloTex.dispose();
      moonHaloMat.dispose();
      trees.forEach((tr) => {
        tr.stumpBarkMesh?.dispose();
        tr.stumpCoreMesh?.dispose();
        tr.upperBarkMesh?.dispose();
        tr.upperCoreMesh?.dispose();
        tr.pivotNode?.dispose();
        tr.woundsGroup?.dispose();
        tr.upperWoundsGroup?.dispose();
      });
      disposableNodes.forEach((m) => m.dispose());
    },
  };
}
