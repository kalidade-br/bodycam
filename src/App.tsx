import type { User } from 'firebase/auth';
import { Target, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BodycamHud } from './components/BodycamHud';
import {
  BodycamViewport,
  type MultiplayerViewportBridge,
  type TabletInteractionBridge,
  type TrainingViewportBridge,
} from './components/BodycamViewport';
import { HudCustomizerOverlay } from './components/HudCustomizerOverlay';
import { LoadingScreen } from './components/LoadingScreen';
import { MobileControls } from './components/MobileControls';
import {
  MultiplayerOverlays,
  type MultiplayerDeathBannerState,
} from './components/MultiplayerOverlays';
import { PauseOpticsOverlay } from './components/PauseOpticsOverlay';
import { SafeLobbyScreen } from './components/SafeLobbyScreen';
import { TrainingConfigPanel } from './components/TrainingConfigPanel';
import type { LobbyLoadProgress } from './engine/lobbyScene';
import type { PlayerControllerHandle } from './engine/playerController';
import { MultiplayerClient } from './net/multiplayerClient';
import {
  ensureUserProfile,
  recordMatchStatsToProfile,
  sanitizeCallsign,
  signInWithGoogle,
  signOutGoogle,
  subscribeAuth,
  updateCallsignInProfile,
  type PlayerCareerProfile,
} from './services/profileService';
import {
  getTargetGamepads,
  isPadsBindingActive,
  loadControlSettings,
  loadOpticsConfig,
  loadScreenMode,
  loadSelectedMap,
  loadTrainingConfig,
  saveControlSettings,
  saveOpticsConfig,
  saveScreenMode,
  saveSelectedMap,
  saveTrainingConfig,
  type BootLoadProgress,
  type ControlSettings,
  type MapId,
  type OpticsConfig,
  type ScreenDisplayMode,
  type TabletScreenProjection,
  type TelemetryState,
  type TrainingConfig,
  type WeaponId,
} from './types/bodycam';
import type {
  GameMode,
  KillFeedEvent,
  MatchEndSummary,
  ScoreboardEntry,
} from './types/multiplayer';

interface FullscreenDoc extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDoc;
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

async function enterNativeFullscreen(el: HTMLElement | null): Promise<void> {
  const target = (el ?? document.documentElement) as FullscreenElement;
  try {
    if (target.requestFullscreen) {
      await target.requestFullscreen();
    } else if (target.webkitRequestFullscreen) {
      await target.webkitRequestFullscreen();
    }
  } catch {
    // Ignore fullscreen rejection (e.g. restricted iframe or unsupported browser)
  }
}

async function exitNativeFullscreen(): Promise<void> {
  const doc = document as FullscreenDoc;
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen();
    } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore exit errors
  }
}

function checkIsLandscape(): boolean {
  if (typeof window === 'undefined') return true;
  return window.innerWidth >= window.innerHeight;
}

const INITIAL_TELEMETRY: TelemetryState = {
  fps: 60,
  drawCalls: 0,
  activeMeshes: 0,
  speedMs: 0,
  stance: 'IDLE',
  stamina: 100,
  leanAmount: 0,
  flashlightOn: false,
  altitude: 0,
  headingDeg: 0,
  distanceTraveled: 0,
  isCrouching: false,
  isProne: false,
  isCrawling: false,
  ammo: 30,
  maxAmmo: 30,
  magAmmo: 29,
  chambered: true,
  isReloading: false,
  isCheckingMag: false,
  isInspectingWeapon: false,
  isAiming: false,
  playerHp: 100,
  isDead: false,
  deathDisconnected: false,
  friendlyFireTimer: 0,
  enemiesRemaining: 12,
  alliesRemaining: 0,
};

const INITIAL_BOOT_PROGRESS: BootLoadProgress = {
  ready: false,
  hasError: false,
  percent: 0,
  stageLabel: 'Inicializando simulação tática 3D...',
  stages: {
    world: 'loading',
    audio: 'loading',
    enemies: 'loading',
    ak: 'loading',
    glock: 'loading',
    sniper: 'loading',
    shotgun: 'loading',
    tablet: 'loading',
    shaders: 'loading',
  },
};

const INITIAL_LOBBY_PROGRESS: LobbyLoadProgress = {
  ready: false,
  hasError: false,
  percent: 5,
  stageLabel: 'Preparando lobby seguro 3D...',
};

const GAME_MODE_STORAGE_KEY = 'bodycam_game_mode_v1';
const CALLSIGN_STORAGE_KEY = 'bodycam_callsign_v1';

function loadInitialGameMode(): GameMode {
  try {
    const raw = window.localStorage.getItem(GAME_MODE_STORAGE_KEY);
    if (raw === 'multiplayer' || raw === 'training' || raw === 'zombies' || raw === 'normal') {
      return raw;
    }
    return 'normal';
  } catch {
    return 'normal';
  }
}

function loadInitialCallsign(): string {
  try {
    const raw = window.localStorage.getItem(CALLSIGN_STORAGE_KEY);
    if (raw && raw.trim().length > 0) return sanitizeCallsign(raw);
  } catch {
    // Ignore storage error
  }
  return `SWAT-${Math.floor(100 + Math.random() * 899)}`;
}

export default function App() {
  const [gamePhase, setGamePhase] = useState<'lobby' | 'combat'>('lobby');
  const [gameMode, setGameMode] = useState<GameMode>(() => loadInitialGameMode());
  const [selectedMap, setSelectedMap] = useState<MapId>(() => loadSelectedMap());
  const [callsign, setCallsign] = useState<string>(() => loadInitialCallsign());
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [careerProfile, setCareerProfile] = useState<PlayerCareerProfile | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [optics, setOptics] = useState<OpticsConfig>(() => loadOpticsConfig());
  const [controls, setControls] = useState<ControlSettings>(() => loadControlSettings());
  const [trainingConfig, setTrainingConfig] = useState<TrainingConfig>(() => loadTrainingConfig());
  const [trainingConfigOpen, setTrainingConfigOpen] = useState(false);
  const [hasStartedLoading, setHasStartedLoading] = useState<boolean>(() => checkIsLandscape());
  const [screenMode, setScreenMode] = useState<ScreenDisplayMode>(() => loadScreenMode());
  const [isLocked, setIsLocked] = useState(false);
  const [isCustomizingHud, setIsCustomizingHud] = useState(false);
  const [soldierLoadState, setSoldierLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [lobbyProgress, setLobbyProgress] = useState<LobbyLoadProgress>(INITIAL_LOBBY_PROGRESS);
  const [bootProgress, setBootProgress] = useState<BootLoadProgress>(INITIAL_BOOT_PROGRESS);
  const [showLoadingScreen, setShowLoadingScreen] = useState(true);
  const [loadingFadingOut, setLoadingFadingOut] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [resetSignal, setResetSignal] = useState(0);
  const [retryLoadSignal, setRetryLoadSignal] = useState(0);

  // Multiplayer runtime state
  const [mpConnectionStatus, setMpConnectionStatus] = useState<
    'connecting' | 'connected' | 'disconnected'
  >('disconnected');
  const [mpPingMs, setMpPingMs] = useState(0);
  const [mpRoomId, setMpRoomId] = useState(() =>
    loadSelectedMap() === 'favela' ? 'favela-1' : 'arena-1'
  );
  const [mpLocalPlayerId, setMpLocalPlayerId] = useState<string | null>(null);
  const [mpRemainingSec, setMpRemainingSec] = useState(300);
  const [mpKillLimit, setMpKillLimit] = useState(20);
  const [mpScoreboard, setMpScoreboard] = useState<ScoreboardEntry[]>([]);
  const [mpKillFeed, setMpKillFeed] = useState<KillFeedEvent[]>([]);
  const [mpShowScoreboard, setMpShowScoreboard] = useState(false);
  const [mpDeathBanner, setMpDeathBanner] = useState<MultiplayerDeathBannerState | null>(null);
  const [mpMatchSummary, setMpMatchSummary] = useState<MatchEndSummary | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<PlayerControllerHandle | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);
  const magCheckRef = useRef<HTMLDivElement | null>(null);
  const tabletBridgeRef = useRef<TabletInteractionBridge | null>(null);
  const trainingBridgeRef = useRef<TrainingViewportBridge | null>(null);
  const multiplayerBridgeRef = useRef<MultiplayerViewportBridge | null>(null);
  const multiplayerClientRef = useRef<MultiplayerClient | null>(null);
  const tabletProjectionHandlerRef = useRef<((proj: TabletScreenProjection | null) => void) | null>(null);
  const lastTabletProjectionRef = useRef<TabletScreenProjection | null>(null);
  const autoEnterCombatRef = useRef(false);
  const opticsRef = useRef<OpticsConfig>(optics);
  const callsignRef = useRef<string>(callsign);
  const firebaseUserRef = useRef<User | null>(firebaseUser);
  const mpScoreboardRef = useRef<ScoreboardEntry[]>(mpScoreboard);

  opticsRef.current = optics;
  callsignRef.current = callsign;
  firebaseUserRef.current = firebaseUser;
  mpScoreboardRef.current = mpScoreboard;

  // Start loading only once the viewport reaches landscape orientation
  useEffect(() => {
    if (hasStartedLoading) return;

    const checkOrientation = () => {
      if (checkIsLandscape()) {
        setHasStartedLoading(true);
      }
    };

    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    const orientationApi = typeof screen !== 'undefined' ? screen.orientation : undefined;
    orientationApi?.addEventListener?.('change', checkOrientation);

    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
      orientationApi?.removeEventListener?.('change', checkOrientation);
    };
  }, [hasStartedLoading]);

  // Keep screenMode synced with native browser fullscreen state
  useEffect(() => {
    const onFullscreenChange = () => {
      const active = Boolean(getFullscreenElement());
      setScreenMode((prev) => {
        if (active) return 'fullscreen';
        return prev === 'fullscreen' ? 'normal' : prev;
      });
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
    };
  }, []);

  const handleChangeScreenMode = useCallback((mode: ScreenDisplayMode) => {
    setScreenMode(mode);
    if (mode === 'fullscreen') {
      void enterNativeFullscreen(mainRef.current);
    } else {
      void exitNativeFullscreen();
    }
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const next: ScreenDisplayMode = screenMode === 'fullscreen' ? 'normal' : 'fullscreen';
    setScreenMode(next);
    if (next === 'fullscreen') {
      void enterNativeFullscreen(mainRef.current);
    } else {
      void exitNativeFullscreen();
    }
  }, [screenMode]);

  const handleRequestLandscapeFullscreen = useCallback(async () => {
    setScreenMode('fullscreen');
    await enterNativeFullscreen(mainRef.current);
    try {
      const orientationApi = typeof screen !== 'undefined' ? screen.orientation : undefined;
      if (orientationApi && typeof orientationApi.lock === 'function') {
        await orientationApi.lock('landscape');
      }
    } catch {
      // Orientation lock may not be supported on all browsers
    }
    if (checkIsLandscape()) {
      setHasStartedLoading(true);
    }
  }, []);

  const activePhaseReady = gamePhase === 'lobby' ? lobbyProgress.ready : bootProgress.ready;

  useEffect(() => {
    if (!hasStartedLoading || !activePhaseReady) {
      setShowLoadingScreen(true);
      setLoadingFadingOut(false);
      return;
    }
    const fadeTimer = window.setTimeout(() => {
      setLoadingFadingOut(true);
    }, 280);
    const hideTimer = window.setTimeout(() => {
      setShowLoadingScreen(false);
    }, 780);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [hasStartedLoading, activePhaseReady]);

  const handleChangeControls = useCallback((next: ControlSettings) => {
    setControls(next);
    saveControlSettings(next);
  }, []);

  // Optional Firebase Auth subscription (never blocks guest multiplayer)
  useEffect(() => {
    return subscribeAuth((user) => {
      setFirebaseUser(user);
      if (!user) {
        setCareerProfile(null);
        return;
      }
      void ensureUserProfile(user, callsignRef.current)
        .then((prof) => {
          if (prof) {
            setCareerProfile(prof);
            setCallsign(prof.callsign);
            try {
              window.localStorage.setItem(CALLSIGN_STORAGE_KEY, prof.callsign);
            } catch {
              // Ignore storage error
            }
          }
        })
        .catch(() => {
          // Non-fatal profile sync error
        });
    });
  }, []);

  const handleChangeGameMode = useCallback((mode: GameMode) => {
    setGameMode(mode);
    try {
      window.localStorage.setItem(GAME_MODE_STORAGE_KEY, mode);
    } catch {
      // Ignore storage error
    }
  }, []);

  const handleChangeMap = useCallback((mapId: MapId) => {
    setSelectedMap(mapId);
    saveSelectedMap(mapId);
    setMpRoomId(mapId === 'favela' ? 'favela-1' : 'arena-1');
  }, []);

  const handleChangeCallsign = useCallback((next: string) => {
    setCallsign(next.slice(0, 20));
  }, []);

  const handleCommitCallsign = useCallback(
    (next: string) => {
      const clean = sanitizeCallsign(next, 'SWAT-OP');
      setCallsign(clean);
      try {
        window.localStorage.setItem(CALLSIGN_STORAGE_KEY, clean);
      } catch {
        // Ignore storage error
      }
      if (firebaseUser?.uid) {
        void updateCallsignInProfile(firebaseUser.uid, clean)
          .then(() => {
            setCareerProfile((prev) => (prev ? { ...prev, callsign: clean } : prev));
          })
          .catch(() => {
            // Ignore profile update failure
          });
      }
      multiplayerClientRef.current?.updateProfile(
        clean,
        firebaseUser?.uid ?? null,
        firebaseUser?.photoURL ?? null
      );
    },
    [firebaseUser]
  );

  const handleSignInGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const { profile } = await signInWithGoogle(callsignRef.current);
      if (profile) {
        setCareerProfile(profile);
        setCallsign(profile.callsign);
        try {
          window.localStorage.setItem(CALLSIGN_STORAGE_KEY, profile.callsign);
        } catch {
          // Ignore storage error
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Falha ao entrar com Google.';
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOutGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutGoogle();
      setCareerProfile(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao sair da conta.';
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  useEffect(() => {
    saveOpticsConfig(optics);
  }, [optics]);

  useEffect(() => {
    saveControlSettings(controls);
  }, [controls]);

  useEffect(() => {
    saveTrainingConfig(trainingConfig);
  }, [trainingConfig]);

  useEffect(() => {
    if (screenMode !== 'fullscreen') {
      saveScreenMode(screenMode);
    }
  }, [screenMode]);

  const handleEnterView = useCallback(() => {
    if (!bootProgress.ready) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.focus();
    setIsCustomizingHud(false);
    setTrainingConfigOpen(false);
    setIsLocked(true);

    if (optics.touchControls) {
      return;
    }

    try {
      const maybePromise = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Stay active in drag-look fallback mode
        });
      }
    } catch {
      // Stay active in drag-look fallback mode
    }
  }, [bootProgress.ready, optics.touchControls]);

  const handleOpenMenu = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    setTrainingConfigOpen(false);
    setIsLocked(false);
  }, []);

  const handleOpenTrainingConfig = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    setIsLocked(false);
    setTrainingConfigOpen(true);
  }, []);

  const handleCloseTrainingConfig = useCallback(() => {
    setTrainingConfigOpen(false);
    handleEnterView();
  }, [handleEnterView]);

  const handleResetTrainingRange = useCallback(() => {
    trainingBridgeRef.current?.resetRange();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'KeyB' &&
        gamePhase === 'combat' &&
        gameMode === 'training' &&
        bootProgress.ready &&
        !isCustomizingHud &&
        !telemetry.isDead
      ) {
        e.preventDefault();
        if (trainingConfigOpen) {
          handleCloseTrainingConfig();
        } else if (isLocked) {
          handleOpenTrainingConfig();
        }
        return;
      }

      if (
        e.code === 'Tab' &&
        gamePhase === 'combat' &&
        gameMode === 'multiplayer' &&
        bootProgress.ready &&
        !mpMatchSummary &&
        !isCustomizingHud
      ) {
        e.preventDefault();
        setMpShowScoreboard((prev) => {
          const next = !prev;
          if (next) {
            if (document.pointerLockElement) {
              document.exitPointerLock();
            }
            setIsLocked(false);
          }
          return next;
        });
        return;
      }

      if (e.code === 'Escape') {
        if (trainingConfigOpen) {
          setTrainingConfigOpen(false);
          return;
        }
        if (mpShowScoreboard) {
          setMpShowScoreboard(false);
          return;
        }
        if (isCustomizingHud) {
          setIsCustomizingHud(false);
          return;
        }
        if (isLocked && document.pointerLockElement === null) {
          setIsLocked(false);
          return;
        }
      }
      if (isLocked && !isCustomizingHud && !mpShowScoreboard && !trainingConfigOpen) {
        if (e.code === controls.keyBindings.weaponPrimary) {
          setOptics((prev) => ({ ...prev, selectedWeapon: 'ak' }));
        } else if (e.code === controls.keyBindings.weaponSecondary) {
          setOptics((prev) => ({ ...prev, selectedWeapon: 'glock' }));
        } else if (e.code === controls.keyBindings.weaponTertiary) {
          setOptics((prev) => ({ ...prev, selectedWeapon: 'sniper' }));
        } else if (e.code === controls.keyBindings.weaponQuaternary) {
          setOptics((prev) => ({ ...prev, selectedWeapon: 'shotgun' }));
        } else if (e.code === controls.keyBindings.switchTacticalMode) {
          setOptics((prev) => ({
            ...prev,
            tacticalDevice: prev.tacticalDevice === 'flashlight' ? 'laser' : 'flashlight',
          }));
        }
      }
    };
    const onPointerLockError = () => {
      setIsLocked(true);
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerlockerror', onPointerLockError);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerlockerror', onPointerLockError);
    };
  }, [
    gamePhase,
    gameMode,
    bootProgress.ready,
    mpMatchSummary,
    mpShowScoreboard,
    trainingConfigOpen,
    telemetry.isDead,
    isLocked,
    isCustomizingHud,
    handleOpenTrainingConfig,
    handleCloseTrainingConfig,
    controls.keyBindings.weaponPrimary,
    controls.keyBindings.weaponSecondary,
    controls.keyBindings.weaponTertiary,
    controls.keyBindings.weaponQuaternary,
    controls.keyBindings.switchTacticalMode,
  ]);

  // Auto-enter 1st-person combat as soon as combat world finishes loading after clicking "Entrar em Combate"
  useEffect(() => {
    if (gamePhase !== 'combat' || !bootProgress.ready || !autoEnterCombatRef.current) return;
    autoEnterCombatRef.current = false;
    handleEnterView();
  }, [gamePhase, bootProgress.ready, handleEnterView]);

  // Allow pressing Start on a USB Gamepad to resume from the pause menu
  useEffect(() => {
    if (
      gamePhase !== 'combat' ||
      !bootProgress.ready ||
      isLocked ||
      isCustomizingHud ||
      telemetry.isDead ||
      !controls.gamepadEnabled
    ) {
      return;
    }
    let wasPressed = true; // require fresh press after opening menu
    const id = window.setInterval(() => {
      const pads = getTargetGamepads(controls.gamepadIndex);
      if (pads.length === 0) {
        wasPressed = false;
        return;
      }
      const isPressed = isPadsBindingActive(pads, controls.gamepadBindings.pause);
      if (isPressed && !wasPressed) {
        handleEnterView();
      }
      wasPressed = isPressed;
    }, 80);
    return () => window.clearInterval(id);
  }, [
    gamePhase,
    bootProgress.ready,
    isLocked,
    isCustomizingHud,
    telemetry.isDead,
    controls.gamepadEnabled,
    controls.gamepadIndex,
    controls.gamepadBindings.pause,
    handleEnterView,
  ]);

  // Low-latency WebSocket client lifecycle when in Multiplayer Deathmatch combat
  useEffect(() => {
    if (gamePhase !== 'combat' || gameMode !== 'multiplayer' || !bootProgress.ready) {
      if (multiplayerClientRef.current) {
        multiplayerClientRef.current.disconnect();
        multiplayerClientRef.current = null;
      }
      return;
    }

    const roomIdForMap = selectedMap === 'favela' ? 'favela-1' : 'arena-1';
    const client = new MultiplayerClient(
      {
        t: 'join',
        roomId: roomIdForMap,
        mapId: selectedMap,
        callsign: sanitizeCallsign(callsignRef.current, 'SWAT-OP'),
        uid: firebaseUserRef.current?.uid ?? null,
        photoURL: firebaseUserRef.current?.photoURL ?? null,
        weaponId: opticsRef.current.selectedWeapon,
        tacticalDevice: opticsRef.current.tacticalDevice,
      },
      {
        onConnectionChange: (status) => {
          setMpConnectionStatus(status);
        },
        onPingUpdate: (ping) => {
          setMpPingMs(ping);
        },
        onWelcome: (msg) => {
          setMpRoomId(msg.roomId);
          setMpLocalPlayerId(msg.playerId);
          setMpRemainingSec(msg.match.remainingSec);
          setMpKillLimit(msg.killLimit);
          setMpScoreboard(msg.scoreboard);
          setMpMatchSummary(msg.match.endedSummary);
          setMpDeathBanner(null);
          multiplayerBridgeRef.current?.respawnLocalPlayer(
            msg.spawn.x,
            msg.spawn.z,
            msg.spawn.yaw,
            100
          );
          multiplayerBridgeRef.current?.syncRemotePlayers(msg.players, msg.playerId);
        },
        onSnapshot: (msg) => {
          setMpRemainingSec((prev) => (prev === msg.remainingSec ? prev : msg.remainingSec));
          multiplayerBridgeRef.current?.syncRemotePlayers(msg.players, client.localPlayerId);
        },
        onRoster: (scoreboard, remainingSec) => {
          setMpScoreboard(scoreboard);
          setMpRemainingSec(remainingSec);
        },
        onRemoteFire: (msg) => {
          multiplayerBridgeRef.current?.triggerRemoteFire(
            msg.shooterId,
            msg.weaponId,
            msg.ox,
            msg.oy,
            msg.oz,
            msg.dx,
            msg.dy,
            msg.dz
          );
        },
        onDamaged: (msg) => {
          if (msg.targetId === client.localPlayerId) {
            multiplayerBridgeRef.current?.applyLocalIncomingHit(
              msg.damage,
              msg.ox,
              msg.oz,
              msg.hitZone,
              msg.weaponId,
              msg.hp
            );
          } else {
            multiplayerBridgeRef.current?.triggerRemoteDamaged(
              msg.targetId,
              msg.hp,
              msg.hitZone,
              msg.hx,
              msg.hy,
              msg.hz,
              msg.ox,
              msg.oz,
              msg.isHelmet
            );
          }
        },
        onKilled: (msg) => {
          setMpKillFeed((prev) => [msg.kill, ...prev].slice(0, 8));
          setMpScoreboard(msg.scoreboard);
          if (msg.kill.victimId === client.localPlayerId) {
            multiplayerBridgeRef.current?.markLocalDead();
            setMpDeathBanner({
              killerCallsign: msg.kill.killerCallsign,
              weaponId: msg.kill.weaponId,
              headshot: msg.kill.headshot,
              respawnAtMs: Date.now() + 3800,
            });
          } else {
            multiplayerBridgeRef.current?.triggerRemoteKilled(
              msg.kill.victimId,
              msg.killerX,
              msg.killerZ,
              msg.hitZone,
              msg.hx,
              msg.hy,
              msg.hz,
              msg.kill.headshot
            );
          }
        },
        onRespawn: (playerId, spawn, hp, weaponId) => {
          if (playerId === client.localPlayerId) {
            setMpDeathBanner(null);
            multiplayerBridgeRef.current?.respawnLocalPlayer(spawn.x, spawn.z, spawn.yaw, hp);
          } else {
            const entry = mpScoreboardRef.current.find((s) => s.id === playerId);
            multiplayerBridgeRef.current?.triggerRemoteRespawn(
              playerId,
              spawn.x,
              spawn.y,
              spawn.z,
              spawn.yaw,
              weaponId ?? entry?.weaponId ?? 'ak'
            );
          }
        },
        onMatchEnded: (summary, scoreboard) => {
          if (document.pointerLockElement) {
            document.exitPointerLock();
          }
          setIsLocked(false);
          setMpShowScoreboard(false);
          setMpDeathBanner(null);
          setMpScoreboard(scoreboard);
          setMpMatchSummary(summary);

          const uid = firebaseUserRef.current?.uid;
          if (uid && client.localPlayerId) {
            const mine = scoreboard.find((s) => s.id === client.localPlayerId);
            if (mine) {
              void recordMatchStatsToProfile({
                uid,
                callsign: mine.callsign,
                kills: mine.kills,
                deaths: mine.deaths,
                headshots: mine.headshots,
                rank: mine.rank,
                lastWeapon: opticsRef.current.selectedWeapon,
              })
                .then((updated) => {
                  if (updated) setCareerProfile(updated);
                })
                .catch(() => {
                  // Non-fatal cloud stats error
                });
            }
          }
        },
        onMatchStarted: (msg) => {
          setMpMatchSummary(null);
          setMpDeathBanner(null);
          setMpKillFeed([]);
          setMpRemainingSec(msg.remainingSec);
          setMpKillLimit(msg.killLimit);
          setMpScoreboard(msg.scoreboard);
          multiplayerBridgeRef.current?.resetLocalMatchLoadout(
            msg.spawn.x,
            msg.spawn.z,
            msg.spawn.yaw
          );
          handleEnterView();
        },
      }
    );

    multiplayerClientRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      if (multiplayerClientRef.current === client) {
        multiplayerClientRef.current = null;
      }
    };
  }, [gamePhase, gameMode, selectedMap, bootProgress.ready, handleEnterView]);

  const handleEnterCombatFromLobby = useCallback(() => {
    autoEnterCombatRef.current = true;
    setIsCustomizingHud(false);
    setTrainingConfigOpen(false);
    setIsLocked(false);
    setMpShowScoreboard(false);
    setMpDeathBanner(null);
    setMpMatchSummary(null);
    setMpKillFeed([]);
    setMpScoreboard([]);
    setMpLocalPlayerId(null);
    setTelemetry(INITIAL_TELEMETRY);
    setBootProgress(INITIAL_BOOT_PROGRESS);
    setShowLoadingScreen(true);
    setLoadingFadingOut(false);
    setGamePhase('combat');
  }, []);

  const handleReturnToLobby = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    if (multiplayerClientRef.current) {
      multiplayerClientRef.current.disconnect();
      multiplayerClientRef.current = null;
    }
    autoEnterCombatRef.current = false;
    setIsLocked(false);
    setIsCustomizingHud(false);
    setTrainingConfigOpen(false);
    setMpShowScoreboard(false);
    setMpDeathBanner(null);
    setMpMatchSummary(null);
    setLobbyProgress(INITIAL_LOBBY_PROGRESS);
    setShowLoadingScreen(true);
    setLoadingFadingOut(false);
    setGamePhase('lobby');
  }, []);

  const handleResetPosition = useCallback(() => {
    setResetSignal((n) => n + 1);
  }, []);

  const handleRedeploy = useCallback(() => {
    setResetSignal((n) => n + 1);
    handleEnterView();
  }, [handleEnterView]);

  const handleSelectWeapon = useCallback((weaponId: WeaponId) => {
    setOptics((prev) =>
      prev.selectedWeapon === weaponId ? prev : { ...prev, selectedWeapon: weaponId }
    );
  }, []);

  const handleToggleWeapon = useCallback(() => {
    setOptics((prev) => ({
      ...prev,
      selectedWeapon:
        prev.selectedWeapon === 'ak'
          ? 'glock'
          : prev.selectedWeapon === 'glock'
            ? 'sniper'
            : prev.selectedWeapon === 'sniper'
              ? 'shotgun'
              : 'ak',
    }));
  }, []);

  const handleToggleTacticalDevice = useCallback(() => {
    setOptics((prev) => ({
      ...prev,
      tacticalDevice: prev.tacticalDevice === 'flashlight' ? 'laser' : 'flashlight',
    }));
  }, []);

  const handleTabletProjectionFrame = useCallback((proj: TabletScreenProjection | null) => {
    lastTabletProjectionRef.current = proj;
    tabletProjectionHandlerRef.current?.(proj);
  }, []);

  const registerTabletProjectionHandler = useCallback(
    (handler: ((proj: TabletScreenProjection | null) => void) | null) => {
      tabletProjectionHandlerRef.current = handler;
      if (handler && lastTabletProjectionRef.current) {
        handler(lastTabletProjectionRef.current);
      }
    },
    []
  );

  const handlePointerTablet = useCallback((u: number, v: number, active: boolean) => {
    tabletBridgeRef.current?.setPointer(u, v, active);
  }, []);

  const handleTapTablet = useCallback((u: number, v: number, isAction = false) => {
    tabletBridgeRef.current?.triggerTap(u, v, isAction);
  }, []);

  const isTabletMenuOpen =
    gamePhase === 'combat' &&
    hasStartedLoading &&
    bootProgress.ready &&
    !isLocked &&
    !telemetry.isDead &&
    !isCustomizingHud &&
    !trainingConfigOpen &&
    !mpShowScoreboard &&
    !mpMatchSummary;

  const loadingOverlayProgress: BootLoadProgress =
    gamePhase === 'lobby'
      ? {
          ready: lobbyProgress.ready,
          hasError: lobbyProgress.hasError,
          percent: lobbyProgress.percent,
          stageLabel: lobbyProgress.stageLabel,
          stages: INITIAL_BOOT_PROGRESS.stages,
        }
      : bootProgress;

  const stageClassName =
    screenMode === 'square'
      ? 'relative w-[min(94vw,92dvh)] h-[min(94vw,92dvh)] rounded-xl overflow-hidden border border-white/15 shadow-[0_0_50px_rgba(0,0,0,0.9)] transition-[width,height] duration-200'
      : 'relative w-full h-full';

  return (
    <main
      ref={mainRef}
      className="relative w-screen h-[100dvh] overflow-hidden bg-zinc-950 touch-none flex items-center justify-center"
    >
      <div className={stageClassName}>
        {hasStartedLoading && gamePhase === 'lobby' && (
          <SafeLobbyScreen
            optics={optics}
            controls={controls}
            screenMode={screenMode}
            gameMode={gameMode}
            selectedMap={selectedMap}
            trainingConfig={trainingConfig}
            callsign={callsign}
            careerProfile={careerProfile}
            isGoogleSignedIn={Boolean(firebaseUser)}
            authBusy={authBusy}
            authError={authError}
            isHiddenByEditor={isCustomizingHud}
            onChangeGameMode={handleChangeGameMode}
            onChangeMap={handleChangeMap}
            onChangeTrainingConfig={setTrainingConfig}
            onChangeCallsign={handleChangeCallsign}
            onCommitCallsign={handleCommitCallsign}
            onSignInGoogle={() => void handleSignInGoogle()}
            onSignOutGoogle={() => void handleSignOutGoogle()}
            onChangeOptics={setOptics}
            onChangeControls={handleChangeControls}
            onChangeScreenMode={handleChangeScreenMode}
            onToggleFullscreen={handleToggleFullscreen}
            onOpenHudCustomizer={() => setIsCustomizingHud(true)}
            onLobbyProgress={setLobbyProgress}
            onEnterCombat={handleEnterCombatFromLobby}
            retryLoadSignal={retryLoadSignal}
          />
        )}

        {hasStartedLoading && gamePhase === 'combat' && (
          <BodycamViewport
            optics={optics}
            controls={controls}
            isLocked={isLocked}
            isMenuOpen={isTabletMenuOpen}
            gameMode={gameMode}
            mapId={selectedMap}
            trainingConfig={trainingConfig}
            trainingBridgeRef={trainingBridgeRef}
            multiplayerClientRef={multiplayerClientRef}
            multiplayerBridgeRef={multiplayerBridgeRef}
            onLockChange={setIsLocked}
            onTelemetry={setTelemetry}
            onSoldierLoadState={setSoldierLoadState}
            onBootProgress={setBootProgress}
            onTabletProjectionFrame={handleTabletProjectionFrame}
            tabletBridgeRef={tabletBridgeRef}
            onToggleWeapon={handleToggleWeapon}
            onSelectWeapon={handleSelectWeapon}
            onOpenMenu={handleOpenMenu}
            resetSignal={resetSignal}
            retryLoadSignal={retryLoadSignal}
            canvasRef={canvasRef}
            controllerRef={controllerRef}
            reticleRef={reticleRef}
            magCheckRef={magCheckRef}
          />
        )}

        {gamePhase === 'combat' &&
          hasStartedLoading &&
          bootProgress.ready &&
          (isLocked || telemetry.isDead) &&
          !isCustomizingHud && (
            <BodycamHud
              telemetry={telemetry}
              optics={optics}
              isLocked={isLocked}
              gameMode={gameMode}
              trainingConfig={trainingConfig}
              onOpenTrainingConfig={handleOpenTrainingConfig}
              onRedeploy={handleRedeploy}
              reticleRef={reticleRef}
              magCheckRef={magCheckRef}
            />
          )}

        {gamePhase === 'combat' &&
          gameMode === 'multiplayer' &&
          hasStartedLoading &&
          bootProgress.ready &&
          !isCustomizingHud && (
            <MultiplayerOverlays
              connected={mpConnectionStatus === 'connected'}
              connectionStatus={mpConnectionStatus}
              pingMs={mpPingMs}
              roomId={mpRoomId}
              localPlayerId={mpLocalPlayerId}
              remainingSec={mpRemainingSec}
              killLimit={mpKillLimit}
              scoreboard={mpScoreboard}
              killFeed={mpKillFeed}
              showScoreboard={mpShowScoreboard}
              deathBanner={mpDeathBanner}
              deathDisconnected={telemetry.deathDisconnected}
              matchSummary={mpMatchSummary}
              isSignedIn={Boolean(firebaseUser)}
              touchControls={optics.touchControls}
              onToggleScoreboard={() => {
                setMpShowScoreboard((prev) => {
                  const next = !prev;
                  if (next) {
                    if (document.pointerLockElement) document.exitPointerLock();
                    setIsLocked(false);
                  } else {
                    handleEnterView();
                  }
                  return next;
                });
              }}
              onCloseScoreboard={() => {
                setMpShowScoreboard(false);
                handleEnterView();
              }}
              onReturnToLobby={handleReturnToLobby}
            />
          )}

        {isTabletMenuOpen && (
          <PauseOpticsOverlay
            optics={optics}
            controls={controls}
            telemetry={telemetry}
            soldierLoadState={soldierLoadState}
            screenMode={screenMode}
            gameMode={gameMode}
            trainingConfig={trainingConfig}
            onChangeTrainingConfig={setTrainingConfig}
            onResetTrainingRange={handleResetTrainingRange}
            registerProjectionHandler={registerTabletProjectionHandler}
            onPointerTablet={handlePointerTablet}
            onTapTablet={handleTapTablet}
            onChangeScreenMode={handleChangeScreenMode}
            onToggleFullscreen={handleToggleFullscreen}
            onChangeOptics={setOptics}
            onChangeControls={handleChangeControls}
            onOpenHudCustomizer={() => setIsCustomizingHud(true)}
            onEnterView={handleEnterView}
            onResetPosition={handleResetPosition}
            onReturnToLobby={handleReturnToLobby}
            onRetryModels={() => setRetryLoadSignal((n) => n + 1)}
          />
        )}

        {gamePhase === 'combat' &&
          gameMode === 'training' &&
          hasStartedLoading &&
          bootProgress.ready &&
          trainingConfigOpen &&
          !isCustomizingHud && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
              <div className="w-full max-w-lg rounded-2xl border border-sky-400/35 bg-[#0a0f17]/96 p-5 shadow-2xl space-y-4">
                <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <Target className="w-4 h-4 text-sky-400 shrink-0" />
                    <h2 className="text-sm font-bold text-white tracking-tight">
                      Configurações do Treinamento
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleCloseTrainingConfig}
                    aria-label="Fechar configurações do treinamento"
                    className="w-8 h-8 rounded-lg bg-white/8 hover:bg-white/15 border border-white/15 flex items-center justify-center text-zinc-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <TrainingConfigPanel
                  config={trainingConfig}
                  onChange={setTrainingConfig}
                  onResetRange={handleResetTrainingRange}
                />

                <div className="pt-2 border-t border-white/10 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCloseTrainingConfig}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-zinc-950 text-xs font-bold tracking-wide cursor-pointer whitespace-nowrap"
                  >
                    Voltar ao Estande
                  </button>
                </div>
              </div>
            </div>
          )}
      </div>

      {gamePhase === 'combat' &&
        hasStartedLoading &&
        bootProgress.ready &&
        isLocked &&
        optics.touchControls &&
        !telemetry.isDead &&
        !isCustomizingHud && (
          <MobileControls
            controllerRef={controllerRef}
            isAiming={telemetry.isAiming}
            isInspectingWeapon={Boolean(telemetry.isInspectingWeapon)}
            flashlightOn={telemetry.flashlightOn}
            tacticalDevice={optics.tacticalDevice}
            isCrouching={telemetry.isCrouching}
            isProne={telemetry.isProne}
            isSprinting={telemetry.stance === 'SPRINT'}
            selectedWeapon={optics.selectedWeapon}
            screenMode={screenMode}
            isMultiplayer={gameMode === 'multiplayer'}
            isTraining={gameMode === 'training'}
            nearbyBenchWeapon={telemetry.nearbyBenchWeapon ?? null}
            playerCount={mpScoreboard.length}
            hudLayout={controls.hudLayout}
            onToggleWeapon={handleToggleWeapon}
            onToggleTacticalDevice={handleToggleTacticalDevice}
            onOpenMenu={handleOpenMenu}
            onToggleFullscreen={handleToggleFullscreen}
            onPickupBenchWeapon={() => trainingBridgeRef.current?.pickupBenchWeapon()}
            onOpenTrainingConfig={handleOpenTrainingConfig}
            onToggleScoreboard={() => {
              if (document.pointerLockElement) document.exitPointerLock();
              setIsLocked(false);
              setMpShowScoreboard(true);
            }}
          />
        )}

      {hasStartedLoading && activePhaseReady && isCustomizingHud && (
        <HudCustomizerOverlay
          hudLayout={controls.hudLayout}
          showTouchControls={optics.touchControls}
          onToggleTouchControls={(show) =>
            setOptics((prev) => ({ ...prev, touchControls: show }))
          }
          onChangeHudLayout={(hudLayout) =>
            handleChangeControls({ ...controls, hudLayout })
          }
          onClose={() => setIsCustomizingHud(false)}
        />
      )}

      {showLoadingScreen && (
        <LoadingScreen
          progress={loadingOverlayProgress}
          isFadingOut={loadingFadingOut}
          waitingForLandscape={!hasStartedLoading}
          hideStages={gamePhase === 'lobby'}
          onRequestLandscapeFullscreen={handleRequestLandscapeFullscreen}
          onRetry={() => setRetryLoadSignal((n) => n + 1)}
        />
      )}
    </main>
  );
}
