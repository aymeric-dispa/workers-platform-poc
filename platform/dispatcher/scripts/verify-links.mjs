#!/usr/bin/env node
/**
 * Dashboard tooling (not part of the platform runtime).
 *
 * Verifies every "view code" link in the dashboard resolves to a line range,
 * using the same resolver the page uses (public/focus.js). Prints the range
 * and the first/last line so it can be eyeballed. Exits 1 on any failure.
 *
 *   npm run verify:links            # summary
 *   npm run verify:links -- --full  # print every highlighted line
 */
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
await import(pathToFileURL(resolve(root, "platform/dispatcher/public/focus.js")));
const { resolveFocus } = globalThis;
const { FILES } = await import("./source-files.mjs");
const full = process.argv.includes("--full");

const { readdir } = await import("node:fs/promises");
const pub = resolve(root, "platform/dispatcher/public");
const pages = (await readdir(pub)).filter((f) => f.endsWith(".html"));
const html = (await Promise.all(pages.map((f) => readFile(resolve(pub, f), "utf8")))).join("\n");
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'");
const linkRe = /<a class="src-link" href="\/source" data-src="([^"]+)"(?: data-start="([^"]*)")?(?: data-end="([^"]*)")?>([^<]+?) ↗<\/a>/g;

let failures = 0, n = 0, skipped = 0;
for (const m of html.matchAll(linkRe)) {
  n++;
  const [, file, start, end, label] = m;
  // "team-a-repo/..." is team A's own repository, checked out by `npm run fetch:teams`.
  // Where it has not been fetched (pull-request checks hold no key) the link cannot be checked.
  const teamRepo = file.match(/^(team-[\w-]+)-repo\/(.*)$/);
  let text;
  try {
    text = await readFile(teamRepo ? resolve(root, ".team-repos", teamRepo[1], teamRepo[2]) : resolve(root, file), "utf8");
  } catch (err) {
    if (!teamRepo) throw err;
    skipped++;
    console.log(`–  ${label.padEnd(24)} ${file}  (team repository not fetched - not checked)`);
    continue;
  }
  const lines = text.split("\n");
  const range = resolveFocus(lines, { start: start && decode(start), end: end && decode(end) });
  if (!range) {
    failures++;
    console.log(`✖  ${label.padEnd(24)} ${file}  start=${JSON.stringify(start)} end=${JSON.stringify(end)}  -> UNRESOLVED`);
    continue;
  }
  const [a, b] = range;
  console.log(`✔  ${label.padEnd(24)} ${file}:${a + 1}-${b + 1}`);
  if (full) {
    for (let i = a; i <= b; i++) console.log(`      ${String(i + 1).padStart(3)} │ ${lines[i]}`);
  } else {
    console.log(`      ${String(a + 1).padStart(3)} │ ${lines[a]}`);
    if (b > a) console.log(`      ${String(b + 1).padStart(3)} │ ${lines[b]}`);
  }
}

// Guided steps shown above each file on the Source page.
for (const f of FILES) {
  if (!f.guide) continue;
  const teamRepo = f.path.match(/^(team-[\w-]+)-repo\/(.*)$/);
  let text;
  try {
    text = await readFile(teamRepo ? resolve(root, ".team-repos", teamRepo[1], teamRepo[2]) : resolve(root, f.path), "utf8");
  } catch (err) {
    if (!teamRepo) throw err;
    skipped++;
    console.log(`–  ${f.path}  (team repository not fetched - guide not checked)`);
    continue;
  }
  const lines = text.split("\n");
  for (const g of f.guide) {
    n++;
    const range = resolveFocus(lines, { start: g.start, end: g.end });
    if (!range) {
      failures++;
      console.log(`✖  guide "${g.label}"  ${f.path}  start=${JSON.stringify(g.start)} end=${JSON.stringify(g.end)}  -> UNRESOLVED`);
      continue;
    }
    console.log(`✔  guide ${g.label.padEnd(22)} ${f.path}:${range[0] + 1}-${range[1] + 1}`);
  }
}
console.log(`\n${n} links, ${failures} unresolved${skipped ? `, ${skipped} not checked` : ""}`);
process.exit(failures ? 1 : 0);
