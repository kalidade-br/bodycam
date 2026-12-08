import { RotateCcw } from 'lucide-react';
import type { OpticsConfig, TelemetryState } from '../types/bodycam';
import type { GameMode } from '../types/multiplayer';

interface BodycamHudProps {
  telemetry: TelemetryState;
  optics: OpticsConfig;
  isLocked: boolean;
  gameMode?: GameMode;
  onRedeploy?: () => void;
  reticleRef?: React.RefObject<HTMLDivElement | null>;
  magCheckRef?: React.RefObject<HTMLDivElement | null>;
}

export function BodycamHud({
  telemetry,
  optics,
  isLocked,
  gameMode = 'normal',
  onRedeploy,
  reticleRef,
  magCheckRef,
}: BodycamHudProps) {
  const reticleSpread = Math.min(18, telemetry.speedMs * 2.1) * (telemetry.isAiming ? 0.25 : 1);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 font-mono text-white/90">
      {/* Center Reticle (hidden while aiming down sights or dead) */}
      {optics.showReticle && isLocked && !telemetry.isAiming && !telemetry.isDead && (
        <div
          ref={reticleRef}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center will-change-[left,top]"
          aria-hidden="true"
        >
          <div className="w-1 h-1 rounded-full bg-white/80 shadow-[0_0_4px_rgba(0,0,0,0.9)]" />
          <div
            className="absolute w-2.5 h-[1px] bg-white/45 transition-transform duration-75"
            style={{ transform: `translateX(${-(10 + reticleSpread)}px)` }}
          />
          <div
            className="absolute w-2.5 h-[1px] bg-white/45 transition-transform duration-75"
            style={{ transform: `translateX(${10 + reticleSpread}px)` }}
          />
        </div>
      )}

      {/* Minimal floating ammo count positioned directly above the inspected magazine */}
      {telemetry.isCheckingMag && isLocked && !telemetry.isDead && (
        <div
          ref={magCheckRef}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-full select-none will-change-[left,top]"
          style={{ left: '50%', top: '50%', opacity: 0 }}
          aria-live="polite"
        >
          <span
            className={`text-[11px] font-semibold tabular-nums leading-none tracking-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)] ${
              telemetry.ammo === 0
                ? 'text-red-400'
                : telemetry.ammo <= Math.max(2, Math.ceil(telemetry.maxAmmo * 0.25))
                  ? 'text-amber-300'
                  : 'text-white/95'
            }`}
          >
            {telemetry.magAmmo ?? telemetry.ammo}
            {telemetry.chambered && (
              <span className="text-[9px] text-amber-300/95 ml-0.5">+1</span>
            )}
          </span>
        </div>
      )}

      {/* Signal Disconnected Overlay (shown only in Normal solo mode after blackout) */}
      {telemetry.deathDisconnected && gameMode !== 'multiplayer' && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black p-6">
          <div className="max-w-sm w-full bg-zinc-950/90 border border-red-500/35 rounded-xl p-6 text-center shadow-2xl">
            <div className="text-xs font-semibold tracking-[0.22em] text-red-500">
              SINAL INTERROMPIDO // DESCONECTADO
            </div>
            <h2 className="mt-2 text-xl font-bold text-white tracking-tight">VOCÊ FOI DESCONECTADO</h2>
            <p className="mt-1.5 text-xs text-zinc-400">
              Transmissão da câmera corporal encerrada após trauma fatal.
            </p>
            <button
              type="button"
              onClick={onRedeploy}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold tracking-wider cursor-pointer transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              RECONECTAR À TRINCHEIRA
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

