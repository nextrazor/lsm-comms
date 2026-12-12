import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const apiTarget = `http://localhost:${process.env.PORT || "4000"}`;

function readAppVersion(): string {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"),
    ) as { version?: string };
    return typeof parsed.version === "string" && parsed.version.trim()
      ? parsed.version.trim()
      : "0.1.0";
  } catch {
    return "0.1.0";
  }
}

function readGitShortSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "local";
  }
}

interface WebBuildManifest {
  buildId: string;
  version: string;
  builtAt: string;
}

function createBuildManifest(): WebBuildManifest {
  const version = readAppVersion();
  const builtAt = new Date().toISOString();
  const explicitId = process.env.LSM_WEB_BUILD_ID?.trim();
  return {
    buildId: explicitId || `${version}-${readGitShortSha()}-${Date.now().toString(36)}`,
    version,
    builtAt,
  };
}

function lsmWebBuildManifestPlugin(manifest: WebBuildManifest): Plugin {
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  return {
    name: "lsm-web-build-manifest",
    transformIndexHtml: (html) =>
      html.replace(
        "</head>",
        `    <meta name="lsm-web-build-id" content="${manifest.buildId}" />\n  </head>`,
      ),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== "/version.json") return next();
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
        res.end(serialized);
      });
    },
    writeBundle(outputOptions) {
      const outDir = outputOptions.dir
        ? path.resolve(outputOptions.dir)
        : path.resolve(process.cwd(), "dist");
      fs.writeFileSync(path.join(outDir, "version.json"), serialized, "utf8");
      const swPath = path.join(outDir, "sw.js");
      if (fs.existsSync(swPath))
        fs.writeFileSync(
          swPath,
          fs.readFileSync(swPath, "utf8").replaceAll("__LSM_SW_BUILD_ID__", manifest.buildId),
          "utf8",
        );
    },
  };
}

const buildManifest = createBuildManifest();

export default defineConfig({
  plugins: [react(), tailwindcss(), lsmWebBuildManifestPlugin(buildManifest)],
  define: {
    __LSM_WEB_BUILD_ID__: JSON.stringify(buildManifest.buildId),
    __LSM_WEB_BUILT_AT__: JSON.stringify(buildManifest.builtAt),
    __LSM_WEB_VERSION__: JSON.stringify(buildManifest.version),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("/node_modules/react/") ||
            id.includes("/node_modules/react-dom/") ||
            id.includes("/node_modules/scheduler/")
          )
            return "vendor-react";
          if (
            id.includes("/node_modules/livekit-client/") ||
            id.includes("/node_modules/@livekit/components-react/")
          )
            return "vendor-livekit";
          if (id.includes("/node_modules/@livekit/track-processors/"))
            return "vendor-track-processors";
          if (id.includes("/node_modules/@mediapipe/tasks-vision/")) return "vendor-mediapipe";
          if (id.includes("/node_modules/lucide-react/")) return "vendor-lucide";
          if (
            id.includes("/node_modules/socket.io-client/") ||
            id.includes("/node_modules/engine.io-client/")
          )
            return "vendor-socket";
          if (id.includes("/packages/shared/") && id.includes("emoji-catalog"))
            return "vendor-emoji-catalog";
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: {
      "/api": { target: apiTarget, changeOrigin: true },
      "/socket.io": { target: apiTarget, changeOrigin: true, ws: true },
    },
  },
});
