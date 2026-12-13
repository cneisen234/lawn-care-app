-- Supplier receipts (plan.md Step 18b, Part 4): what Smart Scanner saved for each member, and its lines (their
-- materials' cost history). Each table gets the member scope's four statements (drizzle/0001_member_scope.sql), so
-- a member reaches only their own. Team's employees get nothing here: it's money.

CREATE TABLE "supplier_receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"material_id" uuid,
	"code" text,
	"description" text NOT NULL,
	"qty" numeric(12, 3) NOT NULL,
	"pack" integer DEFAULT 1 NOT NULL,
	"pack_cost_cents" integer,
	"amount_cents" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_receipt_lines_pack_positive" CHECK ("supplier_receipt_lines"."pack" > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"number" text NOT NULL,
	"receipt_date" date NOT NULL,
	"total_cents" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_receipts_member_id_id_key" UNIQUE("member_id","id")
);
--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_member_receipt_fk" FOREIGN KEY ("member_id","receipt_id") REFERENCES "public"."supplier_receipts"("member_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ADD CONSTRAINT "supplier_receipt_lines_member_material_fk" FOREIGN KEY ("member_id","material_id") REFERENCES "public"."materials"("member_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_receipts" ADD CONSTRAINT "supplier_receipts_member_vendor_fk" FOREIGN KEY ("member_id","vendor_id") REFERENCES "public"."vendors"("member_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_receipt_lines_receipt_idx" ON "supplier_receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "supplier_receipt_lines_material_idx" ON "supplier_receipt_lines" USING btree ("member_id","material_id");--> statement-breakpoint
CREATE INDEX "supplier_receipts_member_date_idx" ON "supplier_receipts" USING btree ("member_id","receipt_date");--> statement-breakpoint
-- supplier_receipts
ALTER TABLE "supplier_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "supplier_receipts" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "supplier_receipts" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "supplier_receipts" TO pilot_light_member;--> statement-breakpoint
-- supplier_receipt_lines
ALTER TABLE "supplier_receipt_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "supplier_receipt_lines" FOR ALL TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid) WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE "supplier_receipt_lines" ALTER COLUMN "member_id" SET DEFAULT nullif(current_setting('pilot_light.member_id', true), '')::uuid;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "supplier_receipt_lines" TO pilot_light_member;
