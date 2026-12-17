import { useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  assetUrl,
  errorMessage,
  formatDuration,
  formatTime,
  KIND_LABEL,
  type Asset,
  type CanvasNode,
  type Shot,
  type Take,
} from '../api.ts';
import { KindChip, StatusBadge, TakeMedia } from '../components.tsx';
import { useNavigate } from '../router.tsx';
import { useWorkspace } from './WorkspaceContext.tsx';

// ---------- 小组件 ----------

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label>
        <span>{label}</span>
        {hint && <span className="dim">{hint}</span>}
      </label>
      {children}
    </div>
  );
}

function TakeCard({ take, current, onSelect }: { take: Take; current: boolean; onSelect: () => void }) {
  const ws = useWorkspace();
  const asset = take.assetId ? ws.canvas?.assets[take.assetId] : undefined;
  return (
    <div className={`take-card ${current ? 'current' : ''}`} onClick={onSelect} title={current ? '当前选用' : '点击选用该版本'}>
      <div className="take-thumb" onClick={(e) => take.kind === 'audio' && e.stopPropagation()}>
        <TakeMedia take={take} asset={asset} />
      </div>
      <div className="take-label">
        <span>
          v{take.version} · {formatTime(take.createdAt).slice(6)}
        </span>
        {current ? <span className="chip ok">当前</span> : <span className="dim">选用</span>}
      </div>
    </div>
  );
}

function TakesSection({ node }: { node: CanvasNode }) {
  const ws = useWorkspace();
  const takes = node.takes ?? [];
  if (takes.length === 0) return <div className="dim small">还没有产物。点击「运行」生成第一个版本。</div>;
  return (
    <div className="takes-grid">
      {takes.map((t) => (
        <TakeCard
          key={t.id}
          take={t}
          current={t.id === node.currentTakeId}
          onSelect={() => {
            if (t.id !== node.currentTakeId) void ws.patchNode(node.id, { currentTakeId: t.id });
          }}
        />
      ))}
    </div>
  );
}

function GenerationStatusLine({ nodeId }: { nodeId: string }) {
  const ws = useWorkspace();
  const last = ws.lastByNode[nodeId];
  if (!last) return null;
  return (
    <div className="col gap-4">
      <div className="row row-wrap small">
        <StatusBadge status={last.status} progress={last.progress} />
        <span className="muted">{last.providerId} / {last.modelId}</span>
      </div>
      <div className="dim small">
        seed {last.seedUsed ?? last.seed ?? '—'} · 费用 {last.costAmount} {last.costCurrency}
        {last.costNote ? `（${last.costNote}）` : ''} · {formatTime(last.createdAt)}
      </div>
      {last.errorMessage && <div className="error-bar">{last.errorCode ? `[${last.errorCode}] ` : ''}{last.errorMessage}</div>}
      <div className="row">
        {(last.status === 'queued' || last.status === 'running') && (
          <button className="btn small danger" onClick={() => void ws.cancelGeneration(last.id)}>
            取消任务
          </button>
        )}
        {(last.status === 'failed' || last.status === 'canceled') && (
          <button className="btn small" onClick={() => void ws.retryGeneration(last.id)}>
            ↻ 重试
          </button>
        )}
      </div>
    </div>
  );
}

// ---------- 角色卡编辑 ----------

function CharacterEditor({ node }: { node: CanvasNode }) {
  const ws = useWorkspace();
  const character = node.refId ? ws.charactersById[node.refId] : undefined;
  const [form, setForm] = useState({
    name: character?.name ?? '',
    role: character?.role ?? '',
    appearancePrompt: character?.appearancePrompt ?? '',
    description: character?.description ?? '',
    voiceId: character?.voiceId ?? '',
  });
  const [picking, setPicking] = useState(false);
  const [images, setImages] = useState<Asset[] | null>(null);
  const [pickError, setPickError] = useState('');
  const serverNameRef = useRef(character?.name ?? '');

  // 节点标题改名会同步角色 name：如果用户没有在表单里改过姓名，让表单跟随服务端更新，避免保存时写回旧名字
  useEffect(() => {
    if (!character) return;
    if (character.name !== serverNameRef.current) {
      const prevServer = serverNameRef.current;
      serverNameRef.current = character.name;
      setForm((f) => (f.name === prevServer ? { ...f, name: character.name } : f));
    }
  }, [character?.name]);

  useEffect(() => {
    if (!picking || images) return;
    api
      .get<{ items: Asset[] }>('/api/assets?kind=image&limit=200')
      .then((res) => setImages(res.items))
      .catch((err) => setPickError(errorMessage(err)));
  }, [picking, images]);

  if (!character) return <div className="dim small">引用的角色卡不存在</div>;

  const save = () =>
    ws.patchCharacter(character.id, {
      name: form.name.trim() || character.name,
      role: form.role,
      appearancePrompt: form.appearancePrompt,
      description: form.description,
      voiceId: form.voiceId.trim() || null,
    });

  return (
    <div className="col">
      <div className="field-grid">
        <Field label="姓名">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="定位">
          <input className="input" value={form.role} placeholder="主角 / 配角…" onChange={(e) => setForm({ ...form, role: e.target.value })} />
        </Field>
      </div>
      <Field label="外观提示词" hint="合并进相连的生图 / 生视频节点">
        <textarea className="input" value={form.appearancePrompt} onChange={(e) => setForm({ ...form, appearancePrompt: e.target.value })} />
      </Field>
      <Field label="角色设定">
        <textarea className="input" style={{ minHeight: 48 }} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </Field>
      <Field label="默认音色 voiceId" hint="连到配音节点时作为默认音色">
        <input className="input" value={form.voiceId} placeholder="如 mock-female / ElevenLabs voice id" onChange={(e) => setForm({ ...form, voiceId: e.target.value })} />
      </Field>
      <div className="row">
        <button className="btn primary small" disabled={ws.busy} onClick={() => void save()}>
          保存角色卡
        </button>
        <span className="dim small">修改外观会标脏下游节点（不自动重跑）</span>
      </div>
      <div className="inspector-section">
        <div className="row between">
          <span className="muted small">参考图（{character.assets?.length ?? 0}）</span>
          <button className="btn small" onClick={() => setPicking((v) => !v)}>
            {picking ? '收起' : '＋ 从素材库添加'}
          </button>
        </div>
        {(character.assets?.length ?? 0) === 0 && <div className="dim small">参考图会作为参考传给相连的生图 / 生视频节点。</div>}
        <div className="takes-grid">
          {(character.assets ?? []).map((a) => (
            <div key={a.assetId} className="take-card" style={{ cursor: 'default' }}>
              <div className="take-thumb">
                <img src={assetUrl(a.assetId)} alt="" />
              </div>
              <div className="take-label">
                <span>{a.role}</span>
                <button className="btn ghost small" onClick={() => void ws.removeCharacterAsset(character.id, a.assetId)}>
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
        {picking && (
          <div className="col gap-4" style={{ maxHeight: 220, overflow: 'auto' }}>
            {pickError && <div className="error-bar">{pickError}</div>}
            {!images && !pickError && <div className="dim small">加载素材库…</div>}
            {images?.length === 0 && <div className="dim small">素材库还没有图片，可先在素材库页上传。</div>}
            {images?.map((img) => (
              <div key={img.id} className="upstream-item" style={{ cursor: 'pointer' }} onClick={() => void ws.addCharacterAsset(character.id, img.id, 'reference')}>
                <img src={assetUrl(img.id)} alt="" style={{ width: 40, height: 26, objectFit: 'cover', borderRadius: 4 }} />
                <span className="nowrap grow">{img.originalName || img.id}</span>
                <span className="dim small">添加</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- 节点检查器 ----------

const ASPECT_OPTIONS = ['', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];

function NodeInspector({ node }: { node: CanvasNode }) {
  const ws = useWorkspace();
  const navigate = useNavigate();
  const [title, setTitle] = useState(node.title);
  const [data, setData] = useState<Record<string, any>>({ ...node.data });
  const [shotId, setShotId] = useState<string>(node.shotId ?? '');
  const [voices, setVoices] = useState<Array<{ id: string; label: string }>>([]);
  const [savedTick, setSavedTick] = useState(0);
  const [providerTouched, setProviderTouched] = useState(false);

  const isGen = node.kind === 'image' || node.kind === 'video' || node.kind === 'tts';
  const kind = node.kind;
  const providerList = useMemo(() => ws.providers.filter((p) => p.enabled && (p.kinds as string[]).includes(kind)), [ws.providers, kind]);
  const genKind = kind === 'image' || kind === 'video' || kind === 'tts' ? kind : undefined;
  const defaultProviderId = genKind ? ws.providerDefaults[genKind]?.providerId : undefined;
  const defaultModelId = genKind ? ws.providerDefaults[genKind]?.modelId : undefined;
  const explicitProviderId = typeof data.providerId === 'string' && data.providerId ? data.providerId : undefined;
  // 未显式指定 Provider 时使用全局默认模型（再退回第一个可用 Provider），不要回退到 mock
  const provider = providerList.find((p) => p.id === explicitProviderId) ?? providerList.find((p) => p.id === defaultProviderId) ?? providerList[0];
  const models = provider ? provider.models.filter((m) => m.kind === kind) : [];
  const defaultModelForThisProvider = !explicitProviderId && provider && provider.id === defaultProviderId ? defaultModelId : undefined;
  const modelValue = data.model || defaultModelForThisProvider || models[0]?.id || '';

  useEffect(() => {
    if (kind !== 'tts' || !provider) return;
    if (provider.id === 'mock' || provider.hasApiKey) {
      api
        .get<{ voices: Array<{ id: string; label: string }> }>(`/api/providers/${provider.id}/voices`)
        .then((res) => setVoices(res.voices))
        .catch(() => setVoices([]));
    } else {
      setVoices([]);
    }
  }, [kind, provider?.id, provider?.hasApiKey]);

  const allShots = useMemo(() => (ws.detail?.episodes ?? []).flatMap((ep) => (ep.shots ?? []).map((s) => ({ ...s, episodeTitle: ep.title }))), [ws.detail]);
  const upstream = useMemo(() => (ws.canvas?.edges ?? []).filter((e) => e.targetNodeId === node.id).map((e) => ws.nodesById[e.sourceNodeId]).filter((n): n is CanvasNode => Boolean(n)), [ws.canvas?.edges, ws.nodesById, node.id]);

  const buildPatch = () => {
    const out: Record<string, any> = { ...data };
    if (isGen) {
      // 只有节点本来就显式指定了 Provider/模型，或用户在这次编辑里主动改过，才写进 data；
      // 否则保持「跟随全局默认模型」，不把它钉死成当前回退到的 Provider
      const hasExplicit = node.data.providerId !== undefined || node.data.model !== undefined;
      if (hasExplicit || providerTouched) {
        out.providerId = provider?.id;
        out.model = modelValue;
      } else {
        delete out.providerId;
        delete out.model;
      }
    }
    return out;
  };

  const save = async (): Promise<boolean> => {
    const res = await ws.patchNode(node.id, { title: title.trim() || node.title, data: buildPatch(), shotId: shotId || null });
    if (res) setSavedTick((t) => t + 1);
    return Boolean(res);
  };

  const activeForNode = ws.activeByNode[node.id];

  const saveAndRun = async () => {
    if (!isGen || activeForNode) return;
    const ok = await save();
    if (ok) await ws.runNode(node.id);
  };

  const set = (key: string, value: unknown) => setData((d) => ({ ...d, [key]: value }));

  return (
    <>
      <div className="inspector-head">
        <KindChip kind={kind} />
        <span className="grow small mono dim nowrap">{node.id}</span>
        <button
          className="btn ghost small"
          title="删除节点"
          onClick={() => {
            if ((node.takes?.length ?? 0) === 0 || confirm(`删除节点「${node.title}」？产物会保留在素材库。`)) void ws.deleteNode(node.id);
          }}
        >
          ✕
        </button>
      </div>
      <div className="inspector-content">
        {Boolean(node.dirty) && (
          <div className="node-banner dirty" style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px' }}>
            <div style={{ fontWeight: 600 }}>⚠ 待更新 · {node.dirtyReason || '上游已变更，需要重新生成'}</div>
            <div className="dim small">
              标脏时间 {formatTime(node.dirtyAt)} · 不会自动重跑，需手动重新生成以更新产物。
            </div>
            {isGen && (
              <div className="row">
                <button className="btn small primary" disabled={ws.busy || Boolean(activeForNode)} onClick={() => void saveAndRun()}>
                  {activeForNode ? '生成中…' : '↻ 立即重新生成'}
                </button>
                <button
                  className="btn small"
                  disabled={ws.busy || Boolean(activeForNode)}
                  onClick={() => void ws.runNode(node.id)}
                  title="不保存当前编辑，直接用已保存的参数重新生成"
                >
                  仅重跑（不保存）
                </button>
              </div>
            )}
          </div>
        )}

        <Field label="节点标题">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>

        {kind === 'character' && <CharacterEditor node={node} />}

        {kind === 'prompt' && (
          <Field label="提示词文本" hint="连接后合并到下游节点">
            <textarea className="input" style={{ minHeight: 120 }} value={data.text ?? ''} onChange={(e) => set('text', e.target.value)} placeholder="描述场景、氛围、风格…" />
          </Field>
        )}

        {isGen && (
          <div className="field-grid">
            <Field label="Provider">
              <select
                className="input"
                value={provider?.id ?? ''}
                onChange={(e) => {
                  const next = providerList.find((p) => p.id === e.target.value);
                  const nextModels = next?.models.filter((m) => m.kind === kind) ?? [];
                  setProviderTouched(true);
                  setData((d) => ({ ...d, providerId: e.target.value, model: nextModels[0]?.id }));
                }}
              >
                {providerList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="模型">
              <select
                className="input"
                value={modelValue}
                onChange={(e) => {
                  setProviderTouched(true);
                  set('model', e.target.value);
                }}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                {modelValue && !models.some((m) => m.id === modelValue) && <option value={modelValue}>{modelValue}</option>}
              </select>
            </Field>
          </div>
        )}
        {isGen && provider?.requiresApiKey && !provider.hasApiKey && (
          <div className="error-bar">
            「{provider.displayName}」尚未配置 API Key，运行会失败。
            <button className="btn small" style={{ marginLeft: 8 }} onClick={() => navigate('/settings')}>
              去设置页配置
            </button>
          </div>
        )}

        {kind === 'image' && (
          <>
            <Field label="画面提示词" hint="留空则仅使用上游提示词">
              <textarea className="input" value={data.prompt ?? ''} onChange={(e) => set('prompt', e.target.value)} placeholder="例如：电影感画面，雨夜霓虹街道，35mm 胶片" />
            </Field>
            <Field label="负向提示词">
              <input className="input" value={data.negativePrompt ?? ''} onChange={(e) => set('negativePrompt', e.target.value)} placeholder="可选" />
            </Field>
            <div className="field-grid three">
              <Field label="画幅">
                <select className="input" value={data.aspectRatio ?? ''} onChange={(e) => set('aspectRatio', e.target.value)}>
                  <option value="">跟随项目</option>
                  {ASPECT_OPTIONS.filter(Boolean).map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Seed" hint="留空=随机">
                <input className="input" type="number" value={data.seed ?? ''} onChange={(e) => set('seed', e.target.value === '' ? null : Number(e.target.value))} placeholder="随机" />
              </Field>
              <Field label="张数">
                <select className="input" value={data.count ?? 1} onChange={(e) => set('count', Number(e.target.value))}>
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n} 张
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="field-grid">
              <Field label="画质">
                <select className="input" value={data.quality ?? ''} onChange={(e) => set('quality', e.target.value)}>
                  <option value="">默认</option>
                  <option value="draft">draft 快速</option>
                  <option value="standard">standard</option>
                  <option value="hd">hd</option>
                </select>
              </Field>
              <Field label="风格">
                <input className="input" value={data.style ?? ''} onChange={(e) => set('style', e.target.value)} placeholder="可选" />
              </Field>
            </div>
          </>
        )}

        {kind === 'video' && (
          <>
            <Field label="画面提示词 / 运镜" hint="留空则使用上游提示词或镜头提示词">
              <textarea className="input" value={data.prompt ?? ''} onChange={(e) => set('prompt', e.target.value)} placeholder="例如：镜头缓慢推进，雨滴落下" />
            </Field>
            <Field label="负向提示词">
              <input className="input" value={data.negativePrompt ?? ''} onChange={(e) => set('negativePrompt', e.target.value)} placeholder="可选" />
            </Field>
            <div className="field-grid three">
              <Field label="时长（秒）">
                <input className="input" type="number" min={2} max={12} value={data.durationSec ?? 5} onChange={(e) => set('durationSec', Number(e.target.value))} />
              </Field>
              <Field label="分辨率">
                <select className="input" value={data.resolution ?? '720p'} onChange={(e) => set('resolution', e.target.value)}>
                  <option value="480p">480p</option>
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
              </Field>
              <Field label="Seed" hint="留空=随机">
                <input className="input" type="number" value={data.seed ?? ''} onChange={(e) => set('seed', e.target.value === '' ? null : Number(e.target.value))} placeholder="随机" />
              </Field>
            </div>
            <div className="field-grid">
              <Field label="画幅">
                <select className="input" value={data.aspectRatio ?? ''} onChange={(e) => set('aspectRatio', e.target.value)}>
                  <option value="">跟随项目</option>
                  {ASPECT_OPTIONS.filter(Boolean).map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="镜头">
                <label className="row small muted" style={{ paddingTop: 8 }}>
                  <input type="checkbox" checked={Boolean(data.cameraFixed)} onChange={(e) => set('cameraFixed', e.target.checked)} /> 固定机位 camera_fixed
                </label>
              </Field>
            </div>
            <div className="dim small">连接上游「生图」节点时，其当前选用版本会自动作为首帧（图生视频）。</div>
          </>
        )}

        {kind === 'tts' && (
          <>
            <Field label="配音文本" hint="留空则依次取：上游提示词节点 → 绑定镜头台词">
              <textarea className="input" value={data.text ?? ''} onChange={(e) => set('text', e.target.value)} placeholder="留空以使用镜头台词" />
            </Field>
            <Field label="音色 voice" hint="留空则取上游角色卡默认音色">
              <input className="input" list="voice-options" value={data.voice ?? ''} onChange={(e) => set('voice', e.target.value)} placeholder="例如 mock-female" />
              <datalist id="voice-options">
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </datalist>
            </Field>
            {voices.length > 0 && (
              <div className="row row-wrap">
                {voices.slice(0, 8).map((v) => (
                  <span key={v.id} className="chip clickable" onClick={() => set('voice', v.id)} title={v.label}>
                    {v.id}
                  </span>
                ))}
              </div>
            )}
            <div className="field-grid three">
              <Field label="语速">
                <input className="input" type="number" step={0.1} min={0.5} max={2} value={data.speed ?? 1} onChange={(e) => set('speed', Number(e.target.value))} />
              </Field>
              <Field label="格式">
                <select className="input" value={data.format ?? 'mp3'} onChange={(e) => set('format', e.target.value)}>
                  <option value="mp3">mp3</option>
                  <option value="wav">wav</option>
                </select>
              </Field>
              <Field label="情绪">
                <select className="input" value={data.emotion ?? ''} onChange={(e) => set('emotion', e.target.value)}>
                  <option value="">默认</option>
                  <option value="calm">calm 平静</option>
                  <option value="expressive">expressive 有表现力</option>
                </select>
              </Field>
            </div>
          </>
        )}

        <Field label="绑定镜头" hint="绑定后自动选用产物，并在时间线中可用">
          <select className="input" value={shotId} onChange={(e) => setShotId(e.target.value)}>
            <option value="">不绑定</option>
            {allShots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.episodeTitle} / {s.title}
              </option>
            ))}
          </select>
        </Field>

        <div className="row">
          <button className="btn primary" disabled={ws.busy || kind === 'character'} onClick={() => void save()}>
            应用修改
          </button>
          {isGen && (
            <button className="btn" disabled={ws.busy || Boolean(activeForNode)} onClick={() => void saveAndRun()}>
              {activeForNode ? '生成中…' : '▶ 保存并运行'}
            </button>
          )}
          {savedTick > 0 && <span className="chip ok">已保存</span>}
        </div>

        {upstream.length > 0 && (
          <div className="inspector-section">
            <div className="muted small">上游输入（{upstream.length}）</div>
            <div className="upstream-list">
              {upstream.map((u) => {
                const take = (u.takes ?? []).find((t) => t.id === u.currentTakeId);
                const chr = u.refId ? ws.charactersById[u.refId] : undefined;
                return (
                  <div key={u.id} className="upstream-item">
                    <KindChip kind={u.kind} />
                    <span className="nowrap grow">{u.title || KIND_LABEL[u.kind]}</span>
                    <span className="dim small nowrap">
                      {u.kind === 'prompt' && String(u.data.text ?? '').slice(0, 18)}
                      {u.kind === 'character' && (chr?.appearancePrompt || chr?.voiceId || '').slice(0, 18)}
                      {(u.kind === 'image' || u.kind === 'video') && (take ? `v${take.version}` : '未生成')}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isGen && (
          <div className="inspector-section">
            <div className="row between">
              <span className="muted small">产物版本（{node.takes?.length ?? 0}）</span>
              <button className="btn ghost small" onClick={() => navigate('/tasks')}>
                任务队列 →
              </button>
            </div>
            <TakesSection node={node} />
            <GenerationStatusLine nodeId={node.id} />
          </div>
        )}

        {kind === 'character' && (
          <div className="inspector-section">
            <div className="muted small">角色卡关联</div>
            <div className="dim small">
              角色卡与画布节点是同一对象：改这里的标题/外观会同步到左侧角色列表，并标脏下游节点。
            </div>
            <button
              className="btn small danger"
              onClick={() => {
                if (ws.detail?.characters.find((c) => c.id === node.refId && confirm(`删除角色卡「${c.name}」？画布上的角色节点会一并移除。`))) {
                  void ws.deleteCharacter(node.refId!).then(() => ws.selectNode(null));
                }
              }}
            >
              删除角色卡
            </button>
          </div>
        )}
      </div>
    </>
  );
}

// ---------- 镜头检查器 ----------

const TAKE_ROLES: Array<{ role: 'image' | 'video' | 'audio' | 'subtitle'; label: string; kind: Take['kind'] }> = [
  { role: 'video', label: '视频', kind: 'video' },
  { role: 'image', label: '图片', kind: 'image' },
  { role: 'audio', label: '配音', kind: 'audio' },
  { role: 'subtitle', label: '字幕', kind: 'subtitle' },
];

function ShotInspector({ shot }: { shot: Shot }) {
  const ws = useWorkspace();
  const [form, setForm] = useState({
    title: shot.title,
    prompt: shot.prompt,
    scriptText: shot.scriptText,
    dialogue: shot.dialogue,
    subtitleText: shot.subtitleText,
    durationMs: shot.durationMs,
    notes: shot.notes,
  });
  const [charIds, setCharIds] = useState<string[]>(shot.characterIds ?? []);
  const boundNodes = ws.nodesByShot[shot.id] ?? [];
  const allTakes = Object.values(ws.takesById);

  const save = async () => {
    await ws.patchShot(shot.id, { ...form, durationMs: Math.max(200, Math.round(Number(form.durationMs) || 5000)), characterIds: charIds });
  };

  const addNode = (kind: 'image' | 'video' | 'tts') => {
    const existing = ws.canvas?.nodes ?? [];
    const isFree = (x: number, y: number) => existing.every((n) => Math.abs(n.positionX - x) > 240 || Math.abs(n.positionY - y) > 230);
    let pos = { x: 560, y: 100 };
    search: for (let i = 0; i < 80; i++) {
      const x = 560 + (i % 4) * 260;
      const y = 100 + Math.floor(i / 4) * 250;
      if (isFree(x, y)) {
        pos = { x, y };
        break search;
      }
    }
    const promptData = kind === 'tts' ? {} : { prompt: shot.prompt || '' };
    ws.setTab('canvas');
    void ws.createNode({
      kind,
      title: `${shot.title} · ${KIND_LABEL[kind]}`,
      shotId: shot.id,
      x: pos.x,
      y: pos.y,
      data: promptData,
    });
  };

  return (
    <>
      <div className="inspector-head">
        <span className="chip">镜头</span>
        <span className="grow small nowrap">{shot.title}</span>
        <button
          className="btn ghost small"
          title="删除镜头"
          onClick={() => {
            if (confirm(`删除镜头「${shot.title}」？生成记录与素材会保留。`)) void ws.deleteShot(shot.id);
          }}
        >
          ✕
        </button>
      </div>
      <div className="inspector-content">
        <Field label="镜头标题">
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="画面提示词" hint="未绑定节点时作为默认提示词">
          <textarea className="input" value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} />
        </Field>
        <Field label="剧本 / 画面描述">
          <textarea className="input" style={{ minHeight: 52 }} value={form.scriptText} onChange={(e) => setForm({ ...form, scriptText: e.target.value })} />
        </Field>
        <Field label="台词 / 旁白" hint="配音文本留空时使用">
          <textarea className="input" value={form.dialogue} onChange={(e) => setForm({ ...form, dialogue: e.target.value })} />
        </Field>
        <Field label="字幕文本" hint="留空则使用台词">
          <input className="input" value={form.subtitleText} onChange={(e) => setForm({ ...form, subtitleText: e.target.value })} />
        </Field>
        <div className="field-grid">
          <Field label="时长（毫秒）" hint={`${formatDuration(Number(form.durationMs) || 0)}`}>
            <input className="input" type="number" step={250} min={200} value={form.durationMs} onChange={(e) => setForm({ ...form, durationMs: Number(e.target.value) })} />
          </Field>
          <Field label="备注">
            <input className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>
        <Field label="出场角色">
          {(ws.detail?.characters ?? []).length === 0 ? (
            <div className="dim small">还没有角色卡</div>
          ) : (
            <div className="row row-wrap">
              {(ws.detail?.characters ?? []).map((c) => {
                const on = charIds.includes(c.id);
                return (
                  <span
                    key={c.id}
                    className={`chip clickable ${on ? 'kind-character' : ''}`}
                    onClick={() => setCharIds(on ? charIds.filter((x) => x !== c.id) : [...charIds, c.id])}
                  >
                    {on ? '✓ ' : ''}
                    {c.name}
                  </span>
                );
              })}
            </div>
          )}
        </Field>
        <div className="row">
          <button className="btn primary" disabled={ws.busy} onClick={() => void save()}>
            保存镜头
          </button>
          <span className="dim small">改提示词/台词会标脏绑定节点</span>
        </div>

        <div className="inspector-section">
          <div className="row between">
            <span className="muted small">镜头绑定节点（{boundNodes.length}）</span>
          </div>
          <div className="row row-wrap">
            <button className="btn small" onClick={() => addNode('image')}>＋生图</button>
            <button className="btn small" onClick={() => addNode('video')}>＋生视频</button>
            <button className="btn small" onClick={() => addNode('tts')}>＋配音</button>
            <button className="btn small" onClick={() => ws.setTab('timeline')}>时间线 →</button>
          </div>
          <div className="upstream-list">
            {boundNodes.map((n) => {
              const active = ws.activeByNode[n.id];
              const isGen = n.kind === 'image' || n.kind === 'video' || n.kind === 'tts';
              return (
                <div key={n.id} className="upstream-item" style={{ cursor: 'pointer' }} onClick={() => ws.selectNode(n.id)}>
                  <KindChip kind={n.kind} />
                  <span className="nowrap grow">{n.title}</span>
                  {Boolean(n.dirty) && <span className="chip dirty" title={n.dirtyReason || '待更新'}>待更新</span>}
                  {isGen && (
                    <button
                      className="btn ghost small"
                      disabled={Boolean(active) || ws.busy}
                      title={active ? '生成中' : '手动重新生成（不自动重跑）'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void ws.runNode(n.id);
                      }}
                    >
                      {active ? '…' : '↻'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="inspector-section">
          <div className="muted small">镜头选用的产物（合成与导出时使用）</div>
          {TAKE_ROLES.map(({ role, label, kind }) => {
            const selectedId = shot.takes?.[role] ?? '';
            const options = allTakes.filter((t) => t.take.kind === kind);
            const current = selectedId ? ws.takesById[selectedId] : undefined;
            return (
              <div key={role} className="row" style={{ alignItems: 'flex-start' }}>
                <div className="timeline-thumb" style={{ width: 74, height: 44 }}>
                  {current ? <TakeMedia take={current.take} asset={current.asset} /> : <span>{label}</span>}
                </div>
                <div className="grow col gap-4">
                  <span className="small muted">{label}</span>
                  <select
                    className="input"
                    value={selectedId}
                    onChange={(e) => void ws.patchShot(shot.id, { takes: { [role]: e.target.value || null } })}
                  >
                    <option value="">未选用</option>
                    {options.map((o) => (
                      <option key={o.take.id} value={o.take.id}>
                        {(o.take.nodeId ? ws.nodeTitle(o.take.nodeId) : '节点已删除') + ` · v${o.take.version}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

export function Inspector() {
  const ws = useWorkspace();
  const node = ws.selectedNodeId ? ws.nodesById[ws.selectedNodeId] : undefined;
  if (node) return <NodeInspector key={node.id} node={node} />;
  const shot = ws.shotById(ws.selectedShotId);
  if (shot) return <ShotInspector key={shot.id} shot={shot} />;
  return (
    <div className="empty">
      选中画布节点或左侧镜头，
      <br />
      在这里编辑参数、查看产物版本与生成状态。
    </div>
  );
}
