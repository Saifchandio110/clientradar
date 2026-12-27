ALTER TABLE training_examples ADD COLUMN source_handle TEXT;
CREATE INDEX IF NOT EXISTS idx_training_examples_source ON training_examples(source_handle);
