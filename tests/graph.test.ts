import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate, openDatabase } from '../backend/src/db/connection.ts';
import { getNode, insertAsset, insertEdge, insertGeneration, insertNode, insertTake, updateNode } from '../backend/src/db/repositories/canvas.ts';
import { createProject } from '../backend/src/db/repositories/projects.ts';
import { addCharacterAsset, createCharacter } from '../backend/src/db/repositories/shots.ts';
import { composePrompt, downstreamIds, markDirty, resolveInputs } from '../backend/src/services/graph.ts';

function setup() {
  const db = openDatabase(':memory:');
  migrate(db);
  const project = createProject(db, { name: '图测试' });
  const character = createCharacter(db, project.id, { name: '小林', appearancePrompt: '短发少女，红色围巾' });
  const asset = insertAsset(db, { sha256: 'char-ref-hash', kind: 'image', mimeType: 'image/png', ext: 'png', byteSize: 10, storagePath: 'assets/a.png', source: 'upload' });
  addCharacterAsset(db, character.id, asset.id, 'reference');

  const charNode = insertNode(db, { projectId: project.id, kind: 'character', title: '小林', refId: character.id });
  const promptNode = insertNode(db, { projectId: project.id, kind: 'prompt', title: '场景提示', data: { text: '雨夜霓虹街道' } });
  const imageNode = insertNode(db, { projectId: project.id, kind: 'image', title: '生图', data: { prompt: '电影感画面' } });
  const videoNode = insertNode(db, { projectId: project.id, kind: 'video', title: '生视频', data: { prompt: '镜头推进' } });
  const ttsNode = insertNode(db, { projectId: project.id, kind: 'tts', title: '配音', data: { text: '' } });
  const isolated = insertNode(db, { projectId: project.id, kind: 'prompt', title: '孤立节点', data: { text: '无关' } });

  insertEdge(db, { projectId: project.id, sourceNodeId: charNode.id, targetNodeId: imageNode.id });
  insertEdge(db, { projectId: project.id, sourceNodeId: promptNode.id, targetNodeId: imageNode.id });
  insertEdge(db, { projectId: project.id, sourceNodeId: imageNode.id, targetNodeId: videoNode.id });
  insertEdge(db, { projectId: project.id, sourceNodeId: charNode.id, targetNodeId: ttsNode.id });
  insertEdge(db, { projectId: project.id, sourceNodeId: promptNode.id, targetNodeId: ttsNode.id });

  return { db, project, character, asset, charNode, promptNode, imageNode, videoNode, ttsNode, isolated };
}

test('downstreamIds：返回全部下游且不含自身，菱形/无关分支正确', () => {
  const { db, imageNode, videoNode, imageNode: img, charNode, ttsNode, isolated } = setup();
  // image → video 链
  assert.deepEqual(downstreamIds(db, img.id), [videoNode.id]);
  // charNode 的下游：image, tts, 以及 image 的下游 video
  const charDown = downstreamIds(db, charNode.id).sort();
  assert.deepEqual(charDown, [imageNode.id, ttsNode.id, videoNode.id].sort());
  // 孤立节点无下游
  assert.deepEqual(downstreamIds(db, isolated.id), []);
  db.close();
});

test('markDirty：只标脏自身/下游，不碰上游与无关节点，也不触发任何生成记录', () => {
  const { db, imageNode, videoNode, charNode, promptNode, ttsNode, isolated, project } = setup();

  const affected = markDirty(db, imageNode.id, '节点配置已修改', { includeSelf: true }).sort();
  assert.deepEqual(affected, [imageNode.id, videoNode.id].sort());
  assert.equal(getNode(db, imageNode.id)!.dirty, true);
  assert.equal(getNode(db, videoNode.id)!.dirty, true);
  assert.equal(getNode(db, imageNode.id)!.dirtyReason, '节点配置已修改');
  for (const clean of [charNode, promptNode, ttsNode, isolated]) {
    assert.equal(getNode(db, clean.id)!.dirty, false, `${clean.title} 不应被标脏`);
    assert.equal(getNode(db, clean.id)!.dirtyReason, null);
  }
  const genCount = (db.prepare('SELECT COUNT(*) AS c FROM generations WHERE project_id = ?').get(project.id) as { c: number }).c;
  assert.equal(genCount, 0, '标脏不应创建任何生成任务');
  db.close();
});

test('markDirty：不含自身时用于"切换产物版本"只标脏下游', () => {
  const { db, imageNode, videoNode } = setup();
  const affected = markDirty(db, imageNode.id, '切换产物版本', { includeSelf: false });
  assert.deepEqual(affected, [videoNode.id]);
  assert.equal(getNode(db, imageNode.id)!.dirty, false);
  assert.equal(getNode(db, videoNode.id)!.dirty, true);
  db.close();
});

test('resolveInputs/composePrompt：汇总上游文本、角色外观、角色参考图与上游图片产物', () => {
  const { db, project, character, asset, imageNode, videoNode, ttsNode } = setup();

  const inputsImg = resolveInputs(db, getNode(db, imageNode.id)!);
  assert.deepEqual(inputsImg.characterAssetIds, [asset.id]);
  assert.deepEqual(inputsImg.promptParts.map((p) => p.text).sort(), ['短发少女，红色围巾', '雨夜霓虹街道'].sort());
  const prompt = composePrompt(getNode(db, imageNode.id)!, inputsImg);
  const lines = prompt.split('\n');
  assert.equal(lines[0], '电影感画面');
  assert.ok(lines.includes('雨夜霓虹街道'));
  assert.ok(lines.includes('短发少女，红色围巾'));

  // 给生图节点设置一个已选 Take，视频节点应解析到首帧素材
  const gen = insertGeneration(db, { projectId: project.id, nodeId: imageNode.id, kind: 'image', providerId: 'mock', modelId: 'mock-image-v1' });
  const take = insertTake(db, { generationId: gen.id, projectId: project.id, nodeId: imageNode.id, kind: 'image', assetId: asset.id });
  updateNode(db, imageNode.id, { currentTakeId: take.id });
  const inputsVid = resolveInputs(db, getNode(db, videoNode.id)!);
  assert.deepEqual(inputsVid.upstreamImageAssetIds, [asset.id]);
  assert.deepEqual(inputsVid.promptParts, []);

  const inputsTts = resolveInputs(db, getNode(db, ttsNode.id)!);
  assert.deepEqual(inputsTts.sourceNodeIds.length, 2);
  assert.ok(inputsTts.promptParts.some((p) => p.text === '雨夜霓虹街道'));
  assert.ok(character.id);
  db.close();
});
