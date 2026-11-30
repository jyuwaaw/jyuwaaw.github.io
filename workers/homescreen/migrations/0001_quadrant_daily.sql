-- One row per UTC day: how many /quadrant model calls were started. No visitor data.
CREATE TABLE IF NOT EXISTS quadrant_daily (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
) WITHOUT ROWID;
