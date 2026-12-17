const sql = `
ALTER TABLE specgraph.chapters
  ADD COLUMN IF NOT EXISTS summary text;

ALTER TABLE specgraph.concepts
  ADD COLUMN IF NOT EXISTS entity_class text,
  ADD COLUMN IF NOT EXISTS category text;

CREATE INDEX IF NOT EXISTS specgraph_concepts_cat
  ON specgraph.concepts (realm, category) WHERE status = 'live';
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({
            sql: `DROP INDEX IF EXISTS specgraph.specgraph_concepts_cat;
                  ALTER TABLE specgraph.concepts DROP COLUMN IF EXISTS category, DROP COLUMN IF EXISTS entity_class;
                  ALTER TABLE specgraph.chapters DROP COLUMN IF EXISTS summary;`,
        });
    },
};
