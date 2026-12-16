import { useCallback, useEffect, useRef, useState } from 'react';
import { api, assetUrl, errorMessage, formatBytes, formatDuration, formatTime, type Asset } from '../api.ts';

const KIND_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
  { value: 'audio', label: '音频' },
  { value: 'subtitle', label: '字幕' },
  { value: 'other', label: '其他' },
];

const SOURCE_LABEL: Record<string, string> = { upload: '上传', generation: '生成', export: '导出', import: '导入' };

function AssetThumb({ asset }: { asset: Asset }) {
  const url = assetUrl(asset.id);
  if (asset.kind === 'image') return <img src={url} alt="" loading="lazy" />;
  if (asset.kind === 'video') return <video src={url} muted playsInline preload="metadata" />;
  if (asset.kind === 'audio') return <span style={{ fontSize: 28, opacity: 0.6 }}>♪</span>;
  if (asset.kind === 'subtitle') return <span style={{ fontSize: 24, opacity: 0.6 }}>字</span>;
  return <span style={{ fontSize: 24, opacity: 0.5 }}>▢</span>;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

export function AssetsPage() {
  const [items, setItems] = useState<Asset[]>([]);
  const [total, setTotal] = useState(0);
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uploading, setUploading] = useState(false);
  const [tagInput, setTagInput] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setCommittedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (kind) params.set('kind', kind);
      if (committedQuery) params.set('q', committedQuery);
      params.set('limit', '300');
      const res = await api.get<{ items: Asset[]; total: number }>(`/api/assets?${params.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [kind, committedQuery]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items.find((a) => a.id === selectedId) ?? null;
  useEffect(() => {
    setTagInput((selected?.tags ?? []).join(', '));
  }, [selected?.id, selected?.tags?.join(',')]);

  const uploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError('');
    try {
      let ok = 0;
      for (const file of Array.from(files)) {
        const dataUrl = await fileToDataUrl(file);
        const res = await api.post<{ asset: Asset; deduped: boolean }>('/api/assets/upload', {
          filename: file.name,
          mimeType: file.type || undefined,
          dataBase64: dataUrl,
        });
        ok++;
        setSelectedId(res.asset.id);
        if (res.deduped) setNotice(`「${file.name}」内容与已有素材相同，已复用 ${res.asset.id}`);
      }
      setNotice((n) => n || `已上传 ${ok} 个文件`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const saveTags = async () => {
    if (!selected) return;
    try {
      const tags = tagInput.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
      await api.patch(`/api/assets/${selected.id}`, { tags });
      await load();
      setNotice('标签已保存');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const removeSelected = async () => {
    if (!selected) return;
    if (!confirm(`从素材库删除「${selected.originalName || selected.id}」？删除后不可恢复；仍被产物版本、角色卡、导出或发布记录引用的素材无法删除。`)) return;
    try {
      await api.del(`/api/assets/${selected.id}`);
      setSelectedId(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">素材库</h1>
          <div className="muted small">按内容哈希去重存储：上传、生成产物、导出成片都在这里，可通过标签和关键字检索</div>
        </div>
        <div className="row">
          <input ref={fileRef} type="file" multiple accept="image/*,video/*,audio/*,.srt,.txt" style={{ display: 'none' }} onChange={(e) => void uploadFiles(e.target.files)} />
          <button className="btn primary" disabled={uploading} onClick={() => fileRef.current?.click()}>
            {uploading ? '上传中…' : '＋ 上传素材'}
          </button>
        </div>
      </div>

      <div className="row row-wrap" style={{ marginBottom: 12 }}>
        {KIND_FILTERS.map((f) => (
          <button key={f.value} className={`btn small ${kind === f.value ? 'active' : ''}`} onClick={() => setKind(f.value)}>
            {f.label}
          </button>
        ))}
        <input className="input" style={{ width: 240 }} placeholder="搜索文件名 / ID / 标签" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="dim small">共 {total} 个素材</span>
      </div>

      {error && <div className="error-bar" style={{ marginBottom: 10 }}>{error}</div>}
      {notice && <div className="notice-bar" style={{ marginBottom: 10 }} onClick={() => setNotice('')}>{notice}</div>}

      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <div className="grow">
          {items.length === 0 ? (
            <div className="card empty">没有匹配的素材。可以上传图片/视频/音频，或在项目中生成内容。</div>
          ) : (
            <div className="asset-grid">
              {items.map((a) => (
                <div key={a.id} className={`asset-card ${selectedId === a.id ? 'selected' : ''}`} onClick={() => setSelectedId(a.id)}>
                  <div className="asset-thumb">
                    <AssetThumb asset={a} />
                  </div>
                  <div className="asset-info">
                    <div className="nowrap" title={a.originalName || a.id}>
                      {a.originalName || a.id}
                    </div>
                    <div className="row row-wrap gap-4">
                      <span className={`chip kind-${a.kind}`}>{a.kind}</span>
                      <span className="chip">{SOURCE_LABEL[a.source] ?? a.source}</span>
                      {a.width && a.height && <span className="chip">{a.width}×{a.height}</span>}
                      {a.durationMs !== null && <span className="chip">{formatDuration(a.durationMs)}</span>}
                    </div>
                    <div className="dim small">{formatBytes(a.byteSize)} · {formatTime(a.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {selected && (
          <div className="card col" style={{ width: 300, flexShrink: 0, position: 'sticky', top: 0 }}>
            <div className="row between">
              <strong className="nowrap" title={selected.originalName || selected.id}>{selected.originalName || '未命名素材'}</strong>
              <button className="btn ghost small" onClick={() => setSelectedId(null)}>✕</button>
            </div>
            <div style={{ background: '#0a0d13', borderRadius: 8, overflow: 'hidden', display: 'flex', justifyContent: 'center', maxHeight: 190 }}>
              {selected.kind === 'image' && <img src={assetUrl(selected.id)} alt="" style={{ maxWidth: '100%', maxHeight: 190, objectFit: 'contain' }} />}
              {selected.kind === 'video' && <video src={assetUrl(selected.id)} controls style={{ width: '100%', maxHeight: 190, background: '#000' }} />}
              {selected.kind === 'audio' && <audio src={assetUrl(selected.id)} controls style={{ width: '92%', margin: '28px 0' }} />}
              {(selected.kind === 'subtitle' || selected.kind === 'other') && <div className="dim small" style={{ padding: 20 }}>该类型无内嵌预览，可下载查看</div>}
            </div>
            <div className="col gap-4 small">
              <div className="row between"><span className="muted">ID</span><span className="mono">{selected.id}</span></div>
              <div className="row between"><span className="muted">类型</span><span>{selected.mimeType} (.{selected.ext})</span></div>
              <div className="row between"><span className="muted">大小</span><span>{formatBytes(selected.byteSize)}</span></div>
              {selected.width && selected.height && <div className="row between"><span className="muted">尺寸</span><span>{selected.width}×{selected.height}</span></div>}
              {selected.durationMs !== null && <div className="row between"><span className="muted">时长</span><span>{formatDuration(selected.durationMs)}</span></div>}
              <div className="row between"><span className="muted">来源</span><span>{SOURCE_LABEL[selected.source] ?? selected.source}</span></div>
              <div className="row between"><span className="muted">创建时间</span><span>{formatTime(selected.createdAt)}</span></div>
              <div className="row between"><span className="muted">SHA-256</span><span className="mono" title={selected.sha256}>{selected.sha256.slice(0, 16)}…</span></div>
            </div>
            <div className="field">
              <label>标签（逗号分隔）</label>
              <div className="row">
                <input className="input" value={tagInput} placeholder="如：角色参考, 夜景" onChange={(e) => setTagInput(e.target.value)} />
                <button className="btn small" onClick={() => void saveTags()}>保存</button>
              </div>
            </div>
            <div className="row">
              <a className="btn small" href={assetUrl(selected.id)} target="_blank" rel="noreferrer" download={selected.originalName || undefined}>
                打开 / 下载
              </a>
              <button
                className="btn small"
                onClick={() => {
                  void navigator.clipboard?.writeText(selected.id);
                  setNotice('已复制素材 ID');
                }}
              >
                复制 ID
              </button>
              <span className="grow" />
              <button className="btn small danger" onClick={() => void removeSelected()}>删除</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
