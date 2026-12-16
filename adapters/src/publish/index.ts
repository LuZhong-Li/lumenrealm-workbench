/**
 * 发布适配器接口（二期实现半自动发布：生成发布包 + 人工确认）。
 * 一期只定义契约，不包含任何平台账号/上传逻辑。
 */

export interface PublishPackage {
  /** 待发布视频文件绝对路径 */
  videoPath: string;
  coverPath?: string;
  title: string;
  description: string;
  tags: string[];
  scheduledAt?: string;
}

export interface PublishAdapterContext {
  /** 发布包输出目录 */
  outputDir: string;
  /** 平台账号别名（本地管理，见二期） */
  accountAlias?: string;
  onLog?: (line: string) => void;
}

export interface PublishAdapter {
  readonly id: string;
  readonly displayName: string;
  /** 把成片与元数据整理成平台所需的发布包（不接触账号） */
  buildPackage(pkg: PublishPackage, ctx: PublishAdapterContext): Promise<{ packageDir: string; files: string[] }>;
  /** 半自动：打开或填写平台发布页，由人工确认最终提交（二期） */
  submit?(pkg: PublishPackage, ctx: PublishAdapterContext): Promise<{ externalUrl?: string; needsManualConfirm: boolean }>;
}

/** 通用手动发布包：video.mp4 + cover + publish.json + 文案.txt */
export class ManualPublishAdapter implements PublishAdapter {
  readonly id = 'manual';
  readonly displayName = '通用发布包（人工上传）';

  async buildPackage(pkg: PublishPackage, ctx: PublishAdapterContext): Promise<{ packageDir: string; files: string[] }> {
    const fs = await import('node:fs');
    const path = await import('node:path');
    fs.mkdirSync(ctx.outputDir, { recursive: true });
    const files: string[] = [];
    const videoDest = path.join(ctx.outputDir, 'video' + (path.extname(pkg.videoPath) || '.mp4'));
    fs.copyFileSync(pkg.videoPath, videoDest);
    files.push(videoDest);
    if (pkg.coverPath && fs.existsSync(pkg.coverPath)) {
      const coverDest = path.join(ctx.outputDir, 'cover' + (path.extname(pkg.coverPath) || '.jpg'));
      fs.copyFileSync(pkg.coverPath, coverDest);
      files.push(coverDest);
    }
    const meta = { title: pkg.title, description: pkg.description, tags: pkg.tags, scheduledAt: pkg.scheduledAt ?? null };
    const metaFile = path.join(ctx.outputDir, 'publish.json');
    fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2), 'utf8');
    files.push(metaFile);
    const textFile = path.join(ctx.outputDir, '文案.txt');
    const text = `${pkg.title}\n\n${pkg.description}\n\n${pkg.tags.map((t) => `#${t}`).join(' ')}\n`;
    fs.writeFileSync(textFile, text, 'utf8');
    files.push(textFile);
    ctx.onLog?.(`发布包已生成：${ctx.outputDir}`);
    return { packageDir: ctx.outputDir, files };
  }
}
