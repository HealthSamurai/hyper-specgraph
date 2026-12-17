/**
 * Renders a SpecGraph source on the canvas: single-line TOC of pages (via `specgraph.pages`),
 * or a single page's full chapter outline (via `specgraph.outline`) when `file` is specified.
 *
 * @view
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.file Optional page filename to inspect its full chapter outline, e.g. "http.html"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    sourceId: string;
    file?: string;
}): Promise<string> {
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const url = (fn: string, params: Record<string, unknown> = {}) => ctx.fns.rpc.url({ fn, params });

    const [realmList, allSources] = await Promise.all([
        ctx.fns.specgraph.realms({}),
        ctx.fns.specgraph.sources({}),
    ]);
    const realms = realmList.map(r => r.realm);
    const src = allSources.find(s => s.id === opts.sourceId);
    if (!src) return `<p>Source <code>${esc(opts.sourceId)}</code> not found.</p>`;

    const activeFile = opts.file?.trim() || null;

    if (activeFile) {
        const chapters = await ctx.fns.specgraph.outline({ sourceId: opts.sourceId, file: activeFile, limit: 500 });
        const pageRow = chapters.find(c => c.kind === "page");
        const firstHead = chapters.find(c => c.kind === "heading" && c.sectionNum);
        const officialNum = pageRow?.sectionNum ?? firstHead?.sectionNum ?? null;
        const officialTitle = pageRow?.sectionNum ? pageRow.title : (firstHead?.title ?? pageRow?.title ?? activeFile.replace(/\.html?$/i, ""));
        const headings = chapters.filter(c => c.kind !== "page");
        const introHref = pageRow ? url("specgraph.chapterView", { addr: pageRow.addr }) : null;

        const body = `<div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
          ${introHref ? `<a href="${esc(introHref)}" data-canvas-open="replace" style="font-weight:600;font-size:13px">Open page intro →</a>` : ""}
          <span class="sg-meta">${chapters.length} chapters</span>
          ${src.siteUrl ? `<a href="${esc(src.siteUrl + activeFile)}" target="_blank" rel="noopener" style="margin-left:auto;font-size:12.5px">Original page ↗</a>` : ""}
        </div>
        ${headings.length ? `<ul class="sg-outline">${headings.map(c => {
            const indent = Math.min(4, Math.max(0, c.level - 1)) * 18;
            return `<li style="padding-left:${14 + indent}px">
              <span class="sg-num">${esc(c.sectionNum ?? "•")}</span>
              <a href="${esc(url("specgraph.chapterView", { addr: c.addr }))}" data-canvas-open="replace">${esc(c.title)}</a>
              ${c.concepts > 0 ? `<span class="sg-badge ok">${c.concepts} concepts</span>` : ""}
              <span class="sg-addr">${esc(c.addr.replace(/^[^/]+\/[^/]+\//, ""))}</span>
              <span class="sg-chars">${c.chars >= 1000 ? `${(c.chars / 1000).toFixed(1)}k` : `${c.chars}`}</span>
            </li>`;
        }).join("")}</ul>` : `<div class="sg-empty">No subsections on this page.</div>`}`;

        return await ctx.fns.specgraph.uiChrome({
            active: "source",
            crumbs: [
                { label: "SpecGraph", href: url("specgraph.homeView", {}) },
                { label: src.realm, href: url("specgraph.homeView", { realm: src.realm }) },
                { label: src.title, href: url("specgraph.sourceView", { sourceId: src.id }) },
                { label: `${officialNum ? `${officialNum} ` : ""}${officialTitle}` },
            ],
            title: `${officialNum ? `${officialNum} ` : ""}${officialTitle}`,
            meta: `${src.title} · ${pageRow?.addr ?? activeFile} · ${chapters.length} chapters`,
            realm: src.realm,
            realms,
            sourceId: src.id,
            body,
        });
    }

    const pages = await ctx.fns.specgraph.pages({ sourceId: opts.sourceId, limit: 1000 });
    const listHtml = pages.length ? `<ul class="sg-toc-list">${pages.map(p => {
        const pageViewHref = url("specgraph.sourceView", { sourceId: opts.sourceId, file: p.file });
        return `<li>
          <span class="sg-toc-num">${esc(p.sectionNum ?? "—")}</span>
          <a class="sg-toc-title" href="${esc(pageViewHref)}" data-canvas-open="replace">${esc(p.title)}</a>
          <span class="sg-toc-sum" title="${esc(p.summary)}">${esc(p.summary)}</span>
          <span class="sg-toc-meta">${p.concepts > 0 ? `<span class="sg-badge ok">${p.concepts}c</span> ` : ""}${p.chapters} ch</span>
        </li>`;
    }).join("")}</ul>` : `<div class="sg-empty">No pages found.</div>`;

    const extraCss = `<style>
.sg-toc-list{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg)}
.sg-toc-list>li{display:flex;align-items:baseline;gap:10px;padding:6px 14px;border-bottom:1px solid var(--line);font-size:13.5px;white-space:nowrap}
.sg-toc-list>li:last-child{border-bottom:none}
.sg-toc-list>li:hover{background:var(--hover)}
.sg-toc-num{font-family:var(--mono);font-size:12px;color:var(--ink3);min-width:48px;flex:none}
.sg-toc-title{font-weight:600;flex:none}
.sg-toc-sum{color:var(--ink2);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.sg-toc-meta{margin-left:auto;font-family:var(--mono);font-size:11.5px;color:var(--ink3);flex:none;display:inline-flex;align-items:center;gap:6px}
</style>`;

    return await ctx.fns.specgraph.uiChrome({
        active: "source",
        crumbs: [
            { label: "SpecGraph", href: url("specgraph.homeView", {}) },
            { label: src.realm, href: url("specgraph.homeView", { realm: src.realm }) },
            { label: src.title },
        ],
        title: src.title,
        meta: `${src.realm} / ${src.id}${src.version ? ` · v${src.version}` : ""} · ${pages.length} pages · ${src.chapters} chapters`,
        realm: src.realm,
        realms,
        sourceId: src.id,
        body: `${extraCss}<div class="sg-sec-title">Pages (${pages.length})</div>${listHtml}`,
    });
}
