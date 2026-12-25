import type { AiTool } from '../tool';
import { ADMIN_TOOLS } from './admin';
import { deadlinesTool } from './deadlines';
import { platformArticleTool, platformHelpTool } from './help';

/** Инструменты ИИ: один файл — один или несколько близких инструментов, здесь — по строке на каждый. */
export const AI_TOOLS: readonly AiTool[] = [
  deadlinesTool,
  platformHelpTool,
  platformArticleTool,
  ...ADMIN_TOOLS,
];
