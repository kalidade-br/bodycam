import { useCallback, useEffect, useRef, useState } from 'react';
import { BodycamHud } from './components/BodycamHud';
import { BodycamViewport } from './components/BodycamViewport';
import { MobileControls } from './components/MobileControls';
import { PauseOpticsOverlay } from './components/PauseOpticsOverlay';
import type { PlayerControllerHandle } from './engine/playerController';
import { DEFAULT_OPTICS_CONFIG, type OpticsConfig, type TelemetryState } from './types/bodycam';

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
  enemiesRemaining: 4,
  alliesRemaining: 0,
};

export default function App() {
  const [optics, setOptics] = useState<OpticsConfig>(DEFAULT_OPTICS_CONFIG);
  const [isLocked, setIsLocked] = useState(false);
  const [soldierLoadState, setSoldierLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [resetSignal, setResetSignal] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<PlayerControllerHandle | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && isLocked && document.pointerLockElement === null) {
        setIsLocked(false);
      } else if (isLocked && e.code === 'Digit1') {
        setOptics((prev) => ({ ...prev, selectedWeapon: 'ak' }));
      } else if (isLocked && e.code === 'Digit2') {
        setOptics((prev) => ({ ...prev, selectedWeapon: 'glock' }));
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
  }, [isLocked]);

  const handleEnterView = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.focus();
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
        isLocked={isLocked}
        onLockChange={setIsLocked}
        onTelemetry={setTelemetry}
        onSoldierLoadState={setSoldierLoadState}
        resetSignal={resetSignal}
        canvasRef={canvasRef}
        controllerRef={controllerRef}
        reticleRef={reticleRef}
      />

      <BodycamHud
        telemetry={telemetry}
        optics={optics}
        isLocked={isLocked}
        onRedeploy={handleRedeploy}
        reticleRef={reticleRef}
      />

      {isLocked && optics.touchControls && !telemetry.isDead && (
        <MobileControls
          controllerRef={controllerRef}
          isAiming={telemetry.isAiming}
          flashlightOn={telemetry.flashlightOn}
          isCrouching={telemetry.isCrouching}
          isSprinting={telemetry.stance === 'SPRINT'}
          selectedWeapon={optics.selectedWeapon}
          onToggleWeapon={handleToggleWeapon}
          onOpenMenu={handleOpenMenu}
        />
      )}

      {!isLocked && !telemetry.isDead && (
        <PauseOpticsOverlay
          optics={optics}
          soldierLoadState={soldierLoadState}
          onChangeOptics={setOptics}
          onEnterView={handleEnterView}
          onResetPosition={handleResetPosition}
        />
      )}
    </main>
  );
}
