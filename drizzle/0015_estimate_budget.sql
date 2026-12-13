-- Quotes priced from the budget (plan.md Step 18b, Part 5): what a quoted job needed from the member's budget on the
-- day it was quoted, and a quote line's material. Both on tables that already have the member scope, so nothing new
-- to lock: a member reaches only their own, and the material must be their own too (the member key).

ALTER TABLE "job_services" ADD COLUMN "material_id" uuid;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "target_cents" integer;--> statement-breakpoint
ALTER TABLE "job_services" ADD CONSTRAINT "job_services_material_id_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."materials"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_services" ADD CONSTRAINT "job_services_member_material_fk" FOREIGN KEY ("member_id","material_id") REFERENCES "public"."materials"("member_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_target_nonnegative" CHECK ("jobs"."target_cents" is null or "jobs"."target_cents" >= 0);