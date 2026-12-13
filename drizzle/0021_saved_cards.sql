-- Saved cards and autopay (plan.md Step 13b). A client's saved card is written only by this site (the client's own
-- choices on their pages, and Stripe's messages); a member may read their own clients' (row-level security, as every
-- member table) and never write one. Employees get none of it (it's money). An invoice's autopay day is set only by
-- this site: the database refuses a member (or employee) setting or changing it, so a charge can never be moved
-- sooner than the client was told.

CREATE TABLE "client_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"stripe_payment_method_id" text,
	"brand" text,
	"last4" text,
	"exp_month" integer,
	"exp_year" integer,
	"label" text GENERATED ALWAYS AS (case when stripe_payment_method_id is null then null else initcap(coalesce(brand, 'card')) || ' ending ' || coalesce(last4, '') end) STORED,
	"autopay" boolean DEFAULT false NOT NULL,
	"autopay_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_cards_client_key" UNIQUE("client_id"),
	CONSTRAINT "client_cards_member_id_id_key" UNIQUE("member_id","id"),
	CONSTRAINT "client_cards_autopay_needs_card" CHECK (not "client_cards"."autopay" or "client_cards"."stripe_payment_method_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "client_invoices" ADD COLUMN "autopay_on" date;--> statement-breakpoint
ALTER TABLE "client_cards" ADD CONSTRAINT "client_cards_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_cards" ADD CONSTRAINT "client_cards_member_client_fk" FOREIGN KEY ("member_id","client_id") REFERENCES "public"."clients"("member_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_cards" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "member_scope" ON "client_cards" FOR SELECT TO pilot_light_member USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ON "client_cards" TO pilot_light_member;--> statement-breakpoint
CREATE OR REPLACE FUNCTION client_invoices_autopay_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('pilot_light_member', 'pilot_light_employee') AND (
    (TG_OP = 'INSERT' AND NEW.autopay_on IS NOT NULL)
    OR (TG_OP = 'UPDATE' AND NEW.autopay_on IS DISTINCT FROM OLD.autopay_on)
  ) THEN
    RAISE EXCEPTION 'Only the client chooses autopay.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER client_invoices_autopay_guard BEFORE INSERT OR UPDATE ON "client_invoices" FOR EACH ROW EXECUTE FUNCTION client_invoices_autopay_guard();
