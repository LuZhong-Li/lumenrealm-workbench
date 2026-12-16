import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { Asset } from '../db/models.ts';
import { getAsset, getAssetBySha, insertAsset, setAssetTags } from '../db/repositories/canvas.ts';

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

  /** 删除表记录，并在没有其他记录引用同一文件时删除磁盘文件 */
  remove(assetId: string): boolean {
    const asset = getAsset(this.db, assetId);
    if (!asset) return false;
    const res = this.db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
    const stillReferenced = this.db.prepare('SELECT 1 FROM assets WHERE storage_path = ? LIMIT 1').get(asset.storagePath);
    if (!stillReferenced) {
      try {
        fs.unlinkSync(this.absolutePath(asset));
      } catch {
        /* 文件已不存在则忽略 */
      }
    }
    return Number(res.changes) > 0;
  }
}

/** 从 storage_path 生成对外访问 URL */
export function assetUrl(assetId: string): string {
  return `/api/assets/${assetId}/file`;
}
