import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, type ProviderDefaults, type ProviderPublic } from '../api.ts';

const KIND_LABEL: Record<string, string> = { image: '生图默认模型', video: '生视频默认模型', tts: '配音默认模型' };

interface SettingsInfo {
  defaults: ProviderDefaults;
  ffmpegPath: string;
  resolvedFfmpegPath: string;
  dataDir: string;
  exportsDir: string;
}

function ProviderCard({ provider, onChanged }: { provider: ProviderPublic; onChanged: () => Promise<void> }) {
  const [keyInput, setKeyInput] = useState('');
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? '');
  const [modelsJson, setModelsJson] = useState('');
  const [voices, setVoices] = useState<Array<{ id: string; label: string }> | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await onChanged();
      setMsg({ text: okText });
    } catch (err) {
      setMsg({ text: errorMessage(err), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="provider-card">
      <div className="row row-wrap">
        <strong style={{ fontSize: 14 }}>{provider.displayName}</strong>
        {provider.kinds.map((k) => (
          <span key={k} className={`chip kind-${k}`}>{k}</span>
        ))}
        <span className="chip mono">{provider.id}</span>
        <span className="grow" />
        <label className="row small muted" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={provider.enabled}
            disabled={busy}
            onChange={(e) => void run(() => api.patch(`/api/providers/${provider.id}`, { enabled: e.target.checked }), e.target.checked ? '已启用' : '已停用')}
          />{' '}
          启用
        </label>
      </div>

      {provider.requiresApiKey && (
        <div className="field">
          <label>
            <span>API Key</span>
            <span className={provider.hasApiKey ? 'chip ok' : 'chip dirty'}>
              {provider.hasApiKey ? `已配置（来源：${provider.keySource === 'env' ? '环境变量' : '本地文件'}）` : '未配置'}
            </span>
          </label>
          <div className="row">
            <input
              className="input"
              type="password"
              autoComplete="off"
              placeholder={provider.hasApiKey ? '输入新密钥以替换（留空不变）' : `粘贴 API Key（也可设置环境变量 ${provider.envVar}）`}
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
            />
            <button
              className="btn small primary"
              disabled={busy || !keyInput.trim()}
              onClick={() =>
                void run(async () => {
                  await api.put(`/api/providers/${provider.id}/api-key`, { apiKey: keyInput.trim() });
                  setKeyInput('');
                }, 'API Key 已保存')
              }
            >
              保存密钥
            </button>
            {provider.keySource === 'file' && (
              <button
                className="btn small"
                disabled={busy}
                onClick={() => void run(() => api.put(`/api/providers/${provider.id}/api-key`, { apiKey: null }), '已清除保存的密钥')}
              >
                清除
              </button>
            )}
          </div>
          <div className="dim small">
            密钥保存在 data/secrets.json（不进入数据库与 git），环境变量 {provider.envVar} 优先。{provider.docsUrl && <> 文档：<a href={provider.docsUrl} target="_blank" rel="noreferrer">{provider.docsUrl}</a></>}
          </div>
        </div>
      )}

      <div className="field">
        <label>Base URL（留空使用官方默认地址，可指向代理/中转）</label>
        <div className="row">
          <input className="input" value={baseUrl} placeholder="默认" onChange={(e) => setBaseUrl(e.target.value)} />
          <button
            className="btn small"
            disabled={busy}
            onClick={() => void run(() => api.patch(`/api/providers/${provider.id}`, { baseUrl: baseUrl.trim() || null }), 'Base URL 已保存')}
          >
            保存
          </button>
        </div>
      </div>

      <div className="field">
        <label>可用模型（模型 ID 会随厂商版本更新，可覆盖）</label>
        <div className="row row-wrap">
          {provider.models.map((m) => (
            <span key={`${m.kind}-${m.id}`} className="chip" title={m.label}>
              <span className={`kind-${m.kind}`} style={{ background: 'none' }}>{m.kind}</span> {m.id}
            </span>
          ))}
        </div>
        <details>
          <summary className="small muted" style={{ cursor: 'pointer' }}>自定义模型列表（JSON，可选）</summary>
          <div className="col gap-4" style={{ marginTop: 6 }}>
            <textarea
              className="input mono"
              placeholder='例如：{"image":[{"id":"doubao-seedream-4-5-260101","label":"Seedream 4.5"}]}'
              value={modelsJson}
              onChange={(e) => setModelsJson(e.target.value)}
            />
            <div className="row">
              <button
                className="btn small"
                disabled={busy || !modelsJson.trim()}
                onClick={() =>
                  void run(async () => {
                    const parsed = JSON.parse(modelsJson);
                    await api.patch(`/api/providers/${provider.id}`, { models: parsed });
                    setModelsJson('');
                  }, '模型列表已覆盖')
                }
              >
                保存模型列表
              </button>
              <button className="btn small" disabled={busy} onClick={() => void run(() => api.patch(`/api/providers/${provider.id}`, { models: {} }), '已恢复内置模型列表')}>
                恢复内置
              </button>
            </div>
          </div>
        </details>
      </div>

      {provider.kinds.includes('tts') && (
        <div className="field">
          <label>音色列表</label>
          <div className="row row-wrap">
            <button
              className="btn small"
              disabled={busy}
              onClick={async () => {
                try {
                  const res = await api.get<{ voices: Array<{ id: string; label: string }> }>(`/api/providers/${provider.id}/voices`);
                  setVoices(res.voices);
                } catch (err) {
                  setMsg({ text: errorMessage(err), error: true });
                }
              }}
            >
              加载音色
            </button>
            {voices?.length === 0 && <span className="dim small">没有可用音色（需要有效的 API Key，或手动在配音节点填写 voice id）</span>}
            {voices?.slice(0, 20).map((v) => (
              <span key={v.id} className="chip">{v.label} · {v.id}</span>
            ))}
          </div>
        </div>
      )}

      {msg && <div className={msg.error ? 'error-bar' : 'notice-bar'}>{msg.text}</div>}
    </div>
  );
}

export function SettingsPage() {
  const [providers, setProviders] = useState<ProviderPublic[]>([]);
  const [defaults, setDefaults] = useState<ProviderDefaults>({});
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [ffmpegPath, setFfmpegPath] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api.get<{ providers: ProviderPublic[]; defaults: ProviderDefaults }>('/api/providers'), api.get<SettingsInfo>('/api/settings')]);
      setProviders(p.providers);
      setDefaults(p.defaults);
      setInfo(s);
      setFfmpegPath(s.ffmpegPath);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setDefault = async (kind: 'image' | 'video' | 'tts', providerId: string, modelId: string) => {
    try {
      const next = providerId ? { providerId, modelId: modelId || undefined } : null;
      await api.patch('/api/settings', { defaults: { [kind]: next } });
      await load();
      setNotice(`${KIND_LABEL[kind]}已更新`);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const saveFfmpeg = async () => {
    try {
      await api.patch('/api/settings', { ffmpegPath });
      await load();
      setNotice('ffmpeg 路径已保存');
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div style={{ maxWidth: 900 }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">设置</h1>
          <div className="muted small">Provider、密钥、默认模型与合成参数。所有配置保存在本机</div>
        </div>
      </div>

      {error && <div className="error-bar" style={{ marginBottom: 10 }}>{error}</div>}
      {notice && <div className="notice-bar" style={{ marginBottom: 10 }} onClick={() => setNotice('')}>{notice}</div>}

      {(() => {
        const checks: Array<{ level: 'ok' | 'warn' | 'info'; text: string }> = [];
        if (info) {
          checks.push(info.resolvedFfmpegPath ? { level: 'ok', text: `ffmpeg 可用：${info.resolvedFfmpegPath}` } : { level: 'warn', text: '未解析到 ffmpeg：合成导出与剪映草稿 MP4 需要安装 ffmpeg 或在下方填写路径（可用 Mock 先体验界面）。' });
        }
        for (const kind of ['image', 'video', 'tts'] as const) {
          const cur = defaults[kind];
          const provider = providers.find((p) => p.id === cur?.providerId);
          if (!provider) {
            checks.push({ level: 'info', text: `${KIND_LABEL[kind]}：未设置真实渠道，使用内置 Mock（离线可用，零费用）` });
          } else if (!provider.enabled) {
            checks.push({ level: 'warn', text: `${KIND_LABEL[kind]}：默认渠道「${provider.displayName}」已停用，会回退 Mock` });
          } else if (provider.requiresApiKey && !provider.hasApiKey) {
            checks.push({ level: 'warn', text: `${KIND_LABEL[kind]}：「${provider.displayName}」未配置 API Key，调用会失败` });
          } else {
            checks.push({ level: 'ok', text: `${KIND_LABEL[kind]}：${provider.displayName}${cur?.modelId ? ` / ${cur.modelId}` : ''}` });
          }
        }
        const missingKey = providers.filter((p) => p.enabled && p.requiresApiKey && !p.hasApiKey);
        if (missingKey.length > 0) checks.push({ level: 'warn', text: `已启用但缺少密钥的渠道：${missingKey.map((p) => p.displayName).join('、')}（不影响使用 Mock 与其它渠道）` });
        const enabledReal = providers.filter((p) => p.enabled && p.id !== 'mock');
        if (enabledReal.length === 0) checks.push({ level: 'info', text: '当前未启用真实模型渠道：全流程走 Mock，可离线体验完整流程。' });
        return (
          <div className="card col gap-4" style={{ marginBottom: 4 }}>
            <div className="row between">
              <strong style={{ fontSize: 13 }}>本地配置检查</strong>
              <span className="dim small">本机运行，密钥只保存在 data/secrets.json</span>
            </div>
            {checks.map((c, i) => (
              <div key={i} className={`small ${c.level === 'ok' ? 'config-ok' : c.level === 'warn' ? 'config-warn' : 'muted'}`}>
                {c.level === 'ok' ? '✓' : c.level === 'warn' ? '⚠' : 'ℹ'} {c.text}
              </div>
            ))}
          </div>
        );
      })()}

      <div className="section-title">默认模型（新建节点的初始选择，也可在节点上单独覆盖）</div>
      <div className="card col gap-12">
        {(['image', 'video', 'tts'] as const).map((kind) => {
          const candidates = providers.filter((p) => p.enabled && p.kinds.includes(kind));
          const cur = defaults[kind];
          const providerId = cur?.providerId ?? '';
          const provider = candidates.find((p) => p.id === providerId);
          const models = provider?.models.filter((m) => m.kind === kind) ?? [];
          const modelId = cur?.modelId ?? models[0]?.id ?? '';
          return (
            <div key={kind} className="row row-wrap">
              <span className={`chip kind-${kind}`} style={{ width: 96, justifyContent: 'center' }}>{KIND_LABEL[kind]}</span>
              <select className="input" style={{ width: 260 }} value={providerId} onChange={(e) => void setDefault(kind, e.target.value, '')}>
                <option value="">未设置（回退 Mock 离线）</option>
                {candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
              <select
                className="input"
                style={{ width: 280 }}
                value={modelId}
                disabled={!provider}
                onChange={(e) => void setDefault(kind, providerId, e.target.value)}
              >
                {!provider && <option value="">—</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}（{m.id}）
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        <div className="dim small">Mock Provider 可离线跑通全流程但不调用真实模型；接入真实出图/视频/配音后，在节点上或这里切换即可。</div>
      </div>

      <div className="section-title">Providers</div>
      <div className="col gap-12">
        {providers.map((p) => (
          <ProviderCard key={p.id} provider={p} onChanged={load} />
        ))}
      </div>

      <div className="section-title">通用</div>
      <div className="card col gap-12">
        <div className="field">
          <label>ffmpeg 可执行文件（合成导出使用；留空使用 PATH 中的 ffmpeg）</label>
          <div className="row">
            <input className="input" value={ffmpegPath} placeholder="ffmpeg 或完整路径，如 C:\\ffmpeg\\bin\\ffmpeg.exe" onChange={(e) => setFfmpegPath(e.target.value)} />
            <button className="btn" onClick={() => void saveFfmpeg()}>保存</button>
          </div>
          <div className="dim small">当前生效：<span className="mono">{info?.resolvedFfmpegPath}</span></div>
        </div>
        <div className="col gap-4 small">
          <div className="row"><span className="muted" style={{ width: 96 }}>数据目录</span><span className="mono">{info?.dataDir}</span></div>
          <div className="row"><span className="muted" style={{ width: 96 }}>导出目录</span><span className="mono">{info?.exportsDir}</span></div>
          <div className="dim">数据库 data/lumenrealm.db（SQLite）、素材 data/assets/（内容哈希寻址）、密钥 data/secrets.json。</div>
        </div>
      </div>
    </div>
  );
}
