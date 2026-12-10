import {
  AbstractMesh,
  Mesh,
  MeshoptCompression,
  Scene,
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
// - Floating ammo cartridges live around (cz > -0.015, cy < -0.16, cx < -0.18)
// - Swung-out 5-shot cylinder + ejector assembly has X-aligned axis at (CY_OPEN, CZ_OPEN), R ≈ 0.1225
// - Closed position inside the frame window sits cleanly centered between top strap (0.357) and bottom bar (0.116)
export const REVOLVER_CYL_OPEN_Y = 0.0467;
export const REVOLVER_CYL_OPEN_Z = -0.0453;
export const REVOLVER_CYL_CLOSED_Y = 0.2366;
export const REVOLVER_CYL_CLOSED_Z = -0.1789;
export const REVOLVER_BORE_Y = 0.29;
export const REVOLVER_BORE_Z = -0.1789;
export const REVOLVER_FRONT_SIGHT_Y = 0.4107;
export const REVOLVER_REAR_SIGHT_Y = 0.394;

export interface PreparedRevolverRig {
  frameMesh: Mesh;
  cylinderMesh: Mesh | null;
  cranePivot: TransformNode | null;
  allMeshes: AbstractMesh[];
  setCylinderState: (open01: number, spinRad: number) => void;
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

  const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
  const idx = mesh.getIndices();
  if (!pos || !idx || idx.length < 3) {
    return {
      frameMesh: mesh,
      cylinderMesh: null,
      cranePivot: null,
      allMeshes: [mesh],
      setCylinderState: () => {},
      dispose: () => {},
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

  if (cylIndicesRaw.length >= 3) {
    // Remap only vertices used by the cylinder (~17% of vertex buffer) and recenter around cylinder axis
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
  }

  const allMeshes: AbstractMesh[] = cylinderMesh ? [mesh, cylinderMesh] : [mesh];

  const setCylinderState = (open01: number, spinRad: number) => {
    if (!cranePivot || !cylinderMesh) return;
    const t = Math.max(0, Math.min(1, open01));
    const s = t * t * (3 - 2 * t);
    const arcOutZ = Math.sin(s * Math.PI) * 0.022;
    cranePivot.position.set(
      0,
      REVOLVER_CYL_CLOSED_Y + (REVOLVER_CYL_OPEN_Y - REVOLVER_CYL_CLOSED_Y) * s,
      REVOLVER_CYL_CLOSED_Z + (REVOLVER_CYL_OPEN_Z - REVOLVER_CYL_CLOSED_Z) * s + arcOutZ
    );
    // Subtle 3.5% clearance squeeze when closed so top strap & frame window never z-fight
    const fitScale = 0.965 + 0.035 * s;
    cranePivot.scaling.set(1, fitScale, fitScale);
    cylinderMesh.rotationQuaternion = null;
    cylinderMesh.rotation.set(spinRad, 0, 0);
  };

  setCylinderState(0, 0);

  return {
    frameMesh: mesh,
    cylinderMesh,
    cranePivot,
    allMeshes,
    setCylinderState,
    dispose: () => {
      cylinderMesh?.dispose();
      cranePivot?.dispose();
    },
  };
}
