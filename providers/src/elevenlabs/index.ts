import { ProviderError } from '../errors.ts';
import { mapHttpError, rawFetch } from '../http.ts';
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
  TtsRequest,
  VoiceInfo,
} from '../types.ts';

const DEFAULT_BASE_URL = 'https://api.elevenlabs.io';

export interface ElevenLabsOptions {
  /** 每千字符估算费用（美元），仅用于费用记录 */
  pricePer1kChars?: number;
  baseUrl?: string;
}

interface ElevenLabsVoice {
  voice_id: string;
  name: string;
  labels?: Record<string, string>;
}

/** 把 16bit 小端单声道 PCM 包装成标准 WAV（output_format=pcm_44100 返回的是裸 PCM，没有 RIFF 头） */
function wrapPcm16MonoAsWav(pcm: Uint8Array, sampleRate = 44100): Uint8Array {
  const buffer = Buffer.alloc(44 + pcm.byteLength);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + pcm.byteLength, 4);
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
  buffer.writeUInt32LE(pcm.byteLength, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(buffer, 44);
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

/**
 * ElevenLabs TTS（POST /v1/text-to-speech/{voice_id}，直接返回音频字节）。
 * 鉴权头为 xi-api-key。
 */
export class ElevenLabsProvider implements GenerationProvider {
  readonly info: ProviderInfo = {
    id: 'elevenlabs',
    displayName: 'ElevenLabs（TTS）',
    kinds: ['tts'],
    requiresApiKey: true,
    docsUrl: 'https://elevenlabs.io/docs/api-reference/text-to-speech',
  };

  private readonly defaultBaseUrl: string;
  private readonly pricePer1kChars: number;

  constructor(private readonly options: ElevenLabsOptions = {}) {
    this.defaultBaseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.pricePer1kChars = options.pricePer1kChars ?? 0.18;
  }

  listModels(kind?: GenerationKind): ModelInfo[] {
    const models: ModelInfo[] = [
      { id: 'eleven_multilingual_v2', label: 'Eleven Multilingual v2（多语言，含中文）', kind: 'tts' },
      { id: 'eleven_flash_v2_5', label: 'Eleven Flash v2.5（低延迟）', kind: 'tts' },
    ];
    return kind ? models.filter((m) => m.kind === kind) : models;
  }

  estimateCost(request: GenerationRequest): CostEstimate | null {
    if (request.kind !== 'tts') return null;
    const chars = [...request.text].length;
    return {
      amount: Math.round((chars / 1000) * this.pricePer1kChars * 10000) / 10000,
      currency: 'USD',
      note: `按每千字符 ${this.pricePer1kChars} 美元估算（${chars} 字符），以官方账单为准`,
    };
  }

  async listVoices(ctx: ProviderContext): Promise<VoiceInfo[]> {
    // 没有 Key 时返回空列表，UI 允许手动填写 voice_id
    if (!ctx.apiKey) return [];
    try {
      const res = await rawFetch(ctx, `${(ctx.baseUrl || this.defaultBaseUrl).replace(/\/+$/, '')}/v1/voices`, {
        headers: { 'xi-api-key': ctx.apiKey },
      }, 15_000);
      if (!res.ok) return [];
      const json = (await res.json()) as { voices?: ElevenLabsVoice[] };
      return (json.voices ?? []).map((v) => ({ id: v.voice_id, label: v.name }));
    } catch {
      return [];
    }
  }

  async generate(request: GenerationRequest, ctx: ProviderContext): Promise<GenerationResult> {
    if (request.kind !== 'tts') throw new ProviderError('UNSUPPORTED', 'ElevenLabs 仅支持 TTS 请求');
    const req = request as TtsRequest;
    if (!req.text || !req.text.trim()) throw new ProviderError('INVALID_REQUEST', 'TTS 需要非空文本', { retryable: false });
    if (!req.voice) throw new ProviderError('INVALID_REQUEST', 'TTS 需要指定 voice', { retryable: false });
    if (!ctx.apiKey) throw new ProviderError('AUTH', '未配置 ElevenLabs API Key，请到设置页填写', { retryable: false });

    const baseUrl = (ctx.baseUrl || this.defaultBaseUrl).replace(/\/+$/, '');
    const format = req.format ?? 'mp3';
    const outputFormat = format === 'wav' ? 'pcm_44100' : 'mp3_44100_128';
    const url = `${baseUrl}/v1/text-to-speech/${encodeURIComponent(req.voice)}?output_format=${outputFormat}`;

    const voiceSettings: Record<string, unknown> = {};
    if (req.speed !== undefined) voiceSettings.speed = Math.min(1.2, Math.max(0.7, req.speed));
    if (req.emotion === 'calm') voiceSettings.stability = 0.75;
    if (req.emotion === 'expressive') voiceSettings.stability = 0.3;

    const body: Record<string, unknown> = { text: req.text, model_id: req.model };
    if (Object.keys(voiceSettings).length > 0) body.voice_settings = voiceSettings;
    if (req.language) body.language_code = req.language;

    ctx.onProgress?.({ phase: 'submitting', percent: 10 });
    const res = await rawFetch(ctx, url, {
      method: 'POST',
      headers: { 'xi-api-key': ctx.apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify(body),
    }, 180_000);
    if (!res.ok) {
      throw mapHttpError(res.status, await res.text().catch(() => ''), 'elevenlabs');
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength === 0) throw new ProviderError('BAD_RESPONSE', 'ElevenLabs 返回了空音频', { retryable: false });
    // wav：请求 pcm_44100（裸 PCM），自行补 WAV 头后再入库，否则产物无法播放/合成
    const audioBytes = format === 'wav' ? wrapPcm16MonoAsWav(bytes, 44100) : bytes;

    const outputs: GenerationOutput[] = [
      {
        kind: 'audio',
        data: audioBytes,
        mimeType: format === 'wav' ? 'audio/wav' : 'audio/mpeg',
        ext: format === 'wav' ? 'wav' : 'mp3',
        meta: { model: req.model, voice: req.voice },
      },
    ];
    return {
      outputs,
      // TTS 没有 seed 语义，不把请求里的 seed 冒充为实际使用的 seed
      cost: this.estimateCost(req) ?? undefined,
      raw: { chars: [...req.text].length },
    };
  }
}
