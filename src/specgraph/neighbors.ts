/**
 * Traverses the SpecGraph concept neighborhood (1–2 hops) around a concept by id or name
 *
 * Compact agent-friendly graph walk: returns the focal concept, connected neighbor concepts,
 * and edges with their `rel`, `detail` description, and `confidence`.
 *
 * @param opts.id Exact concept id, e.g. "fhir/c/conditional-update"
 * @param opts.name Concept name or alias when `id` is omitted
 * @param opts.realm Optional realm filter for name lookup @default "fhir"
 * @param opts.rel Optional relation filter, e.g. "uses", "is-a", "constrains"
 * @param opts.direction Traversal direction: "both", "out", or "in" @default "both"
 * @param opts.depth Hop depth (1 or 2) @default 1 @minimum 1 @maximum 2
 * @param opts.limit Maximum edges returned @default 40 @minimum 1 @maximum 200
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    id?: string;
    name?: string;
    realm?: string;
    rel?: string;
    direction?: "both" | "out" | "in";
    depth?: number;
    limit?: number;
}): Promise<{
    center: { id: string; name: string; kind: string; category: string | null; definition: string | null; homeAddr: string | null };
    edges: Array<{ hop: number; fromId: string; fromName: string; rel: string; toId: string; toName: string; detail: string | null; confidence: number }>;
    neighbors: Array<{ id: string; name: string; kind: string; category: string | null; definition: string | null }>;
} | null> {
    let cid = opts.id;
    if (!cid && opts.name) {
        const norm = opts.name.toLowerCase().replace(/^fhir\s+/i, "").replace(/[^a-z0-9._-]+/g, " ").replace(/\s+/g, " ").trim();
        const a = await ctx.fns.procs.db.select({
            sql: `SELECT concept_id FROM specgraph.concept_aliases WHERE norm = ? ${opts.realm ? "AND realm = ?" : ""} LIMIT 1`,
            params: opts.realm ? [norm, opts.realm] : [norm],
        }) as any[];
        cid = a[0]?.concept_id;
        if (!cid) {
            const c = await ctx.fns.procs.db.select({
                sql: `SELECT id FROM specgraph.concepts WHERE status = 'live' AND norm = ? ${opts.realm ? "AND realm = ?" : ""} LIMIT 1`,
                params: opts.realm ? [norm, opts.realm] : [norm],
            }) as any[];
            cid = c[0]?.id;
        }
    }
    if (!cid) return null;

    const cRows = await ctx.fns.procs.db.select({
        sql: `SELECT id, name, kind, category, definition, home_addr FROM specgraph.concepts WHERE id = ?`,
        params: [cid],
    }) as any[];
    const center = cRows[0];
    if (!center) return null;

    const dir = opts.direction ?? "both";
    const depth = Math.min(2, Math.max(1, opts.depth ?? 1));
    const limit = Math.min(200, Math.max(1, opts.limit ?? 40));

    const seenEdges = new Set<string>();
    const edges: Array<{ hop: number; fromId: string; fromName: string; rel: string; toId: string; toName: string; detail: string | null; confidence: number }> = [];
    const neighborMap = new Map<string, { id: string; name: string; kind: string; category: string | null; definition: string | null }>();
    let frontier = [String(center.id)];
    const visited = new Set<string>(frontier);

    for (let hop = 1; hop <= depth && frontier.length > 0 && edges.length < limit; hop++) {
        const ph = frontier.map(() => "?").join(",");
        const conds: string[] = [];
        const params: unknown[] = [];
        if (dir === "both" || dir === "out") { conds.push(`r.from_id IN (${ph})`); params.push(...frontier); }
        if (dir === "both" || dir === "in") { conds.push(`r.to_id IN (${ph})`); params.push(...frontier); }
        const relCond = opts.rel ? "AND r.rel = ?" : "";
        if (opts.rel) params.push(opts.rel);

        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT r.from_id, f.name AS from_name, f.kind AS from_kind, f.category AS from_cat, f.definition AS from_def,
                         r.rel, r.to_id, t.name AS to_name, t.kind AS to_kind, t.category AS to_cat, t.definition AS to_def,
                         r.detail, r.confidence
                  FROM specgraph.relations r
                  JOIN specgraph.concepts f ON f.id = r.from_id
                  JOIN specgraph.concepts t ON t.id = r.to_id
                  WHERE r.status = 'live' AND f.status = 'live' AND t.status = 'live'
                    AND (${conds.join(" OR ")}) ${relCond}
                  ORDER BY r.confidence DESC, r.rel, t.name
                  LIMIT ${limit - edges.length}`,
            params,
        }) as any[];

        const nextFrontier: string[] = [];
        for (const r of rows) {
            const key = `${r.from_id}|${r.rel}|${r.to_id}`;
            if (seenEdges.has(key)) continue;
            seenEdges.add(key);
            edges.push({
                hop,
                fromId: String(r.from_id),
                fromName: String(r.from_name),
                rel: String(r.rel),
                toId: String(r.to_id),
                toName: String(r.to_name),
                detail: r.detail ?? null,
                confidence: Number(r.confidence ?? 1),
            });
            for (const [id, name, kind, cat, def] of [
                [r.from_id, r.from_name, r.from_kind, r.from_cat, r.from_def],
                [r.to_id, r.to_name, r.to_kind, r.to_cat, r.to_def],
            ] as const) {
                const sid = String(id);
                if (sid !== String(center.id) && !neighborMap.has(sid)) {
                    neighborMap.set(sid, { id: sid, name: String(name), kind: String(kind), category: cat ?? null, definition: def ?? null });
                }
                if (!visited.has(sid)) {
                    visited.add(sid);
                    nextFrontier.push(sid);
                }
            }
        }
        frontier = nextFrontier;
    }

    return {
        center: {
            id: String(center.id),
            name: String(center.name),
            kind: String(center.kind),
            category: center.category ?? null,
            definition: center.definition ?? null,
            homeAddr: center.home_addr ?? null,
        },
        edges,
        neighbors: [...neighborMap.values()],
    };
}
