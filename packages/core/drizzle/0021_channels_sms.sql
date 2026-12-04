-- Player notification channels without Zalo: web push first, SMS for critical messages and
-- owner-claim codes (ADR 0030). Additive except for retiring `zalo` as a player channel:
-- preferences and rate counters for it are removed, unsent Zalo deliveries are cancelled,
-- and delivery history keeps `zalo` rows (the delivery channel CHECK still allows it).
CREATE TABLE "sms_daily_usage" (
	"local_day" date NOT NULL,
	"scope" text NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "sms_daily_usage_pk" PRIMARY KEY("local_day","scope"),
	CONSTRAINT "sms_daily_usage_scope_ck" CHECK ("sms_daily_usage"."scope" = 'global' or "sms_daily_usage"."scope" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
	CONSTRAINT "sms_daily_usage_used_ck" CHECK ("sms_daily_usage"."used" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sms_delivery_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"provider_message_id" text NOT NULL,
	"status" text NOT NULL,
	"provider_status" text NOT NULL,
	"sms_message_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_delivery_reports_key" UNIQUE("provider","provider_message_id","provider_status"),
	CONSTRAINT "sms_delivery_reports_provider_ck" CHECK (provider in ('esms', 'fake')),
	CONSTRAINT "sms_delivery_reports_status_ck" CHECK (status in ('delivered', 'failed', 'pending')),
	CONSTRAINT "sms_delivery_reports_provider_status_ck" CHECK (char_length("sms_delivery_reports"."provider_status") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "sms_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"message_key" text NOT NULL,
	"provider" text NOT NULL,
	"provider_message_id" text,
	"destination_masked" text NOT NULL,
	"recipient_user_id" uuid,
	"delivery_id" uuid,
	"claim_id" uuid,
	"segments" smallint NOT NULL,
	"local_day" date NOT NULL,
	"status" text DEFAULT 'accepted' NOT NULL,
	"status_code" text,
	"status_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sms_messages_provider_message_key" UNIQUE("provider","provider_message_id"),
	CONSTRAINT "sms_messages_purpose_ck" CHECK (purpose in ('notification', 'otp')),
	CONSTRAINT "sms_messages_provider_ck" CHECK (provider in ('esms', 'fake')),
	CONSTRAINT "sms_messages_status_ck" CHECK (status in ('accepted', 'delivered', 'failed')),
	CONSTRAINT "sms_messages_segments_ck" CHECK ("sms_messages"."segments" between 1 and 10),
	CONSTRAINT "sms_messages_subject_ck" CHECK (num_nonnulls("sms_messages"."delivery_id", "sms_messages"."claim_id") <= 1),
	CONSTRAINT "sms_messages_status_at_ck" CHECK (("sms_messages"."status" = 'accepted') = ("sms_messages"."status_at" is null)),
	CONSTRAINT "sms_messages_status_code_ck" CHECK (char_length("sms_messages"."status_code") <= 40)
);
--> statement-breakpoint
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_channel_ck";--> statement-breakpoint
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_error_ck";--> statement-breakpoint
ALTER TABLE "notification_delivery_attempts" DROP CONSTRAINT "notification_delivery_attempts_error_ck";--> statement-breakpoint
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_channel_ck";--> statement-breakpoint
ALTER TABLE "notification_rate_windows" DROP CONSTRAINT "notification_rate_windows_channel_ck";--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD COLUMN "fallback_when" text;--> statement-breakpoint
DELETE FROM "notification_preferences" WHERE "channel" = 'zalo';--> statement-breakpoint
DELETE FROM "notification_rate_windows" WHERE "channel" = 'zalo';--> statement-breakpoint
UPDATE "notification_deliveries" SET "status" = 'cancelled', "last_error_code" = 'channel_not_configured', "lease_until" = NULL, "updated_at" = now() WHERE "channel" = 'zalo' AND "status" IN ('pending', 'sending');--> statement-breakpoint
ALTER TABLE "sms_delivery_reports" ADD CONSTRAINT "sms_delivery_reports_sms_message_id_sms_messages_id_fk" FOREIGN KEY ("sms_message_id") REFERENCES "public"."sms_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_delivery_id_notification_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."notification_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_messages" ADD CONSTRAINT "sms_messages_claim_id_venue_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."venue_claims"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sms_messages_local_day_idx" ON "sms_messages" USING btree ("local_day");--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_fallback_ck" CHECK (fallback_when is null or (channel = 'sms' and fallback_when in ('unacknowledged', 'undelivered')));--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_channel_ck" CHECK (channel in ('web_push', 'sms', 'email', 'zalo'));--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_error_ck" CHECK (last_error_code is null or last_error_code in ('channel_not_configured', 'template_not_configured', 'no_address', 'invalid_address', 'subscription_gone', 'rejected', 'rate_limited', 'provider_unavailable', 'timeout', 'network_error', 'retries_exhausted', 'expired', 'unknown', 'payload_too_large', 'acknowledged', 'primary_delivered', 'sms_user_cap', 'sms_budget_exhausted'));--> statement-breakpoint
ALTER TABLE "notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_error_ck" CHECK (error_code is null or error_code in ('channel_not_configured', 'template_not_configured', 'no_address', 'invalid_address', 'subscription_gone', 'rejected', 'rate_limited', 'provider_unavailable', 'timeout', 'network_error', 'retries_exhausted', 'expired', 'unknown', 'payload_too_large', 'acknowledged', 'primary_delivered', 'sms_user_cap', 'sms_budget_exhausted'));--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_sms_ck" CHECK (channel <> 'sms' or category in ('matches', 'reminders'));--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_channel_ck" CHECK (channel in ('web_push', 'sms', 'email'));--> statement-breakpoint
ALTER TABLE "notification_rate_windows" ADD CONSTRAINT "notification_rate_windows_channel_ck" CHECK (channel in ('web_push', 'sms', 'email'));