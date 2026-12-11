CREATE TABLE IF NOT EXISTS console_accounting_actions (
  id uuid PRIMARY KEY,
  client_id text NOT NULL REFERENCES console_clients(id),
  author_id text REFERENCES "user"(id) ON DELETE SET NULL,
  author_name text NOT NULL,
  comment_id uuid REFERENCES console_report_comments(id) ON DELETE SET NULL,
  source_period text NOT NULL,
  effective_period text NOT NULL,
  source_key text NOT NULL,
  baseline_version text NOT NULL,
  details jsonb NOT NULL,
  preview jsonb NOT NULL,
  status text NOT NULL DEFAULT 'awaiting_approval' CHECK (status IN ('awaiting_approval','rejected','approved','processing','published','failed')),
  approver_id text REFERENCES "user"(id) ON DELETE SET NULL,
  approver_name text,
  decision_at timestamptz,
  decision_reason text,
  failure text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS console_accounting_actions_client_date ON console_accounting_actions(client_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS console_accounting_actions_source ON console_accounting_actions(client_id,source_key,status);

CREATE TABLE IF NOT EXISTS console_accounting_revisions (
  id uuid PRIMARY KEY,
  client_id text NOT NULL REFERENCES console_clients(id),
  parent_id uuid REFERENCES console_accounting_revisions(id),
  version text NOT NULL,
  baseline_version text NOT NULL,
  action_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK(status IN ('baseline','approved','processing','published','failed')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX IF NOT EXISTS console_accounting_revisions_client_date ON console_accounting_revisions(client_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS console_accounting_state (
  client_id text PRIMARY KEY REFERENCES console_clients(id),
  baseline_id uuid NOT NULL REFERENCES console_accounting_revisions(id),
  published_id uuid NOT NULL REFERENCES console_accounting_revisions(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS console_accounting_revision_assets (
  revision_id uuid NOT NULL REFERENCES console_accounting_revisions(id),
  name text NOT NULL,
  content_type text NOT NULL,
  ciphertext bytea NOT NULL,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(revision_id,name)
);
