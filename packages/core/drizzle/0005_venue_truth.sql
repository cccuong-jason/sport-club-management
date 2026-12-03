CREATE TYPE "public"."observation_field" AS ENUM('name', 'address', 'location', 'phone', 'zalo', 'website', 'price', 'opening_hours', 'pitch_types', 'pitch_count', 'surface', 'lighting', 'parking', 'status', 'photo');--> statement-breakpoint
CREATE TYPE "public"."resolution_review_status" AS ENUM('open', 'matched', 'new', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."venue_source_kind" AS ENUM('google_places', 'osm', 'web_page', 'facebook_page', 'tiktok', 'directory_site', 'zalo_inquiry', 'player_checkin', 'owner', 'operator');--> statement-breakpoint
CREATE TYPE "public"."venue_status" AS ENUM('verified', 'multi_source', 'unverified', 'possibly_closed', 'owner_claimed');--> statement-breakpoint
CREATE TYPE "public"."verification_outcome" AS ENUM('answered', 'unreachable', 'no_answer', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."verification_task_kind" AS ENUM('zalo_inquiry', 'checkin_request', 'operator_review');--> statement-breakpoint
CREATE TYPE "public"."verification_task_status" AS ENUM('open', 'claimed', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"field" "observation_field" NOT NULL,
	"fact_key" text DEFAULT '' NOT NULL,
	"value" jsonb NOT NULL,
	"value_hash" text NOT NULL,
	"source" "venue_source_kind" NOT NULL,
	"source_ref" text NOT NULL,
	"source_family" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"evidence_key" text,
	"evidence_hash" text,
	"extractor" text,
	"extractor_confidence" real,
	"reporter_user_id" uuid,
	"weight" real DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "observations_idempotency_key" UNIQUE("source","source_ref","field","observed_at","value_hash"),
	CONSTRAINT "observations_extractor_confidence_ck" CHECK ("observations"."extractor_confidence" is null or ("observations"."extractor_confidence" >= 0 and "observations"."extractor_confidence" <= 1)),
	CONSTRAINT "observations_weight_ck" CHECK ("observations"."weight" >= 0)
);
--> statement-breakpoint
CREATE TABLE "resolution_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" "venue_source_kind" NOT NULL,
	"source_ref" text NOT NULL,
	"candidate" jsonb NOT NULL,
	"candidate_venue_ids" uuid[] NOT NULL,
	"scores" jsonb NOT NULL,
	"status" "resolution_review_status" DEFAULT 'open' NOT NULL,
	"decided_by" text,
	"decided_venue_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venue_facts" (
	"venue_id" uuid NOT NULL,
	"field" "observation_field" NOT NULL,
	"fact_key" text DEFAULT '' NOT NULL,
	"value" jsonb NOT NULL,
	"confidence" real NOT NULL,
	"last_verified_at" timestamp with time zone,
	"supporting_sources" integer NOT NULL,
	"conflicting" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_facts_pk" PRIMARY KEY("venue_id","field","fact_key"),
	CONSTRAINT "venue_facts_confidence_ck" CHECK ("venue_facts"."confidence" >= 0 and "venue_facts"."confidence" <= 1),
	CONSTRAINT "venue_facts_sources_ck" CHECK ("venue_facts"."supporting_sources" >= 0)
);
--> statement-breakpoint
CREATE TABLE "venue_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"source" "venue_source_kind" NOT NULL,
	"source_ref" text NOT NULL,
	"source_family" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "venue_sources_source_ref_key" UNIQUE("source","source_ref")
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"display_name" text NOT NULL,
	"name_key" text DEFAULT '' NOT NULL,
	"location" geography(Point,4326),
	"status" "venue_status" DEFAULT 'unverified' NOT NULL,
	"confidence" real DEFAULT 0 NOT NULL,
	"demand_weight" real DEFAULT 1 NOT NULL,
	"phone_unreachable_count" integer DEFAULT 0 NOT NULL,
	"last_verified_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venues_slug_key" UNIQUE("slug"),
	CONSTRAINT "venues_confidence_ck" CHECK ("venues"."confidence" >= 0 and "venues"."confidence" <= 1),
	CONSTRAINT "venues_demand_ck" CHECK ("venues"."demand_weight" > 0),
	CONSTRAINT "venues_unreachable_ck" CHECK ("venues"."phone_unreachable_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "verification_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"kind" "verification_task_kind" NOT NULL,
	"field" "observation_field",
	"scope" text DEFAULT '' NOT NULL,
	"status" "verification_task_status" DEFAULT 'open' NOT NULL,
	"priority" real NOT NULL,
	"created_by" text NOT NULL,
	"claimed_by" text,
	"claimed_at" timestamp with time zone,
	"claim_expires_at" timestamp with time zone,
	"outcome" "verification_outcome",
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_tasks_priority_ck" CHECK ("verification_tasks"."priority" >= 0),
	CONSTRAINT "verification_tasks_scope_ck" CHECK ("verification_tasks"."scope" = coalesce("verification_tasks"."field"::text, ''))
);
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_reviews" ADD CONSTRAINT "resolution_reviews_decided_venue_id_venues_id_fk" FOREIGN KEY ("decided_venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_facts" ADD CONSTRAINT "venue_facts_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_sources" ADD CONSTRAINT "venue_sources_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_tasks" ADD CONSTRAINT "verification_tasks_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "observations_venue_field_idx" ON "observations" USING btree ("venue_id","field","fact_key");--> statement-breakpoint
CREATE INDEX "observations_field_value_idx" ON "observations" USING btree ("field","value_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "resolution_reviews_open_key" ON "resolution_reviews" USING btree ("source","source_ref") WHERE "resolution_reviews"."status" = 'open';--> statement-breakpoint
CREATE INDEX "venue_facts_field_idx" ON "venue_facts" USING btree ("field");--> statement-breakpoint
CREATE INDEX "venue_sources_venue_idx" ON "venue_sources" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "venues_location_gist" ON "venues" USING gist ("location");--> statement-breakpoint
CREATE INDEX "venues_status_idx" ON "venues" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "verification_tasks_active_key" ON "verification_tasks" USING btree ("venue_id","kind","scope") WHERE "verification_tasks"."status" in ('open', 'claimed');--> statement-breakpoint
CREATE INDEX "verification_tasks_queue_idx" ON "verification_tasks" USING btree ("status","priority");