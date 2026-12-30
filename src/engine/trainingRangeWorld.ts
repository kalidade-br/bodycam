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
  VertexBuffer,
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
  isMetal?: boolean;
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

/** Draw a circle/ellipse seamlessly wrapping across texture borders so tiling shows zero seams. */
function fillWrappedEllipse(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  rx: number,
  ry: number,
  ang: number
) {
  for (let ox = -1; ox <= 1; ox++) {
    const cx = x + ox * size;
    if (cx + rx * 1.4 < 0 || cx - rx * 1.4 > size) continue;
    for (let oy = -1; oy <= 1; oy++) {
      const cy = y + oy * size;
      if (cy + ry * 1.4 < 0 || cy - ry * 1.4 > size) continue;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, ang, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * Recompute per-face box UVs in world meters so textures NEVER stretch on tall posts,
 * long perimeter walls, narrow rafters, or thick concrete tables.
 */
function applyBoxWorldUVs(
  mesh: Mesh,
  w: number,
  h: number,
  d: number,
  tileU: number,
  tileV: number,
  rotateVerticalGrain = false
) {
  const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
  const norms = mesh.getVerticesData(VertexBuffer.NormalKind);
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!uvs || !norms || !pos) return;

  const out = new Float32Array(uvs.length);
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;

  for (let i = 0; i < pos.length / 3; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const nx = Math.abs(norms[i * 3]);
    const ny = Math.abs(norms[i * 3 + 1]);
    const nz = Math.abs(norms[i * 3 + 2]);

    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      // Top / bottom faces
      u = (x + hw) / tileU;
      v = (z + hd) / tileV;
    } else if (nx >= nz) {
      // Left / right (±X) faces
      u = (z + hd) / tileU;
      v = (y + hh) / tileV;
    } else {
      // Front / back (±Z) faces
      u = (x + hw) / tileU;
      v = (y + hh) / tileV;
    }

    if (rotateVerticalGrain) {
      // Rotate 90° so wood plank grain runs lengthwise up tall vertical posts
      out[i * 2] = v;
      out[i * 2 + 1] = u;
    } else {
      out[i * 2] = u;
      out[i * 2 + 1] = v;
    }
  }
  mesh.setVerticesData(VertexBuffer.UVKind, out);
}

function finalizeTiledTex(tex: DynamicTexture, anisotropy = 8) {
  tex.update(true);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = anisotropy;
}

/** Weathered cast-concrete panel walls (formwork seams, tie-rod dimples, rain streaks, base grit). */
function createConcreteWallTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 1024;
  const albedo = new DynamicTexture('trainConcreteWallAlb', size, scene, true);
  const bump = new DynamicTexture('trainConcreteWallBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(4021);

  ctxA.fillStyle = '#a29e96';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  // Subtle vertical panel tonal variation (2x2 poured concrete panels per tile)
  const panelW = size / 2;
  const panelH = size / 2;
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const shade = Math.round((rand() - 0.5) * 14);
      ctxA.fillStyle = `rgb(${160 + shade},${156 + shade},${148 + shade})`;
      ctxA.fillRect(px * panelW, py * panelH, panelW, panelH);
    }
  }

  // Broad mineral mottling & cement clouding (seamless wrapped)
  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 18 + rand() * 68;
    const ry = 14 + rand() * 54;
    const d = (rand() - 0.5) * 34;
    ctxA.fillStyle = `rgba(${clamp(Math.round(158 + d), 112, 206)},${clamp(Math.round(154 + d), 108, 202)},${clamp(Math.round(145 + d), 100, 194)},0.11)`;
    fillWrappedEllipse(ctxA, size, x, y, rx, ry, rand() * Math.PI);

    const bd = clamp(Math.round(128 + d * 1.4), 70, 195);
    ctxB.fillStyle = `rgba(${bd},${bd},${bd},0.14)`;
    fillWrappedEllipse(ctxB, size, x, y, rx * 0.8, ry * 0.8, rand() * Math.PI);
  }

  // Subtle vertical rain & weathering streaks
  for (let i = 0; i < 85; i++) {
    const sx = rand() * size;
    const sy = rand() * size * 0.7;
    const sh = 90 + rand() * 260;
    const sw = 3 + rand() * 14;
    const sg = ctxA.createLinearGradient(0, sy, 0, sy + sh);
    const dark = rand() > 0.25;
    sg.addColorStop(0, dark ? 'rgba(66,62,56,0.16)' : 'rgba(205,200,190,0.11)');
    sg.addColorStop(1, 'rgba(66,62,56,0)');
    ctxA.fillStyle = sg;
    ctxA.fillRect(sx, sy, sw, sh);
  }

  // Fine sand-aggregate concrete pitting
  for (let i = 0; i < 16000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 2.2;
    const v = 112 + Math.floor(rand() * 88);
    ctxA.fillStyle = `rgba(${v + 2},${v},${v - 4},0.22)`;
    ctxA.fillRect(x, y, r, r);

    const bv = 78 + Math.floor(rand() * 102);
    ctxB.fillStyle = `rgba(${bv},${bv},${bv},0.32)`;
    ctxB.fillRect(x, y, r, r);
  }

  // Formwork panel joints & crisp recessed bevel
  const drawSeam = (isVert: boolean, pos: number) => {
    if (isVert) {
      ctxA.fillStyle = 'rgba(54,51,46,0.58)';
      ctxA.fillRect(pos - 2, 0, 4, size);
      ctxA.fillStyle = 'rgba(206,202,194,0.28)';
      ctxA.fillRect(pos + 2, 0, 2, size);
      ctxB.fillStyle = '#262626';
      ctxB.fillRect(pos - 3, 0, 6, size);
    } else {
      ctxA.fillStyle = 'rgba(54,51,46,0.58)';
      ctxA.fillRect(0, pos - 2, size, 4);
      ctxA.fillStyle = 'rgba(206,202,194,0.28)';
      ctxA.fillRect(0, pos + 2, size, 2);
      ctxB.fillStyle = '#262626';
      ctxB.fillRect(0, pos - 3, size, 6);
    }
  };
  drawSeam(true, 0);
  drawSeam(true, panelW);
  drawSeam(false, 0);
  drawSeam(false, panelH);

  // Tie-rod dimples (2x2 per panel)
  for (let py = 0; py < 2; py++) {
    for (let px = 0; px < 2; px++) {
      const bx = px * panelW;
      const by = py * panelH;
      const holes = [
        [bx + panelW * 0.22, by + panelH * 0.25],
        [bx + panelW * 0.78, by + panelH * 0.25],
        [bx + panelW * 0.22, by + panelH * 0.75],
        [bx + panelW * 0.78, by + panelH * 0.75],
      ];
      holes.forEach(([hx, hy]) => {
        ctxA.fillStyle = 'rgba(56,52,48,0.68)';
        ctxA.beginPath();
        ctxA.arc(hx, hy, 7, 0, Math.PI * 2);
        ctxA.fill();
        ctxA.fillStyle = 'rgba(42,38,34,0.85)';
        ctxA.beginPath();
        ctxA.arc(hx, hy, 4, 0, Math.PI * 2);
        ctxA.fill();

        ctxB.fillStyle = '#202020';
        ctxB.beginPath();
        ctxB.arc(hx, hy, 7, 0, Math.PI * 2);
        ctxB.fill();
      });
    }
  }

  // Subtle hairline weathering cracks
  ctxA.strokeStyle = 'rgba(58,54,48,0.34)';
  ctxB.strokeStyle = 'rgba(48,48,48,0.45)';
  ctxA.lineWidth = 1.2;
  ctxB.lineWidth = 1.5;
  for (let c = 0; c < 18; c++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctxA.beginPath();
    ctxB.beginPath();
    ctxA.moveTo(cx, cy);
    ctxB.moveTo(cx, cy);
    const segs = 4 + Math.floor(rand() * 5);
    for (let s = 0; s < segs; s++) {
      cx += (rand() - 0.5) * 38;
      cy += rand() * 34;
      ctxA.lineTo(cx, cy);
      ctxB.lineTo(cx, cy);
    }
    ctxA.stroke();
    ctxB.stroke();
  }

  // Subtle damp mineral darkening & concrete dust along bottom edge of wall (meets stone floor seamlessly)
  const dustGrad = ctxA.createLinearGradient(0, size, 0, size * 0.78);
  dustGrad.addColorStop(0, 'rgba(62,64,66,0.38)');
  dustGrad.addColorStop(0.55, 'rgba(84,85,84,0.16)');
  dustGrad.addColorStop(1, 'rgba(84,85,84,0)');
  ctxA.fillStyle = dustGrad;
  ctxA.fillRect(0, size * 0.78, size, size * 0.22);

  finalizeTiledTex(albedo, 8);
  finalizeTiledTex(bump, 8);
  return { albedo, bump };
}

/** Crisp poured concrete stone slab with fine aggregate, subtle expansion joints, and wear. */
function createConcreteSlabTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 512;
  const albedo = new DynamicTexture('trainSlabAlb', size, scene, true);
  const bump = new DynamicTexture('trainSlabBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(6113);

  ctxA.fillStyle = '#92918e';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  // Subtle mineral mottling across troweled concrete stone
  for (let i = 0; i < 380; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 14 + rand() * 54;
    const ry = 10 + rand() * 44;
    const d = (rand() - 0.5) * 32;
    ctxA.fillStyle = `rgba(${clamp(Math.round(145 + d), 96, 192)},${clamp(Math.round(144 + d), 95, 190)},${clamp(Math.round(141 + d), 92, 186)},0.14)`;
    fillWrappedEllipse(ctxA, size, x, y, rx, ry, rand() * Math.PI);

    const bv = clamp(Math.round(128 + d * 1.3), 72, 188);
    ctxB.fillStyle = `rgba(${bv},${bv},${bv},0.18)`;
    fillWrappedEllipse(ctxB, size, x, y, rx * 0.78, ry * 0.78, rand() * Math.PI);
  }

  // Fine basalt & pale quartz aggregate grit
  for (let i = 0; i < 12000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 2.1;
    const v = 90 + Math.floor(rand() * 102);
    ctxA.fillStyle = `rgba(${v},${v},${v - 2},0.26)`;
    ctxA.fillRect(x, y, r, r);

    const bv = 64 + Math.floor(rand() * 124);
    ctxB.fillStyle = `rgba(${bv},${bv},${bv},0.36)`;
    ctxB.fillRect(x, y, r, r);
  }

  // Crisp 2x2 expansion control joints
  const half = size / 2;
  ctxA.fillStyle = 'rgba(56,57,58,0.62)';
  ctxA.fillRect(0, 0, size, 3);
  ctxA.fillRect(0, half - 1, size, 3);
  ctxA.fillRect(0, 0, 3, size);
  ctxA.fillRect(half - 1, 0, 3, size);
  ctxA.fillStyle = 'rgba(202,202,200,0.22)';
  ctxA.fillRect(0, 3, size, 1);
  ctxA.fillRect(0, half + 2, size, 1);
  ctxA.fillRect(3, 0, 1, size);
  ctxA.fillRect(half + 2, 0, 1, size);

  ctxB.fillStyle = '#282828';
  ctxB.fillRect(0, 0, size, 4);
  ctxB.fillRect(0, half - 2, size, 4);
  ctxB.fillRect(0, 0, 4, size);
  ctxB.fillRect(half - 2, 0, 4, size);

  // Subtle boot dust / scuffs
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctxA.fillStyle = rand() > 0.5 ? 'rgba(68,69,70,0.12)' : 'rgba(182,180,174,0.12)';
    fillWrappedEllipse(ctxA, size, x, y, 2 + rand() * 8, 1.5 + rand() * 5, rand() * Math.PI);
  }

  finalizeTiledTex(albedo, 8);
  finalizeTiledTex(bump, 8);
  return { albedo, bump };
}

/** Sun-weathered rough-sawn lumber planks with wood grain, knots, seams, and nails. */
function createWoodTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 1024;
  const albedo = new DynamicTexture('trainWoodAlb', size, scene, true);
  const bump = new DynamicTexture('trainWoodBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(8819);

  ctxA.fillStyle = '#9b7b56';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  const plankH = 128; // 8 horizontal boards per tile
  for (let py = 0; py < size; py += plankH) {
    const tone = (rand() - 0.5) * 34;
    const warm = (rand() - 0.5) * 14;
    const br = clamp(Math.round(156 + tone + warm), 98, 200);
    const bg = clamp(Math.round(124 + tone * 0.85), 78, 168);
    const bb = clamp(Math.round(88 + tone * 0.68 - warm * 0.35), 54, 132);
    ctxA.fillStyle = `rgb(${br},${bg},${bb})`;
    ctxA.fillRect(0, py, size, plankH);

    // Subtle lengthwise board darkening gradient
    const boardGrad = ctxA.createLinearGradient(0, py, 0, py + plankH);
    boardGrad.addColorStop(0, 'rgba(42,30,18,0.18)');
    boardGrad.addColorStop(0.12, 'rgba(0,0,0,0)');
    boardGrad.addColorStop(0.86, 'rgba(0,0,0,0)');
    boardGrad.addColorStop(1, 'rgba(42,30,18,0.22)');
    ctxA.fillStyle = boardGrad;
    ctxA.fillRect(0, py, size, plankH);

    // Flowing organic wood-grain fibers
    for (let g = 0; g < 150; g++) {
      const gy = py + 2 + rand() * (plankH - 6);
      const dark = rand() > 0.38;
      ctxA.strokeStyle = dark ? 'rgba(62,43,26,0.24)' : 'rgba(218,194,162,0.15)';
      ctxA.lineWidth = 0.8 + rand() * 2.1;
      const amp = (rand() - 0.5) * 9;
      ctxA.beginPath();
      ctxA.moveTo(0, gy);
      ctxA.bezierCurveTo(size * 0.33, gy + amp, size * 0.66, gy - amp * 0.6, size, gy);
      ctxA.stroke();

      const bv = dark ? 86 : 162;
      ctxB.strokeStyle = `rgba(${bv},${bv},${bv},0.34)`;
      ctxB.lineWidth = 0.9 + rand() * 1.8;
      ctxB.beginPath();
      ctxB.moveTo(0, gy);
      ctxB.bezierCurveTo(size * 0.33, gy + amp, size * 0.66, gy - amp * 0.6, size, gy);
      ctxB.stroke();
    }

    // 1–2 realistic wood knots per plank
    const knots = 1 + (rand() > 0.45 ? 1 : 0);
    for (let k = 0; k < knots; k++) {
      const kx = 80 + rand() * (size - 160);
      const ky = py + 26 + rand() * (plankH - 52);
      const krx = 12 + rand() * 18;
      const kry = 6 + rand() * 9;
      ctxA.fillStyle = 'rgba(58,38,22,0.62)';
      ctxA.beginPath();
      ctxA.ellipse(kx, ky, krx, kry, (rand() - 0.5) * 0.25, 0, Math.PI * 2);
      ctxA.fill();
      ctxA.strokeStyle = 'rgba(42,28,16,0.42)';
      ctxA.lineWidth = 2;
      ctxA.beginPath();
      ctxA.ellipse(kx, ky, krx * 1.35, kry * 1.4, 0, 0, Math.PI * 2);
      ctxA.stroke();

      ctxB.fillStyle = '#383838';
      ctxB.beginPath();
      ctxB.ellipse(kx, ky, krx, kry, 0, 0, Math.PI * 2);
      ctxB.fill();
    }

    // Plank gap seam + bevel shadow
    ctxA.fillStyle = '#2d2014';
    ctxA.fillRect(0, py + plankH - 5, size, 5);
    ctxA.fillStyle = 'rgba(218,192,158,0.18)';
    ctxA.fillRect(0, py + 1, size, 2);
    ctxB.fillStyle = '#181818';
    ctxB.fillRect(0, py + plankH - 6, size, 6);

    // Subtle vertical end-butt joint + nail heads
    const bx = Math.floor((rand() * 0.72 + 0.14) * size);
    ctxA.fillStyle = 'rgba(38,26,16,0.72)';
    ctxA.fillRect(bx, py, 3, plankH);
    ctxB.fillStyle = '#222222';
    ctxB.fillRect(bx, py, 4, plankH);
    [bx - 14, bx + 16].forEach((nx) => {
      [py + plankH * 0.28, py + plankH * 0.72].forEach((ny) => {
        ctxA.fillStyle = '#2a221d';
        ctxA.beginPath();
        ctxA.arc(nx, ny, 3.6, 0, Math.PI * 2);
        ctxA.fill();
        ctxB.fillStyle = '#303030';
        ctxB.beginPath();
        ctxB.arc(nx, ny, 3.6, 0, Math.PI * 2);
        ctxB.fill();
      });
    });
  }

  finalizeTiledTex(albedo, 8);
  finalizeTiledTex(bump, 8);
  return { albedo, bump };
}

/** Seamless high-detail staggered concrete stone paver texture ("pedra de concreto"). */
function createConcreteStoneGroundTextures(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 1024;
  const albedo = new DynamicTexture('trainStoneGroundAlb', size, scene, true);
  const bump = new DynamicTexture('trainStoneGroundBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(2941);

  // Dark weathered mortar / stone joint base
  ctxA.fillStyle = '#4c4d4e';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#242424';
  ctxB.fillRect(0, 0, size, size);

  const rows = 6;
  const cols = 4;
  const rowH = size / rows;
  const colW = size / cols;
  const joint = 7;

  // Draw staggered ashlar concrete stone slabs with rounded/chamfered beveled edges
  for (let r = 0; r < rows; r++) {
    const stagger = (r % 2) * (colW * 0.5);
    const y0 = r * rowH;
    for (let c = -1; c <= cols; c++) {
      const x0 = c * colW + stagger;
      const shade = Math.round((rand() - 0.5) * 26);
      const warm = Math.round((rand() - 0.5) * 10);
      const sr = clamp(144 + shade + warm, 102, 184);
      const sg = clamp(143 + shade + Math.round(warm * 0.5), 102, 182);
      const sb = clamp(140 + shade - Math.round(warm * 0.5), 98, 178);

      const bx = x0 + joint * 0.5;
      const by = y0 + joint * 0.5;
      const bw = colW - joint;
      const bh = rowH - joint;

      // Outer bevel shoulder
      ctxA.fillStyle = `rgb(${Math.max(60, sr - 20)},${Math.max(60, sg - 20)},${Math.max(58, sb - 20)})`;
      ctxA.fillRect(bx, by, bw, bh);
      ctxB.fillStyle = '#7e7e7e';
      ctxB.fillRect(bx, by, bw, bh);

      // Raised concrete stone slab top face
      const pad = 4;
      ctxA.fillStyle = `rgb(${sr},${sg},${sb})`;
      ctxA.fillRect(bx + pad, by + pad, bw - pad * 2, bh - pad * 2);

      // Subtle bevel top-left highlight & bottom-right edge wear
      ctxA.fillStyle = `rgba(218,218,214,0.16)`;
      ctxA.fillRect(bx + pad, by + pad, bw - pad * 2, 3);
      ctxA.fillRect(bx + pad, by + pad, 3, bh - pad * 2);
      ctxA.fillStyle = `rgba(50,52,54,0.16)`;
      ctxA.fillRect(bx + pad, by + bh - pad - 3, bw - pad * 2, 3);
      ctxA.fillRect(bx + bw - pad - 3, by + pad, 3, bh - pad * 2);

      const stoneBump = clamp(142 + Math.round((rand() - 0.5) * 28), 116, 176);
      ctxB.fillStyle = `rgb(${stoneBump},${stoneBump},${stoneBump})`;
      ctxB.fillRect(bx + pad, by + pad, bw - pad * 2, bh - pad * 2);
    }
  }

  // Re-stamp fine dark mortar dust across slab seams so joints look deeply recessed
  ctxA.fillStyle = 'rgba(66,65,62,0.55)';
  ctxB.fillStyle = '#202020';
  for (let r = 0; r < rows; r++) {
    const sy = r * rowH;
    ctxA.fillRect(0, sy - 2, size, 4);
    ctxB.fillRect(0, sy - 3, size, 6);
    const stagger = (r % 2) * (colW * 0.5);
    for (let c = 0; c <= cols; c++) {
      const sx = (c * colW + stagger) % size;
      ctxA.fillRect(sx - 2, sy, 4, rowH);
      ctxB.fillRect(sx - 3, sy, 6, rowH);
    }
  }

  // Broad mineral clouding, dampness & subtle stone discoloration (seamlessly wrapped)
  for (let i = 0; i < 520; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 20 + rand() * 72;
    const ry = 14 + rand() * 54;
    const ang = rand() * Math.PI;
    const d = (rand() - 0.5) * 42;
    ctxA.fillStyle = `rgba(${clamp(Math.round(140 + d), 78, 198)},${clamp(Math.round(139 + d), 78, 196)},${clamp(Math.round(136 + d), 74, 192)},0.12)`;
    fillWrappedEllipse(ctxA, size, x, y, rx, ry, ang);

    const bv = clamp(Math.round(128 + d * 1.2), 68, 192);
    ctxB.fillStyle = `rgba(${bv},${bv},${bv},0.13)`;
    fillWrappedEllipse(ctxB, size, x, y, rx * 0.85, ry * 0.85, ang);
  }

  // Crisp coarse concrete aggregate pitting, tiny basalt chips & pale quartz stone flecks
  for (let i = 0; i < 30000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 2.3;
    const tone = rand();
    const v = tone < 0.25 ? 74 + Math.floor(rand() * 34) : tone > 0.82 ? 174 + Math.floor(rand() * 36) : 114 + Math.floor(rand() * 56);
    ctxA.fillStyle = `rgba(${v},${v},${v - 2},0.30)`;
    ctxA.fillRect(x, y, r, r);

    const bv = tone < 0.25 ? 58 + Math.floor(rand() * 38) : tone > 0.82 ? 168 + Math.floor(rand() * 44) : 110 + Math.floor(rand() * 48);
    ctxB.fillStyle = `rgba(${bv},${bv},${bv},0.38)`;
    ctxB.fillRect(x, y, r, r);
  }

  // Small weathered stone pebbles & subtle aggregate bumps
  for (let i = 0; i < 720; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 1.2 + rand() * 2.9;
    const ry = rx * (0.65 + rand() * 0.4);
    const ang = rand() * Math.PI;
    const light = rand() > 0.48;
    ctxA.fillStyle = light ? 'rgba(196,195,190,0.44)' : 'rgba(72,73,74,0.44)';
    fillWrappedEllipse(ctxA, size, x, y, rx, ry, ang);
    ctxB.fillStyle = light ? 'rgba(198,198,198,0.48)' : 'rgba(54,54,54,0.48)';
    fillWrappedEllipse(ctxB, size, x, y, rx * 0.9, ry * 0.9, ang);
  }

  // Hairline weathering cracks across occasional stone slabs
  ctxA.strokeStyle = 'rgba(54,55,56,0.36)';
  ctxB.strokeStyle = 'rgba(42,42,42,0.50)';
  ctxA.lineWidth = 1.1;
  ctxB.lineWidth = 1.5;
  for (let c = 0; c < 18; c++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctxA.beginPath();
    ctxB.beginPath();
    ctxA.moveTo(cx, cy);
    ctxB.moveTo(cx, cy);
    const segs = 3 + Math.floor(rand() * 4);
    for (let s = 0; s < segs; s++) {
      cx += (rand() - 0.5) * 42;
      cy += (rand() - 0.5) * 32;
      ctxA.lineTo(cx, cy);
      ctxB.lineTo(cx, cy);
    }
    ctxA.stroke();
    ctxB.stroke();
  }

  // Faint gritty dust nestled along horizontal mortar seams
  for (let r = 0; r < rows; r++) {
    const sy = r * rowH;
    const dg = ctxA.createLinearGradient(0, sy - 10, 0, sy + 10);
    dg.addColorStop(0, 'rgba(92,89,82,0)');
    dg.addColorStop(0.5, 'rgba(74,71,66,0.22)');
    dg.addColorStop(1, 'rgba(92,89,82,0)');
    ctxA.fillStyle = dg;
    ctxA.fillRect(0, sy - 10, size, 20);
  }

  finalizeTiledTex(albedo, 16);
  finalizeTiledTex(bump, 16);
  return { albedo, bump };
}

function createFoliageTexture(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const size = 512;
  const albedo = new DynamicTexture('trainFoliageAlb', size, scene, true);
  const bump = new DynamicTexture('trainFoliageBmp', size, scene, true);
  const ctxA = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(3347);

  ctxA.fillStyle = '#334621';
  ctxA.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#606060';
  ctxB.fillRect(0, 0, size, size);

  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 6 + rand() * 14;
    const ry = 3 + rand() * 8;
    const ang = rand() * Math.PI;
    const sun = rand();
    const r = Math.round(42 + sun * 58);
    const g = Math.round(62 + sun * 72);
    const b = Math.round(24 + sun * 28);
    ctxA.fillStyle = `rgb(${r},${g},${b})`;
    fillWrappedEllipse(ctxA, size, x, y, rx, ry, ang);

    const bv = Math.round(70 + sun * 150);
    ctxB.fillStyle = `rgb(${bv},${bv},${bv})`;
    fillWrappedEllipse(ctxB, size, x, y, rx * 0.9, ry * 0.9, ang);
  }

  finalizeTiledTex(albedo, 4);
  finalizeTiledTex(bump, 4);
  return { albedo, bump };
}

function createAmmoBoxTexture(scene: Scene): DynamicTexture {
  const w = 256;
  const h = 192;
  const tex = new DynamicTexture('trainAmmoBoxTex', { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const rand = makeSeededRand(7411);

  ctx.fillStyle = '#252b21';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 1200; i++) {
    const v = Math.floor((rand() - 0.5) * 18);
    ctx.fillStyle = `rgba(${38 + v},${44 + v},${34 + v},0.25)`;
    ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 4, 2 + rand() * 3);
  }
  ctx.strokeStyle = 'rgba(130,136,120,0.28)';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = 'rgba(220,204,132,0.72)';
  ctx.font = 'bold 20px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('5.56 MM', w * 0.5, h * 0.48);
  ctx.font = 'bold 14px monospace';
  ctx.fillText('BALL M855', w * 0.5, h * 0.64);
  tex.update(true);
  tex.anisotropicFilteringLevel = 4;
  return tex;
}

function createSilhouetteTargetTexture(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const w = 512;
  const h = 768;
  const albedo = new DynamicTexture('trainSilhouetteTex', { width: w, height: h }, scene, true);
  const bump = new DynamicTexture('trainSilhouetteBmp', { width: w, height: h }, scene, true);
  const ctx = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;

  // Off-white heavy target cardstock paper
  ctx.fillStyle = '#d7d2c6';
  ctx.fillRect(0, 0, w, h);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, w, h);

  const rand = makeSeededRand(9921);
  for (let i = 0; i < 3600; i++) {
    const x = rand() * w;
    const y = rand() * h;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(x, y, 2 + rand() * 3, 2 + rand() * 3);
    const bv = 114 + Math.floor(rand() * 28);
    ctxB.fillStyle = `rgb(${bv},${bv},${bv})`;
    ctxB.fillRect(x, y, 3, 3);
  }
  ctx.strokeStyle = '#6f6c64';
  ctx.lineWidth = 4;
  ctx.strokeRect(12, 12, w - 24, h - 24);

  // Dark charcoal anatomical silhouette
  ctx.fillStyle = '#26292c';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.145, w * 0.115, h * 0.088, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(w * 0.435, h * 0.21, w * 0.13, h * 0.06);
  ctx.beginPath();
  ctx.moveTo(w * 0.12, h * 0.34);
  ctx.quadraticCurveTo(w * 0.14, h * 0.255, w * 0.435, h * 0.25);
  ctx.lineTo(w * 0.565, h * 0.25);
  ctx.quadraticCurveTo(w * 0.86, h * 0.255, w * 0.88, h * 0.34);
  ctx.lineTo(w * 0.86, h * 0.90);
  ctx.lineTo(w * 0.14, h * 0.90);
  ctx.closePath();
  ctx.fill();

  const cx = w * 0.5;
  const cy = h * 0.50;
  const radii = [165, 132, 100, 70, 42, 18];
  ctx.strokeStyle = '#cbc7bb';
  ctx.lineWidth = 2.2;
  radii.forEach((rad) => {
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  });

  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.142, 24, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#dad6ca';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', cx, cy - 148);
  ctx.fillText('8', cx, cy - 116);
  ctx.fillText('9', cx, cy - 84);
  ctx.fillText('10', cx, cy - 55);
  ctx.fillText('X', cx, cy);

  // Subtle corner masking-tape strips holding target paper to wood frame
  ctx.fillStyle = 'rgba(202,188,150,0.68)';
  ctx.fillRect(6, 18, 28, 12);
  ctx.fillRect(w - 34, 18, 28, 12);
  ctx.fillRect(6, h - 30, 28, 12);
  ctx.fillRect(w - 34, h - 30, 28, 12);

  albedo.update(true);
  bump.update(true);
  albedo.anisotropicFilteringLevel = 8;
  bump.anisotropicFilteringLevel = 4;
  return { albedo, bump };
}

function createSteelTargetTexture(scene: Scene): { albedo: DynamicTexture; bump: DynamicTexture } {
  const w = 512;
  const h = 768;
  const albedo = new DynamicTexture('trainSteelTargetTex', { width: w, height: h }, scene, true);
  const bump = new DynamicTexture('trainSteelTargetBmp', { width: w, height: h }, scene, true);
  const ctx = albedo.getContext() as unknown as CanvasRenderingContext2D;
  const ctxB = bump.getContext() as unknown as CanvasRenderingContext2D;

  // Clean brushed AR500 steel base + corner carriage bolts (sticker image draws on top once loaded)
  const drawSteelBaseAndBolts = () => {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0.0, '#444b52');
    grad.addColorStop(0.45, '#5b636b');
    grad.addColorStop(1.0, '#343a40');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctxB.fillStyle = '#808080';
    ctxB.fillRect(0, 0, w, h);

    const rand = makeSeededRand(4417);
    for (let i = 0; i < 420; i++) {
      const y = rand() * h;
      const len = 80 + rand() * 340;
      const x = rand() * (w - len * 0.4);
      ctx.strokeStyle = rand() > 0.5 ? 'rgba(220,230,240,0.065)' : 'rgba(15,18,22,0.085)';
      ctx.lineWidth = 1 + rand() * 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();

      const bv = 112 + Math.floor(rand() * 34);
      ctxB.strokeStyle = `rgb(${bv},${bv},${bv})`;
      ctxB.lineWidth = 1.2;
      ctxB.beginPath();
      ctxB.moveTo(x, y);
      ctxB.lineTo(x + len, y);
      ctxB.stroke();
    }

    // Heavy chamfered dark steel outer border
    ctx.strokeStyle = '#1d2125';
    ctx.lineWidth = 18;
    ctx.strokeRect(9, 9, w - 18, h - 18);
    ctx.strokeStyle = '#8d98a4';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, w - 40, h - 40);

    // Subtle painted corner carriage bolts mounting steel plate rigidly to the iron frame
    const bolts: Array<[number, number]> = [
      [44, 44],
      [w - 44, 44],
      [44, h - 44],
      [w - 44, h - 44],
    ];
    for (const [bx, by] of bolts) {
      ctx.fillStyle = '#202428';
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#737e88';
      ctx.beginPath();
      ctx.arc(bx - 2, by - 2, 8.5, 0, Math.PI * 2);
      ctx.fill();

      ctxB.fillStyle = '#d8d8d8';
      ctxB.beginPath();
      ctxB.arc(bx, by, 12, 0, Math.PI * 2);
      ctxB.fill();
    }
  };

  drawSteelBaseAndBolts();
  albedo.update(true);
  bump.update(true);
  albedo.anisotropicFilteringLevel = 8;
  bump.anisotropicFilteringLevel = 4;

  // Load uploaded operator portrait, remove pure-white background via border flood-fill,
  // crop tightly to the character cutout, and adhere it onto the steel plate like a crisp vinyl sticker.
  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const iw = img.naturalWidth || img.width;
        const ih = img.naturalHeight || img.height;
        if (!iw || !ih) return;

        const off = document.createElement('canvas');
        off.width = iw;
        off.height = ih;
        const octx = off.getContext('2d', { willReadFrequently: true });
        if (!octx) return;
        octx.drawImage(img, 0, 0, iw, ih);

        const imData = octx.getImageData(0, 0, iw, ih);
        const px = imData.data;
        const visited = new Uint8Array(iw * ih);
        const stack: number[] = [];

        const isBgWhite = (idx: number): boolean => {
          const p = idx * 4;
          const r = px[p];
          const g = px[p + 1];
          const b = px[p + 2];
          // Pure/near-white studio backdrop with very low saturation
          return r >= 232 && g >= 232 && b >= 232 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
        };

        // Seed flood-fill from all 4 outer borders
        for (let x = 0; x < iw; x++) {
          const top = x;
          const bot = (ih - 1) * iw + x;
          if (isBgWhite(top)) { visited[top] = 1; stack.push(top); }
          if (isBgWhite(bot)) { visited[bot] = 1; stack.push(bot); }
        }
        for (let y = 1; y < ih - 1; y++) {
          const l = y * iw;
          const r = y * iw + (iw - 1);
          if (isBgWhite(l)) { visited[l] = 1; stack.push(l); }
          if (isBgWhite(r)) { visited[r] = 1; stack.push(r); }
        }

        while (stack.length > 0) {
          const cur = stack.pop()!;
          px[cur * 4 + 3] = 0;
          const x = cur % iw;
          const y = (cur - x) / iw;
          if (x > 0) {
            const n = cur - 1;
            if (!visited[n] && isBgWhite(n)) { visited[n] = 1; stack.push(n); }
          }
          if (x + 1 < iw) {
            const n = cur + 1;
            if (!visited[n] && isBgWhite(n)) { visited[n] = 1; stack.push(n); }
          }
          if (y > 0) {
            const n = cur - iw;
            if (!visited[n] && isBgWhite(n)) { visited[n] = 1; stack.push(n); }
          }
          if (y + 1 < ih) {
            const n = cur + iw;
            if (!visited[n] && isBgWhite(n)) { visited[n] = 1; stack.push(n); }
          }
        }

        // Feather 1px anti-aliased fringe against white background so there is zero white halo on dark steel
        for (let y = 1; y < ih - 1; y++) {
          for (let x = 1; x < iw - 1; x++) {
            const i = y * iw + x;
            const p = i * 4;
            if (px[p + 3] === 0) continue;
            const nearBg =
              px[(i - 1) * 4 + 3] === 0 ||
              px[(i + 1) * 4 + 3] === 0 ||
              px[(i - iw) * 4 + 3] === 0 ||
              px[(i + iw) * 4 + 3] === 0;
            if (!nearBg) continue;
            const lum = (px[p] + px[p + 1] + px[p + 2]) / 3;
            if (lum > 185) {
              px[p + 3] = Math.round(px[p + 3] * Math.max(0.15, (250 - lum) / 65));
              px[p] = Math.round(px[p] * 0.45);
              px[p + 1] = Math.round(px[p + 1] * 0.45);
              px[p + 2] = Math.round(px[p + 2] * 0.45);
            }
          }
        }

        // Find tight character bounding box
        let minX = iw;
        let maxX = 0;
        let minY = ih;
        let maxY = 0;
        for (let y = 0; y < ih; y++) {
          for (let x = 0; x < iw; x++) {
            if (px[(y * iw + x) * 4 + 3] > 24) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX <= minX || maxY <= minY) return;
        octx.putImageData(imData, 0, 0);

        const cropW = maxX - minX + 1;
        const cropH = maxY - minY + 1;
        const maxDrawH = h * 0.88;
        const maxDrawW = w * 0.86;
        const scale = Math.min(maxDrawW / cropW, maxDrawH / cropH);
        const drawW = cropW * scale;
        const drawH = cropH * scale;
        const drawX = (w - drawW) * 0.5;
        const drawY = (h - drawH) * 0.52;

        // Re-draw clean steel base, then apply subtle contact shadow + crisp soldier sticker cutout
        drawSteelBaseAndBolts();
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 3;
        ctx.drawImage(off, minX, minY, cropW, cropH, drawX, drawY, drawW, drawH);
        ctx.restore();

        // Subtle steel sticker matte sheen & edge wear so it feels adhered onto AR500 steel
        albedo.update(true);
      } catch {
        // Keep brushed AR500 steel fallback if canvas extraction fails
      }
    };
    img.src = '/assets/aistudio/file_000000000d70920ea070d4b14e30ed6b_85c9032e.png';
  }

  return { albedo, bump };
}

function createSkyDomeTexture(scene: Scene): DynamicTexture {
  const w = 1024;
  const h = 512;
  const tex = new DynamicTexture('trainSkyTex', { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;

  // Clean, cloudless, realistic Rayleigh clear-daylight blue sky gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#124698');
  grad.addColorStop(0.18, '#1e60be');
  grad.addColorStop(0.36, '#3981dc');
  grad.addColorStop(0.50, '#62a4ec');
  grad.addColorStop(0.64, '#92c4f4');
  grad.addColorStop(0.79, '#c4dff7');
  grad.addColorStop(0.92, '#dfeefb');
  grad.addColorStop(1.0, '#e9f2fa');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  tex.update(false);
  return tex;
}

function createSunHaloTexture(scene: Scene): DynamicTexture {
  const size = 256;
  const tex = new DynamicTexture('trainSunHaloTex', size, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  const half = size * 0.5;
  ctx.clearRect(0, 0, size, size);
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,255,248,1.0)');
  grad.addColorStop(0.10, 'rgba(255,250,226,0.92)');
  grad.addColorStop(0.24, 'rgba(255,240,196,0.42)');
  grad.addColorStop(0.48, 'rgba(255,234,182,0.12)');
  grad.addColorStop(1.0, 'rgba(255,230,175,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  tex.hasAlpha = true;
  tex.update(false);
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
          // Clear zenith sky blue
          data[idx] = 52;
          data[idx + 1] = 118;
          data[idx + 2] = 218;
        } else if (f === 3) {
          // Cool dark concrete stone bounce (keeps undersides & shadowed walls realistic)
          data[idx] = 92;
          data[idx + 1] = 94;
          data[idx + 2] = 98;
        } else {
          const r = Math.round(186 * (1 - v) + 56 * v);
          const g = Math.round(212 * (1 - v) + 122 * v);
          const b = Math.round(238 * (1 - v) + 216 * v);
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
        }
        data[idx + 3] = 255;
      }
    }
    faces.push(data);
  }
  return new RawCubeTexture(
    scene,
    faces,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    Constants.TEXTURETYPE_UNSIGNED_BYTE,
    false,
    false,
    Texture.BILINEAR_SAMPLINGMODE
  );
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
  isMetal: boolean;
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
  scene.environmentIntensity = 0.22;

  const toSunDayDir = new Vector3(0.56, 0.62, 0.55).normalize();
  const toSunDuskDir = new Vector3(0.68, 0.24, 0.69).normalize();
  const shadowTarget = new Vector3(0, 1.5, 13.0);

  const hemiLight = new HemisphericLight('trainHemi', new Vector3(0.05, 1, -0.05), scene);
  const sunLight = new DirectionalLight('trainSun', toSunDayDir.scale(-1), scene);
  sunLight.position = shadowTarget.add(toSunDayDir.scale(58));
  // Tight orthographic shadow frustum covering the playable range with ~2.5cm texel sharpness
  sunLight.autoUpdateExtends = false;
  sunLight.autoCalcShadowZBounds = false;
  sunLight.orthoLeft = -26;
  sunLight.orthoRight = 26;
  sunLight.orthoTop = 32;
  sunLight.orthoBottom = -30;
  sunLight.shadowMinZ = 12;
  sunLight.shadowMaxZ = 108;

  let shadowGen: ShadowGenerator = new ShadowGenerator(1536, sunLight);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
  shadowGen.darkness = 0.0; // Block 100% of direct sun in occluded zones (only sky ambient remains)
  shadowGen.bias = 0.00028;
  shadowGen.normalBias = 0.012;
  const initTrainSMap = shadowGen.getShadowMap();
  if (initTrainSMap) initTrainSMap.refreshRate = 2;

  const registerShadowCaster = (mesh: AbstractMesh) => {
    if (!shadowCasters.includes(mesh)) {
      shadowCasters.push(mesh);
      shadowGen.addShadowCaster(mesh, false);
    }
  };

  // Clean, cloudless blue sky dome + crisp realistic sun disc & tight corona halo
  const skyTex = createSkyDomeTexture(scene);
  const skyDome = MeshBuilder.CreateSphere(
    'trainSkyDome',
    { diameter: 220, segments: 28, sideOrientation: Mesh.BACKSIDE },
    scene
  );
  const skyMat = new StandardMaterial('trainSkyMat', scene);
  skyMat.disableLighting = true;
  skyMat.emissiveTexture = skyTex;
  skyMat.fogEnabled = false;
  skyDome.material = skyMat;
  skyDome.isPickable = false;
  skyDome.infiniteDistance = true;
  skyDome.alwaysSelectAsActiveMesh = true;

  const sunHaloTex = createSunHaloTexture(scene);
  const sunGlow = MeshBuilder.CreatePlane('trainSunGlow', { size: 22 }, scene);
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

  const sunDisc = MeshBuilder.CreateDisc('trainSunDisc', { radius: 2.1, tessellation: 32 }, scene);
  const sunDiscMat = new StandardMaterial('trainSunDiscMat', scene);
  sunDiscMat.disableLighting = true;
  sunDiscMat.fogEnabled = false;
  sunDiscMat.backFaceCulling = false;
  sunDiscMat.emissiveColor = new Color3(1.0, 0.99, 0.94);
  sunDisc.material = sunDiscMat;
  sunDisc.billboardMode = Mesh.BILLBOARDMODE_ALL;
  sunDisc.isPickable = false;
  sunDisc.infiniteDistance = true;
  sunDisc.alwaysSelectAsActiveMesh = true;
  sunDisc.position.copyFrom(toSunDayDir.scale(96));

  disposableNodes.push(skyDome, skyMat, skyTex, sunHaloTex, sunGlow, sunGlowMat, sunDisc, sunDiscMat);

  // High-detail PBR materials with matched albedo & bump scales (zero broken DynamicTexture clones!)
  const concreteWallTex = createConcreteWallTextures(scene);
  const concreteWallMat = new PBRMaterial('trainConcreteWallMat', scene);
  concreteWallMat.albedoTexture = concreteWallTex.albedo;
  concreteWallMat.bumpTexture = concreteWallTex.bump;
  concreteWallMat.bumpTexture.level = 0.85;
  concreteWallMat.metallic = 0.03;
  concreteWallMat.roughness = 0.89;
  concreteWallMat.albedoColor = new Color3(0.96, 0.95, 0.93);

  const concreteSlabTex = createConcreteSlabTextures(scene);
  const concreteSlabMat = new PBRMaterial('trainConcreteSlabMat', scene);
  concreteSlabMat.albedoTexture = concreteSlabTex.albedo;
  concreteSlabMat.bumpTexture = concreteSlabTex.bump;
  concreteSlabMat.bumpTexture.level = 0.78;
  concreteSlabMat.metallic = 0.02;
  concreteSlabMat.roughness = 0.91;
  concreteSlabMat.albedoColor = new Color3(0.95, 0.94, 0.92);

  const woodTex = createWoodTextures(scene);
  const woodMat = new PBRMaterial('trainWoodMat', scene);
  woodMat.albedoTexture = woodTex.albedo;
  woodMat.bumpTexture = woodTex.bump;
  woodMat.bumpTexture.level = 0.92;
  woodMat.metallic = 0.01;
  woodMat.roughness = 0.87;
  woodMat.albedoColor = new Color3(0.96, 0.91, 0.84);

  const dirtTex = createConcreteStoneGroundTextures(scene);
  dirtTex.albedo.uScale = 24;
  dirtTex.albedo.vScale = 24;
  dirtTex.bump.uScale = 24;
  dirtTex.bump.vScale = 24;
  const dirtMat = new PBRMaterial('trainDirtMat', scene);
  dirtMat.albedoTexture = dirtTex.albedo;
  dirtMat.bumpTexture = dirtTex.bump;
  dirtMat.bumpTexture.level = 1.15;
  dirtMat.metallic = 0.02;
  dirtMat.roughness = 0.90;
  dirtMat.albedoColor = new Color3(0.95, 0.95, 0.94);

  const ammoBoxTex = createAmmoBoxTexture(scene);
  const ammoBoxMat = new PBRMaterial('trainAmmoBoxMat', scene);
  ammoBoxMat.albedoTexture = ammoBoxTex;
  ammoBoxMat.metallic = 0.42;
  ammoBoxMat.roughness = 0.54;

  const spareMagMat = new PBRMaterial('trainSpareMagMat', scene);
  spareMagMat.albedoColor = new Color3(0.12, 0.12, 0.13);
  spareMagMat.metallic = 0.62;
  spareMagMat.roughness = 0.42;

  const brassMat = new PBRMaterial('trainBrassMat', scene);
  brassMat.albedoColor = new Color3(0.84, 0.68, 0.28);
  brassMat.metallic = 0.85;
  brassMat.roughness = 0.25;

  const copperTipMat = new PBRMaterial('trainCopperMat', scene);
  copperTipMat.albedoColor = new Color3(0.72, 0.40, 0.22);
  copperTipMat.metallic = 0.75;
  copperTipMat.roughness = 0.32;

  const foliageTex = createFoliageTexture(scene);
  foliageTex.albedo.uScale = 2.4;
  foliageTex.albedo.vScale = 2.4;
  foliageTex.bump.uScale = 2.4;
  foliageTex.bump.vScale = 2.4;
  const foliageMat = new PBRMaterial('trainFoliageMat', scene);
  foliageMat.albedoTexture = foliageTex.albedo;
  foliageMat.bumpTexture = foliageTex.bump;
  foliageMat.bumpTexture.level = 0.72;
  foliageMat.metallic = 0.0;
  foliageMat.roughness = 0.88;

  const trunkMat = new PBRMaterial('trainTrunkMat', scene);
  trunkMat.albedoTexture = woodTex.albedo;
  trunkMat.bumpTexture = woodTex.bump;
  trunkMat.albedoColor = new Color3(0.42, 0.34, 0.26);
  trunkMat.metallic = 0.0;
  trunkMat.roughness = 0.94;

  const bulletHoleMat = new StandardMaterial('trainHoleMat', scene);
  bulletHoleMat.diffuseColor = new Color3(0.06, 0.06, 0.06);
  bulletHoleMat.specularColor = new Color3(0, 0, 0);

  disposableNodes.push(
    concreteWallTex.albedo,
    concreteWallTex.bump,
    concreteWallMat,
    concreteSlabTex.albedo,
    concreteSlabTex.bump,
    concreteSlabMat,
    woodTex.albedo,
    woodTex.bump,
    woodMat,
    dirtTex.albedo,
    dirtTex.bump,
    dirtMat,
    ammoBoxTex,
    ammoBoxMat,
    spareMagMat,
    brassMat,
    copperTipMat,
    foliageTex.albedo,
    foliageTex.bump,
    foliageMat,
    trunkMat,
    bulletHoleMat
  );

  // Ground height function: flat compacted sandy yard + sloped earth backstop berm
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
    return Math.sin(x * 0.35 + z * 0.27) * 0.015 + Math.cos(x * 0.82 - z * 0.65) * 0.008;
  };

  // Build terrain mesh with organic vertex-color tinting (packed center lanes, wall dust, grassy berm slope)
  const heights = new Float32Array((GRID_RES + 1) * (GRID_RES + 1));
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz <= GRID_RES; iz++) {
    const wz = -TERRAIN_HALF + iz * CELL_SIZE;
    for (let ix = 0; ix <= GRID_RES; ix++) {
      const wx = -TERRAIN_HALF + ix * CELL_SIZE;
      const wy = computeGroundHeight(wx, wz);
      heights[iz * (GRID_RES + 1) + ix] = wy;
      positions.push(wx, wy, wz);
      uvs.push((wx + TERRAIN_HALF) / (TERRAIN_HALF * 2), (wz + TERRAIN_HALF) / (TERRAIN_HALF * 2));

      // Natural weathered stone gray variation across the concrete stone range floor
      const n1 = Math.sin(wx * 0.23 + wz * 0.19) * 0.5 + 0.5;
      const n2 = Math.cos(wx * 0.61 - wz * 0.53) * 0.5 + 0.5;
      let r = 0.94 + (n1 - 0.5) * 0.12 + (n2 - 0.5) * 0.06;
      let g = 0.94 + (n1 - 0.5) * 0.12 + (n2 - 0.5) * 0.06;
      let b = 0.93 + (n1 - 0.5) * 0.11 + (n2 - 0.5) * 0.05;

      // Subtle darker boot-scuff wear down the center shooting lanes
      if (wz > -7.2 && wz < 32.0) {
        const laneWear = Math.exp(-((wx - 0.6) * (wx - 0.6)) / 24.0) * 0.08;
        r -= laneWear;
        g -= laneWear;
        b -= laneWear * 0.96;
      }

      // Ground contact ambient occlusion along the left & right concrete walls
      const wallDist = Math.max(0, 12.2 - Math.abs(wx));
      if (wallDist < 2.2) {
        const ao = (1 - wallDist / 2.2) * 0.24;
        r *= 1 - ao;
        g *= 1 - ao;
        b *= 1 - ao * 0.96;
      }

      // Berm slope transitions from cool concrete stone into darker earthy rock & dry scrub
      if (wz > BERM_START_Z - 1.2) {
        const bt = smoothstep(BERM_START_Z - 1.2, BERM_CREST_Z - 0.5, wz);
        const tuft = 0.65 + 0.35 * Math.sin(wx * 1.15 + wz * 0.95);
        const earthAmt = bt * 0.72;
        r = r * (1 - earthAmt) + (0.62 - tuft * 0.08) * earthAmt;
        g = g * (1 - earthAmt) + (0.58 - tuft * 0.05) * earthAmt;
        b = b * (1 - earthAmt) + (0.48 - tuft * 0.06) * earthAmt;
      }

      colors.push(clamp(r, 0.35, 1.0), clamp(g, 0.35, 1.0), clamp(b, 0.35, 1.0), 1.0);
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
  vData.colors = colors;
  vData.indices = indices;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  vData.normals = normals;
  vData.applyToMesh(terrainMesh);
  terrainMesh.material = dirtMat;
  terrainMesh.useVertexColors = true;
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

  /**
   * Adds an invisible thick movement barrier to `colliders` ONLY (NOT `taggedBoxes`),
   * so players/bots CANNOT jump, climb, or clip out of the training range while bullets
   * still hit the real concrete walls, dirt berm, wooden fence, and sky cleanly.
   */
  const addInvisibleBoundary = (
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ) => {
    colliders.push({ minX, maxX, minY, maxY, minZ, maxZ });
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
    opts?: {
      collide?: boolean;
      shadow?: boolean;
      rotY?: number;
      rotX?: number;
      rotZ?: number;
      uvTile?: [number, number];
      verticalGrain?: boolean;
    }
  ): Mesh => {
    const mesh = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    if (opts?.uvTile) {
      applyBoxWorldUVs(mesh, w, h, d, opts.uvTile[0], opts.uvTile[1], opts.verticalGrain);
    } else if (mat === concreteWallMat) {
      applyBoxWorldUVs(mesh, w, h, d, 4.6, 4.6, false);
    } else if (mat === concreteSlabMat) {
      applyBoxWorldUVs(mesh, w, h, d, 2.8, 2.8, false);
    } else if (mat === woodMat) {
      applyBoxWorldUVs(mesh, w, h, d, 2.0, 1.45, Boolean(opts?.verticalGrain));
    }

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

  // Covered Shooting Bay Concrete Floor Pad (raised slightly above y=0 to prevent Z-fighting)
  addBox('bayFloorSlab', 0, -0.032, -10.75, 25.0, 0.10, 7.6, concreteSlabMat, 'concrete', {
    collide: false,
    shadow: false,
    uvTile: [3.4, 3.4],
  });

  // Left, Right & Rear Concrete Perimeter Walls (crisp world-scaled poured concrete panels)
  addBox('leftConcreteWall', -12.45, 2.30, 14.8, 0.55, 4.75, 60.0, concreteWallMat, 'concrete', {
    uvTile: [5.0, 4.75],
  });
  addBox('rightConcreteWall', 12.45, 2.30, 14.8, 0.55, 4.75, 60.0, concreteWallMat, 'concrete', {
    uvTile: [5.0, 4.75],
  });
  addBox('rearConcreteWall', 0, 2.15, -14.65, 25.4, 4.45, 0.5, concreteWallMat, 'concrete', {
    uvTile: [5.0, 4.45],
  });

  // Thick Invisible Escape-Proof Containment Barriers (blocks jumping/climbing/corner-clipping EVERYWHERE!)
  // Left wall full-height barrier (y = -4..24)
  addInvisibleBoundary(-18.0, -12.02, -4.0, 24.0, -20.0, 48.0);
  // Right wall full-height barrier
  addInvisibleBoundary(12.02, 18.0, -4.0, 24.0, -20.0, 48.0);
  // Rear wall behind firing bay full-height barrier
  addInvisibleBoundary(-18.0, 18.0, -4.0, 24.0, -20.0, -13.95);
  // Backstop berm containment barrier: stops player at foot of berm so they can NEVER climb up or jump the fence
  addInvisibleBoundary(-18.0, 18.0, -4.0, 24.0, 33.4, 48.0);
  // Invisible ceiling cap over the entire playable range so no super-jump/exploit can leave the map
  addInvisibleBoundary(-18.0, 18.0, 5.2, 14.0, -20.0, 48.0);

  // Covered Firing Bay Timber Roof & Support Posts (proper vertical grain on upright posts!)
  addBox('bayRoofDeck', 0, 3.38, -10.85, 24.8, 0.16, 7.4, woodMat, 'wood', {
    uvTile: [2.4, 1.8],
  });
  for (let rx = -10.5; rx <= 10.5; rx += 3.0) {
    addBox(`bayRafter_${rx}`, rx, 3.16, -10.85, 0.16, 0.28, 7.3, woodMat, 'wood', {
      uvTile: [2.2, 0.9],
    });
  }
  addBox('bayHeaderFront', 0, 2.98, -7.55, 24.6, 0.24, 0.22, woodMat, 'wood', {
    uvTile: [2.4, 0.85],
  });
  addBox('bayHeaderMid', 0, 3.02, -10.8, 24.6, 0.22, 0.20, woodMat, 'wood', {
    uvTile: [2.4, 0.85],
  });
  addBox('bayHeaderRear', 0, 3.02, -14.15, 24.6, 0.22, 0.20, woodMat, 'wood', {
    uvTile: [2.4, 0.85],
  });
  const postXs = [-11.3, -4.3, 4.3, 11.3];
  postXs.forEach((px, idx) => {
    addBox(`bayPostFront_${idx}`, px, 1.48, -7.55, 0.22, 2.98, 0.22, woodMat, 'wood', {
      uvTile: [2.2, 1.2],
      verticalGrain: true,
    });
    addBox(`bayPostRear_${idx}`, px, 1.48, -14.1, 0.22, 2.98, 0.22, woodMat, 'wood', {
      uvTile: [2.2, 1.2],
      verticalGrain: true,
    });
  });

  // Two Smooth Cast-Concrete Shooting Tables (Mesas) under the Firing Bay
  const BENCH_TOP_Y = 0.92;
  addBox('leftBenchTop', -3.35, 0.85, -8.75, 2.55, 0.14, 1.08, concreteSlabMat, 'concrete', {
    uvTile: [2.2, 2.2],
  });
  addBox('leftBenchLegL', -4.25, 0.39, -8.75, 0.34, 0.78, 0.86, concreteSlabMat, 'concrete', {
    uvTile: [2.0, 2.0],
  });
  addBox('leftBenchLegR', -2.45, 0.39, -8.75, 0.34, 0.78, 0.86, concreteSlabMat, 'concrete', {
    uvTile: [2.0, 2.0],
  });

  addBox('mainBenchTop', 1.45, 0.85, -8.65, 3.95, 0.14, 1.12, concreteSlabMat, 'concrete', {
    uvTile: [2.4, 2.4],
  });
  addBox('mainBenchLegL', 0.12, 0.39, -8.65, 0.36, 0.78, 0.88, concreteSlabMat, 'concrete', {
    uvTile: [2.0, 2.0],
  });
  addBox('mainBenchLegR', 2.82, 0.39, -8.65, 0.36, 0.78, 0.88, concreteSlabMat, 'concrete', {
    uvTile: [2.0, 2.0],
  });

  // Props on right concrete bench matching the reference image
  addBox('benchAmmoBox', 2.96, BENCH_TOP_Y + 0.11, -8.98, 0.34, 0.22, 0.20, ammoBoxMat, 'metal', {
    collide: false,
    rotY: -0.18,
  });
  addBox('benchAmmoBoxLatch', 2.96, BENCH_TOP_Y + 0.225, -8.98, 0.36, 0.03, 0.21, spareMagMat, 'metal', {
    collide: false,
    rotY: -0.18,
  });
  addBox('benchSpareMag', 3.24, BENCH_TOP_Y + 0.02, -8.42, 0.08, 0.035, 0.22, spareMagMat, 'metal', {
    collide: false,
    rotY: 0.42,
  });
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

  // Left-side wooden plank stall structures & stacked wooden steps
  addBox('leftWoodBenchBack', -8.8, 0.56, -5.8, 6.2, 1.12, 0.35, woodMat, 'wood', { uvTile: [2.2, 1.4] });
  addBox('leftWoodStallWall1', -9.4, 1.25, 1.2, 5.4, 2.5, 0.20, woodMat, 'wood', { uvTile: [2.2, 1.5] });
  addBox('leftWoodStallWall2', -9.4, 1.25, 6.2, 5.4, 2.5, 0.20, woodMat, 'wood', { uvTile: [2.2, 1.5] });
  addBox('leftWoodStallFront', -6.8, 0.92, 3.7, 0.20, 1.84, 5.1, woodMat, 'wood', { uvTile: [2.2, 1.5] });
  addBox('leftWoodStallDivider', -9.5, 1.25, 3.7, 0.20, 2.5, 4.9, woodMat, 'wood', { uvTile: [2.2, 1.5] });
  for (let s = 0; s < 4; s++) {
    addBox(`leftWoodStep_${s}`, -8.35, 0.18 + s * 0.32, 3.6 + s * 0.42, 1.9, 0.34, 0.55, woodMat, 'wood', {
      uvTile: [1.8, 1.2],
    });
  }

  // Right-side low wooden plank wainscoting + leaning planks
  addBox('rightWoodWainscotNear', 12.02, 0.95, -2.5, 0.18, 1.9, 10.5, woodMat, 'wood', { uvTile: [2.4, 1.5] });
  addBox('rightWoodWainscotMid', 12.02, 0.95, 10.2, 0.18, 1.9, 14.5, woodMat, 'wood', { uvTile: [2.4, 1.5] });
  for (let b = 0; b < 5; b++) {
    addBox(`rightWoodPost_${b}`, 11.88, 1.05, -5.5 + b * 5.2, 0.22, 2.1, 0.22, woodMat, 'wood', {
      uvTile: [2.2, 1.1],
      verticalGrain: true,
    });
  }
  addBox('rightLeanPlank1', 11.96, 1.05, 15.2, 0.08, 2.1, 0.42, woodMat, 'wood', {
    collide: false,
    rotZ: 0.16,
    uvTile: [2.0, 1.1],
    verticalGrain: true,
  });
  addBox('rightLeanPlank2', 11.94, 1.02, 15.68, 0.08, 2.04, 0.42, woodMat, 'wood', {
    collide: false,
    rotZ: 0.18,
    uvTile: [2.0, 1.1],
    verticalGrain: true,
  });

  // Horizontal wooden fence along the top of the backstop dirt berm
  const fenceY = BERM_HEIGHT + 0.68;
  for (let p = 0; p < 3; p++) {
    addBox(`bermFenceRail_${p}`, 0, BERM_HEIGHT + 0.32 + p * 0.42, BERM_CREST_Z + 0.45, 25.2, 0.24, 0.10, woodMat, 'wood', {
      uvTile: [2.6, 0.85],
    });
  }
  for (let fx = -11.8; fx <= 11.9; fx += 3.35) {
    addBox(`bermFencePost_${fx}`, fx, fenceY, BERM_CREST_Z + 0.35, 0.22, 1.55, 0.22, woodMat, 'wood', {
      uvTile: [1.8, 1.0],
      verticalGrain: true,
    });
  }

  // Textured trees behind left concrete wall under the clear blue sky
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

    for (let c = 0; c < 4; c++) {
      const crown = MeshBuilder.CreateSphere(
        `bgTreeCrown_${idx}_${c}`,
        { diameter: td.r * (1.82 - c * 0.19), segments: 8 },
        scene
      );
      crown.position.set(
        td.x + (c === 1 ? -1.05 : c === 2 ? 1.0 : c === 3 ? -0.35 : 0.15),
        td.h * 0.66 + c * 0.72,
        td.z + (c === 1 ? 0.65 : c === 2 ? -0.55 : c === 3 ? -0.75 : 0.1)
      );
      crown.scaling.set(1.18, 0.84, 1.12);
      crown.material = foliageMat;
      crown.isPickable = false;
      crown.freezeWorldMatrix();
      registerShadowCaster(crown);
      disposableNodes.push(crown);
    }
  });

  // ALL Training Range Targets are now rigid AR500 Metallic Steel Targets (Alvos Metálicos Fixos)
  // bearing the uploaded operator character sticker cutout.
  // They NEVER move or wobble on impact — only emit metallic sparks, lead-splatter marks, and distance-attenuated clang audio.
  const plates: TargetPlateEntity[] = [];
  const steelTex = createSteelTargetTexture(scene);
  const steelPlateMat = new PBRMaterial('trainSteelPlateMat', scene);
  steelPlateMat.albedoTexture = steelTex.albedo;
  steelPlateMat.bumpTexture = steelTex.bump;
  steelPlateMat.bumpTexture.level = 0.42;
  steelPlateMat.metallic = 0.72;
  steelPlateMat.roughness = 0.46;

  const steelStandMat = new PBRMaterial('trainSteelStandMat', scene);
  steelStandMat.albedoColor = new Color3(0.14, 0.15, 0.16);
  steelStandMat.metallic = 0.82;
  steelStandMat.roughness = 0.54;

  const steelHitMarkMat = new StandardMaterial('trainSteelHitMarkMat', scene);
  steelHitMarkMat.diffuseColor = new Color3(0.76, 0.78, 0.82);
  steelHitMarkMat.specularColor = new Color3(0.45, 0.45, 0.48);

  disposableNodes.push(steelTex.albedo, steelTex.bump, steelPlateMat, steelStandMat, steelHitMarkMat);

  const metalTargetDefs = [
    { x: -3.35, z: 3.2, yaw: 0.14 },   // Close (~14.5m from spawn)
    { x: 1.15, z: 11.8, yaw: -0.05 },  // Near-mid (~23.2m from spawn)
    { x: 4.65, z: 13.6, yaw: -0.10 },  // Mid-right (~25.4m from spawn)
    { x: -4.25, z: 16.5, yaw: 0.08 },  // Mid-left (~28.2m from spawn)
    { x: 6.45, z: 17.5, yaw: -0.10 },  // Mid-far right (~29.6m from spawn)
    { x: 1.85, z: 18.8, yaw: -0.04 },  // Mid-far center (~30.2m from spawn)
    { x: -1.45, z: 22.8, yaw: 0.04 },  // Far-left (~34.2m from spawn)
    { x: 3.95, z: 26.8, yaw: -0.06 },  // Far-right (~38.4m from spawn)
    { x: -0.45, z: 29.8, yaw: 0.02 },  // Deep far center (~41.1m from spawn)
  ];
  const METAL_W = 0.82;
  const METAL_H = 1.24;
  const METAL_CENTER_Y = 1.08;

  metalTargetDefs.forEach((md, mIdx) => {
    const index = plates.length;
    const gy = getGroundHeight(md.x, md.z);
    const standGroup = new TransformNode(`steelTargetStand_${mIdx}`, scene);
    standGroup.position.set(md.x, gy, md.z);
    standGroup.rotation.y = md.yaw;

    // Heavy welded steel base feet anchored flat into the ground
    const baseL = MeshBuilder.CreateBox(`steelBaseL_${mIdx}`, { width: 0.11, height: 0.06, depth: 0.82 }, scene);
    baseL.position.set(-0.28, 0.03, 0);
    baseL.parent = standGroup;
    baseL.material = steelStandMat;
    baseL.isPickable = false;
    registerShadowCaster(baseL);

    const baseR = MeshBuilder.CreateBox(`steelBaseR_${mIdx}`, { width: 0.11, height: 0.06, depth: 0.82 }, scene);
    baseR.position.set(0.28, 0.03, 0);
    baseR.parent = standGroup;
    baseR.material = steelStandMat;
    baseR.isPickable = false;
    registerShadowCaster(baseR);

    const baseCross = MeshBuilder.CreateBox(`steelBaseCross_${mIdx}`, { width: 0.72, height: 0.06, depth: 0.10 }, scene);
    baseCross.position.set(0, 0.04, 0);
    baseCross.parent = standGroup;
    baseCross.material = steelStandMat;
    baseCross.isPickable = false;

    const strutL = MeshBuilder.CreateBox(`steelStrutL_${mIdx}`, { width: 0.065, height: 1.42, depth: 0.065 }, scene);
    strutL.position.set(-0.24, 0.74, 0.065);
    strutL.parent = standGroup;
    strutL.material = steelStandMat;
    strutL.isPickable = false;
    registerShadowCaster(strutL);

    const strutR = MeshBuilder.CreateBox(`steelStrutR_${mIdx}`, { width: 0.065, height: 1.42, depth: 0.065 }, scene);
    strutR.position.set(0.24, 0.74, 0.065);
    strutR.parent = standGroup;
    strutR.material = steelStandMat;
    strutR.isPickable = false;
    registerShadowCaster(strutR);

    const braceL = MeshBuilder.CreateBox(`steelBraceL_${mIdx}`, { width: 0.05, height: 0.92, depth: 0.05 }, scene);
    braceL.position.set(-0.24, 0.36, 0.24);
    braceL.rotation.x = -0.44;
    braceL.parent = standGroup;
    braceL.material = steelStandMat;
    braceL.isPickable = false;

    const braceR = MeshBuilder.CreateBox(`steelBraceR_${mIdx}`, { width: 0.05, height: 0.92, depth: 0.05 }, scene);
    braceR.position.set(0.24, 0.36, 0.24);
    braceR.rotation.x = -0.44;
    braceR.parent = standGroup;
    braceR.material = steelStandMat;
    braceR.isPickable = false;

    const topBar = MeshBuilder.CreateBox(`steelTopBar_${mIdx}`, { width: 0.62, height: 0.065, depth: 0.07 }, scene);
    topBar.position.set(0, 1.42, 0.065);
    topBar.parent = standGroup;
    topBar.material = steelStandMat;
    topBar.isPickable = false;

    // Rigid fixed mount node (zero wobble)
    const pivot = new TransformNode(`steelPivot_${mIdx}`, scene);
    pivot.parent = standGroup;
    pivot.position.set(0, 0.34, 0);

    const boardMesh = MeshBuilder.CreateBox(
      `steelBoard_${mIdx}`,
      { width: METAL_W, height: METAL_H, depth: 0.055 },
      scene
    );
    boardMesh.parent = pivot;
    boardMesh.position.set(0, METAL_CENTER_Y - 0.34, 0);
    boardMesh.material = steelPlateMat;
    boardMesh.receiveShadows = true;
    boardMesh.isPickable = false;
    registerShadowCaster(boardMesh);

    disposableNodes.push(
      standGroup,
      baseL,
      baseR,
      baseCross,
      strutL,
      strutR,
      braceL,
      braceR,
      topBar,
      pivot,
      boardMesh
    );

    plates.push({
      index,
      x: md.x,
      z: md.z,
      yaw: md.yaw,
      centerY: gy + METAL_CENTER_Y,
      width: METAL_W,
      height: METAL_H,
      pivot,
      boardMesh,
      standGroup,
      wobbleAngle: 0,
      wobbleVel: 0,
      isMetal: true,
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
    // Metallic AR500 targets are completely rigid and NEVER move or wobble when shot
    if (!p.isMetal) {
      p.wobbleVel += 3.8;
    }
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

    const hole = MeshBuilder.CreateDisc(
      `plateHole_${plateIndex}_${p.holeMarkers.length}`,
      { radius: p.isMetal ? 0.017 : 0.015, tessellation: 8 },
      scene
    );
    hole.parent = p.boardMesh;
    hole.position.set(clampedX, ly, p.isMetal ? -0.03 : -0.025);
    hole.rotation.y = Math.PI;
    hole.material = p.isMetal ? steelHitMarkMat : bulletHoleMat;
    hole.isPickable = false;
    p.holeMarkers.push(hole);
  };

  const raycastTargetPlate = (origin: Vector3, dir: Vector3, maxDist: number): PlateHitResult | null => {
    if (!platesVisible) return null;
    let best: PlateHitResult | null = null;
    let bestDist = maxDist;

    for (let i = 0; i < plates.length; i++) {
      const p = plates[i];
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
      if (t <= 0.001 || t >= bestDist) continue;

      const hx = lox + ldx * t;
      const hy = oy + dir.y * t;
      if (Math.abs(hx) > p.width * 0.5 || Math.abs(hy) > p.height * 0.5) continue;

      const normY = (p.height * 0.5 - hy) / p.height;
      const normX = hx / (p.width * 0.5);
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
        isMetal: p.isMetal,
      };
    }

    return best;
  };

  // Bench slots for all 4 weapons placed on top of the two concrete benches
  const benchSlots: BenchWeaponSlot[] = [
    { weaponId: 'glock', x: -3.55, y: BENCH_TOP_Y, z: -8.74, yaw: 0.30, label: 'Glock 19' },
    { weaponId: 'ak', x: -0.10, y: BENCH_TOP_Y, z: -8.62, yaw: 0.22, label: 'AK-74' },
    { weaponId: 'shotgun', x: 1.15, y: BENCH_TOP_Y, z: -8.56, yaw: -0.18, label: 'Escopeta 12G' },
    { weaponId: 'sniper', x: 2.35, y: BENCH_TOP_Y, z: -8.46, yaw: 0.14, label: 'M24 Sniper' },
  ];

  // Static world materials & per-material natural bump preservation
  const staticWorldMats: PBRMaterial[] = [
    concreteWallMat,
    concreteSlabMat,
    woodMat,
    dirtMat,
    ammoBoxMat,
    spareMagMat,
    brassMat,
    copperTipMat,
    foliageMat,
    trunkMat,
    steelPlateMat,
    steelStandMat,
  ];
  const savedBumpTextures = new Map<PBRMaterial, { tex: BaseTexture | null; level: number }>();
  staticWorldMats.forEach((m) => {
    savedBumpTextures.set(m, {
      tex: m.bumpTexture,
      level: m.bumpTexture ? m.bumpTexture.level : 0.72,
    });
  });

  scene.fogMode = Scene.FOGMODE_EXP2;

  const applyLightingPreset = (preset: LightingPreset) => {
    if (preset === 'overcast') {
      // Crystal-clear cloudless daylight sky with crisp real-world sun vs cool-blue shadow contrast
      skyDome.isVisible = true;
      sunDisc.isVisible = true;
      sunGlow.isVisible = true;
      sunDisc.position.copyFrom(toSunDayDir.scale(96));
      sunGlow.position.copyFrom(toSunDayDir.scale(98));
      sunDiscMat.emissiveColor = new Color3(1.0, 0.99, 0.94);
      sunGlowMat.emissiveColor = new Color3(1.0, 0.97, 0.88);
      skyMat.emissiveColor = new Color3(1, 1, 1);
      scene.clearColor = new Color4(0.38, 0.64, 0.92, 1.0);
      scene.fogColor = new Color3(0.72, 0.84, 0.96);
      scene.fogDensity = 0.0007;
      hemiLight.intensity = 0.24;
      hemiLight.diffuse = new Color3(0.46, 0.66, 0.96);
      hemiLight.groundColor = new Color3(0.11, 0.12, 0.14);
      sunLight.intensity = 3.65;
      sunLight.diffuse = new Color3(1.0, 0.96, 0.89);
      sunLight.direction = toSunDayDir.scale(-1);
      sunLight.position = shadowTarget.add(toSunDayDir.scale(58));
      scene.environmentIntensity = 0.22;
    } else if (preset === 'dusk') {
      skyDome.isVisible = true;
      sunDisc.isVisible = true;
      sunGlow.isVisible = true;
      sunDisc.position.copyFrom(toSunDuskDir.scale(96));
      sunGlow.position.copyFrom(toSunDuskDir.scale(98));
      sunDiscMat.emissiveColor = new Color3(1.0, 0.64, 0.34);
      sunGlowMat.emissiveColor = new Color3(1.0, 0.52, 0.24);
      skyMat.emissiveColor = new Color3(0.56, 0.42, 0.38);
      scene.clearColor = new Color4(0.30, 0.24, 0.24, 1.0);
      scene.fogColor = new Color3(0.36, 0.28, 0.25);
      scene.fogDensity = 0.0045;
      hemiLight.intensity = 0.18;
      hemiLight.diffuse = new Color3(0.56, 0.50, 0.64);
      hemiLight.groundColor = new Color3(0.08, 0.07, 0.08);
      sunLight.intensity = 2.65;
      sunLight.diffuse = new Color3(1.0, 0.58, 0.32);
      sunLight.direction = toSunDuskDir.scale(-1);
      sunLight.position = shadowTarget.add(toSunDuskDir.scale(58));
      scene.environmentIntensity = 0.16;
    } else {
      skyDome.isVisible = false;
      sunDisc.isVisible = false;
      sunGlow.isVisible = false;
      scene.clearColor = new Color4(0.012, 0.018, 0.032, 1.0);
      scene.fogColor = new Color3(0.014, 0.020, 0.036);
      scene.fogDensity = 0.018;
      hemiLight.intensity = 0.05;
      hemiLight.diffuse = new Color3(0.18, 0.26, 0.46);
      hemiLight.groundColor = new Color3(0.01, 0.01, 0.02);
      sunLight.intensity = 0.45;
      sunLight.diffuse = new Color3(0.52, 0.66, 0.96);
      sunLight.direction = new Vector3(0.35, -0.82, -0.45).normalize();
      sunLight.position = shadowTarget.subtract(sunLight.direction.scale(58));
      scene.environmentIntensity = 0.04;
    }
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
        const saved = savedBumpTextures.get(m);
        if (!saved) return;
        m.maxSimultaneousLights = isPerf ? 4 : 6;
        if (bumpScale <= 0) {
          m.bumpTexture = null;
        } else {
          m.bumpTexture = saved.tex;
          if (saved.tex) saved.tex.level = saved.level * bumpScale;
        }
      });
    }

    if (appliedShadowQuality !== shadowQuality) {
      appliedShadowQuality = shadowQuality;
      const targetSize =
        shadowQuality === 'off' ? 0 : shadowQuality === 'low' ? 512 : shadowQuality === 'high' ? 1536 : 2048;
      if (targetSize === 0) {
        scene.shadowsEnabled = false;
        sunLight.shadowEnabled = false;
        const sMap = shadowGen.getShadowMap();
        if (sMap) sMap.refreshRate = 0;
      } else {
        scene.shadowsEnabled = true;
        sunLight.shadowEnabled = true;
        if (shadowGen.getShadowMap()?.getSize().width !== targetSize) {
          shadowGen.dispose();
          shadowGen = new ShadowGenerator(targetSize, sunLight);
          shadowGen.usePercentageCloserFiltering = shadowQuality !== 'low';
          if (shadowQuality !== 'low') {
            shadowGen.filteringQuality =
              shadowQuality === 'ultra' ? ShadowGenerator.QUALITY_HIGH : ShadowGenerator.QUALITY_MEDIUM;
          }
          shadowGen.darkness = 0.0;
          shadowGen.bias = 0.00028;
          shadowGen.normalBias = 0.012;
          shadowCasters.forEach((m) => shadowGen.addShadowCaster(m, false));
        }
        const sMap = shadowGen.getShadowMap();
        if (sMap) sMap.refreshRate = shadowQuality === 'low' ? 2 : 1;
      }
    }
  };

  // Raycast helpers against real physical boxes (`taggedBoxes`) + ground heightfield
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
          bestSurface = hz < BERM_START_Z ? 'concrete' : 'mud';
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
      outFloor.surface = z < BERM_START_Z ? 'concrete' : 'mud';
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
        if (p.isMetal) continue;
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
