/** 「在画布中定位节点」的事件与待处理状态：节点数据可能尚未刷新到画布，由 CanvasEditor 在数据到达后消费 */
let pendingFocusId: string | null = null;

export function requestFocusNode(id: string): void {
  pendingFocusId = id;
  window.dispatchEvent(new Event('lumen:focus-node'));
}

export function consumePendingFocus(hasNode: (id: string) => boolean): string | null {
  if (pendingFocusId && hasNode(pendingFocusId)) {
    const id = pendingFocusId;
    pendingFocusId = null;
    return id;
  }
  return null;
}
