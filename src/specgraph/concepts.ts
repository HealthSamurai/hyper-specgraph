/**
 * Lists or searches SpecGraph concepts by realm, version, kind, or query (BM25 + reliable prefix)
 *
 * Reused by both agents and `specgraph.conceptView`.
 *
 * @param opts.realm Optional realm filter, e.g. "fhir"
 * @param opts.version Optional version filter (concepts mentioned in chapters of that version), e.g. "r4", "r5", "r6"
 * @param opts.kind Optional concept kind filter, e.g. "resource", "header", "api"
 * @param opts.query Optional search query across concept name and definition (supports `*` prefix)
 * @param opts.prefix Enable prefix matching on query words @default false
 * @param opts.limit Maximum concepts returned @default 100 @minimum 1 @maximum 500
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    realm?: string;
    version?: string;
    kind?: string;
    query?: string;
    prefix?: boolean;
    limit?: number;
}): Promise<{
    kinds: Array<{ kind: string; count: number }>;
    concepts: Array<{
        id: string;
        realm: string;
        kind: string;
        name: string;
        definition: string | null;
        homeAddr: string | null;
        versions: string[];
        mentions: number;
        relations: number;
    }>;
}> {
    const realm = opts.realm?.trim() || null;
    const version = opts.version?.trim() || null;
    const kind = opts.kind?.trim() || null;
    const q = opts.query?.trim() || null;
    const limit = Math.min(500, Math.max(1, opts.limit ?? 100));

    const verExists = version
        ? `EXISTS (SELECT 1 FROM specgraph.chapter_concepts cc JOIN specgraph.chapters ch ON ch.addr = cc.chapter_addr WHERE cc.concept_id = c.id AND ch.version = ?)`
        : null;

    const kWhere = ["c.status = 'live'"];
    const kParams: unknown[] = [];
    if (realm) { kWhere.push("c.realm = ?"); kParams.push(realm); }
    if (verExists) { kWhere.push(verExists); kParams.push(version); }

    const kindRows = await ctx.fns.procs.db.select({
        sql: `SELECT c.kind, count(*) AS n FROM specgraph.concepts c WHERE ${kWhere.join(" AND ")} GROUP BY c.kind ORDER BY n DESC, c.kind`,
        params: kParams,
    }) as Array<{ kind: string; n: number }>;

    const run = async (asPrefix: boolean) => {
        const where = ["c.status = 'live'"];
        const params: unknown[] = [];
        if (realm) { where.push("c.realm = ?"); params.push(realm); }
        if (verExists) { where.push(verExists); params.push(version); }
        if (kind) { where.push("c.kind = ?"); params.push(kind); }
        if (q) {
            if (asPrefix) {
                const terms = q.split(/\s+/).map(t => t.replace(/^\*+|\*+$/g, "").trim()).filter(Boolean);
                for (const t of terms) {
                    where.push("(c.name ILIKE ? OR COALESCE(c.definition, '') ILIKE ?)");
                    params.push(`%${t}%`, `%${t}%`);
                }
            } else {
                where.push("(c.name ||| ?::pdb.boost(3) OR c.definition ||| ?)");
                params.push(q, q);
            }
        }
        return await ctx.fns.procs.db.select({
            sql: `SELECT c.id, c.realm, c.kind, c.name, c.definition, c.home_addr,
                         (SELECT COALESCE(array_agg(DISTINCT ch.version ORDER BY ch.version), '{}')
                          FROM specgraph.chapter_concepts cc JOIN specgraph.chapters ch ON ch.addr = cc.chapter_addr
                          WHERE cc.concept_id = c.id AND ch.version IS NOT NULL) AS versions,
                         (SELECT count(*) FROM specgraph.chapter_concepts cc WHERE cc.concept_id = c.id) AS mentions,
                         (SELECT count(*) FROM specgraph.relations r WHERE (r.from_id = c.id OR r.to_id = c.id) AND r.status = 'live') AS rels
                  FROM specgraph.concepts c
                  WHERE ${where.join(" AND ")}
                  ORDER BY ${q && !asPrefix ? "pdb.score(c.cid) DESC," : ""} mentions DESC, rels DESC, c.name
                  LIMIT ${limit}`,
            params,
        }) as any[];
    };

    const usePrefix = Boolean(opts.prefix) || Boolean(q && /\*/.test(q));
    let rows = await run(usePrefix);
    if (!rows.length && q && !usePrefix) rows = await run(true);

    return {
        kinds: kindRows.map(k => ({ kind: String(k.kind), count: Number(k.n) })),
        concepts: rows.map(c => ({
            id: String(c.id),
            realm: String(c.realm),
            kind: String(c.kind),
            name: String(c.name),
            definition: c.definition ?? null,
            homeAddr: c.home_addr ?? null,
            versions: Array.isArray(c.versions) ? c.versions.map(String) : [],
            mentions: Number(c.mentions ?? 0),
            relations: Number(c.relations ?? c.rels ?? 0),
        })),
    };
}
