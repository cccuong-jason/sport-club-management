ALTER TABLE "venue_geocodes" ADD COLUMN "judge_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_geocodes" ADD COLUMN "query_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_geocodes" ADD COLUMN "observation_id" uuid;--> statement-breakpoint
ALTER TABLE "venue_geocodes" ADD CONSTRAINT "venue_geocodes_observation_id_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."observations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "venue_geocodes_judge_idx" ON "venue_geocodes" USING btree ("judge_version");