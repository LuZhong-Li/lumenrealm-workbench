import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RenderPlan } from '../types.ts';
import { RenderCancelledError } from '../ffmpeg/render.ts';

/**
 * 导出剪映（CapCut 国内版）草稿的简化结构，用于把时间线映射为可继续在剪映里精修的工程。
 * 剪映草稿的 JSON 随版本变化，这里输出最小可用结构（draft_content.json + 素材拷贝）；
 * 若目标剪映版本不识别，可直接使用成片 MP4。
 */
export interface JianyingDraftOptions {
  outputDir: string;
  /** 是否把素材复制到草稿目录（默认 true，便于整体移动） */
  copyMedia?: boolean;
  onLog?: (line: string) => void;
  signal?: AbortSignal;
}

export interface JianyingDraftResult {
  draftDir: string;
  contentFile: string;
  durationMs: number;
  mediaFiles: string[];
}

const US = 1000; // 1ms = 1000 微秒，剪映时间单位为微秒

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new RenderCancelledError();
}

function baseSegment(id: string, materialId: string, startUs: number, durationUs: number, renderIndex: number) {
  return {
    id,
    material_id: materialId,
    source_timerange: { start: 0, duration: durationUs },
    target_timerange: { start: startUs, duration: durationUs },
    render_index: renderIndex,
    visible: true,
    volume: 1.0,
    speed: 1.0,
    extra_material_refs: [] as string[],
    clip: { alpha: 1.0, rotation: 0.0, scale: { x: 1.0, y: 1.0 }, transform: { x: 0.0, y: 0.0 } },
  };
}

export async function writeJianyingDraft(plan: RenderPlan, options: JianyingDraftOptions): Promise<JianyingDraftResult> {
  checkAbort(options.signal);
  const draftDir = path.resolve(options.outputDir);
  const mediaDir = path.join(draftDir, 'materials');
  await fs.mkdir(mediaDir, { recursive: true });
  const copyMedia = options.copyMedia ?? true;

  const videos: Array<Record<string, unknown>> = [];
  const audios: Array<Record<string, unknown>> = [];
  const texts: Array<Record<string, unknown>> = [];
  const videoSegments: Array<Record<string, unknown>> = [];
  const audioSegments: Array<Record<string, unknown>> = [];
  const textSegments: Array<Record<string, unknown>> = [];
  const mediaFiles: string[] = [];
  const outputs: string[] = [];
  let cursorUs = 0;

  const materialize = async (src: string): Promise<string> => {
    const name = `${outputs.length}_${path.basename(src)}`;
    const dest = path.join(mediaDir, name);
    checkAbort(options.signal);
    if (copyMedia) {
      await fs.copyFile(src, dest);
    } else {
      await fs.symlink(src, dest);
    }
    outputs.push(dest);
    mediaFiles.push(dest);
    return dest;
  };

  for (const clip of plan.clips) {
    checkAbort(options.signal);
    const startUs = cursorUs;
    const durationUs = Math.round(clip.durationMs * US);

    if (clip.videoPath) {
      const materialPath = await materialize(clip.videoPath);
      const matId = randomUUID();
      videos.push({
        id: matId,
        type: 'video',
        path: materialPath,
        material_name: path.basename(clip.videoPath),
        duration: durationUs,
        width: plan.width,
        height: plan.height,
        has_audio: false,
      });
      videoSegments.push(baseSegment(randomUUID(), matId, startUs, durationUs, videoSegments.length));
    } else if (clip.imagePath) {
      const materialPath = await materialize(clip.imagePath);
      const matId = randomUUID();
      videos.push({
        id: matId,
        type: 'photo',
        path: materialPath,
        material_name: path.basename(clip.imagePath),
        duration: durationUs,
        width: plan.width,
        height: plan.height,
        has_audio: false,
      });
      videoSegments.push(baseSegment(randomUUID(), matId, startUs, durationUs, videoSegments.length));
    }

    if (clip.audioPath) {
      const materialPath = await materialize(clip.audioPath);
      const matId = randomUUID();
      audios.push({ id: matId, type: 'extract_music', path: materialPath, name: path.basename(clip.audioPath), duration: durationUs });
      audioSegments.push(baseSegment(randomUUID(), matId, startUs, durationUs, audioSegments.length));
    }

    if (clip.subtitleText?.trim()) {
      const matId = randomUUID();
      texts.push({ id: matId, type: 'subtitle', content: JSON.stringify({ text: clip.subtitleText.trim() }) });
      textSegments.push({
        ...baseSegment(randomUUID(), matId, startUs, durationUs, 15000),
        material_id: matId,
      });
    }

    cursorUs += durationUs;
  }

  checkAbort(options.signal);
  const content = {
    draft_id: randomUUID(),
    draft_name: plan.projectName,
    canvas_config: { width: plan.width, height: plan.height, ratio: 'original' },
    fps: plan.fps,
    duration: cursorUs,
    tracks: [
      { id: randomUUID(), type: 'video', segments: videoSegments },
      { id: randomUUID(), type: 'audio', segments: audioSegments },
      { id: randomUUID(), type: 'text', segments: textSegments },
    ],
    materials: { videos, audios, texts },
    extra_info: { lumenrealm_generated: true, clip_count: plan.clips.length },
  };

  const contentFile = path.join(draftDir, 'draft_content.json');
  await fs.writeFile(contentFile, JSON.stringify(content, null, 2), 'utf8');
  await fs.writeFile(path.join(draftDir, 'draft_meta_info.json'), JSON.stringify({ draft_name: plan.projectName, draft_fold_path: draftDir }, null, 2), 'utf8');
  options.onLog?.(`已生成剪映草稿：${contentFile}`);
  return { draftDir, contentFile, durationMs: Math.round(cursorUs / US), mediaFiles };
}
