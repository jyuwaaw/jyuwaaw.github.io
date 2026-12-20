-- One row per UTC day: how many /quadrant model calls were started. No visitor data.
-- Transcription keeps its counts here too, under prefixes. Its per-visitor counts are named by a
-- keyed digest of the day and the network, never an address, and are deleted after their day.
CREATE TABLE IF NOT EXISTS quadrant_daily (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
) WITHOUT ROWID;
