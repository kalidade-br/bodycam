import { Maximize, RotateCcw, RotateCw, Smartphone } from 'lucide-react';
import { useState } from 'react';
import {
  LOADING_SCREEN_IMAGE_URL,
  resolvePublicAssetUrl,
  type BootLoadProgress,
} from '../types/bodycam';

interface LoadingScreenProps {
  progress: BootLoadProgress;
  isFadingOut: boolean;
  waitingForLandscape?: boolean;
  hideStages?: boolean;
  onRequestLandscapeFullscreen?: () => void;
  onRetry: () => void;
}

export function LoadingScreen({
  progress,
  isFadingOut,
  waitingForLandscape = false,
  onRequestLandscapeFullscreen,
  onRetry,
}: LoadingScreenProps) {
  const [imageError, setImageError] = useState(false);
  const backdropUrl = resolvePublicAssetUrl(LOADING_SCREEN_IMAGE_URL);
  const clampedPercent = Math.max(0, Math.min(100, Math.round(progress.percent)));

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Carregando Bodycam 3D"
      className={`fixed inset-0 z-50 overflow-hidden bg-zinc-200 select-none transition-opacity duration-500 ease-out ${
        isFadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100 pointer-events-auto'
      }`}
    >
      {/* Bright atmospheric fallback backdrop */}
      <div
        className="absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,#f4f4f5_0%,#d4d4d8_60%,#a1a1aa_100%)]"
        aria-hidden="true"
      />

      {!imageError && (
        <img
          src={backdropUrl}
          alt="Bodycam 3D"
          referrerPolicy="no-referrer"
          onError={() => setImageError(true)}
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
      )}

      {/* Subtle bottom-only contrast fade so the bright background stays vivid and legible */}
      <div
        className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-black/50 via-black/15 to-transparent pointer-events-none"
        aria-hidden="true"
      />

      {/* Minimalist Bottom Progress Dock (no creator text, no stage descriptions) */}
      <div className="absolute inset-x-0 bottom-0 z-10 flex flex-col items-center px-5 pb-5 sm:px-8 sm:pb-7">
        <div className="w-full max-w-md">
          {waitingForLandscape ? (
            <div className="flex flex-col items-center text-center bg-zinc-950/75 border border-white/20 rounded-xl px-5 py-4 backdrop-blur-md shadow-2xl">
              <div className="relative flex items-center justify-center w-12 h-12 rounded-full bg-amber-400/20 border border-amber-400/45 text-amber-300 mb-2.5">
                <Smartphone className="w-6 h-6 -rotate-90 animate-pulse" />
                <RotateCw className="w-3.5 h-3.5 absolute -right-1 -top-1 text-amber-400" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-white tracking-wide">
                Vire a tela para iniciar
              </p>
              <p className="mt-1 text-xs text-zinc-200 max-w-sm leading-relaxed">
                Gire seu dispositivo para o modo paisagem (horizontal) para começar.
              </p>
              {onRequestLandscapeFullscreen && (
                <button
                  type="button"
                  onClick={onRequestLandscapeFullscreen}
                  className="mt-3.5 min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold tracking-wide cursor-pointer transition-colors"
                >
                  <Maximize className="w-4 h-4" />
                  Abrir Tela Cheia e Virar
                </button>
              )}
            </div>
          ) : (
            <div className="bg-zinc-950/65 backdrop-blur-md border border-white/20 rounded-xl px-4 py-3 shadow-2xl">
              <div className="flex items-center gap-3.5">
                <div
                  className="flex-1 h-2 rounded-full bg-white/15 overflow-hidden"
                  role="progressbar"
                  aria-valuenow={clampedPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full w-full transition-transform duration-200 ease-out origin-left ${
                      progress.hasError
                        ? 'bg-red-500'
                        : 'bg-gradient-to-r from-red-500 via-amber-400 to-white'
                    }`}
                    style={{ transform: `scaleX(${Math.max(0.02, clampedPercent / 100)})` }}
                  />
                </div>
                <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums shrink-0 min-w-[3.2ch] text-right">
                  {clampedPercent}%
                </span>
              </div>

              {progress.hasError && (
                <div className="mt-3 flex justify-center">
                  <button
                    type="button"
                    onClick={onRetry}
                    className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold tracking-wide cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Tentar Novamente
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
