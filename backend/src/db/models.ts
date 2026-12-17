/** 数据库行对应的模型（字段与 camelRow 的输出一致） */

export type CanvasNodeKind = 'character' | 'prompt' | 'image' | 'video' | 'tts';
export type GenerationKind = 'image' | 'video' | 'tts';
export type TakeKind = 'image' | 'video' | 'audio' | 'subtitle';
export type GenerationStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';
export type ExportStatus = GenerationStatus;
export type ExportTarget = 'mp4' | 'jianying_draft';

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
}

export interface Episode {
  id: string;
  projectId: string;
  title: string;
  orderIndex: number;
  synopsis: string;
  createdAt: string;
  updatedAt: string;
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
  createdAt: string;
  updatedAt: string;
  assets?: Array<{ assetId: string; role: string }>;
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
  createdAt: string;
  updatedAt: string;
  characterIds?: string[];
  takes?: Record<string, string>; // role -> takeId (shot_takes)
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
  source: 'upload' | 'generation' | 'export' | 'import';
  createdAt: string;
  tags?: string[];
}

export interface CanvasNode {
  id: string;
  projectId: string;
  kind: CanvasNodeKind;
  title: string;
  positionX: number;
  positionY: number;
  data: Record<string, unknown>;
  refId: string | null;
  shotId: string | null;
  currentTakeId: string | null;
  dirty: boolean;
  dirtyReason: string | null;
  dirtyAt: string | null;
  createdAt: string;
  updatedAt: string;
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

export interface GenerationProgress {
  phase: string;
  percent?: number;
  message?: string;
}

export interface Generation {
  id: string;
  projectId: string;
  nodeId: string | null;
  shotId: string | null;
  kind: GenerationKind;
  providerId: string;
  modelId: string;
  prompt: string;
  negativePrompt: string;
  params: Record<string, unknown>;
  inputs: Record<string, unknown>;
  seed: number | null;
  seedUsed: string | null;
  status: GenerationStatus;
  progress: GenerationProgress | null;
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

export interface Take {
  id: string;
  generationId: string;
  projectId: string;
  nodeId: string | null;
  shotId: string | null;
  kind: TakeKind;
  assetId: string | null;
  textContent: string | null;
  label: string;
  version: number;
  meta: Record<string, unknown>;
  createdAt: string;
}

export interface TimelineClip {
  id: string;
  shotId?: string | null;
  title?: string;
  videoTakeId?: string | null;
  imageTakeId?: string | null;
  audioTakeId?: string | null;
  subtitleTakeId?: string | null;
  subtitle?: string;
  durationMs?: number;
  transition?: 'cut' | 'fade';
}

export interface Composition {
  id: string;
  projectId: string;
  episodeId: string | null;
  name: string;
  data: { clips: TimelineClip[] };
  createdAt: string;
  updatedAt: string;
}

export interface ExportJob {
  id: string;
  projectId: string;
  compositionId: string | null;
  target: ExportTarget;
  status: ExportStatus;
  params: Record<string, unknown>;
  outputAssetId: string | null;
  outputPath: string | null;
  log: string;
  errorMessage: string | null;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface ProviderConfig {
  providerId: string;
  enabled: number;
  baseUrl: string | null;
  models: Record<string, unknown>;
  extra: Record<string, unknown>;
  updatedAt: string;
}

export interface Script {
  id: string;
  projectId: string;
  episodeId: string | null;
  title: string;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptVersion {
  id: string;
  scriptId: string;
  version: number;
  content: string;
  note: string;
  createdAt: string;
}

export interface AnalyticsRecord {
  id: string;
  projectId: string;
  episodeId: string | null;
  publishRecordId: string | null;
  platform: string;
  accountAlias: string;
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

export interface PromptTemplate {
  id: string;
  kind: string;
  name: string;
  body: string;
  variables: Array<{ name: string; label: string; required: boolean; example?: string }>;
  builtin: boolean;
  createdAt: string;
  updatedAt: string;
}
