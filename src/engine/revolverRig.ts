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

export function enhanceRevolverMaterial(
  mat: PBRMaterial,
  scene: Scene,
  tag: string
): PBRMaterial {
  const enhanced = mat.clone(`${tag}_revolverEnhancedMat`);
  if (enhanced.albedoTexture && enhanced.albedoTexture !== mat.albedoTexture) {
    enhanced.albedoTexture.dispose();
  }
  enhanced.albedoTexture = mat.albedoTexture;
  if (enhanced.bumpTexture && enhanced.bumpTexture !== mat.bumpTexture) {
    enhanced.bumpTexture.dispose();
  }
  enhanced.bumpTexture = mat.bumpTexture;
  if (enhanced.metallicTexture && enhanced.metallicTexture !== mat.metallicTexture) {
    enhanced.metallicTexture.dispose();
  }
  enhanced.metallicTexture = mat.metallicTexture;
  if (enhanced.ambientTexture && enhanced.ambientTexture !== mat.ambientTexture) {
    enhanced.ambientTexture.dispose();
  }
  enhanced.ambientTexture = mat.ambientTexture;

  // Lift Tripo scan PBR clarity: sharper blued steel / satin wood contrast + oiled gunmetal clearcoat
  enhanced.albedoColor = new Color3(1.18, 1.17, 1.18);
  enhanced.metallic = 0.92;
  enhanced.roughness = 0.68;
  enhanced.useRoughnessFromMetallicTextureGreen = true;
  enhanced.useMetallnessFromMetallicTextureBlue = true;
  enhanced.useAmbientOcclusionFromMetallicTextureRed = true;
  enhanced.metallicF0Factor = 0.94;
  enhanced.directIntensity = 1.48;
  enhanced.environmentIntensity = 1.24;
  enhanced.specularIntensity = 1.26;
  enhanced.maxSimultaneousLights = 10;

  if (enhanced.bumpTexture) {
    enhanced.bumpTexture.level = 1.55;
  }

  // Oiled gunmetal clearcoat sheen along fluted cylinder, top strap, and barrel rib
  enhanced.clearCoat.isEnabled = true;
  enhanced.clearCoat.intensity = 0.48;
  enhanced.clearCoat.roughness = 0.16;
  enhanced.clearCoat.indexOfRefraction = 1.54;
  enhanced.clearCoat.isTintEnabled = true;
  enhanced.clearCoat.tintColor = new Color3(0.90, 0.94, 1.0);

  // Subtle anisotropic brushed-metal specular highlights
  enhanced.anisotropy.isEnabled = true;
  enhanced.anisotropy.intensity = 0.36;

  // High-frequency machined metal grain so close-up bodycam frames stay razor crisp
  const detailTex = getRevolverMicroDetailTexture(scene);
  enhanced.detailMap.isEnabled = true;
  enhanced.detailMap.texture = detailTex;
  enhanced.detailMap.diffuseBlendLevel = 0.18;
  enhanced.detailMap.bumpLevel = 0.34;
  enhanced.detailMap.roughnessBlendLevel = 0.24;

  return enhanced;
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
  brassMat.albedoColor = new Color3(0.88, 0.67, 0.26);
  brassMat.metallic = 0.94;
  brassMat.roughness = 0.18;
  brassMat.clearCoat.isEnabled = true;
  brassMat.clearCoat.intensity = 0.36;
  brassMat.clearCoat.roughness = 0.14;
  brassMat.directIntensity = 1.38;
  brassMat.environmentIntensity = 1.25;
  brassMat.maxSimultaneousLights = 10;

  const copperMat = new PBRMaterial(`${tag}_revCopperMat`, scene);
  copperMat.albedoColor = new Color3(0.76, 0.38, 0.20);
  copperMat.metallic = 0.92;
  copperMat.roughness = 0.22;
  copperMat.clearCoat.isEnabled = true;
  copperMat.clearCoat.intensity = 0.24;
  copperMat.clearCoat.roughness = 0.20;
  copperMat.directIntensity = 1.35;
  copperMat.environmentIntensity = 1.20;
  copperMat.maxSimultaneousLights = 10;

  const livePrimerMat = new PBRMaterial(`${tag}_revLivePrimerMat`, scene);
  livePrimerMat.albedoColor = new Color3(0.82, 0.83, 0.85);
  livePrimerMat.metallic = 0.94;
  livePrimerMat.roughness = 0.16;
  livePrimerMat.maxSimultaneousLights = 10;

  const spentPrimerMat = new PBRMaterial(`${tag}_revSpentPrimerMat`, scene);
  spentPrimerMat.albedoColor = new Color3(0.08, 0.075, 0.07);
  spentPrimerMat.metallic = 0.35;
  spentPrimerMat.roughness = 0.68;
  spentPrimerMat.maxSimultaneousLights = 10;

  const boreMat = new PBRMaterial(`${tag}_revBoreMat`, scene);
  boreMat.albedoColor = new Color3(0.025, 0.028, 0.034);
  boreMat.metallic = 0.86;
  boreMat.roughness = 0.30;
  boreMat.maxSimultaneousLights = 10;

  const craneSteelMat = new PBRMaterial(`${tag}_revCraneSteelMat`, scene);
  craneSteelMat.albedoColor = new Color3(0.16, 0.17, 0.19);
  craneSteelMat.metallic = 0.90;
  craneSteelMat.roughness = 0.28;
  craneSteelMat.clearCoat.isEnabled = true;
  craneSteelMat.clearCoat.intensity = 0.40;
  craneSteelMat.clearCoat.roughness = 0.18;
  craneSteelMat.maxSimultaneousLights = 10;

  const ejectorSteelMat = new PBRMaterial(`${tag}_revEjectorSteelMat`, scene);
  ejectorSteelMat.albedoColor = new Color3(0.68, 0.70, 0.74);
  ejectorSteelMat.metallic = 0.96;
  ejectorSteelMat.roughness = 0.18;
  ejectorSteelMat.clearCoat.isEnabled = true;
  ejectorSteelMat.clearCoat.intensity = 0.48;
  ejectorSteelMat.clearCoat.roughness = 0.12;
  ejectorSteelMat.directIntensity = 1.42;
  ejectorSteelMat.environmentIntensity = 1.28;
  ejectorSteelMat.maxSimultaneousLights = 10;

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
 * - Rear rim at +X (x = +0.021), copper round-nose tip at -X (x = -0.276).
 * Matches the exact raw glTF cylinder coordinate frame!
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

  // Brass casing body (x from -0.205 to +0.015, length = 0.220)
  const caseMesh = MeshBuilder.CreateCylinder(
    `${tag}_case`,
    { height: 0.220, diameter: 0.0365, tessellation: 14 },
    scene
  );
  caseMesh.rotation.z = Math.PI * 0.5;
  caseMesh.position.x = -0.095;
  caseMesh.material = mats.brassMat;
  caseMesh.parent = root;

  // Rimmed base (x from +0.015 to +0.0215)
  const rimMesh = MeshBuilder.CreateCylinder(
    `${tag}_rim`,
    { height: 0.0075, diameter: 0.0455, tessellation: 16 },
    scene
  );
  rimMesh.rotation.z = Math.PI * 0.5;
  rimMesh.position.x = 0.0178;
  rimMesh.material = mats.brassMat;
  rimMesh.parent = root;

  // Center primer cap on rear face (live silver)
  const primerMesh = MeshBuilder.CreateCylinder(
    `${tag}_primer`,
    { height: 0.0022, diameter: 0.0145, tessellation: 12 },
    scene
  );
  primerMesh.rotation.z = Math.PI * 0.5;
  primerMesh.position.x = 0.0216;
  primerMesh.material = mats.primerMat;
  primerMesh.parent = root;

  // Smoked firing-pin struck primer overlay (shown when casing is spent)
  const spentPrimerMesh = MeshBuilder.CreateCylinder(
    `${tag}_spentPrimer`,
    { height: 0.0026, diameter: 0.0155, tessellation: 12 },
    scene
  );
  spentPrimerMesh.rotation.z = Math.PI * 0.5;
  spentPrimerMesh.position.x = 0.0218;
  spentPrimerMesh.material = mats.spentPrimerMat ?? mats.primerMat;
  spentPrimerMesh.parent = root;
  spentPrimerMesh.isVisible = false;

  // Copper-jacketed .38 Special round-nose projectile (x from -0.278 to -0.200)
  const bulletBody = MeshBuilder.CreateCylinder(
    `${tag}_bulletCyl`,
    { height: 0.056, diameterTop: 0.0345, diameterBottom: 0.0305, tessellation: 14 },
    scene
  );
  bulletBody.rotation.z = Math.PI * 0.5;
  bulletBody.position.x = -0.226;

  const bulletTip = MeshBuilder.CreateSphere(
    `${tag}_bulletTip`,
    { diameter: 0.0305, segments: 8 },
    scene
  );
  bulletTip.scaling.set(1.35, 1, 1);
  bulletTip.position.x = -0.254;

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

  const hwMats = createRevolverHardwareMaterials(scene, tag);

  // Darken the recessed barrel muzzle bore so the front crown has crisp depth
  const muzzleBore = MeshBuilder.CreateCylinder(
    `${tag}_revolverMuzzleBore`,
    { height: 0.042, diameter: 0.038, tessellation: 14 },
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
        Object.values(hwMats).forEach((m) => m.dispose());
      },
    };
  }

  const frameIndices: number[] = [];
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

    // Isolate the swung-out 5-shot cylinder + ejector rod + star extractor
    const distYZ = Math.hypot(cy - REVOLVER_CYL_OPEN_Y, cz - REVOLVER_CYL_OPEN_Z);
    const isCylinder = cx >= -0.295 && cx <= 0.024 && distYZ <= 0.1245 && cz > -0.169;
    if (isCylinder) {
      cylIndicesRaw.push(i0, i1, i2);
    } else {
      frameIndices.push(i0, i1, i2);
    }
  }

  if (frameIndices.length > 0) {
    mesh.setIndices(frameIndices);
  }

  let cylinderMesh: Mesh | null = null;
  let cranePivot: TransformNode | null = null;
  let craneArmPivot: TransformNode | null = null;
  let ejectorRodPivot: TransformNode | null = null;
  let ejectorTipAnchor: TransformNode | null = null;
  let loadWindowAnchor: TransformNode | null = null;
  let loadApproachAnchor: TransformNode | null = null;
  const extraMeshes: AbstractMesh[] = [muzzleBore];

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
    const remap = new Int32Array(Math.floor(pos.length / 3)).fill(-1);
    const usedVerts: number[] = [];
    const cylIndices = new Uint32Array(cylIndicesRaw.length);

    for (let i = 0; i < cylIndicesRaw.length; i++) {
      const oldIdx = cylIndicesRaw[i];
      let newIdx = remap[oldIdx];
      if (newIdx === -1) {
        newIdx = usedVerts.length;
        remap[oldIdx] = newIdx;
        usedVerts.push(oldIdx);
      }
      cylIndices[i] = newIdx;
    }

    const vData = new VertexData();
    const vertCount = usedVerts.length;
    vData.indices = cylIndices;

    for (const kind of VERTEX_ATTR_KINDS) {
      const src = mesh.getVerticesData(kind);
      const vb = mesh.getVertexBuffer(kind);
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
          dst[dstBase + 1] -= REVOLVER_CYL_OPEN_Y;
          dst[dstBase + 2] -= REVOLVER_CYL_OPEN_Z;
        }
      }
      vData.set(dst, kind);
    }

    cranePivot = new TransformNode(`${tag}_revolverCranePivot`, scene);
    cranePivot.parent = mesh;

    cylinderMesh = new Mesh(`${tag}_revolverCylinder`, scene);
    vData.applyToMesh(cylinderMesh, false);
    cylinderMesh.parent = cranePivot;
    cylinderMesh.material = mesh.material;
    cylinderMesh.isPickable = false;
    cylinderMesh.alwaysSelectAsActiveMesh = true;
    cylinderMesh.receiveShadows = mesh.receiveShadows;
    cylinderMesh.isVisible = mesh.isVisible;
    extraMeshes.push(cylinderMesh);

    // Sleek steel crane/yoke arm connecting the under-barrel hinge to the front center of the cylinder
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

    // Protruding brushed-steel ejector rod + knurled tip collar + rear star extractor head
    ejectorRodPivot = new TransformNode(`${tag}_revolverEjectorPivot`, scene);
    ejectorRodPivot.parent = cranePivot;

    const ejectorShaft = MeshBuilder.CreateCylinder(
      `${tag}_revolverEjectorShaft`,
      { height: 0.168, diameter: 0.023, tessellation: 14 },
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
      { height: 0.028, diameter: 0.032, tessellation: 16 },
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
      { height: 0.009, diameter: 0.048, tessellation: 10 },
      scene
    );
    starExtractorCore.rotation.z = Math.PI * 0.5;
    starExtractorCore.position.set(0.022, 0, 0);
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

    // Build all 5 precision cylinder bores + removable .38 Special brass/copper cartridges
    for (let slotIdx = 0; slotIdx < 5; slotIdx++) {
      const ang = REVOLVER_CHAMBER_BASE_ANGLE + slotIdx * REVOLVER_CHAMBER_STEP_RAD;
      const cy = REVOLVER_CHAMBER_RADIUS * Math.cos(ang);
      const cz = REVOLVER_CHAMBER_RADIUS * Math.sin(ang);

      const slotRoot = new TransformNode(`${tag}_chamber_${slotIdx}`, scene);
      slotRoot.parent = cylinderMesh;
      slotRoot.position.set(0, cy, cz);

      // Deep machined dark chamber bore disc inside the rear pocket when empty
      const boreBackingMesh = MeshBuilder.CreateCylinder(
        `${tag}_chamberBore_${slotIdx}`,
        { height: 0.016, diameter: 0.036, tessellation: 14 },
        scene
      );
      boreBackingMesh.rotation.z = Math.PI * 0.5;
      boreBackingMesh.position.x = -0.008;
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
      Object.values(hwMats).forEach((m) => m.dispose());
    },
  };
}
