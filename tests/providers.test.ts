import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultRegistry, ProviderError, ProviderRegistry } from '../providers/src/index.ts';
import { MockProvider } from '../providers/src/mock/mock.ts';
import { SeedreamProvider } from '../providers/src/seedream/index.ts';
import { SeedanceProvider } from '../providers/src/seedance/index.ts';
import { ElevenLabsProvider } from '../providers/src/elevenlabs/index.ts';
import type { ProviderContext } from '../providers/src/types.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function bytesResponse(bytes: number[], status = 200, contentType = 'application/octet-stream'): Response {
  return new Response(new Uint8Array(bytes), { status, headers: { 'content-type': contentType } });
}

function fakeFetch(handler: (url: string, init: RequestInit | undefined, callIndex: number) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fn = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input?.url ?? input);
    calls.push({ url, init });
    return handler(url, init, calls.length - 1);
  }) as typeof fetch;
  return { fn, calls };
}

function jsonBody(init: RequestInit | undefined): any {
  return JSON.parse(String(init?.body ?? '{}'));
}

// ---------------- Mock Provider ----------------

test('Mock：生图输出合法 PNG，同 seed 可复现、不同 seed 不同', async () => {
  const mock = new MockProvider();
  const a = await mock.generate({ kind: 'image', model: 'mock-image-v1', prompt: '雨夜', seed: 42, width: 64, height: 36, count: 2 }, {});
  assert.equal(a.outputs.length, 2);
  for (const out of a.outputs) {
    assert.equal(out.mimeType, 'image/png');
    assert.deepEqual([...out.data!.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(out.width, 64);
    assert.equal(out.height, 36);
  }
  assert.equal(a.seedUsed, 42);
  assert.equal(a.outputs[1].seedUsed, 43);
  assert.equal(a.cost?.amount, 0);

  const again = await mock.generate({ kind: 'image', model: 'mock-image-v1', prompt: '雨夜', seed: 42, width: 64, height: 36, count: 1 }, {});
  assert.deepEqual(again.outputs[0].data, a.outputs[0].data, '同 seed 应逐字节一致');
  const other = await mock.generate({ kind: 'image', model: 'mock-image-v1', prompt: '雨夜', seed: 43, width: 64, height: 36, count: 1 }, {});
  assert.notDeepEqual(other.outputs[0].data, a.outputs[0].data);
});

test('Mock：生图参数校验', async () => {
  const mock = new MockProvider();
  await assert.rejects(() => mock.generate({ kind: 'image', model: 'mock-image-v1', prompt: '   ' }, {}), (e: unknown) => e instanceof ProviderError && e.code === 'INVALID_REQUEST');
  await assert.rejects(() => mock.generate({ kind: 'image', model: 'mock-image-v1', prompt: 'x', count: 9 }, {}), (e: unknown) => e instanceof ProviderError && e.code === 'INVALID_REQUEST');
});

test('Mock：视频输出内嵌 MP4，TTS 输出 WAV 且缺 voice 报错', async () => {
  const mock = new MockProvider();
  const video = await mock.generate({ kind: 'video', model: 'mock-video-v1', prompt: '推进', seed: 7, durationSec: 5 }, {});
  assert.equal(video.outputs[0].mimeType, 'video/mp4');
  assert.equal(video.outputs[0].ext, 'mp4');
  const head = Buffer.from(video.outputs[0].data!.slice(4, 8)).toString('ascii');
  assert.equal(head, 'ftyp', 'MP4 文件头应为 ftyp box');
  assert.equal(video.seedUsed, 7);

  const tts = await mock.generate({ kind: 'tts', model: 'mock-tts-v1', text: '你好，世界', voice: 'mock-female', seed: 1 }, {});
  assert.equal(tts.outputs[0].mimeType, 'audio/wav');
  const wav = Buffer.from(tts.outputs[0].data!);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.ok((tts.outputs[0].durationMs ?? 0) > 0);

  await assert.rejects(() => mock.generate({ kind: 'tts', model: 'mock-tts-v1', text: '你好', voice: '' }, {}), (e: unknown) => e instanceof ProviderError && e.code === 'INVALID_REQUEST');
  await assert.rejects(() => mock.generate({ kind: 'video', model: 'mock-video-v1' }, {}), (e: unknown) => e instanceof ProviderError && e.code === 'INVALID_REQUEST');
  const voices = await mock.listVoices();
  assert.ok((voices?.length ?? 0) >= 1);
});

// ---------------- Seedream ----------------

test('Seedream：请求结构、参考图 data URL、下载结果与费用估算', async () => {
  const provider = new SeedreamProvider();
  const { fn, calls } = fakeFetch((url) => {
    if (url.endsWith('/images/generations')) {
      return jsonResponse({ model: 'doubao-seedream-4-0-250828', data: [{ url: 'https://cdn.example/img.jpg', size: '2048x1152', seed: 77 }], usage: { generated_images: 1 } });
    }
    if (url === 'https://cdn.example/img.jpg') return bytesResponse([1, 2, 3, 4], 200, 'image/jpeg');
    throw new Error(`unexpected ${url}`);
  });
  const ctx: ProviderContext = { apiKey: 'k-123', fetch: fn };
  const result = await provider.generate(
    {
      kind: 'image',
      model: 'doubao-seedream-4-0-250828',
      prompt: '一只橘猫',
      seed: 5,
      aspectRatio: '16:9',
      referenceImages: [{ type: 'base64', data: 'AAAA', mimeType: 'image/png' }],
    },
    ctx,
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/images/generations');
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer k-123');
  const body = jsonBody(calls[0].init);
  assert.equal(body.model, 'doubao-seedream-4-0-250828');
  assert.equal(body.prompt, '一只橘猫');
  assert.equal(body.size, '2048x1152');
  assert.equal(body.seed, 5);
  assert.equal(body.watermark, false);
  assert.equal(body.image, 'data:image/png;base64,AAAA');
  assert.equal(result.outputs[0].mimeType, 'image/jpeg');
  assert.deepEqual([...result.outputs[0].data!], [1, 2, 3, 4]);
  assert.equal(result.outputs[0].width, 2048);
  assert.equal(result.seedUsed, 77);
  assert.equal(result.cost?.currency, 'CNY');
  assert.ok((result.cost?.amount ?? 0) > 0);
});

test('Seedream：缺 Key → AUTH，401 → AUTH，count>1 → UNSUPPORTED', async () => {
  const provider = new SeedreamProvider();
  await assert.rejects(
    () => provider.generate({ kind: 'image', model: 'm', prompt: 'x' }, {}),
    (e: unknown) => e instanceof ProviderError && e.code === 'AUTH',
  );
  const { fn } = fakeFetch(() => jsonResponse({ error: { code: 'AuthenticationError', message: 'bad key' } }, 401));
  await assert.rejects(
    () => provider.generate({ kind: 'image', model: 'm', prompt: 'x' }, { apiKey: 'bad', fetch: fn }),
    (e: unknown) => e instanceof ProviderError && e.code === 'AUTH' && e.httpStatus === 401,
  );
  await assert.rejects(
    () => provider.generate({ kind: 'image', model: 'm', prompt: 'x', count: 2 }, { apiKey: 'ok', fetch: fn }),
    (e: unknown) => e instanceof ProviderError && e.code === 'UNSUPPORTED',
  );
});

// ---------------- Seedance ----------------

test('Seedance：创建任务 → 轮询 → 下载视频；首帧参考图与参数正确', async () => {
  const provider = new SeedanceProvider();
  let getCount = 0;
  const { fn, calls } = fakeFetch((url, init) => {
    if (url.endsWith('/contents/generations/tasks') && init?.method === 'POST') return jsonResponse({ id: 'cgt-1' });
    if (url.endsWith('/contents/generations/tasks/cgt-1')) {
      getCount++;
      if (getCount === 1) return jsonResponse({ id: 'cgt-1', status: 'running' });
      return jsonResponse({
        id: 'cgt-1',
        model: 'doubao-seedance-1-0-pro-250528',
        status: 'succeeded',
        content: { video_url: 'https://cdn.example/v.mp4' },
        resolution: '720p',
        duration: 5,
        seed: 99,
      });
    }
    if (url === 'https://cdn.example/v.mp4') return bytesResponse([0, 0, 0, 24, 102, 116, 121, 112], 200, 'video/mp4');
    throw new Error(`unexpected ${url}`);
  });
  const progress: string[] = [];
  const result = await provider.generate(
    {
      kind: 'video',
      model: 'doubao-seedance-1-0-pro-250528',
      prompt: '镜头推进',
      referenceImage: { type: 'base64', data: 'BBBB', mimeType: 'image/png' },
      durationSec: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      seed: 12,
      cameraFixed: true,
    },
    { apiKey: 'k', fetch: fn, pollIntervalMs: 1, onProgress: (p) => progress.push(p.phase) },
  );
  assert.equal(calls[0].url, 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks');
  const body = jsonBody(calls[0].init);
  assert.equal(body.model, 'doubao-seedance-1-0-pro-250528');
  assert.deepEqual(body.content[0], { type: 'text', text: '镜头推进' });
  assert.equal(body.content[1].type, 'image_url');
  assert.equal(body.content[1].image_url.url, 'data:image/png;base64,BBBB');
  assert.equal(body.content[1].role, 'first_frame');
  assert.equal(body.duration, 5);
  assert.equal(body.resolution, '720p');
  assert.equal(body.ratio, '16:9');
  assert.equal(body.seed, 12);
  assert.equal(body.camera_fixed, true);
  assert.equal(getCount, 2);
  assert.equal(result.outputs[0].mimeType, 'video/mp4');
  assert.equal(result.outputs[0].durationMs, 5000);
  assert.equal(result.providerRequestId, 'cgt-1');
  assert.equal(result.seedUsed, 99);
  assert.equal(result.cost?.currency, 'CNY');
  assert.ok(progress.includes('generating') && progress.includes('downloading'));
});

test('Seedance：审核失败 → CONTENT_POLICY，超时 → TIMEOUT，缺 Key → AUTH', async () => {
  const provider = new SeedanceProvider();
  const failed = fakeFetch((url, init) => {
    if (init?.method === 'POST') return jsonResponse({ id: 'cgt-2' });
    return jsonResponse({ id: 'cgt-2', status: 'failed', error: { code: 'OutputVideoSensitiveContentDetected', message: 'sensitive content' } });
  });
  await assert.rejects(
    () => provider.generate({ kind: 'video', model: 'm', prompt: 'x' }, { apiKey: 'k', fetch: failed.fn, pollIntervalMs: 1 }),
    (e: unknown) => e instanceof ProviderError && e.code === 'CONTENT_POLICY' && e.retryable === false,
  );

  const slow = fakeFetch((url, init) => {
    if (init?.method === 'POST') return jsonResponse({ id: 'cgt-3' });
    return jsonResponse({ id: 'cgt-3', status: 'running' });
  });
  await assert.rejects(
    () => provider.generate({ kind: 'video', model: 'm', prompt: 'x' }, { apiKey: 'k', fetch: slow.fn, pollIntervalMs: 20, pollTimeoutMs: 60 }),
    (e: unknown) => e instanceof ProviderError && e.code === 'TIMEOUT',
  );

  await assert.rejects(
    () => provider.generate({ kind: 'video', model: 'm', prompt: 'x' }, { fetch: failed.fn }),
    (e: unknown) => e instanceof ProviderError && e.code === 'AUTH',
  );
});

// ---------------- ElevenLabs ----------------

test('ElevenLabs：请求头、路径、模型与音频输出；限流映射为 RATE_LIMIT', async () => {
  const provider = new ElevenLabsProvider();
  const { fn, calls } = fakeFetch(() => bytesResponse([0xff, 0xfb, 0x90, 0x00], 200, 'audio/mpeg'));
  const result = await provider.generate(
    { kind: 'tts', model: 'eleven_multilingual_v2', text: '你好世界', voice: 'voice-abc', speed: 1.1 },
    { apiKey: 'xi-key', fetch: fn },
  );
  assert.equal(calls[0].url, 'https://api.elevenlabs.io/v1/text-to-speech/voice-abc?output_format=mp3_44100_128');
  const headers = calls[0].init?.headers as Record<string, string>;
  assert.equal(headers['xi-api-key'], 'xi-key');
  const body = jsonBody(calls[0].init);
  assert.equal(body.text, '你好世界');
  assert.equal(body.model_id, 'eleven_multilingual_v2');
  assert.equal(body.voice_settings.speed, 1.1);
  assert.equal(result.outputs[0].mimeType, 'audio/mpeg');
  assert.equal(result.outputs[0].ext, 'mp3');
  assert.equal(result.cost?.currency, 'USD');

  const limited = fakeFetch(() => jsonResponse({ detail: { message: 'Too many requests' } }, 429));
  await assert.rejects(
    () => provider.generate({ kind: 'tts', model: 'm', text: 'a', voice: 'v' }, { apiKey: 'k', fetch: limited.fn }),
    (e: unknown) => e instanceof ProviderError && e.code === 'RATE_LIMIT' && e.retryable === true,
  );
  await assert.rejects(
    () => provider.generate({ kind: 'tts', model: 'm', text: 'a', voice: 'v' }, {}),
    (e: unknown) => e instanceof ProviderError && e.code === 'AUTH',
  );
});

// ---------------- Registry ----------------

test('Registry：内置 Provider 注册齐全，类型不匹配时拒绝', () => {
  const registry: ProviderRegistry = createDefaultRegistry();
  assert.deepEqual(registry.list().map((p) => p.info.id).sort(), ['elevenlabs', 'mock', 'seedance', 'seedream']);
  assert.equal(registry.resolve('seedream', 'image').info.id, 'seedream');
  assert.throws(() => registry.resolve('seedream', 'video'), (e: unknown) => e instanceof ProviderError && e.code === 'UNSUPPORTED');
  assert.throws(() => registry.resolve('nope', 'image'), (e: unknown) => e instanceof ProviderError && e.code === 'UNSUPPORTED');
  assert.throws(() => registry.register(new MockProvider()), /already registered/);
});

// ---------------- 回归：响应体读取阶段的超时 / 取消 ----------------

test('rawFetch：读取响应体阶段可取消、可超时（不只在响应头阶段生效）', async () => {
  const { rawFetch } = await import('../providers/src/http.ts');
  const stalled = (signal?: AbortSignal | null) =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1]));
          signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
        },
      }),
      { status: 200 },
    );

  const ac = new AbortController();
  const fetchCancel = (async (_url: any, init?: RequestInit) => stalled(init?.signal)) as typeof fetch;
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(
    () => rawFetch({ signal: ac.signal, fetch: fetchCancel }, 'http://stalled.example/x'),
    (e: unknown) => e instanceof ProviderError && e.code === 'CANCELLED',
  );

  const fetchTimeout = (async (_url: any, init?: RequestInit) => stalled(init?.signal)) as typeof fetch;
  await assert.rejects(
    () => rawFetch({ fetch: fetchTimeout }, 'http://stalled.example/x', undefined, 30),
    (e: unknown) => e instanceof ProviderError && e.code === 'TIMEOUT' && e.retryable === true,
  );
});

test('ElevenLabs：wav 格式为裸 PCM 补上标准 WAV 头，且不把请求 seed 冒充实际 seed', async () => {
  const provider = new ElevenLabsProvider();
  const pcm = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const { fn, calls } = fakeFetch(() => new Response(pcm, { status: 200 }));
  const result = await provider.generate({ kind: 'tts', model: 'm', text: 'hi', voice: 'v', format: 'wav', seed: 5 }, { apiKey: 'k', fetch: fn });
  assert.match(calls[0].url, /output_format=pcm_44100/);
  const buf = Buffer.from(result.outputs[0].data!);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(buf.readUInt16LE(22), 1, 'mono');
  assert.equal(buf.readUInt32LE(24), 44100);
  assert.equal(buf.readUInt16LE(34), 16);
  assert.equal(buf.readUInt32LE(40), pcm.byteLength);
  assert.deepEqual([...buf.subarray(44)], [...pcm]);
  assert.equal(result.outputs[0].mimeType, 'audio/wav');
  assert.equal(result.outputs[0].ext, 'wav');
  assert.equal(result.seedUsed, undefined);
  assert.equal(result.outputs[0].seedUsed, undefined);
});

test('Seedream：按文件头识别 PNG 产物；不支持参考图的模型直接拒绝', async () => {
  const provider = new SeedreamProvider();
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
  const { fn } = fakeFetch((url) =>
    url.endsWith('/images/generations') ? jsonResponse({ data: [{ url: 'https://cdn.example/img', size: '1024x1024' }] }) : new Response(new Uint8Array(png), { status: 200 }),
  );
  const result = await provider.generate({ kind: 'image', model: 'doubao-seedream-4-0-250828', prompt: 'x' }, { apiKey: 'k', fetch: fn });
  assert.equal(result.outputs[0].mimeType, 'image/png');
  assert.equal(result.outputs[0].ext, 'png');

  await assert.rejects(
    () =>
      provider.generate(
        { kind: 'image', model: 'doubao-seedream-3-0-t2i-250415', prompt: 'x', referenceImages: [{ type: 'base64', data: 'AAAA', mimeType: 'image/png' }] },
        { apiKey: 'k', fetch: fn },
      ),
    (e: unknown) => e instanceof ProviderError && e.code === 'INVALID_REQUEST' && /参考图/.test(e.message),
  );
});
