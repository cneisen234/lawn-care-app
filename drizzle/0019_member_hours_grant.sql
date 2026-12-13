-- Their hours of operation (0008) are their own to set from Pilot Light's "Your business", through their own
-- (member-scoped) connection; 0008 added the column without letting them change it, so saving hours was refused
-- (found in the full walkthrough, 2026-12-10).
GRANT UPDATE ("hours") ON "members" TO pilot_light_member;
