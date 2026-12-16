import type { Db } from '../db/connection.ts';
import type { CanvasNode, Generation, GenerationKind, Project } from '../db/models.ts';
import { getGeneration, getNode, insertGeneration } from '../db/repositories/canvas.ts';
import { getSetting } from '../db/repositories/outputs.ts';
import { getProject } from '../db/repositories/projects.ts';
import { getCharacter, getShot } from '../db/repositories/shots.ts';
import { AppError, badRequest, notFound } from '../errors.ts';
import type { GenerationProvider } from '../../../providers/src/types.ts';
import type { ProviderRegistry } from '../../../providers/src/registry.ts';
import { composePrompt, resolveInputs } from './graph.ts';
import type { TaskQueue } from './queue.ts';

export interface ProviderDefault {
  providerId: string;
  modelId?: string;
}

export type ProviderDefaults = Record<GenerationKind, ProviderDefault | undefined>;

const DEFAULT_KEY = 'providerDefaults';

export function readProviderDefaults(db: Db): ProviderDefaults {
  const stored = getSetting<Partial<ProviderDefaults>>(db, DEFAULT_KEY, {});
  return { image: stored.image, video: stored.video, tts: stored.tts };
}

/** 解析某个节点/类型实际使用的 provider 与 model */
export function resolveProviderAndModel(
  db: Db,
  registry: ProviderRegistry,
  kind: GenerationKind,
  requested: { providerId?: string; modelId?: string },
): { provider: GenerationProvider; providerId: string; modelId: string } {
  const defaults = readProviderDefaults(db);
  const providerId = requested.providerId || defaults[kind]?.providerId || 'mock';
  const provider = registry.resolve(providerId, kind);
  const models = provider.listModels(kind);
  const modelId = requested.modelId || (defaults[kind]?.providerId === providerId ? defaults[kind]?.modelId : undefined) || models[0]?.id;
  if (!modelId) {
    throw badRequest(`Provider「${provider.info.displayName}」没有可用于 ${kind} 的模型`);
  }
  return { provider, providerId, modelId };
}

function pickNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function pickString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
const QUALITIES = ['draft', 'standard', 'hd'];
const RESOLUTIONS = ['480p', '720p', '1080p'];
const EMOTIONS = ['calm', 'expressive'];

/** 严格数字解析：留空返回 undefined，非法值直接拒绝（不静默丢弃，保证 params_json 与实际请求一致） */
function strictNumber(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isFinite(n)) throw badRequest(`${name} 需为数字`);
  return n;
}

function intInRange(n: number | undefined, name: string, min: number, max: number): number | undefined {
  if (n === undefined) return undefined;
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${name} 需为 ${min}–${max} 的整数`);
  return n;
}

function numberInRange(n: number | undefined, name: string, min: number, max: number): number | undefined {
  if (n === undefined) return undefined;
  if (n < min || n > max) throw badRequest(`${name} 需在 ${min}–${max} 之间`);
  return n;
}

function pickSeed(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value));
  if (!Number.isInteger(n) || n < -1 || n > 2147483647) {
    throw badRequest('seed 需为 -1 或 0–2147483647 的整数（留空表示随机）');
  }
  return n;
}

export class GenerationService {
  constructor(
    private readonly db: Db,
    private readonly registry: ProviderRegistry,
    private readonly queue: TaskQueue,
  ) {}

  /** 为画布节点创建一次生成任务（记录完整输入快照，随后入队） */
  createForNode(nodeId: string, overrides: { providerId?: string; modelId?: string } = {}): Generation {
    const node = getNode(this.db, nodeId);
    if (!node) throw notFound('画布节点');
    if (node.kind !== 'image' && node.kind !== 'video' && node.kind !== 'tts') {
      throw badRequest(`「${node.kind}」节点不产生生成任务`);
    }
    const kind: GenerationKind = node.kind;
    const project = getProject(this.db, node.projectId);
    if (!project) throw notFound('项目');

    const inputs = resolveInputs(this.db, node);
    const { provider, providerId, modelId } = resolveProviderAndModel(this.db, this.registry, kind, {
      providerId: overrides.providerId ?? pickString(node.data.providerId),
      modelId: overrides.modelId ?? pickString(node.data.model),
    });

    const params: Record<string, unknown> = {};
    let prompt = '';
    if (kind === 'image' || kind === 'video') {
      prompt = composePrompt(node, inputs);
      if (!prompt && node.shotId) prompt = pickString(getShot(this.db, node.shotId)?.prompt) ?? '';
      if (prompt.length > 20_000) throw badRequest('提示词过长（超过 20000 字符）');
      const aspectRatio = pickString(node.data.aspectRatio) || project.aspectRatio;
      if (!ASPECT_RATIOS.includes(aspectRatio)) throw badRequest(`画幅需为 ${ASPECT_RATIOS.join(' / ')}`);
      params.aspectRatio = aspectRatio;
      if (kind === 'image') {
        const width = strictNumber(node.data.width, 'width');
        const height = strictNumber(node.data.height, 'height');
        if (width !== undefined || height !== undefined) {
          if (width === undefined || height === undefined) throw badRequest('width 与 height 需同时提供');
          params.width = intInRange(width, 'width', 64, 8192);
          params.height = intInRange(height, 'height', 64, 8192);
        }
        params.count = intInRange(strictNumber(node.data.count, 'count') ?? 1, 'count', 1, 4);
        const quality = pickString(node.data.quality);
        if (quality) {
          if (!QUALITIES.includes(quality)) throw badRequest(`quality 需为 ${QUALITIES.join(' / ')}`);
          params.quality = quality;
        }
        const style = pickString(node.data.style);
        if (style) params.style = style;
      } else {
        params.durationSec = numberInRange(strictNumber(node.data.durationSec, 'durationSec') ?? 5, 'durationSec', 2, 12);
        const resolution = pickString(node.data.resolution) || '720p';
        if (!RESOLUTIONS.includes(resolution)) throw badRequest(`resolution 需为 ${RESOLUTIONS.join(' / ')}`);
        params.resolution = resolution;
        const fps = intInRange(strictNumber(node.data.fps, 'fps'), 'fps', 1, 60);
        if (fps !== undefined) params.fps = fps;
        if (typeof node.data.cameraFixed === 'boolean') params.cameraFixed = node.data.cameraFixed;
      }
    } else {
      // TTS：文本优先取节点自身，其次上游 prompt 节点文本 / 绑定镜头的台词；音色可取上游角色卡的默认音色
      // （角色卡节点连到配音节点只提供默认音色，不把外观描述当成台词）
      let text = pickString(node.data.text) ?? '';
      if (!text) text = inputs.promptParts.filter((p) => p.kind === 'prompt').map((p) => p.text).filter(Boolean).join('\n');
      if (!text && node.shotId) {
        const shot = getShot(this.db, node.shotId);
        text = pickString(shot?.dialogue) ?? pickString(shot?.subtitleText) ?? '';
      }
      if (!text) throw badRequest('配音节点缺少文本：请填写台词，或连接提示词节点 / 绑定带台词的镜头');
      if (text.length > 10_000) throw badRequest('配音文本过长（超过 10000 字符）');
      prompt = text;

      let voice = pickString(node.data.voice);
      if (!voice) {
        for (const srcId of inputs.sourceNodeIds) {
          const src = getNode(this.db, srcId);
          if (src?.kind === 'character' && src.refId) {
            const chr = getCharacter(this.db, src.refId);
            if (chr?.voiceId) {
              voice = chr.voiceId;
              break;
            }
          }
        }
      }
      if (!voice) throw badRequest('配音节点缺少音色：请在节点中选择 voice，或连接设置了默认音色的角色卡');
      params.voice = voice;
      const language = pickString(node.data.language);
      if (language) {
        if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(language)) throw badRequest('language 格式不合法（例如 zh-CN、en）');
        params.language = language;
      }
      const speed = numberInRange(strictNumber(node.data.speed, 'speed'), 'speed', 0.5, 2);
      if (speed !== undefined) params.speed = speed;
      const pitch = numberInRange(strictNumber(node.data.pitch, 'pitch'), 'pitch', -24, 24);
      if (pitch !== undefined) params.pitch = pitch;
      const volume = numberInRange(strictNumber(node.data.volume, 'volume'), 'volume', 0, 2);
      if (volume !== undefined) params.volume = volume;
      const emotion = pickString(node.data.emotion);
      if (emotion) {
        if (!EMOTIONS.includes(emotion)) throw badRequest(`emotion 需为 ${EMOTIONS.join(' / ')}`);
        params.emotion = emotion;
      }
      const format = pickString(node.data.format) ?? 'mp3';
      if (format !== 'mp3' && format !== 'wav') throw badRequest('format 需为 mp3 或 wav');
      params.format = format;
    }

    const seed = pickSeed(node.data.seed);

    validateBeforeEnqueue(kind, provider, {
      prompt,
      params,
      inputs,
    });

    const snapshot = {
      ...inputs,
      firstFrameAssetId: kind === 'video' ? (inputs.upstreamImageAssetIds[0] ?? null) : undefined,
      projectAspectRatio: project.aspectRatio,
    };

    const generation = insertGeneration(this.db, {
      projectId: node.projectId,
      nodeId: node.id,
      shotId: node.shotId,
      kind,
      providerId,
      modelId,
      prompt,
      negativePrompt: pickString(node.data.negativePrompt) ?? '',
      params,
      inputs: snapshot,
      seed,
    });
    this.queue.enqueueGeneration(generation.id);
    return generation;
  }

  /** 重试：复制失败/取消任务的完整参数生成新记录，保留 retry_of 追溯 */
  retry(generationId: string): Generation {
    const prev = getGeneration(this.db, generationId);
    if (!prev) throw notFound('生成记录');
    if (prev.status !== 'failed' && prev.status !== 'canceled') {
      throw new AppError(409, 'CONFLICT', '只有失败或已取消的任务可以重试');
    }
    const copy = insertGeneration(this.db, {
      projectId: prev.projectId,
      nodeId: prev.nodeId,
      shotId: prev.shotId,
      kind: prev.kind,
      providerId: prev.providerId,
      modelId: prev.modelId,
      prompt: prev.prompt,
      negativePrompt: prev.negativePrompt,
      params: prev.params,
      inputs: prev.inputs,
      seed: prev.seed,
      retryOf: prev.id,
    });
    this.queue.enqueueGeneration(copy.id);
    return copy;
  }
}

function validateBeforeEnqueue(kind: GenerationKind, provider: GenerationProvider, req: { prompt: string; params: Record<string, unknown>; inputs: { upstreamImageAssetIds: string[]; characterAssetIds: string[] } }): void {
  if (!provider.info.kinds.includes(kind)) {
    throw badRequest(`Provider「${provider.info.displayName}」不支持 ${kind} 生成`);
  }
  if (kind === 'image' && !req.prompt.trim()) {
    throw badRequest('生图节点缺少提示词：请填写 prompt，或连接提示词节点 / 角色卡节点');
  }
  if (kind === 'video' && !req.prompt.trim() && !req.inputs.upstreamImageAssetIds[0]) {
    throw badRequest('视频节点缺少输入：请填写 prompt，或连接已出图的图片节点作为首帧');
  }
  if (kind === 'image' && provider.info.id === 'seedream' && Number(req.params.count ?? 1) > 1) {
    throw badRequest('Seedream 当前每次生成 1 张，请把张数改为 1（或改用 Mock Provider）');
  }
}

export function projectOrThrow(db: Db, projectId: string): Project {
  const project = getProject(db, projectId);
  if (!project) throw notFound('项目');
  return project;
}

export type { CanvasNode };
