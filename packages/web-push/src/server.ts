import { encryptNotification, vapidHeaders } from "@block65/webcrypto-web-push";

import {
  collapseKeyPattern,
  envelope,
  parseNotification,
} from "./notification.js";
import type { PushNotification } from "./notification.js";
import { decodeKey, subscriptionData, toBase64Url } from "./subscription.js";
import type { WebPushSubscription } from "./subscription.js";

export type { PushNotification, PushAction } from "./notification.js";

export { parseNotification } from "./notification.js";

export type { WebPushSubscription } from "./subscription.js";

export interface VapidCredentials {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface SenderConfig {
  vapid: VapidCredentials;
  /** Additional trusted HTTPS origins, supplied only by the server operator. */
  additionalOrigins?: readonly string[];
  timeoutMs?: number;
  fetch?: (request: Request) => Promise<Response>;
}

export interface SendOptions {
  /** Time to live at the push service in seconds. Zero requests immediate delivery only. */
  ttl?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
  /**
   * Replaces a pending message with the same topic for this subscription.
   * A notification's collapseKey sets the same key when this is omitted.
   */
  topic?: string;
  signal?: AbortSignal;
}

export type PushResult =
  | { outcome: "accepted"; status: number }
  | { outcome: "expired"; expirationTime: number }
  | { outcome: "gone"; status: 404 | 410 }
  | { outcome: "rejected"; status: number; retryAfter: string | null }
  | { outcome: "unknown"; reason: "timeout" | "aborted" | "network" };

export type PushSender = (
  subscription: WebPushSubscription,
  notification: PushNotification,
  options?: SendOptions
) => Promise<PushResult>;

export const generateVapidKeys = async () => {
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );

  const { d } = await crypto.subtle.exportKey("jwk", keys.privateKey);
  const bytes = await crypto.subtle.exportKey("raw", keys.publicKey);

  if (!d) {
    throw new Error("Cannot export private VAPID key");
  }

  return { publicKey: toBase64Url(new Uint8Array(bytes)), privateKey: d };
};

// Chromium builds without Google's API keys, such as Vivaldi, subscribe through jmt17.google.com.
const knownPushService = ({ hostname, port }: URL) =>
  !port &&
  (hostname === "fcm.googleapis.com" ||
    hostname === "jmt17.google.com" ||
    hostname === "updates.push.services.mozilla.com" ||
    hostname.endsWith(".push.apple.com") ||
    hostname.endsWith(".notify.windows.com"));

export const parseSubscription = (
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Validate untrusted browser JSON before persisting a subscription.
  input: unknown,
  additionalOrigins: readonly string[] = []
) => {
  const subscription = subscriptionData(input);
  const url = new URL(subscription.endpoint);

  if (!knownPushService(url) && !additionalOrigins.includes(url.origin)) {
    throw new TypeError("Untrusted push service origin");
  }

  return subscription;
};

const subjectPattern = /^(?:mailto:[^@\s]+@[^@\s]+|https:\/\/[^\s]+)$/u;

const validateConfig = (
  { publicKey, privateKey, subject }: VapidCredentials,
  timeout: number
) => {
  if (!Number.isInteger(timeout) || timeout <= 0 || timeout > 2_147_483_647) {
    throw new RangeError("Invalid push timeout");
  }

  if (!subjectPattern.test(subject) || !URL.canParse(subject)) {
    throw new TypeError("Provide a mailto or HTTPS contact for VAPID");
  }

  decodeKey(publicKey, 65);
  decodeKey(privateKey, 32);

  return { publicKey, privateKey, subject };
};

const urgencies = new Set(["very-low", "low", "normal", "high"]);

const deliveryHeaders = ({
  ttl = 300,
  urgency = "normal",
  topic,
}: SendOptions) => {
  if (!Number.isSafeInteger(ttl) || ttl < 0 || ttl > 2_147_483_648) {
    throw new RangeError("Invalid push TTL in seconds");
  }

  if (!urgencies.has(urgency)) {
    throw new TypeError("Invalid push urgency");
  }

  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Content-Encoding": "aes128gcm",
    TTL: String(ttl),
    Urgency: urgency,
  });

  if (topic !== undefined) {
    if (!collapseKeyPattern.test(topic)) {
      throw new TypeError("Expected 1 to 32 base64url characters in Topic");
    }

    headers.set("Topic", topic);
  }

  return headers;
};

const classify: (response: Response) => PushResult = (response) => {
  const { status } = response;

  if (response.ok) {
    return { outcome: "accepted", status };
  }

  if (status === 404 || status === 410) {
    return { outcome: "gone", status };
  }

  return {
    outcome: "rejected",
    status,
    retryAfter: response.headers.get("Retry-After"),
  };
};

const transmit: (
  send: NonNullable<SenderConfig["fetch"]>,
  request: Request
) => Promise<PushResult> = async (send, request) => {
  try {
    const response = await send(request);

    // Keep an observed HTTP result even if the response stream fails during cleanup.
    if (response.body) {
      await Promise.allSettled([response.body.cancel()]);
    }

    return classify(response);
  } catch {
    if (request.signal.aborted) {
      return {
        outcome: "unknown",
        reason:
          request.signal.reason?.name === "TimeoutError"
            ? "timeout"
            : "aborted",
      };
    }

    // A transport failure may happen after acceptance. Never replay a POST here.
    return { outcome: "unknown", reason: "network" };
  }
};

export const createPushSender = ({
  vapid,
  additionalOrigins = [],
  timeoutMs = 10_000,
  fetch: send = (request) => fetch(request),
}: SenderConfig) => {
  const credentials = validateConfig(vapid, timeoutMs);
  const origins = [...additionalOrigins];

  const deliver: PushSender = async (target, notification, options = {}) => {
    const subscription = parseSubscription(target, origins);
    const { expirationTime } = subscription;

    if (expirationTime !== null && expirationTime <= Date.now()) {
      return { outcome: "expired", expirationTime };
    }

    const parsed = parseNotification(notification);
    const { topic, ttl, urgency } = options;

    if (
      topic !== undefined &&
      parsed.collapseKey !== undefined &&
      topic !== parsed.collapseKey
    ) {
      throw new TypeError("Topic must match the collapse key");
    }

    const headers = deliveryHeaders({
      ttl,
      urgency,
      topic: topic === undefined ? parsed.collapseKey : topic,
    });

    const payload = new TextEncoder().encode(JSON.stringify(envelope(parsed)));

    if (payload.byteLength > 3993) {
      throw new RangeError("Web Push payload exceeds 3993 UTF-8 bytes");
    }

    const { signal } = options;
    signal?.throwIfAborted();

    const [body, vapidAuth] = await Promise.all([
      encryptNotification(subscription, payload),
      vapidHeaders(subscription, credentials),
    ]);

    headers.set("Authorization", vapidAuth.headers.authorization);
    signal?.throwIfAborted();
    const deadline = AbortSignal.timeout(timeoutMs);

    const request = new Request(subscription.endpoint, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      credentials: "omit",
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });

    return transmit(send, request);
  };

  return deliver;
};
