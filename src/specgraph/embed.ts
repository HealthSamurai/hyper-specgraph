/**
 * Computes OpenAI `text-embedding-3-large` (1536d) vectors for an array of texts
 *
 * Uses `embeddings.openai` directly (which defaults to Hyper's configured `text-embedding-3-large` 1536d);
 * falls back to OpenRouter only if direct OpenAI returns quota/auth error.
 *
 * @param opts.texts Array of input strings to embed
 * @param opts.model OpenAI embedding model name @default "text-embedding-3-large"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    texts: string[];
    model?: string;
}): Promise<{ provider: "openai" | "openrouter"; model: string; dimensions: number; vectors: number[][] }> {
    const model = opts.model ?? "text-embedding-3-large";
    if (!opts.texts.length) return { provider: "openai", model, dimensions: 1536, vectors: [] };

    try {
        const res = await ctx.fns.embeddings.openai({ input: opts.texts, model });
        return { provider: "openai", model: res.model, dimensions: res.dimensions, vectors: res.vectors };
    } catch (err: any) {
        const msg = String(err?.message || err);
        if (!/429|quota|credit|401|openaiApiKey/i.test(msg)) throw err;
    }

    const sec: any = await ctx.fns.secrets.get({ ref: "secret://llm/openrouterApiKey" });
    const apiKey = typeof sec === "string" ? sec : sec?.value;
    if (!apiKey) throw new Error("No OpenAI quota and no secret://llm/openrouterApiKey available");

    const orModel = model.includes("/") ? model : `openai/${model}`;
    const res = await fetch("https://openrouter.ai/api/v1/embeddings", {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ model: orModel, input: opts.texts, dimensions: 1536 }),
    });
    if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`OpenRouter embeddings ${res.status}: ${body.slice(0, 200)}`);
    }
    const json: any = await res.json();
    const data = Array.isArray(json?.data) ? json.data.sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0)) : [];
    const vectors: number[][] = data.map((d: any) => d.embedding);
    return { provider: "openrouter", model: orModel, dimensions: vectors[0]?.length ?? 1536, vectors };
}
