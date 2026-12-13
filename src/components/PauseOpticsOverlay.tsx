import {
  Crosshair,
  Flashlight,
  Gamepad2,
  Keyboard,
  LayoutGrid,
  Maximize,
  Minimize,
  Monitor,
  Mouse,
  Move,
  RotateCcw,
  Shield,
  Sliders,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Target,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  createDefaultGamepadBindings,
  createDefaultHudLayout,
  createDefaultKeyBindings,
  createDefaultSensitivityConfig,
  createPs2GamepadBindings,
  formatGamepadBinding,
  formatGamepadButton,
  formatInputCode,
  getTargetGamepads,
  readPadsBindingStrength,
  WEAPON_PROFILES,
  type ControlSettings,
  type GamepadAction,
  type GraphicsQuality,
  type HudElementId,
  type KeyAction,
  type LightingPreset,
  type OpticsConfig,
  type ResolutionPreset,
  type ScreenDisplayMode,
  type SensitivityConfig,
  type ShadowQuality,
  type TabletScreenProjection,
  type TelemetryState,
  type TrainingConfig,
} from '../types/bodycam';
import type { GameMode } from '../types/multiplayer';
import { TrainingConfigPanel } from './TrainingConfigPanel';
import { WeaponProfileImage } from './WeaponProfileImage';

const TABLET_LOGICAL_WIDTH = 720;
const TABLET_LOGICAL_HEIGHT = 480;

const RESOLUTION_OPTIONS: Array<{ id: ResolutionPreset; label: string; shortPx?: number }> = [
  { id: '240p', label: '240p', shortPx: 240 },
  { id: '320p', label: '320p', shortPx: 320 },
  { id: '480p', label: '480p', shortPx: 480 },
  { id: '720p', label: '720p', shortPx: 720 },
  { id: '1080p', label: '1080p', shortPx: 1080 },
  { id: '1440p', label: '1440p', shortPx: 1440 },
  { id: '2160p', label: '4K', shortPx: 2160 },
  { id: 'native', label: 'Nativo' },
];

const GRAPHICS_OPTIONS: Array<{ id: GraphicsQuality; label: string; desc: string }> = [
  {
    id: 'performance',
    label: 'Desempenho',
    desc: 'Feito para Redmi Note 11 e celulares fracos: corta luzes extras, passadas pesadas e vegetação sem mudar sua resolução.',
  },
  { id: 'low', label: 'Baixo', desc: 'Sem pós-nitidez, MSAA 1x e filtragem 1x para FPS alto.' },
  { id: 'medium', label: 'Médio', desc: 'Nitidez básica, bloom leve, MSAA 2x e filtragem 4x.' },
  { id: 'high', label: 'Alto', desc: 'Nitidez adaptativa 4-taps, MSAA 4x e filtragem 8x.' },
  { id: 'ultra', label: 'Ultra', desc: 'Oclusão de contato AO, bloom multi-tap, MSAA máx. e texturas 16x.' },
  {
    id: 'dlss5',
    label: 'DLSS 5',
    desc: 'Máximo realista: reconstrução neural de bordas, nitidez RCAS, AO de contato e texturas 16x.',
  },
];

const SHADOW_OPTIONS: Array<{ id: ShadowQuality; label: string; desc: string }> = [
  { id: 'off', label: 'Deslig.', desc: 'Sombras direcionais desativadas para desempenho máximo.' },
  { id: 'low', label: 'Básicas', desc: '512px apenas em soldados e objetos próximos.' },
  { id: 'high', label: 'Altas', desc: '2048px em todas as árvores, vigas das trincheiras, ruínas e soldados.' },
  {
    id: 'ultra',
    label: 'Tudo (Ultra)',
    desc: '4K suaves em tudo: paredes das trincheiras, terreno, todas as árvores, estrados e soldados.',
  },
];

const KEY_ACTION_ITEMS: Array<{ action: KeyAction; label: string }> = [
  { action: 'fire', label: 'Atirar' },
  { action: 'aim', label: 'Mira Aberta (ADS)' },
  { action: 'moveForward', label: 'Mover Frente' },
  { action: 'moveBackward', label: 'Mover Trás' },
  { action: 'moveLeft', label: 'Mover Esquerda' },
  { action: 'moveRight', label: 'Mover Direita' },
  { action: 'sprint', label: 'Correr (Sprint)' },
  { action: 'slowWalk', label: 'Passo Tático Lento' },
  { action: 'crouch', label: 'Agachar / Deslizar' },
  { action: 'prone', label: 'Deitar / Rastejar (Q/E = Espiar de Lado)' },
  { action: 'jump', label: 'Pular' },
  { action: 'leanLeft', label: 'Inclinar Esquerda' },
  { action: 'leanRight', label: 'Inclinar Direita' },
  { action: 'reload', label: 'Recarregar Arma' },
  { action: 'pressCheck', label: 'Mostrar Arma / Puxar Ferrolho (Glock)' },
  { action: 'flashlight', label: 'Ligar Lanterna / Laser' },
  { action: 'switchTacticalMode', label: 'Trocar Lanterna / Laser' },
  { action: 'weaponPrimary', label: 'Arma Primária (AK-74)' },
  { action: 'weaponSecondary', label: 'Arma Secundária (Glock)' },
  { action: 'weaponTertiary', label: 'Rifle Sniper (M24)' },
  { action: 'weaponQuaternary', label: 'Espingarda Calibre 12 (Remington 870)' },
  { action: 'weaponQuinary', label: 'Revólver .38 Special' },
];

const GAMEPAD_MOVE_ITEMS: Array<{ action: GamepadAction; label: string; prompt: string }> = [
  { action: 'moveForward', label: 'Andar para Frente', prompt: 'Empurre p/ FRENTE ou aperte...' },
  { action: 'moveBackward', label: 'Andar para Trás', prompt: 'Empurre p/ TRÁS ou aperte...' },
  { action: 'moveLeft', label: 'Andar para Esquerda', prompt: 'Empurre p/ ESQUERDA ou aperte...' },
  { action: 'moveRight', label: 'Andar para Direita', prompt: 'Empurre p/ DIREITA ou aperte...' },
];

const GAMEPAD_LOOK_ITEMS: Array<{ action: GamepadAction; label: string; prompt: string }> = [
  { action: 'lookUp', label: 'Olhar para Cima', prompt: 'Puxe p/ CIMA ou aperte...' },
  { action: 'lookDown', label: 'Olhar para Baixo', prompt: 'Puxe p/ BAIXO ou aperte...' },
  { action: 'lookLeft', label: 'Olhar para Esquerda', prompt: 'Puxe p/ ESQUERDA ou aperte...' },
  { action: 'lookRight', label: 'Olhar para Direita', prompt: 'Puxe p/ DIREITA ou aperte...' },
];

const GAMEPAD_ACTION_ITEMS: Array<{ action: GamepadAction; label: string }> = [
  { action: 'fire', label: 'Atirar' },
  { action: 'aim', label: 'Mira Aberta (ADS)' },
  { action: 'jump', label: 'Pular' },
  { action: 'crouch', label: 'Agachar / Deslizar' },
  { action: 'prone', label: 'Deitar / Rastejar (Espiar de Lado)' },
  { action: 'reload', label: 'Recarregar Arma' },
  { action: 'switchWeapon', label: 'Trocar Arma' },
  { action: 'sprint', label: 'Correr (Sprint)' },
  { action: 'leanLeft', label: 'Inclinar Esquerda' },
  { action: 'leanRight', label: 'Inclinar Direita' },
  { action: 'flashlight', label: 'Lanterna Tática' },
  { action: 'pause', label: 'Menu / Pausa' },
];

function formatTargetResolution(preset: ResolutionPreset): string {
  if (typeof window === 'undefined') return preset === 'native' ? 'Nativo' : preset;
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  if (preset === 'native') {
    return `${Math.round(w * dpr)}×${Math.round(h * dpr)}`;
  }
  const opt = RESOLUTION_OPTIONS.find((o) => o.id === preset);
  const shortTarget = opt?.shortPx ?? 1080;
  const isLandscape = w >= h;
  const ratio = isLandscape ? w / h : h / w;
  const longTarget = Math.min(4096, Math.round(shortTarget * ratio));
  return isLandscape ? `${longTarget}×${shortTarget}` : `${shortTarget}×${longTarget}`;
}

type PauseTab = 'optics' | 'training' | 'kbm' | 'gamepad' | 'hud';

interface PauseOpticsOverlayProps {
  optics: OpticsConfig;
  controls: ControlSettings;
  telemetry: TelemetryState;
  soldierLoadState: 'loading' | 'ready' | 'error';
  screenMode: ScreenDisplayMode;
  gameMode?: GameMode;
  trainingConfig?: TrainingConfig;
  onChangeTrainingConfig?: (next: TrainingConfig) => void;
  onResetTrainingRange?: () => void;
  registerProjectionHandler: (handler: ((proj: TabletScreenProjection | null) => void) | null) => void;
  onPointerTablet: (u: number, v: number, active: boolean) => void;
  onTapTablet: (u: number, v: number, isAction?: boolean) => void;
  onChangeScreenMode: (mode: ScreenDisplayMode) => void;
  onToggleFullscreen: () => void;
  onChangeOptics: (next: OpticsConfig) => void;
  onChangeControls: (next: ControlSettings) => void;
  onOpenHudCustomizer: () => void;
  onEnterView: () => void;
  onResetPosition: () => void;
  onReturnToLobby?: () => void;
  onRetryModels?: () => void;
}

const TOUCH_BINDINGS: Array<{ keys: string; action: string }> = [
  { keys: 'FIRE / AIM', action: 'Atirar / Alternar Mira' },
  { keys: 'Stick Esq.', action: 'Andar (Empurre acima p/ Correr)' },
  { keys: 'Tela Dir.', action: 'Arraste para Olhar' },
  { keys: 'Crouch / Prone', action: 'Agachar / Deitar & Rastejar' },
  { keys: '< LEAN >', action: 'Inclinar / Girar 90° Deitado' },
  { keys: 'LUZ / LASER', action: 'Trocar Lanterna / Laser' },
  { keys: 'AK / GLOCK / SNIPER / 12GA / .38', action: 'Trocar Arma' },
  { keys: 'Reload', action: 'Recarregar' },
  { keys: 'Jump', action: 'Pular / Escalar' },
];

interface LiveGamepadStatus {
  connected: boolean;
  availablePads: Array<{ index: number; id: string }>;
  activePadIndex: number;
  activePadId: string;
  axes: number[];
  pressedButtons: number[];
  activeActions: Partial<Record<GamepadAction, boolean>>;
}

interface HomographyResult {
  cssMatrix3d: string;
  // Row-major inverse of the unit-square homography [u*w, v*w, w]^T = inv * [px, py, 1]^T
  inv: [number, number, number, number, number, number, number, number, number];
}

function solveQuadHomography(
  srcW: number,
  srcH: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number
): HomographyResult | null {
  const dx1 = x1 - x3;
  const dy1 = y1 - y3;
  const dx2 = x2 - x3;
  const dy2 = y2 - y3;
  const sx = x0 - x1 + x3 - x2;
  const sy = y0 - y1 + y3 - y2;
  const det = dx1 * dy2 - dx2 * dy1;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-4) return null;

  const g = (sx * dy2 - sy * dx2) / det;
  const h = (dx1 * sy - dy1 * sx) / det;
  const c = x0;
  const f = y0;
  const a = x1 - x0 + g * x1;
  const b = x2 - x0 + h * x2;
  const d = y1 - y0 + g * y1;
  const e = y2 - y0 + h * y2;

  const detM = a * (e - f * h) - b * (d - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(detM) || Math.abs(detM) < 1e-6) return null;

  const invDet = 1 / detM;
  const inv: [number, number, number, number, number, number, number, number, number] = [
    (e - f * h) * invDet,
    (c * h - b) * invDet,
    (b * f - c * e) * invDet,
    (f * g - d) * invDet,
    (a - c * g) * invDet,
    (c * d - a * f) * invDet,
    (d * h - e * g) * invDet,
    (b * g - a * h) * invDet,
    (a * e - b * d) * invDet,
  ];

  const m11 = a / srcW;
  const m12 = d / srcW;
  const m14 = g / srcW;
  const m21 = b / srcH;
  const m22 = e / srcH;
  const m24 = h / srcH;

  const cssMatrix3d = `matrix3d(${m11.toFixed(6)}, ${m12.toFixed(6)}, 0, ${m14.toFixed(8)}, ${m21.toFixed(6)}, ${m22.toFixed(6)}, 0, ${m24.toFixed(8)}, 0, 0, 1, 0, ${c.toFixed(3)}, ${f.toFixed(3)}, 0, 1)`;

  return { cssMatrix3d, inv };
}

export function PauseOpticsOverlay({
  optics,
  controls,
  telemetry,
  soldierLoadState,
  screenMode,
  gameMode = 'normal',
  trainingConfig,
  onChangeTrainingConfig,
  onResetTrainingRange,
  registerProjectionHandler,
  onPointerTablet,
  onTapTablet,
  onChangeScreenMode,
  onToggleFullscreen,
  onChangeOptics,
  onChangeControls,
  onOpenHudCustomizer,
  onEnterView,
  onResetPosition,
  onReturnToLobby,
  onRetryModels,
}: PauseOpticsOverlayProps) {
  const [activeTab, setActiveTab] = useState<PauseTab>('optics');
  const [listeningKeyAction, setListeningKeyAction] = useState<KeyAction | null>(null);
  const [listeningGamepadAction, setListeningGamepadAction] = useState<GamepadAction | null>(null);
  const [gamepadStatus, setGamepadStatus] = useState<LiveGamepadStatus>({
    connected: false,
    availablePads: [],
    activePadIndex: 0,
    activePadId: '',
    axes: [],
    pressedButtons: [],
    activeActions: {},
  });
  const prevButtonsByPadRef = useRef<Record<number, boolean[]>>({});
  const baselineAxesByPadRef = useRef<Record<number, number[]>>({});
  const lastActivePadIdxRef = useRef<number>(0);

  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const tabletScreenRef = useRef<HTMLDivElement | null>(null);
  const fingerDotRef = useRef<HTMLDivElement | null>(null);
  const fingerRippleRef = useRef<HTMLDivElement | null>(null);
  const latestInvHomographyRef = useRef<HomographyResult['inv'] | null>(null);
  const lastFingerUvRef = useRef<{ u: number; v: number }>({ u: 0.5, v: 0.5 });
  const lastTapAtRef = useRef<number>(0);

  const clientToTabletUv = useCallback((clientX: number, clientY: number): { u: number; v: number } => {
    const host = stageHostRef.current;
    const inv = latestInvHomographyRef.current;
    if (host && inv) {
      const rect = host.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const uw = inv[0] * px + inv[1] * py + inv[2];
      const vw = inv[3] * px + inv[4] * py + inv[5];
      const ww = inv[6] * px + inv[7] * py + inv[8];
      if (Math.abs(ww) > 1e-4) {
        const u = Math.max(0, Math.min(1, uw / ww));
        const v = Math.max(0, Math.min(1, vw / ww));
        lastFingerUvRef.current = { u, v };
        return { u, v };
      }
    }
    return lastFingerUvRef.current;
  }, []);

  useEffect(() => {
    const applyProjection = (proj: TabletScreenProjection | null) => {
      const screenEl = tabletScreenRef.current;
      const hostEl = stageHostRef.current;
      if (!screenEl || !hostEl) return;

      if (!proj || !proj.visible || proj.blend < 0.08) {
        screenEl.style.opacity = '0';
        screenEl.style.pointerEvents = 'none';
        latestInvHomographyRef.current = null;
        return;
      }

      const w = hostEl.clientWidth;
      const h = hostEl.clientHeight;
      if (w < 10 || h < 10) return;

      const x0 = proj.tl.x * w;
      const y0 = proj.tl.y * h;
      const x1 = proj.tr.x * w;
      const y1 = proj.tr.y * h;
      const x2 = proj.bl.x * w;
      const y2 = proj.bl.y * h;
      const x3 = proj.br.x * w;
      const y3 = proj.br.y * h;

      const solved = solveQuadHomography(
        TABLET_LOGICAL_WIDTH,
        TABLET_LOGICAL_HEIGHT,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        x3,
        y3
      );
      if (!solved) {
        screenEl.style.opacity = '0';
        screenEl.style.pointerEvents = 'none';
        return;
      }

      latestInvHomographyRef.current = solved.inv;
      screenEl.style.transform = solved.cssMatrix3d;
      const fadeOpacity = Math.max(0, Math.min(1, (proj.blend - 0.14) / 0.52));
      screenEl.style.opacity = fadeOpacity.toFixed(3);
      screenEl.style.pointerEvents = proj.blend > 0.42 ? 'auto' : 'none';

      if (fingerDotRef.current) {
        fingerDotRef.current.style.left = `${(proj.fingerU * 100).toFixed(2)}%`;
        fingerDotRef.current.style.top = `${(proj.fingerV * 100).toFixed(2)}%`;
        const press = proj.fingerPress;
        const dotScale = 1 - press * 0.28;
        fingerDotRef.current.style.transform = `translate(-50%, -50%) scale(${dotScale.toFixed(3)})`;
        fingerDotRef.current.style.opacity = (0.35 + press * 0.55).toFixed(2);
      }

      if (fingerRippleRef.current) {
        fingerRippleRef.current.style.left = `${(proj.fingerU * 100).toFixed(2)}%`;
        fingerRippleRef.current.style.top = `${(proj.fingerV * 100).toFixed(2)}%`;
        const press = proj.fingerPress;
        const ringScale = 0.7 + (1 - press) * 1.45;
        fingerRippleRef.current.style.transform = `translate(-50%, -50%) scale(${ringScale.toFixed(3)})`;
        fingerRippleRef.current.style.opacity = press > 0.06 ? (press * 0.85).toFixed(2) : '0';
      }
    };

    registerProjectionHandler(applyProjection);
    return () => {
      registerProjectionHandler(null);
      latestInvHomographyRef.current = null;
    };
  }, [registerProjectionHandler]);

  const handleTabletPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const { u, v } = clientToTabletUv(e.clientX, e.clientY);
    onPointerTablet(u, v, true);
  };

  const handleTabletPointerDownCapture = (e: ReactPointerEvent<HTMLDivElement>) => {
    lastTapAtRef.current = performance.now();
    const { u, v } = clientToTabletUv(e.clientX, e.clientY);
    const target = e.target as HTMLElement | null;
    const isAction = Boolean(target?.closest('button, select, input'));
    onTapTablet(u, v, isAction);
  };

  const handleTabletPointerLeave = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    if (performance.now() - lastTapAtRef.current < 1600) return;
    onPointerTablet(lastFingerUvRef.current.u, lastFingerUvRef.current.v, false);
  };

  const updateField = <K extends keyof OpticsConfig>(key: K, value: OpticsConfig[K]) => {
    onChangeOptics({ ...optics, [key]: value });
  };

  const updateSensitivity = <K extends keyof SensitivityConfig>(
    key: K,
    value: SensitivityConfig[K]
  ) => {
    onChangeControls({
      ...controls,
      sensitivity: {
        ...controls.sensitivity,
        [key]: value,
      },
    });
  };

  // Capture keyboard or mouse input when remapping a KeyAction
  useEffect(() => {
    if (!listeningKeyAction) return;

    const handleKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setListeningKeyAction(null);
        return;
      }
      onChangeControls({
        ...controls,
        keyBindings: {
          ...controls.keyBindings,
          [listeningKeyAction]: e.code,
        },
      });
      setListeningKeyAction(null);
    };

    const handleMouse = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onChangeControls({
        ...controls,
        keyBindings: {
          ...controls.keyBindings,
          [listeningKeyAction]: `Mouse${e.button}`,
        },
      });
      setListeningKeyAction(null);
    };

    const handleContext = (e: MouseEvent) => {
      e.preventDefault();
    };

    const timer = window.setTimeout(() => {
      window.addEventListener('keydown', handleKey, true);
      window.addEventListener('mousedown', handleMouse, true);
      window.addEventListener('contextmenu', handleContext, true);
    }, 40);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKey, true);
      window.removeEventListener('mousedown', handleMouse, true);
      window.removeEventListener('contextmenu', handleContext, true);
    };
  }, [listeningKeyAction, controls, onChangeControls]);

  const snapshotTargetPads = () => {
    const pads = getTargetGamepads(controls.gamepadIndex);
    const axesMap: Record<number, number[]> = {};
    const btnMap: Record<number, boolean[]> = {};
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      axesMap[p.index] = Array.from(p.axes);
      btnMap[p.index] = p.buttons.map((b) => Boolean(b && (b.pressed || b.value > 0.35)));
    }
    baselineAxesByPadRef.current = axesMap;
    prevButtonsByPadRef.current = btnMap;
  };

  const startListeningGamepadAction = (action: GamepadAction) => {
    if (listeningGamepadAction === action) {
      setListeningGamepadAction(null);
      baselineAxesByPadRef.current = {};
      return;
    }
    snapshotTargetPads();
    setListeningGamepadAction(action);
  };

  // Poll ALL connected USB Gamepads live status & handle button/axis/POV-hat capture
  useEffect(() => {
    if (activeTab !== 'gamepad' && !listeningGamepadAction) return;

    const pollPads = () => {
      if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
        return;
      }

      const rawPads = navigator.getGamepads();
      const availablePads: Array<{ index: number; id: string }> = [];
      for (let i = 0; i < rawPads.length; i++) {
        const p = rawPads[i];
        if (p && p.connected) {
          availablePads.push({ index: p.index, id: p.id || `Controle USB #${p.index}` });
        }
      }

      const targetPads = getTargetGamepads(controls.gamepadIndex);
      if (targetPads.length === 0) {
        prevButtonsByPadRef.current = {};
        setGamepadStatus((prev) =>
          prev.connected || prev.availablePads.length !== availablePads.length
            ? {
                connected: false,
                availablePads,
                activePadIndex: 0,
                activePadId: '',
                axes: [],
                pressedButtons: [],
                activeActions: {},
              }
            : prev
        );
        return;
      }

      let displayPad =
        targetPads.find((p) => p.index === lastActivePadIdxRef.current) ?? targetPads[0];
      let capturedBinding: ControlSettings['gamepadBindings'][GamepadAction] | null = null;

      for (let pIdx = 0; pIdx < targetPads.length; pIdx++) {
        const pad = targetPads[pIdx];
        const axes = Array.from(pad.axes);
        const pressedMask = pad.buttons.map((b) => Boolean(b && (b.pressed || b.value > 0.35)));
        const prevMask = prevButtonsByPadRef.current[pad.index] ?? [];

        if (!baselineAxesByPadRef.current[pad.index]) {
          baselineAxesByPadRef.current[pad.index] = [...axes];
        }

        const hasPressedNow = pressedMask.some(Boolean);
        const hasMovedAxisNow = axes.some((v, idx) => {
          const rest = baselineAxesByPadRef.current[pad.index]?.[idx] ?? 0;
          if (Math.abs(rest) > 1.15) return Math.abs(v) <= 1.05;
          return Math.abs(v - rest) > 0.25;
        });
        if (hasPressedNow || hasMovedAxisNow) {
          displayPad = pad;
          lastActivePadIdxRef.current = pad.index;
        }

        if (listeningGamepadAction && !capturedBinding) {
          let justPressedBtn = -1;
          for (let b = 0; b < pressedMask.length; b++) {
            if (pressedMask[b] && !prevMask[b]) {
              justPressedBtn = b;
              break;
            }
          }
          if (justPressedBtn !== -1) {
            capturedBinding = { kind: 'button', index: justPressedBtn };
          } else {
            const restAxes = baselineAxesByPadRef.current[pad.index] ?? axes;
            let hatAxis = -1;
            let hatValue = 0;
            let hatRest = 0;

            let bestAxis = -1;
            let bestDelta = 0;
            let bestRest = 0;

            for (let a = 0; a < axes.length; a++) {
              const val = axes[a];
              const restVal = restAxes[a] ?? 0;

              if (Math.abs(restVal) > 1.15) {
                if (Math.abs(val) <= 1.05) {
                  hatAxis = a;
                  hatValue = val;
                  hatRest = restVal;
                  break;
                }
                continue;
              }

              const delta = val - restVal;
              if (Math.abs(delta) > Math.abs(bestDelta)) {
                bestDelta = delta;
                bestAxis = a;
                bestRest = restVal;
              }
            }

            if (hatAxis !== -1) {
              capturedBinding = {
                kind: 'hat',
                index: hatAxis,
                value: Number(hatValue.toFixed(3)),
                rest: Number(hatRest.toFixed(2)),
              };
            } else if (bestAxis !== -1) {
              const threshold = Math.abs(bestRest) >= 0.55 ? 0.55 : 0.45;
              if (Math.abs(bestDelta) >= threshold) {
                capturedBinding = {
                  kind: 'axis',
                  index: bestAxis,
                  dir: bestDelta > 0 ? 1 : -1,
                  rest: Math.abs(bestRest) < 0.22 ? 0 : Number(bestRest.toFixed(2)),
                };
              }
            }
          }
        }

        prevButtonsByPadRef.current[pad.index] = pressedMask;
      }

      if (listeningGamepadAction && capturedBinding) {
        onChangeControls({
          ...controls,
          gamepadBindings: {
            ...controls.gamepadBindings,
            [listeningGamepadAction]: capturedBinding,
          },
        });
        setListeningGamepadAction(null);
        baselineAxesByPadRef.current = {};
      }

      const pressedButtons: number[] = [];
      for (let i = 0; i < displayPad.buttons.length; i++) {
        const b = displayPad.buttons[i];
        if (b && (b.pressed || b.value > 0.35)) pressedButtons.push(i);
      }

      const activeActions: Partial<Record<GamepadAction, boolean>> = {};
      const dz = controls.sensitivity.gamepadDeadzone;
      (Object.keys(controls.gamepadBindings) as GamepadAction[]).forEach((act) => {
        if (readPadsBindingStrength(targetPads, controls.gamepadBindings[act], dz) > 0.2) {
          activeActions[act] = true;
        }
      });

      setGamepadStatus({
        connected: true,
        availablePads,
        activePadIndex: displayPad.index,
        activePadId: displayPad.id || `Controle USB #${displayPad.index}`,
        axes: Array.from(displayPad.axes),
        pressedButtons,
        activeActions,
      });
    };

    pollPads();
    const interval = window.setInterval(pollPads, 50);
    window.addEventListener('gamepadconnected', pollPads);
    window.addEventListener('gamepaddisconnected', pollPads);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('gamepadconnected', pollPads);
      window.removeEventListener('gamepaddisconnected', pollPads);
    };
  }, [activeTab, listeningGamepadAction, controls, onChangeControls]);

  // Cancel gamepad listening with Escape
  useEffect(() => {
    if (!listeningGamepadAction) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        setListeningGamepadAction(null);
        baselineAxesByPadRef.current = {};
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listeningGamepadAction]);

  const kb = controls.keyBindings;
  const dynamicKeySummary: Array<{ keys: string; action: string }> = [
    { keys: `${formatInputCode(kb.fire)} / ${formatInputCode(kb.aim)}`, action: 'Atirar / Mira Aberta (ADS)' },
    {
      keys: `${formatInputCode(kb.moveForward)} ${formatInputCode(kb.moveLeft)} ${formatInputCode(kb.moveBackward)} ${formatInputCode(kb.moveRight)}`,
      action: 'Movimento',
    },
    { keys: formatInputCode(kb.sprint), action: 'Correr (Sprint)' },
    { keys: formatInputCode(kb.slowWalk), action: 'Passo Tático Lento' },
    { keys: formatInputCode(kb.crouch), action: 'Agachar / Deslizar' },
    { keys: `${formatInputCode(kb.leanLeft)} / ${formatInputCode(kb.leanRight)}`, action: 'Inclinar Esq. / Dir.' },
    {
      keys: `${formatInputCode(kb.weaponPrimary)} / ${formatInputCode(kb.weaponSecondary)} / ${formatInputCode(kb.weaponTertiary)} / ${formatInputCode(kb.weaponQuaternary)} / ${formatInputCode(kb.weaponQuinary)} / ${formatInputCode(kb.reload)}`,
      action: 'AK-74 / Glock 19 / M24 Sniper / Remington 870 / .38 Special / Recarregar',
    },
    { keys: formatInputCode(kb.pressCheck), action: 'Mostrar Arma (Toque) / Ferrolho (Segurar)' },
    { keys: formatInputCode(kb.jump), action: 'Pular' },
    { keys: formatInputCode(kb.flashlight), action: 'Ligar Lanterna / Laser' },
    { keys: formatInputCode(kb.switchTacticalMode), action: 'Trocar Lanterna / Laser' },
    { keys: 'Esc', action: 'Abrir Tablet' },
  ];

  const bindings = optics.touchControls ? TOUCH_BINDINGS : dynamicKeySummary;

  const avgHudScale =
    (controls.hudLayout.touchTopBar.scale +
      controls.hudLayout.touchJoystick.scale +
      controls.hudLayout.touchFire.scale) /
    3;
  const avgHudOpacity =
    (controls.hudLayout.touchTopBar.opacity +
      controls.hudLayout.touchJoystick.opacity +
      controls.hudLayout.touchFire.opacity) /
    3;

  const applyGlobalHudPatch = (patch: { scale?: number; opacity?: number }) => {
    const next = { ...controls.hudLayout };
    (Object.keys(next) as HudElementId[]).forEach((id) => {
      next[id] = {
        ...next[id],
        ...patch,
      };
    });
    onChangeControls({ ...controls, hudLayout: next });
  };

  const hpPct = Math.max(0, Math.min(100, Math.round(telemetry.playerHp)));
  const weaponLabel =
    optics.selectedWeapon === 'ak'
      ? 'AK-74'
      : optics.selectedWeapon === 'sniper'
        ? 'M24 SNIPER'
        : optics.selectedWeapon === 'shotgun'
          ? 'REMINGTON 870'
          : optics.selectedWeapon === 'revolver'
            ? '.38 SPECIAL'
            : 'GLOCK 19';
  const headingStr = String(Math.round(((telemetry.headingDeg % 360) + 360) % 360)).padStart(3, '0');

  return (
    <div
      ref={stageHostRef}
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none"
    >
      <div
        ref={tabletScreenRef}
        onPointerMove={handleTabletPointerMove}
        onPointerDownCapture={handleTabletPointerDownCapture}
        onPointerLeave={handleTabletPointerLeave}
        style={{
          width: TABLET_LOGICAL_WIDTH,
          height: TABLET_LOGICAL_HEIGHT,
          transformOrigin: '0 0',
          opacity: 0,
          pointerEvents: 'none',
        }}
        className="absolute top-0 left-0 flex flex-col overflow-hidden rounded-[8px] bg-[#070a0f]/95 border border-cyan-300/20 text-zinc-100 shadow-[inset_0_0_26px_rgba(34,211,238,0.08)]"
      >
        {/* Rugged Tactical Tablet Top Mini-HUD ("hudzinho") + Quick Controls + Tabs */}
        <div className="shrink-0 bg-[#0b1018]/96 border-b border-white/10">
          {/* Compact Integrated Tactical Status Strip */}
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-white/8 bg-black/45">
            <div className="flex items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider text-zinc-100 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                TAC-TAB // S09
              </span>

              {/* Integrated Live Operator Mini-HUD */}
              <div className="flex items-center gap-1.5 font-mono text-[10px]">
                <div className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-white/5 border border-white/10">
                  <span
                    className={
                      telemetry.trainingMaxHp && telemetry.trainingMaxHp >= 999999
                        ? 'text-emerald-300 font-semibold'
                        : hpPct <= 35
                          ? 'text-red-400 font-semibold'
                          : 'text-emerald-300 font-semibold'
                    }
                  >
                    HP{' '}
                    {telemetry.trainingMaxHp && telemetry.trainingMaxHp >= 999999
                      ? '∞'
                      : Math.round(telemetry.playerHp)}
                  </span>
                  <div className="w-8 h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full ${hpPct <= 35 ? 'bg-red-500' : 'bg-emerald-400'}`}
                      style={{
                        width: `${
                          telemetry.trainingMaxHp && telemetry.trainingMaxHp >= 999999
                            ? 100
                            : hpPct
                        }%`,
                      }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      'selectedWeapon',
                      optics.selectedWeapon === 'ak'
                        ? 'glock'
                        : optics.selectedWeapon === 'glock'
                          ? 'sniper'
                          : optics.selectedWeapon === 'sniper'
                            ? 'shotgun'
                            : optics.selectedWeapon === 'shotgun'
                              ? 'revolver'
                              : 'ak'
                    )
                  }
                  title="Trocar Arma"
                  className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-white/6 hover:bg-white/12 border border-white/10 text-zinc-100 cursor-pointer whitespace-nowrap"
                >
                  <WeaponProfileImage
                    weaponId={optics.selectedWeapon}
                    className="w-8 h-3.5 rounded-sm bg-[#0b0f17] shrink-0"
                  />
                  <span className="text-amber-300 font-semibold">{weaponLabel}</span>
                  <span className="text-zinc-300 tabular-nums">
                    {telemetry.ammo}/{telemetry.maxAmmo}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    updateField(
                      'tacticalDevice',
                      optics.tacticalDevice === 'flashlight' ? 'laser' : 'flashlight'
                    )
                  }
                  title="Alternar Lanterna / Laser"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border cursor-pointer whitespace-nowrap ${
                    optics.tacticalDevice === 'laser'
                      ? 'bg-red-500/20 border-red-400/50 text-red-300'
                      : 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      optics.tacticalDevice === 'laser' ? 'bg-red-500' : 'bg-amber-300'
                    }`}
                  />
                  {optics.tacticalDevice === 'laser' ? 'LASER' : 'LUZ'}
                </button>

                <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300 tabular-nums whitespace-nowrap">
                  {headingStr}° ·{' '}
                  {gameMode === 'multiplayer'
                    ? 'DEATHMATCH'
                    : gameMode === 'training'
                      ? 'ESTANDE DE TREINO'
                      : `${telemetry.enemiesRemaining} HOSTIS`}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={screenMode === 'fullscreen' ? 'Sair da Tela Cheia' : 'Abrir Tela Cheia'}
                title={screenMode === 'fullscreen' ? 'Normal' : 'Tela Cheia'}
                className={`inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  screenMode === 'fullscreen'
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                    : 'text-zinc-200 bg-white/6 hover:bg-white/12 border-white/10'
                }`}
              >
                {screenMode === 'fullscreen' ? (
                  <Minimize className="w-3 h-3" />
                ) : (
                  <Maximize className="w-3 h-3" />
                )}
              </button>

              {onReturnToLobby && (
                <button
                  type="button"
                  onClick={onReturnToLobby}
                  title="Voltar ao Lobby Seguro"
                  className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-medium text-zinc-200 bg-white/6 hover:bg-white/12 border border-white/10 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Shield className="w-3 h-3" />
                  Lobby
                </button>
              )}

              {gameMode !== 'multiplayer' && (
                <button
                  type="button"
                  onClick={onResetPosition}
                  title="Reiniciar Missão"
                  className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-medium text-zinc-200 bg-white/6 hover:bg-white/12 border border-white/10 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}

              <button
                type="button"
                onClick={onEnterView}
                className="inline-flex items-center justify-center gap-1 px-2.5 py-1 text-[10px] font-bold tracking-wide text-zinc-950 bg-amber-400 hover:bg-amber-300 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                ENTRAR BODYCAM
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('optics')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'optics'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Sliders className="w-3 h-3" />
              Geral &amp; Gráficos
            </button>

            {gameMode === 'training' && trainingConfig && onChangeTrainingConfig && (
              <button
                type="button"
                onClick={() => setActiveTab('training')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'training'
                    ? 'bg-sky-400 text-zinc-950 font-semibold'
                    : 'bg-white/5 text-sky-300 hover:bg-white/10'
                }`}
              >
                <Target className="w-3 h-3" />
                Treino
              </button>
            )}

            <button
              type="button"
              onClick={() => setActiveTab('kbm')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'kbm'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Keyboard className="w-3 h-3" />
              Teclado, Mouse &amp; Sensibilidade
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('gamepad')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'gamepad'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Gamepad2 className="w-3 h-3" />
              Controle USB
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('hud')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'hud'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              HUD
            </button>
          </div>
        </div>

        {/* Scrollable Tablet Viewport */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
          {/* TRAINING CONFIG TAB */}
          {activeTab === 'training' && gameMode === 'training' && trainingConfig && onChangeTrainingConfig && (
            <div className="p-3.5 max-w-2xl mx-auto">
              <TrainingConfigPanel
                config={trainingConfig}
                onChange={onChangeTrainingConfig}
                compact
                onResetRange={onResetTrainingRange}
              />
            </div>
          )}
          {/* TAB 1: OPTICS & WORLD */}
          {activeTab === 'optics' && (
            <div className="grid grid-cols-12 divide-x divide-white/10">
              {/* Left Column: Weapon Selector, Tactical Device, Bindings & Lighting */}
              <div className="col-span-5 p-3 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-1.5 mb-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <Shield className="w-3.5 h-3.5 text-amber-400" />
                      <span>Arma Principal</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                      <span>
                        {soldierLoadState === 'loading'
                          ? 'Carregando...'
                          : soldierLoadState === 'ready'
                            ? '3D OK'
                            : 'Erro'}
                      </span>
                      {soldierLoadState === 'error' && onRetryModels && (
                        <button
                          type="button"
                          onClick={onRetryModels}
                          className="px-1.5 py-0.5 rounded bg-amber-400/20 border border-amber-400/40 text-amber-300 hover:bg-amber-400/30 cursor-pointer"
                        >
                          Recarregar
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {WEAPON_PROFILES.map((wp) => {
                      const active = optics.selectedWeapon === wp.id;
                      return (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() => updateField('selectedWeapon', wp.id)}
                          className={`rounded-md border overflow-hidden text-left transition-colors cursor-pointer flex flex-col ${
                            active
                              ? 'bg-amber-400/18 text-amber-200 border-amber-400'
                              : 'bg-[#0b1018] text-zinc-300 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="w-full bg-[#0b0f17] px-1.5 pt-1.5 pb-1 border-b border-white/8">
                            <WeaponProfileImage
                              weaponId={wp.id}
                              className="w-full h-10 rounded-sm"
                            />
                          </div>
                          <div className="px-2 py-1 flex items-center justify-between gap-1 font-mono text-[10px] font-semibold">
                            <span className="truncate">{wp.name}</span>
                            <span
                              className={`text-[9px] font-normal ${
                                active ? 'text-amber-300/90' : 'text-zinc-400'
                              }`}
                            >
                              {wp.caliber}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 pt-2.5 border-t border-white/10">
                    <div className="flex items-center justify-between text-[11px] font-medium text-zinc-300 mb-1.5">
                      <span>Acessório Tático</span>
                      <span className="font-mono text-[10px] text-zinc-400">
                        {optics.tacticalDevice === 'laser' ? 'Laser Vermelho' : 'Lanterna Tática'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateField('tacticalDevice', 'flashlight')}
                        className={`min-h-[34px] px-2 py-1.5 rounded-md border text-[11px] font-mono font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          optics.tacticalDevice === 'flashlight'
                            ? 'bg-amber-400 text-zinc-950 border-amber-300'
                            : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        <Flashlight className="w-3 h-3" />
                        Lanterna
                      </button>
                      <button
                        type="button"
                        onClick={() => updateField('tacticalDevice', 'laser')}
                        className={`min-h-[34px] px-2 py-1.5 rounded-md border text-[11px] font-mono font-semibold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          optics.tacticalDevice === 'laser'
                            ? 'bg-red-500 text-white border-red-400'
                            : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            optics.tacticalDevice === 'laser'
                              ? 'bg-white shadow-[0_0_6px_#fff]'
                              : 'bg-red-500'
                          }`}
                        />
                        Laser
                      </button>
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-white/10">
                  <div className="flex items-center justify-between mb-1.5">
                    <h2 className="text-[11px] font-semibold text-zinc-200">
                      {optics.touchControls ? 'Controles Touch' : 'Teclas Configuradas'}
                    </h2>
                    {!optics.touchControls && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('kbm')}
                        className="text-[10px] text-amber-400 hover:text-amber-300 cursor-pointer"
                      >
                        Editar teclas
                      </button>
                    )}
                  </div>
                  <dl className="space-y-1 text-[10px]">
                    {bindings.map((item) => (
                      <div key={item.action} className="flex items-center justify-between gap-2">
                        <dt className="text-zinc-400 truncate">{item.action}</dt>
                        <dd className="font-mono text-[10px] text-zinc-100 bg-white/6 border border-white/10 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
                          {item.keys}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="pt-2.5 border-t border-white/10">
                  <div className="text-[11px] font-semibold text-zinc-200 mb-1.5">
                    Iluminação do Campo
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-0.5 bg-white/5 rounded-md border border-white/8">
                    {(
                      [
                        { id: 'overcast', label: 'Overcast' },
                        { id: 'dusk', label: 'Dusk' },
                        { id: 'night', label: 'Night Ops' },
                      ] as Array<{ id: LightingPreset; label: string }>
                    ).map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => updateField('lightingPreset', preset.id)}
                        className={`min-h-[32px] py-1 px-1 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          optics.lightingPreset === preset.id
                            ? 'bg-amber-400 text-zinc-950 font-semibold'
                            : 'text-zinc-300 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Column: Mobile Touch Sensitivity & Graphics / Screen Mode */}
              <div className="col-span-7 p-3 space-y-3.5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                      <span>Sensibilidade Mobile (Touch)</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const def = createDefaultSensitivityConfig();
                        onChangeControls({
                          ...controls,
                          sensitivity: {
                            ...controls.sensitivity,
                            touchNormal: def.touchNormal,
                            touchAds: def.touchAds,
                          },
                        });
                      }}
                      className="px-1.5 py-0.5 text-[10px] font-medium text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer"
                    >
                      Padrão
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 bg-white/[0.03] border border-white/10 rounded-lg p-2.5">
                    <div>
                      <div className="flex justify-between text-[10px] mb-1.5">
                        <span className="text-zinc-200 font-medium">Mobile — Normal</span>
                        <span className="font-mono tabular-nums text-amber-300 font-semibold">
                          {controls.sensitivity.touchNormal.toFixed(2)}×
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="Diminuir sensibilidade mobile normal"
                          onClick={() =>
                            updateSensitivity(
                              'touchNormal',
                              Number(Math.max(0.15, controls.sensitivity.touchNormal - 0.1).toFixed(2))
                            )
                          }
                          className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                        >
                          −
                        </button>
                        <input
                          type="range"
                          min={0.15}
                          max={4.0}
                          step={0.05}
                          value={controls.sensitivity.touchNormal}
                          onChange={(e) => updateSensitivity('touchNormal', Number(e.target.value))}
                          className="optics-slider w-full"
                        />
                        <button
                          type="button"
                          aria-label="Aumentar sensibilidade mobile normal"
                          onClick={() =>
                            updateSensitivity(
                              'touchNormal',
                              Number(Math.min(4.0, controls.sensitivity.touchNormal + 0.1).toFixed(2))
                            )
                          }
                          className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-[10px] mb-1.5">
                        <span className="inline-flex items-center gap-1 text-zinc-200 font-medium">
                          <Crosshair className="w-3 h-3 text-amber-400" />
                          Mobile — Mira (ADS)
                        </span>
                        <span className="font-mono tabular-nums text-amber-300 font-semibold">
                          {controls.sensitivity.touchAds.toFixed(2)}×
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label="Diminuir sensibilidade mobile mira aberta"
                          onClick={() =>
                            updateSensitivity(
                              'touchAds',
                              Number(Math.max(0.1, controls.sensitivity.touchAds - 0.1).toFixed(2))
                            )
                          }
                          className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                        >
                          −
                        </button>
                        <input
                          type="range"
                          min={0.1}
                          max={4.0}
                          step={0.05}
                          value={controls.sensitivity.touchAds}
                          onChange={(e) => updateSensitivity('touchAds', Number(e.target.value))}
                          className="optics-slider w-full"
                        />
                        <button
                          type="button"
                          aria-label="Aumentar sensibilidade mobile mira aberta"
                          onClick={() =>
                            updateSensitivity(
                              'touchAds',
                              Number(Math.min(4.0, controls.sensitivity.touchAds + 0.1).toFixed(2))
                            )
                          }
                          className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-white/10 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const isPerfActive = optics.graphicsQuality === 'performance';
                      if (isPerfActive) {
                        onChangeOptics({
                          ...optics,
                          graphicsQuality: optics.touchControls ? 'medium' : 'low',
                          shadowQuality: 'low',
                        });
                      } else {
                        onChangeOptics({
                          ...optics,
                          graphicsQuality: 'performance',
                          shadowQuality: 'off',
                        });
                      }
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                      optics.graphicsQuality === 'performance'
                        ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-100'
                        : 'bg-white/[0.04] border-white/10 text-zinc-200 hover:bg-white/[0.08]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                        <Zap
                          className={`w-3.5 h-3.5 shrink-0 ${
                            optics.graphicsQuality === 'performance'
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }`}
                        />
                        <span className="truncate">Modo Desempenho (Redmi Note 11 / Celular Fraco)</span>
                      </div>
                      <p className="text-[9.5px] text-zinc-400 leading-tight mt-0.5">
                        Otimiza GPU, luzes e efeitos para rodar liso. Mantém sua resolução atual.
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded font-mono text-[10px] font-semibold ${
                        optics.graphicsQuality === 'performance'
                          ? 'bg-emerald-400 text-zinc-950'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {optics.graphicsQuality === 'performance' ? 'ATIVO' : 'OFF'}
                    </span>
                  </button>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
                        <Monitor className="w-3 h-3 text-amber-400" />
                        Resolução de Renderização
                      </span>
                      <span className="font-mono tabular-nums text-[10px] text-zinc-400">
                        {formatTargetResolution(optics.resolutionPreset)} · manual
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-0.5 bg-white/5 rounded-md border border-white/8">
                      {RESOLUTION_OPTIONS.map((opt) => {
                        const active = optics.resolutionPreset === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateField('resolutionPreset', opt.id)}
                            className={`min-h-[28px] py-1 px-1 text-[10px] font-mono rounded transition-colors cursor-pointer ${
                              active
                                ? 'bg-amber-400 text-zinc-950 font-semibold'
                                : 'text-zinc-300 hover:text-white hover:bg-white/5'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
                        <Sparkles className="w-3 h-3 text-amber-400" />
                        Qualidade Gráfica
                      </span>
                      <span
                        className={`font-mono text-[10px] ${
                          optics.graphicsQuality === 'performance'
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                        }`}
                      >
                        {GRAPHICS_OPTIONS.find((g) => g.id === optics.graphicsQuality)?.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-0.5 bg-white/5 rounded-md border border-white/8">
                      {GRAPHICS_OPTIONS.map((opt) => {
                        const active = optics.graphicsQuality === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              if (opt.id === 'performance') {
                                onChangeOptics({
                                  ...optics,
                                  graphicsQuality: 'performance',
                                  shadowQuality: 'off',
                                });
                              } else {
                                updateField('graphicsQuality', opt.id);
                              }
                            }}
                            className={`min-h-[28px] py-1 px-1 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? opt.id === 'dlss5' || opt.id === 'performance'
                                  ? 'bg-emerald-400 text-zinc-950 font-semibold'
                                  : 'bg-amber-400 text-zinc-950 font-semibold'
                                : 'text-zinc-300 hover:text-white hover:bg-white/5'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1 text-[10px] text-zinc-400 leading-tight">
                      {GRAPHICS_OPTIONS.find((g) => g.id === optics.graphicsQuality)?.desc}
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
                        <Sun className="w-3 h-3 text-amber-400" />
                        Sombras Dinâmicas
                      </span>
                      <span className="font-mono text-[10px] text-amber-300">
                        {SHADOW_OPTIONS.find((s) => s.id === optics.shadowQuality)?.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-0.5 bg-white/5 rounded-md border border-white/8">
                      {SHADOW_OPTIONS.map((opt) => {
                        const active = optics.shadowQuality === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateField('shadowQuality', opt.id)}
                            className={`min-h-[28px] py-1 px-1 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? 'bg-amber-400 text-zinc-950 font-semibold'
                                : 'text-zinc-300 hover:text-white hover:bg-white/5'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
                        <Maximize className="w-3 h-3 text-amber-400" />
                        Modo de Tela
                      </span>
                      <span className="font-mono text-[10px] text-amber-300">
                        {screenMode === 'fullscreen'
                          ? 'Tela Cheia'
                          : screenMode === 'square'
                            ? 'Quadrado (1:1)'
                            : 'Normal'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-0.5 bg-white/5 rounded-md border border-white/8">
                      {(
                        [
                          { id: 'normal', label: 'Normal', icon: 'monitor' },
                          { id: 'square', label: 'Quadrado', icon: 'square' },
                          { id: 'fullscreen', label: 'Tela Cheia', icon: 'max' },
                        ] as const
                      ).map((opt) => {
                        const active = screenMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => onChangeScreenMode(opt.id)}
                            className={`min-h-[30px] py-1 px-1.5 inline-flex items-center justify-center gap-1 text-[10px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? 'bg-amber-400 text-zinc-950 font-semibold'
                                : 'text-zinc-300 hover:text-white hover:bg-white/5'
                            }`}
                          >
                            {opt.icon === 'monitor' && <Monitor className="w-3 h-3 shrink-0" />}
                            {opt.icon === 'square' && <Square className="w-3 h-3 shrink-0" />}
                            {opt.icon === 'max' && <Maximize className="w-3 h-3 shrink-0" />}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-white/10 grid grid-cols-4 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateField('touchControls', !optics.touchControls)}
                    className={`flex items-center justify-center gap-1 px-2 py-2 min-h-[34px] text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      optics.touchControls
                        ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                        : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    <Gamepad2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">Touch: {optics.touchControls ? 'On' : 'Off'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateField('irNightMode', !optics.irNightMode)}
                    className={`flex items-center justify-center gap-1 px-2 py-2 min-h-[34px] text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      optics.irNightMode
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    <Flashlight className="w-3 h-3 shrink-0" />
                    <span className="truncate">IR: {optics.irNightMode ? 'On' : 'Off'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateField('showReticle', !optics.showReticle)}
                    className={`flex items-center justify-center gap-1 px-2 py-2 min-h-[34px] text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      optics.showReticle
                        ? 'bg-white/12 border-white/25 text-white'
                        : 'bg-white/5 border-white/10 text-zinc-400 hover:bg-white/10'
                    }`}
                  >
                    <span className="truncate">Dot: {optics.showReticle ? 'On' : 'Off'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => updateField('audioEnabled', !optics.audioEnabled)}
                    className={`flex items-center justify-center gap-1 px-2 py-2 min-h-[34px] text-[10px] font-medium rounded-md border transition-colors cursor-pointer ${
                      optics.audioEnabled
                        ? 'bg-white/12 border-white/20 text-white'
                        : 'bg-white/5 border-white/10 text-zinc-400 hover:bg-white/10'
                    }`}
                  >
                    {optics.audioEnabled ? (
                      <Volume2 className="w-3 h-3 shrink-0" />
                    ) : (
                      <VolumeX className="w-3 h-3 shrink-0" />
                    )}
                    <span className="truncate">Audio: {optics.audioEnabled ? 'On' : 'Off'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: KEYBOARD, MOUSE & SENSITIVITY */}
          {activeTab === 'kbm' && (
            <div className="p-3.5 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Mouse className="w-3.5 h-3.5 text-amber-400" />
                    <span>Sensibilidade Normal &amp; Mira Aberta (ADS)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeControls({
                        ...controls,
                        sensitivity: createDefaultSensitivityConfig(),
                      })
                    }
                    className="text-[11px] text-zinc-400 hover:text-amber-400 cursor-pointer"
                  >
                    Restaurar Sensibilidade
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 bg-white/[0.03] border border-white/10 rounded-lg p-3">
                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-zinc-200 font-medium">Mouse — Normal</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {controls.sensitivity.mouseNormal.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      value={controls.sensitivity.mouseNormal}
                      onChange={(e) => updateSensitivity('mouseNormal', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="inline-flex items-center gap-1 text-zinc-200 font-medium">
                        <Crosshair className="w-3 h-3 text-amber-400" />
                        Mouse — Mira (ADS)
                      </span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {controls.sensitivity.mouseAds.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={3.0}
                      step={0.05}
                      value={controls.sensitivity.mouseAds}
                      onChange={(e) => updateSensitivity('mouseAds', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>

                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="text-zinc-200 font-medium">Touch — Normal</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {controls.sensitivity.touchNormal.toFixed(2)}×
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Diminuir sensibilidade touch normal"
                        onClick={() =>
                          updateSensitivity(
                            'touchNormal',
                            Number(Math.max(0.15, controls.sensitivity.touchNormal - 0.1).toFixed(2))
                          )
                        }
                        className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                      >
                        −
                      </button>
                      <input
                        type="range"
                        min={0.15}
                        max={4.0}
                        step={0.05}
                        value={controls.sensitivity.touchNormal}
                        onChange={(e) => updateSensitivity('touchNormal', Number(e.target.value))}
                        className="optics-slider w-full"
                      />
                      <button
                        type="button"
                        aria-label="Aumentar sensibilidade touch normal"
                        onClick={() =>
                          updateSensitivity(
                            'touchNormal',
                            Number(Math.min(4.0, controls.sensitivity.touchNormal + 0.1).toFixed(2))
                          )
                        }
                        className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] mb-1">
                      <span className="inline-flex items-center gap-1 text-zinc-200 font-medium">
                        <Crosshair className="w-3 h-3 text-amber-400" />
                        Touch — Mira (ADS)
                      </span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {controls.sensitivity.touchAds.toFixed(2)}×
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Diminuir sensibilidade touch mira aberta"
                        onClick={() =>
                          updateSensitivity(
                            'touchAds',
                            Number(Math.max(0.1, controls.sensitivity.touchAds - 0.1).toFixed(2))
                          )
                        }
                        className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                      >
                        −
                      </button>
                      <input
                        type="range"
                        min={0.1}
                        max={4.0}
                        step={0.05}
                        value={controls.sensitivity.touchAds}
                        onChange={(e) => updateSensitivity('touchAds', Number(e.target.value))}
                        className="optics-slider w-full"
                      />
                      <button
                        type="button"
                        aria-label="Aumentar sensibilidade touch mira aberta"
                        onClick={() =>
                          updateSensitivity(
                            'touchAds',
                            Number(Math.min(4.0, controls.sensitivity.touchAds + 0.1).toFixed(2))
                          )
                        }
                        className="w-6 h-6 shrink-0 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-100 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Keyboard className="w-3.5 h-3.5 text-amber-400" />
                    <span>Mapeamento de Teclado &amp; Mouse</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeControls({
                        ...controls,
                        keyBindings: createDefaultKeyBindings(),
                      })
                    }
                    className="text-[11px] text-zinc-400 hover:text-amber-400 cursor-pointer"
                  >
                    Restaurar Padrão
                  </button>
                </div>

                <p className="text-[10px] text-zinc-400 mb-2">
                  Clique em qualquer botão e pressione a tecla ou botão do mouse desejado (ESC cancela).
                </p>

                <div className="grid grid-cols-2 gap-1.5">
                  {KEY_ACTION_ITEMS.map(({ action, label }) => {
                    const isListening = listeningKeyAction === action;
                    return (
                      <div
                        key={action}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-white/[0.03] border border-white/10"
                      >
                        <span className="text-[11px] text-zinc-200 truncate">{label}</span>
                        <button
                          type="button"
                          onClick={() => setListeningKeyAction(isListening ? null : action)}
                          className={`min-w-[104px] px-2 py-1 rounded border font-mono text-[10px] transition-colors cursor-pointer ${
                            isListening
                              ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold animate-pulse'
                              : 'bg-black/60 text-zinc-100 border-white/15 hover:border-amber-400/60'
                          }`}
                        >
                          {isListening ? 'Pressione tecla...' : formatInputCode(controls.keyBindings[action])}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: USB GAMEPAD */}
          {activeTab === 'gamepad' && (
            <div className="p-3.5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-white/[0.04] border border-white/10">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 shrink-0 rounded-md border flex items-center justify-center ${
                      gamepadStatus.connected
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                        : 'bg-white/5 border-white/10 text-zinc-400'
                    }`}
                  >
                    <Gamepad2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-white">
                      {gamepadStatus.connected
                        ? `${gamepadStatus.availablePads.length} Controle(s) USB Conectado(s)`
                        : 'Nenhum Controle USB Detectado'}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-400 max-w-xs truncate">
                      {gamepadStatus.connected
                        ? `Porta #${gamepadStatus.activePadIndex}: ${gamepadStatus.activePadId}`
                        : 'Conecte o controle USB e aperte qualquer botão.'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {gamepadStatus.availablePads.length > 0 && (
                    <select
                      aria-label="Porta do Controle USB"
                      value={controls.gamepadIndex === null ? 'auto' : String(controls.gamepadIndex)}
                      onChange={(e) => {
                        const val = e.target.value;
                        onChangeControls({
                          ...controls,
                          gamepadIndex: val === 'auto' ? null : Number(val),
                        });
                      }}
                      className="px-2 py-1 rounded-md bg-black/70 border border-white/15 text-[10px] font-mono text-zinc-200 cursor-pointer max-w-[165px]"
                    >
                      <option value="auto">Porta: Automático</option>
                      {gamepadStatus.availablePads.map((p) => (
                        <option key={p.index} value={String(p.index)}>
                          #{p.index}: {p.id.slice(0, 18)}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      onChangeControls({
                        ...controls,
                        gamepadEnabled: !controls.gamepadEnabled,
                      })
                    }
                    className={`px-2.5 py-1 rounded-md border text-[10px] font-semibold transition-colors cursor-pointer ${
                      controls.gamepadEnabled
                        ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                        : 'bg-white/5 border-white/10 text-zinc-400'
                    }`}
                  >
                    USB: {controls.gamepadEnabled ? 'On' : 'Off'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeControls({
                        ...controls,
                        gamepadBindings: createPs2GamepadBindings(),
                      })
                    }
                    className="px-2.5 py-1 rounded-md bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-[10px] font-medium text-amber-200 cursor-pointer"
                  >
                    Preset: PS2 USB
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeControls({
                        ...controls,
                        gamepadBindings: createDefaultGamepadBindings(),
                      })
                    }
                    className="px-2.5 py-1 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[10px] font-medium text-zinc-200 cursor-pointer"
                  >
                    Preset: Xbox / XInput
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const b = controls.gamepadBindings;
                    onChangeControls({
                      ...controls,
                      gamepadBindings: {
                        ...b,
                        moveForward: b.lookUp,
                        moveBackward: b.lookDown,
                        moveLeft: b.lookLeft,
                        moveRight: b.lookRight,
                        lookUp: b.moveForward,
                        lookDown: b.moveBackward,
                        lookLeft: b.moveLeft,
                        lookRight: b.moveRight,
                      },
                    });
                  }}
                  className="px-2.5 py-1 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[10px] text-zinc-200 cursor-pointer"
                >
                  Inverter Analógicos
                </button>
              </div>

              {gamepadStatus.connected && (
                <div className="p-2.5 rounded-lg bg-black/45 border border-white/10 space-y-2 text-[10px] font-mono">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-zinc-300 font-semibold">
                      Diagnóstico (#{gamepadStatus.activePadIndex})
                    </span>
                    <div className="text-amber-300 truncate max-w-full">
                      Botões:{' '}
                      {gamepadStatus.pressedButtons.length > 0
                        ? gamepadStatus.pressedButtons.map(formatGamepadButton).join(', ')
                        : 'Nenhum'}
                    </div>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {gamepadStatus.axes.map((val, idx) => {
                      const isHatNeutral = Math.abs(val) > 1.2;
                      const clamped = Math.max(-1, Math.min(1, isHatNeutral ? 0 : val));
                      const pct = clamped * 50;
                      return (
                        <div
                          key={idx}
                          className="px-2 py-1 rounded bg-white/[0.04] border border-white/10"
                        >
                          <div className="flex justify-between text-[9px] text-zinc-400 mb-0.5">
                            <span>Eixo {idx}</span>
                            <span
                              className={
                                !isHatNeutral && Math.abs(val) > 0.25
                                  ? 'text-amber-300'
                                  : 'text-zinc-400'
                              }
                            >
                              {isHatNeutral ? 'POV' : val.toFixed(2)}
                            </span>
                          </div>
                          <div className="relative h-1 w-full bg-white/10 rounded-full overflow-hidden">
                            <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/25" />
                            <div
                              className="absolute top-0 bottom-0 bg-amber-400"
                              style={{
                                left: pct >= 0 ? '50%' : `${50 + pct}%`,
                                width: `${Math.abs(pct)}%`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="text-xs font-semibold text-zinc-200 mb-1">
                  1. Direções de Movimento
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {GAMEPAD_MOVE_ITEMS.map(({ action, label, prompt }) => {
                    const isListening = listeningGamepadAction === action;
                    const binding = controls.gamepadBindings[action];
                    const isActiveNow = Boolean(gamepadStatus.activeActions[action]);
                    return (
                      <div
                        key={action}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border transition-colors ${
                          isActiveNow
                            ? 'bg-emerald-500/12 border-emerald-400/50'
                            : 'bg-white/[0.03] border-white/10'
                        }`}
                      >
                        <span className="text-[11px] text-zinc-100 truncate">{label}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startListeningGamepadAction(action)}
                            className={`min-w-[106px] px-2 py-1 rounded border font-mono text-[10px] transition-colors cursor-pointer ${
                              isListening
                                ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold animate-pulse'
                                : isActiveNow
                                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                                  : 'bg-black/60 text-zinc-100 border-white/15 hover:border-amber-400/60'
                            }`}
                          >
                            {isListening ? prompt : formatGamepadBinding(binding)}
                          </button>
                          {binding.kind !== 'none' && (
                            <button
                              type="button"
                              onClick={() =>
                                onChangeControls({
                                  ...controls,
                                  gamepadBindings: {
                                    ...controls.gamepadBindings,
                                    [action]: { kind: 'none' },
                                  },
                                })
                              }
                              aria-label={`Limpar ${label}`}
                              className="px-1.5 py-1 rounded bg-white/5 hover:bg-red-500/20 border border-white/10 text-[10px] text-zinc-400 hover:text-red-300 cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <div className="text-xs font-semibold text-zinc-200">
                    2. Direções da Câmera (Olhar)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const b = controls.gamepadBindings;
                        onChangeControls({
                          ...controls,
                          gamepadBindings: {
                            ...b,
                            lookUp: b.lookDown,
                            lookDown: b.lookUp,
                          },
                        });
                      }}
                      className="px-2 py-0.5 rounded bg-white/6 hover:bg-white/12 border border-white/10 text-[10px] text-zinc-200 cursor-pointer"
                    >
                      Inverter Cima ↔ Baixo
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const b = controls.gamepadBindings;
                        onChangeControls({
                          ...controls,
                          gamepadBindings: {
                            ...b,
                            lookLeft: b.lookRight,
                            lookRight: b.lookLeft,
                          },
                        });
                      }}
                      className="px-2 py-0.5 rounded bg-white/6 hover:bg-white/12 border border-white/10 text-[10px] text-zinc-200 cursor-pointer"
                    >
                      Inverter Esq ↔ Dir
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {GAMEPAD_LOOK_ITEMS.map(({ action, label, prompt }) => {
                    const isListening = listeningGamepadAction === action;
                    const binding = controls.gamepadBindings[action];
                    const isActiveNow = Boolean(gamepadStatus.activeActions[action]);
                    return (
                      <div
                        key={action}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border transition-colors ${
                          isActiveNow
                            ? 'bg-emerald-500/12 border-emerald-400/50'
                            : 'bg-white/[0.03] border-white/10'
                        }`}
                      >
                        <span className="text-[11px] text-zinc-100 truncate">{label}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startListeningGamepadAction(action)}
                            className={`min-w-[106px] px-2 py-1 rounded border font-mono text-[10px] transition-colors cursor-pointer ${
                              isListening
                                ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold animate-pulse'
                                : isActiveNow
                                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                                  : 'bg-black/60 text-zinc-100 border-white/15 hover:border-amber-400/60'
                            }`}
                          >
                            {isListening ? prompt : formatGamepadBinding(binding)}
                          </button>
                          {binding.kind !== 'none' && (
                            <button
                              type="button"
                              onClick={() =>
                                onChangeControls({
                                  ...controls,
                                  gamepadBindings: {
                                    ...controls.gamepadBindings,
                                    [action]: { kind: 'none' },
                                  },
                                })
                              }
                              aria-label={`Limpar ${label}`}
                              className="px-1.5 py-1 rounded bg-white/5 hover:bg-red-500/20 border border-white/10 text-[10px] text-zinc-400 hover:text-red-300 cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="text-xs font-semibold text-zinc-200">
                    3. Botões de Ação
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeControls({
                        ...controls,
                        gamepadBindings: createDefaultGamepadBindings(),
                      })
                    }
                    className="text-[10px] text-zinc-400 hover:text-amber-400 cursor-pointer"
                  >
                    Restaurar Tudo
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {GAMEPAD_ACTION_ITEMS.map(({ action, label }) => {
                    const isListening = listeningGamepadAction === action;
                    const binding = controls.gamepadBindings[action];
                    const isActiveNow = Boolean(gamepadStatus.activeActions[action]);
                    return (
                      <div
                        key={action}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-md border transition-colors ${
                          isActiveNow
                            ? 'bg-emerald-500/12 border-emerald-400/50'
                            : 'bg-white/[0.03] border-white/10'
                        }`}
                      >
                        <span className="text-[11px] text-zinc-200 truncate">{label}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startListeningGamepadAction(action)}
                            className={`min-w-[100px] px-2 py-1 rounded border font-mono text-[10px] transition-colors cursor-pointer ${
                              isListening
                                ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold animate-pulse'
                                : isActiveNow
                                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                                  : 'bg-black/60 text-zinc-100 border-white/15 hover:border-amber-400/60'
                            }`}
                          >
                            {isListening ? 'Aperte...' : formatGamepadBinding(binding)}
                          </button>
                          {binding.kind !== 'none' && (
                            <button
                              type="button"
                              onClick={() =>
                                onChangeControls({
                                  ...controls,
                                  gamepadBindings: {
                                    ...controls.gamepadBindings,
                                    [action]: { kind: 'none' },
                                  },
                                })
                              }
                              aria-label={`Limpar ${label}`}
                              className="px-1.5 py-1 rounded bg-white/5 hover:bg-red-500/20 border border-white/10 text-[10px] text-zinc-400 hover:text-red-300 cursor-pointer"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2.5 bg-white/[0.03] border border-white/10 rounded-lg p-2.5">
                <label className="block">
                  <div className="flex justify-between text-[10px] mb-1">
                    <span className="text-zinc-200 font-medium">Normal</span>
                    <span className="font-mono tabular-nums text-amber-300">
                      {controls.sensitivity.gamepadNormal.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={3.0}
                    step={0.05}
                    value={controls.sensitivity.gamepadNormal}
                    onChange={(e) => updateSensitivity('gamepadNormal', Number(e.target.value))}
                    className="optics-slider w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[10px] mb-1">
                    <span className="text-zinc-200 font-medium">Mira (ADS)</span>
                    <span className="font-mono tabular-nums text-amber-300">
                      {controls.sensitivity.gamepadAds.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={3.0}
                    step={0.05}
                    value={controls.sensitivity.gamepadAds}
                    onChange={(e) => updateSensitivity('gamepadAds', Number(e.target.value))}
                    className="optics-slider w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[10px] mb-1">
                    <span className="text-zinc-300">Zona Morta</span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {Math.round(controls.sensitivity.gamepadDeadzone * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.04}
                    max={0.35}
                    step={0.01}
                    value={controls.sensitivity.gamepadDeadzone}
                    onChange={(e) => updateSensitivity('gamepadDeadzone', Number(e.target.value))}
                    className="optics-slider w-full"
                  />
                </label>

                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() =>
                      updateSensitivity('gamepadInvertY', !controls.sensitivity.gamepadInvertY)
                    }
                    className={`w-full py-1.5 px-2 rounded border text-[10px] font-medium cursor-pointer ${
                      controls.sensitivity.gamepadInvertY
                        ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                        : 'bg-white/5 border-white/15 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    Eixo Y: {controls.sensitivity.gamepadInvertY ? 'Inv' : 'Norm'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: HUD CUSTOMIZATION */}
          {activeTab === 'hud' && (
            <div className="p-3.5 space-y-3.5">
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-amber-400/8 border border-amber-400/30">
                <div>
                  <h2 className="text-xs font-semibold text-white">
                    Editor Visual de HUD (Arrastar, Tamanho &amp; Transparência)
                  </h2>
                  <p className="mt-0.5 text-[11px] text-zinc-300">
                    Arraste qualquer painel ou botão touch diretamente sobre a câmera tática.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenHudCustomizer}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Move className="w-3.5 h-3.5" />
                  Abrir Editor Visual
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-white/[0.03] border border-white/10 rounded-lg p-3">
                <label className="block">
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-zinc-200 font-medium">Tamanho Global do HUD</span>
                    <span className="font-mono tabular-nums text-amber-300">
                      {Math.round(avgHudScale * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.55}
                    max={1.65}
                    step={0.05}
                    value={Number(avgHudScale.toFixed(2))}
                    onChange={(e) => applyGlobalHudPatch({ scale: Number(e.target.value) })}
                    className="optics-slider w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-zinc-200 font-medium">Transparência Global do HUD</span>
                    <span className="font-mono tabular-nums text-amber-300">
                      {Math.round(avgHudOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.15}
                    max={1}
                    step={0.05}
                    value={Number(avgHudOpacity.toFixed(2))}
                    onChange={(e) => applyGlobalHudPatch({ opacity: Number(e.target.value) })}
                    className="optics-slider w-full"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => updateField('touchControls', !optics.touchControls)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                    optics.touchControls
                      ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                      : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Gamepad2 className="w-3.5 h-3.5" />
                  Botões Touch: {optics.touchControls ? 'Visíveis' : 'Ocultos'}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onChangeControls({
                      ...controls,
                      hudLayout: createDefaultHudLayout(),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[11px] text-zinc-200 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Resetar Posições &amp; Tamanhos
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Subtle Tactical Screen Glass Reflection, Scanlines & Fingertip Contact Feedback */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(125deg,rgba(255,255,255,0.06)_0%,transparent_36%,transparent_72%,rgba(34,211,238,0.03)_100%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07] bg-[repeating-linear-gradient(to_bottom,transparent_0px,transparent_2px,rgba(255,255,255,0.5)_3px)]"
        />
        <div
          ref={fingerRippleRef}
          aria-hidden="true"
          style={{ left: '50%', top: '50%', opacity: 0 }}
          className="pointer-events-none absolute w-7 h-7 rounded-full border border-amber-300/80 shadow-[0_0_14px_rgba(251,191,36,0.5)]"
        />
        <div
          ref={fingerDotRef}
          aria-hidden="true"
          style={{ left: '50%', top: '50%', opacity: 0 }}
          className="pointer-events-none absolute w-2.5 h-2.5 rounded-full bg-cyan-300/55 ring-2 ring-cyan-200/35 shadow-[0_0_10px_rgba(34,211,238,0.55)]"
        />
      </div>
    </div>
  );
}
