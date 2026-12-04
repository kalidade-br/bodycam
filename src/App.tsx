import { useCallback, useEffect, useRef, useState } from 'react';
import { BodycamHud } from './components/BodycamHud';
import { BodycamViewport } from './components/BodycamViewport';
import { HudCustomizerOverlay } from './components/HudCustomizerOverlay';
import { MobileControls } from './components/MobileControls';
import { PauseOpticsOverlay } from './components/PauseOpticsOverlay';
import type { PlayerControllerHandle } from './engine/playerController';
import {
  DEFAULT_OPTICS_CONFIG,
  getTargetGamepads,
  isPadsBindingActive,
  loadControlSettings,
  saveControlSettings,
  type ControlSettings,
  type OpticsConfig,
  type TelemetryState,
} from './types/bodycam';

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
  ammo: 30,
  maxAmmo: 30,
  isReloading: false,
  isAiming: false,
  playerHp: 100,
  isDead: false,
  friendlyFireTimer: 0,
  enemiesRemaining: 12,
  alliesRemaining: 0,
};

export default function App() {
  const [optics, setOptics] = useState<OpticsConfig>(DEFAULT_OPTICS_CONFIG);
  const [controls, setControls] = useState<ControlSettings>(() => loadControlSettings());
  const [isLocked, setIsLocked] = useState(false);
  const [isCustomizingHud, setIsCustomizingHud] = useState(false);
  const [soldierLoadState, setSoldierLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [resetSignal, setResetSignal] = useState(0);
  const [retryLoadSignal, setRetryLoadSignal] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<PlayerControllerHandle | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);

  const handleChangeControls = useCallback((next: ControlSettings) => {
    setControls(next);
    saveControlSettings(next);
  }, []);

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
  }, [isLocked, isCustomizingHud, controls.keyBindings.weaponPrimary, controls.keyBindings.weaponSecondary]);

  const handleEnterView = useCallback(() => {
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
  }, [optics.touchControls]);

  const handleOpenMenu = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    setIsLocked(false);
  }, []);

  // Allow pressing Start on a USB Gamepad to resume from the pause menu
  useEffect(() => {
    if (isLocked || isCustomizingHud || telemetry.isDead || !controls.gamepadEnabled) return;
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
    isLocked,
    isCustomizingHud,
    telemetry.isDead,
    controls.gamepadEnabled,
    controls.gamepadIndex,
    controls.gamepadBindings.pause,
    handleEnterView,
  ]);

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
      selectedWeapon: prev.selectedWeapon === 'ak' ? 'glock' : 'ak',
    }));
  }, []);

  return (
    <main className="relative w-screen h-[100dvh] overflow-hidden bg-zinc-950 touch-none">
      <BodycamViewport
        optics={optics}
        controls={controls}
        isLocked={isLocked}
        onLockChange={setIsLocked}
        onTelemetry={setTelemetry}
        onSoldierLoadState={setSoldierLoadState}
        onToggleWeapon={handleToggleWeapon}
        onOpenMenu={handleOpenMenu}
        resetSignal={resetSignal}
        retryLoadSignal={retryLoadSignal}
        canvasRef={canvasRef}
        controllerRef={controllerRef}
        reticleRef={reticleRef}
      />

      {!isCustomizingHud && (
        <BodycamHud
          telemetry={telemetry}
          optics={optics}
          isLocked={isLocked}
          hudLayout={controls.hudLayout}
          onRedeploy={handleRedeploy}
          reticleRef={reticleRef}
        />
      )}

      {isLocked && optics.touchControls && !telemetry.isDead && !isCustomizingHud && (
        <MobileControls
          controllerRef={controllerRef}
          isAiming={telemetry.isAiming}
          flashlightOn={telemetry.flashlightOn}
          isCrouching={telemetry.isCrouching}
          isSprinting={telemetry.stance === 'SPRINT'}
          selectedWeapon={optics.selectedWeapon}
          hudLayout={controls.hudLayout}
          onToggleWeapon={handleToggleWeapon}
          onOpenMenu={handleOpenMenu}
        />
      )}

      {!isLocked && !telemetry.isDead && !isCustomizingHud && (
        <PauseOpticsOverlay
          optics={optics}
          controls={controls}
          soldierLoadState={soldierLoadState}
          onChangeOptics={setOptics}
          onChangeControls={handleChangeControls}
          onOpenHudCustomizer={() => setIsCustomizingHud(true)}
          onEnterView={handleEnterView}
          onResetPosition={handleResetPosition}
          onRetryModels={() => setRetryLoadSignal((n) => n + 1)}
        />
      )}

      {isCustomizingHud && (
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
    </main>
  );
}
