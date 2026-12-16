import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { Asset } from '../db/models.ts';
import { getAsset, getAssetBySha, insertAsset, setAssetTags } from '../db/repositories/canvas.ts';
import { AppError, badRequest } from '../errors.ts';

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'application/x-subrip': 'srt',
  'text/plain': 'txt',
};

const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  srt: 'application/x-subrip',
  txt: 'text/plain',
};

export function mimeFromFilename(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return EXT_MIME[ext] ?? 'application/octet-stream';
}

/** 可内联在页面里安全展示的类型（其余一律按附件下载并加沙箱 CSP） */
export function isInlineSafeMime(mimeType: string): boolean {
  return /^(image\/(png|jpeg|webp|gif)|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+|application\/x-subrip)$/i.test(mimeType);
}

/** 明确拒绝上传的类型（可执行脚本/标记语言），避免同源存储型 XSS */
const DANGEROUS_UPLOAD_MIME = /^(text\/html|application\/xhtml\+xml|text\/javascript|application\/javascript|application\/ecmascript|text\/xml|application\/xml|x-shockwave-flash)$/i;

/**
 * 上传文件的 MIME 解析：优先按扩展名映射（不信任客户端声明的类型）；
 * 扩展名未知时才参考客户端声明，且拒绝可执行/标记类类型。
 */
export function resolveUploadMime(filename: string, declared?: string | null): string {
  const declaredNorm = declared?.trim().toLowerCase() || undefined;
  const derived = mimeFromFilename(filename);
  if (derived !== 'application/octet-stream') {
    if (DANGEROUS_UPLOAD_MIME.test(derived)) throw badRequest(`不支持上传该类型的文件：${derived}`);
    return derived;
  }
  if (!declaredNorm) return 'application/octet-stream';
  if (DANGEROUS_UPLOAD_MIME.test(declaredNorm)) throw badRequest(`不支持上传该类型的文件：${declaredNorm}`);
  if (/^(image|video|audio)\/[a-z0-9.+-]+$/.test(declaredNorm)) return declaredNorm;
  return 'application/octet-stream';
}

export interface AssetReferences {
  takes: number;
  characterAssets: number;
  exports: number;
  publishRecords: number;
  total: number;
}

/** 统计素材被哪些记录引用：被引用的素材不允许删除，避免 Take / 导出记录静默失效 */
export function assetReferences(db: Db, assetId: string): AssetReferences {
  const count = (sql: string) => Number((db.prepare(sql).get(assetId) as { c: number }).c);
  const takes = count('SELECT COUNT(*) AS c FROM takes WHERE asset_id = ?');
  const characterAssets = count('SELECT COUNT(*) AS c FROM character_assets WHERE asset_id = ?');
  const exportsCount = count('SELECT COUNT(*) AS c FROM exports WHERE output_asset_id = ?');
  const publishRecords = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM publish_records WHERE video_asset_id = ? OR cover_asset_id = ?').get(assetId, assetId) as { c: number }).c,
  );
  return { takes, characterAssets, exports: exportsCount, publishRecords, total: takes + characterAssets + exportsCount + publishRecords };
}

function kindFromMime(mimeType: string, ext?: string): Asset['kind'] {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType === 'application/x-subrip' || ext === 'srt') return 'subtitle';
  return 'other';
}

export interface PutAssetOptions {
  mimeType: string;
  ext?: string;
  kind?: Asset['kind'];
  originalName?: string | null;
  source: Asset['source'];
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  tags?: string[];
}

/**
 * 内容哈希寻址的本地素材库：
 * 相同字节只存一份，数据库里 assets 表记录元数据，文件位于 data/assets/xx/yy/<sha256>.<ext>。
 */
export class AssetStore {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
  ) {}

  putBytes(bytes: Uint8Array, opts: PutAssetOptions): { asset: Asset; deduped: boolean } {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const existing = getAssetBySha(this.db, sha256);
    if (existing) {
      if (opts.tags?.length) setAssetTags(this.db, existing.id, [...(existing.tags ?? []), ...opts.tags]);
      return { asset: getAsset(this.db, existing.id)!, deduped: true };
    }
    const ext = (opts.ext ?? MIME_EXT[opts.mimeType] ?? 'bin').replace(/^\./, '').toLowerCase();
    const rel = path.posix.join('assets', sha256.slice(0, 2), sha256.slice(2, 4), `${sha256}.${ext}`);
    const abs = path.join(this.config.dataDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, bytes);
    const asset = insertAsset(this.db, {
      sha256,
      kind: opts.kind ?? kindFromMime(opts.mimeType, ext),
      mimeType: opts.mimeType,
      ext,
      byteSize: bytes.byteLength,
      width: opts.width ?? null,
      height: opts.height ?? null,
      durationMs: opts.durationMs ?? null,
      storagePath: rel,
      originalName: opts.originalName ?? null,
      source: opts.source,
    });
    if (opts.tags?.length) setAssetTags(this.db, asset.id, opts.tags);
    asset.tags = opts.tags ?? [];
    return { asset, deduped: false };
  }

  absolutePath(asset: Pick<Asset, 'storagePath'>): string {
    return path.join(this.config.dataDir, asset.storagePath);
  }

  readBytes(asset: Pick<Asset, 'storagePath'>): Uint8Array {
    return new Uint8Array(fs.readFileSync(this.absolutePath(asset)));
  }

  exists(asset: Pick<Asset, 'storagePath'>): boolean {
    return fs.existsSync(this.absolutePath(asset));
  }

  /** 删除未被引用的素材（表记录 + 磁盘文件）；仍被 Take / 角色卡 / 导出 / 发布记录引用时抛 409 */
  remove(assetId: string): boolean {
    const asset = getAsset(this.db, assetId);
    if (!asset) return false;
    const refs = assetReferences(this.db, assetId);
    if (refs.total > 0) {
      const parts: string[] = [];
      if (refs.takes) parts.push(`产物版本 ${refs.takes}`);
      if (refs.characterAssets) parts.push(`角色卡 ${refs.characterAssets}`);
      if (refs.exports) parts.push(`导出记录 ${refs.exports}`);
      if (refs.publishRecords) parts.push(`发布记录 ${refs.publishRecords}`);
      throw new AppError(409, 'ASSET_IN_USE', `该素材仍被引用（${parts.join('、')}），无法删除；请先解除引用或删除相关记录`);
    }
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    try {
      fs.unlinkSync(this.absolutePath(asset));
    } catch {
      /* 文件已不存在则忽略 */
    }
    return true;
  }
}

/** 从 storage_path 生成对外访问 URL */
export function assetUrl(assetId: string): string {
  return `/api/assets/${assetId}/file`;
}
