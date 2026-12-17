import { parseNotification } from "@juvojustin/web-push";
import type {
  PushNotification,
  PushResult,
  PushSender,
  WebPushSubscription,
} from "@juvojustin/web-push";
import { markdownToPlainText, NotImplementedError, toPlainText } from "chat";
import type { Adapter, AdapterPostableMessage, PostableObject } from "chat";

export interface WebPushAdapterOptions {
  send: PushSender;
  /** Default title for ordinary Chat SDK messages. */
  title: string;
  /** Called once for a routed post. Direct sends do not require a resolver. */
  resolveSubscription?: (
    id: string
  ) => WebPushSubscription | null | Promise<WebPushSubscription | null>;
}

type Failure = Exclude<PushResult, { outcome: "accepted" }>;

type Acceptance = Extract<PushResult, { outcome: "accepted" }>;

export class WebPushDeliveryError extends Error {
  readonly result: Failure;

  constructor(result: Failure) {
    super(`Web Push delivery ${result.outcome}`);
    this.name = "WebPushDeliveryError";
    this.result = result;
  }
}

const name = "webpush";
const prefix = "webpush:";
const kind = "webpush.notification";
const idPattern = /^[A-Za-z0-9_-]{1,128}$/u;

const encodeThreadId = (id: string) => {
  if (!idPattern.test(id)) {
    throw new TypeError("Use an opaque Web Push registration ID");
  }

  return prefix + id;
};

const decodeThreadId = (threadId: string) => {
  const id = threadId.slice(prefix.length);

  if (!threadId.startsWith(prefix) || !idPattern.test(id)) {
    throw new TypeError("Invalid Web Push thread ID");
  }

  return id;
};

const unsupported = () => {
  throw new NotImplementedError(
    "Web Push supports outbound notifications only"
  );
};

const bodyText = (message: AdapterPostableMessage) => {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Chat SDK defines a union of raw strings and structured posts.
  if (typeof message === "string") {
    return message;
  }

  if (
    ("files" in message && message.files?.length) ||
    ("attachments" in message && message.attachments?.length)
  ) {
    throw new NotImplementedError("Web Push cannot deliver attachments");
  }

  if ("raw" in message) {
    return message.raw;
  }

  if ("markdown" in message) {
    return markdownToPlainText(message.markdown);
  }

  if ("ast" in message) {
    return toPlainText(message.ast);
  }

  if ("fallbackText" in message && message.fallbackText) {
    return message.fallbackText;
  }

  throw new NotImplementedError(
    "Provide fallback text for a card or send a push notification"
  );
};

export const webPushNotification: (
  input: PushNotification
) => PostableObject<PushNotification> = (input) => {
  const notification = parseNotification(input);

  return {
    $$typeof: Symbol.for("chat.postable"),
    kind,
    getFallbackText: () =>
      [notification.title, notification.body].filter(Boolean).join("\n"),
    getPostData: () => notification,
    isSupported: (adapter: Adapter) =>
      adapter.name === name && Boolean(adapter.postObject),
    onPosted: () => {
      /* An accepted push has no editable message handle. */
    },
  } satisfies PostableObject<PushNotification>;
};

export interface WebPushAdapter extends Adapter<string, Acceptance> {
  readonly name: "webpush";
  /** Lets notification libraries recognize a push channel and warn about scheduled summaries. */
  readonly deliveryKind: "push";
  readonly send: PushSender;
  readonly postObject: NonNullable<Adapter<string, Acceptance>["postObject"]>;
}

export const createWebPushAdapter: (
  options: WebPushAdapterOptions
) => WebPushAdapter = ({ send, title, resolveSubscription }) => {
  if (!title.trim()) {
    throw new TypeError("Provide a notification title");
  }

  const route = async (threadId: string, notification: PushNotification) => {
    const target = decodeThreadId(threadId);

    if (!resolveSubscription) {
      throw new Error(
        "Provide resolveSubscription to post by ID or send directly to a subscription"
      );
    }

    const subscription = await resolveSubscription(target);

    if (!subscription) {
      throw new Error("Unknown Web Push registration");
    }

    // Local correlation only. Push services do not provide a portable message ID.
    const id = crypto.randomUUID();

    const result = await send(subscription, {
      ...notification,
      id: notification.id ?? id,
    });

    if (result.outcome !== "accepted") {
      throw new WebPushDeliveryError(result);
    }

    return { id, threadId, raw: result };
  };

  return {
    name,
    deliveryKind: "push",
    userName: title,
    persistThreadHistory: false,
    send,
    encodeThreadId,
    decodeThreadId,
    channelIdFromThreadId: (threadId: string) =>
      encodeThreadId(decodeThreadId(threadId)),
    initialize: () => Promise.resolve(),
    handleWebhook: () => Promise.resolve(new Response(null, { status: 404 })),
    postMessage: (threadId: string, message: AdapterPostableMessage) =>
      route(threadId, { title, body: bodyText(message) }),
    postObject: (threadId, objectKind, data) => {
      if (objectKind !== kind) {
        return unsupported();
      }

      return route(threadId, parseNotification(data));
    },
    renderFormatted: toPlainText,
    addReaction: unsupported,
    removeReaction: unsupported,
    deleteMessage: unsupported,
    editMessage: unsupported,
    fetchMessages: unsupported,
    fetchThread: unsupported,
    parseMessage: unsupported,
    startTyping: unsupported,
    // Override the SDK fallback, which would send a placeholder before attempting an edit.
    stream: unsupported,
  } satisfies WebPushAdapter;
};
