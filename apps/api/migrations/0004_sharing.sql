-- What a contact who connected their app may see between emergencies. Off until the person turns it on.
-- live_until: their live location is visible to this contact until then.
ALTER TABLE contacts ADD COLUMN live_until INTEGER;
ALTER TABLE contacts ADD COLUMN share_battery INTEGER NOT NULL DEFAULT 0;

ALTER TABLE login_devices ADD COLUMN battery_at INTEGER;
ALTER TABLE login_devices ADD COLUMN charging INTEGER;
-- Set when contacts were told the battery is low, so they are told once and not every few minutes.
ALTER TABLE login_devices ADD COLUMN battery_low_at INTEGER;

-- Only the newest position, only while somebody may see it.
CREATE TABLE positions (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data_enc TEXT NOT NULL,
  at INTEGER NOT NULL
);

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('profile','medication','sos')),
  -- The medication or SOS it belongs to. Empty for a profile photo.
  ref_id TEXT NOT NULL DEFAULT '',
  data_enc TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX photos_ref ON photos (user_id, kind, ref_id);
