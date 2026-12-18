/**
 * Runs an LLM-judged deduplication & taxonomy epoch over candidate concept pairs in a realm
 *
 * Uses deterministic blocking (shared rare tokens, substring containment, HTTP code / header
 * normalization, and short Levenshtein distance) to find candidate pairs not yet in `merge_decisions`,
 * then asks ChatGPT (`codex:gpt-6.1-terra` by default) in batches to classify each pair as
 * `merge`, `is-a`, `related`, or `distinct` with a probability and short reason.
 * Applies `merge` and `is-a` verdicts at or above `minProb` and logs every verdict in `merge_decisions`.
 *
 * @param opts.realm Realm to deduplicate @default "fhir"
 * @param opts.model ChatGPT/LLM model for judging pairs @default "codex:gpt-6.1-terra"
 * @param opts.maxPairs Maximum candidate pairs to judge in this epoch @default 60 @minimum 1 @maximum 300
 * @param opts.batchSize Pairs per LLM request @default 20 @minimum 5 @maximum 40
 * @param opts.minProb Minimum probability to auto-apply merge/is-a @default 0.85 @minimum 0.5 @maximum 1
 * @param opts.dryRun Judge and log candidates without applying merges @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    realm?: string;
    model?: string;
    maxPairs?: number;
    batchSize?: number;
    minProb?: number;
    dryRun?: boolean;
}): Promise<{
    realm: string;
    model: string;
    candidatesFound: number;
    judged: number;
    merged: number;
    taxonomyAdded: number;
    distinct: number;
    review: number;
    appliedMerges: Array<{ keep: string; drop: string; prob: number; reason: string }>;
    appliedTaxonomy: Array<{ child: string; parent: string; prob: number; reason: string }>;
}> {
    const realm = opts.realm ?? "fhir";
    const model = opts.model ?? "codex:gpt-6.1-terra";
    const maxPairs = Math.min(300, Math.max(1, opts.maxPairs ?? 60));
    const batchSize = Math.min(40, Math.max(5, opts.batchSize ?? 20));
    const minProb = opts.minProb ?? 0.85;
    const dryRun = opts.dryRun ?? false;

    const concepts = await ctx.fns.procs.db.select({
        sql: `SELECT c.id, c.name, c.norm, c.kind, c.definition,
                     (SELECT count(*) FROM specgraph.chapter_concepts cc WHERE cc.concept_id = c.id) AS mentions
              FROM specgraph.concepts c
              WHERE c.realm = ? AND c.status = 'live'
              ORDER BY mentions DESC, c.name`,
        params: [realm],
    }) as Array<{ id: string; name: string; norm: string; kind: string; definition: string | null; mentions: number }>;

    const decidedRows = await ctx.fns.procs.db.select({
        sql: `SELECT left_id, right_id FROM specgraph.merge_decisions WHERE realm = ?`,
        params: [realm],
    }) as Array<{ left_id: string; right_id: string }>;
    const decided = new Set<string>();
    for (const d of decidedRows) {
        decided.add(`${d.left_id}|${d.right_id}`);
        decided.add(`${d.right_id}|${d.left_id}`);
    }

    const STOP = new Set(["the", "of", "in", "for", "and", "or", "to", "a", "an", "by", "with", "on", "at", "fhir", "resource", "resources", "type", "types", "data", "system", "code", "codes", "value", "values"]);
    const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]+/g, " ").trim().split(/\s+/).filter(w => w.length >= 2 && !STOP.has(w));

    const lev = (a: string, b: string): number => {
        if (Math.abs(a.length - b.length) > 2) return 99;
        const m = a.length, n = b.length;
        let prev = Array.from({ length: n + 1 }, (_, i) => i);
        for (let i = 1; i <= m; i++) {
            const cur = [i];
            for (let j = 1; j <= n; j++) {
                cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
            }
            prev = cur;
        }
        return prev[n]!;
    };

    type Cand = { left: typeof concepts[number]; right: typeof concepts[number]; score: number; signal: string };
    const cands: Cand[] = [];
    const seenPair = new Set<string>();
    const tokMap = new Map(concepts.map(c => [c.id, new Set(tokens(c.name))]));

    for (let i = 0; i < concepts.length; i++) {
        const a = concepts[i]!;
        const ta = tokMap.get(a.id)!;
        const na = a.name.toLowerCase().trim();
        for (let j = i + 1; j < concepts.length; j++) {
            const b = concepts[j]!;
            const pairKey = `${a.id}|${b.id}`;
            if (decided.has(pairKey) || seenPair.has(pairKey)) continue;

            const tb = tokMap.get(b.id)!;
            const nb = b.name.toLowerCase().trim();
            let score = 0;
            let signal = "";

            // 1. Short edit distance on names >= 5 chars
            if (na.length >= 5 && nb.length >= 5 && lev(na, nb) <= 2) {
                score = 0.95;
                signal = "edit-distance";
            } else {
                // 2. HTTP status code match (e.g. "HTTP 400" vs "400 Bad Request")
                const ca = na.match(/\b([1-5]\d\d)\b/)?.[1];
                const cb = nb.match(/\b([1-5]\d\d)\b/)?.[1];
                if (ca && cb && ca === cb) {
                    score = 0.92;
                    signal = `http-${ca}`;
                }
            }

            // 3. Token Jaccard / containment
            if (!score && ta.size > 0 && tb.size > 0) {
                let inter = 0;
                for (const t of ta) if (tb.has(t)) inter++;
                if (inter > 0) {
                    const union = ta.size + tb.size - inter;
                    const jaccard = inter / union;
                    const minSize = Math.min(ta.size, tb.size);
                    const subset = inter === minSize && Math.abs(ta.size - tb.size) <= 2;
                    if (jaccard >= 0.5) {
                        score = 0.6 + jaccard * 0.3;
                        signal = "token-overlap";
                    } else if (subset && minSize >= 1 && (a.kind === b.kind || /header|status|param|interaction|operation/i.test(`${na} ${nb}`))) {
                        score = 0.72;
                        signal = "token-subset";
                    }
                }
            }

            if (score > 0) {
                seenPair.add(pairKey);
                cands.push({ left: a, right: b, score, signal });
            }
        }
    }

    // 4. Semantic kNN blocking via pgvector HNSW index (specgraph_concepts_vec) in small LATERAL batches
    // Never do an O(n^2) self-join; each batch of 100 concepts takes ~60ms via Index Scan on specgraph_concepts_vec.
    const byId = new Map(concepts.map(c => [c.id, c]));
    const batchStep = 100;
    const maxBatches = Math.min(8, Math.ceil((maxPairs * 2) / batchStep));
    for (let bIdx = 0; bIdx < maxBatches; bIdx++) {
        const vecPairs = await ctx.fns.procs.db.select({
            sql: `WITH batch AS (
                    SELECT id, embedding
                    FROM specgraph.concepts
                    WHERE realm = ? AND status = 'live' AND embedding IS NOT NULL
                    ORDER BY cid DESC
                    LIMIT ? OFFSET ?
                  )
                  SELECT LEAST(a.id, nn.id) AS left_id,
                         GREATEST(a.id, nn.id) AS right_id,
                         (1 - nn.dist) AS sim
                  FROM batch a
                  CROSS JOIN LATERAL (
                    SELECT b.id, b.realm, (b.embedding <=> a.embedding) AS dist
                    FROM specgraph.concepts b
                    WHERE b.status = 'live' AND b.embedding IS NOT NULL
                    ORDER BY b.embedding <=> a.embedding
                    LIMIT 6
                  ) nn
                  WHERE nn.id <> a.id AND nn.realm = ? AND nn.dist <= 0.24`,
            params: [realm, batchStep, bIdx * batchStep, realm],
        }) as Array<{ left_id: string; right_id: string; sim: number }>;
        for (const vp of vecPairs) {
            const pairKey = `${vp.left_id}|${vp.right_id}`;
            if (decided.has(pairKey) || seenPair.has(pairKey)) continue;
            const a = byId.get(vp.left_id), b = byId.get(vp.right_id);
            if (!a || !b) continue;
            seenPair.add(pairKey);
            cands.push({ left: a, right: b, score: Number(vp.sim), signal: `vec-${Number(vp.sim).toFixed(2)}` });
        }
        if (cands.length >= maxPairs * 3) break;
    }

    cands.sort((x, y) => y.score - x.score || (Number(y.left.mentions) + Number(y.right.mentions)) - (Number(x.left.mentions) + Number(x.right.mentions)));
    const batchCands = cands.slice(0, maxPairs);

    let judged = 0, merged = 0, taxonomyAdded = 0, distinct = 0, review = 0;
    const appliedMerges: Array<{ keep: string; drop: string; prob: number; reason: string }> = [];
    const appliedTaxonomy: Array<{ child: string; parent: string; prob: number; reason: string }> = [];

    const system = `You are a strict Knowledge Graph deduplication judge for technical specifications (realm: ${realm}).
For each candidate pair (left, right), decide:
- "merge": they refer to the EXACT same concept (e.g. "HTTP 400" and "400 Bad Request", "ETag" and "ETag Header", "Conditional Update" and "Conditional Update Operation"). Pick the cleaner canonical name as "keep" ("left" or "right").
- "is-a": one is a specific subtype/specialization of the other (e.g. "Conditional Update" is-a "Update"). Set "child" ("left" or "right").
- "related": distinct concepts that are merely related.
- "distinct": unrelated or clearly separate concepts (e.g. "HTTP" vs "HTTPS", "_include" vs "_revinclude", "Read" vs "Vread").

Return ONLY a single JSON object (no markdown fences):
{ "decisions": [ { "idx": 0, "verdict": "merge|is-a|related|distinct", "keep": "left|right", "child": "left|right", "prob": 0.95, "reason": "short 5-12 word reason" } ] }`;

    for (let start = 0; start < batchCands.length; start += batchSize) {
        const slice = batchCands.slice(start, start + batchSize);
        const user = JSON.stringify(slice.map((c, idx) => ({
            idx,
            signal: c.signal,
            left: { name: c.left.name, kind: c.left.kind, mentions: Number(c.left.mentions), def: (c.left.definition ?? "").slice(0, 140) },
            right: { name: c.right.name, kind: c.right.kind, mentions: Number(c.right.mentions), def: (c.right.definition ?? "").slice(0, 140) },
        })));

        const res: any = await ctx.fns.llm.call({ model, system, user });
        const raw = String(res?.text ?? res?.content ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
        const fb = raw.indexOf("{"), lb = raw.lastIndexOf("}");
        const parsed = JSON.parse(fb >= 0 && lb > fb ? raw.slice(fb, lb + 1) : raw);
        const decisions = Array.isArray(parsed?.decisions) ? parsed.decisions : [];

        for (const d of decisions) {
            const cand = slice[Number(d.idx)];
            if (!cand) continue;
            const verdict = ["merge", "is-a", "related", "distinct"].includes(d.verdict) ? String(d.verdict) : "distinct";
            const prob = Math.min(1, Math.max(0, Number(d.prob ?? 0.5)));
            const reason = String(d.reason ?? "").slice(0, 200);
            judged++;

            if (verdict === "merge" && prob >= minProb) {
                const keep = d.keep === "right" ? cand.right : cand.left;
                const drop = d.keep === "right" ? cand.left : cand.right;
                if (!dryRun) {
                    const m = await ctx.fns.specgraph.mergeConcepts({
                        keep: keep.id,
                        drop: drop.id,
                        reason,
                        decidedBy: model,
                        prob,
                    });
                    if (m.ok) {
                        merged++;
                        appliedMerges.push({ keep: keep.name, drop: drop.name, prob, reason });
                    }
                } else {
                    appliedMerges.push({ keep: keep.name, drop: drop.name, prob, reason });
                }
            } else if (verdict === "is-a" && prob >= minProb) {
                const child = d.child === "right" ? cand.right : cand.left;
                const parent = d.child === "right" ? cand.left : cand.right;
                if (!dryRun) {
                    await ctx.fns.procs.db.run({
                        sql: `INSERT INTO specgraph.relations (from_id, rel, to_id, detail, origin, confidence, status)
                              VALUES (?, 'is-a', ?, ?, 'llm', ?, 'live')
                              ON CONFLICT (from_id, rel, to_id) DO UPDATE SET
                                detail = COALESCE(EXCLUDED.detail, specgraph.relations.detail),
                                confidence = GREATEST(specgraph.relations.confidence, EXCLUDED.confidence)`,
                        params: [child.id, parent.id, reason, prob],
                    });
                    await ctx.fns.procs.db.run({
                        sql: `INSERT INTO specgraph.merge_decisions (realm, left_id, right_id, verdict, prob, reason, decided_by, applied_at)
                              VALUES (?, ?, ?, 'is-a', ?, ?, ?, now())
                              ON CONFLICT (left_id, right_id) DO NOTHING`,
                        params: [realm, child.id, parent.id, prob, reason, model],
                    });
                    taxonomyAdded++;
                }
                appliedTaxonomy.push({ child: child.name, parent: parent.name, prob, reason });
            } else {
                if (verdict === "merge" || verdict === "is-a") review++;
                else distinct++;
                if (!dryRun) {
                    await ctx.fns.procs.db.run({
                        sql: `INSERT INTO specgraph.merge_decisions (realm, left_id, right_id, verdict, prob, reason, decided_by)
                              VALUES (?, ?, ?, ?, ?, ?, ?)
                              ON CONFLICT (left_id, right_id) DO NOTHING`,
                        params: [realm, cand.left.id, cand.right.id, verdict, prob, reason, model],
                    });
                }
            }
        }
    }

    return {
        realm,
        model,
        candidatesFound: cands.length,
        judged,
        merged,
        taxonomyAdded,
        distinct,
        review,
        appliedMerges,
        appliedTaxonomy,
    };
}
