import {
  resolveUpdateBubbleTransition,
  shouldTriggerUpdateBubbleCelebration,
  shouldTriggerUpdateBubbleErrorShake,
  UPDATE_BUBBLE_EXIT_GHOST_MS,
  UPDATE_BUBBLE_IMPULSE_MS,
  type UpdateBubbleStage,
  type UpdateBubbleTransitionKind,
} from "@lsm/shared/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const READY_RIPPLE_DURATION_MS = 720;

export type UpdateBubbleImpulse = "enter" | "ready" | "error" | null;

export interface ExitingBubbleGhost {
  stage: UpdateBubbleStage;
  percent: number;
  seq: number;
}

interface ReadyRippleEffect {
  tone: "emerald" | "amber";
  seq: number;
}

interface UpdateBubbleTransitionState {
  transitionKind: UpdateBubbleTransitionKind;
  transitionSeq: number;
  impulse: UpdateBubbleImpulse;
  exitingGhost: ExitingBubbleGhost | null;
  ripple: ReadyRippleEffect | null;
}

/**
 * Coordinates enter/morph/celebration/error transitions and short-lived exit ghosts
 * for floating update indicators without re-running on download progress ticks.
 */
export function useUpdateBubbleTransition(
  stage: UpdateBubbleStage | null,
  percent = 0,
): UpdateBubbleTransitionState {
  const prevStageRef = useRef<UpdateBubbleStage | null>(null);
  const latestPercentRef = useRef(percent);
  latestPercentRef.current = percent;

  const seqRef = useRef(0);
  const ghostTimerRef = useRef<number | null>(null);
  const impulseTimerRef = useRef<number | null>(null);
  const rippleTimerRef = useRef<number | null>(null);

  const [state, setState] = useState<UpdateBubbleTransitionState>(() => ({
    transitionKind: stage ? "enter" : "none",
    transitionSeq: 0,
    impulse: stage ? "enter" : null,
    exitingGhost: null,
    ripple: null,
  }));

  useIsomorphicLayoutEffect(() => {
    const clearTimer = (ref: { current: number | null }) => {
      if (ref.current !== null && typeof window !== "undefined") {
        window.clearTimeout(ref.current);
        ref.current = null;
      }
    };

    if (!stage) {
      prevStageRef.current = null;
      clearTimer(ghostTimerRef);
      clearTimer(impulseTimerRef);
      clearTimer(rippleTimerRef);
      setState((prev) =>
        prev.transitionKind === "none" && !prev.impulse && !prev.exitingGhost && !prev.ripple
          ? prev
          : {
              transitionKind: "none",
              transitionSeq: prev.transitionSeq,
              impulse: null,
              exitingGhost: null,
              ripple: null,
            },
      );
      return;
    }

    const prevStage = prevStageRef.current;
    prevStageRef.current = stage;

    if (prevStage === stage) return;

    const kind = resolveUpdateBubbleTransition(prevStage, stage);
    const seq = ++seqRef.current;

    clearTimer(ghostTimerRef);
    clearTimer(impulseTimerRef);

    // Keep the exact same RotateCw icon seamlessly in place across ready/deferred/installing.
    const isActionRotateStage = (s: UpdateBubbleStage | null) =>
      s === "ready" || s === "deferred" || s === "installing";
    const keepSameIcon = isActionRotateStage(prevStage) && isActionRotateStage(stage);
    const nextGhost: ExitingBubbleGhost | null =
      prevStage && !keepSameIcon
        ? { stage: prevStage, percent: latestPercentRef.current, seq }
        : null;

    let nextImpulse: UpdateBubbleImpulse = null;
    if (kind === "enter") nextImpulse = "enter";
    else if (shouldTriggerUpdateBubbleCelebration(kind)) nextImpulse = "ready";
    else if (shouldTriggerUpdateBubbleErrorShake(kind)) nextImpulse = "error";

    let nextRipple: ReadyRippleEffect | null = null;
    if (shouldTriggerUpdateBubbleCelebration(kind)) {
      clearTimer(rippleTimerRef);
      nextRipple = { tone: stage === "deferred" ? "amber" : "emerald", seq };
    }

    setState((prev) => ({
      transitionKind: kind,
      transitionSeq: seq,
      impulse: nextImpulse,
      exitingGhost: nextGhost,
      ripple: nextRipple ?? prev.ripple,
    }));

    if (typeof window !== "undefined") {
      if (nextGhost) {
        ghostTimerRef.current = window.setTimeout(() => {
          ghostTimerRef.current = null;
          setState((prev) =>
            prev.exitingGhost?.seq === seq ? { ...prev, exitingGhost: null } : prev,
          );
        }, UPDATE_BUBBLE_EXIT_GHOST_MS);
      }
      if (nextImpulse) {
        impulseTimerRef.current = window.setTimeout(() => {
          impulseTimerRef.current = null;
          setState((prev) => (prev.transitionSeq === seq ? { ...prev, impulse: null } : prev));
        }, UPDATE_BUBBLE_IMPULSE_MS);
      }
      if (nextRipple) {
        rippleTimerRef.current = window.setTimeout(() => {
          rippleTimerRef.current = null;
          setState((prev) => (prev.ripple?.seq === seq ? { ...prev, ripple: null } : prev));
        }, READY_RIPPLE_DURATION_MS);
      }
    }
  }, [stage]);

  useEffect(() => {
    return () => {
      if (typeof window === "undefined") return;
      if (ghostTimerRef.current !== null) window.clearTimeout(ghostTimerRef.current);
      if (impulseTimerRef.current !== null) window.clearTimeout(impulseTimerRef.current);
      if (rippleTimerRef.current !== null) window.clearTimeout(rippleTimerRef.current);
    };
  }, []);

  return state;
}
