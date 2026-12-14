import {
  AbstractMesh,
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  DynamicTexture,
  HemisphericLight,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  RawCubeTexture,
  Scene,
  SceneLoader,
  ShadowGenerator,
  Texture,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression';
import '@babylonjs/loaders/glTF';
import { RegisterEXT_meshopt_compression } from '@babylonjs/loaders/glTF/2.0/Extensions/EXT_meshopt_compression';
import { RegisterGLTF2Loader } from '@babylonjs/loaders/glTF/2.0/glTFLoader';
import { RegisterGLTFFileLoader } from '@babylonjs/loaders/glTF/glTFFileLoader';
import {
  detectTouchDevice,
  getPublicAssetCandidates,
  resolvePublicAssetUrl,
  type GraphicsQuality,
  type LightingPreset,
  type ShadowQuality,
  type WeaponId,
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

const IS_MOBILE = detectTouchDevice();

// Raw favela.glb bounds: X [-0.459, +0.460], Y [-0.194374, +0.193916], Z [-0.492, +0.493]
// Scaled by 68m -> ~62.5m x 67m neighborhood with 2.7m-3.4m per house story.
const FAVELA_SCALE = 68;
const FAVELA_RAW_MIN_Y = -0.194374;

// Playable perimeter inside the iron perimeter barriers
const PLAYABLE_HALF_X = 32.0;
const PLAYABLE_HALF_Z = 33.4;

// Fast baked heightfield grid (covers [-40, +40] at 0.50m cell size -> 160x160 = 25,600 cells)
const TERRAIN_HALF = 40;
const CELL_SIZE = 0.5;
const GRID_RES = 160;
const GRID_STRIDE = GRID_RES + 1;

// Note: Babylon's default LH scene glTF loader mirrors X -> -X across __root__.
// These world coordinates match (worldX = -rawX * 68, worldZ = rawZ * 68) verified 2.5x2.5m flat spots!
export const FAVELA_DEATHMATCH_SPAWNS: Array<{ x: number; z: number; yaw: number }> = [
  { x: -24.25, z: 8.25, yaw: 1.9 },      // Lower street South-West (world)
  { x: -25.25, z: -19.75, yaw: 0.81 },   // Lower street North-West (world)
  { x: -27.75, z: 0.25, yaw: 1.58 },     // Lower main avenue West
  { x: -18.25, z: -28.25, yaw: 0.58 },   // North avenue corner
  { x: -14.75, z: 15.75, yaw: 2.39 },    // Mid alley South
  { x: -13.25, z: -14.75, yaw: 0.73 },   // Mid alley North
  { x: -4.75, z: -6.75, yaw: 0.61 },     // Central steps mid
  { x: -1.75, z: 17.75, yaw: 3.04 },     // Mid-upper terrace South
  { x: 7.25, z: -28.75, yaw: -0.25 },    // Upper terrace North
  { x: 9.25, z: -9.75, yaw: -0.76 },     // Upper plaza center
  { x: 9.75, z: 12.25, yaw: -2.47 },     // Upper plaza South
  { x: 17.75, z: -17.75, yaw: -0.79 },   // Hilltop terrace North-East
];

interface TaggedBox {
  box: ColliderBox;
  surface: DebrisSurfaceKind;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hash2D(x: number, y: number, seed = 13.7): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise2D(x: number, y: number, seed = 13.7): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbm2D(x: number, y: number, octaves = 4, seed = 13.7): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += smoothNoise2D(x * freq, y * freq, seed + i * 19.3) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return val / Math.max(0.001, norm);
}

function createProceduralEnvCubeTexture(scene: Scene): RawCubeTexture {
  const size = 32;
  const faceBuffers: ArrayBufferView[] = [];
  const faceDirs: Array<(u: number, v: number) => [number, number, number]> = [
    (u, v) => [1, -v, -u],
    (u, v) => [-1, -v, u],
    (u, v) => [u, 1, v],
    (u, v) => [u, -1, -v],
    (u, v) => [u, -v, 1],
    (u, v) => [-u, -v, -1],
  ];
  const sunDir = new Vector3(-0.46, 0.72, -0.52).normalize();
  for (let f = 0; f < 6; f++) {
    const data = new Uint8Array(size * size * 4);
    const dirFn = faceDirs[f];
    for (let y = 0; y < size; y++) {
      const v = (y / (size - 1)) * 2 - 1;
      for (let x = 0; x < size; x++) {
        const u = (x / (size - 1)) * 2 - 1;
        const [dx, dy, dz] = dirFn(u, v);
        const len = Math.hypot(dx, dy, dz) || 1;
        const nx = dx / len;
        const ny = dy / len;
        const nz = dz / len;
        const skyBlend = Math.max(0, Math.min(1, ny * 0.5 + 0.5));
        const sunAmt = Math.pow(Math.max(0, nx * sunDir.x + ny * sunDir.y + nz * sunDir.z), 10);
        let r = 82 + skyBlend * 116 + sunAmt * 55;
        let g = 74 + skyBlend * 124 + sunAmt * 48;
        let b = 64 + skyBlend * 138 + sunAmt * 32;
        if (ny < 0) {
          const groundFade = Math.min(1, -ny * 1.8);
          r = r * (1 - groundFade) + 56 * groundFade;
          g = g * (1 - groundFade) + 50 * groundFade;
          b = b * (1 - groundFade) + 46 * groundFade;
        }
        const idx = (y * size + x) * 4;
        data[idx] = Math.min(255, Math.max(0, Math.round(r)));
        data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
        data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
        data[idx + 3] = 255;
      }
    }
    faceBuffers.push(data);
  }
  const tex = new RawCubeTexture(
    scene,
    faceBuffers,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    Constants.TEXTURETYPE_UNSIGNED_BYTE,
    false,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = 'favelaEnvCube';
  return tex;
}

function createFavelaDetailMaps(scene: Scene) {
  // 1. Concrete / Plaster / Brick micro-detail texture for favela.glb detailMap
  const detailTex = new DynamicTexture('favelaMicroDetailTex', 256, scene, true);
  const dCtx = detailTex.getContext() as unknown as CanvasRenderingContext2D;
  const img = dCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const coarse = fbm2D(x * 0.08, y * 0.08, 3, 21.3);
      const fine = hash2D(x, y, 71.1);
      // Subtle masonry / plaster block grid
      const row = Math.floor(y / 32);
      const colShift = (row % 2) * 32;
      const mortarY = y % 32 < 2 ? 0.86 : 1.0;
      const mortarX = (x + colShift) % 64 < 2 ? 0.88 : 1.0;
      const v = Math.round(clamp((0.76 + coarse * 0.28 + (fine - 0.5) * 0.14) * mortarX * mortarY * 255, 80, 255));
      const idx = (y * 256 + x) * 4;
      img.data[idx] = v;
      img.data[idx + 1] = v;
      img.data[idx + 2] = v;
      img.data[idx + 3] = 255;
    }
  }
  dCtx.putImageData(img, 0, 0);
  detailTex.update();
  detailTex.wrapU = Texture.WRAP_ADDRESSMODE;
  detailTex.wrapV = Texture.WRAP_ADDRESSMODE;
  detailTex.uScale = 28;
  detailTex.vScale = 28;

  // 2. Weathered Asphalt Street Texture + Bump
  const asphaltTex = new DynamicTexture('favelaAsphaltTex', 256, scene, true);
  const asphaltBump = new DynamicTexture('favelaAsphaltBump', 256, scene, true);
  const aCtx = asphaltTex.getContext() as unknown as CanvasRenderingContext2D;
  const abCtx = asphaltBump.getContext() as unknown as CanvasRenderingContext2D;
  const aImg = aCtx.createImageData(256, 256);
  const abImg = abCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const macro = fbm2D(x * 0.05, y * 0.05, 3, 9.2);
      const grit = hash2D(x, y, 44.8);
      const crack = Math.abs(fbm2D(x * 0.11, y * 0.11, 3, 52.1) - 0.5) < 0.024 ? 0.68 : 1.0;
      const lum = (42 + macro * 26 + (grit - 0.5) * 20) * crack;
      const bump = clamp(128 + (grit - 0.5) * 85 - (1 - crack) * 70, 0, 255);
      const idx = (y * 256 + x) * 4;
      aImg.data[idx] = clamp(lum * 1.02, 16, 120);
      aImg.data[idx + 1] = clamp(lum * 1.01, 16, 120);
      aImg.data[idx + 2] = clamp(lum * 1.04, 18, 125);
      aImg.data[idx + 3] = 255;
      abImg.data[idx] = bump;
      abImg.data[idx + 1] = bump;
      abImg.data[idx + 2] = bump;
      abImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  abCtx.putImageData(abImg, 0, 0);
  asphaltTex.update();
  asphaltBump.update();
  asphaltTex.wrapU = asphaltTex.wrapV = Texture.WRAP_ADDRESSMODE;
  asphaltBump.wrapU = asphaltBump.wrapV = Texture.WRAP_ADDRESSMODE;
  asphaltTex.uScale = asphaltTex.vScale = 18;
  asphaltBump.uScale = asphaltBump.vScale = 18;

  // 3. Exposed Terracotta Brick ("Tijolo Baiano") Texture + Bump
  const brickTex = new DynamicTexture('favelaBrickTex', 256, scene, true);
  const brickBump = new DynamicTexture('favelaBrickBump', 256, scene, true);
  const bCtx = brickTex.getContext() as unknown as CanvasRenderingContext2D;
  const bbCtx = brickBump.getContext() as unknown as CanvasRenderingContext2D;
  const bImg = bCtx.createImageData(256, 256);
  const bbImg = bbCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const row = Math.floor(y / 24);
      const rx = (x + (row % 2) * 32) % 64;
      const ry = y % 24;
      const isMortar = ry < 3 || rx < 3;
      const grain = fbm2D(x * 0.14, y * 0.14, 3, 19.7);
      const cellSeed = hash2D(Math.floor((x + (row % 2) * 32) / 64), row, 5.1);
      const idx = (y * 256 + x) * 4;
      if (isMortar) {
        const m = 115 + grain * 30;
        bImg.data[idx] = m;
        bImg.data[idx + 1] = m - 4;
        bImg.data[idx + 2] = m - 9;
        bImg.data[idx + 3] = 255;
        bbImg.data[idx] = bbImg.data[idx + 1] = bbImg.data[idx + 2] = 70;
        bbImg.data[idx + 3] = 255;
      } else {
        const tone = 0.82 + cellSeed * 0.28 + (grain - 0.5) * 0.18;
        bImg.data[idx] = clamp(152 * tone, 40, 230);
        bImg.data[idx + 1] = clamp(74 * tone, 25, 140);
        bImg.data[idx + 2] = clamp(50 * tone, 18, 105);
        bImg.data[idx + 3] = 255;
        const bv = clamp(150 + grain * 60, 80, 240);
        bbImg.data[idx] = bbImg.data[idx + 1] = bbImg.data[idx + 2] = bv;
        bbImg.data[idx + 3] = 255;
      }
    }
  }
  bCtx.putImageData(bImg, 0, 0);
  bbCtx.putImageData(bbImg, 0, 0);
  brickTex.update();
  brickBump.update();
  brickTex.wrapU = brickTex.wrapV = Texture.WRAP_ADDRESSMODE;
  brickBump.wrapU = brickBump.wrapV = Texture.WRAP_ADDRESSMODE;

  // 4. Corrugated Rusted Iron Barrier Texture + Bump
  const ironTex = new DynamicTexture('favelaIronTex', 256, scene, true);
  const ironBump = new DynamicTexture('favelaIronBump', 256, scene, true);
  const iCtx = ironTex.getContext() as unknown as CanvasRenderingContext2D;
  const ibCtx = ironBump.getContext() as unknown as CanvasRenderingContext2D;
  const iImg = iCtx.createImageData(256, 256);
  const ibImg = ibCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    const wave = Math.sin((y / 256) * Math.PI * 16) * 0.5 + 0.5;
    for (let x = 0; x < 256; x++) {
      const rust = fbm2D(x * 0.09, y * 0.09, 4, 83.4);
      const streak = fbm2D(x * 0.22, y * 0.03, 2, 17.2);
      const isRust = rust * 0.65 + streak * 0.35 > 0.56;
      const base = 54 + wave * 34 + (hash2D(x, y, 12.1) - 0.5) * 14;
      const idx = (y * 256 + x) * 4;
      if (isRust) {
        iImg.data[idx] = clamp(base * 1.45 + 32, 30, 170);
        iImg.data[idx + 1] = clamp(base * 0.85 + 8, 20, 110);
        iImg.data[idx + 2] = clamp(base * 0.55, 14, 80);
      } else {
        iImg.data[idx] = clamp(base * 0.92, 22, 130);
        iImg.data[idx + 1] = clamp(base * 0.97, 24, 136);
        iImg.data[idx + 2] = clamp(base * 1.04, 28, 144);
      }
      iImg.data[idx + 3] = 255;
      const bv = clamp(85 + wave * 120 + (rust - 0.5) * 35, 10, 250);
      ibImg.data[idx] = ibImg.data[idx + 1] = ibImg.data[idx + 2] = bv;
      ibImg.data[idx + 3] = 255;
    }
  }
  iCtx.putImageData(iImg, 0, 0);
  ibCtx.putImageData(ibImg, 0, 0);
  ironTex.update();
  ironBump.update();
  ironTex.wrapU = ironTex.wrapV = Texture.WRAP_ADDRESSMODE;
  ironBump.wrapU = ironBump.wrapV = Texture.WRAP_ADDRESSMODE;

  // 5. Hazard Yellow/Black Roadblock Barrier Texture
  const hazardTex = new DynamicTexture('favelaHazardTex', 256, scene, true);
  const hCtx = hazardTex.getContext();
  hCtx.fillStyle = '#eab308';
  hCtx.fillRect(0, 0, 256, 256);
  hCtx.fillStyle = '#18181b';
  for (let i = -256; i < 512; i += 48) {
    hCtx.beginPath();
    hCtx.moveTo(i, 0);
    hCtx.lineTo(i + 24, 0);
    hCtx.lineTo(i - 104, 256);
    hCtx.lineTo(i - 128, 256);
    hCtx.closePath();
    hCtx.fill();
  }
  // Scratches & dirt grime
  for (let k = 0; k < 220; k++) {
    const gx = hash2D(k, 1, 9.1) * 256;
    const gy = hash2D(k, 2, 19.7) * 256;
    hCtx.fillStyle = k % 2 === 0 ? 'rgba(30,24,18,0.22)' : 'rgba(210,210,210,0.12)';
    hCtx.fillRect(gx, gy, 3 + hash2D(k, 3, 2.1) * 14, 2);
  }
  hazardTex.update();

  // 6. Weathered Concrete Texture
  const concreteTex = new DynamicTexture('favelaConcreteTex', 256, scene, true);
  const cCtx = concreteTex.getContext() as unknown as CanvasRenderingContext2D;
  const cImg = cCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const m = fbm2D(x * 0.06, y * 0.06, 4, 31.4);
      const g = hash2D(x, y, 88.2);
      const v = clamp(122 + (m - 0.5) * 65 + (g - 0.5) * 18, 55, 195);
      const idx = (y * 256 + x) * 4;
      cImg.data[idx] = v;
      cImg.data[idx + 1] = v * 0.98;
      cImg.data[idx + 2] = v * 0.94;
      cImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  concreteTex.update();
  concreteTex.wrapU = concreteTex.wrapV = Texture.WRAP_ADDRESSMODE;

  // 7. Wood Crate / Plank Texture
  const woodTex = new DynamicTexture('favelaWoodTex', 256, scene, true);
  const wCtx = woodTex.getContext() as unknown as CanvasRenderingContext2D;
  const wImg = wCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    const seam = y % 42 < 2 ? 0.52 : 1.0;
    const plankShift = Math.floor(y / 42) * 17.3;
    for (let x = 0; x < 256; x++) {
      const grain = fbm2D(x * 0.03 + plankShift, y * 0.35, 3, 61.5);
      const tone = (0.72 + grain * 0.38) * seam;
      const idx = (y * 256 + x) * 4;
      wImg.data[idx] = clamp(138 * tone, 30, 210);
      wImg.data[idx + 1] = clamp(98 * tone, 22, 160);
      wImg.data[idx + 2] = clamp(62 * tone, 14, 115);
      wImg.data[idx + 3] = 255;
    }
  }
  wCtx.putImageData(wImg, 0, 0);
  woodTex.update();
  woodTex.wrapU = woodTex.wrapV = Texture.WRAP_ADDRESSMODE;

  return {
    detailTex,
    asphaltTex,
    asphaltBump,
    brickTex,
    brickBump,
    ironTex,
    ironBump,
    hazardTex,
    concreteTex,
    woodTex,
  };
}

export function buildFavelaWorld(scene: Scene): TrenchWorld {
  RegisterGLTFFileLoader();
  RegisterGLTF2Loader();
  RegisterEXT_meshopt_compression();
  MeshoptCompression.Configuration.decoder.url = resolvePublicAssetUrl('/vendor/meshopt_decoder.js');

  const envCubeTex = createProceduralEnvCubeTexture(scene);
  scene.environmentTexture = envCubeTex;
  scene.environmentIntensity = 0.65;

  const hemiLight = new HemisphericLight('favelaHemi', new Vector3(0, 1, 0), scene);
  hemiLight.intensity = 0.72;
  hemiLight.diffuse = new Color3(0.95, 0.96, 1.0);
  hemiLight.groundColor = new Color3(0.36, 0.30, 0.25);

  const sunLight = new DirectionalLight(
    'favelaSun',
    new Vector3(0.45, -0.78, 0.42).normalize(),
    scene
  );
  sunLight.position = sunLight.direction.scale(-90);
  sunLight.intensity = 2.65;
  sunLight.diffuse = new Color3(1.0, 0.95, 0.86);
  sunLight.shadowMinZ = 10;
  sunLight.shadowMaxZ = 195;

  let shadowGen = new ShadowGenerator(IS_MOBILE ? 1024 : 2048, sunLight);
  shadowGen.usePercentageCloserFiltering = !IS_MOBILE;
  shadowGen.bias = 0.00065;
  shadowGen.normalBias = 0.018;

  const shadowCasters: AbstractMesh[] = [];
  const registerShadowCaster = (mesh: AbstractMesh) => {
    if (!shadowCasters.includes(mesh)) {
      shadowCasters.push(mesh);
      shadowGen.addShadowCaster(mesh, false);
    }
  };

  // Sky dome for realistic Rio-style sunny / overcast / dusk sky
  const skyDome = MeshBuilder.CreateSphere(
    'favelaSkyDome',
    { diameter: 420, segments: 24 },
    scene
  );
  skyDome.isPickable = false;
  skyDome.infiniteDistance = true;
  const skyTex = new DynamicTexture('favelaSkyTex', { width: 512, height: 256 }, scene, false);
  const skyCtx = skyTex.getContext() as unknown as CanvasRenderingContext2D;
  const skyGrad = skyCtx.createLinearGradient(0, 0, 0, 256);
  skyGrad.addColorStop(0.0, '#2e5d96');
  skyGrad.addColorStop(0.48, '#6fa0cb');
  skyGrad.addColorStop(0.84, '#bdd0dd');
  skyGrad.addColorStop(1.0, '#d8d6cc');
  skyCtx.fillStyle = skyGrad;
  skyCtx.fillRect(0, 0, 512, 256);
  for (let c = 0; c < 42; c++) {
    const cx = hash2D(c, 1, 7.2) * 512;
    const cy = 22 + hash2D(c, 2, 11.9) * 110;
    const cw = 36 + hash2D(c, 3, 19.3) * 85;
    const ch = 10 + hash2D(c, 4, 29.7) * 20;
    const g = skyCtx.createRadialGradient(cx, cy, 2, cx, cy, cw * 0.55);
    g.addColorStop(0, 'rgba(255,252,248,0.62)');
    g.addColorStop(1, 'rgba(255,252,248,0)');
    skyCtx.fillStyle = g;
    skyCtx.beginPath();
    skyCtx.ellipse(cx, cy, cw * 0.55, ch * 0.55, 0, 0, Math.PI * 2);
    skyCtx.fill();
  }
  skyTex.update();
  const skyMat = new PBRMaterial('favelaSkyMat', scene);
  skyMat.albedoTexture = skyTex;
  skyMat.emissiveTexture = skyTex;
  skyMat.emissiveColor = new Color3(0.95, 0.96, 1.0);
  skyMat.disableLighting = true;
  skyMat.backFaceCulling = false;
  skyMat.roughness = 1.0;
  skyDome.material = skyMat;

  const textures = createFavelaDetailMaps(scene);
  const disposableNodes: Array<{ dispose: () => void }> = [skyDome, skyMat, skyTex];
  const staticWorldMats: PBRMaterial[] = [];
  const savedBumpTextures = new Map<PBRMaterial, Texture | null>();

  const heights = new Float32Array(GRID_STRIDE * GRID_STRIDE).fill(0);
  const surfaceKindGrid = new Uint8Array(GRID_STRIDE * GRID_STRIDE); // 0=concrete/asphalt, 1=brick, 2=mud
  const colliders: ColliderBox[] = [];
  const taggedBoxes: TaggedBox[] = [];
  const streetLights: PointLight[] = [];
  let favelaMainMesh: Mesh | null = null;
  let favelaMainMat: PBRMaterial | null = null;

  const addBoxCollider = (
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    surface: DebrisSurfaceKind
  ) => {
    const box: ColliderBox = { minX, maxX, minY, maxY, minZ, maxZ };
    colliders.push(box);
    taggedBoxes.push({ box, surface });
  };

  const addBoxVisual = (
    name: string,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    mat: PBRMaterial,
    surface: DebrisSurfaceKind,
    castShadow = true,
    registerCollider = true
  ) => {
    const mesh = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    mesh.position.set(cx, cy, cz);
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    mesh.freezeWorldMatrix();
    if (castShadow) registerShadowCaster(mesh);
    disposableNodes.push(mesh);
    if (registerCollider) {
      addBoxCollider(
        cx - w * 0.5,
        cx + w * 0.5,
        cy - h * 0.5,
        cy + h * 0.5,
        cz - d * 0.5,
        cz + d * 0.5,
        surface
      );
    }
    return mesh;
  };

  // Materials for perimeter street, iron barriers & completed favela props
  const asphaltMat = new PBRMaterial('favelaAsphaltMat', scene);
  asphaltMat.albedoTexture = textures.asphaltTex;
  asphaltMat.bumpTexture = textures.asphaltBump;
  asphaltMat.bumpTexture.level = 0.72;
  asphaltMat.metallic = 0.04;
  asphaltMat.roughness = 0.90;
  staticWorldMats.push(asphaltMat);
  savedBumpTextures.set(asphaltMat, textures.asphaltBump);

  const ironMat = new PBRMaterial('favelaIronMat', scene);
  ironMat.albedoTexture = textures.ironTex;
  ironMat.bumpTexture = textures.ironBump;
  ironMat.bumpTexture.level = 0.85;
  ironMat.metallic = 0.82;
  ironMat.roughness = 0.48;
  staticWorldMats.push(ironMat);
  savedBumpTextures.set(ironMat, textures.ironBump);

  const ironPostMat = new PBRMaterial('favelaIronPostMat', scene);
  ironPostMat.albedoColor = new Color3(0.20, 0.22, 0.25);
  ironPostMat.bumpTexture = textures.ironBump;
  ironPostMat.bumpTexture.level = 0.55;
  ironPostMat.metallic = 0.86;
  ironPostMat.roughness = 0.44;
  staticWorldMats.push(ironPostMat);
  savedBumpTextures.set(ironPostMat, textures.ironBump);

  const hazardMat = new PBRMaterial('favelaHazardMat', scene);
  hazardMat.albedoTexture = textures.hazardTex;
  hazardMat.bumpTexture = textures.ironBump;
  hazardMat.bumpTexture.level = 0.4;
  hazardMat.metallic = 0.45;
  hazardMat.roughness = 0.58;
  staticWorldMats.push(hazardMat);
  savedBumpTextures.set(hazardMat, textures.ironBump);

  const brickMat = new PBRMaterial('favelaBrickMat', scene);
  brickMat.albedoTexture = textures.brickTex;
  brickMat.bumpTexture = textures.brickBump;
  brickMat.bumpTexture.level = 0.92;
  brickMat.metallic = 0.03;
  brickMat.roughness = 0.91;
  staticWorldMats.push(brickMat);
  savedBumpTextures.set(brickMat, textures.brickBump);

  const concreteMat = new PBRMaterial('favelaConcreteMat', scene);
  concreteMat.albedoTexture = textures.concreteTex;
  concreteMat.bumpTexture = textures.asphaltBump;
  concreteMat.bumpTexture.level = 0.55;
  concreteMat.metallic = 0.03;
  concreteMat.roughness = 0.89;
  staticWorldMats.push(concreteMat);
  savedBumpTextures.set(concreteMat, textures.asphaltBump);

  const woodMat = new PBRMaterial('favelaWoodMat', scene);
  woodMat.albedoTexture = textures.woodTex;
  woodMat.metallic = 0.02;
  woodMat.roughness = 0.86;
  staticWorldMats.push(woodMat);
  savedBumpTextures.set(woodMat, null);

  const waterTankMat = new PBRMaterial('favelaWaterTankMat', scene);
  waterTankMat.albedoColor = new Color3(0.08, 0.42, 0.78);
  waterTankMat.metallic = 0.08;
  waterTankMat.roughness = 0.46;
  staticWorldMats.push(waterTankMat);

  const lampGlowMat = new PBRMaterial('favelaLampGlowMat', scene);
  lampGlowMat.albedoColor = new Color3(1.0, 0.88, 0.68);
  lampGlowMat.emissiveColor = new Color3(0.25, 0.20, 0.12);
  lampGlowMat.roughness = 0.35;

  disposableNodes.push(
    asphaltMat,
    ironMat,
    ironPostMat,
    hazardMat,
    brickMat,
    concreteMat,
    woodMat,
    waterTankMat,
    lampGlowMat,
    textures.detailTex,
    textures.asphaltTex,
    textures.asphaltBump,
    textures.brickTex,
    textures.brickBump,
    textures.ironTex,
    textures.ironBump,
    textures.hazardTex,
    textures.concreteTex,
    textures.woodTex
  );

  // Surrounding asphalt street apron around the entire Favela footprint
  const outerGround = MeshBuilder.CreateGround(
    'favelaOuterGround',
    { width: 130, height: 130, subdivisions: 2 },
    scene
  );
  outerGround.position.set(0, -0.02, 0);
  outerGround.material = asphaltMat;
  outerGround.receiveShadows = true;
  outerGround.isPickable = false;
  outerGround.freezeWorldMatrix();
  disposableNodes.push(outerGround);

  // Helper: sample heightfield bilinearly
  const sampleHeightAt = (x: number, z: number): number => {
    const gx = clamp((x + TERRAIN_HALF) / CELL_SIZE, 0, GRID_RES);
    const gz = clamp((z + TERRAIN_HALF) / CELL_SIZE, 0, GRID_RES);
    const ix = Math.min(GRID_RES - 1, Math.floor(gx));
    const iz = Math.min(GRID_RES - 1, Math.floor(gz));
    const fx = gx - ix;
    const fz = gz - iz;
    const h00 = heights[iz * GRID_STRIDE + ix];
    const h10 = heights[iz * GRID_STRIDE + ix + 1];
    const h01 = heights[(iz + 1) * GRID_STRIDE + ix];
    const h11 = heights[(iz + 1) * GRID_STRIDE + ix + 1];
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  };

  const getGroundHeight = (x: number, z: number): number => {
    const clampedX = clamp(x, -PLAYABLE_HALF_X + 0.4, PLAYABLE_HALF_X - 0.4);
    const clampedZ = clamp(z, -PLAYABLE_HALF_Z + 0.4, PLAYABLE_HALF_Z - 0.4);
    return sampleHeightAt(clampedX, clampedZ);
  };

  // Build continuous industrial Iron Perimeter Barriers ("Barreira de Ferro") around the Favela
  const buildIronPerimeterBarrierSegment = (
    id: string,
    ax: number,
    az: number,
    bx: number,
    bz: number,
    height = 4.2,
    useHazardGate = false,
    baseYSample = 0
  ) => {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) return;
    const cx = (ax + bx) * 0.5;
    const cz = (az + bz) * 0.5;
    const yaw = Math.atan2(dx, dz);

    const parent = new TransformNode(`ironBarrier_${id}`, scene);
    parent.position.set(cx, baseYSample, cz);
    parent.rotation.y = yaw;
    disposableNodes.push(parent);

    // Lower solid corrugated iron kickplate (stops crouch/prone peeking out)
    const kickH = 1.28;
    const kickPlate = MeshBuilder.CreateBox(
      `ironKick_${id}`,
      { width: 0.14, height: kickH, depth: len },
      scene
    );
    kickPlate.position.set(0, kickH * 0.5, 0);
    kickPlate.material = useHazardGate ? hazardMat : ironMat;
    kickPlate.parent = parent;
    kickPlate.receiveShadows = true;
    kickPlate.isPickable = false;
    registerShadowCaster(kickPlate);
    disposableNodes.push(kickPlate);

    // Top & mid horizontal steel rails
    for (const ry of [1.32, height * 0.64, height - 0.12]) {
      const rail = MeshBuilder.CreateBox(
        `ironRail_${id}_${ry.toFixed(1)}`,
        { width: 0.12, height: 0.1, depth: len },
        scene
      );
      rail.position.set(0, ry, 0);
      rail.material = ironPostMat;
      rail.parent = parent;
      rail.isPickable = false;
      disposableNodes.push(rail);
    }

    // Heavy iron H-posts every ~3.4m
    const postCount = Math.max(2, Math.round(len / 3.4) + 1);
    for (let i = 0; i < postCount; i++) {
      const t = postCount === 1 ? 0.5 : i / (postCount - 1);
      const pz = (t - 0.5) * len;
      const post = MeshBuilder.CreateBox(
        `ironPost_${id}_${i}`,
        { width: 0.22, height: height + 0.35, depth: 0.22 },
        scene
      );
      post.position.set(0, (height + 0.35) * 0.5 - 0.2, pz);
      post.material = ironPostMat;
      post.parent = parent;
      post.isPickable = false;
      registerShadowCaster(post);
      disposableNodes.push(post);
    }

    // Vertical iron jail bars every 0.42m above the corrugated lower wall
    const barCount = Math.max(2, Math.floor(len / 0.42));
    const barH = height - kickH;
    const barTemplate = MeshBuilder.CreateBox(
      `ironBar_${id}`,
      { width: 0.045, height: barH, depth: 0.045 },
      scene
    );
    barTemplate.material = ironPostMat;
    barTemplate.isPickable = false;
    barTemplate.isVisible = false;
    disposableNodes.push(barTemplate);

    for (let b = 0; b <= barCount; b++) {
      const pz = -len * 0.5 + (b / Math.max(1, barCount)) * len;
      const bar = barTemplate.createInstance(`ironBarInst_${id}_${b}`);
      bar.position.set(0, kickH + barH * 0.5, pz);
      bar.parent = parent;
      bar.isPickable = false;
      disposableNodes.push(bar);
    }

    // Solid world-space ColliderBox along axis-aligned boundary
    const halfThick = 0.48;
    const minX = Math.min(ax, bx) - halfThick;
    const maxX = Math.max(ax, bx) + halfThick;
    const minZ = Math.min(az, bz) - halfThick;
    const maxZ = Math.max(az, bz) + halfThick;
    addBoxCollider(minX, maxX, baseYSample - 1.5, baseYSample + height + 2.5, minZ, maxZ, 'metal');
  };

  // Build street props & completed environmental textures after heightfield is baked
  const buildCompletedFavelaProps = () => {
    // 1. Continuous Iron Perimeter Barriers ("barreira de ferro") around all 4 sides
    // West avenue edge (ground level ~0m) - segmented with hazard roadblocks at main road entries
    buildIronPerimeterBarrierSegment('west_north', -PLAYABLE_HALF_X, -PLAYABLE_HALF_Z, -PLAYABLE_HALF_X, -14, 4.4, false, 0);
    buildIronPerimeterBarrierSegment('west_gate_n', -PLAYABLE_HALF_X, -14, -PLAYABLE_HALF_X, -5, 4.4, true, 0);
    buildIronPerimeterBarrierSegment('west_mid', -PLAYABLE_HALF_X, -5, -PLAYABLE_HALF_X, 9, 4.4, false, 0);
    buildIronPerimeterBarrierSegment('west_gate_s', -PLAYABLE_HALF_X, 9, -PLAYABLE_HALF_X, 18, 4.4, true, 0);
    buildIronPerimeterBarrierSegment('west_south', -PLAYABLE_HALF_X, 18, -PLAYABLE_HALF_X, PLAYABLE_HALF_Z, 4.4, false, 0);

    // North perimeter (climbs from West 0m up to East 17m -> raise barriers to follow terrain!)
    const northSegs = 6;
    for (let i = 0; i < northSegs; i++) {
      const x1 = -PLAYABLE_HALF_X + (i / northSegs) * (PLAYABLE_HALF_X * 2);
      const x2 = -PLAYABLE_HALF_X + ((i + 1) / northSegs) * (PLAYABLE_HALF_X * 2);
      const yMid = Math.max(0, Math.min(sampleHeightAt(x1, -PLAYABLE_HALF_Z + 1.2), sampleHeightAt(x2, -PLAYABLE_HALF_Z + 1.2)));
      const yTop = Math.max(sampleHeightAt(x1, -PLAYABLE_HALF_Z + 1.2), sampleHeightAt(x2, -PLAYABLE_HALF_Z + 1.2));
      buildIronPerimeterBarrierSegment(
        `north_${i}`,
        x1,
        -PLAYABLE_HALF_Z,
        x2,
        -PLAYABLE_HALF_Z,
        Math.max(4.4, yTop - yMid + 4.2),
        i === 1,
        yMid
      );
    }

    // South perimeter (follows slope)
    const southSegs = 6;
    for (let i = 0; i < southSegs; i++) {
      const x1 = -PLAYABLE_HALF_X + (i / southSegs) * (PLAYABLE_HALF_X * 2);
      const x2 = -PLAYABLE_HALF_X + ((i + 1) / southSegs) * (PLAYABLE_HALF_X * 2);
      const yMid = Math.max(0, Math.min(sampleHeightAt(x1, PLAYABLE_HALF_Z - 1.2), sampleHeightAt(x2, PLAYABLE_HALF_Z - 1.2)));
      const yTop = Math.max(sampleHeightAt(x1, PLAYABLE_HALF_Z - 1.2), sampleHeightAt(x2, PLAYABLE_HALF_Z - 1.2));
      buildIronPerimeterBarrierSegment(
        `south_${i}`,
        x1,
        PLAYABLE_HALF_Z,
        x2,
        PLAYABLE_HALF_Z,
        Math.max(4.4, yTop - yMid + 4.2),
        i === 1,
        yMid
      );
    }

    // East hilltop perimeter (elevated ridge ~12m-21m)
    const eastSegs = 6;
    for (let i = 0; i < eastSegs; i++) {
      const z1 = -PLAYABLE_HALF_Z + (i / eastSegs) * (PLAYABLE_HALF_Z * 2);
      const z2 = -PLAYABLE_HALF_Z + ((i + 1) / eastSegs) * (PLAYABLE_HALF_Z * 2);
      const yMid = Math.max(0, Math.min(sampleHeightAt(PLAYABLE_HALF_X - 1.4, z1), sampleHeightAt(PLAYABLE_HALF_X - 1.4, z2)));
      const yTop = Math.max(sampleHeightAt(PLAYABLE_HALF_X - 1.4, z1), sampleHeightAt(PLAYABLE_HALF_X - 1.4, z2));
      buildIronPerimeterBarrierSegment(
        `east_${i}`,
        PLAYABLE_HALF_X,
        z1,
        PLAYABLE_HALF_X,
        z2,
        Math.max(4.4, yTop - yMid + 4.2),
        false,
        yMid
      );
    }

    // 2. Street Sidewalk Curbs along the lower West avenue (completed concrete curb texture)
    addBoxVisual('streetCurbW1', -21.8, 0.14, -18, 0.36, 0.28, 16, concreteMat, 'concrete', false, false);
    addBoxVisual('streetCurbW2', -21.8, 0.14, 8, 0.36, 0.28, 22, concreteMat, 'concrete', false, false);

    // 3. Textured Cover Barricades (Jersey Barriers, Brick Half-Walls, Wooden Crates, Iron Shields)
    // Placed carefully along open street lanes away from spawn points!
    const coverConfigs: Array<{
      id: string;
      x: number;
      z: number;
      w: number;
      h: number;
      d: number;
      mat: PBRMaterial;
      surface: DebrisSurfaceKind;
    }> = [
      { id: 'jersey_1', x: -24.5, z: -9.5, w: 3.1, h: 1.05, d: 0.72, mat: concreteMat, surface: 'concrete' },
      { id: 'jersey_2', x: -25.2, z: 14.5, w: 3.2, h: 1.05, d: 0.72, mat: concreteMat, surface: 'concrete' },
      { id: 'brick_cov_1', x: -22.2, z: -24.0, w: 0.45, h: 1.32, d: 3.4, mat: brickMat, surface: 'brick' },
      { id: 'brick_cov_2', x: -20.5, z: 2.2, w: 2.8, h: 1.25, d: 0.45, mat: brickMat, surface: 'brick' },
      { id: 'crate_1', x: -26.5, z: -13.5, w: 1.25, h: 1.1, d: 1.25, mat: woodMat, surface: 'wood' },
      { id: 'crate_2', x: -26.8, z: 5.5, w: 1.35, h: 1.15, d: 1.2, mat: woodMat, surface: 'wood' },
      { id: 'iron_shield_1', x: -28.8, z: -3.8, w: 0.22, h: 1.38, d: 2.8, mat: hazardMat, surface: 'metal' },
      { id: 'iron_shield_2', x: -16.5, z: -23.5, w: 2.6, h: 1.32, d: 0.22, mat: hazardMat, surface: 'metal' },
      { id: 'brick_mid_1', x: -12.0, z: -18.5, w: 2.4, h: 1.2, d: 0.42, mat: brickMat, surface: 'brick' },
      { id: 'crate_mid_1', x: 5.5, z: -24.5, w: 1.2, h: 1.05, d: 1.2, mat: woodMat, surface: 'wood' },
      { id: 'concrete_top_1', x: 6.2, z: 4.5, w: 2.6, h: 1.15, d: 0.6, mat: concreteMat, surface: 'concrete' },
    ];

    for (const c of coverConfigs) {
      const gy = sampleHeightAt(c.x, c.z);
      addBoxVisual(c.id, c.x, gy + c.h * 0.5 - 0.04, c.z, c.w, c.h, c.d, c.mat, c.surface, true, true);
    }

    // 4. Corrugated Zinc Street Lean-To Shelter + Water Tanks + Utility Poles with Overhead Cables
    const leanToSpots: Array<[number, number]> = [
      [-28.5, -16.0],
      [-28.4, 12.0],
    ];
    leanToSpots.forEach(([lx, lz], idx) => {
      const gy = sampleHeightAt(lx, lz);
      const roofY = gy + 2.75;
      const roof = MeshBuilder.CreateBox(
        `zincRoof_${idx}`,
        { width: 3.4, height: 0.08, depth: 4.6 },
        scene
      );
      roof.position.set(lx, roofY, lz);
      roof.rotation.z = 0.14;
      roof.material = ironMat;
      roof.receiveShadows = true;
      roof.isPickable = false;
      roof.freezeWorldMatrix();
      registerShadowCaster(roof);
      disposableNodes.push(roof);
      addBoxCollider(lx - 1.7, lx + 1.7, roofY - 0.12, roofY + 0.16, lz - 2.3, lz + 2.3, 'metal');
      // 4 support posts
      for (const px of [-1.45, 1.45]) {
        for (const pz of [-2.05, 2.05]) {
          addBoxVisual(
            `leanPost_${idx}_${px}_${pz}`,
            lx + px,
            gy + 1.35,
            lz + pz,
            0.14,
            2.7,
            0.14,
            ironPostMat,
            'metal',
            true,
            true
          );
        }
      }
    });

    // Iconic Blue Polyethylene Water Tanks ("Caixas d'Água") on flat rooftops/terraces
    const tankSpots: Array<[number, number]> = [
      [-13.5, -6.5],
      [2.5, -13.0],
      [12.5, 4.5],
    ];
    tankSpots.forEach(([tx, tz], idx) => {
      const gy = sampleHeightAt(tx, tz);
      const tank = MeshBuilder.CreateCylinder(
        `waterTank_${idx}`,
        { diameterTop: 1.55, diameterBottom: 1.22, height: 1.32, tessellation: 14 },
        scene
      );
      tank.position.set(tx, gy + 0.66, tz);
      tank.material = waterTankMat;
      tank.receiveShadows = true;
      tank.isPickable = false;
      tank.freezeWorldMatrix();
      registerShadowCaster(tank);
      disposableNodes.push(tank);
      addBoxCollider(tx - 0.72, tx + 0.72, gy, gy + 1.35, tz - 0.72, tz + 0.72, 'concrete');
    });

    // Concrete Utility Poles + Warm Streetlight Fixtures + Overhead Power Cables along West Avenue
    const poleCoords: Array<[number, number]> = [
      [-23.2, -26.0],
      [-23.2, -10.5],
      [-23.2, 5.5],
      [-23.2, 21.0],
    ];
    for (let i = 0; i < poleCoords.length; i++) {
      const [px, pz] = poleCoords[i];
      const gy = sampleHeightAt(px, pz);
      const poleH = 6.8;
      const pole = MeshBuilder.CreateCylinder(
        `utilityPole_${i}`,
        { diameterTop: 0.20, diameterBottom: 0.30, height: poleH, tessellation: 10 },
        scene
      );
      pole.position.set(px, gy + poleH * 0.5, pz);
      pole.material = concreteMat;
      pole.receiveShadows = true;
      pole.isPickable = false;
      pole.freezeWorldMatrix();
      registerShadowCaster(pole);
      disposableNodes.push(pole);
      addBoxCollider(px - 0.22, px + 0.22, gy, gy + poleH, pz - 0.22, pz + 0.22, 'concrete');

      // Crossbar + lamp fixture
      addBoxVisual(`poleArm_${i}`, px + 0.65, gy + poleH - 0.35, pz, 1.4, 0.1, 0.1, ironPostMat, 'metal', false, false);
      const lamp = MeshBuilder.CreateBox(`poleLamp_${i}`, { width: 0.36, height: 0.12, depth: 0.22 }, scene);
      lamp.position.set(px + 1.25, gy + poleH - 0.44, pz);
      lamp.material = lampGlowMat;
      lamp.isPickable = false;
      disposableNodes.push(lamp);

      const pt = new PointLight(`favelaStreetPt_${i}`, new Vector3(px + 1.25, gy + poleH - 0.7, pz), scene);
      pt.diffuse = new Color3(1.0, 0.78, 0.48);
      pt.range = 24;
      pt.intensity = 0; // Active in Dusk/Night
      streetLights.push(pt);
      disposableNodes.push(pt);

      // Overhead power lines connecting poles
      if (i > 0) {
        const [prevX, prevZ] = poleCoords[i - 1];
        const prevGy = sampleHeightAt(prevX, prevZ);
        const y1 = prevGy + poleH - 0.2;
        const y2 = gy + poleH - 0.2;
        const segLen = Math.hypot(px - prevX, pz - prevZ);
        for (const wireOff of [-0.28, 0.28]) {
          const wire = MeshBuilder.CreateCylinder(
            `powerWire_${i}_${wireOff}`,
            { diameter: 0.032, height: segLen, tessellation: 6 },
            scene
          );
          wire.position.set((px + prevX) * 0.5 + wireOff, (y1 + y2) * 0.5 - 0.35, (pz + prevZ) * 0.5);
          wire.rotation.x = Math.PI * 0.5;
          wire.material = ironPostMat;
          wire.isPickable = false;
          wire.freezeWorldMatrix();
          disposableNodes.push(wire);
        }
      }
    }
  };

  // Bake 160x160 terrain/building heightfield directly from loaded world-space triangles of favela.glb
  const bakeHeightfieldFromMesh = (mesh: AbstractMesh) => {
    mesh.computeWorldMatrix(true);
    const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
    const nrm = mesh.getVerticesData(VertexBuffer.NormalKind);
    if (!pos || pos.length < 9) return;

    const worldMat = mesh.getWorldMatrix();
    const tmpPos = new Vector3();
    const tmpNrm = new Vector3();
    const rotMat = worldMat.getRotationMatrix();

    const maxTopY = new Float32Array(GRID_STRIDE * GRID_STRIDE).fill(-999);
    const vertCount = Math.floor(pos.length / 3);

    for (let i = 0; i < vertCount; i++) {
      let ny = 1;
      if (nrm && nrm.length >= i * 3 + 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          nrm[i * 3],
          nrm[i * 3 + 1],
          nrm[i * 3 + 2],
          rotMat,
          tmpNrm
        );
        ny = tmpNrm.y;
      }
      if (ny <= 0.52) continue;

      Vector3.TransformCoordinatesFromFloatsToRef(
        pos[i * 3],
        pos[i * 3 + 1],
        pos[i * 3 + 2],
        worldMat,
        tmpPos
      );
      if (tmpPos.y < 0.015) continue;

      const gx = Math.round((tmpPos.x + TERRAIN_HALF) / CELL_SIZE);
      const gz = Math.round((tmpPos.z + TERRAIN_HALF) / CELL_SIZE);
      if (gx >= 0 && gx < GRID_STRIDE && gz >= 0 && gz < GRID_STRIDE) {
        const idx = gz * GRID_STRIDE + gx;
        if (tmpPos.y > maxTopY[idx]) maxTopY[idx] = tmpPos.y;
      }
    }

    // Fill isolated 1-cell holes from 4-neighbor average & set outer street floor to 0.0
    for (let gz = 0; gz < GRID_STRIDE; gz++) {
      for (let gx = 0; gx < GRID_STRIDE; gx++) {
        const idx = gz * GRID_STRIDE + gx;
        let h = maxTopY[idx];
        if (h < -500) {
          let sum = 0;
          let cnt = 0;
          for (const [dx, dz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const nx = gx + dx;
            const nz = gz + dz;
            if (nx >= 0 && nx < GRID_STRIDE && nz >= 0 && nz < GRID_STRIDE) {
              const nh = maxTopY[nz * GRID_STRIDE + nx];
              if (nh > -500) {
                sum += nh;
                cnt++;
              }
            }
          }
          h = cnt >= 2 ? sum / cnt : 0;
        }
        heights[idx] = Math.max(0, h);
        surfaceKindGrid[idx] = h > 1.2 ? 1 : 0; // concrete street low, brick/masonry above
      }
    }
  };

  let currentLightingPreset: LightingPreset = 'overcast';
  let zombieMoodEnabled = false;
  let appliedShadowQuality: ShadowQuality | null = null;
  let appliedGraphicsQuality: GraphicsQuality | null = null;

  // Load /soldado/favela.glb asynchronously & populate world
  const readyPromise = (async () => {
    const candidates = getPublicAssetCandidates('/soldado/favela.glb');
    let container = null;
    for (const url of candidates) {
      try {
        const lastSlash = url.lastIndexOf('/');
        const rootUrl = lastSlash >= 0 ? url.slice(0, lastSlash + 1) : '/';
        const fileName = lastSlash >= 0 ? url.slice(lastSlash + 1) : url;
        container = await SceneLoader.LoadAssetContainerAsync(rootUrl, fileName, scene, undefined, '.glb');
        if (container) break;
      } catch (err) {
        console.warn('[FavelaWorld] Candidate load failed:', url, err);
      }
    }

    if (!container) {
      console.error('[FavelaWorld] Could not load /soldado/favela.glb');
      buildCompletedFavelaProps();
      return;
    }

    container.addAllToScene();
    const favelaRoot = new TransformNode('favelaWorldRoot', scene);
    disposableNodes.push(favelaRoot);

    for (const tn of container.transformNodes) {
      if (!tn.parent) tn.parent = favelaRoot;
    }
    for (const m of container.meshes) {
      if (!m.parent) m.parent = favelaRoot;
      m.isPickable = false;
      m.receiveShadows = true;
      if (m instanceof Mesh && m.getTotalVertices() > 0) {
        favelaMainMesh = m;
      }
    }

    favelaRoot.scaling.setAll(FAVELA_SCALE);
    favelaRoot.position.set(0, -FAVELA_RAW_MIN_Y * FAVELA_SCALE, 0);
    favelaRoot.computeWorldMatrix(true);

    // Enhance Tripo3D PBR material with crisp close-up masonry/concrete micro-detail & calibrated roughness
    for (const mat of container.materials) {
      if (mat instanceof PBRMaterial) {
        favelaMainMat = mat;
        mat.metallic = 0.04;
        mat.roughness = 0.89;
        if (mat.bumpTexture) {
          mat.bumpTexture.level = IS_MOBILE ? 0.8 : 1.15;
          savedBumpTextures.set(mat, mat.bumpTexture instanceof Texture ? mat.bumpTexture : null);
        }
        mat.detailMap.texture = textures.detailTex;
        mat.detailMap.isEnabled = true;
        mat.detailMap.diffuseBlendLevel = 0.34;
        mat.detailMap.bumpLevel = 0.68;
        mat.detailMap.roughnessBlendLevel = 0.32;
        mat.backFaceCulling = true;
        staticWorldMats.push(mat);
      }
    }

    if (favelaMainMesh) {
      bakeHeightfieldFromMesh(favelaMainMesh);
      favelaMainMesh.freezeWorldMatrix();
    }

    // Build iron perimeter barriers & completed favela street props on top of the baked heightfield
    buildCompletedFavelaProps();

    if (favelaMainMesh && !IS_MOBILE) {
      // Only cast main terrain shadows on higher shadow quality settings
      if (appliedShadowQuality === 'high' || appliedShadowQuality === 'ultra') {
        registerShadowCaster(favelaMainMesh);
      }
    }
  })();

  const applyLightingPreset = (preset: LightingPreset) => {
    currentLightingPreset = preset;
    const isNight = preset === 'night';
    const isDusk = preset === 'dusk';

    if (zombieMoodEnabled) {
      skyDome.isVisible = false;
      scene.clearColor = new Color4(0.032, 0.045, 0.042, 1.0);
      scene.fogColor = new Color3(0.045, 0.062, 0.055);
      scene.fogDensity = 0.024;
      hemiLight.intensity = 0.32;
      hemiLight.diffuse = new Color3(0.45, 0.58, 0.52);
      hemiLight.groundColor = new Color3(0.10, 0.12, 0.10);
      sunLight.intensity = 0.85;
      sunLight.diffuse = new Color3(0.68, 0.80, 0.72);
      sunLight.direction = new Vector3(0.38, -0.78, 0.45).normalize();
      scene.environmentIntensity = 0.22;
      streetLights.forEach((l) => (l.intensity = 16));
      lampGlowMat.emissiveColor = new Color3(1.1, 0.82, 0.44);
    } else if (!isNight && !isDusk) {
      // Sunny urban Rio favela daylight
      skyDome.isVisible = true;
      scene.clearColor = new Color4(0.64, 0.76, 0.88, 1.0);
      scene.fogColor = new Color3(0.72, 0.78, 0.84);
      scene.fogDensity = 0.0042;
      hemiLight.intensity = 0.76;
      hemiLight.diffuse = new Color3(0.95, 0.97, 1.0);
      hemiLight.groundColor = new Color3(0.38, 0.31, 0.26);
      sunLight.intensity = 2.65;
      sunLight.diffuse = new Color3(1.0, 0.95, 0.86);
      sunLight.direction = new Vector3(0.45, -0.78, 0.42).normalize();
      scene.environmentIntensity = 0.62;
      streetLights.forEach((l) => (l.intensity = 0));
      lampGlowMat.emissiveColor = new Color3(0.18, 0.16, 0.12);
    } else if (isDusk) {
      skyDome.isVisible = true;
      scene.clearColor = new Color4(0.32, 0.24, 0.22, 1.0);
      scene.fogColor = new Color3(0.40, 0.30, 0.26);
      scene.fogDensity = 0.0072;
      hemiLight.intensity = 0.46;
      hemiLight.diffuse = new Color3(0.86, 0.65, 0.56);
      hemiLight.groundColor = new Color3(0.24, 0.18, 0.14);
      sunLight.intensity = 1.85;
      sunLight.diffuse = new Color3(1.0, 0.58, 0.32);
      sunLight.direction = new Vector3(0.55, -0.45, 0.62).normalize();
      scene.environmentIntensity = 0.36;
      streetLights.forEach((l) => (l.intensity = 12));
      lampGlowMat.emissiveColor = new Color3(0.95, 0.72, 0.38);
    } else {
      skyDome.isVisible = false;
      scene.clearColor = new Color4(0.014, 0.020, 0.036, 1.0);
      scene.fogColor = new Color3(0.018, 0.024, 0.042);
      scene.fogDensity = 0.018;
      hemiLight.intensity = 0.14;
      hemiLight.diffuse = new Color3(0.22, 0.30, 0.48);
      hemiLight.groundColor = new Color3(0.04, 0.04, 0.06);
      sunLight.intensity = 0.42;
      sunLight.diffuse = new Color3(0.56, 0.68, 0.96);
      sunLight.direction = new Vector3(0.35, -0.82, -0.45).normalize();
      scene.environmentIntensity = 0.08;
      streetLights.forEach((l) => (l.intensity = 22));
      lampGlowMat.emissiveColor = new Color3(1.3, 0.98, 0.55);
    }
    sunLight.position = sunLight.direction.scale(-90);
  };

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
          if (m === favelaMainMat) m.detailMap.isEnabled = false;
        } else {
          m.bumpTexture = saved;
          if (saved) saved.level = bumpScale * (m === favelaMainMat ? 1.1 : 0.78);
          if (m === favelaMainMat) m.detailMap.isEnabled = true;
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
        shadowGen.bias = 0.00065;
        shadowGen.normalBias = 0.018;
        shadowCasters.forEach((m) => shadowGen.addShadowCaster(m, false));
      }
      if (favelaMainMesh && !IS_MOBILE) {
        if (shadowQuality === 'high' || shadowQuality === 'ultra') {
          registerShadowCaster(favelaMainMesh);
        } else {
          shadowGen.removeShadowCaster(favelaMainMesh);
        }
      }
    }
  };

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
    let bestSurface: DebrisSurfaceKind = 'concrete';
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

    // Ray-march against 0.5m baked Favela terrain & building heightfield
    const step = 0.24;
    let prevT = 0;
    let prevDiff = origin.y - sampleHeightAt(origin.x, origin.z);
    for (let t = step; t <= bestDist; t += step) {
      const px = origin.x + dir.x * t;
      const py = origin.y + dir.y * t;
      const pz = origin.z + dir.z * t;
      if (Math.abs(px) > TERRAIN_HALF || Math.abs(pz) > TERRAIN_HALF) break;
      const gy = sampleHeightAt(px, pz);
      const diff = py - gy;
      if (diff <= 0 && prevDiff > 0) {
        // Binary refine impact point
        let lo = prevT;
        let hi = t;
        for (let iter = 0; iter < 4; iter++) {
          const mid = (lo + hi) * 0.5;
          const mx = origin.x + dir.x * mid;
          const my = origin.y + dir.y * mid;
          const mz = origin.z + dir.z * mid;
          if (my - sampleHeightAt(mx, mz) > 0) lo = mid;
          else hi = mid;
        }
        const exactT = (lo + hi) * 0.5;
        if (exactT < bestDist) {
          bestDist = exactT;
          const hx = origin.x + dir.x * exactT;
          const hz = origin.z + dir.z * exactT;
          const eps = 0.28;
          const nx = sampleHeightAt(hx - eps, hz) - sampleHeightAt(hx + eps, hz);
          const nz = sampleHeightAt(hx, hz - eps) - sampleHeightAt(hx, hz + eps);
          outHit.normal.set(nx, eps * 2, nz).normalize();
          const hitH = sampleHeightAt(hx, hz);
          bestSurface = hitH > 1.2 ? 'brick' : 'concrete';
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

  const _rayHit: DebrisHit = { dist: 0, normal: new Vector3(0, 1, 0), surface: 'concrete' };

  return {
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
      const y = getGroundHeight(x, z);
      outFloor.y = y;
      outFloor.normal.set(0, 1, 0);
      outFloor.surface = y > 1.2 ? 'brick' : 'concrete';
    },
    isOnDuckboard: () => false,
    getTunnelDarkness: () => 0,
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
    update() {},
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
        stride: GRID_STRIDE,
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
    resetDestructibles() {},
    applyLightingPreset(preset) {
      applyLightingPreset(preset);
    },
    setZombieMood(enabled) {
      zombieMoodEnabled = enabled;
      applyLightingPreset(currentLightingPreset);
    },
    applyGraphicsQuality,
    whenReady: () => readyPromise,
    dispose() {
      shadowGen.dispose();
      envCubeTex.dispose();
      hemiLight.dispose();
      sunLight.dispose();
      disposableNodes.forEach((n) => n.dispose());
    },
    getPlayerSpawn: () => ({ x: -24.5, z: -18.5, yaw: Math.PI * 0.42 }),
    getNpcPatrolRoutes: (): Array<{ weaponId: WeaponId; route: Array<[number, number]> }> => [
      { weaponId: 'ak', route: [[-25.25, -19.75], [-24.5, -10.5], [-27.75, 0.25]] },
      { weaponId: 'glock', route: [[-24.25, 8.25], [-25.0, 15.5], [-27.75, 0.25]] },
      { weaponId: 'ak', route: [[-13.25, -14.75], [-12.0, -20.5], [-4.75, -6.75]] },
      { weaponId: 'glock', route: [[-14.75, 15.75], [-15.5, 9.0], [-20.5, 5.5]] },
      { weaponId: 'ak', route: [[7.25, -28.75], [2.5, -22.5], [9.25, -9.75]] },
      { weaponId: 'glock', route: [[9.75, 12.25], [8.5, 4.5], [-1.75, 17.75]] },
      { weaponId: 'ak', route: [[17.75, -17.75], [14.5, -11.5], [9.25, -9.75]] },
      { weaponId: 'glock', route: [[-18.25, -28.25], [-11.5, -25.0], [-13.25, -14.75]] },
    ],
    getZombieSpawnCandidates: () =>
      FAVELA_DEATHMATCH_SPAWNS.map((s) => ({ x: s.x, z: s.z })),
  };
}
