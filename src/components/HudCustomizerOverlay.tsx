import {
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  Crosshair,
  Eye,
  Flame,
  Flashlight,
  Move,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
} from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import {
  createDefaultHudLayout,
  type HudElementId,
  type HudElementTransform,
  type HudLayoutConfig,
} from '../types/bodycam';

interface HudCustomizerOverlayProps {
  hudLayout: HudLayoutConfig;
  showTouchControls: boolean;
  onToggleTouchControls: (show: boolean) => void;
  onChangeHudLayout: (next: HudLayoutConfig) => void;
  onClose: () => void;
}

const HUD_LABELS: Record<HudElementId, string> = {
  topLeft: 'Bússola / Status',
  topRight: 'Relógio / REC',
  bottomLeft: 'Vitals / Postura',
  bottomRight: 'Munição / Mira',
  touchTopBar: 'Barra Superior (Optics/Arma)',
  touchJoystick: 'Joystick Movimento',
  touchFire: 'Botão Atirar (FIRE)',
  touchAim: 'Botão Mirar (AIM)',
  touchLean: 'Barra Inclinar (LEAN)',
  touchFlashlight: 'Botão Lanterna',
  touchReload: 'Botão Recarregar',
  touchCrouch: 'Botão Agachar',
  touchJump: 'Botão Pular',
};

function elementStyle(t: HudElementTransform, origin = 'center center'): CSSProperties {
  return {
    transform: `translate3d(${t.offsetX}px, ${t.offsetY}px, 0) scale(${t.scale})`,
    transformOrigin: origin,
    opacity: t.opacity,
  };
}

export function HudCustomizerOverlay({
  hudLayout,
  showTouchControls,
  onToggleTouchControls,
  onChangeHudLayout,
  onClose,
}: HudCustomizerOverlayProps) {
  const [selectedId, setSelectedId] = useState<HudElementId>(
    showTouchControls ? 'touchFire' : 'topLeft'
  );

  const dragState = useRef<{
    id: HudElementId;
    pointerId: number;
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const selectedTransform = hudLayout[selectedId];

  const updateElement = (id: HudElementId, patch: Partial<HudElementTransform>) => {
    onChangeHudLayout({
      ...hudLayout,
      [id]: {
        ...hudLayout[id],
        ...patch,
      },
    });
  };

  const handleDragStart = (id: HudElementId, e: React.PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedId(id);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragState.current = {
      id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origOffsetX: hudLayout[id].offsetX,
      origOffsetY: hudLayout[id].offsetY,
    };
  };

  const handleDragMove = (id: HudElementId, e: React.PointerEvent<HTMLElement>) => {
    const drag = dragState.current;
    if (!drag || drag.id !== id || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = Math.round(e.clientX - drag.startX);
    const dy = Math.round(e.clientY - drag.startY);
    updateElement(id, {
      offsetX: drag.origOffsetX + dx,
      offsetY: drag.origOffsetY + dy,
    });
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (dragState.current && dragState.current.pointerId === e.pointerId) {
      dragState.current = null;
    }
  };

  const resetItem = (id: HudElementId) => {
    updateElement(id, { offsetX: 0, offsetY: 0, scale: 1, opacity: 1 });
  };

  const applyStyleToAll = () => {
    const next = { ...hudLayout };
    (Object.keys(next) as HudElementId[]).forEach((id) => {
      next[id] = {
        ...next[id],
        scale: selectedTransform.scale,
        opacity: selectedTransform.opacity,
      };
    });
    onChangeHudLayout(next);
  };

  const highlightClass = (id: HudElementId) =>
    selectedId === id
      ? 'ring-2 ring-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.35)]'
      : 'ring-1 ring-white/25 hover:ring-amber-300/60';

  return (
    <div className="fixed inset-0 z-30 bg-black/30 backdrop-blur-[1px] select-none touch-none overflow-hidden">
      {/* Subtle alignment grid */}
      <div
        className="pointer-events-none fixed inset-3 sm:inset-6 border border-dashed border-amber-400/25"
        aria-hidden="true"
      />

      {/* Top Left HUD Preview */}
      <div
        onPointerDown={(e) => handleDragStart('topLeft', e)}
        onPointerMove={(e) => handleDragMove('topLeft', e)}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        style={elementStyle(hudLayout.topLeft, 'top left')}
        className={`fixed top-3 left-3 sm:top-6 sm:left-6 z-30 cursor-grab active:cursor-grabbing bg-black/80 border border-white/15 px-3 py-2 rounded-md font-mono text-white will-change-transform ${highlightClass('topLeft')}`}
      >
        <div className="text-[11px] text-amber-400 font-semibold">000° N / 12.4m</div>
        <div className="text-[10px] text-zinc-400">HOSTILE 12</div>
      </div>

      {/* Top Right HUD Preview */}
      <div
        onPointerDown={(e) => handleDragStart('topRight', e)}
        onPointerMove={(e) => handleDragMove('topRight', e)}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        style={elementStyle(hudLayout.topRight, 'top right')}
        className={`fixed top-3 right-3 sm:top-6 sm:right-6 z-30 cursor-grab active:cursor-grabbing bg-black/80 border border-white/15 px-3 py-2 rounded-md font-mono text-right text-white will-change-transform ${highlightClass('topRight')}`}
      >
        <div className="text-[11px] text-red-400 font-semibold">REC · 00:01:24.0</div>
        <div className="text-[10px] text-zinc-400">BODYCAM AXON-01</div>
      </div>

      {/* Desktop Bottom HUD Previews */}
      {!showTouchControls && (
        <>
          <div
            onPointerDown={(e) => handleDragStart('bottomLeft', e)}
            onPointerMove={(e) => handleDragMove('bottomLeft', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.bottomLeft, 'bottom left')}
            className={`fixed bottom-3 left-3 sm:bottom-6 sm:left-6 z-30 cursor-grab active:cursor-grabbing bg-black/80 border border-white/15 px-3.5 py-2.5 rounded-md min-w-[230px] font-mono will-change-transform ${highlightClass('bottomLeft')}`}
          >
            <div className="flex justify-between text-xs font-semibold">
              <span className="text-emerald-300">VITALS 100%</span>
              <span className="text-amber-400">TACTICAL</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full bg-white/15 rounded-xs overflow-hidden">
              <div className="h-full w-4/5 bg-emerald-400" />
            </div>
            <div className="mt-1.5 text-[10px] text-zinc-400">LEAN CENTER · LIGHT OFF</div>
          </div>

          <div
            onPointerDown={(e) => handleDragStart('bottomRight', e)}
            onPointerMove={(e) => handleDragMove('bottomRight', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.bottomRight, 'bottom right')}
            className={`fixed bottom-3 right-3 sm:bottom-6 sm:right-6 z-30 cursor-grab active:cursor-grabbing bg-black/80 border border-white/15 px-3.5 py-2.5 rounded-md min-w-[210px] text-right font-mono will-change-transform ${highlightClass('bottomRight')}`}
          >
            <div className="text-sm font-bold text-white">30 / 30</div>
            <div className="text-[10px] text-zinc-400">5.45×39 AUTO · HIP READY</div>
          </div>
        </>
      )}

      {/* Touch Controls Previews (when Touch Controls enabled or toggled in editor) */}
      {showTouchControls && (
        <>
          {/* Top Bar */}
          <div
            onPointerDown={(e) => handleDragStart('touchTopBar', e)}
            onPointerMove={(e) => handleDragMove('touchTopBar', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={{
              transform: `translate3d(calc(-50% + ${hudLayout.touchTopBar.offsetX}px), ${hudLayout.touchTopBar.offsetY}px, 0) scale(${hudLayout.touchTopBar.scale})`,
              transformOrigin: 'top center',
              opacity: hudLayout.touchTopBar.opacity,
            }}
            className={`fixed top-3 left-1/2 z-30 flex items-center gap-2 cursor-grab active:cursor-grabbing rounded-lg p-0.5 will-change-transform ${highlightClass('touchTopBar')}`}
          >
            <div className="min-w-[44px] min-h-[44px] px-3 flex items-center gap-2 rounded-lg bg-black/75 border border-white/20 text-xs font-mono text-zinc-100">
              <SlidersHorizontal className="w-4 h-4 text-amber-400" />
              <span>OPTICS</span>
            </div>
            <div className="min-w-[44px] min-h-[44px] px-3 flex items-center justify-center rounded-lg bg-black/75 border border-white/20 text-xs font-mono font-semibold text-amber-300">
              AK-74
            </div>
          </div>

          {/* Joystick */}
          <div
            onPointerDown={(e) => handleDragStart('touchJoystick', e)}
            onPointerMove={(e) => handleDragMove('touchJoystick', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchJoystick)}
            className={`fixed bottom-5 left-5 sm:bottom-8 sm:left-8 z-30 w-[124px] h-[124px] rounded-full border border-white/30 bg-black/60 flex items-center justify-center cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchJoystick')}`}
          >
            <div className="w-12 h-12 rounded-full bg-white/30 border border-white/60" />
          </div>

          {/* AIM */}
          <div
            onPointerDown={(e) => handleDragStart('touchAim', e)}
            onPointerMove={(e) => handleDragMove('touchAim', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchAim)}
            className={`fixed bottom-[141px] sm:bottom-[153px] right-[98px] sm:right-[110px] z-30 min-w-[54px] min-h-[54px] rounded-2xl border border-white/25 bg-black/75 text-zinc-100 flex flex-col items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchAim')}`}
          >
            <Crosshair className="w-5 h-5" />
            <span className="text-[10px] font-mono font-semibold">AIM</span>
          </div>

          {/* FIRE */}
          <div
            onPointerDown={(e) => handleDragStart('touchFire', e)}
            onPointerMove={(e) => handleDragMove('touchFire', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchFire)}
            className={`fixed bottom-[134px] sm:bottom-[146px] right-5 sm:right-8 z-30 min-w-[68px] min-h-[68px] rounded-full border-2 border-red-400/80 bg-red-600/60 text-white flex flex-col items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchFire')}`}
          >
            <Flame className="w-5 h-5 text-amber-200" />
            <span className="text-[10px] font-mono font-bold">FIRE</span>
          </div>

          {/* FLASHLIGHT */}
          <div
            onPointerDown={(e) => handleDragStart('touchFlashlight', e)}
            onPointerMove={(e) => handleDragMove('touchFlashlight', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchFlashlight)}
            className={`fixed bottom-[82px] sm:bottom-[94px] right-[164px] sm:right-[176px] z-30 min-w-[44px] min-h-[44px] rounded-xl border border-white/20 bg-black/75 text-zinc-200 flex items-center justify-center cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchFlashlight')}`}
          >
            <Flashlight className="w-4 h-4" />
          </div>

          {/* LEAN */}
          <div
            onPointerDown={(e) => handleDragStart('touchLean', e)}
            onPointerMove={(e) => handleDragMove('touchLean', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchLean)}
            className={`fixed bottom-[82px] sm:bottom-[94px] right-5 sm:right-8 z-30 w-[136px] h-[44px] rounded-xl border border-white/25 bg-black/75 flex items-center justify-center cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchLean')}`}
          >
            <ChevronLeft className="absolute left-1.5 w-4 h-4 text-zinc-400" />
            <ChevronRight className="absolute right-1.5 w-4 h-4 text-zinc-400" />
            <span className="text-[8px] font-mono font-semibold text-zinc-200">LEAN</span>
          </div>

          {/* RELOAD */}
          <div
            onPointerDown={(e) => handleDragStart('touchReload', e)}
            onPointerMove={(e) => handleDragMove('touchReload', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchReload)}
            className={`fixed bottom-5 sm:bottom-8 right-[142px] sm:right-[154px] z-30 min-w-[48px] min-h-[50px] px-2 rounded-xl border border-white/20 bg-black/75 text-zinc-100 flex flex-col items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchReload')}`}
          >
            <RotateCw className="w-4 h-4 text-amber-300" />
            <span className="text-[9px] font-mono">RELOAD</span>
          </div>

          {/* CROUCH */}
          <div
            onPointerDown={(e) => handleDragStart('touchCrouch', e)}
            onPointerMove={(e) => handleDragMove('touchCrouch', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchCrouch)}
            className={`fixed bottom-5 sm:bottom-8 right-[82px] sm:right-[94px] z-30 min-w-[52px] min-h-[50px] px-2.5 rounded-xl border border-white/20 bg-black/75 text-zinc-100 flex flex-col items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchCrouch')}`}
          >
            <ChevronsDown className="w-4 h-4" />
            <span className="text-[9px] font-mono">CROUCH</span>
          </div>

          {/* JUMP */}
          <div
            onPointerDown={(e) => handleDragStart('touchJump', e)}
            onPointerMove={(e) => handleDragMove('touchJump', e)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={elementStyle(hudLayout.touchJump)}
            className={`fixed bottom-5 sm:bottom-8 right-5 sm:right-8 z-30 min-w-[54px] min-h-[54px] rounded-2xl border border-white/25 bg-black/75 text-white flex flex-col items-center justify-center gap-0.5 cursor-grab active:cursor-grabbing will-change-transform ${highlightClass('touchJump')}`}
          >
            <ArrowUp className="w-4 h-4" />
            <span className="text-[9px] font-mono font-semibold">JUMP</span>
          </div>
        </>
      )}

      {/* Center Inspector Card */}
      <div className="pointer-events-auto fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-40 w-[92vw] max-w-md bg-zinc-950/92 border border-white/15 rounded-xl p-4 sm:p-5 shadow-2xl text-zinc-100">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Move className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Editor de HUD</h2>
              <p className="text-[11px] text-zinc-400">
                Arraste qualquer botão ou painel na tela para mover
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onToggleTouchControls(!showTouchControls)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
              showTouchControls
                ? 'bg-amber-400/15 border-amber-400/50 text-amber-300'
                : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            {showTouchControls ? 'Botões Touch: On' : 'Botões Touch: Off'}
          </button>
        </div>

        <div className="mt-3 space-y-3.5">
          <div className="flex items-center justify-between gap-2 bg-white/5 border border-white/10 rounded-lg px-3 py-2">
            <span className="text-[11px] text-zinc-400">Selecionado:</span>
            <span className="text-xs font-mono font-semibold text-amber-300">
              {HUD_LABELS[selectedId]}
            </span>
          </div>

          {/* Size Slider */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-zinc-300">Tamanho do Botão / Painel</span>
              <span className="font-mono tabular-nums text-amber-300">
                {Math.round(selectedTransform.scale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.55}
              max={1.65}
              step={0.05}
              value={selectedTransform.scale}
              onChange={(e) => updateElement(selectedId, { scale: Number(e.target.value) })}
              className="optics-slider w-full"
            />
          </label>

          {/* Opacity Slider */}
          <label className="block">
            <div className="flex justify-between text-xs mb-1.5">
              <span className="text-zinc-300">Transparência (Opacidade)</span>
              <span className="font-mono tabular-nums text-amber-300">
                {Math.round(selectedTransform.opacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={selectedTransform.opacity}
              onChange={(e) => updateElement(selectedId, { opacity: Number(e.target.value) })}
              className="optics-slider w-full"
            />
          </label>

          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>
              Posição: X {selectedTransform.offsetX >= 0 ? `+${selectedTransform.offsetX}` : selectedTransform.offsetX}px · Y{' '}
              {selectedTransform.offsetY >= 0 ? `+${selectedTransform.offsetY}` : selectedTransform.offsetY}px
            </span>
            <button
              type="button"
              onClick={applyStyleToAll}
              className="text-amber-300 hover:text-amber-200 underline underline-offset-2 cursor-pointer"
            >
              Aplicar tamanho/opacidade a todos
            </button>
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => resetItem(selectedId)}
              className="px-3 py-2 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-xs text-zinc-200 cursor-pointer"
            >
              Resetar Item
            </button>
            <button
              type="button"
              onClick={() => onChangeHudLayout(createDefaultHudLayout())}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/6 hover:bg-white/12 border border-white/10 text-xs text-zinc-200 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Resetar Tudo
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-semibold cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Salvar &amp; Voltar
          </button>
        </div>
      </div>
    </div>
  );
}
