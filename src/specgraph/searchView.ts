/**
 * Renders the SpecGraph version-aware hybrid (BM25 + pgvector RRF) search page on the canvas
 *
 * @view
 * @param opts.query Search words
 * @param opts.mode Search mode: "hybrid" (default), "bm25", or "prefix"
 * @param opts.realm Optional realm filter
 * @param opts.version Optional version filter, e.g. "r4", "r5", "r6"
 * @param opts.sourceId Optional source filter
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    query?: string;
    mode?: "hybrid" | "bm25" | "prefix";
    realm?: string;
    version?: string;
    sourceId?: string;
}): Promise<string> {
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const url = (fn: string, params: Record<string, unknown> = {}) => ctx.fns.rpc.url({ fn, params });
    const [realmList, verRows] = await Promise.all([
        ctx.fns.specgraph.realms({}),
        ctx.fns.procs.db.select({ sql: `SELECT DISTINCT version FROM specgraph.chapters WHERE status='live' AND version IS NOT NULL ORDER BY version`, params: [] }) as Promise<Array<{ version: string }>>,
    ]);
    const realms = realmList.map(r => r.realm);
    const versions = verRows.map(v => String(v.version));
    const q = (opts.query ?? "").trim();
    const mode = opts.mode ?? "hybrid";
    const realm = opts.realm?.trim() || null;
    const version = opts.version?.trim() || null;
    const sourceId = opts.sourceId?.trim() || null;

    const filterChips = q ? `<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:14px">
      <div class="sg-chips">
        ${(["hybrid", "bm25", "prefix"] as const).map(m => {
          const label = m === "hybrid" ? "Hybrid (BM25 + Vector)" : m === "bm25" ? "BM25" : "Prefix";
          const href = url("specgraph.searchView", { query: q, mode: m, ...(realm ? { realm } : {}), ...(version ? { version } : {}), ...(sourceId ? { sourceId } : {}) });
          return `<a class="sg-chip ${mode === m ? "on" : ""}" href="${esc(href)}" data-canvas-open="replace">${label}</a>`;
        }).join("")}
      </div>
      ${versions.length > 1 ? `<div class="sg-chips">
        <a class="sg-chip ${!version ? "on" : ""}" href="${esc(url("specgraph.searchView", { query: q, mode, ...(realm ? { realm } : {}) }))}" data-canvas-open="replace">All versions</a>
        ${versions.map(v => `<a class="sg-chip ${version === v ? "on" : ""}" href="${esc(url("specgraph.searchView", { query: q, mode, version: v, ...(realm ? { realm } : {}) }))}" data-canvas-open="replace">${esc(v.toUpperCase())}</a>`).join("")}
      </div>` : ""}
    </div>` : "";

    let body = `<div class="sg-empty">Enter a query above (e.g. <code>optimistic locking</code>, <code>conditional update</code>, <code>slic* discriminat*</code>).</div>`;
    let meta = "Version-aware hybrid search (BM25 + OpenAI text-embedding-3-large → RRF)";

    if (q) {
        const res = await ctx.fns.specgraph.search({
            query: q,
            hybrid: mode === "hybrid",
            prefix: mode === "prefix",
            ...(realm ? { realm } : {}),
            ...(version ? { version } : {}),
            ...(sourceId ? { sourceId } : {}),
            limit: 30,
        });
        meta = `${res.total} matching chapter${res.total === 1 ? "" : "s"} for “${q}” · mode: ${res.mode}${version ? ` · ${version.toUpperCase()}` : ""}`;
        body = `${filterChips}${res.hits.length ? `<ul class="sg-rows">${res.hits.map(h => `<li>
          <div class="sg-path">
            <span class="sg-badge realm">${esc(h.realm)}</span>
            ${h.version ? `<span class="sg-badge">${esc(h.version.toUpperCase())}</span>` : ""}
            <span>${esc(h.path.join(" › "))}</span>
            <span class="sg-row-right">score ${h.score.toFixed(1)}</span>
          </div>
          <div class="sg-row-line">
            <a class="sg-row-title" href="${esc(url("specgraph.chapterView", { addr: h.addr }))}" data-canvas-open="replace">${esc(h.sectionNum ? `${h.sectionNum} ` : "")}${esc(h.title)}</a>
          </div>
          <div class="sg-row-def">${esc(h.snippet)}</div>
          <div class="sg-meta">
            <code>${esc(h.addr)}</code>
            ${h.url ? ` · <a href="${esc(h.url)}" target="_blank" rel="noopener">site ↗</a>` : ""}
          </div>
        </li>`).join("")}</ul>` : `<div class="sg-empty">No chapters matched “${esc(q)}”.</div>`}`;
    }

    return await ctx.fns.specgraph.uiChrome({
        active: "search",
        crumbs: [
            { label: "SpecGraph", href: url("specgraph.homeView", {}) },
            { label: q ? `Search: ${q}` : "Search" },
        ],
        title: q ? `Search: ${q}` : "Search chapters",
        meta,
        realm,
        realms,
        sourceId,
        query: q,
        body,
    });
}
