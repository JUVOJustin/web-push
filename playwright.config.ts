import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./browser-test",
  globalTimeout: 45_000,
  workers: 1,
  use: {
    // The headless shell always denies notifications. Keep them inside full Chromium.
    channel: "chromium",
    launchOptions: {
      args: [
        "--disable-features=NativeNotifications",
        "--host-resolver-rules=MAP * ~NOTFOUND",
      ],
    },
  },
});
