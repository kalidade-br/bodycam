import { useCallback, useEffect, useRef, useState } from 'react';
import { BodycamHud } from './components/BodycamHud';
import {
  BodycamViewport,
  type TabletInteractionBridge,
} from './components/BodycamViewport';
import { HudCustomizerOverlay } from './components/HudCustomizerOverlay';
import { LoadingScreen } from './components/LoadingScreen';
import { MobileControls } from './components/MobileControls';
import { PauseOpticsOverlay } from './components/PauseOpticsOverlay';
import { SafeLobbyScreen } from './components/SafeLobbyScreen';
import type { LobbyLoadProgress } from './engine/lobbyScene';
import type { PlayerControllerHandle } from './engine/playerController';
import {
  getTargetGamepads,
  isPadsBindingActive,
  loadControlSettings,
  loadOpticsConfig,
  loadScreenMode,
  saveControlSettings,
  saveOpticsConfig,
  saveScreenMode,
  type BootLoadProgress,
  type ControlSettings,
  type OpticsConfig,
  type ScreenDisplayMode,
  type TabletScreenProjection,
  type TelemetryState,
} from './types/bodycam';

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

export default function App() {
  const [gamePhase, setGamePhase] = useState<'lobby' | 'combat'>('lobby');
  const [optics, setOptics] = useState<OpticsConfig>(() => loadOpticsConfig());
  const [controls, setControls] = useState<ControlSettings>(() => loadControlSettings());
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
  const mainRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<PlayerControllerHandle | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);
  const magCheckRef = useRef<HTMLDivElement | null>(null);
  const tabletBridgeRef = useRef<TabletInteractionBridge | null>(null);
  const tabletProjectionHandlerRef = useRef<((proj: TabletScreenProjection | null) => void) | null>(null);
  const lastTabletProjectionRef = useRef<TabletScreenProjection | null>(null);
  const autoEnterCombatRef = useRef(false);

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

  useEffect(() => {
    saveOpticsConfig(optics);
  }, [optics]);

  useEffect(() => {
    saveControlSettings(controls);
  }, [controls]);

  useEffect(() => {
    if (screenMode !== 'fullscreen') {
      saveScreenMode(screenMode);
    }
  }, [screenMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (isCustomizingHud) {
          setIsCustomizingHud(false);
          return;
        }
        if (isLocked && document.pointerLockElement === null) {
          setIsLocked(false);
          return;
        }
      }
      if (isLocked && !isCustomizingHud) {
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
    isLocked,
    isCustomizingHud,
    controls.keyBindings.weaponPrimary,
    controls.keyBindings.weaponSecondary,
    controls.keyBindings.weaponTertiary,
    controls.keyBindings.weaponQuaternary,
    controls.keyBindings.switchTacticalMode,
  ]);

  const handleEnterView = useCallback(() => {
    if (!bootProgress.ready) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.focus();
    setIsCustomizingHud(false);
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
    setIsLocked(false);
  }, []);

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

  const handleEnterCombatFromLobby = useCallback(() => {
    autoEnterCombatRef.current = true;
    setIsCustomizingHud(false);
    setIsLocked(false);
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
    autoEnterCombatRef.current = false;
    setIsLocked(false);
    setIsCustomizingHud(false);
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
    !isCustomizingHud;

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
            isHiddenByEditor={isCustomizingHud}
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
            onLockChange={setIsLocked}
            onTelemetry={setTelemetry}
            onSoldierLoadState={setSoldierLoadState}
            onBootProgress={setBootProgress}
            onTabletProjectionFrame={handleTabletProjectionFrame}
            tabletBridgeRef={tabletBridgeRef}
            onToggleWeapon={handleToggleWeapon}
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
              onRedeploy={handleRedeploy}
              reticleRef={reticleRef}
              magCheckRef={magCheckRef}
            />
          )}

        {isTabletMenuOpen && (
          <PauseOpticsOverlay
            optics={optics}
            controls={controls}
            telemetry={telemetry}
            soldierLoadState={soldierLoadState}
            screenMode={screenMode}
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
            hudLayout={controls.hudLayout}
            onToggleWeapon={handleToggleWeapon}
            onToggleTacticalDevice={handleToggleTacticalDevice}
            onOpenMenu={handleOpenMenu}
            onToggleFullscreen={handleToggleFullscreen}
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
