import { type Detection, FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import { type RefObject, useEffect, useRef } from "react";

export interface ClownMaskOverlayProps {
  active: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  targetIdentity: string;
  targetName: string;
}

interface Pt {
  x: number;
  y: number;
}
interface FacePose {
  centerX: number;
  centerY: number;
  headRadius: number;
  roll: number;
  rightEye: Pt;
  leftEye: Pt;
  nose: Pt;
  mouth: Pt;
  tracked: boolean;
}
interface LayoutCache {
  containerW: number;
  containerH: number;
  videoEl: HTMLVideoElement | null;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  objectFit: string;
  mirrored: boolean;
}

const FRAME_MS = 1000 / 24;
const SMOOTHING = 0.38;
const LOST_GRACE_MS = 450;
const WIG_PALETTE = [
  "#ef4444",
  "#f97316",
  "#facc15",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
] as const;

let detectorPromise: Promise<FaceDetector | null> | null = null;
let resolvedDetector: FaceDetector | null = null;
let overlayCount = 0;
let closeTimer: number | null = null;
let lastVideoTs = 0;

function isSoftwareWebGL(): boolean {
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    const c = document.createElement("canvas");
    gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return ext
      ? /swiftshader|llvmpipe|softpipe|mesa offscreen/i.test(
          String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ""),
        )
      : false;
  } catch {
    return false;
  } finally {
    try {
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      /* ignore */
    }
  }
}

function acquireFaceDetector(): Promise<FaceDetector | null> {
  if (closeTimer !== null) {
    window.clearTimeout(closeTimer);
    closeTimer = null;
  }
  overlayCount += 1;
  if (detectorPromise !== null) return detectorPromise;
  detectorPromise = (async () => {
    if (isSoftwareWebGL()) return null;
    try {
      await new Promise<void>((r) => window.setTimeout(r, 60));
      if (overlayCount === 0) {
        detectorPromise = null;
        return null;
      }
      const fileset = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
      const opts = (delegate: "GPU" | "CPU") => ({
        baseOptions: { modelAssetPath: "/mediapipe/blaze_face_short_range.tflite", delegate },
        runningMode: "VIDEO" as const,
        minDetectionConfidence: 0.4,
      });
      let det: FaceDetector | null = null;
      try {
        det = await FaceDetector.createFromOptions(fileset, opts("GPU"));
      } catch {
        const origErr = console.error;
        console.error = (...a: unknown[]) =>
          typeof a[0] === "string" &&
          a[0].startsWith("INFO: Created TensorFlow Lite XNNPACK delegate")
            ? console.info(...a)
            : origErr.apply(console, a);
        try {
          det = await FaceDetector.createFromOptions(fileset, opts("CPU"));
        } finally {
          console.error = origErr;
        }
      }
      if (overlayCount === 0) {
        try {
          det?.close();
        } catch {
          /* ignore */
        }
        resolvedDetector = null;
        detectorPromise = null;
        return null;
      }
      resolvedDetector = det;
      return det;
    } catch {
      resolvedDetector = null;
      detectorPromise = null;
      return null;
    }
  })();
  return detectorPromise;
}

function releaseFaceDetector(): void {
  overlayCount = Math.max(0, overlayCount - 1);
  if (overlayCount > 0) return;
  if (closeTimer !== null) window.clearTimeout(closeTimer);
  closeTimer = window.setTimeout(() => {
    closeTimer = null;
    if (overlayCount > 0) return;
    const d = resolvedDetector;
    resolvedDetector = null;
    detectorPromise = null;
    try {
      d?.close();
    } catch {
      /* ignore */
    }
  }, 200);
}

function isMirrored(el: HTMLElement): boolean {
  try {
    const t = window.getComputedStyle(el).transform;
    const prefix = t?.startsWith("matrix3d(")
      ? "matrix3d("
      : t?.startsWith("matrix(")
        ? "matrix("
        : null;
    if (!prefix) return false;
    const first = Number.parseFloat(t.slice(prefix.length));
    return Number.isFinite(first) && first < 0;
  } catch {
    return false;
  }
}

function createVideoMapper(vw: number, vh: number, l: LayoutCache) {
  const bx = l.boxW > 0 ? l.boxX : 0;
  const by = l.boxH > 0 ? l.boxY : 0;
  const bw = l.boxW > 0 ? l.boxW : l.containerW;
  const bh = l.boxH > 0 ? l.boxH : l.containerH;
  const vr = vw / vh;
  const br = bw / Math.max(bh, 1);
  const fit = l.objectFit;
  let rw = bw;
  let rh = bh;
  let ox = bx;
  let oy = by;
  if (fit === "cover" || fit === "contain" || fit === "scale-down") {
    const byW = fit === "cover" ? vr <= br : vr > br;
    if (byW) {
      rh = bw / vr;
      oy = by + (bh - rh) / 2;
    } else {
      rw = bh * vr;
      ox = bx + (bw - rw) / 2;
    }
  }
  return {
    scaleX: rw / vw,
    scaleY: rh / vh,
    mapPoint: (nx: number, ny: number): Pt => ({
      x: ox + (l.mirrored ? 1 - nx : nx) * rw,
      y: oy + ny * rh,
    }),
  };
}

function detectionToPose(
  d: Detection,
  video: HTMLVideoElement,
  mapper: ReturnType<typeof createVideoMapper>,
): FacePose | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return null;
  const bbox = d.boundingBox;
  const kps = d.keypoints;
  let cx: number;
  let cy: number;
  let r: number;
  if (bbox && bbox.width > 0 && bbox.height > 0) {
    const c = mapper.mapPoint(
      (bbox.originX + bbox.width * 0.5) / vw,
      (bbox.originY + bbox.height * 0.5) / vh,
    );
    cx = c.x;
    cy = c.y;
    r = Math.max(24, (bbox.width * mapper.scaleX + bbox.height * mapper.scaleY) * 0.27);
  } else if (kps.length >= 4) {
    const p0 = mapper.mapPoint(kps[0]!.x, kps[0]!.y);
    const p1 = mapper.mapPoint(kps[1]!.x, kps[1]!.y);
    const p2 = mapper.mapPoint(kps[2]!.x, kps[2]!.y);
    cx = p2.x;
    cy = p2.y;
    r = Math.max(24, Math.hypot(p1.x - p0.x, p1.y - p0.y) * 1.35);
  } else return null;
  const rawR = kps[0]
    ? mapper.mapPoint(kps[0].x, kps[0].y)
    : { x: cx - r * 0.34, y: cy - r * 0.14 };
  const rawL = kps[1]
    ? mapper.mapPoint(kps[1].x, kps[1].y)
    : { x: cx + r * 0.34, y: cy - r * 0.14 };
  const [rightEye, leftEye] = rawR.x <= rawL.x ? [rawR, rawL] : [rawL, rawR];
  return {
    centerX: cx,
    centerY: cy,
    headRadius: r,
    roll: Math.atan2(leftEye.y - rightEye.y, Math.max(1, leftEye.x - rightEye.x)),
    rightEye,
    leftEye,
    nose: kps[2] ? mapper.mapPoint(kps[2].x, kps[2].y) : { x: cx, y: cy + r * 0.08 },
    mouth: kps[3] ? mapper.mapPoint(kps[3].x, kps[3].y) : { x: cx, y: cy + r * 0.44 },
    tracked: true,
  };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
const smoothPose = (p: FacePose, n: FacePose, a: number): FacePose => ({
  centerX: lerp(p.centerX, n.centerX, a),
  centerY: lerp(p.centerY, n.centerY, a),
  headRadius: lerp(p.headRadius, n.headRadius, a),
  roll: lerp(p.roll, n.roll, a),
  rightEye: lerpPt(p.rightEye, n.rightEye, a),
  leftEye: lerpPt(p.leftEye, n.leftEye, a),
  nose: lerpPt(p.nose, n.nose, a),
  mouth: lerpPt(p.mouth, n.mouth, a),
  tracked: n.tracked,
});

function createFallbackPose(w: number, h: number, t: number): FacePose {
  const r = Math.max(28, Math.min(w, h) * 0.23);
  const cx = w * 0.5;
  const cy = h * 0.46 + Math.sin(t * 2.6) * r * 0.06;
  const roll = Math.sin(t * 1.9) * 0.055;
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const pt = (lx: number, ly: number): Pt => ({
    x: cx + lx * cos - ly * sin,
    y: cy + lx * sin + ly * cos,
  });
  return {
    centerX: cx,
    centerY: cy,
    headRadius: r,
    roll,
    rightEye: pt(-r * 0.34, -r * 0.14),
    leftEye: pt(r * 0.34, -r * 0.14),
    nose: pt(0, r * 0.08),
    mouth: pt(0, r * 0.46),
    tracked: false,
  };
}

const dot = (ctx: CanvasRenderingContext2D, x: number, y: number, rad: number) => {
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fill();
};

function drawClownMask(ctx: CanvasRenderingContext2D, pose: FacePose, timeSec: number) {
  const { centerX, centerY, headRadius: r, roll, tracked } = pose;
  const cos = Math.cos(-roll);
  const sin = Math.sin(-roll);
  const toLocal = (p: Pt): Pt => {
    const dx = p.x - centerX;
    const dy = p.y - centerY;
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  };
  const [rightEye, leftEye, nose, mouth] = [
    toLocal(pose.rightEye),
    toLocal(pose.leftEye),
    toLocal(pose.nose),
    toLocal(pose.mouth),
  ];
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(roll);

  // Theatrical face base & cheeks
  const alpha = tracked ? 0.34 : 0.78;
  const fg = ctx.createRadialGradient(0, -r * 0.08, r * 0.12, 0, r * 0.04, r * 0.96);
  fg.addColorStop(0, `rgba(255,252,248,${alpha})`);
  fg.addColorStop(0.72, `rgba(255,246,242,${alpha * 0.85})`);
  fg.addColorStop(1, "rgba(255,241,242,0)");
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.06, r * 0.88, r * 0.98, 0, 0, Math.PI * 2);
  ctx.fill();
  const cheekY = (nose.y + mouth.y) * 0.48;
  const cheekX = Math.max(r * 0.48, Math.abs(leftEye.x - rightEye.x) * 0.68);
  const cheekR = r * 0.23;
  for (const s of [-1, 1]) {
    const cg = ctx.createRadialGradient(
      s * cheekX,
      cheekY,
      cheekR * 0.1,
      s * cheekX,
      cheekY,
      cheekR,
    );
    cg.addColorStop(0, "rgba(251,113,133,0.75)");
    cg.addColorStop(0.65, "rgba(244,114,182,0.38)");
    cg.addColorStop(1, "rgba(244,114,182,0)");
    ctx.fillStyle = cg;
    dot(ctx, s * cheekX, cheekY, cheekR);
  }

  // Diamond eye makeup
  for (const eye of [rightEye, leftEye]) {
    const w = r * 0.2;
    const h = r * 0.28;
    ctx.save();
    ctx.translate(eye.x, eye.y);
    ctx.beginPath();
    ctx.moveTo(0, -h);
    ctx.lineTo(w, 0);
    ctx.lineTo(0, h);
    ctx.lineTo(-w, 0);
    ctx.closePath();
    const eg = ctx.createLinearGradient(0, -h, 0, h);
    eg.addColorStop(0, "rgba(56,189,248,0.85)");
    eg.addColorStop(0.5, "rgba(14,165,233,0.72)");
    eg.addColorStop(1, "rgba(37,99,235,0.88)");
    if (tracked) {
      ctx.strokeStyle = eg;
      ctx.lineWidth = Math.max(2, r * 0.055);
      ctx.lineJoin = "round";
      ctx.stroke();
      ctx.fillStyle = "rgba(37,99,235,0.85)";
      dot(ctx, 0, -h * 1.05, r * 0.045);
      dot(ctx, 0, h * 1.05, r * 0.045);
    } else {
      ctx.fillStyle = eg;
      ctx.fill();
      ctx.strokeStyle = "rgba(186,230,253,0.8)";
      ctx.lineWidth = Math.max(1.5, r * 0.03);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.11, r * 0.13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#18181b";
      dot(ctx, 0, r * 0.01, r * 0.06);
      ctx.fillStyle = "#fff";
      dot(ctx, -r * 0.025, -r * 0.025, r * 0.022);
    }
    ctx.restore();
  }

  // Rainbow curly wig (outer + inner crown curls)
  const curls = [
    ...Array.from({ length: 13 }, (_, i) => ({
      a: Math.PI * (0.94 + (i / 12) * 1.12),
      dx: r * 1.04,
      dy: r * 0.98,
      rad: r * 0.34 * (1 + Math.sin((i / 12) * Math.PI) * 0.18),
      c: i,
    })),
    ...Array.from({ length: 9 }, (_, i) => ({
      a: Math.PI * (1.02 + (i / 8) * 0.96),
      dx: r * 0.88,
      dy: r * 0.82,
      rad: r * 0.25,
      c: i + 3,
    })),
  ];
  curls.forEach((curl, i) => {
    const cx = Math.cos(curl.a) * curl.dx;
    const cy =
      Math.sin(curl.a) * curl.dy - r * 0.12 + Math.sin(timeSec * 3.4 + i * 0.65) * r * 0.025;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.28)";
    ctx.shadowBlur = r * 0.08;
    ctx.shadowOffsetY = r * 0.03;
    ctx.fillStyle = WIG_PALETTE[curl.c % WIG_PALETTE.length]!;
    dot(ctx, cx, cy, curl.rad);
    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "rgba(24,24,27,0.22)";
    ctx.lineWidth = Math.max(1.2, r * 0.025);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.42)";
    ctx.lineWidth = Math.max(1.5, r * 0.035);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(
      cx - curl.rad * 0.14,
      cy - curl.rad * 0.14,
      curl.rad * 0.56,
      Math.PI * 1.05,
      Math.PI * 1.72,
    );
    ctx.stroke();
    ctx.restore();
  });

  // Crimson painted smile
  const sw = r * 0.44;
  const sd = r * 0.22;
  ctx.save();
  ctx.translate(mouth.x, mouth.y);
  ctx.lineCap = "round";
  for (const [stroke, lw] of [
    ["rgba(255,255,255,0.65)", Math.max(4, r * 0.17)],
    ["#e11d48", Math.max(3, r * 0.115)],
  ] as const) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(-sw, -sd * 0.32);
    ctx.quadraticCurveTo(0, sd * 1.28, sw, -sd * 0.32);
    ctx.stroke();
  }
  ctx.fillStyle = "#be123c";
  dot(ctx, -sw * 1.03, -sd * 0.38, r * 0.045);
  dot(ctx, sw * 1.03, -sd * 0.38, r * 0.045);
  ctx.restore();

  // Glossy red clown nose
  const nr = r * 0.24;
  ctx.save();
  ctx.translate(nose.x, nose.y);
  ctx.shadowColor = "rgba(136,19,55,0.52)";
  ctx.shadowBlur = nr * 0.6;
  ctx.shadowOffsetY = nr * 0.22;
  const ng = ctx.createRadialGradient(-nr * 0.32, -nr * 0.34, nr * 0.08, 0, 0, nr);
  ng.addColorStop(0, "#ff6b81");
  ng.addColorStop(0.45, "#ef4444");
  ng.addColorStop(1, "#991b1b");
  ctx.fillStyle = ng;
  dot(ctx, 0, 0, nr);
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.beginPath();
  ctx.ellipse(-nr * 0.32, -nr * 0.32, nr * 0.28, nr * 0.16, -0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Orbiting confetti stars & dots
  for (let i = 0; i < 8; i++) {
    const phase = timeSec * 1.35 + (i * Math.PI * 2) / 8;
    const angle = Math.PI + (Math.sin(phase * 0.7) * 0.45 + 0.5) * Math.PI;
    const cx = Math.cos(angle) * r * (1.28 + (i % 3) * 0.16);
    const cy =
      Math.sin(angle) * r * (1.22 + ((i + 1) % 2) * 0.18) -
      r * 0.26 +
      Math.sin(phase * 2) * r * 0.08;
    ctx.fillStyle = WIG_PALETTE[i % WIG_PALETTE.length]!;
    if (i % 2 === 0) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase);
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const rad = k % 2 === 0 ? r * 0.11 : r * 0.042;
        const px = Math.cos((k * Math.PI) / 4) * rad;
        const py = Math.sin((k * Math.PI) / 4) * rad;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else dot(ctx, cx, cy, r * 0.055);
  }
  ctx.restore();
}

export function ClownMaskOverlay({
  active,
  containerRef,
  targetIdentity,
  targetName,
}: ClownMaskOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!active) {
      const c = canvasRef.current;
      c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      return;
    }
    let cancelled = false;
    let rafId = 0;
    let detector: FaceDetector | null = null;
    let lastDraw = 0;
    let smoothed: FacePose | null = null;
    let lastDetectedAt = 0;
    let observedVideo: HTMLVideoElement | null = null;
    const layout: LayoutCache = {
      containerW: 0,
      containerH: 0,
      videoEl: null,
      boxX: 0,
      boxY: 0,
      boxW: 0,
      boxH: 0,
      objectFit: "cover",
      mirrored: false,
    };
    let ro: ResizeObserver | null = null;
    let mo: MutationObserver | null = null;
    const refreshLayout = () => {
      const el = containerRef.current;
      if (!el) return;
      const cr = el.getBoundingClientRect();
      layout.containerW = cr.width;
      layout.containerH = cr.height;
      const video = el.querySelector("video");
      if (ro && video !== observedVideo) {
        if (observedVideo) ro.unobserve(observedVideo);
        observedVideo = video;
        if (video) ro.observe(video);
      }
      layout.videoEl = video;
      if (video) {
        const vr = video.getBoundingClientRect();
        layout.boxX = vr.left - cr.left;
        layout.boxY = vr.top - cr.top;
        layout.boxW = vr.width;
        layout.boxH = vr.height;
        try {
          layout.objectFit = window.getComputedStyle(video).objectFit || "cover";
        } catch {
          layout.objectFit = "cover";
        }
        layout.mirrored = isMirrored(video);
      } else {
        layout.boxX = layout.boxY = layout.boxW = layout.boxH = 0;
        layout.objectFit = "cover";
        layout.mirrored = false;
      }
    };
    const el = containerRef.current;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(refreshLayout);
      ro.observe(el);
    }
    if (el && typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(refreshLayout);
      mo.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
    refreshLayout();
    void acquireFaceDetector().then((inst) => {
      if (!cancelled) detector = inst;
    });
    const renderFrame = (now: number) => {
      rafId = 0;
      if (cancelled || document.hidden) return;
      rafId = window.requestAnimationFrame(renderFrame);
      if (lastDraw !== 0 && now - lastDraw < FRAME_MS) return;
      lastDraw = now;
      const canvas = canvasRef.current;
      if (!canvas || layout.containerW <= 0 || layout.containerH <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const tw = Math.round(layout.containerW * dpr);
      const th = Math.round(layout.containerH * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, layout.containerW, layout.containerH);
      const timeSec = now / 1000;
      const video = layout.videoEl;
      let detected: FacePose | null = null;
      if (
        detector &&
        video?.isConnected &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        try {
          const ts = Math.max(Math.round(now), lastVideoTs + 1);
          lastVideoTs = ts;
          const pri = detector.detectForVideo(video, ts).detections?.[0];
          if (pri)
            detected = detectionToPose(
              pri,
              video,
              createVideoMapper(video.videoWidth, video.videoHeight, layout),
            );
        } catch {
          detected = null;
        }
      }
      if (detected) {
        lastDetectedAt = now;
        smoothed = smoothed ? smoothPose(smoothed, detected, SMOOTHING) : detected;
      } else if (!(smoothed?.tracked && now - lastDetectedAt < LOST_GRACE_MS)) {
        const fb = createFallbackPose(layout.containerW, layout.containerH, timeSec);
        smoothed = smoothed ? smoothPose(smoothed, fb, 0.25) : fb;
      }
      drawClownMask(ctx, smoothed, timeSec);
    };
    const onVis = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        refreshLayout();
        if (!cancelled && !rafId) rafId = window.requestAnimationFrame(renderFrame);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    if (!document.hidden) rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVis);
      ro?.disconnect();
      mo?.disconnect();
      releaseFaceDetector();
      const c = canvasRef.current;
      c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    };
  }, [active, containerRef]);

  if (!active) return null;
  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="clown-mask-overlay"
        data-target-identity={targetIdentity}
        aria-label={`Маска клоуна: ${targetName}`}
        className="pointer-events-none absolute inset-0 z-20 h-full w-full"
      />
      <span
        data-testid="clown-mask-badge"
        className="pointer-events-none absolute left-2.5 top-2.5 z-30 inline-flex items-center gap-1 rounded-full border border-rose-300/60 bg-gradient-to-r from-rose-500/95 via-amber-400/95 to-sky-400/95 px-2.5 py-0.5 text-xs font-bold text-zinc-950 shadow-lg animate-lsm-clown-wobble"
      >
        🤡 Клоун
      </span>
    </>
  );
}
