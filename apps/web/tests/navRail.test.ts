import assert from "node:assert/strict";
import test from "node:test";
import {
  computeRailScrollIndicators,
  resolveRailAppsButtonPresentation,
  shouldHideDesktopSidebar,
} from "../src/components/app/navRailHelpers.js";

test("computeRailScrollIndicators: returns no fades when content fits within viewport", () => {
  assert.deepEqual(computeRailScrollIndicators(0, 500, 420), {
    canScrollUp: false,
    canScrollDown: false,
  });
  assert.deepEqual(computeRailScrollIndicators(0, 500, 502), {
    canScrollUp: false,
    canScrollDown: false,
  });
});

test("computeRailScrollIndicators: tracks top, middle, and bottom scroll positions", () => {
  assert.deepEqual(computeRailScrollIndicators(0, 300, 520), {
    canScrollUp: false,
    canScrollDown: true,
  });
  assert.deepEqual(computeRailScrollIndicators(90, 300, 520), {
    canScrollUp: true,
    canScrollDown: true,
  });
  assert.deepEqual(computeRailScrollIndicators(220, 300, 520), {
    canScrollUp: true,
    canScrollDown: false,
  });
  assert.deepEqual(computeRailScrollIndicators(219, 300, 520), {
    canScrollUp: true,
    canScrollDown: false,
  });
});

test("resolveRailAppsButtonPresentation: handles web and desktop up-to-date states", () => {
  assert.deepEqual(
    resolveRailAppsButtonPresentation({
      isDesktop: false,
      expanded: false,
      desktopUpdateVersion: "1.2.3",
    }),
    {
      hasUpdate: false,
      label: "Скачать",
      title: "Скачать десктопное и мобильное приложение",
      ariaLabel: "Скачать десктопное и мобильное приложение",
      tone: "default",
    },
  );

  assert.equal(
    resolveRailAppsButtonPresentation({
      isDesktop: false,
      expanded: true,
    }).label,
    "Скачать приложение",
  );

  assert.deepEqual(
    resolveRailAppsButtonPresentation({
      isDesktop: true,
      expanded: false,
      desktopUpdateVersion: null,
    }),
    {
      hasUpdate: false,
      label: "Приложения",
      title: "Приложения и проверка обновлений",
      ariaLabel: "Приложения и проверка обновлений",
      tone: "default",
    },
  );

  assert.equal(
    resolveRailAppsButtonPresentation({
      isDesktop: true,
      expanded: true,
      desktopUpdateVersion: null,
    }).label,
    "Приложения и версия",
  );
});

test("resolveRailAppsButtonPresentation: merges desktop update indicator into single button", () => {
  const collapsedUpdate = resolveRailAppsButtonPresentation({
    isDesktop: true,
    expanded: false,
    desktopUpdateVersion: "0.4.2",
    desktopUpdateMandatory: false,
  });
  assert.equal(collapsedUpdate.hasUpdate, true);
  assert.equal(collapsedUpdate.label, "Обновить");
  assert.equal(collapsedUpdate.tone, "update");

  const expandedMandatory = resolveRailAppsButtonPresentation({
    isDesktop: true,
    expanded: true,
    desktopUpdateVersion: "0.4.2",
    desktopUpdateMandatory: true,
  });
  assert.equal(expandedMandatory.hasUpdate, true);
  assert.equal(expandedMandatory.label, "Обновить v0.4.2");
  assert.equal(expandedMandatory.tone, "mandatory");
  assert.match(expandedMandatory.title, /0\.4\.2/);
});

test("shouldHideDesktopSidebar: hides sidebar for contacts, mail, whiteboards, and admin sections", () => {
  assert.equal(shouldHideDesktopSidebar("admin"), true);
  assert.equal(shouldHideDesktopSidebar("contacts"), true);
  assert.equal(shouldHideDesktopSidebar("mail"), true);
  assert.equal(shouldHideDesktopSidebar("whiteboards"), true);
  assert.equal(shouldHideDesktopSidebar("chats"), false);
  assert.equal(shouldHideDesktopSidebar("meetings"), false);
  assert.equal(shouldHideDesktopSidebar("calendar"), false);
});
