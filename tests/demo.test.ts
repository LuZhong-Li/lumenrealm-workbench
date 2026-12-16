import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, createTestEnv } from './helpers.ts';

test('一键示例项目：零配置用 Mock 跑通全流程并导出 MP4 成片，且可删除', async (t) => {
  const env = await createTestEnv('demo');
  t.after(() => env.cleanup());
  const { app } = env;

  let r = await api(app, 'POST', '/api/demo-projects', { autoRun: true });
  assert.equal(r.status, 201, `创建示例项目失败：${JSON.stringify(r.body)}`);
  const demo = r.body;
  assert.equal(demo.project.name, '示例 · 霓虹夜行');
  assert.equal(demo.project.settings.demo, true);
  assert.equal(demo.exportStatus, 'succeeded', `示例成片导出失败：${demo.exportError ?? '(无错误信息)'}`);
  assert.equal(demo.exportError, null);
  assert.ok(demo.exportId);
  assert.equal(demo.steps.length, 7, '6 个生成步骤 + 1 个导出步骤');
  for (const step of demo.steps) assert.equal(step.status, 'succeeded', `步骤「${step.name}」未成功：${step.message ?? ''}`);

  const projectId = demo.project.id;
  r = await api(app, 'GET', `/api/projects/${projectId}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.episodes.length, 1);
  assert.equal(r.body.episodes[0].shots.length, 2);
  assert.equal(r.body.characters.length, 1);
  assert.equal(r.body.characters[0].voiceId, 'mock-female');
  assert.equal(r.body.compositions.length, 1);
  assert.equal(r.body.compositions[0].data.clips.length, 2);

  // 画布：角色 + 提示词 + 每个镜头 3 个生成节点 = 8 节点；每个生成节点都有 1 个产物版本且不脏
  r = await api(app, 'GET', `/api/projects/${projectId}/canvas`);
  assert.equal(r.status, 200);
  assert.equal(r.body.nodes.length, 8);
  assert.equal(r.body.edges.length, 8);
  for (const node of r.body.nodes) {
    if (node.kind === 'image' || node.kind === 'video' || node.kind === 'tts') {
      assert.ok(node.currentTakeId, `${node.title} 应有当前产物`);
      assert.equal(node.takes.length, 1);
      assert.equal(node.dirty, false);
    }
  }

  // 生成记录全部成功，Provider 为 mock、费用为 0
  r = await api(app, 'GET', `/api/generations?projectId=${projectId}&limit=50`);
  assert.equal(r.body.items.length, 6);
  for (const g of r.body.items) {
    assert.equal(g.status, 'succeeded');
    assert.equal(g.providerId, 'mock');
    assert.equal(g.costAmount, 0);
  }

  // 导出的 MP4 已入库素材库、可播放
  r = await api(app, 'GET', `/api/exports?projectId=${projectId}`);
  assert.equal(r.body.items.length, 1);
  const job = r.body.items[0];
  assert.equal(job.target, 'mp4');
  assert.equal(job.status, 'succeeded');
  assert.ok(job.outputAssetId);
  assert.ok(job.outputPath && job.outputPath.endsWith('.mp4'));
  const fileRes = await app.inject({ method: 'GET', url: `/api/assets/${job.outputAssetId}/file` });
  assert.equal(fileRes.statusCode, 200);
  assert.match(String(fileRes.headers['content-type']), /^video\/mp4/);
  assert.ok(fileRes.rawPayload.length > 1000, '成片应非空');

  // 可直接基于导出的成片创建发布记录
  r = await api(app, 'POST', `/api/projects/${projectId}/publish-records`, {
    platform: 'generic',
    title: '雨夜霓虹 · 示例成片',
    description: '一键示例项目生成的成片',
    tags: ['示例', '雨夜'],
    exportId: job.id,
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'draft');

  // 示例项目容易删除（发布包与数据级联清理）
  r = await api(app, 'DELETE', `/api/projects/${projectId}`);
  assert.equal(r.status, 200);
  r = await api(app, 'GET', '/api/projects');
  assert.equal(r.body.items.length, 0);
});

test('一键示例项目：autoRun=false 只创建骨架（节点、连线、时间线），不生成不导出', async (t) => {
  const env = await createTestEnv('demo-draft');
  t.after(() => env.cleanup());
  const { app } = env;

  let r = await api(app, 'POST', '/api/demo-projects', { autoRun: false });
  assert.equal(r.status, 201);
  const demo = r.body;
  assert.equal(demo.exportId, null);
  assert.equal(demo.exportStatus, null);
  assert.deepEqual(demo.steps, []);

  r = await api(app, 'GET', `/api/projects/${demo.project.id}/canvas`);
  assert.equal(r.body.nodes.length, 8);
  assert.equal(r.body.edges.length, 8);
  r = await api(app, 'GET', `/api/generations?projectId=${demo.project.id}`);
  assert.equal(r.body.items.length, 0);
  r = await api(app, 'GET', `/api/exports?projectId=${demo.project.id}`);
  assert.equal(r.body.items.length, 0);
  r = await api(app, 'GET', `/api/projects/${demo.project.id}`);
  assert.equal(r.body.compositions.length, 1);
  assert.equal(r.body.compositions[0].data.clips.length, 2);
});
