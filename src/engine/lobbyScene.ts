import {
  AbstractMesh,
  ArcRotateCamera,
  AssetContainer,
  Color3,
  Color4,
  Constants,
  DirectionalLight,
  Engine,
  HemisphericLight,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointLight,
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
import {
  getPublicAssetCandidates,
  type GraphicsQuality,
  type LightingPreset,
  type OpticsConfig,
  type ResolutionPreset,
  type ShadowQuality,
  type TacticalDeviceMode,
  type WeaponId,
} from '../types/bodycam';

export type LobbyCameraFocus = 'full' | 'ak' | 'glock' | 'sniper';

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

const OPERATOR_MODEL_URL = '/soldado/soldado.glb';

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

function tunePbrMaterials(container: AssetContainer, scene: Scene, isWeapon: boolean): void {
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
    if (isWeapon) {
      mat.environmentIntensity = 1.05;
      mat.directIntensity = 1.25;
    } else {
      if (typeof mat.roughness === 'number') {
        mat.roughness = Math.max(0.32, mat.roughness);
      }
      mat.environmentIntensity = 0.92;
      mat.directIntensity = 1.2;
    }
    mat.maxSimultaneousLights = 8;
  });
}

async function loadAssetWithCandidates(
  assetPath: string,
  scene: Scene,
  onProgress?: (ratio: number) => void
): Promise<AssetContainer> {
  const candidates = getPublicAssetCandidates(assetPath);
  let lastError: unknown;
  for (const url of candidates) {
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

  inst.rootNodes.forEach((rn) => {
    rn.parent = alignNode;
  });

  const visibleMeshes: AbstractMesh[] = [];
  const collect = (node: TransformNode | AbstractMesh) => {
    if (node instanceof AbstractMesh) {
      if (node.name !== '__root__' && !node.name.endsWith('__root__')) {
        node.isPickable = false;
        if (isArmOverlayMesh(node)) {
          node.isVisible = false;
        } else {
          node.isVisible = true;
          node.receiveShadows = true;
          shadowGen?.addShadowCaster(node, false);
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
  const targetLength = weaponId === 'sniper' ? 1.04 : weaponId === 'ak' ? 0.84 : 0.215;
  const s = targetLength / rawLength;
  alignNode.scaling.setAll(s);

  const cx = (minV.x + maxV.x) * 0.5 * s;
  const cy = (minV.y + maxV.y) * 0.5 * s;
  const minZScaled = minV.z * s;
  const minYScaled = minV.y * s;
  const maxYScaled = maxV.y * s;

  // Center pivot around receiver/grip so world placement is predictable
  const pivotZ =
    weaponId === 'sniper'
      ? minZScaled + targetLength * 0.44
      : weaponId === 'ak'
        ? minZScaled + targetLength * 0.34
        : minZScaled + targetLength * 0.32;
  const pivotY =
    weaponId === 'glock' ? minYScaled + (maxYScaled - minYScaled) * 0.42 : cy;

  alignNode.position.set(-cx, -pivotY, -pivotZ);
  root.computeWorldMatrix(true);

  return {
    root,
    alignNode,
    meshes: visibleMeshes,
    localLength: targetLength,
    dispose() {
      visibleMeshes.forEach((m) => shadowGen?.removeShadowCaster(m, false));
      inst.dispose();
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

interface CameraPresetTarget {
  alpha: number;
  beta: number;
  radius: number;
  targetY: number;
}

const CAMERA_PRESETS: Record<LobbyCameraFocus, CameraPresetTarget> = {
  full: {
    alpha: -Math.PI / 2 + 0.44,
    beta: 1.43,
    radius: 2.68,
    targetY: 0.93,
  },
  ak: {
    alpha: -Math.PI / 2 - 0.16,
    beta: 1.38,
    radius: 1.38,
    targetY: 1.03,
  },
  sniper: {
    alpha: Math.PI / 2 + 0.28,
    beta: 1.36,
    radius: 1.56,
    targetY: 1.18,
  },
  glock: {
    alpha: -0.18,
    beta: 1.48,
    radius: 1.24,
    targetY: 0.66,
  },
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

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.032, 0.04, 0.052, 1);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = new Color3(0.035, 0.044, 0.058);
  scene.fogDensity = 0.045;
  scene.skipPointerMovePicking = true;
  scene.constantlyUpdateMeshUnderPointer = false;

  // Offline procedural HDR-style studio reflection cube for PBR steel, visor, and gear
  const envSize = 8;
  const envFaces = Array.from({ length: 6 }, (_, faceIdx) => {
    const data = new Uint8Array(envSize * envSize * 4);
    for (let y = 0; y < envSize; y++) {
      const v = y / (envSize - 1);
      for (let x = 0; x < envSize; x++) {
        const idx = (y * envSize + x) * 4;
        if (faceIdx === 2) {
          data[idx] = 212;
          data[idx + 1] = 220;
          data[idx + 2] = 232;
        } else if (faceIdx === 3) {
          data[idx] = 36;
          data[idx + 1] = 40;
          data[idx + 2] = 48;
        } else {
          const sky = 1 - v;
          data[idx] = Math.round(40 + sky * 135);
          data[idx + 1] = Math.round(45 + sky * 145);
          data[idx + 2] = Math.round(54 + sky * 160);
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
  scene.environmentIntensity = 0.56;

  // Camera
  const initialFocus = CAMERA_PRESETS.full;
  const baseTarget = new Vector3(0, initialFocus.targetY, 0);
  const camera = new ArcRotateCamera(
    'lobbyOrbitCamera',
    initialFocus.alpha,
    initialFocus.beta,
    initialFocus.radius,
    baseTarget.clone(),
    scene
  );
  camera.fov = 0.72;
  camera.minZ = 0.08;
  camera.maxZ = 45;
  camera.lowerBetaLimit = 0.42;
  camera.upperBetaLimit = Math.PI / 2 - 0.04;
  camera.lowerRadiusLimit = 1.05;
  camera.upperRadiusLimit = 3.85;
  camera.inertia = 0.86;
  camera.angularSensibilityX = 820;
  camera.angularSensibilityY = 820;
  camera.wheelPrecision = 48;
  camera.pinchPrecision = 80;
  camera.panningSensibility = 0;
  camera.attachControl(canvas, true);

  // Three-Point Studio + Tactical Overhead Bay Lighting
  const hemiLight = new HemisphericLight('lobbyHemiFill', new Vector3(0.1, 1, -0.2), scene);
  hemiLight.diffuse = new Color3(0.72, 0.8, 0.92);
  hemiLight.groundColor = new Color3(0.16, 0.17, 0.2);
  hemiLight.intensity = 0.82;

  const keyLight = new DirectionalLight(
    'lobbyKeyLight',
    new Vector3(-0.46, -0.78, 0.42).normalize(),
    scene
  );
  keyLight.position = new Vector3(2.8, 4.6, -2.6);
  keyLight.diffuse = new Color3(1.0, 0.96, 0.9);
  keyLight.intensity = 2.15;

  const rimLight = new SpotLight(
    'lobbyRimLight',
    new Vector3(-1.5, 2.55, 2.15),
    new Vector3(0.55, -0.58, -0.78).normalize(),
    Math.PI * 0.44,
    2.4,
    scene
  );
  rimLight.diffuse = new Color3(0.95, 0.72, 0.42);
  rimLight.intensity = 16;

  const fillSpot = new SpotLight(
    'lobbyCoolFill',
    new Vector3(2.1, 2.1, -1.6),
    new Vector3(-0.62, -0.45, 0.56).normalize(),
    Math.PI * 0.52,
    2.2,
    scene
  );
  fillSpot.diffuse = new Color3(0.55, 0.74, 0.98);
  fillSpot.intensity = 8.5;

  // Shadow generator
  let shadowGen: ShadowGenerator | null = new ShadowGenerator(1024, keyLight);
  shadowGen.usePercentageCloserFiltering = true;
  shadowGen.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
  shadowGen.bias = 0.0005;
  shadowGen.normalBias = 0.012;
  keyLight.shadowMinZ = 0.5;
  keyLight.shadowMaxZ = 14;

  // Safe Staging Room Architecture (Floor, Tactical Plinth, Steel Pillars, Armory Crates)
  const roomRoot = new TransformNode('lobbyRoomRoot', scene);
  const roomMaterials: PBRMaterial[] = [];

  const floorMat = new PBRMaterial('lobbyFloorMat', scene);
  floorMat.albedoColor = new Color3(0.065, 0.072, 0.085);
  floorMat.metallic = 0.18;
  floorMat.roughness = 0.74;
  floorMat.maxSimultaneousLights = 8;
  roomMaterials.push(floorMat);

  const plinthMat = new PBRMaterial('lobbyPlinthMat', scene);
  plinthMat.albedoColor = new Color3(0.095, 0.105, 0.12);
  plinthMat.metallic = 0.34;
  plinthMat.roughness = 0.58;
  plinthMat.maxSimultaneousLights = 8;
  roomMaterials.push(plinthMat);

  const steelTrimMat = new PBRMaterial('lobbyTrimMat', scene);
  steelTrimMat.albedoColor = new Color3(0.18, 0.2, 0.23);
  steelTrimMat.metallic = 0.78;
  steelTrimMat.roughness = 0.36;
  steelTrimMat.maxSimultaneousLights = 8;
  roomMaterials.push(steelTrimMat);

  const amberGlowMat = new PBRMaterial('lobbyAmberGlowMat', scene);
  amberGlowMat.albedoColor = new Color3(0.95, 0.62, 0.12);
  amberGlowMat.emissiveColor = new Color3(0.85, 0.5, 0.08);
  amberGlowMat.metallic = 0.1;
  amberGlowMat.roughness = 0.25;
  roomMaterials.push(amberGlowMat);

  const wallMat = new PBRMaterial('lobbyWallMat', scene);
  wallMat.albedoColor = new Color3(0.07, 0.08, 0.096);
  wallMat.metallic = 0.22;
  wallMat.roughness = 0.82;
  wallMat.maxSimultaneousLights = 8;
  roomMaterials.push(wallMat);

  const crateMat = new PBRMaterial('lobbyCrateMat', scene);
  crateMat.albedoColor = new Color3(0.14, 0.16, 0.13);
  crateMat.metallic = 0.16;
  crateMat.roughness = 0.72;
  crateMat.maxSimultaneousLights = 8;
  roomMaterials.push(crateMat);

  const floor = MeshBuilder.CreateDisc('lobbyFloor', { radius: 14, tessellation: 48 }, scene);
  floor.rotation.x = Math.PI / 2;
  floor.position.y = -0.04;
  floor.material = floorMat;
  floor.receiveShadows = true;
  floor.isPickable = false;
  floor.parent = roomRoot;

  const plinth = MeshBuilder.CreateCylinder(
    'lobbyPlinth',
    { height: 0.04, diameterTop: 1.56, diameterBottom: 1.72, tessellation: 48 },
    scene
  );
  plinth.position.y = -0.02;
  plinth.material = plinthMat;
  plinth.receiveShadows = true;
  plinth.isPickable = false;
  plinth.parent = roomRoot;

  const trimRing = MeshBuilder.CreateTorus(
    'lobbyTrimRing',
    { diameter: 1.62, thickness: 0.028, tessellation: 48 },
    scene
  );
  trimRing.position.y = -0.015;
  trimRing.material = steelTrimMat;
  trimRing.receiveShadows = true;
  trimRing.isPickable = false;
  trimRing.parent = roomRoot;

  const accentArc = MeshBuilder.CreateTorus(
    'lobbyAccentRing',
    { diameter: 1.54, thickness: 0.008, tessellation: 48 },
    scene
  );
  accentArc.position.y = 0.001;
  accentArc.material = amberGlowMat;
  accentArc.isPickable = false;
  accentArc.parent = roomRoot;

  // Perimeter safe-house pillars & tactical crates (background framing)
  const pillarCount = 8;
  for (let i = 0; i < pillarCount; i++) {
    const ang = (i / pillarCount) * Math.PI * 2 + Math.PI / 8;
    const rad = 5.4;
    const pillar = MeshBuilder.CreateBox(
      `lobbyPillar_${i}`,
      { width: 0.42, height: 4.8, depth: 0.42 },
      scene
    );
    pillar.position.set(Math.cos(ang) * rad, 2.36, Math.sin(ang) * rad);
    pillar.rotation.y = -ang;
    pillar.material = wallMat;
    pillar.receiveShadows = true;
    pillar.isPickable = false;
    pillar.parent = roomRoot;

    const strip = MeshBuilder.CreateBox(
      `lobbyPillarStrip_${i}`,
      { width: 0.03, height: 1.1, depth: 0.04 },
      scene
    );
    strip.position.set(Math.cos(ang) * (rad - 0.22), 1.45, Math.sin(ang) * (rad - 0.22));
    strip.rotation.y = -ang;
    strip.material = amberGlowMat;
    strip.isPickable = false;
    strip.parent = roomRoot;
  }

  const crateSpecs: Array<{ pos: [number, number, number]; size: [number, number, number]; ry: number }> = [
    { pos: [-2.6, 0.24, 2.8], size: [0.95, 0.56, 0.54], ry: 0.34 },
    { pos: [-2.85, 0.68, 2.75], size: [0.64, 0.34, 0.42], ry: 0.22 },
    { pos: [2.75, 0.2, 2.95], size: [0.85, 0.48, 0.48], ry: -0.45 },
    { pos: [-3.1, 0.22, -2.5], size: [0.82, 0.52, 0.48], ry: 0.8 },
  ];
  crateSpecs.forEach((spec, idx) => {
    const box = MeshBuilder.CreateBox(
      `lobbyCrate_${idx}`,
      { width: spec.size[0], height: spec.size[1], depth: spec.size[2] },
      scene
    );
    box.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
    box.rotation.y = spec.ry;
    box.material = crateMat;
    box.receiveShadows = true;
    box.isPickable = false;
    box.parent = roomRoot;
  });

  // Operator Rig (1 unit = 1 meter, grounded at y = 0, facing -Z)
  const operatorRig = new TransformNode('lobbyOperatorRig', scene);
  const breathNode = new TransformNode('lobbyOperatorBreath', scene);
  breathNode.parent = operatorRig;

  // Holster + Kydex leg straps + nylon rifle sling materials
  const kydexMat = new PBRMaterial('lobbyKydexMat', scene);
  kydexMat.albedoColor = new Color3(0.06, 0.065, 0.075);
  kydexMat.metallic = 0.24;
  kydexMat.roughness = 0.46;
  kydexMat.maxSimultaneousLights = 8;

  const strapMat = new PBRMaterial('lobbyNylonStrapMat', scene);
  strapMat.albedoColor = new Color3(0.11, 0.12, 0.1);
  strapMat.metallic = 0.05;
  strapMat.roughness = 0.85;
  strapMat.maxSimultaneousLights = 8;

  // Tactical weapon light & red laser emitter attached to AK-74 rail
  const tacHousingMat = new PBRMaterial('lobbyTacBodyMat', scene);
  tacHousingMat.albedoColor = new Color3(0.08, 0.085, 0.095);
  tacHousingMat.metallic = 0.82;
  tacHousingMat.roughness = 0.32;

  const laserBeamMat = new PBRMaterial('lobbyLaserBeamMat', scene);
  laserBeamMat.albedoColor = new Color3(1, 0.08, 0.08);
  laserBeamMat.emissiveColor = new Color3(1.4, 0.08, 0.08);
  laserBeamMat.alpha = 0.58;
  laserBeamMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  laserBeamMat.disableLighting = true;

  const laserDotMat = new PBRMaterial('lobbyLaserDotMat', scene);
  laserDotMat.albedoColor = new Color3(1, 0.15, 0.15);
  laserDotMat.emissiveColor = new Color3(2.2, 0.15, 0.15);
  laserDotMat.disableLighting = true;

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

  const akMuzzleFill = new PointLight('lobbyAkBounce', Vector3.Zero(), scene);
  akMuzzleFill.diffuse = new Color3(1.0, 0.94, 0.86);
  akMuzzleFill.range = 4;
  akMuzzleFill.intensity = 0;

  let disposed = false;
  let loadGeneration = 0;
  let currentOptics: OpticsConfig = { ...initialOptics };
  let rightPanelFraction = 0.34;
  let targetPreset: CameraPresetTarget | null = null;
  let soldierContainer: AssetContainer | null = null;
  let akContainer: AssetContainer | null = null;
  let glockContainer: AssetContainer | null = null;
  let sniperContainer: AssetContainer | null = null;
  let akAttachment: NormalizedLobbyWeapon | null = null;
  let glockAttachment: NormalizedLobbyWeapon | null = null;
  let sniperAttachment: NormalizedLobbyWeapon | null = null;
  let tacMountNode: TransformNode | null = null;
  let tacLaserBeamMesh: Mesh | null = null;
  let tacLaserDotMesh: Mesh | null = null;
  let extraAccessoryMeshes: Mesh[] = [];
  let loadedMeshes: AbstractMesh[] = [];

  const clearLoadedOperator = () => {
    akAttachment?.dispose();
    akAttachment = null;
    glockAttachment?.dispose();
    glockAttachment = null;
    sniperAttachment?.dispose();
    sniperAttachment = null;
    tacMountNode?.dispose();
    tacMountNode = null;
    tacLaserBeamMesh = null;
    tacLaserDotMesh = null;
    extraAccessoryMeshes.forEach((m) => {
      shadowGen?.removeShadowCaster(m, false);
      m.dispose();
    });
    extraAccessoryMeshes = [];
    loadedMeshes.forEach((m) => {
      shadowGen?.removeShadowCaster(m, false);
    });
    loadedMeshes = [];
    soldierContainer?.dispose();
    soldierContainer = null;
    akContainer?.dispose();
    akContainer = null;
    glockContainer?.dispose();
    glockContainer = null;
    sniperContainer?.dispose();
    sniperContainer = null;
    breathNode.getChildren().forEach((c) => c.dispose());
  };

  const applyTacticalDeviceState = (device: TacticalDeviceMode) => {
    const isLaser = device === 'laser';
    akSpotLight.intensity = isLaser ? 0 : 12.5;
    akMuzzleFill.intensity = isLaser ? 0 : 0.75;
    if (tacLaserBeamMesh) tacLaserBeamMesh.isVisible = isLaser;
    if (tacLaserDotMesh) tacLaserDotMesh.isVisible = isLaser;
  };

  const applyLightingAndGraphics = (opts: OpticsConfig) => {
    const preset: LightingPreset = opts.lightingPreset;
    const isIr = opts.irNightMode;

    if (isIr) {
      scene.clearColor = new Color4(0.015, 0.04, 0.025, 1);
      scene.fogColor = new Color3(0.02, 0.055, 0.035);
      hemiLight.diffuse = new Color3(0.35, 0.72, 0.45);
      hemiLight.groundColor = new Color3(0.06, 0.14, 0.09);
      hemiLight.intensity = 0.7;
      keyLight.diffuse = new Color3(0.58, 0.98, 0.68);
      keyLight.intensity = 1.6;
      rimLight.diffuse = new Color3(0.32, 0.95, 0.52);
      rimLight.intensity = 14;
      fillSpot.diffuse = new Color3(0.28, 0.65, 0.42);
      fillSpot.intensity = 7;
      scene.environmentIntensity = 0.42;
    } else if (preset === 'night') {
      scene.clearColor = new Color4(0.018, 0.024, 0.036, 1);
      scene.fogColor = new Color3(0.02, 0.028, 0.042);
      hemiLight.diffuse = new Color3(0.36, 0.46, 0.68);
      hemiLight.groundColor = new Color3(0.08, 0.09, 0.12);
      hemiLight.intensity = 0.56;
      keyLight.diffuse = new Color3(0.74, 0.84, 1.0);
      keyLight.intensity = 1.45;
      rimLight.diffuse = new Color3(0.95, 0.65, 0.32);
      rimLight.intensity = 15;
      fillSpot.diffuse = new Color3(0.4, 0.58, 0.88);
      fillSpot.intensity = 6.5;
      scene.environmentIntensity = 0.38;
    } else if (preset === 'dusk') {
      scene.clearColor = new Color4(0.042, 0.036, 0.046, 1);
      scene.fogColor = new Color3(0.055, 0.042, 0.048);
      hemiLight.diffuse = new Color3(0.74, 0.64, 0.72);
      hemiLight.groundColor = new Color3(0.16, 0.13, 0.14);
      hemiLight.intensity = 0.78;
      keyLight.diffuse = new Color3(1.0, 0.82, 0.66);
      keyLight.intensity = 2.05;
      rimLight.diffuse = new Color3(1.0, 0.62, 0.28);
      rimLight.intensity = 17;
      fillSpot.diffuse = new Color3(0.48, 0.62, 0.9);
      fillSpot.intensity = 7.5;
      scene.environmentIntensity = 0.5;
    } else {
      scene.clearColor = new Color4(0.032, 0.04, 0.052, 1);
      scene.fogColor = new Color3(0.035, 0.044, 0.058);
      hemiLight.diffuse = new Color3(0.72, 0.8, 0.92);
      hemiLight.groundColor = new Color3(0.16, 0.17, 0.2);
      hemiLight.intensity = 0.84;
      keyLight.diffuse = new Color3(1.0, 0.96, 0.9);
      keyLight.intensity = 2.15;
      rimLight.diffuse = new Color3(0.95, 0.72, 0.42);
      rimLight.intensity = 16;
      fillSpot.diffuse = new Color3(0.55, 0.74, 0.98);
      fillSpot.intensity = 8.5;
      scene.environmentIntensity = 0.58;
    }

    // Shadow quality adjustment
    const wantShadows: ShadowQuality =
      opts.graphicsQuality === 'performance' ? 'off' : opts.shadowQuality;
    const enableShadows = wantShadows !== 'off';
    keyLight.shadowEnabled = enableShadows;
    if (shadowGen) {
      const mapSize = wantShadows === 'ultra' ? 2048 : wantShadows === 'high' ? 1024 : 512;
      const shadowMap = shadowGen.getShadowMap();
      if (shadowMap && shadowMap.getSize().width !== mapSize) {
        shadowGen.dispose();
        shadowGen = new ShadowGenerator(mapSize, keyLight);
        shadowGen.usePercentageCloserFiltering = wantShadows !== 'low';
        shadowGen.filteringQuality =
          wantShadows === 'ultra'
            ? ShadowGenerator.QUALITY_HIGH
            : wantShadows === 'high'
              ? ShadowGenerator.QUALITY_MEDIUM
              : ShadowGenerator.QUALITY_LOW;
        shadowGen.bias = 0.0005;
        shadowGen.normalBias = 0.012;
        loadedMeshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        akAttachment?.meshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        glockAttachment?.meshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        sniperAttachment?.meshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
        extraAccessoryMeshes.forEach((m) => shadowGen?.addShadowCaster(m, false));
      }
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
      gq === 'performance' || gq === 'low' ? 1.06 : 1.14;
    scene.imageProcessingConfiguration.exposure = isIr ? 1.15 : 1.08;
  };

  const attachWeaponsToOperator = () => {
    if (!akContainer || !glockContainer || !sniperContainer) return;

    // 1. AK-74 IN OPERATOR HANDS (front low-ready / patrol carry across chest & hands)
    akAttachment = buildNormalizedLobbyWeapon('ak', akContainer, 'ak_hand', scene, shadowGen);
    akAttachment.root.parent = breathNode;
    akAttachment.root.position.set(0.065, 1.02, -0.275);
    // Barrel (+Z) points forward-left (-X, -Z) and gently angled downward (~10 deg)
    const akDir = new Vector3(-0.76, -0.17, -0.62).normalize();
    akAttachment.root.rotationQuaternion = buildOrientationQuaternion(
      akDir,
      new Vector3(0.18, 0.96, -0.22).normalize()
    );

    // Tactical Flashlight/Laser Pod mounted cleanly on the AK front barrel rail
    const tacNode = new TransformNode('lobbyAkTacPod', scene);
    tacNode.parent = akAttachment.root;
    tacNode.position.set(0.026, 0.012, 0.255);
    tacMountNode = tacNode;

    const tacBody = MeshBuilder.CreateCylinder(
      'lobbyTacBody',
      { height: 0.085, diameter: 0.022, tessellation: 12 },
      scene
    );
    tacBody.rotation.x = Math.PI / 2;
    tacBody.material = tacHousingMat;
    tacBody.isPickable = false;
    tacBody.parent = tacNode;
    extraAccessoryMeshes.push(tacBody);

    const beamLen = 1.65;
    const laserBeam = MeshBuilder.CreateCylinder(
      'lobbyTacLaserBeam',
      { height: beamLen, diameterTop: 0.0022, diameterBottom: 0.0036, tessellation: 8 },
      scene
    );
    laserBeam.rotation.x = Math.PI / 2;
    laserBeam.position.z = 0.045 + beamLen * 0.5;
    laserBeam.material = laserBeamMat;
    laserBeam.isPickable = false;
    laserBeam.parent = tacNode;
    tacLaserBeamMesh = laserBeam;
    extraAccessoryMeshes.push(laserBeam);

    const laserDot = MeshBuilder.CreateSphere(
      'lobbyTacLaserDot',
      { diameter: 0.014, segments: 8 },
      scene
    );
    laserDot.position.z = 0.045 + beamLen;
    laserDot.material = laserDotMat;
    laserDot.isPickable = false;
    laserDot.parent = tacNode;
    tacLaserDotMesh = laserDot;
    extraAccessoryMeshes.push(laserDot);

    akSpotLight.parent = tacNode;
    akSpotLight.position.set(0, 0, 0.048);
    akSpotLight.direction.set(0, 0, 1);
    akMuzzleFill.parent = tacNode;
    akMuzzleFill.position.set(0, 0, 0.14);

    // 2. M24 SNIPER SLUNG DIAGONALLY ACROSS THE BACK (+Z backpack surface)
    sniperAttachment = buildNormalizedLobbyWeapon(
      'sniper',
      sniperContainer,
      'sniper_back',
      scene,
      shadowGen
    );
    sniperAttachment.root.parent = breathNode;
    // Backpack outer surface sits around Z = +0.36m in scaled space; place sniper cleanly at +0.39m
    sniperAttachment.root.position.set(0.03, 1.19, 0.392);
    // Diagonal sling: barrel rises over left shoulder (-X, +Y), scope faces outward (+Z)
    const sniperForward = new Vector3(-0.56, 0.82, -0.06).normalize();
    const sniperScopeOut = new Vector3(0.05, 0.06, 1.0).normalize();
    sniperAttachment.root.rotationQuaternion = buildOrientationQuaternion(
      sniperForward,
      sniperScopeOut
    );

    // Slim nylon sling strap connecting over the shoulder across the chest/back
    const slingUpper = MeshBuilder.CreateBox(
      'lobbySniperSlingStrap',
      { width: 0.036, height: 0.62, depth: 0.012 },
      scene
    );
    slingUpper.position.set(-0.08, 1.33, 0.34);
    slingUpper.rotation.z = 0.56;
    slingUpper.rotation.x = 0.18;
    slingUpper.material = strapMat;
    slingUpper.isPickable = false;
    slingUpper.parent = breathNode;
    shadowGen?.addShadowCaster(slingUpper, false);
    extraAccessoryMeshes.push(slingUpper);

    // 3. GLOCK 19 HOLSTERED ON THE OUTER RIGHT THIGH (+X side of rear leg at Z = +0.17)
    // Right thigh center in scaled space: (-0.015, 0.66, +0.172), radius ~0.11m
    const legHolsterGroup = new TransformNode('lobbyThighHolsterGroup', scene);
    legHolsterGroup.parent = breathNode;
    legHolsterGroup.position.set(-0.015, 0.67, 0.172);

    // Two tactical drop-leg nylon thigh straps hugging the leg
    [-0.045, 0.045].forEach((dy, idx) => {
      const strap = MeshBuilder.CreateTorus(
        `lobbyThighStrap_${idx}`,
        { diameter: 0.228, thickness: 0.018, tessellation: 28 },
        scene
      );
      strap.scaling.set(1.06, 0.72, 1.02);
      strap.position.y = dy;
      strap.material = strapMat;
      strap.isPickable = false;
      strap.parent = legHolsterGroup;
      shadowGen?.addShadowCaster(strap, false);
      extraAccessoryMeshes.push(strap);
    });

    // Kydex tactical drop-leg holster paddle on outer +X thigh surface
    const holsterShell = MeshBuilder.CreateBox(
      'lobbyHolsterShell',
      { width: 0.042, height: 0.155, depth: 0.082 },
      scene
    );
    holsterShell.position.set(0.118, 0.0, -0.004);
    holsterShell.rotation.x = 0.12;
    holsterShell.rotation.z = -0.05;
    holsterShell.material = kydexMat;
    holsterShell.isPickable = false;
    holsterShell.parent = legHolsterGroup;
    shadowGen?.addShadowCaster(holsterShell, false);
    extraAccessoryMeshes.push(holsterShell);

    // Glock 19 seated inside the Kydex holster, barrel pointing down (-Y, slightly forward -Z), grip up
    glockAttachment = buildNormalizedLobbyWeapon(
      'glock',
      glockContainer,
      'glock_thigh',
      scene,
      shadowGen
    );
    glockAttachment.root.parent = legHolsterGroup;
    glockAttachment.root.position.set(0.124, 0.032, -0.008);
    // Barrel (+Z local) points down (-Y) & slightly forward (-Z), top slide (+Y local) faces back (+Z)
    const glockBarrelDown = new Vector3(0.03, -0.97, -0.24).normalize();
    const glockSlideOut = new Vector3(0.24, -0.22, 0.94).normalize();
    glockAttachment.root.rotationQuaternion = buildOrientationQuaternion(
      glockBarrelDown,
      glockSlideOut
    );

    applyTacticalDeviceState(currentOptics.tacticalDevice);
  };

  const loadAllAssets = async () => {
    const gen = ++loadGeneration;
    clearLoadedOperator();

    const weights = { soldier: 0.55, ak: 0.16, glock: 0.15, sniper: 0.14 };
    const prog = { soldier: 0, ak: 0, glock: 0, sniper: 0 };

    const emit = (label: string, ready = false, hasError = false) => {
      if (disposed || gen !== loadGeneration) return;
      const raw =
        prog.soldier * weights.soldier +
        prog.ak * weights.ak +
        prog.glock * weights.glock +
        prog.sniper * weights.sniper;
      onProgress({
        ready,
        hasError,
        percent: ready ? 100 : Math.min(97, Math.max(4, Math.round(raw * 100))),
        stageLabel: label,
      });
    };

    emit('Carregando operador tático 3D...');

    try {
      const [solC, akC, glockC, sniperC] = await Promise.all([
        loadAssetWithCandidates(OPERATOR_MODEL_URL, scene, (r) => {
          prog.soldier = r;
          emit('Carregando operador tático 3D...');
        }),
        loadAssetWithCandidates('/soldado/ak.glb', scene, (r) => {
          prog.ak = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24 Sniper)...');
        }),
        loadAssetWithCandidates('/soldado/glock.glb', scene, (r) => {
          prog.glock = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24 Sniper)...');
        }),
        loadAssetWithCandidates('/soldado/sniper.glb', scene, (r) => {
          prog.sniper = r;
          emit('Preparando armamentos (AK-74, Glock 19, M24 Sniper)...');
        }),
      ]);

      if (disposed || gen !== loadGeneration) {
        solC.dispose();
        akC.dispose();
        glockC.dispose();
        sniperC.dispose();
        return;
      }

      tunePbrMaterials(solC, scene, false);
      tunePbrMaterials(akC, scene, true);
      tunePbrMaterials(glockC, scene, true);
      tunePbrMaterials(sniperC, scene, true);

      soldierContainer = solC;
      akContainer = akC;
      glockContainer = glockC;
      sniperContainer = sniperC;

      // Instantiate optimized soldado.glb into the scene
      const solInst = solC.instantiateModelsToScene((name) => `lobbyOp_${name}`, false);
      const modelRoot = new TransformNode('lobbyOperatorModel', scene);
      modelRoot.parent = breathNode;
      // Scale raw 0.979m model to 1.78m human height and lift bottom (-0.490 * 1.82) to Y = 0
      modelRoot.scaling.setAll(1.82);
      modelRoot.position.set(0, 0.892, 0);

      solInst.rootNodes.forEach((rn) => {
        rn.parent = modelRoot;
        const walk = (n: TransformNode | AbstractMesh) => {
          if (n instanceof AbstractMesh) {
            n.isPickable = false;
            n.receiveShadows = true;
            shadowGen?.addShadowCaster(n, false);
            loadedMeshes.push(n);
          }
          n.getChildren().forEach((c) => {
            if (c instanceof TransformNode || c instanceof AbstractMesh) walk(c);
          });
        };
        if (rn instanceof TransformNode || rn instanceof AbstractMesh) walk(rn);
      });

      attachWeaponsToOperator();
      applyLightingAndGraphics(currentOptics);

      emit('Compilando cena do lobby...', false);
      scene.executeWhenReady(() => {
        if (disposed || gen !== loadGeneration) return;
        emit('Operador pronto no lobby', true);
      });
    } catch (err) {
      if (disposed || gen !== loadGeneration) return;
      console.error('Erro ao carregar lobby 3D:', err);
      emit('Falha ao carregar modelo 3D do operador', false, true);
    }
  };

  void loadAllAssets();

  // Interrupt camera preset tween whenever user drags or zooms directly
  const onPointerDown = () => {
    targetPreset = null;
  };
  const onWheel = () => {
    targetPreset = null;
  };
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('wheel', onWheel, { passive: true });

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

  // Living Idle + Smooth Camera Preset Interpolation + Screen Framing Offset
  let lastMs = performance.now();
  let elapsed = 0;
  let currentTargetY = initialFocus.targetY;
  const worldUp = Vector3.Up();

  engine.runRenderLoop(() => {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
    lastMs = now;
    elapsed += dt;

    // Subtle organic breathing & weight shift on the upper rig (anchored at feet y=0)
    const breathPhase = elapsed * 1.45;
    breathNode.scaling.set(
      1 + Math.sin(breathPhase) * 0.0025,
      1 + Math.sin(breathPhase) * 0.004,
      1 + Math.sin(breathPhase) * 0.0025
    );
    operatorRig.rotation.y = Math.sin(elapsed * 0.42) * 0.025;

    // Smooth camera preset transitions
    if (targetPreset) {
      const k = 1 - Math.exp(-dt * 6.5);
      // Shortest angular interpolation for alpha
      let dAlpha = targetPreset.alpha - camera.alpha;
      while (dAlpha > Math.PI) dAlpha -= Math.PI * 2;
      while (dAlpha < -Math.PI) dAlpha += Math.PI * 2;
      camera.alpha += dAlpha * k;
      camera.beta += (targetPreset.beta - camera.beta) * k;
      camera.radius += (targetPreset.radius - camera.radius) * k;
      currentTargetY += (targetPreset.targetY - currentTargetY) * k;
      if (
        Math.abs(dAlpha) < 0.003 &&
        Math.abs(targetPreset.beta - camera.beta) < 0.003 &&
        Math.abs(targetPreset.radius - camera.radius) < 0.005
      ) {
        targetPreset = null;
      }
    }

    // Keep operator framed cleanly in open left-center stage clear of right config panel
    const viewDir = baseTarget.subtract(camera.position);
    viewDir.y = 0;
    if (viewDir.lengthSquared() < 1e-4) viewDir.set(0, 0, 1);
    viewDir.normalize();
    const screenRight = Vector3.Cross(worldUp, viewDir).normalize();
    const shiftMeters = rightPanelFraction * camera.radius * 0.27;
    camera.setTarget(new Vector3(screenRight.x * shiftMeters, currentTargetY, screenRight.z * shiftMeters));

    scene.render();
  });

  return {
    setFocusPreset(focus: LobbyCameraFocus) {
      targetPreset = { ...CAMERA_PRESETS[focus] };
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
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('resize', onResize);
      resizeObserver?.disconnect();
      engine.stopRenderLoop();
      clearLoadedOperator();
      akSpotLight.dispose();
      akMuzzleFill.dispose();
      roomMaterials.forEach((m) => m.dispose());
      kydexMat.dispose();
      strapMat.dispose();
      tacHousingMat.dispose();
      laserBeamMat.dispose();
      laserDotMat.dispose();
      shadowGen?.dispose();
      envCubeTex.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
