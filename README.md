# Web Push

Send a browser notification from Node.js or a Worker. Display it in an existing service worker. Applications that already use Chat SDK can register the same sender alongside their other adapters.

| Package | Use it for | Runtime dependencies |
| --- | --- | --- |
| [`@juvojustin/web-push`](packages/web-push) | Browser subscription, server delivery, notification display and interaction events | Web Crypto, Fetch, `@block65/webcrypto-web-push` and Valibot |
| [`@juvojustin/chat-adapter-web-push`](packages/chat-adapter-web-push) | Outbound posts from a Chat SDK instance | The first package and the application's `chat` peer |

## Install from npm

Both packages ship ESM and TypeScript declarations. For direct delivery, browser registration and service worker handlers, install [Web Push](https://www.npmjs.com/package/@juvojustin/web-push).

```sh
npm install @juvojustin/web-push@0.1.1
```

To send through Chat SDK, install the [adapter](https://www.npmjs.com/package/@juvojustin/chat-adapter-web-push) and its `chat` peer alongside Web Push.

```sh
npm install @juvojustin/web-push@0.1.1 @juvojustin/chat-adapter-web-push@0.1.0 chat@4.48.0
```

## Run without an account or push provider

Use Node.js 24 and the pnpm version pinned in `package.json`. The [offline example](packages/chat-adapter-web-push/examples/local.mjs) generates temporary keys, encrypts two messages and intercepts both requests locally.

```sh
pnpm install --frozen-lockfile
pnpm run demo
```

## Install the release archives

Download the [Web Push 0.1.1 archive](https://github.com/JUVOJustin/web-push/releases/download/web-push-v0.1.1/juvojustin-web-push-0.1.1.tgz) and, for Chat SDK, the [adapter 0.1.0 archive](https://github.com/JUVOJustin/web-push/releases/download/chat-adapter-web-push-v0.1.0/juvojustin-chat-adapter-web-push-0.1.0.tgz). Each [release](https://github.com/JUVOJustin/web-push/releases) includes its SHA-256 checksum.

Copy the downloaded archives to your project. You can also build them from a tagged checkout with `pnpm run pack:check`. For a standalone install, run `pnpm add ./juvojustin-web-push-0.1.1.tgz`.

To install the adapter entirely from archives, map its Web Push dependency to the local file in your project's `pnpm-workspace.yaml`.

```yaml
overrides:
  "@juvojustin/web-push": "file:./juvojustin-web-push-0.1.1.tgz"
```

Then run `pnpm add ./juvojustin-web-push-0.1.1.tgz ./juvojustin-chat-adapter-web-push-0.1.0.tgz chat@4.48.0`. Use the actual archive filenames if the versions change. Remove the override when using the registry version of the dependency.

## Choose a delivery path

If the application already has a subscription, pass it to `send(subscription, notification)`. The application owns registration storage, access control, recipient selection, grouping and read state. A send never opens a database or fetches a user profile. Send separately to each selected registration so that one expired browser cannot disable another.

An application using Chat SDK can call `bot.getAdapter("webpush").send(...)` on a registered adapter. For standard SDK posts, `bot.thread("webpush:device_7").post(...)` looks up one opaque registration ID via an application callback. The adapter keeps no transcript, starts no session and handles no inbound chat. [See the measured state boundary](packages/chat-adapter-web-push#state-and-delivery).

A push service can accept a message even if the device is offline. Opening the notification is an optional browser event. Only the application can decide that the associated content has been read.

## Replace pushes instead of collecting them

Keep browser push immediate. To avoid a stack of cards for the same record, send a `collapseKey`: it is used as both the push-service `Topic` header and the browser `tag`, replaces the visible card, and carries a count and the newest destination. Set `silent` to throttle sound without dropping the update. [See the sender and service-worker fields](packages/web-push#replace-instead-of-stacking). Scheduled summaries in Notifications are meant for email and chat channels, not push.

## Add personal delivery rules

For an inbox, quiet periods after a post, or a delay that can be cancelled by a read signal, install [Notifications](https://github.com/JUVOJustin/notifications#install) with `npm install @juvojustin/notifications@0.4.0`. Pass your initialized bot to `withNotifications`. Supply each browser as a route with `adapter: "webpush"` and a `threadId` created with `bot.getAdapter("webpush").encodeThreadId(deviceId)`. Keep push endpoints and keys in the application's registration store. [See the browser template and feedback contract](https://github.com/JUVOJustin/notifications/blob/main/docs/delivery.md#optional-feedback-and-actions).

A person's channel preference and a browser's permission are separate. Check the preference when selecting recipients. Only ask the browser for permission after a user gesture and handle expired registrations independently.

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

Update the version in the affected `packages/*/package.json` on `main` and refresh the lockfile. Then publish a GitHub Release tagged `web-push-vX.Y.Z` or `chat-adapter-web-push-vX.Y.Z` at that commit. Mark a prerelease such as `0.2.0-beta.1` as a prerelease to publish it under the npm `next` tag. Stable releases use `latest`. The private root is never published.

The [release workflow](.github/workflows/release.yml) selects the package from the tag, reruns the full verification and packs it. It then installs the tarball into an empty consumer project and publishes that same tarball with provenance. It also attaches the tarball to the release. The adapter uses `workspace:^`, which pnpm replaces with a semver range when packing. Its consumer check installs the base package from npm, so release the base package first whenever the adapter needs its new version.

The npm owner of each package configures the GitHub Actions trusted publisher for `JUVOJustin/web-push`, workflow `release.yml`. No npm token is stored in the repository. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

## License

[MIT](LICENSE)
