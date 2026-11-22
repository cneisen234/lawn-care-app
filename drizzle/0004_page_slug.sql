ALTER TABLE "members" ADD COLUMN "page_slug" text;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_page_slug_unique" UNIQUE("page_slug");--> statement-breakpoint
-- The request page's address from the business name ("Green Acres Lawn Co." → green-acres-lawn-co), with -2, -3…
-- when another operator already has it (plan.md Step 14b). Set once, when they're added; never changed after.
CREATE OR REPLACE FUNCTION "members_page_slug"(name text, self uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  base text := left(trim(both '-' from regexp_replace(lower(coalesce(name, '')), '[^a-z0-9]+', '-', 'g')), 60);
  candidate text;
  n int := 1;
BEGIN
  IF base = '' THEN base := 'lawn-care'; END IF;
  candidate := base;
  WHILE EXISTS (SELECT 1 FROM "members" WHERE "page_slug" = candidate AND "id" <> self) LOOP
    n := n + 1;
    candidate := base || '-' || n;
  END LOOP;
  RETURN candidate;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION "members_set_page_slug"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."page_slug" IS NULL THEN NEW."page_slug" := "members_page_slug"(NEW."business_name", NEW."id"); END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "members_page_slug" BEFORE INSERT ON "members" FOR EACH ROW EXECUTE FUNCTION "members_set_page_slug"();--> statement-breakpoint
DO $$
DECLARE m record;
BEGIN
  FOR m IN SELECT "id", "business_name" FROM "members" WHERE "page_slug" IS NULL ORDER BY "created_at", "id" LOOP
    UPDATE "members" SET "page_slug" = "members_page_slug"(m."business_name", m."id") WHERE "id" = m."id";
  END LOOP;
END $$;
