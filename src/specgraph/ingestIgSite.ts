/**
 * Ingests all narrative HTML pages from any published HL7 FHIR Implementation Guide site (`toc.html`)
 *
 * Works for SMART App Launch, Bulk Data Access, SMART Web Messaging, SMART Health Cards & Links,
 * IPS, IPA, SDC, US Core, and any other HL7 IG Publisher site. Parses `toc.html` (inside
 * `#segment-content`), filters out generated FHIR artifact/example/XML/JSON/TTL pages, fetches
 * every narrative page with bounded concurrency, splits into anchored chapters via
 * `parseHtmlChapters`, and upserts into `specgraph.sources` + `specgraph.chapters`.
 *
 * @param opts.sourceId Source identifier, e.g. "smart-app-launch", "bulkdata"
 * @param opts.realm Realm name, e.g. "fhir"
 * @param opts.title Display title, e.g. "SMART App Launch"
 * @param opts.siteUrl Base published site URL, e.g. "https://hl7.org/fhir/smart-app-launch/"
 * @param opts.version IG version, e.g. "2.2.0"
 * @param opts.versionTag Short version tag, e.g. "2.2" (defaults to sourceId)
 * @param opts.release Release status, e.g. "published" | "ci" | "ballot"
 * @param opts.package Optional package id, e.g. "hl7.fhir.uv.smart-app-launch"
 * @param opts.concurrency Parallel HTTP fetches @default 6 @minimum 1 @maximum 12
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
    pages: string[];
    errors: Array<{ file: string; error: string }>;
}> {
    const base = opts.siteUrl.replace(/\/+$/, "");
    const versionTag = opts.versionTag ?? opts.sourceId;
    const concurrency = Math.min(12, Math.max(1, opts.concurrency ?? 6));

    const tocRes = await fetch(`${base}/toc.html`, { redirect: "follow" });
    if (!tocRes.ok) throw new Error(`Failed to fetch ${base}/toc.html: HTTP ${tocRes.status}`);
    const tocHtml = await tocRes.text();

    let body = tocHtml;
    const segIdx = body.search(/<div\b[^>]*\bid=["']segment-content["'][^>]*>/i);
    if (segIdx >= 0) {
        body = body.slice(segIdx);
        const footIdx = body.search(/<div\b[^>]*\bid=["']segment-footer["'][^>]*>/i);
        if (footIdx >= 0) body = body.slice(0, footIdx);
    }

    const skipFileRe = /^(toc|artifacts|downloads|qa|history|changes|change-history|searchform)\.html$|\.(xml|json|ttl|change\.history)\.html$|^(StructureDefinition|ValueSet|CodeSystem|CapabilityStatement|SearchParameter|ConceptMap|NamingSystem|StructureMap|ImplementationGuide|Bundle|Patient|Observation|MedicationRequest|Immunization|DiagnosticReport|Practitioner|Organization|Group|Task|Encounter|Condition|AllergyIntolerance|DocumentReference|Provenance|List|Binary|Parameters|Questionnaire|QuestionnaireResponse|Library|Measure|PlanDefinition|ActivityDefinition|ExampleScenario|ActorDefinition|Requirements|TestScript)-/i;

    const entries: Array<{ file: string; num: string | null; title: string }> = [];
    const seen = new Set<string>();

    for (const m of body.matchAll(/<a\b[^>]*\bhref=["']([^"'#]+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const href = m[1]!.trim();
        if (/^https?:\/\//i.test(href) || href.includes("/") || href.startsWith("..")) continue;
        if (seen.has(href) || skipFileRe.test(href)) continue;
        const rawText = m[2]!.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
        if (!rawText) continue;
        const numMatch = rawText.match(/^(\d+(?:\.\d+)*)\s+(.+)$/);
        seen.add(href);
        entries.push({
            file: href,
            num: numMatch ? numMatch[1]! : String(entries.length + 1),
            title: numMatch ? numMatch[2]!.trim() : rawText,
        });
    }

    if (!entries.length) {
        entries.push({ file: "index.html", num: "1", title: opts.title });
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
                const res = await fetch(`${base}/${e.file}`, { redirect: "follow" });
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
                if (chapters[0]) {
                    if (!chapters[0].sectionNum && e.num) {
                        chapters[0].sectionNum = e.num;
                        chapters[0].sectionSort = toSort(e.num);
                    }
                    if (!chapters[0].title || chapters[0].title === e.file.replace(/\.html$/i, "")) {
                        chapters[0].title = e.title;
                    }
                }

                const existingRows = await ctx.fns.procs.db.select({
                    sql: `SELECT addr, hash, status FROM specgraph.chapters WHERE source_id = ? AND file = ?`,
                    params: [opts.sourceId, e.file],
                }) as Array<{ addr: string; hash: string; status: string }>;
                const existing = new Map(existingRows.map(r => [r.addr, r]));

                for (const ch of chapters) {
                    const prev = existing.get(ch.addr);
                    if (prev && prev.hash === ch.hash && prev.status === "live") {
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
        pages: entries.map(e => e.file),
        errors: errors.slice(0, 20),
    };
}
