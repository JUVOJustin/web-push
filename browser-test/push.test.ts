import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { build } from "esbuild";

import { envelope } from "../packages/web-push/dist/notification.js";
import { generateVapidKeys } from "../packages/web-push/dist/server.js";

declare const webPush: typeof import("../packages/web-push/dist/browser.js");

const origin = "https://browser.invalid";

const bundle = async (entry: string, globalName?: string) => {
  const { outputFiles } = await build({
    entryPoints: [entry],
    platform: "browser",
    bundle: true,
    globalName,
    write: false,
  });

  const [file] = outputFiles;

  if (!file) {
    throw new Error("Missing browser bundle");
  }

  return file.text;
};

const setup = async (page: Page, granted: boolean) => {
  const context = page.context();
  await context.grantPermissions(granted ? ["notifications"] : [], { origin });
  const worker = await bundle("browser-test/worker.ts");
  await context.route("**/*", async (route) => {
    const url = route.request().url();

    if (url === `${origin}/`) {
      await route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Fixture</title>",
      });
    } else if (url === `${origin}/sw.js`) {
      await route.fulfill({ contentType: "text/javascript", body: worker });
    } else {
      await route.abort();
    }
  });
  await page.goto(`${origin}/`);
  await page.addScriptTag({
    content: await bundle("packages/web-push/dist/browser.js", "webPush"),
  });
  const session = await context.newCDPSession(page);
  const pending = Promise.withResolvers<string>();
  session.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    const current = registrations.find(
      (row) => row.scopeURL === `${origin}/` && !row.isDeleted
    );

    if (current) {
      pending.resolve(current.registrationId);
    }
  });
  await session.send("ServiceWorker.enable");
  await page.evaluate(async () => {
    navigator.serviceWorker.addEventListener("message", (event) => {
      document.title = event.data;
    });
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  const registrationId = await pending.promise;

  return async (data: string) => {
    await session.send("ServiceWorker.deliverPushMessage", {
      registrationId,
      origin,
      data,
    });
  };
};

test("a denied browser stays unsubscribed", async ({ page }) => {
  await setup(page, false);
  expect(await page.evaluate(() => Notification.permission)).toBe("denied");
  const { publicKey } = await generateVapidKeys();

  const result = await page.evaluate(async (key) => {
    const registration = await navigator.serviceWorker.ready;
    const supported = webPush.supportsWebPush();
    const current = await webPush.currentSubscription(registration);
    const removed = await webPush.unsubscribePush(registration);

    try {
      await webPush.subscribePush(registration, key);
    } catch (error) {
      if (error instanceof DOMException) {
        return { supported, current, removed, error: error.name };
      }

      throw error;
    }

    throw new Error("Subscribed without permission");
  }, publicKey);

  expect(result).toEqual({
    supported: true,
    current: null,
    removed: null,
    error: "NotAllowedError",
  });
});

test("Chromium shows a synthetic push and reports explicit interactions", async ({
  page,
}) => {
  const deliver = await setup(page, true);

  const notification = {
    title: "Garden",
    body: "Your basil needs water",
    actions: [{ action: "view", title: "View" }],
    id: "plant-1",
    tag: "fixture",
    silent: true,
  };

  await deliver(JSON.stringify(envelope(notification)));
  await expect(page).toHaveTitle("shown");

  const displayed = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const results = await registration.getNotifications();

    return results.map((item) => ({
      title: item.title,
      body: item.body,
      actions: "actions" in item ? item.actions : [],
      tag: item.tag,
      silent: item.silent,
    }));
  });

  expect(displayed).toMatchObject([
    {
      title: notification.title,
      body: notification.body,
      actions: notification.actions,
      tag: "fixture",
      silent: true,
    },
  ]);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage("close");
  });
  await expect(page).toHaveTitle("close plant-1");
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage("click");
  });
  await expect(page).toHaveTitle("click plant-1 view");

  const remaining = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const results = await registration.getNotifications();

    return results.length;
  });

  expect(remaining).toBe(0);
});

test("a collapse key replaces the card and renders the newest count and destination", async ({
  page,
}) => {
  const deliver = await setup(page, true);

  await deliver(
    JSON.stringify(
      envelope({
        id: "plant-1",
        title: "Garden",
        actions: [{ action: "view", title: "View", href: "/first" }],
        body: "First reply",
        href: "/plants/basil",
        collapseKey: "fixture",
      })
    )
  );
  await expect.poll(() => page.title()).toBe("shown");
  expect(
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      const [item] = await registration.getNotifications();

      return item && "renotify" in item && item.renotify;
    })
  ).toBe(true);

  await deliver(
    JSON.stringify(
      envelope({
        id: "plant-3",
        title: "Garden",
        actions: [{ action: "view", title: "View", href: "/third" }],
        body: "Third reply",
        href: "/plants/mint",
        collapseKey: "fixture",
        count: 3,
        silent: true,
      })
    )
  );
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const results = await registration.getNotifications();

        return results.map((item) => ({
          title: item.title,
          body: item.body,
          tag: item.tag,
          silent: item.silent,
          renotify: "renotify" in item && item.renotify,
          actionHref: item.data?.notification?.actions[0]?.href,
          href: item.data?.notification?.href,
          count: item.data?.notification?.count,
        }));
      })
    )
    .toStrictEqual([
      {
        title: "Garden (3)",
        body: "Third reply",
        tag: "fixture",
        silent: true,
        renotify: false,
        actionHref: "/third",
        href: "/plants/mint",
        count: 3,
      },
    ]);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage("click");
  });
  await expect(page).toHaveTitle("click plant-3 view");
});

test("the app can handle other senders in the same service worker", async ({
  page,
}) => {
  const deliver = await setup(page, true);
  await deliver(JSON.stringify({ title: "Another sender" }));
  await expect(page).toHaveTitle("unhandled");
});

test("the worker ignores a push carrying a cross-origin action", async ({
  page,
}) => {
  const deliver = await setup(page, true);
  await deliver(
    JSON.stringify(
      envelope({
        title: "Garden",
        actions: [{ action: "view", title: "View", href: "//other.invalid/" }],
      })
    )
  );
  await expect(page).toHaveTitle("unhandled");
});
