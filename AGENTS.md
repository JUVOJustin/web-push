# Contributing

Use Node.js 24 and the pinned pnpm version. Run `pnpm install --frozen-lockfile`, install Chromium with `pnpm exec playwright install --with-deps chromium` and run `pnpm run verify`. Use fictional content, synthetic registrations and disposable test keys only. Keep real device endpoints, environment files, authentication material and customer data out of fixtures and examples. Keep the core usable independently of Chat SDK.

## Releases

Follow [the release guide](README.md#releases). Update the affected `packages/*/package.json` versions and lockfile before release. Never publish the private workspace root. `pnpm run pack:check` only builds and dry-runs. Publish only after explicit approval, base first when needed, and create matching GitHub Releases at the reviewed commit for the published versions.
