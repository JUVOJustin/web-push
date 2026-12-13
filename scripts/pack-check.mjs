import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import paths from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const output = paths.resolve("artifacts");
const workspacePackage = "@juvojustin/web-push";
const adapterName = "@juvojustin/chat-adapter-web-push";

const allowedFile =
  /^package\/(?:LICENSE|README\.md|package\.json|dist\/[a-z-]+\.(?:js|d\.ts))$/u;

const pack = async (name) => {
  const [, directory] = name.split("/");

  const manifest = JSON.parse(
    await readFile(
      paths.resolve("packages", directory, "package.json"),
      "utf-8"
    )
  );

  await run("pnpm", ["--filter", name, "pack", "--pack-destination", output], {
    timeout: 60_000,
  });

  const filename = paths.resolve(
    output,
    `juvojustin-${directory}-${manifest.version}.tgz`
  );

  const { stdout: listing } = await run("tar", ["-tzf", filename]);
  const files = new Set(listing.trim().split("\n"));

  for (const path of files) {
    assert.match(path, allowedFile);
  }

  for (const file of [
    "package/package.json",
    "package/LICENSE",
    "package/README.md",
  ]) {
    assert.ok(files.has(file), `Missing ${file}`);
  }

  const { stdout: json } = await run("tar", [
    "-xOzf",
    filename,
    "package/package.json",
  ]);

  const packed = JSON.parse(json);
  assert.equal(packed.name, name);
  assert.equal(packed.publishConfig.access, "public");
  assert.doesNotMatch(json, /workspace:|file:|link:/u);

  for (const entry of Object.values(packed.exports)) {
    for (const path of [entry.import, entry.types]) {
      assert.ok(
        files.has(`package/${path.slice(2)}`),
        `Missing export ${path}`
      );
    }
  }

  await run(
    "pnpm",
    ["publish", filename, "--dry-run", "--access", "public", "--no-git-checks"],
    { timeout: 60_000 }
  );
  process.stdout.write(`Verified ${filename}\n`);

  return packed;
};

await mkdir(output, { recursive: true });

const core = await pack(workspacePackage);
const adapter = await pack(adapterName);

assert.equal(core.dependencies.chat, undefined);

assert.equal(adapter.dependencies[workspacePackage], `^${core.version}`);

assert.ok(adapter.peerDependencies.chat);
