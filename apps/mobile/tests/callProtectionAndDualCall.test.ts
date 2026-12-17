import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { resolvePendingCallNotificationAction } from "../src/lib/callUpdateGuard.js";

const require = createRequire(import.meta.url);
const telecomTemplates = require("../plugins/androidTelecomTemplate.js") as {
  buildLsmTelecomConnectionServiceKt: (pkg: string) => string;
  buildLsmTelecomModuleKt: (pkg: string) => string;
};
const audioTemplates = require("../plugins/androidAudioRoutingTemplate.js") as {
  buildLsmAudioRouteModuleKt: (pkg: string) => string;
};

test("mobile/callProtection: notification quick-accept prompts call-waiting instead of killing active conference", () => {
  assert.equal(
    resolvePendingCallNotificationAction({
      action: "accept",
      callId: "call-2",
      activeCallId: "call-1",
    }),
    "prompt_waiting",
  );
  assert.equal(
    resolvePendingCallNotificationAction({
      action: "accept",
      callId: "call-2",
      activeCallId: null,
    }),
    "accept_now",
  );
  assert.equal(
    resolvePendingCallNotificationAction({
      action: "decline",
      callId: "call-2",
      activeCallId: "call-1",
    }),
    "decline",
  );
  assert.equal(
    resolvePendingCallNotificationAction({
      action: null,
      callId: "call-2",
      activeCallId: "call-1",
    }),
    "open",
  );
});

test("mobile/androidPlugins: Telecom ConnectionService and AudioRoute interruption templates include hold/resume hooks", () => {
  const serviceKt = telecomTemplates.buildLsmTelecomConnectionServiceKt("dev.countryclub.lsmcomms");
  const moduleKt = telecomTemplates.buildLsmTelecomModuleKt("dev.countryclub.lsmcomms");
  const audioKt = audioTemplates.buildLsmAudioRouteModuleKt("dev.countryclub.lsmcomms");

  assert.match(serviceKt, /CAPABILITY_SELF_MANAGED/);
  assert.match(serviceKt, /CAPABILITY_HOLD/);
  assert.match(serviceKt, /override fun onHold\(\)/);
  assert.match(serviceKt, /override fun onUnhold\(\)/);
  assert.match(moduleKt, /Manifest\.permission\.MANAGE_OWN_CALLS/);
  assert.match(moduleKt, /lsmTelecomEvent/);

  assert.match(audioKt, /lsmAudioInterruption/);
  assert.match(audioKt, /AUDIOFOCUS_LOSS_TRANSIENT/);
  assert.match(audioKt, /OnModeChangedListener/);
  assert.match(audioKt, /MODE_IN_CALL/);
});
