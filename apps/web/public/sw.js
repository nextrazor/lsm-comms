/* LSM.Comms Service Worker — PWA shell + Web Push (VAPID) + Auto-Update Cache Busting */
const SW_BUILD_ID = "__LSM_SW_BUILD_ID__";
const CACHE_NAME = `lsm-comms-shell-${SW_BUILD_ID}`;
const SHELL_ASSETS = ["/manifest.webmanifest", "/favicon.svg", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((c) => c.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
      await self.clients.claim();
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of clients) {
        try {
          c.postMessage({ type: "LSM_SW_ACTIVATED", buildId: SW_BUILD_ID });
        } catch {
          /* ignore */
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
        event.ports?.[0]?.postMessage({ ok: true, cleared: keys.length });
      })(),
    );
  }
});

// Network-first (no-store) для навигации, не перехватываем /api, /socket.io и /version.json
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/socket.io/") ||
    url.pathname === "/version.json"
  )
    return;
  if (url.pathname.startsWith("/emojis/fluent/")) {
    event.respondWith(
      caches.open("lsm-comms-emojis-v2").then((cache) =>
        cache.match(req).then(
          (cached) =>
            cached ||
            fetch(req).then((res) => {
              if (res?.ok) void cache.put(req, res.clone()).catch(() => {});
              return res;
            }),
        ),
      ),
    );
    return;
  }
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(new Request(req, { cache: "no-store" }))
        .then((res) => {
          if (res?.ok) {
            const copy = res.clone();
            void caches
              .open(CACHE_NAME)
              .then((c) => c.put("/", copy))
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
      data = { ...data, ...event.data.json() };
    } catch {
      const text = event.data.text();
      if (text) data.body = text;
    }
  }
  event.waitUntil(
    (async () => {
      if (data.type === "call_ended") {
        const tag = data.tag || (data.callId ? `call-${data.callId}` : null);
        if (tag) for (const n of await self.registration.getNotifications({ tag })) n.close();
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        for (const c of clients) {
          try {
            c.postMessage({ type: "LSM_CALL_ENDED_PUSH", callId: data.callId || null });
          } catch {
            /* ignore */
          }
        }
        return;
      }
      if (
        data.type === "message" ||
        data.type === "mail" ||
        data.type === "meeting_reminder" ||
        data.type === "meeting_created" ||
        data.type === "meeting_rescheduled"
      ) {
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (clients.some((c) => c.visibilityState === "visible" && c.focused)) return;
      }
      const publicImage =
        typeof data.mediaUrl === "string" &&
        (data.mediaUrl.startsWith("/stickers/") || data.mediaUrl.startsWith("/gifs/"))
          ? data.mediaUrl
          : undefined;
      const options = {
        body: data.body || "",
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        ...(publicImage ? { image: publicImage } : {}),
        tag: data.tag || "lsm-comms-general",
        renotify: Boolean(data.renotify ?? true),
        requireInteraction: Boolean(data.requireInteraction),
        vibrate:
          data.type === "incoming_call" ? [350, 150, 350, 150, 350, 150, 350] : [150, 80, 150],
        data: {
          type: data.type,
          url: data.url || "/",
          callId: data.callId || null,
          conversationId: data.conversationId || null,
          meetingId: data.meetingId || null,
          externalEventId: data.externalEventId || null,
          startAt: data.startAt || null,
          callerName: data.callerName || null,
          withVideo: Boolean(data.withVideo),
        },
        ...(data.type === "incoming_call"
          ? {
              actions: [
                { action: "accept", title: "Принять" },
                { action: "decline", title: "Отклонить" },
              ],
            }
          : data.type === "message" && data.conversationId
            ? {
                actions: [{ action: "mark_read", title: "Прочитано" }],
              }
            : {}),
      };
      await self.registration.showNotification(data.title || "LSM.Comms", options);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of clients) {
        try {
          c.postMessage({ type: "LSM_PUSH_SUBSCRIPTION_CHANGED" });
        } catch {
          /* ignore */
        }
      }
    })(),
  );
});

function isWorkspaceClientUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.origin !== self.location.origin) return false;
    return !u.pathname.startsWith("/m/") && !u.pathname.startsWith("/egress-recorder");
  } catch {
    return false;
  }
}

self.addEventListener("notificationclick", (event) => {
  const payload = event.notification.data || {};
  const action = event.action || "open";
  event.notification.close();
  let targetUrl = payload.url || "/";
  if (payload.type === "incoming_call" && payload.callId) {
    const params = new URLSearchParams({ openCall: payload.callId });
    if (payload.conversationId) params.set("conv", payload.conversationId);
    if (action === "accept" || action === "decline") params.set("callAction", action);
    targetUrl = `/?${params.toString()}`;
  } else if (payload.type === "mail") {
    targetUrl = "/?openSection=mail";
  } else if (
    payload.type === "meeting_reminder" ||
    payload.type === "meeting_created" ||
    payload.type === "meeting_rescheduled"
  ) {
    const params = new URLSearchParams({ openSection: "calendar" });
    if (payload.meetingId) params.set("meetingId", payload.meetingId);
    if (payload.externalEventId) params.set("externalEventId", payload.externalEventId);
    if (payload.startAt) params.set("startAt", payload.startAt);
    targetUrl = `/?${params.toString()}`;
  } else if (payload.type !== "call_missed" && payload.conversationId) {
    targetUrl = `/?openChat=${encodeURIComponent(payload.conversationId)}`;
  }
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const preferred =
        clients.find((c) => isWorkspaceClientUrl(c.url)) ||
        clients.find((c) => c.url.startsWith(self.location.origin));
      if (preferred) {
        if (action !== "decline" && action !== "mark_read" && "focus" in preferred) {
          await preferred.focus();
        }
        preferred.postMessage({
          type: "LSM_PUSH_NOTIFICATION_CLICK",
          action,
          payload,
          url: targetUrl,
        });
        return;
      }
      if (self.clients.openWindow) {
        const sep = targetUrl.includes("?") ? "&" : "?";
        await self.clients.openWindow(`${targetUrl}${sep}fromNotif=1`);
      }
    })(),
  );
});
