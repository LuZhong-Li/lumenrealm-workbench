import fs from 'node:fs';
import path from 'node:path';
import { FfmpegError, renderMp4, RenderCancelledError, writeJianyingDraft } from '../../../adapters/src/index.ts';
import type { AppConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import { getExport, getComposition, getSetting, listCompositions, updateExport } from '../db/repositories/outputs.ts';
import { getProject } from '../db/repositories/projects.ts';
import { notFound } from '../errors.ts';
import { nowIso } from '../ids.ts';
import type { AssetStore } from './asset-store.ts';
import { ComposeService } from './compose.ts';

const MAX_LOG = 12_000;

/** 执行单个导出任务：渲染 MP4 或生成剪映草稿，并更新 exports 记录 */
export class ExportService {
  private readonly compose: ComposeService;

  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    private readonly assets: AssetStore,
  ) {
    this.compose = new ComposeService(db, config, assets);
  }

  async runExportJob(exportId: string, signal?: AbortSignal): Promise<void> {
    const job = getExport(this.db, exportId);
    if (!job || job.status !== 'queued') return;

    updateExport(this.db, exportId, { status: 'running', startedAt: nowIso() });
    const logs: string[] = [];
    let lastFlush = 0;
    const flush = (force = false) => {
      const now = Date.now();
      if (!force && now - lastFlush < 500) return;
      lastFlush = now;
      updateExport(this.db, exportId, { log: logs.join('\n').slice(-MAX_LOG) });
    };
    const log = (line: string) => {
      if (!line.trim()) return;
      logs.push(line);
      flush();
    };

    try {
      const project = getProject(this.db, job.projectId);
      if (!project) throw notFound('项目');
      const composition = job.compositionId ? getComposition(this.db, job.compositionId) : listCompositions(this.db, job.projectId)[0];
      if (!composition) throw new Error('项目里还没有时间线，无法导出');

      const burnSubtitles = job.params.burnSubtitles !== false;
      const { plan, warnings } = this.compose.buildPlan(project, composition, { burnSubtitles: job.target === 'mp4' && burnSubtitles });
      for (const w of warnings) log(`[警告] ${w}`);

      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const outDir = path.join(this.config.exportsDir, exportId);
      fs.rmSync(outDir, { recursive: true, force: true });
      fs.mkdirSync(outDir, { recursive: true });

      if (job.target === 'mp4') {
        const outputPath = path.join(outDir, `export_${stamp}.mp4`);
        const workDir = path.join(outDir, 'work');
        try {
          const result = await renderMp4(plan, {
            ffmpegPath: getSetting(this.db, 'ffmpegPath', this.config.ffmpegPath) || this.config.ffmpegPath,
            outputPath,
            workDir,
            onLog: log,
            signal,
          });
          const bytes = new Uint8Array(fs.readFileSync(outputPath));
          const { asset } = this.assets.putBytes(bytes, {
            mimeType: 'video/mp4',
            ext: 'mp4',
            source: 'export',
            originalName: `${project.name}_${stamp}.mp4`,
            width: plan.width,
            height: plan.height,
            durationMs: result.durationMs,
          });
          logs.push(`[完成] 共 ${plan.clips.length} 个片段，总时长 ${(result.durationMs / 1000).toFixed(2)}s → ${outputPath}`);
          flush(true);
          updateExport(this.db, exportId, {
            status: 'succeeded',
            outputAssetId: asset.id,
            outputPath,
            finishedAt: nowIso(),
            log: logs.join('\n').slice(-MAX_LOG),
            errorMessage: null,
          });
        } finally {
          // 无论成功、失败还是取消都清理中间文件
          try {
            fs.rmSync(workDir, { recursive: true, force: true });
          } catch {
            /* 文件句柄尚未释放时忽略，下次导出前会整体清理 outDir */
          }
        }
      } else {
        const draftDir = path.join(outDir, `jianying_draft_${stamp}`);
        const result = await writeJianyingDraft(plan, { outputDir: draftDir, onLog: log, signal });
        logs.push(`[完成] 剪映草稿共 ${plan.clips.length} 个片段 → ${result.draftDir}`);
        flush(true);
        updateExport(this.db, exportId, {
          status: 'succeeded',
          outputPath: result.draftDir,
          finishedAt: nowIso(),
          log: logs.join('\n').slice(-MAX_LOG),
          errorMessage: null,
        });
      }
    } catch (err) {
      const canceled = signal?.aborted || err instanceof RenderCancelledError;
      const message = (err as Error).message ?? String(err);
      const stderrTail = err instanceof FfmpegError && err.stderrTail ? err.stderrTail.trim().slice(-1500) : '';
      if (stderrTail) logs.push(`[ffmpeg stderr]\n${stderrTail}`);
      logs.push(canceled ? '[取消] 导出已取消' : `[失败] ${message}`);
      updateExport(this.db, exportId, {
        status: canceled ? 'canceled' : 'failed',
        errorMessage: canceled ? '用户取消' : stderrTail ? `${message}：${stderrTail.split('\n').slice(-3).join(' | ').slice(-500)}` : message,
        finishedAt: nowIso(),
        log: logs.join('\n').slice(-MAX_LOG),
      });
    }
  }
}
