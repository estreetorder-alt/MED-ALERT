-- Times are epoch milliseconds. Columns ending in _enc hold AES-GCM ciphertext.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  username TEXT UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  time_zone TEXT NOT NULL DEFAULT 'America/New_York',
  -- account_type leaves room for caregivers and organizations; role is staff access only.
  account_type TEXT NOT NULL DEFAULT 'individual',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','support','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  push_enabled INTEGER NOT NULL DEFAULT 1,
  email_enabled INTEGER NOT NULL DEFAULT 1,
  share_location_in_sos INTEGER NOT NULL DEFAULT 1,
  show_medication_names INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE otp_codes (
  id TEXT PRIMARY KEY,
  destination TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  ip TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX otp_destination ON otp_codes (destination, created_at);
CREATE INDEX otp_ip ON otp_codes (ip, created_at);

-- Phones, tablets and browsers a person signs in on (max five). Not health devices.
CREATE TABLE login_devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  install_id TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  push_token TEXT,
  notifications_allowed INTEGER,
  battery INTEGER,
  local_reminders_until INTEGER,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, install_id)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  login_device_id TEXT NOT NULL REFERENCES login_devices(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_device ON sessions (login_device_id);

CREATE TABLE contacts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relationship TEXT NOT NULL DEFAULT '',
  phone TEXT,
  email TEXT,
  priority INTEGER NOT NULL,
  notify_sos INTEGER NOT NULL DEFAULT 1,
  notify_checkins INTEGER NOT NULL DEFAULT 1,
  share_location INTEGER NOT NULL DEFAULT 1,
  share_medical INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX contacts_user ON contacts (user_id, priority);

CREATE TABLE checkin_schedules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  time TEXT NOT NULL,
  days INTEGER NOT NULL,
  time_zone TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  reminder_count INTEGER NOT NULL DEFAULT 3,
  reminder_interval_min INTEGER NOT NULL DEFAULT 15,
  snooze_min INTEGER NOT NULL DEFAULT 15,
  max_snoozes INTEGER NOT NULL DEFAULT 2,
  contact_interval_min INTEGER NOT NULL DEFAULT 10,
  next_run_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX schedules_due ON checkin_schedules (next_run_at) WHERE next_run_at IS NOT NULL;
CREATE INDEX schedules_user ON checkin_schedules (user_id);

CREATE TABLE checkins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  schedule_id TEXT NOT NULL REFERENCES checkin_schedules(id) ON DELETE CASCADE,
  scheduled_for INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reminders_sent INTEGER NOT NULL DEFAULT 0,
  snooze_count INTEGER NOT NULL DEFAULT 0,
  -- pending: next reminder or escalation. missed: next contact to alert.
  next_action_at INTEGER,
  contacts_alerted INTEGER NOT NULL DEFAULT 0,
  miss_reason TEXT,
  resolved_at INTEGER,
  resolved_device_id TEXT,
  UNIQUE (schedule_id, scheduled_for)
);
CREATE INDEX checkins_due ON checkins (next_action_at) WHERE next_action_at IS NOT NULL;
CREATE INDEX checkins_user ON checkins (user_id, scheduled_for);

CREATE TABLE sos_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL,
  source_device_id TEXT,
  activated_at INTEGER NOT NULL,
  ended_at INTEGER,
  outcome TEXT CHECK (outcome IN ('resolved','cancelled')),
  ended_by TEXT,
  lat REAL, lng REAL, accuracy REAL, location_at INTEGER,
  next_action_at INTEGER,
  repeats INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sos_user ON sos_events (user_id, activated_at);
CREATE INDEX sos_due ON sos_events (next_action_at) WHERE next_action_at IS NOT NULL;
-- One open SOS per person: a second press joins the first instead of paging everyone twice.
CREATE UNIQUE INDEX sos_open ON sos_events (user_id) WHERE ended_at IS NULL;

-- One row per contact per event; the secret link is how a contact answers without an account.
CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  contact_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('sos','missed_checkin')),
  ref_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  viewed_at INTEGER,
  acknowledged_at INTEGER,
  responding_at INTEGER,
  UNIQUE (ref_id, contact_id)
);

-- Outbox: written in the same transaction as the event, so a crash cannot lose an alert.
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alert_id TEXT REFERENCES alerts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('push','email','sms')),
  kind TEXT NOT NULL,
  critical INTEGER NOT NULL DEFAULT 0,
  target TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data TEXT,
  ref_id TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','delivered','failed','not_configured','simulated')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  provider_id TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  delivered_at INTEGER
);
CREATE INDEX notifications_due ON notifications (critical DESC, next_attempt_at) WHERE next_attempt_at IS NOT NULL;
CREATE INDEX notifications_alert ON notifications (alert_id);
CREATE INDEX notifications_ref ON notifications (ref_id);
CREATE INDEX notifications_provider ON notifications (provider_id) WHERE provider_id IS NOT NULL;

CREATE TABLE medications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  details_enc TEXT NOT NULL,
  days INTEGER NOT NULL,
  time_zone TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  allow_skip INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX medications_user ON medications (user_id);

CREATE TABLE medication_times (
  medication_id TEXT NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  time TEXT NOT NULL,
  next_run_at INTEGER,
  PRIMARY KEY (medication_id, time)
);
CREATE INDEX medication_times_due ON medication_times (next_run_at) WHERE next_run_at IS NOT NULL;

CREATE TABLE doses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  medication_id TEXT NOT NULL REFERENCES medications(id) ON DELETE CASCADE,
  scheduled_for INTEGER NOT NULL,
  -- Copied at reminder time so later edits never rewrite history.
  details_enc TEXT NOT NULL,
  allow_skip INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','taken','skipped','missed')),
  reminders_sent INTEGER NOT NULL DEFAULT 0,
  next_action_at INTEGER,
  resolved_at INTEGER,
  resolved_device_id TEXT,
  UNIQUE (medication_id, scheduled_for)
);
CREATE INDEX doses_due ON doses (next_action_at) WHERE next_action_at IS NOT NULL;
CREATE INDEX doses_user ON doses (user_id, scheduled_for);

CREATE TABLE medical_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data_enc TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE medical_access_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewer TEXT NOT NULL,
  reason TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX medical_access_user ON medical_access_log (user_id, at);

CREATE TABLE device_models (
  id TEXT PRIMARY KEY,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  category TEXT NOT NULL,
  platforms TEXT NOT NULL,
  method TEXT NOT NULL,
  capabilities TEXT NOT NULL,
  permissions TEXT NOT NULL,
  compatibility TEXT NOT NULL CHECK (compatibility IN ('full','partial','experimental','none')),
  limitations TEXT NOT NULL,
  testing TEXT NOT NULL
);

CREATE TABLE health_devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL REFERENCES device_models(id),
  name TEXT NOT NULL,
  hardware_id TEXT,
  connected INTEGER,
  battery INTEGER,
  last_sync_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, hardware_id)
);

-- Unified event log. The id comes from the sender, which makes retries harmless.
CREATE TABLE events (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  type TEXT NOT NULL,
  source TEXT NOT NULL,
  ref_id TEXT,
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'processed',
  detail TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, id)
);
CREATE INDEX events_recent ON events (user_id, received_at);
CREATE INDEX events_type ON events (type, received_at);

CREATE TABLE measurements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES health_devices(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  type TEXT NOT NULL,
  reading_enc TEXT NOT NULL,
  measured_at INTEGER NOT NULL,
  device_reported_time INTEGER NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX measurements_user ON measurements (user_id, measured_at);

-- My Circle. Separate from contacts by design; nothing here can receive an SOS.
CREATE TABLE circle_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  discoverable INTEGER NOT NULL DEFAULT 0,
  -- Rounded to about 11 km before it is stored. The exact position is never kept.
  cell_lat INTEGER, cell_lng INTEGER,
  cell_at INTEGER
);
CREATE INDEX circle_cell ON circle_settings (cell_lat, cell_lng) WHERE discoverable = 1;
CREATE TABLE circle_links (
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','blocked')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (requester_id, addressee_id)
);
CREATE INDEX circle_addressee ON circle_links (addressee_id);

CREATE TABLE support_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  ip TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX audit_at ON audit_log (at);
