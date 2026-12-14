import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compositeOver,
  contrastRatio,
  DARK_CANVAS_RGB,
  DARK_CARD_ALT_RGB,
  DARK_CARD_RGB,
  ensureReadableTextColor,
  formatCssColor,
  hslToRgb,
  mapBackgroundForDarkMode,
  parseCssColor,
  relativeLuminance,
  rgbToHsl,
} from "../src/components/mail/emailDarkMode";
import { buildIframeSrcDoc, splitPlainTextQuote } from "../src/components/mail/emailSanitizer";

describe("emailDarkMode color math", () => {
  it("parses hex, rgb, rgba, CSS Color 4, and transparent strings", () => {
    assert.deepEqual(parseCssColor("#fff"), { r: 255, g: 255, b: 255, a: 1 });
    assert.deepEqual(parseCssColor("#f4f4f1"), { r: 244, g: 244, b: 241, a: 1 });
    assert.deepEqual(parseCssColor("rgb(19, 23, 32)"), { r: 19, g: 23, b: 32, a: 1 });
    assert.deepEqual(parseCssColor("rgba(255, 255, 255, 0.5)"), { r: 255, g: 255, b: 255, a: 0.5 });
    assert.deepEqual(parseCssColor("rgb(190 214 0 / 50%)"), { r: 190, g: 214, b: 0, a: 0.5 });
    assert.deepEqual(parseCssColor("transparent"), { r: 0, g: 0, b: 0, a: 0 });
    assert.equal(parseCssColor("inherit"), null);
    assert.equal(parseCssColor("not-a-color"), null);
  });

  it("computes WCAG contrast ratios and alpha compositing accurately", () => {
    const black = { r: 0, g: 0, b: 0, a: 1 };
    const white = { r: 255, g: 255, b: 255, a: 1 };
    assert.ok(Math.abs(contrastRatio(black, white) - 21) < 0.05);
    assert.equal(relativeLuminance(black), 0);
    assert.ok(Math.abs(relativeLuminance(white) - 1) < 0.001);

    const halfWhiteOverBlack = compositeOver({ r: 255, g: 255, b: 255, a: 0.5 }, black);
    assert.deepEqual(halfWhiteOverBlack, { r: 128, g: 128, b: 128, a: 1 });

    const blue = { r: 37, g: 99, b: 235, a: 1 };
    const hsl = rgbToHsl(blue);
    const roundTrip = hslToRgb(hsl.h, hsl.s, hsl.l);
    assert.ok(Math.abs(roundTrip.r - blue.r) <= 1);
    assert.ok(Math.abs(roundTrip.g - blue.g) <= 1);
    assert.ok(Math.abs(roundTrip.b - blue.b) <= 1);
    assert.equal(formatCssColor(DARK_CANVAS_RGB), "rgb(19, 23, 32)");
  });
});

describe("mapBackgroundForDarkMode", () => {
  it("maps S7-style off-white card and white wrappers to dark surfaces", () => {
    const s7OffWhite = parseCssColor("#f4f4f1")!;
    assert.deepEqual(mapBackgroundForDarkMode(s7OffWhite, true), DARK_CARD_RGB);
    assert.deepEqual(mapBackgroundForDarkMode(s7OffWhite, false), DARK_CARD_RGB);

    const pureWhite = parseCssColor("#ffffff")!;
    assert.deepEqual(mapBackgroundForDarkMode(pureWhite, false), DARK_CANVAS_RGB);
    assert.deepEqual(mapBackgroundForDarkMode(pureWhite, true), DARK_CARD_RGB);

    const lightGray = parseCssColor("#e5e7eb")!;
    assert.deepEqual(mapBackgroundForDarkMode(lightGray, true), DARK_CARD_ALT_RGB);
  });

  it("preserves brand CTA buttons, saturated alerts, and already-dark surfaces", () => {
    assert.equal(mapBackgroundForDarkMode(parseCssColor("#bed600")!, true), null);
    assert.equal(mapBackgroundForDarkMode(parseCssColor("#fef3c7")!, true), null);
    assert.equal(mapBackgroundForDarkMode(parseCssColor("#2563eb")!, true), null);
    assert.equal(mapBackgroundForDarkMode(parseCssColor("#0f172a")!, false), null);
  });
});

describe("ensureReadableTextColor", () => {
  it("fixes light-on-light invisible text and white text on lime CTA buttons", () => {
    const s7OffWhite = parseCssColor("#f4f4f1")!;
    const faintGray = parseCssColor("#e5e9f0")!;
    const fixedOnCard = ensureReadableTextColor(faintGray, s7OffWhite, 4.5);
    assert.ok(fixedOnCard !== null);
    assert.ok(contrastRatio(fixedOnCard, s7OffWhite) >= 4.5);

    const s7Lime = parseCssColor("#bed600")!;
    const white = parseCssColor("#ffffff")!;
    const fixedOnLime = ensureReadableTextColor(white, s7Lime, 4.5);
    assert.ok(fixedOnLime !== null);
    assert.ok(contrastRatio(fixedOnLime, s7Lime) >= 4.5);
  });

  it("fixes dark text on dark surfaces and lightens dark brand links while keeping hue", () => {
    const darkText = parseCssColor("#333333")!;
    const fixedBody = ensureReadableTextColor(darkText, DARK_CARD_RGB, 4.5);
    assert.ok(fixedBody !== null);
    assert.ok(contrastRatio(fixedBody, DARK_CARD_RGB) >= 4.5);

    const darkBlueLink = parseCssColor("#1d4ed8")!;
    const fixedLink = ensureReadableTextColor(darkBlueLink, DARK_CANVAS_RGB, 4.5);
    assert.ok(fixedLink !== null);
    assert.ok(contrastRatio(fixedLink, DARK_CANVAS_RGB) >= 4.5);
    const origHue = rgbToHsl(darkBlueLink).h;
    const nextHue = rgbToHsl(fixedLink).h;
    assert.ok(Math.abs(origHue - nextHue) < 15);
  });

  it("preserves colors that already meet WCAG AA contrast", () => {
    assert.equal(
      ensureReadableTextColor(parseCssColor("#ffffff")!, parseCssColor("#2563eb")!, 4.5),
      null,
    );
    assert.equal(ensureReadableTextColor(parseCssColor("#60a5fa")!, DARK_CARD_RGB, 4.5), null);
  });
});

describe("buildIframeSrcDoc and splitPlainTextQuote", () => {
  it("avoids destructive !important overrides and layout-breaking table/img defaults", () => {
    const darkDoc = buildIframeSrcDoc("<p>Hello</p>", "dark", false);
    assert.ok(darkDoc.includes("color-scheme:dark"));
    assert.ok(darkDoc.includes(":where(a){color:#60a5fa}"));
    assert.ok(!darkDoc.includes("a{color:#60a5fa!important}"));
    assert.ok(!darkDoc.includes("h1,h2,h3,h4,h5,h6{color:#f8fafc!important}"));
    assert.ok(!darkDoc.includes("td,th{padding:6px 10px}"));
    assert.ok(!darkDoc.includes("img{max-width:100%;height:auto;border-radius:6px}"));
    assert.ok(darkDoc.includes("img-src data: cid: blob:;"));

    const lightDoc = buildIframeSrcDoc("<p>Hello</p>", "light", true);
    assert.ok(lightDoc.includes("color-scheme:light"));
    assert.ok(lightDoc.includes("img-src data: cid: blob: https: http:;"));
  });

  it("splits Russian and English quoted reply blocks", () => {
    const res = splitPlainTextQuote("Привет!\n\nOn Mon, Dec 14, 2026 Alice wrote:\n> Old text");
    assert.equal(res.main, "Привет!");
    assert.ok(res.quoted?.includes("Old text"));
  });
});
