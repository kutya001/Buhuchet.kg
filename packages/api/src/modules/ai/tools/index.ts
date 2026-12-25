import type { AiTool } from '../tool';
import { CONTRACTOR_TOOLS } from '../cps/tools';
import { ADMIN_TOOLS } from './admin';
import {
  clientPaymentsTool,
  contractorCardTool,
  contractorsTool,
  serviceDebtsTool,
  taxMoneyTool,
} from './contractors';
import { deadlinesTool } from './deadlines';
import { dictionaryTool } from './dictionary';
import { platformArticleTool, platformHelpTool } from './help';
import { indicatorsTool } from './indicators';
import { proposeCommentsTool } from './propose-comments';
import { proposeKpiTool } from './propose-kpi';
import { proposeMessageTool } from './propose-message';
import { proposeSumsTool } from './propose-sums';
import { proposeTasksTool } from './propose-tasks';
import { reportsTool } from './reports';
import { tasksTool } from './tasks';

/** Инструменты ИИ: один файл — один или несколько близких инструментов, здесь — по строке на каждый. */
export const AI_TOOLS: readonly AiTool[] = [
  deadlinesTool,
  reportsTool,
  contractorsTool,
  contractorCardTool,
  clientPaymentsTool,
  taxMoneyTool,
  serviceDebtsTool,
  tasksTool,
  indicatorsTool,
  dictionaryTool,
  platformHelpTool,
  platformArticleTool,
  ...ADMIN_TOOLS,
  proposeSumsTool,
  proposeKpiTool,
  proposeTasksTool,
  proposeCommentsTool,
  proposeMessageTool,
  ...CONTRACTOR_TOOLS,
];
