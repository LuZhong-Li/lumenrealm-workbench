import type { AppConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { Asset, Composition, Project, Shot, Take, TimelineClip } from '../db/models.ts';
import { getAsset, getTake } from '../db/repositories/canvas.ts';
import { getShot, getShotTake, listShotsByEpisode } from '../db/repositories/shots.ts';
import { AppError } from '../errors.ts';
import type { RenderPlan, TimelineClipPlan } from '../../../adapters/src/types.ts';
import { newId } from '../ids.ts';
import type { AssetStore } from './asset-store.ts';

export interface BuildPlanResult {
  plan: RenderPlan;
  warnings: string[];
}

function takeAsset(db: Db, take: Take | undefined): Asset | undefined {
  if (!take || !take.assetId) return undefined;
  return getAsset(db, take.assetId);
}

/** 由某一集的分镜生成默认时间线（片段只引用镜头，具体 Take 在每次导出时按镜头当前选择解析） */
export function buildCompositionDataFromEpisode(db: Db, episodeId: string): { clips: TimelineClip[] } {
  const shots = listShotsByEpisode(db, episodeId);
  return {
    clips: shots.map((shot) => ({
      id: newId('cmp'),
      shotId: shot.id,
      title: shot.title,
      durationMs: shot.durationMs,
      transition: 'cut' as const,
    })),
  };
}

export class ComposeService {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly assets: AssetStore,
  ) {}

  /** 把时间线（显式 Take 或镜头当前选择）解析为渲染计划 */
  buildPlan(project: Project, composition: Composition, opts: { burnSubtitles?: boolean } = {}): BuildPlanResult {
    void this.config;
    const warnings: string[] = [];
    const clips: TimelineClipPlan[] = [];
    const rawClips = composition.data?.clips ?? [];

    rawClips.forEach((clip, index) => {
      const shot: Shot | undefined = clip.shotId ? getShot(this.db, clip.shotId) : undefined;
      const label = clip.title || shot?.title || `片段 ${index + 1}`;

      const videoTake = (clip.videoTakeId ? getTake(this.db, clip.videoTakeId) : undefined) ?? (shot ? getShotTake(this.db, shot.id, 'video') : undefined);
      const imageTake = (clip.imageTakeId ? getTake(this.db, clip.imageTakeId) : undefined) ?? (shot ? getShotTake(this.db, shot.id, 'image') : undefined);
      const audioTake = (clip.audioTakeId ? getTake(this.db, clip.audioTakeId) : undefined) ?? (shot ? getShotTake(this.db, shot.id, 'audio') : undefined);
      const subtitleTake = (clip.subtitleTakeId ? getTake(this.db, clip.subtitleTakeId) : undefined) ?? (shot ? getShotTake(this.db, shot.id, 'subtitle') : undefined);

      const videoAsset = takeAsset(this.db, videoTake);
      const imageAsset = videoAsset ? undefined : takeAsset(this.db, imageTake);
      const audioAsset = takeAsset(this.db, audioTake);

      const durationMs = Math.max(100, Math.round(clip.durationMs ?? shot?.durationMs ?? 5000));
      const subtitleText =
        clip.subtitle !== undefined
          ? clip.subtitle
          : subtitleTake?.textContent ?? (shot?.subtitleText?.trim() ? shot.subtitleText : shot?.dialogue) ?? '';

      if (!videoAsset && !imageAsset) {
        warnings.push(`片段 ${index + 1}「${label}」没有可用的画面（未选择视频或图片 Take），已跳过`);
        return;
      }
      const visualAsset = videoAsset ?? imageAsset!;
      if (!this.assets.exists(visualAsset)) {
        warnings.push(`片段 ${index + 1}「${label}」的素材文件缺失（${visualAsset.storagePath}），已跳过`);
        return;
      }
      if (audioAsset && !this.assets.exists(audioAsset)) {
        warnings.push(`片段 ${index + 1}「${label}」的配音文件缺失，已按静音处理`);
      }

      const sourceTakeIds = [videoTake?.id, imageTake?.id, audioTake?.id, subtitleTake?.id].filter((x): x is string => Boolean(x));
      clips.push({
        index: clips.length,
        title: label,
        shotId: clip.shotId ?? null,
        videoPath: videoAsset ? this.assets.absolutePath(videoAsset) : undefined,
        imagePath: !videoAsset && imageAsset ? this.assets.absolutePath(imageAsset) : undefined,
        audioPath: audioAsset && this.assets.exists(audioAsset) ? this.assets.absolutePath(audioAsset) : undefined,
        subtitleText: subtitleText || undefined,
        durationMs,
        transition: clip.transition ?? 'cut',
        sourceTakeIds,
      });
    });

    if (clips.length === 0) {
      throw new AppError(400, 'EMPTY_TIMELINE', `时间线没有可导出的片段：${warnings.join('；') || '请先在镜头中选用生图/生视频/配音产物'}`);
    }

    return {
      plan: {
        projectName: project.name,
        width: project.width,
        height: project.height,
        fps: project.fps,
        clips,
        burnSubtitles: opts.burnSubtitles ?? true,
      },
      warnings,
    };
  }
}
