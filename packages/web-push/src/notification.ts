import {
  array,
  boolean,
  check,
  literal,
  number,
  object,
  optional,
  pipe,
  safeParse,
  string,
} from "valibot";

export interface PushAction {
  action: string;
  title: string;
  /** A root-relative URL. Defaults to the notification's destination. */
  href?: string;
}

export interface PushNotification {
  title: string;
  body?: string;
  /** Opaque application reference for optional interaction feedback. */
  id?: string;
  href?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  lang?: string;
  actions?: readonly PushAction[];
  /**
   * Replaces pending and visible notifications with this key. The sender uses the same
   * 1–32 character base64url key as the Topic header, and the service worker uses it as the tag.
   * The push service can read Topic. Use an opaque, app-scoped key without personal data.
   */
  collapseKey?: string;
  /** Number of events represented by the newest card. Requires collapseKey and defaults to 1. */
  count?: number;
  /** Show the card without sound or vibration. */
  silent?: boolean;
}

const kind = "@juvojustin/web-push/v1";
const validationOrigin = "https://example.invalid";
const invalidPathCharacters = /[\\\s]/u;
export const collapseKeyPattern = /^[A-Za-z0-9_-]{1,32}$/u;

const text = pipe(
  string(),
  check((value) => value.trim().length > 0)
);

const path = optional(
  pipe(
    string(),
    check(
      (value) =>
        value.startsWith("/") &&
        !value.startsWith("//") &&
        !invalidPathCharacters.test(value) &&
        new URL(value, validationOrigin).origin === validationOrigin
    )
  )
);

const actions = pipe(
  array(object({ action: text, title: text, href: path })),
  check(
    (items) => new Set(items.map((item) => item.action)).size === items.length
  )
);

const countSchema = pipe(
  number(),
  check((value) => Number.isSafeInteger(value) && value >= 1)
);

// Strip extra fields before encryption. A project may pass a row that also contains routing data.
const notificationSchema = pipe(
  object({
    title: text,
    body: optional(string()),
    id: optional(text),
    href: path,
    icon: path,
    badge: path,
    tag: optional(text),
    lang: optional(text),
    actions: optional(actions),
    collapseKey: optional(
      pipe(
        string(),
        check((value) => collapseKeyPattern.test(value))
      )
    ),
    count: optional(countSchema),
    silent: optional(boolean()),
  }),
  check(({ collapseKey, tag, count }) =>
    count === undefined
      ? tag === undefined || collapseKey === undefined || tag === collapseKey
      : collapseKey !== undefined && (tag === undefined || tag === collapseKey)
  )
);

const messageSchema = object({
  kind: literal(kind),
  notification: notificationSchema,
});

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Chat SDK passes arbitrary object data at this boundary.
export const parseNotification = (input: unknown) => {
  const result = safeParse(notificationSchema, input);

  if (!result.success) {
    throw new TypeError(
      "Invalid notification fields, action names or root-relative URLs"
    );
  }

  const notification = result.output;

  return (
    notification.collapseKey !== undefined && notification.count === undefined
      ? { ...notification, count: 1 }
      : notification
  ) satisfies PushNotification;
};

export const envelope = (notification: PushNotification) => ({
  kind,
  // Earlier v1 workers only recognize tag.
  notification:
    notification.collapseKey === undefined
      ? notification
      : { ...notification, tag: notification.collapseKey },
});

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A worker shares events with other applications and payload versions.
export const readEnvelope = (input: unknown) => {
  const result = safeParse(messageSchema, input);

  return result.success ? result.output.notification : undefined;
};
