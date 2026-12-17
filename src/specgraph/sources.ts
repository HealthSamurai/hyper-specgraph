/**
 * Lists SpecGraph sources, optionally filtered by realm, with page, chapter, and concept counts
 *
 * @param opts.realm Optional realm filter, e.g. "fhir", "omop", "openehr"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    realm?: string;
}): Promise<Array<{
    id: string;
    realm: string;
    kind: string;
    title: string;
    version: string | null;
    release: string | null;
    siteUrl: string | null;
    pages: number;
    chapters: number;
    concepts: number;
    syncedAt: string | null;
}>> {
    const realm = opts.realm?.trim() || null;
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT s.id, s.realm, s.kind, s.title, s.version, s.release, s.site_url, s.synced_at,
                     count(c.addr) FILTER (WHERE c.status = 'live') AS chapters,
                     count(DISTINCT c.file) FILTER (WHERE c.status = 'live') AS pages,
                     (SELECT count(DISTINCT cc.concept_id) FROM specgraph.chapter_concepts cc
                      JOIN specgraph.chapters ch ON ch.addr = cc.chapter_addr WHERE ch.source_id = s.id) AS concepts
              FROM specgraph.sources s
              LEFT JOIN specgraph.chapters c ON c.source_id = s.id
              ${realm ? "WHERE s.realm = ?" : ""}
              GROUP BY s.id
              ORDER BY s.realm, s.id`,
        params: realm ? [realm] : [],
    }) as any[];
    return rows.map(r => ({
        id: String(r.id),
        realm: String(r.realm),
        kind: String(r.kind),
        title: String(r.title),
        version: r.version ?? null,
        release: r.release ?? null,
        siteUrl: r.site_url ?? null,
        pages: Number(r.pages ?? 0),
        chapters: Number(r.chapters ?? 0),
        concepts: Number(r.concepts ?? 0),
        syncedAt: r.synced_at ? String(r.synced_at) : null,
    }));
}
