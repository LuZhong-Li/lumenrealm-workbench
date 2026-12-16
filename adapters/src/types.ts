/** 合成 / 导出用的中间表示：与具体渲染器（FFmpeg、剪映草稿）解耦 */

export interface TimelineClipPlan {
  index: number;
  title: string;
  shotId?: string | null;
  /** 素材绝对路径；videoPath 与 imagePath 至少有一个 */
  videoPath?: string;
  imagePath?: string;
  videoDurationMs?: number;
  audioPath?: string;
  subtitleText?: string;
  durationMs: number;
  transition?: 'cut' | 'fade';
  /** 来源追踪，便于写回导出记录 */
  sourceTakeIds?: string[];
}

export interface RenderPlan {
  projectName: string;
  width: number;
  height: number;
  fps: number;
  clips: TimelineClipPlan[];
  burnSubtitles: boolean;
}

export interface RenderOptions {
  ffmpegPath?: string;
  outputPath: string;
  /** 临时工作目录（每个导出任务独立） */
  workDir: string;
  onLog?: (line: string) => void;
  signal?: AbortSignal;
}

export interface RenderResult {
  outputPath: string;
  durationMs: number;
  log: string;
}
