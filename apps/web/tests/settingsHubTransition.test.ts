import assert from "node:assert/strict";
import test from "node:test";
import {
  getNextSettingsTabByKey,
  getVisibleSettingsSections,
  resolveActiveSettingsSection,
  resolveSettingsTransitionDirection,
  SETTINGS_SECTION_META,
} from "../src/lib/settingsHubTransition.js";

test("resolveSettingsTransitionDirection: computes forward, backward, and initial-open directions", () => {
  assert.equal(resolveSettingsTransitionDirection(null, "profile"), "none");
  assert.equal(resolveSettingsTransitionDirection(null, "exchange"), "none");
  assert.equal(resolveSettingsTransitionDirection("media", "media"), "none");

  assert.equal(resolveSettingsTransitionDirection("profile", "media"), "forward");
  assert.equal(resolveSettingsTransitionDirection("profile", "notifications"), "forward");
  assert.equal(resolveSettingsTransitionDirection("profile", "exchange"), "forward");
  assert.equal(resolveSettingsTransitionDirection("notifications", "exchange"), "forward");

  assert.equal(resolveSettingsTransitionDirection("exchange", "notifications"), "backward");
  assert.equal(resolveSettingsTransitionDirection("exchange", "profile"), "backward");
  assert.equal(resolveSettingsTransitionDirection("notifications", "media"), "backward");
  assert.equal(resolveSettingsTransitionDirection("media", "profile"), "backward");
});

test("resolveActiveSettingsSection: resolves unified section and guards exchange for external users", () => {
  const closed = {
    profile: false,
    media: false,
    notifications: false,
    exchange: false,
    isExternalUser: false,
  };
  assert.equal(resolveActiveSettingsSection(closed), null);
  assert.equal(resolveActiveSettingsSection({ ...closed, profile: true }), "profile");
  assert.equal(resolveActiveSettingsSection({ ...closed, media: true }), "media");
  assert.equal(resolveActiveSettingsSection({ ...closed, notifications: true }), "notifications");
  assert.equal(resolveActiveSettingsSection({ ...closed, exchange: true }), "exchange");
  assert.equal(
    resolveActiveSettingsSection({ ...closed, exchange: true, isExternalUser: true }),
    null,
  );
});

test("getVisibleSettingsSections and keyboard navigation: wrap-around and Home/End support", () => {
  const full = getVisibleSettingsSections(true);
  assert.deepEqual(full, ["profile", "media", "notifications", "exchange"]);

  const guest = getVisibleSettingsSections(false);
  assert.deepEqual(guest, ["profile", "media", "notifications"]);

  assert.equal(getNextSettingsTabByKey(full, "profile", "ArrowRight"), "media");
  assert.equal(getNextSettingsTabByKey(full, "exchange", "ArrowRight"), "profile");
  assert.equal(getNextSettingsTabByKey(full, "profile", "ArrowLeft"), "exchange");
  assert.equal(getNextSettingsTabByKey(guest, "profile", "ArrowLeft"), "notifications");
  assert.equal(getNextSettingsTabByKey(guest, "notifications", "ArrowRight"), "profile");
  assert.equal(getNextSettingsTabByKey(full, "notifications", "Home"), "profile");
  assert.equal(getNextSettingsTabByKey(full, "profile", "End"), "exchange");
  assert.equal(getNextSettingsTabByKey(guest, "profile", "End"), "notifications");
  assert.equal(getNextSettingsTabByKey(full, "media", "Enter"), null);
  assert.equal(getNextSettingsTabByKey([], "profile", "ArrowRight"), null);
});

test("SETTINGS_SECTION_META: preserves legacy modal testIds for every settings section", () => {
  assert.equal(SETTINGS_SECTION_META.profile.testId, "profile-settings-modal");
  assert.equal(SETTINGS_SECTION_META.media.testId, "audio-video-settings-modal");
  assert.equal(SETTINGS_SECTION_META.notifications.testId, "notification-settings-modal");
  assert.equal(SETTINGS_SECTION_META.exchange.testId, "exchange-settings-modal");
  assert.ok(SETTINGS_SECTION_META.notifications.desktopSubtitle);
});
