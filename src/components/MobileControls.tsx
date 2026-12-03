import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  Crosshair,
  Flame,
  Flashlight,
  RotateCw,
  SlidersHorizontal,
} from 'lucide-react';
import { memo, useRef, useState } from 'react';
import type { PlayerControllerHandle } from '../engine/playerController';
import type { WeaponId } from '../types/bodycam';

interface MobileControlsProps {
  controllerRef: React.RefObject<PlayerControllerHandle | null>;
  isAiming: boolean;
  flashlightOn: boolean;
  isCrouching: boolean;
  isSprinting: boolean;
  selectedWeapon: WeaponId;
  onToggleWeapon: () => void;
  onOpenMenu: () => void;
}

const JOYSTICK_RADIUS = 56;
const DEADZONE = 0.12;
const LEAN_TRAVEL = 46;
const LEAN_DEADZONE = 0.08;

export const MobileControls = memo(function MobileControls({
  controllerRef,
  isAiming,
  flashlightOn,
  isCrouching,
  isSprinting,
  selectedWeapon,
  onToggleWeapon,
  onOpenMenu,
}: MobileControlsProps) {
  const stickRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const stickCenterRef = useRef<{ cx: number; cy: number } | null>(null);
  const stickPointerId = useRef<number | null>(null);
  const [isAutoSprint, setIsAutoSprint] = useState(false);

  const lookPointerId = useRef<number | null>(null);
  const lastLookPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const leanTrackRef = useRef<HTMLDivElement | null>(null);
  const leanKnobRef = useRef<HTMLDivElement | null>(null);
  const leanFillLeftRef = useRef<HTMLDivElement | null>(null);
  const leanFillRightRef = useRef<HTMLDivElement | null>(null);
  const leanCenterXRef = useRef<number | null>(null);
  const leanPointerId = useRef<number | null>(null);
  const [isLeaning, setIsLeaning] = useState(false);

  const updateJoystick = (clientX: number, clientY: number) => {
    let center = stickCenterRef.current;
    if (!center) {
      const el = stickRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      center = { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
      stickCenterRef.current = center;
    }

    let dx = clientX - center.cx;
    let dy = clientY - center.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > JOYSTICK_RADIUS) {
      dx = (dx / dist) * JOYSTICK_RADIUS;
      dy = (dy / dist) * JOYSTICK_RADIUS;
    }

    if (knobRef.current) {
      knobRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }

    const normX = dx / JOYSTICK_RADIUS;
    const normY = -dy / JOYSTICK_RADIUS;
    const mag = Math.hypot(normX, normY);

    if (mag < DEADZONE) {
      setIsAutoSprint((prev) => (prev ? false : prev));
      controllerRef.current?.setVirtualInput({ moveX: 0, moveY: 0, sprint: false });
      return;
    }

    const sprintActive = mag > 0.84 && normY > 0.55;
    setIsAutoSprint((prev) => (prev === sprintActive ? prev : sprintActive));
    controllerRef.current?.setVirtualInput({
      moveX: normX,
      moveY: normY,
      sprint: sprintActive,
    });
  };

  const resetJoystick = () => {
    stickPointerId.current = null;
    stickCenterRef.current = null;
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    setIsAutoSprint(false);
    controllerRef.current?.setVirtualInput({ moveX: 0, moveY: 0, sprint: false });
  };

  const handleStickPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (stickPointerId.current !== null) return;
    stickPointerId.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    stickCenterRef.current = { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
    e.currentTarget.setPointerCapture(e.pointerId);
    updateJoystick(e.clientX, e.clientY);
  };

  const handleStickPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    e.stopPropagation();
    updateJoystick(e.clientX, e.clientY);
  };

  const handleStickPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    e.stopPropagation();
    resetJoystick();
  };

  const handleLookPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== null) return;
    e.preventDefault();
    lookPointerId.current = e.pointerId;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleLookPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    e.preventDefault();
    const dx = e.clientX - lastLookPos.current.x;
    const dy = e.clientY - lastLookPos.current.y;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    controllerRef.current?.addLookDelta(dx, dy);
  };

  const handleLookPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    e.preventDefault();
    lookPointerId.current = null;
  };

  const updateLeanStick = (clientX: number) => {
    let centerX = leanCenterXRef.current;
    if (centerX === null) {
      const el = leanTrackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      leanCenterXRef.current = centerX;
    }

    const dx = Math.max(-LEAN_TRAVEL, Math.min(LEAN_TRAVEL, clientX - centerX));
    if (leanKnobRef.current) {
      leanKnobRef.current.style.transform = `translate3d(${dx}px, 0px, 0)`;
    }

    const raw = dx / LEAN_TRAVEL;
    const absRaw = Math.abs(raw);
    let lean = 0;
    if (absRaw > LEAN_DEADZONE) {
      const t = (absRaw - LEAN_DEADZONE) / (1 - LEAN_DEADZONE);
      lean = Math.sign(raw) * (t * 0.72 + t * t * 0.28);
    }

    if (leanFillLeftRef.current) {
      leanFillLeftRef.current.style.width = lean < -0.02 ? `${Math.abs(lean) * 50}%` : '0%';
    }
    if (leanFillRightRef.current) {
      leanFillRightRef.current.style.width = lean > 0.02 ? `${lean * 50}%` : '0%';
    }

    controllerRef.current?.setVirtualInput({ lean });
  };

  const resetLeanStick = () => {
    leanPointerId.current = null;
    leanCenterXRef.current = null;
    setIsLeaning(false);
    if (leanKnobRef.current) {
      leanKnobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    if (leanFillLeftRef.current) leanFillLeftRef.current.style.width = '0%';
    if (leanFillRightRef.current) leanFillRightRef.current.style.width = '0%';
    controllerRef.current?.setVirtualInput({ lean: 0 });
  };

  const handleLeanPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (leanPointerId.current !== null) return;
    leanPointerId.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    leanCenterXRef.current = rect.left + rect.width / 2;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsLeaning(true);
    updateLeanStick(e.clientX);
  };

  const handleLeanPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== leanPointerId.current) return;
    e.stopPropagation();
    updateLeanStick(e.clientX);
  };

  const handleLeanPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== leanPointerId.current) return;
    e.stopPropagation();
    resetLeanStick();
  };

  return (
    <div className="fixed inset-0 z-15 pointer-events-none select-none">
      {/* Fullscreen Touch Look Layer */}
      <div
        onPointerDown={handleLookPointerDown}
        onPointerMove={handleLookPointerMove}
        onPointerUp={handleLookPointerUp}
        onPointerCancel={handleLookPointerUp}
        className="pointer-events-auto absolute inset-0 touch-none"
        aria-label="Touch camera look area"
      />

      {/* Top-Center Optics & Quick Weapon Switch Buttons */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="pointer-events-auto fixed top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 touch-none"
      >
        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="Open Optics & Settings"
          className="min-w-[44px] min-h-[44px] px-3 flex items-center gap-2 rounded-lg bg-black/72 border border-white/15 text-xs font-mono text-zinc-100 active:scale-95 transition-transform cursor-pointer"
        >
          <SlidersHorizontal className="w-4 h-4 text-amber-400" />
          <span className="hidden xs:inline">OPTICS</span>
        </button>

        <button
          type="button"
          onClick={onToggleWeapon}
          aria-label="Switch Held Weapon"
          className="min-w-[44px] min-h-[44px] px-3 flex items-center justify-center rounded-lg bg-black/72 border border-white/15 text-xs font-mono font-semibold text-amber-300 active:scale-95 transition-transform cursor-pointer"
        >
          {selectedWeapon === 'ak' ? 'AK-74' : 'GLOCK'}
        </button>
      </div>

      {/* Left Thumb: Analog Movement Pad */}
      <div
        ref={stickRef}
        onPointerDown={handleStickPointerDown}
        onPointerMove={handleStickPointerMove}
        onPointerUp={handleStickPointerUp}
        onPointerCancel={handleStickPointerUp}
        className={`pointer-events-auto fixed bottom-5 left-5 sm:bottom-8 sm:left-8 z-20 w-[124px] h-[124px] rounded-full border flex items-center justify-center touch-none transition-colors ${
          isAutoSprint
            ? 'border-amber-400/75 bg-amber-400/18'
            : 'border-white/25 bg-black/55'
        }`}
        aria-label="Movement Joystick"
      >
        <div className="absolute inset-4 rounded-full border border-white/10 pointer-events-none" />
        {isAutoSprint && (
          <span className="absolute top-1.5 text-[9px] font-mono font-semibold tracking-wider text-amber-300 pointer-events-none">
            SPRINT
          </span>
        )}
        <div
          ref={knobRef}
          className={`w-12 h-12 rounded-full border shadow-lg pointer-events-none transition-colors will-change-transform ${
            isAutoSprint
              ? 'bg-amber-400/55 border-amber-300'
              : 'bg-white/30 border-white/60'
          }`}
          style={{ transform: 'translate3d(0px, 0px, 0)' }}
        />
      </div>

      {/* Right Thumb: Tactical Combat & Movement Action Cluster */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="pointer-events-auto fixed bottom-5 right-5 sm:bottom-8 sm:right-8 z-20 flex flex-col items-end gap-2 touch-none"
      >
        {/* Top Row: Aim + Fire Trigger */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              controllerRef.current?.toggleAim();
            }}
            aria-label="Toggle Aim Down Sights"
            className={`min-w-[54px] min-h-[54px] rounded-2xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer ${
              isAiming
                ? 'bg-amber-400/35 border-amber-400 text-amber-300'
                : 'bg-black/72 border-white/20 text-zinc-100'
            }`}
          >
            <Crosshair className="w-5 h-5" />
            <span className="text-[10px] font-mono font-semibold tracking-tight">AIM</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              controllerRef.current?.setVirtualFire(true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              controllerRef.current?.setVirtualFire(false);
            }}
            onPointerCancel={() => {
              controllerRef.current?.setVirtualFire(false);
            }}
            aria-label="Fire Weapon"
            className="min-w-[68px] min-h-[68px] rounded-full border-2 border-red-400/80 bg-red-600/58 text-white flex flex-col items-center justify-center gap-0.5 active:scale-92 active:bg-red-500/80 transition-transform cursor-pointer shadow-lg"
          >
            <Flame className="w-5 h-5 text-amber-200" />
            <span className="text-[10px] font-mono font-bold tracking-wider">FIRE</span>
          </button>
        </div>

        {/* Middle Row: Light + Spring-Return Analog Lean Slider */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              controllerRef.current?.toggleFlashlight();
            }}
            aria-label="Toggle Flashlight"
            className={`min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center active:scale-95 transition-transform cursor-pointer ${
              flashlightOn
                ? 'bg-amber-400/32 border-amber-400 text-amber-300'
                : 'bg-black/70 border-white/15 text-zinc-200'
            }`}
          >
            <Flashlight className="w-4 h-4" />
          </button>

          <div
            ref={leanTrackRef}
            onPointerDown={handleLeanPointerDown}
            onPointerMove={handleLeanPointerMove}
            onPointerUp={handleLeanPointerUp}
            onPointerCancel={handleLeanPointerUp}
            onLostPointerCapture={handleLeanPointerUp}
            aria-label="Analog Lean Slider"
            className={`relative w-[136px] h-[44px] rounded-xl border flex items-center justify-center overflow-hidden touch-none cursor-ew-resize transition-colors ${
              isLeaning
                ? 'border-amber-400/80 bg-black/82'
                : 'border-white/20 bg-black/70'
            }`}
          >
            {/* Proportional left/right tilt fill bars */}
            <div
              ref={leanFillLeftRef}
              className="absolute right-1/2 top-0 bottom-0 bg-amber-400/28 pointer-events-none"
              style={{ width: '0%' }}
            />
            <div
              ref={leanFillRightRef}
              className="absolute left-1/2 top-0 bottom-0 bg-amber-400/28 pointer-events-none"
              style={{ width: '0%' }}
            />
            <div className="absolute inset-y-2 left-1/2 w-px bg-white/18 pointer-events-none" />
            <ChevronLeft className="absolute left-1.5 w-4 h-4 text-zinc-400 pointer-events-none" />
            <ChevronRight className="absolute right-1.5 w-4 h-4 text-zinc-400 pointer-events-none" />
            <div
              ref={leanKnobRef}
              className={`relative z-10 w-9 h-7 rounded-lg border flex items-center justify-center pointer-events-none will-change-transform ${
                isLeaning
                  ? 'bg-amber-400/50 border-amber-300 text-amber-100 transition-none'
                  : 'bg-white/25 border-white/50 text-zinc-200 transition-transform duration-150 ease-out'
              }`}
              style={{ transform: 'translate3d(0px, 0px, 0)' }}
            >
              <span className="text-[8px] font-mono font-semibold tracking-wider">LEAN</span>
            </div>
          </div>
        </div>

        {/* Bottom Row: Reload + Crouch/Slide + Jump */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              controllerRef.current?.triggerReload();
            }}
            aria-label="Reload Weapon"
            className="min-w-[48px] min-h-[50px] px-2 rounded-xl border border-white/15 bg-black/70 text-zinc-100 flex flex-col items-center justify-center gap-0.5 active:scale-95 active:bg-amber-400/25 active:border-amber-400 transition-transform cursor-pointer"
          >
            <RotateCw className="w-4 h-4 text-amber-300" />
            <span className="text-[9px] font-mono font-medium tracking-tight">RELOAD</span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              controllerRef.current?.triggerCrouchOrSlide();
            }}
            aria-label="Crouch or Slide"
            className={`min-w-[52px] min-h-[50px] px-2.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer ${
              isCrouching
                ? 'bg-amber-400/32 border-amber-400 text-amber-300'
                : 'bg-black/70 border-white/15 text-zinc-100'
            }`}
          >
            <ChevronsDown className="w-4 h-4" />
            <span className="text-[9px] font-mono font-medium tracking-tight">
              {isSprinting ? 'SLIDE' : 'CROUCH'}
            </span>
          </button>

          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              controllerRef.current?.triggerJump();
            }}
            aria-label="Jump"
            className="min-w-[54px] min-h-[54px] rounded-2xl border border-white/25 bg-black/72 text-white flex flex-col items-center justify-center gap-0.5 active:scale-95 active:bg-amber-400/25 active:border-amber-400 transition-transform cursor-pointer"
          >
            <ArrowUp className="w-4 h-4" />
            <span className="text-[9px] font-mono font-semibold tracking-tight">JUMP</span>
          </button>
        </div>
      </div>
    </div>
  );
});
