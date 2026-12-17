/**
 * Version-aware hybrid (BM25 + pgvector RRF) and reliable prefix search across SpecGraph chapters
 *
 * Uses ParadeDB `pg_search` BM25 + OpenAI `text-embedding-3-large` pgvector kNN fused via RRF by default.
 * Prefix mode (`prefix: true` or trailing `*`) uses `pg_trgm`-indexed case-insensitive prefix matching
 * across every query word so truncated/multi-word prefixes like `slic* discriminat*` work reliably.
 *
 * @param opts.query Search words (trailing `*` or `prefix: true` enables prefix matching)
 * @param opts.prefix Enable prefix matching on every query word @default false
 * @param opts.hybrid Fuse BM25 with pgvector kNN semantic search via RRF @default true
 * @param opts.realm Filter by realm, e.g. "fhir", "omop"
 * @param opts.version Filter by version tag, e.g. "r4", "r5", "r6"
 * @param opts.sourceId Filter by source id, e.g. "r4"
 * @param opts.addrPrefix Restrict to a page or chapter prefix, e.g. "fhir/r4/http"
 * @param opts.kind Filter by chapter kind, e.g. "heading", "page", "resource"
 * @param opts.limit Maximum hits to return @default 15 @minimum 1 @maximum 100
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    query: string;
    prefix?: boolean;
    hybrid?: boolean;
    realm?: string;
    version?: string;
    sourceId?: string;
    addrPrefix?: string;
    kind?: string;
    limit?: number;
}): Promise<{
    total: number;
    mode: "bm25" | "prefix" | "hybrid";
    hits: Array<{
        addr: string;
        topicKey: string | null;
        realm: string;
        version: string | null;
        sourceId: string;
        kind: string;
        title: string;
        sectionNum: string | null;
        path: string[];
        chars: number;
        url: string | null;
        score: number;
        snippet: string;
        citation: string;
    }>;
}> {
    const q = opts.query.trim();
    const limit = Math.min(100, Math.max(1, opts.limit ?? 15));
    if (!q) return { total: 0, mode: "bm25", hits: [] };

    const usePrefix = Boolean(opts.prefix) || /\*/.test(q);
    const terms = q.split(/\s+/).map(t => t.replace(/^\*+|\*+$/g, "").trim()).filter(Boolean);

    const baseFilters = (where: string[], params: unknown[]) => {
        if (opts.realm) { where.push("c.realm = ?"); params.push(opts.realm); }
        if (opts.version) { where.push("c.version = ?"); params.push(opts.version); }
        if (opts.sourceId) { where.push("c.source_id = ?"); params.push(opts.sourceId); }
        if (opts.addrPrefix) { where.push("(c.addr = ? OR c.addr LIKE ?)"); params.push(opts.addrPrefix, `${opts.addrPrefix}%`); }
        if (opts.kind) { where.push("c.kind = ?"); params.push(opts.kind); }
    };

    const runPrefix = async () => {
        const where: string[] = ["c.status = 'live'"];
        const params: unknown[] = [];
        const scoreParts: string[] = [];
        const scoreParams: unknown[] = [];
        for (const t of terms) {
            const pat = `%${t}%`;
            where.push(`(c.title ILIKE ? OR c.text ILIKE ?)`);
            params.push(pat, pat);
            scoreParts.push(`CASE WHEN c.title ILIKE ? THEN 10.0 ELSE 1.0 END`);
            scoreParams.push(pat);
        }
        baseFilters(where, params);
        const scoreExpr = scoreParts.length ? scoreParts.join(" + ") : "1.0";
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT c.addr, c.topic_key, c.realm, c.version, c.source_id, c.kind, c.title, c.section_num, c.path, c.url, c.text,
                         length(c.text) AS chars,
                         NULL::text AS snippet,
                         (${scoreExpr}) AS score
                  FROM specgraph.chapters c
                  WHERE ${where.join(" AND ")}
                  ORDER BY score DESC, c.version, c.ord
                  LIMIT ${limit}`,
            params: [...scoreParams, ...params],
        }) as any[];
        const cntRow = ((await ctx.fns.procs.db.select({
            sql: `SELECT count(*) AS total FROM specgraph.chapters c WHERE ${where.join(" AND ")}`,
            params,
        }) as any[]))[0];
        return { rows, total: Number(cntRow?.total ?? rows.length) };
    };

    const runBm25 = async () => {
        const where: string[] = ["c.status = 'live'", `(c.title ||| ?::pdb.boost(3) OR c.text ||| ?)`];
        const params: unknown[] = [q, q];
        baseFilters(where, params);
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT c.addr, c.topic_key, c.realm, c.version, c.source_id, c.kind, c.title, c.section_num, c.path, c.url, c.text,
                         length(c.text) AS chars,
                         pdb.snippet(c.text, start_tag => '⟦', end_tag => '⟧', max_num_chars => 240) AS snippet,
                         pdb.score(c.id) AS score
                  FROM specgraph.chapters c
                  WHERE ${where.join(" AND ")}
                  ORDER BY score DESC, c.source_id, c.ord
                  LIMIT ${limit}`,
            params,
        }) as any[];
        const cntRow = ((await ctx.fns.procs.db.select({
            sql: `SELECT count(*) AS total FROM specgraph.chapters c WHERE ${where.join(" AND ")}`,
            params,
        }) as any[]))[0];
        return { rows, total: Number(cntRow?.total ?? rows.length) };
    };

    let mode: "bm25" | "prefix" | "hybrid" = usePrefix ? "prefix" : "bm25";
    let res = usePrefix ? await runPrefix() : await runBm25();
    if (!res.rows.length && !usePrefix && terms.length) {
        res = await runPrefix();
        if (res.rows.length) mode = "prefix";
    }

    let { rows, total } = res;

    // Hybrid RRF fusion with pgvector cosine kNN (default on unless prefix-only or explicitly disabled)
    const wantHybrid = opts.hybrid ?? !usePrefix;
    if (wantHybrid) {
        try {
            const emb = await ctx.fns.specgraph.embed({ texts: [q] });
            const qVec = emb.vectors[0];
            if (qVec?.length) {
                const vWhere = ["c.status = 'live'", "c.embedding IS NOT NULL"];
                const vParams: unknown[] = [`[${qVec.join(",")}]`];
                baseFilters(vWhere, vParams);

                const vecRows = await ctx.fns.procs.db.select({
                    sql: `SELECT c.addr, c.topic_key, c.realm, c.version, c.source_id, c.kind, c.title, c.section_num, c.path, c.url, c.text,
                                 length(c.text) AS chars,
                                 NULL::text AS snippet,
                                 (1 - (c.embedding <=> ?::vector)) AS score
                          FROM specgraph.chapters c
                          WHERE ${vWhere.join(" AND ")}
                          ORDER BY c.embedding <=> ?::vector
                          LIMIT ${Math.max(limit * 2, 30)}`,
                    params: [...vParams, `[${qVec.join(",")}]`],
                }) as any[];

                if (vecRows.length) {
                    const K = 60;
                    const fused = new Map<string, { row: any; rrf: number }>();
                    rows.forEach((r, i) => fused.set(String(r.addr), { row: r, rrf: 1 / (K + i + 1) }));
                    vecRows.forEach((r, i) => {
                        const addr = String(r.addr);
                        const cur = fused.get(addr);
                        if (cur) cur.rrf += 1 / (K + i + 1);
                        else fused.set(addr, { row: r, rrf: 1 / (K + i + 1) });
                    });
                    const ranked = [...fused.values()].sort((a, b) => b.rrf - a.rrf);
                    rows = ranked.slice(0, limit).map(x => ({ ...x.row, score: x.rrf * 1000 }));
                    total = Math.max(total, ranked.length);
                    mode = "hybrid";
                }
            }
        } catch {
            // Graceful fallback to BM25/prefix
        }
    }

    const hits = rows.map(r => {
        const rawSnip = r.snippet || String(r.text || "").slice(0, 240);
        const pathArr: string[] = Array.isArray(r.path) ? r.path : [];
        return {
            addr: String(r.addr),
            topicKey: r.topic_key ?? null,
            realm: String(r.realm),
            version: r.version ?? null,
            sourceId: String(r.source_id),
            kind: String(r.kind),
            title: String(r.title),
            sectionNum: r.section_num ?? null,
            path: pathArr,
            chars: Number(r.chars ?? 0),
            url: r.url ?? null,
            score: Number(r.score ?? 0),
            snippet: String(rawSnip).replace(/[⟦⟧]/g, ""),
            citation: `${pathArr.join(" › ") || r.title} [${r.addr}]${r.url ? ` ${r.url}` : ""}`,
        };
    });
    return { total, mode, hits };
}
