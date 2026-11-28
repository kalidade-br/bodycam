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
};

export default function App() {
  const [optics, setOptics] = useState<OpticsConfig>(DEFAULT_OPTICS_CONFIG);
  const [isLocked, setIsLocked] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryState>(INITIAL_TELEMETRY);
  const [resetSignal, setResetSignal] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<PlayerControllerHandle | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && isLocked && document.pointerLockElement === null) {
        setIsLocked(false);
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

    // On touch mode, skip pointer lock so multi-touch controls work freely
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

  return (
    <main className="relative w-screen h-[100dvh] overflow-hidden bg-zinc-950 touch-none">
      <BodycamViewport
        optics={optics}
        isLocked={isLocked}
        onLockChange={setIsLocked}
        onTelemetry={setTelemetry}
        resetSignal={resetSignal}
        canvasRef={canvasRef}
        controllerRef={controllerRef}
      />

      <BodycamHud telemetry={telemetry} optics={optics} isLocked={isLocked} />

      {isLocked && optics.touchControls && (
        <MobileControls
          controllerRef={controllerRef}
          telemetry={telemetry}
          onOpenMenu={handleOpenMenu}
        />
      )}

      {!isLocked && (
        <PauseOpticsOverlay
          optics={optics}
          onChangeOptics={setOptics}
          onEnterView={handleEnterView}
          onResetPosition={handleResetPosition}
        />
      )}
    </main>
  );
}
