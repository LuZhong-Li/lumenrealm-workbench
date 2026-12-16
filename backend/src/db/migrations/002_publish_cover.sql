-- 发布流程增强：封面素材引用与打包警告
-- cover_asset_id：用户为发布包选择的封面素材（可空，空时生成发布包会尝试从成片抽帧）
-- warnings_json：最近一次生成发布包时的警告列表（例如封面缺失）
ALTER TABLE publish_records ADD COLUMN cover_asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL;
ALTER TABLE publish_records ADD COLUMN warnings_json TEXT NOT NULL DEFAULT '[]';
