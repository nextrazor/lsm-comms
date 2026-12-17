import assert from "node:assert/strict";
import test from "node:test";
import {
  closeCallSlot,
  describeExternalCallHoldReason,
  getCanonicalCallId,
  hasDualCalls,
  isSameCallSlot,
  mergeCallsSchema,
  openSecondCallSlot,
  resolveMergeCallsOrder,
  shouldInterceptQuickAcceptWhileBusy,
  swapDualCallSlots,
} from "../src/index.js";

const callA = { meetingId: "11111111-1111-4111-8111-111111111111", title: "Планёрка" };
const callB = {
  meetingId: "22222222-2222-4222-8222-222222222222",
  directCallId: "33333333-3333-4333-8333-333333333333",
  title: "Звонок от Алексея",
};

test("shared/multi-call: opening second call holds first and keeps merge anchored to first call", () => {
  const initial = { primaryCallId: getCanonicalCallId(callA), activeCall: callA, heldCall: null };
  assert.equal(hasDualCalls(initial), false);

  const dual = openSecondCallSlot(initial, callB);
  assert.equal(hasDualCalls(dual), true);
  assert.equal(dual.activeCall, callB);
  assert.equal(dual.heldCall, callA);
  assert.equal(dual.primaryCallId, callA.meetingId);

  // Merge always moves participants of the second call (callB) into the first call (callA),
  // regardless of which line is currently active on screen.
  const orderWhileSecondActive = resolveMergeCallsOrder(dual);
  assert.deepEqual(orderWhileSecondActive, { target: callA, source: callB });

  const swapped = swapDualCallSlots(dual);
  assert.equal(swapped.activeCall, callA);
  assert.equal(swapped.heldCall, callB);
  assert.deepEqual(resolveMergeCallsOrder(swapped), { target: callA, source: callB });
});

test("shared/multi-call: closing active or held line promotes remaining call cleanly", () => {
  const dual = openSecondCallSlot(
    { primaryCallId: getCanonicalCallId(callA), activeCall: callA, heldCall: null },
    callB,
  );

  const afterCloseActive = closeCallSlot(dual, "active");
  assert.equal(afterCloseActive.activeCall, callA);
  assert.equal(afterCloseActive.heldCall, null);
  assert.equal(afterCloseActive.primaryCallId, callA.meetingId);

  const afterCloseHeld = closeCallSlot(dual, "held");
  assert.equal(afterCloseHeld.activeCall, callB);
  assert.equal(afterCloseHeld.heldCall, null);
  assert.equal(afterCloseHeld.primaryCallId, callB.directCallId);

  const empty = closeCallSlot(afterCloseHeld, "active");
  assert.deepEqual(empty, { primaryCallId: null, activeCall: null, heldCall: null });
});

test("shared/multi-call: quick-accept interception protects active conference from silent switch", () => {
  assert.equal(
    shouldInterceptQuickAcceptWhileBusy({
      hasActiveCall: false,
      incomingCallId: callB.directCallId,
    }),
    false,
  );
  assert.equal(
    shouldInterceptQuickAcceptWhileBusy({
      hasActiveCall: true,
      activeCallId: callA.meetingId,
      incomingCallId: callB.directCallId,
    }),
    true,
  );
  // Same call id should not be intercepted
  assert.equal(
    shouldInterceptQuickAcceptWhileBusy({
      hasActiveCall: true,
      activeCallId: callA.meetingId,
      incomingCallId: callA.meetingId,
    }),
    false,
  );
  assert.equal(isSameCallSlot(callB, callB.directCallId), true);
  assert.equal(isSameCallSlot(callB, callB.meetingId), true);
  assert.equal(isSameCallSlot(callB, callA.meetingId), false);
});

test("shared/multi-call: mergeCallsSchema validates UUIDs and hold reason labels are non-empty", () => {
  const valid = mergeCallsSchema.safeParse({ targetCallId: callA.meetingId });
  assert.equal(valid.success, true);
  assert.equal(mergeCallsSchema.safeParse({ targetCallId: "not-a-uuid" }).success, false);

  assert.match(describeExternalCallHoldReason("telecom_hold"), /звонок/i);
  assert.match(describeExternalCallHoldReason("audio_playback_blocked"), /браузер/i);
  assert.match(describeExternalCallHoldReason(null), /удержан/i);
});
