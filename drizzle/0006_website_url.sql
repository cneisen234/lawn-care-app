ALTER TABLE "members" ADD COLUMN "website_url" text;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_website_url_check" CHECK ("website_url" IS NULL OR "website_url" ~ '^https?://[a-z0-9.-]+(:[0-9]+)?$');--> statement-breakpoint
-- Their own choice, set from Pilot Light's Settings through their own (member-scoped) connection.
GRANT UPDATE ("website_url") ON "members" TO pilot_light_member;
