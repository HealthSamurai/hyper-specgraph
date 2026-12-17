/**
 * Reads a SpecGraph chapter with bounded slicing, version siblings, ancestor breadcrumbs, prev/next, children, and linked concepts
 *
 * Agent-friendly reader: use `offset` and `maxChars` to read large chapters in slices without flooding context.
 * Also returns `versions` (matching chapters with the same `topicKey` across R4/R5/R6).
 * Reused directly by `specgraph.chapterView`.
 *
 * @param opts.addr Stable chapter address, e.g. "fhir/r4/http#cond-update"
 * @param opts.offset Starting character offset in `text` @default 0 @minimum 0
 * @param opts.maxChars Maximum characters of `text` to return (0 = full text) @default 12000 @minimum 0
 * @param opts.includeChildren Include direct child chapters @default true
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    addr: string;
    offset?: number;
    maxChars?: number;
    includeChildren?: boolean;
}): Promise<{
    addr: string;
    topicKey: string | null;
    realm: string;
    version: string | null;
    sourceId: string;
    sourceTitle: string;
    file: string;
    parentAddr: string | null;
    kind: string;
    title: string;
    sectionNum: string | null;
    path: string[];
    summary: string | null;
    text: string;
    totalChars: number;
    offset: number;
    truncated: boolean;
    url: string | null;
    hash: string;
    versions: Array<{ version: string; addr: string; chars: number; sameHash: boolean }>;
    ancestors: Array<{ addr: string; title: string; sectionNum: string | null }>;
    prev: { addr: string; title: string; sectionNum: string | null } | null;
    next: { addr: string; title: string; sectionNum: string | null } | null;
    children: Array<{ addr: string; title: string; sectionNum: string | null; chars: number }>;
    concepts: Array<{ conceptId: string; name: string; kind: string; role: string; quote: string | null; verified: boolean }>;
} | null> {
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT c.addr, c.topic_key, c.realm, c.version, c.source_id, s.title AS source_title, c.file, c.parent_addr,
                     c.kind, c.title, c.section_num, c.path, c.summary, c.text, c.url, c.hash, c.ord
              FROM specgraph.chapters c
              JOIN specgraph.sources s ON s.id = c.source_id
              WHERE c.addr = ? AND c.status = 'live'`,
        params: [opts.addr],
    }) as any[];
    const r = rows[0];
    if (!r) return null;

    const fullText = String(r.text ?? "");
    const offset = Math.max(0, opts.offset ?? 0);
    const maxChars = opts.maxChars ?? 12000;
    const text = maxChars > 0 ? fullText.slice(offset, offset + maxChars) : fullText.slice(offset);
    const truncated = offset + text.length < fullText.length;

    const versions = r.topic_key ? (await ctx.fns.procs.db.select({
        sql: `SELECT version, source_id, addr, length(text) AS chars, hash
              FROM specgraph.chapters
              WHERE topic_key = ? AND status = 'live'
              ORDER BY version, source_id`,
        params: [r.topic_key],
    }) as any[]).map(v => ({
        version: String(v.version ?? v.source_id),
        addr: String(v.addr),
        chars: Number(v.chars ?? 0),
        sameHash: String(v.hash) === String(r.hash),
    })) : [];

    const ancestors: Array<{ addr: string; title: string; sectionNum: string | null }> = [];
    let curParent: string | null = r.parent_addr ?? null;
    for (let i = 0; i < 6 && curParent; i++) {
        const p = ((await ctx.fns.procs.db.select({
            sql: `SELECT addr, title, section_num, parent_addr FROM specgraph.chapters WHERE addr = ?`,
            params: [curParent],
        }) as any[]))[0];
        if (!p) break;
        ancestors.unshift({ addr: String(p.addr), title: String(p.title), sectionNum: p.section_num ?? null });
        curParent = p.parent_addr ?? null;
    }

    const prevRow = ((await ctx.fns.procs.db.select({
        sql: `SELECT addr, title, section_num FROM specgraph.chapters
              WHERE source_id = ? AND file = ? AND ord < ? AND status = 'live'
              ORDER BY ord DESC LIMIT 1`,
        params: [r.source_id, r.file, r.ord],
    }) as any[]))[0];
    const nextRow = ((await ctx.fns.procs.db.select({
        sql: `SELECT addr, title, section_num FROM specgraph.chapters
              WHERE source_id = ? AND file = ? AND ord > ? AND status = 'live'
              ORDER BY ord ASC LIMIT 1`,
        params: [r.source_id, r.file, r.ord],
    }) as any[]))[0];

    const children = opts.includeChildren === false ? [] : (await ctx.fns.procs.db.select({
        sql: `SELECT addr, title, section_num, length(text) AS chars
              FROM specgraph.chapters WHERE parent_addr = ? AND status = 'live' ORDER BY ord`,
        params: [opts.addr],
    }) as any[]).map(c => ({
        addr: String(c.addr),
        title: String(c.title),
        sectionNum: c.section_num ?? null,
        chars: Number(c.chars ?? 0),
    }));

    const concepts = (await ctx.fns.procs.db.select({
        sql: `SELECT cc.concept_id, co.name, co.kind, cc.role, cc.quote, cc.verified
              FROM specgraph.chapter_concepts cc
              JOIN specgraph.concepts co ON co.id = cc.concept_id
              WHERE cc.chapter_addr = ?
              ORDER BY cc.role, co.name`,
        params: [opts.addr],
    }) as any[]).map(c => ({
        conceptId: String(c.concept_id),
        name: String(c.name),
        kind: String(c.kind),
        role: String(c.role),
        quote: c.quote ?? null,
        verified: Boolean(c.verified),
    }));

    return {
        addr: String(r.addr),
        topicKey: r.topic_key ?? null,
        realm: String(r.realm),
        version: r.version ?? null,
        sourceId: String(r.source_id),
        sourceTitle: String(r.source_title),
        file: String(r.file),
        parentAddr: r.parent_addr ?? null,
        kind: String(r.kind),
        title: String(r.title),
        sectionNum: r.section_num ?? null,
        path: Array.isArray(r.path) ? r.path : [],
        summary: r.summary ?? null,
        text,
        totalChars: fullText.length,
        offset,
        truncated,
        url: r.url ?? null,
        hash: String(r.hash),
        versions,
        ancestors,
        prev: prevRow ? { addr: String(prevRow.addr), title: String(prevRow.title), sectionNum: prevRow.section_num ?? null } : null,
        next: nextRow ? { addr: String(nextRow.addr), title: String(nextRow.title), sectionNum: nextRow.section_num ?? null } : null,
        children,
        concepts,
    };
}
