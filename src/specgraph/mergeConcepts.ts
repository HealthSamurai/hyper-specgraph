/**
 * Merges one duplicate SpecGraph concept into a canonical survivor, moving mentions, relations, and aliases
 *
 * Reversible audit trail: logs the verdict in `specgraph.merge_decisions` and marks the duplicate
 * `status = 'merged', merged_into = keep` rather than deleting it.
 *
 * @param opts.keep Canonical survivor concept id
 * @param opts.drop Duplicate concept id to merge into `keep`
 * @param opts.reason Human or model explanation for the merge
 * @param opts.decidedBy Who decided: e.g. "rule-epoch", "codex:gpt-6.1-terra", or "human" @default "human"
 * @param opts.prob Confidence probability 0..1 @default 1.0
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    keep: string;
    drop: string;
    reason: string;
    decidedBy?: string;
    prob?: number;
}): Promise<{ ok: boolean; keep: string; drop: string; reason: string }> {
    if (opts.keep === opts.drop) return { ok: false, keep: opts.keep, drop: opts.drop, reason: "same concept" };

    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT id, realm, status, merged_into FROM specgraph.concepts WHERE id IN (?, ?)`,
        params: [opts.keep, opts.drop],
    }) as Array<{ id: string; realm: string; status: string; merged_into: string | null }>;
    const keepRow = rows.find(r => r.id === opts.keep);
    const dropRow = rows.find(r => r.id === opts.drop);
    if (!keepRow || !dropRow || dropRow.status !== "live") {
        return { ok: false, keep: opts.keep, drop: opts.drop, reason: "missing or already merged" };
    }
    const finalKeep = keepRow.merged_into ?? keepRow.id;
    if (finalKeep === opts.drop) return { ok: false, keep: finalKeep, drop: opts.drop, reason: "cycle avoided" };

    await ctx.fns.procs.db.run({
        sql: `UPDATE specgraph.chapter_concepts SET concept_id = ? WHERE concept_id = ?`,
        params: [finalKeep, opts.drop],
    });
    await ctx.fns.procs.db.run({
        sql: `INSERT INTO specgraph.relations (from_id, rel, to_id, detail, origin, confidence, status)
              SELECT ?, rel, to_id, detail, origin, confidence, status FROM specgraph.relations
              WHERE from_id = ? AND to_id <> ? AND status = 'live'
              ON CONFLICT (from_id, rel, to_id) DO UPDATE SET
                detail = COALESCE(specgraph.relations.detail, EXCLUDED.detail),
                confidence = GREATEST(specgraph.relations.confidence, EXCLUDED.confidence)`,
        params: [finalKeep, opts.drop, finalKeep],
    });
    await ctx.fns.procs.db.run({
        sql: `INSERT INTO specgraph.relations (from_id, rel, to_id, detail, origin, confidence, status)
              SELECT from_id, rel, ?, detail, origin, confidence, status FROM specgraph.relations
              WHERE to_id = ? AND from_id <> ? AND status = 'live'
              ON CONFLICT (from_id, rel, to_id) DO UPDATE SET
                detail = COALESCE(specgraph.relations.detail, EXCLUDED.detail),
                confidence = GREATEST(specgraph.relations.confidence, EXCLUDED.confidence)`,
        params: [finalKeep, opts.drop, finalKeep],
    });
    await ctx.fns.procs.db.run({
        sql: `UPDATE specgraph.relations SET status = 'merged' WHERE from_id = ? OR to_id = ?`,
        params: [opts.drop, opts.drop],
    });
    await ctx.fns.procs.db.run({
        sql: `UPDATE specgraph.concept_aliases SET concept_id = ?, source = 'merge' WHERE concept_id = ?`,
        params: [finalKeep, opts.drop],
    });
    await ctx.fns.procs.db.run({
        sql: `UPDATE specgraph.concepts SET status = 'merged', merged_into = ?, updated_at = now() WHERE id = ?`,
        params: [finalKeep, opts.drop],
    });
    await ctx.fns.procs.db.run({
        sql: `INSERT INTO specgraph.merge_decisions (realm, left_id, right_id, verdict, prob, reason, decided_by, applied_at)
              VALUES (?, ?, ?, 'merge', ?, ?, ?, now())
              ON CONFLICT (left_id, right_id) DO UPDATE SET
                verdict = 'merge', prob = EXCLUDED.prob, reason = EXCLUDED.reason, decided_by = EXCLUDED.decided_by, applied_at = now()`,
        params: [keepRow.realm, finalKeep, opts.drop, opts.prob ?? 1.0, opts.reason, opts.decidedBy ?? "human"],
    });

    return { ok: true, keep: finalKeep, drop: opts.drop, reason: opts.reason };
}
