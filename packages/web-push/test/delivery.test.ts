import { Buffer } from "node:buffer";

import { describe, expect, it } from "vitest";

import { supportsWebPush } from "../src/browser.js";
import {
  createPushSender,
  generateVapidKeys,
  parseSubscription,
  parseNotification,
} from "../src/server.js";

const origin = "https://push.example.invalid";
const message = { title: "Garden", body: "The first tomato is ready 🍅" };

const setup = async () => {
  const browser = await generateVapidKeys();

  const subscription = {
    endpoint: `${origin}/garden`,
    keys: {
      p256dh: browser.publicKey,
      auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString(
        "base64url"
      ),
    },
  };

  const vapid = {
    subject: "mailto:grower@example.invalid",
    ...(await generateVapidKeys()),
  };

  return { subscription, vapid, additionalOrigins: [origin] };
};

describe("Web Push delivery", () => {
  it("a push is one request per subscription even when the outcome is uncertain", async () => {
    const config = await setup();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);

        return Promise.reject(new TypeError("Connection closed"));
      },
    });

    await expect(send(config.subscription, message)).resolves.toStrictEqual({
      outcome: "unknown",
      reason: "network",
    });
    expect(requests).toHaveLength(1);
  });

  it("reports cancellation after dispatch without silently repeating a request", async () => {
    const config = await setup();
    const controller = new AbortController();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);
        controller.abort();

        return Promise.reject(request.signal.reason);
      },
    });

    const result = await send(config.subscription, message, {
      signal: controller.signal,
    });

    expect(requests).toHaveLength(1);
    expect(result).toStrictEqual({ outcome: "unknown", reason: "aborted" });
  });

  it.each([
    [201, "accepted"],
    [202, "accepted"],
    [404, "gone"],
    [410, "gone"],
    [401, "rejected"],
    [403, "rejected"],
    [307, "rejected"],
    [413, "rejected"],
    [429, "rejected"],
    [503, "rejected"],
  ] as const)(
    "maps HTTP %s to %s without following redirects",
    async (status, outcome) => {
      const config = await setup();
      const requests: Request[] = [];

      const send = createPushSender({
        ...config,
        fetch: (request) => {
          requests.push(request);

          return Promise.resolve(
            new Response(null, {
              status,
              headers: {
                "Retry-After": "60",
                Location: "https://other.invalid/private",
              },
            })
          );
        },
      });

      const result = await send(config.subscription, message, {
        ttl: 0,
        topic: "garden_1",
        urgency: "very-low",
      });

      const expected =
        outcome === "rejected"
          ? { outcome, status, retryAfter: "60" }
          : { outcome, status };

      expect(result).toStrictEqual(expected);
      expect(requests).toHaveLength(1);
      const [request] = requests;
      expect(request).toMatchObject({
        url: config.subscription.endpoint,
        method: "POST",
        redirect: "manual",
      });
      expect(Object.fromEntries(request?.headers ?? [])).toMatchObject({
        ttl: "0",
        topic: "garden_1",
        urgency: "very-low",
        "content-encoding": "aes128gcm",
      });
      expect(request?.headers.get("authorization")).toMatch(/^vapid t=/u);
    }
  );

  it("uses one collapse key for the Topic header and tag while the count stays in the envelope", async () => {
    const config = await setup();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);

        return Promise.resolve(new Response(null, { status: 201 }));
      },
    });

    await expect(
      send(config.subscription, {
        ...message,
        href: "/gardens/mint",
        collapseKey: "garden_mint",
        count: 3,
        silent: true,
      })
    ).resolves.toStrictEqual({ outcome: "accepted", status: 201 });
    await expect(
      send(
        config.subscription,
        { ...message, collapseKey: "garden_mint" },
        { topic: "garden_mint" }
      )
    ).resolves.toStrictEqual({ outcome: "accepted", status: 201 });
    expect(
      requests.map((request) => request.headers.get("topic"))
    ).toStrictEqual(["garden_mint", "garden_mint"]);
    expect(
      parseNotification({ ...message, collapseKey: "garden_mint" })
    ).toMatchObject({ collapseKey: "garden_mint", count: 1 });
  });

  it("reads inherited delivery options for immediate delivery", async () => {
    class Immediate {
      readonly values = { ttl: 0, urgency: "high", topic: "fixture" } as const;
      get ttl() {
        return this.values.ttl;
      }
      get urgency() {
        return this.values.urgency;
      }
      get topic() {
        return this.values.topic;
      }
    }

    const config = await setup();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);

        return Promise.resolve(new Response(null, { status: 201 }));
      },
    });

    await send(config.subscription, message, new Immediate());
    const headers = requests[0]?.headers;
    expect([
      headers?.get("ttl"),
      headers?.get("urgency"),
      headers?.get("topic"),
    ]).toStrictEqual(["0", "high", "fixture"]);
  });

  it("rejects a conflicting topic and leaves messages without a collapse key unchanged", async () => {
    const config = await setup();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);

        return Promise.resolve(new Response(null, { status: 201 }));
      },
    });

    await expect(
      send(
        config.subscription,
        { ...message, collapseKey: "garden_mint" },
        { topic: "garden_other" }
      )
    ).rejects.toThrow("Topic");
    await expect(send(config.subscription, message)).resolves.toStrictEqual({
      outcome: "accepted",
      status: 201,
    });
    expect(requests[0]?.headers.get("topic")).toBeNull();
  });

  it("validates the target, message and TTL before any HTTP request", async () => {
    const config = await setup();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);

        return Promise.resolve(new Response(null, { status: 201 }));
      },
    });

    await expect(
      send(
        { ...config.subscription, endpoint: "https://other.invalid/device" },
        message
      )
    ).rejects.toThrow("Untrusted");
    await expect(
      send(config.subscription, { ...message, body: "🍅".repeat(1000) })
    ).rejects.toThrow("3993");
    await expect(
      send(config.subscription, message, { ttl: -1 })
    ).rejects.toThrow("TTL");
    await expect(
      send(config.subscription, message, { topic: "bad topic" })
    ).rejects.toThrow("Topic");
    expect(requests).toHaveLength(0);
  });

  it("skips an expired registration or a cancelled operation", async () => {
    const config = await setup();
    const requests: Request[] = [];

    const send = createPushSender({
      ...config,
      fetch: (request) => {
        requests.push(request);

        return Promise.resolve(new Response(null, { status: 201 }));
      },
    });

    const expired = { ...config.subscription, expirationTime: 1 };
    await expect(send(expired, message)).resolves.toStrictEqual({
      outcome: "expired",
      expirationTime: 1,
    });
    await expect(
      send(config.subscription, message, { signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(requests).toHaveLength(0);
  });

  it("only operator-approved HTTPS origins can receive subscription data", async () => {
    const { subscription } = await setup();

    for (const endpoint of [
      "http://localhost/device",
      "https://127.0.0.1/device",
      "https://fcm.googleapis.com.attacker.invalid/a",
      "https://fcm.googleapis.com@attacker.invalid/a",
      "https://x.notify.windows.com:9443/a",
      "https://user@web.push.apple.com/a",
      "https://fcm.googleapis.com/a#secret",
      "https://untrusted.invalid/path",
      "https://notpush.apple.com/path",
      "https://jmt17.google.com.attacker.invalid/a",
      "https://jmt18.google.com/a",
      "https://jmt17.google.com:8443/a",
      "https://fcm.googleapis.com/",
    ]) {
      expect(() => parseSubscription({ ...subscription, endpoint })).toThrow(
        TypeError
      );
    }

    for (const host of [
      "fcm.googleapis.com",
      "jmt17.google.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
      "wns.notify.windows.com",
    ]) {
      const endpoint = `https://${host}/example`;
      expect(parseSubscription({ ...subscription, endpoint })).toStrictEqual({
        ...subscription,
        endpoint,
        expirationTime: null,
      });
    }

    expect(() =>
      parseSubscription(
        { ...subscription, keys: { ...subscription.keys, auth: "abc" } },
        [origin]
      )
    ).toThrow(TypeError);
  });

  it("rejects foreign navigation, non-text fields and ambiguous actions", () => {
    for (const href of [
      "//other.invalid",
      "https://other.invalid",
      "/\\other.invalid",
      "data:text/plain,unknown",
      "/\n/other.invalid",
    ]) {
      expect(() => parseNotification({ ...message, href })).toThrow(TypeError);
      expect(() =>
        parseNotification({
          ...message,
          actions: [{ title: "Open", action: "go", href }],
        })
      ).toThrow(TypeError);
    }

    expect(() => parseNotification({ ...message, body: 45 })).toThrow(
      TypeError
    );
    const action = { action: "go", title: "View" };
    expect(() =>
      parseNotification({ ...message, actions: [action, action] })
    ).toThrow(TypeError);
  });

  it("validates collapse keys, counts and silent flags", () => {
    const invalid = [
      ...["", "bad key", "a".repeat(33), "ä"].map((collapseKey) => ({
        ...message,
        collapseKey,
      })),
      { ...message, collapseKey: "garden", tag: "other" },
      { ...message, count: 2 },
      { ...message, silent: "false" },
      { ...message, collapseKey: "garden", count: 0 },
      { ...message, collapseKey: "garden", count: 1.5 },
    ];

    for (const input of invalid) {
      expect(() => parseNotification(input)).toThrow(TypeError);
    }

    expect(
      parseNotification({
        ...message,
        collapseKey: "garden",
        tag: "garden",
        count: 2,
        silent: true,
      })
    ).toMatchObject({
      collapseKey: "garden",
      tag: "garden",
      count: 2,
      silent: true,
    });
  });

  it("can load browser utilities during server rendering", () => {
    expect(supportsWebPush()).toBeFalsy();
  });
});
