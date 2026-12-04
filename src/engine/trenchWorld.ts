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
  MaterialPluginBase,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  PointLight,
  RawCubeTexture,
  RenderTargetTexture,
  Scene,
  ShadowGenerator,
  SpotLight,
  StandardMaterial,
  Texture,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import {
  detectTouchDevice,
  resolvePublicAssetUrl,
  type GraphicsQuality,
  type LightingPreset,
  type ShadowQuality,
} from '../types/bodycam';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export type DebrisSurfaceKind = 'mud' | 'wood' | 'metal' | 'brick' | 'puddle';

export interface DebrisHit {
  dist: number;
  normal: Vector3;
  surface: DebrisSurfaceKind;
}

export interface DebrisFloorSample {
  y: number;
  normal: Vector3;
  surface: DebrisSurfaceKind;
}

export interface TrenchWorld {
  colliders: ColliderBox[];
  getGroundHeight: (x: number, z: number) => number;
  raycast: (origin: Vector3, dir: Vector3, maxDist: number) => number | null;
  raycastSurface: (origin: Vector3, dir: Vector3, maxDist: number, outHit: DebrisHit) => boolean;
  getFloorSurface: (x: number, z: number, refY: number, outFloor: DebrisFloorSample) => void;
  isOnDuckboard: (x: number, z: number) => boolean;
  getTunnelDarkness: (x: number, z: number, y?: number) => number;
  setOutdoorLightsExcluded: (meshes: AbstractMesh[], excluded: boolean) => void;
  addShadowCaster: (mesh: AbstractMesh) => void;
  removeShadowCaster: (mesh: AbstractMesh) => void;
  update: (elapsedSec: number) => void;
  applyLightingPreset: (preset: LightingPreset) => void;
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
            float strata = 0.80 + 0.34 * sin(vPositionW.y * 9.5 + warFbm2(vPositionW.xz * 1.4) * 3.8);
            wallEarth *= clamp(strata, 0.68, 1.10);
            topEarth = mix(topEarth, wallEarth, wallFactor * 0.88);
          }

          // Subtle ash, scorched mud & damp clay variation across the battlefield
          float ashPatch = smoothstep(0.55, 0.88, warFbm2(vPositionW.xz * 0.24 + vec2(11.3, 5.7)));
          float dampDepth = smoothstep(0.18, -1.45, vPositionW.y);
          vec3 mudTint = mix(vec3(1.03, 1.00, 0.96), vec3(0.76, 0.72, 0.68), ashPatch * 0.42);
          mudTint *= mix(1.0, 0.70, dampDepth * (0.45 + 0.55 * warMicro));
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
          float mudWetNoise = warFbm2(vPositionW.xz * 0.92 + vec2(4.2, 9.1));
          float lowBasin = smoothstep(-0.08, -1.42, vPositionW.y);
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
        const octx = offscreen.getContext('2d');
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

function createWoodTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('timberWoodTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#4c3e30';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    const tone = 56 + Math.floor(Math.random() * 26);
    ctx.fillStyle = `rgba(${tone + 12}, ${tone + 2}, ${tone - 10}, 0.42)`;
    ctx.fillRect(0, y, 256, 2);
  }
  for (let i = 0; i < 800; i++) {
    ctx.fillStyle = 'rgba(18, 15, 12, 0.25)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 18, 1.5);
  }
  tex.update();
  return tex;
}

function createBarkTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('charredBarkTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#38322d';
  ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 3) {
    const v = 36 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgba(${v + 6}, ${v + 2}, ${v - 2}, 0.48)`;
    ctx.fillRect(x, 0, 2, 256);
  }
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = 'rgba(16, 14, 12, 0.38)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 16);
  }
  tex.update();
  return tex;
}

function createRuinedBrickTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('ruinedBrickTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#524e4a';
  ctx.fillRect(0, 0, 256, 256);

  const rowH = 16;
  const colW = 32;
  for (let row = 0; row < 16; row++) {
    const offset = (row % 2) * 16;
    for (let col = -1; col < 9; col++) {
      const shade = 62 + Math.floor(Math.random() * 28);
      ctx.fillStyle = `rgb(${shade + 6}, ${shade + 2}, ${shade - 3})`;
      ctx.fillRect(col * colW + offset + 1, row * rowH + 1, colW - 2, rowH - 2);
    }
  }
  for (let i = 0; i < 280; i++) {
    ctx.fillStyle = 'rgba(18, 16, 15, 0.26)';
    ctx.beginPath();
    ctx.arc(Math.random() * 256, Math.random() * 256, 4 + Math.random() * 14, 0, Math.PI * 2);
    ctx.fill();
  }
  tex.update();
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 2;
  tex.vScale = 2;
  return tex;
}

function createCorrugatedIronTexture(scene: Scene): DynamicTexture {
  const tex = new DynamicTexture('corrugatedIronTex', { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#3b3733';
  ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 12) {
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(x, 0, 5, 256);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(x + 6, 0, 3, 256);
  }
  for (let i = 0; i < 320; i++) {
    ctx.fillStyle = 'rgba(84, 48, 28, 0.25)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 8, 8);
  }
  tex.update();
  return tex;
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
      tessellation: 7,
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
  merged.isVisible = false;
  return merged;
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

export function buildTrenchWorld(scene: Scene): TrenchWorld {
  const colliders: ColliderBox[] = [];
  const colliderMeta: Array<{ surface: DebrisSurfaceKind; skipDebris?: boolean }> = [];
  const debrisObbs: OrientedDebrisBox[] = [];
  const pushCollider = (box: ColliderBox, surface: DebrisSurfaceKind, skipDebris = false) => {
    colliders.push(box);
    colliderMeta.push({ surface, skipDebris });
  };
  const disposableNodes: Mesh[] = [];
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
    shadowMap.refreshRate = IS_MOBILE ? 3 : 1;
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

  // 2. Frontline Trench Network
  const trenches: TrenchSegment[] = [
    // Rear Support Trench (Dugout Bunker at x: -12..-4, z: -18)
    { ax: -22, az: -18, bx: -12, bz: -18, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: -12, az: -18, bx: -2, bz: -18, halfWidth: 1.05, depth: 1.55, hasDuckboard: true },
    { ax: -2, az: -18, bx: 18, bz: -18, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },

    // Main Communication Trench (Player spawn at 0, -6 looking North along +Z)
    { ax: -2, az: -18, bx: -2, bz: -11, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: -2, az: -11, bx: 0, bz: -6, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: 0, az: -6, bx: 0, bz: 2, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },

    // Main Frontline Zig-Zag Trench
    { ax: -28, az: 1, bx: -18, bz: 4, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: -18, az: 4, bx: -9, bz: 0, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: -9, az: 0, bx: 0, bz: 2, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: 0, az: 2, bx: 9, bz: -1, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: 9, az: -1, bx: 19, bz: 4, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },
    { ax: 19, az: 4, bx: 29, bz: 1, halfWidth: 1.0, depth: 1.55, hasDuckboard: true },

    // Forward Center Sap into No Man's Land
    { ax: 0, az: 2, bx: 1.5, bz: 10, halfWidth: 0.95, depth: 1.46, hasDuckboard: true },
    { ax: 1.5, az: 10, bx: -2.0, bz: 16.5, halfWidth: 0.95, depth: 1.38, hasDuckboard: true },

    // East Flanking Sap toward Shattered Ruins
    { ax: 19, az: 4, bx: 21, bz: 13, halfWidth: 0.95, depth: 1.46, hasDuckboard: true },
    { ax: 21, az: 13, bx: 16.5, bz: 20.5, halfWidth: 0.95, depth: 1.36, hasDuckboard: true },

    // Contested Forward Trench beyond Ruins
    { ax: -18, az: 40, bx: -6, bz: 37, halfWidth: 1.0, depth: 1.48, hasDuckboard: true },
    { ax: -6, az: 37, bx: 7, bz: 41, halfWidth: 1.0, depth: 1.48, hasDuckboard: true },
    { ax: 7, az: 41, bx: 22, bz: 38, halfWidth: 1.0, depth: 1.48, hasDuckboard: true },

    // Pitch-Black Crouch-Only Underground Trench (Z-bend connecting Frontline x:6.5 to Rear Support x:6.5)
    { ax: 6.5, az: -1.1, bx: 6.5, bz: -5.8, halfWidth: 1.05, depth: 2.15, hasDuckboard: false, isUnderground: true },
    { ax: 6.5, az: -5.8, bx: 3.6, bz: -5.8, halfWidth: 1.05, depth: 2.15, hasDuckboard: false, isUnderground: true },
    { ax: 3.6, az: -5.8, bx: 3.6, bz: -12.4, halfWidth: 1.05, depth: 2.15, hasDuckboard: false, isUnderground: true },
    { ax: 3.6, az: -12.4, bx: 6.5, bz: -12.4, halfWidth: 1.05, depth: 2.15, hasDuckboard: false, isUnderground: true },
    { ax: 6.5, az: -12.4, bx: 6.5, bz: -17.0, halfWidth: 1.05, depth: 2.15, hasDuckboard: false, isUnderground: true },
  ];

  // Wide gentle trench exit slopes (so exiting to No Man's Land & entering underground sap is smooth)
  const ramps: RampCut[] = [
    { ax: -2.0, az: 16.5, bx: -3.0, bz: 22.5, halfWidth: 1.25, startY: -1.38, endY: 0.04 },
    { ax: 16.5, az: 20.5, bx: 14.5, bz: 25.5, halfWidth: 1.25, startY: -1.36, endY: 0.04 },
    { ax: -18, az: 4, bx: -22, bz: 10, halfWidth: 1.25, startY: -1.55, endY: 0.04 },
    { ax: 7, az: 41, bx: 7, bz: 35.0, halfWidth: 1.25, startY: -1.48, endY: 0.04 },
    { ax: 18, az: -18, bx: 23.5, bz: -18, halfWidth: 1.25, startY: -1.55, endY: 0.04 },
    // Underground tunnel portal ramps (-1.55m trench floor <-> -2.15m subterranean floor)
    { ax: 6.5, az: -0.4, bx: 6.5, bz: -2.2, halfWidth: 0.96, startY: -1.55, endY: -2.15 },
    { ax: 6.5, az: -15.8, bx: 6.5, bz: -17.7, halfWidth: 0.96, startY: -2.15, endY: -1.55 },
  ];

  // Shell craters across No Man's Land (selected deep ones have muddy rainwater puddles)
  const craters: CraterDef[] = [
    { x: -10, z: 12, radius: 3.6, depth: 0.95, hasPuddle: true },
    { x: 9, z: 12, radius: 4.2, depth: 1.05, hasPuddle: true },
    { x: -4.5, z: 26, radius: 4.4, depth: 1.15, hasPuddle: true },
    { x: -16, z: 22, radius: 3.4, depth: 0.85 },
    { x: 2, z: 32, radius: 3.2, depth: 0.82 },
    { x: -12, z: 32, radius: 3.8, depth: 0.98, hasPuddle: true },
    { x: 24, z: 24, radius: 4.0, depth: 1.0 },
    { x: -25, z: 16, radius: 3.5, depth: 0.88 },
    { x: 14, z: -10, radius: 3.0, depth: 0.72 },
    { x: -14, z: -9, radius: 3.3, depth: 0.78 },
    { x: 26, z: -9, radius: 4.1, depth: 0.95 },
    { x: -28, z: -10, radius: 3.8, depth: 0.88 },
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
    let bermLift = 0;
    let isUndergroundMask = 0;
    for (const seg of trenches) {
      const { dist } = distToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      // Organic hand-dug & shell-crumbled wall wobble on open-air trenches
      const edgeWobble = seg.isUnderground
        ? 0
        : Math.sin(x * 1.45 + z * 1.15) * 0.055 + Math.cos(x * 2.9 - z * 2.4) * 0.032;
      const inner = seg.halfWidth * 0.82 + edgeWobble * 0.65;
      const wallOuter = seg.halfWidth + 0.62 + edgeWobble;
      if (dist < wallOuter + 1.5) {
        const cut = 1 - smoothstep(inner, wallOuter, dist);
        const targetDepth = seg.depth * cut;
        if (targetDepth > trenchCut) {
          trenchCut = targetDepth;
        }
        if (seg.isUnderground && cut > isUndergroundMask) {
          isUndergroundMask = cut;
        }
        const berm = Math.exp(-Math.pow((dist - (wallOuter + 0.45)) / 0.6, 2)) * 0.34;
        if (berm > bermLift) {
          bermLift = berm;
        }
      }
    }

    if (trenchCut > 0.05) {
      const floorBlend = Math.min(1, trenchCut / 1.05);
      // Muddy trench floor ruts & small shallow depressions (attenuated under bunker/underground)
      const mudFloorRipple =
        (Math.sin(x * 1.35 + z * 0.95) * 0.022 +
          Math.cos(x * 2.85 - z * 2.55) * 0.015 +
          Math.sin(x * 5.1 + z * 4.7) * 0.008) *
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

      const mudFactor = smoothstep(-1.42, 0.25, y);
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

  // Materials
  const woodMat = new PBRMaterial('timberWoodMat', scene);
  woodMat.albedoTexture = createWoodTexture(scene);
  woodMat.metallic = 0.02;
  woodMat.roughness = 0.88;

  const barkMat = new PBRMaterial('charredBarkMat', scene);
  barkMat.albedoTexture = createBarkTexture(scene);
  barkMat.metallic = 0.0;
  barkMat.roughness = 0.94;

  const sandbagMat = new PBRMaterial('sandbagMat', scene);
  sandbagMat.albedoColor = new Color3(0.45, 0.41, 0.33);
  sandbagMat.bumpTexture = mudBump;
  sandbagMat.bumpTexture.level = 0.35;
  sandbagMat.metallic = 0.02;
  sandbagMat.roughness = 0.92;

  const brickMat = new PBRMaterial('ruinedBrickMat', scene);
  brickMat.albedoTexture = createRuinedBrickTexture(scene);
  brickMat.bumpTexture = mudBump;
  brickMat.bumpTexture.level = 0.55;
  brickMat.metallic = 0.03;
  brickMat.roughness = 0.91;

  const corrugatedMat = new PBRMaterial('corrugatedIronMat', scene);
  corrugatedMat.albedoTexture = createCorrugatedIronTexture(scene);
  corrugatedMat.metallic = 0.55;
  corrugatedMat.roughness = 0.68;

  const rustySteelMat = new PBRMaterial('rustySteelMat', scene);
  rustySteelMat.albedoColor = new Color3(0.22, 0.19, 0.17);
  rustySteelMat.metallic = 0.65;
  rustySteelMat.roughness = 0.60;

  const crateMat = new PBRMaterial('crateOliveMat', scene);
  crateMat.albedoColor = new Color3(0.25, 0.28, 0.21);
  crateMat.metallic = 0.08;
  crateMat.roughness = 0.78;

  const puddleMat = new PBRMaterial('mudPuddleMat', scene);
  puddleMat.albedoColor = new Color3(0.12, 0.11, 0.09);
  puddleMat.metallic = 0.16;
  puddleMat.roughness = 0.07;

  const dryGrassMat = new PBRMaterial('dryGrassMat', scene);
  dryGrassMat.albedoColor = new Color3(0.42, 0.38, 0.26);
  dryGrassMat.metallic = 0.0;
  dryGrassMat.roughness = 0.95;
  dryGrassMat.backFaceCulling = false;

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
      mat === brickMat
        ? 'brick'
        : mat === woodMat
          ? 'wood'
          : mat === corrugatedMat || mat === rustySteelMat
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
  // Shallow standing rainwater puddles in bare muddy trench low spots
  const trenchPuddleCoords: Array<[number, number, number]> = [
    [-1.4, -13.8, 0.56],
    [-0.1, -1.8, 0.58],
    [-13.5, 2.0, 0.54],
    [14.2, 1.5, 0.55],
    [0.9, 6.2, 0.52],
    [20.0, 8.6, 0.52],
    [-11.8, 38.4, 0.58],
    [14.5, 39.5, 0.56],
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

  // 5. Bare Mud Trench Floors + Flush Wall Shoring Posts & Corrugated Revetment Walls (All Floor Wood Removed)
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
  let postIdx = 0;
  let revIdx = 0;

  for (const seg of trenches) {
    if (seg.isUnderground) continue;

    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const dirX = dx / len;
    const dirZ = dz / len;
    const nx = -dirZ;
    const nz = dirX;
    const count = Math.floor(len / 1.5);

    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const px = seg.ax + dx * t;
      const pz = seg.az + dz * t;
      const hCenter = getGroundHeight(px, pz);

      // Place wall posts + corrugated revetment flush OUTSIDE walkway width
      const offsetW = seg.halfWidth + 0.06;
      const lx = px + nx * offsetW;
      const lz = pz + nz * offsetW;
      if (!isInsideOtherTrench(lx, lz, seg)) {
        const ly = getGroundHeight(lx, lz);
        if (i % 2 === 0) {
          const postL = MeshBuilder.CreateBox(
            `post_${postIdx++}`,
            { width: 0.13, height: 1.95, depth: 0.13 },
            scene
          );
          postL.position.set(lx, ly + 0.34, lz);
          postL.rotation.y = angle;
          postL.computeWorldMatrix(true);
          postParts.push(postL);
          debrisObbs.push({
            cx: lx,
            cy: ly + 0.34,
            cz: lz,
            halfW: 0.065,
            halfH: 0.975,
            halfD: 0.065,
            nx: dirZ,
            nz: -dirX,
            dirX,
            dirZ,
            surface: 'wood',
          });
        }
        if (i % 3 === 1) {
          const revL = MeshBuilder.CreateBox(
            `rev_${revIdx++}`,
            { width: 0.06, height: 1.45, depth: 1.45 },
            scene
          );
          revL.position.set(lx + nx * 0.04, hCenter + 0.62, lz + nz * 0.04);
          revL.rotation.y = angle;
          revL.computeWorldMatrix(true);
          revetmentParts.push(revL);
          debrisObbs.push({
            cx: lx + nx * 0.04,
            cy: hCenter + 0.62,
            cz: lz + nz * 0.04,
            halfW: 0.03,
            halfH: 0.725,
            halfD: 0.725,
            nx: dirZ,
            nz: -dirX,
            dirX,
            dirZ,
            surface: 'metal',
          });
        }
      }

      const rx = px - nx * offsetW;
      const rz = pz - nz * offsetW;
      if (!isInsideOtherTrench(rx, rz, seg)) {
        const ry = getGroundHeight(rx, rz);
        if (i % 2 === 0) {
          const postR = MeshBuilder.CreateBox(
            `post_${postIdx++}`,
            { width: 0.13, height: 1.95, depth: 0.13 },
            scene
          );
          postR.position.set(rx, ry + 0.34, rz);
          postR.rotation.y = angle;
          postR.computeWorldMatrix(true);
          postParts.push(postR);
          debrisObbs.push({
            cx: rx,
            cy: ry + 0.34,
            cz: rz,
            halfW: 0.065,
            halfH: 0.975,
            halfD: 0.065,
            nx: dirZ,
            nz: -dirX,
            dirX,
            dirZ,
            surface: 'wood',
          });
        }
        if (i % 3 === 2) {
          const revR = MeshBuilder.CreateBox(
            `rev_${revIdx++}`,
            { width: 0.06, height: 1.45, depth: 1.45 },
            scene
          );
          revR.position.set(rx - nx * 0.04, hCenter + 0.62, rz - nz * 0.04);
          revR.rotation.y = angle;
          revR.computeWorldMatrix(true);
          revetmentParts.push(revR);
          debrisObbs.push({
            cx: rx - nx * 0.04,
            cy: hCenter + 0.62,
            cz: rz - nz * 0.04,
            halfW: 0.03,
            halfH: 0.725,
            halfD: 0.725,
            nx: dirZ,
            nz: -dirX,
            dirX,
            dirZ,
            surface: 'metal',
          });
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

  // 6. Covered Timber Dugout Bunker (Rear Trench x: -11..-4, z: -18)
  const bunkerFloorY = getGroundHeight(-7.5, -18);
  addSolidBox('bunkerRoofTimber', 7.6, 0.38, 3.3, -7.5, bunkerFloorY + 1.62, -18.0, woodMat);
  addSolidBox('bunkerRoofEarth', 7.0, 0.42, 2.8, -7.5, bunkerFloorY + 1.98, -18.0, sandbagMat);

  const bunkerLampMat = new PBRMaterial('bunkerLampMat', scene);
  bunkerLampMat.albedoColor = new Color3(1.0, 0.78, 0.42);
  bunkerLampMat.emissiveColor = new Color3(0.9, 0.5, 0.14);
  const bunkerLampMesh = MeshBuilder.CreateBox('bunkerLamp', { width: 0.24, height: 0.10, depth: 0.24 }, scene);
  bunkerLampMesh.position.set(-7.5, bunkerFloorY + 1.38, -18.0);
  bunkerLampMesh.material = bunkerLampMat;
  bunkerLampMesh.isPickable = false;
  bunkerLampMesh.doNotSyncBoundingInfo = true;
  bunkerLampMesh.freezeWorldMatrix();
  disposableNodes.push(bunkerLampMesh);

  const bunkerLight = new PointLight('bunkerLight', new Vector3(-7.5, bunkerFloorY + 1.2, -18.0), scene);
  bunkerLight.diffuse = new Color3(1.0, 0.70, 0.34);
  bunkerLight.range = 14;
  bunkerLight.intensity = 5;
  bunkerLight.renderPriority = 60;

  // Natural daylight spill lights shining through both open tunnel portals (fade smoothly before inner doglegs)
  const northPortalLight = new SpotLight(
    'northPortalDaylight',
    new Vector3(6.5, -0.74, -1.05),
    new Vector3(0, -0.32, -0.95).normalize(),
    1.95,
    1.25,
    scene
  );
  northPortalLight.diffuse = new Color3(0.86, 0.90, 0.96);
  northPortalLight.specular = new Color3(0.65, 0.68, 0.72);
  northPortalLight.range = 6.2;
  northPortalLight.intensity = 18;
  northPortalLight.renderPriority = 50;

  const southPortalLight = new SpotLight(
    'southPortalDaylight',
    new Vector3(6.5, -0.74, -17.15),
    new Vector3(0, -0.32, 0.95).normalize(),
    1.95,
    1.25,
    scene
  );
  southPortalLight.diffuse = new Color3(0.86, 0.90, 0.96);
  southPortalLight.specular = new Color3(0.65, 0.68, 0.72);
  southPortalLight.range = 6.2;
  southPortalLight.intensity = 18;
  southPortalLight.renderPriority = 50;
  scene.sortLightsByPriority();

  // 6b. Pitch-Black Crouch-Only Underground Trench (Sealed Blackout Interior + Exterior Earth Mound)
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
  tunnelWoodMat.albedoColor = new Color3(0.54, 0.48, 0.42);
  tunnelWoodMat.metallic = 0.02;
  tunnelWoodMat.roughness = 0.92;
  tunnelWoodMat.environmentIntensity = 0.0;
  tunnelWoodMat.fogEnabled = false;

  const tunnelIronMat = new PBRMaterial('tunnelIronMat', scene);
  tunnelIronMat.albedoTexture = corrugatedMat.albedoTexture;
  tunnelIronMat.albedoColor = new Color3(0.44, 0.42, 0.40);
  tunnelIronMat.metallic = 0.50;
  tunnelIronMat.roughness = 0.72;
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
        // Rebuild mesh light list in priority order so hemiLight & sunLight return to slots 0..1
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

  // Subterranean blackout walls (y: -2.35..-0.61, clear interior width 1.68m along every dogleg)
  pushPart(tunnelIronParts, 0.36, 1.74, 5.29, 7.52, -1.48, -4.195, true); // North Branch East
  pushPart(tunnelIronParts, 0.36, 1.74, 3.41, 5.48, -1.48, -3.255, true); // North Branch West
  pushPart(tunnelIronParts, 3.08, 1.74, 0.36, 4.12, -1.48, -4.78, true); // Upper Dogleg North
  pushPart(tunnelIronParts, 3.26, 1.74, 0.36, 6.07, -1.48, -6.82, true); // Upper Dogleg South
  pushPart(tunnelIronParts, 0.36, 1.74, 9.00, 2.58, -1.48, -9.10, true); // Central Chamber West
  pushPart(tunnelIronParts, 0.36, 1.74, 4.92, 4.62, -1.48, -9.10, true); // Central Chamber East
  pushPart(tunnelIronParts, 3.26, 1.74, 0.36, 6.07, -1.48, -11.38, true); // Lower Dogleg North
  pushPart(tunnelIronParts, 3.08, 1.74, 0.36, 4.12, -1.48, -13.42, true); // Lower Dogleg South
  pushPart(tunnelIronParts, 0.36, 1.74, 3.41, 5.48, -1.48, -14.945, true); // South Branch West
  pushPart(tunnelIronParts, 0.36, 1.74, 5.45, 7.52, -1.48, -13.925, true); // South Branch East

  // Deep blackout mud floor slabs (starts past doorway ramp so portal ramps receive real outdoor light & shadows)
  pushPart(tunnelDirtParts, 1.88, 0.04, 3.50, 6.50, -2.155, -4.35, false);
  pushPart(tunnelDirtParts, 4.50, 0.04, 1.88, 5.05, -2.155, -5.80, false);
  pushPart(tunnelDirtParts, 1.88, 0.04, 8.20, 3.60, -2.155, -9.10, false);
  pushPart(tunnelDirtParts, 4.50, 0.04, 1.88, 5.05, -2.155, -12.40, false);
  pushPart(tunnelDirtParts, 1.88, 0.04, 3.50, 6.50, -2.155, -13.75, false);

  // Dark timber shoring ribs & low plank ceiling (minY = -0.72 -> 1.43m crouch-only headroom)
  pushPart(tunnelWoodParts, 2.75, 0.14, 4.50, 6.50, -0.65, -4.90, false);
  pushPart(tunnelWoodParts, 5.20, 0.14, 2.75, 5.05, -0.65, -5.80, false);
  pushPart(tunnelWoodParts, 2.75, 0.14, 9.20, 3.60, -0.65, -9.10, false);
  pushPart(tunnelWoodParts, 5.20, 0.14, 2.75, 5.05, -0.65, -12.40, false);
  pushPart(tunnelWoodParts, 2.75, 0.14, 4.50, 6.50, -0.65, -13.30, false);

  // Stepped ceiling colliders (blocks standing 1.80m at portal while giving smooth crouch clearance)
  addTunnelColliderOnly(2.60, 0.70, 0.55, 6.50, -0.09, -1.825); // North Portal Lintel 1 (minY=-0.44)
  addTunnelColliderOnly(2.60, 0.76, 0.55, 6.50, -0.20, -2.375); // North Portal Lintel 2 (minY=-0.58)
  addTunnelColliderOnly(2.90, 0.90, 4.55, 6.50, -0.27, -4.925); // North Branch Roof (minY=-0.72)
  addTunnelColliderOnly(5.40, 0.90, 2.90, 5.05, -0.27, -5.80);  // Upper Dogleg Roof
  addTunnelColliderOnly(2.90, 0.90, 9.40, 3.60, -0.27, -9.10);  // Central Chamber Roof
  addTunnelColliderOnly(5.40, 0.90, 2.90, 5.05, -0.27, -12.40); // Lower Dogleg Roof
  addTunnelColliderOnly(2.90, 0.90, 4.55, 6.50, -0.27, -13.275); // South Branch Roof
  addTunnelColliderOnly(2.60, 0.76, 0.55, 6.50, -0.20, -15.825); // South Portal Lintel 2 (minY=-0.58)
  addTunnelColliderOnly(2.60, 0.70, 0.55, 6.50, -0.09, -16.375); // South Portal Lintel 1 (minY=-0.44)

  // Portal ceiling steps & side cheek fillers (outer lip lit by daylight, inner step shaded into tunnel)
  pushPart(tunnelOutdoorWoodParts, 2.30, 0.22, 0.60, 6.50, -0.33, -1.85, false);
  pushPart(tunnelWoodParts, 2.30, 0.22, 0.60, 6.50, -0.47, -2.40, false);
  pushPart(tunnelOutdoorWoodParts, 2.30, 0.22, 0.60, 6.50, -0.33, -16.35, false);
  pushPart(tunnelWoodParts, 2.30, 0.22, 0.60, 6.50, -0.47, -15.80, false);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.62, 0.90, 5.48, -0.50, -2.00, true);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.62, 0.90, 7.52, -0.50, -2.00, true);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.62, 0.90, 5.48, -0.50, -16.20, true);
  pushPart(tunnelOutdoorIronParts, 0.36, 0.62, 0.90, 7.52, -0.50, -16.20, true);

  // Dark interior floor duckboard ties & vertical shoring frames inside the tunnel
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
    for (const s of [-0.78, 0.78]) {
      const p = MeshBuilder.CreateBox(`tunPost_${tunSeq++}`, { width: 0.14, height: 1.46, depth: 0.14 }, scene);
      p.position.set(rx + cosR * s, -1.43, rz - sinR * s);
      p.rotation.y = rotY;
      p.computeWorldMatrix(true);
      tunnelWoodParts.push(p);
    }
    const cap = MeshBuilder.CreateBox(`tunCap_${tunSeq++}`, { width: 1.72, height: 0.14, depth: 0.16 }, scene);
    cap.position.set(rx, -0.74, rz);
    cap.rotation.y = rotY;
    cap.computeWorldMatrix(true);
    tunnelWoodParts.push(cap);
  });

  // Exterior earth-and-sandbag bunker roof mound (walkable from surface, seals any light seams)
  pushPart(tunnelOutdoorSandParts, 3.10, 0.34, 5.80, 6.50, 0.01, -4.55, false);
  pushPart(tunnelOutdoorSandParts, 5.70, 0.34, 3.10, 5.05, 0.01, -5.80, false);
  pushPart(tunnelOutdoorSandParts, 3.10, 0.34, 9.60, 3.60, 0.01, -9.10, false);
  pushPart(tunnelOutdoorSandParts, 5.70, 0.34, 3.10, 5.05, 0.01, -12.40, false);
  pushPart(tunnelOutdoorSandParts, 3.10, 0.34, 5.80, 6.50, 0.01, -13.65, false);

  // Weathered outdoor timber entrance portal frames + sandbag lintel caps at North (-1.55) & South (-16.65)
  [-1.55, -16.65].forEach((pz) => {
    pushPart(tunnelOutdoorWoodParts, 0.18, 1.55, 0.22, 5.56, -1.05, pz, false);
    pushPart(tunnelOutdoorWoodParts, 0.18, 1.55, 0.22, 7.44, -1.05, pz, false);
    pushPart(tunnelOutdoorWoodParts, 2.24, 0.26, 0.28, 6.50, -0.32, pz, false);
    pushPart(tunnelOutdoorSandParts, 2.50, 0.34, 0.65, 6.50, 0.02, pz + (pz > -9 ? -0.15 : 0.15), false);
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

  // 7. Grounded Sandbag Firing Positions (Merged into 1 static mesh + colliders)
  const sandbagClusters: Array<{ x: number; z: number; rotY: number; rows: number }> = [
    { x: -12, z: 3.3, rotY: 0.2, rows: 3 },
    { x: -4.8, z: 2.5, rotY: -0.12, rows: 3 },
    { x: 4.5, z: 1.7, rotY: 0.18, rows: 3 },
    { x: 13.5, z: 2.6, rotY: -0.22, rows: 3 },
    { x: 4.5, z: 26.2, rotY: 0.1, rows: 3 },
    { x: -3.5, z: 36.2, rotY: 0.15, rows: 3 },
  ];

  const sandbagParts: Mesh[] = [];
  let sbIdx = 0;
  sandbagClusters.forEach((cl) => {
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
    pushCollider(
      {
        minX: cl.x - 1.1,
        maxX: cl.x + 1.1,
        minY: baseY - 0.3,
        maxY: baseY + cl.rows * 0.21 + 0.1,
        minZ: cl.z - 0.45,
        maxZ: cl.z + 0.45,
      },
      'mud'
    );
  });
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

  // 10. Grounded Shattered Dead Pine Forest (Root-Anchored Unified Archetypes)
  const treeArchA = buildDeadTreeArchetype('deadTreeA', 13.5, 0.22, 0.2, barkMat, scene);
  const treeArchB = buildDeadTreeArchetype('deadTreeB', 11.0, 0.19, 1.4, barkMat, scene);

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

    const master = placedTrees % 2 === 0 ? treeArchA : treeArchB;
    const tree = master.createInstance(`tree_${placedTrees}`);
    tree.position.set(tx, ty + 0.1, tz);
    tree.scaling.set(scaleW, scaleH, scaleW);
    tree.rotation.set((rand() - 0.5) * 0.10, rand() * Math.PI * 2, (rand() - 0.5) * 0.10);
    tree.isPickable = false;
    tree.receiveShadows = true;
    tree.doNotSyncBoundingInfo = true;
    tree.freezeWorldMatrix();
    const shadowLimX = IS_MOBILE ? 24 : 34;
    const shadowMinZ = IS_MOBILE ? -16 : -28;
    const shadowMaxZ = IS_MOBILE ? 38 : 46;
    if (Math.abs(tx) < shadowLimX && tz > shadowMinZ && tz < shadowMaxZ) {
      setShadowCaster(tree, true);
    } else {
      outerTreeCasters.push(tree);
    }

    pushCollider(
      {
        minX: tx - 0.24 * scaleW,
        maxX: tx + 0.24 * scaleW,
        minY: ty - 0.5,
        maxY: ty + 4.0,
        minZ: tz - 0.24 * scaleW,
        maxZ: tz + 0.24 * scaleW,
      },
      'wood'
    );
    placedTrees++;
  }

  // 11. Dry Dead Grass / Root Tufts along Trench Lips & Crater Rims (Merged single mesh, non-pickable)
  const grassParts: Mesh[] = [];
  let tuftIdx = 0;
  for (const seg of trenches) {
    if (seg.isUnderground) continue;
    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    const nx = -dz / len;
    const nz = dx / len;
    const steps = Math.floor(len / 2.2);
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      const side = rand() > 0.5 ? 1 : -1;
      const gx = seg.ax + dx * t + nx * side * (seg.halfWidth + 0.55 + rand() * 0.45);
      const gz = seg.az + dz * t + nz * side * (seg.halfWidth + 0.55 + rand() * 0.45);
      if (isInsideOtherTrench(gx, gz, seg)) continue;
      const gy = getGroundHeight(gx, gz);
      const baseYaw = rand() * Math.PI * 2;
      const sc = 0.75 + rand() * 0.65;
      for (let b = 0; b < 5; b++) {
        const blade = MeshBuilder.CreateBox(
          `blade_${tuftIdx}_${b}`,
          { width: 0.035 * sc, height: (0.42 + (b % 2) * 0.14) * sc, depth: 0.01 * sc },
          scene
        );
        const yaw = baseYaw + (b * Math.PI) / 5 + 0.2;
        blade.position.set(gx + Math.cos(yaw) * 0.05 * sc, gy - 0.04 + 0.10 * sc, gz + Math.sin(yaw) * 0.05 * sc);
        blade.rotation.set(0.32 * (b % 2 === 0 ? 1 : -1), yaw, 0.24);
        blade.computeWorldMatrix(true);
        grassParts.push(blade);
      }
      tuftIdx++;
    }
  }
  let grassMergedMesh: Mesh | null = null;
  if (grassParts.length > 0) {
    const grassMerged = Mesh.MergeMeshes(grassParts, true, true, undefined, false, false)!;
    grassMerged.name = 'dryGrassTuftsMerged';
    grassMerged.material = dryGrassMat;
    grassMerged.isPickable = false;
    grassMerged.receiveShadows = true;
    grassMerged.doNotSyncBoundingInfo = true;
    grassMerged.freezeWorldMatrix();
    grassMergedMesh = grassMerged;
    disposableNodes.push(grassMerged);
  }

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
    wInst.receiveShadows = true;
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
    puddleMat,
    dryGrassMat,
    tunnelDirtMat,
    tunnelWoodMat,
    tunnelIronMat,
  ];
  staticWorldMats.forEach((m) => {
    m.maxSimultaneousLights = 10;
  });

  // Freeze static prop & terrain materials once shaders are compiled
  scene.executeWhenReady(() => {
    staticWorldMats.forEach((m) => m.freeze());
  });

  scene.fogMode = Scene.FOGMODE_EXP2;

  const applyLightingPreset = (preset: LightingPreset) => {
    const isNight = preset === 'night';
    moonDisc.isVisible = isNight;
    moonHalo.isVisible = isNight;

    if (preset === 'overcast') {
      // Bleak, hazy, tense frontline overcast daylight with dense distant mist
      scene.clearColor = new Color4(0.74, 0.77, 0.80, 1.0);
      scene.fogColor = new Color3(0.71, 0.74, 0.77);
      scene.fogDensity = 0.0225;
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
      scene.fogColor = new Color3(0.30, 0.24, 0.23);
      scene.fogDensity = 0.026;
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
      scene.fogDensity = 0.044;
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
  const savedBumpTextures = new Map<PBRMaterial, BaseTexture | null>();
  staticWorldMats.forEach((m) => {
    savedBumpTextures.set(m, m.bumpTexture);
  });

  let appliedShadowQuality: ShadowQuality | null = null;
  let appliedGraphicsQuality: GraphicsQuality | null = null;

  const applyLightingPresetTracked = (preset: LightingPreset) => {
    currentLightingPreset = preset;
    applyLightingPreset(preset);
    if (appliedGraphicsQuality === 'performance') {
      scene.environmentIntensity = 0;
      bunkerLight.setEnabled(preset === 'night');
    } else if (preset === 'overcast') {
      scene.environmentIntensity = 0.42 * currentEnvBoost;
    } else if (preset === 'dusk') {
      scene.environmentIntensity = 0.28 * currentEnvBoost;
    }
  };

  applyLightingPresetTracked('overcast');

  const worldTextures: Texture[] = [
    mudAlbedo,
    groundBump,
    mudBump,
    woodMat.albedoTexture as Texture,
    barkMat.albedoTexture as Texture,
    brickMat.albedoTexture as Texture,
    corrugatedMat.albedoTexture as Texture,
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
      mudBump.level = 0.55 * bumpScale;
      staticWorldMats.forEach((m) => {
        m.bumpTexture = isPerf ? null : (savedBumpTextures.get(m) ?? null);
        m.maxSimultaneousLights = isPerf ? 3 : 10;
      });
      if (isPerf) {
        puddleMat.roughness = 0.22;
        puddleMat.metallic = 0.35;
      } else {
        puddleMat.roughness = 0.03;
        puddleMat.metallic = 0.72;
      }
      staticWorldMats.forEach((m) => m.freeze());

      if (grassMergedMesh) {
        grassMergedMesh.isVisible = !isPerf;
      }
      if (isPerf) {
        ashParticles.stop();
        ashParticles.reset();
        scene.environmentTexture = null;
        scene.environmentIntensity = 0;
        bunkerLight.setEnabled(currentLightingPreset === 'night');
      } else {
        ashParticles.start();
        scene.environmentTexture = envCubeTex;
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

  const isOnDuckboard = (_x: number, _z: number): boolean => false;

  const raycast = (origin: Vector3, dir: Vector3, maxDist: number): number | null => {
    let bestT = maxDist;
    let hitFound = false;
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = dir.x;
    const dy = dir.y;
    const dz = dir.z;
    const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
    const invY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;
    const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;

    // 1. Fast slab AABB check against all static colliders (bunker, ruins, sandbags, trees, wire)
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i];
      const tx1 = (b.minX - ox) * invX;
      const tx2 = (b.maxX - ox) * invX;
      const ty1 = (b.minY - oy) * invY;
      const ty2 = (b.maxY - oy) * invY;
      const tz1 = (b.minZ - oz) * invZ;
      const tz2 = (b.maxZ - oz) * invZ;

      const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
      const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
      if (tmax >= Math.max(0.02, tmin) && tmin > 0.02 && tmin < bestT) {
        bestT = tmin;
        hitFound = true;
      }
    }

    // 2. Adaptive heightfield raymarch bounded strictly inside [-TERRAIN_HALF, TERRAIN_HALF] + O(1) outer ground plane
    const txA = (-TERRAIN_HALF - ox) * invX;
    const txB = (TERRAIN_HALF - ox) * invX;
    const tzA = (-TERRAIN_HALF - oz) * invZ;
    const tzB = (TERRAIN_HALF - oz) * invZ;
    const tBoxEnter = Math.max(Math.min(txA, txB), Math.min(tzA, tzB));
    const tBoxExit = Math.min(Math.max(txA, txB), Math.max(tzA, tzB));

    let terrainHit = false;
    if (tBoxExit >= 0.08 && tBoxEnter <= tBoxExit) {
      let t = Math.max(0.08, tBoxEnter);
      let prevT = t;
      const marchLimit = Math.min(bestT, tBoxExit);
      while (t < marchLimit) {
        const px = ox + dx * t;
        const py = oy + dy * t;
        const pz = oz + dz * t;
        if (py > 1.7 && dy >= 0) break;

        const gy = getGroundHeight(px, pz);
        const diff = py - gy;
        if (diff <= 0) {
          let lo = prevT;
          let hi = t;
          for (let iter = 0; iter < 5; iter++) {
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
            hitFound = true;
            terrainHit = true;
          }
          break;
        }
        prevT = t;
        t += Math.max(0.28, Math.min(1.15, diff * 0.65));
      }
    }

    if (!terrainHit && dy < -1e-5) {
      const tSkirt = (-0.05 - oy) / dy;
      if (tSkirt >= 0.08 && tSkirt < bestT) {
        const sx = ox + dx * tSkirt;
        const sz = oz + dz * tSkirt;
        if (Math.abs(sx) > TERRAIN_HALF || Math.abs(sz) > TERRAIN_HALF) {
          bestT = tSkirt;
          hitFound = true;
        }
      }
    }

    return hitFound ? bestT : null;
  };

  const raycastSurface = (
    origin: Vector3,
    dir: Vector3,
    maxDist: number,
    outHit: DebrisHit
  ): boolean => {
    let bestT = maxDist;
    let hitFound = false;
    let hitNx = 0;
    let hitNy = 1;
    let hitNz = 0;
    let hitSurface: DebrisSurfaceKind = 'mud';

    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = dir.x;
    const dy = dir.y;
    const dz = dir.z;
    const minT = 0.0002;

    // 1. Static AABB colliders (ruins, sandbags, bunker, tunnel walls/ceilings, trees)
    for (let i = 0; i < colliders.length; i++) {
      const meta = colliderMeta[i];
      if (meta?.skipDebris) continue;
      const b = colliders[i];

      let txMin: number;
      let txMax: number;
      if (Math.abs(dx) < 1e-8) {
        if (ox < b.minX || ox > b.maxX) continue;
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
        if (oy < b.minY || oy > b.maxY) continue;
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
        if (oz < b.minZ || oz > b.maxZ) continue;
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
        hitFound = true;
        hitSurface = meta ? meta.surface : 'brick';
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
    }

    // 2. Oriented duckboards, trench shoring posts, corrugated revetments & tunnel floor slabs
    for (let i = 0; i < debrisObbs.length; i++) {
      const ob = debrisObbs[i];
      const rx = ox - ob.cx;
      const rz = oz - ob.cz;
      const boundR = ob.halfW + ob.halfD + bestT + 0.15;
      if (rx * rx + rz * rz > boundR * boundR) continue;

      const lx = rx * ob.nx + rz * ob.nz;
      const ly = oy - ob.cy;
      const lz = rx * ob.dirX + rz * ob.dirZ;
      const ldx = dx * ob.nx + dz * ob.nz;
      const ldy = dy;
      const ldz = dx * ob.dirX + dz * ob.dirZ;

      let txMin: number;
      let txMax: number;
      if (Math.abs(ldx) < 1e-8) {
        if (lx < -ob.halfW || lx > ob.halfW) continue;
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
        if (ly < -ob.halfH || ly > ob.halfH) continue;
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
        if (lz < -ob.halfD || lz > ob.halfD) continue;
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
        hitFound = true;
        hitSurface = ob.surface;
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
            hitFound = true;
            hitNx = 0;
            hitNy = 1;
            hitNz = 0;
            hitSurface = 'puddle';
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
            hitFound = true;
            terrainHit = true;
            hitSurface = 'mud';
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
          hitFound = true;
          hitNx = 0;
          hitNy = 1;
          hitNz = 0;
          hitSurface = 'mud';
        }
      }
    }

    if (!hitFound) return false;
    outHit.dist = bestT;
    outHit.normal.set(hitNx, hitNy, hitNz);
    outHit.surface = hitSurface;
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

    for (let i = 0; i < colliders.length; i++) {
      const meta = colliderMeta[i];
      if (meta?.skipDebris) continue;
      const b = colliders[i];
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

    for (let i = 0; i < debrisObbs.length; i++) {
      const ob = debrisObbs[i];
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

  const getTunnelDarkness = (x: number, z: number, y?: number): number => {
    if (y !== undefined && y > -0.75) return 0;
    // Deep pitch-black doglegs & central chamber
    if (x >= 2.5 && x <= 4.7 && z >= -13.5 && z <= -4.7) return 1;
    if (x >= 4.4 && x <= 7.6 && ((z >= -6.9 && z <= -4.7) || (z >= -13.5 && z <= -11.3))) return 1;
    if (x >= 5.4 && x <= 7.6) {
      // Deep center of tunnel stays dark; entrance corridors ease smoothly from sunlit doorway -> dark dogleg
      if (z <= -5.15 && z >= -13.05) return 1;
      if (z > -5.15 && z < -1.85) return smoothstep(-1.85, -5.15, z);
      if (z < -13.05 && z > -16.35) return smoothstep(-16.35, -13.05, z);
    }
    return 0;
  };

  return {
    colliders,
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
    update(elapsedSec: number) {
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
      moonTex.dispose();
      moonMat.dispose();
      moonHaloTex.dispose();
      moonHaloMat.dispose();
      disposableNodes.forEach((m) => m.dispose());
    },
  };
}
