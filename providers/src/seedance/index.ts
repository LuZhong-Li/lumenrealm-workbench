import { ProviderError } from '../errors.ts';
import { assetRefToString, downloadBytes, requestJson, sleep } from '../http.ts';
import type {
  CostEstimate,
  GenerationKind,
  GenerationOutput,
  GenerationProvider,
  GenerationRequest,
  GenerationResult,
  ModelInfo,
  ProviderContext,
  ProviderInfo,
  VideoRequest,
} from '../types.ts';

const DEFAULT_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

export interface SeedanceOptions {
  /** 每秒估算费用（人民币），按分辨率区分；仅用于费用记录 */
  pricePerSecond?: { '720p'?: number; '1080p'?: number; '480p'?: number };
  baseUrl?: string;
}

interface CreateTaskResponse {
  id?: string;
  error?: { code?: string; message?: string };
}

interface TaskResponse {
  id?: string;
  model?: string;
  status?: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired' | string;
  content?: { video_url?: string; last_frame_url?: string };
  usage?: { completion_tokens?: number; total_tokens?: number };
  seed?: number;
  resolution?: string;
  ratio?: string;
  duration?: number;
  error?: { code?: string; message?: string };
}

/**
 * 火山方舟 Seedance 视频生成（异步任务：POST 创建，GET 轮询）。
 * 模型 ID 与参数范围以官方文档为准，可在设置页覆盖模型列表。
 */
export class SeedanceProvider implements GenerationProvider {
  readonly info: ProviderInfo = {
    id: 'seedance',
    displayName: '火山方舟 Seedance（视频）',
    kinds: ['video'],
    requiresApiKey: true,
    docsUrl: 'https://www.volcengine.com/docs/82379/1520757',
  };

  private readonly defaultBaseUrl: string;
  private readonly pricePerSecond: Record<string, number>;

  constructor(private readonly options: SeedanceOptions = {}) {
    this.defaultBaseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.pricePerSecond = { '480p': 0.15, '720p': 0.3, '1080p': 0.6, ...(options.pricePerSecond ?? {}) };
  }

  listModels(kind?: GenerationKind): ModelInfo[] {
    const models: ModelInfo[] = [
      {
        id: 'doubao-seedance-1-0-pro-250528',
        label: 'Seedance 1.0 Pro（文/图生视频）',
        kind: 'video',
        capabilities: { imageToVideo: true, referenceImages: true, maxDurationSec: 12, aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], resolutions: ['480p', '720p', '1080p'] },
      },
      {
        id: 'doubao-seedance-1-0-lite-t2v-250428',
        label: 'Seedance 1.0 Lite（文生视频）',
        kind: 'video',
        capabilities: { imageToVideo: false, maxDurationSec: 12, aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], resolutions: ['480p', '720p', '1080p'] },
      },
      {
        id: 'doubao-seedance-1-0-lite-i2v-250428',
        label: 'Seedance 1.0 Lite（图生视频）',
        kind: 'video',
        capabilities: { imageToVideo: true, maxDurationSec: 12, aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], resolutions: ['480p', '720p', '1080p'] },
      },
    ];
    return kind ? models.filter((m) => m.kind === kind) : models;
  }

  estimateCost(request: GenerationRequest): CostEstimate | null {
    if (request.kind !== 'video') return null;
    const seconds = request.durationSec ?? 5;
    const resolution = request.resolution ?? '720p';
    const perSecond = this.pricePerSecond[resolution] ?? this.pricePerSecond['720p'];
    return {
      amount: Math.round(perSecond * seconds * 100) / 100,
      currency: 'CNY',
      note: `按 ${resolution} 每秒 ${perSecond} 元估算（${seconds}s），以官方账单为准`,
    };
  }

  async generate(request: GenerationRequest, ctx: ProviderContext): Promise<GenerationResult> {
    if (request.kind !== 'video') throw new ProviderError('UNSUPPORTED', 'Seedance 仅支持视频请求');
    const req = request as VideoRequest;
    if (!req.prompt && !req.referenceImage) throw new ProviderError('INVALID_REQUEST', '视频生成需要 prompt 或首帧参考图', { retryable: false });
    if (!ctx.apiKey) throw new ProviderError('AUTH', '未配置 Seedance API Key，请到设置页填写', { retryable: false });

    const baseUrl = (ctx.baseUrl || this.defaultBaseUrl).replace(/\/+$/, '');
    const headers = { Authorization: `Bearer ${ctx.apiKey}`, 'Content-Type': 'application/json' };

    const content: Array<Record<string, unknown>> = [];
    if (req.prompt) content.push({ type: 'text', text: req.prompt });
    if (req.referenceImage) {
      content.push({ type: 'image_url', image_url: { url: await assetRefToString(ctx, 'seedance', req.referenceImage) }, role: 'first_frame' });
    }
    for (const extra of req.referenceImages ?? []) {
      content.push({ type: 'image_url', image_url: { url: await assetRefToString(ctx, 'seedance', extra) }, role: 'reference_image' });
    }

    const body: Record<string, unknown> = {
      model: req.model,
      content,
      ratio: req.aspectRatio || '16:9',
      duration: req.durationSec ?? 5,
      resolution: req.resolution || '720p',
      watermark: false,
    };
    if (req.seed !== undefined && req.seed >= 0) body.seed = req.seed;
    if (req.fps) body.fps = req.fps;
    if (req.cameraFixed !== undefined) body.camera_fixed = req.cameraFixed;

    ctx.onProgress?.({ phase: 'submitting', percent: 5 });
    const created = await requestJson<CreateTaskResponse>(ctx, 'seedance', `${baseUrl}/contents/generations/tasks`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (created.error || !created.id) {
      throw new ProviderError('UPSTREAM', `Seedance 创建任务失败：${created.error?.message ?? created.error?.code ?? '未返回任务 ID'}`, {
        providerCode: created.error?.code,
        retryable: false,
      });
    }
    const taskId = created.id;

    const interval = ctx.pollIntervalMs ?? 4000;
    const timeout = ctx.pollTimeoutMs ?? 15 * 60 * 1000;
    const deadline = Date.now() + timeout;
    let task: TaskResponse = {};

    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new ProviderError('TIMEOUT', `Seedance 任务超时（${Math.round(timeout / 1000)}s），任务 ID：${taskId}`, { retryable: true });
      }
      await sleep(Math.min(interval, remaining), ctx.signal);
      if (Date.now() >= deadline) {
        throw new ProviderError('TIMEOUT', `Seedance 任务超时（${Math.round(timeout / 1000)}s），任务 ID：${taskId}`, { retryable: true });
      }
      task = await requestJson<TaskResponse>(ctx, 'seedance', `${baseUrl}/contents/generations/tasks/${encodeURIComponent(taskId)}`, { method: 'GET', headers }, Math.min(120_000, Math.max(1000, deadline - Date.now())));
      const status = task.status ?? '';
      if (status === 'succeeded') break;
      if (status === 'failed' || status === 'cancelled' || status === 'canceled' || status === 'expired') {
        const code = task.error?.code ?? '';
        const message = task.error?.message ?? `任务状态 ${status}`;
        const policy = /sensitive|audit|policy|审核|敏感/i.test(`${code} ${message}`);
        throw new ProviderError(policy ? 'CONTENT_POLICY' : 'UPSTREAM', `Seedance 任务失败：${message}`, {
          providerCode: code || undefined,
          retryable: status === 'expired',
        });
      }
      if (status === 'queued') ctx.onProgress?.({ phase: 'queued', percent: 15, message: `排队中（${taskId}）` });
      else ctx.onProgress?.({ phase: 'generating', percent: 40, message: `生成中（${status}）` });
    }

    const videoUrl = task.content?.video_url;
    if (!videoUrl) throw new ProviderError('BAD_RESPONSE', 'Seedance 任务成功但未返回视频地址', { retryable: false });

    ctx.onProgress?.({ phase: 'downloading', percent: 85 });
    const bytes = await downloadBytes(ctx, 'seedance', videoUrl);
    const resolution = task.resolution ?? (req.resolution || '720p');
    const durationSec = task.duration ?? req.durationSec ?? 5;
    const outputs: GenerationOutput[] = [
      {
        kind: 'video',
        data: bytes,
        mimeType: 'video/mp4',
        ext: 'mp4',
        durationMs: Math.round(durationSec * 1000),
        seedUsed: task.seed,
        meta: { model: task.model ?? req.model, ratio: task.ratio, resolution, usage: task.usage },
      },
    ];

    const perSecond = this.pricePerSecond[resolution] ?? this.pricePerSecond['720p'];
    const estimate = this.estimateCost(req);
    return {
      outputs,
      providerRequestId: taskId,
      seedUsed: task.seed,
      cost: { amount: Math.round(perSecond * durationSec * 100) / 100, currency: 'CNY', note: estimate?.note },
      raw: { taskId, usage: task.usage, status: task.status },
    };
  }
}
