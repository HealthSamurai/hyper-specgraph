/**
 * Incrementally computes and stores 1536d OpenAI `text-embedding-3-large` embeddings in parallel batches
 *
 * Includes the model name in `embedding_hash` so switching models cleanly re-embeds only stale rows.
 *
 * @param opts.target What to embed: "concepts", "chapters", or "both" @default "both"
 * @param opts.model OpenAI embedding model @default "text-embedding-3-large"
 * @param opts.realm Optional realm filter, e.g. "fhir"
 * @param opts.sourceId Optional source filter for chapters, e.g. "r4"
 * @param opts.batchSize Texts per embedding API call @default 100 @minimum 1 @maximum 256
 * @param opts.concurrency Parallel embedding batches @default 4 @minimum 1 @maximum 8
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    target?: "concepts" | "chapters" | "both";
    model?: string;
    realm?: string;
    sourceId?: string;
    batchSize?: number;
    concurrency?: number;
}): Promise<{
    provider: string;
    model: string;
    conceptsEmbedded: number;
    chaptersEmbedded: number;
    ms: number;
}> {
    const t0 = Date.now();
    const target = opts.target ?? "both";
    const model = opts.model ?? "text-embedding-3-large";
    const batchSize = Math.min(256, Math.max(1, opts.batchSize ?? 100));
    const concurrency = Math.min(8, Math.max(1, opts.concurrency ?? 4));
    const sha = (s: string) => new Bun.CryptoHasher("sha256").update(`${model}\n${s}`).digest("hex").slice(0, 16);
    const toVec = (v: number[]) => `[${v.join(",")}]`;

    let provider = "openai";
    let conceptsEmbedded = 0;
    let chaptersEmbedded = 0;

    const runBatches = async <T extends { text: string; h: string }>(
        items: T[],
        save: (item: T, vec: number[]) => Promise<void>,
    ): Promise<number> => {
        const chunks: T[][] = [];
        for (let i = 0; i < items.length; i += batchSize) chunks.push(items.slice(i, i + batchSize));
        let idx = 0;
        let done = 0;
        const worker = async () => {
            while (true) {
                const ci = idx++;
                if (ci >= chunks.length) return;
                const slice = chunks[ci]!;
                const emb = await ctx.fns.specgraph.embed({ texts: slice.map(s => s.text), model });
                provider = emb.provider;
                for (let j = 0; j < slice.length; j++) {
                    const vec = emb.vectors[j];
                    if (!vec?.length) continue;
                    await save(slice[j]!, vec);
                    done++;
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, chunks.length)) }, () => worker()));
        return done;
    };

    if (target === "concepts" || target === "both") {
        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT id, name, kind, category, definition, embedding_hash
                  FROM specgraph.concepts
                  WHERE status = 'live' ${opts.realm ? "AND realm = ?" : ""}`,
            params: opts.realm ? [opts.realm] : [],
        }) as Array<{ id: string; name: string; kind: string; category: string | null; definition: string | null; embedding_hash: string | null }>;

        const todo = rows.map(r => {
            const text = `${r.name} (${r.kind}${r.category ? `, ${r.category}` : ""})${r.definition ? `: ${r.definition}` : ""}`;
            return { id: r.id, text, h: sha(text), prev: r.embedding_hash };
        }).filter(x => x.h !== x.prev);

        conceptsEmbedded = await runBatches(todo, async (item, vec) => {
            await ctx.fns.procs.db.run({
                sql: `UPDATE specgraph.concepts SET embedding = ?::vector, embedding_hash = ? WHERE id = ?`,
                params: [toVec(vec), item.h, item.id],
            });
        });
    }

    if (target === "chapters" || target === "both") {
        const where = ["status = 'live'"];
        const params: unknown[] = [];
        if (opts.realm) { where.push("realm = ?"); params.push(opts.realm); }
        if (opts.sourceId) { where.push("source_id = ?"); params.push(opts.sourceId); }

        const rows = await ctx.fns.procs.db.select({
            sql: `SELECT addr, title, path, summary, left(text, 1800) AS snippet, embedding_hash
                  FROM specgraph.chapters
                  WHERE ${where.join(" AND ")}`,
            params,
        }) as Array<{ addr: string; title: string; path: string[]; summary: string | null; snippet: string; embedding_hash: string | null }>;

        const todo = rows.map(r => {
            const head = Array.isArray(r.path) && r.path.length ? r.path.join(" › ") : r.title;
            const body = r.summary ? `${r.summary}\n${r.snippet}` : r.snippet;
            const text = `${head}\n${body}`.slice(0, 2000);
            return { addr: r.addr, text, h: sha(text), prev: r.embedding_hash };
        }).filter(x => x.h !== x.prev);

        chaptersEmbedded = await runBatches(todo, async (item, vec) => {
            await ctx.fns.procs.db.run({
                sql: `UPDATE specgraph.chapters SET embedding = ?::vector, embedding_hash = ? WHERE addr = ?`,
                params: [toVec(vec), item.h, item.addr],
            });
        });
    }

    return { provider, model, conceptsEmbedded, chaptersEmbedded, ms: Date.now() - t0 };
}
