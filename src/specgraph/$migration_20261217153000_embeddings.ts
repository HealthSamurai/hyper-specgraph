const sql = `
ALTER TABLE specgraph.chapters
  ADD COLUMN IF NOT EXISTS embedding vector(1536),
  ADD COLUMN IF NOT EXISTS embedding_hash text;

ALTER TABLE specgraph.concepts
  ADD COLUMN IF NOT EXISTS embedding vector(1536),
  ADD COLUMN IF NOT EXISTS embedding_hash text;

CREATE INDEX IF NOT EXISTS specgraph_chapters_vec
  ON specgraph.chapters USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL AND status = 'live';

CREATE INDEX IF NOT EXISTS specgraph_concepts_vec
  ON specgraph.concepts USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL AND status = 'live';
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({
            sql: `DROP INDEX IF EXISTS specgraph.specgraph_chapters_vec;
                  DROP INDEX IF EXISTS specgraph.specgraph_concepts_vec;
                  ALTER TABLE specgraph.chapters DROP COLUMN IF EXISTS embedding, DROP COLUMN IF EXISTS embedding_hash;
                  ALTER TABLE specgraph.concepts DROP COLUMN IF EXISTS embedding, DROP COLUMN IF EXISTS embedding_hash;`,
        });
    },
};
