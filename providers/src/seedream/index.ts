import { ProviderError } from '../errors.ts';
import { assetRefToString, downloadBytes, requestJson } from '../http.ts';
import type {
  CostEstimate,
  GenerationKind,
  GenerationOutput,
  GenerationProvider,
  GenerationRequest,
  GenerationResult,
  ImageRequest,
  ModelInfo,
  ProviderContext,
  ProviderInfo,
} from '../types.ts';

const DEFAULT_BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';

/** 各宽高比对应的 2K 级别尺寸（Seedream 4.0 支持 WxH 写法） */
const ASPECT_SIZES: Record<string, string> = {
  '16:9': '2048x1152',
  '9:16': '1152x2048',
  '1:1': '2048x2048',
  '4:3': '1792x1344',
  '3:4': '1344x1792',
  '21:9': '2048x880',
};

export interface SeedreamOptions {
  /** 每张图估算费用（人民币），用于费用记录，默认 0.2 */
  pricePerImage?: number;
  baseUrl?: string;
}

/** 按文件头判断图片真实格式（上游可能返回 JPEG / PNG / WebP，不能一律标成 jpeg） */
function sniffImageType(bytes: Uint8Array, fallbackUrl?: string): { mimeType: string; ext: string } {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mimeType: 'image/png', ext: 'png' };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mimeType: 'image/jpeg', ext: 'jpg' };
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  const lower = (fallbackUrl ?? '').toLowerCase();
  if (/\.png(\?|$)/.test(lower)) return { mimeType: 'image/png', ext: 'png' };
  if (/\.webp(\?|$)/.test(lower)) return { mimeType: 'image/webp', ext: 'webp' };
  return { mimeType: 'image/jpeg', ext: 'jpg' };
}

interface SeedreamResponse {
  model?: string;
  created?: number;
  data?: Array<{ url?: string; b64_json?: string; size?: string; seed?: number; error?: { code?: string; message?: string } }>;
  usage?: { generated_images?: number; output_tokens?: number; total_tokens?: number };
  error?: { code?: string; message?: string };
}

/**
 * 火山方舟 Seedream 生图（POST /images/generations）。
 * 官方文档：https://www.volcengine.com/docs/82379/1541523 （模型 ID 可随版本变化，可在设置页覆盖）
 */
export class SeedreamProvider implements GenerationProvider {
  readonly info: ProviderInfo = {
    id: 'seedream',
    displayName: '火山方舟 Seedream（生图）',
    kinds: ['image'],
    requiresApiKey: true,
    docsUrl: 'https://www.volcengine.com/docs/82379/1541523',
  };

  private readonly defaultBaseUrl: string;
  private readonly pricePerImage: number;

  constructor(private readonly options: SeedreamOptions = {}) {
    this.defaultBaseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.pricePerImage = options.pricePerImage ?? 0.2;
  }

  listModels(kind?: GenerationKind): ModelInfo[] {
    const models: ModelInfo[] = [
      {
        id: 'doubao-seedream-4-0-250828',
        label: 'Seedream 4.0（文生图 / 参考图生图）',
        kind: 'image',
        capabilities: { referenceImages: true, maxCount: 1, aspectRatios: Object.keys(ASPECT_SIZES) },
      },
      {
        id: 'doubao-seedream-3-0-t2i-250415',
        label: 'Seedream 3.0（文生图）',
        kind: 'image',
        capabilities: { referenceImages: false, maxCount: 1, aspectRatios: Object.keys(ASPECT_SIZES) },
      },
    ];
    return kind ? models.filter((m) => m.kind === kind) : models;
  }

  estimateCost(request: GenerationRequest): CostEstimate {
    const count = request.kind === 'image' ? (request.count ?? 1) : 1;
    return {
      amount: Math.round(this.pricePerImage * count * 10000) / 10000,
      currency: 'CNY',
      note: `按每张 ${this.pricePerImage} 元估算，以官方账单为准`,
    };
  }

  async generate(request: GenerationRequest, ctx: ProviderContext): Promise<GenerationResult> {
    if (request.kind !== 'image') throw new ProviderError('UNSUPPORTED', 'Seedream 仅支持生图请求');
    const req = request as ImageRequest;
    if (!req.prompt || !req.prompt.trim()) throw new ProviderError('INVALID_REQUEST', '生图需要非空 prompt', { retryable: false });
    if ((req.count ?? 1) > 1) {
      throw new ProviderError('UNSUPPORTED', 'Seedream Provider 当前每次生成 1 张，请将 count 设为 1', { retryable: false });
    }
    if (!ctx.apiKey) throw new ProviderError('AUTH', '未配置 Seedream API Key，请到设置页填写', { retryable: false });

    const baseUrl = (ctx.baseUrl || this.defaultBaseUrl).replace(/\/+$/, '');
    const refs = req.referenceImages ?? [];
    const modelInfo = this.listModels('image').find((m) => m.id === req.model);
    if (refs.length > 0 && modelInfo?.capabilities?.referenceImages === false) {
      throw new ProviderError('INVALID_REQUEST', `模型 ${req.model} 不支持参考图输入，请更换模型或断开参考图上游`, { retryable: false });
    }
    const size = req.width && req.height ? `${req.width}x${req.height}` : (req.aspectRatio && ASPECT_SIZES[req.aspectRatio]) || '2048x2048';

    const body: Record<string, unknown> = {
      model: req.model,
      prompt: req.prompt,
      size,
      response_format: 'url',
      watermark: false,
    };
    if (req.seed !== undefined && req.seed >= 0) body.seed = req.seed;
    if (req.quality === 'draft') body.optimize_prompt_options = { mode: 'fast' };
    if (refs.length > 0) {
      const images: string[] = [];
      for (const ref of refs) images.push(await assetRefToString(ctx, 'seedream', ref));
      body.image = images.length === 1 ? images[0] : images;
    }

    ctx.onProgress?.({ phase: 'submitting', percent: 10 });
    const res = await requestJson<SeedreamResponse>(ctx, 'seedream', `${baseUrl}/images/generations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctx.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, 180_000);

    if (res.error) {
      throw new ProviderError('UPSTREAM', `Seedream 返回错误：${res.error.message ?? res.error.code ?? '未知'}`, {
        providerCode: res.error.code,
        retryable: false,
      });
    }
    const items = res.data ?? [];
    if (items.length === 0) throw new ProviderError('BAD_RESPONSE', 'Seedream 响应中没有图片数据', { retryable: false });

    ctx.onProgress?.({ phase: 'downloading', percent: 80 });
    const outputs: GenerationOutput[] = [];
    for (const item of items) {
      if (item.error) {
        throw new ProviderError('UPSTREAM', `Seedream 部分结果失败：${item.error.message ?? item.error.code ?? '未知'}`, {
          providerCode: item.error.code,
          retryable: false,
        });
      }
      let bytes: Uint8Array;
      if (item.b64_json) bytes = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
      else if (item.url) bytes = await downloadBytes(ctx, 'seedream', item.url);
      else continue;
      const [w, h] = (item.size ?? size).split('x').map((n) => Number(n));
      const imgType = sniffImageType(bytes, item.url);
      outputs.push({
        kind: 'image',
        data: bytes,
        mimeType: imgType.mimeType,
        ext: imgType.ext,
        width: Number.isFinite(w) ? w : undefined,
        height: Number.isFinite(h) ? h : undefined,
        seedUsed: item.seed ?? (req.seed !== undefined && req.seed >= 0 ? req.seed : undefined),
        meta: { model: res.model ?? req.model },
      });
    }
    if (outputs.length === 0) throw new ProviderError('BAD_RESPONSE', 'Seedream 未返回可下载的图片', { retryable: false });

    return {
      outputs,
      seedUsed: outputs[0].seedUsed,
      cost: { ...this.estimateCost(req), amount: this.pricePerImage * outputs.length },
      raw: { model: res.model, usage: res.usage },
    };
  }
}
