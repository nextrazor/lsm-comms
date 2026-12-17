import assert from "node:assert/strict";
import test from "node:test";
import {
  canSubmitInputText,
  computeKeyboardAvoidPadding,
  isKeyboardFrameHidden,
  reconcileKeyboardFrame,
} from "../src/ui/keyboardAvoidMath.ts";

test("computeKeyboardAvoidPadding returns 0 when keyboard is hidden", () => {
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 40,
      containerHeight: 836,
      keyboardScreenY: 900,
      keyboardHeight: 0,
      screenHeight: 900,
      bottomInset: 24,
    }),
    0,
  );
});

test("computeKeyboardAvoidPadding handles Android 15 edge-to-edge full-screen ChatDetailScreen", () => {
  // Screen 900dp, status bar 40dp, nav bar 24dp, IME total 324dp => height=300, screenY=576.
  // SafeAreaView places ChatDetailScreen at y=40..876 (height 836).
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 40,
      containerHeight: 836,
      keyboardScreenY: 576,
      keyboardHeight: 300,
      screenHeight: 900,
      bottomInset: 24,
    }),
    300,
  );
});

test("computeKeyboardAvoidPadding handles nested ChatDetailScreen inside post discussion modal", () => {
  // Header + post card occupy top 244dp; container spans y=244..876 (height 632).
  // Overlap with keyboard at screenY=576 is still exact 300dp.
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 244,
      containerHeight: 632,
      keyboardScreenY: 576,
      keyboardHeight: 300,
      screenHeight: 900,
      bottomInset: 24,
    }),
    300,
  );
});

test("computeKeyboardAvoidPadding avoids double-padding on Android <=14 adjustResize", () => {
  // OS already shrank window so container bottom is already at screenY (40 + 536 = 576).
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 40,
      containerHeight: 536,
      keyboardScreenY: 576,
      keyboardHeight: 300,
      screenHeight: 900,
      bottomInset: 24,
    }),
    0,
  );
});

test("computeKeyboardAvoidPadding falls back cleanly when Android ROM reports stale screenY", () => {
  // Some ROMs leave mVisibleViewArea.bottom == screenHeight (900) while reporting keyboardHeight=300.
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 40,
      containerHeight: 836,
      keyboardScreenY: 900,
      keyboardHeight: 300,
      screenHeight: 900,
      bottomInset: 24,
    }),
    300,
  );
});

test("computeKeyboardAvoidPadding computes exact flush padding on iOS inside SafeAreaView", () => {
  // iPhone 844pt: top inset 47, bottom inset 34, keyboard 336pt (screenY = 508).
  // Container inside SafeAreaView spans y=47..810 (height 763).
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 47,
      containerHeight: 763,
      keyboardScreenY: 508,
      keyboardHeight: 336,
      screenHeight: 844,
      bottomInset: 34,
    }),
    302,
  );
});

test("computeKeyboardAvoidPadding clamps padding so minimum content height remains visible", () => {
  // Very short nested container (height 120, y=750..870) overlapping keyboard at 576.
  // Must preserve at least 80dp visible content => max padding 40.
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 750,
      containerHeight: 120,
      keyboardScreenY: 576,
      keyboardHeight: 300,
      screenHeight: 900,
      bottomInset: 24,
    }),
    40,
  );
});

test("computeKeyboardAvoidPadding handles pre-layout fallback when containerHeight is 0", () => {
  assert.equal(
    computeKeyboardAvoidPadding({
      containerY: 0,
      containerHeight: 0,
      keyboardScreenY: 508,
      keyboardHeight: 336,
      screenHeight: 844,
      bottomInset: 34,
    }),
    302,
  );
});

test("canSubmitInputText rejects empty, whitespace-only, or disabled states", () => {
  assert.equal(canSubmitInputText("Привет"), true);
  assert.equal(canSubmitInputText("  текст  "), true);
  assert.equal(canSubmitInputText(""), false);
  assert.equal(canSubmitInputText("   \n\t  "), false);
  assert.equal(canSubmitInputText("Привет", true), false);
});

test("isKeyboardFrameHidden detects off-screen iOS dismissal and zero-height frames", () => {
  assert.equal(isKeyboardFrameHidden(null, 844, true), true);
  assert.equal(isKeyboardFrameHidden({ height: 0, screenY: 844 }, 844, false), true);
  assert.equal(isKeyboardFrameHidden({ height: 336, screenY: 844 }, 844, true), true);
  assert.equal(isKeyboardFrameHidden({ height: 336, screenY: 836 }, 844, true), true);
  assert.equal(isKeyboardFrameHidden({ height: 336, screenY: 508 }, 844, true), false);
  assert.equal(isKeyboardFrameHidden({ height: 300, screenY: 900 }, 900, false), false);
});

test("reconcileKeyboardFrame clears stale cached keyboard state when hidden or backgrounded", () => {
  assert.equal(reconcileKeyboardFrame(false, { height: 300, screenY: 576 }, 900, false), null);
  assert.equal(reconcileKeyboardFrame(true, undefined, 900, false), null);
  assert.equal(reconcileKeyboardFrame(true, { height: 336, screenY: 844 }, 844, true), null);
  assert.deepEqual(reconcileKeyboardFrame(true, { height: 300, screenY: 576 }, 900, false), {
    height: 300,
    screenY: 576,
  });
});
