import { useEffect, useState } from 'react';
import { Bomb, Hand, RotateCcw, Skull, Sliders, Target } from 'lucide-react';
import {
  getWeaponProfile,
  WEAPON_PROFILES,
  type OpticsConfig,
  type TelemetryState,
  type TrainingConfig,
} from '../types/bodycam';
import type { GameMode } from '../types/multiplayer';
import { WeaponProfileImage } from './WeaponProfileImage';

interface BodycamHudProps {
  telemetry: TelemetryState;
  optics: OpticsConfig;
  isLocked: boolean;
  gameMode?: GameMode;
  trainingConfig?: TrainingConfig;
  onOpenTrainingConfig?: () => void;
  onRedeploy?: () => void;
  reticleRef?: React.RefObject<HTMLDivElement | null>;
  magCheckRef?: React.RefObject<HTMLDivElement | null>;
}

export function BodycamHud({
  telemetry,
  optics,
  isLocked,
  gameMode = 'normal',
  trainingConfig,
  onOpenTrainingConfig,
  onRedeploy,
  reticleRef,
  magCheckRef,
}: BodycamHudProps) {
  const reticleSpread = Math.min(18, telemetry.speedMs * 2.1) * (telemetry.isAiming ? 0.25 : 1);
  const activeWeapon = getWeaponProfile(optics.selectedWeapon);
  const lowAmmo = telemetry.ammo <= Math.max(2, Math.ceil(telemetry.maxAmmo * 0.25));
  const benchWeapon = telemetry.nearbyBenchWeapon
    ? getWeaponProfile(telemetry.nearbyBenchWeapon)
    : null;
  const isBenchEquipped = Boolean(benchWeapon && benchWeapon.id === optics.selectedWeapon);
  const isInfinitePlayerHp = Boolean(telemetry.trainingMaxHp && telemetry.trainingMaxHp >= 999999);
  const [camTimestamp, setCamTimestamp] = useState(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  });
  useEffect(() => {
    if (!isLocked || telemetry.deathDisconnected) return;
    const pad = (n: number) => String(n).padStart(2, '0');
    const tick = () => {
      const d = new Date();
      setCamTimestamp(
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
      );
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [isLocked, telemetry.deathDisconnected]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 font-mono text-white/90">
      {/* Authentic Minimal Body-Worn Camera Timestamp Stamp (top-right, frameless) */}
      {isLocked && !telemetry.deathDisconnected && (
        <div
          className={`absolute ${
            optics.touchControls ? 'top-2.5 right-3 text-[9px]' : 'top-4 right-6 text-[11px]'
          } flex flex-col items-end leading-tight tracking-wider text-white/75 select-none drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]`}
          aria-hidden="true"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shadow-[0_0_6px_rgba(239,68,68,0.9)]" />
            <span className="text-red-400/95">REC</span>
            <span className="text-white/55">·</span>
            <span className="tabular-nums">{camTimestamp}</span>
          </div>
          <div className="flex items-center gap-1.5 text-[9px] text-white/55">
            <span>BWC-04</span>
            <span>·</span>
            <span>{optics.irNightMode ? 'IR-MODE' : 'WIDE'}</span>
            <span className="inline-flex items-center ml-0.5">
              <span className="inline-flex items-center w-4 h-2 border border-white/55 rounded-[1px] p-[1px]">
                <span className={`block h-full rounded-[0.5px] ${telemetry.playerHp <= 30 ? 'w-1/3 bg-red-400/90' : 'w-4/5 bg-white/75'}`} />
              </span>
              <span className="inline-block w-[1.5px] h-1 bg-white/55 rounded-r-[1px]" />
            </span>
          </div>
        </div>
      )}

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
                : lowAmmo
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

      {/* Training Range Compact Telemetry Chip */}
      {gameMode === 'training' && isLocked && !telemetry.isDead && !telemetry.deathDisconnected && (
        <div
          className={`absolute ${
            optics.touchControls ? 'top-14 left-3' : 'top-4 left-5'
          } flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-[#080c13]/82 border border-sky-400/35 backdrop-blur-md shadow-xl text-[11px] tabular-nums`}
        >
          <span className="inline-flex items-center gap-1 text-sky-300 font-bold">
            <Target className="w-3.5 h-3.5" />
            TREINO
          </span>
          <span className="text-white/25">|</span>
          <span>
            HP:{' '}
            <strong className={isInfinitePlayerHp ? 'text-emerald-300' : 'text-white'}>
              {isInfinitePlayerHp ? '∞' : Math.round(telemetry.playerHp)}
            </strong>
          </span>
          <span className="text-white/25">|</span>
          <span>
            Acertos: <strong className="text-amber-300">{telemetry.trainingHits ?? 0}</strong>
          </span>
          <span>
            HS: <strong className="text-red-300">{telemetry.trainingHeadshots ?? 0}</strong>
          </span>
          {(telemetry.trainingLastDamage ?? 0) > 0 && (
            <>
              <span className="text-white/25">|</span>
              <span className="text-emerald-300">
                +{telemetry.trainingLastDamage}
                {telemetry.trainingLastZone ? ` (${telemetry.trainingLastZone})` : ''}
              </span>
            </>
          )}
          {trainingConfig && (
            <>
              <span className="text-white/25 hidden sm:inline">|</span>
              <span className="text-[10px] text-zinc-300 hidden sm:inline">
                {trainingConfig.targetMode === 'plates'
                  ? 'Placas'
                  : trainingConfig.targetMode === 'bots'
                    ? `${trainingConfig.botCount} Bots (${
                        trainingConfig.botStance === 'prone'
                          ? 'Deit.'
                          : trainingConfig.botStance === 'crouching'
                            ? 'Agach.'
                            : 'Em Pé'
                      })`
                    : `Placas + ${trainingConfig.botCount} Bots`}
              </span>
            </>
          )}
          {!optics.touchControls && onOpenTrainingConfig && (
            <button
              type="button"
              onClick={onOpenTrainingConfig}
              className="pointer-events-auto ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-400/20 border border-sky-400/45 text-[10px] text-sky-200 hover:bg-sky-400/30 cursor-pointer whitespace-nowrap"
            >
              <Sliders className="w-3 h-3" />
              [B] Config
            </button>
          )}
        </div>
      )}

      {/* Left 4 Dead Zombie Mode Telemetry Strip */}
      {gameMode === 'zombies' && isLocked && !telemetry.isDead && !telemetry.deathDisconnected && (
        <div
          className={`absolute ${
            optics.touchControls ? 'top-14 left-3' : 'top-4 left-5'
          } flex flex-wrap items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#14070a]/85 border border-rose-500/45 backdrop-blur-md shadow-xl text-[11px] tabular-nums`}
        >
          <span className="inline-flex items-center gap-1.5 text-rose-300 font-bold whitespace-nowrap">
            <Skull className="w-3.5 h-3.5" />
            ONDA {telemetry.zombieWave ?? 1}
          </span>
          <span className="text-white/25">·</span>
          <span className="whitespace-nowrap">
            HP{' '}
            <strong
              className={
                telemetry.playerHp <= 30
                  ? 'text-red-400'
                  : telemetry.playerHp <= 60
                    ? 'text-amber-300'
                    : 'text-emerald-300'
              }
            >
              {Math.round(telemetry.playerHp)}
            </strong>
          </span>
          <span className="text-white/25">·</span>
          <span className="whitespace-nowrap">
            RESTANTES{' '}
            <strong className="text-rose-200">{telemetry.zombiesRemainingInWave ?? 0}</strong>
          </span>
          <span className="text-white/25">·</span>
          <span className="whitespace-nowrap">
            ABATES <strong className="text-amber-300">{telemetry.zombieKills ?? 0}</strong>
          </span>
          {telemetry.zombieBossActive && (
            <>
              <span className="text-white/25">·</span>
              <span className="text-red-300 font-bold tracking-wide whitespace-nowrap">
                BRUTE ATIVO
              </span>
            </>
          )}
          {(telemetry.zombieIntermissionSec ?? 0) > 0 && (
            <>
              <span className="text-white/25">·</span>
              <span className="text-emerald-300 font-semibold whitespace-nowrap">
                PRÓXIMA ONDA EM {telemetry.zombieIntermissionSec}s (+40 HP e MUNIÇÃO)
              </span>
            </>
          )}
        </div>
      )}

      {/* Zombie Horde Incoming Banner */}
      {gameMode === 'zombies' &&
        isLocked &&
        !telemetry.isDead &&
        !telemetry.deathDisconnected &&
        (telemetry.zombieWaveBannerTimer ?? 0) > 0 && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 px-5 py-2.5 rounded-lg bg-[#1c060b]/90 border border-rose-500/60 backdrop-blur-md shadow-2xl text-center">
            <div className="text-xs font-bold tracking-[0.2em] text-rose-400">
              ALERTA DE HORDA · ONDA {telemetry.zombieWave ?? 1}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-200 whitespace-nowrap">
              {telemetry.zombieBossActive
                ? 'Brute infectado detectado na névoa'
                : 'Infectados avançando pelas trincheiras'}
            </div>
          </div>
        )}

      {/* Bench Weapon Pickup Prompt with Hand Icon */}
      {gameMode === 'training' &&
        isLocked &&
        !telemetry.isDead &&
        !telemetry.deathDisconnected &&
        benchWeapon && (
          <div
            className={`absolute left-1/2 -translate-x-1/2 ${
              optics.touchControls ? 'top-16' : 'bottom-24'
            } flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#080c13]/92 border border-amber-400/65 backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.75)]`}
            aria-live="polite"
          >
            <div className="w-9 h-9 rounded-lg bg-amber-400/20 border border-amber-400/70 flex items-center justify-center text-amber-300 shrink-0">
              <Hand className="w-5 h-5" />
            </div>
            <WeaponProfileImage
              weaponId={benchWeapon.id}
              className="w-16 h-8 rounded border border-white/10 shrink-0"
            />
            <div className="min-w-0 pr-1">
              <div className="text-xs font-bold text-white leading-tight whitespace-nowrap">
                {benchWeapon.name}
              </div>
              <div className="text-[10px] text-zinc-400 leading-tight whitespace-nowrap">
                {benchWeapon.caliber}
              </div>
            </div>
            <div
              className={`px-2 py-1 rounded-md border text-[10px] font-bold whitespace-nowrap shrink-0 ${
                isBenchEquipped
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                  : 'bg-amber-400 text-zinc-950 border-amber-300'
              }`}
            >
              {isBenchEquipped
                ? 'Equipada'
                : optics.touchControls
                  ? 'Pegar'
                  : '[E] Pegar'}
            </div>
          </div>
        )}

      {/* Active Weapon Side-Profile HUD Card during live combat */}
      {isLocked && !telemetry.isDead && !telemetry.deathDisconnected && (
        optics.touchControls ? (
          <div
            className="absolute top-2.5 left-3 flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[#080c13]/80 border border-white/15 backdrop-blur-md shadow-lg"
            aria-label={`Arma equipada: ${activeWeapon.name}`}
          >
            <WeaponProfileImage
              weaponId={activeWeapon.id}
              className="w-16 h-8 rounded bg-[#0b0f17] shrink-0"
            />
            <div className="min-w-0 pr-1">
              <div className="text-[10px] font-semibold text-amber-300 leading-tight whitespace-nowrap">
                {activeWeapon.name}
              </div>
              <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums leading-tight whitespace-nowrap">
                <span>
                  <span className={telemetry.ammo === 0 ? 'text-red-400' : lowAmmo ? 'text-amber-300' : 'text-white'}>
                    {telemetry.ammo}
                  </span>
                  <span className="text-zinc-400 text-[10px]">/{telemetry.maxAmmo}</span>
                </span>
                <span className="inline-flex items-center gap-0.5 text-[10px] text-lime-300">
                  <Bomb className="w-2.5 h-2.5" />
                  {telemetry.grenades ?? 0}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="absolute bottom-5 right-6 flex flex-col items-end gap-1.5"
            aria-label={`Arma equipada: ${activeWeapon.name}`}
          >
            <div className="flex items-center gap-3 px-3 py-2 rounded-xl bg-[#080c13]/82 border border-white/14 backdrop-blur-md shadow-2xl">
              <WeaponProfileImage
                weaponId={activeWeapon.id}
                className="w-36 h-14 rounded-lg border border-white/8 shrink-0"
              />
              <div className="text-right min-w-[92px]">
                <div className="text-xs font-bold text-white leading-tight whitespace-nowrap">
                  {activeWeapon.name}
                </div>
                <div className="text-[10px] text-zinc-400 leading-tight whitespace-nowrap">
                  {activeWeapon.caliber}
                </div>
                <div className="mt-1 flex items-baseline justify-end gap-1 tabular-nums">
                  {telemetry.isReloading ? (
                    <span className="text-[11px] font-semibold text-amber-300 tracking-wide">
                      RECARREGANDO
                    </span>
                  ) : (
                    <>
                      <span
                        className={`text-lg font-bold leading-none ${
                          telemetry.ammo === 0
                            ? 'text-red-400'
                            : lowAmmo
                              ? 'text-amber-300'
                              : 'text-white'
                        }`}
                      >
                        {telemetry.ammo}
                      </span>
                      <span className="text-[11px] text-zinc-400">/{telemetry.maxAmmo}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Compact 1-4 Weapon Loadout Strip + Frag Grenade Chip */}
            <div className="flex items-center gap-1.5">
              <div
                className={`flex items-center gap-1 px-2 py-1 rounded-lg border backdrop-blur-md text-[10px] font-bold tabular-nums ${
                  (telemetry.grenades ?? 0) > 0
                    ? 'bg-[#080c13]/82 border-lime-400/40 text-lime-300'
                    : 'bg-[#080c13]/65 border-white/10 text-zinc-500'
                }`}
                title="Granada de Explosão [G]"
              >
                <Bomb className="w-3.5 h-3.5" />
                <span>{telemetry.grenades ?? 0}</span>
                <span className="text-[9px] text-zinc-400">[G]</span>
              </div>
              <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-[#080c13]/75 border border-white/10 backdrop-blur-md">
                {WEAPON_PROFILES.map((wp, idx) => {
                  const active = optics.selectedWeapon === wp.id;
                  return (
                    <div
                      key={wp.id}
                      className={`flex items-center gap-1 px-1.5 py-0.5 rounded border transition-colors ${
                        active
                          ? 'bg-amber-400/20 border-amber-400/70'
                          : 'bg-white/[0.03] border-white/5 opacity-60'
                      }`}
                    >
                      <span
                        className={`text-[9px] font-bold tabular-nums ${
                          active ? 'text-amber-300' : 'text-zinc-400'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <WeaponProfileImage weaponId={wp.id} className="w-9 h-4 rounded-sm" />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )
      )}

      {/* Signal Disconnected Overlay (shown only in Normal/Training solo mode after blackout) */}
      {telemetry.deathDisconnected && gameMode !== 'multiplayer' && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-black p-6">
          <div className="max-w-sm w-full bg-zinc-950/90 border border-red-500/35 rounded-xl p-6 text-center shadow-2xl">
            <div className="text-xs font-semibold tracking-[0.22em] text-red-500">
              {gameMode === 'zombies'
                ? 'SOBREVIVENTE ABATIDO · HORDA'
                : 'SINAL INTERROMPIDO · DESCONECTADO'}
            </div>
            <h2 className="mt-2 text-xl font-bold text-white tracking-tight">
              {gameMode === 'zombies' ? 'DOMINADO PELA HORDA' : 'VOCÊ FOI DESCONECTADO'}
            </h2>
            <p className="mt-1.5 text-xs text-zinc-400">
              {gameMode === 'zombies'
                ? `Você sobreviveu até a Onda ${telemetry.zombieWave ?? 1} e eliminou ${telemetry.zombieKills ?? 0} infectados.`
                : 'Transmissão da câmera corporal encerrada após trauma fatal.'}
            </p>
            <button
              type="button"
              onClick={onRedeploy}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold tracking-wider cursor-pointer transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              {gameMode === 'training'
                ? 'VOLTAR AO ESTANDE'
                : gameMode === 'zombies'
                  ? 'ENFRENTAR HORDA NOVAMENTE'
                  : 'RECONECTAR À TRINCHEIRA'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

