CREATE TABLE "agent_contacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"transport" text NOT NULL,
	"phone" text NOT NULL,
	"provider_user_id" text,
	"lookup_status" text NOT NULL,
	"looked_up_at" timestamp with time zone NOT NULL,
	"first_contacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_contacts_transport_ck" CHECK ("agent_contacts"."transport" in ('zalo_personal')),
	CONSTRAINT "agent_contacts_phone_ck" CHECK ("agent_contacts"."phone" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "agent_contacts_lookup_ck" CHECK ("agent_contacts"."lookup_status" in ('found', 'not_found')),
	CONSTRAINT "agent_contacts_found_ck" CHECK (("agent_contacts"."lookup_status" = 'found') = ("agent_contacts"."provider_user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "agent_conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"venue_id" uuid NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"transport" text NOT NULL,
	"contact_phone" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"controller" text DEFAULT 'agent' NOT NULL,
	"handoff_reason" text,
	"slots" jsonb NOT NULL,
	"ask_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"question_turns" smallint DEFAULT 0 NOT NULL,
	"opener" text NOT NULL,
	"catalog_version" smallint NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"last_outbound_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_conversations_transport_ck" CHECK ("agent_conversations"."transport" in ('zalo_personal')),
	CONSTRAINT "agent_conversations_status_ck" CHECK ("agent_conversations"."status" in ('active', 'needs_human', 'completed', 'opted_out', 'no_reply', 'wrong_number', 'closed')),
	CONSTRAINT "agent_conversations_controller_ck" CHECK ("agent_conversations"."controller" in ('agent', 'owner')),
	CONSTRAINT "agent_conversations_handoff_ck" CHECK (("agent_conversations"."handoff_reason" is null or "agent_conversations"."handoff_reason" in ('opt_out', 'who_are_you', 'complaint', 'sales_pitch', 'money_or_deal', 'question', 'unclear', 'send_failed', 'stale_without_answers'))
        and ("agent_conversations"."status" <> 'needs_human' or "agent_conversations"."handoff_reason" is not null)),
	CONSTRAINT "agent_conversations_phone_ck" CHECK ("agent_conversations"."contact_phone" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "agent_conversations_opener_ck" CHECK ("agent_conversations"."opener" in ('first', 'followup')),
	CONSTRAINT "agent_conversations_json_ck" CHECK (jsonb_typeof("agent_conversations"."slots") = 'object' and jsonb_typeof("agent_conversations"."ask_counts") = 'object'),
	CONSTRAINT "agent_conversations_counters_ck" CHECK ("agent_conversations"."question_turns" >= 0 and "agent_conversations"."catalog_version" >= 1),
	CONSTRAINT "agent_conversations_ended_ck" CHECK (("agent_conversations"."status" in ('active', 'needs_human')) = ("agent_conversations"."ended_at" is null))
);
--> statement-breakpoint
CREATE TABLE "agent_fact_evidence" (
	"observation_id" uuid NOT NULL,
	"transcript_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_fact_evidence_observation_id_transcript_id_pk" PRIMARY KEY("observation_id","transcript_id")
);
--> statement-breakpoint
CREATE TABLE "agent_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"author" text NOT NULL,
	"purpose" text NOT NULL,
	"status" text NOT NULL,
	"text" text NOT NULL,
	"fragments" jsonb,
	"catalog_version" smallint,
	"original_text" text,
	"not_before" timestamp with time zone,
	"typing_ms" integer NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"sending_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"provider_message_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_outbox_author_ck" CHECK ("agent_outbox"."author" in ('agent', 'owner')),
	CONSTRAINT "agent_outbox_purpose_ck" CHECK ("agent_outbox"."purpose" in ('opener', 'question', 'closing', 'offscript', 'opt_out_ack', 'wrong_number_ack', 'owner')),
	CONSTRAINT "agent_outbox_status_ck" CHECK ("agent_outbox"."status" in ('draft', 'approved', 'sending', 'sent', 'failed', 'discarded', 'superseded')),
	CONSTRAINT "agent_outbox_text_ck" CHECK (char_length("agent_outbox"."text") between 1 and 2000),
	CONSTRAINT "agent_outbox_owner_ck" CHECK (("agent_outbox"."author" = 'owner') = ("agent_outbox"."purpose" = 'owner')
        and ("agent_outbox"."author" = 'agent' or ("agent_outbox"."fragments" is null and "agent_outbox"."catalog_version" is null))),
	CONSTRAINT "agent_outbox_approved_ck" CHECK ("agent_outbox"."status" in ('draft', 'discarded', 'superseded')
        or ("agent_outbox"."approved_at" is not null and "agent_outbox"."not_before" is not null)),
	CONSTRAINT "agent_outbox_sent_ck" CHECK ("agent_outbox"."status" <> 'sent' or ("agent_outbox"."sent_at" is not null and "agent_outbox"."provider_message_id" is not null)),
	CONSTRAINT "agent_outbox_sending_ck" CHECK ("agent_outbox"."status" <> 'sending' or "agent_outbox"."sending_at" is not null),
	CONSTRAINT "agent_outbox_counters_ck" CHECK ("agent_outbox"."attempts" >= 0 and "agent_outbox"."typing_ms" between 0 and 60000)
);
--> statement-breakpoint
CREATE TABLE "agent_settings" (
	"transport" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'draft_only' NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"pause_reason" text,
	"paused_at" timestamp with time zone,
	"paused_until" timestamp with time zone,
	"consecutive_errors" smallint DEFAULT 0 NOT NULL,
	"rate_limit_strikes" smallint DEFAULT 0 NOT NULL,
	"account_started_at" timestamp with time zone,
	"last_sent_at" timestamp with time zone,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_settings_transport_ck" CHECK ("agent_settings"."transport" in ('zalo_personal')),
	CONSTRAINT "agent_settings_mode_ck" CHECK ("agent_settings"."mode" in ('draft_only', 'auto')),
	CONSTRAINT "agent_settings_pause_ck" CHECK (("agent_settings"."pause_reason" is null or "agent_settings"."pause_reason" in ('owner', 'blocked', 'rate_limited', 'auth_expired', 'error_backoff'))
        and (not "agent_settings"."paused" or ("agent_settings"."pause_reason" is not null and "agent_settings"."paused_at" is not null))),
	CONSTRAINT "agent_settings_counters_ck" CHECK ("agent_settings"."consecutive_errors" >= 0 and "agent_settings"."rate_limit_strikes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "agent_transcript" (
	"id" uuid PRIMARY KEY NOT NULL,
	"transport" text NOT NULL,
	"conversation_id" uuid,
	"venue_id" uuid,
	"kind" text NOT NULL,
	"author" text NOT NULL,
	"text" text,
	"provider_message_id" text,
	"outbox_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor" text NOT NULL,
	"idempotency_key" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_transcript_transport_ck" CHECK ("agent_transcript"."transport" in ('zalo_personal')),
	CONSTRAINT "agent_transcript_kind_ck" CHECK ("agent_transcript"."kind" in ('inbound_message', 'outbound_message', 'owner_message_external', 'draft_created', 'draft_edited', 'draft_approved', 'draft_discarded', 'draft_superseded', 'send_blocked', 'send_failed', 'turn_read', 'conversation_started', 'handoff', 'taken_over', 'resumed', 'conversation_closed', 'conversation_completed', 'opted_out', 'mode_changed', 'transport_paused', 'transport_resumed', 'warmup_set')),
	CONSTRAINT "agent_transcript_author_ck" CHECK ("agent_transcript"."author" in ('venue', 'agent', 'owner', 'system')),
	CONSTRAINT "agent_transcript_scope_ck" CHECK (("agent_transcript"."kind" in ('mode_changed', 'transport_paused', 'transport_resumed', 'warmup_set')) = ("agent_transcript"."conversation_id" is null)
        and ("agent_transcript"."conversation_id" is null) = ("agent_transcript"."venue_id" is null)),
	CONSTRAINT "agent_transcript_message_ck" CHECK ("agent_transcript"."kind" not in ('inbound_message', 'outbound_message', 'owner_message_external')
        or ("agent_transcript"."text" is not null and "agent_transcript"."provider_message_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "venue_contact_optouts" (
	"venue_id" uuid PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"transcript_id" uuid,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_contact_optouts_phone_ck" CHECK ("venue_contact_optouts"."phone" ~ '^\+[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
ALTER TABLE "venue_inquiries" DROP CONSTRAINT "venue_inquiries_status_ck";--> statement-breakpoint
ALTER TABLE "venue_inquiries" DROP CONSTRAINT "venue_inquiries_template_ck";--> statement-breakpoint
ALTER TABLE "job_runs" DROP CONSTRAINT "job_runs_job_ck";--> statement-breakpoint
ALTER TABLE "scheduled_jobs" DROP CONSTRAINT "scheduled_jobs_job_ck";--> statement-breakpoint
ALTER TABLE "agent_conversations" ADD CONSTRAINT "agent_conversations_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_conversations" ADD CONSTRAINT "agent_conversations_inquiry_id_venue_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."venue_inquiries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_fact_evidence" ADD CONSTRAINT "agent_fact_evidence_observation_id_observations_id_fk" FOREIGN KEY ("observation_id") REFERENCES "public"."observations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_fact_evidence" ADD CONSTRAINT "agent_fact_evidence_transcript_id_agent_transcript_id_fk" FOREIGN KEY ("transcript_id") REFERENCES "public"."agent_transcript"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_conversation_id_agent_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."agent_conversations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_outbox" ADD CONSTRAINT "agent_outbox_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_transcript" ADD CONSTRAINT "agent_transcript_conversation_id_agent_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."agent_conversations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_transcript" ADD CONSTRAINT "agent_transcript_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_transcript" ADD CONSTRAINT "agent_transcript_outbox_id_agent_outbox_id_fk" FOREIGN KEY ("outbox_id") REFERENCES "public"."agent_outbox"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_contact_optouts" ADD CONSTRAINT "venue_contact_optouts_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_contact_optouts" ADD CONSTRAINT "venue_contact_optouts_transcript_id_agent_transcript_id_fk" FOREIGN KEY ("transcript_id") REFERENCES "public"."agent_transcript"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_contacts_phone_key" ON "agent_contacts" USING btree ("transport","phone");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_contacts_provider_user_key" ON "agent_contacts" USING btree ("transport","provider_user_id") WHERE "agent_contacts"."provider_user_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_contacts_first_contacted_idx" ON "agent_contacts" USING btree ("transport","first_contacted_at") WHERE "agent_contacts"."first_contacted_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_conversations_inquiry_key" ON "agent_conversations" USING btree ("inquiry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_conversations_open_key" ON "agent_conversations" USING btree ("venue_id") WHERE "agent_conversations"."status" in ('active', 'needs_human');--> statement-breakpoint
CREATE INDEX "agent_conversations_contact_idx" ON "agent_conversations" USING btree ("contact_phone","created_at");--> statement-breakpoint
CREATE INDEX "agent_conversations_status_idx" ON "agent_conversations" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "agent_fact_evidence_transcript_idx" ON "agent_fact_evidence" USING btree ("transcript_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_outbox_pending_key" ON "agent_outbox" USING btree ("conversation_id") WHERE "agent_outbox"."status" in ('draft', 'approved', 'sending');--> statement-breakpoint
CREATE INDEX "agent_outbox_due_idx" ON "agent_outbox" USING btree ("not_before") WHERE "agent_outbox"."status" = 'approved';--> statement-breakpoint
CREATE INDEX "agent_outbox_sending_idx" ON "agent_outbox" USING btree ("sending_at") WHERE "agent_outbox"."status" = 'sending';--> statement-breakpoint
CREATE INDEX "agent_outbox_conversation_idx" ON "agent_outbox" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_transcript_idempotency_key" ON "agent_transcript" USING btree ("idempotency_key") WHERE "agent_transcript"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "agent_transcript_conversation_idx" ON "agent_transcript" USING btree ("conversation_id","occurred_at") WHERE "agent_transcript"."conversation_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_transcript_venue_idx" ON "agent_transcript" USING btree ("venue_id","occurred_at") WHERE "agent_transcript"."venue_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_transcript_kind_idx" ON "agent_transcript" USING btree ("kind","occurred_at");--> statement-breakpoint
CREATE INDEX "venue_contact_optouts_phone_idx" ON "venue_contact_optouts" USING btree ("phone");--> statement-breakpoint
ALTER TABLE "venue_inquiries" ADD CONSTRAINT "venue_inquiries_status_ck" CHECK ("venue_inquiries"."status" in ('draft', 'sent', 'replied', 'no_reply', 'wrong_number', 'closed_confirmed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "venue_inquiries" ADD CONSTRAINT "venue_inquiries_template_ck" CHECK (("venue_inquiries"."channel" = 'phone_call_log' and "venue_inquiries"."template_id" is null and "venue_inquiries"."template_version" is null)
        or ("venue_inquiries"."channel" <> 'phone_call_log' and "venue_inquiries"."template_id" is not null and "venue_inquiries"."template_id" in ('venue_confirm_details', 'venue_confirm_status', 'venue_agent_conversation')
          and "venue_inquiries"."template_version" is not null and "venue_inquiries"."template_version" >= 1));--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick'));--> statement-breakpoint
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_job_ck" CHECK (job in ('venue_truth_recompute', 'discovery_refresh', 'match_sweep', 'verification_tick', 'notify_dispatch', 'notify_deliver', 'notify_sweep', 'retention', 'rate_limit_cleanup', 'inquiry_agent_tick'));