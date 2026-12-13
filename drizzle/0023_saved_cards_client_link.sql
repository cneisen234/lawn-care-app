-- Saved cards (plan.md Step 13b): the plain link from a card to its customer, beside the member-safe one, as every
-- table under a customer has (Pilot Light's maps show it under the customer through it).
ALTER TABLE "client_cards" ADD CONSTRAINT "client_cards_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;
