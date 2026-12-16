/**
 * 发布适配器（半自动发布）：本地整理发布包 + 人工确认。
 *
 * 边界（有意为之）：
 * - 不登录任何平台账号、不保存账号凭据、不自动上传、不调用平台私有接口；
 * - 平台预设（标题/简介/标签的字符数与数量建议）是**本地可调整的经验预设**，
 *   不是平台官方实时规则，平台规则可能随时变化，仅作为检查清单提示；
 * - 不包含也不复制 social-auto-upload 等第三方项目的代码。
 */
import fs from 'node:fs';
import path from 'node:path';

export type PublishPlatformId = 'generic' | 'douyin' | 'xiaohongshu' | 'shipinhao' | 'bilibili';

export interface PublishPlatformPreset {
  id: PublishPlatformId;
  displayName: string;
  /** 以下为本地经验预设（非平台官方实时规则，可在此处按需调整） */
  titleMaxChars: number;
  descriptionMaxChars: number;
  maxTags: number;
  tagMaxChars: number;
  videoHint: string;
  tips: string[];
}

export const PUBLISH_PLATFORMS: PublishPlatformPreset[] = [
  {
    id: 'generic',
    displayName: '通用发布包（人工上传）',
    titleMaxChars: 80,
    descriptionMaxChars: 2000,
    maxTags: 20,
    tagMaxChars: 20,
    videoHint: 'MP4（H.264 + AAC），按成片尺寸导出',
    tips: ['适用于任意平台：把 video / cover / 文案.txt 手动上传到对应创作中心'],
  },
  {
    id: 'douyin',
    displayName: '抖音',
    titleMaxChars: 30,
    descriptionMaxChars: 1000,
    maxTags: 5,
    tagMaxChars: 20,
    videoHint: '常见为竖屏 9:16 或横屏 16:9 的 MP4',
    tips: ['标题尽量简短、前置重点', '话题可以 #标签 形式写在简介里', '发布时在平台内选择封面、合集与可见范围'],
  },
  {
    id: 'xiaohongshu',
    displayName: '小红书',
    titleMaxChars: 20,
    descriptionMaxChars: 1000,
    maxTags: 10,
    tagMaxChars: 15,
    videoHint: '常见为竖屏 3:4 或 9:16 的 MP4',
    tips: ['标题口语化、带情绪或数字更易点击', '正文分段并用 emoji 或符号分隔', '首图/封面影响点击率，建议单独选择封面素材'],
  },
  {
    id: 'shipinhao',
    displayName: '视频号',
    titleMaxChars: 30,
    descriptionMaxChars: 1000,
    maxTags: 10,
    tagMaxChars: 20,
    videoHint: '常见为竖屏 9:16 的 MP4',
    tips: ['简介可引导点赞/关注/转发', '发布时在平台内设置合集与原创声明'],
  },
  {
    id: 'bilibili',
    displayName: 'B 站',
    titleMaxChars: 80,
    descriptionMaxChars: 2000,
    maxTags: 12,
    tagMaxChars: 20,
    videoHint: '常见为横屏 16:9 的 MP4',
    tips: ['标题可带【】前缀标注系列或主题', '投稿时选择分区与标签，自定义封面更利于推荐'],
  },
];

export const PUBLISH_PLATFORM_IDS = PUBLISH_PLATFORMS.map((p) => p.id) as [PublishPlatformId, ...PublishPlatformId[]];

export function getPublishPlatform(id: string): PublishPlatformPreset {
  return PUBLISH_PLATFORMS.find((p) => p.id === id) ?? PUBLISH_PLATFORMS[0];
}

export type PublishCheckLevel = 'error' | 'warning' | 'info';

export interface PublishCheckItem {
  level: PublishCheckLevel;
  field?: string;
  message: string;
}

export interface PublishMetadata {
  platform: string;
  title: string;
  description: string;
  tags: string[];
  scheduledAt?: string | null;
  /** 是否已有封面：true=已选封面素材 / false=确认没有封面 / undefined=尚未确定（将尝试从成片抽帧） */
  hasCover?: boolean;
}

/**
 * 发布前检查（纯本地规则）：
 * - error 会阻止生成发布包（结构性缺失）；
 * - warning 只提示，用户可继续生成发布包后自行调整平台内的文案。
 */
export function checkPublishMetadata(meta: PublishMetadata): PublishCheckItem[] {
  const preset = getPublishPlatform(meta.platform);
  const items: PublishCheckItem[] = [];
  const title = (meta.title ?? '').trim();
  const description = (meta.description ?? '').trim();
  const tags = (meta.tags ?? []).map((t) => String(t).trim()).filter(Boolean);

  if (!PUBLISH_PLATFORMS.some((p) => p.id === meta.platform)) {
    items.push({ level: 'warning', field: 'platform', message: `未知平台「${meta.platform}」，按通用发布包预设检查` });
  }

  if (!title) {
    items.push({ level: 'error', field: 'title', message: '标题不能为空，请先填写作品标题' });
  } else if (title.length > preset.titleMaxChars) {
    items.push({
      level: 'warning',
      field: 'title',
      message: `标题 ${title.length} 字，超过「${preset.displayName}」本地预设的 ${preset.titleMaxChars} 字（平台规则可能变化，可继续生成后在上传时删减）`,
    });
  }

  if (description.length > preset.descriptionMaxChars) {
    items.push({
      level: 'warning',
      field: 'description',
      message: `简介 ${description.length} 字，超过本地预设的 ${preset.descriptionMaxChars} 字，上传时可能需要删减`,
    });
  }

  if (tags.length > preset.maxTags) {
    items.push({
      level: 'warning',
      field: 'tags',
      message: `标签 ${tags.length} 个，超过本地预设的 ${preset.maxTags} 个，上传时可能需要删减`,
    });
  }
  const longTags = tags.filter((t) => t.length > preset.tagMaxChars);
  if (longTags.length) {
    items.push({
      level: 'warning',
      field: 'tags',
      message: `有 ${longTags.length} 个标签超过本地预设的 ${preset.tagMaxChars} 字：${longTags.slice(0, 3).join('、')}`,
    });
  }
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const t of tags) {
    if (seen.has(t)) dup.add(t);
    seen.add(t);
  }
  if (dup.size) {
    items.push({ level: 'warning', field: 'tags', message: `标签重复：${[...dup].slice(0, 5).join('、')}` });
  }

  if (meta.scheduledAt) {
    if (Number.isNaN(Date.parse(meta.scheduledAt))) {
      items.push({ level: 'error', field: 'scheduledAt', message: '定时发布时间格式无法识别' });
    } else if (Date.parse(meta.scheduledAt) < Date.now()) {
      items.push({ level: 'warning', field: 'scheduledAt', message: '定时发布时间早于当前时间，仅作记录' });
    }
  }

  if (meta.hasCover === false) {
    items.push({ level: 'warning', field: 'cover', message: '当前没有封面：请选择一张图片素材作为封面，或在生成发布包时由成片抽帧补上' });
  } else if (meta.hasCover === undefined) {
    items.push({ level: 'info', field: 'cover', message: '未选择封面素材：生成发布包时会尝试从成片抽帧；失败会提示你补选封面' });
  }

  items.push({
    level: 'info',
    field: 'manual',
    message: '本工具不会登录或自动上传到任何平台：生成发布包后请手动上传，再回到这里标记「已发布」',
  });
  return items;
}

export interface PublishPackage {
  /** 待发布视频文件绝对路径 */
  videoPath: string;
  coverPath?: string | null;
  platform?: string;
  accountAlias?: string;
  projectName?: string;
  title: string;
  description: string;
  tags: string[];
  scheduledAt?: string | null;
  videoInfo?: { width?: number | null; height?: number | null; durationMs?: number | null; byteSize?: number };
}

export interface PublishAdapterContext {
  /** 发布包输出目录 */
  outputDir: string;
  /** 平台账号别名（仅写入元数据，不涉及登录） */
  accountAlias?: string;
  onLog?: (line: string) => void;
  /** 生成时间（测试可注入固定值） */
  generatedAt?: string;
  /** 调用方在打包前已知的问题（例如未能从成片抽帧生成封面），会一并写入 publish.json 与检查清单 */
  extraWarnings?: string[];
}

export interface PublishPackageResult {
  packageDir: string;
  /** 相对 packageDir 的文件名列表 */
  files: string[];
  /** 打包阶段的问题（如缺少封面）；不阻塞生成，但会写进 publish.json 与检查清单 */
  warnings: string[];
  hasCover: boolean;
}

export interface PublishAdapter {
  readonly id: string;
  readonly displayName: string;
  /** 把成片与元数据整理成平台所需的发布包（不接触账号） */
  buildPackage(pkg: PublishPackage, ctx: PublishAdapterContext): Promise<PublishPackageResult>;
  /** 半自动：打开或填写平台发布页，由人工确认最终提交（预留，当前未实现自动提交） */
  submit?(pkg: PublishPackage, ctx: PublishAdapterContext): Promise<{ externalUrl?: string; needsManualConfirm: boolean }>;
}

/** 通用本地发布包：video.<ext> + cover.<ext> + publish.json + 文案.txt + 发布检查清单.txt */
export class ManualPublishAdapter implements PublishAdapter {
  readonly id = 'manual';
  readonly displayName = '本地发布包（人工上传 + 应用内确认）';

  async buildPackage(pkg: PublishPackage, ctx: PublishAdapterContext): Promise<PublishPackageResult> {
    const platformId = pkg.platform || 'generic';
    const preset = getPublishPlatform(platformId);
    const title = (pkg.title ?? '').trim();
    const description = (pkg.description ?? '').trim();
    const tags = (pkg.tags ?? []).map((t) => String(t).trim()).filter(Boolean);
    const warnings: string[] = [...(ctx.extraWarnings ?? [])];

    fs.rmSync(ctx.outputDir, { recursive: true, force: true });
    fs.mkdirSync(ctx.outputDir, { recursive: true });
    const files: string[] = [];

    const videoExt = (path.extname(pkg.videoPath) || '.mp4').toLowerCase();
    const videoName = `video${videoExt}`;
    fs.copyFileSync(pkg.videoPath, path.join(ctx.outputDir, videoName));
    files.push(videoName);

    let coverName: string | null = null;
    if (pkg.coverPath && fs.existsSync(pkg.coverPath) && fs.statSync(pkg.coverPath).isFile()) {
      coverName = `cover${(path.extname(pkg.coverPath) || '.jpg').toLowerCase()}`;
      fs.copyFileSync(pkg.coverPath, path.join(ctx.outputDir, coverName));
      files.push(coverName);
    } else if (pkg.coverPath) {
      warnings.push('指定的封面文件不存在，发布包未包含封面');
    }

    const hasCover = coverName !== null;
    const meta = {
      generator: 'lumenrealm-workbench',
      note: '半自动发布：本工具不登录平台、不自动上传；请手动上传本目录内容后在应用内确认已发布',
      platform: preset.id,
      platformName: preset.displayName,
      accountAlias: pkg.accountAlias || ctx.accountAlias || '',
      projectName: pkg.projectName ?? '',
      title,
      description,
      tags,
      scheduledAt: pkg.scheduledAt ?? null,
      hasCover,
      coverFile: coverName,
      videoFile: videoName,
      video: pkg.videoInfo ?? null,
      warnings: [...warnings],
      generatedAt: ctx.generatedAt ?? new Date().toISOString(),
      platformPresetNote: '平台字符/数量预设为本地经验值，非平台官方实时规则',
    };
    fs.writeFileSync(path.join(ctx.outputDir, 'publish.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
    files.push('publish.json');

    const copyText = `${title}\n\n${description}\n\n${tags.map((t) => `#${t}`).join(' ')}\n`.replace(/\n{3,}/g, '\n\n');
    fs.writeFileSync(path.join(ctx.outputDir, '文案.txt'), copyText, 'utf8');
    files.push('文案.txt');

    const checks = checkPublishMetadata({
      platform: preset.id,
      title,
      description,
      tags,
      scheduledAt: pkg.scheduledAt ?? null,
      hasCover,
    });
    const checkLines = [
      `发布检查清单 · ${preset.displayName}`,
      `生成时间：${meta.generatedAt}`,
      `平台预设说明：${preset.videoHint}（本地经验值，非平台官方实时规则）`,
      '',
      ...checks.map((c) => `[${c.level === 'error' ? '必须处理' : c.level === 'warning' ? '注意' : '提示'}] ${c.message}`),
      '',
      '手动上传步骤建议：',
      '1. 打开对应平台创作中心，选择视频文件为 video.*；',
      '2. 按「文案.txt」填写标题、简介与标签；',
      '3. 如需封面，上传 cover.*（没有封面文件时请在平台内选择一帧或补选封面素材后重新生成发布包）；',
      '4. 发布完成后回到本应用「发布」页填写作品链接并标记为已发布。',
      '',
    ];
    fs.writeFileSync(path.join(ctx.outputDir, '发布检查清单.txt'), checkLines.join('\n'), 'utf8');
    files.push('发布检查清单.txt');

    ctx.onLog?.(`发布包已生成：${ctx.outputDir}（${files.length} 个文件${hasCover ? '' : '，无封面'}）`);
    return { packageDir: ctx.outputDir, files, warnings, hasCover };
  }
}
