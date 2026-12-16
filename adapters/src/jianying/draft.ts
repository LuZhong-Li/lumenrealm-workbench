import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RenderPlan } from '../types.ts';
import { RenderCancelledError } from '../ffmpeg/render.ts';

/**
 * 导出剪映（JianYing / CapCut 国内版）草稿，把时间线映射为可在剪映里继续精修的工程。
 *
 * 字段结构参考 pyJianYingDraft（Apache-2.0）公开的草稿模板（draft_content_template.json /
 * draft_meta_info.json）与素材/片段导出字段组织（核实日期 2026-12-17，见
 * docs/opensource-choices.md 与 docs/jianying-draft-format.md）。仅参考字段名称与层级，
 * 未复制其代码；自研最小可用的时间线子集，覆盖：
 * - 顶层模板字段（canvas_config / config / platform / materials 空数组清单 / tracks / version 等）
 * - 视频与图片素材（materials.videos，type=video/photo）、配音素材（materials.audios）
 * - 文本/字幕素材（materials.texts，content 为含 styles 的 JSON 字符串）
 * - 变速素材（materials.speeds）与片段的 extra_material_refs 对应
 * - 轨道结构（attribute / flag / id / is_default_name / name / segments / type）
 * - draft_meta_info.json 完整字段（draft_materials 分组、tm_duration、路径、id 等）
 *
 * 未覆盖（不做承诺）：特效/滤镜/动画/蒙版/转场/关键帧/字体文件；不同剪映版本字段可能变化。
 * 若目标剪映版本无法识别本草稿，可直接使用同时导出的成片 MP4。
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

/** 参考模板记录的平台标识（草稿模板快照：剪映 5.9.0 / 草稿版本 360000 / new_version 110.0.0） */
const PLATFORM_INFO = { app_id: 3704, app_source: 'lv', app_version: '5.9.0', os: 'windows' } as const;
const DRAFT_SCHEMA_VERSION = 360000;
const DRAFT_NEW_VERSION = '110.0.0';

const EMPTY_MATERIAL_LISTS = [
  'ai_translates',
  'audio_balances',
  'audio_effects',
  'audio_fades',
  'audio_track_indexes',
  'audios',
  'beats',
  'canvases',
  'chromas',
  'color_curves',
  'common_mask',
  'digital_humans',
  'drafts',
  'effects',
  'flowers',
  'green_screens',
  'handwrites',
  'hsl',
  'images',
  'log_color_wheels',
  'loudnesses',
  'manual_deformations',
  'masks',
  'material_animations',
  'material_colors',
  'multi_language_refs',
  'placeholders',
  'plugin_effects',
  'primary_color_wheels',
  'realtime_denoises',
  'shapes',
  'smart_crops',
  'smart_relights',
  'sound_channel_mappings',
  'speeds',
  'stickers',
  'tail_leaders',
  'text_templates',
  'texts',
  'time_marks',
  'transitions',
  'video_effects',
  'video_trackings',
  'videos',
  'vocal_beautifys',
  'vocal_separations',
] as const;

type Materials = Record<(typeof EMPTY_MATERIAL_LISTS)[number], Array<Record<string, unknown>>>;

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new RenderCancelledError();
}

/** 片段的默认图像调节（不裁切、不变形、不透明） */
function defaultClip() {
  return {
    alpha: 1.0,
    flip: { horizontal: false, vertical: false },
    rotation: 0.0,
    scale: { x: 1.0, y: 1.0 },
    transform: { x: 0.0, y: 0.0 },
  };
}

/** 裁剪设置：默认不裁剪（四角 0/1 归一化坐标） */
function defaultCrop() {
  return {
    upper_left_x: 0.0,
    upper_left_y: 0.0,
    upper_right_x: 1.0,
    upper_right_y: 0.0,
    lower_left_x: 0.0,
    lower_left_y: 1.0,
    lower_right_x: 1.0,
    lower_right_y: 1.0,
  };
}

/** 片段公共字段，render_index 在轨道组装时回填 */
function segmentBase(id: string, materialId: string, startUs: number, durationUs: number) {
  return {
    enable_adjust: true,
    enable_color_correct_adjust: false,
    enable_color_curves: true,
    enable_color_match_adjust: false,
    enable_color_wheels: true,
    enable_lut: true,
    enable_smart_color_adjust: false,
    last_nonzero_volume: 1.0,
    reverse: false,
    track_attribute: 0,
    track_render_index: 0,
    visible: true,
    id,
    material_id: materialId,
    target_timerange: { start: startUs, duration: durationUs },
    source_timerange: { start: 0, duration: durationUs } as { start: number; duration: number } | null,
    speed: 1.0,
    volume: 1.0,
    is_tone_modify: false,
    extra_material_refs: [] as string[],
    common_keyframes: [] as unknown[],
    keyframe_refs: [] as unknown[],
    clip: defaultClip(),
    uniform_scale: { on: true, value: 1.0 },
    render_index: 0,
  };
}

/** 字幕文本素材：content 为 JSON 字符串，styles 指定字号/颜色/范围（与草稿格式一致） */
function buildTextMaterial(materialId: string, text: string) {
  const style = {
    fill: {
      alpha: 1.0,
      content: { render_type: 'solid', solid: { alpha: 1.0, color: [1.0, 1.0, 1.0] } },
    },
    range: [0, text.length],
    size: 8.0,
    bold: false,
    italic: false,
    underline: false,
    strokes: [] as unknown[],
  };
  return {
    id: materialId,
    content: JSON.stringify({ styles: [style], text }),
    typesetting: 0,
    alignment: 1, // 居中，适合字幕
    letter_spacing: 0,
    line_spacing: 0.02,
    line_feed: 1,
    line_max_width: 0.82,
    force_apply_line_max_width: false,
    check_flag: 7,
    type: 'text',
    global_alpha: 1.0,
  };
}

/** 草稿内容顶层字段（与参考模板对齐；未覆盖字段保留模板默认值） */
function baseDraftContent(plan: RenderPlan, draftId: string, nowSec: number) {
  return {
    canvas_config: { height: plan.height, ratio: 'original', width: plan.width },
    color_space: 0,
    config: {
      adjust_max_index: 1,
      attachment_info: [] as unknown[],
      combination_max_index: 1,
      export_range: null,
      extract_audio_last_index: 1,
      lyrics_recognition_id: '',
      lyrics_sync: true,
      lyrics_taskinfo: [] as unknown[],
      maintrack_adsorb: true,
      material_save_mode: 0,
      multi_language_current: 'none',
      multi_language_list: [] as unknown[],
      multi_language_main: 'none',
      multi_language_mode: 'none',
      original_sound_last_index: 1,
      record_audio_last_index: 1,
      sticker_max_index: 1,
      subtitle_keywords_config: null,
      subtitle_recognition_id: '',
      subtitle_sync: true,
      subtitle_taskinfo: [] as unknown[],
      system_font_list: [] as unknown[],
      video_mute: false,
      zoom_info_params: null,
    },
    cover: null,
    create_time: nowSec,
    duration: 0,
    extra_info: null,
    fps: plan.fps,
    free_render_index_mode_on: false,
    group_container: null,
    id: draftId,
    keyframe_graph_list: [] as unknown[],
    keyframes: {
      adjusts: [] as unknown[],
      audios: [] as unknown[],
      effects: [] as unknown[],
      filters: [] as unknown[],
      handwrites: [] as unknown[],
      stickers: [] as unknown[],
      texts: [] as unknown[],
      videos: [] as unknown[],
    },
    last_modified_platform: { ...PLATFORM_INFO },
    materials: {} as Materials,
    mutable_config: null,
    name: plan.projectName,
    new_version: DRAFT_NEW_VERSION,
    platform: { ...PLATFORM_INFO },
    relationships: [] as unknown[],
    render_index_track_mode_on: false,
    retouch_cover: null,
    source: 'default',
    static_cover_image_path: '',
    time_marks: null,
    tracks: [] as unknown[],
    update_time: nowSec,
    version: DRAFT_SCHEMA_VERSION,
  };
}

/** 草稿 meta 信息（与参考模板字段对齐） */
function buildMetaInfo(plan: RenderPlan, draftId: string, draftDir: string, durationUs: number) {
  return {
    cloud_package_completed_time: '',
    draft_cloud_capcut_purchase_info: '',
    draft_cloud_last_action_download: false,
    draft_cloud_materials: [] as unknown[],
    draft_cloud_purchase_info: '',
    draft_cloud_template_id: '',
    draft_cloud_tutorial_info: '',
    draft_cloud_videocut_purchase_info: '',
    draft_cover: '',
    draft_deeplink_url: '',
    draft_enterprise_info: {
      draft_enterprise_extra: '',
      draft_enterprise_id: '',
      draft_enterprise_name: '',
      enterprise_material: [] as unknown[],
    },
    draft_fold_path: draftDir,
    draft_id: draftId,
    draft_is_ai_packaging_used: false,
    draft_is_ai_shorts: false,
    draft_is_ai_translate: false,
    draft_is_article_video_draft: false,
    draft_is_from_deeplink: 'false',
    draft_is_invisible: false,
    draft_materials: [0, 1, 2, 3, 6, 7, 8].map((type) => ({ type, value: [] as unknown[] })),
    draft_materials_copied_info: [] as unknown[],
    draft_name: plan.projectName,
    draft_new_version: '',
    draft_removable_storage_device: '',
    draft_root_path: path.dirname(draftDir),
    draft_segment_extra_info: [] as unknown[],
    draft_type: '',
    tm_draft_cloud_completed: '',
    tm_draft_cloud_modified: 0,
    tm_draft_removed: 0,
    tm_duration: durationUs,
  };
}

export async function writeJianyingDraft(plan: RenderPlan, options: JianyingDraftOptions): Promise<JianyingDraftResult> {
  checkAbort(options.signal);
  const draftDir = path.resolve(options.outputDir);
  const mediaDir = path.join(draftDir, 'materials');
  await fs.mkdir(mediaDir, { recursive: true });
  const copyMedia = options.copyMedia ?? true;

  const materials = Object.fromEntries(EMPTY_MATERIAL_LISTS.map((key) => [key, []])) as unknown as Materials;
  const videoSegments: Array<ReturnType<typeof segmentBase>> = [];
  const audioSegments: Array<ReturnType<typeof segmentBase>> = [];
  const textSegments: Array<ReturnType<typeof segmentBase>> = [];
  const mediaFiles: string[] = [];
  let cursorUs = 0;

  const materialize = async (src: string): Promise<string> => {
    const dest = path.join(mediaDir, `${mediaFiles.length}_${path.basename(src)}`);
    checkAbort(options.signal);
    if (copyMedia) {
      await fs.copyFile(src, dest);
    } else {
      await fs.symlink(src, dest);
    }
    mediaFiles.push(dest);
    return dest;
  };

  /** 为媒体片段登记一份 speed=1.0 的变速素材，并在 extra_material_refs 中引用 */
  const speedRef = (segment: ReturnType<typeof segmentBase>): void => {
    const speedId = randomUUID();
    materials.speeds.push({ curve_speed: null, id: speedId, mode: 0, speed: 1.0, type: 'speed' });
    segment.extra_material_refs.push(speedId);
  };

  for (const clip of plan.clips) {
    checkAbort(options.signal);
    const startUs = cursorUs;
    const durationUs = Math.round(clip.durationMs * US);

    if (clip.videoPath || clip.imagePath) {
      const isVideo = Boolean(clip.videoPath);
      const src = (clip.videoPath ?? clip.imagePath)!;
      const materialPath = await materialize(src);
      const matId = randomUUID();
      materials.videos.push({
        audio_fade: null,
        category_id: '',
        category_name: 'local',
        check_flag: 63487,
        crop: defaultCrop(),
        crop_ratio: 'free',
        crop_scale: 1.0,
        duration: durationUs,
        height: plan.height,
        width: plan.width,
        id: matId,
        local_material_id: '',
        material_id: matId,
        material_name: path.basename(src),
        media_path: '',
        path: materialPath,
        type: isVideo ? 'video' : 'photo',
      });
      const seg = segmentBase(randomUUID(), matId, startUs, durationUs);
      speedRef(seg);
      videoSegments.push(seg);
    }

    if (clip.audioPath) {
      const materialPath = await materialize(clip.audioPath);
      const matId = randomUUID();
      materials.audios.push({
        app_id: 0,
        category_id: '',
        category_name: 'local',
        check_flag: 3,
        copyright_limit_type: 'none',
        duration: durationUs,
        effect_id: '',
        formula_id: '',
        id: matId,
        local_material_id: matId,
        music_id: matId,
        name: path.basename(clip.audioPath),
        path: materialPath,
        source_platform: 0,
        type: 'extract_music',
        wave_points: [] as unknown[],
      });
      const seg = segmentBase(randomUUID(), matId, startUs, durationUs);
      speedRef(seg);
      audioSegments.push(seg);
    }

    if (clip.subtitleText?.trim()) {
      const text = clip.subtitleText.trim();
      const matId = randomUUID();
      materials.texts.push(buildTextMaterial(matId, text));
      const seg = segmentBase(randomUUID(), matId, startUs, durationUs);
      seg.source_timerange = null;
      textSegments.push(seg);
    }

    cursorUs += durationUs;
  }

  checkAbort(options.signal);

  // 只输出有片段的轨道；render_index 与轨道顺序一致（文本轨在最后 → 覆盖在画面之上）
  const trackDefs: Array<{ type: 'video' | 'audio' | 'text'; segments: Array<ReturnType<typeof segmentBase>> }> = [];
  if (videoSegments.length) trackDefs.push({ type: 'video', segments: videoSegments });
  if (audioSegments.length) trackDefs.push({ type: 'audio', segments: audioSegments });
  if (textSegments.length) trackDefs.push({ type: 'text', segments: textSegments });
  const tracks = trackDefs.map((def, trackIndex) => {
    for (const seg of def.segments) seg.render_index = trackIndex;
    return {
      attribute: 0,
      flag: 0,
      id: randomUUID(),
      is_default_name: true,
      name: '',
      segments: def.segments,
      type: def.type,
    };
  });

  const draftId = randomUUID();
  const nowSec = Math.floor(Date.now() / 1000);
  const content = baseDraftContent(plan, draftId, nowSec);
  content.duration = cursorUs;
  content.materials = materials;
  content.tracks = tracks;

  const contentFile = path.join(draftDir, 'draft_content.json');
  await fs.writeFile(contentFile, JSON.stringify(content, null, 2), 'utf8');
  await fs.writeFile(
    path.join(draftDir, 'draft_meta_info.json'),
    JSON.stringify(buildMetaInfo(plan, draftId, draftDir, cursorUs), null, 2),
    'utf8',
  );
  options.onLog?.(`已生成剪映草稿：${contentFile}`);
  return { draftDir, contentFile, durationMs: Math.round(cursorUs / US), mediaFiles };
}
