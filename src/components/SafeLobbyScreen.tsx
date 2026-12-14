import {
  CheckCircle2,
  Crosshair,
  Crown,
  Flashlight,
  Gamepad2,
  Globe,
  Keyboard,
  LayoutGrid,
  LogIn,
  LogOut,
  MapPin,
  Maximize,
  Minimize,
  Monitor,
  Move,
  Play,
  RotateCcw,
  Shield,
  Skull,
  Sliders,
  Smartphone,
  Square,
  Sun,
  Target,
  Trophy,
  User as UserIcon,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { LobbyLoadProgress } from '../engine/lobbyScene';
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
  getWeaponProfile,
  LOBBY_BACKDROP_IMAGE_URL,
  MAP_OPTIONS,
  resolvePublicAssetUrl,
  WEAPON_PROFILES,
  type ControlSettings,
  type GraphicsQuality,
  type HudElementId,
  type KeyAction,
  type LightingPreset,
  type MapId,
  type OpticsConfig,
  type ResolutionPreset,
  type ScreenDisplayMode,
  type SensitivityConfig,
  type ShadowQuality,
  type TrainingConfig,
  type WeaponId,
} from '../types/bodycam';
import type { GameMode, RoomStatusInfo } from '../types/multiplayer';
import { TrainingConfigPanel } from './TrainingConfigPanel';
import { WeaponProfileImage } from './WeaponProfileImage';

type LobbyTab = 'loadout' | 'optics' | 'controls' | 'audiohud';

interface SafeLobbyScreenProps {
  optics: OpticsConfig;
  controls: ControlSettings;
  screenMode: ScreenDisplayMode;
  gameMode: GameMode;
  selectedMap: MapId;
  trainingConfig: TrainingConfig;
  callsign: string;
  careerProfile: PlayerCareerProfile | null;
  isGoogleSignedIn: boolean;
  authBusy: boolean;
  authError: string | null;
  isHiddenByEditor?: boolean;
  onChangeGameMode: (mode: GameMode) => void;
  onChangeMap: (mapId: MapId) => void;
  onChangeTrainingConfig: (next: TrainingConfig) => void;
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

const WEAPON_SLOT_META: Record<WeaponId, { slotIndex: string; slotLabel: string }> = {
  ak: { slotIndex: '1', slotLabel: 'Primária · Automática' },
  glock: { slotIndex: '2', slotLabel: 'Secundária · Semiautomática' },
  sniper: { slotIndex: '3', slotLabel: 'Longo Alcance · Ferrolho' },
  shotgun: { slotIndex: '4', slotLabel: 'Curta Distância · Pump' },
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
];

const NAV_TABS: Array<{ id: LobbyTab; label: string; Icon: typeof Shield }> = [
  { id: 'loadout', label: 'Armamento', Icon: Shield },
  { id: 'optics', label: 'Óptica e Vídeo', Icon: Sliders },
  { id: 'controls', label: 'Controles', Icon: Keyboard },
  { id: 'audiohud', label: 'Áudio e HUD', Icon: LayoutGrid },
];

export function SafeLobbyScreen({
  optics,
  controls,
  screenMode,
  gameMode,
  selectedMap,
  trainingConfig,
  callsign,
  careerProfile,
  isGoogleSignedIn,
  authBusy,
  authError,
  isHiddenByEditor = false,
  onChangeGameMode,
  onChangeMap,
  onChangeTrainingConfig,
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
  const [listeningKeyAction, setListeningKeyAction] = useState<KeyAction | null>(null);
  const [padCount, setPadCount] = useState(0);
  const [roomsList, setRoomsList] = useState<RoomStatusInfo[]>([]);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [leaderboard, setLeaderboard] = useState<PlayerCareerProfile[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const onProgressRef = useRef(onLobbyProgress);
  onProgressRef.current = onLobbyProgress;

  // Lobby has no 3D soldier stage to load — mark ready immediately so menus open cleanly
  useEffect(() => {
    onProgressRef.current({
      ready: true,
      hasError: false,
      percent: 100,
      stageLabel: '',
    });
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
        if (!cancelled && data.rooms) {
          setRoomsList(data.rooms);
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

  const roomInfo =
    roomsList.find(
      (r) => r.mapId === selectedMap || r.roomId === (selectedMap === 'favela' ? 'favela-1' : 'arena-1')
    ) ??
    roomsList[0] ??
    null;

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

  const activeWeapon = getWeaponProfile(optics.selectedWeapon);
  const activeWeaponMeta = WEAPON_SLOT_META[activeWeapon.id];
  const backdropUrl = resolvePublicAssetUrl(LOBBY_BACKDROP_IMAGE_URL);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#080b10] text-zinc-100 select-none flex flex-col">
      {/* Tactical Armory Backdrop (no character) */}
      <div
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,#18202c_0%,#0b0f17_55%,#06080c_100%)]"
        aria-hidden="true"
      />
      {!backdropFailed && (
        <img
          src={backdropUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setBackdropFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center opacity-50"
        />
      )}
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#070a0f]/80 via-[#070a0f]/60 to-[#05070b]/92"
        aria-hidden="true"
      />

      {/* Top Game Navigation Header */}
      {!isHiddenByEditor && (
        <header className="relative z-20 shrink-0 border-b border-white/10 bg-[#080c12]/72 backdrop-blur-md">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            {/* Brand Title */}
            <div className="flex items-baseline gap-3 min-w-0 shrink-0">
              <h1 className="text-base sm:text-lg font-bold tracking-wider text-white whitespace-nowrap">
                BODYCAM
              </h1>
              <span className="hidden lg:inline text-xs text-zinc-400 whitespace-nowrap">
                Arsenal e Preparação
              </span>
            </div>

            {/* Center Game Navigation Tabs */}
            <nav
              aria-label="Menu principal do lobby"
              className="hidden md:flex items-center gap-1 rounded-lg bg-black/50 border border-white/10 p-1"
            >
              {NAV_TABS.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-amber-400 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:text-white hover:bg-white/8'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                );
              })}
            </nav>

            {/* Right Player & Screen Controls */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenLeaderboard}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/12 bg-black/55 hover:bg-white/12 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">Ranking</span>
              </button>

              <button
                type="button"
                onClick={() => onChangeScreenMode(screenMode === 'square' ? 'normal' : 'square')}
                title={screenMode === 'square' ? 'Modo Tela Normal' : 'Modo 1:1'}
                className={`w-9 h-9 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer ${
                  screenMode === 'square'
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                    : 'bg-black/55 border-white/12 text-zinc-300 hover:bg-white/12'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={onToggleFullscreen}
                title={screenMode === 'fullscreen' ? 'Sair da Tela Cheia' : 'Tela Cheia'}
                className={`w-9 h-9 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer ${
                  screenMode === 'fullscreen'
                    ? 'bg-amber-400/20 border-amber-400/50 text-amber-300'
                    : 'bg-black/55 border-white/12 text-zinc-300 hover:bg-white/12'
                }`}
              >
                {screenMode === 'fullscreen' ? (
                  <Minimize className="w-3.5 h-3.5" />
                ) : (
                  <Maximize className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Mobile Tabs Strip */}
          <nav
            aria-label="Seções de configuração"
            className="md:hidden px-4 pb-2 flex items-center gap-1.5 overflow-x-auto"
          >
            {NAV_TABS.map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-400 text-zinc-950 font-semibold'
                      : 'bg-white/6 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              );
            })}
          </nav>
        </header>
      )}

      {/* Main Lobby Content Area */}
      {!isHiddenByEditor && (
        <div className="relative z-10 flex-1 min-h-0 overflow-y-auto overscroll-contain">
          <div className="max-w-6xl mx-auto p-4 sm:p-6">
            {/* TAB 1: ARMAMENTO, MODO & CONTA */}
            {activeTab === 'loadout' && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                {/* Left Showcase (7 cols): Featured Weapon + Side-Profile Weapon Selection Grid */}
                <section className="md:col-span-7 flex flex-col gap-3">
                  {/* Featured Active Weapon Side-Profile Showcase */}
                  <div className="rounded-xl border border-white/12 bg-[#0c1017]/90 backdrop-blur-md overflow-hidden shadow-2xl">
                    <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/10 bg-black/35">
                      <div>
                        <div className="text-[11px] font-medium text-amber-400">
                          Arma Selecionada · Slot {activeWeaponMeta.slotIndex}
                        </div>
                        <h2 className="text-base sm:text-lg font-bold text-white tracking-tight">
                          {activeWeapon.name}
                        </h2>
                      </div>
                      <div className="text-right font-mono">
                        <div className="text-xs font-semibold text-zinc-100">
                          {activeWeapon.caliber}
                        </div>
                        <div className="text-[11px] text-zinc-400">{activeWeapon.roleLabel}</div>
                      </div>
                    </div>

                    <div className="bg-[#0c1017] px-3 py-2 flex items-center justify-center">
                      <WeaponProfileImage
                        weaponId={activeWeapon.id}
                        className="w-full h-28 sm:h-36 bg-transparent"
                      />
                    </div>

                    <div className="px-4 py-2 border-t border-white/10 bg-black/30 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-300">
                      <span>{activeWeaponMeta.slotLabel}</span>
                      <span className="font-mono text-zinc-400">
                        Acessório:{' '}
                        <strong className="text-zinc-100">
                          {optics.tacticalDevice === 'laser' ? 'Laser Vermelho' : 'Lanterna Tática'}
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* All 4 Weapons Side-Profile Selection Cards */}
                  <div className="rounded-xl border border-white/12 bg-[#0c1017]/90 backdrop-blur-md p-3.5 shadow-2xl">
                    <div className="flex items-center justify-between mb-2.5">
                      <h3 className="text-xs font-semibold text-zinc-200">
                        Selecionar Arma Principal
                      </h3>
                      <span className="text-[11px] text-zinc-400">
                        Teclas 1–4 alternam em combate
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
                            onClick={() => updateField('selectedWeapon', wp.id)}
                            className={`group rounded-lg border overflow-hidden text-left transition-all cursor-pointer flex flex-col ${
                              active
                                ? 'border-amber-400 bg-amber-400/14 ring-1 ring-amber-400/60 shadow-lg'
                                : 'border-white/10 bg-[#0d121c]/95 hover:border-white/25 hover:bg-white/[0.06]'
                            }`}
                          >
                            <div className="w-full bg-[#0b0f17] border-b border-white/8">
                              <WeaponProfileImage
                                weaponId={wp.id}
                                className="w-full h-16 sm:h-[72px]"
                                imgClassName="transition-transform duration-200 group-hover:scale-[1.03]"
                              />
                            </div>
                            <div className="px-2.5 py-1.5 flex items-center justify-between gap-1.5">
                              <div className="min-w-0">
                                <div
                                  className={`text-xs font-semibold truncate ${
                                    active ? 'text-amber-300' : 'text-zinc-100'
                                  }`}
                                >
                                  {wp.name}
                                </div>
                                <div className="text-[10px] text-zinc-400 truncate">
                                  {wp.caliber}
                                </div>
                              </div>
                              <span
                                className={`shrink-0 font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                                  active
                                    ? 'bg-amber-400 text-zinc-950 border-amber-300 font-bold'
                                    : 'bg-white/5 text-zinc-400 border-white/10'
                                }`}
                              >
                                {meta.slotIndex}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* Right Command Column (5 cols): Mode, Account, Tactical Attachment, Weather & Play CTA */}
                <aside className="md:col-span-5 flex flex-col gap-3">
                  <div className="rounded-xl border border-white/12 bg-[#0a0e16]/85 backdrop-blur-md p-4 space-y-4 shadow-2xl">
                    {/* Game Mode */}
                    <section className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h2 className="text-xs font-semibold text-zinc-200">Modo de Jogo</h2>
                        {gameMode === 'multiplayer' && roomInfo && (
                          <span className="font-mono text-[11px] tabular-nums text-emerald-300">
                            {roomInfo.players}/{roomInfo.maxPlayers} online
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <button
                          type="button"
                          onClick={() => onChangeGameMode('normal')}
                          className={`min-h-[54px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            gameMode === 'normal'
                              ? 'bg-amber-400 text-zinc-950 border-amber-300'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="text-xs font-semibold flex items-center gap-1 whitespace-nowrap">
                            <Shield className="w-3.5 h-3.5 shrink-0" />
                            Solo
                          </div>
                          <div
                            className={`mt-0.5 text-[10px] truncate ${
                              gameMode === 'normal' ? 'text-zinc-900/80 font-medium' : 'text-zinc-400'
                            }`}
                          >
                            Trincheira AI
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onChangeGameMode('training')}
                          className={`min-h-[54px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            gameMode === 'training'
                              ? 'bg-sky-400 text-zinc-950 border-sky-300'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="text-xs font-semibold flex items-center gap-1 whitespace-nowrap">
                            <Target className="w-3.5 h-3.5 shrink-0" />
                            Treino
                          </div>
                          <div
                            className={`mt-0.5 text-[10px] truncate ${
                              gameMode === 'training'
                                ? 'text-zinc-900/80 font-medium'
                                : 'text-zinc-400'
                            }`}
                          >
                            Estande e Bots
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onChangeGameMode('zombies')}
                          className={`min-h-[54px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            gameMode === 'zombies'
                              ? 'bg-rose-500 text-white border-rose-400'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="text-xs font-semibold flex items-center gap-1 whitespace-nowrap">
                            <Skull className="w-3.5 h-3.5 shrink-0" />
                            Zumbis
                          </div>
                          <div
                            className={`mt-0.5 text-[10px] truncate ${
                              gameMode === 'zombies'
                                ? 'text-rose-100 font-medium'
                                : 'text-zinc-400'
                            }`}
                          >
                            Horda L4D
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => onChangeGameMode('multiplayer')}
                          className={`min-h-[54px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            gameMode === 'multiplayer'
                              ? 'bg-emerald-400 text-zinc-950 border-emerald-300'
                              : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="text-xs font-semibold flex items-center gap-1 whitespace-nowrap">
                            <Globe className="w-3.5 h-3.5 shrink-0" />
                            Online PvP
                          </div>
                          <div
                            className={`mt-0.5 text-[10px] truncate ${
                              gameMode === 'multiplayer'
                                ? 'text-zinc-900/80 font-medium'
                                : 'text-zinc-400'
                            }`}
                          >
                            SWAT vs SWAT
                          </div>
                        </button>
                      </div>

                      {gameMode !== 'training' && (
                        <div className="pt-2.5 border-t border-white/10 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1.5">
                              <MapPin className="w-3.5 h-3.5 text-amber-400" />
                              Mapa da Partida
                            </span>
                            <span className="text-[10px] font-mono text-zinc-400">
                              {selectedMap === 'favela' ? 'Favela · Becos & Lajes' : 'Trincheiras'}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            {MAP_OPTIONS.map((mp) => {
                              const active = selectedMap === mp.id;
                              return (
                                <button
                                  key={mp.id}
                                  type="button"
                                  onClick={() => onChangeMap(mp.id)}
                                  className={`min-h-[46px] px-3 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-amber-400 text-zinc-950 border-amber-300'
                                      : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                                  }`}
                                >
                                  <div className="text-xs font-semibold truncate">{mp.name}</div>
                                  <div
                                    className={`text-[10px] truncate ${
                                      active ? 'text-zinc-900/80 font-medium' : 'text-zinc-400'
                                    }`}
                                  >
                                    {mp.subtitle}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {gameMode === 'zombies' && (
                        <div className="pt-2.5 border-t border-white/10">
                          <div className="p-2.5 rounded-lg bg-rose-950/35 border border-rose-500/30 space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-rose-200">
                              <span>Sobrevivência Left 4 Dead</span>
                              <span className="font-mono text-[10px] text-rose-300">Ondas Infinitas</span>
                            </div>
                            <p className="text-[10px] text-zinc-300 leading-relaxed">
                              Enfrente Caminhantes, Corredores velozes e Brutes blindados na névoa. Limpar uma onda cura +40 HP e reabastece todas as 4 armas.
                            </p>
                          </div>
                        </div>
                      )}

                      {gameMode === 'training' && (
                        <div className="pt-2.5 border-t border-white/10">
                          <TrainingConfigPanel
                            config={trainingConfig}
                            onChange={onChangeTrainingConfig}
                            compact
                          />
                        </div>
                      )}

                      {gameMode === 'multiplayer' && (
                        <div className="pt-2.5 space-y-2.5 border-t border-white/10">
                          <div>
                            <label className="block text-[11px] text-zinc-300 mb-1">
                              Apelido / Callsign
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
                            <div className="p-2.5 rounded-md bg-sky-500/10 border border-sky-400/25 space-y-2">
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
                                      Perfil salvo na nuvem
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={onSignOutGoogle}
                                  disabled={authBusy}
                                  className="px-2 py-1 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-[10px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  <LogOut className="w-3 h-3" />
                                  Sair
                                </button>
                              </div>
                              <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px] tabular-nums pt-1 border-t border-white/10">
                                <div>
                                  <div className="text-emerald-300 font-semibold">
                                    {careerProfile.kills}
                                  </div>
                                  <div className="text-zinc-400">Kills</div>
                                </div>
                                <div>
                                  <div className="text-red-300 font-semibold">
                                    {careerProfile.deaths}
                                  </div>
                                  <div className="text-zinc-400">Mortes</div>
                                </div>
                                <div>
                                  <div className="text-amber-300 font-semibold">
                                    {careerProfile.wins}
                                  </div>
                                  <div className="text-zinc-400">1° Lugar</div>
                                </div>
                                <div>
                                  <div className="text-zinc-200 font-semibold">
                                    {careerProfile.podiums}
                                  </div>
                                  <div className="text-zinc-400">Pódios</div>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2 pt-1">
                              <span className="text-[10px] text-zinc-400 leading-tight">
                                Login opcional para salvar kills e vitórias.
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

                          {authError && <p className="text-[10px] text-red-400">{authError}</p>}

                          <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[10px] text-zinc-400">
                            <span className="inline-flex items-center gap-1">
                              <Users className="w-3 h-3 text-emerald-400" />
                              {selectedMap === 'favela' ? 'Favela-1' : 'Arena-1'} · 20 Kills / 5 min
                            </span>
                            <button
                              type="button"
                              onClick={handleOpenLeaderboard}
                              className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200 font-medium cursor-pointer whitespace-nowrap"
                            >
                              <Trophy className="w-3 h-3" />
                              Ranking Global
                            </button>
                          </div>
                        </div>
                      )}
                    </section>

                    {/* Tactical Attachment */}
                    <section className="pt-3 border-t border-white/10">
                      <h3 className="text-xs font-semibold text-zinc-200 mb-2">Acessório Tático</h3>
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
                          Lanterna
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

                    {/* Climate & Lighting */}
                    <section className="pt-3 border-t border-white/10 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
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

                      <div className="grid grid-cols-2 gap-2">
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
                      </div>
                    </section>
                  </div>

                  {/* Dominant Play CTA */}
                  <button
                    type="button"
                    onClick={onEnterCombat}
                    className={`w-full min-h-[54px] px-5 py-3 rounded-xl text-sm font-bold tracking-wide inline-flex items-center justify-center gap-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.65)] transition-colors cursor-pointer whitespace-nowrap ${
                      gameMode === 'multiplayer'
                        ? 'bg-emerald-400 hover:bg-emerald-300 text-zinc-950'
                        : gameMode === 'training'
                          ? 'bg-sky-400 hover:bg-sky-300 text-zinc-950'
                          : gameMode === 'zombies'
                            ? 'bg-rose-500 hover:bg-rose-400 text-white'
                            : 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {gameMode === 'multiplayer'
                      ? selectedMap === 'favela'
                        ? 'Deathmatch na Favela'
                        : 'Entrar no Deathmatch Online'
                      : gameMode === 'training'
                        ? 'Entrar no Treinamento'
                        : gameMode === 'zombies'
                          ? selectedMap === 'favela'
                            ? 'Zumbis na Favela'
                            : 'Sobreviver aos Zumbis'
                          : selectedMap === 'favela'
                            ? 'Entrar na Favela (Solo)'
                            : 'Entrar em Combate (Solo)'}
                  </button>
                </aside>
              </div>
            )}

            {/* TAB 2: OPTICS & VIDEO */}
            {activeTab === 'optics' && (
              <div className="max-w-3xl mx-auto space-y-4">
                <div className="rounded-xl border border-white/12 bg-[#0a0e16]/85 backdrop-blur-md p-5 space-y-5 shadow-2xl">
                  <section className="space-y-3">
                    <h2 className="text-xs font-semibold text-zinc-200">Lente e Sensor Bodycam</h2>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                          onChange={(e) =>
                            updateField('chromaticAberration', Number(e.target.value))
                          }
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

                      <label className="block sm:col-span-2">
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
                    </div>
                  </section>

                  <section className="pt-4 border-t border-white/10 space-y-3.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <Monitor className="w-3.5 h-3.5 text-amber-400" />
                      <span>Resolução e Qualidade Gráfica</span>
                    </div>

                    <div>
                      <div className="text-[11px] text-zinc-400 mb-1.5">
                        Resolução de Renderização
                      </div>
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
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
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
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onEnterCombat}
                    className={`min-h-[48px] px-6 py-2.5 rounded-xl text-sm font-bold tracking-wide inline-flex items-center justify-center gap-2 shadow-xl transition-colors cursor-pointer whitespace-nowrap ${
                      gameMode === 'multiplayer'
                        ? 'bg-emerald-400 hover:bg-emerald-300 text-zinc-950'
                        : gameMode === 'training'
                          ? 'bg-sky-400 hover:bg-sky-300 text-zinc-950'
                          : gameMode === 'zombies'
                            ? 'bg-rose-500 hover:bg-rose-400 text-white'
                            : 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {gameMode === 'multiplayer'
                      ? 'Entrar no Deathmatch Online'
                      : gameMode === 'training'
                        ? 'Entrar no Treinamento'
                        : gameMode === 'zombies'
                          ? 'Sobreviver aos Zumbis'
                          : 'Entrar em Combate (Solo)'}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 3: CONTROLS & KEYBINDS */}
            {activeTab === 'controls' && (
              <div className="max-w-3xl mx-auto space-y-4">
                <div className="rounded-xl border border-white/12 bg-[#0a0e16]/85 backdrop-blur-md p-5 space-y-5 shadow-2xl">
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

                    <div className="grid grid-cols-2 gap-3 pt-1">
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
                          onChange={(e) =>
                            updateSensitivity('mouseNormal', Number(e.target.value))
                          }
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
                          onChange={(e) =>
                            updateSensitivity('touchNormal', Number(e.target.value))
                          }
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

                  <section className="pt-4 border-t border-white/10 space-y-2.5">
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
                        className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap ${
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
                          className={`w-full min-h-[34px] px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap ${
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

                  <section className="pt-4 border-t border-white/10">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-semibold text-zinc-200">Teclado e Mouse</h3>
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

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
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
                              className={`min-w-[96px] px-2 py-1 rounded border font-mono text-[11px] cursor-pointer whitespace-nowrap shrink-0 ${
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
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onEnterCombat}
                    className={`min-h-[48px] px-6 py-2.5 rounded-xl text-sm font-bold tracking-wide inline-flex items-center justify-center gap-2 shadow-xl transition-colors cursor-pointer whitespace-nowrap ${
                      gameMode === 'multiplayer'
                        ? 'bg-emerald-400 hover:bg-emerald-300 text-zinc-950'
                        : gameMode === 'training'
                          ? 'bg-sky-400 hover:bg-sky-300 text-zinc-950'
                          : gameMode === 'zombies'
                            ? 'bg-rose-500 hover:bg-rose-400 text-white'
                            : 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {gameMode === 'multiplayer'
                      ? 'Entrar no Deathmatch Online'
                      : gameMode === 'training'
                        ? 'Entrar no Treinamento'
                        : gameMode === 'zombies'
                          ? 'Sobreviver aos Zumbis'
                          : 'Entrar em Combate (Solo)'}
                  </button>
                </div>
              </div>
            )}

            {/* TAB 4: AUDIO & HUD */}
            {activeTab === 'audiohud' && (
              <div className="max-w-3xl mx-auto space-y-4">
                <div className="rounded-xl border border-white/12 bg-[#0a0e16]/85 backdrop-blur-md p-5 space-y-5 shadow-2xl">
                  <section className="space-y-2.5">
                    <h2 className="text-xs font-semibold text-zinc-200">Áudio da Simulação</h2>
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

                  <section className="pt-4 border-t border-white/10 space-y-3">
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

                    <div className="space-y-3">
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

                  <section className="pt-4 border-t border-white/10">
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
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onEnterCombat}
                    className={`min-h-[48px] px-6 py-2.5 rounded-xl text-sm font-bold tracking-wide inline-flex items-center justify-center gap-2 shadow-xl transition-colors cursor-pointer whitespace-nowrap ${
                      gameMode === 'multiplayer'
                        ? 'bg-emerald-400 hover:bg-emerald-300 text-zinc-950'
                        : gameMode === 'training'
                          ? 'bg-sky-400 hover:bg-sky-300 text-zinc-950'
                          : gameMode === 'zombies'
                            ? 'bg-rose-500 hover:bg-rose-400 text-white'
                            : 'bg-amber-400 hover:bg-amber-300 text-zinc-950'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {gameMode === 'multiplayer'
                      ? 'Entrar no Deathmatch Online'
                      : gameMode === 'training'
                        ? 'Entrar no Treinamento'
                        : gameMode === 'zombies'
                          ? 'Sobreviver aos Zumbis'
                          : 'Entrar em Combate (Solo)'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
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
                    <tr className="border-b border-white/10 text-[10px] text-zinc-400">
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
                        <td className="py-2 px-2 text-amber-300 font-semibold tabular-nums">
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
