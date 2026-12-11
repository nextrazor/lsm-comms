/* LSM.Comms Service Worker — PWA shell + Web Push (VAPID) + Auto-Update Cache Busting */

const SW_BUILD_ID = "__LSM_SW_BUILD_ID__";
const CACHE_NAME = `lsm-comms-shell-${SW_BUILD_ID}`;
const SHELL_ASSETS = [
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icon-192.png",
  "/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
      await self.clients.claim();
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        try {
          client.postMessage({
            type: "LSM_SW_ACTIVATED",
            buildId: SW_BUILD_ID,
          });
        } catch {
          // ignore closed clients
        }
      }
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "SKIP_WAITING") {
    void self.skipWaiting();
    return;
  }

  if (data.type === "CLEAR_ALL_CACHES") {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage({ ok: true, cleared: keys.length });
        }
      })(),
    );
  }
});

// Network-first (no-store) для навигации, не перехватываем /api, /socket.io и /version.json
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/socket.io/") ||
    url.pathname === "/version.json"
  ) {
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(new Request(req, { cache: "no-store" }))
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            void caches
              .open(CACHE_NAME)
              .then((cache) => cache.put("/", copy))
              .catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match("/")) || Response.error()),
    );
  }
});

self.addEventListener("push", (event) => {
  let data = {
    type: "message",
    title: "LSM.Comms",
    body: "Новое уведомление",
    tag: "lsm-comms-general",
    url: "/",
    renotify: true,
    requireInteraction: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    } catch {
      const text = event.data.text();
      if (text) data.body = text;
    }
  }

  event.waitUntil(
    (async () => {
      // Если звонок завершён / принят / отклонён — тихо убираем активное уведомление о звонке
      if (data.type === "call_ended") {
        const tag = data.tag || (data.callId ? `call-${data.callId}` : null);
        if (tag) {
          const existing = await self.registration.getNotifications({ tag });
          for (const n of existing) {
            n.close();
          }
        }
        return;
      }

      // Для обычных сообщений/почты не дублируем системный push, если вкладка приложения сейчас в фокусе
      if (data.type === "message" || data.type === "mail") {
        const windowClients = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
        const hasFocusedClient = windowClients.some(
          (client) => client.visibilityState === "visible" && client.focused,
        );
        if (hasFocusedClient) {
          return;
        }
      }

      const options = {
        body: data.body || "",
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag: data.tag || "lsm-comms-general",
        renotify: Boolean(data.renotify ?? true),
        requireInteraction: Boolean(data.requireInteraction),
        vibrate:
          data.type === "incoming_call"
            ? [350, 150, 350, 150, 350, 150, 350]
            : [150, 80, 150],
        data: {
          type: data.type,
          url: data.url || "/",
          callId: data.callId || null,
          conversationId: data.conversationId || null,
          callerName: data.callerName || null,
          withVideo: Boolean(data.withVideo),
        },
      };

      if (data.type === "incoming_call") {
        options.actions = [
          { action: "accept", title: "Принять" },
          { action: "decline", title: "Отклонить" },
        ];
      }

      await self.registration.showNotification(data.title || "LSM.Comms", options);
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  const notification = event.notification;
  const payload = notification.data || {};
  const action = event.action || "open";
  notification.close();

  let targetUrl = payload.url || "/";
  if (payload.type === "incoming_call" && payload.callId) {
    const params = new URLSearchParams();
    params.set("openCall", payload.callId);
    if (payload.conversationId) params.set("conv", payload.conversationId);
    if (action === "accept" || action === "decline") {
      params.set("callAction", action);
    }
    targetUrl = `/?${params.toString()}`;
  } else if (payload.conversationId) {
    targetUrl = `/?openChat=${encodeURIComponent(payload.conversationId)}`;
  }

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          await client.focus();
          client.postMessage({
            type: "LSM_PUSH_NOTIFICATION_CLICK",
            action,
            payload,
            url: targetUrl,
          });
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
