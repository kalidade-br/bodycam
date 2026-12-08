import {
  Award,
  CheckCircle2,
  Crosshair,
  Crown,
  LogOut,
  Medal,
  Skull,
  Timer,
  User,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchPlayerProfile, type PlayerCareerProfile } from '../services/profileService';
import { WEAPON_PROFILES, type WeaponId } from '../types/bodycam';
import type {
  KillFeedEvent,
  MatchEndSummary,
  ScoreboardEntry,
} from '../types/multiplayer';

export interface MultiplayerDeathBannerState {
  killerCallsign: string;
  weaponId: WeaponId;
  headshot: boolean;
  respawnAtMs: number;
}

interface MultiplayerOverlaysProps {
  connected: boolean;
  connectionStatus: 'connecting' | 'connected' | 'disconnected';
  pingMs: number;
  roomId: string;
  localPlayerId: string | null;
  remainingSec: number;
  killLimit: number;
  scoreboard: ScoreboardEntry[];
  killFeed: KillFeedEvent[];
  showScoreboard: boolean;
  deathBanner: MultiplayerDeathBannerState | null;
  deathDisconnected: boolean;
  matchSummary: MatchEndSummary | null;
  isSignedIn: boolean;
  touchControls?: boolean;
  onToggleScoreboard: () => void;
  onCloseScoreboard: () => void;
  onReturnToLobby: () => void;
}

function formatClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function weaponShortName(weaponId: WeaponId): string {
  return WEAPON_PROFILES.find((w) => w.id === weaponId)?.name ?? weaponId.toUpperCase();
}

export function MultiplayerOverlays({
  connected,
  connectionStatus,
  pingMs,
  roomId,
  localPlayerId,
  remainingSec,
  killLimit,
  scoreboard,
  killFeed,
  showScoreboard,
  deathBanner,
  deathDisconnected,
  matchSummary,
  isSignedIn,
  touchControls = false,
  onToggleScoreboard,
  onCloseScoreboard,
  onReturnToLobby,
}: MultiplayerOverlaysProps) {
  const [selectedEntry, setSelectedEntry] = useState<ScoreboardEntry | null>(null);
  const [careerProfile, setCareerProfile] = useState<PlayerCareerProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!deathBanner && !matchSummary && killFeed.length === 0) return;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 150);
    return () => window.clearInterval(id);
  }, [deathBanner, matchSummary, killFeed.length]);

  useEffect(() => {
    if (!selectedEntry?.uid) {
      setCareerProfile(null);
      setProfileLoading(false);
      return;
    }
    let cancelled = false;
    setProfileLoading(true);
    void fetchPlayerProfile(selectedEntry.uid)
      .then((prof) => {
        if (!cancelled) {
          setCareerProfile(prof);
          setProfileLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCareerProfile(null);
          setProfileLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedEntry?.uid]);

  useEffect(() => {
    if (!showScoreboard) {
      setSelectedEntry(null);
    }
  }, [showScoreboard]);

  const localStats = scoreboard.find((s) => s.id === localPlayerId) ?? null;
  const leader = scoreboard[0] ?? null;
  const visibleFeed = killFeed.filter((ev) => nowMs - ev.timestamp < 7500).slice(0, 5);
  const respawnRemainingSec = deathBanner
    ? Math.max(0, (deathBanner.respawnAtMs - nowMs) / 1000)
    : 0;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 font-mono text-zinc-100 select-none">
      {/* Top-Center Compact Deathmatch Match Strip */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1 rounded-lg bg-[#090d14]/82 border border-white/12 backdrop-blur-md shadow-lg whitespace-nowrap ${
          touchControls ? 'top-[60px] py-1 px-2.5 text-[10px]' : 'top-3 py-1.5'
        }`}
      >
        <div className="flex items-center gap-1.5 text-[11px]">
          {connected ? (
            <Wifi className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <WifiOff className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
          )}
          <span className="text-zinc-400 uppercase hidden sm:inline">{roomId}</span>
          <span className="text-zinc-500 hidden sm:inline">·</span>
          <span className="tabular-nums text-zinc-300">
            {connectionStatus === 'connected' ? `${pingMs}ms` : 'SYNC...'}
          </span>
        </div>

        <div className="h-3.5 w-px bg-white/12" />

        <div
          className={`flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
            remainingSec <= 30 ? 'text-red-400' : 'text-white'
          }`}
        >
          <Timer className="w-3.5 h-3.5 text-amber-400" />
          {formatClock(remainingSec)}
        </div>

        <div className="h-3.5 w-px bg-white/12" />

        <div className="flex items-center gap-2 text-[11px] tabular-nums">
          <span className="text-zinc-400">
            ALVO <strong className="text-amber-300">{leader?.kills ?? 0}</strong>/{killLimit}
          </span>
          {localStats && (
            <>
              <span className="text-zinc-600">|</span>
              <span className="text-zinc-200">
                #{localStats.rank} · <strong className="text-emerald-300">{localStats.kills}K</strong> /{' '}
                <strong className="text-red-300">{localStats.deaths}D</strong>
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleScoreboard}
          className="pointer-events-auto ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/8 hover:bg-white/16 border border-white/15 text-[10px] font-semibold text-amber-300 cursor-pointer transition-colors"
        >
          <Users className="w-3 h-3" />
          [TAB] {scoreboard.length}
        </button>
      </div>

      {/* Top-Right Compact Kill Feed */}
      {visibleFeed.length > 0 && (
        <div
          className={`absolute right-3 sm:right-4 flex flex-col items-end gap-1 max-w-[320px] ${
            touchControls ? 'top-[104px] sm:top-[64px]' : 'top-14 sm:top-4'
          }`}
        >
          {visibleFeed.map((ev) => {
            const isLocalKiller = ev.killerId === localPlayerId;
            const isLocalVictim = ev.victimId === localPlayerId;
            return (
              <div
                key={ev.id}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#090d14]/82 border border-white/10 backdrop-blur-sm text-[11px] shadow-md"
              >
                <span className={isLocalKiller ? 'text-amber-300 font-semibold' : 'text-zinc-100'}>
                  {ev.killerCallsign}
                </span>
                <span className="text-[10px] text-zinc-400 px-1 rounded bg-white/6">
                  {weaponShortName(ev.weaponId)}
                </span>
                {ev.headshot && <Crosshair className="w-3 h-3 text-red-400 shrink-0" />}
                <span className={isLocalVictim ? 'text-red-300 font-semibold' : 'text-zinc-300'}>
                  {ev.victimCallsign}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Death & Auto-Respawn Banner / Blackout Overlay */}
      {deathBanner && !matchSummary && (
        <div
          className={`absolute inset-0 z-30 flex items-center justify-center p-6 transition-colors duration-300 ${
            deathDisconnected ? 'bg-black/95 pointer-events-auto' : 'bg-transparent pointer-events-none'
          }`}
        >
          <div className="max-w-sm w-full bg-[#090d14]/92 border border-red-500/40 rounded-xl p-5 text-center shadow-2xl backdrop-blur-md">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.18em] text-red-400">
              <Skull className="w-4 h-4" />
              ELIMINADO EM COMBATE
            </div>
            <h2 className="mt-2 text-lg font-bold text-white tracking-tight">
              Abatido por {deathBanner.killerCallsign}
            </h2>
            <p className="mt-1 text-xs text-zinc-300">
              Arma: <span className="text-amber-300">{weaponShortName(deathBanner.weaponId)}</span>
              {deathBanner.headshot && (
                <span className="ml-2 text-red-400 font-semibold">· HEADSHOT</span>
              )}
            </p>
            <div className="mt-4 py-2 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-zinc-200 tabular-nums">
              Respawn automático em{' '}
              <strong className="text-amber-300">{respawnRemainingSec.toFixed(1)}s</strong>
            </div>
          </div>
        </div>
      )}

      {/* Scoreboard & Live Player Roster Modal (TAB) */}
      {showScoreboard && !matchSummary && (
        <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl max-h-[86dvh] flex flex-col rounded-xl border border-white/15 bg-[#090d14]/96 shadow-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 bg-black/40">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-amber-400" />
                  DEATHMATCH ONLINE · SALA {roomId.toUpperCase()}
                </h2>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Tempo restante {formatClock(remainingSec)} · Meta {killLimit} kills · Clique em um
                  jogador para ver o perfil
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseScoreboard}
                className="px-2.5 py-1.5 rounded-md bg-white/8 hover:bg-white/15 border border-white/15 text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Fechar
              </button>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-white/10 overflow-hidden">
              {/* Left: Live Scoreboard Table */}
              <div className="md:col-span-8 overflow-y-auto p-3">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-[10px] text-zinc-400 uppercase">
                      <th className="py-2 px-2">#</th>
                      <th className="py-2 px-2">Operador</th>
                      <th className="py-2 px-2 text-right">Kills</th>
                      <th className="py-2 px-2 text-right">Mortes</th>
                      <th className="py-2 px-2 text-right">K/D</th>
                      <th className="py-2 px-2 text-right">Ping</th>
                      <th className="py-2 px-2 text-right">Perfil</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6">
                    {scoreboard.map((entry) => {
                      const isSelf = entry.id === localPlayerId;
                      const isSelected = selectedEntry?.id === entry.id;
                      const kd =
                        entry.deaths > 0 ? (entry.kills / entry.deaths).toFixed(2) : entry.kills.toFixed(2);
                      return (
                        <tr
                          key={entry.id}
                          onClick={() => setSelectedEntry(entry)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-amber-400/18'
                              : isSelf
                                ? 'bg-white/8 hover:bg-white/12'
                                : 'hover:bg-white/6'
                          }`}
                        >
                          <td className="py-2 px-2 font-semibold tabular-nums text-amber-300">
                            {entry.rank}°
                          </td>
                          <td className="py-2 px-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {entry.photoURL ? (
                                <img
                                  src={entry.photoURL}
                                  alt=""
                                  className="w-5 h-5 rounded-full object-cover border border-white/20 shrink-0"
                                  referrerPolicy="no-referrer"
                                />
                              ) : (
                                <div className="w-5 h-5 rounded-full bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                                  <User className="w-3 h-3 text-zinc-400" />
                                </div>
                              )}
                              <span
                                className={`truncate font-medium ${
                                  isSelf ? 'text-amber-300' : 'text-zinc-100'
                                }`}
                              >
                                {entry.callsign}
                              </span>
                              {entry.isVerified && (
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-sky-400 shrink-0"
                                  aria-label="Conta Google salva"
                                />
                              )}
                              {!entry.alive && (
                                <Skull className="w-3 h-3 text-red-400 shrink-0" aria-label="Morto" />
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-semibold tabular-nums text-emerald-300">
                            {entry.kills}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-red-300">
                            {entry.deaths}
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-zinc-300">{kd}</td>
                          <td className="py-2 px-2 text-right tabular-nums text-zinc-400">
                            {entry.pingMs}ms
                          </td>
                          <td className="py-2 px-2 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEntry(entry);
                              }}
                              className="px-2 py-0.5 rounded bg-white/8 hover:bg-amber-400 hover:text-zinc-950 border border-white/15 text-[10px] font-medium cursor-pointer transition-colors"
                            >
                              Ver
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Right: Selected Operator Profile Dossier */}
              <div className="md:col-span-4 p-4 bg-black/30 overflow-y-auto">
                {selectedEntry ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      {selectedEntry.photoURL ? (
                        <img
                          src={selectedEntry.photoURL}
                          alt=""
                          className="w-11 h-11 rounded-full object-cover border border-amber-400/40"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-white/10 border border-white/15 flex items-center justify-center">
                          <User className="w-5 h-5 text-zinc-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm font-bold text-white truncate">
                            {selectedEntry.callsign}
                          </h3>
                          {selectedEntry.isVerified && (
                            <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          {selectedEntry.isVerified
                            ? 'Conta Google Vinculada'
                            : 'Operador Convidado (Local)'}
                        </p>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-white/5 border border-white/10 space-y-1.5 text-xs">
                      <div className="text-[10px] uppercase text-zinc-400">Partida Atual</div>
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Posição</span>
                        <span className="font-semibold text-amber-300">{selectedEntry.rank}°</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Kills / Mortes</span>
                        <span className="tabular-nums">
                          {selectedEntry.kills} / {selectedEntry.deaths}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Headshots</span>
                        <span className="tabular-nums">{selectedEntry.headshots}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Arma em Uso</span>
                        <span className="text-zinc-200">{weaponShortName(selectedEntry.weaponId)}</span>
                      </div>
                    </div>

                    {selectedEntry.uid && (
                      <div className="p-2.5 rounded-lg bg-sky-500/8 border border-sky-400/25 space-y-1.5 text-xs">
                        <div className="text-[10px] uppercase text-sky-300 font-semibold">
                          Histórico Salvo (Google Cloud)
                        </div>
                        {profileLoading ? (
                          <div className="text-[11px] text-zinc-400">Carregando perfil...</div>
                        ) : careerProfile ? (
                          <>
                            <div className="flex justify-between">
                              <span className="text-zinc-400">Partidas</span>
                              <span className="tabular-nums">{careerProfile.matchesPlayed}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-zinc-400">Vitórias (1°)</span>
                              <span className="tabular-nums text-amber-300 font-semibold">
                                {careerProfile.wins}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-zinc-400">Pódios (Top 3)</span>
                              <span className="tabular-nums">{careerProfile.podiums}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-zinc-400">Kills Totais</span>
                              <span className="tabular-nums text-emerald-300">
                                {careerProfile.kills}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-zinc-400">Mortes Totais</span>
                              <span className="tabular-nums text-red-300">
                                {careerProfile.deaths}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-zinc-400">Headshots Totais</span>
                              <span className="tabular-nums">{careerProfile.headshots}</span>
                            </div>
                          </>
                        ) : (
                          <div className="text-[11px] text-zinc-400">
                            Perfil público ainda sem partidas registradas.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center text-xs text-zinc-400 py-8">
                    <User className="w-7 h-7 text-zinc-500 mb-2" />
                    Selecione qualquer jogador na lista para visualizar o perfil e estatísticas.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* End-of-Match Podium Overlay (1°, 2°, 3° + Full Standings) */}
      {matchSummary && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/82 backdrop-blur-md p-4">
          <div className="w-full max-w-3xl max-h-[90dvh] flex flex-col rounded-xl border border-amber-400/35 bg-[#090d14]/96 shadow-2xl overflow-hidden">
            <div className="shrink-0 px-5 py-4 border-b border-white/10 bg-black/45 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold tracking-[0.2em] text-amber-400 uppercase">
                  FIM DE PARTIDA · DEATHMATCH
                </div>
                <h2 className="text-xl font-bold text-white mt-0.5">
                  {matchSummary.reason === 'kill_limit'
                    ? `Limite de ${matchSummary.killLimit} Kills Atingido`
                    : 'Tempo da Partida Esgotado'}
                </h2>
              </div>
              <div className="text-right text-xs">
                <div className="text-zinc-400">Próxima rodada</div>
                <div className="text-amber-300 font-semibold">Automática (~{matchSummary.nextMatchInSec}s)</div>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
              {/* Top 3 Podium Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {matchSummary.podium.slice(0, 3).map((p) => {
                  const isFirst = p.place === 1;
                  const isSecond = p.place === 2;
                  const borderClass = isFirst
                    ? 'border-amber-400/65 bg-amber-400/12'
                    : isSecond
                      ? 'border-zinc-300/45 bg-zinc-300/8'
                      : 'border-amber-700/55 bg-amber-800/12';
                  const PlaceIcon = isFirst ? Crown : isSecond ? Award : Medal;
                  const iconColor = isFirst
                    ? 'text-amber-300'
                    : isSecond
                      ? 'text-zinc-200'
                      : 'text-amber-500';
                  return (
                    <div
                      key={p.id}
                      className={`rounded-xl border p-3.5 flex flex-col items-center text-center ${borderClass}`}
                    >
                      <PlaceIcon className={`w-6 h-6 ${iconColor}`} />
                      <div className={`mt-1 text-lg font-bold ${iconColor}`}>{p.place}° LUGAR</div>
                      <div className="mt-2 flex items-center gap-1.5 max-w-full">
                        {p.photoURL && (
                          <img
                            src={p.photoURL}
                            alt=""
                            className="w-5 h-5 rounded-full object-cover border border-white/25"
                            referrerPolicy="no-referrer"
                          />
                        )}
                        <span className="text-sm font-semibold text-white truncate">
                          {p.callsign}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-3 text-xs tabular-nums">
                        <span className="text-emerald-300 font-semibold">{p.kills} Kills</span>
                        <span className="text-red-300">{p.deaths} Mortes</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-400 tabular-nums">
                        {p.headshots} Headshots
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Remaining Ranks */}
              {matchSummary.podium.length > 3 && (
                <div className="rounded-lg border border-white/10 bg-white/[0.02] overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[10px] text-zinc-400 uppercase">
                        <th className="py-2 px-3">Posição</th>
                        <th className="py-2 px-3">Operador</th>
                        <th className="py-2 px-3 text-right">Kills</th>
                        <th className="py-2 px-3 text-right">Mortes</th>
                        <th className="py-2 px-3 text-right">HS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/6">
                      {matchSummary.podium.slice(3).map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 px-3 font-semibold text-zinc-300">{p.place}°</td>
                          <td className="py-2 px-3 text-zinc-100">{p.callsign}</td>
                          <td className="py-2 px-3 text-right text-emerald-300 tabular-nums">
                            {p.kills}
                          </td>
                          <td className="py-2 px-3 text-right text-red-300 tabular-nums">
                            {p.deaths}
                          </td>
                          <td className="py-2 px-3 text-right text-zinc-400 tabular-nums">
                            {p.headshots}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10 text-xs">
                <span className="text-zinc-400">
                  {isSignedIn
                    ? 'Estatísticas salvas na sua conta Google (Google Cloud Firestore).'
                    : 'Jogando como convidado. Faça login com Google no Lobby para salvar seu histórico.'}
                </span>
                <button
                  type="button"
                  onClick={onReturnToLobby}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/8 hover:bg-white/16 border border-white/15 text-xs font-medium text-zinc-100 cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Voltar ao Lobby
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
