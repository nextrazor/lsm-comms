import { sleep, waitFor } from "./e2e.mjs";

export async function attachWebRtcProbes(page, opts = {}) {
  await page.addInitScript((cfg) => {
    window.__lsmPeerConnections = [];
    const NativePC = window.RTCPeerConnection;
    window.RTCPeerConnection = function (...args) {
      const pc = new NativePC(...args);
      window.__lsmPeerConnections.push(pc);
      return pc;
    };
    window.RTCPeerConnection.prototype = NativePC.prototype;
    if (NativePC.generateCertificate)
      window.RTCPeerConnection.generateCertificate = NativePC.generateCertificate;

    if (cfg.trackWs) {
      window.__lsmLiveKitSockets = [];
      const NativeWS = window.WebSocket;
      window.WebSocket = function (url, protocols) {
        const ws = protocols !== undefined ? new NativeWS(url, protocols) : new NativeWS(url);
        if (typeof url === "string" && (url.includes("7880") || url.includes("/rtc"))) {
          window.__lsmLiveKitSockets.push({ url, ws, createdAt: Date.now() });
        }
        return ws;
      };
      window.WebSocket.prototype = NativeWS.prototype;
      Object.defineProperties(window.WebSocket, {
        CONNECTING: { value: NativeWS.CONNECTING },
        OPEN: { value: NativeWS.OPEN },
        CLOSING: { value: NativeWS.CLOSING },
        CLOSED: { value: NativeWS.CLOSED },
      });
    }

    if (cfg.mockPiP) {
      window.__lsmPipCalls = 0;
      const origPip = HTMLVideoElement.prototype.requestPictureInPicture;
      HTMLVideoElement.prototype.requestPictureInPicture = async function (...args) {
        window.__lsmPipCalls += 1;
        return typeof origPip === "function" ? origPip.apply(this, args) : null;
      };
    }

    if (cfg.mockAudioWorklet && typeof window.AudioWorkletNode === "function") {
      window.__lsmWorkletLog = { created: [], configMessages: [] };
      const NativeAWN = window.AudioWorkletNode;
      window.AudioWorkletNode = function (context, name, options) {
        const node = new NativeAWN(context, name, options);
        window.__lsmWorkletLog.created.push({
          name,
          strength: options?.processorOptions?.strength ?? null,
        });
        const origPost = node.port.postMessage.bind(node.port);
        node.port.postMessage = (msg, ...rest) => {
          window.__lsmWorkletLog.configMessages.push(msg);
          return origPost(msg, ...rest);
        };
        return node;
      };
      window.AudioWorkletNode.prototype = NativeAWN.prototype;
    }

    if (cfg.trackAudioTracks || cfg.rejectDeviceId) {
      window.__lsmAudioTracks = [];
      window.__lsmGumCalls = [];
      const origGum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        window.__lsmGumCalls.push({ constraints, at: Date.now() });
        const ac = constraints?.audio;
        const devId =
          typeof ac === "object" && ac
            ? typeof ac.deviceId === "string"
              ? ac.deviceId
              : ac.deviceId?.exact || ac.deviceId?.ideal
            : null;
        if (cfg.rejectDeviceId && devId === cfg.rejectDeviceId) {
          const err = new Error("Requested audio device is disconnected");
          err.name = "OverconstrainedError";
          throw err;
        }
        const stream = await origGum(constraints);
        for (const t of stream.getAudioTracks()) window.__lsmAudioTracks.push(t);
        return stream;
      };
    }

    if (cfg.wakeLock || cfg.failWakeLock) {
      window.__lsmWakeLockLog = {
        requests: 0,
        releases: 0,
        activeSentinels: 0,
        lastSentinel: null,
      };
      Object.defineProperty(navigator, "wakeLock", {
        configurable: true,
        value: {
          request: async () => {
            window.__lsmWakeLockLog.requests += 1;
            if (cfg.failWakeLock) {
              const err = new Error("Wake Lock not allowed");
              err.name = "NotAllowedError";
              throw err;
            }
            window.__lsmWakeLockLog.activeSentinels += 1;
            const target = new EventTarget();
            let released = false;
            const sentinel = {
              type: "screen",
              get released() {
                return released;
              },
              addEventListener: target.addEventListener.bind(target),
              removeEventListener: target.removeEventListener.bind(target),
              dispatchEvent: target.dispatchEvent.bind(target),
              release: async () => {
                if (released) return;
                released = true;
                window.__lsmWakeLockLog.releases += 1;
                window.__lsmWakeLockLog.activeSentinels = Math.max(
                  0,
                  window.__lsmWakeLockLog.activeSentinels - 1,
                );
                target.dispatchEvent(new Event("release"));
              },
            };
            window.__lsmWakeLockLog.lastSentinel = sentinel;
            return sentinel;
          },
        },
      });
      let fakeVis = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => fakeVis,
      });
      Object.defineProperty(document, "hidden", {
        configurable: true,
        get: () => fakeVis !== "visible",
      });
      window.__lsmSetVisibility = async (state) => {
        fakeVis = state;
        if (
          state === "hidden" &&
          window.__lsmWakeLockLog.lastSentinel &&
          !window.__lsmWakeLockLog.lastSentinel.released
        ) {
          await window.__lsmWakeLockLog.lastSentinel.release();
        }
        document.dispatchEvent(new Event("visibilitychange"));
        if (state === "visible") window.dispatchEvent(new Event("pageshow"));
      };
    }

    if (cfg.mockScreen || cfg.mock4kDisplay) {
      window.__getDisplayMediaCalls = 0;
      window.__activeMockScreenTrack = null;
      const pick = (v, fb) =>
        typeof v === "number" && v > 0
          ? v
          : v && typeof v === "object"
            ? (v.exact ?? v.ideal ?? v.max ?? fb)
            : fb;
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getDisplayMedia = async (constraints) => {
          window.__getDisplayMediaCalls += 1;
          const vr = constraints && typeof constraints.video === "object" ? constraints.video : {};
          const canvas = document.createElement("canvas");
          canvas.width = cfg.mock4kDisplay
            ? Math.min(3840, Math.max(640, Math.round(pick(vr.width, 3840))))
            : 1280;
          canvas.height = cfg.mock4kDisplay
            ? Math.min(2160, Math.max(360, Math.round(pick(vr.height, 2160))))
            : 720;
          let fps = cfg.mock4kDisplay
            ? Math.min(60, Math.max(5, Math.round(pick(vr.frameRate, 60))))
            : 15;
          const ctx = canvas.getContext("2d", { alpha: false });
          let tick = 0;
          const draw = () => {
            tick += 1;
            const w = canvas.width;
            const h = canvas.height;
            const s = w / 1280;
            ctx.fillStyle = "#0b1120";
            ctx.fillRect(0, 0, w, h);
            ctx.font = `${Math.max(10, Math.round(14 * s))}px monospace`;
            for (let i = 0; i < (cfg.mock4kDisplay ? 28 : 4); i += 1) {
              ctx.fillStyle = i % 3 === 0 ? "#38bdf8" : i % 3 === 1 ? "#e2e8f0" : "#86efac";
              ctx.fillText(
                `LSM.Comms [${w}x${h}@${fps}] frame=${tick}`,
                Math.round(24 * s),
                Math.round((30 + i * 18) * s),
              );
            }
            ctx.fillStyle = `hsl(${(tick * 7) % 360}, 85%, 55%)`;
            ctx.fillRect(
              (tick * 23) % Math.max(1, w - 160),
              Math.round(h * 0.58),
              Math.round(160 * s),
              Math.round(120 * s),
            );
          };
          draw();
          let timer = setInterval(
            draw,
            cfg.mock4kDisplay ? Math.max(8, Math.floor(1000 / fps)) : 100,
          );
          const stream = canvas.captureStream(cfg.mock4kDisplay ? 60 : 15);
          const track = stream.getVideoTracks()[0];
          window.__activeMockScreenTrack = track;
          if (cfg.mock4kDisplay) {
            const origApply = track.applyConstraints?.bind(track);
            track.applyConstraints = async (next = {}) => {
              const nw = pick(next.width, canvas.width);
              const nh = pick(next.height, canvas.height);
              const nf = pick(next.frameRate, fps);
              if (nw > 0 && nh > 0) {
                canvas.width = Math.min(3840, Math.max(320, Math.round(nw)));
                canvas.height = Math.min(2160, Math.max(180, Math.round(nh)));
              }
              if (nf > 0 && nf !== fps) {
                fps = Math.min(60, Math.max(5, Math.round(nf)));
                clearInterval(timer);
                timer = setInterval(draw, Math.max(8, Math.floor(1000 / fps)));
              }
              draw();
              if (origApply) await origApply(next).catch(() => {});
            };
            const origSet = track.getSettings.bind(track);
            track.getSettings = () => ({
              ...origSet(),
              width: canvas.width,
              height: canvas.height,
              frameRate: fps,
            });
          }
          const origStop = track.stop.bind(track);
          track.stop = () => {
            clearInterval(timer);
            origStop();
          };
          track.addEventListener("ended", () => clearInterval(timer));
          return stream;
        };
      }
    }
  }, opts);
}

export function collectRtpStats(page) {
  return page.evaluate(async () => {
    const allPcs = window.__lsmPeerConnections || [];
    const activePcs = allPcs.filter((pc) => pc.connectionState !== "closed");
    const out = {
      peerConnectionCount: allPcs.length,
      activePeerConnectionCount: activePcs.length,
      openPeerConnections: activePcs.filter((pc) => pc.connectionState === "connected").length,
      hasConnectedPc: activePcs.some((pc) => pc.connectionState === "connected"),
      connectionStates: activePcs.map((pc) => pc.connectionState),
      audioOutboundBytes: 0,
      audioInboundBytes: 0,
      videoOutboundBytes: 0,
      videoInboundBytes: 0,
      bytesSent: 0,
      bytesReceived: 0,
      videoFramesDecoded: 0,
      videoFramesEncoded: 0,
    };
    for (const pc of activePcs) {
      try {
        const stats = await pc.getStats();
        stats.forEach((r) => {
          const isAudio = r.kind === "audio" || r.mediaType === "audio";
          const isVideo = r.kind === "video" || r.mediaType === "video";
          if (r.type === "outbound-rtp") {
            const b = r.bytesSent || 0;
            out.bytesSent += b;
            if (isAudio) out.audioOutboundBytes += b;
            if (isVideo) {
              out.videoOutboundBytes += b;
              out.videoFramesEncoded += r.framesEncoded || 0;
            }
          } else if (r.type === "inbound-rtp") {
            const b = r.bytesReceived || 0;
            out.bytesReceived += b;
            if (isAudio) out.audioInboundBytes += b;
            if (isVideo) {
              out.videoInboundBytes += b;
              out.videoFramesDecoded += r.framesDecoded || 0;
            }
          }
        });
      } catch {}
    }
    out.videos = [...document.querySelectorAll("video")].map((v) => ({
      w: v.videoWidth,
      h: v.videoHeight,
      paused: v.paused,
      readyState: v.readyState,
      inScreenStage: Boolean(v.closest('[data-testid="screen-share-stage"]')),
    }));
    out.audios = [...document.querySelectorAll("audio")].map((a) => ({
      paused: a.paused,
      muted: a.muted,
      readyState: a.readyState,
    }));
    out.rtcStatus =
      document.querySelector('[data-testid="rtc-status"]')?.textContent?.trim() || null;
    out.participantCount =
      document.querySelector('[data-testid="participant-count"]')?.textContent?.trim() || null;
    out.screenStageVisible = Boolean(document.querySelector('[data-testid="screen-share-stage"]'));
    return out;
  });
}

export async function waitForParticipantCount(page, expected, timeoutMs = 20_000) {
  const ok = await waitFor(
    async () => {
      const raw = await page
        .locator('[data-testid="participant-count"]')
        .textContent({ timeout: 500 })
        .catch(() => "");
      const m = raw?.match(/(\d+)/);
      return m && Number(m[1]) === expected;
    },
    timeoutMs,
    250,
  );
  if (!ok) {
    const actual = await page
      .locator('[data-testid="participant-count"]')
      .textContent({ timeout: 500 })
      .catch(() => "<missing>");
    throw new Error(`Expected participant count ${expected}, got "${actual}"`);
  }
}

export async function joinViaPreJoin(
  page,
  { guestName = null, cameraOff = false, waitConnected = true, timeout = 20_000 } = {},
) {
  await page.waitForSelector('[data-testid="prejoin-screen"]', { timeout });
  if (guestName) await page.getByTestId("prejoin-guest-name").fill(guestName);
  if (cameraOff) {
    const camBtn = page.locator('[data-testid="prejoin-toggle-camera"]');
    if (await camBtn.isVisible().catch(() => false)) {
      if ((await camBtn.getAttribute("aria-pressed")) !== "false") await camBtn.click();
    }
  }
  await page.getByTestId("prejoin-join").click();
  if (waitConnected)
    await page.waitForSelector('[data-testid="rtc-status"]:has-text("Подключено")', { timeout });
}

export async function waitForWebRtcMediaFlow(
  page,
  label,
  { requireInbound = true, timeoutMs = 20_000, verifyDelta = false } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let latest = null;
  while (Date.now() < deadline) {
    latest = await collectRtpStats(page);
    if (
      latest.hasConnectedPc &&
      latest.bytesSent > 0 &&
      latest.audioOutboundBytes > 0 &&
      (!requireInbound || (latest.bytesReceived > 0 && latest.audioInboundBytes > 0))
    ) {
      if (!verifyDelta) return latest;
      await sleep(1200);
      const next = await collectRtpStats(page);
      if (
        next.hasConnectedPc &&
        next.bytesSent > latest.bytesSent &&
        (!requireInbound || next.bytesReceived > latest.bytesReceived)
      )
        return next;
      latest = next;
    }
    await sleep(400);
  }
  throw new Error(`WebRTC media flow timed out for ${label}: ${JSON.stringify(latest)}`);
}
