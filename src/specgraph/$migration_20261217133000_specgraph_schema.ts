const sql = `
CREATE SCHEMA IF NOT EXISTS specgraph;

CREATE TABLE IF NOT EXISTS specgraph.sources (
  id         text PRIMARY KEY,
  realm      text NOT NULL,
  kind       text NOT NULL,
  title      text NOT NULL,
  package    text,
  version    text,
  release    text,
  repo_url   text,
  sha        text,
  site_url   text,
  synced_at  timestamptz
);
CREATE INDEX IF NOT EXISTS specgraph_sources_realm ON specgraph.sources(realm);

CREATE TABLE IF NOT EXISTS specgraph.chapters (
  id           bigserial NOT NULL UNIQUE,
  addr         text PRIMARY KEY,
  source_id    text NOT NULL REFERENCES specgraph.sources(id) ON DELETE CASCADE,
  realm        text NOT NULL,
  parent_addr  text REFERENCES specgraph.chapters(addr) ON DELETE CASCADE,
  kind         text NOT NULL,
  title        text NOT NULL,
  section_num  text,
  path         text[] NOT NULL DEFAULT '{}',
  level        int NOT NULL DEFAULT 0,
  ord          int NOT NULL DEFAULT 0,
  text         text NOT NULL,
  canonical    text,
  element_path text,
  file         text NOT NULL,
  url          text,
  hash         text NOT NULL,
  status       text NOT NULL DEFAULT 'live',
  changed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS specgraph_chapters_source ON specgraph.chapters(source_id, file, ord);
CREATE INDEX IF NOT EXISTS specgraph_chapters_parent ON specgraph.chapters(parent_addr);
CREATE INDEX IF NOT EXISTS specgraph_chapters_realm ON specgraph.chapters(realm, kind, status);
CREATE INDEX IF NOT EXISTS specgraph_chapters_bm25 ON specgraph.chapters USING bm25
  (id, (title::pdb.simple('stemmer=english')), (text::pdb.simple('stemmer=english')), realm, source_id, kind, status)
  WITH (key_field='id');

CREATE TABLE IF NOT EXISTS specgraph.concepts (
  id           text PRIMARY KEY,
  cid          bigserial NOT NULL UNIQUE,
  realm        text NOT NULL,
  kind         text NOT NULL,
  name         text NOT NULL,
  norm         text NOT NULL,
  definition   text,
  origin       text NOT NULL,
  home_addr    text REFERENCES specgraph.chapters(addr) ON DELETE SET NULL,
  canonical    text,
  element_path text,
  merged_into  text REFERENCES specgraph.concepts(id),
  status       text NOT NULL DEFAULT 'live',
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS specgraph_concepts_realm_norm ON specgraph.concepts(realm, norm);
CREATE INDEX IF NOT EXISTS specgraph_concepts_bm25 ON specgraph.concepts USING bm25
  (cid, (name::pdb.simple('stemmer=english')), (definition::pdb.simple('stemmer=english')), realm, kind, status)
  WITH (key_field='cid');

CREATE TABLE IF NOT EXISTS specgraph.concept_aliases (
  realm       text NOT NULL,
  norm        text NOT NULL,
  concept_id  text NOT NULL REFERENCES specgraph.concepts(id) ON DELETE CASCADE,
  raw_name    text NOT NULL,
  source      text NOT NULL,
  PRIMARY KEY (realm, norm)
);
CREATE INDEX IF NOT EXISTS specgraph_aliases_concept ON specgraph.concept_aliases(concept_id);

CREATE TABLE IF NOT EXISTS specgraph.relations (
  id          bigserial PRIMARY KEY,
  from_id     text NOT NULL REFERENCES specgraph.concepts(id) ON DELETE CASCADE,
  rel         text NOT NULL,
  to_id       text NOT NULL REFERENCES specgraph.concepts(id) ON DELETE CASCADE,
  origin      text NOT NULL,
  confidence  real NOT NULL DEFAULT 1.0,
  status      text NOT NULL DEFAULT 'live',
  UNIQUE (from_id, rel, to_id)
);
CREATE INDEX IF NOT EXISTS specgraph_relations_from ON specgraph.relations(from_id);
CREATE INDEX IF NOT EXISTS specgraph_relations_to ON specgraph.relations(to_id);

CREATE TABLE IF NOT EXISTS specgraph.extractions (
  id            bigserial PRIMARY KEY,
  chapter_addr  text NOT NULL REFERENCES specgraph.chapters(addr) ON DELETE CASCADE,
  chapter_hash  text NOT NULL,
  model         text NOT NULL,
  prompt_ver    text NOT NULL,
  status        text NOT NULL,
  raw           jsonb,
  error         text,
  tokens_in     int,
  tokens_out    int,
  ms            int,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chapter_addr, chapter_hash, model, prompt_ver)
);

CREATE TABLE IF NOT EXISTS specgraph.chapter_concepts (
  id            bigserial PRIMARY KEY,
  chapter_addr  text NOT NULL REFERENCES specgraph.chapters(addr) ON DELETE CASCADE,
  concept_id    text NOT NULL REFERENCES specgraph.concepts(id) ON DELETE CASCADE,
  extraction_id bigint REFERENCES specgraph.extractions(id) ON DELETE CASCADE,
  role          text NOT NULL,
  raw_name      text,
  quote         text,
  verified      boolean NOT NULL DEFAULT false,
  linked_by     text NOT NULL
);
CREATE INDEX IF NOT EXISTS specgraph_cc_chapter ON specgraph.chapter_concepts(chapter_addr);
CREATE INDEX IF NOT EXISTS specgraph_cc_concept ON specgraph.chapter_concepts(concept_id);

CREATE TABLE IF NOT EXISTS specgraph.relation_evidence (
  id            bigserial PRIMARY KEY,
  relation_id   bigint NOT NULL REFERENCES specgraph.relations(id) ON DELETE CASCADE,
  chapter_addr  text NOT NULL REFERENCES specgraph.chapters(addr) ON DELETE CASCADE,
  extraction_id bigint REFERENCES specgraph.extractions(id) ON DELETE CASCADE,
  quote         text,
  verified      boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS specgraph_re_rel ON specgraph.relation_evidence(relation_id);
CREATE INDEX IF NOT EXISTS specgraph_re_chapter ON specgraph.relation_evidence(chapter_addr);

CREATE TABLE IF NOT EXISTS specgraph.merge_decisions (
  id          bigserial PRIMARY KEY,
  realm       text NOT NULL,
  left_id     text NOT NULL REFERENCES specgraph.concepts(id),
  right_id    text NOT NULL REFERENCES specgraph.concepts(id),
  verdict     text NOT NULL,
  prob        real,
  reason      text,
  decided_by  text NOT NULL,
  applied_at  timestamptz,
  undone_at   timestamptz,
  UNIQUE (left_id, right_id)
);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql: "DROP SCHEMA IF EXISTS specgraph CASCADE" }); },
};
