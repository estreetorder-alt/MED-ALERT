-- How a kind of device connects: bluetooth, button, sensor, health_connect, oura, google_health, withings, link, mirror.
ALTER TABLE device_models ADD COLUMN routes TEXT NOT NULL DEFAULT '[]';

-- A private address that hubs, pendants, watches and the phone's button service send events to. Only its hash is kept.
ALTER TABLE health_devices ADD COLUMN link_hash TEXT;
CREATE UNIQUE INDEX health_devices_link ON health_devices (link_hash) WHERE link_hash IS NOT NULL;
CREATE INDEX events_source ON events (user_id, source, received_at);

-- A person's account at a device maker. Tokens are encrypted.
CREATE TABLE cloud_accounts (
  device_id TEXT PRIMARY KEY REFERENCES health_devices(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  tokens_enc TEXT NOT NULL,
  -- Null once the maker no longer accepts the tokens and the person has to sign in again.
  next_sync_at INTEGER,
  UNIQUE (user_id, kind)
);
CREATE INDEX cloud_accounts_due ON cloud_accounts (next_sync_at) WHERE next_sync_at IS NOT NULL;

-- One sign-in at a maker's website. confirm_hash and tokens_enc are set when the person comes back from it.
CREATE TABLE cloud_signins (
  state_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  confirm_hash TEXT UNIQUE,
  tokens_enc TEXT,
  expires_at INTEGER NOT NULL
);

-- Nothing here is above Experimental: each connection is built, none has met a real device yet.
UPDATE device_models SET routes = '["bluetooth"]', testing = 'Connection built, awaiting a test on a real device' WHERE id IN ('ble-bp','ble-glucose','ble-oximeter','ble-thermometer','ble-scale','ble-hr');
UPDATE device_models SET platforms = 'Android, Chrome on a computer or Android' WHERE id LIKE 'ble-%';
UPDATE device_models SET compatibility = 'experimental', testing = 'Connection built, awaiting a test on a real device' WHERE compatibility = 'none';

UPDATE device_models SET routes = '["mirror","link"]', method = 'Reminders passed on from the iPhone. SOS through Apple Shortcuts',
  capabilities = '["Check-in reminders","Medication reminders","SOS from the wrist"]',
  limitations = 'SOS from the wrist needs a Shortcut that you set up once. Automatic fall detection needs a native watch app, which needs a paid Apple developer account.' WHERE id = 'apple-watch';
UPDATE device_models SET routes = '["mirror","health_connect"]', method = 'Reminders passed on from the phone. Readings through Health Connect',
  capabilities = '["Check-in reminders","Medication reminders","Answer from the wrist","Heart rate","Oxygen level"]', permissions = 'Notifications, Health Connect',
  limitations = 'Readings arrive after the watch app shares them with Health Connect, not second by second. SOS from the wrist needs a native watch app.' WHERE id = 'wear-os';
UPDATE device_models SET routes = '["health_connect"]', platforms = 'Android', method = 'Health Connect, shared by the Garmin Connect app', permissions = 'Health Connect',
  capabilities = '["Heart rate","Weight"]', limitations = 'Turn on Health Connect in the Garmin Connect app first. A direct connection still needs Garmin to approve a business application.' WHERE id = 'garmin-watch';
UPDATE device_models SET routes = '["google_health","withings"]', method = 'Google Health API or Withings account', permissions = 'Google or Withings account',
  capabilities = '["ECG result","Heart rate"]', limitations = 'ECGs taken on a Fitbit, Pixel Watch or Withings device. We show the result the device gave and never judge it. Withings shares ECGs only on a paid developer plan. Other makers keep ECGs in their own app.' WHERE id = 'ecg';
UPDATE device_models SET routes = '["oura","health_connect"]', capabilities = '["Heart rate","Oxygen level"]', method = 'Oura account, or Health Connect on Android',
  limitations = 'Needs an active Oura membership. Oura allows 10 people until it approves the app.' WHERE id = 'oura';
UPDATE device_models SET routes = '["health_connect"]', capabilities = '["Heart rate","Oxygen level"]',
  limitations = 'Turn on Health Connect in Samsung Health first. The ring has no direct connection for other apps.' WHERE id = 'galaxy-ring';
UPDATE device_models SET routes = '["google_health","health_connect"]', capabilities = '["Heart rate","Oxygen level","Weight","ECG result"]', method = 'Google Health API, or Health Connect on Android',
  limitations = 'Google allows 100 people until the app passes its yearly security assessment.' WHERE id = 'fitbit';
UPDATE device_models SET routes = '["link"]', capabilities = '["SOS","Fall alert","Location","Battery"]', method = 'Private link, from the monitoring service or a Traccar server', permissions = 'None',
  limitations = 'Works with pendants whose service can call a web address, and with GPS pendants supported by Traccar. Pendants locked to one monitoring company cannot be connected.' WHERE id = 'pendant';
UPDATE device_models SET routes = '["button","link"]', platforms = 'Android. Any phone through a home hub', method = 'Bluetooth LE (BTHome, or service 0xFFE0), or a private link', capabilities = '["SOS","Battery"]', permissions = 'Bluetooth, Notifications',
  limitations = 'For Shelly BLU buttons and simple key-finder buttons. The Android phone must be on, near the button and online. Test it every month.' WHERE id = 'ble-button';
UPDATE device_models SET routes = '["sensor","link"]', platforms = 'Android. Any phone through a home hub', method = 'Bluetooth LE (BTHome), or a private link from a home hub', capabilities = '["Movement","Doors","Bed"]', permissions = 'Bluetooth, or none for a hub',
  limitations = 'For Shelly BLU sensors, and for hubs that can call a web address, such as Home Assistant. Movement is only recorded. It never answers a check-in.' WHERE id = 'home-sensors';

INSERT INTO device_models (id, manufacturer, model, category, platforms, method, capabilities, permissions, compatibility, limitations, testing, routes) VALUES
('withings','Withings','Blood pressure monitors, scales, thermometers and watches','medical_monitor','iOS, Android, browser','Withings account','["Blood pressure","Weight","Temperature","Heart rate","Oxygen level","ECG result"]','Withings account','experimental','Readings arrive within about 15 minutes of the device reaching Withings.','Connection built, awaiting a test on a real device','["withings"]'),
('health-connect','Android','Any watch, ring or monitor that shares with Health Connect','fitness_tracker','Android','Health Connect','["Heart rate","Oxygen level","Blood pressure","Blood glucose","Temperature","Weight"]','Health Connect','experimental','The device''s own app must be set to share with Health Connect. Readings arrive about every half hour, or when you open MED ALERT.','Connection built, awaiting a test on a real device','["health_connect"]');
