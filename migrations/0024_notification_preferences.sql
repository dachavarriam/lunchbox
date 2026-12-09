-- Lets a guardian turn off optional email/push pings (delivery confirmed, support replies)
-- while payment notifications stay mandatory. NULL means "everything on" (today's behavior).
ALTER TABLE app_users ADD COLUMN notification_prefs_json TEXT;
