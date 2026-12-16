import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { RenderOptions, RenderPlan, RenderResult, TimelineClipPlan } from '../types.ts';

export class RenderCancelledError extends Error {
  constructor() {
    super('渲染已取消');
    this.name = 'RenderCancelledError';
  }
}

export class FfmpegError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly stderrTail: string,
  ) {
    super(message);
    this.name = 'FfmpegError';
  }
}

function runProcess(bin: string, args: string[], opts: { cwd: string; onLog?: (line: string) => void; signal?: AbortSignal }): Promise<string> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new RenderCancelledError());
    const child = spawn(bin, args, { cwd: opts.cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const onAbort = () => child.kill();
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (stderr.length > 40_000) stderr = stderr.slice(-20_000);
      opts.onLog?.(text.trimEnd());
    });
    child.on('error', (err) => {
      opts.signal?.removeEventListener('abort', onAbort);
      reject(new FfmpegError(`无法启动 ${bin}：${err.message}`, args, stderr));
    });
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) return reject(new RenderCancelledError());
      if (code === 0) resolve(stdout);
      else reject(new FfmpegError(`${path.basename(bin)} 退出码 ${code}`, args, stderr.slice(-4000)));
    });
  });
}

function srtTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const milli = total % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
}

export function writeSrt(filePath: string, segment: { text: string; durationMs: number }): void {
  // 清理字幕文本：去掉空行（避免把 cue 截断）；libass 会把 {...} 当作 ASS 覆写标签，替换为全角花括号
  const text = segment.text
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\{/g, '｛')
    .replace(/\}/g, '｝');
  const srt = `1\n${srtTimestamp(0)} --> ${srtTimestamp(segment.durationMs)}\n${text}\n`;
  fs.writeFileSync(filePath, srt, 'utf8');
}

/** 单片段滤镜：视频归一化到目标分辨率/帧率/时长；音频补齐或裁剪到片段时长 */
function buildClipFilter(plan: RenderPlan, clip: TimelineClipPlan, subtitleFile: string | undefined, audioInputIndex: number | undefined): string {
  const { width: W, height: H, fps: FPS } = plan;
  const D = (clip.durationMs / 1000).toFixed(3);
  const chains: string[] = [];

  const scalePad = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
  let videoChain: string;
  if (clip.videoPath) {
    videoChain = `[0:v]tpad=stop_mode=clone:stop_duration=${D},trim=duration=${D},setpts=PTS-STARTPTS,${scalePad},fps=${FPS}`;
  } else {
    videoChain = `[0:v]${scalePad},fps=${FPS},trim=duration=${D},setpts=PTS-STARTPTS`;
  }
  if (subtitleFile && clip.subtitleText?.trim()) {
    videoChain += `,subtitles=${subtitleFile}:force_style='FontName=Microsoft YaHei,FontSize=16,Outline=1,Shadow=0,MarginV=16'`;
  }
  videoChain += `,format=yuv420p[v]`;
  chains.push(videoChain);

  chains.push(`[${audioInputIndex ?? 1}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${D},apad=whole_dur=${D},asetpts=PTS-STARTPTS[a]`);
  return chains.join(';');
}

/**
 * 逐片段渲染为统一编码参数的中间 MP4，再用 concat 无损拼接为最终成片。
 * 片段：视频（循环/冻结末帧补齐）或 图片（静止画面）；音轨：配音或静音。
 */
export async function renderMp4(plan: RenderPlan, options: RenderOptions): Promise<RenderResult> {
  if (plan.clips.length === 0) throw new Error('时间线没有可导出的片段');
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg';
  const workDir = options.workDir;
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

  const logs: string[] = [];
  const log = (line: string) => {
    logs.push(line);
    options.onLog?.(line);
  };

  const clipFileNames: string[] = [];
  for (const clip of plan.clips) {
    if (!clip.videoPath && !clip.imagePath) throw new Error(`片段 ${clip.index + 1} 缺少视频或图片素材`);
    if (clip.durationMs <= 0) throw new Error(`片段 ${clip.index + 1} 时长必须大于 0`);
    const args: string[] = ['-hide_banner', '-y', '-loglevel', 'error'];
    const inputArgs: string[] = [];
    if (clip.videoPath) {
      inputArgs.push('-i', clip.videoPath);
    } else {
      inputArgs.push('-loop', '1', '-framerate', String(plan.fps), '-t', (clip.durationMs / 1000).toFixed(3), '-i', clip.imagePath!);
    }
    let nextInput = 1;
    let audioInputIndex: number | undefined;
    if (clip.audioPath) {
      audioInputIndex = nextInput++;
      inputArgs.push('-i', clip.audioPath);
    } else {
      inputArgs.push('-f', 'lavfi', '-t', (clip.durationMs / 1000).toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo');
      audioInputIndex = nextInput++;
    }

    let subtitleFile: string | undefined;
    if (plan.burnSubtitles && clip.subtitleText?.trim()) {
      subtitleFile = `sub_${clip.index}.srt`;
      writeSrt(path.join(workDir, subtitleFile), { text: clip.subtitleText, durationMs: clip.durationMs });
    }

    args.push(...inputArgs);
    args.push('-filter_complex', buildClipFilter(plan, clip, subtitleFile, audioInputIndex));
    args.push('-map', '[v]', '-map', '[a]');
    args.push(
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(plan.fps),
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
      '-t', (clip.durationMs / 1000).toFixed(3),
      '-movflags', '+faststart',
      `clip_${clip.index}.mp4`,
    );
    await runProcess(ffmpegPath, args, { cwd: workDir, onLog: log, signal: options.signal });
    clipFileNames.push(`clip_${clip.index}.mp4`);
  }

  const listPath = path.join(workDir, 'concat.txt');
  fs.writeFileSync(listPath, clipFileNames.map((f) => `file '${f}'`).join('\n') + '\n', 'utf8');
  await runProcess(
    ffmpegPath,
    ['-hide_banner', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'concat.txt', '-c', 'copy', '-movflags', '+faststart', options.outputPath],
    { cwd: workDir, onLog: log, signal: options.signal },
  );

  const durationMs = plan.clips.reduce((sum, c) => sum + c.durationMs, 0);
  return { outputPath: options.outputPath, durationMs, log: logs.join('\n') };
}

/** 用 ffprobe 读取媒体文件信息（测试与导出后校验用） */
export async function probeMedia(ffprobePath: string, filePath: string): Promise<{ durationSec: number | null; width: number | null; height: number | null; hasAudio: boolean }> {
  const stdout = await runProcess(
    ffprobePath,
    ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height', '-of', 'json', filePath],
    { cwd: path.dirname(filePath) },
  );
  const json = JSON.parse(stdout) as { format?: { duration?: string }; streams?: Array<{ codec_type?: string; width?: number; height?: number }> };
  const video = json.streams?.find((s) => s.codec_type === 'video');
  return {
    durationSec: json.format?.duration ? Number(json.format.duration) : null,
    width: video?.width ?? null,
    height: video?.height ?? null,
    hasAudio: Boolean(json.streams?.some((s) => s.codec_type === 'audio')),
  };
}
