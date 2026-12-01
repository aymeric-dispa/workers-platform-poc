#!/usr/bin/env node
/**
 * Writes wrangler.deploy.jsonc from wrangler.jsonc, with every ${NAME} replaced
 * by that environment variable. The hostname and the KV id are specific to one
 * account, so they are not committed. The output is gitignored.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const unset = new Set();
const config = (await readFile(resolve(dir, "wrangler.jsonc"), "utf8")).replace(
  /\$\{(\w+)\}/g,
  (placeholder, name) => process.env[name] || (unset.add(name), placeholder)
);

if (unset.size) {
  console.error(`✖ not set in the environment: ${[...unset].join(", ")} - platform/dispatcher/wrangler.jsonc refers to them`);
  process.exit(1);
}
await writeFile(resolve(dir, "wrangler.deploy.jsonc"), config);
console.log("✔ wrote platform/dispatcher/wrangler.deploy.jsonc");
