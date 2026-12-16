import type { AppConfig } from '../config.ts';
import type { Db } from '../db/connection.ts';
import type { Generation, TakeKind } from '../db/models.ts';
import { getAsset, getGeneration, getNode, insertTake, updateGeneration, updateNode } from '../db/repositories/canvas.ts';
import { getProviderConfig } from '../db/repositories/outputs.ts';
import { getShotTake, setShotTake } from '../db/repositories/shots.ts';
import { markDirty } from './graph.ts';
import { nowIso } from '../ids.ts';
import { ProviderError, isProviderError } from '../../../providers/src/errors.ts';
import type { ProviderRegistry } from '../../../providers/src/registry.ts';
import type {
  AssetRef,
  GenerationProvider,
  GenerationRequest,
  GenerationResult,
  ImageRequest,
  ProviderContext,
  TtsRequest,
  VideoRequest,
} from '../../../providers/src/types.ts';
import type { AssetStore } from './asset-store.ts';
import type { SecretStore } from './secrets.ts';

export interface QueueDeps {
  db: Db;
  config: AppConfig;
  secrets: SecretStore;
  registry: ProviderRegistry;
  assets: AssetStore;
  exportRunner: (exportId: string, signal?: AbortSignal) => Promise<void>;
  log?: (message: string) => void;
}

const NODE_KIND_TO_TAKE_KIND: Record<string, TakeKind> = { image: 'image', video: 'video', tts: 'audio' };
const TAKE_KIND_TO_SHOT_ROLE: Record<TakeKind, 'image' | 'video' | 'audio' | 'subtitle'> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  subtitle: 'subtitle',
};

/**
 * 单进程任务队列：以数据库中的 status='queued' 行为唯一事实来源，串行执行。
 * - 生成任务：调用 Provider → 产物入库 → 追加 Take → 更新节点当前 Take 并标脏下游（不自动重跑下游）
 * - 导出任务：交给 exportRunner（渲染 MP4 / 剪映草稿）
 */
export class TaskQueue {
  private chain: Promise<void> = Promise.resolve();
  private controllers = new Map<string, AbortController>();
  private readonly log: (message: string) => void;

  constructor(private readonly deps: QueueDeps) {
    this.log = deps.log ?? ((m) => console.log(`[queue] ${m}`));
  }

  /** 启动时调用：把上次进程遗留的 running 任务标为中断失败，然后继续处理 queued 任务 */
  start(): number {
    const now = nowIso();
    const interrupted = this.deps.db
      .prepare(`UPDATE generations SET status = 'failed', error_code = 'INTERRUPTED', error_message = '服务重启导致任务中断，可重试', finished_at = ? WHERE status = 'running'`)
      .run(now);
    this.deps.db
      .prepare(`UPDATE exports SET status = 'failed', error_message = '服务重启导致任务中断，可重试', finished_at = ? WHERE status = 'running'`)
      .run(now);
    this.kick();
    return Number(interrupted.changes);
  }

  enqueueGeneration(generationId: string): void {
    void generationId;
    this.kick();
  }

  enqueueExport(exportId: string): void {
    void exportId;
    this.kick();
  }

  /** 取消：排队中直接置为 canceled；执行中则中止 Provider 调用 */
  cancelGeneration(generationId: string): boolean {
    const gen = getGeneration(this.deps.db, generationId);
    if (!gen) return false;
    if (gen.status === 'queued') {
      updateGeneration(this.deps.db, generationId, { status: 'canceled', errorCode: 'CANCELED', errorMessage: '用户取消', finishedAt: nowIso() });
      return true;
    }
    if (gen.status === 'running') {
      const controller = this.controllers.get(generationId);
      if (controller) controller.abort();
      return true;
    }
    return false;
  }

  cancelExport(exportId: string): boolean {
    const ctrl = this.controllers.get(`export:${exportId}`);
    const row = this.deps.db.prepare('SELECT status FROM exports WHERE id = ?').get(exportId) as { status: string } | undefined;
    if (!row) return false;
    if (row.status === 'queued') {
      this.deps.db.prepare(`UPDATE exports SET status = 'canceled', error_message = '用户取消', finished_at = ? WHERE id = ?`).run(nowIso(), exportId);
      return true;
    }
    if (row.status === 'running' && ctrl) {
      ctrl.abort();
      return true;
    }
    return false;
  }

  /** 当前队列（含正在执行的任务）全部完成时 resolve；期间若有新任务排入，继续等到新任务也完成 */
  async whenIdle(): Promise<void> {
    let chain: Promise<void>;
    do {
      chain = this.chain;
      await chain;
    } while (chain !== this.chain);
  }

  private kick(): void {
    this.chain = this.chain
      .then(() => this.drain())
      .catch((err) => this.log(`队列异常：${(err as Error).stack ?? err}`));
  }

  private async drain(): Promise<void> {
    const { db } = this.deps;
    for (;;) {
      const gen = db.prepare(`SELECT id FROM generations WHERE status = 'queued' ORDER BY queued_at, id LIMIT 1`).get() as { id: string } | undefined;
      if (gen) {
        await this.runGeneration(gen.id);
        continue;
      }
      const exp = db.prepare(`SELECT id FROM exports WHERE status = 'queued' ORDER BY queued_at, id LIMIT 1`).get() as { id: string } | undefined;
      if (exp) {
        await this.runExport(exp.id);
        continue;
      }
      break;
    }
  }

  private async runExport(exportId: string): Promise<void> {
    const controller = new AbortController();
    this.controllers.set(`export:${exportId}`, controller);
    try {
      await this.deps.exportRunner(exportId, controller.signal);
    } catch (err) {
      this.log(`导出任务 ${exportId} 异常：${(err as Error).message}`);
    } finally {
      this.controllers.delete(`export:${exportId}`);
    }
  }

  private assetRef(assetId: string): AssetRef | undefined {
    const asset = getAsset(this.deps.db, assetId);
    if (!asset) return undefined;
    return { type: 'file', path: this.deps.assets.absolutePath(asset), mimeType: asset.mimeType };
  }

  /** 由生成记录（参数 + 上游快照）重建 Provider 请求，保证记录自包含、可复现 */
  buildRequest(gen: Generation): GenerationRequest {
    const params = gen.params as Record<string, any>;
    const inputs = gen.inputs as Record<string, any>;
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
    const charRefs = ((inputs.characterAssetIds as string[] | undefined) ?? []).map((id) => this.assetRef(id)).filter((r): r is AssetRef => Boolean(r));
    const seed = gen.seed === null || gen.seed === undefined ? undefined : gen.seed;

    if (gen.kind === 'image') {
      const upImages = ((inputs.upstreamImageAssetIds as string[] | undefined) ?? []).map((id) => this.assetRef(id)).filter((r): r is AssetRef => Boolean(r));
      const refs = [...charRefs, ...upImages];
      const req: ImageRequest = {
        kind: 'image',
        model: gen.modelId,
        prompt: gen.prompt,
        negativePrompt: gen.negativePrompt || undefined,
        seed,
        width: num(params.width),
        height: num(params.height),
        aspectRatio: typeof params.aspectRatio === 'string' ? params.aspectRatio : undefined,
        count: num(params.count),
        quality: params.quality === 'draft' || params.quality === 'standard' || params.quality === 'hd' ? params.quality : undefined,
        style: typeof params.style === 'string' ? params.style : undefined,
        referenceImages: refs.length ? refs : undefined,
      };
      return req;
    }
    if (gen.kind === 'video') {
      const firstFrameId: string | undefined = inputs.firstFrameAssetId ?? (inputs.upstreamImageAssetIds as string[] | undefined)?.[0];
      const firstFrame = firstFrameId ? this.assetRef(firstFrameId) : undefined;
      const upVideos = ((inputs.upstreamVideoAssetIds as string[] | undefined) ?? []).map((id) => this.assetRef(id)).filter((r): r is AssetRef => Boolean(r));
      const req: VideoRequest = {
        kind: 'video',
        model: gen.modelId,
        prompt: gen.prompt || undefined,
        negativePrompt: gen.negativePrompt || undefined,
        seed,
        referenceImage: firstFrame,
        referenceImages: charRefs.length ? charRefs : undefined,
        durationSec: num(params.durationSec),
        resolution: typeof params.resolution === 'string' ? params.resolution : undefined,
        aspectRatio: typeof params.aspectRatio === 'string' ? params.aspectRatio : undefined,
        fps: num(params.fps),
        cameraFixed: typeof params.cameraFixed === 'boolean' ? params.cameraFixed : undefined,
      };
      void upVideos;
      return req;
    }
    const req: TtsRequest = {
      kind: 'tts',
      model: gen.modelId,
      text: gen.prompt,
      voice: typeof params.voice === 'string' ? params.voice : '',
      seed,
      language: typeof params.language === 'string' ? params.language : undefined,
      speed: num(params.speed),
      pitch: num(params.pitch),
      volume: num(params.volume),
      emotion: typeof params.emotion === 'string' ? params.emotion : undefined,
      format: params.format === 'wav' ? 'wav' : 'mp3',
    };
    return req;
  }

  private async runGeneration(generationId: string): Promise<void> {
    const { db, registry, secrets, assets } = this.deps;
    const gen = getGeneration(db, generationId);
    if (!gen || gen.status !== 'queued') return;

    const controller = new AbortController();
    this.controllers.set(generationId, controller);
    updateGeneration(db, generationId, { status: 'running', startedAt: nowIso(), progress: { phase: 'preparing', percent: 0 } });

    let lastProgressAt = 0;
    let lastPhase = '';
    const onProgress = (progress: { phase: string; percent?: number; message?: string }) => {
      const now = Date.now();
      if (progress.phase === lastPhase && now - lastProgressAt < 400) return;
      lastProgressAt = now;
      lastPhase = progress.phase;
      updateGeneration(db, generationId, { progress });
    };

    try {
      const providerConfig = getProviderConfig(db, gen.providerId);
      if (providerConfig && !providerConfig.enabled) {
        throw new ProviderError('UNSUPPORTED', '该 Provider 已在设置中停用', { retryable: false });
      }
      const provider: GenerationProvider = registry.resolve(gen.providerId, gen.kind);
      const request = this.buildRequest(gen);
      const ctx: ProviderContext = {
        apiKey: secrets.get(gen.providerId),
        baseUrl: providerConfig?.baseUrl ?? undefined,
        signal: controller.signal,
        onProgress,
        pollIntervalMs: typeof (providerConfig?.extra as any)?.pollIntervalMs === 'number' ? (providerConfig!.extra as any).pollIntervalMs : undefined,
      };
      const result: GenerationResult = await provider.generate(request, ctx);
      // Provider 可能在忽略取消信号的情况下返回结果：取消后不再确认产物
      if (controller.signal.aborted) {
        throw new ProviderError('CANCELLED', '任务已取消');
      }
      if (!result.outputs || result.outputs.length === 0) {
        throw new ProviderError('BAD_RESPONSE', 'Provider 未返回任何产物', { retryable: false });
      }

      const cost = result.cost ?? provider.estimateCost?.(request) ?? { amount: 0, currency: 'CNY' };
      const seedUsedValue = result.seedUsed ?? result.outputs[0]?.seedUsed ?? gen.seed;

      // 产物入库、Take 追加、状态更新、节点与镜头更新放在同一事务：任一步失败整体回滚，不留下半成品 Take
      db.exec('BEGIN');
      try {
        const createdTakes: Array<{ id: string; kind: TakeKind }> = [];
        for (const out of result.outputs) {
          let assetId: string | null = null;
          if (out.data) {
            const { asset } = assets.putBytes(out.data, {
              mimeType: out.mimeType,
              ext: out.ext,
              source: 'generation',
              width: out.width ?? null,
              height: out.height ?? null,
              durationMs: out.durationMs ?? null,
            });
            assetId = asset.id;
          } else if (!out.text) {
            throw new ProviderError('BAD_RESPONSE', 'Provider 返回的产物既没有二进制数据也没有文本', { retryable: false });
          }
          const take = insertTake(db, {
            generationId,
            projectId: gen.projectId,
            nodeId: gen.nodeId,
            shotId: gen.shotId,
            kind: out.kind,
            assetId,
            textContent: out.text ?? null,
            meta: {
              providerId: gen.providerId,
              modelId: gen.modelId,
              seedUsed: out.seedUsed ?? result.seedUsed ?? null,
              ...(out.meta ?? {}),
            },
          });
          createdTakes.push({ id: take.id, kind: take.kind });
        }

        updateGeneration(db, generationId, {
          status: 'succeeded',
          finishedAt: nowIso(),
          seedUsed: seedUsedValue === undefined || seedUsedValue === null ? null : String(seedUsedValue),
          providerRequestId: result.providerRequestId ?? null,
          costAmount: Number(cost.amount) || 0,
          costCurrency: cost.currency || 'CNY',
          costNote: cost.note ?? null,
          progress: { phase: 'done', percent: 100 },
          errorCode: null,
          errorMessage: null,
        });

        // 更新节点当前产物、清除自身脏标记、标脏下游（不自动重跑）
        const node = gen.nodeId ? getNode(db, gen.nodeId) : undefined;
        if (node) {
          const wantedKind = NODE_KIND_TO_TAKE_KIND[node.kind];
          const preferred = createdTakes.find((t) => t.kind === wantedKind) ?? createdTakes[0];
          if (preferred) {
            updateNode(db, node.id, { currentTakeId: preferred.id, dirty: false, dirtyReason: null, dirtyAt: null });
          }
          markDirty(db, node.id, `上游「${node.title || node.kind}」已重新生成，下游需要确认或重新生成`, { includeSelf: false });
        }

        // 镜头尚未选择该角色产物时自动选用；已选择则尊重用户选择
        if (gen.shotId) {
          for (const t of createdTakes) {
            const role = TAKE_KIND_TO_SHOT_ROLE[t.kind];
            if (role && !getShotTake(db, gen.shotId, role)) {
              setShotTake(db, gen.shotId, role, t.id);
            }
          }
        }
        db.exec('COMMIT');
      } catch (txErr) {
        db.exec('ROLLBACK');
        throw txErr;
      }
    } catch (err) {
      const canceled = controller.signal.aborted || (isProviderError(err) && err.code === 'CANCELLED');
      if (canceled) {
        updateGeneration(db, generationId, { status: 'canceled', finishedAt: nowIso(), errorCode: 'CANCELED', errorMessage: '用户取消', progress: null });
      } else if (isProviderError(err)) {
        updateGeneration(db, generationId, {
          status: 'failed',
          finishedAt: nowIso(),
          errorCode: err.code,
          errorMessage: err.message,
          progress: null,
        });
      } else {
        updateGeneration(db, generationId, {
          status: 'failed',
          finishedAt: nowIso(),
          errorCode: 'INTERNAL',
          errorMessage: (err as Error).message ?? String(err),
          progress: null,
        });
      }
      this.log(`生成任务 ${generationId} 失败：${(err as Error).message}`);
    } finally {
      this.controllers.delete(generationId);
    }
  }
}
