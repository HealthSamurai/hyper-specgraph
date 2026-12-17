/**
 * Lists all SpecGraph realms with source, page, chapter, and concept counts
 */
export default async function (ctx: Context, _session: Session | null, _opts: Record<string, never>): Promise<Array<{
    realm: string;
    sources: number;
    pages: number;
    chapters: number;
    concepts: number;
}>> {
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT s.realm,
                     count(DISTINCT s.id) AS sources,
                     count(DISTINCT (c.source_id || ':' || c.file)) FILTER (WHERE c.status = 'live') AS pages,
                     count(c.addr) FILTER (WHERE c.status = 'live') AS chapters,
                     (SELECT count(*) FROM specgraph.concepts co WHERE co.realm = s.realm AND co.status = 'live') AS concepts
              FROM specgraph.sources s
              LEFT JOIN specgraph.chapters c ON c.source_id = s.id
              GROUP BY s.realm
              ORDER BY s.realm`,
        params: [],
    }) as any[];
    return rows.map(r => ({
        realm: String(r.realm),
        sources: Number(r.sources ?? 0),
        pages: Number(r.pages ?? 0),
        chapters: Number(r.chapters ?? 0),
        concepts: Number(r.concepts ?? 0),
    }));
}
