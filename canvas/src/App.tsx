import { RouterProvider, useNavigate, usePath } from './router.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ProjectPage } from './pages/ProjectPage.tsx';
import { AssetsPage } from './pages/AssetsPage.tsx';
import { TasksPage } from './pages/TasksPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';

function Shell() {
  const path = usePath();
  const navigate = useNavigate();
  const projectMatch = /^\/projects\/([^/]+)$/.exec(path);
  const isWorkspace = Boolean(projectMatch);

  let page = <ProjectsPage />;
  let active = 'projects';
  if (projectMatch) {
    page = <ProjectPage key={projectMatch[1]} id={projectMatch[1]} />;
    active = 'projects';
  } else if (path === '/assets') {
    page = <AssetsPage />;
    active = 'assets';
  } else if (path === '/tasks') {
    page = <TasksPage />;
    active = 'tasks';
  } else if (path === '/settings') {
    page = <SettingsPage />;
    active = 'settings';
  } else if (path === '/analytics') {
    page = <AnalyticsPage />;
    active = 'analytics';
  }

  if (isWorkspace) return page;

  return (
    <div className="app">
      <nav className="rail">
        <div className="rail-logo">
          <span className="rail-logo-mark" />
          <span>Lumenrealm</span>
        </div>
        <button className={`rail-item ${active === 'projects' ? 'active' : ''}`} onClick={() => navigate('/')}>
          ◈ 项目
        </button>
        <button className={`rail-item ${active === 'assets' ? 'active' : ''}`} onClick={() => navigate('/assets')}>
          ▤ 素材库
        </button>
        <button className={`rail-item ${active === 'tasks' ? 'active' : ''}`} onClick={() => navigate('/tasks')}>
          ◷ 任务队列
        </button>
        <button className={`rail-item ${active === 'analytics' ? 'active' : ''}`} onClick={() => navigate('/analytics')}>
          ◫ 数据复盘
        </button>
        <button className={`rail-item ${active === 'settings' ? 'active' : ''}`} onClick={() => navigate('/settings')}>
          ⚙ 设置
        </button>
        <div className="rail-foot">
          本机运行 · 纯 API 驱动
          <br />
          AI 视频工作台 · v0.3
        </div>
      </nav>
      <div className="page">{page}</div>
    </div>
  );
}

export function App() {
  return (
    <RouterProvider>
      <Shell />
    </RouterProvider>
  );
}
