-- One row per scheduled (cron) invocation, including skipped and failed runs,
-- so operators can see in the app that the daily digest actually ran. Rows are
-- operational metadata only: no secrets, recipients or message content. The
-- worker prunes rows older than ~90 days on every run.
CREATE TABLE scheduled_runs (
  id INTEGER PRIMARY KEY,
  job TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'skipped', 'error')),
  reason TEXT,
  orgs INTEGER NOT NULL DEFAULT 0,
  queued INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX scheduled_runs_job_started ON scheduled_runs(job, started_at DESC);
