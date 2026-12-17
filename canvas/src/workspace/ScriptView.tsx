import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  errorMessage,
  formatTime,
  v03Api,
  type Episode,
  type Script,
  type ScriptBreakdownResult,
  type ScriptVersion,
  type ShotBreakdownItem,
} from '../api.ts';
import { Modal } from '../components.tsx';
import { useWorkspace } from './WorkspaceContext.tsx';

interface ScriptWithVersions extends Script {
  versions: ScriptVersion[];
}

function scriptExcerpt(text: string, max = 90): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 左侧：剧本列表 + 新建入口 */
function ScriptList({
  scripts,
  activeId,
  onPick,
  onCreate,
  busy,
}: {
  scripts: Script[];
  activeId: string | null;
  onPick: (id: string) => void;
  onCreate: () => void;
  busy: boolean;
}) {
  return (
    <div className="col gap-8">
      <div className="row between">
        <span className="muted small">剧本（{scripts.length}）</span>
        <button className="btn small primary" onClick={onCreate} disabled={busy}>
          ＋ 新建剧本
        </button>
      </div>
      {scripts.length === 0 ? (
        <div className="dim small" style={{ padding: '10px 6px' }}>
          还没有剧本。剧本是「一键拆镜头」的起点，与画布、时间线并存。
        </div>
      ) : (
        <div className="publish-list">
          {scripts.map((s) => (
            <button
              key={s.id}
              className={`publish-item ${activeId === s.id ? 'active' : ''}`}
              onClick={() => onPick(s.id)}
              title={s.title}
            >
              <div className="row between">
                <span className="nowrap grow">{s.title}</span>
                <span className="chip">v{s.currentVersion}</span>
              </div>
              <div className="dim small">更新 {formatTime(s.updatedAt)}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 中间：当前剧本内容 + 版本切换 + 一键拆镜头 */
function ScriptEditor({
  script,
  onChange,
  onBreakdown,
  busy,
}: {
  script: ScriptWithVersions;
  onChange: (patch: { title?: string; content?: string; note?: string }) => Promise<void>;
  onBreakdown: (input: { version: number }) => Promise<void>;
  busy: boolean;
}) {
  const ws = useWorkspace();
  const versions = useMemo(() => [...script.versions].sort((a, b) => b.version - a.version), [script.versions]);
  const [selectedVersion, setSelectedVersion] = useState<number>(script.currentVersion);
  const [title, setTitle] = useState(script.title);
  const [content, setContent] = useState('');
  const [note, setNote] = useState('');
  const [dirty, setDirty] = useState(false);

  // 选中版本变化时同步文本
  useEffect(() => {
    const v = versions.find((x) => x.version === selectedVersion) ?? versions[0];
    setContent(v?.content ?? '');
    setDirty(false);
  }, [selectedVersion, versions]);

  // 切换剧本时重置表单
  useEffect(() => {
    setTitle(script.title);
    setSelectedVersion(script.currentVersion);
    setNote('');
  }, [script.id]);

  const currentVersionData = versions.find((x) => x.version === selectedVersion);
  const isLatest = selectedVersion === script.currentVersion;

  const handleSave = async () => {
    if (title.trim() !== script.title) {
      await onChange({ title: title.trim() });
    }
    if (dirty && content.trim()) {
      await onChange({ content, note: note.trim() || `v${script.currentVersion + 1}` });
      setDirty(false);
      setNote('');
    }
  };

  return (
    <div className="col gap-12" style={{ minHeight: 0 }}>
      <div className="row between row-wrap">
        <input
          className="input"
          style={{ maxWidth: 320, fontWeight: 600, fontSize: 14 }}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="剧本标题"
        />
        <div className="row row-wrap">
          <select className="input" style={{ width: 160 }} value={selectedVersion} onChange={(e) => setSelectedVersion(Number(e.target.value))}>
            {versions.map((v) => (
              <option key={v.id} value={v.version}>
                v{v.version} · {formatTime(v.createdAt)}
              </option>
            ))}
          </select>
          <button className="btn" disabled={busy || (!dirty && title.trim() === script.title)} onClick={() => void handleSave()}>
            {dirty ? '存为新版本' : '保存'}
          </button>
          <button
            className="btn primary"
            disabled={busy || !content.trim()}
            title="把当前选中的剧本版本交给 AI 拆成镜头列表（不自动导入）"
            onClick={() => void onBreakdown({ version: selectedVersion })}
          >
            ⚡ 一键拆镜头
          </button>
        </div>
      </div>

      {!isLatest && <div className="notice-bar">正在查看历史版本 v{selectedVersion}；「存为新版本」会基于当前文本生成 v{script.currentVersion + 1}。</div>}

      <textarea
        className="input"
        style={{ minHeight: 240, fontFamily: 'inherit', lineHeight: 1.6 }}
        placeholder="把剧本正文粘贴在这里。建议每场戏之间空一行，便于 AI 拆镜头。"
        value={content}
        onChange={(e) => {
          setContent(e.target.value);
          setDirty(true);
        }}
      />

      <div className="field">
        <label>
          <span>版本备注</span>
          <span className="dim">可选，会作为下一版本的说明</span>
        </label>
        <input className="input" placeholder="如：初稿 / 第 2 场扩充 / 修订台词" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      {currentVersionData && (
        <div className="dim small">
          当前版本创建于 {formatTime(currentVersionData.createdAt)}
          {currentVersionData.note ? ` · 备注：${currentVersionData.note}` : ''}
        </div>
      )}

      {ws.detail && (
        <div className="dim small">
          所属项目：{ws.detail.project.name} · 分集：
          {(() => {
            const ep = ws.detail.episodes.find((e: Episode & { shots?: unknown[] }) => e.id === script.episodeId);
            return ep ? ep.title : '（未绑定）';
          })()}
        </div>
      )}
    </div>
  );
}

/** 右侧：拆镜头结果预览 + 导入按钮 */
function BreakdownPanel({
  result,
  onImport,
  onClose,
  busy,
}: {
  result: ScriptBreakdownResult | null;
  onImport: (items: ShotBreakdownItem[]) => Promise<void>;
  onClose: () => void;
  busy: boolean;
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (result) setSelected(new Set(result.shots.map((s) => s.index)));
  }, [result]);

  if (!result) {
    return (
      <div className="empty">
        点击「一键拆镜头」调用 AI，
        <br />
        在这里预览拆分结果并选择导入到分镜列表。
      </div>
    );
  }

  const toggle = (idx: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => (prev.size === result.shots.length ? new Set() : new Set(result.shots.map((s) => s.index))));
  };

  const chosen = result.shots.filter((s) => selected.has(s.index));

  return (
    <div className="col gap-8">
      <div className="row between">
        <span className="muted small">拆镜头结果（{result.shots.length}）</span>
        <button className="btn ghost small" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="row row-wrap small">
        <button className="btn small" onClick={toggleAll}>
          {selected.size === result.shots.length ? '全不选' : '全选'}
        </button>
        <span className="dim">已选 {selected.size} 条</span>
        {result.providerId && <span className="chip">{result.providerId}{result.modelId ? ` / ${result.modelId}` : ''}</span>}
        {result.generationId && <span className="chip ok">已入任务队列</span>}
      </div>
      <div className="col gap-6" style={{ maxHeight: 360, overflow: 'auto' }}>
        {result.shots.map((s) => (
          <label key={s.index} className="upstream-item" style={{ cursor: 'pointer', alignItems: 'flex-start' }}>
            <input type="checkbox" checked={selected.has(s.index)} onChange={() => toggle(s.index)} style={{ marginTop: 3 }} />
            <div className="grow col gap-4">
              <div className="row between">
                <span className="small" style={{ fontWeight: 600 }}>
                  #{s.index} {s.title}
                </span>
                {s.durationMs ? <span className="dim small">{(s.durationMs / 1000).toFixed(1)}s</span> : null}
              </div>
              <div className="dim small" style={{ whiteSpace: 'pre-wrap' }}>
                {scriptExcerpt(s.scriptText)}
              </div>
              {s.dialogue && <div className="small muted">台词：{scriptExcerpt(s.dialogue, 50)}</div>}
              {s.characters && s.characters.length > 0 && (
                <div className="row row-wrap small">
                  {s.characters.map((c, i) => (
                    <span key={i} className="chip kind-character">
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </label>
        ))}
      </div>
      <button
        className="btn primary"
        disabled={busy || chosen.length === 0}
        onClick={() => void onImport(chosen)}
        title="在绑定分集下批量创建镜头（会写入 shots，可后续在画布生成）"
      >
        导入选中的 {chosen.length} 条到分镜列表
      </button>
    </div>
  );
}

export function ScriptView() {
  const ws = useWorkspace();
  const [scripts, setScripts] = useState<Script[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeScript, setActiveScript] = useState<ScriptWithVersions | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string>('');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newEpisodeId, setNewEpisodeId] = useState<string>('');
  const [breakdown, setBreakdown] = useState<ScriptBreakdownResult | null>(null);

  const reload = useCallback(async () => {
    if (!ws.projectId) return;
    try {
      const items = await v03Api.listScripts(ws.projectId);
      setScripts(items);
      setLoadError('');
      if (!activeId && items[0]) setActiveId(items[0].id);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [ws.projectId, activeId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // 加载选中剧本详情（含版本）
  useEffect(() => {
    if (!activeId) {
      setActiveScript(null);
      return;
    }
    let cancelled = false;
    setActiveScript(null);
    v03Api
      .getScript(activeId)
      .then((s) => {
        if (!cancelled) setActiveScript(s);
      })
      .catch((err) => {
        if (!cancelled) ws.setNotice({ text: errorMessage(err), kind: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, ws.setNotice]);

  const handleCreate = async () => {
    if (!newTitle.trim()) return;
    setBusy(true);
    try {
      const s = await v03Api.createScript(ws.projectId, {
        title: newTitle.trim(),
        episodeId: newEpisodeId || null,
        content: '',
      });
      setCreating(false);
      setNewTitle('');
      setNewEpisodeId('');
      await reload();
      setActiveId(s.id);
      ws.setNotice({ text: `已创建剧本「${s.title}」`, kind: 'info' });
    } catch (err) {
      ws.setNotice({ text: errorMessage(err), kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleChange = async (patch: { title?: string; content?: string; note?: string }) => {
    if (!activeScript) return;
    setBusy(true);
    try {
      if (patch.title !== undefined) {
        await v03Api.patchScript(activeScript.id, { title: patch.title });
      }
      if (patch.content !== undefined) {
        await v03Api.appendScriptVersion(activeScript.id, { content: patch.content, note: patch.note });
      }
      const next = await v03Api.getScript(activeScript.id);
      setActiveScript(next);
      await reload();
      ws.setNotice({ text: patch.content !== undefined ? `已存为 v${next.currentVersion}` : '已保存', kind: 'info' });
    } catch (err) {
      ws.setNotice({ text: errorMessage(err), kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleBreakdown = async ({ version }: { version: number }) => {
    if (!activeScript) return;
    setBusy(true);
    setBreakdown(null);
    try {
      const result = await v03Api.breakdownScript(activeScript.id, { version, autoImport: false });
      setBreakdown(result);
      ws.setNotice({ text: `AI 已拆出 ${result.shots.length} 个镜头，请预览后导入`, kind: 'info' });
    } catch (err) {
      ws.setNotice({ text: `拆镜头失败：${errorMessage(err)}`, kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (items: ShotBreakdownItem[]) => {
    if (!activeScript) return;
    if (!activeScript.episodeId) {
      ws.setNotice({ text: '当前剧本未绑定分集，请先在剧本设置里选择分集', kind: 'error' });
      return;
    }
    if (!confirm(`将在「${activeScript.title}」所属分集下追加 ${items.length} 个镜头，确认继续？`)) return;
    setBusy(true);
    try {
      for (const item of items) {
        await api.post(`/api/episodes/${activeScript.episodeId}/shots`, {
          title: item.title || `镜头 ${item.index}`,
          scriptText: item.scriptText ?? '',
          prompt: item.prompt ?? '',
          dialogue: item.dialogue ?? '',
          subtitleText: item.subtitleText ?? '',
          durationMs: item.durationMs ?? 5000,
          notes: item.notes ?? '',
        });
      }
      await ws.refresh();
      setBreakdown(null);
      ws.setNotice({ text: `已导入 ${items.length} 个镜头到分镜列表`, kind: 'info' });
    } catch (err) {
      ws.setNotice({ text: `导入失败：${errorMessage(err)}`, kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="publish-page">
      <div className="row between row-wrap">
        <h2 className="page-title">剧本 · 分镜工作流</h2>
        <span className="dim small">剧本 → AI 拆镜头 → 预览导入 → 画布 / 时间线</span>
      </div>

      {loadError && (
        <div className="error-bar">
          无法加载剧本列表：{loadError}。后端 v0.3 接口可能尚未就绪（参考 docs/api-v0.3.md）。
        </div>
      )}

      <div className="publish-layout" style={{ gridTemplateColumns: '240px minmax(0, 1fr) minmax(0, 1fr)' }}>
        <div className="card">
          <ScriptList scripts={scripts} activeId={activeId} onPick={setActiveId} onCreate={() => setCreating(true)} busy={busy} />
        </div>

        <div className="card" style={{ minHeight: 480 }}>
          {loading && <div className="dim">加载中…</div>}
          {!loading && !activeScript && <div className="empty">{scripts.length === 0 ? '点击左上角「新建剧本」开始' : '请选择左侧剧本'}</div>}
          {activeScript && <ScriptEditor script={activeScript} onChange={handleChange} onBreakdown={handleBreakdown} busy={busy} />}
        </div>

        <div className="card">
          <BreakdownPanel result={breakdown} onImport={handleImport} onClose={() => setBreakdown(null)} busy={busy} />
        </div>
      </div>

      {creating && (
        <Modal title="新建剧本" onClose={() => setCreating(false)}>
          <div className="field">
            <label>剧本标题</label>
            <input className="input" autoFocus value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="如：第一集 · 城市雨夜" />
          </div>
          <div className="field">
            <label>
              <span>绑定分集</span>
              <span className="dim">导入镜头时作为目标</span>
            </label>
            <select className="input" value={newEpisodeId} onChange={(e) => setNewEpisodeId(e.target.value)}>
              <option value="">不绑定</option>
              {(ws.detail?.episodes ?? []).map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.title}
                </option>
              ))}
            </select>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setCreating(false)}>
              取消
            </button>
            <button className="btn primary" disabled={!newTitle.trim() || busy} onClick={() => void handleCreate()}>
              创建
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
