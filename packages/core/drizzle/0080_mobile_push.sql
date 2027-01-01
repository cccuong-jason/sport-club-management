CREATE TABLE "mobile_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"token" text NOT NULL,
	"locale" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_success_at" timestamp with time zone,
	CONSTRAINT "mobile_devices_token_key" UNIQUE("token"),
	CONSTRAINT "mobile_devices_platform_ck" CHECK (platform in ('android', 'ios')),
	CONSTRAINT "mobile_devices_locale_ck" CHECK (locale in ('vi', 'en')),
	CONSTRAINT "mobile_devices_token_ck" CHECK (char_length("mobile_devices"."token") between 20 and 1024)
);
--> statement-breakpoint
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_channel_ck";--> statement-breakpoint
ALTER TABLE "notification_preferences" DROP CONSTRAINT "notification_preferences_channel_ck";--> statement-breakpoint
ALTER TABLE "notification_rate_windows" DROP CONSTRAINT "notification_rate_windows_channel_ck";--> statement-breakpoint
ALTER TABLE "mobile_devices" ADD CONSTRAINT "mobile_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mobile_devices_user_idx" ON "mobile_devices" USING btree ("user_id","last_seen_at");--> statement-breakpoint
CREATE INDEX "mobile_devices_seen_idx" ON "mobile_devices" USING btree ("last_seen_at");--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_channel_ck" CHECK (channel in ('web_push', 'mobile_push', 'sms', 'email', 'zalo'));--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_channel_ck" CHECK (channel in ('web_push', 'mobile_push', 'sms', 'email'));--> statement-breakpoint
ALTER TABLE "notification_rate_windows" ADD CONSTRAINT "notification_rate_windows_channel_ck" CHECK (channel in ('web_push', 'mobile_push', 'sms', 'email'));