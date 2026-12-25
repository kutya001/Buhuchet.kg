import type { AiTool } from '../tool';
import { deadlinesTool } from './deadlines';

/** Инструменты ИИ: один файл — один или несколько близких инструментов, здесь — по строке на каждый. */
export const AI_TOOLS: readonly AiTool[] = [deadlinesTool];
