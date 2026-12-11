import {
  AbstractMesh,
  Color3,
  Mesh,
  MeshBuilder,
  MeshoptCompression,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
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
// Crane/yoke pivot below barrel so the cylinder swings out ~94deg strictly to the LEFT side of the frame
export const REVOLVER_CRANE_HINGE_Y = 0.0846;
export const REVOLVER_CRANE_HINGE_Z = -0.1789;
export const REVOLVER_CRANE_RADIUS = REVOLVER_CYL_CLOSED_Y - REVOLVER_CRANE_HINGE_Y;
export const REVOLVER_BORE_Y = 0.29;
export const REVOLVER_BORE_Z = -0.1789;
export const REVOLVER_FRONT_SIGHT_Y = 0.4107;
export const REVOLVER_REAR_SIGHT_Y = 0.394;

// Calibrated 5-chamber geometry in cylinderMesh local coordinates (axis along X, rear at +0.0162, front at -0.2802):
export const REVOLVER_CHAMBER_RADIUS = 0.0744;
export const REVOLVER_CHAMBER_BASE_ANGLE = (36 * Math.PI) / 180; // Slot 0 = +36 deg (top-outer LEFT loading window)
export const REVOLVER_CHAMBER_STEP_RAD = (Math.PI * 2) / 5;

export type RevolverChamberState = 'empty' | 'spent' | 'live';

/**
 * Replaces the scan's UV-atlas textures (which have Voronoi AO blotches, UV-seam normal glitches,
 * and no mesh tangent buffer) with clean, artifact-free satin brushed stainless steel PBR.
 */
export function enhanceRevolverMaterial(
  mat: PBRMaterial,
  _scene: Scene,
  tag: string
): PBRMaterial {
  const silver = mat.clone(`${tag}_revolverSilverMat`);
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
  silver.bumpTexture = null;
  if (silver.ambientTexture && silver.ambientTexture !== mat.ambientTexture) {
    silver.ambientTexture.dispose();
  }
  silver.ambientTexture = null;

  silver.useRoughnessFromMetallicTextureGreen = false;
  silver.useMetallnessFromMetallicTextureBlue = false;
  silver.useAmbientOcclusionFromMetallicTextureRed = false;

  // Multiplied with 3D object-space VertexBuffer.ColorKind (brushed stainless + blued sights)
  silver.albedoColor = new Color3(0.92, 0.94, 0.97);
  silver.metallic = 0.88;
  silver.roughness = 0.25;
  silver.metallicF0Factor = 0.96;
  silver.directIntensity = 1.38;
  silver.environmentIntensity = 1.24;
  silver.specularIntensity = 1.22;
  silver.maxSimultaneousLights = 10;
  silver.backFaceCulling = false;
  silver.twoSidedLighting = false;

  silver.clearCoat.isEnabled = true;
  silver.clearCoat.intensity = 0.34;
  silver.clearCoat.roughness = 0.14;
  silver.clearCoat.indexOfRefraction = 1.54;
  silver.clearCoat.isTintEnabled = true;
  silver.clearCoat.tintColor = new Color3(0.96, 0.98, 1.0);

  silver.anisotropy.isEnabled = false;
  silver.detailMap.isEnabled = false;

  return silver;
}

function createRevolverWoodGripMaterial(scene: Scene, tag: string): PBRMaterial {
  const woodMat = new PBRMaterial(`${tag}_revolverWoodMat`, scene);
  // Warm walnut wood base multiplied with 3D object-space walnut grain + diamond checkering vertex colors
  woodMat.albedoColor = new Color3(0.98, 0.94, 0.90);
  woodMat.metallic = 0.02;
  woodMat.roughness = 0.48;
  woodMat.directIntensity = 1.26;
  woodMat.environmentIntensity = 1.12;
  woodMat.specularIntensity = 0.88;
  woodMat.maxSimultaneousLights = 10;
  woodMat.backFaceCulling = false;
  woodMat.twoSidedLighting = false;

  woodMat.clearCoat.isEnabled = true;
  woodMat.clearCoat.intensity = 0.22;
  woodMat.clearCoat.roughness = 0.30;
  woodMat.clearCoat.indexOfRefraction = 1.48;

  return woodMat;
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
  brassMat.albedoColor = new Color3(0.92, 0.72, 0.28);
  brassMat.metallic = 0.92;
  brassMat.roughness = 0.18;
  brassMat.clearCoat.isEnabled = true;
  brassMat.clearCoat.intensity = 0.35;
  brassMat.clearCoat.roughness = 0.14;
  brassMat.directIntensity = 1.38;
  brassMat.environmentIntensity = 1.25;
  brassMat.maxSimultaneousLights = 10;
  brassMat.backFaceCulling = true;

  const copperMat = new PBRMaterial(`${tag}_revCopperMat`, scene);
  copperMat.albedoColor = new Color3(0.80, 0.41, 0.20);
  copperMat.metallic = 0.90;
  copperMat.roughness = 0.22;
  copperMat.clearCoat.isEnabled = true;
  copperMat.clearCoat.intensity = 0.24;
  copperMat.clearCoat.roughness = 0.18;
  copperMat.directIntensity = 1.34;
  copperMat.environmentIntensity = 1.20;
  copperMat.maxSimultaneousLights = 10;
  copperMat.backFaceCulling = true;

  const livePrimerMat = new PBRMaterial(`${tag}_revLivePrimerMat`, scene);
  livePrimerMat.albedoColor = new Color3(0.88, 0.89, 0.92);
  livePrimerMat.metallic = 0.94;
  livePrimerMat.roughness = 0.15;
  livePrimerMat.directIntensity = 1.35;
  livePrimerMat.environmentIntensity = 1.24;
  livePrimerMat.maxSimultaneousLights = 10;
  livePrimerMat.backFaceCulling = true;

  const spentPrimerMat = new PBRMaterial(`${tag}_revSpentPrimerMat`, scene);
  spentPrimerMat.albedoColor = new Color3(0.14, 0.11, 0.09);
  spentPrimerMat.metallic = 0.42;
  spentPrimerMat.roughness = 0.65;
  spentPrimerMat.maxSimultaneousLights = 10;
  spentPrimerMat.backFaceCulling = true;

  const boreMat = new PBRMaterial(`${tag}_revBoreMat`, scene);
  boreMat.albedoColor = new Color3(0.045, 0.048, 0.056);
  boreMat.metallic = 0.82;
  boreMat.roughness = 0.32;
  boreMat.maxSimultaneousLights = 10;
  boreMat.backFaceCulling = false;

  const craneSteelMat = new PBRMaterial(`${tag}_revCraneSteelMat`, scene);
  craneSteelMat.albedoColor = new Color3(0.84, 0.86, 0.90);
  craneSteelMat.metallic = 0.88;
  craneSteelMat.roughness = 0.24;
  craneSteelMat.clearCoat.isEnabled = true;
  craneSteelMat.clearCoat.intensity = 0.34;
  craneSteelMat.clearCoat.roughness = 0.14;
  craneSteelMat.directIntensity = 1.36;
  craneSteelMat.environmentIntensity = 1.24;
  craneSteelMat.maxSimultaneousLights = 10;
  craneSteelMat.backFaceCulling = true;

  const ejectorSteelMat = new PBRMaterial(`${tag}_revEjectorSteelMat`, scene);
  ejectorSteelMat.albedoColor = new Color3(0.90, 0.92, 0.95);
  ejectorSteelMat.metallic = 0.92;
  ejectorSteelMat.roughness = 0.18;
  ejectorSteelMat.clearCoat.isEnabled = true;
  ejectorSteelMat.clearCoat.intensity = 0.42;
  ejectorSteelMat.clearCoat.roughness = 0.12;
  ejectorSteelMat.directIntensity = 1.40;
  ejectorSteelMat.environmentIntensity = 1.28;
  ejectorSteelMat.maxSimultaneousLights = 10;
  ejectorSteelMat.backFaceCulling = true;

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
 * Builds a precision lathed .38 Special cartridge aligned along the local X axis:
 * - Rear chamfered rim at +X (x = +0.0235), recessed brass primer pocket, rolled crimp mouth,
 *   and copper-jacketed hollow-point nose sitting cleanly at x = -0.268 inside the front throat.
 */
export function createRevolverCartridgeAssembly(
  scene: Scene,
  tag: string,
  mats: {
    brassMat: PBRMaterial;
    copperMat: PBRMaterial;
    primerMat: PBRMaterial;
    spentPrimerMat?: PBRMaterial;
  },
  sideOrientation: number | null = null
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

  // Precision lathed brass casing with rim bevel, extractor groove, case mouth crimp, and recessed primer pocket
  // Profile ordered strictly bottom-to-top (-Y -> +Y) along outer silhouette then inward into pocket -> 100% outward normals
  const caseMesh = MeshBuilder.CreateLathe(
    `${tag}_case`,
    {
      shape: [
        new Vector3(0.0005, -0.211, 0),
        new Vector3(0.0280, -0.211, 0),
        new Vector3(0.0294, -0.205, 0),
        new Vector3(0.0294, 0.0148, 0),
        new Vector3(0.0320, 0.0154, 0),
        new Vector3(0.0320, 0.0168, 0),
        new Vector3(0.0362, 0.0176, 0),
        new Vector3(0.0362, 0.0226, 0),
        new Vector3(0.0348, 0.0235, 0),
        new Vector3(0.0126, 0.0235, 0),
        new Vector3(0.0124, 0.0216, 0),
        new Vector3(0.0002, 0.0216, 0),
      ],
      tessellation: 28,
      sideOrientation: Mesh.DEFAULTSIDE,
    },
    scene
  );
  // Rotate Lathe +Y axis -> +X axis so positive shape Y sits at +X rear face!
  caseMesh.rotation.z = -Math.PI * 0.5;
  caseMesh.material = mats.brassMat;
  if (sideOrientation !== null) caseMesh.overrideMaterialSideOrientation = sideOrientation;
  caseMesh.parent = root;

  // Separate rim mesh kept strictly for interface compatibility (recessed inside lathed rim)
  const rimMesh = MeshBuilder.CreateCylinder(
    `${tag}_rim`,
    { height: 0.002, diameter: 0.054, tessellation: 12 },
    scene
  );
  rimMesh.rotation.z = Math.PI * 0.5;
  rimMesh.position.x = 0.018;
  rimMesh.material = mats.brassMat;
  if (sideOrientation !== null) rimMesh.overrideMaterialSideOrientation = sideOrientation;
  rimMesh.parent = root;
  rimMesh.isVisible = false;

  // Live convex-crowned nickel-silver primer seated inside the recessed pocket
  const primerMesh = MeshBuilder.CreateLathe(
    `${tag}_primer`,
    {
      shape: [
        new Vector3(0.0119, 0.0217, 0),
        new Vector3(0.0119, 0.0226, 0),
        new Vector3(0.0114, 0.0234, 0),
        new Vector3(0.0078, 0.0237, 0),
        new Vector3(0.0002, 0.0238, 0),
      ],
      tessellation: 20,
      sideOrientation: Mesh.DEFAULTSIDE,
    },
    scene
  );
  primerMesh.rotation.z = -Math.PI * 0.5;
  primerMesh.material = mats.primerMat;
  if (sideOrientation !== null) primerMesh.overrideMaterialSideOrientation = sideOrientation;
  primerMesh.parent = root;

  // Smoked firing-pin struck primer with realistic concave center dimple (shown when casing is spent)
  const spentPrimerMesh = MeshBuilder.CreateLathe(
    `${tag}_spentPrimer`,
    {
      shape: [
        new Vector3(0.0119, 0.0217, 0),
        new Vector3(0.0119, 0.0226, 0),
        new Vector3(0.0114, 0.0234, 0),
        new Vector3(0.0068, 0.0235, 0),
        new Vector3(0.0042, 0.0221, 0),
        new Vector3(0.0002, 0.0216, 0),
      ],
      tessellation: 20,
      sideOrientation: Mesh.DEFAULTSIDE,
    },
    scene
  );
  spentPrimerMesh.rotation.z = -Math.PI * 0.5;
  spentPrimerMesh.material = mats.spentPrimerMat ?? mats.primerMat;
  if (sideOrientation !== null) spentPrimerMesh.overrideMaterialSideOrientation = sideOrientation;
  spentPrimerMesh.parent = root;
  spentPrimerMesh.isVisible = false;

  // Copper-jacketed .38 Special semi-wadcutter / JHP projectile seated cleanly inside the front chamber throat
  const bulletMesh = MeshBuilder.CreateLathe(
    `${tag}_bullet`,
    {
      shape: [
        new Vector3(0.0005, -0.264, 0),
        new Vector3(0.0075, -0.265, 0),
        new Vector3(0.0110, -0.268, 0),
        new Vector3(0.0168, -0.268, 0),
        new Vector3(0.0220, -0.258, 0),
        new Vector3(0.0262, -0.242, 0),
        new Vector3(0.0282, -0.222, 0),
        new Vector3(0.0282, -0.207, 0),
        new Vector3(0.0005, -0.207, 0),
      ],
      tessellation: 24,
      sideOrientation: Mesh.DEFAULTSIDE,
    },
    scene
  );
  bulletMesh.rotation.z = -Math.PI * 0.5;
  bulletMesh.material = mats.copperMat;
  if (sideOrientation !== null) bulletMesh.overrideMaterialSideOrientation = sideOrientation;
  bulletMesh.parent = root;

  const allMeshes = [caseMesh, rimMesh, primerMesh, spentPrimerMesh, bulletMesh];
  for (let i = 0; i < allMeshes.length; i++) {
    allMeshes[i].isPickable = false;
    allMeshes[i].alwaysSelectAsActiveMesh = true;
    allMeshes[i].receiveShadows = true;
  }

  return { root, caseMesh, rimMesh, primerMesh, spentPrimerMesh, bulletMesh, allMeshes };
}

/**
 * Builds an open-ended double-walled hollow dark gunmetal bore sleeve so empty chambers
 * are genuinely hollow and see-through from both front and rear ends.
 */
function createHollowChamberBoreMesh(
  name: string,
  scene: Scene,
  mat: PBRMaterial,
  sideOrientation: number | null
): Mesh {
  const bore = MeshBuilder.CreateLathe(
    name,
    {
      shape: [
        new Vector3(0.0294, 0.0160, 0),
        new Vector3(0.0294, -0.2806, 0),
        new Vector3(0.0306, -0.2810, 0),
        new Vector3(0.0316, -0.2804, 0),
        new Vector3(0.0316, 0.0158, 0),
        new Vector3(0.0308, 0.0164, 0),
        new Vector3(0.0294, 0.0160, 0),
      ],
      tessellation: 24,
      sideOrientation: Mesh.DEFAULTSIDE,
    },
    scene
  );
  bore.rotation.z = -Math.PI * 0.5;
  bore.material = mat;
  if (sideOrientation !== null) bore.overrideMaterialSideOrientation = sideOrientation;
  bore.isPickable = false;
  bore.alwaysSelectAsActiveMesh = true;
  bore.receiveShadows = true;
  return bore;
}

/**
 * Builds a machined 5-point scalloped Star Extractor ratchet nestled between all 5 brass cartridge rims.
 */
function createStarExtractorMesh(
  name: string,
  scene: Scene,
  mat: PBRMaterial,
  sideOrientation: number | null
): Mesh {
  const star = new Mesh(name, scene);
  const segs = 60;
  const positions: number[] = [];
  const indices: number[] = [];

  const xBack = 0.0156;
  const xFront = 0.0232;
  const radiusAtAngle = (ang: number): number => {
    let bestR = 0.0375;
    for (let s = 0; s < 5; s++) {
      const ca = REVOLVER_CHAMBER_BASE_ANGLE + s * REVOLVER_CHAMBER_STEP_RAD;
      const dAng = ang - ca;
      const proj = REVOLVER_CHAMBER_RADIUS * Math.cos(dAng);
      const perpSq = REVOLVER_CHAMBER_RADIUS * REVOLVER_CHAMBER_RADIUS - proj * proj;
      const rClearSq = 0.0374 * 0.0374 - perpSq;
      if (rClearSq > 0) {
        const rHit = proj - Math.sqrt(rClearSq);
        if (rHit > 0.014 && rHit < bestR) bestR = rHit;
      }
    }
    return bestR;
  };

  // Front cap center vertex = 0, ring vertices = 1..segs (front), segs+1..2*segs (back)
  positions.push(xFront, 0, 0);
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const r = radiusAtAngle(a);
    positions.push(xFront, r * Math.cos(a), r * Math.sin(a));
  }
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const r = radiusAtAngle(a);
    positions.push(xBack, r * Math.cos(a), r * Math.sin(a));
  }

  for (let i = 0; i < segs; i++) {
    const n = (i + 1) % segs;
    // Outward +X cap & +r wall normals under Babylon ComputeNormals
    indices.push(0, 1 + n, 1 + i);
    const f0 = 1 + i;
    const f1 = 1 + n;
    const b0 = 1 + segs + i;
    const b1 = 1 + segs + n;
    indices.push(f0, f1, b1, f0, b1, b0);
  }

  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);
  const vData = new VertexData();
  vData.positions = positions;
  vData.indices = indices;
  vData.normals = normals;
  vData.applyToMesh(star, false);
  star.material = mat;
  if (sideOrientation !== null) star.overrideMaterialSideOrientation = sideOrientation;
  star.isPickable = false;
  star.alwaysSelectAsActiveMesh = true;
  star.receiveShadows = true;
  return star;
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
];

function computeSmoothFloatNormals(
  pos: Float32Array | number[],
  indices: Uint32Array | Int32Array | number[]
): Float32Array {
  const nAcc = new Float32Array(pos.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ax = pos[a];
    const ay = pos[a + 1];
    const az = pos[a + 2];
    const e1x = pos[b] - ax;
    const e1y = pos[b + 1] - ay;
    const e1z = pos[b + 2] - az;
    const e2x = pos[c] - ax;
    const e2y = pos[c + 1] - ay;
    const e2z = pos[c + 2] - az;
    const fx = e1y * e2z - e1z * e2y;
    const fy = e1z * e2x - e1x * e2z;
    const fz = e1x * e2y - e1y * e2x;
    nAcc[a] += fx;
    nAcc[a + 1] += fy;
    nAcc[a + 2] += fz;
    nAcc[b] += fx;
    nAcc[b + 1] += fy;
    nAcc[b + 2] += fz;
    nAcc[c] += fx;
    nAcc[c + 1] += fy;
    nAcc[c + 2] += fz;
  }
  for (let v = 0; v < nAcc.length; v += 3) {
    const len = Math.hypot(nAcc[v], nAcc[v + 1], nAcc[v + 2]);
    if (len > 1e-8) {
      nAcc[v] /= len;
      nAcc[v + 1] /= len;
      nAcc[v + 2] /= len;
    } else {
      nAcc[v] = 0;
      nAcc[v + 1] = 1;
      nAcc[v + 2] = 0;
    }
  }
  return nAcc;
}

function bakeRevolverSurfaceColors(
  positions: Float32Array | number[],
  mode: 'frame' | 'cylinder' | 'grip'
): Float32Array {
  const vertCount = Math.floor(positions.length / 3);
  const colors = new Float32Array(vertCount * 4);

  if (mode === 'frame') {
    for (let nv = 0; nv < vertCount; nv++) {
      const px = positions[nv * 3];
      const py = positions[nv * 3 + 1];
      const pz = positions[nv * 3 + 2];
      const dz = Math.abs(pz - REVOLVER_BORE_Z);

      // Subtle axial brushed stainless grain along the barrel/frame length
      const brush =
        Math.sin(py * 420 + pz * 360) * 0.016 +
        Math.sin(px * 45 + py * 190 - pz * 140) * 0.011;

      let r = 0.89 + brush;
      let g = 0.90 + brush;
      let b = 0.93 + brush;

      // Dark matte blued-steel front sight ramp & rear sight notch (signature contrast)
      const isFrontSight = px < -0.365 && py > 0.352 && dz < 0.032;
      const isRearSight = px > 0.085 && py > 0.352 && dz < 0.055;
      // Subtle gunmetal contrast on trigger shoe & hammer spur
      const isTrigger = px > 0.075 && px < 0.165 && py > -0.09 && py < 0.035 && dz < 0.028;
      const isHammer = px > 0.195 && px < 0.285 && py > 0.13 && py < 0.335 && dz < 0.032;
      // Darkened inner barrel muzzle bore transition & inner window recesses
      const isMuzzleHole = px < -0.468 && Math.hypot(py - REVOLVER_BORE_Y, pz - REVOLVER_BORE_Z) < 0.036;

      if (isFrontSight || isRearSight || isMuzzleHole) {
        r = 0.11;
        g = 0.12;
        b = 0.14;
      } else if (isTrigger || isHammer) {
        r = 0.46 + brush * 0.5;
        g = 0.48 + brush * 0.5;
        b = 0.51 + brush * 0.5;
      }

      colors[nv * 4] = r;
      colors[nv * 4 + 1] = g;
      colors[nv * 4 + 2] = b;
      colors[nv * 4 + 3] = 1.0;
    }
  } else if (mode === 'cylinder') {
    for (let nv = 0; nv < vertCount; nv++) {
      const px = positions[nv * 3];
      const py = positions[nv * 3 + 1];
      const pz = positions[nv * 3 + 2];
      const cylR = Math.hypot(py, pz);
      const latheRing = Math.sin(px * 460) * 0.014 + Math.sin(cylR * 320) * 0.010;
      // Subtle darkening inside the 5 concave flutes so the outer ribs gleam brightly
      const fluteShade = cylR < 0.118 && px > -0.255 && px < -0.025 ? 0.85 : 1.0;
      const shade = Math.max(0.70, Math.min(0.98, (0.91 + latheRing) * fluteShade));
      colors[nv * 4] = shade;
      colors[nv * 4 + 1] = shade * 1.01;
      colors[nv * 4 + 2] = Math.min(1.0, shade * 1.035);
      colors[nv * 4 + 3] = 1.0;
    }
  } else {
    // Carved walnut grip with smooth curved walnut borders + crisp 3D diamond-checkered side panels
    for (let nv = 0; nv < vertCount; nv++) {
      const px = positions[nv * 3];
      const py = positions[nv * 3 + 1];
      const pz = positions[nv * 3 + 2];
      const dz = Math.abs(pz - REVOLVER_BORE_Z);

      const warp = Math.sin(px * 22 + py * 14) * 0.45 + Math.cos(pz * 36 + py * 18) * 0.25;
      const ring = 0.5 + 0.5 * Math.sin(px * 44 - py * 20 + warp * 3.8 + pz * 16);
      const streak = 0.5 + 0.5 * Math.sin(py * 95 + px * 32 + pz * 48);
      const grain = ring * 0.72 + streak * 0.28;

      let r = 0.28 + 0.27 * grain;
      let g = 0.13 + 0.16 * grain;
      let b = 0.06 + 0.08 * grain;

      // Tilted ergonomic side grip oval for classic diamond checkering (left & right swells)
      const uPanel = (px - 0.345) * 0.90 + (py + 0.195) * 0.44;
      const vPanel = -(px - 0.345) * 0.44 + (py + 0.195) * 0.90;
      const panelEll = (uPanel * uPanel) / (0.082 * 0.082) + (vPanel * vPanel) / (0.128 * 0.128);

      if (dz > 0.072 && panelEll < 1.0) {
        // Dark grip screw near upper-center of side panel
        const screwDist = Math.hypot(px - 0.315, py + 0.115);
        if (screwDist < 0.011) {
          r = 0.14;
          g = 0.14;
          b = 0.15;
        } else if (panelEll > 0.88) {
          // Carved border groove separating checkered panel from smooth walnut frame
          r *= 0.48;
          g *= 0.48;
          b *= 0.48;
        } else {
          // Sharp 3D diamond checkering in rotated grip plane
          const d1 = Math.abs(Math.sin((uPanel + vPanel) * 195.0));
          const d2 = Math.abs(Math.sin((uPanel - vPanel) * 195.0));
          const diamond = Math.min(d1, d2);
          const checkerShade = 0.42 + 0.44 * Math.pow(diamond, 0.75);
          r *= checkerShade;
          g *= checkerShade;
          b *= checkerShade;
        }
      }

      colors[nv * 4] = r;
      colors[nv * 4 + 1] = g;
      colors[nv * 4 + 2] = b;
      colors[nv * 4 + 3] = 1.0;
    }
  }

  return colors;
}

function extractSubMeshByIndices(
  srcMesh: Mesh,
  rawIndices: number[],
  name: string,
  scene: Scene,
  mode: 'cylinder' | 'grip',
  offset?: { x?: number; y?: number; z?: number }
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

  let copiedPositions = new Float32Array(0);
  for (const kind of VERTEX_ATTR_KINDS) {
    if (kind === VertexBuffer.NormalKind) continue;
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
      if (kind === VertexBuffer.PositionKind) {
        dst[dstBase] += ox;
        dst[dstBase + 1] += oy;
        dst[dstBase + 2] += oz;
        if (mode === 'cylinder') {
          const px = dst[dstBase];
          const py = dst[dstBase + 1];
          const pz = dst[dstBase + 2];
          const cylR = Math.hypot(py, pz);
          // Flatten wavy scan rear face & front face so machined brass rims & star extractor sit 100% flush
          if (px > 0.0162 && cylR > 0.034) {
            dst[dstBase] = 0.0162;
          } else if (px < -0.2802 && cylR > 0.025) {
            dst[dstBase] = -0.2802;
          }
        }
      }
    }
    if (kind === VertexBuffer.PositionKind) copiedPositions = dst;
    vData.set(dst, kind);
  }

  vData.set(computeSmoothFloatNormals(copiedPositions, subIndices), VertexBuffer.NormalKind);
  vData.set(bakeRevolverSurfaceColors(copiedPositions, mode), VertexBuffer.ColorKind);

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

  let enhancedMaterial: PBRMaterial | null = null;
  if (mesh.material instanceof PBRMaterial) {
    enhancedMaterial = enhanceRevolverMaterial(mesh.material, scene, tag);
    mesh.material = enhancedMaterial;
  }

  const woodMaterial = createRevolverWoodGripMaterial(scene, tag);
  const hwMats = createRevolverHardwareMaterials(scene, tag);

  // Darken the recessed barrel muzzle bore so the front crown has crisp depth
  const muzzleBore = MeshBuilder.CreateCylinder(
    `${tag}_revolverMuzzleBore`,
    { height: 0.042, diameter: 0.042, tessellation: 18 },
    scene
  );
  muzzleBore.rotation.z = Math.PI * 0.5;
  muzzleBore.position.set(-0.468, REVOLVER_BORE_Y, REVOLVER_BORE_Z);
  muzzleBore.material = hwMats.boreMat;
  muzzleBore.overrideMaterialSideOrientation = mesh.overrideMaterialSideOrientation;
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
        woodMaterial.dispose();
        Object.values(hwMats).forEach((m) => m.dispose());
      },
    };
  }

  // Precompute all 5 chamber center axes in raw GLB space so we can cleanly carve out
  // Tripo's lumpy baked-in bullet plugs from Slots 1, 2, 3!
  const holeCenters: Array<[number, number]> = [];
  for (let s = 0; s < 5; s++) {
    const a = REVOLVER_CHAMBER_BASE_ANGLE + s * REVOLVER_CHAMBER_STEP_RAD;
    holeCenters.push([
      REVOLVER_CYL_OPEN_Y + REVOLVER_CHAMBER_RADIUS * Math.cos(a),
      REVOLVER_CYL_OPEN_Z + REVOLVER_CHAMBER_RADIUS * Math.sin(a),
    ]);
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
      // Carve out the scan's baked-in lumpy cartridge plugs inside Slots 1..3 + mushy center ratchet bump
      let insideChamberPlug = false;
      for (let h = 0; h < 5; h++) {
        const hy = holeCenters[h][0];
        const hz = holeCenters[h][1];
        if (Math.hypot(cy - hy, cz - hz) < 0.0294) {
          insideChamberPlug = true;
          break;
        }
      }
      if (insideChamberPlug || (distYZ < 0.0355 && cx > 0.014)) {
        continue;
      }
      cylIndicesRaw.push(i0, i1, i2);
    } else {
      // Cleanly separate carved walnut wood grip below the silver recoil shield & upper backstrap tang
      const xMinGrip = cy < -0.115 ? 0.198 : 0.222;
      const yMaxGrip = 0.010 - 0.34 * (cx - 0.23);
      if (cx >= xMinGrip && cy <= yMaxGrip) {
        gripIndicesRaw.push(i0, i1, i2);
      } else {
        frameIndices.push(i0, i1, i2);
      }
    }
  }

  if (frameIndices.length > 0) {
    mesh.setIndices(frameIndices);
    mesh.setVerticesData(VertexBuffer.NormalKind, computeSmoothFloatNormals(pos, frameIndices), false);
    mesh.setVerticesData(VertexBuffer.ColorKind, bakeRevolverSurfaceColors(pos, 'frame'), false);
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

  if (gripIndicesRaw.length >= 3) {
    gripMesh = extractSubMeshByIndices(
      mesh,
      gripIndicesRaw,
      `${tag}_revolverWoodGrip`,
      scene,
      'grip'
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
      'cylinder',
      { y: -REVOLVER_CYL_OPEN_Y, z: -REVOLVER_CYL_OPEN_Z }
    );
    cylinderMesh.parent = cranePivot;
    cylinderMesh.material = mesh.material;
    extraMeshes.push(cylinderMesh);

    const sideOrient = mesh.overrideMaterialSideOrientation;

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
    yokeBar.overrideMaterialSideOrientation = sideOrient;
    yokeBar.isPickable = false;
    yokeBar.alwaysSelectAsActiveMesh = true;
    yokeBar.receiveShadows = true;
    yokeBar.parent = craneArmPivot;
    extraMeshes.push(yokeBar);

    const yokePin = MeshBuilder.CreateCylinder(
      `${tag}_revolverYokePin`,
      { height: 0.056, diameter: 0.024, tessellation: 14 },
      scene
    );
    yokePin.rotation.z = Math.PI * 0.5;
    yokePin.position.set(0.012, 0, 0);
    yokePin.material = hwMats.craneSteelMat;
    yokePin.overrideMaterialSideOrientation = sideOrient;
    yokePin.isPickable = false;
    yokePin.alwaysSelectAsActiveMesh = true;
    yokePin.receiveShadows = true;
    yokePin.parent = craneArmPivot;
    extraMeshes.push(yokePin);

    // Protruding polished stainless ejector rod + knurled tip collar + machined 5-point Star Extractor
    ejectorRodPivot = new TransformNode(`${tag}_revolverEjectorPivot`, scene);
    ejectorRodPivot.parent = cranePivot;

    const ejectorShaft = MeshBuilder.CreateCylinder(
      `${tag}_revolverEjectorShaft`,
      { height: 0.168, diameter: 0.023, tessellation: 18 },
      scene
    );
    ejectorShaft.rotation.z = Math.PI * 0.5;
    ejectorShaft.position.set(-0.354, 0, 0);
    ejectorShaft.material = hwMats.ejectorSteelMat;
    ejectorShaft.overrideMaterialSideOrientation = sideOrient;
    ejectorShaft.isPickable = false;
    ejectorShaft.alwaysSelectAsActiveMesh = true;
    ejectorShaft.receiveShadows = true;
    ejectorShaft.parent = ejectorRodPivot;
    extraMeshes.push(ejectorShaft);

    const ejectorTip = MeshBuilder.CreateCylinder(
      `${tag}_revolverEjectorTip`,
      { height: 0.028, diameter: 0.032, tessellation: 20 },
      scene
    );
    ejectorTip.rotation.z = Math.PI * 0.5;
    ejectorTip.position.set(-0.440, 0, 0);
    ejectorTip.material = hwMats.ejectorSteelMat;
    ejectorTip.overrideMaterialSideOrientation = sideOrient;
    ejectorTip.isPickable = false;
    ejectorTip.alwaysSelectAsActiveMesh = true;
    ejectorTip.receiveShadows = true;
    ejectorTip.parent = ejectorRodPivot;
    extraMeshes.push(ejectorTip);

    const starExtractor = createStarExtractorMesh(
      `${tag}_revolverStarExtractor`,
      scene,
      hwMats.ejectorSteelMat,
      sideOrient
    );
    starExtractor.parent = ejectorRodPivot;
    extraMeshes.push(starExtractor);

    const starCenterPin = MeshBuilder.CreateCylinder(
      `${tag}_revolverStarPin`,
      { height: 0.012, diameter: 0.014, tessellation: 14 },
      scene
    );
    starCenterPin.rotation.z = Math.PI * 0.5;
    starCenterPin.position.set(0.020, 0, 0);
    starCenterPin.material = hwMats.boreMat;
    starCenterPin.overrideMaterialSideOrientation = sideOrient;
    starCenterPin.isPickable = false;
    starCenterPin.alwaysSelectAsActiveMesh = true;
    starCenterPin.parent = ejectorRodPivot;
    extraMeshes.push(starCenterPin);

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

    // Build all 5 precision hollow chamber bores + lathed .38 Special brass/copper cartridges
    for (let slotIdx = 0; slotIdx < 5; slotIdx++) {
      const ang = REVOLVER_CHAMBER_BASE_ANGLE + slotIdx * REVOLVER_CHAMBER_STEP_RAD;
      const cy = REVOLVER_CHAMBER_RADIUS * Math.cos(ang);
      const cz = REVOLVER_CHAMBER_RADIUS * Math.sin(ang);

      const slotRoot = new TransformNode(`${tag}_chamber_${slotIdx}`, scene);
      slotRoot.parent = cylinderMesh;
      slotRoot.position.set(0, cy, cz);

      // True open-ended hollow machined dark gunmetal bore wall (always visible so all 5 bores look razor-clean)
      const boreBackingMesh = createHollowChamberBoreMesh(
        `${tag}_chamberBore_${slotIdx}`,
        scene,
        hwMats.boreMat,
        sideOrient
      );
      boreBackingMesh.parent = slotRoot;
      extraMeshes.push(boreBackingMesh);

      const cart = createRevolverCartridgeAssembly(
        scene,
        `${tag}_slot${slotIdx}`,
        {
          brassMat: hwMats.brassMat,
          copperMat: hwMats.copperMat,
          primerMat: hwMats.livePrimerMat,
          spentPrimerMat: hwMats.spentPrimerMat,
        },
        sideOrient
      );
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
      slot.boreBackingMesh.isVisible = baseVis;
      slot.rimMesh.isVisible = false;
      if (st === 'empty') {
        slot.caseMesh.isVisible = false;
        slot.primerMesh.isVisible = false;
        slot.spentPrimerMesh.isVisible = false;
        slot.bulletMesh.isVisible = false;
      } else if (st === 'spent') {
        slot.caseMesh.isVisible = baseVis;
        slot.primerMesh.isVisible = false;
        slot.spentPrimerMesh.isVisible = baseVis;
        slot.bulletMesh.isVisible = false;
      } else {
        slot.caseMesh.isVisible = baseVis;
        slot.primerMesh.isVisible = baseVis;
        slot.spentPrimerMesh.isVisible = false;
        slot.bulletMesh.isVisible = baseVis;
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
      woodMaterial.dispose();
      Object.values(hwMats).forEach((m) => m.dispose());
    },
  };
}
