-- A member's plan (plan.md Step 21, Part 2): the price of their subscription in Stripe, written by Stripe's messages only.
-- No member grant: a member can't change their own plan here (that's Billing, in Stripe).

ALTER TABLE "members" ADD COLUMN "stripe_price_id" text;