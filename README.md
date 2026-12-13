# Web Push

Send a browser notification from Node.js or a Worker. Display it in an existing service worker. Applications that already use Chat SDK can register the same sender alongside their other adapters.

| Package | Use it for | Runtime dependencies |
| --- | --- | --- |
| [`@juvojustin/web-push`](packages/web-push) | Browser subscription, server delivery, notification display and interaction events | Web Crypto, Fetch, `@block65/webcrypto-web-push` and Valibot |
| [`@juvojustin/chat-adapter-web-push`](packages/chat-adapter-web-push) | Outbound posts from a Chat SDK instance | The first package and the application's `chat` peer |

Both are ESM packages with TypeScript declarations. The code here is a **pre-release preview**. Use the local build until a version is available on npm.

## Run without an account or push provider

Use Node.js 24 and the pnpm version pinned in `package.json`. The [offline example](packages/chat-adapter-web-push/examples/local.mjs) generates temporary keys, encrypts two messages and intercepts both requests locally.

```sh
pnpm install --frozen-lockfile
pnpm run demo
```

## Try the archives in a separate project

Run `pnpm run pack:check` and copy the archives from `artifacts/` to your test project. For a standalone install, run `pnpm add ./juvojustin-web-push-0.1.0.tgz`.

To try the adapter before the first registry release, map its dependency to your local archive in the test project's `pnpm-workspace.yaml`.

```yaml
overrides:
  "@juvojustin/web-push": "file:./juvojustin-web-push-0.1.0.tgz"
```

Then run `pnpm add ./juvojustin-web-push-0.1.0.tgz ./juvojustin-chat-adapter-web-push-0.1.0.tgz chat@4.48.0`. Use the actual archive filenames if the versions change. The override is only needed while testing unpublished packages.

## Choose a delivery path

If the application already has a subscription, pass it to `send(subscription, notification)`. The application owns registration storage, access control, recipient selection, grouping and read state. A send never opens a database or fetches a user profile. Send separately to each selected registration so that one expired browser cannot disable another.

An application using Chat SDK can call `bot.getAdapter("webpush").send(...)` on a registered adapter. For standard SDK posts, `bot.thread("webpush:device_7").post(...)` looks up one opaque registration ID via an application callback. The adapter keeps no transcript, starts no session and handles no inbound chat. [See the measured state boundary](packages/chat-adapter-web-push#state-and-delivery).

A push service can accept a message even if the device is offline. Opening the notification is an optional browser event. Only the application can decide that the associated content has been read.

## Development

On Linux, install full Chromium once with `pnpm exec playwright install --with-deps chromium`. The test scripts use GNU `timeout`. Run `pnpm run verify` for the full check. The component commands run in the following order.

| Command | Coverage | Typical local time | Limit |
| --- | --- | --- | --- |
| `pnpm run check` | Format, lint, build and type-check both packages and browser fixtures | 5–20 s | CI job |
| `pnpm run test` | Node behavior, independent decryption, signature checks and Chat SDK | 1–3 s | 60 s per package |
| `pnpm run test:worker` | Shared behavior in local workerd with `nodejs_compat` | 3–8 s | 90 s |
| `pnpm run test:browser` | Chromium permissions, service worker, synthetic push, display and interaction handling | 1–4 s | 45 s |
| `pnpm run pack:check` | Build and inspect both archives and dry-run public publication | 2–6 s | 60 s per pack or dry run |

CI has a ten-minute job limit including dependency installation. Use `pnpm --filter @juvojustin/web-push run test --maxWorkers=1` to limit local test concurrency. The fixtures use generated keys, fictional content and intercepted HTTP. Browser tests inject a synthetic push into a registered worker. They invoke interaction handlers with a real browser notification. Real provider delivery, OS clicks and physical devices require separate integration checks.

## Releases

A maintainer updates the version in each affected `packages/*/package.json` before release, refreshes the lockfile and runs `pnpm run verify`. The private root is never published. The adapter uses `workspace:^`, which pnpm replaces with a semver range when packing. Publish the base package first whenever the adapter needs its new version.

`pnpm run pack:check` writes installable tarballs to `artifacts/` and never uploads them. For an approved release, publish the reviewed tarball with `pnpm publish <tarball> --access public` from a clean checkout of `main` using npm authentication. Create a corresponding GitHub Release tagged `web-push-vX.Y.Z` or `chat-adapter-web-push-vX.Y.Z` at the reviewed commit. CI runs checks only.

## License

[MIT](LICENSE)
