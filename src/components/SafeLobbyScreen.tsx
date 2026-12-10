import {
  CheckCircle2,
  Crosshair,
  Crown,
  Eye,
  Flashlight,
  Gamepad2,
  Globe,
  Keyboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Maximize,
  Minimize,
  Monitor,
  Move,
  Play,
  RotateCcw,
  Shield,
  Sliders,
  Smartphone,
  Square,
  Sun,
  Trophy,
  User as UserIcon,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  createLobbyScene,
  type LobbyCameraFocus,
  type LobbyLoadProgress,
  type LobbySceneHandle,
} from '../engine/lobbyScene';
import {
  fetchTopLeaderboard,
  type PlayerCareerProfile,
} from '../services/profileService';
import {
  createDefaultGamepadBindings,
  createDefaultHudLayout,
  createDefaultKeyBindings,
  createDefaultOpticsConfig,
  createDefaultSensitivityConfig,
  createPs2GamepadBindings,
  formatInputCode,
  getTargetGamepads,
  WEAPON_PROFILES,
  type ControlSettings,
  type GraphicsQuality,
  type HudElementId,
  type KeyAction,
  type LightingPreset,
  type OpticsConfig,
  type ResolutionPreset,
  type ScreenDisplayMode,
  type SensitivityConfig,
  type ShadowQuality,
  type WeaponId,
} from '../types/bodycam';
import type { GameMode, RoomStatusInfo } from '../types/multiplayer';

type LobbyTab = 'loadout' | 'optics' | 'controls' | 'audiohud';

interface SafeLobbyScreenProps {
  optics: OpticsConfig;
  controls: ControlSettings;
  screenMode: ScreenDisplayMode;
  gameMode: GameMode;
  callsign: string;
  careerProfile: PlayerCareerProfile | null;
  isGoogleSignedIn: boolean;
  authBusy: boolean;
  authError: string | null;
  isHiddenByEditor?: boolean;
  onChangeGameMode: (mode: GameMode) => void;
  onChangeCallsign: (next: string) => void;
  onCommitCallsign: (next: string) => void;
  onSignInGoogle: () => void;
  onSignOutGoogle: () => void;
  onChangeOptics: (next: OpticsConfig) => void;
  onChangeControls: (next: ControlSettings) => void;
  onChangeScreenMode: (mode: ScreenDisplayMode) => void;
  onToggleFullscreen: () => void;
  onOpenHudCustomizer: () => void;
  onLobbyProgress: (progress: LobbyLoadProgress) => void;
  onEnterCombat: () => void;
  retryLoadSignal: number;
}

const CAMERA_FOCUS_OPTIONS: Array<{ id: LobbyCameraFocus; label: string }> = [
  { id: 'full', label: 'Corpo Inteiro' },
  { id: 'ak', label: 'AK-74 (Mãos)' },
  { id: 'sniper', label: 'M24 Sniper (Costas)' },
  { id: 'shotgun', label: 'Remington 870 (12 GA)' },
  { id: 'revolver', label: '.38 Special (Coldre)' },
  { id: 'glock', label: 'Glock 19 (Perna)' },
];

const WEAPON_SLOT_META: Record<WeaponId, { slotLabel: string; focus: LobbyCameraFocus }> = {
  ak: { slotLabel: 'Nas mãos', focus: 'ak' },
  glock: { slotLabel: 'Coldre na perna', focus: 'glock' },
  sniper: { slotLabel: 'Nas costas', focus: 'sniper' },
  shotgun: { slotLabel: 'Calibre 12 Pump', focus: 'shotgun' },
  revolver: { slotLabel: 'Coldre cruzado (.38)', focus: 'revolver' },
};

const RESOLUTION_OPTIONS: Array<{ id: ResolutionPreset; label: string }> = [
  { id: '240p', label: '240p' },
  { id: '320p', label: '320p' },
  { id: '480p', label: '480p' },
  { id: '720p', label: '720p' },
  { id: '1080p', label: '1080p' },
  { id: '1440p', label: '1440p' },
  { id: '2160p', label: '4K' },
  { id: 'native', label: 'Nativo' },
];

const GRAPHICS_OPTIONS: Array<{ id: GraphicsQuality; label: string }> = [
  { id: 'performance', label: 'Desempenho' },
  { id: 'low', label: 'Baixo' },
  { id: 'medium', label: 'Médio' },
  { id: 'high', label: 'Alto' },
  { id: 'ultra', label: 'Ultra' },
  { id: 'dlss5', label: 'DLSS 5' },
];

const SHADOW_OPTIONS: Array<{ id: ShadowQuality; label: string }> = [
  { id: 'off', label: 'Deslig.' },
  { id: 'low', label: 'Básicas' },
  { id: 'high', label: 'Altas' },
  { id: 'ultra', label: 'Ultra' },
];

const KEY_ACTION_ITEMS: Array<{ action: KeyAction; label: string }> = [
  { action: 'fire', label: 'Atirar' },
  { action: 'aim', label: 'Mirar (ADS)' },
  { action: 'moveForward', label: 'Frente' },
  { action: 'moveBackward', label: 'Trás' },
  { action: 'moveLeft', label: 'Esquerda' },
  { action: 'moveRight', label: 'Direita' },
  { action: 'sprint', label: 'Correr' },
  { action: 'crouch', label: 'Agachar' },
  { action: 'prone', label: 'Deitar / Rastejar' },
  { action: 'jump', label: 'Pular' },
  { action: 'leanLeft', label: 'Inclinar Esq.' },
  { action: 'leanRight', label: 'Inclinar Dir.' },
  { action: 'reload', label: 'Recarregar' },
  { action: 'pressCheck', label: 'Mostrar Arma / Ferrolho' },
  { action: 'flashlight', label: 'Lanterna / Laser' },
  { action: 'switchTacticalMode', label: 'Trocar Acessório' },
  { action: 'weaponPrimary', label: 'AK-74' },
  { action: 'weaponSecondary', label: 'Glock 19' },
  { action: 'weaponTertiary', label: 'M24 Sniper' },
  { action: 'weaponQuaternary', label: 'Remington 870 (12 GA)' },
  { action: 'weaponQuinary', label: 'Revólver .38 Special' },
];

export function SafeLobbyScreen({
  optics,
  controls,
  screenMode,
  gameMode,
  callsign,
  careerProfile,
  isGoogleSignedIn,
  authBusy,
  authError,
  isHiddenByEditor = false,
  onChangeGameMode,
  onChangeCallsign,
  onCommitCallsign,
  onSignInGoogle,
  onSignOutGoogle,
  onChangeOptics,
  onChangeControls,
  onChangeScreenMode,
  onToggleFullscreen,
  onOpenHudCustomizer,
  onLobbyProgress,
  onEnterCombat,
  retryLoadSignal,
}: SafeLobbyScreenProps) {
  const [activeTab, setActiveTab] = useState<LobbyTab>('loadout');
  const [cameraFocus, setCameraFocus] = useState<LobbyCameraFocus>('full');
  const [panelCompact, setPanelCompact] = useState(false);
  const [listeningKeyAction, setListeningKeyAction] = useState<KeyAction | null>(null);
  const [padCount, setPadCount] = useState(0);
  const [roomInfo, setRoomInfo] = useState<RoomStatusInfo | null>(null);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<PlayerCareerProfile[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneHandleRef = useRef<LobbySceneHandle | null>(null);
  const opticsRef = useRef<OpticsConfig>(optics);
  const onProgressRef = useRef(onLobbyProgress);
  const lastRetryRef = useRef(retryLoadSignal);

  opticsRef.current = optics;
  onProgressRef.current = onLobbyProgress;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handle = createLobbyScene(canvas, opticsRef.current, (prog) => {
      onProgressRef.current(prog);
    });
    sceneHandleRef.current = handle;
    return () => {
      sceneHandleRef.current = null;
      handle.dispose();
    };
  }, []);

  useEffect(() => {
    sceneHandleRef.current?.applyOptics(optics);
  }, [optics]);

  useEffect(() => {
    sceneHandleRef.current?.setRightPanelFraction(panelCompact ? 0 : 0.34);
  }, [panelCompact]);

  useEffect(() => {
    if (retryLoadSignal === lastRetryRef.current) return;
    lastRetryRef.current = retryLoadSignal;
    sceneHandleRef.current?.retryLoad();
  }, [retryLoadSignal]);

  // USB Gamepad connection check
  useEffect(() => {
    const checkPads = () => {
      setPadCount(getTargetGamepads(controls.gamepadIndex).length);
    };
    checkPads();
    const timer = window.setInterval(checkPads, 700);
    window.addEventListener('gamepadconnected', checkPads);
    window.addEventListener('gamepaddisconnected', checkPads);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('gamepadconnected', checkPads);
      window.removeEventListener('gamepaddisconnected', checkPads);
    };
  }, [controls.gamepadIndex]);

  // Live room status polling for Multiplayer Deathmatch
  useEffect(() => {
    let cancelled = false;
    const loadRooms = async () => {
      try {
        const res = await fetch('/api/rooms');
        if (!res.ok) return;
        const data = (await res.json()) as { rooms?: RoomStatusInfo[] };
        if (!cancelled && data.rooms && data.rooms.length > 0) {
          setRoomInfo(data.rooms[0]);
        }
      } catch {
        // Ignore transient network poll error
      }
    };
    void loadRooms();
    const id = window.setInterval(loadRooms, 4500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const handleOpenLeaderboard = () => {
    setShowLeaderboard(true);
    setLeaderboardLoading(true);
    void fetchTopLeaderboard(15)
      .then((list) => {
        setLeaderboard(list);
        setLeaderboardLoading(false);
      })
      .catch(() => {
        setLeaderboard([]);
        setLeaderboardLoading(false);
      });
  };

  // Keyboard/mouse rebind listener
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
    const handleContext = (e: MouseEvent) => e.preventDefault();
    const t = window.setTimeout(() => {
      window.addEventListener('keydown', handleKey, true);
      window.addEventListener('mousedown', handleMouse, true);
      window.addEventListener('contextmenu', handleContext, true);
    }, 40);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', handleKey, true);
      window.removeEventListener('mousedown', handleMouse, true);
      window.removeEventListener('contextmenu', handleContext, true);
    };
  }, [listeningKeyAction, controls, onChangeControls]);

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

  const handleSelectCameraFocus = (focus: LobbyCameraFocus) => {
    setCameraFocus(focus);
    sceneHandleRef.current?.setFocusPreset(focus);
  };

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
      next[id] = { ...next[id], ...patch };
    });
    onChangeControls({ ...controls, hudLayout: next });
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-zinc-950 select-none">
      {/* Full-viewport interactive 3D Lobby Canvas */}
      <canvas
        ref={canvasRef}
        tabIndex={0}
        className="block w-full h-full outline-none touch-none cursor-grab active:cursor-grabbing"
        aria-label="Lobby Seguro 3D — Inspeção do Operador"
      />

      {/* Top-Left Title & Hint */}
      {!isHiddenByEditor && (
        <header className="pointer-events-none absolute top-4 left-4 sm:top-6 sm:left-6 z-10 max-w-xs">
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-zinc-100 drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
            Zona Segura
          </h1>
          <p className="mt-0.5 text-xs text-zinc-300/90 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
            Arraste para girar o operador e configure seu equipamento antes de entrar em combate.
          </p>
        </header>
      )}

      {/* Bottom-Left Camera Inspection Angles */}
      {!isHiddenByEditor && (
        <div
          className="absolute bottom-4 left-4 sm:bottom-6 sm:left-6 z-10 flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Ângulos de inspeção do operador"
        >
          {CAMERA_FOCUS_OPTIONS.map((opt) => {
            const active = cameraFocus === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectCameraFocus(opt.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 backdrop-blur-md ${
                  active
                    ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                    : 'bg-[#0a0e14]/82 text-zinc-200 border-white/15 hover:bg-white/12'
                }`}
              >
                {opt.label}
              </button>
            );
          })}

          {panelCompact && (
            <button
              type="button"
              onClick={() => setPanelCompact(false)}
              className="min-h-[36px] px-3 py-1.5 rounded-md border border-amber-400/50 bg-amber-400/15 text-amber-200 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 backdrop-blur-md"
            >
              Abrir Painel
            </button>
          )}
        </div>
      )}

      {/* Right-Side Configuration Panel */}
      {!isHiddenByEditor && !panelCompact && (
        <aside
          aria-label="Configurações do Lobby Seguro"
          className="absolute top-3 right-3 bottom-3 sm:top-5 sm:right-5 sm:bottom-5 z-20 w-[min(92vw,390px)] lg:w-[420px] flex flex-col rounded-xl border border-white/12 bg-[#0a0e14]/90 backdrop-blur-md text-zinc-100 shadow-2xl overflow-hidden"
        >
          {/* Panel Header */}
          <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-white/10">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">Preparação do Operador</h2>
              <p className="text-[11px] text-zinc-400 truncate">
                AK-74 nas mãos · Sniper nas costas · Glock na perna · .38 no coldre
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onChangeScreenMode(screenMode === 'square' ? 'normal' : 'square')}
                title={screenMode === 'square' ? 'Modo Tela Normal' : 'Modo 1:1'}
                className={`w-8 h-8 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer ${
                  screenMode === 'square'
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                    : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onToggleFullscreen}
                title={screenMode === 'fullscreen' ? 'Sair da Tela Cheia' : 'Tela Cheia'}
                className={`w-8 h-8 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer ${
                  screenMode === 'fullscreen'
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                    : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {screenMode === 'fullscreen' ? (
                  <Minimize className="w-3.5 h-3.5" />
                ) : (
                  <Maximize className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setPanelCompact(true)}
                title="Ocultar painel para inspecionar"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Section Tabs */}
          <nav
            aria-label="Seções de configuração"
            className="shrink-0 px-3 py-2 border-b border-white/10 flex items-center gap-1 overflow-x-auto"
          >
            {(
              [
                { id: 'loadout', label: 'Equipamento', Icon: Shield },
                { id: 'optics', label: 'Óptica & Vídeo', Icon: Sliders },
                { id: 'controls', label: 'Controles', Icon: Keyboard },
                { id: 'audiohud', label: 'Áudio & HUD', Icon: LayoutGrid },
              ] as Array<{ id: LobbyTab; label: string; Icon: typeof Shield }>
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Scrollable Tab Content */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-4">
            {/* TAB 1: LOADOUT, MODE & ACCOUNT */}
            {activeTab === 'loadout' && (
              <>
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-zinc-200">Modo de Operação</h3>
                    {gameMode === 'multiplayer' && roomInfo && (
                      <span className="font-mono text-[10px] text-emerald-300">
                        {roomInfo.players}/{roomInfo.maxPlayers} online
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onChangeGameMode('normal')}
                      className={`min-h-[48px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        gameMode === 'normal'
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5" />
                        Normal (Solo)
                      </div>
                      <div
                        className={`mt-0.5 text-[10px] ${
                          gameMode === 'normal' ? 'text-zinc-900/80 font-medium' : 'text-zinc-400'
                        }`}
                      >
                        Trincheira vs Bots AI
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onChangeGameMode('multiplayer')}
                      className={`min-h-[48px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        gameMode === 'multiplayer'
                          ? 'bg-emerald-400 text-zinc-950 border-emerald-300'
                          : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <Globe className="w-3.5 h-3.5" />
                        Multiplayer Online
                      </div>
                      <div
                        className={`mt-0.5 text-[10px] ${
                          gameMode === 'multiplayer' ? 'text-zinc-900/80 font-medium' : 'text-zinc-400'
                        }`}
                      >
                        Deathmatch · SWAT vs SWAT
                      </div>
                    </button>
                  </div>

                  {gameMode === 'multiplayer' && (
                    <div className="rounded-lg border border-white/12 bg-white/[0.03] p-3 space-y-2.5">
                      <div>
                        <label className="block text-[11px] text-zinc-300 mb-1">
                          Apelido / Callsign (jogue sem precisar de login)
                        </label>
                        <input
                          type="text"
                          maxLength={20}
                          value={callsign}
                          onChange={(e) => onChangeCallsign(e.target.value)}
                          onBlur={(e) => onCommitCallsign(e.target.value)}
                          placeholder="Ex: SWAT-GHOST"
                          className="w-full px-2.5 py-1.5 rounded-md bg-black/60 border border-white/15 text-xs font-mono text-white outline-none focus:border-emerald-400"
                        />
                      </div>

                      {isGoogleSignedIn && careerProfile ? (
                        <div className="p-2.5 rounded-md bg-sky-500/10 border border-sky-400/30 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {careerProfile.photoURL ? (
                                <img
                                  src={careerProfile.photoURL}
                                  alt=""
                                  className="w-7 h-7 rounded-full object-cover border border-white/25 shrink-0"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <div className="w-7 h-7 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                                  <UserIcon className="w-3.5 h-3.5 text-zinc-300" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-white flex items-center gap-1 truncate">
                                  <span className="truncate">{careerProfile.callsign}</span>
                                  <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                </div>
                                <div className="text-[10px] text-sky-300">
                                  Conta Google salva (Cloud)
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={onSignOutGoogle}
                              disabled={authBusy}
                              className="px-2 py-1 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-[10px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                            >
                              <LogOut className="w-3 h-3" />
                              Sair
                            </button>
                          </div>
                          <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px] pt-1 border-t border-white/10">
                            <div>
                              <div className="text-emerald-300 font-semibold">{careerProfile.kills}</div>
                              <div className="text-zinc-400">Kills</div>
                            </div>
                            <div>
                              <div className="text-red-300 font-semibold">{careerProfile.deaths}</div>
                              <div className="text-zinc-400">Mortes</div>
                            </div>
                            <div>
                              <div className="text-amber-300 font-semibold">{careerProfile.wins}</div>
                              <div className="text-zinc-400">1° Lugar</div>
                            </div>
                            <div>
                              <div className="text-zinc-200 font-semibold">{careerProfile.podiums}</div>
                              <div className="text-zinc-400">Pódios</div>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] text-zinc-400 leading-tight">
                            Login opcional: salve suas kills, vitórias e perfil na nuvem.
                          </span>
                          <button
                            type="button"
                            onClick={onSignInGoogle}
                            disabled={authBusy}
                            className="px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/18 border border-white/20 text-[11px] font-medium text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <LogIn className="w-3.5 h-3.5 text-sky-400" />
                            {authBusy ? 'Entrando...' : 'Entrar Google'}
                          </button>
                        </div>
                      )}

                      {authError && (
                        <p className="text-[10px] text-red-400">{authError}</p>
                      )}

                      <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[10px] text-zinc-400">
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3 h-3 text-emerald-400" />
                          Sala Arena-1 · 20 Kills / 5 min
                        </span>
                        <button
                          type="button"
                          onClick={handleOpenLeaderboard}
                          className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 font-medium cursor-pointer"
                        >
                          <Trophy className="w-3 h-3" />
                          Ranking Global
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                <section className="pt-3 border-t border-white/10">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-semibold text-zinc-200">
                      Arma Inicial ao Entrar em Combate
                    </h3>
                    <span className="font-mono text-[11px] text-amber-300">
                      {WEAPON_PROFILES.find((w) => w.id === optics.selectedWeapon)?.name}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {WEAPON_PROFILES.map((wp) => {
                      const active = optics.selectedWeapon === wp.id;
                      const meta = WEAPON_SLOT_META[wp.id];
                      return (
                        <button
                          key={wp.id}
                          type="button"
                          onClick={() => {
                            updateField('selectedWeapon', wp.id);
                            handleSelectCameraFocus(meta.focus);
                          }}
                          className={`min-h-[54px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-amber-400 text-zinc-950 border-amber-300'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="text-xs font-semibold whitespace-nowrap">{wp.name}</div>
                          <div
                            className={`mt-0.5 text-[10px] whitespace-nowrap ${
                              active ? 'text-zinc-900/80 font-medium' : 'text-zinc-400'
                            }`}
                          >
                            {meta.slotLabel}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="pt-3 border-t border-white/10">
                  <h3 className="text-xs font-semibold text-zinc-200 mb-2">
                    Acessório Tático na Arma
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => updateField('tacticalDevice', 'flashlight')}
                      className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        optics.tacticalDevice === 'flashlight'
                          ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                          : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <Flashlight className="w-3.5 h-3.5" />
                      Lanterna Tática
                    </button>
                    <button
                      type="button"
                      onClick={() => updateField('tacticalDevice', 'laser')}
                      className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                        optics.tacticalDevice === 'laser'
                          ? 'bg-red-500 text-white border-red-400 font-semibold'
                          : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      Laser Vermelho
                    </button>
                  </div>
                </section>

                <section className="pt-3 border-t border-white/10">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 mb-2">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>Clima e Iluminação</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'overcast', label: 'Nublado' },
                        { id: 'dusk', label: 'Entardecer' },
                        { id: 'night', label: 'Noturno' },
                      ] as Array<{ id: LightingPreset; label: string }>
                    ).map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => updateField('lightingPreset', preset.id)}
                        className={`min-h-[38px] px-2 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          optics.lightingPreset === preset.id
                            ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                            : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </section>

                <section className="pt-3 border-t border-white/10 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => updateField('irNightMode', !optics.irNightMode)}
                    className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      optics.irNightMode
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                        : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    Visão IR: {optics.irNightMode ? 'Ativa' : 'Deslig.'}
                  </button>

                  <button
                    type="button"
                    onClick={() => updateField('showReticle', !optics.showReticle)}
                    className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      optics.showReticle
                        ? 'bg-amber-400/20 border-amber-400/50 text-amber-200'
                        : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    Retícula: {optics.showReticle ? 'Visível' : 'Oculta'}
                  </button>
                </section>
              </>
            )}

            {/* TAB 2: OPTICS & VIDEO */}
            {activeTab === 'optics' && (
              <>
                <section className="space-y-3">
                  <h3 className="text-xs font-semibold text-zinc-200">Lente e Sensor Bodycam</h3>

                  <label className="block">
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-300">Campo de Visão (FOV)</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {optics.fovDegrees}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={70}
                      max={125}
                      step={1}
                      value={optics.fovDegrees}
                      onChange={(e) => updateField('fovDegrees', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-300">Distorção Olho de Peixe</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {Math.round(optics.lensDistortion * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.55}
                      step={0.01}
                      value={optics.lensDistortion}
                      onChange={(e) => updateField('lensDistortion', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-300">Aberração Cromática</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {Math.round(optics.chromaticAberration * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={optics.chromaticAberration}
                      onChange={(e) => updateField('chromaticAberration', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-300">Granulação CMOS</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {Math.round(optics.sensorGrain * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={optics.sensorGrain}
                      onChange={(e) => updateField('sensorGrain', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-zinc-300">Vinheta da Lente</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {Math.round(optics.vignette * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={optics.vignette}
                      onChange={(e) => updateField('vignette', Number(e.target.value))}
                      className="optics-slider w-full"
                    />
                  </label>
                </section>

                <section className="pt-3 border-t border-white/10 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <Monitor className="w-3.5 h-3.5 text-amber-400" />
                    <span>Resolução e Qualidade Gráfica</span>
                  </div>

                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">Resolução de Renderização</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {RESOLUTION_OPTIONS.map((res) => (
                        <button
                          key={res.id}
                          type="button"
                          onClick={() => updateField('resolutionPreset', res.id)}
                          className={`min-h-[34px] px-2 py-1 rounded border text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap ${
                            optics.resolutionPreset === res.id
                              ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          {res.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">Qualidade Gráfica</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {GRAPHICS_OPTIONS.map((gq) => (
                        <button
                          key={gq.id}
                          type="button"
                          onClick={() => updateField('graphicsQuality', gq.id)}
                          className={`min-h-[34px] px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            optics.graphicsQuality === gq.id
                              ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          {gq.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">Sombras</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {SHADOW_OPTIONS.map((sh) => (
                        <button
                          key={sh.id}
                          type="button"
                          onClick={() => updateField('shadowQuality', sh.id)}
                          className={`min-h-[34px] px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            optics.shadowQuality === sh.id
                              ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          {sh.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>
              </>
            )}

            {/* TAB 3: CONTROLS & KEYBINDS */}
            {activeTab === 'controls' && (
              <>
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                      Controles na Tela (Touch)
                    </span>
                    <button
                      type="button"
                      onClick={() => updateField('touchControls', !optics.touchControls)}
                      className={`min-h-[34px] px-3 py-1 rounded-md border text-xs font-medium cursor-pointer whitespace-nowrap ${
                        optics.touchControls
                          ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                          : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      {optics.touchControls ? 'Ativado' : 'Desativado'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-3 bg-white/[0.03] border border-white/10 rounded-lg p-3">
                    <label className="block">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-zinc-300">Mouse Normal</span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {controls.sensitivity.mouseNormal.toFixed(2)}×
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={3.5}
                        step={0.05}
                        value={controls.sensitivity.mouseNormal}
                        onChange={(e) => updateSensitivity('mouseNormal', Number(e.target.value))}
                        className="optics-slider w-full"
                      />
                    </label>

                    <label className="block">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-zinc-300">Mouse Mira (ADS)</span>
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

                    <label className="block">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-zinc-300">Touch Normal</span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {controls.sensitivity.touchNormal.toFixed(2)}×
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.15}
                        max={4.0}
                        step={0.05}
                        value={controls.sensitivity.touchNormal}
                        onChange={(e) => updateSensitivity('touchNormal', Number(e.target.value))}
                        className="optics-slider w-full"
                      />
                    </label>

                    <label className="block">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-zinc-300">Touch Mira (ADS)</span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {controls.sensitivity.touchAds.toFixed(2)}×
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={4.0}
                        step={0.05}
                        value={controls.sensitivity.touchAds}
                        onChange={(e) => updateSensitivity('touchAds', Number(e.target.value))}
                        className="optics-slider w-full"
                      />
                    </label>
                  </div>
                </section>

                {/* USB Gamepad quick setup */}
                <section className="pt-3 border-t border-white/10 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <Gamepad2 className="w-3.5 h-3.5 text-amber-400" />
                      Controle USB ({padCount} conectado)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeControls({ ...controls, gamepadEnabled: !controls.gamepadEnabled })
                      }
                      className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                        controls.gamepadEnabled
                          ? 'bg-amber-400/20 border-amber-400/50 text-amber-200'
                          : 'bg-white/5 border-white/10 text-zinc-400'
                      }`}
                    >
                      {controls.gamepadEnabled ? 'Ativo' : 'Desligado'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeControls({
                          ...controls,
                          gamepadBindings: createPs2GamepadBindings(),
                        })
                      }
                      className="min-h-[34px] px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-zinc-200 cursor-pointer whitespace-nowrap"
                    >
                      Preset PS2 USB
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeControls({
                          ...controls,
                          gamepadBindings: createDefaultGamepadBindings(),
                        })
                      }
                      className="min-h-[34px] px-2.5 py-1 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-zinc-200 cursor-pointer whitespace-nowrap"
                    >
                      Preset Xbox / XInput
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="block">
                      <div className="flex justify-between text-[11px] mb-1">
                        <span className="text-zinc-300">Zona Morta</span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {Math.round(controls.sensitivity.gamepadDeadzone * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.04}
                        max={0.35}
                        step={0.01}
                        value={controls.sensitivity.gamepadDeadzone}
                        onChange={(e) =>
                          updateSensitivity('gamepadDeadzone', Number(e.target.value))
                        }
                        className="optics-slider w-full"
                      />
                    </label>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() =>
                          updateSensitivity('gamepadInvertY', !controls.sensitivity.gamepadInvertY)
                        }
                        className={`w-full min-h-[34px] px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                          controls.sensitivity.gamepadInvertY
                            ? 'bg-amber-400/20 border-amber-400/50 text-amber-200'
                            : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        Inverter Y: {controls.sensitivity.gamepadInvertY ? 'Sim' : 'Não'}
                      </button>
                    </div>
                  </div>
                </section>

                {/* Keyboard & Mouse bindings */}
                <section className="pt-3 border-t border-white/10">
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-semibold text-zinc-200">
                      Teclado e Mouse (clique p/ alterar)
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeControls({
                          ...controls,
                          keyBindings: createDefaultKeyBindings(),
                          sensitivity: createDefaultSensitivityConfig(),
                        })
                      }
                      className="text-[11px] text-zinc-400 hover:text-amber-300 cursor-pointer"
                    >
                      Restaurar padrão
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {KEY_ACTION_ITEMS.map(({ action, label }) => {
                      const listening = listeningKeyAction === action;
                      return (
                        <div
                          key={action}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-white/[0.03] border border-white/8"
                        >
                          <span className="text-xs text-zinc-200 truncate">{label}</span>
                          <button
                            type="button"
                            onClick={() => setListeningKeyAction(listening ? null : action)}
                            className={`min-w-[104px] px-2.5 py-1 rounded border font-mono text-[11px] cursor-pointer whitespace-nowrap shrink-0 ${
                              listening
                                ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                                : 'bg-black/60 text-zinc-100 border-white/15 hover:border-amber-400/60'
                            }`}
                          >
                            {listening
                              ? 'Pressione...'
                              : formatInputCode(controls.keyBindings[action])}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </>
            )}

            {/* TAB 4: AUDIO & HUD */}
            {activeTab === 'audiohud' && (
              <>
                <section className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-zinc-200">Áudio da Simulação</h3>
                  <button
                    type="button"
                    onClick={() => updateField('audioEnabled', !optics.audioEnabled)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-lg border text-xs font-medium inline-flex items-center justify-between cursor-pointer ${
                      optics.audioEnabled
                        ? 'bg-amber-400/15 border-amber-400/40 text-amber-200'
                        : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {optics.audioEnabled ? (
                        <Volume2 className="w-4 h-4" />
                      ) : (
                        <VolumeX className="w-4 h-4" />
                      )}
                      Efeitos Sonoros e Disparos
                    </span>
                    <span className="font-mono text-[11px]">
                      {optics.audioEnabled ? 'Ligado' : 'Mudo'}
                    </span>
                  </button>
                </section>

                <section className="pt-3 border-t border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-zinc-200">Interface Tática (HUD)</h3>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeControls({ ...controls, hudLayout: createDefaultHudLayout() })
                      }
                      className="text-[11px] text-zinc-400 hover:text-amber-300 cursor-pointer"
                    >
                      Resetar posições
                    </button>
                  </div>

                  <div className="space-y-3 bg-white/[0.03] border border-white/10 rounded-lg p-3">
                    <label className="block">
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-zinc-300">Tamanho Global do HUD</span>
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
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-zinc-300">Opacidade Global do HUD</span>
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

                  <button
                    type="button"
                    onClick={onOpenHudCustomizer}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white/8 hover:bg-white/14 border border-white/15 text-xs font-medium text-white inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Move className="w-4 h-4 text-amber-400" />
                    Abrir Editor Visual de HUD
                  </button>
                </section>

                <section className="pt-3 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeOptics(createDefaultOpticsConfig());
                      onChangeControls({
                        ...controls,
                        sensitivity: createDefaultSensitivityConfig(),
                        keyBindings: createDefaultKeyBindings(),
                        hudLayout: createDefaultHudLayout(),
                      });
                    }}
                    className="w-full min-h-[38px] px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-zinc-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restaurar Todas as Configurações
                  </button>
                </section>
              </>
            )}
          </div>

          {/* Primary Footer CTA */}
          <div className="shrink-0 p-3.5 border-t border-white/10 bg-black/45">
            <button
              type="button"
              onClick={onEnterCombat}
              className={`w-full min-h-[46px] px-4 py-2.5 rounded-lg text-zinc-950 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                gameMode === 'multiplayer'
                  ? 'bg-emerald-400 hover:bg-emerald-300'
                  : 'bg-amber-400 hover:bg-amber-300'
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
              {gameMode === 'multiplayer'
                ? 'Entrar no Deathmatch Online'
                : 'Entrar em Combate (Solo)'}
            </button>
          </div>
        </aside>
      )}

      {/* Global Career Leaderboard Modal */}
      {showLeaderboard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg max-h-[82dvh] flex flex-col rounded-xl border border-white/15 bg-[#0a0e14]/96 text-zinc-100 shadow-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-white/10 bg-black/40">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-400" />
                Ranking Global (Contas Google)
              </h2>
              <button
                type="button"
                onClick={() => setShowLeaderboard(false)}
                className="p-1.5 rounded bg-white/8 hover:bg-white/15 border border-white/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-3">
              {leaderboardLoading ? (
                <p className="text-xs text-zinc-400 text-center py-8">Carregando ranking...</p>
              ) : leaderboard.length === 0 ? (
                <p className="text-xs text-zinc-400 text-center py-8">
                  Nenhum operador registrado ainda. Faça login com Google e jogue uma partida!
                </p>
              ) : (
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="border-b border-white/10 text-[10px] text-zinc-400 uppercase">
                      <th className="py-2 px-2">#</th>
                      <th className="py-2 px-2">Operador</th>
                      <th className="py-2 px-2 text-right">Vitórias</th>
                      <th className="py-2 px-2 text-right">Kills</th>
                      <th className="py-2 px-2 text-right">Mortes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {leaderboard.map((p, idx) => (
                      <tr key={p.uid}>
                        <td className="py-2 px-2 text-amber-300 font-semibold">
                          {idx === 0 ? (
                            <span className="inline-flex items-center gap-1">
                              <Crown className="w-3.5 h-3.5" /> 1°
                            </span>
                          ) : (
                            `${idx + 1}°`
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {p.photoURL && (
                              <img
                                src={p.photoURL}
                                alt=""
                                className="w-5 h-5 rounded-full object-cover border border-white/15 shrink-0"
                                referrerPolicy="no-referrer"
                              />
                            )}
                            <span className="truncate text-zinc-100">{p.callsign}</span>
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right text-amber-300 tabular-nums">
                          {p.wins}
                        </td>
                        <td className="py-2 px-2 text-right text-emerald-300 tabular-nums">
                          {p.kills}
                        </td>
                        <td className="py-2 px-2 text-right text-red-300 tabular-nums">
                          {p.deaths}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
