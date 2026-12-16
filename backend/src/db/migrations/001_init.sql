-- Lumenrealm 工作台 一期初始表结构
-- 约定：
--   * 主键为带前缀的字符串 ID（prj_ / ep_ / shot_ / chr_ / node_ / edge_ / gen_ / take_ / asset_ ...）
--   * 时间统一为 ISO-8601 UTC 字符串
--   * 自由结构写入 *_json 字段
--   * 素材文件本体放在 data/assets/ 下按内容哈希寻址，assets 表只存元数据

CREATE TABLE assets (
  id            TEXT PRIMARY KEY,
  sha256        TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('image','video','audio','subtitle','other')),
  mime_type     TEXT NOT NULL,
  ext           TEXT NOT NULL,
  byte_size     INTEGER NOT NULL,
  width         INTEGER,
  height        INTEGER,
  duration_ms   INTEGER,
  storage_path  TEXT NOT NULL,                       -- 相对 dataDir，如 assets/ab/ab12.../abcd...png
  original_name TEXT,
  source        TEXT NOT NULL DEFAULT 'upload' CHECK (source IN ('upload','generation','export','import')),
  created_at    TEXT NOT NULL
);

CREATE TABLE asset_tags (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  tag      TEXT NOT NULL,
  PRIMARY KEY (asset_id, tag)
);

CREATE TABLE projects (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  aspect_ratio  TEXT NOT NULL DEFAULT '16:9',
  width         INTEGER NOT NULL DEFAULT 1920,
  height        INTEGER NOT NULL DEFAULT 1080,
  fps           INTEGER NOT NULL DEFAULT 24,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  archived_at   TEXT
);

CREATE TABLE episodes (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  synopsis    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_episodes_project ON episodes(project_id, order_index);

-- 角色卡：跨镜头保持外观/声音一致
CREATE TABLE characters (
  id                TEXT PRIMARY KEY,
  project_id        TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  role              TEXT NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  appearance_prompt TEXT NOT NULL DEFAULT '',
  voice_provider    TEXT,
  voice_id          TEXT,
  voice_params_json TEXT NOT NULL DEFAULT '{}',
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX idx_characters_project ON characters(project_id);

CREATE TABLE character_assets (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  asset_id     TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'reference' CHECK (role IN ('reference','portrait','turnaround')),
  PRIMARY KEY (character_id, asset_id, role)
);

CREATE TABLE shots (
  id              TEXT PRIMARY KEY,
  episode_id      TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  title           TEXT NOT NULL DEFAULT '',
  order_index     INTEGER NOT NULL DEFAULT 0,
  script_text     TEXT NOT NULL DEFAULT '',          -- 剧本/画面描述
  prompt          TEXT NOT NULL DEFAULT '',          -- 画面提示词
  negative_prompt TEXT NOT NULL DEFAULT '',
  dialogue        TEXT NOT NULL DEFAULT '',          -- 台词/旁白（TTS 输入）
  subtitle_text   TEXT NOT NULL DEFAULT '',          -- 字幕；空则合成时回落到 dialogue
  duration_ms     INTEGER NOT NULL DEFAULT 5000,
  notes           TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX idx_shots_episode ON shots(episode_id, order_index);

CREATE TABLE shot_characters (
  shot_id      TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  PRIMARY KEY (shot_id, character_id)
);

-- 画布节点即任务：输入、模型、参数都在 data_json；产物版本在 takes
CREATE TABLE canvas_nodes (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('character','prompt','image','video','tts')),
  title           TEXT NOT NULL DEFAULT '',
  position_x      REAL NOT NULL DEFAULT 0,
  position_y      REAL NOT NULL DEFAULT 0,
  data_json       TEXT NOT NULL DEFAULT '{}',
  ref_id          TEXT,                              -- character 节点 -> characters.id
  shot_id         TEXT REFERENCES shots(id) ON DELETE SET NULL,
  current_take_id TEXT,                              -- -> takes.id，由应用层维护（避免与 takes 循环建表）
  dirty           INTEGER NOT NULL DEFAULT 0 CHECK (dirty IN (0,1)),
  dirty_reason    TEXT,
  dirty_at        TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX idx_canvas_nodes_project ON canvas_nodes(project_id);
CREATE INDEX idx_canvas_nodes_shot ON canvas_nodes(shot_id);

CREATE TABLE canvas_edges (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_node_id   TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
  source_handle    TEXT NOT NULL DEFAULT 'out',
  target_node_id   TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
  target_handle    TEXT NOT NULL DEFAULT 'in',
  created_at       TEXT NOT NULL,
  UNIQUE (source_node_id, source_handle, target_node_id, target_handle),
  CHECK (source_node_id <> target_node_id)
);
CREATE INDEX idx_canvas_edges_project ON canvas_edges(project_id);

-- 生成记录：每次调用 API 一行，是镜头可复现与费用统计的依据
CREATE TABLE generations (
  id                  TEXT PRIMARY KEY,
  project_id          TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id             TEXT REFERENCES canvas_nodes(id) ON DELETE SET NULL,
  shot_id             TEXT REFERENCES shots(id) ON DELETE SET NULL,
  kind                TEXT NOT NULL CHECK (kind IN ('image','video','tts')),
  provider_id         TEXT NOT NULL,
  model_id            TEXT NOT NULL,
  prompt              TEXT NOT NULL DEFAULT '',
  negative_prompt     TEXT NOT NULL DEFAULT '',
  params_json         TEXT NOT NULL DEFAULT '{}',    -- 完整请求参数（分辨率/时长/voice/speed/...）
  inputs_json         TEXT NOT NULL DEFAULT '{}',    -- 解析出的上游快照：文本来源、参考素材 take/asset id
  seed                INTEGER,                       -- 请求的 seed；NULL = 随机
  seed_used           TEXT,                          -- 服务端实际使用的 seed（若返回）
  status              TEXT NOT NULL DEFAULT 'queued'
                      CHECK (status IN ('queued','running','succeeded','failed','canceled')),
  progress_json       TEXT,
  error_code          TEXT,
  error_message       TEXT,
  provider_request_id TEXT,
  cost_amount         REAL NOT NULL DEFAULT 0,
  cost_currency       TEXT NOT NULL DEFAULT 'CNY',
  cost_note           TEXT,
  retry_of            TEXT REFERENCES generations(id) ON DELETE SET NULL,
  queued_at           TEXT NOT NULL,
  started_at          TEXT,
  finished_at         TEXT,
  created_at          TEXT NOT NULL
);
CREATE INDEX idx_generations_project_created ON generations(project_id, created_at);
CREATE INDEX idx_generations_node ON generations(node_id, created_at);
CREATE INDEX idx_generations_status ON generations(status, queued_at);

-- 产物版本：同一节点每次成功生成追加一条，不覆盖
CREATE TABLE takes (
  id            TEXT PRIMARY KEY,
  generation_id TEXT NOT NULL REFERENCES generations(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id       TEXT REFERENCES canvas_nodes(id) ON DELETE SET NULL,
  shot_id       TEXT REFERENCES shots(id) ON DELETE SET NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('image','video','audio','subtitle')),
  asset_id      TEXT REFERENCES assets(id) ON DELETE SET NULL,
  text_content  TEXT,                                -- 字幕 take 的 SRT 文本等
  label         TEXT NOT NULL DEFAULT '',
  version       INTEGER NOT NULL DEFAULT 1,          -- 同一节点同类型的递增版本号
  meta_json     TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_takes_node ON takes(node_id, kind, version);
CREATE INDEX idx_takes_shot ON takes(shot_id, kind);
CREATE INDEX idx_takes_project ON takes(project_id);

-- 镜头当前选用的 Take（每个角色一份）
CREATE TABLE shot_takes (
  shot_id    TEXT NOT NULL REFERENCES shots(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('image','video','audio','subtitle')),
  take_id    TEXT NOT NULL REFERENCES takes(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (shot_id, role)
);

-- 时间线合成
CREATE TABLE compositions (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id  TEXT REFERENCES episodes(id) ON DELETE SET NULL,
  name        TEXT NOT NULL DEFAULT '主时间线',
  data_json   TEXT NOT NULL DEFAULT '{"clips":[]}',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_compositions_project ON compositions(project_id);

CREATE TABLE exports (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  composition_id TEXT REFERENCES compositions(id) ON DELETE SET NULL,
  target         TEXT NOT NULL CHECK (target IN ('mp4','jianying_draft')),
  status         TEXT NOT NULL DEFAULT 'queued'
                 CHECK (status IN ('queued','running','succeeded','failed','canceled')),
  params_json    TEXT NOT NULL DEFAULT '{}',
  output_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  output_path    TEXT,
  log            TEXT NOT NULL DEFAULT '',
  error_message  TEXT,
  queued_at      TEXT NOT NULL,
  started_at     TEXT,
  finished_at    TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX idx_exports_project ON exports(project_id, created_at);

-- 发布记录（二期半自动发布使用，一期仅保留数据结构）
CREATE TABLE publish_records (
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  episode_id     TEXT REFERENCES episodes(id) ON DELETE SET NULL,
  platform       TEXT NOT NULL,
  account_alias  TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  tags_json      TEXT NOT NULL DEFAULT '[]',
  video_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  export_id      TEXT REFERENCES exports(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft','package_ready','awaiting_confirm','published','failed','canceled')),
  package_path   TEXT,
  external_url   TEXT,
  scheduled_at   TEXT,
  published_at   TEXT,
  error_message  TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

-- Provider 配置（不含密钥；密钥见 data/secrets.json 或环境变量）
CREATE TABLE provider_configs (
  provider_id  TEXT PRIMARY KEY,
  enabled      INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  base_url     TEXT,
  models_json  TEXT NOT NULL DEFAULT '{}',           -- 覆盖/追加的模型列表 {"image":[{"id":"..","label":".."}]}
  extra_json   TEXT NOT NULL DEFAULT '{}',
  updated_at   TEXT NOT NULL
);

CREATE TABLE app_settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
