import { ProviderError, errorLooksRetryable } from './errors.ts';
import type { AssetRef, GenerationProgress, ProviderContext } from './types.ts';

export function resolveFetch(ctx: ProviderContext): typeof globalThis.fetch {
  return ctx.fetch ?? globalThis.fetch;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ProviderError('CANCELLED', '任务已取消');
  }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ProviderError('CANCELLED', '任务已取消'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProviderError('CANCELLED', '任务已取消'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 带超时与取消的 fetch，网络错误统一映射为 ProviderError。
 * 响应体在超时计时器与取消监听仍然生效期间读完并缓存在内存里：
 * 否则拿到响应头后就清除监听，读取 body 卡住时既不会超时也无法取消，会永久挂住串行队列。
 */
export async function rawFetch(
  ctx: ProviderContext,
  url: string,
  init: RequestInit = {},
  timeoutMs = 120_000,
): Promise<Response> {
  const fetchImpl = resolveFetch(ctx);
  throwIfAborted(ctx.signal);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('timeout'));
  }, timeoutMs);
  const onAbort = () => controller.abort(new Error('aborted'));
  ctx.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    const body = await res.arrayBuffer();
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (err) {
    if (ctx.signal?.aborted) {
      throw new ProviderError('CANCELLED', '任务已取消', { cause: err });
    }
    if (timedOut || controller.signal.aborted) {
      throw new ProviderError('TIMEOUT', `请求超时（${timeoutMs}ms）`, { retryable: true, cause: err });
    }
    throw new ProviderError('UPSTREAM', `网络请求失败：${(err as Error).message}`, { retryable: true, cause: err });
  } finally {
    clearTimeout(timer);
    ctx.signal?.removeEventListener('abort', onAbort);
  }
}

export function mapHttpError(status: number, bodyText: string, providerId: string): ProviderError {
  let code: string | undefined;
  let message = bodyText.slice(0, 500);
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    const err = (parsed.error ?? parsed) as Record<string, unknown>;
    if (typeof err === 'object' && err !== null) {
      if (typeof err.code === 'string') code = err.code;
      if (typeof err.message === 'string') message = err.message;
      else if (typeof err.msg === 'string') message = err.msg;
    }
  } catch {
    /* 非 JSON 响应，保留文本 */
  }
  const common = { httpStatus: status, providerCode: code, retryable: errorLooksRetryable(status), details: bodyText.slice(0, 2000) };
  if (status === 401 || status === 403) {
    return new ProviderError('AUTH', `${providerId} 鉴权失败：${message || '请检查 API Key'}`, { ...common, retryable: false });
  }
  if (status === 429) {
    const quota = /quota|balance|insufficient|余额|欠费/i.test(bodyText);
    if (quota) return new ProviderError('QUOTA', `${providerId} 额度不足：${message}`, { ...common, retryable: false });
    return new ProviderError('RATE_LIMIT', `${providerId} 触发限流：${message}`, common);
  }
  if (status === 400 || status === 422) {
    const policy = /sensitive|content.?policy|safety|审核|敏感|违规/i.test(bodyText);
    return new ProviderError(policy ? 'CONTENT_POLICY' : 'INVALID_REQUEST', `${providerId} 请求被拒绝：${message}`, {
      ...common,
      retryable: false,
    });
  }
  return new ProviderError('UPSTREAM', `${providerId} 上游错误（HTTP ${status}）：${message}`, common);
}

export async function requestJson<T>(
  ctx: ProviderContext,
  providerId: string,
  url: string,
  init: RequestInit = {},
  timeoutMs = 120_000,
): Promise<T> {
  const res = await rawFetch(ctx, url, init, timeoutMs);
  const text = await res.text();
  if (!res.ok) throw mapHttpError(res.status, text, providerId);
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new ProviderError('BAD_RESPONSE', `${providerId} 返回了无法解析的响应`, { retryable: false, cause: err, details: text.slice(0, 1000) });
  }
}

export async function downloadBytes(ctx: ProviderContext, providerId: string, url: string, timeoutMs = 300_000): Promise<Uint8Array> {
  const res = await rawFetch(ctx, url, undefined, timeoutMs);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw mapHttpError(res.status, text, providerId);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export function base64Encode(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

/** 把 AssetRef 转成厂商通用的 URL 或 data URL */
export async function assetRefToString(ctx: ProviderContext, providerId: string, ref: AssetRef): Promise<string> {
  if (ref.type === 'url') return ref.url;
  if (ref.type === 'base64') return `data:${ref.mimeType};base64,${ref.data}`;
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(ref.path);
  return `data:${ref.mimeType};base64,${bytes.toString('base64')}`;
}

export function reportProgress(ctx: ProviderContext, progress: GenerationProgress): void {
  ctx.onProgress?.(progress);
}

/** 把常见宽高比换算为默认像素尺寸（未显式给 width/height 时使用） */
export function dimensionsForAspect(aspectRatio: string | undefined, fallback: { width: number; height: number } = { width: 1024, height: 1024 }): { width: number; height: number } {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 720, height: 1280 };
    case '1:1':
      return { width: 1024, height: 1024 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:4':
      return { width: 768, height: 1024 };
    case '21:9':
      return { width: 1280, height: 548 };
    default:
      return fallback;
  }
}
