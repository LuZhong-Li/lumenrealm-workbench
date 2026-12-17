-- v0.3: 剧本存储与版本、数据复盘、提示词模板

CREATE TABLE IF NOT EXISTS scripts (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id      TEXT REFERENCES episodes(id) ON DELETE SET NULL,
  title           TEXT NOT NULL DEFAULT '',
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scripts_project ON scripts(project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_scripts_episode ON scripts(episode_id);

CREATE TABLE IF NOT EXISTS script_versions (
  id          TEXT PRIMARY KEY,
  script_id   TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  content     TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  UNIQUE (script_id, version)
);
CREATE INDEX IF NOT EXISTS idx_script_versions_script ON script_versions(script_id, version DESC);

CREATE TABLE IF NOT EXISTS analytics_records (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id        TEXT REFERENCES episodes(id) ON DELETE SET NULL,
  publish_record_id TEXT REFERENCES publish_records(id) ON DELETE SET NULL,
  platform          TEXT NOT NULL DEFAULT '',
  account_alias     TEXT NOT NULL DEFAULT '',
  stat_date         TEXT NOT NULL,
  plays             INTEGER NOT NULL DEFAULT 0,
  likes             INTEGER NOT NULL DEFAULT 0,
  comments          INTEGER NOT NULL DEFAULT 0,
  shares            INTEGER NOT NULL DEFAULT 0,
  favorites         INTEGER NOT NULL DEFAULT 0,
  new_fans          INTEGER NOT NULL DEFAULT 0,
  note              TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_project_date ON analytics_records(project_id, stat_date);
CREATE INDEX IF NOT EXISTS idx_analytics_platform_account ON analytics_records(platform, account_alias);
CREATE INDEX IF NOT EXISTS idx_analytics_stat_date ON analytics_records(stat_date);

CREATE TABLE IF NOT EXISTS prompt_templates (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL,
  name           TEXT NOT NULL,
  body           TEXT NOT NULL DEFAULT '',
  variables_json TEXT NOT NULL DEFAULT '[]',
  builtin        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prompt_templates_kind ON prompt_templates(kind, updated_at DESC);
