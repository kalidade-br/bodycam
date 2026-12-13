import { Crosshair, Heart, RotateCcw, Shield, Target, Users } from 'lucide-react';
import type {
  TrainingBotStance,
  TrainingConfig,
  TrainingHealthMode,
  TrainingTargetMode,
} from '../types/bodycam';

interface TrainingConfigPanelProps {
  config: TrainingConfig;
  onChange: (next: TrainingConfig) => void;
  compact?: boolean;
  onResetRange?: () => void;
}

const TARGET_OPTIONS: Array<{ id: TrainingTargetMode; label: string }> = [
  { id: 'plates', label: 'Placas' },
  { id: 'bots', label: 'Bots' },
  { id: 'both', label: 'Placas + Bots' },
];

const STANCE_OPTIONS: Array<{ id: TrainingBotStance; label: string }> = [
  { id: 'standing', label: 'Em Pé' },
  { id: 'crouching', label: 'Agachado' },
  { id: 'prone', label: 'Deitado' },
];

const HEALTH_OPTIONS: Array<{ id: TrainingHealthMode; label: string }> = [
  { id: 'standard', label: 'Padrão (100)' },
  { id: 'infinite', label: 'Infinita' },
  { id: 'custom', label: 'Customizada' },
];

const BOT_COUNTS = [1, 2, 3, 4, 5, 6] as const;

export function TrainingConfigPanel({
  config,
  onChange,
  compact = false,
  onResetRange,
}: TrainingConfigPanelProps) {
  const showBots = config.targetMode !== 'plates';
  const btnHeight = compact ? 'min-h-[30px]' : 'min-h-[34px]';
  const textSz = compact ? 'text-[10px]' : 'text-[11px]';

  const patch = (partial: Partial<TrainingConfig>) => {
    onChange({ ...config, ...partial });
  };

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      {/* Target Mode */}
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
            <Target className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            Alvos do Estande
          </span>
          {onResetRange && (
            <button
              type="button"
              onClick={onResetRange}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white/8 hover:bg-white/15 border border-white/15 text-[10px] font-medium text-zinc-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3 text-amber-300" />
              Resetar Alvos
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {TARGET_OPTIONS.map((opt) => {
            const active = config.targetMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ targetMode: opt.id })}
                className={`${btnHeight} px-2 py-1 rounded-md border ${textSz} font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                    : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bot Settings */}
      {showBots && (
        <div className="pt-2.5 border-t border-white/10 space-y-2.5">
          {/* Bot Count */}
          <div>
            <div className="flex items-center justify-between text-[11px] text-zinc-300 mb-1">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Users className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                Quantidade de Bots
              </span>
              <span className="font-mono tabular-nums text-amber-300 font-semibold">
                {config.botCount}
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {BOT_COUNTS.map((cnt) => {
                const active = config.botCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => patch({ botCount: cnt })}
                    className={`${btnHeight} rounded border font-mono text-[11px] tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-amber-400 text-zinc-950 border-amber-300 font-bold'
                        : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {cnt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bot Posture */}
          <div>
            <div className="text-[11px] font-medium text-zinc-300 mb-1">Postura dos Bots</div>
            <div className="grid grid-cols-3 gap-1.5">
              {STANCE_OPTIONS.map((opt) => {
                const active = config.botStance === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => patch({ botStance: opt.id })}
                    className={`${btnHeight} px-2 py-1 rounded-md border ${textSz} font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                        : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bot Combat Toggle */}
          <div>
            <div className="text-[11px] font-medium text-zinc-300 mb-1">
              Comportamento dos Bots
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => patch({ botsShootBack: false })}
                className={`${btnHeight} px-2.5 py-1 rounded-md border ${textSz} font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  !config.botsShootBack
                    ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                    : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                }`}
              >
                <Shield className="w-3 h-3 shrink-0" />
                Parado (Alvo)
              </button>
              <button
                type="button"
                onClick={() => patch({ botsShootBack: true })}
                className={`${btnHeight} px-2.5 py-1 rounded-md border ${textSz} font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  config.botsShootBack
                    ? 'bg-red-500 text-white border-red-400 font-semibold'
                    : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                }`}
              >
                <Crosshair className="w-3 h-3 shrink-0" />
                Combate Real (Atira)
              </button>
            </div>
          </div>

          {/* Bot Health Mode */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
                <Heart className="w-3.5 h-3.5 text-red-400 shrink-0" />
                Vida dos Bots
              </span>
              <span className="font-mono tabular-nums text-[10px] text-zinc-300">
                {config.botHealthMode === 'infinite'
                  ? 'Infinita (∞)'
                  : config.botHealthMode === 'custom'
                    ? `${config.botCustomHealth} HP`
                    : '100 HP'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {HEALTH_OPTIONS.map((opt) => {
                const active = config.botHealthMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => patch({ botHealthMode: opt.id })}
                    className={`${btnHeight} px-2 py-1 rounded-md border ${textSz} font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-amber-400 text-zinc-950 border-amber-300 font-semibold'
                        : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {config.botHealthMode === 'custom' && (
              <div className="mt-2 flex items-center gap-2.5 bg-black/35 border border-white/10 rounded-md px-2.5 py-1.5">
                <input
                  type="range"
                  min={20}
                  max={1000}
                  step={10}
                  value={config.botCustomHealth}
                  onChange={(e) => patch({ botCustomHealth: Number(e.target.value) })}
                  className="optics-slider flex-1"
                  aria-label="Vida customizada dos bots"
                />
                <span className="font-mono tabular-nums text-[11px] font-semibold text-amber-300 min-w-[56px] text-right">
                  {config.botCustomHealth} HP
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Player Health Mode */}
      <div className="pt-2.5 border-t border-white/10">
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
            <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            Sua Vida (Jogador)
          </span>
          <span className="font-mono tabular-nums text-[10px] text-zinc-300">
            {config.playerHealthMode === 'infinite'
              ? 'Infinita (∞)'
              : config.playerHealthMode === 'custom'
                ? `${config.playerCustomHealth} HP`
                : '100 HP'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {HEALTH_OPTIONS.map((opt) => {
            const active = config.playerHealthMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ playerHealthMode: opt.id })}
                className={`${btnHeight} px-2 py-1 rounded-md border ${textSz} font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-emerald-400 text-zinc-950 border-emerald-300 font-semibold'
                    : 'bg-white/5 text-zinc-200 border-white/10 hover:bg-white/10'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        {config.playerHealthMode === 'custom' && (
          <div className="mt-2 flex items-center gap-2.5 bg-black/35 border border-white/10 rounded-md px-2.5 py-1.5">
            <input
              type="range"
              min={20}
              max={1000}
              step={10}
              value={config.playerCustomHealth}
              onChange={(e) => patch({ playerCustomHealth: Number(e.target.value) })}
              className="optics-slider flex-1"
              aria-label="Vida customizada do jogador"
            />
            <span className="font-mono tabular-nums text-[11px] font-semibold text-emerald-300 min-w-[56px] text-right">
              {config.playerCustomHealth} HP
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
