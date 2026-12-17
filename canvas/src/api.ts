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

// ==================== v0.3 二期扩展 ====================

/** 剧本：一个项目/分集对应多份剧本，剧本有版本 */
export interface Script {
  id: string;
  projectId: string;
  episodeId: string | null;
  title: string;
  /** 当前最新版本号（从 1 开始） */
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
}

/** 剧本的某一版本内容（只追加，不覆盖） */
export interface ScriptVersion {
  id: string;
  scriptId: string;
  version: number;
  /** 剧本正文 */
  content: string;
  /** 备注 / 变更说明 */
  note: string;
  createdAt: string;
}

/** 拆镜头结果条目（前端适配层使用；后端可持久化为 shots） */
export interface ShotBreakdownItem {
  /** 序号（从 1 开始） */
  index: number;
  title: string;
  /** 这一段剧本原文 */
  scriptText: string;
  /** 画面提示词 */
  prompt: string;
  /** 台词 / 旁白 */
  dialogue: string;
  /** 字幕 */
  subtitleText?: string;
  /** 建议时长（毫秒） */
  durationMs?: number;
  /** 出场角色名（未建卡时是文本） */
  characters?: string[];
  /** 运镜 / 备注 */
  notes?: string;
}

export interface ScriptBreakdownResult {
  scriptId: string;
  version: number;
  /** 拆出的镜头列表 */
  shots: ShotBreakdownItem[];
  /** 可选：后端返回的生成任务 id（若走 generations 体系） */
  generationId?: string | null;
  /** 模型 / Provider 信息（用于在 UI 显示成本与模型来源） */
  providerId?: string;
  modelId?: string;
}

/** 数据复盘：单条指标记录 */
export type AnalyticsPlatform = 'douyin' | 'kuaishou' | 'bilibili' | 'xhs' | 'youtube' | 'other';

export interface AnalyticsRecord {
  id: string;
  projectId: string;
  episodeId: string | null;
  publishRecordId: string | null;
  platform: AnalyticsPlatform;
  accountAlias: string;
  /** 统计日期（YYYY-MM-DD） */
  statDate: string;
  plays: number;
  likes: number;
  comments: number;
  shares: number;
  favorites: number;
  newFans: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

/** 聚合结果（按项目/平台/账号/日期） */
export interface AnalyticsAggregate {
  projectId: string;
  projectName?: string;
  platform: AnalyticsPlatform | 'all';
  accountAlias: string | 'all';
  /** 时间区间 */
  fromDate: string;
  toDate: string;
  totalPlays: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalFavorites: number;
  totalNewFans: number;
  recordCount: number;
  /** 派生指标 */
  engagementRate: number;
  likeRate: number;
  shareRate: number;
}

/** 提示词模板：剧本拆镜头 / 分镜 / 审核 等 */
export type PromptTemplateKind = 'script_breakdown' | 'storyboard' | 'review' | 'custom';

export interface PromptTemplate {
  id: string;
  kind: PromptTemplateKind;
  name: string;
  /** 模板正文（可含 {{variable}} 占位符） */
  body: string;
  /** 模板中可替换的变量说明 */
  variables: Array<{ name: string; label: string; required: boolean; example?: string }>;
  /** 是否内置模板（内置不可删） */
  builtin: boolean;
  createdAt: string;
  updatedAt: string;
}

/** 前端适配层：把剧本/指标/模板接口集中在这里，后端未就绪时返回空集合或抛错 */
export const v03Api = {
  // ---------- 剧本 ----------
  listScripts: (projectId: string) => api.get<{ items: Script[] }>(`/api/projects/${encodeURIComponent(projectId)}/scripts`).then((r) => r.items ?? []),
  createScript: (projectId: string, input: { title: string; episodeId?: string | null; content?: string }) =>
    api.post<Script>(`/api/projects/${encodeURIComponent(projectId)}/scripts`, input),
  getScript: (scriptId: string) => api.get<Script & { versions: ScriptVersion[] }>(`/api/scripts/${encodeURIComponent(scriptId)}`),
  patchScript: (scriptId: string, patch: { title?: string; episodeId?: string | null }) => api.patch<Script>(`/api/scripts/${encodeURIComponent(scriptId)}`, patch),
  deleteScript: (scriptId: string) => api.del(`/api/scripts/${encodeURIComponent(scriptId)}`),
  /** 新增一个版本（只追加，不覆盖旧版本） */
  appendScriptVersion: (scriptId: string, input: { content: string; note?: string }) =>
    api.post<ScriptVersion>(`/api/scripts/${encodeURIComponent(scriptId)}/versions`, input),
  /** 把指定版本一键拆成镜头；后端可同步落库 shots，也可只返回结构化结果由前端确认后导入 */
  breakdownScript: (scriptId: string, input: { version?: number; providerId?: string; modelId?: string; autoImport?: boolean }) =>
    api.post<ScriptBreakdownResult>(`/api/scripts/${encodeURIComponent(scriptId)}/breakdown`, input),

  // ---------- 数据复盘 ----------
  listAnalytics: (query: { projectId?: string; platform?: AnalyticsPlatform; accountAlias?: string; fromDate?: string; toDate?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (query.projectId) qs.set('projectId', query.projectId);
    if (query.platform) qs.set('platform', query.platform);
    if (query.accountAlias) qs.set('accountAlias', query.accountAlias);
    if (query.fromDate) qs.set('fromDate', query.fromDate);
    if (query.toDate) qs.set('toDate', query.toDate);
    if (query.limit) qs.set('limit', String(query.limit));
    return api.get<{ items: AnalyticsRecord[] }>(`/api/analytics?${qs.toString()}`).then((r) => r.items ?? []);
  },
  createAnalytics: (input: Omit<AnalyticsRecord, 'id' | 'createdAt' | 'updatedAt'>) => api.post<AnalyticsRecord>('/api/analytics', input),
  patchAnalytics: (id: string, patch: Partial<Omit<AnalyticsRecord, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>>) =>
    api.patch<AnalyticsRecord>(`/api/analytics/${encodeURIComponent(id)}`, patch),
  deleteAnalytics: (id: string) => api.del(`/api/analytics/${encodeURIComponent(id)}`),
  aggregateAnalytics: (query: { projectId?: string; platform?: AnalyticsPlatform; accountAlias?: string; fromDate?: string; toDate?: string }) => {
    const qs = new URLSearchParams();
    if (query.projectId) qs.set('projectId', query.projectId);
    if (query.platform) qs.set('platform', query.platform);
    if (query.accountAlias) qs.set('accountAlias', query.accountAlias);
    if (query.fromDate) qs.set('fromDate', query.fromDate);
    if (query.toDate) qs.set('toDate', query.toDate);
    return api.get<{ items: AnalyticsAggregate[] }>(`/api/analytics/aggregate?${qs.toString()}`).then((r) => r.items ?? []);
  },

  // ---------- 提示词模板 ----------
  listPromptTemplates: (kind?: PromptTemplateKind) => {
    const qs = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    return api.get<{ items: PromptTemplate[] }>(`/api/prompt-templates${qs}`).then((r) => r.items ?? []);
  },
  createPromptTemplate: (input: Omit<PromptTemplate, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>) =>
    api.post<PromptTemplate>('/api/prompt-templates', input),
  patchPromptTemplate: (id: string, patch: Partial<Omit<PromptTemplate, 'id' | 'builtin' | 'createdAt' | 'updatedAt'>>) =>
    api.patch<PromptTemplate>(`/api/prompt-templates/${encodeURIComponent(id)}`, patch),
  deletePromptTemplate: (id: string) => api.del(`/api/prompt-templates/${encodeURIComponent(id)}`),
};

export const PLATFORM_LABEL: Record<AnalyticsPlatform, string> = {
  douyin: '抖音',
  kuaishou: '快手',
  bilibili: 'B站',
  xhs: '小红书',
  youtube: 'YouTube',
  other: '其他',
};

export const TEMPLATE_KIND_LABEL: Record<PromptTemplateKind, string> = {
  script_breakdown: '剧本拆镜头',
  storyboard: '分镜生成',
  review: '审核',
  custom: '自定义',
};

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
