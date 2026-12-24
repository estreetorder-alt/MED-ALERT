-- A check-in time that leaves the daily plan keeps its history, so it is hidden instead of deleted.
ALTER TABLE checkin_schedules ADD COLUMN archived_at INTEGER;

ALTER TABLE users ADD COLUMN password_hash TEXT;
-- 0 until the person has entered a code sent to this address.
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
-- remember = 0: signed out after 12 hours without use. by_code = 1: may set a password without the old one.
ALTER TABLE sessions ADD COLUMN remember INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN by_code INTEGER NOT NULL DEFAULT 0;

CREATE TABLE password_attempts (
  email TEXT NOT NULL,
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX password_attempts_email ON password_attempts (email, at);
CREATE INDEX password_attempts_ip ON password_attempts (ip, at);

-- A contact who has the app gets alerts in it, after both sides agreed with a one-time invite.
ALTER TABLE contacts ADD COLUMN linked_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX contacts_linked ON contacts (linked_user_id) WHERE linked_user_id IS NOT NULL;
CREATE TABLE contact_invites (
  code_hash TEXT PRIMARY KEY,
  contact_id TEXT NOT NULL UNIQUE REFERENCES contacts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- Email and text providers an administrator connects in the staff dashboard. Keys are encrypted.
CREATE TABLE providers (
  kind TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  data_enc TEXT NOT NULL,
  -- The end of the key, so staff can tell which one is in use.
  hint TEXT NOT NULL,
  sender TEXT,
  active INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
