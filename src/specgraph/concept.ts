/**
 * Inspects a SpecGraph concept by id or name, including relations and citing chapters with quotes
 *
 * @param opts.id Exact concept id, e.g. "fhir/c/conditional-update"
 * @param opts.name Concept name or alias to look up when id is omitted
 * @param opts.realm Optional realm filter for name lookup @default "fhir"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    id?: string;
    name?: string;
    realm?: string;
}): Promise<{
    id: string;
    realm: string;
    kind: string;
    entityClass: string | null;
    category: string | null;
    name: string;
    definition: string | null;
    origin: string;
    homeAddr: string | null;
    outgoing: Array<{ rel: string; toId: string; toName: string; detail: string | null; confidence: number }>;
    incoming: Array<{ rel: string; fromId: string; fromName: string; detail: string | null; confidence: number }>;
    chapters: Array<{ addr: string; title: string; role: string; quote: string | null; verified: boolean; url: string | null }>;
} | null> {
    let cid = opts.id;
    if (!cid && opts.name) {
        const norm = opts.name.toLowerCase().replace(/^fhir\s+/i, "").replace(/[^a-z0-9._-]+/g, " ").replace(/\s+/g, " ").trim();
        const a = await ctx.fns.procs.db.select({
            sql: `SELECT concept_id FROM specgraph.concept_aliases WHERE norm = ? ${opts.realm ? "AND realm = ?" : ""} LIMIT 1`,
            params: opts.realm ? [norm, opts.realm] : [norm],
        }) as any[];
        cid = a[0]?.concept_id;
    }
    if (!cid) return null;

    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT id, realm, kind, entity_class, category, name, definition, origin, home_addr FROM specgraph.concepts WHERE id = ?`,
        params: [cid],
    }) as any[];
    const c = rows[0];
    if (!c) return null;

    const outgoing = (await ctx.fns.procs.db.select({
        sql: `SELECT r.rel, r.to_id, t.name AS to_name, r.detail, r.confidence
              FROM specgraph.relations r JOIN specgraph.concepts t ON t.id = r.to_id
              WHERE r.from_id = ? AND r.status = 'live' ORDER BY r.rel, t.name`,
        params: [c.id],
    }) as any[]).map(r => ({ rel: String(r.rel), toId: String(r.to_id), toName: String(r.to_name), detail: r.detail ?? null, confidence: Number(r.confidence) }));

    const incoming = (await ctx.fns.procs.db.select({
        sql: `SELECT r.rel, r.from_id, f.name AS from_name, r.detail, r.confidence
              FROM specgraph.relations r JOIN specgraph.concepts f ON f.id = r.from_id
              WHERE r.to_id = ? AND r.status = 'live' ORDER BY r.rel, f.name`,
        params: [c.id],
    }) as any[]).map(r => ({ rel: String(r.rel), fromId: String(r.from_id), fromName: String(r.from_name), detail: r.detail ?? null, confidence: Number(r.confidence) }));

    const chapters = (await ctx.fns.procs.db.select({
        sql: `SELECT cc.chapter_addr, ch.title, cc.role, cc.quote, cc.verified, ch.url
              FROM specgraph.chapter_concepts cc JOIN specgraph.chapters ch ON ch.addr = cc.chapter_addr
              WHERE cc.concept_id = ? ORDER BY cc.role, ch.addr`,
        params: [c.id],
    }) as any[]).map(r => ({
        addr: String(r.chapter_addr),
        title: String(r.title),
        role: String(r.role),
        quote: r.quote ?? null,
        verified: Boolean(r.verified),
        url: r.url ?? null,
    }));

    return {
        id: String(c.id),
        realm: String(c.realm),
        kind: String(c.kind),
        entityClass: c.entity_class ?? null,
        category: c.category ?? null,
        name: String(c.name),
        definition: c.definition ?? null,
        origin: String(c.origin),
        homeAddr: c.home_addr ?? null,
        outgoing,
        incoming,
        chapters,
    };
}
