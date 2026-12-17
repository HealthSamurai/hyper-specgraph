/**
 * Renders one SpecGraph chapter on the canvas using `specgraph.read`: breadcrumbs, prev/next links,
 * rendered Markdown, child chapters, and linked concepts with quotes
 *
 * @view
 * @param opts.addr Stable chapter address, e.g. "fhir/r4/http#cond-update"
 */
export default async function (ctx: Context, _session: Session | null, opts: { addr: string }): Promise<string> {
    const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const url = (fn: string, params: Record<string, unknown> = {}) => ctx.fns.rpc.url({ fn, params });

    const [ch, realmList] = await Promise.all([
        ctx.fns.specgraph.read({ addr: opts.addr, maxChars: 0, includeChildren: true }),
        ctx.fns.specgraph.realms({}),
    ]);
    if (!ch) return `<p>Chapter <code>${esc(opts.addr)}</code> not found.</p>`;
    const realms = realmList.map(r => r.realm);

    const renderedText = ch.text
        ? await ctx.fns.markdown.render({ source: ch.text })
        : `<p><i>No intro text in this chapter — see subsections below.</i></p>`;

    const childrenHtml = ch.children.length ? `<div class="sg-sec-title">Subsections (${ch.children.length})</div>
    <ul class="sg-outline">${ch.children.map(c => `<li>
      <span class="sg-num">${esc(c.sectionNum ?? "•")}</span>
      <a href="${esc(url("specgraph.chapterView", { addr: c.addr }))}" data-canvas-open="replace">${esc(c.title)}</a>
      <span class="sg-addr">${esc(c.addr.replace(/^[^/]+\/[^/]+\//, ""))}</span>
      <span class="sg-chars">${c.chars >= 1000 ? `${(c.chars / 1000).toFixed(1)}k` : `${c.chars}`}</span>
    </li>`).join("")}</ul>` : "";

    const conceptsHtml = ch.concepts.length ? `<div class="sg-sec-title">Concepts in this chapter (${ch.concepts.length})</div>
    <ul class="sg-rows">${ch.concepts.map(c => `<li>
      <div class="sg-row-line">
        <a class="sg-row-title" href="${esc(url("specgraph.conceptView", { id: c.conceptId }))}" data-canvas-open="replace">${esc(c.name)}</a>
        <span class="sg-badge">${esc(c.kind)}</span>
        <span class="sg-badge">${esc(c.role)}</span>
        <span class="sg-badge ${c.verified ? "ok" : "warn"}">${c.verified ? "verified" : "unverified"}</span>
      </div>
      ${c.quote ? `<div class="sg-quote">“${esc(c.quote)}”</div>` : ""}
    </li>`).join("")}</ul>` : `<div class="sg-sec-title">Concepts</div><div class="sg-empty">No concepts extracted for this chapter yet.</div>`;

    const pagerHtml = ch.prev || ch.next ? `<div style="display:flex;justify-content:space-between;gap:12px;margin-top:18px;font-size:13px">
      <span>${ch.prev ? `<a href="${esc(url("specgraph.chapterView", { addr: ch.prev.addr }))}" data-canvas-open="replace">← ${esc(ch.prev.sectionNum ? `${ch.prev.sectionNum} ` : "")}${esc(ch.prev.title)}</a>` : ""}</span>
      <span>${ch.next ? `<a href="${esc(url("specgraph.chapterView", { addr: ch.next.addr }))}" data-canvas-open="replace">${esc(ch.next.sectionNum ? `${ch.next.sectionNum} ` : "")}${esc(ch.next.title)} →</a>` : ""}</span>
    </div>` : "";

    const verBar = ch.versions.length > 1 ? `<div class="sg-chips" style="margin-bottom:12px">
      <span class="sg-meta" style="margin-right:4px">Versions:</span>
      ${ch.versions.map(v => `<a class="sg-chip ${v.addr === ch.addr ? "on" : ""}" href="${esc(url("specgraph.chapterView", { addr: v.addr }))}" data-canvas-open="replace">${esc(v.version.toUpperCase())}<em>${v.chars >= 1000 ? `${(v.chars / 1000).toFixed(1)}k` : v.chars}${v.addr !== ch.addr && !v.sameHash ? " Δ" : ""}</em></a>`).join("")}
    </div>` : "";

    const metaBar = `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px">
      <span class="sg-badge realm">${esc(ch.realm)}</span>
      ${ch.version ? `<span class="sg-badge">${esc(ch.version.toUpperCase())}</span>` : ""}
      <span class="sg-badge">${esc(ch.addr)}</span>
      ${ch.sectionNum ? `<span class="sg-badge">§ ${esc(ch.sectionNum)}</span>` : ""}
      ${ch.url ? `<a href="${esc(ch.url)}" target="_blank" rel="noopener" style="margin-left:auto;font-size:13px">Original page ↗</a>` : ""}
    </div>${verBar}`;

    const body = `${metaBar}
    <div class="sg-prose">${renderedText}</div>
    ${pagerHtml}
    ${childrenHtml}
    ${conceptsHtml}`;

    return await ctx.fns.specgraph.uiChrome({
        active: "chapter",
        crumbs: [
            { label: "SpecGraph", href: url("specgraph.homeView", {}) },
            { label: ch.realm, href: url("specgraph.homeView", { realm: ch.realm }) },
            { label: ch.sourceTitle, href: url("specgraph.sourceView", { sourceId: ch.sourceId, file: ch.file }) },
            ...ch.ancestors.map(a => ({ label: a.title, href: url("specgraph.chapterView", { addr: a.addr }) })),
            { label: ch.title },
        ],
        title: `${ch.sectionNum ? `${ch.sectionNum} ` : ""}${ch.title}`,
        realm: ch.realm,
        realms,
        sourceId: ch.sourceId,
        body,
    });
}
