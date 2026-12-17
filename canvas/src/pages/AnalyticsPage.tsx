import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  errorMessage,
  formatTime,
  PLATFORM_LABEL,
  v03Api,
  type AnalyticsAggregate,
  type AnalyticsPlatform,
  type AnalyticsRecord,
  type Project,
} from '../api.ts';
import { Modal } from '../components.tsx';

const PLATFORM_OPTIONS: AnalyticsPlatform[] = ['douyin', 'kuaishou', 'bilibili', 'xhs', 'youtube', 'other'];

function today(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const pad = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

interface RecordForm {
  projectId: string;
  episodeId: string;
  publishRecordId: string;
  platform: AnalyticsPlatform;
  accountAlias: string;
  statDate: string;
  plays: string;
  likes: string;
  comments: string;
  shares: string;
  favorites: string;
  newFans: string;
  note: string;
}

const EMPTY_FORM: RecordForm = {
  projectId: '',
  episodeId: '',
  publishRecordId: '',
  platform: 'douyin',
  accountAlias: '',
  statDate: today(),
  plays: '',
  likes: '',
  comments: '',
  shares: '',
  favorites: '',
  newFans: '',
  note: '',
};

function StatCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">
        {label}
        {hint ? ` · ${hint}` : ''}
      </div>
    </div>
  );
}

function RecordFormModal({
  initial,
  projects,
  onClose,
  onSubmit,
  busy,
}: {
  initial: RecordForm;
  projects: Project[];
  onClose: () => void;
  onSubmit: (form: RecordForm) => Promise<void>;
  busy: boolean;
}) {
  const [form, setForm] = useState<RecordForm>(initial);
  const set = <K extends keyof RecordForm>(k: K, v: RecordForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <Modal title={initial.projectId ? '编辑指标记录' : '录入指标'} onClose={onClose}>
      <div className="field-grid">
        <div className="field">
          <label>项目 *</label>
          <select className="input" value={form.projectId} onChange={(e) => set('projectId', e.target.value)}>
            <option value="">请选择项目</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>统计日期 *</label>
          <input className="input" type="date" value={form.statDate} onChange={(e) => set('statDate', e.target.value)} />
        </div>
      </div>
      <div className="field-grid">
        <div className="field">
          <label>平台 *</label>
          <select className="input" value={form.platform} onChange={(e) => set('platform', e.target.value as AnalyticsPlatform)}>
            {PLATFORM_OPTIONS.map((p) => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>账号别名 *</label>
          <input className="input" value={form.accountAlias} onChange={(e) => set('accountAlias', e.target.value)} placeholder="如：主号 / 小号A" />
        </div>
      </div>
      <div className="field-grid three">
        <div className="field">
          <label>播放</label>
          <input className="input" type="number" min={0} value={form.plays} onChange={(e) => set('plays', e.target.value)} />
        </div>
        <div className="field">
          <label>点赞</label>
          <input className="input" type="number" min={0} value={form.likes} onChange={(e) => set('likes', e.target.value)} />
        </div>
        <div className="field">
          <label>评论</label>
          <input className="input" type="number" min={0} value={form.comments} onChange={(e) => set('comments', e.target.value)} />
        </div>
      </div>
      <div className="field-grid three">
        <div className="field">
          <label>分享</label>
          <input className="input" type="number" min={0} value={form.shares} onChange={(e) => set('shares', e.target.value)} />
        </div>
        <div className="field">
          <label>收藏</label>
          <input className="input" type="number" min={0} value={form.favorites} onChange={(e) => set('favorites', e.target.value)} />
        </div>
        <div className="field">
          <label>涨粉</label>
          <input className="input" type="number" value={form.newFans} onChange={(e) => set('newFans', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>备注</label>
        <input className="input" value={form.note} onChange={(e) => set('note', e.target.value)} placeholder="可选" />
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn" onClick={onClose}>
          取消
        </button>
        <button
          className="btn primary"
          disabled={busy || !form.projectId || !form.accountAlias.trim() || !form.statDate}
          onClick={() => void onSubmit(form)}
        >
          保存
        </button>
      </div>
    </Modal>
  );
}

export function AnalyticsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [records, setRecords] = useState<AnalyticsRecord[]>([]);
  const [aggregates, setAggregates] = useState<AnalyticsAggregate[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AnalyticsRecord | null>(null);

  // 过滤器
  const [filterProjectId, setFilterProjectId] = useState('');
  const [filterPlatform, setFilterPlatform] = useState<AnalyticsPlatform | ''>('');
  const [filterAccount, setFilterAccount] = useState('');
  const [fromDate, setFromDate] = useState(daysAgo(30));
  const [toDate, setToDate] = useState(today());

  const reload = useCallback(async () => {
    try {
      const [p, r, agg] = await Promise.all([
        api.get<{ items: Project[] }>('/api/projects?limit=200'),
        v03Api.listAnalytics({
          projectId: filterProjectId || undefined,
          platform: filterPlatform || undefined,
          accountAlias: filterAccount || undefined,
          fromDate,
          toDate,
          limit: 500,
        }),
        v03Api.aggregateAnalytics({
          projectId: filterProjectId || undefined,
          platform: filterPlatform || undefined,
          accountAlias: filterAccount || undefined,
          fromDate,
          toDate,
        }),
      ]);
      setProjects(p.items ?? []);
      setRecords(r);
      setAggregates(agg);
      setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filterProjectId, filterPlatform, filterAccount, fromDate, toDate]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const totals = useMemo(() => {
    const acc = { plays: 0, likes: 0, comments: 0, shares: 0, favorites: 0, newFans: 0 };
    for (const r of records) {
      acc.plays += r.plays;
      acc.likes += r.likes;
      acc.comments += r.comments;
      acc.shares += r.shares;
      acc.favorites += r.favorites;
      acc.newFans += r.newFans;
    }
    const engagement = acc.plays > 0 ? ((acc.likes + acc.comments + acc.shares + acc.favorites) / acc.plays) * 100 : 0;
    return { ...acc, engagement, count: records.length };
  }, [records]);

  const handleSubmit = async (form: RecordForm) => {
    setBusy(true);
    try {
      const payload = {
        projectId: form.projectId,
        episodeId: form.episodeId || null,
        publishRecordId: form.publishRecordId || null,
        platform: form.platform,
        accountAlias: form.accountAlias.trim(),
        statDate: form.statDate,
        plays: Number(form.plays) || 0,
        likes: Number(form.likes) || 0,
        comments: Number(form.comments) || 0,
        shares: Number(form.shares) || 0,
        favorites: Number(form.favorites) || 0,
        newFans: Number(form.newFans) || 0,
        note: form.note,
      };
      if (editing) {
        await v03Api.patchAnalytics(editing.id, payload);
        setNotice({ text: '指标已更新', kind: 'info' });
      } else {
        await v03Api.createAnalytics(payload);
        setNotice({ text: '指标已录入', kind: 'info' });
      }
      setShowForm(false);
      setEditing(null);
      await reload();
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('删除该条指标记录？')) return;
    setBusy(true);
    try {
      await v03Api.deleteAnalytics(id);
      await reload();
      setNotice({ text: '已删除', kind: 'info' });
    } catch (err) {
      setNotice({ text: errorMessage(err), kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const accountAliases = useMemo(() => Array.from(new Set(records.map((r) => r.accountAlias))).sort(), [records]);

  return (
    <div className="page">
      <div className="page-header">
        <h1 className="page-title">数据复盘看板</h1>
        <button
          className="btn primary"
          onClick={() => {
            setEditing(null);
            setShowForm(true);
          }}
        >
          ＋ 录入指标
        </button>
      </div>

      {notice && (
        <div className={notice.kind === 'error' ? 'error-bar' : 'notice-bar'} style={{ marginBottom: 12 }} onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}
      {loadError && (
        <div className="error-bar" style={{ marginBottom: 12 }}>
          加载失败：{loadError}。后端 v0.3 接口可能尚未就绪。
        </div>
      )}

      {/* 过滤器 */}
      <div className="card" style={{ marginBottom: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <select className="input" style={{ width: 180 }} value={filterProjectId} onChange={(e) => setFilterProjectId(e.target.value)}>
          <option value="">全部项目</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="input" style={{ width: 140 }} value={filterPlatform} onChange={(e) => setFilterPlatform(e.target.value as AnalyticsPlatform | '')}>
          <option value="">全部平台</option>
          {PLATFORM_OPTIONS.map((p) => (
            <option key={p} value={p}>
              {PLATFORM_LABEL[p]}
            </option>
          ))}
        </select>
        <select className="input" style={{ width: 140 }} value={filterAccount} onChange={(e) => setFilterAccount(e.target.value)}>
          <option value="">全部账号</option>
          {accountAliases.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        <input className="input" type="date" style={{ width: 160 }} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        <span className="dim">至</span>
        <input className="input" type="date" style={{ width: 160 }} value={toDate} onChange={(e) => setToDate(e.target.value)} />
        <button className="btn small" onClick={() => void reload()} disabled={busy}>
          ↻ 刷新
        </button>
      </div>

      {/* 汇总卡片 */}
      <div className="stat-grid">
        <StatCard label="播放" value={totals.plays.toLocaleString()} />
        <StatCard label="点赞" value={totals.likes.toLocaleString()} />
        <StatCard label="评论" value={totals.comments.toLocaleString()} />
        <StatCard label="分享" value={totals.shares.toLocaleString()} />
        <StatCard label="收藏" value={totals.favorites.toLocaleString()} />
        <StatCard label="涨粉" value={totals.newFans.toLocaleString()} />
        <StatCard label="互动率" value={`${totals.engagement.toFixed(2)}%`} hint="(赞+评+转+藏)/播放" />
        <StatCard label="记录数" value={totals.count} />
      </div>

      {/* 按项目/平台聚合 */}
      <div className="section-title">按项目 / 平台 / 账号聚合</div>
      <div className="card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th>项目</th>
              <th>平台</th>
              <th>账号</th>
              <th>播放</th>
              <th>点赞</th>
              <th>评论</th>
              <th>分享</th>
              <th>收藏</th>
              <th>涨粉</th>
              <th>互动率</th>
              <th>记录</th>
            </tr>
          </thead>
          <tbody>
            {aggregates.length === 0 && (
              <tr>
                <td colSpan={11} className="dim" style={{ textAlign: 'center', padding: 16 }}>
                  {loading ? '加载中…' : '该时间区间内暂无数据'}
                </td>
              </tr>
            )}
            {aggregates.map((a, i) => (
              <tr key={i}>
                <td>{a.projectName || a.projectId}</td>
                <td>{a.platform === 'all' ? '全部' : PLATFORM_LABEL[a.platform]}</td>
                <td>{a.accountAlias}</td>
                <td>{a.totalPlays.toLocaleString()}</td>
                <td>{a.totalLikes.toLocaleString()}</td>
                <td>{a.totalComments.toLocaleString()}</td>
                <td>{a.totalShares.toLocaleString()}</td>
                <td>{a.totalFavorites.toLocaleString()}</td>
                <td>{a.totalNewFans.toLocaleString()}</td>
                <td>{(a.engagementRate * 100).toFixed(2)}%</td>
                <td>{a.recordCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 明细列表 */}
      <div className="section-title">指标明细</div>
      <div className="card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              <th>日期</th>
              <th>项目</th>
              <th>平台</th>
              <th>账号</th>
              <th>播放</th>
              <th>点赞</th>
              <th>评论</th>
              <th>分享</th>
              <th>收藏</th>
              <th>涨粉</th>
              <th>备注</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {records.length === 0 && (
              <tr>
                <td colSpan={12} className="dim" style={{ textAlign: 'center', padding: 16 }}>
                  {loading ? '加载中…' : '还没有指标记录，点击右上角「录入指标」添加。'}
                </td>
              </tr>
            )}
            {records.map((r) => {
              const proj = projects.find((p) => p.id === r.projectId);
              return (
                <tr key={r.id}>
                  <td>{r.statDate}</td>
                  <td className="nowrap" title={proj?.name}>{proj?.name || r.projectId}</td>
                  <td>{PLATFORM_LABEL[r.platform]}</td>
                  <td>{r.accountAlias}</td>
                  <td>{r.plays.toLocaleString()}</td>
                  <td>{r.likes.toLocaleString()}</td>
                  <td>{r.comments.toLocaleString()}</td>
                  <td>{r.shares.toLocaleString()}</td>
                  <td>{r.favorites.toLocaleString()}</td>
                  <td>{r.newFans.toLocaleString()}</td>
                  <td className="dim nowrap" title={r.note}>{r.note || '—'}</td>
                  <td>
                    <div className="row gap-4">
                      <button
                        className="btn ghost small"
                        onClick={() => {
                          setEditing(r);
                          setShowForm(true);
                        }}
                      >
                        编辑
                      </button>
                      <button className="btn ghost small" onClick={() => void handleDelete(r.id)}>
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="dim small" style={{ marginTop: 12 }}>
        数据截至 {formatTime(new Date().toISOString())} · 录入播放 / 点赞 / 评论 / 分享 / 收藏 / 涨粉 后，会按项目 / 平台 / 账号自动聚合。
      </div>

      {showForm && (
        <RecordFormModal
          initial={
            editing
              ? {
                  projectId: editing.projectId,
                  episodeId: editing.episodeId ?? '',
                  publishRecordId: editing.publishRecordId ?? '',
                  platform: editing.platform,
                  accountAlias: editing.accountAlias,
                  statDate: editing.statDate,
                  plays: String(editing.plays),
                  likes: String(editing.likes),
                  comments: String(editing.comments),
                  shares: String(editing.shares),
                  favorites: String(editing.favorites),
                  newFans: String(editing.newFans),
                  note: editing.note,
                }
              : EMPTY_FORM
          }
          projects={projects}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
          }}
          onSubmit={handleSubmit}
          busy={busy}
        />
      )}
    </div>
  );
}
