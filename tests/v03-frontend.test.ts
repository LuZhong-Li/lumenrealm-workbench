import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv, api } from './helpers.ts';

test('v0.3 frontend: 剧本 CRUD + 拆镜头 autoImport', async (t) => {
  const { app, cleanup } = await createTestEnv('v03-frontend');
  t.after(cleanup);

  // 建项目
  const proj = await api(app, 'POST', '/api/projects', { name: '测试项目', aspectRatio: '16:9', width: 1920, height: 1080, fps: 24 });
  assert.equal(proj.status, 201);
  const projectId = proj.body.id;

  // 建剧本
  const scr = await api(app, 'POST', `/api/projects/${projectId}/scripts`, { title: '测试剧本', content: '场景1\n\n场景2' });
  assert.equal(scr.status, 201);
  const scriptId = scr.body.id;
  assert.equal(scr.body.currentVersion, 1);

  // 追加版本
  const ver = await api(app, 'POST', `/api/scripts/${scriptId}/versions`, { content: '场景1改\n\n场景2改', note: 'v2' });
  assert.equal(ver.status, 201);
  assert.equal(ver.body.version, 2);

  // 拆镜头 autoImport=true
  const bd = await api(app, 'POST', `/api/scripts/${scriptId}/breakdown`, { autoImport: true });
  assert.equal(bd.status, 200);
  assert.ok(Array.isArray(bd.body.shots));
  assert.ok(bd.body.shots.length >= 1);

  // 验证 shots 已入库
  const projAfter = await api(app, 'GET', `/api/projects/${projectId}`);
  const episodes = projAfter.body.episodes ?? [];
  const totalShots = episodes.reduce((n: number, e: any) => n + (e.shots?.length ?? 0), 0);
  assert.ok(totalShots > 0);
});

test('v0.3 frontend: 指标 CRUD + 过滤 + 聚合', async (t) => {
  const { app, cleanup } = await createTestEnv('v03-analytics');
  t.after(cleanup);

  const proj = await api(app, 'POST', '/api/projects', { name: '指标项目', aspectRatio: '16:9', width: 1920, height: 1080, fps: 24 });
  assert.equal(proj.status, 201);
  const projectId = proj.body.id;

  const today = new Date().toISOString().slice(0, 10);

  // 录入
  const a1 = await api(app, 'POST', '/api/analytics', { projectId, platform: 'douyin', accountAlias: '主号', statDate: today, plays: 1000, likes: 80, comments: 12, shares: 6, favorites: 4, newFans: 3 });
  assert.equal(a1.status, 201);
  const anaId = a1.body.id;

  await api(app, 'POST', '/api/analytics', { projectId, platform: 'douyin', accountAlias: '主号', statDate: today, plays: 500, likes: 40, comments: 6, shares: 3, favorites: 2, newFans: 1 });
  await api(app, 'POST', '/api/analytics', { projectId, platform: 'bilibili', accountAlias: 'B站号', statDate: today, plays: 200, likes: 20, comments: 4, shares: 1, favorites: 5, newFans: 0 });

  // 列表
  const list = await api(app, 'GET', `/api/analytics?projectId=${projectId}`);
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 3);

  // 过滤
  const filter = await api(app, 'GET', `/api/analytics?projectId=${projectId}&platform=douyin`);
  assert.equal(filter.body.items.length, 2);

  // 聚合
  const agg = await api(app, 'GET', `/api/analytics/aggregate?projectId=${projectId}`);
  assert.equal(agg.status, 200);
  assert.equal(agg.body.items.length, 2);
  const dy = agg.body.items.find((x: any) => x.platform === 'douyin');
  assert.ok(dy);
  assert.equal(dy.totalPlays, 1500);
  assert.equal(dy.totalLikes, 120);
  assert.equal(dy.recordCount, 2);
  assert.equal(dy.projectName, '指标项目');
  assert.ok(Math.abs(dy.engagementRate - (120 + 18 + 9 + 6) / 1500) < 1e-6);

  // 更新
  const patch = await api(app, 'PATCH', `/api/analytics/${anaId}`, { plays: 1100, note: '更新' });
  assert.equal(patch.status, 200);
  assert.equal(patch.body.plays, 1100);
  assert.equal(patch.body.note, '更新');

  // 删除
  const del = await api(app, 'DELETE', `/api/analytics/${anaId}`);
  assert.equal(del.status, 204);
});

test('v0.3 frontend: 提示词模板', async (t) => {
  const { app, cleanup } = await createTestEnv('v03-templates');
  t.after(cleanup);

  const list = await api(app, 'GET', '/api/prompt-templates');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.items));

  const custom = await api(app, 'POST', '/api/prompt-templates', { kind: 'custom', name: '我的模板', body: '你好 {{name}}', variables: [{ name: 'name', label: '名字', required: true }] });
  assert.equal(custom.status, 201);
  assert.equal(custom.body.builtin, false);

  const builtin = list.body.items.find((t: any) => t.builtin);
  if (builtin) {
    const tryPatch = await api(app, 'PATCH', `/api/prompt-templates/${builtin.id}`, { name: 'x' });
    assert.equal(tryPatch.status, 403);
  }
});
