/**
 * Renders the SpecGraph Sources canvas view: realm switcher, summary stats, and list of sources
 *
 * @view
 * @param opts.realm Optional realm filter, e.g. "fhir", "omop", "openehr"
 */
export default async function (ctx: Context, _session: Session | null, opts: { realm?: string }): Promise<string> {
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const url = (fn: string, params: Record<string, unknown> = {}) => ctx.fns.rpc.url({ fn, params });
    const realm = opts.realm?.trim() || null;

    const [realmList, sources] = await Promise.all([
        ctx.fns.specgraph.realms({}),
        ctx.fns.specgraph.sources(realm ? { realm } : {}),
    ]);
    const realms = realmList.map(r => r.realm);

    const totalSources = sources.length;
    const totalChapters = sources.reduce((a, s) => a + s.chapters, 0);
    const totalConcepts = realm
        ? (realmList.find(r => r.realm === realm)?.concepts ?? 0)
        : realmList.reduce((a, r) => a + r.concepts, 0);
    const totalRelations = Number(((await ctx.fns.procs.db.select({
        sql: `SELECT count(*) AS n FROM specgraph.relations r ${realm ? "JOIN specgraph.concepts c ON c.id = r.from_id WHERE r.status = 'live' AND c.realm = ?" : "WHERE r.status = 'live'"}`,
        params: realm ? [realm] : [],
    }) as any[])[0]?.n) ?? 0);

    const listHtml = sources.length ? `<ul class="sg-rows">${sources.map(s => {
        const srcHref = url("specgraph.sourceView", { sourceId: s.id });
        return `<li>
          <div class="sg-row-line">
            <a class="sg-row-title" href="${esc(srcHref)}" data-canvas-open="replace">${esc(s.title)}</a>
            <span class="sg-badge realm">${esc(s.realm)}</span>
            <span class="sg-badge">${esc(s.kind)}</span>
            ${s.version ? `<span class="sg-badge">v${esc(s.version)}</span>` : ""}
            <span class="sg-row-right">
              <span>${s.pages} pages</span>
              <span>·</span>
              <span>${s.chapters} chapters</span>
              ${s.concepts > 0 ? `<span>·</span><span>${s.concepts} concepts</span>` : ""}
              ${s.siteUrl ? `<span>·</span><a href="${esc(s.siteUrl)}" target="_blank" rel="noopener">site ↗</a>` : ""}
            </span>
          </div>
        </li>`;
    }).join("")}</ul>` : `<div class="sg-empty">No sources in this realm yet.</div>`;

    const body = `<div class="sg-stats">
      <div class="sg-stat"><b>${totalSources}</b><span>Sources</span></div>
      <div class="sg-stat"><b>${totalChapters}</b><span>Chapters</span></div>
      <div class="sg-stat"><a href="${esc(url("specgraph.conceptView", realm ? { realm } : {}))}" data-canvas-open="replace" style="color:inherit;text-decoration:none"><b>${totalConcepts}</b><span>Concepts →</span></a></div>
      <div class="sg-stat"><b>${totalRelations}</b><span>Relations</span></div>
    </div>
    <div class="sg-sec-title">Sources${realm ? ` · ${esc(realm)}` : ""}</div>
    ${listHtml}`;

    return await ctx.fns.specgraph.uiChrome({
        active: "home",
        crumbs: [{ label: "SpecGraph" }, ...(realm ? [{ label: realm }] : [{ label: "Sources" }])],
        title: realm ? `Sources · ${realm}` : "Sources",
        meta: `${realms.length} realm${realms.length === 1 ? "" : "s"} · ${totalSources} sources · ${totalChapters} chapters`,
        realm,
        realms,
        body,
    });
}
