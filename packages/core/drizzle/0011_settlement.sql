CREATE TABLE "match_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid,
	"obligation_id" uuid,
	"code" text NOT NULL,
	"actor" text NOT NULL,
	"actor_user_id" uuid,
	"operator_id" text,
	"at" timestamp with time zone NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "match_events_code_ck" CHECK ("match_events"."code" in ('match_acceptance_closed', 'match_deposit_expired', 'match_result_auto_confirmed', 'settlement_obligation_overdue', 'settlement_obligation_created', 'settlement_obligation_marked_paid', 'settlement_receipt_confirmed', 'settlement_dispute_opened', 'settlement_dispute_resolved', 'settlement_obligation_written_off', 'settlement_waiver_proposed', 'settlement_waiver_accepted', 'settlement_waiver_declined')),
	CONSTRAINT "match_events_actor_ck" CHECK ("match_events"."actor" in ('host', 'guest', 'system', 'operator')),
	CONSTRAINT "match_events_operator_ck" CHECK (("match_events"."actor" = 'operator') = ("match_events"."operator_id" is not null)),
	CONSTRAINT "match_events_params_ck" CHECK (jsonb_typeof("match_events"."params") = 'object')
);
--> statement-breakpoint
CREATE TABLE "settlement_obligations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"debtor_club_id" uuid NOT NULL,
	"creditor_club_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"amount" bigint NOT NULL,
	"reference_code" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"marked_paid_at" timestamp with time zone,
	"bank_reference" text,
	"confirmed_at" timestamp with time zone,
	"settled_late" boolean DEFAULT false NOT NULL,
	"overdue_at" timestamp with time zone,
	"dispute_reason" text,
	"dispute_opened_by" text,
	"disputed_at" timestamp with time zone,
	"resolution" text,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlement_obligations_reference_code_unique" UNIQUE("reference_code"),
	CONSTRAINT "settlement_obligations_kind_ck" CHECK ("settlement_obligations"."kind" in ('refund', 'double_refund')),
	CONSTRAINT "settlement_obligations_reason_ck" CHECK ("settlement_obligations"."reason" in ('match_played', 'cancelled_in_time', 'expired', 'host_no_show', 'host_late_cancel', 'guest_no_show', 'guest_late_cancel', 'penalty_waived')),
	CONSTRAINT "settlement_obligations_status_ck" CHECK ("settlement_obligations"."status" in ('pending', 'paid_confirmed', 'disputed', 'written_off')),
	CONSTRAINT "settlement_obligations_amount_ck" CHECK ("settlement_obligations"."amount" > 0),
	CONSTRAINT "settlement_obligations_parties_ck" CHECK ("settlement_obligations"."debtor_club_id" <> "settlement_obligations"."creditor_club_id"
        and "settlement_obligations"."debtor_club_id" in ("settlement_obligations"."host_club_id", "settlement_obligations"."guest_club_id")
        and "settlement_obligations"."creditor_club_id" in ("settlement_obligations"."host_club_id", "settlement_obligations"."guest_club_id")),
	CONSTRAINT "settlement_obligations_dispute_ck" CHECK (("settlement_obligations"."status" = 'disputed') = ("settlement_obligations"."dispute_reason" is not null)
        and ("settlement_obligations"."dispute_reason" is null) = ("settlement_obligations"."dispute_opened_by" is null)
        and ("settlement_obligations"."dispute_reason" is null) = ("settlement_obligations"."disputed_at" is null)
        and ("settlement_obligations"."dispute_reason" is null or "settlement_obligations"."dispute_reason" in ('not_received', 'already_paid', 'amount_incorrect', 'outcome_contested', 'other'))
        and ("settlement_obligations"."dispute_opened_by" is null or "settlement_obligations"."dispute_opened_by" in ('debtor', 'creditor'))),
	CONSTRAINT "settlement_obligations_paid_ck" CHECK (("settlement_obligations"."status" = 'paid_confirmed') = ("settlement_obligations"."confirmed_at" is not null)
        and (not "settlement_obligations"."settled_late" or "settlement_obligations"."status" = 'paid_confirmed')
        and ("settlement_obligations"."bank_reference" is null or "settlement_obligations"."marked_paid_at" is not null)),
	CONSTRAINT "settlement_obligations_resolution_ck" CHECK (("settlement_obligations"."resolution" is null or "settlement_obligations"."resolution" in ('paid', 'unpaid', 'written_off'))
        and ("settlement_obligations"."resolved_by" is null or "settlement_obligations"."resolved_by" in ('debtor', 'creditor', 'operator', 'system'))
        and ("settlement_obligations"."resolved_by" is null) = ("settlement_obligations"."resolved_at" is null)
        and ("settlement_obligations"."resolution" is null or "settlement_obligations"."resolved_by" is not null)),
	CONSTRAINT "settlement_obligations_bank_reference_ck" CHECK ("settlement_obligations"."bank_reference" is null or char_length("settlement_obligations"."bank_reference") between 1 and 64),
	CONSTRAINT "settlement_obligations_version_ck" CHECK ("settlement_obligations"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "settlement_waivers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"status" text NOT NULL,
	"proposed_by" text NOT NULL,
	"reason" text NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlement_waivers_match_id_unique" UNIQUE("match_id"),
	CONSTRAINT "settlement_waivers_status_ck" CHECK ("settlement_waivers"."status" in ('proposed', 'accepted', 'declined')),
	CONSTRAINT "settlement_waivers_side_ck" CHECK ("settlement_waivers"."proposed_by" in ('host', 'guest')),
	CONSTRAINT "settlement_waivers_reason_ck" CHECK ("settlement_waivers"."reason" in ('mutual_agreement', 'weather', 'venue_closed')),
	CONSTRAINT "settlement_waivers_answer_ck" CHECK (("settlement_waivers"."status" = 'proposed') = ("settlement_waivers"."answered_at" is null)),
	CONSTRAINT "settlement_waivers_version_ck" CHECK ("settlement_waivers"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "match_posts" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "team_reputations" ADD COLUMN "obligations_overdue" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "team_reputations" ADD COLUMN "obligations_settled" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "team_reputations" ADD COLUMN "obligations_settled_late" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_match_id_match_posts_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_obligation_id_settlement_obligations_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."settlement_obligations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_obligations" ADD CONSTRAINT "settlement_obligations_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_waivers" ADD CONSTRAINT "settlement_waivers_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_events_match_idx" ON "match_events" USING btree ("match_id","at");--> statement-breakpoint
CREATE INDEX "match_events_obligation_idx" ON "match_events" USING btree ("obligation_id","at") WHERE "match_events"."obligation_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "settlement_obligations_open_key" ON "settlement_obligations" USING btree ("match_id") WHERE "settlement_obligations"."status" in ('pending', 'disputed');--> statement-breakpoint
CREATE INDEX "settlement_obligations_debtor_idx" ON "settlement_obligations" USING btree ("debtor_club_id","status","due_at");--> statement-breakpoint
CREATE INDEX "settlement_obligations_creditor_idx" ON "settlement_obligations" USING btree ("creditor_club_id","status");--> statement-breakpoint
CREATE INDEX "settlement_obligations_overdue_sweep_idx" ON "settlement_obligations" USING btree ("due_at") WHERE "settlement_obligations"."status" = 'pending' and "settlement_obligations"."overdue_at" is null and "settlement_obligations"."marked_paid_at" is null;--> statement-breakpoint
CREATE INDEX "match_posts_accept_sweep_idx" ON "match_posts" USING btree ("starts_at") WHERE "match_posts"."status" in ('draft', 'open');--> statement-breakpoint
CREATE INDEX "match_posts_deposit_sweep_idx" ON "match_posts" USING btree ("deposit_due_at") WHERE "match_posts"."status" = 'pending_deposit';--> statement-breakpoint
CREATE INDEX "match_results_auto_confirm_idx" ON "match_results" USING btree ("proposed_at") WHERE "match_results"."confirmed_at" is null and not "match_results"."disputed";--> statement-breakpoint
ALTER TABLE "match_posts" ADD CONSTRAINT "match_posts_cancel_reason_ck" CHECK ("match_posts"."cancel_reason" is null or ("match_posts"."cancel_reason" in ('team_decision', 'weather', 'venue_closed') and "match_posts"."status" in ('cancelled_by_host', 'cancelled_by_guest')));--> statement-breakpoint
ALTER TABLE "team_reputations" ADD CONSTRAINT "team_reputations_settlement_ck" CHECK ("team_reputations"."obligations_overdue" >= 0 and "team_reputations"."obligations_settled" >= 0 and "team_reputations"."obligations_settled_late" between 0 and "team_reputations"."obligations_settled");