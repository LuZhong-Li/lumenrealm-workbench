import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../backend/src/config.ts';
import { migrate, openDatabase } from '../backend/src/db/connection.ts';
import { insertGeneration, insertNode, insertTake, updateNode } from '../backend/src/db/repositories/canvas.ts';
import { createComposition, getComposition } from '../backend/src/db/repositories/outputs.ts';
import { createEpisode, createProject } from '../backend/src/db/repositories/projects.ts';
import { createShot, setShotTake } from '../backend/src/db/repositories/shots.ts';
import { AssetStore } from '../backend/src/services/asset-store.ts';
import { buildCompositionDataFromEpisode, ComposeService } from '../backend/src/services/compose.ts';
import { encodePngRgb } from '../providers/src/mock/png.ts';

function setup() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-compose-'));
  const config = loadConfig({ dataDir });
  fs.mkdirSync(config.assetsDir, { recursive: true });
  const db = openDatabase(':memory:');
  migrate(db);
  const assets = new AssetStore(db, config);
  const project = createProject(db, { name: '合成测试', width: 640, height: 360, fps: 24 });
  const episode = createEpisode(db, project.id, { title: '第一集' });
  const shot = createShot(db, episode.id, { title: '镜头A', durationMs: 2000, prompt: '雨天', dialogue: '台词A', subtitleText: '' });
  const compose = new ComposeService(db, config, assets);

  const mkAsset = (bytes: Uint8Array, mimeType: string, ext: string) =>
    assets.putBytes(bytes, { mimeType, ext, source: 'generation' }).asset;
  const image = mkAsset(encodePngRgb(8, 8, () => [10, 20, 30]), 'image/png', 'png');
  const video = mkAsset(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), 'video/mp4', 'mp4');
  const audio = mkAsset(new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0]), 'audio/wav', 'wav');

  const mkTake = (kind: 'image' | 'video' | 'audio' | 'subtitle', assetId: string | null, textContent?: string) => {
    const gen = insertGeneration(db, { projectId: project.id, kind: kind === 'audio' ? 'tts' : kind === 'subtitle' ? 'tts' : kind, providerId: 'mock', modelId: 'm', prompt: 'p' });
    return insertTake(db, { generationId: gen.id, projectId: project.id, shotId: shot.id, kind, assetId, textContent });
  };

  const cleanup = () => {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  };
  return { db, config, assets, project, episode, shot, compose, image, video, audio, mkTake, cleanup };
}

test('时间线：镜头只有图片 Take 时使用图片 + 配音 + 字幕回落到台词', (t) => {
  const s = setup();
  t.after(s.cleanup);
  const imageTake = s.mkTake('image', s.image.id);
  const audioTake = s.mkTake('audio', s.audio.id);
  setShotTake(s.db, s.shot.id, 'image', imageTake.id);
  setShotTake(s.db, s.shot.id, 'audio', audioTake.id);

  const comp = createComposition(s.db, s.project.id, { data: buildCompositionDataFromEpisode(s.db, s.episode.id) });
  const { plan, warnings } = s.compose.buildPlan(s.project, comp);
  assert.equal(warnings.length, 0);
  assert.equal(plan.width, 640);
  assert.equal(plan.height, 360);
  assert.equal(plan.fps, 24);
  assert.equal(plan.clips.length, 1);
  const clip = plan.clips[0];
  assert.equal(clip.imagePath, s.assets.absolutePath(s.image));
  assert.equal(clip.videoPath, undefined);
  assert.equal(clip.audioPath, s.assets.absolutePath(s.audio));
  assert.equal(clip.durationMs, 2000);
  assert.equal(clip.subtitleText, '台词A', '镜头字幕为空时应回落到台词');
  assert.deepEqual(clip.sourceTakeIds, [imageTake.id, audioTake.id]);
});

test('时间线：优先视频 Take；显式 Take 覆盖镜头选择；字幕 Take 文本优先于镜头字幕', (t) => {
  const s = setup();
  t.after(s.cleanup);
  const imageTake = s.mkTake('image', s.image.id);
  const videoTake = s.mkTake('video', s.video.id);
  const subTake = s.mkTake('subtitle', null, '字幕来自字幕Take');
  setShotTake(s.db, s.shot.id, 'image', imageTake.id);
  setShotTake(s.db, s.shot.id, 'video', videoTake.id);
  setShotTake(s.db, s.shot.id, 'subtitle', subTake.id);

  const comp = createComposition(s.db, s.project.id, { data: buildCompositionDataFromEpisode(s.db, s.episode.id) });
  let { plan } = s.compose.buildPlan(s.project, comp);
  assert.equal(plan.clips[0].videoPath, s.assets.absolutePath(s.video));
  assert.equal(plan.clips[0].imagePath, undefined);
  assert.equal(plan.clips[0].subtitleText, '字幕来自字幕Take');
  assert.equal(plan.clips[0].audioPath, undefined, '无配音时不给音频路径（渲染时铺静音轨）');

  // 不绑定镜头、显式固定图片 Take 的片段 → 使用显式图片，空字符串字幕表示不显示字幕
  const updated = { ...comp, data: { clips: [{ id: 'c1', shotId: null, imageTakeId: imageTake.id, durationMs: 3200, subtitle: '' }] } };
  ({ plan } = s.compose.buildPlan(s.project, updated));
  assert.equal(plan.clips[0].videoPath, undefined);
  assert.equal(plan.clips[0].imagePath, s.assets.absolutePath(s.image));
  assert.equal(plan.clips[0].durationMs, 3200);
  assert.equal(plan.clips[0].subtitleText, undefined, '显式空字符串字幕表示不显示字幕');

  // 绑定镜头时，clip 上未指定的角色跟随镜头当前选择
  const followShot = { ...comp, data: { clips: [{ id: 'c1', shotId: s.shot.id, durationMs: 1500 }] } };
  ({ plan } = s.compose.buildPlan(s.project, followShot));
  assert.equal(plan.clips[0].videoPath, s.assets.absolutePath(s.video));
  assert.equal(plan.clips[0].durationMs, 1500);
});

test('时间线：没有画面的片段跳过并给出警告；全部不可用则报错', (t) => {
  const s = setup();
  t.after(s.cleanup);
  const comp = createComposition(s.db, s.project.id, { data: buildCompositionDataFromEpisode(s.db, s.episode.id) });
  assert.throws(
    () => s.compose.buildPlan(s.project, comp),
    (err: unknown) => (err as { code?: string }).code === 'EMPTY_TIMELINE',
  );

  // 素材文件被删除时也应跳过
  const imageTake = s.mkTake('image', s.image.id);
  setShotTake(s.db, s.shot.id, 'image', imageTake.id);
  fs.unlinkSync(s.assets.absolutePath(s.image));
  assert.throws(
    () => s.compose.buildPlan(s.project, comp),
    (err: unknown) => (err as { code?: string }).code === 'EMPTY_TIMELINE' && /缺失/.test((err as Error).message),
  );
});

test('时间线：显式 Take 类型不符或已失效时只警告忽略，不回落到镜头当前选择', (t) => {
  const s = setup();
  t.after(s.cleanup);
  const imageTake = s.mkTake('image', s.image.id);
  const videoTake = s.mkTake('video', s.video.id);
  setShotTake(s.db, s.shot.id, 'video', videoTake.id);

  const wrongKind = createComposition(s.db, s.project.id, {
    data: { clips: [{ id: 'c1', shotId: s.shot.id, videoTakeId: imageTake.id, durationMs: 1000 }] },
  });
  assert.throws(
    () => s.compose.buildPlan(s.project, wrongKind),
    (err: unknown) => (err as { code?: string }).code === 'EMPTY_TIMELINE' && /不匹配/.test((err as Error).message),
  );

  const missing = createComposition(s.db, s.project.id, {
    data: { clips: [{ id: 'c1', shotId: s.shot.id, videoTakeId: 'take_missing', durationMs: 1000 }] },
  });
  assert.throws(
    () => s.compose.buildPlan(s.project, missing),
    (err: unknown) => (err as { code?: string }).code === 'EMPTY_TIMELINE' && /不存在/.test((err as Error).message),
  );

  // 显式指定的字幕 Take 被删除时，不应悄悄回落到镜头字幕
  const explicitSub = createComposition(s.db, s.project.id, {
    data: { clips: [{ id: 'c1', shotId: s.shot.id, imageTakeId: imageTake.id, subtitleTakeId: 'take_missing', durationMs: 1000 }] },
  });
  const { plan, warnings } = s.compose.buildPlan(s.project, explicitSub);
  assert.equal(plan.clips.length, 1);
  assert.ok(warnings.some((w) => /字幕/.test(w) && /不存在/.test(w)));
  assert.equal(plan.clips[0].subtitleText, '台词A', '显式字幕版本失效时字幕文本回落到镜头文本');
});

test('时间线：悬空引用（节点/Take 已删除）按缺失处理', (t) => {
  const s = setup();
  t.after(s.cleanup);
  const comp = createComposition(s.db, s.project.id, {
    data: { clips: [{ id: 'c1', shotId: s.shot.id, durationMs: 1000 }, { id: 'c2', shotId: null, durationMs: 1000, title: '空片段' }] },
  });
  const loaded = getComposition(s.db, comp.id)!;
  // 给第一段一个有效图片 Take，第二段无任何 Take
  const node = insertNode(s.db, { projectId: s.project.id, kind: 'image', title: '生图' });
  const take = s.mkTake('image', s.image.id);
  updateNode(s.db, node.id, { currentTakeId: take.id });
  setShotTake(s.db, s.shot.id, 'image', take.id);
  const { plan, warnings } = s.compose.buildPlan(s.project, loaded);
  assert.equal(plan.clips.length, 1);
  assert.equal(plan.clips[0].index, 0);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /空片段|没有可用的画面/);
});
