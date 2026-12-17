/**
 * Fetches HTML specification pages from a site, parses them into chapters, and upserts into specgraph
 *
 * Incremental by chapter `hash`: unchanged chapters are left untouched; changed chapters update
 * `text`, `hash` and `changed_at`; pages missing previously stored chapters mark them `removed`.
 *
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.realm Realm name, e.g. "fhir", "omop", "openehr"
 * @param opts.title Human title of the source, e.g. "FHIR R4"
 * @param opts.siteUrl Base site URL, e.g. "https://hl7.org/fhir/R4/"
 * @param opts.pages List of HTML filenames to fetch, e.g. ["http.html", "search.html"]
 * @param opts.version Optional specification version, e.g. "4.0.1"
 * @param opts.release Optional release status, e.g. "published"
 * @param opts.package Optional package id, e.g. "hl7.fhir.r4.core"
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    sourceId: string;
    realm: string;
    title: string;
    siteUrl: string;
    pages: string[];
    version?: string;
    release?: string;
    package?: string;
}): Promise<{
    sourceId: string;
    realm: string;
    pagesFetched: number;
    chaptersTotal: number;
    inserted: number;
    updated: number;
    unchanged: number;
    removed: number;
    perPage: Array<{ file: string; chapters: number; bytes: number }>;
}> {
    const base = opts.siteUrl.replace(/\/+$/, "");

    await ctx.fns.procs.db.run({
        sql: `INSERT INTO specgraph.sources (id, realm, kind, title, package, version, release, site_url, synced_at)
              VALUES (?, ?, 'site', ?, ?, ?, ?, ?, now())
              ON CONFLICT (id) DO UPDATE SET
                realm = EXCLUDED.realm,
                title = EXCLUDED.title,
                package = COALESCE(EXCLUDED.package, specgraph.sources.package),
                version = COALESCE(EXCLUDED.version, specgraph.sources.version),
                release = COALESCE(EXCLUDED.release, specgraph.sources.release),
                site_url = EXCLUDED.site_url,
                synced_at = now()`,
        params: [opts.sourceId, opts.realm, opts.title, opts.package ?? null, opts.version ?? null, opts.release ?? null, base + "/"],
    });

    let inserted = 0, updated = 0, unchanged = 0, removed = 0;
    const perPage: Array<{ file: string; chapters: number; bytes: number }> = [];

    for (const file of opts.pages) {
        const cleanFile = file.replace(/^\/+/, "");
        const url = `${base}/${cleanFile}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
        const html = await res.text();

        const chapters = await ctx.fns.specgraph.parseHtmlChapters({
            html,
            realm: opts.realm,
            sourceId: opts.sourceId,
            file: cleanFile,
            siteUrl: base + "/",
            sourceTitle: opts.title,
        });

        const existingRows = await ctx.fns.procs.db.select({
            sql: `SELECT addr, hash, status FROM specgraph.chapters WHERE source_id = ? AND file = ?`,
            params: [opts.sourceId, cleanFile],
        }) as Array<{ addr: string; hash: string; status: string }>;
        const existing = new Map(existingRows.map(r => [r.addr, r]));
        const seen = new Set<string>();

        for (const ch of chapters) {
            seen.add(ch.addr);
            const prev = existing.get(ch.addr);
            if (prev && prev.hash === ch.hash && prev.status === "live") {
                unchanged++;
                continue;
            }
            await ctx.fns.procs.db.run({
                sql: `INSERT INTO specgraph.chapters
                        (addr, source_id, realm, parent_addr, kind, title, section_num, section_sort, path, level, ord, text, file, url, hash, status, changed_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', now())
                      ON CONFLICT (addr) DO UPDATE SET
                        parent_addr = EXCLUDED.parent_addr,
                        kind = EXCLUDED.kind,
                        title = EXCLUDED.title,
                        section_num = EXCLUDED.section_num,
                        section_sort = EXCLUDED.section_sort,
                        path = EXCLUDED.path,
                        level = EXCLUDED.level,
                        ord = EXCLUDED.ord,
                        text = EXCLUDED.text,
                        url = EXCLUDED.url,
                        hash = EXCLUDED.hash,
                        status = 'live',
                        changed_at = now()`,
                params: [
                    ch.addr, opts.sourceId, opts.realm, ch.parentAddr, ch.kind,
                    ch.title, ch.sectionNum, ch.sectionSort, ch.path, ch.level, ch.ord,
                    ch.text, ch.file, ch.url, ch.hash,
                ],
            });
            if (prev) updated++; else inserted++;
        }

        for (const [addr, prev] of existing) {
            if (!seen.has(addr) && prev.status === "live") {
                await ctx.fns.procs.db.run({
                    sql: `UPDATE specgraph.chapters SET status = 'removed', changed_at = now() WHERE addr = ?`,
                    params: [addr],
                });
                removed++;
            }
        }

        perPage.push({ file: cleanFile, chapters: chapters.length, bytes: html.length });
    }

    return {
        sourceId: opts.sourceId,
        realm: opts.realm,
        pagesFetched: opts.pages.length,
        chaptersTotal: inserted + updated + unchanged,
        inserted,
        updated,
        unchanged,
        removed,
        perPage,
    };
}
