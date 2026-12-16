import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, createTestEnv, type TestEnv } from './helpers.ts';
import { encodePngRgb } from '../providers/src/mock/png.ts';

async function upload(env: TestEnv, filename: string, mimeType: string | undefined, bytes: Uint8Array) {
  return api(env.app, 'POST', '/api/assets/upload', { filename, mimeType, dataBase64: Buffer.from(bytes).toString('base64') });
}

async function baseProject(env: TestEnv, name = '回归测试') {
  const { app } = env;
  const project = (await api(app, 'POST', '/api/projects', { name })).body;
  const episode = (await api(app, 'POST', `/api/projects/${project.id}/episodes`, { title: '第一集' })).body;
  return { project, episode };
}

test('Provider 配置：再次 PATCH 不 500、部分更新不隐式停用、可切换启用、默认模型校验归属', async (t) => {
  const env = await createTestEnv('review-provider-cfg');
  t.after(() => env.cleanup());
  const { app } = env;

  let r = await api(app, 'GET', '/api/providers');
  assert.equal(r.body.providers.find((p: any) => p.id === 'seedance').enabled, true);

  // 首次部分更新（只有 baseUrl）：保持 enabled=true，且第二次更新同一个 Provider 成功
  r = await api(app, 'PATCH', '/api/providers/seedance', { baseUrl: 'https://example.invalid' });
  assert.equal(r.status, 200);
  assert.equal(r.body.baseUrl, 'https://example.invalid');
  assert.equal(r.body.enabled, true, '只改 Base URL 不应把 Provider 隐式停用');

  r = await api(app, 'PATCH', '/api/providers/seedance', { enabled: false });
  assert.equal(r.status, 200, '已有配置行再次 PATCH 不应 500');
  assert.equal(r.body.enabled, false);

  r = await api(app, 'PATCH', '/api/providers/seedance', { enabled: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.enabled, true);

  r = await api(app, 'PATCH', '/api/providers/seedance', { models: { video: [{ id: 'custom-video-1', label: '自定义视频模型' }] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.models.map((m: any) => m.id), ['custom-video-1']);
  assert.equal(r.body.enabled, true);

  // 默认模型必须属于该 Provider 的模型列表
  r = await api(app, 'PATCH', '/api/settings', { defaults: { image: { providerId: 'seedream', modelId: 'mock-image-v1' } } });
  assert.equal(r.status, 400);
  r = await api(app, 'PATCH', '/api/settings', { defaults: { image: { providerId: 'seedream', modelId: 'doubao-seedream-4-0-250828' } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.defaults.image.modelId, 'doubao-seedream-4-0-250828');
});

test('素材：被引用的素材拒绝删除；上传类型白名单；文件响应加 nosniff/附件/沙箱；多段 Range 回退 200', async (t) => {
  const env = await createTestEnv('review-assets');
  t.after(() => env.cleanup());
  const { app, ctx } = env;
  const { project, episode } = await baseProject(env, '素材保护');
  const shot = (await api(app, 'POST', `/api/episodes/${episode.id}/shots`, { title: '镜头', durationMs: 1000 })).body;

  // 角色卡参考图被引用 → 拒绝删除
  const refPng = encodePngRgb(12, 12, (x, y) => [x * 20, y * 20, 60]);
  let r = await upload(env, 'ref.png', 'image/png', refPng);
  assert.equal(r.status, 201);
  const refAsset = r.body.asset;
  const chr = (await api(app, 'POST', `/api/projects/${project.id}/characters`, { name: '小林' })).body.character;
  await api(app, 'POST', `/api/characters/${chr.id}/assets`, { assetId: refAsset.id });
  r = await api(app, 'DELETE', `/api/assets/${refAsset.id}`);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'ASSET_IN_USE');

  // 未被引用的素材可正常删除，磁盘文件一并移除
  r = await upload(env, 'free.png', 'image/png', encodePngRgb(8, 8, () => [1, 2, 3]));
  const freeAsset = r.body.asset;
  const freePath = path.join(env.config.dataDir, freeAsset.storagePath);
  assert.ok(fs.existsSync(freePath));
  r = await api(app, 'DELETE', `/api/assets/${freeAsset.id}`);
  assert.equal(r.status, 200);
  assert.equal(fs.existsSync(freePath), false);
  assert.equal((await api(app, 'GET', `/api/assets/${freeAsset.id}`)).status, 404);

  // 生成产物被 Take 引用 → 拒绝删除，Take / 导出链保持可用
  const imageNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'image', shotId: shot.id, data: { prompt: '海面', providerId: 'mock', model: 'mock-image-v1' } })).body;
  r = await api(app, 'POST', `/api/canvas/nodes/${imageNode.id}/run`, {});
  await ctx.queue.whenIdle();
  const gen = (await api(app, 'GET', `/api/generations/${r.body.id}`)).body;
  const takeAssetId = gen.takes[0].assetId;
  assert.ok(takeAssetId);
  r = await api(app, 'DELETE', `/api/assets/${takeAssetId}`);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'ASSET_IN_USE');
  assert.equal((await api(app, 'GET', `/api/assets/${takeAssetId}`)).status, 200);
  const shotAfter = (await api(app, 'GET', `/api/shots/${shot.id}`)).body;
  assert.equal(shotAfter.takes.image, gen.takes[0].id);

  // 拒绝 HTML 上传
  r = await upload(env, 'evil.html', 'text/html', new TextEncoder().encode('<script>alert(1)</script>'));
  assert.equal(r.status, 400);

  // SVG 不内联：作为附件 + 沙箱 CSP；PNG 内联展示
  r = await upload(env, 'x.svg', undefined, new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
  assert.equal(r.status, 201);
  const svgId = r.body.asset.id;
  let fileRes = await app.inject({ method: 'GET', url: `/api/assets/${svgId}/file` });
  assert.equal(fileRes.statusCode, 200);
  assert.equal(fileRes.headers['x-content-type-options'], 'nosniff');
  assert.match(String(fileRes.headers['content-disposition']), /^attachment;/);
  assert.match(String(fileRes.headers['content-security-policy']), /sandbox/);

  r = await upload(env, 'ok.png', 'image/png', refPng);
  fileRes = await app.inject({ method: 'GET', url: `/api/assets/${r.body.asset.id}/file` });
  assert.equal(fileRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(fileRes.headers['content-disposition'], 'inline');

  // 多段 Range 按规范忽略 Range，返回完整 200
  fileRes = await app.inject({ method: 'GET', url: `/api/assets/${r.body.asset.id}/file`, headers: { range: 'bytes=0-3,6-9' } });
  assert.equal(fileRes.statusCode, 200);
  assert.equal(fileRes.rawPayload.length, fileRes.headers['content-length'] ? Number(fileRes.headers['content-length']) : fileRes.rawPayload.length);

  // 非法 limit/offset → 400（而不是把 NaN 传给 SQLite 报 500）
  for (const url of ['/api/generations?limit=abc', '/api/generations?offset=abc', '/api/assets?limit=abc', '/api/exports?limit=abc']) {
    r = await api(app, 'GET', url);
    assert.equal(r.status, 400, url);
  }
});

test('标脏传播：连线增删、删节点、改镜头绑定、角色音色/改名、删镜头，都只标脏下游且不自动重跑', async (t) => {
  const env = await createTestEnv('review-dirty');
  t.after(() => env.cleanup());
  const { app, ctx } = env;
  const { project, episode } = await baseProject(env, '标脏回归');
  const shot = (await api(app, 'POST', `/api/episodes/${episode.id}/shots`, { title: '镜头A', prompt: '雨夜', dialogue: '台词', durationMs: 1200 })).body;

  const getCanvas = async () => (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body;
  const nodeById = (canvas: any, id: string) => canvas.nodes.find((n: any) => n.id === id);

  const chrRes = (await api(app, 'POST', `/api/projects/${project.id}/characters`, { name: '小林', appearancePrompt: '红围巾', voiceId: 'mock-female' })).body;
  const charNode = chrRes.node;
  const promptNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'prompt', data: { text: '霓虹' } })).body;
  const imageNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'image', data: { prompt: '画面' } })).body;
  const videoNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'video', data: { prompt: '推进' } })).body;
  const ttsNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'tts', data: {} })).body;

  // 1) 连线新增：标脏目标及其下游；源节点不受影响
  let r = await api(app, 'POST', `/api/projects/${project.id}/canvas/edges`, { sourceNodeId: promptNode.id, targetNodeId: imageNode.id });
  assert.equal(r.status, 201);
  await api(app, 'POST', `/api/projects/${project.id}/canvas/edges`, { sourceNodeId: imageNode.id, targetNodeId: videoNode.id });
  let canvas = await getCanvas();
  assert.equal(nodeById(canvas, imageNode.id).dirty, true);
  assert.match(nodeById(canvas, imageNode.id).dirtyReason, /新增了上游输入/);
  assert.equal(nodeById(canvas, videoNode.id).dirty, true, '下游的下游也应被标脏');
  assert.equal(nodeById(canvas, promptNode.id).dirty, false, 'prompt 节点本身不可生成，不标脏自身');

  // 2) 改 prompt 节点内容：prompt 自身保持干净，下游生成节点标脏
  r = await api(app, 'PATCH', `/api/canvas/nodes/${promptNode.id}`, { data: { text: '霓虹 2' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.dirty, false);
  canvas = await getCanvas();
  assert.equal(nodeById(canvas, imageNode.id).dirty, true);
  assert.match(nodeById(canvas, imageNode.id).dirtyReason, /配置已修改（text）/);

  // 3) 角色卡默认音色变化 → 标脏相连的配音节点（角色节点本身不标脏）
  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/edges`, { sourceNodeId: charNode.id, targetNodeId: ttsNode.id });
  assert.equal(r.status, 201);
  r = await api(app, 'PATCH', `/api/characters/${chrRes.character.id}`, { voiceId: 'mock-male' });
  assert.equal(r.status, 200);
  canvas = await getCanvas();
  assert.equal(nodeById(canvas, charNode.id).dirty, false);
  assert.equal(nodeById(canvas, ttsNode.id).dirty, true);
  assert.match(nodeById(canvas, ttsNode.id).dirtyReason, /默认音色已修改/);

  // 4) 连线移除：目标节点重新标脏
  const edge = canvas.edges.find((e: any) => e.sourceNodeId === promptNode.id && e.targetNodeId === imageNode.id);
  r = await api(app, 'DELETE', `/api/canvas/edges/${edge.id}`);
  assert.equal(r.status, 200);
  canvas = await getCanvas();
  assert.match(nodeById(canvas, imageNode.id).dirtyReason, /移除了上游输入/);

  // 5) 删除节点：重新连上后删除，下游收到"上游已删除"
  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/edges`, { sourceNodeId: promptNode.id, targetNodeId: imageNode.id });
  assert.equal(r.status, 201);
  r = await api(app, 'DELETE', `/api/canvas/nodes/${promptNode.id}`);
  assert.equal(r.status, 200);
  canvas = await getCanvas();
  assert.equal(nodeById(canvas, promptNode.id), undefined);
  assert.match(nodeById(canvas, imageNode.id).dirtyReason, /上游节点.*已删除/);

  // 6) 修改节点绑定镜头 → 生成类节点自身及下游标脏
  r = await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { shotId: shot.id });
  assert.equal(r.status, 200);
  canvas = await getCanvas();
  assert.equal(nodeById(canvas, imageNode.id).dirty, true);
  assert.match(nodeById(canvas, imageNode.id).dirtyReason, /绑定镜头已变更/);

  // 7) 删除镜头：绑定节点标脏，时间线中引用该镜头的片段被清理
  const comp = (await api(app, 'POST', `/api/projects/${project.id}/compositions`, {})).body;
  assert.equal(comp.data.clips.length, 1);
  r = await api(app, 'DELETE', `/api/shots/${shot.id}`);
  assert.equal(r.status, 200);
  canvas = await getCanvas();
  assert.match(nodeById(canvas, imageNode.id).dirtyReason, /镜头「镜头A」已删除/);
  const compAfter = (await api(app, 'GET', `/api/compositions/${comp.id}`)).body;
  assert.equal(compAfter.data.clips.length, 0, '删除镜头后时间线里对应片段应被移除');

  // 8) 角色卡外观为空时，改画布节点标题（同步角色 name）也会标脏下游
  const chr2 = (await api(app, 'POST', `/api/projects/${project.id}/characters`, { name: '无名' })).body;
  const image2 = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'image', data: { prompt: '画面2' } })).body;
  await api(app, 'POST', `/api/projects/${project.id}/canvas/edges`, { sourceNodeId: chr2.node.id, targetNodeId: image2.id });
  r = await api(app, 'PATCH', `/api/canvas/nodes/${chr2.node.id}`, { title: '有名字了' });
  assert.equal(r.status, 200);
  canvas = await getCanvas();
  assert.match(nodeById(canvas, image2.id).dirtyReason, /改名/);

  // 9) 整个过程中没有自动产生任何生成任务
  const gens = (await api(app, 'GET', `/api/generations?projectId=${project.id}`)).body.items;
  assert.equal(gens.length, 0);
});

test('校验：生成参数边界、节点引用归属、取消不存在任务 404、时间线与发布引用校验', async (t) => {
  const env = await createTestEnv('review-validation');
  t.after(() => env.cleanup());
  const { app, ctx } = env;
  const { project, episode } = await baseProject(env, '项目甲');
  const otherProject = (await api(app, 'POST', '/api/projects', { name: '项目乙' })).body;
  const otherEpisode = (await api(app, 'POST', `/api/projects/${otherProject.id}/episodes`, { title: '乙一集' })).body;
  const otherShot = (await api(app, 'POST', `/api/episodes/${otherEpisode.id}/shots`, { title: '乙镜头' })).body;
  const otherChar = (await api(app, 'POST', `/api/projects/${otherProject.id}/characters`, { name: '乙角色' })).body.character;

  // 非 character 节点不能带 refId；引用他项目的角色卡/镜头被拒绝
  let r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'image', data: { prompt: 'x' }, refId: otherChar.id });
  assert.equal(r.status, 400);
  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'character', refId: otherChar.id });
  assert.equal(r.status, 400);
  const imageNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'image', data: { prompt: '海' } })).body;
  r = await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { shotId: otherShot.id });
  assert.equal(r.status, 400);
  r = await api(app, 'POST', `/api/projects/${project.id}/compositions`, { episodeId: otherEpisode.id });
  assert.equal(r.status, 400);

  // 生成参数边界：非法值直接 400，且不会入队
  const badCases: Array<[string, Record<string, unknown>]> = [
    ['image', { width: -1, height: 100 }],
    ['image', { width: 100000, height: 100 }],
    ['image', { width: 100, height: null }],
    ['image', { width: null, height: null, count: 5 }],
    ['image', { count: 1, quality: 'ultra' }],
    ['image', { quality: '', seed: 1.5 }],
    ['image', { seed: 999999999999 }],
    ['image', { seed: 12, aspectRatio: '2:1' }],
  ];
  for (const [, data] of badCases) {
    await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { data });
    r = await api(app, 'POST', `/api/canvas/nodes/${imageNode.id}/run`, {});
    assert.equal(r.status, 400, JSON.stringify(data));
  }
  await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { data: { width: null, height: null, count: 1, quality: '', seed: 12, aspectRatio: '' } });
  r = await api(app, 'POST', `/api/canvas/nodes/${imageNode.id}/run`, {});
  assert.equal(r.status, 201);
  await ctx.queue.whenIdle();
  const genId = r.body.id;
  const imageTakeId = (await api(app, 'GET', `/api/generations/${genId}`)).body.takes[0].id;

  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'video', data: { prompt: '推', durationSec: 1e9 } });
  const badVideo = r.body;
  r = await api(app, 'POST', `/api/canvas/nodes/${badVideo.id}/run`, {});
  assert.equal(r.status, 400);
  await api(app, 'PATCH', `/api/canvas/nodes/${badVideo.id}`, { data: { durationSec: 5, resolution: '4k' } });
  r = await api(app, 'POST', `/api/canvas/nodes/${badVideo.id}/run`, {});
  assert.equal(r.status, 400);

  // currentTakeId 只能选本节点生成的、类型匹配的 Take
  const ttsNode = (await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'tts', data: { text: '你好', voice: 'mock-female' } })).body;
  r = await api(app, 'PATCH', `/api/canvas/nodes/${ttsNode.id}`, { currentTakeId: imageTakeId });
  assert.equal(r.status, 400);

  // 取消不存在 / 已结束任务
  r = await api(app, 'POST', '/api/generations/gen_nope/cancel', {});
  assert.equal(r.status, 404);
  r = await api(app, 'POST', '/api/exports/exp_nope/cancel', {});
  assert.equal(r.status, 404);
  r = await api(app, 'POST', `/api/generations/${genId}/cancel`, {});
  assert.equal(r.status, 400);

  // 时间线片段校验：类型不匹配 / 重复 id / 跨项目镜头 / 跨项目 episode
  const comp = (await api(app, 'POST', `/api/projects/${project.id}/compositions`, { fromEpisode: false })).body;
  r = await api(app, 'PATCH', `/api/compositions/${comp.id}`, { data: { clips: [{ id: 'c1', videoTakeId: imageTakeId, durationMs: 1000 }] } });
  assert.equal(r.status, 400, 'videoTakeId 指向图片 Take 应被拒绝');
  r = await api(app, 'PATCH', `/api/compositions/${comp.id}`, { data: { clips: [{ id: 'c1', durationMs: 1000 }, { id: 'c1', durationMs: 1000 }] } });
  assert.equal(r.status, 400, '重复片段 id 应被拒绝');
  r = await api(app, 'PATCH', `/api/compositions/${comp.id}`, { data: { clips: [{ id: 'c1', shotId: otherShot.id, durationMs: 1000 }] } });
  assert.equal(r.status, 400, '引用其他项目的镜头应被拒绝');
  r = await api(app, 'PATCH', `/api/compositions/${comp.id}`, { data: { clips: [{ id: 'c1', imageTakeId: imageTakeId, durationMs: 1000 }] } });
  assert.equal(r.status, 200, 'imageTakeId 指向图片 Take 合法');

  // 发布记录引用校验
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'douyin', episodeId: otherEpisode.id });
  assert.equal(r.status, 400);
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'douyin', videoAssetId: 'asset_nope' });
  assert.equal(r.status, 400);
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'douyin', exportId: 'exp_nope' });
  assert.equal(r.status, 400);

  // 镜头引用校验：不存在的角色 / 其他项目角色 / 错误类型 Take
  const shot = (await api(app, 'POST', `/api/episodes/${episode.id}/shots`, { title: '甲镜头' })).body;
  r = await api(app, 'PATCH', `/api/shots/${shot.id}`, { characterIds: ['chr_nope'] });
  assert.equal(r.status, 400);
  r = await api(app, 'PATCH', `/api/shots/${shot.id}`, { characterIds: [otherChar.id] });
  assert.equal(r.status, 400);
  r = await api(app, 'PATCH', `/api/shots/${shot.id}`, { takes: { video: imageTakeId } });
  assert.equal(r.status, 400);
  r = await api(app, 'PATCH', `/api/shots/${shot.id}`, { takes: { image: imageTakeId }, characterIds: [] });
  assert.equal(r.status, 200);
});
