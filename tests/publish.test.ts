import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { api, createTestEnv } from './helpers.ts';
import { encodePngRgb } from '../providers/src/mock/png.ts';
import { insertExport, updateExport } from '../backend/src/db/repositories/outputs.ts';

const FAKE_MP4 = Buffer.from('\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom', 'latin1');

async function uploadAsset(app: any, filename: string, mimeType: string, bytes: Buffer | Uint8Array) {
  const r = await api(app, 'POST', '/api/assets/upload', {
    filename,
    mimeType,
    dataBase64: Buffer.from(bytes).toString('base64'),
  });
  assert.equal(r.status, 201, `上传 ${filename} 失败：${JSON.stringify(r.body)}`);
  return r.body.asset;
}

test('发布流程：编辑校验 → 生成发布包（缺封面警告/补选封面）→ 状态机 → 人工确认已发布', async (t) => {
  const env = await createTestEnv('publish');
  t.after(() => env.cleanup());
  const { app, config } = env;

  // 平台预设（本地经验值，非官方实时规则）
  let r = await api(app, 'GET', '/api/publish-platforms');
  assert.equal(r.status, 200);
  const presetIds = r.body.platforms.map((p: any) => p.id);
  assert.deepEqual(presetIds, ['generic', 'douyin', 'xiaohongshu', 'shipinhao', 'bilibili']);
  assert.equal(typeof r.body.platforms[0].titleMaxChars, 'number');

  // 准备：项目、视频素材、封面图片
  const project = (await api(app, 'POST', '/api/projects', { name: '发布测试项目' })).body;
  const videoAsset = await uploadAsset(app, '成片.mp4', 'video/mp4', FAKE_MP4);
  assert.equal(videoAsset.kind, 'video');
  const coverPng = encodePngRgb(16, 16, (x, y) => [x * 16, y * 16, 128]);
  const coverAsset = await uploadAsset(app, '封面.png', 'image/png', coverPng);
  assert.equal(coverAsset.kind, 'image');

  // 校验：封面必须是图片；videoAssetId 必须是视频
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'douyin', title: 'x', coverAssetId: videoAsset.id });
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /封面素材必须是图片/);
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'douyin', title: 'x', videoAssetId: coverAsset.id });
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /不是视频/);
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'unknown-platform', title: 'x' });
  assert.equal(r.status, 400, '不支持的平台应被拒绝');

  // 创建草稿
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, {
    platform: 'douyin',
    accountAlias: '主账号',
    title: '雨夜霓虹 · 第一集',
    description: '雨夜街头的独白',
    tags: ['霓虹', '短片'],
    videoAssetId: videoAsset.id,
    scheduledAt: '2026-12-20T10:00:00.000Z',
  });
  assert.equal(r.status, 201);
  const draft = r.body;
  assert.equal(draft.status, 'draft');
  assert.equal(draft.coverAssetId, null);
  assert.deepEqual(draft.warnings, []);
  const recordId = draft.id;

  // 草稿详情：解析到素材来源，检查清单包含人工确认提示
  r = await api(app, 'GET', `/api/publish-records/${recordId}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.platform.id, 'douyin');
  assert.equal(r.body.video.source, 'videoAsset');
  assert.equal(r.body.video.assetId, videoAsset.id);
  assert.equal(r.body.package, null);
  assert.ok(r.body.checklist.some((c: any) => c.field === 'manual' && c.message.includes('不会登录或自动上传')));

  // 非法状态迁移：草稿不能直接确认/待确认/失败/重开
  for (const action of ['confirm', 'await-confirm', 'fail', 'reopen']) {
    r = await api(app, 'POST', `/api/publish-records/${recordId}/${action}`, {});
    assert.equal(r.status, 409, `草稿调用 ${action} 应返回 409`);
    assert.equal(r.body.error.code, 'INVALID_STATE');
  }

  // 编辑：空标题 → 检查清单 error，生成发布包被拒
  r = await api(app, 'PATCH', `/api/publish-records/${recordId}`, { title: '   ' });
  assert.equal(r.status, 200);
  assert.ok(r.body.checklist.some((c: any) => c.level === 'error' && c.field === 'title'));
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, {});
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /标题不能为空/);

  // 编辑：超长标题（抖音预设 30 字）只给 warning；标签去重 / 去掉 # 前缀
  const longTitle = '这是一个非常非常非常非常非常非常非常非常非常长的标题用来触发预设警告';
  assert.ok(longTitle.length > 30);
  r = await api(app, 'PATCH', `/api/publish-records/${recordId}`, { title: longTitle, tags: ['#霓虹', '短片', '霓虹', ' '] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.record.tags, ['霓虹', '短片']);
  assert.ok(r.body.checklist.some((c: any) => c.level === 'warning' && c.field === 'title'));
  assert.equal(r.body.checklist.some((c: any) => c.level === 'error'), false);
  r = await api(app, 'PATCH', `/api/publish-records/${recordId}`, { title: '雨夜霓虹 · 第一集' });
  assert.equal(r.status, 200);
  // 非法定时 / 非法链接
  r = await api(app, 'PATCH', `/api/publish-records/${recordId}`, { scheduledAt: 'not-a-date' });
  assert.equal(r.status, 400);

  // 生成发布包（未选封面 + ffmpeg 不可用）→ 成功但明确警告「未生成封面」，不伪装成完整成功
  r = await api(app, 'PATCH', '/api/settings', { ffmpegPath: 'definitely-missing-ffmpeg-binary-xyz' });
  assert.equal(r.status, 200);
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, { coverAssetId: videoAsset.id });
  assert.equal(r.status, 400, '封面素材不是图片应被拒绝');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, {});
  assert.equal(r.status, 200, `生成发布包失败：${JSON.stringify(r.body)}`);
  let detail = r.body;
  assert.equal(detail.record.status, 'package_ready');
  assert.ok(detail.record.warnings.length > 0);
  assert.match(detail.record.warnings.join('\n'), /未生成封面/);
  assert.equal(detail.package.files.some((f: any) => f.kind === 'cover'), false);
  assert.deepEqual(
    detail.package.files.map((f: any) => f.name),
    ['video.mp4', 'publish.json', '文案.txt', '发布检查清单.txt'],
  );
  assert.ok(detail.checklist.some((c: any) => c.level === 'warning' && c.field === 'cover'), '缺封面应体现在检查清单');
  const pkgDir = path.join(config.dataDir, 'publish', recordId);
  assert.equal(detail.record.packagePath, pkgDir);
  assert.ok(fs.existsSync(path.join(pkgDir, 'video.mp4')));
  const metaNoCover = JSON.parse(fs.readFileSync(path.join(pkgDir, 'publish.json'), 'utf8'));
  assert.equal(metaNoCover.platform, 'douyin');
  assert.equal(metaNoCover.title, '雨夜霓虹 · 第一集');
  assert.equal(metaNoCover.hasCover, false);
  assert.equal(metaNoCover.coverFile, null);
  assert.ok(metaNoCover.warnings.some((w: string) => w.includes('封面')));
  assert.match(fs.readFileSync(path.join(pkgDir, '发布检查清单.txt'), 'utf8'), /封面/);

  // 重新生成：选择封面素材 → 封面入包、警告清空
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, { coverAssetId: coverAsset.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.record.coverAssetId, coverAsset.id);
  assert.deepEqual(r.body.record.warnings, []);
  assert.equal(r.body.coverAsset.id, coverAsset.id);
  assert.deepEqual(
    r.body.package.files.map((f: any) => f.name),
    ['video.mp4', 'cover.png', 'publish.json', '文案.txt', '发布检查清单.txt'],
  );
  const metaWithCover = JSON.parse(fs.readFileSync(path.join(pkgDir, 'publish.json'), 'utf8'));
  assert.equal(metaWithCover.hasCover, true);
  assert.equal(metaWithCover.coverFile, 'cover.png');
  assert.equal(metaWithCover.accountAlias, '主账号');
  assert.deepEqual(metaWithCover.tags, ['霓虹', '短片']);

  // 文件下载：文案.txt 附件、publish.json、视频内联；路径穿越与不存在的文件被拒
  r = await api(app, 'GET', `/api/publish-records/${recordId}/files/${encodeURIComponent('文案.txt')}`);
  assert.equal(r.status, 200);
  assert.match(String(r.headers['content-disposition']), /^attachment;.*filename\*=UTF-8''/);
  assert.match(r.body, /雨夜霓虹 · 第一集/);
  assert.match(r.body, /#霓虹 #短片/);
  r = await api(app, 'GET', `/api/publish-records/${recordId}/files/publish.json`);
  assert.equal(r.status, 200);
  assert.equal(r.body.platform, 'douyin');
  r = await api(app, 'GET', `/api/publish-records/${recordId}/files/video.mp4`);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'video/mp4');
  assert.equal(r.headers['content-disposition'], 'inline');
  for (const bad of ['..%2F..%2Fsecrets.json', '..', '.', encodeURIComponent('../lumenrealm.db')]) {
    r = await api(app, 'GET', `/api/publish-records/${recordId}/files/${bad}`);
    assert.ok(r.status === 400 || r.status === 404, `路径穿越 ${bad} 应被拒绝，实际 ${r.status}`);
  }
  r = await api(app, 'GET', `/api/publish-records/${recordId}/files/nope.txt`);
  assert.equal(r.status, 404);

  // 封面素材被发布记录引用时不可删除
  r = await api(app, 'DELETE', `/api/assets/${coverAsset.id}`);
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'ASSET_IN_USE');
  assert.match(r.body.error.message, /发布记录 1/);

  // 编辑 package_ready 记录：退回草稿并清理旧发布包
  r = await api(app, 'PATCH', `/api/publish-records/${recordId}`, { title: '雨夜霓虹 · 第一集（修订）' });
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'draft');
  assert.equal(r.body.record.packagePath, null);
  assert.equal(r.body.package, null);
  assert.equal(fs.existsSync(pkgDir), false, '修改元数据后旧发布包目录应被清理');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'package_ready');
  assert.equal(r.body.record.coverAssetId, coverAsset.id, '重新生成沿用已选封面');
  assert.equal(JSON.parse(fs.readFileSync(path.join(pkgDir, 'publish.json'), 'utf8')).title, '雨夜霓虹 · 第一集（修订）');

  // 待确认 → 取消 → 重开 → 重新打包 → 失败 → 重开
  r = await api(app, 'POST', `/api/publish-records/${recordId}/await-confirm`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'awaiting_confirm');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/await-confirm`, {});
  assert.equal(r.status, 409);
  r = await api(app, 'PATCH', `/api/publish-records/${recordId}`, { title: '不应允许' });
  assert.equal(r.status, 409, '待确认状态不可编辑');
  r = await api(app, 'DELETE', `/api/publish-records/${recordId}`);
  assert.equal(r.status, 409, '待确认状态不可直接删除');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/cancel`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'canceled');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/confirm`, {});
  assert.equal(r.status, 409, '已取消不可确认');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/reopen`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'draft');
  assert.equal(r.body.record.packagePath, null);
  assert.equal(fs.existsSync(pkgDir), false, '重开应清理旧发布包目录');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, {});
  assert.equal(r.status, 200);
  r = await api(app, 'POST', `/api/publish-records/${recordId}/fail`, { errorMessage: '' });
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'failed');
  assert.equal(r.body.record.errorMessage, '手动标记为失败');
  r = await api(app, 'POST', `/api/publish-records/${recordId}/reopen`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'draft');

  // 重新打包 → 人工确认已发布
  r = await api(app, 'POST', `/api/publish-records/${recordId}/package`, {});
  assert.equal(r.status, 200);
  r = await api(app, 'POST', `/api/publish-records/${recordId}/confirm`, { externalUrl: 'ftp://bad-url' });
  assert.equal(r.status, 400);
  const publishedUrl = 'https://www.douyin.com/video/1234567890';
  r = await api(app, 'POST', `/api/publish-records/${recordId}/confirm`, { externalUrl: publishedUrl });
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'published');
  assert.equal(r.body.record.externalUrl, publishedUrl);
  assert.ok(r.body.record.publishedAt);
  assert.ok(r.body.checklist.some((c: any) => c.level === 'info' && c.field === 'published'));

  // 已发布：不可再流转 / 编辑 / 删除，发布包目录保留
  for (const [method, url, body] of [
    ['PATCH', `/api/publish-records/${recordId}`, { title: 'x' }],
    ['POST', `/api/publish-records/${recordId}/confirm`, {}],
    ['POST', `/api/publish-records/${recordId}/cancel`, {}],
    ['POST', `/api/publish-records/${recordId}/reopen`, {}],
    ['POST', `/api/publish-records/${recordId}/package`, {}],
    ['POST', `/api/publish-records/${recordId}/fail`, {}],
    ['DELETE', `/api/publish-records/${recordId}`, undefined],
  ] as const) {
    r = await api(app, method, url, body);
    assert.equal(r.status, 409, `已发布记录 ${method} ${url} 应返回 409`);
  }
  assert.ok(fs.existsSync(path.join(pkgDir, 'video.mp4')), '已发布记录的发布包应保留供下载');

  // 列表：包含平台名与最终状态
  r = await api(app, 'GET', `/api/projects/${project.id}/publish-records`);
  assert.equal(r.status, 200);
  const listed = r.body.items.find((x: any) => x.id === recordId);
  assert.equal(listed.status, 'published');
  assert.equal(listed.platformName, '抖音');

  // 草稿可直接删除
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'generic', title: '临时草稿' });
  assert.equal(r.status, 201);
  const tempId = r.body.id;
  r = await api(app, 'DELETE', `/api/publish-records/${tempId}`);
  assert.equal(r.status, 200);
  r = await api(app, 'GET', `/api/publish-records/${tempId}`);
  assert.equal(r.status, 404);
});

test('发布关联导出任务：解析成片来源、未成功导出拒绝打包、项目删除清理发布包目录', async (t) => {
  const env = await createTestEnv('publish-export');
  t.after(() => env.cleanup());
  const { app, config } = env;
  const { db } = env.ctx;

  const project = (await api(app, 'POST', '/api/projects', { name: '导出联动项目' })).body;
  const episode = (await api(app, 'POST', `/api/projects/${project.id}/episodes`, { title: '第一集' })).body;
  const videoAsset = await uploadAsset(app, '成片.mp4', 'video/mp4', FAKE_MP4);
  const coverPng = encodePngRgb(8, 8, () => [10, 20, 30]);
  const coverAsset = await uploadAsset(app, '封面.png', 'image/png', coverPng);

  // 队列中的导出任务：不能作为发布来源打包
  const queuedJob = insertExport(db, { projectId: project.id, compositionId: null, target: 'mp4', params: {} });
  let r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'bilibili', exportId: queuedJob.id, title: 'B站投稿' });
  assert.equal(r.status, 201);
  const pendingId = r.body.id;
  r = await api(app, 'POST', `/api/publish-records/${pendingId}/package`, {});
  assert.equal(r.status, 400);
  assert.match(r.body.error.message, /尚未成功/);

  // 已成功的 MP4 导出：detail 显示来源 export，可直接从 package_ready 确认发布
  const doneJob = insertExport(db, { projectId: project.id, compositionId: null, target: 'mp4', params: {} });
  updateExport(db, doneJob.id, { status: 'succeeded', outputAssetId: videoAsset.id, outputPath: '/tmp/fake.mp4' });
  r = await api(app, 'POST', `/api/projects/${project.id}/publish-records`, { platform: 'bilibili', exportId: doneJob.id, title: 'B站投稿 · 第一集', videoAssetId: null });
  assert.equal(r.status, 201);
  const recId = r.body.id;
  r = await api(app, 'GET', `/api/publish-records/${recId}`);
  assert.equal(r.body.video.source, 'export');
  assert.equal(r.body.video.assetId, videoAsset.id);

  // 引用了不属于本项目的导出任务：创建与编辑都被拒
  const otherProject = (await api(app, 'POST', '/api/projects', { name: '另一个项目' })).body;
  r = await api(app, 'POST', `/api/projects/${otherProject.id}/publish-records`, { platform: 'bilibili', exportId: doneJob.id, title: 'x' });
  assert.equal(r.status, 400);
  r = await api(app, 'PATCH', `/api/publish-records/${recId}`, { exportId: queuedJob.id, videoAssetId: coverAsset.id });
  assert.equal(r.status, 400, 'videoAssetId 不是视频应被拒绝');
  r = await api(app, 'PATCH', `/api/publish-records/${recId}`, { videoAssetId: videoAsset.id });
  assert.equal(r.status, 200);

  // 打包：指定封面，无需 ffmpeg
  r = await api(app, 'POST', `/api/publish-records/${recId}/package`, { coverAssetId: coverAsset.id });
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'package_ready');
  assert.equal(r.body.record.warnings.length, 0);
  const pkgDir = path.join(config.dataDir, 'publish', recId);
  assert.ok(fs.existsSync(path.join(pkgDir, 'video.mp4')));
  // 已生成发布包的记录可再次生成（重建），状态保持 package_ready
  r = await api(app, 'POST', `/api/publish-records/${recId}/package`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'package_ready');

  // 从 package_ready 直接确认发布（不经过待确认）
  r = await api(app, 'POST', `/api/publish-records/${recId}/confirm`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.record.status, 'published');
  assert.equal(r.body.record.externalUrl, null);

  // 删除项目：发布记录级联删除，发布包目录一并清理，素材仍保留
  assert.ok(fs.existsSync(pkgDir));
  r = await api(app, 'DELETE', `/api/projects/${project.id}`);
  assert.equal(r.status, 200);
  assert.equal(fs.existsSync(pkgDir), false, '删除项目应清理发布包目录');
  r = await api(app, 'GET', `/api/publish-records/${recId}`);
  assert.equal(r.status, 404);
  // 发布记录删除后素材不再被其引用，可以删除
  r = await api(app, 'DELETE', `/api/assets/${coverAsset.id}`);
  assert.equal(r.status, 200);
  r = await api(app, 'DELETE', `/api/assets/${videoAsset.id}`);
  assert.equal(r.status, 200);
  void episode;
});
