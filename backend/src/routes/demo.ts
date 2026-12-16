import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { getGeneration, insertEdge, insertNode } from '../db/repositories/canvas.ts';
import type { CanvasNode } from '../db/models.ts';
import { createComposition, getExport, insertExport } from '../db/repositories/outputs.ts';
import { createEpisode, createProject, getProject } from '../db/repositories/projects.ts';
import { addShotCharacter, createCharacter, createShot } from '../db/repositories/shots.ts';
import { buildCompositionDataFromEpisode } from '../services/compose.ts';
import { parseBody } from './util.ts';

const demoCreateSchema = z.object({
  /** 是否自动用 Mock Provider 顺序生成并导出一版 MP4 成片（默认 true；零费用、离线可跑） */
  autoRun: z.boolean().optional(),
});

export interface DemoStepResult {
  name: string;
  kind: 'generation' | 'export';
  id: string | null;
  status: string;
  message?: string;
}

export function registerDemoRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { db } = ctx;

  /**
   * 一键示例项目：零配置（内置 Mock Provider，离线零费用）创建
   * 角色卡 + 2 个镜头 + 画布节点/连线 + 时间线；默认顺序生成并导出一版 MP4，
   * 让首次使用的用户可以直接在「时间线」看到成片，再到「发布」页体验发布包与人工确认。
   */
  app.post('/api/demo-projects', async (req, reply) => {
    const body = parseBody(demoCreateSchema, req.body);
    const autoRun = body.autoRun !== false;

    const project = createProject(db, {
      name: '示例 · 霓虹夜行',
      description: '一键示例项目：Mock 离线模型，零配置体验「角色卡 → 分镜 → 生图 → 生视频 → 配音 → 成片导出 → 发布包」。可直接删除或改造成自己的作品。',
      aspectRatio: '16:9',
      settings: { demo: true },
    });
    const episode = createEpisode(db, project.id, { title: '第一集 · 雨夜霓虹', synopsis: '示例分集：雨夜街头的独白。' });
    const character = createCharacter(db, project.id, {
      name: '小林',
      role: '主角',
      description: '夜行少女，独自走在雨夜的霓虹街头',
      appearancePrompt: '短发少女，红色围巾，霓虹灯光下的侧脸，电影感',
      voiceId: 'mock-female',
    });

    const shot1 = createShot(db, episode.id, {
      title: '镜头 1 · 雨夜街头',
      prompt: '雨夜霓虹街道，湿润路面倒影，电影感中景',
      dialogue: '又是一个下雨的夜晚。',
      subtitleText: '又是一个下雨的夜晚',
      durationMs: 2500,
    });
    const shot2 = createShot(db, episode.id, {
      title: '镜头 2 · 霓虹招牌',
      prompt: '霓虹招牌特写，雨滴滑落，浅景深',
      dialogue: '灯还亮着，故事就还没结束。',
      subtitleText: '灯还亮着，故事就还没结束',
      durationMs: 2500,
    });
    addShotCharacter(db, shot1.id, character.id);
    addShotCharacter(db, shot2.id, character.id);

    const charNode = insertNode(db, {
      projectId: project.id,
      kind: 'character',
      title: '角色 · 小林',
      positionX: 40,
      positionY: 160,
      data: {},
      refId: character.id,
    });
    const promptNode = insertNode(db, {
      projectId: project.id,
      kind: 'prompt',
      title: '风格提示',
      positionX: 40,
      positionY: 500,
      data: { text: '雨夜、霓虹、电影感光影、细腻质感' },
    });

    const generationNodes: Array<{ label: string; node: CanvasNode }> = [];
    const makeShotChain = (shot: { id: string; title: string }, y: number) => {
      const tag = shot.title.split(' · ')[0] ?? shot.title;
      const imageNode = insertNode(db, {
        projectId: project.id,
        kind: 'image',
        title: `生图 · ${tag}`,
        positionX: 340,
        positionY: y,
        shotId: shot.id,
        data: { prompt: '', providerId: 'mock', model: 'mock-image-v1', count: 1, seed: 42 },
      });
      const videoNode = insertNode(db, {
        projectId: project.id,
        kind: 'video',
        title: `生视频 · ${tag}`,
        positionX: 660,
        positionY: y,
        shotId: shot.id,
        data: { prompt: '镜头缓慢推近，雨滴落下，氛围感', providerId: 'mock', model: 'mock-video-v1', durationSec: 5, seed: 7 },
      });
      const ttsNode = insertNode(db, {
        projectId: project.id,
        kind: 'tts',
        title: `配音 · ${tag}`,
        positionX: 660,
        positionY: y + 260,
        shotId: shot.id,
        data: { providerId: 'mock', model: 'mock-tts-v1' },
      });
      insertEdge(db, { projectId: project.id, sourceNodeId: charNode.id, targetNodeId: imageNode.id });
      insertEdge(db, { projectId: project.id, sourceNodeId: promptNode.id, targetNodeId: imageNode.id });
      insertEdge(db, { projectId: project.id, sourceNodeId: imageNode.id, targetNodeId: videoNode.id });
      insertEdge(db, { projectId: project.id, sourceNodeId: charNode.id, targetNodeId: ttsNode.id });
      generationNodes.push({ label: `生图(${tag})`, node: imageNode }, { label: `生视频(${tag})`, node: videoNode }, { label: `配音(${tag})`, node: ttsNode });
    };
    makeShotChain(shot1, 80);
    makeShotChain(shot2, 520);

    const comp = createComposition(db, project.id, {
      name: '主时间线',
      episodeId: episode.id,
      data: buildCompositionDataFromEpisode(db, episode.id),
    });

    const steps: DemoStepResult[] = [];
    let exportId: string | null = null;
    let exportStatus: string | null = null;
    let exportError: string | null = null;

    if (autoRun) {
      for (const { label, node } of generationNodes) {
        try {
          const gen = ctx.generations.createForNode(node.id);
          await ctx.queue.whenIdle();
          const done = getGeneration(db, gen.id);
          steps.push({
            name: label,
            kind: 'generation',
            id: gen.id,
            status: done?.status ?? 'unknown',
            message: done?.status === 'succeeded' ? undefined : done?.errorMessage ?? undefined,
          });
        } catch (err) {
          steps.push({ name: label, kind: 'generation', id: null, status: 'failed', message: (err as Error).message });
        }
      }
      try {
        const job = insertExport(db, {
          projectId: project.id,
          compositionId: comp.id,
          target: 'mp4',
          params: { burnSubtitles: true },
        });
        ctx.queue.enqueueExport(job.id);
        await ctx.queue.whenIdle();
        const done = getExport(db, job.id);
        exportId = job.id;
        exportStatus = done?.status ?? 'unknown';
        exportError = done?.status === 'succeeded' ? null : done?.errorMessage ?? null;
        steps.push({
          name: '导出 MP4',
          kind: 'export',
          id: job.id,
          status: exportStatus,
          message: exportError ?? undefined,
        });
      } catch (err) {
        exportStatus = 'failed';
        exportError = (err as Error).message;
        steps.push({ name: '导出 MP4', kind: 'export', id: null, status: 'failed', message: exportError });
      }
    }

    reply.code(201);
    return {
      project: getProject(db, project.id),
      episodeId: episode.id,
      compositionId: comp.id,
      nodes: { character: charNode.id, prompt: promptNode.id },
      steps,
      exportId,
      exportStatus,
      exportError,
    };
  });
}
