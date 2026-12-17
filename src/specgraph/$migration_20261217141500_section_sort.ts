const sql = `
ALTER TABLE specgraph.chapters
  ADD COLUMN IF NOT EXISTS section_sort int[];

UPDATE specgraph.chapters
SET section_sort = (
  SELECT array_agg(m[1]::int)
  FROM regexp_matches(section_num, '([0-9]+)', 'g') AS m
)
WHERE section_num IS NOT NULL AND section_sort IS NULL;

CREATE INDEX IF NOT EXISTS specgraph_chapters_sec_sort
  ON specgraph.chapters (source_id, section_sort, file, ord);
`;

export default {
    up: async (ctx: Context) => { await ctx.fns.procs.db.exec({ sql }); },
    down: async (ctx: Context) => {
        await ctx.fns.procs.db.exec({ sql: `DROP INDEX IF EXISTS specgraph.specgraph_chapters_sec_sort; ALTER TABLE specgraph.chapters DROP COLUMN IF EXISTS section_sort;` });
    },
};
