import {
  Crosshair,
  Flashlight,
  Gamepad2,
  Keyboard,
  LayoutGrid,
  Monitor,
  Mouse,
  Move,
  RotateCcw,
  Shield,
  Sliders,
  Smartphone,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
  type SensitivityConfig,
  type ShadowQuality,
} from '../types/bodycam';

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
  { id: 'low', label: 'Baixo', desc: 'Sem pós-nitidez, MSAA 1x e filtragem 1x para FPS máximo.' },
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
  { action: 'jump', label: 'Pular' },
  { action: 'leanLeft', label: 'Inclinar Esquerda' },
  { action: 'leanRight', label: 'Inclinar Direita' },
  { action: 'reload', label: 'Recarregar Arma' },
  { action: 'flashlight', label: 'Lanterna Tática' },
  { action: 'weaponPrimary', label: 'Arma Primária (AK-74)' },
  { action: 'weaponSecondary', label: 'Arma Secundária (Glock)' },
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

type PauseTab = 'optics' | 'kbm' | 'gamepad' | 'hud';

interface PauseOpticsOverlayProps {
  optics: OpticsConfig;
  controls: ControlSettings;
  soldierLoadState: 'loading' | 'ready' | 'error';
  onChangeOptics: (next: OpticsConfig) => void;
  onChangeControls: (next: ControlSettings) => void;
  onOpenHudCustomizer: () => void;
  onEnterView: () => void;
  onResetPosition: () => void;
  onRetryModels?: () => void;
}

const TOUCH_BINDINGS: Array<{ keys: string; action: string }> = [
  { keys: 'FIRE / AIM', action: 'Atirar / Alternar Mira' },
  { keys: 'Stick Esq.', action: 'Andar (Empurre acima p/ Correr)' },
  { keys: 'Tela Dir.', action: 'Arraste para Olhar' },
  { keys: 'Crouch', action: 'Agachar / Deslizar' },
  { keys: '< LEAN >', action: 'Inclinar Analógico' },
  { keys: 'AK / GLOCK', action: 'Trocar Arma' },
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

export function PauseOpticsOverlay({
  optics,
  controls,
  soldierLoadState,
  onChangeOptics,
  onChangeControls,
  onOpenHudCustomizer,
  onEnterView,
  onResetPosition,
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
          // 1. Check newly pressed button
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
            // 2. Check POV-Hat D-Pad axes (rest outside [-1.1, 1.1], e.g. ~3.29) OR normal/trigger axes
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
      keys: `${formatInputCode(kb.weaponPrimary)} / ${formatInputCode(kb.weaponSecondary)} / ${formatInputCode(kb.reload)}`,
      action: 'AK-74 / Glock 19 / Recarregar',
    },
    { keys: formatInputCode(kb.jump), action: 'Pular' },
    { keys: formatInputCode(kb.flashlight), action: 'Lanterna Tática' },
    { keys: 'Esc', action: 'Abrir Menu' },
  ];

  const bindings = optics.touchControls ? TOUCH_BINDINGS : dynamicKeySummary;

  const avgHudScale =
    (controls.hudLayout.topLeft.scale +
      controls.hudLayout.topRight.scale +
      controls.hudLayout.touchFire.scale) /
    3;
  const avgHudOpacity =
    (controls.hudLayout.topLeft.opacity +
      controls.hudLayout.topRight.opacity +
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

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-6">
      <div className="w-full max-w-4xl max-h-[92dvh] overflow-y-auto bg-zinc-950/92 border border-white/12 rounded-xl shadow-2xl text-zinc-100">
        {/* Top Action Header + Tab Switcher */}
        <div className="sticky top-0 z-10 bg-zinc-950/95 backdrop-blur-md border-b border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4">
            <div>
              <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-white">
                Frontline Trenches — Sector 09
              </h1>
              <p className="mt-0.5 text-xs sm:text-sm text-zinc-400">
                12 hostis posicionados em trincheiras, cráteres, túneis e ruínas avançadas.
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={onResetPosition}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[42px] text-xs sm:text-sm font-medium text-zinc-200 bg-white/6 hover:bg-white/12 border border-white/10 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Reset
              </button>
              <button
                type="button"
                onClick={onEnterView}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] text-xs sm:text-sm font-semibold text-zinc-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                Enter Bodycam View
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="px-4 sm:px-6 pb-3 flex items-center gap-1.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('optics')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'optics'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              Geral &amp; Gráficos
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('kbm')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'kbm'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              Teclado, Mouse &amp; Sensibilidade
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('gamepad')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'gamepad'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5" />
              Controle USB (Gamepad)
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('hud')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'hud'
                  ? 'bg-amber-400 text-zinc-950 font-semibold'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Customizar HUD
            </button>
          </div>
        </div>

        {/* TAB 1: OPTICS & WORLD */}
        {activeTab === 'optics' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
            {/* Left Column: Weapon Selector, Controls & Environment */}
            <div className="lg:col-span-5 p-4 sm:p-6 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                    <Shield className="w-4 h-4 text-amber-400" />
                    <span>Arma Principal</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
                    <span>
                      {soldierLoadState === 'loading'
                        ? 'Carregando 3D...'
                        : soldierLoadState === 'ready'
                          ? 'Modelos prontos'
                          : 'Erro ao carregar'}
                    </span>
                    {soldierLoadState === 'error' && onRetryModels && (
                      <button
                        type="button"
                        onClick={onRetryModels}
                        className="px-2 py-0.5 rounded bg-amber-400/20 border border-amber-400/40 text-amber-300 hover:bg-amber-400/30 cursor-pointer transition-colors"
                      >
                        Recarregar
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {WEAPON_PROFILES.map((wp) => {
                    const active = optics.selectedWeapon === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => updateField('selectedWeapon', wp.id)}
                        className={`min-h-[48px] px-3 py-2.5 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-400 text-zinc-950 border-amber-300'
                            : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        {wp.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-3.5 border-t border-white/10">
                <div className="flex items-center justify-between mb-2.5">
                  <h2 className="text-sm font-semibold text-zinc-200">
                    {optics.touchControls ? 'Controles Touch' : 'Teclas Configuradas'}
                  </h2>
                  {!optics.touchControls && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('kbm')}
                      className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer"
                    >
                      Editar teclas
                    </button>
                  )}
                </div>
                <dl className="space-y-2 text-xs sm:text-sm">
                  {bindings.map((item) => (
                    <div key={item.action} className="flex items-center justify-between gap-3">
                      <dt className="text-zinc-400">{item.action}</dt>
                      <dd className="font-mono text-[11px] sm:text-xs text-zinc-100 bg-white/6 border border-white/10 px-2.5 py-1 rounded whitespace-nowrap">
                        {item.keys}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="pt-4 border-t border-white/10">
                <div className="text-sm font-semibold text-zinc-200 mb-2.5">
                  Yard Lighting
                </div>
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-white/5 rounded-lg border border-white/8">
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
                      className={`min-h-[40px] py-2 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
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

            {/* Right Column: Mobile Touch Screen Sensitivity & Performance Settings */}
            <div className="lg:col-span-7 p-4 sm:p-6 space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                    <Smartphone className="w-4 h-4 text-amber-400" />
                    <span>Sensibilidade da Tela Mobile (Touch)</span>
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
                    className="min-h-[32px] px-2 text-xs font-medium text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer"
                  >
                    Padrão
                  </button>
                </div>
                <p className="text-[11px] text-zinc-400 mb-3">
                  Aumente ou diminua a velocidade ao arrastar o dedo na tela (óptica Bodycam padrão travada).
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white/[0.03] border border-white/10 rounded-xl p-3.5">
                  <div>
                    <div className="flex justify-between text-xs mb-2">
                      <span className="text-zinc-200 font-medium">Tela Mobile — Normal</span>
                      <span className="font-mono tabular-nums text-amber-300 font-semibold">
                        {controls.sensitivity.touchNormal.toFixed(2)}×
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Diminuir sensibilidade mobile normal"
                        onClick={() =>
                          updateSensitivity(
                            'touchNormal',
                            Number(Math.max(0.15, controls.sensitivity.touchNormal - 0.1).toFixed(2))
                          )
                        }
                        className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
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
                        className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-2">
                      <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                        <Crosshair className="w-3.5 h-3.5 text-amber-400" />
                        Tela Mobile — Mira (ADS)
                      </span>
                      <span className="font-mono tabular-nums text-amber-300 font-semibold">
                        {controls.sensitivity.touchAds.toFixed(2)}×
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Diminuir sensibilidade mobile mira aberta"
                        onClick={() =>
                          updateSensitivity(
                            'touchAds',
                            Number(Math.max(0.1, controls.sensitivity.touchAds - 0.1).toFixed(2))
                          )
                        }
                        className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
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
                        className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 space-y-4">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                      <Monitor className="w-3.5 h-3.5 text-amber-400" />
                      Resolução de Renderização
                    </span>
                    <span className="font-mono tabular-nums text-zinc-400">
                      {formatTargetResolution(optics.resolutionPreset)}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-white/5 rounded-lg border border-white/8">
                    {RESOLUTION_OPTIONS.map((opt) => {
                      const active = optics.resolutionPreset === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateField('resolutionPreset', opt.id)}
                          className={`min-h-[34px] py-1 px-1.5 text-xs font-mono rounded transition-colors cursor-pointer ${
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
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                      Qualidade Gráfica
                    </span>
                    <span className="font-mono text-[11px] text-amber-300">
                      {GRAPHICS_OPTIONS.find((g) => g.id === optics.graphicsQuality)?.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1 p-1 bg-white/5 rounded-lg border border-white/8">
                    {GRAPHICS_OPTIONS.map((opt) => {
                      const active = optics.graphicsQuality === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateField('graphicsQuality', opt.id)}
                          className={`min-h-[36px] py-1 px-1 text-[11px] sm:text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? opt.id === 'dlss5'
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
                  <p className="mt-1.5 text-[11px] text-zinc-400 leading-snug">
                    {GRAPHICS_OPTIONS.find((g) => g.id === optics.graphicsQuality)?.desc}
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
                      <Sun className="w-3.5 h-3.5 text-amber-400" />
                      Sombras Dinâmicas
                    </span>
                    <span className="font-mono text-[11px] text-amber-300">
                      {SHADOW_OPTIONS.find((s) => s.id === optics.shadowQuality)?.label}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-white/5 rounded-lg border border-white/8">
                    {SHADOW_OPTIONS.map((opt) => {
                      const active = optics.shadowQuality === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateField('shadowQuality', opt.id)}
                          className={`min-h-[36px] py-1 px-1.5 text-[11px] sm:text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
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
                  <p className="mt-1.5 text-[11px] text-zinc-400 leading-snug">
                    {SHADOW_OPTIONS.find((s) => s.id === optics.shadowQuality)?.desc}
                  </p>
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <button
                  type="button"
                  onClick={() => updateField('touchControls', !optics.touchControls)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    optics.touchControls
                      ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                      : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Touch: {optics.touchControls ? 'On' : 'Off'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => updateField('irNightMode', !optics.irNightMode)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    optics.irNightMode
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Flashlight className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">IR: {optics.irNightMode ? 'On' : 'Off'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => updateField('showReticle', !optics.showReticle)}
                  className={`flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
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
                  className={`flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    optics.audioEnabled
                      ? 'bg-white/12 border-white/20 text-white'
                      : 'bg-white/5 border-white/10 text-zinc-400 hover:bg-white/10'
                  }`}
                >
                  {optics.audioEnabled ? (
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">Audio: {optics.audioEnabled ? 'On' : 'Off'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: KEYBOARD, MOUSE & SENSITIVITY */}
        {activeTab === 'kbm' && (
          <div className="p-4 sm:p-6 space-y-6">
            {/* Sensitivity Controls: Normal & Mira Aberta (ADS) */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                  <Mouse className="w-4 h-4 text-amber-400" />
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
                  className="text-xs text-zinc-400 hover:text-amber-400 cursor-pointer"
                >
                  Restaurar Sensibilidade
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white/[0.03] border border-white/10 rounded-xl p-4">
                <label className="block">
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-zinc-200 font-medium">Mouse — Sensibilidade Normal</span>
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
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                      <Crosshair className="w-3.5 h-3.5 text-amber-400" />
                      Mouse — Mira Aberta (ADS)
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
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-zinc-200 font-medium">Tela Mobile (Touch) — Normal</span>
                    <span className="font-mono tabular-nums text-amber-300">
                      {controls.sensitivity.touchNormal.toFixed(2)}×
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Diminuir sensibilidade touch normal"
                      onClick={() =>
                        updateSensitivity(
                          'touchNormal',
                          Number(Math.max(0.15, controls.sensitivity.touchNormal - 0.1).toFixed(2))
                        )
                      }
                      className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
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
                      className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                      <Crosshair className="w-3.5 h-3.5 text-amber-400" />
                      Tela Mobile (Touch) — Mira Aberta (ADS)
                    </span>
                    <span className="font-mono tabular-nums text-amber-300">
                      {controls.sensitivity.touchAds.toFixed(2)}×
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Diminuir sensibilidade touch mira aberta"
                      onClick={() =>
                        updateSensitivity(
                          'touchAds',
                          Number(Math.max(0.1, controls.sensitivity.touchAds - 0.1).toFixed(2))
                        )
                      }
                      className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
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
                      className="w-8 h-8 shrink-0 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-sm font-bold text-zinc-100 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Key & Mouse Bindings */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                  <Keyboard className="w-4 h-4 text-amber-400" />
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
                  className="text-xs text-zinc-400 hover:text-amber-400 cursor-pointer"
                >
                  Restaurar Padrão
                </button>
              </div>

              <p className="text-xs text-zinc-400 mb-3">
                Clique em qualquer botão abaixo e pressione a tecla ou botão do mouse desejado (ESC cancela).
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {KEY_ACTION_ITEMS.map(({ action, label }) => {
                  const isListening = listeningKeyAction === action;
                  return (
                    <div
                      key={action}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-white/[0.03] border border-white/10"
                    >
                      <span className="text-xs text-zinc-200">{label}</span>
                      <button
                        type="button"
                        onClick={() => setListeningKeyAction(isListening ? null : action)}
                        className={`min-w-[126px] px-2.5 py-1.5 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${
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
          <div className="p-4 sm:p-6 space-y-6">
            {/* Connection Status Banner + Port Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-white/[0.04] border border-white/10">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 shrink-0 rounded-lg border flex items-center justify-center ${
                    gamepadStatus.connected
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-white/5 border-white/10 text-zinc-400'
                  }`}
                >
                  <Gamepad2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    {gamepadStatus.connected
                      ? `${gamepadStatus.availablePads.length} Controle(s) USB Conectado(s)`
                      : 'Nenhum Controle USB Detectado'}
                  </div>
                  <div className="text-[11px] font-mono text-zinc-400 max-w-md truncate">
                    {gamepadStatus.connected
                      ? `Porta #${gamepadStatus.activePadIndex}: ${gamepadStatus.activePadId}`
                      : 'Conecte o controle PS2/USB e aperte qualquer botão (ex: Analog / X / Start) para acordar o navegador.'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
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
                    className="px-2.5 py-2 rounded-lg bg-black/70 border border-white/15 text-[11px] font-mono text-zinc-200 cursor-pointer max-w-[200px]"
                  >
                    <option value="auto">Porta: Automático (Todos)</option>
                    {gamepadStatus.availablePads.map((p) => (
                      <option key={p.index} value={String(p.index)}>
                        Porta #{p.index}: {p.id.slice(0, 22)}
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
                  className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    controls.gamepadEnabled
                      ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                      : 'bg-white/5 border-white/10 text-zinc-400'
                  }`}
                >
                  Controle USB: {controls.gamepadEnabled ? 'Ativado' : 'Desativado'}
                </button>
              </div>
            </div>

            {/* Presets + Live Telemetry */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onChangeControls({
                      ...controls,
                      gamepadBindings: createPs2GamepadBindings(),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-xs font-medium text-amber-200 cursor-pointer"
                >
                  Preset: PS2 USB (Genérico)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChangeControls({
                      ...controls,
                      gamepadBindings: createDefaultGamepadBindings(),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-xs font-medium text-zinc-200 cursor-pointer"
                >
                  Preset: Padrão Xbox / XInput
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
                className="px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-xs text-zinc-200 cursor-pointer"
              >
                Trocar Analógicos (Mover ↔ Olhar)
              </button>
            </div>

            {gamepadStatus.connected && (
              <div className="p-3.5 rounded-xl bg-black/45 border border-white/10 space-y-3 text-xs font-mono">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-zinc-300 font-semibold">
                    Diagnóstico ao Vivo (Porta #{gamepadStatus.activePadIndex})
                  </span>
                  <div className="text-[11px] text-amber-300 truncate max-w-full">
                    Botões:{' '}
                    {gamepadStatus.pressedButtons.length > 0
                      ? gamepadStatus.pressedButtons.map(formatGamepadButton).join(', ')
                      : 'Nenhum'}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {gamepadStatus.axes.map((val, idx) => {
                    const isHatNeutral = Math.abs(val) > 1.2;
                    const clamped = Math.max(-1, Math.min(1, isHatNeutral ? 0 : val));
                    const pct = clamped * 50;
                    return (
                      <div
                        key={idx}
                        className="px-2.5 py-1.5 rounded bg-white/[0.04] border border-white/10"
                      >
                        <div className="flex justify-between text-[10px] text-zinc-400 mb-1">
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
                        <div className="relative h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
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

            {/* 1. Movement Directions (Individual 4-way mapping) */}
            <div>
              <div className="mb-2.5">
                <div className="text-sm font-semibold text-zinc-200">
                  1. Direções de Movimento (Andar)
                </div>
                <p className="text-[11px] text-zinc-400">
                  Clique em cada direção e puxe o analógico, aperte o D-Pad (setinhas) ou qualquer botão correspondente.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {GAMEPAD_MOVE_ITEMS.map(({ action, label, prompt }) => {
                  const isListening = listeningGamepadAction === action;
                  const binding = controls.gamepadBindings[action];
                  const isActiveNow = Boolean(gamepadStatus.activeActions[action]);
                  return (
                    <div
                      key={action}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                        isActiveNow
                          ? 'bg-emerald-500/12 border-emerald-400/50'
                          : 'bg-white/[0.03] border-white/10'
                      }`}
                    >
                      <span className="text-xs text-zinc-100 font-medium">{label}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startListeningGamepadAction(action)}
                          className={`min-w-[136px] px-2.5 py-1.5 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${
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
                            className="px-2 py-1.5 rounded-md bg-white/5 hover:bg-red-500/20 border border-white/10 text-[11px] text-zinc-400 hover:text-red-300 cursor-pointer"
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

            {/* 2. Camera / Look Directions (Individual 4-way mapping) */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div>
                  <div className="text-sm font-semibold text-zinc-200">
                    2. Direções da Câmera (Olhar)
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Clique em cada direção e puxe o analógico direito (ou qualquer eixo/botão) para aquele lado.
                  </p>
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
                    className="px-2.5 py-1.5 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[11px] text-zinc-200 cursor-pointer"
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
                    className="px-2.5 py-1.5 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[11px] text-zinc-200 cursor-pointer"
                  >
                    Inverter Esq ↔ Dir
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {GAMEPAD_LOOK_ITEMS.map(({ action, label, prompt }) => {
                  const isListening = listeningGamepadAction === action;
                  const binding = controls.gamepadBindings[action];
                  const isActiveNow = Boolean(gamepadStatus.activeActions[action]);
                  return (
                    <div
                      key={action}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                        isActiveNow
                          ? 'bg-emerald-500/12 border-emerald-400/50'
                          : 'bg-white/[0.03] border-white/10'
                      }`}
                    >
                      <span className="text-xs text-zinc-100 font-medium">{label}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startListeningGamepadAction(action)}
                          className={`min-w-[136px] px-2.5 py-1.5 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${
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
                            className="px-2 py-1.5 rounded-md bg-white/5 hover:bg-red-500/20 border border-white/10 text-[11px] text-zinc-400 hover:text-red-300 cursor-pointer"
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

            {/* 3. Combat & Action Buttons */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div>
                  <div className="text-sm font-semibold text-zinc-200">
                    3. Botões de Ação (Atirar, Mirar, Pular, Agachar...)
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Clique em qualquer ação e aperte o botão, gatilho ou setinha do controle (ESC cancela).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChangeControls({
                      ...controls,
                      gamepadBindings: createDefaultGamepadBindings(),
                    })
                  }
                  className="text-xs text-zinc-400 hover:text-amber-400 cursor-pointer"
                >
                  Restaurar Tudo
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {GAMEPAD_ACTION_ITEMS.map(({ action, label }) => {
                  const isListening = listeningGamepadAction === action;
                  const binding = controls.gamepadBindings[action];
                  const isActiveNow = Boolean(gamepadStatus.activeActions[action]);
                  return (
                    <div
                      key={action}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition-colors ${
                        isActiveNow
                          ? 'bg-emerald-500/12 border-emerald-400/50'
                          : 'bg-white/[0.03] border-white/10'
                      }`}
                    >
                      <span className="text-xs text-zinc-200">{label}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => startListeningGamepadAction(action)}
                          className={`min-w-[126px] px-2.5 py-1.5 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${
                            isListening
                              ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold animate-pulse'
                              : isActiveNow
                                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                                : 'bg-black/60 text-zinc-100 border-white/15 hover:border-amber-400/60'
                          }`}
                        >
                          {isListening
                            ? 'Aperte no controle...'
                            : formatGamepadBinding(binding)}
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
                            className="px-2 py-1.5 rounded-md bg-white/5 hover:bg-red-500/20 border border-white/10 text-[11px] text-zinc-400 hover:text-red-300 cursor-pointer"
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

            {/* 4. Gamepad Sensitivity, Deadzone & Invert Y */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bg-white/[0.03] border border-white/10 rounded-xl p-4">
              <label className="block">
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-zinc-200 font-medium">Sensibilidade Normal</span>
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
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                    <Crosshair className="w-3.5 h-3.5 text-amber-400" />
                    Mira Aberta (ADS)
                  </span>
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
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-zinc-300">Zona Morta (Deadzone)</span>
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
                  className={`w-full py-2 px-3 rounded-lg border text-xs font-medium cursor-pointer ${
                    controls.sensitivity.gamepadInvertY
                      ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                      : 'bg-white/5 border-white/15 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  Eixo Y: {controls.sensitivity.gamepadInvertY ? 'Invertido' : 'Normal'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: HUD CUSTOMIZATION */}
        {activeTab === 'hud' && (
          <div className="p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-amber-400/8 border border-amber-400/30">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Editor Visual de HUD (Arrastar, Tamanho &amp; Transparência)
                </h2>
                <p className="mt-1 text-xs text-zinc-300">
                  Abra o editor sobre a câmera para arrastar qualquer painel ou botão touch na tela, ajustar o tamanho individual e a transparência.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenHudCustomizer}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Move className="w-4 h-4" />
                Abrir Editor Visual na Tela
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white/[0.03] border border-white/10 rounded-xl p-4">
              <label className="block">
                <div className="flex justify-between text-xs mb-1.5">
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
                <div className="flex justify-between text-xs mb-1.5">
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => updateField('touchControls', !optics.touchControls)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium cursor-pointer ${
                  optics.touchControls
                    ? 'bg-amber-400/15 border-amber-400/40 text-amber-300'
                    : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Gamepad2 className="w-4 h-4" />
                Botões na Tela (Touch): {optics.touchControls ? 'Visíveis' : 'Ocultos'}
              </button>

              <button
                type="button"
                onClick={() =>
                  onChangeControls({
                    ...controls,
                    hudLayout: createDefaultHudLayout(),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-xs text-zinc-200 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Resetar Posições &amp; Tamanhos do HUD
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
