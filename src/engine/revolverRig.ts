import {
  AbstractMesh,
  Color3,
  Constants,
  Mesh,
  MeshBuilder,
  MeshoptCompression,
  PBRMaterial,
  RawTexture,
  Scene,
  Texture,
  TransformNode,
  VertexBuffer,
  VertexData,
  type Node as BabylonNode,
} from '@babylonjs/core';
import { resolvePublicAssetUrl } from '../types/bodycam';

let meshoptConfigured = false;

export function configureMeshoptDecoder(): void {
  if (meshoptConfigured) return;
  meshoptConfigured = true;
  MeshoptCompression.Configuration = {
    decoder: {
      url: resolvePublicAssetUrl('/assets/meshopt_decoder.js'),
    },
  };
}

// Calibrated in raw glTF vertex coordinates of /soldado/revolve_38_special.glb:
// - Raw +Z transforms to camera-LEFT (-X) in pistol/bodycam space via __root__ + -90deg Y orient.
// - Swung-out cylinder origin in source GLB sits at (CY_OPEN, CZ_OPEN), R ≈ 0.1225
// - Closed position inside the frame window sits centered at (CY_CLOSED, CZ_CLOSED)
export const REVOLVER_CYL_OPEN_Y = 0.0467;
export const REVOLVER_CYL_OPEN_Z = -0.0453;
export const REVOLVER_CYL_CLOSED_Y = 0.2366;
export const REVOLVER_CYL_CLOSED_Z = -0.1789;
// Crane/yoke pivot below barrel so the cylinder swings out ~93deg strictly to the LEFT side of the frame
export const REVOLVER_CRANE_HINGE_Y = 0.0846;
export const REVOLVER_CRANE_HINGE_Z = -0.1789;
export const REVOLVER_CRANE_RADIUS = REVOLVER_CYL_CLOSED_Y - REVOLVER_CRANE_HINGE_Y;
export const REVOLVER_BORE_Y = 0.29;
export const REVOLVER_BORE_Z = -0.1789;
export const REVOLVER_FRONT_SIGHT_Y = 0.4107;
export const REVOLVER_REAR_SIGHT_Y = 0.394;

// Calibrated 5-chamber geometry in cylinderMesh local coordinates (axis along X, rear at +0.015, front at -0.283):
export const REVOLVER_CHAMBER_RADIUS = 0.0744;
export const REVOLVER_CHAMBER_BASE_ANGLE = (36 * Math.PI) / 180; // Slot 0 = +36 deg (top-outer LEFT loading window)
export const REVOLVER_CHAMBER_STEP_RAD = (Math.PI * 2) / 5;

export type RevolverChamberState = 'empty' | 'spent' | 'live';

const detailTextureByScene = new WeakMap<Scene, RawTexture>();

function getRevolverMicroDetailTexture(scene: Scene): RawTexture {
  const existing = detailTextureByScene.get(scene);
  if (existing) {
    return existing;
  }
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  let seed = 133791;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Precompute subtle horizontal brushed-steel lines + fine machined steel micro-grain
  const rowBrush = new Float32Array(size);
  for (let y = 0; y < size; y++) {
    rowBrush[y] = (nextRand() - 0.5) * 0.42 + Math.sin(y * 0.65) * 0.14;
  }
  const heightField = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fine = (nextRand() - 0.5) * 0.45;
      const streak = Math.sin((x / size) * Math.PI * 2 + y * 0.17) * 0.12;
      heightField[y * size + x] = rowBrush[y] + fine + streak;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = heightField[y * size + xp] - heightField[y * size + xm];
      const dy = heightField[yp * size + x] - heightField[ym * size + x];
      // Babylon DetailMap packing: R = albedo detail, G = normal Y, B = roughness detail, A = normal X
      const nx = Math.max(0, Math.min(255, Math.round((0.5 - dx * 0.28) * 255)));
      const ny = Math.max(0, Math.min(255, Math.round((0.5 - dy * 0.42) * 255)));
      const albedoDet = Math.max(
        0,
        Math.min(255, Math.round((0.5 + heightField[y * size + x] * 0.18) * 255))
      );
      const roughDet = Math.max(
        0,
        Math.min(255, Math.round((0.5 - rowBrush[y] * 0.22) * 255))
      );
      const idx = (y * size + x) * 4;
      data[idx] = albedoDet;
      data[idx + 1] = ny;
      data[idx + 2] = roughDet;
      data[idx + 3] = nx;
    }
  }

  const tex = new RawTexture(
    data,
    size,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = 'revolverMicroSteelDetailTex';
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 14;
  tex.vScale = 14;
  tex.onDisposeObservable.addOnce(() => {
    if (detailTextureByScene.get(scene) === tex) {
      detailTextureByScene.delete(scene);
    }
  });
  detailTextureByScene.set(scene, tex);
  return tex;
}

function getRevolverWoodGrainDetailTexture(scene: Scene): RawTexture {
  const key = `${scene.uid}_revWoodDetail`;
  const existing = detailTextureByScene.get(scene);
  void key;
  void existing;
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  let seed = 948271;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const heightField = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * Math.PI * 2;
      // Fine diamond grip checkering + subtle open wood pore micro-texture
      const d1 = Math.sin(nx * 26 + ny * 26);
      const d2 = Math.sin(nx * 26 - ny * 26);
      const diamond = Math.min(d1, d2) * 0.42;
      const pore = Math.sin(nx * 6 + Math.sin(ny * 3) * 1.4) * 0.22 + (nextRand() - 0.5) * 0.24;
      heightField[y * size + x] = diamond * 0.72 + pore * 0.28;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = heightField[y * size + xp] - heightField[y * size + xm];
      const dy = heightField[yp * size + x] - heightField[ym * size + x];
      const nx = Math.max(0, Math.min(255, Math.round((0.5 - dx * 0.36) * 255)));
      const ny = Math.max(0, Math.min(255, Math.round((0.5 - dy * 0.36) * 255)));
      const h = heightField[y * size + x];
      const albedoDet = Math.max(0, Math.min(255, Math.round((0.5 + h * 0.26) * 255)));
      const roughDet = Math.max(0, Math.min(255, Math.round((0.52 - h * 0.20) * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = albedoDet;
      data[idx + 1] = ny;
      data[idx + 2] = roughDet;
      data[idx + 3] = nx;
    }
  }

  const tex = new RawTexture(
    data,
    size,
    size,
    Constants.TEXTUREFORMAT_RGBA,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = 'revolverWalnutCheckeringTex';
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = 10;
  tex.vScale = 10;
  return tex;
}

export function enhanceRevolverMaterial(
  mat: PBRMaterial,
  scene: Scene,
  tag: string
): PBRMaterial {
  const silver = mat.clone(`${tag}_revolverSilverMat`);
  // Drop the dark baked charcoal albedo/roughness maps from the scan so stainless silver gleams cleanly
  if (silver.albedoTexture && silver.albedoTexture !== mat.albedoTexture) {
    silver.albedoTexture.dispose();
  }
  silver.albedoTexture = null;
  if (silver.metallicTexture && silver.metallicTexture !== mat.metallicTexture) {
    silver.metallicTexture.dispose();
  }
  silver.metallicTexture = null;
  if (silver.bumpTexture && silver.bumpTexture !== mat.bumpTexture) {
    silver.bumpTexture.dispose();
  }
  silver.bumpTexture = mat.bumpTexture;
  if (silver.ambientTexture && silver.ambientTexture !== mat.ambientTexture) {
    silver.ambientTexture.dispose();
  }
  // Keep subtle scan AO in flutes/recesses without darkening flat silver steel
  silver.ambientTexture = mat.metallicTexture ?? mat.ambientTexture;
  silver.ambientTextureStrength = 0.34;
  silver.useAmbientOcclusionFromMetallicTextureRed = Boolean(mat.metallicTexture);

  // Polished / brushed stainless silver steel look
  silver.albedoColor = new Color3(0.84, 0.86, 0.90);
  silver.metallic = 0.96;
  silver.roughness = 0.21;
  silver.useRoughnessFromMetallicTextureGreen = false;
  silver.useMetallnessFromMetallicTextureBlue = false;
  silver.metallicF0Factor = 0.98;
  silver.directIntensity = 1.46;
  silver.environmentIntensity = 1.38;
  silver.specularIntensity = 1.32;
  silver.maxSimultaneousLights = 10;
  silver.backFaceCulling = false;

  if (silver.bumpTexture) {
    silver.bumpTexture.level = 1.15;
  }

  // Crisp oiled stainless clearcoat sheen along fluted cylinder, top strap, and barrel rib
  silver.clearCoat.isEnabled = true;
  silver.clearCoat.intensity = 0.42;
  silver.clearCoat.roughness = 0.12;
  silver.clearCoat.indexOfRefraction = 1.56;
  silver.clearCoat.isTintEnabled = true;
  silver.clearCoat.tintColor = new Color3(0.95, 0.97, 1.0);

  // Brushed stainless anisotropic highlights
  silver.anisotropy.isEnabled = true;
  silver.anisotropy.intensity = 0.46;

  // High-frequency machined brushed-steel grain for close-up inspection
  const detailTex = getRevolverMicroDetailTexture(scene);
  silver.detailMap.isEnabled = true;
  silver.detailMap.texture = detailTex;
  silver.detailMap.diffuseBlendLevel = 0.12;
  silver.detailMap.bumpLevel = 0.28;
  silver.detailMap.roughnessBlendLevel = 0.22;

  return silver;
}

function createRevolverWoodGripMaterial(
  baseBump: PBRMaterial['bumpTexture'],
  scene: Scene,
  tag: string
): { material: PBRMaterial; detailTex: RawTexture } {
  const woodMat = new PBRMaterial(`${tag}_revolverWoodMat`, scene);
  // Warm walnut wood base multiplied with 3D object-space wood-grain vertex colors on gripMesh
  woodMat.albedoColor = new Color3(0.96, 0.90, 0.86);
  woodMat.metallic = 0.03;
  woodMat.roughness = 0.52;
  woodMat.directIntensity = 1.28;
  woodMat.environmentIntensity = 1.15;
  woodMat.specularIntensity = 0.92;
  woodMat.maxSimultaneousLights = 10;
  woodMat.backFaceCulling = false;

  if (baseBump) {
    woodMat.bumpTexture = baseBump;
  }

  woodMat.clearCoat.isEnabled = true;
  woodMat.clearCoat.intensity = 0.22;
  woodMat.clearCoat.roughness = 0.34;
  woodMat.clearCoat.indexOfRefraction = 1.48;

  const detailTex = getRevolverWoodGrainDetailTexture(scene);
  woodMat.detailMap.isEnabled = true;
  woodMat.detailMap.texture = detailTex;
  woodMat.detailMap.diffuseBlendLevel = 0.32;
  woodMat.detailMap.bumpLevel = 0.44;
  woodMat.detailMap.roughnessBlendLevel = 0.28;

  return { material: woodMat, detailTex };
}

export interface RevolverCartridgeMaterials {
  brassMat: PBRMaterial;
  copperMat: PBRMaterial;
  livePrimerMat: PBRMaterial;
  spentPrimerMat: PBRMaterial;
  boreMat: PBRMaterial;
  craneSteelMat: PBRMaterial;
  ejectorSteelMat: PBRMaterial;
}

function createRevolverHardwareMaterials(
  scene: Scene,
  tag: string
): RevolverCartridgeMaterials {
  const brassMat = new PBRMaterial(`${tag}_revBrassMat`, scene);
  brassMat.albedoColor = new Color3(0.90, 0.70, 0.28);
  brassMat.metallic = 0.95;
  brassMat.roughness = 0.16;
  brassMat.clearCoat.isEnabled = true;
  brassMat.clearCoat.intensity = 0.38;
  brassMat.clearCoat.roughness = 0.13;
  brassMat.directIntensity = 1.40;
  brassMat.environmentIntensity = 1.28;
  brassMat.maxSimultaneousLights = 10;
  brassMat.backFaceCulling = false;

  const copperMat = new PBRMaterial(`${tag}_revCopperMat`, scene);
  copperMat.albedoColor = new Color3(0.78, 0.40, 0.21);
  copperMat.metallic = 0.92;
  copperMat.roughness = 0.21;
  copperMat.clearCoat.isEnabled = true;
  copperMat.clearCoat.intensity = 0.26;
  copperMat.clearCoat.roughness = 0.18;
  copperMat.directIntensity = 1.36;
  copperMat.environmentIntensity = 1.22;
  copperMat.maxSimultaneousLights = 10;
  copperMat.backFaceCulling = false;

  const livePrimerMat = new PBRMaterial(`${tag}_revLivePrimerMat`, scene);
  livePrimerMat.albedoColor = new Color3(0.84, 0.85, 0.88);
  livePrimerMat.metallic = 0.95;
  livePrimerMat.roughness = 0.15;
  livePrimerMat.maxSimultaneousLights = 10;
  livePrimerMat.backFaceCulling = false;

  const spentPrimerMat = new PBRMaterial(`${tag}_revSpentPrimerMat`, scene);
  spentPrimerMat.albedoColor = new Color3(0.08, 0.075, 0.07);
  spentPrimerMat.metallic = 0.35;
  spentPrimerMat.roughness = 0.68;
  spentPrimerMat.maxSimultaneousLights = 10;
  spentPrimerMat.backFaceCulling = false;

  const boreMat = new PBRMaterial(`${tag}_revBoreMat`, scene);
  boreMat.albedoColor = new Color3(0.022, 0.024, 0.030);
  boreMat.metallic = 0.86;
  boreMat.roughness = 0.34;
  boreMat.maxSimultaneousLights = 10;
  boreMat.backFaceCulling = false;

  const craneSteelMat = new PBRMaterial(`${tag}_revCraneSteelMat`, scene);
  craneSteelMat.albedoColor = new Color3(0.78, 0.80, 0.84);
  craneSteelMat.metallic = 0.95;
  craneSteelMat.roughness = 0.22;
  craneSteelMat.clearCoat.isEnabled = true;
  craneSteelMat.clearCoat.intensity = 0.42;
  craneSteelMat.clearCoat.roughness = 0.14;
  craneSteelMat.directIntensity = 1.40;
  craneSteelMat.environmentIntensity = 1.32;
  craneSteelMat.maxSimultaneousLights = 10;
  craneSteelMat.backFaceCulling = false;

  const ejectorSteelMat = new PBRMaterial(`${tag}_revEjectorSteelMat`, scene);
  ejectorSteelMat.albedoColor = new Color3(0.86, 0.88, 0.92);
  ejectorSteelMat.metallic = 0.97;
  ejectorSteelMat.roughness = 0.15;
  ejectorSteelMat.clearCoat.isEnabled = true;
  ejectorSteelMat.clearCoat.intensity = 0.48;
  ejectorSteelMat.clearCoat.roughness = 0.11;
  ejectorSteelMat.directIntensity = 1.44;
  ejectorSteelMat.environmentIntensity = 1.34;
  ejectorSteelMat.maxSimultaneousLights = 10;
  ejectorSteelMat.backFaceCulling = false;

  return {
    brassMat,
    copperMat,
    livePrimerMat,
    spentPrimerMat,
    boreMat,
    craneSteelMat,
    ejectorSteelMat,
  };
}

/**
 * Builds a single high-detail .38 Special cartridge aligned along the local X axis:
 * - Rear rim at +X (x = +0.023), copper round-nose tip at -X (x = -0.282).
 * Precision-sized to fit the measured 0.0616-diameter cylinder bores with zero gap.
 */
export function createRevolverCartridgeAssembly(
  scene: Scene,
  tag: string,
  mats: {
    brassMat: PBRMaterial;
    copperMat: PBRMaterial;
    primerMat: PBRMaterial;
    spentPrimerMat?: PBRMaterial;
  }
): {
  root: TransformNode;
  caseMesh: Mesh;
  rimMesh: Mesh;
  primerMesh: Mesh;
  spentPrimerMesh: Mesh;
  bulletMesh: Mesh;
  allMeshes: Mesh[];
} {
  const root = new TransformNode(`${tag}_cartridgeRoot`, scene);

  // Brass casing body (snug 0.0604 diameter inside the 0.0616 chamber bore)
  const caseMesh = MeshBuilder.CreateCylinder(
    `${tag}_case`,
    { height: 0.224, diameter: 0.0604, tessellation: 20 },
    scene
  );
  caseMesh.rotation.z = Math.PI * 0.5;
  caseMesh.position.x = -0.097;
  caseMesh.material = mats.brassMat;
  caseMesh.parent = root;

  // Rimmed base sitting flush on the rear cylinder face (0.0725 < 0.0875 neighbor spacing)
  const rimMesh = MeshBuilder.CreateCylinder(
    `${tag}_rim`,
    { height: 0.0085, diameter: 0.0725, tessellation: 22 },
    scene
  );
  rimMesh.rotation.z = Math.PI * 0.5;
  rimMesh.position.x = 0.0185;
  rimMesh.material = mats.brassMat;
  rimMesh.parent = root;

  // Center primer cap on rear face (live silver)
  const primerMesh = MeshBuilder.CreateCylinder(
    `${tag}_primer`,
    { height: 0.0024, diameter: 0.0240, tessellation: 16 },
    scene
  );
  primerMesh.rotation.z = Math.PI * 0.5;
  primerMesh.position.x = 0.0228;
  primerMesh.material = mats.primerMat;
  primerMesh.parent = root;

  // Smoked firing-pin struck primer overlay (shown when casing is spent)
  const spentPrimerMesh = MeshBuilder.CreateCylinder(
    `${tag}_spentPrimer`,
    { height: 0.0028, diameter: 0.0250, tessellation: 16 },
    scene
  );
  spentPrimerMesh.rotation.z = Math.PI * 0.5;
  spentPrimerMesh.position.x = 0.0230;
  spentPrimerMesh.material = mats.spentPrimerMat ?? mats.primerMat;
  spentPrimerMesh.parent = root;
  spentPrimerMesh.isVisible = false;

  // Copper-jacketed .38 Special round-nose projectile
  const bulletBody = MeshBuilder.CreateCylinder(
    `${tag}_bulletCyl`,
    { height: 0.056, diameterTop: 0.0584, diameterBottom: 0.0520, tessellation: 20 },
    scene
  );
  bulletBody.rotation.z = Math.PI * 0.5;
  bulletBody.position.x = -0.228;

  const bulletTip = MeshBuilder.CreateSphere(
    `${tag}_bulletTip`,
    { diameter: 0.0520, segments: 10 },
    scene
  );
  bulletTip.scaling.set(1.25, 1, 1);
  bulletTip.position.x = -0.256;

  const bulletMesh =
    Mesh.MergeMeshes([bulletBody, bulletTip], true, true, undefined, false, false) ?? bulletBody;
  bulletMesh.name = `${tag}_bullet`;
  bulletMesh.material = mats.copperMat;
  bulletMesh.parent = root;

  const allMeshes = [caseMesh, rimMesh, primerMesh, spentPrimerMesh, bulletMesh];
  for (let i = 0; i < allMeshes.length; i++) {
    allMeshes[i].isPickable = false;
    allMeshes[i].alwaysSelectAsActiveMesh = true;
    allMeshes[i].receiveShadows = true;
  }

  return { root, caseMesh, rimMesh, primerMesh, spentPrimerMesh, bulletMesh, allMeshes };
}

export interface PreparedRevolverRig {
  frameMesh: Mesh;
  gripMesh: Mesh | null;
  cylinderMesh: Mesh | null;
  cranePivot: TransformNode | null;
  loadWindowAnchor: TransformNode | null;
  loadApproachAnchor: TransformNode | null;
  ejectorTipAnchor: TransformNode | null;
  allMeshes: AbstractMesh[];
  enhancedMaterial: PBRMaterial | null;
  setCylinderState: (open01: number, spinRad: number, ejectPush01?: number) => void;
  setChamberStates: (states: ReadonlyArray<RevolverChamberState>) => void;
  dispose: () => void;
}

const VERTEX_ATTR_KINDS: readonly string[] = [
  VertexBuffer.PositionKind,
  VertexBuffer.NormalKind,
  VertexBuffer.UVKind,
  VertexBuffer.UV2Kind,
  VertexBuffer.TangentKind,
  VertexBuffer.ColorKind,
];

function extractSubMeshByIndices(
  srcMesh: Mesh,
  rawIndices: number[],
  name: string,
  scene: Scene,
  offset?: { x?: number; y?: number; z?: number },
  woodGrainColors?: boolean
): Mesh {
  const pos = srcMesh.getVerticesData(VertexBuffer.PositionKind)!;
  const remap = new Int32Array(Math.floor(pos.length / 3)).fill(-1);
  const usedVerts: number[] = [];
  const subIndices = new Uint32Array(rawIndices.length);

  for (let i = 0; i < rawIndices.length; i++) {
    const oldIdx = rawIndices[i];
    let newIdx = remap[oldIdx];
    if (newIdx === -1) {
      newIdx = usedVerts.length;
      remap[oldIdx] = newIdx;
      usedVerts.push(oldIdx);
    }
    subIndices[i] = newIdx;
  }

  const vData = new VertexData();
  const vertCount = usedVerts.length;
  vData.indices = subIndices;

  const ox = offset?.x ?? 0;
  const oy = offset?.y ?? 0;
  const oz = offset?.z ?? 0;

  let copiedPositions: Float32Array | null = null;
  for (const kind of VERTEX_ATTR_KINDS) {
    const src = srcMesh.getVerticesData(kind);
    const vb = srcMesh.getVertexBuffer(kind);
    if (!src || !vb) continue;
    const stride = vb.getSize();
    const dst = new Float32Array(vertCount * stride);
    for (let nv = 0; nv < vertCount; nv++) {
      const ov = usedVerts[nv];
      const srcBase = ov * stride;
      const dstBase = nv * stride;
      for (let c = 0; c < stride; c++) {
        dst[dstBase + c] = src[srcBase + c];
      }
      if (kind === VertexBuffer.PositionKind && (ox !== 0 || oy !== 0 || oz !== 0)) {
        dst[dstBase] += ox;
        dst[dstBase + 1] += oy;
        dst[dstBase + 2] += oz;
      }
    }
    if (kind === VertexBuffer.PositionKind) copiedPositions = dst;
    vData.set(dst, kind);
  }

  if (woodGrainColors && copiedPositions) {
    // Seamless 3D object-space walnut wood grain colors (warm chestnut -> deep espresso veins)
    const colors = new Float32Array(vertCount * 4);
    for (let nv = 0; nv < vertCount; nv++) {
      const px = copiedPositions[nv * 3];
      const py = copiedPositions[nv * 3 + 1];
      const pz = copiedPositions[nv * 3 + 2];
      const warp = Math.sin(px * 22 + py * 14) * 0.45 + Math.cos(pz * 36 + py * 18) * 0.25;
      const ring = 0.5 + 0.5 * Math.sin((px * 44 - py * 20) + warp * 3.8 + pz * 16);
      const streak = 0.5 + 0.5 * Math.sin(py * 95 + px * 32 + pz * 48);
      const g = ring * 0.72 + streak * 0.28;
      // Rich dark walnut palette (#402010 .. #7D4423)
      colors[nv * 4] = 0.25 + 0.24 * g;
      colors[nv * 4 + 1] = 0.115 + 0.14 * g;
      colors[nv * 4 + 2] = 0.055 + 0.075 * g;
      colors[nv * 4 + 3] = 1.0;
    }
    vData.set(colors, VertexBuffer.ColorKind);
  }

  const outMesh = new Mesh(name, scene);
  vData.applyToMesh(outMesh, false);
  outMesh.overrideMaterialSideOrientation = srcMesh.overrideMaterialSideOrientation;
  outMesh.isPickable = false;
  outMesh.alwaysSelectAsActiveMesh = true;
  outMesh.receiveShadows = srcMesh.receiveShadows;
  outMesh.isVisible = srcMesh.isVisible;
  return outMesh;
}

export function prepareRevolverHierarchy(
  rootNodes: BabylonNode[],
  scene: Scene,
  tag: string,
  options?: { receiveShadows?: boolean }
): PreparedRevolverRig | null {
  let primaryMesh: Mesh | null = null;
  const walk = (n: BabylonNode) => {
    if (!primaryMesh && n instanceof Mesh && n.getTotalVertices() > 0) {
      primaryMesh = n;
      return;
    }
    n.getChildren().forEach((c) => walk(c));
  };
  rootNodes.forEach((rn) => walk(rn));
  if (!primaryMesh) return null;

  const mesh = primaryMesh as Mesh;
  mesh.makeGeometryUnique();
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.receiveShadows = options?.receiveShadows ?? true;

  const rawBumpTex = mesh.material instanceof PBRMaterial ? mesh.material.bumpTexture : null;
  let enhancedMaterial: PBRMaterial | null = null;
  if (mesh.material instanceof PBRMaterial) {
    enhancedMaterial = enhanceRevolverMaterial(mesh.material, scene, tag);
    mesh.material = enhancedMaterial;
  }

  let woodMaterial: PBRMaterial | null = null;
  let woodDetailTex: RawTexture | null = null;
  const woodRes = createRevolverWoodGripMaterial(rawBumpTex, scene, tag);
  woodMaterial = woodRes.material;
  woodDetailTex = woodRes.detailTex;

  const hwMats = createRevolverHardwareMaterials(scene, tag);

  // Darken the recessed barrel muzzle bore so the front crown has crisp depth
  const muzzleBore = MeshBuilder.CreateCylinder(
    `${tag}_revolverMuzzleBore`,
    { height: 0.042, diameter: 0.042, tessellation: 16 },
    scene
  );
  muzzleBore.rotation.z = Math.PI * 0.5;
  muzzleBore.position.set(-0.468, REVOLVER_BORE_Y, REVOLVER_BORE_Z);
  muzzleBore.material = hwMats.boreMat;
  muzzleBore.isPickable = false;
  muzzleBore.alwaysSelectAsActiveMesh = true;
  muzzleBore.parent = mesh;

  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  const idx = mesh.getIndices();
  if (!pos || !idx || idx.length < 3) {
    return {
      frameMesh: mesh,
      gripMesh: null,
      cylinderMesh: null,
      cranePivot: null,
      loadWindowAnchor: null,
      loadApproachAnchor: null,
      ejectorTipAnchor: null,
      allMeshes: [mesh, muzzleBore],
      enhancedMaterial,
      setCylinderState: () => {},
      setChamberStates: () => {},
      dispose: () => {
        muzzleBore.dispose();
        enhancedMaterial?.dispose();
        woodMaterial?.dispose();
        woodDetailTex?.dispose();
        Object.values(hwMats).forEach((m) => m.dispose());
      },
    };
  }

  const frameIndices: number[] = [];
  const gripIndicesRaw: number[] = [];
  const cylIndicesRaw: number[] = [];

  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i];
    const i1 = idx[i + 1];
    const i2 = idx[i + 2];
    const cx = (pos[i0 * 3] + pos[i1 * 3] + pos[i2 * 3]) / 3;
    const cy = (pos[i0 * 3 + 1] + pos[i1 * 3 + 1] + pos[i2 * 3 + 1]) / 3;
    const cz = (pos[i0 * 3 + 2] + pos[i1 * 3 + 2] + pos[i2 * 3 + 2]) / 3;

    // Strip floating cartridges bundled below the barrel in the source scan
    if (cz > -0.015 && cy < -0.16 && cx < -0.18) {
      continue;
    }

    // Capture full swung-out 5-shot cylinder including all outer flutes (r<=0.130) & rear face (cx<=0.032)
    const distYZ = Math.hypot(cy - REVOLVER_CYL_OPEN_Y, cz - REVOLVER_CYL_OPEN_Z);
    const isCylinder = cx >= -0.292 && cx <= 0.032 && distYZ <= 0.130 && cz > -0.171;
    if (isCylinder) {
      cylIndicesRaw.push(i0, i1, i2);
    } else {
      // Split ergonomic walnut wood grip below the silver frame tang & behind the trigger guard bow
      const xMinGrip = cy < -0.22 ? 0.195 : 0.212;
      const yMaxGrip = 0.065 - 0.35 * (cx - 0.24);
      if (cx >= xMinGrip && cy <= yMaxGrip) {
        gripIndicesRaw.push(i0, i1, i2);
      } else {
        frameIndices.push(i0, i1, i2);
      }
    }
  }

  if (frameIndices.length > 0) {
    mesh.setIndices(frameIndices);
  }

  let gripMesh: Mesh | null = null;
  let cylinderMesh: Mesh | null = null;
  let cranePivot: TransformNode | null = null;
  let craneArmPivot: TransformNode | null = null;
  let ejectorRodPivot: TransformNode | null = null;
  let ejectorTipAnchor: TransformNode | null = null;
  let loadWindowAnchor: TransformNode | null = null;
  let loadApproachAnchor: TransformNode | null = null;
  const extraMeshes: AbstractMesh[] = [muzzleBore];

  if (gripIndicesRaw.length >= 3 && woodMaterial) {
    gripMesh = extractSubMeshByIndices(
      mesh,
      gripIndicesRaw,
      `${tag}_revolverWoodGrip`,
      scene,
      undefined,
      true
    );
    gripMesh.parent = mesh.parent;
    gripMesh.position.copyFrom(mesh.position);
    if (mesh.rotationQuaternion) {
      gripMesh.rotationQuaternion = mesh.rotationQuaternion.clone();
    } else {
      gripMesh.rotation.copyFrom(mesh.rotation);
    }
    gripMesh.scaling.copyFrom(mesh.scaling);
    gripMesh.material = woodMaterial;
    extraMeshes.push(gripMesh);
  }

  interface ChamberSlotVisual {
    slotRoot: TransformNode;
    caseMesh: Mesh;
    rimMesh: Mesh;
    primerMesh: Mesh;
    spentPrimerMesh: Mesh;
    bulletMesh: Mesh;
    boreBackingMesh: Mesh;
  }
  const chamberSlots: ChamberSlotVisual[] = [];

  if (cylIndicesRaw.length >= 3) {
    cranePivot = new TransformNode(`${tag}_revolverCranePivot`, scene);
    cranePivot.parent = mesh;

    cylinderMesh = extractSubMeshByIndices(
      mesh,
      cylIndicesRaw,
      `${tag}_revolverCylinder`,
      scene,
      { y: -REVOLVER_CYL_OPEN_Y, z: -REVOLVER_CYL_OPEN_Z },
      false
    );
    cylinderMesh.parent = cranePivot;
    cylinderMesh.material = mesh.material;
    extraMeshes.push(cylinderMesh);

    // Sleek brushed-stainless crane/yoke arm connecting the under-barrel hinge to the front center of the cylinder
    craneArmPivot = new TransformNode(`${tag}_revolverCraneArmPivot`, scene);
    craneArmPivot.parent = mesh;
    craneArmPivot.position.set(-0.278, REVOLVER_CRANE_HINGE_Y, REVOLVER_CRANE_HINGE_Z);

    const yokeBar = MeshBuilder.CreateBox(
      `${tag}_revolverYokeBar`,
      { width: 0.022, height: REVOLVER_CRANE_RADIUS, depth: 0.024 },
      scene
    );
    yokeBar.position.set(0, REVOLVER_CRANE_RADIUS * 0.5, 0);
    yokeBar.material = hwMats.craneSteelMat;
    yokeBar.isPickable = false;
    yokeBar.alwaysSelectAsActiveMesh = true;
    yokeBar.receiveShadows = true;
    yokeBar.parent = craneArmPivot;
    extraMeshes.push(yokeBar);

    const yokePin = MeshBuilder.CreateCylinder(
      `${tag}_revolverYokePin`,
      { height: 0.056, diameter: 0.024, tessellation: 12 },
      scene
    );
    yokePin.rotation.z = Math.PI * 0.5;
    yokePin.position.set(0.012, 0, 0);
    yokePin.material = hwMats.craneSteelMat;
    yokePin.isPickable = false;
    yokePin.alwaysSelectAsActiveMesh = true;
    yokePin.receiveShadows = true;
    yokePin.parent = craneArmPivot;
    extraMeshes.push(yokePin);

    // Protruding polished stainless ejector rod + knurled tip collar + rear star extractor head
    ejectorRodPivot = new TransformNode(`${tag}_revolverEjectorPivot`, scene);
    ejectorRodPivot.parent = cranePivot;

    const ejectorShaft = MeshBuilder.CreateCylinder(
      `${tag}_revolverEjectorShaft`,
      { height: 0.168, diameter: 0.023, tessellation: 16 },
      scene
    );
    ejectorShaft.rotation.z = Math.PI * 0.5;
    ejectorShaft.position.set(-0.354, 0, 0);
    ejectorShaft.material = hwMats.ejectorSteelMat;
    ejectorShaft.isPickable = false;
    ejectorShaft.alwaysSelectAsActiveMesh = true;
    ejectorShaft.receiveShadows = true;
    ejectorShaft.parent = ejectorRodPivot;
    extraMeshes.push(ejectorShaft);

    const ejectorTip = MeshBuilder.CreateCylinder(
      `${tag}_revolverEjectorTip`,
      { height: 0.028, diameter: 0.032, tessellation: 18 },
      scene
    );
    ejectorTip.rotation.z = Math.PI * 0.5;
    ejectorTip.position.set(-0.440, 0, 0);
    ejectorTip.material = hwMats.ejectorSteelMat;
    ejectorTip.isPickable = false;
    ejectorTip.alwaysSelectAsActiveMesh = true;
    ejectorTip.receiveShadows = true;
    ejectorTip.parent = ejectorRodPivot;
    extraMeshes.push(ejectorTip);

    const starExtractorCore = MeshBuilder.CreateCylinder(
      `${tag}_revolverStarCore`,
      { height: 0.010, diameter: 0.060, tessellation: 10 },
      scene
    );
    starExtractorCore.rotation.z = Math.PI * 0.5;
    starExtractorCore.position.set(0.024, 0, 0);
    starExtractorCore.material = hwMats.ejectorSteelMat;
    starExtractorCore.isPickable = false;
    starExtractorCore.alwaysSelectAsActiveMesh = true;
    starExtractorCore.receiveShadows = true;
    starExtractorCore.parent = ejectorRodPivot;
    extraMeshes.push(starExtractorCore);

    ejectorTipAnchor = new TransformNode(`${tag}_revolverEjectorTipAnchor`, scene);
    ejectorTipAnchor.parent = ejectorRodPivot;
    ejectorTipAnchor.position.set(-0.448, 0, 0);

    // Loading-window world anchors (fixed at top-outer LEFT chamber slot angle +36 deg in cranePivot space)
    const winY = REVOLVER_CHAMBER_RADIUS * Math.cos(REVOLVER_CHAMBER_BASE_ANGLE);
    const winZ = REVOLVER_CHAMBER_RADIUS * Math.sin(REVOLVER_CHAMBER_BASE_ANGLE);
    loadWindowAnchor = new TransformNode(`${tag}_revolverLoadWindowAnchor`, scene);
    loadWindowAnchor.parent = cranePivot;
    loadWindowAnchor.position.set(0.024, winY, winZ);

    loadApproachAnchor = new TransformNode(`${tag}_revolverLoadApproachAnchor`, scene);
    loadApproachAnchor.parent = cranePivot;
    loadApproachAnchor.position.set(0.165, winY + 0.014, winZ + 0.018);

    // Build all 5 precision cylinder bores + snug .38 Special brass/copper cartridges
    for (let slotIdx = 0; slotIdx < 5; slotIdx++) {
      const ang = REVOLVER_CHAMBER_BASE_ANGLE + slotIdx * REVOLVER_CHAMBER_STEP_RAD;
      const cy = REVOLVER_CHAMBER_RADIUS * Math.cos(ang);
      const cz = REVOLVER_CHAMBER_RADIUS * Math.sin(ang);

      const slotRoot = new TransformNode(`${tag}_chamber_${slotIdx}`, scene);
      slotRoot.parent = cylinderMesh;
      slotRoot.position.set(0, cy, cz);

      // Full-depth machined dark chamber bore liner so empty slots look solid with zero gaps
      const boreBackingMesh = MeshBuilder.CreateCylinder(
        `${tag}_chamberBore_${slotIdx}`,
        { height: 0.286, diameter: 0.0616, tessellation: 20 },
        scene
      );
      boreBackingMesh.rotation.z = Math.PI * 0.5;
      boreBackingMesh.position.x = -0.132;
      boreBackingMesh.material = hwMats.boreMat;
      boreBackingMesh.isPickable = false;
      boreBackingMesh.alwaysSelectAsActiveMesh = true;
      boreBackingMesh.parent = slotRoot;
      extraMeshes.push(boreBackingMesh);

      const cart = createRevolverCartridgeAssembly(scene, `${tag}_slot${slotIdx}`, {
        brassMat: hwMats.brassMat,
        copperMat: hwMats.copperMat,
        primerMat: hwMats.livePrimerMat,
        spentPrimerMat: hwMats.spentPrimerMat,
      });
      cart.root.parent = slotRoot;
      extraMeshes.push(...cart.allMeshes);

      chamberSlots.push({
        slotRoot,
        caseMesh: cart.caseMesh,
        rimMesh: cart.rimMesh,
        primerMesh: cart.primerMesh,
        spentPrimerMesh: cart.spentPrimerMesh,
        bulletMesh: cart.bulletMesh,
        boreBackingMesh,
      });
    }
  }

  const allMeshes: AbstractMesh[] = [mesh, ...extraMeshes];

  const setCylinderState = (open01: number, spinRad: number, ejectPush01 = 0) => {
    if (!cranePivot || !cylinderMesh) return;
    const t = Math.max(0, Math.min(1, open01));
    const s = t * t * (3 - 2 * t);
    const push = Math.max(0, Math.min(1, ejectPush01)) * s;
    // Swing cleanly ~94 deg around the bottom yoke hinge toward +Z_gltf (-X in pistol/bodycam = OPERATOR LEFT)
    const swingAngle = s * 1.64;
    const yPos = REVOLVER_CRANE_HINGE_Y + REVOLVER_CRANE_RADIUS * Math.cos(swingAngle);
    const zPos = REVOLVER_CRANE_HINGE_Z + REVOLVER_CRANE_RADIUS * Math.sin(swingAngle);
    cranePivot.position.set(0, yPos, zPos);
    const fitScale = 0.965 + 0.035 * s;
    cranePivot.scaling.set(1, fitScale, fitScale);
    cylinderMesh.rotationQuaternion = null;
    cylinderMesh.rotation.set(spinRad, 0, 0);

    if (craneArmPivot) {
      craneArmPivot.rotationQuaternion = null;
      craneArmPivot.rotation.set(swingAngle, 0, 0);
      craneArmPivot.scaling.set(1, fitScale, fitScale);
      const showArm = s > 0.03;
      craneArmPivot.getChildMeshes().forEach((cm) => {
        cm.isVisible = mesh.isVisible && showArm;
      });
    }

    if (ejectorRodPivot) {
      ejectorRodPivot.position.set(0.062 * push, 0, 0);
      const showEjector = s > 0.02;
      ejectorRodPivot.getChildMeshes().forEach((cm) => {
        cm.isVisible = mesh.isVisible && showEjector;
      });
    }
  };

  const setChamberStates = (states: ReadonlyArray<RevolverChamberState>) => {
    for (let i = 0; i < chamberSlots.length; i++) {
      const slot = chamberSlots[i];
      const st: RevolverChamberState = states[i] ?? 'live';
      const baseVis = cylinderMesh ? cylinderMesh.isVisible : mesh.isVisible;
      if (st === 'empty') {
        slot.caseMesh.isVisible = false;
        slot.rimMesh.isVisible = false;
        slot.primerMesh.isVisible = false;
        slot.spentPrimerMesh.isVisible = false;
        slot.bulletMesh.isVisible = false;
        slot.boreBackingMesh.isVisible = baseVis;
      } else if (st === 'spent') {
        slot.caseMesh.isVisible = baseVis;
        slot.rimMesh.isVisible = baseVis;
        slot.primerMesh.isVisible = false;
        slot.spentPrimerMesh.isVisible = baseVis;
        slot.bulletMesh.isVisible = false;
        slot.boreBackingMesh.isVisible = false;
      } else {
        slot.caseMesh.isVisible = baseVis;
        slot.rimMesh.isVisible = baseVis;
        slot.primerMesh.isVisible = baseVis;
        slot.spentPrimerMesh.isVisible = false;
        slot.bulletMesh.isVisible = baseVis;
        slot.boreBackingMesh.isVisible = false;
      }
    }
  };

  setCylinderState(0, 0, 0);
  setChamberStates(['live', 'live', 'live', 'live', 'live']);

  return {
    frameMesh: mesh,
    gripMesh,
    cylinderMesh,
    cranePivot,
    loadWindowAnchor,
    loadApproachAnchor,
    ejectorTipAnchor,
    allMeshes,
    enhancedMaterial,
    setCylinderState,
    setChamberStates,
    dispose: () => {
      for (const m of extraMeshes) {
        m.dispose();
      }
      craneArmPivot?.dispose();
      ejectorTipAnchor?.dispose();
      ejectorRodPivot?.dispose();
      loadWindowAnchor?.dispose();
      loadApproachAnchor?.dispose();
      cranePivot?.dispose();
      enhancedMaterial?.dispose();
      woodMaterial?.dispose();
      woodDetailTex?.dispose();
      Object.values(hwMats).forEach((m) => m.dispose());
    },
  };
}
