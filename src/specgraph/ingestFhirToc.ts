/**
 * Ingests all core specification and resource pages from a published HL7 FHIR site's `toc.html`
 *
 * Parses `toc.html` to discover official section numbers, titles and page filenames, filters out
 * generated resource sub-tabs (`-definitions`, `-examples`, `-mappings`, `-profiles`, `-version-maps`,
 * `.schema.json.html`, `sc-valueset-*`, etc.), fetches each page with bounded concurrency, splits it
 * into anchored chapters, and incrementally upserts into `specgraph.sources` + `specgraph.chapters`.
 *
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.realm Realm name, e.g. "fhir"
 * @param opts.title Display title, e.g. "FHIR R4"
 * @param opts.siteUrl Base published site URL, e.g. "https://hl7.org/fhir/R4/"
 * @param opts.version Specification version, e.g. "4.0.1", "5.0.0", "6.0.0-ballot3"
 * @param opts.versionTag Short canonical version tag, e.g. "r4", "r5", "r6" (defaults to sourceId)
 * @param opts.release Release status, e.g. "published" | "ci" | "ballot"
 * @param opts.package Optional package id, e.g. "hl7.fhir.r4.core"
 * @param opts.concurrency Parallel HTTP fetches @default 6 @minimum 1 @maximum 16
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    sourceId: string;
    realm: string;
    title: string;
    siteUrl: string;
    version?: string;
    versionTag?: string;
    release?: string;
    package?: string;
    concurrency?: number;
}): Promise<{
    sourceId: string;
    pagesDiscovered: number;
    pagesFetched: number;
    pagesFailed: number;
    inserted: number;
    updated: number;
    unchanged: number;
    errors: Array<{ file: string; error: string }>;
}> {
    const base = opts.siteUrl.replace(/\/+$/, "");
    const versionTag = opts.versionTag ?? opts.sourceId;
    const concurrency = Math.min(16, Math.max(1, opts.concurrency ?? 6));

    const tocRes = await fetch(`${base}/toc.html`);
    if (!tocRes.ok) throw new Error(`Failed to fetch ${base}/toc.html: HTTP ${tocRes.status}`);
    const tocHtml = await tocRes.text();

    const subTabRe = /-(definitions|dependencies|examples|mappings|profiles|version-maps|extensions|operations|operation-[^.]*|openehr|questionnaire|search|shareable|cql|cdshooks|ttl|xml|json)\.html$/i;
    const noiseRe = /(\.schema\.json\.html$|^sc-valueset-|^codesystem-|^valueset-|^extension-|^operation-|^searchparameter-|^conceptmap-|^namingsystem-|^structuremap-|^capabilitystatement-|^toc\.html$|^v2\/|^v3\/)/i;

    const entries: Array<{ file: string; num: string; title: string }> = [];
    const seen = new Set<string>();
    const re = /<a href="([^"#]+\.html)"[^>]*>([\d.]+)\s+([^<]+)<\/a>/g;
    for (const m of tocHtml.matchAll(re)) {
        const file = m[1]!;
        const num = m[2]!;
        const title = m[3]!.replace(/&amp;/g, "&").replace(/&reg;/g, "").trim();
        if (seen.has(file)) continue;
        if (file.includes("/") || subTabRe.test(file) || noiseRe.test(file)) continue;
        // Skip deep resource sub-artifacts (3+ segments under clinical/module chapters 8..16 unless narrative)
        const parts = num.split(".").map(Number);
        if (parts.length > 3) continue;
        if (parts.length === 3 && (parts[0]! >= 7)) continue;
        seen.add(file);
        entries.push({ file, num, title });
    }

    await ctx.fns.procs.db.run({
        sql: `INSERT INTO specgraph.sources (id, realm, kind, title, package, version, version_tag, release, site_url, synced_at)
              VALUES (?, ?, 'site', ?, ?, ?, ?, ?, ?, now())
              ON CONFLICT (id) DO UPDATE SET
                realm = EXCLUDED.realm,
                title = EXCLUDED.title,
                package = COALESCE(EXCLUDED.package, specgraph.sources.package),
                version = COALESCE(EXCLUDED.version, specgraph.sources.version),
                version_tag = COALESCE(EXCLUDED.version_tag, specgraph.sources.version_tag),
                release = COALESCE(EXCLUDED.release, specgraph.sources.release),
                site_url = EXCLUDED.site_url,
                synced_at = now()`,
        params: [opts.sourceId, opts.realm, opts.title, opts.package ?? null, opts.version ?? null, versionTag, opts.release ?? null, base + "/"],
    });

    const toSort = (num: string | null): number[] | null => {
        if (!num) return null;
        const parts = [...num.matchAll(/\d+/g)].map(m => parseInt(m[0], 10));
        return parts.length ? parts : null;
    };

    let idx = 0;
    let pagesFetched = 0, pagesFailed = 0, inserted = 0, updated = 0, unchanged = 0;
    const errors: Array<{ file: string; error: string }> = [];

    const worker = async () => {
        while (true) {
            const i = idx++;
            if (i >= entries.length) return;
            const e = entries[i]!;
            try {
                const res = await fetch(`${base}/${e.file}`);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const html = await res.text();
                const chapters = await ctx.fns.specgraph.parseHtmlChapters({
                    html,
                    realm: opts.realm,
                    sourceId: opts.sourceId,
                    file: e.file,
                    siteUrl: base + "/",
                    sourceTitle: opts.title,
                });
                // Ensure page row has official TOC section number & sort when missing
                if (chapters[0] && !chapters[0].sectionNum) {
                    chapters[0].sectionNum = e.num;
                    chapters[0].sectionSort = toSort(e.num);
                }

                const existingRows = await ctx.fns.procs.db.select({
                    sql: `SELECT addr, hash, status, section_sort FROM specgraph.chapters WHERE source_id = ? AND file = ?`,
                    params: [opts.sourceId, e.file],
                }) as Array<{ addr: string; hash: string; status: string; section_sort: number[] | null }>;
                const existing = new Map(existingRows.map(r => [r.addr, r]));

                for (const ch of chapters) {
                    const prev = existing.get(ch.addr);
                    if (prev && prev.hash === ch.hash && prev.status === "live" && (prev.section_sort !== null || ch.sectionSort === null)) {
                        unchanged++;
                        continue;
                    }
                    const topicKey = ch.addr.replace(/^([^/]+)\/[^/]+\/(.*)$/, "$1/$2");
                    await ctx.fns.procs.db.run({
                        sql: `INSERT INTO specgraph.chapters
                                (addr, topic_key, source_id, realm, version, parent_addr, kind, title, section_num, section_sort, path, level, ord, text, file, url, hash, status, changed_at)
                              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', now())
                              ON CONFLICT (addr) DO UPDATE SET
                                topic_key = EXCLUDED.topic_key,
                                version = EXCLUDED.version,
                                parent_addr = EXCLUDED.parent_addr,
                                kind = EXCLUDED.kind,
                                title = EXCLUDED.title,
                                section_num = COALESCE(EXCLUDED.section_num, specgraph.chapters.section_num),
                                section_sort = COALESCE(EXCLUDED.section_sort, specgraph.chapters.section_sort),
                                path = EXCLUDED.path,
                                level = EXCLUDED.level,
                                ord = EXCLUDED.ord,
                                text = EXCLUDED.text,
                                url = EXCLUDED.url,
                                hash = EXCLUDED.hash,
                                status = 'live',
                                changed_at = now()`,
                        params: [
                            ch.addr, topicKey, opts.sourceId, opts.realm, versionTag, ch.parentAddr, ch.kind,
                            ch.title, ch.sectionNum, ch.sectionSort, ch.path, ch.level, ch.ord,
                            ch.text, ch.file, ch.url, ch.hash,
                        ],
                    });
                    if (prev) updated++; else inserted++;
                }
                pagesFetched++;
            } catch (err: any) {
                pagesFailed++;
                errors.push({ file: e.file, error: String(err?.message || err).slice(0, 140) });
            }
        }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, entries.length)) }, () => worker()));

    return {
        sourceId: opts.sourceId,
        pagesDiscovered: entries.length,
        pagesFetched,
        pagesFailed,
        inserted,
        updated,
        unchanged,
        errors: errors.slice(0, 20),
    };
}
