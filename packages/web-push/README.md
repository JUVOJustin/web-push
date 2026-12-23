# @juvojustin/web-push

A small Web Push sender, a browser subscription helper and event handlers for an existing service worker. Import each part only where it runs. The application supplies the recipient and storage. No Chat SDK, database, HTTP framework or hosted relay is required.

The [repository](https://github.com/JUVOJustin/web-push) includes an offline demo and local packing instructions. Install from npm with `npm install @juvojustin/web-push@0.2.0`.

## Send to one browser

Generate a VAPID pair **once** with `await generateVapidKeys()`. Keep the private key in server-side secret storage. Pass only the public key to the browser. Use a real operator contact for the `mailto:` or HTTPS subject. The following example accepts an existing key pair and subscription.

```ts
import {
  createPushSender,
  parseSubscription,
  type VapidCredentials,
} from "@juvojustin/web-push";

export async function notify(vapid: VapidCredentials, input: unknown) {
  const send = createPushSender({ vapid });
  const subscription = parseSubscription(input);

  return send(
    subscription,
    {
      id: "plant-1",
      title: "Garden",
      body: "Your basil needs water",
      lang: "en",
      href: "/plants/basil",
      tag: "basil",
      actions: [{ action: "view", title: "View", href: "/plants/basil" }],
    },
    {
      ttl: 300,
      urgency: "normal",
      topic: "basil",
    }
  );
}
```

Use a secure context. Store only subscriptions obtained from an authenticated, authorized registration request and protect that endpoint against CSRF. Treat the endpoint URL and keys as confidential. Never log them or put them in a chat ID. Check that the signed-in user still owns each registration, especially after logout or an account switch on a shared device.

`parseSubscription` validates browser JSON and returns `{ endpoint, keys: { auth, p256dh }, expirationTime }`. The sender repeats these checks at the network boundary. By default it accepts standard HTTPS origins for FCM, Mozilla, Apple and Windows push services. FCM includes `jmt17.google.com`, which Chromium builds without Google API keys, such as Vivaldi, use. For another trusted push service, use the same explicit origin list for `parseSubscription(input, additionalOrigins)` and `createPushSender({ vapid, additionalOrigins })`. Configure this list on the server. Requests use manual redirects. A custom `fetch(request)` must preserve the redirect policy, cancellation signal and single-attempt semantics.

## Subscribe in the browser

Register your own service worker, wait for `navigator.serviceWorker.ready`, and enable the opt-in button once the registration is active. Call `subscribePush` directly from the user gesture. A matching subscription is reused. A key change requires an explicit unsubscribe and resubscription.

```ts
import {
  currentSubscription,
  subscribePush,
  supportsWebPush,
  unsubscribePush,
} from "@juvojustin/web-push/browser";

export async function preparePush(publicKey: string) {
  if (!supportsWebPush()) return null;

  const registration = await navigator.serviceWorker.ready;
  return {
    current: () => currentSubscription(registration),
    enable: () => subscribePush(registration, publicKey),
    disable: () => unsubscribePush(registration),
  };
}
```

Save the result of `enable()` through your application's authenticated API. A blocked request rejects with `NotAllowedError`. Handle registration or storage errors in the UI and reconcile the current subscription on the next visit. `disable()` returns the removed record, or `null` if none existed. Delete the matching server record as well. A browser can rotate or revoke an endpoint independently.

Check capabilities at runtime and keep an alternative such as an in-app inbox. [On iOS and iPadOS, Web Push is available to Home Screen web apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). The browser controls the lifetime of the service worker.

## Display notifications

Bundle this entry into your existing service worker. It takes no ownership of installation, activation, caching or network routes.

```ts
import { createPushHandlers } from "@juvojustin/web-push/service-worker";

declare const self: ServiceWorkerGlobalScope;

const handlers = createPushHandlers(self);

self.addEventListener("push", handlers.push);
self.addEventListener("notificationclick", handlers.notificationclick);
self.addEventListener("notificationclose", handlers.notificationclose);
```

The handlers call `event.waitUntil` and return a boolean synchronously. An unrecognized or invalid payload returns `false` so another handler can process it. If you have several senders, use that result to select the fallback handler. The server and worker use the same versioned envelope.

`title` is required. Optional fields are `body`, `lang`, `tag`, `icon`, `badge`, `href`, `id`, `actions`, `collapseKey`, `count` and `silent`. Each action needs a unique `action` and a `title`. Its optional `href` overrides the main destination. All links and icon URLs must be root-relative paths such as `/plants/basil`. The handler focuses a window showing the exact destination or opens that URL. Without a destination it closes the notification. Browsers can omit action buttons, so keep the main click useful. Avoid sensitive details on the lock screen.

To observe interactions, supply `createPushHandlers(self, { onInteraction })`. The callback receives `{ type: "click" | "close", id?, action? }` and can return a promise. There is no automatic feedback request or read receipt. Browser support and OS behavior determine which events arrive.

## Replace instead of stacking

These fields require version 0.2.0. Update the service worker before enabling them on the sender. Workers built with 0.1 receive a compatible `tag` for replacement but ignore `silent` and `count`.

For immediate updates about the same record, use a stable `collapseKey` of 1–32 ASCII letters, digits, underscores or hyphens. **The push service can read this key** in the [Topic header](https://www.rfc-editor.org/rfc/rfc8030.html#section-5.4). Use an opaque random identifier scoped to the application, account and record. Keep names, business identifiers and personal data out of it.

The push service can replace a pending message for the same subscription and topic. The browser replaces the visible card with the same `tag`. Explicit `tag` and `topic` values must match `collapseKey` when supplied with it. Otherwise they remain independent.

Your application supplies the total `count` for each update. It requires a key, defaults to 1 and appears in parentheses after the title above 1. The worker does no counting or ordering. The last card displayed determines the destination even if events arrive out of order.

```ts
await send(subscription, {
  id: "plant-1",
  title: "Garden",
  body: "Basil needs water",
  href: "/plants/basil",
  collapseKey: "wYu8Q2gLmC7pAe4K",
  count: 3,
});
```

To limit audible alerts, track the last audible send attempt per subscription and set `silent: true` on subsequent sends within your interval. This also works without a key. An offline device may receive only the silent replacement. Do not schedule summaries for Web Push in `@juvojustin/notifications`; see its [digest guidance](https://github.com/JUVOJustin/notifications/blob/main/docs/digests.md).

## Handle delivery

`send` makes at most one HTTP attempt. Local input and encryption errors reject before transmission. An already aborted signal rejects before sending. The result describes only the individual subscription.

| `outcome` | Meaning | Suggested action |
| --- | --- | --- |
| `accepted` | HTTP 2xx with `status` | Record push-service acceptance. Device delivery and reading remain unknown. |
| `expired` | The supplied `expirationTime` has passed | Refresh this registration. No HTTP request was made. |
| `gone` | HTTP 404 or 410 | Remove only the matching old registration, accounting for rotation. |
| `rejected` | Other HTTP response, including redirects | Inspect `status` and the raw `retryAfter` header. Check credentials on 401/403. |
| `unknown` | Timeout, cancellation after dispatch, or transport failure | Avoid blind retries. The service may already have accepted the message. |

The HTTP timeout defaults to 10 seconds and is configurable via `timeoutMs`. Pass an optional `signal` to `send`. `ttl` is in seconds and defaults to 300. Zero asks for immediate delivery only. `urgency` accepts `very-low`, `low`, `normal` or `high`. A `topic` of 1–32 base64url characters lets a service replace pending deliveries for one subscription. `tag` instead groups displayed notifications in the browser. `collapseKey` sets both with one shared key. When `topic` and `collapseKey` are both given, they must match. None of these options implement application-level batching.

The sender uses [Web Crypto Web Push](https://github.com/block65/webcrypto-web-push) for encryption and VAPID. The UTF-8 envelope must fit [3993 bytes before encryption](https://www.rfc-editor.org/rfc/rfc8291.html#section-4). Use an opaque ID and load longer content after authenticated navigation. See [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030.html#section-5) for push-service acceptance.

The server path runs on Node.js 22+ and is tested in workerd with `nodejs_compat`. The browser and service-worker exports have no Node imports.
