import { envelope, readEnvelope } from "./notification.js";

export interface PushInteraction {
  type: "click" | "close";
  id?: string;
  action?: string;
}

export interface WorkerOptions {
  /** Optional observation only. The application owns the meaning of "read". */
  onInteraction?: (event: PushInteraction) => void | Promise<void>;
}

interface PushDisplayOptions extends NotificationOptions {
  actions?: { action: string; title: string }[];
  renotify?: boolean;
}

interface WindowTarget {
  url: string;
  focus: () => Promise<WindowTarget>;
}

interface WorkerHost {
  location: { origin: string };
  registration: Pick<ServiceWorkerRegistration, "showNotification">;
  clients: {
    matchAll: (options: {
      type: "window";
      includeUncontrolled: true;
    }) => Promise<readonly WindowTarget[]>;
    openWindow: (url: string) => Promise<WindowTarget | null>;
  };
}

interface WebPushEvent {
  data: { text: () => string } | null;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface InteractionEvent {
  notification: Pick<Notification, "data" | "close">;
  action?: string;
  waitUntil: (promise: Promise<unknown>) => void;
}

const destination = async (host: WorkerHost, href: string) => {
  const url = new URL(href, host.location.origin);

  if (url.origin !== host.location.origin) {
    throw new TypeError("Push destination must stay on the same origin");
  }

  const windows = await host.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  const match = windows.find((client) => client.url === url.href);

  if (match) {
    await match.focus();

    return;
  }

  await host.clients.openWindow(url.href);
};

const decodePush = (event: WebPushEvent) => {
  try {
    return event.data ? readEnvelope(JSON.parse(event.data.text())) : null;
  } catch {
    // An existing service worker may also receive non-JSON pushes.
    return null;
  }
};

export const createPushHandlers = (
  host: WorkerHost,
  options: WorkerOptions = {}
) => {
  const report = async (interaction: PushInteraction) => {
    await options.onInteraction?.(interaction);
  };

  const push = (event: WebPushEvent) => {
    const notification = decodePush(event);

    if (!notification) {
      return false;
    }

    const {
      title,
      body,
      tag,
      lang,
      icon,
      badge,
      actions,
      collapseKey,
      count = 1,
      silent,
    } = notification;

    const display: PushDisplayOptions = {
      body,
      tag: collapseKey ?? tag,
      lang,
      icon,
      badge,
      actions: actions?.map(({ action, title: label }) => ({
        action,
        title: label,
      })),
      data: envelope(notification),
    };

    if (silent) {
      display.silent = true;
    }

    if (collapseKey !== undefined) {
      display.renotify = !silent;
    }

    const displayTitle = count > 1 ? `${title} (${String(count)})` : title;

    event.waitUntil(host.registration.showNotification(displayTitle, display));

    return true;
  };

  const notificationclick = (event: InteractionEvent) => {
    const notification = readEnvelope(event.notification.data);

    if (!notification) {
      return false;
    }

    const choice = notification.actions?.find(
      (item) => item.action === event.action
    );

    const href = choice?.href ?? notification.href;
    event.notification.close();
    const open = href ? destination(host, href) : undefined;

    const observe = report({
      type: "click",
      id: notification.id,
      action: choice?.action,
    });

    if (open) {
      event.waitUntil(open);
    }

    event.waitUntil(observe);

    return true;
  };

  const notificationclose = (event: InteractionEvent) => {
    const notification = readEnvelope(event.notification.data);

    if (!notification) {
      return false;
    }

    if (options.onInteraction) {
      event.waitUntil(report({ type: "close", id: notification.id }));
    }

    return true;
  };

  return { push, notificationclick, notificationclose };
};
