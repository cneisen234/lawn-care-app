-- Team's employee lock (plan.md Step 18a; pilot-light/docs/site-conventions.md §9): an employee's route estimates how
-- long each of their visits takes from the lawn's size, so they may read the size of the properties on their jobs. Not
-- money; the rest of the property (its drawn outline, notes) stays closed to them.
GRANT SELECT ("lawn_sqft") ON "properties" TO pilot_light_employee;
