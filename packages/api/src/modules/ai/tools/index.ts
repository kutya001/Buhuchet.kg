import type { AiTool } from '../tool';
import { deadlinesTool } from './deadlines';
import { proposeCommentsTool } from './propose-comments';
import { proposeKpiTool } from './propose-kpi';
import { proposeMessageTool } from './propose-message';
import { proposeSumsTool } from './propose-sums';
import { proposeTasksTool } from './propose-tasks';

/** Инструменты ИИ: один файл — один или несколько близких инструментов, здесь — по строке на каждый. */
export const AI_TOOLS: readonly AiTool[] = [
  deadlinesTool,
  proposeSumsTool,
  proposeKpiTool,
  proposeTasksTool,
  proposeCommentsTool,
  proposeMessageTool,
];
