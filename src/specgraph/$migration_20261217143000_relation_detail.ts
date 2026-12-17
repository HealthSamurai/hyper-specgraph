const sql = `
ALTER TABLE specgraph.relations
  ADD COLUMN IF NOT EXISTS detail text;

ALTER TABLE specgraph.relation_evidence
  ADD COLUMN IF NOT EXISTS detail text;
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({
            sql: `ALTER TABLE specgraph.relations DROP COLUMN IF EXISTS detail;
                  ALTER TABLE specgraph.relation_evidence DROP COLUMN IF EXISTS detail;`,
        });
    },
};
