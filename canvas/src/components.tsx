import type { ReactNode } from 'react';
import { assetUrl, KIND_LABEL, STATUS_LABEL, type AssetBrief, type Take } from './api.ts';

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="row between">
          <h3 style={{ fontSize: 15 }}>{title}</h3>
          <button className="btn ghost small" onClick={onClose}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StatusBadge({ status, progress }: { status: string; progress?: { phase?: string; percent?: number; message?: string } | null }) {
  let text = STATUS_LABEL[status] ?? status;
  if (status === 'running' && progress) {
    if (typeof progress.percent === 'number') text += ` ${progress.percent}%`;
    else if (progress.phase) text += ` · ${progress.phase}`;
  }
  return <span className={`status ${status}`}>{text}</span>;
}

export function KindChip({ kind }: { kind: string }) {
  return <span className={`chip kind-${kind}`}>{KIND_LABEL[kind] ?? ({ audio: '配音', subtitle: '字幕' } as Record<string, string>)[kind] ?? kind}</span>;
}

export function TakeMedia({ take, asset, videoControls = false }: { take: Take; asset?: AssetBrief; videoControls?: boolean }) {
  if (take.kind === 'subtitle') return <div className="dim small">{take.textContent?.slice(0, 40) || '（空字幕）'}</div>;
  if (!take.assetId) return <span className="dim small">无素材</span>;
  const url = assetUrl(take.assetId);
  if (take.kind === 'image') return <img src={url} alt="" loading="lazy" draggable={false} />;
  if (take.kind === 'video') return <video src={url} muted playsInline preload="metadata" controls={videoControls} />;
  return (
    <audio
      src={url}
      controls
      preload="none"
      style={{ width: '100%', height: 28 }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
