import {
  array,
  check,
  literal,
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
}

const kind = "@juvojustin/web-push/v1";
const validationOrigin = "https://example.invalid";
const invalidPathCharacters = /[\\\s]/u;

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

// Strip extra fields before encryption. A project may pass a row that also contains routing data.
const notificationSchema = object({
  title: text,
  body: optional(string()),
  id: optional(text),
  href: path,
  icon: path,
  badge: path,
  tag: optional(text),
  lang: optional(text),
  actions: optional(actions),
});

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

  return result.output satisfies PushNotification;
};

export const envelope = (notification: PushNotification) => ({
  kind,
  notification,
});

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- A worker shares events with other applications and payload versions.
export const readEnvelope = (input: unknown) => {
  const result = safeParse(messageSchema, input);

  return result.success ? result.output.notification : undefined;
};
