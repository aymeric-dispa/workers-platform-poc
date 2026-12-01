/**
 * platform-outbound
 *
 * Every fetch() a tenant Worker makes goes through this Worker. The dispatcher
 * passes the tenant name and its egress allow-list (env.tenant,
 * env.allowedHosts), so the tenant cannot bypass the policy.
 */
export default {
  async fetch(request, env) {
    const tenant = env.tenant ?? "unknown";
    const allowedHosts = Array.isArray(env.allowedHosts) ? env.allowedHosts : [];
    const target = new URL(request.url);

    if (!allowedHosts.includes(target.hostname)) {
      return new Response(
        JSON.stringify(
          {
            error: "egress_blocked",
            enforced_by: "platform-outbound",
            tenant,
            blocked_host: target.hostname,
            allowed_hosts: allowedHosts,
            note: "Egress allow-list is set by the platform team in platform/tenants.json.",
          },
          null,
          2
        ),
        { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } }
      );
    }

    const upstream = await fetch(request);
    const response = new Response(upstream.body, upstream);
    response.headers.set("X-Platform-Outbound", `allowed for ${tenant}`);
    return response;
  },
};
