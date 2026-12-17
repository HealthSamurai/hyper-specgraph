/**
 * Compares the same specification chapter across versions (e.g. FHIR R4 vs R5 vs R6) by `topicKey` or `addr`
 *
 * Returns each version's metadata, length, summary, URL, whether its text hash changed relative to the
 * earliest version, and a concise line-level change preview when texts differ.
 *
 * @param opts.addr Any chapter address (its `topic_key` is resolved automatically), e.g. "fhir/r4/http#cond-update"
 * @param opts.topicKey Direct version-independent topic key, e.g. "fhir/http#cond-update"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    addr?: string;
    topicKey?: string;
}): Promise<{
    topicKey: string;
    versions: Array<{
        version: string;
        sourceId: string;
        addr: string;
        sectionNum: string | null;
        title: string;
        chars: number;
        hash: string;
        changedFromPrev: boolean;
        summary: string | null;
        url: string | null;
        addedLines: string[];
        removedLines: string[];
    }>;
} | null> {
    let topicKey = opts.topicKey?.trim() || null;
    if (!topicKey && opts.addr) {
        const r = ((await ctx.fns.procs.db.select({
            sql: `SELECT topic_key FROM specgraph.chapters WHERE addr = ?`,
            params: [opts.addr],
        }) as any[]))[0];
        topicKey = r?.topic_key ?? null;
    }
    if (!topicKey) return null;

    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT c.version, c.source_id, c.addr, c.section_num, c.title, length(c.text) AS chars, c.hash, c.summary, c.url, c.text
              FROM specgraph.chapters c
              WHERE c.topic_key = ? AND c.status = 'live'
              ORDER BY c.version, c.source_id`,
        params: [topicKey],
    }) as any[];
    if (!rows.length) return null;

    const splitLines = (t: string) => String(t || "").replace(/\r\n?/g, "\n").split("\n").map(l => l.trim()).filter(l => l.length > 12);

    const versions: Array<{
        version: string;
        sourceId: string;
        addr: string;
        sectionNum: string | null;
        title: string;
        chars: number;
        hash: string;
        changedFromPrev: boolean;
        summary: string | null;
        url: string | null;
        addedLines: string[];
        removedLines: string[];
    }> = [];

    let prevSet: Set<string> | null = null;
    let prevHash: string | null = null;

    for (const r of rows) {
        const lines = splitLines(r.text);
        const curSet = new Set(lines);
        const addedLines: string[] = [];
        const removedLines: string[] = [];
        if (prevSet && prevHash !== r.hash) {
            const clip = (l: string) => l.length > 320 ? l.slice(0, 317).replace(/\s+\S*$/, "") + "…" : l;
            for (const l of curSet) if (!prevSet.has(l) && addedLines.length < 12) addedLines.push(clip(l));
            for (const l of prevSet) if (!curSet.has(l) && removedLines.length < 12) removedLines.push(clip(l));
        }
        versions.push({
            version: String(r.version ?? r.source_id),
            sourceId: String(r.source_id),
            addr: String(r.addr),
            sectionNum: r.section_num ?? null,
            title: String(r.title),
            chars: Number(r.chars ?? 0),
            hash: String(r.hash),
            changedFromPrev: prevHash !== null && prevHash !== r.hash,
            summary: r.summary ?? null,
            url: r.url ?? null,
            addedLines,
            removedLines,
        });
        prevSet = curSet;
        prevHash = String(r.hash);
    }

    return { topicKey, versions };
}
