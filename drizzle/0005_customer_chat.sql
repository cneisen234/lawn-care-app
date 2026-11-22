ALTER TABLE "members" ADD COLUMN "customer_chat" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_customer_chat_check" CHECK ("customer_chat" IN ('off', 'chat', 'lena'));--> statement-breakpoint
-- Their own choice, set from Pilot Light's Settings through their own (member-scoped) connection.
GRANT UPDATE ("customer_chat") ON "members" TO pilot_light_member;
