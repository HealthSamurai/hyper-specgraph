/**
 * Lists the chapter outline for a SpecGraph source, page (`file`), or address prefix in reading order
 *
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.file Optional page filename, e.g. "http.html"
 * @param opts.prefix Optional address prefix, e.g. "fhir/r4/http"
 * @param opts.limit Maximum chapters returned @default 300 @minimum 1 @maximum 2000
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    sourceId: string;
    file?: string;
    prefix?: string;
    limit?: number;
}): Promise<Array<{
    addr: string;
    parentAddr: string | null;
    kind: string;
    level: number;
    sectionNum: string | null;
    title: string;
    file: string;
    chars: number;
    concepts: number;
    url: string | null;
}>> {
    const limit = Math.min(2000, Math.max(1, opts.limit ?? 300));
    const where = ["c.source_id = ?", "c.status = 'live'"];
    const params: unknown[] = [opts.sourceId];
    if (opts.file) {
        where.push("c.file = ?");
        params.push(opts.file);
    }
    if (opts.prefix) {
        where.push("(c.addr = ? OR c.addr LIKE ?)");
        params.push(opts.prefix, `${opts.prefix}#%`);
    }
    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT c.addr, c.parent_addr, c.kind, c.level, c.section_num, c.title, c.file, length(c.text) AS chars, c.url,
                     (SELECT count(*) FROM specgraph.chapter_concepts cc WHERE cc.chapter_addr = c.addr) AS c_cnt
              FROM specgraph.chapters c
              WHERE ${where.join(" AND ")}
              ORDER BY c.file, c.ord
              LIMIT ${limit}`,
        params,
    }) as any[];
    return rows.map(r => ({
        addr: String(r.addr),
        parentAddr: r.parent_addr ?? null,
        kind: String(r.kind),
        level: Number(r.level ?? 0),
        sectionNum: r.section_num ?? null,
        title: String(r.title),
        file: String(r.file),
        chars: Number(r.chars ?? 0),
        concepts: Number(r.c_cnt ?? 0),
        url: r.url ?? null,
    }));
}
