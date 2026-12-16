import assert from "node:assert/strict";
import test from "node:test";
import { reduceCallUpdateModalState } from "../src/lib/callUpdateGuard.js";

test("mobile/callUpdateGuard: opens mandatory update modal immediately when idle", () => {
  const next = reduceCallUpdateModalState(
    { modalOpen: false, deferredMandatory: false },
    { type: "mandatory_detected", isCallBusy: false },
  );
  assert.deepEqual(next, { modalOpen: true, deferredMandatory: false });
});

test("mobile/callUpdateGuard: defers mandatory update modal during active call and opens once call ends", () => {
  const duringCall = reduceCallUpdateModalState(
    { modalOpen: false, deferredMandatory: false },
    { type: "mandatory_detected", isCallBusy: true },
  );
  assert.deepEqual(duringCall, { modalOpen: false, deferredMandatory: true });

  // Still in call -> stays deferred
  const stillInCall = reduceCallUpdateModalState(duringCall, {
    type: "call_busy_changed",
    isCallBusy: true,
  });
  assert.deepEqual(stillInCall, { modalOpen: false, deferredMandatory: true });

  // Call finishes -> opens modal automatically and clears deferred flag
  const afterCall = reduceCallUpdateModalState(stillInCall, {
    type: "call_busy_changed",
    isCallBusy: false,
  });
  assert.deepEqual(afterCall, { modalOpen: true, deferredMandatory: false });
});

test("mobile/callUpdateGuard: finishing call without deferred update keeps modal closed", () => {
  const afterCall = reduceCallUpdateModalState(
    { modalOpen: false, deferredMandatory: false },
    { type: "call_busy_changed", isCallBusy: false },
  );
  assert.deepEqual(afterCall, { modalOpen: false, deferredMandatory: false });
});
