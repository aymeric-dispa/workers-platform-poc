const $ = (sel, root = document) => root.querySelector(sel);
const page = document.body.dataset.page;

/* ============================================================ shared chrome */
const PAGES = [
  ["/", "Overview", "overview"],
  ["/demo", "In action", "demo"],
  ["/walkthrough", "Walkthrough", "walkthrough"],
  ["/source", "Source", "source"],
  ["/migration", "Migration", "migration"],
];

function renderChrome() {
  const nav = PAGES.map(([href, label, id]) => `<a href="${href}"${id === page ? ' class="active"' : ""}>${label}</a>`).join("");
  document.body.insertAdjacentHTML(
    "afterbegin",
    `<header class="top"><div class="wrap">
       <a class="brand" href="/"><img class="logo" src="/favicon.svg" alt="" width="28" height="28" /><strong>Workers for Platforms POC</strong></a>
       <nav>${nav}<button id="theme" class="theme-toggle" type="button" aria-label="Toggle theme" title="Toggle light / dark"><span class="sun">☀</span><span class="moon">☾</span></button></nav>
     </div></header>
     <div class="ambient" aria-hidden="true"><i></i><i></i><i></i></div>`
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    `<footer class="wrap muted"><p class="disclaimer">This is a proof of concept showing one way to build a multi-team platform on Workers for Platforms. It has not gone through the testing required for production use. We suggest treating it as a starting point and adapting it to your own requirements before using it in production.</p>Workers for Platforms POC · protected by Cloudflare Access · <a href="/_platform/registry">raw registry JSON</a> · <a href="/_platform/health">dispatcher health</a></footer>
     <div id="src-modal" class="src-modal hidden" role="dialog" aria-modal="true" aria-labelledby="src-modal-title">
       <div class="src-modal-backdrop" data-close></div>
       <div class="src-modal-panel">
         <div class="src-modal-head">
           <div><h2 id="src-modal-title">Source</h2><span id="src-modal-context" class="muted small"></span></div>
           <div class="src-modal-actions"><a href="/source" class="small">open Source page</a><button class="ghost src-modal-close" data-close aria-label="Close">✕ <small>esc</small></button></div>
         </div>
         <div id="src-modal-body"></div>
       </div>
     </div>`
  );
}
renderChrome();

/* ---------- theme */
const THEME_KEY = "wfp-theme";
function applyTheme(theme) {
  if (theme === "light") document.documentElement.setAttribute("data-theme", "light");
  else document.documentElement.removeAttribute("data-theme");
  localStorage.setItem(THEME_KEY, theme);
}
applyTheme(localStorage.getItem(THEME_KEY) ?? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));
$("#theme").addEventListener("click", () => applyTheme(document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light"));

/* ---------- reveal on scroll */
document.querySelectorAll("main > section").forEach((s) => s.classList.add("reveal"));
const io = new IntersectionObserver(
  (entries) => entries.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
  { threshold: 0.08 }
);
document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

/* ---------- helpers */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function prettify(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}
function countUp(el, target) {
  const from = Number(el.textContent) || 0;
  if (from === target || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = target;
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / 700);
    el.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

let registryPromise = null;
function getRegistry() {
  registryPromise ??= fetch("/_platform/registry", { headers: { Accept: "application/json" } }).then((r) => r.json());
  return registryPromise;
}

/* ================================================================ overview */
if ($("#host")) $("#host").textContent = location.host;

if ($("#stats")) {
  document.querySelectorAll("[data-count]").forEach((el) => {
    const fixed = el.getAttribute("data-count");
    if (fixed !== "") countUp(el, Number(fixed));
  });
  getRegistry()
    .then((r) => {
      countUp($("#stat-tenants"), Object.keys(r.tenants ?? {}).length);
      countUp($("#stat-routes"), (r.routes ?? []).length);
    })
    .catch(() => {});
}

const pipeline = $("#pipeline");
const pnodes = [...document.querySelectorAll(".pnode")];
function pipelineStart() {
  if (!pipeline) return;
  pipeline.classList.add("running");
  pnodes.forEach((n) => n.classList.remove("lit"));
  pnodes.forEach((n, i) => setTimeout(() => n.classList.add("lit"), i * 180));
}
function pipelineStop(reachedTenant) {
  if (!pipeline) return;
  pipeline.classList.remove("running");
  if (!reachedTenant) pnodes.slice(2).forEach((n) => n.classList.remove("lit"));
  setTimeout(() => pnodes.forEach((n) => n.classList.remove("lit")), 2200);
}

/* ========================================================== live tests */
function bindTestButtons() {
  document.querySelectorAll("[data-req]").forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = "1";
    btn.addEventListener("click", () => runTest(btn.dataset.req, btn.dataset.expect));
  });
}

async function runTest(path, expect) {
  const all = document.querySelectorAll("[data-req]");
  all.forEach((b) => (b.disabled = true));
  const result = $("#result");
  result.classList.remove("hidden");
  $("#r-url").textContent = `GET ${path}`;
  $("#r-verdict").textContent = "running…";
  $("#r-verdict").className = "verdict";
  $("#r-status").textContent = "";
  $("#r-status").className = "status";
  $("#r-time").textContent = "";
  $("#r-headers").textContent = "";
  $("#r-body").textContent = "";

  const started = performance.now();
  pipelineStart();
  let servedBy = "";
  try {
    const res = await fetch(path, { headers: { Accept: "application/json" } });
    const ms = Math.round(performance.now() - started);
    const text = await res.text();
    const headers = [];
    for (const [k, v] of res.headers) if (/^x-(platform-dispatcher|served-by-tenant|tenant-script|route-prefix)$/i.test(k)) headers.push(`${k}: ${v}`);
    servedBy = res.headers.get("x-served-by-tenant") ?? "";
    const viaDispatcher = res.headers.has("x-platform-dispatcher");

    $("#r-status").textContent = `${res.status}`;
    $("#r-status").className = "status " + (res.ok ? "ok" : res.status >= 500 ? "err" : "warn");
    $("#r-time").textContent = `${ms} ms`;
    $("#r-headers").textContent = headers.length ? headers.join("\n") : "(none - the request did not go through the dispatcher)";
    $("#r-body").textContent = prettify(text);
    verdict(res.status, servedBy, expect, viaDispatcher, text.includes("egress_blocked"));
  } catch (err) {
    $("#r-verdict").textContent = "network error";
    $("#r-verdict").className = "verdict bad";
    $("#r-body").textContent = String(err);
  } finally {
    pipelineStop(Boolean(servedBy));
    all.forEach((b) => (b.disabled = false));
    result.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function verdict(status, servedBy, expect, viaDispatcher = true, egressBlocked = false) {
  const el = $("#r-verdict");
  if (!expect) {
    el.textContent = servedBy ? `served by ${servedBy} via the dispatcher` : viaDispatcher ? "handled by the dispatcher" : "served outside the platform - no dispatcher headers";
    el.className = "verdict";
    return;
  }
  const [wantStatus, wantTenant] = expect.split("|");
  const ok = String(status) === wantStatus && (!wantTenant || servedBy === wantTenant);
  el.textContent = ok
    ? `✔ as expected${egressBlocked ? ` · ${servedBy}'s outbound call was refused by the Outbound Worker` : servedBy ? ` · served by ${servedBy}` : " · stopped at the dispatcher"}`
    : `✖ unexpected · got ${status}${servedBy ? ` from ${servedBy}` : ""}, expected ${wantStatus}${wantTenant ? ` from ${wantTenant}` : ""}`;
  el.className = "verdict " + (ok ? "good" : "bad");
}

/* ==================================================================== demo */
if ($("#tenant-cards")) {
  async function loadRegistry() {
    const holder = $("#tenant-cards");
    holder.innerHTML = '<p class="muted">Loading registry…</p>';
    registryPromise = null;
    try {
      const registry = await getRegistry();
      const tenants = Object.entries(registry.tenants ?? {});
      $("#updated").textContent = registry.updated_at ? new Date(registry.updated_at).toLocaleString() : "unknown";
      holder.innerHTML = tenants.length
        ? tenants.map(([name, t]) => tenantCard(name, t)).join("")
        : `<p class="muted">${escapeHtml(registry.note ?? "No tenants registered yet.")}</p>`;
      renderRoutingTests(registry);
    } catch (err) {
      holder.innerHTML = `<p class="muted">Could not load registry: ${escapeHtml(String(err))}</p>`;
    }
  }

  function tenantCard(name, t) {
    const tags = (arr, cls = "") =>
      arr && arr.length ? arr.map((x) => `<span class="tag ${cls}">${escapeHtml(x)}</span>`).join("") : '<span class="tag none">none</span>';
    const routes = (t.routes ?? []).map((r) => `<span class="tag route">${escapeHtml(r)}/*</span>`).join("") || '<span class="tag none">none</span>';
    return `
      <article class="tenant-card">
        <h3>${escapeHtml(name)}</h3>
        <dl class="kv">
          <dt>Worker name</dt><dd><code>${escapeHtml(t.scriptName)}</code></dd>
          <dt>Reached on</dt><dd>${routes}</dd>
          <dt>Budget / request</dt><dd>${t.limits?.cpuMs} ms CPU · ${t.limits?.subRequests} subrequests</dd>
          <dt>Egress hosts</dt><dd>${tags(t.egress?.allowedHosts)}</dd>
        </dl>
      </article>`;
  }

  function renderRoutingTests(registry) {
    const holder = $("#routing-tests");
    const buttons = (registry.routes ?? []).map(
      (r) =>
        `<button data-req="${escapeHtml(r.prefix)}/whoami" data-expect="200|${escapeHtml(r.tenant)}">GET ${escapeHtml(r.prefix)}/whoami <em>→ 200 served by ${escapeHtml(r.tenant)}</em></button>`
    );
    buttons.push(`<button data-req="/nobody/whoami" data-expect="404|" class="warn">GET /nobody/whoami <em>→ 404, no team owns it</em></button>`);
    holder.innerHTML = buttons.join("");
    bindTestButtons();
  }

  $("#reload").addEventListener("click", loadRegistry);
  bindTestButtons();
  loadRegistry();
}

/* ================================================================== source */
const src = { manifest: null, cache: new Map(), layout: null, home: null };

function buildSourceLayout() {
  const el = document.createElement("div");
  el.className = "src-layout";
  el.id = "src-layout";
  el.innerHTML = `
    <aside class="src-files"><div id="src-tree" class="tree" role="tree" aria-label="Files"></div></aside>
    <div class="src-view">
      <div class="src-head">
        <div><div id="src-title" class="src-title"></div><code id="src-path">-</code><div id="src-blurb" class="muted small"></div></div>
        <div class="src-meta">
          <span id="src-focus" class="src-focus hidden"></span>
          <a id="src-share" href="/source" class="small" title="Link to this file and highlighted lines">link</a>
          <a id="src-raw" href="#" target="_blank" rel="noopener" class="small">raw</a>
        </div>
      </div>
      <div id="src-guide" class="src-guide hidden"></div>
      <pre id="src-code" class="src-code"><code>Select a file.</code></pre>
    </div>`;
  return el;
}

// The files as a folder tree. Platform files sit under the platform repository;
// each team's files are already under their own repository folder.
const PLATFORM_REPO = "workers-platform-poc";
function buildTree(files) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = (f.owner === "platform" ? [PLATFORM_REPO] : []).concat(f.path.split("/"));
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [], owner: f.owner });
      node = node.dirs.get(dir);
    }
    node.files.push({ name: parts.at(-1), file: f });
  }
  return root;
}

function renderTree(node) {
  const dirs = [...node.dirs].sort(([a], [b]) => (b === PLATFORM_REPO) - (a === PLATFORM_REPO) || a.localeCompare(b));
  const files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
  return (
    dirs
      .map(
        ([name, d]) => `<div class="tr-dir ${d.owner}" role="treeitem" aria-expanded="true">
          <button class="tr-row tr-folder" aria-expanded="true"><span class="tr-caret" aria-hidden="true"></span>${escapeHtml(name)}/</button>
          <div class="tr-kids">${renderTree(d)}</div></div>`
      )
      .join("") +
    files
      .map(
        ({ name, file }) =>
          `<button class="tr-row tr-file ${file.owner}" role="treeitem" data-file="${escapeHtml(file.path)}" title="${escapeHtml(file.title)}">${escapeHtml(name)}</button>`
      )
      .join("")
  );
}

async function ensureSource() {
  if (src.layout) return src.layout;
  src.layout = buildSourceLayout();
  src.home = $("#source-mount") ?? null;
  (src.home ?? $("#src-modal-body")).appendChild(src.layout);

  try {
    const res = await fetch("/_src/manifest.json");
    src.manifest = await res.json();
    if ($("#src-generated")) $("#src-generated").textContent = `synced ${new Date(src.manifest.generated_at).toLocaleString()}`;
    $("#src-tree", src.layout).innerHTML = renderTree(buildTree(src.manifest.files));
    src.layout.querySelectorAll(".tr-file").forEach((b) => b.addEventListener("click", () => showFile(b.dataset.file)));
    src.layout.querySelectorAll(".tr-folder").forEach((b) =>
      b.addEventListener("click", () => {
        const open = b.getAttribute("aria-expanded") !== "true";
        b.setAttribute("aria-expanded", String(open));
        b.nextElementSibling.classList.toggle("hidden", !open);
      })
    );
  } catch (err) {
    $("#src-code", src.layout).innerHTML = `<code>Source files not available (${escapeHtml(String(err))}). Run: npm run deploy:dispatcher</code>`;
  }
  return src.layout;
}

async function fetchSource(path) {
  if (!src.cache.has(path)) {
    const res = await fetch(`/_src/${path}.txt`);
    if (!res.ok) throw new Error(`${res.status} for ${path}`);
    src.cache.set(path, await res.text());
  }
  return src.cache.get(path);
}

// "Walk me through" steps for a file: each jumps to the part worth showing.
function renderGuide(L, path, steps, focus) {
  const el = $("#src-guide", L);
  el.classList.toggle("hidden", steps.length === 0);
  const current = steps.findIndex((g) => focus && focus.start === g.start && (focus.end || "") === (g.end || ""));
  el.innerHTML =
    `<span class="src-guide-lbl">Walk me through</span>` +
    steps.map((g, i) => `<button class="src-step${i === current ? " active" : ""}" data-i="${i}">${escapeHtml(g.label)}</button>`).join("") +
    (current >= 0 && steps[current].note ? `<p class="src-note">${escapeHtml(steps[current].note)}</p>` : "");
  el.querySelectorAll(".src-step").forEach((b) =>
    b.addEventListener("click", () => {
      const g = steps[Number(b.dataset.i)];
      showFile(path, { start: g.start, end: g.end });
    })
  );
}

async function showFile(path, focus) {
  if (!path) return;
  const L = await ensureSource();
  const meta = src.manifest?.files.find((f) => f.path === path);
  L.querySelectorAll(".tr-file").forEach((b) => b.classList.toggle("active", b.dataset.file === path));
  $("#src-title", L).textContent = meta?.title ?? "";
  $("#src-path", L).textContent = path;
  renderGuide(L, path, meta?.guide ?? [], focus);
  $("#src-blurb", L).textContent = meta?.blurb ?? "";
  $("#src-raw", L).href = `/_src/${path}.txt`;

  const share = new URL("/source", location.origin);
  share.searchParams.set("src", path);
  if (focus?.start) {
    share.searchParams.set("start", focus.start);
    if (focus.end) share.searchParams.set("end", focus.end);
  }
  $("#src-share", L).href = share.toString();

  let text;
  try {
    text = await fetchSource(path);
  } catch (err) {
    $("#src-code", L).innerHTML = `<code>${escapeHtml(String(err))}</code>`;
    return;
  }
  const lines = text.replace(/\n$/, "").split("\n");
  const lang = /\.jsonc?$/.test(path) ? "json" : /\.ya?ml$/.test(path) ? "yaml" : "js";
  const range = focus ? resolveFocus(lines, focus) : null;
  const [from, to] = range ?? [-1, -1];

  const state = { inComment: false };
  const pre = $("#src-code", L);
  pre.innerHTML = `<code>${lines
    .map((line, i) => `<span class="ln${i >= from && i <= to ? " hl" : ""}"><i>${i + 1}</i>${highlight(line, lang, state)}</span>`)
    .join("")}</code>`;
  pre.classList.toggle("has-focus", Boolean(range));

  const badge = $("#src-focus", L);
  if (range) {
    badge.textContent = from === to ? `line ${from + 1}` : `lines ${from + 1}–${to + 1}`;
    badge.classList.remove("hidden");
    requestAnimationFrame(() => {
      const first = pre.querySelector(".hl");
      if (first) pre.scrollTop = Math.max(0, first.offsetTop - 56);
    });
  } else {
    badge.classList.add("hidden");
    pre.scrollTop = 0;
  }
}

// YAML: "#" comments, quoted strings and "key:" names. Kept separate from the
// JavaScript rules, where "/*" and "//" would be read as comments.
const YAML_RE = /(^#.*$|\s#.*$)|("(?:[^"\\]|\\.)*"|'[^']*')|(^\s*(?:- )?[\w.-]+(?=:(?:\s|$)))/g;
function highlightYaml(line) {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(YAML_RE)) {
    out += escapeHtml(line.slice(last, m.index));
    out += `<span class="t-${m[1] ? "c" : m[2] ? "s" : "k"}">${escapeHtml(m[0])}</span>`;
    last = m.index + m[0].length;
    if (m[1]) break;
  }
  return out + escapeHtml(line.slice(last));
}

const TOKEN_RE =
  /(\/\/.*$|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(const|let|var|function|return|async|await|export|default|import|from|if|else|for|while|switch|case|break|new|try|catch|finally|throw|class|extends|typeof|of|in|null|undefined|true|false)\b|(\b\d+(?:\.\d+)?\b)/gm;

function highlight(line, lang, state) {
  if (lang === "yaml") return highlightYaml(line);
  let out = "";
  let rest = line;
  if (state.inComment) {
    const close = rest.indexOf("*/");
    if (close < 0) return `<span class="t-c">${escapeHtml(rest)}</span>`;
    out += `<span class="t-c">${escapeHtml(rest.slice(0, close + 2))}</span>`;
    rest = rest.slice(close + 2);
    state.inComment = false;
  }
  // Strings and closed comments are consumed as tokens, so a "/*" that opens a
  // block comment can only appear in the plain-text gaps between tokens.
  const openComment = (gap, from) => {
    const p = gap.indexOf("/*");
    if (p < 0) return false;
    out += escapeHtml(gap.slice(0, p)) + `<span class="t-c">${escapeHtml(rest.slice(from + p))}</span>`;
    state.inComment = true;
    return true;
  };
  let last = 0;
  for (const m of rest.matchAll(TOKEN_RE)) {
    const gap = rest.slice(last, m.index);
    if (openComment(gap, last)) return out;
    out += escapeHtml(gap);
    const [tok, comment, str, kw, num] = m;
    const after = rest.slice(m.index + tok.length, m.index + tok.length + 2);
    const cls = comment ? "c" : str ? (lang === "json" && /^\s*:/.test(after) ? "k" : "s") : kw ? "kw" : num ? "n" : "";
    out += cls ? `<span class="t-${cls}">${escapeHtml(tok)}</span>` : escapeHtml(tok);
    last = m.index + tok.length;
  }
  const tail = rest.slice(last);
  if (openComment(tail, last)) return out;
  return out + escapeHtml(tail);
}

/* ---------- source modal (used from any page) */
const modal = $("#src-modal");
function openModal(context) {
  $("#src-modal-context").textContent = context ?? "";
  if (src.layout) $("#src-modal-body").appendChild(src.layout);
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => modal.classList.add("in"));
}
function closeModal() {
  modal.classList.remove("in");
  document.body.classList.remove("modal-open");
  setTimeout(() => {
    modal.classList.add("hidden");
    if (src.home && src.layout) src.home.appendChild(src.layout);
  }, 180);
}
modal.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
document.addEventListener("keydown", (e) => e.key === "Escape" && !modal.classList.contains("hidden") && closeModal());

document.querySelectorAll(".src-link").forEach((a) =>
  a.addEventListener("click", async (e) => {
    e.preventDefault();
    const label = a.textContent.replace(/\s*↗\s*$/, "");
    const title = a.closest("li")?.querySelector("b, h3")?.textContent ?? a.closest("tr")?.querySelector("td")?.textContent ?? "";
    await ensureSource();
    openModal(title ? `${title} → ${label}` : label);
    showFile(a.dataset.src, a.dataset.start ? { start: a.dataset.start, end: a.dataset.end } : undefined);
  })
);

/* ---------- source page: inline viewer + deep links */
if ($("#source-mount")) {
  (async () => {
    await ensureSource();
    const q = new URLSearchParams(location.search);
    if (q.get("src")) showFile(q.get("src"), q.get("start") ? { start: q.get("start"), end: q.get("end") || undefined } : undefined);
    else showFile(src.manifest?.files[0]?.path);
  })();
}
