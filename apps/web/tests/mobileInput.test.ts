import assert from "node:assert/strict";
import test from "node:test";
import {
  type ComposerKeyDownContext,
  handleComposerTextareaKeyDown,
  shouldSubmitOnBeforeInput,
} from "../src/lib/mobileInput.js";
import { computeVisualViewportState } from "../src/lib/visualViewportSync.js";

test("computeVisualViewportState leaves desktop viewport untouched", () => {
  assert.deepEqual(
    computeVisualViewportState({
      innerHeight: 900,
      vvHeight: 900,
      vvOffsetTop: 0,
      vvScale: 1,
      isCoarsePointer: false,
    }),
    { cssHeightPx: null, keyboardOpen: false, shouldResetScroll: false },
  );
});

test("computeVisualViewportState shrinks viewport and resets scroll when iOS keyboard opens", () => {
  assert.deepEqual(
    computeVisualViewportState({
      innerHeight: 844,
      vvHeight: 508,
      vvOffsetTop: 112,
      vvScale: 1,
      isCoarsePointer: true,
    }),
    { cssHeightPx: 508, keyboardOpen: true, shouldResetScroll: true },
  );
});

test("computeVisualViewportState ignores pinch-zoomed viewports", () => {
  assert.deepEqual(
    computeVisualViewportState({
      innerHeight: 844,
      vvHeight: 422,
      vvOffsetTop: 80,
      vvScale: 2,
      isCoarsePointer: true,
    }),
    { cssHeightPx: null, keyboardOpen: false, shouldResetScroll: false },
  );
});

test("computeVisualViewportState syncs coarse-pointer address bar height without marking keyboard open", () => {
  assert.deepEqual(
    computeVisualViewportState({
      innerHeight: 844,
      vvHeight: 800,
      vvOffsetTop: 0,
      vvScale: 1,
      isCoarsePointer: true,
    }),
    { cssHeightPx: 800, keyboardOpen: false, shouldResetScroll: false },
  );
});

test("shouldSubmitOnBeforeInput submits on mobile line breaks unless Shift+Enter is pending", () => {
  assert.equal(
    shouldSubmitOnBeforeInput({ inputType: "insertLineBreak", shiftEnterPending: false }),
    true,
  );
  assert.equal(
    shouldSubmitOnBeforeInput({ inputType: "insertParagraph", shiftEnterPending: false }),
    true,
  );
  assert.equal(
    shouldSubmitOnBeforeInput({ inputType: "insertLineBreak", shiftEnterPending: true }),
    false,
  );
  assert.equal(
    shouldSubmitOnBeforeInput({ inputType: "insertFromPaste", shiftEnterPending: false }),
    false,
  );
  assert.equal(
    shouldSubmitOnBeforeInput({ inputType: "insertText", shiftEnterPending: false }),
    false,
  );
});

function makeKeyCtx(overrides: Partial<ComposerKeyDownContext> = {}): {
  ctx: ComposerKeyDownContext;
  calls: string[];
} {
  const calls: string[] = [];
  const ctx: ComposerKeyDownContext = {
    showSlashDropdown: false,
    slashCount: 0,
    onStepSlash: (d) => calls.push(`slash:${d}`),
    onDismissSlash: () => calls.push("dismissSlash"),
    showMentionDropdown: false,
    mentionCount: 0,
    onStepMention: (d) => calls.push(`mention:${d}`),
    onDismissMention: () => calls.push("dismissMention"),
    editingMessage: false,
    isTextEmpty: false,
    onCancelEdit: () => calls.push("cancelEdit"),
    onRequestEditLastOwn: () => calls.push("editLast"),
    onEnterAction: () => calls.push("enter"),
    ...overrides,
  };
  return { ctx, calls };
}

test("handleComposerTextareaKeyDown submits on Enter and preserves Shift+Enter newlines", () => {
  const { ctx, calls } = makeKeyCtx();
  let prevented = false;
  const handled = handleComposerTextareaKeyDown(
    {
      key: "Enter",
      shiftKey: false,
      preventDefault: () => {
        prevented = true;
      },
      nativeEvent: { isComposing: false },
    },
    ctx,
  );
  assert.equal(handled, true);
  assert.equal(prevented, true);
  assert.deepEqual(calls, ["enter"]);

  let shiftPrevented = false;
  const shiftHandled = handleComposerTextareaKeyDown(
    {
      key: "Enter",
      shiftKey: true,
      preventDefault: () => {
        shiftPrevented = true;
      },
      nativeEvent: { isComposing: false },
    },
    ctx,
  );
  assert.equal(shiftHandled, false);
  assert.equal(shiftPrevented, false);
  assert.deepEqual(calls, ["enter"]);
});

test("handleComposerTextareaKeyDown skips Enter during active IME composition", () => {
  const { ctx, calls } = makeKeyCtx();
  let prevented = false;
  const handled = handleComposerTextareaKeyDown(
    {
      key: "Enter",
      shiftKey: false,
      preventDefault: () => {
        prevented = true;
      },
      nativeEvent: { isComposing: true },
    },
    ctx,
  );
  assert.equal(handled, false);
  assert.equal(prevented, false);
  assert.deepEqual(calls, []);
});

test("handleComposerTextareaKeyDown handles slash dropdown, mention dropdown, Escape, and ArrowUp", () => {
  const slash = makeKeyCtx({ showSlashDropdown: true, slashCount: 3 });
  handleComposerTextareaKeyDown(
    { key: "ArrowDown", shiftKey: false, preventDefault: () => {} },
    slash.ctx,
  );
  handleComposerTextareaKeyDown(
    { key: "Tab", shiftKey: false, preventDefault: () => {} },
    slash.ctx,
  );
  handleComposerTextareaKeyDown(
    { key: "Escape", shiftKey: false, preventDefault: () => {} },
    slash.ctx,
  );
  assert.deepEqual(slash.calls, ["slash:1", "enter", "dismissSlash"]);

  const edit = makeKeyCtx({ editingMessage: true, isTextEmpty: true });
  handleComposerTextareaKeyDown(
    { key: "Escape", shiftKey: false, preventDefault: () => {} },
    edit.ctx,
  );
  assert.deepEqual(edit.calls, ["cancelEdit"]);

  const empty = makeKeyCtx({ editingMessage: false, isTextEmpty: true });
  handleComposerTextareaKeyDown(
    { key: "ArrowUp", shiftKey: false, preventDefault: () => {} },
    empty.ctx,
  );
  assert.deepEqual(empty.calls, ["editLast"]);
});
