import { Buffer } from "node:buffer";
import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";

import { decrypt } from "http_ece";
import { describe, expect, it } from "vitest";

import { readEnvelope } from "../src/notification.js";
import { createPushSender, generateVapidKeys } from "../src/server.js";

const vapidFormat =
  /^vapid t=(?<head>[^.]+)\.(?<payload>[^.]+)\.(?<signature>[^,]+), k=(?<key>.+)$/u;

const origin = "https://push.example.invalid";

const payloadForBrowser = async () => {
  const browser = createECDH("prime256v1");
  const authSecret = randomBytes(16);

  const keys = {
    auth: authSecret.toString("base64url"),
    p256dh: browser.generateKeys("base64url"),
  };

  const subscription = { keys, endpoint: `${origin}/fruit` };

  const vapid = {
    subject: "mailto:fruit@example.invalid",
    ...(await generateVapidKeys()),
  };

  const notification = {
    id: "fruit-23",
    title: "Greenhouse",
    body: "Fresh fruit 🍐",
    href: "/pear",
    lang: "en",
    collapseKey: "harvest",
    count: 3,
    silent: true,
    actions: [{ title: "View", action: "view", href: "/fruit" }],
  };

  const requests: Request[] = [];

  const send = createPushSender({
    vapid,
    additionalOrigins: [origin],
    fetch: (request) => {
      requests.push(request);

      return Promise.resolve(new Response(null, { status: 201 }));
    },
  });

  const row = { ...notification, extraField: "never-forward-this" };
  await send(subscription, row);
  await send(subscription, row);
  const [first, second] = requests;

  if (!first || !second) {
    throw new Error("Missing encrypted requests");
  }

  return { first, second, vapid, browser, authSecret, notification, row };
};

describe("Web Push wire format", () => {
  it("can be decrypted independently and uses fresh encryption for every send", async () => {
    const { first, second, browser, authSecret, notification, row } =
      await payloadForBrowser();

    const encrypted = Buffer.from(await first.arrayBuffer());
    expect({
      containsId: encrypted.toString().includes(notification.id),
      fits: encrypted.byteLength <= 4096,
      topic: first.headers.get("topic"),
      differs: encrypted.equals(Buffer.from(await second.arrayBuffer())),
    }).toStrictEqual({
      containsId: false,
      fits: true,
      topic: notification.collapseKey,
      differs: false,
    });

    const plaintext = decrypt(encrypted, {
      version: "aes128gcm",
      privateKey: browser,
      authSecret,
    });

    expect(plaintext.toString()).not.toContain(row.extraField);
    expect(readEnvelope(JSON.parse(plaintext.toString()))).toStrictEqual({
      ...notification,
      tag: notification.collapseKey,
    });
  });

  it("uses a verifiable ES256 token scoped to the endpoint origin", async () => {
    const { first, vapid } = await payloadForBrowser();

    const { head, payload, signature, key } =
      vapidFormat.exec(first.headers.get("authorization") ?? "")?.groups ?? {};

    if (!(head && payload && signature && key)) {
      throw new Error("Invalid VAPID authorization format");
    }

    expect(key).toBe(vapid.publicKey);
    const raw = Buffer.from(key, "base64url");

    const verifier = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: raw.subarray(1, 33).toString("base64url"),
        y: raw.subarray(33).toString("base64url"),
      },
    });

    expect(
      verify(
        "sha256",
        Buffer.from(`${head}.${payload}`),
        { key: verifier, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url")
      )
    ).toBeTruthy();
    expect(
      JSON.parse(Buffer.from(payload, "base64url").toString())
    ).toMatchObject({ aud: origin, sub: vapid.subject });
  });
});
