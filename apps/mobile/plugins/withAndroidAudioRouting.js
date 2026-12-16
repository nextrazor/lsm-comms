const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withMainApplication } = require("@expo/config-plugins");
const {
  buildLsmAudioRouteModuleKt,
  buildLsmAudioRoutePackageKt,
} = require("./androidAudioRoutingTemplate");

const AUDIO_ROUTE_PROGUARD_MARKER = "# --- LSM.Comms Audio Route keep rules ---";

function buildAudioRouteProguardRules(packageName) {
  return [
    AUDIO_ROUTE_PROGUARD_MARKER,
    `-keep class ${packageName}.LsmAudioRouteModule { *; }`,
    `-keep class ${packageName}.LsmAudioRoutePackage { *; }`,
    "-keep class io.livekit.** { *; }",
    "-keep class com.twilio.audioswitch.** { *; }",
    "-dontwarn com.twilio.audioswitch.**",
    "",
  ].join("\n");
}

function withAndroidAudioRouting(config) {
  const pkgName = config.android?.package || "dev.countryclub.lsmcomms";

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const projectRoot = cfg.modRequest.platformProjectRoot;
      const javaDir = path.join(projectRoot, "app/src/main/java", ...pkgName.split("."));
      fs.mkdirSync(javaDir, { recursive: true });
      fs.writeFileSync(
        path.join(javaDir, "LsmAudioRouteModule.kt"),
        buildLsmAudioRouteModuleKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmAudioRoutePackage.kt"),
        buildLsmAudioRoutePackageKt(pkgName),
        "utf8",
      );

      const proguardPath = path.join(projectRoot, "app/proguard-rules.pro");
      const existingProguard = fs.existsSync(proguardPath)
        ? fs.readFileSync(proguardPath, "utf8")
        : "";
      if (!existingProguard.includes(AUDIO_ROUTE_PROGUARD_MARKER)) {
        const separator =
          existingProguard.length === 0 ? "" : existingProguard.endsWith("\n") ? "\n" : "\n\n";
        fs.writeFileSync(
          proguardPath,
          `${existingProguard}${separator}${buildAudioRouteProguardRules(pkgName)}`,
          "utf8",
        );
      }
      return cfg;
    },
  ]);

  config = withMainApplication(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes("add(LsmAudioRoutePackage())")) {
      src = src.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        "$1\n              add(LsmAudioRoutePackage())",
      );
      cfg.modResults.contents = src;
    }
    return cfg;
  });

  return config;
}

module.exports = withAndroidAudioRouting;
