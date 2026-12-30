CREATE TABLE "account_deletions" (
	"clerk_id" text PRIMARY KEY NOT NULL,
	"photo_key" text,
	"deleted_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "clubs" DROP CONSTRAINT "clubs_created_by_users_id_fk";
--> statement-breakpoint
ALTER TABLE "game_events" DROP CONSTRAINT "game_events_game_fk";
--> statement-breakpoint
ALTER TABLE "game_places" DROP CONSTRAINT "game_places_game_fk";
--> statement-breakpoint
ALTER TABLE "clubs" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "clubs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_game_fk" FOREIGN KEY ("game_id","organiser_id") REFERENCES "public"."games"("id","organiser_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "game_places" ADD CONSTRAINT "game_places_game_fk" FOREIGN KEY ("game_id","organiser_id") REFERENCES "public"."games"("id","organiser_id") ON DELETE cascade ON UPDATE cascade;