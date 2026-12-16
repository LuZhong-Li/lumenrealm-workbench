import { useState } from 'react';
import { formatTime } from '../api.ts';
import { KindChip, StatusBadge } from '../components.tsx';
import { useWorkspace } from './WorkspaceContext.tsx';

/** 画布底部的任务停靠栏：展示当前项目的生成 / 导出任务 */
export function TaskDock() {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const gens = ws.generations.slice(0, 40);
  const activeGens = gens.filter((g) => g.status === 'queued' || g.status === 'running');
  const activeExports = ws.exports.filter((e) => e.status === 'queued' || e.status === 'running');
  const activeCount = activeGens.length + activeExports.length;
  if (gens.length === 0 && ws.exports.length === 0) return null;

  return (
    <div className="task-dock">
      <div className="task-dock-head" onClick={() => setOpen((v) => !v)}>
        <span className={`status ${activeCount > 0 ? 'running' : 'succeeded'}`}>{activeCount > 0 ? `进行中 ${activeCount}` : '队列空闲'}</span>
        <span className="muted grow nowrap">
          {activeGens[0]
            ? `${ws.nodeTitle(activeGens[0].nodeId)} · ${activeGens[0].progress?.message || activeGens[0].progress?.phase || activeGens[0].status}`
            : activeExports[0]
              ? `导出 ${activeExports[0].target === 'mp4' ? 'MP4' : '剪映草稿'} · ${activeExports[0].status}`
              : gens[0]
                ? `最近：${ws.nodeTitle(gens[0].nodeId) || gens[0].kind} · ${gens[0].status}`
                : '暂无任务'}
        </span>
        <button className="btn ghost small">{open ? '收起 ▾' : '展开 ▴'}</button>
      </div>
      {open && (
        <div className="task-dock-list">
          {ws.exports.slice(0, 4).map((job) => (
            <div key={job.id} className="task-row">
              <span className="chip kind-video">导出</span>
              <span className="task-prompt">
                {job.target === 'mp4' ? 'MP4 成片' : '剪映草稿'} · {formatTime(job.createdAt)}
                {job.errorMessage ? ` · ${job.errorMessage}` : ''}
              </span>
              <StatusBadge status={job.status} />
              {(job.status === 'queued' || job.status === 'running') && (
                <button className="btn small danger" onClick={() => void ws.cancelExport(job.id)}>
                  取消
                </button>
              )}
            </div>
          ))}
          {gens.slice(0, 20).map((g) => (
            <div key={g.id} className="task-row" title={g.prompt}>
              <KindChip kind={g.kind} />
              <span className="nowrap" style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {ws.nodeTitle(g.nodeId) || '—'}
              </span>
              <span className="task-prompt">{g.status === 'failed' ? g.errorMessage || g.errorCode : g.prompt}</span>
              <span className="dim small nowrap">
                {g.costAmount} {g.costCurrency}
              </span>
              <StatusBadge status={g.status} progress={g.progress} />
              {(g.status === 'queued' || g.status === 'running') && (
                <button className="btn small danger" onClick={() => void ws.cancelGeneration(g.id)}>
                  取消
                </button>
              )}
              {(g.status === 'failed' || g.status === 'canceled') && (
                <button className="btn small" onClick={() => void ws.retryGeneration(g.id)}>
                  重试
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
