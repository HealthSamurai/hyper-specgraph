/**
 * Renders either the list of SpecGraph concepts (via `specgraph.concepts`) or one concept's detail view (via `specgraph.concept`)
 *
 * @view
 * @param opts.id Optional concept id to inspect; when omitted, lists concepts
 * @param opts.realm Optional realm filter for the list view
 * @param opts.kind Optional concept kind filter for the list view
 * @param opts.query Optional search query for the list view
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    id?: string;
    realm?: string;
    kind?: string;
    query?: string;
}): Promise<string> {
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const url = (fn: string, params: Record<string, unknown> = {}) => ctx.fns.rpc.url({ fn, params });
    const realms = (await ctx.fns.specgraph.realms({})).map(r => r.realm);

    if (opts.id) {
        const c = await ctx.fns.specgraph.concept({ id: opts.id });
        if (!c) return `<p>Concept <code>${esc(opts.id)}</code> not found.</p>`;

        const outHtml = c.outgoing.length ? `<div class="sg-sec-title">Outgoing relations (${c.outgoing.length})</div>
        <ul class="sg-rows">${c.outgoing.map(r => `<li>
          <div class="sg-row-line">
            <span class="sg-badge">${esc(r.rel)}</span>
            <a class="sg-row-title" href="${esc(url("specgraph.conceptView", { id: r.toId }))}" data-canvas-open="replace">${esc(r.toName)}</a>
            <span class="sg-row-right">conf ${r.confidence.toFixed(2)}</span>
          </div>
          ${r.detail ? `<div class="sg-row-def">${esc(r.detail)}</div>` : ""}
        </li>`).join("")}</ul>` : "";

        const inHtml = c.incoming.length ? `<div class="sg-sec-title">Incoming relations (${c.incoming.length})</div>
        <ul class="sg-rows">${c.incoming.map(r => `<li>
          <div class="sg-row-line">
            <a class="sg-row-title" href="${esc(url("specgraph.conceptView", { id: r.fromId }))}" data-canvas-open="replace">${esc(r.fromName)}</a>
            <span class="sg-badge">${esc(r.rel)}</span>
            <span class="sg-row-right">conf ${r.confidence.toFixed(2)}</span>
          </div>
          ${r.detail ? `<div class="sg-row-def">${esc(r.detail)}</div>` : ""}
        </li>`).join("")}</ul>` : "";

        const chHtml = c.chapters.length ? `<div class="sg-sec-title">Chapters &amp; quotes (${c.chapters.length})</div>
        <ul class="sg-rows">${c.chapters.map(ch => `<li>
          <div class="sg-row-line">
            <a class="sg-row-title" href="${esc(url("specgraph.chapterView", { addr: ch.addr }))}" data-canvas-open="replace">${esc(ch.title)}</a>
            <span class="sg-badge">${esc(ch.role)}</span>
            <span class="sg-badge ${ch.verified ? "ok" : "warn"}">${ch.verified ? "verified" : "unverified"}</span>
            <span class="sg-row-right">${esc(ch.addr)}</span>
          </div>
          ${ch.quote ? `<div class="sg-quote">“${esc(ch.quote)}”</div>` : ""}
        </li>`).join("")}</ul>` : "";

        const body = `<div class="sg-card">
          <div class="sg-card-top">
            <span class="sg-badge realm">${esc(c.realm)}</span>
            <span class="sg-badge">${esc(c.kind)}</span>
            ${c.entityClass ? `<span class="sg-badge">${esc(c.entityClass)}</span>` : ""}
            ${c.category ? `<span class="sg-badge">${esc(c.category)}</span>` : ""}
            <span class="sg-badge">${esc(c.origin)}</span>
            <span class="sg-row-right">${esc(c.id)}</span>
          </div>
          ${c.definition ? `<p style="margin:4px 0">${esc(c.definition)}</p>` : ""}
          ${c.homeAddr ? `<div class="sg-meta">Home chapter: <a href="${esc(url("specgraph.chapterView", { addr: c.homeAddr }))}" data-canvas-open="replace">${esc(c.homeAddr)}</a></div>` : ""}
        </div>
        ${outHtml}${inHtml}${chHtml}`;

        return await ctx.fns.specgraph.uiChrome({
            active: "concepts",
            crumbs: [
                { label: "SpecGraph", href: url("specgraph.homeView", {}) },
                { label: "Concepts", href: url("specgraph.conceptView", { realm: c.realm }) },
                { label: c.name },
            ],
            title: c.name,
            meta: `${c.realm} · ${c.kind} · ${c.outgoing.length + c.incoming.length} relations · ${c.chapters.length} chapters`,
            realm: c.realm,
            realms,
            body,
        });
    }

    const realm = opts.realm?.trim() || null;
    const kind = opts.kind?.trim() || null;
    const data = await ctx.fns.specgraph.concepts({
        ...(realm ? { realm } : {}),
        ...(kind ? { kind } : {}),
        ...(opts.query ? { query: opts.query } : {}),
        limit: 300,
    });

    const kindChips = data.kinds.length > 1 ? `<div class="sg-chips" style="margin-bottom:14px">
      <a class="sg-chip ${!kind ? "on" : ""}" href="${esc(url("specgraph.conceptView", realm ? { realm } : {}))}" data-canvas-open="replace">All<em>${data.kinds.reduce((a, r) => a + r.count, 0)}</em></a>
      ${data.kinds.map(k => `<a class="sg-chip ${kind === k.kind ? "on" : ""}" href="${esc(url("specgraph.conceptView", { ...(realm ? { realm } : {}), kind: k.kind }))}" data-canvas-open="replace">${esc(k.kind)}<em>${k.count}</em></a>`).join("")}
    </div>` : "";

    const listHtml = data.concepts.length ? `<ul class="sg-rows">${data.concepts.map(c => `<li>
      <div class="sg-row-line">
        <a class="sg-row-title" href="${esc(url("specgraph.conceptView", { id: c.id }))}" data-canvas-open="replace">${esc(c.name)}</a>
        <span class="sg-badge">${esc(c.kind)}</span>
        ${c.versions.map(v => `<span class="sg-badge realm">${esc(v.toUpperCase())}</span>`).join("")}
        ${!realm ? `<span class="sg-badge">${esc(c.realm)}</span>` : ""}
        <span class="sg-row-right">
          <span>${c.mentions} ch</span>
          <span>·</span>
          <span>${c.relations} rel</span>
        </span>
      </div>
      ${c.definition ? `<div class="sg-row-def">${esc(c.definition)}</div>` : ""}
    </li>`).join("")}</ul>` : `<div class="sg-empty">No concepts extracted yet. Run <code>specgraph.extractBatch</code>.</div>`;

    return await ctx.fns.specgraph.uiChrome({
        active: "concepts",
        crumbs: [
            { label: "SpecGraph", href: url("specgraph.homeView", {}) },
            { label: "Concepts" },
        ],
        title: realm ? `Concepts · ${realm}` : "Concepts",
        meta: `${data.concepts.length} concept${data.concepts.length === 1 ? "" : "s"}${kind ? ` · kind: ${kind}` : ""}`,
        realm,
        realms,
        body: `${kindChips}${listHtml}`,
    });
}
