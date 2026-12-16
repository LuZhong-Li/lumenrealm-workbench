import { Fragment, useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatTime, type Generation, type Project } from '../api.ts';
import { KindChip, StatusBadge } from '../components.tsx';

const STATUS_TABS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'active', label: '进行中' },
  { value: 'succeeded', label: '成功' },
  { value: 'failed', label: '失败' },
  { value: 'canceled', label: '已取消' },
];

const KIND_TABS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部类型' },
  { value: 'image', label: '生图' },
  { value: 'video', label: '生视频' },
  { value: 'tts', label: '配音' },
];

function money(map: Record<string, number> | undefined): string {
  const entries = Object.entries(map ?? {}).filter(([, v]) => v !== 0);
  if (entries.length === 0) return '0';
  return entries.map(([cur, v]) => `${cur === 'CNY' ? '¥' : cur === 'USD' ? '$' : cur + ' '}${Number(v).toFixed(2)}`).join(' · ');
}

function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function TasksPage() {
  const [gens, setGens] = useState<Generation[]>([]);
  const [projects, setProjects] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<{ total: Record<string, number>; today: Record<string, number>; count: number } | null>(null);
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [g, p, s] = await Promise.all([
        api.get<{ items: Generation[] }>('/api/generations?limit=300'),
        api.get<{ items: Project[] }>('/api/projects?includeArchived=1'),
        api.get<{ total: Record<string, number>; today: Record<string, number>; count: number }>('/api/generations/summary/cost'),
      ]);
      setGens(g.items);
      setProjects(Object.fromEntries(p.items.map((x) => [x.id, x.name])));
      setSummary(s);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [load]);

  const filtered = gens.filter((g) => {
    if (kind && g.kind !== kind) return false;
    if (status === 'active') return g.status === 'queued' || g.status === 'running';
    if (status && g.status !== status) return false;
    return true;
  });
  const activeCount = gens.filter((g) => g.status === 'queued' || g.status === 'running').length;

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">任务队列</h1>
          <div className="muted small">单进程串行执行。每次生成都记录提示词、模型、参数、seed 与费用，用于镜头复现与成本统计</div>
        </div>
        <button className="btn" onClick={() => void load()}>刷新</button>
      </div>

      <div className="stat-grid">
        <div className="stat-card">
          <div className="stat-value">{money(summary?.total)}</div>
          <div className="stat-label">累计生成费用（按币种）</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{money(summary?.today)}</div>
          <div className="stat-label">今日费用</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{summary?.count ?? 0}</div>
          <div className="stat-label">成功生成次数</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{activeCount}</div>
          <div className="stat-label">进行中 / 排队</div>
        </div>
      </div>

      <div className="row row-wrap" style={{ marginBottom: 10 }}>
        {STATUS_TABS.map((t) => (
          <button key={t.value} className={`btn small ${status === t.value ? 'active' : ''}`} onClick={() => setStatus(t.value)}>
            {t.label}
          </button>
        ))}
        <span style={{ width: 8 }} />
        {KIND_TABS.map((t) => (
          <button key={t.value} className={`btn small ${kind === t.value ? 'active' : ''}`} onClick={() => setKind(t.value)}>
            {t.label}
          </button>
        ))}
        <span className="dim small">显示 {filtered.length} / {gens.length} 条</span>
      </div>

      {error && <div className="error-bar" style={{ marginBottom: 10 }}>{error}</div>}

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table className="table">
          <thead>
            <tr>
              <th>时间</th>
              <th>类型</th>
              <th>状态</th>
              <th>项目</th>
              <th>提示词</th>
              <th>Provider / 模型</th>
              <th>Seed</th>
              <th>费用</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9}>
                  <div className="empty">没有任务记录</div>
                </td>
              </tr>
            )}
            {filtered.map((g) => (
              <Fragment key={g.id}>
                <tr className="clickable" onClick={() => setExpandedId(expandedId === g.id ? null : g.id)}>
                  <td className="nowrap small muted">{formatTime(g.createdAt)}</td>
                  <td><KindChip kind={g.kind} /></td>
                  <td><StatusBadge status={g.status} progress={g.progress} /></td>
                  <td className="nowrap">{projects[g.projectId] ?? '—'}</td>
                  <td style={{ maxWidth: 280 }}>
                    <div className="nowrap" title={g.prompt}>
                      {g.status === 'failed' ? g.errorMessage || g.prompt || '—' : g.prompt || '—'}
                    </div>
                  </td>
                  <td className="small">
                    <div className="nowrap">{g.providerId}</div>
                    <div className="dim nowrap mono">{g.modelId}</div>
                  </td>
                  <td className="small mono">{g.seedUsed ?? g.seed ?? '—'}</td>
                  <td className="small nowrap">
                    {g.costAmount} {g.costCurrency}
                  </td>
                  <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                    {(g.status === 'queued' || g.status === 'running') && (
                      <button className="btn small danger" onClick={() => void act(() => api.post(`/api/generations/${g.id}/cancel`, {}))}>
                        取消
                      </button>
                    )}
                    {(g.status === 'failed' || g.status === 'canceled') && (
                      <button className="btn small" onClick={() => void act(() => api.post(`/api/generations/${g.id}/retry`, {}))}>
                        重试
                      </button>
                    )}
                  </td>
                </tr>
                {expandedId === g.id && (
                  <tr className="detail-row">
                    <td colSpan={9}>
                      <div className="col gap-12">
                        <div className="field">
                          <label>完整提示词</label>
                          <div className="mono" style={{ whiteSpace: 'pre-wrap' }}>{g.prompt || '（空）'}</div>
                        </div>
                        {g.negativePrompt && (
                          <div className="field">
                            <label>负向提示词</label>
                            <div className="mono">{g.negativePrompt}</div>
                          </div>
                        )}
                        {g.errorMessage && (
                          <div className="error-bar">
                            [{g.errorCode}] {g.errorMessage}
                          </div>
                        )}
                        <div className="row row-wrap small muted">
                          <span>记录 ID：<span className="mono">{g.id}</span></span>
                          {g.nodeId && <span>节点：<span className="mono">{g.nodeId}</span></span>}
                          {g.shotId && <span>镜头：<span className="mono">{g.shotId}</span></span>}
                          {g.providerRequestId && <span>上游任务：<span className="mono">{g.providerRequestId}</span></span>}
                          {g.retryOf && <span>重试自：<span className="mono">{g.retryOf}</span></span>}
                          {g.startedAt && <span>开始 {formatTime(g.startedAt)}</span>}
                          {g.finishedAt && <span>结束 {formatTime(g.finishedAt)}</span>}
                        </div>
                        {g.costNote && <div className="dim small">费用说明：{g.costNote}</div>}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                          <div className="field">
                            <label>请求参数 params</label>
                            <pre className="mono" style={{ margin: 0, background: '#0c1017', border: '1px solid #222a3a', borderRadius: 8, padding: 10, maxHeight: 200, overflow: 'auto' }}>{pretty(g.params)}</pre>
                          </div>
                          <div className="field">
                            <label>上游输入快照 inputs</label>
                            <pre className="mono" style={{ margin: 0, background: '#0c1017', border: '1px solid #222a3a', borderRadius: 8, padding: 10, maxHeight: 200, overflow: 'auto' }}>{pretty(g.inputs)}</pre>
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
