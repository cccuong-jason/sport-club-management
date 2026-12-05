CREATE TABLE "crawl_cells" (
	"area_id" text NOT NULL,
	"source_id" text NOT NULL,
	"cell_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"cursor" jsonb,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"lease_run_id" uuid,
	"lease_until" timestamp with time zone,
	"last_run_id" uuid,
	"last_error_code" text,
	"found" integer DEFAULT 0 NOT NULL,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_cells_pk" PRIMARY KEY("area_id","source_id","cell_key"),
	CONSTRAINT "crawl_cells_status_chk" CHECK ("crawl_cells"."status" in ('pending', 'running', 'done', 'failed')),
	CONSTRAINT "crawl_cells_key_chk" CHECK ("crawl_cells"."cell_key" ~ '^(area|g[0-9.]+:[0-9]+|l:[a-z0-9-]{1,60})$'),
	CONSTRAINT "crawl_cells_counts_chk" CHECK ("crawl_cells"."attempts" >= 0 and "crawl_cells"."found" >= 0),
	CONSTRAINT "crawl_cells_lease_chk" CHECK (("crawl_cells"."status" = 'running') = ("crawl_cells"."lease_run_id" is not null and "crawl_cells"."lease_until" is not null))
);
--> statement-breakpoint
CREATE TABLE "crawl_frontier" (
	"id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"host" text NOT NULL,
	"source_id" text NOT NULL,
	"origin_source_id" text NOT NULL,
	"area_id" text,
	"priority" integer DEFAULT 50 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone,
	"lease_run_id" uuid,
	"lease_until" timestamp with time zone,
	"etag" text,
	"last_modified" text,
	"content_sha256" text,
	"last_error_code" text,
	"last_fetched_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_frontier_status_chk" CHECK ("crawl_frontier"."status" in ('queued', 'claimed', 'done', 'failed')),
	CONSTRAINT "crawl_frontier_priority_chk" CHECK ("crawl_frontier"."priority" between 0 and 100),
	CONSTRAINT "crawl_frontier_attempts_chk" CHECK ("crawl_frontier"."attempts" >= 0),
	CONSTRAINT "crawl_frontier_url_chk" CHECK ("crawl_frontier"."canonical_url" ~ '^https://'),
	CONSTRAINT "crawl_frontier_lease_chk" CHECK (("crawl_frontier"."status" = 'claimed') = ("crawl_frontier"."lease_run_id" is not null and "crawl_frontier"."lease_until" is not null))
);
--> statement-breakpoint
CREATE TABLE "crawl_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"adapter" text NOT NULL,
	"candidate_source" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"base_url" text,
	"allowed_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rate_limit_ms" integer NOT NULL,
	"robots_policy" text DEFAULT 'respect' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"granularity" text DEFAULT 'area' NOT NULL,
	"cell_size_m" integer,
	"recrawl_days" integer DEFAULT 30 NOT NULL,
	"priority" integer DEFAULT 50 NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_run_id" uuid,
	"last_run_at" timestamp with time zone,
	"last_status" text,
	"last_stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crawl_sources_id_chk" CHECK ("crawl_sources"."id" ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "crawl_sources_adapter_chk" CHECK (adapter in ('osm','google_places','web_page','web_search','directory','stub')),
	CONSTRAINT "crawl_sources_candidate_source_chk" CHECK (candidate_source in ('google_places','osm','web_page','facebook_page','tiktok','directory_site')),
	CONSTRAINT "crawl_sources_robots_chk" CHECK ("crawl_sources"."robots_policy" in ('respect', 'own_service')),
	CONSTRAINT "crawl_sources_granularity_chk" CHECK ("crawl_sources"."granularity" in ('area', 'cell', 'locality')),
	CONSTRAINT "crawl_sources_rate_chk" CHECK ("crawl_sources"."rate_limit_ms" between 100 and 600000),
	CONSTRAINT "crawl_sources_cell_chk" CHECK ("crawl_sources"."cell_size_m" is null or "crawl_sources"."cell_size_m" between 200 and 100000),
	CONSTRAINT "crawl_sources_recrawl_chk" CHECK ("crawl_sources"."recrawl_days" between 1 and 3650),
	CONSTRAINT "crawl_sources_priority_chk" CHECK ("crawl_sources"."priority" between 0 and 100),
	CONSTRAINT "crawl_sources_last_status_chk" CHECK ("crawl_sources"."last_status" is null or "crawl_sources"."last_status" in ('succeeded', 'failed', 'stopped')),
	CONSTRAINT "crawl_sources_directory_chk" CHECK ("crawl_sources"."adapter" <> 'directory' or "crawl_sources"."base_url" is not null)
);
--> statement-breakpoint
ALTER TABLE "crawl_runs" ADD COLUMN "source_id" text;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD CONSTRAINT "crawl_cells_source_id_crawl_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crawl_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_cells" ADD CONSTRAINT "crawl_cells_last_run_id_crawl_runs_id_fk" FOREIGN KEY ("last_run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD CONSTRAINT "crawl_frontier_source_id_crawl_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."crawl_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_frontier" ADD CONSTRAINT "crawl_frontier_origin_source_id_crawl_sources_id_fk" FOREIGN KEY ("origin_source_id") REFERENCES "public"."crawl_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_sources" ADD CONSTRAINT "crawl_sources_last_run_id_crawl_runs_id_fk" FOREIGN KEY ("last_run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crawl_frontier_canonical_url_key" ON "crawl_frontier" USING btree ("canonical_url");--> statement-breakpoint
CREATE INDEX "crawl_frontier_origin_due_idx" ON "crawl_frontier" USING btree ("origin_source_id","area_id","due_at");--> statement-breakpoint
ALTER TABLE "crawl_runs" ADD CONSTRAINT "crawl_runs_source_id_chk" CHECK ("crawl_runs"."source_id" is null or "crawl_runs"."source_id" ~ '^[a-z][a-z0-9_]{1,40}$');