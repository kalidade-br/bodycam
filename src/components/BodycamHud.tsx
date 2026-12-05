import { useEffect, useState, type CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  createDefaultHudLayout,
  formatInputCode,
  type ControlSettings,
  type HudElementTransform,
  type HudLayoutConfig,
  type OpticsConfig,
  type TacticalDeviceMode,
  type TelemetryState,
} from '../types/bodycam';

interface BodycamHudProps {
  telemetry: TelemetryState;
  optics: OpticsConfig;
  controls?: ControlSettings;
  isLocked: boolean;
  hudLayout?: HudLayoutConfig;
  onRedeploy?: () => void;
  onSelectTacticalDevice?: (mode: TacticalDeviceMode) => void;
  reticleRef?: React.RefObject<HTMLDivElement | null>;
}

const DEFAULT_LAYOUT = createDefaultHudLayout();

function hudPanelStyle(t: HudElementTransform, origin: string): CSSProperties {
  return {
    transform: `translate3d(${t.offsetX}px, ${t.offsetY}px, 0) scale(${t.scale})`,
    transformOrigin: origin,
    opacity: t.opacity,
  };
}

function formatRecordingClock(totalTenths: number): string {
  const hrs = Math.floor(totalTenths / 36000);
  const mins = Math.floor((totalTenths % 36000) / 600);
  const secs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatTimestamp(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

function headingCardinal(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

function RecordingStamp({ isRecording, isDead, isLocked }: { isRecording: boolean; isDead: boolean; isLocked: boolean }) {
  const [clockText, setClockText] = useState(() => formatTimestamp(new Date()));
  const [recTenths, setRecTenths] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockText(formatTimestamp(new Date()));
      if (isRecording) {
        setRecTenths((prev) => prev + 1);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [isRecording]);

  return (
    <>
      <div className="flex items-center justify-end gap-2 text-[11px] sm:text-xs font-semibold tracking-wider tabular-nums">
        <span className={isDead ? 'text-red-500' : isLocked ? 'text-red-500' : 'text-zinc-400'}>
          {isDead ? 'NO SIG' : isLocked ? 'REC' : 'STBY'}
        </span>
        <span className="text-white/30" aria-hidden="true">·</span>
        <span className="text-zinc-100">{formatRecordingClock(recTenths)}</span>
      </div>
      <div className="mt-0.5 text-[10px] sm:text-xs tabular-nums text-zinc-300">{clockText}</div>
    </>
  );
}

export function BodycamHud({
  telemetry,
  optics,
  controls,
  isLocked,
  hudLayout = DEFAULT_LAYOUT,
  onRedeploy,
  onSelectTacticalDevice,
  reticleRef,
}: BodycamHudProps) {

  const reticleSpread = Math.min(18, telemetry.speedMs * 2.1) * (telemetry.isAiming ? 0.25 : 1);
  const compactTouchHud = optics.touchControls;
  const lowAmmo =
    telemetry.ammo <= (optics.selectedWeapon === 'sniper' ? 1 : optics.selectedWeapon === 'ak' ? 6 : 3);
  const lowHp = telemetry.playerHp <= 40;
  const isLaserMode = optics.tacticalDevice === 'laser';
  const switchDeviceKey = formatInputCode(controls?.keyBindings.switchTacticalMode ?? 'KeyL');
  const weaponDisplayName =
    optics.selectedWeapon === 'ak'
      ? 'AK-74'
      : optics.selectedWeapon === 'sniper'
        ? 'M24 SNIPER'
        : 'GLOCK 19';
  const caliberDisplayName =
    optics.selectedWeapon === 'ak'
      ? '5.45×39 AUTO'
      : optics.selectedWeapon === 'sniper'
        ? '7.62×51 BOLT'
        : '9×19 SEMI';

  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-3 sm:p-6 font-mono text-white/90">
      <div className="pointer-events-none absolute inset-3 sm:inset-6 border border-white/[0.04]" aria-hidden="true" />

      {/* Top Row: Compass/Squad (Left) & Authentic Bodycam OSD Stamp (Right) */}
      <div className="relative z-10 flex items-start justify-between gap-2 sm:gap-4">
        <div
          className="bg-black/72 border border-white/12 px-2.5 py-2 sm:px-3.5 sm:py-2.5 rounded-md max-w-[46%] sm:max-w-none will-change-transform"
          style={hudPanelStyle(hudLayout.topLeft, 'top left')}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] sm:text-xs tracking-wide tabular-nums text-zinc-200">
            <span className="text-amber-400 font-semibold">
              {String(Math.round(telemetry.headingDeg)).padStart(3, '0')}° {headingCardinal(telemetry.headingDeg)}
            </span>
            <span className="text-white/25" aria-hidden="true">/</span>
            <span>{telemetry.distanceTraveled.toFixed(1)}m</span>
            {!compactTouchHud && (
              <>
                <span className="text-white/25" aria-hidden="true">/</span>
                <span>ALT {telemetry.altitude.toFixed(1)}m</span>
              </>
            )}
          </div>
          {!compactTouchHud ? (
            <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400 tabular-nums">
              <span className="text-red-400/90">HOSTILE {telemetry.enemiesRemaining}</span>
              {optics.irNightMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-300">IR SENSOR</span>
                </>
              )}
            </div>
          ) : (
            <div className="mt-1.5 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[10px] tabular-nums">
                <span className={lowHp ? 'text-red-400 font-semibold' : 'text-emerald-300 font-semibold'}>
                  HP {telemetry.playerHp}
                </span>
                <span className={lowAmmo ? 'text-red-400 font-semibold' : 'text-amber-300 font-semibold'}>
                  {telemetry.isReloading ? 'RLD' : `${telemetry.ammo}/${telemetry.maxAmmo}`}
                </span>
              </div>
              <div className="h-1 w-full bg-white/10 rounded-xs overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-75 ${lowHp ? 'bg-red-500' : 'bg-emerald-400'}`}
                  style={{ width: `${Math.max(0, Math.min(100, telemetry.playerHp))}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Bodycam Date/Time & REC Stamp */}
        <div
          className="bg-black/72 border border-white/12 px-2.5 py-2 sm:px-3.5 sm:py-2.5 rounded-md text-right max-w-[46%] sm:max-w-none will-change-transform"
          style={hudPanelStyle(hudLayout.topRight, 'top right')}
        >
          <RecordingStamp isRecording={isLocked && !telemetry.isDead} isDead={telemetry.isDead} isLocked={isLocked} />
          <div className="mt-0.5 text-[10px] sm:text-[11px] text-zinc-400 tracking-wide">
            {compactTouchHud
              ? `E:${telemetry.enemiesRemaining} · ${telemetry.fps} FPS`
              : `BODYCAM AXON-01 · ${weaponDisplayName} · ${telemetry.fps} FPS`}
          </div>
        </div>
      </div>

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

      {/* KIA / Signal Lost Overlay */}
      {telemetry.isDead && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-xs p-6">
          <div className="max-w-sm w-full bg-zinc-950/95 border border-red-500/40 rounded-xl p-6 text-center shadow-2xl">
            <div className="text-xs font-semibold tracking-[0.22em] text-red-500">
              AXON-TAC // SIGNAL LOST
            </div>
            <h2 className="mt-2 text-xl font-bold text-white tracking-tight">OPERATOR KIA</h2>
            <p className="mt-1.5 text-xs text-zinc-400">
              Bodycam feed interrupted after fatal trauma. Redeploy squad to Sector 09.
            </p>
            <button
              type="button"
              onClick={onRedeploy}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold tracking-wider cursor-pointer transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              REDEPLOY TO TRENCH
            </button>
          </div>
        </div>
      )}

      {/* Bottom Row (Desktop) */}
      {!compactTouchHud && !telemetry.isDead && (
        <div className="relative z-10 flex items-end justify-between gap-4">
          {/* Left: Health, Locomotion & Stance */}
          <div
            className="bg-black/72 border border-white/12 px-3.5 py-2.5 rounded-md min-w-[250px] will-change-transform"
            style={hudPanelStyle(hudLayout.bottomLeft, 'bottom left')}
          >
            <div className="flex items-baseline justify-between gap-4">
              <span className={`text-xs font-semibold tracking-wider ${lowHp ? 'text-red-400' : 'text-emerald-300'}`}>
                VITALS {telemetry.playerHp}%
              </span>
              <span className="text-xs font-semibold tracking-wider text-amber-400">
                {telemetry.stance}
              </span>
            </div>

            <div className="mt-1.5 h-1.5 w-full bg-white/10 rounded-xs overflow-hidden">
              <div
                className={`h-full transition-[width] duration-75 ${lowHp ? 'bg-red-500' : 'bg-emerald-400'}`}
                style={{ width: `${Math.max(0, Math.min(100, telemetry.playerHp))}%` }}
              />
            </div>

            <div className="mt-1.5 h-1 w-full bg-white/10 rounded-xs overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-[width] duration-75"
                style={{ width: `${Math.round(telemetry.stamina)}%` }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-300 tabular-nums">
              <span>
                LEAN{' '}
                {Math.abs(telemetry.leanAmount) < 0.08
                  ? 'CENTER'
                  : telemetry.leanAmount < 0
                    ? `L ${Math.abs(Math.round(telemetry.leanAmount * 11))}°`
                    : `R ${Math.round(telemetry.leanAmount * 11)}°`}
              </span>
              <span className="text-white/25" aria-hidden="true">·</span>
              <span
                className={
                  telemetry.flashlightOn
                    ? isLaserMode
                      ? 'text-red-400 font-semibold'
                      : 'text-amber-300 font-semibold'
                    : 'text-zinc-400'
                }
              >
                {isLaserMode ? 'LASER' : 'LIGHT'} {telemetry.flashlightOn ? 'ON' : 'OFF'}
              </span>
            </div>

            <div className="pointer-events-auto mt-2 pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-[10px]">
              <span className="text-zinc-400 tracking-wider">MODO [{switchDeviceKey}]</span>
              <div className="inline-flex items-center gap-1 bg-white/5 p-0.5 rounded border border-white/10">
                <button
                  type="button"
                  onClick={() => onSelectTacticalDevice?.('flashlight')}
                  className={`px-2 py-0.5 rounded-xs font-semibold tracking-wider transition-colors cursor-pointer ${
                    !isLaserMode
                      ? 'bg-amber-400/90 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  LUZ
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTacticalDevice?.('laser')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-xs font-semibold tracking-wider transition-colors cursor-pointer ${
                    isLaserMode
                      ? 'bg-red-500/90 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isLaserMode ? 'bg-white shadow-[0_0_4px_#fff]' : 'bg-red-500/80'
                    }`}
                  />
                  LASER
                </button>
              </div>
            </div>
          </div>

          {/* Right: Ammunition & Optics Readout */}
          <div
            className="bg-black/72 border border-white/12 px-3.5 py-2.5 rounded-md text-right min-w-[230px] will-change-transform"
            style={hudPanelStyle(hudLayout.bottomRight, 'bottom right')}
          >
            <div className="flex items-baseline justify-end gap-2.5 tabular-nums">
              <span className="text-[11px] text-zinc-400">
                {caliberDisplayName}
              </span>
              <span className={`text-lg font-bold ${lowAmmo ? 'text-red-400' : 'text-white'}`}>
                {telemetry.isReloading ? 'RELOAD' : `${telemetry.ammo}`}
              </span>
              {!telemetry.isReloading && (
                <span className="text-xs text-zinc-400">/ {telemetry.maxAmmo}</span>
              )}
            </div>
            <div className="mt-1 flex items-center justify-end gap-2 text-[11px] tabular-nums text-zinc-400">
              <span>{telemetry.isAiming ? 'ADS ACTIVE' : 'HIP READY'}</span>
              <span aria-hidden="true">·</span>
              <span>{telemetry.drawCalls} DRAW</span>
              {isLocked && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-zinc-300">ESC MENU</span>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
