ALTER TYPE "public"."job_status" ADD VALUE 'approved' BEFORE 'scheduled';--> statement-breakpoint
ALTER TYPE "public"."job_status" ADD VALUE 'declined' BEFORE 'scheduled';--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "quote_signed_name" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "quote_signed_email" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "quote_answered_at" timestamp with time zone;