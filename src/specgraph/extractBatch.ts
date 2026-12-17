/**
 * Runs cached LLM entity extraction across multiple SpecGraph chapters with bounded concurrency
 *
 * Skips chapters shorter than `minChars` (heading-only containers) and already-cached chapters
 * unless `force` is true. Continues on per-chapter errors and reports aggregate counts.
 *
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.files Optional list of page filenames to restrict extraction, e.g. ["http.html", "references.html"]
 * @param opts.model Provider-qualified model id @default "codex:gpt-6-luna"
 * @param opts.promptVer Prompt version tag @default "v3"
 * @param opts.concurrency Parallel LLM calls @default 4 @minimum 1 @maximum 12
 * @param opts.minChars Skip chapters shorter than this many chars @default 120
 * @param opts.force Re-run even if cached @default false
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    sourceId: string;
    files?: string[];
    model?: string;
    promptVer?: string;
    concurrency?: number;
    minChars?: number;
    force?: boolean;
}): Promise<{
    sourceId: string;
    model: string;
    totalChapters: number;
    processed: number;
    cached: number;
    failed: number;
    conceptsLinked: number;
    relationsLinked: number;
    verifiedQuotes: number;
    unverifiedQuotes: number;
    errors: Array<{ addr: string; error: string }>;
}> {
    const model = opts.model ?? "codex:gpt-6-luna";
    const promptVer = opts.promptVer ?? "v3";
    const concurrency = Math.min(12, Math.max(1, opts.concurrency ?? 4));
    const minChars = opts.minChars ?? 120;

    const where = ["source_id = ?", "status = 'live'", "length(text) >= ?"];
    const params: unknown[] = [opts.sourceId, minChars];
    if (opts.files?.length) {
        where.push(`file IN (${opts.files.map(() => "?").join(",")})`);
        params.push(...opts.files);
    }

    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT addr FROM specgraph.chapters WHERE ${where.join(" AND ")} ORDER BY file, ord`,
        params,
    }) as Array<{ addr: string }>;

    let idx = 0;
    let processed = 0, cached = 0, failed = 0;
    let conceptsLinked = 0, relationsLinked = 0, verifiedQuotes = 0, unverifiedQuotes = 0;
    const errors: Array<{ addr: string; error: string }> = [];

    const worker = async () => {
        while (true) {
            const i = idx++;
            if (i >= rows.length) return;
            const addr = rows[i]!.addr;
            try {
                const r = await ctx.fns.specgraph.extractChapter({
                    addr,
                    model,
                    promptVer,
                    force: opts.force ?? false,
                });
                processed++;
                if (r.cached) cached++;
                conceptsLinked += r.conceptsLinked;
                relationsLinked += r.relationsLinked;
                verifiedQuotes += r.verifiedQuotes;
                unverifiedQuotes += r.unverifiedQuotes;
            } catch (e: any) {
                failed++;
                errors.push({ addr, error: String(e?.message || e).slice(0, 180) });
            }
        }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, rows.length)) }, () => worker()));

    return {
        sourceId: opts.sourceId,
        model,
        totalChapters: rows.length,
        processed,
        cached,
        failed,
        conceptsLinked,
        relationsLinked,
        verifiedQuotes,
        unverifiedQuotes,
        errors: errors.slice(0, 20),
    };
}
