import type { AppContext } from '../context.ts';
import { listProjects, getProject, listEpisodes } from '../db/repositories/projects.ts';
import { listCharacters, getCharacter, listShotsByEpisode, getShot, updateShot, addShotCharacter, removeShotCharacter } from '../db/repositories/shots.ts';
import { listNodes, listEdges, getNode, listTakesByNode, getGeneration, listGenerations, getTake } from '../db/repositories/canvas.ts';
import { listAssets } from '../db/repositories/canvas.ts';
import { listExports, getComposition, listCompositions } from '../db/repositories/outputs.ts';
import { listPublishRecords, getPublishRecord } from '../db/repositories/outputs.ts';
import { listScripts, getScript, listScriptVersions } from '../db/repositories/scripts.ts';
import { listAnalytics, aggregateAnalytics } from '../db/repositories/analytics.ts';
import { listPromptTemplates } from '../db/repositories/prompt-templates.ts';
import { breakdownScript } from '../services/script-service.ts';
import { markDirtyForProjectGeneratableNodes, markDirty } from '../services/graph.ts';
import { badRequest, notFound } from '../errors.ts';

export type ToolDef = { name: string; description: string; inputSchema: Record<string, unknown>; mutates?: boolean };

export function getToolCatalog(): ToolDef[] {
  return [
    { name: 'projects.list', description: '列出项目', inputSchema: { type: 'object', properties: { includeArchived: { type: 'boolean' } } } },
    { name: 'projects.get', description: '获取项目详情', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] } },
    { name: 'scripts.list', description: '列出项目剧本', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] } },
    { name: 'scripts.get', description: '获取剧本及版本', inputSchema: { type: 'object', properties: { scriptId: { type: 'string' } }, required: ['scriptId'] } },
    { name: 'scripts.breakdown', description: '拆镜头（写操作）', inputSchema: { type: 'object', properties: { scriptId: { type: 'string' }, version: { type: 'number' }, autoImport: { type: 'boolean' } }, required: ['scriptId'] }, mutates: true },
    { name: 'analytics.list', description: '列出复盘记录', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, platform: { type: 'string' }, fromDate: { type: 'string' }, toDate: { type: 'string' } } } },
    { name: 'analytics.aggregate', description: '聚合复盘指标', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, fromDate: { type: 'string' }, toDate: { type: 'string' } } } },
    { name: 'prompt_templates.list', description: '列出提示词模板', inputSchema: { type: 'object', properties: { kind: { type: 'string' } } } },
    { name: 'project.mark_dirty', description: '标记项目生成节点待更新（写操作）', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, reason: { type: 'string' } }, required: ['projectId'] }, mutates: true },
  ];
}

export async function callTool(ctx: AppContext, name: string, args: Record<string, any>): Promise<unknown> {
  const { db } = ctx;
  switch (name) {
    case 'projects.list': return { items: listProjects(db, { includeArchived: !!args.includeArchived }) };
    case 'projects.get': { const project = getProject(db, String(args.projectId)); if (!project) throw notFound('项目'); return { project, episodes: listEpisodes(db, project.id), characters: listCharacters(db, project.id), compositions: listCompositions(db, project.id), scripts: listScripts(db, project.id) }; }
    case 'scripts.list': { if (!getProject(db, String(args.projectId))) throw notFound('项目'); return { items: listScripts(db, String(args.projectId)) }; }
    case 'scripts.get': { const s = getScript(db, String(args.scriptId)); if (!s) throw notFound('剧本'); return { ...s, versions: listScriptVersions(db, s.id) }; }
    case 'scripts.breakdown': { const script = getScript(db, String(args.scriptId)); if (!script) throw notFound('剧本'); const project = getProject(db, script.projectId); if (!project) throw notFound('项目'); return breakdownScript(db, project, { scriptId: script.id, version: args.version ? Number(args.version) : undefined, providerId: args.providerId, modelId: args.modelId, autoImport: !!args.autoImport }); }
    case 'analytics.list': return { items: listAnalytics(db, { projectId: args.projectId, platform: args.platform, accountAlias: args.accountAlias, fromDate: args.fromDate, toDate: args.toDate, limit: args.limit ? Number(args.limit) : undefined }) };
    case 'analytics.aggregate': return { items: aggregateAnalytics(db, { projectId: args.projectId, fromDate: args.fromDate, toDate: args.toDate }) };
    case 'prompt_templates.list': return { items: listPromptTemplates(db, args.kind ? String(args.kind) : undefined) };
    case 'project.mark_dirty': { const project = getProject(db, String(args.projectId)); if (!project) throw notFound('项目'); const count = markDirtyForProjectGeneratableNodes(db, project.id, String(args.reason || 'MCP 标记待更新')); return { ok: true, markedNodeCount: count }; }
    default: throw badRequest('未知工具: ' + name);
  }
}
