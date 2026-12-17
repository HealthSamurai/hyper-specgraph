# hyper-specgraph

**SpecGraph** is a [Hyper](https://github.com/HealthSamurai/hyper) plugin providing a version-aware, chapter-based Knowledge Graph over technical specifications (FHIR R4/R5/R6, FHIRPath, SMART on FHIR, SDC, IPS, SQL on FHIR, Subscriptions, Extensions — extensible to OMOP, openEHR, and other domains via `realm`).

## Key features

- **Chapter-first model (no synthetic chunks):** every anchored specification section has a stable address (`fhir/r4/http#cond-update`), a version-independent `topic_key` (`fhir/http#cond-update`), official numeric ordering (`section_sort`), and live HL7 URLs.
- **Version-aware hybrid search:** ParadeDB BM25 + OpenAI `text-embedding-3-large` (1536d) pgvector RRF + reliable `pg_trgm` prefix search, filterable by `realm`, `version`, or `sourceId`.
- **Cross-version diff:** compare any chapter across R4, R5, and R6 (`specgraph.diff`).
- **Verified-quote concept graph:** cached LLM `v3` extraction of typed concepts and directed relations with short `detail` explanations and code-verified verbatim quotes, plus deterministic + LLM-judged deduplication epochs.
- **Low-token agent navigation & canvas views:** `realms`, `sources`, `pages`, `outline`, `search`, `read`, `diff`, `concepts`, `concept`, `neighbors`, `path`, plus interactive `@view` pages (`homeView`, `sourceView`, `chapterView`, `conceptView`, `searchView`).

See [`SKILL.md`](./SKILL.md) for the complete schema, function reference, and agent usage examples.

## Installation in Hyper

Install as a user plugin in Hyper:

```bash
git clone https://github.com/HealthSamurai/hyper-specgraph ~/.hyper/user/specgraph
```

Then reload plugins and run migrations in Hyper:

```ts
await ctx.fns.plugins.reload({});
await ctx.fns.procs.migrate.up({});
```

## License

MIT
