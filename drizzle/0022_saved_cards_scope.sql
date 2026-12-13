-- Saved cards (plan.md Step 13b), built like every member table (the structure check in `npm run db:check`): one
-- policy for all a member's statements (their grant is still read-only, so they can't write one anyway), and a new
-- row stamped with the member's id.
DROP POLICY "member_scope" ON "client_cards";--> statement-breakpoint
CREATE POLICY "member_scope" ON "client_cards" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "client_cards" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;
