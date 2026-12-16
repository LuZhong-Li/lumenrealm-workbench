import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, createTestEnv } from './helpers.ts';
import { probeMedia } from '../adapters/src/index.ts';
import { encodePngRgb } from '../providers/src/mock/png.ts';
import { insertGeneration, updateGeneration } from '../backend/src/db/repositories/canvas.ts';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

test('一期验收主流程：角色卡 → 分镜 → 生图 → 生视频 → 配音字幕 → 成片导出（MP4 + 剪映草稿）', async (t) => {
  const env = await createTestEnv('workflow');
  t.after(() => env.cleanup());
  const { app, ctx } = env;
  const waitIdle = () => ctx.queue.whenIdle();

  // ---------- 1. 项目 / 集 / 镜头 ----------
  let r = await api(app, 'POST', '/api/projects', { name: '霓虹夜行', aspectRatio: '16:9' });
  assert.equal(r.status, 201);
  const project = r.body;
  assert.equal(project.width, 1920);
  assert.equal(project.height, 1080);
  assert.equal(project.fps, 24);

  r = await api(app, 'POST', `/api/projects/${project.id}/episodes`, { title: '第一集' });
  assert.equal(r.status, 201);
  const episode = r.body;

  r = await api(app, 'POST', `/api/episodes/${episode.id}/shots`, {
    title: '镜头 1',
    prompt: '雨夜街头',
    dialogue: '你好，世界！这是第一期的测试旁白。',
    subtitleText: '你好，世界',
    durationMs: 1500,
  });
  assert.equal(r.status, 201);
  const shot = r.body;

  // ---------- 2. 角色卡（同时在画布上生成引用节点） ----------
  r = await api(app, 'POST', `/api/projects/${project.id}/characters`, {
    name: '小林',
    role: '主角',
    appearancePrompt: '短发少女，红色围巾',
    voiceId: 'mock-female',
  });
  assert.equal(r.status, 201);
  const character = r.body.character;
  const charNode = r.body.node;
  assert.equal(charNode.kind, 'character');
  assert.equal(charNode.refId, character.id);

  // 上传一张角色参考图
  const refPng = encodePngRgb(16, 16, (x, y) => [x * 16, y * 16, 128]);
  r = await api(app, 'POST', '/api/assets/upload', {
    filename: '小林-参考.png',
    mimeType: 'image/png',
    dataBase64: Buffer.from(refPng).toString('base64'),
    tags: ['角色参考'],
  });
  assert.equal(r.status, 201);
  const refAsset = r.body.asset;
  r = await api(app, 'POST', `/api/characters/${character.id}/assets`, { assetId: refAsset.id, role: 'reference' });
  assert.equal(r.status, 201);
  assert.equal(r.body.assets.length, 1);

  // ---------- 3. 画布节点与连线 ----------
  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'prompt', title: '场景提示', data: { text: '雨夜霓虹街道', extra: '应被合并保留' } });
  assert.equal(r.status, 201);
  const promptNode = r.body;
  // data 合并语义：未传的默认键（text）被覆盖，但其他默认键保留
  assert.equal(promptNode.data.text, '雨夜霓虹街道');

  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, {
    kind: 'image',
    title: '生图',
    shotId: shot.id,
    data: { prompt: '电影感画面', providerId: 'mock', model: 'mock-image-v1', seed: 123, count: 1 },
  });
  assert.equal(r.status, 201);
  const imageNode = r.body;
  assert.equal(imageNode.data.count, 1);

  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, {
    kind: 'video',
    title: '生视频',
    shotId: shot.id,
    data: { prompt: '镜头缓慢推进', providerId: 'mock', model: 'mock-video-v1', seed: 7, durationSec: 5 },
  });
  const videoNode = r.body;

  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, {
    kind: 'tts',
    title: '配音',
    shotId: shot.id,
    data: { providerId: 'mock', model: 'mock-tts-v1' },
  });
  const ttsNode = r.body;

  const connect = (sourceNodeId: string, targetNodeId: string) =>
    api(app, 'POST', `/api/projects/${project.id}/canvas/edges`, { sourceNodeId, targetNodeId });

  assert.equal((await connect(charNode.id, imageNode.id)).status, 201);
  assert.equal((await connect(promptNode.id, imageNode.id)).status, 201);
  assert.equal((await connect(imageNode.id, videoNode.id)).status, 201);
  assert.equal((await connect(charNode.id, ttsNode.id)).status, 201);

  // 连线边界：重复连线幂等返回已有；自环/成环/不存在节点被拒
  const dup = await connect(charNode.id, imageNode.id);
  assert.equal(dup.body.id, (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body.edges.find((e: any) => e.sourceNodeId === charNode.id && e.targetNodeId === imageNode.id).id);
  assert.equal((await connect(imageNode.id, imageNode.id)).status, 400);
  assert.equal((await connect(videoNode.id, imageNode.id)).status, 400, '会形成环路的连线应被拒绝');
  assert.equal((await connect(imageNode.id, 'node_missing')).status, 400);

  // 非生成节点不可运行
  r = await api(app, 'POST', `/api/canvas/nodes/${promptNode.id}/run`, {});
  assert.equal(r.status, 400);
  // 没有任何文本来源（无自身文本、无 prompt 上游、无绑定镜头台词）的配音节点不可运行
  r = await api(app, 'POST', `/api/projects/${project.id}/canvas/nodes`, { kind: 'tts', title: '空配音', data: { providerId: 'mock', model: 'mock-tts-v1' } });
  const lonelyTtsNode = r.body;
  r = await api(app, 'POST', `/api/canvas/nodes/${lonelyTtsNode.id}/run`, {});
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /缺少|文本/);
  await api(app, 'DELETE', `/api/canvas/nodes/${lonelyTtsNode.id}`);

  // ---------- 4. 生图 ----------
  r = await api(app, 'POST', `/api/canvas/nodes/${imageNode.id}/run`, {});
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'queued');
  const imageGenId = r.body.id;
  await waitIdle();

  r = await api(app, 'GET', `/api/generations/${imageGenId}`);
  let gen = r.body.generation;
  assert.equal(gen.status, 'succeeded');
  assert.equal(gen.providerId, 'mock');
  assert.equal(gen.modelId, 'mock-image-v1');
  assert.equal(gen.seed, 123);
  assert.equal(gen.seedUsed, '123');
  assert.equal(gen.costAmount, 0);
  assert.equal(gen.costCurrency, 'CNY');
  assert.deepEqual(gen.params, { aspectRatio: '16:9', count: 1 });
  assert.ok(gen.prompt.includes('电影感画面'));
  assert.ok(gen.prompt.includes('雨夜霓虹街道'));
  assert.ok(gen.prompt.includes('短发少女，红色围巾'));
  assert.deepEqual(gen.inputs.characterAssetIds, [refAsset.id]);
  const imageTake = r.body.takes[0];
  assert.equal(imageTake.kind, 'image');
  assert.equal(imageTake.version, 1);

  // 产物：PNG 素材入库、可访问、支持 Range
  r = await api(app, 'GET', `/api/assets/${imageTake.assetId}`);
  const imageAsset = r.body;
  assert.equal(imageAsset.kind, 'image');
  assert.equal(imageAsset.mimeType, 'image/png');
  assert.equal(imageAsset.source, 'generation');
  assert.equal(imageAsset.width, 1280);
  assert.equal(imageAsset.height, 720);
  assert.ok(fs.existsSync(path.join(env.config.dataDir, imageAsset.storagePath)), '素材文件应落盘');
  let fileRes = await app.inject({ method: 'GET', url: `/api/assets/${imageTake.assetId}/file` });
  assert.equal(fileRes.statusCode, 200);
  assert.equal(fileRes.headers['content-type'], 'image/png');
  assert.deepEqual([...fileRes.rawPayload.subarray(0, 8)], PNG_MAGIC);
  fileRes = await app.inject({ method: 'GET', url: `/api/assets/${imageTake.assetId}/file`, headers: { range: 'bytes=0-9' } });
  assert.equal(fileRes.statusCode, 206);
  assert.equal(fileRes.rawPayload.length, 10);
  assert.match(String(fileRes.headers['content-range']), /^bytes 0-9\/\d+$/);

  // 画布：节点当前 Take、清理脏标记、镜头自动选用
  let canvas = (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body;
  let node = canvas.nodes.find((n: any) => n.id === imageNode.id);
  assert.equal(node.currentTakeId, imageTake.id);
  assert.equal(node.dirty, false);
  assert.equal(node.takes.length, 1);
  r = await api(app, 'GET', `/api/shots/${shot.id}`);
  assert.equal(r.body.takes.image, imageTake.id, '镜头未选择过图片时自动选用首个 Take');

  // ---------- 5. 改上游标脏下游，不自动重跑 ----------
  r = await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { data: { prompt: '电影感画面，改为黄昏色调' } });
  assert.equal(r.status, 200);
  canvas = (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body;
  node = canvas.nodes.find((n: any) => n.id === imageNode.id);
  assert.equal(node.dirty, true);
  assert.equal(node.data.seed, 123, 'data 合并更新不应丢失未提交的键');
  assert.equal(canvas.nodes.find((n: any) => n.id === videoNode.id).dirty, true, '下游应被标脏');
  assert.equal(canvas.nodes.find((n: any) => n.id === promptNode.id).dirty, false, '上游保持干净');
  assert.equal(canvas.nodes.find((n: any) => n.id === charNode.id).dirty, false);
  let gens = (await api(app, 'GET', `/api/generations?projectId=${project.id}`)).body.items;
  assert.equal(gens.length, 1, '标脏后不得自动重跑');

  // 位置/标题变化不标脏
  await api(app, 'PATCH', `/api/canvas/nodes/${videoNode.id}`, { x: 400, y: 260, title: '生视频（主）' });
  canvas = (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body;
  assert.equal(canvas.nodes.find((n: any) => n.id === videoNode.id).positionX, 400);
  assert.equal(canvas.nodes.find((n: any) => n.id === videoNode.id).dirty, true);
  const promptDirtyReason = canvas.nodes.find((n: any) => n.id === videoNode.id).dirtyReason;
  assert.ok(promptDirtyReason.includes('生图') || promptDirtyReason.includes('切换'), '拖动不应覆盖原有脏原因');

  // 重新运行生图：追加版本，节点清除脏标记，下游保持脏
  r = await api(app, 'POST', `/api/canvas/nodes/${imageNode.id}/run`, {});
  await waitIdle();
  r = await api(app, 'GET', `/api/generations/${r.body.id}`);
  assert.equal(r.body.generation.status, 'succeeded');
  const imageTake2 = r.body.takes[0];
  assert.equal(imageTake2.version, 2);
  canvas = (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body;
  node = canvas.nodes.find((n: any) => n.id === imageNode.id);
  assert.equal(node.dirty, false);
  assert.equal(node.currentTakeId, imageTake2.id);
  assert.equal(node.takes.length, 2);
  assert.equal(canvas.nodes.find((n: any) => n.id === videoNode.id).dirty, true);

  // 手动切换版本：节点本身不脏、下游脏
  await api(app, 'PATCH', `/api/canvas/nodes/${videoNode.id}`, { dirty: undefined }); // no-op：未在 schema 中，忽略
  await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { currentTakeId: imageTake.id });
  canvas = (await api(app, 'GET', `/api/projects/${project.id}/canvas`)).body;
  assert.equal(canvas.nodes.find((n: any) => n.id === imageNode.id).currentTakeId, imageTake.id);
  assert.equal(canvas.nodes.find((n: any) => n.id === imageNode.id).dirty, false);
  // 切回第 2 个版本供后续视频首帧使用
  await api(app, 'PATCH', `/api/canvas/nodes/${imageNode.id}`, { currentTakeId: imageTake2.id });

  // ---------- 6. 生视频（图生视频：以上游图片节点当前 Take 为首帧） ----------
  r = await api(app, 'POST', `/api/canvas/nodes/${videoNode.id}/run`, {});
  assert.equal(r.status, 201);
  const videoGenId = r.body.id;
  await waitIdle();
  r = await api(app, 'GET', `/api/generations/${videoGenId}`);
  gen = r.body.generation;
  assert.equal(gen.status, 'succeeded');
  assert.equal(gen.seedUsed, '7');
  assert.equal(gen.params.durationSec, 5);
  assert.equal(gen.params.resolution, '720p');
  assert.equal(gen.params.aspectRatio, '16:9');
  assert.equal(gen.inputs.firstFrameAssetId, imageTake2.assetId, '首帧应取上游图片节点当前 Take');
  const videoTake = r.body.takes[0];
  assert.equal(videoTake.kind, 'video');
  r = await api(app, 'GET', `/api/assets/${videoTake.assetId}`);
  assert.equal(r.body.mimeType, 'video/mp4');
  assert.equal(r.body.durationMs, 1500);
  r = await api(app, 'GET', `/api/shots/${shot.id}`);
  assert.equal(r.body.takes.video, videoTake.id);

  // ---------- 7. 配音（文本回落到镜头台词，音色取角色卡默认音色） ----------
  r = await api(app, 'POST', `/api/canvas/nodes/${ttsNode.id}/run`, {});
  assert.equal(r.status, 201);
  const ttsGenId = r.body.id;
  await waitIdle();
  r = await api(app, 'GET', `/api/generations/${ttsGenId}`);
  gen = r.body.generation;
  assert.equal(gen.status, 'succeeded');
  assert.equal(gen.prompt, '你好，世界！这是第一期的测试旁白。');
  assert.equal(gen.params.voice, 'mock-female');
  assert.equal(gen.params.format, 'mp3');
  const audioTake = r.body.takes[0];
  assert.equal(audioTake.kind, 'audio');
  r = await api(app, 'GET', `/api/assets/${audioTake.assetId}`);
  assert.equal(r.body.kind, 'audio');
  assert.equal(r.body.mimeType, 'audio/wav');
  assert.ok(r.body.durationMs > 0);
  r = await api(app, 'GET', `/api/shots/${shot.id}`);
  assert.equal(r.body.takes.audio, audioTake.id);

  // 生成记录齐全：提示词、模型、参数、seed、费用
  gens = (await api(app, 'GET', `/api/generations?projectId=${project.id}`)).body.items;
  assert.equal(gens.length, 4);
  for (const g of gens) {
    assert.equal(g.status, 'succeeded');
    assert.ok(g.modelId && g.params && g.inputs);
    assert.ok(g.costCurrency === 'CNY' && g.costAmount === 0);
  }
  r = await api(app, 'GET', '/api/generations/summary/cost');
  assert.equal(r.body.count, 4);
  assert.equal(r.body.total.CNY, 0);

  // ---------- 8. 时间线合成 ----------
  r = await api(app, 'POST', `/api/projects/${project.id}/compositions`, {});
  assert.equal(r.status, 201);
  const composition = r.body;
  assert.equal(composition.data.clips.length, 1);
  assert.equal(composition.data.clips[0].shotId, shot.id);
  assert.equal(composition.data.clips[0].durationMs, 1500);

  // ---------- 9. 导出 MP4（视频 + 配音 + 烧录中文字幕） ----------
  r = await api(app, 'POST', `/api/projects/${project.id}/exports`, { compositionId: composition.id, target: 'mp4', burnSubtitles: true });
  assert.equal(r.status, 201);
  const mp4JobId = r.body.id;
  await waitIdle();
  r = await api(app, 'GET', `/api/exports/${mp4JobId}`);
  const mp4Job = r.body;
  assert.equal(mp4Job.status, 'succeeded', `导出失败：${mp4Job.errorMessage}\n${mp4Job.log}`);
  assert.ok(mp4Job.outputPath && fs.existsSync(mp4Job.outputPath));
  assert.ok(mp4Job.outputAssetId);
  const probe = await probeMedia(env.config.ffprobePath, mp4Job.outputPath);
  assert.ok(Math.abs((probe.durationSec ?? 0) - 1.5) < 0.3, `时长应约 1.5s，实际 ${probe.durationSec}`);
  assert.equal(probe.width, 1920);
  assert.equal(probe.height, 1080);
  assert.equal(probe.hasAudio, true, '成片应包含音轨');
  r = await api(app, 'GET', `/api/assets/${mp4Job.outputAssetId}`);
  assert.equal(r.body.source, 'export');
  assert.equal(r.body.kind, 'video');
  assert.ok(fs.existsSync(path.join(env.config.dataDir, r.body.storagePath)));

  // ---------- 10. 导出剪映草稿 ----------
  r = await api(app, 'POST', `/api/projects/${project.id}/exports`, { compositionId: composition.id, target: 'jianying_draft' });
  assert.equal(r.status, 201);
  const draftJobId = r.body.id;
  await waitIdle();
  r = await api(app, 'GET', `/api/exports/${draftJobId}`);
  const draftJob = r.body;
  assert.equal(draftJob.status, 'succeeded', `导出失败：${draftJob.errorMessage}\n${draftJob.log}`);
  assert.ok(draftJob.outputPath && fs.existsSync(path.join(draftJob.outputPath, 'draft_content.json')));
  const draft = JSON.parse(fs.readFileSync(path.join(draftJob.outputPath, 'draft_content.json'), 'utf8'));
  assert.equal(draft.fps, 24);
  assert.equal(draft.canvas_config.width, 1920);
  assert.equal(draft.duration, 1_500_000);
  const videoTrack = draft.tracks.find((t: any) => t.type === 'video');
  const audioTrack = draft.tracks.find((t: any) => t.type === 'audio');
  const textTrack = draft.tracks.find((t: any) => t.type === 'text');
  assert.equal(videoTrack.segments.length, 1);
  assert.equal(audioTrack.segments.length, 1);
  assert.equal(textTrack.segments.length, 1, '带字幕的片段应映射为文本轨');
  assert.equal(draft.materials.videos[0].duration, 1_500_000);
  assert.ok(fs.existsSync(draft.materials.videos[0].path), '草稿目录应包含拷贝的视频素材');
  assert.ok(fs.existsSync(draft.materials.audios[0].path), '草稿目录应包含拷贝的配音素材');

  // ---------- 11. 失败路径：真实 Provider 未配置 Key 时记录失败，可重试 ----------
  r = await api(app, 'POST', `/api/canvas/nodes/${imageNode.id}/run`, { providerId: 'seedream', modelId: 'doubao-seedream-4-0-250828' });
  assert.equal(r.status, 201);
  const failedGenId = r.body.id;
  await waitIdle();
  r = await api(app, 'GET', `/api/generations/${failedGenId}`);
  assert.equal(r.body.generation.status, 'failed');
  assert.equal(r.body.generation.errorCode, 'AUTH');
  assert.match(r.body.generation.errorMessage, /API Key/);
  assert.equal(r.body.takes.length, 0);

  r = await api(app, 'POST', `/api/generations/${failedGenId}/retry`, {});
  assert.equal(r.status, 201);
  assert.equal(r.body.retryOf, failedGenId);
  await waitIdle();
  r = await api(app, 'GET', `/api/generations/${r.body.id}`);
  assert.equal(r.body.generation.status, 'failed');
  assert.equal(r.body.generation.errorCode, 'AUTH');
  // 成功任务不可重试
  r = await api(app, 'POST', `/api/generations/${imageGenId}/retry`, {});
  assert.equal(r.status, 409);

  // ---------- 12. 取消 / 中断恢复 ----------
  const pending = insertGeneration(ctx.db, { projectId: project.id, nodeId: imageNode.id, kind: 'image', providerId: 'mock', modelId: 'mock-image-v1', prompt: '排队中的任务' });
  r = await api(app, 'POST', `/api/generations/${pending.id}/cancel`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.generation.status, 'canceled');
  assert.equal((await api(app, 'POST', `/api/generations/${pending.id}/cancel`, {})).status, 400);

  const stuck = insertGeneration(ctx.db, { projectId: project.id, nodeId: imageNode.id, kind: 'image', providerId: 'mock', modelId: 'mock-image-v1', prompt: '模拟中断' });
  updateGeneration(ctx.db, stuck.id, { status: 'running', startedAt: new Date().toISOString() });
  ctx.queue.start();
  await waitIdle();
  r = await api(app, 'GET', `/api/generations/${stuck.id}`);
  assert.equal(r.body.generation.status, 'failed');
  assert.equal(r.body.generation.errorCode, 'INTERRUPTED');

  // ---------- 13. 设置与 Provider 列表 ----------
  r = await api(app, 'GET', '/api/providers');
  assert.equal(r.status, 200);
  const mock = r.body.providers.find((p: any) => p.id === 'mock');
  const seedream = r.body.providers.find((p: any) => p.id === 'seedream');
  assert.equal(mock.enabled, true);
  assert.equal(mock.hasApiKey, false);
  assert.equal(seedream.requiresApiKey, true);
  assert.equal(seedream.hasApiKey, false);
  assert.ok(seedream.models.some((m: any) => m.kind === 'image'));

  r = await api(app, 'PATCH', '/api/settings', { defaults: { image: { providerId: 'mock', modelId: 'mock-image-v1' } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.defaults.image.providerId, 'mock');
  r = await api(app, 'PUT', '/api/providers/seedream/api-key', { apiKey: 'test-key-not-used' });
  assert.equal(r.body.hasApiKey, true);
  assert.equal(r.body.keySource, 'file');
  r = await api(app, 'GET', '/api/providers');
  assert.equal(r.body.providers.find((p: any) => p.id === 'seedream').hasApiKey, true);
});
