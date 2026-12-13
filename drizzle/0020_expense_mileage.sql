-- A mileage expense's amount is its miles × the member's mileage rate, worked out when it's logged (plan.md: expenses,
-- members.mileage_rate_cents). Nothing did the math, so the rate set in "Your business" was never used and every
-- mileage expense had to be priced by hand (found in the full walkthrough, 2026-12-10). Done here, in the database, so
-- Pilot Light's form, Lena and the phone all get it, and Lena's preview (the real write, rolled back) shows it.
-- Logged with the amount left empty (or 0): worked out. Miles changed and the amount not: worked out again. An amount
-- they typed themselves stays. A later change to the rate leaves expenses already logged as they are.
ALTER TABLE "expenses" ALTER COLUMN "amount_cents" SET DEFAULT 0;--> statement-breakpoint
CREATE OR REPLACE FUNCTION expenses_mileage_amount() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'mileage' AND NEW.miles IS NOT NULL AND (
    (TG_OP = 'INSERT' AND coalesce(NEW.amount_cents, 0) = 0)
    OR (TG_OP = 'UPDATE' AND (NEW.miles IS DISTINCT FROM OLD.miles OR NEW.kind IS DISTINCT FROM OLD.kind) AND NEW.amount_cents IS NOT DISTINCT FROM OLD.amount_cents)
  ) THEN
    -- Their own row (the member-scoped connection sees only it).
    NEW.amount_cents := coalesce((SELECT round(NEW.miles * m.mileage_rate_cents)::integer FROM members m WHERE m.id = NEW.member_id), NEW.amount_cents);
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER expenses_mileage_amount BEFORE INSERT OR UPDATE ON "expenses" FOR EACH ROW EXECUTE FUNCTION expenses_mileage_amount();
