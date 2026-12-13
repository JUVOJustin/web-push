import { Buffer } from "node:buffer";

import { createMemoryState } from "@chat-adapter/state-memory";
import {
  createWebPushAdapter,
  webPushNotification,
} from "@juvojustin/chat-adapter-web-push";
import { createPushSender, generateVapidKeys } from "@juvojustin/web-push";
import { Chat } from "chat";

const origin = "https://push.example.invalid";
const browser = await generateVapidKeys();

const subscription = {
  endpoint: `${origin}/synthetic`,
  keys: {
    auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
      "base64url"
    ),
    p256dh: browser.publicKey,
  },
};

// Generate disposable keys only in this offline example. Keep a stable key pair in an application.
const send = createPushSender({
  vapid: {
    ...(await generateVapidKeys()),
    subject: "mailto:test@example.invalid",
  },
  additionalOrigins: [origin],
  fetch: (request) => {
    process.stdout.write(
      `Simulated push with ${request.headers.get("content-encoding")} encryption\n`
    );

    return Promise.resolve(new Response(null, { status: 201 }));
  },
});

const notification = {
  title: "Garden",
  body: "Your basil needs water",
  id: "plant-1",
  href: "/plants/basil",
};

const result = await send(subscription, notification);

process.stdout.write(`Direct result ${result.outcome}\n`);

const webpush = createWebPushAdapter({
  title: "Garden",
  send,
  resolveSubscription: (id) => (id === "herbs" ? subscription : null),
});

const chat = new Chat({
  userName: "Garden",
  adapters: { webpush },
  logger: "silent",
  state: createMemoryState(),
});

await chat.initialize();

try {
  const thread = chat.thread(webpush.encodeThreadId("herbs"));
  await thread.post(webPushNotification(notification));
  process.stdout.write("Chat SDK post accepted by local transport\n");
} finally {
  await chat.shutdown();
}
