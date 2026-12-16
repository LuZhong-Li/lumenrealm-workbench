import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RenderCancelledError, writeJianyingDraft, writeSrt } from '../adapters/src/index.ts';
import type { RenderPlan } from '../adapters/src/types.ts';

function tmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('writeSrt：清理空行并把花括号替换为全角，避免截断 cue 或被 libass 当作覆写标签', () => {
  const dir = tmpDir('lumen-srt-');
  const file = path.join(dir, 'sub.srt');
  writeSrt(file, { text: '第一行\n\n  \n第二行 {\\fs40} 大字', durationMs: 1500 });
  const srt = fs.readFileSync(file, 'utf8');
  assert.equal(srt, '1\n00:00:00,000 --> 00:00:01,500\n第一行\n第二行 ｛\\fs40｝ 大字\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeJianyingDraft：已取消的信号不会生成草稿', async () => {
  const dir = tmpDir('lumen-jy-cancel-');
  const media = path.join(dir, 'a.mp4');
  fs.writeFileSync(media, new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));
  const plan: RenderPlan = {
    projectName: '取消测试',
    width: 640,
    height: 360,
    fps: 24,
    burnSubtitles: false,
    clips: [{ index: 0, title: '镜头', videoPath: media, durationMs: 1000 }],
  };
  const ac = new AbortController();
  ac.abort();
  const outputDir = path.join(dir, 'draft');
  await assert.rejects(() => writeJianyingDraft(plan, { outputDir, signal: ac.signal }), (e: unknown) => e instanceof RenderCancelledError);
  assert.equal(fs.existsSync(path.join(outputDir, 'draft_content.json')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeJianyingDraft：正常生成草稿结构与素材拷贝', async () => {
  const dir = tmpDir('lumen-jy-ok-');
  const video = path.join(dir, 'v.mp4');
  const audio = path.join(dir, 'a.wav');
  fs.writeFileSync(video, new Uint8Array([1, 2, 3, 4]));
  fs.writeFileSync(audio, new Uint8Array([5, 6, 7, 8]));
  const plan: RenderPlan = {
    projectName: '草稿测试',
    width: 1920,
    height: 1080,
    fps: 24,
    burnSubtitles: false,
    clips: [
      { index: 0, title: '镜头1', videoPath: video, audioPath: audio, subtitleText: '你好', durationMs: 1500 },
      { index: 1, title: '镜头2', videoPath: video, durationMs: 2500 },
    ],
  };
  const outputDir = path.join(dir, 'draft');
  const result = await writeJianyingDraft(plan, { outputDir });
  assert.equal(result.durationMs, 4000);
  const content = JSON.parse(fs.readFileSync(path.join(outputDir, 'draft_content.json'), 'utf8'));
  assert.equal(content.duration, 4_000_000);
  assert.equal(content.tracks.find((t: any) => t.type === 'video').segments.length, 2);
  assert.equal(content.tracks.find((t: any) => t.type === 'audio').segments.length, 1);
  assert.equal(content.tracks.find((t: any) => t.type === 'text').segments.length, 1);
  for (const file of result.mediaFiles) assert.ok(fs.existsSync(file), `素材应已拷贝：${file}`);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeJianyingDraft：草稿字段对齐 pyJianYingDraft 公开模板（顶层/meta/素材/轨道/片段/引用）', async () => {
  const dir = tmpDir('lumen-jy-schema-');
  const image = path.join(dir, 'p.png');
  const audio = path.join(dir, 'a.wav');
  fs.writeFileSync(image, new Uint8Array([1, 2, 3]));
  fs.writeFileSync(audio, new Uint8Array([4, 5, 6]));
  const plan: RenderPlan = {
    projectName: '模板对齐测试',
    width: 1080,
    height: 1920,
    fps: 30,
    burnSubtitles: false,
    clips: [{ index: 0, title: '镜头', imagePath: image, audioPath: audio, subtitleText: '字幕文本', durationMs: 2000 }],
  };
  const outputDir = path.join(dir, 'draft');
  const result = await writeJianyingDraft(plan, { outputDir });
  const content = JSON.parse(fs.readFileSync(path.join(outputDir, 'draft_content.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(outputDir, 'draft_meta_info.json'), 'utf8'));

  // 顶层模板字段
  assert.deepEqual(content.canvas_config, { height: 1920, width: 1080, ratio: 'original' });
  assert.equal(content.fps, 30);
  assert.equal(content.duration, 2_000_000);
  assert.equal(content.version, 360000);
  assert.equal(content.new_version, '110.0.0');
  assert.equal(content.source, 'default');
  assert.equal(content.config.maintrack_adsorb, true);
  assert.equal(content.platform.app_id, 3704);
  assert.deepEqual(content.keyframes.videos, []);
  assert.equal(typeof content.id, 'string');
  assert.equal(content.create_time > 0, true);
  assert.equal(content.update_time > 0, true);
  for (const key of ['ai_translates', 'common_mask', 'speeds', 'audios', 'videos', 'texts', 'transitions', 'video_effects']) {
    assert.ok(Array.isArray(content.materials[key]), `materials.${key} 应为数组`);
  }

  // 素材字段
  const photo = content.materials.videos[0];
  assert.equal(photo.type, 'photo');
  assert.equal(photo.check_flag, 63487);
  assert.equal(photo.material_id, photo.id);
  assert.equal(photo.crop.lower_right_y, 1.0);
  assert.equal(photo.duration, 2_000_000);
  const audioMat = content.materials.audios[0];
  assert.equal(audioMat.type, 'extract_music');
  assert.equal(audioMat.music_id, audioMat.id);
  assert.equal(audioMat.check_flag, 3);
  assert.equal(content.materials.speeds.length, 2, '图片/视频与音频片段各登记一份 speed 素材');
  const textMat = content.materials.texts[0];
  assert.equal(textMat.type, 'text');
  assert.equal(textMat.alignment, 1);
  assert.equal(textMat.check_flag, 7);
  const parsedText = JSON.parse(textMat.content);
  assert.equal(parsedText.text, '字幕文本');
  assert.deepEqual(parsedText.styles[0].range, [0, 4]);
  assert.equal(parsedText.styles[0].size, 8.0);

  // 轨道与片段：render_index=轨道序号；媒体片段引用 speed 素材；文本片段 source_timerange=null
  const videoTrack = content.tracks.find((t: any) => t.type === 'video');
  const audioTrack = content.tracks.find((t: any) => t.type === 'audio');
  const textTrack = content.tracks.find((t: any) => t.type === 'text');
  assert.deepEqual(content.tracks.map((t: any) => t.type), ['video', 'audio', 'text']);
  for (const [i, track] of content.tracks.entries()) {
    assert.equal(track.attribute, 0);
    assert.equal(track.flag, 0);
    assert.equal(track.is_default_name, true);
    for (const seg of track.segments) assert.equal(seg.render_index, i);
  }
  const videoSeg = videoTrack.segments[0];
  assert.deepEqual(videoSeg.target_timerange, { start: 0, duration: 2_000_000 });
  assert.deepEqual(videoSeg.source_timerange, { start: 0, duration: 2_000_000 });
  assert.equal(videoSeg.clip.flip.horizontal, false);
  assert.deepEqual(videoSeg.uniform_scale, { on: true, value: 1.0 });
  const speedIds = content.materials.speeds.map((s: any) => s.id);
  assert.equal(videoSeg.extra_material_refs.length, 1);
  assert.ok(speedIds.includes(videoSeg.extra_material_refs[0]), '片段应引用已登记的 speed 素材');
  assert.ok(speedIds.includes(audioTrack.segments[0].extra_material_refs[0]));
  assert.equal(textTrack.segments[0].source_timerange, null);
  assert.equal(textTrack.segments[0].material_id, textMat.id);

  // draft_meta_info.json
  assert.equal(meta.draft_id, content.id);
  assert.equal(meta.draft_name, '模板对齐测试');
  assert.equal(meta.draft_fold_path, result.draftDir);
  assert.equal(meta.draft_root_path, path.dirname(result.draftDir));
  assert.equal(meta.tm_duration, 2_000_000);
  assert.equal(meta.draft_is_from_deeplink, 'false');
  assert.deepEqual(meta.draft_materials.map((m: any) => m.type), [0, 1, 2, 3, 6, 7, 8]);
  assert.equal(Array.isArray(meta.draft_enterprise_info.enterprise_material), true);
  fs.rmSync(dir, { recursive: true, force: true });
});
