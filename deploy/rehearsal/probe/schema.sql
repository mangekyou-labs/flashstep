CREATE TABLE IF NOT EXISTS probe_jobs (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
);
CREATE UNIQUE INDEX IF NOT EXISTS probe_slot ON probe_jobs(status) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS probe_tasks (
  job TEXT NOT NULL REFERENCES probe_jobs(id),
  host TEXT NOT NULL,
  round INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  elapsed_ms INTEGER,
  report TEXT,
  PRIMARY KEY(job, host, round)
);
