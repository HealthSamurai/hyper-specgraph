/**
 * Adds covering performance indexes for batched kNN dedup, concept mention counts, and extraction status lookups.
 */
export default {
    async up(ctx: Context) {
        await ctx.fns.procs.db.exec({
            sql: `
                CREATE INDEX IF NOT EXISTS specgraph_concepts_realm_live_cid
                    ON specgraph.concepts (realm, cid DESC)
                    WHERE status = 'live' AND embedding IS NOT NULL;

                CREATE INDEX IF NOT EXISTS specgraph_cc_concept_chapter
                    ON specgraph.chapter_concepts (concept_id, chapter_addr);

                CREATE INDEX IF NOT EXISTS specgraph_extractions_ok_chapter
                    ON specgraph.extractions (chapter_addr)
                    WHERE status = 'ok';
            `,
        });
    },
};
