/**
 * Finds the shortest path between two SpecGraph concepts (up to 4 hops) with relation details at each step
 *
 * @param opts.from Starting concept id or name, e.g. "Conditional Update" or "fhir/c/conditional-update"
 * @param opts.to Target concept id or name, e.g. "OperationOutcome"
 * @param opts.realm Optional realm filter for name lookup @default "fhir"
 * @param opts.maxDepth Maximum hops to search @default 4 @minimum 1 @maximum 5
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    from: string;
    to: string;
    realm?: string;
    maxDepth?: number;
}): Promise<{
    found: boolean;
    from: { id: string; name: string } | null;
    to: { id: string; name: string } | null;
    hops: number;
    steps: Array<{ fromId: string; fromName: string; rel: string; direction: "out" | "in"; toId: string; toName: string; arrow: string; detail: string | null }>;
}> {
    const resolve = async (ref: string): Promise<{ id: string; name: string } | null> => {
        const byId = await ctx.fns.procs.db.select({
            sql: `SELECT id, name FROM specgraph.concepts WHERE id = ? AND status = 'live'`,
            params: [ref],
        }) as any[];
        if (byId[0]) return { id: String(byId[0].id), name: String(byId[0].name) };
        const norm = ref.toLowerCase().replace(/^fhir\s+/i, "").replace(/[^a-z0-9._-]+/g, " ").replace(/\s+/g, " ").trim();
        const a = await ctx.fns.procs.db.select({
            sql: `SELECT c.id, c.name FROM specgraph.concept_aliases a JOIN specgraph.concepts c ON c.id = a.concept_id
                  WHERE a.norm = ? ${opts.realm ? "AND a.realm = ?" : ""} AND c.status = 'live' LIMIT 1`,
            params: opts.realm ? [norm, opts.realm] : [norm],
        }) as any[];
        if (a[0]) return { id: String(a[0].id), name: String(a[0].name) };
        return null;
    };

    const start = await resolve(opts.from);
    const goal = await resolve(opts.to);
    if (!start || !goal) return { found: false, from: start, to: goal, hops: 0, steps: [] };
    if (start.id === goal.id) return { found: true, from: start, to: goal, hops: 0, steps: [] };

    const maxDepth = Math.min(5, Math.max(1, opts.maxDepth ?? 4));
    type Step = { prev: string; fromId: string; fromName: string; rel: string; direction: "out" | "in"; toId: string; toName: string; detail: string | null };
    const parent = new Map<string, Step>();
    const visited = new Set<string>([start.id]);
    let frontier = [start.id];

    for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
        const ph = frontier.map(() => "?").join(",");
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT r.from_id, f.name AS from_name, r.rel, r.to_id, t.name AS to_name, r.detail
                  FROM specgraph.relations r
                  JOIN specgraph.concepts f ON f.id = r.from_id
                  JOIN specgraph.concepts t ON t.id = r.to_id
                  WHERE r.status = 'live' AND f.status = 'live' AND t.status = 'live'
                    AND (r.from_id IN (${ph}) OR r.to_id IN (${ph}))`,
            params: [...frontier, ...frontier],
        }) as any[];

        const next: string[] = [];
        for (const r of rows) {
            const fId = String(r.from_id), tId = String(r.to_id);
            if (visited.has(fId) && !visited.has(tId)) {
                visited.add(tId);
                parent.set(tId, { prev: fId, fromId: fId, fromName: String(r.from_name), rel: String(r.rel), direction: "out", toId: tId, toName: String(r.to_name), detail: r.detail ?? null });
                if (tId === goal.id) break;
                next.push(tId);
            } else if (visited.has(tId) && !visited.has(fId)) {
                visited.add(fId);
                parent.set(fId, { prev: tId, fromId: fId, fromName: String(r.from_name), rel: String(r.rel), direction: "in", toId: tId, toName: String(r.to_name), detail: r.detail ?? null });
                if (fId === goal.id) break;
                next.push(fId);
            }
        }
        if (visited.has(goal.id)) {
            const steps: Array<{ fromId: string; fromName: string; rel: string; direction: "out" | "in"; toId: string; toName: string; arrow: string; detail: string | null }> = [];
            let cur = goal.id;
            while (cur !== start.id) {
                const st = parent.get(cur)!;
                const arrow = st.direction === "out"
                    ? `${st.fromName} --[${st.rel}]--> ${st.toName}`
                    : `${st.toName} <--[${st.rel}]-- ${st.fromName}`;
                steps.unshift({ fromId: st.fromId, fromName: st.fromName, rel: st.rel, direction: st.direction, toId: st.toId, toName: st.toName, arrow, detail: st.detail });
                cur = st.prev;
            }
            return { found: true, from: start, to: goal, hops: steps.length, steps };
        }
        frontier = next;
    }

    return { found: false, from: start, to: goal, hops: 0, steps: [] };
}
