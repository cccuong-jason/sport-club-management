CREATE TABLE "domain_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"params" jsonb NOT NULL,
	"audience_club_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"dedupe_key" text NOT NULL,
	"actor_user_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domain_events_dedupe_key" UNIQUE("dedupe_key"),
	CONSTRAINT "domain_events_code_ck" CHECK (code in ('match.accepted', 'match.deposit_paid', 'match.cancelled', 'match.expired', 'match.result_confirmed', 'match.deposit_due_soon', 'match.starting_soon', 'match.result_confirmation_due', 'venue.status_changed', 'obligation.overdue')),
	CONSTRAINT "domain_events_subject_type_ck" CHECK ("domain_events"."subject_type" in ('match', 'venue', 'obligation')),
	CONSTRAINT "domain_events_dedupe_key_ck" CHECK (length("domain_events"."dedupe_key") between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "outbox_pending" (
	"consumer" text NOT NULL,
	"event_id" uuid NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"failed_at" timestamp with time zone,
	CONSTRAINT "outbox_pending_pk" PRIMARY KEY("consumer","event_id"),
	CONSTRAINT "outbox_pending_consumer_ck" CHECK ("outbox_pending"."consumer" in ('notifications')),
	CONSTRAINT "outbox_pending_attempts_ck" CHECK ("outbox_pending"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"notification_id" uuid NOT NULL,
	"recipient_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"category" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"time_critical" boolean DEFAULT false NOT NULL,
	"digestible" boolean DEFAULT false NOT NULL,
	"not_before" timestamp with time zone NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"digested_into" uuid,
	"provider_message_id" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_channel_key" UNIQUE("notification_id","channel"),
	CONSTRAINT "notification_deliveries_channel_ck" CHECK (channel in ('web_push', 'zalo', 'email')),
	CONSTRAINT "notification_deliveries_category_ck" CHECK (category in ('matches', 'payments', 'reminders', 'venues', 'club')),
	CONSTRAINT "notification_deliveries_status_ck" CHECK (status in ('pending', 'sending', 'sent', 'failed', 'cancelled', 'digested')),
	CONSTRAINT "notification_deliveries_error_ck" CHECK (last_error_code is null or last_error_code in ('channel_not_configured', 'template_not_configured', 'no_address', 'invalid_address', 'subscription_gone', 'rejected', 'rate_limited', 'provider_unavailable', 'timeout', 'network_error', 'retries_exhausted', 'expired', 'unknown')),
	CONSTRAINT "notification_deliveries_attempts_ck" CHECK ("notification_deliveries"."attempts" >= 0),
	CONSTRAINT "notification_deliveries_lease_ck" CHECK ("notification_deliveries"."status" <> 'sending' or "notification_deliveries"."lease_until" is not null),
	CONSTRAINT "notification_deliveries_digested_ck" CHECK (("notification_deliveries"."status" = 'digested') = ("notification_deliveries"."digested_into" is not null))
);
--> statement-breakpoint
CREATE TABLE "notification_delivery_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"delivery_id" uuid NOT NULL,
	"attempt" smallint NOT NULL,
	"channel" text NOT NULL,
	"outcome" text NOT NULL,
	"error_code" text,
	"provider_message_id" text,
	"item_count" smallint DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "notification_delivery_attempts_key" UNIQUE("delivery_id","attempt"),
	CONSTRAINT "notification_delivery_attempts_outcome_ck" CHECK ("notification_delivery_attempts"."outcome" in ('sent', 'retry', 'failed')),
	CONSTRAINT "notification_delivery_attempts_error_ck" CHECK (error_code is null or error_code in ('channel_not_configured', 'template_not_configured', 'no_address', 'invalid_address', 'subscription_gone', 'rejected', 'rate_limited', 'provider_unavailable', 'timeout', 'network_error', 'retries_exhausted', 'expired', 'unknown')),
	CONSTRAINT "notification_delivery_attempts_attempt_ck" CHECK ("notification_delivery_attempts"."attempt" >= 1),
	CONSTRAINT "notification_delivery_attempts_duration_ck" CHECK ("notification_delivery_attempts"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid NOT NULL,
	"category" text NOT NULL,
	"channel" text NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_pk" PRIMARY KEY("user_id","category","channel"),
	CONSTRAINT "notification_preferences_category_ck" CHECK (category in ('matches', 'payments', 'reminders', 'venues', 'club')),
	CONSTRAINT "notification_preferences_channel_ck" CHECK (channel in ('web_push', 'zalo', 'email'))
);
--> statement-breakpoint
CREATE TABLE "notification_rate_windows" (
	"channel" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "notification_rate_windows_pk" PRIMARY KEY("channel","window_start"),
	CONSTRAINT "notification_rate_windows_channel_ck" CHECK (channel in ('web_push', 'zalo', 'email')),
	CONSTRAINT "notification_rate_windows_used_ck" CHECK ("notification_rate_windows"."used" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"quiet_start_minute" smallint,
	"quiet_end_minute" smallint,
	"digest" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_settings_quiet_ck" CHECK (("notification_settings"."quiet_start_minute" is null and "notification_settings"."quiet_end_minute" is null) or ("notification_settings"."quiet_start_minute" between 0 and 1439 and "notification_settings"."quiet_end_minute" between 0 and 1439 and "notification_settings"."quiet_start_minute" <> "notification_settings"."quiet_end_minute")),
	CONSTRAINT "notification_settings_version_ck" CHECK ("notification_settings"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_success_at" timestamp with time zone,
	CONSTRAINT "push_subscriptions_user_endpoint_key" UNIQUE("user_id","endpoint"),
	CONSTRAINT "push_subscriptions_endpoint_ck" CHECK ("push_subscriptions"."endpoint" like 'https://%')
);
--> statement-breakpoint
CREATE TABLE "scheduled_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"club_id" uuid,
	"dedupe_key" text NOT NULL,
	"event_code" text NOT NULL,
	"params" jsonb NOT NULL,
	"audience_club_ids" uuid[] NOT NULL,
	"fire_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"source_event_id" uuid,
	"fired_event_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_reminders_dedupe_key" UNIQUE("dedupe_key"),
	CONSTRAINT "scheduled_reminders_kind_ck" CHECK ("scheduled_reminders"."kind" in ('deposit_due', 'match_starting', 'result_confirmation')),
	CONSTRAINT "scheduled_reminders_status_ck" CHECK ("scheduled_reminders"."status" in ('scheduled', 'fired', 'cancelled', 'skipped')),
	CONSTRAINT "scheduled_reminders_times_ck" CHECK ("scheduled_reminders"."due_at" > "scheduled_reminders"."fire_at"),
	CONSTRAINT "scheduled_reminders_fired_ck" CHECK (("scheduled_reminders"."status" = 'fired') = ("scheduled_reminders"."fired_event_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "venue_follows" (
	"club_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venue_follows_pk" PRIMARY KEY("club_id","venue_id")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
ALTER TABLE "outbox_pending" ADD CONSTRAINT "outbox_pending_event_id_domain_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."domain_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_id_club_key" UNIQUE("id","club_id");--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_fk" FOREIGN KEY ("notification_id","club_id") REFERENCES "public"."notifications"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_delivery_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."notification_deliveries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_reminders" ADD CONSTRAINT "scheduled_reminders_source_event_id_domain_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."domain_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follows" ADD CONSTRAINT "venue_follows_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follows" ADD CONSTRAINT "venue_follows_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follows" ADD CONSTRAINT "venue_follows_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "domain_events_subject_idx" ON "domain_events" USING btree ("subject_type","subject_id","occurred_at");--> statement-breakpoint
CREATE INDEX "outbox_pending_due_idx" ON "outbox_pending" USING btree ("consumer","available_at","event_id") WHERE "outbox_pending"."failed_at" is null;--> statement-breakpoint
CREATE INDEX "notification_deliveries_due_idx" ON "notification_deliveries" USING btree ("next_attempt_at") WHERE "notification_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "notification_deliveries_lease_idx" ON "notification_deliveries" USING btree ("lease_until") WHERE "notification_deliveries"."status" = 'sending';--> statement-breakpoint
CREATE INDEX "notification_deliveries_digest_idx" ON "notification_deliveries" USING btree ("recipient_id","channel","club_id") WHERE "notification_deliveries"."status" = 'pending' and "notification_deliveries"."digestible";--> statement-breakpoint
CREATE INDEX "notification_delivery_attempts_started_idx" ON "notification_delivery_attempts" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "push_subscriptions_endpoint_idx" ON "push_subscriptions" USING btree ("endpoint","created_at");--> statement-breakpoint
CREATE INDEX "scheduled_reminders_due_idx" ON "scheduled_reminders" USING btree ("fire_at") WHERE "scheduled_reminders"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "scheduled_reminders_subject_idx" ON "scheduled_reminders" USING btree ("subject_id") WHERE "scheduled_reminders"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "venue_follows_venue_idx" ON "venue_follows" USING btree ("venue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_idx" ON "notifications" USING btree ("club_id","recipient_id","dedupe_key") WHERE "notifications"."dedupe_key" is not null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_category_ck" CHECK ("notifications"."category" is null or "notifications"."category" in ('matches', 'payments', 'reminders', 'venues', 'club'));