CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  report_date TEXT NOT NULL,
  farm INTEGER NOT NULL CHECK (farm IN (1,2,3)),
  data_json TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  status TEXT NOT NULL CHECK (status IN ('pending','rejected','syncing','sync_failed','approved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  last_event_id TEXT NOT NULL,
  decision_note TEXT NOT NULL DEFAULT '',
  sync_id TEXT,
  sync_target TEXT,
  lock_until INTEGER NOT NULL DEFAULT 0,
  sheet_location TEXT,
  sync_error TEXT,
  UNIQUE(report_date, farm)
);
CREATE INDEX IF NOT EXISTS reports_recent ON reports(report_date DESC);
CREATE INDEX IF NOT EXISTS reports_status ON reports(status, report_date);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id),
  action TEXT NOT NULL,
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  data_json TEXT NOT NULL,
  decision_note TEXT NOT NULL DEFAULT '',
  delivery TEXT NOT NULL DEFAULT 'queued' CHECK (delivery IN ('queued','sending','sent','failed','unknown','not_configured')),
  delivery_detail TEXT,
  delivery_at TEXT
);
CREATE INDEX IF NOT EXISTS events_report ON events(report_id,at);
CREATE INDEX IF NOT EXISTS events_latest ON events(at DESC);
