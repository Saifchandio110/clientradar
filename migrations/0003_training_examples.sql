CREATE TABLE IF NOT EXISTS training_examples (
  uri TEXT PRIMARY KEY,
  reply_text TEXT NOT NULL,
  created_at TEXT,
  parent_uri TEXT,
  parent_text TEXT,
  parent_author_handle TEXT,
  root_uri TEXT,
  root_text TEXT,
  root_author_handle TEXT,
  collected_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_training_examples_created ON training_examples(created_at);
