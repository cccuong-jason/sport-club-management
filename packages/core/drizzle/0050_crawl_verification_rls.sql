-- Crawl-only verification (ADR 0045).
--   scm_venue_writer   the venue truth recompute (venue_field_verdicts), the judge (runs, cache,
--                      verdicts, budget, llm_assessment observations), the accuracy job and the
--                      operator's prior decisions (proposals, decisions, applied priors).
--                      Append-only logs get SELECT and INSERT only; projections and the budget
--                      ledger also UPDATE; venue_field_verdicts is rewritten per venue and
--                      source_accuracy per week (DELETE).
--   scm_ops_reader     operator reads through the API, everything but the raw answer cache,
--                      and the id, status and merge pointer of venues.
--   scm_app            nothing: verdicts and judge output are operator data for now.
-- observations.assessment is a new column of a table whose grants are unchanged.

REVOKE ALL ON venue_field_verdicts, llm_judge_runs, llm_judge_cache, llm_judge_verdicts, llm_judge_budget_days, source_accuracy, source_prior_proposals, source_prior_decisions, source_priors_applied FROM scm_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON venue_field_verdicts TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON llm_judge_runs TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON llm_judge_cache TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON llm_judge_verdicts TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON llm_judge_budget_days TO scm_venue_writer;
--> statement-breakpoint
-- A week's figures are replaced as a whole (a source that dropped out of a week leaves no row).
GRANT SELECT, INSERT, UPDATE, DELETE ON source_accuracy TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON source_prior_proposals TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT ON source_prior_decisions TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON source_priors_applied TO scm_venue_writer;
--> statement-breakpoint
GRANT SELECT ON venue_field_verdicts, llm_judge_runs, llm_judge_verdicts, llm_judge_budget_days, source_accuracy, source_prior_proposals, source_prior_decisions, source_priors_applied TO scm_ops_reader;
--> statement-breakpoint
ALTER TABLE venue_field_verdicts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE venue_field_verdicts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_cache ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_cache FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_verdicts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_verdicts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_budget_days ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE llm_judge_budget_days FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_accuracy ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_accuracy FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_prior_proposals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_prior_proposals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_prior_decisions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_prior_decisions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_priors_applied ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE source_priors_applied FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY venue_field_verdicts_writer_read ON venue_field_verdicts FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY venue_field_verdicts_writer_insert ON venue_field_verdicts FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_field_verdicts_writer_update ON venue_field_verdicts FOR UPDATE TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_field_verdicts_writer_delete ON venue_field_verdicts FOR DELETE TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_runs_writer_read ON llm_judge_runs FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_runs_writer_insert ON llm_judge_runs FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY llm_judge_runs_writer_update ON llm_judge_runs FOR UPDATE TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY llm_judge_cache_writer_read ON llm_judge_cache FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_cache_writer_insert ON llm_judge_cache FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY llm_judge_verdicts_writer_read ON llm_judge_verdicts FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_verdicts_writer_insert ON llm_judge_verdicts FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY llm_judge_budget_days_writer_read ON llm_judge_budget_days FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_budget_days_writer_insert ON llm_judge_budget_days FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY llm_judge_budget_days_writer_update ON llm_judge_budget_days FOR UPDATE TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_accuracy_writer_read ON source_accuracy FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_accuracy_writer_insert ON source_accuracy FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_accuracy_writer_update ON source_accuracy FOR UPDATE TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_accuracy_writer_delete ON source_accuracy FOR DELETE TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_prior_proposals_writer_read ON source_prior_proposals FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_prior_proposals_writer_insert ON source_prior_proposals FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_prior_decisions_writer_read ON source_prior_decisions FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_prior_decisions_writer_insert ON source_prior_decisions FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_priors_applied_writer_read ON source_priors_applied FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
CREATE POLICY source_priors_applied_writer_insert ON source_priors_applied FOR INSERT TO scm_venue_writer WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY source_priors_applied_writer_update ON source_priors_applied FOR UPDATE TO scm_venue_writer USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY venue_field_verdicts_ops_read ON venue_field_verdicts FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_runs_ops_read ON llm_judge_runs FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_verdicts_ops_read ON llm_judge_verdicts FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY llm_judge_budget_days_ops_read ON llm_judge_budget_days FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY source_accuracy_ops_read ON source_accuracy FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY source_prior_proposals_ops_read ON source_prior_proposals FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY source_prior_decisions_ops_read ON source_prior_decisions FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
CREATE POLICY source_priors_applied_ops_read ON source_priors_applied FOR SELECT TO scm_ops_reader USING (true);
--> statement-breakpoint
-- The judge reads the metadata of the snapshots its candidates cite (never the bytes: the
-- worker reads those from the content store), as scm_venue_writer and read-only.
GRANT SELECT (key, source, source_ref, url, kind, content_type, sha256, fetched_at) ON crawl_snapshots TO scm_venue_writer;
--> statement-breakpoint
CREATE POLICY crawl_snapshots_venue_writer_read ON crawl_snapshots FOR SELECT TO scm_venue_writer USING (true);
--> statement-breakpoint
-- Operators read verdicts per live venue: the venue's id, status and merge pointer only.
GRANT SELECT (id, status, merged_into_id) ON venues TO scm_ops_reader;
--> statement-breakpoint
CREATE POLICY venues_ops_read ON venues FOR SELECT TO scm_ops_reader USING (true);
