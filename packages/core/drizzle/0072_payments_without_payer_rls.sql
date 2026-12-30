-- Payments outlive the account of who paid them (ADR 0069): access rules.
--
-- Deleting an account must find that person's payments in every club, also clubs they have left.
-- These policies let scm_app read them only when no user is acting and app.forget_user names the
-- person, which only that transaction sets. Writing still needs the club (the *_tenant policies).
CREATE POLICY fund_transactions_forget_read ON fund_transactions FOR SELECT TO scm_app
  USING (app_user_id() IS NULL AND member_id = nullif(current_setting('app.forget_user', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY match_payments_forget_read ON match_payments FOR SELECT TO scm_app
  USING (app_user_id() IS NULL AND user_id = nullif(current_setting('app.forget_user', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY payment_requests_forget_read ON payment_requests FOR SELECT TO scm_app
  USING (app_user_id() IS NULL AND target_user_id = nullif(current_setting('app.forget_user', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY payment_records_forget_read ON payment_records FOR SELECT TO scm_app
  USING (app_user_id() IS NULL AND user_id = nullif(current_setting('app.forget_user', true), '')::uuid);
