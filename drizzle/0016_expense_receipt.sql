-- A saved supplier receipt is also its Materials expense (plan.md Step 19, Part 1; user, 2026-12-07): one record per
-- purchase, so Money counts it once. The expense keeps which receipt it came from (one each), and goes with the
-- receipt if the receipt is taken out. On a table that already has the member scope, so nothing new to lock: the
-- receipt must be the member's own too (the member key). Receipts saved before this get their expense here.

ALTER TABLE "expenses" ADD COLUMN "supplier_receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_supplier_receipt_id_supplier_receipts_id_fk" FOREIGN KEY ("supplier_receipt_id") REFERENCES "public"."supplier_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_member_receipt_fk" FOREIGN KEY ("member_id","supplier_receipt_id") REFERENCES "public"."supplier_receipts"("member_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_supplier_receipt_key" UNIQUE("supplier_receipt_id");--> statement-breakpoint
INSERT INTO "expenses" ("member_id", "kind", "date", "amount_cents", "supplier_receipt_id")
SELECT r."member_id", 'materials', r."receipt_date", r."total_cents", r."id" FROM "supplier_receipts" r
WHERE NOT EXISTS (SELECT 1 FROM "expenses" e WHERE e."supplier_receipt_id" = r."id");
