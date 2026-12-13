import {
  check,
  nullable,
  number,
  object,
  optional,
  pipe,
  safeParse,
  string,
} from "valibot";

export interface WebPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: { auth: string; p256dh: string };
}

const base64url = /^[A-Za-z0-9_-]+$/u;

export const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

export const decodeKey = (value: string, length: number) => {
  if (value.length !== Math.ceil((length * 4) / 3) || !base64url.test(value)) {
    throw new TypeError("Invalid base64url key");
  }

  const decoded = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(decoded, (char) => char.codePointAt(0) ?? 0);

  if (toBase64Url(bytes) !== value || (length === 65 && bytes[0] !== 4)) {
    throw new TypeError("Invalid push key encoding");
  }

  return bytes;
};

const invalidEndpoint = /[\\#\s]/u;

const validEndpoint = (endpoint: string) => {
  if (
    endpoint.length > 4096 ||
    !endpoint.startsWith("https://") ||
    invalidEndpoint.test(endpoint)
  ) {
    return false;
  }

  try {
    const url = new URL(endpoint);

    return (
      !url.username &&
      !url.password &&
      url.pathname !== "/" &&
      url.href === endpoint
    );
  } catch {
    return false;
  }
};

const subscriptionSchema = object({
  endpoint: pipe(string(), check(validEndpoint)),
  expirationTime: optional(
    nullable(
      pipe(
        number(),
        check((time) => time >= 0 && time <= Number.MAX_SAFE_INTEGER)
      )
    ),
    null
  ),
  keys: object({ auth: string(), p256dh: string() }),
});

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Browser subscription JSON crosses the application boundary.
export const subscriptionData = (input: unknown) => {
  const result = safeParse(subscriptionSchema, input);

  if (!result.success) {
    throw new TypeError("Invalid browser push subscription");
  }

  const { keys } = result.output;
  decodeKey(keys.auth, 16);
  decodeKey(keys.p256dh, 65);

  return result.output satisfies WebPushSubscription;
};
