import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Bot,
  ChevronDown,
  ChevronUp,
  Coins,
  Crosshair,
  HelpCircle,
  Lock,
  LogOut,
  MessageCircle,
  Shield,
  Smile,
  Swords,
  Unlock,
  Users,
  Wind,
  Zap,
} from 'lucide-react';
import {
  AbilitySlot,
  ArenaActorState,
  ArenaSnapshot,
  FIGHTER_BY_ID,
  FIGHTERS,
  FighterId,
  RoomChatMessage,
  RoomState,
  TsbDummyMode,
} from '../shared/gameData.ts';
import {
  TSB_CHARACTER_KITS,
  TSB_DASH_CONFIG,
  TSB_RESPAWN_DELAY_SEC,
  TSB_WALL_COMBO,
  nextDummyMode,
} from '../game/tsbLogic.ts';
import { DEFAULT_EQUIPPED_EMOTES, EmoteId, MAX_EQUIPPED_EMOTES } from '../shared/emotes.ts';
import { soundEngine } from '../game/soundEngine.ts';
import { EmoteWheelOverlay, resolveEmoteWheelSlice } from './EmoteWheelOverlay.tsx';
import { FullscreenControls } from './FullscreenControls.tsx';
import { MusicToggleButton } from './MusicToggleButton.tsx';
import { RoomChatBox } from './RoomChatBox.tsx';
import type { DamagePopup, HitFlashInfo } from './ArenaViewport.tsx';

export type TsbDashDirection = 'front' | 'back' | 'left' | 'right' | 'evasive';

interface TsbCombatHUDProps {
  room: RoomState;
  playerId: string;
  snapshot: ArenaSnapshot | null;
  coins: number;
  onlineCount: number;
  shiftLockEnabled: boolean;
  cameraYawRef: React.MutableRefObject<number>;
  tsbOrbitRef?: React.MutableRefObject<{ deltaYaw: number; deltaPitch: number }>;
  damagePopups: DamagePopup[];
  hitFlash: HitFlashInfo | null;
  chatMessages: RoomChatMessage[];
  unreadChatCount: number;
  chatOpen: boolean;
  equippedEmotes?: EmoteId[];
  onToggleChat: () => void;
  onSendChat: (text: string) => void;
  onToggleShiftLock: () => void;
  onMoveInput: (moveX: number, moveZ: number) => void;
  onJump: () => void;
  onJumpHeldChange: (held: boolean) => void;
  onBlockHoldChange: (held: boolean) => void;
  onTsbM1: (jumpHeld: boolean) => void;
  onTsbDash: (dir: TsbDashDirection) => void;
  onCastAbility: (slot: AbilitySlot) => void;
  onThrowDebris: () => void;
  onSwitchCharacter: (fighterId: FighterId) => void;
  onSetDummyMode: (mode: TsbDummyMode) => void;
  onSetAiCount: (count: number) => void;
  onEmote?: (emoteId: EmoteId | null) => void;
  onLeave: () => void;
}

const TSB_SKILL_SLOTS: ReadonlyArray<AbilitySlot> = [2, 3, 4, 7];

const DUMMY_MODE_LABEL: Record<TsbDummyMode, string> = {
  idle: 'Idle',
  auto_block: 'Auto-Block',
  auto_evasive: 'Auto-Evasive',
};

const FIGHTER_ACCENT_HEX: Record<FighterId, string> = {
  prime: '#f43f5e',
  jm: '#f59e0b',
  khen: '#a855f7',
  marjohn: '#0ea5e9',
  damen: '#eab308',
};

export const TsbCombatHUD: React.FC<TsbCombatHUDProps> = React.memo(({
  room,
  playerId,
  snapshot,
  coins,
  onlineCount,
  shiftLockEnabled,
  cameraYawRef,
  tsbOrbitRef,
  damagePopups,
  hitFlash,
  chatMessages,
  unreadChatCount,
  chatOpen,
  equippedEmotes = DEFAULT_EQUIPPED_EMOTES,
  onToggleChat,
  onSendChat,
  onToggleShiftLock,
  onMoveInput,
  onJump,
  onJumpHeldChange,
  onBlockHoldChange,
  onTsbM1,
  onTsbDash,
  onCastAbility,
  onThrowDebris,
  onSwitchCharacter,
  onSetDummyMode,
  onSetAiCount,
  onEmote,
  onLeave,
}) => {
  const [rosterOpen, setRosterOpen] = useState(false);
  const [charPickerOpen, setCharPickerOpen] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [emoteWheelOpen, setEmoteWheelOpen] = useState(false);
  const [hoveredEmoteSlice, setHoveredEmoteSlice] = useState<number | null>(null);
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const [isTouchLayout, setIsTouchLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 900 || navigator.maxTouchPoints > 0 : false
  );

  const keysPressedRef = useRef<Set<string>>(new Set());
  const jumpHeldRef = useRef<boolean>(false);
  const lastMoveIntentRef = useRef<{ fwd: number; right: number }>({ fwd: 0, right: 0 });
  const joyPointerIdRef = useRef<number | null>(null);
  const joyCenterRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const orbitPointerRef = useRef<{ id: number; lastX: number; lastY: number } | null>(null);
  const emoteWheelOpenRef = useRef(false);
  const hoveredEmoteSliceRef = useRef<number | null>(null);

  const actors = snapshot?.actors ?? [];
  const myActor: ArenaActorState | undefined = actors.find((a) => a.playerId === playerId);
  const myActorRef = useRef<ArenaActorState | undefined>(myActor);
  myActorRef.current = myActor;

  const roster = snapshot?.tsbRoster ?? [];
  const liveOnlineCount = Math.max(
    onlineCount,
    snapshot?.tsbOnlineCount ?? 0,
    roster.filter((r) => !r.isBot).length,
    1
  );
  const dummyMode: TsbDummyMode = snapshot?.tsbDummyMode ?? 'idle';
  const aiCount = snapshot?.tsbAiCount ?? 0;

  const equippedFighterId: FighterId = myActor?.fighterId ?? 'jm';
  const fighterSpec = FIGHTER_BY_ID[equippedFighterId];
  const skills = TSB_CHARACTER_KITS[equippedFighterId];

  const isInCombatLock = Boolean(
    myActor &&
      (myActor.isKO ||
        (myActor.tsbHitstunTimer ?? 0) > 0.02 ||
        (myActor.tsbRagdollTimer ?? 0) > 0.02 ||
        (myActor.tsbRollTimer ?? 0) > 0.02 ||
        myActor.actionState === 'attack' ||
        myActor.actionState === 'skill' ||
        myActor.actionState === 'dash' ||
        myActor.actionState === 'wall_slam')
  );

  useEffect(() => {
    const updateLayout = () => {
      setIsTouchLayout(window.innerWidth <= 900 || navigator.maxTouchPoints > 0);
    };
    window.addEventListener('resize', updateLayout);
    return () => window.removeEventListener('resize', updateLayout);
  }, []);

  const computeAndSendMove = () => {
    const k = keysPressedRef.current;
    let fwd = 0;
    let right = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) right += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) right -= 1;

    lastMoveIntentRef.current = { fwd, right };
    if (fwd === 0 && right === 0) {
      onMoveInput(0, 0);
      return;
    }
    const len = Math.hypot(fwd, right);
    const nf = fwd / len;
    const nr = right / len;
    const yaw = cameraYawRef.current;
    const camFwdX = Math.sin(yaw);
    const camFwdZ = Math.cos(yaw);
    const camRightX = -Math.cos(yaw);
    const camRightZ = Math.sin(yaw);
    onMoveInput(camFwdX * nf + camRightX * nr, camFwdZ * nf + camRightZ * nr);
  };

  const computeDashDirectionFromInputs = (): TsbDashDirection => {
    const me = myActorRef.current;
    if (me && (me.tsbRagdollTimer ?? 0) > 0.02 && (me.tsbRollTimer ?? 0) <= 0.02) {
      return 'evasive';
    }
    const { fwd, right } = lastMoveIntentRef.current;
    if (fwd > 0.2) return 'front';
    if (fwd < -0.2) return 'back';
    if (right < -0.2) return 'left';
    if (right > 0.2) return 'right';
    return 'front';
  };

  const closeEmoteWheel = () => {
    if (!emoteWheelOpenRef.current) return;
    emoteWheelOpenRef.current = false;
    setEmoteWheelOpen(false);
    hoveredEmoteSliceRef.current = null;
    setHoveredEmoteSlice(null);
  };

  // Keyboard bindings tailored specifically for TSB Battlegrounds controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }

      if (e.code === 'ShiftLeft' && !e.repeat) {
        e.preventDefault();
        soundEngine.unlock();
        soundEngine.play('uiSelect');
        onToggleShiftLock();
        return;
      }

      if (e.code === 'KeyT' && !e.repeat) {
        soundEngine.unlock();
        soundEngine.play('uiClick');
        emoteWheelOpenRef.current = true;
        setEmoteWheelOpen(true);
        hoveredEmoteSliceRef.current = null;
        setHoveredEmoteSlice(null);
        return;
      }

      if (
        emoteWheelOpenRef.current &&
        (e.code === 'Digit1' ||
          e.code === 'Digit2' ||
          e.code === 'Digit3' ||
          e.code === 'Digit4' ||
          e.code === 'Digit5' ||
          e.code === 'Digit6')
      ) {
        e.preventDefault();
        const idx = Number(e.code.replace('Digit', '')) - 1;
        const chosen = equippedEmotes[idx];
        closeEmoteWheel();
        if (chosen) {
          onEmote?.(chosen);
        }
        return;
      }

      if (!e.repeat) {
        keysPressedRef.current.add(e.code);
      }

      if (
        e.code === 'KeyW' ||
        e.code === 'KeyA' ||
        e.code === 'KeyS' ||
        e.code === 'KeyD' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        closeEmoteWheel();
        computeAndSendMove();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          closeEmoteWheel();
          jumpHeldRef.current = true;
          onJumpHeldChange(true);
          onJump();
        }
        return;
      }

      if (e.code === 'Escape') {
        closeEmoteWheel();
        setRosterOpen(false);
        setCharPickerOpen(false);
        setControlsOpen(false);
        return;
      }

      if (e.repeat) return;

      if (e.code === 'KeyJ') {
        closeEmoteWheel();
        onTsbM1(jumpHeldRef.current);
      } else if (e.code === 'KeyQ') {
        e.preventDefault();
        closeEmoteWheel();
        onTsbDash(computeDashDirectionFromInputs());
      } else if (e.code === 'KeyF') {
        closeEmoteWheel();
        onBlockHoldChange(true);
        onCastAbility(1);
      } else if (e.code === 'KeyE') {
        closeEmoteWheel();
        onThrowDebris();
      } else if (e.code === 'Digit1') {
        onCastAbility(TSB_SKILL_SLOTS[0]);
      } else if (e.code === 'Digit2') {
        onCastAbility(TSB_SKILL_SLOTS[1]);
      } else if (e.code === 'Digit3') {
        onCastAbility(TSB_SKILL_SLOTS[2]);
      } else if (e.code === 'Digit4') {
        onCastAbility(TSB_SKILL_SLOTS[3]);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysPressedRef.current.delete(e.code);
      if (e.code === 'KeyT') {
        if (emoteWheelOpenRef.current) {
          const slice = hoveredEmoteSliceRef.current;
          closeEmoteWheel();
          if (slice !== null && equippedEmotes[slice]) {
            onEmote?.(equippedEmotes[slice]);
          }
        }
        return;
      }
      if (e.code === 'Space') {
        jumpHeldRef.current = false;
        onJumpHeldChange(false);
      } else if (e.code === 'KeyF') {
        onBlockHoldChange(false);
      } else if (
        e.code === 'KeyW' ||
        e.code === 'KeyA' ||
        e.code === 'KeyS' ||
        e.code === 'KeyD' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        computeAndSendMove();
      }
    };

    const onPointerMoveWheel = (e: PointerEvent) => {
      if (!emoteWheelOpenRef.current) return;
      const dx = e.clientX - window.innerWidth / 2;
      const dy = e.clientY - window.innerHeight / 2;
      const slice = resolveEmoteWheelSlice(dx, dy, MAX_EQUIPPED_EMOTES);
      if (slice !== hoveredEmoteSliceRef.current) {
        hoveredEmoteSliceRef.current = slice;
        setHoveredEmoteSlice(slice);
      }
    };

    const onWindowBlur = () => {
      keysPressedRef.current.clear();
      jumpHeldRef.current = false;
      onJumpHeldChange(false);
      onBlockHoldChange(false);
      onMoveInput(0, 0);
      closeEmoteWheel();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointermove', onPointerMoveWheel, { passive: true });
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointermove', onPointerMoveWheel);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    equippedEmotes,
    onBlockHoldChange,
    onCastAbility,
    onEmote,
    onJump,
    onJumpHeldChange,
    onMoveInput,
    onThrowDebris,
    onToggleShiftLock,
    onTsbDash,
    onTsbM1,
  ]);

  // Mobile Left Virtual Joystick Handlers
  const maxJoyRadius = 38;
  const applyJoyDelta = (clientX: number, clientY: number) => {
    const dx = clientX - joyCenterRef.current.x;
    const dy = clientY - joyCenterRef.current.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxJoyRadius);
    const nx = dist > 4 ? dx / dist : 0;
    const ny = dist > 4 ? dy / dist : 0;
    setJoyKnob({ x: nx * clamped, y: ny * clamped, active: true });

    if (dist <= 6) {
      lastMoveIntentRef.current = { fwd: 0, right: 0 };
      onMoveInput(0, 0);
      return;
    }
    const mag = Math.min(1, dist / maxJoyRadius);
    const right = nx * mag;
    const fwd = -ny * mag;
    lastMoveIntentRef.current = { fwd, right };
    const yaw = cameraYawRef.current;
    const camFwdX = Math.sin(yaw);
    const camFwdZ = Math.cos(yaw);
    const camRightX = -Math.cos(yaw);
    const camRightZ = Math.sin(yaw);
    onMoveInput(camFwdX * fwd + camRightX * right, camFwdZ * fwd + camRightZ * right);
  };

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    joyPointerIdRef.current = e.pointerId;
    joyCenterRef.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    applyJoyDelta(e.clientX, e.clientY);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    applyJoyDelta(e.clientX, e.clientY);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    joyPointerIdRef.current = null;
    setJoyKnob({ x: 0, y: 0, active: false });
    lastMoveIntentRef.current = { fwd: 0, right: 0 };
    onMoveInput(0, 0);
  };

  // Mobile Right-Side 360° Free Orbit Touch Drag Pad
  const handleOrbitTouchDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' && !isTouchLayout) return;
    orbitPointerRef.current = { id: e.pointerId, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleOrbitTouchMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = orbitPointerRef.current;
    if (!p || p.id !== e.pointerId || !tsbOrbitRef) return;
    const dx = e.clientX - p.lastX;
    const dy = e.clientY - p.lastY;
    p.lastX = e.clientX;
    p.lastY = e.clientY;
    tsbOrbitRef.current.deltaYaw -= dx * 0.007;
    tsbOrbitRef.current.deltaPitch += dy * 0.006;
  };

  const handleOrbitTouchUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (orbitPointerRef.current?.id === e.pointerId) {
      orbitPointerRef.current = null;
    }
  };

  const hpPct = myActor ? Math.max(0, Math.min(100, (myActor.hp / myActor.maxHp) * 100)) : 100;
  const evasiveCd = Math.max(0, myActor?.tsbEvasiveCooldown ?? 0);
  const frontBackCd = Math.max(0, myActor?.tsbFrontBackDashCooldown ?? 0);
  const sideCd = Math.max(0, myActor?.tsbSideDashCooldown ?? 0);
  const wallCd = Math.max(0, myActor?.tsbWallComboCooldown ?? 0);
  const wallWindow = Math.max(0, myActor?.tsbWallComboWindowTimer ?? 0);
  const isRagdolled = Boolean(myActor && (myActor.tsbRagdollTimer ?? 0) > 0.02 && (myActor.tsbRollTimer ?? 0) <= 0.02);
  const isRolled = Boolean(myActor && (myActor.tsbRollTimer ?? 0) > 0.02);
  const isGuardBroken = Boolean(myActor && (myActor.tsbGuardBreakTimer ?? 0) > 0.02);
  const isBlocking = Boolean(myActor?.shieldActive || myActor?.blockHeld);
  const isCountering = Boolean(myActor && (myActor.tsbCounterWindowTimer ?? 0) > 0.02);
  const carryingDebris = Boolean(myActor?.tsbCarryingDebris);
  const cooldowns = myActor?.tsbCooldowns ?? [0, 0, 0, 0];

  const statusTag = myActor?.isKO
    ? 'KNOCKED OUT'
    : isGuardBroken
    ? 'GUARD BROKEN'
    : isRolled
    ? 'DOWN SLAMMED · NO EVASIVE'
    : isRagdolled
    ? 'RAGDOLLED · PRESS [Q] EVASIVE'
    : isCountering
    ? 'COUNTER STANCE ACTIVE'
    : isBlocking
    ? 'BLOCKING (120°)'
    : myActor?.tsbBlackFlashReady
    ? 'BLACK FLASH READY (24%)'
    : myActor?.tsbCritReady
    ? 'CRIT M1 READY (10%)'
    : null;

  return (
    <div
      data-testid="tsb-hud-root"
      onContextMenu={(e) => e.preventDefault()}
      className="fixed inset-0 w-full h-full z-10 pointer-events-none select-none overflow-hidden flex flex-col justify-between p-2 sm:p-3 safe-area-pad"
    >
      {/* Mobile Right-Side 360 Orbit Drag Layer (sits behind interactive buttons on right half) */}
      {isTouchLayout && (
        <div
          data-testid="tsb-mobile-orbit-pad"
          onPointerDown={handleOrbitTouchDown}
          onPointerMove={handleOrbitTouchMove}
          onPointerUp={handleOrbitTouchUp}
          onPointerCancel={handleOrbitTouchUp}
          className="fixed top-14 right-0 bottom-28 w-1/2 pointer-events-auto z-0 touch-none"
          aria-label="Drag to orbit camera 360 degrees"
        />
      )}

      {/* Hit Flash Vignette */}
      {hitFlash && (
        <div
          key={hitFlash.id}
          aria-hidden="true"
          className="fixed inset-0 z-20 pointer-events-none animate-hit-vignette"
          style={{
            background:
              hitFlash.direction === 'left'
                ? 'radial-gradient(circle at 0% 50%, rgba(244,63,94,0.44), transparent 56%)'
                : hitFlash.direction === 'right'
                ? 'radial-gradient(circle at 100% 50%, rgba(244,63,94,0.44), transparent 56%)'
                : hitFlash.direction === 'top'
                ? 'radial-gradient(circle at 50% 0%, rgba(244,63,94,0.44), transparent 56%)'
                : hitFlash.direction === 'bottom'
                ? 'radial-gradient(circle at 50% 100%, rgba(244,63,94,0.44), transparent 56%)'
                : 'radial-gradient(circle at 50% 50%, transparent 45%, rgba(244,63,94,0.34) 100%)',
          }}
        />
      )}

      {/* Floating Combat Damage Popups */}
      {damagePopups.map((p) => (
        <div
          key={p.id}
          className="fixed z-25 pointer-events-none animate-dmg-float flex flex-col items-center"
          style={{ left: `${p.xPct}%`, top: `${p.yPct}%` }}
        >
          {p.label && (
            <span
              className="font-display font-bold text-[9px] sm:text-[10px] tracking-wider px-1.5 py-0.5 rounded bg-white/95 border border-slate-300 shadow-sm uppercase whitespace-nowrap"
              style={{ color: p.color === '#facc15' || p.color === '#38bdf8' ? '#0f172a' : p.color }}
            >
              {p.label}
            </span>
          )}
          {p.amount > 0 && (
            <span
              className={`font-display font-bold font-mono-num px-1.5 rounded-md bg-white/92 border border-slate-300 shadow-sm ${
                p.isBig ? 'text-sm sm:text-base text-rose-700' : 'text-xs sm:text-sm text-slate-950'
              }`}
            >
              -{p.amount}%
            </span>
          )}
        </div>
      ))}

      {/* Shift-Lock Center Crosshair */}
      {shiftLockEnabled && !myActor?.isKO && (
        <div
          data-testid="tsb-crosshair"
          aria-hidden="true"
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 pointer-events-none flex items-center justify-center"
        >
          <div className="relative w-7 h-7 flex items-center justify-center">
            <span className="absolute w-5 h-[2px] bg-white/95 shadow-[0_0_4px_rgba(15,23,42,0.9)] rounded-full" />
            <span className="absolute h-5 w-[2px] bg-white/95 shadow-[0_0_4px_rgba(15,23,42,0.9)] rounded-full" />
            <span className="w-2 h-2 rounded-full border-2 border-amber-400 bg-slate-950/60" />
          </div>
        </div>
      )}

      {/* TOP BAR: Live Server Count + Roster + Quick TSB Controls */}
      <div className="relative z-20 w-full flex flex-wrap items-start justify-between gap-2 pointer-events-none">
        {/* Top-Left Cluster */}
        <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto relative">
          {/* ONLINE IN TSB: X Pill (Click to Expand Server Roster) */}
          <button
            type="button"
            data-testid="tsb-online-pill"
            onClick={() => {
              soundEngine.play('uiClick');
              setRosterOpen((v) => !v);
              setCharPickerOpen(false);
              setControlsOpen(false);
            }}
            className="h-9 px-3 rounded-xl bg-slate-950/92 hover:bg-slate-900 border border-emerald-400/75 text-white font-display font-bold text-xs flex items-center gap-1.5 shadow-md cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="tracking-wide whitespace-nowrap">ONLINE IN TSB: {liveOnlineCount}</span>
            {rosterOpen ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          {/* On-the-Fly Character Switcher Button */}
          <button
            type="button"
            data-testid="tsb-characters-btn"
            onClick={() => {
              soundEngine.play('uiClick');
              setCharPickerOpen((v) => !v);
              setRosterOpen(false);
              setControlsOpen(false);
            }}
            className="h-9 px-2.5 sm:px-3 rounded-xl bg-white/95 hover:bg-white border border-slate-300 text-slate-900 font-display font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
            title="Switch Character Anytime Out of Combat"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: FIGHTER_ACCENT_HEX[equippedFighterId] }}
            />
            <span className="whitespace-nowrap">Characters · {fighterSpec.name}</span>
          </button>

          {/* Training Dummy Behavior Toggle */}
          <button
            type="button"
            data-testid="tsb-dummy-mode-btn"
            onClick={() => {
              soundEngine.play('uiSelect');
              onSetDummyMode(nextDummyMode(dummyMode));
            }}
            className="h-9 px-2.5 rounded-xl bg-white/95 hover:bg-white border border-slate-300 text-slate-800 font-display font-bold text-[11px] flex items-center gap-1 shadow-sm cursor-pointer whitespace-nowrap"
            title="Cycle Practice Dummy AI (Idle / Auto-Block / Auto-Evasive)"
          >
            <Shield className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>Dummy: {DUMMY_MODE_LABEL[dummyMode]}</span>
          </button>

          {/* Spawn TSB AI Fighters (0-4) Toggle */}
          <button
            type="button"
            data-testid="tsb-ai-count-btn"
            onClick={() => {
              soundEngine.play('uiSelect');
              onSetAiCount((aiCount + 1) % 5);
            }}
            className={`h-9 px-2.5 rounded-xl border font-display font-bold text-[11px] flex items-center gap-1 shadow-sm cursor-pointer whitespace-nowrap ${
              aiCount > 0
                ? 'bg-amber-400 border-amber-500 text-slate-950'
                : 'bg-white/95 hover:bg-white border-slate-300 text-slate-800'
            }`}
            title="Spawn 0-4 roaming TSB AI Fighters"
          >
            <Bot className="w-3.5 h-3.5 shrink-0" />
            <span>AI Fighters: {aiCount}</span>
          </button>

          {/* Roblox-Style Compact Server Roster Dropdown */}
          {rosterOpen && (
            <div
              data-testid="tsb-server-roster"
              className="absolute top-11 left-0 w-72 sm:w-80 rounded-2xl bg-slate-950/95 border border-slate-700 text-white p-3 shadow-xl z-40"
            >
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
                <span className="font-display font-bold text-xs tracking-wider text-emerald-400 uppercase">
                  TSB Public Server ({room.roomCode})
                </span>
                <span className="text-[11px] font-mono-num text-slate-300">
                  {liveOnlineCount} Online
                </span>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1">
                {roster.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2 text-center">No players synced yet.</p>
                ) : (
                  roster.map((entry) => {
                    const f = FIGHTER_BY_ID[entry.fighterId];
                    const isMe = entry.playerId === playerId;
                    return (
                      <div
                        key={entry.playerId}
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs ${
                          isMe ? 'bg-slate-800 border border-amber-400/50' : 'bg-slate-900/90'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: FIGHTER_ACCENT_HEX[entry.fighterId] }}
                          />
                          <span className="font-semibold truncate">
                            {entry.name}
                            {isMe ? ' (You)' : ''}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-display uppercase shrink-0">
                            {f?.name ?? entry.fighterId}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono-num shrink-0">
                          <span className="text-amber-400 font-bold inline-flex items-center gap-0.5" title="Kill Streak">
                            {entry.killStreak}
                            <Zap className="w-3 h-3" />
                          </span>
                          <span className="text-slate-300 text-[11px]">{entry.kills}K</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* On-the-Fly Character Switcher Popover */}
          {charPickerOpen && (
            <div
              data-testid="tsb-character-picker"
              className="absolute top-11 left-0 sm:left-32 w-80 sm:w-96 rounded-2xl bg-white border border-slate-300 text-slate-900 p-3 shadow-xl z-40"
            >
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200">
                <div>
                  <h3 className="font-display font-bold text-xs uppercase tracking-wider text-slate-900">
                    Switch TSB Character
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    {isInCombatLock
                      ? 'Wait until out of combat / respawned to swap.'
                      : 'Switches cleanly & resets cooldowns at safe spawn.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCharPickerOpen(false)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-900 px-1.5 py-0.5 cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {FIGHTERS.map((f) => {
                  const active = f.id === equippedFighterId;
                  const kit = TSB_CHARACTER_KITS[f.id];
                  return (
                    <button
                      key={f.id}
                      type="button"
                      data-testid={`tsb-pick-${f.id}`}
                      disabled={isInCombatLock && !active}
                      onClick={() => {
                        soundEngine.play('uiSelect');
                        onSwitchCharacter(f.id);
                        setCharPickerOpen(false);
                      }}
                      className={`w-full text-left p-2 rounded-xl border transition cursor-pointer disabled:opacity-45 ${
                        active
                          ? 'bg-slate-900 text-white border-amber-400'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-900 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: FIGHTER_ACCENT_HEX[f.id] }}
                          />
                          <span className="font-display font-bold text-xs">{f.name}</span>
                        </div>
                        <span
                          className={`text-[10px] font-display font-bold uppercase px-1.5 py-0.5 rounded ${
                            kit[3].isCounter
                              ? active
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-amber-100 text-amber-900'
                              : active
                              ? 'bg-slate-700 text-slate-200'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {kit[3].isCounter ? 'Has Counter (4)' : 'No Counter'}
                        </span>
                      </div>
                      <p className={`text-[10px] mt-1 truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                        {kit.map((s) => `${s.slot}:${s.name}`).join(' · ')}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Top-Right Cluster: Kills/Streak/Coins + Shift-Lock + Help + Leave */}
        <div className="flex items-center gap-1.5 pointer-events-auto relative">
          <div className="h-9 px-2.5 rounded-xl bg-white/95 border border-slate-300 shadow-sm flex items-center gap-2 text-xs font-mono-num text-slate-900">
            <span className="font-bold">{myActor?.kills ?? 0} KOs</span>
            <span className="text-amber-600 font-bold inline-flex items-center gap-0.5">
              {myActor?.tsbKillStreak ?? 0}
              <Zap className="w-3 h-3" />
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 text-amber-700 font-bold">
              <Coins className="w-3.5 h-3.5" />
              {coins.toLocaleString()}
            </span>
          </div>

          <button
            type="button"
            data-testid="tsb-shift-lock-btn"
            onClick={() => {
              soundEngine.play('uiSelect');
              onToggleShiftLock();
            }}
            className={`h-9 px-2.5 sm:px-3 rounded-xl border font-display font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap ${
              shiftLockEnabled
                ? 'bg-amber-400 border-amber-500 text-slate-950'
                : 'bg-white/95 hover:bg-white border-slate-300 text-slate-800'
            }`}
            title="Toggle Shift-Lock [Left Shift]"
          >
            {shiftLockEnabled ? (
              <Lock className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Unlock className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Shift-Lock {shiftLockEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <button
            type="button"
            data-testid="tsb-controls-btn"
            onClick={() => {
              soundEngine.play('uiClick');
              setControlsOpen((v) => !v);
              setRosterOpen(false);
              setCharPickerOpen(false);
            }}
            className="h-9 w-9 rounded-xl bg-white/95 hover:bg-white border border-slate-300 text-slate-800 flex items-center justify-center shadow-sm cursor-pointer"
            title="TSB Controls & Tech Guide"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleChat}
            className="relative h-9 w-9 rounded-xl bg-white/95 hover:bg-white border border-slate-300 text-slate-800 flex items-center justify-center shadow-sm cursor-pointer"
            title="Server Chat"
          >
            <MessageCircle className="w-4 h-4" />
            {unreadChatCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center">
                {unreadChatCount}
              </span>
            )}
          </button>

          <MusicToggleButton compact />
          <FullscreenControls compact />

          <button
            type="button"
            data-testid="tsb-leave-btn"
            onClick={() => {
              soundEngine.play('uiClick');
              onLeave();
            }}
            className="h-9 px-2.5 sm:px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-display font-bold text-xs flex items-center gap-1 shadow-sm cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Leave</span>
          </button>

          {controlsOpen && (
            <div
              data-testid="tsb-controls-popover"
              className="absolute top-11 right-0 w-72 rounded-2xl bg-slate-950/95 border border-slate-700 text-white p-3 shadow-xl z-40 text-[11px] space-y-1.5"
            >
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-800">
                <span className="font-display font-bold text-amber-400 uppercase tracking-wider">
                  TSB Combat Controls
                </span>
                <button
                  type="button"
                  onClick={() => setControlsOpen(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <p><strong className="text-amber-300">RMB Drag / Touch Drag:</strong> Free 360° Camera Orbit</p>
              <p><strong className="text-amber-300">Scroll Wheel:</strong> Camera Zoom</p>
              <p><strong className="text-amber-300">Left Shift:</strong> Toggle Shift-Lock Crosshair</p>
              <p><strong className="text-amber-300">LMB / J:</strong> 4-Hit M1 Chain (4th hits ragdoll)</p>
              <p><strong className="text-amber-300">3x M1 + Hold Space + M1:</strong> Mini-Uppercut</p>
              <p><strong className="text-amber-300">3x M1 + Jump → Air M1:</strong> Downslam (Locks Evasive)</p>
              <p><strong className="text-amber-300">Q + WASD:</strong> Front/Back (5s) · Side Dash (2s)</p>
              <p><strong className="text-amber-300">Q while Ragdolled:</strong> Evasive Ragdoll Cancel (18s)</p>
              <p><strong className="text-amber-300">W + Q at Wall Impact:</strong> Wall Combo (+12%)</p>
              <p><strong className="text-amber-300">Hold F:</strong> Frontal Block (0.18s = Perfect Crit → Black Flash)</p>
              <p><strong className="text-amber-300">E:</strong> Pick Up / Throw Concrete Debris (7%)</p>
              <p><strong className="text-amber-300">1 – 4:</strong> 4 Base Skills · <strong className="text-amber-300">Hold T:</strong> Emotes</p>
            </div>
          )}
        </div>
      </div>

      {/* CENTER-SCREEN PROMPTS & KO RESPAWN OVERLAY */}
      <div className="relative z-20 flex-1 flex flex-col items-center justify-center pointer-events-none gap-2">
        {myActor?.isKO && (
          <div
            data-testid="tsb-respawn-overlay"
            className="rounded-2xl bg-slate-950/92 border border-rose-500/80 px-6 py-4 text-center text-white shadow-2xl max-w-xs"
          >
            <p className="font-display font-bold text-base tracking-wider text-rose-400 uppercase">
              Knocked Out
            </p>
            <p className="font-mono-num text-2xl font-extrabold text-white mt-1">
              Respawning in {Math.max(0.1, myActor.tsbRespawnTimer ?? TSB_RESPAWN_DELAY_SEC).toFixed(1)}s
            </p>
            <p className="text-[11px] text-slate-300 mt-1">
              Server stays live — dropping you right back into the arena.
            </p>
          </div>
        )}

        {!myActor?.isKO && wallWindow > 0.02 && wallCd <= 0.05 && (
          <div
            data-testid="tsb-wall-combo-prompt"
            className="px-4 py-1.5 rounded-xl bg-amber-400 border-2 border-slate-950 text-slate-950 font-display font-extrabold text-xs tracking-wider shadow-lg uppercase"
          >
            WALL SLAM! Press [W + Q] for Wall Combo (+{TSB_WALL_COMBO.bonusDamage}%)
          </div>
        )}

        {!myActor?.isKO && statusTag && (
          <div className="px-3 py-1 rounded-lg bg-slate-950/88 border border-slate-700 text-amber-300 font-display font-bold text-[11px] tracking-wider uppercase shadow-md">
            {statusTag}
          </div>
        )}

        {!myActor?.isKO && carryingDebris && (
          <div className="px-3 py-1 rounded-lg bg-slate-900/92 border border-amber-400 text-amber-200 font-display font-bold text-[11px] tracking-wider uppercase shadow">
            Carrying Debris — Press [E] to Throw (7%)
          </div>
        )}
      </div>

      {/* Live Chat Drawer */}
      {chatOpen && (
        <div className="fixed left-3 top-14 z-35 pointer-events-auto">
          <RoomChatBox
            messages={chatMessages}
            playerId={playerId}
            isOpen={chatOpen}
            inMatch
            unreadCount={unreadChatCount}
            onToggleOpen={onToggleChat}
            onSendMessage={onSendChat}
          />
        </div>
      )}

      {/* Emote Wheel Overlay */}
      <EmoteWheelOverlay
        open={emoteWheelOpen}
        equippedEmotes={equippedEmotes}
        hoveredSlice={hoveredEmoteSlice}
        onHoverSlice={setHoveredEmoteSlice}
        onSelectSlice={(idx: number) => {
          closeEmoteWheel();
          const em = equippedEmotes[idx];
          if (em) onEmote?.(em);
        }}
        onCancel={closeEmoteWheel}
      />

      {/* BOTTOM DOCK: Mobile Left Joystick | Center TSB HP + Dashes + 1-4 Skills | Mobile Right Buttons */}
      <div className="relative z-20 w-full flex items-end justify-between gap-2 pointer-events-none">
        {/* Left: Mobile Joystick (or Combo Counter on Desktop) */}
        <div className="flex items-end gap-2 pointer-events-auto">
          {isTouchLayout && (
            <div
              data-testid="tsb-joystick"
              onPointerDown={handleJoyDown}
              onPointerMove={handleJoyMove}
              onPointerUp={handleJoyUp}
              onPointerCancel={handleJoyUp}
              className="relative w-24 h-24 rounded-full bg-slate-950/55 border-2 border-white/40 flex items-center justify-center touch-none shadow-lg"
            >
              <div
                className="w-10 h-10 rounded-full bg-white/90 border-2 border-slate-900 shadow-md"
                style={{
                  transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)`,
                }}
              />
            </div>
          )}

          {(myActor?.comboCount ?? 0) > 1 && (
            <div className="px-3 py-1.5 rounded-xl bg-slate-950/90 border border-amber-400/70 text-white shadow-md">
              <span className="font-mono-num font-extrabold text-lg text-amber-400">
                {myActor?.comboCount}x
              </span>{' '}
              <span className="font-display font-bold text-[10px] uppercase tracking-wider text-slate-200">
                COMBO
              </span>
            </div>
          )}
        </div>

        {/* Bottom-Center: Clean 100% HP Bar + Dash/Evasive Gauges + 4 Base Skills (1, 2, 3, 4) */}
        <div className="flex flex-col items-center gap-1.5 pointer-events-auto mx-auto max-w-full">
          {/* Evasive & Dash Readiness Row */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <div
              data-testid="tsb-evasive-badge"
              className={`px-2 py-0.5 rounded-lg border text-[10px] font-display font-bold tracking-wide shadow-xs ${
                evasiveCd > 0.05
                  ? 'bg-slate-900/90 border-slate-700 text-slate-300'
                  : 'bg-emerald-500 border-emerald-600 text-slate-950'
              }`}
            >
              EVASIVE [Q]: {evasiveCd > 0.05 ? `${evasiveCd.toFixed(1)}s` : 'READY'}
            </div>

            <div className="px-2 py-0.5 rounded-lg bg-slate-900/90 border border-slate-700 text-[10px] font-mono-num text-slate-200 flex items-center gap-2 shadow-xs">
              <span>
                F/B DASH:{' '}
                <strong className={frontBackCd > 0.05 ? 'text-slate-400' : 'text-sky-400'}>
                  {frontBackCd > 0.05 ? `${frontBackCd.toFixed(1)}s` : 'RDY'}
                </strong>
              </span>
              <span>
                SIDE:{' '}
                <strong className={sideCd > 0.05 ? 'text-slate-400' : 'text-amber-300'}>
                  {sideCd > 0.05 ? `${sideCd.toFixed(1)}s` : 'RDY'}
                </strong>
              </span>
              <span className="hidden sm:inline">
                WALL:{' '}
                <strong className={wallCd > 0.05 ? 'text-slate-400' : 'text-rose-400'}>
                  {wallCd > 0.05 ? `${wallCd.toFixed(1)}s` : 'RDY'}
                </strong>
              </span>
            </div>

            <button
              type="button"
              data-testid="tsb-debris-btn"
              onClick={() => {
                soundEngine.play('uiClick');
                onThrowDebris();
              }}
              className={`px-2 py-0.5 rounded-lg border text-[10px] font-display font-bold cursor-pointer shadow-xs ${
                carryingDebris
                  ? 'bg-amber-400 border-amber-500 text-slate-950'
                  : 'bg-white/92 hover:bg-white border-slate-300 text-slate-800'
              }`}
              title="Pick Up or Throw Concrete Debris [E]"
            >
              {carryingDebris ? '[E] THROW DEBRIS 7%' : '[E] Debris'}
            </button>

            <button
              type="button"
              onClick={() => {
                soundEngine.play('uiClick');
                setEmoteWheelOpen((v) => !v);
                emoteWheelOpenRef.current = !emoteWheelOpenRef.current;
              }}
              className="px-2 py-0.5 rounded-lg bg-white/92 hover:bg-white border border-slate-300 text-slate-800 text-[10px] font-display font-bold flex items-center gap-1 cursor-pointer shadow-xs"
              title="Quick Emotes [Hold T]"
            >
              <Smile className="w-3 h-3" />
              <span className="hidden sm:inline">Emote</span>
            </button>
          </div>

          {/* 100% HP Bar */}
          <div className="w-[260px] sm:w-[390px] rounded-xl bg-slate-950/92 border border-slate-700 px-3 py-1.5 shadow-lg">
            <div className="flex items-center justify-between text-[11px] font-display font-bold text-white mb-1">
              <div className="flex items-center gap-1.5 truncate">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: FIGHTER_ACCENT_HEX[equippedFighterId] }}
                />
                <span className="truncate">{fighterSpec.name}</span>
                {myActor && (
                  <span className="text-[10px] text-slate-400 font-mono-num">
                    M1 {(myActor.comboStep % 4) + 1}/4
                  </span>
                )}
              </div>
              <span data-testid="tsb-hp-pct" className="font-mono-num text-emerald-400">
                {Math.max(0, Math.round(hpPct))}% HP
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-100 ${
                  hpPct > 50 ? 'bg-emerald-400' : hpPct > 25 ? 'bg-amber-400' : 'bg-rose-500'
                }`}
                style={{ width: `${hpPct}%` }}
              />
            </div>
          </div>

          {/* 4 Numbered TSB Skill Slots (1, 2, 3, 4) — Zero Awakening/Ult/Domain */}
          <div className="flex items-center justify-center gap-1.5 sm:gap-2">
            {skills.map((sk, idx) => {
              const cd = Math.max(0, cooldowns[idx] ?? 0);
              const onCd = cd > 0.05;
              const slot = TSB_SKILL_SLOTS[idx];
              return (
                <button
                  key={sk.slot}
                  type="button"
                  data-testid={`tsb-skill-${sk.slot}`}
                  disabled={Boolean(myActor?.isKO)}
                  onClick={() => {
                    soundEngine.unlock();
                    onCastAbility(slot);
                  }}
                  title={`${sk.name}: ${sk.shortDesc}`}
                  className={`relative w-[80px] sm:w-[114px] h-[56px] sm:h-[64px] rounded-xl border p-1.5 flex flex-col justify-between text-left transition cursor-pointer disabled:opacity-45 shadow-md ${
                    onCd
                      ? 'bg-slate-900/92 border-slate-700 text-slate-400'
                      : sk.isCounter
                      ? 'bg-amber-400 hover:bg-amber-300 border-amber-500 text-slate-950'
                      : sk.unblockable
                      ? 'bg-rose-950/95 hover:bg-rose-900 border-rose-500/80 text-white'
                      : 'bg-slate-950/92 hover:bg-slate-900 border-slate-600 text-white'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="px-1.5 py-0.2 rounded bg-white/15 font-mono-num font-bold text-[10px]">
                      {sk.slot}
                    </span>
                    <span className="text-[8px] sm:text-[9px] font-display font-bold uppercase tracking-tight">
                      {sk.isCounter
                        ? 'COUNTER'
                        : sk.unblockable
                        ? 'GUARD BRK'
                        : sk.hitsGrounded
                        ? 'DOWNED'
                        : sk.isExtender
                        ? 'EXTEND'
                        : `${sk.damage}%`}
                    </span>
                  </div>
                  <div className="font-display font-bold text-[9.5px] sm:text-[10.5px] leading-[1.12] break-words">
                    {sk.name}
                  </div>
                  {onCd && (
                    <div className="absolute inset-0 rounded-xl bg-slate-950/80 flex items-center justify-center font-mono-num font-extrabold text-sm text-amber-300">
                      {cd.toFixed(1)}s
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Mobile Touch Combat Action Cluster */}
        <div className="flex items-end gap-1.5 pointer-events-auto">
          {isTouchLayout && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="tsb-touch-block"
                onPointerDown={() => {
                  onBlockHoldChange(true);
                  onCastAbility(1);
                }}
                onPointerUp={() => onBlockHoldChange(false)}
                onPointerCancel={() => onBlockHoldChange(false)}
                className={`w-12 h-12 rounded-xl border font-display font-bold text-[10px] flex flex-col items-center justify-center shadow-md ${
                  isBlocking
                    ? 'bg-sky-500 border-sky-300 text-slate-950'
                    : 'bg-slate-900/90 border-slate-600 text-white'
                }`}
              >
                <Shield className="w-4 h-4" />
                <span>BLOCK</span>
              </button>

              <button
                type="button"
                data-testid="tsb-touch-dash"
                onClick={() => onTsbDash(computeDashDirectionFromInputs())}
                className="w-12 h-12 rounded-xl bg-slate-900/90 border border-amber-400/75 text-amber-300 font-display font-bold text-[10px] flex flex-col items-center justify-center shadow-md"
              >
                <Wind className="w-4 h-4" />
                <span>DASH</span>
              </button>

              <button
                type="button"
                data-testid="tsb-touch-jump"
                onPointerDown={() => {
                  jumpHeldRef.current = true;
                  onJumpHeldChange(true);
                  onJump();
                }}
                onPointerUp={() => {
                  jumpHeldRef.current = false;
                  onJumpHeldChange(false);
                }}
                onPointerCancel={() => {
                  jumpHeldRef.current = false;
                  onJumpHeldChange(false);
                }}
                className="w-12 h-12 rounded-xl bg-slate-900/90 border border-slate-600 text-white font-display font-bold text-[10px] flex flex-col items-center justify-center shadow-md"
              >
                <ArrowUp className="w-4 h-4" />
                <span>JUMP</span>
              </button>

              <button
                type="button"
                data-testid="tsb-touch-m1"
                onClick={() => onTsbM1(jumpHeldRef.current)}
                className="w-12 h-12 rounded-xl bg-amber-400 border border-amber-500 text-slate-950 font-display font-extrabold text-xs flex flex-col items-center justify-center shadow-lg"
              >
                <Swords className="w-4 h-4" />
                <span>M1</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tiny Hidden Accessibility/Test Anchor for Dash CD Constant */}
      <span className="sr-only" data-evasive-max={TSB_DASH_CONFIG.evasiveCooldownSec}>
        <Crosshair className="w-0 h-0" />
        <Zap className="w-0 h-0" />
      </span>
    </div>
  );
});
