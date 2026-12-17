const sql = `
ALTER TABLE specgraph.sources
  ADD COLUMN IF NOT EXISTS version_tag text,
  ADD COLUMN IF NOT EXISTS is_latest boolean NOT NULL DEFAULT false;

UPDATE specgraph.sources
SET version_tag = id
WHERE version_tag IS NULL;

ALTER TABLE specgraph.chapters
  ADD COLUMN IF NOT EXISTS version text,
  ADD COLUMN IF NOT EXISTS topic_key text;

UPDATE specgraph.chapters c
SET version = COALESCE(s.version_tag, s.id),
    topic_key = regexp_replace(c.addr, '^([^/]+)/[^/]+/(.*)$', '\\1/\\2')
FROM specgraph.sources s
WHERE c.source_id = s.id AND (c.version IS NULL OR c.topic_key IS NULL);

CREATE INDEX IF NOT EXISTS specgraph_chapters_version ON specgraph.chapters (realm, version) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS specgraph_chapters_topic ON specgraph.chapters (topic_key) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS specgraph_chapters_title_trgm ON specgraph.chapters USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS specgraph_concepts_name_trgm ON specgraph.concepts USING gin (name gin_trgm_ops);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({
            sql: `DROP INDEX IF EXISTS specgraph.specgraph_chapters_version;
                  DROP INDEX IF EXISTS specgraph.specgraph_chapters_topic;
                  DROP INDEX IF EXISTS specgraph.specgraph_chapters_title_trgm;
                  DROP INDEX IF EXISTS specgraph.specgraph_concepts_name_trgm;
                  ALTER TABLE specgraph.chapters DROP COLUMN IF EXISTS version, DROP COLUMN IF EXISTS topic_key;
                  ALTER TABLE specgraph.sources DROP COLUMN IF EXISTS version_tag, DROP COLUMN IF EXISTS is_latest;`,
        });
    },
};
