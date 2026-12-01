#!/usr/bin/env node
/**
 * deploy-tenant.mjs - the platform's deploy step. Runs in the platform's CI;
 * dev teams never hold a Cloudflare token.
 *
 *   node platform/deploy-tenant.mjs team-a                     # one team's Worker
 *   node platform/deploy-tenant.mjs --all                      # every team, then the registry
 *   node platform/deploy-tenant.mjs --changed-since=<commit>   # teams whose entry in tenants.json changed, then the registry
 *   node platform/deploy-tenant.mjs team-a --dry-run           # checks only, nothing is uploaded
 *   node platform/deploy-tenant.mjs team-a --ref=<sha>         # a specific commit of the team's repository
 *
 * For each team it fetches the code from the repository the policy names and
 * uploads it with the bindings and tags from platform/tenants.json. The
 * registry the dispatcher reads (routes, limits, egress hosts) comes from the
 * policy alone, so only a run for the whole policy publishes it.
 *
 * Values written ${NAME} in platform/tenants.json (account id, KV ids, repository
 * owner) are read from the environment, so none of them is committed. The teams'
 * KV ids can also come together in TEAM_KV_IDS (JSON, name -> id).
 *
 * Auth: CLOUDFLARE_API_TOKEN, or CLOUDFLARE_EMAIL + CLOUDFLARE_API_KEY.
 * Team repositories are read with the key in TEAM_REPO_KEYS (JSON, team name ->
 * read-only deploy key) when set, otherwise with the caller's git access.
 */
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const unset = new Set();
const teamKvIds = JSON.parse(process.env.TEAM_KV_IDS || "{}");
const fill = (text) => text.replace(/\$\{(\w+)\}/g, (placeholder, name) => process.env[name] || teamKvIds[name] || (unset.add(name), placeholder));
const policy = JSON.parse(fill(await readFile(resolve(root, "platform/tenants.json"), "utf8")));
const API = "https://api.cloudflare.com/client/v4";
const RESERVED_PREFIX = "/_platform";
const MAX_TAGS = 8;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const ref = args.find((a) => a.startsWith("--ref="))?.slice("--ref=".length) || null;
const TEAM_REPOS = resolve(root, ".team-repos");
// An empty commit (manual run) means every team.
const changedSince = args.find((a) => a.startsWith("--changed-since="))?.slice("--changed-since=".length) ?? null;
const policyRun = args.includes("--all") || changedSince !== null;
const wanted = args.includes("--all")
  ? Object.keys(policy.tenants)
  : changedSince !== null
    ? teamsChangedSince(changedSince)
    : args.filter((a) => !a.startsWith("--"));

if (wanted.length === 0 && changedSince === null) {
  console.error("usage: deploy-tenant.mjs <tenant> [<tenant>...] | --all | --changed-since=<commit>");
  process.exit(1);
}
if (changedSince !== null) {
  console.log(wanted.length ? `teams whose upload changed in the policy: ${wanted.join(", ")}` : "no team's upload changed in the policy - no team Worker is uploaded");
}

if (ref && (wanted.length !== 1 || !/^[0-9a-f]{40}$/.test(ref))) {
  console.error("✖ --ref takes a full 40-character commit SHA and exactly one tenant");
  process.exit(1);
}

// A dry run makes no Cloudflare call, so it can run without them (pull-request checks).
if (unset.size && !dryRun) {
  console.error(`✖ not set in the environment: ${[...unset].join(", ")} - platform/tenants.json refers to them`);
  process.exit(1);
}

policyChecks();

for (const name of wanted) {
  const tenant = policy.tenants[name];
  if (!tenant) {
    console.error(`✖ ${name}: not in platform/tenants.json - platform team must onboard this team first`);
    process.exit(1);
  }
  await deployTenant(name, tenant);
}

if (policyRun) await publishRegistry();
if (dryRun) console.log("\n✔ dry run complete - nothing was uploaded");

// Only what is sent with the upload makes a Worker need a new upload. Routes,
// limits and egress hosts live in the registry. If the previous policy cannot
// be read, every team is uploaded.
function teamsChangedSince(commit) {
  const all = Object.keys(policy.tenants);
  let before;
  try {
    if (!/^[0-9a-zA-Z][\w./~^-]*$/.test(commit)) throw new Error("no previous commit");
    before = JSON.parse(fill(execFileSync("git", ["-C", root, "show", `${commit}:platform/tenants.json`], { stdio: ["ignore", "pipe", "pipe"] }).toString()));
  } catch {
    return all;
  }
  const shared = (p) => JSON.stringify([p.account_id, p.dispatch_namespace, p.compatibility_date]);
  if (shared(before) !== shared(policy)) return all;
  const uploaded = (t) => JSON.stringify(t && [t.scriptName, t.repo, t.source, t.bindings, t.tags]);
  return all.filter((name) => uploaded(policy.tenants[name]) !== uploaded(before.tenants?.[name]));
}

async function deployTenant(name, tenant) {
  console.log(`\n▶ ${name}  (uploads as: ${tenant.scriptName})`);
  // A team can be onboarded before it ships: it is registered, and the
  // dispatcher answers 503 until the first deploy.
  const fetched = fetchTeamRepo(name, tenant);
  if (fetched.state === "unreadable") {
    // Acceptable only for a dry run with no key (pull-request checks).
    if (!dryRun || fetched.hadKey || ref) {
      throw new Error(`${name}: could not read ${tenant.repo}${ref ? ` at commit ${ref} - is it a commit of that repository?` : ""}\n${fetched.detail}`);
    }
    console.log(`  · code is in ${tenant.repo}, which is not readable from here - not checked`);
    printPlan(tenant);
    return;
  }
  if (fetched.state === "empty") {
    console.log(`  · no code yet in ${tenant.repo} - registered, nothing uploaded`);
    printPlan(tenant);
    return;
  }
  console.log(`  · source: ${tenant.repo} @ ${fetched.commit.slice(0, 12)}`);
  const source = await readFile(resolve(TEAM_REPOS, name, tenant.source), "utf8");
  governanceChecks(name, source);
  bindingChecks(tenant);

  const metadata = {
    main_module: "index.js",
    compatibility_date: policy.compatibility_date,
    // No keep_bindings: tenants.json is the only source of bindings.
    bindings: tenant.bindings,
    tags: tenant.tags,
    observability: { enabled: true },
  };

  if (dryRun) {
    console.log(`  · would upload to namespace "${policy.dispatch_namespace}" as "${tenant.scriptName}"`);
    printPlan(tenant);
    return;
  }

  const form = new FormData();
  form.set("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }), "metadata.json");
  form.set("index.js", new Blob([source], { type: "application/javascript+module" }), "index.js");

  const res = await cf(
    `/accounts/${policy.account_id}/workers/dispatch/namespaces/${policy.dispatch_namespace}/scripts/${tenant.scriptName}`,
    { method: "PUT", body: form }
  );

  console.log(`  ✔ uploaded to namespace "${policy.dispatch_namespace}"`);
  printPlan(tenant);
  if (res.result?.etag) console.log(`  · etag ${res.result.etag}`);
}

// Checks out the repository the policy names for the team (never one the
// caller chose) at --ref or its default branch.
// Returns { state: "ok", commit } | { state: "empty" } | { state: "unreadable", hadKey, detail }.
function fetchTeamRepo(name, tenant) {
  const dir = resolve(TEAM_REPOS, name);
  rmSync(dir, { recursive: true, force: true });
  let keys = {};
  try {
    keys = JSON.parse(process.env.TEAM_REPO_KEYS || "{}");
  } catch {
    throw new Error("TEAM_REPO_KEYS is set but is not valid JSON");
  }
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  let url = `https://github.com/${tenant.repo}.git`;
  let keyDir;
  if (keys[name]) {
    keyDir = mkdtempSync(join(tmpdir(), "team-key-"));
    writeFileSync(join(keyDir, "key"), keys[name].trimEnd() + "\n", { mode: 0o600 });
    env.GIT_SSH_COMMAND = `ssh -i ${join(keyDir, "key")} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new`;
    url = `git@github.com:${tenant.repo}.git`;
  }
  const git = (...a) => execFileSync("git", a, { env, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  try {
    if (git("ls-remote", url) === "") return { state: "empty" };
    git("init", "-q", dir);
    git("-C", dir, "remote", "add", "origin", url);
    git("-C", dir, "fetch", "-q", "--depth", "1", "origin", ref ?? "HEAD");
    git("-C", dir, "checkout", "-q", "FETCH_HEAD");
    return { state: "ok", commit: git("-C", dir, "rev-parse", "HEAD") };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    return { state: "unreadable", hadKey: Boolean(keyDir), detail: String(err.stderr || err.message).trim().split("\n").slice(-2).join("\n") };
  } finally {
    if (keyDir) rmSync(keyDir, { recursive: true, force: true });
  }
}

// Service and dispatch-namespace bindings bypass the Outbound Worker, so each
// one is an egress decision and is called out.
function bindingChecks(tenant) {
  const powerful = tenant.bindings.filter((b) => b.type === "service" || b.type === "dispatch_namespace");
  for (const b of powerful) {
    const target = b.type === "service" ? `Worker "${b.service}"` : `namespace "${b.namespace}"`;
    console.log(`  ⚠ ${b.name} (${b.type}) reaches ${target} directly, bypassing platform-outbound - deliberate for this team`);
  }
}

// What the upload attaches to the Worker. Routes, limits and egress hosts are
// not here: they are in the registry.
function printPlan(tenant) {
  console.log(`  · bindings injected by platform : ${tenant.bindings.map((b) => `${b.name} (${b.type})`).join(", ") || "none"}`);
  console.log(`  · tags (ownership)              : ${tenant.tags.join(", ")}`);
}

// Checks on the whole policy file, on every run. The dispatcher would accept
// a duplicate prefix (one tenant silently wins) or a route under /_platform/.
function policyChecks() {
  const problems = [];
  const owners = new Map();
  for (const [name, tenant] of Object.entries(policy.tenants)) {
    for (const prefix of tenant.routes ?? []) {
      if (prefix === RESERVED_PREFIX || prefix.startsWith(RESERVED_PREFIX + "/")) {
        problems.push(`${name}: route ${prefix} is under ${RESERVED_PREFIX}, which the dispatcher keeps for itself`);
      }
      if (owners.has(prefix)) {
        problems.push(`${name}: route ${prefix} already belongs to ${owners.get(prefix)}`);
      } else {
        owners.set(prefix, name);
      }
    }
    if (typeof tenant.repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(tenant.repo.replace(/\$\{\w+\}/g, "owner"))) {
      problems.push(`${name}: repo must look like owner/name, got ${JSON.stringify(tenant.repo)}`);
    }
    const tags = tenant.tags ?? [];
    if (tags.length > MAX_TAGS) {
      problems.push(`${name}: ${tags.length} tags, the maximum is ${MAX_TAGS} per script`);
    }
    for (const tag of tags.filter((tag) => /[,&]/.test(tag))) {
      problems.push(`${name}: tag ${JSON.stringify(tag)} contains "," or "&", which tags should avoid`);
    }
  }
  if (problems.length === 0) return;
  for (const problem of problems) console.error(`✖ ${problem}`);
  console.error("\nplatform/tenants.json is invalid - nothing was uploaded");
  process.exit(1);
}

function governanceChecks(name, source) {
  const sizeKb = Buffer.byteLength(source) / 1024;
  if (sizeKb > 1024) throw new Error(`${name}: bundle too large (${sizeKb.toFixed(0)} KB)`);
  if (/CLOUDFLARE_API|X-Auth-Key/i.test(source)) throw new Error(`${name}: code appears to embed Cloudflare credentials`);
  console.log(`  ✔ governance checks passed (${sizeKb.toFixed(1)} KB)`);
}

async function publishRegistry() {
  console.log(`\n▶ registry  (${dryRun ? "would be published" : "published"} to KV)`);
  for (const [name, t] of Object.entries(policy.tenants)) {
    console.log(`  · ${name}: routes ${t.routes.join(", ")} · cpu ${t.limits.cpuMs}ms · ${t.limits.subRequests} subrequests · egress ${t.egress.allowedHosts.join(", ") || "none"}`);
  }
  if (dryRun) return;

  // Only what the dispatcher needs at request time.
  const registry = {
    updated_at: new Date().toISOString(),
    tenants: {},
  };
  for (const [name, t] of Object.entries(policy.tenants)) {
    registry.tenants[name] = {
      scriptName: t.scriptName,
      routes: t.routes,
      limits: t.limits,
      egress: t.egress,
    };
  }

  await cf(`/accounts/${policy.account_id}/storage/kv/namespaces/${policy.registry_kv_id}/values/registry`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(registry),
  });
  console.log(`✔ registry published to KV (${Object.keys(registry.tenants).length} tenants) - dispatcher picks it up within 60s`);
}

async function cf(path, init = {}) {
  const headers = new Headers(init.headers);
  if (process.env.CLOUDFLARE_API_TOKEN) {
    headers.set("Authorization", `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`);
  } else if (process.env.CLOUDFLARE_EMAIL && process.env.CLOUDFLARE_API_KEY) {
    headers.set("X-Auth-Email", process.env.CLOUDFLARE_EMAIL);
    headers.set("X-Auth-Key", process.env.CLOUDFLARE_API_KEY);
  } else {
    throw new Error("Set CLOUDFLARE_API_TOKEN or CLOUDFLARE_EMAIL + CLOUDFLARE_API_KEY");
  }

  const res = await fetch(API + path, { ...init, headers });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  if (!res.ok || body.success === false) {
    throw new Error(`${init.method ?? "GET"} ${path} -> ${res.status}\n${JSON.stringify(body.errors ?? body, null, 2)}`);
  }
  return body;
}
