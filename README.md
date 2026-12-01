# Workers for Platforms POC

How a platform team can let several dev teams ship Workers on one zone while it keeps control of routes, bindings, egress and tags, and without any dev team holding a Cloudflare token.

Built on [Workers for Platforms](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/). The documentation is the reference; this repository is one small worked example of it.

## How it works

```
request  ─▶  dispatcher  ─▶  team Worker  ─▶  Outbound Worker  ─▶  internet
             routes           only the         per-team
             from KV          granted          allow-list
                              bindings
```

| Piece | What it does |
|---|---|
| `platform/tenants.json` | **The policy.** Per team: its repository, Worker name, route prefix, bindings, limits, egress hosts and tags. |
| `platform/deploy-tenant.mjs` | The deploy step. Fetches a team's code from its repository and uploads it into the dispatch namespace with the bindings and tags from the policy. When it runs for the whole policy, it also publishes the registry (routes, limits, egress hosts) to KV. |
| `platform/dispatcher` | The only Worker with a route. Looks up the team for a path in KV and calls its Worker. |
| `platform/outbound` | Receives every `fetch()` a team Worker makes and blocks hosts that are not on the team's allow-list. |
| `.github/workflows` | One job each: `deploy-tenant.yml` deploys one team, `deploy-platform.yml` deploys the platform and applies policy changes, `pr-checks.yml` validates pull requests. |

There are three repositories, one per owner: this one for the platform team, and one for each of the two dev teams. A team repository holds one Worker file and one workflow, and nothing about Cloudflare.

## A team ships a change

1. A change reaches `main` in the team's own repository, by a merged pull request or a direct push.
2. Its workflow starts `Deploy tenant` in this repository, with the team name and the commit.
3. `Deploy tenant` fetches that commit from the repository the policy names for the team, checks it, and uploads it.

No approval step and no Cloudflare token on the team's side. To change a rule, the platform team edits `tenants.json`; `Deploy platform` compares `tenants.json` with its version before the push, uploads only the teams whose own entry changed (bindings, tags, repository or source file) and republishes the routes, limits and egress hosts. A policy change for one team does not re-upload another team's Worker.

## Credentials

| Secret | Where | What it is for |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | this repository, on the `tenants` and `platform` environments | The only Cloudflare token. |
| `TEAM_REPO_KEYS` | this repository | JSON, team name → read-only deploy key of that team's repository. |
| `PLATFORM_DEPLOY_TOKEN` | each team repository | A GitHub token that can start `Deploy tenant` here. Not a Cloudflare token. |
| `CLOUDFLARE_ACCOUNT_ID`, `PLATFORM_HOSTNAME`, `REGISTRY_KV_ID` | this repository | Not credentials: the values specific to one account, kept out of the files. `tenants.json` and the dispatcher's `wrangler.jsonc` refer to them as `${NAME}`. |
| `TEAM_KV_IDS` | this repository | Not a credential either. JSON, name → id of each team's KV namespace (`TEAM_A_KV_ID`, `TEAM_B_KV_ID`), which `tenants.json` refers to the same way. |

## Running it

No account id, KV id or hostname is committed. Create the dispatch namespace `platform-poc`, the registry KV namespace and one KV namespace per team, then set these in the environment (the pipelines read the teams' KV ids from the one `TEAM_KV_IDS` secret). `GITHUB_REPOSITORY_OWNER` is the owner of the team repositories; GitHub Actions sets it by itself.

```bash
export CLOUDFLARE_ACCOUNT_ID=... PLATFORM_HOSTNAME=platform.example.com
export REGISTRY_KV_ID=... TEAM_A_KV_ID=... TEAM_B_KV_ID=...
export GITHUB_REPOSITORY_OWNER=...

npm install
npm run deploy:platform                      # Outbound Worker, then dispatcher
npm run deploy:tenants                       # every team, then the registry
npm run deploy:tenant -- team-a              # one team's Worker
npm run deploy:tenant -- team-a --dry-run    # checks only, nothing uploaded
```

## Documentation

- [How Workers for Platforms works](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/how-workers-for-platforms-works/)
- [Dynamic dispatch Worker](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/dynamic-dispatch/)
- [Outbound Workers](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/outbound-workers/)
- [Bindings](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/bindings/) and [Tags](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/tags/)
- [Custom limits](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/custom-limits/)
- [Authentication and authorization](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/authentication/)
- [Worker isolation](https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/worker-isolation/) (trusted and untrusted namespaces)
- [Workers for Platforms roles and permissions](https://developers.cloudflare.com/workers/authorization/workers-for-platforms/)

## Disclaimer

This is a proof of concept showing one way to build a multi-team platform on Workers for Platforms. It has not gone through the testing required for production use. We suggest treating it as a starting point and adapting it to your own requirements before using it in production.
