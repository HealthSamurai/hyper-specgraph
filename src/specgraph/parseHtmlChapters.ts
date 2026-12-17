/**
 * Parses an HTML specification page (e.g. HL7 FHIR R4) into a tree of anchored chapters
 *
 * Pure function: no DB, files, or network. Extracts the main content region (`#segment-content`
 * when present, otherwise `<body>`), strips scripts/styles/SVGs/comments, splits by `<h1>`–`<h4>`
 * headings using official `#anchor` targets (`self-link` href, heading `id`, or preceding `<a name>`),
 * converts each chapter body to compact Markdown, and computes a stable SHA-256 hash.
 *
 * @param opts.html Raw HTML of the specification page
 * @param opts.realm Realm prefix for addresses, e.g. "fhir"
 * @param opts.sourceId Source identifier, e.g. "r4"
 * @param opts.file File name on the site, e.g. "http.html"
 * @param opts.siteUrl Base site URL ending with or without slash, e.g. "https://hl7.org/fhir/R4/"
 * @param opts.sourceTitle Display title of the source, e.g. "FHIR R4"
 */
export default function (_ctx: Context, _session: Session | null, opts: {
    html: string;
    realm: string;
    sourceId: string;
    file: string;
    siteUrl?: string | null;
    sourceTitle?: string;
}): types.specgraph.ParsedChapter[] {
    const pageSlug = opts.file.replace(/\.html?$/i, "").replace(/^\/+/, "");
    const pageAddr = `${opts.realm}/${opts.sourceId}/${pageSlug}`;
    const baseUrl = opts.siteUrl ? `${opts.siteUrl.replace(/\/+$/, "")}/${opts.file.replace(/^\/+/, "")}` : null;

    // 1. Narrow to main content container when present
    let body = opts.html;
    const segIdx = body.search(/<div\b[^>]*\bid=["']segment-content["'][^>]*>/i);
    if (segIdx >= 0) {
        body = body.slice(segIdx);
        const footIdx = body.search(/<div\b[^>]*\bid=["']segment-footer["'][^>]*>/i);
        if (footIdx >= 0) body = body.slice(0, footIdx);
    } else {
        const b = body.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
        if (b) body = b[1]!;
    }

    // 2. Strip noise that should never become text
    body = body
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<script\b[\s\S]*?<\/script>/gi, "")
        .replace(/<style\b[\s\S]*?<\/style>/gi, "")
        .replace(/<svg\b[\s\S]*?<\/svg>/gi, "")
        .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, "");

    const decodeEntities = (s: string) => s
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, "\"")
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));

    const stripTags = (s: string) => decodeEntities(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

    const htmlToMd = (frag: string): string => {
        let s = frag;
        // Preserve fenced code blocks
        s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
            const code = decodeEntities(inner.replace(/<[^>]+>/g, "")).replace(/^\n+|\n+$/g, "");
            return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
        });
        // Subheadings h5/h6 stay inside the chapter
        s = s.replace(/<h([56])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
            const clean = stripTags(inner.replace(/<span\b[^>]*class=["'][^"']*sectioncount[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, ""));
            return clean ? `\n\n${"#".repeat(Number(lvl))} ${clean}\n\n` : "";
        });
        // Inline code
        s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => `\`${stripTags(inner)}\``);
        // Tables -> pipe rows
        s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, tbl) => {
            const rows: string[] = [];
            for (const rm of tbl.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
                const cells = [...rm[1]!.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)]
                    .map(c => stripTags(c[1]!).replace(/\|/g, "\\|"));
                if (cells.length) rows.push(`| ${cells.join(" | ")} |`);
            }
            if (!rows.length) return "";
            if (rows.length > 1) {
                const cols = rows[0]!.split("|").length - 2;
                rows.splice(1, 0, `| ${Array(Math.max(1, cols)).fill("---").join(" | ")} |`);
            }
            return `\n\n${rows.join("\n")}\n\n`;
        });
        // Lists
        s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${stripTags(inner)}`);
        // Paragraphs and block breaks
        s = s.replace(/<br\s*\/?>/gi, "\n");
        s = s.replace(/<\/(?:p|div|blockquote|ul|ol|dl|dt|dd|section|article|tr)>/gi, "\n\n");
        s = s.replace(/<[^>]+>/g, "");
        s = decodeEntities(s)
            .replace(/[ \t]+\n/g, "\n")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
        return s;
    };

    const slugify = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section";
    const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
    const toSort = (num: string | null): number[] | null => {
        if (!num) return null;
        const parts = [...num.matchAll(/\d+/g)].map(m => parseInt(m[0], 10));
        return parts.length ? parts : null;
    };

    // 3. Find headings h1..h4 with optional preceding <a name="...">
    const headingRe = /(?:<a\b[^>]*\bname=["']([^"']+)["'][^>]*>\s*<\/a>\s*)*<h([1-4])\b([^>]*)>([\s\S]*?)<\/h\2>/gi;
    type RawSec = { level: number; title: string; sectionNum: string | null; anchor: string | null; start: number; bodyStart: number };
    const found: RawSec[] = [];
    for (const m of body.matchAll(headingRe)) {
        const preName = m[1] || null;
        const level = Number(m[2]);
        const attrs = m[3] || "";
        const inner = m[4] || "";
        const selfLink = inner.match(/href=["'][^"'#]*#([^"']+)["']/i)?.[1] ?? null;
        const idAttr = attrs.match(/\bid=["']([^"']+)["']/i)?.[1] ?? null;
        const rawSecNum = inner.match(/<span\b[^>]*class=["'][^"']*sectioncount[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? null;
        const secNum = rawSecNum ? stripTags(rawSecNum) || null : null;
        const cleanTitle = stripTags(
            inner
                .replace(/<span\b[^>]*class=["'][^"']*sectioncount[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, "")
                .replace(/<a\b[^>]*class=["'][^"']*self-link[^"']*["'][^>]*>[\s\S]*?<\/a>/gi, "")
        );
        if (!cleanTitle) continue;
        found.push({
            level,
            title: cleanTitle,
            sectionNum: secNum,
            anchor: selfLink || idAttr || preName,
            start: m.index!,
            bodyStart: m.index! + m[0].length,
        });
    }

    // Page title & official section number from first heading (h1 or top-level h2 with sectioncount)
    const docTitle = stripTags(opts.html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
        .replace(/\s*-\s*FHIR\s+v[\d.]+.*$/i, "")
        .trim();
    const firstIsRoot = found[0] && (found[0].level === 1 || (found[0].level === 2 && Boolean(found[0].sectionNum)));
    const rootTitle = firstIsRoot ? found[0]!.title : (docTitle || pageSlug);
    const rootSecNum = firstIsRoot ? found[0]!.sectionNum : (found.find(f => f.sectionNum)?.sectionNum ?? null);
    const rootPath = opts.sourceTitle ? [opts.sourceTitle, rootTitle] : [rootTitle];

    const chapters: types.specgraph.ParsedChapter[] = [];
    const usedAddrs = new Set<string>([pageAddr]);
    let ord = 0;

    // Intro text before first child heading (or full page if no headings)
    let firstIdx = 0;
    let introStart = 0;
    if (firstIsRoot) {
        introStart = found[0]!.bodyStart;
        firstIdx = 1;
    }
    const introEnd = found[firstIdx]?.start ?? body.length;
    const introMd = htmlToMd(body.slice(introStart, introEnd));
    chapters.push({
        addr: pageAddr,
        parentAddr: null,
        kind: "page",
        title: rootTitle,
        sectionNum: rootSecNum,
        sectionSort: toSort(rootSecNum),
        path: rootPath,
        level: 0,
        ord: ord++,
        text: introMd,
        file: opts.file,
        url: baseUrl,
        hash: sha256(`${rootTitle}\n${introMd}`),
    });

    // Heading stack for parent_addr and path[]
    const stack: Array<{ level: number; addr: string; title: string }> = [{ level: firstIsRoot ? found[0]!.level : 1, addr: pageAddr, title: rootTitle }];

    for (let i = firstIdx; i < found.length; i++) {
        const cur = found[i]!;
        const nextStart = found[i + 1]?.start ?? body.length;
        const text = htmlToMd(body.slice(cur.bodyStart, nextStart));

        while (stack.length > 1 && stack[stack.length - 1]!.level >= cur.level) stack.pop();
        const parent = stack[stack.length - 1]!;

        const rawAnchor = (cur.anchor || slugify(cur.title)).replace(/^#/, "").trim();
        let addr = `${pageAddr}#${rawAnchor}`;
        if (usedAddrs.has(addr)) {
            let n = 2;
            while (usedAddrs.has(`${addr}-${n}`)) n++;
            addr = `${addr}-${n}`;
        }
        usedAddrs.add(addr);

        const path = [...(opts.sourceTitle ? [opts.sourceTitle] : []), ...stack.map(s => s.title), cur.title];
        chapters.push({
            addr,
            parentAddr: parent.addr,
            kind: "heading",
            title: cur.title,
            sectionNum: cur.sectionNum,
            sectionSort: toSort(cur.sectionNum),
            path,
            level: stack.length,
            ord: ord++,
            text,
            file: opts.file,
            url: baseUrl ? `${baseUrl}#${rawAnchor}` : null,
            hash: sha256(`${path.join(" › ")}\n${text}`),
        });
        stack.push({ level: cur.level, addr, title: cur.title });
    }

    return chapters;
}
