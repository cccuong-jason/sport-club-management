-- Storage portability and crawl data at scale (ADR 0034).
--
-- blob_objects, crawl_blob_gc: written by the worker as scm_crawler only; no access for scm_app.
-- Indexes on crawler tables, each for one query of the crawl_retention job:
--   crawl_snapshots_sha_hash        "is this blob still referenced?" (equality only; a hash
--                                   index is about a fifth of a btree on a 64-char key)
--   crawl_snapshots_last_seen_idx   snapshots not seen since the cutoff, oldest first
--   crawl_snapshots_related_gin     "does a kept page list this snapshot as related?" (partial:
--                                   only pages have related snapshots)
--   crawl_job_keys_completed_brin   job keys older than the cutoff (insert-only, time-ordered)
-- observations stay append-only (ADR 0015): no role gains DELETE on them here.

REVOKE ALL ON blob_objects, crawl_blob_gc FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON blob_objects TO scm_crawler;
--> statement-breakpoint
-- UPDATE only because SELECT ... FOR UPDATE needs it: the collector locks marks; no column changes.
GRANT SELECT, INSERT, UPDATE, DELETE ON crawl_blob_gc TO scm_crawler;
--> statement-breakpoint
ALTER TABLE blob_objects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE blob_objects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_blob_gc ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE crawl_blob_gc FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY blob_objects_crawler ON blob_objects TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY crawl_blob_gc_crawler ON crawl_blob_gc TO scm_crawler USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE INDEX crawl_snapshots_sha_hash ON crawl_snapshots USING hash (sha256);
--> statement-breakpoint
CREATE INDEX crawl_snapshots_last_seen_idx ON crawl_snapshots (last_seen_at);
--> statement-breakpoint
CREATE INDEX crawl_snapshots_related_gin ON crawl_snapshots USING gin (related jsonb_path_ops)
  WHERE related <> '[]'::jsonb;
--> statement-breakpoint
CREATE INDEX crawl_job_keys_completed_brin ON crawl_job_keys USING brin (completed_at);
