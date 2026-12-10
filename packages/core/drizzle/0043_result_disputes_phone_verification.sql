ALTER TYPE "public"."match_status" ADD VALUE 'voided';--> statement-breakpoint
ALTER TYPE "public"."result_confirmed_by" ADD VALUE 'operator';--> statement-breakpoint
CREATE TABLE "result_dispute_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dispute_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"round" smallint NOT NULL,
	"verdict" text NOT NULL,
	"outcome" text,
	"host_score" smallint,
	"guest_score" smallint,
	"reason" text NOT NULL,
	"note" text,
	"operator_id" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "result_dispute_decisions_round_key" UNIQUE("dispute_id","round"),
	CONSTRAINT "result_dispute_decisions_round_ck" CHECK ("result_dispute_decisions"."round" in (1, 2)),
	CONSTRAINT "result_dispute_decisions_verdict_ck" CHECK ("result_dispute_decisions"."verdict" in ('result', 'void')
        and ("result_dispute_decisions"."verdict" = 'result') = ("result_dispute_decisions"."outcome" is not null)
        and coalesce("result_dispute_decisions"."outcome" in ('played', 'no_show_host', 'no_show_guest'), true)
        and (coalesce("result_dispute_decisions"."outcome", '') = 'played' or ("result_dispute_decisions"."host_score" is null and "result_dispute_decisions"."guest_score" is null))
        and ("result_dispute_decisions"."host_score" is null) = ("result_dispute_decisions"."guest_score" is null)
        and coalesce("result_dispute_decisions"."host_score" between 0 and 99, true)
        and coalesce("result_dispute_decisions"."guest_score" between 0 and 99, true)),
	CONSTRAINT "result_dispute_decisions_reason_ck" CHECK ("result_dispute_decisions"."reason" in ('checkin_evidence', 'event_evidence', 'party_admission', 'claims_agree_on_outcome', 'insufficient_evidence', 'conflicting_evidence', 'misconduct', 'other')),
	CONSTRAINT "result_dispute_decisions_note_ck" CHECK ("result_dispute_decisions"."note" is null or char_length("result_dispute_decisions"."note") between 1 and 1000),
	CONSTRAINT "result_dispute_decisions_operator_ck" CHECK (char_length("result_dispute_decisions"."operator_id") between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "result_disputes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"match_id" uuid NOT NULL,
	"host_club_id" uuid NOT NULL,
	"guest_club_id" uuid NOT NULL,
	"status" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"host_claim_outcome" text,
	"host_claim_host_score" smallint,
	"host_claim_guest_score" smallint,
	"host_claimed_at" timestamp with time zone,
	"guest_claim_outcome" text,
	"guest_claim_host_score" smallint,
	"guest_claim_guest_score" smallint,
	"guest_claimed_at" timestamp with time zone,
	"decision_round" smallint,
	"decision_verdict" text,
	"decision_outcome" text,
	"decision_host_score" smallint,
	"decision_guest_score" smallint,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"appeal_closes_at" timestamp with time zone,
	"appealed_by" text,
	"appeal_reason" text,
	"appealed_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"finalized_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_disputes_match_key" UNIQUE("match_id"),
	CONSTRAINT "result_disputes_status_ck" CHECK ("result_disputes"."status" in ('open', 'settled', 'decided', 'appealed', 'final')),
	CONSTRAINT "result_disputes_host_claim_ck" CHECK (("result_disputes"."host_claim_outcome" is null) = ("result_disputes"."host_claimed_at" is null)
    and coalesce("result_disputes"."host_claim_outcome" in ('played', 'no_show_host', 'no_show_guest'), true)
    and (coalesce("result_disputes"."host_claim_outcome", '') = 'played' or ("result_disputes"."host_claim_host_score" is null and "result_disputes"."host_claim_guest_score" is null))
    and ("result_disputes"."host_claim_host_score" is null) = ("result_disputes"."host_claim_guest_score" is null)
    and coalesce("result_disputes"."host_claim_host_score" between 0 and 99, true)
    and coalesce("result_disputes"."host_claim_guest_score" between 0 and 99, true)),
	CONSTRAINT "result_disputes_guest_claim_ck" CHECK (("result_disputes"."guest_claim_outcome" is null) = ("result_disputes"."guest_claimed_at" is null)
    and coalesce("result_disputes"."guest_claim_outcome" in ('played', 'no_show_host', 'no_show_guest'), true)
    and (coalesce("result_disputes"."guest_claim_outcome", '') = 'played' or ("result_disputes"."guest_claim_host_score" is null and "result_disputes"."guest_claim_guest_score" is null))
    and ("result_disputes"."guest_claim_host_score" is null) = ("result_disputes"."guest_claim_guest_score" is null)
    and coalesce("result_disputes"."guest_claim_host_score" between 0 and 99, true)
    and coalesce("result_disputes"."guest_claim_guest_score" between 0 and 99, true)),
	CONSTRAINT "result_disputes_decision_ck" CHECK (("result_disputes"."decision_round" is null) = ("result_disputes"."decided_at" is null)
        and ("result_disputes"."decision_round" is null) = ("result_disputes"."decision_verdict" is null)
        and ("result_disputes"."decision_round" is null) = ("result_disputes"."decision_reason" is null)
        and coalesce("result_disputes"."decision_round" in (1, 2), true)
        and coalesce("result_disputes"."decision_verdict" in ('result', 'void'), true)
        and coalesce("result_disputes"."decision_reason" in ('checkin_evidence', 'event_evidence', 'party_admission', 'claims_agree_on_outcome', 'insufficient_evidence', 'conflicting_evidence', 'misconduct', 'other'), true)
        and (coalesce("result_disputes"."decision_verdict", '') = 'result') = ("result_disputes"."decision_outcome" is not null)
        and coalesce("result_disputes"."decision_outcome" in ('played', 'no_show_host', 'no_show_guest'), true)
        and (coalesce("result_disputes"."decision_outcome", '') = 'played'
          or ("result_disputes"."decision_host_score" is null and "result_disputes"."decision_guest_score" is null))
        and ("result_disputes"."decision_host_score" is null) = ("result_disputes"."decision_guest_score" is null)
        and coalesce("result_disputes"."decision_host_score" between 0 and 99, true)
        and coalesce("result_disputes"."decision_guest_score" between 0 and 99, true)),
	CONSTRAINT "result_disputes_appeal_ck" CHECK (("result_disputes"."appealed_by" is null) = ("result_disputes"."appealed_at" is null)
        and ("result_disputes"."appealed_by" is null) = ("result_disputes"."appeal_reason" is null)
        and coalesce("result_disputes"."appealed_by" in ('host', 'guest'), true)
        and coalesce("result_disputes"."appeal_reason" in ('new_evidence', 'decision_error', 'procedural_error', 'other'), true)),
	CONSTRAINT "result_disputes_state_ck" CHECK (case "result_disputes"."status"
        when 'open' then "result_disputes"."decision_round" is null and "result_disputes"."appealed_by" is null
          and "result_disputes"."settled_at" is null and "result_disputes"."finalized_at" is null
        when 'settled' then "result_disputes"."decision_round" is null and "result_disputes"."settled_at" is not null
          and "result_disputes"."finalized_at" is null
        when 'decided' then "result_disputes"."finalized_at" is null and (
          ("result_disputes"."decision_round" = 1 and "result_disputes"."appeal_closes_at" is not null and "result_disputes"."appealed_by" is null)
          or ("result_disputes"."decision_round" = 2 and "result_disputes"."appealed_by" is not null))
        when 'appealed' then "result_disputes"."decision_round" = 1 and "result_disputes"."appealed_by" is not null
          and "result_disputes"."finalized_at" is null
        when 'final' then "result_disputes"."decision_round" is not null and "result_disputes"."finalized_at" is not null
          and "result_disputes"."settled_at" is null
        else false end),
	CONSTRAINT "result_disputes_appeal_window_ck" CHECK (("result_disputes"."appeal_closes_at" is not null)
        = ("result_disputes"."status" in ('decided', 'appealed') and coalesce("result_disputes"."decision_round" = 1, false))),
	CONSTRAINT "result_disputes_version_ck" CHECK ("result_disputes"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "phone_verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"phone_e164" text NOT NULL,
	"network" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"sends" smallint DEFAULT 1 NOT NULL,
	"last_sent_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "phone_verifications_phone_ck" CHECK ("phone_verifications"."phone_e164" ~ '^[+]84[35789][0-9]{8}$'),
	CONSTRAINT "phone_verifications_network_ck" CHECK ("phone_verifications"."network" in ('viettel', 'vinaphone', 'mobifone', 'vietnamobile', 'gmobile', 'itelecom', 'wintel')),
	CONSTRAINT "phone_verifications_status_ck" CHECK ("phone_verifications"."status" in ('pending', 'verified', 'superseded')),
	CONSTRAINT "phone_verifications_verified_ck" CHECK (("phone_verifications"."status" = 'verified') = ("phone_verifications"."verified_at" is not null)),
	CONSTRAINT "phone_verifications_hash_ck" CHECK ("phone_verifications"."code_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "phone_verifications_attempts_ck" CHECK ("phone_verifications"."attempts" between 0 and 20),
	CONSTRAINT "phone_verifications_sends_ck" CHECK ("phone_verifications"."sends" between 1 and 20),
	CONSTRAINT "phone_verifications_times_ck" CHECK ("phone_verifications"."expires_at" > "phone_verifications"."last_sent_at" and "phone_verifications"."last_sent_at" >= "phone_verifications"."created_at")
);
--> statement-breakpoint
ALTER TABLE "match_events" DROP CONSTRAINT "match_events_code_ck";--> statement-breakpoint
ALTER TABLE "settlement_obligations" DROP CONSTRAINT "settlement_obligations_reason_ck";--> statement-breakpoint
ALTER TABLE "domain_events" DROP CONSTRAINT "domain_events_code_ck";--> statement-breakpoint
ALTER TABLE "sms_messages" DROP CONSTRAINT "sms_messages_subject_ck";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "phone_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD COLUMN "phone_verification_id" uuid;--> statement-breakpoint
ALTER TABLE "result_dispute_decisions" ADD CONSTRAINT "result_dispute_decisions_dispute_fk" FOREIGN KEY ("dispute_id") REFERENCES "public"."result_disputes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_dispute_decisions" ADD CONSTRAINT "result_dispute_decisions_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_disputes" ADD CONSTRAINT "result_disputes_match_fk" FOREIGN KEY ("match_id","host_club_id","guest_club_id") REFERENCES "public"."match_posts"("id","club_id","guest_club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_verifications" ADD CONSTRAINT "phone_verifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "result_disputes_queue_idx" ON "result_disputes" USING btree ("status","opened_at") WHERE "result_disputes"."status" in ('open', 'appealed');--> statement-breakpoint
CREATE INDEX "result_disputes_finalize_sweep_idx" ON "result_disputes" USING btree ("appeal_closes_at") WHERE "result_disputes"."status" = 'decided';--> statement-breakpoint
CREATE UNIQUE INDEX "phone_verifications_pending_key" ON "phone_verifications" USING btree ("user_id") WHERE "phone_verifications"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "phone_verifications_user_idx" ON "phone_verifications" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_phone_verification_id_phone_verifications_id_fk" FOREIGN KEY ("phone_verification_id") REFERENCES "public"."phone_verifications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_verified_phone_key" ON "users" USING btree ("phone_number") WHERE "users"."phone_verified_at" is not null;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_phone_verified_ck" CHECK ("users"."phone_verified_at" is null or "users"."phone_number" ~ '^[+]84[35789][0-9]{8}$');--> statement-breakpoint
ALTER TABLE "match_events" ADD CONSTRAINT "match_events_code_ck" CHECK ("match_events"."code" in ('match_acceptance_closed', 'match_deposit_expired', 'match_result_auto_confirmed', 'settlement_obligation_overdue', 'settlement_obligation_created', 'settlement_obligation_marked_paid', 'settlement_receipt_confirmed', 'settlement_dispute_opened', 'settlement_dispute_resolved', 'settlement_obligation_written_off', 'settlement_waiver_proposed', 'settlement_waiver_accepted', 'settlement_waiver_declined', 'result_dispute_opened', 'result_dispute_claim_updated', 'result_dispute_settled', 'result_dispute_decided', 'result_dispute_appealed', 'result_dispute_finalized'));--> statement-breakpoint
ALTER TABLE "settlement_obligations" ADD CONSTRAINT "settlement_obligations_reason_ck" CHECK ("settlement_obligations"."reason" in ('match_played', 'cancelled_in_time', 'expired', 'host_no_show', 'host_late_cancel', 'guest_no_show', 'guest_late_cancel', 'penalty_waived', 'result_voided'));--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'venue.status_changed', 'obligation.overdue', 'settlement.obligation_overdue', 'player.rating_invite', 'match.result_dispute_decided', 'match.result_dispute_appealed', 'match.voided'));--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_subject_ck" CHECK (num_nonnulls("sms_messages"."delivery_id", "sms_messages"."claim_id", "sms_messages"."phone_verification_id") <= 1);