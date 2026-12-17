import type { Db } from '../db/connection.ts';
import type { Project } from '../db/models.ts';
import { nowIso } from '../ids.ts';
import { insertGeneration, updateGeneration } from '../db/repositories/canvas.ts';
import { createEpisode } from '../db/repositories/projects.ts';
import { createShot, listShotsByEpisode } from '../db/repositories/shots.ts';
import { getScript, getScriptVersion } from '../db/repositories/scripts.ts';
import { markDirtyForEpisodeShots } from './graph.ts';

export interface BreakdownShot { index: number; title: string; scriptText: string; prompt: string; dialogue: string; subtitleText: string; durationMs: number; characters: string[]; notes: string; }
export interface ScriptBreakdownResult { scriptId: string; version: number; shots: BreakdownShot[]; generationId: string | null; providerId?: string; modelId?: string; }

export function ruleDecomposeScript(content: string, maxShots = 20): BreakdownShot[] {
  const blocks = content.split(/\n\s*\n/g).map((s) => s.trim()).filter(Boolean);
  const raw = blocks.length > 0 ? blocks : content.split(/\n/g).map((s) => s.trim()).filter(Boolean);
  const items = raw.slice(0, maxShots);
  return (items.length ? items : [content.trim() || '空镜头']).map((text, i) => {
    const lines = text.split(/\n/g).map((l) => l.trim()).filter(Boolean);
    const title = (lines[0] || ('镜头 ' + (i + 1))).slice(0, 24);
    const dialogue = lines.slice(1).join(' ').slice(0, 500);
    return { index: i + 1, title, scriptText: text, prompt: title + '。画面：' + (lines[0] || text) + (dialogue ? '。对白/旁白：' + dialogue : ''), dialogue, subtitleText: dialogue, durationMs: Math.min(12000, Math.max(2000, 1500 + text.length * 60)), characters: [], notes: '由规则拆镜头生成，可在导入后微调' };
  });
}

export function breakdownScript(db: Db, project: Project, input: { scriptId: string; version?: number; providerId?: string; modelId?: string; autoImport?: boolean }): ScriptBreakdownResult {
  const script = getScript(db, input.scriptId);
  if (!script) throw new Error('剧本不存在');
  let content = '';
  let version = script.currentVersion;
  if (input.version) {
    const v = getScriptVersion(db, script.id, input.version);
    if (!v) throw new Error('剧本版本不存在');
    content = v.content; version = v.version;
  } else {
    const v = getScriptVersion(db, script.id, script.currentVersion);
    content = v?.content ?? '';
  }
  const shots = ruleDecomposeScript(content);
  const now = nowIso();
  const providerId = input.providerId || 'local-rule';
  const modelId = input.modelId || 'script-breakdown-v1';
  const gen = insertGeneration(db, { projectId: project.id, nodeId: null, shotId: null, kind: 'image', providerId, modelId, prompt: content.slice(0, 4000), negativePrompt: '', params: { type: 'script_breakdown', scriptId: script.id, version, autoImport: !!input.autoImport }, inputs: { scriptId: script.id, version }, seed: null });
  updateGeneration(db, gen.id, { status: 'succeeded', progress: { phase: 'done', percent: 100, message: '已拆出 ' + shots.length + ' 个镜头' }, finishedAt: now });
  let episodeId = script.episodeId;
  if (input.autoImport) {
    db.exec('BEGIN');
    try {
      if (!episodeId) {
        const ep = createEpisode(db, project.id, { title: script.title || '剧本导入分集', synopsis: content.slice(0, 500) });
        episodeId = ep.id;
        db.prepare('UPDATE scripts SET episode_id=?, updated_at=? WHERE id=?').run(ep.id, now, script.id);
      }
      const existing = listShotsByEpisode(db, episodeId!);
      let order = existing.length;
      for (const s of shots) createShot(db, episodeId!, { title: s.title, orderIndex: order++, scriptText: s.scriptText, prompt: s.prompt, negativePrompt: '', dialogue: s.dialogue, subtitleText: s.subtitleText, durationMs: s.durationMs, notes: s.notes });
      markDirtyForEpisodeShots(db, episodeId!, '剧本「' + script.title + '」拆镜头已导入，请检查受影响镜头/节点');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  db.prepare("UPDATE generations SET cost_amount=0, cost_currency='USD', cost_note=? WHERE id=?").run('local rule breakdown', gen.id);
  return { scriptId: script.id, version, shots, generationId: gen.id, providerId, modelId };
}
