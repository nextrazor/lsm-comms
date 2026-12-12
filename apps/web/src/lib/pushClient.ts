import type { PushSubscriptionDTO } from "@lsm/shared/client";
import { api } from "../api";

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
    supported: isSecureContext && hasSw && hasPush && hasNotif,
    isSecureContext,
    isStandalone,
    isIos,
    needsIosInstall: isIos && !isStandalone,
    permission: hasNotif ? Notification.permission : "unsupported",
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const raw = window.atob((base64String + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerAppServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (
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
  if (!detectPushEnvironment().supported) return null;
  const reg = await registerAppServiceWorker();
  if (!reg) return null;
  try {
    return (await reg.pushManager.getSubscription())?.endpoint ?? null;
  } catch {
    return null;
  }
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
  let sub = await reg.pushManager.getSubscription();
  if (!sub)
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
    });
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
    throw new Error("Браузер вернул неполную push-подписку.");
  const res = await api.upsertPushSubscription(token, {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    ...prefs,
  });
  return res.subscription;
}

export async function unsubscribeCurrentDeviceFromPush(token: string): Promise<void> {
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

export async function syncExistingPushSubscription(token: string): Promise<void> {
  const env = detectPushEnvironment();
  if (!env.supported || env.permission !== "granted") return;
  const reg = await registerAppServiceWorker();
  if (!reg) return;
  try {
    const json = (await reg.pushManager.getSubscription())?.toJSON();
    if (!json?.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;
    await api.upsertPushSubscription(token, {
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    });
  } catch {
    /* non-fatal */
  }
}
