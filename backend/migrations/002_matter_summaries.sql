CREATE TABLE matter_summaries (
    matter_id uuid PRIMARY KEY REFERENCES matters(id) ON DELETE CASCADE,
    summary text NOT NULL CHECK (length(summary) BETWEEN 1 AND 12000),
    context_hash text NOT NULL,
    generated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
