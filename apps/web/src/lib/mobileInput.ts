import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect, useRef } from "react";

export interface BeforeInputSubmitCheck {
  inputType: string;
  shiftEnterPending: boolean;
}

export interface ComposerKeyDownContext {
  showSlashDropdown: boolean;
  slashCount: number;
  onStepSlash: (delta: number) => void;
  onDismissSlash: () => void;
  showMentionDropdown: boolean;
  mentionCount: number;
  onStepMention: (delta: number) => void;
  onDismissMention: () => void;
  editingMessage: boolean;
  isTextEmpty: boolean;
  onCancelEdit: () => void;
  onRequestEditLastOwn: () => void;
  onEnterAction: () => void;
}

/**
 * Shared keydown logic for chat message composers: handles slash/mention menu
 * navigation, Escape/ArrowUp edit shortcuts, and Enter-to-send (Shift+Enter inserts newline).
 */
export function handleComposerTextareaKeyDown(
  e: Pick<ReactKeyboardEvent<HTMLTextAreaElement>, "key" | "shiftKey" | "preventDefault"> & {
    nativeEvent?: { isComposing?: boolean };
  },
  ctx: ComposerKeyDownContext,
): boolean {
  if (e.nativeEvent?.isComposing) return false;
  if (ctx.showSlashDropdown && ctx.slashCount > 0) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      ctx.onStepSlash(e.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      ctx.onEnterAction();
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      ctx.onDismissSlash();
      return true;
    }
  }
  if (ctx.showMentionDropdown && ctx.mentionCount > 0) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      ctx.onStepMention(e.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      ctx.onEnterAction();
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      ctx.onDismissMention();
      return true;
    }
  }
  if (e.key === "Escape" && ctx.editingMessage) {
    e.preventDefault();
    ctx.onCancelEdit();
    return true;
  }
  if (e.key === "ArrowUp" && ctx.isTextEmpty && !ctx.editingMessage) {
    e.preventDefault();
    ctx.onRequestEditLastOwn();
    return true;
  }
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    ctx.onEnterAction();
    return true;
  }
  return false;
}

/**
 * Mobile virtual keyboards (especially Android Chrome / Gboard / Samsung Keyboard
 * with predictive text / IME active) often dispatch `keydown` with `key === "Unidentified"`
 * or `isComposing === true`, skipping `onKeyDown` Enter checks and emitting a native
 * `beforeinput` event with `inputType === "insertLineBreak"` or `"insertParagraph"`.
 *
 * Returns true when `beforeinput` should trigger message submission instead of
 * inserting a newline. Desktop `Shift+Enter` sets `shiftEnterPending = true` so
 * explicit line breaks remain preserved.
 */
export function shouldSubmitOnBeforeInput(check: BeforeInputSubmitCheck): boolean {
  if (check.inputType !== "insertLineBreak" && check.inputType !== "insertParagraph") {
    return false;
  }
  return !check.shiftEnterPending;
}

export function createEnterSubmitKeyDown(
  onSubmit: () => void,
): (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void {
  return (e) => {
    if (!e.nativeEvent.isComposing && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  };
}

/**
 * Attaches a native `beforeinput` + `keydown` listener on a `<textarea>` so pressing
 * Enter / Send on mobile virtual keyboards reliably submits, while preserving
 * `Shift+Enter` newlines on hardware keyboards.
 */
export function useTextareaEnterSubmit(
  ref: RefObject<HTMLTextAreaElement | null>,
  onSubmit: () => void,
  enabled = true,
  mountKey?: unknown,
): void {
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const shiftEnterPendingRef = useRef(false);

  useEffect(() => {
    void mountKey;
    const el = ref.current;
    if (!el || !enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      shiftEnterPendingRef.current = e.key === "Enter" && e.shiftKey;
    };

    const handleKeyUp = () => {
      shiftEnterPendingRef.current = false;
    };

    const handleBeforeInput = (e: InputEvent) => {
      const pendingShift = shiftEnterPendingRef.current;
      shiftEnterPendingRef.current = false;
      if (shouldSubmitOnBeforeInput({ inputType: e.inputType, shiftEnterPending: pendingShift })) {
        e.preventDefault();
        onSubmitRef.current();
      }
    };

    el.addEventListener("keydown", handleKeyDown, true);
    el.addEventListener("keyup", handleKeyUp, true);
    el.addEventListener("beforeinput", handleBeforeInput);
    return () => {
      el.removeEventListener("keydown", handleKeyDown, true);
      el.removeEventListener("keyup", handleKeyUp, true);
      el.removeEventListener("beforeinput", handleBeforeInput);
    };
  }, [ref, enabled, mountKey]);
}
