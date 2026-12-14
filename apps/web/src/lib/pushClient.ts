import type { PushSubscriptionDTO } from "@lsm/shared/client";
import { api } from "../api";
import { getDesktopBridge } from "./desktopBridge";

const PUSH_OPT_OUT_KEY = "lsm_push_opt_out";
let cachedPushEndpoint: string | null = null;

export const getCachedBrowserPushEndpoint = (): string | null => cachedPushEndpoint;

export interface PushEnvironmentInfo {
  supported: boolean;
  isSecureContext: boolean;
  isStandalone: boolean;
  isIos: boolean;
  needsIosInstall: boolean;
  permission: NotificationPermission | "unsupported";
}

export function detectPushEnvironment(): PushEnvironmentInfo {
  const isSecureContext = typeof window !== "undefined" ? window.isSecureContext : false;
  const isDesktop = Boolean(getDesktopBridge());
  const hasSw = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  const hasPush = typeof window !== "undefined" && "PushManager" in window;
  const hasNotif = typeof window !== "undefined" && "Notification" in window;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (typeof navigator !== "undefined" &&
      navigator.platform === "MacIntel" &&
      navigator.maxTouchPoints > 1);
  const isStandalone =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);
  return {
    supported: !isDesktop && isSecureContext && hasSw && hasPush && hasNotif,
    isSecureContext,
    isStandalone,
    isIos,
    needsIosInstall: isIos && !isStandalone,
    permission: !isDesktop && hasNotif ? Notification.permission : "unsupported",
  };
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const raw = window.atob((base64String + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function setOptOutFlag(optOut: boolean): void {
  try {
    if (optOut) localStorage.setItem(PUSH_OPT_OUT_KEY, "1");
    else localStorage.removeItem(PUSH_OPT_OUT_KEY);
  } catch {
    /* ignore storage errors */
  }
}

export function isPushAutoOptedOut(): boolean {
  try {
    return localStorage.getItem(PUSH_OPT_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (
    getDesktopBridge() ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator) ||
    !window.isSecureContext
  )
    return Promise.resolve(null);
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then(async (reg) => {
        try {
          await navigator.serviceWorker.ready;
        } catch {
          /* ignore */
        }
        return reg;
      })
      .catch((err) => {
        console.warn("[pwa] Service Worker registration failed:", err);
        swRegistrationPromise = null;
        return null;
      });
  }
  return swRegistrationPromise;
}

export async function getCurrentBrowserPushEndpoint(): Promise<string | null> {
  if (!detectPushEnvironment().supported) {
    cachedPushEndpoint = null;
    return null;
  }
  const reg = await registerAppServiceWorker();
  if (!reg) return null;
  try {
    const endpoint = (await reg.pushManager.getSubscription())?.endpoint ?? null;
    cachedPushEndpoint = endpoint;
    return endpoint;
  } catch {
    return null;
  }
}

async function ensureSubscribedWithVapid(reg: ServiceWorkerRegistration, publicKey: string) {
  const expectedKey = urlBase64ToUint8Array(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub?.options?.applicationServerKey) {
    const existingBytes = new Uint8Array(sub.options.applicationServerKey);
    if (!uint8ArraysEqual(existingBytes, expectedKey)) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey,
    });
  }
  return sub;
}

export async function subscribeCurrentDeviceToPush(
  token: string,
  prefs?: {
    deviceLabel?: string;
    notifyMessages?: boolean;
    notifyCalls?: boolean;
    notifyMail?: boolean;
    privacyHideContent?: boolean;
  },
): Promise<PushSubscriptionDTO> {
  const env = detectPushEnvironment();
  if (env.needsIosInstall)
    throw new Error(
      "На iPhone/iPad сначала добавьте LSM.Comms на экран «Домой» (Поделиться → На экран «Домой») и откройте приложение оттуда.",
    );
  if (!env.supported)
    throw new Error(
      env.isSecureContext
        ? "Ваш браузер не поддерживает Web Push уведомления."
        : "Web Push работает только по HTTPS или на localhost.",
    );
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error("Доступ к уведомлениям запрещён в настройках браузера.");
  const vapid = await api.getPushVapidConfig();
  if (!vapid.enabled || !vapid.publicKey)
    throw new Error("Push-сервис на сервере не настроен (отсутствует VAPID-ключ).");
  const reg = await registerAppServiceWorker();
  if (!reg) throw new Error("Не удалось зарегистрировать Service Worker.");
  const sub = await ensureSubscribedWithVapid(reg, vapid.publicKey);
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
    throw new Error("Браузер вернул неполную push-подписку.");
  setOptOutFlag(false);
  cachedPushEndpoint = json.endpoint;
  const res = await api.upsertPushSubscription(token, {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    ...prefs,
  });
  return res.subscription;
}

export async function unsubscribeCurrentDeviceFromPush(
  token: string,
  opts?: { optOut?: boolean },
): Promise<void> {
  if (opts?.optOut) setOptOutFlag(true);
  cachedPushEndpoint = null;
  if (getDesktopBridge()) return;
  const reg = await registerAppServiceWorker();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (!sub) return;
  const endpoint = sub.endpoint;
  try {
    await sub.unsubscribe();
  } catch {
    /* ignore */
  }
  await api.deletePushSubscription(token, { endpoint }).catch(() => {});
}

export async function ensureAutoPushSubscription(token: string): Promise<{
  status: "subscribed" | "opted_out" | "denied" | "needs_gesture" | "unsupported";
  endpoint?: string;
}> {
  const env = detectPushEnvironment();
  if (!env.supported || env.needsIosInstall) return { status: "unsupported" };
  if (isPushAutoOptedOut()) {
    cachedPushEndpoint = null;
    return { status: "opted_out" };
  }
  if (env.permission === "denied") return { status: "denied" };

  if (env.permission === "default") {
    try {
      const perm = await Notification.requestPermission();
      if (perm === "denied") return { status: "denied" };
      if (perm !== "granted") return { status: "needs_gesture" };
    } catch {
      return { status: "needs_gesture" };
    }
  }

  const reg = await registerAppServiceWorker();
  if (!reg) return { status: "unsupported" };
  try {
    const vapid = await api.getPushVapidConfig();
    if (!vapid.enabled || !vapid.publicKey) return { status: "unsupported" };
    const sub = await ensureSubscribedWithVapid(reg, vapid.publicKey);
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return { status: "unsupported" };
    cachedPushEndpoint = json.endpoint;
    await api.upsertPushSubscription(token, {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
    return { status: "subscribed", endpoint: json.endpoint };
  } catch {
    return { status: "unsupported" };
  }
}
