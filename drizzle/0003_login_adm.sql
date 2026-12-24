ALTER TABLE settings ADD COLUMN admin_pin_hash text;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN admin_pin_salt text;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN admin_session_hash text;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN admin_session_expires_at integer;
