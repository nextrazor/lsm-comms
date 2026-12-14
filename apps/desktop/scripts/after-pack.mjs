import { execFileSync } from "node:child_process";
import path from "node:path";

/**
 * Applies a valid ad-hoc signature (`codesign --sign -`) on unsigned macOS builds
 * (for example Apple Silicon bundles built with `mac.identity: null`), preventing
 * corrupt-signature "app is damaged" rejections after bundle/plist customization.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== "darwin" || process.platform !== "darwin") {
    return;
  }
  if (process.env.CSC_LINK || process.env.CSC_NAME) {
    return;
  }

  const productFilename = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${productFilename}.app`);

  execFileSync("xattr", ["-cr", appPath], { stdio: "inherit" });
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], {
    stdio: "inherit",
  });
}
