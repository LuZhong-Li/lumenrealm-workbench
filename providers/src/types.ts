/**
 * Provider 统一抽象：生图 / 视频 / TTS。
 * 后端只依赖这里的类型；具体厂商差异封装在各 provider 目录内。
 */

export type GenerationKind = 'image' | 'video' | 'tts';
export type OutputKind = 'image' | 'video' | 'audio' | 'subtitle';

/** 传给 provider 的素材引用。本地文件由后端解析为绝对路径。 */
export type AssetRef =
  | { type: 'file'; path: string; mimeType: string }
  | { type: 'url'; url: string }
  | { type: 'base64'; data: string; mimeType: string };

export interface GenerationProgress {
  phase: string;
  percent?: number;
  message?: string;
}

export interface ProviderContext {
  apiKey?: string;
  /** 覆盖默认 baseUrl（来自 provider_configs） */
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
  log?: (message: string) => void;
  /** 轮询类接口的轮询间隔，默认 3000ms；测试里调小 */
  pollIntervalMs?: number;
  /** 轮询类接口的最长等待时间，默认 15 分钟 */
  pollTimeoutMs?: number;
}

export interface BaseRequest {
  model: string;
  prompt?: string;
  negativePrompt?: string;
  /** undefined = 由服务端随机；-1 在部分厂商也表示随机 */
  seed?: number;
}

export interface ImageRequest extends BaseRequest {
  kind: 'image';
  prompt: string;
  referenceImages?: AssetRef[];
  width?: number;
  height?: number;
  aspectRatio?: string;
  /** 生成张数，默认 1 */
  count?: number;
  quality?: 'draft' | 'standard' | 'hd';
  style?: string;
}

export interface VideoRequest extends BaseRequest {
  kind: 'video';
  prompt?: string;
  /** 图生视频的首帧 */
  referenceImage?: AssetRef;
  /** 额外参考图（角色一致性等） */
  referenceImages?: AssetRef[];
  durationSec?: number;
  aspectRatio?: string;
  resolution?: string;
  fps?: number;
  cameraFixed?: boolean;
}

export interface TtsRequest extends BaseRequest {
  kind: 'tts';
  text: string;
  voice: string;
  language?: string;
  /** 0.5 - 2.0 */
  speed?: number;
  pitch?: number;
  volume?: number;
  emotion?: string;
  format?: 'mp3' | 'wav';
}

export type GenerationRequest = ImageRequest | VideoRequest | TtsRequest;

export interface GenerationOutput {
  kind: OutputKind;
  /** 二进制产物（图片/音视频） */
  data?: Uint8Array;
  /** 或远程地址（provider 内部会下载，一般不会外泄） */
  url?: string;
  mimeType: string;
  ext: string;
  width?: number;
  height?: number;
  durationMs?: number;
  /** 文本产物（如字幕） */
  text?: string;
  seedUsed?: string | number;
  meta?: Record<string, unknown>;
}

export interface CostEstimate {
  amount: number;
  currency: string;
  note?: string;
}

export interface GenerationResult {
  outputs: GenerationOutput[];
  providerRequestId?: string;
  seedUsed?: string | number;
  cost?: CostEstimate;
  raw?: unknown;
}

export interface ModelCapabilities {
  referenceImages?: boolean;
  imageToVideo?: boolean;
  maxCount?: number;
  maxDurationSec?: number;
  aspectRatios?: string[];
  resolutions?: string[];
}

export interface ModelInfo {
  id: string;
  label: string;
  kind: GenerationKind;
  capabilities?: ModelCapabilities;
}

export interface ProviderInfo {
  id: string;
  displayName: string;
  kinds: GenerationKind[];
  requiresApiKey: boolean;
  docsUrl?: string;
}

export interface VoiceInfo {
  id: string;
  label: string;
  language?: string;
}

export interface GenerationProvider {
  readonly info: ProviderInfo;
  listModels(kind?: GenerationKind): ModelInfo[];
  generate(request: GenerationRequest, ctx: ProviderContext): Promise<GenerationResult>;
  estimateCost?(request: GenerationRequest): CostEstimate | null;
  /** TTS 类 provider 可选：返回可用音色 */
  listVoices?(ctx: ProviderContext): Promise<VoiceInfo[]>;
}
