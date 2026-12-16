import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, formatTime, type DemoCreateResult, type Project } from '../api.ts';
import { Modal } from '../components.tsx';
import { useNavigate } from '../router.tsx';

const ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];

export function ProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [itemBusy, setItemBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ name: '', description: '', aspectRatio: '16:9' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ items: Project[] }>(`/api/projects${showArchived ? '?includeArchived=1' : ''}`);
      setProjects(res.items);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [showArchived]);

  useEffect(() => {
    void load();
  }, [load]);

  const createDemo = async () => {
    setDemoBusy(true);
    setError('');
    setNotice('');
    try {
      const demo = await api.post<DemoCreateResult>('/api/demo-projects', { autoRun: true });
      try {
        sessionStorage.setItem('lumenrealm:nextTab', demo.exportId ? 'timeline' : 'canvas');
      } catch {
        /* ignore */
      }
      setNotice('示例项目已创建：角色卡 → 分镜 → 生图 → 生视频 → 配音 → 成片导出完整跑通。');
      navigate(`/projects/${demo.project.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDemoBusy(false);
    }
  };

  const archiveProject = async (p: Project) => {
    setItemBusy(p.id);
    setError('');
    try {
      await api.patch(`/api/projects/${p.id}`, { archived: !p.archivedAt });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setItemBusy(null);
    }
  };

  const deleteProject = async (p: Project) => {
    if (!confirm(`删除项目「${p.name}」？分集、镜头、画布节点、发布记录与发布包目录都会被清理，操作不可撤销。`)) return;
    setItemBusy(p.id);
    setError('');
    try {
      await api.del(`/api/projects/${p.id}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setItemBusy(null);
    }
  };

  const create = async () => {
    if (!form.name.trim()) {
      setError('请填写项目名称');
      return;
    }
    setBusy(true);
    try {
      const project = await api.post<Project>('/api/projects', form);
      setCreating(false);
      setForm({ name: '', description: '', aspectRatio: '16:9' });
      navigate(`/projects/${project.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">项目</h1>
          <div className="muted small">每个项目是一个独立作品空间：画布、分集、角色卡、时间线与素材都归属项目</div>
        </div>
        <div className="row row-wrap">
          <label className="row small muted" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> 显示已归档
          </label>
          <button className="btn" disabled={demoBusy} onClick={() => void createDemo()} title="用内置离线 Mock 模型创建示例并自动导出一版 MP4，零配置、零费用">
            {demoBusy ? '示例生成中…' : '✨ 一键示例项目'}
          </button>
          <button className="btn primary" onClick={() => setCreating(true)}>
            ＋ 新建项目
          </button>
        </div>
      </div>

      {error && <div className="error-bar" style={{ marginBottom: 12 }} onClick={() => setError('')}>{error}</div>}
      {notice && <div className="notice-bar" style={{ marginBottom: 12 }} onClick={() => setNotice('')}>{notice}</div>}

      {projects.length === 0 ? (
        <div className="card empty">还没有项目。点击右上角「新建项目」，从角色卡与第一个镜头开始。</div>
      ) : (
        <div className="project-grid">
          {projects.map((p) => (
            <div key={p.id} className="project-card" onClick={() => navigate(`/projects/${p.id}`)}>
              <div className="row between">
                <h3>{p.name}</h3>
                {p.archivedAt && <span className="chip">已归档</span>}
              </div>
              <div className="muted small" style={{ minHeight: 18 }}>
                {p.description || '（无描述）'}
              </div>
              <div className="row row-wrap small">
                <span className="chip">{p.aspectRatio}</span>
                <span className="chip">{p.width}×{p.height}</span>
                <span className="chip">{p.fps} fps</span>
                <span className="chip">{p.episodeCount ?? 0} 集</span>
                <span className="chip">{p.shotCount ?? 0} 镜头</span>
                <span className="chip">{p.characterCount ?? 0} 角色</span>
              </div>
              <div className="row between small">
                <span className="dim">更新于 {formatTime(p.updatedAt)}</span>
                <span className="row gap-4">
                  <button
                    className="btn small ghost"
                    disabled={itemBusy === p.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void archiveProject(p);
                    }}
                  >
                    {p.archivedAt ? '取消归档' : '归档'}
                  </button>
                  <button
                    className="btn small ghost danger"
                    disabled={itemBusy === p.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteProject(p);
                    }}
                  >
                    删除
                  </button>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && (
        <Modal title="新建项目" onClose={() => setCreating(false)}>
          <div className="field">
            <label>项目名称</label>
            <input className="input" autoFocus value={form.name} placeholder="例如：霓虹夜行" onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="field">
            <label>描述</label>
            <textarea className="input" value={form.description} placeholder="一句话说明这部作品" onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div className="field">
            <label>画幅（成片默认尺寸随画幅决定，可在项目内调整）</label>
            <select className="input" value={form.aspectRatio} onChange={(e) => setForm({ ...form, aspectRatio: e.target.value })}>
              {ASPECTS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setCreating(false)}>
              取消
            </button>
            <button className="btn primary" disabled={busy} onClick={create}>
              {busy ? '创建中…' : '创建并进入'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
