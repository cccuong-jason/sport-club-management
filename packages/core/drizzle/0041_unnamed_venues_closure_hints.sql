CREATE TABLE "venue_closure_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"reason" text NOT NULL,
	"witness_weight" real NOT NULL,
	"witnesses" jsonb NOT NULL,
	"contradiction" jsonb,
	"window_days" integer NOT NULL,
	"rule_version" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_closure_decisions_outcome_ck" CHECK (outcome in ('possibly_closed', 'cleared')),
	CONSTRAINT "venue_closure_decisions_reason_ck" CHECK (reason in ('closure_hints', 'contradicted', 'lapsed')),
	CONSTRAINT "venue_closure_decisions_reason_outcome_ck" CHECK (("venue_closure_decisions"."outcome" = 'possibly_closed') = ("venue_closure_decisions"."reason" = 'closure_hints')),
	CONSTRAINT "venue_closure_decisions_contradiction_ck" CHECK (("venue_closure_decisions"."reason" = 'contradicted') = ("venue_closure_decisions"."contradiction" is not null)),
	CONSTRAINT "venue_closure_decisions_weight_ck" CHECK ("venue_closure_decisions"."witness_weight" >= 0),
	CONSTRAINT "venue_closure_decisions_window_ck" CHECK ("venue_closure_decisions"."window_days" between 1 and 3650),
	CONSTRAINT "venue_closure_decisions_rule_ck" CHECK ("venue_closure_decisions"."rule_version" ~ '^[a-z0-9][a-z0-9.-]{0,39}$'),
	CONSTRAINT "venue_closure_decisions_witnesses_ck" CHECK (jsonb_typeof("venue_closure_decisions"."witnesses") = 'array')
);
--> statement-breakpoint
CREATE TABLE "venue_closure_state" (
	"venue_id" uuid PRIMARY KEY NOT NULL,
	"possibly_closed" boolean NOT NULL,
	"since" timestamp with time zone,
	"last_decision_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_closure_state_since_ck" CHECK ("venue_closure_state"."possibly_closed" = ("venue_closure_state"."since" is not null))
);
--> statement-breakpoint
ALTER TABLE "venue_sources" ADD COLUMN "name_label" jsonb;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "name_source" text DEFAULT 'observed' NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "name_label" jsonb;--> statement-breakpoint
ALTER TABLE "venue_search" ADD COLUMN "name_label" jsonb;--> statement-breakpoint
ALTER TABLE "coverage_stats" ADD COLUMN "generated_names" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_change_events" ADD COLUMN "evidence_hash" text;--> statement-breakpoint
ALTER TABLE "venue_coverage" ADD COLUMN "name_source" text DEFAULT 'observed' NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_closure_decisions" ADD CONSTRAINT "venue_closure_decisions_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_closure_state" ADD CONSTRAINT "venue_closure_state_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_closure_state" ADD CONSTRAINT "venue_closure_state_decision_fk" FOREIGN KEY ("last_decision_id") REFERENCES "public"."venue_closure_decisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_closure_decisions_venue_idx" ON "venue_closure_decisions" USING btree ("venue_id","id");--> statement-breakpoint
CREATE INDEX "crawl_item_events_not_seen_idx" ON "crawl_item_events" USING btree ("version") WHERE "crawl_item_events"."event" = 'not_seen';--> statement-breakpoint
CREATE INDEX "crawl_change_events_hint_idx" ON "crawl_change_events" USING btree ("observed_at") WHERE "crawl_change_events"."kind" in ('closure_hint', 'opening_hint');--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_name_source_ck" CHECK ("venues"."name_source" in ('observed', 'generated'));--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_name_label_ck" CHECK (("venues"."name_source" = 'generated') = ("venues"."name_label" is not null)
        and ("venues"."name_source" = 'observed' or "venues"."display_name" = ''));--> statement-breakpoint
ALTER TABLE "coverage_stats" ADD CONSTRAINT "coverage_stats_generated_ck" CHECK ("coverage_stats"."generated_names" between 0 and "coverage_stats"."venues");--> statement-breakpoint
ALTER TABLE "crawl_change_events" ADD CONSTRAINT "crawl_change_events_evidence_ck" CHECK ("crawl_change_events"."evidence_hash" is null or "crawl_change_events"."evidence_hash" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "venue_coverage" ADD CONSTRAINT "venue_coverage_name_source_ck" CHECK ("venue_coverage"."name_source" in ('observed', 'generated'));