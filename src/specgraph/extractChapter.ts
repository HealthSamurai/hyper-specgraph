/**
 * Runs cached LLM entity and relation extraction on one SpecGraph chapter (prompt v3)
 *
 * Inspired by `fhir-onotology` extraction prompt + strict quote verification: extracts a concise
 * `chapterSummary`, typed concepts (`entityClass`, `kind`, `category`, `role`: defined|described|mentioned,
 * `definition`, verbatim `quote`), and directed relations with light `detail` descriptions and quotes.
 * Cached in `specgraph.extractions` by `(chapter_addr, chapter_hash, model, prompt_ver)`.
 *
 * @param opts.addr Chapter address to extract from, e.g. "fhir/r4/http#cond-update"
 * @param opts.model Provider-qualified model id @default "codex:gpt-6-luna"
 * @param opts.promptVer Prompt version tag for caching @default "v3"
 * @param opts.specContext Optional extra context about the specification / IG naming prefix
 * @param opts.force Re-run even if a cached extraction exists @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    addr: string;
    model?: string;
    promptVer?: string;
    specContext?: string;
    force?: boolean;
}): Promise<{
    addr: string;
    cached: boolean;
    model: string;
    extractionId: number;
    chapterSummary: string | null;
    conceptsLinked: number;
    relationsLinked: number;
    verifiedQuotes: number;
    unverifiedQuotes: number;
}> {
    const model = opts.model ?? "codex:gpt-6-luna";
    const promptVer = opts.promptVer ?? "v3";

    const chRows = await ctx.fns.procs.db.select({
        sql: `SELECT c.addr, c.realm, c.source_id, s.title AS source_title, c.title, c.path, c.text, c.hash, c.summary
              FROM specgraph.chapters c
              JOIN specgraph.sources s ON s.id = c.source_id
              WHERE c.addr = ? AND c.status = 'live'`,
        params: [opts.addr],
    }) as any[];
    const ch = chRows[0];
    if (!ch) throw new Error(`Chapter not found: ${opts.addr}`);

    if (!opts.force) {
        const cached = await ctx.fns.procs.db.select({
            sql: `SELECT id FROM specgraph.extractions WHERE chapter_addr = ? AND chapter_hash = ? AND model = ? AND prompt_ver = ? AND status = 'ok'`,
            params: [ch.addr, ch.hash, model, promptVer],
        }) as any[];
        if (cached[0]) {
            const eid = Number(cached[0].id);
            const cCount = Number(((await ctx.fns.procs.db.select({ sql: `SELECT count(*) AS n FROM specgraph.chapter_concepts WHERE extraction_id = ?`, params: [eid] }) as any[])[0]?.n) ?? 0);
            const rCount = Number(((await ctx.fns.procs.db.select({ sql: `SELECT count(*) AS n FROM specgraph.relation_evidence WHERE extraction_id = ?`, params: [eid] }) as any[])[0]?.n) ?? 0);
            return { addr: ch.addr, cached: true, model, extractionId: eid, chapterSummary: ch.summary ?? null, conceptsLinked: cCount, relationsLinked: rCount, verifiedQuotes: cCount + rCount, unverifiedQuotes: 0 };
        }
    }

    const ALLOWED_KINDS = new Set([
        "resource", "canonical-resource", "datatype", "element", "operation", "searchparam",
        "api", "pattern", "feature", "profile", "valueset", "codesystem", "header", "statuscode",
        "specification", "tooling", "implementation", "domain", "concept",
    ]);
    const ALLOWED_CATS = new Set([
        "infrastructure", "conformance", "terminology", "clinical", "administration",
        "financial", "security", "exchange", "workflow", "medications",
    ]);
    const ALLOWED_RELS = new Set([
        "is-a", "part-of", "has-part", "uses", "extends", "constrains",
        "depends-on", "defines", "replaces", "alternative-to", "related-to",
    ]);

    const specCtx = opts.specContext ?? `Specification: ${ch.source_title} (realm: ${ch.realm}). Use canonical spec names without redundant realm prefix (e.g. "Patient", "Conditional Update", "If-Match", "OperationOutcome", "HTTP 412").`;

    const system = `You build a high-signal technical Knowledge Graph from one specification chapter. Quality over quantity.
${specCtx}

Return ONLY a single JSON object (no markdown fences, no prose) with this exact shape:
{
  "chapterSummary": "1 concise sentence summarizing what this chapter specifies",
  "concepts": [
    {
      "name": "canonical term",
      "entityClass": "class|instance",
      "kind": "resource|canonical-resource|datatype|element|operation|searchparam|api|pattern|feature|profile|valueset|codesystem|header|statuscode|specification|tooling|implementation|domain|concept",
      "category": "infrastructure|conformance|terminology|clinical|administration|financial|security|exchange|workflow|medications",
      "role": "defined|described|mentioned",
      "definition": "concise 1-2 sentence explanation of what it is and why it matters",
      "quote": "exact verbatim substring from chapter text (20-180 chars)"
    }
  ],
  "relations": [
    {
      "from": "concept name",
      "rel": "is-a|part-of|has-part|uses|extends|constrains|depends-on|defines|replaces|alternative-to|related-to",
      "to": "concept name",
      "detail": "concise 6-16 word description of how or why these two concepts relate",
      "quote": "exact verbatim substring from chapter text proving this relation"
    }
  ]
}
Rules:
- Focus on concepts this chapter actually teaches (max 12 concepts, max 16 relations).
- role: "defined" = this chapter introduces/defines it; "described" = explained in detail; "mentioned" = only if needed for a relation.
- Prefer specific relations (uses, constrains, is-a, depends-on, extends, has-part); avoid "related-to" unless nothing specific fits.
- Every relation MUST include a crisp "detail" string and an exact verbatim "quote" from the chapter text.`;

    const pathStr = Array.isArray(ch.path) ? ch.path.join(" › ") : ch.title;
    const user = `Chapter: ${pathStr} (${ch.addr})\n\n${String(ch.text).slice(0, 14000)}`;

    const t0 = Date.now();
    const res: any = await ctx.fns.llm.call({ model, system, user });
    const ms = Date.now() - t0;
    const rawText = String(res?.text ?? res?.content ?? "").trim();

    let parsed: any = null;
    let errMsg: string | null = null;
    try {
        const cleaned = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
        const firstBrace = cleaned.indexOf("{");
        const lastBrace = cleaned.lastIndexOf("}");
        parsed = JSON.parse(firstBrace >= 0 && lastBrace > firstBrace ? cleaned.slice(firstBrace, lastBrace + 1) : cleaned);
    } catch (e: any) {
        errMsg = `JSON parse error: ${e?.message ?? String(e)}`;
    }

    await ctx.fns.procs.db.run({
        sql: `DELETE FROM specgraph.extractions WHERE chapter_addr = ? AND chapter_hash = ? AND model = ? AND prompt_ver = ?`,
        params: [ch.addr, ch.hash, model, promptVer],
    });

    const ins = await ctx.fns.procs.db.select({
        sql: `INSERT INTO specgraph.extractions (chapter_addr, chapter_hash, model, prompt_ver, status, raw, error, ms)
              VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?) RETURNING id`,
        params: [ch.addr, ch.hash, model, promptVer, parsed ? "ok" : "failed", JSON.stringify(parsed ?? { rawText }), errMsg, ms],
    }) as any[];
    const extractionId = Number(ins[0].id);
    if (!parsed) throw new Error(errMsg || "Extraction failed");

    const chapterSummary = typeof parsed.chapterSummary === "string" && parsed.chapterSummary.trim()
        ? parsed.chapterSummary.trim().slice(0, 400)
        : null;
    if (chapterSummary) {
        await ctx.fns.procs.db.run({
            sql: `UPDATE specgraph.chapters SET summary = ? WHERE addr = ?`,
            params: [chapterSummary, ch.addr],
        });
    }

    const normText = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
    const normName = (s: string) => s.toLowerCase().replace(/^fhir\s+/i, "").replace(/[^a-z0-9._-]+/g, " ").replace(/\s+/g, " ").trim();
    const slug = (s: string) => normName(s).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "concept";
    const chapterNorm = normText(String(ch.text));
    const verifyQuote = (q: unknown): boolean => {
        if (typeof q !== "string") return false;
        const nq = normText(q);
        return nq.length >= 8 && chapterNorm.includes(nq);
    };

    const resolveOrCreate = async (
        name: string,
        kind: string,
        definition: string | null,
        role: string,
        entityClass: string | null,
        category: string | null,
    ): Promise<{ id: string; linkedBy: string }> => {
        const n = normName(name);
        const aliasRows = await ctx.fns.procs.db.select({
            sql: `SELECT concept_id FROM specgraph.concept_aliases WHERE realm = ? AND norm = ?`,
            params: [ch.realm, n],
        }) as any[];
        if (aliasRows[0]) {
            const cid = String(aliasRows[0].concept_id);
            // Enrich existing concept metadata if missing
            if (entityClass || category || (role === "defined" && definition)) {
                await ctx.fns.procs.db.run({
                    sql: `UPDATE specgraph.concepts SET
                            entity_class = COALESCE(entity_class, ?),
                            category = COALESCE(category, ?),
                            home_addr = COALESCE(home_addr, ?),
                            definition = COALESCE(definition, ?),
                            updated_at = now()
                          WHERE id = ?`,
                    params: [entityClass, category, role === "defined" ? ch.addr : null, definition, cid],
                });
            }
            return { id: cid, linkedBy: "alias" };
        }

        const id = `${ch.realm}/c/${slug(name)}`;
        const existing = await ctx.fns.procs.db.select({
            sql: `SELECT id FROM specgraph.concepts WHERE id = ?`,
            params: [id],
        }) as any[];
        if (!existing[0]) {
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO specgraph.concepts (id, realm, kind, entity_class, category, name, norm, definition, origin, home_addr, status)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'llm', ?, 'live')
                      ON CONFLICT (id) DO NOTHING`,
                params: [
                    id, ch.realm, ALLOWED_KINDS.has(kind) ? kind : "concept",
                    entityClass, category, name.trim(), n, definition,
                    role === "defined" ? ch.addr : null,
                ],
            });
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO specgraph.concept_aliases (realm, norm, concept_id, raw_name, source)
                      VALUES (?, ?, ?, ?, 'llm')
                      ON CONFLICT (realm, norm) DO NOTHING`,
                params: [ch.realm, n, id, name.trim()],
            });
            return { id, linkedBy: "new" };
        }
        return { id, linkedBy: "exact" };
    };

    let conceptsLinked = 0, relationsLinked = 0, verifiedQuotes = 0, unverifiedQuotes = 0;
    const nameToId = new Map<string, string>();

    for (const c of (Array.isArray(parsed.concepts) ? parsed.concepts : [])) {
        if (!c?.name || typeof c.name !== "string") continue;
        const role = ["defined", "described", "mentioned"].includes(c.role) ? c.role : "mentioned";
        const entityClass = c.entityClass === "class" || c.entityClass === "instance" ? c.entityClass : null;
        const category = typeof c.category === "string" && ALLOWED_CATS.has(c.category) ? c.category : null;
        const { id, linkedBy } = await resolveOrCreate(
            c.name,
            String(c.kind ?? "concept"),
            typeof c.definition === "string" ? c.definition.trim() : null,
            role,
            entityClass,
            category,
        );
        nameToId.set(normName(c.name), id);
        const ok = verifyQuote(c.quote);
        if (ok) verifiedQuotes++; else unverifiedQuotes++;
        await ctx.fns.procs.db.run({
            sql: `INSERT INTO specgraph.chapter_concepts (chapter_addr, concept_id, extraction_id, role, raw_name, quote, verified, linked_by)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [ch.addr, id, extractionId, role, c.name.trim(), typeof c.quote === "string" ? c.quote : null, ok, linkedBy],
        });
        conceptsLinked++;
    }

    for (const r of (Array.isArray(parsed.relations) ? parsed.relations : [])) {
        if (!r?.from || !r?.to || !ALLOWED_RELS.has(String(r.rel))) continue;
        const fromId = nameToId.get(normName(String(r.from))) ?? (await resolveOrCreate(String(r.from), "concept", null, "mentioned", null, null)).id;
        const toId = nameToId.get(normName(String(r.to))) ?? (await resolveOrCreate(String(r.to), "concept", null, "mentioned", null, null)).id;
        if (fromId === toId) continue;
        const ok = verifyQuote(r.quote);
        if (ok) verifiedQuotes++; else unverifiedQuotes++;
        const detail = typeof r.detail === "string" && r.detail.trim() ? r.detail.trim().slice(0, 240) : null;
        const relRows = await ctx.fns.procs.db.select({
            sql: `INSERT INTO specgraph.relations (from_id, rel, to_id, detail, origin, confidence, status)
                  VALUES (?, ?, ?, ?, 'llm', ?, 'live')
                  ON CONFLICT (from_id, rel, to_id) DO UPDATE SET
                    confidence = GREATEST(specgraph.relations.confidence, EXCLUDED.confidence),
                    detail = COALESCE(EXCLUDED.detail, specgraph.relations.detail)
                  RETURNING id`,
            params: [fromId, String(r.rel), toId, detail, ok ? 0.9 : 0.5],
        }) as any[];
        const relId = Number(relRows[0].id);
        await ctx.fns.procs.db.run({
            sql: `INSERT INTO specgraph.relation_evidence (relation_id, chapter_addr, extraction_id, detail, quote, verified)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            params: [relId, ch.addr, extractionId, detail, typeof r.quote === "string" ? r.quote : null, ok],
        });
        relationsLinked++;
    }

    return { addr: ch.addr, cached: false, model, extractionId, chapterSummary, conceptsLinked, relationsLinked, verifiedQuotes, unverifiedQuotes };
}
