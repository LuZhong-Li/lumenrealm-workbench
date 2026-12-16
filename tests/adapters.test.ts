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
