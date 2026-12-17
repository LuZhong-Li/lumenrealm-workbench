import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentSchemaVersion, migrate, openDatabase } from '../backend/src/db/connection.ts';

function freshDb() {
  const db = openDatabase(':memory:');
  migrate(db);
  return db;
}

const NOW = '2026-01-01T00:00:00.000Z';

test('迁移：初始表结构全部创建，且只应用一次', () => {
  const db = openDatabase(':memory:');
  assert.deepEqual(migrate(db), [1, 2, 3]);
  assert.deepEqual(migrate(db), []);
  assert.equal(currentSchemaVersion(db), 3);

  const publishCols = (db.prepare('PRAGMA table_info(publish_records)').all() as Array<{ name: string }>).map((c) => c.name);
  assert.ok(publishCols.includes('cover_asset_id'), '002 迁移应添加 cover_asset_id');
  assert.ok(publishCols.includes('warnings_json'), '002 迁移应添加 warnings_json');

  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
  for (const expected of [
    'projects', 'episodes', 'characters', 'character_assets', 'shots', 'shot_characters',
    'assets', 'asset_tags', 'canvas_nodes', 'canvas_edges', 'generations', 'takes', 'shot_takes',
    'compositions', 'exports', 'publish_records', 'provider_configs', 'app_settings', 'schema_migrations',
  ]) {
    assert.ok(tables.includes(expected), `缺少表 ${expected}`);
  }
  db.close();
});

test('外键级联：删除项目清理集/镜头/画布/生成记录，但保留素材', () => {
  const db = freshDb();
  db.prepare("INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'P', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO episodes (id, project_id, title, created_at, updated_at) VALUES ('e1', 'p1', 'E', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO shots (id, episode_id, created_at, updated_at) VALUES ('s1', 'e1', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO assets (id, sha256, kind, mime_type, ext, byte_size, storage_path, created_at) VALUES ('a1', 'sha1', 'image', 'image/png', 'png', 1, 'assets/x.png', ?)").run(NOW);
  db.prepare("INSERT INTO canvas_nodes (id, project_id, kind, created_at, updated_at) VALUES ('n1', 'p1', 'image', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO canvas_nodes (id, project_id, kind, created_at, updated_at) VALUES ('n2', 'p1', 'video', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, created_at) VALUES ('ed1', 'p1', 'n1', 'n2', ?)").run(NOW);
  db.prepare("INSERT INTO generations (id, project_id, node_id, kind, provider_id, model_id, queued_at, created_at) VALUES ('g1', 'p1', 'n1', 'image', 'mock', 'm', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO takes (id, generation_id, project_id, node_id, kind, asset_id, created_at) VALUES ('t1', 'g1', 'p1', 'n1', 'image', 'a1', ?)").run(NOW);
  db.prepare("UPDATE canvas_nodes SET current_take_id = 't1' WHERE id = 'n1'").run();

  db.prepare("DELETE FROM projects WHERE id = 'p1'").run();
  for (const table of ['episodes', 'shots', 'canvas_nodes', 'canvas_edges', 'generations', 'takes']) {
    const count = (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
    assert.equal(count, 0, `${table} 应被级联清理`);
  }
  assert.equal((db.prepare('SELECT COUNT(*) AS c FROM assets').get() as { c: number }).c, 1, '素材库是全局资源，不随项目删除');
  db.close();
});

test('CHECK 约束拒绝非法枚举值', () => {
  const db = freshDb();
  db.prepare("INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'P', ?, ?)").run(NOW, NOW);
  assert.throws(() =>
    db.prepare("INSERT INTO canvas_nodes (id, project_id, kind, created_at, updated_at) VALUES ('n1', 'p1', 'audio', ?, ?)").run(NOW, NOW),
  );
  assert.throws(() =>
    db.prepare("INSERT INTO generations (id, project_id, kind, provider_id, model_id, status, queued_at, created_at) VALUES ('g1', 'p1', 'image', 'mock', 'm', 'done', ?, ?)").run(NOW, NOW),
  );
  assert.throws(() =>
    db.prepare("INSERT INTO shots (id, episode_id, created_at, updated_at) VALUES ('s1', 'missing', ?, ?)").run(NOW, NOW),
  );
  db.close();
});

test('assets.sha256 唯一约束', () => {
  const db = freshDb();
  const ins = db.prepare("INSERT INTO assets (id, sha256, kind, mime_type, ext, byte_size, storage_path, created_at) VALUES (?, 'samehash', 'image', 'image/png', 'png', 1, 'assets/x.png', ?)");
  ins.run('a1', NOW);
  assert.throws(() => ins.run('a2', NOW));
  db.close();
});

test('连线：外键要求节点存在、不允许自环、同一四元组唯一', () => {
  const db = freshDb();
  db.prepare("INSERT INTO projects (id, name, created_at, updated_at) VALUES ('p1', 'P', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO canvas_nodes (id, project_id, kind, created_at, updated_at) VALUES ('n1', 'p1', 'prompt', ?, ?)").run(NOW, NOW);
  db.prepare("INSERT INTO canvas_nodes (id, project_id, kind, created_at, updated_at) VALUES ('n2', 'p1', 'image', ?, ?)").run(NOW, NOW);
  assert.throws(() => db.prepare("INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, created_at) VALUES ('e1', 'p1', 'n1', 'ghost', ?)").run(NOW));
  assert.throws(() => db.prepare("INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, created_at) VALUES ('e2', 'p1', 'n1', 'n1', ?)").run(NOW));
  db.prepare("INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, created_at) VALUES ('e3', 'p1', 'n1', 'n2', ?)").run(NOW);
  assert.throws(() => db.prepare("INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, created_at) VALUES ('e4', 'p1', 'n1', 'n2', ?)").run(NOW));
  db.close();
});
