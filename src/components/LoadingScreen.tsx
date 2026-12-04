import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import {
  LOADING_SCREEN_IMAGE_URL,
  resolvePublicAssetUrl,
  type AssetStageStatus,
  type BootLoadProgress,
} from '../types/bodycam';

interface LoadingScreenProps {
  progress: BootLoadProgress;
  isFadingOut: boolean;
  onRetry: () => void;
}

const STAGE_ITEMS: Array<{ key: keyof BootLoadProgress['stages']; label: string }> = [
  { key: 'world', label: 'Mapa' },
  { key: 'enemies', label: 'Inimigos' },
  { key: 'ak', label: 'AK-74' },
  { key: 'glock', label: 'Glock 19' },
  { key: 'audio', label: 'Áudio' },
  { key: 'shaders', label: 'Shaders' },
];

function statusText(status: AssetStageStatus): string {
  if (status === 'ready') return 'OK';
  if (status === 'error') return 'Erro';
  return '...';
}

export function LoadingScreen({ progress, isFadingOut, onRetry }: LoadingScreenProps) {
  const [imageError, setImageError] = useState(false);
  const backdropUrl = resolvePublicAssetUrl(LOADING_SCREEN_IMAGE_URL);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Carregando jogo Bodycam 3D"
      className={`fixed inset-0 z-50 overflow-hidden bg-zinc-950 select-none transition-opacity duration-500 ease-out ${
        isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
      }`}
    >
      {/* Artwork fallback background + main attached cover image */}
      <div
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,#2a0b0b_0%,#09090b_70%)]"
        aria-hidden="true"
      />
      {!imageError && (
        <img
          src={backdropUrl}
          alt="Bodycam 3D — Operadores táticos"
          referrerPolicy="no-referrer"
          onError={() => setImageError(true)}
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
      )}

      {/* Measured contrast scrims at top-left and bottom while preserving central artwork */}
      <div
        className="absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/80 via-black/35 to-transparent pointer-events-none"
        aria-hidden="true"
      />
      <div
        className="absolute inset-x-0 bottom-0 h-[44%] min-h-[220px] bg-gradient-to-t from-black/95 via-black/68 to-transparent pointer-events-none"
        aria-hidden="true"
      />

      {/* Top-Left Creator Credit */}
      <div className="relative z-10 flex items-start justify-between px-5 pt-5 sm:px-8 sm:pt-7">
        <p className="text-xs sm:text-sm font-semibold tracking-[0.22em] text-zinc-100 drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
          CRIADO POR ELVIS GABRIEL
        </p>
      </div>

      {/* Bottom Stack: "3D" directly below [BODYCAM] area + full preload progress bar */}
      <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center px-5 pb-4 sm:px-8 sm:pb-5">
        <div className="mb-2.5 sm:mb-3 text-center">
          <span className="inline-block text-2xl sm:text-4xl font-bold tracking-[0.44em] pl-[0.44em] text-white drop-shadow-[0_3px_18px_rgba(239,68,68,0.75)]">
            3D
          </span>
        </div>

        <div className="w-full max-w-lg">
          <div className="flex items-baseline justify-between gap-4 mb-1.5">
            <span
              className={`text-xs sm:text-[13px] font-medium truncate ${
                progress.hasError ? 'text-red-400' : 'text-zinc-200'
              }`}
            >
              {progress.stageLabel}
            </span>
            <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums shrink-0">
              {progress.percent}%
            </span>
          </div>

          <div
            className="w-full h-1.5 rounded-sm bg-white/15 overflow-hidden"
            role="progressbar"
            aria-valuenow={progress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={`h-full transition-transform duration-200 ease-out origin-left ${
                progress.hasError ? 'bg-red-500' : 'bg-gradient-to-r from-red-600 via-red-500 to-amber-400'
              }`}
              style={{ transform: `scaleX(${Math.max(0.02, progress.percent / 100)})` }}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] font-mono text-zinc-400">
            {STAGE_ITEMS.map((item, index) => {
              const st = progress.stages[item.key];
              const colorClass =
                st === 'ready'
                  ? 'text-zinc-200'
                  : st === 'error'
                    ? 'text-red-400'
                    : 'text-zinc-500';
              return (
                <span key={item.key} className="inline-flex items-center gap-1.5">
                  {index > 0 && (
                    <span className="text-zinc-600" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <span className={colorClass}>
                    {item.label}: {statusText(st)}
                  </span>
                </span>
              );
            })}
          </div>

          {progress.hasError && (
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold tracking-wider cursor-pointer transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Tentar Novamente
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
