import { execFile } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import paths from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

// Each package imports only its server-side entry point; browser code needs a page.
const smokes = {
  "chat-adapter-web-push": `
import { createWebPushAdapter } from "@juvojustin/chat-adapter-web-push";
if (typeof createWebPushAdapter !== "function") throw new Error("Unexpected API");
`,
  "web-push": `
import { createPushSender, generateVapidKeys } from "@juvojustin/web-push";
const keys = await generateVapidKeys();
if (typeof createPushSender !== "function" || keys.publicKey.length !== 87) {
  throw new Error("Unexpected API");
}
`,
};

const [directory, ...extra] = process.argv.slice(2);
const smoke = smokes[directory];

if (!smoke) {
  throw new Error(
    `Usage: consumer-check.mjs <${Object.keys(smokes).join("|")}> [extra tarballs]`
  );
}

const manifest = JSON.parse(
  await readFile(paths.resolve("packages", directory, "package.json"), "utf-8")
);

const tarball = paths.resolve(
  "artifacts",
  `juvojustin-${directory}-${manifest.version}.tgz`
);

const consumer = await mkdtemp(paths.join(tmpdir(), `${directory}-consumer-`));

await writeFile(
  paths.join(consumer, "package.json"),
  JSON.stringify({ name: "consumer", private: true, type: "module" })
);

// npm resolves the published base package and peer dependencies like an application would.
await run(
  "npm",
  [
    "install",
    "--ignore-scripts",
    "--no-audit",
    ...extra.map((file) => paths.resolve(file)),
    tarball,
  ],
  { cwd: consumer, timeout: 120_000 }
);

await writeFile(paths.join(consumer, "smoke.mjs"), smoke);

await run("node", ["smoke.mjs"], { cwd: consumer, timeout: 30_000 });

process.stdout.write(`Installed and imported ${tarball} in ${consumer}\n`);
