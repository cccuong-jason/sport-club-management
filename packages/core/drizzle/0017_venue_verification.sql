ALTER TYPE "public"."venue_source_kind" ADD VALUE 'operator_inquiry';--> statement-breakpoint
ALTER TYPE "public"."venue_source_kind" ADD VALUE 'player_report';--> statement-breakpoint
CREATE TABLE "reporter_reliability" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"confirmed" integer DEFAULT 0 NOT NULL,
	"refuted" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reporter_reliability_counts_ck" CHECK ("reporter_reliability"."confirmed" >= 0 and "reporter_reliability"."refuted" >= 0)
);
--> statement-breakpoint
CREATE TABLE "venue_claims" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'pending_code' NOT NULL,
	"channel" text NOT NULL,
	"destination" text NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_attempts" smallint DEFAULT 0 NOT NULL,
	"codes_sent" smallint DEFAULT 0 NOT NULL,
	"verified_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_claims_status_ck" CHECK ("venue_claims"."status" in ('pending_code', 'verified', 'under_review', 'rejected', 'revoked', 'expired')),
	CONSTRAINT "venue_claims_channel_ck" CHECK ("venue_claims"."channel" in ('zalo', 'sms')),
	CONSTRAINT "venue_claims_destination_ck" CHECK ("venue_claims"."destination" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "venue_claims_counters_ck" CHECK ("venue_claims"."code_attempts" >= 0 and "venue_claims"."codes_sent" >= 0),
	CONSTRAINT "venue_claims_verified_ck" CHECK ("venue_claims"."status" <> 'verified' or "venue_claims"."verified_at" is not null),
	CONSTRAINT "venue_claims_decision_reason_ck" CHECK ("venue_claims"."decision_reason" is null or "venue_claims"."decision_reason" in ('contact_confirmed', 'documents_checked', 'conflict_resolved', 'insufficient_evidence', 'fraud_suspected', 'other')),
	CONSTRAINT "venue_claims_revoke_reason_ck" CHECK ("venue_claims"."revoke_reason" is null or "venue_claims"."revoke_reason" in ('owner_request', 'ownership_changed', 'fraud', 'venue_closed', 'conflict_resolved', 'other')),
	CONSTRAINT "venue_claims_revoked_ck" CHECK ("venue_claims"."status" <> 'revoked' or "venue_claims"."revoked_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "venue_inquiries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"task_id" uuid,
	"channel" text NOT NULL,
	"template_id" text,
	"template_version" smallint,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"recipient" text,
	"provider_message_id" text,
	"created_by" text NOT NULL,
	"sent_at" timestamp with time zone,
	"reply_due_at" timestamp with time zone,
	"replied_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_inquiries_channel_ck" CHECK ("venue_inquiries"."channel" in ('zalo', 'sms', 'phone_call_log')),
	CONSTRAINT "venue_inquiries_status_ck" CHECK ("venue_inquiries"."status" in ('draft', 'sent', 'replied', 'no_reply', 'wrong_number', 'closed_confirmed')),
	CONSTRAINT "venue_inquiries_template_ck" CHECK (("venue_inquiries"."channel" = 'phone_call_log' and "venue_inquiries"."template_id" is null and "venue_inquiries"."template_version" is null)
        or ("venue_inquiries"."channel" <> 'phone_call_log' and "venue_inquiries"."template_id" is not null and "venue_inquiries"."template_id" in ('venue_confirm_details', 'venue_confirm_status')
          and "venue_inquiries"."template_version" is not null and "venue_inquiries"."template_version" >= 1)),
	CONSTRAINT "venue_inquiries_attempt_ck" CHECK ("venue_inquiries"."attempt" between 1 and 20),
	CONSTRAINT "venue_inquiries_recipient_ck" CHECK ("venue_inquiries"."recipient" is null or "venue_inquiries"."recipient" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "venue_inquiries_sent_ck" CHECK ("venue_inquiries"."status" = 'draft' or "venue_inquiries"."sent_at" is not null),
	CONSTRAINT "venue_inquiries_due_ck" CHECK ("venue_inquiries"."reply_due_at" is null or ("venue_inquiries"."sent_at" is not null and "venue_inquiries"."reply_due_at" > "venue_inquiries"."sent_at"))
);
--> statement-breakpoint
CREATE TABLE "venue_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"reporter_user_id" uuid,
	"kind" text NOT NULL,
	"field" text NOT NULL,
	"proposed" jsonb,
	"fact_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photo_url" text,
	"status" text NOT NULL,
	"hold_reason" text,
	"weight" real NOT NULL,
	"account_age_days" real NOT NULL,
	"reliability" real NOT NULL,
	"idempotency_key" text,
	"outcome" text,
	"resolved_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_reports_kind_ck" CHECK ("venue_reports"."kind" in ('closed', 'wrong_price', 'wrong_phone', 'wrong_pitch_type')),
	CONSTRAINT "venue_reports_field_ck" CHECK (("venue_reports"."kind", "venue_reports"."field") in (('closed', 'status'), ('wrong_price', 'price'), ('wrong_phone', 'phone'), ('wrong_pitch_type', 'pitch_types'))),
	CONSTRAINT "venue_reports_status_ck" CHECK ("venue_reports"."status" in ('applied', 'pending_review', 'dismissed')),
	CONSTRAINT "venue_reports_hold_ck" CHECK (("venue_reports"."hold_reason" is null or "venue_reports"."hold_reason" in ('burst', 'low_reliability'))
        and ("venue_reports"."status" <> 'pending_review' or "venue_reports"."hold_reason" is not null)),
	CONSTRAINT "venue_reports_outcome_ck" CHECK ("venue_reports"."outcome" is null or "venue_reports"."outcome" in ('confirmed', 'refuted')),
	CONSTRAINT "venue_reports_weight_ck" CHECK ("venue_reports"."weight" >= 0 and "venue_reports"."weight" <= 1),
	CONSTRAINT "venue_reports_reliability_ck" CHECK ("venue_reports"."reliability" >= 0 and "venue_reports"."reliability" <= 1),
	CONSTRAINT "venue_reports_age_ck" CHECK ("venue_reports"."account_age_days" >= 0),
	CONSTRAINT "venue_reports_photo_ck" CHECK ("venue_reports"."photo_url" is null or "venue_reports"."photo_url" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "verification_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"inquiry_id" uuid,
	"claim_id" uuid,
	"report_id" uuid,
	"user_id" uuid,
	"kind" text NOT NULL,
	"actor" text NOT NULL,
	"status_from" text,
	"status_to" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_events_kind_ck" CHECK ("verification_events"."kind" in ('inquiry_created', 'inquiry_sent', 'inquiry_send_failed', 'inquiry_reply_received', 'inquiry_reply_interpreted', 'inquiry_outcome_recorded', 'inquiry_timed_out', 'claim_requested', 'claim_code_issued', 'claim_code_sent', 'claim_code_send_failed', 'claim_code_rejected', 'claim_verified', 'claim_conflict', 'claim_approved', 'claim_rejected', 'claim_revoked', 'claim_expired', 'claim_owner_edit', 'report_created', 'report_held', 'report_applied', 'report_dismissed', 'report_resolved')),
	CONSTRAINT "verification_events_subject_ck" CHECK (num_nonnulls("verification_events"."inquiry_id", "verification_events"."claim_id", "verification_events"."report_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "verification_evidence" (
	"observation_id" uuid PRIMARY KEY NOT NULL,
	"inquiry_id" uuid,
	"claim_id" uuid,
	"report_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "verification_evidence_subject_ck" CHECK (num_nonnulls("verification_evidence"."inquiry_id", "verification_evidence"."claim_id", "verification_evidence"."report_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "owner_claimed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reporter_reliability" ADD CONSTRAINT "reporter_reliability_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_claims" ADD CONSTRAINT "venue_claims_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_claims" ADD CONSTRAINT "venue_claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_inquiries" ADD CONSTRAINT "venue_inquiries_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_inquiries" ADD CONSTRAINT "venue_inquiries_task_id_verification_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."verification_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reports" ADD CONSTRAINT "venue_reports_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_reports" ADD CONSTRAINT "venue_reports_reporter_user_id_users_id_fk" FOREIGN KEY ("reporter_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_inquiry_id_venue_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."venue_inquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_claim_id_venue_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."venue_claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_report_id_venue_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."venue_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_events" ADD CONSTRAINT "verification_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_evidence" ADD CONSTRAINT "verification_evidence_observation_id_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."observations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_evidence" ADD CONSTRAINT "verification_evidence_inquiry_id_venue_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."venue_inquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_evidence" ADD CONSTRAINT "verification_evidence_claim_id_venue_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."venue_claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_evidence" ADD CONSTRAINT "verification_evidence_report_id_venue_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."venue_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venue_claims_active_key" ON "venue_claims" USING btree ("venue_id","user_id") WHERE "venue_claims"."status" in ('pending_code', 'verified', 'under_review');--> statement-breakpoint
CREATE UNIQUE INDEX "venue_claims_one_owner_key" ON "venue_claims" USING btree ("venue_id") WHERE "venue_claims"."status" = 'verified';--> statement-breakpoint
CREATE INDEX "venue_claims_user_idx" ON "venue_claims" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "venue_claims_status_idx" ON "venue_claims" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_inquiries_active_key" ON "venue_inquiries" USING btree ("venue_id") WHERE "venue_inquiries"."status" in ('draft', 'sent');--> statement-breakpoint
CREATE UNIQUE INDEX "venue_inquiries_provider_message_key" ON "venue_inquiries" USING btree ("channel","provider_message_id") WHERE "venue_inquiries"."provider_message_id" is not null;--> statement-breakpoint
CREATE INDEX "venue_inquiries_due_idx" ON "venue_inquiries" USING btree ("reply_due_at") WHERE "venue_inquiries"."status" = 'sent';--> statement-breakpoint
CREATE INDEX "venue_inquiries_recipient_idx" ON "venue_inquiries" USING btree ("recipient","sent_at");--> statement-breakpoint
CREATE INDEX "venue_inquiries_venue_idx" ON "venue_inquiries" USING btree ("venue_id","created_at");--> statement-breakpoint
CREATE INDEX "venue_inquiries_task_idx" ON "venue_inquiries" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "venue_inquiries_status_idx" ON "venue_inquiries" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "venue_reports_idempotency_key" ON "venue_reports" USING btree ("reporter_user_id","idempotency_key") WHERE "venue_reports"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "venue_reports_venue_idx" ON "venue_reports" USING btree ("venue_id","created_at");--> statement-breakpoint
CREATE INDEX "venue_reports_reporter_idx" ON "venue_reports" USING btree ("reporter_user_id","created_at");--> statement-breakpoint
CREATE INDEX "venue_reports_review_idx" ON "venue_reports" USING btree ("created_at") WHERE "venue_reports"."status" = 'pending_review';--> statement-breakpoint
CREATE INDEX "venue_reports_unresolved_idx" ON "venue_reports" USING btree ("venue_id","field") WHERE "venue_reports"."outcome" is null and "venue_reports"."status" <> 'dismissed';--> statement-breakpoint
CREATE UNIQUE INDEX "verification_events_idempotency_key" ON "verification_events" USING btree ("idempotency_key") WHERE "verification_events"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "verification_events_inquiry_idx" ON "verification_events" USING btree ("inquiry_id","occurred_at") WHERE "verification_events"."inquiry_id" is not null;--> statement-breakpoint
CREATE INDEX "verification_events_claim_idx" ON "verification_events" USING btree ("claim_id","occurred_at") WHERE "verification_events"."claim_id" is not null;--> statement-breakpoint
CREATE INDEX "verification_events_report_idx" ON "verification_events" USING btree ("report_id","occurred_at") WHERE "verification_events"."report_id" is not null;--> statement-breakpoint
CREATE INDEX "verification_events_venue_kind_idx" ON "verification_events" USING btree ("venue_id","kind","occurred_at");--> statement-breakpoint
CREATE INDEX "verification_events_user_kind_idx" ON "verification_events" USING btree ("user_id","kind","occurred_at") WHERE "verification_events"."user_id" is not null;--> statement-breakpoint
CREATE INDEX "verification_evidence_inquiry_idx" ON "verification_evidence" USING btree ("inquiry_id") WHERE "verification_evidence"."inquiry_id" is not null;--> statement-breakpoint
CREATE INDEX "verification_evidence_claim_idx" ON "verification_evidence" USING btree ("claim_id") WHERE "verification_evidence"."claim_id" is not null;--> statement-breakpoint
CREATE INDEX "verification_evidence_report_idx" ON "verification_evidence" USING btree ("report_id") WHERE "verification_evidence"."report_id" is not null;