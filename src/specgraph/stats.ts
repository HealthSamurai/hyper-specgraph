/**
 * Returns SpecGraph inventory counts by realm and source
 */
export default async function (ctx: Context, _session: Session | null, _opts: Record<string, never>): Promise<{
    sources: Array<{ id: string; realm: string; kind: string; title: string; version: string | null; chapters: number; pages: number; syncedAt: string | null }>;
    totals: { sources: number; chapters: number; concepts: number; relations: number; extractions: number };
}> {
    const sources = (await ctx.fns.procs.db.select({
        sql: `SELECT s.id, s.realm, s.kind, s.title, s.version, s.synced_at,
                     count(c.addr) FILTER (WHERE c.status = 'live') AS chapters,
                     count(DISTINCT c.file) FILTER (WHERE c.status = 'live') AS pages
              FROM specgraph.sources s
              LEFT JOIN specgraph.chapters c ON c.source_id = s.id
              GROUP BY s.id
              ORDER BY s.realm, s.id`,
        params: [],
    }) as any[]).map(r => ({
        id: String(r.id),
        realm: String(r.realm),
        kind: String(r.kind),
        title: String(r.title),
        version: r.version ?? null,
        chapters: Number(r.chapters ?? 0),
        pages: Number(r.pages ?? 0),
        syncedAt: r.synced_at ? String(r.synced_at) : null,
    }));

    const counts = (await ctx.fns.procs.db.select({
        sql: `SELECT
                (SELECT count(*) FROM specgraph.sources) AS sources,
                (SELECT count(*) FROM specgraph.chapters WHERE status = 'live') AS chapters,
                (SELECT count(*) FROM specgraph.concepts WHERE status = 'live') AS concepts,
                (SELECT count(*) FROM specgraph.relations WHERE status = 'live') AS relations,
                (SELECT count(*) FROM specgraph.extractions) AS extractions`,
        params: [],
    }) as any[])[0] ?? {};

    return {
        sources,
        totals: {
            sources: Number(counts.sources ?? 0),
            chapters: Number(counts.chapters ?? 0),
            concepts: Number(counts.concepts ?? 0),
            relations: Number(counts.relations ?? 0),
            extractions: Number(counts.extractions ?? 0),
        },
    };
}
