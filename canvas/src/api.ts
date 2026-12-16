export interface Project {
  id: string;
  name: string;
  description: string;
  aspectRatio: string;
  width: number;
  height: number;
  fps: number;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  episodeCount?: number;
  shotCount?: number;
  characterCount?: number;
  nodeCount?: number;
}

export interface Episode {
  id: string;
  projectId: string;
  title: string;
  orderIndex: number;
  synopsis: string;
  shots?: Shot[];
}

export interface Shot {
  id: string;
  episodeId: string;
  title: string;
  orderIndex: number;
  scriptText: string;
  prompt: string;
  negativePrompt: string;
  dialogue: string;
  subtitleText: string;
  durationMs: number;
  notes: string;
  characterIds?: string[];
  takes?: Record<string, string>;
}

export interface Character {
  id: string;
  projectId: string;
  name: string;
  role: string;
  description: string;
  appearancePrompt: string;
  voiceProvider: string | null;
  voiceId: string | null;
  voiceParams: Record<string, unknown>;
  assets?: Array<{ assetId: string; role: string }>;
}

export type CanvasNodeKind = 'character' | 'prompt' | 'image' | 'video' | 'tts';

export interface Take {
  id: string;
  generationId: string;
  projectId: string;
  nodeId: string | null;
  shotId: string | null;
  kind: 'image' | 'video' | 'audio' | 'subtitle';
  assetId: string | null;
  textContent: string | null;
  label: string;
  version: number;
  meta: Record<string, any>;
  createdAt: string;
}

export interface CanvasNode {
  id: string;
  projectId: string;
  kind: CanvasNodeKind;
  title: string;
  positionX: number;
  positionY: number;
  data: Record<string, any>;
  refId: string | null;
  shotId: string | null;
  currentTakeId: string | null;
  dirty: number;
  dirtyReason: string | null;
  dirtyAt: string | null;
  createdAt: string;
  updatedAt: string;
  takes?: Take[];
}

export interface CanvasEdge {
  id: string;
  projectId: string;
  sourceNodeId: string;
  sourceHandle: string;
  targetNodeId: string;
  targetHandle: string;
  createdAt: string;
}

export interface Asset {
  id: string;
  sha256: string;
  kind: 'image' | 'video' | 'audio' | 'subtitle' | 'other';
  mimeType: string;
  ext: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  storagePath: string;
  originalName: string | null;
  source: string;
  createdAt: string;
  tags?: string[];
}

export interface AssetBrief {
  id: string;
  kind: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  assets: Record<string, AssetBrief>;
  /** 镜头当前选用、但所属节点已被删除的 Take（保证前端与后端合成时看到同一份产物） */
  looseTakes?: Take[];
}

export interface Generation {
  id: string;
  projectId: string;
  nodeId: string | null;
  shotId: string | null;
  kind: 'image' | 'video' | 'tts';
  providerId: string;
  modelId: string;
  prompt: string;
  negativePrompt: string;
  params: Record<string, any>;
  inputs: Record<string, any>;
  seed: number | null;
  seedUsed: string | null;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
  progress: { phase: string; percent?: number; message?: string } | null;
  errorCode: string | null;
  errorMessage: string | null;
  providerRequestId: string | null;
  costAmount: number;
  costCurrency: string;
  costNote: string | null;
  retryOf: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface Composition {
  id: string;
  projectId: string;
  episodeId: string | null;
  name: string;
  data: { clips: Array<Record<string, any>> };
  createdAt: string;
  updatedAt: string;
}

export interface ExportJob {
  id: string;
  projectId: string;
  compositionId: string | null;
  target: 'mp4' | 'jianying_draft';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
  params: Record<string, any>;
  outputAssetId: string | null;
  outputPath: string | null;
  log: string;
  errorMessage: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface ProviderModel {
  id: string;
  label: string;
  kind: 'image' | 'video' | 'tts';
}

export interface ProviderPublic {
  id: string;
  displayName: string;
  kinds: Array<'image' | 'video' | 'tts'>;
  requiresApiKey: boolean;
  docsUrl: string | null;
  enabled: boolean;
  baseUrl: string | null;
  models: ProviderModel[];
  hasApiKey: boolean;
  keySource: 'env' | 'file' | null;
  envVar: string;
}

export interface ProviderDefaults {
  image?: { providerId: string; modelId?: string };
  video?: { providerId: string; modelId?: string };
  tts?: { providerId: string; modelId?: string };
}

export type PublishStatus = 'draft' | 'package_ready' | 'awaiting_confirm' | 'published' | 'failed' | 'canceled';

export interface PublishRecord {
  id: string;
  projectId: string;
  episodeId: string | null;
  platform: string;
  platformName?: string;
  accountAlias: string;
  title: string;
  description: string;
  tags: string[];
  videoAssetId: string | null;
  exportId: string | null;
  coverAssetId: string | null;
  status: PublishStatus;
  packagePath: string | null;
  warnings: string[];
  externalUrl: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublishPlatformPreset {
  id: string;
  displayName: string;
  titleMaxChars: number;
  descriptionMaxChars: number;
  maxTags: number;
  tagMaxChars: number;
  videoHint: string;
  tips: string[];
}

export interface PublishCheckItem {
  level: 'error' | 'warning' | 'info';
  field?: string;
  message: string;
}

export interface PublishFileInfo {
  name: string;
  size: number;
  kind: 'video' | 'cover' | 'json' | 'text' | 'other';
  mimeType: string;
}

export interface PublishDetail {
  record: PublishRecord;
  platform: PublishPlatformPreset;
  platforms: PublishPlatformPreset[];
  package: { dir: string; files: PublishFileInfo[] } | null;
  checklist: PublishCheckItem[];
  video: { assetId: string; source: 'export' | 'videoAsset'; width: number | null; height: number | null; durationMs: number | null; byteSize: number } | null;
  videoError: string | null;
  coverAsset: { id: string; width: number | null; height: number | null; originalName: string | null } | null;
}

export interface DemoCreateResult {
  project: Project;
  episodeId: string;
  compositionId: string;
  nodes: { character: string; prompt: string };
  steps: Array<{ name: string; kind: 'generation' | 'export'; id: string | null; status: string; message?: string }>;
  exportId: string | null;
  exportStatus: string | null;
  exportError: string | null;
}

export interface ProjectDetail {
  project: Project;
  episodes: Array<Episode & { shots: Shot[] }>;
  characters: Character[];
  compositions: Composition[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new ApiError(json?.error?.message ?? `请求失败（${res.status}）`, res.status, json?.error?.code);
  }
  return json as T;
}

export const api = {
  get: <T = any>(url: string) => request<T>('GET', url),
  post: <T = any>(url: string, body: unknown = {}) => request<T>('POST', url, body),
  patch: <T = any>(url: string, body: unknown = {}) => request<T>('PATCH', url, body),
  put: <T = any>(url: string, body: unknown = {}) => request<T>('PUT', url, body),
  del: <T = any>(url: string) => request<T>('DELETE', url),
};

export function assetUrl(assetId: string | null | undefined): string {
  return assetId ? `/api/assets/${assetId}/file` : '';
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const KIND_LABEL: Record<string, string> = {
  character: '角色卡',
  prompt: '提示词',
  image: '生图',
  video: '生视频',
  tts: '配音',
};

export const STATUS_LABEL: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  succeeded: '成功',
  failed: '失败',
  canceled: '已取消',
  draft: '草稿',
  package_ready: '发布包就绪',
  awaiting_confirm: '待确认',
  published: '已发布',
};

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s` : `${ms}ms`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
