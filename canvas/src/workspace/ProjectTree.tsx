import { useState } from 'react';
import { formatDuration, type Character, type Shot } from '../api.ts';
import { Modal } from '../components.tsx';
import { requestFocusNode } from './focus.ts';
import { useWorkspace } from './WorkspaceContext.tsx';

function focusNode(nodeId: string) {
  requestFocusNode(nodeId);
}

function ShotItem({ shot, episodeId }: { shot: Shot; episodeId: string }) {
  const ws = useWorkspace();
  const boundNodes = ws.nodesByShot[shot.id] ?? [];
  const dirty = boundNodes.some((n) => n.dirty);
  const takes = shot.takes ?? {};
  const active = ws.selectedShotId === shot.id;
  return (
    <div
      className={`tree-item ${active ? 'active' : ''}`}
      onClick={() => ws.selectShot(shot.id)}
      title={`${shot.title}（${formatDuration(shot.durationMs)}）`}
    >
      <span className="nowrap grow">{shot.title}</span>
      {dirty && <span className="mini-badge dirty" title="绑定的节点需要重新生成">!</span>}
      <span className="mini-badges" title="图片 / 视频 / 配音 是否已选用">
        <span className={`mini-badge ${takes.image ? 'on' : ''}`}>图</span>
        <span className={`mini-badge ${takes.video ? 'on' : ''}`}>视</span>
        <span className={`mini-badge ${takes.audio ? 'on' : ''}`}>音</span>
      </span>
      {boundNodes.length > 0 && (
        <button
          className="btn ghost small"
          title="在画布中定位该镜头的节点"
          style={{ padding: '0 4px' }}
          onClick={(e) => {
            e.stopPropagation();
            ws.setTab('canvas');
            ws.selectNode(boundNodes[0].id);
            focusNode(boundNodes[0].id);
          }}
        >
          ◎
        </button>
      )}
      <button
        className="btn ghost small"
        title="新增绑定该镜头的节点"
        style={{ padding: '0 4px' }}
        onClick={(e) => {
          e.stopPropagation();
          ws.setTab('canvas');
          ws.createNode({ kind: 'image', shotId: shot.id, title: `${shot.title} · 生图` });
        }}
      >
        ＋
      </button>
      <button
        className="btn ghost small"
        title="删除镜头"
        style={{ padding: '0 4px' }}
        onClick={(e) => {
          e.stopPropagation();
          if (confirm(`删除镜头「${shot.title}」？生成记录与素材会保留。`)) void ws.deleteShot(shot.id);
        }}
      >
        ✕
      </button>
    </div>
  );
}

/** 待更新节点速查：列出所有 dirty 的生成节点，方便批量重新生成 */
function DirtyPanel() {
  const ws = useWorkspace();
  const dirtyNodes = (ws.canvas?.nodes ?? []).filter((n) => Boolean(n.dirty) && (n.kind === 'image' || n.kind === 'video' || n.kind === 'tts'));
  const [expanded, setExpanded] = useState(false);
  if (dirtyNodes.length === 0) return null;
  return (
    <div className="card" style={{ padding: 10, borderColor: '#9a7226' }}>
      <div className="row between" style={{ cursor: 'pointer' }} onClick={() => setExpanded((v) => !v)}>
        <span className="chip dirty">⚠ {dirtyNodes.length} 个节点待更新</span>
        <span className="dim small">{expanded ? '收起 ▲' : '展开 ▼'}</span>
      </div>
      {expanded && (
        <div className="col gap-4" style={{ marginTop: 8 }}>
          {dirtyNodes.map((n) => {
            const active = ws.activeByNode[n.id];
            return (
              <div key={n.id} className="upstream-item" style={{ alignItems: 'center' }}>
                <span className="nowrap grow" title={n.title}>
                  {n.title}
                </span>
                <button
                  className="btn small"
                  disabled={Boolean(active) || ws.busy}
                  title={n.dirtyReason || '手动重新生成'}
                  onClick={() => void ws.runNode(n.id)}
                >
                  {active ? '中…' : '↻'}
                </button>
              </div>
            );
          })}
          <div className="dim small">修改上游后需要手动重新生成，不会自动重跑。</div>
        </div>
      )}
    </div>
  );
}

export function ProjectTree() {
  const ws = useWorkspace();
  const [addingCharacter, setAddingCharacter] = useState(false);
  const [charForm, setCharForm] = useState({ name: '', role: '', appearancePrompt: '', voiceId: '' });
  const [newEpisodeTitle, setNewEpisodeTitle] = useState('');

  const detail = ws.detail;
  if (!detail) return null;

  const submitCharacter = async () => {
    if (!charForm.name.trim()) return;
    await ws.createCharacter({
      name: charForm.name.trim(),
      role: charForm.role.trim(),
      appearancePrompt: charForm.appearancePrompt.trim(),
      voiceId: charForm.voiceId.trim() || null,
    });
    setCharForm({ name: '', role: '', appearancePrompt: '', voiceId: '' });
    setAddingCharacter(false);
  };

  const selectCharacterNode = (c: Character) => {
    const node = (ws.canvas?.nodes ?? []).find((n) => n.kind === 'character' && n.refId === c.id);
    if (node) {
      ws.selectNode(node.id);
      ws.setTab('canvas');
      focusNode(node.id);
    }
  };

  return (
    <>
      <DirtyPanel />
      <div>
        <div className="tree-section-title">
          <span>角色卡</span>
          <button className="btn ghost small" onClick={() => setAddingCharacter(true)}>
            ＋ 角色
          </button>
        </div>
        {detail.characters.length === 0 ? (
          <div className="dim small" style={{ padding: '4px 6px' }}>
            还没有角色。角色卡用于在多个镜头间保持外观与音色一致。
          </div>
        ) : (
          <div className="col gap-4">
            {detail.characters.map((c) => (
              <div key={c.id} className="tree-item" onClick={() => selectCharacterNode(c)} title={c.appearancePrompt || c.description}>
                <span className="chip kind-character">角</span>
                <span className="nowrap grow">{c.name}</span>
                {c.voiceId && <span className="dim small nowrap" title={`默认音色：${c.voiceId}`}>♪</span>}
                {c.assets && c.assets.length > 0 && <span className="dim small">{c.assets.length}图</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div className="tree-section-title">
          <span>分集与镜头</span>
        </div>
        {detail.episodes.length === 0 && <div className="dim small" style={{ padding: '4px 6px' }}>先新建一集，再往里面添加镜头。</div>}
        <div className="col gap-12">
          {detail.episodes.map((ep) => (
            <div key={ep.id}>
              <div className="tree-episode-head">
                <span className="nowrap grow" title={ep.title}>▾ {ep.title}</span>
                <button
                  className="btn ghost small"
                  title="新增镜头"
                  onClick={() => void ws.createShot(ep.id)}
                >
                  ＋镜头
                </button>
                <button
                  className="btn ghost small"
                  title="删除该集"
                  onClick={() => {
                    if (confirm(`删除「${ep.title}」及其下全部镜头？`)) void ws.deleteEpisode(ep.id);
                  }}
                >
                  ✕
                </button>
              </div>
              <div className="tree-sub tree-shots">
                {(ep.shots ?? []).length === 0 && <div className="dim small" style={{ padding: '2px 8px' }}>（暂无镜头）</div>}
                {(ep.shots ?? []).map((s) => (
                  <ShotItem key={s.id} shot={s} episodeId={ep.id} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="tree-add">
          <input
            className="input"
            placeholder="新分集名称"
            value={newEpisodeTitle}
            onChange={(e) => setNewEpisodeTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newEpisodeTitle.trim()) {
                void ws.createEpisode(newEpisodeTitle.trim());
                setNewEpisodeTitle('');
              }
            }}
          />
          <button
            className="btn small"
            disabled={!newEpisodeTitle.trim()}
            onClick={() => {
              void ws.createEpisode(newEpisodeTitle.trim());
              setNewEpisodeTitle('');
            }}
          >
            添加
          </button>
        </div>
      </div>

      {addingCharacter && (
        <Modal title="新建角色卡" onClose={() => setAddingCharacter(false)}>
          <div className="field-grid">
            <div className="field">
              <label>姓名</label>
              <input className="input" autoFocus value={charForm.name} onChange={(e) => setCharForm({ ...charForm, name: e.target.value })} />
            </div>
            <div className="field">
              <label>定位（主角/配角…）</label>
              <input className="input" value={charForm.role} onChange={(e) => setCharForm({ ...charForm, role: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label>外观提示词（会合并进相连的生图/生视频节点）</label>
            <textarea className="input" value={charForm.appearancePrompt} placeholder="例如：短发少女，红色围巾，牛仔外套" onChange={(e) => setCharForm({ ...charForm, appearancePrompt: e.target.value })} />
          </div>
          <div className="field">
            <label>默认音色 voiceId（可选，连到配音节点时作为默认音色）</label>
            <input className="input" value={charForm.voiceId} placeholder="如 mock-female / ElevenLabs voice id" onChange={(e) => setCharForm({ ...charForm, voiceId: e.target.value })} />
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn" onClick={() => setAddingCharacter(false)}>
              取消
            </button>
            <button className="btn primary" disabled={!charForm.name.trim() || ws.busy} onClick={submitCharacter}>
              创建角色卡
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
