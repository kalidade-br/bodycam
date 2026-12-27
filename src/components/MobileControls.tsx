import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUp,
  Bomb,
  ChevronLeft,
  ChevronRight,
  ChevronsDown,
  Crosshair,
  Eye,
  Flame,
  Flashlight,
  Hand,
  Lock,
  Maximize,
  Minimize,
  MoveHorizontal,
  RotateCw,
  Tablet,
  Target,
  Unlock,
  Users,
} from 'lucide-react';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PlayerControllerHandle } from '../engine/playerController';
import {
  createDefaultHudLayout,
  type HudElementTransform,
  type HudLayoutConfig,
  type ScreenDisplayMode,
  type TacticalDeviceMode,
  type WeaponId,
} from '../types/bodycam';
import { WeaponProfileImage } from './WeaponProfileImage';

interface MobileControlsProps {
  controllerRef: React.RefObject<PlayerControllerHandle | null>;
  isAiming: boolean;
  isInspectingWeapon?: boolean;
  flashlightOn: boolean;
  tacticalDevice: TacticalDeviceMode;
  isCrouching: boolean;
  isProne: boolean;
  isSprinting: boolean;
  selectedWeapon: WeaponId;
  screenMode: ScreenDisplayMode;
  isMultiplayer?: boolean;
  isTraining?: boolean;
  nearbyBenchWeapon?: WeaponId | null;
  playerCount?: number;
  grenadeCount?: number;
  hudLayout?: HudLayoutConfig;
  onToggleWeapon: () => void;
  onToggleTacticalDevice: () => void;
  onOpenMenu: () => void;
  onToggleFullscreen: () => void;
  onToggleScoreboard?: () => void;
  onPickupBenchWeapon?: () => void;
  onOpenTrainingConfig?: () => void;
}

const DEFAULT_LAYOUT = createDefaultHudLayout();
const JOYSTICK_RADIUS = 56;
const DEADZONE = 0.12;
const LEAN_TRAVEL = 46;
const LEAN_DEADZONE = 0.08;
const LEAN_PREFS_STORAGE_KEY = 'bodycam_touch_lean_prefs_v1';

interface TouchLeanPrefs {
  leanLockMode: boolean;
  analogAutoLean: boolean;
}

function loadTouchLeanPrefs(): TouchLeanPrefs {
  if (typeof window === 'undefined') {
    return { leanLockMode: true, analogAutoLean: false };
  }
  try {
    const raw = window.localStorage.getItem(LEAN_PREFS_STORAGE_KEY);
    if (!raw) return { leanLockMode: true, analogAutoLean: false };
    const parsed = JSON.parse(raw) as Partial<TouchLeanPrefs>;
    return {
      leanLockMode: typeof parsed.leanLockMode === 'boolean' ? parsed.leanLockMode : true,
      analogAutoLean: typeof parsed.analogAutoLean === 'boolean' ? parsed.analogAutoLean : false,
    };
  } catch {
    return { leanLockMode: true, analogAutoLean: false };
  }
}

function saveTouchLeanPrefs(prefs: TouchLeanPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LEAN_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function touchTransformStyle(t: HudElementTransform, origin = 'center center'): CSSProperties {
  return {
    transform: `translate3d(${t.offsetX}px, ${t.offsetY}px, 0) scale(${t.scale})`,
    transformOrigin: origin,
    opacity: t.opacity,
  };
}

export const MobileControls = memo(function MobileControls({
  controllerRef,
  isAiming,
  isInspectingWeapon = false,
  flashlightOn,
  tacticalDevice,
  isCrouching,
  isProne,
  isSprinting,
  selectedWeapon,
  screenMode,
  isMultiplayer = false,
  isTraining = false,
  nearbyBenchWeapon = null,
  playerCount = 0,
  grenadeCount = 0,
  hudLayout = DEFAULT_LAYOUT,
  onToggleWeapon,
  onToggleTacticalDevice,
  onOpenMenu,
  onToggleFullscreen,
  onToggleScoreboard,
  onPickupBenchWeapon,
  onOpenTrainingConfig,
}: MobileControlsProps) {
  const stickRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const stickCenterRef = useRef<{ cx: number; cy: number } | null>(null);
  const stickPointerId = useRef<number | null>(null);
  const [isAutoSprint, setIsAutoSprint] = useState(false);

  const lookPointerId = useRef<number | null>(null);
  const lastLookPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const slidePullPointerActive = useRef(false);

  const firePointerId = useRef<number | null>(null);
  const fireStartPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const fireLastPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const fireDragLookActive = useRef(false);
  const reloadPointerId = useRef<number | null>(null);

  const leanTrackRef = useRef<HTMLDivElement | null>(null);
  const leanKnobRef = useRef<HTMLDivElement | null>(null);
  const leanFillLeftRef = useRef<HTMLDivElement | null>(null);
  const leanFillRightRef = useRef<HTMLDivElement | null>(null);
  const leanCenterXRef = useRef<number | null>(null);
  const leanPointerId = useRef<number | null>(null);
  const leanTapStartXRef = useRef<number>(0);
  const leanWasLockedOnDownRef = useRef<number>(0);
  const currentLeanRef = useRef<number>(0);
  const lockedLeanRef = useRef<number>(0);

  const [initialPrefs] = useState<TouchLeanPrefs>(() => loadTouchLeanPrefs());
  const [leanLockMode, setLeanLockMode] = useState<boolean>(initialPrefs.leanLockMode);
  const [analogAutoLean, setAnalogAutoLean] = useState<boolean>(initialPrefs.analogAutoLean);
  const [isLeaning, setIsLeaning] = useState(false);
  const [hasLockedLean, setHasLockedLean] = useState(false);

  useEffect(() => {
    saveTouchLeanPrefs({ leanLockMode, analogAutoLean });
  }, [leanLockMode, analogAutoLean]);

  useEffect(() => {
    const ctrl = controllerRef;
    return () => {
      ctrl.current?.setVirtualInput({ moveX: 0, moveY: 0, sprint: false, lean: 0 });
      ctrl.current?.setVirtualFire(false);
      ctrl.current?.endReloadHold();
      ctrl.current?.endSlidePull();
    };
  }, [controllerRef]);

  const applyLeanVisuals = (leanVal: number, customDxPx?: number) => {
    const clamped = Math.max(-1, Math.min(1, leanVal));
    const dx =
      customDxPx !== undefined
        ? Math.max(-LEAN_TRAVEL, Math.min(LEAN_TRAVEL, customDxPx))
        : clamped * LEAN_TRAVEL;
    if (leanKnobRef.current) {
      leanKnobRef.current.style.transform = `translate3d(${dx}px, 0px, 0)`;
    }
    if (leanFillLeftRef.current) {
      leanFillLeftRef.current.style.width = clamped < -0.02 ? `${Math.abs(clamped) * 50}%` : '0%';
    }
    if (leanFillRightRef.current) {
      leanFillRightRef.current.style.width = clamped > 0.02 ? `${clamped * 50}%` : '0%';
    }
  };

  const commitLeanValue = (leanVal: number, lockIt: boolean, customDxPx?: number) => {
    const clamped = Math.max(-1, Math.min(1, leanVal));
    currentLeanRef.current = clamped;
    if (lockIt) {
      lockedLeanRef.current = clamped;
      setHasLockedLean(Math.abs(clamped) > 0.02);
    }
    applyLeanVisuals(clamped, customDxPx);
    controllerRef.current?.setVirtualInput({ lean: clamped });
  };

  const computeStickAutoLean = (normX: number, sprintActive: boolean): number => {
    if (!analogAutoLean || sprintActive) return 0;
    const absX = Math.abs(normX);
    if (absX <= 0.18) return 0;
    const t = Math.min(1, (absX - 0.18) / (1 - 0.18));
    return Math.sign(normX) * Math.min(1, t * 1.08);
  };

  const updateJoystick = (clientX: number, clientY: number) => {
    let center = stickCenterRef.current;
    if (!center) {
      const el = stickRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      center = { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
      stickCenterRef.current = center;
    }

    const stickScale = Math.max(0.4, hudLayout.touchJoystick.scale || 1);
    let dx = (clientX - center.cx) / stickScale;
    let dy = (clientY - center.cy) / stickScale;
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
    const manualLeanActive =
      leanPointerId.current !== null || Math.abs(lockedLeanRef.current) > 0.04;

    if (mag < DEADZONE) {
      setIsAutoSprint((prev) => (prev ? false : prev));
      if (analogAutoLean && !manualLeanActive) {
        commitLeanValue(0, false);
      }
      controllerRef.current?.setVirtualInput({ moveX: 0, moveY: 0, sprint: false });
      return;
    }

    const sprintActive = mag > 0.84 && normY > 0.55;
    setIsAutoSprint((prev) => (prev === sprintActive ? prev : sprintActive));

    if (analogAutoLean && !manualLeanActive) {
      const stickLean = computeStickAutoLean(normX, sprintActive);
      currentLeanRef.current = stickLean;
      applyLeanVisuals(stickLean);
      controllerRef.current?.setVirtualInput({
        moveX: normX,
        moveY: normY,
        sprint: sprintActive,
        lean: stickLean,
      });
    } else {
      controllerRef.current?.setVirtualInput({
        moveX: normX,
        moveY: normY,
        sprint: sprintActive,
      });
    }
  };

  const resetJoystick = () => {
    stickPointerId.current = null;
    stickCenterRef.current = null;
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    setIsAutoSprint(false);
    const manualLeanActive =
      leanPointerId.current !== null || Math.abs(lockedLeanRef.current) > 0.04;
    if (analogAutoLean && !manualLeanActive) {
      currentLeanRef.current = 0;
      applyLeanVisuals(0);
      controllerRef.current?.setVirtualInput({ moveX: 0, moveY: 0, sprint: false, lean: 0 });
    } else {
      controllerRef.current?.setVirtualInput({ moveX: 0, moveY: 0, sprint: false });
    }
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
    if (selectedWeapon === 'glock' && controllerRef.current?.tryBeginSlidePull(e.clientX, e.clientY)) {
      slidePullPointerActive.current = true;
    } else {
      slidePullPointerActive.current = false;
    }
  };

  const handleLookPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    e.preventDefault();
    const dx = e.clientX - lastLookPos.current.x;
    const dy = e.clientY - lastLookPos.current.y;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    if (slidePullPointerActive.current) {
      controllerRef.current?.updateSlidePullDrag(dx, dy);
    } else {
      controllerRef.current?.addLookDelta(dx, dy);
    }
  };

  const handleLookPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    e.preventDefault();
    lookPointerId.current = null;
    if (slidePullPointerActive.current) {
      slidePullPointerActive.current = false;
      controllerRef.current?.endSlidePull();
    }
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

    const leanScale = Math.max(0.4, hudLayout.touchLean.scale || 1);
    const dx = Math.max(-LEAN_TRAVEL, Math.min(LEAN_TRAVEL, (clientX - centerX) / leanScale));
    const raw = dx / LEAN_TRAVEL;
    const absRaw = Math.abs(raw);
    let lean = 0;
    if (absRaw > LEAN_DEADZONE) {
      const t = (absRaw - LEAN_DEADZONE) / (1 - LEAN_DEADZONE);
      lean = Math.sign(raw) * (t * 0.72 + t * t * 0.28);
    }

    commitLeanValue(lean, false, dx);
  };

  const resetLeanStick = () => {
    leanPointerId.current = null;
    leanCenterXRef.current = null;
    setIsLeaning(false);
    lockedLeanRef.current = 0;
    setHasLockedLean(false);
    commitLeanValue(0, false, 0);
  };

  const handleLeanPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (leanPointerId.current !== null) return;
    leanPointerId.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    leanCenterXRef.current = rect.left + rect.width / 2;
    leanTapStartXRef.current = e.clientX;
    leanWasLockedOnDownRef.current = lockedLeanRef.current;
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

    if (!leanLockMode) {
      resetLeanStick();
      return;
    }

    leanPointerId.current = null;
    setIsLeaning(false);
    const centerX = leanCenterXRef.current;
    leanCenterXRef.current = null;

    const movedPx = Math.abs(e.clientX - leanTapStartXRef.current);
    const prevLocked = leanWasLockedOnDownRef.current;

    if (movedPx < 6) {
      const leanScale = Math.max(0.4, hudLayout.touchLean.scale || 1);
      const relDx = centerX !== null ? (e.clientX - centerX) / leanScale : 0;
      const tapSide = Math.abs(relDx) < 12 ? 0 : Math.sign(relDx);

      // Tapping center or tapping the same already-locked side smoothly returns to upright
      if (tapSide === 0 || (Math.abs(prevLocked) > 0.08 && tapSide === Math.sign(prevLocked))) {
        commitLeanValue(0, true, 0);
        return;
      }

      // Quick tap left (<) or right (>) snaps & locks full tactical peek to that side
      commitLeanValue(tapSide, true, tapSide * LEAN_TRAVEL);
      return;
    }

    // Drag release keeps the exact lean angle locked (or snaps to 0 if centered near middle)
    const held = Math.abs(currentLeanRef.current) < 0.08 ? 0 : currentLeanRef.current;
    commitLeanValue(held, true, held * LEAN_TRAVEL);
  };

  const handleToggleLeanLockMode = () => {
    setLeanLockMode((prev) => {
      const next = !prev;
      if (!next) {
        lockedLeanRef.current = 0;
        setHasLockedLean(false);
        if (leanPointerId.current === null) {
          commitLeanValue(0, false, 0);
        }
      }
      return next;
    });
  };

  const handleToggleAnalogAutoLean = () => {
    setAnalogAutoLean((prev) => {
      const next = !prev;
      if (!next && leanPointerId.current === null && Math.abs(lockedLeanRef.current) <= 0.04) {
        commitLeanValue(0, false, 0);
      }
      return next;
    });
  };

  const handleFirePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (firePointerId.current !== null) return;
    firePointerId.current = e.pointerId;
    fireStartPos.current = { x: e.clientX, y: e.clientY };
    fireLastPos.current = { x: e.clientX, y: e.clientY };
    fireDragLookActive.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    controllerRef.current?.setVirtualFire(true);
  };

  const handleFirePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== firePointerId.current) return;
    e.stopPropagation();
    if (!fireDragLookActive.current) {
      const travel = Math.hypot(
        e.clientX - fireStartPos.current.x,
        e.clientY - fireStartPos.current.y
      );
      if (travel < 4) return;
      fireDragLookActive.current = true;
      fireLastPos.current = { x: e.clientX, y: e.clientY };
      return;
    }
    const dx = e.clientX - fireLastPos.current.x;
    const dy = e.clientY - fireLastPos.current.y;
    fireLastPos.current = { x: e.clientX, y: e.clientY };
    controllerRef.current?.addLookDelta(dx, dy);
  };

  const handleFirePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== firePointerId.current) return;
    e.stopPropagation();
    firePointerId.current = null;
    fireDragLookActive.current = false;
    controllerRef.current?.setVirtualFire(false);
  };

  return (
    <div className="fixed inset-0 z-30 pointer-events-none select-none">
      {/* Fullscreen Touch Look Layer */}
      <div
        onPointerDown={handleLookPointerDown}
        onPointerMove={handleLookPointerMove}
        onPointerUp={handleLookPointerUp}
        onPointerCancel={handleLookPointerUp}
        onLostPointerCapture={handleLookPointerUp}
        className="pointer-events-auto absolute inset-0 touch-none"
        aria-label="Touch camera look area"
      />

      {/* Top-Center Tablet, Fullscreen, Scoreboard & Weapon Switch Buttons */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="pointer-events-auto fixed top-2.5 left-1/2 z-30 flex items-center gap-1.5 sm:gap-2 touch-none will-change-transform"
        style={{
          transform: `translate3d(calc(-50% + ${hudLayout.touchTopBar.offsetX}px), ${hudLayout.touchTopBar.offsetY}px, 0) scale(${hudLayout.touchTopBar.scale})`,
          transformOrigin: 'top center',
          opacity: hudLayout.touchTopBar.opacity,
        }}
      >
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onOpenMenu();
          }}
          aria-label="Abrir Tablet Tático e Menu"
          className="min-w-[44px] min-h-[42px] px-2.5 sm:px-3 flex items-center gap-1.5 rounded-lg bg-black/78 border border-white/20 text-[11px] font-mono font-semibold text-zinc-100 active:scale-95 transition-transform cursor-pointer"
        >
          <Tablet className="w-4 h-4 text-amber-400 shrink-0" />
          <span>TABLET</span>
        </button>

        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-label={screenMode === 'fullscreen' ? 'Sair da Tela Cheia' : 'Abrir Tela Cheia'}
          title={screenMode === 'fullscreen' ? 'Deixar Normal' : 'Abrir Tela Cheia'}
          className={`min-w-[42px] min-h-[42px] px-2 flex items-center justify-center rounded-lg border active:scale-95 transition-transform cursor-pointer ${
            screenMode === 'fullscreen'
              ? 'bg-amber-400/25 border-amber-400/60 text-amber-300'
              : 'bg-black/78 border-white/20 text-zinc-100'
          }`}
        >
          {screenMode === 'fullscreen' ? (
            <Minimize className="w-4 h-4" />
          ) : (
            <Maximize className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onToggleWeapon();
          }}
          aria-label="Trocar Arma"
          className="min-w-[44px] min-h-[42px] px-2 sm:px-2.5 flex items-center gap-1.5 rounded-lg bg-black/78 border border-amber-400/45 text-[11px] font-mono font-semibold text-amber-300 active:scale-95 transition-transform cursor-pointer"
        >
          <WeaponProfileImage
            weaponId={selectedWeapon}
            className="w-10 h-5 rounded bg-[#0b0f17] shrink-0"
          />
          <ArrowLeftRight className="w-3 h-3 text-amber-400 shrink-0" />
          <span className="whitespace-nowrap">
            {selectedWeapon === 'ak'
              ? 'AK-74'
              : selectedWeapon === 'sniper'
                ? 'SNIPER'
                : selectedWeapon === 'shotgun'
                  ? '12 GA'
                  : 'GLOCK'}
          </span>
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            controllerRef.current?.toggleWeaponInspect();
          }}
          aria-label="Mostrar Arma na Tela"
          className={`min-w-[42px] min-h-[42px] px-2.5 flex items-center gap-1.5 rounded-lg border text-[11px] font-mono font-semibold active:scale-95 transition-transform cursor-pointer ${
            isInspectingWeapon
              ? 'bg-amber-400/28 border-amber-400 text-amber-200'
              : 'bg-black/78 border-white/20 text-zinc-100'
          }`}
        >
          <Eye className="w-4 h-4 text-amber-300 shrink-0" />
          <span>ARMA</span>
        </button>

        {isTraining && onOpenTrainingConfig && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onOpenTrainingConfig();
            }}
            aria-label="Configurações do Treinamento"
            className="min-w-[42px] min-h-[42px] px-2.5 flex items-center gap-1 rounded-lg bg-sky-500/20 border border-sky-400/55 text-[11px] font-mono font-semibold text-sky-200 active:scale-95 transition-transform cursor-pointer whitespace-nowrap"
          >
            <Target className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span>TREINO</span>
          </button>
        )}

        {isMultiplayer && onToggleScoreboard && (
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onToggleScoreboard();
            }}
            aria-label="Abrir Placar da Partida"
            className="min-w-[42px] min-h-[42px] px-2.5 flex items-center gap-1 rounded-lg bg-black/78 border border-white/20 text-[11px] font-mono font-semibold text-zinc-100 active:scale-95 transition-transform cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="tabular-nums">{playerCount}</span>
          </button>
        )}
      </div>

      {/* Bench Weapon Pickup Touch Button with Hand Icon */}
      {isTraining && nearbyBenchWeapon && onPickupBenchWeapon && (
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onPickupBenchWeapon();
          }}
          aria-label="Pegar arma da bancada"
          className="pointer-events-auto fixed bottom-24 left-1/2 -translate-x-1/2 z-30 min-h-[48px] px-4 py-2 rounded-2xl bg-amber-400 text-zinc-950 border-2 border-amber-200 shadow-[0_10px_28px_rgba(0,0,0,0.7)] flex items-center gap-2 font-mono text-xs font-bold active:scale-95 transition-transform cursor-pointer touch-none whitespace-nowrap"
        >
          <Hand className="w-5 h-5 shrink-0" />
          <span>PEGAR ARMA</span>
        </button>
      )}

      {/* Left Thumb: Analog Movement Pad (+ optional Auto-Lean) */}
      <div
        ref={stickRef}
        onPointerDown={handleStickPointerDown}
        onPointerMove={handleStickPointerMove}
        onPointerUp={handleStickPointerUp}
        onPointerCancel={handleStickPointerUp}
        style={touchTransformStyle(hudLayout.touchJoystick)}
        className={`pointer-events-auto fixed bottom-5 left-5 sm:bottom-8 sm:left-8 z-20 w-[124px] h-[124px] rounded-full border flex items-center justify-center touch-none transition-colors will-change-transform ${
          isAutoSprint
            ? 'border-amber-400/75 bg-amber-400/18'
            : analogAutoLean
              ? 'border-emerald-400/65 bg-emerald-950/35'
              : 'border-white/25 bg-black/55'
        }`}
        aria-label="Movement Joystick"
      >
        <div className="absolute inset-4 rounded-full border border-white/10 pointer-events-none" />
        {isAutoSprint ? (
          <span className="absolute top-1.5 text-[9px] font-mono font-semibold tracking-wider text-amber-300 pointer-events-none">
            SPRINT
          </span>
        ) : (
          analogAutoLean && (
            <span className="absolute top-1.5 text-[8px] font-mono font-semibold tracking-wider text-emerald-300 pointer-events-none">
              AUTO-LEAN
            </span>
          )
        )}
        <div
          ref={knobRef}
          className={`w-12 h-12 rounded-full border shadow-lg pointer-events-none transition-colors will-change-transform ${
            isAutoSprint
              ? 'bg-amber-400/55 border-amber-300'
              : analogAutoLean
                ? 'bg-emerald-400/40 border-emerald-300/80'
                : 'bg-white/30 border-white/60'
          }`}
          style={{ transform: 'translate3d(0px, 0px, 0)' }}
        />
      </div>

      {/* Individual Right-Side Combat & Movement Action Controls */}
      {/* AIM */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          controllerRef.current?.toggleAim();
        }}
        style={touchTransformStyle(hudLayout.touchAim)}
        aria-label="Toggle Aim Down Sights"
        className={`pointer-events-auto fixed bottom-[141px] sm:bottom-[153px] right-[98px] sm:right-[110px] z-20 min-w-[54px] min-h-[54px] rounded-2xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none will-change-transform ${
          isAiming
            ? 'bg-amber-400/35 border-amber-400 text-amber-300'
            : 'bg-black/72 border-white/20 text-zinc-100'
        }`}
      >
        <Crosshair className="w-5 h-5" />
        <span className="text-[10px] font-mono font-semibold tracking-tight">AIM</span>
      </button>

      {/* FRAG GRENADE */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          controllerRef.current?.triggerGrenade();
        }}
        aria-label="Jogar Granada de Fragmentação"
        className={`pointer-events-auto fixed bottom-[204px] sm:bottom-[216px] right-5 sm:right-8 z-20 min-w-[54px] min-h-[50px] px-2 rounded-2xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none ${
          grenadeCount > 0
            ? 'bg-lime-950/75 border-lime-400/75 text-lime-200'
            : 'bg-black/55 border-white/15 text-zinc-500'
        }`}
      >
        <div className="flex items-center gap-1">
          <Bomb className="w-4 h-4" />
          <span className="text-[11px] font-mono font-bold tabular-nums">{grenadeCount}</span>
        </div>
        <span className="text-[8px] font-mono font-semibold tracking-wider">FRAG</span>
      </button>

      {/* FIRE (Supports simultaneous drag-to-aim camera tracking for 2-finger play) */}
      <button
        type="button"
        onPointerDown={handleFirePointerDown}
        onPointerMove={handleFirePointerMove}
        onPointerUp={handleFirePointerUp}
        onPointerCancel={handleFirePointerUp}
        onLostPointerCapture={handleFirePointerUp}
        style={touchTransformStyle(hudLayout.touchFire)}
        aria-label="Fire Weapon"
        className="pointer-events-auto fixed bottom-[134px] sm:bottom-[146px] right-5 sm:right-8 z-20 min-w-[68px] min-h-[68px] rounded-full border-2 border-red-400/80 bg-red-600/58 text-white flex flex-col items-center justify-center gap-0.5 active:scale-92 active:bg-red-500/80 transition-transform cursor-pointer shadow-lg touch-none will-change-transform"
      >
        <Flame className="w-5 h-5 text-amber-200" />
        <span className="text-[10px] font-mono font-bold tracking-wider">FIRE</span>
      </button>

      {/* LEAN LOCK & ANALOG-STICK LEAN TOGGLES */}
      <div
        style={touchTransformStyle(hudLayout.touchLeanLock, 'right center')}
        className="pointer-events-auto fixed bottom-[136px] sm:bottom-[148px] right-[164px] sm:right-[176px] z-20 flex items-center gap-1.5 touch-none will-change-transform"
      >
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            handleToggleLeanLockMode();
          }}
          aria-label="Trancar Inclinação (Lean Lock)"
          className={`min-w-[48px] min-h-[44px] px-1.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none ${
            leanLockMode
              ? hasLockedLean
                ? 'bg-amber-400/35 border-amber-400 text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.3)]'
                : 'bg-amber-400/22 border-amber-400/70 text-amber-300'
              : 'bg-black/70 border-white/15 text-zinc-300'
          }`}
        >
          {leanLockMode ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          <span className="text-[7px] font-mono font-bold tracking-wider">
            {leanLockMode ? (hasLockedLean ? 'TRAVADO' : 'TRAVAR') : 'LIVRE'}
          </span>
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            handleToggleAnalogAutoLean();
          }}
          aria-label="Estreifar com o Analógico"
          className={`min-w-[48px] min-h-[44px] px-1.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none ${
            analogAutoLean
              ? 'bg-emerald-500/28 border-emerald-400 text-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.28)]'
              : 'bg-black/70 border-white/15 text-zinc-300'
          }`}
        >
          <MoveHorizontal className="w-3.5 h-3.5" />
          <span className="text-[7px] font-mono font-bold tracking-wider">ANALÓG.</span>
        </button>
      </div>

      {/* FLASHLIGHT / RED LASER CLUSTER */}
      <div
        style={touchTransformStyle(hudLayout.touchFlashlight, 'right center')}
        className="pointer-events-auto fixed bottom-[82px] sm:bottom-[94px] right-[164px] sm:right-[176px] z-20 flex items-center gap-1.5 touch-none will-change-transform"
      >
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onToggleTacticalDevice();
          }}
          aria-label="Alternar entre Lanterna e Laser Vermelho"
          className={`min-w-[48px] min-h-[44px] px-2 rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none ${
            tacticalDevice === 'laser'
              ? 'bg-red-500/24 border-red-400/75 text-red-300'
              : 'bg-amber-400/18 border-amber-400/60 text-amber-200'
          }`}
        >
          {tacticalDevice === 'laser' ? (
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.95)]" />
          ) : (
            <Flashlight className="w-3.5 h-3.5 text-amber-300" />
          )}
          <span className="text-[8px] font-mono font-bold tracking-wider">
            {tacticalDevice === 'laser' ? 'LASER' : 'LUZ'}
          </span>
        </button>

        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            controllerRef.current?.toggleFlashlight();
          }}
          aria-label={tacticalDevice === 'laser' ? 'Ligar ou Desligar Laser' : 'Ligar ou Desligar Lanterna'}
          className={`min-w-[44px] min-h-[44px] rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none ${
            flashlightOn
              ? tacticalDevice === 'laser'
                ? 'bg-red-500/35 border-red-400 text-red-200 shadow-[0_0_12px_rgba(239,68,68,0.35)]'
                : 'bg-amber-400/32 border-amber-400 text-amber-300'
              : 'bg-black/70 border-white/15 text-zinc-300'
          }`}
        >
          {tacticalDevice === 'laser' ? (
            <span
              className={`w-3 h-3 rounded-full border ${
                flashlightOn
                  ? 'bg-red-500 border-red-200 shadow-[0_0_10px_#ef4444]'
                  : 'bg-red-950/80 border-red-400/50'
              }`}
            />
          ) : (
            <Flashlight className="w-4 h-4" />
          )}
          <span className="text-[8px] font-mono font-semibold">
            {flashlightOn ? 'ON' : 'OFF'}
          </span>
        </button>
      </div>

      {/* ANALOG LEAN SLIDER (Supports Tap-Lock & Drag-Lock when TRAVAR active) */}
      <div
        ref={leanTrackRef}
        onPointerDown={handleLeanPointerDown}
        onPointerMove={handleLeanPointerMove}
        onPointerUp={handleLeanPointerUp}
        onPointerCancel={handleLeanPointerUp}
        onLostPointerCapture={handleLeanPointerUp}
        style={touchTransformStyle(hudLayout.touchLean)}
        aria-label="Analog Lean Slider"
        className={`pointer-events-auto fixed bottom-[82px] sm:bottom-[94px] right-5 sm:right-8 z-20 w-[136px] h-[44px] rounded-xl border flex items-center justify-center overflow-hidden touch-none cursor-ew-resize transition-colors will-change-transform ${
          isLeaning || hasLockedLean
            ? 'border-amber-400/80 bg-black/82'
            : leanLockMode
              ? 'border-amber-400/35 bg-black/72'
              : 'border-white/20 bg-black/70'
        }`}
      >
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
          className={`relative z-10 w-10 h-7 rounded-lg border flex items-center justify-center gap-0.5 pointer-events-none will-change-transform ${
            isLeaning || hasLockedLean
              ? 'bg-amber-400/50 border-amber-300 text-amber-100 transition-none'
              : 'bg-white/25 border-white/50 text-zinc-200 transition-transform duration-150 ease-out'
          }`}
          style={{ transform: 'translate3d(0px, 0px, 0)' }}
        >
          {leanLockMode && <Lock className="w-2.5 h-2.5 shrink-0" />}
          <span className="text-[8px] font-mono font-semibold tracking-wider">LEAN</span>
        </div>
      </div>

      {/* PRONE / CRAWL */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          controllerRef.current?.triggerProne();
        }}
        style={touchTransformStyle(hudLayout.touchProne)}
        aria-label="Deitar (Prone / Crawl)"
        className={`pointer-events-auto fixed bottom-5 sm:bottom-8 right-[198px] sm:right-[210px] z-20 min-w-[48px] min-h-[50px] px-2 rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none will-change-transform ${
          isProne
            ? 'bg-amber-400/32 border-amber-400 text-amber-300'
            : 'bg-black/70 border-white/15 text-zinc-100'
        }`}
      >
        <ArrowDownToLine className="w-4 h-4" />
        <span className="text-[9px] font-mono font-medium tracking-tight">PRONE</span>
      </button>

      {/* RELOAD (Tap to Reload, Hold to Check Magazine Count) */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          if (reloadPointerId.current !== null) return;
          reloadPointerId.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore pointer capture errors
          }
          controllerRef.current?.beginReloadHold();
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          if (reloadPointerId.current !== e.pointerId) return;
          reloadPointerId.current = null;
          controllerRef.current?.endReloadHold();
        }}
        onPointerCancel={(e) => {
          e.stopPropagation();
          if (reloadPointerId.current !== e.pointerId) return;
          reloadPointerId.current = null;
          controllerRef.current?.endReloadHold();
        }}
        onLostPointerCapture={(e) => {
          if (reloadPointerId.current !== e.pointerId) return;
          reloadPointerId.current = null;
          controllerRef.current?.endReloadHold();
        }}
        style={touchTransformStyle(hudLayout.touchReload)}
        aria-label="Reload or Hold to Check Magazine"
        className="pointer-events-auto fixed bottom-5 sm:bottom-8 right-[142px] sm:right-[154px] z-20 min-w-[48px] min-h-[50px] px-2 rounded-xl border border-white/15 bg-black/70 text-zinc-100 flex flex-col items-center justify-center gap-0.5 active:scale-95 active:bg-amber-400/25 active:border-amber-400 transition-transform cursor-pointer touch-none will-change-transform"
      >
        <RotateCw className="w-4 h-4 text-amber-300" />
        <span className="text-[9px] font-mono font-medium tracking-tight">RELOAD</span>
      </button>

      {/* CROUCH / SLIDE */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          controllerRef.current?.triggerCrouchOrSlide();
        }}
        style={touchTransformStyle(hudLayout.touchCrouch)}
        aria-label="Crouch or Slide"
        className={`pointer-events-auto fixed bottom-5 sm:bottom-8 right-[82px] sm:right-[94px] z-20 min-w-[52px] min-h-[50px] px-2.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-transform cursor-pointer touch-none will-change-transform ${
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

      {/* JUMP */}
      <button
        type="button"
        onPointerDown={(e) => {
          e.stopPropagation();
          controllerRef.current?.triggerJump();
        }}
        style={touchTransformStyle(hudLayout.touchJump)}
        aria-label="Jump"
        className="pointer-events-auto fixed bottom-5 sm:bottom-8 right-5 sm:right-8 z-20 min-w-[54px] min-h-[54px] rounded-2xl border border-white/25 bg-black/72 text-white flex flex-col items-center justify-center gap-0.5 active:scale-95 active:bg-amber-400/25 active:border-amber-400 transition-transform cursor-pointer touch-none will-change-transform"
      >
        <ArrowUp className="w-4 h-4" />
        <span className="text-[9px] font-mono font-semibold tracking-tight">JUMP</span>
      </button>
    </div>
  );
});
