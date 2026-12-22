CREATE TABLE "match_attendance" (
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state" text NOT NULL,
	"answered_by" uuid,
	"answered_by_self" boolean NOT NULL,
	"answered_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_attendance_pk" PRIMARY KEY("match_id","club_id","user_id"),
	CONSTRAINT "match_attendance_club_ck" CHECK ("match_attendance"."club_id" in ("match_attendance"."host_club_id", "match_attendance"."guest_club_id")),
	CONSTRAINT "match_attendance_state_ck" CHECK (state in ('pending', 'going', 'absent'))
);
--> statement-breakpoint
CREATE TABLE "match_attendance_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"actor_user_id" uuid,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "match_attendance_log_club_ck" CHECK ("match_attendance_log"."club_id" in ("match_attendance_log"."host_club_id", "match_attendance_log"."guest_club_id")),
	CONSTRAINT "match_attendance_log_states_ck" CHECK (from_state in ('pending', 'going', 'absent') and to_state in ('pending', 'going', 'absent') and from_state <> to_state)
);
--> statement-breakpoint
CREATE TABLE "match_organiser_notes" (
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"text" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "match_organiser_notes_pk" PRIMARY KEY("match_id"),
	CONSTRAINT "match_organiser_notes_text_ck" CHECK (char_length(text) between 1 and 280)
);
--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_code_ck";--> statement-breakpoint
ALTER TABLE "scheduled_reminders" DROP CONSTRAINT "scheduled_reminders_kind_ck";--> statement-breakpoint
ALTER TABLE "match_attendance" ADD CONSTRAINT "match_attendance_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_attendance" ADD CONSTRAINT "match_attendance_answered_by_users_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_attendance" ADD CONSTRAINT "match_attendance_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_attendance_log" ADD CONSTRAINT "match_attendance_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_attendance_log" ADD CONSTRAINT "match_attendance_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_attendance_log" ADD CONSTRAINT "match_attendance_log_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_organiser_notes" ADD CONSTRAINT "match_organiser_notes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_organiser_notes" ADD CONSTRAINT "match_organiser_notes_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_attendance_user_idx" ON "match_attendance" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "match_attendance_log_match_idx" ON "match_attendance_log" USING btree ("match_id","club_id","at");--> statement-breakpoint
CREATE INDEX "match_attendance_log_user_idx" ON "match_attendance_log" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'match.attendance_reminder', 'venue.status_changed', 'obligation.overdue', 'settlement.obligation_overdue', 'player.rating_invite', 'match.result_dispute_decided', 'match.result_dispute_appealed', 'match.voided', 'venue.page_changed', 'venue.merged', 'game.joined', 'game.request_accepted', 'game.waitlist_moved_up', 'game.removed', 'game.changed', 'game.cancelled', 'game.payment_reminder'));--> statement-breakpoint
ALTER TABLE "scheduled_reminders" ADD CONSTRAINT "scheduled_reminders_kind_ck" CHECK ("scheduled_reminders"."kind" in ('deposit_due', 'match_starting', 'result_confirmation', 'attendance_24h', 'attendance_3h'));