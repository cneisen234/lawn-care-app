ALTER TABLE "schedules" ADD COLUMN "employee_id" uuid;--> statement-breakpoint

-- Team's employee lock, Part 2 (plan.md Step 18a; pilot-light/docs/site-conventions.md §9): what an employee
-- changes on the jobs assigned to them, and nothing else. Start and finish them (the status and its two stamps,
-- only between scheduled, in progress and done), tick their checklist, add before/after photos, and send a job
-- back to the member (team_send_back below). Never who a job is assigned to otherwise, never money.

-- jobs: start and finish their own, while it's still to do or under way.
CREATE POLICY "employee_work" ON "jobs" FOR UPDATE TO pilot_light_employee
  USING ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid AND "employee_id" = nullif(current_setting('pilot_light.employee_id', true), '')::uuid AND "status" IN ('scheduled', 'in_progress'))
  WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid AND "employee_id" = nullif(current_setting('pilot_light.employee_id', true), '')::uuid AND "status" IN ('scheduled', 'in_progress', 'done'));--> statement-breakpoint
GRANT UPDATE ("status", "started_at", "completed_at", "updated_at") ON "jobs" TO pilot_light_employee;--> statement-breakpoint

-- job_services: tick the checklist of their jobs.
CREATE POLICY "employee_work" ON "job_services" FOR UPDATE TO pilot_light_employee
  USING ("job_id" IN (SELECT "id" FROM "jobs"))
  WITH CHECK ("job_id" IN (SELECT "id" FROM "jobs"));--> statement-breakpoint
GRANT UPDATE ("done", "updated_at") ON "job_services" TO pilot_light_employee;--> statement-breakpoint

-- job_photos: add photos to their jobs (and read the storage key of their own, so a replaced upload can be cleaned up).
CREATE POLICY "employee_work" ON "job_photos" FOR INSERT TO pilot_light_employee
  WITH CHECK ("member_id" = nullif(current_setting('pilot_light.member_id', true), '')::uuid AND "job_id" IN (SELECT "id" FROM "jobs"));--> statement-breakpoint
GRANT INSERT ("member_id", "job_id", "image_url", "image_key", "kind") ON "job_photos" TO pilot_light_employee;--> statement-breakpoint
GRANT SELECT ("image_key") ON "job_photos" TO pilot_light_employee;--> statement-breakpoint

-- Sending a job back to the member. A row an employee changes must stay theirs to see, so un-assigning one can't be a
-- plain update: this function does it, only for the employee and member the transaction names, only a job assigned to
-- them that isn't finished. It runs as the table's owner, so it says exactly what it changes. True when it sent it back.
CREATE OR REPLACE FUNCTION "team_send_back"(job uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  me uuid := nullif(current_setting('pilot_light.employee_id', true), '')::uuid;
  employer uuid := nullif(current_setting('pilot_light.member_id', true), '')::uuid;
BEGIN
  IF me IS NULL OR employer IS NULL THEN RETURN false; END IF;
  UPDATE "jobs" SET "employee_id" = NULL, "updated_at" = now()
   WHERE "id" = job AND "member_id" = employer AND "employee_id" = me AND "status" IN ('scheduled', 'in_progress');
  RETURN FOUND;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "team_send_back"(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "team_send_back"(uuid) TO pilot_light_employee;
