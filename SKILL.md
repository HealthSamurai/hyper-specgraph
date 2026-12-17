---
name: specgraph
description: "Version-aware, chapter-based knowledge graph over technical specifications (FHIR R4/R5/R6, FHIRPath, SMART, SDC, IPS, SQL on FHIR, Subscriptions, Extensions; extensible to OMOP/openEHR via realm), with hybrid BM25+vector search, cross-version diff, low-token agent navigation, and verified-quote concept graph."
---

# SpecGraph

Version-aware Knowledge Graph over technical specifications stored in its own PostgreSQL schema (`specgraph`). Built for **low-token agent navigation** and **clickable canvas browsing**.

## Data model & structure

SpecGraph has three layers:

1. **Sources & Chapters (no synthetic chunks)**
   - **`realm`**: top-level standard domain (`fhir`, `omop`, `openehr`, …). Concepts and deduplication live inside a realm; cross-realm mappings are ordinary relations.
   - **`sources`**: specification editions (`r4`, `r5`, `r6`, `fhirpath`, `smart-app-launch`, `sdc`, `ips`, `sql-on-fhir`, `subscriptions`, `extensions`, …) with `version`, `version_tag`, `site_url`, `package`.
   - **`chapters`**: the atomic unit — one anchored section of a specification page.
     - Stable primary key **`addr`**: `<realm>/<sourceId>/<page>#<anchor>`, e.g. `fhir/r4/http#cond-update`, `fhir/r5/subscriptions#overview-topic`, `fhir/fhirpath/index#descendants--collection`.
     - Version-independent **`topic_key`**: `<realm>/<page>#<anchor>`, e.g. `fhir/http#cond-update` — links the same chapter across `r4`, `r5`, `r6`.
     - Official numeric ordering via `section_num` (`"3.1.0.4.3"`) and `section_sort` (`int[]`), plus parent tree (`parent_addr`, `path[]`), `summary`, `url` (live HL7 URL), ParadeDB BM25 index, `pg_trgm` prefix index, and 1536d OpenAI `text-embedding-3-large` HNSW vector.

2. **Knowledge Graph (realm-scoped)**
   - **`concepts`**: canonical technical entities (`id` like `fhir/c/conditional-update`), typed with `kind` (`resource`, `canonical-resource`, `datatype`, `element`, `operation`, `searchparam`, `api`, `pattern`, `feature`, `profile`, `valueset`, `codesystem`, `header`, `statuscode`, `specification`, `concept`), `entity_class` (`class | instance`), `category` (`exchange`, `terminology`, `conformance`, `clinical`, `security`, …), `definition`, `home_addr`, and 1536d vector.
   - **`concept_aliases`**: normalized aliases mapped to canonical `concept_id`.
   - **`relations`**: directed edges `(from_id, rel, to_id)` with a short human-readable **`detail`** string explaining *how/why* they relate, `confidence`, and `origin`. Relation types: `is-a`, `part-of`, `has-part`, `uses`, `extends`, `constrains`, `depends-on`, `defines`, `replaces`, `alternative-to`, `related-to`.
   - **`merge_decisions`**: reversible deduplication & taxonomy audit log (`merge | is-a | related | distinct`).

3. **Provenance Bridge (Sources ↔ Graph)**
   - **`extractions`**: LLM extraction cache keyed by `(chapter_addr, chapter_hash, model, prompt_ver)`.
   - **`chapter_concepts`**: links each concept to every chapter that `defined`, `described`, or `mentioned` it, with a code-verified verbatim `quote`. Because chapters carry `version`, every concept automatically knows which versions (`r4`, `r5`, `r6`, …) cover it.
   - **`relation_evidence`**: links each graph edge to the chapter(s) and verified `quote` proving it.

## Scope & boundary with `fhir-studio`

- **`specgraph`** owns specification **prose** (chapters, hybrid search, cross-version diff), LLM-extracted **concepts & semantic relations** (with `detail` and verified quotes), and multi-realm knowledge (`fhir`, `omop`, `openehr`).
- **`fhir-studio`** owns exact FHIR package artifacts (`StructureDefinition`, element cardinalities/types/bindings, profiles, ValueSets, CodeSystems — use `fhirStudio.find`, `fhirStudio.get`, `fhirStudio.elements`, `fhirStudio.indexRefs`). Do **not** duplicate FHIR package parsing inside `specgraph`.

## Indexed specifications (`realm: "fhir"`)

- **FHIR Core**: `r4` (4.0.1), `r5` (5.0.0), `r6` (6.0.0-ballot3 CI Build)
- **FHIRPath**: `fhirpath` (3.0.0)
- **SMART**: `smart-app-launch` (2.2.0), `smart-bulk-data` (2.0.0), `smart-web-messaging` (1.0.0), `smart-health-cards-links` (1.0.0), `smart-shc-vaccination` (1.0.0)
- **Key IGs**: `sdc` (3.0.0), `ips` (2.0.0), `sql-on-fhir` (2.1.0-pre), `subscriptions` (R5 Backport 1.1.0), `extensions` (5.2.0)

Call `specgraph.sources({})` for live counts at any time.

## Which function for which question

| Question / Intent | Call |
|---|---|
| What realms / specs are loaded? | `specgraph.realms({})` · `specgraph.sources({ realm? })` · `specgraph.stats({})` |
| Find chapters by meaning or keywords (default hybrid BM25 + vector RRF) | `specgraph.search({ query, realm?, version?, sourceId?, addrPrefix?, limit? })` |
| Find chapters by partial/prefix words (`slic* discriminat*`) | `specgraph.search({ query, prefix: true, realm?, version? })` |
| Browse a spec's official numbered Table of Contents | `specgraph.pages({ sourceId, query?, limit? })` |
| See subsections of one page before reading full text | `specgraph.outline({ sourceId, file?, prefix? })` |
| Read one chapter in bounded slices (low tokens) + version siblings + `prev`/`next` | `specgraph.read({ addr, offset?, maxChars?, includeChildren? })` |
| Compare the same chapter across R4, R5, R6 | `specgraph.diff({ addr })` or `specgraph.diff({ topicKey })` |
| Search or filter concepts by realm, version, or kind | `specgraph.concepts({ realm?, version?, kind?, query?, prefix?, limit? })` |
| Inspect one concept: definition, relations (`detail`), citing chapters & quotes | `specgraph.concept({ id?, name?, realm? })` |
| Walk 1–2 hops around a concept in the graph | `specgraph.neighbors({ id?, name?, realm?, rel?, direction?, depth?, limit? })` |
| Find shortest path between two concepts | `specgraph.path({ from, to, realm?, maxDepth? })` |

## Low-token agent workflow (worked examples)

```ts
// 1. Hybrid search (BM25 + text-embedding-3-large RRF), optionally scoped to a version
const hits = await ctx.fns.specgraph.search({
  query: "optimistic locking prevent lost update",
  realm: "fhir",
  version: "r4",
  limit: 5,
});

// 2. Read just the needed slice (default maxChars: 12000; check `truncated` and `versions`)
const ch = await ctx.fns.specgraph.read({
  addr: hits.hits[0].addr, // e.g. "fhir/r4/http#concurrency"
  maxChars: 3000,
});
// ch.url -> official HL7 URL; ch.versions -> R4/R5/R6 siblings; ch.prev / ch.next -> adjacent chapters

// 3. Compare across R4 / R5 / R6
const d = await ctx.fns.specgraph.diff({ addr: "fhir/r4/http#cond-update" });

// 4. Explore the concept graph
const nb = await ctx.fns.specgraph.neighbors({ name: "Slicing", depth: 1, limit: 10 });
const p = await ctx.fns.specgraph.path({ from: "ETag", to: "OperationOutcome" });
const c = await ctx.fns.specgraph.concept({ name: "Conditional Update", realm: "fhir" });
```

Always cite `addr` and `url` (and quote verbatim from `ch.text` or `c.chapters[].quote`) when answering specification questions.

### Agent tips & gotchas

- **Scope searches when possible**: pass `version` (`"r4"`, `"r5"`, `"r6"`) or `sourceId` (`"smart-app-launch"`, `"fhirpath"`, `"sdc"`) to `specgraph.search` for sharper hybrid ranking.
- **Parent page vs subsections**: if `specgraph.read` on a page-level `addr` returns only an intro or TOC, follow `ch.children` into the specific child chapters.
- **Reading `specgraph.path` steps**: each step includes a ready-to-read `arrow` string (e.g. `Slice <--[defines]-- Profile` when traversing an incoming edge `direction: "in"`).
- **Keep `read` bounded**: use `maxChars: 3000`–`6000` and paginate with `offset` when `truncated: true`.

## Ingestion, extraction, dedup & embeddings

- `specgraph.ingestFhirToc({ sourceId, realm, title, siteUrl, version?, versionTag?, release?, package?, concurrency? })` — ingest a full published HL7 FHIR Core site from `toc.html`.
- `specgraph.ingestIgSite({ sourceId, realm, title, siteUrl, version?, versionTag?, release?, package?, concurrency? })` — ingest any published HL7 IG Publisher site (`toc.html`).
- `specgraph.ingestSite({ sourceId, realm, title, siteUrl, pages, ... })` — ingest an explicit list of HTML pages.
- `specgraph.embed({ texts, model? })` / `specgraph.embedSync({ target?, model?, realm?, sourceId?, batchSize?, concurrency? })` — incremental parallel batch embeddings (`text-embedding-3-large`, 1536d).
- `specgraph.extractChapter({ addr, model?, promptVer?, specContext?, force? })` / `specgraph.extractBatch({ sourceId, files?, model?, promptVer?, concurrency?, minChars?, force? })` — cached LLM `v3` extraction (`chapterSummary`, typed concepts, directed relations with `detail`, and code-verified verbatim quotes).
- `specgraph.dedupEpoch({ realm?, dryRun? })` — deterministic rule-based deduplication epoch.
- `specgraph.dedupLlmEpoch({ realm?, model?, maxPairs?, batchSize?, minProb?, dryRun? })` — lexical + pgvector kNN blocking + batched LLM judge (`merge` / `is-a` / `related` / `distinct`).
- `specgraph.mergeConcepts({ keep, drop, reason, decidedBy?, prob? })` — atomic reversible concept merge.

## Canvas views (`@view`)

Open any view on the canvas with `ctx.fns.canvas.show({ args: { fn, params }, title })`:
- `specgraph.homeView({ realm? })` — realm switcher, stats, list of sources.
- `specgraph.sourceView({ sourceId, file? })` — single-line numbered TOC of pages, or one page's full chapter outline.
- `specgraph.chapterView({ addr })` — breadcrumbs, R4/R5/R6 version switcher pills, rendered Markdown, prev/next, subsections, and linked concepts with quotes.
- `specgraph.conceptView({ id?, realm?, kind?, query? })` — concept list with kind filters & version badges, or one concept's detail card with relations (`detail`) and quotes.
- `specgraph.searchView({ query?, mode?, realm?, version?, sourceId? })` — hybrid/BM25/prefix search with version filter pills.
