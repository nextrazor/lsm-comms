const fs = require("node:fs");
const path = require("node:path");
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("@expo/config-plugins");
const {
  buildLsmTelecomConnectionServiceKt,
  buildLsmTelecomModuleKt,
  buildLsmTelecomPackageKt,
} = require("./androidTelecomTemplate");

const TELECOM_PROGUARD_MARKER = "# --- LSM.Comms Android Telecom keep rules ---";

function buildTelecomProguardRules(packageName) {
  return [
    TELECOM_PROGUARD_MARKER,
    `-keep class ${packageName}.LsmTelecomConnectionService { *; }`,
    `-keep class ${packageName}.LsmTelecomConnection { *; }`,
    `-keep class ${packageName}.LsmTelecomModule { *; }`,
    `-keep class ${packageName}.LsmTelecomPackage { *; }`,
    "",
  ].join("\n");
}

function withAndroidTelecom(config) {
  const pkgName = config.android?.package || "dev.countryclub.lsmcomms";

  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest["uses-permission"] = manifest["uses-permission"] || [];
    const perm = "android.permission.MANAGE_OWN_CALLS";
    if (!manifest["uses-permission"].some((p) => p?.$?.["android:name"] === perm)) {
      manifest["uses-permission"].push({ $: { "android:name": perm } });
    }

    const appNode = manifest.application?.[0];
    if (appNode) {
      appNode.service = appNode.service || [];
      const serviceName = ".LsmTelecomConnectionService";
      const hasService = appNode.service.some((s) => s?.$?.["android:name"] === serviceName);
      if (!hasService) {
        appNode.service.push({
          $: {
            "android:name": serviceName,
            "android:permission": "android.permission.BIND_TELECOM_CONNECTION_SERVICE",
            "android:exported": "true",
          },
          "intent-filter": [
            {
              action: [{ $: { "android:name": "android.telecom.ConnectionService" } }],
            },
          ],
        });
      }
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const projectRoot = cfg.modRequest.platformProjectRoot;
      const javaDir = path.join(projectRoot, "app/src/main/java", ...pkgName.split("."));
      fs.mkdirSync(javaDir, { recursive: true });
      fs.writeFileSync(
        path.join(javaDir, "LsmTelecomConnectionService.kt"),
        buildLsmTelecomConnectionServiceKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmTelecomModule.kt"),
        buildLsmTelecomModuleKt(pkgName),
        "utf8",
      );
      fs.writeFileSync(
        path.join(javaDir, "LsmTelecomPackage.kt"),
        buildLsmTelecomPackageKt(pkgName),
        "utf8",
      );

      const proguardPath = path.join(projectRoot, "app/proguard-rules.pro");
      const existingProguard = fs.existsSync(proguardPath)
        ? fs.readFileSync(proguardPath, "utf8")
        : "";
      if (!existingProguard.includes(TELECOM_PROGUARD_MARKER)) {
        const separator =
          existingProguard.length === 0 ? "" : existingProguard.endsWith("\n") ? "\n" : "\n\n";
        fs.writeFileSync(
          proguardPath,
          `${existingProguard}${separator}${buildTelecomProguardRules(pkgName)}`,
          "utf8",
        );
      }
      return cfg;
    },
  ]);

  config = withMainApplication(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes("add(LsmTelecomPackage())")) {
      src = src.replace(
        /(PackageList\(this\)\.packages\.apply\s*\{)/,
        "$1\n              add(LsmTelecomPackage())",
      );
      cfg.modResults.contents = src;
    }
    return cfg;
  });

  return config;
}

module.exports = withAndroidTelecom;
