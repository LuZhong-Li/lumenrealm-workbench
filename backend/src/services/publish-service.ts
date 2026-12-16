import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ManualPublishAdapter,
  PUBLISH_PLATFORMS,
  checkPublishMetadata,
  getPublishPlatform,
  type PublishCheckItem,
  type PublishPlatformPreset,
} from '../../../adapters/src/index.ts';
import type { AppConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { Asset } from '../db/models.ts';
import { getAsset } from '../db/repositories/canvas.ts';
import {
  deletePublishRecord,
  getExport,
  getPublishRecord,
  getSetting,
  listPublishRecords,
  updatePublishRecord,
  type PublishRecord,
} from '../db/repositories/outputs.ts';
import { getProject } from '../db/repositories/projects.ts';
import { AppError, badRequest, notFound } from '../errors.ts';
import { nowIso } from '../ids.ts';
import type { AssetStore } from './asset-store.ts';

export type PublishStatus = PublishRecord['status'];

export const PUBLISH_STATUS_LABEL: Record<PublishStatus, string> = {
  draft: '草稿',
  package_ready: '发布包就绪',
  awaiting_confirm: '待确认',
  published: '已发布',
  failed: '失败',
  canceled: '已取消',
};

export interface PublishPackageFile {
  name: string;
  size: number;
  kind: 'video' | 'cover' | 'json' | 'text' | 'other';
  mimeType: string;
}

export interface PublishDetail {
  record: PublishRecord;
  platform: PublishPlatformPreset;
  platforms: PublishPlatformPreset[];
  package: { dir: string; files: PublishPackageFile[] } | null;
  checklist: PublishCheckItem[];
  video: { assetId: string; source: 'export' | 'videoAsset'; width: number | null; height: number | null; durationMs: number | null; byteSize: number } | null;
  videoError: string | null;
  coverAsset: { id: string; width: number | null; height: number | null; originalName: string | null } | null;
}

export interface PublishPatch {
  episodeId?: string | null;
  platform?: string;
  accountAlias?: string;
  title?: string;
  description?: string;
  tags?: string[];
  videoAssetId?: string | null;
  exportId?: string | null;
  coverAssetId?: string | null;
  scheduledAt?: string | null;
}

const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8',
};

function stateConflict(message: string): AppError {
  return new AppError(409, 'INVALID_STATE', message);
}

function fileKind(name: string): PublishPackageFile['kind'] {
  if (/^video\./i.test(name)) return 'video';
  if (/^cover\./i.test(name)) return 'cover';
  if (/\.json$/i.test(name)) return 'json';
  if (/\.txt$/i.test(name)) return 'text';
  return 'other';
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = String(raw).replace(/^#+/, '').trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/**
 * 发布流程服务：本地生成发布包（半自动），由用户在应用内人工确认。
 * 状态机：draft → package_ready → awaiting_confirm → published；package_ready/awaiting_confirm → failed；
 * draft/package_ready/awaiting_confirm/failed → canceled；failed/canceled → draft（重开）。
 * 任何情况下都不登录平台、不自动上传。
 */
export class PublishService {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly assets: AssetStore,
  ) {}

  list(projectId: string): Array<PublishRecord & { platformName: string }> {
    return listPublishRecords(this.db, projectId).map((r) => ({ ...r, platformName: getPublishPlatform(r.platform).displayName }));
  }

  requireRecord(id: string): PublishRecord {
    const record = getPublishRecord(this.db, id);
    if (!record) throw notFound('发布记录');
    return record;
  }

  /** 解析发布记录引用的成片：优先 exportId（已成功的 MP4 导出），其次 videoAssetId */
  private resolveVideo(record: PublishRecord): { asset: Asset; source: 'export' | 'videoAsset' } {
    if (record.exportId) {
      const job = getExport(this.db, record.exportId);
      if (!job || job.projectId !== record.projectId) throw badRequest('关联的导出任务不存在或不属于该项目');
      if (job.target !== 'mp4') throw badRequest('关联的导出任务不是 MP4 成片导出');
      if (job.status !== 'succeeded') {
        throw badRequest(`关联的导出任务尚未成功（当前状态：${job.status}），请等待导出完成或改用其他成片`);
      }
      if (!job.outputAssetId) throw badRequest('关联的导出任务没有成片素材');
      const asset = getAsset(this.db, job.outputAssetId);
      if (!asset) throw badRequest('关联的导出成片素材不存在');
      return { asset, source: 'export' };
    }
    if (record.videoAssetId) {
      const asset = getAsset(this.db, record.videoAssetId);
      if (!asset) throw badRequest('关联的视频素材不存在');
      if (asset.kind !== 'video') throw badRequest('关联的素材不是视频文件');
      return { asset, source: 'videoAsset' };
    }
    throw badRequest('尚未关联成片：请选择已导出的 MP4 或素材库中的视频素材');
  }

  /** 把 packagePath 限制在 data/publish 内，避免越界读写 */
  private resolveInsidePublishDir(dirPath: string): string | null {
    const base = path.resolve(this.config.publishDir);
    const resolved = path.resolve(dirPath);
    if (resolved !== base && !resolved.startsWith(base + path.sep)) return null;
    return resolved;
  }

  private removePackageDir(recordId: string): void {
    const dir = this.resolveInsidePublishDir(path.join(this.config.publishDir, recordId));
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* 清理失败不阻塞主流程，下次生成发布包时会覆盖 */
    }
  }

  /** 供项目删除时清理：删除该项目所有发布记录的发布包目录 */
  removeProjectPackages(projectId: string): void {
    for (const r of listPublishRecords(this.db, projectId)) this.removePackageDir(r.id);
  }

  private listPackageFiles(dirPath: string): { dir: string; files: PublishPackageFile[] } | null {
    const dir = this.resolveInsidePublishDir(dirPath);
    if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
    const order = (name: string) => {
      if (/^video\./i.test(name)) return 0;
      if (/^cover\./i.test(name)) return 1;
      if (name === 'publish.json') return 2;
      if (name === '文案.txt') return 3;
      if (name === '发布检查清单.txt') return 4;
      return 5;
    };
    const files = fs
      .readdirSync(dir)
      .filter((name) => {
        try {
          return fs.statSync(path.join(dir, name)).isFile();
        } catch {
          return false;
        }
      })
      .map((name) => {
        const stat = fs.statSync(path.join(dir, name));
        const ext = name.split('.').pop()?.toLowerCase() ?? '';
        return { name, size: stat.size, kind: fileKind(name), mimeType: MIME_BY_EXT[ext] ?? 'application/octet-stream' };
      })
      .sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name));
    return { dir, files };
  }

  detail(id: string): PublishDetail {
    const record = this.requireRecord(id);
    const preset = getPublishPlatform(record.platform);

    let video: PublishDetail['video'] = null;
    let videoError: string | null = null;
    try {
      const resolved = this.resolveVideo(record);
      video = {
        assetId: resolved.asset.id,
        source: resolved.source,
        width: resolved.asset.width,
        height: resolved.asset.height,
        durationMs: resolved.asset.durationMs,
        byteSize: resolved.asset.byteSize,
      };
    } catch (err) {
      videoError = err instanceof Error ? err.message : String(err);
    }

    const cover = record.coverAssetId ? getAsset(this.db, record.coverAssetId) : undefined;
    const coverAsset = cover ? { id: cover.id, width: cover.width, height: cover.height, originalName: cover.originalName } : null;

    const pkg = record.packagePath ? this.listPackageFiles(record.packagePath) : null;
    const hasCover = record.coverAssetId ? true : pkg ? pkg.files.some((f) => f.kind === 'cover') : undefined;

    const checklist = checkPublishMetadata({
      platform: record.platform,
      title: record.title,
      description: record.description,
      tags: record.tags,
      scheduledAt: record.scheduledAt,
      hasCover,
    });
    if (video) {
      // 成片已解析：不需要额外提示
    } else if (record.exportId || record.videoAssetId) {
      checklist.unshift({ level: 'error', field: 'video', message: videoError ?? '关联的成片不可用' });
    } else {
      checklist.unshift({ level: 'warning', field: 'video', message: videoError ?? '尚未关联成片' });
    }
    if (record.status === 'published' && record.externalUrl) {
      checklist.unshift({ level: 'info', field: 'published', message: `已标记发布：${record.externalUrl}` });
    }
    if (record.errorMessage && (record.status === 'failed' || record.status === 'canceled')) {
      checklist.unshift({ level: 'warning', field: 'status', message: `最近失败/取消原因：${record.errorMessage}` });
    }

    return {
      record,
      platform: preset,
      platforms: PUBLISH_PLATFORMS,
      package: pkg,
      checklist,
      video,
      videoError,
      coverAsset,
    };
  }

  /** 从成片抽帧生成封面（临时文件）；未找到 ffmpeg 或抽帧失败返回 null，由调用方给出明确警告 */
  private extractCoverFrame(videoAbs: string, outPath: string): Promise<string | null> {
    return new Promise((resolve) => {
      const ffmpegPath = getSetting<string>(this.db, 'ffmpegPath', '') || this.config.ffmpegPath;
      const attempts = ['0.5', '0'];
      let index = 0;
      const tryNext = () => {
        if (index >= attempts.length) {
          try {
            fs.rmSync(outPath, { force: true });
          } catch {
            /* ignore */
          }
          resolve(null);
          return;
        }
        const seek = attempts[index++];
        try {
          fs.rmSync(outPath, { force: true });
        } catch {
          /* ignore */
        }
        try {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
        } catch {
          resolve(null);
          return;
        }
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          if (ok && fs.existsSync(outPath) && fs.statSync(outPath).size > 0) resolve(outPath);
          else tryNext();
        };
        let child;
        try {
          child = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', seek, '-i', videoAbs, '-frames:v', '1', '-q:v', '3', outPath], {
            windowsHide: true,
          });
        } catch {
          resolve(null);
          return;
        }
        timer = setTimeout(() => {
          try {
            child.kill();
          } catch {
            /* ignore */
          }
          finish(false);
        }, 15_000);
        child.on('error', () => finish(false));
        child.on('close', (code) => finish(code === 0));
      };
      tryNext();
    });
  }

  async buildPackage(id: string, opts: { coverAssetId?: string | null } = {}): Promise<PublishDetail> {
    const record = this.requireRecord(id);
    if (record.status !== 'draft' && record.status !== 'package_ready') {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，只有草稿或发布包就绪的记录可以生成发布包`);
    }

    const effectiveCoverId = opts.coverAssetId !== undefined ? opts.coverAssetId : record.coverAssetId;
    let coverAsset: Asset | undefined;
    if (effectiveCoverId) {
      coverAsset = getAsset(this.db, effectiveCoverId);
      if (!coverAsset) throw badRequest('封面素材不存在');
      if (coverAsset.kind !== 'image') throw badRequest('封面素材必须是图片');
    }

    const checks = checkPublishMetadata({
      platform: record.platform,
      title: record.title,
      description: record.description,
      tags: record.tags,
      scheduledAt: record.scheduledAt,
      hasCover: effectiveCoverId ? true : undefined,
    });
    const errors = checks.filter((c) => c.level === 'error');
    if (errors.length) throw badRequest(errors.map((e) => e.message).join('；'));

    const { asset: videoAsset } = this.resolveVideo(record);
    const videoAbs = this.assets.absolutePath(videoAsset);
    if (!fs.existsSync(videoAbs)) throw badRequest('成片文件不存在（素材库文件缺失），请重新导出或更换成片');

    const project = getProject(this.db, record.projectId);
    const warnings: string[] = [];
    const outputDir = path.join(this.config.publishDir, record.id);
    const tmpCover = path.join(this.config.tmpDir, `publish_cover_${record.id}.jpg`);
    let coverPath: string | null = null;

    try {
      if (coverAsset) {
        coverPath = this.assets.absolutePath(coverAsset);
        if (!fs.existsSync(coverPath)) throw badRequest('封面素材文件缺失');
      } else {
        const extracted = await this.extractCoverFrame(videoAbs, tmpCover);
        if (extracted) {
          coverPath = extracted;
        } else {
          warnings.push('未生成封面：未能从成片抽帧（未找到 ffmpeg 或抽帧失败）。请上传一张图片素材作为封面后重新生成发布包。');
        }
      }

      const adapter = new ManualPublishAdapter();
      const logs: string[] = [];
      const result = await adapter.buildPackage(
        {
          videoPath: videoAbs,
          coverPath,
          platform: record.platform,
          accountAlias: record.accountAlias,
          projectName: project?.name ?? '',
          title: record.title,
          description: record.description,
          tags: record.tags,
          scheduledAt: record.scheduledAt,
          videoInfo: {
            width: videoAsset.width,
            height: videoAsset.height,
            durationMs: videoAsset.durationMs,
            byteSize: videoAsset.byteSize,
          },
        },
        {
          outputDir,
          accountAlias: record.accountAlias,
          generatedAt: nowIso(),
          extraWarnings: warnings,
          onLog: (line) => logs.push(line),
        },
      );

      // 明确记录「没有封面」的警告，避免把缺封面的发布包伪装成完整成功
      const finalWarnings = [...warnings, ...result.warnings];
      if (!result.hasCover && !finalWarnings.some((w) => w.includes('封面'))) {
        finalWarnings.push('未生成封面：发布包内没有 cover 图片，请选择封面素材后重新生成发布包');
      }
      updatePublishRecord(this.db, record.id, {
        status: 'package_ready',
        packagePath: result.packageDir,
        warnings: finalWarnings,
        errorMessage: null,
        coverAssetId: opts.coverAssetId !== undefined ? opts.coverAssetId : undefined,
      });
    } finally {
      try {
        fs.rmSync(tmpCover, { force: true });
      } catch {
        /* ignore */
      }
    }
    return this.detail(id);
  }

  awaitConfirm(id: string): PublishDetail {
    const record = this.requireRecord(id);
    if (record.status !== 'package_ready') {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，只有发布包就绪的记录可以标记为待确认`);
    }
    updatePublishRecord(this.db, id, { status: 'awaiting_confirm', errorMessage: null });
    return this.detail(id);
  }

  confirm(id: string, input: { externalUrl?: string | null } = {}): PublishDetail {
    const record = this.requireRecord(id);
    if (record.status !== 'package_ready' && record.status !== 'awaiting_confirm') {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，请先生成发布包再确认已发布`);
    }
    const url = (input.externalUrl ?? '').trim();
    if (url) {
      if (url.length > 1000) throw badRequest('作品链接过长（最多 1000 字符）');
      if (!/^https?:\/\/\S+$/i.test(url)) throw badRequest('作品链接需为 http:// 或 https:// 开头的地址');
    }
    updatePublishRecord(this.db, id, {
      status: 'published',
      externalUrl: url || null,
      publishedAt: nowIso(),
      errorMessage: null,
    });
    return this.detail(id);
  }

  fail(id: string, input: { errorMessage?: string | null } = {}): PublishDetail {
    const record = this.requireRecord(id);
    if (record.status !== 'package_ready' && record.status !== 'awaiting_confirm') {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，只有发布包就绪或待确认的记录可以标记失败`);
    }
    const message = (input.errorMessage ?? '').trim() || '手动标记为失败';
    if (message.length > 500) throw badRequest('失败原因过长（最多 500 字符）');
    updatePublishRecord(this.db, id, { status: 'failed', errorMessage: message });
    return this.detail(id);
  }

  cancel(id: string): PublishDetail {
    const record = this.requireRecord(id);
    if (!['draft', 'package_ready', 'awaiting_confirm', 'failed'].includes(record.status)) {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，无法取消`);
    }
    updatePublishRecord(this.db, id, { status: 'canceled' });
    return this.detail(id);
  }

  reopen(id: string): PublishDetail {
    const record = this.requireRecord(id);
    if (record.status !== 'failed' && record.status !== 'canceled') {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，只有失败或已取消的记录可以重新打开`);
    }
    this.removePackageDir(record.id);
    updatePublishRecord(this.db, id, {
      status: 'draft',
      packagePath: null,
      warnings: [],
      errorMessage: null,
      externalUrl: null,
      publishedAt: null,
    });
    return this.detail(id);
  }

  update(id: string, patch: PublishPatch): PublishDetail {
    const record = this.requireRecord(id);
    if (record.status !== 'draft' && record.status !== 'package_ready') {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，只有草稿或发布包就绪的记录可以编辑`);
    }
    if (patch.episodeId) {
      const row = this.db.prepare('SELECT project_id AS projectId FROM episodes WHERE id = ?').get(patch.episodeId) as { projectId: string } | undefined;
      if (!row || row.projectId !== record.projectId) throw badRequest('指定的集不存在或不属于该项目');
    }
    if (patch.exportId) {
      const job = getExport(this.db, patch.exportId);
      if (!job || job.projectId !== record.projectId) throw badRequest('导出任务不存在或不属于该项目');
    }
    if (patch.videoAssetId) {
      const asset = getAsset(this.db, patch.videoAssetId);
      if (!asset) throw badRequest('videoAssetId 对应的素材不存在');
      if (asset.kind !== 'video') throw badRequest('videoAssetId 对应的素材不是视频');
    }
    if (patch.coverAssetId) {
      const asset = getAsset(this.db, patch.coverAssetId);
      if (!asset) throw badRequest('封面素材不存在');
      if (asset.kind !== 'image') throw badRequest('封面素材必须是图片');
    }
    if (patch.scheduledAt) {
      if (Number.isNaN(Date.parse(patch.scheduledAt))) throw badRequest('scheduledAt 时间格式无法识别');
    }
    if (patch.platform !== undefined && !PUBLISH_PLATFORMS.some((p) => p.id === patch.platform)) {
      throw badRequest('不支持的发布平台');
    }

    const next: Partial<Omit<PublishRecord, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>> = {};
    if (patch.episodeId !== undefined) next.episodeId = patch.episodeId || null;
    if (patch.platform !== undefined) next.platform = patch.platform;
    if (patch.accountAlias !== undefined) next.accountAlias = patch.accountAlias;
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.description !== undefined) next.description = patch.description;
    if (patch.tags !== undefined) next.tags = normalizeTags(patch.tags);
    if (patch.videoAssetId !== undefined) next.videoAssetId = patch.videoAssetId || null;
    if (patch.exportId !== undefined) next.exportId = patch.exportId || null;
    if (patch.coverAssetId !== undefined) next.coverAssetId = patch.coverAssetId || null;
    if (patch.scheduledAt !== undefined) next.scheduledAt = patch.scheduledAt || null;

    // 已生成发布包的记录被修改后：内容与发布包不再一致，退回草稿并清除旧发布包
    if (record.status === 'package_ready') {
      this.removePackageDir(record.id);
      next.status = 'draft';
      next.packagePath = null;
      next.warnings = [];
    }
    updatePublishRecord(this.db, id, next);
    return this.detail(id);
  }

  remove(id: string): boolean {
    const record = this.requireRecord(id);
    if (!['draft', 'package_ready', 'failed', 'canceled'].includes(record.status)) {
      throw stateConflict(`当前状态为「${PUBLISH_STATUS_LABEL[record.status]}」，无法删除；请先取消（已发布记录保留作为历史）`);
    }
    this.removePackageDir(record.id);
    return deletePublishRecord(this.db, id);
  }

  /** 发布包文件绝对路径（限定在发布包目录内，防路径穿越） */
  filePath(id: string, name: string): { abs: string; name: string; mimeType: string } {
    const record = this.requireRecord(id);
    if (!record.packagePath) throw notFound('发布包文件');
    const dir = this.resolveInsidePublishDir(record.packagePath);
    if (!dir) throw notFound('发布包文件');
    if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0') || path.basename(name) !== name) {
      throw badRequest('文件名不合法');
    }
    const abs = path.join(dir, name);
    if (!abs.startsWith(dir + path.sep)) throw badRequest('文件名不合法');
    let stat: fs.Stats;
    try {
      stat = fs.statSync(abs);
    } catch {
      throw notFound('发布包文件');
    }
    if (!stat.isFile()) throw notFound('发布包文件');
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    return { abs, name, mimeType: MIME_BY_EXT[ext] ?? 'application/octet-stream' };
  }
}
