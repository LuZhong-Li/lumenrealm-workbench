import { ProviderError } from '../errors.ts';
import { dimensionsForAspect, reportProgress, sleep } from '../http.ts';
import { encodePngRgb, hsvToRgb } from './png.ts';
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
  TtsRequest,
  VideoRequest,
} from '../types.ts';
import { MOCK_VIDEO_MP4_BASE64 } from './mock-video.ts';

/** 确定性伪随机：同一 seed + 文本得到同一画面/音调 */
function hashSeed(text: string, seed: number): number {
  let h = 2166136261 ^ (seed >>> 0);
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function pickSeed(seed: number | undefined): number {
  if (seed === undefined || seed === -1) return Math.floor(Math.random() * 1_000_000_000);
  return seed;
}

function mockImage(req: ImageRequest): GenerationOutput[] {
  const seed = pickSeed(req.seed);
  const count = req.count ?? 1;
  const dims = req.width && req.height ? { width: req.width, height: req.height } : dimensionsForAspect(req.aspectRatio, { width: 1280, height: 720 });
  const outputs: GenerationOutput[] = [];
  for (let i = 0; i < count; i++) {
    const h = hashSeed(req.prompt + '|' + (req.style ?? ''), seed + i);
    const hue = h % 360;
    const hue2 = (hue + 40 + (h % 80)) % 360;
    const orbX = dims.width * (0.68 + ((h >>> 8) % 30) / 100);
    const orbY = dims.height * (0.22 + ((h >>> 12) % 25) / 100);
    const orbR = Math.min(dims.width, dims.height) * (0.14 + ((h >>> 16) % 10) / 100);
    const stripe = Math.max(24, Math.round(Math.min(dims.width, dims.height) / 9));
    const phase = (h >>> 20) % stripe;
    const data = encodePngRgb(dims.width, dims.height, (x, y) => {
      const t = (x / dims.width + y / dims.height) / 2;
      let [r, g, b] = hsvToRgb(hue + (hue2 - hue) * t, 0.66, 0.24 + 0.34 * (1 - t));
      if ((x + y + phase) % stripe < 3) {
        [r, g, b] = hsvToRgb((hue + 180) % 360, 0.35, 0.9);
      }
      const dx = x - orbX;
      const dy = y - orbY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < orbR) {
        const k = 0.3 * (1 - dist / orbR);
        const [or, og, ob] = hsvToRgb((hue + 180) % 360, 0.8, 0.85);
        r = Math.round(r * (1 - k) + or * k);
        g = Math.round(g * (1 - k) + og * k);
        b = Math.round(b * (1 - k) + ob * k);
      }
      return [r, g, b];
    });
    outputs.push({
      kind: 'image',
      data,
      mimeType: 'image/png',
      ext: 'png',
      width: dims.width,
      height: dims.height,
      seedUsed: seed + i,
    });
  }
  return outputs;
}

/** 纯 JS 生成一段正弦波 WAV，作为离线 TTS 产物 */
function synthWav(text: string, seed: number): { data: Uint8Array; durationMs: number } {
  const sampleRate = 16000;
  const durationSec = Math.min(10, Math.max(0.8, [...text].length * 0.12));
  const samples = Math.round(sampleRate * durationSec);
  const h = hashSeed(text, seed);
  const baseFreq = 196 + (h % 160);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(samples * 2, 40);
  const chars = Math.max(1, [...text].length);
  for (let i = 0; i < samples; i++) {
    const t = i / sampleRate;
    const charIndex = Math.floor((i / samples) * chars);
    const syllable = 0.55 + (((h >>> (charIndex % 24)) & 0xff) / 255) * 0.45;
    const envelope = Math.min(1, i / 400, (samples - i) / 400) * (0.55 + 0.45 * Math.abs(Math.sin(Math.PI * (t * 3.2))));
    const sample = Math.sin(2 * Math.PI * baseFreq * syllable * t) * 0.32 * envelope;
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sample * 32767))), 44 + i * 2);
  }
  return { data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength), durationMs: Math.round(durationSec * 1000) };
}

export class MockProvider implements GenerationProvider {
  readonly info: ProviderInfo = {
    id: 'mock',
    displayName: 'Mock 本地演示（离线，不调用 API）',
    kinds: ['image', 'video', 'tts'],
    requiresApiKey: false,
  };

  listModels(kind?: GenerationKind): ModelInfo[] {
    const models: ModelInfo[] = [
      { id: 'mock-image-v1', label: 'Mock Image v1（PNG）', kind: 'image', capabilities: { referenceImages: true, maxCount: 4 } },
      { id: 'mock-video-v1', label: 'Mock Video v1（1.5s 测试片）', kind: 'video', capabilities: { imageToVideo: true, maxDurationSec: 5 } },
      { id: 'mock-tts-v1', label: 'Mock TTS v1（正弦波 WAV）', kind: 'tts' },
    ];
    return kind ? models.filter((m) => m.kind === kind) : models;
  }

  estimateCost(request: GenerationRequest): CostEstimate {
    void request;
    return { amount: 0, currency: 'CNY', note: 'Mock 演示不产生费用' };
  }

  async listVoices(): Promise<Array<{ id: string; label: string; language?: string }>> {
    return [
      { id: 'mock-female', label: 'Mock 女声（正弦波）', language: 'zh-CN' },
      { id: 'mock-male', label: 'Mock 男声（正弦波）', language: 'zh-CN' },
    ];
  }

  async generate(request: GenerationRequest, ctx: ProviderContext): Promise<GenerationResult> {
    reportProgress(ctx, { phase: 'submitting', percent: 10 });
    await sleep(20, ctx.signal);
    const outputs: GenerationOutput[] = [];
    let seedUsed: number | undefined;

    if (request.kind === 'image') {
      if (!request.prompt || !request.prompt.trim()) throw new ProviderError('INVALID_REQUEST', '生图需要非空 prompt', { retryable: false });
      if (request.count !== undefined && (request.count < 1 || request.count > 4 || !Number.isInteger(request.count))) {
        throw new ProviderError('INVALID_REQUEST', 'count 需为 1-4 的整数', { retryable: false });
      }
      outputs.push(...mockImage(request));
      seedUsed = Number(outputs[0].seedUsed);
    } else if (request.kind === 'video') {
      if (!request.prompt && !request.referenceImage) throw new ProviderError('INVALID_REQUEST', '视频生成需要 prompt 或首帧参考图', { retryable: false });
      const seed = pickSeed(request.seed);
      const bytes = new Uint8Array(Buffer.from(MOCK_VIDEO_MP4_BASE64, 'base64'));
      outputs.push({ kind: 'video', data: bytes, mimeType: 'video/mp4', ext: 'mp4', width: 320, height: 180, durationMs: 1500, seedUsed: seed });
      seedUsed = seed;
    } else {
      const req = request as TtsRequest;
      if (!req.text || !req.text.trim()) throw new ProviderError('INVALID_REQUEST', 'TTS 需要非空文本', { retryable: false });
      if (!req.voice) throw new ProviderError('INVALID_REQUEST', 'TTS 需要指定 voice', { retryable: false });
      const seed = pickSeed(req.seed);
      const wav = synthWav(req.text, seed);
      outputs.push({ kind: 'audio', data: wav.data, mimeType: 'audio/wav', ext: 'wav', durationMs: wav.durationMs, seedUsed: seed });
      seedUsed = seed;
    }

    reportProgress(ctx, { phase: 'done', percent: 100 });
    return {
      outputs,
      seedUsed,
      providerRequestId: `mock_${Date.now().toString(36)}`,
      cost: { amount: 0, currency: 'CNY', note: 'Mock 演示不产生费用' },
    };
  }
}

export function createMockProvider(): MockProvider {
  return new MockProvider();
}

export type { VideoRequest };
