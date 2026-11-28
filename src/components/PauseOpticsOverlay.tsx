import { Flashlight, Gamepad2, RotateCcw, Shield, Sliders, UserCheck, Volume2, VolumeX } from 'lucide-react';
import {
  createDefaultOpticsConfig,
  SOLDIER_PROFILES,
  WEAPON_PROFILES,
  type LightingPreset,
  type OpticsConfig,
} from '../types/bodycam';

interface PauseOpticsOverlayProps {
  optics: OpticsConfig;
  soldierLoadState: 'loading' | 'ready' | 'error';
  onChangeOptics: (next: OpticsConfig) => void;
  onEnterView: () => void;
  onResetPosition: () => void;
}

const KEY_BINDINGS: Array<{ keys: string; action: string }> = [
  { keys: 'LMB / RMB', action: 'Fire / Aim Down Sights' },
  { keys: 'W A S D', action: 'Move' },
  { keys: 'Shift', action: 'Sprint' },
  { keys: 'Alt', action: 'Slow Tactical Walk' },
  { keys: 'C / Ctrl', action: 'Crouch (Sprint + C to Slide)' },
  { keys: 'Q / E', action: 'Lean Left / Right' },
  { keys: '1 / 2 / R', action: 'AK-47 / 9mm / Reload' },
  { keys: 'Space', action: 'Jump' },
  { keys: 'F', action: 'Toggle Flashlight' },
  { keys: 'Esc', action: 'Open Optics & Calibration' },
];

const TOUCH_BINDINGS: Array<{ keys: string; action: string }> = [
  { keys: 'FIRE / AIM', action: 'Shoot / Toggle Sights' },
  { keys: 'Left Stick', action: 'Walk (Push Up Further to Sprint)' },
  { keys: 'Right Screen', action: 'Drag Anywhere to Look' },
  { keys: 'Crouch', action: 'Toggle Crouch (or Slide on Sprint)' },
  { keys: '< / >', action: 'Toggle Lean Left / Right' },
  { keys: 'AK / 9MM', action: 'Switch Held Weapon' },
  { keys: 'Reload', action: 'Reload Weapon' },
  { keys: 'Jump', action: 'Jump / Climb Barriers' },
];

export function PauseOpticsOverlay({
  optics,
  soldierLoadState,
  onChangeOptics,
  onEnterView,
  onResetPosition,
}: PauseOpticsOverlayProps) {
  const updateField = <K extends keyof OpticsConfig>(key: K, value: OpticsConfig[K]) => {
    onChangeOptics({ ...optics, [key]: value });
  };

  const bindings = optics.touchControls ? TOUCH_BINDINGS : KEY_BINDINGS;

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-8">
      <div className="w-full max-w-4xl max-h-[92dvh] overflow-y-auto bg-zinc-950/92 border border-white/12 rounded-xl shadow-2xl text-zinc-100">
        {/* Top Action Header */}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5 bg-zinc-950/95 backdrop-blur-md border-b border-white/10">
          <div>
            <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-white">
              Frontline Trenches — Sector 09
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-zinc-400">
              Shattered timberline, muddy zig-zag trenches, shell craters, and ruined forward positions.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto">
            <button
              type="button"
              onClick={onResetPosition}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 min-h-[44px] text-xs sm:text-sm font-medium text-zinc-200 bg-white/6 hover:bg-white/12 border border-white/10 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              Reset
            </button>
            <button
              type="button"
              onClick={onEnterView}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-xs sm:text-sm font-semibold text-zinc-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Enter Bodycam View
            </button>
          </div>
        </div>

        {/* Two-Column Body: Side & Weapon Selection + Controls (Left) & Live Optics Calibration (Right) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/10">
          {/* Left Column: Side Selector, Weapon Selector, Controls & Environment */}
          <div className="lg:col-span-5 p-4 sm:p-6 flex flex-col justify-between gap-4">
            {/* Faction / Soldier Side Selection (1.glb vs 3.glb) */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                  <UserCheck className="w-4 h-4 text-amber-400" />
                  <span>Escolher Seu Lado</span>
                </div>
                <span className="font-mono text-[11px] text-zinc-400">
                  {soldierLoadState === 'loading'
                    ? 'Carregando 3D...'
                    : soldierLoadState === 'ready'
                      ? 'Modelos prontos'
                      : 'Erro ao carregar'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {SOLDIER_PROFILES.map((profile) => {
                  const active = optics.selectedSoldier === profile.id;
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      onClick={() => updateField('selectedSoldier', profile.id)}
                      className={`min-h-[64px] px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold tabular-nums">
                        {profile.name}
                      </div>
                      <div
                        className={`mt-1 text-[11px] leading-snug ${
                          active ? 'text-zinc-900 font-medium' : 'text-zinc-400'
                        }`}
                      >
                        {profile.faction}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Weapon Selection (AK-47 / Pistola 9mm) */}
            <div className="pt-3.5 border-t border-white/10">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200 mb-2">
                <Shield className="w-4 h-4 text-amber-400" />
                <span>Arma Principal</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {WEAPON_PROFILES.map((wp) => {
                  const active = optics.selectedWeapon === wp.id;
                  return (
                    <button
                      key={wp.id}
                      type="button"
                      onClick={() => updateField('selectedWeapon', wp.id)}
                      className={`min-h-[44px] px-3 py-2 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-white/18 text-white border-amber-400/70'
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
              <h2 className="text-sm font-semibold text-zinc-200 mb-2.5">
                {optics.touchControls ? 'Touch Controls' : 'Movement Controls'}
              </h2>
              <dl className="space-y-2 text-xs sm:text-sm">
                {bindings.map((item) => (
                  <div key={item.keys} className="flex items-center justify-between gap-3">
                    <dt className="text-zinc-400">{item.action}</dt>
                    <dd className="font-mono text-[11px] sm:text-xs text-zinc-100 bg-white/6 border border-white/10 px-2.5 py-1 rounded whitespace-nowrap">
                      {item.keys}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            {/* Environment Lighting Segmented Selector */}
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

          {/* Right Column: Real-Time Lens Shader & Performance Calibration */}
          <div className="lg:col-span-7 p-4 sm:p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-200">
                <Sliders className="w-4 h-4 text-amber-400" />
                <span>Optics &amp; Shader Calibration</span>
              </div>
              <button
                type="button"
                onClick={() => onChangeOptics(createDefaultOpticsConfig())}
                className="min-h-[36px] px-2 text-xs font-medium text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer"
              >
                Restore Defaults
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
              {/* Field of View */}
              <label className="block">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-300">Camera FOV</span>
                  <span className="font-mono tabular-nums text-zinc-400">{optics.fovDegrees}°</span>
                </div>
                <input
                  type="range"
                  min={85}
                  max={125}
                  step={1}
                  value={optics.fovDegrees}
                  onChange={(e) => updateField('fovDegrees', Number(e.target.value))}
                  className="optics-slider w-full"
                />
              </label>

              {/* Barrel Fisheye Distortion */}
              <label className="block">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-300">Lens Distortion (K1)</span>
                  <span className="font-mono tabular-nums text-zinc-400">
                    {optics.lensDistortion.toFixed(2)}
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

              {/* Radial Chromatic Aberration */}
              <label className="block">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-300">Chromatic Aberration</span>
                  <span className="font-mono tabular-nums text-zinc-400">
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

              {/* CMOS Sensor Grain */}
              <label className="block">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-300">CMOS Sensor Grain</span>
                  <span className="font-mono tabular-nums text-zinc-400">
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

              {/* Optical Vignette */}
              <label className="block">
                <div className="flex justify-between text-xs mb-2">
                  <span className="text-zinc-300">Housing Vignette</span>
                  <span className="font-mono tabular-nums text-zinc-400">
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

              {/* Render Resolution Scale */}
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-zinc-300">Render Scale</span>
                  <span className="font-mono tabular-nums text-zinc-400">{optics.resolutionScale}x</span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-white/5 rounded-md border border-white/8">
                  {[0.75, 1.0, 1.25].map((scale) => (
                    <button
                      key={scale}
                      type="button"
                      onClick={() => updateField('resolutionScale', scale)}
                      className={`min-h-[38px] py-1.5 text-xs font-mono rounded transition-colors cursor-pointer ${
                        optics.resolutionScale === scale
                          ? 'bg-white/15 text-white font-semibold'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {scale}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Feature Toggles */}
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
      </div>
    </div>
  );
}
