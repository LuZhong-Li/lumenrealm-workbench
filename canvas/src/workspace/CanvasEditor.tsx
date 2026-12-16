import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import { assetUrl, formatDuration, type CanvasNode } from '../api.ts';
import { KindChip, TakeMedia } from '../components.tsx';
import { consumePendingFocus } from './focus.ts';
import { useWorkspace } from './WorkspaceContext.tsx';

function WorkNode({ data, selected }: NodeProps) {
  const ws = useWorkspace();
  const node = (data as { node: CanvasNode }).node;
  const character = node.refId ? ws.charactersById[node.refId] : undefined;
  const currentTake = (node.takes ?? []).find((t) => t.id === node.currentTakeId);
  const asset = currentTake?.assetId ? ws.canvas?.assets[currentTake.assetId] : undefined;
  const active = ws.activeByNode[node.id];
  const last = ws.lastByNode[node.id];
  const isGen = node.kind === 'image' || node.kind === 'video' || node.kind === 'tts';
  const hasTarget = isGen;

  let preview = null;
  if (node.kind === 'character') {
    const firstAsset = character?.assets?.[0]?.assetId;
    preview = (
      <div className="work-node-preview">
        {firstAsset ? (
          <img src={assetUrl(firstAsset)} alt="" draggable={false} />
        ) : (
          <span style={{ fontSize: 30, opacity: 0.5 }}>◉</span>
        )}
      </div>
    );
  } else if (node.kind === 'prompt') {
    preview = <div className="node-prompt-text" style={{ maxHeight: 96 }}>{String(node.data.text || '（空提示词）')}</div>;
  } else if (node.kind === 'tts') {
    preview = currentTake ? (
      <div className="nodrag">
        <TakeMedia take={currentTake} asset={asset} />
      </div>
    ) : (
      <div className="node-prompt-text">{String(node.data.text || '（未填写文本，将使用镜头台词）')}</div>
    );
  } else {
    preview = (
      <div className="work-node-preview">
        {currentTake ? <TakeMedia take={currentTake} asset={asset} /> : <span>尚未生成</span>}
      </div>
    );
  }

  const meta: string[] = [];
  if (node.kind === 'character') {
    if (character?.role) meta.push(character.role);
    if (character?.voiceId) meta.push(`音色 ${character.voiceId}`);
    if (character?.appearancePrompt) {
      preview = (
        <>
          {preview}
          <div className="node-prompt-text">{character.appearancePrompt}</div>
        </>
      );
    }
  } else if (node.kind === 'image') {
    if (node.data.model) meta.push(String(node.data.model));
    meta.push(node.data.seed !== null && node.data.seed !== undefined && node.data.seed !== '' ? `seed ${node.data.seed}` : 'seed 随机');
    if (node.data.count && Number(node.data.count) > 1) meta.push(`×${node.data.count}`);
  } else if (node.kind === 'video') {
    if (node.data.model) meta.push(String(node.data.model));
    meta.push(`${node.data.durationSec ?? 5}s`);
    if (node.data.resolution) meta.push(String(node.data.resolution));
    if (node.data.seed !== null && node.data.seed !== undefined && node.data.seed !== '') meta.push(`seed ${node.data.seed}`);
  } else if (node.kind === 'tts') {
    if (node.data.model) meta.push(String(node.data.model));
    meta.push(node.data.voice ? `音色 ${node.data.voice}` : '音色取角色卡');
  } else if (node.kind === 'prompt') {
    meta.push(`${String(node.data.text || '').length} 字`);
  }

  return (
    <div className={`work-node ${selected ? 'selected' : ''} ${node.dirty ? 'dirty' : ''}`}>
      {hasTarget && <Handle type="target" position={Position.Left} id="in" className="handle-in" />}
      <Handle type="source" position={Position.Right} id="out" className="handle-out" />
      <div className="work-node-header">
        <KindChip kind={node.kind} />
        <span className="work-node-title" title={node.title}>
          {node.title || node.kind}
        </span>
        {Boolean(node.dirty) && <span className="chip dirty">待更新</span>}
      </div>
      <div className="work-node-body">
        {preview}
        {node.kind === 'prompt' && <div className="node-meta">{meta.join(' · ')}</div>}
        {meta.length > 0 && node.kind !== 'prompt' && <div className="node-meta">{meta.join(' · ')}</div>}
        {active && (
          <div className="node-banner running">
            {active.status === 'queued' ? '排队中…' : `${active.progress?.message || active.progress?.phase || '执行中'}${typeof active.progress?.percent === 'number' ? ` ${active.progress.percent}%` : ''}`}
          </div>
        )}
        {!active && last && last.status === 'failed' && <div className="node-banner error">上次失败：{last.errorMessage || last.errorCode}</div>}
        {Boolean(node.dirty) && !active && <div className="node-banner dirty">⚠ {node.dirtyReason || '上游已变更，需要重新生成'}</div>}
        {isGen && (
          <div className="node-foot">
            <button
              className="btn small primary nodrag"
              disabled={Boolean(active) || ws.busy}
              onClick={(e) => {
                e.stopPropagation();
                void ws.runNode(node.id);
              }}
            >
              {active ? '生成中…' : currentTake ? '↻ 重新生成' : '▶ 生成'}
            </button>
            {currentTake && <span className="dim small">v{currentTake.version}</span>}
            <span className="grow" />
            {currentTake && asset?.durationMs && currentTake.kind !== 'image' && currentTake.kind !== 'subtitle' ? (
              <span className="dim small">{formatDuration(asset.durationMs)}</span>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

const nodeTypes = { work: WorkNode };

function CanvasInner() {
  const ws = useWorkspace();
  const rf = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<string | null>(null);
  const pendingPosRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const [rfNodes, setRfNodes] = useState<Node[]>([]);

  const serverNodes = ws.canvas?.nodes;
  const selectedNodeId = ws.selectedNodeId;

  useEffect(() => {
    const list = serverNodes ?? [];
    setRfNodes((prev) => {
      const prevById = new Map(prev.map((p) => [p.id, p]));
      return list.map((n) => {
        const old = prevById.get(n.id);
        let position = { x: n.positionX, y: n.positionY };
        if (old && draggingRef.current === n.id) {
          position = old.position;
        } else {
          const pending = pendingPosRef.current;
          if (pending && pending.id === n.id) {
            if (n.positionX === pending.x && n.positionY === pending.y) {
              pendingPosRef.current = null; // 服务端已确认拖拽后的坐标
            } else if (old) {
              // 保存尚未被服务端确认前，忽略在途轮询里的旧坐标，避免节点被弹回原位
              position = old.position;
            }
          }
        }
        return {
          id: n.id,
          type: 'work',
          position,
          data: { node: n },
          selected: n.id === selectedNodeId,
          draggable: true,
        } satisfies Node;
      });
    });
  }, [serverNodes, selectedNodeId]);

  const rfEdges: Edge[] = useMemo(
    () =>
      (ws.canvas?.edges ?? []).map((e) => ({
        id: e.id,
        source: e.sourceNodeId,
        target: e.targetNodeId,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        markerEnd: { type: MarkerType.ArrowClosed, color: '#4a5c85', width: 16, height: 16 },
      })),
    [ws.canvas?.edges],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      for (const c of changes) {
        if (c.type === 'remove') {
          const node = ws.nodesById[c.id];
          const hasTakes = (node?.takes?.length ?? 0) > 0;
          if (!hasTakes || confirm(`删除节点「${node?.title || ''}」？节点产物会保留在素材库，镜头已选用的 Take 不受影响。`)) {
            void ws.deleteNode(c.id);
          }
        }
      }
      const rest = changes.filter((c) => c.type !== 'remove' && c.type !== 'select');
      if (rest.length) setRfNodes((prev) => applyNodeChanges(rest, prev));
    },
    [ws],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      for (const c of changes) {
        if (c.type === 'remove') void ws.disconnect(c.id);
      }
    },
    [ws],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (conn.source && conn.target) void ws.connect(conn.source, conn.target);
    },
    [ws],
  );

  // 新建 / 树里点击「定位」时把画布中心移到该节点
  const tryFocus = useCallback(() => {
    const id = consumePendingFocus((nid) => Boolean(ws.nodesById[nid]));
    if (!id) return;
    const n = ws.nodesById[id];
    if (!n) return;
    try {
      rf.setCenter(n.positionX + 113, n.positionY + 80, { zoom: 1, duration: 300 });
    } catch {
      /* 画布尚未就绪 */
    }
  }, [rf, ws.nodesById]);

  useEffect(() => {
    tryFocus();
  }, [tryFocus]);

  useEffect(() => {
    window.addEventListener('lumen:focus-node', tryFocus);
    return () => window.removeEventListener('lumen:focus-node', tryFocus);
  }, [tryFocus]);

  /** 在视口中心附近找一个不与现有节点重叠的位置 */
  const addNodeAtCenter = (kind: 'prompt' | 'image' | 'video' | 'tts') => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    const center = rect
      ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2 - 113, y: rect.top + rect.height / 2 - 90 })
      : { x: 200, y: 200 };
    const existing = ws.canvas?.nodes ?? [];
    const isFree = (x: number, y: number) => existing.every((n) => Math.abs(n.positionX - x) > 240 || Math.abs(n.positionY - y) > 230);
    let pos = center;
    search: for (let ring = 0; ring < 12; ring++) {
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const x = center.x + dx * 260;
          const y = center.y + dy * 250;
          if (isFree(x, y)) {
            pos = { x, y };
            break search;
          }
        }
      }
    }
    void ws.createNode({ kind, x: Math.round(pos.x), y: Math.round(pos.y) });
  };

  return (
    <div className="canvas-wrap" ref={wrapperRef}>
      <div className="canvas-toolbar">
        <button className="btn small" onClick={() => addNodeAtCenter('prompt')}>
          ＋ 提示词
        </button>
        <button className="btn small" onClick={() => addNodeAtCenter('image')}>
          ＋ 生图
        </button>
        <button className="btn small" onClick={() => addNodeAtCenter('video')}>
          ＋ 生视频
        </button>
        <button className="btn small" onClick={() => addNodeAtCenter('tts')}>
          ＋ 配音
        </button>
      </div>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={(_, node) => ws.selectNode(node.id)}
        onPaneClick={() => ws.selectNode(null)}
        onNodeDragStart={(_, node) => {
          draggingRef.current = node.id;
        }}
        onNodeDragStop={(_, node) => {
          const x = Math.round(node.position.x);
          const y = Math.round(node.position.y);
          draggingRef.current = null;
          pendingPosRef.current = { id: node.id, x, y };
          void ws.patchNode(node.id, { x, y }).then((res) => {
            if (!res && pendingPosRef.current?.id === node.id) {
              pendingPosRef.current = null;
              void ws.refresh();
            }
          });
        }}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={2}
        deleteKeyCode={['Delete', 'Backspace']}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="#1c2333" gap={22} size={1.5} />
        <Controls showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          style={{ background: '#10141d', border: '1px solid #222a3a' }}
          nodeColor={(n) => {
            const kind = ((n.data as any)?.node as CanvasNode | undefined)?.kind;
            return kind === 'image' ? '#3b82f6' : kind === 'video' ? '#a855f7' : kind === 'tts' ? '#10b981' : kind === 'character' ? '#f59e0b' : '#64748b';
          }}
          maskColor="rgba(8,10,15,0.6)"
        />
      </ReactFlow>
      {(ws.canvas?.nodes.length ?? 0) === 0 && (
        <div className="empty" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
          空白画布：用左上角按钮添加「提示词 / 生图 / 生视频 / 配音」节点，或在左侧新建角色卡与镜头
        </div>
      )}
    </div>
  );
}

export function CanvasEditor() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
