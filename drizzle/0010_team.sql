ALTER TABLE "jobs" ADD COLUMN "employee_id" uuid;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "employee_seats" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_member_employee_idx" ON "jobs" USING btree ("member_id","employee_id","scheduled_for");--> statement-breakpoint

-- Team's employee lock (plan.md Step 18a; pilot-light/docs/site-conventions.md §9).
--
-- Pilot Light runs an employee's statements as the restricted role pilot_light_employee, inside a
-- transaction that names the employee (pilot_light.employee_id) and the member they work for
-- (pilot_light.member_id). For that role: only their employer's jobs that are assigned to them, those
-- jobs' checklist and photos, and the client's name and phone and the property's address for those jobs.
-- Read only for now (Part 2 adds what they change). Money is never granted: no prices, rates, amounts,
-- quotes, invoices, payments, expenses or services. Each table's other policies (the member's) don't
-- bind this role, and this one doesn't bind theirs.

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'pilot_light_employee') THEN
    CREATE ROLE pilot_light_employee NOLOGIN;
  END IF;
END $$;--> statement-breakpoint
GRANT pilot_light_employee TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;--> statement-breakpoint
GRANT USAGE ON SCHEMA "public" TO pilot_light_employee;--> statement-breakpoint

-- jobs: their employer's, assigned to them.
CREATE POLICY "employee_scope" ON "jobs" FOR SELECT TO pilot_light_employee USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid AND "employee_id" = nullif(current_setting('pilot_light.employee_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT ("id", "member_id", "client_id", "property_id", "schedule_id", "employee_id", "status", "scheduled_for", "arrive_from", "arrive_by", "started_at", "completed_at", "minutes", "weather_note", "notes", "created_at", "updated_at") ON "jobs" TO pilot_light_employee;--> statement-breakpoint

-- job_services (the checklist): of those jobs; never the rate or amount.
CREATE POLICY "employee_scope" ON "job_services" FOR SELECT TO pilot_light_employee USING ("job_id" IN (SELECT "id" FROM "jobs"));--> statement-breakpoint
GRANT SELECT ("id", "member_id", "job_id", "name", "done", "sort_order") ON "job_services" TO pilot_light_employee;--> statement-breakpoint

-- job_photos: of those jobs.
CREATE POLICY "employee_scope" ON "job_photos" FOR SELECT TO pilot_light_employee USING ("job_id" IN (SELECT "id" FROM "jobs"));--> statement-breakpoint
GRANT SELECT ("id", "member_id", "job_id", "image_url", "kind", "created_at") ON "job_photos" TO pilot_light_employee;--> statement-breakpoint

-- clients: the ones on those jobs; their name and phone only.
CREATE POLICY "employee_scope" ON "clients" FOR SELECT TO pilot_light_employee USING ("id" IN (SELECT "client_id" FROM "jobs"));--> statement-breakpoint
GRANT SELECT ("id", "member_id", "name", "phone") ON "clients" TO pilot_light_employee;--> statement-breakpoint

-- properties: the ones on those jobs; the address and where it is.
CREATE POLICY "employee_scope" ON "properties" FOR SELECT TO pilot_light_employee USING ("id" IN (SELECT "property_id" FROM "jobs"));--> statement-breakpoint
GRANT SELECT ("id", "member_id", "client_id", "address", "lat", "lng") ON "properties" TO pilot_light_employee;
