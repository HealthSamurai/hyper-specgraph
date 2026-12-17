/**
 * Reads a SpecGraph chapter by its stable address, plus optional children and linked concepts
 *
 * @param opts.addr Stable chapter address, e.g. "fhir/r4/http#update"
 * @param opts.includeChildren Include direct child chapters @default true
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    addr: string;
    includeChildren?: boolean;
}): Promise<{
    addr: string;
    realm: string;
    sourceId: string;
    parentAddr: string | null;
    kind: string;
    title: string;
    sectionNum: string | null;
    path: string[];
    text: string;
    url: string | null;
    hash: string;
    children: Array<{ addr: string; title: string; sectionNum: string | null; chars: number }>;
    concepts: Array<{ conceptId: string; name: string; kind: string; role: string; quote: string | null; verified: boolean }>;
} | null> {
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT addr, realm, source_id, parent_addr, kind, title, section_num, path, text, url, hash
              FROM specgraph.chapters WHERE addr = ? AND status = 'live'`,
        params: [opts.addr],
    }) as any[];
    const r = rows[0];
    if (!r) return null;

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
        realm: String(r.realm),
        sourceId: String(r.source_id),
        parentAddr: r.parent_addr ?? null,
        kind: String(r.kind),
        title: String(r.title),
        sectionNum: r.section_num ?? null,
        path: Array.isArray(r.path) ? r.path : [],
        text: String(r.text),
        url: r.url ?? null,
        hash: String(r.hash),
        children,
        concepts,
    };
}
