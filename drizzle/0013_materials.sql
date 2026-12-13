-- Materials (plan.md Step 18b, Part 3): each member's suppliers, material groups and materials (Pilot Light's Back
-- Office: vendors and price book). Each table gets the member scope's four statements (drizzle/0001_member_scope.sql),
-- so a member reaches only their own. Team's employees get nothing here: it's money.

CREATE TABLE "material_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"markup_bp" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "material_groups_member_id_id_key" UNIQUE("member_id","id"),
	CONSTRAINT "material_groups_markup_nonnegative" CHECK ("material_groups"."markup_bp" is null or "material_groups"."markup_bp" >= 0)
);
--> statement-breakpoint
CREATE TABLE "materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"vendor_id" uuid,
	"vendor_code" text,
	"group_id" uuid,
	"unit" text,
	"pack" integer DEFAULT 1 NOT NULL,
	"pack_cost_cents" integer,
	"markup_bp" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "materials_member_id_id_key" UNIQUE("member_id","id"),
	CONSTRAINT "materials_pack_positive" CHECK ("materials"."pack" > 0),
	CONSTRAINT "materials_money_nonnegative" CHECK (("materials"."pack_cost_cents" is null or "materials"."pack_cost_cents" >= 0) and ("materials"."markup_bp" is null or "materials"."markup_bp" >= 0))
);
--> statement-breakpoint
CREATE TABLE "vendors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"name" text NOT NULL,
	"markup_bp" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendors_member_id_id_key" UNIQUE("member_id","id"),
	CONSTRAINT "vendors_markup_nonnegative" CHECK ("vendors"."markup_bp" is null or "vendors"."markup_bp" >= 0)
);
--> statement-breakpoint
ALTER TABLE "material_groups" ADD CONSTRAINT "material_groups_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_group_id_material_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."material_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_member_vendor_fk" FOREIGN KEY ("member_id","vendor_id") REFERENCES "public"."vendors"("member_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "materials" ADD CONSTRAINT "materials_member_group_fk" FOREIGN KEY ("member_id","group_id") REFERENCES "public"."material_groups"("member_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_groups_member_idx" ON "material_groups" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "materials_member_idx" ON "materials" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "vendors_member_idx" ON "vendors" USING btree ("member_id");--> statement-breakpoint
-- vendors
ALTER TABLE "vendors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "vendors" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "vendors" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "vendors" TO pilot_light_member;--> statement-breakpoint
-- material_groups
ALTER TABLE "material_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "material_groups" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "material_groups" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "material_groups" TO pilot_light_member;--> statement-breakpoint
-- materials
ALTER TABLE "materials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "materials" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "materials" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "materials" TO pilot_light_member;
