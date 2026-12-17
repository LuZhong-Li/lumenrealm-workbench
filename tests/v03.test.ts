import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestEnv } from './helpers.ts';

test('v0.3: scripts/breakdown + analytics + prompt templates + dirty marking', async (t) => {
  const { app, ctx, cleanup } = await createTestEnv('v03');
  const { db } = ctx;
  t.after(cleanup);

  const project = (await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'V03项目', aspectRatio: '16:9' } as any })).json();
  const ep = (await app.inject({ method: 'POST', url: `/api/projects/${project.id}/episodes`, payload: { title: '第1集' } as any })).json();
  const shot = (await app.inject({ method: 'POST', url: `/api/episodes/${ep.id}/shots`, payload: { title: '镜头1', prompt: 'old prompt' } as any })).json();
  const nodeRes = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/canvas/nodes`, payload: { kind: 'image', title: '镜头1图', shotId: shot.id, data: { prompt: 'old' } } as any });
  assert.equal(nodeRes.statusCode, 201);
  const node = nodeRes.json();

  const scriptRes = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/scripts`, payload: { title: '主剧本', episodeId: ep.id, content: '场景1\n第一句台词\n\n场景2\n第二句台词' } as any });
  assert.equal(scriptRes.statusCode, 201);
  const script = scriptRes.json();
  assert.equal(script.currentVersion, 1);

  const verRes = await app.inject({ method: 'POST', url: `/api/scripts/${script.id}/versions`, payload: { content: '场景1改\n新一句', note: 'v2' } as any });
  assert.equal(verRes.statusCode, 201);

  const canvasAfterVersion = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/canvas` })).json();
  const n1 = canvasAfterVersion.nodes.find((n:any)=>n.id===node.id);
  assert.equal(n1.dirty, true);

  const breakdown = await app.inject({ method: 'POST', url: `/api/scripts/${script.id}/breakdown`, payload: { autoImport: true } as any });
  assert.equal(breakdown.statusCode, 200);
  const b = breakdown.json();
  assert.equal(b.scriptId, script.id);
  assert.ok(Array.isArray(b.shots));
  assert.ok(b.shots.length >= 1);

  const canvasAfterBreakdown = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/canvas` })).json();
  const n2 = canvasAfterBreakdown.nodes.find((n:any)=>n.id===node.id);
  assert.equal(n2.dirty, true);

  const list = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}/scripts` })).json();
  assert.equal(list.items.length, 1);

  const templates = (await app.inject({ method: 'GET', url: '/api/prompt-templates' })).json();
  assert.ok(Array.isArray(templates.items));

  const a1 = await app.inject({ method: 'POST', url: '/api/analytics', payload: { projectId: project.id, platform: 'bilibili', accountAlias: 'main', statDate: '2026-05-01', plays: 100, likes: 10, comments: 2, shares: 1, favorites: 3, newFans: 4 } as any });
  assert.equal(a1.statusCode, 201);
  const a2 = await app.inject({ method: 'POST', url: '/api/analytics', payload: { projectId: project.id, platform: 'bilibili', accountAlias: 'main', statDate: '2026-05-02', plays: 50, likes: 5, comments: 1, shares: 0, favorites: 1, newFans: 2 } as any });
  assert.equal(a2.statusCode, 201);
  const agg = (await app.inject({ method: 'GET', url: `/api/analytics/aggregate?projectId=${project.id}` })).json();
  assert.equal(agg.items.length, 1);
  assert.equal(agg.items[0].totalPlays, 150);

  const { callTool } = await import('../backend/src/mcp/tools.ts');
  const toolsOut = await callTool(ctx as any, 'scripts.get', { scriptId: script.id }) as any;
  assert.equal(toolsOut.id, script.id);
});
