/* Walkthrough: how a change ships, one beat at a time, from onboarding to a rule change.
 * The page loads app.js only for the dashboard's menu bar. Each step is a list of
 * beats; each beat has a sentence and a "stage" that shows the real thing:
 *   code      a deployed source file (from /_src, synced at deploy), with a focus range
 *   term      output captured from a real run (where and when is stated in the note)
 *   flow      the jobs of a GitHub Actions workflow, by their real names
 *   live      a request sent from the browser through the dispatcher, now
 *   registry  what the dispatcher reads from KV, now
 *   diff      an example edit (always labelled as not applied)
 *
 * Above the two columns, a small map of the system lights up the parts each
 * beat is about ("map" on a beat: node names, or a>b for a flow between two).
 */
(() => {
  const TENANTS = "platform/tenants.json";
  const TEAM_A = "team-a-repo/src/index.js";
  const TEAM_A_PIPELINE = "team-a-repo/.github/workflows/deploy.yml";

  const deployPlatformJobs = (active, applied) => ({
    type: "flow",
    title: "Deploy platform · platform repository · deploy-platform.yml",
    files: [".github/workflows/deploy-platform.yml"],
    active,
    jobs: [
      { label: "Check the policy", sub: "dry run for every team · nothing is uploaded" },
      { label: "Deploy the Outbound Worker and the dispatcher", sub: "npm run deploy:platform" },
      { label: "Apply policy changes", sub: applied },
    ],
    note: "The steps of the pipeline's one job. In a real setup this change arrives as a reviewed pull request, enforced by branch protection.",
  });

  const deployTenantJobs = (active) => ({
    type: "flow",
    title: "team-a repository → platform repository · deploy-tenant.yml",
    files: [TEAM_A_PIPELINE, ".github/workflows/deploy-tenant.yml", "platform/deploy-tenant.mjs"],
    active,
    jobs: [
      { label: "Request deploy · in team-a's repository", sub: "starts Deploy tenant with team=team-a and the commit that reached main" },
      { label: "Deploy · team-a · in the platform repository", sub: "fetches the commit with a read-only key · checks it · uploads it · CLOUDFLARE_API_TOKEN from the environment" },
    ],
    note: "No approval step and no one from the platform team: the second job starts as soon as the first has asked for it.",
  });

  const DELIVERY = [
    {
      title: "Onboard a team",
      who: "platform",
      lead: "The platform team works in its own repository. A team exists on the platform once it has one entry in the policy file there.",
      beats: [
        {
          map: "policy",
          text: "The platform team adds one entry to <code>tenants.json</code>: which repository is the team's, the name its code is uploaded under, the route prefix, the bindings, the CPU and subrequest budget, the egress hosts and the tags.<small>There are two teams, team-a and team-b. Each has its own repository; no team code lives in the platform repository.</small>",
          stage: { type: "code", file: TENANTS, start: '"team-a": {', end: "close" },
        },
        {
          map: "policy>pr, pr>ci, ci>ns, ci>kv",
          text: "Merging the entry starts <em>Deploy platform</em>. It checks the policy file, uploads the new team's Worker if its repository already has code, and publishes the registry to KV. The other teams' Workers are not touched. A team can be registered before it has written anything.",
          stage: deployPlatformJobs(2, "uploads only the new team · publishes the registry"),
        },
        {
          map: "kv>disp",
          text: "This is team-a's entry in the registry as the dispatcher reads it, fetched just now.",
          stage: { type: "registry", tenant: "team-a" },
        },
      ],
    },
    {
      title: "Develop",
      who: "team",
      lead: "The team works in its own repository. It holds a Worker and nothing about Cloudflare.",
      beats: [
        {
          map: "team",
          text: "All of team-a's Worker is this one file in its repository. No route, no binding ids, no limits, no tags, no token, no Wrangler configuration. The only platform-specific things it reads are <code>ctx.props</code> and the bindings the platform attached.",
          stage: { type: "code", file: TEAM_A, all: true },
        },
      ],
    },
    {
      title: "Pull request",
      who: "team",
      lead: "The team reviews its own change, in its own repository.",
      beats: [
        {
          map: "team>pr",
          text: "A pull request in the team's repository is reviewed by the team. It cannot touch the policy or the dispatcher: they are not in this repository. The repository's only pipeline is this file: after a change to <code>src/</code> reaches <code>main</code>, ask the platform's pipeline to deploy that commit.<small>The one secret in this repository, <code>PLATFORM_DEPLOY_TOKEN</code>, is a GitHub token used to start that workflow. It is not a Cloudflare token. In a real setup, branch protection would make the review mandatory.</small>",
          stage: { type: "code", file: TEAM_A_PIPELINE, all: true },
        },
      ],
    },
    {
      title: "Merge → pipeline",
      who: "platform",
      lead: "Merging is the last thing the team does. The platform's pipeline takes over by itself; nobody on the platform team has to act.",
      beats: [
        {
          map: "pr>ci, ci>ns",
          text: "The platform's pipeline fetches that commit from the repository the policy names for team-a, runs the platform's checks on it, then uploads it. The Cloudflare token exists only in the platform repository, as a secret on its deploy environments; the team's repository has none.<small>A platform that wants an approval before team deploys can add required reviewers to that environment.</small>",
          stage: deployTenantJobs(1),
        },
      ],
    },
    {
      title: "Deploy",
      who: "platform",
      lead: "The platform's deploy step puts the team's code into the dispatch namespace, with the platform's decisions attached.",
      beats: [
        {
          map: "ci>ns",
          text: "It uploads the team's file with the bindings, tags and compatibility date from the policy. This is the output of that job for team-a.",
          stage: {
            type: "term",
            title: "GitHub Actions · platform repository · Deploy · team-a",
            lines: [
              ["cmd", '$ node platform/deploy-tenant.mjs "$TEAM" --ref=$REF'],
              ["", "▶ team-a  (uploads as: team-a-api)"],
              ["", "  · source: <owner>/workers-platform-poc-dev-team-a @ e2de9c75d1be"],
              ["ok", "  ✔ governance checks passed (2.7 KB)"],
              ["ok", '  ✔ uploaded to namespace "platform-poc"'],
              ["", "  · bindings injected by platform : TEAM_KV (kv_namespace)"],
              ["", "  · tags (ownership)              : team:team-a, cost-center:cc-1001, env:prod, tier:standard"],
              ["dim", "  · etag 0cb62f14e00d…"],
            ],
            note: "From the log of a Deploy tenant run for team-a.",
          },
        },
      ],
    },
    {
      title: "Run & observe",
      who: "platform",
      lead: "Every request from the internet to a team's Worker goes through the dispatcher.",
      beats: [
        {
          map: "client>disp, kv>disp, disp>ns",
          text: "A real request, sent from your browser just now. Access had already checked who you are; the dispatcher matched <code>/api1</code> to team-a and called it.",
          stage: { type: "live", path: "/api1/whoami" },
        },
        {
          map: "client>disp, kv>disp",
          text: "A path no team owns stops at the dispatcher. No team code runs.",
          stage: { type: "live", path: "/nobody/whoami" },
        },
      ],
    },
    {
      title: "Change the rules",
      who: "platform",
      lead: "A rule changes in the platform repository, and the team does nothing.",
      beats: [
        {
          map: "policy",
          text: "Say the platform lets team-a call <code>example.com</code> as well. It is a two-line edit to the policy file.",
          stage: {
            type: "diff",
            title: "platform repository · platform/tenants.json · team-a",
            lines: [
              [" ", '      "egress": {'],
              [" ", '        "allowedHosts": ['],
              [" ", '          "www.cloudflare.com",'],
              ["-", '          "api.github.com"'],
              ["+", '          "api.github.com",'],
              ["+", '          "example.com"'],
              [" ", "        ]"],
              [" ", "      }"],
            ],
            note: "An example. This edit has not been made.",
          },
        },
        {
          map: "policy>pr, pr>ci, ci>ns, ci>kv",
          text: "Pull request, review, merge, all in the platform repository. <em>Deploy platform</em> republishes the registry; the dispatcher reads it within about a minute. No team Worker is uploaded, because egress hosts live in the registry, and team-a's repository is not touched. Rolling back is reverting the pull request.",
          stage: deployPlatformJobs(2, "no team Worker to upload · publishes the registry"),
        },
      ],
    },
  ];

  const STEPS = DELIVERY;
  const FINALE = {
    kicker: "The whole loop",
    title: "From a new team to a changed rule.",
    facts: [[7, "steps"], [3, "repositories"], [1, "policy file"], [0, "Cloudflare tokens held by the dev team"]],
    next: ["/source", "Browse the source →"],
  };

  /* --------------------------------------------------------------- helpers */
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const head = (title, tag, live, extra = "") => `<div class="wt-stage-head"><span class="wt-dots"><i></i><i></i><i></i></span><code>${esc(title)}</code><span class="wt-tag${live ? " live" : ""}">${esc(tag)}</span>${extra}</div>`;
  const note = (text) => (text ? `<div class="wt-stage-note">${esc(text)}</div>` : "");
  const pretty = (text) => {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  };
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const TOKEN = /(\/\/.*$|^\s*\/?\*.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(const|let|function|return|async|await|export|default|import|from|if|else|for|of|new|try|catch|throw|true|false|null)\b|(\b\d+(?:\.\d+)?\b)/g;
  // YAML: "#" comments, quoted strings and "key:" names. Kept separate from the
  // JavaScript rules, where "/*" and "//" would be read as comments.
  const YAML_RE = /(^#.*$|\s#.*$)|("(?:[^"\\]|\\.)*"|'[^']*')|(^\s*(?:- )?[\w.-]+(?=:(?:\s|$)))/g;
  function highlightYaml(line) {
    let out = "";
    let last = 0;
    for (const m of line.matchAll(YAML_RE)) {
      out += esc(line.slice(last, m.index));
      out += `<span class="t-${m[1] ? "c" : m[2] ? "s" : "k"}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
      if (m[1]) break;
    }
    return out + esc(line.slice(last));
  }
  function colour(line, json, yaml) {
    if (yaml) return highlightYaml(line);
    let out = "";
    let last = 0;
    for (const m of line.matchAll(TOKEN)) {
      out += esc(line.slice(last, m.index));
      const [tok, comment, str, kw] = m;
      const key = json && str && /^\s*:/.test(line.slice(m.index + tok.length));
      out += `<span class="t-${comment ? "c" : str ? (key ? "k" : "s") : kw ? "kw" : "n"}">${esc(tok)}</span>`;
      last = m.index + tok.length;
    }
    return out + esc(line.slice(last));
  }
  let manifestPromise = null;
  const guideFor = async (file) => {
    manifestPromise ??= fetch("/_src/manifest.json").then((r) => r.json()).catch(() => ({ files: [] }));
    return (await manifestPromise).files.find((f) => f.path === file)?.guide ?? [];
  };
  const sources = new Map();
  async function source(file) {
    if (!sources.has(file)) {
      const res = await fetch(`/_src/${file}.txt`);
      if (!res.ok) throw new Error(`${res.status} for ${file}`);
      sources.set(file, (await res.text()).replace(/\n$/, "").split("\n"));
    }
    return sources.get(file);
  }

  const codeLines = (lines, file, from, to) =>
    lines
      .map((l, i) => `<span class="l${i >= from && i <= to ? " hl" : ""}"${i >= from && i <= to ? ` style="animation-delay:${(i - from) * 28}ms"` : ""}><i>${i + 1}</i>${colour(l, file.endsWith(".json"), /\.ya?ml$/.test(file))}</span>`)
      .join("");

  /* ---------------------------------------------------------------- stages */
  const stages = {
    async code(el, st) {
      el.innerHTML = head(st.file, "deployed source") + `<div class="wt-stage-body"><div class="wt-term"><span style="opacity:1">Loading…</span></div></div>`;
      let lines;
      try {
        lines = await source(st.file);
      } catch (err) {
        return () => (el.querySelector(".wt-stage-body").innerHTML = `<div class="wt-term"><span class="bad" style="opacity:1">Source not available (${esc(err.message)}). It is synced by: npm run deploy:dispatcher</span></div>`);
      }
      const range = st.all ? null : resolveFocus(lines, st);
      const [from, to] = range ?? [-1, -1];
      return () => {
        const body = el.querySelector(".wt-stage-body");
        body.innerHTML = `<div class="wt-code${st.all || !range ? " all" : ""}">${codeLines(lines, st.file, from, to)}</div>`;
        const first = body.querySelector(".hl");
        if (first) body.scrollTop = Math.max(0, first.offsetTop - body.clientHeight * 0.22);
      };
    },
    term(el, st) {
      el.innerHTML = head(st.title, st.tag ?? "captured output") + `<div class="wt-stage-body"><div class="wt-term"></div></div>` + note(st.note);
      const term = el.querySelector(".wt-term");
      if (calm) {
        term.innerHTML = st.lines.map(([cls, t]) => `<span class="${cls}">${esc(t)}</span>`).join("");
        return;
      }
      // Commands are typed, output lines drop in. Stops by itself if the beat is left.
      return async () => {
        for (const [cls, text] of st.lines) {
          if (!term.isConnected) return;
          const line = document.createElement("span");
          line.className = cls;
          term.appendChild(line);
          if (cls === "cmd") {
            line.classList.add("typing");
            for (let i = 1; i <= text.length; i++) {
              if (!term.isConnected) return;
              line.textContent = text.slice(0, i);
              await sleep(11);
            }
            await sleep(260);
            line.classList.remove("typing");
          } else {
            line.textContent = text;
            await sleep(text ? 85 : 30);
          }
        }
      };
    },
    diff(el, st) {
      const cls = { "+": "add", "-": "del", " ": "" };
      el.innerHTML =
        head(st.title, st.tag ?? "example edit") +
        `<div class="wt-stage-body"><div class="wt-diff">${st.lines.map(([k, t], i) => `<span class="${cls[k]}" style="animation-delay:${i * 70}ms">${esc(k + " " + t)}</span>`).join("")}</div></div>` +
        note(st.note);
    },
    flow(el, st) {
      const jobs = st.jobs
        .map((j, i) => {
          const state = j.kind === "skip" ? "skip" : i < st.active ? (j.kind === "gate" ? "gate" : "done") : i === st.active ? `active${j.kind ? " " + j.kind : ""}` : j.kind ?? "";
          const mark = j.kind === "skip" ? "–" : j.kind === "gate" ? "∥" : i < st.active ? "✓" : i === st.active ? "▶" : i + 1;
          return `<div class="wt-job ${state}"><span class="wt-dot">${mark}</span><div class="wt-card"><b>${esc(j.label)}</b><small>${esc(j.sub)}</small></div></div>`;
        })
        .join("");
      const files = st.files ?? [];
      const flip = files.length ? `<button class="wt-flip" type="button" aria-pressed="false" title="Show the pipeline file instead of this summary">&lt;/&gt; Show code</button>` : "";
      el.innerHTML = head(st.title, st.tag ?? "pipeline", false, flip) + `<div class="wt-stage-body"><div class="wt-flow">${jobs}</div></div>` + note(st.note);
      if (files.length) {
        const body = el.querySelector(".wt-stage-body");
        const summary = body.innerHTML;
        const btn = el.querySelector(".wt-flip");
        let showing = false;
        let tabs = null;
        let guide = null;
        let which = 0;
        const paint = async (step = -1) => {
          tabs?.querySelectorAll("button").forEach((t, i) => t.classList.toggle("on", i === which));
          try {
            const file = files[which];
            const lines = await source(file);
            const steps = await guideFor(file);
            const range = step >= 0 ? resolveFocus(lines, steps[step]) : null;
            const [from, to] = range ?? [-1, -1];
            body.innerHTML = `<div class="wt-code${range ? "" : " all"}">${codeLines(lines, file, from, to)}</div>`;
            guide.hidden = steps.length === 0;
            guide.innerHTML =
              `<span class="wt-guide-lbl">Walk me through</span>` +
              steps.map((g, i) => `<button type="button" class="${i === step && range ? "on" : ""}" data-i="${i}">${esc(g.label)}</button>`).join("") +
              (range && steps[step].note ? `<p>${esc(steps[step].note)}</p>` : "");
            guide.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => paint(Number(b.dataset.i))));
            const first = body.querySelector(".hl");
            body.scrollTop = first ? Math.max(0, first.offsetTop - body.clientHeight * 0.22) : 0;
          } catch (err) {
            body.innerHTML = `<div class="wt-term"><span class="bad" style="opacity:1">Source not available (${esc(err.message)}).</span></div>`;
            body.scrollTop = 0;
          }
        };
        btn.addEventListener("click", () => {
          showing = !showing;
          btn.setAttribute("aria-pressed", String(showing));
          btn.innerHTML = showing ? "Show summary" : "&lt;/&gt; Show code";
          if (!showing) {
            tabs?.remove();
            guide?.remove();
            tabs = guide = null;
            body.innerHTML = summary;
            return;
          }
          if (files.length > 1) {
            tabs = document.createElement("div");
            tabs.className = "wt-file-tabs";
            tabs.innerHTML = files.map((f) => `<button type="button">${esc(f)}</button>`).join("");
            tabs.querySelectorAll("button").forEach((t, i) => t.addEventListener("click", () => ((which = i), paint())));
            el.querySelector(".wt-stage-head").after(tabs);
          }
          guide = document.createElement("div");
          guide.className = "wt-guide";
          (tabs ?? el.querySelector(".wt-stage-head")).after(guide);
          which = 0;
          paint();
        });
      }
      // On a very short window the list can still be taller than the panel: keep the running job in view.
      return () => el.querySelector(".wt-job.active")?.scrollIntoView({ block: "nearest" });
    },
    live(el, st) {
      el.innerHTML =
        head(`GET ${st.path}`, "live", true) +
        `<div class="wt-stage-body"><div class="wt-live">
           <div class="wt-hop"><span>your browser</span><em>→</em><span>Access</span><em>→</em><span>platform-dispatcher</span><em>→</em><span data-hop="tenant" class="team">team Worker</span></div>
           <div class="wt-req"><code>GET ${esc(st.path)}</code><span class="wt-status"></span><span class="wt-verdict">sending…</span><button type="button">Send again</button></div>
           <h4>Headers added by the dispatcher</h4><pre data-k="headers"></pre>
           <h4>Response body</h4><pre data-k="body"></pre>
         </div></div>` +
        note("Sent by this page when the beat opened. Nothing here is recorded.");
      const q = (s) => el.querySelector(s);
      const send = async () => {
        q(".wt-verdict").textContent = "sending…";
        q(".wt-status").textContent = "";
        q(".wt-status").className = "wt-status";
        el.querySelectorAll(".wt-hop span").forEach((h) => h.classList.remove("lit"));
        const started = performance.now();
        try {
          const res = await fetch(st.path, { headers: { Accept: "application/json" } });
          const text = await res.text();
          const ms = Math.round(performance.now() - started);
          const headers = [...res.headers].filter(([k]) => /^x-(platform-dispatcher|served-by-tenant|tenant-script|route-prefix)$/i.test(k)).map(([k, v]) => `${k}: ${v}`);
          const tenant = res.headers.get("x-served-by-tenant");
          const viaDispatcher = res.headers.has("x-platform-dispatcher");
          if (!q(".wt-status")) return; // the beat was left while the request was in flight
          q(".wt-status").textContent = res.status;
          q(".wt-status").classList.add(res.ok ? "ok" : res.status >= 500 ? "err" : "warn");
          q(".wt-verdict").textContent = (tenant ? `served by ${tenant} via the dispatcher` : viaDispatcher ? "stopped at the dispatcher - no team code ran" : "answered outside the dispatcher") + ` · ${ms} ms`;
          q('[data-k="headers"]').textContent = headers.join("\n") || "(none)";
          q('[data-k="body"]').textContent = pretty(text);
          if (tenant) q('[data-hop="tenant"]').textContent = tenant;
          const hops = [...el.querySelectorAll(".wt-hop span")].slice(0, tenant ? 4 : viaDispatcher ? 3 : 2);
          hops.forEach((hop, i) => setTimeout(() => hop.classList.add("lit"), calm ? 0 : i * 170));
          q(".wt-status").classList.add("pop");
        } catch (err) {
          if (!q(".wt-verdict")) return;
          q(".wt-verdict").textContent = "request failed";
          q('[data-k="body"]').textContent = String(err);
        }
      };
      q("button").addEventListener("click", send);
      send();
    },
    registry(el, st) {
      el.innerHTML =
        head(`/_platform/registry → tenants["${st.tenant}"]`, "live", true) +
        `<div class="wt-stage-body"><div class="wt-live"><pre data-k="body">Loading…</pre></div></div>` +
        note("Read from KV through the dispatcher when the beat opened. KV serves it from a cache for up to 60 s.");
      fetch("/_platform/registry", { headers: { Accept: "application/json" } })
        .then((r) => r.json())
        .then((reg) => {
          const pre = el.querySelector('[data-k="body"]');
          if (!pre) return;
          const entry = reg.tenants?.[st.tenant];
          pre.textContent = entry ? `// registry published ${reg.updated_at}\n${JSON.stringify(entry, null, 2)}` : `No entry for ${st.tenant} in the registry.`;
        })
        .catch((err) => {
          const pre = el.querySelector('[data-k="body"]');
          if (pre) pre.textContent = `Could not read the registry: ${err}`;
        });
    },
  };

  /* ------------------------------------------------------------ system map */
  const NODES = {
    team: { x: 90, y: 30, label: "Dev team", sub: "team repository", who: "team" },
    policy: { x: 90, y: 86, label: "Platform team", sub: "platform repository", who: "platform" },
    pr: { x: 290, y: 58, label: "Pull request", sub: "in its own repository", who: "plain" },
    ci: { x: 490, y: 58, label: "Pipeline", sub: "platform repository", who: "platform" },
    ns: { x: 710, y: 30, label: "Dispatch namespace", sub: "team Workers", who: "team" },
    kv: { x: 710, y: 86, label: "KV registry", sub: "routes · limits", who: "platform" },
    disp: { x: 930, y: 58, label: "Dispatcher", sub: "zone route", who: "platform" },
    client: { x: 1120, y: 58, label: "Request", sub: "through Access", who: "plain" },
  };
  const EDGES = ["team>pr", "policy>pr", "pr>ci", "ci>ns", "ci>kv", "kv>disp", "disp>ns", "client>disp"];
  const W = 150;
  const edgePath = (id) => {
    const [a, b] = id.split(">").map((k) => NODES[k]);
    const dir = a.x < b.x ? 1 : -1;
    const x1 = a.x + (dir * W) / 2;
    const x2 = b.x - (dir * W) / 2;
    const mx = (x1 + x2) / 2;
    return `M${x1} ${a.y} C${mx} ${a.y} ${mx} ${b.y} ${x2} ${b.y}`;
  };
  $("wt-map").innerHTML = `<svg viewBox="0 0 1200 116" preserveAspectRatio="xMidYMid meet">
    ${EDGES.map((id) => `<path class="wt-edge" data-edge="${id}" d="${edgePath(id)}"/>`).join("")}
    <g id="wt-map-dots"></g>
    ${Object.entries(NODES)
      .map(([id, n]) => `<g class="wt-node ${n.who}" data-node="${id}"><rect x="${n.x - W / 2}" y="${n.y - 20}" width="${W}" height="40" rx="10"/><text x="${n.x}" y="${n.y - 2}">${esc(n.label)}</text><text x="${n.x}" y="${n.y + 12}" class="sub">${esc(n.sub)}</text></g>`)
      .join("")}
  </svg>`;
  function renderMap(spec) {
    const parts = spec.split(",").map((x) => x.trim());
    const edges = new Set(parts.filter((x) => x.includes(">")));
    const lit = new Set(parts.flatMap((x) => x.split(">")));
    document.querySelectorAll(".wt-node").forEach((n) => n.classList.toggle("lit", lit.has(n.dataset.node)));
    document.querySelectorAll(".wt-edge").forEach((e) => e.classList.toggle("on", edges.has(e.dataset.edge)));
    $("wt-map-dots").innerHTML = calm
      ? ""
      : [...edges].map((id, i) => `<circle r="4" class="wt-packet"><animateMotion dur="1.5s" begin="${i * 0.25}s" repeatCount="indefinite" path="${edgePath(id)}"/></circle>`).join("");
  }

  /* ------------------------------------------------------------ rail and finale */
  $("wt-maxkey").textContent = STEPS.length;
  {
    const f = FINALE;
    $("wt-finale-kicker").textContent = f.kicker;
    $("wt-finale-title").textContent = f.title;
    $("wt-facts").innerHTML = f.facts.map(([n, label]) => `<div><b data-to="${n}"${n === 0 ? ' class="zero"' : ""}>0</b><span>${esc(label)}</span></div>`).join("");
    $("wt-finale-next").href = f.next[0];
    $("wt-finale-next").textContent = f.next[1];
  }

  /* ------------------------------------------------------------ navigation */
  const total = STEPS.reduce((n, s) => n + s.beats.length, 0);
  let s = 0;
  let b = 0;
  let renderId = 0;

  $("wt-rail").innerHTML = STEPS.map((st, i) => `<li><button type="button" data-step="${i}" title="${esc(st.title)}"><b>${i + 1}</b><span>${esc(st.title)}</span></button></li>`).join("");
  $("wt-rail").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-step]");
    if (!btn) return;
    btn.blur();
    go(Number(btn.dataset.step), 0);
  });
  $("wt-beats").addEventListener("click", (e) => {
    const li = e.target.closest("[data-beat]");
    if (li) go(s, Number(li.dataset.beat));
  });

  async function render(dir, stepChanged) {
    const step = STEPS[s];
    const id = ++renderId;

    renderMap(step.beats[b].map);
    if (stepChanged) {
      $("wt-count").textContent = `Step ${s + 1} of ${STEPS.length}`;
      $("wt-who").textContent = step.who;
      $("wt-who").className = `who ${step.who}`;
      $("wt-title").textContent = step.title;
      $("wt-lead").textContent = step.lead;
      $("wt-beats").innerHTML = step.beats.map((bt, i) => `<li data-beat="${i}" class="future"><i>${i + 1}</i><div>${bt.text}</div></li>`).join("");
      const story = document.querySelector(".wt-story");
      story.classList.remove("swap");
      void story.offsetWidth;
      story.classList.add("swap");
    }
    $("wt-beats").querySelectorAll("li").forEach((li, i) => {
      const cls = i < b ? "past" : i === b ? "now" : "future";
      if (li.className !== cls) li.className = cls;
    });
    // Once the beat has finished opening, make sure all of it is in view.
    setTimeout(() => id === renderId && $("wt-beats").querySelector(".now")?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 540);

    $("wt-rail").querySelectorAll("li").forEach((li, i) => (li.className = i < s ? "done" : i === s ? "current" : ""));
    const done = STEPS.slice(0, s).reduce((n, x) => n + x.beats.length, 0) + b + 1;
    $("wt-progress").style.width = `${(done / total) * 100}%`;
    $("wt-prev").disabled = s === 0 && b === 0;
    $("wt-next").textContent = done === total ? "Finish ✓" : "Next →";
    history.replaceState(null, "", `#${s + 1}.${b + 1}`);

    // Build the next stage off-screen, then swap it in, so async stages never flash.
    const st = step.beats[b].stage;
    const next = document.createElement("div");
    next.className = `wt-stage ${dir >= 0 ? "fwd" : "back"}`;
    next.id = "wt-stage";
    const after = await stages[st.type](next, st);
    if (id !== renderId) return;
    $("wt-stage").replaceWith(next);
    if (typeof after === "function") after();
  }

  function go(ns, nb) {
    ns = Math.max(0, Math.min(STEPS.length - 1, ns));
    nb = Math.max(0, Math.min(STEPS[ns].beats.length - 1, nb));
    if (ns === s && nb === b) return;
    const dir = ns > s || (ns === s && nb > b) ? 1 : -1;
    const stepChanged = ns !== s;
    s = ns;
    b = nb;
    render(dir, stepChanged);
  }
  function next() {
    if (!$("wt-finale").hidden) return;
    if (b < STEPS[s].beats.length - 1) go(s, b + 1);
    else if (s < STEPS.length - 1) go(s + 1, 0);
    else finale();
  }

  /* ---------------------------------------------------------------- finale */
  function finale() {
    const el = $("wt-finale");
    el.hidden = false;
    el.querySelectorAll("[data-to]").forEach((n) => {
      const to = Number(n.dataset.to);
      const t0 = performance.now();
      const tick = (now) => {
        const p = calm ? 1 : Math.min(1, (now - t0) / 900);
        n.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    if (calm) return;
    const canvas = $("wt-confetti");
    const ctx = canvas.getContext("2d");
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const colours = ["#f6821f", "#ffb65c", "#4f8cff", "#3ddc84", "#e8eaf0"];
    const bits = Array.from({ length: 140 }, () => ({
      x: innerWidth / 2,
      y: innerHeight * 0.42,
      vx: (Math.random() - 0.5) * 22,
      vy: -Math.random() * 16 - 4,
      s: 4 + Math.random() * 5,
      r: Math.random() * 6,
      c: colours[Math.floor(Math.random() * colours.length)],
    }));
    const t0 = performance.now();
    const draw = (now) => {
      const age = now - t0;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (age > 2600 || el.hidden) return;
      for (const p of bits) {
        p.vy += 0.45;
        p.vx *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.r += 0.2;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / 2600);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.6);
        ctx.restore();
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }
  function closeFinale(restart) {
    $("wt-finale").hidden = true;
    if (restart) go(0, 0);
  }
  $("wt-restart").addEventListener("click", () => closeFinale(true));
  function prev() {
    if (!$("wt-finale").hidden) return closeFinale(false);
    if (b > 0) go(s, b - 1);
    else if (s > 0) go(s - 1, STEPS[s - 1].beats.length - 1);
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  // Blur after a click so the arrow keys and Space keep driving the page, not the button.
  for (const [id, fn] of [["wt-next", next], ["wt-prev", prev], ["wt-full", toggleFullscreen], ["wt-exit", toggleFullscreen]]) {
    $(id).addEventListener("click", (e) => {
      e.currentTarget.blur();
      fn();
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (!$("wt-finale").hidden && k !== "f" && k !== "F") {
      if (k === "Escape" || k === "ArrowLeft" || k === "Backspace") closeFinale(false);
      else if (k === "Enter" || k === "Home") closeFinale(true);
      e.preventDefault();
      return;
    }
    if (k === "ArrowRight" || k === " " || k === "PageDown" || k === "Enter") next();
    else if (k === "ArrowLeft" || k === "PageUp" || k === "Backspace") prev();
    else if (k === "ArrowDown") go(s + 1, 0);
    else if (k === "ArrowUp") go(b > 0 ? s : s - 1, 0);
    else if (k === "Home") go(0, 0);
    else if (k === "End") go(STEPS.length - 1, STEPS[STEPS.length - 1].beats.length - 1);
    else if (k === "f" || k === "F") toggleFullscreen();
    else if (/^[1-9]$/.test(k) && Number(k) <= STEPS.length) go(Number(k) - 1, 0);
    else return;
    e.preventDefault();
  });

  let touchX = null;
  document.addEventListener("touchstart", (e) => (touchX = e.touches[0].clientX), { passive: true });
  document.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 60) (dx < 0 ? next : prev)();
  });

  // Deep link: /walkthrough#5.2 opens step 5, beat 2.
  const m = location.hash.match(/^#(\d+)(?:\.(\d+))?$/);
  if (m) {
    s = Math.max(0, Math.min(STEPS.length - 1, Number(m[1]) - 1));
    b = Math.max(0, Math.min(STEPS[s].beats.length - 1, Number(m[2] ?? 1) - 1));
  }
  render(1, true);
})();
