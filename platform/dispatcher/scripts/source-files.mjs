/**
 * The files shown on the dashboard's Source page, and the guided steps for each.
 * Used by sync-sources.mjs (copies them) and verify-links.mjs (checks the steps).
 *
 * guide: start / end follow public/focus.js: start is text in the first line,
 * end is omitted (one line), "close" (the block closes), or text in the last line.
 */
export const FILES = [
  { path: "platform/tenants.json", owner: "platform", title: "The policy", blurb: "Single source of truth for what each team gets, including which repository is the team's. Only the platform team edits this.", guide: [
      { label: "Team entry", start: "\"team-a\": {", end: "close", note: "Everything the platform decides for one team lives in one entry. The team edits none of it." },
      { label: "Bindings", start: "\"bindings\": [", end: "close", note: "Resources are attached by the platform at upload. The team never sees a resource id." },
      { label: "Limits", start: "\"limits\": {", end: "close", note: "CPU time and subrequests per invocation, set per team by the dispatcher." },
      { label: "Egress", start: "\"egress\": {", end: "close", note: "The only hosts this team Worker may call. Enforced by the Outbound Worker." },
      { label: "Tags", start: "\"tags\": [", end: "close", note: "Metadata for cost attribution and filtering. Attached at upload." },
    ] },
  { path: "platform/deploy-tenant.mjs", owner: "platform", title: "Deploy step", blurb: "Runs in the platform's CI. Fetches a team's code from its repository, uploads it with platform-chosen metadata. On a run for the whole policy it also publishes the registry.", guide: [
      { label: "1 · Fetch the code", start: "// Checks out the repository the policy names", end: "close", note: "The code comes from the repository named in the policy, never one the caller picks." },
      { label: "2 · Checks", start: "function governanceChecks", end: "close", note: "Size and credential checks before anything is uploaded." },
      { label: "3 · Upload", start: "const metadata = {", end: "  );", note: "Bindings and tags come from tenants.json and are sent with the code to the dispatch namespace." },
      { label: "4 · Registry", start: "async function publishRegistry", end: "close", note: "Routes, limits and egress go to KV. The dispatcher reads them at request time." },
    ] },
  { path: ".github/workflows/deploy-tenant.yml", owner: "platform", title: "Deploy tenant pipeline", blurb: "The platform's pipeline that uploads one team's code. Started by a team repository's request; one job, no approval step.", guide: [
      { label: "Trigger", start: "workflow_dispatch:", end: "Empty: its default branch", note: "Started by a team repository with its team name and a commit. Nothing else." },
      { label: "Token stays here", start: "environment: tenants", note: "The Cloudflare token is a secret on this environment. Team repositories never hold it." },
      { label: "Runs the deploy step", start: "- name: Check and upload", end: "run: node platform/deploy-tenant.mjs", note: "One job, no approval step. It calls the deploy step with the team name." },
    ] },
  { path: ".github/workflows/deploy-platform.yml", owner: "platform", title: "Deploy platform pipeline", blurb: "The platform's own pipeline. Runs when the policy or the platform Workers change: checks the policy, deploys the dispatcher and Outbound Worker, compares tenants.json with its version before the push, uploads only the teams whose own entry changed and republishes the registry.", guide: [
      { label: "Trigger", start: "on:", end: "workflow_dispatch:", note: "Runs when the policy or a platform Worker changes on main." },
      { label: "1 · Check policy", start: "- name: Check the policy", end: "node platform/deploy-tenant.mjs --all --dry-run", note: "A dry run first: nothing is uploaded if the policy is invalid." },
      { label: "2 · Platform Workers", start: "- name: Deploy the Outbound Worker", end: "npm run deploy:platform", note: "Deploys the Outbound Worker, then the dispatcher." },
      { label: "3 · Apply changes", start: "# Bindings and tags are attached at upload", end: "--changed-since", note: "Only teams whose own entry changed are uploaded again. The registry is rewritten every run." },
    ] },
  { path: "platform/dispatcher/wrangler.jsonc", owner: "platform", title: "Dispatcher config", blurb: "The Worker on the zone's catch-all route. One binding to the dispatch namespace, with the Outbound Worker attached.", guide: [
      { label: "Catch-all route", start: "\"routes\": [", end: "close", note: "One route on the zone. Every request enters through the dispatcher." },
      { label: "Namespace binding", start: "\"dispatch_namespaces\": [", end: "close", note: "The binding behind env.DISPATCHER, with the Outbound Worker attached." },
      { label: "Registry KV", start: "\"kv_namespaces\": [", end: "close", note: "Where the policy published by the deploy step is read from." },
    ] },
  { path: "platform/dispatcher/src/index.js", owner: "platform", title: "Dispatcher code", blurb: "Reads the registry from KV, matches the route, calls the team Worker with props, limits and egress parameters.", guide: [
      { label: "1 · Registry", start: "// Cached for 60 s", end: "close", note: "Routes, limits and egress come from KV, cached for a minute." },
      { label: "2 · Match the route", start: "function matchRoute", end: "close", note: "The route prefix decides which team owns the request." },
      { label: "3 · Call the team Worker", start: "// Readable by the tenant as ctx.props", end: "response = await worker.fetch", note: "env.DISPATCHER.get() with props, limits and the outbound parameters, all set by the platform." },
    ] },
  { path: "platform/outbound/wrangler.jsonc", owner: "platform", title: "Outbound config", blurb: "Plain Worker; attached to the dispatch binding as the egress gate.", guide: [
      { label: "No public URL", start: "\"workers_dev\": false", end: "\"preview_urls\": false", note: "Only the runtime calls it, for fetch() made by team Workers." },
    ] },
  { path: "platform/outbound/src/index.js", owner: "platform", title: "Outbound code", blurb: "Receives every fetch() a team Worker makes; blocks hosts not on the team's allow-list.", guide: [
      { label: "Allow-list check", start: "if (!allowedHosts.includes", end: "close", note: "Any host not in the team's allow-list is blocked with a 403." },
      { label: "Forward the request", start: "const upstream = await fetch(request);", end: "return response;", note: "Allowed requests continue to the internet." },
    ] },
  { path: "team-a-repo/src/index.js", from: ".team-repos/team-a/src/index.js", owner: "team", title: "Team A code", blurb: "From team A's own repository. What a dev team actually ships: no routes, no resource ids, no limits, no tags.", guide: [
      { label: "What the team sees", start: "const info = {", end: "close", note: "Only team and service are the team's. The rest comes from the platform." },
      { label: "Routes in code?", start: "switch (url.pathname)", end: "close", note: "Paths are relative to the prefix the platform assigned. The team defines no route." },
      { label: "Own KV", start: "async function writeOwnKv", end: "close", note: "The binding exists because the platform attached it." },
      { label: "Other team's KV", start: "function readOtherTeamKv", end: "close", note: "The code tries to read it. The binding was never granted, so the call fails." },
      { label: "Egress", start: "async function egress", end: "close", note: "Calls go through the Outbound Worker and its allow-list." },
    ] },
  { path: "team-a-repo/.github/workflows/deploy.yml", from: ".team-repos/team-a/.github/workflows/deploy.yml", owner: "team", title: "Team A pipeline", blurb: "From team A's own repository. Its only pipeline: after a change reaches main, ask the platform's pipeline to deploy that commit.", guide: [
      { label: "Trigger", start: "on:", end: "workflow_dispatch:", note: "After a merge to main. Nothing is uploaded from here." },
      { label: "Ask the platform", start: "gh workflow run", end: "-f team=", note: "The only action: ask the platform pipeline to deploy this commit." },
    ] },
  { path: "team-b-repo/src/index.js", from: ".team-repos/team-b/src/index.js", owner: "team", title: "Team B code", blurb: "From team B's own repository. Same shape as Team A; different guardrails - decided in the platform's policy.", guide: [
      { label: "What the team sees", start: "const info = {", end: "close", note: "Only team and service are the team's. The rest comes from the platform." },
      { label: "Routes in code?", start: "switch (url.pathname)", end: "close", note: "Paths are relative to the prefix the platform assigned. The team defines no route." },
      { label: "Own KV", start: "async function writeOwnKv", end: "close", note: "The binding exists because the platform attached it." },
      { label: "Other team's KV", start: "function readOtherTeamKv", end: "close", note: "The code tries to read it. The binding was never granted, so the call fails." },
      { label: "Egress", start: "async function egress", end: "close", note: "Calls go through the Outbound Worker and its allow-list." },
    ] },
  { path: "team-b-repo/.github/workflows/deploy.yml", from: ".team-repos/team-b/.github/workflows/deploy.yml", owner: "team", title: "Team B pipeline", blurb: "From team B's own repository. Identical to Team A's apart from the team name.", guide: [
      { label: "Trigger", start: "on:", end: "workflow_dispatch:", note: "After a merge to main. Nothing is uploaded from here." },
      { label: "Ask the platform", start: "gh workflow run", end: "-f team=", note: "The only action: ask the platform pipeline to deploy this commit." },
    ] },
];
