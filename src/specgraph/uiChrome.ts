/**
 * Shared chrome (scoped CSS, header with breadcrumbs, realm switcher, nav and search box) for SpecGraph canvas views
 *
 * Pure HTML + CSS built on Hyper `--w-*` theme tokens so light and dark themes work seamlessly. No scripts.
 */
export default function (ctx: Context, _session: Session | null, opts: {
    active: "home" | "source" | "chapter" | "concepts" | "search";
    crumbs: Array<{ label: string; href?: string | null }>;
    title: string;
    meta?: string;
    realm?: string | null;
    realms?: string[];
    sourceId?: string | null;
    query?: string;
    body: string;
}): string {
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const url = (fn: string, params: Record<string, unknown> = {}) => ctx.fns.rpc.url({ fn, params });
    const realm = opts.realm ?? null;
    const realms = opts.realms ?? [];

    const navLinks = [
        { id: "home", label: "Sources", href: url("specgraph.homeView", realm ? { realm } : {}) },
        { id: "concepts", label: "Concepts", href: url("specgraph.conceptView", realm ? { realm } : {}) },
        { id: "search", label: "Search", href: url("specgraph.searchView", realm ? { realm } : {}) },
    ];

    const last = opts.crumbs.length - 1;
    const crumbsHtml = opts.crumbs.map((c, i) =>
        (i ? `<span class="sg-sep">/</span>` : "") +
        (c.href && i < last
            ? `<a href="${esc(c.href)}" data-canvas-open="replace">${esc(c.label)}</a>`
            : `<span class="${i === last ? "sg-cur" : ""}">${esc(c.label)}</span>`)
    ).join("");

    const realmTarget = opts.active === "concepts" ? "specgraph.conceptView" : opts.active === "search" ? "specgraph.searchView" : "specgraph.homeView";
    const realmPills = realms.length > 0 ? `<div class="sg-realms" aria-label="Realm">
        <span class="sg-realms-lbl">Realm:</span>
        <a href="${esc(url(realmTarget, {}))}" data-canvas-open="replace" class="${!realm ? "on" : ""}">All</a>
        ${realms.map(r => `<a href="${esc(url(realmTarget, { realm: r }))}" data-canvas-open="replace" class="${realm === r ? "on" : ""}">${esc(r)}</a>`).join("")}
    </div>` : "";

    const searchAction = "/rpc/specgraph.searchView";

    return `<section class="sg-app">
<style>
:is([data-canvas-view],.rpc-view,.rpc-live):has(>.sg-app,>.rpc-view>.sg-app,>.rpc-live>.sg-app,>.rpc-view>.rpc-live>.sg-app){height:100%;box-sizing:border-box}
.sg-app{
  --bg:var(--w-surface-document,#fff);--bg2:var(--w-surface-chrome,#f7f8fa);--hover:var(--w-hover,#f1f3f6);--sel:var(--w-selected,#e8f1fc);
  --ink:var(--w-ink,#18202c);--ink2:var(--w-ink-muted,#5b6474);--ink3:var(--w-ink-faint,#8c95a6);
  --line:var(--w-border,#e6e8ec);--line2:var(--w-border-control,#cfd4dc);--link:var(--w-link,#1b66d1);
  --ok:var(--w-success,#2f7a1c);--warn:var(--w-warning,#9a6300);--mono:var(--w-mono,ui-monospace,Menlo,monospace);
  font:14px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg);
  height:100%;display:flex;flex-direction:column;overflow:hidden
}
.sg-app *{box-sizing:border-box}
.sg-app a{color:var(--link);text-decoration:none}.sg-app a:hover{text-decoration:underline}
.sg-app>header{flex:none;border-bottom:1px solid var(--line);background:var(--bg)}
.sg-bar{display:flex;align-items:center;gap:12px;min-height:44px;padding:6px 20px;border-bottom:1px solid var(--line)}
.sg-crumbs{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;white-space:nowrap;font-weight:500;font-size:13px}
.sg-sep{color:var(--ink3)}.sg-cur{color:var(--ink);overflow:hidden;text-overflow:ellipsis}
.sg-nav{margin-left:auto;display:flex;gap:4px;flex:none}
.sg-nav a{padding:4px 10px;border-radius:6px;color:var(--ink2);font-size:13px;font-weight:500}
.sg-nav a:hover{background:var(--hover);text-decoration:none}
.sg-nav a.on{background:var(--sel);color:var(--link)}
.sg-head{padding:12px 20px 14px;display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:space-between}
.sg-head h1{margin:0;font-size:20px;line-height:1.25;font-weight:650;letter-spacing:-.01em}
.sg-meta{font-size:12.5px;color:var(--ink2);margin-top:2px}
.sg-search{display:flex;gap:6px;align-items:center;flex:0 1 360px;min-width:220px}
.sg-search input[type=search]{flex:1;height:34px;padding:0 12px;border:1px solid var(--line2);border-radius:8px;background:var(--bg);color:var(--ink);font:inherit;font-size:13px}
.sg-search input[type=search]:focus{outline:2px solid var(--link);outline-offset:-1px}
.sg-search button{height:34px;padding:0 12px;border:1px solid var(--line2);border-radius:8px;background:var(--bg2);color:var(--ink);font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.sg-search button:hover{background:var(--hover)}
.sg-realms{display:flex;align-items:center;gap:6px;padding:0 20px 10px;flex-wrap:wrap}
.sg-realms-lbl{font-size:12px;color:var(--ink3);margin-right:2px}
.sg-realms a{padding:2px 10px;border-radius:999px;font-size:12px;font-weight:500;border:1px solid var(--line);color:var(--ink2);background:var(--bg2)}
.sg-realms a:hover{background:var(--hover);text-decoration:none}
.sg-realms a.on{background:var(--sel);border-color:var(--link);color:var(--link)}
.sg-body{flex:1;overflow:auto;padding:20px max(24px,calc((100% - 1080px)/2)) 48px}
.sg-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:20px}
.sg-stat{background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.sg-stat b{display:block;font-size:22px;line-height:1.1;font-weight:650;color:var(--ink)}
.sg-stat span{font-size:12px;color:var(--ink2)}
.sg-card{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.sg-card-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sg-badge{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:600;background:var(--bg2);border:1px solid var(--line);color:var(--ink2);font-family:var(--mono)}
.sg-badge.realm{background:var(--sel);border-color:transparent;color:var(--link)}
.sg-badge.ok{background:rgba(47,122,28,.12);border-color:transparent;color:var(--ok)}
.sg-badge.warn{background:rgba(154,99,0,.12);border-color:transparent;color:var(--warn)}
.sg-chips{display:flex;flex-wrap:wrap;gap:6px}
.sg-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:7px;background:var(--bg2);border:1px solid var(--line);font-size:12px;color:var(--ink)}
.sg-chip:hover{background:var(--hover);text-decoration:none}
.sg-chip.on{background:var(--sel);border-color:var(--link);color:var(--link);font-weight:600}
.sg-chip em{font-style:normal;color:var(--ink3);font-size:11px}
.sg-sec-title{margin:20px 0 10px;font-size:12px;font-weight:650;text-transform:uppercase;letter-spacing:.05em;color:var(--ink2)}
.sg-rows{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg)}
.sg-rows>li{padding:11px 16px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:6px}
.sg-rows>li:last-child{border-bottom:none}
.sg-rows>li:hover{background:var(--hover)}
.sg-row-line{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
.sg-row-title{font-weight:650;font-size:14.5px}
.sg-row-def{font-size:13px;color:var(--ink2);line-height:1.45}
.sg-row-right{margin-left:auto;display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink3);font-family:var(--mono);white-space:nowrap}
.sg-outline{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.sg-outline li{display:flex;align-items:baseline;gap:8px;padding:7px 14px;border-bottom:1px solid var(--line);font-size:13.5px}
.sg-outline li:last-child{border-bottom:none}
.sg-outline li:hover{background:var(--hover)}
.sg-outline .sg-num{font-family:var(--mono);font-size:11.5px;color:var(--ink3);min-width:44px}
.sg-outline .sg-addr{margin-left:auto;font-family:var(--mono);font-size:11.5px;color:var(--ink3)}
.sg-outline .sg-chars{font-family:var(--mono);font-size:11px;color:var(--ink3);min-width:48px;text-align:right}
.sg-split{display:grid;grid-template-columns:220px 1fr;gap:18px;align-items:start}
@media(max-width:760px){.sg-split{grid-template-columns:1fr}}
.sg-side{border:1px solid var(--line);border-radius:10px;overflow:hidden;position:sticky;top:0}
.sg-side a{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;font-size:13px;color:var(--ink);border-bottom:1px solid var(--line)}
.sg-side a:last-child{border-bottom:none}
.sg-side a:hover{background:var(--hover);text-decoration:none}
.sg-side a.on{background:var(--sel);color:var(--link);font-weight:600}
.sg-side span.n{font-family:var(--mono);font-size:11.5px;color:var(--ink3)}
.sg-prose{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:18px 22px;line-height:1.65;overflow-wrap:anywhere}
.sg-prose pre{background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:10px 12px;overflow:auto;font-family:var(--mono);font-size:12.5px}
.sg-prose code{font-family:var(--mono);font-size:.9em;background:var(--bg2);padding:1px 4px;border-radius:4px}
.sg-prose pre code{background:none;padding:0}
.sg-prose table{border-collapse:collapse;width:100%;margin:10px 0;font-size:13px}
.sg-prose th,.sg-prose td{border:1px solid var(--line);padding:6px 8px;text-align:left}
.sg-prose th{background:var(--bg2)}
.sg-quote{margin-top:4px;padding:6px 10px;border-left:3px solid var(--line2);background:var(--bg2);border-radius:0 6px 6px 0;font-size:12.5px;color:var(--ink2)}
.sg-list{display:flex;flex-direction:column;gap:8px}
.sg-item{border:1px solid var(--line);border-radius:10px;padding:12px 14px;background:var(--bg)}
.sg-item h3{margin:2px 0 4px;font-size:15px;font-weight:600}
.sg-path{font-size:12px;color:var(--ink2);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.sg-empty{padding:28px;text-align:center;color:var(--ink2);border:1px dashed var(--line2);border-radius:10px}
</style>
<header>
  <div class="sg-bar">
    <nav class="sg-crumbs" aria-label="Breadcrumb">${crumbsHtml}</nav>
    <nav class="sg-nav">${navLinks.map(l => `<a href="${esc(l.href)}" data-canvas-open="replace" class="${l.id === opts.active ? "on" : ""}">${esc(l.label)}</a>`).join("")}</nav>
  </div>
  <div class="sg-head">
    <div>
      <h1>${esc(opts.title)}</h1>
      ${opts.meta ? `<div class="sg-meta">${esc(opts.meta)}</div>` : ""}
    </div>
    <form class="sg-search" method="GET" action="${searchAction}">
      ${realm ? `<input type="hidden" name="realm" value="${esc(realm)}">` : ""}
      ${opts.sourceId ? `<input type="hidden" name="sourceId" value="${esc(opts.sourceId)}">` : ""}
      <input type="search" name="query" value="${esc(opts.query ?? "")}" placeholder="Search chapters${realm ? ` (${esc(realm)})` : ""}…">
      <button type="submit">Search</button>
    </form>
  </div>
  ${realmPills}
</header>
<div class="sg-body">${opts.body}</div>
</section>`;
}
