-- Billing links (plan.md Step 22b): each link emailed from the Billing page, so a member gets at most a few a day
-- (lib/billing.ts). The member scope's four statements (drizzle/0001_member_scope.sql), like every member table.
CREATE TABLE "billing_link_sends" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_link_sends" ADD CONSTRAINT "billing_link_sends_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_link_sends_member_idx" ON "billing_link_sends" USING btree ("member_id","created_at");--> statement-breakpoint
ALTER TABLE "billing_link_sends" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;--> statement-breakpoint
ALTER TABLE "billing_link_sends" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "billing_link_sends" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "billing_link_sends" TO pilot_light_member;
