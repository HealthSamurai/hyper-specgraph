/**
 * Runs deterministic rule-based deduplication epoch over live concepts in a realm
 *
 * Inspired by `fhir-onotology` merge epochs (identity-case + rule-patterns): groups concepts whose
 * canonical key matches after stripping leading "FHIR ", trailing " interaction"/" resource"/" datatype",
 * and simple English plurals. Keeps the concept with more chapter mentions (tie-break: shorter Title Case name),
 * logs every merge in `specgraph.merge_decisions`, moves `chapter_concepts`, `relations`, and `concept_aliases`,
 * and marks duplicates `status = 'merged', merged_into = survivor` (reversible).
 *
 * @param opts.realm Realm to deduplicate @default "fhir"
 * @param opts.dryRun Preview merge candidates without modifying the database @default true
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    realm?: string;
    dryRun?: boolean;
}): Promise<{
    realm: string;
    dryRun: boolean;
    groupsFound: number;
    mergedCount: number;
    merges: Array<{ keep: string; keepName: string; drop: string; dropName: string; reason: string }>;
}> {
    const realm = opts.realm ?? "fhir";
    const dryRun = opts.dryRun ?? true;

    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT c.id, c.name, c.norm, c.kind,
                     (SELECT count(*) FROM specgraph.chapter_concepts cc WHERE cc.concept_id = c.id) AS mentions
              FROM specgraph.concepts c
              WHERE c.realm = ? AND c.status = 'live'`,
        params: [realm],
    }) as Array<{ id: string; name: string; norm: string; kind: string; mentions: number }>;

    const canonicalKey = (name: string): string => {
        const trimmed = name.trim();
        // Keep FHIR search parameters (_elements, _include) and all-caps acronyms (HTTPS) intact
        if (trimmed.startsWith("_") || /^[A-Z0-9-]+$/.test(trimmed)) return trimmed.toLowerCase();
        let s = trimmed.toLowerCase();
        s = s.replace(/^fhir\s+/, "");
        s = s.replace(/\s+(interaction|resource|datatype|data type|operation)$/i, "");
        s = s.replace(/[^a-z0-9]+/g, " ").trim();
        // Simple singularization for longer English nouns
        s = s.split(" ").map(w => {
            if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
            if (w.length > 5 && w.endsWith("s") && !/(ss|us|is|os)$/.test(w)) return w.slice(0, -1);
            return w;
        }).join(" ");
        return s;
    };

    const groups = new Map<string, typeof rows>();
    for (const r of rows) {
        const k = canonicalKey(r.name);
        if (!k) continue;
        const g = groups.get(k) ?? [];
        g.push(r);
        groups.set(k, g);
    }

    const merges: Array<{ keep: string; keepName: string; drop: string; dropName: string; reason: string }> = [];
    let groupsFound = 0;

    for (const [key, list] of groups) {
        if (list.length < 2) continue;
        groupsFound++;
        list.sort((a, b) => Number(b.mentions) - Number(a.mentions) || a.name.length - b.name.length || a.name.localeCompare(b.name));
        const keep = list[0]!;
        for (let i = 1; i < list.length; i++) {
            const drop = list[i]!;
            const reason = `rule-epoch: canonical key "${key}"`;
            merges.push({ keep: keep.id, keepName: keep.name, drop: drop.id, dropName: drop.name, reason });

            if (!dryRun) {
                await ctx.fns.procs.db.run({
                    sql: `UPDATE specgraph.chapter_concepts SET concept_id = ? WHERE concept_id = ?`,
                    params: [keep.id, drop.id],
                });
                // Move outgoing relations (ignoring conflicts)
                await ctx.fns.procs.db.run({
                    sql: `INSERT INTO specgraph.relations (from_id, rel, to_id, detail, origin, confidence, status)
                          SELECT ?, rel, to_id, detail, origin, confidence, status FROM specgraph.relations
                          WHERE from_id = ? AND to_id <> ?
                          ON CONFLICT (from_id, rel, to_id) DO NOTHING`,
                    params: [keep.id, drop.id, keep.id],
                });
                await ctx.fns.procs.db.run({
                    sql: `INSERT INTO specgraph.relations (from_id, rel, to_id, detail, origin, confidence, status)
                          SELECT from_id, rel, ?, detail, origin, confidence, status FROM specgraph.relations
                          WHERE to_id = ? AND from_id <> ?
                          ON CONFLICT (from_id, rel, to_id) DO NOTHING`,
                    params: [keep.id, drop.id, keep.id],
                });
                await ctx.fns.procs.db.run({
                    sql: `UPDATE specgraph.relations SET status = 'merged' WHERE from_id = ? OR to_id = ?`,
                    params: [drop.id, drop.id],
                });
                await ctx.fns.procs.db.run({
                    sql: `UPDATE specgraph.concept_aliases SET concept_id = ?, source = 'merge' WHERE concept_id = ?`,
                    params: [keep.id, drop.id],
                });
                await ctx.fns.procs.db.run({
                    sql: `UPDATE specgraph.concepts SET status = 'merged', merged_into = ?, updated_at = now() WHERE id = ?`,
                    params: [keep.id, drop.id],
                });
                await ctx.fns.procs.db.run({
                    sql: `INSERT INTO specgraph.merge_decisions (realm, left_id, right_id, verdict, prob, reason, decided_by, applied_at)
                          VALUES (?, ?, ?, 'merge', 1.0, ?, 'rule-epoch', now())
                          ON CONFLICT (left_id, right_id) DO UPDATE SET applied_at = now(), reason = EXCLUDED.reason`,
                    params: [realm, keep.id, drop.id, reason],
                });
            }
        }
    }

    return { realm, dryRun, groupsFound, mergedCount: dryRun ? 0 : merges.length, merges: merges.slice(0, 50) };
}
