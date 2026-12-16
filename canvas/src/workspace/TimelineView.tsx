import { useEffect, useMemo, useRef, useState } from 'react';
import { assetUrl, formatDuration, formatTime, type Composition, type ExportJob } from '../api.ts';
import { KindChip, StatusBadge, TakeMedia } from '../components.tsx';
import { useWorkspace } from './WorkspaceContext.tsx';

interface Clip {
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

function newClipId(): string {
  return `clip_${Math.random().toString(36).slice(2, 10)}`;
}

function ExportRow({ job }: { job: ExportJob }) {
  const ws = useWorkspace();
  const [showLog, setShowLog] = useState(false);
  const label = job.target === 'mp4' ? 'MP4 成片' : '剪映草稿';
  return (
    <div className="col gap-4" style={{ marginBottom: 8 }}>
      <div className="export-job">
        <span className="chip kind-video">{label}</span>
        <StatusBadge status={job.status} />
        <span className="dim small">{formatTime(job.createdAt)}</span>
        <span className="grow" />
        {(job.status === 'queued' || job.status === 'running') && (
          <button className="btn small danger" onClick={() => void ws.cancelExport(job.id)}>
            取消
          </button>
        )}
        {job.log && (
          <button className="btn ghost small" onClick={() => setShowLog((v) => !v)}>
            {showLog ? '隐藏日志' : '日志'}
          </button>
        )}
      </div>
      {job.status === 'succeeded' && job.outputPath && (
        <div className="row row-wrap small" style={{ alignItems: 'flex-start' }}>
          {job.target === 'mp4' && job.outputAssetId && (
            <video src={assetUrl(job.outputAssetId)} controls style={{ width: 260, borderRadius: 8, background: '#000' }} />
          )}
          <div className="col gap-4 grow">
            <div className="muted">
              {job.target === 'mp4' ? '成片已导出并入库素材库' : '剪映草稿已生成（draft_content.json + 素材目录）'}
            </div>
            <div className="row row-wrap">
              {job.target === 'mp4' && job.outputAssetId && (
                <a className="btn small" href={assetUrl(job.outputAssetId)} download={`成片-${job.id.slice(-6)}.mp4`}>
                  ⤓ 下载成片
                </a>
              )}
              {job.target === 'mp4' && job.outputAssetId && (
                <button className="btn small primary" onClick={() => ws.openPublish(job.id)}>
                  发布此成片 →
                </button>
              )}
              <span className="mono dim" style={{ wordBreak: 'break-all' }}>
                {job.outputPath}
              </span>
            </div>
          </div>
        </div>
      )}
      {job.status === 'failed' && job.errorMessage && <div className="error-bar">{job.errorMessage}</div>}
      {showLog && job.log && (
        <pre className="mono" style={{ whiteSpace: 'pre-wrap', background: '#0c1017', border: '1px solid #222a3a', borderRadius: 8, padding: 10, maxHeight: 220, overflow: 'auto', margin: 0 }}>
          {job.log}
        </pre>
      )}
    </div>
  );
}

export function TimelineView() {
  const ws = useWorkspace();
  const comps = ws.detail?.compositions ?? [];
  const [compId, setCompId] = useState('');
  const [clips, setClips] = useState<Clip[]>([]);
  const [addShotId, setAddShotId] = useState('');
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    if (comps.length === 0) {
      if (compId) setCompId('');
      return;
    }
    if (!compId || !comps.some((c) => c.id === compId)) setCompId(comps[0].id);
  }, [comps, compId]);

  const comp: Composition | undefined = comps.find((c) => c.id === compId);
  // 片段编辑：本地状态为唯一最新值，保存按顺序串行提交，轮询快照在有未完成保存时不覆盖本地编辑
  const clipsRef = useRef<Clip[]>([]);
  const pendingSavesRef = useRef(0);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (pendingSavesRef.current > 0) return;
    const server = ((comp?.data?.clips as Clip[] | undefined) ?? []).map((c) => ({ ...c }));
    clipsRef.current = server;
    setClips(server);
  }, [comp?.id, comp?.updatedAt]);

  const allShots = useMemo(() => (ws.detail?.episodes ?? []).flatMap((ep) => (ep.shots ?? []).map((s) => ({ ...s, episodeTitle: ep.title }))), [ws.detail]);

  const setClipsLocal = (next: Clip[]) => {
    clipsRef.current = next;
    setClips(next);
  };

  /** 基于最新本地状态计算下一个片段列表，并串行提交 PATCH，避免连续编辑基于旧闭包互相覆盖 */
  const editClips = (updater: (prev: Clip[]) => Clip[]) => {
    if (!comp) return;
    const next = updater(clipsRef.current);
    if (next === clipsRef.current) return;
    setClipsLocal(next);
    const saveCompId = comp.id;
    pendingSavesRef.current++;
    saveChainRef.current = saveChainRef.current.then(async () => {
      try {
        await ws.patchComposition(saveCompId, { data: { clips: next } });
      } finally {
        pendingSavesRef.current--;
      }
    });
  };

  const updateClip = (id: string, patch: Partial<Clip>) => editClips((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const updateClipLocal = (id: string, patch: Partial<Clip>) => setClipsLocal(clipsRef.current.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const moveClip = (index: number, delta: number) =>
    editClips((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });

  const resolveClip = (clip: Clip) => {
    const shot = clip.shotId ? ws.shotById(clip.shotId) : undefined;
    const videoId = clip.videoTakeId ?? shot?.takes?.video ?? null;
    const imageId = clip.imageTakeId ?? shot?.takes?.image ?? null;
    const audioId = clip.audioTakeId ?? shot?.takes?.audio ?? null;
    const subtitleTakeId = clip.subtitleTakeId ?? shot?.takes?.subtitle ?? null;
    const video = videoId ? ws.takesById[videoId] : undefined;
    const image = !video && imageId ? ws.takesById[imageId] : undefined;
    const audio = audioId ? ws.takesById[audioId] : undefined;
    const subtitleTake = subtitleTakeId ? ws.takesById[subtitleTakeId] : undefined;
    const subtitle = clip.subtitle !== undefined ? clip.subtitle : subtitleTake?.take.textContent ?? (shot?.subtitleText?.trim() ? shot.subtitleText : shot?.dialogue) ?? '';
    return { shot, video, image, audio, subtitleTake, subtitle, durationMs: clip.durationMs ?? shot?.durationMs ?? 5000 };
  };

  const totalMs = clips.reduce((sum, c) => sum + (c.durationMs ?? ws.shotById(c.shotId ?? null)?.durationMs ?? 5000), 0);
  const readyClips = clips.filter((c) => {
    const r = resolveClip(c);
    return Boolean(r.video || r.image);
  }).length;

  if (!comp) {
    return (
      <div className="timeline-page">
        <div className="card col" style={{ alignItems: 'flex-start', gap: 10 }}>
          <h3 style={{ fontSize: 14 }}>还没有时间线</h3>
          <div className="muted small">时间线按镜头顺序拼接画面（优先选用视频，其次图片）、配音与字幕。从分镜一键生成，之后可增删片段、调整时长与顺序。</div>
          <button
            className="btn primary"
            disabled={ws.busy}
            onClick={async () => {
              setLocalError('');
              const created = await ws.createComposition({});
              if (created) setCompId(created.id);
              else setLocalError('创建失败：请确认已新建分集并添加镜头');
            }}
          >
            从分镜生成时间线
          </button>
          {localError && <div className="error-bar">{localError}</div>}
        </div>
      </div>
    );
  }

  return (
    <div className="timeline-page">
      <div className="row row-wrap">
        <select
          className="input"
          style={{ width: 190 }}
          value={compId}
          onChange={(e) => {
            setCompId(e.target.value);
            const chosen = comps.find((c) => c.id === e.target.value);
            if (chosen) {
              setClipsLocal(((chosen.data?.clips as Clip[]) ?? []).map((c) => ({ ...c })));
            }
          }}
        >
          {comps.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <input
          className="input"
          style={{ width: 180 }}
          defaultValue={comp.name}
          key={`${comp.id}-${comp.name}`}
          onBlur={(e) => {
            if (e.target.value.trim() && e.target.value.trim() !== comp.name) void ws.patchComposition(comp.id, { name: e.target.value.trim() });
          }}
        />
        <span className="chip">{clips.length} 个片段</span>
        <span className="chip">总时长 {formatDuration(totalMs)}</span>
        <span className={`chip ${readyClips === clips.length && clips.length > 0 ? 'ok' : 'dirty'}`}>可导出画面 {readyClips}/{clips.length}</span>
        <span className="grow" />
        <button
          className="btn small"
          disabled={ws.busy}
          onClick={async () => {
            // 新建的是空白时间线（不自动塞入分镜），创建后切换到它
            const created = await ws.createComposition({ name: `时间线 ${comps.length + 1}`, fromEpisode: false });
            if (created) {
              setCompId(created.id);
              setClipsLocal([]);
            }
          }}
        >
          ＋ 新建时间线
        </button>
        <button
          className="btn small danger"
          disabled={ws.busy}
          onClick={() => {
            if (confirm(`删除时间线「${comp.name}」？`)) void ws.deleteComposition(comp.id);
          }}
        >
          删除
        </button>
      </div>

      <div className="notice-bar">
        片段绑定了镜头时，其画面 / 配音 / 字幕跟随「镜头当前选用的产物」自动更新；也可以取消绑定，改为固定引用某个版本。修改选用请到左侧镜头检查器或节点版本区。
      </div>

      <div className="col gap-4">
        {clips.length === 0 && <div className="card empty">时间线为空。用下方「添加片段」加入镜头，或点击「从分镜重建」。</div>}
        {clips.map((clip, index) => {
          const r = resolveClip(clip);
          const title = clip.title || r.shot?.title || `片段 ${index + 1}`;
          return (
            <div key={clip.id} className="timeline-clip">
              <div className="clip-index">{index + 1}</div>
              <div
                className="timeline-thumb"
                title={r.shot ? '点击选中该镜头' : undefined}
                onClick={() => r.shot && ws.selectShot(r.shot.id)}
              >
                {r.video ? (
                  <TakeMedia take={r.video.take} asset={r.video.asset} />
                ) : r.image ? (
                  <TakeMedia take={r.image.take} asset={r.image.asset} />
                ) : (
                  <span>无画面</span>
                )}
              </div>
              <div className="grow col gap-4">
                <div className="row row-wrap">
                  <span className="chip">{r.video ? '视频' : r.image ? '图片' : '缺画面'}</span>
                  <span style={{ fontWeight: 600 }}>{title}</span>
                  {clip.shotId ? (
                    <span className="chip ok">跟随镜头选用</span>
                  ) : (
                    <span className="chip">固定片段</span>
                  )}
                  {r.audio ? <span className="chip kind-audio">配音 {formatDuration(r.audio.asset?.durationMs)}</span> : <span className="chip">静音</span>}
                  {r.subtitle?.trim() ? <span className="chip">字幕：{r.subtitle.trim().slice(0, 14)}</span> : <span className="chip">无字幕</span>}
                  {r.subtitleTake?.take.meta && r.subtitleTake.take.textContent && <span className="chip kind-image">字幕 Take</span>}
                </div>
                <div className="row row-wrap">
                  <label className="small muted row gap-4">
                    时长(ms)
                    <input
                      className="input"
                      style={{ width: 92 }}
                      type="number"
                      step={250}
                      min={100}
                      value={r.durationMs}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) updateClipLocal(clip.id, { durationMs: v });
                      }}
                      onBlur={(e) => {
                        const v = Math.max(100, Math.round(Number(e.target.value) || 5000));
                        updateClip(clip.id, { durationMs: v });
                      }}
                    />
                  </label>
                  <input
                    className="input"
                    style={{ width: 200 }}
                    placeholder={r.shot ? `字幕（留空使用镜头字幕：${(r.shot.subtitleText || r.shot.dialogue || '').slice(0, 10)}…）` : '字幕（留空=不显示）'}
                    defaultValue={clip.subtitle ?? ''}
                    key={`${clip.id}-${clip.subtitle ?? ''}-${r.shot?.subtitleText ?? ''}`}
                    onBlur={(e) => {
                      const v = e.target.value;
                      if (v === '') {
                        if (clip.subtitle === undefined) return;
                        editClips((prev) =>
                          prev.map((c) => {
                            if (c.id !== clip.id) return c;
                            const next = { ...c };
                            delete next.subtitle;
                            return next;
                          }),
                        );
                        return;
                      }
                      if (v === clip.subtitle) return;
                      updateClip(clip.id, { subtitle: v });
                    }}
                  />
                  <select
                    className="input"
                    style={{ width: 150 }}
                    value={clip.shotId ?? ''}
                    onChange={(e) => updateClip(clip.id, { shotId: e.target.value || null })}
                  >
                    <option value="">不绑定镜头</option>
                    {allShots.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.episodeTitle} / {s.title}
                      </option>
                    ))}
                  </select>
                  <span className="grow" />
                  <button className="btn small ghost" disabled={index === 0} onClick={() => moveClip(index, -1)} title="上移">
                    ↑
                  </button>
                  <button className="btn small ghost" disabled={index === clips.length - 1} onClick={() => moveClip(index, 1)} title="下移">
                    ↓
                  </button>
                  <button className="btn small danger" onClick={() => editClips((prev) => prev.filter((c) => c.id !== clip.id))}>
                    移除
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="card row row-wrap">
        <span className="muted small">添加片段</span>
        <select className="input" style={{ width: 220 }} value={addShotId} onChange={(e) => setAddShotId(e.target.value)}>
          <option value="">选择镜头…</option>
          {allShots.map((s) => (
            <option key={s.id} value={s.id}>
              {s.episodeTitle} / {s.title}
            </option>
          ))}
        </select>
        <button
          className="btn small"
          disabled={!addShotId}
          onClick={() => {
            const shot = allShots.find((s) => s.id === addShotId);
            if (!shot) return;
            editClips((prev) => [...prev, { id: newClipId(), shotId: shot.id, title: shot.title, durationMs: shot.durationMs, transition: 'cut' }]);
            setAddShotId('');
          }}
        >
          ＋ 添加镜头
        </button>
        <button
          className="btn small"
          title="按当前第一集的分镜重建片段列表"
          disabled={ws.busy || (ws.detail?.episodes.length ?? 0) === 0}
          onClick={() => {
            const firstEp = ws.detail?.episodes[0];
            if (!firstEp) return;
            const rebuilt: Clip[] = (firstEp.shots ?? []).map((s) => ({
              id: newClipId(),
              shotId: s.id,
              title: s.title,
              durationMs: s.durationMs,
              transition: 'cut',
            }));
            editClips(() => rebuilt);
          }}
        >
          ⟳ 从第一集分镜重建
        </button>
      </div>

      <div className="card col">
        <div className="row between">
          <h3 style={{ fontSize: 14 }}>导出</h3>
          <label className="row small muted" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={burnSubtitles} onChange={(e) => setBurnSubtitles(e.target.checked)} /> 烧录字幕到画面（MP4）
          </label>
        </div>
        <div className="row row-wrap">
          <button className="btn primary" disabled={ws.busy || clips.length === 0} onClick={() => void ws.createExport(comp.id, 'mp4', burnSubtitles)}>
            🎬 导出 MP4 成片
          </button>
          <button className="btn" disabled={ws.busy || clips.length === 0} onClick={() => void ws.createExport(comp.id, 'jianying_draft', false)}>
            ✂ 导出剪映草稿
          </button>
          <span className="dim small">
            项目画幅 {ws.detail?.project.width}×{ws.detail?.project.height} @ {ws.detail?.project.fps}fps · 导出任务在后台执行，完成后可在下方预览
          </span>
        </div>
        <div className="inspector-section">
          <div className="muted small">最近导出</div>
          {ws.exports.length === 0 && <div className="dim small">还没有导出记录。</div>}
          {ws.exports.slice(0, 6).map((job) => (
            <ExportRow key={job.id} job={job} />
          ))}
        </div>
      </div>
      <div className="row row-wrap dim small">
        <KindChip kind="video" /> 提示：视频片段超出设定时长会被裁剪，不足会被冻结末帧补齐；配音不足补静音、超出裁剪；无配音的片段使用静音轨。
      </div>
    </div>
  );
}
