import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  assetUrl,
  errorMessage,
  formatBytes,
  formatDuration,
  formatTime,
  STATUS_LABEL,
  type Asset,
  type PublishCheckItem,
  type PublishDetail,
  type PublishPlatformPreset,
  type PublishRecord,
} from '../api.ts';
import { Modal } from '../components.tsx';
import { useWorkspace } from './WorkspaceContext.tsx';

const PLATFORM_PLACEHOLDER_TITLE = '例如：雨夜霓虹，一个人的回家路';

function parseTags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\s,，、#]+/)) {
    const t = raw.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function isEditable(status: PublishRecord['status']): boolean {
  return status === 'draft' || status === 'package_ready';
}

function statusClass(status: string): string {
  switch (status) {
    case 'draft':
      return 'draft';
    case 'package_ready':
      return 'package_ready';
    case 'awaiting_confirm':
      return 'awaiting_confirm';
    case 'published':
      return 'published';
    default:
      return status;
  }
}

function PublishStatusBadge({ status }: { status: PublishRecord['status'] }) {
  return <span className={`status ${statusClass(status)}`}>{STATUS_LABEL[status] ?? status}</span>;
}

function CheckList({ items }: { items: PublishCheckItem[] }) {
  if (items.length === 0) return <div className="dim small">检查通过：没有发现明显问题。</div>;
  return (
    <ul className="publish-checks">
      {items.map((item, i) => (
        <li key={i} className={`publish-check ${item.level}`}>
          <span className="publish-check-level">{item.level === 'error' ? '错误' : item.level === 'warning' ? '提醒' : '提示'}</span>
          <span>{item.message}</span>
        </li>
      ))}
    </ul>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fallthrough */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface FormState {
  platform: string;
  title: string;
  description: string;
  tagsText: string;
  accountAlias: string;
  exportId: string;
  videoAssetId: string;
  coverAssetId: string;
  scheduledAt: string;
  episodeId: string;
}

const EMPTY_FORM: FormState = {
  platform: 'generic',
  title: '',
  description: '',
  tagsText: '',
  accountAlias: '',
  exportId: '',
  videoAssetId: '',
  coverAssetId: '',
  scheduledAt: '',
  episodeId: '',
};

function formFromRecord(record: PublishRecord): FormState {
  return {
    platform: record.platform,
    title: record.title,
    description: record.description,
    tagsText: record.tags.join(' '),
    accountAlias: record.accountAlias,
    exportId: record.exportId ?? '',
    videoAssetId: record.videoAssetId ?? '',
    coverAssetId: record.coverAssetId ?? '',
    scheduledAt: record.scheduledAt ?? '',
    episodeId: record.episodeId ?? '',
  };
}

export function PublishView() {
  const ws = useWorkspace();
  const projectId = ws.projectId;
  const [records, setRecords] = useState<PublishRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PublishDetail | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [platforms, setPlatforms] = useState<PublishPlatformPreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createForm, setCreateForm] = useState<FormState>(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<FormState>(EMPTY_FORM);
  const [externalUrl, setExternalUrl] = useState('');
  const [failReason, setFailReason] = useState('');
  const [showActions, setShowActions] = useState<Record<string, boolean>>({});

  const loadDetail = useCallback(async (id: string) => {
    const d = await api.get<PublishDetail>(`/api/publish-records/${id}`);
    setDetail(d);
    setExternalUrl(d.record.externalUrl ?? '');
    setEditing(false);
    setEditForm(formFromRecord(d.record));
    return d;
  }, []);

  const reload = useCallback(
    async (preferId?: string | null) => {
      try {
        const res = await api.get<{ items: PublishRecord[] }>(`/api/projects/${projectId}/publish-records`);
        setRecords(res.items);
        const target = preferId ?? selectedId ?? res.items[0]?.id ?? null;
        if (target && res.items.some((r) => r.id === target)) {
          setSelectedId(target);
          await loadDetail(target);
        } else if (res.items[0]) {
          setSelectedId(res.items[0].id);
          await loadDetail(res.items[0].id);
        } else {
          setSelectedId(null);
          setDetail(null);
        }
        setError('');
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [projectId, selectedId, loadDetail],
  );

  useEffect(() => {
    void reload();
    // 只在项目切换时重新拉取列表
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    let stop = false;
    (async () => {
      try {
        const res = await api.get<{ items: Asset[] }>('/api/assets?limit=200');
        if (!stop) setAssets(res.items);
      } catch {
        /* 素材列表仅用于下拉选择，失败不阻塞发布页 */
      }
    })();
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    let stop = false;
    (async () => {
      try {
        const res = await api.get<{ platforms: PublishPlatformPreset[] }>('/api/publish-platforms');
        if (!stop) setPlatforms(res.platforms);
      } catch {
        /* 平台预设加载失败不影响查看已有记录 */
      }
    })();
    return () => {
      stop = true;
    };
  }, []);

  // 时间线「发布此成片」入口：消费一次 pendingPublishExportId，打开新建弹窗并预选成片
  useEffect(() => {
    const pending = ws.pendingPublishExportId;
    if (!pending) return;
    const project = ws.detail?.project;
    const firstEpisode = ws.detail?.episodes[0];
    setCreateForm({
      ...EMPTY_FORM,
      title: project?.name ? `${project.name} · 成片` : '',
      description: project?.description ?? '',
      exportId: pending,
      episodeId: firstEpisode?.id ?? '',
    });
    setShowCreate(true);
    ws.setPendingPublishExportId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ws.pendingPublishExportId]);

  const imageAssets = useMemo(() => assets.filter((a) => a.kind === 'image'), [assets]);
  const videoAssets = useMemo(() => assets.filter((a) => a.kind === 'video'), [assets]);
  const mp4Exports = useMemo(() => ws.exports.filter((e) => e.target === 'mp4' && e.status === 'succeeded' && e.outputAssetId), [ws.exports]);

  const run = async (fn: () => Promise<unknown>, okText?: string, preferId?: string | null) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      if (okText) setNotice(okText);
      await reload(preferId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const payloadFromForm = (form: FormState) => ({
    platform: form.platform,
    title: form.title,
    description: form.description,
    tags: parseTags(form.tagsText),
    accountAlias: form.accountAlias,
    exportId: form.exportId || null,
    videoAssetId: form.videoAssetId || null,
    coverAssetId: form.coverAssetId || null,
    scheduledAt: form.scheduledAt.trim() || null,
    episodeId: form.episodeId || null,
  });

  const createAndSelect = async () => {
    setBusy(true);
    setCreateError('');
    try {
      if (!createForm.title.trim()) throw new Error('请填写标题');
      if (!createForm.exportId && !createForm.videoAssetId) throw new Error('请选择成片来源：导出任务或视频素材');
      const created = await api.post<PublishRecord>(`/api/projects/${projectId}/publish-records`, payloadFromForm(createForm));
      setShowCreate(false);
      setCreateForm(EMPTY_FORM);
      setSelectedId(created.id);
      setRecords((prev) => [created, ...prev]);
      await loadDetail(created.id);
      setNotice('发布记录已创建');
    } catch (err) {
      setCreateError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const record = detail?.record;
  const filesBase = record ? `/api/publish-records/${record.id}/files` : '';

  return (
    <div className="publish-page">
      <div className="row row-wrap">
        <div>
          <h3 style={{ fontSize: 15, margin: 0 }}>发布</h3>
          <div className="muted small">本地生成发布包，再由你在平台里人工上传、确认已发布。不登录任何平台账号、不自动上传。</div>
        </div>
        <span className="grow" />
        <button
          className="btn primary"
          onClick={() => {
            const project = ws.detail?.project;
            const firstEpisode = ws.detail?.episodes[0];
            const latestMp4 = mp4Exports[0];
            setCreateForm({
              ...EMPTY_FORM,
              title: project?.name ?? '',
              description: project?.description ?? '',
              exportId: latestMp4?.id ?? '',
              episodeId: firstEpisode?.id ?? '',
            });
            setCreateError('');
            setShowCreate(true);
          }}
        >
          ＋ 新建发布
        </button>
      </div>

      {error && (
        <div className="error-bar" onClick={() => setError('')} style={{ cursor: 'pointer' }}>
          {error}
        </div>
      )}
      {notice && (
        <div className="notice-bar" onClick={() => setNotice('')} style={{ cursor: 'pointer' }}>
          {notice}
        </div>
      )}

      {loading ? (
        <div className="muted small">正在加载发布记录…</div>
      ) : records.length === 0 ? (
        <div className="card empty">
          还没有发布记录。先在「时间线」导出 MP4 成片，再点这里「新建发布」：绑定成片与封面，生成发布包，到平台人工上传后回来确认。
        </div>
      ) : (
        <div className="publish-layout">
          <div className="publish-list">
            {records.map((r) => (
              <button
                key={r.id}
                className={`publish-item ${selectedId === r.id ? 'active' : ''}`}
                onClick={() => {
                  setSelectedId(r.id);
                  setError('');
                  setNotice('');
                  void loadDetail(r.id).catch((err) => setError(errorMessage(err)));
                }}
              >
                <div className="row between">
                  <strong className="nowrap" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {r.title || '（未填写标题）'}
                  </strong>
                  <PublishStatusBadge status={r.status} />
                </div>
                <div className="row gap-4 small muted">
                  <span>{r.platformName ?? r.platform}</span>
                  {r.accountAlias && <span>· {r.accountAlias}</span>}
                  <span className="grow" />
                  <span>{formatTime(r.updatedAt)}</span>
                </div>
              </button>
            ))}
          </div>

          <div className="publish-detail">
            {!detail || !record ? (
              <div className="card empty">选择左侧的发布记录查看详情。</div>
            ) : (
              <>
                <div className="card col gap-12">
                  <div className="row row-wrap">
                    <PublishStatusBadge status={record.status} />
                    <span className="chip">{detail.platform.displayName}</span>
                    {record.accountAlias && <span className="chip">账号：{record.accountAlias}</span>}
                    {record.scheduledAt && <span className="chip">计划：{record.scheduledAt}</span>}
                    <span className="grow" />
                    {isEditable(record.status) && !editing && (
                      <button className="btn small" onClick={() => setEditing(true)} disabled={busy}>
                        编辑信息
                      </button>
                    )}
                    {!isEditable(record.status) && <span className="dim small">当前状态不可编辑（已发布记录保留为历史）</span>}
                  </div>

                  {editing ? (
                    <div className="col gap-12">
                      <PublishForm
                        form={editForm}
                        setForm={setEditForm}
                        detail={detail}
                        mp4Exports={mp4Exports}
                        videoAssets={videoAssets}
                        imageAssets={imageAssets}
                        episodes={ws.detail?.episodes ?? []}
                      />
                      {record.status === 'package_ready' && <div className="notice-bar">修改会清除已生成的发布包并退回草稿，保存后请重新生成发布包。</div>}
                      <div className="row">
                        <button
                          className="btn primary"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.patch(`/api/publish-records/${record.id}`, payloadFromForm(editForm));
                              setEditing(false);
                            }, '已保存修改')
                          }
                        >
                          保存修改
                        </button>
                        <button
                          className="btn"
                          disabled={busy}
                          onClick={() => {
                            setEditing(false);
                            setEditForm(formFromRecord(record));
                          }}
                        >
                          取消
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="col gap-4">
                      <div style={{ fontSize: 15, fontWeight: 650 }}>{record.title || '（未填写标题）'}</div>
                      {record.description && <div className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{record.description}</div>}
                      {record.tags.length > 0 && (
                        <div className="row row-wrap gap-4">
                          {record.tags.map((t) => (
                            <span key={t} className="chip">
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="publish-preset small">
                    <div className="muted">「{detail.platform.displayName}」本地预设：标题 ≤ {detail.platform.titleMaxChars} 字 · 简介 ≤ {detail.platform.descriptionMaxChars} 字 · 标签 ≤ {detail.platform.maxTags} 个（每个 ≤ {detail.platform.tagMaxChars} 字）</div>
                    <div className="dim">{detail.platform.videoHint}</div>
                    {detail.platform.tips.length > 0 && (
                      <ul className="publish-tips">
                        {detail.platform.tips.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    )}
                    <div className="dim">以上为本地经验预设，非平台官方实时规则，平台规则可能随时变化。</div>
                  </div>
                </div>

                <div className="card col gap-12">
                  <div className="section-title" style={{ margin: 0 }}>成片</div>
                  {detail.video ? (
                    <div className="publish-video">
                      <video src={assetUrl(detail.video.assetId)} controls preload="metadata" style={{ width: 300, borderRadius: 8, background: '#000' }} />
                      <div className="col gap-4 small">
                        <div className="row row-wrap gap-4">
                          <span className="chip">{detail.video.source === 'export' ? '来自导出任务' : '来自视频素材'}</span>
                          {detail.video.width && detail.video.height && (
                            <span className="chip">
                              {detail.video.width}×{detail.video.height}
                            </span>
                          )}
                          {detail.video.durationMs !== null && <span className="chip">{formatDuration(detail.video.durationMs)}</span>}
                          <span className="chip">{formatBytes(detail.video.byteSize)}</span>
                        </div>
                        <div className="dim">asset：{detail.video.assetId}</div>
                        <div className="dim">封面：{detail.coverAsset ? `${detail.coverAsset.originalName ?? detail.coverAsset.id}${detail.coverAsset.width ? `（${detail.coverAsset.width}×${detail.coverAsset.height}）` : ''}` : '未选择（生成发布包时会尝试从成片抽帧）'}</div>
                      </div>
                    </div>
                  ) : (
                    <div className="error-bar">成片不可用：{detail.videoError ?? '尚未关联成片'}</div>
                  )}
                </div>

                <div className="card col gap-12">
                  <div className="section-title" style={{ margin: 0 }}>发布前检查</div>
                  <CheckList items={detail.checklist} />
                </div>

                <div className="card col gap-12">
                  <div className="section-title" style={{ margin: 0 }}>操作</div>
                  <div className="row row-wrap">
                    {(record.status === 'draft' || record.status === 'package_ready') && (
                      <button
                        className="btn primary"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const coverInput = editForm.coverAssetId || record.coverAssetId || null;
                            await api.post(`/api/publish-records/${record.id}/package`, { coverAssetId: coverInput });
                          }, record.status === 'draft' ? '发布包已生成' : '发布包已重新生成')
                        }
                      >
                        {record.status === 'draft' ? '生成发布包' : '重新生成发布包'}
                      </button>
                    )}
                    {record.status === 'package_ready' && (
                      <button className="btn" disabled={busy} onClick={() => void run(() => api.post(`/api/publish-records/${record.id}/await-confirm`, {}), '已标记为待确认')}>
                        标记为待确认
                      </button>
                    )}
                    {(record.status === 'package_ready' || record.status === 'awaiting_confirm') && (
                      <>
                        <button
                          className="btn primary"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.post(`/api/publish-records/${record.id}/confirm`, { externalUrl: externalUrl.trim() || null });
                            }, '已确认发布（已记录为已发布）')
                          }
                        >
                          ✓ 我已在平台发布，确认完成
                        </button>
                      </>
                    )}
                    {(record.status === 'package_ready' || record.status === 'awaiting_confirm') && (
                      <button
                        className="btn small ghost"
                        onClick={() => setShowActions((s) => ({ ...s, fail: !s.fail }))}
                        disabled={busy}
                      >
                        {showActions.fail ? '收起失败标记' : '标记失败…'}
                      </button>
                    )}
                    {(record.status === 'failed' || record.status === 'canceled') && (
                      <button className="btn" disabled={busy} onClick={() => void run(() => api.post(`/api/publish-records/${record.id}/reopen`, {}), '已重新打开为草稿')}>
                        重新打开为草稿
                      </button>
                    )}
                    {['draft', 'package_ready', 'awaiting_confirm', 'failed'].includes(record.status) && (
                      <button
                        className="btn small"
                        disabled={busy}
                        onClick={() => {
                          if (confirm('取消这条发布记录？取消后可重新打开。')) void run(() => api.post(`/api/publish-records/${record.id}/cancel`, {}), '已取消');
                        }}
                      >
                        取消
                      </button>
                    )}
                    {['draft', 'package_ready', 'failed', 'canceled'].includes(record.status) && (
                      <button
                        className="btn small danger"
                        disabled={busy}
                        onClick={() => {
                          if (confirm('删除这条发布记录？发布包目录也会一并清理，操作不可撤销。')) void run(async () => {
                            await api.del(`/api/publish-records/${record.id}`);
                            setSelectedId(null);
                          }, '已删除', null);
                        }}
                      >
                        删除
                      </button>
                    )}
                  </div>

                  {record.status === 'published' && (
                    <div className="notice-bar">
                      已发布：{record.publishedAt ? formatTime(record.publishedAt) : '—'}
                      {record.externalUrl ? ` · 作品链接：${record.externalUrl}` : ' · 未填写作品链接'}
                    </div>
                  )}

                  {['package_ready', 'awaiting_confirm'].includes(record.status) && (
                    <div className="field" style={{ margin: 0 }}>
                      <label>作品链接（可选：发布完成后从平台复制的链接）</label>
                      <input className="input" value={externalUrl} placeholder="https://…" onChange={(e) => setExternalUrl(e.target.value)} />
                    </div>
                  )}

                  {record.status === 'awaiting_confirm' && (
                    <div className="notice-bar">已标记为待确认：人工上传成功后，点击上方「我已在平台发布，确认完成」。</div>
                  )}

                  {showActions.fail && (record.status === 'package_ready' || record.status === 'awaiting_confirm') && (
                    <div className="col gap-4">
                      <input className="input" placeholder="失败原因（例如：上传被平台拒绝 / 素材被限流）" value={failReason} onChange={(e) => setFailReason(e.target.value)} />
                      <div className="row">
                        <button
                          className="btn small danger"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await api.post(`/api/publish-records/${record.id}/fail`, { errorMessage: failReason.trim() || null });
                              setFailReason('');
                              setShowActions((s) => ({ ...s, fail: false }));
                            }, '已标记为失败')
                          }
                        >
                          确认标记失败
                        </button>
                        <button className="btn small ghost" onClick={() => setShowActions((s) => ({ ...s, fail: false }))}>
                          取消
                        </button>
                      </div>
                    </div>
                  )}

                  {record.errorMessage && (record.status === 'failed' || record.status === 'canceled') && <div className="error-bar">原因：{record.errorMessage}</div>}
                  {record.warnings && record.warnings.length > 0 && (
                    <div className="col gap-4">
                      {record.warnings.map((w, i) => (
                        <div key={i} className="notice-bar">
                          ⚠ {w}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="card col gap-12">
                  <div className="row between">
                    <div className="section-title" style={{ margin: 0 }}>发布包</div>
                    {detail.package && (
                      <span className="dim small mono" title={detail.package.dir}>
                        {detail.package.dir}
                      </span>
                    )}
                  </div>
                  {!detail.package ? (
                    <div className="dim small">尚未生成发布包。点击「生成发布包」后，这里会出现 video / cover / publish.json / 文案.txt / 发布检查清单.txt。</div>
                  ) : (
                    <>
                      <div className="col gap-4">
                        {detail.package.files.map((f) => (
                          <div key={f.name} className="export-job">
                            <span className={`chip ${f.kind === 'video' ? 'kind-video' : f.kind === 'cover' ? 'kind-image' : ''}`}>
                              {f.kind === 'video' ? '视频' : f.kind === 'cover' ? '封面' : f.kind === 'json' ? 'JSON' : f.kind === 'text' ? '文本' : '文件'}
                            </span>
                            <span className="mono small">{f.name}</span>
                            <span className="dim small">{formatBytes(f.size)}</span>
                            <span className="grow" />
                            <a className="btn small" href={`${filesBase}/${encodeURIComponent(f.name)}`} target="_blank" rel="noreferrer">
                              下载 / 查看
                            </a>
                            {f.name === '文案.txt' && (
                              <button
                                className="btn small"
                                onClick={async () => {
                                  try {
                                    const res = await fetch(`${filesBase}/${encodeURIComponent(f.name)}`);
                                    const text = await res.text();
                                    const ok = await copyText(text);
                                    setNotice(ok ? '文案已复制到剪贴板' : '复制失败，请打开文件手动复制');
                                  } catch (err) {
                                    setError(errorMessage(err));
                                  }
                                }}
                              >
                                复制文案
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      <div className="dim small">把 video 与 cover 手动上传到平台创作中心，文案可参考 文案.txt；发布检查清单.txt 为生成时的完整提示。</div>
                    </>
                  )}
                </div>

                <div className="dim small">发布记录 ID：{record.id} · 创建于 {formatTime(record.createdAt)} · 更新于 {formatTime(record.updatedAt)}</div>
              </>
            )}
          </div>
        </div>
      )}

      {showCreate && (
        <Modal title="新建发布记录" onClose={() => setShowCreate(false)}>
          {createError && <div className="error-bar" onClick={() => setCreateError('')} style={{ cursor: 'pointer' }}>{createError}</div>}
          <PublishForm
            form={createForm}
            setForm={setCreateForm}
            detail={null}
            mp4Exports={mp4Exports}
            videoAssets={videoAssets}
            imageAssets={imageAssets}
            episodes={ws.detail?.episodes ?? []}
            platforms={detail?.platforms ?? platforms}
          />
          {mp4Exports.length === 0 && (
            <div className="notice-bar">还没有已成功的 MP4 导出。请先到「时间线」导出成片；也可以直接选择素材库中的视频素材。</div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setShowCreate(false)} disabled={busy}>
              取消
            </button>
            <button className="btn primary" onClick={() => void createAndSelect()} disabled={busy || !createForm.title.trim() || (!createForm.exportId && !createForm.videoAssetId)}>
              {busy ? '创建中…' : '创建'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function PublishForm({
  form,
  setForm,
  detail,
  mp4Exports,
  videoAssets,
  imageAssets,
  episodes,
  platforms,
}: {
  form: FormState;
  setForm: (next: FormState) => void;
  detail: PublishDetail | null;
  mp4Exports: Array<{ id: string; outputAssetId: string | null; createdAt: string; compositionId: string | null }>;
  videoAssets: Asset[];
  imageAssets: Asset[];
  episodes: Array<{ id: string; title: string }>;
  platforms?: PublishDetail['platforms'];
}) {
  const presetList = platforms ?? (detail ? detail.platforms : []);
  const set = (patch: Partial<FormState>) => setForm({ ...form, ...patch });
  return (
    <div className="col gap-12">
      <div className="field-grid">
        <div className="field">
          <label>发布平台</label>
          <select className="input" value={form.platform} onChange={(e) => set({ platform: e.target.value })}>
            {(presetList.length > 0 ? presetList : [{ id: 'generic', displayName: '通用发布包（人工上传）' }]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>账号备注（可选，只作本地标记）</label>
          <input className="input" value={form.accountAlias} placeholder="例如：主号 / 小号" onChange={(e) => set({ accountAlias: e.target.value })} />
        </div>
      </div>

      <div className="field">
        <label>标题（必填）</label>
        <input className="input" value={form.title} placeholder={PLATFORM_PLACEHOLDER_TITLE} onChange={(e) => set({ title: e.target.value })} />
      </div>

      <div className="field">
        <label>简介 / 文案</label>
        <textarea className="input" rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} />
      </div>

      <div className="field-grid">
        <div className="field">
          <label>标签（空格或逗号分隔）</label>
          <input className="input" value={form.tagsText} placeholder="例如：原创 短片 夜景" onChange={(e) => set({ tagsText: e.target.value })} />
        </div>
        <div className="field">
          <label>计划发布时间（可选，文本）</label>
          <input className="input" value={form.scheduledAt} placeholder="例如：2026-12-20 20:00" onChange={(e) => set({ scheduledAt: e.target.value })} />
        </div>
      </div>

      <div className="field-grid">
        <div className="field">
          <label>成片来源：导出任务（优先）</label>
          <select
            className="input"
            value={form.exportId}
            onChange={(e) => set({ exportId: e.target.value, videoAssetId: e.target.value ? '' : form.videoAssetId })}
          >
            <option value="">不使用导出任务</option>
            {mp4Exports.map((e) => (
              <option key={e.id} value={e.id}>
                MP4 导出 · {formatTime(e.createdAt)}（{e.id.slice(0, 10)}…）
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>或选择视频素材</label>
          <select className="input" value={form.videoAssetId} onChange={(e) => set({ videoAssetId: e.target.value, exportId: e.target.value ? '' : form.exportId })}>
            <option value="">不使用视频素材</option>
            {videoAssets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.originalName ?? a.id} · {formatBytes(a.byteSize)}
                {a.durationMs !== null ? ` · ${formatDuration(a.durationMs)}` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="field-grid">
        <div className="field">
          <label>封面素材（可选，图片）</label>
          <select className="input" value={form.coverAssetId} onChange={(e) => set({ coverAssetId: e.target.value })}>
            <option value="">不指定（生成发布包时尝试从成片抽帧）</option>
            {imageAssets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.originalName ?? a.id}
                {a.width && a.height ? `（${a.width}×${a.height}）` : ''}
              </option>
            ))}
          </select>
        </div>
        {episodes.length > 0 && (
          <div className="field">
            <label>所属分集（可选）</label>
            <select className="input" value={form.episodeId} onChange={(e) => set({ episodeId: e.target.value })}>
              <option value="">不关联分集</option>
              {episodes.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  );
}
