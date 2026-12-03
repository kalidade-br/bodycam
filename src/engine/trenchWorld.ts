import {
  AbstractMesh,
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  DynamicTexture,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  PointLight,
  RawCubeTexture,
  RenderTargetTexture,
  Scene,
  ShadowGenerator,
  Texture,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { detectTouchDevice, type LightingPreset } from '../types/bodycam';

export interface ColliderBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface TrenchWorld {
  colliders: ColliderBox[];
  getGroundHeight: (x: number, z: number) => number;
  raycast: (origin: Vector3, dir: Vector3, maxDist: number) => number | null;
  isOnDuckboard: (x: number, z: number) => boolean;
  addShadowCaster: (mesh: AbstractMesh) => void;
  removeShadowCaster: (mesh: AbstractMesh) => void;
  update: (elapsedSec: number) => void;
  applyLightingPreset: (preset: LightingPreset) => void;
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
const CELL_SIZE = IS_MOBILE ? 0.625 : 0.5; // 0.625m on mobile (36% fewer tris), 0.5m on desktop
const GRID_RES = Math.round((TERRAIN_HALF * 2) / CELL_SIZE); // 192 (mobile) or 240 (desktop) — both divisible by 4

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
  const n2 = Math.sin(x * 0.42 - z * 0.36) * 0.32;
  const n3 = Math.cos(x * 0.82 + z * 0.74) * 0.12;
  return n1 * 0.20 + n2 * 0.10 + n3 * 0.05;
}

const GROUND_TEXTURE_URL = '/assets/aistudio/file_000000002c08820e931e81109970b48a_c4ac40bf.png';

function createMudTexture(
  scene: Scene,
  isDisposed: () => boolean,
  isMobile: boolean
): { albedo: Texture; groundBump: DynamicTexture; propBump: DynamicTexture } {
  // Terrain is 120m x 120m; uploaded texture is 1672x941 (~16:9).
  // Tiling 34x60 (~3.5m x 2.0m per tile) preserves realistic rock, twig & bootprint scale.
  const uScale = 34;
  const vScale = 60;

  let albedo: Texture;
  let mobileAlbedoDyn: DynamicTexture | null = null;
  if (isMobile) {
    // Power-of-two 1024x512 texture with low anisotropy keeps mobile GPU bandwidth fast & mipmaps hardware-native
    mobileAlbedoDyn = new DynamicTexture('mudAlbedoTex', { width: 1024, height: 512 }, scene, true);
    const actx = mobileAlbedoDyn.getContext() as unknown as CanvasRenderingContext2D;
    actx.fillStyle = '#3c342c';
    actx.fillRect(0, 0, 1024, 512);
    mobileAlbedoDyn.update();
    albedo = mobileAlbedoDyn;
  } else {
    albedo = new Texture(GROUND_TEXTURE_URL, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
    albedo.name = 'mudAlbedoTex';
  }
  albedo.wrapU = Texture.MIRROR_ADDRESSMODE;
  albedo.wrapV = Texture.MIRROR_ADDRESSMODE;
  albedo.uScale = uScale;
  albedo.vScale = vScale;
  albedo.anisotropicFilteringLevel = isMobile ? 2 : 4;

  const bumpW = isMobile ? 256 : 512;
  const bumpH = isMobile ? 144 : 288;
  const groundBump = new DynamicTexture('groundMudNormalTex', { width: bumpW, height: bumpH }, scene, true);
  const gctx = groundBump.getContext() as unknown as CanvasRenderingContext2D;
  gctx.fillStyle = 'rgb(128, 128, 255)';
  gctx.fillRect(0, 0, bumpW, bumpH);
  groundBump.update();
  groundBump.wrapU = Texture.MIRROR_ADDRESSMODE;
  groundBump.wrapV = Texture.MIRROR_ADDRESSMODE;
  groundBump.uScale = uScale;
  groundBump.vScale = vScale;
  groundBump.anisotropicFilteringLevel = isMobile ? 2 : 4;

  // Derive tangent-space normal map from the ground photo luminance so rocks/bootprints catch light
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (isDisposed()) return;
    if (mobileAlbedoDyn) {
      const actx = mobileAlbedoDyn.getContext() as unknown as CanvasRenderingContext2D;
      actx.drawImage(img, 0, 0, 1024, 512);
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
    const strength = isMobile ? 2.1 : 2.6;
    const sampleL = (x: number, y: number) => {
      const cx = Math.max(0, Math.min(bumpW - 1, x));
      const cy = Math.max(0, Math.min(bumpH - 1, y));
      return lum[cy * bumpW + cx];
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
  };
  img.src = GROUND_TEXTURE_URL;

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

  return { albedo, groundBump, propBump };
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

export function buildTrenchWorld(scene: Scene): TrenchWorld {
  const colliders: ColliderBox[] = [];
  const disposableNodes: Mesh[] = [];
  const duckboardZones: Array<{ ax: number; az: number; bx: number; bz: number; halfWidth: number }> = [];
  let baseBunkerIntensity = 5;
  let worldDisposed = false;

  // Disable automatic pointer-move scene picking (prevents costly raycasts every mouse movement)
  scene.skipPointerMovePicking = true;
  scene.constantlyUpdateMeshUnderPointer = false;

  // 1. Lighting Rig + Procedural Overcast IBL Environment for realistic soldier PBR shading
  const hemiLight = new HemisphericLight('hemiFill', new Vector3(0.05, 1, -0.15), scene);
  const sunLight = new DirectionalLight('sunKey', new Vector3(-0.52, -0.76, 0.36).normalize(), scene);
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

  const shadowGen = new ShadowGenerator(IS_MOBILE ? 512 : 1024, sunLight);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = ShadowGenerator.QUALITY_LOW;
  shadowGen.bias = IS_MOBILE ? 0.0012 : 0.0007;
  shadowGen.normalBias = IS_MOBILE ? 0.022 : 0.016;
  const shadowMap = shadowGen.getShadowMap();
  if (shadowMap) {
    shadowMap.refreshRate = IS_MOBILE ? 3 : RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYTWOFRAMES;
  }
  sunLight.shadowMinZ = 4;
  sunLight.shadowMaxZ = 135;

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
  ];

  // Wide gentle trench exit slopes (so exiting to No Man's Land is 100% smooth)
  const ramps: RampCut[] = [
    { ax: -2.0, az: 16.5, bx: -3.0, bz: 22.5, halfWidth: 1.25, startY: -1.38, endY: 0.04 },
    { ax: 16.5, az: 20.5, bx: 14.5, bz: 25.5, halfWidth: 1.25, startY: -1.36, endY: 0.04 },
    { ax: -18, az: 4, bx: -22, bz: 10, halfWidth: 1.25, startY: -1.55, endY: 0.04 },
    { ax: 7, az: 41, bx: 7, bz: 35.0, halfWidth: 1.25, startY: -1.48, endY: 0.04 },
    { ax: 18, az: -18, bx: 23.5, bz: -18, halfWidth: 1.25, startY: -1.55, endY: 0.04 },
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

    let trenchCut = 0;
    let bermLift = 0;
    for (const seg of trenches) {
      const { dist } = distToSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      const inner = seg.halfWidth * 0.82;
      const wallOuter = seg.halfWidth + 0.62;
      if (dist < wallOuter + 1.5) {
        const cut = 1 - smoothstep(inner, wallOuter, dist);
        const targetDepth = seg.depth * cut;
        if (targetDepth > trenchCut) {
          trenchCut = targetDepth;
        }
        const berm = Math.exp(-Math.pow((dist - (wallOuter + 0.45)) / 0.6, 2)) * 0.34;
        if (berm > bermLift) {
          bermLift = berm;
        }
      }
    }

    if (trenchCut > 0.05) {
      h = h * (1 - Math.min(1, trenchCut / 1.05)) - trenchCut;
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

  // 3. Build 0.5m-Resolution Terrain Mesh split into 4x4 (16) Frustum-Culled Tiles + Seamless Normals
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

      const mudFactor = smoothstep(-1.35, 0.25, y);
      fullColors[idx * 4] = 0.54 + mudFactor * 0.42;
      fullColors[idx * 4 + 1] = 0.49 + mudFactor * 0.40;
      fullColors[idx * 4 + 2] = 0.44 + mudFactor * 0.36;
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

  const { albedo: mudAlbedo, groundBump, propBump: mudBump } = createMudTexture(
    scene,
    () => worldDisposed,
    IS_MOBILE
  );
  const terrainMat = new PBRMaterial('terrainMudMat', scene);
  terrainMat.albedoTexture = mudAlbedo;
  terrainMat.albedoColor = new Color3(1.16, 1.14, 1.12);
  terrainMat.bumpTexture = groundBump;
  terrainMat.bumpTexture.level = 0.65;
  terrainMat.metallic = 0.04;
  terrainMat.roughness = 0.78;

  const TILE_DIVS = 4;
  const TILE_CELLS = GRID_RES / TILE_DIVS; // 60 x 60 cells per tile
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
  colliders.push({ minX: -54, maxX: 54, minY: -5, maxY: 10, minZ: 52, maxZ: 58 });
  colliders.push({ minX: -54, maxX: 54, minY: -5, maxY: 10, minZ: -52, maxZ: -46 });
  colliders.push({ minX: 48, maxX: 54, minY: -5, maxY: 10, minZ: -52, maxZ: 56 });
  colliders.push({ minX: -54, maxX: -48, minY: -5, maxY: 10, minZ: -52, maxZ: 56 });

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
    colliders.push({
      minX: x - w / 2,
      maxX: x + w / 2,
      minY: yCenter - h / 2,
      maxY: yCenter + h / 2,
      minZ: z - d / 2,
      maxZ: z + d / 2,
    });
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

  // 4. Glossy Muddy Rainwater Puddles inside Deep Shell Craters (Merged single draw call)
  const puddleParts: Mesh[] = [];
  craters.forEach((c, idx) => {
    if (!c.hasPuddle) return;
    const centerY = getGroundHeight(c.x, c.z);
    const puddle = MeshBuilder.CreateDisc(
      `puddle_${idx}`,
      { radius: c.radius * 0.42, tessellation: 16 },
      scene
    );
    puddle.rotation.x = Math.PI / 2;
    puddle.position.set(c.x, centerY + 0.08, c.z);
    puddle.computeWorldMatrix(true);
    puddleParts.push(puddle);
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

  // 5. Duckboards, Flush Shoring Posts & Corrugated Revetment Walls (Merged into static draw calls)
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

  const duckboardParts: Mesh[] = [];
  const postParts: Mesh[] = [];
  const revetmentParts: Mesh[] = [];
  let dbIdx = 0;
  let postIdx = 0;
  let revIdx = 0;

  for (const seg of trenches) {
    if (!seg.hasDuckboard) continue;
    duckboardZones.push({
      ax: seg.ax,
      az: seg.az,
      bx: seg.bx,
      bz: seg.bz,
      halfWidth: seg.halfWidth * 0.58,
    });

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
      const hFront = getGroundHeight(px + dirX * 0.55, pz + dirZ * 0.55);
      const hBack = getGroundHeight(px - dirX * 0.55, pz - dirZ * 0.55);

      // Anchor duckboard plank flush to floor so trench path stays completely flat & unobstructed
      if (Math.abs(hFront - hBack) < 0.22) {
        const plank = MeshBuilder.CreateBox(
          `db_${dbIdx++}`,
          { width: 0.92, height: 0.05, depth: 1.36 },
          scene
        );
        plank.position.set(px, Math.min(hCenter, hFront, hBack) + 0.018, pz);
        plank.rotation.set(Math.atan2(hBack - hFront, 1.1), angle, 0);
        plank.computeWorldMatrix(true);
        duckboardParts.push(plank);
      }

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
        }
      }
    }
  }

  if (duckboardParts.length > 0) {
    const duckboardsMerged = Mesh.MergeMeshes(duckboardParts, true, true, undefined, false, false)!;
    duckboardsMerged.name = 'duckboardsMerged';
    duckboardsMerged.material = woodMat;
    duckboardsMerged.receiveShadows = true;
    duckboardsMerged.doNotSyncBoundingInfo = true;
    duckboardsMerged.freezeWorldMatrix();
    disposableNodes.push(duckboardsMerged);
  }
  if (postParts.length > 0) {
    const shoringPostsMerged = Mesh.MergeMeshes(postParts, true, true, undefined, false, false)!;
    shoringPostsMerged.name = 'shoringPostsMerged';
    shoringPostsMerged.material = woodMat;
    shoringPostsMerged.receiveShadows = true;
    shoringPostsMerged.doNotSyncBoundingInfo = true;
    shoringPostsMerged.freezeWorldMatrix();
    disposableNodes.push(shoringPostsMerged);
  }
  if (revetmentParts.length > 0) {
    const revetmentsMerged = Mesh.MergeMeshes(revetmentParts, true, true, undefined, false, false)!;
    revetmentsMerged.name = 'revetmentsMerged';
    revetmentsMerged.material = corrugatedMat;
    revetmentsMerged.receiveShadows = true;
    revetmentsMerged.doNotSyncBoundingInfo = true;
    revetmentsMerged.freezeWorldMatrix();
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
    colliders.push({
      minX: cl.x - 1.1,
      maxX: cl.x + 1.1,
      minY: baseY - 0.3,
      maxY: baseY + cl.rows * 0.21 + 0.1,
      minZ: cl.z - 0.45,
      maxZ: cl.z + 0.45,
    });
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
      shadowGen.addShadowCaster(tree, false);
    }

    colliders.push({
      minX: tx - 0.24 * scaleW,
      maxX: tx + 0.24 * scaleW,
      minY: ty - 0.5,
      maxY: ty + 4.0,
      minZ: tz - 0.24 * scaleW,
      maxZ: tz + 0.24 * scaleW,
    });
    placedTrees++;
  }

  // 11. Dry Dead Grass / Root Tufts along Trench Lips & Crater Rims (Merged single mesh, non-pickable)
  const grassParts: Mesh[] = [];
  let tuftIdx = 0;
  for (const seg of trenches) {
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
  if (grassParts.length > 0) {
    const grassMerged = Mesh.MergeMeshes(grassParts, true, true, undefined, false, false)!;
    grassMerged.name = 'dryGrassTuftsMerged';
    grassMerged.material = dryGrassMat;
    grassMerged.isPickable = false;
    grassMerged.receiveShadows = false;
    grassMerged.doNotSyncBoundingInfo = true;
    grassMerged.freezeWorldMatrix();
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

    colliders.push({
      minX: wp.x - 0.78,
      maxX: wp.x + 0.78,
      minY: wy - 0.3,
      maxY: wy + 0.88,
      minZ: wp.z - 0.48,
      maxZ: wp.z + 0.48,
    });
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

  // Freeze static prop & terrain materials once shaders are compiled
  scene.executeWhenReady(() => {
    [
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
    ].forEach((m) => m.freeze());
  });

  scene.fogMode = Scene.FOGMODE_EXP2;

  const applyLightingPreset = (preset: LightingPreset) => {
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
    } else {
      scene.clearColor = new Color4(0.025, 0.032, 0.045, 1.0);
      scene.fogColor = new Color3(0.025, 0.032, 0.045);
      scene.fogDensity = 0.034;
      hemiLight.intensity = 0.11;
      hemiLight.diffuse = new Color3(0.22, 0.28, 0.42);
      hemiLight.groundColor = new Color3(0.03, 0.03, 0.04);
      sunLight.intensity = 0.18;
      sunLight.diffuse = new Color3(0.40, 0.52, 0.76);
      sunLight.direction = new Vector3(0.35, -0.82, -0.45).normalize();
      scene.environmentIntensity = 0.08;
      baseBunkerIntensity = 16;
    }
  };

  applyLightingPreset('overcast');

  const isOnDuckboard = (x: number, z: number): boolean => {
    for (const dz of duckboardZones) {
      if (distToSegment(x, z, dz.ax, dz.az, dz.bx, dz.bz).dist <= dz.halfWidth) {
        return true;
      }
    }
    return false;
  };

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

    // 2. Adaptive heightfield raymarch + 5-step binary refinement
    let t = 0.08;
    let prevT = 0.08;
    while (t < bestT) {
      const px = ox + dx * t;
      const py = oy + dy * t;
      const pz = oz + dz * t;
      if (py > 1.7 && dy >= 0) break;

      if (Math.abs(px) > TERRAIN_HALF || Math.abs(pz) > TERRAIN_HALF) {
        if (dy < -1e-4) {
          const tSkirt = (-0.05 - oy) / dy;
          if (tSkirt >= prevT && tSkirt < bestT) {
            bestT = tSkirt;
            hitFound = true;
            break;
          }
        }
        prevT = t;
        t += 1.0;
        continue;
      }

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
        }
        break;
      }
      prevT = t;
      t += Math.max(0.28, Math.min(1.15, diff * 0.65));
    }

    return hitFound ? bestT : null;
  };

  return {
    colliders,
    getGroundHeight,
    raycast,
    isOnDuckboard,
    addShadowCaster(mesh: AbstractMesh) {
      shadowGen.addShadowCaster(mesh, false);
    },
    removeShadowCaster(mesh: AbstractMesh) {
      shadowGen.removeShadowCaster(mesh, false);
    },
    update(elapsedSec: number) {
      // Subtle eerie electrical bulb flicker inside the timber dugout bunker
      const flicker =
        1.0 +
        Math.sin(elapsedSec * 19.0) * 0.04 +
        Math.sin(elapsedSec * 47.0) * 0.03 +
        (Math.sin(elapsedSec * 3.1) > 0.96 ? -0.38 : 0.0);
      bunkerLight.intensity = Math.max(0.5, baseBunkerIntensity * flicker);
    },
    applyLightingPreset,
    dispose() {
      worldDisposed = true;
      ashParticles.dispose();
      shadowGen.dispose();
      envCubeTex.dispose();
      mudAlbedo.dispose();
      groundBump.dispose();
      mudBump.dispose();
      disposableNodes.forEach((m) => m.dispose());
    },
  };
}
