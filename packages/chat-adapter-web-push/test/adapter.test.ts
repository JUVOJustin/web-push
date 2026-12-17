import { Buffer } from "node:buffer";

import { createMemoryState } from "@chat-adapter/state-memory";
import { createPushSender, generateVapidKeys } from "@juvojustin/web-push";
import type { PushNotification } from "@juvojustin/web-push";
import { Chat, NotImplementedError } from "chat";
import { describe, expect, it } from "vitest";

import {
  createWebPushAdapter,
  webPushNotification,
  WebPushDeliveryError,
} from "../src/adapter.js";

const origin = "https://push.example.invalid";

const tokens = async function* tokens() {
  yield "Harvest";
};

const setup = async (status = 201) => {
  const vapid = {
    subject: "mailto:grower@example.invalid",
    ...(await generateVapidKeys()),
  };

  const browser = await generateVapidKeys();

  const registration = {
    endpoint: `${origin}/garden`,
    keys: {
      p256dh: browser.publicKey,
      auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
        "base64url"
      ),
    },
  };

  const requests: Request[] = [];
  const messages: PushNotification[] = [];
  const lookups: string[] = [];
  const accesses: string[] = [];

  const send = createPushSender({
    vapid,
    additionalOrigins: [origin],
    fetch: (request) => {
      requests.push(request);

      if (status === 0) {
        return Promise.reject(new Error("No response"));
      }

      return Promise.resolve(new Response(null, { status }));
    },
  });

  const webpush = createWebPushAdapter({
    title: "Garden",
    resolveSubscription: (id) => {
      lookups.push(id);

      return id === "orchard" ? registration : null;
    },
    send: (subscription, message, options) => {
      messages.push(message);

      return send(subscription, message, options);
    },
  });

  // Observe the real SDK adapter, including future state methods, without changing its behavior.
  const state = new Proxy(createMemoryState(), {
    get(target, key, receiver) {
      accesses.push(String(key));

      // oxlint-disable-next-line anti-slop/no-reflect-get -- Forward every state read to the real SDK object while counting access.
      return Reflect.get(target, key, receiver);
    },
  });

  const bot = new Chat({
    state,
    userName: "Garden",
    logger: "silent",
    adapters: { webpush },
  });

  await bot.initialize();
  const initialization = accesses.splice(0);

  return {
    bot,
    webpush,
    requests,
    messages,
    lookups,
    accesses,
    initialization,
    registration,
  };
};

describe("Chat SDK Web Push", () => {
  it("uses a supplied device without routing or chat history", async ({
    onTestFinished,
  }) => {
    const { bot, registration, lookups, requests, accesses, initialization } =
      await setup();

    onTestFinished(() => bot.shutdown());

    const result = await bot
      .getAdapter("webpush")
      .send(registration, { title: "Harvest" });

    expect(initialization).toContain("connect");
    expect(result).toStrictEqual({ outcome: "accepted", status: 201 });
    expect(requests).toHaveLength(1);
    expect(lookups).toHaveLength(0);
    expect(accesses).toHaveLength(0);
  });

  it("resolves one registration per text, Markdown or structured post without touching state", async ({
    onTestFinished,
  }) => {
    const { bot, webpush, requests, messages, lookups, accesses } =
      await setup();

    onTestFinished(() => bot.shutdown());
    const thread = bot.thread(webpush.encodeThreadId("orchard"));
    await thread.post("Harvest");
    await thread.post({ markdown: "**Ripe** fruit" });
    await thread.post(
      webPushNotification({
        id: "fruit-4",
        title: "Pears",
        href: "/pear",
        collapseKey: "pear_tree",
        count: 2,
        silent: true,
        actions: [{ title: "Open", action: "view" }],
      })
    );
    expect(lookups).toStrictEqual(["orchard", "orchard", "orchard"]);
    expect(requests).toHaveLength(3);
    expect(webpush.deliveryKind).toBe("push");
    expect(messages).toMatchObject([
      { title: "Garden", body: "Harvest" },
      { title: "Garden", body: "Ripe fruit" },
      {
        id: "fruit-4",
        title: "Pears",
        href: "/pear",
        collapseKey: "pear_tree",
        count: 2,
        silent: true,
        actions: [{ title: "Open", action: "view" }],
      },
    ]);
    expect(accesses).toHaveLength(0);
  });

  it("rejects streams before the SDK can post an uneditable placeholder", async ({
    onTestFinished,
  }) => {
    const { bot, lookups, requests } = await setup();
    onTestFinished(() => bot.shutdown());

    await expect(
      bot.thread("webpush:orchard").post(tokens())
    ).rejects.toBeInstanceOf(NotImplementedError);
    expect(lookups).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it.each([
    [410, "gone"],
    [403, "rejected"],
    [0, "unknown"],
  ] as const)(
    "reports %s once without creating a sent message",
    async (status, outcome) => {
      const { bot, requests } = await setup(status);

      try {
        const attempt = bot.thread("webpush:orchard").post("Harvest");
        await expect(attempt).rejects.toBeInstanceOf(WebPushDeliveryError);
        await expect(attempt).rejects.toMatchObject({ result: { outcome } });
        expect(requests).toHaveLength(1);
      } finally {
        await bot.shutdown();
      }
    }
  );

  it("rejects malformed or inactive destinations before sending", async ({
    onTestFinished,
  }) => {
    const { bot, webpush, registration, lookups, requests } = await setup();
    onTestFinished(() => bot.shutdown());
    expect(() => webpush.encodeThreadId(registration.endpoint)).toThrow(
      TypeError
    );
    expect(() => webpush.decodeThreadId("other:orchard")).toThrow(TypeError);
    await expect(bot.thread("webpush:disabled").post("Hello")).rejects.toThrow(
      "Unknown Web Push registration"
    );
    expect(lookups).toStrictEqual(["disabled"]);
    expect(requests).toHaveLength(0);
  });

  it("never claims to accept inbound events or to edit an accepted push", async ({
    onTestFinished,
  }) => {
    const { bot, requests } = await setup();
    onTestFinished(() => bot.shutdown());
    const response = await bot.webhooks.webpush(new Request(origin));
    const message = await bot.thread("webpush:orchard").post("Hello");
    expect(response.status).toBe(404);
    await expect(message.edit("Correction")).rejects.toBeInstanceOf(
      NotImplementedError
    );
    expect(requests).toHaveLength(1);
  });
});
