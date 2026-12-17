/**
 * Lists top-level pages of a SpecGraph source in official numeric order with brief summaries
 *
 * Designed for both agent navigation and canvas rendering (`sourceView`).
 *
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.query Optional substring filter on title, file, or section number
 * @param opts.limit Maximum pages returned @default 500 @minimum 1 @maximum 2000
 */
export default async function (ctx: Context, _session: Session | null, opts: {
    sourceId: string;
    query?: string;
    limit?: number;
}): Promise<Array<{
    addr: string;
    file: string;
    sectionNum: string | null;
    title: string;
    summary: string;
    chapters: number;
    concepts: number;
    url: string | null;
}>> {
    const limit = Math.min(2000, Math.max(1, opts.limit ?? 500));
    const q = opts.query?.trim().toLowerCase() || null;

    const extractSummary = (raw: string): string => {
        const blocks = String(raw || "")
            .replace(/\r\n?/g, "\n")
            .split(/\n{2,}/)
            .map(b => b.trim())
            .filter(Boolean);
        for (const b of blocks) {
            if (b.startsWith("|") || b.startsWith("```") || b.startsWith("#")) continue;
            if (/^This page is part of the FHIR Specification/i.test(b)) continue;
            if (/^This page has been approved as part of an ANSI standard/i.test(b)) continue;
            if (/^(Table of Contents|Content|Examples|Detailed Descriptions|Mappings|Profiles|R3 Conversions)/i.test(b)) continue;
            const plain = b
                .replace(/`([^`]+)`/g, "$1")
                .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
                .replace(/\s+/g, " ")
                .trim();
            if (plain.length >= 40) {
                return plain.length > 220 ? plain.slice(0, 217).replace(/\s+\S*$/, "") + "…" : plain;
            }
        }
        return "";
    };

    const parseSecNum = (n: string | null): number[] => {
        if (!n) return [999999];
        const parts = [...n.matchAll(/\d+/g)].map(m => parseInt(m[0], 10));
        return parts.length ? parts : [999999];
    };
    const cmpSecNum = (a: string | null, b: string | null): number => {
        const pa = parseSecNum(a), pb = parseSecNum(b);
        const len = Math.max(pa.length, pb.length);
        for (let i = 0; i < len; i++) {
            const d = (pa[i] ?? 0) - (pb[i] ?? 0);
            if (d !== 0) return d;
        }
        return 0;
    };

    const rows = await ctx.fns.procs.db.select({
        sql: `SELECT p.file, p.title, p.addr, p.section_num, p.text, p.url,
                     (SELECT h.section_num FROM specgraph.chapters h
                      WHERE h.source_id = p.source_id AND h.file = p.file AND h.kind = 'heading' AND h.section_num IS NOT NULL AND h.status = 'live'
                      ORDER BY h.ord LIMIT 1) AS first_num,
                     (SELECT h.title FROM specgraph.chapters h
                      WHERE h.source_id = p.source_id AND h.file = p.file AND h.kind = 'heading' AND h.section_num IS NOT NULL AND h.status = 'live'
                      ORDER BY h.ord LIMIT 1) AS first_title,
                     (SELECT h.text FROM specgraph.chapters h
                      WHERE h.source_id = p.source_id AND h.file = p.file AND h.kind = 'heading' AND length(h.text) > 80 AND h.status = 'live'
                      ORDER BY h.ord LIMIT 1) AS first_text,
                     (SELECT count(*) FROM specgraph.chapters c WHERE c.source_id = p.source_id AND c.file = p.file AND c.status = 'live') AS ch_count,
                     (SELECT count(DISTINCT cc.concept_id) FROM specgraph.chapter_concepts cc
                      JOIN specgraph.chapters c ON c.addr = cc.chapter_addr
                      WHERE c.source_id = p.source_id AND c.file = p.file) AS c_cnt
              FROM specgraph.chapters p
              WHERE p.source_id = ? AND p.kind = 'page' AND p.status = 'live'
              ORDER BY p.section_sort NULLS LAST, p.title`,
        params: [opts.sourceId],
    }) as any[];

    let items = rows.map(p => {
        const secNum: string | null = p.section_num ?? p.first_num ?? null;
        const title = p.section_num ? String(p.title) : String(p.first_title ?? p.title);
        return {
            addr: String(p.addr),
            file: String(p.file),
            sectionNum: secNum,
            title,
            summary: extractSummary(p.text) || extractSummary(p.first_text),
            chapters: Number(p.ch_count ?? 0),
            concepts: Number(p.c_cnt ?? 0),
            url: p.url ?? null,
        };
    }).sort((a, b) => cmpSecNum(a.sectionNum, b.sectionNum) || a.title.localeCompare(b.title));

    if (q) {
        items = items.filter(p =>
            p.title.toLowerCase().includes(q) ||
            p.file.toLowerCase().includes(q) ||
            (p.sectionNum && p.sectionNum.toLowerCase().includes(q)) ||
            p.summary.toLowerCase().includes(q)
        );
    }

    return items.slice(0, limit);
}
