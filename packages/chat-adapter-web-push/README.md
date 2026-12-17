# @juvojustin/chat-adapter-web-push

Route outbound notifications through an existing [Chat SDK](https://chat-sdk.dev/docs/api/chat) instance. Each destination is one browser registration. For standalone sending use [`@juvojustin/web-push`](https://github.com/JUVOJustin/web-push/tree/main/packages/web-push) directly.

This adapter depends on the Web Push package and uses `chat` as a peer. Install with `npm install @juvojustin/web-push@0.1.0 @juvojustin/chat-adapter-web-push@0.1.0 chat@4.48.0`. The [local example](https://github.com/JUVOJustin/web-push/blob/main/packages/chat-adapter-web-push/examples/local.mjs) runs without a provider.

## Register once

Add `webpush` to the adapter map where the application constructs its bot. Use the application's state adapter and other platform adapters. The resolver receives an opaque device ID. It must enforce the project's scope and decide whether the registration is active.

```ts
import {
  createWebPushAdapter,
  webPushNotification,
} from "@juvojustin/chat-adapter-web-push";
import {
  createPushSender,
  type VapidCredentials,
  type WebPushSubscription,
} from "@juvojustin/web-push";
import { Chat, type StateAdapter } from "chat";

export function createGardenChat(
  state: StateAdapter,
  vapid: VapidCredentials,
  findDevice: (id: string) => Promise<WebPushSubscription | null>
) {
  const webpush = createWebPushAdapter({
    title: "Garden",
    send: createPushSender({ vapid }),
    resolveSubscription: findDevice,
  });
  return new Chat({ userName: "Garden", adapters: { webpush }, state });
}
```

Initialize a new bot once in its owner's lifecycle. Code receiving an initialized instance just uses it.

```ts
export async function postReminder(bot: ReturnType<typeof createGardenChat>) {
  const adapter = bot.getAdapter("webpush");
  const thread = bot.thread(adapter.encodeThreadId("device_7"));
  await thread.post(
    webPushNotification({
      id: "plant-1",
      title: "Garden",
      body: "Your basil needs water",
      href: "/plants/basil",
      actions: [{ action: "view", title: "View" }],
    })
  );
}
```

Use `thread.post("Water the basil")` for plain text or `thread.post({ markdown: "**Basil** needs water" })` for a text rendering. `webPushNotification` preserves links, tags, language, browser actions, `collapseKey`, `count` and `silent`. Its fallback on other adapters is a text summary. The adapter also declares `deliveryKind: "push"` so notification libraries can warn when a scheduled summary is configured for browser push; use [replacement and silencing](https://github.com/JUVOJustin/web-push/tree/main/packages/web-push#replace-instead-of-stacking) instead. Thread IDs use `webpush:` followed by 1–128 letters, digits, underscores or hyphens. Keep subscription URLs and keys out of routing IDs and logs.

## State and delivery

| Operation | Device resolution | Chat state |
| --- | --- | --- |
| `bot.initialize()` | None in this adapter | The SDK connects the application's state adapter |
| `bot.getAdapter("webpush").send(subscription, notification)` | None | None |
| `bot.thread(id).post(...)` with text, Markdown or `webPushNotification` | One application callback | No history writes or state reads in the tested SDK path |

The tests exercise the real Chat SDK 4.48 and observe its memory state adapter. Other SDK features can access state. For example, a card containing a callback URL can cause the SDK to store callback metadata before dispatch. Use browser actions for this channel. The adapter does not provide inbound webhooks, conversation history, reactions, edits, file uploads or streaming. Unsupported operations fail explicitly. A webhook request returns 404.

For a preloaded subscription, `adapter.send(subscription, notification, options)` returns the [per-device result](https://github.com/JUVOJustin/web-push/tree/main/packages/web-push#handle-delivery) directly and needs no resolver. For thread posts, a failed delivery throws `WebPushDeliveryError` with a typed `result`. Invalid input or a missing registration can fail before sending. An accepted post uses a local correlation ID. It provides no evidence of reading. There are no automatic retries.

The application owns the browser permission prompt, service worker, recipient lookup, optional interaction callback and read signal. A single user can have several registrations. Resolve those in the application and send once per selected device.
