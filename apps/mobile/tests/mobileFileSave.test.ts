import assert from "node:assert/strict";
import test from "node:test";
import {
  computeDownloadPercent,
  getFileExtension,
  isPickerCancelledError,
  resolveSaveMimeType,
  sanitizeCacheFileName,
  sanitizeDownloadError,
  sanitizeSaveFileName,
} from "../src/lib/mobileFileSaveHelpers.js";

test("resolveSaveMimeType forces Android package MIME for .apk regardless of server header", () => {
  assert.equal(
    resolveSaveMimeType("LSM.Comms-0.2.12-android-arm64.apk", "application/octet-stream"),
    "application/vnd.android.package-archive",
  );
  assert.equal(
    resolveSaveMimeType("app-release.APK", "application/zip"),
    "application/vnd.android.package-archive",
  );
  assert.equal(resolveSaveMimeType("build.apk", null), "application/vnd.android.package-archive");
});

test("resolveSaveMimeType preserves specific MIME types and falls back by extension", () => {
  assert.equal(resolveSaveMimeType("report.pdf", "application/octet-stream"), "application/pdf");
  assert.equal(resolveSaveMimeType("archive.zip", ""), "application/zip");
  assert.equal(resolveSaveMimeType("table.csv", "text/csv; charset=utf-8"), "text/csv");
  assert.equal(resolveSaveMimeType("recording.mp4", undefined), "video/mp4");
  assert.equal(resolveSaveMimeType("unknown.customext", null), "application/octet-stream");
});

test("getFileExtension handles edge cases cleanly", () => {
  assert.equal(getFileExtension("app.apk"), "apk");
  assert.equal(getFileExtension("archive.tar.gz"), "gz");
  assert.equal(getFileExtension(".hidden"), "");
  assert.equal(getFileExtension("README"), "");
  assert.equal(getFileExtension("trailing."), "");
});

test("sanitizeSaveFileName preserves readable Unicode names while stripping path separators", () => {
  assert.equal(sanitizeSaveFileName("Сборка релиза 0.2.12.apk"), "Сборка релиза 0.2.12.apk");
  assert.equal(sanitizeSaveFileName("../dir/app:v1?.apk"), ".._dir_app_v1_.apk");
  assert.equal(sanitizeSaveFileName("   ", "download.bin"), "download.bin");
});

test("sanitizeCacheFileName strips non-ASCII characters safely", () => {
  assert.equal(sanitizeCacheFileName("LSM.Comms-0.2.12.apk"), "LSM.Comms-0.2.12.apk");
  assert.equal(sanitizeCacheFileName("Сборка.apk"), ".apk");
  assert.equal(sanitizeCacheFileName("", "fallback"), "fallback");
});

test("computeDownloadPercent clamps valid ratios and returns null for unknown length", () => {
  assert.equal(computeDownloadPercent(0, 100), 0);
  assert.equal(computeDownloadPercent(50, 100), 50);
  assert.equal(computeDownloadPercent(150, 100), 100);
  assert.equal(computeDownloadPercent(10, 0), null);
  assert.equal(computeDownloadPercent(10, -1), null);
});

test("isPickerCancelledError detects SAF cancellation errors", () => {
  assert.equal(isPickerCancelledError(new Error("PickerCancelledException: User cancelled")), true);
  assert.equal(isPickerCancelledError(new Error("Operation canceled")), true);
  assert.equal(isPickerCancelledError(new Error("Permission denied")), false);
});

test("sanitizeDownloadError strips auth tokens from URLs in error messages", () => {
  const err = sanitizeDownloadError(
    new Error(
      "Download failed for https://comms.example.test/api/v1/files/1?token=secret123&download=1",
    ),
  );
  assert.equal(err.message.includes("secret123"), false);
  assert.equal(err.message.includes("https://comms.example.test/api/v1/files/1"), true);
});
