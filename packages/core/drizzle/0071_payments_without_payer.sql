ALTER TABLE "match_payments" DROP CONSTRAINT "match_payments_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "payment_records" DROP CONSTRAINT "payment_records_user_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "match_payments" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_records" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "match_payments" ADD CONSTRAINT "match_payments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_records" ADD CONSTRAINT "payment_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;