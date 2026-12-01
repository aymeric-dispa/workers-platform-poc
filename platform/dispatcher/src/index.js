/**
 * platform-dispatcher
 *
 * The Worker on the zone's catch-all route, and the only way to reach a tenant
 * Worker from the internet. Owned by the platform team. It decides which
 * tenant Worker serves which route, and with which runtime guardrails (CPU /
 * subrequest limits, egress policy). Tenant code does not choose its routes,
 * bindings or limits - they are set here and at upload time.
 */

const REGISTRY_KEY = "registry";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/_platform/")) {
      return handlePlatformApi(request, url, env);
    }

    const registry = await loadRegistry(env);
    const match = matchRoute(url.pathname, registry);

    if (!match) {
      return json(
        {
          error: "no_tenant_for_route",
          message: `No team owns ${url.pathname}. Only the platform team can assign routes (platform/tenants.json).`,
          known_routes: registry.routes,
        },
        404,
        { "X-Platform-Dispatcher": "platform-dispatcher" }
      );
    }

    const { tenantName, tenant, prefix } = match;

    // Readable by the tenant as ctx.props; it cannot change it.
    const props = {
      tenant: tenantName,
      routePrefix: prefix,
      publicPath: url.pathname,
    };

    let response;
    try {
      const worker = env.DISPATCHER.get(
        tenant.scriptName,
        { props },
        {
          limits: tenant.limits,
          outbound: { tenant: tenantName, allowedHosts: tenant.egress?.allowedHosts ?? [] },
        }
      );
      response = await worker.fetch(requestForTeam(request, url, prefix));
    } catch (err) {
      return tenantError(err, tenantName, tenant);
    }

    response = new Response(response.body, response);
    response.headers.set("X-Platform-Dispatcher", "platform-dispatcher");
    response.headers.set("X-Served-By-Tenant", tenantName);
    response.headers.set("X-Tenant-Script", tenant.scriptName);
    response.headers.set("X-Route-Prefix", prefix);
    return response;
  },
};

async function handlePlatformApi(request, url, env) {
  switch (url.pathname) {
    case "/_platform/registry":
      return json(await loadRegistry(env));
    case "/_platform/health":
      return json({ ok: true, component: "platform-dispatcher" });
    default:
      return json({ error: "not_found" }, 404);
  }
}

// Cached for 60 s, so a registry change is live within about a minute.
async function loadRegistry(env) {
  const raw = await env.REGISTRY.get(REGISTRY_KEY, { type: "json", cacheTtl: 60 });
  if (!raw) {
    return { tenants: {}, routes: [], note: "Registry empty - run `npm run deploy:tenants`" };
  }
  const routes = [];
  for (const [tenantName, tenant] of Object.entries(raw.tenants ?? {})) {
    for (const prefix of tenant.routes ?? []) {
      routes.push({ prefix, tenant: tenantName, scriptName: tenant.scriptName });
    }
  }
  routes.sort((a, b) => b.prefix.length - a.prefix.length);
  return { ...raw, routes };
}

function matchRoute(pathname, registry) {
  for (const route of registry.routes) {
    if (pathname === route.prefix || pathname.startsWith(route.prefix + "/")) {
      return {
        tenantName: route.tenant,
        tenant: registry.tenants[route.tenant],
        prefix: route.prefix,
      };
    }
  }
  return null;
}

// The team gets the request without its route prefix (/api1/whoami arrives as
// /whoami) and without the visitor's Cloudflare Access credentials.
function requestForTeam(request, url, prefix) {
  const teamUrl = new URL(url);
  teamUrl.pathname = url.pathname.slice(prefix.length) || "/";

  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) {
    if (name.startsWith("cf-access-")) headers.delete(name);
  }
  const cookies = (headers.get("Cookie") ?? "").split(/;\s*/).filter((c) => c && !c.startsWith("CF_Authorization="));
  if (cookies.length) headers.set("Cookie", cookies.join("; "));
  else headers.delete("Cookie");

  return new Request(teamUrl, new Request(request, { headers }));
}

function tenantError(err, tenantName, tenant) {
  const message = String(err?.message ?? err);
  const notDeployed = message.startsWith("Worker not found");
  const limitHit = /^Worker exceeded CPU time limit|^Too many subrequests/.test(message);

  return json(
    {
      error: notDeployed ? "tenant_not_deployed" : limitHit ? "tenant_limit_exceeded" : "tenant_error",
      tenant: tenantName,
      scriptName: tenant.scriptName,
      limits: tenant.limits,
      message,
      note: limitHit
        ? "The tenant Worker hit a limit passed by the platform at dispatch time. Tenant code cannot raise it."
        : notDeployed
          ? "Tenant is registered but no code has been uploaded. Run: npm run deploy:tenant -- " + tenantName
          : "Error raised inside the tenant sandbox; the dispatcher stayed healthy.",
    },
    notDeployed ? 503 : limitHit ? 429 : 502,
    { "X-Platform-Dispatcher": "platform-dispatcher", "X-Served-By-Tenant": tenantName }
  );
}

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}
