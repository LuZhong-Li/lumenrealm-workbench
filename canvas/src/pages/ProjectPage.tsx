import { CanvasEditor } from '../workspace/CanvasEditor.tsx';
import { Inspector } from '../workspace/Inspector.tsx';
import { ProjectTree } from '../workspace/ProjectTree.tsx';
import { PublishView } from '../workspace/PublishView.tsx';
import { ScriptView } from '../workspace/ScriptView.tsx';
import { TaskDock } from '../workspace/TaskDock.tsx';
import { TimelineView } from '../workspace/TimelineView.tsx';
import { useWorkspace, WorkspaceProvider } from '../workspace/WorkspaceContext.tsx';
import { useNavigate } from '../router.tsx';

function Workspace() {
  const ws = useWorkspace();
  const navigate = useNavigate();

  if (ws.loading || !ws.detail) {
    return (
      <div className="page">
        {ws.notice?.kind === 'error' ? <div className="error-bar">{ws.notice.text}</div> : <div className="muted">正在加载项目…</div>}
        <div style={{ marginTop: 12 }}>
          <button className="btn" onClick={() => navigate('/')}>
            ← 返回项目列表
          </button>
        </div>
      </div>
    );
  }

  const project = ws.detail.project;
  const activeCount = ws.generations.filter((g) => g.status === 'queued' || g.status === 'running').length + ws.exports.filter((e) => e.status === 'queued' || e.status === 'running').length;

  return (
    <div className="workspace">
      <header className="ws-header">
        <button className="btn ghost small" onClick={() => navigate('/')}>
          ← 项目
        </button>
        <span className="ws-title nowrap" title={project.name}>
          {project.name}
        </span>
        <span className="chip">{project.aspectRatio}</span>
        <span className="chip">
          {project.width}×{project.height} @ {project.fps}fps
        </span>
        <div className="ws-tabs">
          <button className={`ws-tab ${ws.tab === 'canvas' ? 'active' : ''}`} onClick={() => ws.setTab('canvas')}>
            画布
          </button>
          <button className={`ws-tab ${ws.tab === 'script' ? 'active' : ''}`} onClick={() => ws.setTab('script')}>
            剧本
          </button>
          <button className={`ws-tab ${ws.tab === 'timeline' ? 'active' : ''}`} onClick={() => ws.setTab('timeline')}>
            时间线
          </button>
          <button className={`ws-tab ${ws.tab === 'publish' ? 'active' : ''}`} onClick={() => ws.setTab('publish')}>
            发布
          </button>
        </div>
        <span className="grow" />
        {activeCount > 0 && <span className="status running">进行中 {activeCount}</span>}
        {ws.busy && <span className="dim small">保存中…</span>}
        <button className="btn ghost small" onClick={() => navigate('/assets')}>
          素材库
        </button>
        <button className="btn ghost small" onClick={() => navigate('/tasks')}>
          任务
        </button>
        <button className="btn ghost small" onClick={() => navigate('/settings')}>
          设置
        </button>
      </header>
      <div className="ws-body">
        <aside className="ws-left">
          <ProjectTree />
        </aside>
        <main className="ws-center">
          {ws.tab === 'canvas' ? (
            <>
              <CanvasEditor />
              <TaskDock />
            </>
          ) : ws.tab === 'publish' ? (
            <PublishView />
          ) : ws.tab === 'script' ? (
            <ScriptView />
          ) : (
            <TimelineView />
          )}
        </main>
        <aside className="ws-right">
          <Inspector />
        </aside>
      </div>
      {ws.notice && (
        <div
          className={ws.notice.kind === 'error' ? 'error-bar' : 'notice-bar'}
          style={{ position: 'fixed', top: 56, left: '50%', transform: 'translateX(-50%)', zIndex: 300, maxWidth: 560, boxShadow: '0 10px 30px rgba(0,0,0,.5)', cursor: 'pointer' }}
          onClick={() => ws.setNotice(null)}
        >
          {ws.notice.text}
        </div>
      )}
    </div>
  );
}

export function ProjectPage({ id }: { id: string }) {
  return (
    <WorkspaceProvider projectId={id}>
      <Workspace />
    </WorkspaceProvider>
  );
}
