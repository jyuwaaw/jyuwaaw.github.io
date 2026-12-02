-- One finished /topic chart per topic (lower-cased), so a repeated topic skips the model.
CREATE TABLE IF NOT EXISTS topic_cache (
  topic TEXT PRIMARY KEY,
  result TEXT NOT NULL,
  created TEXT NOT NULL
) WITHOUT ROWID;
