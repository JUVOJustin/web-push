import { decodeKey, subscriptionData } from "./subscription.js";

export type { WebPushSubscription } from "./subscription.js";

export const supportsWebPush = () =>
  "window" in globalThis &&
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

export const currentSubscription = async (
  registration: ServiceWorkerRegistration
) => {
  const sub = await registration.pushManager.getSubscription();

  return sub ? subscriptionData(sub.toJSON()) : null;
};

/** Call inside a user gesture with an active registration. The browser reuses a matching subscription. */
export const subscribePush = async (
  registration: ServiceWorkerRegistration,
  publicKey: string
) => {
  if (!supportsWebPush() || !registration.active) {
    throw new Error(
      "Web Push needs a secure context and an active service worker"
    );
  }

  const applicationServerKey = decodeKey(publicKey, 65);

  if (Notification.permission === "denied") {
    throw new DOMException("Notifications are blocked", "NotAllowedError");
  }

  const subscription = await registration.pushManager.subscribe({
    applicationServerKey,
    userVisibleOnly: true,
  });

  return subscriptionData(subscription.toJSON());
};

/** Remove the matching server record separately, using the returned subscription. */
export const unsubscribePush = async (
  registration: ServiceWorkerRegistration
) => {
  const sub = await registration.pushManager.getSubscription();

  if (!sub) {
    return null;
  }

  const data = subscriptionData(sub.toJSON());

  if (!(await sub.unsubscribe())) {
    throw new Error("The browser could not unsubscribe");
  }

  return data;
};
