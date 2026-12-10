import {
  AbstractMesh,
  ArcRotateCamera,
  AssetContainer,
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  Effect,
  Engine,
  HemisphericLight,
  InstancedMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
  PostProcess,
  Quaternion,
  RawCubeTexture,
  Scene,
  SceneLoader,
  ShadowGenerator,
  SpotLight,
  Texture,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { RegisterGLTF2Loader } from '@babylonjs/loaders/glTF/2.0/glTFLoader';
import { RegisterGLTFFileLoader } from '@babylonjs/loaders/glTF/glTFFileLoader';
import {
  detectTouchDevice,
  ENEMY_MODEL_URL,
  getPublicAssetCandidates,
  type GraphicsQuality,
  type LightingPreset,
  type OpticsConfig,
  type ResolutionPreset,
  type ShadowQuality,
  type TacticalDeviceMode,
  type WeaponId,
} from '../types/bodycam';
import {
  createLobbyRiggedSoldier,
  type LobbyRiggedSoldierHandle,
} from './soldierSystem';
import {
  configureMeshoptDecoder,
  prepareRevolverHierarchy,
  type PreparedRevolverRig,
} from './revolverRig';

export type LobbyCameraFocus = 'full' | 'ak' | 'glock' | 'sniper' | 'shotgun' | 'revolver';

export interface LobbyLoadProgress {
  ready: boolean;
  hasError: boolean;
  percent: number;
  stageLabel: string;
}

export interface LobbySceneHandle {
  setFocusPreset: (focus: LobbyCameraFocus) => void;
  applyOptics: (optics: OpticsConfig) => void;
  setRightPanelFraction: (fraction: number) => void;
  retryLoad: () => void;
  dispose: () => void;
}

const RESOLUTION_SHORT_PX: Record<Exclude<ResolutionPreset, 'native'>, number> = {
  '240p': 240,
  '320p': 320,
  '480p': 480,
  '720p': 720,
  '1080p': 1080,
  '1440p': 1440,
  '2160p': 2160,
};

function computeHardwareScalingLevel(
  preset: ResolutionPreset,
  canvas?: HTMLCanvasElement | null
): number {
  if (typeof window === 'undefined') return 1;
  if (preset === 'native') {
    const dpr = Math.min(2.2, window.devicePixelRatio || 1);
    return 1 / dpr;
  }
  const shortPx = RESOLUTION_SHORT_PX[preset];
  const cssW = canvas?.clientWidth || window.innerWidth;
  const cssH = canvas?.clientHeight || window.innerHeight;
  const cssShort = Math.max(1, Math.min(cssW, cssH));
  return Math.max(0.4, Math.min(4.0, cssShort / shortPx));
}

function isArmOverlayMesh(mesh: AbstractMesh): boolean {
  if (/armmesh|arms_0|Object_7/i.test(mesh.name) || Boolean(mesh.skeleton)) {
    return true;
  }
  let cur = mesh.parent;
  while (cur) {
    if (/armmesh|arms_0/i.test(cur.name)) return true;
    cur = cur.parent;
  }
  const matName = mesh.material?.name ?? '';
  if (/arm|glove|sleeve|skin/i.test(matName)) return true;
  return false;
}

function applyMaxAnisotropy(tex: Texture, scene: Scene): void {
  const maxAniso = scene.getEngine().getCaps().maxAnisotropy || 4;
  tex.anisotropicFilteringLevel = Math.min(8, maxAniso);
}

function tunePbrMaterials(container: AssetContainer, scene: Scene): void {
  container.materials.forEach((mat) => {
    if (!(mat instanceof PBRMaterial)) return;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    mat.useAlphaFromAlbedoTexture = false;
    mat.forceDepthWrite = true;
    [
      mat.albedoTexture,
      mat.bumpTexture,
      mat.metallicTexture,
      mat.ambientTexture,
      mat.emissiveTexture,
    ].forEach((t) => {
      if (t instanceof Texture) {
        applyMaxAnisotropy(t, scene);
      }
    });
    mat.environmentIntensity = 0.82;
    mat.directIntensity = 1.24;
    mat.maxSimultaneousLights = 6;
  });
}

async function fetchGlbBytes(
  url: string,
  onProgress?: (ratio: number) => void,
  timeoutMs = 45000
): Promise<Uint8Array> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : 0;
  try {
    const res = await fetch(url, {
      cache: 'default',
      signal: controller?.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
    let bytes: Uint8Array;
    if (res.body && typeof res.body.getReader === 'function' && totalBytes > 0) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          received += value.byteLength;
          onProgress?.(Math.min(0.95, received / totalBytes));
        }
      }
      bytes = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      const buf = await res.arrayBuffer();
      bytes = new Uint8Array(buf);
    }
    onProgress?.(0.98);
    const isGlbMagic =
      bytes.byteLength >= 20 &&
      bytes[0] === 0x67 &&
      bytes[1] === 0x6c &&
      bytes[2] === 0x54 &&
      bytes[3] === 0x46;
    if (!isGlbMagic) {
      throw new Error(`Invalid GLB header from ${url}`);
    }
    return bytes;
  } finally {
    if (timeoutId) {
      window.clearTimeout(timeoutId);
    }
  }
}

async function loadAssetWithCandidates(
  assetPath: string,
  scene: Scene,
  isAborted: () => boolean,
  onProgress?: (ratio: number) => void
): Promise<AssetContainer> {
  RegisterGLTF2Loader();
  RegisterGLTFFileLoader();
  const candidates = getPublicAssetCandidates(assetPath);
  const fileName = assetPath.split('/').pop() || 'model.glb';
  let lastError: unknown;
  for (const url of candidates) {
    if (isAborted()) {
      throw new Error(`Aborted loading ${assetPath}`);
    }
    try {
      const bytes = await fetchGlbBytes(url, onProgress);
      if (isAborted()) {
        throw new Error(`Aborted loading ${assetPath}`);
      }
      const container = await SceneLoader.LoadAssetContainerAsync(
        '',
        bytes,
        scene,
        undefined,
        '.glb',
        fileName
      );
      onProgress?.(1);
      return container;
    } catch (err) {
      lastError = err;
    }
  }
  for (const url of candidates) {
    if (isAborted()) break;
    try {
      return await SceneLoader.LoadAssetContainerAsync(
        '',
        url,
        scene,
        (evt) => {
          if (evt.lengthComputable && evt.total > 0) {
            onProgress?.(Math.min(1, evt.loaded / evt.total));
          }
        },
        '.glb'
      );
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Falha ao carregar ${assetPath}`);
}

interface NormalizedLobbyWeapon {
  root: TransformNode;
  alignNode: TransformNode;
  meshes: AbstractMesh[];
  localLength: number;
  dispose: () => void;
}

function buildNormalizedLobbyWeapon(
  weaponId: WeaponId,
  container: AssetContainer,
  tag: string,
  scene: Scene,
  shadowGen: ShadowGenerator | null
): NormalizedLobbyWeapon {
  const inst = container.instantiateModelsToScene((name) => `lobby_${tag}_${name}`, false);
  inst.animationGroups.forEach((ag) => {
    ag.stop();
    ag.dispose();
  });

  const root = new TransformNode(`lobbyWpnRoot_${tag}`, scene);
  const alignNode = new TransformNode(`lobbyWpnAlign_${tag}`, scene);
  alignNode.parent = root;

  const orientNode =
    weaponId === 'shotgun' || weaponId === 'revolver'
      ? new TransformNode(`lobbyWpnOrient_${tag}`, scene)
      : null;
  if (orientNode) {
    orientNode.parent = alignNode;
    orientNode.rotation.set(0, weaponId === 'shotgun' ? Math.PI * 0.5 : -Math.PI * 0.5, 0);
  }

  inst.rootNodes.forEach((rn) => {
    rn.parent = orientNode ?? alignNode;
  });

  let revRig: PreparedRevolverRig | null = null;
  if (weaponId === 'revolver') {
    revRig = prepareRevolverHierarchy(inst.rootNodes, scene, `lobby_${tag}`, { receiveShadows: true });
    revRig?.setCylinderState(0, 0);
  }

  const visibleMeshes: AbstractMesh[] = [];
  const collect = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        node.isPickable = false;
        if (isArmOverlayMesh(node)) {
          node.isVisible = false;
          node.skeleton = null;
          node.setEnabled(false);
        } else {
          node.isVisible = true;
          if (!(node instanceof InstancedMesh)) node.receiveShadows = true;
          if (weaponId !== 'revolver') {
            shadowGen?.addShadowCaster(node, false);
          }
          visibleMeshes.push(node);
        }
      }
    }
    node.getChildren().forEach((c) => {
      if (c instanceof TransformNode || c instanceof AbstractMesh) collect(c);
    });
  };

  inst.rootNodes.forEach((rn) => {
    if (rn instanceof TransformNode || rn instanceof AbstractMesh) collect(rn);
  });

  root.computeWorldMatrix(true);
  let minV = new Vector3(Infinity, Infinity, Infinity);
  let maxV = new Vector3(-Infinity, -Infinity, -Infinity);

  visibleMeshes.forEach((m) => {
    m.computeWorldMatrix(true);
    const bi = m.getBoundingInfo();
    minV = Vector3.Minimize(minV, bi.boundingBox.minimumWorld);
    maxV = Vector3.Maximize(maxV, bi.boundingBox.maximumWorld);
  });

  const rawLength = Math.max(0.01, maxV.z - minV.z);
  const targetLength =
    weaponId === 'shotgun'
      ? 0.94
      : weaponId === 'sniper'
        ? 0.88
        : weaponId === 'ak'
          ? 0.86
          : weaponId === 'revolver'
            ? 0.23
            : 0.21;
  const s = targetLength / rawLength;
  alignNode.scaling.setAll(s);

  const cx = (minV.x + maxV.x) * 0.5 * s;
  const cy = (minV.y + maxV.y) * 0.5 * s;
  const minZScaled = minV.z * s;
  const minYScaled = minV.y * s;
  const maxYScaled = maxV.y * s;

  const pivotZ =
    weaponId === 'sniper'
      ? minZScaled + targetLength * 0.44
      : weaponId === 'shotgun'
        ? minZScaled + targetLength * 0.36
        : weaponId === 'ak'
          ? minZScaled + targetLength * 0.34
          : minZScaled + targetLength * 0.34;
  const pivotY =
    weaponId === 'glock' || weaponId === 'revolver'
      ? minYScaled + (maxYScaled - minYScaled) * 0.42
      : cy;

  alignNode.position.set(-cx, -pivotY, -pivotZ);
  root.computeWorldMatrix(true);

  return {
    root,
    alignNode,
    meshes: visibleMeshes,
    localLength: targetLength,
    dispose() {
      visibleMeshes.forEach((m) => shadowGen?.removeShadowCaster(m, false));
      revRig?.dispose();
      inst.dispose();
      orientNode?.dispose();
      alignNode.dispose();
      root.dispose();
    },
  };
}

function buildOrientationQuaternion(forwardDir: Vector3, desiredUpDir: Vector3): Quaternion {
  const fwd = forwardDir.clone().normalize();
  const right = Vector3.Cross(desiredUpDir, fwd).normalize();
  const up = Vector3.Cross(fwd, right).normalize();
  const rotMat = Matrix.FromValues(
    right.x,
    right.y,
    right.z,
    0,
    up.x,
    up.y,
    up.z,
    0,
    fwd.x,
    fwd.y,
    fwd.z,
    0,
    0,
    0,
    0,
    1
  );
  return Quaternion.FromRotationMatrix(rotMat);
}

const LOBBY_FACE_MOSAIC_SHADER = `
  varying vec2 vUV;
  uniform sampler2D textureSampler;
  uniform float uAspect;
  uniform vec2 uTexelSize;
  uniform vec4 uFaceSeg;
  uniform vec4 uFaceMeta;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  // Exact enemy mosaic censor algorithm from bodycamShader.ts (evalEyeCensorRect + applyStrongEyeCensor)
  vec3 applyEnemyStyleFaceCensor(
    vec2 uv,
    vec4 seg,
    vec4 meta,
    vec3 baseColor
  ) {
    float str = clamp(meta.w, 0.0, 1.0);
    if (meta.z < 0.5 || str <= 0.01) return baseColor;

    vec2 aspScale = vec2(uAspect, 1.0);
    vec2 p1 = seg.xy * aspScale;
    vec2 p2 = seg.zw * aspScale;
    vec2 ba = p2 - p1;
    float baLen = length(ba);
    if (baLen < 0.0005) return baseColor;

    vec2 dir = ba / baLen;
    vec2 perpDir = vec2(-dir.y, dir.x);
    vec2 pa = uv * aspScale - p1;

    float along = dot(pa, dir);
    float perp = dot(pa, perpDir);
    float halfH = max(meta.x, 0.002);

    float dAlong = max(-along, along - baLen);
    float dPerp = abs(perp) - halfH;
    float rectDist = max(dAlong, dPerp);
    float aa = max(uTexelSize.y * 1.15, 0.0004);
    float mask = (1.0 - smoothstep(-aa, aa, rectDist)) * str;
    if (mask <= 0.004) return baseColor;

    // Preserve enemy mosaic tile density & exact darkBlock pixelation across full face
    float cellH = max(halfH * 0.28, 0.0014);
    float cellW = cellH * 1.12;
    float qAlong = (floor(along / cellW) + 0.5) * cellW;
    float qPerp = (floor(perp / cellH) + 0.5) * cellH;
    qAlong = clamp(qAlong, cellW * 0.35, max(cellW * 0.35, baLen - cellW * 0.35));
    qPerp = clamp(qPerp, -halfH * 0.82, halfH * 0.82);

    vec2 qUV = (p1 + dir * qAlong + perpDir * qPerp) / aspScale;
    vec2 spread = vec2(cellW * 0.40 / max(uAspect, 0.5), cellH * 0.40);

    vec3 acc = texture2D(textureSampler, clamp(qUV, 0.002, 0.998)).rgb * 0.32;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread.x, spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread.x, spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread.x, -spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread.x, -spread.y), 0.002, 0.998)).rgb * 0.17;

    float tileLuma = dot(acc, vec3(0.299, 0.587, 0.114));
    float cellNoise = hash12(floor(vec2(along / cellW, perp / cellH)) + vec2(4.3, 11.7));
    vec3 darkBlock = mix(acc * 0.46, vec3(tileLuma * 0.36), 0.62) * (0.82 + 0.32 * cellNoise);
    return mix(baseColor, clamp(darkBlock, 0.0, 1.0), clamp(mask, 0.0, 1.0));
  }

  void main(void) {
    vec3 base = texture2D(textureSampler, vUV).rgb;
    vec3 censored = applyEnemyStyleFaceCensor(vUV, uFaceSeg, uFaceMeta, base);
    gl_FragColor = vec4(censored, 1.0);
  }
`;

interface CameraPresetTarget {
  alpha: number;
  beta: number;
  radius: number;
  targetY: number;
}

// Rigged 2.glb faces +Z (right shoulder +X, left shoulder -X).
// alpha = PI/2 - 0.34 places camera at front (+Z) slightly to viewer's left (+X),
// matching the Bodycam 3/4 portrait look with red rim light on viewer's left.
const INITIAL_PORTRAIT_VIEW: CameraPresetTarget = {
  alpha: Math.PI / 2 - 0.34,
  beta: 1.47,
  radius: 1.28,
  targetY: 1.39,
};

export function createLobbyScene(
  canvas: HTMLCanvasElement,
  initialOptics: OpticsConfig,
  onProgress: (progress: LobbyLoadProgress) => void
): LobbySceneHandle {
  const engine = new Engine(
    canvas,
    true,
    {
      preserveDrawingBuffer: false,
      stencil: true,
      antialias: true,
      powerPreference: 'high-performance',
    },
    true
  );
  engine.setHardwareScalingLevel(
    computeHardwareScalingLevel(initialOptics.resolutionPreset, canvas)
  );

  const scene = new Scene(engine, {
    useGeometryUniqueIdsMap: true,
    useMaterialMeshMap: true,
    useClonedMeshMap: true,
  });
  scene.clearColor = new Color4(0, 0, 0, 1);
  scene.fogMode = Scene.FOGMODE_NONE;
  scene.collisionsEnabled = false;
  scene.physicsEnabled = false;
  scene.skipPointerMovePicking = true;
  scene.constantlyUpdateMeshUnderPointer = false;

  // Minimal studio HDR reflection cube: bright overhead white, crimson +X side bounce, pitch-black void
  const envSize = 8;
  const envFaces = Array.from({ length: 6 }, (_, faceIdx) => {
    const data = new Uint8Array(envSize * envSize * 4);
    for (let y = 0; y < envSize; y++) {
      const v = y / (envSize - 1);
      for (let x = 0; x < envSize; x++) {
        const idx = (y * envSize + x) * 4;
        if (faceIdx === 2) {
          // +Y overhead softbox
          data[idx] = 240;
          data[idx + 1] = 242;
          data[idx + 2] = 246;
        } else if (faceIdx === 3) {
          // -Y pitch dark void below
          data[idx] = 4;
          data[idx + 1] = 4;
          data[idx + 2] = 6;
        } else if (faceIdx === 0) {
          // +X crimson red side bounce (viewer's left)
          const topFade = Math.pow(1 - v, 2.2);
          data[idx] = Math.round(52 + topFade * 95);
          data[idx + 1] = Math.round(8 + topFade * 16);
          data[idx + 2] = Math.round(8 + topFade * 16);
        } else {
          const topFade = Math.pow(1 - v, 2.5);
          data[idx] = Math.round(8 + topFade * 85);
          data[idx + 1] = Math.round(8 + topFade * 88);
          data[idx + 2] = Math.round(10 + topFade * 95);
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
  scene.environmentIntensity = 0.22;

  const baseTarget = new Vector3(0, INITIAL_PORTRAIT_VIEW.targetY, 0);
  const camera = new ArcRotateCamera(
    'lobbyOrbitCamera',
    INITIAL_PORTRAIT_VIEW.alpha,
    INITIAL_PORTRAIT_VIEW.beta,
    INITIAL_PORTRAIT_VIEW.radius,
    baseTarget.clone(),
    scene
  );
  // Strictly locked Bodycam portrait camera (no orbit/pan/zoom)
  camera.fov = 0.62;
  camera.minZ = 0.08;
  camera.maxZ = 45;
  camera.panningSensibility = 0;

  // Studio Black-Void Lighting: Strong white overhead top light + vivid crimson red left-side rim light
  const hemiLight = new HemisphericLight('lobbyHemiFill', new Vector3(0, 1, 0.15), scene);
  hemiLight.diffuse = new Color3(0.42, 0.44, 0.48);
  hemiLight.groundColor = new Color3(0.015, 0.015, 0.02);
  hemiLight.intensity = 0.18;

  const keyLight = new DirectionalLight(
    'lobbyOverheadKeyLight',
    new Vector3(-0.08, -0.95, -0.28).normalize(),
    scene
  );
  keyLight.position = new Vector3(0.25, 4.4, 1.2);
  keyLight.diffuse = new Color3(1.0, 0.99, 0.98);
  keyLight.intensity = 2.4;

  const overheadSpot = new SpotLight(
    'lobbyWhiteOverheadSpot',
    new Vector3(0.04, 3.15, 0.56),
    new Vector3(-0.02, -0.96, -0.26).normalize(),
    Math.PI * 0.44,
    2.0,
    scene
  );
  overheadSpot.diffuse = new Color3(1.0, 1.0, 1.0);
  overheadSpot.intensity = 15.0;

  // Positioned on +X (viewer's left side) grazing right shoulder, collar, arm, and balaclava edge
  const redRimLight = new SpotLight(
    'lobbyRedSideRimLight',
    new Vector3(2.15, 1.48, 0.24),
    new Vector3(-0.96, -0.06, -0.22).normalize(),
    Math.PI * 0.48,
    1.8,
    scene
  );
  redRimLight.diffuse = new Color3(1.0, 0.045, 0.035);
  redRimLight.intensity = 22;

  const fillSpot = new SpotLight(
    'lobbySubtleWeaponFill',
    new Vector3(-1.35, 1.26, 1.95),
    new Vector3(0.52, -0.1, -0.84).normalize(),
    Math.PI * 0.56,
    2.2,
    scene
  );
  fillSpot.diffuse = new Color3(0.86, 0.9, 0.98);
  fillSpot.intensity = 2.8;

  const isMobileDevice = detectTouchDevice();
  const createConfiguredShadowGen = (wantShadows: ShadowQuality): ShadowGenerator | null => {
    if (wantShadows === 'off') return null;
    const mapSize = wantShadows === 'ultra' ? 2048 : wantShadows === 'high' ? 1024 : 512;
    const sg = new ShadowGenerator(mapSize, keyLight);
    sg.usePercentageCloserFiltering = wantShadows !== 'low';
    sg.filteringQuality =
      wantShadows === 'ultra'
        ? ShadowGenerator.QUALITY_HIGH
        : wantShadows === 'high'
          ? ShadowGenerator.QUALITY_MEDIUM
          : ShadowGenerator.QUALITY_LOW;
    sg.bias = 0.0005;
    sg.normalBias = 0.012;
    return sg;
  };

  const initialWantShadows: ShadowQuality =
    initialOptics.graphicsQuality === 'performance' ? 'off' : initialOptics.shadowQuality;
  let shadowGen: ShadowGenerator | null = createConfiguredShadowGen(initialWantShadows);
  keyLight.shadowEnabled = initialWantShadows !== 'off';
  keyLight.shadowMinZ = 0.5;
  keyLight.shadowMaxZ = 14;

  // Operator Rig (1 unit = 1 meter, grounded at y = 0, facing +Z)
  const operatorRig = new TransformNode('lobbyOperatorRig', scene);
  const breathNode = new TransformNode('lobbyOperatorBreath', scene);
  breathNode.parent = operatorRig;

  // Face Mosaic PostProcess matching enemy bodycamShader.ts censor look
  Effect.ShadersStore['lobbyFaceMosaicFragmentShader'] = LOBBY_FACE_MOSAIC_SHADER;
  let faceSegU1 = 0.4;
  let faceSegV1 = 0.82;
  let faceSegU2 = 0.6;
  let faceSegV2 = 0.82;
  let faceHalfH = 0.14;
  let faceActive = 0;
  let faceStrength = 0;

  const targetPostSamples = (q: GraphicsQuality): number => {
    const maxS = Math.max(1, engine.getCaps().maxSamples || 1);
    if (isMobileDevice || q === 'performance' || q === 'low') return 1;
    if (q === 'medium') return Math.min(2, maxS);
    return Math.min(4, maxS);
  };

  const faceMosaicPost = new PostProcess(
    'lobbyFaceMosaic',
    'lobbyFaceMosaic',
    ['uAspect', 'uTexelSize', 'uFaceSeg', 'uFaceMeta'],
    null,
    1.0,
    camera,
    undefined,
    engine,
    false
  );
  faceMosaicPost.samples = targetPostSamples(initialOptics.graphicsQuality);
  faceMosaicPost.onApply = (effect) => {
    const w = Math.max(1, engine.getRenderWidth());
    const h = Math.max(1, engine.getRenderHeight());
    effect.setFloat('uAspect', w / h);
    effect.setFloat2('uTexelSize', 1.0 / w, 1.0 / h);
    effect.setFloat4('uFaceSeg', faceSegU1, faceSegV1, faceSegU2, faceSegV2);
    effect.setFloat4('uFaceMeta', faceHalfH, faceHalfH, faceActive, faceStrength);
  };

  // Holster + Kydex leg straps + nylon rifle sling materials
  const kydexMat = new PBRMaterial('lobbyKydexMat', scene);
  kydexMat.albedoColor = new Color3(0.055, 0.06, 0.07);
  kydexMat.metallic = 0.24;
  kydexMat.roughness = 0.44;
  kydexMat.maxSimultaneousLights = 6;

  const strapMat = new PBRMaterial('lobbyNylonStrapMat', scene);
  strapMat.albedoColor = new Color3(0.055, 0.06, 0.072);
  strapMat.metallic = 0.05;
  strapMat.roughness = 0.86;
  strapMat.maxSimultaneousLights = 6;

  const tacHousingMat = new PBRMaterial('lobbyTacBodyMat', scene);
  tacHousingMat.albedoColor = new Color3(0.08, 0.085, 0.095);
  tacHousingMat.metallic = 0.82;
  tacHousingMat.roughness = 0.32;
  tacHousingMat.maxSimultaneousLights = 6;

  const akSpotLight = new SpotLight(
    'lobbyAkFlashlight',
    Vector3.Zero(),
    new Vector3(0, 0, 1),
    0.58,
    3.5,
    scene
  );
  akSpotLight.diffuse = new Color3(1.0, 0.96, 0.88);
  akSpotLight.intensity = 0;
  akSpotLight.setEnabled(false);

  const akMuzzleFill = new PointLight('lobbyAkBounce', Vector3.Zero(), scene);
  akMuzzleFill.diffuse = new Color3(1.0, 0.94, 0.86);
  akMuzzleFill.range = 4;
  akMuzzleFill.intensity = 0;
  akMuzzleFill.setEnabled(false);

  let disposed = false;
  let loadGeneration = 0;
  let readyFallbackTimer: number | null = null;
  let currentOptics: OpticsConfig = { ...initialOptics };
  let rightPanelFraction = 0.34;
  let soldierContainer: AssetContainer | null = null;
  let akContainer: AssetContainer | null = null;
  let glockContainer: AssetContainer | null = null;
  let sniperContainer: AssetContainer | null = null;
  let shotgunContainer: AssetContainer | null = null;
  let revolverContainer: AssetContainer | null = null;
  let riggedSoldier: LobbyRiggedSoldierHandle | null = null;
  let glockAttachment: NormalizedLobbyWeapon | null = null;
  let sniperAttachment: NormalizedLobbyWeapon | null = null;
  let shotgunAttachment: NormalizedLobbyWeapon | null = null;
  let revolverAttachment: NormalizedLobbyWeapon | null = null;
  let tacMountNode: TransformNode | null = null;
  let extraAccessoryMeshes: Mesh[] = [];

  const clearLoadedOperator = () => {
    glockAttachment?.dispose();
    glockAttachment = null;
    sniperAttachment?.dispose();
    sniperAttachment = null;
    shotgunAttachment?.dispose();
    shotgunAttachment = null;
    revolverAttachment?.dispose();
    revolverAttachment = null;
    tacMountNode?.dispose();
    tacMountNode = null;
    extraAccessoryMeshes.forEach((m) => {
      shadowGen?.removeShadowCaster(m, false);
      m.dispose();
    });
    extraAccessoryMeshes = [];
    riggedSoldier?.dispose();
    riggedSoldier = null;
    soldierContainer?.dispose();
    soldierContainer = null;
    akContainer?.dispose();
    akContainer = null;
    glockContainer?.dispose();
    glockContainer = null;
    sniperContainer?.dispose();
    sniperContainer = null;
    shotgunContainer?.dispose();
    shotgunContainer = null;
    revolverContainer?.dispose();
    revolverContainer = null;
    breathNode.getChildren().forEach((c) => {
      c.dispose();
    });
  };

  const applyTacticalDeviceState = (device: TacticalDeviceMode) => {
    const isLaser = device === 'laser';
    akSpotLight.setEnabled(!isLaser);
    akMuzzleFill.setEnabled(!isLaser && !isMobileDevice);
    akSpotLight.intensity = isLaser ? 0 : 7.5;
    akMuzzleFill.intensity = isLaser ? 0 : 0.4;
  };

  const applyLightingAndGraphics = (opts: OpticsConfig) => {
    const preset: LightingPreset = opts.lightingPreset;
    const isIr = opts.irNightMode;

    if (isIr) {
      scene.clearColor = new Color4(0.005, 0.014, 0.008, 1);
      hemiLight.diffuse = new Color3(0.28, 0.62, 0.36);
      hemiLight.groundColor = new Color3(0.01, 0.03, 0.015);
      hemiLight.intensity = 0.24;
      keyLight.diffuse = new Color3(0.58, 0.98, 0.68);
      keyLight.intensity = 2.0;
      overheadSpot.diffuse = new Color3(0.68, 1.0, 0.76);
      overheadSpot.intensity = 12.5;
      redRimLight.diffuse = new Color3(0.32, 0.95, 0.52);
      redRimLight.intensity = 14;
      fillSpot.diffuse = new Color3(0.28, 0.65, 0.42);
      fillSpot.intensity = 3.0;
      scene.environmentIntensity = 0.22;
    } else if (preset === 'night') {
      scene.clearColor = new Color4(0, 0, 0, 1);
      hemiLight.diffuse = new Color3(0.32, 0.36, 0.45);
      hemiLight.groundColor = new Color3(0.01, 0.01, 0.015);
      hemiLight.intensity = 0.14;
      keyLight.diffuse = new Color3(0.92, 0.96, 1.0);
      keyLight.intensity = 2.2;
      overheadSpot.diffuse = new Color3(0.94, 0.97, 1.0);
      overheadSpot.intensity = 14;
      redRimLight.diffuse = new Color3(1.0, 0.04, 0.035);
      redRimLight.intensity = 22;
      fillSpot.diffuse = new Color3(0.75, 0.82, 0.95);
      fillSpot.intensity = 2.2;
      scene.environmentIntensity = 0.18;
    } else if (preset === 'dusk') {
      scene.clearColor = new Color4(0, 0, 0, 1);
      hemiLight.diffuse = new Color3(0.45, 0.42, 0.46);
      hemiLight.groundColor = new Color3(0.015, 0.012, 0.015);
      hemiLight.intensity = 0.18;
      keyLight.diffuse = new Color3(1.0, 0.96, 0.92);
      keyLight.intensity = 2.4;
      overheadSpot.diffuse = new Color3(1.0, 0.98, 0.95);
      overheadSpot.intensity = 15;
      redRimLight.diffuse = new Color3(1.0, 0.045, 0.03);
      redRimLight.intensity = 22;
      fillSpot.diffuse = new Color3(0.86, 0.88, 0.94);
      fillSpot.intensity = 2.6;
      scene.environmentIntensity = 0.22;
    } else {
      scene.clearColor = new Color4(0, 0, 0, 1);
      hemiLight.diffuse = new Color3(0.42, 0.44, 0.48);
      hemiLight.groundColor = new Color3(0.015, 0.015, 0.02);
      hemiLight.intensity = 0.18;
      keyLight.diffuse = new Color3(1.0, 0.99, 0.98);
      keyLight.intensity = 2.4;
      overheadSpot.diffuse = new Color3(1.0, 1.0, 1.0);
      overheadSpot.intensity = 15.0;
      redRimLight.diffuse = new Color3(1.0, 0.045, 0.035);
      redRimLight.intensity = 22;
      fillSpot.diffuse = new Color3(0.86, 0.9, 0.98);
      fillSpot.intensity = 2.8;
      scene.environmentIntensity = 0.22;
    }

    const wantShadows: ShadowQuality =
      opts.graphicsQuality === 'performance' ? 'off' : opts.shadowQuality;
    const enableShadows = wantShadows !== 'off';
    keyLight.shadowEnabled = enableShadows;
    if (!enableShadows) {
      if (shadowGen) {
        riggedSoldier?.setShadowGenerator(null);
        shadowGen.dispose();
        shadowGen = null;
      }
    } else {
      const mapSize = wantShadows === 'ultra' ? 2048 : wantShadows === 'high' ? 1024 : 512;
      const currentSize = shadowGen?.getShadowMap()?.getSize().width ?? 0;
      if (!shadowGen || currentSize !== mapSize) {
        if (shadowGen) {
          riggedSoldier?.setShadowGenerator(null);
          shadowGen.dispose();
        }
        shadowGen = createConfiguredShadowGen(wantShadows);
        riggedSoldier?.setShadowGenerator(shadowGen);
        glockAttachment?.meshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        sniperAttachment?.meshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        shotgunAttachment?.meshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        extraAccessoryMeshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
      }
    }

    const desiredSamples = targetPostSamples(opts.graphicsQuality);
    if (faceMosaicPost.samples !== desiredSamples) {
      faceMosaicPost.samples = desiredSamples;
    }

    const resChanged = engine.getHardwareScalingLevel();
    const targetScale = computeHardwareScalingLevel(opts.resolutionPreset, canvas);
    if (Math.abs(resChanged - targetScale) > 0.01) {
      engine.setHardwareScalingLevel(targetScale);
      engine.resize();
    }

    const gq: GraphicsQuality = opts.graphicsQuality;
    scene.imageProcessingConfiguration.toneMappingEnabled = true;
    scene.imageProcessingConfiguration.toneMappingType = 1; // ACES
    scene.imageProcessingConfiguration.contrast =
      gq === 'performance' || gq === 'low' ? 1.1 : 1.18;
    scene.imageProcessingConfiguration.exposure = isIr ? 1.15 : 1.06;
  };

  const attachBackAndThighGear = () => {
    if (!riggedSoldier || !glockContainer || !sniperContainer) return;

    // 1. Tactical Flashlight/Laser Pod mounted cleanly on the held AK-74 rail
    if (riggedSoldier.heldWeapon) {
      const tacNode = new TransformNode('lobbyAkTacPod', scene);
      tacNode.parent = riggedSoldier.heldWeapon.root;
      tacNode.position.set(0.022, 0.014, 0.28);
      tacMountNode = tacNode;

      const tacBody = MeshBuilder.CreateCylinder(
        'lobbyTacBody',
        { height: 0.082, diameter: 0.021, tessellation: 12 },
        scene
      );
      tacBody.rotation.x = Math.PI / 2;
      tacBody.material = tacHousingMat;
      tacBody.isPickable = false;
      tacBody.parent = tacNode;
      extraAccessoryMeshes.push(tacBody);

      akSpotLight.parent = tacNode;
      akSpotLight.position.set(0, 0, 0.048);
      akSpotLight.direction.set(0, 0, 1);
      akMuzzleFill.parent = tacNode;
      akMuzzleFill.position.set(0, 0, 0.14);
    }

    // 2. M24 SNIPER SLUNG FLUSH AGAINST THE BACK (-Z surface at ~-0.155m)
    sniperAttachment = buildNormalizedLobbyWeapon(
      'sniper',
      sniperContainer,
      'sniper_back',
      scene,
      shadowGen
    );
    sniperAttachment.root.parent = breathNode;
    sniperAttachment.root.position.set(-0.01, 1.24, -0.172);
    const sniperForward = new Vector3(0.64, 0.76, 0.03).normalize();
    const sniperScopeOut = new Vector3(-0.76, 0.63, -0.14).normalize();
    sniperAttachment.root.rotationQuaternion = buildOrientationQuaternion(
      sniperForward,
      sniperScopeOut
    );

    const slingUpper = MeshBuilder.CreateBox(
      'lobbySniperSlingStrap',
      { width: 0.036, height: 0.56, depth: 0.012 },
      scene
    );
    slingUpper.position.set(0.0, 1.29, -0.16);
    slingUpper.rotation.z = -0.58;
    slingUpper.rotation.x = -0.04;
    slingUpper.material = strapMat;
    slingUpper.isPickable = false;
    slingUpper.parent = breathNode;
    shadowGen?.addShadowCaster(slingUpper, false);
    extraAccessoryMeshes.push(slingUpper);

    // 2B. REMINGTON 870 12GA SLUNG VERTICALLY ON THE LEFT BACK PACK SIDE
    if (shotgunContainer) {
      shotgunAttachment = buildNormalizedLobbyWeapon(
        'shotgun',
        shotgunContainer,
        'shotgun_pack',
        scene,
        shadowGen
      );
      shotgunAttachment.root.parent = breathNode;
      shotgunAttachment.root.position.set(-0.188, 1.14, -0.145);
      const sgForward = new Vector3(-0.16, -0.97, -0.18).normalize();
      const sgTopOut = new Vector3(-0.92, 0.20, -0.34).normalize();
      shotgunAttachment.root.rotationQuaternion = buildOrientationQuaternion(
        sgForward,
        sgTopOut
      );

      const sgTacPod = MeshBuilder.CreateCylinder(
        'lobbyShotgunTacPod',
        { height: 0.084, diameter: 0.022, tessellation: 12 },
        scene
      );
      sgTacPod.rotation.x = Math.PI / 2;
      sgTacPod.position.set(-0.024, 0.012, 0.42);
      sgTacPod.material = tacHousingMat;
      sgTacPod.isPickable = false;
      sgTacPod.parent = shotgunAttachment.root;
      shadowGen?.addShadowCaster(sgTacPod, false);
      extraAccessoryMeshes.push(sgTacPod);
    }

    // 3. GLOCK 19 HOLSTERED ON THE OUTER RIGHT THIGH (+X = +0.212m)
    const legHolsterGroup = new TransformNode('lobbyThighHolsterGroup', scene);
    legHolsterGroup.parent = breathNode;
    legHolsterGroup.position.set(0.116, 0.72, 0.004);

    [-0.042, 0.042].forEach((dy, idx) => {
      const strap = MeshBuilder.CreateTorus(
        `lobbyThighStrap_${idx}`,
        { diameter: 0.2, thickness: 0.016, tessellation: 28 },
        scene
      );
      strap.scaling.set(0.96, 0.72, 1.06);
      strap.position.y = dy;
      strap.material = strapMat;
      strap.isPickable = false;
      strap.parent = legHolsterGroup;
      shadowGen?.addShadowCaster(strap, false);
      extraAccessoryMeshes.push(strap);
    });

    const holsterShell = MeshBuilder.CreateBox(
      'lobbyHolsterShell',
      { width: 0.036, height: 0.145, depth: 0.076 },
      scene
    );
    holsterShell.position.set(0.096, 0.0, 0.0);
    holsterShell.rotation.x = -0.08;
    holsterShell.rotation.z = -0.05;
    holsterShell.material = kydexMat;
    holsterShell.isPickable = false;
    holsterShell.parent = legHolsterGroup;
    shadowGen?.addShadowCaster(holsterShell, false);
    extraAccessoryMeshes.push(holsterShell);

    glockAttachment = buildNormalizedLobbyWeapon(
      'glock',
      glockContainer,
      'glock_thigh',
      scene,
      shadowGen
    );
    glockAttachment.root.parent = legHolsterGroup;
    glockAttachment.root.position.set(0.104, 0.036, 0.004);
    const glockBarrelDown = new Vector3(-0.04, -0.98, 0.18).normalize();
    const glockSlideOut = new Vector3(0.22, -0.18, -0.95).normalize();
    glockAttachment.root.rotationQuaternion = buildOrientationQuaternion(
      glockBarrelDown,
      glockSlideOut
    );

    // 4. .38 SPECIAL REVOLVER IN LEFT CHEST/BELT CROSS-DRAW HOLSTER
    if (revolverContainer) {
      const revHolsterShell = MeshBuilder.CreateBox(
        'lobbyRevolverHolsterShell',
        { width: 0.044, height: 0.135, depth: 0.088 },
        scene
      );
      revHolsterShell.position.set(-0.145, 1.01, 0.148);
      revHolsterShell.rotation.set(0.18, 0.24, -0.42);
      revHolsterShell.material = kydexMat;
      revHolsterShell.isPickable = false;
      revHolsterShell.parent = breathNode;
      shadowGen?.addShadowCaster(revHolsterShell, false);
      extraAccessoryMeshes.push(revHolsterShell);

      revolverAttachment = buildNormalizedLobbyWeapon(
        'revolver',
        revolverContainer,
        'revolver_chest',
        scene,
        shadowGen
      );
      revolverAttachment.root.parent = breathNode;
      revolverAttachment.root.position.set(-0.142, 1.035, 0.156);
      const revBarrelDown = new Vector3(0.38, -0.90, 0.22).normalize();
      const revTopOut = new Vector3(-0.34, 0.10, 0.93).normalize();
      revolverAttachment.root.rotationQuaternion = buildOrientationQuaternion(
        revBarrelDown,
        revTopOut
      );
    }

    applyTacticalDeviceState(currentOptics.tacticalDevice);
  };

  const loadAllAssets = async () => {
    configureMeshoptDecoder();
    const gen = ++loadGeneration;
    if (readyFallbackTimer !== null) {
      window.clearTimeout(readyFallbackTimer);
      readyFallbackTimer = null;
    }
    clearLoadedOperator();

    const weights = { soldier: 0.40, ak: 0.14, glock: 0.11, sniper: 0.12, shotgun: 0.11, revolver: 0.12 };
    const prog = { soldier: 0, ak: 0, glock: 0, sniper: 0, shotgun: 0, revolver: 0 };
    const isAborted = () => disposed || gen !== loadGeneration;

    const emit = (label: string, ready = false, hasError = false) => {
      if (isAborted()) return;
      const raw =
        prog.soldier * weights.soldier +
        prog.ak * weights.ak +
        prog.glock * weights.glock +
        prog.sniper * weights.sniper +
        prog.shotgun * weights.shotgun +
        prog.revolver * weights.revolver;
      onProgress({
        ready,
        hasError,
        percent: ready ? 100 : Math.min(97, Math.max(4, Math.round(raw * 100))),
        stageLabel: label,
      });
    };

    emit('Carregando operador tático 3D...');

    try {
      const [solC, akC, glockC, sniperC, shotgunC, revolverC] = await Promise.all([
        loadAssetWithCandidates(ENEMY_MODEL_URL, scene, isAborted, (r) => {
          prog.soldier = r;
          emit('Carregando operador tático 3D...');
        }),
        loadAssetWithCandidates('/soldado/ak.glb', scene, isAborted, (r) => {
          prog.ak = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24, Remington 870 e .38 Special)...');
        }),
        loadAssetWithCandidates('/soldado/glock.glb', scene, isAborted, (r) => {
          prog.glock = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24, Remington 870 e .38 Special)...');
        }),
        loadAssetWithCandidates('/soldado/sniper.glb', scene, isAborted, (r) => {
          prog.sniper = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24, Remington 870 e .38 Special)...');
        }),
        loadAssetWithCandidates('/soldado/shotgun.glb', scene, isAborted, (r) => {
          prog.shotgun = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24, Remington 870 e .38 Special)...');
        }),
        loadAssetWithCandidates('/soldado/revolve_38_special.glb', scene, isAborted, (r) => {
          prog.revolver = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24, Remington 870 e .38 Special)...');
        }),
      ]);

      if (isAborted()) {
        solC.dispose();
        akC.dispose();
        glockC.dispose();
        sniperC.dispose();
        shotgunC.dispose();
        revolverC.dispose();
        return;
      }

      tunePbrMaterials(glockC, scene);
      tunePbrMaterials(sniperC, scene);
      tunePbrMaterials(shotgunC, scene);
      tunePbrMaterials(revolverC, scene);

      soldierContainer = solC;
      akContainer = akC;
      glockContainer = glockC;
      sniperContainer = sniperC;
      shotgunContainer = shotgunC;
      revolverContainer = revolverC;

      riggedSoldier = createLobbyRiggedSoldier(solC, akC, scene, shadowGen);
      await riggedSoldier.prepareSwatAppearance();
      if (isAborted()) return;
      riggedSoldier.root.parent = breathNode;
      riggedSoldier.updatePose(0);

      attachBackAndThighGear();
      applyLightingAndGraphics(currentOptics);

      emit('Compilando cena do lobby...', false);
      let completed = false;
      const finishLobby = () => {
        if (completed || isAborted()) return;
        completed = true;
        if (readyFallbackTimer !== null) {
          window.clearTimeout(readyFallbackTimer);
          readyFallbackTimer = null;
        }
        emit('Operador pronto no lobby', true);
      };

      readyFallbackTimer = window.setTimeout(finishLobby, 2500);
      scene.executeWhenReady(() => {
        if (isAborted()) return;
        let frames = 0;
        const obs = scene.onAfterRenderObservable.add(() => {
          frames++;
          if (frames >= 2 || isAborted()) {
            scene.onAfterRenderObservable.remove(obs);
            finishLobby();
          }
        });
      });
    } catch (err) {
      if (isAborted()) return;
      console.error('Erro ao carregar lobby 3D:', err);
      emit('Falha ao carregar modelo 3D do operador', false, true);
    }
  };

  void loadAllAssets();

  const onResize = () => {
    engine.setHardwareScalingLevel(
      computeHardwareScalingLevel(currentOptics.resolutionPreset, canvas)
    );
    engine.resize();
  };
  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
  resizeObserver?.observe(canvas);
  window.addEventListener('resize', onResize);

  const onContextLost = (e: Event) => {
    e.preventDefault();
  };
  const onContextRestored = () => {
    engine.resize();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  let lastMs = performance.now();
  let elapsed = 0;
  const worldUp = Vector3.Up();
  const projLeftNdc = new Vector3();
  const projRightNdc = new Vector3();
  const faceCenterWorld = new Vector3();
  const fallbackHeadCenter = new Vector3(0, 1.62, 0.035);
  const lobbyViewDir = new Vector3();
  const lobbyScreenRight = new Vector3();
  const lobbyTargetVec = new Vector3();
  const lobbyViewProj = new Matrix();
  const lobbyCamRight = new Vector3();
  const lobbyCamFwd = new Vector3();
  const lobbyToCenter = new Vector3();
  const lobbyLeftWorld = new Vector3();
  const lobbyRightWorld = new Vector3();
  const lobbyTmpScaled = new Vector3();

  engine.runRenderLoop(() => {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
    lastMs = now;
    elapsed += dt;

    riggedSoldier?.updatePose(elapsed);
    operatorRig.rotation.y = Math.sin(elapsed * 0.42) * 0.015;

    // Keep camera strictly locked to the Bodycam portrait angle
    camera.alpha = INITIAL_PORTRAIT_VIEW.alpha;
    camera.beta = INITIAL_PORTRAIT_VIEW.beta;
    camera.radius = INITIAL_PORTRAIT_VIEW.radius;

    baseTarget.subtractToRef(camera.position, lobbyViewDir);
    lobbyViewDir.y = 0;
    if (lobbyViewDir.lengthSquared() < 1e-4) lobbyViewDir.set(0, 0, 1);
    lobbyViewDir.normalize();
    Vector3.CrossToRef(worldUp, lobbyViewDir, lobbyScreenRight).normalize();
    const shiftMeters = rightPanelFraction * camera.radius * 0.3;
    lobbyTargetVec.set(
      lobbyScreenRight.x * shiftMeters,
      INITIAL_PORTRAIT_VIEW.targetY,
      lobbyScreenRight.z * shiftMeters
    );
    camera.setTarget(lobbyTargetVec);
    camera.computeWorldMatrix();

    // Project full-face box from calibrated headAttach coordinates using fresh viewProj
    breathNode.computeWorldMatrix(true);
    camera.getViewMatrix(true).multiplyToRef(camera.getProjectionMatrix(), lobbyViewProj);
    camera.getDirectionToRef(Vector3.Right(), lobbyCamRight);
    camera.getDirectionToRef(Vector3.Forward(), lobbyCamFwd);

    if (riggedSoldier?.headAttach) {
      riggedSoldier.headAttach.computeWorldMatrix(true);
      Vector3.TransformCoordinatesFromFloatsToRef(
        0,
        0.088,
        0.042,
        riggedSoldier.headAttach.getWorldMatrix(),
        faceCenterWorld
      );
    } else {
      faceCenterWorld.copyFrom(fallbackHeadCenter);
    }

    faceCenterWorld.subtractToRef(camera.position, lobbyToCenter);
    const dCenter = Vector3.Dot(lobbyToCenter, lobbyCamFwd);

    if (dCenter > 0.2) {
      const halfWidthM = 0.122;
      const halfHeightM = 0.106;
      lobbyCamRight.scaleToRef(halfWidthM, lobbyTmpScaled);
      faceCenterWorld.subtractToRef(lobbyTmpScaled, lobbyLeftWorld);
      faceCenterWorld.addToRef(lobbyTmpScaled, lobbyRightWorld);

      Vector3.TransformCoordinatesToRef(lobbyLeftWorld, lobbyViewProj, projLeftNdc);
      Vector3.TransformCoordinatesToRef(lobbyRightWorld, lobbyViewProj, projRightNdc);

      faceSegU1 = projLeftNdc.x * 0.5 + 0.5;
      faceSegV1 = projLeftNdc.y * 0.5 + 0.5;
      faceSegU2 = projRightNdc.x * 0.5 + 0.5;
      faceSegV2 = projRightNdc.y * 0.5 + 0.5;
      faceHalfH = Math.min(0.32, halfHeightM / (2 * Math.max(0.25, dCenter) * Math.tan(camera.fov * 0.5)));
      faceActive = 1;
      faceStrength = 1;
    } else {
      faceActive = 0;
      faceStrength = 0;
    }

    scene.render();
  });

  return {
    setFocusPreset(_focus: LobbyCameraFocus) {
      // Camera intentionally locked so imperfections outside portrait framing stay hidden
    },
    applyOptics(next: OpticsConfig) {
      currentOptics = { ...next };
      applyTacticalDeviceState(next.tacticalDevice);
      applyLightingAndGraphics(next);
    },
    setRightPanelFraction(fraction: number) {
      rightPanelFraction = Math.max(0, Math.min(0.6, fraction));
    },
    retryLoad() {
      void loadAllAssets();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (readyFallbackTimer !== null) {
        window.clearTimeout(readyFallbackTimer);
        readyFallbackTimer = null;
      }
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      engine.stopRenderLoop();
      clearLoadedOperator();
      faceMosaicPost.dispose(camera);
      akSpotLight.dispose();
      akMuzzleFill.dispose();
      kydexMat.dispose();
      strapMat.dispose();
      tacHousingMat.dispose();
      shadowGen?.dispose();
      envCubeTex.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
