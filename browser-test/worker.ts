import { createPushHandlers } from "../packages/web-push/dist/service-worker.js";

declare const self: ServiceWorkerGlobalScope;

const report = async (result: string) => {
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  for (const client of clients) {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A WindowClient accepts transferables as the second argument.
    client.postMessage(result);
  }
};

const handlers = createPushHandlers(self, {
  onInteraction: ({ type, id, action }) =>
    report([type, id, action].filter(Boolean).join(" ")),
});

self.addEventListener("push", (event) => {
  const handled = handlers.push({
    data: event.data,
    waitUntil: (done) => event.waitUntil(done.then(() => report("shown"))),
  });

  if (!handled) {
    event.waitUntil(report("unhandled"));
  }
});

self.addEventListener("notificationclick", handlers.notificationclick);

self.addEventListener("notificationclose", handlers.notificationclose);

// CDP can inject a push, but cannot click an OS notification. Exercise the
// application handler with the browser's real Notification and event lifetime.
self.addEventListener("message", (event) => {
  event.waitUntil(
    (async () => {
      const [notification] = await self.registration.getNotifications({
        tag: "fixture",
      });

      if (!notification) {
        throw new Error("Missing browser notification");
      }

      const waitUntil = (done: Promise<unknown>) => event.waitUntil(done);

      if (event.data === "click") {
        handlers.notificationclick({ notification, waitUntil, action: "view" });
      } else if (event.data === "close") {
        handlers.notificationclose({ notification, waitUntil });
      }
    })()
  );
});
