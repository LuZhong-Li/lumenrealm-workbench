import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  api,
  errorMessage,
  type AssetBrief,
  type CanvasData,
  type CanvasNode,
  type CanvasNodeKind,
  type Character,
  type Composition,
  type ExportJob,
  type Generation,
  type ProjectDetail,
  type ProviderDefaults,
  type ProviderPublic,
  type Shot,
  type Take,
} from '../api.ts';
import { requestFocusNode } from './focus.ts';

export interface TakeWithAsset {
  take: Take;
  asset?: AssetBrief;
}

export interface WorkspaceValue {
  projectId: string;
  detail: ProjectDetail | null;
  canvas: CanvasData | null;
  generations: Generation[];
  exports: ExportJob[];
  providers: ProviderPublic[];
  providerDefaults: ProviderDefaults;
  selectedNodeId: string | null;
  selectedShotId: string | null;
  tab: 'canvas' | 'timeline' | 'publish' | 'script';
  loading: boolean;
  busy: boolean;
  notice: { text: string; kind: 'info' | 'error' } | null;
  setTab: (tab: 'canvas' | 'timeline' | 'publish' | 'script') => void;
  /** 从时间线「发布此成片」带到发布页的导出任务 id（只消费一次） */
  pendingPublishExportId: string | null;
  setPendingPublishExportId: (id: string | null) => void;
  openPublish: (exportId?: string | null) => void;
  selectNode: (id: string | null) => void;
  selectShot: (id: string | null) => void;
  setNotice: (notice: { text: string; kind: 'info' | 'error' } | null) => void;
  refresh: () => Promise<void>;
  runNode: (nodeId: string, overrides?: { providerId?: string; modelId?: string }) => Promise<void>;
  cancelGeneration: (id: string) => Promise<void>;
  retryGeneration: (id: string) => Promise<void>;
  patchNode: (id: string, patch: Record<string, unknown>) => Promise<CanvasNode | null>;
  createNode: (input: { kind: CanvasNodeKind; title?: string; x?: number; y?: number; data?: Record<string, unknown>; shotId?: string | null }) => Promise<CanvasNode | null>;
  deleteNode: (id: string) => Promise<void>;
  connect: (sourceNodeId: string, targetNodeId: string) => Promise<void>;
  disconnect: (edgeId: string) => Promise<void>;
  // 分集与镜头
  createEpisode: (title: string) => Promise<void>;
  deleteEpisode: (id: string) => Promise<void>;
  createShot: (episodeId: string, input?: Record<string, unknown>) => Promise<Shot | null>;
  patchShot: (id: string, patch: Record<string, unknown>) => Promise<void>;
  deleteShot: (id: string) => Promise<void>;
  // 角色卡
  createCharacter: (input: Record<string, unknown>) => Promise<void>;
  patchCharacter: (id: string, patch: Record<string, unknown>) => Promise<void>;
  deleteCharacter: (id: string) => Promise<void>;
  addCharacterAsset: (characterId: string, assetId: string, role?: string) => Promise<void>;
  removeCharacterAsset: (characterId: string, assetId: string) => Promise<void>;
  // 时间线与导出
  createComposition: (input?: { name?: string; episodeId?: string | null; fromEpisode?: boolean }) => Promise<Composition | null>;
  patchComposition: (id: string, patch: { name?: string; data?: { clips: any[] } }) => Promise<void>;
  deleteComposition: (id: string) => Promise<void>;
  createExport: (compositionId: string | null, target: 'mp4' | 'jianying_draft', burnSubtitles?: boolean) => Promise<void>;
  cancelExport: (id: string) => Promise<void>;
  // 派生查询
  charactersById: Record<string, Character>;
  nodesById: Record<string, CanvasNode>;
  takesById: Record<string, TakeWithAsset>;
  nodesByShot: Record<string, CanvasNode[]>;
  activeByNode: Record<string, Generation>;
  lastByNode: Record<string, Generation>;
  nodeTitle: (nodeId: string | null) => string;
  shotById: (shotId: string | null) => Shot | undefined;
}

const Ctx = createContext<WorkspaceValue | null>(null);

export function useWorkspace(): WorkspaceValue {
  const value = useContext(Ctx);
  if (!value) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return value;
}

export function WorkspaceProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [canvas, setCanvas] = useState<CanvasData | null>(null);
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [exports, setExports] = useState<ExportJob[]>([]);
  const [providers, setProviders] = useState<ProviderPublic[]>([]);
  const [providerDefaults, setProviderDefaults] = useState<ProviderDefaults>({});
  const refreshSeq = useRef(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [tab, setTab] = useState<'canvas' | 'timeline' | 'publish' | 'script'>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'timeline' || t === 'publish' || t === 'script') return t;
    try {
      const next = sessionStorage.getItem('lumenrealm:nextTab');
      if (next === 'timeline' || next === 'publish' || next === 'script') {
        sessionStorage.removeItem('lumenrealm:nextTab');
        return next;
      }
    } catch {
      /* ignore */
    }
    return 'canvas';
  });
  const [pendingPublishExportId, setPendingPublishExportId] = useState<string | null>(null);
  const openPublish = useCallback((exportId?: string | null) => {
    setPendingPublishExportId(exportId ?? null);
    setTab('publish');
  }, []);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNoticeState] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  const setNotice = useCallback((n: { text: string; kind: 'info' | 'error' } | null) => {
    setNoticeState(n);
    window.clearTimeout(noticeTimer.current);
    if (n) noticeTimer.current = window.setTimeout(() => setNoticeState(null), n.kind === 'error' ? 6000 : 3000);
  }, []);

  const refresh = useCallback(async () => {
    const pid = encodeURIComponent(projectId);
    const seq = ++refreshSeq.current;
    const [d, c, g, e] = await Promise.all([
      api.get<ProjectDetail>(`/api/projects/${pid}`),
      api.get<CanvasData>(`/api/projects/${pid}/canvas`),
      api.get<{ items: Generation[] }>(`/api/generations?projectId=${pid}&limit=80`),
      api.get<{ items: ExportJob[] }>(`/api/exports?projectId=${pid}&limit=20`),
    ]);
    // 只接受最新一次请求的结果：较慢的旧轮询响应返回时直接丢弃，避免覆盖较新的状态
    if (seq !== refreshSeq.current) return;
    setDetail(d);
    setCanvas(c);
    setGenerations(g.items);
    setExports(e.items);
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refresh();
        const p = await api.get<{ providers: ProviderPublic[]; defaults?: ProviderDefaults }>('/api/providers');
        if (!cancelled) {
          setProviders(p.providers);
          setProviderDefaults(p.defaults ?? {});
        }
      } catch (err) {
        if (!cancelled) setNotice({ text: errorMessage(err), kind: 'error' });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh, setNotice]);

  // 轮询：有进行中的任务时 1.2s，否则 4s
  const hasActive = useMemo(() => generations.some((g) => g.status === 'queued' || g.status === 'running') || exports.some((x) => x.status === 'queued' || x.status === 'running'), [generations, exports]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      refresh().catch(() => {});
    }, hasActive ? 1200 : 4000);
    return () => window.clearInterval(timer);
  }, [hasActive, refresh]);

  /** 包装写操作：统一 busy / 错误提示 / 刷新 */
  const mutate = useCallback(
    async <T,>(fn: () => Promise<T>, opts: { silent?: boolean } = {}): Promise<T | null> => {
      setBusy(true);
      try {
        const res = await fn();
        await refresh();
        return res;
      } catch (err) {
        if (!opts.silent) setNotice({ text: errorMessage(err), kind: 'error' });
        return null;
      } finally {
        setBusy(false);
      }
    },
    [refresh, setNotice],
  );

  const selectNode = useCallback((id: string | null) => {
    setSelectedNodeId(id);
    if (id) setSelectedShotId(null);
  }, []);
  const selectShot = useCallback((id: string | null) => {
    setSelectedShotId(id);
    if (id) setSelectedNodeId(null);
  }, []);

  const runNode = useCallback(
    async (nodeId: string, overrides: { providerId?: string; modelId?: string } = {}) => {
      await mutate(async () => {
        await api.post(`/api/canvas/nodes/${nodeId}/run`, overrides);
      });
    },
    [mutate],
  );

  const cancelGeneration = useCallback(
    async (id: string) => {
      await mutate(() => api.post(`/api/generations/${id}/cancel`, {}));
    },
    [mutate],
  );
  const retryGeneration = useCallback(
    async (id: string) => {
      await mutate(() => api.post(`/api/generations/${id}/retry`, {}));
    },
    [mutate],
  );
  const patchNode = useCallback(
    async (id: string, patch: Record<string, unknown>) => mutate(() => api.patch<CanvasNode>(`/api/canvas/nodes/${id}`, patch)),
    [mutate],
  );
  const createNode = useCallback(
    async (input: { kind: CanvasNodeKind; title?: string; x?: number; y?: number; data?: Record<string, unknown>; shotId?: string | null }) => {
      const node = await mutate(() => api.post<CanvasNode>(`/api/projects/${projectId}/canvas/nodes`, input));
      if (node) {
        setSelectedNodeId(node.id);
        setSelectedShotId(null);
        requestFocusNode(node.id);
      }
      return node;
    },
    [mutate, projectId],
  );
  const deleteNode = useCallback(
    async (id: string) => {
      await mutate(() => api.del(`/api/canvas/nodes/${id}`));
      setSelectedNodeId((cur) => (cur === id ? null : cur));
    },
    [mutate],
  );
  const connect = useCallback(
    async (sourceNodeId: string, targetNodeId: string) => {
      await mutate(() => api.post(`/api/projects/${projectId}/canvas/edges`, { sourceNodeId, targetNodeId }));
    },
    [mutate, projectId],
  );
  const disconnect = useCallback(
    async (edgeId: string) => {
      await mutate(() => api.del(`/api/canvas/edges/${edgeId}`));
    },
    [mutate],
  );

  const createEpisode = useCallback(
    async (title: string) => {
      await mutate(() => api.post(`/api/projects/${projectId}/episodes`, { title }));
    },
    [mutate, projectId],
  );
  const deleteEpisode = useCallback(
    async (id: string) => {
      await mutate(() => api.del(`/api/episodes/${id}`));
    },
    [mutate],
  );
  const createShot = useCallback(
    async (episodeId: string, input: Record<string, unknown> = {}) => {
      const shot = await mutate(() => api.post<Shot>(`/api/episodes/${episodeId}/shots`, input));
      if (shot) {
        setSelectedShotId(shot.id);
        setSelectedNodeId(null);
      }
      return shot;
    },
    [mutate],
  );
  const patchShot = useCallback(
    async (id: string, patch: Record<string, unknown>) => {
      await mutate(() => api.patch(`/api/shots/${id}`, patch));
    },
    [mutate],
  );
  const deleteShot = useCallback(
    async (id: string) => {
      await mutate(() => api.del(`/api/shots/${id}`));
      setSelectedShotId((cur) => (cur === id ? null : cur));
    },
    [mutate],
  );

  const createCharacter = useCallback(
    async (input: Record<string, unknown>) => {
      const res = await mutate(() => api.post<{ character: Character; node: CanvasNode }>(`/api/projects/${projectId}/characters`, input));
      if (res) {
        setSelectedNodeId(res.node.id);
        setSelectedShotId(null);
        requestFocusNode(res.node.id);
      }
    },
    [mutate, projectId],
  );
  const patchCharacter = useCallback(
    async (id: string, patch: Record<string, unknown>) => {
      await mutate(() => api.patch(`/api/characters/${id}`, patch));
    },
    [mutate],
  );
  const deleteCharacter = useCallback(
    async (id: string) => {
      await mutate(() => api.del(`/api/characters/${id}`));
    },
    [mutate],
  );
  const addCharacterAsset = useCallback(
    async (characterId: string, assetId: string, role = 'reference') => {
      await mutate(() => api.post(`/api/characters/${characterId}/assets`, { assetId, role }));
    },
    [mutate],
  );
  const removeCharacterAsset = useCallback(
    async (characterId: string, assetId: string) => {
      await mutate(() => api.del(`/api/characters/${characterId}/assets/${assetId}`));
    },
    [mutate],
  );

  const createComposition = useCallback(
    async (input: { name?: string; episodeId?: string | null; fromEpisode?: boolean } = {}) => {
      return mutate(() => api.post<Composition>(`/api/projects/${projectId}/compositions`, input));
    },
    [mutate, projectId],
  );
  const patchComposition = useCallback(
    async (id: string, patch: { name?: string; data?: { clips: any[] } }) => {
      // 失败时通过全局提示告知用户，不静默吞掉
      await mutate(() => api.patch(`/api/compositions/${id}`, patch));
    },
    [mutate],
  );
  const deleteComposition = useCallback(
    async (id: string) => {
      await mutate(() => api.del(`/api/compositions/${id}`));
    },
    [mutate],
  );

  const createExport = useCallback(
    async (compositionId: string | null, target: 'mp4' | 'jianying_draft', burnSubtitles = true) => {
      await mutate(() => api.post(`/api/projects/${projectId}/exports`, { compositionId: compositionId ?? undefined, target, burnSubtitles }));
    },
    [mutate, projectId],
  );
  const cancelExport = useCallback(
    async (id: string) => {
      await mutate(() => api.post(`/api/exports/${id}/cancel`, {}));
    },
    [mutate],
  );

  // ---------- 派生数据 ----------
  const charactersById = useMemo(() => Object.fromEntries((detail?.characters ?? []).map((c) => [c.id, c])), [detail]);
  const nodesById = useMemo(() => Object.fromEntries((canvas?.nodes ?? []).map((n) => [n.id, n])), [canvas]);
  const takesById = useMemo(() => {
    const map: Record<string, TakeWithAsset> = {};
    for (const n of canvas?.nodes ?? []) {
      for (const t of n.takes ?? []) map[t.id] = { take: t, asset: t.assetId ? canvas?.assets[t.assetId] : undefined };
    }
    // 所属节点已删除、但仍被镜头选用的 Take
    for (const t of canvas?.looseTakes ?? []) {
      if (!map[t.id]) map[t.id] = { take: t, asset: t.assetId ? canvas?.assets[t.assetId] : undefined };
    }
    return map;
  }, [canvas]);
  const nodesByShot = useMemo(() => {
    const map: Record<string, CanvasNode[]> = {};
    for (const n of canvas?.nodes ?? []) {
      if (!n.shotId) continue;
      (map[n.shotId] ??= []).push(n);
    }
    return map;
  }, [canvas]);
  const { activeByNode, lastByNode } = useMemo(() => {
    const active: Record<string, Generation> = {};
    const last: Record<string, Generation> = {};
    // generations 按 created_at DESC 排序：先遇到的就是最新
    for (const g of generations) {
      if (!g.nodeId) continue;
      if (!last[g.nodeId]) last[g.nodeId] = g;
      if ((g.status === 'queued' || g.status === 'running') && !active[g.nodeId]) active[g.nodeId] = g;
    }
    return { activeByNode: active, lastByNode: last };
  }, [generations]);
  const nodeTitle = useCallback((nodeId: string | null) => (nodeId ? nodesById[nodeId]?.title || nodeId : ''), [nodesById]);
  const shotById = useCallback((shotId: string | null) => {
    if (!shotId) return undefined;
    for (const ep of detail?.episodes ?? []) {
      const s = ep.shots?.find((x) => x.id === shotId);
      if (s) return s;
    }
    return undefined;
  }, [detail]);

  const value: WorkspaceValue = {
    projectId,
    detail,
    canvas,
    generations,
    exports,
    providers,
    providerDefaults,
    selectedNodeId,
    selectedShotId,
    tab,
    loading,
    busy,
    notice,
    setTab,
    pendingPublishExportId,
    setPendingPublishExportId,
    openPublish,
    selectNode,
    selectShot,
    setNotice,
    refresh,
    runNode,
    cancelGeneration,
    retryGeneration,
    patchNode,
    createNode,
    deleteNode,
    connect,
    disconnect,
    createEpisode,
    deleteEpisode,
    createShot,
    patchShot,
    deleteShot,
    createCharacter,
    patchCharacter,
    deleteCharacter,
    addCharacterAsset,
    removeCharacterAsset,
    createComposition,
    patchComposition,
    deleteComposition,
    createExport,
    cancelExport,
    charactersById,
    nodesById,
    takesById,
    nodesByShot,
    activeByNode,
    lastByNode,
    nodeTitle,
    shotById,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
