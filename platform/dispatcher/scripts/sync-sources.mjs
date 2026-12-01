#!/usr/bin/env node
/**
 * Dashboard tooling (not part of the platform runtime).
 *
 * Copies the real source files into the dashboard's assets so its "Source"
 * tab shows them as of the last dispatcher deploy. Runs before `wrangler deploy`
 * of the dispatcher (see package.json). Output dir is gitignored.
 *
 * Team files come from the teams' own repositories: "from" is where the deploy
 * step checked them out (npm run fetch:teams), "path" is the name shown on the page.
 */
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FILES } from "./source-files.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const out = resolve(root, "platform/dispatcher/public/_src");


await rm(out, { recursive: true, force: true });
const manifest = [];
for (const f of FILES) {
  let text;
  try {
    text = await readFile(resolve(root, f.from ?? f.path), "utf8");
  } catch {
    console.warn(`  · skipped ${f.path} (not found)`);
    continue;
  }
  const dest = resolve(out, f.path + ".txt");
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, text);
  const { from: _from, ...entry } = f;
  manifest.push({ ...entry, lines: text.replace(/\n$/, "").split("\n").length, bytes: Buffer.byteLength(text) });
}
await writeFile(resolve(out, "manifest.json"), JSON.stringify({ generated_at: new Date().toISOString(), files: manifest }, null, 2));
console.log(`✔ synced ${manifest.length} source files into public/_src`);
